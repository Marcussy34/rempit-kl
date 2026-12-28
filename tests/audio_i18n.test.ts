import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventBus } from '../src/core/events.ts';
import { createAudio } from '../src/audio/audio.ts';
import { createEngineSynth } from '../src/audio/engine.ts';
import { createRadioSynth, type RadioStationId } from '../src/audio/radio.ts';
import { createSfxBank, type SfxName } from '../src/audio/sfx.ts';
import { I18N_KEYS, t } from '../src/ui/i18n.ts';
import {
  DIALOGUE_BANK,
  findLineById,
  pickLine,
  type LineCategory,
} from '../src/game/lines.ts';

class MockAudioParam {
  value = 0;
  setValueAtTime = vi.fn((v: number) => {
    this.value = v;
  });
  linearRampToValueAtTime = vi.fn((v: number) => {
    this.value = v;
  });
  exponentialRampToValueAtTime = vi.fn((v: number) => {
    this.value = v;
  });
  setTargetAtTime = vi.fn((v: number) => {
    this.value = v;
  });
  cancelScheduledValues = vi.fn();
}

class MockNode {
  connect = vi.fn(() => this);
  disconnect = vi.fn();
}

class MockGainNode extends MockNode {
  gain = new MockAudioParam();
}

class MockOscillatorNode extends MockNode {
  type: OscillatorType = 'sine';
  frequency = new MockAudioParam();
  detune = new MockAudioParam();
  start = vi.fn();
  stop = vi.fn();
}

class MockBiquadFilterNode extends MockNode {
  type: BiquadFilterType = 'lowpass';
  frequency = new MockAudioParam();
  Q = new MockAudioParam();
  gain = new MockAudioParam();
}

class MockWaveShaperNode extends MockNode {
  curve: Float32Array<ArrayBuffer> | null = null;
  oversample: OverSampleType = 'none';
}

class MockBufferSourceNode extends MockNode {
  buffer: AudioBuffer | null = null;
  loop = false;
  playbackRate = new MockAudioParam();
  start = vi.fn();
  stop = vi.fn();
}

class MockAudioBuffer {
  length: number;
  numberOfChannels: number;
  sampleRate: number;
  private channels: Float32Array[];

  constructor(numberOfChannels: number, length: number, sampleRate: number) {
    this.numberOfChannels = numberOfChannels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }

  getChannelData(channel: number): Float32Array {
    return this.channels[channel];
  }
}

class MockAudioContext {
  state: AudioContextState = 'suspended';
  currentTime = 0;
  sampleRate = 44100;
  destination = new MockNode();
  createdOscillators = 0;
  createdGains = 0;
  oscillators: MockOscillatorNode[] = [];
  gains: MockGainNode[] = [];
  resume = vi.fn(async () => {
    this.state = 'running';
  });
  close = vi.fn(async () => {
    this.state = 'closed';
  });

  createGain() {
    this.createdGains += 1;
    const node = new MockGainNode();
    this.gains.push(node);
    return node;
  }

  createOscillator() {
    this.createdOscillators += 1;
    const node = new MockOscillatorNode();
    this.oscillators.push(node);
    return node;
  }

  createBiquadFilter() {
    return new MockBiquadFilterNode();
  }

  createWaveShaper() {
    return new MockWaveShaperNode();
  }

  createBufferSource() {
    return new MockBufferSourceNode();
  }

  createBuffer(channels: number, length: number, sampleRate: number) {
    return new MockAudioBuffer(channels, length, sampleRate);
  }
}

const originalAudioContext = (globalThis as Record<string, unknown>).AudioContext;
const originalWebkitAudioContext = (globalThis as Record<string, unknown>).webkitAudioContext;

afterEach(() => {
  if (originalAudioContext === undefined) {
    delete (globalThis as Record<string, unknown>).AudioContext;
  } else {
    (globalThis as Record<string, unknown>).AudioContext = originalAudioContext;
  }
  if (originalWebkitAudioContext === undefined) {
    delete (globalThis as Record<string, unknown>).webkitAudioContext;
  } else {
    (globalThis as Record<string, unknown>).webkitAudioContext = originalWebkitAudioContext;
  }
  vi.restoreAllMocks();
});

const SAMPLE_STATE = {
  rpm: 0.55,
  throttle: 0.75,
  speed: 22,
  gear: 3,
  exhaust: 'open' as const,
  rain: 0.6,
  heat: 2 as const,
  riding: true,
};

