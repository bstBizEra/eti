import test from 'node:test';
import assert from 'node:assert/strict';
import { enterPortal, leavePortal, portalForPath, portalForRole, portals } from '../src/portals.js';
import type { Role } from '../shared/contracts.js';

const roles: Role[] = ['customer', 'preparer', 'submitter', 'insurer', 'tourism', 'security'];

test('every current role has a live home portal', () => {
  for (const role of roles) assert.equal(portalForRole(role).status, 'live', role);
  assert.equal(portalForRole('customer').path, '/app');
  assert.equal(portalForRole('submitter').path, '/agency');
  assert.equal(portalForRole('insurer').path, '/insurer');
  assert.equal(portalForRole('security').path, '/gov');
});

test('portal paths match whole segments only', () => {
  assert.equal(portalForPath('/gov')?.id, 'gov');
  assert.equal(portalForPath('/gov/province')?.id, 'gov');
  assert.equal(portalForPath('/government'), undefined);
  assert.equal(portalForPath('/'), undefined);
  assert.equal(new Set(Object.values(portals).map((p) => p.path)).size, 7);
});

test('entering a portal keeps the hash route and leaving returns to the root', () => {
  const url = new URL('http://127.0.0.1/#case/abc');
  const fake = {
    get pathname() {
      return url.pathname;
    },
    get search() {
      return url.search;
    },
    get hash() {
      return url.hash;
    },
  };
  const calls: string[] = [];
  const g = globalThis as Record<string, unknown>;
  const saved = { location: g.location, history: g.history };
  g.location = fake;
  g.history = {
    state: null,
    replaceState: (_s: unknown, _t: string, next: string) => {
      calls.push(next);
      const moved = new URL(next, url);
      url.pathname = moved.pathname;
      url.hash = moved.hash;
    },
  };
  try {
    enterPortal('preparer');
    assert.equal(url.pathname + url.hash, '/agency#case/abc');
    enterPortal('submitter');
    assert.equal(calls.length, 1, 'same portal does not rewrite history');
    enterPortal('insurer');
    assert.equal(url.pathname, '/insurer');
    leavePortal();
    assert.equal(url.pathname + url.hash, '/#case/abc');
  } finally {
    g.location = saved.location;
    g.history = saved.history;
  }
});
