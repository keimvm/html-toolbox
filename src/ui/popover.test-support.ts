// jsdom にない API 境界だけを模擬する。クリック・Escape・排他表示は実ブラウザーで確認する。
export function installPopover(win: typeof window) {
  const open = new WeakSet<HTMLElement>();
  function toggle(panel: HTMLElement, newState: 'open' | 'closed') {
    const event = new win.Event('beforetoggle');
    Object.defineProperty(event, 'newState', { value: newState });
    panel.dispatchEvent(event);
    if (newState === 'open') open.add(panel);
    else open.delete(panel);
  }
  win.HTMLElement.prototype.showPopover = function () {
    toggle(this, 'open');
  };
  win.HTMLElement.prototype.hidePopover = function () {
    if (open.has(this)) toggle(this, 'closed');
  };
  return { isOpen: (panel: HTMLElement) => open.has(panel) };
}
