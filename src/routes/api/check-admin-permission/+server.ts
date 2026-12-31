import { json } from '@sveltejs/kit';
import type { RequestHandler } from '@sveltejs/kit';
import { createAuthedSupabaseFromRequest, requireAuthedUser } from '$lib/server/authedSupabase';

export const GET: RequestHandler = async ({ request }) => {
  try {
    if (!request.headers.get('authorization')?.startsWith('Bearer ')) {
      return json({ hasAdminPermission: false });
    }
    const supabase = createAuthedSupabaseFromRequest(request);
    const user = await requireAuthedUser(supabase);

    // Check if user has admin permission
    const { data: hasPermission, error } = await supabase.rpc('has_permission', {
      user_id: user.id,
      permission_name: 'admin'
    });

    if (error) {
      console.error('Admin permission check error:', error);
      return json({ hasAdminPermission: false });
    }

    return json({ hasAdminPermission: hasPermission || false });

  } catch (error) {
    console.error('Admin permission check failed:', error);
    return json({ hasAdminPermission: false });
  }
}; 
