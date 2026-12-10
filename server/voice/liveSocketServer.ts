import type {Server as HttpServer} from 'http';
import {
  Behavior,
  Modality,
  ThinkingLevel,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from '@google/genai';
import {WebSocketServer, type WebSocket} from 'ws';
import {verifySessionToken} from '../auth/authSession.ts';
import {searchVaultHybrid, type VaultDocumentInput} from '../brain/ragEngine.ts';
import {dualCountAllCredentials} from '../db/dualDb.ts';
import {formatProviderError} from '../aiProviders.ts';
import {getActiveGeminiApiKey, getV1BetaGeminiClient} from './voiceService.ts';

type LiveMode = 'assistant' | 'translate' | 'transcribe';

interface StartEnvelope {
  type: 'start';
  token?: string;
  mode?: LiveMode;
  voiceName?: string;
  thinkingLevel?: 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH';
  targetLanguageCode?: string;
  systemInstruction?: string;
  vaultDocuments?: VaultDocumentInput[];
}

type LiveSessionHandle = Awaited<
  ReturnType<ReturnType<typeof getV1BetaGeminiClient>['live']['connect']>
>;

const searchVaultTool: FunctionDeclaration = {
  name: 'searchSecondBrainVault',
  description:
    'Searches the user private Kestrel Second Brain documents, specs, and notes asynchronously.',
  behavior: Behavior.NON_BLOCKING,
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: {
        type: Type.STRING,
        description: 'Concise search query for the private knowledge vault.',
      },
    },
    required: ['query'],
  },
};

function resolveLiveThinkingLevel(
  level?: string,
): ThinkingLevel | undefined {
  if (level === 'LOW') return ThinkingLevel.LOW;
  if (level === 'MEDIUM') return ThinkingLevel.MEDIUM;
  if (level === 'HIGH') return ThinkingLevel.HIGH;
  return undefined;
}

