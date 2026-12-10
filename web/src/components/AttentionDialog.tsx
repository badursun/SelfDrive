import { useEffect, useState } from 'react';
import { BellRing, Library, Send } from 'lucide-react';
import type { Attention, SkillView } from '../../../server/types.ts';
import { api } from '../api.ts';
import { Markdown, Modal, ModalFooter, timeOf } from './bits.tsx';
import { t } from '../i18n.tsx';

const ROLE: Record<string, string> = { manager: t('Yönetici'), developer: t('Yazılımcı') };

/** An agent cannot go on without you: reason, what it needs, quick options or a free answer. */
export function AttentionDialog({ projectId, projectName, attention, onLater }: { projectId: string; projectName: string; attention: Attention; onLater: () => void }) {
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setText('');
    setPicked(null);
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

  const when = `${projectName} · ${timeOf(attention.createdAt)}`;
  if (attention.action?.type === 'fuse')
    return (
      <Modal title={t('Yönetici durdu: otomatik uyandırma sigortası attı')} subtitle={when} icon={<BellRing />} tone="warn" size="md" onClose={onLater}>
        <div className="attention">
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
        </div>
        <ModalFooter>
          <button onClick={onLater}>{t('Sonra')}</button>
        </ModalFooter>
      </Modal>
    );
  if (attention.action?.type === 'skills') return <SkillApproval projectId={projectId} projectName={projectName} attention={attention} onLater={onLater} />;

  // A picked option, a free reply, or both (the reply then goes along as a note).
  const reply = [picked, text.trim()].filter(Boolean).join('\n\n');
  const send = () => reply && void answer(reply);

  return (
    <Modal
      title={t('{role} senden bir şey istiyor', { role: ROLE[attention.role] ?? '' })}
      subtitle={`${when}${attention.auto ? ` · ${t('ajan sebep bildirmeden durduğu için SelfDrive açtı')}` : ''}`}
      icon={<BellRing />}
      tone="warn"
      size="md"
      onClose={onLater}
    >
      <div className="attention">
        <div className="attention-section need">
          <div className="attention-label">{t('Soru')}</div>
          <Markdown text={attention.need} />
        </div>
        {attention.reason && (
          <details className="attention-why">
            <summary>{t('Neden soruyor')}</summary>
            <div className="attention-section">
              <Markdown text={attention.reason} />
            </div>
          </details>
        )}
        {attention.options.length > 0 && (
          <div className="attention-choices" role="radiogroup" aria-label={t('Önerilen cevaplar')}>
            <div className="attention-label">{t('Önerilen cevaplar')}</div>
            {attention.options.map((o, i) => (
              <button
                key={o}
                role="radio"
                aria-checked={picked === o}
                className={`attention-choice ${picked === o ? 'picked' : ''}`}
                disabled={busy}
                onClick={() => setPicked(picked === o ? null : o)}
                onDoubleClick={() => void answer([o, text.trim()].filter(Boolean).join('\n\n'))}
              >
                <span className="ac-mark">{i + 1}</span>
                <span className="ac-text">{o}</span>
              </button>
            ))}
          </div>
        )}
        <div className="attention-free">
          <div className="attention-label">{attention.options.length ? t('Kendi cevabın ya da ek not') : t('Cevabın')}</div>
          <textarea
            rows={3}
            value={text}
            disabled={busy}
            placeholder={attention.options.length ? t('Seçeneklerden biri uymuyorsa buraya yaz; seçenekle birlikte de gönderilebilir') : t('Cevabını yaz')}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
          />
          <span className="prompt-hint">{t('Enter gönderir · Shift+Enter yeni satır')}</span>
        </div>
        {error && <div className="error">{error}</div>}
      </div>
      <ModalFooter
        start={
          <button className="ghost" onClick={() => answer(null)} disabled={busy} title={t('Uyarıyı kapat, ajana bir şey gönderme')}>
            {t('Yok say')}
          </button>
        }
      >
        <button onClick={onLater} title={t('Şimdilik kapat; soru listede kalır')}>
          {t('Sonra')}
        </button>
        <button className="primary" onClick={send} disabled={busy || !reply} title={t('Cevabı gönder')}>
          <Send /> {t('Gönder')}
        </button>
      </ModalFooter>
    </Modal>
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
    <Modal
      title={t('Yönetici skill önerisi')}
      subtitle={`${projectName} · ${timeOf(attention.createdAt)} · ${t('onaylarsan ajanlar mevcut turlarını bitirince kullanmaya başlar')}`}
      icon={<Library />}
      tone="warn"
      size="md"
      onClose={onLater}
    >
      <div className="attention">
        <ul className="sa-list">
          {act.enable.map((x) => (
            <Row key={`e-${x.id}`} x={x} on />
          ))}
          {act.disable.map((x) => (
            <Row key={`d-${x.id}`} x={x} on={false} />
          ))}
        </ul>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('Not (isteğe bağlı) — yöneticiye iletilir')} />
      </div>
      <ModalFooter
        start={
          <button className="ghost" onClick={onLater} disabled={busy}>
            {t('Sonra')}
          </button>
        }
      >
        <button className="danger" onClick={() => decide(false)} disabled={busy}>
          {t('Reddet')}
        </button>
        <button className="primary" onClick={() => decide(true)} disabled={busy}>
          {t('Onayla')}
        </button>
      </ModalFooter>
    </Modal>
  );
}
