/**
 * plans.mjs — Teaching plan CRUD + LLM generation
 *
 * Storage: ~/.claude/distill_me/{slug}/teaching_plans/{id}.json
 *
 * Endpoints:
 *   POST   /api/plans              — create plan
 *   GET    /api/plans              — list all plans
 *   GET    /api/plans/:id          — get plan
 *   PUT    /api/plans/:id          — update plan
 *   DELETE /api/plans/:id          — delete plan
 *   POST   /api/plans/:id/activate — set plan as active
 *   POST   /api/plans/generate     — LLM auto-generate plan from topic
 */

import { Router } from 'express';
import { readFile, readdir, writeFile, unlink, mkdir } from 'fs/promises';
import { join } from 'path';
import { existsSync } from 'fs';
import { homedir } from 'os';
import { randomUUID } from 'crypto';
import Anthropic from '@anthropic-ai/sdk';
import { getSettings } from './config.mjs';

function plansDir(slug) {
  return join(homedir(), '.claude', 'distill_me', slug, 'teaching_plans');
}

async function ensurePlansDir(slug) {
  const dir = plansDir(slug);
  if (!existsSync(dir)) await mkdir(dir, { recursive: true });
  return dir;
}

async function loadAllPlans(slug) {
  const dir = plansDir(slug);
  if (!existsSync(dir)) return [];
  const files = await readdir(dir);
  const plans = [];
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    try {
      const plan = JSON.parse(await readFile(join(dir, f), 'utf-8'));
      plans.push(plan);
    } catch {}
  }
  plans.sort((a, b) => new Date(b.updated_at || b.created_at) - new Date(a.updated_at || a.created_at));
  return plans;
}

const PLAN_GENERATOR_PROMPT = `你是一个教学计划生成专家。根据用户提供的主题和知识库内容，生成结构化的教学计划。

输出 JSON 格式：

\`\`\`json
{
  "title": "教学计划标题",
  "subject": "科目",
  "objectives": ["教学目标1", "教学目标2"],
  "sections": [
    {
      "title": "小节标题",
      "content": "讲解要点和大纲（详细）",
      "estimated_minutes": 15,
      "exercises": ["建议练习题"]
    }
  ]
}
\`\`\`

要求：
1. 每个 section 应该是一个独立的教学单元（15-30分钟）
2. 内容应循序渐进
3. 每节结束建议练习题用于检验理解
4. 讲解要点要足够详细，让AI能据此展开讲课`;

export function createPlansRouter() {
  const router = Router();

  // List plans
  router.get('/', async (req, res) => {
    const slug = req.query.slug || getSettings().persona?.slug;
    if (!slug) return res.json([]);
    res.json(await loadAllPlans(slug));
  });

  // Get plan
  router.get('/:id', async (req, res) => {
    const slug = req.query.slug || getSettings().persona?.slug;
    const planPath = join(plansDir(slug), `${req.params.id}.json`);
    if (!existsSync(planPath)) return res.status(404).json({ error: 'Plan not found' });
    res.json(JSON.parse(await readFile(planPath, 'utf-8')));
  });

  // Create plan
  router.post('/', async (req, res) => {
    const slug = req.body.slug || getSettings().persona?.slug;
    if (!slug) return res.status(400).json({ error: 'slug required' });

    const dir = await ensurePlansDir(slug);
    const plan = {
      id: randomUUID().slice(0, 8),
      title: req.body.title || '新教学计划',
      subject: req.body.subject || '',
      objectives: req.body.objectives || [],
      sections: req.body.sections || [],
      status: req.body.status || 'draft',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    await writeFile(join(dir, `${plan.id}.json`), JSON.stringify(plan, null, 2), 'utf-8');
    res.json(plan);
  });

  // Update plan
  router.put('/:id', async (req, res) => {
    const slug = req.body.slug || req.query.slug || getSettings().persona?.slug;
    const planPath = join(plansDir(slug), `${req.params.id}.json`);
    if (!existsSync(planPath)) return res.status(404).json({ error: 'Plan not found' });

    const existing = JSON.parse(await readFile(planPath, 'utf-8'));
    const updated = { ...existing, ...req.body, id: existing.id, created_at: existing.created_at, updated_at: new Date().toISOString() };
    await writeFile(planPath, JSON.stringify(updated, null, 2), 'utf-8');
    res.json(updated);
  });

  // Delete plan
  router.delete('/:id', async (req, res) => {
    const slug = req.query.slug || getSettings().persona?.slug;
    const planPath = join(plansDir(slug), `${req.params.id}.json`);
    try {
      await unlink(planPath);
      res.json({ ok: true });
    } catch (e) {
      res.status(404).json({ error: e.message });
    }
  });

  // Activate plan (deactivate others)
  router.post('/:id/activate', async (req, res) => {
    const slug = req.body.slug || req.query.slug || getSettings().persona?.slug;
    const dir = plansDir(slug);
    const plans = await loadAllPlans(slug);

    for (const p of plans) {
      if (p.status === 'active') {
        p.status = 'draft';
        await writeFile(join(dir, `${p.id}.json`), JSON.stringify(p, null, 2), 'utf-8');
      }
    }

    const planPath = join(dir, `${req.params.id}.json`);
    if (!existsSync(planPath)) return res.status(404).json({ error: 'Plan not found' });
    const plan = JSON.parse(await readFile(planPath, 'utf-8'));
    plan.status = 'active';
    plan.updated_at = new Date().toISOString();
    await writeFile(planPath, JSON.stringify(plan, null, 2), 'utf-8');
    res.json(plan);
  });

  // Auto-generate plan from topic
  router.post('/generate', async (req, res) => {
    const { topic, slug: reqSlug } = req.body;
    if (!topic) return res.status(400).json({ error: 'topic required' });

    const settings = getSettings();
    const slug = reqSlug || settings.persona?.slug;

    try {
      // Optionally compose knowledge context for the topic
      let knowledgeContext = '';
      try {
        const smPath = join(settings.distillMePath, 'tools', 'session-manager.mjs');
        const sm = await import(smPath);
        const memResult = await sm.composeMemoryContext(slug, topic, { phase: 'middle', user: settings.persona?.userId || 'student' });
        knowledgeContext = memResult.memories_xml || '';
      } catch {}

      const client = new Anthropic({
        apiKey: settings.anthropic.apiKey,
        baseURL: settings.anthropic.baseUrl,
      });

      const userMsg = knowledgeContext
        ? `主题：${topic}\n\n相关知识库内容：\n${knowledgeContext.slice(0, 8000)}`
        : `主题：${topic}`;

      const resp = await client.messages.create({
        model: settings.anthropic.model,
        max_tokens: 4096,
        system: PLAN_GENERATOR_PROMPT,
        messages: [{ role: 'user', content: userMsg }],
      });

      const text = resp.content?.find(b => b.type === 'text')?.text || '';
      const jsonMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/) || [null, text];
      let planData;
      try {
        planData = JSON.parse(jsonMatch[1].trim());
      } catch {
        const objMatch = text.match(/\{[\s\S]*\}/);
        planData = JSON.parse(objMatch[0]);
      }

      // Save as draft
      const dir = await ensurePlansDir(slug);
      const plan = {
        id: randomUUID().slice(0, 8),
        ...planData,
        status: 'draft',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      await writeFile(join(dir, `${plan.id}.json`), JSON.stringify(plan, null, 2), 'utf-8');
      res.json(plan);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}
