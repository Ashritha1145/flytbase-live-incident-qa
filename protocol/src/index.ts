export const ORG_ID = 'flytbase';

export type FlightStatus = 'standby' | 'taking_off' | 'in_flight' | 'landing';

export type DroneAttribute =
  | 'heartbeat'
  | 'global_position'
  | 'attitude'
  | 'battery'
  | 'flight_status'
  | 'alerts'
  | 'video';

export type DockAttribute = 'heartbeat' | 'dock';

export type TelemetryAttribute = DroneAttribute | DockAttribute;

export const DRONE_ATTRIBUTES: DroneAttribute[] = [
  'heartbeat',
  'global_position',
  'attitude',
  'battery',
  'flight_status',
  'alerts',
  'video',
];

export const DOCK_ATTRIBUTES: DockAttribute[] = ['heartbeat', 'dock'];

export function topic(orgId: string, deviceId: string, attribute: TelemetryAttribute): string {
  return `${orgId}/${deviceId}/telemetry/${attribute}`;
}

export interface ParsedTopic {
  orgId: string;
  deviceId: string;
  attribute: TelemetryAttribute;
}

export function parseTopic(t: string): ParsedTopic | null {
  const parts = t.split('/');
  if (parts.length !== 4 || parts[2] !== 'telemetry') return null;
  return { orgId: parts[0], deviceId: parts[1], attribute: parts[3] as TelemetryAttribute };
}

export interface HeartbeatPayload {
  connected: boolean;
  system_time: number;
  device_heartbeat_timestamp: number;
}

export interface GlobalPositionPayload {
  position: {
    latitude: number;
    longitude: number;
    height: number;
    elevation: number;
    gps_satellites: number;
  };
  speed: { horizontal: number; vertical: number };
  home_position: { latitude: number; longitude: number; distance: number };
  timestamp: number;
}

export interface AttitudePayload {
  roll: number;
  pitch: number;
  yaw: number;
}

export interface BatteryPayload {
  percent: number;
  voltage: number;
  temperature: number;
  remaining_flight_time: number;
}

export interface FlightStatusPayload {
  flight_status: FlightStatus;
  mode: 'auto' | 'manual';
  in_air: boolean;
  armed: boolean;
}

export interface AlertPayload {
  level: 'info' | 'warning' | 'error';
  code: string;
  message: string;
  timestamp: number;
}

export interface VideoPayload {
  enabled: boolean;
  url: string | null;
}

export type DockStatus = 'closed' | 'opening' | 'open' | 'closing';

export interface DockPayload {
  status: DockStatus;
  dock_location: { latitude: number; longitude: number; altitude: number };
  weather: {
    temperature: number;
    humidity: number;
    rainfall: number;
    wind: { speed: number; direction: number };
  };
}

export type CommandType = 'takeoff' | 'land';

export interface Command {
  deviceId: string;
  type: CommandType;
}

export interface CommandAck {
  ok: boolean;
  error?: string;
}

export interface SimControl {
  action: 'start' | 'stop' | 'reset';
  speed?: number;
}

export interface VideoControl {
  action: 'start' | 'stop';
  deviceId?: string;
}

export interface DeviceInfo {
  id: string;
  type: 'drone' | 'dock';
  name: string;
  dockId?: string;
  droneId?: string;
}

export interface DroneSnapshot {
  id: string;
  status: FlightStatus;
  latitude: number;
  longitude: number;
  height: number;
  heading: number;
  battery: number;
}

export interface SimSnapshot {
  running: boolean;
  speed: number;
  tick: number;
  drones: Record<string, DroneSnapshot>;
}

export const DEVICES_TOPIC = 'devices';

export interface AddDroneRequest {
  name?: string;
  latitude?: number;
  longitude?: number;
}

export interface PublishMessage {
  topic: string;
  payload: unknown;
}

export const CLIENT_EVENTS = {
  SUBSCRIBE: 'Subscribe',
  UNSUBSCRIBE: 'Unsubscribe',
  COMMAND: 'command',
} as const;

export const SIM_EVENTS = {
  PUBLISH: 'publish',
} as const;

