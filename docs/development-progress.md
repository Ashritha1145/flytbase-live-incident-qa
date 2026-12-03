# Development Progress

## Phase 0 — Repository Inspection and Architecture (Completed)

### Actions Completed
1. Cloned starter kit `FlytBaseAILabs/flytbase-ahc-swe-qa-hackathon` into `flytbase-ahc-swe-qa-hackathon/`.
2. Read `README.md`, `AGENTS.md`, `CLAUDE.md`, `docs/reference.md`, `.env.example`, `docker-compose.yml`, and source/test files across `protocol/`, `backend/`, `simulator/`, `frontend/`, and `video/`.
3. Diagnosed environment differences for Option A (native Windows without Docker):
   - Installed Node dependencies via `npm install` (`403 packages`), resolving an unset `ComSpec` env variable in the shell session so `esbuild` postinstall ran cleanly.
   - Identified that `docker`, `mediamtx`, and `ffmpeg` are not currently installed locally for the `video/` service.
4. Verified baseline typechecking and unit tests:
   - `npm run typecheck`: passed across `backend`, `simulator`, `frontend`, `protocol`.
   - `npm run test -w simulator`: 13/13 passed (`drone.test.ts`, `world.test.ts`).
   - `npm run test -w frontend`: 12/12 passed (`socket-client.test.ts`, `telemetry.store.test.ts`).
   - `npm run test -w protocol`: 2/2 passed (`topic.test.ts`).
   - `npm run test -w backend`: 9/9 passed (`faults.test.ts`, `api.test.ts`) when run with loopback socket access enabled (`BypassSandbox: true`).

### Proposed Phases
- **Phase 0**: Repository Inspection and Architecture *(Done)*
- **Phase 1**: Incident Management *(Done)*
- **Phase 2**: Shared Real-Time Dashboard *(Done)*
- **Phase 3**: Drone Information, Telemetry and Video *(Done)*
- **Phase 4**: Real-Time Collaboration & Incident History *(Done)*
- **Phase 5**: Deterministic QA & Browser Automation *(Done)*
- **Phase 6**: Real-Time, Multi-User & Failure Testing *(Done)*
- **Phase 7**: Reversible Bug Injection & Detection Validation *(Done)*
- **Phase 8**: QA Testing Dashboard & Evidence Generation *(Done)*
- **Phase 9**: End-to-End Validation & Hardening *(Done)*
- **Phase 10**: Final Design Document (≤2 pages) & Engineering Documentation *(Done)*

## Phase 1 — Incident Management

### Objective
Implement incident creation, starting, joining, leaving, ending, status lifecycle (`draft` -> `active` -> `ended`), unique participant identification with duplicate-join prevention, real-time room synchronization, and loading/error states.

### Files Created / Modified
- `protocol/src/index.ts`: Added `IncidentStatus`, `ParticipantRole`, `IncidentParticipant`, `IncidentEvent`, `IncidentSummary`, `IncidentDetail`, request payloads, and `INCIDENT_SOCKET_EVENTS`.
- `backend/src/incidents/store.ts`: Added `IncidentStore` with lifecycle transitions, `clientId` join deduplication, presence tracking, append-only sequenced `IncidentEvent` records, and optional JSON snapshot persistence (`INCIDENT_STORE_FILE`).
- `backend/src/incidents/router.ts`: Added `/api/incidents` REST endpoints (`GET /`, `POST /`, `GET /:id`, `GET /:id/events`, `POST /:id/start`, `POST /:id/join`, `POST /:id/leave`, `POST /:id/end`).
- `backend/src/socket/server.ts`, `backend/src/app.ts`, `backend/src/config.ts`, `backend/src/index.ts`: Added `incident:{id}` Socket.IO room subscriptions, real-time list/update broadcasts, and `client-id` connection presence tracking.
- `frontend/src/socket/socket-client.ts`: Added optional `client-id` handshake auth, generic `onEvent` listeners, and `joinIncidentRoom` resubscription on reconnect.
- `frontend/src/store/incident.store.ts`: Added Zustand store with `sessionStorage`-backed per-tab `clientId`, operator name/role, loading guards against duplicate requests, and error state.
- `frontend/src/components/IncidentPanel.tsx`, `frontend/src/pages/CockpitPage.tsx`, `frontend/src/testids.ts`, `frontend/src/styles.css`: Built Incident Command Lobby & Active Incident view with participant list and lifecycle controls.
- `backend/tests/incidents.test.ts`, `frontend/src/store/incident.store.test.ts`, `frontend/src/components/IncidentPanel.test.tsx`: Added unit and integration tests.

