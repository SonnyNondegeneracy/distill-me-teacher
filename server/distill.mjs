/**
 * distill.mjs — Teaching distillation backend (v2)
 *
 * Simplified pipeline:
 *   Upload audio recording → Voice clone + STT transcription → Speaking style distillation
 *
 * Two upload channels:
 *   - Audio recording → voice clone + speaking style (style_profile.json)
 *   - Knowledge base (knowledge/) — never-expiring knowledge with hierarchical tags
 *
 * Endpoints:
 *   POST /api/distill/audio          — upload audio + start distillation (SSE)
 *   POST /api/distill/knowledge/upload — upload knowledge base materials
 *   POST /api/distill/knowledge/process — process knowledge files (SSE)
 *   GET  /api/distill/knowledge/files — list uploaded knowledge files
 *   GET  /api/distill/style           — get current style profile
 *   DELETE /api/distill/knowledge/files/:name — delete knowledge file
 */

import { Router, json as jsonMiddleware } from 'express';
import multer from 'multer';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { readFile, readdir, stat, mkdir, unlink, writeFile } from 'fs/promises';
import { join, extname, basename } from 'path';
import { existsSync, readdirSync } from 'fs';
import { tmpdir, homedir } from 'os';
import { randomUUID } from 'crypto';
import Anthropic from '@anthropic-ai/sdk';
import { getSettings, saveSettings } from './config.mjs';

const execFileAsync = promisify(execFile);

const TEXT_EXTS = new Set(['.txt', '.md', '.log', '.rst', '.json', '.csv', '.docx', '.doc', '.pdf', '.rtf']);
const AUDIO_EXTS = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.flac', '.aac']);

function personaDir(slug) {
  return join(homedir(), '.claude', 'distill_me', slug);
}

function knowledgeDir(slug) {
  return join(personaDir(slug), 'knowledge_uploads');
}

function toolPath(toolName) {
  const settings = getSettings();
  return join(settings.distillMePath, 'tools', toolName);
}

function modelPath(scriptName) {
  const settings = getSettings();
  return join(settings.distillMePath, 'model', scriptName);
}

/** Extract text from LLM response content (handles thinking blocks) */
function extractText(content) {
  if (!content?.length) return '';
  const textBlock = content.find(b => b.type === 'text');
  return textBlock?.text || content[0]?.text || '';
}

/** Run a distill-me CLI tool */
async function runTool(script, args, timeout = 60000) {
  const { stdout } = await execFileAsync('node', [script, ...args], { timeout });
  return JSON.parse(stdout);
}

/** Run a python script */
async function runPython(script, args, timeout = 120000) {
  const { stdout, stderr } = await execFileAsync('python3', [script, ...args], { timeout });
  if (stderr) console.log('[distill python]', stderr.slice(0, 500));
  return stdout;
}

/** Create Anthropic client from settings */
function getClient() {
  const settings = getSettings();
  return new Anthropic({
    apiKey: settings.anthropic.apiKey,
    baseURL: settings.anthropic.baseUrl,
  });
}

/** Read text content from any supported file */
async function readTextContent(filePath) {
  const ext = extname(filePath).toLowerCase();
  if (ext === '.docx' || ext === '.doc') {
    const { stdout } = await execFileAsync('python3', ['-c', `
import docx, sys
doc = docx.Document(sys.argv[1])
print('\\n'.join(p.text for p in doc.paragraphs))
`, filePath], { timeout: 30000 });
    return stdout;
  }
  if (ext === '.pdf') {
    const { stdout } = await execFileAsync('pdftotext', ['-layout', filePath, '-'], { timeout: 30000 });
    return stdout;
  }
  return await readFile(filePath, 'utf-8');
}

/** SSE helper */
function sendSSE(res, event, data) {
  try {
    if (!res.writableEnded) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  } catch { /* Connection closed */ }
}

// ── Audio Distillation Pipeline ──

/**
 * Transcribe audio via DashScope paraformer-v2 (async file API).
 * Splits long audio into <=5min segments, transcribes each, merges.
 */
