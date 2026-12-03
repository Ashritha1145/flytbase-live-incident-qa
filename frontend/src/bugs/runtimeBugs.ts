import { create } from 'zustand';
import { BUG_IDS, type BugId } from '@cockpit/protocol';

interface RuntimeBugState {
  active: Record<string, boolean>;
  setBugs: (ids: unknown) => void;
  clear: () => void;
}

export const useRuntimeBugs = create<RuntimeBugState>((set) => ({
  active: {},
  setBugs(ids) {
    const next: Record<string, boolean> = {};
    if (Array.isArray(ids)) {
      for (const id of ids) {
        if (typeof id === 'string' && BUG_IDS.includes(id as BugId)) {
          next[id] = true;
        }
      }
    }
    set({ active: next });
  },
  clear() {
    set({ active: {} });
  },
}));

export function hasRuntimeBug(id: BugId): boolean {
  return useRuntimeBugs.getState().active[id] === true;
}
