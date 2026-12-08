import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApi } from '../../api/mock';
import { defaultGoodsConfig, defaultMachineConfig, type VendieApi } from '../../shared';
import { renderApp } from '../testing/renderApp';
import { minPrice } from './BuyPage';

vi.mock('../scene-bridge', () => import('../testing/sceneMock'));

/** Seller creates a fixed machine with one item (price 100, stock 1). */
async function seed(api: VendieApi, type: 'fixed' | 'random' = 'fixed') {
  await api.signup('판매자', 'password123', false);
  const cfg = defaultGoodsConfig('badge', '별 배지');
  cfg.main.image = { kind: 'library', file: 'sticker-star.png' };
  const goods = await api.createGoods(cfg);
  const machine = await api.createMachine(type, '별 자판기', defaultMachineConfig(type));
  const listing = await api.createListing(machine.id, {
    goodsId: goods.id,
    price: 100,
    stock: 1,
    weight: 1,
    rarity: 'rare',
    category: null,
    displayTransform: null,
  });
  await api.logout();
  return { machine, listing };
}

describe('buy flow', () => {
  it('budget → coin → drop → outlet → receipt, then sold out', async () => {
    const api = createMockApi();
    const { machine } = await seed(api);
    await api.signup('구매자', 'password123', false);
    const user = userEvent.setup();
    renderApp(api, `/m/${machine.shareToken}`);

    expect(await screen.findByRole('heading', { name: '판매자님의 자판기' })).toBeInTheDocument();
    const budget = await screen.findByLabelText('시작 예산(코인)');
    await user.clear(budget);
    await user.type(budget, '150');
    await user.click(screen.getByRole('button', { name: '시작하기' }));

    expect(await screen.findByTestId('remaining')).toHaveTextContent('150코인');
    await user.click(screen.getByRole('button', { name: '별 배지: 100코인 넣고 뽑기' }));

    // drop finished (scene mock) → outlet button (keyboard-accessible alternative to 3D outlet)
    const outlet = await screen.findByRole('button', { name: /배출구에서 꺼내기/ });
    expect(screen.getByTestId('remaining')).toHaveTextContent('50코인');
    await user.click(outlet);

    const receipt = await screen.findByRole('article');
    expect(within(receipt).getByText('별 배지 (원형 배지)')).toBeInTheDocument();
    expect(within(receipt).getByText('레어')).toBeInTheDocument();
    expect(within(receipt).getByText('100코인')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '하나 더' }));
    const soldOutBtn = await screen.findByRole('button', { name: '별 배지: 100코인 넣고 뽑기' });
    await waitFor(() => expect(soldOutBtn).toBeDisabled());
    expect(soldOutBtn).toHaveTextContent('품절');

    const purchases = await api.listPurchases();
    expect(purchases).toHaveLength(1);
    expect(purchases[0].claimedAt).not.toBeNull();
  });

  it('shows "not enough budget" and spends nothing', async () => {
    const api = createMockApi();
    const { machine } = await seed(api);
    await api.signup('구매자2', 'password123', false);
    const user = userEvent.setup();
    renderApp(api, `/m/${machine.shareToken}`);
    const budget = await screen.findByLabelText('시작 예산(코인)');
    await user.clear(budget);
    await user.type(budget, '50');
    await user.click(screen.getByRole('button', { name: '시작하기' }));
    const btn = await screen.findByRole('button', { name: '별 배지: 100코인 넣고 뽑기' });
    expect(btn).toBeDisabled();
    expect(btn).toHaveTextContent('예산 부족');
    expect(screen.getByTestId('remaining')).toHaveTextContent('50코인');
    expect(await api.listPurchases()).toHaveLength(0);
  });

  it('restores an unclaimed purchase after refresh', async () => {
    const api = createMockApi();
    const { machine } = await seed(api, 'random');
    await api.signup('구매자3', 'password123', false);
    const s = await api.startSession(machine.shareToken, 300);
    await api.purchase(s.id, { mode: 'random' }, crypto.randomUUID());
    const user = userEvent.setup();
    renderApp(api, `/m/${machine.shareToken}`);
    expect(await screen.findByText('아직 꺼내지 않은 상품이 있어요.')).toBeInTheDocument();
    await user.click(screen.getByTestId('stage-outlet'));
    expect(await screen.findByRole('article')).toBeInTheDocument();
    const [p] = await api.listPurchases();
    expect(p.claimedAt).not.toBeNull();
  });

  it('guests see a read-only machine with a login CTA', async () => {
    const api = createMockApi();
    const { machine } = await seed(api);
    renderApp(api, `/m/${machine.shareToken}`);
    expect(await screen.findByText('읽기 전용 화면이에요')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '로그인하면 구매할 수 있어요' })).toHaveAttribute('href', `/login?next=${encodeURIComponent(`/m/${machine.shareToken}`)}`);
    expect(screen.queryByLabelText('시작 예산(코인)')).not.toBeInTheDocument();
  });

  it('explains disabled links', async () => {
    const api = createMockApi();
    const { machine } = await seed(api);
    await api.login('판매자', 'password123', false);
    await api.updateMachine(machine.id, { shareEnabled: false }, machine.version);
    renderApp(api, `/m/${machine.shareToken}`);
    expect(await screen.findByText('비활성화된 링크예요.')).toBeInTheDocument();
  });

  it('minPrice ignores sold-out listings', () => {
    const base = { rarity: null, category: null, displayTransform: null, goods: {} as never };
    expect(minPrice([{ ...base, id: 'a', price: 50, stock: 0 }, { ...base, id: 'b', price: 80, stock: 2 }])).toBe(80);
    expect(minPrice([{ ...base, id: 'a', price: 50, stock: 0 }])).toBeNull();
  });
});
