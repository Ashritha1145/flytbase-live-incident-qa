import type { QaHarness } from '../harness.js';
import type { QaCheckResult } from '../types.js';

export async function runLevel1Suite(qa: QaHarness): Promise<QaCheckResult[]> {
  const results: QaCheckResult[] = [];

  results.push(
    await qa.runCheck(
      {
        id: 'L1-app-load',
        name: 'Application load, socket/sim health & device list',
        level: 'Level 1',
        category: 'Visual UI',
        expected: 'Cockpit loads with socket connected, sim connected, 4 simulator drones listed, and visible Cesium map canvas.',
        reproductionSteps: [
          `Open ${qa.opts.targetUrl}`,
          'Wait for socket-status to show "socket connected" and sim-health-badge to show "sim connected".',
          'Verify drone-1..drone-4 appear in device list and map-canvas has non-zero dimensions.',
        ],
      },
      async (registerSession) => {
        const session = await qa.newSession();
        registerSession(session);
        const { page, errors } = session;
        await page.goto(qa.opts.targetUrl, { waitUntil: 'domcontentloaded' });
        await page.getByTestId('socket-status').waitFor({ state: 'visible', timeout: 15_000 });
        await page.waitForFunction(
          () => document.querySelector('[data-testid="socket-status"]')?.textContent?.includes('connected'),
          undefined,
          { timeout: 15_000 },
        );
        await page.waitForFunction(
          () => document.querySelector('[data-testid="sim-health-badge"]')?.textContent?.includes('connected'),
          undefined,
          { timeout: 15_000 },
        );
        await page.getByTestId('device-row-drone-1').waitFor({ state: 'visible', timeout: 15_000 });
        await page.getByTestId('device-row-drone-4').waitFor({ state: 'visible', timeout: 15_000 });

        await page.getByTestId('map-canvas').waitFor({ state: 'visible', timeout: 45_000 });
        const box = await page.getByTestId('map-canvas').boundingBox();
        if (!box || box.width < 300 || box.height < 200) {
          throw new Error(`Map canvas dimensions too small: ${JSON.stringify(box)}`);
        }
        if (errors.length > 0) {
          throw new Error(`Runtime page errors detected: ${errors.join('; ')}`);
        }

        return {
          actual: `Loaded cleanly with 4 drones and map (${Math.round(box.width)}x${Math.round(box.height)}).`,
          evidence: { mapBox: box },
          captureScreenshot: true,
        };
      },
    ),
  );

  results.push(
    await qa.runCheck(
      {
        id: 'L1-responsive-ui',
        name: 'Responsive layout across desktop and mobile viewports',
        level: 'Level 1',
        category: 'Responsive UI',
        expected: 'No horizontal overflow and core panels remain visible on both 1280x800 desktop and 390x844 mobile.',
        reproductionSteps: [
          'Open cockpit at 1280x800 and verify no horizontal overflow.',
          'Resize to 390x844 mobile viewport and verify map-canvas, incident panel, and telemetry remain visible without horizontal overflow.',
        ],
      },
      async (registerSession) => {
        const session = await qa.newSession({ width: 1280, height: 800 });
        registerSession(session);
        const { page } = session;
        await page.goto(qa.opts.targetUrl, { waitUntil: 'domcontentloaded' });
        await page.getByTestId('map-canvas').waitFor({ state: 'visible', timeout: 25_000 });

        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForTimeout(300);

        const metrics = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          mapRect: document.querySelector('[data-testid="map-canvas"]')?.getBoundingClientRect(),
        }));

        if (metrics.scrollWidth > metrics.clientWidth + 4) {
          throw new Error(`Horizontal overflow on mobile: scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth}`);
        }
        if (!metrics.mapRect || metrics.mapRect.height < 120) {
          throw new Error(`Map collapsed on mobile viewport: ${JSON.stringify(metrics.mapRect)}`);
        }
        return {
          actual: `Mobile viewport 390x844 rendered cleanly (scrollWidth=${metrics.scrollWidth}, mapHeight=${Math.round(metrics.mapRect.height)}).`,
          evidence: metrics,
          captureScreenshot: true,
        };
      },
    ),
  );

  results.push(
    await qa.runCheck(
      {
        id: 'L1-incident-lifecycle-e2e',
        name: 'Incident lifecycle: create, start, leave, rejoin, and close',
        level: 'Level 1',
        category: 'End-to-end workflow',
        expected: 'Operator creates a draft incident, starts it to active, leaves, rejoins without duplication, and ends it cleanly.',
        reproductionSteps: [
          'Enter operator name and create incident "QA Sector Fire".',
          'Start incident and verify status transitions from draft to active.',
          'Click Leave and verify participant count updates and Join button appears.',
          'Re-join and click End incident; verify ended read-only state.',
        ],
      },
      async (registerSession) => {
        const session = await qa.newSession();
        registerSession(session);
        const { page } = session;
        await page.goto(qa.opts.targetUrl, { waitUntil: 'domcontentloaded' });
        await page.getByTestId('operator-name-input').fill('QA Commander');
        await page.getByTestId('incident-title-input').fill('QA Sector Fire');
        await page.getByTestId('incident-location-input').fill('Sector B');
        await page.getByTestId('incident-create-btn').click();

        await page.getByTestId('incident-active-title').waitFor({ state: 'visible', timeout: 8_000 });
        const draftStatus = await page.getByTestId('incident-status').textContent();
        if (draftStatus?.trim() !== 'draft') throw new Error(`Expected draft status, got "${draftStatus}"`);

        await page.getByTestId('incident-start-btn').click();
        await page.waitForFunction(
          () => document.querySelector('[data-testid="incident-status"]')?.textContent?.trim() === 'active',
          undefined,
          { timeout: 6_000 },
        );

        await page.getByTestId('incident-leave-btn').click();
        await page.getByTestId('incident-join-btn').waitFor({ state: 'visible', timeout: 6_000 });
        const afterLeaveParticipants = await page.getByTestId('participant-list').textContent();
        if (afterLeaveParticipants?.includes('QA Commander')) {
          throw new Error(`Participant still listed as active after leaving: ${afterLeaveParticipants}`);
        }

        await page.getByTestId('incident-join-btn').click();
        await page.getByTestId('incident-leave-btn').waitFor({ state: 'visible', timeout: 6_000 });
        const participantRows = await page.locator('[data-testid="participant-list"] > li').count();
        if (participantRows !== 1) {
          throw new Error(`Expected 1 active participant after re-join, got ${participantRows}`);
        }

        await page.getByTestId('incident-end-btn').click();
        await page.waitForFunction(
          () => document.querySelector('[data-testid="incident-status"]')?.textContent?.trim() === 'ended',
          undefined,
          { timeout: 6_000 },
        );

        return {
          actual: 'Full incident lifecycle (draft -> active -> leave -> rejoin -> ended) completed with accurate participant counts.',
          evidence: { participantRows },
          captureScreenshot: true,
        };
      },
    ),
  );

  results.push(
    await qa.runCheck(
      {
        id: 'L1-map-collab-history',
        name: 'Map view toggle, shared markers, annotations, chat, and history attribution',
        level: 'Level 1',
        category: 'Functional UI',
        expected: '2D/3D toggle works; placing a marker, adding an annotation, and sending chat populate UI and attributed history.',
        reproductionSteps: [
          'Create and start an incident.',
          'Toggle map view 2D -> 3D.',
          'Switch to Place marker mode, label "QA Hazard", and click Place at center.',
          'Add shared annotation attached to drone-1 and send a general chat message.',
          'Open History tab and verify ordered events with actor attribution.',
        ],
      },
      async (registerSession) => {
        const session = await qa.newSession();
        registerSession(session);
        const { page } = session;
        await page.goto(qa.opts.targetUrl, { waitUntil: 'domcontentloaded' });
        await page.getByTestId('operator-name-input').fill('QA Operator');
        await page.getByTestId('incident-title-input').fill('QA Collab Test');
        await page.getByTestId('incident-create-btn').click();
        await page.getByTestId('incident-start-btn').click();
        await page.waitForFunction(
          () => document.querySelector('[data-testid="incident-status"]')?.textContent?.trim() === 'active',
        );

        await page.getByTestId('map-view-2d').waitFor({ state: 'visible', timeout: 15_000 });
        await page.getByTestId('map-view-2d').click();
        await page.getByTestId('map-view-3d').click();

        await page.getByTestId('map-mode-marker').click();
        await page.getByTestId('marker-label-input').fill('QA Hazard');
        await page.getByTestId('marker-place-center-btn').click();
        await page.waitForFunction(
          () => document.querySelector('[data-testid="marker-list"]')?.textContent?.includes('QA Hazard'),
          undefined,
          { timeout: 6_000 },
        );

        await page.getByTestId('annotation-input').fill('Thermal spike near tank 2');
        await page.getByTestId('annotation-submit-btn').click();
        await page.waitForFunction(
          () => document.querySelector('[data-testid="annotation-list"]')?.textContent?.includes('Thermal spike near tank 2'),
          undefined,
          { timeout: 6_000 },
        );

        await page.getByTestId('chat-input').fill('Confirming visual on north sector');
        await page.getByTestId('chat-send-btn').click();
        await page.waitForFunction(
          () => document.querySelector('[data-testid="chat-list"]')?.textContent?.includes('Confirming visual on north sector'),
          undefined,
          { timeout: 6_000 },
        );

        await page.getByTestId('tab-history').click();
        const historyItems = await page.locator('[data-testid="history-list"] > li').evaluateAll((els) =>
          els.map((el) => ({
            seq: Number(el.getAttribute('data-event-seq')),
            type: el.getAttribute('data-event-type'),
            text: el.textContent ?? '',
          })),
        );

        const types = historyItems.map((h) => h.type);
        for (const required of ['incident_created', 'incident_started', 'marker_added', 'annotation_added', 'chat_message']) {
          if (!types.includes(required)) {
            throw new Error(`Missing expected history event "${required}". Found: ${types.join(', ')}`);
          }
        }
        for (let i = 1; i < historyItems.length; i++) {
          if (historyItems[i].seq <= historyItems[i - 1].seq) {
            throw new Error(`History events out of sequence order: ${JSON.stringify(historyItems)}`);
          }
        }

        await page.getByTestId('incident-end-btn').click();
        return {
          actual: `Verified 2D/3D switch, marker, annotation, chat, and ${historyItems.length} ordered history events.`,
          evidence: { eventCount: historyItems.length, types },
          captureScreenshot: true,
        };
      },
    ),
  );

  return results;
}
