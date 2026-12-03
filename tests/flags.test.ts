import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveFlags, type FlagRule } from '../server/flags.js';
import { isEnabled } from '../src/flags.js';

const tenant = '00000000-0000-4000-8000-000000000901';
const other = '00000000-0000-4000-8000-000000000902';
const flags = [
  { key: 'demo.flag', defaultEnabled: false },
  { key: 'demo.on', defaultEnabled: true },
];
const rule = (r: Partial<FlagRule>): FlagRule => ({
  flagKey: 'demo.flag',
  tenantId: null,
  role: null,
  enabled: true,
  ...r,
});

test('flags fall back to their default when no rule matches', () => {
  assert.deepEqual(resolveFlags(flags, [], { tenantId: tenant, role: 'customer' }), {
    'demo.flag': false,
    'demo.on': true,
  });
});

test('the most specific rule wins: tenant+role, tenant, role, default', () => {
  const actor = { tenantId: tenant, role: 'submitter' as const };
  const roleOn = rule({ role: 'submitter', enabled: true });
  const tenantOff = rule({ tenantId: tenant, enabled: false });
  const bothOn = rule({ tenantId: tenant, role: 'submitter', enabled: true });
  assert.equal(resolveFlags(flags, [roleOn], actor)['demo.flag'], true);
  // Order of rules never matters, only specificity.
  for (const rules of [
    [roleOn, tenantOff],
    [tenantOff, roleOn],
  ])
    assert.equal(resolveFlags(flags, rules, actor)['demo.flag'], false);
  for (const rules of [
    [bothOn, tenantOff, roleOn],
    [tenantOff, roleOn, bothOn],
  ])
    assert.equal(resolveFlags(flags, rules, actor)['demo.flag'], true);
  // A rule can also turn a default-on flag off.
  assert.equal(
    resolveFlags(flags, [rule({ flagKey: 'demo.on', role: 'submitter', enabled: false })], actor)[
      'demo.on'
    ],
    false,
  );
});

test('rules for another tenant, another role or an unknown flag never apply', () => {
  const actor = { tenantId: tenant, role: 'customer' as const };
  const result = resolveFlags(
    flags,
    [
      rule({ tenantId: other }),
      rule({ tenantId: other, role: 'customer' }),
      rule({ role: 'insurer' }),
      rule({ tenantId: tenant, role: 'insurer' }),
      rule({ flagKey: 'not.defined', tenantId: tenant }),
    ],
    actor,
  );
  assert.deepEqual(result, { 'demo.flag': false, 'demo.on': true });
});

test('isEnabled reads unknown, inherited and missing keys as off', () => {
  const me = { flags: { 'demo.flag': true, 'demo.off': false } };
  assert.equal(isEnabled(me, 'demo.flag'), true);
  assert.equal(isEnabled(me, 'demo.off'), false);
  assert.equal(isEnabled(me, 'not.defined'), false);
  assert.equal(isEnabled(me, 'constructor'), false);
  assert.equal(isEnabled(null, 'demo.flag'), false);
  assert.equal(isEnabled({} as never, 'demo.flag'), false);
});