export type FaultKind =
  | 'socket-kick'
  | 'socket-refuse'
  | 'socket-delay'
  | 'socket-drop'
  | 'sim-offline'
  | 'video-freeze'
  | 'video-stutter'
  | 'video-degrade'
  | 'video-flicker';

export const FAULT_KINDS: FaultKind[] = [
  'socket-kick',
  'socket-refuse',
  'socket-delay',
  'socket-drop',
  'sim-offline',
  'video-freeze',
  'video-stutter',
  'video-degrade',
  'video-flicker',
];

export interface FaultRequest {
  kind: FaultKind;
  /** Video faults only: one drone, or every drone when omitted. */
  deviceId?: string;
  /** How long the fault stays active. Omitted = until cleared (kick is instantaneous). */
  seconds?: number;
  /** socket-delay: milliseconds; socket-drop: percent 0..100; video-flicker: restart period in seconds. */
  value?: number;
}

export interface ActiveFault {
  kind: FaultKind;
  deviceId?: string;
  /** Epoch ms when it clears itself, or null when it stays until cleared. */
  until: number | null;
  value?: number;
}

// --- Incident Management & Collaboration ---

export type IncidentStatus = 'draft' | 'active' | 'ended';

export type ParticipantRole = 'commander' | 'operator' | 'observer';

export interface ParticipantLocation {
  latitude: number;
  longitude: number;
  updatedAt: number;
}

export type OperationalMarkerKind = 'hazard' | 'rally' | 'target' | 'checkpoint';

export interface OperationalMarker {
  id: string;
  incidentId: string;
  kind: OperationalMarkerKind;
  label: string;
  latitude: number;
  longitude: number;
  createdByParticipantId: string;
  createdByName: string;
  createdAt: number;
}

export interface IncidentParticipant {
  participantId: string;
  clientId: string;
  name: string;
  role: ParticipantRole;
  connected: boolean;
  location?: ParticipantLocation;
  joinedAt: number;
  leftAt: number | null;
}

export type IncidentEventType =
  | 'incident_created'
  | 'incident_started'
  | 'incident_ended'
  | 'participant_joined'
  | 'participant_left'
  | 'participant_connected'
  | 'participant_disconnected'
  | 'participant_location_updated'
  | 'marker_added'
  | 'marker_removed'
  | 'map_pointed'
  | 'annotation_added'
  | 'chat_message'
  | 'drone_command'
  | 'drone_status_changed'
  | 'drone_alert';

export interface SharedAnnotation {
  id: string;
  incidentId: string;
  text: string;
  deviceId?: string;
  latitude?: number;
  longitude?: number;
  createdByParticipantId: string;
  createdByName: string;
  createdAt: number;
}

export interface MapPointer {
  id: string;
  incidentId: string;
  latitude: number;
  longitude: number;
  label?: string;
  createdByParticipantId: string;
  createdByName: string;
  createdAt: number;
  expiresAt: number;
}

export interface ChatMessage {
  id: string;
  incidentId: string;
  senderParticipantId: string;
  senderClientId: string;
  senderName: string;
  targetParticipantId?: string | null;
  targetClientId?: string | null;
  targetName?: string | null;
  text: string;
  timestamp: number;
}

export interface IncidentEvent {
  id: string;
  seq: number;
  incidentId: string;
  type: IncidentEventType;
  actorId: string;
  actorName: string;
  timestamp: number;
  payload?: Record<string, unknown>;
}

export interface IncidentSummary {
  id: string;
  title: string;
  description?: string;
  locationName?: string;
  status: IncidentStatus;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  createdByName: string;
  activeParticipantCount: number;
  totalParticipantCount: number;
  eventCount: number;
}

export interface IncidentDetail {
  id: string;
  title: string;
  description?: string;
  locationName?: string;
  status: IncidentStatus;
  createdAt: number;
  startedAt: number | null;
  endedAt: number | null;
  createdByClientId: string;
  createdByName: string;
  participants: IncidentParticipant[];
  markers: OperationalMarker[];
  annotations: SharedAnnotation[];
  pointers: MapPointer[];
  messages: ChatMessage[];
  seq: number;
}

