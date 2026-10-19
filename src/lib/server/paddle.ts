import { createHmac, timingSafeEqual } from 'node:crypto';
import { parseCartLineItemsJson, type CartLinePayload } from '$lib/licensing/cart';

export type PaddleConfig = {
	apiKey: string;
	clientToken: string;
	webhookSecret: string;
	environment: 'sandbox' | 'live';
	defaultStandardPriceCents: number;
	defaultExtendedPriceCents: number;
};

export function getPaddleConfig(): PaddleConfig | null {
	const apiKey = process.env.PADDLE_API_KEY?.trim();
	const clientToken = process.env.PADDLE_CLIENT_TOKEN?.trim();
	if (!apiKey || !clientToken) return null;

	return {
		apiKey,
		clientToken,
		webhookSecret: process.env.PADDLE_WEBHOOK_SECRET?.trim() || '',
		environment: process.env.PADDLE_ENVIRONMENT === 'sandbox' ? 'sandbox' : 'live',
		defaultStandardPriceCents: Number(process.env.CULOCA_LICENSE_STANDARD_PRICE_CENTS || 2900),
		defaultExtendedPriceCents: Number(process.env.CULOCA_LICENSE_EXTENDED_PRICE_CENTS || 9900)
	};
}

export type PaddleCheckoutItem = {
	name: string;
	description: string;
	priceCents: number;
	previewImageUrl?: string | null;
	custom?: Record<string, string>;
};

export type CreatePaddleCheckoutInput = {
	items: PaddleCheckoutItem[];
	checkoutPageUrl: string;
	custom: Record<string, string>;
};

export type CreatePaddleCheckoutResult = {
	checkoutUrl: string;
	checkoutId: string;
};

function clean(value: string, maxLength: number): string {
	return value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

export async function createPaddleCheckout(
	config: PaddleConfig,
	input: CreatePaddleCheckoutInput
): Promise<CreatePaddleCheckoutResult> {
	if (!input.items.length) throw new Error('Paddle checkout requires at least one item');

	const body = {
		items: input.items.map((item) => ({
			quantity: 1,
			price: {
				description: 'Culoca digital image license',
				name: 'One-time purchase',
				billing_cycle: null,
				tax_mode: 'internal',
				unit_price: {
					amount: String(item.priceCents),
					currency_code: 'EUR'
				},
				product: {
					name: clean(item.name, 200),
					description: clean(item.description, 2048),
					tax_category: 'digital-goods',
					...(item.previewImageUrl ? { image_url: item.previewImageUrl } : {}),
					...(item.custom ? { custom_data: item.custom } : {})
				}
			}
		})),
		collection_mode: 'automatic',
		custom_data: input.custom,
		checkout: { url: input.checkoutPageUrl }
	};

	const baseUrl = config.environment === 'sandbox' ? 'https://sandbox-api.paddle.com' : 'https://api.paddle.com';
	const response = await fetch(`${baseUrl}/transactions`, {
		method: 'POST',
		headers: {
			Accept: 'application/json',
			'Content-Type': 'application/json',
			Authorization: `Bearer ${config.apiKey}`
		},
		body: JSON.stringify(body)
	});

	if (!response.ok) {
		const payload = (await response.json().catch(() => null)) as
			| { error?: { detail?: string; code?: string } }
			| null;
		const detail = payload?.error?.detail || payload?.error?.code || `HTTP ${response.status}`;
		throw new Error(`Paddle checkout failed: ${detail}`);
	}

	const payload = (await response.json()) as {
		data?: { id?: string; checkout?: { url?: string } };
	};
	const checkoutId = payload.data?.id;
	const checkoutUrl = payload.data?.checkout?.url;
	if (!checkoutId || !checkoutUrl) throw new Error('Paddle transaction response missing checkout URL');

	return { checkoutUrl, checkoutId };
}

export function verifyPaddleWebhookSignature(
	rawBody: string,
	signatureHeader: string | null,
	secret: string,
	nowSeconds = Math.floor(Date.now() / 1000)
): boolean {
	if (!secret || !signatureHeader) return false;

	let timestamp = '';
	const signatures: string[] = [];
	for (const part of signatureHeader.split(';')) {
		const [key, value = ''] = part.trim().split('=', 2);
		if (key === 'ts') timestamp = value;
		if (key === 'h1' && value) signatures.push(value);
	}
	if (!/^\d+$/.test(timestamp) || signatures.length === 0) return false;
	if (Math.abs(nowSeconds - Number(timestamp)) > 300) return false;

	const expected = createHmac('sha256', secret).update(`${timestamp}:${rawBody}`).digest('hex');
	return signatures.some((candidate) => {
		if (!/^[a-f0-9]{64}$/i.test(candidate)) return false;
		try {
			return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(candidate, 'hex'));
		} catch {
			return false;
		}
	});
}

export type PaddleWebhookPayload = {
	event_type?: string;
	data?: Record<string, unknown>;
};

export type ParsedPaddleOrder = {
	buyerUserId: string;
	mode: 'cart' | 'single';
	lineItems: CartLinePayload[];
};

export function parsePaddleOrder(payload: PaddleWebhookPayload): ParsedPaddleOrder | null {
	const data = payload.data || {};
	const custom =
		data.custom_data && typeof data.custom_data === 'object'
			? (data.custom_data as Record<string, unknown>)
			: null;
	if (!custom?.buyer_user_id) return null;

	const buyerUserId = String(custom.buyer_user_id);
	if (custom.checkout_mode === 'cart' && custom.line_items) {
		const lineItems = parseCartLineItemsJson(String(custom.line_items));
		return lineItems.length ? { buyerUserId, mode: 'cart', lineItems } : null;
	}

	if (custom.item_id && (custom.license_tier === 'standard' || custom.license_tier === 'extended')) {
		const priceCents = Number(custom.price_cents || 0);
		return {
			buyerUserId,
			mode: 'single',
			lineItems: [
				{
					item_id: String(custom.item_id),
					license_tier: custom.license_tier,
					price_cents: Number.isFinite(priceCents) && priceCents >= 100 ? priceCents : 0
				}
			]
		};
	}

	return null;
}

export function validatePaddleTransaction(
	payload: PaddleWebhookPayload,
	order: ParsedPaddleOrder
): string | null {
	const data = payload.data || {};
	if (data.status !== 'completed') return 'Transaction is not completed';
	if (data.currency_code !== 'EUR') return 'Transaction currency mismatch';

	const details = data.details && typeof data.details === 'object' ? (data.details as Record<string, unknown>) : {};
	const totals = details.totals && typeof details.totals === 'object' ? (details.totals as Record<string, unknown>) : {};
	const total = Number(totals.total ?? -1);
	const expected = order.lineItems.reduce((sum, line) => sum + line.price_cents, 0);
	if (!Number.isFinite(total) || total !== expected) return 'Transaction total mismatch';

	return null;
}
