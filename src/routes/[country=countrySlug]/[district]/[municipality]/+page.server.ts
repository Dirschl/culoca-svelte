import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { loadContentPage } from '$lib/content/server';
import { itemLinkHeader } from '$lib/seo/itemHeroImageUrl';

// Der dritte Abschnitt ist bei gleichnamigem Kreis und Ort bereits der Fotoslug.
// Bei alten Ortslinks bleibt der bisherige Verweis auf /region erhalten.
export const load: PageServerLoad = async ({ params, url, depends, setHeaders }) => {
  depends('app:item');
  try {
    const result = await loadContentPage({ slug: params.municipality, requestedPath: url.pathname });
    if (!('redirectTo' in result) && result.canonicalPath === url.pathname) {
      setHeaders({ Link: itemLinkHeader(result.canonicalPath, result.image, result.type?.show_image !== false) });
      return result;
    }
  } catch (e) {
    if (!(e && typeof e === 'object' && 'status' in e && e.status === 404)) throw e;
  }
  throw redirect(301, '/region' + url.pathname + url.search);
};
