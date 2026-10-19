<script lang="ts">
	import { onMount } from 'svelte';

	export let data: {
		clientToken: string;
		environment: 'sandbox' | 'live';
		successUrl: string;
	};

	let errorMessage = '';

	type PaddleWindow = Window & {
		Paddle?: {
			Environment: { set(value: 'sandbox'): void };
			Initialize(options: Record<string, unknown>): void;
		};
	};

	function loadPaddleJs(): Promise<void> {
		return new Promise((resolve, reject) => {
			if ((window as PaddleWindow).Paddle) return resolve();
			const script = document.createElement('script');
			script.src = 'https://cdn.paddle.com/paddle/v2/paddle.js';
			script.onload = () => resolve();
			script.onerror = () => reject(new Error('Paddle.js konnte nicht geladen werden.'));
			document.head.appendChild(script);
		});
	}

	onMount(async () => {
		try {
			await loadPaddleJs();
			const paddle = (window as PaddleWindow).Paddle;
			if (!paddle) throw new Error('Paddle.js ist nicht verfügbar.');
			if (data.environment === 'sandbox') paddle.Environment.set('sandbox');
			paddle.Initialize({
				token: data.clientToken,
				checkout: {
					settings: {
						displayMode: 'overlay',
						variant: 'one-page',
						theme: 'dark',
						locale: 'de',
						successUrl: data.successUrl,
						showAddTaxId: true
					}
				}
			});
		} catch (error) {
			errorMessage = error instanceof Error ? error.message : 'Checkout konnte nicht geladen werden.';
		}
	});
</script>

<svelte:head>
	<title>Sicher bezahlen | Culoca</title>
	<meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main class="checkout-shell">
	<section class="checkout-card">
		<h1>Sicher bezahlen</h1>
		{#if errorMessage}
			<p class="error" role="alert">{errorMessage}</p>
		{:else}
			<div class="spinner" aria-hidden="true"></div>
			<p>Der sichere Paddle-Checkout wird geladen …</p>
			<p class="hint">Paddle verarbeitet die Zahlung und stellt die Steuerrechnung aus.</p>
		{/if}
	</section>
</main>

<style>
	.checkout-shell {
		min-height: 100vh;
		display: grid;
		place-items: center;
		padding: 2rem;
		background: #0d1117;
		color: #f5f7fa;
	}
	.checkout-card {
		width: min(100%, 42rem);
		padding: 2.5rem;
		text-align: center;
		border: 1px solid #2a313d;
		border-radius: 18px;
		background: #151b23;
		box-shadow: 0 20px 60px rgba(0, 0, 0, 0.35);
	}
	h1 { margin: 0 0 1rem; }
	.spinner {
		width: 2.25rem;
		height: 2.25rem;
		margin: 1.5rem auto;
		border: 3px solid #354052;
		border-top-color: #ee7221;
		border-radius: 50%;
		animation: spin 0.8s linear infinite;
	}
	.hint { color: #aab3c2; font-size: 0.9rem; }
	.error { color: #ff9b9b; }
	@keyframes spin { to { transform: rotate(360deg); } }
</style>
