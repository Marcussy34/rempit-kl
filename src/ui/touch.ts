import type { InputController } from '../core/input.ts';
import type { Lang } from '../core/types.ts';
import { createIcon } from './icons.ts';

export interface TouchCallbacks {
  onCamera(): void;
  onInteract(): void;
  onRecall(): void;
  onPhoto(): void;
  onUnlockAudio(): void;
}

export interface TouchControls {
  readonly visible: boolean;
  setModeVisible(show: boolean): void;
  setOnFoot(active: boolean): void;
  setLang(lang: Lang): void;
  clearAll(): void;
  dispose(): void;
}

function detectTouchViewport(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  const narrow = window.innerWidth <= 900;
  return coarse || narrow;
}

// Dual-orientation mobile touch controls that always release overrides on cancel/blur.
export function createTouchControls(
  root: HTMLElement,
  input: InputController,
  callbacks: TouchCallbacks,
): TouchControls {
  const wrap = document.createElement('div');
  wrap.className = 'rkl-touch is-hidden';
  wrap.setAttribute('aria-label', 'Touch controls');

  const leftCluster = document.createElement('div');
  leftCluster.className = 'rkl-touch-left';

  const btnLeft = document.createElement('button');
  btnLeft.type = 'button';
  btnLeft.className = 'rkl-pad rkl-pad-steer';
  btnLeft.appendChild(createIcon('arrowLeft', 22));
  btnLeft.setAttribute('aria-label', 'Steer Left');

  const btnRight = document.createElement('button');
  btnRight.type = 'button';
  btnRight.className = 'rkl-pad rkl-pad-steer';
  btnRight.appendChild(createIcon('arrowRight', 22));
  btnRight.setAttribute('aria-label', 'Steer Right');

  leftCluster.append(btnLeft, btnRight);

  const actionsRow = document.createElement('div');
  actionsRow.className = 'rkl-touch-actions';

  const btnHorn = document.createElement('button');
  btnHorn.type = 'button';
  btnHorn.className = 'rkl-pad rkl-pad-mini';
  btnHorn.textContent = 'HONK';

  const btnInteract = document.createElement('button');
  btnInteract.type = 'button';
  btnInteract.className = 'rkl-pad rkl-pad-mini rkl-pad-action-e';
  btnInteract.textContent = 'E';

  const btnRecall = document.createElement('button');
  btnRecall.type = 'button';
  btnRecall.className = 'rkl-pad rkl-pad-mini is-hidden';
  btnRecall.textContent = 'R';

  const btnSnap = document.createElement('button');
  btnSnap.type = 'button';
  btnSnap.className = 'rkl-pad rkl-pad-mini';
  btnSnap.textContent = 'SNAP';

  // Omit duplicate CAM pill because CAM stays pinned in the minimal top-right bar.
  actionsRow.append(btnInteract, btnHorn, btnRecall, btnSnap);

  const rightCluster = document.createElement('div');
  rightCluster.className = 'rkl-touch-right';

  const stuntRow = document.createElement('div');
  stuntRow.className = 'rkl-touch-row';

  const btnWheelie = document.createElement('button');
  btnWheelie.type = 'button';
  btnWheelie.className = 'rkl-pad rkl-pad-stunt';
  btnWheelie.textContent = 'WHL';

  const btnSuperman = document.createElement('button');
  btnSuperman.type = 'button';
  btnSuperman.className = 'rkl-pad rkl-pad-stunt';
  btnSuperman.textContent = 'SUP';

  stuntRow.append(btnWheelie, btnSuperman);

  const pedalRow = document.createElement('div');
  pedalRow.className = 'rkl-touch-row';

  const btnBrake = document.createElement('button');
  btnBrake.type = 'button';
  btnBrake.className = 'rkl-pad rkl-pad-brk';
  btnBrake.textContent = 'BRK';

  const btnGo = document.createElement('button');
  btnGo.type = 'button';
  btnGo.className = 'rkl-pad rkl-pad-go';
  btnGo.textContent = 'GO';

  pedalRow.append(btnBrake, btnGo);
  rightCluster.append(stuntRow, pedalRow);

  wrap.append(leftCluster, actionsRow, rightCluster);
  root.appendChild(wrap);

  let modeAllowsTouch = false;
  let lang: Lang = 'en';
  let onFoot = false;

  const heldLeft = new Set<number>();
  const heldRight = new Set<number>();
  const heldGo = new Set<number>();
  const heldBrake = new Set<number>();
  const heldWheelie = new Set<number>();
  const heldSuperman = new Set<number>();
  const heldHorn = new Set<number>();
  const cleanups: Array<() => void> = [];

  function syncVisibility(): void {
    const show = modeAllowsTouch && detectTouchViewport();
    wrap.classList.toggle('is-hidden', !show);
    if (!show) clearAll();
  }

  function applySteer(): void {
    const l = heldLeft.size > 0 ? 1 : 0;
    const r = heldRight.size > 0 ? 1 : 0;
    if (l === 0 && r === 0) {
      input.setTouch({ steer: undefined });
    } else {
      input.setTouch({ steer: r - l });
    }
    btnLeft.classList.toggle('is-pressed', l > 0);
    btnRight.classList.toggle('is-pressed', r > 0);
  }

  function applyDrive(): void {
    input.setTouch({
      throttle: heldGo.size > 0 ? 1 : undefined,
      brake: heldBrake.size > 0 ? 1 : undefined,
      wheelie: heldWheelie.size > 0 ? true : undefined,
      superman: heldSuperman.size > 0 ? true : undefined,
      horn: heldHorn.size > 0 ? true : undefined,
    });
    btnGo.classList.toggle('is-pressed', heldGo.size > 0);
    btnBrake.classList.toggle('is-pressed', heldBrake.size > 0);
    btnWheelie.classList.toggle('is-pressed', heldWheelie.size > 0);
    btnSuperman.classList.toggle('is-pressed', heldSuperman.size > 0);
    btnHorn.classList.toggle('is-pressed', heldHorn.size > 0);
  }

  function clearAll(): void {
    heldLeft.clear();
    heldRight.clear();
    heldGo.clear();
    heldBrake.clear();
    heldWheelie.clear();
    heldSuperman.clear();
    heldHorn.clear();
    input.setTouch({
      throttle: undefined,
      brake: undefined,
      steer: undefined,
      wheelie: undefined,
      superman: undefined,
      horn: undefined,
    });
    btnLeft.classList.remove('is-pressed');
    btnRight.classList.remove('is-pressed');
    btnGo.classList.remove('is-pressed');
    btnBrake.classList.remove('is-pressed');
    btnWheelie.classList.remove('is-pressed');
    btnSuperman.classList.remove('is-pressed');
    btnHorn.classList.remove('is-pressed');
  }

  function bindHold(
    el: HTMLButtonElement,
    bucket: Set<number>,
    onChange: () => void,
  ): void {
    const down = (ev: PointerEvent) => {
      ev.preventDefault();
      callbacks.onUnlockAudio();
      bucket.add(ev.pointerId);
      try {
        el.setPointerCapture(ev.pointerId);
      } catch {
        // Synthetic pointer events may not allow capture.
      }
      onChange();
    };
    const release = (ev: PointerEvent) => {
      if (!bucket.has(ev.pointerId)) return;
      bucket.delete(ev.pointerId);
      onChange();
    };
    const suppress = (ev: Event) => ev.preventDefault();

    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    el.addEventListener('lostpointercapture', release);
    el.addEventListener('contextmenu', suppress);
    cleanups.push(() => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointerup', release);
      el.removeEventListener('pointercancel', release);
      el.removeEventListener('lostpointercapture', release);
      el.removeEventListener('contextmenu', suppress);
    });
  }

  function bindTap(el: HTMLButtonElement, fn: () => void): void {
    const down = (ev: PointerEvent) => {
      ev.preventDefault();
      callbacks.onUnlockAudio();
      el.classList.add('is-pressed');
      fn();
    };
    const up = () => el.classList.remove('is-pressed');
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', up);
    cleanups.push(() => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.removeEventListener('lostpointercapture', up);
    });
  }

  bindHold(btnLeft, heldLeft, applySteer);
  bindHold(btnRight, heldRight, applySteer);
  bindHold(btnGo, heldGo, applyDrive);
  bindHold(btnBrake, heldBrake, applyDrive);
  bindHold(btnWheelie, heldWheelie, applyDrive);
  bindHold(btnSuperman, heldSuperman, applyDrive);
  bindHold(btnHorn, heldHorn, applyDrive);

  bindTap(btnInteract, callbacks.onInteract);
  bindTap(btnRecall, callbacks.onRecall);
  bindTap(btnSnap, callbacks.onPhoto);

  const onWindowBlur = () => clearAll();
  const onVisibility = () => {
    if (document.hidden) clearAll();
  };
  const onResize = () => syncVisibility();

  window.addEventListener('blur', onWindowBlur);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('resize', onResize);

  function refreshLabels(): void {
    if (onFoot) {
      btnGo.textContent = lang === 'bm' ? 'JALAN' : 'WALK';
      btnBrake.textContent = lang === 'bm' ? 'UNDUR' : 'BACK';
      btnWheelie.classList.add('is-hidden');
      btnSuperman.classList.add('is-hidden');
      btnRecall.classList.remove('is-hidden');
    } else {
      btnGo.textContent = lang === 'bm' ? 'GAS' : 'GO';
      btnBrake.textContent = lang === 'bm' ? 'BREK' : 'BRK';
      btnWheelie.classList.remove('is-hidden');
      btnSuperman.classList.remove('is-hidden');
      btnRecall.classList.add('is-hidden');
    }
    btnHorn.textContent = lang === 'bm' ? 'HON' : 'HONK';
    btnSnap.textContent = lang === 'bm' ? 'FOTO' : 'SNAP';
  }

  refreshLabels();
  syncVisibility();

  return {
    get visible() {
      return !wrap.classList.contains('is-hidden');
    },
    setModeVisible(show: boolean) {
      modeAllowsTouch = show;
      syncVisibility();
    },
    setOnFoot(active: boolean) {
      onFoot = active;
      clearAll();
      refreshLabels();
    },
    setLang(nextLang: Lang) {
      lang = nextLang;
      refreshLabels();
    },
    clearAll,
    dispose() {
      clearAll();
      for (const fn of cleanups) fn();
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('resize', onResize);
      wrap.remove();
    },
  };
}
