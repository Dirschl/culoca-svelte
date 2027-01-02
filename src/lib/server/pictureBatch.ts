import { supabaseAdmin } from '$lib/supabaseAdmin';
import { supabase } from '$lib/supabaseClient';
import { pictureFields, type Photo } from './webPictureStore';

type Pending = {
	id: string;
	resolve: (row: Photo | null) => void;
	reject: (reason: unknown) => void;
};
let pending: Pending[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;

// Cluster simultaneous map requests on the same instance. Do not retain permissions across requests.
export function findPicture(id: string) {
	return new Promise<Photo | null>((resolve, reject) => {
		pending.push({ id, resolve, reject });
		if (!timer) timer = setTimeout(flush, 8);
		if (pending.length >= 60) void flush();
	});
}
async function flush() {
	clearTimeout(timer);
	timer = undefined;
	const batch = pending;
	pending = [];
	try {
		const { data, error } = await (supabaseAdmin ?? supabase)
			.from('items')
			.select(pictureFields + ',profile_id')
			.in('id', [...new Set(batch.map((x) => x.id))]);
		if (error) throw error;
		const rows = new Map<string, Photo>((data ?? []).map((x: any) => [x.id, x]));
		for (const entry of batch) entry.resolve(rows.get(entry.id) ?? null);
	} catch (e) {
		for (const entry of batch) entry.reject(e);
	}
}
