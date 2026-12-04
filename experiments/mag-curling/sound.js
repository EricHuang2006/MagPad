const cues = {
  grip: ['sine', 340, 520, 0.08, 0.055],
  release: ['triangle', 220, 480, 0.14, 0.075],
  out: ['triangle', 190, 88, 0.18, 0.055],
  'end-score': ['sine', 392, 660, 0.28, 0.08],
  'match-end': ['sine', 440, 880, 0.42, 0.09],
};

function createNoiseBuffer(audio) {
  const length = Math.floor(audio.sampleRate * 1.2);
  const buffer = audio.createBuffer(1, length, audio.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.18 * white) / 1.18;
    data[i] = last * 1.7;
  }
  return buffer;
}

export function createSound() {
  let audio = null;
  let enabled = true;
  let sweepGain = null;
  let sweepFilter = null;
  const lastPlayed = new Map();

  function ensureSweepLoop() {
    if (!audio || sweepGain) return;
    const source = audio.createBufferSource();
    source.buffer = createNoiseBuffer(audio);
    source.loop = true;

    const filter = audio.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1350;
    filter.Q.value = 1.4;

    const gain = audio.createGain();
    gain.gain.value = 0;

    source.connect(filter).connect(gain).connect(audio.destination);
    source.start();
    sweepFilter = filter;
    sweepGain = gain;
  }

  function playTone(shape, startFreq, endFreq, duration, volume) {
    if (!audio || audio.state !== 'running') return;
    const now = audio.currentTime;
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = shape;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain).connect(audio.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  function playClack(strength) {
    if (!audio || audio.state !== 'running') return;
    const now = audio.currentTime;
    if (now - (lastPlayed.get('clack') ?? -Infinity) < 0.04) return;
    const norm = Math.max(0.15, Math.min(1, strength / 5.2));
    const base = 760 + norm * 620;
    playTone('triangle', base, base * 0.42, 0.075, 0.04 + norm * 0.085);
    playTone('sine', base * 1.65, base * 0.9, 0.045, 0.02 + norm * 0.04);
    lastPlayed.set('clack', now);
  }

  return {
    async unlock() {
      if (!enabled || !window.AudioContext) return;
      audio ??= new AudioContext();
      if (audio.state !== 'running') await audio.resume();
      ensureSweepLoop();
    },

    toggle() {
      enabled = !enabled;
      if (!enabled) this.setSweep(0);
      return enabled;
    },

    setSweep(power) {
      if (!sweepGain || !audio || audio.state !== 'running') return;
      const now = audio.currentTime;
      const clamped = enabled ? Math.max(0, Math.min(1, power)) : 0;
      const targetGain = clamped > 0.03 ? 0.015 + clamped * 0.07 : 0;
      sweepGain.gain.setTargetAtTime(targetGain, now, 0.04);
      sweepFilter?.frequency.setTargetAtTime(1050 + clamped * 1150, now, 0.05);
    },

    play(events) {
      if (!enabled || !audio || audio.state !== 'running') return;
      const now = audio.currentTime;
      for (const event of events) {
        if (event.type === 'clack') {
          playClack(event.strength ?? 240);
          continue;
        }
        const cue = cues[event.type];
        if (!cue || now - (lastPlayed.get(event.type) ?? -Infinity) < 0.06) continue;
        const [shape, start, end, duration, volume] = cue;
        playTone(shape, start, end, duration, volume);
        lastPlayed.set(event.type, now);
      }
    },
  };
}
