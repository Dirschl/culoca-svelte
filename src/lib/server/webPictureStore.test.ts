import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	mirrorPictures,
	pictureKey,
	readPicture,
	removePictures,
	type Photo
} from './webPictureStore';
import { get, put, list, del } from '@vercel/blob';

vi.mock('@vercel/blob', () => ({ get: vi.fn(), put: vi.fn(), list: vi.fn(), del: vi.fn() }));
const id = '0010165c-a96d-4bfc-a023-0bcc20b119e6';
const photo: Photo = {
	id,
	type_id: 1,
	updated_at: '2027-01-02T00:02:01Z',
	created_at: null,
	admin_hidden: false,
	is_private: false,
	path_64: id + '.webp',
	path_512: id + '.jpg',
	path_2048: id + '.jpg'
};

beforeEach(() => {
	vi.stubEnv('CULOCA_BLOB_STORE_ID', 'store_test');
	vi.stubEnv('VERCEL_OIDC_TOKEN', 'mock');
});
afterEach(() => {
	vi.unstubAllEnvs();
	vi.resetAllMocks();
});

describe('Culoca private web derivatives', () => {
	it('separates sizes, ownership and revisions', () => {
		expect(pictureKey(photo, 64)).toBe('photos/v1/' + id + '/20270102000201/64.webp');
		expect(pictureKey(photo, 512)).not.toBe(pictureKey(photo, 2048));
		expect(pictureKey({ ...photo, updated_at: '2027-01-03' }, 512)).not.toBe(
			pictureKey(photo, 512)
		);
		for (const path_64 of [
			null,
			'../original.jpg',
			'other.jpg',
			id + '.jpg.exe',
			id + '-panorama.jpg'
		])
			expect(pictureKey({ ...photo, path_64 }, 64)).toBeNull();
	});
	it('never copies hidden or unclassified photos', async () => {
		for (const p of [
			{ is_private: true },
			{ admin_hidden: true },
			{ is_private: undefined },
			{ type_id: 2 },
			{ type_id: undefined }
		]) {
			const hidden = { ...photo, ...p } as Photo;
			await mirrorPictures(hidden, { 64: Buffer.from('content') });
			expect(await readPicture(hidden, 64)).toBeNull();
		}
		expect(put).not.toHaveBeenCalled();
		expect(get).not.toHaveBeenCalled();
	});
	it('writes all three variants privately after upload', async () => {
		const part = Buffer.from('content');
		await mirrorPictures(photo, { 64: part, 512: part, 2048: part });
		expect(put).toHaveBeenCalledTimes(3);
		for (const size of [64, 512, 2048] as const) {
			expect(put).toHaveBeenCalledWith(
				pictureKey(photo, size),
				part,
				expect.objectContaining({
					access: 'private',
					storeId: 'store_test',
					addRandomSuffix: false
				})
			);
		}
	});
	it('can be switched off and falls back on a miss or provider failure', async () => {
		vi.stubEnv('CULOCA_BLOB_DISABLED', '1');
		expect(await readPicture(photo, 512)).toBeNull();
		expect(get).not.toHaveBeenCalled();
		vi.stubEnv('CULOCA_BLOB_DISABLED', '0');
		vi.mocked(get).mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('timeout'));
		expect(await readPicture(photo, 512)).toBeNull();
		expect(await readPicture(photo, 512)).toBeNull();
		vi.mocked(put).mockRejectedValueOnce(new Error('write failed'));
		await expect(mirrorPictures(photo, { 64: Buffer.from('content') })).resolves.toBeUndefined();
	});
	it('allows SDK request-context OIDC and forwards only image bytes', async () => {
		vi.stubEnv('VERCEL_OIDC_TOKEN', undefined);
		const r = new Response('pixels');
		vi.mocked(get).mockResolvedValueOnce({
			statusCode: 200,
			stream: r.body,
			blob: { contentType: 'image/jpeg', size: 6 },
			headers: new Headers({ 'x-private': 'secret' })
		} as any);
		const response = await readPicture(photo, 512);
		expect(response?.body).toBe(r.body);
		expect(response?.headers.get('content-length')).toBe('6');
		expect(response?.headers.has('x-private')).toBe(false);
		expect(await response?.text()).toBe('pixels');
	});
	it('uses the entire photo inventory and skips missing variants', async () => {
		const other = 'ff10165c-a96d-4bfc-a023-0bcc20b119e6';
		const current = {
			...photo,
			id: other,
			path_64: null,
			path_512: other + '.jpg',
			path_2048: other + '.jpg'
		};
		const bytes = Buffer.from('content');
		await mirrorPictures(current, { 64: bytes, 512: bytes, 2048: bytes });
		expect(put).toHaveBeenCalledTimes(2);
		expect(put).toHaveBeenCalledWith(pictureKey(current, 512), bytes, expect.any(Object));
		await readPicture(current, 2048);
		expect(get).toHaveBeenCalledWith(
			pictureKey(current, 2048),
			expect.objectContaining({ access: 'private' })
		);
	});
	it('fails closed with conflicting or missing configuration', async () => {
		for (const [k, v] of [
			['BLOB_READ_WRITE_TOKEN', 'unrelated'],
			['CULOCA_BLOB_STORE_ID', '']
		] as const) {
			vi.stubEnv(k, v);
			await mirrorPictures(photo, { 512: Buffer.from('content') });
			expect(await readPicture(photo, 512)).toBeNull();
			await removePictures(photo.id);
			vi.stubEnv(k, undefined);
		}
		expect(get).not.toHaveBeenCalled();
		expect(put).not.toHaveBeenCalled();
		expect(list).not.toHaveBeenCalled();
	});
	it('removes only the requested item including older versions', async () => {
		const key = pictureKey(photo, 512);
		vi.mocked(list).mockResolvedValueOnce({
			blobs: [{ pathname: key }, { pathname: 'photos/v1/other/64.jpg' }],
			hasMore: false
		} as any);
		await removePictures(id);
		expect(del).toHaveBeenCalledWith([key], expect.objectContaining({ storeId: 'store_test' }));
	});
});
