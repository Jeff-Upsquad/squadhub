import { useState } from 'react';
import { useAuthStore } from '../../../stores/authStore';
import { useMeetingEvent, useMeetingActions } from '../../../hooks/useMeetingEvents';
import { openMeetingLink } from '../meetings/meetingUtils';
import MeetingSlotRow from '../meetings/MeetingSlotRow';
import MeetingDetailPanel from '../meetings/MeetingDetailPanel';

const KIND_LABEL: Record<string, string> = { virtual: 'Virtual meeting', in_person: 'In person', event: 'Event' };

// Compact interactive meeting poll rendered inline in a chat message. Shares the
// live meeting state (per-meeting socket room) with the mini-app detail view.
export default function MeetingPollCard({ meetingEventId }: { meetingEventId: string }) {
  const currentUserId = useAuthStore((s) => s.user?.id) || '';
  const { data: detail, isLoading } = useMeetingEvent(meetingEventId);
  const actions = useMeetingActions(meetingEventId);
  const [open, setOpen] = useState(false);

  if (isLoading || !detail) {
    return <div className="sqc-endpill">Loading meeting…</div>;
  }

  const isHost = detail.event.created_by === currentUserId;
  const readOnly = detail.event.status !== 'open';

  return (
    <div className="sqc-card sqc-poll">
      <div className="sqc-poll__head">
        <b>{detail.event.title}</b>
        <small>
          {KIND_LABEL[detail.event.kind] || detail.event.kind} ·{' '}
          {detail.event.status === 'open' ? 'pick a time' : detail.event.status}
        </small>
      </div>

      {detail.event.link_url && detail.event.status === 'confirmed' && (
        <button
          type="button"
          onClick={() => openMeetingLink(detail.event.link_url!, detail.event.title)}
          className="sqc-poll__link sqc-link"
        >
          {detail.event.link_url}
        </button>
      )}

      <div className="sqc-poll__slots">
        {detail.slots.slice(0, 4).map((s) => (
          <MeetingSlotRow
            key={s.slot.id}
            summary={s}
            isHost={isHost}
            readOnly={readOnly}
            confirmed={detail.event.confirmed_slot_id === s.slot.id}
            onVote={(slotId, vote) => actions.vote.mutate({ slotId, vote })}
            onRespond={(slotId, response) => actions.respondSuggestion.mutate({ slotId, response })}
            onConfirm={(slotId) => actions.confirm.mutate(slotId)}
          />
        ))}
      </div>

      <button type="button" onClick={() => setOpen(true)} className="sqc-poll__open">
        Open details{detail.slots.length > 4 ? ` (+${detail.slots.length - 4} more)` : ''}
      </button>

      {open && currentUserId && (
        <MeetingDetailPanel meetingId={meetingEventId} currentUserId={currentUserId} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}
