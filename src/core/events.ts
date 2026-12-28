import type { GameMode, Lang, PhotoEntry } from './types.ts';

export interface EventMap {
  'bike:bump': {
    strength: number;
    kind: 'building' | 'traffic' | 'ped' | 'prop' | 'bounds';
    x: number;
    z: number;
  };
  'bike:nearmiss': { speed: number; dist: number; reward: number };
  'bike:stunt': {
    kind: 'wheelie' | 'superman';
    duration: number;
    points: number;
    reward: number;
  };
  'law:flash': {
    speed: number;
    limit: number;
    fine: number;
    cameraId?: string;
    street?: string;
  };
  'law:heat': { heat: 0 | 1 | 2 | 3; prev: 0 | 1 | 2 | 3; reason?: string };
  'law:busted': { fine: number; brokeErrand: boolean };
  'ped:scold': {
    lineId: string;
    speaker: string;
    text: string;
    en: string;
    x: number;
    z: number;
  };
  say: { id: string; speaker: string; text: string; en: string; duration?: number };
  'job:start': {
    kind: 'sprint' | 'tapau' | 'errand';
    title: string;
    targetX?: number;
    targetZ?: number;
  };
  'job:done': {
    kind: 'sprint' | 'tapau' | 'errand';
    success: boolean;
    reward: number;
    timeMs?: number;
  };
  'photo:snap': { entry: PhotoEntry; reward: number };
  'mode:change': { mode: GameMode; prev: GameMode };
  'ui:lang': { lang: Lang; showGloss: boolean };
}

type Listener<K extends keyof EventMap> = (payload: EventMap[K]) => void;

// Lightweight typed pub/sub bus shared across decoupled game subsystems.
export class EventBus {
  private listeners = new Map<keyof EventMap, Set<Listener<never>>>();

  on<K extends keyof EventMap>(event: K, fn: Listener<K>): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(fn as Listener<never>);
    return () => this.off(event, fn);
  }

  off<K extends keyof EventMap>(event: K, fn: Listener<K>): void {
    const set = this.listeners.get(event);
    if (!set) return;
    set.delete(fn as Listener<never>);
    if (set.size === 0) this.listeners.delete(event);
  }

  emit<K extends keyof EventMap>(event: K, payload: EventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set || set.size === 0) return;
    // Snapshot so listeners can safely unsubscribe themselves during emission.
    const snapshot = Array.from(set) as Listener<K>[];
    for (const fn of snapshot) {
      fn(payload);
    }
  }

  clear<K extends keyof EventMap>(event?: K): void {
    if (event !== undefined) {
      this.listeners.delete(event);
    } else {
      this.listeners.clear();
    }
  }
}