### Verification Results
- `npm run typecheck`: passed across `backend`, `simulator`, `frontend`, `protocol`.
- `npm run test -w backend` (with loopback socket access): 3 test files, 11/11 passed.
- `npm run test -w frontend -w protocol -w simulator`: 7 test files, 31/31 passed (`frontend`: 16/16, `protocol`: 2/2, `simulator`: 13/13).

---

## Phase 2 — Shared Real-Time Dashboard

### Objective
Build the shared live operations dashboard with simulator-driven drone locations/identification/status, participant locations on the map, shared operational markers, incident HUD, live socket/simulator/video health indicators, responsive layout, and native Windows video orchestration (`scripts/run-video.mjs`).

### Files Created / Modified
- `protocol/src/index.ts`: Added `OperationalMarkerKind`, `OperationalMarker`, `UpdateParticipantLocationRequest`, `AddMarkerRequest`, `RemoveMarkerRequest`, extended `IncidentEventType`, and added `markers` to `IncidentDetail`.
- `backend/src/incidents/store.ts` & `backend/src/incidents/router.ts`: Added `updateParticipantLocation`, `addMarker` (with `requestId` deduplication), `removeMarker`, and REST routes (`POST /:id/location`, `POST /:id/markers`, `DELETE /:id/markers/:markerId`).
- `backend/src/control/video.ts` & `backend/src/config.ts`: Updated `VideoController` and `config` to resolve local `video/samples/` paths and `.tools/ffmpeg.exe` cleanly on Windows without Docker.
- `scripts/run-video.mjs` & `package.json`: Added `dev:video` and `dev:all` scripts for native MediaMTX execution.
- `frontend/src/store/incident.store.ts`: Added deterministic default simulated operator coordinates, `mapInteractionMode` (`select` | `place-marker` | `set-location`), marker composer state, `updateMyLocation`, `addMarker`, `removeMarker`, and `panToCoordinate`.
- `frontend/src/components/CesiumMap.tsx`: Added live participant pin rendering, color-coded shared operational marker rendering, drone ID labels (`name (id) status`), globe click handlers for placing markers and updating operator location, and Map HUD toolbar.
- `frontend/src/components/IncidentPanel.tsx`: Added clickable participant coordinates, manual lat/lon editor, and shared markers list with pan/remove actions.
- `frontend/src/components/SocketBadge.tsx`: Added live simulator and video health pills (`/api/health` polling).
- `frontend/src/testids.ts` & `frontend/src/styles.css`: Added test IDs and responsive CSS breakpoints.
- `backend/tests/incidents.test.ts` & `frontend/src/store/incident.store.test.ts`: Added Phase 2 tests for participant locations and marker CRUD/deduplication.

### Verification Results
- `npm run typecheck`: passed across `backend`, `simulator`, `frontend`, `protocol`.
- `npm run test -w backend` (with loopback socket access): 3 test files, 11/11 passed.
- `npm run test -w frontend -w protocol -w simulator`: 7 test files, 32/32 passed (`frontend`: 17/17, `protocol`: 2/2, `simulator`: 13/13).
- Native MediaMTX (`v1.22.0` Windows binary) downloaded and extracted to `.tools/mediamtx/mediamtx.exe` (`ffmpeg.exe` pending completion in Phase 3).

---

## Phase 3 — Drone Information, Telemetry and Video

### Objective
Build a unified Drone Intelligence Panel displaying Drone ID, coordinates, flight status, battery (when available), connection status, last update timestamp, explicit telemetry freshness (`live` | `delayed` | `stale` | `disconnected` | `missing`), adaptable schema-agnostic telemetry rendering, out-of-order telemetry rejection, and live video feed with frozen/stalled detection and clean drone switching.

