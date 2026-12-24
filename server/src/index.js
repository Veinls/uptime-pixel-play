import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';

const PORT = Number(process.env.PORT ?? 3001);
const HOST = process.env.HOST ?? '0.0.0.0';
const DB_PATH = process.env.DB_PATH ?? fileURLToPath(new URL('../data/uptime.db', import.meta.url));
const AUTH_RATE_LIMIT = Number(process.env.AUTH_RATE_LIMIT ?? 20);
const TRUST_PROXY = process.env.TRUST_PROXY === '1' || process.env.TRUST_PROXY === 'true';

const app = createApp({ dbPath: DB_PATH, authRateLimit: AUTH_RATE_LIMIT, trustProxy: TRUST_PROXY });

app.server.listen(PORT, HOST, () => {
  console.log(`Uptime Pixel Play API слушает http://${HOST}:${PORT} (база: ${DB_PATH})`);
});

let stopping = false;

async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`Получен ${signal}, останавливаемся...`);
  try {
    await app.close();
    console.log('Сервер остановлен.');
    process.exit(0);
  } catch (err) {
    console.error('Ошибка при остановке:', err);
    process.exit(1);
  }
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
