'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Workspace } from '@squadhub/shared';
import { useHasHydrated } from '@/hooks/useHasHydrated';
import { useMyMiniApps } from '@/hooks/useMiniApps';
import api from '@/services/api';
import { useAuthStore } from '@/stores/authStore';
import { useNotesStore } from '@/stores/notesStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import NotesDesk from './NotesDesk';
import NotesThemePicker from './NotesThemePicker';
import { readNoteLink } from '@/views/app/notes/noteLink';

export default function NotesWorkspace() {
  const router = useRouter();
  const hydrated = useHasHydrated();
  const authenticated = useAuthStore((state) => state.isAuthenticated);

  useEffect(() => {
    if (hydrated && !authenticated) {
      const destination = window.location.pathname + window.location.search;
      router.replace(`/login?redirect=${encodeURIComponent(destination)}`);
    }
  }, [authenticated, hydrated, router]);

  if (!hydrated || !authenticated) return null;
  return <SignedInNotes />;
}

function SignedInNotes() {
  const queryClient = useQueryClient();
  const apps = useMyMiniApps();
  const workspace = useWorkspaceStore((state) => state.currentWorkspace);
  const selectWorkspace = useWorkspaceStore((state) => state.setWorkspace);
  const activeNote = useNotesStore((state) => state.activeNoteId);
  const logout = useAuthStore((state) => state.logout);
  const workspaces = useQuery({
    queryKey: ['workspaces'],
    queryFn: async ({ signal }) => (await api.get<{ data: (Workspace & { my_role?: string })[] }>(
      '/workspaces', { signal, timeout: 15_000 },
    )).data,
  });
  const available = workspaces.data?.data;
  const selected = available?.find((item) => item.id === workspace?.id) ?? available?.[0];

  useEffect(() => {
    if (selected && workspace !== selected) selectWorkspace(selected);
  }, [selectWorkspace, selected, workspace]);

  useEffect(() => {
    const openLinkedNote = () => useNotesStore.getState().setActiveNote(readNoteLink(window.location.search, 'note'));
    openLinkedNote();
    window.addEventListener('popstate', openLinkedNote);
    const unsubscribe = useNotesStore.subscribe((state, previous) => {
      if (state.activeNoteId === previous.activeNoteId) return;
      const url = new URL(window.location.href);
      if (state.activeNoteId) url.searchParams.set('note', state.activeNoteId);
      else url.searchParams.delete('note');
      window.history.replaceState(window.history.state, '', url);
    });
    return () => {
      unsubscribe();
      window.removeEventListener('popstate', openLinkedNote);
    };
  }, []);

  const hubHref = activeNote ? `/app?open_note=${encodeURIComponent(activeNote)}` : '/app';
  const hasAccess = apps.data?.some((app) => app.slug === 'squad-notes');

  return (
    <main className="sh-notes-app sn-app flex h-dvh flex-col overflow-hidden">
      <header className="sh-notes-app__header sn-mobile-header flex shrink-0 items-center justify-between gap-2 px-2.5 py-2 text-[12.5px]">
        <div className="flex min-w-0 items-center gap-3">
          <span className="sh-note-app-mark" aria-hidden="true">S</span>
          <h1 className="truncate text-[13px] font-semibold tracking-tight">SquadNotes</h1>
          {available && available.length > 1 && selected && (
            <select
              aria-label="Workspace"
              value={selected.id}
              className="min-w-0 rounded-md border border-[var(--sh-hair)] bg-surface px-2 py-1 text-sm"
              onChange={(event) => {
                const next = available.find((item) => item.id === event.target.value);
                if (!next) return;
                useNotesStore.getState().setActiveNote(null);
                selectWorkspace(next);
              }}
            >
              {available.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2 text-sm">
          <NotesThemePicker className="sn-theme--header" />
          <a href={hubHref} target="_blank" rel="noopener noreferrer" className="sh-notes-hub-link">SquadHub <span aria-hidden="true">↗</span></a>
          <button
            type="button"
            className="text-[var(--sh-ink-3)] hover:underline"
            onClick={() => {
              queryClient.clear();
              logout();
            }}
          >Sign out</button>
        </div>
      </header>
      {apps.isPending || workspaces.isPending ? (
        <p className="m-auto text-sm" role="status">Loading SquadNotes…</p>
      ) : apps.isError || workspaces.isError ? (
        <div className="m-auto text-center">
          <p role="alert">SquadNotes couldn’t load.</p>
          <button type="button" className="mt-3 underline" onClick={() => void Promise.all([apps.refetch(), workspaces.refetch()])}>Try again</button>
        </div>
      ) : !hasAccess || !selected ? (
        <p className="m-auto px-5 text-center text-sm">
          {!hasAccess ? 'Ask your SquadHub administrator for access to SquadNotes.' : 'Join a SquadHub workspace to use SquadNotes.'}
        </p>
      ) : workspace?.id === selected.id ? (
        <NotesDesk
          key={selected.id}
          workspaceId={selected.id}
          workspaceName={selected.name}
          workspaces={available ?? []}
          onSelectWorkspace={(id) => {
            const next = available?.find((item) => item.id === id);
            if (!next) return;
            useNotesStore.getState().setActiveNote(null);
            selectWorkspace(next);
          }}
          hubHref={hubHref}
          onSignOut={() => {
            queryClient.clear();
            logout();
          }}
        />
      ) : null}
    </main>
  );
}