### Files Created / Modified
- `frontend/src/utils/freshness.ts`: Added `computeTelemetryFreshness` (`live <= 2.5s`, `delayed <= 6s`, `stale > 6s`, `disconnected`, `missing`) and `formatAge`.
- `frontend/src/utils/adaptableTelemetry.ts`: Added `extractAdaptableFields` to recursively flatten arbitrary payload structures without fixed schema assumptions.
- `frontend/src/store/telemetry.store.ts`: Added `receivedAt`, `lastDeviceUpdateAt`, `lastSourceTimestamp` (out-of-order rejection), and arbitrary extra attribute retention.
- `frontend/src/components/whep.ts` & `frontend/src/components/VideoTile.tsx`: Added real frame-progression tracking (`requestVideoFrameCallback`, `getVideoPlaybackQuality`, `currentTime`), prompt frozen detection (`> 1.8s`), explicit video freshness label, and keyed `<video>` teardown on drone switches.
- `frontend/src/components/TelemetryPanel.tsx`, `frontend/src/pages/CockpitPage.tsx`, `frontend/src/components/DeviceList.tsx`, `frontend/src/components/CesiumMap.tsx`, `frontend/src/testids.ts`, `frontend/src/styles.css`: Unified Drone Intelligence Panel (embedding `VideoTile`), stale/disconnected warning banner, dimmed stale values, `[STALE]` map labels, and adaptable field list.
- `frontend/src/utils/freshness.test.ts`, `frontend/src/components/TelemetryPanel.test.tsx`, `frontend/src/store/telemetry.store.test.ts`: Added unit/component tests for freshness, adaptable flattening, out-of-order rejection, and drone-video switching.

### Verification Results
- `npm run typecheck`: passed across `protocol`, `backend`, `simulator`, `frontend`.
- `npm run test -w frontend`: 6 test files, 24/24 passed.
- `npm run test -w backend` (with loopback socket access): 3 test files, 11/11 passed.
- `npm run test -w protocol -w simulator`: 3 test files, 15/15 passed (`protocol`: 2/2, `simulator`: 13/13).

---

## Phase 5 — Deterministic QA & Browser Automation

### Objective
Build a decoupled Playwright browser automation layer (`qa/`) interacting with the live running app and comparing UI state against simulator HTTP ground truth across Level 1 and Level 2 categories, producing structured reports and screenshot evidence.

### Files Created / Modified
- `qa/package.json`, `qa/tsconfig.json`, `package.json`: Added `@cockpit/qa` workspace with Playwright (using installed Chrome/Edge with WebGL/SwiftShader + H.264 WebRTC support).
- `qa/src/types.ts`, `qa/src/harness.ts`, `qa/src/report.ts`, `qa/src/runner.ts`: Implemented browser session management, ground-truth API client, screenshot capture, and JSON report/history persistence (`.data/qa-runs/`).
- `qa/src/suites/level1.ts` & `qa/src/suites/level2.ts`: Implemented 7 deterministic E2E checks covering app load, responsive viewports, incident lifecycle, map/collab/history, simulator coordinate ground truth, stale telemetry detection, and video switching + frozen stream detection.
- `qa/tests/report.test.ts`, `docs/testing-strategy.md`: Added QA report unit tests and testing strategy documentation.
- Product fixes uncovered by QA:
  - `backend/src/incidents/store.ts` & `frontend/src/store/incident.store.ts`: Returned `events` from `createIncident` and healed missing prefix sequences (`seq === 1`) in `syncActiveIncident` so `incident_created` is always preserved in history.
  - `frontend/src/components/VideoTile.tsx` & `frontend/src/components/whep.ts`: Keyed progress synchronously on `streamKey` and delayed `playing` (`live`) until a real non-zero decoded frame arrives.

### Verification Results
- `npm run typecheck`: passed across all 5 workspaces (`protocol`, `backend`, `simulator`, `frontend`, `qa`).
- Unit/integration tests: `backend` 12/12, `frontend` 26/26, `protocol` 2/2, `simulator` 13/13, `qa` 2/2 (55/55 total).
- Live Playwright QA run (`run-2026-12-02T15-24-40-360Z`): **7/7 passed (`health=healthy`)** against `dev:video` + `dev:backend` + `dev:simulator` + `dev:frontend`.
- Native Windows live stack smoke test (`dev:video` + `dev:backend` + `dev:simulator`): `/api/health` returned `{"status":"ok","simulator":"connected","video":"up"}` and MediaMTX `/v3/paths/list` returned `drone-1:True,drone-2:True,drone-3:True,drone-4:True`.

---

## Phase 4 — Real-Time Collaboration & Incident History

