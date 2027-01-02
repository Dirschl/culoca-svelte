import { expect, vi, it } from 'vitest';
import { findPicture } from './pictureBatch';
const lookup = vi.hoisted(() => vi.fn());
vi.mock('$lib/supabaseAdmin', () => ({
	supabaseAdmin: { from: () => ({ select: () => ({ in: lookup }) }) }
}));
vi.mock('$lib/supabaseClient', () => ({ supabase: {} }));
it('groups 300 markers and refreshes visibility on the next request', async () => {
	lookup.mockImplementation(async (_key, ids: string[]) => ({
		data: ids.map((id) => ({ id, admin_hidden: false }))
	}));
	const rows = await Promise.all(Array.from({ length: 300 }, (_, i) => findPicture(String(i))));
	expect(rows.map((r) => r?.id)).toEqual(Array.from({ length: 300 }, (_, i) => String(i)));
	expect(lookup).toHaveBeenCalledTimes(5);
	lookup.mockResolvedValueOnce({ data: [{ id: '4', admin_hidden: true }] });
	expect((await findPicture('4'))?.admin_hidden).toBe(true);
});
