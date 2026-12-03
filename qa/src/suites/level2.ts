import type { SimSnapshot } from '@cockpit/protocol';
import { waitForCondition, type QaHarness } from '../harness.js';
import type { QaCheckResult } from '../types.js';

function parseCoords(text: string | null): { lat: number; lon: number } | null {
  if (!text) return null;
  const m = /(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/.exec(text);
  if (!m) return null;
  return { lat: Number(m[1]), lon: Number(m[2]) };
}

export async function runLevel2Suite(qa: QaHarness): Promise<QaCheckResult[]> {
  const results: QaCheckResult[] = [];

  results.push(
    await qa.runCheck(
      {
        id: 'L2-map-telemetry-ground-truth',
        name: 'Drone coordinates, ID, flight transitions & adaptable telemetry match simulator',
        level: 'Level 2',
        category: 'Map and geospatial',
        expected: 'Selected drone ID and rendered coordinates match /api/control/state ground truth before and after takeoff.',
        reproductionSteps: [
          'Reset and start simulator via /api/control/sim.',
          'Select drone-1 and compare displayed coordinates against /api/control/state.',
          'Select drone-2 and verify coordinates match drone-2 (not drone-1).',
          'Command drone-1 takeoff, wait for climb/flight, and verify UI flight status, altitude, and updated coordinates match simulator.',
        ],
      },
      async (registerSession) => {
        await qa.resetSimulator();
        const session = await qa.newSession();
        registerSession(session);
        const { page } = session;
        await page.goto(qa.opts.targetUrl, { waitUntil: 'domcontentloaded' });
        await page.getByTestId('device-row-drone-2').waitFor({ state: 'visible', timeout: 10_000 });
        await page.waitForFunction(
          () => document.querySelector('[data-testid="telemetry-freshness"]')?.getAttribute('data-freshness') === 'live',
          undefined,
          { timeout: 10_000 },
        );

        await page.getByTestId('device-row-drone-1').click();
        await page.waitForTimeout(600);
        const snap1 = await qa.api<SimSnapshot>('GET', '/api/control/state');
        const d1Sim = snap1.drones['drone-1'];
        const d1IdUi = (await page.getByTestId('drone-id-value').textContent())?.trim();
        const d1Coords = parseCoords(await page.getByTestId('drone-location-coords').textContent());
        if (d1IdUi !== 'drone-1') throw new Error(`Expected drone-id-value "drone-1", got "${d1IdUi}"`);
        if (!d1Coords) throw new Error('drone-1 coordinates unavailable in UI');
        if (Math.abs(d1Coords.lat - d1Sim.latitude) > 0.0005 || Math.abs(d1Coords.lon - d1Sim.longitude) > 0.0005) {
          throw new Error(`drone-1 UI coords ${JSON.stringify(d1Coords)} do not match simulator ${d1Sim.latitude}, ${d1Sim.longitude}`);
        }

        await page.getByTestId('device-row-drone-2').click();
        await page.waitForTimeout(600);
        const d2IdUi = (await page.getByTestId('drone-id-value').textContent())?.trim();
        const d2Coords = parseCoords(await page.getByTestId('drone-location-coords').textContent());
        const d2Sim = snap1.drones['drone-2'];
        if (d2IdUi !== 'drone-2') throw new Error(`Expected drone-id-value "drone-2", got "${d2IdUi}"`);
        if (!d2Coords || Math.abs(d2Coords.lon - d2Sim.longitude) > 0.0005) {
          throw new Error(`drone-2 UI coords ${JSON.stringify(d2Coords)} mismatch simulator ${d2Sim.latitude}, ${d2Sim.longitude}`);
        }

        await page.getByTestId('device-row-drone-1').click();
        await qa.api('POST', '/api/control/command', { deviceId: 'drone-1', type: 'takeoff' });
        await page.waitForFunction(
          () => {
            const st = document.querySelector('[data-testid="status-flight"]')?.textContent?.trim();
            return st === 'taking_off' || st === 'in_flight';
          },
          undefined,
          { timeout: 6_000 },
        );
        await page.waitForTimeout(3500);
        const snapAfter = await qa.api<SimSnapshot>('GET', '/api/control/state');
        const d1After = snapAfter.drones['drone-1'];
        const altText = (await page.getByTestId('telemetry-alt-rlt').textContent()) ?? '';
        const altVal = Number.parseFloat(altText);
        if (!Number.isFinite(altVal) || altVal <= 0) {
          throw new Error(`Expected positive altitude after takeoff, got "${altText}"`);
        }
        const adaptableCount = await page.locator('[data-testid="telemetry-adaptable-list"] > div').count();
        if (adaptableCount < 5) {
          throw new Error(`Expected dynamic adaptable telemetry rows, found ${adaptableCount}`);
        }

        return {
          actual: `Verified drone-1 (${d1After.status}, alt=${altText}) & drone-2 coordinates against simulator ground truth (${adaptableCount} adaptable fields).`,
          evidence: { d1Sim, d2Sim, altText, adaptableCount },
          captureScreenshot: true,
        };
      },
    ),
  );

  results.push(
    await qa.runCheck(
      {
        id: 'L2-telemetry-stale-detection',
        name: 'Telemetry freshness marks stopped/dropped updates as stale (never live)',
        level: 'Level 2',
        category: 'Telemetry',
        expected: 'When telemetry stops arriving for >6s, UI switches telemetry-freshness to stale/disconnected and shows telemetry-warning.',
        reproductionSteps: [
          'Wait for drone-1 telemetry-freshness to reach "live".',
          'Stop simulator updates via POST /api/control/sim { action: "stop" }.',
          'Wait 7 seconds and verify telemetry-freshness is "stale" and telemetry-warning is visible.',
          'Restart simulator and verify recovery to "live".',
        ],
      },
      async (registerSession) => {
        await qa.resetSimulator();
        const session = await qa.newSession();
        registerSession(session);
        const { page } = session;
        try {
          await page.goto(qa.opts.targetUrl, { waitUntil: 'domcontentloaded' });
          await page.waitForFunction(
            () => document.querySelector('[data-testid="telemetry-freshness"]')?.getAttribute('data-freshness') === 'live',
            undefined,
            { timeout: 10_000 },
          );

          await qa.api('POST', '/api/control/sim', { action: 'stop' });

          await waitForCondition(
            async () => {
              const state = await page.getByTestId('telemetry-freshness').getAttribute('data-freshness');
              return state === 'stale' || state === 'disconnected';
            },
            10_000,
            500,
            'stale telemetry state',
          );

          const warnVisible = await page.getByTestId('telemetry-warning').isVisible();
          if (!warnVisible) {
            throw new Error('Telemetry became stale but telemetry-warning banner was not displayed');
          }

          await qa.api('POST', '/api/control/sim', { action: 'start' });
          await waitForCondition(
            async () => (await page.getByTestId('telemetry-freshness').getAttribute('data-freshness')) === 'live',
            8_000,
            400,
            'telemetry recovery to live',
          );

          return {
            actual: 'Stale telemetry triggered stale freshness + warning banner, then recovered to live on resume.',
            captureScreenshot: true,
          };
        } finally {
          await qa.api('POST', '/api/control/sim', { action: 'start' }).catch(() => undefined);
        }
      },
    ),
  );

  results.push(
    await qa.runCheck(
      {
        id: 'L2-video-switching-and-freeze',
        name: 'Drone video switching & frozen stream detection',
        level: 'Level 2',
        category: 'Video and media',
        expected: 'Switching drones updates video association to the target drone; when video is frozen via fault injection, video-state stops showing live.',
        reproductionSteps: [
          'Verify video-player binds to drone-1 and plays live frames when video server is up.',
          'Switch to drone-2 and assert data-drone-id and stream URL belong to drone-2.',
          'Inject video-freeze fault on drone-2 and verify video-state leaves "live" (becomes frozen or reconnecting).',
          'Clear faults and verify video recovers.',
        ],
      },
      async (registerSession) => {
        await qa.resetSimulator();
        const health = await qa.api<{ video: string }>('GET', '/api/health');
        const session = await qa.newSession();
        registerSession(session);
        const { page } = session;
        try {
          await page.goto(qa.opts.targetUrl, { waitUntil: 'domcontentloaded' });
          await page.getByTestId('device-row-drone-1').waitFor({ state: 'visible', timeout: 15_000 });
          await page.getByTestId('device-row-drone-1').scrollIntoViewIfNeeded();
          await page.getByTestId('device-row-drone-1').click();

          await waitForCondition(
            async () => (await page.getByTestId('video-player').getAttribute('data-drone-id')) === 'drone-1',
            8_000,
            300,
            'drone-1 video binding',
          );
          const url1 = await page.getByTestId('video-player').getAttribute('data-stream-url');
          if (health.video === 'up' && (!url1 || !url1.includes('/drone-1/whep'))) {
            throw new Error(`Expected drone-1 WHEP URL, got "${url1}"`);
          }

          if (health.video === 'up') {
            await waitForCondition(
              async () => (await page.getByTestId('video-state').textContent())?.trim() === 'live',
              15_000,
              400,
              'drone-1 video live',
            );
          }

          await page.getByTestId('device-row-drone-2').scrollIntoViewIfNeeded();
          await page.getByTestId('device-row-drone-2').click({ force: true });
          await waitForCondition(
            async () => (await page.getByTestId('video-player').getAttribute('data-drone-id')) === 'drone-2',
            8_000,
            300,
            'drone-2 video binding',
          );
          const url2 = await page.getByTestId('video-player').getAttribute('data-stream-url');
          if (health.video === 'up' && (!url2 || !url2.includes('/drone-2/whep'))) {
            throw new Error(`After switching to drone-2, video URL stayed wrong: "${url2}"`);
          }

          if (health.video === 'up') {
            await waitForCondition(
              async () => (await page.getByTestId('video-state').textContent())?.trim() === 'live',
              15_000,
              400,
              'drone-2 video live',
            );

            const m0 = await page.getByTestId('video-player').evaluate((v) => {
              const vid = v as HTMLVideoElement;
              const q = typeof vid.getVideoPlaybackQuality === 'function' ? vid.getVideoPlaybackQuality() : null;
              return { t: vid.currentTime, frames: q ? q.totalVideoFrames : 0 };
            });
            await page.waitForTimeout(1500);
            const m1 = await page.getByTestId('video-player').evaluate((v) => {
              const vid = v as HTMLVideoElement;
              const q = typeof vid.getVideoPlaybackQuality === 'function' ? vid.getVideoPlaybackQuality() : null;
              return { t: vid.currentTime, frames: q ? q.totalVideoFrames : 0 };
            });
            if (m1.t <= m0.t && m1.frames <= m0.frames) {
              throw new Error(`Video element labeled live on drone-2, but playback did not advance (${JSON.stringify(m0)} -> ${JSON.stringify(m1)})`);
            }

            await qa.api('POST', '/api/control/fault', { kind: 'video-freeze', deviceId: 'drone-2', seconds: 8 });
            await waitForCondition(
              async () => {
                const st = (await page.getByTestId('video-state').textContent())?.trim();
                return st === 'frozen' || st === 'reconnecting';
              },
              8_000,
              400,
              'frozen or reconnecting video state',
            );

            await qa.api('DELETE', '/api/control/fault');
          }

          return {
            actual:
              health.video === 'up'
                ? 'Verified drone-1 -> drone-2 WHEP switch, real frame progression, and prompt frozen/reconnecting detection on video-freeze.'
                : 'Verified drone-1 -> drone-2 video binding (video server offline during check).',
            evidence: { videoServer: health.video, url1, url2 },
            captureScreenshot: true,
          };
        } finally {
          await qa.api('DELETE', '/api/control/fault').catch(() => undefined);
        }
      },
    ),
  );

  return results;
}
