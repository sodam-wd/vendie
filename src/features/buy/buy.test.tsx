import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { newTestApi } from '../testing/localApi';
import { defaultGoodsConfig, defaultMachineConfig, type VendieApi } from '../../shared';
import { renderApp } from '../testing/renderApp';
import { minPrice } from './BuyPage';

vi.mock('../scene-bridge', () => import('../testing/sceneMock'));

/** A machine of mine with one item (price 100, stock 1). */
async function seed(api: VendieApi, type: 'fixed' | 'random' = 'fixed') {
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
  return { machine, listing };
}

describe('buy flow', () => {
  it('budget → coin → drop → outlet → receipt, then sold out', async () => {
    const api = newTestApi();
    const { machine } = await seed(api);
    const user = userEvent.setup();
    renderApp(api, `/buy/${machine.id}`);

    expect(await screen.findByRole('heading', { name: '별 자판기 뽑아 보기' })).toBeInTheDocument();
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
  }, 20_000);

  it('shows "not enough budget" and spends nothing', async () => {
    const api = newTestApi();
    const { machine } = await seed(api);
    const user = userEvent.setup();
    renderApp(api, `/buy/${machine.id}`);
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
    const api = newTestApi();
    const { machine } = await seed(api, 'random');
    const s = await api.startSession(machine.id, 300);
    await api.purchase(s.id, { mode: 'random' }, crypto.randomUUID());
    const user = userEvent.setup();
    renderApp(api, `/buy/${machine.id}`);
    expect(await screen.findByText('아직 꺼내지 않은 상품이 있어요.')).toBeInTheDocument();
    await user.click(screen.getByTestId('stage-outlet'));
    expect(await screen.findByRole('article')).toBeInTheDocument();
    const [p] = await api.listPurchases();
    expect(p.claimedAt).not.toBeNull();
  });

  it('paused machines can be viewed but not bought', async () => {
    const api = newTestApi();
    const { machine } = await seed(api);
    await api.updateMachine(machine.id, { status: 'paused' }, machine.version);
    renderApp(api, `/buy/${machine.id}`);
    expect(await screen.findByText('지금은 판매 중지 상태예요. 구경만 할 수 있어요.')).toBeInTheDocument();
    expect(screen.queryByLabelText('시작 예산(코인)')).not.toBeInTheDocument();
    expect(screen.getByText('별 배지')).toBeInTheDocument();
  });

  it('opens from the manage screen and reflects sold stock there', async () => {
    const api = newTestApi();
    const { machine } = await seed(api);
    const user = userEvent.setup();
    renderApp(api, `/manage/${machine.id}`);
    await user.click(await screen.findByRole('link', { name: '뽑아 보기' }));
    const budget = await screen.findByLabelText('시작 예산(코인)');
    await user.clear(budget);
    await user.type(budget, '100');
    await user.click(screen.getByRole('button', { name: '시작하기' }));
    await user.click(await screen.findByRole('button', { name: '별 배지: 100코인 넣고 뽑기' }));
    await user.click(await screen.findByRole('button', { name: /배출구에서 꺼내기/ }));
    expect(await screen.findByRole('article')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: '관리로 돌아가기' }));
    expect(await screen.findByText('총 판매 1개')).toBeInTheDocument();
    expect(screen.getAllByText('품절').length).toBeGreaterThan(0);
  }, 20_000);

  it('shows not found for an unknown machine', async () => {
    renderApp(newTestApi(), '/buy/nope');
    expect(await screen.findByText('찾을 수 없어요.')).toBeInTheDocument();
  });

  it('minPrice ignores sold-out listings', () => {
    const base = { rarity: null, category: null, displayTransform: null, goods: {} as never };
    expect(minPrice([{ ...base, id: 'a', price: 50, stock: 0 }, { ...base, id: 'b', price: 80, stock: 2 }])).toBe(80);
    expect(minPrice([{ ...base, id: 'a', price: 50, stock: 0 }])).toBeNull();
  });
});
