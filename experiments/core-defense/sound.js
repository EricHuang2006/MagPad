const cues = {
  block: ['triangle', 930, 390, 0.10, 0.12],
  bash: ['triangle', 395, 96, 0.15, 0.13],
  gunfire: ['triangle', 610, 180, 0.08, 0.07],
  dash: ['sine', 180, 560, 0.13, 0.06],
  heal: ['sine', 480, 840, 0.19, 0.065],
  destroy: ['triangle', 340, 128, 0.12, 0.078],
  'core-hit': ['sawtooth', 138, 66, 0.20, 0.055],
  'guard-hit': ['square', 165, 80, 0.11, 0.035],
  respawn: ['sine', 490, 870, 0.23, 0.08],
  wave: ['sine', 330, 520, 0.19, 0.06],
  'boss-wave': ['triangle', 107, 66, 0.39, 0.08],
  clear: ['sine', 440, 710, 0.28, 0.09],
  end: ['triangle', 260, 72, 0.45, 0.08],
};

export function createSound() {
  let audio;
  let enabled = true;
  const lastPlayed = new Map();
  return {
    async unlock() {
      if (!enabled || !window.AudioContext) return;
      audio ??= new AudioContext();
      if (audio.state !== 'running') await audio.resume();
    },
    toggle() {
      enabled = !enabled;
      return enabled;
    },
    play(events) {
      if (!enabled || audio?.state !== 'running') return;
      const now = audio.currentTime;
      for (const {type} of events) {
        if (!cues[type] || now - (lastPlayed.get(type) ?? -Infinity) < 0.055) continue;
        const [shape, start, end, duration, volume] = cues[type];
        const tone = audio.createOscillator();
        const gain = audio.createGain();
        tone.type = shape;
        tone.frequency.setValueAtTime(start, now);
        tone.frequency.exponentialRampToValueAtTime(end, now + duration);
        gain.gain.setValueAtTime(volume, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
        tone.connect(gain).connect(audio.destination);
        tone.start(now);
        tone.stop(now + duration);
        lastPlayed.set(type, now);
      }
    },
  };
}
