import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateSemanticVisual } from '../src/aiEvaluator.js';
import { buildReport, saveReport, summarizeResults } from '../src/report.js';
import type { QaCheckResult } from '../src/types.js';

const sampleCheck = (id: string, status: 'pass' | 'fail'): QaCheckResult => ({
  id,
  name: id,
  level: 'Level 1',
  category: 'Visual UI',
  expected: 'ok',
  actual: status === 'pass' ? 'ok' : 'boom',
  status,
  failureExplanation: status === 'fail' ? 'boom' : undefined,
  timestamp: 1000,
  durationMs: 100,
  reproductionSteps: ['step 1'],
});

describe('QA report generation', () => {
  it('computes healthy/degraded/failing summaries accurately', () => {
    expect(summarizeResults([sampleCheck('a', 'pass')])).toEqual({
      total: 1,
      passed: 1,
      failed: 0,
      health: 'healthy',
    });
    expect(summarizeResults([sampleCheck('a', 'pass'), sampleCheck('b', 'fail')])).toEqual({
      total: 2,
      passed: 1,
      failed: 1,
      health: 'degraded',
    });
    expect(summarizeResults([sampleCheck('a', 'fail')])).toEqual({
      total: 1,
      passed: 0,
      failed: 1,
      health: 'failing',
    });
  });

  it('persists report, latest, and rolling history files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'qa-rep-'));
    try {
      const r1 = buildReport({
        runId: 'run-1',
        startedAt: 1000,
        finishedAt: 2000,
        targetUrl: 'http://localhost:5173',
        apiUrl: 'http://localhost:4000',
        results: [sampleCheck('a', 'pass')],
      });
      const saved = saveReport(dir, r1);
      expect(JSON.parse(readFileSync(saved.latestPath, 'utf8')).runId).toBe('run-1');
      const hist = JSON.parse(readFileSync(join(dir, 'history.json'), 'utf8'));
      expect(hist).toHaveLength(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('runs deterministic semantic/layout fallback when no LLM API key is configured', async () => {
    const prevG = process.env.GEMINI_API_KEY;
    const prevO = process.env.OPENAI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      const ok = await evaluateSemanticVisual({
        screenshotPath: 'nonexistent.png',
        visibleTextSample: 'Socket connected',
        layoutIssues: [],
      });
      expect(ok.mode).toBe('heuristic-fallback');
      expect(ok.passed).toBe(true);

      const bad = await evaluateSemanticVisual({
        screenshotPath: 'nonexistent.png',
        visibleTextSample: 'NaN',
        layoutIssues: ['Rendered text contains "NaN"'],
      });
      expect(bad.passed).toBe(false);
    } finally {
      if (prevG !== undefined) process.env.GEMINI_API_KEY = prevG;
      if (prevO !== undefined) process.env.OPENAI_API_KEY = prevO;
    }
  });
});
