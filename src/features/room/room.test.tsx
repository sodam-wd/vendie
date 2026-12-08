import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApi } from '../../api/mock';
import { renderApp } from '../testing/renderApp';
import { ensureFixedObjects } from './RoomPage';

vi.mock('../scene-bridge', () => import('../testing/sceneMock'));

describe('My Room navigation', () => {
  it('guests get a landing page with signup/login', async () => {
    renderApp(createMockApi(), '/room');
    expect(await screen.findByRole('heading', { name: '구경하러 오셨나요?' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '가입하기' })).toBeInTheDocument();
  });

  it('3D click and the text menu both navigate', async () => {
    const api = createMockApi();
    await api.signup('방주인', 'password123', false);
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
    renderApp(createMockApi(), '/settings');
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
