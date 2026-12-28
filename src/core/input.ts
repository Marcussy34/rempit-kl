import { clamp } from './shared.ts';

export type InputPressKey =
  | 'leftSignal'
  | 'rightSignal'
  | 'interact'
  | 'camera'
  | 'map'
  | 'photo'
  | 'radio'
  | 'weather'
  | 'recall';

export interface InputState {
  throttle: number;
  brake: number;
  steer: number;
  wheelie: boolean;
  superman: boolean;
  horn: boolean;
  leftSignal: boolean;
  rightSignal: boolean;
  interact: boolean;
  camera: boolean;
  map: boolean;
  photo: boolean;
  radio: boolean;
  weather: boolean;
  recall: boolean;
}

export interface InputController {
  state: InputState;
  setTouch(partial: Partial<InputState>): void;
  consumePress(key: InputPressKey): boolean;
  dispose(): void;
}

const PRESS_KEYS: readonly InputPressKey[] = [
  'leftSignal',
  'rightSignal',
  'interact',
  'camera',
  'map',
  'photo',
  'radio',
  'weather',
  'recall',
];

const KEY_TO_PRESS: Record<string, InputPressKey> = {
  KeyZ: 'leftSignal',
  KeyX: 'rightSignal',
  KeyE: 'interact',
  KeyC: 'camera',
  KeyM: 'map',
  KeyP: 'photo',
  KeyQ: 'radio',
  KeyT: 'weather',
  KeyR: 'recall',
};

const PREVENT_DEFAULT_CODES = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
]);

function makeEmptyState(): InputState {
  return {
    throttle: 0,
    brake: 0,
    steer: 0,
    wheelie: false,
    superman: false,
    horn: false,
    leftSignal: false,
    rightSignal: false,
    interact: false,
    camera: false,
    map: false,
    photo: false,
    radio: false,
    weather: false,
    recall: false,
  };
}

// Unified keyboard + touch input manager with edge-triggered press consumption.
export function createInput(target?: Window): InputController {
  const win = target ?? (typeof window !== 'undefined' ? window : undefined);
  const state = makeEmptyState();
  const keys = new Set<string>();
  const presses = new Set<InputPressKey>();
  const touch: Partial<InputState> = {};

  function sync(): void {
    const kbThrottle = keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0;
    const kbBrake = keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0;
    const left = keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0;
    const right = keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0;
    const kbSteer = right - left;

    state.throttle = touch.throttle !== undefined ? clamp(touch.throttle, 0, 1) : kbThrottle;
    state.brake = touch.brake !== undefined ? clamp(touch.brake, 0, 1) : kbBrake;
    state.steer = touch.steer !== undefined ? clamp(touch.steer, -1, 1) : kbSteer;
    state.wheelie =
      touch.wheelie !== undefined
        ? touch.wheelie
        : keys.has('ShiftLeft') || keys.has('ShiftRight');
    state.superman = touch.superman !== undefined ? touch.superman : keys.has('Space');
    state.horn = touch.horn !== undefined ? touch.horn : keys.has('KeyH');

    for (const key of PRESS_KEYS) {
      state[key] = presses.has(key);
    }
  }

  function onKeyDown(ev: Event): void {
    const e = ev as KeyboardEvent;
    if (PREVENT_DEFAULT_CODES.has(e.code)) {
      e.preventDefault?.();
    }
    const isRepeat = Boolean(e.repeat);
    keys.add(e.code);
    const pressKey = KEY_TO_PRESS[e.code];
    if (pressKey && !isRepeat) {
      presses.add(pressKey);
    }
    sync();
  }

  function onKeyUp(ev: Event): void {
    const e = ev as KeyboardEvent;
    keys.delete(e.code);
    sync();
  }

  function onBlur(): void {
    keys.clear();
    presses.clear();
    sync();
  }

  win?.addEventListener('keydown', onKeyDown);
  win?.addEventListener('keyup', onKeyUp);
  win?.addEventListener('blur', onBlur);

  return {
    state,
    setTouch(partial: Partial<InputState>): void {
      const entries = Object.entries(partial) as [keyof InputState, InputState[keyof InputState] | undefined][];
      for (const [key, value] of entries) {
        if (PRESS_KEYS.includes(key as InputPressKey)) {
          if (value === true) {
            presses.add(key as InputPressKey);
          } else if (value === false || value === undefined) {
            presses.delete(key as InputPressKey);
          }
          continue;
        }
        if (value === undefined) {
          delete touch[key];
        } else {
          (touch as Record<string, number | boolean>)[key] = value;
        }
      }
      sync();
    },
    consumePress(key: InputPressKey): boolean {
      if (!presses.has(key)) return false;
      presses.delete(key);
      state[key] = false;
      return true;
    },
    dispose(): void {
      win?.removeEventListener('keydown', onKeyDown);
      win?.removeEventListener('keyup', onKeyUp);
      win?.removeEventListener('blur', onBlur);
      keys.clear();
      presses.clear();
      sync();
    },
  };
}
