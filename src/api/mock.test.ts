import { describe, expect, it } from 'vitest';
import { ApiError, defaultCabinetConfig, defaultGoodsConfig, defaultMachineConfig, IDENTITY_TRANSFORM } from '../shared';
import { createMockApi } from './mock';

const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as ApiError).code;
  }
  return 'OK';
};

async function seller(api = createMockApi()) {
  await api.signup('Seller', 'password1', true);
  const g = await api.createGoods(defaultGoodsConfig('photocard', 'card'));
  const m = await api.createMachine('fixed', 'shop', defaultMachineConfig('fixed'));
  const l = await api.createListing(m.id, {
    goodsId: g.id,
    price: 100,
    stock: 1,
    weight: 1,
    rarity: 'rare',
    category: null,
    displayTransform: null,
  });
  return { api, g, m, l };
}

describe('mock api', () => {
  it('nickname uniqueness uses NFKC + trim + lowercase', async () => {
    const api = createMockApi();
    await api.signup('Ｓｏｄａ ', 'password1', true);
    expect(await api.checkNickname('soda')).toEqual({ available: false });
    expect(await code(api.signup('SODA', 'password1', true))).toBe('NICKNAME_TAKEN');
    expect(await code(api.signup('a', 'password1', true))).toBe('NICKNAME_INVALID');
    expect(await code(api.signup('valid', 'short', true))).toBe('PASSWORD_INVALID');
  });

  it('login, recovery code is single use and rotates', async () => {
    const api = createMockApi();
    const { recoveryCode } = await api.signup('tester', 'password1', true);
    await api.logout();
    expect(await code(api.login('tester', 'wrongpass', true))).toBe('INVALID_CREDENTIALS');
    const next = await api.recover('tester', recoveryCode.toLowerCase(), 'newpassword');
    expect(next.recoveryCode).not.toBe(recoveryCode);
    expect(await code(api.recover('tester', recoveryCode, 'another1'))).toBe('RECOVERY_INVALID');
    await api.login('Tester', 'newpassword', true);
  });

  it('stock 1: exactly one purchase succeeds; failure keeps budget', async () => {
    const { api, m, l } = await seller();
    await api.logout();
    await api.signup('buyerA', 'password1', true);
    const sA = await api.startSession(m.shareToken, 500);
    const r = await api.purchase(sA.id, { mode: 'fixed', listingId: l.id }, 'req-aaaaaaaa');
    expect(r.remaining).toBe(400);
    // same requestId → same purchase, no double charge
    const again = await api.purchase(sA.id, { mode: 'fixed', listingId: l.id }, 'req-aaaaaaaa');
    expect(again.purchase.id).toBe(r.purchase.id);
    expect(again.remaining).toBe(400);
    await api.logout();
    await api.signup('buyerB', 'password1', true);
    const sB = await api.startSession(m.shareToken, 500);
    expect(await code(api.purchase(sB.id, { mode: 'fixed', listingId: l.id }, 'req-bbbbbbbb'))).toBe('SOLD_OUT');
    expect((await api.getOpenSession(m.shareToken))!.remaining).toBe(500);
  });

  it('budget, pause, disabled link, restock', async () => {
    const { api, m, l } = await seller();
    await api.logout();
    await api.signup('buyer', 'password1', true);
    const s = await api.startSession(m.shareToken, 50);
    expect(await code(api.purchase(s.id, { mode: 'fixed', listingId: l.id }, 'req-11111111'))).toBe('INSUFFICIENT_BUDGET');
    expect(await code(api.purchase(s.id, { mode: 'random' }, 'req-22222222'))).toBe('VALIDATION');
    await api.logout();
    await api.login('seller', 'password1', true);
    let mm = await api.updateMachine(m.id, { status: 'paused' }, m.version);
    await api.logout();
    await api.login('buyer', 'password1', true);
    const s2 = await api.startSession(m.shareToken, 500).catch((e) => e);
    expect(s2.code).toBe('MACHINE_PAUSED');
    expect(await code(api.purchase(s.id, { mode: 'fixed', listingId: l.id }, 'req-33333333'))).toBe('MACHINE_PAUSED');
    await api.logout();
    await api.login('seller', 'password1', true);
    mm = await api.updateMachine(m.id, { status: 'active', shareEnabled: false }, mm.version);
    expect(await code(api.updateMachine(m.id, { name: 'x' }, m.version))).toBe('VERSION_CONFLICT');
    await api.restock(l.id, 2);
    expect(await code(api.restock(l.id, 0))).toBe('VALIDATION');
    await api.logout();
    await api.login('buyer', 'password1', true);
    expect(await code(api.getSharedMachine(m.shareToken))).toBe('LINK_DISABLED');
    expect(await code(api.purchase(s.id, { mode: 'fixed', listingId: l.id }, 'req-44444444'))).toBe('LINK_DISABLED');
  });

  it('snapshot survives goods edit/delete; claim idempotent; one placement per purchase', async () => {
    const { api, g, m, l } = await seller();
    await api.logout();
    await api.signup('buyer', 'password1', true);
    const s = await api.startSession(m.shareToken, 500);
    const { purchase } = await api.purchase(s.id, { mode: 'fixed', listingId: l.id }, 'req-55555555');
    expect(await api.listUnclaimed(s.id)).toHaveLength(1);
    const c1 = await api.claim(purchase.id);
    const c2 = await api.claim(purchase.id);
    expect(c1.claimedAt).toBe(c2.claimedAt);
    expect(await api.listUnclaimed(s.id)).toHaveLength(0);
    await api.logout();
    await api.login('seller', 'password1', true);
    await api.updateGoods(g.id, { ...g.config, name: 'changed' }, g.version);
    await api.deleteGoods(g.id);
    await api.logout();
    await api.login('buyer', 'password1', true);
    const [p] = await api.listPurchases();
    expect(p.goodsSnapshot.config.name).toBe('card');
    const cab = await api.createCabinet('glass', defaultCabinetConfig('glass', 'mine'));
    await api.place(cab.id, p.id, IDENTITY_TRANSFORM);
    expect(await code(api.place(cab.id, p.id, IDENTITY_TRANSFORM))).toBe('LIMIT_EXCEEDED');
    await api.updateCabinet(cab.id, { shareEnabled: true }, cab.version);
    const shared = await api.getSharedDisplay('cabinet', cab.shareToken);
    expect(shared.cabinet!.placements[0].purchase.goodsSnapshot.config.name).toBe('card');
  });

  it('other accounts cannot modify owned data', async () => {
    const { api, g, m, l } = await seller();
    await api.logout();
    await api.signup('intruder', 'password1', true);
    expect(await code(api.updateGoods(g.id, g.config, g.version))).toBe('NOT_OWNER');
    expect(await code(api.restock(l.id, 5))).toBe('NOT_OWNER');
    expect(await code(api.deleteMachine(m.id))).toBe('NOT_OWNER');
    await api.logout();
    expect(await code(api.listGoods())).toBe('UNAUTHORIZED');
  });
});
