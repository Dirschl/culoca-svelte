import { requireAdmin } from '$lib/server/authedSupabase';
import type { Handle } from '@sveltejs/kit';
import { GEO_ROUTE_PREFIX } from '$lib/geo/hierarchy';

/** Länder-Kurzcodes: früher Country-Hub unter `/de` statt `/region/de` — nicht Items umleiten. */
const LEGACY_GEO_ROOT_SEGMENTS = new Set(['de', 'at', 'ch', 'lu', 'mc']);

// Alte, bereits veröffentlichte Motiv-URLs bleiben nach redaktionellen Slug-Korrekturen erreichbar.
const LEGACY_ITEM_REDIRECTS = new Map([
	[
		'/foto/rapsfelder-lutbild-arbing-reischach-altoetting-oberbayern-johann-dirschl',
		'/de/altoetting/reischach/rapsfelder-luftbild-arbing-reischach-altoetting-oberbayern-johann-dirschl'
	]
]);

// Ehemalige Ortsseiten nach Korrektur der Gemeindeangaben in den Fotos.
const correctedRegions = new Map([
  ['/region/de/bayern/niederbayern/passau/bad-griebsach', '/region/de/bayern/niederbayern/passau/bad-griesbach'],
  ['/region/de/bayern/niederbayern/passau/vislhofen', '/region/de/bayern/niederbayern/passau/vilshofen'],
  ['/region/de/bayern/niederbayern/rottal-inn/mitterskrichen', '/region/de/bayern/niederbayern/rottal-inn/mitterskirchen'],
  ['/region/de/bayern/niederbayern/rottal-inn/hebertsfellden', '/region/de/bayern/niederbayern/rottal-inn/hebertsfelden'],
  ['/region/de/bayern/niederbayern/rottal-inn/eggenfelden-liachtlberger-wald-pano-dirschl-johann', '/region/de/bayern/niederbayern/rottal-inn/eggenfelden'],
  ['/region/de/bayern/oberbayern/muehldorf-am-inn/polliing', '/region/de/bayern/oberbayern/muehldorf-am-inn/polling'],
  ['/region/at/oberoesterreich/innviertel/ried-im-innkreis/scharding', '/region/at/oberoesterreich/innviertel/ried-im-innkreis/schaerding'],
  ['/region/at/tirol/unterland/kitzbuehel/kossen', '/region/at/tirol/unterland/kitzbuehel/koessen'],
  ['/region/de/bayern/munchen', '/region/de/bayern/oberbayern/muenchen'],
  ['/region/de/bayern/niederbayern/passau/bad-fussing', '/region/de/bayern/niederbayern/passau/bad-fuessing'],
  ['/region/de/bayern/niederbayern/passau/kosslarn', '/region/de/bayern/niederbayern/passau/koesslarn'],
  ['/region/de/bayern/niederbayern/rottal-inn/postmunster', '/region/de/bayern/niederbayern/rottal-inn/postmuenster'],
  ['/region/de/bayern/niederbayern/rottal-inn/schonau', '/region/de/bayern/niederbayern/rottal-inn/schoenau'],
  ['/region/de/bayern/oberbayern/altoetting/altotting', '/region/de/bayern/oberbayern/altoetting'],
  ['/region/de/bayern/oberbayern/altoetting/neuotting', '/region/de/bayern/oberbayern/altoetting/neuoetting'],
  ['/region/de/bayern/oberbayern/altoetting/toging', '/region/de/bayern/oberbayern/altoetting/toeging'],
  ['/region/de/bayern/oberbayern/altoetting/tussling', '/region/de/bayern/oberbayern/altoetting/tuessling'],
  ['/region/de/bayern/oberbayern/altoetting/winhoring', '/region/de/bayern/oberbayern/altoetting/winhoering'],
  ['/region/de/bayern/oberbayern/berchtesgadener-land/schonau', '/region/de/bayern/oberbayern/berchtesgadener-land/schoenau'],
  ['/region/de/bayern/oberbayern/muehldorf-am-inn/muhldorf', '/region/de/bayern/oberbayern/muehldorf-am-inn/muehldorf'],
  ['/region/de/bayern/oberbayern/muehldorf-am-inn/muhldorf-am-inn', '/region/de/bayern/oberbayern/muehldorf-am-inn'],
  ['/region/de/bayern/oberbayern/muenchen/munchen', '/region/de/bayern/oberbayern/muenchen'],
  ['/region/de/mecklenburg-vorpommern/vorpommern-ruegen/rugen', '/region/de/mecklenburg-vorpommern/vorpommern-ruegen/ruegen']
]);

