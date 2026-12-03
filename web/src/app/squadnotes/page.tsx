import type { Metadata } from 'next';
import NotesWorkspace from './NotesWorkspace';

export const metadata: Metadata = {
  title: 'SquadNotes',
  description: 'Your SquadHub notes and documents',
};

export default function NotesPage() {
  return <NotesWorkspace />;
}
