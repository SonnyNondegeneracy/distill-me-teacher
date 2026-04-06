/**
 * tts.mjs — TTS synthesis + voice cloning for teaching
 *
 * Reused from distill-me-vtuber, stripped of expression/action polish.
 * DashScope CosyVoice WebSocket API.
 *
 * Endpoints:
 *   POST /api/tts        — synthesize text to audio
 *   POST /api/tts/clone  — clone voice from audio file
 *   GET  /api/tts/audio-files — list cloneable audio files
 */

import { Router } from 'express';
import { readFile, readdir, unlink } from 'fs/promises';
import { join, extname } from 'path';
import { existsSync } from 'fs';
import { homedir, tmpdir } from 'os';
import { randomUUID } from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import multer from 'multer';
import WebSocket from 'ws';
import { getSettings, saveSettings } from './config.mjs';

const execFileAsync = promisify(execFile);

const AUDIO_EXTS = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.flac', '.aac']);

/** Synthesize text via DashScope CosyVoice WebSocket */
async function synthesize(text, options = {}) {
  const settings = getSettings();
  const apiKey = settings.dashscope?.apiKey;
  if (!apiKey) throw new Error('No DashScope API key configured');

  const voiceId = options.voice || settings.dashscope?.voiceId || 'longanyang';
  const model = settings.dashscope?.ttsModel || 'cosyvoice-v3-flash';
  const rate = options.rate ?? settings.voice?.rate ?? 1.0;
  const pitch = options.pitch ?? settings.voice?.pitch ?? 1.0;
  const volume = options.volume ?? settings.voice?.volume ?? 50;

  return new Promise((resolve, reject) => {
    const taskId = randomUUID();
    const chunks = [];

    const ws = new WebSocket(
      'wss://dashscope.aliyuncs.com/api-ws/v1/inference',
      { headers: { Authorization: `Bearer ${apiKey}` } }
    );

    const timeout = setTimeout(() => {
      ws.close();
      reject(new Error('TTS timeout'));
    }, 30000);

    ws.on('open', () => {
      // Step 1: run-task (empty input, duplex streaming)
      ws.send(JSON.stringify({
        header: { action: 'run-task', task_id: taskId, streaming: 'duplex' },
        payload: {
          task_group: 'audio',
          task: 'tts',
          function: 'SpeechSynthesizer',
          model,
          parameters: {
            text_type: 'PlainText',
            voice: voiceId,
            format: 'mp3',
            sample_rate: 22050,
            volume,
            rate,
            pitch,
          },
          input: {},
        },
      }));
    });

    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        chunks.push(Buffer.from(data));
        return;
      }

      const msg = JSON.parse(data.toString());
      const event = msg.header?.event;

      if (event === 'task-started') {
        // Step 2: send text
        ws.send(JSON.stringify({
          header: { action: 'continue-task', task_id: taskId, streaming: 'duplex' },
          payload: { input: { text } },
        }));
        // Step 3: finish
        ws.send(JSON.stringify({
          header: { action: 'finish-task', task_id: taskId, streaming: 'duplex' },
          payload: { input: {} },
        }));
      } else if (event === 'task-finished') {
        clearTimeout(timeout);
        ws.close();
        resolve(Buffer.concat(chunks));
      } else if (event === 'task-failed') {
        clearTimeout(timeout);
        ws.close();
        reject(new Error(msg.header?.error_message || 'TTS synthesis failed'));
      }
    });

    ws.on('error', (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });
}

/** Clone voice from audio */
async function cloneVoice(filePath, name) {
  const settings = getSettings();
  const apiKey = settings.dashscope?.apiKey;
  if (!apiKey) throw new Error('No DashScope API key');

  // Extract first 10 seconds, convert to small mp3 for upload
  const wavPath = join(tmpdir(), `clone-${randomUUID()}.mp3`);
  await execFileAsync('ffmpeg', ['-y', '-i', filePath, '-t', '10', '-ar', '16000', '-ac', '1', '-b:a', '48k', wavPath]);

  // Upload to tmpfiles.org
  const wavData = await readFile(wavPath);
  const uploadForm = new FormData();
  uploadForm.append('file', new Blob([wavData], { type: 'audio/mpeg' }), 'voice.mp3');
  const uploadResp = await fetch('https://tmpfiles.org/api/v1/upload', { method: 'POST', body: uploadForm });
  const uploadJson = await uploadResp.json();
  if (!uploadJson.data?.url) throw new Error('Upload failed: ' + JSON.stringify(uploadJson));
  const publicUrl = uploadJson.data.url.replace('tmpfiles.org/', 'tmpfiles.org/dl/').replace('http://', 'https://');

  await unlink(wavPath).catch(() => {});

  // DashScope voice enrollment
  const ttsModel = settings.dashscope?.ttsModel || 'cosyvoice-v3-flash';
  const prefix = (name || 'voice').replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 10) || 'voice';
  const enrollResp = await fetch('https://dashscope.aliyuncs.com/api/v1/services/audio/tts/customization', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'voice-enrollment',
      input: { action: 'create_voice', target_model: ttsModel, prefix, url: publicUrl },
    }),
  });
  const enrollJson = await enrollResp.json();
  const voiceId = enrollJson.output?.voice_id;
  if (!voiceId) throw new Error('Voice enrollment failed: ' + JSON.stringify(enrollJson));

  // Save to config
  const cloned = settings.dashscope.clonedVoices || [];
  cloned.push({ voiceId, name: name || 'cloned', createdAt: new Date().toISOString() });
  await saveSettings({ dashscope: { ...settings.dashscope, voiceId, clonedVoices: cloned } });

  return { voiceId, name: name || 'cloned' };
}

export function createTTSRouter() {
  const router = Router();

  // Synthesize
  router.post('/', async (req, res) => {
    try {
      const { text, voice, rate, pitch, volume } = req.body;
      if (!text) return res.status(400).json({ error: 'text required' });

      const audio = await synthesize(text, { voice, rate, pitch, volume });
      res.set('Content-Type', 'audio/mpeg');
      res.send(audio);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Clone from upload
  const upload = multer({ dest: tmpdir() });
  router.post('/clone', upload.single('audio'), async (req, res) => {
    try {
      let filePath, name;

      if (req.file) {
        filePath = req.file.path;
        name = req.body?.name || req.file.originalname?.replace(/\.[^.]+$/, '') || 'uploaded';
      } else if (req.body?.filePath) {
        filePath = req.body.filePath;
        name = req.body.name || 'cloned';
      } else {
        return res.status(400).json({ error: 'No audio provided' });
      }

      const result = await cloneVoice(filePath, name);

      // Cleanup uploaded temp file
      if (req.file) await unlink(req.file.path).catch(() => {});

      res.json(result);
    } catch (err) {
      if (req.file) await unlink(req.file.path).catch(() => {});
      res.status(500).json({ error: err.message });
    }
  });

  // List audio files from persona uploads
  router.get('/audio-files', async (_req, res) => {
    const settings = getSettings();
    const slug = settings.persona?.slug;
    if (!slug) return res.json([]);

    const dirs = [
      join(homedir(), '.claude', 'distill_me', slug, 'uploads'),
      join(homedir(), '.claude', 'distill_me', slug, 'knowledge_uploads'),
    ];

    const files = [];
    for (const dir of dirs) {
      if (!existsSync(dir)) continue;
      try {
        const entries = await readdir(dir);
        for (const entry of entries) {
          if (AUDIO_EXTS.has(extname(entry).toLowerCase())) {
            files.push({ name: entry, path: join(dir, entry) });
          }
        }
      } catch {}
    }
    res.json(files);
  });

  return router;
}
