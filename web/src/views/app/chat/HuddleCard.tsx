import { useHuddle, useJoinHuddle } from '../../../hooks/useHuddles';
import { useHuddleStore } from '../../../stores/huddleStore';
import { useAuthStore } from '../../../stores/authStore';
import ChatIcon from './ChatIcon';

// The "X started a SquadUp" card inside a chat message. Live while the SquadUp
// runs (who's in it, Join), then collapses to a one-line "ended" summary.

function durationLabel(startIso: string, endIso: string | null): string {
  const ms = (endIso ? Date.parse(endIso) : Date.now()) - Date.parse(startIso);
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} hr ${m} min` : `${h} hr`;
}

function Avatar({ name, url, seed }: { name: string; url: string | null; seed: string }) {
  const hue = [...seed].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0);
  return (
    <span
      className="sqc-face"
      style={{ background: url ? undefined : `hsl(${hue} 60% 45%)` }}
      title={name}
    >
      {url ? <img src={url} alt="" /> : name[0]?.toUpperCase()}
    </span>
  );
}

export default function HuddleCard({ huddleId }: { huddleId: string }) {
  const me = useAuthStore((s) => s.user?.id);
  const { data: detail, isLoading } = useHuddle(huddleId);
  const join = useJoinHuddle();
  const session = useHuddleStore((s) => s.session);
  const joinStore = useHuddleStore((s) => s.join);
  const setExpanded = useHuddleStore((s) => s.setExpanded);
  const connecting = useHuddleStore((s) => s.connecting);

  if (isLoading || !detail) {
    return <div className="sqc-endpill">Loading SquadUp…</div>;
  }

  const { huddle, starter, participants } = detail;
  const ended = !!huddle.ended_at;
  const inThisOne = session?.huddleId === huddle.id;
  const starterName = starter?.id === me ? 'You' : starter?.display_name || 'Someone';

  if (ended) {
    return (
      <div className="sqc-endpill">
        <ChatIcon name="headset" size={15} />
        <span>
          SquadUp ended · {durationLabel(huddle.started_at, huddle.ended_at)}
          {huddle.topic ? ` · ${huddle.topic}` : ''}
        </span>
      </div>
    );
  }

  const onJoin = async () => {
    if (inThisOne) {
      setExpanded(true);
      return;
    }
    try {
      const creds = await join.mutateAsync(huddle.id);
      await joinStore(creds);
    } catch {
      /* the dock surfaces connection errors */
    }
  };

  return (
    <div className="sqc-card sqc-huddle">
      <span className="sqc-huddle__icon">
        <ChatIcon name="headset" size={19} />
      </span>
      <div className="sqc-huddle__text">
        <b>
          {starterName} started a SquadUp{huddle.topic ? ` · ${huddle.topic}` : ''}
        </b>
        <small>
          {participants.length ? `${participants.length} in it` : 'Nobody in yet'} · {durationLabel(huddle.started_at, null)}
        </small>
      </div>
      {participants.length > 0 && (
        <span className="sqc-huddle__faces">
          {participants.slice(0, 4).map((p) => (
            <Avatar key={p.identity} name={p.display_name} url={p.avatar_url} seed={p.identity} />
          ))}
          {participants.length > 4 && <small>+{participants.length - 4}</small>}
        </span>
      )}
      <button type="button" onClick={onJoin} disabled={join.isPending || connecting} className="sqc-solidbtn">
        {inThisOne ? 'Open' : join.isPending || connecting ? 'Joining…' : 'Join'}
      </button>
    </div>
  );
}
