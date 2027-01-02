import { describe, expect, it, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { handle } from './hooks.server';

vi.mock('$lib/server/authedSupabase', () => ({ requireAdmin: vi.fn() }));

async function documentResponse(path: string, init: RequestInit = {}, response: ResponseInit = {}, data = false) {
	const url = new URL(path, 'https://culoca.com');
	const request = new Request(url, init);
	const event = { url, request, route: { id: path }, locals: {}, isDataRequest: data } as RequestEvent;
	const headers = new Headers(response.headers);
	headers.set('content-type', 'text/html');
	return handle({ event, resolve: async () => new Response('', { ...response, headers }) });
}

describe('Culoca HTML caching', () => {
	it.each(['/', '/region'])('shares only the anonymous overview %s for a short time', async (path) => {
		const { headers } = await documentResponse(path);
		expect(headers.get('vercel-cdn-cache-control')).toContain('s-maxage=60');
		expect(headers.get('cache-control')).toContain('max-age=0');
		expect(headers.get('vary')).toContain('Cookie');
		expect(headers.get('vary')).toContain('Authorization');
	});

	it.each(['/dashboard', '/checkout', '/foto', '/?code=test', '/region?search=test', '/region/de'])(
		'keeps %s private',
		async (path) => {
			const { headers } = await documentResponse(path);
			expect(headers.get('cache-control')).toContain('private');
			expect(headers.has('vercel-cdn-cache-control')).toBe(false);
		}
	);

	it('excludes credentials, data, mutations, errors, cookies and explicit no-store responses', async () => {
		const responses = await Promise.all([
			documentResponse('/', { headers: { authorization: 'Bearer test' } }),
			documentResponse('/', { headers: { cookie: 'session=test' } }),
			documentResponse('/', {}, {}, true),
			documentResponse('/', { method: 'POST' }),
			documentResponse('/', {}, { status: 500 }),
			documentResponse('/', {}, { headers: { 'set-cookie': 'session=test' } }),
			documentResponse('/', {}, { headers: { 'cache-control': 'private, no-store' } })
		]);
		for (const { headers } of responses) {
			expect(headers.has('vercel-cdn-cache-control')).toBe(false);
			expect(headers.get('cache-control')).toContain('private');
		}
		expect(responses.at(-1)?.headers.get('cache-control')).toContain('no-store');
	});
});
