import { io, type Socket } from 'socket.io-client';
import { CLIENT_EVENTS, INCIDENT_SOCKET_EVENTS } from '@cockpit/protocol';
import { hasRuntimeBug } from '../bugs/runtimeBugs';

export type SocketStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

type Handler = (payload: unknown) => void;

const SERVER_KICK_RETRY_MS = 1000;
const REJECTED_RETRY_MS = 2000;

export class SocketClient {
  status: SocketStatus = 'disconnected';

  private socket: Socket | null = null;
  private handlers = new Map<string, Set<Handler>>();
  private eventHandlers = new Map<string, Set<Handler>>();
  private activeIncidents = new Set<string>();
  private statusListeners = new Set<(s: SocketStatus) => void>();

  connect(url: string, orgId: string, clientId?: string): void {
    if (this.socket) this.disconnect();
    this.setStatus('connecting');
    const auth: Record<string, string> = { 'org-id': orgId };
    if (clientId) auth['client-id'] = clientId;
    const socket = io(url, {
      auth,
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
    });
    this.socket = socket;

    let hasConnectedOnce = false;
    socket.on('connect', () => {
      const isReconnect = hasConnectedOnce;
      hasConnectedOnce = true;
      this.setStatus('connected');
      for (const topic of this.handlers.keys()) {
        socket.emit(CLIENT_EVENTS.SUBSCRIBE, { topic });
      }
      if (!isReconnect || !hasRuntimeBug('reconnect-sync-skipped')) {
        for (const incidentId of this.activeIncidents) {
          socket.emit(INCIDENT_SOCKET_EVENTS.SUBSCRIBE_INCIDENT, { incidentId });
        }
      }
    });

    socket.on('connect_error', () => {
      this.setStatus('reconnecting');
      // A middleware rejection (server refusing connections) leaves the socket inactive:
      // socket.io will not retry by itself, so we re-kick it after a pause.
      if (!socket.active) {
        setTimeout(() => {
          if (this.socket === socket && !socket.connected) socket.connect();
        }, REJECTED_RETRY_MS);
      }
    });

    socket.on('disconnect', (reason: string) => {
      if (reason === 'io client disconnect') {
        this.setStatus('disconnected');
        return;
      }
      this.setStatus('reconnecting');
      // socket.io does not auto-reconnect after a server-side disconnect; we do.
      if (reason === 'io server disconnect') {
        setTimeout(() => {
          if (this.socket === socket) socket.connect();
        }, SERVER_KICK_RETRY_MS);
      }
    });

    socket.io.on('reconnect_failed', () => this.setStatus('disconnected'));

    socket.onAny((event: string, payload: unknown) => {
      const set = this.handlers.get(event);
      if (set) {
        for (const h of set) h(payload);
      }
      const evSet = this.eventHandlers.get(event);
      if (evSet) {
        for (const h of evSet) h(payload);
      }
    });
  }

  disconnect(): void {
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
    this.setStatus('disconnected');
  }

  onStatus(cb: (s: SocketStatus) => void): () => void {
    this.statusListeners.add(cb);
    return () => {
      this.statusListeners.delete(cb);
    };
  }

  /** Ref-counted: Subscribe is sent on the first handler, Unsubscribe on the last. */
  subscribe(topic: string, handler: Handler): () => void {
    let set = this.handlers.get(topic);
    if (!set) {
      set = new Set();
      this.handlers.set(topic, set);
      if (this.socket?.connected) this.socket.emit(CLIENT_EVENTS.SUBSCRIBE, { topic });
    }
    set.add(handler);
    return () => {
      const current = this.handlers.get(topic);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.handlers.delete(topic);
        if (this.socket?.connected) this.socket.emit(CLIENT_EVENTS.UNSUBSCRIBE, { topic });
      }
    };
  }

  onEvent(eventName: string, handler: Handler): () => void {
    let set = this.eventHandlers.get(eventName);
    if (!set) {
      set = new Set();
      this.eventHandlers.set(eventName, set);
    }
    set.add(handler);
    return () => {
      const current = this.eventHandlers.get(eventName);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) this.eventHandlers.delete(eventName);
    };
  }

  joinIncidentRoom(incidentId: string): () => void {
    this.activeIncidents.add(incidentId);
    if (this.socket?.connected) {
      this.socket.emit(INCIDENT_SOCKET_EVENTS.SUBSCRIBE_INCIDENT, { incidentId });
    }
    return () => {
      this.activeIncidents.delete(incidentId);
      if (this.socket?.connected) {
        this.socket.emit(INCIDENT_SOCKET_EVENTS.UNSUBSCRIBE_INCIDENT, { incidentId });
      }
    };
  }

  private setStatus(s: SocketStatus) {
    if (this.status === s) return;
    this.status = s;
    for (const l of this.statusListeners) l(s);
  }
}

export const socketClient = new SocketClient();
