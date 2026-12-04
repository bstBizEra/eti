import type { Me } from './lib';
import { isEnabled } from './flags';
import { pilotBatchMax, type PilotEventName, type PilotEventProps } from '../shared/pilot';

/**
 * Pilot funnel analytics (ADR-032). `track(event, props)` is the one helper later Phase 1
 * features call; it is a no-op unless `pilot.analytics` is on for the signed-in actor.
 * Events queue in memory and leave in small batches: after a short delay, when the batch
 * is full, or with sendBeacon when the page is hidden. Nothing is stored on the device and
 * failures are dropped silently: analytics must never block or break a traveller task.
 */
type Queued = { name: PilotEventName; props: PilotEventProps };
type Actor = Pick<Me, 'csrf' | 'tenantId' | 'userId' | 'flags'>;

const flushDelayMs = 4000;
let actor: Actor | null = null;
let actorKey = '';
let openedAt = 0;
let queue: Queued[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
let listening = false;

function send(events: Queued[], who: Actor, beacon: boolean) {
  if (!events.length) return;
  try {
    if (beacon && typeof navigator !== 'undefined' && navigator.sendBeacon) {
      // A beacon cannot set headers, so the CSRF token and tenant travel in the body.
      const body = JSON.stringify({ events, csrf: who.csrf, tenantId: who.tenantId });
      if (navigator.sendBeacon('/api/v1/events', new Blob([body], { type: 'application/json' })))
        return;
    }
    void fetch('/api/v1/events', {
      method: 'POST',
      credentials: 'same-origin',
      keepalive: true,
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': who.csrf,
        'X-Tenant-ID': who.tenantId,
      },
      body: JSON.stringify({ events }),
    }).catch(() => {});
  } catch {
    // Analytics is best effort.
  }
}

/** Sends everything queued now. `beacon` is for page hide, when fetch may be cancelled. */
export function flush(beacon = false) {
  if (timer) clearTimeout(timer);
  timer = undefined;
  if (!actor) {
    queue = [];
    return;
  }
  while (queue.length) send(queue.splice(0, pilotBatchMax), actor, beacon);
}

function onHide() {
  if (document.visibilityState === 'hidden') flush(true);
}

/**
 * Points the helper at the signed-in actor, or turns it off with null. Emits `app_opened`
 * once per actor per page load while the flag is on.
 */
export function configureTracking(me: Actor | null, base: PilotEventProps = {}) {
  const on = !!me && isEnabled(me, 'pilot.analytics');
  const key = on ? `${me!.userId}:${me!.tenantId}` : '';
  if (key !== actorKey) {
    flush();
    actorKey = key;
    actor = on ? me : null;
    if (on) {
      openedAt = Date.now();
      track('app_opened', base);
    }
  } else if (on) actor = me; // A refreshed session can carry a new CSRF token.
  if (on && !listening && typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onHide);
    addEventListener('pagehide', () => flush(true));
    listening = true;
  }
}

/** Seconds since `app_opened` in this page load, for task-time funnels. */
export function elapsedSeconds(now = Date.now()) {
  return openedAt ? Math.min(86400, Math.max(0, Math.round((now - openedAt) / 1000))) : 0;
}

/** Queue one allow-listed event. No-op while the flag is off or nobody is signed in. */
export function track(name: PilotEventName, props: PilotEventProps = {}) {
  if (!actor) return;
  queue.push({ name, props });
  if (queue.length >= pilotBatchMax) flush();
  else if (!timer) timer = setTimeout(() => flush(), flushDelayMs);
}

/** Coarse viewport class; the exact size is never sent. */
export function viewportClass(width: number): 'phone' | 'tablet' | 'desktop' {
  return width < 600 ? 'phone' : width < 1024 ? 'tablet' : 'desktop';
}

/**
 * Traveller-shell route → funnel event (wired once in src/App.tsx), so a later feature
 * that adds a route gets its event without new tracking code. Unknown routes emit nothing.
 */
export function eventForRoute(route: string, online: boolean): PilotEventName | null {
  if (route === 'new') return 'trip_started';
  if (route === 'sos') return 'sos_opened';
  if (route === 'hospitals') return 'hospital_list_opened';
  if (route === 'wallet' || route.startsWith('wallet/'))
    return online ? 'wallet_opened' : 'wallet_opened_offline';
  if (route === 'help') return 'help_opened';
  return null;
}

/** Test hook: forget the actor and queue. */
export function resetTracking() {
  if (timer) clearTimeout(timer);
  timer = undefined;
  actor = null;
  actorKey = '';
  openedAt = 0;
  queue = [];
}
