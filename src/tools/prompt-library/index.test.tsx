// @vitest-environment jsdom
import { act } from 'preact/test-utils';
import { expect, onTestFinished, test, vi } from 'vitest';
import { enter, mountTool, stubDialog } from '../../app/tool.test-support';
import { copyText } from '../../lib/clipboard';
import { sitePromptStore, type SitePromptStore } from '../../lib/site-prompts';
import * as components from '../../ui/components';
import { promptLibrary } from './index';
import { emptyLibrary, serializeLibrary, type Prompt } from './library';

vi.mock('../../lib/clipboard', () => ({ copyText: vi.fn(async () => true) }));
vi.mock('../../lib/site-prompts', () => ({ sitePromptStore: vi.fn() }));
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

const submit = (host: HTMLElement) =>
  act(async () => {
    host.querySelector<HTMLFormElement>('#pl-form')!.requestSubmit();
  });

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
  stubDialog(host);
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
  const dialog = stubDialog(host);
  click('.pl-preview-head button');
  enter(host.querySelector<HTMLTextAreaElement>('#pl-body')!, '自分の変更');
  // ほかのタブで同じプロンプトのタイトルが変わった。
  file.text = serializeLibrary({
    ...emptyLibrary(),
    prompts: [{ ...first, title: 'ほかの画面の変更' }, second],
  });
  await submit(host);
  await vi.waitFor(() =>
    expect(host.querySelector('.pl-alert')?.textContent).toContain('ほかの画面の変更'),
  );
  expect(createWritable).not.toHaveBeenCalled();
  expect(dialog.open).toBe(true);
  await submit(host);
  await vi.waitFor(() => expect(dialog.open).toBe(false));
  expect(createWritable).toHaveBeenCalledOnce();
  expect(JSON.parse(file.text).prompts[0]).toMatchObject({
    id: 'a',
    title: '要約',
    body: '自分の変更',
  });
});

test('同じ編集が反映済みなら競合の確認も書き直しもしない', async () => {
  const { host, click, createWritable, file } = await openLibrary([first]);
  const dialog = stubDialog(host);
  click('.pl-preview-head button');
  enter(host.querySelector<HTMLTextAreaElement>('#pl-body')!, '変更済み');
  file.text = serializeLibrary({ ...emptyLibrary(), prompts: [{ ...first, body: '変更済み' }] });
  await submit(host);
  await vi.waitFor(() => expect(dialog.open).toBe(false));
  expect(createWritable).not.toHaveBeenCalled();
  expect(host.querySelector('.pl-paper p')?.textContent).toBe('変更済み');
});

test('追加の保存中に追記した本文は、同じ項目の編集として保存できる', async () => {
  const { host, click, file } = await openLibrary([first]);
  const dialog = stubDialog(host);
  click('.pl-new');
  enter(host.querySelector<HTMLInputElement>('#pl-title')!, '校正');
  const body = host.querySelector<HTMLTextAreaElement>('#pl-body')!;
  enter(body, '初稿');
  act(() => host.querySelector<HTMLFormElement>('#pl-form')!.requestSubmit());
  enter(body, '追記した本文');
  await vi.waitFor(() => expect(host.querySelector('.pl-paper p')?.textContent).toBe('初稿'));
  expect(dialog.open).toBe(true);
  expect(body.value).toBe('追記した本文');
  await submit(host);
  await vi.waitFor(() => expect(dialog.open).toBe(false));
  expect(JSON.parse(file.text).prompts).toMatchObject([first, { body: '追記した本文' }]);
});

test('ほかのタブで変更された項目は削除せず、削除済みなら書き直さず閉じる', async () => {
  const ask = vi.spyOn(components, 'ask').mockResolvedValue({ value: 'delete' });
  onTestFinished(() => ask.mockRestore());
  const { host, click, createWritable, file } = await openLibrary([first]);
  const dialog = stubDialog(host);
  click('.pl-preview-head button');
  file.text = serializeLibrary({ ...emptyLibrary(), prompts: [{ ...first, body: '変更済み' }] });
  click('.pl-delete');
  await vi.waitFor(() =>
    expect(host.querySelector('.pl-alert')?.textContent).toContain('削除しませんでした'),
  );
  file.text = serializeLibrary(emptyLibrary());
  click('.pl-delete');
  await vi.waitFor(() => expect(dialog.open).toBe(false));
  expect(createWritable).not.toHaveBeenCalled();
});

test.each([
  { failure: '書き込みに失敗した', saved: false, conflict: false },
  { failure: '応答だけが途切れた', saved: true, conflict: false },
  { failure: '応答が途切れた後に別の端末で編集した', saved: true, conflict: true },
])(
  'サーバーへの追加で $failure 場合も、入力を保ち再試行で二重に追加しない',
  async ({ saved, conflict }) => {
    let text = serializeLibrary({ ...emptyLibrary(), prompts: [first] });
    let fail!: (error: Error) => void;
    const write = vi
      .fn<SitePromptStore['write']>()
      .mockImplementationOnce((next) => {
        if (saved) text = next;
        return new Promise<void>((_, reject) => {
          fail = reject;
        });
      })
      .mockImplementationOnce(async (next) => {
        text = next;
      });
    vi.mocked(sitePromptStore).mockReturnValueOnce({
      read: async () => ({ text, revision: '1' }),
      write,
    });
    const { host } = mountTool(promptLibrary);
    const preview = () => host.querySelector('.pl-paper p')?.textContent;
    await vi.waitFor(() => expect(preview()).toBe(first.body));
    const dialog = stubDialog(host);
    act(() => host.querySelector<HTMLButtonElement>('.pl-new')!.click());
    enter(host.querySelector<HTMLInputElement>('#pl-title')!, '校正');
    enter(host.querySelector<HTMLTextAreaElement>('#pl-body')!, '自分の変更');

    await submit(host);
    await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(1));
    expect(dialog.open).toBe(true);
    expect(preview()).toBe(first.body);

    const message = 'サーバーに保存できませんでした。';
    await act(async () => fail(new Error(message)));
    await vi.waitFor(() => expect(host.querySelector('.pl-alert')?.textContent).toBe(message));
    expect(dialog.open).toBe(true);
    expect(host.querySelector<HTMLTextAreaElement>('#pl-body')?.value).toBe('自分の変更');
    expect(preview()).toBe(first.body);

    if (conflict) {
      const data = JSON.parse(text);
      data.prompts[1].title = '別の端末の題名';
      text = serializeLibrary(data);
      await submit(host);
      await vi.waitFor(() =>
        expect(host.querySelector('.pl-alert')?.textContent).toContain('別の端末の題名'),
      );
      expect(write).toHaveBeenCalledOnce();
    }
    await submit(host);
    await vi.waitFor(() => expect(dialog.open).toBe(false));
    await vi.waitFor(() => expect(preview()).toBe('自分の変更'));
    expect(write).toHaveBeenCalledTimes(saved && !conflict ? 1 : 2);
    expect(JSON.parse(text).prompts).toMatchObject([first, { title: '校正', body: '自分の変更' }]);
  },
);
