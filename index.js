/**
 * Cloudflare Worker v8.0 - ROBUST MODE
 * 
 * 1. LOGGED-IN PROTECTION: Strictly bypasses ALL optimizations for logged-in users (fixes Admin Bar).
 * 2. ASSET HANDLING: Enforces cache headers (fixes "Cache TTL: None").
 * 3. HTML OPTIMIZATION: Applies delayed scripts/deferred CSS for guests.
 * 4. PLUGIN COMPATIBILITY: Respects Super Page Cache headers.
 */

const CONFIG = {
  // Cache Policy
  cache: {
    images: 31536000, // 1 Year
    fonts: 31536000,  // 1 Year
    cssJs: 2592000,   // 30 Days
  },

  // Bypass paths
  bypassPaths: [
    '/wp-admin', '/wp-login.php', '/wp-cron.php',
    '/xmlrpc.php', '/wp-json', '/wp-includes'
  ],

  // Cookie names that indicate a logged-in user
  bypassCookies: [
    'wordpress_logged_in_',
    'wp-settings-',
    'wordpress_sec_',
    'comment_author_'
  ],

  // DEFER CSS
  deferCSS: [
    'breakdance-woocommerce.css',
    'gravity-forms-theme-framework',
    'gravity-forms-theme-foundation',
    'gravity-forms-orbital-theme',
    'gravity-forms-theme-reset',
    'jquery-ui.min.css',
    'swiper-bundle.min.css',
    'awesome-menu.css',
    'amadeus-flight-search.css',
    'accordion.css',
    'tabs.css',
    'popups.css',
    'fancy-background.css',
    'entrance.css',
    'breakdance-swiper-preset-defaults',
    'brands.css',
    '/css/post-',
  ],

  // CRITICAL CSS (Never defer)
  criticalCSS: [
    'normalize.min.css',
    'global-settings.css',
    'presets.css',
    'selectors.css',
  ],

  // DELAY SCRIPTS (Interaction only)
  delayScripts: [
    'gtag', 'google-analytics', 'googletagmanager', 'analytics.google.com', 'gtm.js',
    'facebook', 'fbevents', 'connect.facebook',
    'bitrix24', 'b24',
    'iyzipay',
    'hotjar', 'clarity.ms', 'tawk.to', 'crisp.chat', 'intercom',
    'zendesk', 'drift', 'hubspot', 'mixpanel',
    'doubleclick', 'googlesyndication', 'adsbygoogle',
  ],

  neverDelay: [
    'jquery.min.js', 'jquery.js', 'wp-includes/js/jquery',
  ],

  preconnect: [
    'https://fonts.googleapis.com',
    'https://fonts.gstatic.com',
    'https://www.googletagmanager.com',
    'https://cdn.iyzipay.com',
    'https://cdn.bitrix24.com.tr',
  ]
};

// ===========================================
// MAIN WORKER LOGIC
// ===========================================
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const cookieHeader = request.headers.get('Cookie') || '';

    // 1. ASSET HANDLING (Images, CSS, JS)
    // Enforce 1-year cache headers
    if (/\.(jpg|jpeg|png|gif|webp|svg|css|js|woff|woff2|ttf|eot|ico|mp4|pdf)$/i.test(url.pathname)) {
      request = new Request(request, { cf: { cacheEverything: true, cacheTtl: 31536000 } });
      return handleAsset(request, ctx, url);
    }

    // 2. BYPASS LOGIC (Admin, Logged-in Users)
    // If logged in, pass through COMPLETELY (no optimizations)
    if (
      request.method !== 'GET' ||
      CONFIG.bypassPaths.some(p => url.pathname.startsWith(p)) ||
      CONFIG.bypassCookies.some(c => cookieHeader.includes(c))
    ) {
      return fetch(request);
    }

    // 3. HTML OPTIMIZATION (Guests Only)
    return handleHtml(request, ctx);
  }
};

/**
 * Handle Static Assets
 * Forces strict cache headers
 */
async function handleAsset(request, ctx, url) {
  const cache = caches.default;
  let response = await cache.match(request);
  if (response) return response;

  response = await fetch(request);
  if (!response.ok) return response;

  const headers = new Headers(response.headers);
  const ext = url.pathname.split('.').pop().toLowerCase();

  let maxAge = CONFIG.cache.cssJs;
  if (['webp', 'jpg', 'jpeg', 'png', 'gif', 'svg', 'woff', 'woff2', 'ttf', 'eot', 'ico'].includes(ext)) {
    maxAge = CONFIG.cache.images;
  }

  // FORCE HEADERS
  headers.set('Cache-Control', `public, max-age=${maxAge}, immutable`);
  headers.set('CDN-Cache-Control', `public, max-age=${maxAge}`);
  headers.set('Expires', new Date(Date.now() + maxAge * 1000).toUTCString());
  headers.set('Vary', 'Accept-Encoding');

  const cachedResponse = new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });

  ctx.waitUntil(cache.put(request, cachedResponse.clone()));
  return cachedResponse;
}

/**
 * Handle HTML for Guests
 * Applies PageSpeed optimizations
 */
