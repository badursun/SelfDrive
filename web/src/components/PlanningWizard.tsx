import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, CircleAlert, FileText, Loader2, Sparkles, Wand2, XCircle } from 'lucide-react';
import type { PlanningState, Project } from '../../../server/types.ts';
import { phaseOf } from '../../../server/phases.ts';
import { api } from '../api.ts';
import { useStore } from '../store.ts';
import { Markdown, Modal, ModalFooter } from './bits.tsx';
import { useAlert, useConfirm } from './ui.tsx';
import { t, tx } from '../i18n.tsx';

type Brief = PlanningState['brief'];
const EMPTY: Brief = { goal: '', users: '', features: '', constraints: '', existingCode: false };
const STEPS = [t('Ne yapacaksın?'), t('Teknoloji'), t('Planlama'), t('İnceleme')];

/**
 * Projelendirme: the wizard that walks a new project from a brief to an accepted plan.
 * Steps 1-2 are filled here; from the stack proposal on, the stage lives on the server (project.planning),
 * so a reload or another device lands on the same step.
 */
export function PlanningWizard({ project, onClose }: { project: Project; onClose: () => void }) {
  const alert = useAlert();
  const confirm = useConfirm();
  const st = useStore((s) => s.byId[project.id]);
  const p = project.planning;
  const [brief, setBrief] = useState<Brief>(() => p?.brief ?? { ...EMPTY, existingCode: false });
  const [local, setLocal] = useState<'brief' | 'stack'>(p ? 'stack' : 'brief');
  const [stackMode, setStackMode] = useState<'ai' | 'own'>(p?.stackOptions.length ? 'ai' : 'ai');
  const [pick, setPick] = useState<number | null>(null);
  const [own, setOwn] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');

  const stage = p?.stage;
  const step = stage === 'planning' ? 2 : stage === 'review' || stage === 'accepted' ? 3 : local === 'brief' && !stage ? 0 : 1;

  const call = async (path: string, body?: unknown) => {
    setBusy(true);
    try {
      await api('POST', `/projects/${project.id}/planning/${path}`, body ?? {});
    } catch (e: any) {
      alert(t('Olmadı'), e.message);
    } finally {
      setBusy(false);
    }
  };
  const stackText = () => {
    if (stackMode === 'own') return own.trim() || null;
    const o = pick != null ? p?.stackOptions[pick] : null;
    return o ? `${o.name}: ${o.components.join(', ')}` : null;
  };

  const cancel = async () => {
    if (stage && stage !== 'accepted') {
      const ok = await confirm({
        title: t('Projelendirme kapatılsın mı?'),
        description: t('Yönetici durdurulur; şimdiye kadar yazılan belgeler ve görevler kalır. İstediğin zaman araç çubuğundaki Projelendir ile yeniden başlatabilirsin.'),
        confirmLabel: t('Kapat'),
        destructive: true,
      });
      if (!ok) return;
      await call('cancel');
    }
    onClose();
  };

  return (
    <Modal title={t('Projelendirme')} subtitle={project.name} icon={<Wand2 />} size="lg" onClose={onClose}>
      <div className="pw">
        <ol className="pw-steps">
          {STEPS.map((s, i) => (
            <li key={s} className={i < step ? 'done' : i === step ? 'on' : ''}>
              <span className="pw-num">{i < step ? '✓' : i + 1}</span>
              {s}
            </li>
          ))}
        </ol>

        {step === 0 && (
          <div className="pw-body form">
            <label>
              {t('Proje ne yapacak?')} <span className="muted small">{t('— birkaç cümle; amaç ve ana akış')}</span>
              <textarea rows={4} autoFocus value={brief.goal} onChange={(e) => setBrief({ ...brief, goal: e.target.value })} placeholder={t('ör. Ekibimizin izin taleplerini toplayan, yöneticinin onayladığı küçük bir web uygulaması.')} />
            </label>
            <label>
              {t('Kimler kullanacak?')}
              <input value={brief.users} onChange={(e) => setBrief({ ...brief, users: e.target.value })} placeholder={t('ör. 30 kişilik ekip, 3 yönetici; masaüstünden')} />
            </label>
            <label>
              {t('Olmazsa olmaz özellikler')} <span className="muted small">{t('— her satıra bir tane')}</span>
              <textarea rows={4} value={brief.features} onChange={(e) => setBrief({ ...brief, features: e.target.value })} placeholder={t('izin talebi oluşturma\nyönetici onayı / reddi\ne-posta bildirimi')} />
            </label>
            <label>
              {t('Kısıtlar ve tercihler')}
              <input value={brief.constraints} onChange={(e) => setBrief({ ...brief, constraints: e.target.value })} placeholder={t('ör. Docker ile tek sunucuya kurulacak, PostgreSQL tercih, giriş Google ile')} />
            </label>
            <label className="check">
              <input type="checkbox" checked={brief.existingCode} onChange={(e) => setBrief({ ...brief, existingCode: e.target.checked })} /> {t('Bu klasörde mevcut kod var (yönetici önce onu okusun)')}
            </label>
            <ModalFooter>
              <button onClick={cancel}>{t('Vazgeç')}</button>
              <button className="primary" disabled={!brief.goal.trim()} onClick={() => setLocal('stack')}>
                {t('Devam')}
              </button>
            </ModalFooter>
          </div>
        )}

        {step === 1 && (
          <div className="pw-body">
            <div className="seg pw-seg">
              <button className={stackMode === 'ai' ? 'active' : ''} onClick={() => setStackMode('ai')}>
                <Sparkles /> {t('Yapay zekâ önersin')}
              </button>
              <button className={stackMode === 'own' ? 'active' : ''} onClick={() => setStackMode('own')}>
                {t('Kendim belirleyeceğim')}
              </button>
            </div>
            {stackMode === 'own' && (
              <div className="form">
                <label>
                  {t('Teknoloji yığını')}
                  <textarea rows={3} value={own} onChange={(e) => setOwn(e.target.value)} placeholder={t('ör. Next.js + TypeScript, PostgreSQL (Prisma), Docker Compose, Vitest')} />
                </label>
              </div>
            )}
            {stackMode === 'ai' && !p?.stackOptions.length && stage !== 'stacks' && (
              <div className="pw-empty">
                <p className="muted">{t('Yönetici proje özetine ve klasöre bakıp 2-3 seçenek önerir: bileşenleri, artıları, eksileri ve neden uygun olduğu.')}</p>
                <button className="primary with-icon" disabled={busy} onClick={() => call('stacks', { brief })}>
                  {busy ? <Loader2 className="spin" /> : <Sparkles />} {t('Önerileri getir')}
                </button>
              </div>
            )}
            {stackMode === 'ai' && stage === 'stacks' && <Working project={project} text={t('Yönetici teknoloji seçeneklerini hazırlıyor…')} />}
            {stackMode === 'ai' && !!p?.stackOptions.length && (
              <div className="pw-options">
                {p.stackOptions.map((o, i) => (
                  <button key={i} className={`pw-option ${pick === i ? 'on' : ''}`} onClick={() => setPick(i)}>
                    <div className="pw-option-head">
                      <b>{o.name}</b>
                      {pick === i && <CheckCircle2 />}
                    </div>
                    <div className="small">{o.summary}</div>
                    {o.components.length > 0 && (
                      <div className="pw-chips">
                        {o.components.map((c) => (
                          <span key={c} className="chip">
                            {c}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="pw-pc small">
                      <div>
                        {o.pros.map((x) => (
                          <div key={x} className="ok-text">
                            + {x}
                          </div>
                        ))}
                      </div>
                      <div>
                        {o.cons.map((x) => (
                          <div key={x} className="bad-text">
                            − {x}
                          </div>
                        ))}
                      </div>
                    </div>
                    {o.fit && <div className="muted small">{t('Neden uygun: {reason}', { reason: o.fit })}</div>}
                  </button>
                ))}
              </div>
            )}
            <ModalFooter
              start={
                <>
                  {!stage && <button onClick={() => setLocal('brief')}>{t('Geri')}</button>}
                  {stackMode === 'ai' && !!p?.stackOptions.length && (
                    <button className="ghost" disabled={busy || stage === 'stacks'} onClick={() => call('stacks', { brief })}>
                      {t('Yeniden öner')}
                    </button>
                  )}
                </>
              }
            >
              <button onClick={cancel}>{t('Vazgeç')}</button>
              <button className="primary with-icon" disabled={busy || !stackText()} onClick={() => call('start', { brief, stack: stackText() })}>
                <Wand2 /> {t('Planlamayı başlat')}
              </button>
            </ModalFooter>
          </div>
        )}

        {step === 2 && p && <PlanningProgress project={project} p={p} tasks={st?.tasks ?? []} />}

        {step === 3 && p?.plan && (
          <div className="pw-body">
            {stage === 'accepted' ? (
              <div className="pw-done">
                <CheckCircle2 />
                <div>
                  <b>{t('Plan kabul edildi, iş başladı.')}</b>
                  <div className="muted small">{t('Yönetici ilk fazın ilk görevini yazılımcıya gönderiyor. Belgeler sağ çubuktaki Belgeler panelinde, görevler kanbanda.')}</div>
                </div>
              </div>
            ) : (
              <div className="muted small">{t('Tur {round} · yönetici planı hazırladı; incele, değişiklik iste ya da kabul et.', { round: p.round })}</div>
            )}
            <PlanReview project={project} p={p} tasks={st?.tasks ?? []} />
            {stage === 'review' && (
              <>
                <div className="form">
                  <label>
                    {t('Değişiklik iste')} <span className="muted small">{t('— ne eklensin, çıksın, değişsin')}</span>
                    <textarea rows={3} value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder={t('ör. E-posta yerine Slack bildirimi olsun; mobil görünümü ilk faza al.')} />
                  </label>
                </div>
                <ModalFooter start={<button onClick={cancel}>{t('Kapat')}</button>}>
                  <button disabled={busy || !feedback.trim()} onClick={() => call('revise', { feedback }).then(() => setFeedback(''))}>
                    {t('Değişiklik iste')}
                  </button>
                  <button className="primary with-icon" disabled={busy} onClick={() => call('accept')}>
                    <CheckCircle2 /> {t('Kabul et ve başlat')}
                  </button>
                </ModalFooter>
              </>
            )}
            {stage === 'accepted' && (
              <ModalFooter>
                <button className="primary" onClick={onClose}>
                  {t('Kapat')}
                </button>
              </ModalFooter>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

function Working({ project, text }: { project: Project; text: string }) {
  const st = useStore((s) => s.byId[project.id]);
  const m = st?.agents.manager;
  return (
    <div className="pw-working">
      <Loader2 className="spin" />
      <div>
        <b>{text}</b>
        <div className="muted small">{m ? m.activity || m.state : t('yönetici açılıyor…')}</div>
      </div>
    </div>
  );
}

/** While the manager plans: what it is doing, and what has appeared so far (documents, tasks). */
function PlanningProgress({ project, p, tasks }: { project: Project; p: PlanningState; tasks: { id: number; title: string; createdAt: number }[] }) {
  const st = useStore((s) => s.byId[project.id]);
  const [docs, setDocs] = useState<{ path: string; title: string }[]>([]);
  useEffect(() => {
    const load = () => api<{ path: string; title: string }[]>('GET', `/projects/${project.id}/docs`).then(setDocs, () => {});
    void load();
    const id = setInterval(load, 4000);
    return () => clearInterval(id);
  }, [project.id]);
  const created = tasks.filter((x) => x.createdAt >= p.startedAt);
  const phases = new Set(created.map((x) => phaseOf(x.title)).filter(Boolean)).size;
  const tools = (st?.chat.manager ?? []).filter((c) => c.kind === 'tool' && (c.ts ?? 0) >= p.updatedAt - 1000).slice(-6);
  return (
    <div className="pw-body">
      <Working project={project} text={p.round > 1 ? t('Yönetici planı revize ediyor (tur {round})…', { round: p.round }) : t('Yönetici projeyi planlıyor…')} />
      <div className="pw-stats">
        <div>{tx('<b>{n}</b> belge', { n: docs.length })}</div>
        <div>{tx('<b>{n}</b> görev', { n: created.length })}</div>
        <div>{tx('<b>{n}</b> faz', { n: phases })}</div>
      </div>
      <div className="pw-steps-list small">
        {[
          t('Özeti ve klasörü okur'),
          t('Belgeleri yazar (özet, mimari, kararlar, kurallar)'),
          t('Fazları ve görevleri kanbana işler'),
          t('Tutarlılık kontrolü yapar'),
          t('Planı incelemene sunar'),
        ].map(
          (x, i) => {
            const done = (i === 0 && (docs.length || created.length)) || (i === 1 && docs.length >= 3) || (i === 2 && created.length > 0);
            return (
              <div key={x} className={done ? 'ok-text' : 'muted'}>
                {done ? '✓' : '·'} {x}
              </div>
            );
          },
        )}
      </div>
      {tools.length > 0 && (
        <div className="pw-tools small">
          {tools.map((x, i) => (
            <div key={i} className="muted">
              {x.title}
            </div>
          ))}
        </div>
      )}
      <div className="muted small">{t('Bu pencereyi kapatabilirsin; planlama arka planda sürer ve hazır olunca yeniden açılır.')}</div>
    </div>
  );
}

/** The plan as the manager submitted it, with the phases' task counts taken from the board. */
function PlanReview({ project, p, tasks }: { project: Project; p: PlanningState; tasks: { title: string; status: string }[] }) {
  const plan = p.plan!;
  const [open, setOpen] = useState<string | null>(null);
  const [text, setText] = useState('');
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const task of tasks) {
      const ph = phaseOf(task.title);
      if (ph) m.set(ph, (m.get(ph) ?? 0) + 1);
    }
    return m;
  }, [tasks]);
  const failing = plan.checks.filter((c) => !c.ok).length;
  const show = async (path: string) => {
    if (open === path) return setOpen(null);
    setOpen(path);
    setText(t('Yükleniyor…'));
    try {
      setText((await api<{ content: string }>('GET', `/projects/${project.id}/docs/file?path=${encodeURIComponent(path)}`)).content);
    } catch (e: any) {
      setText(t('(okunamadı: {error})', { error: e.message }));
    }
  };
  return (
    <div className="pw-review">
      <section>
        <h4>{t('Özet')}</h4>
        <Markdown text={plan.summary} />
      </section>
      <div className="pw-cols">
        <section>
          <h4>{t('Fazlar')}</h4>
          {plan.phases.map((ph) => (
            <div key={ph.phase} className="pw-phase">
              <b>{ph.phase}</b> <span className="muted small">{t('{n} görev', { n: counts.get(ph.phase.toUpperCase()) ?? 0 })}</span>
              <div className="small">{ph.goal}</div>
            </div>
          ))}
        </section>
        <section>
          <h4>
            {t('Tutarlılık kontrolü')}{' '}
            <span className={failing ? 'bad-text small' : 'ok-text small'}>{failing ? t('{n} sorun', { n: failing }) : t('temiz')}</span>
          </h4>
          {plan.checks.map((c, i) => (
            <div key={i} className="pw-check small">
              {c.ok ? <CheckCircle2 className="ok-text" /> : <XCircle className="bad-text" />}
              <span>
                {c.item}
                {c.note && <span className="muted"> — {c.note}</span>}
              </span>
            </div>
          ))}
        </section>
      </div>
      <section>
        <h4>{t('Belgeler')}</h4>
        {plan.docs.map((d) => (
          <div key={d}>
            <button className="pw-doc" onClick={() => void show(d)}>
              {open === d ? <ChevronDown /> : <ChevronRight />}
              <FileText /> {d}
            </button>
            {open === d && (
              <div className="pw-doc-body">
                <Markdown text={text} />
              </div>
            )}
          </div>
        ))}
      </section>
      {plan.openQuestions.length > 0 && (
        <section className="pw-questions">
          <h4>
            <CircleAlert /> {t('Senden netleştirmesini istedikleri')}
          </h4>
          {plan.openQuestions.map((q, i) => (
            <div key={i} className="small">
              • {q}
            </div>
          ))}
          <div className="muted small">{t('Cevaplarını aşağıdaki "Değişiklik iste" kutusuna yazabilirsin.')}</div>
        </section>
      )}
    </div>
  );
}
