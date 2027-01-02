import { SITE_URL, toCanonicalAbsoluteUrl } from '$lib/seo/site';

const IMAGES_BASE = `${SITE_URL}/images`;

/**
 * Stabile CDN-URL des Item-Hauptbildes (2048, sonst 512).
 * Dieselbe URL wird für Preload, sichtbares <img>, OG, JSON-LD und Sitemap verwendet.
 */
export function buildItemHeroCdnImageUrl(item: {
	slug: string | null | undefined;
	path_2048?: string | null;
	path_512?: string | null;
}): string | null {
	const imagePath = item.path_2048 || item.path_512;
	if (!imagePath || !item.slug) return null;
	const extensionMatch = imagePath.match(/\.(jpg|jpeg|webp|png)$/i);
	const fileExtension = extensionMatch ? extensionMatch[0].toLowerCase() : '.jpg';
	const sizeSuffix = '2048';
	return `${IMAGES_BASE}/${item.slug}-${sizeSuffix}${fileExtension}`;
}

/** Das Hauptbild bereits im HTTP-Header ankündigen, bevor das HTML geparst ist. */
export function itemLinkHeader(
	canonical: string,
	image: Parameters<typeof buildItemHeroCdnImageUrl>[0],
	showImage: boolean
) {
	const url = showImage ? buildItemHeroCdnImageUrl(image) : null;
	const link = `<${toCanonicalAbsoluteUrl(canonical)}>; rel="canonical"`;
	return url ? `<${url}>; rel=preload; as=image; fetchpriority=high, ${link}` : link;
}
