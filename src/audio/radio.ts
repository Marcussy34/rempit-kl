import { clamp } from '../core/shared.ts';

export type RadioStationId = 'off' | 'lofi' | 'kapak' | 'citypop';

export interface RadioStationMeta {
  id: RadioStationId;
  name: string;
}

// Original station titles (no real broadcaster trademarks).
export const RADIO_STATIONS: readonly RadioStationMeta[] = [
  { id: 'off', name: 'Radio Off' },
  { id: 'lofi', name: 'KL Night Lo-Fi' },
  { id: 'kapak', name: 'Retro Rock Kapak Synth' },
  { id: 'citypop', name: 'City Pop Cruise' },
];

export function getRadioStationName(id: RadioStationId): string {
  const found = RADIO_STATIONS.find((s) => s.id === id);
  return found ? found.name : RADIO_STATIONS[0].name;
}

export function nextRadioStationId(current: RadioStationId): RadioStationId {
  const idx = RADIO_STATIONS.findIndex((s) => s.id === current);
  const nextIdx = (idx + 1) % RADIO_STATIONS.length;
  return RADIO_STATIONS[nextIdx].id;
}

export interface RadioSynth {
  readonly station: RadioStationId;
  readonly stationName: string;
  next(): RadioStationId;
  setStation(id: RadioStationId): void;
  update(dt: number): void;
  dispose(): void;
}

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function makeHatNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const len = Math.max(128, Math.floor(ctx.sampleRate * 0.08));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

// 4-bar chord progressions in MIDI note numbers for each procedural channel.
const LOFI_CHORDS: readonly (readonly number[])[] = [
  [53, 57, 60, 64], // Fmaj7
  [52, 55, 59, 62], // Em7
  [50, 53, 57, 60], // Dm7
  [48, 52, 55, 59], // Cmaj7
];

const KAPAK_CHORDS: readonly (readonly number[])[] = [
  [45, 52, 57, 60], // Am
  [41, 48, 53, 57], // F
  [48, 55, 60, 64], // C
  [43, 50, 55, 59], // G
];
const KAPAK_ARP = [0, 1, 2, 3, 2, 1, 2, 3];

const CITYPOP_CHORDS: readonly (readonly number[])[] = [
  [50, 54, 57, 61, 64], // Dmaj9
  [49, 52, 56, 59], // C#m7
  [47, 50, 54, 57], // Bm7
  [52, 56, 59, 62, 66], // E9
];

