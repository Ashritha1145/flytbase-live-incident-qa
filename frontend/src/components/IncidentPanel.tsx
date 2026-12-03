import { useEffect, useState } from 'react';
import type { ParticipantRole } from '@cockpit/protocol';
import { useRuntimeBugs } from '../bugs/runtimeBugs';
import { useIncidentStore } from '../store/incident.store';
import {
  TESTIDS,
  incidentJoinBtnTestId,
  incidentOpenBtnTestId,
  incidentRowTestId,
  markerRemoveBtnTestId,
  markerRowTestId,
  participantRowTestId,
} from '../testids';

function fmtTime(ts: number | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function IncidentPanel() {
  const clientId = useIncidentStore((s) => s.clientId);
  const operatorName = useIncidentStore((s) => s.operatorName);
  const operatorRole = useIncidentStore((s) => s.operatorRole);
  const incidents = useIncidentStore((s) => s.incidents);
  const activeIncident = useIncidentStore((s) => s.activeIncident);
  const loading = useIncidentStore((s) => s.loading);
  const error = useIncidentStore((s) => s.error);

  const setOperatorName = useIncidentStore((s) => s.setOperatorName);
  const setOperatorRole = useIncidentStore((s) => s.setOperatorRole);
  const clearError = useIncidentStore((s) => s.clearError);
  const createIncident = useIncidentStore((s) => s.createIncident);
  const openIncident = useIncidentStore((s) => s.openIncident);
  const joinIncident = useIncidentStore((s) => s.joinIncident);
  const bugDuplicateJoin = useRuntimeBugs((s) => s.active['duplicate-join-allowed'] === true);
  const startIncident = useIncidentStore((s) => s.startIncident);
  const leaveIncident = useIncidentStore((s) => s.leaveIncident);
  const endIncident = useIncidentStore((s) => s.endIncident);
  const closeActiveView = useIncidentStore((s) => s.closeActiveView);
  const operatorLocation = useIncidentStore((s) => s.operatorLocation);
  const updateMyLocation = useIncidentStore((s) => s.updateMyLocation);
  const removeMarker = useIncidentStore((s) => s.removeMarker);
  const panToCoordinate = useIncidentStore((s) => s.panToCoordinate);

  const [title, setTitle] = useState('');
  const [locationName, setLocationName] = useState('');
  const [latInput, setLatInput] = useState(String(operatorLocation?.latitude ?? 18.5613));
  const [lonInput, setLonInput] = useState(String(operatorLocation?.longitude ?? 73.6944));

  useEffect(() => {
    if (operatorLocation) {
      setLatInput(operatorLocation.latitude.toFixed(6));
      setLonInput(operatorLocation.longitude.toFixed(6));
    }
  }, [operatorLocation]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const created = await createIncident({ title, locationName });
    if (created) {
      setTitle('');
      setLocationName('');
    }
  };

  if (activeIncident) {
    const activeParticipants = activeIncident.participants.filter((p) => p.leftAt === null);
    const leftParticipants = activeIncident.participants.filter((p) => p.leftAt !== null);
    const selfActive = activeParticipants.find((p) => p.clientId === clientId);
    const isEnded = activeIncident.status === 'ended';

    return (
      <section className="panel incident-panel">
        <div className="panel-title">
          <span>Incident</span>
          <button
            type="button"
            className="btn-ghost btn-small"
            data-testid={TESTIDS.incidentBackBtn}
            onClick={closeActiveView}
          >
            All incidents
          </button>
        </div>

        <div className="incident-summary-head">
          <div className="incident-title-row">
            <strong data-testid={TESTIDS.incidentActiveTitle}>{activeIncident.title}</strong>
            <span data-testid={TESTIDS.incidentStatus} className={`pill pill-inc-${activeIncident.status}`}>
              {activeIncident.status}
            </span>
          </div>
          <div className="incident-meta">
            <span>{activeIncident.id}</span>
            {activeIncident.locationName && <span>· {activeIncident.locationName}</span>}
            {activeIncident.startedAt && <span>· Started {fmtTime(activeIncident.startedAt)}</span>}
          </div>
        </div>

        {error && (
          <div className="incident-error" data-testid={TESTIDS.incidentError} role="alert">
            <span>{error}</span>
            <button type="button" className="toast-close" onClick={clearError} aria-label="Dismiss error">
              ×
            </button>
          </div>
        )}

        {!selfActive && !isEnded && (
          <div className="incident-identity-inline">
            <input
              type="text"
              className="input"
              placeholder="Your operator name"
              value={operatorName}
              onChange={(e) => setOperatorName(e.target.value)}
              data-testid={TESTIDS.operatorNameInput}
            />
          </div>
        )}

        <div className="incident-actions">
          {activeIncident.status === 'draft' && (
            <button
              type="button"
              className="btn btn-primary btn-small"
              data-testid={TESTIDS.incidentStartBtn}
              disabled={loading.start}
              onClick={() => void startIncident(activeIncident.id)}
            >
              {loading.start ? 'Starting…' : 'Start incident'}
            </button>
          )}
          {!isEnded && !selfActive && (
            <button
              type="button"
              className="btn btn-primary btn-small"
              data-testid={TESTIDS.incidentJoinBtn}
              disabled={loading.joinId !== null}
              onClick={() => void joinIncident(activeIncident.id)}
            >
              {loading.joinId === activeIncident.id ? 'Joining…' : 'Join incident'}
            </button>
          )}
          {!isEnded && selfActive && (
            <button
              type="button"
              className="btn btn-small"
              data-testid={TESTIDS.incidentLeaveBtn}
              disabled={loading.leave}
              onClick={() => void leaveIncident(activeIncident.id)}
            >
              {loading.leave ? 'Leaving…' : 'Leave'}
            </button>
          )}
          {!isEnded && (
            <button
              type="button"
              className="btn btn-danger btn-small"
              data-testid={TESTIDS.incidentEndBtn}
              disabled={loading.end}
              onClick={() => void endIncident(activeIncident.id)}
            >
              {loading.end ? 'Ending…' : 'End incident'}
            </button>
          )}
        </div>

        {isEnded && (
          <div className="incident-closed-note">
            Incident ended at {fmtTime(activeIncident.endedAt)}. Read-only review mode.
          </div>
        )}

        <div className="participants-block">
          <div className="participants-heading">
            Active participants ({activeParticipants.length})
          </div>
          <ul className="participant-list" data-testid={TESTIDS.participantList}>
            {activeParticipants.map((p) => (
              <li
                key={p.participantId}
                data-testid={participantRowTestId(p.participantId)}
                className={`participant-row ${p.clientId === clientId ? 'self' : ''} ${p.location ? 'clickable' : ''}`}
                onClick={() => {
                  if (p.location) panToCoordinate(p.location.latitude, p.location.longitude);
                }}
              >
                <span className={`presence-dot ${p.connected ? 'online' : 'offline'}`} title={p.connected ? 'connected' : 'offline'} />
                <div className="participant-main">
                  <span className="participant-name">
                    {p.name}
                    {p.clientId === clientId ? ' (You)' : ''}
                  </span>
                  <span className="participant-sub">
                    {p.participantId} · {p.role}
                    {p.location ? ` · ${p.location.latitude.toFixed(4)}, ${p.location.longitude.toFixed(4)}` : ''}
                  </span>
                </div>
              </li>
            ))}
            {activeParticipants.length === 0 && (
              <li className="muted participant-empty">No active participants</li>
            )}
          </ul>
          {leftParticipants.length > 0 && (
            <div className="participants-left-note">
              Departed ({leftParticipants.length}): {leftParticipants.map((p) => p.name).join(', ')}
            </div>
          )}
        </div>

        {selfActive && !isEnded && (
          <div className="participants-block">
            <div className="participants-heading" data-testid={TESTIDS.myLocationCoords}>
              My location ({operatorLocation ? `${operatorLocation.latitude.toFixed(4)}, ${operatorLocation.longitude.toFixed(4)}` : 'unset'})
            </div>
            <div className="location-editor">
              <input
                type="number"
                step="0.0001"
                className="input"
                aria-label="My latitude"
                value={latInput}
                onChange={(e) => setLatInput(e.target.value)}
                data-testid={TESTIDS.myLocationLatInput}
              />
              <input
                type="number"
                step="0.0001"
                className="input"
                aria-label="My longitude"
                value={lonInput}
                onChange={(e) => setLonInput(e.target.value)}
                data-testid={TESTIDS.myLocationLonInput}
              />
              <button
                type="button"
                className="btn btn-small"
                data-testid={TESTIDS.myLocationSaveBtn}
                onClick={() => {
                  const lat = Number(latInput);
                  const lon = Number(lonInput);
                  if (Number.isFinite(lat) && Number.isFinite(lon)) void updateMyLocation(lat, lon);
                }}
              >
                Update
              </button>
            </div>
          </div>
        )}

        <div className="participants-block">
          <div className="participants-heading">Shared markers ({activeIncident.markers?.length ?? 0})</div>
          <ul className="marker-list" data-testid={TESTIDS.markerList}>
            {(activeIncident.markers ?? []).map((m) => (
              <li key={m.id} data-testid={markerRowTestId(m.id)} className="marker-row">
                <div
                  className="marker-info"
                  onClick={() => panToCoordinate(m.latitude, m.longitude)}
                  title="Pan map to marker"
                >
                  <span className={`marker-kind-tag kind-${m.kind}`}>{m.kind}</span>
                  <span className="marker-label">{m.label}</span>
                  <span className="participant-sub">
                    {m.createdByName} · {m.latitude.toFixed(4)}, {m.longitude.toFixed(4)}
                  </span>
                </div>
                {selfActive && !isEnded && (
                  <button
                    type="button"
                    className="btn-ghost btn-small"
                    data-testid={markerRemoveBtnTestId(m.id)}
                    onClick={() => void removeMarker(m.id)}
                    aria-label={`Remove ${m.label}`}
                  >
                    ×
                  </button>
                )}
              </li>
            ))}
            {(activeIncident.markers ?? []).length === 0 && (
              <li className="muted participant-empty">No markers placed yet</li>
            )}
          </ul>
        </div>
      </section>
    );
  }

  return (
    <section className="panel incident-panel">
      <div className="panel-title">
        <span>Incident Command</span>
        {loading.list && <span className="muted">Syncing…</span>}
      </div>

      {error && (
        <div className="incident-error" data-testid={TESTIDS.incidentError} role="alert">
          <span>{error}</span>
          <button type="button" className="toast-close" onClick={clearError} aria-label="Dismiss error">
            ×
          </button>
        </div>
      )}

      <div className="incident-form-group">
        <label className="field-label">
          Operator identity
          <div className="identity-row">
            <input
              type="text"
              className="input"
              placeholder="Operator name"
              value={operatorName}
              onChange={(e) => setOperatorName(e.target.value)}
              data-testid={TESTIDS.operatorNameInput}
            />
            <select
              className="input select-role"
              value={operatorRole}
              onChange={(e) => setOperatorRole(e.target.value as ParticipantRole)}
              data-testid={TESTIDS.operatorRoleSelect}
              aria-label="Operator role"
            >
              <option value="commander">Commander</option>
              <option value="operator">Operator</option>
              <option value="observer">Observer</option>
            </select>
          </div>
        </label>
      </div>

      <form className="incident-create-form" onSubmit={(e) => void handleCreate(e)}>
        <input
          type="text"
          className="input"
          placeholder="New incident title (e.g. Plant Fire)"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          data-testid={TESTIDS.incidentTitleInput}
        />
        <input
          type="text"
          className="input"
          placeholder="Location / Sector (optional)"
          value={locationName}
          onChange={(e) => setLocationName(e.target.value)}
          data-testid={TESTIDS.incidentLocationInput}
        />
        <button
          type="submit"
          className="btn btn-primary btn-small"
          disabled={loading.create}
          data-testid={TESTIDS.incidentCreateBtn}
        >
          {loading.create ? 'Creating…' : 'Create incident'}
        </button>
      </form>

      <div className="participants-block">
        <div className="participants-heading">Incidents ({incidents.length})</div>
        <ul className="incident-list" data-testid={TESTIDS.incidentList}>
          {incidents.map((inc) => (
            <li key={inc.id} data-testid={incidentRowTestId(inc.id)} className="incident-row">
              <div className="incident-row-top">
                <span className="incident-row-title">{inc.title}</span>
                <span className={`pill pill-inc-${inc.status}`}>{inc.status}</span>
              </div>
              <div className="incident-row-meta">
                <span>{inc.activeParticipantCount} active</span>
                {inc.locationName && <span>· {inc.locationName}</span>}
                <span>· {inc.id}</span>
              </div>
              <div className="incident-row-actions">
                {inc.status !== 'ended' && (
                  <button
                    type="button"
                    className="btn btn-primary btn-small"
                    data-testid={incidentJoinBtnTestId(inc.id)}
                    disabled={!bugDuplicateJoin && loading.joinId !== null}
                    onClick={() => void joinIncident(inc.id)}
                  >
                    {loading.joinId === inc.id ? 'Joining…' : 'Join'}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-small"
                  data-testid={incidentOpenBtnTestId(inc.id)}
                  disabled={loading.open}
                  onClick={() => void openIncident(inc.id)}
                >
                  {inc.status === 'ended' ? 'Review' : 'Open'}
                </button>
              </div>
            </li>
          ))}
          {incidents.length === 0 && !loading.list && (
            <li className="muted participant-empty">No incidents yet — create one above</li>
          )}
        </ul>
      </div>
    </section>
  );
}
