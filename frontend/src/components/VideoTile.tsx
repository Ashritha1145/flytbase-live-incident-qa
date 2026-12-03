import { useEffect, useRef, useState } from 'react';
import { useRuntimeBugs } from '../bugs/runtimeBugs';
import { useTelemetryStore } from '../store/telemetry.store';
import { TESTIDS } from '../testids';
import { formatAge } from '../utils/freshness';
import { playWhep, type WhepProgress } from './whep';

export function VideoTile({ embedded = false }: { embedded?: boolean }) {
  const selected = useTelemetryStore((s) => s.selectedDeviceId);
  const devices = useTelemetryStore((s) => s.devices);
  const device = devices.find((d) => d.id === selected);
  const droneId = device?.type === 'drone' ? device.id : device?.droneId;
  const video = useTelemetryStore((s) => (droneId ? s.data[droneId]?.video : undefined));
  const bugFrozenMasked = useRuntimeBugs((s) => s.active['video-frozen-masked'] === true);
  const bugSwitchStale = useRuntimeBugs((s) => s.active['video-switch-stale-url'] === true);
  const stickyTargetRef = useRef<{ droneId: string; url: string } | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  const rawEnabled = video?.enabled === true && !!video.url;
  if (bugSwitchStale) {
    if (!stickyTargetRef.current && droneId && rawEnabled && video?.url) {
      stickyTargetRef.current = { droneId, url: video.url };
    }
  } else {
    stickyTargetRef.current = null;
  }

  const effectiveDroneId = bugSwitchStale && stickyTargetRef.current ? stickyTargetRef.current.droneId : droneId;
  const effectiveUrl = bugSwitchStale && stickyTargetRef.current ? stickyTargetRef.current.url : video?.url;
  const enabled = rawEnabled && !!effectiveUrl;
  const streamKey = `${effectiveDroneId ?? 'none'}:${enabled ? effectiveUrl ?? '' : 'off'}`;
  const [progress, setProgress] = useState<WhepProgress & { key: string }>({
    key: streamKey,
    state: 'connecting',
    lastFrameAt: null,
    framesDecoded: 0,
  });
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    setProgress({ key: streamKey, state: 'connecting', lastFrameAt: null, framesDecoded: 0 });
    const el = videoRef.current;
    if (!enabled || !el || !effectiveUrl) return;
    return playWhep(effectiveUrl, el, (info) => setProgress({ ...info, key: streamKey }));
  }, [streamKey, enabled, effectiveUrl]);

  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [enabled]);

  const activeProgress =
    progress.key === streamKey
      ? progress
      : { key: streamKey, state: 'connecting' as const, lastFrameAt: null, framesDecoded: 0 };

  const frameAgeMs = activeProgress.lastFrameAt !== null ? Math.max(0, now - activeProgress.lastFrameAt) : null;
  const isFrozenByAge = enabled && activeProgress.state === 'playing' && frameAgeMs !== null && frameAgeMs > 1800;
  const computedState = !enabled
    ? 'off'
    : isFrozenByAge || activeProgress.state === 'stalled'
      ? 'frozen'
      : activeProgress.state === 'playing'
        ? 'live'
        : activeProgress.state;
  const effectiveState = enabled && bugFrozenMasked ? 'live' : computedState;
  const freshnessText = !enabled
    ? 'stream off'
    : effectiveState === 'live'
      ? `live · ${formatAge(frameAgeMs)}`
      : effectiveState === 'frozen'
        ? `frozen · ${formatAge(frameAgeMs)}`
        : `${effectiveState}${frameAgeMs !== null ? ` · ${formatAge(frameAgeMs)}` : ''}`;

  return (
    <div
      className={embedded ? 'video-tile video-tile-embedded' : 'video-tile'}
      data-drone-id={effectiveDroneId ?? ''}
      data-stream-url={effectiveUrl ?? ''}
      data-video-freshness={effectiveState}
    >
      <div className="video-header">
        <span>FPV {effectiveDroneId ? `· ${effectiveDroneId}` : ''}</span>
        <div className="video-header-badges">
          <span
            className={`muted video-state video-state-${effectiveState}`}
            data-testid={TESTIDS.videoState}
          >
            {effectiveState}
          </span>
          <span className="video-freshness-age" data-testid={TESTIDS.videoFreshness}>
            {freshnessText}
          </span>
        </div>
      </div>
      {enabled ? (
        <video
          key={`${effectiveDroneId ?? 'none'}:${effectiveUrl ?? ''}`}
          data-testid={TESTIDS.videoPlayer}
          data-state={effectiveState}
          data-drone-id={effectiveDroneId ?? ''}
          data-stream-url={effectiveUrl ?? ''}
          ref={videoRef}
          autoPlay
          muted
          playsInline
          className="video-player"
        />
      ) : (
        <div
          className="video-placeholder"
          data-testid={TESTIDS.videoPlayer}
          data-state="off"
          data-drone-id={effectiveDroneId ?? ''}
        >
          Video off
        </div>
      )}
    </div>
  );
}
