/* 威联赛时代 W01–W50 补录（2026-12-04）
   - W 时代没有世联赛：原资料里的「世联赛」改名为「全联冠」（当时最高级的洲际赛）
   - 补生成：全协联、世俱杯（每 4 季一届）、超级杯（洲际）、亚联冠（只限东海职联、西亚联赛）
   - 海外赛区：每个联赛 W01–W50 的联赛名次、国内杯、超级杯（鹰超另有联赛杯）
   - 东海职联、西亚联赛的球队只踢亚联冠
   一次生成的固定历史，写回 wl.json。可重复执行，结果不变（固定种子）。 */
const fs = require('fs');
const D = __dirname + '/';
const W = JSON.parse(fs.readFileSync(D + 'wl.json', 'utf8'));
const src = fs.readFileSync(D + 'app.html', 'utf8');
const grab = (start, end) => { const a = src.indexOf(start); const b = src.indexOf(end, a); return src.slice(a, b); };
const EXT = eval(grab('const EXT_LEAGUES = [', '];\n').replace('const EXT_LEAGUES = ', '') + ']');
const EXT_DC = eval('(' + grab('const EXT_DC = {', ';\n').replace('const EXT_DC = ', '') + ')');

let seed = 20261204;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const gauss = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const pois = l => { const L = Math.exp(-l); let k = 0, p = 1; do { k++; p *= rnd(); } while (p > L); return k - 1; };

/* 1. 改名：世联赛 → 全联冠 */
if (W.kc) W.kc = W.kc.map(k => k === '世联赛' ? '全联冠' : k);
W.s.forEach(s => { if (s.c['世联赛']) { s.c['全联冠'] = s.c['世联赛']; delete s.c['世联赛']; } });

/* 2. 球队实力 */
const ves = W.clubs, NW = W.s.length;
const vesStr = (t, w) => { const o = W.s[w - 1].o.map(i => ves[i]); const p = o.indexOf(t); return p < 0 ? null : 84 - 0.65 * p; };
const XS = {}; /* 海外球队每季实力：基础评分 + 慢慢漂移（王朝起落） */
const XCONT = eval('(' + grab('const XCONT = {', ';\n').replace('const XCONT = ', '') + ')');
EXT.forEach(L => { const mean = L.clubs.reduce((a, c) => a + c[1], 0) / L.clubs.length, CT = XCONT[L.short] || [], top = Math.max(...L.clubs.map(c => c[1])); L.clubs.forEach(([n, r0]) => { const ci = CT.indexOf(n), rr = ci >= 0 ? top - 1 - Math.min(1.8, ci * 0.4) : Math.min(r0, top - 4); const r = mean + (rr - mean) * 0.85 + (L.short === '东海职联' ? 2.5 : 0); /* 争冠球队实力拉近（依 DSON 设定的名单） */ let d = gauss() * 1.2; XS[n] = []; for (let w = 1; w <= NW; w++) { d = Math.max(-3, Math.min(3, d * 0.85 + gauss() * 0.8)); XS[n][w] = r + d; } });
  /* 祖上阔过：每个联赛挑 2–3 支不在争冠名单里的球队，在 W 时代有一段 5–9 季的黄金期（实力接近争冠球队），留下几座冠军 */
  const others = L.clubs.map(c => c[0]).filter(n => !CT.includes(n)).sort((a, b) => rnd() - 0.5), nG = 2 + (rnd() < 0.5 ? 1 : 0); others.slice(0, nG).forEach(n => { const w0 = 1 + Math.floor(rnd() * (NW - 8)), len = 5 + Math.floor(rnd() * 5), lift = (top - 1.5) - XS[n][w0]; for (let w = w0; w < Math.min(NW + 1, w0 + len); w++) { const f = Math.min(1, (w - w0 + 1) / 2, (w0 + len - w) / 2); XS[n][w] += Math.max(0, lift * 0.85) * f; } }); }); /* 50 年里豪门也有起落：实力往联赛平均拉近一点，漂移大一点 */
