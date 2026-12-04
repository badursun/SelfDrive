import { useEffect, useState } from 'react';
import { BellRing, Library, Send } from 'lucide-react';
import type { Attention, SkillView } from '../../../server/types.ts';
import { api } from '../api.ts';
import { Markdown, timeOf } from './bits.tsx';
import { t } from '../i18n.tsx';

const ROLE: Record<string, string> = { manager: t('Yönetici'), developer: t('Yazılımcı') };

/** An agent cannot go on without you: reason, what it needs, quick options or a free answer. */
export function AttentionDialog({ projectId, projectName, attention, onLater }: { projectId: string; projectName: string; attention: Attention; onLater: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setText('');
    setError(null);
  }, [attention.id]);

  const answer = async (value: string | null) => {
    setBusy(true);
    try {
      await api('POST', `/projects/${projectId}/attention/${attention.id}`, { answer: value });
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (attention.action?.type === 'fuse')
    return (
      <div className="modal-bg attention-bg" role="alertdialog" aria-modal="true" aria-labelledby={`att-${attention.id}`}>
        <div className="modal wide attention">
          <div className="attention-head">
            <BellRing />
            <div>
              <h3 id={`att-${attention.id}`}>{t('Yönetici durdu: otomatik uyandırma sigortası attı')}</h3>
              <div className="muted small">
                {projectName} · {timeOf(attention.createdAt)}
              </div>
            </div>
          </div>
          <div className="attention-section">
            <Markdown text={attention.reason} />
          </div>
          <div className="attention-options">
            <button className="primary" disabled={busy} onClick={() => answer('continue')} title={t('Sayaç sıfırlanır, otopilot açılır, bekleyen mesajlar yöneticiye teslim edilir')}>
              {t('Devam et (sayacı sıfırla)')}
            </button>
            <button disabled={busy} onClick={() => answer('unlimited')} title={t('Sigorta kapanır (sınırsız otomatik uyandırma); gece çalışması için')}>
              {t('Sınırı kaldır ve devam et')}
            </button>
            <button className="ghost" disabled={busy} onClick={() => answer(null)} title={t("Otopilot kapalı kalır; yönetici sen yazınca ya da Uyandır'a basınca devam eder")}>
              {t('Durmaya devam etsin')}
            </button>
          </div>
          {error && <div className="error">{error}</div>}
          <div className="row end">
            <button onClick={onLater}>{t('Sonra')}</button>
          </div>
        </div>
      </div>
    );
  if (attention.action?.type === 'skills') return <SkillApproval projectId={projectId} projectName={projectName} attention={attention} onLater={onLater} />;

  return (
    <div className="modal-bg attention-bg" role="alertdialog" aria-modal="true" aria-labelledby={`att-${attention.id}`}>
      <div className="modal wide attention">
        <div className="attention-head">
          <BellRing />
          <div>
            <h3 id={`att-${attention.id}`}>{t('{role} senden bir şey istiyor', { role: ROLE[attention.role] ?? '' })}</h3>
            <div className="muted small">
              {projectName} · {timeOf(attention.createdAt)}
              {attention.auto && ` · ${t('ajan sebep bildirmeden durduğu için SelfDrive açtı')}`}
            </div>
          </div>
        </div>
        <div className="attention-section">
          <div className="attention-label">{t('Sebep')}</div>
          <Markdown text={attention.reason} />
        </div>
        <div className="attention-section need">
          <div className="attention-label">{t('İstediği')}</div>
          <Markdown text={attention.need} />
        </div>
        {attention.options.length > 0 && (
          <div className="attention-options">
            {attention.options.map((o) => (
              <button key={o} disabled={busy} onClick={() => answer(o)}>
                {o}
              </button>
            ))}
          </div>
        )}
        <div className="prompt">
          <textarea
            rows={3}
            value={text}
            placeholder={t('Kendi cevabını yaz… (ajana mesaj olarak gider)')}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && text.trim()) {
                e.preventDefault();
                void answer(text.trim());
              }
            }}
          />
          <div className="prompt-toolbar">
            <span className="prompt-hint">{t('Enter gönderir · Shift+Enter yeni satır')}</span>
            <button className="prompt-send" disabled={busy || !text.trim()} onClick={() => answer(text.trim())} title={t('Cevabı gönder')}>
              <Send />
            </button>
          </div>
        </div>
        {error && <div className="error">{error}</div>}
        <div className="row end">
          <button className="ghost" onClick={() => answer(null)} disabled={busy} title={t('Uyarıyı kapat, ajana bir şey gönderme')}>
            {t('Yok say')}
          </button>
          <button onClick={onLater} title={t('Şimdilik gizle; araç çubuğundaki zil ile tekrar açılır')}>
            {t('Sonra')}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The manager proposes skills for the project: approve or reject in one click. */
function SkillApproval({ projectId, projectName, attention, onLater }: { projectId: string; projectName: string; attention: Attention; onLater: () => void }) {
  const act = attention.action as Extract<NonNullable<Attention['action']>, { type: 'skills' }>;
  const [titles, setTitles] = useState<Record<string, { title: string; summary: string }>>({});
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<SkillView[]>('GET', `/projects/${projectId}/skills`)
      .then((list) => setTitles(Object.fromEntries(list.map((s) => [s.id, { title: s.title, summary: s.summary }]))))
      .catch(() => {});
  }, [projectId]);
  const decide = async (approve: boolean) => {
    setBusy(true);
    try {
      await api('POST', `/projects/${projectId}/attention/${attention.id}`, { approve, answer: note.trim() || null });
    } finally {
      setBusy(false);
    }
  };
  const Row = ({ x, on }: { x: { id: string; reason: string }; on: boolean }) => (
    <li className={on ? 'on' : 'off'}>
      <span className="sa-mark">{on ? '+' : '−'}</span>
      <div>
        <b>{titles[x.id]?.title ?? x.id}</b>
        {titles[x.id] && <div className="muted small">{titles[x.id].summary}</div>}
        <div className="sa-reason">{x.reason}</div>
      </div>
    </li>
  );
  return (
    <div className="modal-bg attention-bg" role="alertdialog" aria-modal="true" aria-labelledby={`att-${attention.id}`}>
      <div className="modal wide attention">
        <div className="attention-head">
          <Library />
          <div>
            <h3 id={`att-${attention.id}`}>{t('Yönetici skill önerisi')}</h3>
            <div className="muted small">
              {projectName} · {timeOf(attention.createdAt)} · {t('onaylarsan ajanlar mevcut turlarını bitirince kullanmaya başlar')}
            </div>
          </div>
        </div>
        <ul className="sa-list">
          {act.enable.map((x) => (
            <Row key={`e-${x.id}`} x={x} on />
          ))}
          {act.disable.map((x) => (
            <Row key={`d-${x.id}`} x={x} on={false} />
          ))}
        </ul>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('Not (isteğe bağlı) — yöneticiye iletilir')} />
        <div className="row end">
          <button className="ghost" onClick={onLater} disabled={busy}>
            {t('Sonra')}
          </button>
          <button className="danger" onClick={() => decide(false)} disabled={busy}>
            {t('Reddet')}
          </button>
          <button className="primary" onClick={() => decide(true)} disabled={busy}>
            {t('Onayla')}
          </button>
        </div>
      </div>
    </div>
  );
}
