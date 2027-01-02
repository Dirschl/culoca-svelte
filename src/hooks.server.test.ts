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
	it.each(['/', '/region', '/dashboard', '/checkout', '/foto', '/?code=test', '/region?search=test', '/region/de'])(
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

it.each([
  ['/osterreich/braunau-am-inn/st-radegund/kapelle?bild=2', '/at/braunau/st-radegund/kapelle?bild=2'],
  ['/region/at/oberoesterreich/innviertel/braunau-am-inn', '/region/at/oberoesterreich/innviertel/braunau']
])('redirects legacy Austrian URLs once (%s)', async (before, after) => {
  const response = await documentResponse(before);
  expect(response.status).toBe(301);
  expect(response.headers.get('location')).toBe('https://culoca.com' + after);
});

it.each([
  ['/de/passau/passau/dom?bild=2', '/de/passau/dom?bild=2'],
  ['/de/berlin/berlin/tor/download', '/de/berlin/tor/download'],
  ['/de/altoetting/altoetting/brunnen', '/de/altoetting/brunnen']
])('redirects repeated place names once (%s)', async (before, after) => {
  const response = await documentResponse(before);
  expect(response.status).toBe(301);
  expect(response.headers.get('location')).toBe('https://culoca.com' + after);
  expect((await documentResponse(after)).status).toBe(200);
});

it.each([
  ['/region/de/bayern/oberbayern/altoetting/altotting', '/region/de/bayern/oberbayern/altoetting'],
  ['/region/de/bayern/oberbayern/muehldorf-am-inn/muhldorf', '/region/de/bayern/oberbayern/muehldorf-am-inn/muehldorf'],
  ['/images/mossling-isen-muehldorf-am-inn-oberbayern-inn-salzach-johann-dirschl-2048.jpg',
    '/images/moessling-isen-muehldorf-am-inn-oberbayern-inn-salzach-johann-dirschl-2048.jpg'],
  ['/de/passau/kosslarn/aussicht-kosslarn-nach-bad-griesbach-passau-niederbayern-johann-dirschl/download',
    '/de/passau/koesslarn/aussicht-koesslarn-nach-bad-griesbach-passau-niederbayern-johann-dirschl/download']
])('redirects legacy umlauts directly to the target (%s)', async (before, after) => {
  const response = await documentResponse(before);
  expect(response.status).toBe(301);
  expect(response.headers.get('location')).toBe('https://culoca.com' + after);
});
