import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { QaCheckResult, QaRunReport, QaRunSummary } from './types.js';

export function summarizeResults(results: QaCheckResult[]): QaRunSummary {
  const total = results.length;
  const passed = results.filter((r) => r.status === 'pass').length;
  const failed = total - passed;
  const health: QaRunSummary['health'] = failed === 0 ? 'healthy' : passed === 0 ? 'failing' : 'degraded';
  return { total, passed, failed, health };
}

export function buildReport(params: {
  runId: string;
  startedAt: number;
  finishedAt: number;
  targetUrl: string;
  apiUrl: string;
  results: QaCheckResult[];
}): QaRunReport {
  return {
    runId: params.runId,
    startedAt: params.startedAt,
    finishedAt: params.finishedAt,
    targetUrl: params.targetUrl,
    apiUrl: params.apiUrl,
    summary: summarizeResults(params.results),
    results: params.results,
  };
}

export function saveReport(runsDir: string, report: QaRunReport): { reportPath: string; latestPath: string } {
  const runDir = join(runsDir, report.runId);
  mkdirSync(runDir, { recursive: true });
  const reportPath = join(runDir, 'report.json');
  const latestPath = join(runsDir, 'latest.json');
  const historyPath = join(runsDir, 'history.json');

  writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  writeFileSync(latestPath, JSON.stringify(report, null, 2), 'utf8');

  let history: Array<{ runId: string; startedAt: number; finishedAt: number; summary: QaRunReport['summary'] }> = [];
  if (existsSync(historyPath)) {
    try {
      const parsed = JSON.parse(readFileSync(historyPath, 'utf8')) as typeof history;
      if (Array.isArray(parsed)) history = parsed;
    } catch {
      history = [];
    }
  }
  history.unshift({
    runId: report.runId,
    startedAt: report.startedAt,
    finishedAt: report.finishedAt,
    summary: report.summary,
  });
  writeFileSync(historyPath, JSON.stringify(history.slice(0, 30), null, 2), 'utf8');

  return { reportPath, latestPath };
}
