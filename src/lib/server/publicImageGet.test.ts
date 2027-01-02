import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { get } from '@vercel/blob';
import { respondPublicImage } from './publicImageGet';
import { itemLinkHeader } from '$lib/seo/itemHeroImageUrl';

vi.mock('@vercel/blob', () => ({ get: vi.fn(), put: vi.fn(), del: vi.fn(), list: vi.fn() }));
const db = vi.hoisted(() => ({ limit: vi.fn() }));
vi.mock('$lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('$lib/supabaseAdmin', () => ({
	supabaseAdmin: { from: () => ({ select: () => ({ eq: () => db }) }) }
}));

const id = 'fbaa65c4-8d94-4919-9122-f13d7ab03cdf';
const item = {
	id,
	slug: 'baum',
	path_2048: id + '.jpg',
	path_512: id + '.jpg',
	updated_at: '2026-03-04',
	type_id: 1,
	is_private: false,
	admin_hidden: false
};
function blob(source: Response, size: number) {
	return { statusCode: 200, stream: source.body, blob: { size, contentType: 'image/jpeg' } } as any;
}
function request(size = 2048, headers = {}) {
	const slug = 'baum-' + size + '.jpg';
	const url = new URL('https://culoca.com/images/' + slug);
	return respondPublicImage(
		{ params: { slug }, url, request: new Request(url, { headers }) },
		'indexable'
	);
}

beforeEach(() => {
	vi.stubEnv('CULOCA_BLOB_STORE_ID', 'store_test');
	vi.stubEnv('BLOB_READ_WRITE_TOKEN', undefined);
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	vi.mocked(get).mockReset();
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
		vi.mocked(get).mockResolvedValueOnce(blob(source, 4));
		const result = await request();
		expect(result.body).toBe(source.body);
		expect(result.headers.get('x-robots-tag')).toContain('max-image-preview:large');
		expect((await result.arrayBuffer()).byteLength).toBe(4);
	});
	it.each(['is_private', 'admin_hidden'])(
		'rejects %s before fetching from storage',
		async (key) => {
			db.limit.mockResolvedValue({ data: [{ ...item, [key]: true }] });
			const fetch = vi.fn();
			vi.stubGlobal('fetch', fetch);
			const result = await request();
			expect(result.status).toBe(404);
			expect(result.headers.get('cache-control')).toBe('no-store');
			expect(fetch).not.toHaveBeenCalled();
			expect(get).not.toHaveBeenCalled();
		}
	);
	it('keeps the thumbnail separate on conditional requests', async () => {
		db.limit.mockResolvedValue({ data: [item] });
		vi.mocked(get).mockImplementation(async () => blob(new Response('preview'), 7));
		const first = await request(512);
		const result = await request(512, { 'If-None-Match': first.headers.get('etag')! });
		expect(result.status).toBe(304);
		expect(result.headers.get('x-robots-tag')).toBe('noimageindex');
	});
	it.each([512, 2048])('only uses Blob for %s and keeps errors out of cache', async (size) => {
		db.limit.mockResolvedValue({ data: [item] });
		const fallback = vi.fn();
		vi.stubGlobal('fetch', fallback);
		vi.mocked(get)
			.mockResolvedValueOnce(blob(new Response('pixels'), 6))
			.mockRejectedValueOnce(new Error('down'));
		const r = await request(size);
		expect(r.headers.get('server-timing')).toContain('blob;');
		expect(r.headers.get('vercel-cache-tag')).toContain(id);
		expect(r.headers.get('content-length')).toBe('6');
		expect(r.headers.get('x-robots-tag')).toContain(
			size === 512 ? 'noimageindex' : 'max-image-preview:large'
		);
		const unavailable = await request(size);
		expect(unavailable.status).toBe(503);
		expect(unavailable.headers.get('cache-control')).toBe('no-store');
		expect(fallback).not.toHaveBeenCalled();
	});
});
