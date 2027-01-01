/**
 * Fighter Workout System - Service Worker v6.0
 * Network-first HTML, Cache-first assets, Stale-while-revalidate data
 * Update detection with client notification
 */

const CACHE_NAME = 'fighter-workout-v7';
const ASSETS_TO_CACHE = [
    './',
    './index.html',
    './manifest.json',
    './assets/css/style.css',
    './assets/js/app.js',
    './assets/data/workout.json'
];

// Cache strategies
const STRATEGIES = {
    html: 'network-first',
    assets: 'cache-first',
    data: 'stale-while-revalidate'
};

// Install - cache core assets
self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => {
                console.log('[SW v5] Caching core assets');
                return cache.addAll(ASSETS_TO_CACHE.map(url => new Request(url, { credentials: 'same-origin' })));
            })
            .then(() => self.skipWaiting())
            .catch(err => console.error('[SW v5] Install failed:', err))
    );
});

// Activate - clean old caches, claim clients
self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((cacheNames) => {
                return Promise.all(
                    cacheNames
                        .filter((name) => name !== CACHE_NAME && name.startsWith('fighter-workout-'))
                        .map((name) => {
                            console.log('[SW v5] Deleting old cache:', name);
                            return caches.delete(name);
                        })
                );
            })
            .then(() => self.clients.claim())
            .then(() => {
                console.log('[SW v5] Activated and claiming clients');
                // Notify all clients that SW is ready
                return self.clients.matchAll().then(clients => {
                    clients.forEach(client => client.postMessage({ type: 'sw-activated' }));
                });
            })
            .catch(err => console.error('[SW v5] Activate failed:', err))
    );
});

// Fetch with strategy-based caching
self.addEventListener('fetch', (event) => {
    const { request } = event;
    const url = new URL(request.url);

    // Skip non-GET requests
    if (request.method !== 'GET') return;

    // Skip non-http(s) requests (chrome-extension, etc.)
    if (!url.protocol.startsWith('http')) return;

    // Skip cross-origin requests (fonts, analytics)
    if (url.origin !== location.origin) return;

    // Determine strategy based on request type
    let strategy = STRATEGIES.assets;
    const isHTML = request.headers.get('accept')?.includes('text/html') || request.mode === 'navigate';
    const isData = url.pathname.endsWith('.json') || url.pathname.includes('/api/');

    if (isHTML) strategy = STRATEGIES.html;
    else if (isData) strategy = STRATEGIES.data;

    event.respondWith(handleRequest(request, strategy));
});

async function handleRequest(request, strategy) {
    const cache = await caches.open(CACHE_NAME);

    switch (strategy) {
        case 'network-first':
            return networkFirst(request, cache);
        case 'cache-first':
            return cacheFirst(request, cache);
        case 'stale-while-revalidate':
            return staleWhileRevalidate(request, cache);
        default:
            return networkFirst(request, cache);
    }
}

// Network first: try network, fallback to cache
async function networkFirst(request, cache) {
    try {
        const response = await fetch(request);
        if (response.ok) {
            cache.put(request, response.clone());
        }
        return response;
    } catch (err) {
        console.warn('[SW v5] Network failed, trying cache:', request.url, err);
        const cached = await cache.match(request);
        if (cached) return cached;
        // Return offline fallback for HTML
        if (request.mode === 'navigate' || request.headers.get('accept')?.includes('text/html')) {
            return cache.match('./index.html');
        }
        throw err;
    }
}

// Cache first: try cache, fallback to network
async function cacheFirst(request, cache) {
    const cached = await cache.match(request);
    if (cached) {
        // Optional: update cache in background
        fetch(request).then(response => {
            if (response.ok) cache.put(request, response.clone());
        }).catch(() => {});
        return cached;
    }
    try {
        const response = await fetch(request);
        if (response.ok) cache.put(request, response.clone());
        return response;
    } catch (err) {
        console.error('[SW v5] Cache first failed:', request.url, err);
        throw err;
    }
}

// Stale while revalidate: return cache immediately, update in background
async function staleWhileRevalidate(request, cache) {
    const cached = await cache.match(request);
    const fetchPromise = fetch(request).then(response => {
        if (response.ok) cache.put(request, response.clone());
        return response;
    }).catch(() => cached);
    return cached || fetchPromise;
}

// Handle messages from clients
self.addEventListener('message', (event) => {
    const data = event.data;
    if (!data) return;

    switch (data.type) {
        case 'skipWaiting':
            self.skipWaiting();
            break;
        case 'check-update':
            checkForUpdate().then(hasUpdate => {
                event.ports[0]?.postMessage({ type: 'update-check', hasUpdate });
            });
            break;
        case 'claim-clients':
            self.clients.claim();
            break;
    }
});

// Periodic update check
async function checkForUpdate() {
    try {
        const reg = await self.registration.update();
        return !!reg;
    } catch (err) {
        console.warn('[SW v5] Update check failed:', err);
        return false;
    }
}

// Notify clients of available update
async function notifyClientsOfUpdate() {
    const clients = await self.clients.matchAll();
    clients.forEach(client => {
        client.postMessage({ type: 'update-available' });
    });
}

// Check for updates when SW becomes active
self.addEventListener('activate', () => {
    // Check for updates after activation
    setTimeout(() => {
        checkForUpdate().then(hasUpdate => {
            if (hasUpdate) notifyClientsOfUpdate();
        });
    }, 5000);
});

// Background sync for offline data (if supported)
self.addEventListener('sync', (event) => {
    if (event.tag === 'sync-workout-data') {
        event.waitUntil(syncWorkoutData());
    }
});

async function syncWorkoutData() {
    // Placeholder for future IndexedDB sync
    console.log('[SW v5] Background sync triggered');
}