import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { BugChecker } from '../control/bugs.js';
import type {
  AddAnnotationRequest,
  AddMarkerRequest,
  ChatMessage,
  CreateIncidentRequest,
  IncidentActorRequest,
  IncidentDetail,
  IncidentEvent,
  IncidentEventType,
  IncidentParticipant,
  IncidentSummary,
  JoinIncidentRequest,
  LeaveIncidentRequest,
  MapPointer,
  OperationalMarker,
  OperationalMarkerKind,
  PointMapRequest,
  RemoveMarkerRequest,
  SendChatRequest,
  SharedAnnotation,
  UpdateParticipantLocationRequest,
} from '@cockpit/protocol';

const POINTER_TTL_MS = 20_000;

export class IncidentError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'IncidentError';
  }
}

interface StoredMarker extends OperationalMarker {
  requestId?: string;
}

interface StoredAnnotation extends SharedAnnotation {
  requestId?: string;
}

interface StoredPointer extends MapPointer {
  requestId?: string;
}

interface StoredMessage extends ChatMessage {
  requestId?: string;
}

interface StoredIncident extends Omit<IncidentDetail, 'markers' | 'annotations' | 'pointers' | 'messages'> {
  markers: StoredMarker[];
  annotations: StoredAnnotation[];
  pointers: StoredPointer[];
  messages: StoredMessage[];
  events: IncidentEvent[];
}

interface PersistedData {
  incidents: StoredIncident[];
}

export interface IncidentStoreOptions {
  storeFile?: string;
  now?: () => number;
  isBugActive?: BugChecker;
}

export interface MutationResult {
  incident: IncidentDetail;
  event: IncidentEvent | null;
  events?: IncidentEvent[];
  participant?: IncidentParticipant;
  marker?: OperationalMarker;
  annotation?: SharedAnnotation;
  pointer?: MapPointer;
  message?: ChatMessage;
  alreadyJoined?: boolean;
}

function cleanMarker(m: StoredMarker): OperationalMarker {
  const { requestId: _reqId, ...marker } = m;
  return { ...marker };
}

function cleanAnnotation(a: StoredAnnotation): SharedAnnotation {
  const { requestId: _reqId, ...ann } = a;
  return { ...ann };
}

function cleanPointer(p: StoredPointer): MapPointer {
  const { requestId: _reqId, ...ptr } = p;
  return { ...ptr };
}

function cleanMessage(m: StoredMessage): ChatMessage {
  const { requestId: _reqId, ...msg } = m;
  return { ...msg };
}

function canViewMessage(m: Pick<ChatMessage, 'targetParticipantId' | 'senderClientId' | 'targetClientId'>, viewerClientId?: string): boolean {
  if (!m.targetParticipantId) return true;
  if (!viewerClientId) return false;
  return m.senderClientId === viewerClientId || m.targetClientId === viewerClientId;
}

function canViewEvent(e: IncidentEvent, viewerClientId?: string): boolean {
  if (e.type !== 'chat_message') return true;
  const targetParticipantId = e.payload?.targetParticipantId;
  if (!targetParticipantId) return true;
  if (!viewerClientId) return false;
  return e.payload?.senderClientId === viewerClientId || e.payload?.targetClientId === viewerClientId;
}

function cleanDetail(inc: StoredIncident, nowMs = Date.now(), viewerClientId?: string, leakDm = false): IncidentDetail {
  const { events: _events, ...detail } = inc;
  return {
    ...detail,
    participants: detail.participants.map((p) => ({ ...p, location: p.location ? { ...p.location } : undefined })),
    markers: (detail.markers ?? []).map(cleanMarker),
    annotations: (detail.annotations ?? []).map(cleanAnnotation),
    pointers: (detail.pointers ?? []).filter((p) => p.expiresAt > nowMs).map(cleanPointer),
    messages: (detail.messages ?? []).filter((m) => leakDm || canViewMessage(m, viewerClientId)).map(cleanMessage),
  };
}

