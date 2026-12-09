import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDENTITY_TRANSFORM, defaultCabinetConfig, defaultGoodsConfig, defaultMachineConfig, type VendieApi } from '../../shared';
import { newTestApi } from '../testing/localApi';
import { mockDownloads } from '../testing/downloads';
import { renderApp } from '../testing/renderApp';

vi.mock('../scene-bridge', () => import('../testing/sceneMock'));

afterEach(() => vi.restoreAllMocks());

/** A machine with one listing (price 10, stock 2). */
async function seedMachine(api: VendieApi) {
  await api.saveProfile('만든이');
  const cfg = defaultGoodsConfig('badge', '하트 배지');
  cfg.main.image = { kind: 'library', file: 'sticker-heart.png' };
  const g = await api.createGoods(cfg);
  const m = await api.createMachine('fixed', '하트 자판기', defaultMachineConfig('fixed'));
  const l = await api.createListing(m.id, { goodsId: g.id, price: 10, stock: 2, weight: 1, rarity: null, category: null, displayTransform: null });
  return { m, l };
}

/** A cabinet with one purchased, claimed and displayed goods. */
async function seedCabinet(api: VendieApi) {
  const { m, l } = await seedMachine(api);
  const s = await api.startSession(m.id, 100);
  const r = await api.purchase(s.id, { mode: 'fixed', listingId: l.id }, crypto.randomUUID());
  await api.claim(r.purchase.id);
  const cab = await api.createCabinet('glass', defaultCabinetConfig('glass', '내 유리장'));
  await api.place(cab.id, r.purchase.id, IDENTITY_TRANSFORM);
  return cab;
}

const asFile = (b: Blob, name: string) => new File([b], name, { type: 'application/zip' });

