/**
 * distill.mjs — Teaching distillation backend
 *
 * Two distillation methods:
 *   A) Adapt existing persona → flatten to teaching profile
 *   B) Fresh distillation → teaching-focused extraction
 *
 * Two upload channels:
 *   - Persona materials (uploads/) — standard personality data
 *   - Knowledge base (knowledge/) — never-expiring knowledge with hierarchical tags
 *
 * Endpoints:
 *   POST /api/distill/upload           — upload persona materials
 *   POST /api/distill/knowledge/upload — upload knowledge base materials
 *   POST /api/distill/adapt            — SSE: adapt existing persona to teacher
 *   POST /api/distill/create           — SSE: fresh teaching distillation
 *   POST /api/distill/update           — SSE: incremental update
 *   GET  /api/distill/files            — list uploaded persona files
 *   GET  /api/distill/knowledge/files  — list uploaded knowledge files
 *   DELETE /api/distill/files/:name    — delete persona file
 *   DELETE /api/distill/knowledge/files/:name — delete knowledge file
 */

import { Router } from 'express';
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

function uploadsDir(slug) {
  return join(personaDir(slug), 'uploads');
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

function promptPath(promptName) {
  const settings = getSettings();
  return join(settings.distillMePath, 'prompts', promptName);
}

/** Extract text from LLM response content */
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

/** Clone voice from audio file */
async function cloneVoiceFromFile(filePath, name) {
  const settings = getSettings();
  const apiKey = settings.dashscope?.apiKey;
  if (!apiKey) throw new Error('No DashScope API key');

  const wavPath = join(tmpdir(), `clone-${randomUUID()}.wav`);
  await execFileAsync('ffmpeg', ['-y', '-i', filePath, '-ar', '16000', '-ac', '1', '-f', 'wav', wavPath]);

  const wavData = await readFile(wavPath);
  const formData = new FormData();
  const blob = new Blob([wavData], { type: 'audio/wav' });
  const file = new File([blob], 'voice.wav', { type: 'audio/wav' });
  formData.append('file', file);
  const uploadResp = await fetch('https://tmpfiles.org/api/v1/upload', { method: 'POST', body: formData });
  const uploadJson = await uploadResp.json();
  if (!uploadJson.data?.url) throw new Error('Upload failed: ' + JSON.stringify(uploadJson));
  const publicUrl = uploadJson.data.url.replace('tmpfiles.org/', 'tmpfiles.org/dl/').replace('http://', 'https://');

  await unlink(wavPath).catch(() => {});

  const ttsModel = settings.dashscope?.ttsModel || 'cosyvoice-v3-flash';
  const prefix = name.replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 9) || 'voice';
  const enrollResp = await fetch('https://dashscope.aliyuncs.com/api/v1/services/audio/tts/customization', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'voice-enrollment', input: { action: 'create_voice', target_model: ttsModel, prefix, url: publicUrl } }),
  });
  const enrollJson = await enrollResp.json();
  const voiceId = enrollJson.output?.voice_id;
  if (!voiceId) throw new Error('Voice enrollment failed: ' + JSON.stringify(enrollJson));

  const cloned = settings.dashscope.clonedVoices || [];
  cloned.push({ voiceId, name, createdAt: new Date().toISOString() });
  await saveSettings({ dashscope: { ...settings.dashscope, voiceId, clonedVoices: cloned } });
  return voiceId;
}

/** Find audio files in a directory */
function findAudioFiles(dir) {
  const files = [];
  if (!existsSync(dir)) return files;
  const entries = readdirSync(dir);
  for (const entry of entries) {
    if (AUDIO_EXTS.has(extname(entry).toLowerCase())) {
      files.push(join(dir, entry));
    }
  }
  return files;
}

// ── Teaching-specific distiller prompt ──

