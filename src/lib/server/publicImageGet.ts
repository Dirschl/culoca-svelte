import { readPicture, photoTag } from '$lib/server/webPictureStore';
/**
 * Öffentliche Bild-Auslieferung (privater Blob-Speicher → Browser)
 *
 * | Modus              | URL / Verwendung                         | X-Robots-Tag (Bild) |
 * |--------------------|------------------------------------------|----------------------|
 * | indexable          | /images/{slug}-2048… (Hauptbild)         | index, max-image-preview:large |
 * | embed_noimageindex | /images/{slug}-512…, /images/similar/…   | noimageindex (nur dieses Token) |
 * | (legacy)           | ?context=similar auf /images/…           | noimageindex         |
 *
 * HTML-Item-Links bleiben normal crawlbar; nur die Bild-Response trägt noimageindex.
 * ETag enthält ix|ni, damit CDN/304 nicht die falsche Robot-Variante cacht.
 *
 * Mini-Thumbs: /images/embed/images-64/… und /images/embed/images-512/… (separate Datei, noimageindex).
 *
 * Fazit: Nur /images/{slug}-2048… bleibt explizit indexierbar; 512er, Similar und Embed-Proxys liefern
 * noimageindex, damit Google Bilder ein klares Hauptmotiv pro Item-URL sieht.
 */
import type { RequestEvent } from '@sveltejs/kit';
import { supabase } from '$lib/supabaseClient';
import { supabaseAdmin } from '$lib/supabaseAdmin';

const dbForPublicImages = supabaseAdmin ?? supabase;

const PUBLIC_IMAGE_CACHE_CONTROL =
	'public, max-age=300, s-maxage=86400, stale-while-revalidate=3600';

export type PublicImageRobotMode = 'indexable' | 'embed_noimageindex';

/**
 * Shared handler for /images/... and /images/similar/...
 * embed_noimageindex: Thumbnails in „Ähnliche Motive“ — nicht in Google Bildersuche
 * dem Host-Item zuordnen (X-Robots-Tag + eigener Cache-ETag).
 */
