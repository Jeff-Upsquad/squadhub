import { useEffect, useState, type RefObject } from 'react';

export interface Heading { id: string; text: string; level: number; }

const slug = (text: string, i: number) =>
  `sec-${i}-${text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '').slice(0, 48) || 'section'}`;

/**
 * The headings of the page inside `ref`, and the one being read. The page's own
 * title and the headings of old versions are marked `data-no-outline` /
 * `data-document-history` and left out.
 */
export function usePageOutline(ref: RefObject<HTMLElement | null>, scanKey: string) {
  const [headings, setHeadings] = useState<Heading[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let raf = 0;
    const scan = () => {
      const next = Array.from(root.querySelectorAll<HTMLElement>('h1, h2, h3'))
        .filter((node) => !node.closest('[data-document-history],[data-no-outline]'))
        .map((node, i) => {
          const text = (node.textContent || '').trim();
          if (!node.id) node.id = slug(text, i);
          return { id: node.id, text, level: Number(node.tagName[1]) };
        })
        .filter((h) => h.text);
      setHeadings((prev) => (prev.length === next.length && prev.every((p, i) => p.id === next[i].id && p.text === next[i].text) ? prev : next));
    };
    scan();
    const watch = new MutationObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(scan); });
    watch.observe(root, { childList: true, subtree: true, characterData: true });
    return () => { watch.disconnect(); cancelAnimationFrame(raf); };
  }, [ref, scanKey]);

  useEffect(() => {
    const root = ref.current;
    if (!root || headings.length === 0) return;
    const onScroll = () => {
      const top = root.getBoundingClientRect().top;
      let current = headings[0].id;
      for (const h of headings) {
        const el = document.getElementById(h.id);
        if (!el) continue;
        if (el.getBoundingClientRect().top - top > 88) break;
        current = h.id;
      }
      setActiveId(current);
    };
    onScroll();
    root.addEventListener('scroll', onScroll, { passive: true });
    return () => root.removeEventListener('scroll', onScroll);
  }, [ref, headings]);

  const jumpTo = (id: string) => {
    const root = ref.current;
    const el = document.getElementById(id);
    if (!root || !el) return;
    root.scrollTo({ top: el.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - 16, behavior: 'smooth' });
    setActiveId(id);
  };

  return { headings, activeId, jumpTo };
}
