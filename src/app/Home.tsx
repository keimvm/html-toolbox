// ホーム。ツールのタイル（並べ替え・表示の切り替えができる）、版番号、背景の流れ。
// ファイル・フォルダを置くか貼り付けると、受け取れるツールを示して開く。
import { useComputed, useSignal, useSignalEffect } from '@preact/signals';
import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { canUseFolders, hasFiles } from '../lib/files';
import { isEditable, modKey, prefersReducedMotion } from '../lib/platform';
import { Button, IconButton, toast } from '../ui/components';
import { Icon } from '../ui/icons';
import { useDropZone } from '../ui/drop';
import { usePageInput } from '../ui/input';
import { aboutOpen } from './About';
import { createCards } from './cards';
import { allTools } from './registry';
import { deliver, mayAccept } from './deliver';
import { createFlow, flowEnabled } from './flow';
import { ThemeToggle, VERSION, versionLabel } from './frame';
import toolboxIcon from './toolbox-icon.png';
import type { DragHint, Incoming } from './tool';
import { instances, openTool, routeRendered } from './workspace';

let shared: ReturnType<typeof createCards> | undefined;
/** ホームのタイルの並び。ツールを登録した後（最初の表示のとき）に作る。 */
const useCards = () => (shared ??= createCards(allTools().map((tool) => tool.id)));

function dragHint(event: DragEvent): DragHint {
  const items = Array.from(event.dataTransfer?.items ?? []).filter((item) => item.kind === 'file');
  return { types: items.map((item) => item.type), count: items.length };
}

// 案内の波は静止画。タイマーなどの作業状況が変わっても、曲線は作り直さない。
const waves = (
  <svg class="home-waves" viewBox="0 0 800 180" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="home-wave">
        <stop stop-color="#788bff" stop-opacity="0" />
        <stop offset=".34" stop-color="#859bff" />
        <stop offset=".62" stop-color="#8bf4ff" />
        <stop offset=".85" stop-color="#bba1ff" />
        <stop offset="1" stop-color="#788fff" />
      </linearGradient>
    </defs>
    <g fill="none" stroke="url(#home-wave)">
      {Array.from({ length: 76 }, (_, i) => (
        <path
          key={i}
          opacity={0.14 + 0.65 * Math.cos(i / 25) ** 4}
          d={`M0 ${140 + i} C${280 + i} ${-140 + i * 7} ${355 + i * 3} ${410 - i * 5} 860 ${-158 + i * 3}`}
        />
      ))}
      {Array.from({ length: 46 }, (_, i) => (
        <path
          key={i}
          opacity={0.11 + 0.5 * Math.cos(i / 15) ** 4}
          d={`M0 ${147 + i * 4} C${281 + i * 3} ${452 - i * 6} ${449 + i * 4} ${-324 + i * 8} 860 ${245 - i * 2}`}
        />
      ))}
    </g>
  </svg>
);

