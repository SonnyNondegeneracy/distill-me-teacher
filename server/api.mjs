/**
 * api.mjs — REST API routes for DistillMe Teacher
 *
 * Settings, persona list, knowledge management, TTS, distillation, blackboard.
 */

import { Router } from 'express';
import { readdir } from 'fs/promises';
import { join } from 'path';
import { existsSync } from 'fs';
import { homedir } from 'os';
import { getSettings, saveSettings, getSafeSettings } from './config.mjs';
import { createTTSRouter } from './tts.mjs';
import { createDistillRouter } from './distill.mjs';
import { createBlackboardRouter } from './blackboard.mjs';
import { createPlansRouter } from './plans.mjs';

export function createApiRouter() {
  const router = Router();

  // Settings
  router.get('/settings', (_req, res) => {
    res.json(getSafeSettings());
  });

  router.post('/settings', async (req, res) => {
    try {
      const updated = await saveSettings(req.body);
      res.json({ ok: true, settings: getSafeSettings() });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // List available personas
  router.get('/personas', async (_req, res) => {
    try {
      const dir = join(homedir(), '.claude', 'distill_me');
      if (!existsSync(dir)) return res.json([]);
      const entries = await readdir(dir, { withFileTypes: true });
      const slugs = entries.filter(e => e.isDirectory()).map(e => e.name);
      res.json(slugs);
    } catch {
      res.json([]);
    }
  });

  // TTS endpoints
  router.use('/tts', createTTSRouter());

  // Distillation endpoints
  router.use('/distill', createDistillRouter());

  // Blackboard endpoints
  router.use('/blackboard', createBlackboardRouter());

  // Teaching plans endpoints
  router.use('/plans', createPlansRouter());

  // Debug: compose memory context
  router.post('/compose', async (req, res) => {
    try {
      const settings = getSettings();
      const smPath = join(settings.distillMePath, 'tools', 'session-manager.mjs');
      const sm = await import(smPath);
      const slug = req.body.slug || settings.persona.slug;
      const result = await sm.composeMemoryContext(slug, req.body.message || '', {
        phase: req.body.phase || 'middle',
        user: req.body.user || settings.persona.userId,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}
