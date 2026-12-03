import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import type { QaJobStatus, QaRunHistoryItem, QaRunReport } from '@cockpit/protocol';

const VALID_RUN_ID = /^run-[A-Za-z0-9_-]+$/;
const VALID_SCREENSHOT_NAME = /^[A-Za-z0-9._-]+\.png$/;

export interface QaRouterOptions {
  runsDir: string;
  targetUrl?: string;
  apiUrl?: string;
  repoRoot?: string;
}

function readJsonFile<T>(filePath: string): T | null {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as T;
  } catch {
    return null;
  }
}

function enrichReport(runsDir: string, report: QaRunReport | null): QaRunReport | null {
  if (!report) return null;
  return {
    ...report,
    results: (report.results ?? []).map((r) => {
      let screenshotUrl = r.screenshotUrl;
      if (!screenshotUrl && r.screenshotPath) {
        const file = basename(r.screenshotPath);
        if (VALID_SCREENSHOT_NAME.test(file)) {
          const candidate = join(runsDir, report.runId, 'screenshots', file);
          if (existsSync(candidate)) {
            screenshotUrl = `/api/qa/screenshots/${encodeURIComponent(report.runId)}/${encodeURIComponent(file)}`;
          }
        }
      }
      return { ...r, screenshotUrl };
    }),
  };
}

function loadHistory(runsDir: string): QaRunHistoryItem[] {
  const fromFile = readJsonFile<QaRunHistoryItem[]>(join(runsDir, 'history.json'));
  if (Array.isArray(fromFile) && fromFile.length > 0) {
    return fromFile;
  }
  if (!existsSync(runsDir)) return [];
  const entries = readdirSync(runsDir)
    .filter((name) => VALID_RUN_ID.test(name))
    .map((name) => {
      const rep = readJsonFile<QaRunReport>(join(runsDir, name, 'report.json'));
      if (!rep) return null;
      return {
        runId: rep.runId,
        startedAt: rep.startedAt,
        finishedAt: rep.finishedAt,
        summary: rep.summary,
      };
    })
    .filter((item): item is QaRunHistoryItem => item !== null)
    .sort((a, b) => b.startedAt - a.startedAt);
  return entries.slice(0, 30);
}

/**
 * Serves QA test run reports, history, screenshot artifacts, and triggers on-demand
 * black-box Playwright runs. Completely independent of BugController.
 */
export function qaRouter(opts: QaRouterOptions): Router {
  const r = Router();
  const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const repoRoot = opts.repoRoot ?? defaultRoot;
  const targetUrl = opts.targetUrl ?? 'http://localhost:5173';
  const apiUrl = opts.apiUrl ?? 'http://localhost:4000';

  let currentJob: QaJobStatus | null = null;

  const getLatestReport = (): QaRunReport | null => {
    const latest = readJsonFile<QaRunReport>(join(opts.runsDir, 'latest.json'));
    if (latest) return enrichReport(opts.runsDir, latest);
    const history = loadHistory(opts.runsDir);
    if (history.length === 0) return null;
    return enrichReport(opts.runsDir, readJsonFile<QaRunReport>(join(opts.runsDir, history[0].runId, 'report.json')));
  };

  r.get('/status', (_req, res) => {
    res.json({
      job: currentJob,
      latest: getLatestReport(),
      history: loadHistory(opts.runsDir),
    });
  });

  r.get('/history', (_req, res) => {
    res.json({ history: loadHistory(opts.runsDir) });
  });

  r.get('/reports/:runId', (req, res) => {
    const { runId } = req.params;
    if (runId === 'latest') {
      const latest = getLatestReport();
      if (!latest) return res.status(404).json({ error: 'No QA runs recorded yet' });
      return res.json({ report: latest });
    }
    if (!VALID_RUN_ID.test(runId)) {
      return res.status(400).json({ error: 'Invalid runId' });
    }
    const report = enrichReport(opts.runsDir, readJsonFile<QaRunReport>(join(opts.runsDir, runId, 'report.json')));
    if (!report) return res.status(404).json({ error: `QA run not found: ${runId}` });
    return res.json({ report });
  });

  r.get('/screenshots/:runId/:filename', (req, res) => {
    const { runId, filename } = req.params;
    if (!VALID_RUN_ID.test(runId) || !VALID_SCREENSHOT_NAME.test(filename)) {
      return res.status(400).json({ error: 'Invalid screenshot identifier' });
    }
    const filePath = join(opts.runsDir, runId, 'screenshots', filename);
    if (!existsSync(filePath) || !statSync(filePath).isFile()) {
      return res.status(404).json({ error: 'Screenshot not found' });
    }
    return res.sendFile(filePath);
  });

  r.post('/run', (req, res) => {
    if (currentJob?.running) {
      return res.status(409).json({ error: 'A QA suite run is already in progress', job: currentJob });
    }
    const rawLevels = Array.isArray(req.body?.levels)
      ? (req.body.levels as unknown[]).map((v) => String(v).trim()).filter((v) => ['1', '2', '3'].includes(v))
      : ['1', '2', '3'];
    const levels = rawLevels.length > 0 ? rawLevels : ['1', '2', '3'];

    const tsxCli = resolve(repoRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
    const runnerEntry = resolve(repoRoot, 'qa', 'src', 'runner.ts');
    if (!existsSync(tsxCli) || !existsSync(runnerEntry)) {
      return res.status(500).json({ error: 'QA runner entry not found in workspace' });
    }

    const job: QaJobStatus = {
      running: true,
      jobId: `qa-${randomUUID().slice(0, 8)}`,
      levels,
      startedAt: Date.now(),
      finishedAt: null,
      exitCode: null,
      logTail: [`Starting QA run (${levels.map((l) => `Level ${l}`).join(', ')})...`],
    };
    currentJob = job;

    const child = spawn(process.execPath, [tsxCli, runnerEntry, '--url', targetUrl, '--api', apiUrl, '--levels', levels.join(',')], {
      cwd: resolve(repoRoot, 'qa'),
      env: {
        ...process.env,
        QA_LEVELS: levels.join(','),
        QA_TARGET_URL: targetUrl,
        QA_API_URL: apiUrl,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const appendLines = (chunk: Buffer) => {
      const lines = chunk
        .toString('utf8')
        .split(/\r?\n/)
        .map((l) => l.trimEnd())
        .filter(Boolean);
      if (lines.length === 0) return;
      job.logTail = [...job.logTail, ...lines].slice(-40);
    };

    child.stdout.on('data', appendLines);
    child.stderr.on('data', appendLines);
    child.on('error', (err) => {
      job.logTail = [...job.logTail, `Process error: ${err.message}`].slice(-40);
      job.running = false;
      job.finishedAt = Date.now();
      job.exitCode = 1;
    });
    child.on('close', (code) => {
      job.running = false;
      job.finishedAt = Date.now();
      job.exitCode = code ?? 1;
    });

    return res.status(202).json({ job });
  });

  return r;
}
