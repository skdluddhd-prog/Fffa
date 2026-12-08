import express from 'express';
import type {Request, Response} from 'express';
import {requireAuthIfEnrolled} from '../auth/authSession.ts';
import {
  deleteArtifactObject,
  downloadArtifactObject,
  listArtifactObjects,
  sanitizeObjectKey,
  uploadArtifactObject,
} from '../storage/objectStorage.ts';
import {
  generateSpeechWav,
  listAvailableVoices,
  transcribeAudioClip,
} from './voiceService.ts';

export const voiceRouter = express.Router();

voiceRouter.get('/voices', requireAuthIfEnrolled, async (_req: Request, res: Response) => {
  try {
    const out = await listAvailableVoices();
    res.json(out);
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Failed to load voices.'});
  }
});

voiceRouter.post('/tts', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const mode = req.body?.mode === 'dual' ? 'dual' : 'single';
  const text = typeof req.body?.text === 'string' ? req.body.text : '';
  const voiceName = typeof req.body?.voiceName === 'string' ? req.body.voiceName : 'Kore';
  const style = typeof req.body?.style === 'string' ? req.body.style : undefined;

  try {
    const result = await generateSpeechWav({
      mode,
      text,
      voiceName,
      style,
      speakerAName:
        typeof req.body?.speakerAName === 'string' ? req.body.speakerAName : undefined,
      speakerAVoice:
        typeof req.body?.speakerAVoice === 'string' ? req.body.speakerAVoice : undefined,
      speakerAText:
        typeof req.body?.speakerAText === 'string' ? req.body.speakerAText : undefined,
      speakerAStyle:
        typeof req.body?.speakerAStyle === 'string' ? req.body.speakerAStyle : undefined,
      speakerBName:
        typeof req.body?.speakerBName === 'string' ? req.body.speakerBName : undefined,
      speakerBVoice:
        typeof req.body?.speakerBVoice === 'string' ? req.body.speakerBVoice : undefined,
      speakerBText:
        typeof req.body?.speakerBText === 'string' ? req.body.speakerBText : undefined,
      speakerBStyle:
        typeof req.body?.speakerBStyle === 'string' ? req.body.speakerBStyle : undefined,
    });
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'TTS generation failed.';
    res.status(400).json({error: msg});
  }
});

voiceRouter.post('/transcribe', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType : '';
  const data = typeof req.body?.data === 'string' ? req.body.data : '';
  const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt : undefined;

  if (!mimeType || !data) {
    res.status(400).json({error: 'Audio mimeType and base64 data are required.'});
    return;
  }
  if (data.length > 10_000_000) {
    res.status(413).json({error: 'Audio clip exceeds the 10MB base64 limit.'});
    return;
  }

  try {
    const out = await transcribeAudioClip({mimeType, base64Data: data, prompt});
    res.json(out);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Audio transcription failed.',
    });
  }
});

voiceRouter.get('/snapshots', requireAuthIfEnrolled, async (_req: Request, res: Response) => {
  try {
    const listed = await listArtifactObjects('voice-sessions/');
    res.json(listed);
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Unable to list voice sessions.'});
  }
});

voiceRouter.post('/snapshots', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const session = req.body?.session as Record<string, unknown> | undefined;
  if (!session || typeof session !== 'object') {
    res.status(400).json({error: 'Valid voice session payload is required.'});
    return;
  }
  const title =
    typeof session.title === 'string' && session.title.trim()
      ? session.title.trim()
      : 'voice-transcript';
  const slug = title.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 48) || 'voice-transcript';
  const key = sanitizeObjectKey(`voice-sessions/${Date.now()}-${slug}.json`);
  if (!key) {
    res.status(400).json({error: 'Invalid voice snapshot key.'});
    return;
  }

  try {
    const payload = JSON.stringify({
      savedAt: new Date().toISOString(),
      session,
    });
    const uploaded = await uploadArtifactObject({
      key,
      data: Buffer.from(payload, 'utf8'),
      contentType: 'application/json',
    });
    res.status(201).json(uploaded);
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Failed to archive voice session.'});
  }
});

voiceRouter.get(
  '/snapshots/load',
  requireAuthIfEnrolled,
  async (req: Request, res: Response) => {
    const key = typeof req.query.key === 'string' ? req.query.key.trim() : '';
    if (!key || !key.startsWith('voice-sessions/')) {
      res.status(400).json({error: 'Valid voice snapshot key is required.'});
      return;
    }
    try {
      const downloaded = await downloadArtifactObject(key);
      if (!downloaded) {
        res.status(404).json({error: 'Voice snapshot not found.'});
        return;
      }
      const parsed = JSON.parse(downloaded.body.toString('utf8')) as {session?: unknown};
      res.json({key: downloaded.key, mode: downloaded.mode, session: parsed.session});
    } catch (err) {
      res.status(500).json({error: err instanceof Error ? err.message : 'Unable to load voice session.'});
    }
  },
);

voiceRouter.delete('/snapshots', requireAuthIfEnrolled, async (req: Request, res: Response) => {
  const key = typeof req.query.key === 'string' ? req.query.key.trim() : '';
  if (!key || !key.startsWith('voice-sessions/')) {
    res.status(400).json({error: 'Valid voice snapshot key is required.'});
    return;
  }
  try {
    const out = await deleteArtifactObject(key);
    res.json(out);
  } catch (err) {
    res.status(500).json({error: err instanceof Error ? err.message : 'Failed to delete voice session.'});
  }
});
