/**
 * Netlify Serverless Function: Bitqoin (BTQ) Explorer API Bridge (Quantascan)
 * Endpoint: /.netlify/functions/qrl (and /api/qrl via netlify.toml)
 */

const UPSTREAM_BASE = 'https://quantascan.io/api/v1/qrl';
const BTQ_TOKEN_ID = '359d3191aaa1f0800f78ba6bead09470736575a9dac774ff2a210d6de8bf7640';
const FETCH_TIMEOUT_MS = 9000;
const MAX_CACHE_ENTRIES = 250;

const memoryCache = new Map();

const CACHE_POLICY = {
  blockheight: { ttlSec: 30, header: 'public, max-age=30, s-maxage=30, stale-while-revalidate=30' },
  address: { ttlSec: 30, header: 'public, max-age=30, s-maxage=30, stale-while-revalidate=30' },
  block: { ttlSec: 600, header: 'public, max-age=600, s-maxage=3600, stale-while-revalidate=600' },
  tx: { ttlSec: 600, header: 'public, max-age=600, s-maxage=3600, stale-while-revalidate=600' },
};

const BASE_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': 'https://explorer.bitqoin.cc',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function jsonResponse(statusCode, payload, extraHeaders = {}) {
  return {
    statusCode,
    headers: { ...BASE_HEADERS, 'Cache-Control': 'no-store', ...extraHeaders },
    body: JSON.stringify(payload),
  };
}

function toUnixSeconds(isoString) {
  if (!isoString) return '0';
  const normalized = isoString.endsWith('Z') ? isoString : `${isoString}Z`;
  const ms = Date.parse(normalized);
  return Number.isNaN(ms) ? '0' : String(Math.floor(ms / 1000));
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
  if (memoryCache.size >= MAX_CACHE_ENTRIES && !memoryCache.has(cacheKey)) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey !== undefined) memoryCache.delete(oldestKey);
  }
  memoryCache.set(cacheKey, { data, expiresAt: Date.now() + ttlSec * 1000 });
}

