import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get, put, list, del } from '@vercel/blob';
import {
	pictureKey,
	readPicture,
	stagePictures,
	removePictures,
	readAuthorizedPicture,
	type Photo
} from './webPictureStore';
import { replacePictures } from './webPictureStore';

const db = vi.hoisted(() => ({ maybeSingle: vi.fn() }));

vi.mock('@vercel/blob', () => ({ get: vi.fn(), put: vi.fn(), list: vi.fn(), del: vi.fn() }));
const id = 'ff10165c-a96d-4bfc-a023-0bcc20b119e6';
const original = {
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
const jpeg = Buffer.from([255, 216, 255, 217]);
const parts = { 64: jpeg, 512: jpeg, 2048: jpeg };
const stream = (data = jpeg) =>
	({
		statusCode: 200,
		stream: new Response(new Uint8Array(data)).body,
		blob: { contentType: 'image/jpeg', size: data.length }
	}) as any;
beforeEach(() => {
	vi.stubEnv('CULOCA_BLOB_STORE_ID', 'store_test');
	vi.stubEnv('BLOB_READ_WRITE_TOKEN', undefined);
	vi.mocked(get).mockImplementation(async () => stream());
	vi.mocked(list).mockResolvedValue({ blobs: [], hasMore: false } as any);
});
afterEach(() => {
	vi.unstubAllEnvs();
	vi.resetAllMocks();
});
describe('private Blob web variants', () => {
	it('isolates owners, sizes and original files', () => {
		expect(pictureKey(original, 64)).toBe('photos/v1/' + id + '/20270102000201/64.webp');
		for (const path_64 of [
			null,
			'../original.jpg',
			id + '-panorama.jpg',
			id + '.exe',
			id + '--invalid.jpg',
			'aa' + id.slice(2) + '.jpg'
		])
			expect(pictureKey({ ...original, path_64 }, 64)).toBeNull();
	});
	it('requires explicit public visibility for unauthenticated reads', async () => {
		for (const flags of [{ is_private: true }, { admin_hidden: true }, { is_private: undefined }]) {
			expect(await readPicture({ ...original, ...flags } as Photo, 512)).toBeNull();
		}
		expect(get).not.toHaveBeenCalled();
		expect(await readAuthorizedPicture({ ...original, is_private: true }, 512)).toBeTruthy();
	});
	it('locates legacy images after metadata changes without rewriting old paths', async () => {
		vi.mocked(get).mockResolvedValueOnce(null);
		vi.mocked(list).mockResolvedValueOnce({
			blobs: [{ pathname: pictureKey(original, 512) }],
			hasMore: false
		} as any);
		const r = await readPicture({ ...original, updated_at: '2027-02-01' }, 512);
		expect(r?.headers.get('content-length')).toBe('4');
		expect(get).toHaveBeenLastCalledWith(pictureKey(original, 512), expect.any(Object));
	});
	it('verifies all private objects and binds new keys to the stored path', async () => {
		const stage = await stagePictures(id, parts);
		expect(put).toHaveBeenCalledTimes(3);
		expect(get).toHaveBeenCalledTimes(3);
		const x = { ...original, ...stage.paths };
		for (const size of [64, 512, 2048] as const) {
			const key = pictureKey(x, size);
			expect(key).toMatch(/^photos\/v2\//);
			expect(pictureKey({ ...x, updated_at: '2028-04-04' }, size)).toBe(key);
			expect(put).toHaveBeenCalledWith(
				key,
				jpeg,
				expect.objectContaining({ access: 'private', allowOverwrite: false, storeId: 'store_test' })
			);
		}
		await removePictures(x);
		expect(list).not.toHaveBeenCalled();
		expect(del).toHaveBeenCalledWith(
			[64, 512, 2048].map((n) => pictureKey(x, n as 64 | 512 | 2048)),
			expect.any(Object)
		);
	});
	it('reclaims successful siblings on partial failure', async () => {
		vi.mocked(put).mockRejectedValueOnce(Error('failed'));
		await expect(stagePictures(id, parts)).rejects.toThrow('failed');
		expect(vi.mocked(del).mock.calls[0][0]).toHaveLength(2);
	});
	it('aborts on byte mismatch', async () => {
		vi.mocked(get).mockResolvedValueOnce(stream(Buffer.from('bad')));
		await expect(stagePictures(id, parts)).rejects.toThrow('Verification');
		expect(vi.mocked(del).mock.calls[0][0]).toHaveLength(3);
	});
	it('rejects uploads with missing or conflicting store configuration', async () => {
		vi.stubEnv('CULOCA_BLOB_DISABLED', '1');
		await expect(stagePictures(id, parts)).rejects.toThrow();
		vi.stubEnv('CULOCA_BLOB_DISABLED', '0');
		vi.stubEnv('BLOB_READ_WRITE_TOKEN', 'unrelated');
		await expect(stagePictures(id, parts)).rejects.toThrow();
		expect(put).not.toHaveBeenCalled();
	});
	it('rolls back a rejected DB change without touching v1', async () => {
		const client = {
			from: () => client,
			select: (fields: string) =>
				fields === 'path_64,path_512,path_2048' ? { eq: () => db } : client,
			update: () => client,
			eq: () => client,
			maybeSingle: async () => ({ data: null, error: null })
		};
		db.maybeSingle.mockResolvedValue({ data: original });
		await expect(replacePictures(client as any, original, parts, {}, '*')).rejects.toThrow();
		expect(list).not.toHaveBeenCalled();
		const deleted = vi.mocked(del).mock.calls[0][0] as string[];
		expect(deleted).toHaveLength(3);
		expect(deleted.every((x) => x.startsWith('photos/v2/'))).toBe(true);
	});
	it('leaves a committed revision intact on lost acknowledgment', async () => {
		let update = {};
		const client = {
			from: () => client,
			select: (fields: string) =>
				fields === 'path_64,path_512,path_2048' ? { eq: () => db } : client,
			update: (payload: any) => {
				update = payload;
				return client;
			},
			eq: () => client,
			maybeSingle: async () => {
				throw Error('timeout');
			}
		};
		db.maybeSingle.mockImplementation(async () => ({ data: update }));
		await expect(replacePictures(client as any, original, parts, {}, '*')).rejects.toThrow(
			'timeout'
		);
		expect(del).not.toHaveBeenCalled();
	});
});
it('limits deleted keys to the previous revision and the same panorama owner', async () => {
	const stage = await stagePictures(id, parts, jpeg);
	expect(stage.panoramaPath).toMatch(/-panorama.jpg$/);
	const old = {
		...original,
		...stage.paths,
		page_settings: { panorama: { path: 'ffa0165c-a96d-4bfc-a023-0bcc20b119e6-panorama.jpg' } }
	};
	await removePictures(old);
	const keys = vi.mocked(del).mock.calls[0][0] as string[];
	expect(keys).toHaveLength(3);
	expect(keys.every((k) => k.startsWith('photos/v2/' + id + '/'))).toBe(true);
});
