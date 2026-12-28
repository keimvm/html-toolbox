// Vicsek モデル：どの個体も同じ速さで進み、半径 r の中にいる仲間の平均の向きへ、ゆらぎ eta を足して向き直る。
// 端は反対側につながる。長さの単位は CSS の px、時間の単位は 1 歩。
// 近づきすぎた仲間からは離れ、文字やボタンの周りを空けて進む。
export function createFlock({ n, w, h, r, v, eta, gap = 0, seed = 1 }) {
  const x = new Float32Array(n),
    y = new Float32Array(n),
    a = new Float32Array(n); // いまの位置と向き
  const px = new Float32Array(n),
    py = new Float32Array(n),
    pa = new Float32Array(n); // 1 歩前（描画の補間用）
  const cos = new Float32Array(n),
    sin = new Float32Array(n);
  const next = new Int32Array(n);
  let head = new Int32Array(0);
  const out = { x: 0, y: 0 };
  const rand = () => {
    // 同じ seed なら同じ動きになる
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 0; i < n; i++) {
    x[i] = px[i] = rand() * w;
    y[i] = py[i] = rand() * h;
    a[i] = pa[i] = rand() * 2 * Math.PI;
  }

  const flock = {
    n,
    w,
    h,
    r,
    v,
    eta,
    x,
    y,
    a,
    px,
    py,
    pa,
    rand,
    gap, // これより近い仲間からは離れる
    force: null,

    step() {
      const { w, h, r, v, eta, gap, force } = flock;
      // 一辺が r 以上のます目に分け、隣の 9 ますだけを見る。計算は個体の数にほぼ比例する
      const cols = Math.max(1, Math.floor(w / r)),
        rows = Math.max(1, Math.floor(h / r));
      if (head.length !== cols * rows) head = new Int32Array(cols * rows);
      head.fill(-1);
      const cx = (i) => Math.min(cols - 1, Math.floor((x[i] / w) * cols));
      const cy = (i) => Math.min(rows - 1, Math.floor((y[i] / h) * rows));
      for (let i = 0; i < n; i++) {
        px[i] = x[i];
        py[i] = y[i];
        pa[i] = a[i];
        cos[i] = Math.cos(a[i]);
        sin[i] = Math.sin(a[i]);
        const c = cy(i) * cols + cx(i);
        next[i] = head[c];
        head[c] = i;
      }
      const spanX = Math.min(3, cols),
        spanY = Math.min(3, rows); // ますが 3 つ未満のとき、同じますを 2 度数えない
      for (let i = 0; i < n; i++) {
        let s = 0,
          c = 0;
        const ci = cx(i),
          ri = cy(i);
        for (let dy = 0; dy < spanY; dy++) {
          const row = ((ri + dy - 1 + rows) % rows) * cols;
          for (let dx = 0; dx < spanX; dx++) {
            for (let j = head[row + ((ci + dx - 1 + cols) % cols)]; j >= 0; j = next[j]) {
              let ex = px[j] - px[i],
                ey = py[j] - py[i];
              if (ex > w / 2) ex -= w;
              else if (ex < -w / 2) ex += w;
              if (ey > h / 2) ey -= h;
              else if (ey < -h / 2) ey += h;
              const d = Math.sqrt(ex * ex + ey * ey);
              if (d > r) continue;
              s += sin[j];
              c += cos[j];
              if (d >= gap || d === 0) continue;
              const away = 6 * (1 / d - 1 / gap); // 近いほど強く、gap で 0 になる
              s -= away * ey;
              c -= away * ex;
            }
          }
        }
        if (force) {
          out.x = out.y = 0;
          force(px[i], py[i], out);
          c += out.x;
          s += out.y;
        }
        a[i] = Math.atan2(s, c) + (rand() - 0.5) * eta; // eta は 0（ゆらぎなし）〜 2π（ばらばら）
        x[i] = (px[i] + v * Math.cos(a[i]) + w) % w;
        y[i] = (py[i] + v * Math.sin(a[i]) + h) % h;
      }
    },

    // 1 歩前といまの間（f は 0〜1）の位置と向きを、each(x, y, angle, i) に渡す。端をまたぐときも跳ばない
    at(f, each) {
      const { w, h } = flock;
      for (let i = 0; i < n; i++) {
        let dx = x[i] - px[i],
          dy = y[i] - py[i],
          da = a[i] - pa[i];
        if (dx > w / 2) dx -= w;
        else if (dx < -w / 2) dx += w;
        if (dy > h / 2) dy -= h;
        else if (dy < -h / 2) dy += h;
        da -= 2 * Math.PI * Math.round(da / (2 * Math.PI));
        each(px[i] + dx * f, py[i] + dy * f, pa[i] + da * f, i);
      }
    },

    // 画面の大きさが変わったとき。位置の割合を保つ
    resize(nw, nh) {
      for (let i = 0; i < n; i++) {
        x[i] *= nw / flock.w;
        px[i] *= nw / flock.w;
        y[i] *= nh / flock.h;
        py[i] *= nh / flock.h;
      }
      flock.w = nw;
      flock.h = nh;
    },
  };
  return flock;
}
