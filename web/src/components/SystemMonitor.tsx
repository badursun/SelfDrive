import { useEffect, useRef, useState } from 'react';
import type { MetricSample, MetricsView } from '../../../server/sysmetrics.ts';
import { api } from '../api.ts';
import { SectionHead } from './SideSection.tsx';
import { fmtTime, t } from '../i18n.tsx';

const PRESSURE: Record<number, { label: string; cls: string; hint: string }> = {
  1: { label: t('normal'), cls: 'ok', hint: t('Bellek baskısı normal') },
  2: { label: t('uyarı'), cls: 'warn', hint: t('Bellek baskısı UYARI: sistem sıkıştırma/swap kullanıyor, ağır işler yavaşlar') },
  4: { label: t('kritik'), cls: 'bad', hint: t('Bellek baskısı KRİTİK: uygulamalar kapatılabilir') },
};

type Series = 'cpu' | 'mem' | 'agents';
const SERIES: { id: Series; label: string; color: string; value: (s: MetricSample, cores: number) => number }[] = [
  { id: 'cpu', label: 'CPU', color: '#4fc1ff', value: (s) => s.cpu },
  { id: 'mem', label: 'RAM', color: '#c586c0', value: (s) => (s.memUsedMb / s.memTotalMb) * 100 },
  { id: 'agents', label: t('Ajanlar'), color: '#89d185', value: (s, cores) => Math.min(100, s.agentsCpu / cores) },
];

