import { readAuthorizedPicture, pictureFields } from '$lib/server/webPictureStore';
import { replacePictures } from '$lib/server/webPictureStore';
import { resizeJPG, getImageQualitySettings } from '$lib/image';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { createClient } from '@supabase/supabase-js';
import sharp from 'sharp';

const supabaseUrl = (process.env.PUBLIC_SUPABASE_URL || process.env.VITE_SUPABASE_URL) || 'https://caskhmcbvtevdwsolvwk.supabase.co';
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

export const POST: RequestHandler = async ({ params, request }) => {
  try {
    const { id } = params;
    // Token aus dem Header extrahieren
    const authHeader = request.headers.get('authorization');
    const token = authHeader?.replace('Bearer ', '');
    
    // Supabase-Client mit Service Role Key für Storage-Operationen
    const supabase = supabaseServiceKey ? createClient(supabaseUrl, supabaseServiceKey) : null;
    if (!supabase) {
      return json({ success: false, error: 'Missing service role key' }, { status: 500 });
    }
    
    // User prüfen mit separatem Client für Auth
    const authSupabase = createClient(supabaseUrl, (process.env.PUBLIC_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY) || 'dummy-key-for-build', {
      global: { headers: { Authorization: `Bearer ${token}` } }
    });
    
    const { data: { user }, error: authError } = await authSupabase.auth.getUser();
    if (authError || !user) {
      return json({ success: false, error: 'Authentication required' }, { status: 401 });
    }

    // Bilddaten holen (Service Role Key umgeht RLS)
    const { data: image, error: dbError } = await supabase
      .from('items')
      .select('*')
      .eq('id', id)
      .single();
    if (dbError || !image) {
      return json({ success: false, error: 'Image not found' }, { status: 404 });
    }
    // Berechtigung prüfen
    const isCreator = user.id === image.profile_id;
    const isDeveloper = user.id === '0ceb2320-0553-463b-971a-a0eef5ecdf09';
    if (!isCreator && !isDeveloper) {
      return json({ success: false, error: 'Permission denied' }, { status: 403 });
    }

    if(image.page_settings?.panorama?.enabled) return json({success:false,error:'360°-Panoramen können nicht um 90° gedreht werden.'},{status:400});
    // Rotate once, then derive both thumbnails from the same largest available source.
    const source = await readAuthorizedPicture(image, 2048);
    if (!source) return json({success:false,error:'Hauptbild fehlt'}, {status:404});
    const buffer = Buffer.from(await source.arrayBuffer());
    const rotated = await sharp(buffer).rotate(270).png().toBuffer();
    const settings = getImageQualitySettings();
    const variants = await resizeJPG(rotated);
    await replacePictures(supabase, image, {
      64: variants[settings.format64 + '64'],
      512: variants[settings.format512 + '512'],
      2048: variants[settings.format2048 + '2048']
    }, {width:image.height,height:image.width}, pictureFields);
    return json({ success:true, message:'Successfully rotated 3/3 images',successCount:3,totalCount:3 });
  } catch (err) {
    console.error('Rotation failed',err);
    return json({success:false,error:'Drehung fehlgeschlagen'}, {status:500});
  }
};
