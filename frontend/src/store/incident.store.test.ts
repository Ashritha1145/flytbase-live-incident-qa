import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IncidentDetail } from '@cockpit/protocol';
import { useIncidentStore } from './incident.store';

const apiFetchMock = vi.fn();
vi.mock('../api/client', () => ({
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
}));

const sampleIncident = (overrides: Partial<IncidentDetail> = {}): IncidentDetail => ({
  id: 'inc-1',
  title: 'Plant Fire',
  status: 'draft',
  createdAt: 1000,
  startedAt: null,
  endedAt: null,
  createdByClientId: 'op-1',
  createdByName: 'Alice',
  participants: [
    {
      participantId: 'p-1',
      clientId: 'op-1',
      name: 'Alice',
      role: 'commander',
      connected: true,
      joinedAt: 1000,
      leftAt: null,
    },
  ],
  markers: [],
  annotations: [],
  pointers: [],
  messages: [],
  seq: 2,
  ...overrides,
});

describe('incident store', () => {
  beforeEach(() => {
    apiFetchMock.mockReset();
    useIncidentStore.getState().reset();
    useIncidentStore.getState().setOperatorName('Alice');
  });

  it('validates title and operator name before calling API', async () => {
    const emptyTitle = await useIncidentStore.getState().createIncident({ title: '  ' });
    expect(emptyTitle).toBeNull();
    expect(useIncidentStore.getState().error).toMatch(/title/i);
    expect(apiFetchMock).not.toHaveBeenCalled();

    useIncidentStore.getState().setOperatorName('  ');
    const emptyName = await useIncidentStore.getState().createIncident({ title: 'Fire' });
    expect(emptyName).toBeNull();
    expect(useIncidentStore.getState().error).toMatch(/operator name/i);
  });

  it('prevents concurrent duplicate join calls while request is in flight', async () => {
    let resolveJoin!: (v: unknown) => void;
    apiFetchMock.mockImplementation((path: string) => {
      if (path.endsWith('/join')) {
        return new Promise((r) => {
          resolveJoin = r;
        });
      }
      return Promise.resolve({ incidents: [] });
    });

    const p1 = useIncidentStore.getState().joinIncident('inc-1');
    expect(useIncidentStore.getState().loading.joinId).toBe('inc-1');

    const p2 = useIncidentStore.getState().joinIncident('inc-1');
    expect(await p2).toBe(false);
    expect(apiFetchMock).toHaveBeenCalledTimes(1);

    resolveJoin({ incident: sampleIncident() });
    expect(await p1).toBe(true);
    expect(useIncidentStore.getState().loading.joinId).toBeNull();
  });

  it('transitions incident status across start, leave, and end', async () => {
    apiFetchMock.mockImplementation((path: string) => {
      if (path.endsWith('/start')) return Promise.resolve({ incident: sampleIncident({ status: 'active', startedAt: 2000 }) });
      if (path.endsWith('/leave')) return Promise.resolve({ incident: sampleIncident({ participants: [] }) });
      if (path.endsWith('/end')) return Promise.resolve({ incident: sampleIncident({ status: 'ended', endedAt: 3000 }) });
      return Promise.resolve({ incidents: [] });
    });

    expect(await useIncidentStore.getState().startIncident('inc-1')).toBe(true);
    expect(useIncidentStore.getState().activeIncident?.status).toBe('active');

    expect(await useIncidentStore.getState().leaveIncident('inc-1')).toBe(true);
    expect(useIncidentStore.getState().activeIncident?.participants).toHaveLength(0);

    expect(await useIncidentStore.getState().endIncident('inc-1')).toBe(true);
    expect(useIncidentStore.getState().activeIncident?.status).toBe('ended');
  });

  it('updates participant location and adds/removes shared operational markers', async () => {
    const myClientId = useIncidentStore.getState().clientId;
    useIncidentStore.getState().applyIncidentUpdate(
      sampleIncident({
        status: 'active',
        participants: [
          {
            participantId: 'p-1',
            clientId: myClientId,
            name: 'Alice',
            role: 'commander',
            connected: true,
            joinedAt: 1000,
            leftAt: null,
          },
        ],
      }),
    );
    // Open incident into store via openIncident mock
    apiFetchMock.mockResolvedValueOnce({
      incident: sampleIncident({
        status: 'active',
        participants: [
          {
            participantId: 'p-1',
            clientId: myClientId,
            name: 'Alice',
            role: 'commander',
            connected: true,
            joinedAt: 1000,
            leftAt: null,
          },
        ],
      }),
    });
    await useIncidentStore.getState().openIncident('inc-1');

    apiFetchMock.mockResolvedValueOnce({
      incident: sampleIncident({
        status: 'active',
        participants: [
          {
            participantId: 'p-1',
            clientId: myClientId,
            name: 'Alice',
            role: 'commander',
            connected: true,
            location: { latitude: 18.562, longitude: 73.695, updatedAt: 2000 },
            joinedAt: 1000,
            leftAt: null,
          },
        ],
      }),
    });
    expect(await useIncidentStore.getState().updateMyLocation(18.562, 73.695)).toBe(true);
    expect(useIncidentStore.getState().operatorLocation?.latitude).toBe(18.562);

    apiFetchMock.mockResolvedValueOnce({
      incident: sampleIncident({
        status: 'active',
        markers: [
          {
            id: 'm-1',
            incidentId: 'inc-1',
            kind: 'hazard',
            label: 'Fire',
            latitude: 18.563,
            longitude: 73.696,
            createdByParticipantId: 'p-1',
            createdByName: 'Alice',
            createdAt: 2100,
          },
        ],
      }),
    });
    expect(
      await useIncidentStore.getState().addMarker({ kind: 'hazard', label: 'Fire', latitude: 18.563, longitude: 73.696 }),
    ).toBe(true);
    expect(useIncidentStore.getState().activeIncident?.markers).toHaveLength(1);

    apiFetchMock.mockResolvedValueOnce({ incident: sampleIncident({ status: 'active', markers: [] }) });
    expect(await useIncidentStore.getState().removeMarker('m-1')).toBe(true);
    expect(useIncidentStore.getState().activeIncident?.markers).toHaveLength(0);
  });
});
