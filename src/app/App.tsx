// toolbox の画面全体。ツール一覧と、一度開いたツールの画面を並べ、今見ている画面だけを出す。
import type { ComponentChildren } from 'preact';
import { useEffect, useErrorBoundary, useLayoutEffect, useRef } from 'preact/hooks';
import { isIOS } from '../lib/platform';
import { siteNavigation } from '../lib/site-shell';
import { AskHost, Button, Toasts } from '../ui/components';
import { Icon } from '../ui/icons';
import { About } from './About';
import { Chooser } from './Chooser';
import { toolStyle } from './colors';
import { ToolContext, versionLabel } from './frame';
import { allTools } from './registry';
import { Home } from './Home';
import toolboxIcon from './toolbox-icon.png';
import type { ToolDefinition } from './tool';
import { goHome, guarded, instances, route, routeRendered, statuses } from './workspace';

/** 1つのツールの不具合で、ほかのツールやツール一覧を止めない。 */
function Boundary({ tool, children }: { tool: ToolDefinition; children: ComponentChildren }) {
  const [error, reset] = useErrorBoundary((caught) => console.error(caught));
  if (error)
    return (
      <div class="tb-empty tool-crash">
        <div class="tb-empty-mark">
          <Icon name="info" />
        </div>
        <h2 class="tb-empty-title">{tool.name}で問題が起きました</h2>
        <p class="tb-empty-text">
          ほかのツールはそのまま使えます。もう一度試すか、保存していない作業を保存してから、ページを再読み込みしてください。
          <br />
          <small>{error instanceof Error ? error.message : String(error)}</small>
        </p>
        <div class="tb-empty-actions">
          <Button variant="primary" onClick={reset}>
            もう一度表示する
          </Button>
          <Button onClick={goHome}>ツール一覧へ戻る</Button>
        </div>
      </div>
    );
  return <>{children}</>;
}

function setFavicon(href: string) {
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.append(link);
  }
  if (link.href !== href) link.href = href;
}

/**
 * タブの題名とアイコン。ツールではそのツールのアイコン、保存していない作業があれば ● を付ける。
 * ほかの画面で動き続けているもの（`ongoing`。タイマーの残り時間など）は、どの画面でも題名の先頭に出す。
 * 状態が変わるたびに書き直すため、App 全体を描き直さないよう分けておく。
 */
function TabTitle({ tool }: { tool: ToolDefinition | undefined }) {
  const status = tool ? instances.value.get(tool.id)?.status.value : undefined;
  const ongoing = statuses.value
    .filter((entry) => entry.tool !== tool && entry.status?.ongoing)
    .map((entry) => `${entry.status!.ongoing} — `)
    .join('');
  const name = tool && (status?.title ? `${status.title} — ${tool.name}` : tool.name);
  const title = tool
    ? `${status?.unsaved ? '● ' : ''}${ongoing}${name} — toolbox`
    : `${ongoing}toolbox ${versionLabel}`;
  useEffect(() => {
    document.title = title;
  }, [title]);
  useEffect(() => {
    setFavicon(tool?.icon ?? toolboxIcon);
  }, [tool]);
  return null;
}

export function App() {
  const current = route.value;
  const first = useRef(true);
  const activeTool =
    current.kind === 'tool' ? allTools().find((tool) => tool.id === current.id) : undefined;

  // 画面を移ったら、移った先の見出しへフォーカスを移す（読み上げで場所が分かるように）。
  useLayoutEffect(() => {
    routeRendered();
    if (first.current) {
      first.current = false;
      return;
    }
    const heading =
      current.kind === 'home'
        ? document.querySelector<HTMLElement>('.home-title')
        : document.querySelector<HTMLElement>(`[data-tool-view="${current.id}"] h1`);
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
    window.scrollTo(0, 0);
  }, [current.kind === 'tool' ? current.id : '']);

  useEffect(() => {
    let confirmed: Event | undefined;
    const reset = () => {
      confirmed = undefined;
    };
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (guarded.value && (!confirmed || confirmed.defaultPrevented)) event.preventDefault();
      reset();
    };
    // iOS では beforeunload に頼れないため、サイトを移る直前に確かめる。
    const beforeNavigate = (event: Event) => {
      if (event.defaultPrevented || !guarded.value) return;
      if (!window.confirm('サイトを移ると、作業中の内容が失われます。移動しますか？')) {
        event.preventDefault();
        return;
      }
      // 同じ操作で beforeunload も届くブラウザーでは二重に尋ねない。
      confirmed = event;
      setTimeout(reset, 0);
    };
    addEventListener('beforeunload', beforeUnload);
    if (siteNavigation && isIOS) addEventListener('site-before-navigate', beforeNavigate);
    return () => {
      removeEventListener('beforeunload', beforeUnload);
      removeEventListener('site-before-navigate', beforeNavigate);
    };
  }, []);

  return (
    <>
      <div class="home-view" hidden={current.kind !== 'home'}>
        <Home active={current.kind === 'home'} />
      </div>
      {allTools().map((tool) => {
        const instance = instances.value.get(tool.id);
        if (!instance) return null;
        const active = current.kind === 'tool' && current.id === tool.id;
        const View = instance.View;
        return (
          <section
            key={tool.id}
            class="tool-view"
            data-tool-view={tool.id}
            hidden={!active}
            style={toolStyle(tool)}
            aria-label={tool.name}
          >
            <ToolContext.Provider value={tool}>
              <Boundary tool={tool}>
                <View active={active} />
              </Boundary>
            </ToolContext.Provider>
          </section>
        );
      })}
      <TabTitle tool={activeTool} />
      <Chooser />
      <About />
      <AskHost />
      <Toasts />
    </>
  );
}