async function fetchQuantascan(path, apiKey) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(`${UPSTREAM_BASE}${path}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
    });
    if (!response.ok) return { ok: false, status: response.status };
    const data = await response.json();
    return { ok: true, data };
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function handler(event) {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: BASE_HEADERS, body: '' };
  }
  if (event.httpMethod && event.httpMethod !== 'GET') {
    return jsonResponse(405, { error: 'Method not allowed. Use GET.' });
  }

  const apiKey = process.env.QUANTASCAN_API_KEY;
  if (!apiKey) {
    return jsonResponse(500, { error: 'Server is missing QUANTASCAN_API_KEY.' });
  }

  const params = event.queryStringParameters || {};
  const type = String(params.type || '').trim().toLowerCase();
  const q = String(params.q || '').trim();

  if (!Object.prototype.hasOwnProperty.call(CACHE_POLICY, type)) {
    return jsonResponse(400, { error: 'Unsupported or missing "type".' });
  }

  const cacheKey = type === 'blockheight' ? 'blockheight' : `${type}:${q}`;
  const policy = CACHE_POLICY[type];
  const cached = getCached(cacheKey);
  if (cached !== null) {
    return jsonResponse(200, cached, { 'Cache-Control': policy.header, 'X-Cache': 'HIT' });
  }

  try {
    let payload;

    if (type === 'blockheight') {
      const res = await fetchQuantascan('/blocks/latest', apiKey);
      if (!res.ok) return jsonResponse(res.status === 404 ? 404 : 502, { error: `Quantascan returned HTTP ${res.status}.` });
      payload = {
        found: true,
        blockheight: res.data.height,
        block_hash: res.data.block_hash,
        timestamp: res.data.timestamp,
      };
    } else if (type === 'block') {
      const blockNum = q.replace(/^#/, '');
      if (!/^\d{1,12}$/.test(blockNum)) return jsonResponse(400, { error: 'Malformed block number.' });
      const res = await fetchQuantascan(`/blocks/${encodeURIComponent(blockNum)}`, apiKey);
      if (!res.ok) return jsonResponse(res.status === 404 ? 404 : 502, { error: `Quantascan returned HTTP ${res.status}.` });
      const b = res.data;
      const header = {
        block_number: String(b.height),
        hash_header: b.block_hash || '',
        hash_header_prev: b.parent_hash || '',
        timestamp_seconds: toUnixSeconds(b.timestamp),
      };
      const txs = Array.from({ length: Number(b.tx_count || 0) }, () => ({}));
      payload = {
        found: true,
        header,
        transactions: txs,
        block: { header, transactions: txs },
      };
    } else if (type === 'tx') {
      const txHash = q.replace(/^0x/i, '').toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(txHash)) return jsonResponse(400, { error: 'Malformed transaction hash.' });
      const res = await fetchQuantascan(`/transactions/${encodeURIComponent(txHash)}`, apiKey);
      if (!res.ok) return jsonResponse(res.status === 404 ? 404 : 502, { error: `Quantascan returned HTTP ${res.status}.` });
      const t = res.data;

      let tokenData = null;
      if (txHash === BTQ_TOKEN_ID) {
        const tokRes = await fetchQuantascan(`/tokens/${BTQ_TOKEN_ID}`, apiKey);
        if (tokRes.ok) {
          let initialBalances = [];
          try {
            initialBalances = JSON.parse(tokRes.data.initial_balances || '[]');
          } catch (_) {}
          tokenData = {
            symbol: tokRes.data.symbol || 'BTQ',
            name: tokRes.data.name || 'Bitqoin',
            decimals: String(tokRes.data.decimals ?? 8),
            owner: tokRes.data.owner || t.from_addr,
            initial_balances: initialBalances,
          };
        }
      }

      const recipients = Array.isArray(t.recipients) ? t.recipients : [];
      const toAddr = t.to_addr || (recipients[0] && recipients[0].to_addr) || '';
      const addrsTo = recipients.map((r) => r && r.to_addr).filter(Boolean);
      const amounts = recipients.map((r) => r && r.value).filter((v) => v !== undefined && v !== null);
      let parsedPayload = null;
      if (typeof t.payload_json === 'string' && t.payload_json.trim()) {
        try { parsedPayload = JSON.parse(t.payload_json); } catch (_) {}
      }
      const tokenTxhash = (parsedPayload && parsedPayload.token_txhash) || (t.token && t.token.id) || '';
      const resolvedToken = tokenData || (t.token && typeof t.token === 'object' ? t.token : null);
      const transferToken = (t.tx_type === 'transfer_token' || addrsTo.length > 0 || tokenTxhash)
        ? {
            token_txhash: tokenTxhash,
            addrs_to: addrsTo.length ? addrsTo : (toAddr ? [toAddr] : []),
            amounts: amounts.length ? amounts : (t.value !== undefined && t.value !== null ? [String(t.value)] : []),
          }
        : undefined;

      payload = {
        found: true,
        transaction: {
          addr_from: t.from_addr || '',
          to_addr: toAddr,
          recipients,
          header: {
            block_number: String(t.height || ''),
            hash_header: t.block_hash || '',
            timestamp_seconds: toUnixSeconds(t.timestamp),
          },
          tx: {
            transaction_hash: t.tx_hash || txHash,
            fee: String(Number(t.fee || 0) / 1e9),
            nonce: String(t.nonce ?? ''),
            transactionType: t.tx_type || 'transfer',
            to_addr: toAddr,
            ...(transferToken ? { transfer_token: transferToken } : {}),
            ...(resolvedToken ? { token: resolvedToken } : {}),
          },
        },
      };
    } else if (type === 'address') {
      if (!/^Q[0-9a-fA-F]{70,84}$/.test(q)) return jsonResponse(400, { error: 'Malformed QRL address.' });
      const [addrRes, holdersRes] = await Promise.all([
        fetchQuantascan(`/addresses/${encodeURIComponent(q)}`, apiKey),
        fetchQuantascan(`/tokens/${BTQ_TOKEN_ID}/holders?limit=100`, apiKey),
      ]);
      if (!addrRes.ok) return jsonResponse(addrRes.status === 404 ? 404 : 502, { error: `Quantascan returned HTTP ${addrRes.status}.` });

      const a = addrRes.data;
      let btqBalanceRaw = '0';
      if (holdersRes.ok && Array.isArray(holdersRes.data.items)) {
        const match = holdersRes.data.items.find((item) => item.holder && item.holder.toLowerCase() === q.toLowerCase());
        if (match && match.balance) btqBalanceRaw = String(match.balance);
      }

      payload = {
        state: {
          address: a.address || q,
          balance: String(a.balance || '0'),
          nonce: String(a.tx_sent_count || 0),
          used_ots_key_count: String(a.tx_sent_count || 0),
          transaction_hash_count: String(a.tx_count || 0),
          tokens_count: btqBalanceRaw !== '0' ? '1' : '0',
          tokens: btqBalanceRaw !== '0' ? { [BTQ_TOKEN_ID]: btqBalanceRaw } : {},
        },
        btq_balance_raw: btqBalanceRaw,
        isMultisig: false,
      };
    }

    setCached(cacheKey, payload, policy.ttlSec);
    return jsonResponse(200, payload, { 'Cache-Control': policy.header, 'X-Cache': 'MISS' });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return jsonResponse(504, { error: 'Quantascan API timed out.' });
    }
    return jsonResponse(502, { error: 'Unable to reach Quantascan API.' });
  }
}
