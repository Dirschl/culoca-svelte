import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { getPaddleConfig } from '$lib/server/paddle';
import { absoluteUrl } from '$lib/seo/site';

export const load: PageServerLoad = async () => {
	const config = getPaddleConfig();
	if (!config) throw error(503, 'Paddle ist noch nicht konfiguriert.');

	return {
		clientToken: config.clientToken,
		environment: config.environment,
		successUrl: absoluteUrl('/dashboard?section=licenses&purchase=success')
	};
};
