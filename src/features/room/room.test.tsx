import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { newTestApi } from '../testing/localApi';
import { renderApp } from '../testing/renderApp';
import { mockDownloads } from '../testing/downloads';
import { useSettings } from '../settings/store';
import { ensureFixedObjects } from './RoomPage';

vi.mock('../scene-bridge', () => import('../testing/sceneMock'));

afterEach(() => vi.restoreAllMocks());

describe('My Room navigation', () => {
  it('first visit opens my room directly, with a one-time storage notice', async () => {
    const user = userEvent.setup();
    renderApp(newTestApi(), '/room', 'ko', { storageNoticeSeen: false });
    expect(await screen.findByRole('heading', { name: '내 방' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '로그인' })).not.toBeInTheDocument();
    const notice = screen.getByRole('region', { name: '이 브라우저에 저장돼요.' });
    await user.click(within(notice).getByRole('button', { name: '알겠어요' }));
    expect(screen.queryByRole('region', { name: '이 브라우저에 저장돼요.' })).not.toBeInTheDocument();
    expect(useSettings.getState().storageNoticeSeen).toBe(true);
  });

  it('exports the room as a display file', async () => {
    const api = newTestApi();
    const spy = vi.spyOn(api, 'exportRoom');
    const { files } = mockDownloads();
    const user = userEvent.setup();
    renderApp(api, '/room');
    await user.click(await screen.findByRole('button', { name: /방 파일로 내보내기/ }));
    expect(await screen.findByText('파일을 내려받았어요.')).toBeInTheDocument();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(files).toHaveLength(1);
    expect(files[0].name).toMatch(/^vendie-room-\d{4}-\d{2}-\d{2}\.vendie$/);
    expect((await api.inspectVendieFile(new File([files[0].blob], files[0].name))).kind).toBe('room');
  });

  it('3D click and the text menu both navigate', async () => {
    const api = newTestApi();
    const user = userEvent.setup();
    renderApp(api, '/room');
    // text alternative menu
    const menu = await screen.findByRole('navigation', { name: '방 안의 물건 (텍스트 메뉴)' });
    expect(menu).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: '공방 작업대' }));
    expect(await screen.findByRole('heading', { name: '공방' })).toBeInTheDocument();

    // 3D object click (scene mock) → storage box opens the collection
    await user.click(screen.getByRole('link', { name: /내 방/ }));
    await user.click(await screen.findByTestId('room-obj-storage'));
    expect(await screen.findByRole('heading', { name: '보관함' })).toBeInTheDocument();
  });

  it('always provides workbench and storage objects', () => {
    const out = ensureFixedObjects([]);
    expect(out.map((o) => o.objectType).sort()).toEqual(['storage', 'workbench']);
  });
});

describe('i18n and settings', () => {
  it('switches the whole UI to English', async () => {
    const user = userEvent.setup();
    renderApp(newTestApi(), '/settings');
    expect(await screen.findByRole('heading', { name: '설정' })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'English' }));
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('en');
    const sound = within(screen.getByRole('main')).getByRole('switch', { name: 'Sound effects' });
    const before = sound.getAttribute('aria-checked');
    await user.click(sound);
    expect(sound.getAttribute('aria-checked')).not.toBe(before);
  });
});
