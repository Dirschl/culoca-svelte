import { json, error } from '@sveltejs/kit';
import { removePictures, requirePictureStore } from '$lib/server/webPictureStore';
import { requireAdmin } from '$lib/server/authedSupabase';

export const POST = async ({ request }) => {
  const supabase = await requireAdmin(request);
  try {
    console.log('Starting delete all images process...');

    requirePictureStore();
    // Bound the request to the original snapshot. Only clean up confirmed deletions.
    const ids:string[]=[];
    for (let offset=0;;offset+=500) {
      const { data, error } = await supabase.from('items').select('id').order('id').range(offset,offset+499);
      if (error) throw error;
      ids.push(...data.map(x=>x.id));
      if(data.length<500) break;
    }
    let deletedCount=0, cleanupPending=0;
    for(let i=0;i<ids.length;i+=40){
      const {data,error}=await supabase.from('items').delete().in('id',ids.slice(i,i+40))
        .select('id,path_64,path_512,path_2048,page_settings');
      if(error)throw error;
      deletedCount+=data.length;
      for(let j=0;j<data.length;j+=5){
        const completed=await Promise.all(data.slice(j,j+5).map(row=>removePictures(row)));
        cleanupPending+=completed.filter(ok=>!ok).length;
      }
    }
    return json({ status: 'success', message: `Successfully deleted ${deletedCount} images`, deletedCount,cleanupPending });
  } catch (err) {
    console.error('Delete all error:', err);
    const errorMessage = err instanceof Error ? err.message : 'Delete failed';
    return json({ 
      status: 'error', 
      message: errorMessage 
    }, { status: 500 });
  }
}; 