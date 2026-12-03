# FlytBase Live Incident Response & Intelligent Testing Platform — Design Document

## 1. System Overview & Architecture
Built atop the FlytBase starter kit (`protocol`, `simulator`, `backend`, `frontend`, `video`) plus a decoupled Playwright verification workspace (`qa`), the platform supports multi-operator drone emergency coordination alongside automated, evidence-backed black-box QA.

```text
Browser (:5173 dev)                   Backend (:4000)                     Simulator (:4100)
+-------------------------------+     +-----------------------------+     +-----------------------+
| Cockpit (/) · Cesium Map      | <-> | Express 4 + Socket.IO 4.8   | <-- | Deterministic Drone   |
| Incident Lobby, Collab, Video | WS  | / (clients) · /sim (bridge) | WS  | & Dock FSMs           |
| QA Dashboard (/qa)            | HTTP| IncidentStore · BugControl  | <-- | HTTP Control API      |
+-------------------------------+     | /api/incidents · /api/qa/*  |     +-----------------------+
       | WebRTC (WHEP :8889)          +-----------------------------+
       v                                        | MediaMTX API (:9997)
+-------------------------------------------------------------------+
| Native Video Pipeline (MediaMTX + FFmpeg RTSP -> H.264 WebRTC)    |
+-------------------------------------------------------------------+
       ^
       | Multi-context Chrome sessions + /api/control/state ground truth (Zero bug-flag coupling)
+-------------------------------+
| Decoupled QA Runner (qa/)     | --> .data/qa-runs/<runId>/{report.json, screenshots/*.png}
+-------------------------------+
```

## 2. Live Incident Response Design
- **Incident Lifecycle & Identity**: Authoritative backend `IncidentStore` enforces `draft -> active -> ended` transitions and persists state + monotonic sequenced events to `.data/incidents.json`. Lightweight identity (operator display name, role, per-tab `sessionStorage` `clientId`) enables zero-friction multi-session testing while maintaining unique `participantId` identity across page refreshes.
- **Duplicate Prevention & Idempotency**: Dual-layer protection disables the Join trigger in flight (`loading.joinId`) while `IncidentStore.joinIncident` deduplicates active entries per `clientId`. Markers, annotations, map pointers (`20s` TTL), and chat messages support `requestId` idempotency keys.
- **Shared Geospatial Operations (`CesiumMap.tsx`)**: Renders live drone/dock positions alongside operator locations, typed markers (`hazard`, `rally`, `target`, `checkpoint`), and temporary click-to-point map pings across 2D top-down and 3D oblique views.
- **Real-Time Collaboration & Incident History**:
  - Dedicated `incident:{id}` and `client:{clientId}` Socket.IO rooms enable live convergence for shared updates while keeping targeted direct messages strictly scoped to sender and recipient.
  - Drone commands, flight transitions, and alerts are automatically recorded into the chronological audit timeline (`seq`-ordered) for active coordination and read-only closed-incident review.
  - On reconnect, `syncActiveIncident()` queries `GET /api/incidents/:id/events?afterSeq=...` to backfill missed updates without duplicates.

## 3. Drone Intelligence, Freshness & Video Truthfulness
- **Schema-Agnostic Telemetry (`adaptableTelemetry.ts`)**: Renders known telemetry metrics safely (`Unavailable` on missing data) and recursively flattens arbitrary incoming attributes with per-key receipt ages.
- **Telemetry Freshness (`freshness.ts`)**: Per-attribute receipt timestamps and monotonic source-timestamp filtering drive explicit states on a 500ms tick (`live <= 2.5s`, `delayed <= 6s`, `stale > 6s`, `disconnected`, `missing`). Stale readings trigger a warning banner rather than silently looking current.
- **Keyed Video & Frame-Level Stall Detection (`VideoTile.tsx`, `whep.ts`)**: Keying `<video>` by `${droneId}:${url}` and resetting progress synchronously prevents stale frames from leaking across drone switches (`drone-1 -> drone-2`). `requestVideoFrameCallback` + `getVideoPlaybackQuality` + `currentTime` require actual non-zero decoded frames before labeling a stream `live`, flipping cleanly to `frozen` (>1.8s stall) and `reconnecting` (>3.2s stall) under `video-freeze`.

