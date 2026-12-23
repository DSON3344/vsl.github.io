function mkEngine(TEAMS_DATA, PLAYER_DATABASE, HISTORY) {
/* ===== VES League 比赛模拟引擎 =====
   依赖全局：PLAYER_DATABASE, TEAMS_DATA, HISTORY */
const ENGINE = (() => {
  const clean = s => String(s || '').replace(/[·\s]/g, '');
  const LINE = p => {
    if (p === 'GK') return 'GK';
    if (/CB|LB|RB|WB/.test(p)) return 'DF';
    if (/DM|CM|LM|RM|AM/.test(p)) return 'MF';
    return 'FW';
  };
  // 进球/助攻倾向（按位置）
  const GOAL_W = { GK: 0, DF: 0.35, MF: 1.1, FW: 4.2 };
  // 进球分配（按现实联赛的比例校准：前锋约四成、边锋两成多、中场两成多、后卫一成）
  const POS_GOAL = p => /CAM|LAM|RAM/.test(p) ? 2.0 : /LW|RW/.test(p) ? 2.6 : /CF/.test(p) ? 3.4 : /ST/.test(p) ? 3.7 : /WB/.test(p) ? 0.7 : /LM|RM/.test(p) ? 1.5 : /DM/.test(p) ? 0.6 : /CB/.test(p) ? 0.6 : /LB|RB/.test(p) ? 0.4 : GOAL_W[LINE(p)];
  const POS_AST = p => /CAM|LAM|RAM/.test(p) ? 3.4 : /LW|RW|LM|RM/.test(p) ? 2.8 : /WB|LB|RB/.test(p) ? 1.6 : /CM/.test(p) ? 2 : /CDM|DM/.test(p) ? 1 : /ST/.test(p) ? 1.6 : LINE(p) === 'GK' ? 0.05 : 0.5;

  // ---------- 阵容 ----------
  const lineupCache = {};
  function lineup(team) {
    if (lineupCache[team]) return lineupCache[team];
    const T = TEAMS_DATA[team], squad = PLAYER_DATABASE[team] || [];
    const used = new Set();
    const xi = T.roster.map(r => {
      const n = clean(r.name);
      let p = squad.find(s => !used.has(s) && clean(s.name) === n)
        || squad.find(s => !used.has(s) && (clean(s.name).includes(n) || n.includes(clean(s.name))));
      if (p) used.add(p);
      const coord = T.coords[r.pos] || [50, 50];
      return {
        slot: r.pos, name: p ? p.name : r.name, rating: p ? p.rating - (r.pen || 0) : r.rating, pen: r.pen || 0,
        p: p || { name: r.name, pos: r.pos, rating: r.rating, attributes: {} },
        x: coord[0], y: coord[1], line: LINE(r.pos)
      };
    });
    const bench = squad.filter(s => !used.has(s)).sort((a, b) => b.rating - a.rating);
    return (lineupCache[team] = { xi, bench });
  }

  // ---------- 球队实力 ----------
  function strengthOf(L) {
    const { xi, bench } = L;
    const avg = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 75;
    const by = l => xi.filter(s => s.line === l).map(s => s.rating);
    const gk = avg(by('GK')), df = avg(by('DF')), mf = avg(by('MF')), fw = avg(by('FW'));
    const xiAvg = avg(xi.map(s => s.rating));
    const depth = avg(bench.slice(0, 7).map(p => p.rating));
    const atk = fw * 0.5 + mf * 0.35 + df * 0.05 + xiAvg * 0.1;
    const def = df * 0.45 + gk * 0.25 + mf * 0.2 + xiAvg * 0.1;
    const ctl = mf * 0.6 + xiAvg * 0.4;
    return { gk, df, mf, fw, atk, def, ctl, xiAvg, depth, ovr: xiAvg * 0.8 + depth * 0.2 };
  }
  const strengthCache = {};
  function strength(team) { return strengthCache[team] || (strengthCache[team] = strengthOf(lineup(team))); }

  // ---------- 轮换 / 伤停后的实际首发 ----------
  // ctx: { out: {球员名: 缺阵原因}, streak: {球员名: 连续首发场数} }
  const baseRole = pos => roleOf(String(pos || '').replace(/-.*/, ''));
  // 传球员对象时：在他所有可踢的位置（主位置 + alt）里取最合适的；边后卫 / 边前卫站在和惯用脚相反的一边略吃亏（边锋内切不算）
  function fitCost(slot, pos) {
    if (pos && typeof pos === 'object') { const p = pos, L = [p.pos].concat(p.alt || []); let c = Math.min(...L.map(x => fitCost0(slot, x)));
      const sl = String(slot).replace(/-.*/, ''); if (c < 30 && p.foot && p.foot !== '双脚' && /^(LB|LWB|LM|RB|RWB|RM)$/.test(sl) && ((sl[0] === 'L' && p.foot === '右脚') || (sl[0] === 'R' && p.foot === '左脚'))) c += 1;
      return c; }
    return fitCost0(slot, pos);
  }
  /* 换人 / 伤停顶替的代价：除了位置适配，跨线再额外扣分——前锋顶中卫、后卫顶前锋几乎不会发生，
     宁可派一个能力差一点的本位替补；中场补后防、后防补中场代价中等 */
  function subCost(slot, p) { const c = fitCost(slot, p), a = LINE(String(slot).replace(/-.*/, '')), b = LINE(p.pos || ''); if (c >= 30) return 60; const nat = fitCost0(slot, p.pos) === 0 ? 0 : 6; /* 替补也先找主位置就是这个位置的人 */ const far = (a === 'FW' && b === 'DF') || (a === 'DF' && b === 'FW'); return c * 1.5 + nat + (a === b ? 0 : far ? 30 : 9); }
  function fitCost0(slot, pos) {
    if (!pos) return 6;
    const a = String(slot).replace(/-.*/, ''), b = String(pos);
    if (a.replace(/^[LR]/, '') === b.replace(/^[LR]/, '') || a === b) return 0;
    if ((b === 'CF' && /ST$/.test(a)) || (a === 'CF' && /ST$/.test(b))) return 0; // 中锋踢前锋位置不扣分
    if (LINE(a) === 'GK' || LINE(b) === 'GK') return 30;
    if (baseRole(a) === baseRole(b)) return 1;
    if (LINE(a) === LINE(b)) return 4;
    return 10;
  }
  // 精力：80 以上不受影响，越低能力打折越多（最多 -7），也更容易受伤、失误
  const fatPen = E => E == null || E >= 75 ? 0 : Math.min(7, (75 - E) * 0.16);
  function pickXI(team, ctx) {
    const base = lineup(team);
    if (!ctx) return { xi: base.xi.map(x => ({ ...x, start: 1 })), bench: base.bench.slice(), out: [], rested: [] };
    const must = new Set(ctx.must || []), out = { ...(ctx.out || {}) }; must.forEach(n => { if (out[n] && (out[n].why === 'rest' || out[n].why === 'bench')) delete out[n]; }); /* 真的受伤、停赛的人不能硬上（2026-12-23） */ must.forEach(n => { if (out[n]) must.delete(n); }); (ctx.pref || []).forEach(n => { if (!out[n]) must.add(n); }); /* pref：能上就首发（伤停照算） */ const streak = ctx.streak || {}; /* must：一定要首发的人（内定金靴 / 助攻王） */
    const pool = base.bench.filter(p => !out[p.name]);
    const usedB = new Set();
    const best = base.xi.reduce((m, x) => Math.max(m, x.rating), 0);
    const RV = !!ctx.rv, AG = ctx.ages || {}, core = RV ? new Set(base.xi.filter(x => x.line !== 'GK').sort((a, b) => b.rating - a.rating).slice(0, 3).map(x => x.name)) : null; /* rv：老将多休息、年轻人多上场，核心三人照常 */
    const repl = (slot, minR, fqHave) => {
      let bp = null, bv = -1e9;
      /* 替补守门员只从门将里挑：先挑不占外援名额的，没有就让外援门将上（场上最多 5 名外援，多他一个仍合规）。以前外援名额满了会变成前锋守门 */
      if (LINE(slot) === 'GK') { const G = pool.filter(p => !usedB.has(p) && LINE(p.pos) === 'GK').sort((a, b) => b.rating - a.rating); bp = (fqHave != null && fqHave >= 4 ? G.find(p => !p.fq) : null) || G[0] || null; if (bp) { if (minR != null && bp.rating - fitCost(slot, bp) < minR) return null; usedB.add(bp); return bp; } }
      pool.forEach(p => { if (usedB.has(p)) return; if (p.fq && fqHave != null && fqHave >= 4) return; const id = ctx.idle && ctx.idle[p.name]; const ag = RV ? AG[p.name] : null; const v = p.rating + (p.yb || 0) * 1.5 - subCost(slot, p) + (id >= 3 ? Math.min(RV ? 5 : 3.5, (id - 2) * (RV ? 0.9 : 0.7)) : 0) + (ag != null ? (ag <= 21 ? 2 : ag <= 23 ? 1 : ag >= 33 ? -1.5 : 0) : 0); if (v > bv) { bv = v; bp = p; } }); /* idle：很久没首发的轮换球员优先补上，保证基本上场时间 */
      if (!bp || (minR != null && bp.rating - fitCost(slot, bp) < minR)) return null;
      usedB.add(bp); return bp;
    };
    const missing = [], rested = [];
    let fqN = base.xi.filter(x => x.p && x.p.fq).length; /* 外援名额：轮换替上的人也不能让首发外援超过 4 名 */
    const xi = base.xi.map(x => {
      let why = out[x.name];
      if (!why && !must.has(x.name)) {
        const st = streak[x.name] || 0, EN = ctx.energy ? ctx.energy[x.name] : null;
        let pr = EN != null ? (EN < 62 ? 0.5 : EN < 68 ? 0.18 : EN < 74 ? 0.04 : 0.005) : st >= 4 ? 0.04 + 0.035 * (st - 4) : 0.012;
        if (x.line === 'GK') pr *= 0.12;
        if (x.rating >= best - 1) pr *= 0.7;
        if (RV && x.line !== 'GK') { const ag = AG[x.name]; pr += core.has(x.name) ? 0.015 : 0.05; if (ag >= 34) pr += 0.16; else if (ag >= 32) pr += 0.09; else if (ag >= 30) pr += 0.03; }
        if (ctx.cong && x.line !== 'GK') pr = pr * (1 + 0.5 * Math.min(2, ctx.cong)) + (EN != null && EN < 80 ? 0.06 * Math.min(2, ctx.cong) : 0); /* 赛程密集（前后一周有杯赛）：主力轮换多一些 */
        if (EN != null && EN < 56 && x.line !== 'GK') why = 'tired'; /* 精力见底的主力一定轮换（有人可替时） */
        else if (rnd() < Math.min(0.5, pr)) why = 'rest';
      }
      if (!why) return { ...x, start: 1 };
      const p = repl(x.slot, why === 'rest' ? x.rating - (RV ? (AG[x.name] >= 32 ? 10 : 8) : 7) : why === 'tired' ? x.rating - 10 : null, fqN - (x.p && x.p.fq ? 1 : 0));
      if (!p) return { ...x, start: 1 }; fqN += (p.fq ? 1 : 0) - (x.p && x.p.fq ? 1 : 0);
      if (why === 'rest' || why === 'tired') rested.push(x.name); else missing.push({ name: x.name, why });
      const cost = fitCost(x.slot, p);
      return { slot: x.slot, name: p.name, rating: Math.max(60, p.rating - cost), p, x: x.x, y: x.y, line: x.line, start: 1, sub4: x.name };
    });
    must.forEach(n => { if (xi.some(x => x.name === n)) return; const p = base.bench.find(b => b.name === n) || (PLAYER_DATABASE[team] || []).find(b => b.name === n); if (!p) return;
      const ln = LINE(p.pos), cand = xi.map((x, i) => ({ x, i })).filter(o => !must.has(o.x.name) && (ln === 'GK' ? o.x.line === 'GK' : o.x.line !== 'GK')).sort((a, b) => (a.x.line === ln ? 0 : 1) - (b.x.line === ln ? 0 : 1) || a.x.rating - b.x.rating)[0]; if (!cand) return;
      const x = cand.x; xi[cand.i] = { slot: x.slot, name: p.name, rating: Math.max(60, p.rating - fitCost(x.slot, p)), p, x: x.x, y: x.y, line: x.line, start: 1, sub4: x.name }; });
    if (ctx.boost) xi.forEach(x => { x.rating = Math.min(99, Math.round(x.rating + ctx.boost)); }); /* 王朝期：上场球员的比赛实力加成 */
    if (ctx.energy) xi.forEach(x => { const E = ctx.energy[x.name]; if (E == null) return; x.en = Math.round(E); const d = fatPen(E); if (d) { x.rating = Math.max(50, Math.round(x.rating - d)); x.fat = +d.toFixed(1); } });
    const onXI = new Set(xi.map(x => x.name));
    const bench = base.bench.filter(p => !onXI.has(p.name) && !out[p.name]).concat(base.xi.filter(x => !onXI.has(x.name) && !out[x.name]).map(x => x.p)).sort((a, b) => b.rating - a.rating);
    return { xi, bench, out: missing, rested };
  }

  // ---------- 天气/时段状态 ----------
  const WEATHERS = ['晴天', '阴天', '雨天'];
  const SLOTS = ['早上', '上午', '中午', '下午', '傍晚', '晚上', '深夜', '凌晨'];
  let teamMod = null;
  const setTeamMod = f => { teamMod = f; };
  let injHook = null; const setInjHook = f => { injHook = f; };
  let refHook = null; const setRefHook = f => { refHook = f; };
  let scoreHook = null, pickHook = null, rateHook = null, subHook = null; const setSubHook = f => { subHook = f; }; /* 细项（点球、扑点球）：由网页那边给，没给就用大属性 */ const setScoreHook = f => { scoreHook = f; }, setPickHook = f => { pickHook = f; }, setRateHook = f => { rateHook = f; }; /* 内定：比分、进球 / 助攻人选的调整（由网页那边决定） */
  function condition(team, weather, slot, opp) {
    const P = HISTORY.profiles[team] || {};
    const parse = s => (s || '').split(/[；;]/).map(x => x.trim());
    const [bw, bt] = parse(P.best), [ww, wt] = parse(P.worst);
    let m = 1, tags = [], mods = [];
    const add = (txt, d) => { m += d / 100; tags.push(txt); mods.push({ txt, d }); };
    if (bw === weather) add('喜欢' + weather, 4);
    if (bt === slot) add('擅长' + slot, 4);
    if (ww === weather) add('怕' + weather, -4.5);
    if (wt === slot) add('不适应' + slot, -4.5);
    if (teamMod) (teamMod(team, opp) || []).forEach(x => add(x.txt, x.d));
    const level = m >= 1.075 ? '最佳' : m > 1.01 ? '良好' : m <= 0.925 ? '最差' : m < 0.99 ? '低迷' : '正常';
    return { m, level, tags, mods };
  }

  // ---------- 随机工具 ----------
  let seed = Date.now() % 2147483647;
  const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  function gauss() { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  function poisson(l) { const L = Math.exp(-l); let k = 0, p = 1; do { k++; p *= rnd(); } while (p > L); return k - 1; }
  function pick(arr, w) { const t = w.reduce((a, b) => a + b, 0); let r = rnd() * t; for (let i = 0; i < arr.length; i++) { r -= w[i]; if (r <= 0) return arr[i]; } return arr[arr.length - 1]; }

  // ---------- 战术打法：进攻型多进也多丢，防守型少丢也少进，反击克制控球 ----------
  function styleFx(s, opp) {
    s = s || ''; opp = opp || ''; let a = 0, d = 0;
    if (/极致攻击|攻击性控球|控球进攻|三叉戟|暴力突击|双核|核心终结|边路突破|中路渗透|攻击型/.test(s)) { a += 0.035; d -= 0.02; }
    if (/摆大巴|极致防守|稳固防守|坚固的防守|区域联防|压缩空间/.test(s)) { a -= 0.04; d += 0.055; }
    if (/反击/.test(s)) { a += 0.01; d += 0.02; if (/控球|压制/.test(opp)) a += 0.03; }
    if (/逼抢|压制|反抢/.test(s)) { a += 0.015; d += 0.01; if (/控球/.test(opp)) a += 0.015; }
    if (/控球|中场控制/.test(s)) { a += 0.01; d += 0.01; }
    return { a, d };
  }
  // ---------- 期望进球 ----------
  // opt.L = { h: pickXI(...), a: pickXI(...) } 时按实际首发计算
  // 俱乐部底蕴：按球队梯队把比赛实力往该梯队的水平拉（单位：能力分），由网页设定
  let teamAdj = null; let homeBoost = null; const setHomeBoost = f => { homeBoost = f; }; let derbyFn = null; const setDerby = f => { derbyFn = f; }; const isDerby = (h, a) => !!(derbyFn && derbyFn(h, a));
  const setTeamAdj = f => { teamAdj = f; };
  const shiftS = (X, d) => d ? { ...X, atk: X.atk + d, def: X.def + d, ctl: X.ctl + d, xiAvg: X.xiAvg + d, ovr: X.ovr + d, adj: d } : X;
  let GAP_SOFT = 15, LAM_MAX = 3.4, Y2_AVOID = 0.65, HOME_H = 1.15, HOME_A = 0.91, RED_K = 1; const tune = o => { if (o.rk != null) RED_K = o.rk; if (o.hh) HOME_H = o.hh; if (o.ha) HOME_A = o.ha; if (o.gap) GAP_SOFT = o.gap; if (o.lam) LAM_MAX = o.lam; if (o.y2 != null) Y2_AVOID = o.y2; };
  function expected(home, away, opt = {}) {
    let H = opt.L ? strengthOf(opt.L.h) : strength(home), A = opt.L ? strengthOf(opt.L.a) : strength(away);
    if (teamAdj) { H = shiftS(H, (teamAdj(home) || 0) * 0.86); A = shiftS(A, (teamAdj(away) || 0) * 0.86); }
    /* 德比：强弱差距被拉近（弱的一方拼尽全力），主场优势也小一些——两边太熟了 */
    const derby = isDerby(home, away); if (derby) { const g = H.xiAvg - A.xiAvg, d = Math.min(2.5, Math.abs(g) * 0.35 + 0.6); if (g > 0) A = shiftS(A, d); else H = shiftS(H, d); }
    const ch = condition(home, opt.weather, opt.slot, away), ca = condition(away, opt.weather, opt.slot, home);
    const homeAdv = opt.neutral ? 1 : (derby ? HOME_H - 0.06 : HOME_H) * (1 + (homeBoost ? homeBoost(home) || 0 : 0)), awayPen = opt.neutral ? 1 : HOME_A; /* 2026-11-11 主场优势加强一些（原 1.12 / 0.94） */ /* 主场氛围特别强的球队（猛龙、狂蜂）主场加成更高 */
    const k = 0.078 / 0.86; // 能力分 78 以上压缩了 0.86，系数同步放大，强弱差距的效果不变
    const sh = styleFx((TEAMS_DATA[home] || {}).style, (TEAMS_DATA[away] || {}).style), sa = styleFx((TEAMS_DATA[away] || {}).style, (TEAMS_DATA[home] || {}).style);
    if (opt.ctx) { const ch2 = opt.ctx.h, ca2 = opt.ctx.a; if (ch2) { sh.a += ch2.ta || 0; sh.d += ch2.td || 0; } if (ca2) { sa.a += ca2.ta || 0; sa.d += ca2.td || 0; } } /* 主帅打法相克 / 特性（网页传入） */
    /* 强弱差距越大，增幅越收敛：大比分少一些，下半区球队也抢得到分（比现实夸张，但比原来保守） */
    const cd = d => d / (1 + Math.abs(d) / GAP_SOFT);
    let lh = 1.2 * Math.exp(k * cd(H.atk - A.def)) * Math.exp(0.0465 * cd(H.ctl - A.ctl)) * homeAdv * ch.m / Math.sqrt(ca.m) * (1 + sh.a) * (1 - sa.d);
    let la = 1.2 * Math.exp(k * cd(A.atk - H.def)) * Math.exp(0.0465 * cd(A.ctl - H.ctl)) * awayPen * ca.m / Math.sqrt(ch.m) * (1 + sa.a) * (1 - sh.d);
    return { lh: Math.min(lh, LAM_MAX), la: Math.min(la, LAM_MAX), ch, ca, H, A };
  }

  function quickScore(home, away, opt) {
    const e = expected(home, away, opt);
    const fh = Math.max(0.6, 1 + gauss() * 0.13), fa = Math.max(0.6, 1 + gauss() * 0.13);
    return [poisson(e.lh * fh), poisson(e.la * fa)];
  }

  function probabilities(home, away, opt, n = 1500) {
    let w = 0, d = 0, l = 0;
    for (let i = 0; i < n; i++) { const [a, b] = quickScore(home, away, opt); a > b ? w++ : a === b ? d++ : l++; }
    return { w: w / n, d: d / n, l: l / n };
  }

  // ---------- 完整比赛 ----------
  const shoOf = s => (s.p && s.p.attributes && s.p.attributes.sho) || s.rating;
  const pasOf = s => (s.p && s.p.attributes && s.p.attributes.pas) || s.rating;
  function goalScorer(on, team) {
    const w = on.map(s => POS_GOAL(s.slot) * Math.pow(shoOf(s) / 80, 2.4) * Math.pow(s.rating / 85, 2.2) * /* 2026-11-27：中锋和射术好的人进得更多（原本中锋跟边锋、前腰差不多，威超射手王只有 20 来球） */ (pickHook && team ? (pickHook('g', team, s.name) || 1) : 1)); /* 指数调小：球星依然进得多，但不会把全队的进球都包了 */
    return pick(on, w);
  }
  function assister(on, scorer, team) {
    const pool = on.filter(s => s !== scorer); const hm = pickHook && team ? pool.map(s => pickHook('a', team, s.name) || 1) : null, big = hm && hm.some(x => x >= 50);
    if (rnd() < 0.22 && !big) return null; if (!pool.length) return null;
    const w = pool.map((s, i) => POS_AST(s.slot) * Math.pow(pasOf(s) / 80, 2) * Math.pow(s.rating / 85, 2.5) * (hm ? hm[i] : 1));
    return pick(pool, w);
  }
  let hotFn = null; const setHot = f => { hotFn = f; }; /* 性格暴躁的球员更容易吃牌（德比里更明显） */
  function carder(on, dby) {
    const w = on.map(s => (s.line === 'DF' ? 2 : /DM/.test(s.slot) ? 2.6 : s.line === 'MF' ? 1.3 : s.line === 'GK' ? 0.15 : 0.8) * (1 + ((s.p && s.p.attributes && s.p.attributes.phy) || 75) / 200) * (hotFn && s.p && hotFn(s.p) ? (dby ? 2.6 : 1.8) : 1));
    return pick(on, w);
  }
  // 点球手：场上射门能力最好的球员（前锋优先）
  function penTaker(on) {
    const c = on.filter(s => s.line !== 'GK'); if (!c.length) return on[0];
    if (subHook) { const sb = s => { const b = s.p ? subHook(s.p) : null; return b && b.点球 != null ? b.点球 : null; }; if (c.some(s => sb(s) != null)) return c.reduce((b, s) => { const v0 = sb(s), v = (v0 != null ? v0 : shoOf(s) - 3) + s.rating * 0.1; return v > b.v ? { s, v } : b; }, { s: c[0], v: -1 }).s; }
    return c.reduce((b, s) => { const v = shoOf(s) + (/ST/.test(s.slot) ? 4 : /AM|W/.test(s.slot) ? 2 : 0) + s.rating * 0.2; return v > b.v ? { s, v } : b; }, { s: c[0], v: -1 }).s;
  }
  // 伤病休战轮数：多数是一两轮的小伤，偶尔长期伤停
  /* 伤病新规：大伤（10 轮以上）只按球员体质的几率出现，其余是 1–8 轮的小伤、中等伤 */
  function injuryRounds2(big) { if (rnd() < big) return 10 + Math.floor(rnd() * 11); const q = rnd(); return q < 0.36 ? 1 : q < 0.62 ? 2 : q < 0.78 ? 3 : q < 0.89 ? 4 : 5 + Math.floor(rnd() * 4); }
  function injuryRounds() { const r = rnd(); return r < 0.34 ? 1 : r < 0.58 ? 2 : r < 0.74 ? 3 : r < 0.84 ? 4 : r < 0.93 ? 5 + Math.floor(rnd() * 4) : 10 + Math.floor(rnd() * 11); }

  const GOAL_TXT = [
    (s, a) => a ? `${a} 送出直塞，${s} 推射远角得手` : `${s} 禁区线前突然起脚，皮球直挂死角`,
    (s, a) => a ? `${a} 传中，${s} 前点抢点头球破门` : `${s} 抢断后单刀推射，干净利落`,
    (s, a) => a ? `${a} 横传门前，${s} 包抄推空门` : `${s} 连过两人后低射入网`,
    (s, a) => a ? `${s} 接 ${a} 的回做，一脚弧线球兜进远角` : `${s} 主罚任意球，绕过人墙直入网窝`,
    (s, a) => a ? `${a} 角球开出，${s} 力压后卫头槌建功` : `${s} 冷静罚进点球`,
    (s, a) => a ? `快速反击！${a} 长传找到 ${s}，单刀挑射得分` : `${s} 补射破门，门将扑救脱手`,
  ];
  const PEN_TXT = [
    s => `${s} 主罚点球，推射死角，门将判断对了方向也够不着`, s => `${s} 冷静罚进点球`, s => `点球！${s} 骗倒门将后轻松推射空门`,
  ];
  const PMISS_TXT = [
    (s, g) => g ? `${s} 主罚点球，被 ${g} 判断对方向扑出！` : `${s} 主罚点球，被门将扑出！`, s => `${s} 主罚点球，皮球击中立柱弹出！`, s => `${s} 主罚点球，打飞了！`,
  ];
  const INJ_TXT = (n, d) => `${n} 拉伤倒地，无法坚持，被担架抬下（预计缺阵 ${d} 轮）`;
  const SUB_TXT = (i, o) => `换人：${i} 替下 ${o}`;
  const CHANCE_TXT = [
    (s) => `${s} 远射击中横梁！`, (s) => `${s} 单刀被门将神勇扑出`, (s) => `${s} 头球稍稍偏出立柱`,
    (s) => `${s} 禁区内倒地，裁判示意比赛继续`, (s) => `${s} 的射门被后卫门线解围`,
  ];

  // ---------- 位置化的赛后数据与评分 ----------
  function roleOf(slot) {
    const p = String(slot).replace(/-.*/, '');
    if (p === 'GK') return 'GK';
    if (/WB/.test(p) || p === 'LB' || p === 'RB') return 'FB';
    if (/CB/.test(p)) return 'CB';
    if (/DM/.test(p)) return 'DM';
    if (/AM/.test(p)) return 'AM';
    if (p === 'LM' || p === 'RM') return 'WM';
    if (/CM/.test(p)) return 'CM';
    if (/LW|RW/.test(p)) return 'W';
    return 'ST';
  }
  const ROLE_ZH = { GK: '门将', CB: '中卫', FB: '边卫', DM: '后腰', CM: '中场', WM: '边前卫', AM: '前腰', W: '边锋', ST: '前锋' };
  // 每个位置看重的数据不同：门将看扑救和零封、中卫看抢断拦截和失球、中场看关键传球和控球、锋线看进球和射正
  function matchRating(r, o) {
    const res = o.gf > o.ga ? 0.3 : o.gf < o.ga ? -0.3 : 0;
    const cs = o.ga === 0;
    const ROLE_BASE = { GK: 6.25, CB: 6.5, FB: 6.35, DM: 6.15, CM: 6.5, WM: 6.45, AM: 6.2, W: 6.1, ST: 6.35 };
    let v = ROLE_BASE[r.role] + (r.ovr - 82) * 0.055 + res + gauss() * 0.2;
    switch (r.role) {
      case 'GK': v += r.sv * 0.22 + (cs ? 0.9 : 0) - o.ga * 0.32; break;
      case 'CB': v += r.tk * 0.10 + r.int * 0.12 + (cs ? 0.6 : 0) - o.ga * 0.22 + r.g * 0.9 + r.a * 0.6; break;
      case 'FB': v += r.tk * 0.08 + r.int * 0.08 + r.kp * 0.12 + (cs ? 0.4 : 0) - o.ga * 0.15 + r.g * 0.9 + r.a * 0.7; break;
      case 'DM': v += r.tk * 0.10 + r.int * 0.10 + r.kp * 0.08 + (o.poss - 50) * 0.015 + (cs ? 0.25 : 0) - o.ga * 0.08 + r.g * 0.9 + r.a * 0.6; break;
      case 'CM': v += r.tk * 0.06 + r.int * 0.05 + r.kp * 0.14 + (o.poss - 50) * 0.02 + r.g * 0.9 + r.a * 0.7; break;
      case 'WM': case 'AM': case 'W': v += r.kp * 0.16 + r.ot * 0.12 - (r.sh - r.ot) * 0.03 + r.g * 0.95 + r.a * 0.75 - (r.g + r.a === 0 ? 0.15 : 0); break;
      default: v += r.g * 1.05 + r.ot * 0.15 - (r.sh - r.ot) * 0.05 + r.a * 0.6 + r.kp * 0.08 - (r.g === 0 ? 0.35 : 0);
    }
    if (r.ps >= 15 && (r.role === 'CB' || r.role === 'DM' || r.role === 'CM')) v += (r.pc / r.ps - 0.85) * 2;
    v -= r.yc * 0.3 + r.rc * 1.5 + (r.pm || 0) * 0.6;
    if (r.min < 60) v = 6 + (v - 6) * Math.max(0.3, r.min / 90);
    return +Math.max(4.5, Math.min(10, v)).toFixed(1);
  }
  // X: [{slot,line,r,attr,min?,start?}]；o: {goals:[[进球者下标,助攻者下标,是否点球]], pmiss:[[下标,是否被扑]], cards:[[下标,是否红牌,分钟]], shots, ot, oppOt, gf, ga, poss, press}
  const PASS_W = { GK: 0.45, CB: 1.25, FB: 1.0, DM: 1.35, CM: 1.35, WM: 0.95, AM: 1.05, W: 0.75, ST: 0.55 };
  const PASS_ACC = { GK: 0.68, CB: 0.89, FB: 0.80, DM: 0.88, CM: 0.87, WM: 0.79, AM: 0.80, W: 0.76, ST: 0.71 };
  function sideStats(X, o) {
    if (!X.length) return []; /* 2026-12-18：没有球员的一方（名单异常）不要整场出错 */
    const rows = X.map(x => ({ slot: x.slot, line: x.line, role: roleOf(x.slot), ovr: x.r, min: x.min == null ? 90 : x.min, start: x.start == null ? 1 : x.start, sh: 0, ot: 0, tk: 0, int: 0, kp: 0, sv: 0, g: 0, a: 0, yc: 0, rc: 0, ps: 0, pc: 0, pg: 0, pm: 0, da: 0, ds: 0 }));
    const att = (x, k) => (x.attr && x.attr[k]) || x.r;
    const mf = k => Math.max(0.05, rows[k].min / 90);
    o.goals.forEach(([gi, ai, pen]) => { if (gi >= 0 && rows[gi]) { rows[gi].g++; rows[gi].sh++; rows[gi].ot++; if (pen) rows[gi].pg++; } if (ai >= 0 && rows[ai]) { rows[ai].a++; rows[ai].kp++; } });
    (o.pmiss || []).forEach(([pi, saved]) => { if (pi >= 0 && rows[pi]) { rows[pi].pm++; rows[pi].sh++; if (saved) rows[pi].ot++; } });
    const gf = o.goals.length;
    const used = rows.reduce((a, r) => a + r.sh, 0), usedOt = rows.reduce((a, r) => a + r.ot, 0);
    const shW = X.map((x, k) => x.line === 'GK' ? 0 : (Math.sqrt(POS_GOAL(x.slot)) * att(x, 'sho') / 80 + 0.25) * Math.pow(x.r / 85, 2) * mf(k));
    const extra = [];
    for (let n = Math.max(0, o.shots - used); n > 0; n--) { const k = X.indexOf(pick(X, shW)); if (k < 0 || !rows[k]) break; rows[k].sh++; extra.push(k); } /* 名单异常（全是门将或人太少）时不要整场出错 */
    for (let n = Math.max(0, o.ot - usedOt); n > 0 && extra.length; n--) { const j = Math.floor(rnd() * extra.length); rows[extra[j]].ot++; extra.splice(j, 1); }
    const kpW = X.map((x, k) => POS_AST(x.slot) * Math.pow(att(x, 'pas') / 80, 2) * Math.pow(x.r / 85, 3) * mf(k));
    for (let n = Math.max(0, Math.round(o.shots * 0.7) - rows.reduce((a, r) => a + r.kp, 0)); n > 0; n--) rows[X.indexOf(pick(X, kpW))].kp++;
    const tkW = X.map((x, k) => (x.line === 'GK' ? 0.02 : x.line === 'DF' ? 2.8 : /DM/.test(x.slot) ? 3.4 : x.line === 'MF' ? 1.8 : 0.6) * Math.pow(att(x, 'def') / 75, 2) * mf(k));
    const tk = Math.max(6, Math.round(15 + gauss() * 3.5 + (o.press ? 3 : 0) + (50 - o.poss) * 0.12));
    for (let n = 0; n < tk; n++) rows[X.indexOf(pick(X, tkW))].tk++;
    const inW = X.map((x, k) => (x.line === 'GK' ? 0.01 : /CB/.test(x.slot) ? 3.2 : x.line === 'DF' ? 2.2 : /DM/.test(x.slot) ? 3 : x.line === 'MF' ? 1.2 : 0.3) * Math.pow(att(x, 'def') / 75, 2) * mf(k));
    const it = Math.max(3, Math.round(9 + gauss() * 2.5 + (50 - o.poss) * 0.1));
    for (let n = 0; n < it; n++) rows[X.indexOf(pick(X, inW))].int++;
    // 过人：边锋、前腰、前锋尝试最多，成功率看盘带能力
    rows.forEach((r, k) => { const x = X[k], sl = x.slot || ''; const base = x.line === 'GK' ? 0 : /W/.test(sl) && !/WB/.test(sl) ? 2.6 : /AM/.test(sl) ? 1.9 : /ST|CF/.test(sl) ? 1.7 : x.line === 'MF' ? 0.8 : /WB|LB|RB/.test(sl) ? 0.6 : 0.2;
      const exp = base * Math.pow(att(x, 'dri') / 80, 2) * mf(k) * Math.max(0.6, 1 + (o.poss - 50) * 0.01);
      r.da = Math.max(0, Math.round(exp + gauss() * Math.sqrt(exp + 0.01) * 0.7));
      r.ds = Math.round(r.da * Math.max(0.15, Math.min(0.88, 0.4 + (att(x, 'dri') - 75) * 0.012 + gauss() * 0.08))); });
    // 传球：总数跟控球率走，按位置和传球能力分给场上球员，成功率看位置、传球能力和控球
    const tot = Math.max(180, Math.round(420 + (o.poss - 50) * 13 + gauss() * 35));
    const pw = X.map((x, k) => PASS_W[rows[k].role] * Math.pow(att(x, 'pas') / 80, 1.5) * mf(k));
    const pws = pw.reduce((a, b) => a + b, 0) || 1;
    rows.forEach((r, k) => {
      const exp = tot * pw[k] / pws;
      r.ps = Math.max(0, Math.round(exp + gauss() * Math.sqrt(exp) * 0.6));
      const acc = Math.max(0.5, Math.min(0.97, PASS_ACC[r.role] + (att(X[k], 'pas') - 80) * 0.004 + (o.poss - 50) * 0.002 + gauss() * 0.03));
      r.pc = Math.round(r.ps * acc);
    });
    const gk = rows.find(r => r.line === 'GK' && r.start) || rows.find(r => r.line === 'GK'); if (gk) gk.sv = Math.max(0, o.oppOt - o.ga);
    o.cards.forEach(([ci, red, m]) => { if (ci < 0 || !rows[ci]) return; if (red) { rows[ci].rc++; rows[ci].min = Math.min(rows[ci].min, Math.max(1, Math.floor(m) - (90 - rows[ci].min) * 0)); } else rows[ci].yc++; });
    rows.forEach(r => r.r = matchRating(r, o));
    return rows;
  }

  // opt: { weather, slot, neutral, ctx: { h, a }（伤停/轮换上下文，可省略）}
  function simulate(home, away, opt = {}) {
    const L = opt.L || { h: pickXI(home, opt.ctx && opt.ctx.h), a: pickXI(away, opt.ctx && opt.ctx.a) };
    const e = expected(home, away, { ...opt, L });
    const fh = Math.max(0.6, 1 + gauss() * 0.13), fa = Math.max(0.6, 1 + gauss() * 0.13);
    let hg = poisson(e.lh * fh), ag = poisson(e.la * fa);
    if (scoreHook && !opt.fixed) { const r = scoreHook(home, away, hg, ag, opt); if (r) { hg = r[0]; ag = r[1]; } }
    const events = [];
    const minute = () => 1 + Math.floor(rnd() * 90);
    const T = { h: home, a: away };
    // 每队的出场名单：首发 + 换人，记录上下场分钟
    const squad = {};
    ['h', 'a'].forEach(side => {
      const Ls = L[side];
      const roster = Ls.xi.map(x => ({ ...x, on: 0, off: 95 }));
      const bench = Ls.bench.slice();
      const streak = (opt.ctx && opt.ctx[side] && opt.ctx[side].streak) || {}, energy = (opt.ctx && opt.ctx[side] && opt.ctx[side].energy) || null;
      let yw = 1.5; /* 换人时也照顾年轻人：比分领先越多，越愿意换上年轻球员练兵 */
      const takeSub = (slot, offP) => {
        let bp = null, bv = -1e9; const fqOn = roster.filter(r => r.off === 95 && r.p && r.p.fq).length - (offP && offP.fq ? 1 : 0); /* 外援名额：场上同时最多 5 名外援 */
        const gkIn = LINE(slot) === 'GK' && bench.some(p => LINE(p.pos) === 'GK'); /* 门将受伤：只换门将上 */
        bench.forEach(p => { if (gkIn ? LINE(p.pos) !== 'GK' : p.fq && fqOn >= 5) return; const v = p.rating + (p.yb || 0) * yw - subCost(slot, p); if (v > bv) { bv = v; bp = p; } });
        if (!bp) return null;
        bench.splice(bench.indexOf(bp), 1); return bp;
      };
      const subs = [];
      let left = rnd() < 0.1 ? 2 : rnd() < 0.45 ? 3 : rnd() < 0.7 ? 4 : 5;
      // 伤病（小概率）：连续首发越多越容易受伤
      const keepFit = new Set((opt.ctx && opt.ctx[side] && opt.ctx[side].must) || []); /* 内定得奖的球员联赛里不受伤、不吃红牌（以前是受了伤照样首发） */
      roster.slice().forEach(x => {
        const E = energy ? energy[x.name] : null, im = injHook ? injHook(T[side]) : null, ip = im && im[2] ? im[2](x) : null, pr = (E != null ? 0.0105 * (E >= 70 ? 0.85 : 1 + (70 - E) * 0.045) : 0.0105 + Math.max(0, (streak[x.name] || 0) - 5) * 0.0015) * (im ? im[0] : 1) * (ip ? ip[0] : 1); /* ip：球员个人体质（玻璃人） */ /* 体能教练、队医、训练基地 */
        if (rnd() < pr && left > 0 && !keepFit.has(x.name)) {
          const m = 3 + Math.floor(rnd() * 85), d = Math.max(1, Math.round((ip ? injuryRounds2(ip[1]) : injuryRounds()) * (im ? im[1] : 1)));
          const inP = takeSub(x.slot, x.p);
          events.push({ m, type: 'inj', side, team: T[side], player: x.name, dur: d, txt: INJ_TXT(x.name, d) });
          x.off = m;
          if (inP) { roster.push({ slot: x.slot, name: inP.name, rating: Math.max(60, inP.rating - fitCost(x.slot, inP)), p: inP, line: x.line, on: m, off: 95, start: 0 }); subs.push([m + 0.01, inP.name, x.name]); left--; }
        }
      });
      // 常规换人：多在下半场，优先换下进攻球员和体能差的
      const nPlan = Math.max(0, left - (rnd() < 0.25 ? 1 : 0));
      for (let i = 0; i < nPlan; i++) {
        const m = rnd() < 0.08 ? 46 : 55 + Math.floor(rnd() * 33);
        const cand = roster.filter(x => x.on <= m && x.off > m && x.line !== 'GK');
        if (!cand.length) break;
        const w = cand.map(x => (x.line === 'FW' ? 2.6 : x.line === 'MF' ? 1.8 : 1) * (x.start ? 1 : 0.15) * (1 + Math.max(0, 88 - x.rating) * 0.04));
        const x = pick(cand, w);
        { const gd = side === 'h' ? hg - ag : ag - hg; yw = gd >= 3 ? 5 : gd >= 2 ? 3.5 : 1.5; }
        const inP = takeSub(x.slot, x.p); if (!inP) break;
        x.off = m;
        roster.push({ slot: x.slot, name: inP.name, rating: Math.max(60, inP.rating - fitCost(x.slot, inP)), p: inP, line: x.line, on: m, off: 95, start: 0 });
        subs.push([m, inP.name, x.name]);
      }
      subs.forEach(([m, i, o]) => events.push({ m, type: 'sub', side, team: T[side], player: i, out: o, txt: SUB_TXT(i, o) }));
      squad[side] = roster;
    });
    const onAt = (side, m) => squad[side].filter(x => x.on <= m && x.off > m && !x.sent);
    // 牌（先发生，红牌会让球员提前离场）。物理模拟决定的比赛：牌按场上真实犯规给
    if (opt.fixed && opt.fixed.cards) opt.fixed.cards.forEach(c => { const x = squad[c.side].find(y => y.name === c.player); if (!x) return; if (c.red) { events.push({ m: c.m, type: 'red', side: c.side, team: T[c.side], player: c.player, straight: c.straight ? 1 : 0, txt: c.straight ? `${c.player} 破坏明显进球机会，直接红牌！` : `${c.player} 两黄变一红，被罚下场` }); x.sent = c.m; x.off = Math.min(x.off, c.m); } else events.push({ m: c.m, type: 'yellow', side: c.side, team: T[c.side], player: c.player, txt: `${c.player} 犯规，吃到黄牌` }); });
    else [['h'], ['a']].forEach(([side]) => {
      const t = T[side], st = TEAMS_DATA[t].style || '';
      const RF = refHook ? refHook(T.h, T.a) : null, rc = RF ? RF.c : 1; /* 裁判尺度 */
      const dby = isDerby(T.h, T.a), yc = poisson((1.6 + (/逼抢|压制|对抗|绞杀/.test(st) ? 0.6 : 0) + (dby ? 0.8 : 0)) * rc); /* 德比火药味重：黄牌多、直接红牌机会翻倍 */
      const ms = []; for (let i = 0; i < yc; i++) ms.push(5 + Math.floor(rnd() * 88));
      if (rnd() < (dby ? 0.06 : 0.035) * rc * RED_K) ms.push(-(10 + Math.floor(rnd() * 80)));
      ms.sort((x, y) => Math.abs(x) - Math.abs(y));
      const used = {};
      const mustS = new Set((opt.ctx && opt.ctx[side] && opt.ctx[side].must) || []);
      ms.forEach(mm => {
        const m = Math.abs(mm); let on = onAt(side, m); if (mustS.size) on = on.filter(x => !mustS.has(x.name) || (mm > 0 && !used[x.name])); if (!on.length) return;
        let p = carder(on, dby); if (mm > 0 && used[p.name] === 1 && rnd() < Y2_AVOID) { const q = carder(on, dby); if (!used[q.name]) p = q; } /* 吃过黄牌的球员会收着踢：第二张黄牌少一些 */
        if (mm < 0) { events.push({ m, type: 'red', side, team: t, player: p.name, straight: 1, txt: `${p.name} 背后铲抢，直接红牌！` }); p.sent = m; p.off = Math.min(p.off, m); return; }
        used[p.name] = (used[p.name] || 0) + 1;
        if (used[p.name] === 2) { events.push({ m, type: 'red', side, team: t, player: p.name, txt: `${p.name} 两黄变一红，被罚下场` }); p.sent = m; p.off = Math.min(p.off, m); }
        else if (used[p.name] < 2) events.push({ m, type: 'yellow', side, team: t, player: p.name, txt: `${p.name} 战术犯规，吃到黄牌` });
      });
    });
    // 被罚下的球员如果原本计划被换下，那次换人取消
    ['h', 'a'].forEach(side => {
      /* 换人取消：原本要上场的替补连同他的牌、之后换下他的人一起取消（以前没上场的人会留下黄牌记录） */
      const cancel = ev => { const i = events.indexOf(ev); if (i >= 0) events.splice(i, 1); const sb = squad[side].find(y => y.name === ev.player && !y.start); if (!sb) return; squad[side].splice(squad[side].indexOf(sb), 1);
        for (let k = events.length - 1; k >= 0; k--) { const e = events[k]; if (e.side === side && e.player === ev.player && (e.type === 'yellow' || e.type === 'red')) events.splice(k, 1); }
        const nx = events.find(e => e.type === 'sub' && e.side === side && e.out === ev.player); if (nx) cancel(nx); };
      squad[side].slice().forEach(x => { if (!x.sent || !squad[side].includes(x)) return; const ev = events.find(e => e.type === 'sub' && e.side === side && e.out === x.name && e.m > x.sent); if (ev) cancel(ev); });
    });
    const onPitch = (side, m) => squad[side].filter(x => x.on <= m && x.off > m);
    // 进球（含点球）
    const addGoals = (side, n) => {
      for (let i = 0; i < n; i++) {
        let m = minute(); if (m === 45 && rnd() < 0.4) m = 45.1; if (m === 90 && rnd() < 0.6) m = 90 + 1 + Math.floor(rnd() * 5);
        const on = onPitch(side, Math.min(m, 89.9)); if (!on.length) continue;
        const pen = rnd() < 0.07 * (refHook ? ((refHook(T.h, T.a) || {}).p || 1) : 1);
        const sc = pen ? penTaker(on) : goalScorer(on, T[side]), as = pen ? null : assister(on, sc, T[side]);
        events.push({ m, type: 'goal', side, team: T[side], player: sc.name, assist: as ? as.name : null, pen: pen ? 1 : 0, txt: pen ? PEN_TXT[Math.floor(rnd() * PEN_TXT.length)](sc.name) : GOAL_TXT[Math.floor(rnd() * GOAL_TXT.length)](sc.name, as && as.name) });
        // 精力太低的后防球员容易失误丢球
        const cs = side === 'h' ? 'a' : 'h', ce = opt.ctx && opt.ctx[cs] && opt.ctx[cs].energy;
        if (ce && !pen) { const tired = onPitch(cs, Math.min(m, 89.9)).filter(x => (x.line === 'DF' || x.line === 'GK' || /DM/.test(x.slot)) && ce[x.name] != null && ce[x.name] < 66);
          const pe = Math.min(0.35, tired.reduce((a, x) => a + (66 - ce[x.name]) * 0.008, 0));
          if (tired.length && rnd() < pe) { const w = tired.slice().sort((a, b) => ce[a.name] - ce[b.name])[0]; events.push({ m: m - 0.01, type: 'err', side: cs, team: T[cs], player: w.name, txt: `${w.name} 体能下降，出现失误送给对手机会` }); } }
      }
    };
    const pmiss = { h: [], a: [] }, FX = opt.fixed;
    if (FX) { /* 物理模拟踢出来的结果：进球、罚丢点球都按场上发生的写入 */
      const known = (side, n) => squad[side].some(x => x.name === n);
      FX.goals.forEach(g => { if (!known(g.side, g.player)) return; const as = g.assist && known(g.side, g.assist) ? g.assist : null; events.push({ m: g.m, type: 'goal', side: g.side, team: T[g.side], player: g.player, assist: as, pen: g.pen ? 1 : 0, txt: g.pen ? PEN_TXT[Math.floor(rnd() * PEN_TXT.length)](g.player) : g.kind === 'fk' ? `${g.player} 直接任意球破门！皮球绕过人墙直挂死角` : g.kind === 'hdr' ? `${g.player}${as ? ' 接 ' + as + ' 的传中' : ''}头球破门！` : GOAL_TXT[Math.floor(rnd() * GOAL_TXT.length)](g.player, as) }); });
      (FX.pmiss || []).forEach(x => { if (!known(x.side, x.player)) return; const og = onPitch(x.side === 'h' ? 'a' : 'h', Math.min(x.m, 89.9)).find(y => y.line === 'GK'); events.push({ m: x.m, type: 'pmiss', side: x.side, team: T[x.side], player: x.player, saved: x.saved ? 1 : 0, txt: x.saved ? PMISS_TXT[0](x.player, og && og.name) : PMISS_TXT[1](x.player) }); pmiss[x.side].push([x.player, !!x.saved]); });
    } else addGoals('h', hg), addGoals('a', ag);
    // 罚丢的点球
    ['h', 'a'].forEach(side => {
      if (FX) return; let pf = 1, ps = 0; if (subHook) { try { const o0 = onPitch(side, 45), t0 = o0.length ? penTaker(o0) : null, g0 = onPitch(side === 'h' ? 'a' : 'h', 45).find(x => x.line === 'GK'), b = t0 && t0.p ? subHook(t0.p) : null, gb = g0 && g0.p ? subHook(g0.p) : null;
        if (b && b.点球 != null) pf = Math.max(0.5, Math.min(1.7, 1 + (78 - b.点球) / 35 + (gb && gb.扑点球 != null ? (gb.扑点球 - 68) / 50 : 0))); if (gb && gb.扑点球 != null) ps = Math.max(-0.15, Math.min(0.15, (gb.扑点球 - 68) / 150)); } catch (e) { } } /* 罚丢点球的几率：主罚的点球细项越高越少罚丢，对方门将扑点球越好越多 */
      if (rnd() >= 0.032 * pf) return;
      const m = minute(), on = onPitch(side, m); if (!on.length) return;
      const tk = penTaker(on), saved = rnd() < 0.62 + ps;
      const og = onPitch(side === 'h' ? 'a' : 'h', m).find(x => x.line === 'GK');
      const txt = saved ? PMISS_TXT[0](tk.name, og && og.name) : PMISS_TXT[1 + Math.floor(rnd() * 2)](tk.name);
      events.push({ m, type: 'pmiss', side, team: T[side], player: tk.name, saved: saved ? 1 : 0, txt });
      pmiss[side].push([tk.name, saved]);
    });
    // 机会
    const chances = FX ? 0 : 2 + Math.floor(rnd() * 4);
    for (let i = 0; i < chances; i++) {
      const side = rnd() < e.lh / (e.lh + e.la) ? 'h' : 'a', m = minute();
      const on = onPitch(side, m); if (!on.length) continue;
      const s = goalScorer(on);
      events.push({ m, type: 'chance', side, team: T[side], player: s.name, txt: CHANCE_TXT[Math.floor(rnd() * CHANCE_TXT.length)](s.name) });
    }
    events.sort((a, b) => a.m - b.m);
    hg = events.filter(ev => ev.type === 'goal' && ev.side === 'h').length; ag = events.filter(ev => ev.type === 'goal' && ev.side === 'a').length;
    // 统计
    const share = e.H.ctl * (opt.neutral ? 1 : 1.03) / (e.H.ctl + e.A.ctl);
    let poss = Math.round(50 + (share - 0.5) * 420 + gauss() * 4);
    const styleAdj = s => /控球/.test(s) ? 4 : /摆大巴|反击|防守/.test(s) ? -4 : 0;
    poss += styleAdj(TEAMS_DATA[home].style) - styleAdj(TEAMS_DATA[away].style);
    poss = Math.max(28, Math.min(72, poss)); if (FX && FX.poss) poss = FX.poss;
    const savedPens = side => pmiss[side].filter(x => x[1]).length;
    const shots = (lam, g, side) => Math.max(g + 1 + pmiss[side].length, Math.round(lam * 4.2 + gauss() * 2.5 + 6));
    const hs = FX ? Math.max(hg, FX.shots[0]) : shots(e.lh, hg, 'h'), as = FX ? Math.max(ag, FX.shots[1]) : shots(e.la, ag, 'a');
    const ot = (s, g, side) => Math.max(g + savedPens(side), Math.min(s, Math.round(s * (0.36 + rnd() * 0.14))));
    const stats = {
      poss: [poss, 100 - poss], shots: [hs, as], onTarget: FX ? [Math.min(hs, Math.max(hg, FX.ot[0])), Math.min(as, Math.max(ag, FX.ot[1]))] : [ot(hs, hg, 'h'), ot(as, ag, 'a')],
      corners: FX ? FX.corners.slice() : [Math.round(hs * 0.38 + rnd() * 3), Math.round(as * 0.38 + rnd() * 3)],
      xg: FX && FX.xg ? FX.xg.slice() : [+(e.lh * fh * 0.92).toFixed(2), +(e.la * fa * 0.92).toFixed(2)],
    };
    // ---------- 球员个人数据 ----------
    const players = {};
    [['h', 0, 1], ['a', 1, 0]].forEach(([side, i, o]) => {
      const R = squad[side], t = T[side];
      const idx = n => R.findIndex(s => s.name === n);
      const rows = sideStats(R.map(s => ({ slot: s.slot, line: s.line, r: s.rating, attr: s.p && s.p.attributes, min: Math.max(1, Math.min(90, s.off) - s.on), start: s.start ? 1 : 0 })), {
        goals: events.filter(ev => ev.type === 'goal' && ev.side === side).map(ev => [idx(ev.player), ev.assist ? idx(ev.assist) : -1, ev.pen]),
        pmiss: pmiss[side].map(([n, sv]) => [idx(n), sv]),
        cards: events.filter(ev => (ev.type === 'yellow' || ev.type === 'red') && ev.side === side).map(ev => [idx(ev.player), ev.type === 'red' ? 1 : 0, ev.m]),
        shots: stats.shots[i], ot: stats.onTarget[i], oppOt: stats.onTarget[o], gf: side === 'h' ? hg : ag, ga: side === 'h' ? ag : hg, poss: stats.poss[i],
        press: /防守|逼抢|压制|摆大巴|对抗/.test(TEAMS_DATA[t].style || ''),
      });
      players[side] = rows.map((r, k) => ({ ...r, name: R[k].name, slot: R[k].slot, uid: (R[k].p && R[k].p.uid) || '' })); /* 球员 ID 跟着比赛记录走 */
      if (rateHook) players[side].forEach(p => { const b = rateHook(t, p.name, p); if (b) p.r = +Math.max(4.5, Math.min(10, p.r + b)).toFixed(1); }); /* 内定得奖的球员：表现评分 */
    });
    const sum = (k, f) => players[k].reduce((a, r) => a + r[f], 0);
    stats.tackles = [sum('h', 'tk'), sum('a', 'tk')];
    stats.saves = [sum('h', 'sv'), sum('a', 'sv')];
    stats.interceptions = [sum('h', 'int'), sum('a', 'int')];
    stats.keyPasses = [sum('h', 'kp'), sum('a', 'kp')];
    stats.passes = [sum('h', 'ps'), sum('a', 'ps')];
    stats.passesOk = [sum('h', 'pc'), sum('a', 'pc')];
    const all = [...players.h.map(r => ({ ...r, team: home })), ...players.a.map(r => ({ ...r, team: away }))].filter(r => r.min >= 20);
    const motm = all.sort((a, b) => b.r - a.r)[0];
    return { home, away, hg, ag, events, stats, players, lineups: { h: L.h, a: L.a }, motm: { team: motm.team, name: motm.name, r: motm.r }, cond: { h: e.ch, a: e.ca }, opt: { weather: opt.weather, slot: opt.slot } };
  }

  // ---------- 赛程（双循环） ----------
  function fixtures(teams) {
    const t = teams.slice(); const n = t.length; const rounds = [];
    const arr = t.slice(1);
    for (let r = 0; r < n - 1; r++) {
      const ring = [t[0], ...arr];
      const ms = [];
      for (let i = 0; i < n / 2; i++) {
        const a = ring[i], b = ring[n - 1 - i];
        /* 固定那队每轮换主客；其余对阵按位置奇偶定主客，转圈后每队主客场自然交替（最多连续 3 场同一边，原来会连踢半季主场） */
        const home = i === 0 ? r % 2 === 0 : i % 2 === 1;
        ms.push(home ? { h: a, a: b } : { h: b, a: a });
      }
      rounds.push(ms);
      arr.unshift(arr.pop());
    }
    const second = rounds.map(ms => ms.map(m => ({ h: m.a, a: m.h })));
    return rounds.concat(second);
  }

  function randomConditions() { return { weather: pick(WEATHERS, [5, 3, 2]), slot: pick(SLOTS, [1, 1.5, 2, 3, 3, 4, 1, 0.5]) }; }

  function clearCache() { Object.keys(lineupCache).forEach(k => delete lineupCache[k]); Object.keys(strengthCache).forEach(k => delete strengthCache[k]); }
  // 用固定种子跑一段（杯赛球员数据要可重现）
  function withSeed(sd, fn) { const old = seed; seed = sd; try { return fn(); } finally { seed = old; } }
  return { tune, withSeed, setSubHook, setTeamMod, setInjHook, setRefHook, setScoreHook, setPickHook, setRateHook, setTeamAdj, clearCache, roleOf, ROLE_ZH, matchRating, sideStats, lineup, pickXI, strengthOf, fitCost, subCost, setHomeBoost, setDerby, isDerby, setHot, strength, condition, expected, probabilities, simulate, quickScore, fixtures, randomConditions, WEATHERS, SLOTS, LINE, clean };
})();
if (typeof module !== 'undefined') module.exports = ENGINE;

return ENGINE; }
const ENGINE = mkEngine(TEAMS_DATA, PLAYER_DATABASE, HISTORY); /* 引擎做成工厂：外赛区逐场模拟另开一份（Web Worker 里），不碰威超的资料 */
