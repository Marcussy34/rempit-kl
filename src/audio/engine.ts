import { clamp } from '../core/shared.ts';
import type { KapcaiStyle } from '../core/types.ts';

export interface EngineSynth {
  update(
    dt: number,
    rpm: number,
    throttle: number,
    speed: number,
    gear: number,
    exhaust: KapcaiStyle['exhaust'],
    active: boolean,
  ): void;
  dispose(): void;
}

interface ExhaustPreset {
  formantHz: number;
  formantQ: number;
  lowpassHz: number;
  harmonicMix: number;
  subMix: number;
  drive: number;
  outputGain: number;
  crackleChance: number;
  crackleGain: number;
}

// Exhaust timbre presets tuned so stock, open, and racing pipes sound distinct.
const EXHAUST_PRESETS: Record<KapcaiStyle['exhaust'], ExhaustPreset> = {
  stock: {
    formantHz: 460,
    formantQ: 2.0,
    lowpassHz: 1150,
    harmonicMix: 0.22,
    subMix: 0.34,
    drive: 1.4,
    outputGain: 0.2,
    crackleChance: 0.12,
    crackleGain: 0.08,
  },
  open: {
    formantHz: 840,
    formantQ: 4.1,
    lowpassHz: 2300,
    harmonicMix: 0.42,
    subMix: 0.28,
    drive: 2.7,
    outputGain: 0.26,
    crackleChance: 0.55,
    crackleGain: 0.2,
  },
  racing: {
    formantHz: 1180,
    formantQ: 5.4,
    lowpassHz: 3200,
    harmonicMix: 0.56,
    subMix: 0.24,
    drive: 3.8,
    outputGain: 0.3,
    crackleChance: 0.85,
    crackleGain: 0.28,
  },
};

function makeSoftClipCurve(drive: number): Float32Array<ArrayBuffer> {
  const samples = 256;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const norm = Math.tanh(drive);
  for (let i = 0; i < samples; i++) {
    const x = (i / (samples - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * drive) / (norm || 1);
  }
  return curve;
}

function makeCrackleBuffer(ctx: AudioContext): AudioBuffer {
  const len = Math.max(256, Math.floor(ctx.sampleRate * 0.065));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) {
    const env = Math.exp(-i / (len * 0.22));
    data[i] = (Math.random() * 2 - 1) * env;
  }
  return buffer;
}

function safeStop(node: { stop: (when?: number) => void }): void {
  try {
    node.stop();
  } catch {
    // Ignore nodes already stopped or never started in minimal contexts.
  }
}

