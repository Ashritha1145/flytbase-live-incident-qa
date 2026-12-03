export type WhepState = 'connecting' | 'playing' | 'stalled' | 'reconnecting';

export interface WhepProgress {
  state: WhepState;
  lastFrameAt: number | null;
  framesDecoded: number;
}

const RETRY_MS = 1500;
const STALLED_AFTER_MS = 1800;
const RECONNECT_AFTER_MS = 3200;

function waitForIceGathering(pc: RTCPeerConnection, timeoutMs = 3000): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      pc.removeEventListener('icegatheringstatechange', check);
      clearTimeout(timer);
      resolve();
    };
    const check = () => {
      if (pc.iceGatheringState === 'complete') done();
    };
    const timer = setTimeout(done, timeoutMs);
    pc.addEventListener('icegatheringstatechange', check);
  });
}

async function openSession(url: string, video: HTMLVideoElement, onPlaying: () => void): Promise<RTCPeerConnection> {
  const pc = new RTCPeerConnection({ iceServers: [] });
  pc.addTransceiver('video', { direction: 'recvonly' });
  pc.ontrack = (e) => {
    video.srcObject = e.streams[0] ?? new MediaStream([e.track]);
    void video.play().catch(() => undefined);
    onPlaying();
  };
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await waitForIceGathering(pc);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/sdp' },
    body: pc.localDescription?.sdp ?? offer.sdp,
  });
  if (!res.ok) {
    pc.close();
    throw new Error(`WHEP ${res.status}`);
  }
  await pc.setRemoteDescription({ type: 'answer', sdp: await res.text() });
  return pc;
}

/**
 * Plays a WHEP stream, tracks real decoded video frames (via requestVideoFrameCallback,
 * getVideoPlaybackQuality, and currentTime), flags frozen/stalled streams promptly, and
 * reconnects on drop or prolonged stall.
 */
export function playWhep(
  url: string,
  video: HTMLVideoElement,
  onProgress: (info: WhepProgress) => void,
): () => void {
  let pc: RTCPeerConnection | null = null;
  let cancelled = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let stallTimer: ReturnType<typeof setInterval> | null = null;
  let rvfcHandle: number | null = null;
  let lastTime = -1;
  let lastFrames = -1;
  let lastFrameAt: number | null = null;
  let framesDecoded = 0;
  let currentState: WhepState = 'connecting';
  let first = true;

  const emit = (state: WhepState) => {
    currentState = state;
    onProgress({ state, lastFrameAt, framesDecoded });
  };

  const cancelRvfc = () => {
    const v = video as HTMLVideoElement & { cancelVideoFrameCallback?: (id: number) => void };
    if (rvfcHandle !== null && typeof v.cancelVideoFrameCallback === 'function') {
      v.cancelVideoFrameCallback(rvfcHandle);
    }
    rvfcHandle = null;
  };

  const closePc = () => {
    cancelRvfc();
    if (stallTimer) clearInterval(stallTimer);
    stallTimer = null;
    pc?.close();
    pc = null;
  };

  const scheduleRetry = () => {
    if (cancelled || retryTimer) return;
    closePc();
    emit('reconnecting');
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void connect();
    }, RETRY_MS);
  };

  const recordFrameProgress = () => {
    lastFrameAt = Date.now();
    framesDecoded += 1;
    if (currentState !== 'playing') {
      emit('playing');
    } else {
      onProgress({ state: currentState, lastFrameAt, framesDecoded });
    }
  };

  const startRvfc = () => {
    const v = video as HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: (now: number, meta?: { width?: number; height?: number }) => void) => number;
    };
    if (typeof v.requestVideoFrameCallback !== 'function') return;
    const step = (_now: number, meta?: { width?: number; height?: number }) => {
      if (cancelled) return;
      if ((meta?.width ?? video.videoWidth) > 0 && (meta?.height ?? video.videoHeight) > 0) {
        recordFrameProgress();
      }
      rvfcHandle = v.requestVideoFrameCallback!(step);
    };
    rvfcHandle = v.requestVideoFrameCallback(step);
  };

  const watchStall = () => {
    lastTime = video.currentTime;
    const q = typeof video.getVideoPlaybackQuality === 'function' ? video.getVideoPlaybackQuality() : null;
    lastFrames = q ? q.totalVideoFrames : 0;
    let lastProgress = Date.now();
    startRvfc();

    stallTimer = setInterval(() => {
      const now = Date.now();
      const quality = typeof video.getVideoPlaybackQuality === 'function' ? video.getVideoPlaybackQuality() : null;
      const totalFrames = quality ? quality.totalVideoFrames : 0;
      const timeAdvanced = video.currentTime > lastTime && !video.paused;
      const framesAdvanced = totalFrames > lastFrames;

      if (timeAdvanced || framesAdvanced) {
        lastTime = video.currentTime;
        lastFrames = totalFrames;
        lastProgress = now;
        lastFrameAt = now;
        framesDecoded = Math.max(framesDecoded + (timeAdvanced && !framesAdvanced ? 1 : 0), totalFrames);
        if (currentState !== 'playing') emit('playing');
        else onProgress({ state: 'playing', lastFrameAt, framesDecoded });
        return;
      }

      if (lastFrameAt !== null && now - lastFrameAt < 700) {
        lastProgress = now;
        return;
      }

      const idleMs = now - lastProgress;
      if (lastFrameAt === null) {
        // Still waiting on first decoded keyframe after ontrack
        if (idleMs > 6000) scheduleRetry();
        return;
      }
      if (idleMs > RECONNECT_AFTER_MS) {
        scheduleRetry();
      } else if (idleMs > STALLED_AFTER_MS && currentState !== 'stalled') {
        emit('stalled');
      }
    }, 500);
  };

  const connect = async () => {
    if (cancelled) return;
    emit(first ? 'connecting' : 'reconnecting');
    first = false;
    try {
      const next = await openSession(url, video, () => {
        // Track attached; stay in connecting/reconnecting until first decoded frame arrives.
        watchStall();
      });
      if (cancelled) {
        next.close();
        return;
      }
      pc = next;
      pc.onconnectionstatechange = () => {
        if (pc && ['failed', 'disconnected', 'closed'].includes(pc.connectionState)) scheduleRetry();
      };
    } catch {
      scheduleRetry();
    }
  };

  void connect();

  return () => {
    cancelled = true;
    if (retryTimer) clearTimeout(retryTimer);
    closePc();
    video.srcObject = null;
  };
}
