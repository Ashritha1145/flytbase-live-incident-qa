import type { HeartbeatPayload } from '@cockpit/protocol';
import type { SocketStatus } from '../socket/socket-client';

export type FreshnessState = 'live' | 'delayed' | 'stale' | 'disconnected' | 'missing';

export interface FreshnessResult {
  state: FreshnessState;
  ageMs: number | null;
  label: string;
}

export const DELAYED_AFTER_MS = 2500;
export const STALE_AFTER_MS = 6000;

export function formatAge(ageMs: number | null): string {
  if (ageMs === null) return 'never';
  if (ageMs < 1000) return `${Math.round(ageMs)} ms ago`;
  const sec = ageMs / 1000;
  if (sec < 60) return `${sec.toFixed(1)} s ago`;
  return `${Math.round(sec / 60)} m ago`;
}

export function computeTelemetryFreshness(params: {
  now: number;
  socketStatus: SocketStatus;
  lastUpdateAt: number | undefined;
  heartbeat?: HeartbeatPayload;
}): FreshnessResult {
  const { now, socketStatus, lastUpdateAt, heartbeat } = params;

  if (lastUpdateAt === undefined) {
    if (socketStatus === 'disconnected' || socketStatus === 'reconnecting') {
      return { state: 'disconnected', ageMs: null, label: 'disconnected · no data' };
    }
    return { state: 'missing', ageMs: null, label: 'missing · awaiting telemetry' };
  }

  const ageMs = Math.max(0, now - lastUpdateAt);

  if (socketStatus === 'disconnected' || socketStatus === 'reconnecting' || heartbeat?.connected === false) {
    return { state: 'disconnected', ageMs, label: `disconnected · ${formatAge(ageMs)}` };
  }

  if (ageMs > STALE_AFTER_MS) {
    return { state: 'stale', ageMs, label: `stale · ${formatAge(ageMs)}` };
  }

  if (ageMs > DELAYED_AFTER_MS) {
    return { state: 'delayed', ageMs, label: `delayed · ${formatAge(ageMs)}` };
  }

  return { state: 'live', ageMs, label: `live · ${formatAge(ageMs)}` };
}