async function handleHtml(request, ctx) {
  const cache = caches.default;
  const url = new URL(request.url);

  // 1. Try Cache First
  let cachedResponse = await cache.match(request);
  if (cachedResponse) {
    const newHeaders = new Headers(cachedResponse.headers);
    newHeaders.set('X-Worker-Cache', 'Hit');
    return new Response(cachedResponse.body, {
      status: cachedResponse.status,
      statusText: cachedResponse.statusText,
      headers: newHeaders
    });
  }

  // 2. Fetch from Origin
  let response;
  try {
    response = await fetch(request);
  } catch (e) {
    return new Response('Origin Error', { status: 502 });
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('text/html') || response.status !== 200) {
    return response;
  }

  // 3. Apply Optimizations
  const transformed = new HTMLRewriter()
    .on('head', new HeadHandler())
    .on('body', new BodyHandler())
    .on('link[rel="stylesheet"]', new StylesheetHandler())
    .on('img', new ImageHandler())
    .on('iframe', new IframeHandler())
    .on('script[src]', new ScriptHandler())
    .transform(response);

  // 4. Prepare Response Headers
  const newHeaders = new Headers(response.headers);
  newHeaders.set('X-Optimized-By', 'Cloudflare-Worker-v8.0-Robust');
  newHeaders.set('X-Worker-Cache', 'Miss');

  // 5. Cache Handling (Respect Plugin Headers)
  // Check for s-maxage or max-age to allow caching
  const cacheControl = newHeaders.get('Cache-Control') || '';
  const cdnCacheControl = newHeaders.get('CDN-Cache-Control') || '';

  // Only cache if public and has TTL, or if plugin explicitly says so
  // Super Page Cache plugin usually sets "s-maxage" or "CDN-Cache-Control"
  const isCacheable = (cacheControl.includes('public') || cacheControl.includes('s-maxage') || cdnCacheControl.includes('max-age')) &&
    !cacheControl.includes('no-store') &&
    !cacheControl.includes('private');

  if (isCacheable) {
    // We create a cacheable response object.
    const responseToCache = new Response(transformed.body, {
      status: response.status,
      statusText: response.statusText,
      headers: newHeaders
    });

    // Clone it: One for the cache, one for the browser
    const responseForClient = responseToCache.clone();

    ctx.waitUntil(cache.put(request, responseToCache));
    return responseForClient;
  }

  // If not cacheable, just return transformed
  return new Response(transformed.body, {
    status: response.status,
    statusText: response.statusText,
    headers: newHeaders
  });
}

// ===========================================
// HANDLERS
// ===========================================

const DELAYED_LOADER = `
<script id="delayed-loader">
(function(){
  var loaded = false;
  function loadDelayed() {
    if (loaded) return;
    loaded = true;
    document.querySelectorAll('script[data-delayed-src]').forEach(function(el) {
      if(el.getAttribute('type') === 'text/delayed-script') {
        var s = document.createElement('script');
        s.src = el.getAttribute('data-delayed-src');
        s.async = true;
        document.body.appendChild(s);
        el.remove();
      }
    });
  }
  ['scroll','click','mousemove','touchstart'].forEach(e => 
    window.addEventListener(e, loadDelayed, {once:true, passive:true})
  );
  setTimeout(loadDelayed, 3500);
})();
</script>`;

class HeadHandler {
  element(e) {
    if (this.done) return; this.done = true;
    const links = CONFIG.preconnect.map(d => `<link rel="preconnect" href="${d}" crossorigin>`).join('');
    e.prepend(`<!-- Worker v8.0 -->${links}<link rel="dns-prefetch" href="//www.google-analytics.com">`, { html: true });
  }
}

class BodyHandler {
  element(e) {
    if (this.done) return; this.done = true;
    e.append(DELAYED_LOADER, { html: true });
  }
}

class StylesheetHandler {
  element(e) {
    const href = e.getAttribute('href') || '';
    if (href.includes('admin-bar') || href.includes('dashicons')) { e.remove(); return; } // Remove admin bar for guests

    if (CONFIG.criticalCSS.some(c => href.includes(c))) return;

    if (CONFIG.deferCSS.some(c => href.includes(c)) || href.includes('fonts.googleapis.com')) {
      e.setAttribute('media', 'print');
      e.setAttribute('onload', "this.media='all'");
      e.after(`<noscript><link rel="stylesheet" href="${href}"></noscript>`, { html: true });
    }
  }
}

class ScriptHandler {
  element(e) {
    const src = e.getAttribute('src') || '';
    if (!src || CONFIG.neverDelay.some(n => src.includes(n))) return;

    if (CONFIG.delayScripts.some(d => src.includes(d))) {
      e.setAttribute('data-delayed-src', src);
      e.removeAttribute('src');
      e.setAttribute('type', 'text/delayed-script');
    } else if (src.includes('jquery-migrate')) {
      e.setAttribute('defer', '');
    }
  }
}

class ImageHandler {
  constructor() { this.count = 0; }
  element(e) {
    this.count++;
    const src = e.getAttribute('src') || '';
    if (!e.hasAttribute('width')) {
      const m = src.match(/[-_](\d{2,4})x(\d{2,4})\./);
      if (m) { e.setAttribute('width', m[1]); e.setAttribute('height', m[2]); }
    }
    if (!e.hasAttribute('loading')) {
      if (this.count <= 2) { e.setAttribute('loading', 'eager'); e.setAttribute('fetchpriority', 'high'); }
      else { e.setAttribute('loading', 'lazy'); }
    }
  }
}

class IframeHandler {
  element(e) { if (!e.hasAttribute('loading')) e.setAttribute('loading', 'lazy'); }
}
