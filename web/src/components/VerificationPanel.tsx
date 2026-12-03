import { useEffect, useMemo, useState } from 'react';
import {
  CircleCheck,
  CircleX,
  ChevronRight,
  Eye,
  FileDiff,
  GitCommitHorizontal,
  Hand,
  Loader2,
  ShieldCheck,
  SquareTerminal,
  TriangleAlert,
  Info,
  Flag,
  FileQuestion,
} from 'lucide-react';
import type { CheckResult, Evidence, Observation, Project, Task, Verdict } from '../../../server/types.ts';
import { api } from '../api.ts';
import { timeOf } from './bits.tsx';
import { useAlert } from './ui.tsx';

const BY: Record<string, string> = { manager: 'Yönetici', auditor: 'Denetçi', user: 'Sen', system: 'SelfDrive' };

/** Per-task verification history: what the developer claimed, what really happened, who checked it and how. */
export function VerificationPanel({
  project,
  tasks,
  evidence,
  verifying,
}: {
  project: Project;
  tasks: Task[];
  evidence: Evidence[];
  verifying: { taskId: number; step: string }[];
}) {
  const alert = useAlert();
  const s = project.settings;
  const [checks, setChecks] = useState(s.doneChecks.join('\n'));
  const [open, setOpen] = useState<number | null>(null);
  useEffect(() => setChecks(s.doneChecks.join('\n')), [project.id, s.doneChecks.join('\n')]);

  const save = (patch: Partial<typeof s>) => api('PATCH', `/projects/${project.id}`, { settings: { ...s, ...patch } }).catch((e) => alert('Kaydedilemedi', e.message));

  // Group evidence by task, newest activity first; only tasks that went through verification.
  const groups = useMemo(() => {
    const by = new Map<number, Evidence[]>();
    for (const e of evidence) if (e.taskId != null && e.kind !== 'checkpoint') by.set(e.taskId, [...(by.get(e.taskId) ?? []), e]);
    for (const v of verifying) if (!by.has(v.taskId)) by.set(v.taskId, []);
    return [...by.entries()].sort((a, b) => (b[1].at(-1)?.ts ?? Date.now()) - (a[1].at(-1)?.ts ?? Date.now()));
  }, [evidence, verifying]);

  return (
    <div className="side-panel">
      <div className="sp-head">
        <ShieldCheck />
        <b>Doğrulama</b>
      </div>
      <div className="sp-settings">
        <label className="sp-switch">
          <input type="checkbox" checked={s.auditor} onChange={(e) => save({ auditor: e.target.checked })} />
          <span className="sp-switch-ui" />
          <span>
            <b>Denetçi ajanı</b>
            <small>Her "bitti" raporunu bağımsız bir ajan kontrol eder; o onaylamadan görev kapanmaz.</small>
          </span>
        </label>
        <label className="sp-field">
          <span>
            <b>Bitti tanımı</b> <small>— rapor gelince SelfDrive bu komutları kendisi çalıştırır (her satıra bir komut)</small>
          </span>
          <textarea rows={2} value={checks} placeholder={'ör. pnpm test\nmake ci'} onChange={(e) => setChecks(e.target.value)} />
          {checks !== s.doneChecks.join('\n') && (
            <button className="primary sp-save" onClick={() => save({ doneChecks: checks.split('\n').map((x) => x.trim()).filter(Boolean) })}>
              Kaydet
            </button>
          )}
        </label>
      </div>
      <div className="sp-list">
        {groups.length === 0 && (
          <div className="muted small sp-empty">
            Henüz doğrulanan görev yok. Yazılımcı bir görevi "bitti" diye raporladığında, SelfDrive'ın gözlemi ve doğrulama sonucu burada görünür.
          </div>
        )}
        {groups.map(([taskId, list]) => {
          const t = tasks.find((x) => x.id === taskId);
          const step = verifying.find((v) => v.taskId === taskId)?.step;
          const verdict = [...list].reverse().find((e) => e.kind === 'verdict');
          const lastObs = [...list].reverse().find((e) => e.kind === 'observation');
          const warns = lastObs ? (lastObs.data as Observation).flags.filter((f) => f.level === 'warn').length : 0;
          const vd = verdict && (!lastObs || verdict.id > lastObs.id) ? (verdict.data as Verdict).verdict : null;
          const state = step ? 'run' : vd === 'pass' ? 'pass' : vd === 'fail' ? 'fail' : vd === 'needs_evidence' ? 'evidence' : 'wait';
          return (
            <div key={taskId} className={`vg vg-${state}`}>
              <button className="vg-head" onClick={() => setOpen(open === taskId ? null : taskId)}>
                <ChevronRight className={`chev ${open === taskId ? 'open' : ''}`} />
                {state === 'run' ? <Loader2 className="spin" /> : state === 'pass' ? <CircleCheck /> : state === 'fail' ? <CircleX /> : state === 'evidence' ? <FileQuestion /> : <Eye />}
                <span className="vg-title">
                  #{taskId} {t?.title ?? ''}
                </span>
                {warns > 0 && (
                  <span className="vg-warn" title="SelfDrive gözlemindeki çelişki uyarıları">
                    <TriangleAlert /> {warns}
                  </span>
                )}
              </button>
              <div className="vg-sub">
                {step ? step : state === 'pass' ? 'kabul' : state === 'fail' ? 'düzeltme gerekiyor' : state === 'evidence' ? 'kanıt eksik' : 'doğrulama bekliyor'}
                {list.at(-1) && ` · ${timeOf(list.at(-1)!.ts)}`}
              </div>
              {open === taskId && (
                <div className="vg-body">
                  {list.map((e) => (
                    <EvidenceRow key={e.id} e={e} />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function EvidenceRow({ e }: { e: Evidence }) {
  if (e.kind === 'observation') {
    const o = e.data as Observation;
    return (
      <div className="ev-card">
        <div className="ev-card-head">
          <Eye /> SelfDrive gözlemi <span className="muted small">{timeOf(e.ts)}</span>
        </div>
        {o.flags.map((f, i) => (
          <div key={i} className={`ev-flag ${f.level}`}>
            {f.level === 'warn' ? <TriangleAlert /> : <Info />} {f.text}
          </div>
        ))}
        {o.git && (
          <div className="ev-line">
            <GitCommitHorizontal /> {o.commits.length ? `${o.commits.length} commit` : 'commit yok'}
            {o.commits.length > 0 && <span className="muted small"> — {o.commits.slice(0, 3).join(' · ')}</span>}
          </div>
        )}
        {o.git && (
          <details className="ev-more">
            <summary>
              <FileDiff /> {o.files.length} dosya değişti
            </summary>
            <ul>
              {o.files.map((f) => (
                <li key={f.path}>
                  <code>{f.status}</code> {f.path}
                </li>
              ))}
            </ul>
          </details>
        )}
        <details className="ev-more">
          <summary>
            <SquareTerminal /> {o.commands.length} komut çalıştı{o.commands.some((c) => c.ok === false) && <span className="bad-text"> · {o.commands.filter((c) => c.ok === false).length} hatalı</span>}
          </summary>
          <ul>
            {o.commands.map((c, i) => (
              <li key={i} className={c.ok === false ? 'bad-text' : ''} title={c.output}>
                {c.ok === false ? '✗' : c.ok ? '✓' : '·'} <code>{c.cmd}</code>
              </li>
            ))}
          </ul>
        </details>
        <details className="ev-more">
          <summary>
            <Flag /> Yazılımcının iddiası
          </summary>
          <pre>{o.claim}</pre>
        </details>
      </div>
    );
  }
  if (e.kind === 'checks') {
    const rs = e.data as CheckResult[];
    return (
      <div className="ev-card">
        <div className="ev-card-head">
          <SquareTerminal /> Bitti kontrolleri {rs.filter((r) => r.ok).length}/{rs.length} <span className="muted small">{timeOf(e.ts)}</span>
        </div>
        {rs.map((r, i) => (
          <details key={i} className={`ev-more ${r.ok ? '' : 'bad'}`}>
            <summary>
              {r.ok ? <CircleCheck className="ok-text" /> : <CircleX className="bad-text" />} <code>{r.cmd}</code>{' '}
              <span className="muted small">
                exit {r.code ?? '?'} · {Math.round(r.ms / 1000)}s
              </span>
            </summary>
            <pre>{r.output || '(çıktı yok)'}</pre>
          </details>
        ))}
      </div>
    );
  }
  if (e.kind === 'verdict') {
    const v = e.data as Verdict;
    return (
      <div className={`ev-card verdict ${v.verdict}`}>
        <div className="ev-card-head">
          {v.verdict === 'pass' ? <CircleCheck /> : v.verdict === 'needs_evidence' ? <FileQuestion /> : <CircleX />} {BY[e.by] ?? e.by}:{' '}
          {v.verdict === 'pass' ? 'KABUL' : v.verdict === 'needs_evidence' ? 'KANIT EKSİK' : 'DÜZELTME GEREKİYOR'}{' '}
          <span className="muted small">{timeOf(e.ts)}</span>
        </div>
        <div className="ev-text">{v.summary}</div>
        {v.criteria.length > 0 && (
          <ul className="ev-criteria">
            {v.criteria.map((c, i) => (
              <li key={i} className={c.ok ? 'ok' : 'bad'}>
                {c.ok ? <CircleCheck /> : <CircleX />} <span>{c.item}</span>
                {c.note && <small className="muted"> — {c.note}</small>}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  if (e.kind === 'override')
    return (
      <div className="ev-card override">
        <div className="ev-card-head">
          <Hand /> Sen elle "bitti"ye taşıdın <span className="muted small">{timeOf(e.ts)}</span>
        </div>
        <div className="ev-text muted">Doğrulanmadan kapatıldı: {(e.data as any).reason}</div>
      </div>
    );
  return null;
}
