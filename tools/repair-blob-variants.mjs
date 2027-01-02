// Run with Node 24 and a Vercel development identity. Never write into the old Supabase buckets.
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { createClient as davClient } from 'webdav';
import sharp from 'sharp';
import { resizeJPG, getImageQualitySettings } from '../src/lib/image.ts';
import {
	readAuthorizedPicture,
	replacePictures,
	pictureFields,
	requirePictureStore
} from '../src/lib/server/webPictureStore.ts';
import { parseArgs } from 'node:util';
dotenv.config({ path: '.env.local' });
dotenv.config();
export async function repair(rotate = false) {
	const { values, positionals } = parseArgs({
		allowPositionals: rotate,
		options: {
			id: { type: 'string' },
			slug: { type: 'string' },
			limit: { type: 'string' },
			apply: { type: 'boolean' }
		}
	});
	const id = values.id || positionals[0],
		limit = Number(values.limit || 50);
	if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500 || positionals.length > 1)
		throw Error('Invalid scope');
	const db = createClient(
		process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL,
		process.env.SUPABASE_SERVICE_ROLE_KEY,
		{ auth: { persistSession: false } }
	);
	if (values.apply) requirePictureStore();
	let q = db
		.from('items')
		.select(pictureFields + ',slug,original_url,page_settings')
		.order('id')
		.limit(limit);
	if (id) q = q.eq('id', id);
	else if (values.slug) q = q.eq('slug', values.slug);
	else if (!rotate) q = q.or('path_64.is.null,path_512.is.null,path_2048.is.null');
	const { data, error } = await q;
	if (error) throw error;
	for (const row of data) {
		if (row.page_settings?.panorama?.enabled) {
			console.log(row.id, 'use panorama editor');
			continue;
		}
		console.log(
			row.id,
			rotate ? 'orientation check' : 'missing variants',
			[64, 512, 2048].filter((n) => !row['path_' + n])
		);
		if (!values.apply) continue;
		const existing = {};
		let input;
		if (!rotate) {
			for (const size of [2048, 512, 64]) {
				if (!row['path_' + size]) continue;
				const r = await readAuthorizedPicture(row, size);
				if (r) existing[size] = Buffer.from(await r.arrayBuffer());
			}
			if (existing[2048] && existing[512] && existing[64]) continue;
			input = existing[2048];
		}
		if (!input) {
			const dav = davClient(process.env.HETZNER_WEBDAV_URL, {
				username: process.env.HETZNER_WEBDAV_USER,
				password: process.env.HETZNER_WEBDAV_PASSWORD
			});
			input = Buffer.from(
				await dav.getFileContents('items/' + row.id + '.jpg', { format: 'binary' })
			);
			if (rotate && ![3, 6, 8].includes((await sharp(input).metadata()).orientation)) continue;
		}
		const settings = getImageQualitySettings(),
			variants = await resizeJPG(input);
		const bytes = Object.fromEntries(
			[64, 512, 2048].map((n) => [n, existing[n] ?? variants[settings['format' + n] + n]])
		);
		const result = await replacePictures(db, row, bytes, {}, pictureFields);
		console.log('Committed', result.id, result.path_64);
	}
}
