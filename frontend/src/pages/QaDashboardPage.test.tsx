import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QaRunReport } from '@cockpit/protocol';
import { TESTIDS } from '../testids';
import { QaDashboardPage } from './QaDashboardPage';

const apiFetchMock = vi.fn();
vi.mock('../api/client', () => ({
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
}));

const sampleReport: QaRunReport = {
  runId: 'run-2026-12-02T17-10-13-698Z',
  startedAt: 1000,
  finishedAt: 11000,
  targetUrl: 'http://localhost:5173',
  apiUrl: 'http://localhost:4000',
  summary: { total: 2, passed: 1, failed: 1, health: 'degraded' },
  results: [
    {
      id: 'L1-app-load',
      name: 'App loads cleanly',
      level: 'Level 1',
      category: 'Visual UI',
      expected: 'App loads with 4 drones',
      actual: 'Loaded cleanly with 4 drones',
      status: 'pass',
      timestamp: 2000,
      durationMs: 1200,
      reproductionSteps: ['Navigate to /'],
    },
    {
      id: 'L2-map-telemetry-ground-truth',
      name: 'Drone coordinates match simulator',
      level: 'Level 2',
      category: 'Map and geospatial',
      expected: 'Displayed coordinates match simulator state',
      actual: 'Failed',
      status: 'fail',
      failureExplanation: 'drone-1 coords swapped: lat=73.69, lon=18.56',
      screenshotUrl: '/api/qa/screenshots/run-2026-12-02T17-10-13-698Z/L2-fail.png',
      evidence: { simLat: 18.56, uiLat: 73.69 },
      timestamp: 5000,
      durationMs: 2500,
      reproductionSteps: ['Select drone-1', 'Compare UI vs /api/control/state'],
    },
  ],
};

describe('QaDashboardPage', () => {
  beforeEach(() => {
    apiFetchMock.mockReset();
    apiFetchMock.mockImplementation(async (path: string) => {
      if (path === '/api/qa/status') {
        return {
          job: null,
          latest: sampleReport,
          history: [
            {
              runId: sampleReport.runId,
              startedAt: sampleReport.startedAt,
              finishedAt: sampleReport.finishedAt,
              summary: sampleReport.summary,
            },
          ],
        };
      }
      if (path === '/api/control/bugs') {
        return { catalog: [], active: [] };
      }
      if (path === '/api/qa/run') {
        return {
          job: {
            running: true,
            jobId: 'qa-1234',
            levels: ['1', '2', '3'],
            startedAt: 20000,
            finishedAt: null,
            exitCode: null,
            logTail: ['Running suite...'],
          },
        };
      }
      throw new Error(`Unexpected path: ${path}`);
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('renders health summary, level metrics, failing detail + screenshot, and triggers runs', async () => {
    render(
      <MemoryRouter initialEntries={['/qa']}>
        <QaDashboardPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByTestId(TESTIDS.qaHealthBadge).textContent).toContain('DEGRADED');
    });

    // Auto-selects the first failed check and renders explanation + screenshot + repro steps
    expect(screen.getByTestId(TESTIDS.qaCheckDetail).textContent).toContain('drone-1 coords swapped');
    expect(screen.getByTestId(TESTIDS.qaScreenshotImg).getAttribute('src')).toContain(
      '/api/qa/screenshots/run-2026-12-02T17-10-13-698Z/L2-fail.png',
    );

    // Filter to Passed checks shows only passing check
    fireEvent.change(screen.getByTestId(TESTIDS.qaStatusFilter), { target: { value: 'pass' } });
    expect(screen.getByTestId('qa-check-L1-app-load')).toBeTruthy();
    expect(screen.queryByTestId('qa-check-L2-map-telemetry-ground-truth')).toBeNull();

    // Triggering a run calls POST /api/qa/run with raw object body (apiFetch serializes JSON)
    fireEvent.click(screen.getByTestId(TESTIDS.qaRunAllBtn));
    await waitFor(() => {
      expect(apiFetchMock).toHaveBeenCalledWith(
        '/api/qa/run',
        expect.objectContaining({ method: 'POST', body: { levels: ['1', '2', '3'] } }),
      );
    });
  });
});
