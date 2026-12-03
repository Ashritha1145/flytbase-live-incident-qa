import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { CLIENT_EVENTS, INCIDENT_SOCKET_EVENTS, INTERNAL_BUG_SYNC_EVENT, SIM_EVENTS } from '@cockpit/protocol';
import type {
  BugId,
  ChatMessage,
  Command,
  CommandAck,
  IncidentDetail,
  IncidentEvent,
  IncidentSummary,
  PublishMessage,
} from '@cockpit/protocol';
import type { BugController } from '../control/bugs.js';
import type { RetainedStore } from './retained.js';
import type { FaultController } from '../control/faults.js';

export interface SocketDeps {
  simSharedSecret: string;
  corsOrigin: string[];
  retained: RetainedStore;
  onCommand: (cmd: Command) => Promise<CommandAck>;
  onSimStatus: (connected: boolean) => void;
  /** Set after construction so the controller can kick sockets through the hub. */
  faults?: () => FaultController | undefined;
  bugs?: () => BugController | undefined;
  onClientPresence?: (clientId: string, connected: boolean) => void;
  onIncidentSubscribe?: (socket: Socket, incidentId: string, clientId: string | null) => void;
  onSimPublish?: (msg: PublishMessage) => void;
}

export interface SocketHub {
  io: Server;
  publish: (msg: PublishMessage) => void;
  kickClients: () => void;
  kickSimulator: () => void;
  broadcastRuntimeBugs: (bugs: BugId[]) => void;
  broadcastIncidentsList: (incidents: IncidentSummary[]) => void;
  broadcastIncidentUpdate: (incident: IncidentDetail, event: IncidentEvent | null) => void;
  broadcastIncidentChat: (incidentId: string, message: ChatMessage, event: IncidentEvent | null) => void;
}

export const incidentRoom = (incidentId: string) => `incident:${incidentId}`;
export const clientRoom = (clientId: string) => `client:${clientId}`;

