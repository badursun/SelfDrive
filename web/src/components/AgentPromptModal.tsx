import { useEffect, useState } from 'react';
import { ChevronRight, TriangleAlert } from 'lucide-react';
import type { AgentBrief, Project, Role } from '../../../server/types.ts';
import { api } from '../api.ts';
import { Modal } from './bits.tsx';
import { t, tx } from '../i18n.tsx';

export const roleName = (r: Role) => (r === 'manager' ? t('Yönetici') : r === 'developer' ? t('Yazılımcı') : t('Denetçi'));

/**
 * One agent's system prompt, per project: the rules (SelfDrive's default or this project's own version), the user's
 * standing instructions, and, read-only, what SelfDrive generates around them (tools, language, project files…).
 */
export function AgentPromptModal({ project, role, onClose }: { project: Project; role: Role; onClose: () => void }) {
  const [brief, setBrief] = useState<AgentBrief | null>(null);
  const [tab, setTab] = useState<'prompt' | 'tools' | 'skill'>('prompt');
  const [rules, setRules] = useState('');
  const [extra, setExtra] = useState('');
  const [showDefault, setShowDefault] = useState(false);
  const [showGenerated, setShowGenerated] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () =>
    api<AgentBrief>('GET', `/projects/${project.id}/agents/${role}/brief`)
      .then((b) => {
        setBrief(b);
        setRules(b.rules);
        setExtra(project.settings.instructions[role] ?? '');
      })
      .catch((e) => setMsg(e.message));
  useEffect(() => {
    void load();
  }, [project.id, role]);

  const isDefault = !!brief && rules.trim() === brief.defaultRules.trim();
  const dirty = !!brief && (rules.trim() !== brief.rules.trim() || extra !== (project.settings.instructions[role] ?? ''));
  const generated = brief ? (brief.systemPrompt.startsWith(brief.rules) ? brief.systemPrompt.slice(brief.rules.length) : brief.systemPrompt).trim() : '';

  const save = async () => {
    if (!brief) return;
    setBusy(true);
    setMsg(null);
    try {
      await api('PATCH', `/projects/${project.id}`, {
        settings: {
          ...project.settings,
          instructions: { ...project.settings.instructions, [role]: extra },
          promptOverride: { ...project.settings.promptOverride, [role]: isDefault ? '' : rules },
        },
      });
      await load();
      setMsg(t('Kaydedildi; ajan boştaysa aynı oturumla yeniden başlatıldı, çalışıyorsa turu bitince başlatılır.'));
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t('{role} · prompt ve araçlar · {project}', { role: roleName(role), project: project.name })} onClose={onClose} wide>
      <div className="prompt-modal">
        <div className="seg">
          <button className={tab === 'prompt' ? 'active' : ''} onClick={() => setTab('prompt')}>
            {t('Sistem promptu')}
          </button>
          <button className={tab === 'tools' ? 'active' : ''} onClick={() => setTab('tools')}>
            {t('MCP araçları')} {brief ? `(${brief.tools.length})` : ''}
          </button>
          <button className={tab === 'skill' ? 'active' : ''} onClick={() => setTab('skill')}>
            {t('Skill')}
          </button>
        </div>
        {!brief && <div className="muted pad">{msg ?? t('Yükleniyor…')}</div>}

        {brief && tab === 'prompt' && (
          <div className="pm-body">
            <div className="pm-head">
              <b>{t('Kurallar')}</b>
              <span className={`pm-badge ${isDefault ? '' : 'own'}`}>{isDefault ? t('SelfDrive varsayılanı') : t('Bu projeye özel')}</span>
              <span className="spacer" />
              {!isDefault && (
                <button className="ghost small" onClick={() => setRules(brief.defaultRules)}>
                  {t('Varsayılana dön')}
                </button>
              )}
            </div>
            {brief.defaultChanged && (
              <div className="pm-warn small">
                <TriangleAlert />
                <div>
                  {t('Sen bu projeye özel kuralları yazdıktan sonra SelfDrive\'ın varsayılanı değişti (bir güncelleme ya da bir proje ayarı). Yeni varsayılana bakıp istediğini kendi metnine al.')}
                  <button className="ghost small" onClick={() => setShowDefault(!showDefault)}>
                    {showDefault ? t('Gizle') : t('Yeni varsayılanı göster')}
                  </button>
                </div>
              </div>
            )}
            {showDefault && <pre className="brief pm-default">{brief.defaultRules}</pre>}
            <textarea className="pm-rules" value={rules} onChange={(e) => setRules(e.target.value)} spellCheck={false} />
            <div className="muted small">
              {t('Ajanın rolü ve çalışma kuralları. Değiştirirsen yalnızca bu projede geçerli olur; araç listesi, dil ve proje dosyaları her zaman SelfDrive tarafından eklenir.')}
            </div>

            <label className="field pm-extra">
              <b>{t('Ek talimatlar')}</b>
              <textarea rows={4} value={extra} onChange={(e) => setExtra(e.target.value)} placeholder={t('ör. Testleri her zaman pnpm test ile çalıştır.')} />
              <span className="muted small">{t('Kuralların hemen ardına eklenir ve varsayılan kuralların önüne geçer.')}</span>
            </label>

            <button className="wd-sub wd-toggle" onClick={() => setShowGenerated(!showGenerated)} aria-expanded={showGenerated}>
              <ChevronRight className={showGenerated ? 'open' : ''} /> {t('SelfDrive\'ın eklediği kısım (salt okunur)')}
            </button>
            {showGenerated && <pre className="brief">{generated}</pre>}

            <div className="row pm-actions">
              <button className="primary" onClick={save} disabled={!dirty || busy || !rules.trim()}>
                {t('Kaydet')}
              </button>
              {dirty && (
                <button
                  className="ghost"
                  onClick={() => {
                    setRules(brief.rules);
                    setExtra(project.settings.instructions[role] ?? '');
                  }}
                >
                  {t('Vazgeç')}
                </button>
              )}
              {msg && <span className="muted small">{msg}</span>}
            </div>
          </div>
        )}

        {brief && tab === 'tools' && (
          <div className="pm-body">
            <div className="muted small">
              {tx('MCP sunucusu <code>{server}</code> · {url}. Ajanın kendi MCP sunucuları da açık kalır.', { server: 'selfdrive', url: brief.mcpUrl })}
            </div>
            <ul className="tool-list">
              {brief.tools.map((tool) => (
                <li key={tool.name}>
                  <code>{tool.name}</code>
                  <div className="muted small">{tool.description}</div>
                </li>
              ))}
            </ul>
          </div>
        )}
        {brief && tab === 'skill' && (
          <div className="pm-body">
            <div className="muted small">
              {tx(
                "<code>{path}</code> — Claude'a plugin olarak (<code>{plugin}</code>), Codex'e ilk turda skill girdisi olarak, ACP ajanlarına ilk mesajla verilir.",
                { path: brief.skillPath, plugin: 'selfdrive:selfdrive' },
              )}
            </div>
            <pre className="brief">{brief.skill}</pre>
          </div>
        )}
      </div>
    </Modal>
  );
}
