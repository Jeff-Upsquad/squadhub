import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import HomeUnblockedPreview from './HomeUnblockedPreview';

export const metadata: Metadata = {
  title: 'My Home · Unblocked tasks preview',
};

export default function HomeUnblockedPreviewPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <HomeUnblockedPreview />;
}
