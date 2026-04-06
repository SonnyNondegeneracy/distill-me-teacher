/**
 * blackboard.mjs — LaTeX blackboard compilation
 *
 * Compiles LaTeX source to PDF + PNG via local pdflatex + ImageMagick convert.
 *
 * Endpoints:
 *   POST /api/blackboard/compile  — compile LaTeX → PNG
 *   GET  /api/blackboard/history  — list past compilations
 *   GET  /api/blackboard/images/:id.png — serve compiled image
 */

import { Router } from 'express';
import { writeFile, readFile, readdir, mkdir, unlink, stat, copyFile, rm } from 'fs/promises';
import { join, basename } from 'path';
import { existsSync } from 'fs';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { randomUUID } from 'crypto';
import { getSettings } from './config.mjs';

const execFileAsync = promisify(execFile);

const OUTPUT_DIR = join(process.cwd(), 'blackboard_output');

/** Ensure output directory exists */
async function ensureOutputDir() {
  if (!existsSync(OUTPUT_DIR)) {
    await mkdir(OUTPUT_DIR, { recursive: true });
  }
}

/** Compile LaTeX to PNG */
async function compileLatex(latexSource, options = {}) {
  await ensureOutputDir();

  const id = randomUUID().slice(0, 8);
  const workDir = join(OUTPUT_DIR, `work-${id}`);
  await mkdir(workDir, { recursive: true });

  const texFile = join(workDir, 'board.tex');
  const pdfFile = join(workDir, 'board.pdf');
  const pngFile = join(OUTPUT_DIR, `${id}.png`);

  try {
    // Copy any provided images into the work directory
    if (options.images) {
      for (const [filename, srcPath] of Object.entries(options.images)) {
        await copyFile(srcPath, join(workDir, filename));
      }
    }

    // Inject missing packages before \begin{document}
    let finalSource = latexSource;
    let extraPackages = '';
    if (!latexSource.includes('ctex') && !latexSource.includes('CJK') && !latexSource.includes('xeCJK')) {
      extraPackages += '\\usepackage{ctex}\n';
    }
    if (options.images && !latexSource.includes('graphicx')) {
      extraPackages += '\\usepackage{graphicx}\n';
    }
    if (extraPackages) {
      finalSource = latexSource.replace(/\\begin\{document\}/, extraPackages + '\\begin{document}');
    }
    await writeFile(texFile, finalSource, 'utf-8');

    // Compile with xelatex (supports Unicode/CJK natively)
    for (let pass = 0; pass < 2; pass++) {
      try {
        await execFileAsync('xelatex', [
          '-interaction=nonstopmode',
          '-halt-on-error',
          '-output-directory', workDir,
          texFile,
        ], { timeout: 30000, cwd: workDir });
      } catch (e) {
        // Read the log for error details
        let logContent = '';
        try {
          logContent = await readFile(join(workDir, 'board.log'), 'utf-8');
          // Extract error lines
          const errorLines = logContent.split('\n').filter(l => l.startsWith('!') || l.includes('Error'));
          if (errorLines.length > 0) {
            throw new Error(`LaTeX compilation error:\n${errorLines.slice(0, 5).join('\n')}`);
          }
        } catch (logErr) {
          if (logErr.message.startsWith('LaTeX')) throw logErr;
        }
        if (pass === 1) throw new Error('pdflatex failed: ' + (e.stderr || e.message).slice(0, 500));
      }
    }

    // Check PDF was created
    if (!existsSync(pdfFile)) {
      throw new Error('PDF not generated — check LaTeX source for errors');
    }

    // Convert PDF to PNG with pdftoppm (avoids ImageMagick PDF security policy)
    try {
      // pdftoppm outputs <prefix>-1.png for single-page PDFs
      const ppmPrefix = join(workDir, 'board');
      await execFileAsync('pdftoppm', [
        '-png',
        '-r', '200',
        '-singlefile',
        pdfFile,
        ppmPrefix,
      ], { timeout: 30000 });

      // pdftoppm outputs board.png with -singlefile
      const ppmOutput = ppmPrefix + '.png';
      if (!existsSync(ppmOutput)) {
        throw new Error('pdftoppm produced no output');
      }

      // Move to final location
      const { rename } = await import('fs/promises');
      await rename(ppmOutput, pngFile);
    } catch (e) {
      throw new Error('PDF to PNG conversion failed: ' + (e.stderr || e.message).slice(0, 300));
    }

    // Save metadata
    await writeFile(join(OUTPUT_DIR, `${id}.json`), JSON.stringify({
      id,
      latex: latexSource,
      createdAt: new Date().toISOString(),
    }, null, 2), 'utf-8');

    // Cleanup work directory
    await rm(workDir, { recursive: true, force: true }).catch(() => {});

    return {
      id,
      imageUrl: `/api/blackboard/images/${id}.png`,
      pdfUrl: null, // PDF was in temp dir, only PNG persisted
    };
  } catch (err) {
    // Cleanup on error
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

/** Generate image from text prompt via configurable API */
async function generateImage(prompt, opts = {}) {
  await ensureOutputDir();
  const settings = getSettings();
  const cfg = settings.imageGen || {};
  const apiKey = cfg.apiKey || settings.dashscope?.apiKey;
  if (!apiKey) throw new Error('No image generation API key configured');

  const baseUrl = (cfg.baseUrl || 'https://dashscope.aliyuncs.com').replace(/\/$/, '');
  const model = cfg.model || 'wanx-v1';
  const size = opts.size || cfg.size || '1024*1024';

  // Prepend physics textbook illustration style
  const stylePrefix = cfg.stylePrefix || '物理教科书风格的黑白线条示意图，简洁清晰，适合教学，白色背景，无多余装饰。';
  const styledPrompt = `${stylePrefix}内容：${prompt}`;

  const id = randomUUID().slice(0, 8);
  const pngFile = join(OUTPUT_DIR, `${id}.png`);

  // Detect API type: DashScope vs OpenAI-compatible
  const isDashScope = baseUrl.includes('dashscope');

  if (isDashScope) {
    await _generateDashScope(styledPrompt, model, size, baseUrl, apiKey, pngFile);
  } else {
    // OpenAI-compatible API (yunwu.ai, openrouter, etc.)
    // Some models (Gemini image gen) use chat completions and return inline base64
    await _generateOpenAICompat(styledPrompt, model, size, baseUrl, apiKey, pngFile);
  }

  // Save metadata
  await writeFile(join(OUTPUT_DIR, `${id}.json`), JSON.stringify({
    id, prompt, type: 'image', createdAt: new Date().toISOString(),
  }, null, 2), 'utf-8');

  return { id, imageUrl: `/api/blackboard/images/${id}.png`, filePath: pngFile };
}

/** DashScope image generation (async task polling) */
async function _generateDashScope(prompt, model, size, baseUrl, apiKey, pngFile) {
  const isWan26 = model.startsWith('wan2.');
  const endpoint = isWan26
    ? `${baseUrl}/api/v1/services/aigc/image-generation/generation`
    : `${baseUrl}/api/v1/services/aigc/text2image/image-synthesis`;
  const body = isWan26
    ? {
        model,
        input: { messages: [{ role: 'user', content: [{ text: prompt }] }] },
        parameters: { enable_interleave: true, max_images: 1, size },
      }
    : {
        model,
        input: { prompt },
        parameters: { size, n: 1 },
      };

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
      'X-DashScope-Async': 'enable',
    },
    body: JSON.stringify(body),
  });

  const json = await resp.json();
  if (!resp.ok) {
    throw new Error(`DashScope API error (${resp.status}): ${json.message || json.error?.message || JSON.stringify(json).slice(0, 300)}`);
  }

  if (json.output?.task_id) {
    const taskId = json.output.task_id;
    const maxWait = 180000;
    const start = Date.now();
    while (Date.now() - start < maxWait) {
      await new Promise(r => setTimeout(r, 5000));
      const pollResp = await fetch(`${baseUrl}/api/v1/tasks/${taskId}`, {
        headers: { 'Authorization': `Bearer ${apiKey}` },
      });
      const poll = await pollResp.json();
      const status = poll.output?.task_status;
      if (status === 'SUCCEEDED') {
        let imageUrl = poll.output?.results?.[0]?.url || poll.output?.results?.[0]?.b64_image;
        if (!imageUrl && poll.output?.choices) {
          for (const choice of poll.output.choices) {
            const imgItem = choice.message?.content?.find(c => c.image);
            if (imgItem) { imageUrl = imgItem.image; break; }
          }
        }
        if (!imageUrl) throw new Error('Task succeeded but no image URL');
        if (imageUrl.startsWith('http')) {
          await downloadImage(imageUrl, pngFile);
        } else {
          await writeFile(pngFile, Buffer.from(imageUrl, 'base64'));
        }
        return;
      } else if (status === 'FAILED') {
        throw new Error(poll.output?.message || 'Image generation failed');
      }
    }
    if (!existsSync(pngFile)) throw new Error('Image generation timed out');
  } else if (findUrl(json)) {
    await downloadImage(findUrl(json), pngFile);
  } else if (findB64(json)) {
    await writeFile(pngFile, Buffer.from(findB64(json), 'base64'));
  } else {
    throw new Error('Unrecognized DashScope response: ' + JSON.stringify(json).slice(0, 200));
  }
}

