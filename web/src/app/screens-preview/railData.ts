import { APPS } from '../../config/apps';
import { ago } from './inboxData';

// Sample docs, apps and resources for /screens-preview.

const text = (value: string) => ({ type: 'text', text: value });
const p = (value: string) => ({ type: 'paragraph', content: [text(value)] });
const h = (value: string, level = 2) => ({ type: 'heading', attrs: { level }, content: [text(value)] });
const quote = (value: string) => ({ type: 'blockquote', content: [p(value)] });
const list = (...items: string[]) => ({ type: 'bulletList', content: items.map((i) => ({ type: 'listItem', content: [p(i)] })) });
const doc = (...content: object[]) => ({ type: 'doc', content });

// ── Docs ───────────────────────────────────────────────────────────────────

const page = (id: string, title: string, icon: string | null, extra: object = {}) => ({
  id, title, icon, parent_id: null, root_id: id, folder_id: null, position: 0, owner_id: 'u-me', visibility: 'private', updated_at: ago(1, 10), snippet: '', ...extra,
});
export const notesTree = [
  page('n1', 'Client A brand notes', null, { visibility: 'shared' }),
  page('n1a', 'Colours and type', null, { parent_id: 'n1', root_id: 'n1', visibility: 'shared' }),
  page('n1b', 'Words we use', null, { parent_id: 'n1', root_id: 'n1', position: 1, visibility: 'shared' }),
  page('n2', 'January plan', null, { position: 1 }),
  page('n3', 'Hiring questions', null, { position: 2, owner_id: 'u-anu', visibility: 'shared' }),
  page('n4', 'Ideas', null, { position: 3 }),
];
const noteBody = doc(
  p('What we agreed with the client. Read this before you start a new post.'),
  h('Colours'), list('Deep green for backgrounds', 'Warm white for text', 'One orange accent per post'),
  h('Type'), p('One typeface. Two weights. Never centre more than two lines.'), quote('If it feels crowded, take one thing away.'),
  h('Photos'), p('Real people, daylight, no stock pictures.'),
);
export const noteById = (id: string) => {
  const found = notesTree.find((n) => n.id === id);
  return found && {
    ...found, workspace_id: 'w', cover_url: null, text_size: 'normal', full_width: false, banner: false, content: noteBody,
    created_by: found.owner_id, last_edited_by: 'u-anu', created_at: ago(20, 10), deleted_at: null, access: 'edit',
  };
};
export const noteShares = {
  root_id: 'n1', visibility: 'shared',
  shares: [
    { id: 's1', grantee_type: 'user', grantee_id: 'u-anu', access_level: 'edit', label: 'Anu', avatar_url: null },
    { id: 's2', grantee_type: 'user', grantee_id: 'u-rahul', access_level: 'read', label: 'Rahul', avatar_url: null },
  ],
};

// ── Apps ───────────────────────────────────────────────────────────────────

export const miniApps = APPS.map((a) => ({ id: a.slug, slug: a.slug, name: a.name }));
export const appFavorites = ['daily-checkin', 'meetings', 'time-management', 'cashbook'].map((app_slug) => ({ app_slug }));

// ── Resources ──────────────────────────────────────────────────────────────

const design = { id: 'c1', name: 'Design', color: '#A8658C' };
const accounts = { id: 'c2', name: 'Accounts', color: '#4E8A74' };
const resource = (id: string, title: string, summary: string, extra: object = {}) => ({
  id, title, summary, kind: 'post', track: 'sop', category: null, cover_image_url: null, icon: null, published_at: ago(30, 10), my_access: 'admin', ...extra,
});
const items = {
  basics: resource('r-basics', 'Design basics', 'Five short lessons', { kind: 'course', track: 'learning' }),
  talking: resource('r-talking', 'Talking to clients', 'Calls, updates and feedback', { kind: 'course', track: 'learning' }),
  done: resource('r-done', 'Welcome to the team', 'Start here', { kind: 'course', track: 'learning' }),
  naming: resource('r-naming', 'Client file naming', 'Names and folders for every file', { category: design }),
  approval: resource('r-approval', 'Post approval steps', 'Who checks what before it goes out', { category: design }),
  gst: resource('r-gst', 'Monthly GST closing', 'From invoices to filing', { category: accounts }),
  cash: resource('r-cash', 'Petty cash', 'Small payments and receipts', { category: accounts }),
  holidays: resource('r-holidays', 'Holiday list 2027', 'All offices', { track: 'learning' }),
};
const assigned = (item: { id: string }, status: string, progress_percent: number) => ({ id: `a-${item.id}`, item_id: item.id, item, status, progress_percent, due_date: null });
export const myLearning = [
  assigned(items.basics, 'in_progress', 60), assigned(items.talking, 'not_started', 0), assigned(items.done, 'completed', 100),
  ...[items.naming, items.approval, items.gst, items.cash].map((i) => assigned(i, 'in_progress', 0)),
];
export const sharedWithMe = [{ item: items.holidays, access_level: 'viewer' }];

