# Architecture — Live Incident Response & Intelligent QA System

## 1. Existing Starter-Kit Baseline

The project extends [flytbase-ahc-swe-qa-hackathon](file:///c:/Users/AshuS/OneDrive/Desktop/FLY/flytbase-ahc-swe-qa-hackathon) without replacing its core simulator, socket protocol, or control API.

```text
Browser (:5173 dev / :4010 prod)       Backend (:4000)                     Simulator (:4100 internal)
+-------------------------------+       +-----------------------------+     +----------------------------+
| React 18 + Vite + Cesium      | <---> | Express 4 + Socket.IO 4.8   | <-- | World / Drone / Dock FSM   |
| Zustand Store + WHEP Video    |  WS   | / (clients) & /sim (sim)    | WS  | Seeded deterministic RNG   |
| + Incident / Collab / QA UI   | HTTP  | + RetainedStore + Faults    | <-- | HTTP control server        |
+-------------------------------+       +-----------------------------+     +----------------------------+
        | WebRTC (WHEP :8889)                     | MediaMTX API (:9997)
        v                                         v
+-----------------------------------------------------------------------+
| Video Server (MediaMTX + ffmpeg looping samples/sample-1..4.mp4)      |
+-----------------------------------------------------------------------+
```

### Existing Packages
- `protocol/src/index.ts`: Shared TypeScript contracts (`DeviceInfo`, `TelemetryAttribute`, `DRONE_ATTRIBUTES`, `DOCK_ATTRIBUTES`, `FaultKind`, `CLIENT_EVENTS`, `SIM_EVENTS`).
- `simulator/src/`: Deterministic drone and dock state machines publishing telemetry (`global_position`, `attitude`, `heartbeat`, `battery`, `flight_status`, `alerts`, `dock`) to `/sim`.
- `backend/src/`: Socket.IO fan-out with topic retention (`RetainedStore`), `/api/control/*` proxy + fault injection (`FaultController`) + MediaMTX orchestration (`VideoController`), and static control panel (`/dashboard`).
- `frontend/src/`: Cockpit UI (`CockpitPage.tsx`) with `DeviceList`, `TelemetryPanel`, `CesiumMap`, `VideoTile` (`whep.ts`), and `AlertToasts`.

---

## 2. Target Extension Architecture

### 2.1 Backend Incident & Collaboration Layer (`backend/src/incidents/`)
- **Authoritative State Store**: Manages incidents (`draft | active | ended`), participants (unique `participantId` + display name + optional simulated location + connection status), shared map annotations/markers, general & targeted chat messages, and an append-only, monotonically sequenced **Audit Event Log**.
- **Persistence**: Lightweight JSON file snapshot persistence (or SQLite/JSON store) so incident state and closed-incident history survive backend restarts cleanly without heavy DB dependencies.
- **Socket.IO Synchronization**:
  - Dedicated incident room channels (`incident:{incidentId}`) alongside existing telemetry topics.
  - Every incident event carries a monotonic `seq` and server `timestamp`.
  - Clients track `lastSeq` and fetch/replay missed events on reconnect (`sync` handshake) to prevent lost updates and duplicates.
- **Idempotency**: Join requests, annotations, and chat messages carry client `idempotencyKey` / `requestId` tokens so double-clicks or retries never create duplicate participants or messages.

### 2.2 Frontend Operational Dashboard (`frontend/src/`)
- **Incident Lobby & Header**: Create, start, join (by incident ID/selection with duplicate-join guard), leave, and end incidents; live socket + incident status indicators.
- **Shared Live Operations Map (`CesiumMap.tsx`)**: Preserves simulator drone/dock entities and adds participant location markers, shared operational annotations, and click-to-point/annotate map interactions.
- **Drone Intelligence Panel (`TelemetryPanel.tsx` + `VideoTile.tsx`)**:
  - Displays Drone ID, coordinates (`lat`, `lon`), flight status, battery, and **adaptable telemetry** (renders known fields + dynamically discovers/renders any additional payload fields without crashing on missing keys).
  - Explicit **Freshness State** per telemetry stream and video feed (`live`, `delayed`, `stale`, `disconnected`, `unavailable`) derived from packet receipt timestamps and video frame progression (`requestVideoFrameCallback` / `currentTime` delta), never displaying stale data as live.
- **Collaboration & History Drawer**:
  - General incident chat + targeted `@participant` / direct messages.
  - Shared operational markers & live pointing feed.
  - Chronological, attributed **Incident History** tab for active and closed incident review.

### 2.3 Reversible Bug Injection System (`backend/src/control/bugs.ts` & `frontend/src/bugs/runtimeBugs.ts`)
- Centralized `BugController` registry of 8 independent, toggleable operational bugs (switchable via `/api/control/bugs` HTTP endpoints or `BUG_INJECT` startup env var, pushed to frontend clients via `__runtime_bugs` Socket.IO event, and completely isolated from `qa/`).
- Active bug catalog: `mobile-layout-overflow`, `geo-coord-swap`, `telemetry-stale-masked`, `video-frozen-masked`, `video-switch-stale-url`, `duplicate-join-allowed`, `dm-broadcast-leak`, and `reconnect-sync-skipped` (all disabled by default).

### 2.4 Intelligent QA & Testing System (`qa/`, `backend/src/qa/router.ts`, `frontend/src/pages/QaDashboardPage.tsx`)
- **Decoupled Runner (`qa/`)**: Interacts with the running frontend in real Chrome browsers (Playwright multi-context sessions) and queries `/api/control/state` + `/api/devices` + `/api/health` as simulator ground truth, with zero access to bug flags.
- **Verification Layers**:
  1. *Level 1* (`level1.ts`): App load & console error check, responsive desktop (`1280x800`) + mobile (`390x844`) overflow guard, incident lifecycle E2E, 2D/3D map toggle, marker/annotation/chat & ordered `seq` history.
  2. *Level 2* (`level2.ts`): Drone coordinates & post-takeoff telemetry matched vs simulator ground truth, stale detection under `sim stop`, and `drone-1 -> drone-2` WHEP switch + real frame decode + `video-freeze` stall detection.
  3. *Level 3* (`level3.ts`): 2–3 concurrent operator sessions verifying double-click join deduplication, shared collaboration convergence, private DM scoping, 4s `socket-kick` + `socket-refuse` reconnect catch-up & reload survival, plus selective AI/heuristic visual audit (`aiEvaluator.ts`).
- **QA Dashboard (`/qa` route + `/api/qa/*`)**: Surfaces `.data/qa-runs/` reports, overall health (`healthy`/`degraded`/`failing`), run history switching, level/category coverage, expected vs. actual behavior, failure explanations, reproduction steps, served PNG screenshots, and on-demand `POST /api/qa/run` execution.
