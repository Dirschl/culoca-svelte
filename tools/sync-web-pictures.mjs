// Node 24. Run from a trusted local shell with the project's OIDC development identity.
// Dry run by default. Only copy verified public derivatives. Never edit the DB or originals.
import { readFile, appendFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { get, list } from '@vercel/blob';
import { pictureKey, sizes, storeId, writePicture } from '../src/lib/server/webPictureStore.ts';

const args = new Set(process.argv.slice(2));
if ([...args].some((arg) => arg !== '--apply')) throw Error('Unknown option');
const apply = args.has('--apply');
const host = process.env.SUPABASE_URL;
const credential = process.env.SUPABASE_SERVICE_ROLE_KEY;
const store = storeId();
if (
	host !== 'https://caskhmcbvtevdwsolvwk.supabase.co' ||
	!credential ||
	(apply && (!store || store !== process.env.EXPECTED_BLOB_STORE_ID))
)
	throw Error('Check Culoca project and target store');
const auth = { apikey: credential, Authorization: 'Bearer ' + credential };
const hash = (data) => createHash('sha256').update(data).digest('hex');
const jobs = [];
for (let offset = 0; ; offset += 500) {
	const params = new URLSearchParams({
		select: 'id,type_id,path_64,path_512,path_2048,updated_at,created_at,is_private,admin_hidden',
		type_id: 'eq.1',
		slug: 'not.is.null',
		and: '(or(is_private.is.null,is_private.eq.false),or(admin_hidden.is.null,admin_hidden.eq.false))',
		order: 'id.asc',
		limit: 500,
		offset
	});
	const r = await fetch(host + '/rest/v1/items?' + params, {
		headers: auth,
		redirect: 'error',
		signal: AbortSignal.timeout(15000)
	});
	if (!r.ok) throw Error('Inventory HTTP ' + r.status);
	const rows = await r.json();
	for (const item of rows) {
		for (const size of sizes) {
			const key = pictureKey(item, size);
			if (key) jobs.push({ item, size, key });
		}
	}
	if (rows.length < 500) break;
	await sleep(160);
}
console.log(
	'Public web derivatives',
	jobs.length,
	'photos',
	new Set(jobs.map((x) => x.item.id)).size
);
if (!apply) process.exit(0);
const limit = Number(process.env.PHOTO_SYNC_LIMIT || 300);
if (
	!process.env.PHOTO_SYNC_LOG ||
	!jobs.length ||
	!Number.isSafeInteger(limit) ||
	jobs.length > limit
)
	throw Error('Check transfer limit and log');
const done = new Map();
try {
	for (const line of (await readFile(process.env.PHOTO_SYNC_LOG, 'utf8'))
		.trim()
		.split('\n')
		.filter(Boolean)) {
		const r = JSON.parse(line);
		if (r.store === store && r.verified) done.set(r.key, r);
	}
} catch (e) {
	if (e.code !== 'ENOENT') throw e;
}
const existing = new Map();
let cursor;
do {
	const r = await list({
		storeId: store,
		prefix: 'photos/v1/',
		limit: 1000,
		cursor,
		abortSignal: AbortSignal.timeout(20000)
	});
	for (const x of r.blobs) existing.set(x.pathname, x);
	cursor = r.hasMore ? r.cursor : undefined;
} while (cursor);
let count = 0,
	failed = 0,
	bytes = 0,
	position = 0;
const maxBytes = Number(process.env.PHOTO_SYNC_BYTES || 95000000);
if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw Error('Invalid byte limit');
let reserved = 0;
const remaining = jobs.filter((j) => {
	const prev = existing.get(j.key);
	return !(
		prev &&
		prev.etag &&
		done.get(j.key)?.etag === prev.etag &&
		done.get(j.key)?.bytes === prev.size
	);
});
console.log('Remaining', remaining.length, 'after checking existing objects');
const connectionLimit = 12;
let active = 0,
	nextRequest = 0;
async function reserve() {
	while (active >= connectionLimit || Date.now() < nextRequest) await sleep(20);
	active++;
	nextRequest = Date.now() + 60;
}
async function copy({ item, size, key }) {
	const previous = existing.get(key);
	const path = item['path_' + size];
	await reserve();
	let data;
	try {
		const r = await fetch(
			host + '/storage/v1/object/authenticated/images-' + size + '/' + encodeURIComponent(path),
			{
				headers: auth,
				redirect: 'error',
				signal: AbortSignal.timeout(20000)
			}
		);
		if (!r.ok || !r.headers.get('content-type')?.startsWith('image/'))
			throw Error('Source HTTP ' + r.status);
		data = Buffer.from(await r.arrayBuffer());
	} finally {
		active--;
	}
	reserved += data.length;
	if (reserved > maxBytes) throw Error('Budget');
	const format = path.split('.').pop().toLowerCase();
	const valid =
		format === 'webp'
			? data.toString('ascii', 8, 12) === 'WEBP'
			: format === 'png'
				? data.subarray(1, 4).toString() === 'PNG'
				: data[0] === 255 && data[1] === 216;
	if (!valid || data.length > 10000000) throw Error('Source format/size');
	if (!previous) await writePicture(item, size, data);
	const check = await get(key, {
		storeId: store,
		access: 'private',
		useCache: false,
		abortSignal: AbortSignal.timeout(20000)
	});
	if (
		check?.statusCode !== 200 ||
		check.blob.size !== data.length ||
		hash(Buffer.from(await new Response(check.stream).arrayBuffer())) !== hash(data)
	)
		throw Error('Verification failed');
	await appendFile(
		process.env.PHOTO_SYNC_LOG,
		JSON.stringify({
			store,
			key,
			etag: check.blob.etag,
			bytes: data.length,
			sha256: hash(data),
			verified: true
		}) + '\n',
		{ mode: 0o600 }
	);
	bytes += data.length;
}
async function worker() {
	while (position < remaining.length && failed < 15 && reserved <= maxBytes) {
		const j = remaining[position++];
		let timer;
		try {
			await Promise.race([
				copy(j),
				new Promise((_, reject) => {
					timer = setTimeout(() => reject(new Error('Deadline')), 45000);
				})
			]);
		} catch (e) {
			console.error(j.key, /^(Source |Verification)/.test(e.message) ? e.message : e.name);
			failed++;
		} finally {
			clearTimeout(timer);
		}
		if (++count % 100 === 0) console.log({ count, failed, bytes });
		await sleep(55);
	}
}
const workers = Number(process.env.PHOTO_SYNC_WORKERS || 4);
if (!Number.isSafeInteger(workers) || workers < 1 || workers > 24)
	throw Error('Invalid worker count');
await Promise.all(Array.from({ length: workers }, worker));
console.log({ count, failed, bytes });
if (failed || count !== remaining.length) process.exitCode = 1;
