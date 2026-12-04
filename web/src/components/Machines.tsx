import { useCallback, useEffect, useState } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Check, ChevronDown, Download, KeyRound, Loader2, Monitor, Plus, RefreshCw, Search, SquareTerminal, Trash2, Wrench } from 'lucide-react';
import { TerminalsModal } from './Terminals.tsx';
import { ToolsModal } from './Tools.tsx';
import { consumeOpenTools } from './Inbox.tsx';
import { api, machine, onConnection, switchMachine } from '../api.ts';
import { Modal } from './bits.tsx';
import { useConfirm } from './ui.tsx';
import { t, tx } from '../i18n.tsx';

type Via = 'tailscale' | 'internet' | 'local';
interface PeerView {
  id: string;
  name: string;
  url: string | null;
  via: Via;
  addedAt: number;
  version?: string;
  canReach: boolean;
  online: boolean;
  checked: number;
  error?: string;
  build?: string | null;
  installed?: boolean;
}
interface MeshState {
  node: { id: string; name: string; enabled: boolean; publicUrl: string | null; version: string };
  urls: { tailscale: string | null; internet: string | null };
  tailscale: { installed: boolean; running: boolean; ip: string | null; dnsName: string | null };
  code: { code: string; expires: number; triesLeft: number } | null;
  peers: PeerView[];
}
interface Found {
  id: string;
  name: string;
  version: string;
  url: string;
  host: string;
  paired: boolean;
  pairing: boolean;
}

const VIA_TR: Record<Via, string> = { tailscale: 'Tailscale', internet: t('İnternet'), local: t('Yerel') };

function useMesh() {
  const [s, setS] = useState<MeshState | null>(null);
  const load = useCallback(() => api<MeshState>('GET', '/mesh').then(setS).catch(() => {}), []);
  useEffect(() => {
    void load();
    const id = setInterval(load, 20_000);
    return () => clearInterval(id);
  }, [load]);
  return [s, load, setS] as const;
}