/* 2026-12-09：现实名单 v2 的 22 队照现实的历史强弱（app.html 的 R2_ERA），W 季 = 1958 + w 年；保留一点漂移 */
const R2_ERA = eval('(' + grab('const R2_ERA = {', ';\n').replace('const R2_ERA = ', '') + ')');
const r2Era = (c, y) => { const A = R2_ERA[c]; if (!A) return null; if (y <= A[0][0]) return A[0][1]; for (let i = 1; i < A.length; i++) if (y <= A[i][0]) { const [y0, v0] = A[i - 1], [y1, v1] = A[i]; return v0 + (v1 - v0) * (y - y0) / (y1 - y0); } return A[A.length - 1][1]; };
const LG_ERA = eval('(' + grab('const LG_ERA = {', ';\n').replace('const LG_ERA = ', '') + ')');
const lgEra = (sh, y) => { const A = LG_ERA[sh]; if (!A) return 0; const f = yy => { if (yy <= A[0][0]) return A[0][1]; for (let i = 1; i < A.length; i++) if (yy <= A[i][0]) { const [y0, v0] = A[i - 1], [y1, v1] = A[i]; return v0 + (v1 - v0) * (yy - y0) / (y1 - y0); } return A[A.length - 1][1]; }; return f(y) - f(2025); };
EXT.forEach(L => { L.clubs.forEach(([n]) => { if (!XS[n]) return; for (let w = 1; w <= NW; w++) XS[n][w] += lgEra(L.short, 1958 + w); }); }); /* 联赛兴衰：整个联赛一起加减（影响洲际赛事），放在各队历史曲线之后 */
EXT.forEach(L => { const mean = L.clubs.reduce((a, c) => a + c[1], 0) / L.clubs.length; L.clubs.forEach(([n, r0]) => { if (!R2_ERA[n] || !XS[n]) return; const off = 0; /* 曲线本身就是实力刻度（不再对齐现在的设定，免得汉宝这种现在较弱的球队整条线被抬高） */ for (let w = 1; w <= NW; w++) { const base = XS[n][w]; XS[n][w] = mean + (r2Era(n, 1958 + w) + off - mean) * 0.9 + (base - Math.round(base)) * 0.6 + lgEra(L.short, 1958 + w); } }); });
const str = (t, w) => XS[t] ? XS[t][w] : (vesStr(t, w) ?? 76);
const lgOf = {}; EXT.forEach(L => L.clubs.forEach(([n]) => lgOf[n] = L.short)); ves.forEach(t => lgOf[t] = '威联赛');

/* 单场 / 比分 */
const score = (a, b, w, neutral) => { const d = str(a, w) - str(b, w) + (neutral ? 0 : 0.8); let x = pois(Math.max(0.4, 1.35 * Math.exp(0.07 * d))), y = pois(Math.max(0.4, 1.35 * Math.exp(-0.07 * d))); return [x, y]; };
const tie = (a, b, w) => { const [x, y] = score(a, b, w, true); if (x !== y) return x > y ? [a, b, `${x}–${y}`] : [b, a, `${y}–${x}`]; const pa = 1 / (1 + Math.exp(-(str(a, w) - str(b, w)) / 6)); return rnd() < pa ? [a, b, `${x}–${y}（点球）`] : [b, a, `${y}–${x}（点球）`]; };
const bracket = (teams, w) => { let r = teams.slice(); while (r.length > 2) { const nx = [], bye = r.length % 2 ? r.shift() : null; for (let i = 0; i < r.length; i += 2) nx.push(tie(r[i], r[i + 1], w)[0]); if (bye) nx.unshift(bye); r = nx; } return tie(r[0], r[1], w); };
const seedDraw = (teams, w) => { const T = teams.slice().sort((a, b) => str(b, w) - str(a, w)); const top = T.slice(0, T.length / 2).sort(() => rnd() - 0.5), bot = T.slice(T.length / 2).sort(() => rnd() - 0.5); const out = []; top.forEach((t, i) => out.push(t, bot[i])); return out; };

/* 3. 海外联赛：每季名次 + 国内杯赛 */
const X = {};
EXT.forEach(L => { const clubs = L.clubs.map(c => c[0]); const o = [], cup = [], sup = [], lc = [];
  for (let w = 1; w <= NW; w++) {
    const perf = clubs.map(t => [t, str(t, w) + gauss() * 2.5]).sort((a, b) => b[1] - a[1]).map(x => x[0]); o.push(perf.map(t => clubs.indexOf(t)));
    const n16 = Math.min(16, clubs.length); cup.push(bracket(seedDraw(perf.slice(0, n16), w), w));
    if (EXT_DC[L.short] && EXT_DC[L.short].lc) lc.push(bracket(seedDraw(perf.slice(0, 8), w), w));
    if (w > 1) { const ch = clubs[o[w - 2][0]], cw = cup[w - 2][0], opp = cw === ch ? cup[w - 2][1] : cw; sup.push(tie(ch, opp, w)); } else sup.push(null);
  }
  X[L.short] = { c: clubs, o, cup, sup, lc: lc.length ? lc : null }; });