const gb = (mb: number) => (mb / 1024).toFixed(1);
const mbOrGb = (mb: number) => (mb >= 1024 ? `${gb(mb)} GB` : `${Math.round(mb)} MB`);
const clock = (ts: number) => fmtTime(ts, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const pc = (v: number) => t('%{pct}', { pct: Math.round(v) });

/** Machine load under the project list: live gauges and the last 30 minutes as a chart. */
export function SystemMonitor({ collapsed = false, onToggle = () => {} }: { collapsed?: boolean; onToggle?: () => void }) {
  const [data, setData] = useState<MetricsView | null>(null);
  const [hidden, setHidden] = useState<Series[]>([]);
  const [failed, setFailed] = useState(false);
  const last = useRef(0);

  useEffect(() => {
    let stop = false;
    const poll = async () => {
      try {
        const r = await api<MetricsView>('GET', `/metrics?since=${last.current}`);
        if (stop) return;
        setFailed(false);
        setData((d) => {
          const all = [...(d?.samples ?? []), ...r.samples].filter((s) => s.t > Date.now() - 30 * 60_000);
          return { ...r, samples: all };
        });
        if (r.samples.length) last.current = r.samples[r.samples.length - 1].t;
      } catch {
        // offline, or a server older than this page: keep the last picture
        setFailed(true);
      }
    };
    void poll();
    const id = setInterval(poll, 5000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, []);

  const s = data?.samples.at(-1);
  if (!data || !s) {
    return (
      <div className="sysmon">
        <SectionHead title={t('SİSTEM')} collapsed={collapsed} onToggle={onToggle} />
        <div className="muted small sysmon-empty">{failed ? t('Ölçüm yok — SelfDrive sunucusu yeniden başlatılınca görünür.') : t('Ölçülüyor…')}</div>
      </div>
    );
  }
  const memPct = (s.memUsedMb / s.memTotalMb) * 100;
  const p = PRESSURE[s.pressure];
  const peak = (f: (x: MetricSample) => number) => Math.max(...data.samples.map(f));

  return (
    <div className="sysmon">
      <SectionHead title={t('SİSTEM')} collapsed={collapsed} onToggle={onToggle}>
        {collapsed && <span className="muted small">
            CPU {pc(s.cpu)} · RAM {gb(s.memUsedMb)} GB
          </span>}
        {p && (
          <span className={`sysmon-pressure ${p.cls}`} title={p.hint}>
            {t('bellek {level}', { level: p.label })}
          </span>
        )}
      </SectionHead>
      <div className="sysmon-body">
        <Gauge label="CPU" pct={s.cpu} text={pc(s.cpu)}
          sub={t('yük {load} · {cores} çekirdek · 30dk tepe {peak}', { load: s.load1, cores: data.cores, peak: pc(peak((x) => x.cpu)) })}
          color="#4fc1ff" />
        <Gauge
          label="RAM"
          pct={memPct}
          text={`${gb(s.memUsedMb)} / ${gb(s.memTotalMb)} GB`}
          sub={t('swap {swap} GB · 30dk tepe {peak} GB', { swap: gb(s.swapUsedMb), peak: gb(peak((x) => x.memUsedMb)) })}
          color="#c586c0"
          warn={s.pressure >= 2}
        />
        <Gauge
          label={t('Ajanlar')}
          pct={Math.min(100, s.agentsCpu / data.cores)}
          text={`${pc(s.agentsCpu)} · ${gb(s.agentsMemMb)} GB`}
          sub={t('{n} süreç (ajanlar ve başlattıkları) · %100 = 1 çekirdek', { n: s.agentsProcs })}
          color="#89d185"
        />
        {/* What the agents left behind, every project at once: processes that outlived their script, temp files. */}
        {(data.leftovers ?? []).length > 0 && (
          <div className="sysmon-left" title={t('Ayrıntı ve durdurma: projenin SÜREÇLER sekmesi')}>
            <div className="muted small">{t('Ajanların geride bıraktıkları')}</div>
            {(data.leftovers ?? []).map((x) => (
              <div key={x.projectId} className="sysmon-left-row">
                <span className="name">{x.name}</span>
                {x.procs > 0 && <span>{t('{n} süreç · {size}', { n: x.procs, size: mbOrGb(x.memMb) })}</span>}
                {x.tmpMb >= 512 && <span className="muted">{t('geçici {size}', { size: mbOrGb(x.tmpMb) })}</span>}
              </div>
            ))}
          </div>
        )}
        {data.disk && (
          <Gauge
            label="Disk"
            pct={((data.disk.totalGb - data.disk.freeGb) / data.disk.totalGb) * 100}
            text={t('{gb} GB boş', { gb: data.disk.freeGb })}
            sub={t('toplam {gb} GB', { gb: data.disk.totalGb })}
            color="#d7ba7d"
            warn={data.disk.freeGb < 15}
          />
        )}
        <Chart samples={data.samples} cores={data.cores} hidden={hidden} />
        <div className="sysmon-legend">
          {SERIES.map((x) => (
            <button
              key={x.id}
              className={hidden.includes(x.id) ? 'off' : ''}
              onClick={() => setHidden(hidden.includes(x.id) ? hidden.filter((h) => h !== x.id) : [...hidden, x.id])}
              title={t('Göster / gizle')}
            >
              <i style={{ background: x.color }} /> {x.label}
            </button>
          ))}
          <span className="spacer" />
          <span className="muted">{t('son 30 dk')}</span>
        </div>
        <div className="sysmon-top">
          <div className="muted small">{t('En çok CPU kullananlar')}</div>
          {data.top.map((tp) => (
            <div key={tp.pid} className="sysmon-proc" title={`pid ${tp.pid}`}>
              <span className="name">{tp.name}</span>
              <span>{pc(tp.cpu)}</span>
              <span className="muted">{tp.memMb >= 1024 ? `${gb(tp.memMb)} GB` : `${tp.memMb} MB`}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Gauge({ label, pct, text, sub, color, warn }: { label: string; pct: number; text: string; sub: string; color: string; warn?: boolean }) {
  return (
    <div className="gauge" title={sub}>
      <div className="gauge-row">
        <span className="gauge-label">{label}</span>
        <span className={`gauge-text ${warn ? 'warn-text' : ''}`}>{text}</span>
      </div>
      <div className="gauge-bar">
        <div style={{ width: `${Math.max(0, Math.min(100, pct))}%`, background: warn ? 'var(--warn, #cca700)' : color }} />
      </div>
    </div>
  );
}

/** 0–100 % lines over the last 30 minutes; hover shows the values at that moment. */
function Chart({ samples, cores, hidden }: { samples: MetricSample[]; cores: number; hidden: Series[] }) {
  const W = 300;
  const H = 90;
  const [hover, setHover] = useState<number | null>(null);
  const end = Date.now();
  const start = end - 30 * 60_000;
  const x = (t: number) => ((t - start) / (end - start)) * W;
  const y = (v: number) => H - (Math.max(0, Math.min(100, v)) / 100) * H;
  const h = hover !== null ? samples[hover] : null;

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const at = start + ((e.clientX - r.left) / r.width) * (end - start);
    let best = 0;
    for (let i = 1; i < samples.length; i++) if (Math.abs(samples[i].t - at) < Math.abs(samples[best].t - at)) best = i;
    setHover(samples.length ? best : null);
  };

  return (
    <div className="sysmon-chart">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {[25, 50, 75].map((g) => (
          <line key={g} x1={0} x2={W} y1={y(g)} y2={y(g)} className="grid" />
        ))}
        {SERIES.filter((sr) => !hidden.includes(sr.id)).map((sr) => (
          <polyline
            key={sr.id}
            fill="none"
            stroke={sr.color}
            strokeWidth={1.4}
            vectorEffect="non-scaling-stroke"
            points={samples.map((s) => `${x(s.t).toFixed(1)},${y(sr.value(s, cores)).toFixed(1)}`).join(' ')}
          />
        ))}
        {h && <line x1={x(h.t)} x2={x(h.t)} y1={0} y2={H} className="cursor" />}
      </svg>
      <div className="sysmon-axis muted">
        <span>{t('-30dk')}</span>
        <span>{t('-15dk')}</span>
        <span>{t('şimdi')}</span>
      </div>
      {h && (
        <div className="sysmon-tip">
          <b>{clock(h.t)}</b> CPU {pc(h.cpu)} · RAM {gb(h.memUsedMb)} GB{h.pressure >= 2 ? ` (${PRESSURE[h.pressure]?.label})` : ''} ·{' '}
          {t('ajanlar {pct}', { pct: pc(h.agentsCpu) })}
        </div>
      )}
    </div>
  );
}
