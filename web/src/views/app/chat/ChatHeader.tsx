import type { Channel, DmConversation } from '@squadhub/shared';
import { ConversationNotificationsButton } from '../../../components/NotificationSettings';
import type { ChatKind } from '../../../stores/workspaceStore';
import HuddleHeaderButton from '../huddles/HuddleHeaderButton';
import ChannelContainerLink from './ChannelContainerLink';
import ChatIcon from './ChatIcon';
import ChatSearch from './ChatSearch';

function avatarGradient(id: string) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
  return `linear-gradient(135deg, hsl(${h} 70% 55%), hsl(${(h + 40) % 360} 65% 45%))`;
}

type Person = { id: string; display_name?: string | null; avatar_url?: string | null };

function Face({ person }: { person?: Person }) {
  return (
    <span
      className="sqc-face"
      title={person?.display_name || ''}
      style={{ background: person?.avatar_url ? undefined : avatarGradient(person?.id || 'x') }}
    >
      {person?.avatar_url ? <img src={person.avatar_url} alt="" /> : (person?.display_name?.[0] || '?').toUpperCase()}
    </span>
  );
}

/** Title bar of the main chat card: who/what this is, then its actions. */
export default function ChatHeader({
  channelId,
  kind,
  channel,
  dm,
  meId,
  online,
  settingsOpen,
  onToggleSettings,
  onOpenContainer,
}: {
  channelId: string;
  kind: ChatKind;
  channel?: Channel;
  dm?: DmConversation | null;
  meId?: string;
  /** Is the other person in a 1:1 DM active right now? */
  online: boolean;
  settingsOpen: boolean;
  onToggleSettings: () => void;
  onOpenContainer: (type: 'space' | 'folder' | 'list', id: string) => void;
}) {
  const isDm = kind === 'dm';
  const people = (dm?.participants || []) as Person[];
  const others = people.filter((p) => p.id !== meId);
  const name = !isDm
    ? channel?.name
    : others.length === 0
      ? 'Note to self'
      : others.length === 1
        ? others[0].display_name
        : `${others[0].display_name} +${others.length - 1}`;
  const oneToOne = isDm && others.length === 1;
  const subtitle = isDm ? (oneToOne ? (online ? 'Active now' : 'Away') : '') : channel?.description || '';

  const title = (
    <>
      {isDm ? (
        <span className="sqc-header__avatar">
          {/* A note-to-self DM has no "others" — show the user's own avatar. */}
          <Face person={others[0] || people[0]} />
          {oneToOne && <span className={`sqc-presence${online ? ' is-online' : ''}`} />}
        </span>
      ) : (
        <span className="sqc-header__hash">#</span>
      )}
      <span className="sqc-header__text">
        <span className="sqc-header__name">
          <span>{name}</span>
          {!isDm && <ChatIcon name="down" size={15} stroke={2.1} />}
        </span>
        {subtitle && <span className="sqc-header__sub">{subtitle}</span>}
      </span>
    </>
  );

  return (
    <div className="sqc-header">
      {isDm ? (
        <div className="sqc-header__title">{title}</div>
      ) : (
        <button
          type="button"
          className="sqc-header__title"
          title={channel?.description || 'Channel details'}
          aria-expanded={settingsOpen}
          onClick={onToggleSettings}
        >
          {title}
        </button>
      )}
      <div className="sqc-header__actions">
        <HuddleHeaderButton channelId={channelId} kind={kind} />
        {!isDm && <ChannelContainerLink channel={channel} onOpen={onOpenContainer} />}
        {isDm && people.length > 0 && (
          <span
            className="sqc-pill sqc-pill--members"
            title={people.map((p) => p.display_name).filter(Boolean).join(', ')}
          >
            <span className="sqc-pill__avatars">
              {people.slice(0, 3).map((p) => <Face key={p.id} person={p} />)}
            </span>
            <span>{people.length}</span>
          </span>
        )}
        <ChatSearch channelId={channelId} kind={kind} />
        <ConversationNotificationsButton
          kind={kind}
          id={channelId}
          title={name || 'Conversation'}
          className="sqc-iconbtn"
        />
        {!isDm && (
          <button
            type="button"
            onClick={onToggleSettings}
            className={`sqc-iconbtn${settingsOpen ? ' is-active' : ''}`}
            title="Settings"
            aria-label="Channel settings"
          >
            <ChatIcon name="dots" />
          </button>
        )}
      </div>
    </div>
  );
}
