import { useEffect, useState } from 'react';
import { FileText, Library, Save } from 'lucide-react';
import type { Project, SkillView } from '../../../server/types.ts';
import { api } from '../api.ts';
import { Modal } from './bits.tsx';
import { useAlert, useConfirm } from './ui.tsx';

const ROLE: Record<string, string> = { manager: 'Yönetici', developer: 'Yazılımcı', auditor: 'Denetçi' };

/** Per-project skill switches; click a skill to read or edit it. */
export function SkillsPanel({ project }: { project: Project }) {
  const alert = useAlert();
  const [skills, setSkills] = useState<SkillView[] | null>(null);
  const [open, setOpen] = useState<SkillView | null>(null);
  const enabledKey = project.settings.skills.join(',');

  useEffect(() => {
    api<SkillView[]>('GET', `/projects/${project.id}/skills`).then(setSkills).catch((e) => alert('Skill listesi alınamadı', e.message));
  }, [project.id, enabledKey]);

  const toggle = (id: string, on: boolean) => {
    const next = on ? [...new Set([...project.settings.skills, id])] : project.settings.skills.filter((x) => x !== id);
    void api('PATCH', `/projects/${project.id}`, { settings: { ...project.settings, skills: next } }).catch((e) => alert('Kaydedilemedi', e.message));
  };

  const count = project.settings.skills.length;
  return (
    <div className="side-panel">
      <div className="sp-head">
        <Library />
        <b>Skill'ler</b>
        <span className="muted small">{count} açık</span>
      </div>
      <div className="sp-note muted small">
        Açık skill'leri bu projedeki ajanlar ve alt ajanları kullanır. Her skill'in hangi rolde ne zaman kullanılacağı ajanların talimatına yazılır.
        Değişiklik, ajan turunu bitirince uygulanır.
      </div>
      <div className="sp-list">
        {!skills && <div className="muted small sp-empty">Yükleniyor…</div>}
        {skills?.map((s) => (
          <div key={s.id} className={`skill ${s.enabled ? 'on' : ''}`}>
            <div className="skill-row">
              <button className="skill-title" onClick={() => setOpen(s)} title="Oku / düzenle">
                {s.title}
              </button>
              {s.priority && s.priority !== 'normal' && <span className={`prio prio-${s.priority === 'kritik' ? 'k' : 'y'}`}>{s.priority}</span>}
              <label className="sp-switch mini">
                <input type="checkbox" checked={s.enabled} onChange={(e) => toggle(s.id, e.target.checked)} />
                <span className="sp-switch-ui" />
              </label>
            </div>
            <div className="skill-summary">{s.summary}</div>
            <div className="skill-meta">
              <span className="skill-meta-label">Kullanan:</span>
              {Object.entries(s.use).map(([role, rule]) => (
                <span key={role} className={`chip use ${/MANDATORY/.test(rule ?? '') ? 'must' : ''}`} title={`Ne zaman: ${rule}`}>
                  {ROLE[role] ?? role}
                  {/MANDATORY/.test(rule ?? '') ? ' · zorunlu' : ''}
                </span>
              ))}
              {s.files.filter((f) => f.endsWith('/SKILL.md')).length > 1 && (
                <span className="chip" title={s.files.filter((f) => f.endsWith('/SKILL.md')).map((f) => f.split('/')[0]).join(', ')}>
                  {s.files.filter((f) => f.endsWith('/SKILL.md')).length} skill birlikte
                </span>
              )}
            </div>
            <div className="skill-source muted small">
              {s.source} · {s.license}
            </div>
          </div>
        ))}
      </div>
      {open && <SkillViewer skill={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function SkillViewer({ skill, onClose }: { skill: SkillView; onClose: () => void }) {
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
      .catch((e) => setText(`(okunamadı: ${e.message})`));
  }, [skill.id, file]);

  const dirty = text !== null && text !== orig;
  const pick = async (f: string) => {
    if (dirty && !(await confirm({ title: 'Kaydedilmemiş değişiklik var', description: 'Bu dosyadaki değişiklikler kaybolacak.', confirmLabel: 'Değişiklikleri at', destructive: true })))
      return;
    setFile(f);
  };
  const save = async () => {
    if (skill.license.startsWith('CC-BY-SA')) {
      const ok = await confirm({
        title: 'Bu skill CC BY-SA 4.0 lisanslı',
        description: 'Yaptığın değişiklikler de aynı lisansla kalır ve Trail of Bits atfı korunmalıdır. Kendi kullanımın için sorun yok.',
        confirmLabel: 'Kaydet',
      });
      if (!ok) return;
    }
    setSaving(true);
    try {
      await api('PUT', `/skills/${skill.id}/file`, { path: file, content: text });
      setOrig(text ?? '');
    } catch (e: any) {
      alert('Kaydedilemedi', e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={`${skill.title} · ${skill.source}`} onClose={onClose} wide>
      <div className="skill-viewer">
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
            {dirty && <span className="warn-text small">kaydedilmedi</span>}
            <button className="primary with-icon" disabled={!dirty || saving} onClick={save}>
              <Save /> Kaydet
            </button>
          </div>
          <textarea spellCheck={false} value={text ?? 'Yükleniyor…'} disabled={text === null} onChange={(e) => setText(e.target.value)} />
        </div>
      </div>
    </Modal>
  );
}