const ALL_CATEGORIES: readonly LineCategory[] = [
  'ped_scold',
  'traffic_honk',
  'police_chase',
  'police_busted',
  'police_clear',
  'mamak_order',
  'sprint_rival',
  'tapau_pickup',
  'tapau_done',
  'tapau_late',
  'photo_snap',
  'recall',
];

describe('audio engine (Review Focus #4: pre-gesture lock)', () => {
  it('safely no-ops when AudioContext is missing and before unlock()', () => {
    delete (globalThis as Record<string, unknown>).AudioContext;
    delete (globalThis as Record<string, unknown>).webkitAudioContext;

    const events = new EventBus();
    const audio = createAudio(events);

    expect(audio.unlocked).toBe(false);
    expect(audio.muted).toBe(false);

    // Pre-unlock operations and events must never throw.
    expect(() => audio.update(0.016, SAMPLE_STATE)).not.toThrow();
    expect(() => audio.play('horn')).not.toThrow();
    expect(() => audio.setMuted(true)).not.toThrow();
    expect(audio.muted).toBe(true);
    expect(() => audio.setMuted(false)).not.toThrow();

    expect(() =>
      events.emit('bike:nearmiss', { speed: 70, dist: 0.4, reward: 50 }),
    ).not.toThrow();
    expect(() =>
      events.emit('law:flash', { speed: 95, limit: 60, fine: 200 }),
    ).not.toThrow();

    // Radio station cycles cleanly even before unlock.
    const names = new Set<string>([audio.stationName]);
    for (let i = 0; i < 4; i++) {
      names.add(audio.nextRadio());
    }
    expect(names.size).toBe(4);
    expect(audio.unlocked).toBe(false);

    // Calling unlock without browser AudioContext still never throws.
    expect(() => audio.unlock()).not.toThrow();
    expect(audio.unlocked).toBe(false);

    expect(() => audio.dispose()).not.toThrow();
  });

  it('never constructs AudioContext until unlock() is called, then resumes and disposes cleanly', async () => {
    const instances: MockAudioContext[] = [];
    class SpyAudioContext extends MockAudioContext {
      constructor() {
        super();
        instances.push(this);
      }
    }
    (globalThis as Record<string, unknown>).AudioContext = SpyAudioContext;

    const events = new EventBus();
    const audio = createAudio(events);

    audio.update(0.016, SAMPLE_STATE);
    audio.play('click');
    events.emit('bike:bump', { strength: 0.5, kind: 'traffic', x: 0, z: 0 });
    expect(instances.length).toBe(0);
    expect(audio.unlocked).toBe(false);

    audio.unlock();
    expect(instances.length).toBe(1);
    expect(instances[0].resume).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(audio.unlocked).toBe(true);

    const oscBefore = instances[0].createdOscillators;
    expect(() => audio.update(0.016, SAMPLE_STATE)).not.toThrow();
    expect(() => audio.update(0.016, { ...SAMPLE_STATE, throttle: 0.05, gear: 4 })).not.toThrow();
    expect(() => audio.play('horn')).not.toThrow();
    expect(instances[0].createdOscillators).toBeGreaterThan(oscBefore);

    // EventBus hooks trigger SFX once unlocked.
    const oscBeforeEvents = instances[0].createdOscillators;
    events.emit('bike:nearmiss', { speed: 60, dist: 0.5, reward: 40 });
    events.emit('bike:bump', { strength: 0.6, kind: 'prop', x: 1, z: 1 });
    events.emit('bike:stunt', { kind: 'wheelie', duration: 2, points: 200, reward: 20 });
    events.emit('law:flash', { speed: 100, limit: 60, fine: 250 });
    events.emit('law:busted', { fine: 250, brokeErrand: false });
    events.emit('photo:snap', {
      entry: { id: 'p1', landmarkId: 'kl_tower', title: 'KL Tower', stars: 3, timestamp: 1 },
      reward: 200,
    });
    events.emit('job:done', { kind: 'tapau', success: true, reward: 250 });
    expect(instances[0].createdOscillators).toBeGreaterThan(oscBeforeEvents);

    // Radio switches through all 3 synth stations + off without throwing.
    for (let i = 0; i < 4; i++) {
      audio.nextRadio();
      instances[0].currentTime += 0.5;
      expect(() => audio.update(0.25, SAMPLE_STATE)).not.toThrow();
    }

    audio.dispose();
    const oscAfterDispose = instances[0].createdOscillators;
    events.emit('law:flash', { speed: 120, limit: 60, fine: 300 });
    events.emit('bike:stunt', { kind: 'superman', duration: 3, points: 400, reward: 40 });
    expect(instances[0].createdOscillators).toBe(oscAfterDispose);
  });

  it('exercises engine, sfx, and radio synths cleanly across all presets', () => {
    const ctx = new MockAudioContext() as unknown as AudioContext;
    ctx.resume();

    const engine = createEngineSynth(ctx, ctx.destination);
    for (const exhaust of ['stock', 'open', 'racing'] as const) {
      expect(() => engine.update(0.016, 0.65, 0.9, 28, 3, exhaust, true)).not.toThrow();
      expect(() => engine.update(0.016, 0.58, 0.0, 26, 4, exhaust, true)).not.toThrow();
    }
    expect(() => engine.update(0.016, 0.15, 0.0, 0, 1, 'stock', false)).not.toThrow();
    expect(() => engine.dispose()).not.toThrow();

    const sfx = createSfxBank(ctx, ctx.destination);
    const names: SfxName[] = [
      'horn',
      'nearmiss',
      'flash',
      'bump',
      'stunt',
      'click',
      'busted',
      'cash',
      'photo',
    ];
    for (const name of names) {
      expect(() => sfx.play(name)).not.toThrow();
    }
    expect(() => sfx.updateAmbient(0.05, 0.8, 3)).not.toThrow();
    expect(() => sfx.updateAmbient(0.05, 0, 0)).not.toThrow();
    expect(() => sfx.dispose()).not.toThrow();

    const radio = createRadioSynth(ctx, ctx.destination);
    const expectedStations: RadioStationId[] = ['lofi', 'kapak', 'citypop', 'off'];
    const seenIds: RadioStationId[] = [];
    for (const id of expectedStations) {
      radio.setStation(id);
      seenIds.push(radio.station);
      expect(radio.stationName.length).toBeGreaterThan(0);
      expect(() => radio.update(0.25)).not.toThrow();
    }
    expect(seenIds).toEqual(expectedStations);
    const nextFromOff = radio.next();
    expect(nextFromOff).not.toBe('off');
    expect(() => radio.dispose()).not.toThrow();
  });

  it('scales engine oscillator frequency significantly across normalized 0..1 RPM values', () => {
    const mockCtx = new MockAudioContext();
    const ctx = mockCtx as unknown as AudioContext;
    ctx.resume();

    const engine = createEngineSynth(ctx, ctx.destination);
    const fundamental = mockCtx.oscillators[0];

    // Idle normalized RPM (0.15) from bike.state.rpm.
    engine.update(0.016, 0.15, 0.0, 0, 1, 'stock', true);
    const idleHz = fundamental.frequency.value;

    // High-rev normalized RPM (0.85) from bike.state.rpm.
    engine.update(0.016, 0.85, 0.9, 24, 3, 'racing', true);
    const highRevHz = fundamental.frequency.value;

    expect(highRevHz).toBeGreaterThan(idleHz + 90);
    expect(idleHz).toBeCloseTo(34 + 0.15 * 148, 1);
    expect(highRevHz).toBeGreaterThan(155);
    engine.dispose();
  });

  it('fades radio masterGain and old station bus down cleanly on switch and off', () => {
    const mockCtx = new MockAudioContext();
    const ctx = mockCtx as unknown as AudioContext;
    ctx.resume();

    const radio = createRadioSynth(ctx, ctx.destination);
    // masterGain is the first gain node created by createRadioSynth.
    const masterGain = mockCtx.gains[0];
    expect(masterGain.gain.value).toBe(0);

    radio.setStation('lofi');
    const lofiBus = mockCtx.gains[1];
    expect(masterGain.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0.24, expect.any(Number));
    expect(masterGain.gain.value).toBeCloseTo(0.24, 5);
    expect(lofiBus.gain.value).toBe(1);

    radio.update(0.25);
    radio.setStation('kapak');
    // Old lofi bus must fade to 0 when switching stations so chord tails cannot ring over kapak.
    expect(lofiBus.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, expect.any(Number));
    expect(lofiBus.gain.value).toBe(0);

    radio.setStation('off');
    expect(masterGain.gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, expect.any(Number));
    expect(masterGain.gain.value).toBe(0);
    radio.dispose();
  });

  it('disposes started synths and closes AudioContext when unlock() fails mid-init', () => {
    const instances: MockAudioContext[] = [];
    class FailingSfxAudioContext extends MockAudioContext {
      private bufferCalls = 0;
      constructor() {
        super();
        instances.push(this);
      }
      override createBuffer(channels: number, length: number, sampleRate: number) {
        this.bufferCalls += 1;
        // Call 1 belongs to createEngineSynth; call 2 fails inside createSfxBank.
        if (this.bufferCalls === 2) {
          throw new Error('simulated sfx init failure');
        }
        return super.createBuffer(channels, length, sampleRate);
      }
    }
    (globalThis as Record<string, unknown>).AudioContext = FailingSfxAudioContext;

    const events = new EventBus();
    const audio = createAudio(events);
    expect(() => audio.unlock()).not.toThrow();
    expect(audio.unlocked).toBe(false);
    expect(instances.length).toBe(1);
    expect(instances[0].close).toHaveBeenCalledTimes(1);
    expect(instances[0].oscillators.length).toBe(3);
    for (const osc of instances[0].oscillators) {
      expect(osc.stop).toHaveBeenCalledTimes(1);
    }
    audio.dispose();
  });
});

