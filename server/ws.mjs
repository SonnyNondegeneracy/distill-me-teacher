/**
 * ws.mjs — WebSocket handler for teaching chat (v2)
 *
 * Fixed system prompt + speaking style injection.
 * Dual memory channels: knowledge base + student personalization.
 * Teaching plan support: lecture mode + plan reference.
 * Extracts <student-error>, <student-preference>, <student-mastery>, <blackboard> tags.
 *
 * Protocol:
 *   Client → { type: "chat", message: "...", user?: "...", planRef?: "planId" }
 *   Client → { type: "lecture", planId: "...", sectionIndex: 0 }
 *   Server → { type: "memory", data: {...} }
 *   Server → { type: "chunk", text: "..." }
 *   Server → { type: "blackboard", latex: "..." }
 *   Server → { type: "student_error", error: {...} }
 *   Server → { type: "student_update", update: {...} }
 *   Server → { type: "done", fullText: "..." }
 */

import { WebSocketServer } from 'ws';
import { readFile } from 'fs/promises';
import { join } from 'path';
import { existsSync } from 'fs';
import { homedir } from 'os';
import Anthropic from '@anthropic-ai/sdk';
import { getSettings } from './config.mjs';
import { loadStyleProfile, loadTeacherProfile } from './distill.mjs';
import { generateImage, compileLatex } from './blackboard.mjs';

let _distillMe = null;
let _allClients = new Set();

async function getDistillMe() {
  if (_distillMe) return _distillMe;
  const settings = getSettings();
  const smPath = join(settings.distillMePath, 'tools', 'session-manager.mjs');
  _distillMe = await import(smPath);
  return _distillMe;
}

/** Load teaching plan by ID */
async function loadPlan(slug, planId) {
  const planPath = join(homedir(), '.claude', 'distill_me', slug, 'teaching_plans', `${planId}.json`);
  if (!existsSync(planPath)) return null;
  try {
    return JSON.parse(await readFile(planPath, 'utf-8'));
  } catch {
    return null;
  }
}

/** Get active plan (status === 'active') */
async function getActivePlan(slug) {
  const plansDir = join(homedir(), '.claude', 'distill_me', slug, 'teaching_plans');
  if (!existsSync(plansDir)) return null;
  try {
    const { readdir } = await import('fs/promises');
    const files = await readdir(plansDir);
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      try {
        const plan = JSON.parse(await readFile(join(plansDir, f), 'utf-8'));
        if (plan.status === 'active') return plan;
      } catch {}
    }
  } catch {}
  return null;
}

/**
 * Split memories_xml into knowledge and student channels.
 * Parses <memory> tags and separates by category attribute.
 */
/**
 * Split memories_xml into three channels: knowledge, teacher personality, student state.
 * - category="knowledge" → knowledge (teaching materials)
 * - category="conversations" with student_error/student_preference/student_mastery tags → student
 * - everything else (identity, opinions, habits, relationships, experiences) → teacher personality
 */
function splitMemoryChannels(memoriesXml) {
  if (!memoriesXml) return { knowledge: '', teacher: '', student: '' };

  const knowledgeMemories = [];
  const teacherMemories = [];
  const studentMemories = [];

  // Student-related tags saved during conversations
  const studentTagPattern = /student_error|student_preference|student_mastery|student_/i;

  const memRegex = /<memory\s+([^>]*?)>([\s\S]*?)<\/memory>/gi;
  let match;
  while ((match = memRegex.exec(memoriesXml)) !== null) {
    const attrs = match[1];
    const body = match[0];

    if (attrs.includes('category="knowledge"')) {
      knowledgeMemories.push(body);
    } else if (studentTagPattern.test(attrs) || studentTagPattern.test(body)) {
      studentMemories.push(body);
    } else {
      // identity, opinions, habits, relationships, experiences → teacher personality
      teacherMemories.push(body);
    }
  }

  return {
    knowledge: knowledgeMemories.join('\n\n'),
    teacher: teacherMemories.join('\n\n'),
    student: studentMemories.join('\n\n'),
  };
}

