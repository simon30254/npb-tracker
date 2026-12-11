/**
 * NPB 資料站的靜態產生器。node scripts/build.mjs → dist/
 * ============================================================================
 * **這個站刻意不做 SPA。** 旅外站是 React + 預渲染的雙份輸出,那套的代價是同一塊
 * 版面要在 prerender.mjs 與 App.jsx 各寫一次,兩邊一走鐘就會在掛載瞬間跳版 ——
 * 那個站的註解裡記了好幾次。這裡 v1 的互動只有「切一軍/二軍」與「表格排序」,
 * 用幾十行原生 JS 就夠,不值得為它背一套 hydration。真的需要再長出來。
 *
 * 輸出(v1,共 15 頁):
 *   /                 兩聯盟戰績 + 各榜前五 + 12 隊入口
 *   /leaders/         22 份個人排行榜完整前十
 *   /team/{code}/     該隊名單與一軍/二軍 打擊、投手成績表
 *   /sitemap.xml /robots.txt
 *
 * 球員名一律照 npb.jp 原文,不自行音譯(見 scripts/fetch_league.py 檔頭)。
 */
import { mkdirSync, writeFileSync, readFileSync, cpSync, existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const ORIGIN = process.env.SITE_ORIGIN || "https://npb.clutchgtime.com";
const BASE = process.env.BASE_PATH || "/";

const league = JSON.parse(readFileSync(join(ROOT, "public/data/league.json"), "utf8"));
const standings = JSON.parse(readFileSync(join(ROOT, "public/data/standings.json"), "utf8"));
const SEASON = standings.season;
const LG = { c: "中央聯盟", p: "太平洋聯盟" };

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const pages = [];

function page({ path, title, desc, body, h1 }) {
  const url = ORIGIN + (path === "/" ? "/" : path);
  pages.push(path);
  const html = `<!doctype html>
<html lang="zh-Hant-TW">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${esc(url)}">
<link rel="stylesheet" href="${BASE}site.css">
</head>
<body>
<header class="top">
  <a class="brand" href="${BASE}">日職資料庫</a>
  <nav><a href="${BASE}">戰績</a><a href="${BASE}leaders/">個人排行</a></nav>
</header>
<main>
<h1>${esc(h1 || title)}</h1>
${body}
</main>
<footer>
  <p>資料來源:日本野球機構(npb.jp)官方成績頁,${esc(SEASON)} 球季,擷取於 ${esc((league.fetched_at || "").slice(0, 10))}。</p>
  <p>球員姓名照 npb.jp 原文顯示(日文漢字或片假名),未查證到通用中文譯名的一律不自行音譯。</p>
</footer>
<script src="${BASE}site.js" defer></script>
</body>
</html>
`;
  const out = join(DIST, path === "/" ? "index.html" : join(path, "index.html"));
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, html);
}

// ---------------------------------------------------------------------------
// 表格
// ---------------------------------------------------------------------------
// 第三個值 = 第一次點這一欄要用升冪(數字小的在前)。防禦率、被安打、三振(打者)
// 這些是「越小越好」的欄位,預設給降冪的話第一次點會把最爛的排到最前面,每次都要
// 再點一下 —— 這種小事做對了讀者不會注意到,做錯了每個人都要多點一下。
const BAT_COLS = [
  ["g", "出賽"], ["pa", "打席"], ["ab", "打數"], ["h", "安打"], ["hr", "全壘打"],
  ["rbi", "打點"], ["r", "得分"], ["sb", "盜壘"], ["bb", "四壞"], ["so", "三振", true],
  ["avg", "打擊率"], ["obp", "上壘率"], ["slg", "長打率"], ["ops", "OPS"],
];
const PIT_COLS = [
  ["g", "登板"], ["w", "勝"], ["l", "敗", true], ["sv", "救援"], ["hld", "中繼"],
  ["ip", "投球局數"], ["h", "被安打", true], ["hr", "被全壘打", true], ["so", "三振"],
  ["bb", "四壞", true], ["era", "防禦率", true],
];

/** 數字欄空的時候給「—」而不是 0 —— 0 是一個斷言,而我們其實是沒有這個欄位
 *  (二軍成績頁就沒有中繼欄,旅外站 season_pitching 的註解記過這件事)。 */
const cell = (v) => (v === null || v === undefined || v === "" ? "—" : esc(v));

