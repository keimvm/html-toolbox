import { execFileSync, spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test } from 'vitest';
import {
  assertDistribution,
  assertProtected,
  isValidVersion,
  packageRelease,
  prepareSite,
} from './toolbox.mjs';

const temps = [];
afterEach(async () => {
  for (const dir of temps.splice(0)) await rm(dir, { recursive: true, force: true });
});

test('版は実在する日付で、同じ日の2回目以降は .2 からの枝番', () => {
  for (const ok of ['2026.10.18', '2024.02.29', '2026.10.18.2', '2026.10.18.12'])
    expect(isValidVersion(ok)).toBe(true);
  for (const ng of [
    '2026.10.1',
    '2026.13.01',
    '2025.02.29',
    '2026.10.18.1',
    '2026.10.18.02',
    'v2026.10.18',
    '',
  ])
    expect(isValidVersion(ng)).toBe(false);
});

test('版を受け取るコマンドは、違う形式なら何も始めずに失敗する', () => {
  const script = fileURLToPath(new URL('toolbox.mjs', import.meta.url));
  for (const command of ['check-version', 'build', 'release', 'deploy']) {
    const { status, stderr } = spawnSync(process.execPath, [script, command, '2026.10.1'], {
      encoding: 'utf8',
      // 検査が抜けても、依存の取得・ビルド・配置を実際には動かさない。
      env: { ...process.env, PATH: '' },
    });
    expect(stderr, command).toMatch(/日付形式/);
    expect(status, command).toBe(1);
  }
});

const sample = (version) =>
  `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'"></head>` +
  `<body><script>const v=${JSON.stringify(version)}</script>` +
  `<script type="application/octet-stream" id="tb-payload-pdfium">AA==</script></body></html>`;

test('配布物は CSP・版・PDF のデータを持つ必要がある', () => {
  expect(() => assertDistribution(sample('2026.10.18'), '2026.10.18')).not.toThrow();
  expect(() => assertDistribution(sample('dev'), '2026.10.18')).toThrow(/版/);
  // ビルドの縮めた JavaScript はテンプレート文字列で書く。
  expect(() =>
    assertDistribution(sample('2026.10.18').replace('"2026.10.18"', '`2026.10.18`'), '2026.10.18'),
  ).not.toThrow();
  // 版の一部だけが一致しても通さない。
  expect(() => assertDistribution(sample('2026.10.180'), '2026.10.18')).toThrow(/版/);
  expect(() =>
    assertDistribution(sample('2026.10.18').replace('Content-Security-Policy', 'x'), '2026.10.18'),
  ).toThrow(/CSP/);
  expect(() =>
    assertDistribution(sample('2026.10.18').replace('tb-payload-pdfium', 'x'), '2026.10.18'),
  ).toThrow(/pdfium/);
});

// zip の作成は OS の zip・unzip コマンドを使い、macOS・Linux だけで行う（リリースは ubuntu で作る）。
test.skipIf(process.platform === 'win32')(
  'zip の中は版の名前のフォルダと index.html だけで、英数字の名前になる',
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'toolbox-'));
    temps.push(dir);
    await mkdir(join(dir, 'dist'));
    await writeFile(join(dir, 'dist', 'index.html'), sample('2026.10.18'));
    await packageRelease('2026.10.18', dir);
    const listing = execFileSync('unzip', ['-Z1', join(dir, 'out', 'toolbox-2026.10.18.zip')], {
      encoding: 'utf8',
    })
      .trim()
      .split('\n');
    expect(listing.sort()).toEqual(['toolbox-2026.10.18/', 'toolbox-2026.10.18/index.html']);
    expect(await readFile(join(dir, 'out', 'toolbox-2026.10.18', 'index.html'), 'utf8')).toBe(
      sample('2026.10.18'),
    );
  },
);

test('版を付けずに作った配布物は梱包しない', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'toolbox-'));
  temps.push(dir);
  await mkdir(join(dir, 'dist'));
  await writeFile(join(dir, 'dist', 'index.html'), sample('dev'));
  await expect(packageRelease('2026.10.18', dir)).rejects.toThrow(/版/);
  await expect(packageRelease('2026.10.1', dir)).rejects.toThrow(/日付形式/);
});

test.skipIf(process.platform === 'win32')(
  'サイトには zip と同じ HTML を置き、違う版の zip は使わない',
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'toolbox-'));
    temps.push(dir);
    await mkdir(join(dir, 'dist'));
    await mkdir(join(dir, 'work'));
    await mkdir(join(dir, 'site', 'public'), { recursive: true });
    await writeFile(join(dir, 'site', 'wrangler.json'), '{}');
    await writeFile(join(dir, 'site', 'public', '_headers'), '/*');
    await writeFile(join(dir, 'dist', 'index.html'), sample('2026.10.18'));
    await packageRelease('2026.10.18', dir);
    const zip = join(dir, 'out', 'toolbox-2026.10.18.zip');
    await copyFile(zip, join(dir, 'work', 'toolbox-2026.10.18.zip'));
    await prepareSite('2026.10.18', join(dir, 'work'), dir);
    expect((await readdir(join(dir, 'work', 'public'))).sort()).toEqual(['_headers', 'index.html']);
    expect(await readFile(join(dir, 'work', 'public', 'index.html'), 'utf8')).toBe(
      sample('2026.10.18'),
    );
    // 名前だけを変えた zip は、中のフォルダ名が合わない。
    await copyFile(zip, join(dir, 'work', 'toolbox-2026.10.19.zip'));
    await expect(prepareSite('2026.10.19', join(dir, 'work'), dir)).rejects.toMatchObject({
      stderr: expect.stringContaining('toolbox-2026.10.19/index.html'),
    });
  },
);

test.skipIf(process.platform === 'win32')(
  'zip とフォルダの名前が合っていても、HTML の版が違えばサイトに使わない',
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'toolbox-'));
    temps.push(dir);
    const name = 'toolbox-2026.10.19';
    await mkdir(join(dir, name));
    await writeFile(join(dir, name, 'index.html'), sample('2026.10.18'));
    // -m で元のフォルダを消し、ダウンロードした zip だけがある状態にする。
    execFileSync('zip', ['-qrmX', `${name}.zip`, name], { cwd: dir });
    await expect(prepareSite('2026.10.19', dir)).rejects.toThrow(
      /版「2026\.10\.19」が埋め込まれていません/,
    );
  },
);

test('サイトの保護は Cloudflare Access への転送で確かめ、ログインなしで開けたら失敗にする', async () => {
  const url = 'https://toolbox.example.com/';
  const redirect = (location) => new Response(null, { status: 302, headers: { location } });
  const check = (...responses) =>
    assertProtected(url, { request: async () => responses.shift()(), tries: 2, wait: 0 });
  const login = () => redirect('https://team.cloudflareaccess.com/cdn-cgi/access/login');
  const offline = () => {
    throw new TypeError('fetch failed');
  };
  await expect(check(login)).resolves.toBeUndefined();
  // 初めての配置では、つながるまで待つ。
  await expect(check(offline, login)).resolves.toBeUndefined();
  await expect(check(offline, offline)).rejects.toThrow(/確認できません/);
  await expect(check(() => new Response('toolbox'))).rejects.toThrow(/ログインなしで開けます/);
  const elsewhere = () => redirect('https://cloudflareaccess.com.example.com/');
  await expect(check(elsewhere, elsewhere)).rejects.toThrow(/確認できません/);
});
