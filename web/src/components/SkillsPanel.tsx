import { useEffect, useState } from 'react';
import { FileText, Library, Plus, Save, Trash2 } from 'lucide-react';
import { AddSkillDialog } from './AddSkillDialog.tsx';
import type { Project, SkillView } from '../../../server/types.ts';
import { api } from '../api.ts';
import { Modal, ModalFooter } from './bits.tsx';
import { useAlert, useConfirm } from './ui.tsx';
import { t } from '../i18n.tsx';

const ROLE: Record<string, string> = { manager: t('Yönetici'), developer: t('Yazılımcı'), auditor: t('Denetçi') };
/** Priority values are stored as-is ('kritik', 'yüksek', 'normal'); only their labels are translated. */
const PRIO: Record<string, string> = { kritik: t('kritik'), yüksek: t('yüksek'), normal: t('normal') };

/** Per-project skill switches; click a skill to read or edit it. */
export function SkillsPanel({ project }: { project: Project }) {
  const alert = useAlert();
  const [skills, setSkills] = useState<SkillView[] | null>(null);
  const [open, setOpen] = useState<SkillView | null>(null);
  const [adding, setAdding] = useState(false);
  const [rev, setRev] = useState(0);
  const enabledKey = project.settings.skills.join(',');

  useEffect(() => {
    api<SkillView[]>('GET', `/projects/${project.id}/skills`).then(setSkills).catch((e) => alert(t('Skill listesi alınamadı'), e.message));
  }, [project.id, enabledKey, rev]);

  const toggle = (id: string, on: boolean) => {
    const next = on ? [...new Set([...project.settings.skills, id])] : project.settings.skills.filter((x) => x !== id);
    void api('PATCH', `/projects/${project.id}`, { settings: { ...project.settings, skills: next } }).catch((e) => alert(t('Kaydedilemedi'), e.message));
  };

  const count = project.settings.skills.length;
  return (
    <div className="side-panel">
      <div className="sp-head">
        <Library />
        <b>{t("Skill'ler")}</b>
        <span className="muted small">{t('{n} açık', { n: count })}</span>
        <span className="spacer" />
        <button className="ghost icon" onClick={() => setAdding(true)} title={t("Skill ekle (GitHub'dan ya da kendin yaz)")}>
          <Plus />
        </button>
      </div>
      <div className="sp-note muted small">
        {t(
          "Açık skill'leri bu projedeki ajanlar ve alt ajanları kullanır. Her skill'in hangi rolde ne zaman kullanılacağı ajanların talimatına yazılır. Değişiklik, ajan turunu bitirince uygulanır.",
        )}
      </div>
      <div className="sp-list">
        {!skills && <div className="muted small sp-empty">{t('Yükleniyor…')}</div>}
        {skills?.map((s) => (
          <div key={s.id} className={`skill ${s.enabled ? 'on' : ''}`}>
            <div className="skill-row">
              <button className="skill-title" onClick={() => setOpen(s)} title={t('Oku / düzenle')}>
                {s.title}
              </button>
              {s.origin === 'user' && <span className="chip">{t('eklediğin')}</span>}
              {s.priority && s.priority !== 'normal' && <span className={`prio prio-${s.priority === 'kritik' ? 'k' : 'y'}`}>{PRIO[s.priority] ?? s.priority}</span>}
              <label className="sp-switch mini">
                <input type="checkbox" checked={s.enabled} onChange={(e) => toggle(s.id, e.target.checked)} />
                <span className="sp-switch-ui" />
              </label>
            </div>
            <div className="skill-summary">{s.summary}</div>
            <div className="skill-meta">
              <span className="skill-meta-label">{t('Kullanan:')}</span>
              {Object.entries(s.use).map(([role, rule]) => (
                <span key={role} className={`chip use ${/MANDATORY/.test(rule ?? '') ? 'must' : ''}`} title={t('Ne zaman: {when}', { when: rule ?? '' })}>
                  {ROLE[role] ?? role}
                  {/MANDATORY/.test(rule ?? '') ? ` · ${t('zorunlu')}` : ''}
                </span>
              ))}
              {s.files.filter((f) => f.endsWith('/SKILL.md')).length > 1 && (
                <span className="chip" title={s.files.filter((f) => f.endsWith('/SKILL.md')).map((f) => f.split('/')[0]).join(', ')}>
                  {t('{n} skill birlikte', { n: s.files.filter((f) => f.endsWith('/SKILL.md')).length })}
                </span>
              )}
            </div>
            <div className="skill-source muted small">
              {s.source} · {s.license}
            </div>
          </div>
        ))}
      </div>
      {open && (
        <SkillViewer
          skill={open}
          onClose={() => setOpen(null)}
          onChanged={() => {
            setRev((r) => r + 1);
          }}
        />
      )}
      {adding && <AddSkillDialog projectId={project.id} onClose={() => setAdding(false)} onAdded={() => setRev((r) => r + 1)} />}
    </div>
  );
}