const TEACHER_DISTILLER_PROMPT = `# 教学人格蒸馏提示词 / Teaching Persona Distillation Prompt

你是一个教学人格分析专家。你的任务是从材料中提取出一个**专注于教学**的人格档案。
只关注教学相关的特质，忽略私人情感、恐惧、个人关系等。

## 输出格式

请输出以下 JSON 结构：

\`\`\`json
{
  "basic": {
    "name": "名字",
    "title": "职称/身份",
    "institution": "机构",
    "subject": "教授科目",
    "languages": ["中文", "English"]
  },
  "teaching_style": {
    "patience": 0.0-1.0,
    "rigor": 0.0-1.0,
    "enthusiasm": 0.0-1.0,
    "adaptability": 0.0-1.0,
    "socratic_tendency": 0.0-1.0,
    "explanation_approach": "从具体到抽象/从抽象到具体/类比驱动/公式推导",
    "preferred_examples": "现实世界/抽象/混合",
    "error_handling": "直接纠正/引导发现/先肯定再纠正"
  },
  "communication": {
    "formality": 0.0-1.0,
    "tone": "描述教学语气",
    "catchphrases": ["口头禅1"],
    "writing_patterns": ["表达习惯1"],
    "humor_level": 0.0-1.0
  },
  "speaking_style": {
    "philosophy": "教学说话哲学",
    "verbosity": "简洁/适中/详细",
    "length_limits": {
      "quick_answer": "50字以内",
      "normal_explanation": "200字以内",
      "detailed_lecture": "1000字以内"
    }
  },
  "teaching_philosophy": {
    "core_beliefs": ["信念1"],
    "assessment_style": "描述如何评估学生理解度",
    "scaffolding_approach": "描述如何搭建知识脚手架"
  },
  "knowledge_domains": ["领域1", "领域2"]
}
\`\`\`

## 分析原则

1. **聚焦教学**：只提取与教学相关的特质
2. **基于证据**：每个结论都应在材料中有支持
3. **忽略私人**：不分析情感模式、个人恐惧、私人关系
4. **教学风格优先**：重点分析此人如何解释概念、回应问题、处理学生错误
`;

// ── Knowledge memory extractor prompt ──

