import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchQaBrowser, QaHarness } from './harness.js';
import { buildReport, saveReport } from './report.js';
import { runLevel1Suite } from './suites/level1.js';
import { runLevel2Suite } from './suites/level2.js';
import { runLevel3Suite } from './suites/level3.js';
import type { QaCheckResult } from './types.js';

function readArg(flag: string, fallback: string): string {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
  return fallback;
}

export async function runQaSuite(opts?: {
  targetUrl?: string;
  apiUrl?: string;
  runsDir?: string;
  levels?: string[];
}) {
  const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const targetUrl = opts?.targetUrl ?? readArg('--url', process.env.QA_TARGET_URL ?? 'http://localhost:5173');
  const apiUrl = opts?.apiUrl ?? readArg('--api', process.env.QA_API_URL ?? 'http://localhost:4000');
  const runsDir = opts?.runsDir ?? resolve(rootDir, '.data', 'qa-runs');
  const levels =
    opts?.levels ??
    readArg('--levels', process.env.QA_LEVELS ?? '1,2,3')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  const runId = `run-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  const startedAt = Date.now();
  const screenshotDir = resolve(runsDir, runId, 'screenshots');

  const browser = await launchQaBrowser();
  const results: QaCheckResult[] = [];
  try {
    const qa = new QaHarness(browser, { targetUrl, apiUrl, screenshotDir });
    if (levels.includes('1') || levels.includes('all')) {
      results.push(...(await runLevel1Suite(qa)));
    }
    if (levels.includes('2') || levels.includes('all')) {
      results.push(...(await runLevel2Suite(qa)));
    }
    if (levels.includes('3') || levels.includes('all')) {
      results.push(...(await runLevel3Suite(qa)));
    }
  } finally {
    await browser.close();
  }

  const finishedAt = Date.now();
  const report = buildReport({ runId, startedAt, finishedAt, targetUrl, apiUrl, results });
  const { reportPath } = saveReport(runsDir, report);
  return { report, reportPath };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runQaSuite()
    .then(({ report, reportPath }) => {
      console.log(
        `\n[QA] Run ${report.runId} finished: ${report.summary.passed}/${report.summary.total} passed (health=${report.summary.health})`,
      );
      for (const r of report.results) {
        const icon = r.status === 'pass' ? 'PASS' : 'FAIL';
        console.log(`  [${icon}] ${r.id} (${r.level} · ${r.category}) - ${r.actual}`);
      }
      console.log(`[QA] Report saved: ${reportPath}\n`);
      process.exit(report.summary.failed > 0 ? 1 : 0);
    })
    .catch((err) => {
      console.error('[QA] Fatal error:', err);
      process.exit(1);
    });
}
