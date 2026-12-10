let ctx: AudioContext | null = null;

/** A short cartoon "wonk": a falling, slightly wobbly buzz. Synthesised, no audio file. */
export function wonk() {
  try {
    ctx ??= new AudioContext();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const wobble = ctx.createOscillator();
    const wobbleGain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(150, now + 0.28);
    osc.frequency.exponentialRampToValueAtTime(210, now + 0.36);

    wobble.frequency.value = 28;
    wobbleGain.gain.value = 18;
    wobble.connect(wobbleGain).connect(osc.frequency);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2400, now);
    filter.frequency.exponentialRampToValueAtTime(600, now + 0.36);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.25, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);

    osc.connect(filter).connect(gain).connect(ctx.destination);
    osc.start(now);
    wobble.start(now);
    osc.stop(now + 0.42);
    wobble.stop(now + 0.42);
  } catch {
    // no audio: stay silent
  }
}

/** The classic start-up chime, short: three soft notes. */
export function chime() {
  try {
    ctx ??= new AudioContext();
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      const o = ctx!.createOscillator();
      const g = ctx!.createGain();
      o.type = 'triangle';
      o.frequency.value = f;
      const t0 = now + i * 0.12;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.12, t0 + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.9);
      o.connect(g).connect(ctx!.destination);
      o.start(t0);
      o.stop(t0 + 0.95);
    });
  } catch {
    // no audio: stay silent
  }
}
