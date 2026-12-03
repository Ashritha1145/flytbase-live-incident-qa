import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { io as ioc, type Socket } from 'socket.io-client';
import { BUG_IDS, CLIENT_EVENTS, INTERNAL_BUG_SYNC_EVENT, SIM_EVENTS, topic } from '@cockpit/protocol';
import { createApp } from '../src/app';
import { BugController, parseInitialBugs } from '../src/control/bugs';

const SIM_SECRET = 'sim-secret';

describe('BugController unit tests', () => {
  it('defaults to all bugs disabled and toggles cleanly', () => {
    const controller = new BugController();
    expect(controller.list()).toEqual([]);
    expect(controller.catalog()).toHaveLength(BUG_IDS.length);
    expect(controller.catalog().every((b) => !b.active)).toBe(true);

    const changes: string[][] = [];
    const unsub = controller.onChange((active) => changes.push(active));

    controller.set(['geo-coord-swap', 'video-frozen-masked'], true);
    expect(controller.has('geo-coord-swap')).toBe(true);
    expect(controller.has('video-frozen-masked')).toBe(true);

    controller.set(['geo-coord-swap'], false);
    expect(controller.has('geo-coord-swap')).toBe(false);
    expect(controller.has('video-frozen-masked')).toBe(true);

    controller.clear();
    expect(controller.list()).toEqual([]);
    expect(changes.length).toBe(3);
    unsub();
  });

  it('parses valid comma-separated BUG_INJECT flags', () => {
    expect(parseInitialBugs('geo-coord-swap, invalid-id, dm-broadcast-leak')).toEqual([
      'geo-coord-swap',
      'dm-broadcast-leak',
    ]);
    expect(parseInitialBugs(undefined)).toEqual([]);
  });
});