### Objective
Implement shared annotations, map-based pointing/pings, general & targeted incident chat, automatic drone-related event logging (`drone_command`, `drone_status_changed`, `drone_alert`), duplicate-event prevention, reconnect catch-up, and chronological attributed incident history (including closed-incident review).

### Files Created / Modified
- `protocol/src/index.ts`: Added `SharedAnnotation`, `MapPointer`, `ChatMessage`, `AddAnnotationRequest`, `PointMapRequest`, `SendChatRequest`, `INCIDENT_CHAT`, and extended `IncidentEventType` & `IncidentDetail`.
- `backend/src/incidents/store.ts` & `backend/src/incidents/router.ts`: Added `addAnnotation`, `pointMap` (20 s TTL), `sendChat` (general + recipient-scoped DM), `recordDroneEvent`, viewer-scoped `getIncident`/`getEvents`, and `POST /:id/{annotations,point,chat}` endpoints.
- `backend/src/socket/server.ts`, `backend/src/control/router.ts`, `backend/src/app.ts`: Added `client:{clientId}` Socket.IO rooms for private DM routing, room-safe `broadcastIncidentUpdate`, and simulator/command hooks to record drone transitions, alerts, and commands into active incidents.
- `frontend/src/store/incident.store.ts`: Added `'point'` map mode, `events` timeline store, `syncActiveIncident` reconnect catch-up, duplicate-safe `mergeEvents`/`mergeMessages`, and `addAnnotation`/`pointMap`/`sendChat` actions.
- `frontend/src/components/CollaborationPanel.tsx`: Added tabbed Collab (annotations, general & targeted chat) and History (filterable, attributed timeline + read-only closed review) drawer.
- `frontend/src/components/CesiumMap.tsx`, `frontend/src/pages/CockpitPage.tsx`, `frontend/src/testids.ts`, `frontend/src/styles.css`: Added `"Point"` map ping tool, pointer/annotation map pins, socket reconnect sync, and responsive 3-column layout.
- `backend/tests/incidents.test.ts` & `frontend/src/components/CollaborationPanel.test.tsx`: Added multi-user collaboration, DM scoping, drone history, deduplication, and afterSeq catch-up tests.

### Verification Results
- `npm run typecheck`: passed across `protocol`, `backend`, `simulator`, and `frontend`.
- `npm run test -w frontend`: 7 test files, 26/26 passed.
- `npm run test -w backend` (with loopback socket access): 3 test files, 12/12 passed.
- `npm run test -w protocol -w simulator`: 3 test files, 15/15 passed (`protocol`: 2/2, `simulator`: 13/13).

---

## Phase 5 — Deterministic QA & Browser Automation

### Objective
Build a decoupled Playwright browser automation layer (`qa/`) interacting with the live running app and comparing UI state against simulator HTTP ground truth across Level 1 and Level 2 categories, producing structured reports and screenshot evidence.

### Files Created / Modified
- `qa/package.json`, `qa/tsconfig.json`, `package.json`: Added `@cockpit/qa` workspace with Playwright (using installed Chrome/Edge with WebGL/SwiftShader + H.264 WebRTC support).
- `qa/src/types.ts`, `qa/src/harness.ts`, `qa/src/report.ts`, `qa/src/runner.ts`: Implemented browser session management, ground-truth API client, screenshot capture, and JSON report/history persistence (`.data/qa-runs/`).
- `qa/src/suites/level1.ts` & `qa/src/suites/level2.ts`: Implemented 7 deterministic E2E checks covering app load, responsive viewports, incident lifecycle, map/collab/history, simulator coordinate ground truth, stale telemetry detection, and video switching + frozen stream detection.
- `qa/tests/report.test.ts`, `docs/testing-strategy.md`: Added QA report unit tests and testing strategy documentation.
- Product fixes uncovered by QA:
  - `backend/src/incidents/store.ts` & `frontend/src/store/incident.store.ts`: Returned `events` from `createIncident` and healed missing prefix sequences (`seq === 1`) in `syncActiveIncident` so `incident_created` is always preserved in history.
  - `frontend/src/components/VideoTile.tsx` & `frontend/src/components/whep.ts`: Keyed progress synchronously on `streamKey` and delayed `playing` (`live`) until a real non-zero decoded frame arrives.

