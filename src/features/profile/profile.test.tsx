import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { defaultGoodsConfig } from '../../shared';
import { newTestApi } from '../testing/localApi';
import { renderApp } from '../testing/renderApp';
import { useDbStatus } from '../api/dbStatus';

vi.mock('../scene-bridge', () => import('../testing/sceneMock'));

describe('local nickname profile', () => {
  it('first visit asks for a nickname (no password), then opens my room', async () => {
    const api = newTestApi();
    const user = userEvent.setup();
    renderApp(api, '/room', 'ko', { profile: false });
    expect(await screen.findByRole('heading', { name: '반가워요! 닉네임을 정해 주세요' })).toBeInTheDocument();
    expect(screen.getByText(/모든 데이터는 이 브라우저에만 저장돼요/)).toBeInTheDocument();
    expect(document.querySelector('input[type="password"]')).toBeNull();

    const field = screen.getByLabelText('닉네임');
    const submit = screen.getByRole('button', { name: '시작하기' });
    await user.type(field, '가');
    expect(screen.getByText('닉네임은 2~15자로 정해 주세요.')).toBeInTheDocument();
    expect(submit).toBeDisabled();
    await user.type(field, '나 다');
    expect(screen.getByText('닉네임에는 글자, 숫자, _ . - 만 쓸 수 있어요.')).toBeInTheDocument();
    await user.clear(field);
    await user.type(field, '햄찌');
    await user.click(submit);

    expect(await screen.findByRole('heading', { name: '내 방' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '내 닉네임 햄찌, 설정 열기' })).toBeInTheDocument();
    expect((await api.getProfile())?.nickname).toBe('햄찌');
  }, 20_000);

  it('every screen waits for the profile, not only the room', async () => {
    renderApp(newTestApi(), '/workshop', 'ko', { profile: false });
    expect(await screen.findByRole('heading', { name: '반가워요! 닉네임을 정해 주세요' })).toBeInTheDocument();
  });

  it('changes the nickname in settings', async () => {
    const api = newTestApi();
    await api.saveProfile('처음이름');
    const user = userEvent.setup();
    renderApp(api, '/settings', 'ko', { profile: false });
    const section = await screen.findByRole('region', { name: '닉네임' });
    const field = within(section).getByLabelText('닉네임');
    expect(field).toHaveValue('처음이름');
    expect(within(section).getByRole('button', { name: '닉네임 바꾸기' })).toBeDisabled();
    await user.clear(field);
    await user.type(field, '새이름');
    await user.click(within(section).getByRole('button', { name: '닉네임 바꾸기' }));
    expect(await screen.findByText(/닉네임을 바꿨어요/)).toBeInTheDocument();
    expect((await api.getProfile())?.nickname).toBe('새이름');
    expect(screen.getByRole('link', { name: '내 닉네임 새이름, 설정 열기' })).toBeInTheDocument();
  });
});

describe('database upgraded in another tab', () => {
  afterEach(() => useDbStatus.setState({ versionChanged: false }));

  it('asks to reload this tab', async () => {
    renderApp(newTestApi(), '/room');
    expect(await screen.findByRole('heading', { name: '내 방' })).toBeInTheDocument();
    expect(screen.queryByText(/다른 탭에서 Vendie가 새 버전으로 열렸어요/)).not.toBeInTheDocument();
    act(() => useDbStatus.getState().setVersionChanged(true));
    const alert = await screen.findByText(/다른 탭에서 Vendie가 새 버전으로 열렸어요/);
    expect(within(alert.parentElement!).getByRole('button', { name: '새로고침' })).toBeInTheDocument();
  });
});

describe('changes from other tabs', () => {
  afterEach(() => useDbStatus.setState({ versionChanged: false, resetElsewhere: false }));

  /** Minimal event source standing in for the api's other-tab notifications. */
  function fakeEvents() {
    const listeners = new Set<(k: 'data' | 'reset') => void>();
    return {
      emit: (k: 'data' | 'reset') => listeners.forEach((l) => l(k)),
      events: {
        onExternalChange: (l: (k: 'data' | 'reset') => void) => {
          listeners.add(l);
          return () => listeners.delete(l);
        },
      },
    };
  }

  it("'data' refreshes lists without a banner", async () => {
    const api = newTestApi();
    await api.saveProfile('나나');
    const { emit, events } = fakeEvents();
    renderApp(api, '/workshop', 'ko', { events, profile: false });
    expect(await screen.findByText('아직 만든 굿즈가 없어요.')).toBeInTheDocument();
    // another tab (same database) creates goods
    const cfg = defaultGoodsConfig('badge', '다른 탭 배지');
    cfg.main.image = { kind: 'library', file: 'sticker-star.png' };
    await api.createGoods(cfg);
    act(() => emit('data'));
    expect(await screen.findByText('다른 탭 배지')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it("'reset' reloads all data now and asks to reload the tab", async () => {
    const api = newTestApi();
    await api.saveProfile('나나');
    const cfg = defaultGoodsConfig('badge', '복원 전 배지');
    cfg.main.image = { kind: 'library', file: 'sticker-star.png' };
    const g = await api.createGoods(cfg);
    const { emit, events } = fakeEvents();
    renderApp(api, '/workshop', 'ko', { events, profile: false });
    expect(await screen.findByText('복원 전 배지')).toBeInTheDocument();
    // another tab restored a backup that does not contain this goods
    await api.deleteGoods(g.id);
    act(() => emit('reset'));
    expect(await screen.findByText(/다른 탭에서 백업을 복원했거나 모든 데이터를 삭제했어요/)).toBeInTheDocument();
    expect(await screen.findByText('아직 만든 굿즈가 없어요.')).toBeInTheDocument();
  });

  it('unsubscribes on unmount', () => {
    const { events } = fakeEvents();
    const off = vi.fn();
    const view = renderApp(newTestApi(), '/room', 'ko', { events: { onExternalChange: (l) => (events.onExternalChange(l), off) } });
    view.unmount();
    expect(off).toHaveBeenCalledTimes(1);
  });
});
