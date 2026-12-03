import { create } from 'zustand';
import type {
  ChatMessage,
  IncidentDetail,
  IncidentEvent,
  IncidentSummary,
  OperationalMarkerKind,
  ParticipantLocation,
  ParticipantRole,
} from '@cockpit/protocol';
import { apiFetch } from '../api/client';
import { hasRuntimeBug } from '../bugs/runtimeBugs';

const STORAGE_CLIENT_ID = 'flytbase.clientId';
const STORAGE_OPERATOR_NAME = 'flytbase.operatorName';
const STORAGE_OPERATOR_ROLE = 'flytbase.operatorRole';
const STORAGE_ACTIVE_INCIDENT = 'flytbase.activeIncidentId';

export type MapInteractionMode = 'select' | 'place-marker' | 'set-location' | 'point';

function defaultLocationForClient(clientId: string): ParticipantLocation {
  let hash = 0;
  for (let i = 0; i < clientId.length; i++) hash = (hash * 31 + clientId.charCodeAt(i)) | 0;
  const latOffset = ((Math.abs(hash) % 9) - 4) * 0.0004;
  const lonOffset = ((Math.abs(hash >> 4) % 9) - 4) * 0.0004;
  return {
    latitude: Number((18.5613 + latOffset).toFixed(6)),
    longitude: Number((73.6944 + lonOffset).toFixed(6)),
    updatedAt: Date.now(),
  };
}

function generateClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `op-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `op-${Math.random().toString(36).slice(2, 10)}`;
}

function readSession(key: string): string | null {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeSession(key: string, value: string | null): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

function initClientId(): string {
  const existing = readSession(STORAGE_CLIENT_ID);
  if (existing) return existing;
  const created = generateClientId();
  writeSession(STORAGE_CLIENT_ID, created);
  return created;
}

function initRole(): ParticipantRole {
  const saved = readSession(STORAGE_OPERATOR_ROLE);
  if (saved === 'commander' || saved === 'operator' || saved === 'observer') return saved;
  return 'operator';
}

export interface IncidentLoadingState {
  list: boolean;
  create: boolean;
  joinId: string | null;
  start: boolean;
  leave: boolean;
  end: boolean;
  open: boolean;
  chat: boolean;
  annotation: boolean;
}

interface MutationResponse {
  incident: IncidentDetail;
  event?: IncidentEvent | null;
  events?: IncidentEvent[];
}

function mergeEvents(existing: IncidentEvent[], incoming: IncidentEvent[]): IncidentEvent[] {
  if (incoming.length === 0) return existing;
  const byId = new Map<string, IncidentEvent>();
  for (const e of existing) byId.set(e.id, e);
  for (const e of incoming) byId.set(e.id, e);
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

function mergeMessages(existing: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  for (const m of existing) byId.set(m.id, m);
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.timestamp - b.timestamp);
}

export interface IncidentState {
  clientId: string;
  operatorName: string;
  operatorRole: ParticipantRole;
  operatorLocation: ParticipantLocation | null;
  incidents: IncidentSummary[];
  activeIncident: IncidentDetail | null;
  events: IncidentEvent[];
  mapInteractionMode: MapInteractionMode;
  pendingMarkerKind: OperationalMarkerKind;
  pendingMarkerLabel: string;
  focusCoordinate: { latitude: number; longitude: number; seq: number } | null;
  loading: IncidentLoadingState;
  error: string | null;

  setOperatorName: (name: string) => void;
  setOperatorRole: (role: ParticipantRole) => void;
  setOperatorLocation: (loc: ParticipantLocation | null) => void;
  setMapInteractionMode: (mode: MapInteractionMode) => void;
  setPendingMarkerKind: (kind: OperationalMarkerKind) => void;
  setPendingMarkerLabel: (label: string) => void;
  panToCoordinate: (latitude: number, longitude: number) => void;
  clearError: () => void;

  fetchIncidents: () => Promise<void>;
  restoreActiveIncident: () => Promise<void>;
  syncActiveIncident: () => Promise<void>;
  createIncident: (input: {
    title: string;
    locationName?: string;
    description?: string;
    autoJoin?: boolean;
  }) => Promise<IncidentDetail | null>;
  openIncident: (id: string) => Promise<void>;
  joinIncident: (id: string) => Promise<boolean>;
  startIncident: (id: string) => Promise<boolean>;
  leaveIncident: (id: string) => Promise<boolean>;
  endIncident: (id: string) => Promise<boolean>;
  updateMyLocation: (latitude: number, longitude: number) => Promise<boolean>;
  addMarker: (input: { kind: OperationalMarkerKind; label: string; latitude: number; longitude: number }) => Promise<boolean>;
  removeMarker: (markerId: string) => Promise<boolean>;
  addAnnotation: (input: { text: string; deviceId?: string; latitude?: number; longitude?: number }) => Promise<boolean>;
  pointMap: (latitude: number, longitude: number, label?: string) => Promise<boolean>;
  sendChat: (input: { text: string; targetParticipantId?: string }) => Promise<boolean>;
  closeActiveView: () => void;

  applyIncidentsList: (incidents: IncidentSummary[]) => void;
  applyIncidentUpdate: (incident: IncidentDetail, event?: IncidentEvent | null) => void;
  appendEvent: (event: IncidentEvent) => void;
  appendChatMessage: (message: ChatMessage) => void;
  reset: () => void;
}

const initialLoading: IncidentLoadingState = {
  list: false,
  create: false,
  joinId: null,
  start: false,
  leave: false,
  end: false,
  open: false,
  chat: false,
  annotation: false,
};

const initialClientId = initClientId();

export const useIncidentStore = create<IncidentState>((set, get) => ({
  clientId: initialClientId,
  operatorName: readSession(STORAGE_OPERATOR_NAME) ?? '',
  operatorRole: initRole(),
  operatorLocation: defaultLocationForClient(initialClientId),
  incidents: [],
  activeIncident: null,
  events: [],
  mapInteractionMode: 'select',
  pendingMarkerKind: 'hazard',
  pendingMarkerLabel: '',
  focusCoordinate: null,
  loading: { ...initialLoading },
  error: null,

  setOperatorName(name) {
    writeSession(STORAGE_OPERATOR_NAME, name);
    set({ operatorName: name, error: null });
  },

  setOperatorRole(role) {
    writeSession(STORAGE_OPERATOR_ROLE, role);
    set({ operatorRole: role });
  },

  setOperatorLocation(loc) {
    set({ operatorLocation: loc });
  },

  setMapInteractionMode(mode) {
    set({ mapInteractionMode: mode });
  },

  setPendingMarkerKind(kind) {
    set({ pendingMarkerKind: kind });
  },

  setPendingMarkerLabel(label) {
    set({ pendingMarkerLabel: label });
  },

  panToCoordinate(latitude, longitude) {
    set((s) => ({ focusCoordinate: { latitude, longitude, seq: (s.focusCoordinate?.seq ?? 0) + 1 } }));
  },

  clearError() {
    set({ error: null });
  },

  async fetchIncidents() {
    set((s) => ({ loading: { ...s.loading, list: true } }));
    try {
      const res = await apiFetch<{ incidents: IncidentSummary[] }>('/api/incidents');
      set({ incidents: res.incidents });
    } catch (err) {
      set({ error: (err as Error).message });
    } finally {
      set((s) => ({ loading: { ...s.loading, list: false } }));
    }
  },

  async restoreActiveIncident() {
    const savedId = readSession(STORAGE_ACTIVE_INCIDENT);
    if (!savedId) return;
    await get().openIncident(savedId);
  },

  async syncActiveIncident() {
    const { activeIncident, events, clientId } = get();
    if (!activeIncident) return;
    try {
      const hasContiguousPrefix = events.length > 0 && events[0].seq === 1;
      const afterSeq = hasContiguousPrefix ? events[events.length - 1].seq : 0;
      const [detailRes, eventsRes] = await Promise.all([
        apiFetch<MutationResponse>(
          `/api/incidents/${encodeURIComponent(activeIncident.id)}?clientId=${encodeURIComponent(clientId)}`,
        ),
        apiFetch<{ events: IncidentEvent[] }>(
          `/api/incidents/${encodeURIComponent(activeIncident.id)}/events?afterSeq=${afterSeq}&clientId=${encodeURIComponent(clientId)}`,
        ),
      ]);
      set((s) => ({
        activeIncident: detailRes?.incident
          ? { ...detailRes.incident, messages: mergeMessages(s.activeIncident?.messages ?? [], detailRes.incident.messages ?? []) }
          : s.activeIncident,
        events: mergeEvents(s.events, eventsRes?.events ?? detailRes?.events ?? []),
      }));
    } catch {
      // Ignore transient sync error during reconnect
    }
  },

  async createIncident(input) {
    const { loading, clientId, operatorName, operatorRole, operatorLocation } = get();
    if (loading.create) return null;

    const title = input.title.trim();
    const name = operatorName.trim();
    if (!title) {
      set({ error: 'Incident title is required' });
      return null;
    }
    if (!name) {
      set({ error: 'Enter your operator name before creating an incident' });
      return null;
    }

    set((s) => ({ loading: { ...s.loading, create: true }, error: null }));
    try {
      const res = await apiFetch<MutationResponse>('/api/incidents', {
        method: 'POST',
        body: {
          title,
          locationName: input.locationName?.trim() || undefined,
          description: input.description?.trim() || undefined,
          clientId,
          name,
          role: operatorRole,
          location: operatorLocation ?? undefined,
          autoJoin: input.autoJoin ?? true,
        },
      });
      writeSession(STORAGE_ACTIVE_INCIDENT, res.incident.id);
      set({ activeIncident: res.incident, events: res.events ?? (res.event ? [res.event] : []) });
      void get().syncActiveIncident();
      void get().fetchIncidents();
      return res.incident;
    } catch (err) {
      set({ error: (err as Error).message });
      return null;
    } finally {
      set((s) => ({ loading: { ...s.loading, create: false } }));
    }
  },

  async openIncident(id) {
    const { clientId } = get();
    set((s) => ({ loading: { ...s.loading, open: true }, error: null }));
    try {
      const res = await apiFetch<MutationResponse>(
        `/api/incidents/${encodeURIComponent(id)}?clientId=${encodeURIComponent(clientId)}`,
      );
      writeSession(STORAGE_ACTIVE_INCIDENT, res.incident.id);
      set({ activeIncident: res.incident, events: res.events ?? [] });
    } catch (err) {
      writeSession(STORAGE_ACTIVE_INCIDENT, null);
      set({ error: (err as Error).message });
    } finally {
      set((s) => ({ loading: { ...s.loading, open: false } }));
    }
  },

  async joinIncident(id) {
    const { loading, clientId, operatorName, operatorRole, operatorLocation } = get();
    if (loading.joinId !== null && !hasRuntimeBug('duplicate-join-allowed')) return false;

    const name = operatorName.trim();
    if (!name) {
      set({ error: 'Enter your operator name before joining an incident' });
      return false;
    }

    set((s) => ({ loading: { ...s.loading, joinId: id }, error: null }));
    try {
      const res = await apiFetch<MutationResponse>(`/api/incidents/${encodeURIComponent(id)}/join`, {
        method: 'POST',
        body: {
          clientId,
          name,
          role: operatorRole,
          location: operatorLocation ?? undefined,
        },
      });
      writeSession(STORAGE_ACTIVE_INCIDENT, res.incident.id);
      set({ activeIncident: res.incident });
      void get().syncActiveIncident();
      void get().fetchIncidents();
      return true;
    } catch (err) {
      set({ error: (err as Error).message });
      return false;
    } finally {
      set((s) => ({ loading: { ...s.loading, joinId: null } }));
    }
  },

  async startIncident(id) {
    const { loading, clientId, operatorName } = get();
    if (loading.start) return false;
    set((s) => ({ loading: { ...s.loading, start: true }, error: null }));
    try {
      const res = await apiFetch<MutationResponse>(`/api/incidents/${encodeURIComponent(id)}/start`, {
        method: 'POST',
        body: { clientId, name: operatorName.trim() || undefined },
      });
      set({ activeIncident: res.incident });
      void get().fetchIncidents();
      return true;
    } catch (err) {
      set({ error: (err as Error).message });
      return false;
    } finally {
      set((s) => ({ loading: { ...s.loading, start: false } }));
    }
  },

  async leaveIncident(id) {
    const { loading, clientId } = get();
    if (loading.leave) return false;
    set((s) => ({ loading: { ...s.loading, leave: true }, error: null }));
    try {
      const res = await apiFetch<MutationResponse>(`/api/incidents/${encodeURIComponent(id)}/leave`, {
        method: 'POST',
        body: { clientId },
      });
      set({ activeIncident: res.incident });
      void get().fetchIncidents();
      return true;
    } catch (err) {
      set({ error: (err as Error).message });
      return false;
    } finally {
      set((s) => ({ loading: { ...s.loading, leave: false } }));
    }
  },

  async endIncident(id) {
    const { loading, clientId, operatorName } = get();
    if (loading.end) return false;
    set((s) => ({ loading: { ...s.loading, end: true }, error: null }));
    try {
      const res = await apiFetch<MutationResponse>(`/api/incidents/${encodeURIComponent(id)}/end`, {
        method: 'POST',
        body: { clientId, name: operatorName.trim() || undefined },
      });
      set({ activeIncident: res.incident });
      void get().fetchIncidents();
      return true;
    } catch (err) {
      set({ error: (err as Error).message });
      return false;
    } finally {
      set((s) => ({ loading: { ...s.loading, end: false } }));
    }
  },

  closeActiveView() {
    writeSession(STORAGE_ACTIVE_INCIDENT, null);
    set({ activeIncident: null, events: [], mapInteractionMode: 'select', error: null });
  },

  async updateMyLocation(latitude, longitude) {
    const { activeIncident, clientId } = get();
    const loc: ParticipantLocation = {
      latitude: Number(latitude.toFixed(6)),
      longitude: Number(longitude.toFixed(6)),
      updatedAt: Date.now(),
    };
    set({ operatorLocation: loc });
    if (!activeIncident || activeIncident.status === 'ended') return true;
    const isJoined = activeIncident.participants.some((p) => p.clientId === clientId && p.leftAt === null);
    if (!isJoined) return true;
    try {
      const res = await apiFetch<MutationResponse>(`/api/incidents/${encodeURIComponent(activeIncident.id)}/location`, {
        method: 'POST',
        body: { clientId, latitude: loc.latitude, longitude: loc.longitude },
      });
      set({ activeIncident: res.incident, mapInteractionMode: 'select' });
      return true;
    } catch (err) {
      set({ error: (err as Error).message });
      return false;
    }
  },

  async addMarker(input) {
    const { activeIncident, clientId } = get();
    if (!activeIncident) return false;
    const label = input.label.trim() || `${input.kind.toUpperCase()} point`;
    const requestId = `mrk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    try {
      const res = await apiFetch<MutationResponse>(`/api/incidents/${encodeURIComponent(activeIncident.id)}/markers`, {
        method: 'POST',
        body: {
          clientId,
          kind: input.kind,
          label,
          latitude: Number(input.latitude.toFixed(6)),
          longitude: Number(input.longitude.toFixed(6)),
          requestId,
        },
      });
      set({ activeIncident: res.incident, mapInteractionMode: 'select', pendingMarkerLabel: '' });
      return true;
    } catch (err) {
      set({ error: (err as Error).message });
      return false;
    }
  },

  async removeMarker(markerId) {
    const { activeIncident, clientId } = get();
    if (!activeIncident) return false;
    try {
      const res = await apiFetch<MutationResponse>(
        `/api/incidents/${encodeURIComponent(activeIncident.id)}/markers/${encodeURIComponent(markerId)}`,
        {
          method: 'DELETE',
          body: { clientId },
        },
      );
      get().applyIncidentUpdate(res.incident, res.event);
      return true;
    } catch (err) {
      set({ error: (err as Error).message });
      return false;
    }
  },

  async addAnnotation(input) {
    const { activeIncident, clientId, loading } = get();
    if (!activeIncident || loading.annotation) return false;
    const text = input.text.trim();
    if (!text) {
      set({ error: 'Annotation text is required' });
      return false;
    }
    set((s) => ({ loading: { ...s.loading, annotation: true }, error: null }));
    const requestId = `ann-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    try {
      const res = await apiFetch<MutationResponse>(`/api/incidents/${encodeURIComponent(activeIncident.id)}/annotations`, {
        method: 'POST',
        body: {
          clientId,
          text,
          deviceId: input.deviceId,
          latitude: input.latitude,
          longitude: input.longitude,
          requestId,
        },
      });
      get().applyIncidentUpdate(res.incident, res.event);
      return true;
    } catch (err) {
      set({ error: (err as Error).message });
      return false;
    } finally {
      set((s) => ({ loading: { ...s.loading, annotation: false } }));
    }
  },

  async pointMap(latitude, longitude, label) {
    const { activeIncident, clientId } = get();
    if (!activeIncident) return false;
    const requestId = `ptr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    try {
      const res = await apiFetch<MutationResponse>(`/api/incidents/${encodeURIComponent(activeIncident.id)}/point`, {
        method: 'POST',
        body: {
          clientId,
          latitude: Number(latitude.toFixed(6)),
          longitude: Number(longitude.toFixed(6)),
          label,
          requestId,
        },
      });
      get().applyIncidentUpdate(res.incident, res.event);
      set({ mapInteractionMode: 'select' });
      return true;
    } catch (err) {
      set({ error: (err as Error).message });
      return false;
    }
  },

  async sendChat(input) {
    const { activeIncident, clientId, loading } = get();
    if (!activeIncident || loading.chat) return false;
    const text = input.text.trim();
    if (!text) return false;
    set((s) => ({ loading: { ...s.loading, chat: true }, error: null }));
    const requestId = `chat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    try {
      const res = await apiFetch<MutationResponse & { message?: ChatMessage }>(
        `/api/incidents/${encodeURIComponent(activeIncident.id)}/chat`,
        {
          method: 'POST',
          body: {
            clientId,
            text,
            targetParticipantId: input.targetParticipantId || undefined,
            requestId,
          },
        },
      );
      if (res.message) get().appendChatMessage(res.message);
      if (res.event) get().appendEvent(res.event);
      return true;
    } catch (err) {
      set({ error: (err as Error).message });
      return false;
    } finally {
      set((s) => ({ loading: { ...s.loading, chat: false } }));
    }
  },

  applyIncidentsList(incidents) {
    set({ incidents });
  },

  applyIncidentUpdate(incident, event) {
    set((s) => {
      if (s.activeIncident?.id !== incident.id) return s;
      const preservedTargeted = (s.activeIncident.messages ?? []).filter((m) => !!m.targetParticipantId);
      const mergedMessages = mergeMessages(preservedTargeted, incident.messages ?? []);
      return {
        activeIncident: { ...incident, messages: mergedMessages },
        events: event ? mergeEvents(s.events, [event]) : s.events,
      };
    });
  },

  appendEvent(event) {
    set((s) => {
      if (s.activeIncident?.id !== event.incidentId) return s;
      return { events: mergeEvents(s.events, [event]) };
    });
  },

  appendChatMessage(message) {
    set((s) => {
      if (s.activeIncident?.id !== message.incidentId) return s;
      const merged = mergeMessages(s.activeIncident.messages ?? [], [message]);
      return { activeIncident: { ...s.activeIncident, messages: merged } };
    });
  },

  reset() {
    writeSession(STORAGE_ACTIVE_INCIDENT, null);
    set({
      incidents: [],
      activeIncident: null,
      events: [],
      loading: { ...initialLoading },
      error: null,
    });
  },
}));