## 4. Intelligent Automated QA Architecture (`qa/`)
To avoid brittle DOM mocks, `qa/` drives real Chrome browsers via Playwright against the running stack and validates behavior using **simulator HTTP ground truth** (`/api/control/state`, `/api/devices`, `/api/health`) and backend fault controls (`/api/control/fault`).

| Level | Checks & Categories | Verification Oracles |
|---|---|---|
| **Level 1** | `L1-app-load`, `L1-responsive-ui`, `L1-incident-lifecycle-e2e`, `L1-map-collab-history` *(Visual, Responsive, Functional, E2E)* | Console/page error gates, desktop (`1280x800`) + mobile (`390x844`) overflow (`scrollWidth <= innerWidth`), lifecycle state transitions, marker/annotation/chat + ordered `seq` history. |
| **Level 2** | `L2-map-telemetry-ground-truth`, `L2-telemetry-stale-detection`, `L2-video-switching-and-freeze` *(Map, Telemetry, Video, API)* | Coordinates, Drone ID & post-takeoff climb matched vs `/api/control/state`; `sim stop` stale verification; `drone-1 -> drone-2` WHEP rebind, real frame advance, and `video-freeze` stall detection. |
| **Level 3** | `L3-double-join-and-participant-sync`, `L3-shared-collab-dm-and-drone-sync`, `L3-network-disconnect-recovery`, `L3-ai-visual-semantic-audit` | 2–3 concurrent browser contexts testing double-click join guard, marker/chat/drone convergence, DM privacy vs 3rd participant, 4s `socket-kick` + `socket-refuse` outage catch-up + reload survival, and selective AI/heuristic visual audit (`aiEvaluator.ts`). |

**Cost & Flakiness Strategy**: Deterministic assertions verify all numeric coordinates, freshness flags, DM privacy, and video frame counters at zero LLM cost; `aiEvaluator.ts` invokes Gemini/OpenAI vision only when API keys are configured and falls back cleanly to structural DOM overlap/text-leak checks otherwise.

## 5. Bug Injection, QA Dashboard (`/qa`) & Empirical Validation
- **Reversible Bug Registry (`/api/control/bugs`, `BugController`)**: 8 realistic bugs across backend and frontend (`mobile-layout-overflow`, `geo-coord-swap`, `telemetry-stale-masked`, `video-frozen-masked`, `video-switch-stale-url`, `duplicate-join-allowed`, `dm-broadcast-leak`, `reconnect-sync-skipped`) default to OFF and push live via `__runtime_bugs` without touching `qa/`.
- **QA Dashboard (`/qa`)**: Backed by `/api/qa/*`, surfaces overall health (`HEALTHY` / `DEGRADED` / `FAILING`), run history switching, level/category filters, Expected vs Actual, Failure Explanations, reproduction steps, served PNG screenshots, and on-demand `POST /api/qa/run` execution.
- **Empirical Verification**:
  - **Unit / Integration Suites**: **63/63 passed** (`backend`: 18, `frontend`: 27, `simulator`: 13, `qa`: 3, `protocol`: 2) plus Vite build and full workspace `typecheck`.
  - **Blind Bug Detection & Reversal**: All **8/8 injected bugs** were independently caught by live Playwright runs with actionable failure explanations and screenshots, and `DELETE /api/control/bugs` restored **11/11 (`HEALTHY`)** cleanly (`run-2026-12-02T18-04-27-456Z`).

## 6. Key Trade-offs & How to Run
- **Simplifications / Limitations**: Native Windows MediaMTX (`v1.22.0`) + FFmpeg (`b6.1.1`) via `npm run dev:all` replaces Docker on non-Docker hosts; lightweight JSON persistence + sessionStorage `clientId` replaces OAuth/SQL; Cesium terrain falls back cleanly to flat ellipsoid without a Cesium Ion token.
- **Run Stack & QA**: `npm run dev:all` -> open `/` (Cockpit) and `/qa` (QA Dashboard); run CLI suite via `npm run qa -w qa -- --url http://localhost:5173 --api http://localhost:4000 --levels 1,2,3`.