async function transcribeAudio(audioPath, res) {
  const settings = getSettings();
  const apiKey = settings.dashscope?.apiKey;
  if (!apiKey) throw new Error('No DashScope API key configured');

  // Get audio duration
  const { stdout: probeOut } = await execFileAsync('ffprobe', [
    '-v', 'quiet', '-show_entries', 'format=duration',
    '-of', 'csv=p=0', audioPath,
  ]);
  const duration = parseFloat(probeOut.trim());
  console.log(`[STT] Audio duration: ${duration.toFixed(1)}s`);

  const segmentDuration = 60; // 1 minute segments for reliable upload
  const segments = [];

  // Always convert and split — even short audio needs WAV conversion
  const numSegments = Math.max(1, Math.ceil(duration / segmentDuration));
  for (let i = 0; i < numSegments; i++) {
    const start = i * segmentDuration;
    const segPath = join(tmpdir(), `stt-seg-${randomUUID()}.wav`);
    await execFileAsync('ffmpeg', [
      '-y', '-i', audioPath,
      '-ss', String(start), '-t', String(segmentDuration),
      '-ar', '16000', '-ac', '1', '-f', 'wav', segPath,
    ]);
    segments.push(segPath);
  }
  if (numSegments > 1) {
    sendSSE(res, 'progress', { step: 'stt', status: 'running', message: `分为${numSegments}段转写` });
  }

  // Transcribe each segment via DashScope compatible-mode (direct file upload)
  let fullTranscript = '';
  for (let i = 0; i < segments.length; i++) {
    const segPath = segments[i];
    sendSSE(res, 'progress', { step: 'stt', status: 'running', current: i + 1, total: segments.length });

    const audioData = await readFile(segPath);
    const form = new FormData();
    form.append('file', new Blob([audioData], { type: 'audio/wav' }), 'audio.wav');
    form.append('model', 'sensevoice-v1');

    // Try OpenAI-compatible direct upload endpoint
    const resp = await fetch('https://dashscope.aliyuncs.com/compatible-mode/v1/audio/transcriptions', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}` },
      body: form,
    });

    if (!resp.ok) {
      const errText = await resp.text();
      console.error(`[STT] Compatible-mode failed (${resp.status}):`, errText.slice(0, 500));
      // Fallback: try paraformer-v2
      const form2 = new FormData();
      form2.append('file', new Blob([audioData], { type: 'audio/wav' }), 'audio.wav');
      form2.append('model', 'paraformer-v2');
      const resp2 = await fetch('https://dashscope.aliyuncs.com/compatible-mode/v1/audio/transcriptions', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${apiKey}` },
        body: form2,
      });
      if (!resp2.ok) {
        const errText2 = await resp2.text();
        console.error(`[STT] Paraformer fallback failed (${resp2.status}):`, errText2.slice(0, 500));
        throw new Error(`STT failed (${resp2.status}): ${errText2.slice(0, 200)}`);
      }
      const json2 = await resp2.json();
      console.log(`[STT] Paraformer result:`, JSON.stringify(json2).slice(0, 300));
      fullTranscript += (fullTranscript ? '\n\n' : '') + (json2.text || '');
    } else {
      const json = await resp.json();
      console.log(`[STT] SenseVoice result:`, JSON.stringify(json).slice(0, 300));
      fullTranscript += (fullTranscript ? '\n\n' : '') + (json.text || '');
    }

    await unlink(segPath).catch(() => {});
  }

  return fullTranscript;
}

/**
 * Clone voice from audio (uses first 60 seconds).
 */