export async function respondPublicImage(
	{ params, url, request }: Pick<RequestEvent, 'params' | 'url' | 'request'>,
	robotMode: PublicImageRobotMode
): Promise<Response> {
	const { slug } = params;

	if (!slug) {
		return new Response('Missing slug', {
			status: 400,
			headers: {
				'Content-Type': 'text/plain',
				'Cache-Control': 'no-store'
			}
		});
	}

	let slugPath = Array.isArray(slug) ? slug.join('/') : slug;
	try {
		slugPath = decodeURIComponent(slugPath.replace(/\+/g, ' '));
	} catch {
		/* keep raw */
	}

	console.log(`🔍 [Images] Request for slug path: ${slugPath} (robotMode=${robotMode})`);

	try {
		let actualSlug = slugPath;
		let requestedExtension = '';
		let requestedSize: '512' | '2048' | null = null;

		const sizeSuffixMatch = slugPath.match(/-(2048|512)\.(jpg|jpeg|webp|png)$/i);
		if (sizeSuffixMatch) {
			requestedSize = sizeSuffixMatch[1] as '512' | '2048';
			requestedExtension = '.' + sizeSuffixMatch[2].toLowerCase();
			actualSlug = slugPath.slice(0, -`-${requestedSize}${requestedExtension}`.length);
		} else {
			const extensionMatch = slugPath.match(/\.(jpg|jpeg|webp|png)$/i);
			if (extensionMatch) {
				requestedExtension = extensionMatch[0].toLowerCase();
				actualSlug = slugPath.slice(0, -requestedExtension.length);
			}
		}

		actualSlug = actualSlug.trim();
		console.log(
			`🔍 [Images] Extracted slug: ${actualSlug}, size: ${requestedSize || 'default'}, extension: ${requestedExtension || 'none'}`
		);

		const { data: rows, error: dbError } = await dbForPublicImages
			.from('items')
			.select(
				'id, type_id, slug, path_2048, path_512, admin_hidden, is_private, created_at, updated_at'
			)
			.eq('slug', actualSlug)
			.limit(1);

		const item = rows?.[0];

		if (dbError || !item) {
			console.error(`❌ [Images] Item not found for slug: ${actualSlug}`, dbError);
			return new Response('Image not found', {
				status: 404,
				headers: {
					'Content-Type': 'text/plain',
					'Cache-Control': 'no-store'
				}
			});
		}

		if (item.is_private || item.admin_hidden) {
			console.error(`❌ [Images] Item is private: ${actualSlug}`);
			return new Response('Image not found', {
				status: 404,
				headers: {
					'Content-Type': 'text/plain',
					'Cache-Control': 'no-store'
				}
			});
		}

		const sizeParam = url.searchParams.get('size');
		if (!requestedSize && (sizeParam === '512' || sizeParam === '2048')) {
			requestedSize = sizeParam;
		}

		const noImageIndex = robotMode === 'embed_noimageindex' || requestedSize === '512';
		const xRobotsTag = noImageIndex ? 'noimageindex' : 'index, follow, max-image-preview:large';

		const size =
			requestedSize === '512' ? (item.path_512 ? 512 : 2048) : item.path_2048 ? 2048 : 512;
		const imagePath = size === 512 ? item.path_512 : item.path_2048;
		if (!imagePath)
			return new Response('Image not found', {
				status: 404,
				headers: { 'Cache-Control': 'no-store' }
			});
		const bucket = 'images-' + size;
		const started = performance.now();
		const imageResponse = await readPicture(item, size);
		if (!imageResponse)
			return new Response('Image unavailable', {
				status: 503,
				headers: { 'Cache-Control': 'no-store', 'Retry-After': '5' }
			});
		const timing = 'blob;dur=' + Math.round(performance.now() - started);
		const finalContentType = imageResponse.headers.get('Content-Type') || 'image/jpeg';
		const fileExtension = imagePath.match(/\.(jpg|jpeg|webp|png)$/i)?.[0] || '.jpg';

		const cacheVersion = item.updated_at || item.created_at || imagePath;
		const robotKey = noImageIndex ? 'ni' : 'ix';
		const etag = `"${actualSlug}-${requestedSize || 'default'}-${bucket}-${imagePath}-${cacheVersion}-${robotKey}"`;

		const ifNoneMatch = request.headers.get('if-none-match');
		if (ifNoneMatch === etag) {
			await imageResponse.body?.cancel();
			return new Response(null, {
				status: 304,
				headers: {
					ETag: etag,
					'Cache-Control': PUBLIC_IMAGE_CACHE_CONTROL,
					'Vercel-Cache-Tag': photoTag(item.id),
					'X-Robots-Tag': xRobotsTag,
					'X-Content-Type-Options': 'nosniff'
				}
			});
		}

		const lastModified = item.updated_at || item.created_at;
		const lastModifiedDate = lastModified ? new Date(lastModified) : new Date();

		const headers = new Headers({
			'Content-Type': finalContentType,
			'Server-Timing': timing,
			'Cache-Control': PUBLIC_IMAGE_CACHE_CONTROL,
			'Vercel-Cache-Tag': photoTag(item.id),
			'Content-Disposition': `inline; filename="${actualSlug}${fileExtension}"`,
			'Access-Control-Allow-Origin': '*',
			ETag: etag,
			'Last-Modified': lastModifiedDate.toUTCString(),
			'X-Robots-Tag': xRobotsTag,
			'X-Content-Type-Options': 'nosniff'
		});

		const length = imageResponse.headers.get('content-length');
		if (length && /^[1-9]\d*$/.test(length) && !imageResponse.headers.has('content-encoding')) {
			headers.set('Content-Length', length);
		}

		// Den ersten Bildblock sofort weitergeben, auch bei leerem CDN-Cache.
		return new Response(imageResponse.body, {
			status: 200,
			headers
		});
	} catch (error) {
		console.error(`❌ [Images] Error serving image for slug ${slug}:`, error);
		return new Response('Image unavailable', {
			status: 503,
			headers: {
				'Content-Type': 'text/plain',
				'Cache-Control': 'no-store'
			}
		});
	}
}