const lesson = (id: string, title: string, summary: string, position: number, content: object, parent_lesson_id: string | null = null) => ({
  id, title, summary, position, parent_lesson_id, icon: null, blocks: [{ id: `b-${id}`, type: 'text', text_content: content }],
});
const LESSONS: Record<string, object[]> = {
  'r-basics': ['Start with one idea', 'Pick two colours', 'Use one typeface', 'Give it space', 'Check it small'].map((t, i) =>
    lesson(`l${i + 1}`, t, 'Empty space is part of the design.', i, doc(
      h('What to remember'), p('Space tells the eye where to look. Leave more than feels right.'), quote('Double the margin, then look again.'),
      h('Try it'), p('Take a crowded post and move everything 20 pixels in.')))),
  'r-naming': [
    lesson('p1', 'Overview', 'Why names matter.', 0, doc(p('A good name saves a search.'))),
    lesson('p2', 'File names', 'One pattern for every file, so anyone can find it.', 1, doc(
      h('The pattern'), p('Client, then the work, then the date, then the version. Use small letters and a dash between each part.'), quote('client-a-menu-post-2027-01-05-v2'),
      h('Before you share'), p('Check that the version number went up and that the file is in the client’s folder.'))),
    lesson('p3', 'Social posts', 'Sizes in the name.', 0, doc(p('Add the size at the end.')), 'p2'),
    lesson('p4', 'Print work', 'Bleed and paper.', 1, doc(p('Add the paper size.')), 'p2'),
    lesson('p5', 'Folders', 'Where things live.', 2, doc(p('One folder per client.'))),
    lesson('p6', 'Old versions', 'What to keep.', 3, doc(p('Keep the last three.'))),
  ],
};
export const resourceById = (id: string) => {
  const entry = myLearning.find((a) => a.item.id === id);
  const item = entry?.item ?? items.holidays;
  return {
    item: { ...item, lessons: LESSONS[id] ?? [lesson(`x-${id}`, item.id, '', 0, doc(p('A single page.')))] },
    assignment: entry ? { ...entry, completed_lesson_ids: id === 'r-basics' ? ['l1', 'l2', 'l3'] : [] } : null,
  };
};
const task = (task_id: string, title: string, item_id: string, lesson_id: string | null) => ({
  task_id, title, due_date: ago(-1, 10), item_id, scope: lesson_id ? 'lesson' : 'item', lesson_id, section_anchor: null, section_label: null,
});
export const openSopTasks = [
  task('st1', 'Read the new naming rules', 'r-naming', 'p2'), task('st2', 'Check the December invoices', 'r-gst', null), task('st3', 'File the return', 'r-gst', null),
];
export const searchHits = [
  { match_kind: 'page', item_id: 'r-naming', item_kind: 'post', item_track: 'sop', item_title: 'Client file naming', icon: null, lesson_id: 'p2', title: 'File names', path: ['Client file naming'], snippet: null },
  { match_kind: 'text', item_id: 'r-naming', item_kind: 'post', item_track: 'sop', item_title: 'Client file naming', icon: null, lesson_id: 'p5', title: 'Folders', path: ['Client file naming'], snippet: 'One folder per client, with the file inside.' },
];
export const resourceComments = [
  { id: 'cm1', author: { id: 'u-anu', display_name: 'Anu' }, body: 'Can we add an example for reels?', created_at: ago(2, 10), resolved_at: null },
  { id: 'cm2', author: { id: 'u-rahul', display_name: 'Rahul' }, body: 'Fixed the date order.', created_at: ago(5, 10), resolved_at: ago(4, 10) },
];
