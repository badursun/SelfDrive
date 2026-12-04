import { useState } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import * as Popover from '@radix-ui/react-popover';
import {
  AlarmClock,
  BellRing,
  Check,
  ChevronDown,
  Copy,
  Ellipsis,
  FolderOpen,
  HeartPulse,
  Navigation2,
  Wand2,
  Loader2,
  Pause,
  Power,
  Play,
  ShieldAlert,
  Trash2,
  Zap,
} from 'lucide-react';
import type { Project, ProjectSettings } from '../../../server/types.ts';
import { api } from '../api.ts';
import { Tip, useAlert, useConfirm } from './ui.tsx';

const HEARTBEATS = [0, 5, 10, 15, 30, 60];
const home = (p: string) => p.replace(/^\/Users\/[^/]+/, '~');

/** Browser-style bar: play/pause, the project "address", icon toggles with tooltips, overflow menu. */
export function ProjectToolbar({
  project,
  live,
  hasWork,
  alerts,
  onShowAlerts,
  peek = false,
  onExpandHold,
  onPlan,
}: {
  project: Project;
  live: boolean;
  hasWork: boolean;
  alerts: number;
  onShowAlerts: () => void;
  /** The pause overlay is shrunk ("Göz at"): the address bar carries the pause notice. */
  peek?: boolean;
  onExpandHold?: () => void;
  onPlan?: () => void;
}) {
  const s = project.settings;
  const confirm = useConfirm();
  const alert = useAlert();
  const [copied, setCopied] = useState(false);
  const call = (method: string, path: string, body?: unknown) => api(method, path, body).catch((e) => alert('İşlem yapılamadı', e.message));
  const save = (patch: Partial<ProjectSettings>) => call('PATCH', `/projects/${project.id}`, { settings: { ...s, ...patch } });

  const toggleFullAuto = async () => {
    if (!s.fullAuto) {
      const ok = await confirm({
        title: 'Tam otomatik mod açılsın mı?',
        description: (
          <>
            Ajanlar izin sormadan komut çalıştırır ve dosya değiştirir; başlangıç diyalogları otomatik onaylanır. Board'da iş varken ikisi de boşta kalırsa
            yönetici kendiliğinden uyandırılır. Sen yokken board bitene kadar ilerlemesi için.
          </>
        ),
        confirmLabel: 'Tam otomatiği aç',
        destructive: true,
      });
      if (!ok) return;
    }
    void save({ fullAuto: !s.fullAuto, autopilot: !s.fullAuto ? true : s.autopilot });
  };

  const remove = async () => {
    const ok = await confirm({
      title: `"${project.name}" SelfDrive'dan kaldırılsın mı?`,
      description: (
        <>
          Ajanlar durdurulur; kanban, mesajlar ve geçmiş SelfDrive'dan silinir. Proje klasörüne (<code>{home(project.path)}</code>) ve ajanların kendi
          oturum kayıtlarına dokunulmaz.
        </>
      ),
      confirmLabel: 'Projeyi kaldır',
      destructive: true,
    });
    if (ok) void call('DELETE', `/projects/${project.id}`);
  };

  return (
    <div className="pbar">
      <Tip
        label={live ? 'Kapat' : project.running || hasWork ? 'Aç' : 'Başlat'}
        hint={live ? 'Ajanları kapatır; oturumlar ve bekleyen mesajlar saklanır (geçici durdurma için yanındaki Duraklat)' : 'İki ajanı kayıtlı oturumlarıyla açar; kendiliğinden tur başlatmaz'}
      >
        <button className={`pbar-btn run ${live ? 'live' : ''}`} onClick={() => call('POST', `/projects/${project.id}/${live ? 'pause' : 'run'}`)}>
          {live ? <Power /> : <Play />}
        </button>
      </Tip>

      {live && (
        <Tip
          label={project.hold ? 'Devam et' : 'Duraklat'}
          hint={
            project.hold
              ? 'Ajanlar kaldıkları yerden sürdürür'
              : 'Ajanlar elindeki işi güvenli bir noktada bitirip durur; kapatılmaz. Devam et ile kaldıkları yerden sürer.'
          }
        >
          <button className={`pbar-btn hold ${project.hold ? 'on' : ''}`} onClick={() => call('POST', `/projects/${project.id}/${project.hold ? 'unhold' : 'hold'}`)}>
            {project.hold ? <Play /> : <Pause />}
          </button>
        </Tip>
      )}

      <div className={`pbar-addr-wrap ${project.hold ? 'held' : ''}`}>
      <Tip label={project.path} hint={copied ? 'Kopyalandı' : 'Tıkla: yolu kopyala'}>
        <button
          className="pbar-address"
          onClick={() => {
            void navigator.clipboard?.writeText(project.path);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          <span className={`pbar-dot ${live ? 'on' : ''}`} />
          <b>{project.name}</b>
          <span className="pbar-path">{home(project.path)}</span>
        </button>
      </Tip>
      {project.hold && (
        // The address bar splits in two while the project is paused: right half = the pause notice.
        <div className={`pbar-hold ${project.hold.state} r-${project.hold.reason ?? 'user'}`}>
          {project.hold.state === 'pausing' ? <Loader2 className="spin" /> : <Pause />}
          <span className="pbar-hold-text">
            {project.hold.reason === 'limit'
              ? 'Limit doldu'
              : project.hold.reason === 'memory'
                ? 'Bellek baskısı'
                : project.hold.state === 'pausing'
                  ? 'Duraklatılıyor…'
                  : 'Duraklatıldı'}
            {project.hold.resumeAt
              ? ` · ${new Date(project.hold.resumeAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}'de devam`
              : ` · ${Math.max(1, Math.round((Date.now() - project.hold.since) / 60000))} dk`}
          </span>
          <button className="pbar-hold-go" onClick={() => call('POST', `/projects/${project.id}/unhold`)}>
            <Play /> Devam et
          </button>
          {peek && onExpandHold && (
            <button className="pbar-hold-more" onClick={onExpandHold} title="Duraklatma ekranını büyüt">
              Büyüt
            </button>
          )}
        </div>
      )}
      </div>

      <div className="pbar-group">
        {onPlan && (
          <Tip label="Projelendir" hint="Sihirbaz: ne yapılacak, teknoloji, belgeler ve kanban; sen onaylayınca iş başlar">
            <button data-m="Planla" className={`pbar-btn toggle-btn ${project.planning && project.planning.stage !== 'accepted' ? 'on' : ''}`} onClick={onPlan}>
              <Wand2 />
            </button>
          </Tip>
        )}
        <Tip label={`Otopilot ${s.autopilot ? 'açık' : 'kapalı'}`} hint="Açıkken ajanlar birbirini kendiliğinden uyandırır; kapalıyken yalnızca sen yönetirsin">
          <button data-m="Otopilot" className={`pbar-btn toggle-btn ${s.autopilot ? 'on' : ''}`} onClick={() => save({ autopilot: !s.autopilot })} aria-pressed={s.autopilot}>
            <Navigation2 />
          </button>
        </Tip>
        <Tip label={`Tam otomatik ${s.fullAuto ? 'açık' : 'kapalı'}`} hint="Onaylar otomatik geçilir; board bitene kadar kendi ilerler">
          <button data-m="Tam oto" className={`pbar-btn toggle-btn auto ${s.fullAuto ? 'on' : ''}`} onClick={toggleFullAuto} aria-pressed={s.fullAuto}>
            <Zap />
          </button>
        </Tip>

        <Popover.Root>
          <Tip label="Heartbeat ve sigorta" hint={`Yönetici ${s.heartbeatMin ? `${s.heartbeatMin} dk'da bir` : 'kendiliğinden hiç'} uyanır · sigorta ${s.maxAutoWakes || '∞'}`}>
            <Popover.Trigger asChild>
              <button data-m="Heartbeat" className={`pbar-btn wide ${s.heartbeatMin ? 'on-soft' : ''}`}>
                <HeartPulse />
                <span>{s.heartbeatMin ? `${s.heartbeatMin}dk` : 'kapalı'}</span>
                <ChevronDown className="tiny" />
              </button>
            </Popover.Trigger>
          </Tip>
          <Popover.Portal>
            <Popover.Content className="pop" align="end" sideOffset={6}>
              <div className="pop-label">Heartbeat</div>
              <div className="pop-hint">Yönetici bu aralıkla uyanıp durumu kontrol eder (yalnızca çalışırken).</div>
              <div className="seg-row">
                {[...new Set([...HEARTBEATS, s.heartbeatMin])]
                  .sort((a, b) => a - b)
                  .map((m) => (
                    <button key={m} className={s.heartbeatMin === m ? 'active' : ''} onClick={() => save({ heartbeatMin: m })}>
                      {m ? `${m}dk` : 'kapalı'}
                    </button>
                  ))}
              </div>
              <div className="pop-sep" />
              <div className="pop-label">
                <ShieldAlert /> Sigorta
              </div>
              <div className="pop-hint">Sen yazmadan art arda en fazla kaç otomatik uyandırma. Aşılırsa otopilot durur. 0 = sınırsız.</div>
              <input
                type="number"
                min={0}
                max={1000}
                defaultValue={s.maxAutoWakes}
                onBlur={(e) => save({ maxAutoWakes: Math.max(0, Number(e.target.value) || 0) })}
                onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              />
              <Popover.Arrow className="pop-arrow" />
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>

        <Tip label="Yöneticiyi uyandır" hint="Durumu kontrol edip işi ilerletmesi için bir tur başlatır">
          <button data-m="Uyandır" className="pbar-btn" onClick={() => call('POST', `/projects/${project.id}/agents/manager/wake`)}>
            <AlarmClock />
          </button>
        </Tip>

        {alerts > 0 && (
          <Tip label={`${alerts} ajan seni bekliyor`} hint="Tıkla: uyarıları göster">
            <button data-m="Uyarı" className="pbar-btn bell" onClick={onShowAlerts}>
              <BellRing />
              <span className="pbar-badge">{alerts}</span>
            </button>
          </Tip>
        )}

        <DropdownMenu.Root>
          <Tip label="Diğer">
            <DropdownMenu.Trigger asChild>
              <button data-m="Diğer" className="pbar-btn">
                <Ellipsis />
              </button>
            </DropdownMenu.Trigger>
          </Tip>
          <DropdownMenu.Portal>
            <DropdownMenu.Content className="menu" align="end" sideOffset={6}>
              <DropdownMenu.Item className="menu-item" onSelect={() => call('POST', `/projects/${project.id}/reveal`)}>
                <FolderOpen /> Klasörü Finder'da aç
              </DropdownMenu.Item>
              <DropdownMenu.Item className="menu-item" onSelect={() => void navigator.clipboard?.writeText(project.path)}>
                <Copy /> Yolu kopyala
              </DropdownMenu.Item>
              <DropdownMenu.Separator className="menu-sep" />
              <DropdownMenu.CheckboxItem className="menu-item" checked={s.autopilot} onCheckedChange={(v) => save({ autopilot: !!v })}>
                <span className="menu-check">{s.autopilot && <Check />}</span> Otopilot
              </DropdownMenu.CheckboxItem>
              <DropdownMenu.CheckboxItem className="menu-item" checked={s.fullAuto} onCheckedChange={() => void toggleFullAuto()}>
                <span className="menu-check">{s.fullAuto && <Check />}</span> Tam otomatik
              </DropdownMenu.CheckboxItem>
              <DropdownMenu.Separator className="menu-sep" />
              <DropdownMenu.Item className="menu-item danger" onSelect={() => void remove()}>
                <Trash2 /> Projeyi kaldır…
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
    </div>
  );
}
