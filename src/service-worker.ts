/// <reference types="@sveltejs/kit" />
/// <reference lib="webworker" />

import { build, files, version } from '$service-worker';

const sw = self as unknown as ServiceWorkerGlobalScope;
const CACHE_NAME = `yg-os-cache-${version}`;
const ASSETS = [...build, ...files];
const ASSET_SET = new Set(ASSETS);

sw.addEventListener('install', (event) => {
	event.waitUntil(
		(async () => {
			const cache = await caches.open(CACHE_NAME);
			await Promise.allSettled(
				ASSETS.map(async (asset) => {
					try {
						await cache.add(asset);
					} catch {
						// Ignore individual non-critical asset failures so install completes cleanly
					}
				})
			);
		})()
	);
});

sw.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			const keys = await caches.keys();
			for (const key of keys) {
				if (key !== CACHE_NAME) {
					await caches.delete(key);
				}
			}
			await sw.clients.claim();
		})()
	);
});

sw.addEventListener('message', (event) => {
	if (event.data && event.data.type === 'SKIP_WAITING') {
		sw.skipWaiting();
	}
});

sw.addEventListener('fetch', (event) => {
	const req = event.request;
	if (req.method !== 'GET') return;

	const url = new URL(req.url);
	if (url.origin !== sw.location.origin) return;

	event.respondWith(
		(async () => {
			const cache = await caches.open(CACHE_NAME);

			if (ASSET_SET.has(url.pathname)) {
				const cached = await cache.match(req);
				if (cached) return cached;
			}

			try {
				const response = await fetch(req);
				if (response.status === 200) {
					cache.put(req, response.clone());
				}
				return response;
			} catch {
				const cached = await cache.match(req);
				if (cached) return cached;
				if (req.mode === 'navigate') {
					const fallback = (await cache.match('./')) || (await cache.match('/'));
					if (fallback) return fallback;
				}
				return new Response('Offline', { status: 503, statusText: 'Offline' });
			}
		})()
	);
});