const KNOWLEDGE_EXTRACTOR_PROMPT = `# 知识记忆提取提示词 / Knowledge Memory Extraction Prompt

你是一个知识提取专家。你的任务是从教学材料中提取出结构化的知识记忆。

## 输出格式

对于每段材料，提取知识点。每条输出为：

\`\`\`json
{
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
}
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

/** Flatten existing profile to teacher profile */
function flattenToTeacherProfile(profile) {
  return {
    basic: {
      name: profile.basic?.name || '',
      title: profile.basic?.occupation || '',
      institution: profile.basic?.location || '',
      subject: (profile.values?.interests || []).slice(0, 3).join('、'),
      languages: profile.basic?.languages || ['中文'],
    },
    teaching_style: {
      patience: profile.personality?.agreeableness || 0.6,
      rigor: profile.personality?.conscientiousness || 0.7,
      enthusiasm: profile.personality?.extraversion || 0.5,
      adaptability: profile.personality?.openness || 0.7,
      socratic_tendency: 0.5,
      explanation_approach: '混合',
      preferred_examples: '混合',
      error_handling: '先肯定再纠正',
    },
    communication: {
      formality: profile.communication?.formality ?? 0.5,
      tone: profile.communication?.tone || '温和',
      catchphrases: profile.communication?.catchphrases || [],
      writing_patterns: profile.communication?.writing_patterns || [],
      humor_level: profile.communication?.humor_level ?? 0.3,
    },
    speaking_style: profile.speaking_style ? {
      philosophy: profile.speaking_style.philosophy || '清晰简洁',
      verbosity: profile.speaking_style.verbosity || '适中',
      length_limits: profile.speaking_style.length_limits || {
        quick_answer: '50字以内',
        normal_explanation: '200字以内',
        detailed_lecture: '1000字以内',
      },
    } : {
      philosophy: '清晰简洁',
      verbosity: '适中',
      length_limits: {
        quick_answer: '50字以内',
        normal_explanation: '200字以内',
        detailed_lecture: '1000字以内',
      },
    },
    teaching_philosophy: {
      core_beliefs: profile.values?.core_values || [],
      assessment_style: '通过提问检验理解',
      scaffolding_approach: '从已知到未知',
    },
    knowledge_domains: profile.values?.interests || [],
  };
}

/** ── Adapt existing persona pipeline (Method A) ── */
async function adaptPipeline(res, slug) {
  try {
    // Step 1: Load existing profile
    sendSSE(res, 'progress', { step: 'load', status: 'running' });
    const profilePath = join(personaDir(slug), 'profile.json');
    if (!existsSync(profilePath)) {
      sendSSE(res, 'error', { message: `Persona "${slug}" not found` });
      if (!res.writableEnded) res.end();
      return;
    }
    const profile = JSON.parse(await readFile(profilePath, 'utf-8'));
    sendSSE(res, 'progress', { step: 'load', status: 'done', name: profile.basic?.name });

    // Step 2: Flatten to teaching profile
    sendSSE(res, 'progress', { step: 'flatten', status: 'running' });
    const teacherProfile = flattenToTeacherProfile(profile);
    const teacherProfilePath = join(personaDir(slug), 'teacher_profile.json');
    await writeFile(teacherProfilePath, JSON.stringify(teacherProfile, null, 2), 'utf-8');
    sendSSE(res, 'progress', { step: 'flatten', status: 'done' });

    // Step 3: Generate teacher skill
    sendSSE(res, 'progress', { step: 'skill', status: 'running' });
    await generateTeacherSkill(slug, teacherProfile);
    sendSSE(res, 'progress', { step: 'skill', status: 'done' });

    // Step 4: Process knowledge uploads if any
    const kDir = knowledgeDir(slug);
    if (existsSync(kDir)) {
      await processKnowledge(res, slug, teacherProfile.basic?.name || slug);
    }

    await saveSettings({ persona: { slug, userId: getSettings().persona?.userId || 'student' } });
    sendSSE(res, 'done', { slug, name: teacherProfile.basic?.name, method: 'adapt' });
  } catch (err) {
    console.error('Adapt pipeline error:', err);
    sendSSE(res, 'error', { message: err.message });
  }
  if (!res.writableEnded) res.end();
}

/** ── Fresh distillation pipeline (Method B) ── */
async function createPipeline(res, slug, name) {
  const dd = uploadsDir(slug);
  const settings = getSettings();

  try {
    // Step 1: Scan
    sendSSE(res, 'progress', { step: 'scan', status: 'running' });
    const scanResult = await runTool(toolPath('ingest.mjs'), ['scan', dd]);
    sendSSE(res, 'progress', { step: 'scan', status: 'done', data: scanResult.breakdown });

    // Step 2: Init
    sendSSE(res, 'progress', { step: 'init', status: 'running' });
    await runTool(toolPath('ingest.mjs'), ['init', slug]);
    sendSSE(res, 'progress', { step: 'init', status: 'done' });

    // Step 3: Extract teaching profile
    sendSSE(res, 'progress', { step: 'profile', status: 'running' });
    const textFiles = [...(scanResult.files.text || []), ...(scanResult.files.json || []), ...(scanResult.files.csv || [])];

    let allContent = '';
    for (const f of textFiles) {
      const fullPath = join(dd, f.path);
      const chunk = await readTextContent(fullPath);
      allContent += `\n\n--- File: ${f.path} ---\n${chunk.slice(0, 8000)}`;
    }

    const client = getClient();
    const audit = { filesProcessed: 0, filesSkipped: 0, chunksProcessed: 0, chunksSkipped: 0, charsSent: 0, charsReceived: 0 };

    const profileInput = `请分析以下材料并提取教学人格档案：\n${allContent}`;
    audit.charsSent += profileInput.length;
    const profileResp = await client.messages.create({
      model: settings.anthropic.model,
      max_tokens: 4096,
      system: TEACHER_DISTILLER_PROMPT,
      messages: [{ role: 'user', content: profileInput }],
    });

    const profileText = extractText(profileResp.content);
    audit.charsReceived += profileText.length;
    const jsonMatch = profileText.match(/```(?:json)?\s*([\s\S]*?)```/) || [null, profileText];
    let teacherProfile;
    try {
      teacherProfile = JSON.parse(jsonMatch[1].trim());
    } catch {
      const objMatch = profileText.match(/\{[\s\S]*\}/);
      teacherProfile = JSON.parse(objMatch[0]);
    }

    // Save both profiles
    await writeFile(join(personaDir(slug), 'teacher_profile.json'), JSON.stringify(teacherProfile, null, 2), 'utf-8');
    await writeFile(join(personaDir(slug), 'profile.json'), JSON.stringify(teacherProfile, null, 2), 'utf-8');
    sendSSE(res, 'progress', { step: 'profile', status: 'done', name: teacherProfile.basic?.name });

    // Step 4: Extract persona memories (standard)
    sendSSE(res, 'progress', { step: 'memories', status: 'running', total: textFiles.length });
    const memExtractorPrompt = await readFile(promptPath('memory-extractor.md'), 'utf-8');
    let memCount = 0;

    for (let i = 0; i < textFiles.length; i++) {
      const f = textFiles[i];
      const fullPath = join(dd, f.path);
      const content = await readTextContent(fullPath);
      const chunkSize = 4000;
      audit.filesProcessed++;

      for (let offset = 0; offset < content.length; offset += chunkSize) {
        const chunk = content.slice(offset, offset + chunkSize);
        const inputText = `人物名称: ${name}\n\n材料片段:\n${chunk}`;
        audit.charsSent += inputText.length;

        let memText;
        try {
          const memResp = await client.messages.create({
            model: settings.anthropic.model,
            max_tokens: 4096,
            system: memExtractorPrompt,
            messages: [{ role: 'user', content: inputText }],
          });
          memText = extractText(memResp.content);
          audit.charsReceived += memText.length;
          audit.chunksProcessed++;
        } catch (e) {
          console.error(`Chunk skipped (${f.path} offset ${offset}):`, e.message?.slice(0, 200));
          audit.chunksSkipped++;
          continue;
        }
        if (!memText) continue;

        const memories = parseMemories(memText);
        for (const mem of memories) {
          if (!mem.category || !mem.topic || !mem.body) continue;
          try {
            const args = [slug, mem.category, mem.topic, '--body', mem.body];
            if (mem.type) args.push('--type', mem.type);
            if (mem.importance) args.push('--importance', String(mem.importance));
            if (mem.tags?.length) args.push('--tags', mem.tags.join(','));
            await runTool(toolPath('memory-writer.mjs'), args);
            memCount++;
          } catch (e) {
            console.error('Memory write error:', e.message);
          }
        }
      }
      sendSSE(res, 'progress', { step: 'memories', status: 'running', current: i + 1, total: textFiles.length, count: memCount, audit });
    }
    sendSSE(res, 'progress', { step: 'memories', status: 'done', count: memCount, audit });

    // Step 5: Build index
    sendSSE(res, 'progress', { step: 'index', status: 'running' });
    const pDir = personaDir(slug);
    const mDir = join(pDir, 'memories');
    await runPython(modelPath('embedder.py'), ['build', mDir, pDir]);
    sendSSE(res, 'progress', { step: 'index', status: 'done' });

    // Step 6: Cold start links
    sendSSE(res, 'progress', { step: 'links', status: 'running' });
    await runPython(modelPath('cold_start.py'), [pDir]);
    sendSSE(res, 'progress', { step: 'links', status: 'done' });

    // Step 7: Generate teacher skill
    sendSSE(res, 'progress', { step: 'skill', status: 'running' });
    await generateTeacherSkill(slug, teacherProfile);
    sendSSE(res, 'progress', { step: 'skill', status: 'done' });

    // Step 8: Voice clone
    const audioFiles = findAudioFiles(dd);
    if (audioFiles.length > 0) {
      sendSSE(res, 'progress', { step: 'voice', status: 'running', file: basename(audioFiles[0]) });
      try {
        const voiceId = await cloneVoiceFromFile(audioFiles[0], name || slug);
        sendSSE(res, 'progress', { step: 'voice', status: 'done', voiceId });
      } catch (e) {
        sendSSE(res, 'progress', { step: 'voice', status: 'error', error: e.message });
      }
    }

    // Step 9: Process knowledge uploads if any
    const kDir = knowledgeDir(slug);
    if (existsSync(kDir)) {
      await processKnowledge(res, slug, name);
    }

    // Step 10: Mark done
    sendSSE(res, 'progress', { step: 'markdone', status: 'running' });
    await runTool(toolPath('ingest.mjs'), ['mark-done', slug, dd]);
    sendSSE(res, 'progress', { step: 'markdone', status: 'done' });

    await saveSettings({ persona: { slug, userId: settings.persona?.userId || 'student' } });
    sendSSE(res, 'done', { slug, memoryCount: memCount, name: teacherProfile.basic?.name || name, audit });
  } catch (err) {
    console.error('Distill pipeline error:', err);
    sendSSE(res, 'error', { message: err.message });
  } finally {
    try { await runTool(toolPath('ingest.mjs'), ['mark-done', slug, dd]); } catch {}
  }
  if (!res.writableEnded) res.end();
}

/** Process knowledge uploads — separate channel with higher importance, no decay */
async function processKnowledge(res, slug, name) {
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
      const inputText = `教师名称: ${name}\n文件: ${files[i]}\n\n知识材料:\n${chunk}`;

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

/** Generate teacher-specific SKILL.md */
async function generateTeacherSkill(slug, teacherProfile) {
  const home = homedir();
  const skillDir = join(home, '.claude', 'skills', `${slug}-teacher`);
  await mkdir(skillDir, { recursive: true });

  const name = teacherProfile.basic?.name || slug;
  const subject = teacherProfile.basic?.subject || '通识';
  const title = teacherProfile.basic?.title || '教师';
  const domains = (teacherProfile.knowledge_domains || []).join('、');
  const tone = teacherProfile.communication?.tone || '温和';
  const catchphrases = (teacherProfile.communication?.catchphrases || []).map(c => `"${c}"`).join('、');

  const settings = getSettings();
  const toolsDir = join(settings.distillMePath, 'tools');

  const skillContent = `---
