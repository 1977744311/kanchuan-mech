#!/usr/bin/env node
// 看穿机构的命令行小工具：校验、出预览图、查穿模、上传、导出 GLB。只用 Node 自带模块（Node 18+），不用装依赖。
// 画图和检查都在机构库服务端做（和眼镜上是同一份渲染器），这里只负责发请求、存文件。
//
//   node kcm.mjs check   my.json                 校验 + 试画：字段、文字长度、表达式、每帧线段数、演示能不能走完
//   node kcm.mjs preview my.json [输出目录]       出预览图到 .preview/<id>/（SVG，本机有 Chrome / Edge / rsvg-convert 时再转成 PNG）
//   node kcm.mjs preview my.json --lesson transmission   或 --experiment belt_off，可用 --at 指定原时间轴上的秒数
//   node kcm.mjs preview my.json --yaw 0 --pitch 0 --zoom 3 --center 4,3,0 --at 1.2,2.5   细看：指定视角、放大、取哪几个时刻
//   node kcm.mjs collide my.json                 演示中哪些零件的顶点跑进了别的零件的实体里
//   node kcm.mjs push    my.json                 上传到机构库，拿到 4–6 位编号；编辑口令存在当前目录的 .kanchuan-keys.json
//   node kcm.mjs glb     my.json [输出.glb]       导出带炸开和演示动画的 GLB
//   node kcm.mjs bake    my.json                 把自动算出的相机、炸开方向、标注点写回文件（会原地改写）
//   node kcm.mjs import  model.glb [输出.json]    3D 模型（.glb .gltf .obj .stl）→ 机构草稿；--unit mm|cm|m、--up y|z
//
// 机构库地址：--server <地址>，或者环境变量 KANCHUAN_SERVER；都没有时用下面的默认地址。
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, unlinkSync, mkdtempSync, rmSync } from 'node:fs';
import { resolve, join, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const DEFAULT_SERVER = "https://tonedom.com/aiui/kanchuan";  // 导出开源仓库时写进线上机构库的地址
const LINE_BUDGET = 3600;

// —— 参数 ——
const argv = process.argv.slice(2), flags = {}, args = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--svg') flags.svg = true;
  else if (a.startsWith('--')) flags[a.slice(2)] = argv[++i];
  else args.push(a);
}
const [cmd, file, out] = args;
const USAGE = '用法: node kcm.mjs <check|preview|collide|push|glb|bake> <机构.json> [--server 机构库地址]\n      node kcm.mjs import <模型.glb|.gltf|.obj|.stl> [输出.json]';
if (!cmd || !file) { console.error(USAGE); process.exit(1); }
const server = String(flags.server || process.env.KANCHUAN_SERVER || DEFAULT_SERVER).replace(/\/+$/, '');
if (!server) { console.error('✗ 不知道机构库地址：加 --server https://…，或者设环境变量 KANCHUAN_SERVER'); process.exit(1); }
if (cmd === 'import') {
  // 3D 模型 → 机构草稿：每个对象一个零件，自动取景、炸开；名字、说明、演示要自己补
  if (!existsSync(file)) { console.error('✗ 没有这个文件：' + file); process.exit(1); }
  const p = new URLSearchParams({ filename: basename(file) });
  if (flags.unit) p.set('unit', flags.unit); if (flags.up) p.set('up', flags.up); if (flags.name) p.set('name', flags.name);
  let d;
  try { const r = await fetch(server + '/api/import?' + p, { method: 'POST', body: readFileSync(file) }); d = await r.json().catch(() => ({ error: '机构库没有返回 JSON（HTTP ' + r.status + '）' })); }
  catch (e) { console.error('✗ 连不上机构库 ' + server + '：' + (e.cause && e.cause.code || e.message)); process.exit(1); }
  if (!d.mech) failed(d);
  const dest = resolve(out || file.replace(/\.[^./\\]+$/, '') + '.json');
  writeFileSync(dest, JSON.stringify(d.mech, null, 2) + '\n');
  for (const n of (d.info && d.info.notes) || []) console.log('提醒：', n);
  for (const e of d.errors || []) console.log('✗', e);
  console.log('已存成', dest, '·', d.mech.parts.length, '个零件。接着补名字、关键词、每个零件的 desc，想要演示再加 tracks / motion / captions。');
  process.exit(0);
}
let json;
try { json = JSON.parse(readFileSync(resolve(file), 'utf8')); } catch (e) { console.error('✗ 读不了 ' + file + '：' + e.message); process.exit(1); }

