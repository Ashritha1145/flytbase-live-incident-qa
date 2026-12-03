import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import type { QaCategory, QaCheckResult, QaLevel } from './types.js';

export interface QaContextOptions {
  targetUrl: string;
  apiUrl: string;
  screenshotDir: string;
}

export interface CheckExecution {
  actual: string;
  evidence?: Record<string, unknown>;
  captureScreenshot?: boolean;
}

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];

export async function launchQaBrowser(): Promise<Browser> {
  const executablePath = CHROME_CANDIDATES.find((p) => existsSync(p));
  const args = [
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--disable-gpu-vsync',
    '--autoplay-policy=no-user-gesture-required',
    '--no-sandbox',
  ];
  return chromium.launch({
    headless: true,
    executablePath,
    channel: executablePath ? undefined : 'chrome',
    args,
  });
}

export class QaHarness {
  constructor(
    public readonly browser: Browser,
    public readonly opts: QaContextOptions,
  ) {
    mkdirSync(opts.screenshotDir, { recursive: true });
  }

  async newSession(viewport = { width: 1280, height: 800 }): Promise<{ context: BrowserContext; page: Page; errors: string[] }> {
    const context = await this.browser.newContext({ viewport });
    // Prevent external Google Fonts CDN latency from stalling document.fonts.ready without triggering ERR_FAILED console errors
    await context.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) =>
      route.fulfill({ status: 200, contentType: 'text/css', body: '' }),
    );
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        const locUrl = msg.location()?.url ?? '';
        // Ignore expected WebRTC transient logs and external Cesium Ion/tile 401 fallbacks when no token is configured
        const isExternal401 = text.includes('status of 401') && !locUrl.includes('localhost');
        if (!text.includes('ERR_CONNECTION_REFUSED') && !text.includes('WHEP') && !isExternal401) {
          errors.push(`console.error: ${text}`);
        }
      }
    });
    return { context, page, errors };
  }

  async api<T = unknown>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.opts.apiUrl}${path}`, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) {
      throw new Error(`${method} ${path} failed (${res.status}): ${json?.error ?? 'unknown error'}`);
    }
    return json;
  }

  async resetSimulator(): Promise<void> {
    await this.api('DELETE', '/api/control/fault');
    await this.api('POST', '/api/control/sim', { action: 'reset', speed: 1 });
    await this.api('POST', '/api/control/sim', { action: 'start', speed: 1 });
    await this.api('POST', '/api/control/video', { action: 'start' });
  }

  async screenshot(page: Page, name: string): Promise<string> {
    const safe = name.replace(/[^a-zA-Z0-9_-]/g, '_');
    const filePath = join(this.opts.screenshotDir, `${safe}.png`);
    await page.screenshot({ path: filePath, fullPage: false });
    return filePath;
  }

  async runCheck(
    meta: {
      id: string;
      name: string;
      level: QaLevel;
      category: QaCategory;
      expected: string;
      reproductionSteps: string[];
    },
    fn: (registerSession: (session: { context: BrowserContext; page: Page }) => void) => Promise<CheckExecution>,
  ): Promise<QaCheckResult> {
    const started = Date.now();
    const sessions: Array<{ context: BrowserContext; page: Page }> = [];
    const registerSession = (s: { context: BrowserContext; page: Page }) => {
      sessions.push(s);
    };
    try {
      const result = await fn(registerSession);
      let screenshotPath: string | undefined;
      const primaryPage = sessions[0]?.page;
      if (result.captureScreenshot && primaryPage) {
        screenshotPath = await this.screenshot(primaryPage, `${meta.id}-pass`);
      }
      const out: QaCheckResult = {
        ...meta,
        actual: result.actual,
        status: 'pass',
        screenshotPath,
        evidence: result.evidence,
        timestamp: Date.now(),
        durationMs: Date.now() - started,
      };
      console.log(`  [PASS] ${out.id} (${out.durationMs}ms) - ${out.actual}`);
      return out;
    } catch (err) {
      const msg = (err as Error).message || String(err);
      let screenshotPath: string | undefined;
      for (let idx = 0; idx < sessions.length; idx++) {
        try {
          const p = await this.screenshot(sessions[idx].page, idx === 0 ? `${meta.id}-fail` : `${meta.id}-fail-${idx}`);
          if (idx === 0) screenshotPath = p;
        } catch {
          // Ignore screenshot failure if page crashed
        }
      }
      const out: QaCheckResult = {
        ...meta,
        actual: msg,
        status: 'fail',
        failureExplanation: msg,
        screenshotPath,
        timestamp: Date.now(),
        durationMs: Date.now() - started,
      };
      console.log(`  [FAIL] ${out.id} (${out.durationMs}ms) - ${out.actual}`);
      return out;
    } finally {
      for (const s of sessions) {
        await s.context.close().catch(() => undefined);
      }
    }
  }
}

export async function waitForCondition(
  fn: () => Promise<boolean>,
  timeoutMs = 15_000,
  intervalMs = 300,
  label = 'condition',
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`);
}
