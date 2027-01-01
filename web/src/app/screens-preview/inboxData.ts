import type { Notification } from '../../views/app/InboxView';

const PEOPLE = {
  me: { id: 'u-me', display_name: 'Jeff', email: '', avatar_url: null },
  anu: { id: 'u-anu', display_name: 'Anu', email: '', avatar_url: null },
  rahul: { id: 'u-rahul', display_name: 'Rahul', email: '', avatar_url: null },
  meera: { id: 'u-meera', display_name: 'Meera', email: '', avatar_url: null },
};
export type Who = keyof typeof PEOPLE;
export { PEOPLE };

export function ago(days: number, hour: number, minute = 0) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  d.setHours(hour, minute, 0, 0);
  return (days === 0 && d.getTime() > Date.now() ? new Date(Date.now() - 12 * 60_000) : d).toISOString();
}

const row = (
  id: string, by: Who | null, type: Notification['type'], title: string, body: string | null, created_at: string,
  extra: Partial<Notification> = {},
): Notification => ({
  id, user_id: 'u-me', type, title, body, created_at, is_read: false, metadata: {},
  reference_id: id, reference_type: 'other', actor_id: by && PEOPLE[by].id, actor: by && PEOPLE[by], ...extra,
});

export const notifications: Notification[] = [
  row('n1', 'meera', 'message_mention', 'Meera mentioned you in #design', '@Jeff can you check the headline on post 4? The price looks wrong.', new Date(Date.now() - 12 * 60_000).toISOString(),
    { reference_type: 'message', reference_id: 'm3', metadata: { message_id: 'm3', channel_id: 'c-design' } }),
  row('n2', 'anu', 'task_assigned', 'Anu assigned you to January post set', null, ago(0, 9, 40), { reference_type: 'task', reference_id: 't-1', metadata: { task_id: 't-1' } }),
  row('n3', null, 'task_reminder', 'Send GST papers to the accountant', null, ago(0, 9), { reference_type: 'task', reference_id: 't-3', metadata: { task_id: 't-3' } }),
  row('n4', 'rahul', 'dm_received', 'Rahul sent you a message', 'The story templates are ready. Shall I share them with the client?', ago(1, 18, 10),
    { reference_type: 'message', reference_id: 'm5', metadata: { message_id: 'm5', dm_conversation_id: 'd-rahul' } }),
  row('n5', 'rahul', 'task_commented', 'Rahul commented on Landing page copy', 'I have changed the first two lines.', ago(1, 15, 15), { reference_type: 'task', reference_id: 't-2', metadata: { task_id: 't-2' } }),
  row('n6', null, 'sop_flag', 'Client file naming', null, ago(3, 11), {
    metadata: { item_id: 'sop-1', item_title: 'Client file naming', flag_count: 2, flag_threshold: 3, strike_points: 1, monthly_strikes: 0, monthly_points: 0, reason: 'Two files for Client A were saved without the date in the name.' },
  }),
  row('n7', 'meera', 'announcement', 'Office closed on 1 January', 'The office is closed on Friday for New Year. We are back on Monday, 4 January. Please finish client messages by Thursday evening.', ago(3, 10)),
  row('n8', 'anu', 'reaction_added', 'Anu reacted 👍 to your message', 'Fixed it. The new version is in the folder.', ago(8, 9, 26),
    { is_read: true, reference_type: 'message', reference_id: 'm5', metadata: { message_id: 'm5', dm_conversation_id: 'd-anu' } }),
];

const msg = (id: string, by: Who, content: string, created_at: string, conv: object) => ({
  id, content, created_at, type: 'text', file_url: null, parent_message_id: null,
  channel_id: null, dm_conversation_id: null, sender: PEOPLE[by], ...conv,
});

export function threadFor(messageId: string) {
  if (messageId === 'm3') {
    const c = { channel_id: 'c-design' };
    return {
      root: msg('m1', 'anu', 'The January post set is ready for review. Nine creatives, all in one file.', ago(1, 16, 12), c),
      replies: [
        msg('m2', 'rahul', 'Looks good. The colours match the brand sheet now.', ago(1, 16, 52), c),
        msg('m3', 'meera', '@Jeff can you check the headline on post 4? The price looks wrong.', ago(0, 9, 20), c),
      ],
    };
  }
  return { root: msg('m5', 'rahul', 'The story templates are ready. Shall I share them with the client?', ago(1, 18, 10), { dm_conversation_id: 'd-rahul' }), replies: [] };
}