async function cloneVoice(audioPath, name) {
  const settings = getSettings();
  const apiKey = settings.dashscope?.apiKey;
  if (!apiKey) throw new Error('No DashScope API key');

  // Extract first 10 seconds, convert to small mp3 for upload
  const wavPath = join(tmpdir(), `clone-${randomUUID()}.mp3`);
  await execFileAsync('ffmpeg', ['-y', '-i', audioPath, '-t', '10', '-ar', '16000', '-ac', '1', '-b:a', '48k', wavPath]);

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
  const prefix = (name || 'voice').replace(/_/g, '-').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10) || 'voice';
  const enrollResp = await fetch('https://dashscope.aliyuncs.com/api/v1/services/audio/tts/customization', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ model: 'voice-enrollment', input: { action: 'create_voice', target_model: ttsModel, prefix, url: publicUrl } }),
  });
  const enrollJson = await enrollResp.json();
  const voiceId = enrollJson.output?.voice_id;
  if (!voiceId) throw new Error('Voice enrollment failed: ' + JSON.stringify(enrollJson));

  // Save to config
  const cloned = settings.dashscope.clonedVoices || [];
  cloned.push({ voiceId, name: name || 'cloned', createdAt: new Date().toISOString() });
  await saveSettings({ dashscope: { ...settings.dashscope, voiceId, clonedVoices: cloned } });
  return voiceId;
}

/**
 * Distill speaking style from transcribed text via LLM.
 */
async function distillSpeakingStyle(transcript, slug) {
  const client = getClient();
  const settings = getSettings();

  const resp = await client.messages.create({
    model: settings.anthropic.model,
    max_tokens: 2048,
    system: STYLE_DISTILLER_PROMPT,
    messages: [{ role: 'user', content: `请分析以下教师录音转写文本，提取语言风格：\n\n${transcript.slice(0, 15000)}` }],
  });

  const text = extractText(resp.content);
  const jsonMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/) || [null, text];
  let styleProfile;
  try {
    styleProfile = JSON.parse(jsonMatch[1].trim());
  } catch {
    const objMatch = text.match(/\{[\s\S]*\}/);
    styleProfile = JSON.parse(objMatch[0]);
  }

  // Save style profile
  const profilePath = join(personaDir(slug), 'style_profile.json');
  await mkdir(personaDir(slug), { recursive: true });
  await writeFile(profilePath, JSON.stringify(styleProfile, null, 2), 'utf-8');

  return styleProfile;
}

/** Load style profile for a persona */
async function loadStyleProfile(slug) {
  const profilePath = join(personaDir(slug), 'style_profile.json');
  if (!existsSync(profilePath)) return null;
  try {
    return JSON.parse(await readFile(profilePath, 'utf-8'));
  } catch {
    return null;
  }
}

/** Load teacher profile (personality, values, etc.) */
async function loadTeacherProfile(slug) {
  // Try teacher_profile.json first (teaching-specific), fallback to profile.json
  for (const name of ['teacher_profile.json', 'profile.json']) {
    const p = join(personaDir(slug), name);
    if (existsSync(p)) {
      try {
        return JSON.parse(await readFile(p, 'utf-8'));
      } catch {}
    }
  }
  return null;
}

// ── Prompts ──

const STYLE_DISTILLER_PROMPT = `# 语言风格蒸馏提示词

你是一个语言风格分析专家。你的任务是从教师的录音转写文本中提取其说话风格特征。

## 输出格式

输出为 JSON：

\`\`\`json
{
  "name": "教师名字（如能从录音中判断）或 null",
  "catchphrases": ["口头禅1", "口头禅2"],
  "tone": "描述整体语气（如：严谨但不失幽默、温和鼓励型、直接犀利型等）",
  "formality": 0.0-1.0,
  "explanation_style": "描述解释习惯（如：喜欢用生活类比、先给结论再推导、用反问引导思考等）",
  "sentence_patterns": ["描述句式特点，如：喜欢用短句、常用反问句、爱用排比等"],
  "humor_style": "幽默风格描述或 null",
  "emphasis_patterns": ["强调方式，如：会重复关键词、用'注意'/'记住'引出重点"],
  "filler_words": ["嗯", "那个", "对吧"],
  "verbosity": "简洁/适中/详细",
  "example_phrases": ["录音中体现风格的典型句子（原文摘录）"]
}
\`\`\`

## 分析原则

1. **基于证据**：每个结论都应在转写文本中有支持
2. **关注教学语境**：重点分析教学场景中的说话风格
3. **提取典型句子**：找出最能体现该教师风格的原句
4. **区分个人风格和通用表达**：只提取有辨识度的特征
`;

