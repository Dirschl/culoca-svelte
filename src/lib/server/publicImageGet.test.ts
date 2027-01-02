import { afterEach, describe, expect, it, vi } from 'vitest';
import { respondPublicImage } from './publicImageGet';
import { itemLinkHeader } from '$lib/seo/itemHeroImageUrl';

const db = vi.hoisted(() => ({ limit: vi.fn() }));
vi.mock('$lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('$lib/supabaseAdmin', () => ({
	supabaseAdmin: { from: () => ({ select: () => ({ eq: () => db }) }) }
}));

const item = { id: 'one', slug: 'baum', path_2048: 'baum.jpg', path_512: 'klein.jpg', updated_at: '2026-03-04' };
function request(size = 2048, headers = {}) {
	const slug = 'baum-' + size + '.jpg';
	const url = new URL('https://culoca.com/images/' + slug);
	return respondPublicImage({ params: { slug }, url, request: new Request(url, { headers }) }, 'indexable');
}

afterEach(() => {
	vi.unstubAllGlobals();
	db.limit.mockReset();
});

describe('public photo delivery', () => {
	it('announces exactly one stable main image and keeps the canonical URL', () => {
		expect(itemLinkHeader('/de/passau/baum', item, true)).toBe(
			'<https://culoca.com/images/baum-2048.jpg>; rel=preload; as=image; fetchpriority=high, <https://culoca.com/de/passau/baum>; rel="canonical"'
		);
		expect(itemLinkHeader('/de/passau/baum', item, false)).not.toContain('preload');
	});
	it('returns the original storage stream without buffering the photo', async () => {
		db.limit.mockResolvedValue({ data: [item] });
		const source = new Response(new Uint8Array([255, 216, 255, 217]));
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(source));
		const result = await request();
		expect(result.body).toBe(source.body);
		expect(result.headers.get('x-robots-tag')).toContain('max-image-preview:large');
		expect((await result.arrayBuffer()).byteLength).toBe(4);
	});
	it.each(['is_private','admin_hidden'])('rejects %s before fetching from storage', async key => {
		db.limit.mockResolvedValue({ data: [{ ...item, [key]: true }] });
		const fetch = vi.fn();
		vi.stubGlobal('fetch', fetch);
		const result = await request();
		expect(result.status).toBe(404);
		expect(result.headers.get('cache-control')).toBe('no-store');
		expect(fetch).not.toHaveBeenCalled();
	});
	it('keeps the thumbnail separate on conditional requests', async () => {
		db.limit.mockResolvedValue({ data: [item] });
		vi.stubGlobal('fetch', vi.fn(async () => new Response('preview')));
		const first = await request(512);
		const result = await request(512, { 'If-None-Match': first.headers.get('etag')! });
		expect(result.status).toBe(304);
		expect(result.headers.get('x-robots-tag')).toBe('noimageindex');
	});
});
