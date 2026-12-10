/**
 * Two short original chiptune tracks, rendered in the browser (OfflineAudioContext) to a WAV blob,
 * so the player has something to play without shipping audio files.
 */

interface Song {
  bpm: number;
  /** One chord (three MIDI notes) per bar. */
  chords: number[][];
  /** One bass root (MIDI) per bar. */
  bass: number[];
  /** Eight 8th-notes per bar (MIDI or null = rest). */
  lead: (number | null)[][];
  leadWave: OscillatorType;
  loops: number;
}

const _ = null;
const SONGS: Record<string, Song> = {
  autopilot: {
    bpm: 140,
    chords: [
      [57, 60, 64],
      [53, 57, 60],
      [60, 64, 67],
      [55, 59, 62],
    ],
    bass: [45, 41, 48, 43],
    lead: [
      [76, _, 74, 72, _, 72, 74, 76],
      [77, _, 76, 74, _, 72, 74, _],
      [76, _, 79, _, 77, 76, 74, 72],
      [74, _, _, 71, _, 74, _, _],
      [72, 74, 76, _, 76, 77, 79, _],
      [81, _, 79, 77, _, 76, 77, _],
      [79, _, 76, _, 72, _, 76, 79],
      [79, _, 77, _, 74, _, 71, _],
    ],
    leadWave: 'square',
    loops: 2,
  },
  nightshift: {
    bpm: 104,
    chords: [
      [62, 65, 69],
      [58, 62, 65],
      [57, 60, 65],
      [60, 64, 67],
    ],
    bass: [38, 46, 41, 48],
    lead: [
      [74, _, _, 72, 74, _, 77, _],
      [74, _, 72, _, 70, _, _, _],
      [69, _, 72, _, 77, _, 76, 74],
      [72, _, _, _, 67, _, _, _],
      [77, _, 76, 74, _, 74, 76, 77],
      [79, _, 77, _, 74, _, _, _],
      [76, _, 77, _, 79, _, 81, _],
      [79, _, 76, _, 72, _, _, _],
    ],
    leadWave: 'triangle',
    loops: 2,
  },
};

export const BUILTIN = [
  { id: 'autopilot', title: 'SelfDrive - Otopilot (chiptune)' },
  { id: 'nightshift', title: 'SelfDrive - Gece vardiyası (chiptune)' },
];

const RATE = 22050;
const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);

function tone(ctx: OfflineAudioContext, type: OscillatorType, freq: number, t0: number, dur: number, vol: number) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(vol, t0 + 0.005);
  g.gain.setValueAtTime(vol, t0 + dur * 0.7);
  g.gain.linearRampToValueAtTime(0, t0 + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.01);
}

function noise(ctx: OfflineAudioContext, buf: AudioBuffer, t0: number, dur: number, vol: number, cut: number) {
  const s = ctx.createBufferSource();
  const f = ctx.createBiquadFilter();
  const g = ctx.createGain();
  s.buffer = buf;
  f.type = 'highpass';
  f.frequency.value = cut;
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  s.connect(f).connect(g).connect(ctx.destination);
  s.start(t0);
  s.stop(t0 + dur);
}

function kick(ctx: OfflineAudioContext, t0: number) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.frequency.setValueAtTime(140, t0);
  o.frequency.exponentialRampToValueAtTime(40, t0 + 0.12);
  g.gain.setValueAtTime(0.5, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.15);
  o.connect(g).connect(ctx.destination);
  o.start(t0);
  o.stop(t0 + 0.16);
}

async function render(song: Song): Promise<Blob> {
  const bar = (4 * 60) / song.bpm;
  const bars = song.lead.length * song.loops;
  const length = bars * bar + 0.5;
  const ctx = new OfflineAudioContext(1, Math.ceil(length * RATE), RATE);
  const nb = ctx.createBuffer(1, RATE, RATE);
  const d = nb.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

  for (let b = 0; b < bars; b++) {
    const t = b * bar;
    const ci = b % song.chords.length;
    const chord = song.chords[ci];
    const root = song.bass[ci];
    const e = bar / 8;
    const s16 = bar / 16;
    for (let i = 0; i < 8; i++) tone(ctx, 'triangle', hz(i % 2 ? root + 12 : root), t + i * e, e * 0.9, 0.22);
    for (let i = 0; i < 16; i++) tone(ctx, 'square', hz(chord[i % 3] + 12), t + i * s16, s16 * 0.8, 0.035);
    const line = song.lead[b % song.lead.length];
    line.forEach((m, i) => {
      if (m === null) return;
      let len = 1;
      while (i + len < 8 && line[i + len] === null && len < 2) len++;
      tone(ctx, song.leadWave, hz(m), t + i * e, e * len * 0.95, song.leadWave === 'square' ? 0.09 : 0.2);
    });
    for (let q = 0; q < 4; q++) {
      if (q % 2 === 0) kick(ctx, t + q * (bar / 4));
      else noise(ctx, nb, t + q * (bar / 4), 0.14, 0.28, 1200);
    }
    for (let i = 0; i < 8; i++) noise(ctx, nb, t + i * e, 0.035, 0.08, 7000);
  }
  const out = await ctx.startRendering();
  return wav(out.getChannelData(0), RATE);
}

function wav(data: Float32Array, rate: number): Blob {
  const buf = new ArrayBuffer(44 + data.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + data.length * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, data.length * 2, true);
  for (let i = 0; i < data.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, data[i] * 0.9)) * 0x7fff, true);
  return new Blob([buf], { type: 'audio/wav' });
}

const cache = new Map<string, Promise<string>>();
/** Object URL of a built-in track, rendered once. */
export function builtinUrl(id: string): Promise<string> {
  let p = cache.get(id);
  if (!p) {
    p = render(SONGS[id]).then((b) => URL.createObjectURL(b));
    cache.set(id, p);
  }
  return p;
}