const KNOWLEDGE_EXTRACTOR_PROMPT = `# 知识记忆提取提示词 / Knowledge Memory Extraction Prompt

你是一个知识提取专家。你的任务是从教学材料中提取出结构化的知识记忆。

## 输出格式

对于每段材料，提取知识点。每条输出为 JSON 数组：

\`\`\`json
[{
  "category": "knowledge",
  "subcategory": "科目/章节",
  "topic": "知识点slug（英文，用-连接）",
  "type": "semantic",
  "importance": 0.8-1.0,
  "decay": false,
  "tags": ["科目", "章节", "知识点关键词"],
  "keywords": ["关键术语1", "关键术语2"],
  "body": "知识点内容（清晰、结构化的解释）",
  "prerequisites": ["前置知识slug"],
  "difficulty": "basic|intermediate|advanced"
}]
\`\`\`

## 提取原则

1. **结构化**：每条知识聚焦一个概念/定理/方法
2. **清晰表述**：用教学语言描述，不是原文摘抄
3. **标注关键词**：提取该知识点的核心术语
4. **标注前置知识**：标明理解该知识点需要先掌握什么
5. **难度分级**：根据内容复杂度评定难度
6. **高重要性**：知识记忆默认 importance >= 0.8
7. **不过期**：所有知识记忆 decay: false
`;

// ── Audio Distillation Pipeline ──

async function audioDistillPipeline(res, audioPath, slug, name) {
  try {
    await mkdir(personaDir(slug), { recursive: true });

    // Step 1: Voice clone (first 60 seconds)
    sendSSE(res, 'progress', { step: 'clone', status: 'running' });
    let voiceId;
    try {
      voiceId = await cloneVoice(audioPath, name || slug);
      sendSSE(res, 'progress', { step: 'clone', status: 'done', voiceId });
    } catch (e) {
      sendSSE(res, 'progress', { step: 'clone', status: 'error', error: e.message });
    }

    // Step 2: STT transcription
    sendSSE(res, 'progress', { step: 'stt', status: 'running' });
    const transcript = await transcribeAudio(audioPath, res);
    sendSSE(res, 'progress', { step: 'stt', status: 'done', length: transcript.length });

    // Save transcript
    await writeFile(join(personaDir(slug), 'transcript.txt'), transcript, 'utf-8');

    // Step 3: Distill speaking style
    sendSSE(res, 'progress', { step: 'style', status: 'running' });
    const styleProfile = await distillSpeakingStyle(transcript, slug);
    sendSSE(res, 'progress', { step: 'style', status: 'done', style: styleProfile });

    // Update persona config
    await saveSettings({ persona: { slug, userId: getSettings().persona?.userId || 'student' } });

    sendSSE(res, 'done', {
      slug,
      voiceId,
      name: styleProfile.name || name || slug,
      transcriptLength: transcript.length,
      style: styleProfile,
    });
  } catch (err) {
    console.error('Audio distill pipeline error:', err);
    sendSSE(res, 'error', { message: err.message });
  }
  if (!res.writableEnded) res.end();
}

// ── Knowledge Processing ──

