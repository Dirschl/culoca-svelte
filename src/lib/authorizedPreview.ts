import { authFetch } from './authFetch';

// Public images use the browser cache. Restricted previews require an authenticated same-origin fetch.
export function authorizedPreview(node: HTMLImageElement) {
	let local: string | undefined;
	let destroyed = false;
	function release() {
		if (local) URL.revokeObjectURL(local);
		local = undefined;
	}
	async function retry() {
		if (!node.src || node.src.startsWith('blob:')) return;
		const source = node.src;
		const url = new URL(source);
		if (!url.pathname.startsWith('/images/embed/')) return;
		try {
			const response = await authFetch(url.pathname + '?private=1', { cache: 'no-store' });
			if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) return;
			const body = await response.blob();
			if (destroyed || node.src !== source) return;
			release();
			local = URL.createObjectURL(body);
			node.src = local;
		} catch {
			/* Leave the unavailable preview hidden. */
		}
	}
	node.addEventListener('error', retry);
	if (node.complete && !node.naturalWidth) void retry();
	return {
		destroy() {
			destroyed = true;
			node.removeEventListener('error', retry);
			release();
		}
	};
}
