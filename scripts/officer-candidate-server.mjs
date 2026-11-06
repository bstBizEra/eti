const target = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : undefined;
if (
  process.env.NODE_ENV !== 'test' ||
  !process.send ||
  !target ||
  !['127.0.0.1', 'localhost'].includes(target.hostname) ||
  !/^\/etravel_check_\d+_[0-9a-f]+$/.test(target.pathname)
)
  throw new Error('Officer candidate requires a disposable local synthetic database.');

const { createApp } = await import('../dist/server/app.js');
const { loadConfig } = await import('../dist/server/config.js');
const app = await createApp({
  ...loadConfig(),
  origin: 'http://127.0.0.1:5180',
  devLogin: true,
});
await app.listen(0, '127.0.0.1');
const memory = () => {
  const { rss, heapUsed } = process.memoryUsage();
  return { rss, heapUsed };
};
process.send({ event: 'ready', port: app.getHttpServer().address().port, memory: memory() });
const sampler = setInterval(() => process.send?.({ event: 'memory', memory: memory() }), 10);
process.on('disconnect', () => {
  clearInterval(sampler);
  void app.close().then(() => process.exit(0));
});
