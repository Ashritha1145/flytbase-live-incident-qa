import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IncidentDetail } from '@cockpit/protocol';
import { IncidentPanel } from './IncidentPanel';
import { useIncidentStore } from '../store/incident.store';
import { TESTIDS, incidentJoinBtnTestId } from '../testids';

const apiFetchMock = vi.fn();
vi.mock('../api/client', () => ({
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
}));

const activeInc: IncidentDetail = {
  id: 'inc-abc',
  title: 'Chemical Spill',
  locationName: 'Dock 2',
  status: 'draft',
  createdAt: 1000,
  startedAt: null,
  endedAt: null,
  createdByClientId: 'other',
  createdByName: 'Lead',
  participants: [
    {
      participantId: 'p-lead',
      clientId: 'other',
      name: 'Lead',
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
};

describe('IncidentPanel', () => {
  beforeEach(() => {
    apiFetchMock.mockReset();
    useIncidentStore.getState().reset();
    useIncidentStore.getState().setOperatorName('Operator 1');
  });

  it('disables Join while joining and renders participants once joined', async () => {
    useIncidentStore.getState().applyIncidentsList([
      {
        id: 'inc-abc',
        title: 'Chemical Spill',
        locationName: 'Dock 2',
        status: 'draft',
        createdAt: 1000,
        startedAt: null,
        endedAt: null,
        createdByName: 'Lead',
        activeParticipantCount: 1,
        totalParticipantCount: 1,
        eventCount: 2,
      },
    ]);

    let resolveJoin!: (v: unknown) => void;
    apiFetchMock.mockImplementation((path: string) => {
      if (path.endsWith('/join')) {
        return new Promise((r) => {
          resolveJoin = r;
        });
      }
      return Promise.resolve({ incidents: [] });
    });

    render(<IncidentPanel />);
    const joinBtn = screen.getByTestId(incidentJoinBtnTestId('inc-abc'));
    fireEvent.click(joinBtn);
    expect(joinBtn).toBeDisabled();

    const myClientId = useIncidentStore.getState().clientId;
    resolveJoin({
      incident: {
        ...activeInc,
        participants: [
          ...activeInc.participants,
          {
            participantId: 'p-self',
            clientId: myClientId,
            name: 'Operator 1',
            role: 'operator',
            connected: true,
            joinedAt: 1500,
            leftAt: null,
          },
        ],
      },
    });

    await waitFor(() => {
      expect(screen.getByTestId(TESTIDS.incidentActiveTitle)).toHaveTextContent('Chemical Spill');
    });
    expect(screen.getByTestId(TESTIDS.participantList)).toHaveTextContent('Operator 1 (You)');
    expect(screen.getByTestId(TESTIDS.incidentStartBtn)).toBeInTheDocument();
    expect(screen.getByTestId(TESTIDS.incidentLeaveBtn)).toBeInTheDocument();
    expect(screen.getByTestId(TESTIDS.incidentEndBtn)).toBeInTheDocument();
  });
});
