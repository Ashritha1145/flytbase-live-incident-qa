# Reversible Bug Injection Catalog & Validation Matrix

## 1. Purpose & Strict Isolation Guarantee
To validate that our automated QA system detects real operational regressions rather than trivially passing against clean mocks, **8 realistic, reversible bugs** can be toggled on and off at runtime without modifying source files.

- **Default State**: All 8 bugs are **OFF** (`active = []`), so the healthy application passes all 11 live Playwright QA checks and all 63 unit/integration tests.
- **Zero QA Knowledge**: The `qa/` workspace and `/api/qa` routes never read `/api/control/bugs`, `BUG_INJECT`, or `__runtime_bugs`. Every detection comes strictly from user-facing browser assertions and simulator HTTP ground truth (`/api/control/state`, `/api/devices`, `/api/health`).

---

## 2. Injection Controls
### Runtime HTTP API (`/api/control/bugs`)
- `GET /api/control/bugs`: Returns `{ catalog, active }`.
- `POST /api/control/bugs`: Toggles one or multiple bugs (`{ "id": "<bugId>", "enabled": true }` or `{ "ids": ["..."], "enabled": true }`).
- `DELETE /api/control/bugs`: Clears all active bugs (returns system to healthy state).
- `DELETE /api/control/bugs/:id`: Disables a single bug.

### Startup Environment Variable
- Set `BUG_INJECT=geo-coord-swap,video-frozen-masked` in backend environment to boot with specific bugs enabled.

---

## 3. Injected Bug Catalog & Detection Proof

| Bug ID | Layer | Realistic Failure Mode | Detecting QA Check | Verified Detection Evidence |
|---|---|---|---|---|
| `mobile-layout-overflow` | Frontend CSS (`CockpitPage.tsx`, `styles.css`) | Enforces `min-width: 980px` on `.cockpit`, overflowing `390x844` mobile viewports. | `L1-responsive-ui` *(Level 1 · Responsive UI)* | `run-2026-12-02T17-09-00-681Z` (`3/4`, `degraded`): `Horizontal overflow on mobile: scrollWidth=980 > clientWidth=390` |
| `geo-coord-swap` | Backend Socket Relay (`socket/server.ts`) | Transposes `latitude` and `longitude` inside published `global_position` payloads while simulator state stays unchanged. | `L2-map-telemetry-ground-truth` *(Level 2 · Map and geospatial)* | `run-2026-12-02T17-10-13-698Z` (`0/3`, `failing`): `drone-1 UI coords {"lat":73.6944,"lon":18.5613} do not match simulator 18.5613, 73.69439999999997` |
| `telemetry-stale-masked` | Frontend UI (`TelemetryPanel.tsx`) | Masks stale/disconnected telemetry as `live · 0s` and hides the stale warning banner after simulator stops. | `L2-telemetry-stale-detection` *(Level 2 · Telemetry)* | `run-2026-12-02T17-10-13-698Z` (`0/3`, `failing`): `Timed out after 10000ms waiting for stale telemetry state` |
| `video-frozen-masked` | Frontend UI (`VideoTile.tsx`) | Forces `effectiveState = 'live'` even when WebRTC frame decoding stalls under `video-freeze`. | `L2-video-switching-and-freeze` *(Level 2 · Video and media)* | `run-2026-12-02T17-10-13-698Z` (`0/3`, `failing`): `Timed out after 8000ms waiting for frozen or reconnecting video state` |
| `video-switch-stale-url` | Frontend UI (`VideoTile.tsx`) | Pins `VideoTile` to the first selected drone stream instead of rebinding WHEP to `drone-2` when clicked. | `L2-video-switching-and-freeze` *(Level 2 · Video and media)* | `run-2026-12-02T17-11-00-369Z` (`2/3`, `degraded`): `Timed out after 8000ms waiting for drone-2 video binding` |
| `duplicate-join-allowed` | Frontend + Backend (`IncidentPanel.tsx`, `incident.store.ts`, `incidents/store.ts`) | Removes both the UI join-button lock and backend `clientId` active-participant deduplication. | `L3-double-join-and-participant-sync` *(Level 3 · Real-time and multi-user)* | `run-2026-12-02T17-39-03-582Z` (`1/4`, `degraded`): `Duplicate or missing participant after double-click join` (`Operator Bravo` rendered twice) |
| `dm-broadcast-leak` | Backend Store + Socket (`incidents/store.ts`, `socket/server.ts`) | Drops `recipientClientId` scoping and emits private DMs to the full `incident:{id}` room and all viewer snapshots. | `L3-shared-collab-dm-and-drone-sync` *(Level 3 · Real-time and multi-user)* | `run-2026-12-02T17-39-03-582Z` (`1/4`, `degraded`): `Private DM leaked to third participant Charlie` |
| `reconnect-sync-skipped` | Frontend Socket Client (`CockpitPage.tsx`, `socket-client.ts`) | Skips incident room re-subscription and `syncActiveIncident()` catch-up when Socket.IO reconnects after outage. | `L3-network-disconnect-recovery` *(Level 3 · Network and recovery)* | `run-2026-12-02T17-39-03-582Z` (`1/4`, `degraded`): `Timed out after 8000ms waiting for Alpha catch-up after reconnect` |

---

## 4. Clean Reversal Verification
Calling `DELETE /api/control/bugs` clears `active` to `[]` and broadcasts the empty state over `__runtime_bugs`. Subsequent QA validation (`run-2026-12-02T17-41-38-559Z` and `run-2026-12-02T18-04-27-456Z`) recovered cleanly to **11/11 passed (`health=healthy`)**.
