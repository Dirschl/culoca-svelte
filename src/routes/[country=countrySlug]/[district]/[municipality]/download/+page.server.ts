import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { loadContentPage } from '$lib/content/server';

export const load: PageServerLoad = async ({ params, url, depends }) => {
  depends('app:item-download');
  const result = await loadContentPage({
    slug: params.municipality,
    requestedPath: url.pathname,
    skipCanonicalRedirect: true
  });
  if ('redirectTo' in result || result.canonicalPath + '/download' !== url.pathname) {
    throw error(404, 'Item nicht gefunden');
  }
  return result;
};
