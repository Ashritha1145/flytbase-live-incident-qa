import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { QaRunReport } from '@cockpit/protocol';
import { qaRouter } from '../src/qa/router';

describe('/api/qa router', () => {
  let runsDir = '';
  const app = express();

  const sampleRunId = 'run-2026-12-02T12-00-00-000Z';
  const sampleReport: QaRunReport = {
    runId: sampleRunId,
    startedAt: 1000,
    finishedAt: 5000,
    targetUrl: 'http://localhost:5173',
    apiUrl: 'http://localhost:4000',
    summary: { total: 2, passed: 1, failed: 1, health: 'degraded' },
    results: [
      {
        id: 'L1-app-load',
        name: 'App loads cleanly',
        level: 'Level 1',
        category: 'Visual UI',
        expected: 'App loads cleanly',
        actual: 'Loaded cleanly',
        status: 'pass',
        timestamp: 2000,
        durationMs: 900,
        reproductionSteps: ['Open app'],
      },
      {
        id: 'L2-telemetry-stale-detection',
        name: 'Stale telemetry check',
        level: 'Level 2',
        category: 'Telemetry',
        expected: 'Shows stale',
        actual: 'Failed waiting for stale',
        status: 'fail',
        failureExplanation: 'Timed out waiting for stale state',
        screenshotPath: `C:\\tmp\\${sampleRunId}\\screenshots\\fail.png`,
        timestamp: 3000,
        durationMs: 1200,
        reproductionSteps: ['Stop simulator', 'Wait 7s'],
      },
    ],
  };

  beforeAll(() => {
    runsDir = mkdtempSync(join(tmpdir(), 'qa-router-test-'));
    const shotDir = join(runsDir, sampleRunId, 'screenshots');
    mkdirSync(shotDir, { recursive: true });
    writeFileSync(join(runsDir, sampleRunId, 'report.json'), JSON.stringify(sampleReport));
    writeFileSync(join(runsDir, 'latest.json'), JSON.stringify(sampleReport));
    writeFileSync(
      join(runsDir, 'history.json'),
      JSON.stringify([{ runId: sampleRunId, startedAt: 1000, finishedAt: 5000, summary: sampleReport.summary }]),
    );
    writeFileSync(join(shotDir, 'fail.png'), Buffer.from('PNGDATA'));

    app.use(express.json());
    app.use('/api/qa', qaRouter({ runsDir }));
  });

  afterAll(() => {
    rmSync(runsDir, { recursive: true, force: true });
  });

  it('returns status, history, enriched screenshotUrl, and serves PNG files safely', async () => {
    const statusRes = await request(app).get('/api/qa/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.latest.runId).toBe(sampleRunId);
    expect(statusRes.body.latest.results[1].screenshotUrl).toBe(`/api/qa/screenshots/${sampleRunId}/fail.png`);
    expect(statusRes.body.history).toHaveLength(1);

    const shotRes = await request(app).get(`/api/qa/screenshots/${sampleRunId}/fail.png`);
    expect(shotRes.status).toBe(200);
    expect(shotRes.body.toString()).toBe('PNGDATA');

    const badRun = await request(app).get('/api/qa/reports/..%2Fetc');
    expect(badRun.status).toBe(400);

    const badShot = await request(app).get(`/api/qa/screenshots/${sampleRunId}/secret.txt`);
    expect(badShot.status).toBe(400);
  });
});