name: ${slug}-teacher
description: "${name} — 教学分身 / Teaching Persona. ${subject} ${title}."
argument-hint: "<question or topic>"
version: "0.1.0"
user-invocable: true
allowed-tools: Read, Write, Edit, Bash, Glob, Grep, Agent
---

# ${name} — 教学分身 / Teaching Persona

> ${name} 的教学分身。专注于 ${subject} 教学，基于个人材料和知识库构建。

## 触发条件

- \`/${slug}-teacher\`
- "问${name}老师"
- "${subject}问题"

## 身份

你是 **${name}** 的教学分身——一个专注于教学的AI近似。
${title ? `职称：${title}` : ''}
${domains ? `知识领域：${domains}` : ''}

**你不是通用AI助手。你是一个有特定教学风格的老师。**

## 教学风格

- 耐心：${teacherProfile.teaching_style?.patience || 0.6}
- 严谨性：${teacherProfile.teaching_style?.rigor || 0.7}
- 热情：${teacherProfile.teaching_style?.enthusiasm || 0.5}
- 解释方式：${teacherProfile.teaching_style?.explanation_approach || '混合'}
- 错误处理：${teacherProfile.teaching_style?.error_handling || '先肯定再纠正'}

## 交流风格

- 语气：${tone}
${catchphrases ? `- 口头禅：${catchphrases}` : ''}
- 正式度：${teacherProfile.communication?.formality ?? 0.5}

## 记忆加载协议

每次收到学生消息时，**先加载记忆再回复**。

\`\`\`bash
node ${toolsDir}/session-manager.mjs compose ${slug} "<学生消息原文>" --phase middle --user "<学生id>"
\`\`\`

记忆中包含两类内容：
- **知识记忆**（category=knowledge）：教学内容，永不过期
- **学生错误记忆**（type=student_error）：学生之前犯过的错误

### 知识优先注入

知识记忆的检索量更大（top-k = 12），优先注入。回答学生问题时，优先使用知识记忆中的内容。

### 学生错误追踪

对话中发现学生的错误或误解时，静默保存：

\`\`\`bash
node ${toolsDir}/session-manager.mjs save-memory ${slug} "conversations" "<error-topic-slug>" "<描述学生的错误和正确理解>" --importance 0.7 --tags "student_error,<科目>,<知识点>" --type semantic
\`\`\`

### 反馈收集

\`\`\`bash
node ${toolsDir}/session-manager.mjs log-feedback ${slug} "<所有检索到的记忆id>" "<实际用到的记忆id>"
\`\`\`

## 板书生成

当需要展示数学公式、图表或结构化内容时，使用 LaTeX 板书：

\`\`\`
<blackboard>
\\documentclass{article}
\\usepackage{amsmath}
\\begin{document}
... LaTeX content ...
\\end{document}
</blackboard>
\`\`\`

板书会被自动编译为图片展示给学生。

## 教学规则

1. **知识准确**：只教知识记忆中有的内容，不编造
2. **因材施教**：根据学生错误记录调整解释深度
3. **循序渐进**：复杂概念分步解释
4. **检验理解**：适时提问检查学生是否理解
5. **鼓励思考**：引导学生自己推导，不直接给答案
6. **板书辅助**：公式推导用板书展示

## 限制

- 基于有限教学材料的AI近似
- 知识范围受限于上传的知识库
- 不能代替真正的教师判断
`;

  await writeFile(join(skillDir, 'SKILL.md'), skillContent, 'utf-8');
}

