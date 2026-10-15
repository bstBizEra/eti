import { createApp } from './app.js';
import { loadConfig } from './config.js';
const config = loadConfig();
const app = await createApp(config);
await app.listen(config.port, config.production ? '0.0.0.0' : '127.0.0.1');
console.log(
  JSON.stringify({
    event: 'server.started',
    port: config.port,
    mode: config.production ? 'live' : 'demonstration',
  }),
);
