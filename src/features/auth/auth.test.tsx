import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApi } from '../../api/mock';
import { renderApp } from '../testing/renderApp';

vi.mock('../scene-bridge', () => import('../testing/sceneMock'));

describe('signup / login flow', () => {
  it('requires nickname check, shows the recovery code once, then enters My Room', async () => {
    const api = createMockApi();
    const user = userEvent.setup();
    renderApp(api, '/signup');

    const nick = await screen.findByLabelText('닉네임');
    await user.type(nick, '토끼수집가');
    await user.type(screen.getByLabelText('비밀번호'), 'short');
    await user.type(screen.getByLabelText('비밀번호 확인'), 'short');
    await user.click(screen.getByRole('button', { name: '가입하기' }));
    // not checked yet + short password
    expect(screen.getByText('닉네임 중복 확인을 먼저 해 주세요.')).toBeInTheDocument();
    expect(screen.getByText('비밀번호는 8자 이상이어야 해요.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '중복 확인' }));
    expect(await screen.findByText('사용할 수 있는 닉네임이에요.')).toBeInTheDocument();

    await user.clear(screen.getByLabelText('비밀번호'));
    await user.type(screen.getByLabelText('비밀번호'), 'password123');
    await user.clear(screen.getByLabelText('비밀번호 확인'));
    await user.type(screen.getByLabelText('비밀번호 확인'), 'password123');
    await user.click(screen.getByRole('button', { name: '가입하기' }));

    const code = await screen.findByTestId('recovery-code');
    expect(code.textContent).toMatch(/[A-Z0-9-]{10,}/);
    const go = screen.getByRole('button', { name: '내 방으로 가기' });
    expect(go).toBeDisabled();
    await user.click(screen.getByLabelText('복구 코드를 안전하게 보관했어요'));
    await user.click(go);

    expect(await screen.findByRole('heading', { name: '내 방' })).toBeInTheDocument();
    expect(screen.queryByTestId('recovery-code')).not.toBeInTheDocument();
  });

  it('reports a taken nickname and wrong credentials', async () => {
    const api = createMockApi();
    await api.signup('펭귄', 'password123', false);
    await api.logout();
    const user = userEvent.setup();
    renderApp(api, '/signup');
    await user.type(await screen.findByLabelText('닉네임'), '펭귄');
    await user.click(screen.getByRole('button', { name: '중복 확인' }));
    expect(await screen.findByText('이미 사용 중인 닉네임이에요.')).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: '이미 계정이 있어요' }));
    await user.type(await screen.findByLabelText('닉네임'), '펭귄');
    await user.type(screen.getByLabelText('비밀번호'), 'wrongpass1');
    await user.click(screen.getByRole('button', { name: '로그인' }));
    expect(await screen.findByText('닉네임 또는 비밀번호가 맞지 않아요.')).toBeInTheDocument();

    await user.clear(screen.getByLabelText('비밀번호'));
    await user.type(screen.getByLabelText('비밀번호'), 'password123');
    await user.click(screen.getByRole('button', { name: '로그인' }));
    expect(await screen.findByRole('heading', { name: '내 방' })).toBeInTheDocument();
  });

  it('guards making pages for guests', async () => {
    renderApp(createMockApi(), '/workshop');
    expect(await screen.findByRole('heading', { name: '로그인이 필요해요' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: '로그인' }).some((a) => a.getAttribute('href')?.startsWith('/login?next='))).toBe(true);
  });

  it('shows the server setup notice when the api is not configured', async () => {
    const api = { ...createMockApi(), isConfigured: () => false };
    renderApp(api, '/room');
    await waitFor(() => expect(screen.getByRole('heading', { name: '서버 설정이 필요해요' })).toBeInTheDocument());
  });
});