function statTable(rows, cols, kind) {
  if (!rows.length) return "";
  // 投手表不放「位置」欄 —— 整欄都是「投手」,只是在每一列重複同一個詞。
  // 打擊表要放,因為投手也會出現在打擊表上(央聯沒有 DH),那時位置是有資訊的。
  const withPos = kind !== "pitching";
  return `<div class="tw"><table class="stat" data-sortable>
<thead><tr><th class="sticky-l">選手</th>${withPos ? "<th>位置</th>" : ""}${cols.map(([k, n, asc]) => `<th data-k="${k}"${asc ? ' data-asc="1"' : ""}>${esc(n)}</th>`).join("")}</tr></thead>
<tbody>${rows.map(({ p, s }) => `<tr>
<th class="sticky-l">${esc(p.name_ja)}${p.reg === "育成" ? '<span class="dev">育成</span>' : ""}<span class="no">#${esc(p.no)}</span></th>
${withPos ? `<td>${esc(p.pos || "")}</td>` : ""}
${cols.map(([k]) => `<td class="n">${cell(s[k])}</td>`).join("")}
</tr>`).join("")}</tbody></table></div>`;
}

// ---------------------------------------------------------------------------
// 首頁
// ---------------------------------------------------------------------------
function standingsTable(lg) {
  return `<table class="std"><thead><tr><th>球隊</th><th>勝</th><th>敗</th><th>和</th><th>勝率</th><th>勝差</th></tr></thead>
<tbody>${lg.teams.map((t, i) => {
    const def = league.teams.find((x) => x.zh === t.team);
    const name = def ? `<a href="${BASE}team/${def.code}/">${esc(t.team)}</a>` : esc(t.team);
    return `<tr><th class="t">${i + 1}. ${name}</th><td class="n">${t.w}</td><td class="n">${t.l}</td><td class="n">${t.t}</td><td class="n">${esc(t.pct)}</td><td class="n">${esc(t.gb)}</td></tr>`;
  }).join("")}</tbody></table>`;
}

function leaderCard(cat, n) {
  const rows = cat.rows.slice(0, n);
  if (!rows.length) return "";
  return `<div class="lcard"><h3>${esc(cat.name)}</h3><ol>${rows.map((r) =>
    `<li><span class="lv">${esc(r.value)}</span> ${esc(r.name)}<span class="lt">${esc(r.team)}</span></li>`).join("")}</ol></div>`;
}

function home() {
  const body = standings.leagues.map((lg) => `<section>
<h2>${esc(lg.name)}　${SEASON} 年戰績${standings.final ? "(例行賽已結束)" : ""}</h2>
${standingsTable(lg)}
<h3 class="sub">個人排行(前五)</h3>
<div class="lgrid">${lg.leaders.map((c) => leaderCard(c, 5)).join("")}</div>
<p class="more"><a href="${BASE}leaders/">看完整前十 →</a></p>
</section>`).join("") + `<section>
<h2>12 球團成績</h2>
<div class="tgrid">${league.teams.map((t) => `<a class="tcard" href="${BASE}team/${t.code}/">
<span class="tz">${esc(t.zh)}</span><span class="tm">${esc(LG[t.league])}・${t.players.length} 人</span></a>`).join("")}</div>
</section>`;
  page({
    path: "/",
    title: `日本職棒 ${SEASON} 年戰績與個人成績｜日職資料庫`,
    h1: `日本職棒 ${SEASON} 年`,
    desc: `${SEASON} 年日本職棒中央聯盟、太平洋聯盟完整戰績表與打擊、投手個人排行,以及 12 球團 ${league.teams.reduce((a, t) => a + t.players.length, 0)} 位選手的一軍、二軍季賽成績。資料取自 npb.jp 官方成績頁。`,
    body,
  });
}

// ---------------------------------------------------------------------------
// 排行榜頁
// ---------------------------------------------------------------------------
function leaders() {
  const body = standings.leagues.map((lg) => `<section>
<h2>${esc(lg.name)}</h2>
<div class="lgrid wide">${lg.leaders.map((c) => leaderCard(c, 10)).join("")}</div>
</section>`).join("") + `<p class="note">率類(打擊率、上壘率、防禦率)只列達規定打席/投球局數者,依 npb.jp 官方排行頁。</p>`;
  page({
    path: "/leaders/",
    title: `${SEASON} 年日職個人排行榜:打擊率、全壘打、防禦率｜日職資料庫`,
    h1: `${SEASON} 年個人排行榜`,
    desc: `${SEASON} 年日本職棒兩聯盟各項個人排行前十:打擊率、全壘打、打點、安打、盜壘、上壘率、防禦率、勝投、三振、救援成功、中繼成功點。`,
    body,
  });
}