describe('localization and dialogue (Review Focus #5)', () => {
  it('has distinct non-empty EN and BM translations for every I18N_KEY with no em/en dashes', () => {
    expect(I18N_KEYS.length).toBeGreaterThan(40);
    const seen = new Set<string>();
    for (const key of I18N_KEYS) {
      expect(seen.has(key), `duplicate i18n key: ${key}`).toBe(false);
      seen.add(key);

      const en = t(key, 'en').trim();
      const bm = t(key, 'bm').trim();
      expect(en.length, `empty en for ${key}`).toBeGreaterThan(0);
      expect(bm.length, `empty bm for ${key}`).toBeGreaterThan(0);
      expect(en, `raw key leaked for en ${key}`).not.toBe(key);
      expect(bm, `raw key leaked for bm ${key}`).not.toBe(key);
      expect(en, `identical en/bm for ${key}`).not.toBe(bm);
      expect(en).not.toMatch(/[\u2013\u2014]|--/);
      expect(bm).not.toMatch(/[\u2013\u2014]|--/);
    }
  });

  it('has complete warm Manglish/Malay lines with English glosses across every LineCategory', () => {
    const ids = new Set<string>();
    for (const cat of ALL_CATEGORIES) {
      const lines = DIALOGUE_BANK[cat];
      expect(lines.length, `category ${cat} needs >= 3 lines`).toBeGreaterThanOrEqual(3);

      for (const line of lines) {
        expect(line.id.trim().length).toBeGreaterThan(0);
        expect(ids.has(line.id), `duplicate line id: ${line.id}`).toBe(false);
        ids.add(line.id);

        expect(line.speaker.trim().length).toBeGreaterThan(0);
        expect(line.text.trim().length).toBeGreaterThan(0);
        expect(line.en.trim().length).toBeGreaterThan(0);
        expect(line.text).not.toMatch(/[\u2013\u2014]|--/);
        expect(line.en).not.toMatch(/[\u2013\u2014]|--/);
        expect(findLineById(line.id)).toEqual(line);
      }

      const seededA = pickLine(cat, 0);
      const seededB = pickLine(cat, lines.length);
      expect(seededA).toEqual(lines[0]);
      expect(seededB).toEqual(lines[0]);
      expect(lines).toContainEqual(pickLine(cat));
    }
    expect(findLineById('nonexistent_line_id')).toBeUndefined();
  });

  it('keeps tapau_late out of tapau_done while preserving findLineById lookup', () => {
    expect(DIALOGUE_BANK.tapau_done.some((line) => line.id === 'tapau_late')).toBe(false);
    for (let seed = 0; seed < DIALOGUE_BANK.tapau_done.length * 4; seed++) {
      expect(pickLine('tapau_done', seed).id).not.toBe('tapau_late');
    }
    const lateLine = findLineById('tapau_late');
    expect(lateLine).toBeDefined();
    expect(DIALOGUE_BANK.tapau_late).toContainEqual(lateLine);
  });
});
