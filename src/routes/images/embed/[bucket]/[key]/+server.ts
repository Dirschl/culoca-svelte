import {
	pictureOwner,
	photoTag,
	readAuthorizedPicture,
	isVisible,
	type Size
} from '$lib/server/webPictureStore';
import { findPicture } from '$lib/server/pictureBatch';
import { createAuthedSupabaseFromRequest, requireAuthedUser } from '$lib/server/authedSupabase';
import type { RequestHandler } from '@sveltejs/kit';

const buckets = new Map<string, Size>([
	['images-64', 64],
	['images-512', 512],
	['images-2048', 2048]
]);
function failure(status: number) {
	return new Response(null, {
		status,
		headers: { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noimageindex' }
	});
}
export const GET: RequestHandler = async ({ params, request, url }) => {
	const requested = buckets.get(params.bucket || '');
	const id = pictureOwner(params.key || '');
	if (!requested || !id) return failure(404);
	try {
		const item = await findPicture(id);
		if (!item) return failure(404);
		const restricted = !isVisible(item);
		if (restricted) {
			if (url.searchParams.get('private') !== '1' || !request.headers.has('authorization'))
				return failure(404);
			try {
				const client = createAuthedSupabaseFromRequest(request);
				const user = await requireAuthedUser(client);
				if (user.id !== item.profile_id) {
					const { data } = await client
						.from('profiles')
						.select('role_id')
						.eq('id', user.id)
						.maybeSingle();
					if (data?.role_id !== 3) return failure(404);
				}
			} catch {
				return failure(404);
			}
		}
		// Old map entries may have a previous extension or revision. Resolve only the current registered object.
		const size = requested === 64 && !item.path_64 ? 512 : requested;
		if (!item[`path_${size}`]) return failure(404);
		const upstream = await readAuthorizedPicture(item, size);
		if (!upstream) return failure(503);
		const headers = new Headers(upstream.headers);
		headers.set(
			'Cache-Control',
			restricted ? 'private, no-store' : 'public, max-age=300, s-maxage=3600'
		);
		if (!restricted) {
			headers.set('Vercel-Cache-Tag', photoTag(id));
			headers.set('Access-Control-Allow-Origin', '*');
		}
		headers.set('X-Robots-Tag', 'noimageindex');
		headers.set('Server-Timing', 'blob');
		headers.set('X-Content-Type-Options', 'nosniff');
		return new Response(upstream.body, { headers });
	} catch {
		return failure(503);
	}
};
