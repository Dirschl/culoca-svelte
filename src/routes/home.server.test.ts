import { expect, it, vi } from 'vitest';
import { load } from './+page.server';

const db = vi.hoisted(() => ({ client: vi.fn(), geo: vi.fn() }));
vi.mock('$lib/seo/hubServer', () => ({ loadGeoHomeOverview: db.geo }));
vi.mock('@supabase/supabase-js', () => ({ createClient: db.client }));

function visit(path = '/', headers: HeadersInit = {}) {
  const url = new URL(path, 'https://culoca.com');
  return load({ url, request: new Request(url, { headers }), locals: {}, setHeaders: vi.fn() } as unknown as Parameters<typeof load>[0]);
}

it('shares only complete anonymous homepage data and retries after a failure', async () => {
  vi.useFakeTimers();
  try {
    db.geo.mockResolvedValue([]);
    const query = {
      from() { return this; },
      select() { return this; },
      eq() { return this; },
      is() { return this; },
      not() { return this; },
      order() { return this; },
      limit: vi.fn().mockResolvedValue({ data: [], count: 0 })
    };
    db.client.mockReturnValue(query);
    await Promise.all([visit(), visit()]);
    expect(db.client).toHaveBeenCalledTimes(1);
    await visit('/', { cookie: 'test=1' });
    await visit('/', { authorization: 'Bearer test' });
    await visit('/?code=test');
    await visit();
    expect(db.client).toHaveBeenCalledTimes(4);
    vi.advanceTimersByTime(30_001);
    db.geo.mockRejectedValueOnce(new Error('offline'));
    await expect(visit()).rejects.toThrow('offline');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    query.limit.mockResolvedValueOnce({ error: { message: 'partial' } });
    await visit();
    expect(log).toHaveBeenCalledOnce();
    await visit();
    await visit();
    expect(db.client).toHaveBeenCalledTimes(7);
  } finally {
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});
