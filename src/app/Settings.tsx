// 右上のボタンと、押すと開く設定。入口のホームの設定と同じ形にそろえる。
import type { Signal } from '@preact/signals';
import { useLayoutEffect, useRef } from 'preact/hooks';
import { siteWeb } from '../lib/site-shell';
import { setTheme, themeChoice } from '../lib/theme';
import { Segmented } from '../ui/components';
import { motionOn, reduced } from '../ui/flock/Flock';
import { Icon } from '../ui/icons';
import { aboutOpen } from './About';
import { moveCard, showCard, useCards } from './cards-state';
import { versionLabel } from './frame';
import { toolById } from './registry';

/** ツールを 1 つも出していないとき、ツール一覧の一文からも設定を開けるようにするための id。 */
export const SETTINGS_ID = 'toolbox-settings';

const themes = [
  {
    value: 'light',
    label: (
      <>
        <Icon name="sun" />
        ライト
      </>
    ),
  },
  {
    value: 'dark',
    label: (
      <>
        <Icon name="moon" />
        ダーク
      </>
    ),
  },
  {
    value: 'auto',
    label: (
      <>
        <Icon name="monitor" />
        自動
      </>
    ),
    title: '端末の設定に合わせる',
  },
] as const;

/** toolbox のアイコンを単色で描く。 */
const BoxMark = () => (
  <svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true">
    <path d="m16 4.5 10 5.4-10 5.4L6 9.900z M5 12.100l10 5.400v10.300L5 22.400z M27 12.100l-10 5.400v10.300l10-5.400z" />
  </svg>
);

/** 行が動くとフォーカスが外れることがあるので戻す。端まで動かして押せなくなったら、もう一方のボタンへ移す。 */
function move(event: MouseEvent, tool: string, index: number, step: -1 | 1) {
  const button = event.currentTarget as HTMLElement;
  const other = step < 0 ? button.nextElementSibling : button.previousElementSibling;
  moveCard(tool, index + step);
  requestAnimationFrame(() => {
    if (button.matches(':disabled')) (other as HTMLElement).focus();
    else button.focus();
  });
}

export function Settings({ active, open }: { active: boolean; open: Signal<boolean> }) {
  const id = SETTINGS_ID;
  const panel = useRef<HTMLElement>(null);
  const dragged = useRef<string | null>(null);
  // ブラウザーの「進む」など、設定の外を押さずにツールへ移る場合も閉じる。
  useLayoutEffect(() => {
    if (!active) panel.current?.hidePopover();
  }, [active]);
  const cards = useCards();
  const { order, hidden } = cards.arranged.value;
  const changed = cards.customized || themeChoice.value !== null || !motionOn.value;
  return (
    <>
      <button
        type="button"
        class="settings-button"
        popovertarget={id}
        aria-label="toolbox の設定"
        title="toolbox の設定"
      >
        {siteWeb ? <Icon name="sliders" /> : <BoxMark />}
      </button>
      <section
        ref={panel}
        id={id}
        popover="auto"
        class="settings"
        aria-label="toolbox の設定"
        onBeforeToggle={(event) => {
          open.value = event.newState === 'open';
          if (!open.value) dragged.current = null;
        }}
      >
        <div>
          <div class="settings-row">
            <h2>設定</h2>
            <button
              type="button"
              class="settings-reset"
              disabled={!changed}
              onClick={() => {
                cards.reset();
                setTheme(null);
                motionOn.set(true);
                // このボタンも使えなくなるので、すぐ下の配色へフォーカスを移す
                requestAnimationFrame(() =>
                  panel.current?.querySelector<HTMLElement>(':checked')?.focus(),
                );
              }}
            >
              <Icon name="rotate-ccw" />
              リセット
            </button>
          </div>
          <Segmented<'light' | 'dark' | 'auto'>
            label="配色"
            name={`${id}-theme`}
            value={themeChoice.value ?? 'auto'}
            options={themes}
            onChange={(value) => setTheme(value === 'auto' ? null : value)}
          />
        </div>
        <div>
          <label class="settings-row">
            背景の動き
            <input
              type="checkbox"
              role="switch"
              class="tb-switch"
              checked={motionOn.value && !reduced.value}
              disabled={reduced.value}
              onChange={(event) => motionOn.set(event.currentTarget.checked)}
            />
          </label>
          {reduced.value && <p class="settings-note">端末の設定に合わせて動きを止めています。</p>}
        </div>
        <div>
          ツール
          <ul class="settings-tools">
            {order.map((tool, index) => {
              const { name, icon } = toolById(tool)!;
              const shown = !hidden.has(tool);
              return (
                <li
                  key={tool}
                  data-off={shown ? undefined : ''}
                  draggable
                  onDragStart={(event) => {
                    if (!event.dataTransfer) return;
                    dragged.current = tool;
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', tool);
                  }}
                  onDragOver={(event) => {
                    if (!dragged.current) return;
                    event.preventDefault();
                    moveCard(dragged.current, index);
                  }}
                  onDrop={(event) => {
                    if (dragged.current) event.preventDefault();
                    dragged.current = null;
                  }}
                  onDragEnd={() => {
                    dragged.current = null;
                  }}
                >
                  <img src={icon} alt="" draggable={false} />
                  <span>{name}</span>
                  <button
                    type="button"
                    disabled={index === 0}
                    aria-label={`${name}を前へ移動`}
                    onClick={(event) => move(event, tool, index, -1)}
                  >
                    <Icon name="chevron-up" />
                  </button>
                  <button
                    type="button"
                    disabled={index === order.length - 1}
                    aria-label={`${name}を後へ移動`}
                    onClick={(event) => move(event, tool, index, 1)}
                  >
                    <Icon name="chevron-down" />
                  </button>
                  <input
                    type="checkbox"
                    role="switch"
                    class="tb-switch"
                    checked={shown}
                    aria-label={`${name}を表示`}
                    onChange={(event) => showCard(tool, event.currentTarget.checked)}
                  />
                </li>
              );
            })}
          </ul>
        </div>
        <div class="settings-foot">
          <button
            type="button"
            onClick={() => {
              panel.current?.hidePopover();
              aboutOpen.value = true;
            }}
          >
            <Icon name="info" />
            このアプリについて
            <small>{versionLabel}</small>
          </button>
        </div>
      </section>
    </>
  );
}