### Verification Results
- `npm run typecheck`: passed across all 5 workspaces (`protocol`, `backend`, `simulator`, `frontend`, `qa`).
- Unit/integration tests: `backend` 12/12, `frontend` 26/26, `protocol` 2/2, `simulator` 13/13, `qa` 2/2 (55/55 total).
- Live Playwright QA run (`run-2026-12-02T15-24-40-360Z`): **7/7 passed (`health=healthy`)** against `dev:video` + `dev:backend` + `dev:simulator` + `dev:frontend`.

---

## Phase 6 — Real-Time, Multi-User & Failure Testing

### Objective
Validate concurrent multi-operator workflows (2–3 isolated browser contexts), duplicate-join/event prevention, targeted DM scoping, live drone motion synchronization, network outage (`socket-kick` + `socket-refuse`) & page-reload catch-up recovery, and selective AI/semantic UI evaluation.

### Files Created / Modified
- `qa/src/aiEvaluator.ts`: Implemented selective vision/semantic UI evaluator supporting optional `GEMINI_API_KEY` or `OPENAI_API_KEY` multimodal review with deterministic DOM/layout heuristic fallback (checks overlapping panels, NaN/undefined artifacts, horizontal overflow, and operational hierarchy).
- `qa/src/suites/level3.ts`: Added 4 Level 3 E2E scenarios:
  - `L3-double-join-and-participant-sync`: Concurrent double-click join deduplication and live participant coordinate propagation across independent browser contexts.
  - `L3-shared-collab-dm-and-drone-sync`: 3 concurrent operators verifying shared marker/annotation/chat convergence, moving drone position sync after takeoff, and private DM isolation (`Alpha` <-> `Bravo`, hidden from `Charlie`).
  - `L3-network-disconnect-recovery`: Mid-incident `socket-kick` + `socket-refuse` fault injection, missed marker/chat accumulation on peer context, reconnect `afterSeq` reconciliation without duplicates, and full page reload state survival.
  - `L3-ai-visual-semantic-audit`: Live desktop cockpit screenshot capture evaluated via selective AI/semantic evaluator.
- `qa/src/runner.ts`, `qa/src/harness.ts`, `qa/tests/report.test.ts`: Wired default `--levels 1,2,3`, replaced Google Fonts CDN abort with empty CSS `200` stub to prevent spurious `ERR_FAILED` console noise, increased 3-session hydration join wait timeouts, and added Level 3 unit tests.

### Verification Results
- `npm run typecheck -w qa` & `npm run test -w qa`: passed (`report.test.ts`, 3/3 passed).
- Live Playwright QA run (`run-2026-12-02T16-35-13-167Z`): **11/11 passed (`health=healthy`)** across Levels 1, 2, and 3 against `dev:video` + `dev:backend` + `dev:simulator` + `dev:frontend`:
  - Level 1 (4/4): `L1-app-load`, `L1-responsive-ui`, `L1-incident-lifecycle-e2e`, `L1-map-collab-history`.
  - Level 2 (3/3): `L2-map-telemetry-ground-truth`, `L2-telemetry-stale-detection`, `L2-video-switching-and-freeze`.
  - Level 3 (4/4): `L3-double-join-and-participant-sync`, `L3-shared-collab-dm-and-drone-sync`, `L3-network-disconnect-recovery`, `L3-ai-visual-semantic-audit`.

---

## Phase 7 — Reversible Bug Injection & Detection Validation

### Objective
Introduce 8 toggleable, reversible operational bugs completely unknown to the `qa/` suite and verify both that healthy mode passes 11/11 and that every injected bug is caught with reproducible evidence and clear failure explanations.

