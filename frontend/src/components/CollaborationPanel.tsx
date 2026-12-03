import { useState } from 'react';
import type { IncidentEvent } from '@cockpit/protocol';
import { useIncidentStore } from '../store/incident.store';
import { useTelemetryStore } from '../store/telemetry.store';
import { TESTIDS } from '../testids';

type PanelTab = 'collab' | 'history';
type HistoryFilter = 'all' | 'lifecycle' | 'participants' | 'drones' | 'collaboration' | 'chat';

function fmtTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function matchesFilter(ev: IncidentEvent, filter: HistoryFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'lifecycle') {
    return ev.type === 'incident_created' || ev.type === 'incident_started' || ev.type === 'incident_ended';
  }
  if (filter === 'participants') {
    return (
      ev.type === 'participant_joined' ||
      ev.type === 'participant_left' ||
      ev.type === 'participant_connected' ||
      ev.type === 'participant_disconnected' ||
      ev.type === 'participant_location_updated'
    );
  }
  if (filter === 'drones') {
    return ev.type === 'drone_command' || ev.type === 'drone_status_changed' || ev.type === 'drone_alert';
  }
  if (filter === 'collaboration') {
    return (
      ev.type === 'marker_added' ||
      ev.type === 'marker_removed' ||
      ev.type === 'annotation_added' ||
      ev.type === 'map_pointed'
    );
  }
  return ev.type === 'chat_message';
}

function describeEvent(ev: IncidentEvent): string {
  const p = ev.payload ?? {};
  switch (ev.type) {
    case 'incident_created':
      return `Created incident "${String(p.title ?? '')}"`;
    case 'incident_started':
      return 'Started incident';
    case 'incident_ended':
      return 'Ended incident';
    case 'participant_joined':
      return `Joined as ${String(p.role ?? 'operator')}`;
    case 'participant_left':
      return 'Left incident';
    case 'participant_connected':
      return 'Reconnected';
    case 'participant_disconnected':
      return 'Disconnected';
    case 'participant_location_updated':
      return `Updated position (${Number(p.latitude).toFixed(4)}, ${Number(p.longitude).toFixed(4)})`;
    case 'marker_added':
      return `Placed [${String(p.kind ?? '').toUpperCase()}] marker "${String(p.label ?? '')}"`;
    case 'marker_removed':
      return `Removed marker "${String(p.label ?? '')}"`;
    case 'map_pointed':
      return `Pointed at map (${Number(p.latitude).toFixed(4)}, ${Number(p.longitude).toFixed(4)})`;
    case 'annotation_added':
      return `Annotated${p.deviceId ? ` [${String(p.deviceId)}]` : ''}: ${String(p.text ?? '')}`;
    case 'chat_message':
      return p.targetName ? `[Direct to ${String(p.targetName)}] ${String(p.text ?? '')}` : String(p.text ?? '');
    case 'drone_command':
    case 'drone_status_changed':
    case 'drone_alert':
      return String(p.summary ?? ev.type);
    default:
      return ev.type;
  }
}

