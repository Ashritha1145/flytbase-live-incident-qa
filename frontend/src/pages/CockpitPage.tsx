import { Suspense, lazy, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { DEVICES_TOPIC, INCIDENT_SOCKET_EVENTS, INTERNAL_BUG_SYNC_EVENT } from '@cockpit/protocol';
import type { ChatMessage, DeviceInfo, IncidentDetail, IncidentEvent, IncidentSummary } from '@cockpit/protocol';
import { apiFetch } from '../api/client';
import { hasRuntimeBug, useRuntimeBugs } from '../bugs/runtimeBugs';
import { config } from '../config';
import { useDeviceSubscriptions } from '../hooks/useDeviceSubscriptions';
import { socketClient } from '../socket/socket-client';
import { useIncidentStore } from '../store/incident.store';
import { useTelemetryStore } from '../store/telemetry.store';
import { AlertToasts } from '../components/AlertToasts';
import { CollaborationPanel } from '../components/CollaborationPanel';
import { DeviceList } from '../components/DeviceList';
import { IncidentPanel } from '../components/IncidentPanel';
import { SocketBadge } from '../components/SocketBadge';
import { TelemetryPanel } from '../components/TelemetryPanel';

const CesiumMap = lazy(() => import('../components/CesiumMap').then((m) => ({ default: m.CesiumMap })));

export function CockpitPage() {
  const devices = useTelemetryStore((s) => s.devices);
  const setDevices = useTelemetryStore((s) => s.setDevices);
  const clientId = useIncidentStore((s) => s.clientId);
  const operatorName = useIncidentStore((s) => s.operatorName);
  const activeIncident = useIncidentStore((s) => s.activeIncident);
  const fetchIncidents = useIncidentStore((s) => s.fetchIncidents);
  const restoreActiveIncident = useIncidentStore((s) => s.restoreActiveIncident);
  const syncActiveIncident = useIncidentStore((s) => s.syncActiveIncident);
  const applyIncidentsList = useIncidentStore((s) => s.applyIncidentsList);
  const applyIncidentUpdate = useIncidentStore((s) => s.applyIncidentUpdate);
  const appendEvent = useIncidentStore((s) => s.appendEvent);
  const appendChatMessage = useIncidentStore((s) => s.appendChatMessage);
  const bugMobileOverflow = useRuntimeBugs((s) => s.active['mobile-layout-overflow'] === true);

  useEffect(() => {
    socketClient.connect(config.apiUrl, config.orgId, clientId);
    const unsubscribeBugs = socketClient.onEvent(INTERNAL_BUG_SYNC_EVENT, (payload) => {
      useRuntimeBugs.getState().setBugs(payload);
    });
    const unsubscribeDevices = socketClient.subscribe(DEVICES_TOPIC, (payload) => {
      if (Array.isArray(payload)) setDevices(payload as DeviceInfo[]);
    });
    const unsubscribeList = socketClient.onEvent(INCIDENT_SOCKET_EVENTS.INCIDENTS_LIST, (payload) => {
      const msg = payload as { incidents?: IncidentSummary[] };
      if (Array.isArray(msg?.incidents)) applyIncidentsList(msg.incidents);
    });
    const unsubscribeUpdated = socketClient.onEvent(INCIDENT_SOCKET_EVENTS.INCIDENT_UPDATED, (payload) => {
      const msg = payload as { incident?: IncidentDetail; event?: IncidentEvent | null };
      if (msg?.incident) applyIncidentUpdate(msg.incident, msg.event);
    });
    const unsubscribeEvent = socketClient.onEvent(INCIDENT_SOCKET_EVENTS.INCIDENT_EVENT, (payload) => {
      const ev = payload as IncidentEvent;
      if (ev?.id && ev?.incidentId) appendEvent(ev);
    });
    const unsubscribeChat = socketClient.onEvent(INCIDENT_SOCKET_EVENTS.INCIDENT_CHAT, (payload) => {
      const msg = payload as ChatMessage;
      if (msg?.id && msg?.incidentId) appendChatMessage(msg);
    });

    let hadDisconnect = false;
    const unsubscribeStatus = socketClient.onStatus((status) => {
      if (status === 'reconnecting' || status === 'disconnected') hadDisconnect = true;
      if (status === 'connected' && hadDisconnect) {
        hadDisconnect = false;
        void fetchIncidents();
        if (!hasRuntimeBug('reconnect-sync-skipped')) {
          void syncActiveIncident();
        }
      }
    });

    apiFetch<{ devices: DeviceInfo[] }>('/api/devices')
      .then((res) => {
        if (useTelemetryStore.getState().devices.length === 0) setDevices(res.devices);
      })
      .catch(() => undefined);

    void fetchIncidents();
    void restoreActiveIncident();

    return () => {
      unsubscribeBugs();
      unsubscribeDevices();
      unsubscribeList();
      unsubscribeUpdated();
      unsubscribeEvent();
      unsubscribeChat();
      unsubscribeStatus();
      useRuntimeBugs.getState().clear();
      socketClient.disconnect();
    };
  }, [
    clientId,
    setDevices,
    fetchIncidents,
    restoreActiveIncident,
    syncActiveIncident,
    applyIncidentsList,
    applyIncidentUpdate,
    appendEvent,
    appendChatMessage,
  ]);

  useEffect(() => {
    if (!activeIncident?.id) return;
    return socketClient.joinIncidentRoom(activeIncident.id);
  }, [activeIncident?.id]);

  useDeviceSubscriptions(devices, config.orgId);

  return (
    <div className={`cockpit ${activeIncident ? 'cockpit-with-right' : ''} ${bugMobileOverflow ? 'cockpit-bug-overflow' : ''}`}>
      <header className="cockpit-top">
        <div className="top-left">
          <div className="brand">FlytBase Live Incident Response</div>
          {activeIncident && (
            <span className={`pill pill-inc-${activeIncident.status}`}>
              {activeIncident.title} · {activeIncident.status}
            </span>
          )}
        </div>
        <div className="top-right">
          {operatorName.trim() && <span className="operator-chip">{operatorName.trim()}</span>}
          <SocketBadge />
          <Link className="dashboard-link" to="/qa" data-testid="nav-qa-link">
            QA Dashboard
          </Link>
          <a className="dashboard-link" href={`${config.apiUrl}/dashboard`} target="_blank" rel="noreferrer">
            Control panel →
          </a>
        </div>
      </header>
      <aside className="cockpit-left">
        <IncidentPanel />
        <DeviceList />
        <TelemetryPanel />
      </aside>
      <main className="cockpit-map">
        <Suspense fallback={<div className="map-loading">Loading map…</div>}>
          <CesiumMap />
        </Suspense>
      </main>
      <CollaborationPanel />
      <AlertToasts />
    </div>
  );
}
