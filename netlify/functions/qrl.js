/**
 * Netlify Serverless Function: QRL Explorer API Bridge
 * Endpoint: /.netlify/functions/qrl (and /api/qrl via netlify.toml)
 *
 * Supported queries:
 *   ?type=blockheight
 *   ?type=address&q=Q...
 *   ?type=block&q=4461209
 *   ?type=tx&q=<64-hex-char-hash>
 */

const UPSTREAM_BASE = 'https://explorer.theqrl.org/api';
const FETCH_TIMEOUT_MS = 9000;
const MAX_CACHE_ENTRIES = 250;

// In-memory cache shared across warm invocations of this function instance.
// Key -> { expiresAt: number, data: unknown }
const memoryCache = new Map();

// Per-action TTLs (in seconds) and HTTP Cache-Control headers.
const CACHE_POLICY = {
  blockheight: {
    ttlSec: 30,
    header: 'public, max-age=30, s-maxage=30, stale-while-revalidate=30',
  },
  address: {
    ttlSec: 30,
    header: 'public, max-age=30, s-maxage=30, stale-while-revalidate=30',
  },
  block: {
    ttlSec: 600,
    header: 'public, max-age=600, s-maxage=3600, stale-while-revalidate=600',
  },
  tx: {
    ttlSec: 600,
    header: 'public, max-age=600, s-maxage=3600, stale-while-revalidate=600',
  },
};

const BASE_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function jsonResponse(statusCode, payload, extraHeaders = {}) {
  return {
    statusCode,
    headers: {
      ...BASE_HEADERS,
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
    body: JSON.stringify(payload),
  };
}

/**
 * Validates `type` and `q`, returning either { upstreamUrl, cacheKey } or { error }.
 */
function buildUpstreamRequest(rawType, rawQuery) {
  const type = String(rawType || '').trim().toLowerCase();
  const q = String(rawQuery || '').trim();

  if (!Object.prototype.hasOwnProperty.call(CACHE_POLICY, type)) {
    return {
      error: 'Unsupported or missing "type". Expected one of: blockheight, address, block, tx.',
    };
  }

  if (type === 'blockheight') {
    return {
      type,
      cacheKey: 'blockheight',
      upstreamUrl: `${UPSTREAM_BASE}/blockheight`,
    };
  }

  if (!q) {
    return {
      error: `Missing required query parameter "q" for type "${type}".`,
    };
  }

  if (type === 'address') {
    // QRL addresses start with "Q" followed by hexadecimal characters (standard 78 hex chars).
    if (!/^Q[0-9a-fA-F]{70,84}$/.test(q)) {
      return {
        error: 'Malformed QRL address. Expected an address starting with "Q" followed by hex characters.',
      };
    }
    return {
      type,
      cacheKey: `address:${q}`,
      upstreamUrl: `${UPSTREAM_BASE}/a/${encodeURIComponent(q)}`,
    };
  }

  if (type === 'block') {
    // Non-negative integer block height (strip optional leading "#").
    const normalizedBlock = q.replace(/^#/, '');
    if (!/^\d{1,12}$/.test(normalizedBlock)) {
      return {
        error: 'Malformed block number. Expected a non-negative integer.',
      };
    }
    return {
      type,
      cacheKey: `block:${normalizedBlock}`,
      upstreamUrl: `${UPSTREAM_BASE}/block/${encodeURIComponent(normalizedBlock)}`,
    };
  }

  if (type === 'tx') {
    // QRL transaction hashes are 64 hexadecimal characters (allow optional 0x prefix).
    const normalizedTx = q.replace(/^0x/i, '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(normalizedTx)) {
      return {
        error: 'Malformed transaction hash. Expected a 64-character hexadecimal hash.',
      };
    }
    return {
      type,
      cacheKey: `tx:${normalizedTx}`,
      upstreamUrl: `${UPSTREAM_BASE}/tx/${encodeURIComponent(normalizedTx)}`,
    };
  }

  return { error: 'Invalid request parameters.' };
}

function getCached(cacheKey) {
  const entry = memoryCache.get(cacheKey);
  if (!entry) return null;

  if (Date.now() >= entry.expiresAt) {
    memoryCache.delete(cacheKey);
    return null;
  }

  return entry.data;
}

function setCached(cacheKey, data, ttlSec) {
  // Keep in-memory cache bounded so warm instances stay lightweight.
  if (memoryCache.size >= MAX_CACHE_ENTRIES && !memoryCache.has(cacheKey)) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey !== undefined) {
      memoryCache.delete(oldestKey);
    }
  }

  memoryCache.set(cacheKey, {
    data,
    expiresAt: Date.now() + ttlSec * 1000,
  });
}

async function fetchUpstreamJson(url) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'BitqoinExplorer-NetlifyBridge/1.0',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
      };
    }

    const data = await response.json();
    return { ok: true, data };
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function handler(event) {
  // Handle CORS preflight cleanly.
  if (event.httpMethod === 'OPTIONS') {
    return {
      statusCode: 204,
      headers: BASE_HEADERS,
      body: '',
    };
  }

  if (event.httpMethod && event.httpMethod !== 'GET') {
    return jsonResponse(405, {
      error: 'Method not allowed. Use GET.',
    });
  }

  const params = event.queryStringParameters || {};
  const parsed = buildUpstreamRequest(params.type, params.q);

  if (parsed.error) {
    return jsonResponse(400, { error: parsed.error });
  }

  const policy = CACHE_POLICY[parsed.type];

  // Return cached response when fresh.
  const cachedData = getCached(parsed.cacheKey);
  if (cachedData !== null) {
    return jsonResponse(200, cachedData, {
      'Cache-Control': policy.header,
      'X-Cache': 'HIT',
    });
  }

  try {
    const result = await fetchUpstreamJson(parsed.upstreamUrl);

    if (!result.ok) {
      if (result.status === 404) {
        return jsonResponse(404, {
          error: 'Record not found on QRL Explorer.',
          type: parsed.type,
        });
      }

      return jsonResponse(502, {
        error: `QRL Explorer upstream returned HTTP ${result.status}.`,
        type: parsed.type,
      });
    }

    setCached(parsed.cacheKey, result.data, policy.ttlSec);

    return jsonResponse(200, result.data, {
      'Cache-Control': policy.header,
      'X-Cache': 'MISS',
    });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return jsonResponse(504, {
        error: `QRL Explorer upstream timed out after ${FETCH_TIMEOUT_MS / 1000} seconds.`,
        type: parsed.type,
      });
    }

    return jsonResponse(502, {
      error: 'Unable to reach QRL Explorer upstream API or parse its JSON response.',
      type: parsed.type,
    });
  }
}
