// Links to a source page only when its address passes the shared rule. Otherwise the name stays readable without a link.
import type { ReactNode } from 'react';
import { webUrl } from '../../shared/url.ts';

export function SourceLink({ url, children }: { url: string; children: ReactNode }) {
  return webUrl(url) ? <a href={url} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>;
}
