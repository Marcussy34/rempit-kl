import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import {
  BOUNDS_GEO,
  BOUNDS_M,
  CHUNK_SIZE,
  DEG_LAT_M,
  DEG_LON_M,
  G,
  ORIGIN,
  QUALITY,
  clamp,
  damp,
  toLat,
  toLon,
  toX,
  toZ,
  wrapAngle,
} from '../src/core/shared.ts';
import { EventBus } from '../src/core/events.ts';
import { createInput } from '../src/core/input.ts';

type KeyListener = (event: { code: string; repeat?: boolean; preventDefault?: () => void }) => void;

function createMockWindow() {
  const listeners = new Map<string, Set<KeyListener>>();
  const target = {
    addEventListener(type: string, fn: EventListenerOrEventListenerObject) {
      if (typeof fn !== 'function') return;
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn as unknown as KeyListener);
    },
    removeEventListener(type: string, fn: EventListenerOrEventListenerObject) {
      listeners.get(type)?.delete(fn as unknown as KeyListener);
    },
    dispatch(type: string, code: string, repeat = false) {
      const preventDefault = vi.fn();
      for (const fn of listeners.get(type) ?? []) {
        fn({ code, repeat, preventDefault });
      }
      return preventDefault;
    },
    listenerCount(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
  };
  return target;
}

describe('shared geo projection and math helpers', () => {
  it('projects Bukit Bintang origin to (0, 0) with east=+x and south=+z', () => {
    expect(ORIGIN).toEqual({ lat: 3.1466, lon: 101.7113 });
    expect(CHUNK_SIZE).toBe(300);
    expect(DEG_LAT_M).toBe(110574);
    expect(DEG_LON_M).toBeCloseTo(Math.cos((3.1466 * Math.PI) / 180) * 111320, 6);

    expect(toX(ORIGIN.lon)).toBe(0);
    expect(toZ(ORIGIN.lat)).toBe(0);
    expect(toX(101.72)).toBeGreaterThan(0);
    expect(toZ(3.14)).toBeGreaterThan(0);
    expect(toX(101.70)).toBeLessThan(0);
    expect(toZ(3.16)).toBeLessThan(0);
  });

  it('round-trips coordinates and computes bounds from BOUNDS_GEO', () => {
    const samples = [
      { lat: 3.1579, lon: 101.7116 }, // Petronas Towers
      { lat: 3.1488, lon: 101.6937 }, // Dataran Merdeka
      { lat: 3.1413, lon: 101.7007 }, // Merdeka 118
      { lat: 3.1620, lon: 101.7060 }, // Kampung Baru
    ];
    for (const s of samples) {
      expect(Math.abs(toLon(toX(s.lon)) - s.lon)).toBeLessThan(1e-5);
      expect(Math.abs(toLat(toZ(s.lat)) - s.lat)).toBeLessThan(1e-5);
    }

    expect(BOUNDS_M.minX).toBeCloseTo(toX(BOUNDS_GEO.minLon), 6);
    expect(BOUNDS_M.maxX).toBeCloseTo(toX(BOUNDS_GEO.maxLon), 6);
    expect(BOUNDS_M.minZ).toBeCloseTo(toZ(BOUNDS_GEO.maxLat), 6);
    expect(BOUNDS_M.maxZ).toBeCloseTo(toZ(BOUNDS_GEO.minLat), 6);
    expect(BOUNDS_M.minX).toBeLessThan(0);
    expect(BOUNDS_M.maxX).toBeGreaterThan(0);
    expect(BOUNDS_M.minZ).toBeLessThan(0);
    expect(BOUNDS_M.maxZ).toBeGreaterThan(0);
  });

  it('clamps, damps, and wraps angles accurately', () => {
    expect(clamp(-5, 0, 10)).toBe(0);
    expect(clamp(15, 0, 10)).toBe(10);
    expect(clamp(4, 0, 10)).toBe(4);

    expect(damp(0, 10, 5, 0)).toBe(0);
    const step1 = damp(0, 10, 5, 0.1);
    expect(step1).toBeGreaterThan(0);
    expect(step1).toBeLessThan(10);
    expect(damp(0, 10, 5, 10)).toBeCloseTo(10, 5);

    expect(wrapAngle(0)).toBe(0);
    expect(wrapAngle(Math.PI * 1.5)).toBeCloseTo(-Math.PI * 0.5, 6);
    expect(wrapAngle(-Math.PI * 1.5)).toBeCloseTo(Math.PI * 0.5, 6);
    expect(wrapAngle(Math.PI * 4 + 0.3)).toBeCloseTo(0.3, 6);
  });

  it('exposes global shader uniforms and low/high quality presets', () => {
    expect(G.uTime.value).toBeTypeOf('number');
    expect(G.uWet.value).toBeTypeOf('number');
    expect(G.uRain.value).toBeTypeOf('number');
    expect(G.uNight.value).toBeTypeOf('number');
    expect(G.uWind.value).toBeTypeOf('number');
    expect(G.uSunDir.value).toBeInstanceOf(THREE.Vector3);

    expect(QUALITY.low.drawDist).toBeLessThan(QUALITY.high.drawDist);
    expect(QUALITY.low.trafficCap).toBeLessThan(QUALITY.high.trafficCap);
    expect(QUALITY.low.pedCap).toBeLessThan(QUALITY.high.pedCap);
    expect(QUALITY.low.shadows).toBe(true);
    expect(QUALITY.low.shadowMapSize).toBe(1024);
    expect(QUALITY.high.shadows).toBe(true);
    expect(QUALITY.high.shadowMapSize).toBe(2048);
    expect(QUALITY.high.pixelRatioCap).toBeGreaterThanOrEqual(QUALITY.low.pixelRatioCap);
  });
});