// Die alte Konvertierung hat bei zerlegt gespeicherten Umlauten den zweiten Buchstaben verloren.
const oldPhotoSlugs = new Map([
  ['aussicht-kosslarn-nach-bad-griesbach-passau-niederbayern-johann-dirschl', '/de/passau/koesslarn/aussicht-koesslarn-nach-bad-griesbach-passau-niederbayern-johann-dirschl'],
  ['braukapelle-bad-griesbach-niederbayern-baederdreieck-johann-dirschl', '/de/passau/bad-griesbach/braeukapelle-bad-griesbach-niederbayern-baederdreieck-johann-dirschl-6'],
  ['horesham-weg-kapelle-bildstock-burgkirchen-aoe-oberbayern-johann-dirschl', '/de/altoetting/burgkirchen/hoeresham-weg-kapelle-bildstock-burgkirchen-aoe-oberbayern-johann-dirschl'],
  ['isen-brucke-erharting-muehldorf-oberbayern-inn-salzach-johann-dirschl', '/de/muehldorf-am-inn/erharting/isen-bruecke-erharting-muehldorf-oberbayern-inn-salzach-johann-dirschl'],
  ['krautlsteinbruecke-donau-lindau-niederbayern-johann-dirschl', '/de/passau/kraeutlsteinbruecke-donau-lindau-niederbayern-johann-dirschl'],
  ['luftbild-kosslarn-passau-niederbayern-region-donau-wald-johann-dirschl', '/de/passau/koesslarn/luftbild-koesslarn-passau-niederbayern-region-donau-wald-johann-dirschl'],
  ['luftbild-kosslarn-passau-niederbayern-region-donau-wald-johann-dirschl-2', '/de/passau/koesslarn/luftbild-koesslarn-passau-niederbayern-region-donau-wald-johann-dirschl-2'],
  ['maumuhle-erharting-muehldorf-am-inn-oberbayern-inn-salzach-johann-dirschl', '/de/muehldorf-am-inn/erharting/maumuehle-erharting-muehldorf-am-inn-oberbayern-inn-salzach-johann-dirschl'],
  ['mossling-isen-muehldorf-am-inn-oberbayern-inn-salzach-johann-dirschl', '/de/muehldorf-am-inn/muehldorf/moessling-isen-muehldorf-am-inn-oberbayern-inn-salzach-johann-dirschl'],
  ['mossling-isen-muehldorf-am-inn-oberbayern-inn-salzach-johann-dirschl-2', '/de/muehldorf-am-inn/muehldorf/moessling-isen-muehldorf-am-inn-oberbayern-inn-salzach-johann-dirschl-2'],
  ['papstsaule-am-dorfplatz-marktl-am-inn-papst-benedikt-haus-johann-dirschl', '/de/altoetting/marktl/papstsaeule-am-dorfplatz-marktl-am-inn-papst-benedikt-haus-johann-dirschl']
]);

function correctedPhotoPath(path: string) {
	const image = path.match(/^(\/images\/(?:similar\/)?)([^/]+?)(-(?:2048|512)\.(?:jpg|jpeg|webp|png)|\.(?:jpg|jpeg|webp|png))?$/i);
	if (image) {
		const target = oldPhotoSlugs.get(image[2]);
		if (target) return image[1] + target.split('/').at(-1) + (image[3] || '');
	}
	const page = path.match(/^\/(?:de\/[^/]+(?:\/[^/]+)?|foto|item)\/([^/]+)(\/download)?$/);
	if (!page) return null;
	const target = oldPhotoSlugs.get(page[1]);
	return target ? target + (page[2] || '') : null;
}

