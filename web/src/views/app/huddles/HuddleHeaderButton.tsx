'use client';

import { useActiveHuddle, useHuddlesEnabled, useJoinHuddle, useStartHuddle } from '../../../hooks/useHuddles';
import { useHuddleStore } from '../../../stores/huddleStore';
import ChatIcon from '../chat/ChatIcon';
import type { ChatKind } from '../../../stores/workspaceStore';

// Headset button in the chat header. Idle: starts a SquadUp in this
// conversation. While one is live here: a solid "Join · N" pill (or "Open"
// if you're already in it). Hidden entirely when LiveKit isn't configured.
export default function HuddleHeaderButton({ channelId, kind }: { channelId: string; kind: ChatKind }) {
  const { data: enabled } = useHuddlesEnabled();
  const { data: active } = useActiveHuddle(kind, channelId);
  const start = useStartHuddle();
  const join = useJoinHuddle();
  const session = useHuddleStore((s) => s.session);
  const joinStore = useHuddleStore((s) => s.join);
  const setExpanded = useHuddleStore((s) => s.setExpanded);
  const connecting = useHuddleStore((s) => s.connecting);

  if (!enabled) return null;

  const live = active && !active.huddle.ended_at ? active : null;
  const inThisOne = !!live && session?.huddleId === live.huddle.id;
  const busy = start.isPending || join.isPending || connecting;

  const onClick = async () => {
    if (busy) return;
    try {
      if (inThisOne) {
        setExpanded(true);
        return;
      }
      const creds = live ? await join.mutateAsync(live.huddle.id) : await start.mutateAsync({ kind, channelId });
      await joinStore(creds);
    } catch {
      /* dock shows the error */
    }
  };

  if (live) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={busy}
        className="sqc-pill is-solid"
        title={inThisOne ? 'Open the SquadUp' : 'Join the SquadUp'}
      >
        <span className="sqc-live-dot" />
        <span className="sqc-pill__label">
          {inThisOne ? 'In SquadUp' : busy ? 'Joining…' : 'Join SquadUp'}
          {live.participant_count ? ` · ${live.participant_count}` : ''}
        </span>
      </button>
    );
  }

  return (
    <button type="button" onClick={onClick} disabled={busy} className="sqc-pill" title="Start a SquadUp">
      <ChatIcon name="headset" size={16} />
      <span className="sqc-pill__label">{busy ? 'Starting…' : 'SquadUp'}</span>
    </button>
  );
}
