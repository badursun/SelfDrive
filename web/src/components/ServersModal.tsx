import { useState } from 'react';
import { Plus, Server, Trash2 } from 'lucide-react';
import type { Project, ServerTarget } from '../../../server/types.ts';
import { api } from '../api.ts';
import { Modal, ModalFooter } from './bits.tsx';
import { t } from '../i18n.tsx';

const ENVS: [ServerTarget['env'], string][] = [
  ['production', t('Canlı (production)')],
  ['staging', t('Staging')],
  ['test', t('Test')],
  ['other', t('Diğer')],
];

const blank = (): ServerTarget => ({
  id: Math.random().toString(36).slice(2, 10),
  name: '',
  aliases: [],
  env: 'production',
  host: '',
  user: '',
  port: null,
  keyPath: '',
  path: '',
  deploy: '',
  notes: '',
});

/**
 * Where this project runs. Agents resolve "Ahmet'e yükle" to one of these with server_resolve and never guess.
 * Only the path of an SSH key is stored, never a key or a password.
 */
export function ServersModal({ project, onClose }: { project: Project; onClose: () => void }) {
  const [list, setList] = useState<ServerTarget[]>(project.settings.servers ?? []);
  const [aliasText, setAliasText] = useState<Record<string, string>>(() =>
    Object.fromEntries((project.settings.servers ?? []).map((s) => [s.id, s.aliases.join(', ')])),
  );
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const edit = (id: string, patch: Partial<ServerTarget>) => setList((l) => l.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const withAliases = list.map((s) => ({ ...s, aliases: (aliasText[s.id] ?? '').split(',').map((a) => a.trim()).filter(Boolean) }));
  const dirty = JSON.stringify(withAliases) !== JSON.stringify(project.settings.servers ?? []);
  const missingName = list.some((s) => !s.name.trim());

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await api('PATCH', `/projects/${project.id}`, { settings: { ...project.settings, servers: withAliases } });
      setMsg(t('Kaydedildi. Ajanlar listeyi server_resolve ile görür; boştaysa aynı oturumla yeniden başlatılır.'));
    } catch (e: any) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t('Sunucular')} subtitle={project.name} icon={<Server />} size="lg" onClose={onClose}>
      <div className="servers-modal">
        <p className="muted small">
          {t('Projenin çalıştığı sunucular. "Ahmet\'e yükle" dediğinde ajan hedefi buradan bulur; ad ya da takma ad birden fazla sunucuya uyuyorsa sorar, tahmin etmez. SSH anahtarının yalnızca yolu saklanır.')}
        </p>
        {!list.length && <div className="muted small pad">{t('Kayıtlı sunucu yok.')}</div>}
        {list.map((s) => (
          <div key={s.id} className={`server-card env-${s.env}`}>
            <div className="server-grid">
              <label className="field">
                {t('Ad')}
                <input value={s.name} onChange={(e) => edit(s.id, { name: e.target.value })} placeholder={t('ör. Ahmet')} />
              </label>
              <label className="field">
                {t('Takma adlar (virgülle)')}
                <input value={aliasText[s.id] ?? ''} onChange={(e) => setAliasText({ ...aliasText, [s.id]: e.target.value })} placeholder={t("ör. ahmetin sunucusu, ahmet prod")} />
              </label>
              <label className="field">
                {t('Ortam')}
                <select value={s.env} onChange={(e) => edit(s.id, { env: e.target.value as ServerTarget['env'] })}>
                  {ENVS.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                {t('Host / IP')}
                <input value={s.host} onChange={(e) => edit(s.id, { host: e.target.value })} placeholder="203.0.113.10" />
              </label>
              <label className="field">
                {t('Kullanıcı')}
                <input value={s.user} onChange={(e) => edit(s.id, { user: e.target.value })} placeholder="root" />
              </label>
              <label className="field">
                {t('SSH portu')}
                <input
                  type="number"
                  value={s.port ?? ''}
                  onChange={(e) => edit(s.id, { port: e.target.value ? Number(e.target.value) : null })}
                  placeholder="22"
                />
              </label>
              <label className="field wide2">
                {t('SSH anahtarının yolu')}
                <input value={s.keyPath} onChange={(e) => edit(s.id, { keyPath: e.target.value })} placeholder="~/.ssh/id_ed25519" />
              </label>
              <label className="field">
                {t('Sunucudaki klasör')}
                <input value={s.path} onChange={(e) => edit(s.id, { path: e.target.value })} placeholder="/opt/app" />
              </label>
              <label className="field wide3">
                {t('Nasıl yüklenir (komut ya da adımlar)')}
                <textarea rows={2} value={s.deploy} onChange={(e) => edit(s.id, { deploy: e.target.value })} placeholder="./scripts/deploy.sh ahmet" />
              </label>
              <label className="field wide3">
                {t('Notlar')}
                <textarea rows={2} value={s.notes} onChange={(e) => edit(s.id, { notes: e.target.value })} />
              </label>
            </div>
            <button className="ghost small danger" onClick={() => setList(list.filter((x) => x.id !== s.id))} title={t('Sunucuyu sil')}>
              <Trash2 /> {t('Sil')}
            </button>
          </div>
        ))}
        <button className="ghost with-icon" onClick={() => setList([...list, blank()])}>
          <Plus /> {t('Sunucu ekle')}
        </button>
        <ModalFooter start={msg && <span>{msg}</span>}>
          <button onClick={onClose}>{dirty ? t('Vazgeç') : t('Kapat')}</button>
          <button className="primary" onClick={save} disabled={!dirty || busy || missingName}>
            {t('Kaydet')}
          </button>
        </ModalFooter>
      </div>
    </Modal>
  );
}