// Alte Gebietspfade mit drei Segmenten werden erst nach Prüfung des Fotos umgeleitet.
function legacyGeoRedirectTarget(pathname: string): string | null {
	const parts = pathname.split('/').filter(Boolean);
	if (!parts.length) return null;
	const root = parts[0].toLowerCase();
	if (!LEGACY_GEO_ROOT_SEGMENTS.has(root)) return null;
	if (parts.length === 3 && ['de', 'at', 'ch'].includes(root)) return null;
	if (parts.length >= 4) {
		if (parts[1] === parts[2] && (parts.length === 4 || (parts.length === 5 && parts[4] === 'download'))) {
			return '/' + [root, parts[1], ...parts.slice(3)].join('/');
		}
		return null;
	}
	return `${GEO_ROUTE_PREFIX}/${parts.join('/')}`;
}

export const handle: Handle = async ({ event, resolve }) => {
	const pathname = event.url.pathname;

	// Service-role handlers must be authorized before accessing the admin client.
	if (event.route.id?.startsWith('/api/admin/')) {
		await requireAdmin(event.request);
	}

	// Upload liegt unter /upload (früher /foto/upload)
	if (pathname === '/foto/upload' || pathname.startsWith('/foto/upload/')) {
		const rest = pathname === '/foto/upload' ? '' : pathname.slice('/foto/upload'.length);
		return Response.redirect(new URL(`/upload${rest}${event.url.search}`, event.url.origin), 301);
	}

	// Historische österreichische Fotopfade sowie der alte Bezirksname.
	// „braunau-am-inn“ als Gemeindename bleibt erhalten.
	const austriaPath = pathname
		.replace(/^\/oe?sterreich(?=\/[^/]+\/[^/]+\/[^/]+)/, '/at')
		.replace(/^\/at\/braunau-am-inn\//, '/at/braunau/')
		.replace(/^\/region\/at\/oberoesterreich\/innviertel\/braunau-am-inn(?=\/|$)/,
			'/region/at/oberoesterreich/innviertel/braunau');
	if (austriaPath !== pathname) {
		return Response.redirect(new URL(austriaPath + event.url.search, event.url.origin), 301);
	}

	const correctedItemPath = LEGACY_ITEM_REDIRECTS.get(pathname) ?? correctedRegions.get(pathname) ?? correctedPhotoPath(pathname);
	if (correctedItemPath) {
		return Response.redirect(new URL(`${correctedItemPath}${event.url.search}`, event.url.origin), 301);
	}

	const legacyTarget = legacyGeoRedirectTarget(pathname);
	if (legacyTarget) {
		return Response.redirect(new URL(`${legacyTarget}${event.url.search}`, event.url.origin), 301);
	}

	const response = await resolve(event);

	const path = event.url.pathname;
	if (path.startsWith('/images/similar/') || path.startsWith('/images/embed/')) {
		// Sicherheit gegen “accidental extra tokens”:
		// Für ähnliche/Embed-Thumbnails soll Google-Bildern ausschließlich `noimageindex`
		// als X-Robots-Tag entgegengehalten werden.
		response.headers.set('X-Robots-Tag', 'noimageindex');
	}

	if (event.url.pathname.startsWith('/api/')) {
		// Add robots headers to prevent indexing on API routes.
		response.headers.set('X-Robots-Tag', 'noindex, nofollow, nosnippet, noarchive');
	}

	const contentType = response.headers.get('content-type') || '';
	const isHtmlDocument = contentType.includes('text/html');
	if (isHtmlDocument) {
		// HTML darf lokal gespeichert, muss aber vor Wiederverwendung validiert werden.
		// `no-store` verhinderte bislang auch bedingte Requests mit dem von SvelteKit
		// gelieferten ETag und zwang Crawler bei jedem Besuch zum Volltransfer.
		if (!response.headers.get('cache-control')?.includes('no-store')) {
			response.headers.set('Cache-Control', 'private, no-cache, must-revalidate');
		}
		response.headers.delete('Pragma');
		response.headers.delete('Expires');
	}

	return response;
};
