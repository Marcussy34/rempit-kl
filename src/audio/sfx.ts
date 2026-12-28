import { clamp } from '../core/shared.ts';

export type SfxName =
  | 'horn'
  | 'nearmiss'
  | 'flash'
  | 'bump'
  | 'stunt'
  | 'click'
  | 'busted'
  | 'cash'
  | 'photo';

export interface SfxBank {
  play(name: SfxName): void;
  updateAmbient(dt: number, rain: number, sirenLevel: number): void;
  dispose(): void;
}

function makeWhiteNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const len = Math.max(256, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

// Paul Kellet pink-noise filter gives smooth monsoon rain hiss instead of harsh white static.
function makePinkNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
  const len = Math.max(512, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < len; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    data[i] = clamp((b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11, -1, 1);
    b6 = white * 0.115926;
  }
  return buffer;
}

function safeStop(node: { stop: (when?: number) => void }): void {
  try {
    node.stop();
  } catch {
    // Ignore nodes already stopped in minimal contexts.
  }
}

// Procedural street, police siren, monsoon rain, and UI feedback SFX bank.
export function createSfxBank(ctx: AudioContext, destination: AudioNode): SfxBank {
  const bus = ctx.createGain();
  bus.gain.value = 0.85;
  bus.connect(destination);

  const whiteBuf = makeWhiteNoiseBuffer(ctx, 0.5);
  const pinkBuf = makePinkNoiseBuffer(ctx, 2.5);

  // Persistent monsoon rain loop scaled smoothly by rain intensity (0..1).
  const rainSource = ctx.createBufferSource();
  rainSource.buffer = pinkBuf;
  rainSource.loop = true;
  const rainFilter = ctx.createBiquadFilter();
  rainFilter.type = 'lowpass';
  rainFilter.frequency.value = 1850;
  rainFilter.Q.value = 0.6;
  const rainGain = ctx.createGain();
  rainGain.gain.value = 0;
  rainSource.connect(rainFilter);
  rainFilter.connect(rainGain);
  rainGain.connect(bus);
  rainSource.start();

  // Persistent Polis Trafik two-tone hi-lo siren modulated smoothly by sirenLevel (0..3).
  const sirenOsc = ctx.createOscillator();
  sirenOsc.type = 'sawtooth';
  sirenOsc.frequency.value = 660;
  const sirenFilter = ctx.createBiquadFilter();
  sirenFilter.type = 'bandpass';
  sirenFilter.frequency.value = 820;
  sirenFilter.Q.value = 2.0;
  const sirenGain = ctx.createGain();
  sirenGain.gain.value = 0;
  sirenOsc.connect(sirenFilter);
  sirenFilter.connect(sirenGain);
  sirenGain.connect(bus);
  sirenOsc.start();

  let sirenPhase = 0;
  let disposed = false;

  function playTone(
    freqStart: number,
    freqEnd: number,
    delay: number,
    duration: number,
    gainPeak: number,
    type: OscillatorType = 'triangle',
  ): void {
    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, start);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), start + duration);
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(gainPeak, start + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(g);
    g.connect(bus);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  }

  function playNoiseBurst(
    delay: number,
    duration: number,
    freqStart: number,
    freqEnd: number,
    filterType: BiquadFilterType,
    q: number,
    gainPeak: number,
  ): void {
    const start = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = whiteBuf;
    const filt = ctx.createBiquadFilter();
    filt.type = filterType;
    filt.Q.value = q;
    filt.frequency.setValueAtTime(freqStart, start);
    if (freqEnd !== freqStart) {
      filt.frequency.exponentialRampToValueAtTime(Math.max(80, freqEnd), start + duration);
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainPeak, start);
    g.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    src.connect(filt);
    filt.connect(g);
    g.connect(bus);
    src.start(start);
    src.stop(start + duration + 0.02);
  }

  function playHorn(): void {
    // Classic Malaysian kapcai twin beep-beep.
    const hits = [0, 0.14];
    for (const offset of hits) {
      const start = ctx.currentTime + offset;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(0.16, start + 0.008);
      g.gain.setValueAtTime(0.14, start + 0.075);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 0.095);

      const filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.value = 920;
      filt.Q.value = 1.4;
      filt.connect(g);
      g.connect(bus);

      for (const hz of [430, 540]) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(hz, start);
        osc.connect(filt);
        osc.start(start);
        osc.stop(start + 0.11);
      }
    }
  }

  function play(name: SfxName): void {
    if (disposed) return;
    switch (name) {
      case 'horn':
        playHorn();
        break;
      case 'nearmiss':
        // Doppler lane-split whoosh sweeping past the helmet.
        playNoiseBurst(0, 0.24, 1800, 320, 'bandpass', 2.4, 0.22);
        playTone(460, 190, 0, 0.18, 0.06, 'sine');
        break;
      case 'flash':
        // Crisp AES speed camera shutter + flash strobe ping.
        playNoiseBurst(0, 0.045, 2400, 1200, 'highpass', 1.1, 0.24);
        playNoiseBurst(0.05, 0.035, 1900, 900, 'highpass', 1.2, 0.18);
        playTone(1320, 1980, 0.02, 0.16, 0.11, 'sine');
        break;
      case 'bump':
        // Comical low arcade thud.
        playTone(145, 42, 0, 0.18, 0.34, 'sine');
        playNoiseBurst(0, 0.09, 520, 180, 'lowpass', 0.9, 0.14);
        break;
      case 'stunt':
        playTone(523.25, 523.25, 0, 0.11, 0.11, 'triangle');
        playTone(659.25, 659.25, 0.06, 0.12, 0.11, 'triangle');
        playTone(783.99, 783.99, 0.12, 0.14, 0.12, 'triangle');
        playTone(1046.5, 1046.5, 0.18, 0.2, 0.13, 'sine');
        break;
      case 'click':
        playTone(720, 520, 0, 0.045, 0.09, 'triangle');
        break;
      case 'busted':
        // Lighthearted descending arcade sting.
        playTone(349.23, 330, 0, 0.18, 0.16, 'sawtooth');
        playTone(329.63, 311, 0.19, 0.18, 0.15, 'sawtooth');
        playTone(293.66, 200, 0.38, 0.42, 0.16, 'sawtooth');
        break;
      case 'cash':
        playTone(1318.51, 1318.51, 0, 0.1, 0.12, 'sine');
        playTone(1975.53, 1975.53, 0.075, 0.22, 0.13, 'sine');
        break;
      case 'photo':
        // Dual camera shutter click + warm capture chime.
        playNoiseBurst(0, 0.035, 3200, 1600, 'highpass', 1.4, 0.2);
        playNoiseBurst(0.055, 0.03, 2600, 1400, 'highpass', 1.4, 0.14);
        playTone(987.77, 1318.51, 0.06, 0.14, 0.08, 'sine');
        break;
    }
  }

  function updateAmbient(rawDt: number, rain: number, sirenLevel: number): void {
    if (disposed) return;
    const dt = clamp(rawDt, 0, 0.25);
    const now = ctx.currentTime;
    const rainLevel = clamp(rain, 0, 1);
    const sirenNorm = clamp(sirenLevel, 0, 3) / 3;

    rainGain.gain.setTargetAtTime(rainLevel * 0.22, now, 0.18);
    rainFilter.frequency.setTargetAtTime(1100 + rainLevel * 1800, now, 0.22);

    if (sirenNorm > 0.01) {
      // Higher heat pulses the two-tone Polis Trafik siren faster and slightly louder.
      sirenPhase += dt * (1.35 + sirenNorm * 0.8);
      const hiTone = Math.sin(sirenPhase * Math.PI * 2) >= 0;
      sirenOsc.frequency.setTargetAtTime(hiTone ? 880 : 660, now, 0.035);
      sirenGain.gain.setTargetAtTime(0.025 + sirenNorm * 0.055, now, 0.12);
    } else {
      sirenGain.gain.setTargetAtTime(0, now, 0.14);
    }
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    safeStop(rainSource);
    safeStop(sirenOsc);
    rainSource.disconnect();
    rainFilter.disconnect();
    rainGain.disconnect();
    sirenOsc.disconnect();
    sirenFilter.disconnect();
    sirenGain.disconnect();
    bus.disconnect();
  }

  return { play, updateAmbient, dispose };
}