const ROLES = [
  ['manager', t('Yönetici')],
  ['developer', t('Yazılımcı')],
  ['auditor', t('Denetçi')],
] as const;

/** Who uses the skill and when: one line per role; "zorunlu" marks it MANDATORY in the agent's prompt. */
function UsageEditor({ skill, onChanged }: { skill: SkillView; onChanged: () => void }) {
  const alert = useAlert();
  const strip = (r?: string) => (r ?? '').replace(/^MANDATORY:?\s*/i, '');
  const [rows, setRows] = useState(() =>
    Object.fromEntries(ROLES.map(([r]) => [r, { text: strip(skill.use[r]), must: /^MANDATORY/i.test(skill.use[r] ?? '') }])),
  );
  const [priority, setPriority] = useState(skill.priority ?? 'normal');
  const [saved, setSaved] = useState(false);
  const save = async () => {
    const use = Object.fromEntries(ROLES.map(([r]) => [r, rows[r].text.trim() ? `${rows[r].must ? 'MANDATORY: ' : ''}${rows[r].text.trim()}` : '']));
    try {
      await api('PUT', `/skills/${skill.id}/meta`, { use, priority });
      setSaved(true);
      onChanged();
    } catch (e: any) {
      alert(t('Kaydedilemedi'), e.message);
    }
  };
  return (
    <div className="usage">
      <div className="muted small">{t('Kim, ne zaman kullansın? Boş bırakılan rol bu skill için kural almaz. Ajanlar bir sonraki başlangıçta okur.')}</div>
      {ROLES.map(([r, label]) => (
        <div key={r} className="usage-row">
          <span className="usage-role">{label}</span>
          <input
            value={rows[r].text}
            placeholder={t('ör. {example}', { example: 'Use when changing HTTP handlers' })}
            onChange={(e) => {
              setSaved(false);
              setRows({ ...rows, [r]: { ...rows[r], text: e.target.value } });
            }}
          />
          <label className="check small">
            <input
              type="checkbox"
              checked={rows[r].must}
              onChange={(e) => {
                setSaved(false);
                setRows({ ...rows, [r]: { ...rows[r], must: e.target.checked } });
              }}
            />
            {t('zorunlu')}
          </label>
        </div>
      ))}
      <div className="row">
        <span className="usage-role">{t('Öncelik')}</span>
        <select value={priority} onChange={(e) => (setSaved(false), setPriority(e.target.value))}>
          <option value="kritik">{PRIO.kritik}</option>
          <option value="yüksek">{PRIO.yüksek}</option>
          <option value="normal">{PRIO.normal}</option>
        </select>
        <span className="spacer" />
        {saved && <span className="muted small">{t('kaydedildi')}</span>}
        <button className="primary" onClick={save}>
          {t('Kaydet')}
        </button>
      </div>
    </div>
  );
}