/** OpenAI-compatible image generation (chat completions with inline base64 or images endpoint) */
async function _generateOpenAICompat(prompt, model, size, baseUrl, apiKey, pngFile) {
  // Try /images/generations first
  const imagesResp = await fetch(`${baseUrl}/images/generations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
    body: JSON.stringify({ model, prompt, n: 1, size: size.replace('*', 'x'), response_format: 'b64_json' }),
  });

  if (imagesResp.ok) {
    const json = await imagesResp.json();
    if (json.data?.[0]?.b64_json) {
      await writeFile(pngFile, Buffer.from(json.data[0].b64_json, 'base64'));
      return;
    }
    if (json.data?.[0]?.url) {
      await downloadImage(json.data[0].url, pngFile);
      return;
    }
  }

  // Fallback: chat completions (e.g., Gemini image gen returns inline base64 in markdown)
  const chatResp = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: `Generate an image: ${prompt}` }],
      max_tokens: 4096,
    }),
  });

  if (!chatResp.ok) {
    const errJson = await chatResp.json().catch(() => ({}));
    throw new Error(`Image API error (${chatResp.status}): ${errJson.error?.message || JSON.stringify(errJson).slice(0, 300)}`);
  }

  const chatJson = await chatResp.json();
  const content = chatJson.choices?.[0]?.message?.content || '';

  // Extract base64 from various formats:
  // 1. Markdown: ![...](data:image/...;base64,XXXX)
  // 2. Raw data URI: data:image/...;base64,XXXX
  // 3. Multimodal content array with image_url
  if (typeof content === 'string') {
    const b64Match = content.match(/data:image\/[^;]+;base64,([A-Za-z0-9+/=]+)/);
    if (b64Match) {
      await writeFile(pngFile, Buffer.from(b64Match[1], 'base64'));
      return;
    }
  } else if (Array.isArray(content)) {
    for (const part of content) {
      if (part.type === 'image_url') {
        const url = part.image_url?.url || '';
        const b64Match = url.match(/data:image\/[^;]+;base64,([A-Za-z0-9+/=]+)/);
        if (b64Match) {
          await writeFile(pngFile, Buffer.from(b64Match[1], 'base64'));
          return;
        }
        if (url.startsWith('http')) {
          await downloadImage(url, pngFile);
          return;
        }
      }
    }
  }

  throw new Error('Failed to extract image from API response');
}

/** Download image from URL and save to file */
async function downloadImage(url, destPath) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Failed to download image: ${resp.status}`);
  const buf = Buffer.from(await resp.arrayBuffer());
  await writeFile(destPath, buf);
}

