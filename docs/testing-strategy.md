# Testing Strategy — Intelligent QA & Automated Verification

## 1. Philosophy: User-Facing Behavior + Ground-Truth Oracles
Unit tests verify isolated functions, while live operational software fails at the boundaries: WebRTC video stalling behind a `live` label, stale telemetry masked by old cached numbers, map entities pointing to the wrong drone, or multi-user events colliding on reconnect.

Our `qa/` layer interacts with the running application exclusively through **real browser sessions (Playwright driving Chrome)** and verifies UI observations against **independent simulator ground truth** (`/api/control/state`, `/api/devices`, `/api/health`). The QA runner has zero knowledge of injected bug flags.

## 2. Layered Coverage Matrix

| Level | Categories Covered | What Is Validated |
|---|---|---|
| **Level 1** | Visual UI, Responsive UI, Functional UI, End-to-End Workflow | App load & socket/sim connection, desktop (`1280x800`) + mobile (`390x844`) layout without overflow, create/start/leave/rejoin/end incident lifecycle, 2D/3D map toggle, marker placement, shared annotations, chat, ordered attributed history. |
| **Level 2** | Map & Geospatial, Telemetry, Video & Media, API & Data | UI coordinates & Drone IDs matched against `/api/control/state` before & after takeoff, dynamic adaptable telemetry rendering, stale/missing detection (`sim stop`), drone-to-video switching (`drone-1` → `drone-2`), frame-level `currentTime` progression, and frozen video detection under `video-freeze`. |
| **Level 3** | Real-time & Multi-User, State & Persistence, Network & Recovery, Visual UI (AI/Semantic) | Concurrent 2–3 browser contexts: double-click join deduplication, participant coordinate sync, shared marker/annotation/chat convergence, moving drone position sync, recipient-scoped DM privacy, `socket-kick` + `socket-refuse` reconnect catch-up + page reload recovery, and selective AI/semantic UI evaluation (`L3-ai-visual-semantic-audit`). |

## 3. Keeping Cost and Flakiness Low
1. **Deterministic Oracles First**: Coordinates, freshness state attributes, video frame progression, participant counts, DM privacy, and event sequence ordering are asserted deterministically—no LLM calls are spent on checks deterministic assertions verify reliably.
2. **Selective AI Evaluation** (`qa/src/aiEvaluator.ts`): Reserved for visual/semantic screenshot inspection (`L3-ai-visual-semantic-audit`). When `GEMINI_API_KEY` or `OPENAI_API_KEY` is configured in the environment, it sends a single compressed desktop screenshot with structural DOM metrics for multimodal review; otherwise it runs a zero-cost deterministic layout/semantic fallback checking panel overlap, `NaN`/`undefined` text leaks, horizontal overflow, and hierarchy.
3. **Clean State Isolation**: Each Level 2/3 scenario resets the simulator (`POST /api/control/sim { action: "reset" }`) and clears faults (`DELETE /api/control/fault`) before asserting, and uses fresh browser contexts (`sessionStorage` per context). External `fonts.googleapis.com` / `fonts.gstatic.com` requests are fulfilled with empty CSS `200` responses in test sessions to avoid CDN latency stalls or spurious `ERR_FAILED` console noise.

## 4. Evidence Output
Each QA run writes structured artifacts to `.data/qa-runs/<runId>/report.json`, `.data/qa-runs/latest.json`, and rolling run summaries to `.data/qa-runs/history.json`, containing:
- `id`, `name`, `level`, `category`
- `expected`, `actual`, `status` (`pass` | `fail`)
- `failureExplanation`, `screenshotPath`, `evidence`, `timestamp`, `durationMs`, `reproductionSteps`