export function attachSocket(httpServer: HttpServer, deps: SocketDeps): SocketHub {
  const origin = deps.corsOrigin.includes('*') ? '*' : deps.corsOrigin;
  const io = new Server(httpServer, { cors: { origin } });

  const faults = () => deps.faults?.();
  const bugs = () => deps.bugs?.();

  const maybeMutatePayload = (msg: PublishMessage): unknown => {
    if (bugs()?.has('geo-coord-swap') && msg.topic.endsWith('/global_position')) {
      const obj = msg.payload as { position?: { latitude?: number; longitude?: number } } | null;
      if (obj && typeof obj === 'object' && obj.position && typeof obj.position.latitude === 'number' && typeof obj.position.longitude === 'number') {
        return {
          ...(msg.payload as Record<string, unknown>),
          position: {
            ...obj.position,
            latitude: obj.position.longitude,
            longitude: obj.position.latitude,
          },
        };
      }
    }
    return msg.payload;
  };

  const publish = (msg: PublishMessage) => {
    const f = faults();
    if (f?.shouldDrop(msg.topic)) return;
    const payload = maybeMutatePayload(msg);
    if (!msg.topic.endsWith('/alerts')) deps.retained.set(msg.topic, payload);
    const emit = () => io.of('/').to(msg.topic).emit(msg.topic, payload);
    const delay = f?.delayFor() ?? 0;
    if (delay > 0) setTimeout(emit, delay);
    else emit();
  };

  io.of('/').use((_socket, next) => {
    if (faults()?.socketRefused()) return next(new Error('unavailable'));
    next();
  });

  const activeClientSockets = new Map<string, Set<string>>();

  io.of('/').on('connection', (socket) => {
    socket.emit(INTERNAL_BUG_SYNC_EVENT, bugs()?.list() ?? []);
    const rawClientId = socket.handshake.auth?.['client-id'];
    const clientId = typeof rawClientId === 'string' && rawClientId.trim() ? rawClientId.trim() : null;
    if (clientId) {
      socket.join(clientRoom(clientId));
      let set = activeClientSockets.get(clientId);
      if (!set) {
        set = new Set();
        activeClientSockets.set(clientId, set);
      }
      set.add(socket.id);
      if (set.size === 1) deps.onClientPresence?.(clientId, true);
    }

    socket.on(CLIENT_EVENTS.SUBSCRIBE, ({ topic }: { topic: string }) => {
      if (typeof topic !== 'string') return;
      socket.join(topic);
      const last = deps.retained.get(topic);
      if (last !== undefined) socket.emit(topic, last);
    });

    socket.on(CLIENT_EVENTS.UNSUBSCRIBE, ({ topic }: { topic: string }) => {
      if (typeof topic === 'string') socket.leave(topic);
    });

    socket.on(INCIDENT_SOCKET_EVENTS.SUBSCRIBE_INCIDENT, ({ incidentId }: { incidentId: string }) => {
      if (typeof incidentId !== 'string' || !incidentId) return;
      socket.join(incidentRoom(incidentId));
      deps.onIncidentSubscribe?.(socket, incidentId, clientId);
    });

    socket.on(INCIDENT_SOCKET_EVENTS.UNSUBSCRIBE_INCIDENT, ({ incidentId }: { incidentId: string }) => {
      if (typeof incidentId === 'string' && incidentId) socket.leave(incidentRoom(incidentId));
    });

    socket.on(CLIENT_EVENTS.COMMAND, async (cmd: Command, ack?: (a: CommandAck) => void) => {
      const reply = (a: CommandAck) => ack?.(a);
      if (!cmd || typeof cmd.deviceId !== 'string' || typeof cmd.type !== 'string') {
        return reply({ ok: false, error: 'invalid command' });
      }
      reply(await deps.onCommand(cmd));
    });

    socket.on('disconnect', () => {
      if (!clientId) return;
      const set = activeClientSockets.get(clientId);
      if (!set) return;
      set.delete(socket.id);
      if (set.size === 0) {
        activeClientSockets.delete(clientId);
        deps.onClientPresence?.(clientId, false);
      }
    });
  });

  const sim = io.of('/sim');
  sim.use((socket, next) => {
    if (socket.handshake.auth?.secret !== deps.simSharedSecret) return next(new Error('unauthorized'));
    if (faults()?.simRefused()) return next(new Error('unavailable'));
    next();
  });
  sim.on('connection', (socket) => {
    deps.onSimStatus(true);
    socket.on(SIM_EVENTS.PUBLISH, (msg: PublishMessage) => {
      if (msg && typeof msg.topic === 'string') {
        publish(msg);
        deps.onSimPublish?.(msg);
      }
    });
    socket.on('disconnect', () => deps.onSimStatus(sim.sockets.size > 0));
  });

  return {
    io,
    publish,
    kickClients: () => io.of('/').disconnectSockets(true),
    kickSimulator: () => sim.disconnectSockets(true),
    broadcastRuntimeBugs: (activeBugs) => {
      io.of('/').emit(INTERNAL_BUG_SYNC_EVENT, activeBugs);
    },
    broadcastIncidentsList: (incidents) => {
      io.of('/').emit(INCIDENT_SOCKET_EVENTS.INCIDENTS_LIST, { incidents });
    },
    broadcastIncidentUpdate: (incident, event) => {
      const leakDm = bugs()?.has('dm-broadcast-leak') ?? false;
      // Strip targeted messages from room-wide snapshots to preserve recipient scoping.
      const roomSafeIncident: IncidentDetail = leakDm
        ? incident
        : {
            ...incident,
            messages: incident.messages.filter((m) => !m.targetParticipantId),
          };
      io.of('/').to(incidentRoom(incident.id)).emit(INCIDENT_SOCKET_EVENTS.INCIDENT_UPDATED, {
        incident: roomSafeIncident,
        event,
      });
      if (event && (leakDm || event.type !== 'chat_message' || !event.payload?.targetParticipantId)) {
        io.of('/').to(incidentRoom(incident.id)).emit(INCIDENT_SOCKET_EVENTS.INCIDENT_EVENT, event);
      }
    },
    broadcastIncidentChat: (incidentId, message, event) => {
      const leakDm = bugs()?.has('dm-broadcast-leak') ?? false;
      if (!leakDm && message.targetParticipantId && message.targetClientId) {
        const targets = [clientRoom(message.senderClientId), clientRoom(message.targetClientId)];
        io.of('/').to(targets).emit(INCIDENT_SOCKET_EVENTS.INCIDENT_CHAT, message);
        if (event) io.of('/').to(targets).emit(INCIDENT_SOCKET_EVENTS.INCIDENT_EVENT, event);
      } else {
        io.of('/').to(incidentRoom(incidentId)).emit(INCIDENT_SOCKET_EVENTS.INCIDENT_CHAT, message);
        if (event) io.of('/').to(incidentRoom(incidentId)).emit(INCIDENT_SOCKET_EVENTS.INCIDENT_EVENT, event);
      }
    },
  };
}
