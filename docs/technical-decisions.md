# Technical Decisions

## TD-001: Preserve Starter-Kit Services & Protocol
- **Decision**: Extend the existing `protocol`, `backend`, `simulator`, and `frontend` workspaces in place rather than building a separate backend/app.
- **Rationale**: Preserves the simulator `/sim` socket bridge, `RetainedStore`, `/api/control/*` API, and `/dashboard` fault controls untouched so QA can drive both UI and simulator ground truth cleanly.

## TD-002: Native Windows Execution Strategy (Option A)
- **Decision**: Run `protocol`, `backend`, `simulator`, and `frontend` natively via Node.js v22 (`npm run dev`), and address `video/` (MediaMTX + FFmpeg) natively in Phase 2 rather than installing Docker Desktop.
- **Rationale**: Docker is not installed on the host machine; Node v22.19.0 and npm 10.9.3 are present and verified. Running `npm` scripts on Windows requires `ComSpec=C:\Windows\System32\cmd.exe` when invoked from shells where `ComSpec` is unset.

## TD-003: Auth Simplification (Phase 1)
- **Decision**: Use lightweight operator identity (operator display name + role + per-tab `sessionStorage` `clientId`) to create/join incidents rather than full password/OAuth authentication.
- **Rationale**: Matches the assignment note (*"Make sensible simplifications where you need to, for example, a name-only join instead of real authentication, and record them in your design document"*). Storing `clientId` in `sessionStorage` ensures multi-tab or multi-context browser sessions receive distinct identities while surviving single-tab refreshes.

## TD-004: Dual-Layer Duplicate-Join Prevention (Phase 1)
- **Decision**: Prevent duplicate joins on both the frontend (`loading.joinId` guard + disabled Join button while in flight) and backend (`IncidentStore.joinIncident` deduplicates active participants by `clientId` and returns `alreadyJoined: true`).
- **Rationale**: Protects against fast double-clicks and concurrent retries while preserving an explicit seam for Phase 7 bug injection.

## TD-005: JSON Snapshot Persistence for Incidents (Phase 1)
- **Decision**: Persist incident state and sequenced audit events to `.data/incidents.json` (`INCIDENT_STORE_FILE`, disabled in unit tests when unset).
- **Rationale**: Ensures closed incidents and history survive backend restarts without adding an external database dependency.

## TD-006: Telemetry Freshness, Out-of-Order Guard & Schema-Agnostic Flattening (Phase 3)
- **Decision**: Track per-attribute receipt timestamps and monotonic source timestamps in `telemetry.store.ts`, compute freshness on a 500ms UI tick (`live <= 2.5s`, `delayed <= 6s`, `stale > 6s`, `disconnected`, `missing`), and dynamically flatten all non-video/alert attributes in `extractAdaptableFields`.
- **Rationale**: Ensures stale or out-of-order data is never displayed as current, and satisfies FR-3.3 adaptable telemetry without hardcoded payload keys.

## TD-007: Keyed Video Teardown & Frame-Level Stall Detection (Phase 3)
- **Decision**: Key `<video>` on `${droneId}:${video.url}`, reset WHEP progress synchronously on drone switch, and monitor `requestVideoFrameCallback` + `getVideoPlaybackQuality` + `currentTime` every 500ms (`frozen` after 1.8s, `reconnecting` after 3.2s).
- **Rationale**: Prevents showing the previous drone's video frame after switching drones and prevents frozen streams from staying labeled `live`.

## TD-008: Recipient-Scoped Targeted Chat & Monotonic Event Catch-Up (Phase 4)
- **Decision**: Join each connected socket to both `incident:{id}` and `client:{clientId}` rooms; strip targeted direct messages from room-wide `INCIDENT_UPDATED` snapshots, deliver targeted chat strictly to `client:{sender}` and `client:{target}`, and reconcile missed events via `GET /api/incidents/:id/events?afterSeq=...&clientId=...` on socket reconnect.
- **Rationale**: Ensures direct operator communication stays scoped to sender/recipient without leaking over room broadcasts while guaranteeing duplicate-free state convergence after brief network drops.

## TD-009: Decoupled Playwright Harness Driving Native Chrome (Phase 5)
- **Decision**: Run Playwright from a separate `qa/` workspace against the installed Chrome/Edge binary (`--use-gl=angle --use-angle=swiftshader --enable-webgl`) rather than downloading open-source Chromium.
- **Rationale**: Native Chrome includes H.264 WebRTC decoding needed to verify live WHEP drone streams and frame progression alongside Cesium WebGL rendering.

## TD-010: Runtime Bug Registry Isolated from QA (Phase 7)
- **Decision**: Centralize 8 reversible operational bugs in `backend/src/control/bugs.ts` (`/api/control/bugs`, default empty) paired with `__runtime_bugs` Socket.IO push to `frontend/src/bugs/runtimeBugs.ts`. Keep `qa/` and `/api/qa/*` strictly blind to bug flags.
- **Rationale**: Allows instant deterministic healthy vs. buggy validation without code edits while preserving genuine black-box verification through browser UI observations and simulator ground truth.

## TD-011: Evidence-Driven `/qa` Dashboard & Selective AI Fallback (Phases 6 & 8)
- **Decision**: Store structured JSON reports + PNG screenshots in `.data/qa-runs/`, serve them via path-validated `/api/qa/*` routes to the `/qa` React dashboard, and restrict `aiEvaluator.ts` to visual/semantic audits with a deterministic DOM/layout fallback when LLM keys (`GEMINI_API_KEY` / `OPENAI_API_KEY`) are omitted.
- **Rationale**: Keeps routine assertions fast, deterministic, and zero-cost while providing full visual traceability and optional multimodal UI review.