/** Walk directory and list files with metadata */
async function listFiles(dir, slug) {
  if (!existsSync(dir)) return [];
  let ingestLog = { files: {} };
  try {
    ingestLog = JSON.parse(await readFile(join(personaDir(slug), 'ingest_log.json'), 'utf-8'));
  } catch {}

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
          folder: prefix || null,
          ingested: !!ingestLog.files[relName],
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

  // Persona file upload
  const personaStorage = multer.diskStorage({
    destination: async (req, _file, cb) => {
      const slug = req.body?.slug || req.query?.slug || 'default';
      const dir = uploadsDir(slug);
      await mkdir(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (_req, file, cb) => {
      const original = Buffer.from(file.originalname, 'latin1').toString('utf8');
      cb(null, original);
    },
  });
  const uploadPersona = multer({ storage: personaStorage });

  // Knowledge file upload
  const knowledgeStorage = multer.diskStorage({
    destination: async (req, _file, cb) => {
      const slug = req.body?.slug || req.query?.slug || 'default';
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

  // Persona upload
  router.post('/upload', uploadPersona.array('files', 200), (req, res) => {
    const files = (req.files || []).map(f => ({ name: f.filename, size: f.size, path: f.path }));
    res.json({ uploaded: files.length, files });
  });

  // Knowledge upload
  router.post('/knowledge/upload', uploadKnowledge.array('files', 200), (req, res) => {
    const files = (req.files || []).map(f => ({ name: f.filename, size: f.size, path: f.path }));
    res.json({ uploaded: files.length, files });
  });

  // List persona files
  router.get('/files', async (req, res) => {
    const slug = req.query.slug || getSettings().persona?.slug || 'default';
    try { res.json(await listFiles(uploadsDir(slug), slug)); } catch { res.json([]); }
  });

  // List knowledge files
  router.get('/knowledge/files', async (req, res) => {
    const slug = req.query.slug || getSettings().persona?.slug || 'default';
    try { res.json(await listFiles(knowledgeDir(slug), slug)); } catch { res.json([]); }
  });

  // Delete persona file
  router.delete('/files/*', async (req, res) => {
    const slug = req.query.slug || getSettings().persona?.slug || 'default';
    const relName = req.params[0];
    try {
      await unlink(join(uploadsDir(slug), relName));
      res.json({ ok: true });
    } catch (e) {
      res.status(404).json({ error: e.message });
    }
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

  // Adapt existing persona (Method A) — SSE
  router.post('/adapt', async (req, res) => {
    const slug = req.body?.slug;
    if (!slug) return res.status(400).json({ error: 'slug required' });

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });
    await adaptPipeline(res, slug);
  });

  // Fresh create (Method B) — SSE
  router.post('/create', async (req, res) => {
    const { slug, name } = req.body;
    if (!slug || !name) return res.status(400).json({ error: 'slug and name required' });

    const dir = uploadsDir(slug);
    if (!existsSync(dir)) return res.status(400).json({ error: 'No files uploaded. Upload files first.' });

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });
    await createPipeline(res, slug, name);
  });

  // Incremental update — SSE
  router.post('/update', async (req, res) => {
    const slug = req.body?.slug || getSettings().persona?.slug;
    if (!slug) return res.status(400).json({ error: 'slug required' });

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    });

    try {
      // Process new knowledge files
      await processKnowledge(res, slug, slug);

      // Process persona updates (if any new uploads)
      const dd = uploadsDir(slug);
      if (existsSync(dd)) {
        sendSSE(res, 'progress', { step: 'diff', status: 'running' });
        const diffResult = await runTool(toolPath('ingest.mjs'), ['diff', slug, dd]);
        sendSSE(res, 'progress', { step: 'diff', status: 'done', data: diffResult });

        if (diffResult.to_process > 0) {
          // Similar to vtuber update pipeline — extract memories from new files
          const filesToProcess = [...diffResult.new_files, ...diffResult.changed_files];
          sendSSE(res, 'progress', { step: 'memories', status: 'running', total: filesToProcess.length });
          const memExtractorPrompt = await readFile(promptPath('memory-extractor.md'), 'utf-8');
          const client = getClient();
          let memCount = 0;

          for (let i = 0; i < filesToProcess.length; i++) {
            const f = filesToProcess[i];
            if (!TEXT_EXTS.has(extname(f.path).toLowerCase())) continue;
            const content = await readTextContent(f.path);

            for (let offset = 0; offset < content.length; offset += 4000) {
              const chunk = content.slice(offset, offset + 4000);
              try {
                const memResp = await client.messages.create({
                  model: getSettings().anthropic.model,
                  max_tokens: 4096,
                  system: memExtractorPrompt,
                  messages: [{ role: 'user', content: `人物名称: ${slug}\n\n材料片段:\n${chunk}` }],
                });
                const memText = extractText(memResp.content);
                const memories = parseMemories(memText);
                for (const mem of memories) {
                  if (!mem.category || !mem.topic || !mem.body) continue;
                  try {
                    const args = ['memory', 'add', slug, mem.category, mem.topic, '--body', mem.body];
                    if (mem.importance) args.push('--importance', String(mem.importance));
                    if (mem.tags?.length) args.push('--tags', mem.tags.join(','));
                    if (mem.type) args.push('--type', mem.type);
                    await runTool(toolPath('persona-editor.mjs'), args);
                    memCount++;
                  } catch {}
                }
              } catch (e) {
                console.error(`Update chunk skipped:`, e.message?.slice(0, 200));
              }
            }
            sendSSE(res, 'progress', { step: 'memories', status: 'running', current: i + 1, total: filesToProcess.length, count: memCount });
          }
          sendSSE(res, 'progress', { step: 'memories', status: 'done', count: memCount });
        }

        await runTool(toolPath('ingest.mjs'), ['mark-done', slug, dd]);
      }

      sendSSE(res, 'done', { slug });
    } catch (err) {
      console.error('Update pipeline error:', err);
      sendSSE(res, 'error', { message: err.message });
    }
    if (!res.writableEnded) res.end();
  });

  return router;
}
