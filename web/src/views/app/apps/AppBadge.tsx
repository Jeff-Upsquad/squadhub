import type { AppDef } from '../../../config/apps';
import { useCrmTeamChatUnread } from '../../../hooks/useCrmTeamChat';
import { useTeamChatEmbedStore } from '../../../stores/teamchatEmbedStore';
import { useCardsAttention } from '@/views/admin/useCardsAttention';

// How much is waiting inside an app. Each count is read only by the app that
// has one, so people without that app never ask for it (and never collect a 403).

function Count({ n, title }: { n: number; title: string }) {
  return n > 0 ? <span className="bdg" title={title}>{n > 99 ? '99+' : n}</span> : null;
}

function CardsCount() {
  const { total, parts } = useCardsAttention(true);
  return <Count n={total} title={parts.join(' · ')} />;
}

// SquadCRM shares SquadHub's database, so its count is polled directly.
function CrmChatCount() {
  const { data } = useCrmTeamChatUnread('crm');
  const n = data?.total ?? 0;
  return <Count n={n} title={`${n} unread`} />;
}

// SquadHireCRM lives in its own project; its count arrives from the embed.
function HireChatCount() {
  const n = useTeamChatEmbedStore((s) => s.shcrmUnread);
  return <Count n={n} title={`${n} unread`} />;
}

export default function AppBadge({ app }: { app: AppDef }) {
  if (app.slug === 'leads') return <CardsCount />;
  if (app.slug === 'squadcrm-teamchat') return <CrmChatCount />;
  if (app.slug === 'squadhire-teamchat') return <HireChatCount />;
  return null;
}
