import { notFound } from 'next/navigation';
import ScreensPreview from './ScreensPreview';

export const metadata = { title: 'Screens · SquadHub preview' };

export default async function ScreensPreviewPage({ searchParams }: { searchParams: Promise<{ s?: string; theme?: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound();
  const { s, theme } = await searchParams;
  return <ScreensPreview screen={s ?? 'inbox'} dark={theme !== 'light'} />;
}
