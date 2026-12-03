import { useEffect, useState } from 'react';
import { apiFetch } from '../api/client';
import { socketClient, type SocketStatus } from '../socket/socket-client';
import { TESTIDS } from '../testids';

interface HealthSnapshot {
  simulator: 'connected' | 'disconnected';
  video: 'up' | 'down';
}

export function SocketBadge() {
  const [status, setStatus] = useState<SocketStatus>(socketClient.status);
  const [health, setHealth] = useState<HealthSnapshot | null>(null);

  useEffect(() => {
    const unsub = socketClient.onStatus((s) => {
      setStatus(s);
    });

    let active = true;
    const poll = () => {
      apiFetch<HealthSnapshot>('/api/health')
        .then((res) => {
          if (active) setHealth({ simulator: res.simulator, video: res.video });
        })
        .catch(() => {
          if (active) setHealth({ simulator: 'disconnected', video: 'down' });
        });
    };
    poll();
    const timer = setInterval(poll, 5000);
    return () => {
      active = false;
      clearInterval(timer);
      unsub();
    };
  }, []);

  const simConnected = health?.simulator === 'connected';
  const videoUp = health?.video === 'up';

  return (
    <div className="status-badges">
      <span className={`badge badge-${status}`} data-testid={TESTIDS.socketStatus} title="Socket connection">
        socket {status}
      </span>
      <span
        className={`badge ${simConnected ? 'badge-connected' : 'badge-disconnected'}`}
        data-testid={TESTIDS.simHealthBadge}
        title="Simulator link"
      >
        sim {health ? health.simulator : 'checking'}
      </span>
      <span
        className={`badge ${videoUp ? 'badge-connected' : 'badge-reconnecting'}`}
        data-testid={TESTIDS.videoHealthBadge}
        title="Video server"
      >
        video {health ? health.video : 'checking'}
      </span>
    </div>
  );
}
