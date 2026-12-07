/**
 * Audio-Reactive Spatial Sound Engine (Web Audio API):
 * - Harmonic ambient drone modulated by gaze focus
 * - Stereo-panned sonar/click pings per edit (right = addition, left = deletion)
 * - Underwater low-pass sweep + harsh static buildup proportional to missed edits when distracted
 */

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export class SpatialSoundEngine {
  constructor() {
    this.ctx = null;
    this.initialized = false;
    this.muted = false;

    this.masterGain = null;
    this.focusFilter = null;
    this.droneGain = null;
    this.droneOscs = [];

    this.noiseGain = null;
    this.noiseFilter = null;
    this.noiseSource = null;

    this.lastPingAt = 0;
    this.focusLevel = 1.0;
    this.distractedMissedBurst = 0;
  }

  async init() {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    // Master output chain
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.72;

    const compressor = this.ctx.createDynamicsCompressor();
    compressor.threshold.value = -16;
    compressor.ratio.value = 4;

    // Gaze-controlled underwater low-pass filter
    this.focusFilter = this.ctx.createBiquadFilter();
    this.focusFilter.type = 'lowpass';
    this.focusFilter.frequency.value = 5200;
    this.focusFilter.Q.value = 1.1;

    this.focusFilter.connect(compressor);
    compressor.connect(this.masterGain);
    this.masterGain.connect(this.ctx.destination);

    // 1. Harmonic Ambient Drone (A1 = 55Hz, E2 = 82.5Hz, A2 = 110Hz, E3 = 165Hz)
    this.droneGain = this.ctx.createGain();
    this.droneGain.gain.value = 0.14;
    this.droneGain.connect(this.focusFilter);

    const droneSpecs = [
      { freq: 55, type: 'sine', gain: 0.45 },
      { freq: 82.5, type: 'triangle', gain: 0.22 },
      { freq: 110, type: 'sine', gain: 0.2 },
      { freq: 164.81, type: 'sine', gain: 0.08 }
    ];

    for (const spec of droneSpecs) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = spec.type;
      osc.frequency.value = spec.freq;
      g.gain.value = spec.gain;
      osc.connect(g);
      g.connect(this.droneGain);
      osc.start();
      this.droneOscs.push({ osc, baseFreq: spec.freq });
    }

    // Slow breathing LFO on drone gain
    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    lfo.frequency.value = 0.16;
    lfoGain.gain.value = 0.025;
    lfo.connect(lfoGain);
    lfoGain.connect(this.droneGain.gain);
    lfo.start();

    // 2. Harsh Static Noise Generator (bypasses underwater LPF partially so static cuts through)
    const bufferSize = this.ctx.sampleRate * 2;
    const noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }

    this.noiseSource = this.ctx.createBufferSource();
    this.noiseSource.buffer = noiseBuffer;
    this.noiseSource.loop = true;

    this.noiseFilter = this.ctx.createBiquadFilter();
    this.noiseFilter.type = 'bandpass';
    this.noiseFilter.frequency.value = 1850;
    this.noiseFilter.Q.value = 0.9;

    this.noiseGain = this.ctx.createGain();
    this.noiseGain.gain.value = 0;

    this.noiseSource.connect(this.noiseFilter);
    this.noiseFilter.connect(this.noiseGain);
    this.noiseGain.connect(compressor);
    this.noiseSource.start();

    this.initialized = true;
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.72, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  updateGaze(focusLevel, missedInStreak = 0) {
    this.focusLevel = focusLevel;
    if (!this.initialized || !this.ctx) return;

    const now = this.ctx.currentTime;
    const distraction = clamp(1 - focusLevel, 0, 1);

    // Underwater low-pass sweep: crisp 5600Hz when focused -> muffled 175Hz when looking away
    // Fast snap back open when returning focus!
    const targetCutoff = 175 + Math.pow(focusLevel, 1.8) * 5425;
    const timeConst = focusLevel > 0.65 ? 0.06 : 0.14;
    this.focusFilter.frequency.setTargetAtTime(targetCutoff, now, timeConst);

    // Subtle unsettling detune on harmonic drone while distracted
    for (let i = 0; i < this.droneOscs.length; i += 1) {
      const { osc, baseFreq } = this.droneOscs[i];
      const detuneOffset = distraction * (i % 2 === 0 ? -9 : 13);
      osc.frequency.setTargetAtTime(baseFreq + detuneOffset * 0.15, now, 0.12);
    }

    // Static noise swells proportionally to distraction + missed edits escaping unseen
    const streakBoost = Math.min(0.24, missedInStreak * 0.012);
    const targetStatic = distraction > 0.14 ? Math.pow(distraction, 1.35) * (0.08 + streakBoost) : 0;
    this.noiseGain.gain.setTargetAtTime(targetStatic, now, 0.09);
    this.noiseFilter.frequency.setTargetAtTime(1100 + distraction * 2400, now, 0.1);
  }

  playEditPing(edit) {
    if (!this.initialized || !this.ctx || this.muted) return;

    const nowMs = performance.now();
    // Throttle ambient chatter so high-priority / large edits always stay clean
    const minInterval = edit.priority === 'high' ? 65 : 135;
    if (nowMs - this.lastPingAt < minInterval) return;
    this.lastPingAt = nowMs;

    const now = this.ctx.currentTime;
    const isAdd = edit.direction === 'add';

    // Pentatonic harmonic pitches for clean crystalline sonar pings
    const addScale = [440, 523.25, 587.33, 659.25, 783.99, 880];
    const delScale = [220, 246.94, 293.66, 329.63, 392.0];
    const scale = isAdd ? addScale : delScale;

    const sizeFactor = clamp(Math.log10(Math.max(10, Math.abs(edit.delta))) / 4, 0.15, 1);
    const pitchIdx = clamp(Math.floor((1 - sizeFactor) * (scale.length - 1)), 0, scale.length - 1);
    const freq = scale[pitchIdx] * (edit.isHebrew ? 1.0 : 0.995 + Math.random() * 0.01);

    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    const panner = this.ctx.createStereoPanner();

    osc.type = edit.isAnon ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(freq, now);
    if (!isAdd) {
      // Deletions drop slightly in pitch like an inward thud/sonar dip
      osc.frequency.exponentialRampToValueAtTime(freq * 0.78, now + 0.18);
    }

    // Pan RIGHT for additions, LEFT for deletions
    panner.pan.value = isAdd ? 0.58 + Math.random() * 0.28 : -(0.58 + Math.random() * 0.28);

    const peakVol =
      (0.03 + sizeFactor * 0.08) *
      (edit.priority === 'high' ? 1.45 : 0.85) *
      (edit.isAnon ? 1.25 : 1.0);

    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(clamp(peakVol, 0.01, 0.22), now + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, now + (edit.priority === 'high' ? 0.34 : 0.18));

    osc.connect(env);
    env.connect(panner);
    panner.connect(this.focusFilter);

    osc.start(now);
    osc.stop(now + 0.38);
  }
}