function toSummary(inc: StoredIncident): IncidentSummary {
  const activeParticipantCount = inc.participants.filter((p) => p.leftAt === null).length;
  return {
    id: inc.id,
    title: inc.title,
    description: inc.description,
    locationName: inc.locationName,
    status: inc.status,
    createdAt: inc.createdAt,
    startedAt: inc.startedAt,
    endedAt: inc.endedAt,
    createdByName: inc.createdByName,
    activeParticipantCount,
    totalParticipantCount: inc.participants.length,
    eventCount: inc.events.length,
  };
}

const STATUS_RANK: Record<IncidentDetail['status'], number> = {
  active: 0,
  draft: 1,
  ended: 2,
};

export class IncidentStore {
  private incidents = new Map<string, StoredIncident>();
  private readonly storeFile?: string;
  private readonly now: () => number;
  private readonly isBugActive?: BugChecker;

  constructor(opts: IncidentStoreOptions = {}) {
    this.storeFile = opts.storeFile;
    this.now = opts.now ?? (() => Date.now());
    this.isBugActive = opts.isBugActive;
    this.load();
  }

  private load(): void {
    if (!this.storeFile || !existsSync(this.storeFile)) return;
    try {
      const raw = readFileSync(this.storeFile, 'utf8');
      const parsed = JSON.parse(raw) as PersistedData;
      if (Array.isArray(parsed.incidents)) {
        for (const inc of parsed.incidents) {
          this.incidents.set(inc.id, {
            ...inc,
            markers: inc.markers ?? [],
            annotations: inc.annotations ?? [],
            pointers: inc.pointers ?? [],
            messages: inc.messages ?? [],
            events: inc.events ?? [],
          });
        }
      }
    } catch (err) {
      console.warn(`[incidents] failed to load ${this.storeFile}:`, (err as Error).message);
    }
  }

  private save(): void {
    if (!this.storeFile) return;
    try {
      mkdirSync(dirname(this.storeFile), { recursive: true });
      const data: PersistedData = { incidents: [...this.incidents.values()] };
      writeFileSync(this.storeFile, JSON.stringify(data, null, 2), 'utf8');
    } catch (err) {
      console.warn(`[incidents] failed to save ${this.storeFile}:`, (err as Error).message);
    }
  }

  private requireIncident(id: string): StoredIncident {
    const inc = this.incidents.get(id);
    if (!inc) throw new IncidentError(404, `Incident not found: ${id}`);
    return inc;
  }

  private appendEvent(
    inc: StoredIncident,
    type: IncidentEventType,
    actorId: string,
    actorName: string,
    payload?: Record<string, unknown>,
  ): IncidentEvent {
    inc.seq += 1;
    const event: IncidentEvent = {
      id: `evt-${randomUUID().slice(0, 8)}`,
      seq: inc.seq,
      incidentId: inc.id,
      type,
      actorId,
      actorName,
      timestamp: this.now(),
      payload,
    };
    inc.events.push(event);
    return event;
  }

