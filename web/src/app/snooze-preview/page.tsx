import { notFound } from 'next/navigation';
import SnoozePreview from './SnoozePreview';

export const metadata = { title: 'Task Snooze · SquadHub local preview' };

export default function SnoozePreviewPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <SnoozePreview />;
}
