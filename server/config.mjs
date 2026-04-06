/**
 * config.mjs — Configuration persistence for DistillMe Teacher
 */

import { readFile, writeFile } from 'fs/promises';
import { join } from 'path';

const CONFIG_PATH = join(process.cwd(), 'config.json');

const DEFAULTS = {
  distillMePath: '',
  anthropic: {
    apiKey: '',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-sonnet-4-20250514',
  },
  dashscope: {
    apiKey: '',
    ttsModel: 'cosyvoice-v3-flash',
    voiceId: 'longanyang',
    clonedVoices: [],
  },
  persona: {
    slug: '',
    userId: 'student',
  },
  voice: {
    rate: 1.0,
    pitch: 1.0,
    volume: 50,
    delay: 0,
  },
  subtitle: {
    fontSize: 28,
  },
  knowledge: {
    defaultImportance: 0.85,
    chunkSize: 8000,
    topK: 12,
  },
  imageGen: {
    apiKey: '',
    baseUrl: 'https://dashscope.aliyuncs.com',
    model: 'wanx-v1',
    size: '1024*1024',
    stylePrefix: '物理教科书风格的黑白线条示意图，简洁清晰，适合教学，白色背景，无多余装饰。',
  },
};

let _settings = null;

function deepMerge(target, source) {
  const out = { ...target };
  for (const key of Object.keys(source)) {
    if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])) {
      out[key] = deepMerge(out[key] || {}, source[key]);
    } else {
      out[key] = source[key];
    }
  }
  return out;
}

export async function loadSettings() {
  try {
    const raw = await readFile(CONFIG_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    _settings = deepMerge(DEFAULTS, parsed);
  } catch {
    _settings = { ...DEFAULTS };
  }

  // Env overrides
  if (process.env.ANTHROPIC_AUTH_TOKEN && !_settings.anthropic.apiKey) {
    _settings.anthropic.apiKey = process.env.ANTHROPIC_AUTH_TOKEN;
  }
  if (process.env.ANTHROPIC_BASE_URL && !_settings.anthropic.baseUrl) {
    _settings.anthropic.baseUrl = process.env.ANTHROPIC_BASE_URL;
  }

  return _settings;
}

export async function saveSettings(updates) {
  if (!_settings) await loadSettings();
  _settings = deepMerge(_settings, updates);
  await writeFile(CONFIG_PATH, JSON.stringify(_settings, null, 2) + '\n', 'utf-8');
  return _settings;
}

export function getSettings() {
  if (!_settings) throw new Error('Settings not loaded — call loadSettings() first');
  return _settings;
}

/** Mask API keys for frontend display */
export function getSafeSettings() {
  const s = { ...getSettings() };
  const mask = (v) => v ? `***${v.slice(-4)}` : '';
  s.anthropic = { ...s.anthropic, apiKey: mask(s.anthropic.apiKey) };
  s.dashscope = { ...s.dashscope, apiKey: mask(s.dashscope.apiKey) };
  s.imageGen = { ...s.imageGen, apiKey: mask(s.imageGen?.apiKey) };
  return s;
}
