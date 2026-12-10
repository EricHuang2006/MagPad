// Each cue is [wave, start Hz, end Hz, seconds, volume, noise volume].
const cues = {
  bolt: ['triangle', 720, 310, 0.11, 0.05, 0],
  surge: ['sawtooth', 520, 150, 0.22, 0.06, 0.03],
  burst: ['sine', 210, 90, 0.12, 0.05, 0.03],
  fireball: ['sawtooth', 160, 46, 0.42, 0.09, 0.12],
  meteor: ['sawtooth', 120, 40, 0.5, 0.08, 0.13],
  chain: ['square', 1500, 240, 0.16, 0.05, 0.05],
  frost: ['sine', 1250, 2300, 0.38, 0.06, 0.03],
  lance: ['sawtooth', 300, 980, 0.36, 0.07, 0.02],
  shockwave: ['sine', 110, 34, 0.7, 0.16, 0.08],
  kill: ['triangle', 420, 170, 0.09, 0.04, 0],
  gate: ['square', 105, 55, 0.2, 0.09, 0.07],
  level: ['sine', 520, 1040, 0.4, 0.1, 0],
  chosen: ['triangle', 660, 1320, 0.22, 0.08, 0],
  wave: ['sine', 300, 450, 0.3, 0.05, 0],
  boss: ['sawtooth', 96, 58, 0.8, 0.1, 0.04],
  fallen: ['triangle', 240, 50, 0.9, 0.11, 0.06],
  roar: ['sawtooth', 150, 48, 1.3, 0.14, 0.12],
  inhale: ['sine', 90, 420, 2.2, 0.05, 0.05],
  breath: ['sawtooth', 70, 50, 1.5, 0.05, 0.2],
  stagger: ['square', 880, 110, 0.5, 0.1, 0.1],
  wingbreak: ['square', 620, 70, 0.7, 0.1, 0.12],
  spit: ['sawtooth', 260, 90, 0.3, 0.06, 0.08],
  firebolt: ['sawtooth', 150, 46, 0.4, 0.08, 0.12],
  thunder: ['sine', 60, 32, 2.2, 0.1, 0.22],
  // The parts of a boon's fanfare: a gathering swell, the strike, a shimmer over it, and bell notes.
  swell: ['sine', 98, 392, 0.7, 0.07, 0.05],
  boom: ['sine', 96, 28, 1.3, 0.2, 0.14],
  shimmer: ['sine', 1760, 3520, 1.1, 0.025, 0.02],
  bell1: ['triangle', 523, 521, 0.7, 0.07, 0],
  bell2: ['triangle', 659, 657, 0.7, 0.07, 0],
  bell3: ['triangle', 784, 782, 0.7, 0.07, 0],
  bell4: ['triangle', 1047, 1044, 0.9, 0.07, 0],
  bell5: ['triangle', 1319, 1315, 1.1, 0.06, 0],
};

// What is heard when a boon is taken, by how great it is: [seconds from now, cue].
const FANFARES = [
  [[0, 'chosen']],
  [[0, 'chosen'], [0.12, 'bell2'], [0.24, 'bell3']],
  [[0, 'swell'], [0.5, 'boom'], [0.5, 'bell1'], [0.62, 'bell2'], [0.74, 'bell3'], [0.86, 'bell4']],
  [[0, 'swell'], [0.8, 'boom'], [0.8, 'shimmer'], [0.8, 'bell1'], [0.9, 'bell2'], [1, 'bell3'], [1.1, 'bell4'], [1.25, 'bell5'], [0.95, 'thunder']],
  [[0, 'swell'], [0.8, 'boom'], [0.8, 'shimmer'], [0.8, 'bell1'], [0.9, 'bell2'], [1, 'bell3'], [1.1, 'bell4'], [1.25, 'bell5'], [0.95, 'thunder'],
    [1.55, 'boom'], [1.55, 'bell4'], [1.67, 'bell5'], [1.6, 'shimmer']],
];

function cueFor(event) {
  if (event.type === 'cast') return event.tag === 'bolt' ? (event.surge ? 'surge' : 'bolt') : null;
  if (event.type === 'burst') return event.tag === 'bolt' ? 'burst' : event.tag === 'cinder' ? 'firebolt' : event.tag;
  if (event.type === 'hit') return null;
  if (event.type === 'boss') return 'roar';
  return event.type;
}

export function createSound() {
  let audio, noise;
  let enabled = true;
  const lastPlayed = new Map();
  return {
    async unlock() {
      if (!enabled || !window.AudioContext) return;
      if (!audio) {
        audio = new AudioContext();
        noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
        const samples = noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (audio.state !== 'running') await audio.resume();
    },
    toggle() {
      enabled = !enabled;
      return enabled;
    },
    play(events) {
      if (!enabled || audio?.state !== 'running') return;
      const clock = audio.currentTime;
      const queue = [];
      for (const event of events) {
        if (event.type === 'chosen') {
          queue.push(...FANFARES[event.grade ?? 0]);
          continue;
        }
        const name = cueFor(event);
        if (!cues[name] || clock - (lastPlayed.get(name) ?? -Infinity) < 0.06) continue;
        lastPlayed.set(name, clock);
        queue.push([0, name]);
      }
      for (const [delay, name] of queue) {
        const now = clock + delay;
        const [shape, start, end, duration, volume, hiss] = cues[name];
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
        if (!hiss) continue;
        const source = audio.createBufferSource();
        const filter = audio.createBiquadFilter();
        const level = audio.createGain();
        source.buffer = noise;
        source.loop = true;
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(Math.max(400, start * 6), now);
        filter.frequency.exponentialRampToValueAtTime(180, now + duration);
        level.gain.setValueAtTime(hiss, now);
        level.gain.exponentialRampToValueAtTime(0.001, now + duration);
        source.connect(filter).connect(level).connect(audio.destination);
        source.start(now, Math.random() * 0.5, duration);
      }
    },
  };
}
