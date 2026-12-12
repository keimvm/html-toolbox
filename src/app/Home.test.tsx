// @vitest-environment jsdom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, onTestFinished, test, vi } from 'vitest';
import './tool.test-support';
import * as files from '../lib/files';
import * as delivery from './deliver';
import { Home } from './Home';

afterEach(() => vi.restoreAllMocks());

function openHome(folders: boolean) {
  vi.spyOn(files, 'canUseFolders').mockReturnValue(folders);
  const deliver = vi.spyOn(delivery, 'deliver').mockImplementation(() => {});
  const host = document.createElement('div');
  act(() => render(<Home active />, host));
  onTestFinished(() => act(() => render(null, host)));
  const click = async (label: string) => {
    const button = [...host.querySelectorAll('button')].find((item) => item.textContent === label);
    await act(async () => button!.click());
  };
  return { click, deliver };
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
