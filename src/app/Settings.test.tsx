// @vitest-environment jsdom
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, onTestFinished, test, vi } from 'vitest';
import './tool.test-support';
import { THEME_KEY, toggleTheme, themeChoice } from '../lib/theme';
import { installPopover } from '../ui/popover.test-support';
import { CARDS_KEY } from './cards';
import { Home } from './Home';
import { registerTools } from './registry';

const ids = ['a', 'b', 'c'];
function mountHome() {
  registerTools(
    ids.map((id) => ({
      id,
      name: id,
      icon: '',
      colors: ['#111', '#fff'] as const,
      description: '',
      intents: [],
      create: vi.fn(),
    })),
  );
  const host = document.createElement('div');
  document.body.append(host);
  onTestFinished(() => {
    act(() => render(null, host));
    host.remove();
  });
  const show = (active: boolean) => act(() => render(<Home active={active} />, host));
  show(true);
  return { host, show };
}

test('以前の並びと非表示を引き継ぎ、全部隠しても設定から初期状態に戻せる', async () => {
  localStorage.setItem(CARDS_KEY, JSON.stringify({ order: ['c', 'a', 'b'], hidden: ['a'] }));
  localStorage.setItem('toolbox-flow', 'off');
  window.dispatchEvent(new StorageEvent('storage', { key: null }));
  const { host } = mountHome();
  const visible = () =>
    [...host.querySelectorAll<HTMLElement>('[data-tool]')].map((item) => item.dataset.tool);
  const click = async (selector: string) => {
    await act(async () => host.querySelector<HTMLElement>(selector)!.click());
  };

  expect(visible()).toEqual(['c', 'b']);
  act(() => host.querySelector<HTMLElement>('.settings')!.showPopover());
  await click('[aria-label="cを後へ移動"]');
  await click('[aria-label="aを表示"]');
  expect(visible()).toEqual(['a', 'c', 'b']);
  expect(JSON.parse(localStorage.getItem(CARDS_KEY)!)).toEqual({ order: ['a', 'c', 'b'] });

  for (const id of ids) await click(`[aria-label="${id}を表示"]`);
  expect(visible()).toEqual([]);
  expect(host.querySelector('.home-none [popovertarget]')?.getAttribute('popovertarget')).toBe(
    host.querySelector('.settings')?.id,
  );
  await click('input[value="dark"]');
  expect(document.documentElement.dataset.tbTheme).toBe('dark');
  await click('.settings-reset');
  expect(visible()).toEqual(ids);
  expect(document.documentElement.dataset.tbTheme).toBeUndefined();
  for (const key of [CARDS_KEY, THEME_KEY, 'toolbox-flow'])
    expect(localStorage.getItem(key)).toBeNull();
});

test('設定中は貼り付けを受け付けず、別の画面に移ると設定を閉じる', () => {
  const { isOpen } = installPopover(window);
  const { host, show } = mountHome();
  const panel = host.querySelector<HTMLElement>('.settings')!;
  const paste = () => {
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { getData: () => '文章' } });
    panel.querySelector('button')!.dispatchEvent(event);
    return event.defaultPrevented;
  };
  act(() => panel.showPopover());
  expect(isOpen(panel)).toBe(true);
  expect(paste()).toBe(false);
  show(false);
  expect(isOpen(panel)).toBe(false);
  show(true);
  expect(paste()).toBe(true);
});

test('単独で OS と同じ配色に切り替えると、自動に戻して記録を消す', () => {
  localStorage.removeItem(THEME_KEY);
  window.dispatchEvent(new StorageEvent('storage', { key: THEME_KEY }));
  toggleTheme();
  expect(localStorage.getItem(THEME_KEY)).toBe('dark');
  toggleTheme();
  expect(themeChoice.value).toBeNull();
  expect(localStorage.getItem(THEME_KEY)).toBeNull();
});