// ---------------------------------------------------------------------------
// 球隊頁
// ---------------------------------------------------------------------------
const POS_ORDER = ["投手", "捕手", "内野手", "外野手", ""];

function teamPage(t) {
  const st = standings.leagues.flatMap((l) => l.teams).find((x) => x.team === t.zh);
  const rank = (() => {
    for (const l of standings.leagues) {
      const i = l.teams.findIndex((x) => x.team === t.zh);
      if (i >= 0) return `${l.name}第 ${i + 1} 名`;
    }
    return "";
  })();
  const pick = (level, grp) => t.players
    .filter((p) => p.stats?.[level]?.[grp])
    .map((p) => ({ p, s: p.stats[level][grp] }))
    // 打者按打席、投手按登板排;0 打席的投手(央聯沒有 DH,投手也會列在打擊表上)
    // 一律排到最後,不要讓一整排 0 擋在前面
    .sort((a, b) => (grp === "hitting" ? (b.s.pa || 0) - (a.s.pa || 0) : (b.s.g || 0) - (a.s.g || 0)));

  const blocks = [];
  for (const level of ["一軍", "二軍"]) {
    const bat = pick(level, "hitting").filter(({ s }) => (s.pa || 0) > 0);
    const pit = pick(level, "pitching");
    if (!bat.length && !pit.length) continue;
    blocks.push(`<section class="lvl" id="lv${blocks.length}" data-level="${esc(level)}">
<h2>${esc(level)}　${SEASON} 年成績</h2>
${pit.length ? `<h3>投手(${pit.length} 人)</h3>${statTable(pit, PIT_COLS, "pitching")}` : ""}
${bat.length ? `<h3>打擊(${bat.length} 人,只列有打席者)</h3>${statTable(bat, BAT_COLS, "hitting")}` : ""}
</section>`);
  }

  const roster = POS_ORDER.map((pos) => {
    const ps = t.players.filter((p) => (p.pos || "") === pos);
    if (!ps.length) return "";
    return `<div class="rgrp"><h3>${esc(pos || "其他")}(${ps.length})</h3><ul class="rlist">${ps.map((p) =>
      `<li><span class="no">#${esc(p.no)}</span>${esc(p.name_ja)}${p.reg === "育成" ? '<span class="dev">育成</span>' : ""}` +
      `<span class="meta">${p.age ? `${p.age} 歲・` : ""}${esc(p.throws)}投${esc(p.bats)}打${p.ht ? `・${p.ht}cm` : ""}</span></li>`).join("")}</ul></div>`;
  }).join("");

  const dev = t.players.filter((p) => p.reg === "育成").length;
  page({
    path: `/team/${t.code}/`,
    title: `${t.zh} ${SEASON} 年成績與選手名單｜日職資料庫`,
    h1: `${t.zh}`,
    desc: `${t.zh}(${t.ja})${SEASON} 年${st ? `戰績 ${st.w} 勝 ${st.l} 敗 ${st.t} 和、${rank}` : ""}。選手 ${t.players.length} 人(育成 ${dev} 人)的一軍與二軍打擊、投手個人成績。`,
    body: `<p class="lead">${esc(t.ja)}・${esc(LG[t.league])}${st ? `　${SEASON} 年 <b>${st.w} 勝 ${st.l} 敗 ${st.t} 和</b>(勝率 ${esc(st.pct)}、${esc(rank)})` : ""}</p>
<nav class="jump">${blocks.map((_, i) => `<a href="#lv${i}">${["一軍", "二軍"][i]}成績</a>`).join("")}<a href="#roster">選手名單</a></nav>
${blocks.join("")}
<section id="roster"><h2>選手名單(${t.players.length} 人,育成 ${dev} 人)</h2>${roster}</section>`,
  });
}

// ---------------------------------------------------------------------------
function main() {
  if (existsSync(DIST)) rmSync(DIST, { recursive: true });
  mkdirSync(DIST, { recursive: true });
  cpSync(join(ROOT, "src/site.css"), join(DIST, "site.css"));
  cpSync(join(ROOT, "src/site.js"), join(DIST, "site.js"));

  home();
  leaders();
  for (const t of league.teams) teamPage(t);

  const urls = pages.map((p) => `  <url><loc>${ORIGIN}${p}</loc></url>`).join("\n");
  writeFileSync(join(DIST, "sitemap.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
  writeFileSync(join(DIST, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap.xml\n`);

  const players = league.teams.reduce((a, t) => a + t.players.length, 0);
  console.log(`產生 ${pages.length} 頁(首頁 + 排行 + ${league.teams.length} 隊)、${players} 位選手、sitemap ${pages.length} 筆`);
}

main();
