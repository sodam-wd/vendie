import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApi } from '../../api/mock';
import { defaultMachineConfig } from '../../shared';
import { renderApp } from '../testing/renderApp';
import { switchGoodsType } from './GoodsWizard';
import { defaultGoodsConfig } from '../../shared';

vi.mock('../scene-bridge', () => import('../testing/sceneMock'));

describe('workshop', () => {
  it('shows an empty-state CTA', async () => {
    const api = createMockApi();
    await api.signup('제작자', 'password123', false);
    renderApp(api, '/workshop');
    expect(await screen.findByText('아직 만든 굿즈가 없어요.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '첫 굿즈 만들기' })).toHaveAttribute('href', '/workshop/new');
  });

  it('image → type → options → preview → save → register', async () => {
    const api = createMockApi();
    await api.signup('제작자', 'password123', false);
    const machine = await api.createMachine('fixed', '내 자판기', defaultMachineConfig('fixed'));
    const user = userEvent.setup();
    renderApp(api, '/workshop/new');

    // step 1: image (later steps are locked until an image is chosen)
    expect(await screen.findByRole('button', { name: '3. 옵션' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'character hamster' }));
    expect(screen.getByRole('button', { name: 'character hamster' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: '다음' }));

    // step 2: type
    await user.click(screen.getByLabelText('아크릴 키링'));
    await user.click(screen.getByRole('button', { name: '다음' }));

    // step 3: options (keyring specific)
    expect(screen.getByText('이 유형은 투명 PNG의 외곽선으로 모양을 만들어요.')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: '하트' }));
    // undo restores previous hook shape
    await user.click(screen.getByRole('button', { name: /실행 취소/ }));
    expect(screen.getByRole('radio', { name: '원형' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: /다시 실행/ }));
    expect(screen.getByRole('radio', { name: '하트' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: '다음' }));

    // step 4: preview
    expect(screen.getByTestId('goods-stage')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '다음' }));

    // step 5: save
    const name = screen.getByLabelText('이름');
    await user.clear(name);
    await user.type(name, '햄찌 키링');
    await user.click(screen.getByRole('button', { name: '굿즈 저장' }));

    // step 6: register to machine
    expect(await screen.findByRole('heading', { name: '자판기에 등록' })).toBeInTheDocument();
    const goods = await api.listGoods();
    expect(goods).toHaveLength(1);
    expect(goods[0].type).toBe('keyring');
    expect(goods[0].config.name).toBe('햄찌 키링');
    expect(goods[0].config.type === 'keyring' && goods[0].config.hook.shape).toBe('heart');

    await user.selectOptions(screen.getByLabelText('자판기'), machine.id);
    await user.click(screen.getByRole('button', { name: '등록하기' }));
    expect(await screen.findByText('자판기에 등록했어요.')).toBeInTheDocument();
    await waitFor(async () => expect(await api.listListings(machine.id)).toHaveLength(1));
  });

  it('rejects unsupported files before upload', async () => {
    const api = createMockApi();
    await api.signup('제작자', 'password123', false);
    const user = userEvent.setup({ applyAccept: false });
    renderApp(api, '/workshop/new');
    const input = await screen.findByTestId('file-input');
    await user.upload(input, new File(['x'], 'a.gif', { type: 'image/gif' }));
    expect(await screen.findByText('PNG, JPG, WebP 이미지만 올릴 수 있어요.')).toBeInTheDocument();
    expect(await api.listAssets()).toHaveLength(0);
  });

  it('switching type keeps name and image placement', () => {
    const c = defaultGoodsConfig('photocard', 'A');
    c.main.image = { kind: 'library', file: 'sticker-heart.png' };
    c.main.scale = 2;
    const n = switchGoodsType(c, 'badge');
    expect(n.type).toBe('badge');
    expect(n.name).toBe('A');
    expect(n.main.scale).toBe(2);
  });
});
