// ツール画面の共通の枠。上部のヘッダーの左上の一角は全ツールで同じ中身・順序にする：
// ホームへ戻る・ツールのアイコンと名前（押すとほかのツールへ移るメニュー）・配色の切り替え。
// 右側にはツール固有の操作を置く。右下に版番号を出す。
import { useSignal } from '@preact/signals';
import { createContext, type ComponentChildren } from 'preact';
import { useContext, useId, useRef } from 'preact/hooks';
import type { JSX } from 'preact';
import { theme, toggleTheme } from '../lib/theme';
import { StatusText, IconButton } from '../ui/components';
import { Flock } from '../ui/flock/Flock';
import { Icon } from '../ui/icons';
import { useCards } from './cards-state';
import { toolColor, toolStyle } from './colors';
import { toolById } from './registry';
import type { ToolDefinition } from './tool';
import { goHome, instances, openTool } from './workspace';

export const ToolContext = createContext<ToolDefinition | null>(null);
export const useTool = () => {
  const tool = useContext(ToolContext);
  if (!tool) throw new Error('ToolFrame はツールの画面の中で使ってください。');
  return tool;
};

export const VERSION = __TOOLBOX_VERSION__;
export const versionLabel = VERSION === 'dev' ? '開発版' : VERSION;

export function ThemeToggle() {
  const dark = theme.value === 'dark';
  return (
    <IconButton
      icon={dark ? 'sun' : 'moon'}
      label={dark ? 'ライトモードにする' : 'ダークモードにする'}
      class="tb-theme-toggle"
      onClick={toggleTheme}
    />
  );
}

/** ツール名のボタンと、ほかのツールへ移るメニュー。 */
function Switcher({ tool }: { tool: ToolDefinition }) {
  const id = useId();
  const cards = useCards();
  const panel = useRef<HTMLDivElement>(null);
  const open = useSignal(false);
  const anchor = `--tb-switcher-${tool.id}`;
  return (
    <>
      <button
        type="button"
        class="tb-button tb-header-brand"
        popovertarget={id}
        title="ほかのツールへ移る"
        style={{ anchorName: anchor } as JSX.CSSProperties}
      >
        <img
          class="tb-header-icon"
          src={tool.icon}
          alt=""
          style={{ viewTransitionName: `tool-${tool.id}` } as JSX.CSSProperties}
        />
        <span class="tb-header-name">{tool.name}</span>
        <Icon name="chevron-down" class="tb-header-caret" />
      </button>
      <div
        ref={panel}
        id={id}
        popover="auto"
        class="tb-popover tb-switcher"
        onBeforeToggle={(event) => {
          open.value = event.newState === 'open';
        }}
        style={{ positionAnchor: anchor, positionArea: 'bottom span-right' } as JSX.CSSProperties}
      >
        <div class="tb-menu-label">ツールを切り替える</div>
        {cards.arranged.value.order.map((toolId) => {
          const other = toolById(toolId)!;
          // 作業状況を購読するのは表示中のメニューだけにする。
          const status = open.value ? instances.value.get(other.id)?.status.value : undefined;
          const current = other.id === tool.id;
          return (
            <button
              key={other.id}
              type="button"
              class="tb-menu-item tb-switcher-item"
              style={toolStyle(other)}
              aria-current={current ? 'page' : undefined}
              onClick={() => {
                panel.current?.hidePopover();
                if (!current) openTool(other.id);
              }}
            >
              <img src={other.icon} alt="" />
              <span class="tb-switcher-text">
                <span class="tb-switcher-name">{other.name}</span>
                {status?.summary && (
                  <span class="tb-switcher-summary">
                    <StatusText text={status.summary} />
                  </span>
                )}
              </span>
              {status?.unsaved && <span class="tb-dot" title="保存していない作業があります" />}
              <Icon name="ku" class="tb-switcher-ku" />
            </button>
          );
        })}
        <hr class="tb-menu-separator" />
        <button
          type="button"
          class="tb-menu-item tb-switcher-item tb-switcher-home"
          onClick={() => {
            panel.current?.hidePopover();
            goHome();
          }}
        >
          <Icon name="home" />
          <span class="tb-switcher-name">ホーム</span>
        </button>
      </div>
    </>
  );
}

export function ToolFrame({
  children,
  actions,
  center,
  welcome,
  class: className,
}: {
  children: ComponentChildren;
  /** ヘッダーの右側に置く、ツール固有の操作。 */
  actions?: ComponentChildren;
  /** 左上の一角と右側の間に置くもの（ファイル名など）。 */
  center?: ComponentChildren;
  /** 最初の案内を表示している間だけ、ホームと同じ背景を描く。 */
  welcome?: boolean;
  class?: string;
}) {
  const tool = useTool();
  return (
    <div class={className ? `tb-tool ${className}` : 'tb-tool'}>
      <h1 class="tb-sr">{tool.name}</h1>
      <header class="tb-header">
        <div class="tb-header-start">
          <IconButton icon="home" label="ホームへ戻る" class="tb-home" onClick={goHome} />
          <Switcher tool={tool} />
          <ThemeToggle />
        </div>
        {center !== undefined && <div class="tb-header-center">{center}</div>}
        {actions !== undefined && <div class="tb-header-end">{actions}</div>}
      </header>
      <div class="tb-tool-body">
        {welcome && (
          <Flock
            active
            colors={[toolColor(tool)]}
            density={0.6}
            avoid=".tb-empty > *, [data-flock-group]"
          />
        )}
        {children}
        <div class="tb-version" data-flock-avoid="corner" aria-hidden="true">
          <span>toolbox </span>
          {versionLabel}
        </div>
      </div>
    </div>
  );
}
