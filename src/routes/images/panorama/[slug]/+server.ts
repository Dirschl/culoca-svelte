import { supabaseAdmin } from '$lib/supabaseAdmin';
import { supabase } from '$lib/supabaseClient';
import { readPanoramaSettings } from '$lib/server/panorama';
import { photoTag, readPanorama, isVisible } from '$lib/server/webPictureStore';
const db = supabaseAdmin ?? supabase;

export async function GET({ params }: { params: { slug: string } }) {
	const { data: item, error } = await db
		.from('items')
		.select('id,slug,is_private,admin_hidden,page_settings')
		.eq('slug', params.slug)
		.maybeSingle();
	const panorama = readPanoramaSettings(item?.page_settings);
	if (error || !item || !isVisible(item) || !panorama)
		return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
	const response = await readPanorama(item.id, panorama.path);
	if (!response)
		return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
	response.headers.set('Cache-Control', 'public, max-age=300, s-maxage=86400');
	response.headers.set('Vercel-Cache-Tag', photoTag(item.id));
	response.headers.set('X-Robots-Tag', 'noimageindex');
	response.headers.set('X-Content-Type-Options', 'nosniff');
	response.headers.set('Access-Control-Allow-Origin', '*');
	return response;
}
