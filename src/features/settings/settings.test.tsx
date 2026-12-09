import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { defaultGoodsConfig } from '../../shared';
import { newTestApi } from '../testing/localApi';
import { mockDownloads } from '../testing/downloads';
import { renderApp } from '../testing/renderApp';
import { backupIsDue, formatBytes } from './SettingsPage';

vi.mock('../scene-bridge', () => import('../testing/sceneMock'));

afterEach(() => vi.restoreAllMocks());

function goods(name: string) {
  const cfg = defaultGoodsConfig('badge', name);
  cfg.main.image = { kind: 'library', file: 'sticker-star.png' };
  return cfg;
}

describe('settings: my data', () => {
  it('explains local storage and has no account section', async () => {
    renderApp(newTestApi(), '/settings');
    expect(await screen.findByRole('heading', { name: '내 데이터' })).toBeInTheDocument();
    expect(screen.getByText(/이 기기의 브라우저\(IndexedDB\)에만 저장/)).toBeInTheDocument();
    expect(screen.getByText(/브라우저 데이터\(사이트 데이터\)를 지우거나/)).toBeInTheDocument();
    expect(screen.queryByText('계정')).not.toBeInTheDocument();
    expect(screen.queryByText(/비밀번호/)).not.toBeInTheDocument();
    const usage = await screen.findByTestId('storage-usage');
    await waitFor(() => expect(usage).not.toHaveTextContent('불러오는 중'));
  });

  it('shows storage usage from the api', async () => {
    const api = newTestApi();
    vi.spyOn(api, 'getStorageInfo').mockResolvedValue({ usage: 5 * 1024 * 1024, quota: 2 * 1024 * 1024 * 1024, persisted: true, lastBackupAt: null });
    renderApp(api, '/settings');
    expect(await screen.findByText('5.0 MB 사용 중 (브라우저 허용량 약 2.0 GB)')).toBeInTheDocument();
    expect(screen.getByText('브라우저가 이 데이터를 임의로 지우지 않도록 보호하고 있어요.')).toBeInTheDocument();
  });

  it('exports a backup and restores it into another browser after confirming', async () => {
    const source = newTestApi();
    await source.saveProfile('백업주인');
    await source.createGoods(goods('백업 배지'));
    const { files } = mockDownloads();
    const user = userEvent.setup();
    const view = renderApp(source, '/settings');
    await user.click(await screen.findByRole('button', { name: /백업 파일 내려받기/ }));
    expect(await screen.findByText('파일을 내려받았어요.')).toBeInTheDocument();
    expect(files).toHaveLength(1);
    expect(files[0].name).toMatch(/^vendie-backup-\d{4}-\d{2}-\d{2}\.vendie$/);
    view.unmount();

    const target = newTestApi();
    await target.saveProfile('지금주인');
    await target.createGoods(goods('지워질 배지'));
    renderApp(target, '/settings', 'ko', { profile: false });
    const file = new File([files[0].blob], files[0].name, { type: 'application/zip' });
    await user.upload(await screen.findByLabelText('백업 파일 선택'), file);

    // nothing changes until the replace is confirmed
    const confirm = screen.getByRole('group', { name: '백업 불러오기' });
    expect(within(confirm).getByText(/지금 데이터를 모두 바꿀까요/)).toBeInTheDocument();
    expect((await target.listGoods()).map((g) => g.config.name)).toEqual(['지워질 배지']);
    await user.click(within(confirm).getByRole('button', { name: '모두 바꾸고 불러오기' }));

    await waitFor(async () => expect((await target.listGoods()).map((g) => g.config.name)).toEqual(['백업 배지']));
    expect((await target.getProfile())?.nickname).toBe('백업주인');
    expect(await screen.findByText(/백업을 불러왔어요/)).toBeInTheDocument();
  }, 20_000);

  it('cancelling a restore keeps the current data', async () => {
    const api = newTestApi();
    await api.createGoods(goods('그대로 배지'));
    const user = userEvent.setup();
    renderApp(api, '/settings');
    await user.upload(await screen.findByLabelText('백업 파일 선택'), new File(['{}'], 'x.vendie', { type: 'application/zip' }));
    await user.click(within(screen.getByRole('group', { name: '백업 불러오기' })).getByRole('button', { name: '취소' }));
    expect(screen.queryByRole('group', { name: '백업 불러오기' })).not.toBeInTheDocument();
    expect(await api.listGoods()).toHaveLength(1);
  });

  it('rejects an invalid backup file without touching data', async () => {
    const api = newTestApi();
    await api.createGoods(goods('안전한 배지'));
    const user = userEvent.setup();
    renderApp(api, '/settings');
    await user.upload(await screen.findByLabelText('백업 파일 선택'), new File(['not a zip'], 'bad.vendie', { type: 'application/zip' }));
    await user.click(screen.getByRole('button', { name: '모두 바꾸고 불러오기' }));
    expect(await screen.findByText(/올바른 Vendie\(\.vendie\) 파일이 아니거나/)).toBeInTheDocument();
    expect(await api.listGoods()).toHaveLength(1);
  });

  it('deletes all data only after typing the confirmation word', async () => {
    const api = newTestApi();
    await api.createGoods(goods('사라질 배지'));
    const user = userEvent.setup();
    renderApp(api, '/settings');
    await user.click(await screen.findByRole('button', { name: '모든 데이터 삭제' }));
    const submit = screen.getByRole('button', { name: '영구 삭제' });
    expect(submit).toBeDisabled();
    await user.type(screen.getByLabelText('확인을 위해 "삭제"를 입력하세요'), '삭');
    expect(submit).toBeDisabled();
    await user.type(screen.getByLabelText('확인을 위해 "삭제"를 입력하세요'), '제');
    expect(submit).toBeEnabled();
    await user.click(submit);
    await waitFor(async () => expect(await api.listGoods()).toHaveLength(0));
    // everything is gone, including the nickname, so the first-visit setup returns
    expect(await screen.findByRole('heading', { name: '반가워요! 닉네임을 정해 주세요' })).toBeInTheDocument();
  });

  it('shows the storage error message', async () => {
    const api = newTestApi();
    const { ApiError } = await import('../../shared');
    vi.spyOn(api, 'exportBackup').mockRejectedValue(new ApiError('STORAGE'));
    mockDownloads();
    const user = userEvent.setup();
    renderApp(api, '/settings');
    await user.click(await screen.findByRole('button', { name: /백업 파일 내려받기/ }));
    expect(await screen.findByText(/브라우저 저장 공간이 부족하거나 사용할 수 없어요/)).toBeInTheDocument();
  });

  it('shows the last backup and reminds when it is old or missing', async () => {
    const api = newTestApi();
    const info = vi.spyOn(api, 'getStorageInfo').mockResolvedValue({ usage: 1024, quota: null, persisted: false, lastBackupAt: null });
    const view = renderApp(api, '/settings');
    expect(await screen.findByText('아직 백업한 적이 없어요.')).toBeInTheDocument();
    expect(screen.getByText(/7일이 넘었거나 백업한 적이 없어요/)).toBeInTheDocument();
    view.unmount();

    info.mockResolvedValue({ usage: 1024, quota: null, persisted: false, lastBackupAt: new Date().toISOString() });
    renderApp(api, '/settings');
    expect(await screen.findByText(/마지막 백업:/)).toBeInTheDocument();
    expect(screen.queryByText(/7일이 넘었거나/)).not.toBeInTheDocument();
  });

  it('records the backup time after exporting', async () => {
    const api = newTestApi();
    mockDownloads();
    const user = userEvent.setup();
    renderApp(api, '/settings');
    expect(await screen.findByText('아직 백업한 적이 없어요.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /백업 파일 내려받기/ }));
    expect(await screen.findByText(/마지막 백업:/)).toBeInTheDocument();
    expect((await api.getStorageInfo()).lastBackupAt).not.toBeNull();
  });

  it('backupIsDue', () => {
    const now = Date.parse('2026-12-09T00:00:00Z');
    expect(backupIsDue(null, now)).toBe(true);
    expect(backupIsDue('2026-12-08T00:00:00Z', now)).toBe(false);
    expect(backupIsDue('2026-11-30T00:00:00Z', now)).toBe(true);
  });

  it('formats byte sizes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(300 * 1024 * 1024)).toBe('300 MB');
  });
});
