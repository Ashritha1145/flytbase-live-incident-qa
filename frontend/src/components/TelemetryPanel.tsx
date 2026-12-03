import { useEffect, useState } from 'react';
import { useRuntimeBugs } from '../bugs/runtimeBugs';
import { socketClient, type SocketStatus } from '../socket/socket-client';
import { useTelemetryStore } from '../store/telemetry.store';
import { TESTIDS } from '../testids';
import { extractAdaptableFields } from '../utils/adaptableTelemetry';
import { computeTelemetryFreshness } from '../utils/freshness';
import { VideoTile } from './VideoTile';

const WIND_DIRS = ['N/A', 'calm', 'N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

function fmt(v: number | undefined, unit: string, digits = 1): string {
  return v === undefined || Number.isNaN(v) ? '—' : `${v.toFixed(digits)} ${unit}`;
}

function windLabel(dir: number | undefined): string {
  if (dir === undefined) return '';
  return WIND_DIRS[dir + 1] ?? '';
}

function fmtTimestamp(ts: number | undefined): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function TelemetryPanel() {
  const selected = useTelemetryStore((s) => s.selectedDeviceId);
  const devices = useTelemetryStore((s) => s.devices);
  const data = useTelemetryStore((s) => s.data);
  const receivedAt = useTelemetryStore((s) => s.receivedAt);
  const lastDeviceUpdateAt = useTelemetryStore((s) => s.lastDeviceUpdateAt);
  const bugStaleMasked = useRuntimeBugs((s) => s.active['telemetry-stale-masked'] === true);
  const [socketStatus, setSocketStatus] = useState<SocketStatus>(socketClient.status);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => socketClient.onStatus(setSocketStatus), []);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);

  const device = devices.find((d) => d.id === selected);
  const droneId = device?.type === 'drone' ? device.id : device?.droneId;
  const dockId = device?.type === 'dock' ? device.id : device?.dockId;
  const drone = droneId ? data[droneId] : undefined;
  const dock = dockId ? data[dockId]?.dock : undefined;
  const pos = drone?.global_position;
  const wind = dock?.weather?.wind;
  const status = drone?.flight_status?.flight_status ?? 'unavailable';

  const lastUpdateAt = droneId ? lastDeviceUpdateAt[droneId] : undefined;
  const rawFreshness = computeTelemetryFreshness({
    now,
    socketStatus,
    lastUpdateAt,
    heartbeat: drone?.heartbeat,
  });
  const freshness = bugStaleMasked ? { ...rawFreshness, state: 'live' as const, label: 'live · 0s' } : rawFreshness;

  const isStaleOrDown =
    !bugStaleMasked &&
    (freshness.state === 'stale' || freshness.state === 'disconnected' || freshness.state === 'missing');
  const connectionText =
    socketStatus !== 'connected'
      ? `socket ${socketStatus}`
      : drone?.heartbeat?.connected === true
        ? 'online'
        : drone?.heartbeat?.connected === false
          ? 'offline'
          : 'awaiting heartbeat';

  const lat = pos?.position?.latitude;
  const lon = pos?.position?.longitude;
  const coordsText =
    typeof lat === 'number' && typeof lon === 'number' && Number.isFinite(lat) && Number.isFinite(lon)
      ? `${lat.toFixed(5)}, ${lon.toFixed(5)}`
      : 'Unavailable';

  const batteryAvailable = typeof drone?.battery?.percent === 'number';
  const adaptableFields = extractAdaptableFields(
    drone as Record<string, unknown> | undefined,
    droneId ? receivedAt[droneId] : undefined,
  );

  const rows: Array<{ label: string; value: string; testid: string }> = [
    { label: 'Drone ID', value: droneId ?? '—', testid: TESTIDS.droneIdValue },
    { label: 'Coordinates', value: coordsText, testid: TESTIDS.droneLocationCoords },
    {
      label: 'Battery',
      value: batteryAvailable ? fmt(drone?.battery?.percent, '%', 0) : 'Unavailable',
      testid: TESTIDS.telemetryBattery,
    },
    { label: 'Altitude RLT', value: fmt(pos?.position?.height, 'm'), testid: TESTIDS.telemetryAltRlt },
    { label: 'Altitude AGL', value: fmt(pos?.position?.height, 'm'), testid: TESTIDS.telemetryAltAgl },
    { label: 'Altitude ASL', value: fmt(pos?.position?.elevation, 'm'), testid: TESTIDS.telemetryAltAsl },
    { label: 'H-Speed', value: fmt(pos?.speed?.horizontal, 'm/s'), testid: TESTIDS.telemetryHSpeed },
    { label: 'V-Speed', value: fmt(pos?.speed?.vertical, 'm/s'), testid: TESTIDS.telemetryVSpeed },
    { label: 'Heading', value: fmt(drone?.attitude?.yaw, '°', 0), testid: TESTIDS.telemetryHeading },
    {
      label: 'Wind',
      value: wind ? `${windLabel(wind.direction)} ${wind.speed.toFixed(1)} m/s` : '—',
      testid: TESTIDS.telemetryWind,
    },
    { label: 'Dist. from home', value: fmt(pos?.home_position?.distance, 'm', 0), testid: TESTIDS.telemetryHomeDistance },
  ];

  return (
    <section className={`panel drone-intel-panel ${isStaleOrDown ? 'telemetry-stale' : ''}`}>
      <h2 className="panel-title">
        <span>Drone Intelligence{device ? ` · ${device.name}` : ''}</span>
        <span data-testid={TESTIDS.statusFlight} className={`pill pill-${status}`}>
          {status}
        </span>
      </h2>

      <div className="intel-status-bar">
        <span
          className={`pill pill-fresh-${freshness.state}`}
          data-testid={TESTIDS.telemetryFreshness}
          data-freshness={freshness.state}
        >
          {freshness.label}
        </span>
        <span className="intel-meta" data-testid={TESTIDS.droneConnectionStatus}>
          Conn: {connectionText}
        </span>
        <span className="intel-meta" data-testid={TESTIDS.telemetryLastUpdate}>
          Updated: {fmtTimestamp(lastUpdateAt)}
        </span>
      </div>

      {isStaleOrDown && droneId && (
        <div className="telemetry-warning" data-testid={TESTIDS.telemetryWarning} role="status">
          {freshness.state === 'missing'
            ? `No live telemetry received yet for ${droneId}.`
            : `Telemetry is ${freshness.state} (${freshness.label}). Cached readings are not current.`}
        </div>
      )}

      <VideoTile embedded />

      <dl className="telemetry">
        {rows.map((r) => (
          <div key={r.testid} className="telemetry-row">
            <dt>{r.label}</dt>
            <dd data-testid={r.testid}>{r.value}</dd>
          </div>
        ))}
      </dl>

      {adaptableFields.length > 0 && (
        <details className="adaptable-telemetry" open>
          <summary>All Telemetry Fields ({adaptableFields.length})</summary>
          <dl className="adaptable-grid" data-testid={TESTIDS.telemetryAdaptableList}>
            {adaptableFields.map((f) => (
              <div key={f.key} className="adaptable-row" data-telemetry-key={f.key}>
                <dt title={f.key}>{f.label}</dt>
                <dd>{f.value}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </section>
  );
}
