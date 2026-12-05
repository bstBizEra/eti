import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { buildInfo, installProcessHandlers, log } from './observability.js';
installProcessHandlers();
const config = loadConfig();
const app = await createApp(config);
await app.listen(config.port, config.production ? '0.0.0.0' : '127.0.0.1');
const build = buildInfo();
log('info', 'server.started', {
  port: config.port,
  mode: config.production ? 'live' : 'demonstration',
  version: build.version,
  gitSha: build.gitSha,
  metricsEnabled: !!config.metricsToken,
});
if (process.env.METRICS_TOKEN && !config.metricsToken)
  log('warn', 'metrics.disabled', { reason: 'METRICS_TOKEN shorter than 32 characters' });
