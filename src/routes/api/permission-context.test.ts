import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as admin } from './check-admin-permission/+server';
import { GET as stats } from './download-stats/[itemId]/+server';

const mock = vi.hoisted(() => ({
  create: vi.fn(), auth: { getUser: vi.fn() }, rpc: vi.fn(), from: vi.fn()
}));
vi.mock('@supabase/supabase-js', () => ({createClient: mock.create}));
const event = (authorized = true) => ({
  request: new Request('https://example.test', {headers: authorized ? {Authorization:'Bearer example'} : {}}),
  params: {itemId:'all'}
}) as Parameters<typeof stats>[0];

describe('Permission RPC context', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('PUBLIC_SUPABASE_URL','https://example.test');
    vi.stubEnv('PUBLIC_SUPABASE_ANON_KEY','anon');
    mock.create.mockReturnValue(mock);
    mock.auth.getUser.mockResolvedValue({data:{user:{id:'verified'}}});
    mock.rpc.mockResolvedValue({data:true});
  });
  it('rejects anonymous access before contacting the database', async () => {
    expect((await stats(event(false))).status).toBe(401);
    expect(await (await admin(event(false) as unknown as Parameters<typeof admin>[0])).json()).toEqual({hasAdminPermission:false});
    expect(mock.create).not.toHaveBeenCalled();
  });
  it('binds the admin lookup to the verified caller',async () => {
    await admin(event() as unknown as Parameters<typeof admin>[0]);
    expect(mock.create.mock.calls[0][2].global.headers.Authorization).toBe('Bearer example');
    expect(mock.rpc).toHaveBeenCalledWith('has_permission',{user_id:'verified',permission_name:'admin'});
  });
  it('binds statistics to the session and denies global stats to regular users',async () => {
    mock.from.mockReturnValue({select:()=>({eq:()=>({single:async()=>({data:{role_id:2}})})})});
    expect((await stats(event())).status).toBe(403);
    expect(mock.create.mock.calls[0][2].global.headers.Authorization).toBe('Bearer example');
    expect(mock.rpc).not.toHaveBeenCalled();
  });
});
