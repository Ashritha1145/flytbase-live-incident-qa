import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import { INCIDENT_SOCKET_EVENTS, parseTopic } from '@cockpit/protocol';
import type { AlertPayload, BugId, Command, CommandAck, FlightStatusPayload } from '@cockpit/protocol';
import { BugController } from './control/bugs.js';
import { controlRouter } from './control/router.js';
import { FaultController } from './control/faults.js';
import { SimClient } from './control/sim-client.js';
import { VideoController } from './control/video.js';
import { incidentRouter } from './incidents/router.js';
import { IncidentStore } from './incidents/store.js';
import { qaRouter } from './qa/router.js';
import { RetainedStore } from './socket/retained.js';
import { attachSocket, type SocketHub } from './socket/server.js';

export interface AppOptions {
  simSharedSecret: string;
  simUrl: string;
  corsOrigin: string[];
  orgId: string;
  videoApiUrl: string;
  videoRtspInternal: string;
  videoWhepPublicUrl: string;
  videoSampleFiles: string[];
  incidentStoreFile?: string;
  initialBugs?: BugId[];
  qaRunsDir?: string;
  qaTargetUrl?: string;
  qaApiUrl?: string;
}

const publicDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

export function createApp(opts: AppOptions) {
  const app = express();
  const httpServer = createServer(app);
  const retained = new RetainedStore();
  const sim = new SimClient(opts.simUrl);
  const bugs = new BugController(opts.initialBugs);
  const incidents = new IncidentStore({ storeFile: opts.incidentStoreFile, isBugActive: (id) => bugs.has(id) });
  const startedAt = Date.now();
  let simConnected = false;
  let faults: FaultController | undefined;
  let hub: SocketHub;
  const lastDroneStatus = new Map<string, string>();

  const broadcastDroneResults = (results: ReturnType<IncidentStore['recordDroneEvent']>) => {
    for (const r of results) {
      hub.broadcastIncidentUpdate(r.incident, r.event);
    }
    if (results.length > 0) hub.broadcastIncidentsList(incidents.listSummaries());
  };

  const recordCommandSuccess = (cmd: Command) => {
    broadcastDroneResults(
      incidents.recordDroneEvent('drone_command', cmd.deviceId, `${cmd.deviceId} command: ${cmd.type}`, {
        command: cmd.type,
      }),
    );
  };

  hub = attachSocket(httpServer, {
    simSharedSecret: opts.simSharedSecret,
    corsOrigin: opts.corsOrigin,
    retained,
    onCommand: async (cmd: Command): Promise<CommandAck> => {
      try {
        const ack = await sim.command(cmd);
        if (ack.ok) recordCommandSuccess(cmd);
        return ack;
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    },
    onSimStatus: (connected) => {
      simConnected = connected;
    },
    faults: () => faults,
    bugs: () => bugs,
    onClientPresence: (clientId, connected) => {
      const updates = incidents.setClientConnected(clientId, connected);
      for (const u of updates) {
        hub.broadcastIncidentUpdate(u.incident, u.event);
      }
      if (updates.length > 0) {
        hub.broadcastIncidentsList(incidents.listSummaries());
      }
    },
    onIncidentSubscribe: (socket, incidentId, clientId) => {
      try {
        const snapshot = incidents.getIncident(incidentId, clientId ?? undefined);
        socket.emit(INCIDENT_SOCKET_EVENTS.INCIDENT_UPDATED, { incident: snapshot.incident, event: null });
      } catch {
        // Ignore subscribe for unknown incident
      }
    },
    onSimPublish: (msg) => {
      const parsed = parseTopic(msg.topic);
      if (!parsed) return;
      if (parsed.attribute === 'alerts') {
        const alert = msg.payload as AlertPayload;
        if (alert?.message) {
          broadcastDroneResults(
            incidents.recordDroneEvent('drone_alert', parsed.deviceId, alert.message, {
              level: alert.level,
              code: alert.code,
            }),
          );
        }
      } else if (parsed.attribute === 'flight_status') {
        const fs = msg.payload as FlightStatusPayload;
        if (!fs?.flight_status) return;
        const prev = lastDroneStatus.get(parsed.deviceId);
        if (prev && prev !== fs.flight_status) {
          broadcastDroneResults(
            incidents.recordDroneEvent(
              'drone_status_changed',
              parsed.deviceId,
              `${parsed.deviceId} ${prev} -> ${fs.flight_status}`,
              { from: prev, to: fs.flight_status },
            ),
          );
        }
        lastDroneStatus.set(parsed.deviceId, fs.flight_status);
      }
    },
  });

  const video = new VideoController({
    apiUrl: opts.videoApiUrl,
    rtspInternal: opts.videoRtspInternal,
    whepPublicUrl: opts.videoWhepPublicUrl,
    sampleFiles: opts.videoSampleFiles,
    orgId: opts.orgId,
    publish: hub.publish,
  });

  faults = new FaultController({
    kickClients: hub.kickClients,
    kickSimulator: hub.kickSimulator,
    video,
    droneIds: async () => (await sim.devices()).filter((d) => d.type === 'drone').map((d) => d.id),
  });

  bugs.onChange((activeBugs) => {
    hub.broadcastRuntimeBugs(activeBugs);
  });

  app.use(cors({ origin: opts.corsOrigin.includes('*') ? '*' : opts.corsOrigin }));
  app.use(express.json());
  app.use((req, _res, next) => {
    if (req.method !== 'GET') console.log(`[backend] ${req.method} ${req.path} from ${req.ip} ua=${(req.get('user-agent') ?? '').slice(0, 40)} ref=${req.get('referer') ?? '-'}`);
    next();
  });

  app.get('/api/health', async (_req, res) => {
    res.json({
      status: 'ok',
      simulator: simConnected ? 'connected' : 'disconnected',
      video: (await video.isUp()) ? 'up' : 'down',
      uptime: Math.round((Date.now() - startedAt) / 1000),
    });
  });

  app.get('/api/devices', async (_req, res) => {
    try {
      const devices = await sim.devices();
      res.json({ devices, orgId: opts.orgId });
    } catch (e) {
      res.status(502).json({ error: (e as Error).message });
    }
  });

  app.use('/api/control', controlRouter(sim, video, faults, recordCommandSuccess, bugs));
  app.use(
    '/api/incidents',
    incidentRouter(incidents, {
      broadcastList: hub.broadcastIncidentsList,
      broadcastIncident: hub.broadcastIncidentUpdate,
      broadcastChat: hub.broadcastIncidentChat,
    }),
  );

  const rootDir = dirname(fileURLToPath(import.meta.url));
  const qaRunsDir = opts.qaRunsDir ?? join(rootDir, '..', '..', '.data', 'qa-runs');
  app.use(
    '/api/qa',
    qaRouter({
      runsDir: qaRunsDir,
      targetUrl: opts.qaTargetUrl,
      apiUrl: opts.qaApiUrl,
    }),
  );

  app.get('/dashboard', (_req, res) => res.sendFile(join(publicDir, 'dashboard.html')));
  app.use('/dashboard', express.static(publicDir));
  app.get('/', (_req, res) => res.redirect('/dashboard'));

  return { app, httpServer, io: hub.io, publish: hub.publish, sim, video, retained, faults, incidents, bugs };
}
