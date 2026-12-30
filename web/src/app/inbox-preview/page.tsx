import { notFound } from 'next/navigation';
import InboxPreview from './InboxPreview';

export const metadata = { title: 'Inbox · SquadHub preview' };

export default function InboxPreviewPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <InboxPreview />;
}
