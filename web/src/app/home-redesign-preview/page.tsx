import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import HomeRedesignPreview from './HomeRedesignPreview';

export const metadata: Metadata = {
  title: 'My Home · Redesign preview',
};

export default function HomeRedesignPreviewPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <HomeRedesignPreview />;
}
