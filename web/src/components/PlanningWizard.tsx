import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, CircleAlert, FileText, Loader2, Sparkles, Wand2, XCircle } from 'lucide-react';
import type { PlanningState, Project } from '../../../server/types.ts';
import { phaseOf } from '../../../server/phases.ts';
import { api } from '../api.ts';
import { useStore } from '../store.ts';
import { Markdown, Modal } from './bits.tsx';
import { useAlert, useConfirm } from './ui.tsx';

type Brief = PlanningState['brief'];
const EMPTY: Brief = { goal: '', users: '', features: '', constraints: '', existingCode: false };
const STEPS = ['Ne yapacaksın?', 'Teknoloji', 'Planlama', 'İnceleme'] as const;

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
      alert('Olmadı', e.message);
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
        title: 'Projelendirme kapatılsın mı?',
        description: 'Yönetici durdurulur; şimdiye kadar yazılan belgeler ve görevler kalır. İstediğin zaman araç çubuğundaki Projelendir ile yeniden başlatabilirsin.',
        confirmLabel: 'Kapat',
        destructive: true,
      });
      if (!ok) return;
      await call('cancel');
    }
    onClose();
  };

  return (
    <Modal title={`Projelendirme · ${project.name}`} onClose={onClose} wide>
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
              Proje ne yapacak? <span className="muted small">— birkaç cümle; amaç ve ana akış</span>
              <textarea rows={4} autoFocus value={brief.goal} onChange={(e) => setBrief({ ...brief, goal: e.target.value })} placeholder="ör. Ekibimizin izin taleplerini toplayan, yöneticinin onayladığı küçük bir web uygulaması." />
            </label>
            <label>
              Kimler kullanacak?
              <input value={brief.users} onChange={(e) => setBrief({ ...brief, users: e.target.value })} placeholder="ör. 30 kişilik ekip, 3 yönetici; masaüstünden" />
            </label>
            <label>
              Olmazsa olmaz özellikler <span className="muted small">— her satıra bir tane</span>
              <textarea rows={4} value={brief.features} onChange={(e) => setBrief({ ...brief, features: e.target.value })} placeholder={'izin talebi oluşturma\nyönetici onayı / reddi\ne-posta bildirimi'} />
            </label>
            <label>
              Kısıtlar ve tercihler
              <input value={brief.constraints} onChange={(e) => setBrief({ ...brief, constraints: e.target.value })} placeholder="ör. Docker ile tek sunucuya kurulacak, PostgreSQL tercih, giriş Google ile" />
            </label>
            <label className="check">
              <input type="checkbox" checked={brief.existingCode} onChange={(e) => setBrief({ ...brief, existingCode: e.target.checked })} /> Bu klasörde mevcut kod var (yönetici önce onu okusun)
            </label>
            <div className="row end">
              <button onClick={cancel}>Vazgeç</button>
              <button className="primary" disabled={!brief.goal.trim()} onClick={() => setLocal('stack')}>
                Devam
              </button>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="pw-body">
            <div className="seg pw-seg">
              <button className={stackMode === 'ai' ? 'active' : ''} onClick={() => setStackMode('ai')}>
                <Sparkles /> Yapay zekâ önersin
              </button>
              <button className={stackMode === 'own' ? 'active' : ''} onClick={() => setStackMode('own')}>
                Kendim belirleyeceğim
              </button>
            </div>
            {stackMode === 'own' && (
              <div className="form">
                <label>
                  Teknoloji yığını
                  <textarea rows={3} value={own} onChange={(e) => setOwn(e.target.value)} placeholder="ör. Next.js + TypeScript, PostgreSQL (Prisma), Docker Compose, Vitest" />
                </label>
              </div>
            )}
            {stackMode === 'ai' && !p?.stackOptions.length && stage !== 'stacks' && (
              <div className="pw-empty">
                <p className="muted">Yönetici proje özetine ve klasöre bakıp 2-3 seçenek önerir: bileşenleri, artıları, eksileri ve neden uygun olduğu.</p>
                <button className="primary with-icon" disabled={busy} onClick={() => call('stacks', { brief })}>
                  {busy ? <Loader2 className="spin" /> : <Sparkles />} Önerileri getir
                </button>
              </div>
            )}
            {stackMode === 'ai' && stage === 'stacks' && <Working project={project} text="Yönetici teknoloji seçeneklerini hazırlıyor…" />}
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
                    {o.fit && <div className="muted small">Neden uygun: {o.fit}</div>}
                  </button>
                ))}
              </div>
            )}
            <div className="row end">
              {!stage && <button onClick={() => setLocal('brief')}>Geri</button>}
              {stackMode === 'ai' && !!p?.stackOptions.length && (
                <button className="ghost" disabled={busy || stage === 'stacks'} onClick={() => call('stacks', { brief })}>
                  Yeniden öner
                </button>
              )}
              <span className="spacer" />
              <button onClick={cancel}>Vazgeç</button>
              <button className="primary with-icon" disabled={busy || !stackText()} onClick={() => call('start', { brief, stack: stackText() })}>
                <Wand2 /> Planlamayı başlat
              </button>
            </div>
          </div>
        )}

        {step === 2 && p && <PlanningProgress project={project} p={p} tasks={st?.tasks ?? []} />}

        {step === 3 && p?.plan && (
          <div className="pw-body">
            {stage === 'accepted' ? (
              <div className="pw-done">
                <CheckCircle2 />
                <div>
                  <b>Plan kabul edildi, iş başladı.</b>
                  <div className="muted small">Yönetici ilk fazın ilk görevini yazılımcıya gönderiyor. Belgeler sağ çubuktaki Belgeler panelinde, görevler kanbanda.</div>
                </div>
              </div>
            ) : (
              <div className="muted small">Tur {p.round} · yönetici planı hazırladı; incele, değişiklik iste ya da kabul et.</div>
            )}
            <PlanReview project={project} p={p} tasks={st?.tasks ?? []} />
            {stage === 'review' && (
              <>
                <div className="form">
                  <label>
                    Değişiklik iste <span className="muted small">— ne eklensin, çıksın, değişsin</span>
                    <textarea rows={3} value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="ör. E-posta yerine Slack bildirimi olsun; mobil görünümü ilk faza al." />
                  </label>
                </div>
                <div className="row end">
                  <button onClick={cancel}>Kapat</button>
                  <span className="spacer" />
                  <button disabled={busy || !feedback.trim()} onClick={() => call('revise', { feedback }).then(() => setFeedback(''))}>
                    Değişiklik iste
                  </button>
                  <button className="primary with-icon" disabled={busy} onClick={() => call('accept')}>
                    <CheckCircle2 /> Kabul et ve başlat
                  </button>
                </div>
              </>
            )}
            {stage === 'accepted' && (
              <div className="row end">
                <button className="primary" onClick={onClose}>
                  Kapat
                </button>
              </div>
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
        <div className="muted small">{m ? m.activity || m.state : 'yönetici açılıyor…'}</div>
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
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [project.id]);
  const created = tasks.filter((t) => t.createdAt >= p.startedAt);
  const tools = (st?.chat.manager ?? []).filter((c) => c.kind === 'tool' && (c.ts ?? 0) >= p.updatedAt - 1000).slice(-6);
  return (
    <div className="pw-body">
      <Working project={project} text={p.round > 1 ? `Yönetici planı revize ediyor (tur ${p.round})…` : 'Yönetici projeyi planlıyor…'} />
      <div className="pw-stats">
        <div>
          <b>{docs.length}</b> belge
        </div>
        <div>
          <b>{created.length}</b> görev
        </div>
        <div>
          <b>{new Set(created.map((t) => phaseOf(t.title)).filter(Boolean)).size}</b> faz
        </div>
      </div>
      <div className="pw-steps-list small">
        {['Özeti ve klasörü okur', 'Belgeleri yazar (özet, mimari, kararlar, kurallar)', 'Fazları ve görevleri kanbana işler', 'Tutarlılık kontrolü yapar', 'Planı incelemene sunar'].map(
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
          {tools.map((t, i) => (
            <div key={i} className="muted">
              {t.title}
            </div>
          ))}
        </div>
      )}
      <div className="muted small">Bu pencereyi kapatabilirsin; planlama arka planda sürer ve hazır olunca yeniden açılır.</div>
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
    for (const t of tasks) {
      const ph = phaseOf(t.title);
      if (ph) m.set(ph, (m.get(ph) ?? 0) + 1);
    }
    return m;
  }, [tasks]);
  const failing = plan.checks.filter((c) => !c.ok).length;
  const show = async (path: string) => {
    if (open === path) return setOpen(null);
    setOpen(path);
    setText('Yükleniyor…');
    try {
      setText((await api<{ content: string }>('GET', `/projects/${project.id}/docs/file?path=${encodeURIComponent(path)}`)).content);
    } catch (e: any) {
      setText(`(okunamadı: ${e.message})`);
    }
  };
  return (
    <div className="pw-review">
      <section>
        <h4>Özet</h4>
        <Markdown text={plan.summary} />
      </section>
      <div className="pw-cols">
        <section>
          <h4>Fazlar</h4>
          {plan.phases.map((ph) => (
            <div key={ph.phase} className="pw-phase">
              <b>{ph.phase}</b> <span className="muted small">{counts.get(ph.phase.toUpperCase()) ?? 0} görev</span>
              <div className="small">{ph.goal}</div>
            </div>
          ))}
        </section>
        <section>
          <h4>
            Tutarlılık kontrolü{' '}
            <span className={failing ? 'bad-text small' : 'ok-text small'}>{failing ? `${failing} sorun` : 'temiz'}</span>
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
        <h4>Belgeler</h4>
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
            <CircleAlert /> Senden netleştirmesini istedikleri
          </h4>
          {plan.openQuestions.map((q, i) => (
            <div key={i} className="small">
              • {q}
            </div>
          ))}
          <div className="muted small">Cevaplarını aşağıdaki "Değişiklik iste" kutusuna yazabilirsin.</div>
        </section>
      )}
    </div>
  );
}