export interface AddAnnotationRequest {
  clientId: string;
  text: string;
  deviceId?: string;
  latitude?: number;
  longitude?: number;
  requestId?: string;
}

export interface PointMapRequest {
  clientId: string;
  latitude: number;
  longitude: number;
  label?: string;
  requestId?: string;
}

export interface SendChatRequest {
  clientId: string;
  text: string;
  targetParticipantId?: string;
  requestId?: string;
}

export interface UpdateParticipantLocationRequest {
  clientId: string;
  latitude: number;
  longitude: number;
}

export interface AddMarkerRequest {
  clientId: string;
  kind: OperationalMarkerKind;
  label: string;
  latitude: number;
  longitude: number;
  requestId?: string;
}

export interface RemoveMarkerRequest {
  clientId: string;
}

export interface CreateIncidentRequest {
  title: string;
  description?: string;
  locationName?: string;
  clientId: string;
  name: string;
  role?: ParticipantRole;
  location?: ParticipantLocation;
  autoJoin?: boolean;
}

export interface JoinIncidentRequest {
  clientId: string;
  name: string;
  role?: ParticipantRole;
  location?: ParticipantLocation;
}

export interface LeaveIncidentRequest {
  clientId: string;
}

export interface IncidentActorRequest {
  clientId: string;
  name?: string;
}

export const INCIDENT_SOCKET_EVENTS = {
  SUBSCRIBE_INCIDENT: 'incident:subscribe',
  UNSUBSCRIBE_INCIDENT: 'incident:unsubscribe',
  INCIDENTS_LIST: 'incidents:list',
  INCIDENT_UPDATED: 'incident:updated',
  INCIDENT_EVENT: 'incident:event',
  INCIDENT_CHAT: 'incident:chat',
} as const;

// --- Reversible Bug Injection (Controlled at runtime; never read by QA suite) ---

export const BUG_IDS = [
  'geo-coord-swap',
  'telemetry-stale-masked',
  'video-frozen-masked',
  'video-switch-stale-url',
  'duplicate-join-allowed',
  'dm-broadcast-leak',
  'reconnect-sync-skipped',
  'mobile-layout-overflow',
] as const;

export type BugId = (typeof BUG_IDS)[number];

export interface BugCatalogEntry {
  id: BugId;
  title: string;
  level: 'Level 1' | 'Level 2' | 'Level 3';
  category: string;
  description: string;
}

export interface BugToggleRequest {
  id?: BugId;
  ids?: BugId[];
  enabled?: boolean;
}

export const INTERNAL_BUG_SYNC_EVENT = '__runtime_bugs';

// --- QA Reporting & Dashboard Contracts ---

export type QaLevel = 'Level 1' | 'Level 2' | 'Level 3';

export type QaCategory =
  | 'Visual UI'
  | 'Responsive UI'
  | 'Functional UI'
  | 'End-to-end workflow'
  | 'API and data'
  | 'Map and geospatial'
  | 'Video and media'
  | 'Telemetry'
  | 'Real-time and multi-user'
  | 'State and persistence'
  | 'Network and recovery'
  | 'Audit and history';

export interface QaCheckResult {
  id: string;
  name: string;
  level: QaLevel;
  category: QaCategory;
  expected: string;
  actual: string;
  status: 'pass' | 'fail';
  failureExplanation?: string;
  screenshotPath?: string;
  screenshotUrl?: string;
  evidence?: Record<string, unknown>;
  timestamp: number;
  durationMs: number;
  reproductionSteps: string[];
}

export interface QaRunSummary {
  total: number;
  passed: number;
  failed: number;
  health: 'healthy' | 'degraded' | 'failing';
}

export interface QaRunReport {
  runId: string;
  startedAt: number;
  finishedAt: number;
  targetUrl: string;
  apiUrl: string;
  summary: QaRunSummary;
  results: QaCheckResult[];
}

export interface QaRunHistoryItem {
  runId: string;
  startedAt: number;
  finishedAt: number;
  summary: QaRunSummary;
}

export interface QaJobStatus {
  running: boolean;
  jobId: string;
  levels: string[];
  startedAt: number;
  finishedAt: number | null;
  exitCode: number | null;
  logTail: string[];
}
