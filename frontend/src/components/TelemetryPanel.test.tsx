import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TelemetryPanel } from './TelemetryPanel';
import { socketClient } from '../socket/socket-client';
import { useTelemetryStore } from '../store/telemetry.store';
import { TESTIDS } from '../testids';

describe('TelemetryPanel (Drone Intelligence)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    useTelemetryStore.getState().reset();
    socketClient.status = 'connected';
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('displays Drone ID, coordinates, missing battery gracefully, adaptable fields, and marks stale data', () => {
    const store = useTelemetryStore.getState();
    store.setDevices([{ id: 'drone-1', type: 'drone', name: 'Scout 1' }]);
    store.applyPayload(
      'drone-1',
      'global_position',
      {
        position: { latitude: 18.5613, longitude: 73.6944, height: 25, elevation: 585, gps_satellites: 16 },
        speed: { horizontal: 8, vertical: 0 },
        home_position: { latitude: 18.5613, longitude: 73.6944, distance: 42 },
        timestamp: 100_000,
      },
      100_000,
    );
    store.applyPayload('drone-1', 'custom_telemetry', { radiation_usv: 0.14 }, 100_000);

    render(<TelemetryPanel />);

    expect(screen.getByTestId(TESTIDS.droneIdValue)).toHaveTextContent('drone-1');
    expect(screen.getByTestId(TESTIDS.droneLocationCoords)).toHaveTextContent('18.56130, 73.69440');
    expect(screen.getByTestId(TESTIDS.telemetryBattery)).toHaveTextContent('Unavailable');
    expect(screen.getByTestId(TESTIDS.telemetryFreshness)).toHaveAttribute('data-freshness', 'live');
    expect(screen.getByTestId(TESTIDS.telemetryAdaptableList)).toHaveTextContent('0.14');
    expect(screen.queryByTestId(TESTIDS.telemetryWarning)).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(7_000);
    });

    expect(screen.getByTestId(TESTIDS.telemetryFreshness)).toHaveAttribute('data-freshness', 'stale');
    expect(screen.getByTestId(TESTIDS.telemetryWarning)).toBeInTheDocument();
  });

  it('updates video tile drone association immediately when switching drones', () => {
    const store = useTelemetryStore.getState();
    store.setDevices([
      { id: 'drone-1', type: 'drone', name: 'Drone 1' },
      { id: 'drone-2', type: 'drone', name: 'Drone 2' },
    ]);
    store.applyPayload('drone-1', 'video', { enabled: false, url: null }, 100_000);
    store.applyPayload('drone-2', 'video', { enabled: false, url: null }, 100_000);

    render(<TelemetryPanel />);
    expect(screen.getByTestId(TESTIDS.videoPlayer)).toHaveAttribute('data-drone-id', 'drone-1');

    act(() => {
      store.select('drone-2');
    });
    expect(screen.getByTestId(TESTIDS.videoPlayer)).toHaveAttribute('data-drone-id', 'drone-2');
  });
});
