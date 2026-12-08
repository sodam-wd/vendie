import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApi } from '../../api/mock';
import { defaultCabinetConfig, defaultGoodsConfig, defaultMachineConfig } from '../../shared';
import { renderApp } from '../testing/renderApp';

vi.mock('../scene-bridge', () => import('../testing/sceneMock'));

describe('cabinet editor', () => {
  it('distinguishes "nothing collected" from "everything displayed"', async () => {
    const api = createMockApi();
    await api.signup('판매자', 'password123', false);
    const cfg = defaultGoodsConfig('badge', '하트 배지');
    cfg.main.image = { kind: 'library', file: 'sticker-heart.png' };
    const g = await api.createGoods(cfg);
    const m = await api.createMachine('fixed', 'M', defaultMachineConfig('fixed'));
    const l = await api.createListing(m.id, { goodsId: g.id, price: 10, stock: 5, weight: 1, rarity: null, category: null, displayTransform: null });
    await api.logout();

    await api.signup('수집가', 'password123', false);
    const cab = await api.createCabinet('glass', defaultCabinetConfig('glass', '유리장'));
    const user = userEvent.setup();
    const view = renderApp(api, `/cabinets/${cab.id}`);
    expect(await screen.findByText('아직 모은 굿즈가 없어요.')).toBeInTheDocument();
    view.unmount();

    const s = await api.startSession(m.shareToken, 100);
    const r = await api.purchase(s.id, { mode: 'fixed', listingId: l.id }, crypto.randomUUID());
    await api.claim(r.purchase.id);
    renderApp(api, `/cabinets/${cab.id}`);
    await user.click(await screen.findByRole('button', { name: '장식장에 전시: 하트 배지' }));
    expect(await screen.findByText('모든 굿즈를 전시 중이에요.')).toBeInTheDocument();
  });
});
