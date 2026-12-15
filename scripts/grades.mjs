/**
 * 20-80 評分(本站自算)
 * ======================
 * 球探報告上那種 50/40/60 的數字。**真正的球探評分是人看出來的未來潛力**(工具、
 * 身體、年齡曲線),而這裡算的是**已發生成績在這個層級裡的相對位置** —— 兩件事
 * 不一樣,頁面上一定要標明「本站依聯盟分布計算,非球探目測」。
 * 誠實標示反而是差異化:別人給一個不知道怎麼來的數字,我們給算式與樣本數。
 *
 *   評分 = 50 + 10 × z 分數,取 5 分級距,夾在 20–80
 *   常模 = 當季該層級的實際分布(一軍與二軍各算各的 —— 二軍的 50 分
 *          跟一軍的不是同一件事,混在一起算等於把兩個聯盟當成一個)
 *
 * 作法與姊妹站 players.clutchgtime.com 的 fetch_grades.py 同一套,
 * 五個項目的定義也刻意一樣 —— 同一個人在兩個站看到不同的評分會很難解釋。
 * 差別只有一個:那邊要打 MLB 的 API 才拿得到常模,這邊 league.json 裡
 * 1083 位選手的成績本來就在手上,不需要連網。
 *
 * 兩個刻意的設計(沿用姊妹站):
 * - **用率值不用累積量**:全壘打「支數」會讓出賽少的人被不公平低估
 * - **接觸與控球取負號**:三振率、四壞率越低越好,z 分數要反向
 *
 * 門檻是查出來的,不是抄的(2026 年 league.json 的實際分布):
 *   一軍  常模 300 打席(87 人)/ 150 出局數(100 人)
 *   二軍  常模 200 打席(89 人)/ 120 出局數(105 人)
 *         —— 二軍打滿 300 打席的只有 27 人,不夠算一個可信的標準差
 *   評分門檻(被評分的人自己要有樣本)一軍 100 打席 / 60 出局數,
 *         二軍 80 打席 / 45 出局數。樣本不足就不給分,寧可少一格。
 */

// npb.jp 的寫法:投球回「56.2」= 56⅔、「+」= 出場但沒抓到出局數;
// 防禦率「----」= 無法計算。直接 Number() 會得到 NaN,一路傳染到評分。
const outsOf = (ip) => {
  const [a, b = "0"] = String(ip ?? "0").replace("+", "0").split(".");
  return (Number(a) || 0) * 3 + (Number(b) || 0);
};
// **空字串不是 0。** npb.jp 不公布 WHIP,league.json 裡那一欄是 "",
// 而 Number("") 是 0 —— 第一版因此讓常模裡 100 位投手的「整體」全部等於 0,
// 標準差 0,所有人拿到 50 分。一張每個人都 50 分的表看起來只是沒用,
// 不會有人發現它其實壞了,所以這裡寧可嚴格:空的就是 null。
const num = (v) => {
  if (v === null || v === undefined) return null;
  const t = String(v).trim();
  if (!t || t === "-" || t === "----") return null;
  const n = Number(t.replace(/^\./, "0."));
  return Number.isFinite(n) ? n : null;
};

/** WHIP 要自己算(npb.jp 沒這一欄):(被安打 + 四壞) ÷ 投球局數。 */
const whipOf = (s, outs) => {
  const h = num(s.h), bb = num(s.bb);
  if (h === null || bb === null || !outs) return null;
  return (h + bb) / (outs / 3);
};

const LEVEL_MIN = { 一軍: [300, 150], 二軍: [200, 120] };   // 常模門檻
const LEVEL_GRADE = { 一軍: [100, 60], 二軍: [80, 45] };     // 評分門檻

/** 打者的五個項目。全部是率值 —— 用累積量會讓出賽少的人被低估。 */
function batTools(s) {
  const pa = num(s.pa) || 0;
  const avg = num(s.avg), slg = num(s.slg), ops = num(s.ops);
  const bb = num(s.bb), so = num(s.so);
  if (pa < 1 || [avg, slg, ops, bb, so].some((x) => x === null)) return null;
  return { 打擊: avg, 力量: slg - avg, 選球: bb / pa, 接觸: -so / pa, 整體: ops };
}