/** Find URL in various response formats */
function findUrl(json) {
  return json.url
    || json.data?.[0]?.url
    || json.output?.results?.[0]?.url
    || json.output?.url
    || null;
}

/** Find base64 data in various response formats */
function findB64(json) {
  return json.b64_json
    || json.data?.[0]?.b64_json
    || json.output?.results?.[0]?.b64_json
    || json.output?.b64_json
    || null;
}

export function createBlackboardRouter() {
  const router = Router();

  // Compile LaTeX
  router.post('/compile', async (req, res) => {
    const { latex } = req.body;
    if (!latex) return res.status(400).json({ error: 'latex source required' });

    try {
      const result = await compileLatex(latex);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // List history
  router.get('/history', async (_req, res) => {
    await ensureOutputDir();
    try {
      const files = await readdir(OUTPUT_DIR);
      const items = [];
      for (const f of files) {
        if (!f.endsWith('.json')) continue;
        try {
          const meta = JSON.parse(await readFile(join(OUTPUT_DIR, f), 'utf-8'));
          const pngPath = join(OUTPUT_DIR, `${meta.id}.png`);
          if (existsSync(pngPath)) {
            const s = await stat(pngPath);
            items.push({
              ...meta,
              imageUrl: `/api/blackboard/images/${meta.id}.png`,
              size: s.size,
            });
          }
        } catch {}
      }
      items.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      res.json(items);
    } catch {
      res.json([]);
    }
  });

  // Serve images (handled by express.static in index.mjs, but also direct route)
  router.get('/images/:filename', async (req, res) => {
    const filePath = join(OUTPUT_DIR, req.params.filename);
    if (!existsSync(filePath)) return res.status(404).json({ error: 'Not found' });
    res.sendFile(filePath);
  });

  // Generate image from prompt
  router.post('/generate-image', async (req, res) => {
    const { prompt } = req.body;
    if (!prompt) return res.status(400).json({ error: 'prompt required' });
    try {
      const result = await generateImage(prompt);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}

export { compileLatex, generateImage };
