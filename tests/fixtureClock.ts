import type { INestApplication } from '@nestjs/common';
import { Platform } from '../server/platform.js';

/**
 * Fixture trips use fixed dates from December 2026, and claim and GOP suites buy trips that
 * began a few days ago. Insurance submission refuses a cover start before today (H1), so
 * these suites run the API clock at 08:00 on 15 November 2026 in Vientiane, before every
 * fixture trip. A test that needs another day sets `platform.now` itself and restores it.
 */
export const fixtureNow = () => new Date('2026-11-15T01:00:00Z');
export function useFixtureClock(app: INestApplication) {
  app.get(Platform).now = fixtureNow;
}

/**
 * Runs `fn` with the API clock at 08:00 Vientiane on `startDate`: for suites whose trips
 * began days ago but whose other checks (GOP admission windows) need the real clock.
 */
export async function onStartDay<T>(
  app: INestApplication,
  startDate: string,
  fn: () => Promise<T>,
) {
  const platform = app.get(Platform),
    real = platform.now;
  platform.now = () => new Date(startDate + 'T01:00:00Z');
  try {
    return await fn();
  } finally {
    platform.now = real;
  }
}
