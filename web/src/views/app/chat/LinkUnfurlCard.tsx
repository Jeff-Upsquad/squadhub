import type { MessageUnfurl } from '@squadhub/shared';

interface Props {
  unfurl: MessageUnfurl;
}

// Link preview card: site, title and description, with an
// optional image thumbnail. Click anywhere → opens the URL in a new tab.
export default function LinkUnfurlCard({ unfurl }: Props) {
  if (!unfurl.title && !unfurl.description && !unfurl.image) return null;

  return (
    <a
      href={unfurl.url}
      target="_blank"
      rel="noopener noreferrer"
      className="sqc-card sqc-linkcard"
    >
      <span className="sqc-linkcard__text">
        {unfurl.site_name && <small>{unfurl.site_name}</small>}
        {unfurl.title && <b>{unfurl.title}</b>}
        {unfurl.description && <span>{unfurl.description}</span>}
      </span>
      {unfurl.image && <img src={unfurl.image} alt="" loading="lazy" />}
    </a>
  );
}
