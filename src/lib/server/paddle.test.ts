import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	createPaddleCheckout,
	parsePaddleOrder,
	validatePaddleTransaction,
	verifyPaddleWebhookSignature,
	type PaddleConfig
} from './paddle';

const config: PaddleConfig = {
	apiKey: 'pdl_test_key',
	clientToken: 'test_client_token',
	webhookSecret: 'secret',
	environment: 'sandbox',
	defaultStandardPriceCents: 2900,
	defaultExtendedPriceCents: 9900
};

afterEach(() => vi.restoreAllMocks());

describe('Paddle integration', () => {
	it('verifies signed webhooks with timestamp tolerance', () => {
		const body = JSON.stringify({ event_type: 'transaction.completed' });
		const timestamp = 1_700_000_000;
		const signature = createHmac('sha256', config.webhookSecret)
			.update(`${timestamp}:${body}`)
			.digest('hex');
		expect(
			verifyPaddleWebhookSignature(body, `ts=${timestamp};h1=${signature}`, config.webhookSecret, timestamp)
		).toBe(true);
		expect(
			verifyPaddleWebhookSignature(`${body}x`, `ts=${timestamp};h1=${signature}`, config.webhookSecret, timestamp)
		).toBe(false);
	});

	it('parses and validates completed cart transactions', () => {
		const payload = {
			event_type: 'transaction.completed',
			data: {
				id: 'txn_01example',
				status: 'completed',
				currency_code: 'EUR',
				details: { totals: { total: '12800' } },
				custom_data: {
					checkout_mode: 'cart',
					buyer_user_id: 'buyer-1',
					line_items: JSON.stringify([
						{ item_id: 'item-1', license_tier: 'standard', price_cents: 2900 },
						{ item_id: 'item-2', license_tier: 'extended', price_cents: 9900 }
					])
				}
			}
		};
		const order = parsePaddleOrder(payload);
		expect(order?.lineItems).toHaveLength(2);
		expect(order && validatePaddleTransaction(payload, order)).toBeNull();
	});

	it('creates itemized tax-inclusive digital-goods transactions', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_url: string, init?: RequestInit) => {
				const body = JSON.parse(String(init?.body));
				expect(body.items).toHaveLength(2);
				expect(body.items[0].price.tax_mode).toBe('internal');
				expect(body.items[0].price.product.tax_category).toBe('digital-goods');
				expect(body.checkout.url).toBe('https://culoca.com/checkout/paddle');
				return new Response(
					JSON.stringify({
						data: {
							id: 'txn_01example',
							checkout: { url: 'https://culoca.com/checkout/paddle?_ptxn=txn_01example' }
						}
					}),
					{ status: 201, headers: { 'Content-Type': 'application/json' } }
				);
			})
		);

		const result = await createPaddleCheckout(config, {
			items: [
				{ name: 'Standardlizenz: Foto 1', description: 'Foto 1', priceCents: 2900 },
				{ name: 'Erweiterte Lizenz: Foto 2', description: 'Foto 2', priceCents: 9900 }
			],
			checkoutPageUrl: 'https://culoca.com/checkout/paddle',
			custom: { checkout_mode: 'cart', buyer_user_id: 'buyer-1' }
		});

		expect(result.checkoutId).toBe('txn_01example');
	});
});
