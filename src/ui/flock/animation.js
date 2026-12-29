// 背景の群れ。入口のホーム（public/flock.js）と同じ動き・大きさ・数・休み方で描く。
// canvas の大きさの中だけを泳ぐ。画面全体に固定しても、画面の一部に置いてもよい。大きさが 0 の間は止まる。
// 避けるものは、root の中の data-flock-avoid で示す。
//   "logo"   大きな文字。広めに空ける
//   "block"  カードの並びや枠
//   "corner" 隅のボタン
import { createFlock } from './vicsek.js';

const STEPS = 12;
const WAIT = 1000 / 30 - 7.5;
const REST = 20;
const EDGE = 24;
const INSET = 32;
const PACE = 5.4;
const LIMIT = 360;
const [MIDDLE, FAR] = [0.78, 0.64];
const STATE = ['x', 'y', 'a', 'px', 'py', 'pa'];

const wrap = (d, span) => d - span * Math.round(d / span);
const offX = (b, x) => Math.max(b.l - x, 0) - Math.max(x - b.r, 0);
const offY = (b, y) => Math.max(b.t - y, 0) - Math.max(y - b.b, 0);
const far = (b, x, y) => Math.hypot(offX(b, x), offY(b, y));

export function mountFlock(canvas, root, options) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  let box = canvas.getBoundingClientRect();
  const shown = () => {
    box = canvas.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  };
  const size = () => [box.width + EDGE * 2, box.height + EDGE * 2];
  const count = ([w, h]) =>
    Math.round(Math.min(LIMIT, Math.max(48, (w * h) / 8600)) * options.density);

  let zones = [];
  let bounds, core;
  const siteZones = document.querySelectorAll('[data-site-avoid]');
  function measure() {
    const { left, top, width, height } = box;
    bounds = {
      l: EDGE + INSET,
      r: EDGE + width - INSET,
      t: EDGE + INSET,
      b: EDGE + height - INSET,
    };
    const [x, y] = [EDGE - left, EDGE - top];
    const rectangles = (elements) =>
      Array.from(elements, (element) => {
        const b = element.getBoundingClientRect();
        return {
          l: b.left + x,
          r: b.right + x,
          t: b.top + y,
          b: b.bottom + y,
          kind: element.dataset.flockAvoid,
        };
      }).filter((b) => b.r > b.l && b.b > b.t);
    const find = (selector) => rectangles(root.querySelectorAll(selector));
    const around = (list) => {
      const edge = (side, pick) => pick(...list.map((b) => b[side]));
      return list.length
        ? {
            l: edge('l', Math.min),
            r: edge('r', Math.max),
            t: edge('t', Math.min),
            b: edge('b', Math.max),
          }
        : null;
    };
    zones = find('[data-flock-avoid]');
    // サイト側が示す領域のうち、表示中でこの canvas に重なるものだけを避ける。
    for (const zone of rectangles(siteZones)) {
      if (zone.r > EDGE && zone.l < EDGE + width && zone.b > EDGE && zone.t < EDGE + height) {
        zones.push({ ...zone, kind: 'corner' });
      }
    }
    const block = options.avoid && around(find(options.avoid));
    if (block) zones.push({ ...block, kind: 'block' });
    const all = around(zones.filter((b) => b.kind !== 'corner')) ?? {
      l: EDGE + width / 2,
      r: EDGE + width / 2 + 1,
      t: EDGE + height / 2,
      b: EDGE + height / 2 + 1,
    };
    core = { x: (all.l + all.r) / 2, y: (all.t + all.b) / 2, w: all.r - all.l, h: all.b - all.t };
  }

  const FORCE = { logo: [44, 14], block: [32, 14], corner: [30, 8] };
  function force(x, y, out) {
    const push = (ex, ey, k) => {
      const d = Math.hypot(ex, ey) || 1;
      out.x += (k * ex) / d;
      out.y += (k * ey) / d;
    };
    for (const b of zones) {
      const [room, k] = FORCE[b.kind] ?? FORCE.block;
      const d = far(b, x, y);
      if (d === 0) {
        // 隅のボタンと画面端の間に溜まらないよう、中心の方へ戻す。
        const side = b.kind === 'corner' ? -1 : 1;
        push((x - core.x) / core.w, (y - core.y) / core.h, k * side);
      } else if (d < room) push(-offX(b, x), -offY(b, y), k * (1 - d / room));
    }
    out.x += offX(bounds, x) * 0.72;
    out.y += offY(bounds, y) * 0.72;
  }

  let n, flock;
  function gather() {
    const [w, h] = size();
    const old = flock;
    n = Math.min(LIMIT, count([w, h]));
    flock = createFlock({
      n,
      w,
      h,
      r: 52,
      v: PACE,
      eta: 1,
      gap: 28,
      seed: (Math.random() * 1e9) | 0,
    });
    flock.force = force;
    if (old) for (const key of STATE) flock[key].set(old[key].subarray(0, n));
  }
  const warm = (steps) => {
    for (let i = 0; i < steps; i++) flock.step();
  };

  const [X, Y, A, B] = [0, 0, 0, 0].map(() => new Float32Array(LIMIT));
  const opacity = new Float32Array(LIMIT);
  let beat = 0;
  function ku(i, scale) {
    const c = Math.cos(A[i]) * scale;
    const s = Math.sin(A[i]) * scale;
    const b = Math.sin(beat + i * 2.4);
    ctx.beginPath();
    for (const [p, q] of [
      [8, 0],
      [b, 10],
      [b - 8, 10],
      [0, 0],
      [b - 8, -10],
      [b, -10],
    ])
      ctx.lineTo(X[i] + p * c - q * s, Y[i] + p * s + q * c);
    ctx.fill();
  }
  function clear(i) {
    const [x, y] = [X[i], Y[i]];
    let shown = 1;
    for (const b of zones)
      shown = Math.min(shown, b.kind === 'logo' ? far(b, x, y) / 20 - 0.6 : far(b, x, y) / 8 - 0.9);
    for (let j = 0; j < i && shown > 0; j++) {
      const d = (X[j] - x) ** 2 + (Y[j] - y) ** 2;
      if (d < 400) shown = Math.min(shown, (Math.sqrt(d) - 14) / 5);
    }
    return shown;
  }

  let colored = [];
  function pickColors() {
    const visible = (i, min) =>
      i >= 0 && i < n && opacity[i] >= min && far(bounds, X[i], Y[i]) < INSET - 9;
    // 色は灰に紛れ込む程度にする。狭い画面では、見えている数に合わせて減らす
    let shown = 0;
    for (let i = 0; i < n; i++) if (visible(i, 0.5)) shown++;
    const limit = Math.max(1, Math.round(shown / 13));
    for (let g = 0; g < colored.length; g++) {
      if (g >= limit) {
        colored[g] = -1;
        continue;
      }
      if (visible(colored[g], 0.5)) continue;
      let pick = -1;
      for (let i = 0; i < n; i++) {
        if (!visible(i, 1) || colored.includes(i)) continue;
        pick = i;
        if (
          colored.every(
            (j) => !visible(j, 0.5) || Math.hypot(X[j] - X[i], Y[j] - Y[i]) > 2 * flock.r,
          )
        )
          break;
      }
      colored[g] = pick;
    }
  }

  // light-dark() や var() は canvas に渡せないので、画面の要素に当てて解いた値を読む
  let colors;
  function readColors() {
    const resolve = (value) => {
      canvas.style.color = value;
      return getComputedStyle(canvas).color;
    };
    colors = [resolve('var(--tb-far)'), resolve('var(--tb-mid)'), options.colors.map(resolve)];
    canvas.style.color = '';
    colored = options.colors.map((_, i) => colored[i] ?? -1);
  }

  function draw(f, follow) {
    if (!colors) return;
    measure();
    const { w, h } = flock;
    const scale = Math.min(devicePixelRatio || 1, 2);
    const [cw, ch] = [w - EDGE * 2, h - EDGE * 2].map((q) => Math.round(q * scale));
    if (canvas.width !== cw || canvas.height !== ch) [canvas.width, canvas.height] = [cw, ch];
    ctx.setTransform(scale, 0, 0, scale, -EDGE * scale, -EDGE * scale);
    ctx.clearRect(0, 0, w, h);
    flock.at(f, (x, y, a, i) => {
      X[i] = (X[i] + wrap(x - X[i], w) * follow + w) % w;
      Y[i] = (Y[i] + wrap(y - Y[i], h) * follow + h) % h;
      B[i] += wrap(a - B[i], 2 * Math.PI) * follow;
      A[i] += wrap(B[i] - A[i], 2 * Math.PI) * follow;
    });
    const [pale, gray, sites] = colors;
    for (let i = 0; i < n; i++) opacity[i] = clear(i);
    pickColors();
    for (let i = n - 1; i >= 0; i--) {
      if (opacity[i] <= 0) continue;
      ctx.globalAlpha = opacity[i];
      const back = i > n / 2;
      ctx.fillStyle = sites[colored.indexOf(i)] ?? (back ? pale : gray);
      ku(i, back ? FAR : MIDDLE);
    }
  }

  let timer = 0;
  let frame = 0;
  let last = 0;
  let rest = 0;
  let first = true;
  let touched = performance.now();
  let pace = 1;
  let asleep = false;
  function tick(now) {
    if (now - last < WAIT) return void (frame = requestAnimationFrame(tick));
    if (!options.active || !shown()) return;
    const dt = Math.min(now - last, 100);
    last = now;
    const idle = now - touched > REST * 1000;
    pace += ((idle ? 0 : 1) - pace) * (1 - Math.exp(-dt / (idle ? 700 : 200)));
    const elapsed = dt * pace;
    for (rest += (elapsed * STEPS) / 1000; rest >= 1; rest--) flock.step();
    beat += elapsed * PACE * 0.0012;
    draw(rest, 1 - Math.exp(-dt / 180));
    asleep = idle && pace < 0.01;
    if (!asleep) timer = setTimeout(() => (frame = requestAnimationFrame(tick)), WAIT);
  }
  function update() {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    asleep = false;
    if (document.hidden || !options.active || !shown()) return;
    readColors();
    if (first) {
      measure();
      gather();
      warm(260);
    } else {
      // ほかのツールを使っている間のサイズ変更も、再表示の時点で反映する。
      const [w, h] = size();
      if (flock.w !== w || flock.h !== h) {
        flock.resize(w, h);
        if (Math.abs(count([w, h]) - n) > n / 4) recount();
      }
    }
    draw(rest, first ? 1 : 0);
    if (first && options.moving) canvas.animate({ opacity: [0, 1] }, 700);
    first = false;
    if (options.moving) frame = requestAnimationFrame(tick);
  }
  const settle = (steps) => {
    if (first || off.signal.aborted || document.hidden || !options.active || !shown()) return;
    measure();
    warm(steps);
    draw(rest, 1);
  };
  const recount = () => {
    const from = n;
    gather();
    for (let i = from; i < n; i++)
      [X[i], Y[i], A[i], B[i]] = [flock.x[i], flock.y[i], flock.a[i], flock.a[i]];
  };

  const off = new AbortController();
  const listen = (target, type, run, rest) =>
    target.addEventListener(type, run, { signal: off.signal, passive: true, ...rest });
  const wake = () => {
    touched = performance.now();
    if (asleep) update();
  };
  for (const type of ['pointermove', 'pointerdown', 'keydown', 'dragover'])
    listen(window, type, wake);
  listen(
    document,
    'scroll',
    () => {
      wake();
      if (options.active && !options.moving && !first && shown()) draw(rest, 0);
    },
    { capture: true },
  );
  listen(document, 'visibilitychange', () => {
    touched = performance.now();
    update();
  });
  listen(matchMedia('(prefers-color-scheme: dark)'), 'change', update);
  let settling = 0;
  const sized = new ResizeObserver(() => {
    touched = performance.now();
    if (!options.active || !shown()) return;
    update();
    clearTimeout(settling);
    if (!options.moving) settling = setTimeout(settle, 200, 120);
  });
  sized.observe(canvas);
  const themed = new MutationObserver(update);
  themed.observe(document.documentElement, { attributeFilter: ['data-tb-theme'] });
  document.fonts.ready.then(() => !options.moving && settle(30));

  return {
    set(next) {
      Object.assign(options, next);
      touched = performance.now();
      update();
      if (!options.moving) settle(30);
    },
    stop() {
      clearTimeout(timer);
      clearTimeout(settling);
      cancelAnimationFrame(frame);
      off.abort();
      themed.disconnect();
      sized.disconnect();
    },
  };
}
