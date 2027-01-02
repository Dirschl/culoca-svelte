import { expect, it, vi } from 'vitest';
import { loadGeoHomeOverview } from './hubServer';

const range = vi.hoisted(() => vi.fn());
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from() { return this; },
    select() { return this; },
    eq() { return this; },
    is() { return this; },
    not() { return this; },
    or() { return this; },
    order() { return this; },
    range
  })
}));

it('shares country counts, respects small page limits and retries failed refreshes', async () => {
  vi.useFakeTimers();
  try {
    const rows = ['de', 'at', 'de', 'de', 'at'].map(country_slug => ({ country_slug }));
    range.mockImplementation((from: number) => ({
      data: rows.slice(from, from + 2),
      count: from === 0 ? rows.length : null
    }));
    const first = loadGeoHomeOverview();
    expect(loadGeoHomeOverview()).toBe(first);
    const countries = await first;
    expect(countries.map(c => [c.path, c.count])).toEqual([['/region/de', 3], ['/region/at', 2]]);
    expect(range.mock.calls.map(args => args[0])).toEqual([0, 2, 4]);
    expect(await loadGeoHomeOverview()).toEqual(countries);
    expect(range).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(60_001);
    range.mockResolvedValueOnce({ error: { message: 'test' } });
    await expect(loadGeoHomeOverview()).rejects.toMatchObject({ status: 500 });
    expect(await loadGeoHomeOverview()).toEqual(countries);
    expect(range).toHaveBeenCalledTimes(7);
  } finally {
    vi.useRealTimers();
  }
});