// Procedural kapcai single-cylinder synth with gear-shift cut and exhaust pop bursts.
export function createEngineSynth(
  ctx: AudioContext,
  destination: AudioNode,
): EngineSynth {
  const masterGain = ctx.createGain();
  masterGain.gain.value = 0;
  masterGain.connect(destination);

  // Parallel body lowpass and resonant exhaust bandpass capture pipe character.
  const bodyFilter = ctx.createBiquadFilter();
  bodyFilter.type = 'lowpass';
  bodyFilter.frequency.value = EXHAUST_PRESETS.stock.lowpassHz;
  bodyFilter.Q.value = 0.8;

  const exhaustFilter = ctx.createBiquadFilter();
  exhaustFilter.type = 'bandpass';
  exhaustFilter.frequency.value = EXHAUST_PRESETS.stock.formantHz;
  exhaustFilter.Q.value = EXHAUST_PRESETS.stock.formantQ;

  const exhaustGain = ctx.createGain();
  exhaustGain.gain.value = 0.65;

  const shaper = ctx.createWaveShaper();
  shaper.oversample = '2x';
  shaper.curve = makeSoftClipCurve(EXHAUST_PRESETS.stock.drive);

  const mixer = ctx.createGain();
  mixer.gain.value = 0.8;
  mixer.connect(shaper);
  shaper.connect(bodyFilter);
  shaper.connect(exhaustFilter);
  bodyFilter.connect(masterGain);
  exhaustFilter.connect(exhaustGain);
  exhaustGain.connect(masterGain);

  // Core 3-oscillator stack: sawtooth buzz + octave harmonic + sub cylinder thump.
  const fundamental = ctx.createOscillator();
  fundamental.type = 'sawtooth';
  fundamental.frequency.value = 44;

  const harmonic = ctx.createOscillator();
  harmonic.type = 'triangle';
  harmonic.frequency.value = 88;

  const sub = ctx.createOscillator();
  sub.type = 'triangle';
  sub.frequency.value = 22;

  const fundGain = ctx.createGain();
  fundGain.gain.value = 0.55;
  const harmGain = ctx.createGain();
  harmGain.gain.value = EXHAUST_PRESETS.stock.harmonicMix;
  const subGain = ctx.createGain();
  subGain.gain.value = EXHAUST_PRESETS.stock.subMix;

  fundamental.connect(fundGain);
  harmonic.connect(harmGain);
  sub.connect(subGain);
  fundGain.connect(mixer);
  harmGain.connect(mixer);
  subGain.connect(mixer);

  fundamental.start();
  harmonic.start();
  sub.start();

  const crackleBuf = makeCrackleBuffer(ctx);
  let lastExhaust: KapcaiStyle['exhaust'] = 'stock';
  let lastGear = 1;
  let lastThrottle = 0;
  let shiftCutTimer = 0;
  let crackleCooldown = 0;
  let disposed = false;

  function triggerPop(preset: ExhaustPreset, rpmNorm: number): void {
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = crackleBuf;

    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = preset.formantHz * (0.9 + Math.random() * 0.55);
    filt.Q.value = 2.6;

    const g = ctx.createGain();
    const peak = preset.crackleGain * (0.55 + 0.45 * rpmNorm);
    g.gain.setValueAtTime(peak, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.06);

    src.connect(filt);
    filt.connect(g);
    g.connect(destination);
    src.start(now);
    src.stop(now + 0.07);
  }

  function update(
    rawDt: number,
    rpm: number,
    throttle: number,
    speed: number,
    gear: number,
    exhaust: KapcaiStyle['exhaust'],
    active: boolean,
  ): void {
    if (disposed) return;
    const dt = clamp(rawDt, 0, 0.25);
    const now = ctx.currentTime;
    const preset = EXHAUST_PRESETS[exhaust] ?? EXHAUST_PRESETS.stock;

    if (exhaust !== lastExhaust) {
      lastExhaust = exhaust;
      shaper.curve = makeSoftClipCurve(preset.drive);
    }

    // Normalize 0..1 RPM from bike.state.rpm to 1100..11800 while supporting raw RPM values > 2.
    const rawRpm = Number.isFinite(rpm)
      ? rpm <= 2.0
        ? 1100 + clamp(rpm, 0, 1) * 10700
        : rpm
      : 1100;
    const safeRpm = clamp(rawRpm, 1100, 11800);
    const safeThrottle = clamp(throttle, 0, 1);
    const rpmNorm = (safeRpm - 1100) / (11800 - 1100);

    if (active && gear !== lastGear) {
      // Brief ignition cut mimics quick underbone clutchless upshift/downshift.
      shiftCutTimer = exhaust === 'racing' ? 0.07 : 0.09;
      if (safeRpm > 3800 && preset.crackleChance > 0.2) {
        triggerPop(preset, rpmNorm);
      }
    }
    lastGear = gear;

    if (shiftCutTimer > 0) shiftCutTimer = Math.max(0, shiftCutTimer - dt);
    if (crackleCooldown > 0) crackleCooldown = Math.max(0, crackleCooldown - dt);

    const speedLift = clamp(speed / 45, 0, 1) * 10;

    // Slight frequency rise with RPM gives the iconic kapcai buzz.
    const fundHz = 34 + rpmNorm * 148 + speedLift;
    fundamental.frequency.setTargetAtTime(fundHz, now, 0.025);
    harmonic.frequency.setTargetAtTime(fundHz * 2.02, now, 0.025);
    sub.frequency.setTargetAtTime(fundHz * 0.5, now, 0.03);

    const filterBoost = 1 + safeThrottle * 0.55 + rpmNorm * 0.7;
    bodyFilter.frequency.setTargetAtTime(preset.lowpassHz * (0.75 + rpmNorm * 0.6), now, 0.04);
    exhaustFilter.frequency.setTargetAtTime(preset.formantHz * filterBoost, now, 0.035);
    exhaustFilter.Q.setTargetAtTime(preset.formantQ, now, 0.04);

    harmGain.gain.setTargetAtTime(preset.harmonicMix * (0.7 + safeThrottle * 0.5), now, 0.03);
    subGain.gain.setTargetAtTime(preset.subMix, now, 0.04);

    const liftOff = lastThrottle > 0.35 && safeThrottle < 0.2;
    if (active && safeRpm > 4200 && crackleCooldown <= 0) {
      if ((liftOff || safeThrottle < 0.12) && Math.random() < preset.crackleChance) {
        triggerPop(preset, rpmNorm);
        crackleCooldown = liftOff ? 0.055 : 0.14;
      }
    }
    lastThrottle = safeThrottle;

    const cutScale = shiftCutTimer > 0 ? 0.28 : 1;
    const targetGain = active
      ? preset.outputGain * (0.34 + 0.38 * rpmNorm + 0.28 * safeThrottle) * cutScale
      : 0;
    masterGain.gain.setTargetAtTime(targetGain, now, active ? 0.035 : 0.08);
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    safeStop(fundamental);
    safeStop(harmonic);
    safeStop(sub);
    fundamental.disconnect();
    harmonic.disconnect();
    sub.disconnect();
    fundGain.disconnect();
    harmGain.disconnect();
    subGain.disconnect();
    mixer.disconnect();
    shaper.disconnect();
    bodyFilter.disconnect();
    exhaustFilter.disconnect();
    exhaustGain.disconnect();
    masterGain.disconnect();
  }

  return { update, dispose };
}
