// @vitest-environment jsdom
import { render } from 'preact';
import { expect, test } from 'vitest';
import { usePageInput } from './input';

test('切り替え直後の入力は表示中の画面だけが受け取り、ダイアログ表示中と破棄後は反応しない', () => {
  const host = document.createElement('div');
  const received: string[][] = [];
  function Page({ name, active }: { name: string; active: boolean }) {
    usePageInput(active, 'keydown', (event) => received.push([name, event.key]), 'window');
    usePageInput(active, 'paste', (event) => received.push([name, event.type]));
    return null;
  }
  function show(first: boolean) {
    // act で useEffect を待つと、表示直後の取りこぼしを検出できない。
    render(
      <>
        <Page name="ホーム" active={first} />
        <Page name="ツール" active={!first} />
      </>,
      host,
    );
  }
  function send() {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    document.dispatchEvent(new Event('paste'));
    return received.splice(0);
  }
  const dialog = document.createElement('dialog');
  document.body.append(dialog);
  try {
    show(true);
    expect(send()).toEqual([
      ['ホーム', 'a'],
      ['ホーム', 'paste'],
    ]);
    dialog.open = true;
    expect(send()).toEqual([]);
    dialog.open = false;
    show(false);
    expect(send()).toEqual([
      ['ツール', 'a'],
      ['ツール', 'paste'],
    ]);
    show(true);
    expect(send()).toEqual([
      ['ホーム', 'a'],
      ['ホーム', 'paste'],
    ]);
  } finally {
    render(null, host);
    dialog.remove();
  }
  expect(send()).toEqual([]);
});
