import { useEffect, useRef, useState } from 'react';
import { t } from '../i18n.tsx';
import { BUILTIN, builtinUrl } from './chiptune.ts';

interface Track {
  key: string;
  title: string;
  /** Object URL of a dropped file; built-in tracks are rendered on first play. */
  url: string | null;
  builtin?: string;
  dur?: number;
}

const fmt = (s: number) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '-:--');
const AUDIO = /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|webm)$/i;

/**
 * SelfAmp: a small music player in the spirit of the late-90s desktop players (own design).
 * Plays the user's own files (kept in the browser only) and two built-in chiptunes.
 */
export function Player() {
  const audio = useRef<HTMLAudioElement | null>(null);
  const graph = useRef<{ ctx: AudioContext; an: AnalyserNode } | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [list, setList] = useState<Track[]>(() => BUILTIN.map((b) => ({ key: b.id, title: b.title, url: null, builtin: b.id })));
  const [idx, setIdx] = useState(0);
  const [sel, setSel] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [dur, setDur] = useState(NaN);
  const [vol, setVol] = useState(0.7);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState(true);
  const [loading, setLoading] = useState(false);
  const [drop, setDrop] = useState(false);
  const [remain, setRemain] = useState(false);
  const listRef = useRef(list);
  listRef.current = list;
  const state = useRef({ idx, shuffle, repeat });
  state.current = { idx, shuffle, repeat };

  // One audio element for the window's life; stop and free everything when it closes.
  useEffect(() => {
    const a = new Audio();
    a.preload = 'auto';
    audio.current = a;
    a.ontimeupdate = () => setTime(a.currentTime);
    a.ondurationchange = () => {
      setDur(a.duration);
      const i = state.current.idx;
      setList((l) => l.map((x, j) => (j === i ? { ...x, dur: a.duration } : x)));
    };
    a.onplay = () => setPlaying(true);
    a.onpause = () => setPlaying(false);
    a.onended = () => next(true);
    return () => {
      a.pause();
      a.src = '';
      void graph.current?.ctx.close();
      for (const x of listRef.current) if (x.url && !x.builtin) URL.revokeObjectURL(x.url);
    };
  }, []);

  useEffect(() => {
    if (audio.current) audio.current.volume = vol;
  }, [vol]);

  // Spectrum: 20 bars with falling peaks, drawn only while something plays.
  useEffect(() => {
    if (!playing) return;
    const c = canvas.current?.getContext('2d');
    const an = graph.current?.an;
    if (!c || !an) return;
    const data = new Uint8Array(an.frequencyBinCount);
    const peaks = new Array(20).fill(0);
    let raf = 0;
    const draw = () => {
      an.getByteFrequencyData(data);
      const W = c.canvas.width;
      const H = c.canvas.height;
      c.fillStyle = '#000';
      c.fillRect(0, 0, W, H);
      const bw = W / 20;
      for (let i = 0; i < 20; i++) {
        // log-ish spread across the useful range
        const from = Math.floor((i / 20) ** 1.8 * data.length * 0.7);
        const to = Math.max(from + 1, Math.floor(((i + 1) / 20) ** 1.8 * data.length * 0.7));
        let v = 0;
        for (let k = from; k < to; k++) v = Math.max(v, data[k]);
        const h = Math.round((v / 255) * (H - 2));
        for (let y = 0; y < h; y += 2) {
          const r = y / H;
          c.fillStyle = r > 0.75 ? '#ff3b1f' : r > 0.5 ? '#ffd21f' : '#2bdc3c';
          c.fillRect(i * bw + 1, H - y - 2, bw - 2, 1);
        }
        peaks[i] = Math.max(peaks[i] - 0.6, h);
        c.fillStyle = '#c8c8c8';
        c.fillRect(i * bw + 1, H - Math.round(peaks[i]) - 2, bw - 2, 1);
      }
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const wire = () => {
    if (graph.current || !audio.current) return;
    const ctx = new AudioContext();
    const src = ctx.createMediaElementSource(audio.current);
    const an = ctx.createAnalyser();
    an.fftSize = 512;
    an.smoothingTimeConstant = 0.6;
    src.connect(an).connect(ctx.destination);
    graph.current = { ctx, an };
  };

  // Reads the live index (the audio element's "ended" handler holds the first render's closure).
  const play = async (i = state.current.idx) => {
    const a = audio.current;
    const tr = listRef.current[i];
    if (!a || !tr) return;
    wire();
    void graph.current?.ctx.resume();
    if (i !== state.current.idx || !a.src) {
      setLoading(true);
      try {
        const url = tr.url ?? (tr.builtin ? await builtinUrl(tr.builtin) : null);
        if (!url) return;
        if (tr.builtin && !tr.url) setList((l) => l.map((x) => (x.key === tr.key ? { ...x, url } : x)));
        a.src = url;
        state.current.idx = i;
        setIdx(i);
        setSel(i);
        setTime(0);
      } finally {
        setLoading(false);
      }
    }
    await a.play().catch(() => {});
  };
  const pause = () => audio.current?.pause();
  const stop = () => {
    const a = audio.current;
    if (!a) return;
    a.pause();
    a.currentTime = 0;
    setTime(0);
  };
  function next(auto = false) {
    const n = listRef.current.length;
    if (!n) return;
    const { idx: i, shuffle: sh, repeat: rp } = state.current;
    let j = sh ? Math.floor(Math.random() * n) : i + 1;
    if (j >= n) {
      if (auto && !rp) return stop();
      j = 0;
    }
    void play(j);
  }
  const prev = () => {
    const a = audio.current;
    if (a && a.currentTime > 3) return void (a.currentTime = 0);
    void play(Math.max(0, idx - 1));
  };

  const add = (files: FileList | File[] | null) => {
    const ok = [...(files ?? [])].filter((f) => f.type.startsWith('audio/') || AUDIO.test(f.name));
    if (!ok.length) return;
    setList((l) => [...l, ...ok.map((f) => ({ key: `${f.name}-${f.size}-${Math.random()}`, title: f.name.replace(/\.[^.]+$/, ''), url: URL.createObjectURL(f) }))]);
  };
  const remove = () => {
    const tr = list[sel];
    if (!tr) return;
    if (sel === idx) stop();
    if (tr.url && !tr.builtin) URL.revokeObjectURL(tr.url);
    setList((l) => l.filter((_, i) => i !== sel));
    if (sel < idx) setIdx((i) => i - 1);
    setSel((s) => Math.max(0, Math.min(s, list.length - 2)));
  };

  const cur = list[idx];
  const title = cur ? `${idx + 1}. ${cur.title} (${fmt(cur.dur ?? NaN)})` : t('Çalma listesi boş');
  const shown = remain && Number.isFinite(dur) ? `-${fmt(dur - time)}` : fmt(time);

  return (
    <div
      className={`r98-amp ${drop ? 'dropping' : ''}`}
      onDragOver={(e) => (e.preventDefault(), setDrop(true))}
      onDragLeave={() => setDrop(false)}
      onDrop={(e) => (e.preventDefault(), setDrop(false), add(e.dataTransfer.files))}
    >
      <div className="r98-amp-main">
        <div className="r98-amp-lcd">
          <button className="r98-amp-time" onClick={() => setRemain((r) => !r)} title={t('Geçen / kalan süre')}>
            {playing ? '▶' : time > 0 ? '❚❚' : '■'} {shown}
          </button>
          <canvas ref={canvas} width={120} height={34} className="r98-amp-vis" />
        </div>
        <div className="r98-amp-info">
          <div className="r98-amp-marquee" title={title}>
            <span style={{ animationDuration: `${Math.max(6, title.length / 4)}s` }}>
              {loading ? t('Hazırlanıyor…') : title} *** {loading ? '' : title} ***
            </span>
          </div>
          <div className="r98-amp-meta">
            <span>{cur?.builtin ? '22 kHz' : '44 kHz'}</span>
            <span>{cur?.builtin ? 'mono' : 'stereo'}</span>
            <span className={playing ? 'on' : ''}>{playing ? t('çalıyor') : t('durdu')}</span>
          </div>
        </div>
      </div>
      <input
        className="r98-amp-seek"
        type="range"
        min={0}
        max={Number.isFinite(dur) ? dur : 0}
        step={0.1}
        value={Math.min(time, Number.isFinite(dur) ? dur : 0)}
        onChange={(e) => audio.current && (audio.current.currentTime = Number(e.target.value))}
        aria-label={t('Konum')}
      />
      <div className="r98-amp-controls">
        <button className="r98-amp-btn" onClick={prev} aria-label={t('Önceki')}>
          <i className="g-prev" />
        </button>
        <button className="r98-amp-btn" onClick={() => void play()} aria-label={t('Oynat')}>
          <i className="g-play" />
        </button>
        <button className="r98-amp-btn" onClick={pause} aria-label={t('Duraklat')}>
          <i className="g-pause" />
        </button>
        <button className="r98-amp-btn" onClick={stop} aria-label={t('Durdur')}>
          <i className="g-stop" />
        </button>
        <button className="r98-amp-btn" onClick={() => next()} aria-label={t('Sonraki')}>
          <i className="g-next" />
        </button>
        <button className="r98-amp-btn" onClick={() => fileRef.current?.click()} aria-label={t('Dosya aç')}>
          <i className="g-eject" />
        </button>
        <input
          className="r98-amp-vol"
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={vol}
          onChange={(e) => setVol(Number(e.target.value))}
          aria-label={t('Ses')}
          title={`${t('Ses')}: %${Math.round(vol * 100)}`}
        />
        <button className={`r98-amp-toggle ${shuffle ? 'on' : ''}`} onClick={() => setShuffle((v) => !v)}>
          {t('Karıştır')}
        </button>
        <button className={`r98-amp-toggle ${repeat ? 'on' : ''}`} onClick={() => setRepeat((v) => !v)}>
          {t('Tekrarla')}
        </button>
      </div>
      <div className="r98-amp-list" role="listbox" aria-label={t('Çalma listesi')}>
        {list.map((x, i) => (
          <div
            key={x.key}
            role="option"
            aria-selected={i === sel}
            className={`r98-amp-row ${i === sel ? 'sel' : ''} ${i === idx ? 'cur' : ''}`}
            onClick={() => setSel(i)}
            onDoubleClick={() => void play(i)}
          >
            <span className="r98-amp-n">{i + 1}.</span>
            <span className="r98-amp-t">{x.title}</span>
            <span>{fmt(x.dur ?? NaN)}</span>
          </div>
        ))}
        {!list.length && <div className="r98-amp-empty">{t('Müzik dosyalarını buraya sürükle ya da "+ Ekle" ile seç.')}</div>}
      </div>
      <div className="r98-amp-bar">
        <button className="r98-amp-small" onClick={() => fileRef.current?.click()}>
          + {t('Ekle')}
        </button>
        <button className="r98-amp-small" disabled={!list.length} onClick={remove}>
          - {t('Kaldır')}
        </button>
        <span className="r98-amp-hint">{t('Dosyalar yalnızca bu tarayıcıda çalınır, hiçbir yere yüklenmez.')}</span>
        <span className="r98-amp-total">{t('{n} parça', { n: list.length })}</span>
      </div>
      <input ref={fileRef} type="file" accept="audio/*" multiple hidden onChange={(e) => (add(e.target.files), (e.target.value = ''))} />
    </div>
  );
}
