import type { PageServerLoad } from './$types';
import { createClient } from '@supabase/supabase-js';
import { error, redirect } from '@sveltejs/kit';
import { DEFAULT_CONTENT_TYPE_BY_SLUG } from '$lib/content/types';
import { getHubSeoPolicy } from '$lib/seo/policy';
import { getPublicItemHref } from '$lib/content/routing';

export const ssr = true;

const PAGE_SIZE = 24;
const FETCH_SIZE = 1000;

function applyMultiWordSearch<T>(
  query: T,
  search: string,
  opts?: { includeKeywordsAndOriginalName?: boolean }
) {
  const words = search
    .trim()
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean);

  const clauses = words.flatMap((word) => {
    const escaped = word.replace(/%/g, '\\%').replace(/_/g, '\\_');
    const baseClauses = [
      `title.ilike.%${escaped}%`,
      `description.ilike.%${escaped}%`,
      `caption.ilike.%${escaped}%`,
      `slug.ilike.%${escaped}%`
    ];

    if (opts?.includeKeywordsAndOriginalName) {
      baseClauses.push(`original_name.ilike.%${escaped}%`);
    }

    return baseClauses;
  });

  if (!clauses.length) return query;
  return (query as any).or(clauses.join(','));
}

function matchesAllSearchWords(
  item: {
    title?: string | null;
    description?: string | null;
    caption?: string | null;
    slug?: string | null;
    original_name?: string | null;
  },
  search: string
) {
  const words = search
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean);

  if (!words.length) return true;

  const haystack = [
    item.title,
    item.description,
    item.caption,
    item.slug,
    item.original_name
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  return words.every((word) => haystack.includes(word));
}

export const load: PageServerLoad = async ({ params, url }) => {
  const typeSlug = params.type;
  const typeDef = DEFAULT_CONTENT_TYPE_BY_SLUG.get(typeSlug);

  if (!typeDef) {
    throw error(404, 'Typ nicht gefunden');
  }

  const rawPage = url.searchParams.get('seite');
  const page = rawPage === null ? 1 : Number(rawPage);
  if (!Number.isSafeInteger(page) || page < 1 || page > 1_000_000 ||
      (rawPage !== null && !/^\d+$/.test(rawPage))) throw error(404, 'Seite nicht gefunden');
  if (rawPage !== null && (page === 1 || rawPage !== String(page) || url.searchParams.getAll('seite').length > 1)) {
    const params = new URLSearchParams(url.searchParams);
    if (page === 1) params.delete('seite');
    else params.set('seite', String(page));
    throw redirect(301, url.pathname + (params.toString() ? '?' + params : ''));
  }
  const search = (url.searchParams.get('suche') || '').trim();

  const supabaseUrl = (
    process.env.PUBLIC_SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    import.meta.env.PUBLIC_SUPABASE_URL ||
    import.meta.env.VITE_SUPABASE_URL
  ) as string;
  const supabaseKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.PUBLIC_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    import.meta.env.PUBLIC_SUPABASE_ANON_KEY ||
    import.meta.env.VITE_SUPABASE_ANON_KEY
  ) as string;

  const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false }
  });

  const buildBaseQuery = () => {
    let query = supabase
      .from('items')
      .select('id, slug, title, description, caption, canonical_path, country_slug, state_slug, region_slug, district_slug, municipality_slug, country_name, state_name, region_name, district_name, municipality_name, locality_name, path_512, path_2048, width, height, created_at, starts_at, ends_at, external_url, lat, lon, original_name', search ? {} : { count: 'exact' })
      .eq('type_id', typeDef.id)
      .eq('is_private', false)
      .eq('admin_hidden', false)
      .is('group_root_item_id', null)
      .not('slug', 'is', null);
    if (search) {
      query = applyMultiWordSearch(query, search, {
        includeKeywordsAndOriginalName: typeDef.slug === 'foto'
      });
    }
    return query;
  };

  let rows: any[] = [];
  let totalCount = 0;

  if (search) {
    let from = 0;
    while (true) {
      const dataResult = await buildBaseQuery()
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, from + FETCH_SIZE - 1);

      if (dataResult.error) {
        throw error(500, dataResult.error.message);
      }

      const batch = dataResult.data || [];
      if (batch.length === 0) break;
      rows.push(...batch);
      if (batch.length < FETCH_SIZE) break;
      from += FETCH_SIZE;
    }

    rows = rows.filter((item) => matchesAllSearchWords(item, search));
    totalCount = rows.length;
    rows = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  } else {
    const dataResult = await buildBaseQuery()
      .order('created_at', { ascending: false })
      .order('id')
      .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
    if (dataResult.error?.code === 'PGRST103') throw error(404, 'Seite nicht gefunden');
    if (dataResult.error) throw error(500, dataResult.error.message);
    totalCount = dataResult.count ?? 0;
    if (page > 1 && !dataResult.data?.length) throw error(404, 'Seite nicht gefunden');
    rows = dataResult.data || [];
  }

  const baseItems = rows.map((item) => ({
    id: item.id as string,
    slug: item.slug as string,
    title: (item.title || null) as string | null,
    description: (item.description || null) as string | null,
    caption: (item.caption || null) as string | null,
    canonical_path: (item.canonical_path || null) as string | null,
    path_512: (item.path_512 || null) as string | null,
    path_2048: (item.path_2048 || null) as string | null,
    width: (item.width || null) as number | null,
    height: (item.height || null) as number | null,
    created_at: (item.created_at || null) as string | null,
    starts_at: (item.starts_at || null) as string | null,
    ends_at: (item.ends_at || null) as string | null,
    external_url: (item.external_url || null) as string | null,
    lat: (item.lat || null) as number | null,
    lon: (item.lon || null) as number | null,
    original_name: (item.original_name || null) as string | null,
    country_slug: (item.country_slug || null) as string | null,
    state_slug: (item.state_slug || null) as string | null,
    region_slug: (item.region_slug || null) as string | null,
    district_slug: (item.district_slug || null) as string | null,
    municipality_slug: (item.municipality_slug || null) as string | null,
    country_name: (item.country_name || null) as string | null,
    state_name: (item.state_name || null) as string | null,
    region_name: (item.region_name || null) as string | null,
    district_name: (item.district_name || null) as string | null,
    municipality_name: (item.municipality_name || null) as string | null,
    locality_name: (item.locality_name || null) as string | null,
    child_count: 0
  }));

  /** Foto: Varianten (+N-Thumbnails) erst im Browser nachladen — spart eine blockierende items-Query im SSR. */
  let items = baseItems;

  items = items.map((item) => ({
    ...item,
    canonical_path: getPublicItemHref(item)
  }));

  const totalPages = Math.ceil(totalCount / PAGE_SIZE);
  const seoPolicy = getHubSeoPolicy({
    basePath: `/${typeDef.slug}`,
    page,
    searchParams: url.searchParams,
    indexPagination: typeDef.slug === 'foto',
    hasSearch: !!search
  });

  return {
    typeDef: {
      id: typeDef.id,
      name: typeDef.name,
      slug: typeDef.slug,
      description: typeDef.description
    },
    items,
    page,
    search,
    totalPages,
    totalCount,
    pageSize: PAGE_SIZE,
    seoPolicy
  };
};