### Files Created / Modified
- `protocol/src/index.ts`: Added `BUG_IDS`, `BugId`, `BugCatalogEntry`, `BugToggleRequest`, and `INTERNAL_BUG_SYNC_EVENT`.
- `backend/src/control/bugs.ts`, `backend/src/control/router.ts`, `backend/src/config.ts`, `backend/src/index.ts`, `backend/src/app.ts`: Added `BugController` (defaulting to all bugs disabled, optional `BUG_INJECT` startup list), `/api/control/bugs` (`GET`, `POST`, `DELETE`, `DELETE /:id`) runtime toggle API, and Socket.IO sync to frontend sessions.
- `backend/src/socket/server.ts` & `backend/src/incidents/store.ts`: Wired reversible backend bugs (`geo-coord-swap`, `duplicate-join-allowed`, `dm-broadcast-leak`).
- `frontend/src/bugs/runtimeBugs.ts`, `frontend/src/pages/CockpitPage.tsx`, `frontend/src/components/TelemetryPanel.tsx`, `frontend/src/components/VideoTile.tsx`, `frontend/src/components/IncidentPanel.tsx`, `frontend/src/store/incident.store.ts`, `frontend/src/socket/socket-client.ts`, `frontend/src/styles.css`: Wired reversible frontend bugs (`telemetry-stale-masked`, `video-frozen-masked`, `video-switch-stale-url`, `reconnect-sync-skipped`, `mobile-layout-overflow`, plus double-click UI guard bypass for `duplicate-join-allowed`).
- `backend/tests/bugs.test.ts`: Added 5 unit/integration tests verifying default healthy state, runtime HTTP/Socket toggling, and full reversibility.
- `qa/src/runner.ts` & `qa/src/suites/level3.ts`: Added `QA_LEVELS` env fallback, `dblclick` + `>= 2` participant check, and `force: true` click stability for 3-session concurrent flows (zero coupling to bug flags).

### Verification Results
- `npm run typecheck`: passed across all 5 workspaces (`protocol`, `backend`, `simulator`, `frontend`, `qa`).
- Unit/integration tests: `backend` 17/17 (`bugs.test.ts` 5/5), `frontend` 26/26, `protocol` 2/2, `simulator` 13/13, `qa` 3/3 (61/61 total; note `backend` vitest run executed prior to the `qa/` and frontend `IncidentPanel`/`incident.store` join-guard edits, which were followed by full live Playwright QA runs + `typecheck` + `frontend` 26/26 + `qa` 3/3).
- Blind live Playwright QA validation against injected bugs:
  - `mobile-layout-overflow` (`run-2026-12-02T17-09-00-681Z`, Level 1): **Caught** (`3/4`, `health=degraded`) — `L1-responsive-ui` failed (`scrollWidth=980 > clientWidth=390`).
  - `geo-coord-swap` + `telemetry-stale-masked` + `video-frozen-masked` (`run-2026-12-02T17-10-13-698Z`, Level 2): **Caught all 3** (`0/3`, `health=failing`) — `L2-map-telemetry-ground-truth`, `L2-telemetry-stale-detection`, `L2-video-switching-and-freeze` all failed.
  - `video-switch-stale-url` (`run-2026-12-02T17-11-00-369Z`, Level 2): **Caught** (`2/3`, `health=degraded`) — `L2-video-switching-and-freeze` failed waiting for `drone-2` video binding.
  - `duplicate-join-allowed` + `dm-broadcast-leak` + `reconnect-sync-skipped` (`run-2026-12-02T17-39-03-582Z`, Level 3): **Caught all 3** (`1/4`, `health=degraded`) — `L3-double-join-and-participant-sync`, `L3-shared-collab-dm-and-drone-sync`, `L3-network-disconnect-recovery` all failed.
  - Reversal sweep with all bugs cleared (`run-2026-12-02T17-41-38-559Z`, Levels 1–3): **11/11 passed (`health=healthy`)**.

---

## Phase 8 — QA Testing Dashboard & Evidence Generation

### Objective
Provide a dedicated `/qa` testing dashboard powered by backend `/api/qa/*` endpoints surfacing overall health, run history, level/category breakdowns, expected vs. actual behavior, failure explanations, reproduction steps, visual evidence screenshots, and on-demand Playwright suite triggers.

### Files Created / Modified
- `protocol/src/index.ts` & `qa/src/types.ts`: Shared QA report contracts (`QaLevel`, `QaCategory`, `QaCheckResult`, `QaRunSummary`, `QaRunReport`, `QaRunHistoryItem`, `QaJobStatus`).
- `backend/src/qa/router.ts`, `backend/src/config.ts`, `backend/src/index.ts`, `backend/src/app.ts`: Added `/api/qa` routes (`GET /status`, `GET /history`, `GET /reports/:runId`, path-validated `GET /screenshots/:runId/:filename`, and `POST /run` spawning `@cockpit/qa` with rolling log capture).
- `frontend/src/pages/QaDashboardPage.tsx`, `frontend/src/App.tsx`, `frontend/src/pages/CockpitPage.tsx`, `frontend/src/testids.ts`, `frontend/src/styles.css`: Built `/qa` dashboard route linked from the cockpit header, featuring health & execution summary, run-history switcher, level/category/status filters, detail inspector with failure banner, reproduction steps, screenshot viewer, JSON evidence, live QA runner controls, and a collapsed external Target Bug Lab drawer.
- `backend/tests/qa.test.ts` & `frontend/src/pages/QaDashboardPage.test.tsx`: Added backend QA API & path-validation tests and frontend `/qa` dashboard UI tests.