/** 发请求。返回 { status, data }；连不上直接退出。 */
async function call(path, body, { raw = false } = {}) {
  let r;
  try { r = await fetch(server + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); }
  catch (e) { console.error('✗ 连不上机构库 ' + server + '：' + (e.cause && e.cause.code || e.message)); process.exit(1); }
  if (raw && r.ok) return { status: r.status, data: Buffer.from(await r.arrayBuffer()) };
  const data = await r.json().catch(() => ({ ok: false, error: '机构库没有返回 JSON（HTTP ' + r.status + '）' }));
  return { status: r.status, data };
}
/** 没通过校验时把错误列出来并退出。 */
function failed(d) {
  for (const w of d.warnings || []) console.log('提醒：', w);
  if (d.error && !(d.errors && d.errors.length)) console.log('✗', d.error);
  for (const e of d.errors || []) console.log('✗', e);
  process.exit(1);
}
const qs = () => { const p = new URLSearchParams(); for (const k of ['yaw', 'pitch', 'zoom', 'center', 'at', 'lesson', 'experiment']) if (flags[k] != null) p.set(k, flags[k]); const s = p.toString(); return s ? '?' + s : ''; };

if (cmd === 'check') {
  const { data: d } = await call('/api/validate', json);
  if (!d.ok) failed(d);
  for (const w of d.warnings || []) console.log('提醒：', w);
  console.log(json.id, json.name, '· 零件', (json.parts || []).length, '· 顶点', d.verts, '· 每帧最多线段', d.lines, '/', LINE_BUDGET);
  console.log('✓ 通过');
} else if (cmd === 'bake') {
  const { data: d } = await call('/api/validate', json);
  if (!d.ok) failed(d);
  writeFileSync(resolve(file), JSON.stringify(d.mech, null, 2) + '\n');
  console.log('注意：已经改写了 ' + file + '（整个文件重新排版，并写入自动算出的 center、camera 和每个零件的 explode、anchor）');
  console.log('center', JSON.stringify(d.mech.center), 'camera', JSON.stringify(d.mech.camera));
} else if (cmd === 'preview') {
  const { data: d } = await call('/api/preview' + qs(), json);
  if (!d.ok) failed(d);
  const look = d.frames.some(f => f.name.startsWith('look-'));
  const dir = resolve(out || join('.preview', d.id));
  mkdirSync(dir, { recursive: true });
  // 清掉上一次的图：取帧时刻会随字幕变，旧文件留着会被当成新的看
  for (const f of readdirSync(dir)) if (/\.(png|svg)$/.test(f) && (look ? f.startsWith('look-') : !f.startsWith('look-'))) unlinkSync(join(dir, f));
  const svgs = d.frames.map(f => { const p = join(dir, f.name + '.svg'); writeFileSync(p, f.svg); return { ...f, svg: p, png: join(dir, f.name + '.png') }; });
  const conv = flags.svg ? null : converter();
  if (conv) await pool(svgs, 4, f => conv(f.svg, f.png));
  for (const f of svgs) console.log(f.name.padEnd(16), 'lines/frame', String(f.lines).padStart(4), '→', conv && existsSync(f.png) ? f.png : f.svg);
  if (!conv && !flags.svg) console.log('提醒：本机没找到 Chrome / Edge / Chromium / rsvg-convert / ImageMagick，只出了 SVG。装一个就能出 PNG（或者设 CHROME_PATH）。');
  console.log('完成：', dir);
} else if (cmd === 'collide') {
  const { data: d } = await call('/api/collide', json);
  if (!d.ok) failed(d);
  if (!d.hits.length) console.log('✓ 没发现零件互相穿进去（开口的壳、细节线画的齿和针查不了，还是要看图）');
  for (const h of d.hits) console.log((h.moving ? '✗ 演示中撞上：' : '提醒：静止时重叠：') + h.a.name + '（' + h.a.id + '）有 ' + h.count + ' / ' + h.total + ' 个顶点在 ' + h.b.name + '（' + h.b.id + '）里面' + (h.moving ? '，第 ' + h.at.toFixed(1) + ' 秒最严重（静止时 ' + h.rest + ' 个）' : ''));
  if (d.hits.length) console.log('只是提示：本来就该插在一起的（销子和实心画的板）也会报；画暗（ghost）的外壳、开口的壳、细节线都不查。逐个用细看模式确认：node ' + basename(process.argv[1]) + ' preview ' + file + ' --zoom 3 --center x,y,z --at 秒');
} else if (cmd === 'glb') {
  const r = await call('/api/glb', json, { raw: true });
  if (!Buffer.isBuffer(r.data)) failed(r.data);
  const dest = resolve(out || file.replace(/\.json$/i, '') + '.glb');
  writeFileSync(dest, r.data);
  console.log('已导出', dest);
} else if (cmd === 'push') {
  const keyFile = resolve('.kanchuan-keys.json'), keys = existsSync(keyFile) ? JSON.parse(readFileSync(keyFile, 'utf8')) : {};
  const mine = keys[server + '#' + json.id];
  const { data: d } = await call('/api/mechs', { mech: json, key: mine });
  if (!d.ok) failed(d);
  if (d.key) { keys[server + '#' + d.entry.id] = d.key; writeFileSync(keyFile, JSON.stringify(keys, null, 1) + '\n'); }
  for (const w of d.warnings || []) console.log('提醒：', w);
  if (d.renamedTo) console.log('提醒： id 已被占用，这次存成了', d.renamedTo, '（要更新自己的机构，用当初上传时的 .kanchuan-keys.json）');
  console.log('✓ 已' + (mine ? '更新' : '上传') + '：' + d.entry.name + ' · 编号 ' + d.entry.code + ' · 每帧最多 ' + d.lines + ' 条线段');
  console.log('  网页 ' + server + '/#/m/' + d.entry.id + '   眼镜上说「打开 ' + d.entry.code.split('').join(' ') + '」');
  if (d.pending) console.log('  正在审核：通过后才出现在机构库和搜索里；在那之前用编号或链接就能看。');
  if (d.key) console.log('  编辑口令存在 ' + keyFile + '：以后同一个 id 再 push 就是更新。别提交到公开仓库。');
} else { console.error('不认识的命令：' + cmd + '\n' + USAGE); process.exit(1); }

