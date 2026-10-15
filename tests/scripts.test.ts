import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

test('unsafe seed and unknown commands are refused before opening any database connection', async () => {
  let connections = 0;
  const server = createServer((socket) => {
    connections++;
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const local = `postgresql://synthetic:synthetic@127.0.0.1:${port}/etravel_check_123_abcdef`;
  try {
    for (const [command, environment, target, message] of [
      ['seed', 'production', local, 'Explicit seed requires'],
      [
        'seed',
        'test',
        local.replace('/etravel_check_123_abcdef', '/etravel'),
        'Explicit seed requires',
      ],
      [
        'seed',
        'test',
        'postgresql://synthetic:synthetic@invalid.example/etravel_check_123_abcdef',
        'Explicit seed requires',
      ],
      ['unknown', 'test', local, 'Choose setup, migrate, seed or stop'],
    ]) {
      await assert.rejects(
        promisify(execFile)(process.execPath, ['--import', 'tsx', 'scripts/database.ts', command], {
          env: { ...process.env, NODE_ENV: environment, DATABASE_URL: target },
          windowsHide: true,
          timeout: 10000,
        }),
        (error: unknown) => String((error as { stderr: string }).stderr).includes(message),
      );
    }
    assert.equal(connections, 0);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
