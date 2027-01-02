import { readPicture } from '$lib/server/webPictureStore';
import { supabase } from '$lib/supabaseClient';
import type { RequestHandler } from '@sveltejs/kit';

const SUPABASE_STORAGE_URL = 'https://caskhmcbvtevdwsolvwk.supabase.co/storage/v1/object/public';

/** Nur Buckets, die als Mini-Thumbnails ohne Bild-Index ausgeliefert werden. */
const ALLOWED_BUCKETS = new Set(['images-64', 'images-512']);

function encodeStorageObjectPath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

/**
 * Proxy für Storage-Thumbnails (64px, 512px) mit X-Robots-Tag: noimageindex.
 * Verhindert, dass direkte Supabase-64px-URLs in Google Bilder mit der Host-Item-Seite verknüpft werden.
 */
export const GET: RequestHandler = async ({ params }) => {
  const bucket = params.bucket || '';
  const keyRaw = params.key || '';

  if (!ALLOWED_BUCKETS.has(bucket)) {
    return new Response('Not found', { status: 404 });
  }

  let objectPath: string;
  try {
    objectPath = decodeURIComponent(keyRaw);
  } catch {
    return new Response('Bad request', { status: 400 });
  }

  if (!objectPath || objectPath.includes('..') || objectPath.startsWith('/')) {
    return new Response('Bad request', { status: 400 });
  }

  const url = `${SUPABASE_STORAGE_URL}/${bucket}/${encodeStorageObjectPath(objectPath)}`;
  try {
    const size = bucket === 'images-64' ? 64 : 512;
    const field = size === 64 ? 'path_64' : 'path_512';
    const uuid = /^([a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})\.(?:jpg|jpeg|webp|png)$/i.exec(objectPath);
    const query = supabase.from('items')
      .select('id, type_id, path_64, path_512, is_private, admin_hidden, updated_at, created_at')
      .eq(field, objectPath);
    if (uuid) query.eq('id', uuid[1]);
    const { data: item, error } = await query.limit(1).maybeSingle();
    if (error || !item || item.is_private || item.admin_hidden) {
      return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }
    const mirror = await readPicture(item, size);
    const upstream = mirror ?? await fetch(url);
    if (!upstream.ok) {
      return new Response('Not found', { status: 404 });
    }
    const length = upstream.headers.get('content-length');
    const contentType = upstream.headers.get('Content-Type') || 'image/jpeg';

    return new Response(upstream.body, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        ...(length && /^[1-9]\d*$/.test(length) && !upstream.headers.has('content-encoding')
          ? { 'Content-Length': length } : {}),
        'Server-Timing': mirror ? 'blob' : 'supabase',
        'Cache-Control': 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400',
        'X-Robots-Tag': 'noimageindex',
        'X-Content-Type-Options': 'nosniff',
        'Access-Control-Allow-Origin': '*'
      }
    });
  } catch {
    return new Response('Bad gateway', { status: 502 });
  }
};
