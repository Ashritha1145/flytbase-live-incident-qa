import { create } from 'zustand';
import type {
  AlertPayload,
  AttitudePayload,
  BatteryPayload,
  DeviceInfo,
  DockPayload,
  FlightStatusPayload,
  GlobalPositionPayload,
  HeartbeatPayload,
  TelemetryAttribute,
  VideoPayload,
} from '@cockpit/protocol';

export interface DeviceData {
  heartbeat?: HeartbeatPayload;
  global_position?: GlobalPositionPayload;
  attitude?: AttitudePayload;
  battery?: BatteryPayload;
  flight_status?: FlightStatusPayload;
  video?: VideoPayload;
  dock?: DockPayload;
  [extraAttribute: string]: unknown;
}

export interface RigAlert extends AlertPayload {
  id: string;
  deviceId: string;
}

export type TrackPoint = [lon: number, lat: number, asl: number];

const MAX_ALERTS = 20;
const MAX_TRACK = 2000;

let alertSeq = 0;

function extractSourceTimestamp(payload: unknown): number | null {
  if (!payload || typeof payload !== 'object') return null;
  const obj = payload as Record<string, unknown>;
  if (typeof obj.timestamp === 'number' && Number.isFinite(obj.timestamp)) return obj.timestamp;
  if (typeof obj.device_heartbeat_timestamp === 'number' && Number.isFinite(obj.device_heartbeat_timestamp)) {
    return obj.device_heartbeat_timestamp;
  }
  return null;
}

export interface TelemetryState {
  devices: DeviceInfo[];
  selectedDeviceId: string | null;
  data: Record<string, DeviceData>;
  receivedAt: Record<string, Record<string, number>>;
  lastDeviceUpdateAt: Record<string, number>;
  lastSourceTimestamp: Record<string, Record<string, number>>;
  track: Record<string, TrackPoint[]>;
  alerts: RigAlert[];
  /** Bumped by panTo(); the map flies to the device when it sees a new seq. */
  panRequest: { deviceId: string; seq: number } | null;
  setDevices: (devices: DeviceInfo[]) => void;
  select: (deviceId: string) => void;
  panTo: (deviceId: string) => void;
  applyPayload: (deviceId: string, attribute: TelemetryAttribute | string, payload: unknown, now?: number) => void;
  pushAlert: (deviceId: string, alert: AlertPayload) => void;
  dismissAlert: (id: string) => void;
  reset: () => void;
}

export const useTelemetryStore = create<TelemetryState>((set, get) => ({
  devices: [],
  selectedDeviceId: null,
  panRequest: null,
  data: {},
  receivedAt: {},
  lastDeviceUpdateAt: {},
  lastSourceTimestamp: {},
  track: {},
  alerts: [],

  setDevices(devices) {
    const { selectedDeviceId: current, data, receivedAt, lastDeviceUpdateAt, lastSourceTimestamp, track } = get();
    const ids = new Set(devices.map((d) => d.id));
    const stillThere = current !== null && ids.has(current);
    const firstDrone = devices.find((d) => d.type === 'drone')?.id ?? devices[0]?.id ?? null;
    const prune = <T,>(rec: Record<string, T>): Record<string, T> =>
      Object.fromEntries(Object.entries(rec).filter(([id]) => ids.has(id)));
    set({
      devices,
      selectedDeviceId: stillThere ? current : firstDrone,
      data: prune(data),
      receivedAt: prune(receivedAt),
      lastDeviceUpdateAt: prune(lastDeviceUpdateAt),
      lastSourceTimestamp: prune(lastSourceTimestamp),
      track: prune(track),
    });
  },

  select(deviceId) {
    set({ selectedDeviceId: deviceId });
  },

  panTo(deviceId) {
    set({ panRequest: { deviceId, seq: (get().panRequest?.seq ?? 0) + 1 } });
  },

  applyPayload(deviceId, attribute, payload, now = Date.now()) {
    if (attribute === 'alerts') {
      get().pushAlert(deviceId, payload as AlertPayload);
      return;
    }

    const incomingTs = extractSourceTimestamp(payload);
    const prevTs = get().lastSourceTimestamp[deviceId]?.[attribute];
    if (incomingTs !== null && prevTs !== undefined && incomingTs < prevTs) {
      // Ignore strictly out-of-order older telemetry packets
      return;
    }

    set((s) => {
      const next: DeviceData = { ...(s.data[deviceId] ?? {}), [attribute]: payload };
      const nextReceived = { ...(s.receivedAt[deviceId] ?? {}), [attribute]: now };
      const nextSrcTs =
        incomingTs !== null
          ? { ...(s.lastSourceTimestamp[deviceId] ?? {}), [attribute]: incomingTs }
          : s.lastSourceTimestamp[deviceId];

      const patch: Partial<TelemetryState> = {
        data: { ...s.data, [deviceId]: next },
        receivedAt: { ...s.receivedAt, [deviceId]: nextReceived },
        lastDeviceUpdateAt: { ...s.lastDeviceUpdateAt, [deviceId]: now },
        lastSourceTimestamp: nextSrcTs
          ? { ...s.lastSourceTimestamp, [deviceId]: nextSrcTs }
          : s.lastSourceTimestamp,
      };
      if (attribute === 'global_position') {
        const p = (payload as GlobalPositionPayload)?.position;
        if (p && typeof p.longitude === 'number' && typeof p.latitude === 'number') {
          const prev = s.track[deviceId] ?? [];
          const appended = [...prev, [p.longitude, p.latitude, p.elevation ?? p.height ?? 0] as TrackPoint];
          patch.track = { ...s.track, [deviceId]: appended.length > MAX_TRACK ? appended.slice(-MAX_TRACK) : appended };
        }
      }
      return patch;
    });
  },

  pushAlert(deviceId, alert) {
    set((s) => {
      const entry: RigAlert = { ...alert, deviceId, id: `a-${++alertSeq}` };
      const alerts = [...s.alerts, entry];
      return { alerts: alerts.length > MAX_ALERTS ? alerts.slice(-MAX_ALERTS) : alerts };
    });
  },

  dismissAlert(id) {
    set((s) => ({ alerts: s.alerts.filter((a) => a.id !== id) }));
  },

  reset() {
    set({
      devices: [],
      selectedDeviceId: null,
      data: {},
      receivedAt: {},
      lastDeviceUpdateAt: {},
      lastSourceTimestamp: {},
      track: {},
      alerts: [],
      panRequest: null,
    });
  },
}));