export function Home({ active }: { active: boolean }) {
  const cards = useCards();
  const tools = allTools();
  const editing = useSignal(false);
  const hint = useSignal<DragHint | null>(null);
  const over = useSignal<string | null>(null);
  const dragged = useRef<string | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const motion = useSignal(!prefersReducedMotion.matches);
  const activeSignal = useSignal(active);
  activeSignal.value = active;

  useEffect(() => {
    const listener = () => {
      motion.value = !prefersReducedMotion.matches;
    };
    prefersReducedMotion.addEventListener('change', listener);
    return () => prefersReducedMotion.removeEventListener('change', listener);
  }, []);

  // 背景の流れ。ホームが見えていて、止めておらず、動きを減らす設定でないときだけ動かす。
  const flow = useRef<ReturnType<typeof createFlow>>(null);
  useEffect(() => {
    flow.current = canvas.current ? createFlow(canvas.current) : null;
    return () => flow.current?.dispose();
  }, []);
  useSignalEffect(() => {
    flow.current?.set(flowEnabled.value && motion.value && activeSignal.value);
  });

  useEffect(() => {
    if (active) routeRendered();
  }, [active]);

  const zone = useDropZone<HTMLDivElement>({
    enabled: () => active && !editing.value,
    label: () => null,
    onDrop: (dropped, event) => {
      hint.value = null;
      over.value = null;
      const target = (event.target as Element | null)?.closest<HTMLElement>('[data-tool]')?.dataset
        .tool;
      let input: Incoming | null = null;
      if (dropped.folder) input = { kind: 'folder', folder: dropped.folder };
      else if (dropped.files.length) input = { kind: 'files', files: dropped.files };
      if (input) deliver(input, { only: target });
      // フォルダのハンドルを得られない（ブラウザーが対応していない、2つ以上置いた）とき。
      else if (dropped.hasFolder)
        toast(
          canUseFolders()
            ? 'フォルダは1つずつ置いてください。'
            : 'このブラウザーではフォルダを開けません。Chrome・Edge で開いてください。',
          { tone: 'error' },
        );
      else toast('PDF・画像・テキストのファイルか、フォルダを置いてください。', { tone: 'error' });
    },
  });

  // ドラッグ中の種類を覚え、受け取れるツールのタイルを光らせる。
  useEffect(() => {
    const clear = () => {
      hint.value = null;
      over.value = null;
    };
    const leave = (event: DragEvent) => {
      if (!event.relatedTarget) clear();
    };
    addEventListener('dragleave', leave);
    addEventListener('drop', clear);
    addEventListener('dragend', clear);
    return () => {
      removeEventListener('dragleave', leave);
      removeEventListener('drop', clear);
      removeEventListener('dragend', clear);
    };
  }, []);

  // 貼り付けた文章・画像を、受け取れるツールへ渡す。
  usePageInput(active, 'paste', (event) => {
    if (editing.value || isEditable(event.target)) return;
    const files = Array.from(event.clipboardData?.files ?? []);
    const text = event.clipboardData?.getData('text/plain') ?? '';
    if (files.length) deliver({ kind: 'files', files });
    else if (text.trim()) deliver({ kind: 'text', text });
    else return;
    event.preventDefault();
  });

  const arranged = cards.arranged.value;
  const visible = arranged.order.filter((id) => editing.value || !arranged.hidden.has(id));

  function move(id: string, step: -1 | 1) {
    const order = [...arranged.order];
    const from = order.indexOf(id);
    const to = from + step;
    if (to < 0 || to >= order.length) return;
    [order[from], order[to]] = [order[to]!, order[from]!];
    cards.save(order, arranged.hidden);
  }

  const working = useComputed(() =>
    tools
      .filter((tool) => instances.value.get(tool.id)?.status.value.unsaved)
      .map((tool) => tool.name),
  );

  return (
    <div class="home" ref={zone} data-dragging={hint.value ? '' : undefined}>
      <canvas ref={canvas} class="home-flow" aria-hidden="true" />
      <main class="home-main">
        <header class="home-header">
          <h1 class="home-title">
            <img src={toolboxIcon} alt="" />
            toolbox
          </h1>
          <p class="home-version">
            {VERSION !== 'dev' && 'v'}
            {versionLabel}
          </p>
          <div class="home-meta">
            {motion.value && (
              <IconButton
                icon={flowEnabled.value ? 'waves' : 'waves-off'}
                label={flowEnabled.value ? '背景の流れを止める' : '背景の流れを動かす'}
                aria-pressed={String(flowEnabled.value) as 'true' | 'false'}
                class="home-flow-toggle"
                onClick={() => flowEnabled.set(!flowEnabled.value)}
              />
            )}
            <ThemeToggle />
            <IconButton
              icon="info"
              label="このアプリについて"
              onClick={() => (aboutOpen.value = true)}
            />
          </div>
        </header>

        <div class="home-hint">
          {waves}
          <Icon name={editing.value ? 'grip' : 'download'} />
          {editing.value ? (
            <p>
              <strong>ツールを並べ替える</strong>
              ドラッグか「前へ」「後へ」で移動し、「表示」を外すと一覧から隠せます。
            </p>
          ) : (
            <p>
              <strong>ファイルやフォルダをドロップ</strong>
              または <kbd>{modKey}</kbd> + <kbd>V</kbd> でテキストや画像を貼り付け
            </p>
          )}
        </div>

        <div class="home-toolbar">
          <h2>ツール一覧</h2>
          {editing.value && (
            <Button variant="quiet" disabled={!cards.customized} onClick={() => cards.reset()}>
              元の並びに戻す
            </Button>
          )}
          <Button
            variant={editing.value ? 'primary' : 'secondary'}
            icon={editing.value ? 'check' : 'sliders'}
            onClick={() => (editing.value = !editing.value)}
          >
            {editing.value ? '完了' : '並べ替え・表示'}
          </Button>
        </div>

        {working.value.length > 0 && !editing.value && (
          <p class="home-working">
            <span class="tb-dot" />
            {working.value.join('・')}に、保存していない作業があります。
          </p>
        )}

        <ul class="home-cards" data-editing={editing.value ? '' : undefined}>
          {visible.map((id, index) => {
            const tool = tools.find((item) => item.id === id)!;
            const status = instances.value.get(id)?.status.value;
            const hidden = arranged.hidden.has(id);
            const accepts = hint.value ? mayAccept(tool, hint.value) : null;
            const itemProps: JSX.HTMLAttributes<HTMLLIElement> = editing.value
              ? {
                  draggable: true,
                  onDragStart: (event) => {
                    dragged.current = id;
                    event.dataTransfer!.effectAllowed = 'move';
                    event.dataTransfer!.setData('text/plain', id);
                  },
                  onDragOver: (event) => {
                    if (!dragged.current || dragged.current === id) return;
                    event.preventDefault();
                    const order = [...arranged.order];
                    const from = order.indexOf(dragged.current);
                    const to = order.indexOf(id);
                    order.splice(to, 0, ...order.splice(from, 1));
                    cards.save(order, arranged.hidden);
                  },
                  onDrop: (event) => {
                    if (dragged.current) event.preventDefault();
                  },
                  onDragEnd: () => {
                    dragged.current = null;
                  },
                }
              : {};
            return (
              <li
                key={id}
                data-tool={id}
                data-hidden={hidden ? '' : undefined}
                data-accept={accepts === null ? undefined : accepts ? 'yes' : 'no'}
                data-over={over.value === id ? '' : undefined}
                onDragEnter={() => {
                  if (hint.value) over.value = id;
                }}
                {...itemProps}
              >
                <a
                  class="home-card"
                  href={`#/${id}`}
                  inert={editing.value}
                  onClick={(event) => {
                    event.preventDefault();
                    openTool(id);
                  }}
                >
                  <img
                    class="home-card-icon"
                    src={tool.icon}
                    alt=""
                    style={
                      {
                        viewTransitionName: active ? `tool-${id}` : undefined,
                      } as JSX.CSSProperties
                    }
                  />
                  <span class="home-card-name">{tool.name}</span>
                  <Icon name={editing.value ? 'grip' : 'arrow-mark'} class="home-card-arrow" />
                  <span class="home-card-description">{tool.description}</span>
                  {(status?.summary || status?.unsaved) && (
                    <span class="home-card-status">
                      {status.unsaved && (
                        <span class="tb-badge" data-tone="accent">
                          <span class="tb-dot" />
                          作業中
                        </span>
                      )}
                      {status.summary && <span class="home-summary">{status.summary}</span>}
                    </span>
                  )}
                  {accepts && <span class="home-card-drop">ここに置いて開く</span>}
                </a>
                {editing.value && (
                  <div class="home-card-controls">
                    <label class="home-card-show">
                      <input
                        type="checkbox"
                        checked={!hidden}
                        aria-label={`${tool.name}を表示`}
                        onChange={(event) => {
                          const next = new Set(arranged.hidden);
                          if ((event.target as HTMLInputElement).checked) next.delete(id);
                          else next.add(id);
                          cards.save(arranged.order, next);
                        }}
                      />
                      表示
                    </label>
                    <Button
                      size="small"
                      disabled={index === 0}
                      aria-label={`${tool.name}を前へ移動`}
                      onClick={() => move(id, -1)}
                    >
                      前へ
                    </Button>
                    <Button
                      size="small"
                      disabled={index === visible.length - 1}
                      aria-label={`${tool.name}を後へ移動`}
                      onClick={() => move(id, 1)}
                    >
                      後へ
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {!editing.value && visible.length === 0 && (
          <p class="home-empty">
            表示するツールがありません。「並べ替え・表示」から選んでください。
          </p>
        )}
        <p class="home-privacy">
          <Icon name="shield" />
          すべての処理はこの PC 内で完結します
        </p>
      </main>
      {/* ドラッグ中の種類を読む。受け付けるかの判断と印は ui/drop.ts が行う。 */}
      <DragWatcher active={active && !editing.value} onHint={(value) => (hint.value = value)} />
    </div>
  );
}

function DragWatcher({
  active,
  onHint,
}: {
  active: boolean;
  onHint: (hint: DragHint | null) => void;
}) {
  const last = useRef('');
  useEffect(() => {
    if (!active) return;
    const over = (event: DragEvent) => {
      if (!hasFiles(event.dataTransfer)) return;
      const hint = dragHint(event);
      const key = `${hint.count}:${hint.types.join(',')}`;
      if (key === last.current) return;
      last.current = key;
      onHint(hint);
    };
    const reset = () => {
      last.current = '';
    };
    const leave = (event: DragEvent) => {
      if (!event.relatedTarget) reset();
    };
    addEventListener('dragover', over);
    addEventListener('drop', reset);
    addEventListener('dragend', reset);
    addEventListener('dragleave', leave);
    return () => {
      removeEventListener('dragover', over);
      removeEventListener('drop', reset);
      removeEventListener('dragend', reset);
      removeEventListener('dragleave', leave);
    };
  }, [active]);
  return null;
}
