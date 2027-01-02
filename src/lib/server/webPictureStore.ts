import type { SupabaseClient } from '@supabase/supabase-js';
import { del, get, list, put } from '@vercel/blob';
import { dangerouslyDeleteByTag } from '@vercel/functions';
import { randomUUID } from 'node:crypto';

export const sizes = [64, 512, 2048] as const;
export type Size = (typeof sizes)[number];
export type Paths = Record<`path_${Size}`, string>;
type RecordPaths = { id: string } & Partial<Record<`path_${Size}`, string | null>>;
export type Photo = RecordPaths & {
	profile_id?: string | null;
	type_id: number | null;
	is_private: boolean | null;
	admin_hidden: boolean | null;
	updated_at: string | null;
	created_at: string | null;
};
export const pictureFields =
	'id,type_id,path_64,path_512,path_2048,is_private,admin_hidden,updated_at,created_at';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const filename = /^([\da-f-]{36})(?:--([\da-f]{32}))?\.(jpg|jpeg|webp|png)$/i;
export function pictureOwner(path: string) {
	const id = filename.exec(path)?.[1];
	return id && uuid.test(id) ? id : null;
}
export function storeId() {
	const id = process.env.CULOCA_BLOB_STORE_ID;
	return process.env.CULOCA_BLOB_DISABLED !== '1' &&
		!process.env.BLOB_READ_WRITE_TOKEN &&
		id &&
		/^store_[a-zA-Z0-9]+$/.test(id)
		? id
		: undefined;
}
export function requirePictureStore() {
	const store = storeId();
	if (!store) throw Error('Privater Bildspeicher nicht konfiguriert');
	return store;
}
export function isVisible(photo: Pick<Photo, 'admin_hidden' | 'is_private'>) {
	return (
		(photo.is_private === false || photo.is_private === null) &&
		(photo.admin_hidden === false || photo.admin_hidden === null)
	);
}
// New rows carry an immutable revision in their relative path. Old rows keep their UUID filenames.
function objectKey(photo: RecordPaths & Partial<Photo>, size: Size) {
	const match = filename.exec(photo[`path_${size}`] || '');
	if (!match || !uuid.test(photo.id) || match[1] !== photo.id || !sizes.includes(size)) return null;
	if (match[2]) return `photos/v2/${photo.id}/${match[2]}/${size}.${match[3]}`;
	const version = photo.updated_at || photo.created_at;
	if (!version || !/^\d{4}-\d{2}-\d{2}/.test(version)) return null;
	return `photos/v1/${photo.id}/${version.replace(/[^0-9]/g, '')}/${size}.${match[3]}`;
}
export function pictureKey(photo: Photo, size: Size) {
	return isVisible(photo) ? objectKey(photo, size) : null;
}
export function photoTag(id: string) {
	return 'culoca-photo-' + id;
}
export async function expirePicture(id: string) {
	if (process.env.VERCEL === '1' && uuid.test(id)) {
		try {
			await dangerouslyDeleteByTag(photoTag(id));
		} catch {
			console.warn('[web photos] CDN invalidation pending', id);
		}
	}
}
async function legacyKeys(id: string) {
	if (!uuid.test(id)) throw Error('Invalid item ID');
	const prefix = 'photos/v1/' + id + '/';
	const keys: string[] = [];
	let cursor: string | undefined;
	do {
		const page = await list({
			storeId: requirePictureStore(),
			prefix,
			cursor,
			abortSignal: AbortSignal.timeout(6000)
		});
		for (const b of page.blobs) if (b.pathname.startsWith(prefix)) keys.push(b.pathname);
		cursor = page.hasMore ? page.cursor : undefined;
	} while (cursor);
	return keys;
}
async function fetchObject(key: string) {
	return get(key, {
		storeId: requirePictureStore(),
		access: 'private',
		abortSignal: AbortSignal.timeout(7000)
	});
}
// For use after checking ownership/edit rights or public visibility on the server.
export async function readAuthorizedPicture(photo: Photo, size: Size) {
	const key = objectKey(photo, size);
	if (!key || !storeId()) return null;
	let result = await fetchObject(key);
	if (!result && key.startsWith('photos/v1/')) {
		// Metadata-only edits can change updated_at. v1 is read-only and has one revision per size.
		const suffix = key.slice(key.lastIndexOf('/'));
		const matches = (await legacyKeys(photo.id)).filter((k) => k.endsWith(suffix));
		if (matches.length === 1 && matches[0] !== key) result = await fetchObject(matches[0]);
	}
	if (result?.statusCode !== 200) return null;
	if (!result.blob.size || !/^image\/(?:jpeg|webp|png)\b/i.test(result.blob.contentType)) {
		await result.stream.cancel();
		return null;
	}
	return new Response(result.stream, {
		headers: { 'Content-Type': result.blob.contentType, 'Content-Length': String(result.blob.size) }
	});
}
export function readPicture(photo: Photo, size: Size) {
	return isVisible(photo) ? readAuthorizedPicture(photo, size) : Promise.resolve(null);
}
async function clean(keys: string[]) {
	if (!keys.length) return true;
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			await del(keys, { storeId: requirePictureStore(), abortSignal: AbortSignal.timeout(7000) });
			return true;
		} catch {
			/* Retry transient errors before reporting the exact recovery keys. */
		}
	}
	console.error('[web photos] cleanup pending', keys);
	return false;
}
export type Staged = { paths: Paths; panoramaPath?: string; discard: () => Promise<boolean> };
export async function stagePictures(
	id: string,
	variants: Record<Size, Buffer>,
	panorama?: Buffer
): Promise<Staged> {
	const store = requirePictureStore();
	if (!uuid.test(id)) throw Error('Invalid item ID');
	const revision = randomUUID().replaceAll('-', '');
	const paths = {} as Paths;
	const written: string[] = [];
	const discard = () => clean(written);
	// Wait for every upload, including slow siblings, before rolling back a partial set.
	const panoramaPath = panorama ? id + '--' + revision + '-panorama.jpg' : undefined;
	const jobs: Promise<void>[] = sizes.map(async (size) => {
		const bytes = variants[size];
		if (!bytes || !bytes.length) throw Error('Missing variant ' + size);
		const ext =
			bytes[0] === 255 && bytes[1] === 216
				? 'jpg'
				: bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
					? 'webp'
					: null;
		if (!ext) throw Error('Invalid image ' + size);
		paths[`path_${size}`] = id + '--' + revision + '.' + ext;
		const key = objectKey({ id, ...paths }, size)!;
		await put(key, bytes, {
			storeId: store,
			access: 'private',
			addRandomSuffix: false,
			allowOverwrite: false,
			cacheControlMaxAge: 31536000,
			contentType: ext === 'jpg' ? 'image/jpeg' : 'image/webp',
			abortSignal: AbortSignal.timeout(20000)
		});
		written.push(key);
		const check = await get(key, {
			storeId: store,
			access: 'private',
			useCache: false,
			abortSignal: AbortSignal.timeout(15000)
		});
		if (
			check?.statusCode !== 200 ||
			!bytes.equals(Buffer.from(await new Response(check.stream).arrayBuffer()))
		)
			throw Error('Verification failed ' + size);
	});
	if (panorama && panoramaPath) jobs.push(putPanorama(id, panoramaPath, panorama, written));
	const results = await Promise.allSettled(jobs);
	const failed = results.find((r) => r.status === 'rejected');
	if (failed) {
		await discard();
		throw failed.reason;
	}
	return { paths, discard, panoramaPath };
}
// Remove only the previous revision, never an overlapping edit's staged files.
export async function removePictures(
	item: RecordPaths & { page_settings?: any },
	includePanorama = true
) {
	if (!uuid.test(item.id)) return false;
	try {
		const active = sizes.filter((s) => item[`path_${s}`]);
		const keys = active
			.map((s) => objectKey(item, s))
			.filter((k): k is string => !!k && k.startsWith('photos/v2/'));
		if (active.some((s) => item[`path_${s}`]?.startsWith(item.id + '.')))
			keys.push(...(await legacyKeys(item.id)));
		const path = item.page_settings?.panorama?.path;
		if (includePanorama && typeof path === 'string') {
			const key = panoramaKey(item.id, path);
			if (key) keys.push(key);
		}
		return await clean(keys);
	} catch {
		console.error('[web photos] cleanup pending', item.id);
		return false;
	} finally {
		await expirePicture(item.id);
	}
}

