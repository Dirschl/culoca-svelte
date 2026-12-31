import { json } from '@sveltejs/kit';
import { createClient } from '@supabase/supabase-js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, getClientAddress }) => {
  // Create Supabase client directly
  const supabaseUrl =
    process.env.PUBLIC_SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    import.meta.env.PUBLIC_SUPABASE_URL ||
    import.meta.env.VITE_SUPABASE_URL;
  const supabaseKey =
    process.env.PUBLIC_SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    import.meta.env.PUBLIC_SUPABASE_ANON_KEY ||
    import.meta.env.VITE_SUPABASE_ANON_KEY;
  
  if (!supabaseUrl || !supabaseKey) {
    console.error('[Log Item View] Missing Supabase environment variables');
    return json({ error: 'Server configuration error' }, { status: 500 });
  }
  
  const authorization = request.headers.get('authorization');
  const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false },
    global: { headers: authorization ? { Authorization: authorization } : {} }
  });

  try {
    let visitorId: string | null = null;
    if (authorization) {
      if (!authorization.startsWith('Bearer ')) return json({ error: 'Invalid session' }, { status: 401 });
      const { data, error } = await supabase.auth.getUser();
      if (error || !data.user) return json({ error: 'Invalid session' }, { status: 401 });
      visitorId = data.user.id;
    }
    const { itemId, referer, userAgent, visitorLat, visitorLon } = await request.json();

    if (!itemId) {
      return json({ error: 'Item ID is required' }, { status: 400 });
    }

    // Get visitor information
    const clientAddress = getClientAddress();
    const refererUrl = referer || request.headers.get('referer') || null;
    const userAgentString = userAgent || request.headers.get('user-agent') || null;

    // Determine visitor type based on visitorId
    const visitorType = visitorId ? 'authenticated' : 'anonymous';

    const { data: itemOwner } = await supabase
      .from('items')
      .select('profile_id, user_id')
      .eq('id', itemId)
      .maybeSingle();
    
    if (!itemOwner) return json({ error: 'Item not found' }, { status: 404 });

    // Validate GPS coordinates more strictly
    let validLat = null;
    let validLon = null;
    
    if (visitorLat !== null && visitorLat !== undefined && 
        visitorLon !== null && visitorLon !== undefined) {
      const lat = parseFloat(visitorLat);
      const lon = parseFloat(visitorLon);
      
      // More strict validation - ensure coordinates are reasonable and not 0,0
      if (!isNaN(lat) && !isNaN(lon) && 
          lat >= -90 && lat <= 90 && 
          lon >= -180 && lon <= 180 &&
          (lat !== 0 || lon !== 0) && // Avoid 0,0 coordinates
          Math.abs(lat) > 0.001 && Math.abs(lon) > 0.001) { // Avoid very small coordinates
        validLat = lat;
        validLon = lon;
      }
    }

    const { error } = await supabase.rpc('log_item_view', {
      p_item_id: itemId,
      p_visitor_id: visitorId || null,
      p_referer: refererUrl,
      p_user_agent: userAgentString,
      p_ip_address: clientAddress,
      p_visitor_lat: validLat,
      p_visitor_lon: validLon
    });

    // Strategy 2: If GPS function fails, try without GPS parameters
    if (error) {
      console.log('[Log Item View] GPS function failed, trying without GPS:', error.message);
      
      const { error: fallbackError } = await supabase.rpc('log_item_view', {
        p_item_id: itemId,
        p_visitor_id: visitorId || null,
        p_referer: refererUrl,
        p_user_agent: userAgentString,
        p_ip_address: clientAddress
      });
      
      if (fallbackError) {
        console.log('[Log Item View] Basic function also failed, trying direct insert:', fallbackError.message);
        
        // Strategy 3: Direct insert into item_views table
        // Visitors have insert permission, but may not read tracking rows.
        const { error: insertError } = await supabase.from('item_views').insert({
          item_id: itemId,
          visitor_id: visitorId,
          referer: refererUrl,
          user_agent: userAgentString,
          ip_address: clientAddress
        });
        if (insertError) return json({ error: 'Failed to log item view' }, { status: 500 });
      }
    }

    try {
      const { error: eventError } = await supabase.from('item_events').insert({
        item_id: itemId,
        actor_user_id: visitorId || null,
        owner_user_id: itemOwner?.profile_id || itemOwner?.user_id || null,
        event_type: 'item_view',
        source: visitorType,
        metadata: {
          referer: refererUrl,
          user_agent: userAgentString,
          has_gps: !!(validLat && validLon),
          visitor_lat: validLat,
          visitor_lon: validLon
        }
      });
      if (eventError) throw eventError;
    } catch (eventError) {
      console.warn('[Log Item View] Failed to log item event:', eventError);
    }
    
    return json({ 
      success: true, 
      visitorType,
      hasGps: !!(validLat && validLon),
      coordinates: { lat: validLat, lon: validLon },
      strategy: 'success'
    });
  } catch (error) {
    console.error('[Log Item View] Unexpected error:', error);
    return json({ 
      error: 'Internal server error', 
      strategy: 'unexpected_error'
    }, { status: 500 });
  }
}; 