/** Top of the sidebar: which machine this screen shows; switching swaps the whole workspace. */
export function MachineSwitcher() {
  const [s, load] = useMesh();
  const [open, setOpen] = useState(false);
  const [tools, setTools] = useState(false);
  const [terms, setTerms] = useState(false);
  // "Giriş yap" in the inbox: open the tools dialog (after a machine switch, or right away on this one)
  useEffect(() => {
    if (consumeOpenTools()) setTools(true);
    const on = () => consumeOpenTools() && setTools(true);
    window.addEventListener('selfdrive:open-tools', on);
    return () => window.removeEventListener('selfdrive:open-tools', on);
  }, []);
  const remote = machine ? s?.peers.find((p) => p.id === machine) : null;
  // The live connection to the shown machine came back or dropped: ask the daemon to re-check now.
  useEffect(
    () =>
      onConnection(() => {
        if (machine) void api('POST', '/mesh/check').then(() => load()).catch(() => {});
      }),
    [load],
  );
  // The machine we were showing was unpaired (here or there): back to this one.
  useEffect(() => {
    if (machine && s && !remote) switchMachine(null);
  }, [s, remote]);
  useEffect(() => {
    document.title = remote ? `${remote.name} · SelfDrive` : 'SelfDrive';
  }, [remote]);
  // Nothing to switch to and nothing set up: stay out of the way (one quiet row).
  const label = remote ? remote.name : (s?.node.name ?? t('Bu makine'));
  const dot = remote ? (remote.online ? 'on' : 'off') : 'self';
  return (
    <>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button className={`machine-bar ${remote ? 'remote' : ''}`} title={remote ? t('Uzak makine: {name}', { name: remote.name }) : t('Makine değiştir')}>
            <Monitor />
            <span className="mb-kicker">{remote ? t('UZAK') : t('MAKİNE')}</span>
            <span className="mb-name">{label}</span>
            <span className={`mb-dot ${dot}`} />
            <ChevronDown className="mb-chev" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className="menu machine-menu" align="start" sideOffset={4} onFocus={() => void load()}>
            <DropdownMenu.Label className="menu-label">{t('Ekranda gösterilen makine')}</DropdownMenu.Label>
            <DropdownMenu.Item className="menu-item" onSelect={() => machine && switchMachine(null)}>
              {!machine ? <Check /> : <span className="menu-ico" />}
              <span className="mm-name">{s?.node.name ?? t('Bu makine')}</span>
              <span className="mm-tag">{t('bu makine')}</span>
            </DropdownMenu.Item>
            {s?.peers.map((p) => (
              <DropdownMenu.Item key={p.id} className="menu-item" disabled={!p.canReach} onSelect={() => machine !== p.id && switchMachine(p.id)}>
                {machine === p.id ? <Check /> : <span className="menu-ico" />}
                <span className={`mb-dot ${p.online ? 'on' : 'off'}`} />
                <span className="mm-name">{p.name}</span>
                <span className="mm-tag">{!p.canReach ? t('yalnız o bağlanır') : p.online ? VIA_TR[p.via] : t('ulaşılamıyor')}</span>
              </DropdownMenu.Item>
            ))}
            {!s?.peers.length && <div className="menu-note">{t("Henüz eşli makine yok. Başka bilgisayarlardaki SelfDrive'ları buradan tek ekrandan yönetebilirsin.")}</div>}
            <DropdownMenu.Separator className="menu-sep" />
            <DropdownMenu.Item className="menu-item" onSelect={() => setTerms(true)}>
              <SquareTerminal /> {remote ? t('{name}: terminal…', { name: remote.name }) : t('Bu makinede terminal…')}
            </DropdownMenu.Item>
            <DropdownMenu.Item className="menu-item" onSelect={() => setTools(true)}>
              <Wrench /> {remote ? t('{name}: ajan araçları…', { name: remote.name }) : t('Bu makinenin ajan araçları…')}
            </DropdownMenu.Item>
            <DropdownMenu.Item className="menu-item" onSelect={() => setOpen(true)}>
              <Plus /> {t('Makine ekle ve yönet…')}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {machine && remote && !remote.online && (
        <div className="machine-warn">
          {remote.error
            ? tx('<b>{name}</b> şu an ulaşılamıyor: {error}.', { name: remote.name, error: remote.error })
            : tx('<b>{name}</b> şu an ulaşılamıyor.', { name: remote.name })}
          <button onClick={() => switchMachine(null)}>{t('Bu makineye dön')}</button>
        </div>
      )}
      {open && <MachinesModal onClose={() => (setOpen(false), void load())} />}
      {tools && <ToolsModal machineName={label} onClose={() => setTools(false)} />}
      {terms && <TerminalsModal machineName={label} onClose={() => setTerms(false)} />}
    </>
  );
}

/** Over the main area: the remote machine's live connection is down (also on phones, where the sidebar is hidden). */
export function RemoteDown({ online }: { online: boolean }) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!machine || online) return setLate(false);
    const timer = setTimeout(() => setLate(true), 4000);
    return () => clearTimeout(timer);
  }, [online]);
  if (!machine || !late) return null;
  return (
    <div className="remote-down">
      {t('Uzak makineye bağlanılamıyor; ekrandaki bilgiler eski olabilir. Bağlantı gelince kendiliğinden yenilenir.')}
      <button onClick={() => switchMachine(null)}>{t('Bu makineye dön')}</button>
    </div>
  );
}

