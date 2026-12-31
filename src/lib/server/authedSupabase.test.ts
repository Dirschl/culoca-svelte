import { beforeEach, describe, expect, it, vi } from 'vitest';
import { requireAdmin, requireItemMutation } from './authedSupabase';

const db = vi.hoisted(() => ({ auth: { getUser: vi.fn() }, rpc: vi.fn(), from: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => db }));
const request = new Request('https://example.test', { headers: { authorization: 'Bearer test' } });

describe('Culoca mutation authorization', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('PUBLIC_SUPABASE_URL', 'https://example.test');
    vi.stubEnv('PUBLIC_SUPABASE_ANON_KEY', 'anon');
    db.auth.getUser.mockResolvedValue({ data: { user: { id: 'actual' } }, error: null });
  });
  it('rejects missing and invalid credentials before reaching data', async () => {
    await expect(requireAdmin(new Request('https://example.test'))).rejects.toMatchObject({status:401});
    db.auth.getUser.mockResolvedValue({data:{user:null},error:{message:'invalid'}});
    await expect(requireItemMutation(request,'item','edit')).rejects.toMatchObject({status:401});
    expect(db.rpc).not.toHaveBeenCalled();
  });
  it('distinguishes editing and deleting for the verified user', async () => {
    db.rpc.mockResolvedValue({data:{edit:true,delete:false}});
    await expect(requireItemMutation(request,'item','edit')).resolves.toBe(db);
    expect(db.rpc).toHaveBeenCalledWith('get_unified_item_rights',{p_item_id:'item',p_user_id:'actual'});
    await expect(requireItemMutation(request,'item','delete')).rejects.toMatchObject({status:403});
  });
  it.each([2,3])('checks role %i before administrative actions', async role_id => {
    const eq = vi.fn(() => ({maybeSingle:async()=>({data:{role_id}})}));
    db.from.mockReturnValue({select:()=>({eq})});
    if (role_id === 3) await expect(requireAdmin(request)).resolves.toBe(db);
    else await expect(requireAdmin(request)).rejects.toMatchObject({status:403});
    expect(eq).toHaveBeenCalledWith('id','actual');
  });
});
