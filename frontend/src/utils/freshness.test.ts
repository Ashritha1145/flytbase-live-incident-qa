import { describe, expect, it } from 'vitest';
import { extractAdaptableFields } from './adaptableTelemetry';
import { computeTelemetryFreshness } from './freshness';

describe('computeTelemetryFreshness', () => {
  it('returns missing when no telemetry has arrived yet on a connected socket', () => {
    const res = computeTelemetryFreshness({ now: 10_000, socketStatus: 'connected', lastUpdateAt: undefined });
    expect(res.state).toBe('missing');
  });

  it('transitions from live to delayed to stale as age increases', () => {
    expect(computeTelemetryFreshness({ now: 11_000, socketStatus: 'connected', lastUpdateAt: 10_000 }).state).toBe('live');
    expect(computeTelemetryFreshness({ now: 13_000, socketStatus: 'connected', lastUpdateAt: 10_000 }).state).toBe('delayed');
    expect(computeTelemetryFreshness({ now: 17_000, socketStatus: 'connected', lastUpdateAt: 10_000 }).state).toBe('stale');
  });

  it('reports disconnected when socket is down or heartbeat is false', () => {
    expect(computeTelemetryFreshness({ now: 10_500, socketStatus: 'reconnecting', lastUpdateAt: 10_000 }).state).toBe(
      'disconnected',
    );
    expect(
      computeTelemetryFreshness({
        now: 10_500,
        socketStatus: 'connected',
        lastUpdateAt: 10_000,
        heartbeat: { connected: false, system_time: 10_000, device_heartbeat_timestamp: 10_000 },
      }).state,
    ).toBe('disconnected');
  });
});

describe('extractAdaptableFields', () => {
  it('flattens arbitrary nested fields and skips video/alerts', () => {
    const fields = extractAdaptableFields({
      battery: { percent: 84, custom_health: 'nominal' },
      custom_payload: { thermal_c: 42.5, active_sensors: ['lidar', 'eo'] },
      video: { enabled: true, url: 'http://x' },
      alerts: { code: 'TEST' },
    });
    const keys = fields.map((f) => f.key);
    expect(keys).toContain('battery.percent');
    expect(keys).toContain('battery.custom_health');
    expect(keys).toContain('custom_payload.thermal_c');
    expect(keys).toContain('custom_payload.active_sensors');
    expect(keys.some((k) => k.startsWith('video') || k.startsWith('alerts'))).toBe(false);
    expect(fields.find((f) => f.key === 'custom_payload.active_sensors')?.value).toBe('lidar, eo');
  });
});