// A lost network response can conceal a successful commit. Never remove referenced bytes.
export async function discardIfUnused(
	supabaseAdmin: SupabaseClient | null | undefined,
	id: string,
	staged: Staged
) {
	try {
		if (!supabaseAdmin) throw Error('Missing admin connection');
		const { data, error } = await supabaseAdmin
			.from('items')
			.select('path_64,path_512,path_2048')
			.eq('id', id)
			.maybeSingle();
		if (error) throw error;
		if (!data || !Object.values(data).some((p) => Object.values(staged.paths).includes(String(p))))
			await staged.discard();
	} catch {
		console.warn('[web photos] verify uncertain commit before cleanup', id, staged.paths.path_512);
	}
}
export async function replacePictures(
	client: SupabaseClient,
	item: {
		id: string;
		path_512: string | null;
		path_64: string | null;
		path_2048: string | null;
		updated_at: string | null;
		page_settings?: any;
	},
	variants: Record<Size, Buffer>,
	payload: Record<string, unknown>,
	fields: string,
	panorama?: Buffer
) {
	const stage = await stagePictures(item.id, variants, panorama);
	try {
		if (stage.panoramaPath) {
			const settings = (payload.page_settings ?? item.page_settings ?? {}) as Record<string, any>;
			payload = {
				...payload,
				page_settings: {
					...settings,
					panorama: { ...settings.panorama, path: stage.panoramaPath, bucket: 'blob' }
				}
			};
		}
		let update = client
			.from('items')
			.update({ ...payload, ...stage.paths, updated_at: new Date().toISOString() })
			.eq('id', item.id);
		update = item.path_512 ? update.eq('path_512', item.path_512) : update.is('path_512', null);
		if (item.updated_at) update = update.eq('updated_at', item.updated_at);
		const { data, error } = await update.select(fields).maybeSingle();
		if (error) throw error;
		const row = data as unknown as Record<string, any> | null;
		if (
			!row ||
			row.id !== item.id ||
			(stage.panoramaPath && row.page_settings?.panorama?.path !== stage.panoramaPath) ||
			Object.entries(stage.paths).some(([k, p]) => row[k] !== p)
		)
			throw Error('Bild zwischenzeitlich geändert. Bitte neu laden.');
		await removePictures(item, !!panorama);
		return row;
	} catch (e) {
		await discardIfUnused(client, item.id, stage);
		throw e;
	}
}

