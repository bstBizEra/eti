import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WALLET_LAST,
  buildWalletSnapshot,
  clearWalletSnapshots,
  forgetOtherWallets,
  isNetworkFailure,
  readLastWalletSnapshot,
  readWalletSnapshot,
  saveWalletSnapshot,
  walletKey,
} from '../src/traveller/walletSnapshot.js';
import { emergencyNumbers, needsConfirmation, telHref } from '../shared/emergencyNumbers.js';
import type { WalletCard, WalletPayload } from '../shared/contracts.js';

class MemoryStore {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, String(v));
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  keys() {
    return [...this.map.keys()].sort();
  }
}

const userA = { userId: 'user-a', tenantId: 'tenant-a' };
const userB = { userId: 'user-b', tenantId: 'tenant-b' };

const card = (reference: string): WalletCard => ({
  caseId: 'case-' + reference,
  reference,
  kind: 'individual',
  destination: 'Luang Prabang',
  startDate: '2026-12-10',
  endDate: '2026-12-12',
  travellers: [
    { name: 'Synthetic Traveller', verificationToken: 'x'.repeat(43), cancelled: false },
  ],
  cancelled: false,
  packageName: 'Gold',
  insurerName: 'Placeholder insurer B',
  paymentStatus: 'SIMULATED_SUCCEEDED',
  insurerStatus: 'SIMULATED_CONFIRMED',
  bindAuthority: 'simulated',
  ePolicyStatus: 'NOT_ISSUED',
  insurerHotline: null,
  synthetic: true,
});

test('snapshot builder keeps names and references and strips sensitive fields', () => {
  // A payload carrying fields the wallet must never store (as if the server leaked them).
  const leaky = {
    generatedAt: '2026-12-03T00:00:00Z',
    cards: [
      {
        ...card('ETI-1'),
        payload: { secret: true },
        travellers: [
          {
            name: 'Synthetic Traveller',
            verificationToken: 'y'.repeat(43),
            documentNumber: 'TEST-DOC-123',
            birthDate: '1990-01-01',
            nationality: 'LA',
          },
        ],
        synthetic: false,
      },
    ],
  } as unknown as WalletPayload;
  const snapshot = buildWalletSnapshot(userA, leaky, '2026-12-03T01:02:03Z');
  const text = JSON.stringify(snapshot);
  for (const forbidden of ['TEST-DOC-123', '1990-01-01', 'documentNumber', 'birthDate', 'secret'])
    assert.ok(!text.includes(forbidden), `snapshot must not contain ${forbidden}`);
  assert.deepEqual(snapshot.cards[0].travellers, [
    { name: 'Synthetic Traveller', verificationToken: 'y'.repeat(43), cancelled: false },
  ]);
  assert.equal(snapshot.cards[0].cancelled, false);
  assert.equal(snapshot.cards[0].reference, 'ETI-1');
  assert.equal(snapshot.cards[0].synthetic, true, 'a card can never claim to be non-synthetic');
  assert.equal(snapshot.cards[0].ePolicyStatus, 'NOT_ISSUED');
  assert.equal(snapshot.userId, 'user-a');
  assert.equal(snapshot.savedAt, '2026-12-03T01:02:03Z');
});

test('snapshots are keyed per user and a shared phone keeps only one account', () => {
  const store = new MemoryStore();
  const a = buildWalletSnapshot(userA, { generatedAt: '', cards: [card('ETI-A')] });
  assert.equal(saveWalletSnapshot(a, store), true);
  assert.deepEqual(store.keys(), [WALLET_LAST, walletKey('user-a')].sort());
  assert.equal(readWalletSnapshot('user-a', store)?.cards[0].reference, 'ETI-A');
  assert.equal(readWalletSnapshot('user-b', store), null);
  assert.equal(readLastWalletSnapshot(store)?.userId, 'user-a');

  // B signs in on the same phone: A's wallet is gone before B's is stored.
  forgetOtherWallets('user-b', store);
  assert.equal(readWalletSnapshot('user-a', store), null);
  assert.equal(readLastWalletSnapshot(store), null);
  saveWalletSnapshot(
    buildWalletSnapshot(userB, { generatedAt: '', cards: [card('ETI-B')] }),
    store,
  );
  assert.deepEqual(store.keys(), [WALLET_LAST, walletKey('user-b')].sort());
  assert.equal(readLastWalletSnapshot(store)?.cards[0].reference, 'ETI-B');
});

test('a stored wallet is never shown for a different user, and sign-out clears it', () => {
  const store = new MemoryStore();
  saveWalletSnapshot(
    buildWalletSnapshot(userA, { generatedAt: '', cards: [card('ETI-A')] }),
    store,
  );
  // Tampered: B's key holds A's snapshot.
  store.setItem(walletKey('user-b'), store.getItem(walletKey('user-a'))!);
  assert.equal(readWalletSnapshot('user-b', store), null);
  store.setItem(WALLET_LAST, 'user-b');
  assert.equal(readLastWalletSnapshot(store), null);
  store.setItem(walletKey('user-c'), '{not json');
  assert.equal(readWalletSnapshot('user-c', store), null);
  clearWalletSnapshots(store);
  assert.deepEqual(store.keys(), []);
});

test('blocked storage fails closed without throwing', () => {
  const blocked = {
    length: 0,
    key: () => null,
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('blocked');
    },
    removeItem: () => {
      throw new Error('blocked');
    },
  };
  const a = buildWalletSnapshot(userA, { generatedAt: '', cards: [] });
  assert.equal(saveWalletSnapshot(a, blocked), false);
  assert.equal(readWalletSnapshot('user-a', blocked), null);
  assert.equal(readLastWalletSnapshot(blocked), null);
  clearWalletSnapshots(blocked);
});

test('only an unreachable server counts as offline', () => {
  assert.equal(isNetworkFailure(new TypeError('Failed to fetch')), true);
  assert.equal(isNetworkFailure(new DOMException('aborted', 'AbortError')), false);
  assert.equal(isNetworkFailure(Object.assign(new Error('Unauthorised'), { status: 401 })), false);
});

test('emergency numbers: one shared list, every Lao number unconfirmed until MoPS confirms', () => {
  assert.deepEqual(
    emergencyNumbers.map((entry) => [entry.id, entry.number]),
    [
      ['police', '1191'],
      ['fire', '1190'],
      ['ambulance', '1195'],
    ],
  );
  for (const entry of emergencyNumbers) {
    assert.equal(entry.status, 'unconfirmed');
    assert.equal(needsConfirmation(entry), true);
    assert.ok(entry.label.en && entry.label.lo, 'English and Lao labels');
    assert.match(entry.source, /MoPS/);
    assert.equal(telHref(entry), 'tel:' + entry.number);
  }
  assert.equal(needsConfirmation({ ...emergencyNumbers[0], status: 'confirmed' }), false);
  assert.equal(telHref({ ...emergencyNumbers[0], number: '+856 21 1191' }), 'tel:+856211191');
  assert.ok(Object.isFrozen(emergencyNumbers));
});