describe('EventBus', () => {
  it('emits events in subscription order and supports off and clear', () => {
    const bus = new EventBus();
    const order: string[] = [];

    const first = (payload: { speed: number }) => {
      order.push(`first:${payload.speed}`);
    };
    const second = (payload: { speed: number }) => {
      order.push(`second:${payload.speed}`);
    };

    bus.on('bike:nearmiss', first);
    bus.on('bike:nearmiss', second);
    bus.emit('bike:nearmiss', { speed: 62, dist: 0.4, reward: 50 });
    expect(order).toEqual(['first:62', 'second:62']);

    bus.off('bike:nearmiss', first);
    order.length = 0;
    bus.emit('bike:nearmiss', { speed: 80, dist: 0.3, reward: 75 });
    expect(order).toEqual(['second:80']);

    bus.on('law:flash', () => order.push('flash'));
    bus.clear('bike:nearmiss');
    order.length = 0;
    bus.emit('bike:nearmiss', { speed: 90, dist: 0.2, reward: 100 });
    bus.emit('law:flash', { speed: 95, limit: 60, fine: 150 });
    expect(order).toEqual(['flash']);

    bus.clear();
    order.length = 0;
    bus.emit('law:flash', { speed: 110, limit: 60, fine: 300 });
    expect(order).toEqual([]);
  });

  it('handles unsubscribe during emit without skipping subsequent handlers', () => {
    const bus = new EventBus();
    const seen: number[] = [];

    const selfRemoving = () => {
      seen.push(1);
      bus.off('law:heat', selfRemoving);
    };
    bus.on('law:heat', selfRemoving);
    bus.on('law:heat', () => seen.push(2));

    bus.emit('law:heat', { heat: 2, prev: 1 });
    expect(seen).toEqual([1, 2]);
  });
});

describe('createInput', () => {
  it('maps desktop keyboard controls and one-shot press consumption', () => {
    const win = createMockWindow();
    const input = createInput(win as unknown as Window);

    win.dispatch('keydown', 'KeyW');
    expect(input.state.throttle).toBe(1);
    win.dispatch('keyup', 'KeyW');
    expect(input.state.throttle).toBe(0);

    win.dispatch('keydown', 'ArrowUp');
    expect(input.state.throttle).toBe(1);
    win.dispatch('keydown', 'KeyS');
    expect(input.state.brake).toBe(1);
    win.dispatch('keydown', 'KeyA');
    expect(input.state.steer).toBe(-1);
    win.dispatch('keydown', 'KeyD');
    expect(input.state.steer).toBe(0);
    win.dispatch('keyup', 'KeyA');
    expect(input.state.steer).toBe(1);

    win.dispatch('keydown', 'ShiftLeft');
    expect(input.state.wheelie).toBe(true);
    win.dispatch('keydown', 'Space');
    expect(input.state.superman).toBe(true);
    win.dispatch('keydown', 'KeyH');
    expect(input.state.horn).toBe(true);

    win.dispatch('keydown', 'KeyC');
    expect(input.state.camera).toBe(true);
    expect(input.consumePress('camera')).toBe(true);
    expect(input.consumePress('camera')).toBe(false);
    expect(input.state.camera).toBe(false);

    win.dispatch('blur', '');
    expect(input.state.throttle).toBe(0);
    expect(input.state.wheelie).toBe(false);
    expect(input.state.superman).toBe(false);

    input.dispose();
    expect(win.listenerCount('keydown')).toBe(0);
    expect(win.listenerCount('keyup')).toBe(0);
    expect(win.listenerCount('blur')).toBe(0);
  });

  it('supports touch overrides via setTouch', () => {
    const win = createMockWindow();
    const input = createInput(win as unknown as Window);

    input.setTouch({ throttle: 0.8, steer: -0.5, wheelie: true, superman: false });
    expect(input.state.throttle).toBeCloseTo(0.8, 5);
    expect(input.state.steer).toBeCloseTo(-0.5, 5);
    expect(input.state.wheelie).toBe(true);
    expect(input.state.superman).toBe(false);

    // Keyboard throttle is overridden while touch explicitly supplies a value.
    win.dispatch('keydown', 'KeyW');
    expect(input.state.throttle).toBeCloseTo(0.8, 5);

    // Clearing touch override restores keyboard state.
    input.setTouch({ throttle: undefined, steer: undefined, wheelie: undefined, superman: undefined });
    expect(input.state.throttle).toBe(1);
    expect(input.state.steer).toBe(0);
    expect(input.state.wheelie).toBe(false);

    // Touch one-shot action sets edge press.
    input.setTouch({ interact: true });
    expect(input.consumePress('interact')).toBe(true);
    expect(input.consumePress('interact')).toBe(false);

    input.dispose();
  });
});
