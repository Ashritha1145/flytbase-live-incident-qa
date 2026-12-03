import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { IncidentDetail, IncidentEvent } from '@cockpit/protocol';
import { CollaborationPanel } from './CollaborationPanel';
import { useIncidentStore } from '../store/incident.store';
import { TESTIDS } from '../testids';

const apiFetchMock = vi.fn();
vi.mock('../api/client', () => ({
  apiFetch: (...args: unknown[]) => apiFetchMock(...args),
}));

function setupActiveIncident(status: IncidentDetail['status'] = 'active'): IncidentDetail {
  const clientId = useIncidentStore.getState().clientId;
  return {
    id: 'inc-collab',
    title: 'Port Fire',
    status,
    createdAt: 1000,
    startedAt: 1100,
    endedAt: status === 'ended' ? 5000 : null,
    createdByClientId: clientId,
    createdByName: 'Alice',
    participants: [
      {
        participantId: 'p-alice',
        clientId,
        name: 'Alice',
        role: 'commander',
        connected: true,
        joinedAt: 1000,
        leftAt: null,
      },
      {
        participantId: 'p-bob',
        clientId: 'op-bob',
        name: 'Bob',
        role: 'operator',
        connected: true,
        joinedAt: 1050,
        leftAt: null,
      },
    ],
    markers: [],
    annotations: [],
    pointers: [],
    messages: [],
    seq: 3,
  };
}

describe('CollaborationPanel', () => {
  beforeEach(() => {
    apiFetchMock.mockReset();
    useIncidentStore.getState().reset();
    useIncidentStore.getState().setOperatorName('Alice');
  });

  it('sends chat/annotations, deduplicates events, and supports history filtering', async () => {
    const inc = setupActiveIncident('active');
    const events: IncidentEvent[] = [
      { id: 'e1', seq: 1, incidentId: inc.id, type: 'incident_created', actorId: 'p-alice', actorName: 'Alice', timestamp: 1000, payload: { title: 'Port Fire' } },
      { id: 'e2', seq: 2, incidentId: inc.id, type: 'drone_alert', actorId: 'drone-1', actorName: 'drone-1', timestamp: 2000, payload: { summary: 'Drone 1 takeoff' } },
    ];
    apiFetchMock.mockResolvedValueOnce({ incident: inc, events });
    await useIncidentStore.getState().openIncident(inc.id);

    render(<CollaborationPanel />);

    // Duplicate event delivery must not create duplicate entries
    act(() => {
      useIncidentStore.getState().appendEvent(events[1]);
      useIncidentStore.getState().appendChatMessage({
        id: 'msg-1',
        incidentId: inc.id,
        senderParticipantId: 'p-bob',
        senderClientId: 'op-bob',
        senderName: 'Bob',
        text: 'Staging at dock 1',
        timestamp: 2500,
      });
      useIncidentStore.getState().appendChatMessage({
        id: 'msg-1',
        incidentId: inc.id,
        senderParticipantId: 'p-bob',
        senderClientId: 'op-bob',
        senderName: 'Bob',
        text: 'Staging at dock 1',
        timestamp: 2500,
      });
    });

    expect(screen.getByTestId(TESTIDS.chatList).children).toHaveLength(1);

    // Send targeted DM
    apiFetchMock.mockResolvedValueOnce({
      incident: inc,
      message: {
        id: 'msg-2',
        incidentId: inc.id,
        senderParticipantId: 'p-alice',
        senderClientId: useIncidentStore.getState().clientId,
        senderName: 'Alice',
        targetParticipantId: 'p-bob',
        targetClientId: 'op-bob',
        targetName: 'Bob',
        text: 'Watch east sector',
        timestamp: 2600,
      },
      event: {
        id: 'e3',
        seq: 3,
        incidentId: inc.id,
        type: 'chat_message',
        actorId: 'p-alice',
        actorName: 'Alice',
        timestamp: 2600,
        payload: { text: 'Watch east sector', targetName: 'Bob', targetParticipantId: 'p-bob' },
      },
    });

    fireEvent.change(screen.getByTestId(TESTIDS.chatTargetSelect), { target: { value: 'p-bob' } });
    fireEvent.change(screen.getByTestId(TESTIDS.chatInput), { target: { value: 'Watch east sector' } });
    fireEvent.click(screen.getByTestId(TESTIDS.chatSendBtn));

    await waitFor(() => {
      expect(screen.getByTestId(TESTIDS.chatList)).toHaveTextContent('Direct → Bob');
    });

    // Switch to History tab and filter by drones
    fireEvent.click(screen.getByTestId(TESTIDS.tabHistory));
    expect(screen.getByTestId(TESTIDS.historyList).children).toHaveLength(3);

    fireEvent.change(screen.getByTestId(TESTIDS.historyFilterSelect), { target: { value: 'drones' } });
    expect(screen.getByTestId(TESTIDS.historyList).children).toHaveLength(1);
    expect(screen.getByTestId(TESTIDS.historyList)).toHaveTextContent('Drone 1 takeoff');
  });

  it('shows read-only history and hides collab inputs on ended incidents', async () => {
    const inc = setupActiveIncident('ended');
    apiFetchMock.mockResolvedValueOnce({
      incident: inc,
      events: [
        { id: 'e1', seq: 1, incidentId: inc.id, type: 'incident_ended', actorId: 'p-alice', actorName: 'Alice', timestamp: 5000 },
      ],
    });
    await useIncidentStore.getState().openIncident(inc.id);

    render(<CollaborationPanel />);
    expect(screen.queryByTestId(TESTIDS.chatInput)).not.toBeInTheDocument();
    expect(screen.queryByTestId(TESTIDS.annotationInput)).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId(TESTIDS.tabHistory));
    expect(screen.getByTestId(TESTIDS.historyList)).toHaveTextContent('Ended incident');
  });
});