/** 投手的五個項目。控球與被長打取負號(越低越好)。 */
function pitTools(s) {
  const o = outsOf(s.ip);
  const so = num(s.so), bb = num(s.bb), era = num(s.era);
  const whip = num(s.whip) ?? whipOf(s, o);
  if (o < 1 || [so, bb, era, whip].some((x) => x === null || x === undefined)) return null;
  const ip = o / 3;
  return {
    三振: (so * 9) / ip, 控球: -(bb * 9) / ip, 壓制: -era,
    被長打: -((num(s.hr) || 0) * 9) / ip, 整體: -whip,
  };
}

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const pstdev = (a) => {
  const m = mean(a);
  return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length) || 1e-9;
};
const grade = (v, nm) => Math.max(20, Math.min(80, Math.round((50 + 10 * ((v - nm.mean) / nm.sd)) / 5) * 5));

/**
 * league.json → Map(選手 id → { 一軍/二軍: { grades, n, sample, unit } })
 * 不連網、不寫檔,build 的時候現算。
 */
export function buildGrades(league) {
  const rows = { 一軍: { hitting: [], pitching: [] }, 二軍: { hitting: [], pitching: [] } };
  const all = [];
  for (const t of league.teams) for (const p of t.players) all.push(p);

  // ① 先用「接近固定班底」的出賽量篩出常模。
  //    20-80 的 50 分慣例上指的是該層級的平均先發/固定班底,不是把所有
  //    上過場的人混在一起 —— 混在一起算,50 分會掉到一個沒有人在乎的位置。
  for (const p of all) {
    for (const lv of ["一軍", "二軍"]) {
      const st = (p.stats || {})[lv];
      if (!st) continue;
      const [minPa, minOuts] = LEVEL_MIN[lv];
      if (st.hitting && (num(st.hitting.pa) || 0) >= minPa) {
        const t = batTools(st.hitting);
        if (t) rows[lv].hitting.push(t);
      }
      if (st.pitching && outsOf(st.pitching.ip) >= minOuts) {
        const t = pitTools(st.pitching);
        if (t) rows[lv].pitching.push(t);
      }
    }
  }
  const norms = {};
  for (const lv of ["一軍", "二軍"]) {
    norms[lv] = {};
    for (const grp of ["hitting", "pitching"]) {
      const rs = rows[lv][grp];
      // 樣本太小算出來的標準差不可信,整個層級就不給分
      if (rs.length < 30) { norms[lv][grp] = null; continue; }
      const nm = {};
      for (const k of Object.keys(rs[0])) {
        const vals = rs.map((r) => r[k]);
        nm[k] = { mean: mean(vals), sd: pstdev(vals) };
      }
      nm._n = rs.length;
      norms[lv][grp] = nm;
    }
  }

  // ② 再對每個人評分。自己的樣本也要夠 —— 只篩常模不篩球員的話,
  //    一軍打十個打席的人可以拿到「力量 80」,那種數字會讓整張表失去可信度。
  const out = new Map();
  for (const p of all) {
    for (const lv of ["一軍", "二軍"]) {
      const st = (p.stats || {})[lv];
      if (!st) continue;
      const isP = p.pos === "投手";
      const grp = isP ? "pitching" : "hitting";
      const s = st[grp];
      if (!s) continue;
      const [gPa, gOuts] = LEVEL_GRADE[lv];
      const sample = isP ? outsOf(s.ip) : (num(s.pa) || 0);
      if (sample < (isP ? gOuts : gPa)) continue;
      const nm = norms[lv][grp];
      if (!nm) continue;
      const tools = isP ? pitTools(s) : batTools(s);
      if (!tools) continue;
      const g = {};
      for (const [k, v] of Object.entries(tools)) if (nm[k]) g[k] = grade(v, nm[k]);
      if (!Object.keys(g).length) continue;
      if (!out.has(p.id)) out.set(p.id, {});
      out.get(p.id)[lv] = {
        grades: g, n: nm._n,
        sample: isP ? `${Math.floor(sample / 3)}${sample % 3 ? `.${sample % 3}` : ""}` : String(sample),
        unit: isP ? "局" : "打席",
      };
    }
  }
  return { grades: out, norms };
}