/** Process knowledge uploads — separate channel with higher importance, no decay */
async function processKnowledge(res, slug) {
  const kDir = knowledgeDir(slug);
  if (!existsSync(kDir)) return;

  sendSSE(res, 'progress', { step: 'knowledge', status: 'running' });
  const settings = getSettings();
  const client = getClient();
  const chunkSize = settings.knowledge?.chunkSize || 8000;
  let knowledgeCount = 0;

  const files = readdirSync(kDir).filter(f => TEXT_EXTS.has(extname(f).toLowerCase()));

  for (let i = 0; i < files.length; i++) {
    const filePath = join(kDir, files[i]);
    const content = await readTextContent(filePath);

    for (let offset = 0; offset < content.length; offset += chunkSize) {
      const chunk = content.slice(offset, offset + chunkSize);
      const inputText = `文件: ${files[i]}\n\n知识材料:\n${chunk}`;

      let memText;
      try {
        const memResp = await client.messages.create({
          model: settings.anthropic.model,
          max_tokens: 4096,
          system: KNOWLEDGE_EXTRACTOR_PROMPT,
          messages: [{ role: 'user', content: inputText }],
        });
        memText = extractText(memResp.content);
      } catch (e) {
        console.error(`Knowledge chunk skipped:`, e.message?.slice(0, 200));
        continue;
      }
      if (!memText) continue;

      const memories = parseMemories(memText);
      for (const mem of memories) {
        if (!mem.topic || !mem.body) continue;
        try {
          const args = [slug, 'knowledge', mem.topic, '--body', mem.body];
          args.push('--type', 'semantic');
          args.push('--importance', String(mem.importance || 0.85));
          const tags = [...(mem.tags || []), ...(mem.keywords || [])];
          if (tags.length) args.push('--tags', tags.join(','));
          await runTool(toolPath('memory-writer.mjs'), args);
          knowledgeCount++;
        } catch (e) {
          console.error('Knowledge memory write error:', e.message);
        }
      }
    }
    sendSSE(res, 'progress', { step: 'knowledge', status: 'running', current: i + 1, total: files.length, count: knowledgeCount });
  }

  // Rebuild index after knowledge injection
  if (knowledgeCount > 0) {
    sendSSE(res, 'progress', { step: 'knowledge_index', status: 'running' });
    const pDir = personaDir(slug);
    const mDir = join(pDir, 'memories');
    await runPython(modelPath('embedder.py'), ['build', mDir, pDir]);
    await runPython(modelPath('cold_start.py'), [pDir]);
    sendSSE(res, 'progress', { step: 'knowledge_index', status: 'done' });
  }

  sendSSE(res, 'progress', { step: 'knowledge', status: 'done', count: knowledgeCount });
  return knowledgeCount;
}

/** Parse memories from LLM response text */
function parseMemories(text) {
  let memories = [];
  try {
    const arrMatch = text.match(/\[[\s\S]*\]/);
    if (arrMatch) {
      memories = JSON.parse(arrMatch[0]);
    } else {
      const objMatches = text.matchAll(/\{[\s\S]*?\n\}/g);
      for (const m of objMatches) {
        try { memories.push(JSON.parse(m[0])); } catch {}
      }
    }
  } catch {
    const objMatches = text.matchAll(/\{[\s\S]*?\n\}/g);
    for (const m of objMatches) {
      try { memories.push(JSON.parse(m[0])); } catch {}
    }
  }
  return memories;
}

/** Walk directory and list files with metadata */
async function listFiles(dir) {
  if (!existsSync(dir)) return [];
  const files = [];
  async function walk(d, prefix) {
    const entries = await readdir(d, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const fullPath = join(d, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath, prefix ? `${prefix}/${entry.name}` : entry.name);
      } else {
        const s = await stat(fullPath);
        const relName = prefix ? `${prefix}/${entry.name}` : entry.name;
        files.push({
          name: relName,
          size: s.size,
          ext: extname(entry.name).toLowerCase(),
        });
      }
    }
  }
  await walk(dir, '');
  return files;
}

// ── Router ──

