(function (root) {
  'use strict';

  const STORAGE_KEY = 'locknroll_muted';
  let ctx = null;
  let muted = false;

  try {
    muted = localStorage.getItem(STORAGE_KEY) === '1';
  } catch (_) {
    muted = false;
  }

  function ensureContext() {
    if (muted) return null;
    if (!ctx) {
      const AudioCtx = root.AudioContext || root.webkitAudioContext;
      if (!AudioCtx) return null;
      try {
        ctx = new AudioCtx();
      } catch (_) {
        return null;
      }
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function playTone(freq, startOffset, duration, type = 'triangle', volume = 0.14, endFreq = null) {
    const c = ensureContext();
    if (!c) return;
    const now = c.currentTime + startOffset;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function playNoiseClick(startOffset, duration, volume = 0.08, cutoff = 1800) {
    const c = ensureContext();
    if (!c) return;
    const sampleCount = Math.max(1, Math.floor(c.sampleRate * duration));
    const buffer = c.createBuffer(1, sampleCount, c.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / sampleCount);
    }
    const source = c.createBufferSource();
    source.buffer = buffer;

    const filter = c.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = cutoff;
    filter.Q.value = 2.0;

    const gain = c.createGain();
    const now = c.currentTime + startOffset;
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(c.destination);
    source.start(now);
  }

  const Sound = {
    isMuted() {
      return muted;
    },

    setMuted(next) {
      muted = Boolean(next);
      try {
        localStorage.setItem(STORAGE_KEY, muted ? '1' : '0');
      } catch (_) {
        // ignore storage errors
      }
      return muted;
    },

    toggleMute() {
      return this.setMuted(!muted);
    },

    unlock() {
      ensureContext();
    },

    place() {
      playTone(260, 0, 0.075, 'triangle', 0.16, 150);
      playNoiseClick(0, 0.035, 0.08, 1600);
    },

    returnDie() {
      playTone(240, 0, 0.07, 'sine', 0.1, 360);
    },

    select() {
      playTone(520, 0, 0.045, 'sine', 0.06, 620);
    },

    roll() {
      const delays = [0, 0.055, 0.115, 0.18];
      delays.forEach((d, idx) => {
        playNoiseClick(d, 0.04, 0.07, 1300 + idx * 240);
        playTone(190 + idx * 35, d, 0.05, 'triangle', 0.05, 110);
      });
    },

    score() {
      playTone(523.25, 0, 0.14, 'triangle', 0.1);
      playTone(659.25, 0.06, 0.18, 'triangle', 0.11);
      playTone(783.99, 0.12, 0.24, 'sine', 0.1);
    },

    clearPrime(comboCount = 1) {
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
      if (comboCount >= 2) {
        notes.push(1567.98);
      }
      playNoiseClick(0, 0.06, 0.09, 2600);
      playTone(220, 0, 0.12, 'triangle', 0.12, 440);
      notes.forEach((f, idx) => {
        const t = idx * 0.05;
        playTone(f, t, 0.36, 'triangle', 0.11);
        playTone(f * 2, t + 0.015, 0.22, 'sine', 0.045);
      });
    },

    jokerEarned() {
      const notes = [659.25, 880, 1174.66, 1567.98];
      notes.forEach((f, idx) => {
        playTone(f, 0.04 + idx * 0.07, 0.3, 'sine', 0.1);
      });
    },

    allClear() {
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98, 2093.0];
      playNoiseClick(0, 0.08, 0.1, 3000);
      playTone(261.63, 0, 0.18, 'triangle', 0.13, 523.25);
      notes.forEach((f, idx) => {
        const t = idx * 0.058;
        playTone(f, t, 0.48, 'triangle', 0.12);
        playTone(f * 2, t + 0.02, 0.28, 'sine', 0.05);
      });
    },

    bomb() {
      playNoiseClick(0, 0.16, 0.2, 650);
      playTone(170, 0, 0.24, 'sawtooth', 0.14, 42);
      playTone(95, 0.03, 0.28, 'triangle', 0.14, 38);
    },

    unlockItem() {
      playTone(440, 0, 0.08, 'triangle', 0.1, 660);
      playTone(659.25, 0.06, 0.14, 'sine', 0.11, 880);
    },

    coin() {
      playTone(987.77, 0, 0.07, 'sine', 0.09);
      playTone(1318.5, 0.055, 0.18, 'sine', 0.1);
    },

    levelUp() {
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98, 2093.0];
      notes.forEach((f, idx) => {
        const t = idx * 0.055;
        playTone(f, t, 0.42, 'triangle', 0.12);
        playTone(f * 1.5, t + 0.02, 0.25, 'sine', 0.045);
      });
    },

    gameOver() {
      const notes = [392, 349.23, 329.63, 261.63];
      notes.forEach((f, idx) => {
        playTone(f, idx * 0.13, 0.38, 'triangle', 0.12);
      });
    },
  };

  root.LockNRollSound = Sound;
})(typeof globalThis !== 'undefined' ? globalThis : this);
