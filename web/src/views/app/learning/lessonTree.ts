import type { LmsAssignment, LmsItem, LmsLesson } from '@squadhub/shared';

// Shared by the Resources reader and the side list beside it.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Lesson = LmsLesson & { blocks?: any[] };
export type ItemFull = LmsItem & { lessons: Lesson[]; category?: { name: string; color: string } | null };
export type AssignmentFull = (LmsAssignment & { completed_lesson_ids: string[] }) | null;

export interface TreeNode { lesson: Lesson; children: TreeNode[]; }

export function buildTree(lessons: Lesson[]): TreeNode[] {
  const byId = new Map<string, TreeNode>();
  for (const l of lessons) byId.set(l.id, { lesson: l, children: [] });
  const roots: TreeNode[] = [];
  for (const node of byId.values()) {
    const parent = node.lesson.parent_lesson_id ? byId.get(node.lesson.parent_lesson_id) : null;
    (parent ? parent.children : roots).push(node);
  }
  const sort = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => a.lesson.position - b.lesson.position);
    nodes.forEach((n) => sort(n.children));
  };
  sort(roots);
  return roots;
}

/** The pages above one page, outermost first. */
export function parentsOf(lessons: Lesson[], id: string | null): Lesson[] {
  const byId = new Map(lessons.map((l) => [l.id, l]));
  const trail: Lesson[] = [];
  let cur = id ? byId.get(id) : undefined;
  while (cur?.parent_lesson_id) {
    const parent = byId.get(cur.parent_lesson_id);
    if (!parent || trail.includes(parent)) break;
    trail.unshift(parent);
    cur = parent;
  }
  return trail;
}

export function childrenOf(lessons: Lesson[], id: string): Lesson[] {
  return lessons.filter((l) => l.parent_lesson_id === id).sort((a, b) => a.position - b.position);
}

/** Plain text out of a Tiptap doc. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function tiptapText(node: any): string {
  if (!node) return '';
  if (typeof node === 'string') return node;
  let out = node.text ? node.text + ' ' : '';
  if (Array.isArray(node.content)) for (const k of node.content) out += tiptapText(k);
  return out;
}

function snippetAround(text: string, q: string): string {
  const i = text.toLowerCase().indexOf(q);
  const s = Math.max(0, i - 36);
  return (s > 0 ? '…' : '') + text.slice(s, i + q.length + 66).trim() + '…';
}

/** Pages whose title or text contains `query` (already lower case). */
export function searchLessons(lessons: Lesson[], query: string) {
  const hits: { lesson: Lesson; snippet?: string; path: string }[] = [];
  for (const lesson of lessons) {
    const path = () => parentsOf(lessons, lesson.id).map((p) => p.title).join(' › ');
    if (lesson.title.toLowerCase().includes(query)) {
      hits.push({ lesson, path: path() });
      continue;
    }
    const body = (lesson.blocks || []).filter((b) => b.type === 'text').map((b) => tiptapText(b.text_content)).join(' ');
    if (body.toLowerCase().includes(query)) hits.push({ lesson, snippet: snippetAround(body, query), path: path() });
  }
  return hits;
}

/** The page a freshly opened item starts on. */
export function firstLesson(item: ItemFull, done: Set<string>): Lesson | undefined {
  if (item.kind === 'course') return item.lessons.find((l) => !done.has(l.id)) ?? item.lessons[0];
  return item.lessons.find((l) => !l.parent_lesson_id) ?? item.lessons[0];
}
