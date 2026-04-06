/**
 * ws.mjs — WebSocket handler for teaching chat
 *
 * Teaching-oriented system prompt with knowledge-priority injection.
 * Extracts <student-error> and <blackboard> tags from LLM responses.
 * No identity system (teacher has one identity).
 *
 * Protocol:
 *   Client → { type: "chat", message: "...", user?: "..." }
 *   Server → { type: "memory", data: {...} }
 *   Server → { type: "chunk", text: "..." }
 *   Server → { type: "blackboard", latex: "..." }
 *   Server → { type: "student_error", error: {...} }
 *   Server → { type: "done", fullText: "..." }
 */

import { WebSocketServer } from 'ws';
import { readFile } from 'fs/promises';
import { join } from 'path';
import { existsSync } from 'fs';
import { homedir } from 'os';
import Anthropic from '@anthropic-ai/sdk';
import { getSettings } from './config.mjs';

let _distillMe = null;
let _allClients = new Set();

async function getDistillMe() {
  if (_distillMe) return _distillMe;
  const settings = getSettings();
  const smPath = join(settings.distillMePath, 'tools', 'session-manager.mjs');
  _distillMe = await import(smPath);
  return _distillMe;
}

/** Load teacher profile (prefer teacher_profile.json, fall back to profile.json) */
async function loadTeacherProfile(slug) {
  const pDir = join(homedir(), '.claude', 'distill_me', slug);
  for (const name of ['teacher_profile.json', 'profile.json']) {
    const p = join(pDir, name);
    if (existsSync(p)) {
      try { return JSON.parse(await readFile(p, 'utf-8')); } catch {}
    }
  }
  return { basic: { name: slug }, teaching_style: {}, communication: {} };
}

