import { useEffect, useState } from 'react';
import { api, disconnect, onUnauthorized, reconnect } from './api.ts';
import { App } from './App.tsx';
import { Gauge } from 'lucide-react';

interface Status {
  configured: boolean;
  authenticated: boolean;
  canSetup: boolean;
}

/** Password gate in front of the whole app: first-run setup (only on this Mac), then login. */
export function AuthGate() {
  const [status, setStatus] = useState<Status | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  // the one-time setup code arrives in the link the installer prints (#kurulum=…); taken out of the address bar
  const [code, setCode] = useState(() => new URLSearchParams(location.hash.slice(1)).get('kurulum') ?? '');
  const [codeFromLink] = useState(() => !!code);
  useEffect(() => {
    if (codeFromLink) history.replaceState(null, '', location.pathname + location.search);
  }, [codeFromLink]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = () =>
    api<Status>('GET', '/auth/status')
      .then(setStatus)
      .catch((e) => setError(e.message));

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

  if (!status) return <div className="empty">{error ?? 'Yükleniyor…'}</div>;
  if (status.authenticated) return <App />;

  const setup = !status.configured;
  const submit = async () => {
    setError(null);
    if (setup && password !== confirm) return setError('Parolalar aynı değil');
    setBusy(true);
    try {
      await api('POST', setup ? '/auth/setup' : '/auth/login', setup ? { password, code } : { password });
      setPassword('');
      setConfirm('');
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
        </div>
        {setup && !status.canSetup ? (
          <p className="muted">
            Henüz parola belirlenmemiş. İlk parola güvenlik için yalnızca SelfDrive'ın çalıştığı bilgisayardan, <code>http://127.0.0.1</code> adresiyle
            belirlenebilir.
          </p>
        ) : (
          <>
            <p className="muted">{setup ? 'İlk kullanım: SelfDrive için bir parola belirle (en az 8 karakter). Tünelden erişirken de bu parola sorulur.' : 'Parola'}</p>
            <input type="password" autoFocus autoComplete={setup ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Parola" />
            {setup && (
              <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Parola (tekrar)" />
            )}
            {setup && !codeFromLink && (
              <>
                <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Kurulum kodu (ABCD-EFGH)" autoComplete="off" />
                <p className="muted small">
                  Kod, kurulumun sonunda bağlantıyla birlikte yazıldı. Yeniden görmek için bu makinede terminalde: <code>selfdrive setup-link</code>{' '}
                  (kaynaktan çalıştırıyorsan <code>pnpm start</code> çıktısında).
                </p>
              </>
            )}
            {error && <div className="error">{error}</div>}
            <button className="primary" type="submit" disabled={busy || !password || (setup && !code.trim())}>
              {setup ? 'Parolayı belirle' : 'Giriş'}
            </button>
          </>
        )}
      </form>
    </div>
  );
}