// Step-sequenced 3-channel procedural WebAudio radio driven cleanly from update(dt).
export function createRadioSynth(ctx: AudioContext, destination: AudioNode): RadioSynth {
  const masterGain = ctx.createGain();
  masterGain.gain.value = 0;
  masterGain.connect(destination);

  const warmFilter = ctx.createBiquadFilter();
  warmFilter.type = 'lowpass';
  warmFilter.frequency.value = 2600;
  warmFilter.Q.value = 0.7;
  warmFilter.connect(masterGain);

  const noiseBuf = makeHatNoiseBuffer(ctx);
  let station: RadioStationId = 'off';
  let stationBus: GainNode | null = null;
  let retiringBus: GainNode | null = null;
  let stepAcc = 0;
  let stepIdx = 0;
  let disposed = false;

  function rampGain(param: AudioParam, target: number, fadeS: number): void {
    const now = ctx.currentTime;
    if (typeof param.cancelScheduledValues === 'function') {
      param.cancelScheduledValues(now);
    }
    if (typeof param.setValueAtTime === 'function') {
      param.setValueAtTime(param.value, now);
    }
    if (typeof param.linearRampToValueAtTime === 'function') {
      param.linearRampToValueAtTime(target, now + fadeS);
    } else {
      param.value = target;
    }
  }

  function swapStationBus(id: RadioStationId): void {
    if (retiringBus) {
      retiringBus.disconnect();
      retiringBus = null;
    }
    if (stationBus) {
      // Fade already-scheduled chord tails out in ~30 ms so old notes never ring over new audio.
      rampGain(stationBus.gain, 0, 0.03);
      retiringBus = stationBus;
      stationBus = null;
    }
    if (id !== 'off') {
      const bus = ctx.createGain();
      bus.gain.value = 1;
      bus.connect(warmFilter);
      stationBus = bus;
    }
  }

  function playNote(
    midi: number,
    duration: number,
    gainPeak: number,
    type: OscillatorType,
    detuneCents = 0,
  ): void {
    if (!stationBus) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(midiToHz(midi), now);
    if (detuneCents !== 0) {
      osc.detune.setValueAtTime(detuneCents, now);
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(gainPeak, now + 0.014);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(g);
    g.connect(stationBus);
    osc.start(now);
    osc.stop(now + duration + 0.03);
  }

  function playKick(gainPeak: number, decay: number): void {
    if (!stationBus) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(128, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + decay);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainPeak, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + decay);
    osc.connect(g);
    g.connect(stationBus);
    osc.start(now);
    osc.stop(now + decay + 0.02);
  }

  function playNoiseHit(freq: number, filterType: BiquadFilterType, duration: number, gainPeak: number): void {
    if (!stationBus) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const filt = ctx.createBiquadFilter();
    filt.type = filterType;
    filt.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainPeak, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    src.connect(filt);
    filt.connect(g);
    g.connect(stationBus);
    src.start(now);
    src.stop(now + duration + 0.01);
  }

  function stepLofi(bar: number, step: number): void {
    const chord = LOFI_CHORDS[bar % LOFI_CHORDS.length];
    if (step === 0) {
      warmFilter.frequency.setTargetAtTime(1180, ctx.currentTime, 0.08);
      for (const note of chord) {
        playNote(note + 12, 1.85, 0.055, 'triangle', (Math.random() - 0.5) * 8);
      }
      playNote(chord[0] - 12, 1.1, 0.14, 'sine');
    }
    if (step === 0 || step === 10) playKick(0.22, 0.18);
    if (step === 4 || step === 12) playNoiseHit(1600, 'bandpass', 0.075, 0.08);
    if (step % 2 === 0) playNoiseHit(6200, 'highpass', 0.03, 0.035);
    if (step === 7 || step === 14) {
      playNote(chord[step % chord.length] + 24, 0.45, 0.04, 'sine');
    }
  }

  function stepKapak(bar: number, step: number): void {
    const chord = KAPAK_CHORDS[bar % KAPAK_CHORDS.length];
    warmFilter.frequency.setTargetAtTime(2400, ctx.currentTime, 0.06);
    if (step % 2 === 0) {
      const idx = KAPAK_ARP[(step / 2) % KAPAK_ARP.length];
      playNote(chord[idx] + 12, 0.28, 0.065, 'sawtooth', 5);
    }
    if (step % 4 === 0) {
      playNote(chord[0], 0.34, 0.15, 'sawtooth');
      playKick(0.25, 0.16);
    }
    if (step === 4 || step === 12) {
      // Classic 80s/90s gated snare pulse.
      playNoiseHit(1900, 'bandpass', 0.16, 0.18);
      playNote(50, 0.1, 0.08, 'triangle');
    }
    if (step === 0 || step === 8) {
      // Soaring power-ballad lead note.
      playNote(chord[2] + 24, 0.55, 0.055, 'sawtooth', -4);
    }
  }

  function stepCitypop(bar: number, step: number): void {
    const chord = CITYPOP_CHORDS[bar % CITYPOP_CHORDS.length];
    warmFilter.frequency.setTargetAtTime(3400, ctx.currentTime, 0.05);
    // Breezy syncopated electric-piano chord stabs.
    if (step === 0 || step === 3 || step === 6 || step === 11) {
      for (const note of chord) {
        playNote(note + 12, 0.24, 0.048, 'triangle');
      }
    }
    // Bouncy octave synth bass.
    if (step % 2 === 0) {
      const octaveBoost = step % 4 === 2 ? 12 : 0;
      playNote(chord[0] - 12 + octaveBoost, 0.16, 0.15, 'sawtooth');
    }
    if (step % 4 === 0) playKick(0.22, 0.14);
    if (step === 4 || step === 12) playNoiseHit(2300, 'highpass', 0.075, 0.12);
    if (step % 2 === 1) playNoiseHit(7600, 'highpass', 0.032, 0.05);
  }

  function stepBpm(id: RadioStationId): number {
    switch (id) {
      case 'lofi':
        return 80;
      case 'kapak':
        return 108;
      case 'citypop':
        return 118;
      default:
        return 0;
    }
  }

  function setStation(id: RadioStationId): void {
    if (disposed) return;
    swapStationBus(id);
    station = id;
    stepAcc = 0;
    stepIdx = 0;
    rampGain(masterGain.gain, id === 'off' ? 0 : 0.24, 0.03);
  }

  function next(): RadioStationId {
    setStation(nextRadioStationId(station));
    return station;
  }

  function update(rawDt: number): void {
    if (disposed || station === 'off') return;
    const bpm = stepBpm(station);
    if (bpm <= 0) return;

    const dt = clamp(rawDt, 0, 0.25);
    const stepDuration = 60 / bpm / 4;
    stepAcc += dt;

    // Trigger at most 2 catch-up steps per frame so tab refocus never bursts notes.
    let fired = 0;
    while (stepAcc >= stepDuration && fired < 2) {
      stepAcc -= stepDuration;
      const bar = Math.floor(stepIdx / 16);
      const step = stepIdx % 16;
      if (station === 'lofi') stepLofi(bar, step);
      else if (station === 'kapak') stepKapak(bar, step);
      else if (station === 'citypop') stepCitypop(bar, step);
      stepIdx += 1;
      fired += 1;
    }
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    station = 'off';
    if (retiringBus) {
      retiringBus.disconnect();
      retiringBus = null;
    }
    if (stationBus) {
      stationBus.disconnect();
      stationBus = null;
    }
    warmFilter.disconnect();
    masterGain.disconnect();
  }

  return {
    get station() {
      return station;
    },
    get stationName() {
      return getRadioStationName(station);
    },
    next,
    setStation,
    update,
    dispose,
  };
}