function SkillViewer({ skill, onClose, onChanged }: { skill: SkillView; onClose: () => void; onChanged: () => void }) {
  const alert = useAlert();
  const confirm = useConfirm();
  const [file, setFile] = useState(skill.files[0] ?? '');
  const [text, setText] = useState<string | null>(null);
  const [orig, setOrig] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!file) return;
    setText(null);
    api<{ content: string }>('GET', `/skills/${skill.id}/file?path=${encodeURIComponent(file)}`)
      .then((r) => {
        setText(r.content);
        setOrig(r.content);
      })
      .catch((e) => setText(t('(okunamadı: {error})', { error: e.message })));
  }, [skill.id, file]);

  const dirty = text !== null && text !== orig;
  const pick = async (f: string) => {
    if (dirty && !(await confirm({ title: t('Kaydedilmemiş değişiklik var'), description: t('Bu dosyadaki değişiklikler kaybolacak.'), confirmLabel: t('Değişiklikleri at'), destructive: true })))
      return;
    setFile(f);
  };
  const save = async () => {
    if (skill.license.startsWith('CC-BY-SA')) {
      const ok = await confirm({
        title: t('Bu skill CC BY-SA 4.0 lisanslı'),
        description: t('Yaptığın değişiklikler de aynı lisansla kalır ve Trail of Bits atfı korunmalıdır. Kendi kullanımın için sorun yok.'),
        confirmLabel: t('Kaydet'),
      });
      if (!ok) return;
    }
    setSaving(true);
    try {
      await api('PUT', `/skills/${skill.id}/file`, { path: file, content: text });
      setOrig(text ?? '');
    } catch (e: any) {
      alert(t('Kaydedilemedi'), e.message);
    } finally {
      setSaving(false);
    }
  };

  const [tab, setTab] = useState<'files' | 'usage'>('files');
  const remove = async () => {
    const ok = await confirm({
      title: t('"{title}" kütüphaneden silinsin mi?', { title: skill.title }),
      description: t('Skill dosyaları silinir ve açık olduğu tüm projelerde kapatılır. Geri alınamaz.'),
      confirmLabel: t('Sil'),
      destructive: true,
    });
    if (!ok) return;
    try {
      await api('DELETE', `/skills/${skill.id}`);
      onChanged();
      onClose();
    } catch (e: any) {
      alert(t('Silinemedi'), e.message);
    }
  };
  return (
    <Modal title={skill.title} subtitle={skill.source} icon={<Library />} size="xl" fill onClose={onClose}>
      <ModalFooter
        start={
          <>
            {skill.origin === 'user' && (
              <button className="ghost danger with-icon" onClick={remove}>
                <Trash2 /> {t('Sil')}
              </button>
            )}
            {skill.url && (
              <a className="small" href={skill.url} target="_blank" rel="noreferrer">
                {t('kaynak')}
              </a>
            )}
          </>
        }
      >
        <button onClick={onClose}>{t('Kapat')}</button>
      </ModalFooter>
      <div className="row" style={{ marginBottom: 8 }}>
        <div className="seg" style={{ padding: 0, flex: 1, maxWidth: 360 }}>
          <button className={tab === 'files' ? 'active' : ''} onClick={() => setTab('files')}>
            {t('Dosyalar')}
          </button>
          <button className={tab === 'usage' ? 'active' : ''} onClick={() => setTab('usage')}>
            {t('Kullanım kuralları')}
          </button>
        </div>
      </div>
      {tab === 'usage' && <UsageEditor skill={skill} onChanged={onChanged} />}
      <div className="skill-viewer" style={{ display: tab === 'files' ? undefined : 'none' }}>
        <ul className="skill-files">
          {skill.files.map((f) => (
            <li key={f} className={f === file ? 'sel' : ''} onClick={() => void pick(f)} title={f}>
              <FileText /> {f.split('/').slice(1).join('/') || f}
              {f.split('/')[0] !== skill.files[0]?.split('/')[0] && <span className="muted small"> · {f.split('/')[0]}</span>}
            </li>
          ))}
        </ul>
        <div className="skill-editor">
          <div className="skill-editor-bar">
            <code>{file}</code>
            <span className="spacer" />
            {dirty && <span className="warn-text small">{t('kaydedilmedi')}</span>}
            <button className="primary with-icon" disabled={!dirty || saving} onClick={save}>
              <Save /> {t('Kaydet')}
            </button>
          </div>
          <textarea spellCheck={false} value={text ?? t('Yükleniyor…')} disabled={text === null} onChange={(e) => setText(e.target.value)} />
        </div>
      </div>
    </Modal>
  );
}
