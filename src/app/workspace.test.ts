// @vitest-environment jsdom
// 画面の移動（URL のハッシュ）と、開いているツール。
import { signal } from '@preact/signals';
import { expect, test, vi } from 'vitest';
import type { ToolDefinition } from './tool';

vi.mock('../ui/components', () => ({ toast: vi.fn() }));

window.matchMedia ??= (() => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
})) as unknown as typeof window.matchMedia;

const tool = (id: string): ToolDefinition => ({
  id,
  name: id,
  description: '',
  icon: '',
  colors: ['#111', '#fff'],
  intents: [],
  create: vi.fn(() => ({ View: () => null, status: signal({}) })),
});

test('URL の直接指定と戻る・進むで、表示に必要なツールだけを一度ずつ用意する', async () => {
  const { registerTools } = await import('./registry');
  const { instances, route, startWorkspace } = await import('./workspace');
  const notes = tool('note-html');
  const pdf = tool('pdf-edit');
  registerTools([pdf, notes]);
  history.replaceState(null, '', '#/pdf-edit');
  startWorkspace();
  expect(route.value).toEqual({ kind: 'tool', id: 'pdf-edit' });
  expect(instances.value.has('pdf-edit')).toBe(true);
  expect(notes.create).not.toHaveBeenCalled();

  const navigate = (hash: string) => {
    history.replaceState(null, '', hash);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  };
  navigate('#/note-html');
  expect(route.value).toEqual({ kind: 'tool', id: 'note-html' });
  expect(instances.value.has('note-html')).toBe(true);
  expect(notes.create).toHaveBeenCalledTimes(1);

  navigate('#/');
  expect(route.value).toEqual({ kind: 'home' });
  navigate('#/note-html');
  expect(notes.create).toHaveBeenCalledTimes(1);
  navigate('#/unknown');
  expect(route.value).toEqual({ kind: 'home' });
  navigate('#/pdf-edit');
  expect(pdf.create).toHaveBeenCalledTimes(1);
});

test('渡したものの受け取りに失敗したら、ツール名を添えて知らせる', async () => {
  const { registerTools } = await import('./registry');
  const { openTool } = await import('./workspace');
  const { toast } = await import('../ui/components');
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const broken: ToolDefinition = {
    ...tool('text-compare'),
    name: '文章比較',
    create: () => ({
      View: () => null,
      status: signal({}),
      receive: () => Promise.reject(new Error('読めませんでした。')),
    }),
  };
  registerTools([broken]);

  openTool('text-compare', { intent: 'compare', input: { kind: 'text', text: '前' } });

  await vi.waitFor(() =>
    expect(toast).toHaveBeenCalledWith('文章比較で受け取れませんでした。読めませんでした。', {
      tone: 'error',
    }),
  );
  expect(logged).toHaveBeenCalled();
  logged.mockRestore();
});