export function CollaborationPanel() {
  const activeIncident = useIncidentStore((s) => s.activeIncident);
  const events = useIncidentStore((s) => s.events);
  const clientId = useIncidentStore((s) => s.clientId);
  const loading = useIncidentStore((s) => s.loading);
  const addAnnotation = useIncidentStore((s) => s.addAnnotation);
  const sendChat = useIncidentStore((s) => s.sendChat);
  const panToCoordinate = useIncidentStore((s) => s.panToCoordinate);

  const selectedDeviceId = useTelemetryStore((s) => s.selectedDeviceId);
  const telemetryData = useTelemetryStore((s) => s.data);

  const [tab, setTab] = useState<PanelTab>('collab');
  const [annotationText, setAnnotationText] = useState('');
  const [attachDrone, setAttachDrone] = useState(true);
  const [chatText, setChatText] = useState('');
  const [targetParticipantId, setTargetParticipantId] = useState('');
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all');

  if (!activeIncident) return null;

  const isEnded = activeIncident.status === 'ended';
  const selfActive = activeIncident.participants.find((p) => p.clientId === clientId && p.leftAt === null);
  const canCollaborate = !!selfActive && !isEnded;
  const otherActiveParticipants = activeIncident.participants.filter(
    (p) => p.leftAt === null && p.clientId !== clientId,
  );

  const handleAddAnnotation = async (e: React.FormEvent) => {
    e.preventDefault();
    const selectedPos = selectedDeviceId ? telemetryData[selectedDeviceId]?.global_position?.position : undefined;
    const ok = await addAnnotation({
      text: annotationText,
      deviceId: attachDrone && selectedDeviceId ? selectedDeviceId : undefined,
      latitude: attachDrone && selectedPos ? selectedPos.latitude : undefined,
      longitude: attachDrone && selectedPos ? selectedPos.longitude : undefined,
    });
    if (ok) setAnnotationText('');
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await sendChat({
      text: chatText,
      targetParticipantId: targetParticipantId || undefined,
    });
    if (ok) setChatText('');
  };

  const filteredEvents = events.filter((e) => matchesFilter(e, historyFilter));
  const messages = activeIncident.messages ?? [];
  const annotations = activeIncident.annotations ?? [];

  return (
    <aside className="cockpit-right">
      <div className="right-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'collab'}
          className={`right-tab ${tab === 'collab' ? 'active' : ''}`}
          data-testid={TESTIDS.tabCollab}
          onClick={() => setTab('collab')}
        >
          Collab ({messages.length + annotations.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'history'}
          className={`right-tab ${tab === 'history' ? 'active' : ''}`}
          data-testid={TESTIDS.tabHistory}
          onClick={() => setTab('history')}
        >
          History ({events.length})
        </button>
      </div>

      {tab === 'collab' ? (
        <div className="right-content">
          <section className="panel collab-section">
            <h2>Shared Annotations ({annotations.length})</h2>
            {canCollaborate && (
              <form className="collab-form" onSubmit={(e) => void handleAddAnnotation(e)}>
                <input
                  type="text"
                  className="input"
                  placeholder="Add shared operational note..."
                  value={annotationText}
                  onChange={(e) => setAnnotationText(e.target.value)}
                  data-testid={TESTIDS.annotationInput}
                />
                <div className="collab-form-row">
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={attachDrone}
                      onChange={(e) => setAttachDrone(e.target.checked)}
                      data-testid={TESTIDS.annotationAttachDrone}
                    />
                    <span>Attach {selectedDeviceId ?? 'drone'}</span>
                  </label>
                  <button
                    type="submit"
                    className="btn btn-primary btn-small"
                    disabled={loading.annotation}
                    data-testid={TESTIDS.annotationSubmitBtn}
                  >
                    {loading.annotation ? 'Saving…' : 'Annotate'}
                  </button>
                </div>
              </form>
            )}
            <ul className="collab-list" data-testid={TESTIDS.annotationList}>
              {annotations.map((ann) => (
                <li
                  key={ann.id}
                  className={`collab-item ${ann.latitude !== undefined ? 'clickable' : ''}`}
                  onClick={() => {
                    if (ann.latitude !== undefined && ann.longitude !== undefined) {
                      panToCoordinate(ann.latitude, ann.longitude);
                    }
                  }}
                >
                  <div className="collab-item-head">
                    <strong>{ann.createdByName}</strong>
                    {ann.deviceId && <span className="pill">{ann.deviceId}</span>}
                    <span className="muted">{fmtTime(ann.createdAt)}</span>
                  </div>
                  <div className="collab-item-body">{ann.text}</div>
                </li>
              ))}
              {annotations.length === 0 && <li className="muted participant-empty">No shared annotations yet</li>}
            </ul>
          </section>

          <section className="panel collab-section chat-section">
            <h2>Incident Chat ({messages.length})</h2>
            <ul className="collab-list chat-messages" data-testid={TESTIDS.chatList}>
              {messages.map((m) => {
                const isDirect = !!m.targetParticipantId;
                return (
                  <li key={m.id} className={`collab-item ${isDirect ? 'chat-direct' : ''}`}>
                    <div className="collab-item-head">
                      <strong>{m.senderName}</strong>
                      {isDirect && <span className="pill pill-direct">Direct → {m.targetName}</span>}
                      <span className="muted">{fmtTime(m.timestamp)}</span>
                    </div>
                    <div className="collab-item-body">{m.text}</div>
                  </li>
                );
              })}
              {messages.length === 0 && <li className="muted participant-empty">No messages yet</li>}
            </ul>

            {canCollaborate && (
              <form className="collab-form" onSubmit={(e) => void handleSendChat(e)}>
                <select
                  className="input"
                  value={targetParticipantId}
                  onChange={(e) => setTargetParticipantId(e.target.value)}
                  data-testid={TESTIDS.chatTargetSelect}
                  aria-label="Chat recipient"
                >
                  <option value="">Everyone (General chat)</option>
                  {otherActiveParticipants.map((p) => (
                    <option key={p.participantId} value={p.participantId}>
                      Direct to {p.name} ({p.role})
                    </option>
                  ))}
                </select>
                <div className="identity-row">
                  <input
                    type="text"
                    className="input"
                    placeholder="Send message..."
                    value={chatText}
                    onChange={(e) => setChatText(e.target.value)}
                    data-testid={TESTIDS.chatInput}
                  />
                  <button
                    type="submit"
                    className="btn btn-primary btn-small"
                    disabled={loading.chat}
                    data-testid={TESTIDS.chatSendBtn}
                  >
                    Send
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>
      ) : (
        <div className="right-content">
          <section className="panel collab-section history-section">
            <div className="panel-title">
              <span>Event Timeline</span>
              <select
                className="input select-role"
                value={historyFilter}
                onChange={(e) => setHistoryFilter(e.target.value as HistoryFilter)}
                data-testid={TESTIDS.historyFilterSelect}
                aria-label="Filter history events"
              >
                <option value="all">All events</option>
                <option value="lifecycle">Lifecycle</option>
                <option value="participants">Participants</option>
                <option value="drones">Drones</option>
                <option value="collaboration">Markers & Notes</option>
                <option value="chat">Chat</option>
              </select>
            </div>

            <ul className="collab-list history-list" data-testid={TESTIDS.historyList}>
              {filteredEvents.map((ev) => (
                <li key={ev.id} className="history-item" data-event-seq={ev.seq} data-event-type={ev.type}>
                  <div className="collab-item-head">
                    <span className="history-seq">#{ev.seq}</span>
                    <strong>{ev.actorName}</strong>
                    <span className="muted">{fmtTime(ev.timestamp)}</span>
                  </div>
                  <div className="collab-item-body">{describeEvent(ev)}</div>
                </li>
              ))}
              {filteredEvents.length === 0 && <li className="muted participant-empty">No matching events</li>}
            </ul>
          </section>
        </div>
      )}
    </aside>
  );
}