// —— SVG → PNG：用本机有的工具 ——
function which(name) {
  const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [name], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.split(/\r?\n/)[0].trim() : null;
}
function converter() {
  const pf = process.env.PROGRAMFILES || 'C:\\Program Files', pf86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', local = process.env.LOCALAPPDATA || '';
  const chromes = [process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    join(pf, 'Google/Chrome/Application/chrome.exe'), join(pf86, 'Google/Chrome/Application/chrome.exe'), join(local, 'Google/Chrome/Application/chrome.exe'),
    join(pf86, 'Microsoft/Edge/Application/msedge.exe'), join(pf, 'Microsoft/Edge/Application/msedge.exe')].filter(p => p && existsSync(p));
  const chrome = chromes[0] || ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'].map(which).find(Boolean);
  if (chrome) {
    return (svg, png) => {
      const profile = mkdtempSync(join(tmpdir(), 'kcm-chrome-'));
      // 截图前看一下 SVG 的尺寸，窗口开成一样大
      const m = /width="(\d+)" height="(\d+)"/.exec(readFileSync(svg, 'utf8').slice(0, 400)), size = m ? m[1] + ',' + m[2] : '960,704';
      return run(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--user-data-dir=' + profile,
        '--window-size=' + size, '--default-background-color=000000ff', '--screenshot=' + png, pathToFileURL(svg).href]).finally(() => rmSync(profile, { recursive: true, force: true }));
    };
  }
  const rsvg = which('rsvg-convert'); if (rsvg) return (svg, png) => run(rsvg, ['-o', png, svg]);
  const magick = which('magick'); if (magick) return (svg, png) => run(magick, [svg, png]);
  return null;
}
function run(bin, list) {
  return new Promise(ok => {
    const p = spawn(bin, list, { stdio: 'ignore' }), t = setTimeout(() => p.kill(), 30000);
    p.on('exit', () => { clearTimeout(t); ok(); }); p.on('error', () => { clearTimeout(t); ok(); });
  });
}
async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}