describe('Bug injection runtime reversibility (HTTP + Socket + Store)', () => {
  let ctx: ReturnType<typeof createApp>;
  let baseUrl = '';

  beforeAll(async () => {
    ctx = createApp({
      simSharedSecret: SIM_SECRET,
      simUrl: 'http://127.0.0.1:1',
      corsOrigin: ['*'],
      orgId: 'flytbase',
      videoApiUrl: 'http://127.0.0.1:1',
      videoRtspInternal: 'rtsp://localhost:8554',
      videoWhepPublicUrl: 'http://localhost:8889',
      videoSampleFiles: ['/samples/sample-1.mp4'],
    });
    await new Promise<void>((r) => ctx.httpServer.listen(0, r));
    const addr = ctx.httpServer.address();
    baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  });

  afterAll(() => {
    ctx.io.close();
    ctx.httpServer.close();
  });

  beforeEach(async () => {
    await request(ctx.app).delete('/api/control/bugs');
  });

  function connect(auth: Record<string, unknown>, ns = '/'): Promise<Socket> {
    return new Promise((resolve, reject) => {
      const s = ioc(`${baseUrl}${ns}`, { auth, transports: ['websocket'], reconnection: false });
      s.on('connect', () => resolve(s));
      s.on('connect_error', reject);
    });
  }

  it('exposes GET/POST/DELETE /api/control/bugs and pushes socket runtime sync', async () => {
    const client = await connect({ 'org-id': 'flytbase', 'client-id': 'op-bug-test' });
    const receivedSync: unknown[] = [];
    client.on(INTERNAL_BUG_SYNC_EVENT, (ids) => receivedSync.push(ids));

    const getRes = await request(ctx.app).get('/api/control/bugs');
    expect(getRes.status).toBe(200);
    expect(getRes.body.active).toEqual([]);
    expect(getRes.body.catalog).toHaveLength(BUG_IDS.length);

    const postRes = await request(ctx.app).post('/api/control/bugs').send({ id: 'telemetry-stale-masked', enabled: true });
    expect(postRes.status).toBe(200);
    expect(postRes.body.active).toEqual(['telemetry-stale-masked']);

    await new Promise((r) => setTimeout(r, 80));
    expect(receivedSync.at(-1)).toEqual(['telemetry-stale-masked']);

    const delOne = await request(ctx.app).delete('/api/control/bugs/telemetry-stale-masked');
    expect(delOne.status).toBe(200);
    expect(delOne.body.active).toEqual([]);

    const bad = await request(ctx.app).post('/api/control/bugs').send({ id: 'nonexistent-bug' });
    expect(bad.status).toBe(400);
    client.close();
  });

  it('transposes coordinates on geo-coord-swap and recovers cleanly when cleared', async () => {
    const sim = await connect({ secret: SIM_SECRET }, '/sim');
    const client = await connect({ 'org-id': 'flytbase', 'client-id': 'op-geo' });
    const posTopic = topic('flytbase', 'drone-1', 'global_position');
    const got: Array<{ position: { latitude: number; longitude: number } }> = [];
    client.on(posTopic, (p) => got.push(p));
    client.emit(CLIENT_EVENTS.SUBSCRIBE, { topic: posTopic });
    await new Promise((r) => setTimeout(r, 40));

    await request(ctx.app).post('/api/control/bugs').send({ id: 'geo-coord-swap' });
    sim.emit(SIM_EVENTS.PUBLISH, {
      topic: posTopic,
      payload: { position: { latitude: 18.56, longitude: 73.69, height: 12, elevation: 550 } },
    });
    await new Promise((r) => setTimeout(r, 80));
    expect(got.at(-1)?.position.latitude).toBeCloseTo(73.69);
    expect(got.at(-1)?.position.longitude).toBeCloseTo(18.56);

    await request(ctx.app).delete('/api/control/bugs/geo-coord-swap');
    sim.emit(SIM_EVENTS.PUBLISH, {
      topic: posTopic,
      payload: { position: { latitude: 18.56, longitude: 73.69, height: 12, elevation: 550 } },
    });
    await new Promise((r) => setTimeout(r, 80));
    expect(got.at(-1)?.position.latitude).toBeCloseTo(18.56);
    expect(got.at(-1)?.position.longitude).toBeCloseTo(73.69);

    sim.close();
    client.close();
  });

  it('allows duplicate joins and leaks DMs only while respective bugs are active', async () => {
    const created = await request(ctx.app)
      .post('/api/incidents')
      .send({ title: 'Bug Regression Test', clientId: 'op-a', name: 'Alpha', role: 'commander' });
    const incId = created.body.incident.id as string;

    // Healthy: double join returns alreadyJoined and keeps 1 Alpha
    const j1 = await request(ctx.app).post(`/api/incidents/${incId}/join`).send({ clientId: 'op-a', name: 'Alpha' });
    expect(j1.body.alreadyJoined).toBe(true);
    expect(j1.body.incident.participants).toHaveLength(1);

    // Buggy: duplicate-join-allowed creates a second active Alpha
    await request(ctx.app).post('/api/control/bugs').send({ id: 'duplicate-join-allowed' });
    const j2 = await request(ctx.app).post(`/api/incidents/${incId}/join`).send({ clientId: 'op-a', name: 'Alpha' });
    expect(j2.body.alreadyJoined).toBeFalsy();
    expect(j2.body.incident.participants).toHaveLength(2);
    await request(ctx.app).delete('/api/control/bugs/duplicate-join-allowed');

    // Join Bravo & Charlie cleanly
    const jb = await request(ctx.app).post(`/api/incidents/${incId}/join`).send({ clientId: 'op-b', name: 'Bravo' });
    const bravoPid = jb.body.participant.participantId as string;
    await request(ctx.app).post(`/api/incidents/${incId}/join`).send({ clientId: 'op-c', name: 'Charlie' });

    await request(ctx.app).post(`/api/incidents/${incId}/chat`).send({
      clientId: 'op-a',
      targetParticipantId: bravoPid,
      text: 'SecretBravoDM',
    });

    // Healthy: Charlie does not see SecretBravoDM
    const charlieHealthy = await request(ctx.app).get(`/api/incidents/${incId}?clientId=op-c`);
    expect(charlieHealthy.body.incident.messages.some((m: { text: string }) => m.text === 'SecretBravoDM')).toBe(false);

    // Buggy: dm-broadcast-leak exposes SecretBravoDM to Charlie
    await request(ctx.app).post('/api/control/bugs').send({ id: 'dm-broadcast-leak' });
    const charlieBuggy = await request(ctx.app).get(`/api/incidents/${incId}?clientId=op-c`);
    expect(charlieBuggy.body.incident.messages.some((m: { text: string }) => m.text === 'SecretBravoDM')).toBe(true);
  });
});