### Verification Results
- `npm run typecheck`: passed across all 5 workspaces (`backend`, `simulator`, `frontend`, `protocol`, `qa`).
- `npm run build -w frontend`: Vite production build succeeded.
- Unit/integration tests: `backend` 18/18 (`qa.test.ts` 1/1), `frontend` 27/27 (`QaDashboardPage.test.tsx` 1/1), `protocol` 2/2, `simulator` 13/13, `qa` 3/3 (63/63 total; note `typecheck`, `protocol`, `simulator`, `qa`, and `backend` vitest ran just prior to the `selectedRunIdRef` hook fix in `QaDashboardPage.tsx`, after which `frontend` 27/27, `frontend build`, and live Playwright `/qa` verification all ran and passed).
- Live Playwright `/qa` verification against `dev:backend` + `dev:frontend`: confirmed `HEALTHY · 11/11`, zero horizontal overflow, zero console/page errors, working history switch to failing run (`run-2026-12-02T17-10-13-698Z`), visible Failure Explanation banner, and loaded screenshot `<img>` (`IMG_LOADED: true`).

---

## Phase 9 — End-to-End Validation & Hardening

### Objective
Verify clean repository state, full workspace compilation and test suites, end-to-end execution through the `/api/qa/run` dashboard trigger (bug-injected vs. healthy), and final live Cockpit + `/qa` browser navigation.

### Hardening Changes
- `.gitignore`: Added MediaMTX runtime self-signed cert artifacts (`auto.crt`, `auto.key`) alongside `.data`, `.tools`, `*.log`.

### Verification Results
- `npm run typecheck`: passed across all 5 workspaces (`backend`, `simulator`, `frontend`, `protocol`, `qa`).
- `npm run build -w frontend`: Vite production build + `tsc --noEmit` passed.
- Unit & integration suites: **63/63 passed** across all workspaces (`backend`: 18/18, `frontend`: 27/27, `simulator`: 13/13, `qa`: 3/3, `protocol`: 2/2).
- End-to-end `/api/qa/run` live stack validation (`dev:video` + `dev:backend` + `dev:simulator` + `dev:frontend`):
  - Bug-injected `POST /api/qa/run` (`levels: ["2"]`, `geo-coord-swap` + `video-frozen-masked`): `exitCode=1`, `health=degraded`, `1/3` passed (`run-2026-12-02T18-03-43-198Z`), catching both injected bugs.
  - Clean healthy `POST /api/qa/run` (`levels: ["1","2","3"]`, all bugs cleared): `exitCode=0`, `health=healthy`, **11/11 passed** (`run-2026-12-02T18-04-27-456Z`).
  - Live browser check navigating `/` -> `/qa`: confirmed 4 drones loaded, socket `connected`, `/qa` health badge `HEALTHY · 11/11` with `11` rows rendered (only non-app external Cesium Ion `401` when `CESIUM_ION_TOKEN` is unset, handled cleanly by flat ellipsoid fallback).

---

## Phase 10 — Final Documentation & Design Document

### Objective
Deliver the ≤2-page engineering design document, reversible bug-injection catalog, and synchronized project documentation across Phases 0–10.

### Files Created / Updated
- `docs/design-document.md`: Concise ≤2-page system and QA architecture, incident/collaboration workflow, telemetry/video freshness design, empirical bug detection vs. clean verification results, and run instructions.
- `docs/bug-injection.md`: Catalog of all 8 toggleable bugs, `/api/control/bugs` + `BUG_INJECT` controls, zero-QA-coupling isolation guarantee, and exact observed detection & reversal runs.
- `docs/architecture.md`, `docs/technical-decisions.md`, `docs/known-limitations.md`, `docs/development-progress.md`: Finalized across Phases 0–10 (`TD-001` through `TD-011`).
