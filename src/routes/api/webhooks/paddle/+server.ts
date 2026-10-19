import { error, json, type RequestHandler } from '@sveltejs/kit';
import {
	getPaddleConfig,
	parsePaddleOrder,
	validatePaddleTransaction,
	verifyPaddleWebhookSignature,
	type PaddleWebhookPayload
} from '$lib/server/paddle';
import { grantLicensePurchase, revokeLicenseByOrderId } from '$lib/server/licensePurchases';
import { supabaseAdmin } from '$lib/supabaseAdmin';

export const POST: RequestHandler = async ({ request }) => {
	const config = getPaddleConfig();
	if (!config?.webhookSecret) throw error(503, 'Webhook not configured');

	const rawBody = await request.text();
	if (!verifyPaddleWebhookSignature(rawBody, request.headers.get('paddle-signature'), config.webhookSecret)) {
		throw error(401, 'Invalid webhook signature');
	}

	let payload: PaddleWebhookPayload;
	try {
		payload = JSON.parse(rawBody) as PaddleWebhookPayload;
	} catch {
		throw error(400, 'Invalid JSON');
	}

	if (payload.event_type === 'transaction.completed') {
		const order = parsePaddleOrder(payload);
		if (!order) throw error(400, 'Missing transaction context');
		const validationError = validatePaddleTransaction(payload, order);
		if (validationError) throw error(400, validationError);

		const data = payload.data || {};
		const transactionId = String(data.id || '');
		if (!transactionId) throw error(400, 'Missing transaction id');
		let granted = 0;

		for (const line of order.lineItems) {
			let sellerProfileId: string | null = null;
			if (supabaseAdmin) {
				const { data: itemRow } = await supabaseAdmin
					.from('items')
					.select('profile_id')
					.eq('id', line.item_id)
					.maybeSingle();
				sellerProfileId = itemRow?.profile_id ?? null;
			}

			await grantLicensePurchase({
				buyerUserId: order.buyerUserId,
				itemId: line.item_id,
				sellerProfileId,
				licenseTier: line.license_tier,
				providerOrderId: transactionId,
				providerOrderNumber: transactionId,
				providerCustomerId: data.customer_id != null ? String(data.customer_id) : null,
				priceCents: line.price_cents,
				currency: String(data.currency_code || 'EUR'),
				metadata: { provider: 'paddle', event: payload.event_type, checkout_mode: order.mode }
			});
			granted += 1;
		}

		if (order.mode === 'cart' && supabaseAdmin) {
			await supabaseAdmin.from('license_cart_items').delete().eq('user_id', order.buyerUserId);
		}

		return json({ ok: true, granted });
	}

	if (payload.event_type === 'adjustment.created' || payload.event_type === 'adjustment.updated') {
		const data = payload.data || {};
		if (data.action === 'refund' && data.status === 'approved' && data.type === 'full') {
			const transactionId = String(data.transaction_id || '');
			if (!transactionId) throw error(400, 'Missing transaction id');
			await revokeLicenseByOrderId(transactionId);
			return json({ ok: true, revoked: true });
		}
	}

	return json({ ok: true, ignored: payload.event_type || '' });
};
