import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import {
  AlertCircle,
  BrainCircuit,
  Camera,
  CheckCircle2,
  Cloud,
  Download,
  FileAudio,
  Languages,
  Mic,
  MicOff,
  NotebookPen,
  Play,
  Radio,
  RefreshCw,
  Send,
  Square,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import type {AppModuleProps} from '@/src/core/types';
import {useAuth} from '@/src/core/authContext';
import {loadNotes, saveNotes} from '@/src/modules/scratchpad/notesStorage';
import {loadVaultDocuments, saveVaultDocuments} from '@/src/modules/second-brain/vaultStorage';
import {
  blobToBase64,
  captureVideoFrameBase64,
  Pcm24kPlayer,
  startMicPcmCapture,
  type PcmCaptureController,
} from './audioUtils';
import {
  loadScreenplayDraft,
  loadVoiceSessions,
  saveScreenplayDraft,
  saveVoiceSessions,
} from './voiceStorage';
import type {
  ScreenplayDraft,
  VoicePreset,
  VoiceSessionArchive,
  VoiceSnapshotSummary,
  VoiceStudioTab,
  VoiceTranscriptTurn,
} from './types';

const FALLBACK_VOICES: VoicePreset[] = [
  {id: 'Zephyr', displayName: 'Zephyr', gender: 'Neutral / Bright', accent: 'en-US', description: 'Live co-pilot default'},
  {id: 'Kore', displayName: 'Kore', gender: 'Female', accent: 'en-US', description: 'Studio narrator'},
  {id: 'Puck', displayName: 'Puck', gender: 'Male', accent: 'en-US', description: 'Technical host'},
  {id: 'Charon', displayName: 'Charon', gender: 'Male', accent: 'en-US', description: 'Deep analytical voice'},
  {id: 'Fenrir', displayName: 'Fenrir', gender: 'Male', accent: 'en-US', description: 'Executive briefing voice'},
];

const TARGET_LANGUAGES = [
  {code: 'bn', label: 'Bengali (bn)'},
  {code: 'en', label: 'English (en)'},
  {code: 'es', label: 'Spanish (es)'},
  {code: 'fr', label: 'French (fr)'},
  {code: 'de', label: 'German (de)'},
  {code: 'hi', label: 'Hindi (hi)'},
  {code: 'ja', label: 'Japanese (ja)'},
  {code: 'ar', label: 'Arabic (ar)'},
];

const EXPRESSIVE_CUES = ['|mhm|', '|yeah|', '<breath>', '<laugh>'];

export function VoiceCopilotModule({onNavigate}: AppModuleProps) {
  const {authenticated, lockedByPasskey, token, getAuthHeaders} = useAuth();

  const [activeTab, setActiveTab] = useState<VoiceStudioTab>('assistant');
  const [voices, setVoices] = useState<VoicePreset[]>(FALLBACK_VOICES);
  const [voicesConfigured, setVoicesConfigured] = useState<boolean>(false);

  // Live WebSocket Session Config & Runtime
  const [selectedVoice, setSelectedVoice] = useState('Zephyr');
  const [thinkingLevel, setThinkingLevel] = useState<'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH'>('LOW');
  const [targetLang, setTargetLang] = useState('bn');
  const [useVaultContext, setUseVaultContext] = useState(true);
  const [systemInstruction, setSystemInstruction] = useState(
    'You are Kestrel Live Co-Pilot, a sharp, concise engineering partner. Search the private Second Brain vault when facts or specs are needed.',
  );
  const [liveStatus, setLiveStatus] = useState<'idle' | 'connecting' | 'live'>('idle');
  const [interactionState, setInteractionState] = useState<string>('');
  const [micLevel, setMicLevel] = useState(0);
  const [turns, setTurns] = useState<VoiceTranscriptTurn[]>([]);
  const [interimText, setInterimText] = useState('');
  const [textTurnInput, setTextTurnInput] = useState('');
  const [cameraActive, setCameraActive] = useState(false);

  // TTS & Audio Transcribe Studio
  const [screenplay, setScreenplay] = useState<ScreenplayDraft>(() => loadScreenplayDraft());
  const [ttsBusy, setTtsBusy] = useState(false);
  const [ttsAudioUrl, setTtsAudioUrl] = useState<string | null>(null);
  const [ttsModelUsed, setTtsModelUsed] = useState<string | null>(null);

  const [isRecordingClip, setIsRecordingClip] = useState(false);
  const [transcribeBusy, setTranscribeBusy] = useState(false);
  const [transcribePrompt, setTranscribePrompt] = useState('');
  const [transcribedOutput, setTranscribedOutput] = useState('');

  // Shared Status / Sessions / Cloud Drawer
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [savedSessions, setSavedSessions] = useState<VoiceSessionArchive[]>(() =>
    loadVoiceSessions(),
  );
  const [cloudOpen, setCloudOpen] = useState(false);
  const [cloudSnapshots, setCloudSnapshots] = useState<VoiceSnapshotSummary[]>([]);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [cloudBusy, setCloudBusy] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const micRef = useRef<PcmCaptureController | null>(null);
  const playerRef = useRef<Pcm24kPlayer | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const cameraTimerRef = useRef<number | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const audioFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    saveScreenplayDraft(screenplay);
  }, [screenplay]);

  useEffect(() => {
    saveVoiceSessions(savedSessions);
  }, [savedSessions]);

  useEffect(() => {
    let mounted = true;
    fetch('/api/voice/voices', {headers: getAuthHeaders()})
      .then(async (r) => {
        if (!r.ok) return;
        const data = (await r.json()) as {
          configured?: boolean;
          voices?: VoicePreset[];
        };
        if (mounted && Array.isArray(data.voices) && data.voices.length > 0) {
          setVoices(data.voices);
          setVoicesConfigured(Boolean(data.configured));
        }
      })
      .catch(() => {
        // Keep curated catalog fallback
      });
    return () => {
      mounted = false;
    };
  }, [getAuthHeaders]);

  const stopCameraFeed = useCallback(() => {
    if (cameraTimerRef.current !== null) {
      window.clearInterval(cameraTimerRef.current);
      cameraTimerRef.current = null;
    }
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach((t) => t.stop());
      cameraStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  const stopLiveSession = useCallback(async () => {
    stopCameraFeed();
    if (micRef.current) {
      await micRef.current.stop();
      micRef.current = null;
    }
    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({type: 'stop'}));
        }
        wsRef.current.close();
      } catch {
        // Ignore already-closed socket
      }
      wsRef.current = null;
    }
    if (playerRef.current) {
      await playerRef.current.close();
      playerRef.current = null;
    }
    setLiveStatus('idle');
    setInteractionState('');
    setInterimText('');
  }, [stopCameraFeed]);

  useEffect(() => {
    return () => {
      void stopLiveSession();
    };
  }, [stopLiveSession]);

  const appendTurn = useCallback((speaker: VoiceTranscriptTurn['speaker'], text: string) => {
    const clean = text.trim();
    if (!clean) return;
    setTurns((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.speaker === speaker && speaker !== 'tool') {
        const merged = `${last.text} ${clean}`.replace(/\s+/g, ' ');
        return [...prev.slice(0, -1), {...last, text: merged}];
      }
      return [
        ...prev,
        {
          id: `turn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          speaker,
          text: clean,
          timestamp: new Date().toISOString(),
        },
      ];
    });
  }, []);

  const handleStartLive = async () => {
    if (liveStatus !== 'idle') return;
    if (lockedByPasskey && !authenticated) {
      setVoiceError('Workspace is passkey-protected. Unlock in Passkey Security first.');
      return;
    }
    if (activeTab === 'tts-studio') return;

    setVoiceError(null);
    setVoiceNotice(null);
    setLiveStatus('connecting');

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws/live-voice`);
    wsRef.current = ws;

    const player = new Pcm24kPlayer();
    playerRef.current = player;

    ws.onopen = () => {
      const vaultDocs = useVaultContext
        ? loadVaultDocuments().map((d) => ({
            id: d.id,
            title: d.title,
            sourceType: d.sourceType,
            tags: d.tags,
            content: d.content,
          }))
        : [];
      ws.send(
        JSON.stringify({
          type: 'start',
          token: token ?? undefined,
          mode: activeTab,
          voiceName: selectedVoice,
          thinkingLevel,
          targetLanguageCode: targetLang,
          systemInstruction,
          vaultDocuments: vaultDocs,
        }),
      );
    };

    ws.onmessage = async (event) => {
      try {
        const msg = JSON.parse(event.data as string) as {
          type: string;
          data?: string;
          text?: string;
          tool?: string;
          query?: string;
          status?: string;
          error?: string;
        };

        if (msg.type === 'ready') {
          try {
            const mic = await startMicPcmCapture({
              onLevel: setMicLevel,
              onPcmBase64: (b64) => {
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(JSON.stringify({type: 'audio', data: b64}));
                }
              },
            });
            micRef.current = mic;
            setLiveStatus('live');
            setVoiceNotice('Live duplex voice session active.');
          } catch (micErr) {
            setVoiceError(
              micErr instanceof Error
                ? `Microphone access needed for live voice (${micErr.message}). Text prompts still work.`
                : 'Microphone unavailable; text prompt mode active.',
            );
            setLiveStatus('live');
          }
        } else if (msg.type === 'audio' && msg.data) {
          player.enqueueBase64Pcm(msg.data);
        } else if (msg.type === 'interrupted') {
          player.clearQueue();
        } else if (msg.type === 'input_transcript' && msg.text) {
          setInterimText('');
          appendTurn('user', msg.text);
        } else if (msg.type === 'interim_transcript' && msg.text) {
          setInterimText(msg.text);
        } else if (msg.type === 'output_transcript' && msg.text) {
          appendTurn('assistant', msg.text);
        } else if (msg.type === 'tool_activity') {
          appendTurn('tool', `Vault RAG lookup: "${msg.query || ''}"`);
        } else if (msg.type === 'interaction_status' && msg.status) {
          setInteractionState(msg.status);
        } else if (msg.type === 'context_updated') {
          setVoiceNotice('Live system instruction context updated.');
        } else if (msg.type === 'error' && msg.error) {
          setVoiceError(msg.error);
          await stopLiveSession();
        } else if (msg.type === 'closed') {
          await stopLiveSession();
        }
      } catch {
        // Ignore malformed frame
      }
    };

    ws.onerror = () => {
      setVoiceError('WebSocket connection error on /ws/live-voice.');
      void stopLiveSession();
    };
  };

  const handleToggleCamera = async () => {
    if (cameraActive) {
      stopCameraFeed();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {width: {ideal: 640}, height: {ideal: 480}},
      });
      cameraStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraActive(true);
      cameraTimerRef.current = window.setInterval(() => {
        if (!videoRef.current || wsRef.current?.readyState !== WebSocket.OPEN) return;
        const frame = captureVideoFrameBase64(videoRef.current);
        if (frame) {
          wsRef.current.send(JSON.stringify({type: 'video', data: frame}));
        }
      }, 1000);
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Unable to start camera video stream.');
    }
  };

  const handleSendTextTurn = () => {
    const clean = textTurnInput.trim();
    if (!clean || wsRef.current?.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(JSON.stringify({type: 'text', text: clean}));
    appendTurn('user', clean);
    setTextTurnInput('');
  };

  const handleUpdateContextLive = () => {
    if (wsRef.current?.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(
      JSON.stringify({
        type: 'context_update',
        systemInstruction,
      }),
    );
  };

  const handleGenerateTts = async () => {
    if (ttsBusy) return;
    setVoiceError(null);
    setVoiceNotice(null);
    setTtsBusy(true);
    try {
      const resp = await fetch('/api/voice/tts', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        body: JSON.stringify({
          mode: screenplay.mode,
          text: screenplay.singleText,
          voiceName: screenplay.voiceName,
          style: screenplay.style,
          speakerAName: screenplay.speakerAName,
          speakerAVoice: screenplay.speakerAVoice,
          speakerAText: screenplay.speakerAText,
          speakerAStyle: screenplay.speakerAStyle,
          speakerBName: screenplay.speakerBName,
          speakerBVoice: screenplay.speakerBVoice,
          speakerBText: screenplay.speakerBText,
          speakerBStyle: screenplay.speakerBStyle,
        }),
      });
      const data = (await resp.json()) as {
        audioBase64?: string;
        mimeType?: string;
        model?: string;
        error?: string;
      };
      if (!resp.ok || !data.audioBase64) {
        throw new Error(data.error || `Speech generation failed (${resp.status}).`);
      }
      setTtsAudioUrl(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
      setTtsModelUsed(data.model || 'gemini-3.8-flash-tts');
      setVoiceNotice(`Synthesized studio WAV via ${data.model || 'Gemini TTS'}.`);
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Speech synthesis failed.');
    } finally {
      setTtsBusy(false);
    }
  };

  const runClipTranscription = async (mimeType: string, base64Data: string) => {
    setTranscribeBusy(true);
    setVoiceError(null);
    try {
      const resp = await fetch('/api/voice/transcribe', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        body: JSON.stringify({
          mimeType,
          data: base64Data,
          prompt: transcribePrompt.trim() || undefined,
        }),
      });
      const data = (await resp.json()) as {transcript?: string; model?: string; error?: string};
      if (!resp.ok || !data.transcript) {
        throw new Error(data.error || `Transcription failed (${resp.status}).`);
      }
      setTranscribedOutput(data.transcript);
      setVoiceNotice(`Transcribed audio clip via ${data.model || 'gemini-3.5-transcribe'}.`);
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Audio transcription failed.');
    } finally {
      setTranscribeBusy(false);
    }
  };

  const handleToggleRecordClip = async () => {
    if (isRecordingClip) {
      mediaRecorderRef.current?.stop();
      setIsRecordingClip(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({audio: true});
      const recorder = new MediaRecorder(stream);
      recordedChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recordedChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        const b64 = await blobToBase64(blob);
        await runClipTranscription(blob.type || 'audio/webm', b64);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecordingClip(true);
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Unable to record microphone clip.');
    }
  };

  const handleUploadAudioFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 7 * 1024 * 1024) {
      setVoiceError('Please choose an audio clip under 7 MB.');
      return;
    }
    const b64 = await blobToBase64(file);
    await runClipTranscription(file.type || 'audio/wav', b64);
  };

  const formattedTranscriptMarkdown = useMemo(() => {
    if (turns.length === 0 && transcribedOutput.trim()) {
      return transcribedOutput.trim();
    }
    return turns
      .map((t) => {
        const who = t.speaker === 'user' ? 'User' : t.speaker === 'tool' ? 'Tool' : 'Co-Pilot';
        return `**${who}:** ${t.text}`;
      })
      .join('\n\n');
  }, [turns, transcribedOutput]);

  const handleSaveTranscriptToVault = () => {
    const content = formattedTranscriptMarkdown;
    if (!content) {
      setVoiceError('No live transcript or transcription text available to save yet.');
      return;
    }
    const now = new Date().toISOString();
    const docs = loadVaultDocuments();
    saveVaultDocuments([
      {
        id: `vault-voice-${Date.now().toString(36)}`,
        title: `Voice Session · ${new Date().toLocaleDateString()}`,
        sourceType: 'note',
        tags: ['voice-copilot', activeTab],
        content,
        createdAt: now,
        updatedAt: now,
      },
      ...docs,
    ]);
    setVoiceNotice('Saved transcript to Second Brain Vault.');
  };

  const handlePinTranscriptToScratchpad = () => {
    const content = formattedTranscriptMarkdown;
    if (!content) {
      setVoiceError('No transcript content to pin yet.');
      return;
    }
    const notes = loadNotes();
    saveNotes([
      {
        id: `note-voice-${Date.now().toString(36)}`,
        title: `Voice Co-Pilot Note · ${activeTab}`,
        content,
        pinned: true,
        updatedAt: new Date().toISOString(),
      },
      ...notes,
    ]);
    setVoiceNotice('Pinned transcript to Scratchpad.');
  };

  const handleDownloadTranscript = () => {
    const content = formattedTranscriptMarkdown;
    if (!content) return;
    const blob = new Blob([`# Kestrel Voice Transcript\n\n${content}\n`], {
      type: 'text/markdown;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kestrel-voice-${Date.now()}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const refreshCloudSnapshots = useCallback(async () => {
    setCloudLoading(true);
    try {
      const resp = await fetch('/api/voice/snapshots', {headers: getAuthHeaders()});
      const data = (await resp.json()) as {objects?: VoiceSnapshotSummary[]; error?: string};
      if (!resp.ok) throw new Error(data.error || 'Unable to list voice archives.');
      setCloudSnapshots(data.objects ?? []);
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Unable to load cloud archives.');
    } finally {
      setCloudLoading(false);
    }
  }, [getAuthHeaders]);

  const handleSaveCloudTranscript = async () => {
    const sessionObj: VoiceSessionArchive = {
      id: `vs-${Date.now()}`,
      title: `Voice ${activeTab} (${turns.length} turns)`,
      mode: activeTab,
      voiceName: selectedVoice,
      targetLanguage: activeTab === 'translate' ? targetLang : undefined,
      turns:
        turns.length > 0
          ? turns
          : transcribedOutput
            ? [
                {
                  id: 'turn-clip',
                  speaker: 'assistant',
                  text: transcribedOutput,
                  timestamp: new Date().toISOString(),
                },
              ]
            : [],
      createdAt: new Date().toISOString(),
    };
    setSavedSessions((prev) => [sessionObj, ...prev.slice(0, 19)]);
    setCloudBusy(true);
    try {
      const resp = await fetch('/api/voice/snapshots', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', ...getAuthHeaders()},
        body: JSON.stringify({session: sessionObj}),
      });
      const data = (await resp.json()) as {error?: string; mode?: string};
      if (!resp.ok) throw new Error(data.error || 'Failed to archive voice session.');
      setVoiceNotice(`Archived session to Cloud Storage (${data.mode || 'object'}).`);
      if (cloudOpen) await refreshCloudSnapshots();
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Cloud archive failed.');
    } finally {
      setCloudBusy(false);
    }
  };

  const handleLoadCloudSnapshot = async (key: string) => {
    setCloudBusy(true);
    try {
      const resp = await fetch(`/api/voice/snapshots/load?key=${encodeURIComponent(key)}`, {
        headers: getAuthHeaders(),
      });
      const data = (await resp.json()) as {session?: VoiceSessionArchive; error?: string};
      if (!resp.ok || !data.session) throw new Error(data.error || 'Snapshot load failed.');
      setTurns(Array.isArray(data.session.turns) ? data.session.turns : []);
      setCloudOpen(false);
      setVoiceNotice(`Loaded archived voice session "${data.session.title}".`);
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Unable to load snapshot.');
    } finally {
      setCloudBusy(false);
    }
  };

  const handleDeleteCloudSnapshot = async (key: string) => {
    setCloudBusy(true);
    try {
      await fetch(`/api/voice/snapshots?key=${encodeURIComponent(key)}`, {
        method: 'DELETE',
        headers: getAuthHeaders(),
      });
      await refreshCloudSnapshots();
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setCloudBusy(false);
    }
  };

  const insertCue = (target: 'single' | 'A' | 'B', cue: string) => {
    setScreenplay((prev) => {
      if (target === 'single') {
        return {...prev, singleText: `${prev.singleText.trim()} ${cue} `.trimStart()};
      }
      if (target === 'A') {
        return {...prev, speakerAText: `${prev.speakerAText.trim()} ${cue} `.trimStart()};
      }
      return {...prev, speakerBText: `${prev.speakerBText.trim()} ${cue} `.trimStart()};
    });
  };

  return (
    <section aria-label="Live Voice Co-Pilot" className="space-y-4 sm:space-y-5">
      {/* Header & Mode Switcher */}
      <div className="flex flex-col gap-3.5 rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:p-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <Mic className="h-5 w-5 text-[var(--k-accent)] dark:text-[#60A5FA]" aria-hidden="true" />
            <h1 className="font-display text-lg font-bold tracking-tight text-[#111318] dark:text-white sm:text-xl">
              Live Voice Co-Pilot
            </h1>
          </div>
          <p className="mt-1 text-xs text-[#525866] dark:text-[#9CA3AF] sm:text-sm">
            Real-time Gemini Live 16kHz/24kHz duplex voice with Second Brain RAG, live translator, and studio multi-speaker TTS.
          </p>
        </div>

        <div className="no-scrollbar -mx-1 flex items-center gap-2 overflow-x-auto px-1 pb-0.5 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0 lg:flex-nowrap shrink-0">
          <button
            type="button"
            onClick={() => {
              setCloudOpen((v) => !v);
              if (!cloudOpen) void refreshCloudSnapshots();
            }}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 text-xs font-medium text-[#474D59] hover:border-[var(--k-accent)] dark:text-[#CBD2DF] whitespace-nowrap shrink-0"
          >
            <Cloud className="h-3.5 w-3.5" />
            Cloud Transcripts
          </button>

          <button
            type="button"
            disabled={cloudBusy}
            onClick={() => void handleSaveCloudTranscript()}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[var(--k-accent)] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[var(--k-accent-hover)] whitespace-nowrap shrink-0"
          >
            Save Cloud
          </button>

          <button
            type="button"
            onClick={handleSaveTranscriptToVault}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 text-xs font-medium text-[#111318] hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap shrink-0"
          >
            <BrainCircuit className="h-3.5 w-3.5" />
            Save to Vault
          </button>

          <button
            type="button"
            onClick={handlePinTranscriptToScratchpad}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--k-border)] bg-[var(--k-surface-muted)] px-3 py-1.5 text-xs font-medium text-[#111318] hover:border-[var(--k-accent)] dark:text-white whitespace-nowrap shrink-0"
          >
            <NotebookPen className="h-3.5 w-3.5" />
            Pin Note
          </button>
        </div>
      </div>

      {/* Mode Tabs */}
      <div
        role="tablist"
        aria-label="Voice Co-Pilot Modes"
        className="grid grid-cols-2 gap-1.5 rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-1.5 shadow-xs sm:grid-cols-4"
      >
        {[
          {id: 'assistant' as const, label: 'Live Assistant', icon: Radio},
          {id: 'translate' as const, label: 'Live Translator', icon: Languages},
          {id: 'transcribe' as const, label: 'Live Transcribe', icon: FileAudio},
          {id: 'tts-studio' as const, label: 'TTS & Audio Studio', icon: Volume2},
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                if (liveStatus !== 'idle' && tab.id !== activeTab) {
                  void stopLiveSession();
                }
                setActiveTab(tab.id);
              }}
              className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                active
                  ? 'bg-[var(--k-accent)] text-white shadow-xs'
                  : 'text-[#474D59] hover:bg-[var(--k-surface-muted)] dark:text-[#CBD2DF]'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Alerts */}
      {voiceError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/40 dark:text-[#FCA5A5]"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{voiceError}</span>
          </div>
          <button
            type="button"
            onClick={() => setVoiceError(null)}
            aria-label="Dismiss error"
            className="shrink-0 opacity-75 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {voiceNotice && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3 text-sm text-[#065F46] dark:border-[#065F46] dark:bg-[#064E3B]/35 dark:text-[#6EE7B7]">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{voiceNotice}</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('second-brain')}
              className="rounded-lg bg-[#047857] px-3 py-1 text-xs font-semibold text-white hover:bg-[#065F46]"
            >
              Open Second Brain
            </button>
            <button
              type="button"
              onClick={() => setVoiceNotice(null)}
              aria-label="Dismiss notice"
              className="opacity-75 hover:opacity-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Cloud Transcripts Drawer */}
      {cloudOpen && (
        <div className="rounded-xl border border-[var(--k-border)] bg-white p-4 dark:bg-[var(--k-surface-muted)]">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#111318] dark:text-white">
              Cloud Voice Transcripts
            </h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void refreshCloudSnapshots()}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--k-border)] px-2.5 py-1 text-xs font-medium text-[#474D59] dark:border-[#2A3142] dark:text-[#CBD2DF]"
              >
                <RefreshCw className={`h-3 w-3 ${cloudLoading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
              <button
                type="button"
                onClick={() => setCloudOpen(false)}
                aria-label="Close cloud transcripts"
                className="p-1 text-[#6B7280]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          {cloudSnapshots.length === 0 ? (
            <p className="mt-3 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
              No cloud voice transcripts archived yet.
            </p>
          ) : (
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {cloudSnapshots.map((snap) => (
                <div
                  key={snap.key}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] p-3 text-xs dark:bg-[var(--k-surface-muted)]"
                >
                  <div className="min-w-0">
                    <p className="truncate font-mono font-medium text-[#111318] dark:text-white">
                      {snap.key.replace('voice-sessions/', '')}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] tabular-nums text-[#6B7280] dark:text-[#9CA3AF]">
                      {snap.sizeBytes} B · {snap.mode}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={cloudBusy}
                      onClick={() => void handleLoadCloudSnapshot(snap.key)}
                      className="rounded-md bg-[#111318] px-2.5 py-1 font-medium text-white dark:bg-[#1E40AF]"
                    >
                      Load
                    </button>
                    <button
                      type="button"
                      disabled={cloudBusy}
                      onClick={() => void handleDeleteCloudSnapshot(snap.key)}
                      aria-label={`Delete ${snap.key}`}
                      className="rounded-md border border-[var(--k-border)] p-1 text-[#6B7280] hover:text-[#B91C1C] dark:border-[#2A3142]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* LIVE MODES (Assistant / Translate / Transcribe) */}
      {activeTab !== 'tts-studio' ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[340px_minmax(0,1fr)]">
          {/* Left Controls */}
          <div className="space-y-4">
            <div className="rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-[#111318] dark:text-white">
                  Live Session Setup
                </h2>
                <span className="font-mono text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                  {voicesConfigured ? 'Live API Ready' : 'Key Required'}
                </span>
              </div>

              <div className="mt-3 space-y-3">
                {activeTab !== 'transcribe' && (
                  <label className="block text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
                    Prebuilt Voice
                    <select
                      aria-label="Prebuilt voice"
                      value={selectedVoice}
                      onChange={(e) => setSelectedVoice(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-2.5 py-2 text-sm text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                    >
                      {voices.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.displayName} ({v.gender})
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {activeTab === 'translate' && (
                  <label className="block text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
                    Target Language
                    <select
                      aria-label="Target language"
                      value={targetLang}
                      onChange={(e) => setTargetLang(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-2.5 py-2 text-sm text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                    >
                      {TARGET_LANGUAGES.map((lang) => (
                        <option key={lang.code} value={lang.code}>
                          {lang.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                {activeTab === 'assistant' && (
                  <>
                    <label className="block text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
                      Reasoning Effort
                      <select
                        aria-label="Thinking level"
                        value={thinkingLevel}
                        onChange={(e) =>
                          setThinkingLevel(
                            e.target.value as 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH',
                          )
                        }
                        className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-2.5 py-2 text-sm text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                      >
                        <option value="MINIMAL">MINIMAL (Fastest)</option>
                        <option value="LOW">LOW (Default + Tools)</option>
                        <option value="MEDIUM">MEDIUM (Balanced)</option>
                        <option value="HIGH">HIGH (Deep Reasoning)</option>
                      </select>
                    </label>

                    <label className="flex items-center gap-2 text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
                      <input
                        type="checkbox"
                        checked={useVaultContext}
                        onChange={(e) => setUseVaultContext(e.target.checked)}
                        className="h-4 w-4 rounded border-[var(--k-border)]"
                      />
                      Bind Second Brain non-blocking tool
                    </label>

                    <label className="block text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
                      Co-Pilot Persona Instruction
                      <textarea
                        rows={3}
                        value={systemInstruction}
                        onChange={(e) => setSystemInstruction(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] p-2.5 text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                      />
                    </label>

                    {liveStatus === 'live' && (
                      <button
                        type="button"
                        onClick={handleUpdateContextLive}
                        className="w-full rounded-lg border border-[var(--k-border)] px-3 py-1.5 text-xs font-semibold text-[#111318] hover:bg-[#F3F4F6] dark:border-[#2A3142] dark:text-white"
                      >
                        Update Live Context
                      </button>
                    )}
                  </>
                )}

                {/* Live Mic Meter & Start/Stop CTA */}
                <div className="space-y-2 pt-2">
                  <div className="flex items-center justify-between text-xs text-[#525866] dark:text-[#9CA3AF]">
                    <span>Mic RMS Input (16kHz PCM)</span>
                    <span className="font-mono tabular-nums">{micLevel}%</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#E4E7EC] dark:bg-[#1E2433]">
                    <div
                      className="h-full bg-[#1E40AF] transition-all duration-75 dark:bg-[#60A5FA]"
                      style={{width: `${micLevel}%`}}
                    />
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  {liveStatus === 'idle' ? (
                    <button
                      type="button"
                      onClick={() => void handleStartLive()}
                      className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-lg bg-[#111318] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1E40AF] dark:bg-[#1E40AF]"
                    >
                      <Mic className="h-4 w-4" />
                      Start Live Session
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void stopLiveSession()}
                      className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-lg bg-[#B91C1C] px-4 py-2 text-sm font-semibold text-white hover:bg-[#991B1B]"
                    >
                      <MicOff className="h-4 w-4" />
                      {liveStatus === 'connecting' ? 'Connecting...' : 'Stop Live'}
                    </button>
                  )}

                  {activeTab === 'assistant' && liveStatus === 'live' && (
                    <button
                      type="button"
                      onClick={() => void handleToggleCamera()}
                      aria-label="Toggle 1 FPS video feed"
                      className={`inline-flex h-[42px] w-[42px] items-center justify-center rounded-lg border ${
                        cameraActive
                          ? 'border-[#047857] bg-[#ECFDF5] text-[#047857] dark:border-[#34D399] dark:bg-[#064E3B]/40 dark:text-[#34D399]'
                          : 'border-[var(--k-border)] bg-white text-[#474D59] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-[#CBD2DF]'
                      }`}
                    >
                      <Camera className="h-4 w-4" />
                    </button>
                  )}
                </div>

                {cameraActive && (
                  <video
                    ref={videoRef}
                    muted
                    playsInline
                    className="mt-2 h-32 w-full rounded-lg border border-[var(--k-border)] object-cover "
                  />
                )}
              </div>
            </div>
          </div>

          {/* Right Live Transcript Feed */}
          <div className="flex min-h-[360px] flex-col justify-between rounded-2xl border border-[var(--k-border)] bg-[var(--k-surface)] p-4 shadow-xs sm:min-h-[420px] sm:p-5">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--k-border)] pb-3 ">
                <div>
                  <h2 className="text-sm font-semibold text-[#111318] dark:text-white">
                    Live Duplex Conversation & Transcript
                  </h2>
                  {interactionState && (
                    <p className="mt-0.5 font-mono text-xs text-[#1E40AF] dark:text-[#93C5FD]">
                      Engine: {interactionState}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadTranscript}
                    disabled={turns.length === 0 && !transcribedOutput}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--k-border)] px-2.5 py-1.5 text-xs font-medium text-[#474D59] disabled:opacity-40 dark:border-[#2A3142] dark:text-[#CBD2DF]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export MD
                  </button>
                  <button
                    type="button"
                    onClick={() => setTurns([])}
                    disabled={turns.length === 0}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--k-border)] px-2.5 py-1.5 text-xs font-medium text-[#6B7280] disabled:opacity-40 dark:border-[#2A3142]"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="mt-4 max-h-[340px] space-y-3 overflow-y-auto pr-1">
                {turns.length === 0 && !interimText ? (
                  <div className="rounded-lg border border-dashed border-[var(--k-border)] p-6 text-center text-xs text-[#6B7280] dark:border-[#2A3142] dark:text-[#9CA3AF]">
                    Click Start Live Session to stream real-time 16kHz audio and receive 24kHz Gemini Live voice responses, or switch to TTS & Audio Studio to synthesize dual-speaker podcasts and transcribe clips.
                  </div>
                ) : (
                  turns.map((turn) => (
                    <div
                      key={turn.id}
                      className={`rounded-lg border p-3 text-sm ${
                        turn.speaker === 'user'
                          ? 'border-[#DCE1EA] bg-[#F8FAFC] text-[#111318] dark:border-[#242B3B] dark:bg-[var(--k-surface-muted)] dark:text-white'
                          : turn.speaker === 'tool'
                            ? 'border-[#BFDBFE] bg-[#EFF6FF] font-mono text-xs text-[#1E40AF] dark:border-[#1E3A8A] dark:bg-[#1E3A8A]/25 dark:text-[#93C5FD]'
                            : 'border-[var(--k-border)] bg-white text-[#111318] dark:bg-[#0D1017] dark:text-[#E5E7EB]'
                      }`}
                    >
                      <span className="mr-2 font-mono text-[11px] font-semibold uppercase text-[#6B7280] dark:text-[#9CA3AF]">
                        {turn.speaker}
                      </span>
                      <span>{turn.text}</span>
                    </div>
                  ))
                )}
                {interimText && (
                  <p className="font-mono text-xs italic text-[#6B7280] dark:text-[#9CA3AF]">
                    Hearing: {interimText}
                  </p>
                )}
              </div>
            </div>

            {activeTab === 'assistant' && (
              <div className="mt-4 flex items-center gap-2 border-t border-[var(--k-border)] pt-3 ">
                <input
                  type="text"
                  value={textTurnInput}
                  onChange={(e) => setTextTurnInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSendTextTurn();
                  }}
                  disabled={liveStatus !== 'live'}
                  placeholder={
                    liveStatus === 'live'
                      ? 'Send text turn into active voice session...'
                      : 'Start live session to inject text turns...'
                  }
                  className="min-h-[40px] flex-1 rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-3 text-sm text-[#111318] disabled:opacity-50 dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                />
                <button
                  type="button"
                  disabled={liveStatus !== 'live' || !textTurnInput.trim()}
                  onClick={handleSendTextTurn}
                  aria-label="Send text prompt to live session"
                  className="inline-flex h-[40px] w-[40px] items-center justify-center rounded-lg bg-[#111318] text-white disabled:opacity-40 dark:bg-[#1E40AF]"
                >
                  <Send className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* TTS & AUDIO CLIP STUDIO */
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Speech Studio Card */}
          <div className="space-y-4 rounded-xl border border-[var(--k-border)] bg-white p-5 dark:bg-[var(--k-surface-muted)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#111318] dark:text-white">
                  Studio Speech & Dual-Speaker Podcast Synth
                </h2>
                <p className="mt-0.5 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                  Generates playable 24kHz WAV narration for single-voice briefings or dual-speaker podcasts.
                </p>
              </div>

              <div className="inline-flex rounded-lg border border-[var(--k-border)] p-0.5 dark:border-[#2A3142]">
                <button
                  type="button"
                  onClick={() => setScreenplay((p) => ({...p, mode: 'single'}))}
                  className={`rounded-md px-3 py-1 text-xs font-semibold ${
                    screenplay.mode === 'single'
                      ? 'bg-[#111318] text-white dark:bg-[#1E40AF]'
                      : 'text-[#525866] dark:text-[#9CA3AF]'
                  }`}
                >
                  Single
                </button>
                <button
                  type="button"
                  onClick={() => setScreenplay((p) => ({...p, mode: 'dual'}))}
                  className={`rounded-md px-3 py-1 text-xs font-semibold ${
                    screenplay.mode === 'dual'
                      ? 'bg-[#111318] text-white dark:bg-[#1E40AF]'
                      : 'text-[#525866] dark:text-[#9CA3AF]'
                  }`}
                >
                  Dual Speaker
                </button>
              </div>
            </div>

            {screenplay.mode === 'single' ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
                    Voice
                    <select
                      value={screenplay.voiceName}
                      onChange={(e) =>
                        setScreenplay((p) => ({...p, voiceName: e.target.value}))
                      }
                      className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-2.5 py-2 text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                    >
                      {voices.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.displayName}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
                    Delivery Style
                    <input
                      type="text"
                      value={screenplay.style}
                      onChange={(e) => setScreenplay((p) => ({...p, style: e.target.value}))}
                      className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-2.5 py-2 text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                    />
                  </label>
                </div>

                <label className="block text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
                  Script
                  <textarea
                    rows={4}
                    value={screenplay.singleText}
                    onChange={(e) =>
                      setScreenplay((p) => ({...p, singleText: e.target.value}))
                    }
                    className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] p-2.5 text-sm text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
                  />
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-[#6B7280]">Insert cue:</span>
                  {EXPRESSIVE_CUES.map((cue) => (
                    <button
                      key={cue}
                      type="button"
                      onClick={() => insertCue('single', cue)}
                      className="rounded border border-[var(--k-border)] bg-[#F8FAFC] px-2 py-0.5 font-mono text-[11px] text-[#111318] hover:border-[#1E40AF] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-[#CBD2DF]"
                    >
                      {cue}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] p-3 dark:bg-[var(--k-surface-muted)]">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <input
                      type="text"
                      aria-label="Speaker A name"
                      value={screenplay.speakerAName}
                      onChange={(e) =>
                        setScreenplay((p) => ({...p, speakerAName: e.target.value}))
                      }
                      className="rounded-lg border border-[var(--k-border)] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#111318] dark:border-[#2A3142] dark:bg-[#0D1017] dark:text-white"
                    />
                    <select
                      aria-label="Speaker A voice"
                      value={screenplay.speakerAVoice}
                      onChange={(e) =>
                        setScreenplay((p) => ({...p, speakerAVoice: e.target.value}))
                      }
                      className="rounded-lg border border-[var(--k-border)] bg-white px-2.5 py-1.5 text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[#0D1017] dark:text-white"
                    >
                      {voices.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.displayName}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      aria-label="Speaker A style"
                      value={screenplay.speakerAStyle}
                      onChange={(e) =>
                        setScreenplay((p) => ({...p, speakerAStyle: e.target.value}))
                      }
                      className="rounded-lg border border-[var(--k-border)] bg-white px-2.5 py-1.5 text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[#0D1017] dark:text-white"
                    />
                  </div>
                  <textarea
                    rows={3}
                    aria-label="Speaker A dialogue"
                    value={screenplay.speakerAText}
                    onChange={(e) =>
                      setScreenplay((p) => ({...p, speakerAText: e.target.value}))
                    }
                    className="mt-2 w-full rounded-lg border border-[var(--k-border)] bg-white p-2 text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[#0D1017] dark:text-white"
                  />
                </div>

                <div className="rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] p-3 dark:bg-[var(--k-surface-muted)]">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <input
                      type="text"
                      aria-label="Speaker B name"
                      value={screenplay.speakerBName}
                      onChange={(e) =>
                        setScreenplay((p) => ({...p, speakerBName: e.target.value}))
                      }
                      className="rounded-lg border border-[var(--k-border)] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#111318] dark:border-[#2A3142] dark:bg-[#0D1017] dark:text-white"
                    />
                    <select
                      aria-label="Speaker B voice"
                      value={screenplay.speakerBVoice}
                      onChange={(e) =>
                        setScreenplay((p) => ({...p, speakerBVoice: e.target.value}))
                      }
                      className="rounded-lg border border-[var(--k-border)] bg-white px-2.5 py-1.5 text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[#0D1017] dark:text-white"
                    >
                      {voices.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.displayName}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      aria-label="Speaker B style"
                      value={screenplay.speakerBStyle}
                      onChange={(e) =>
                        setScreenplay((p) => ({...p, speakerBStyle: e.target.value}))
                      }
                      className="rounded-lg border border-[var(--k-border)] bg-white px-2.5 py-1.5 text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[#0D1017] dark:text-white"
                    />
                  </div>
                  <textarea
                    rows={3}
                    aria-label="Speaker B dialogue"
                    value={screenplay.speakerBText}
                    onChange={(e) =>
                      setScreenplay((p) => ({...p, speakerBText: e.target.value}))
                    }
                    className="mt-2 w-full rounded-lg border border-[var(--k-border)] bg-white p-2 text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[#0D1017] dark:text-white"
                  />
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-[#6B7280]">Insert cue (B):</span>
                    {EXPRESSIVE_CUES.map((cue) => (
                      <button
                        key={cue}
                        type="button"
                        onClick={() => insertCue('B', cue)}
                        className="rounded border border-[var(--k-border)] bg-white px-2 py-0.5 font-mono text-[11px] text-[#111318] hover:border-[#1E40AF] dark:border-[#2A3142] dark:bg-[#0D1017] dark:text-[#CBD2DF]"
                      >
                        {cue}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={ttsBusy}
              onClick={() => void handleGenerateTts()}
              className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg bg-[#111318] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-50 dark:bg-[#1E40AF]"
            >
              <Play className="h-4 w-4" />
              {ttsBusy ? 'Synthesizing WAV Audio...' : 'Synthesize WAV'}
            </button>

            {ttsAudioUrl && (
              <div className="space-y-2 rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] p-3 dark:bg-[var(--k-surface-muted)]">
                <div className="flex items-center justify-between text-xs text-[#474D59] dark:text-[#CBD2DF]">
                  <span className="font-mono">{ttsModelUsed}</span>
                  <a
                    href={ttsAudioUrl}
                    download="kestrel-studio-audio.wav"
                    className="inline-flex items-center gap-1 font-semibold text-[#1E40AF] dark:text-[#93C5FD]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download WAV
                  </a>
                </div>
                <audio controls src={ttsAudioUrl} className="w-full" />
              </div>
            )}
          </div>

          {/* Recorded / Uploaded Clip Transcriber */}
          <div className="space-y-4 rounded-xl border border-[var(--k-border)] bg-white p-5 dark:bg-[var(--k-surface-muted)]">
            <div>
              <h2 className="text-sm font-semibold text-[#111318] dark:text-white">
                Audio Clip Recorder & File Transcriber
              </h2>
              <p className="mt-0.5 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                Record voice memos or upload audio clips for accurate speaker-aware transcription.
              </p>
            </div>

            <label className="block text-xs font-medium text-[#474D59] dark:text-[#CBD2DF]">
              Optional Transcription Focus Prompt
              <input
                type="text"
                placeholder="e.g., Extract action items and architectural decisions..."
                value={transcribePrompt}
                onChange={(e) => setTranscribePrompt(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] px-3 py-2 text-xs text-[#111318] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
              />
            </label>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={transcribeBusy}
                onClick={() => void handleToggleRecordClip()}
                className={`inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold ${
                  isRecordingClip
                    ? 'bg-[#B91C1C] text-white'
                    : 'border border-[var(--k-border)] bg-white text-[#111318] hover:bg-[#F3F4F6] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white'
                }`}
              >
                {isRecordingClip ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                {isRecordingClip ? 'Stop & Transcribe' : 'Record Voice Memo'}
              </button>

              <button
                type="button"
                disabled={transcribeBusy}
                onClick={() => audioFileInputRef.current?.click()}
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg border border-[var(--k-border)] bg-white px-4 py-2 text-xs font-semibold text-[#111318] hover:bg-[#F3F4F6] dark:border-[#2A3142] dark:bg-[var(--k-surface-muted)] dark:text-white"
              >
                <Upload className="h-4 w-4" />
                {transcribeBusy ? 'Transcribing...' : 'Upload Audio File'}
              </button>
              <input
                ref={audioFileInputRef}
                type="file"
                accept="audio/*"
                onChange={(e) => void handleUploadAudioFile(e)}
                className="hidden"
              />
            </div>

            <div className="rounded-lg border border-[var(--k-border)] bg-[#F8FAFC] p-3 dark:bg-[#0D1017]">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#6B7280] dark:text-[#9CA3AF]">
                Transcript Output
              </p>
              <pre className="mt-2 max-h-[280px] min-h-[160px] overflow-auto whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-[#111318] dark:text-[#E5E7EB]">
                {transcribedOutput ||
                  'Transcribed text and executive summary will appear here once an audio clip finishes processing.'}
              </pre>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