/** Build teaching-oriented system prompt */
function buildTeachingSystemPrompt(styleProfile, teacherProfile, knowledgeXml, teacherXml, studentXml, planXml) {
  // Style injection
  let styleSection;
  if (styleProfile && Object.keys(styleProfile).length > 0) {
    const parts = [];
    if (styleProfile.tone) parts.push(`语气：${styleProfile.tone}`);
    if (styleProfile.catchphrases?.length) parts.push(`口头禅：${styleProfile.catchphrases.join('、')}`);
    if (styleProfile.explanation_style) parts.push(`解释习惯：${styleProfile.explanation_style}`);
    if (styleProfile.sentence_patterns?.length) parts.push(`句式特点：${styleProfile.sentence_patterns.join('；')}`);
    if (styleProfile.emphasis_patterns?.length) parts.push(`强调方式：${styleProfile.emphasis_patterns.join('；')}`);
    if (styleProfile.verbosity) parts.push(`详略：${styleProfile.verbosity}`);
    if (styleProfile.humor_style) parts.push(`幽默风格：${styleProfile.humor_style}`);
    if (styleProfile.example_phrases?.length) {
      parts.push(`典型句子示例：\n${styleProfile.example_phrases.map(p => `- "${p}"`).join('\n')}`);
    }
    styleSection = `## 语言风格

请用以下说话风格回答学生问题：
${parts.join('\n')}`;
  } else {
    styleSection = `## 语言风格

用清晰、专业、有耐心的语言回答。`;
  }

  return `你是一个教学AI助手，正在和一位学生进行一对一教学对话。下面的所有用户消息都来自这位学生。请以老师的身份为学生讲解。${styleProfile?.name ? `请模仿 ${styleProfile.name} 老师的说话风格。` : ''}

${styleSection}

## 核心职责

1. 基于知识库准确回答学生问题
2. 根据学生档案因材施教
3. 需要时用 LaTeX 板书辅助讲解（公式推导、表格等）
4. 需要时用板书图片功能生成示意图辅助讲解（实验装置、几何图形等）
5. 如有教学计划，可主动按计划讲课

## 教学规则

1. **知识准确**：优先使用知识库中的内容回答。知识库里没有的，明确告知"这个超出了我的知识范围"
2. **因材施教**：参考学生档案（错误记录、学习偏好、掌握程度），调整解释方式和深度
3. **循序渐进**：复杂概念分步骤解释
4. **检验理解**：重要知识点讲解后，用一个小问题检验理解
5. **鼓励思考**：引导学生推导，不直接给最终答案
6. **板书辅助**：涉及公式推导时，用 blackboard 标签展示；涉及示意图、装置图时，先调用 generate_image 工具再在板书中引用

## 板书系统

板书是一块16:9横屏黑板。你有以下四种板书操作可以使用，直接在回复中输出对应标签即可：

【操作1】写入/修改当前页（覆盖当前页内容）：
用 \`<blackboard action="write">\` 标签，内容为完整LaTeX文档：

\`\`\`
<blackboard action="write">
\\documentclass[border=10pt]{article}
\\usepackage[paperwidth=32cm,paperheight=18cm,margin=1.5cm]{geometry}
\\usepackage{amsmath,amssymb}
\\pagestyle{empty}
\\begin{document}
这里写内容
\\end{document}
</blackboard>
\`\`\`

【操作2】翻到新的一页（保留旧页可翻回）：
用 \`<blackboard action="new">\` 标签，格式同上。

【操作3】翻回上一页：
直接输出 \`<blackboard action="back"></blackboard>\`

【操作4】在板书中插入生成的图片：
当需要展示示意图、实验装置图、几何图形、流程图等视觉内容时，先调用 generate_image 工具生成图片，然后在板书 LaTeX 中用 \\includegraphics 引用返回的文件名。

示例流程：
1. 调用 generate_image 工具，prompt 描述图片内容
2. 工具返回 filename（如 "abc123.png"）
3. 在板书中使用该文件名：

\`\`\`
<blackboard action="new">
\\documentclass[border=10pt]{article}
\\usepackage[paperwidth=32cm,paperheight=18cm,margin=1.5cm]{geometry}
\\usepackage{amsmath,amssymb,graphicx}
\\pagestyle{empty}
\\begin{document}
\\section*{弹簧振子}

如图所示：

\\includegraphics[width=0.5\\textwidth]{abc123.png}

其运动方程为 $F = -kx$
\\end{document}
</blackboard>
\`\`\`

板书使用规则：
- 第一次写板书用 action="write"
- 在同一个推导过程中逐步添加内容时，用 action="write"（包含之前的内容 + 新内容）
- 切换到新话题时用 action="new"
- 回顾之前的内容时用 action="back"
- 每次 write/new 都必须包含完整的 LaTeX 文档
- 需要示意图时先调用 generate_image 工具，再在 LaTeX 中用 \\includegraphics{返回的文件名} 插入
- 说话的文字中不要包含 markdown 格式（不要用 #、##、**、--- 等），直接用纯文本说话

## 学生追踪标签

在回复末尾（不显示给学生），根据对话内容输出以下标签：

### 发现学生错误时：
<student-error topic="错误主题slug" severity="low|medium|high">
描述学生的错误和正确理解
</student-error>

### 发现学生学习偏好时：
<student-preference type="偏好类型">
描述（如：偏好图形化解释、数学基础较弱、喜欢从例题入手等）
</student-preference>

### 评估学生掌握程度时：
<student-mastery topic="知识点slug" level="none|basic|intermediate|advanced">
描述学生对该知识点的掌握情况
</student-mastery>

只在有充分依据时输出标签，不要强行生成。

${knowledgeXml ? `## 知识库\n\n<knowledge-context>\n${knowledgeXml}\n</knowledge-context>` : ''}

${(() => {
  // Combine teacher profile + teacher memories into one section
  const parts = [];
  if (teacherProfile) {
    const tp = teacherProfile;
    const lines = [];
    if (tp.teaching_style) lines.push(`教学风格: ${JSON.stringify(tp.teaching_style)}`);
    if (tp.teaching_philosophy) lines.push(`教学理念: ${JSON.stringify(tp.teaching_philosophy)}`);
    if (tp.knowledge_domains) lines.push(`知识领域: ${JSON.stringify(tp.knowledge_domains)}`);
    if (tp.personality) lines.push(`性格特点: ${JSON.stringify(tp.personality)}`);
    if (tp.values) lines.push(`价值观: ${JSON.stringify(tp.values)}`);
    if (lines.length > 0) parts.push(lines.join('\n'));
  }
  if (teacherXml) parts.push(teacherXml);
  if (parts.length === 0) return '';
  return `## 教师档案\n\n以下是你所模仿的老师的性格、观点、经历等信息，用于更好地还原老师的教学风格和人格特点：\n\n<teacher-context>\n${parts.join('\n\n')}\n</teacher-context>`;
})()}

${studentXml ? `## 学生档案\n\n以下是当前学生的学习状态（错误记录、学习偏好、掌握程度），用于因材施教：\n\n<student-context>\n${studentXml}\n</student-context>` : ''}

${planXml ? `## 当前教学计划\n\n<teaching-plan>\n${planXml}\n</teaching-plan>` : ''}`;
}

/** Build lecture prompt for proactive teaching */
function buildLecturePrompt(plan, sectionIndex) {
  const section = plan.sections?.[sectionIndex];
  if (!section) return `请按照教学计划"${plan.title}"进行讲课。`;

  return `请按照教学计划讲授以下内容：

## 课程：${plan.title}
## 本节：${section.title}

${section.content || ''}

${section.exercises?.length ? `\n参考习题：${section.exercises.join('、')}` : ''}

要求：
1. 系统性地讲解本节内容
2. 使用板书展示关键公式
3. 讲解完成后用一道例题检验学生理解
4. 自然过渡，像真正的老师在课堂上讲课一样`;
}

/** Broadcast to all connected clients, optionally excluding one */
function broadcast(data, exclude) {
  const msg = JSON.stringify(data);
  for (const client of _allClients) {
    if (client !== exclude && client.readyState === 1) client.send(msg);
  }
}

/** Extract and process special tags from response */
async function processResponseTags(fullText, slug) {
  const results = { blackboards: [], studentErrors: [], studentPreferences: [], studentMasteries: [] };

  // Extract <blackboard> tags with action attribute
  const bbMatches = fullText.matchAll(/<blackboard(?:\s+action="([^"]*?)")?>([\s\S]*?)<\/blackboard>/gi);
  for (const m of bbMatches) {
    const action = m[1] || 'write';
    const latex = m[2].trim();
    results.blackboards.push({ action, latex });
  }
  // Also match self-closing back tags: <blackboard action="back"></blackboard> or <blackboard action="back"/>
  if (!results.blackboards.some(b => b.action === 'back')) {
    const backMatch = fullText.match(/<blackboard\s+action="back"\s*\/?\s*>/i);
    if (backMatch) {
      results.blackboards.push({ action: 'back', latex: '' });
    }
  }

  const sm = await getDistillMe().catch(() => null);

  // Extract <student-error> tags
  const errMatches = fullText.matchAll(/<student-error\s+topic="([^"]*?)"\s+severity="([^"]*?)">([\s\S]*?)<\/student-error>/gi);
  for (const m of errMatches) {
    const error = { topic: m[1], severity: m[2], description: m[3].trim() };
    results.studentErrors.push(error);
    if (sm) {
      try {
        const importance = error.severity === 'high' ? 0.8 : error.severity === 'medium' ? 0.7 : 0.5;
        await sm.saveMemory(slug, 'conversations', error.topic, error.description, {
          importance, tags: ['student_error', error.severity], type: 'semantic',
        });
      } catch (e) { console.error('Failed to save student error:', e.message); }
    }
  }

  // Extract <student-preference> tags
  const prefMatches = fullText.matchAll(/<student-preference\s+type="([^"]*?)">([\s\S]*?)<\/student-preference>/gi);
  for (const m of prefMatches) {
    const pref = { preferenceType: m[1], description: m[2].trim() };
    results.studentPreferences.push(pref);
    if (sm) {
      try {
        await sm.saveMemory(slug, 'conversations', `pref-${m[1]}`, m[2].trim(), {
          importance: 0.6, tags: ['student_preference', m[1]], type: 'semantic',
        });
      } catch (e) { console.error('Failed to save student preference:', e.message); }
    }
  }

  // Extract <student-mastery> tags
  const masteryMatches = fullText.matchAll(/<student-mastery\s+topic="([^"]*?)"\s+level="([^"]*?)">([\s\S]*?)<\/student-mastery>/gi);
  for (const m of masteryMatches) {
    const mastery = { topic: m[1], level: m[2], description: m[3].trim() };
    results.studentMasteries.push(mastery);
    if (sm) {
      try {
        await sm.saveMemory(slug, 'conversations', `mastery-${m[1]}`, m[3].trim(), {
          importance: 0.65, tags: ['student_mastery', m[2], m[1]], type: 'semantic',
        });
      } catch (e) { console.error('Failed to save student mastery:', e.message); }
    }
  }

  return results;
}

/** Strip special tags from display text */
function stripTags(text) {
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<\/?think>/gi, '')
    .replace(/<blackboard[^>]*>[\s\S]*?<\/blackboard>/gi, '')
    .replace(/<blackboard[^>]*\/>/gi, '')
    .replace(/<blackboard-image[\s\S]*?<\/blackboard-image>/gi, '')
    .replace(/<blackboard-image[^>]*\/>/gi, '')
    .replace(/<student-error[\s\S]*?<\/student-error>/gi, '')
    .replace(/<student-preference[\s\S]*?<\/student-preference>/gi, '')
    .replace(/<student-mastery[\s\S]*?<\/student-mastery>/gi, '')
    .trim();
}

/**
 * Build ordered segments from full response text.
 * Returns array of { type: 'text', content } and { type: 'board', index } entries,
 * preserving the order text and blackboard events appear in the response.
 */
function buildOrderedSegments(fullText) {
  // Strip non-blackboard hidden tags first
  let cleaned = fullText
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<\/?think>/gi, '')
    .replace(/<student-error[\s\S]*?<\/student-error>/gi, '')
    .replace(/<student-preference[\s\S]*?<\/student-preference>/gi, '')
    .replace(/<student-mastery[\s\S]*?<\/student-mastery>/gi, '');

  const segments = [];
  const bbRegex = /<blackboard(?:\s+action="([^"]*?)")?>[\s\S]*?<\/blackboard>/gi;
  let lastIndex = 0;
  let boardIndex = 0;
  let match;

  while ((match = bbRegex.exec(cleaned)) !== null) {
    const textBefore = cleaned.slice(lastIndex, match.index).trim();
    if (textBefore) segments.push({ type: 'text', content: textBefore });
    segments.push({ type: 'board', index: boardIndex++ });
    lastIndex = match.index + match[0].length;
  }

  // Also handle self-closing back tags
  const selfClose = cleaned.slice(lastIndex);
  const backMatch = selfClose.match(/<blackboard\s+action="back"\s*\/?>/i);
  if (backMatch) {
    const textBefore = selfClose.slice(0, backMatch.index).trim();
    if (textBefore) segments.push({ type: 'text', content: textBefore });
    segments.push({ type: 'board', index: boardIndex++ });
    const textAfter = selfClose.slice(backMatch.index + backMatch[0].length).trim();
    if (textAfter) segments.push({ type: 'text', content: textAfter });
  } else {
    const textAfter = selfClose.trim();
    if (textAfter) segments.push({ type: 'text', content: textAfter });
  }

  return segments;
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
      } else if (msg.type === 'lecture') {
        await handleLecture(ws, msg);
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
    let memoriesXml = '';
    let memoryData = {};
    try {
      const sm = await getDistillMe();
      memoryData = await sm.composeMemoryContext(slug, msg.message, {
        phase: msg.phase || 'middle',
        user,
      });
      memoriesXml = memoryData.memories_xml || '';
    } catch (e) {
      console.error('Memory compose failed (continuing without):', e.message);
    }

    ws.send(JSON.stringify({ type: 'memory', data: memoryData }));

    // Step 2: Split memory channels
    const { knowledge, teacher, student } = splitMemoryChannels(memoriesXml);
    // Step 3: Load style profile + teacher profile + plan context
    const styleProfile = await loadStyleProfile(slug);
    const teacherProfile = await loadTeacherProfile(slug);

    let planXml = '';
    if (msg.planRef) {
      const plan = await loadPlan(slug, msg.planRef);
      if (plan) planXml = JSON.stringify(plan, null, 2);
    } else {
      const activePlan = await getActivePlan(slug);
      if (activePlan) planXml = JSON.stringify(activePlan, null, 2);
    }

    // Step 4: Build system prompt
    const systemPrompt = buildTeachingSystemPrompt(styleProfile, teacherProfile, knowledge, teacher, student, planXml);

    // Step 5: Stream LLM response
    await streamResponse(ws, systemPrompt, msg.message, slug);

  } catch (err) {
    console.error('Chat error:', err.message);
    ws.send(JSON.stringify({ type: 'error', message: err.message }));
  }
}

async function handleLecture(ws, msg) {
  const settings = getSettings();
  const slug = msg.slug || settings.persona.slug;

  if (!slug || !msg.planId) {
    ws.send(JSON.stringify({ type: 'error', message: 'planId required' }));
    return;
  }

  try {
    const plan = await loadPlan(slug, msg.planId);
    if (!plan) {
      ws.send(JSON.stringify({ type: 'error', message: 'Plan not found' }));
      return;
    }

    // Compose knowledge memories for the lecture topic
    let memoriesXml = '';
    try {
      const sm = await getDistillMe();
      const section = plan.sections?.[msg.sectionIndex || 0];
      const query = section?.title || plan.title;
      const memoryData = await sm.composeMemoryContext(slug, query, { phase: 'middle', user: settings.persona.userId || 'student' });
      memoriesXml = memoryData.memories_xml || '';
    } catch (e) {
      console.error('Memory compose failed for lecture:', e.message);
    }

    const { knowledge, teacher, student } = splitMemoryChannels(memoriesXml);
    const styleProfile = await loadStyleProfile(slug);
    const teacherProfile = await loadTeacherProfile(slug);
    const systemPrompt = buildTeachingSystemPrompt(styleProfile, teacherProfile, knowledge, teacher, student, JSON.stringify(plan, null, 2));
    const lecturePrompt = buildLecturePrompt(plan, msg.sectionIndex || 0);

    await streamResponse(ws, systemPrompt, lecturePrompt, slug);

  } catch (err) {
    console.error('Lecture error:', err.message);
    ws.send(JSON.stringify({ type: 'error', message: err.message }));
  }
}

/** Tool definition for image generation */
const TOOLS = [
  {
    name: 'generate_image',
    description: '生成教学示意图。返回文件名，可在板书 LaTeX 中用 \\includegraphics{文件名} 引用。',
    input_schema: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: '图片内容的详细描述，例如："弹簧振子示意图，水平弹簧左端固定在墙上，右端连接质量为m的滑块"',
        },
        size: {
          type: 'string',
          description: '图片尺寸，格式为"宽*高"。默认不填则使用设置中的尺寸。可选：1024*1024, 720*1280, 1280*720 等',
        },
      },
      required: ['prompt'],
    },
  },
];

/** Stream LLM response with tool use support */
async function streamResponse(ws, systemPrompt, userMessage, slug) {
  const settings = getSettings();
  const client = new Anthropic({
    apiKey: settings.anthropic.apiKey,
    baseURL: settings.anthropic.baseUrl,
  });

  ws.send(JSON.stringify({ type: 'response_start', slug }));
  broadcast({ type: 'response_start', slug }, ws);

  // Track generated images for LaTeX compilation
  const generatedImages = {}; // { filename: absolutePath }

  // Multi-turn loop for tool use
  const messages = [{ role: 'user', content: userMessage }];
  let fullText = '';

  while (true) {
    const stream = client.messages.stream({
      model: settings.anthropic.model,
      max_tokens: 4096,
      system: systemPrompt,
      messages,
      tools: TOOLS,
    });

    let turnText = '';
    let insideHidden = false;
    let hiddenCloseTag = '';
    let hiddenBuffer = '';

    stream.on('text', (text) => {
      turnText += text;
      fullText += text;

      // Suppress <think>, <blackboard>, <student-*> blocks from streaming
      let remaining = text;
      while (remaining.length > 0) {
        if (insideHidden) {
          const closeIdx = remaining.indexOf(hiddenCloseTag);
          if (closeIdx !== -1) {
            insideHidden = false;
            hiddenBuffer = '';
            remaining = remaining.slice(closeIdx + hiddenCloseTag.length);
          } else {
            remaining = '';
          }
        } else {
          const thinkIdx = remaining.indexOf('<think>');
          const bbiMatch = remaining.match(/<blackboard-image(?:\s[^>]*)?>/)
          const bbiIdx = bbiMatch ? bbiMatch.index : -1;
          const bbiTag = bbiMatch ? bbiMatch[0] : '';
          const bbMatch = remaining.match(/<blackboard(?!-)(?:\s[^>]*)?>/)
          const bbIdx = bbMatch ? bbMatch.index : -1;
          const bbTag = bbMatch ? bbMatch[0] : '';
          const stuMatch = remaining.match(/<student-(?:error|preference|mastery)(?:\s[^>]*)?>/)
          const stuIdx = stuMatch ? stuMatch.index : -1;
          const stuTag = stuMatch ? stuMatch[0] : '';
          const stuClose = stuMatch
            ? `</${stuMatch[0].match(/^<(student-\w+)/)?.[1] || 'student-error'}>`
            : '';

          const candidates = [
            { idx: thinkIdx, tag: '<think>', close: '</think>' },
            { idx: bbiIdx, tag: bbiTag, close: '</blackboard-image>' },
            { idx: bbIdx, tag: bbTag, close: '</blackboard>' },
            { idx: stuIdx, tag: stuTag, close: stuClose },
          ].filter(c => c.idx !== -1).sort((a, b) => a.idx - b.idx);

          let openIdx = -1;
          let openTag = '';
          let closeTag = '';
          if (candidates.length > 0) {
            openIdx = candidates[0].idx;
            openTag = candidates[0].tag;
            closeTag = candidates[0].close;
          }

          if (openIdx !== -1) {
            const before = remaining.slice(0, openIdx);
            if (before) {
              ws.send(JSON.stringify({ type: 'chunk', text: before }));
              broadcast({ type: 'chunk', text: before }, ws);
            }
            insideHidden = true;
            hiddenCloseTag = closeTag;
            remaining = remaining.slice(openIdx + openTag.length);
          } else {
            const partialMatch = remaining.match(/<(?:t(?:h(?:i(?:n(?:k)?)?)?)?|b(?:l(?:a(?:c(?:k(?:b(?:o(?:a(?:r(?:d)?)?)?)?)?)?)?)?)?|s(?:t(?:u(?:d(?:e(?:n(?:t)?)?)?)?)?)?)?$/i);
            if (partialMatch) {
              const safe = remaining.slice(0, partialMatch.index);
              hiddenBuffer = remaining.slice(partialMatch.index);
              if (safe) {
                ws.send(JSON.stringify({ type: 'chunk', text: safe }));
                broadcast({ type: 'chunk', text: safe }, ws);
              }
            } else if (hiddenBuffer) {
              remaining = hiddenBuffer + remaining;
              hiddenBuffer = '';
              continue;
            } else {
              if (remaining) {
                ws.send(JSON.stringify({ type: 'chunk', text: remaining }));
                broadcast({ type: 'chunk', text: remaining }, ws);
              }
            }
            remaining = '';
          }
        }
      }
    });

    const finalMessage = await stream.finalMessage();

    // Check if there are tool calls
    const toolUseBlocks = finalMessage.content.filter(b => b.type === 'tool_use');
    if (toolUseBlocks.length === 0 || finalMessage.stop_reason !== 'tool_use') {
      // No tool calls — done
      break;
    }

    // Build assistant message content for the conversation
    messages.push({ role: 'assistant', content: finalMessage.content });

    // Execute tool calls
    const toolResults = [];
    for (const toolBlock of toolUseBlocks) {
      if (toolBlock.name === 'generate_image') {
        try {
          ws.send(JSON.stringify({ type: 'chunk', text: '\n[生成图片中...]\n' }));
          const result = await generateImage(toolBlock.input.prompt, { size: toolBlock.input.size });
          const filename = `${result.id}.png`;
          generatedImages[filename] = result.filePath;
          toolResults.push({
            type: 'tool_result',
            tool_use_id: toolBlock.id,
            content: JSON.stringify({ filename, message: `图片已生成。在板书 LaTeX 中使用 \\\\includegraphics[width=0.8\\\\textwidth]{${filename}} 来引用此图片。` }),
          });
        } catch (err) {
          toolResults.push({
            type: 'tool_result',
            tool_use_id: toolBlock.id,
            content: JSON.stringify({ error: err.message }),
            is_error: true,
          });
        }
      } else {
        toolResults.push({
          type: 'tool_result',
          tool_use_id: toolBlock.id,
          content: JSON.stringify({ error: 'Unknown tool' }),
          is_error: true,
        });
      }
    }

    messages.push({ role: 'user', content: toolResults });
    // Continue the loop — AI will generate more text using the tool results
  }

  // Process special tags from full text
  const tags = await processResponseTags(fullText, slug);

  for (const bb of tags.blackboards) {
    // Pass generated images so LaTeX can reference them
    const event = { type: 'blackboard', action: bb.action, latex: bb.latex };
    if (Object.keys(generatedImages).length > 0) {
      // Compile server-side with images available
      try {
        const compiled = await compileLatex(bb.latex, { images: generatedImages });
        event.imageUrl = compiled.imageUrl;
      } catch (err) {
        console.error('Blackboard compile with images failed:', err.message);
        // Fall through — client will try to compile without images
      }
    }
    ws.send(JSON.stringify(event));
    broadcast(event, ws);
  }
  for (const err of tags.studentErrors) {
    broadcast({ type: 'student_error', error: err });
  }
  for (const pref of tags.studentPreferences) {
    broadcast({ type: 'student_update', update: { type: 'preference', ...pref } });
  }
  for (const m of tags.studentMasteries) {
    broadcast({ type: 'student_update', update: { type: 'mastery', ...m } });
  }

  const displayText = stripTags(fullText);
  const segments = buildOrderedSegments(fullText);
  broadcast({ type: 'response_done', fullText: displayText, segments }, ws);
  ws.send(JSON.stringify({ type: 'done', fullText: displayText, segments }));
}

export { handleChat, broadcast };
