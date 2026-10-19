import { getLemonSqueezyConfig, isCulocaSalesEnabled } from '$lib/server/lemonSqueezy';
import { getPaddleConfig } from '$lib/server/paddle';

export type LicensePaymentProvider = 'lemon' | 'paddle';
export type LicensePricingConfig = {
	defaultStandardPriceCents: number;
	defaultExtendedPriceCents: number;
};

export function getLicensePaymentProvider(): LicensePaymentProvider {
	return process.env.CULOCA_PAYMENT_PROVIDER === 'paddle' ? 'paddle' : 'lemon';
}

export function getLicensePaymentConfig() {
	const provider = getLicensePaymentProvider();
	const config = provider === 'paddle' ? getPaddleConfig() : getLemonSqueezyConfig();
	return config ? { provider, config } : null;
}

export { isCulocaSalesEnabled };
