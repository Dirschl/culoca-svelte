// Read-only inventory of active Blob variants. The one-time Supabase import is retired.
import { createClient } from '@supabase/supabase-js';
import { list } from '@vercel/blob';
import { requirePictureStore, pictureKey, sizes } from '../src/lib/server/webPictureStore.ts';
if (process.argv.length > 2)
	throw Error('Inventory is read-only. For missing variants use npm run images:repair-missing.');
const storeId = requirePictureStore();
const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
	auth: { persistSession: false }
});
const objects = new Map();
let cursor;
do {
	const page = await list({ storeId, prefix: 'photos/', cursor, limit: 1000 });
	for (const b of page.blobs) objects.set(b.pathname, b.size);
	cursor = page.hasMore ? page.cursor : undefined;
} while (cursor);
const v1 = new Map();
for (const k of objects.keys()) {
	const [root, v, id, , file] = k.split('/');
	if (v === 'v1') {
		const group = id + '/' + file;
		v1.set(group, v1.has(group) ? null : k);
	}
}
let count = 0,
	bytes = 0,
	missing = 0;
for (let start = 0; ; start += 500) {
	const { data, error } = await db
		.from('items')
		.select('id,path_64,path_512,path_2048,created_at,updated_at,type_id')
		.order('id')
		.range(start, start + 499);
	if (error) throw error;
	for (const row of data)
		for (const n of sizes) {
			const k = pictureKey({ ...row, is_private: false, admin_hidden: false }, n);
			const key =
				k && objects.has(k)
					? k
					: k?.startsWith('photos/v1/')
						? v1.get(row.id + '/' + k.split('/').pop())
						: null;
			if (!key || !objects.has(key)) {
				missing++;
				console.warn('Missing', row.id, n);
				continue;
			}
			count++;
			bytes += objects.get(key);
			objects.delete(key);
		}
	if (data.length < 500) break;
}
console.log({ count, bytes, missing, unassigned: objects.size });
if (missing || objects.size) process.exitCode = 1;
