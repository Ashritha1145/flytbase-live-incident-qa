import { Router, type Response } from 'express';
import type {
  AddAnnotationRequest,
  AddMarkerRequest,
  ChatMessage,
  CreateIncidentRequest,
  IncidentActorRequest,
  IncidentDetail,
  IncidentEvent,
  IncidentSummary,
  JoinIncidentRequest,
  LeaveIncidentRequest,
  PointMapRequest,
  RemoveMarkerRequest,
  SendChatRequest,
  UpdateParticipantLocationRequest,
} from '@cockpit/protocol';
import { IncidentError, type IncidentStore, type MutationResult } from './store.js';

export interface IncidentBroadcaster {
  broadcastList: (incidents: IncidentSummary[]) => void;
  broadcastIncident: (incident: IncidentDetail, event: IncidentEvent | null) => void;
  broadcastChat: (incidentId: string, message: ChatMessage, event: IncidentEvent | null) => void;
}

function handleError(res: Response, err: unknown): void {
  if (err instanceof IncidentError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  res.status(500).json({ error: (err as Error).message });
}

export function incidentRouter(store: IncidentStore, broadcaster: IncidentBroadcaster): Router {
  const r = Router();

  const emitMutation = (res: Response, result: MutationResult, status = 200) => {
    broadcaster.broadcastIncident(result.incident, result.event);
    broadcaster.broadcastList(store.listSummaries());
    res.status(status).json(result);
  };

  r.get('/', (_req, res) => {
    res.json({ incidents: store.listSummaries() });
  });

  r.post('/', (req, res) => {
    try {
      const result = store.createIncident((req.body ?? {}) as CreateIncidentRequest);
      emitMutation(res, result, 201);
    } catch (err) {
      handleError(res, err);
    }
  });

  r.get('/:id', (req, res) => {
    try {
      const clientId = typeof req.query.clientId === 'string' ? req.query.clientId : undefined;
      res.json(store.getIncident(req.params.id, clientId));
    } catch (err) {
      handleError(res, err);
    }
  });

  r.get('/:id/events', (req, res) => {
    try {
      const afterSeq = Number(req.query.afterSeq ?? 0) || 0;
      const clientId = typeof req.query.clientId === 'string' ? req.query.clientId : undefined;
      res.json({ events: store.getEvents(req.params.id, afterSeq, clientId) });
    } catch (err) {
      handleError(res, err);
    }
  });

  r.post('/:id/start', (req, res) => {
    try {
      const result = store.startIncident(req.params.id, (req.body ?? {}) as IncidentActorRequest);
      emitMutation(res, result);
    } catch (err) {
      handleError(res, err);
    }
  });

  r.post('/:id/join', (req, res) => {
    try {
      const result = store.joinIncident(req.params.id, (req.body ?? {}) as JoinIncidentRequest);
      emitMutation(res, result);
    } catch (err) {
      handleError(res, err);
    }
  });

  r.post('/:id/leave', (req, res) => {
    try {
      const result = store.leaveIncident(req.params.id, (req.body ?? {}) as LeaveIncidentRequest);
      emitMutation(res, result);
    } catch (err) {
      handleError(res, err);
    }
  });

  r.post('/:id/end', (req, res) => {
    try {
      const result = store.endIncident(req.params.id, (req.body ?? {}) as IncidentActorRequest);
      emitMutation(res, result);
    } catch (err) {
      handleError(res, err);
    }
  });

  r.post('/:id/location', (req, res) => {
    try {
      const result = store.updateParticipantLocation(
        req.params.id,
        (req.body ?? {}) as UpdateParticipantLocationRequest,
      );
      emitMutation(res, result);
    } catch (err) {
      handleError(res, err);
    }
  });

  r.post('/:id/markers', (req, res) => {
    try {
      const result = store.addMarker(req.params.id, (req.body ?? {}) as AddMarkerRequest);
      emitMutation(res, result, 201);
    } catch (err) {
      handleError(res, err);
    }
  });

  r.delete('/:id/markers/:markerId', (req, res) => {
    try {
      const clientId =
        typeof req.body?.clientId === 'string'
          ? req.body.clientId
          : typeof req.query.clientId === 'string'
            ? req.query.clientId
            : '';
      const result = store.removeMarker(req.params.id, req.params.markerId, { clientId } as RemoveMarkerRequest);
      emitMutation(res, result);
    } catch (err) {
      handleError(res, err);
    }
  });

  r.post('/:id/annotations', (req, res) => {
    try {
      const result = store.addAnnotation(req.params.id, (req.body ?? {}) as AddAnnotationRequest);
      emitMutation(res, result, 201);
    } catch (err) {
      handleError(res, err);
    }
  });

  r.post('/:id/point', (req, res) => {
    try {
      const result = store.pointMap(req.params.id, (req.body ?? {}) as PointMapRequest);
      emitMutation(res, result, 201);
    } catch (err) {
      handleError(res, err);
    }
  });

  r.post('/:id/chat', (req, res) => {
    try {
      const result = store.sendChat(req.params.id, (req.body ?? {}) as SendChatRequest);
      if (result.message && result.event) {
        broadcaster.broadcastChat(result.incident.id, result.message, result.event);
        broadcaster.broadcastList(store.listSummaries());
      }
      res.status(201).json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  return r;
}
