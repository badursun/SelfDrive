import { useEffect, useState } from 'react';
import { api, disconnect, onUnauthorized, reconnect } from './api.ts';
import { App } from './App.tsx';
import { Gauge } from 'lucide-react';
import { adoptLang, lang, LANGS, setLang, t, tx, type Lang } from './i18n.tsx';

interface Status {
  configured: boolean;
  authenticated: boolean;
  canSetup: boolean;
  uiLanguage: string | null;
}

function LangPicker() {
  return (
    <select className="login-lang" value={lang} onChange={(e) => void setLang(e.target.value as Lang)} aria-label="Language">
      {LANGS.map((l) => (
        <option key={l.id} value={l.id}>
          {l.name}
        </option>
      ))}
    </select>
  );
}

/** Password gate in front of the whole app: first-run setup (only on this Mac), then login. */
export function AuthGate() {
  const [status, setStatus] = useState<Status | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  // the one-time setup code arrives in the link the installer prints (#setup=…, older: #kurulum=…); taken out of the address bar
  const [code, setCode] = useState(() => {
    const h = new URLSearchParams(location.hash.slice(1));
    return h.get('setup') ?? h.get('kurulum') ?? '';
  });
  const [codeFromLink] = useState(() => !!code);
  useEffect(() => {
    if (codeFromLink) history.replaceState(null, '', location.pathname + location.search);
  }, [codeFromLink]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = () =>
    api<Status>('GET', '/auth/status')
      .then((s) => {
        if (s.configured) adoptLang(s.uiLanguage);
        setStatus(s);
      })
      .catch((e) => setError(e.message));

  // Opened inside Telegram (Mini App): Telegram puts its signed launch data in the address's hash.
  const [tgData] = useState(() => new URLSearchParams(location.hash.slice(1)).get('tgWebAppData'));
  useEffect(() => {
    if (!tgData) return;
    document.documentElement.classList.add('in-telegram');
    history.replaceState(null, '', location.pathname + location.search);
  }, [tgData]);
  useEffect(() => {
    if (!tgData || !status || status.authenticated || !status.configured) return;
    api('POST', '/auth/telegram', { initData: tgData })
      .then(() => refresh())
      .catch((e) => setError(e.message));
  }, [tgData, status?.authenticated, status?.configured]);

  useEffect(() => {
    void refresh();
    return onUnauthorized(() => {
      disconnect();
      setStatus((s) => (s ? { ...s, authenticated: false } : s));
    });
  }, []);

  useEffect(() => {
    if (status?.authenticated) reconnect();
  }, [status?.authenticated]);

  if (!status) return <div className="empty">{error ?? t('Yükleniyor…')}</div>;
  if (status.authenticated) return <App />;

  const setup = !status.configured;
  const submit = async () => {
    setError(null);
    if (setup && password !== confirm) return setError(t('Parolalar aynı değil'));
    setBusy(true);
    try {
      await api('POST', setup ? '/auth/setup' : '/auth/login', setup ? { password, code } : { password });
      setPassword('');
      setConfirm('');
      // the first screen's language becomes this SelfDrive's language, the agents' too
      if (setup) return void setLang(lang, { agents: true });
      await refresh();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <form
        className="login-box"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="login-brand">
          <Gauge /> SelfDrive
          <LangPicker />
        </div>
        {setup && !status.canSetup ? (
          <p className="muted">
            {tx("Henüz parola belirlenmemiş. İlk parola güvenlik için yalnızca SelfDrive'ın çalıştığı bilgisayardan, <code>{url}</code> adresiyle belirlenebilir.", {
              url: 'http://127.0.0.1',
            })}
          </p>
        ) : (
          <>
            <p className="muted">{setup ? t('İlk kullanım: SelfDrive için bir parola belirle (en az 8 karakter). Tünelden erişirken de bu parola sorulur.') : t('Parola')}</p>
            <input type="password" autoFocus autoComplete={setup ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={t('Parola')} />
            {setup && (
              <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={t('Parola (tekrar)')} />
            )}
            {setup && !codeFromLink && (
              <>
                <input value={code} onChange={(e) => setCode(e.target.value)} placeholder={t('Kurulum kodu (ABCD-EFGH)')} autoComplete="off" />
                <p className="muted small">
                  {tx(
                    'Kod, kurulumun sonunda bağlantıyla birlikte yazıldı. Yeniden görmek için bu makinede terminalde: <code>{cmd}</code> (kaynaktan çalıştırıyorsan <code>{dev}</code> çıktısında).',
                    { cmd: 'selfdrive setup-link', dev: 'pnpm start' },
                  )}
                </p>
              </>
            )}
            {error && <div className="error">{error}</div>}
            <button className="primary" type="submit" disabled={busy || !password || (setup && !code.trim())}>
              {setup ? t('Parolayı belirle') : t('Giriş')}
            </button>
          </>
        )}
      </form>
    </div>
  );
}
