import { removePictures, requirePictureStore } from '$lib/server/webPictureStore';
import { json, error } from '@sveltejs/kit';
import { requireAdmin } from '$lib/server/authedSupabase';

// IDs of images without GPS data (failed uploads)
const failedImageIds = [
  '4617255f-4c47-4d17-85e2-ed15ca618727',
  'd793ab18-4043-4820-b372-738e57536797',
  'c7a0288f-a649-4de1-97fd-b34bf4c9079b',
  'cc5d4f00-3d77-4445-b433-4ee3325b3733',
  '822fa03b-e3aa-4879-a2d6-87ae7749b206'
];

export const POST = async ({ request }) => {
  const supabase = await requireAdmin(request);
  try {
    console.log('Starting cleanup of failed uploads...');
    const results = [];
    
    for (const imageId of failedImageIds) {
      console.log(`\nProcessing image: ${imageId}`);
      
      try {
        requirePictureStore();
        const { data: deleted, error: deleteDbError } = await supabase
          .from('items')
          .delete()
          .eq('id', imageId).select('id,path_64,path_512,path_2048,page_settings').maybeSingle();
        
        if (deleteDbError) {
          console.error(`Error deleting from database:`, deleteDbError);
          results.push({ id: imageId, status: 'error', message: deleteDbError.message });
        } else {
          if (!deleted) throw new Error('Item nicht gelöscht');
          if (!await removePictures(deleted)) throw new Error('Blob-Bereinigung ausstehend');
          console.log(`Successfully deleted image ${imageId} from database`);
          results.push({ id: imageId, status: 'deleted' });
        }
        
      } catch (error) {
        console.error(`Error processing image ${imageId}:`, error);
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        results.push({ id: imageId, status: 'error', message: errorMessage });
      }
    }
    
    console.log('\nCleanup completed!');
    return json({ 
      status: 'success', 
      message: 'Cleanup completed',
      results 
    });

  } catch (err) {
    console.error('Cleanup error:', err);
    const errorMessage = err instanceof Error ? err.message : 'Cleanup failed';
    return json({ 
      status: 'error', 
      message: errorMessage 
    }, { status: 500 });
  }
}; 