export function createDistillRouter() {
  const router = Router();

  // Knowledge file upload
  const knowledgeStorage = multer.diskStorage({
    destination: async (req, _file, cb) => {
      const slug = req.body?.slug || req.query?.slug || getSettings().persona?.slug || 'default';
      const dir = knowledgeDir(slug);
      await mkdir(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (_req, file, cb) => {
      const original = Buffer.from(file.originalname, 'latin1').toString('utf8');
      cb(null, original);
    },
  });
  const uploadKnowledge = multer({ storage: knowledgeStorage });

  // Audio upload (temp dir)
  const uploadAudio = multer({ dest: tmpdir() });

  // Voice clone only (no STT)
  router.post('/clone', uploadAudio.single('audio'), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No audio file provided' });
    const slug = req.body?.slug || getSettings().persona?.slug || 'default';
    const name = req.body?.name || slug;
    try {
      const voiceId = await cloneVoice(req.file.path, name);
      res.json({ voiceId, name });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
    await unlink(req.file.path).catch(() => {});
  });

  // Upload style profile JSON directly
  router.post('/style/upload', jsonMiddleware(), async (req, res) => {
    const slug = req.query.slug || getSettings().persona?.slug || 'default';
    const profile = req.body;
    if (!profile || typeof profile !== 'object') return res.status(400).json({ error: 'Invalid profile JSON' });
    try {
      await mkdir(personaDir(slug), { recursive: true });
      const profilePath = join(personaDir(slug), 'style_profile.json');
      await writeFile(profilePath, JSON.stringify(profile, null, 2), 'utf-8');
      res.json({ ok: true, profile });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Upload style profile from file
  router.post('/style/upload-file', uploadAudio.single('file'), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No file provided' });
    const slug = req.query.slug || req.body?.slug || getSettings().persona?.slug || 'default';
    try {
      const content = await readFile(req.file.path, 'utf-8');
      const profile = JSON.parse(content);
      await mkdir(personaDir(slug), { recursive: true });
      const profilePath = join(personaDir(slug), 'style_profile.json');
      await writeFile(profilePath, JSON.stringify(profile, null, 2), 'utf-8');
      res.json({ ok: true, profile });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
    await unlink(req.file.path).catch(() => {});
  });

  // Audio distillation — SSE (legacy, still available)
  router.post('/audio', uploadAudio.single('audio'), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No audio file provided' });

    const slug = req.body?.slug || getSettings().persona?.slug || 'default';
    const name = req.body?.name || slug;

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });
    await audioDistillPipeline(res, req.file.path, slug, name);

    // Cleanup temp file
    await unlink(req.file.path).catch(() => {});
  });

  // Knowledge upload
  router.post('/knowledge/upload', uploadKnowledge.array('files', 200), (req, res) => {
    const files = (req.files || []).map(f => ({ name: f.filename, size: f.size, path: f.path }));
    res.json({ uploaded: files.length, files });
  });

  // Process knowledge files — SSE
  router.post('/knowledge/process', async (req, res) => {
    const slug = req.body?.slug || getSettings().persona?.slug;
    if (!slug) return res.status(400).json({ error: 'slug required' });

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });

    try {
      await processKnowledge(res, slug);
      sendSSE(res, 'done', { slug });
    } catch (err) {
      sendSSE(res, 'error', { message: err.message });
    }
    if (!res.writableEnded) res.end();
  });

  // List knowledge files
  router.get('/knowledge/files', async (req, res) => {
    const slug = req.query.slug || getSettings().persona?.slug || 'default';
    try { res.json(await listFiles(knowledgeDir(slug))); } catch { res.json([]); }
  });

  // Get style profile
  router.get('/style', async (req, res) => {
    const slug = req.query.slug || getSettings().persona?.slug || 'default';
    const style = await loadStyleProfile(slug);
    if (style) return res.json(style);

    // Fallback: extract style info from teacher_profile.json
    const tp = await loadTeacherProfile(slug);
    if (tp?.communication || tp?.teaching_style) {
      const fallback = {};
      if (tp.basic?.name) fallback.name = tp.basic.name;
      if (tp.communication?.tone) fallback.tone = tp.communication.tone;
      if (tp.communication?.catchphrases) fallback.catchphrases = tp.communication.catchphrases;
      if (tp.communication?.writing_patterns) fallback.explanation_style = tp.communication.writing_patterns.join('；');
      if (tp.teaching_style?.explanation_approach) fallback.explanation_style = (fallback.explanation_style || '') + (fallback.explanation_style ? '；' : '') + tp.teaching_style.explanation_approach;
      if (tp.communication?.humor_style) fallback.humor_style = tp.communication.humor_style;
      if (Object.keys(fallback).length > 0) return res.json(fallback);
    }
    res.json({});
  });

  // Delete knowledge file
  router.delete('/knowledge/files/*', async (req, res) => {
    const slug = req.query.slug || getSettings().persona?.slug || 'default';
    const relName = req.params[0];
    try {
      await unlink(join(knowledgeDir(slug), relName));
      res.json({ ok: true });
    } catch (e) {
      res.status(404).json({ error: e.message });
    }
  });

  return router;
}

export { loadStyleProfile, loadTeacherProfile, processKnowledge, parseMemories, personaDir, knowledgeDir, toolPath, modelPath, runTool, runPython, sendSSE, KNOWLEDGE_EXTRACTOR_PROMPT };