/* 4. 洲际赛事 */
const vesOrd = w => W.s[w - 1].o.map(i => ves[i]);
const extOrd = (sh, w) => X[sh].o[w - 1].map(i => X[sh].c[i]);
const EU = ['星煌', '鹰超', '犀甲', '得甲', '壹甲', '阀甲', '列国'];
for (let w = 1; w <= NW; w++) { const s = W.s[w - 1];
  /* 全协联：各联赛排在全联冠、全联杯名额后面的球队（不含东海、西亚） */
  const C = { 威联赛: [6, 1], 星煌: [7, 1], 鹰超: [7, 2], 犀甲: [6, 2], 得甲: [6, 2], 壹甲: [6, 2], 阀甲: [5, 2], 列国: [10, 4] };
  const ent = []; Object.entries(C).forEach(([sh, [from, n]]) => { const ord = sh === '威联赛' ? vesOrd(w) : extOrd(sh, w); ent.push(...ord.slice(from, from + n)); });
  const coT = bracket(seedDraw(ent.slice(0, 16), w), w); s.c['全协联'] = [coT[0], coT[1], coT[2], -1];
  /* 亚联冠：东海职联、西亚联赛各前 8 */
  const as = extOrd('东海职联', w).slice(0, 8).concat(extOrd('西亚', w).slice(0, 8)); const asT = bracket(seedDraw(as, w), w); s.c['亚联冠'] = [asT[0], asT[1], asT[2], -1];
  /* 超级杯（洲际）：上季全联冠冠军 vs 上季全联杯冠军 */
  if (w > 1) { const p = W.s[w - 2].c; const a = p['全联冠'][0], b0 = p['全联杯'][0], b = b0 === a ? p['全联杯'][1] : b0; const r = tie(a, b, w); s.c['超级杯'] = [r[0], r[1], r[2], -1]; }
  /* 世俱杯：每 4 季一届（W04、W08…W48） */
  if (w % 4 === 0) { const pool = [], zone = {}; const add = t => { if (!t || pool.includes(t)) return; const z = lgOf[t] || '?'; if ((zone[z] || 0) >= 4) return; zone[z] = (zone[z] || 0) + 1; pool.push(t); };
    for (let y = w - 1; y >= Math.max(1, w - 4); y--) { const c = W.s[y - 1].c; ['全联冠', '全联杯', '亚联冠'].forEach(k => c[k] && add(c[k][0])); }
    add(vesOrd(w - 1)[0]); EXT.forEach(L => add(extOrd(L.short, w - 1)[0]));
    for (let y = w - 1; pool.length < 16 && y >= 1; y--) { const c = W.s[y - 1].c; ['全联冠', '全联杯', '全协联'].forEach(k => c[k] && add(c[k][1])); }
    const T = pool.slice(0, 16); while (T.length < 16) T.push(extOrd('鹰超', w - 1)[T.length % 5 + 1]);
    const r = bracket(seedDraw(T, w), w); s.c['世俱杯'] = [r[0], r[1], r[2], -1]; }
}
W.kc = ['全联冠', '全联杯', '威联赛杯', '社区杯'].concat((W.kc || []).filter(k => !['全联冠', '全联杯', '威联赛杯', '社区杯'].includes(k)));
W.x = X; W.xv = 1;
fs.writeFileSync(D + 'wl.json', JSON.stringify(W));
/* 统计 */
const cnt = {}; W.s.forEach(s => ['全联冠', '全协联', '亚联冠', '超级杯', '世俱杯'].forEach(k => { if (s.c[k]) { const z = lgOf[s.c[k][0]]; cnt[k + '|' + z] = (cnt[k + '|' + z] || 0) + 1; } }));
console.log(JSON.stringify(cnt)); console.log('size', fs.statSync(D + 'wl.json').size);
