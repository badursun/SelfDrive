import { useEffect, useRef } from 'react';
import type { TimelineEvent } from '../../../server/types.ts';
import { timeOf } from './bits.tsx';
import {
  AlarmClock,
  Bell,
  Bot,
  CheckCheck,
  ClipboardList,
  Dot,
  FolderKanban,
  Gauge,
  HeartPulse,
  Lightbulb,
  ListChecks,
  Lock,
  MessageCircleQuestion,
  MessageCircleReply,
  Minimize2,
  Monitor,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  TriangleAlert,
  Workflow,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { t } from '../i18n.tsx';

const ICON: Record<string, LucideIcon> = {
  dispatch: Send,
  deliver: Send,
  report: ClipboardList,
  question: MessageCircleQuestion,
  answer: MessageCircleReply,
  btw: Lightbulb,
  wake: AlarmClock,
  heartbeat: HeartPulse,
  task: ListChecks,
  turn: CheckCheck,
  agent: Bot,
  compact: Minimize2,
  trigger: Zap,
  fuse: ShieldAlert,
  approval: Lock,
  dialog: Monitor,
  error: TriangleAlert,
  stderr: TriangleAlert,
  control: SlidersHorizontal,
  subagent: Workflow,
  drive: Gauge,
  project: FolderKanban,
  notice: Bell,
};

export function Timeline({ events }: { events: TimelineEvent[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [events.length]);
  return (
    <div className="timeline" ref={ref}>
      {events.map((e) => (
        <div key={e.id} className={`ev ev-${e.type}`}>
          <span className="muted">{timeOf(e.ts)}</span>
          <span className="ev-icon">{(() => {
            const Icon = ICON[e.type] ?? Dot;
            return <Icon />;
          })()}</span>
          <span className="ev-text">{e.text}</span>
        </div>
      ))}
      {events.length === 0 && <div className="muted center">{t('Henüz olay yok.')}</div>}
    </div>
  );
}
