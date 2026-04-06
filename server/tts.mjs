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
    const ws = new WebSocket(
      'wss://dashscope.aliyuncs.com/api-ws/v1/inference',
      { headers: { Authorization: `Bearer ${apiKey}` } }
    );

    const chunks = [];
    let resolved = false;

    ws.on('open', () => {
      ws.send(JSON.stringify({
        header: { action: 'run-task', task_id: randomUUID(), streaming: 'duplex' },
        payload: {
          model,
          task_group: 'audio',
          task: 'tts',
          function: 'SpeechSynthesizer',
          input: { text },
          parameters: {
            voice: voiceId,
            format: 'mp3',
            rate,
            pitch,
            volume,
          },
        },
      }));
    });

    ws.on('message', (data) => {
      if (Buffer.isBuffer(data)) {
        chunks.push(data);
      } else {
        try {
          const msg = JSON.parse(data.toString());
          if (msg.header?.code && msg.header.code !== 0) {
            if (!resolved) {
              resolved = true;
              reject(new Error(msg.header.message || `TTS error ${msg.header.code}`));
              ws.close();
            }
          }
          if (msg.header?.event === 'task-finished') {
            if (!resolved) {
              resolved = true;
              resolve(Buffer.concat(chunks));
              ws.close();
            }
          }
        } catch {}
      }
    });

    ws.on('error', (err) => {
      if (!resolved) { resolved = true; reject(err); }
    });

    ws.on('close', () => {
      if (!resolved) { resolved = true; resolve(Buffer.concat(chunks)); }
    });

    // Timeout
    setTimeout(() => {
      if (!resolved) {
        resolved = true;
        reject(new Error('TTS timeout'));
        ws.close();
      }
    }, 30000);
  });
}

/** Clone voice from audio */
async function cloneVoice(filePath, name) {
  const settings = getSettings();
  const apiKey = settings.dashscope?.apiKey;
  if (!apiKey) throw new Error('No DashScope API key');

  // Convert to 16kHz mono wav
  const wavPath = join(tmpdir(), `clone-${randomUUID()}.wav`);
  await execFileAsync('ffmpeg', ['-y', '-i', filePath, '-ar', '16000', '-ac', '1', '-f', 'wav', wavPath]);

  // Upload to tmpfiles.org
  const wavData = await readFile(wavPath);
  const formData = new FormData();
  const blob = new Blob([wavData], { type: 'audio/wav' });
  const file = new File([blob], 'voice.wav', { type: 'audio/wav' });
  formData.append('file', file);
  const uploadResp = await fetch('https://tmpfiles.org/api/v1/upload', { method: 'POST', body: formData });
  const uploadJson = await uploadResp.json();
  if (!uploadJson.data?.url) throw new Error('Upload failed');
  const publicUrl = uploadJson.data.url.replace('tmpfiles.org/', 'tmpfiles.org/dl/').replace('http://', 'https://');

  await unlink(wavPath).catch(() => {});

  // DashScope voice enrollment
  const ttsModel = settings.dashscope?.ttsModel || 'cosyvoice-v3-flash';
  const prefix = (name || 'voice').replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 9);
  const enrollResp = await fetch('https://dashscope.aliyuncs.com/api/v1/services/audio/tts/customization', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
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
