import { BUG_IDS, type BugCatalogEntry, type BugId } from '@cockpit/protocol';

export const BUG_CATALOG: BugCatalogEntry[] = [
  {
    id: 'geo-coord-swap',
    title: 'Swapped Latitude / Longitude Relay',
    level: 'Level 2',
    category: 'Map and geospatial',
    description: 'Transposes latitude and longitude in published global_position telemetry frames.',
  },
  {
    id: 'telemetry-stale-masked',
    title: 'Stale Telemetry Masked as Live',
    level: 'Level 2',
    category: 'Telemetry',
    description: 'Forces telemetry freshness indicators to display live and hides stale warnings after stream interruption.',
  },
  {
    id: 'video-frozen-masked',
    title: 'Frozen Video Masked as Live',
    level: 'Level 2',
    category: 'Video and media',
    description: 'Reports video state as live even when WebRTC frame decoding stalls.',
  },
  {
    id: 'video-switch-stale-url',
    title: 'Sticky Video Feed on Drone Switch',
    level: 'Level 2',
    category: 'Video and media',
    description: 'Pins VideoTile to the first selected drone stream instead of switching when another drone is clicked.',
  },
  {
    id: 'duplicate-join-allowed',
    title: 'Duplicate Operator Join Allowed',
    level: 'Level 3',
    category: 'Real-time and multi-user',
    description: 'Bypasses active clientId deduplication on join, creating duplicate participant entries.',
  },
  {
    id: 'dm-broadcast-leak',
    title: 'Targeted DM Leaked to Room',
    level: 'Level 3',
    category: 'Real-time and multi-user',
    description: 'Broadcasts recipient-scoped direct messages to all participants in the incident room.',
  },
  {
    id: 'reconnect-sync-skipped',
    title: 'Reconnect Catch-Up Skipped',
    level: 'Level 3',
    category: 'Network and recovery',
    description: 'Skips incident state & afterSeq event replay when Socket.IO reconnects after an outage.',
  },
  {
    id: 'mobile-layout-overflow',
    title: 'Mobile Viewport Horizontal Overflow',
    level: 'Level 1',
    category: 'Responsive UI',
    description: 'Enforces desktop minimum width on the cockpit grid, causing mobile horizontal overflow.',
  },
];

export type BugChecker = (id: BugId) => boolean;

/**
 * Runtime registry for reversible injected bugs.
 * Default state has zero active bugs so the healthy build passes cleanly.
 */
export class BugController {
  private active = new Set<BugId>();
  private listeners = new Set<(active: BugId[]) => void>();

  constructor(initial: Iterable<BugId> = []) {
    for (const id of initial) {
      if (BUG_IDS.includes(id)) this.active.add(id);
    }
  }

  has(id: BugId): boolean {
    return this.active.has(id);
  }

  list(): BugId[] {
    return [...this.active];
  }

  catalog(): Array<BugCatalogEntry & { active: boolean }> {
    return BUG_CATALOG.map((entry) => ({
      ...entry,
      active: this.active.has(entry.id),
    }));
  }

  onChange(cb: (active: BugId[]) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  private emit(): void {
    const ids = this.list();
    for (const cb of this.listeners) cb(ids);
  }

  set(ids: BugId[], enabled: boolean): BugId[] {
    let changed = false;
    for (const id of ids) {
      if (!BUG_IDS.includes(id)) continue;
      if (enabled && !this.active.has(id)) {
        this.active.add(id);
        changed = true;
      } else if (!enabled && this.active.has(id)) {
        this.active.delete(id);
        changed = true;
      }
    }
    if (changed) this.emit();
    return this.list();
  }

  clear(): BugId[] {
    if (this.active.size === 0) return [];
    this.active.clear();
    this.emit();
    return [];
  }
}

export function parseInitialBugs(raw: string | undefined): BugId[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim() as BugId)
    .filter((id) => BUG_IDS.includes(id));
}