  listSummaries(): IncidentSummary[] {
    return [...this.incidents.values()]
      .sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || b.createdAt - a.createdAt)
      .map(toSummary);
  }

  getIncident(id: string, viewerClientId?: string): { incident: IncidentDetail; events: IncidentEvent[] } {
    const inc = this.requireIncident(id);
    const leakDm = this.isBugActive?.('dm-broadcast-leak') ?? false;
    return {
      incident: cleanDetail(inc, this.now(), viewerClientId, leakDm),
      events: inc.events.filter((e) => leakDm || canViewEvent(e, viewerClientId)).map((e) => ({ ...e })),
    };
  }

  getEvents(id: string, afterSeq = 0, viewerClientId?: string): IncidentEvent[] {
    const inc = this.requireIncident(id);
    const leakDm = this.isBugActive?.('dm-broadcast-leak') ?? false;
    return inc.events
      .filter((e) => e.seq > afterSeq && (leakDm || canViewEvent(e, viewerClientId)))
      .map((e) => ({ ...e }));
  }

  createIncident(req: CreateIncidentRequest): MutationResult {
    const title = req.title?.trim();
    const clientId = req.clientId?.trim();
    const name = req.name?.trim();
    if (!title) throw new IncidentError(400, 'Incident title is required');
    if (!clientId || !name) throw new IncidentError(400, 'Operator clientId and name are required');

    const id = `inc-${randomUUID().slice(0, 8)}`;
    const now = this.now();
    const inc: StoredIncident = {
      id,
      title,
      description: req.description?.trim() || undefined,
      locationName: req.locationName?.trim() || undefined,
      status: 'draft',
      createdAt: now,
      startedAt: null,
      endedAt: null,
      createdByClientId: clientId,
      createdByName: name,
      participants: [],
      markers: [],
      annotations: [],
      pointers: [],
      messages: [],
      seq: 0,
      events: [],
    };
    this.incidents.set(id, inc);
    let lastEvent = this.appendEvent(inc, 'incident_created', clientId, name, { title });

    let participant: IncidentParticipant | undefined;
    if (req.autoJoin !== false) {
      participant = {
        participantId: `p-${randomUUID().slice(0, 8)}`,
        clientId,
        name,
        role: req.role ?? 'commander',
        connected: true,
        location: req.location,
        joinedAt: now,
        leftAt: null,
      };
      inc.participants.push(participant);
      lastEvent = this.appendEvent(inc, 'participant_joined', participant.participantId, name, {
        role: participant.role,
      });
    }

    this.save();
    return {
      incident: cleanDetail(inc, now, clientId),
      event: lastEvent,
      events: inc.events.map((e) => ({ ...e })),
      participant,
    };
  }

  startIncident(id: string, actor: IncidentActorRequest): MutationResult {
    const inc = this.requireIncident(id);
    if (inc.status === 'ended') throw new IncidentError(409, 'Cannot start an ended incident');
    if (inc.status === 'active') throw new IncidentError(409, 'Incident is already active');

    const actorId = actor.clientId?.trim() || 'system';
    const existingParticipant = inc.participants.find((p) => p.clientId === actorId && p.leftAt === null);
    const actorName = actor.name?.trim() || existingParticipant?.name || 'Operator';

    inc.status = 'active';
    inc.startedAt = this.now();
    const event = this.appendEvent(inc, 'incident_started', existingParticipant?.participantId ?? actorId, actorName);
    this.save();
    return { incident: cleanDetail(inc), event };
  }

  joinIncident(id: string, req: JoinIncidentRequest): MutationResult {
    const inc = this.requireIncident(id);
    if (inc.status === 'ended') throw new IncidentError(409, 'Cannot join an ended incident');

    const clientId = req.clientId?.trim();
    const name = req.name?.trim();
    if (!clientId || !name) throw new IncidentError(400, 'Operator clientId and name are required');

    const existing = inc.participants.find((p) => p.clientId === clientId && p.leftAt === null);
    if (existing && !this.isBugActive?.('duplicate-join-allowed')) {
      existing.connected = true;
      existing.name = name;
      if (req.role) existing.role = req.role;
      if (req.location) existing.location = req.location;
      this.save();
      return {
        incident: cleanDetail(inc),
        event: null,
        participant: { ...existing },
        alreadyJoined: true,
      };
    }

    const participant: IncidentParticipant = {
      participantId: `p-${randomUUID().slice(0, 8)}`,
      clientId,
      name,
      role: req.role ?? 'operator',
      connected: true,
      location: req.location,
      joinedAt: this.now(),
      leftAt: null,
    };
    inc.participants.push(participant);
    const event = this.appendEvent(inc, 'participant_joined', participant.participantId, name, {
      role: participant.role,
    });
    this.save();
    return {
      incident: cleanDetail(inc),
      event,
      participant: { ...participant },
      alreadyJoined: false,
    };
  }

  leaveIncident(id: string, req: LeaveIncidentRequest): MutationResult {
    const inc = this.requireIncident(id);
    const clientId = req.clientId?.trim();
    if (!clientId) throw new IncidentError(400, 'Operator clientId is required');

    const active = inc.participants.find((p) => p.clientId === clientId && p.leftAt === null);
    if (!active) throw new IncidentError(409, 'Participant is not currently active in this incident');

    active.leftAt = this.now();
    active.connected = false;
    const event = this.appendEvent(inc, 'participant_left', active.participantId, active.name);
    this.save();
    return { incident: cleanDetail(inc), event, participant: { ...active } };
  }

  endIncident(id: string, actor: IncidentActorRequest): MutationResult {
    const inc = this.requireIncident(id);
    if (inc.status === 'ended') throw new IncidentError(409, 'Incident is already ended');

    const actorId = actor.clientId?.trim() || 'system';
    const existingParticipant = inc.participants.find((p) => p.clientId === actorId && p.leftAt === null);
    const actorName = actor.name?.trim() || existingParticipant?.name || 'Operator';

    inc.status = 'ended';
    inc.endedAt = this.now();
    for (const p of inc.participants) {
      p.connected = false;
    }
    const event = this.appendEvent(inc, 'incident_ended', existingParticipant?.participantId ?? actorId, actorName);
    this.save();
    return { incident: cleanDetail(inc), event };
  }

  setClientConnected(clientId: string, connected: boolean): MutationResult[] {
    if (!clientId) return [];
    const updates: MutationResult[] = [];
    for (const inc of this.incidents.values()) {
      if (inc.status === 'ended') continue;
      const active = inc.participants.find((p) => p.clientId === clientId && p.leftAt === null);
      if (!active || active.connected === connected) continue;
      active.connected = connected;
      const event = this.appendEvent(
        inc,
        connected ? 'participant_connected' : 'participant_disconnected',
        active.participantId,
        active.name,
      );
      updates.push({ incident: cleanDetail(inc), event, participant: { ...active } });
    }
    if (updates.length > 0) this.save();
    return updates;
  }

  updateParticipantLocation(id: string, req: UpdateParticipantLocationRequest): MutationResult {
    const inc = this.requireIncident(id);
    if (inc.status === 'ended') throw new IncidentError(409, 'Cannot update location in an ended incident');

    const clientId = req.clientId?.trim();
    if (!clientId) throw new IncidentError(400, 'Operator clientId is required');
    if (
      typeof req.latitude !== 'number' ||
      typeof req.longitude !== 'number' ||
      !Number.isFinite(req.latitude) ||
      !Number.isFinite(req.longitude) ||
      req.latitude < -90 ||
      req.latitude > 90 ||
      req.longitude < -180 ||
      req.longitude > 180
    ) {
      throw new IncidentError(400, 'Valid latitude and longitude are required');
    }

    const active = inc.participants.find((p) => p.clientId === clientId && p.leftAt === null);
    if (!active) throw new IncidentError(409, 'Participant is not active in this incident');

    active.location = {
      latitude: req.latitude,
      longitude: req.longitude,
      updatedAt: this.now(),
    };
    const event = this.appendEvent(inc, 'participant_location_updated', active.participantId, active.name, {
      latitude: req.latitude,
      longitude: req.longitude,
    });
    this.save();
    return { incident: cleanDetail(inc), event, participant: { ...active, location: { ...active.location } } };
  }

  addMarker(id: string, req: AddMarkerRequest): MutationResult {
    const inc = this.requireIncident(id);
    if (inc.status === 'ended') throw new IncidentError(409, 'Cannot add markers to an ended incident');

    const clientId = req.clientId?.trim();
    const label = req.label?.trim();
    const validKinds: OperationalMarkerKind[] = ['hazard', 'rally', 'target', 'checkpoint'];
    if (!clientId) throw new IncidentError(400, 'Operator clientId is required');
    if (!label) throw new IncidentError(400, 'Marker label is required');
    if (!validKinds.includes(req.kind)) throw new IncidentError(400, 'Invalid marker kind');
    if (
      typeof req.latitude !== 'number' ||
      typeof req.longitude !== 'number' ||
      !Number.isFinite(req.latitude) ||
      !Number.isFinite(req.longitude)
    ) {
      throw new IncidentError(400, 'Valid marker coordinates are required');
    }

    const active = inc.participants.find((p) => p.clientId === clientId && p.leftAt === null);
    if (!active) throw new IncidentError(409, 'Only active incident participants can place markers');

    if (req.requestId) {
      const existing = inc.markers.find((m) => m.requestId === req.requestId);
      if (existing) {
        return { incident: cleanDetail(inc), event: null, marker: cleanMarker(existing) };
      }
    }

    const marker: StoredMarker = {
      id: `m-${randomUUID().slice(0, 8)}`,
      incidentId: inc.id,
      kind: req.kind,
      label,
      latitude: req.latitude,
      longitude: req.longitude,
      createdByParticipantId: active.participantId,
      createdByName: active.name,
      createdAt: this.now(),
      requestId: req.requestId,
    };
    inc.markers.push(marker);
    const event = this.appendEvent(inc, 'marker_added', active.participantId, active.name, {
      markerId: marker.id,
      kind: marker.kind,
      label: marker.label,
      latitude: marker.latitude,
      longitude: marker.longitude,
    });
    this.save();
    return { incident: cleanDetail(inc), event, marker: cleanMarker(marker) };
  }

  removeMarker(id: string, markerId: string, req: RemoveMarkerRequest): MutationResult {
    const inc = this.requireIncident(id);
    if (inc.status === 'ended') throw new IncidentError(409, 'Cannot remove markers from an ended incident');

    const clientId = req.clientId?.trim();
    if (!clientId) throw new IncidentError(400, 'Operator clientId is required');
    const active = inc.participants.find((p) => p.clientId === clientId && p.leftAt === null);
    if (!active) throw new IncidentError(409, 'Only active incident participants can remove markers');

    const idx = inc.markers.findIndex((m) => m.id === markerId);
    if (idx === -1) throw new IncidentError(404, `Marker not found: ${markerId}`);

    const [removed] = inc.markers.splice(idx, 1);
    const event = this.appendEvent(inc, 'marker_removed', active.participantId, active.name, {
      markerId: removed.id,
      label: removed.label,
    });
    this.save();
    return { incident: cleanDetail(inc, this.now()), event };
  }

  addAnnotation(id: string, req: AddAnnotationRequest): MutationResult {
    const inc = this.requireIncident(id);
    if (inc.status === 'ended') throw new IncidentError(409, 'Cannot annotate an ended incident');

    const clientId = req.clientId?.trim();
    const text = req.text?.trim();
    if (!clientId) throw new IncidentError(400, 'Operator clientId is required');
    if (!text) throw new IncidentError(400, 'Annotation text is required');

    const active = inc.participants.find((p) => p.clientId === clientId && p.leftAt === null);
    if (!active) throw new IncidentError(409, 'Only active incident participants can add annotations');

    if (req.requestId) {
      const existing = inc.annotations.find((a) => a.requestId === req.requestId);
      if (existing) {
        return { incident: cleanDetail(inc, this.now()), event: null, annotation: cleanAnnotation(existing) };
      }
    }

    const annotation: StoredAnnotation = {
      id: `ann-${randomUUID().slice(0, 8)}`,
      incidentId: inc.id,
      text,
      deviceId: req.deviceId?.trim() || undefined,
      latitude: typeof req.latitude === 'number' && Number.isFinite(req.latitude) ? req.latitude : undefined,
      longitude: typeof req.longitude === 'number' && Number.isFinite(req.longitude) ? req.longitude : undefined,
      createdByParticipantId: active.participantId,
      createdByName: active.name,
      createdAt: this.now(),
      requestId: req.requestId,
    };
    inc.annotations.push(annotation);
    const event = this.appendEvent(inc, 'annotation_added', active.participantId, active.name, {
      annotationId: annotation.id,
      text: annotation.text,
      deviceId: annotation.deviceId,
      latitude: annotation.latitude,
      longitude: annotation.longitude,
    });
    this.save();
    return { incident: cleanDetail(inc, this.now()), event, annotation: cleanAnnotation(annotation) };
  }

  pointMap(id: string, req: PointMapRequest): MutationResult {
    const inc = this.requireIncident(id);
    if (inc.status === 'ended') throw new IncidentError(409, 'Cannot point on an ended incident');

    const clientId = req.clientId?.trim();
    if (!clientId) throw new IncidentError(400, 'Operator clientId is required');
    if (
      typeof req.latitude !== 'number' ||
      typeof req.longitude !== 'number' ||
      !Number.isFinite(req.latitude) ||
      !Number.isFinite(req.longitude)
    ) {
      throw new IncidentError(400, 'Valid pointer coordinates are required');
    }

    const active = inc.participants.find((p) => p.clientId === clientId && p.leftAt === null);
    if (!active) throw new IncidentError(409, 'Only active incident participants can point on the map');

    const now = this.now();
    inc.pointers = inc.pointers.filter((p) => p.expiresAt > now);

    if (req.requestId) {
      const existing = inc.pointers.find((p) => p.requestId === req.requestId);
      if (existing) {
        return { incident: cleanDetail(inc, now), event: null, pointer: cleanPointer(existing) };
      }
    }

    const pointer: StoredPointer = {
      id: `ptr-${randomUUID().slice(0, 8)}`,
      incidentId: inc.id,
      latitude: req.latitude,
      longitude: req.longitude,
      label: req.label?.trim() || `${active.name} ping`,
      createdByParticipantId: active.participantId,
      createdByName: active.name,
      createdAt: now,
      expiresAt: now + POINTER_TTL_MS,
      requestId: req.requestId,
    };
    inc.pointers.push(pointer);
    const event = this.appendEvent(inc, 'map_pointed', active.participantId, active.name, {
      pointerId: pointer.id,
      label: pointer.label,
      latitude: pointer.latitude,
      longitude: pointer.longitude,
    });
    this.save();
    return { incident: cleanDetail(inc, now), event, pointer: cleanPointer(pointer) };
  }

  sendChat(id: string, req: SendChatRequest): MutationResult {
    const inc = this.requireIncident(id);
    if (inc.status === 'ended') throw new IncidentError(409, 'Cannot send messages in an ended incident');

    const clientId = req.clientId?.trim();
    const text = req.text?.trim();
    if (!clientId) throw new IncidentError(400, 'Operator clientId is required');
    if (!text) throw new IncidentError(400, 'Message text is required');

    const active = inc.participants.find((p) => p.clientId === clientId && p.leftAt === null);
    if (!active) throw new IncidentError(409, 'Only active incident participants can send messages');

    if (req.requestId) {
      const existing = inc.messages.find((m) => m.requestId === req.requestId);
      if (existing) {
        return { incident: cleanDetail(inc, this.now(), clientId), event: null, message: cleanMessage(existing) };
      }
    }

    let target: IncidentParticipant | undefined;
    if (req.targetParticipantId) {
      target = inc.participants.find((p) => p.participantId === req.targetParticipantId && p.leftAt === null);
      if (!target) throw new IncidentError(404, 'Target participant is not active in this incident');
    }

    const message: StoredMessage = {
      id: `msg-${randomUUID().slice(0, 8)}`,
      incidentId: inc.id,
      senderParticipantId: active.participantId,
      senderClientId: active.clientId,
      senderName: active.name,
      targetParticipantId: target ? target.participantId : null,
      targetClientId: target ? target.clientId : null,
      targetName: target ? target.name : null,
      text,
      timestamp: this.now(),
      requestId: req.requestId,
    };
    inc.messages.push(message);
    const event = this.appendEvent(inc, 'chat_message', active.participantId, active.name, {
      messageId: message.id,
      text: message.text,
      senderClientId: message.senderClientId,
      targetParticipantId: message.targetParticipantId,
      targetClientId: message.targetClientId,
      targetName: message.targetName,
    });
    this.save();
    return { incident: cleanDetail(inc, this.now(), clientId), event, message: cleanMessage(message) };
  }

  recordDroneEvent(
    type: 'drone_command' | 'drone_status_changed' | 'drone_alert',
    deviceId: string,
    summary: string,
    payload?: Record<string, unknown>,
  ): MutationResult[] {
    const out: MutationResult[] = [];
    for (const inc of this.incidents.values()) {
      if (inc.status !== 'active') continue;
      const event = this.appendEvent(inc, type, deviceId, deviceId, {
        deviceId,
        summary,
        ...payload,
      });
      out.push({ incident: cleanDetail(inc, this.now()), event });
    }
    if (out.length > 0) this.save();
    return out;
  }
}
