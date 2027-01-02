// Node 24. Run from a trusted local shell with the project's OIDC development identity.
// Dry run by default. Only copy verified public derivatives. Never edit the DB or originals.
import { readFile, appendFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { get, list } from '@vercel/blob';
import { enrolled, pictureKey, sizes, storeId, writePicture } from '../src/lib/server/webPictureStore.ts';

const args = new Set(process.argv.slice(2));
const apply = args.has('--apply');
const host = process.env.SUPABASE_URL;
const credential = process.env.SUPABASE_SERVICE_ROLE_KEY;
const store = storeId();
if (host !== 'https://caskhmcbvtevdwsolvwk.supabase.co' || !credential ||
	(apply && (!store || store !== process.env.EXPECTED_BLOB_STORE_ID))) throw Error('Check Culoca project and target store');
const auth = { apikey: credential, Authorization: 'Bearer ' + credential };
const hash = data => createHash('sha256').update(data).digest('hex');
const jobs = [];
for (let offset=0; ; offset+=500) {
	const params = new URLSearchParams({
		select:'id,path_64,path_512,path_2048,updated_at,created_at,is_private,admin_hidden',
		type_id:'eq.1',slug:'not.is.null',and:'(or(is_private.is.null,is_private.eq.false),or(admin_hidden.is.null,admin_hidden.eq.false))',
		order:'id.asc',limit:500,offset
	});
	const r=await fetch(host+'/rest/v1/items?'+params,{headers:auth,redirect:'error',signal:AbortSignal.timeout(15000)});
	if (!r.ok) throw Error('Inventory HTTP '+r.status);
	const rows=await r.json();
	for (const item of rows) {
		if (!enrolled(item.id)) continue;
		for (const size of sizes) {
			const key=pictureKey(item,size);
			if (key) jobs.push({item,size,key});
		}
	}
	if (rows.length<500) break;
	await sleep(160);
}
console.log('Public web derivatives',jobs.length,'photos',new Set(jobs.map(x=>x.item.id)).size);
if (!apply) process.exit(0);
if (!process.env.PHOTO_SYNC_LOG || !jobs.length || jobs.length > Number(process.env.PHOTO_SYNC_LIMIT || 300)) throw Error('Check transfer limit and log');
const done=new Map();
try {
	for(const line of (await readFile(process.env.PHOTO_SYNC_LOG,'utf8')).trim().split('\n').filter(Boolean)) {
		const r=JSON.parse(line);
		if(r.store===store && r.verified) done.set(r.key,r);
	}
} catch(e) { if(e.code!=='ENOENT') throw e; }
const existing=new Map();
let cursor;
do {
	const r=await list({storeId:store,prefix:'photos/v1/',cursor});
	for (const x of r.blobs) existing.set(x.pathname,x);
	cursor=r.hasMore?r.cursor:undefined;
} while(cursor);
let count=0, failed=0, bytes=0, position=0;
async function copy({item,size,key}) {
	const previous=existing.get(key);
	if(previous && done.get(key)?.etag===previous.etag && previous.size===done.get(key)?.bytes) return;
	const path=item['path_'+size];
	const r=await fetch(host+'/storage/v1/object/authenticated/images-'+size+'/'+encodeURIComponent(path),{
		headers:auth,redirect:'error',signal:AbortSignal.timeout(20000)
	});
	if(!r.ok||!r.headers.get('content-type')?.startsWith('image/')) throw Error('Source HTTP '+r.status);
	const data=Buffer.from(await r.arrayBuffer());
	const format=path.split('.').pop().toLowerCase();
	const valid=format==='webp'?data.toString('ascii',8,12)==='WEBP':format==='png'?data.subarray(1,4).toString()==='PNG':data[0]===255&&data[1]===216;
	if(!valid || data.length>10000000) throw Error('Source format/size');
	if(!previous) await writePicture(item,size,data);
	const check=await get(key,{storeId:store,access:'private',useCache:false,abortSignal:AbortSignal.timeout(20000)});
	if(check?.statusCode!==200 || check.blob.size!==data.length || hash(Buffer.from(await new Response(check.stream).arrayBuffer()))!==hash(data)) throw Error('Verification failed');
	await appendFile(process.env.PHOTO_SYNC_LOG,JSON.stringify({store,key,etag:check.blob.etag,bytes:data.length,sha256:hash(data),verified:true})+'\n',{mode:0o600});
	bytes+=data.length;
}
async function worker() {
	while(position<jobs.length && failed<5) {
		const j=jobs[position++];
		try{await copy(j)}catch(e){
			console.error(j.key, /^(Source |Verification)/.test(e.message)?e.message:e.name);
			failed++;
		}
		if(++count%100===0)console.log({count,failed,bytes});
		await sleep(55);
	}
}
await Promise.all(Array.from({length:Math.min(8,Number(process.env.PHOTO_SYNC_WORKERS||4))},worker));
console.log({count,failed,bytes});
if(failed || count!==jobs.length) process.exitCode=1;
