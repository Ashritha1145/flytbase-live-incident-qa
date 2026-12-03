import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORG_ID } from '@cockpit/protocol';
import { parseInitialBugs } from './control/bugs.js';

const env = process.env;
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const repoVideoSamples = resolve(repoRoot, 'video', 'samples');

function defaultSampleFiles(): string[] {
  if (env.VIDEO_SAMPLE_FILES) {
    return env.VIDEO_SAMPLE_FILES.split(',').map((s) => s.trim()).filter(Boolean);
  }
  const localFiles = [1, 2, 3, 4].map((n) => resolve(repoVideoSamples, `sample-${n}.mp4`));
  if (!existsSync('/samples/sample-1.mp4') && localFiles.every((f) => existsSync(f))) {
    return localFiles;
  }
  return ['/samples/sample-1.mp4', '/samples/sample-2.mp4', '/samples/sample-3.mp4', '/samples/sample-4.mp4'];
}

export const config = {
  port: Number(env.PORT ?? 4000),
  simSharedSecret: env.SIM_SHARED_SECRET ?? 'sim-secret',
  simUrl: env.SIM_URL ?? 'http://localhost:4100',
  corsOrigin: (env.CORS_ORIGIN ?? '*').split(','),
  orgId: env.ORG_ID ?? ORG_ID,
  videoApiUrl: env.VIDEO_API_URL ?? 'http://localhost:9997',
  videoRtspInternal: env.VIDEO_RTSP_INTERNAL ?? 'rtsp://localhost:8554',
  videoWhepPublicUrl: env.VIDEO_WHEP_PUBLIC_URL ?? 'http://localhost:8889',
  videoSampleFiles: defaultSampleFiles(),
  videoAutostart: (env.VIDEO_AUTOSTART ?? 'true') === 'true',
  incidentStoreFile: env.INCIDENT_STORE_FILE ?? '.data/incidents.json',
  initialBugs: parseInitialBugs(env.BUG_INJECT),
  qaRunsDir: env.QA_RUNS_DIR ? resolve(env.QA_RUNS_DIR) : resolve(repoRoot, '.data', 'qa-runs'),
  qaTargetUrl: env.QA_TARGET_URL ?? 'http://localhost:5173',
};
