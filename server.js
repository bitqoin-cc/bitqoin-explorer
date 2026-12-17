import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handler as qrlHandler } from './netlify/functions/qrl.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

// Bridge /api/qrl (and /.netlify/functions/qrl) to the existing Quantascan function handler
async function handleQrlRequest(req, res) {
  try {
    const queryStringParameters = {};
    for (const [key, value] of Object.entries(req.query)) {
      queryStringParameters[key] = Array.isArray(value) ? String(value[0]) : String(value ?? '');
    }

    const result = await qrlHandler({
      httpMethod: req.method,
      queryStringParameters,
      headers: req.headers,
    });

    if (result.headers) {
      for (const [key, value] of Object.entries(result.headers)) {
        res.setHeader(key, value);
      }
    }

    res.status(result.statusCode || 200).send(result.body ?? '');
  } catch (err) {
    console.error('[server] Error in /api/qrl handler:', err);
    res.status(500).json({ error: 'Internal server error.' });
  }
}

app.all('/api/qrl', handleQrlRequest);
app.all('/.netlify/functions/qrl', handleQrlRequest);

// Serve only public static assets explicitly (avoid exposing server files or dotfiles)
const PUBLIC_FILES = new Set([
  '/explorer.html',
  '/bitqoin-brand.png',
  '/bitqoin-logo.png',
  '/bitqoin-wordmark.png',
  '/logo.png',
  '/robots.txt',
  '/sitemap.xml',
]);

app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'explorer.html'));
});

app.get('*', (req, res, next) => {
  if (PUBLIC_FILES.has(req.path)) {
    return res.sendFile(path.join(__dirname, req.path.slice(1)));
  }
  return next();
});

app.use((_req, res) => {
  res.status(404).send('Not Found');
});

app.listen(PORT, HOST, () => {
  console.log(`Bitqoin Explorer listening on http://${HOST}:${PORT}`);
});
