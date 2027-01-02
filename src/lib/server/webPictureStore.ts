import { del, get, list, put } from '@vercel/blob';

export const sizes = [64, 512, 2048] as const;
export type Size = (typeof sizes)[number];
export type Photo = {
	id: string;
	is_private: boolean | null;
	admin_hidden: boolean | null;
	updated_at: string | null;
	created_at: string | null;
} & Partial<Record<`path_${Size}`, string | null>>;

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

// First 100 public photos in the Frankfurt pilot. No reads for the control group.
export function enrolled(id: string) {
	return uuid.test(id) && parseInt(id.slice(0, 4), 16) < 0x0608;
}

export function storeId() {
	const id = process.env.CULOCA_BLOB_STORE_ID;
	// Vercel functions supply OIDC through request context. Let the SDK resolve it.
	// Do not let an unrelated static token silently select a different store.
	return process.env.CULOCA_BLOB_DISABLED !== '1' && !process.env.BLOB_READ_WRITE_TOKEN &&
		id && /^store_[a-zA-Z0-9]+$/.test(id) ? id : undefined;
}

// Only the registered, public web variant of this item. Never use an arbitrary
// request path, an original, a guessed alternate extension or another item's key.
export function pictureKey(photo: Photo, size: Size) {
	const path = photo[`path_${size}`];
	const version = photo.updated_at || photo.created_at;
	if (!uuid.test(photo.id) || !sizes.includes(size) || !version ||
		photo.is_private !== false && photo.is_private !== null ||
		photo.admin_hidden !== false && photo.admin_hidden !== null ||
		!path || path.split('.')[0] !== photo.id || !/^[\da-f-]+\.(?:jpg|jpeg|webp|png)$/i.test(path)) return null;
	return `photos/v1/${photo.id}/${version.replace(/[^0-9]/g, '')}/${size}.${path.split('.')[1]}`;
}

export async function readPicture(photo: Photo, size: Size) {
	const id = storeId();
	const key = pictureKey(photo, size);
	if (!id || !key || !enrolled(photo.id)) return null;
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 900);
	try {
		const result = await get(key, { access: 'private', storeId: id, abortSignal: controller.signal });
		if (result?.statusCode !== 200) return null;
		if (!result.blob.size || !result.blob.contentType.startsWith('image/')) {
			await result.stream.cancel();
			return null;
		}
		return new Response(result.stream, { headers: { 'Content-Type': result.blob.contentType } });
	} catch {
		console.warn('[web photos] Blob unavailable, using Supabase', photo.id, size);
		return null;
	} finally {
		clearTimeout(timeout);
	}
}

export async function writePicture(photo: Photo, size: Size, data: Buffer, overwrite = false) {
	const id = storeId();
	const key = pictureKey(photo, size);
	if (!id || !key || !data.length) throw new Error('Invalid web photo or missing Blob connection');
	const ext = key.split('.').pop()!.toLowerCase();
	return put(key, data, {
		storeId: id, access: 'private', addRandomSuffix: false, allowOverwrite: overwrite,
		contentType: 'image/' + (ext === 'jpg' ? 'jpeg' : ext),
		cacheControlMaxAge: 60, abortSignal: AbortSignal.timeout(15000)
	});
}

// DB and Supabase commits are authoritative. The mirror must not turn a successful upload into an error.
export async function mirrorPictures(photo: Photo, variants: Partial<Record<Size, Buffer>>) {
	if (!storeId() || !photo || !enrolled(photo.id)) return;
	await Promise.all(sizes.map(async size => {
		const data = variants[size];
		if (!data || !pictureKey(photo, size)) return;
		try {
			await writePicture(photo, size, data, true);
		} catch {
			console.warn('[web photos] Mirror failed, Supabase retained', photo.id, size);
		}
	}));
}

// Only call after a successful, authorized delete or before replacing existing bytes.
export async function removePictures(itemId: string) {
	const id = storeId();
	if (!id || !enrolled(itemId)) return;
	const prefix = `photos/v1/${itemId}/`;
	try {
		const keys: string[] = [];
		let cursor: string | undefined;
		do {
			const batch = await list({ storeId: id, prefix, cursor, abortSignal: AbortSignal.timeout(5000) });
			for (const b of batch.blobs) if (b.pathname.startsWith(prefix)) keys.push(b.pathname);
			cursor = batch.hasMore ? batch.cursor : undefined;
		} while (cursor);
		if (keys.length) await del(keys, { storeId: id, abortSignal: AbortSignal.timeout(5000) });
	} catch {
		console.warn('[web photos] Private mirror cleanup pending', itemId);
	}
}
