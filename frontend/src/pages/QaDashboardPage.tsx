import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type {
  BugCatalogEntry,
  BugId,
  QaCheckResult,
  QaJobStatus,
  QaLevel,
  QaRunHistoryItem,
  QaRunReport,
} from '@cockpit/protocol';
import { apiFetch } from '../api/client';
import { config } from '../config';
import { TESTIDS } from '../testids';

type BugEntryWithStatus = BugCatalogEntry & { active: boolean };

interface QaStatusResponse {
  job: QaJobStatus | null;
  latest: QaRunReport | null;
  history: QaRunHistoryItem[];
}

function fmtDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function fmtDate(ts: number): string {
  return new Date(ts).toLocaleString();
}

function pickInitialCheck(report: QaRunReport | null): string | null {
  if (!report || report.results.length === 0) return null;
  return (report.results.find((r) => r.status === 'fail') ?? report.results[0]).id;
}

export function QaDashboardPage() {
  const [report, setReport] = useState<QaRunReport | null>(null);
  const [history, setHistory] = useState<QaRunHistoryItem[]>([]);
  const [job, setJob] = useState<QaJobStatus | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string>('latest');
  const selectedRunIdRef = useRef<string>('latest');
  selectedRunIdRef.current = selectedRunId;
  const [selectedCheckId, setSelectedCheckId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'pass' | 'fail'>('all');
  const [levelFilter, setLevelFilter] = useState<'all' | QaLevel>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [loading, setLoading] = useState<boolean>(true);
  const [triggerError, setTriggerError] = useState<string | null>(null);

  const [showBugLab, setShowBugLab] = useState<boolean>(false);
  const [bugCatalog, setBugCatalog] = useState<BugEntryWithStatus[]>([]);
  const [bugBusy, setBugBusy] = useState<boolean>(false);

  const loadStatus = useCallback(async () => {
    try {
      const res = await apiFetch<QaStatusResponse>('/api/qa/status');
      setJob(res.job);
      setHistory(res.history);
      if (selectedRunIdRef.current === 'latest') {
        setReport(res.latest);
        setSelectedCheckId((prev) => {
          if (prev && res.latest?.results.some((r) => r.id === prev)) return prev;
          return pickInitialCheck(res.latest);
        });
      }
      setTriggerError(null);
    } catch (err) {
      setTriggerError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadRunById = useCallback(async (runId: string) => {
    setSelectedRunId(runId);
    selectedRunIdRef.current = runId;
    setLoading(true);
    try {
      const res = await apiFetch<{ report: QaRunReport }>(`/api/qa/reports/${encodeURIComponent(runId)}`);
      setReport(res.report);
      setSelectedCheckId(pickInitialCheck(res.report));
      setTriggerError(null);
    } catch (err) {
      setTriggerError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadBugCatalog = useCallback(async () => {
    try {
      const res = await apiFetch<{ catalog: BugEntryWithStatus[] }>('/api/control/bugs');
      setBugCatalog(res.catalog);
    } catch {
      // Optional control route
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    void loadBugCatalog();
  }, [loadStatus, loadBugCatalog]);

  useEffect(() => {
    if (!job?.running) return;
    const timer = setInterval(() => {
      void loadStatus();
    }, 2000);
    return () => clearInterval(timer);
  }, [job?.running, loadStatus]);

  const triggerRun = async (levels: Array<'1' | '2' | '3'>) => {
    setTriggerError(null);
    try {
      const res = await apiFetch<{ job: QaJobStatus }>('/api/qa/run', {
        method: 'POST',
        body: JSON.stringify({ levels }),
      });
      setSelectedRunId('latest');
      selectedRunIdRef.current = 'latest';
      setJob(res.job);
    } catch (err) {
      setTriggerError((err as Error).message);
    }
  };

  const toggleBug = async (id: BugId, enabled: boolean) => {
    setBugBusy(true);
    try {
      const res = await apiFetch<{ catalog: BugEntryWithStatus[] }>('/api/control/bugs', {
        method: 'POST',
        body: JSON.stringify({ id, enabled }),
      });
      setBugCatalog(res.catalog);
    } finally {
      setBugBusy(false);
    }
  };

  const clearAllBugs = async () => {
    setBugBusy(true);
    try {
      const res = await apiFetch<{ catalog: BugEntryWithStatus[] }>('/api/control/bugs', {
        method: 'DELETE',
      });
      setBugCatalog(res.catalog);
    } finally {
      setBugBusy(false);
    }
  };

  const results = report?.results ?? [];

  const categories = useMemo(() => {
    const map = new Map<string, { passed: number; failed: number }>();
    for (const r of results) {
      const entry = map.get(r.category) ?? { passed: 0, failed: 0 };
      if (r.status === 'pass') entry.passed += 1;
      else entry.failed += 1;
      map.set(r.category, entry);
    }
    return [...map.entries()].map(([category, counts]) => ({ category, ...counts }));
  }, [results]);

  const levelBreakdown = useMemo(() => {
    const levels: QaLevel[] = ['Level 1', 'Level 2', 'Level 3'];
    return levels.map((lvl) => {
      const items = results.filter((r) => r.level === lvl);
      const passed = items.filter((r) => r.status === 'pass').length;
      const failed = items.length - passed;
      return { level: lvl, total: items.length, passed, failed };
    });
  }, [results]);

  const filteredResults = useMemo(() => {
    return results.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (levelFilter !== 'all' && r.level !== levelFilter) return false;
      if (categoryFilter !== 'all' && r.category !== categoryFilter) return false;
      return true;
    });
  }, [results, statusFilter, levelFilter, categoryFilter]);

  const selectedCheck: QaCheckResult | null = useMemo(() => {
    if (filteredResults.length === 0) return null;
    return filteredResults.find((r) => r.id === selectedCheckId) ?? filteredResults[0];
  }, [filteredResults, selectedCheckId]);

  const totalDurationMs = useMemo(
    () => (report ? report.finishedAt - report.startedAt : 0),
    [report],
  );
  const activeBugCount = bugCatalog.filter((b) => b.active).length;

  return (
    <div className="qa-page" data-testid={TESTIDS.qaPage}>
      <header className="cockpit-top qa-topbar">
        <div className="top-left">
          <Link className="btn btn-ghost btn-small" to="/">
            ← Live Cockpit
          </Link>
          <div className="brand">Intelligent QA & Verification Dashboard</div>
          {report && (
            <span
              className={`pill pill-qa-${report.summary.health}`}
              data-testid={TESTIDS.qaHealthBadge}
            >
              {report.summary.health.toUpperCase()} · {report.summary.passed}/{report.summary.total}
            </span>
          )}
        </div>
        <div className="top-right qa-actions">
          <button
            type="button"
            className="btn btn-small"
            disabled={!!job?.running}
            onClick={() => void triggerRun(['1'])}
          >
            Run L1
          </button>
          <button
            type="button"
            className="btn btn-small"
            disabled={!!job?.running}
            onClick={() => void triggerRun(['2'])}
          >
            Run L2
          </button>
          <button
            type="button"
            className="btn btn-small"
            disabled={!!job?.running}
            onClick={() => void triggerRun(['3'])}
          >
            Run L3
          </button>
          <button
            type="button"
            className="btn btn-primary btn-small"
            data-testid={TESTIDS.qaRunAllBtn}
            disabled={!!job?.running}
            onClick={() => void triggerRun(['1', '2', '3'])}
          >
            {job?.running ? 'Running QA…' : 'Run All (L1–L3)'}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-small"
            data-testid={TESTIDS.qaBugLabToggle}
            onClick={() => {
              setShowBugLab((v) => !v);
              void loadBugCatalog();
            }}
          >
            Target Bug Lab {activeBugCount > 0 ? `(${activeBugCount} active)` : ''}
          </button>
        </div>
      </header>

      <div className="qa-content">
        {triggerError && (
          <div className="telemetry-warning" role="alert">
            {triggerError}
          </div>
        )}

        {job && (
          <div className={`qa-job-banner ${job.running ? 'qa-job-running' : job.exitCode === 0 ? 'qa-job-ok' : 'qa-job-fail'}`}>
            <div className="qa-job-head">
              <strong>
                {job.running
                  ? `Running Playwright QA (${job.levels.map((l) => `L${l}`).join(', ')})…`
                  : `Last triggered run finished (exit ${job.exitCode ?? 0})`}
              </strong>
              <span className="muted">
                Job {job.jobId} · Started {fmtDate(job.startedAt)}
              </span>
            </div>
            {job.logTail.length > 0 && (
              <pre className="qa-log-tail">{job.logTail.slice(-6).join('\n')}</pre>
            )}
          </div>
        )}

        {showBugLab && (
          <section className="panel qa-bug-lab">
            <div className="qa-bug-lab-head">
              <div>
                <h2>External Target Bug Injection Lab</h2>
                <p className="muted qa-bug-lab-note">
                  Controls backend/frontend target behavior via <code>/api/control/bugs</code>. The QA automation suite has zero knowledge of these flags and detects faults strictly via browser observations & simulator ground truth.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-small"
                disabled={bugBusy || activeBugCount === 0}
                onClick={() => void clearAllBugs()}
              >
                Clear All Bugs
              </button>
            </div>
            <div className="qa-bug-grid">
              {bugCatalog.map((bug) => (
                <label key={bug.id} className={`qa-bug-card ${bug.active ? 'qa-bug-active' : ''}`}>
                  <div className="qa-bug-card-top">
                    <input
                      type="checkbox"
                      checked={bug.active}
                      disabled={bugBusy}
                      onChange={(e) => void toggleBug(bug.id, e.target.checked)}
                    />
                    <strong>{bug.title}</strong>
                    <span className="pill">{bug.level}</span>
                  </div>
                  <div className="muted qa-bug-desc">
                    <code>{bug.id}</code> — {bug.description}
                  </div>
                </label>
              ))}
            </div>
          </section>
        )}

        <section className="qa-summary-strip">
          <div className="panel qa-stat-card">
            <div className="qa-stat-label">Overall Health</div>
            <div className={`qa-stat-value qa-health-text-${report?.summary.health ?? 'none'}`}>
              {report ? report.summary.health.toUpperCase() : loading ? 'LOADING' : 'NO RUNS'}
            </div>
            <div className="muted qa-stat-sub">
              {report ? `${report.summary.passed} passed · ${report.summary.failed} failed` : 'Run QA to generate evidence'}
            </div>
          </div>

          <div className="panel qa-stat-card">
            <div className="qa-stat-label">Execution Window</div>
            <div className="qa-stat-value">{report ? fmtDuration(totalDurationMs) : '—'}</div>
            <div className="muted qa-stat-sub">
              {report ? `Finished ${fmtDate(report.finishedAt)}` : '—'}
            </div>
          </div>

          <div className="panel qa-stat-card">
            <div className="qa-stat-label">Run History ({history.length})</div>
            <select
              className="input qa-run-select"
              aria-label="Select QA run"
              data-testid={TESTIDS.qaRunSelect}
              value={selectedRunId}
              onChange={(e) => void loadRunById(e.target.value)}
            >
              <option value="latest">Latest Run</option>
              {history.map((h) => (
                <option key={h.runId} value={h.runId}>
                  {h.runId} · {h.summary.health.toUpperCase()} ({h.summary.passed}/{h.summary.total})
                </option>
              ))}
            </select>
            <div className="muted qa-stat-sub">Target {report?.targetUrl ?? config.apiUrl}</div>
          </div>

          {levelBreakdown.map((lb) => (
            <button
              key={lb.level}
              type="button"
              className={`panel qa-stat-card qa-level-card ${levelFilter === lb.level ? 'qa-level-active' : ''}`}
              onClick={() => setLevelFilter((prev) => (prev === lb.level ? 'all' : lb.level))}
            >
              <div className="qa-stat-label">{lb.level}</div>
              <div className="qa-stat-value">
                {lb.passed}/{lb.total}
              </div>
              <div className="muted qa-stat-sub">
                {lb.total === 0 ? 'Not included in run' : lb.failed === 0 ? 'All checks passed' : `${lb.failed} failed`}
              </div>
            </button>
          ))}
        </section>

        {categories.length > 0 && (
          <section className="qa-category-bar">
            {categories.map((cat) => (
              <button
                key={cat.category}
                type="button"
                className={`qa-cat-chip ${categoryFilter === cat.category ? 'active' : ''} ${cat.failed > 0 ? 'has-fail' : ''}`}
                onClick={() => setCategoryFilter((prev) => (prev === cat.category ? 'all' : cat.category))}
              >
                <span>{cat.category}</span>
                <span className="qa-cat-count">
                  {cat.passed}/{cat.passed + cat.failed}
                </span>
              </button>
            ))}
          </section>
        )}

        <section className="qa-workspace">
          <div className="panel qa-list-panel">
            <div className="qa-filters">
              <select
                className="input"
                aria-label="Filter by status"
                data-testid={TESTIDS.qaStatusFilter}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | 'pass' | 'fail')}
              >
                <option value="all">All Statuses ({results.length})</option>
                <option value="fail">Failed ({results.filter((r) => r.status === 'fail').length})</option>
                <option value="pass">Passed ({results.filter((r) => r.status === 'pass').length})</option>
              </select>
              <select
                className="input"
                aria-label="Filter by level"
                data-testid={TESTIDS.qaLevelFilter}
                value={levelFilter}
                onChange={(e) => setLevelFilter(e.target.value as 'all' | QaLevel)}
              >
                <option value="all">All Levels</option>
                <option value="Level 1">Level 1</option>
                <option value="Level 2">Level 2</option>
                <option value="Level 3">Level 3</option>
              </select>
              {categoryFilter !== 'all' && (
                <button type="button" className="btn btn-small" onClick={() => setCategoryFilter('all')}>
                  Clear Category: {categoryFilter} ×
                </button>
              )}
            </div>

            <div className="qa-check-list" data-testid={TESTIDS.qaCheckList}>
              {filteredResults.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  data-testid={`qa-check-${r.id}`}
                  className={`qa-check-row ${selectedCheck?.id === r.id ? 'selected' : ''} qa-check-${r.status}`}
                  onClick={() => setSelectedCheckId(r.id)}
                >
                  <div className="qa-check-row-top">
                    <span className={`pill pill-qa-status-${r.status}`}>{r.status.toUpperCase()}</span>
                    <span className="qa-check-level">{r.level}</span>
                    <span className="qa-check-cat">{r.category}</span>
                    <span className="muted qa-check-dur">{fmtDuration(r.durationMs)}</span>
                  </div>
                  <div className="qa-check-title">{r.name}</div>
                  <div className="muted qa-check-id">{r.id}</div>
                  {r.failureExplanation && (
                    <div className="qa-check-fail-snippet">{r.failureExplanation}</div>
                  )}
                </button>
              ))}
              {!loading && filteredResults.length === 0 && (
                <div className="muted participant-empty">
                  {report ? 'No checks match current filters.' : 'No QA run reports found yet. Click "Run All (L1–L3)" above.'}
                </div>
              )}
            </div>
          </div>

          <div className="panel qa-detail-panel" data-testid={TESTIDS.qaCheckDetail}>
            {selectedCheck ? (
              <div className="qa-detail-content">
                <div className="qa-detail-header">
                  <div>
                    <div className="qa-detail-badges">
                      <span className={`pill pill-qa-status-${selectedCheck.status}`}>
                        {selectedCheck.status.toUpperCase()}
                      </span>
                      <span className="pill">{selectedCheck.level}</span>
                      <span className="pill">{selectedCheck.category}</span>
                      <span className="muted">Duration: {fmtDuration(selectedCheck.durationMs)}</span>
                    </div>
                    <h3 className="qa-detail-title">{selectedCheck.name}</h3>
                    <div className="muted">
                      <code>{selectedCheck.id}</code> · Executed {fmtDate(selectedCheck.timestamp)}
                    </div>
                  </div>
                </div>

                {selectedCheck.failureExplanation && (
                  <div className="qa-failure-box" role="alert">
                    <strong>Failure Explanation:</strong> {selectedCheck.failureExplanation}
                  </div>
                )}

                <div className="qa-ea-grid">
                  <div className="qa-ea-card">
                    <h4>Expected Behavior</h4>
                    <p>{selectedCheck.expected}</p>
                  </div>
                  <div className="qa-ea-card">
                    <h4>Actual Observation</h4>
                    <p>{selectedCheck.actual}</p>
                  </div>
                </div>

                <div className="qa-section">
                  <h4>Reproduction Steps</h4>
                  <ol className="qa-repro-list">
                    {selectedCheck.reproductionSteps.map((step, i) => (
                      <li key={i}>{step}</li>
                    ))}
                  </ol>
                </div>

                {selectedCheck.screenshotUrl && (
                  <div className="qa-section">
                    <div className="qa-section-head">
                      <h4>Visual Evidence Screenshot</h4>
                      <a
                        href={`${config.apiUrl}${selectedCheck.screenshotUrl}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Open full size →
                      </a>
                    </div>
                    <div className="qa-screenshot-frame">
                      <img
                        data-testid={TESTIDS.qaScreenshotImg}
                        src={`${config.apiUrl}${selectedCheck.screenshotUrl}`}
                        alt={`Screenshot evidence for ${selectedCheck.id}`}
                      />
                    </div>
                  </div>
                )}

                {selectedCheck.evidence && (
                  <div className="qa-section">
                    <h4>Structured Evidence Payload</h4>
                    <pre className="qa-evidence-json">
                      {JSON.stringify(selectedCheck.evidence, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            ) : (
              <div className="muted participant-empty">Select a QA check from the list to inspect details and visual evidence.</div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