export function panoramaKey(id: string, path: string) {
	if (
		!uuid.test(id) ||
		!path.startsWith(id) ||
		!/^([a-f0-9-]{36})(?:--[a-f0-9]{32})?-panorama\.jpg$/.test(path)
	)
		return null;
	return 'panoramas/v1/' + id + '/' + path;
}
async function putPanorama(id: string, path: string, bytes: Buffer, written: string[]) {
	const key = panoramaKey(id, path);
	if (!key || bytes[0] !== 255 || bytes[1] !== 216) throw Error('Invalid panorama');
	const store = requirePictureStore();
	await put(key, bytes, {
		storeId: store,
		access: 'private',
		contentType: 'image/jpeg',
		allowOverwrite: false,
		addRandomSuffix: false,
		abortSignal: AbortSignal.timeout(45000)
	});
	written.push(key);
	const check = await get(key, {
		storeId: store,
		access: 'private',
		useCache: false,
		abortSignal: AbortSignal.timeout(45000)
	});
	if (
		check?.statusCode !== 200 ||
		!bytes.equals(Buffer.from(await new Response(check.stream).arrayBuffer()))
	)
		throw Error('Panorama verification failed');
}
export async function readPanorama(id: string, path: string) {
	const key = panoramaKey(id, path);
	if (!key) return null;
	const r = await fetchObject(key);
	return r?.statusCode === 200
		? new Response(r.stream, {
				headers: { 'Content-Type': 'image/jpeg', 'Content-Length': String(r.blob.size) }
			})
		: null;
}
