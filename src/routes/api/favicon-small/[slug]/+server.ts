import { readPicture, photoTag } from '$lib/server/webPictureStore';
import { error } from '@sveltejs/kit';
import { supabase } from '$lib/supabaseClient';

export const GET = async ({ params }) => {
  const { slug } = params;

  console.log('🔍 Favicon API called with slug:', slug);

  if (!slug) {
    return new Response(null, {
      status: 400,
      headers: {
        'Content-Type': 'text/plain',
        'Cache-Control': 'public, max-age=3600'
      }
    });
  }

  try {
    // 1. Hole das Item aus der DB
    console.log('🔍 Querying database for slug:', slug);
    const { data: item, error: dbError } = await supabase
      .from('items')
      .select('id, type_id, path_64, path_512, title, original_name, is_private, admin_hidden, updated_at, created_at')
      .eq('slug', slug)
      .single();

    console.log('🔍 Database result:', { item, dbError });

    if (dbError || !item || item.is_private || item.admin_hidden) {
      console.log('🔍 Item not found for slug:', slug);
      return new Response(null, {
        status: 404,
        headers: {
          'Content-Type': 'text/plain',
          'Cache-Control': 'public, max-age=3600'
        }
      });
    }

    // 2. Verwende 64px-Bild falls verfügbar, sonst 512px
    let imagePath = item.path_64 || item.path_512;
    console.log('🔍 Image paths:', { path_64: item.path_64, path_512: item.path_512, selectedPath: imagePath });
    
    if (!imagePath) {
      console.log('🔍 No image path available');
      return new Response(null, {
        status: 404,
        headers: {
          'Content-Type': 'text/plain',
          'Cache-Control': 'public, max-age=3600'
        }
      });
    }

    const bucket = item.path_64 ? 'images-64' : 'images-512';
    const response = await readPicture(item, item.path_64 ? 64 : 512);
    if (!response) return new Response(null,{status:503,headers:{'Cache-Control':'no-store'}});
    if (!response.ok) {
      console.log('🔍 Failed to fetch image');
      return new Response(null, {
        status: 404,
        headers: {
          'Content-Type': 'text/plain',
          'Cache-Control': 'public, max-age=3600'
        }
      });
    }

    const imageBuffer = await response.arrayBuffer();
    console.log('🔍 Image buffer size:', imageBuffer.byteLength);

    // 5. Gib das Bild als Favicon zurück
    return new Response(imageBuffer, {
      status: 200,
      headers: {
        'Content-Type': response.headers.get('content-type') || 'image/jpeg',
        'Vercel-Cache-Tag': photoTag(item.id),
          'Cache-Control': 'public, max-age=300, s-maxage=86400',
        'Content-Disposition': 'inline',
        'Access-Control-Allow-Origin': '*',
        'X-Favicon-Source': `Item: ${item.id} (${bucket})`
      }
    });

  } catch (err) {
    console.error('Favicon generation error:', err);
    
    // Fallback: Return 404 instead of redirect to prevent 500 errors
    return new Response(null, {
      status: 404,
      headers: {
        'Content-Type': 'text/plain',
        'Cache-Control': 'public, max-age=3600'
      }
    });
  }
}; 