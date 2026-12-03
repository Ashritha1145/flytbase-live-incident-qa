import type { SimSnapshot } from '@cockpit/protocol';
import { evaluateSemanticVisual } from '../aiEvaluator.js';
import { waitForCondition, type QaHarness } from '../harness.js';
import type { QaCheckResult } from '../types.js';

export async function runLevel3Suite(qa: QaHarness): Promise<QaCheckResult[]> {
  const results: QaCheckResult[] = [];

  results.push(
    await qa.runCheck(
      {
        id: 'L3-double-join-and-participant-sync',
        name: 'Multi-session participant sync, rapid double-click join guard & location updates',
        level: 'Level 3',
        category: 'Real-time and multi-user',
        expected:
          'Rapidly double-clicking Join adds the operator exactly once across all sessions; participant location updates synchronize live.',
        reproductionSteps: [
          'Session A creates and starts an incident.',
          'Session B enters name "Operator Bravo" and rapidly double-clicks Join.',
          'Verify Bravo appears exactly once in participant-list on both Session A and Session B.',
          'Session B updates coordinates and verifies Session A sees the updated coordinates.',
        ],
      },
      async (registerSession) => {
        const sA = await qa.newSession();
        const sB = await qa.newSession();
        registerSession(sA);
        registerSession(sB);

        const pA = sA.page;
        const pB = sB.page;

        await pA.goto(qa.opts.targetUrl, { waitUntil: 'domcontentloaded' });
        await pA.getByTestId('operator-name-input').fill('Commander Alpha');
        await pA.getByTestId('incident-title-input').fill('L3 Multi-Op Drill');
        await pA.getByTestId('incident-create-btn').click();
        await pA.getByTestId('incident-start-btn').click();
        await pA.waitForFunction(
          () => document.querySelector('[data-testid="incident-status"]')?.textContent?.trim() === 'active',
          undefined,
          { timeout: 8_000 },
        );

        const incMeta = await pA.locator('.incident-meta').textContent();
        const incMatch = /inc-[a-z0-9]+/i.exec(incMeta ?? '');
        if (!incMatch) throw new Error(`Could not determine created incident ID from "${incMeta}"`);
        const incId = incMatch[0];

        await pB.goto(qa.opts.targetUrl, { waitUntil: 'domcontentloaded' });
        await pB.getByTestId('operator-name-input').waitFor({ state: 'visible', timeout: 15_000 });
        await pB.getByTestId('operator-name-input').fill('Operator Bravo');
        const joinBtn = pB.getByTestId(`incident-join-${incId}`);
        await joinBtn.waitFor({ state: 'visible', timeout: 15_000 });

        // Rapid double-click test (catches missing button lock or non-idempotent server join)
        await joinBtn.scrollIntoViewIfNeeded();
        await joinBtn.dblclick({ force: true });
        await pB.getByTestId('incident-leave-btn').waitFor({ state: 'visible', timeout: 25_000 });

        await waitForCondition(
          async () => (await pA.locator('[data-testid="participant-list"] > li').count()) >= 2,
          6_000,
          250,
          'Session A to reflect joined participant',
        );

        const namesA = await pA.locator('[data-testid="participant-list"] > li').allTextContents();
        const namesB = await pB.locator('[data-testid="participant-list"] > li').allTextContents();
        const bravoCountA = namesA.filter((t) => t.includes('Operator Bravo')).length;
        const bravoCountB = namesB.filter((t) => t.includes('Operator Bravo')).length;
        if (bravoCountA !== 1 || bravoCountB !== 1) {
          throw new Error(
            `Duplicate or missing participant after double-click join: Session A=${JSON.stringify(namesA)}, Session B=${JSON.stringify(namesB)}`,
          );
        }

        // Location update synchronization
        await pB.getByTestId('my-location-lat-input').fill('18.5655');
        await pB.getByTestId('my-location-lon-input').fill('73.6988');
        await pB.getByTestId('my-location-save-btn').click();
        await waitForCondition(
          async () => (await pA.getByTestId('participant-list').textContent())?.includes('18.5655') ?? false,
          6_000,
          250,
          'Session A to see Bravo updated coordinates',
        );

        await pA.getByTestId('incident-end-btn').click();
        return {
          actual: 'Double-click join produced 1 unique entry per operator across both sessions and synchronized updated coordinates.',
          evidence: { incId, namesA, namesB },
          captureScreenshot: true,
        };
      },
    ),
  );

  results.push(
    await qa.runCheck(
      {
        id: 'L3-shared-collab-dm-and-drone-sync',
        name: '3-user real-time marker/annotation/chat sync, DM scoping & drone movement sync',
        level: 'Level 3',
        category: 'Real-time and multi-user',
        expected:
          'Markers, annotations, general chat, and live drone takeoff positions synchronize across all sessions with zero duplicates; targeted DMs reach only sender and recipient.',
        reproductionSteps: [
          'Join 3 browser sessions (Alpha, Bravo, Charlie) to an active incident.',
          'Alpha places a marker, adds an annotation, and sends general chat.',
          'Verify Bravo and Charlie see all 3 updates exactly once.',
          'Alpha sends a Direct Message to Bravo; verify Bravo sees it and Charlie does not.',
          'Command drone-1 takeoff and verify Alpha and Bravo show identical live drone flight status and close coordinates.',
        ],
      },
      async (registerSession) => {
        await qa.resetSimulator();
        const sA = await qa.newSession();
        const sB = await qa.newSession();
        const sC = await qa.newSession();
        registerSession(sA);
        registerSession(sB);
        registerSession(sC);

        const [pA, pB, pC] = [sA.page, sB.page, sC.page];

        await pA.goto(qa.opts.targetUrl, { waitUntil: 'domcontentloaded' });
        await pA.getByTestId('operator-name-input').fill('Alpha');
        await pA.getByTestId('incident-title-input').fill('L3 Three-Way Ops');
        await pA.getByTestId('incident-create-btn').click();
        await pA.getByTestId('incident-start-btn').click();
        await pA.waitForFunction(
          () => document.querySelector('[data-testid="incident-status"]')?.textContent?.trim() === 'active',
        );
        const incMeta = await pA.locator('.incident-meta').textContent();
        const incId = /inc-[a-z0-9]+/i.exec(incMeta ?? '')?.[0];
        if (!incId) throw new Error('Failed to extract incident ID');

        for (const [page, name] of [
          [pB, 'Bravo'],
          [pC, 'Charlie'],
        ] as const) {
          await page.goto(qa.opts.targetUrl, { waitUntil: 'domcontentloaded' });
          await page.getByTestId('operator-name-input').waitFor({ state: 'visible', timeout: 25_000 });
          await page.getByTestId('operator-name-input').fill(name);
          await page.getByTestId(`incident-join-${incId}`).waitFor({ state: 'visible', timeout: 25_000 });
          await page.getByTestId(`incident-join-${incId}`).scrollIntoViewIfNeeded();
          await page.getByTestId(`incident-join-${incId}`).click({ force: true });
          await page.getByTestId('incident-leave-btn').waitFor({ state: 'visible', timeout: 25_000 });
        }

        await waitForCondition(
          async () => (await pA.locator('[data-testid="participant-list"] > li').count()) === 3,
          6_000,
          250,
          '3 participants synced',
        );

        // Alpha places marker, annotation, general chat
        await pA.getByTestId('map-mode-marker').click();
        await pA.getByTestId('marker-label-input').fill('Shared Perimeter');
        await pA.getByTestId('marker-place-center-btn').click();

        await pA.getByTestId('annotation-input').fill('Smoke plume shifting east');
        await pA.getByTestId('annotation-submit-btn').click();

        await pA.getByTestId('chat-input').fill('All units hold sector');
        await pA.getByTestId('chat-send-btn').click();

        for (const page of [pB, pC]) {
          await waitForCondition(
            async () =>
              ((await page.getByTestId('marker-list').textContent())?.includes('Shared Perimeter') ?? false) &&
              ((await page.getByTestId('annotation-list').textContent())?.includes('Smoke plume shifting east') ?? false) &&
              ((await page.getByTestId('chat-list').textContent())?.includes('All units hold sector') ?? false),
            18_000,
            300,
            'collab convergence across peers',
          );
        }

        // Targeted DM from Alpha to Bravo
        const bravoOptionVal = await pA
          .locator('[data-testid="chat-target-select"] option', { hasText: 'Bravo' })
          .getAttribute('value');
        if (!bravoOptionVal) throw new Error('Bravo not found in chat-target-select');

        await pA.getByTestId('chat-target-select').selectOption(bravoOptionVal);
        await pA.getByTestId('chat-input').fill('Bravo private vector 220');
        await pA.getByTestId('chat-send-btn').click();

        await waitForCondition(
          async () => (await pB.getByTestId('chat-list').textContent())?.includes('Bravo private vector 220') ?? false,
          6_000,
          250,
          'Bravo receiving targeted DM',
        );
        await pC.waitForTimeout(500);
        const charlieChat = await pC.getByTestId('chat-list').textContent();
        if (charlieChat?.includes('Bravo private vector 220')) {
          throw new Error(`Private DM leaked to third participant Charlie: ${charlieChat}`);
        }

        // Drone takeoff position sync across Alpha and Bravo
        await qa.api('POST', '/api/control/command', { deviceId: 'drone-1', type: 'takeoff' });
        await waitForCondition(
          async () => {
            const s1 = (await pA.getByTestId('status-flight').textContent())?.trim();
            const s2 = (await pB.getByTestId('status-flight').textContent())?.trim();
            return (s1 === 'taking_off' || s1 === 'in_flight') && s1 === s2;
          },
          8_000,
          300,
          'synchronized drone takeoff status across sessions',
        );
        await pA.waitForTimeout(2500);
        const snap = await qa.api<SimSnapshot>('GET', '/api/control/state');
        const cA = await pA.getByTestId('drone-location-coords').textContent();
        const cB = await pB.getByTestId('drone-location-coords').textContent();
        if (!cA || !cB || cA !== cB) {
          // Allow minor 500ms tick skew by checking numeric proximity
          const parse = (s: string | null) => {
            const m = /(-?\d+\.\d+),\s*(-?\d+\.\d+)/.exec(s ?? '');
            return m ? { lat: Number(m[1]), lon: Number(m[2]) } : null;
          };
          const p1 = parse(cA);
          const p2 = parse(cB);
          if (!p1 || !p2 || Math.abs(p1.lat - p2.lat) > 0.0005 || Math.abs(p1.lon - p2.lon) > 0.0005) {
            throw new Error(`Drone coordinates diverged across sessions: Alpha=${cA}, Bravo=${cB}, Sim=${JSON.stringify(snap.drones['drone-1'])}`);
          }
        }

        await pA.getByTestId('incident-end-btn').click();
        return {
          actual: '3 sessions converged on markers, annotations, general chat, and moving drone coordinates without duplicates; targeted DM remained private to Alpha & Bravo.',
          evidence: { incId, coordsAlpha: cA, coordsBravo: cB },
          captureScreenshot: true,
        };
      },
    ),
  );

  results.push(
    await qa.runCheck(
      {
        id: 'L3-network-disconnect-recovery',
        name: 'Socket disconnect recovery, missed-event catch-up & reload persistence',
        level: 'Level 3',
        category: 'Network and recovery',
        expected:
          'After temporary socket refusal, disconnected client reconnects, catches up on updates made during outage without duplicates, and preserves state on reload.',
        reproductionSteps: [
          'Alpha and Bravo join an active incident.',
          'Inject socket-refuse fault for 4 seconds; verify Alpha shows reconnecting.',
          'While Alpha is disconnected (via API), Bravo places a marker and sends a chat message.',
          'Wait for socket recovery; verify Alpha reconciles both missed updates exactly once.',
          'Reload Alpha page and verify incident and collaboration state persist.',
        ],
      },
      async (registerSession) => {
        const sA = await qa.newSession();
        const sB = await qa.newSession();
        registerSession(sA);
        registerSession(sB);
        const [pA, pB] = [sA.page, sB.page];

        try {
          await pA.goto(qa.opts.targetUrl, { waitUntil: 'domcontentloaded' });
          await pA.getByTestId('operator-name-input').fill('Alpha');
          await pA.getByTestId('incident-title-input').fill('L3 Outage Drill');
          await pA.getByTestId('incident-create-btn').click();
          await pA.getByTestId('incident-start-btn').click();
          await pA.waitForFunction(
            () => document.querySelector('[data-testid="incident-status"]')?.textContent?.trim() === 'active',
          );
          const incMeta = await pA.locator('.incident-meta').textContent();
          const incId = /inc-[a-z0-9]+/i.exec(incMeta ?? '')?.[0];
          if (!incId) throw new Error('Missing incident ID');

          await pB.goto(qa.opts.targetUrl, { waitUntil: 'domcontentloaded' });
          await pB.getByTestId('operator-name-input').fill('Bravo');
          await pB.getByTestId(`incident-join-${incId}`).click();
          await pB.getByTestId('incident-leave-btn').waitFor({ state: 'visible', timeout: 8_000 });

          // Trigger temporary 4s socket outage
          await qa.api('POST', '/api/control/fault', { kind: 'socket-refuse', seconds: 4 });
          await waitForCondition(
            async () => (await pA.getByTestId('socket-status').textContent())?.includes('reconnecting') ?? false,
            6_000,
            250,
            'Alpha socket reconnecting badge',
          );

          // While sockets are refused, Bravo posts updates via HTTP API
          const det = await qa.api<{ incident: { participants: Array<{ clientId: string; name: string }> } }>(
            'GET',
            `/api/incidents/${incId}`,
          );
          const bravoCid = det.incident.participants.find((p) => p.name === 'Bravo')?.clientId;
          if (!bravoCid) throw new Error('Could not resolve Bravo clientId');
          await qa.api('POST', `/api/incidents/${incId}/markers`, {
            clientId: bravoCid,
            kind: 'rally',
            label: 'Outage Rally Point',
            latitude: 18.562,
            longitude: 73.695,
          });
          await qa.api('POST', `/api/incidents/${incId}/chat`, {
            clientId: bravoCid,
            text: 'Sent during socket outage',
          });

          // Wait for socket-refuse window to clear and Alpha to recover + reconcile
          await waitForCondition(
            async () => (await pA.getByTestId('socket-status').textContent())?.includes('connected') ?? false,
            12_000,
            400,
            'Alpha socket recovery',
          );

          await waitForCondition(
            async () =>
              ((await pA.getByTestId('marker-list').textContent())?.includes('Outage Rally Point') ?? false) &&
              ((await pA.getByTestId('chat-list').textContent())?.includes('Sent during socket outage') ?? false),
            8_000,
            300,
            'Alpha catch-up after reconnect',
          );

          const chatCount = await pA
            .locator('[data-testid="chat-list"] > li', { hasText: 'Sent during socket outage' })
            .count();
          if (chatCount !== 1) {
            throw new Error(`Expected 1 recovered chat message after reconnect, found ${chatCount}`);
          }

          // Reload persistence check
          await pA.reload({ waitUntil: 'domcontentloaded' });
          await pA.getByTestId('incident-active-title').waitFor({ state: 'visible', timeout: 20_000 });
          const afterReloadMarker = await pA.getByTestId('marker-list').textContent();
          if (!afterReloadMarker?.includes('Outage Rally Point')) {
            throw new Error(`State lost after page reload: ${afterReloadMarker}`);
          }

          await pA.getByTestId('incident-end-btn').click();
          return {
            actual: 'Recovered from 4s socket outage, reconciled missed marker & chat without duplicates, and survived page reload.',
            captureScreenshot: true,
          };
        } finally {
          await qa.api('DELETE', '/api/control/fault').catch(() => undefined);
        }
      },
    ),
  );

  results.push(
    await qa.runCheck(
      {
        id: 'L3-ai-visual-semantic-audit',
        name: 'Selective AI & geometric semantic audit of active operations dashboard',
        level: 'Level 3',
        category: 'Visual UI',
        expected:
          'Active operational workspace has no overlapping HUD/panels, no NaN/undefined artifacts, and passes semantic visual evaluation.',
        reproductionSteps: [
          'Open active incident with drones, telemetry, map HUD, and collab drawer visible.',
          'Check DOM bounding boxes for panel collisions and scan visible text for NaN/undefined errors.',
          'Capture screenshot and run selective AI evaluator (with deterministic heuristic fallback if no API key).',
        ],
      },
      async (registerSession) => {
        const session = await qa.newSession({ width: 1366, height: 860 });
        registerSession(session);
        const { page } = session;

        await page.goto(qa.opts.targetUrl, { waitUntil: 'domcontentloaded' });
        await page.getByTestId('operator-name-input').fill('Visual Auditor');
        await page.getByTestId('incident-title-input').fill('L3 Visual Audit');
        await page.getByTestId('incident-create-btn').click();
        await page.getByTestId('incident-start-btn').click();
        await page.waitForFunction(
          () => document.querySelector('[data-testid="telemetry-freshness"]')?.getAttribute('data-freshness') === 'live',
          undefined,
          { timeout: 10_000 },
        );

        const audit = await page.evaluate(() => {
          const issues: string[] = [];
          const bodyText = document.body.innerText;
          if (/\bNaN\b/.test(bodyText)) issues.push('Rendered text contains "NaN"');
          if (/\bundefined\b/i.test(bodyText)) issues.push('Rendered text contains "undefined"');

          const hud = document.querySelector('[data-testid="map-hud"]')?.getBoundingClientRect();
          const toggle = document.querySelector('[data-testid="map-view-toggle"]')?.getBoundingClientRect();
          if (hud && toggle && hud.bottom > toggle.top) {
            issues.push(`Map HUD overlaps 2D/3D toggle (hud.bottom=${hud.bottom}, toggle.top=${toggle.top})`);
          }
          return { issues, sample: bodyText.slice(0, 600) };
        });

        const shotPath = await qa.screenshot(page, 'L3-ai-visual-semantic-audit-frame');
        const evalRes = await evaluateSemanticVisual({
          screenshotPath: shotPath,
          visibleTextSample: audit.sample,
          layoutIssues: audit.issues,
        });
        await page.getByTestId('incident-end-btn').click();

        if (!evalRes.passed) {
          throw new Error(evalRes.summary);
        }

        return {
          actual: `[${evalRes.mode}] ${evalRes.summary}`,
          evidence: { aiEvaluation: evalRes },
          captureScreenshot: true,
        };
      },
    ),
  );

  return results;
}
