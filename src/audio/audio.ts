import type { EventBus } from '../core/events.ts';
import type { KapcaiStyle } from '../core/types.ts';
import { createEngineSynth, type EngineSynth } from './engine.ts';
import {
  createRadioSynth,
  getRadioStationName,
  nextRadioStationId,
  type RadioStationId,
  type RadioSynth,
} from './radio.ts';
import { createSfxBank, type SfxBank, type SfxName } from './sfx.ts';

export interface AudioUpdateState {
  rpm: number;
  throttle: number;
  speed: number;
  gear: number;
  exhaust: KapcaiStyle['exhaust'];
  rain: number;
  heat: 0 | 1 | 2 | 3;
  riding: boolean;
}

export interface AudioSystem {
  readonly unlocked: boolean;
  readonly muted: boolean;
  readonly stationName: string;
  unlock(): void;
  update(dt: number, state: AudioUpdateState): void;
  play(sfx: SfxName): void;
  nextRadio(): string;
  setMuted(m: boolean): void;
  dispose(): void;
}

type AudioContextCtor = new () => AudioContext;

function lookupAudioContextCtor(): AudioContextCtor | null {
  const scope = globalThis as Record<string, unknown>;
  const ctor = scope.AudioContext ?? scope.webkitAudioContext;
  return typeof ctor === 'function' ? (ctor as AudioContextCtor) : null;
}

// Lazy WebAudio facade that stays silent and safe before user gesture or in Node tests.
export function createAudio(events: EventBus): AudioSystem {
  let ctx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  let engine: EngineSynth | null = null;
  let sfx: SfxBank | null = null;
  let radio: RadioSynth | null = null;

  let muted = false;
  let stationId: RadioStationId = 'off';
  let disposed = false;

  function isReady(): boolean {
    return !disposed && ctx !== null && ctx.state === 'running';
  }

  function applyMasterGain(): void {
    if (!masterGain || !ctx) return;
    masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, ctx.currentTime, 0.03);
  }

  function play(name: SfxName): void {
    if (!isReady() || !sfx) return;
    sfx.play(name);
  }

  function unlock(): void {
    if (disposed) return;

    if (!ctx) {
      const Ctor = lookupAudioContextCtor();
      if (!Ctor) return;
      try {
        ctx = new Ctor();
        masterGain = ctx.createGain();
        masterGain.gain.value = muted ? 0 : 0.72;
        masterGain.connect(ctx.destination);
        engine = createEngineSynth(ctx, masterGain);
        sfx = createSfxBank(ctx, masterGain);
        radio = createRadioSynth(ctx, masterGain);
        radio.setStation(stationId);
      } catch {
        // Dispose any child synths and close AudioContext so partial init never leaks nodes.
        engine?.dispose();
        sfx?.dispose();
        radio?.dispose();
        masterGain?.disconnect();
        if (ctx && ctx.state !== 'closed' && typeof ctx.close === 'function') {
          try {
            void Promise.resolve(ctx.close()).catch(() => {
              // Ignore close errors from partially initialized contexts.
            });
          } catch {
            // Ignore synchronous close errors during rollback.
          }
        }
        ctx = null;
        masterGain = null;
        engine = null;
        sfx = null;
        radio = null;
        return;
      }
    }

    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      void Promise.resolve(ctx.resume()).catch(() => {
        // Ignore autoplay rejections until the next user gesture.
      });
    }
    applyMasterGain();
  }

  function update(dt: number, state: AudioUpdateState): void {
    if (!isReady()) return;
    engine?.update(
      dt,
      state.rpm,
      state.throttle,
      state.speed,
      state.gear,
      state.exhaust,
      state.riding,
    );
    sfx?.updateAmbient(dt, state.rain, state.heat);
    radio?.update(dt);
  }

  function nextRadio(): string {
    stationId = nextRadioStationId(stationId);
    radio?.setStation(stationId);
    return getRadioStationName(stationId);
  }

  function setMuted(m: boolean): void {
    muted = m;
    applyMasterGain();
  }

  // Hook gameplay events to SFX; callbacks safely no-op prior to unlock().
  const unsubs = [
    events.on('bike:nearmiss', () => play('nearmiss')),
    events.on('bike:bump', () => play('bump')),
    events.on('bike:stunt', () => play('stunt')),
    events.on('law:flash', () => play('flash')),
    events.on('law:busted', () => play('busted')),
    events.on('photo:snap', () => play('photo')),
    events.on('job:done', (payload) => {
      if (payload.success) play('cash');
    }),
  ];

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    for (const unsub of unsubs) unsub();
    engine?.dispose();
    sfx?.dispose();
    radio?.dispose();
    masterGain?.disconnect();
    if (ctx && ctx.state !== 'closed' && typeof ctx.close === 'function') {
      void Promise.resolve(ctx.close()).catch(() => {
        // Ignore close errors from already-torn-down contexts.
      });
    }
    engine = null;
    sfx = null;
    radio = null;
    masterGain = null;
    ctx = null;
  }

  return {
    get unlocked() {
      return isReady();
    },
    get muted() {
      return muted;
    },
    get stationName() {
      return getRadioStationName(stationId);
    },
    unlock,
    update,
    play,
    nextRadio,
    setMuted,
    dispose,
  };
}
