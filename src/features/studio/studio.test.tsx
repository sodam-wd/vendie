import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { newTestApi } from '../testing/localApi';
import { defaultGoodsConfig } from '../../shared';
import { renderApp } from '../testing/renderApp';

vi.mock('../scene-bridge', () => import('../testing/sceneMock'));

describe('machine studio', () => {
  it('creates a machine, edits with undo/redo and saves manually', async () => {
    const api = newTestApi();
    const user = userEvent.setup();
    renderApp(api, '/studio');
    await user.click(await screen.findByLabelText(/완전 랜덤형/));
    await user.type(screen.getByLabelText('자판기 이름'), '두근 자판기');
    await user.click(screen.getByRole('button', { name: '만들기' }));

    // editor: left tools / center 3D / right properties / top save + undo/redo
    expect(await screen.findByTestId('machine-stage')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: '도구' })).toBeInTheDocument();

    // desktop: editor fills the screen; side panels scroll inside instead of growing the page
    const fit = document.querySelector('[data-fit-screen]');
    expect(fit).toHaveClass('lg:flex-1', 'lg:min-h-0');
    expect(document.getElementById('main')).toHaveClass('lg:has-[[data-fit-screen]]:flex', 'lg:has-[[data-fit-screen]]:min-h-0');
    expect(screen.getByTestId('studio-layout')).toHaveClass('lg:min-h-0', 'lg:grid-rows-[minmax(0,1fr)]');
    // `relative` keeps visually hidden inputs inside the scrolling panel instead of growing the page
    expect(screen.getByTestId('studio-props')).toHaveClass('relative', 'lg:min-h-0', 'lg:overflow-y-auto');
    expect(screen.getByRole('navigation', { name: '도구' }).querySelector('ul')).toHaveClass('relative', 'lg:overflow-y-auto');
    expect(screen.getByRole('region', { name: '3D' })).toHaveClass('min-h-0');
    expect(screen.getByRole('region', { name: '3D' }).className).not.toMatch(/min-h-\[/);
    await user.click(screen.getByRole('button', { name: '간판' }));
    const sign = screen.getByLabelText('간판 문구');
    await user.clear(sign);
    await user.type(sign, 'Hello');
    expect(sign).toHaveValue('Hello');
    await user.click(screen.getByRole('button', { name: /실행 취소/ }));
    expect(screen.getByLabelText('간판 문구')).toHaveValue('Surprise!');
    await user.click(screen.getByRole('button', { name: /다시 실행/ }));
    expect(screen.getByLabelText('간판 문구')).toHaveValue('Hello');

    await user.click(screen.getByRole('radio', { name: '오른쪽' }));
    expect(screen.getByRole('radio', { name: '오른쪽' })).toBeChecked();

    await user.click(screen.getByRole('button', { name: '저장' }));
    await waitFor(async () => {
      const [m] = await api.listMachines();
      expect(m.config.sign.text).toBe('Hello');
      expect(m.type).toBe('random');
    });
    expect(screen.getAllByText('저장됨').length).toBeGreaterThan(0);
  }, 20_000);
});

describe('manage', () => {
  it('pauses sales, restocks and offers a try-buy button', async () => {
    const api = newTestApi();
    const g = await api.createGoods({ ...defaultGoodsConfig('sticker', '구름 스티커'), main: { image: { kind: 'library', file: 'sticker-cloud.png' }, offset: [0, 0], scale: 1, rotation: 0 } });
    const machines = await api.createMachine('fixed', 'A', (await import('../../shared')).defaultMachineConfig('fixed'));
    const l = await api.createListing(machines.id, { goodsId: g.id, price: 10, stock: 0, weight: 1, rarity: null, category: null, displayTransform: null });
    const user = userEvent.setup();
    renderApp(api, `/manage/${machines.id}`);

    expect(await screen.findByText('구름 스티커')).toBeInTheDocument();
    expect(screen.getAllByText('품절').length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: '판매 중지' }));
    expect(await screen.findByRole('button', { name: '판매 재개' })).toBeInTheDocument();

    expect(screen.getByRole('link', { name: '뽑아 보기' })).toHaveAttribute('href', `/buy/${machines.id}`);
    expect(screen.queryByText(/링크/)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '재입고' }));
    await waitFor(async () => expect((await api.listListings(machines.id)).find((x) => x.id === l.id)?.stock).toBe(5));
    const [m] = await api.listMachines();
    expect(m.status).toBe('paused');
  });
});