export function attachLiveVoiceWebSocket(httpServer: HttpServer): void {
  const wss = new WebSocketServer({noServer: true, maxPayload: 4 * 1024 * 1024});

  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const host = request.headers.host || '127.0.0.1';
      const parsed = new URL(request.url || '/', `http://${host}`);
      if (parsed.pathname !== '/ws/live-voice') {
        return;
      }
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (clientWs: WebSocket) => {
    let liveSession: LiveSessionHandle | null = null;
    let activeMode: LiveMode = 'assistant';
    let vaultDocs: VaultDocumentInput[] = [];
    let started = false;

    const sendJson = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === clientWs.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const cleanupSession = () => {
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // Ignore already-closed live session
        }
        liveSession = null;
      }
    };

    clientWs.on('close', cleanupSession);
    clientWs.on('error', cleanupSession);

    clientWs.on('message', async (rawData) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawData.toString()) as Record<string, unknown>;
      } catch {
        sendJson({type: 'error', error: 'Malformed WebSocket message payload.'});
        return;
      }

      if (msg.type === 'start') {
        if (started) return;
        started = true;
        const startPayload = msg as unknown as StartEnvelope;
        activeMode =
          startPayload.mode === 'translate' || startPayload.mode === 'transcribe'
            ? startPayload.mode
            : 'assistant';

        // Enforce passkey authentication before initializing upstream session
        try {
          const enrolled = await dualCountAllCredentials();
          if (enrolled > 0) {
            const token = typeof startPayload.token === 'string' ? startPayload.token.trim() : '';
            const session = token ? verifySessionToken(token) : null;
            if (!session) {
              sendJson({
                type: 'error',
                error: 'Workspace is passkey-protected. Unlock with your Passkey first.',
              });
              clientWs.close(4401, 'Passkey required');
              return;
            }
          }
        } catch {
          sendJson({
            type: 'error',
            error: 'Authentication store unavailable while opening Live session.',
          });
          clientWs.close(1011, 'Auth error');
          return;
        }

        const apiKey = getActiveGeminiApiKey();
        if (!apiKey) {
          sendJson({
            type: 'error',
            error: 'No active Gemini API key configured. Add a Gemini key in AI Key Vault.',
          });
          clientWs.close(4400, 'Missing Gemini API key');
          return;
        }

        vaultDocs = Array.isArray(startPayload.vaultDocuments)
          ? startPayload.vaultDocuments.slice(0, 80)
          : [];

        const liveAi = getV1BetaGeminiClient(apiKey);
        const voiceName =
          typeof startPayload.voiceName === 'string' && startPayload.voiceName.trim()
            ? startPayload.voiceName.trim()
            : 'Zephyr';

        try {
          if (activeMode === 'translate') {
            const targetLang =
              typeof startPayload.targetLanguageCode === 'string' &&
              startPayload.targetLanguageCode.trim()
                ? startPayload.targetLanguageCode.trim().slice(0, 16)
                : 'bn';

            liveSession = await liveAi.live.connect({
              model: 'gemini-4-live-translate',
              config: {
                responseModalities: [Modality.AUDIO],
                inputAudioTranscription: {},
                outputAudioTranscription: {},
                translationConfig: {
                  targetLanguageCode: targetLang,
                  echoTargetLanguage: false,
                },
                speechConfig: {
                  voiceConfig: {prebuiltVoiceConfig: {voiceName}},
                },
              },
              callbacks: {
                onmessage: (message: LiveServerMessage) => {
                  const content = message.serverContent;
                  if (content?.inputTranscription?.text) {
                    sendJson({
                      type: 'input_transcript',
                      text: content.inputTranscription.text,
                    });
                  }
                  if (content?.outputTranscription?.text) {
                    sendJson({
                      type: 'output_transcript',
                      text: content.outputTranscription.text,
                    });
                  }
                  if (content?.interrupted) {
                    sendJson({type: 'interrupted'});
                  }
                  for (const part of content?.modelTurn?.parts ?? []) {
                    if (part.inlineData?.data) {
                      sendJson({type: 'audio', data: part.inlineData.data});
                    }
                  }
                },
                onerror: (ev) => {
                  sendJson({
                    type: 'error',
                    error: formatProviderError(ev),
                  });
                },
                onclose: () => {
                  sendJson({type: 'closed'});
                },
              },
            });
          } else if (activeMode === 'transcribe') {
            liveSession = await liveAi.live.connect({
              model: 'gemini-3.5-transcribe-live',
              config: {
                responseModalities: [Modality.TEXT],
                inputAudioTranscription: {
                  languageCodes: [],
                },
              },
              callbacks: {
                onmessage: (message: LiveServerMessage) => {
                  const content = message.serverContent;
                  if (content?.interimInputTranscription?.text) {
                    sendJson({
                      type: 'interim_transcript',
                      text: content.interimInputTranscription.text,
                    });
                  }
                  if (content?.inputTranscription?.text) {
                    sendJson({
                      type: 'input_transcript',
                      text: content.inputTranscription.text,
                    });
                  }
                },
                onerror: (ev) => {
                  sendJson({type: 'error', error: formatProviderError(ev)});
                },
                onclose: () => {
                  sendJson({type: 'closed'});
                },
              },
            });
          } else {
            const thinkingLevel = resolveLiveThinkingLevel(startPayload.thinkingLevel);
            const useVaultTools = vaultDocs.length > 0 && thinkingLevel !== undefined;

            liveSession = await liveAi.live.connect({
              model: 'gemini-4-live',
              config: {
                responseModalities: [Modality.AUDIO],
                speechConfig: {
                  voiceConfig: {prebuiltVoiceConfig: {voiceName}},
                },
                inputAudioTranscription: {},
                outputAudioTranscription: {},
                ...(thinkingLevel ? {thinkingConfig: {thinkingLevel}} : {}),
                ...(useVaultTools ? {tools: [{functionDeclarations: [searchVaultTool]}]} : {}),
                systemInstruction:
                  typeof startPayload.systemInstruction === 'string' &&
                  startPayload.systemInstruction.trim()
                    ? startPayload.systemInstruction.trim().slice(0, 4000)
                    : 'You are Kestrel Live Co-Pilot, a sharp, concise real-time engineering voice assistant.',
              },
              callbacks: {
                onmessage: async (message: LiveServerMessage) => {
                  const content = message.serverContent;
                  if (content?.inputTranscription?.text) {
                    sendJson({
                      type: 'input_transcript',
                      text: content.inputTranscription.text,
                    });
                  }
                  if (content?.outputTranscription?.text) {
                    sendJson({
                      type: 'output_transcript',
                      text: content.outputTranscription.text,
                    });
                  }
                  if (content?.interrupted) {
                    sendJson({type: 'interrupted'});
                  }
                  if (content?.interactionStatus !== undefined) {
                    sendJson({
                      type: 'interaction_status',
                      status: String(content.interactionStatus),
                    });
                  }
                  for (const part of content?.modelTurn?.parts ?? []) {
                    if (part.inlineData?.data) {
                      sendJson({type: 'audio', data: part.inlineData.data});
                    }
                  }

                  for (const call of message.toolCall?.functionCalls ?? []) {
                    if (call.name === 'searchSecondBrainVault') {
                      const queryArg =
                        typeof (call.args as {query?: unknown})?.query === 'string'
                          ? ((call.args as {query: string}).query || '')
                          : '';
                      sendJson({
                        type: 'tool_activity',
                        tool: 'searchSecondBrainVault',
                        query: queryArg,
                      });
                      const searchRes = await searchVaultHybrid({
                        query: queryArg,
                        documents: vaultDocs,
                        topK: 4,
                      });
                      const formatted =
                        searchRes.matches.length > 0
                          ? searchRes.matches
                              .map((m, idx) => `[S${idx + 1}] ${m.docTitle}: ${m.text}`)
                              .join('\n\n')
                          : 'No matching excerpts in vault.';
                      liveSession?.sendToolResponse({
                        functionResponses: [
                          {
                            id: call.id,
                            name: call.name,
                            response: {result: formatted},
                          },
                        ],
                      });
                    }
                  }
                },
                onerror: (ev) => {
                  sendJson({type: 'error', error: formatProviderError(ev)});
                },
                onclose: () => {
                  sendJson({type: 'closed'});
                },
              },
            });
          }

          sendJson({type: 'ready', mode: activeMode, voiceName});
        } catch (err) {
          sendJson({type: 'error', error: formatProviderError(err)});
          clientWs.close(1011, 'Upstream Live error');
        }
        return;
      }

      if (!liveSession) return;

      if (msg.type === 'audio' && typeof msg.data === 'string' && msg.data.length > 0) {
        liveSession.sendRealtimeInput({
          audio: {data: msg.data, mimeType: 'audio/pcm;rate=16000'},
        });
      } else if (
        msg.type === 'video' &&
        activeMode === 'assistant' &&
        typeof msg.data === 'string' &&
        msg.data.length > 0
      ) {
        liveSession.sendRealtimeInput({
          video: {data: msg.data, mimeType: 'image/jpeg'},
        });
      } else if (
        msg.type === 'text' &&
        activeMode === 'assistant' &&
        typeof msg.text === 'string' &&
        msg.text.trim()
      ) {
        liveSession.sendRealtimeInput({text: msg.text.trim().slice(0, 4000)});
      } else if (
        msg.type === 'context_update' &&
        activeMode === 'assistant' &&
        typeof msg.systemInstruction === 'string' &&
        msg.systemInstruction.trim()
      ) {
        liveSession.sendContextUpdate({
          systemInstruction: msg.systemInstruction.trim().slice(0, 4000),
        });
        sendJson({type: 'context_updated'});
      } else if (msg.type === 'stop') {
        cleanupSession();
        clientWs.close(1000, 'Stopped by user');
      }
    });
  });
}