const left = (ts: number) => {
  const s = Math.max(0, Math.round((ts - Date.now()) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** Machines: this machine (name, switch, addresses), paired machines, add one, let another add this one. */
export function MachinesModal({ onClose }: { onClose: () => void }) {
  const [s, load, setS] = useMesh();
  const confirm = useConfirm();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tab, setTab] = useState<'tailscale' | 'internet'>('tailscale');
  const [found, setFound] = useState<Found[] | null>(null);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [manual, setManual] = useState({ url: '', code: '' });
  const [name, setName] = useState<string | null>(null);
  const [pub, setPub] = useState<string | null>(null);
  const [, tick] = useState(0);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    if (!s?.code) return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [s?.code]);

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setErr(null);
    setBusy(key);
    try {
      await fn();
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(null);
    }
  };
  const saveNode = (patch: Record<string, unknown>) => run('node', async () => setS(await api<MeshState>('PUT', '/mesh/node', patch)));
  const search = () =>
    run('search', async () => {
      const r = await api<{ found: Found[] }>('POST', '/mesh/discover');
      setFound(r.found);
    });
  const pair = (key: string, url: string, code: string, via: Via) =>
    run(key, async () => {
      const r = await api<{ peer: PeerView; oneWay: boolean }>('POST', '/mesh/pair', { url, code, via });
      setDone(
        r.oneWay
          ? t('{name} eklendi. O makine bu makineye ulaşamıyor; yalnızca buradan onu yönetebilirsin.', { name: r.peer.name })
          : t('{name} eklendi. İki makine artık birbirini görebilir.', { name: r.peer.name }),
      );
      setManual({ url: '', code: '' });
      setCodes({});
      setFound((f) => f?.map((x) => (x.id === r.peer.id ? { ...x, paired: true } : x)) ?? f);
      await load();
    });

  if (!s) return <Modal title={t('Makineler')} onClose={onClose} wide>{<div className="muted small">{t('Yükleniyor…')}</div>}</Modal>;
  const n = s.node;
  const ts = s.tailscale;
  const myAddr = s.urls.tailscale ?? s.urls.internet;

  return (
    <Modal title={t('Makineler')} onClose={onClose} wide>
      <div className="mesh">
        <p className="muted small mesh-intro">
          {t(
            'Başka bilgisayarlarda da SelfDrive çalışıyorsa hepsini buradan yönetebilirsin. Her proje kodunun olduğu makinede çalışır; sol üstteki makine seçiciyle ekranı o makineye çevirirsin.',
          )}
        </p>
        {err && <div className="mesh-err">{err}</div>}
        {done && (
          <div className="mesh-ok">
            {done} <button onClick={() => setDone(null)}>{t('Tamam')}</button>
          </div>
        )}

        <section className="mesh-card">
          <h4>{t('Bu makine')}</h4>
          {machine && (
            <div className="small muted">
              {t('Ekranda şu an başka bir makine var; buradaki ayarlar ve liste, önünde oturduğun makineye ({name}) ait.', { name: n.name })}
            </div>
          )}
          <div className="mesh-row">
            <label className="small muted">{t('Adı')}</label>
            <input
              value={name ?? n.name}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => name !== null && name !== n.name && void saveNode({ name }).then(() => setName(null))}
              maxLength={40}
            />
          </div>
          <label className="mesh-switch">
            <span className="sp-switch">
              <input type="checkbox" checked={n.enabled} disabled={busy === 'node'} onChange={(e) => void saveNode({ enabled: e.target.checked })} />
              <span className="sp-switch-ui" />
            </span>
            <span>
              <b>{n.enabled ? t('Makineler arası bağlantı açık') : t('Makineler arası bağlantı kapalı')}</b>
              <span className="small muted">
                {n.enabled
                  ? t('Eşlediğin makineler bu makineyi görebilir ve yönetebilir. Başka kimse bağlanamaz.')
                  : t('Kapalıyken hiçbir makine bu makineye bağlanamaz. Makine eklemek ya da bu makineyi eklemek için aç.')}
              </span>
            </span>
          </label>
          <div className="mesh-addr small">
            <span className="muted">Tailscale</span>
            {!ts.installed ? (
              <span>
                {tx(
                  "kurulu değil — <link>tailscale.com</link>'dan kur (ücretsiz), aynı hesapla tüm makinelerde aç.",
                  {},
                  {
                    link: (c) => (
                      <a href="https://tailscale.com/download" target="_blank" rel="noreferrer">
                        {c}
                      </a>
                    ),
                  },
                )}
              </span>
            ) : !ts.running ? (
              <span className="warn-text">{t("kurulu ama kapalı — menü çubuğundan Tailscale'i aç.")}</span>
            ) : (
              <span>
                {tx('açık · <code>{ip}</code>', { ip: ts.ip ?? '' })}
                {n.enabled
                  ? s.urls.tailscale
                    ? <> · {tx('diğer makineler <code>{url}</code> adresinden ulaşır', { url: s.urls.tailscale })}</>
                    : ` · ${t('dinleyici açılıyor…')}`
                  : ''}
              </span>
            )}
          </div>
          <details className="mesh-net">
            <summary className="small">{t('İnternet adresi (isteğe bağlı)')} {n.publicUrl ? <code>{n.publicUrl}</code> : ''}</summary>
            <div className="small muted">
              {tx(
                'Tailscale kullanmayan bir makine buraya internet üzerinden bağlanacaksa: bu makineye kendi tünelinle (ör. Cloudflare Tunnel) ulaşılan <b>https</b> adresini yaz. Eşleme sırasında karşı makineye bildirilir.',
              )}
            </div>
            <div className="mesh-row">
              <input placeholder="https://selfdrive.ornek.com" value={pub ?? n.publicUrl ?? ''} onChange={(e) => setPub(e.target.value)} />
              <button disabled={pub === null || busy === 'node'} onClick={() => void saveNode({ publicUrl: pub || null }).then(() => setPub(null))}>
                {t('Kaydet')}
              </button>
            </div>
          </details>
        </section>

        <section className="mesh-card">
          <h4>
            {t('Eşli makineler')} <span className="muted">{s.peers.length}</span>
            <span className="spacer" />
            <button className="ghost icon" title={t('Durumları yenile')} onClick={() => void run('check', async () => setS(await api<MeshState>('POST', '/mesh/check')))}>
              <RefreshCw className={busy === 'check' ? 'spin' : ''} />
            </button>
          </h4>
          {!s.peers.length && <div className="muted small">{t('Henüz eşli makine yok. Aşağıdan ekleyebilirsin.')}</div>}
          {s.peers.map((p) => (
            <div key={p.id} className="mesh-peer">
              <span className={`mb-dot ${p.online ? 'on' : 'off'}`} />
              <div className="mp-main">
                <b>{p.name}</b> <span className="chip">{VIA_TR[p.via]}</span>
                <div className="small muted">
                  {p.online ? `${t('çevrimiçi · sürüm {version}', { version: p.version ?? '?' })}${p.build ? ` (${p.build})` : ''}` : (p.error ?? t('ulaşılamıyor'))}
                  {p.url ? ` · ${p.url}` : ` · ${t('bu makineden ulaşılamıyor (yalnızca o buraya bağlanır)')}`}
                </div>
              </div>
              <PeerUpdate peer={p} onDone={() => void api<MeshState>('POST', '/mesh/check').then(setS).catch(() => load())} />
              {p.canReach && (
                <button disabled={machine === p.id} onClick={() => switchMachine(p.id)}>
                  {machine === p.id ? t('Ekranda') : t('Ekrana getir')}
                </button>
              )}
              <button
                className="ghost icon danger"
                title={t('Eşleşmeyi kaldır')}
                onClick={async () => {
                  // GitHub deploy keys this machine gave it (git-URL projects) go too
                  const gr = await api<{ repo: string }[]>('GET', `/mesh/peers/${p.id}/grants`).catch(() => []);
                  const ok = await confirm({
                    title: t('{name} kaldırılsın mı?', { name: p.name }),
                    description: (
                      <>
                        {t('İki makine birbirine bir daha bağlanamaz (karşı tarafa da bildirilir). Projelere dokunulmaz; istersen yeniden eşleyebilirsin.')}
                        {gr.length > 0 && (
                          <>
                            {' '}
                            {tx("Bu makineye verilen GitHub deploy key'leri de kaldırılır: <b>{repos}</b>.", { repos: gr.map((g) => g.repo).join(', ') })}
                          </>
                        )}
                      </>
                    ),
                    confirmLabel: gr.length ? t('Kaldır (anahtarlarla)') : t('Kaldır'),
                    destructive: true,
                  });
                  if (!ok) return;
                  void run('rm', async () => {
                    const r = await api<{ revoked: { repo: string; ok: boolean; error?: string }[] }>('DELETE', `/mesh/peers/${p.id}${gr.length ? '?revoke=1' : ''}`);
                    const bad = r.revoked.filter((x) => !x.ok);
                    if (bad.length) setErr(t("Şu depolarda anahtar kaldırılamadı, GitHub'dan elle sil: {repos}", { repos: bad.map((x) => `${x.repo} (${x.error})`).join(', ') }));
                    await load();
                  });
                }}
              >
                <Trash2 />
              </button>
            </div>
          ))}
        </section>

        <div className="mesh-two">
          <section className="mesh-card">
            <h4>
              <Plus /> {t('Makine ekle')}
            </h4>
            <ol className="small mesh-steps">
              <li>{tx("Diğer makinede SelfDrive'ı aç: sol üstteki makine adı → <b>Makine ekle ve yönet…</b> → <b>Eşleme kodu oluştur</b>.")}</li>
              <li>{t('Burada o makineyi bul ve ekranda gördüğün kodu yaz.')}</li>
            </ol>
            <div className="seg">
              <button className={tab === 'tailscale' ? 'active' : ''} onClick={() => setTab('tailscale')}>
                {t('Tailscale (önerilen)')}
              </button>
              <button className={tab === 'internet' ? 'active' : ''} onClick={() => setTab('internet')}>
                {t('İnternet')}
              </button>
            </div>
            {!n.enabled && <div className="small warn-text">{t('Önce yukarıdan makineler arası bağlantıyı aç.')}</div>}
            {tab === 'tailscale' ? (
              <>
                <button className="with-icon" disabled={!n.enabled || !ts.running || busy === 'search'} onClick={() => void search()}>
                  <Search /> {busy === 'search' ? t('Aranıyor…') : t("Ağdaki SelfDrive'ları bul")}
                </button>
                {!ts.running && n.enabled && <div className="small muted">{t('Tailscale bu makinede açık olmalı.')}</div>}
                {found && !found.length && (
                  <div className="small muted">
                    {t('Bulunamadı. Diğer makinede SelfDrive açık mı, makineler arası bağlantısı açık mı, Tailscale aynı hesapta mı?')}
                  </div>
                )}
                {found?.map((f) => (
                  <div key={f.id} className="mesh-found">
                    <div>
                      <b>{f.name}</b> <span className="small muted">{f.host} · {f.version}</span>
                    </div>
                    {f.paired ? (
                      <span className="small ok-text">{t('eşli')}</span>
                    ) : (
                      <div className="mesh-row">
                        <input
                          className="code-in"
                          placeholder={f.pairing ? t('Kod: {code}', { code: 'ABC-123' }) : t('Önce orada kod oluştur')}
                          value={codes[f.id] ?? ''}
                          onChange={(e) => setCodes({ ...codes, [f.id]: e.target.value.toUpperCase() })}
                        />
                        <button className="primary" disabled={!(codes[f.id] ?? '').trim() || busy === f.id} onClick={() => void pair(f.id, f.url, codes[f.id], 'tailscale')}>
                          {busy === f.id ? t('Eşleniyor…') : t('Eşle')}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                <details className="small">
                  <summary>{t('Listede yoksa adresi elle gir')}</summary>
                  <div className="mesh-row">
                    <input placeholder={t('100.x.y.z ya da makine.tailnet.ts.net')} value={manual.url} onChange={(e) => setManual({ ...manual, url: e.target.value })} />
                    <input className="code-in" placeholder="Kod" value={manual.code} onChange={(e) => setManual({ ...manual, code: e.target.value.toUpperCase() })} />
                    <button className="primary" disabled={!n.enabled || !manual.url || !manual.code || busy === 'manual'} onClick={() => void pair('manual', manual.url, manual.code, 'tailscale')}>
                      {t('Eşle')}
                    </button>
                  </div>
                </details>
              </>
            ) : (
              <>
                <div className="small muted">{t('Diğer makinenin internetten ulaşılan https adresi (onun "İnternet adresi" alanında yazan).')}</div>
                <div className="mesh-row">
                  <input placeholder="https://selfdrive.ornek.com" value={manual.url} onChange={(e) => setManual({ ...manual, url: e.target.value })} />
                  <input className="code-in" placeholder="Kod" value={manual.code} onChange={(e) => setManual({ ...manual, code: e.target.value.toUpperCase() })} />
                  <button className="primary" disabled={!n.enabled || !manual.url || !manual.code || busy === 'manual'} onClick={() => void pair('manual', manual.url, manual.code, 'internet')}>
                    {t('Eşle')}
                  </button>
                </div>
              </>
            )}
          </section>

          <section className="mesh-card">
            <h4>
              <KeyRound /> {t('Bu makineyi başka makineden ekle')}
            </h4>
            {s.code ? (
              <div className="mesh-code">
                <div className="small muted">{t('Diğer makinede bu kodu yaz:')}</div>
                <div className="code-big">{s.code.code}</div>
                <div className="small muted">
                  {t('{time} geçerli · tek kullanımlık · {n} hatalı deneme hakkı', { time: left(s.code.expires), n: s.code.triesLeft })}
                </div>
                {myAddr && (
                  <div className="small">
                    {tx('Listede çıkmazsa adres: <code>{addr}</code>', { addr: myAddr })}
                  </div>
                )}
                <button onClick={() => void run('code', async () => (await api('DELETE', '/mesh/code'), await load()))}>{t('İptal')}</button>
              </div>
            ) : (
              <>
                <div className="small muted">
                  {t('10 dakika geçerli, tek kullanımlık bir kod üretir. Kodu diğer makinede yazınca iki makine eşlenir; kodu bilmeyen kimse eşleyemez.')}
                </div>
                <button
                  className="primary with-icon"
                  disabled={!n.enabled || busy === 'code'}
                  onClick={() => void run('code', async () => (await api('POST', '/mesh/code'), await load()))}
                >
                  <KeyRound /> {t('Eşleme kodu oluştur')}
                </button>
                {n.enabled && !myAddr && (
                  <div className="small warn-text">
                    {t("Bu makineye şu an başka makineden ulaşılamaz: Tailscale'i aç ya da bir internet adresi gir.")}
                  </div>
                )}
              </>
            )}
          </section>
        </div>

        <InstallCard enabled={n.enabled} reachable={!!myAddr} />
      </div>
    </Modal>
  );
}

/** "Güncelle" for an installed paired machine that runs another build than this machine's release. */
function PeerUpdate({ peer, onDone }: { peer: PeerView; onDone: () => void }) {
  const [rel, setRel] = useState<{ version: string; commit: string } | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    void api<{ version: string; commit: string } | null>('GET', '/mesh/release').then(setRel).catch(() => {});
  }, []);
  if (!rel || !peer.online || !peer.canReach || !peer.installed || !peer.build || peer.build === rel.commit) return err ? <span className="small warn-text">{err}</span> : null;
  const go = async () => {
    setErr(null);
    try {
      setStep(t('başlatılıyor'));
      await api('POST', `/mesh/peers/${peer.id}/update`);
      // follow its steps, then wait until it is back with the new build
      for (let i = 0; i < 180; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        const st = await api<{ job: { state: string; step: string; error?: string } | null; build: { commit: string | null } }>('GET', `/mesh/peers/${peer.id}/update`).catch(() => null);
        if (st?.build.commit === rel.commit) {
          setStep(null);
          onDone();
          return;
        }
        if (st?.job?.state === 'error') throw new Error(st.job.error ?? t('olmadı'));
        setStep(st?.job ? st.job.step : t('yeniden başlıyor…'));
      }
      throw new Error(t('makine geri gelmedi; {cmd} ile bak', { cmd: 'selfdrive status' }));
    } catch (e: any) {
      setStep(null);
      setErr(e.message);
    }
  };
  return step ? (
    <span className="small muted">
      <Loader2 className="spin" /> {step}
    </span>
  ) : (
    <button className="with-icon" onClick={() => void go()} title={t('Çalışan: {from} → {to} (bu makinedeki sürüm paketi)', { from: peer.build, to: rel.commit })}>
      <Download /> {t('Güncelle')}
    </button>
  );
}

/** Install SelfDrive on a machine that has none: a one-line command, the bundle comes from this machine. */
function InstallCard({ enabled, reachable }: { enabled: boolean; reachable: boolean }) {
  const [rel, setRel] = useState<{ version: string; commit: string; builtAt: number; targets: string[] } | null | undefined>(undefined);
  const [inv, setInv] = useState<{ command: string; expires: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => {
    void api<typeof rel>('GET', '/mesh/release').then(setRel).catch(() => setRel(null));
  }, []);
  useEffect(() => {
    if (!inv) return;
    const id = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, [inv]);
  const TARGET_TR: Record<string, string> = { darwin: 'macOS', 'linux-x64': 'Linux x64', 'linux-arm64': 'Linux arm64' };
  const expired = inv && inv.expires < Date.now();
  return (
    <section className="mesh-card">
      <h4>
        <Download /> {t('Yeni makineye kur')}
      </h4>
      <div className="small muted">
        {tx(
          "SelfDrive olmayan bir makineye tek komutla kurar. Paket ve Node.js bu makineden / nodejs.org'dan iner ve özetleri doğrulanır; SelfDrive sistem servisi olarak açılır ve kurulum bitince bu makineyle kendiliğinden eşlenir. Linux'ta root ile çalıştırılırsa ajanlar ayrı bir <code>{user}</code> kullanıcısıyla çalışır.",
          { user: 'selfdrive' },
        )}
      </div>
      {rel === undefined ? null : rel ? (
        <div className="small">
          {tx('Hazır sürüm: <b>{version}</b>', { version: rel.version })} <span className="muted">({rel.commit} · {rel.targets.map((x) => TARGET_TR[x] ?? x).join(', ')})</span>
        </div>
      ) : (
        <div className="small warn-text">
          {tx('Bu makinede hazır sürüm paketi yok. SelfDrive klasöründe <code>{cmd}</code> çalıştır (Linux paketleri için Docker gerekir).', { cmd: 'pnpm release' })}
        </div>
      )}
      {err && <div className="mesh-err">{err}</div>}
      {inv && !expired ? (
        <div className="install-cmd">
          <div className="small muted">{t('Yeni makinede bir terminalde çalıştır ({time} geçerli):', { time: left(inv.expires) })}</div>
          <div className="mesh-row">
            <code className="cmd-line">{inv.command}</code>
            <button onClick={() => void navigator.clipboard?.writeText(inv.command).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1500)))}>
              {copied ? t('Kopyalandı') : t('Kopyala')}
            </button>
          </div>
          <div className="small muted">{t('Yeni makine Tailscale ağında olmalı. Bitince "Eşli makineler" listesinde görünür.')}</div>
        </div>
      ) : (
        <button
          className="primary with-icon"
          disabled={!enabled || !reachable || !rel}
          onClick={() =>
            void api<{ command: string; expires: number }>('POST', '/mesh/invite')
              .then((r) => (setErr(null), setInv(r)))
              .catch((e) => setErr(e.message))
          }
        >
          <Download /> {t('Kurulum komutu oluştur')}
        </button>
      )}
    </section>
  );
}
