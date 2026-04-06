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
import { writeFile, readFile, readdir, mkdir, unlink, stat } from 'fs/promises';
import { join, basename } from 'path';
import { existsSync } from 'fs';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { randomUUID } from 'crypto';

const execFileAsync = promisify(execFile);

const OUTPUT_DIR = join(process.cwd(), 'blackboard_output');

/** Ensure output directory exists */
async function ensureOutputDir() {
  if (!existsSync(OUTPUT_DIR)) {
    await mkdir(OUTPUT_DIR, { recursive: true });
  }
}

/** Compile LaTeX to PNG */
async function compileLatex(latexSource) {
  await ensureOutputDir();

  const id = randomUUID().slice(0, 8);
  const workDir = join(OUTPUT_DIR, `work-${id}`);
  await mkdir(workDir, { recursive: true });

  const texFile = join(workDir, 'board.tex');
  const pdfFile = join(workDir, 'board.pdf');
  const pngFile = join(OUTPUT_DIR, `${id}.png`);

  try {
    // Write LaTeX source
    await writeFile(texFile, latexSource, 'utf-8');

    // Compile with pdflatex (two passes for references)
    for (let pass = 0; pass < 2; pass++) {
      try {
        await execFileAsync('pdflatex', [
          '-interaction=nonstopmode',
          '-halt-on-error',
          '-output-directory', workDir,
          texFile,
        ], { timeout: 30000 });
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
    const workFiles = await readdir(workDir);
    for (const f of workFiles) {
      await unlink(join(workDir, f)).catch(() => {});
    }
    await unlink(workDir).catch(() => {});

    return {
      id,
      imageUrl: `/api/blackboard/images/${id}.png`,
      pdfUrl: null, // PDF was in temp dir, only PNG persisted
    };
  } catch (err) {
    // Cleanup on error
    try {
      const workFiles = await readdir(workDir);
      for (const f of workFiles) await unlink(join(workDir, f)).catch(() => {});
      await unlink(workDir).catch(() => {});
    } catch {}
    throw err;
  }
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

  return router;
}

export { compileLatex };
