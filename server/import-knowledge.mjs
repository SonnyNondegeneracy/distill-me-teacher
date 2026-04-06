#!/usr/bin/env node
/**
 * import-knowledge.mjs — Import structured physics problem sets into knowledge memories
 *
 * Usage:
 *   node server/import-knowledge.mjs --slug Nondegeneracy \
 *     --source /path/to/《物理学大题典》1力学.json \
 *     --subject 力学
 *
 * Strategy: Each chapter section → LLM distills core concepts + representative problems → knowledge memory
 * Produces ~1-2 memories per section (30-40 total for mechanics)
 */

import { readFile, writeFile } from 'fs/promises';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { homedir } from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';
import Anthropic from '@anthropic-ai/sdk';

const execFileAsync = promisify(execFile);

// Parse CLI args
const args = process.argv.slice(2);
function getArg(name) {
  const idx = args.indexOf(`--${name}`);
  return idx !== -1 ? args[idx + 1] : null;
}

const slug = getArg('slug') || 'Nondegeneracy';
const sourcePath = getArg('source');
const subject = getArg('subject') || '力学';
const dryRun = args.includes('--dry-run');

if (!sourcePath) {
  console.error('Usage: node import-knowledge.mjs --slug <slug> --source <path> --subject <subject> [--dry-run]');
  process.exit(1);
}

// Load config
const __dirname = dirname(fileURLToPath(import.meta.url));
const configPath = join(__dirname, '..', 'config.json');
let config;
try {
  config = JSON.parse(await readFile(configPath, 'utf-8'));
} catch {
  console.error('Cannot read config.json');
  process.exit(1);
}

const distillMePath = config.distillMePath;
const personaDir = join(homedir(), '.claude', 'distill_me', slug);
const memoriesDir = join(personaDir, 'memories');
const toolsDir = join(distillMePath, 'tools');
const modelDir = join(distillMePath, 'model');

// LLM client
const client = new Anthropic({
  apiKey: config.anthropic.apiKey,
  baseURL: config.anthropic.baseUrl,
});
const model = config.anthropic.model;

const DISTILL_PROMPT = `你是一个物理教学知识蒸馏专家。你的任务是从一组物理题目中提取核心知识点。

## 要求

对于给定的一组物理题目（同一章节），提取：
1. **核心概念**：该章节涉及的关键物理概念和定理
2. **解题方法**：常见的解题思路和技巧
3. **代表题**：选取 2-3 道最有代表性的题目（包含题目和解答要点）

## 输出格式

输出为 JSON 数组：

\`\`\`json
[{
  "topic": "英文知识点slug，用-连接",
  "tags": ["科目", "章节", "关键词1", "关键词2"],
  "keywords": ["核心术语1", "核心术语2"],
  "body": "知识点内容（markdown格式），包括：\\n## 核心概念\\n...\\n## 解题方法\\n...\\n## 代表题\\n...",
  "importance": 0.85-0.95,
  "difficulty": "basic|intermediate|advanced"
}]
\`\`\`

注意：
- topic slug 用英文，如 "newton-second-law", "angular-momentum-conservation"
- body 要详细，包含完整的概念说明和代表题（含解答要点）
- 每个知识点的 body 控制在 1000-3000 字
- 一般输出 1-2 个知识点`;

// Load source data
console.log(`Loading ${sourcePath}...`);
const sourceData = JSON.parse(await readFile(sourcePath, 'utf-8'));

// Process each chapter section
const sections = Object.entries(sourceData);
console.log(`Found ${sections.length} sections`);

let totalMemories = 0;
let totalErrors = 0;

for (const [sectionKey, section] of sections) {
  const title = section.title || sectionKey;
  const problems = section.sub || {};
  const problemList = Object.entries(problems);

  if (problemList.length === 0) {
    console.log(`  [skip] ${sectionKey}: ${title} (no problems)`);
    continue;
  }

  console.log(`\n[${sectionKey}] ${title} — ${problemList.length} problems`);

  // Build input: sample up to 8 problems per section
  const sampled = problemList.length <= 8
    ? problemList
    : problemList.filter((_, i) => i % Math.ceil(problemList.length / 8) === 0).slice(0, 8);

  const inputText = sampled.map(([id, p]) => {
    const problem = (p.problem || '').slice(0, 1000);
    const solution = (p.solution || '').slice(0, 800);
    return `### ${id}\n\n**题目：**\n${problem}\n\n**解答要点：**\n${solution}`;
  }).join('\n\n---\n\n');

  const userMsg = `科目：${subject}\n章节：${sectionKey} ${title}\n总题数：${problemList.length}\n\n以下是该章节的代表题目：\n\n${inputText}`;

  if (dryRun) {
    console.log(`  [dry-run] Would send ${userMsg.length} chars to LLM`);
    continue;
  }

  // Call LLM to distill
  let memories;
  try {
    const resp = await client.messages.create({
      model,
      max_tokens: 4096,
      system: DISTILL_PROMPT,
      messages: [{ role: 'user', content: userMsg }],
    });

    const text = resp.content?.find(b => b.type === 'text')?.text || '';
    const arrMatch = text.match(/\[[\s\S]*\]/);
    if (arrMatch) {
      memories = JSON.parse(arrMatch[0]);
    } else {
      const objMatch = text.match(/\{[\s\S]*\}/);
      memories = objMatch ? [JSON.parse(objMatch[0])] : [];
    }
  } catch (e) {
    console.error(`  [error] LLM call failed: ${e.message?.slice(0, 200)}`);
    totalErrors++;
    continue;
  }

  // Write each memory
  for (const mem of memories) {
    if (!mem.topic || !mem.body) {
      console.log(`  [skip] Empty memory`);
      continue;
    }

    try {
      const memArgs = [
        slug, 'knowledge', mem.topic,
        '--body', mem.body,
        '--type', 'semantic',
        '--importance', String(mem.importance || 0.9),
      ];
      const tags = [subject, sectionKey, ...(mem.tags || []), ...(mem.keywords || [])];
      if (tags.length) memArgs.push('--tags', tags.join(','));

      const { stdout } = await execFileAsync('node', [join(toolsDir, 'memory-writer.mjs'), ...memArgs], { timeout: 30000 });
      const result = JSON.parse(stdout);
      console.log(`  [ok] ${mem.topic} → ${result.id || result.filePath || 'saved'}`);
      totalMemories++;
    } catch (e) {
      console.error(`  [error] Memory write failed: ${e.message?.slice(0, 200)}`);
      totalErrors++;
    }
  }
}

console.log(`\n=== Import complete ===`);
console.log(`Total memories: ${totalMemories}`);
console.log(`Total errors: ${totalErrors}`);

// Rebuild FAISS index
if (totalMemories > 0 && !dryRun) {
  console.log('\nRebuilding FAISS index...');
  try {
    await execFileAsync('python3', [join(modelDir, 'embedder.py'), 'build', memoriesDir, personaDir], { timeout: 120000 });
    console.log('FAISS index rebuilt.');
  } catch (e) {
    console.error('Index rebuild failed:', e.message?.slice(0, 200));
  }

  console.log('Running cold_start links...');
  try {
    await execFileAsync('python3', [join(modelDir, 'cold_start.py'), personaDir], { timeout: 120000 });
    console.log('Links generated.');
  } catch (e) {
    console.error('Cold start failed:', e.message?.slice(0, 200));
  }
}

console.log('Done.');