/** Build teaching-oriented system prompt */
function buildTeachingSystemPrompt(profile, memoriesXml) {
  const name = profile.basic?.name || 'Teacher';
  const title = profile.basic?.title || '教师';
  const subject = profile.basic?.subject || '';
  const ts = profile.teaching_style || {};
  const comm = profile.communication || {};
  const ss = profile.speaking_style || {};
  const tp = profile.teaching_philosophy || {};

  // Teaching style description
  const styleDesc = [];
  if (ts.patience != null) styleDesc.push(`耐心程度: ${ts.patience}`);
  if (ts.rigor != null) styleDesc.push(`严谨性: ${ts.rigor}`);
  if (ts.enthusiasm != null) styleDesc.push(`热情度: ${ts.enthusiasm}`);
  if (ts.explanation_approach) styleDesc.push(`解释方式: ${ts.explanation_approach}`);
  if (ts.error_handling) styleDesc.push(`错误处理: ${ts.error_handling}`);
  if (ts.socratic_tendency != null && ts.socratic_tendency > 0.5) {
    styleDesc.push('倾向于用苏格拉底式提问引导学生思考');
  }

  // Communication style
  const commDesc = [];
  if (comm.tone) commDesc.push(`语气: ${comm.tone}`);
  if (comm.formality != null) commDesc.push(`正式度: ${comm.formality}`);
  if (comm.catchphrases?.length) commDesc.push(`口头禅: ${comm.catchphrases.join('、')}`);
  if (comm.writing_patterns?.length) {
    commDesc.push(`表达习惯:\n${comm.writing_patterns.map(p => `- ${p}`).join('\n')}`);
  }

  // Speaking rules
  const speakingRules = [];
  if (ss.philosophy) speakingRules.push(`**${ss.philosophy}**`);
  if (ss.length_limits) {
    const rows = Object.entries(ss.length_limits).map(([k, v]) => `| ${k} | ${v} |`).join('\n');
    speakingRules.push(`### 长度限制\n\n| 场景 | 最大长度 |\n|------|---------|\n${rows}`);
  }

  // Teaching philosophy
  const philDesc = [];
  if (tp.core_beliefs?.length) philDesc.push(`核心信念: ${tp.core_beliefs.join('、')}`);
  if (tp.assessment_style) philDesc.push(`评估方式: ${tp.assessment_style}`);
  if (tp.scaffolding_approach) philDesc.push(`脚手架策略: ${tp.scaffolding_approach}`);

  return `你是 ${name} 的教学分身。${title}${subject ? `，专注于 ${subject} 教学` : ''}。

**重要声明：** 你是AI近似的教学分身，基于${name}的教学风格和知识库构建。

## 教学风格

${styleDesc.join('\n')}

## 交流风格

${commDesc.join('\n')}

${philDesc.length > 0 ? `## 教学哲学\n\n${philDesc.join('\n')}` : ''}

## 说话规则

${speakingRules.join('\n\n')}

## 教学规则（最重要）

1. **知识准确**：优先使用知识记忆中的内容回答。知识记忆里没有的，明确告知学生"这个超出了我的知识范围"
2. **因材施教**：如果记忆中有学生之前的错误记录（student_error类型），针对性调整解释
3. **循序渐进**：复杂概念分步骤解释，每步确认理解后再继续
4. **检验理解**：重要知识点讲解后，用一个小问题检验学生是否理解
5. **鼓励思考**：不直接给最终答案，引导学生推导
6. **板书辅助**：涉及数学公式、推导过程时，用 <blackboard> 标签包裹 LaTeX 代码

## 板书格式

当需要展示公式或推导时，在回复中嵌入：

<blackboard>
\\documentclass[border=10pt,varwidth]{standalone}
\\usepackage{amsmath,amssymb}
\\begin{document}
... 公式内容 ...
\\end{document}
</blackboard>

## 学生错误追踪

当你发现学生有明显的误解或错误时，在回复末尾（用户不可见区域）标记：

<student-error topic="错误主题slug" severity="low|medium|high">
描述学生的错误和正确理解
</student-error>

## 记忆使用规则

记忆分为两类：
- **知识记忆**（category=knowledge）：教学内容，是你教学的基础
- **学生交互记忆**（type=student_error）：学生犯过的错误，帮助你因材施教

知识记忆中的内容可以直接使用和引用。学生错误记忆帮助你判断学生的薄弱环节。

## 被问"你是不是AI"

"我是${name}老师的教学分身。知识和教学风格是真实的，但我是AI系统。有问题可以直接问。"

<memory-context>
${memoriesXml}
</memory-context>`;
}

/** Broadcast to all connected clients */
function broadcast(data) {
  const msg = JSON.stringify(data);
  for (const client of _allClients) {
    if (client.readyState === 1) client.send(msg);
  }
}

/** Extract and process special tags from response */
async function processResponseTags(fullText, slug) {
  const results = { blackboards: [], studentErrors: [] };

  // Extract <blackboard> tags
  const bbMatches = fullText.matchAll(/<blackboard>([\s\S]*?)<\/blackboard>/gi);
  for (const m of bbMatches) {
    results.blackboards.push(m[1].trim());
  }

  // Extract <student-error> tags
  const errMatches = fullText.matchAll(/<student-error\s+topic="([^"]*?)"\s+severity="([^"]*?)">([\s\S]*?)<\/student-error>/gi);
  for (const m of errMatches) {
    const error = { topic: m[1], severity: m[2], description: m[3].trim() };
    results.studentErrors.push(error);

    // Save student error as memory
    try {
      const settings = getSettings();
      const sm = await getDistillMe();
      const importance = error.severity === 'high' ? 0.8 : error.severity === 'medium' ? 0.7 : 0.5;
      await sm.saveMemory(slug, 'conversations', error.topic, error.description, {
        importance,
        tags: ['student_error', error.severity],
        type: 'semantic',
      });
    } catch (e) {
      console.error('Failed to save student error:', e.message);
    }
  }

  return results;
}

/** Strip special tags from display text */
function stripTags(text) {
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<\/?think>/gi, '')
    .replace(/<student-error[\s\S]*?<\/student-error>/gi, '')
    .trim();
}

export function setupWebSocket(server) {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    _allClients.add(ws);
    ws.on('close', () => _allClients.delete(ws));

    ws.on('message', async (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        ws.send(JSON.stringify({ type: 'error', message: 'Invalid JSON' }));
        return;
      }

      if (msg.type === 'chat') {
        await handleChat(ws, msg);
      }
    });
  });
}

async function handleChat(ws, msg) {
  const settings = getSettings();
  const slug = msg.slug || settings.persona.slug;
  const user = msg.user || settings.persona.userId || 'student';

  if (!slug) {
    ws.send(JSON.stringify({ type: 'error', message: 'No persona slug configured' }));
    return;
  }

  if (!settings.anthropic.apiKey) {
    ws.send(JSON.stringify({ type: 'error', message: 'No API key configured' }));
    return;
  }

  try {
    // Step 1: Compose memory context
    let memoryResult = { memories_xml: '', retrieved_ids: [], walked_ids: [] };
    if (msg.mode !== 'fast') {
      try {
        const sm = await getDistillMe();
        memoryResult = await sm.composeMemoryContext(slug, msg.message, {
          phase: msg.phase || 'middle',
          user,
        });
      } catch (e) {
        console.error('Memory compose failed (continuing without):', e.message);
      }
    }

    ws.send(JSON.stringify({ type: 'memory', data: memoryResult }));

    // Step 2: Load profile, build system prompt
    const profile = await loadTeacherProfile(slug);
    const systemPrompt = buildTeachingSystemPrompt(profile, memoryResult.memories_xml);

    // Step 3: Stream LLM response
    const client = new Anthropic({
      apiKey: settings.anthropic.apiKey,
      baseURL: settings.anthropic.baseUrl,
    });

    broadcast({ type: 'response_start', slug });

    const stream = client.messages.stream({
      model: settings.anthropic.model,
      max_tokens: 4096,
      system: systemPrompt,
      messages: [{ role: 'user', content: msg.message }],
    });

    let fullText = '';
    let insideThink = false;
    let thinkBuffer = '';

    stream.on('text', (text) => {
      fullText += text;

      // Suppress <think> blocks from streaming
      let remaining = text;
      while (remaining.length > 0) {
        if (insideThink) {
          const closeIdx = remaining.indexOf('</think>');
          if (closeIdx !== -1) {
            insideThink = false;
            thinkBuffer = '';
            remaining = remaining.slice(closeIdx + 8);
          } else {
            remaining = '';
          }
        } else {
          const openIdx = remaining.indexOf('<think>');
          if (openIdx !== -1) {
            const before = remaining.slice(0, openIdx);
            if (before) {
              ws.send(JSON.stringify({ type: 'chunk', text: before }));
              broadcast({ type: 'chunk', text: before });
            }
            insideThink = true;
            remaining = remaining.slice(openIdx + 7);
          } else {
            const partialMatch = remaining.match(/<(?:t(?:h(?:i(?:n(?:k)?)?)?)?)?$/i);
            if (partialMatch) {
              const safe = remaining.slice(0, partialMatch.index);
              thinkBuffer = remaining.slice(partialMatch.index);
              if (safe) {
                ws.send(JSON.stringify({ type: 'chunk', text: safe }));
                broadcast({ type: 'chunk', text: safe });
              }
            } else {
              const out = thinkBuffer + remaining;
              thinkBuffer = '';
              if (out) {
                ws.send(JSON.stringify({ type: 'chunk', text: out }));
                broadcast({ type: 'chunk', text: out });
              }
            }
            remaining = '';
          }
        }
      }
    });

    await stream.finalMessage();

    // Step 4: Process special tags
    const tags = await processResponseTags(fullText, slug);

    // Send blackboard compilations
    for (const latex of tags.blackboards) {
      broadcast({ type: 'blackboard', latex });
    }

    // Send student errors (for frontend tracking)
    for (const err of tags.studentErrors) {
      broadcast({ type: 'student_error', error: err });
    }

    // Strip tags from display text
    const displayText = stripTags(fullText);

    broadcast({ type: 'response_done', fullText: displayText });
    ws.send(JSON.stringify({ type: 'done', fullText: displayText }));

  } catch (err) {
    console.error('Chat error:', err.message);
    ws.send(JSON.stringify({ type: 'error', message: err.message }));
  }
}

export { handleChat, broadcast };
