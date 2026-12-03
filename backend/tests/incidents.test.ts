import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { io as ioc, type Socket } from 'socket.io-client';
import { INCIDENT_SOCKET_EVENTS } from '@cockpit/protocol';
import { createApp } from '../src/app';
import { IncidentError, IncidentStore } from '../src/incidents/store';

describe('IncidentStore', () => {
  it('supports full lifecycle: create, start, join, deduplicate, leave, end, and persists to disk', () => {
    const dir = mkdtempSync(join(tmpdir(), 'inc-store-'));
    const storeFile = join(dir, 'incidents.json');
    try {
      let now = 1000;
      const store = new IncidentStore({ storeFile, now: () => ++now });

      const created = store.createIncident({
        title: 'Refinery Sector Fire',
        locationName: 'North Tank Farm',
        clientId: 'c-1',
        name: 'Alice',
        role: 'commander',
      });
      expect(created.incident.status).toBe('draft');
      expect(created.incident.participants).toHaveLength(1);
      expect(created.participant?.participantId).toMatch(/^p-/);

      const started = store.startIncident(created.incident.id, { clientId: 'c-1' });
      expect(started.incident.status).toBe('active');
      expect(started.incident.startedAt).toBeGreaterThan(0);

      expect(() => store.startIncident(created.incident.id, { clientId: 'c-1' })).toThrowError(IncidentError);

      // Same clientId joining again must be idempotent
      const dupJoin = store.joinIncident(created.incident.id, { clientId: 'c-1', name: 'Alice' });
      expect(dupJoin.alreadyJoined).toBe(true);
      expect(dupJoin.incident.participants).toHaveLength(1);

      // Second operator joins
      const join2 = store.joinIncident(created.incident.id, { clientId: 'c-2', name: 'Bob' });
      expect(join2.alreadyJoined).toBe(false);
      expect(join2.incident.participants).toHaveLength(2);
      expect(join2.participant?.participantId).not.toBe(created.participant?.participantId);

      // Leave and verify active count drops
      const left = store.leaveIncident(created.incident.id, { clientId: 'c-2' });
      expect(left.participant?.leftAt).not.toBeNull();
      expect(left.incident.participants.filter((p) => p.leftAt === null)).toHaveLength(1);

      // End incident blocks new joins
      const ended = store.endIncident(created.incident.id, { clientId: 'c-1' });
      expect(ended.incident.status).toBe('ended');
      expect(() => store.joinIncident(created.incident.id, { clientId: 'c-3', name: 'Carol' })).toThrowError(
        'Cannot join an ended incident',
      );

      // Reload from disk preserves closed incident and event history
      const reloaded = new IncidentStore({ storeFile });
      const fetched = reloaded.getIncident(created.incident.id);
      expect(fetched.incident.status).toBe('ended');
      expect(fetched.events.map((e) => e.type)).toEqual([
        'incident_created',
        'participant_joined',
        'incident_started',
        'participant_joined',
        'participant_left',
        'incident_ended',
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Incidents HTTP + Socket API', () => {
  let app: ReturnType<typeof createApp>;
  let baseUrl = '';

  beforeAll(async () => {
    app = createApp({
      simSharedSecret: 'sim-secret',
      simUrl: 'http://127.0.0.1:1',
      corsOrigin: ['*'],
      orgId: 'flytbase',
      videoApiUrl: 'http://127.0.0.1:1',
      videoRtspInternal: 'rtsp://localhost:8554',
      videoWhepPublicUrl: 'http://localhost:8889',
      videoSampleFiles: [],
    });
    await new Promise<void>((r) => app.httpServer.listen(0, r));
    const addr = app.httpServer.address();
    baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  });

  afterAll(() => {
    app.io.close();
    app.httpServer.close();
  });

  function connectClient(clientId: string): Promise<Socket> {
    return new Promise((resolve, reject) => {
      const s = ioc(baseUrl, {
        auth: { 'org-id': 'flytbase', 'client-id': clientId },
        transports: ['websocket'],
        reconnection: false,
      });
      s.on('connect', () => resolve(s));
      s.on('connect_error', reject);
    });
  }

  it('creates, broadcasts room updates, tracks presence, and ends incidents', async () => {
    const c1 = await connectClient('op-a');
    const c2 = await connectClient('op-b');

    const createRes = await request(app.app).post('/api/incidents').send({
      title: 'Warehouse Smoke',
      locationName: 'Bay 4',
      clientId: 'op-a',
      name: 'Alice',
    });
    expect(createRes.status).toBe(201);
    const incId = createRes.body.incident.id as string;

    c1.emit(INCIDENT_SOCKET_EVENTS.SUBSCRIBE_INCIDENT, { incidentId: incId });
    c2.emit(INCIDENT_SOCKET_EVENTS.SUBSCRIBE_INCIDENT, { incidentId: incId });
    await new Promise((r) => setTimeout(r, 30));

    const updateOnC1 = new Promise<{ incident: { participants: unknown[] } }>((resolve) => {
      const onUpdate = (payload: { incident: { participants: unknown[] } }) => {
        if (payload.incident.participants.length === 2) {
          c1.off(INCIDENT_SOCKET_EVENTS.INCIDENT_UPDATED, onUpdate);
          resolve(payload);
        }
      };
      c1.on(INCIDENT_SOCKET_EVENTS.INCIDENT_UPDATED, onUpdate);
    });

    const joinRes = await request(app.app).post(`/api/incidents/${incId}/join`).send({
      clientId: 'op-b',
      name: 'Bob',
    });
    expect(joinRes.status).toBe(200);
    expect(joinRes.body.alreadyJoined).toBe(false);
    const synced = await updateOnC1;
    expect(synced.incident.participants).toHaveLength(2);

    const startRes = await request(app.app).post(`/api/incidents/${incId}/start`).send({ clientId: 'op-a' });
    expect(startRes.status).toBe(200);
    expect(startRes.body.incident.status).toBe('active');

    const leaveRes = await request(app.app).post(`/api/incidents/${incId}/leave`).send({ clientId: 'op-b' });
    expect(leaveRes.status).toBe(200);

    // Active participant op-a updates location and adds/deduplicates/removes operational marker
    const locRes = await request(app.app).post(`/api/incidents/${incId}/location`).send({
      clientId: 'op-a',
      latitude: 18.5625,
      longitude: 73.6955,
    });
    expect(locRes.status).toBe(200);
    expect(locRes.body.participant.location).toMatchObject({ latitude: 18.5625, longitude: 73.6955 });

    const markerRes = await request(app.app).post(`/api/incidents/${incId}/markers`).send({
      clientId: 'op-a',
      kind: 'hazard',
      label: 'Smoke Plume',
      latitude: 18.563,
      longitude: 73.696,
      requestId: 'req-m-1',
    });
    expect(markerRes.status).toBe(201);
    expect(markerRes.body.incident.markers).toHaveLength(1);

    // Duplicate requestId does not create duplicate marker
    const dupMarker = await request(app.app).post(`/api/incidents/${incId}/markers`).send({
      clientId: 'op-a',
      kind: 'hazard',
      label: 'Smoke Plume',
      latitude: 18.563,
      longitude: 73.696,
      requestId: 'req-m-1',
    });
    expect(dupMarker.status).toBe(201);
    expect(dupMarker.body.incident.markers).toHaveLength(1);

    const markerId = markerRes.body.marker.id as string;
    const delRes = await request(app.app).delete(`/api/incidents/${incId}/markers/${markerId}`).send({ clientId: 'op-a' });
    expect(delRes.status).toBe(200);
    expect(delRes.body.incident.markers).toHaveLength(0);

    const endRes = await request(app.app).post(`/api/incidents/${incId}/end`).send({ clientId: 'op-a' });
    expect(endRes.status).toBe(200);
    expect(endRes.body.incident.status).toBe('ended');

    const blockedJoin = await request(app.app).post(`/api/incidents/${incId}/join`).send({
      clientId: 'op-c',
      name: 'Carol',
    });
    expect(blockedJoin.status).toBe(409);

    const blockedMarker = await request(app.app).post(`/api/incidents/${incId}/markers`).send({
      clientId: 'op-a',
      kind: 'rally',
      label: 'Late',
      latitude: 18.56,
      longitude: 73.69,
    });
    expect(blockedMarker.status).toBe(409);

    c1.close();
    c2.close();
  });

  it('supports annotations, map pointing, general & targeted chat, drone events, and afterSeq catch-up', async () => {
    const c1 = await connectClient('op-alice');
    const c2 = await connectClient('op-bob');
    const c3 = await connectClient('op-carol');

    const createRes = await request(app.app).post('/api/incidents').send({
      title: 'Substation Fire',
      clientId: 'op-alice',
      name: 'Alice',
    });
    const incId = createRes.body.incident.id as string;
    const joinBob = await request(app.app).post(`/api/incidents/${incId}/join`).send({ clientId: 'op-bob', name: 'Bob' });
    const bobParticipantId = joinBob.body.participant.participantId as string;
    await request(app.app).post(`/api/incidents/${incId}/join`).send({ clientId: 'op-carol', name: 'Carol' });
    await request(app.app).post(`/api/incidents/${incId}/start`).send({ clientId: 'op-alice' });

    c1.emit(INCIDENT_SOCKET_EVENTS.SUBSCRIBE_INCIDENT, { incidentId: incId });
    c2.emit(INCIDENT_SOCKET_EVENTS.SUBSCRIBE_INCIDENT, { incidentId: incId });
    c3.emit(INCIDENT_SOCKET_EVENTS.SUBSCRIBE_INCIDENT, { incidentId: incId });
    await new Promise((r) => setTimeout(r, 40));

    // Annotation + deduplication
    const ann1 = await request(app.app).post(`/api/incidents/${incId}/annotations`).send({
      clientId: 'op-alice',
      text: 'Thermal hotspot on east transformer',
      deviceId: 'drone-1',
      latitude: 18.562,
      longitude: 73.695,
      requestId: 'ann-1',
    });
    expect(ann1.status).toBe(201);
    const annDup = await request(app.app).post(`/api/incidents/${incId}/annotations`).send({
      clientId: 'op-alice',
      text: 'Thermal hotspot on east transformer',
      requestId: 'ann-1',
    });
    expect(annDup.body.incident.annotations).toHaveLength(1);

    // Map pointing
    const ptrRes = await request(app.app).post(`/api/incidents/${incId}/point`).send({
      clientId: 'op-bob',
      latitude: 18.563,
      longitude: 73.696,
      requestId: 'ptr-1',
    });
    expect(ptrRes.status).toBe(201);
    expect(ptrRes.body.incident.pointers).toHaveLength(1);

    // Targeted chat from Alice to Bob: Bob receives INCIDENT_CHAT, Carol must NOT
    let carolGotDm = false;
    c3.on(INCIDENT_SOCKET_EVENTS.INCIDENT_CHAT, (m: { targetParticipantId?: string | null }) => {
      if (m.targetParticipantId) carolGotDm = true;
    });
    const bobGotDm = new Promise<{ text: string; targetParticipantId?: string }>((resolve) => {
      c2.on(INCIDENT_SOCKET_EVENTS.INCIDENT_CHAT, (m: { text: string; targetParticipantId?: string }) => {
        if (m.targetParticipantId) resolve(m);
      });
    });

    await request(app.app).post(`/api/incidents/${incId}/chat`).send({
      clientId: 'op-alice',
      text: 'Bob, check north perimeter',
      targetParticipantId: bobParticipantId,
      requestId: 'chat-dm-1',
    });
    const dm = await bobGotDm;
    expect(dm.text).toBe('Bob, check north perimeter');
    await new Promise((r) => setTimeout(r, 40));
    expect(carolGotDm).toBe(false);

    // General chat
    await request(app.app).post(`/api/incidents/${incId}/chat`).send({
      clientId: 'op-carol',
      text: 'Perimeter clear on west gate',
      requestId: 'chat-gen-1',
    });

    // Drone event recorded into active incident history via simulator publish
    const sim = await new Promise<Socket>((resolve, reject) => {
      const s = ioc(`${baseUrl}/sim`, {
        auth: { secret: 'sim-secret' },
        transports: ['websocket'],
        reconnection: false,
      });
      s.on('connect', () => resolve(s));
      s.on('connect_error', reject);
    });
    sim.emit('publish', {
      topic: 'flytbase/drone-1/telemetry/alerts',
      payload: { level: 'warning', code: 'LOW_BATTERY', message: 'Drone 1 battery at 19%', timestamp: Date.now() },
    });
    await new Promise((r) => setTimeout(r, 40));

    // Reconnect catch-up scoping check: Bob sees DM + general + drone alert; Carol does NOT see Alice->Bob DM
    const bobState = await request(app.app).get(`/api/incidents/${incId}?clientId=op-bob`);
    const carolState = await request(app.app).get(`/api/incidents/${incId}?clientId=op-carol`);
    expect(bobState.body.incident.messages).toHaveLength(2);
    expect(carolState.body.incident.messages).toHaveLength(1);
    expect(bobState.body.events.some((e: { type: string }) => e.type === 'drone_alert')).toBe(true);

    const missed = await request(app.app).get(`/api/incidents/${incId}/events?afterSeq=4&clientId=op-carol`);
    expect(missed.body.events.every((e: { seq: number }) => e.seq > 4)).toBe(true);
    expect(
      missed.body.events.some(
        (e: { type: string; payload?: { targetParticipantId?: string } }) =>
          e.type === 'chat_message' && !!e.payload?.targetParticipantId,
      ),
    ).toBe(false);

    sim.close();
    c1.close();
    c2.close();
    c3.close();
  });
});
