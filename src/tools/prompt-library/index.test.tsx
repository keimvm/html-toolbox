// @vitest-environment jsdom
import { act } from 'preact/test-utils';
import { expect, test, vi } from 'vitest';
import { mountTool } from '../../app/tool.test-support';
import { copyText } from '../../lib/clipboard';
import { promptLibrary } from './index';
import { emptyLibrary, serializeLibrary, type Prompt } from './library';

vi.mock('../../lib/clipboard', () => ({ copyText: vi.fn(async () => true) }));
vi.mock('./folder-memory', () => ({
  createFolderMemory: () => ({ load: async () => undefined, save: async () => undefined }),
}));

async function openLibrary(prompts: Prompt[]) {
  const { host, instance } = mountTool(promptLibrary);
  const file = { text: serializeLibrary({ ...emptyLibrary(), prompts }) };
  const createWritable = vi.fn(async () => {
    let pending = '';
    return {
      write: async (data: string) => {
        pending += data;
      },
      close: async () => {
        file.text = pending;
      },
      abort: async () => {},
    };
  });
  const folder = {
    name: '保存先',
    queryPermission: async () => 'granted',
    getFileHandle: async () => ({
      getFile: async () => ({ text: async () => file.text }),
      createWritable,
    }),
  } as unknown as FileSystemDirectoryHandle;
  await act(async () => {
    await instance.receive!('use-folder', { kind: 'folder', folder });
  });
  const click = (selector: string) =>
    act(() => host.querySelector<HTMLButtonElement>(selector)!.click());
  return { host, click, createWritable, file };
}

const first = {
  id: 'a',
  title: '要約',
  summary: '要点を抜き出す',
  body: '  次の文章を要約してください。\n',
  tags: ['文章'],
  hidden: false,
};
const second = { ...first, id: 'b', title: '翻訳', body: '翻訳してください。', tags: ['英語'] };

test('選択を保ったまま、一覧とプレビューから空白や改行を含む本文をコピーできる', async () => {
  const { host, click, createWritable } = await openLibrary([first, second]);
  const preview = () => host.querySelector('.pl-paper p')?.textContent;
  expect(preview()).toBe(first.body);
  click('.pl-card:nth-child(2) .pl-select');
  expect(preview()).toBe(second.body);
  click('.pl-quick-copy');
  expect(copyText).toHaveBeenLastCalledWith(first.body);
  expect(preview()).toBe(second.body);
  click('.pl-copy');
  expect(copyText).toHaveBeenLastCalledWith(second.body);
  expect(createWritable).not.toHaveBeenCalled();
});

test('コピーに失敗したら手動で選択できるように対象の本文を開く', async () => {
  const { host } = await openLibrary([first, second]);
  vi.mocked(copyText).mockResolvedValueOnce(false);
  await act(async () => {
    host.querySelector<HTMLButtonElement>('.pl-card:nth-child(2) .pl-quick-copy')!.click();
  });
  expect(host.querySelector('.pl-paper p')?.textContent).toBe(second.body);
});

test('絞り込みで外れた本文や非表示の本文をプレビューに残さない', async () => {
  const hidden = { ...first, id: 'c', title: '非表示', hidden: true };
  const { host, click } = await openLibrary([hidden, first, second]);
  expect(host.querySelectorAll('.pl-card')).toHaveLength(2);
  click('.pl-card:nth-child(2) .pl-card-tags button');
  expect(host.querySelector('.pl-paper p')?.textContent).toBe(second.body);
  click('.pl-tags .pl-tag[aria-pressed="false"]');
  expect(host.querySelector('.pl-preview')).toBeNull();
  click('.pl-empty button');
  expect(host.querySelector('.pl-paper h2')?.textContent).toBe(first.title);
});

test('空の保存先で見本を開いても、追加を確定するまで書き込まない', async () => {
  const { host, click, createWritable } = await openLibrary([]);
  const dialog = host.querySelector('dialog')!;
  dialog.showModal = () => (dialog.open = true);
  click('.pl-example-actions button');
  expect(host.querySelector<HTMLInputElement>('#pl-title')?.value).toBe(
    host.querySelector('.pl-example h3')?.textContent,
  );
  expect(host.querySelector<HTMLTextAreaElement>('#pl-body')?.value).toBe(
    host.querySelector('.pl-example p')?.textContent,
  );
  expect(createWritable).not.toHaveBeenCalled();
});

test('編集中にほかの画面で変わったプロンプトは、確かめてからでないと上書きしない', async () => {
  const { host, click, createWritable, file } = await openLibrary([first, second]);
  const dialog = host.querySelector('dialog')!;
  dialog.showModal = () => (dialog.open = true);
  dialog.close = () => (dialog.open = false);
  click('.pl-preview-head button');
  const body = host.querySelector<HTMLTextAreaElement>('#pl-body')!;
  act(() => {
    body.value = '自分の変更';
    body.dispatchEvent(new Event('input', { bubbles: true }));
  });
  // ほかのタブで同じプロンプトのタイトルが変わった。
  file.text = serializeLibrary({
    ...emptyLibrary(),
    prompts: [{ ...first, title: 'ほかの画面の変更' }, second],
  });
  const save = async () => {
    await act(async () => {
      host.querySelector<HTMLFormElement>('#pl-form')!.requestSubmit();
    });
    await vi.waitFor(() => expect(host.querySelector('.pl-editor [aria-busy]')).toBeNull());
  };
  await save();
  expect(createWritable).not.toHaveBeenCalled();
  expect(dialog.open).toBe(true);
  expect(host.querySelector('.pl-alert')?.textContent).toContain('ほかの画面で変更されています');
  await save();
  await vi.waitFor(() => expect(createWritable).toHaveBeenCalledTimes(1));
  await vi.waitFor(() => expect(dialog.open).toBe(false));
  expect(JSON.parse(file.text).prompts[0]).toMatchObject({
    id: 'a',
    title: '要約',
    body: '自分の変更',
  });
});
