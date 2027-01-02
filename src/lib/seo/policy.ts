import { normalizePath } from '$lib/content/routing';

export type SeoPolicy = {
  canonicalPath: string;
  robots: string;
  shouldIndex: boolean;
};

// Echte Folgeseiten erhalten ihre eigene URL. Suche und Filter bleiben bedienbar.
export function getHubSeoPolicy(args: {
  basePath: string;
  page: number;
  hasSearch?: boolean;
  searchParams?: URLSearchParams;
  indexPagination?: boolean;
}): SeoPolicy {
  const page = Math.max(1, args.page || 1);
  const base = normalizePath(args.basePath);
  const params = args.searchParams;
  const filtered = params && (hasTechnicalQueryParams(params, ['seite']) ||
    params.getAll('seite').length > 1 ||
    (params.has('seite') && (page === 1 || params.get('seite') !== String(page))));
  const canonicalPath = page > 1 && !args.hasSearch ? base + '?seite=' + page : base;
  const shouldIndex = !args.hasSearch && !filtered && (page < 3 || !!args.indexPagination);
  return { canonicalPath, robots: shouldIndex ? 'index, follow' : 'noindex, follow', shouldIndex };
}

export function hasTechnicalQueryParams(searchParams: URLSearchParams, allowedKeys: string[] = []): boolean {
  for (const key of searchParams.keys()) {
    if (allowedKeys.includes(key)) continue;
    return true;
  }
  return false;
}

/** Auch ältere Fotos mit wenigen Klicks erreichen, ohne alle Seiten aufzulisten. */
export function listingPages(page: number, total: number) {
  const values = new Set([1, total, page]);
  for (const step of [1, 2, 10, 50]) {
    if (page > step) values.add(page - step);
    if (page + step <= total) values.add(page + step);
  }
  return [...values].sort((a, b) => a - b);
}
