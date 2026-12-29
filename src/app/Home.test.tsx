// @vitest-environment jsdom
import { act } from 'preact/test-utils';
import { afterEach, expect, test, vi } from 'vitest';
import { mount } from './tool.test-support';
import * as files from '../lib/files';
import * as delivery from './deliver';
import { Home } from './Home';
import { registerTools } from './registry';

afterEach(() => vi.restoreAllMocks());

registerTools([
  {
    id: 'notes',
    name: 'ノート',
    icon: '',
    description: '',
    colors: ['#111', '#fff'],
    intents: [{ id: 'open', label: '開く', accepts: () => true, mayAccept: () => true }],
    create: vi.fn(),
  },
]);

function openHome(folders: boolean) {
  vi.spyOn(files, 'canUseFolders').mockReturnValue(folders);
  const deliver = vi.spyOn(delivery, 'deliver').mockImplementation(() => {});
  const { host } = mount((active) => <Home active={active} />);
  const click = async (label: string) => {
    const button = [...host.querySelectorAll('button')].find((item) => item.textContent === label);
    await act(async () => button!.click());
  };
  return { host, click, deliver };
}

test('ファイルとフォルダは別々に選び、複数のファイルはまとめて渡す', async () => {
  const selected = [new File(['前'], '前.txt'), new File(['後'], '後.txt')];
  const folder = { kind: 'directory', name: 'ノート' };
  vi.stubGlobal('showDirectoryPicker', vi.fn().mockResolvedValue(folder));
  vi.spyOn(files, 'pickFiles').mockResolvedValue(selected);
  const { click, deliver } = openHome(true);

  await click('ファイルを選ぶ');
  expect(window.showDirectoryPicker).not.toHaveBeenCalled();
  expect(deliver).toHaveBeenNthCalledWith(1, { kind: 'files', files: selected });
  await click('フォルダを選ぶ');
  expect(deliver).toHaveBeenNthCalledWith(2, { kind: 'folder', folder });
});

test('フォルダ選択に非対応でもファイルを選べ、キャンセルしたら何も渡さない', async () => {
  const pick = vi.spyOn(files, 'pickFiles').mockResolvedValue([]);
  const { click, deliver } = openHome(false);
  await click('ファイルを選ぶ');
  expect(pick).toHaveBeenCalledOnce();
  expect(deliver).not.toHaveBeenCalled();
});

test('前のフォルダを受け取っても、次のドラッグの候補表示を消さない', async () => {
  const { host, deliver } = openHome(true);
  const card = host.querySelector<HTMLElement>('[data-tool="notes"]')!;
  const folder = { kind: 'directory', name: 'ノート' };
  const item = {
    kind: 'file',
    type: '',
    webkitGetAsEntry: () => ({ isDirectory: true }),
    getAsFileSystemHandle: async () => folder,
  };
  function drag(type: string) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { dataTransfer: { types: ['Files'], items: [item], files: [] } });
    card.dispatchEvent(event);
  }
  const received = new Promise<void>((resolve) => {
    deliver.mockImplementationOnce(() => resolve());
  });
  await act(async () => {
    drag('drop');
    drag('dragover');
    await received;
  });
  expect(deliver).toHaveBeenCalledWith({ kind: 'folder', folder }, { only: 'notes' });
  expect(card.dataset.accept).toBe('yes');
  expect(card.dataset.over).toBe('');
  act(() => drag('dragend'));
  expect(card.dataset.accept).toBeUndefined();
  expect(card.dataset.over).toBeUndefined();
});
