'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Workspace } from '@squadhub/shared';
import { useHasHydrated } from '@/hooks/useHasHydrated';
import { useMyMiniApps } from '@/hooks/useMiniApps';
import { AskHost } from '@/components/qx/ask';
import api from '@/services/api';
import { useAuthStore } from '@/stores/authStore';
import { useNotesStore } from '@/stores/notesStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import NotesDesk from './NotesDesk';
import './desk.css';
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
  const signOut = () => {
    queryClient.clear();
    logout();
  };
  const ready = hasAccess && selected;

  return (
    <div className="sn-app">
      {ready ? workspace?.id === selected.id && (
        <NotesDesk
          key={selected.id}
          account={{
            workspaceId: selected.id,
            workspaceName: selected.name,
            workspaces: available ?? [],
            onSelectWorkspace: (id) => {
              const next = available?.find((item) => item.id === id);
              if (!next) return;
              useNotesStore.getState().setActiveNote(null);
              selectWorkspace(next);
            },
            hubHref,
            onSignOut: signOut,
          }}
        />
      ) : (
        <main className="sn-gate">
          <span className="sn-mark" aria-hidden="true"><span /></span>
          {apps.isPending || workspaces.isPending ? (
            <p role="status">Loading SquadNotes</p>
          ) : apps.isError || workspaces.isError ? (
            <>
              <p role="alert">SquadNotes couldn’t load.</p>
              <button type="button" className="sn-big" onClick={() => void Promise.all([apps.refetch(), workspaces.refetch()])}>Try again</button>
            </>
          ) : (
            <p>{!hasAccess ? 'Ask your SquadHub administrator for access to SquadNotes.' : 'Join a SquadHub workspace to use SquadNotes.'}</p>
          )}
          <button type="button" className="sn-pill" onClick={signOut}>Sign out</button>
        </main>
      )}
      <AskHost />
    </div>
  );
}