describe('import page', () => {
  it('exports a cabinet from its editor and opens it read-only, saving nothing', async () => {
    const api = newTestApi();
    const cab = await seedCabinet(api);
    const { files } = mockDownloads();
    const user = userEvent.setup();
    const view = renderApp(api, `/cabinets/${cab.id}`);
    await user.click(await screen.findByRole('button', { name: /파일로 내보내기/ }));
    expect(await screen.findByText('파일을 내려받았어요.')).toBeInTheDocument();
    expect(files).toHaveLength(1);
    expect(files[0].name).toBe('vendie-cabinet-내-유리장.vendie');
    view.unmount();

    const other = newTestApi();
    renderApp(other, '/import');
    expect(await screen.findByRole('heading', { name: '파일 가져오기' })).toBeInTheDocument();
    await user.upload(screen.getByLabelText('파일 선택'), asFile(files[0].blob, files[0].name));

    const info = await screen.findByRole('region', { name: '파일 정보' });
    expect(within(info).getByText('장식장 파일')).toBeInTheDocument();
    expect(within(info).getByText('만든이')).toBeInTheDocument();
    await user.click(within(info).getByRole('button', { name: '읽기 전용으로 보기' }));

    expect(await screen.findByRole('heading', { name: '장식장 · 내 유리장' })).toBeInTheDocument();
    expect(screen.getByText('읽기 전용 화면이에요')).toBeInTheDocument();
    expect(screen.getByText('하트 배지')).toBeInTheDocument();
    expect(await other.listCabinets()).toHaveLength(0);
    expect(await other.listPurchases()).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: '다른 파일 열기' }));
    expect(await screen.findByRole('heading', { name: '파일 가져오기' })).toBeInTheDocument();
  }, 20_000);

  it('saves a machine file as a received machine with read-only design and its own stock', async () => {
    const maker = newTestApi();
    const { m } = await seedMachine(maker);
    const blob = await maker.exportMachine(m.id);

    const me = newTestApi();
    await me.saveProfile('받는이');
    const user = userEvent.setup();
    renderApp(me, '/import');
    await user.upload(await screen.findByLabelText('파일 선택'), asFile(blob, 'vendie-machine-하트-자판기.vendie'));
    const info = await screen.findByRole('region', { name: '파일 정보' });
    expect(within(info).getByText('자판기 파일')).toBeInTheDocument();
    expect(within(info).getByText('하트 자판기')).toBeInTheDocument();
    await user.click(within(info).getByRole('button', { name: '받은 자판기로 저장' }));
    expect(await screen.findByText(/"하트 자판기".*받은 자판기로 저장했어요/)).toBeInTheDocument();

    const [saved] = await me.listMachines();
    expect(saved.origin).toBe('imported');
    expect(saved.creatorNickname).toBe('만든이');

    // manage: grouped as received, no design/listing editing
    await user.click(screen.getByRole('link', { name: '관리에서 보기' }));
    expect(await screen.findByText('만든 사람 만든이')).toBeInTheDocument();
    expect(screen.getAllByText('받은 자판기').length).toBeGreaterThan(0);
    const restockBtn = await screen.findByRole('button', { name: '재입고' });
    expect(screen.queryByRole('button', { name: /상품 추가/ })).not.toBeInTheDocument();
    // only the side tab links to Studio; there is no edit-design button
    expect(screen.getAllByRole('link', { name: '자판기 Studio' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: '자판기 파일로 내보내기' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('가격')).not.toBeInTheDocument();
    expect(screen.queryByText('확률')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '판매 중지' })).toBeEnabled();

    // restocking my own copy is allowed
    await user.click(restockBtn);
    await waitFor(async () => expect((await me.listListings(saved.id))[0].stock).toBe(7));
    expect(await screen.findByText(/재고 7/)).toBeInTheDocument();

    // buy from it: stock goes down only here
    await user.click(screen.getByRole('link', { name: '뽑아 보기' }));
    const budget = await screen.findByLabelText('시작 예산(코인)');
    await user.clear(budget);
    await user.type(budget, '50');
    await user.click(screen.getByRole('button', { name: '시작하기' }));
    await user.click(await screen.findByRole('button', { name: '하트 배지: 10코인 넣고 뽑기' }));
    await user.click(await screen.findByRole('button', { name: /배출구에서 꺼내기/ }));
    expect(await screen.findByRole('article')).toBeInTheDocument();
    await waitFor(async () => expect((await me.listListings(saved.id))[0].stock).toBe(6));
    expect((await maker.listListings(m.id))[0].stock).toBe(2);
  }, 30_000);

  it('received machines are not listed or editable in Studio', async () => {
    const maker = newTestApi();
    const { m } = await seedMachine(maker);
    const me = newTestApi();
    const saved = await me.importMachineFile(asFile(await maker.exportMachine(m.id), 'm.vendie'));
    const view = renderApp(me, '/studio');
    expect(await screen.findByText('아직 자판기가 없어요.')).toBeInTheDocument();
    view.unmount();
    renderApp(me, `/studio/${saved.id}`);
    expect(await screen.findByText(/받은 자판기는 디자인, 이름, 가격, 상품을 바꿀 수 없어요/)).toBeInTheDocument();
    expect(screen.queryByTestId('machine-stage')).not.toBeInTheDocument();
  }, 20_000);

  it('sends backup files to settings', async () => {
    const api = newTestApi();
    await seedMachine(api);
    const blob = await api.exportBackup();
    const user = userEvent.setup();
    renderApp(newTestApi(), '/import');
    await user.upload(await screen.findByLabelText('파일 선택'), asFile(blob, 'vendie-backup.vendie'));
    expect(await screen.findByText('전체 백업 파일')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '설정에서 복원하기' })).toHaveAttribute('href', '/settings');
  });

  it('accepts a dropped room file', async () => {
    const api = newTestApi();
    await seedCabinet(api);
    const blob = await api.exportRoom();
    const user = userEvent.setup();
    renderApp(newTestApi(), '/import');
    fireEvent.drop(await screen.findByTestId('import-dropzone'), { dataTransfer: { files: [asFile(blob, 'room.vendie')] } });
    expect(await screen.findByText('방 파일')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '읽기 전용으로 보기' }));
    expect(await screen.findByRole('heading', { name: '방 구경' })).toBeInTheDocument();
  }, 20_000);

  it('explains invalid files', async () => {
    const user = userEvent.setup();
    renderApp(newTestApi(), '/import');
    await user.upload(await screen.findByLabelText('파일 선택'), new File(['nope'], 'x.vendie', { type: 'application/zip' }));
    expect(await screen.findByText(/올바른 Vendie\(\.vendie\) 파일이 아니거나/)).toBeInTheDocument();
  });

  it('clicking the import tab again returns to the file picker', async () => {
    const api = newTestApi();
    await seedCabinet(api);
    const blob = await api.exportRoom();
    const user = userEvent.setup();
    renderApp(newTestApi(), '/import');
    await user.upload(await screen.findByLabelText('파일 선택'), asFile(blob, 'room.vendie'));
    await user.click(await screen.findByRole('button', { name: '읽기 전용으로 보기' }));
    expect(await screen.findByRole('heading', { name: '방 구경' })).toBeInTheDocument();

    const tab = within(screen.getByRole('navigation', { name: '다이어리 인덱스' })).getByRole('link', { name: /파일 가져오기/ });
    await user.click(tab);
    expect(await screen.findByRole('heading', { name: '파일 가져오기' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '방 구경' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '파일 정보' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('파일 선택')).toBeInTheDocument();
  });

  it('old routes are gone or redirected', async () => {
    const view = renderApp(newTestApi(), '/c/sometoken');
    expect((await screen.findAllByText('페이지를 찾을 수 없어요')).length).toBeGreaterThan(0);
    view.unmount();
    renderApp(newTestApi(), '/view');
    expect(await screen.findByRole('heading', { name: '파일 가져오기' })).toBeInTheDocument();
  });
});
