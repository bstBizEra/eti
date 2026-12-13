import { createHmac, hkdfSync } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { Context } from '../shared/contracts.js';
import { fail } from './auth.js';
import { encrypt } from './domain.js';

// Push device registration (ADR-096, migration 078). The app sends its push token after the
// user allows notifications; the token is sealed with the data key and found again by a keyed
// hash, so a copied database neither reveals nor lets anyone search for a device token. The
// runtime role writes only through push_device_register / push_device_remove, for the
// signed-in user. Registering does not send anything: delivery is the worker's job.

/** Expo push tokens, or a raw FCM / APNs token for a future direct adapter. */
const tokenPattern = /^(?:Expo(?:nent)?PushToken\[[A-Za-z0-9_-]{10,200}\]|[A-Za-z0-9_:-]{32,512})$/;

export const pushDeviceBody = z
  .object({
    token: z.string().max(512).regex(tokenPattern),
    platform: z.enum(['ios', 'android']),
  })
  .strict();
export const pushDeviceRemoveBody = z
  .object({ token: z.string().max(512).regex(tokenPattern) })
  .strict();

function tokenKey(dataKey: string) {
  return Buffer.from(
    hkdfSync(
      'sha256',
      Buffer.from(dataKey, 'base64'),
      Buffer.alloc(0),
      'etravel-push-device-v1',
      32,
    ),
  );
}
/** Keyed hash of a device token: one row per device, never searchable without the key. */
export const pushTokenHash = (dataKey: string, token: string) =>
  createHmac('sha256', tokenKey(dataKey)).update(token).digest('hex');
/** The additional data that binds a sealed token to its user. */
export const pushTokenAad = (userId: string) => `push-device:${userId}`;

export async function registerPushDevice(
  db: PoolClient,
  ctx: Pick<Context, 'userId'>,
  dataKey: string,
  body: unknown,
) {
  const parsed = pushDeviceBody.safeParse(body);
  if (!parsed.success) fail(422, 'INVALID_DEVICE', 'A push token and platform are required.');
  const { token, platform } = parsed.data!;
  const sealed = encrypt({ token }, pushTokenAad(ctx.userId), dataKey);
  const { rows } = await db.query<{ id: string }>('SELECT push_device_register($1,$2,$3) AS id', [
    pushTokenHash(dataKey, token),
    sealed,
    platform,
  ]);
  return { registered: true, deviceId: rows[0].id };
}

export async function removePushDevice(db: PoolClient, dataKey: string, body: unknown) {
  const parsed = pushDeviceRemoveBody.safeParse(body);
  if (!parsed.success) fail(422, 'INVALID_DEVICE', 'A push token is required.');
  const { rows } = await db.query<{ removed: boolean }>(
    'SELECT push_device_remove($1) AS removed',
    [pushTokenHash(dataKey, parsed.data!.token)],
  );
  return { removed: rows[0].removed };
}
