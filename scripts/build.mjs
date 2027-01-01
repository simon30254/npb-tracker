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
import { mkdirSync, writeFileSync, readFileSync, readdirSync, cpSync, existsSync, rmSync } from "node:fs";
import { buildGrades } from "./grades.mjs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const ORIGIN = process.env.SITE_ORIGIN || "https://npb.clutchgtime.com";
const BASE = process.env.BASE_PATH || "/";

const kanji = JSON.parse(readFileSync(join(ROOT, "scripts/kanji_zh.json"), "utf8"));
// 姊妹站的旅日台灣球員(scripts/fetch_tw_players.py 每天更新)。缺檔也要建得起來。
const SISTER = "https://players.clutchgtime.com";
// 公式戦賽程(scripts/fetch_schedule.py)。季外抓到的是下一個球季 —— 那正是
// 這段時間有人在查的東西。缺檔就不建賽程頁,其餘照常。
const SCHED = existsSync(join(ROOT, "public/data/schedule.json"))
  ? JSON.parse(readFileSync(join(ROOT, "public/data/schedule.json"), "utf8"))
  : null;

// 生涯通算(scripts/fetch_career.py,npb.jp 個人年度別成績)。**只有一軍**;
// 二軍仍由 history.json 負責。缺檔就退回原本的「本站收錄範圍合計」。
const CAREER = existsSync(join(ROOT, "public/data/career.json"))
  ? JSON.parse(readFileSync(join(ROOT, "public/data/career.json"), "utf8")).players || {}
  : {};
// 年度別成績 1939–2026(scripts/fetch_yearly.py,npb.jp 年度別成績頁)。
// 一頁包含那一年那個聯盟的勝敗表、球團打擊/投手、表彰、個人打擊/投手前十。
// 欄名與值都照日文原樣存,對照成中文是這裡的事(見 YJ_COL)。
const YEARLY = existsSync(join(ROOT, "public/data/yearly.json"))
  ? JSON.parse(readFileSync(join(ROOT, "public/data/yearly.json"), "utf8")).seasons || {}
  : {};
// 本站收錄的全部球季(1945 戰時停賽,官方也沒有那一年)
const ALL_SEASONS = Object.keys(YEARLY).map(Number).sort((a, b) => b - a);

// 球團合計成績(scripts/fetch_team_stats.py,npb.jp チーム打撃/投手/守備成績)。
// rank 是**官方頁的列序**,不是本站重排的。缺檔就不畫合計,其餘照常。
const TEAMST = existsSync(join(ROOT, "public/data/team_stats.json"))
  ? JSON.parse(readFileSync(join(ROOT, "public/data/team_stats.json"), "utf8"))
  : null;
const TEAMST_BY_CODE = (TEAMST && TEAMST.teams) || {};

// 個人守備成績(scripts/fetch_fielding.py,npb.jp 個人守備成績頁)。
// **只有當季**,而且是「實際守過的位置」不是登録守位 —— 同一個人會有好幾列。
// 缺檔就不畫守備表,其餘照常。
const FIELD = existsSync(join(ROOT, "public/data/fielding.json"))
  ? JSON.parse(readFileSync(join(ROOT, "public/data/fielding.json"), "utf8"))
  : null;
const FIELD_BY_ID = (FIELD && FIELD.players) || {};

// 歷年球團寫法 → 中文短名(含改名前的舊名)。對不到就原樣印出來,稽核時看得見。
const TEAM_JA = JSON.parse(readFileSync(join(ROOT, "scripts/team_ja_zh.json"), "utf8")).map || {};
// teams.json 的 ja 是**現役 12 隊的全名**(阪神タイガース、読売ジャイアンツ)。
// 年度別成績頁用的就是全名,而 team_ja_zh.json 收的是短寫法(阪神、読売),
// 所以兩邊都要查 —— 只查後者的話,連當季的勝敗表都會印成日文。
const TEAM_JA_FULL = Object.fromEntries(
  JSON.parse(readFileSync(join(ROOT, "scripts/teams.json"), "utf8")).teams.map((t) => [t.ja, t.short]));
const teamZh = (ja) => {
  const k = String(ja || "").trim();
  return TEAM_JA[k] || TEAM_JA_FULL[k] || ja || "";
};

// 日本一與個人表彰(scripts/fetch_awards.py 每天更新,原始出處 npb.jp)。
// 缺檔也要建得起來 —— 這是附加資訊,不是這個站的骨架。
// awards.json **只用來拿日本一**(日本大賽歷年結果)。個人表彰 2026-12-29 起
// 一律走 public/data/award_pages.json —— 直接取自 npb.jp 的 /award/{年}/,
// 欄位更全(最佳九人、金手套、成績獎、投票票數),而且同一份資料只留一個來源。
const AWARDS = existsSync(join(ROOT, "scripts/awards.json"))
  ? JSON.parse(readFileSync(join(ROOT, "scripts/awards.json"), "utf8")).years || []
  : [];
const AWARD_BY_YEAR = new Map(AWARDS.map((y) => [String(y.season), y]));

const scouting = (existsSync(join(ROOT, "scripts/scouting.json"))
  ? JSON.parse(readFileSync(join(ROOT, "scripts/scouting.json"), "utf8")).reports || []
  : []).slice().sort((a, b) => (a.date < b.date ? 1 : -1));
const NAME_ALIAS = JSON.parse(readFileSync(join(ROOT, "scripts/name_aliases.json"), "utf8")).aliases || {};
const twPlayers = existsSync(join(ROOT, "scripts/tw_players.json"))
  ? JSON.parse(readFileSync(join(ROOT, "scripts/tw_players.json"), "utf8")).players || []
  : [];
const league = JSON.parse(readFileSync(join(ROOT, "public/data/league.json"), "utf8"));
// 抓取時記下的來源缺漏。頁面上要講出來 —— 空白格子跟「沒出賽」長得一樣,
// 不講的話讀者會把缺漏當成事實。
const gaps = [...(league.missing || []),
  ...(existsSync(join(ROOT, "public/data/history.json"))
    ? JSON.parse(readFileSync(join(ROOT, "public/data/history.json"), "utf8")).missing || [] : [])];
// 歷年成績(scripts/fetch_history.py,不進每日流程)。沒有這個檔站也要建得起來 ——
// 它是補強,不是必需品,缺了就只是少一張逐年表。
const history = existsSync(join(ROOT, "public/data/history.json"))
  ? JSON.parse(readFileSync(join(ROOT, "public/data/history.json"), "utf8")).players || {}
  : {};
const standings = JSON.parse(readFileSync(join(ROOT, "public/data/standings.json"), "utf8"));

// 20-80 評分:league.json 現算,不連網也不寫檔(算式與門檻見 scripts/grades.mjs)
const { grades: GRADES, norms: GRADE_NORMS } = buildGrades(league);
const SEASON = standings.season;
// 歷年戰績(scripts/fetch_standings.py --season YYYY 回補的 archive)。
// 當季那一份就是首頁,所以這裡只收比當季舊的。
const ARCHIVE = join(ROOT, "public/data/archive");
const pastYears = (existsSync(ARCHIVE) ? readdirSync(ARCHIVE) : [])
  .map((f) => (f.match(/npb_standings_(\d{4})\.json$/) || [])[1])
  .filter((y) => y && Number(y) < SEASON).sort().reverse();
const LG = { c: "中央聯盟", p: "太平洋聯盟" };
// 年度別成績的聯盟代碼 → 中文(jbl = 1939–1949 的日本野球連盟,兩聯盟分裂前的單一聯盟)
const LG_YJ = { ...LG, jbl: "日本野球連盟" };
const lgZh = (lg) => LG_YJ[lg.id] || lg.name;

/** 麵包屑的結構化資料。搜尋結果會把它畫成「日本職棒情報站 › 阪神虎 › 佐藤輝明」,
 *  比一條裸網址好認 —— 這是少數對純數據站還有效的 rich result。 */
const crumbs = (items) => ({
  "@context": "https://schema.org", "@type": "BreadcrumbList",
  itemListElement: items.map(([name, url], i) => ({
    "@type": "ListItem", position: i + 1, name, item: ORIGIN + url,
  })),
});

/** 常見問題。答案一律從資料生出來,不自己編 —— 這一段的用處不是「FAQ 複合式搜尋結果」
 *  (Google 2023 年起只剩政府與醫療類網站會顯示),是回答長尾的問句查詢,
 *  以及讓 AI 問答引擎有一段可以直接引用的文字。 */
function faq(items) {
  const qs = items.filter(([, a]) => a);
  if (!qs.length) return { html: "", ld: null };
  return {
    html: `<section><h2>常見問題</h2>${qs.map(([q, a]) => `<h3>${esc(q)}</h3><p class="lead">${esc(a)}</p>`).join("")}</section>`,
    ld: {
      "@context": "https://schema.org", "@type": "FAQPage",
      mainEntity: qs.map(([q, a]) => ({
        "@type": "Question", name: q,
        acceptedAnswer: { "@type": "Answer", text: a },
      })),
    },
  };
}

// make_og.py 要畫的「非球員/球隊」圖卡規格。資料在這裡(戰績、排行都在手上),
// 畫圖在那裡 —— 讓 Python 再解析一次 standings.json 只會多一份會走鐘的邏輯。
const ogCards = [];
const ogCard = (spec) => { ogCards.push(spec); return `og/${spec.file}`; };

// 導覽列上的「球探報告」:還沒有報告的時候不要掛一個空頁的連結出去(稽核會抓死連結)
const SCOUT_NAV = scouting.length ? `<a href="${BASE}scouting/">球探報告</a>` : "";
const SCHED_NAV = SCHED?.games?.length ? `<a href="${BASE}schedule/">賽程</a>` : "";
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const pages = [];
// ---------------------------------------------------------------------------
// sitemap 的 lastmod:每一頁各自記,不要整站同一個日期
//
// 原本整份 sitemap 用 league.fetched_at 當 lastmod。那個欄位**每天都會變**
// (每日流程跑完就蓋上新的時間戳),所以 sitemap 每天都在跟 Google 說
// 「這 1050 頁今天全部改過」—— 包括 1985 年的戰績頁。一兩次沒差,
// 每天講一次講三個禮拜,這個欄位就失去意義了,而且看起來像整站在空轉。
//
// 改成記每一頁的內容雜湊:內容沒變就沿用上次的日期,變了才更新。
// 雜湊**要把 footer 切掉**再算 —— footer 裡有「擷取於 YYYY-MM-DD」,
// 不切的話每一頁每天都會變,等於沒改。footer 每頁都一樣,切掉不損失任何資訊。
// 清單存在 scripts/page_lastmod.json,由每日流程一起提交。
// ---------------------------------------------------------------------------
const LASTMOD_PATH = join(ROOT, "scripts/page_lastmod.json");
const LASTMOD_OLD = existsSync(LASTMOD_PATH)
  ? (JSON.parse(readFileSync(LASTMOD_PATH, "utf8")).pages || {})
  : {};
const LASTMOD_NEW = {};
// 統計要數「雜湊有沒有變」,不能數「日期是不是今天」 —— 第一天全部都是今天,
// 那樣數出來永遠是「全站都變了」,看起來像沒生效。
const lastmodStats = { changed: 0, kept: 0 };
const TODAY = (league.fetched_at || new Date().toISOString()).slice(0, 10);
const pageHash = (html) => createHash("sha1")
  .update(html.replace(/<footer>[\s\S]*?<\/footer>/, ""))
  .digest("hex").slice(0, 16);

// 還沒收進 kanji_zh.json、但一出現就要有人決定的日本新字體。出現了就在 build 時喊一聲 ——
// 不喊的話,名字會靜悄悄地用日文字形印出去,而那正好是台灣人搜尋時打不出來的那一種。
const WATCH = "桜県両営円対価徳歳渓巌駆顕随経単応届帰号宝庁従戦挙拡涙鴎";
const warned = new Set();

/** 日文登録名 → 台灣字形。々 展開 + NFKC + 字形對照(見 scripts/kanji_zh.json)。
 *  片假名原封不動 —— 那是音譯問題,要有可查證的中文譯名才動,這裡不碰。 */
function zhName(ja) {
  let out = "";
  for (const ch of (ja || "").normalize("NFKC")) {
    if (ch === "々") { out += out.slice(-1); continue; }   // 佐々木 → 佐佐木
    // 已經收進對照表的就不用再喊 —— WATCH 是「出現了要有人決定」的清單,
    // 決定完(寫進 kanji_zh.json)之後還在喊,只會讓人以為警告不用理。
    if (WATCH.includes(ch) && !kanji.map[ch] && !warned.has(ch)) {
      warned.add(ch);
      console.log(`  [字形] 「${ch}」(出現在 ${ja})還沒收進 kanji_zh.json,先照原字輸出`);
    }
    out += kanji.map[ch] || ch;
  }
  return out;
}

function page({ path, title, desc, body, h1, jsonLd = [], image = "og/home.png", crumb = null, ogTitle = null }) {
  const url = ORIGIN + (path === "/" ? "/" : path);
  // og:title 跟 <title> 不是同一個東西:<title> 要在搜尋結果裡自我介紹,所以帶站名;
  // 分享卡片的站名由 og:site_name 另外顯示,og:title 再帶一次就是「…｜日本職棒情報站 - 日本職棒情報站」。
  // 所以這裡把尾綴拿掉,個別頁要寫不一樣的分享標題就傳 ogTitle。
  const share = ogTitle || title.replace(/｜日本職棒情報站$/, "");
  pages.push(path);
  const html = `<!doctype html>
<html lang="zh-Hant-TW">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:site_name" content="日本職棒情報站">
<meta property="og:locale" content="zh_TW">
<meta property="og:type" content="website">
<meta property="og:url" content="${esc(url)}">
<meta property="og:title" content="${esc(share)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${ORIGIN}/${image}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(share)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(share)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${ORIGIN}/${image}">
<link rel="icon" href="${BASE}favicon.ico" sizes="48x48">
<link rel="icon" type="image/svg+xml" href="${BASE}logo.svg" sizes="any">
<link rel="apple-touch-icon" href="${BASE}apple-touch-icon.png">
<link rel="manifest" href="${BASE}site.webmanifest">
<meta name="theme-color" content="#11151a">
<link rel="stylesheet" href="${BASE}site.css">
${jsonLd.map((o) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`).join("\n")}
</head>
<body>
<header class="top">
  <a class="brand" href="${BASE}"><img src="${BASE}logo.svg" alt="" width="26" height="26">日本職棒情報站</a>
  <nav><a href="${BASE}">戰績</a><a href="${BASE}leaders/">個人排行</a><a href="${BASE}awards/">表彰</a><a href="${BASE}standings/">歷年成績</a><a href="${BASE}franchise/">球團沿革</a><a href="${BASE}players/">選手</a>${SCHED_NAV}${SCOUT_NAV}<a href="${BASE}about/">關於</a></nav>
</header>
<main>
${crumb ? `<nav class="crumb" aria-label="breadcrumb">${crumb.map(([n, u], i) =>
    i === crumb.length - 1 ? `<span>${esc(n)}</span>` : `<a href="${BASE}${u.replace(/^\//, "")}">${esc(n)}</a><span class="sep">›</span>`).join("")}</nav>` : ""}
<h1>${esc(h1 || title)}</h1>
${body}
</main>
<footer>
  <nav class="ft-nav">
    <a href="${BASE}">${SEASON} 年戰績</a><a href="${BASE}leaders/">個人排行</a><a href="${BASE}awards/">歷年表彰</a><a href="${BASE}champions/">歷年王者</a>
    <a href="${BASE}players/">選手一覽</a>${SCHED_NAV}${SCOUT_NAV}<a href="${BASE}standings/">歷年成績(${ALL_SEASONS.length} 季)</a><a href="${BASE}teams/">球隊合計成績</a><a href="${BASE}franchise/">球團沿革</a>
    <a href="${BASE}about/">關於本站</a><a href="${SISTER}/">旅外球員情報站</a>
  </nav>
  <p>資料來源:日本野球機構(npb.jp)官方成績頁,${esc(SEASON)} 球季,擷取於 ${esc((league.fetched_at || "").slice(0, 10))}。</p>
  <p>球員姓名照 npb.jp 原文顯示(日文漢字或片假名),未查證到通用中文譯名的一律不自行音譯。</p>
</footer>
<script src="${BASE}site.js" defer></script>
</body>
</html>
`;
  // 檔案系統上用原字(dist/player/佐藤輝明/),網址與 sitemap 用百分比編碼。
  // 兩邊都做的話會變成 dist/player/%E4%BD%90.../ 這種目錄名:靜態主機雖然也能對上,
  // 但任何一層多編碼一次就 404,而且 ls 出來沒有人看得懂。
  const h = pageHash(html);
  const prev = LASTMOD_OLD[path];
  const same = prev && prev.h === h;
  if (!same) lastmodStats.changed += 1; else lastmodStats.kept += 1;
  LASTMOD_NEW[path] = { h, d: same ? prev.d : TODAY };

  const fsPath = decodeURIComponent(path);
  const out = join(DIST, path === "/" ? "index.html" : join(fsPath, "index.html"));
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
/** npb.jp 的兩個日文記法要翻譯,不能原樣印給中文讀者:
 *   投球回「+」= 有登板但一個出局數都沒抓到(例:2026 清宮虎多朗 1 場 3 打者 0 出局)
 *   防御率「----」/「.---」= 無法計算(分母是 0)
 *  資料檔裡保留原樣(那是 npb.jp 寫的),只在顯示時換掉。 */
const cell = (v) => {
  if (v === null || v === undefined || v === "") return "—";
  const str = String(v);
  if (str === "+") return "0";
  if (/^-+$/.test(str) || str === ".---") return "—";
  return esc(str);
};

/** 表格與名單裡的名字:有個人頁就連過去,並且印台灣字形(日文原名留在個人頁上) */
function playerLink(p) {
  const h = href(p);
  const zh = zhName(p.name_ja);
  return h ? `<a href="${h}">${esc(zh)}</a>` : esc(zh);
}

function statTable(rows, cols, kind) {
  if (!rows.length) return "";
  // 投手表不放「位置」欄 —— 整欄都是「投手」,只是在每一列重複同一個詞。
  // 打擊表要放,因為投手也會出現在打擊表上(央聯沒有 DH),那時位置是有資訊的。
  const withPos = kind !== "pitching";
  // 超過 15 行才給 tall(見 site.css 的說明):短表不值得為它弄一個巢狀捲動區
  // 可捲動的區塊要能用鍵盤捲動(tabindex=0 + role/label),不然只有滑鼠與觸控
  // 使用者看得到被捲掉的那幾欄。這是 WCAG 2.1.1 的要求,不是裝飾。
  const tall = rows.length > 15;
  return `<div class="tw${tall ? " tall" : ""}" tabindex="0" role="region" aria-label="${esc(kind === "pitching" ? "投手成績表" : "打擊成績表")}"><table class="stat" data-sortable>
<thead><tr><th class="sticky-l">選手</th>${withPos ? "<th>位置</th>" : ""}${cols.map(([k, n, asc]) => `<th data-k="${k}"${asc ? ' data-asc="1"' : ""} tabindex="0" role="button" aria-sort="none">${esc(n)}</th>`).join("")}</tr></thead>
<tbody>${rows.map(({ p, s }) => `<tr>
<th class="sticky-l">${playerLink(p)}${p.reg === "育成" ? '<span class="dev">育成</span>' : ""}<span class="no">#${esc(p.no)}</span></th>
${withPos ? `<td>${esc(zhName(p.pos || ""))}</td>` : ""}
${cols.map(([k]) => `<td class="n">${cell(s[k])}</td>`).join("")}
</tr>`).join("")}</tbody></table></div>`;
}

// ---------------------------------------------------------------------------
// 哪些人有個人頁 —— 分階段放寬,不要一次全開。
//
// 一次把 1083 人全開,等於一天之內多出 960 頁,其中 117 人這季只有二軍紀錄、
// 本站也只收到一季 —— 那是標準的 index bloat:薄頁拖累整個網域的評價,而且
// 沒有任何資料能告訴我們哪些頁值得留。所以分階段,每一階先看 GSC 有沒有曝光
// 再決定要不要往下開:
//
//   第一階 上過排行榜                       124 人  (2026-12-11)
//   第二階 2026 一軍 100 打席或 20 局以上    399 人  (2026-12-12)
//   第三階 任何一年有一軍紀錄                841 人  (2026-12-15,現在這一階)
//   第四階 全部                             1083 人
//
// 第二階的門檻不是隨便抓的:這些人這一季在一軍有足夠的樣本,加上最多十季的
// 逐年成績與合計,頁面本身站得住 —— 回補歷年之前開不了這一階,因為那時候
// 一個人只有一行數字。改階段只要動 TIER 這一個常數。
//
// 第三階的理由:頁面在這十天裡長厚了兩層。(一)2017–2025 的逐年成績回補完成,
// 上過一軍的人幾乎都有多年的表,不再是一行數字;(二)20-80 評分上線,
// 832 人有五項評分 —— 一個「二軍防禦率 2.50」現在讀得出是好是壞。
// 門檻改成「任何一年有一軍紀錄」:在一軍出賽過的人,本站講得出他的生涯形狀,
// 而這正是搜尋這個名字的人想要的。沒上過一軍的 242 人留到第四階 ——
// 他們多半只有一季二軍、或只有育成紀錄,那種頁現在還是薄的。
// ---------------------------------------------------------------------------
const TIER = {
  name: "任何一年有一軍紀錄",
  ok: (p) => {
    // 「有紀錄」= 真的出賽過,不是 stats 裡有這個 key。npb.jp 的成績頁會列出
    // 出賽 0 場的人(登錄過但沒上場),把那種算進來等於開一頁空白。
    const played = (lv) => {
      const h = (lv.hitting || {}).g || 0;
      const q = (lv.pitching || {}).g || 0;
      return h > 0 || q > 0;
    };
    if (played((p.stats || {})["一軍"] || {})) return true;
    const h = history[p.id] || {};
    return Object.values(h).some((y) => y["一軍"] && played(y["一軍"]));
  },
};

// 舊註解保留:
// 理由是搜尋量,不是工程量 —— 1083 人全開等於一次生出一千頁沒有人搜的孤島,
// 而且每一頁內容都一樣薄。排行榜那 120 幾個人是這個聯盟真的有人在找的名字。
// 要放寬(例如一軍 300 打席以上)就改 playerIndex() 這一個函式。
// ---------------------------------------------------------------------------
const nkey = (s) => String(s || "").replace(/\s/g, "").normalize("NFKC");

function playerIndex() {
  const byName = new Map();
  for (const t of league.teams) {
    for (const pl of t.players) {
      const k = nkey(pl.name_ja);
      if (!byName.has(k)) byName.set(k, []);
      byName.get(k).push({ t, p: pl });
    }
  }
  const idx = new Map();      // player 物件 → { t, p, zh, slug, ranks[] }
  const add = (t, p) => {
    if (!idx.has(p)) idx.set(p, { t, p, zh: zhName(p.name_ja), ranks: [] });
    return idx.get(p);
  };
  const missed = [];
  for (const lg of standings.leagues) {
    for (const cat of lg.leaders) {
      for (const r of cat.rows) {
        const hit = byName.get(nkey(r.name));
        if (!hit) { missed.push(`${r.name}(${r.team}・${cat.name})`); continue; }
        // 同名時用球隊挑人(排行頁只給隊伍簡稱)
        const one = hit.find((x) => x.t.short === r.team) || hit[0];
        add(one.t, one.p).ranks.push({ lg: lg.name, cat: cat.name, key: cat.key, rank: r.rank, value: r.value });
      }
    }
  }
  // 排行榜之外,再把符合這一階門檻的人加進來
  for (const t of league.teams) for (const pl of t.players) if (TIER.ok(pl)) add(t, pl);

  // **台灣球員一律開個人頁,不看門檻。** 這個站的讀者是台灣人,他們會查的第一個
  // 名字就是這十幾位 —— 用「一軍 100 打席 / 20 局」去擋他們,擋掉的正好是需求
  // 最明確的那幾頁(陽柏翔一軍只有 10 個打席,但二軍打了 209 個)。
  // 名字對照要走 name_aliases.json:姊妹站寫「張峻瑋」,npb.jp 的登録名是「張峻ウェイ」。
  // 第二張索引用台灣字形當鍵:姊妹站寫「黃錦豪」(U+9EC3)、npb.jp 的登録名是
  // 「黄錦豪」(U+9EC4),那是 kanji_zh.json 已經在處理的字形問題,不該再去別名表
  // 補一筆 —— 補了就變成每出現一個異體字就要手動加。
  const byZh = new Map();
  for (const t of league.teams) for (const pl of t.players) {
    const k = nkey(zhName(pl.name_ja));
    if (!byZh.has(k)) byZh.set(k, []);
    byZh.get(k).push({ t, p: pl });
  }
  const twMissed = [];
  for (const x of twPlayers) {
    const want = nkey((NAME_ALIAS[x.name] || {}).to || x.name);
    const hits = byName.get(want) || byZh.get(nkey(x.name)) || [];
    const one = hits.find((h) => h.t.short === x.org) || hits[0];
    if (one) add(one.t, one.p);
    else twMissed.push(`${x.name}(${x.org})`);
  }
  if (twMissed.length) console.log(`  [台將] 在 npb.jp 名單上找不到的 ${twMissed.length} 位:${twMissed.join("、")}`);

  // slug 用台灣字形的名字(網址列與搜尋結果都看得懂);同名時加隊代碼
  const used = new Map();
  for (const e of idx.values()) {
    const base = e.zh;
    const n = (used.get(base) || 0) + 1;
    used.set(base, n);
    e.slug = n === 1 ? base : `${base}-${e.t.code}`;
  }
  if (missed.length) console.log(`  [排行榜] 對不到名單的 ${missed.length} 筆:${missed.join("、")}`);
  return idx;
}
const PIDX = playerIndex();

/** 年度頁上的日本一與主要個人表彰。
 *  **個人表彰走 award_pages.json,跟 /awards/ 同一份資料** —— 這裡原本讀的是
 *  scripts/awards.json(姊妹站維護的那一份),兩邊都有 MVP/新人王/沢村賞,
 *  同一個獎在兩頁出現兩個名字會是最難發現的錯。現在 awards.json 只留日本一
 *  (那是日本大賽歷年結果,另一個來源)。
 *  沢村賞從缺的年份就不列那一行 —— 不要印「無」。 */
function awardBlock(year) {
  // 呼叫端有的傳數字(首頁)有的傳字串(年度頁),而 AWP_ROWS 的 year 是數字 ——
  // 不轉的話 `r.year === year` 在年度頁上永遠不成立,整段表彰會無聲消失。
  const yr = Number(year);
  const js = AWARD_BY_YEAR.get(String(year))?.js;
  const rows = [];
  if (js?.champ) {
    rows.push(["日本一", `${esc(js.champ)}${js.runner ? `　(${esc(js.result || "")} 勝 ${esc(js.runner)})` : ""}`]);
  }
  const mine = AWP_ROWS.filter((r) => r.year === yr);
  const line = (list) => list.map((r) => `${awName(r)}${awTeam(r)}`).join("、");
  for (const lg of standings.leagues) {
    for (const key of ["最優秀選手", "最優秀新人"]) {
      const list = mine.filter((r) => r.lg === lg.id && r.key === key);
      if (list.length) rows.push([`${lg.name}${awLabel(key)}`, line(list)]);
    }
  }
  const saw = mine.filter((r) => r.key === "沢村栄治");
  if (saw.length) rows.push(["沢村榮治賞", line(saw)]);
  if (!rows.length) return "";
  return `<section><h2>${year} 年日本一與個人表彰</h2>
<dl class="kv aw">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>
${mine.length ? `<p class="more"><a href="${BASE}awards/${yr}/">${yr} 年完整表彰名單:最佳九人、金手套、各項成績獎與投票票數 →</a></p>` : ""}
<p class="note">日本一取自 npb.jp 的日本大賽歷年結果;個人表彰取自 npb.jp 的表彰頁,官方只收錄 ${AWP_YEARS[AWP_YEARS.length - 1]} 年起的紀錄。
沢村榮治賞有從缺的年份,從缺就不列這一行。</p></section>`;
}
const href = (p) => (PIDX.has(p) ? `${BASE}player/${encodeURIComponent(PIDX.get(p).slug)}/` : null);
/** 排行榜那一列(只有名字字串)要連到個人頁,得先找回是誰 */
const byNameTeam = new Map([...PIDX.values()].map((e) => [`${nkey(e.p.name_ja)}|${e.t.short}`, e]));
// 只用名字的索引(同名的人排除掉,不猜是哪一位)。為什麼需要它:byNameTeam 的球隊是
// **現在**那一隊,所以歷年排行裡換過隊的人一律對不到 —— 淺村榮斗 2019 年從西武到
// 樂天,2017、2018 兩頁因此連不到他的個人頁,名字也退回日文原樣。
const byName = (() => {
  const m = new Map(), dup = new Set();
  for (const e of PIDX.values()) {
    const k = nkey(e.p.name_ja);
    if (m.has(k)) dup.add(k); else m.set(k, e);
  }
  for (const k of dup) m.delete(k);
  return m;
})();

/** 排行榜上的一個名字 → 連結或純文字。三段:同隊精準對到 → 只用名字對到
 *  → 都對不到就印台灣字形的名字。
 *  **最後那一段一定要過 zhName** —— 不過的話,換過隊又沒有個人頁的人會以
 *  「浅村 栄斗」這種日本新字體加全形空白的原樣留在頁面上,同一個站裡
 *  同一個字就有兩種寫法,而那正是本站字形規則要解決的事。 */
function rankName(raw, team) {
  const k = nkey(raw);
  const e = byNameTeam.get(`${k}|${team}`) || byName.get(k);
  return e
    ? `<a href="${BASE}player/${encodeURIComponent(e.slug)}/">${esc(e.zh)}</a>`
    : esc(zhName(k));
}

// ---------------------------------------------------------------------------
// 聯盟排名(本站計算)
//
// 為什麼要有:官方的排行榜一個項目只給前十名,所以 483 位一軍打者裡有 473 位
// 在這個站上完全沒有「他站在哪裡」這個資訊 —— 而「某某在聯盟排第幾」正是
// 搜一個球員名字的人要的答案。這一塊不用多抓一個位元組,league.json 裡
// 1083 位選手的成績本來就在手上,只是從來沒有算過。
//
// 四個刻意的設計:
//
// ① **官方有的以官方為準。** 進了官方前十的項目直接印官方名次,不印本站算的 ——
//    兩個數字打架的時候讀者沒有辦法判斷誰對,而官方那個才是「打擊王」的定義依據。
//    官方前十以外才用本站的名次補上去。這樣兩邊永遠不會互相矛盾。
//
// ② **率值要先過規定打席/規定投球回。** 不過門檻的人**不給名次**,而不是給一個
//    很後面的名次 —— 2 打數 1 安打的打率 .500 排第一是錯的,排第 300 名也是錯的,
//    正確答案是「他不在這個排行的母體裡」。規定打席 = 試合數 × 3.1(進位),
//    規定投球回 = 試合數 × 1.0,跟公認野球規則一致。
//
// ③ **打率自己從安打÷打數重算。** league.json 只存到小數第三位,官方在同率時會用
//    到第四位來分名次(2026 央聯第 7、8 名就是 .2744 對 .2738)。拿三位數去排會把
//    兩個人並列,跟官方頁對不上。上壘率與長打率沒辦法這樣救:算式要用到死球與
//    高飛犧牲打,npb.jp 的成績頁沒有那兩欄,所以並列就讓它並列。
//
// ④ **投手只排投手項目,野手只排打擊項目。** 央聯投手要打擊,但「這位投手的安打數
//    排聯盟第 198 名」沒有資訊量,只會把表撐長。例外:投手如果打到規定打席
//    (二刀流),打擊項目就一起排 —— 現役沒有這種人,但規則要先寫對。
// ---------------------------------------------------------------------------
const GAMES_OF = new Map();   // 球隊中文全名 → 該季試合數
for (const lg of standings.leagues) for (const r of lg.teams) GAMES_OF.set(r.team, r.g || 0);

/** npb.jp 的空值寫法:"" / "-" / "----" / ".---" 全部是「沒有這個數字」,
 *  不是 0。Number("") 會給 0,那會讓沒登板的人擠進防禦率排行。 */
const rkNum = (v) => {
  if (v === null || v === undefined) return null;
  const t = String(v).trim();
  if (!t || /^-+$/.test(t) || t === ".---") return null;
  const n = Number(t.replace(/^\./, "0."));
  return Number.isFinite(n) ? n : null;
};
/** 投球回「56.2」= 56⅔、「+」= 有登板但沒抓到出局數(grades.mjs 同一套寫法) */
const rkOuts = (ip) => {
  const [a, b = "0"] = String(ip ?? "0").replace("+", "0").split(".");
  return (Number(a) || 0) * 3 + (Number(b) || 0);
};

// [欄位, 顯示名, 群組, hi=大的好 / lo=小的好, 門檻(pa|ip|null), 對應的官方項目 key]
const RK_CATS = [
  ["avg", "打擊率", "hitting", "hi", "pa", "avg"],
  ["hr", "全壘打", "hitting", "hi", null, "hr"],
  ["rbi", "打點", "hitting", "hi", null, "rbi"],
  ["h", "安打", "hitting", "hi", null, "h"],
  ["r", "得分", "hitting", "hi", null, null],
  ["sb", "盜壘", "hitting", "hi", null, "sb"],
  ["obp", "上壘率", "hitting", "hi", "pa", "obp"],
  ["slg", "長打率", "hitting", "hi", "pa", null],
  ["ops", "OPS", "hitting", "hi", "pa", null],
  ["era", "防禦率", "pitching", "lo", "ip", "era"],
  ["w", "勝投", "pitching", "hi", null, "w"],
  ["sv", "救援成功", "pitching", "hi", null, "sv"],
  ["hld", "中繼", "pitching", "hi", null, null],
  ["so", "三振", "pitching", "hi", null, "so"],
  ["ip", "投球局數", "pitching", "hi", null, null],
];
// 官方項目 → 本站欄位。中繼成功點(hldp)刻意不對應到 hld:
// ホールドポイント = ホールド + 救援勝利,而 npb.jp 的成績頁只給 ホールド,
// 救援勝利那一半拿不到。兩者是不同的統計(2026 央聯第一 田中瑛斗 是 45 對 42),
// 所以官方有名次時印「中繼成功點」,沒有時印本站算的「中繼」,各自標清楚是哪一個。
const RK_OFFICIAL_ONLY = { hldp: "中繼成功點" };

/** 排序鍵。打率用安打÷打數重算到完整精度(見上面③),其餘直接取欄位值。 */
function rkValue(k, s) {
  if (k === "avg") {
    const h = rkNum(s.h), ab = rkNum(s.ab);
    if (h !== null && ab) return h / ab;
  }
  if (k === "ip") return rkOuts(s.ip) / 3;
  return rkNum(s[k]);
}

/** 全聯盟一軍的名次表。回傳 Map(選手 id → [{label, value, rank, n, official}]) */
const RANKS_BY_ID = (() => {
  // 母體:同聯盟、一軍、該群組真的有出賽紀錄的人
  const pool = { c: [], p: [] };
  for (const t of league.teams) {
    for (const p of t.players) {
      const st = (p.stats || {})["一軍"];
      if (!st) continue;
      pool[t.league]?.push({ t, p, h: st.hitting || null, q: st.pitching || null });
    }
  }
  const out = new Map();
  for (const members of Object.values(pool)) {
    for (const [k, label, grp, dir, qual] of RK_CATS) {
      // 這個項目的母體
      const rows = [];
      for (const m of members) {
        const s = grp === "hitting" ? m.h : m.q;
        if (!s) continue;
        if (grp === "hitting" && !(s.pa > 0)) continue;
        if (grp === "pitching" && !(s.g > 0)) continue;
        const g = GAMES_OF.get(m.t.zh) || 0;
        if (qual === "pa" && !(s.pa >= Math.ceil(g * 3.1))) continue;
        if (qual === "ip" && !(rkOuts(s.ip) / 3 >= g)) continue;
        const v = rkValue(k, s);
        if (v === null) continue;
        rows.push({ id: m.p.id, v, shown: k === "ip" ? s.ip : s[k] });
      }
      if (!rows.length) continue;
      rows.sort((a, b) => (dir === "lo" ? a.v - b.v : b.v - a.v));
      // 並列名次(1,2,2,4):同值共用名次,下一個跳過去
      let rank = 0, prev = null;
      rows.forEach((r, i) => {
        if (r.v !== prev) { rank = i + 1; prev = r.v; }
        r.rank = rank;
      });
      for (const r of rows) {
        // 累積量是 0 就不給名次 —— 「全壘打第 198 名(0 支)」不是資訊,是雜訊。
        // 率值不會走到這裡(0 打率的人也過不了規定打席)。
        if (!qual && !rkNum(r.shown)) continue;
        if (!out.has(r.id)) out.set(r.id, []);
        out.get(r.id).push({
          key: k, label, grp, value: r.shown, rank: r.rank, n: rows.length,
          // 母體在同一張表裡有兩種(率值只數過門檻的人),所以每一列自己說清楚是哪一種 ——
          // 「第 9 名／190 人」接在「第 8 名／11 人」下面會看起來像其中一個算錯了。
          pool: qual
            ? `${rows.length} 名${grp === "hitting" ? "規定打席" : "規定投球回"}以上`
            : `${rows.length} 名${grp === "hitting" ? "打者" : "投手"}`,
        });
      }
    }
  }
  return out;
})();

// 給 /about/ 用的兩個數字 —— 寫死會過期
const RK_N_FIRST = league.teams.reduce((a, t) => a + t.players.filter((p) => {
  const st = (p.stats || {})["一軍"];
  return st && (((st.hitting || {}).pa > 0) || ((st.pitching || {}).g > 0));
}).length, 0);
const RK_N_OFFICIAL = [...PIDX.values()].filter((e) => e.ranks.length).length;

/** 這個人要印哪幾列。官方前十的項目一律用官方名次(①),其餘用本站算的。 */
function leagueRanks(e) {
  const { p, t, ranks } = e;
  const mine = RANKS_BY_ID.get(p.id) || [];
  const st = (p.stats || {})["一軍"] || {};
  const pa = (st.hitting || {}).pa || 0;
  const gp = (st.pitching || {}).g || 0;
  const need = Math.ceil((GAMES_OF.get(t.zh) || 0) * 3.1);
  // ④ 的判斷不只看登録守位:登録是野手但投了 10 場以上的人(或相反)兩邊都排,
  // 這樣二刀流不必等到有人去改守位欄才會對。
  const wantHit = p.pos !== "投手" || (pa > 0 && pa >= need);
  const wantPit = p.pos === "投手" || gp >= 10;
  const official = new Map(ranks.filter((r) => r.key).map((r) => [r.key, r]));
  const rows = [];
  for (const [k, label, grp] of RK_CATS) {
    if (grp === "hitting" ? !wantHit : !wantPit) continue;
    // 中繼這一列有兩種身分,看官方有沒有把他列進中繼成功點前十
    if (k === "hld" && official.has("hldp")) {
      const o = official.get("hldp");
      rows.push({ label: RK_OFFICIAL_ONLY.hldp, value: o.value, rank: o.rank, n: null });
      continue;
    }
    const o = official.get(k);
    if (o) { rows.push({ label, value: o.value, rank: o.rank, n: null }); continue; }
    const own = mine.find((x) => x.key === k);
    if (own) rows.push({ label, value: own.value, rank: own.rank, n: own.n, pool: own.pool });
  }
  return rows;
}

function leagueRankBlock(e, rows) {
  if (!rows.length) return "";
  const lgName = LG[e.t.league] || "";
  const rkCell = (r) => `${r.rank <= 10 ? "<b>" : ""}第 ${r.rank} 名${r.rank <= 10 ? "</b>" : ""}`
    + `<span class="lt">${r.n === null ? "官方排行榜" : `／${esc(r.pool)}`}</span>`;
  return `<section><h2>${SEASON} 年${esc(lgName)}排名</h2>
<div class="tw rkw"><table class="stat rk">
<thead><tr><th class="sticky-l">項目</th><th>成績</th><th>聯盟排名</th></tr></thead>
<tbody>${rows.map((r) => `<tr><th class="sticky-l">${esc(r.label)}</th>`
    + `<td class="n">${cell(r.value)}</td><td>${rkCell(r)}</td></tr>`).join("")}</tbody></table></div>
<p class="note">只算<b>一軍公式戰</b>。標「官方排行榜」的列是 npb.jp 的名次,官方有的以官方為準;
其餘由本站在同聯盟同層級的母體裡計算。率值未達規定打席/投球回就不列這一項。
<a href="${BASE}about/#ranks">完整算法與門檻</a></p></section>`;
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
  const head = cat.href ? `<a href="${cat.href}">${esc(cat.name)}</a>` : esc(cat.name);
  return `<div class="lcard"><h3>${head}</h3><ol>${rows.map((r) => {
    return `<li><span class="lv">${esc(r.value)}</span> ${rankName(r.name, r.team)}<span class="lt">${esc(r.team)}</span></li>`;
  }).join("")}</ol></div>`;
}

function home() {
  const champ = standings.leagues.map((lg) => `${lg.name}${lg.teams[0].team}(${lg.teams[0].w} 勝 ${lg.teams[0].l} 敗)`).join("、");
  const hq = faq([
    [`${SEASON} 年日本職棒戰績第一是哪一隊?`, `${champ}。`],
    ["日職的勝率怎麼算?和局算不算?", "勝率 = 勝場 ÷(勝場 + 敗場),和局不列入計算。所以和局多的球隊,勝場少一點也可能排在前面。"],
    ["一軍和二軍差在哪裡?", "一軍是正式比賽的最高層級;二軍是育成層級的イースタン・リーグ與ウエスタン・リーグ,相當於小聯盟。本站兩種成績都收,分開列。"],
    ["育成選手是什麼?", "培養合約的選手,背號通常是三位數,要先升格為支配下選手才能登錄一軍。支配下每隊上限 70 人,育成不佔這個名額。"],
    [`這個站的資料多久更新一次?`, `每天台灣時間清晨自動從 npb.jp 官方成績頁抓一次,頁尾寫著最後擷取時間(目前 ${(league.fetched_at || "").slice(0, 10)})。`],
  ]);
  const body = yearNav(SEASON) + standings.leagues.map((lg) => `<section>
<h2>${esc(lg.name)}　${SEASON} 年戰績${standings.final ? "(例行賽已結束)" : ""}</h2>
${standingsTable(lg)}
<h3 class="sub">個人排行(前五)</h3>
<div class="lgrid">${lg.leaders.map((c) => leaderCard(c, 5)).join("")}</div>
<p class="more"><a href="${BASE}leaders/">看完整前十 →</a></p>
</section>`).join("") + `<section>
<h2>12 球團成績</h2>
<div class="tgrid">${league.teams.map((t) => `<a class="tcard" href="${BASE}team/${t.code}/">
<span class="tz">${esc(t.zh)}</span><span class="tm">${esc(LG[t.league])}・${t.players.length} 人</span></a>`).join("")}</div>
<p class="more"><a href="${BASE}teams/">十二隊的團隊打擊、投手、守備合計成績 →</a></p>
</section>` + (twPlayers.length ? `<section>
<h2>在日本職棒的台灣球員(${twPlayers.length})</h2>
<p class="mates">${twPlayers.map((x) => `<a href="${SISTER}/player/${x.slug}/">${esc(x.name)}<span class="lt">${esc(x.org)}</span></a>`).join("")}</p>
<p class="note">名字連到姊妹站<a href="${SISTER}/npb/">旅外球員情報站</a>,那邊有他們的逐場出賽與每日戰報。</p>
</section>` : "") + awardBlock(SEASON) + hq.html;
  page({
    path: "/",
    jsonLd: [
      // 搜尋結果上的站名(WebSite.name)與標誌(Organization.logo)。
      // 只寫在首頁 —— Google 就是從首頁讀這兩個的,每頁都放只是重複。
      {
        "@context": "https://schema.org", "@type": "WebSite", "@id": `${ORIGIN}/#site`,
        name: "日本職棒情報站", alternateName: ["日職情報站", "NPB 情報站"],
        url: `${ORIGIN}/`, inLanguage: "zh-Hant-TW",
        publisher: { "@id": `${ORIGIN}/#org` },
      },
      {
        "@context": "https://schema.org", "@type": "Organization", "@id": `${ORIGIN}/#org`,
        name: "日本職棒情報站", url: `${ORIGIN}/`,
        // logo 要點陣圖,而且 Google 只吃它抓得到的絕對網址;SVG 在這裡不保險
        logo: { "@type": "ImageObject", url: `${ORIGIN}/icon-512.png`, width: 512, height: 512 },
        sameAs: [`${SISTER}/`],
      },
      crumbs([["日本職棒情報站", "/"]]), ...(hq.ld ? [hq.ld] : [])],
    title: `日本職棒 ${SEASON} 年戰績與個人成績｜日本職棒情報站`,
    h1: `日本職棒 ${SEASON} 年`,
    desc: `${SEASON} 年日本職棒中央聯盟、太平洋聯盟完整戰績表與打擊、投手個人排行,以及 12 球團 ${league.teams.reduce((a, t) => a + t.players.length, 0)} 位選手的一軍、二軍季賽成績。資料取自 npb.jp 官方成績頁。`,
    body,
  });
}

/** 年度導覽。每一頁都要有,否則歷年頁只有 sitemap 進得去 ——
 *  這個站自己的稽核就在抓孤島頁,而「內鏈才會被爬」是旅外站驗證過的結論。 */
function yearNav(current) {
  // 87 個球季不能全部攤在導覽列上 —— 那是一面數字牆,手機上要捲三螢幕。
  // 只放前後各五年(讀者看完一年最可能看隔壁年),其餘走 /standings/ 的十年索引。
  const cur = Number(current);
  const near = ALL_SEASONS.filter((y) => Math.abs(y - cur) <= 5).sort((a, b) => b - a);
  const list = near.length ? near : [SEASON, ...pastYears.map(Number)];
  return `<nav class="years">${list.map((y) => y === cur
    ? `<b>${y}</b>`
    : `<a href="${BASE}${y === SEASON ? "" : `standings/${y}/`}">${y}</a>`).join("")}`
    + `<a href="${BASE}standings/">全部 ${ALL_SEASONS.length} 季</a></nav>`;
}

// ---------------------------------------------------------------------------
// 歷代年度別成績 /standings/{年}/(1939–2026)與 /standings/ 的球季索引
//
// 為什麼要有:本站原本只有 2017 年以後,一個日職資料站沒有歷史等於沒有骨幹。
// npb.jp 的年度別成績頁一頁就包含那年那聯盟的全部,1939 年一路到今年。
//
// 兩個年代差異,不處理就會長得像壞掉:
//  ① 洋聯 1973–1982 是**前後期制**,勝敗表最後一欄不是勝差而是「前期 / 後期 名次」。
//  ② 最優秀新人 1950 年才有(更早的年份官方表彰裡就沒有這一項),不是本站漏抓。
// ---------------------------------------------------------------------------
// 日文欄名 → 中文。**對不到就原樣印出來**,稽核時看得見,不要默默吃掉一欄。
const YJ_COL = {
  "チーム": "球隊", "試合": "出賽", "勝利": "勝", "敗北": "敗", "引分": "和",
  "勝率": "勝率", "ゲーム差": "勝差", "順位前後期期": "名次(前期/後期)",
  "打率": "打擊率", "打数": "打數", "得点": "得分", "安打": "安打",
  "二塁打": "二壘打", "三塁打": "三壘打", "本塁打": "全壘打", "打点": "打點",
  "盗塁": "盜壘", "防御率": "防禦率", "セーブ": "救援", "完投": "完投",
  "完封勝": "完封勝", "投球回": "投球局數", "奪三振": "三振", "失点": "失分",
  "順位": "名次", "選手": "選手",
};
const yjCol = (c) => (c === "" ? "" : (YJ_COL[c] || c));
// 表彰項目 → 中文。npb.jp 的頁尾自己註明「実際の表彰の有無、名称とは異なる場合があります」
// (實際獲獎與否、名稱可能不同)—— 那句話要跟著翻出來,不能只搬數字。
const YJ_AWARD = {
  "最優秀選手": "最有價值球員", "最優秀新人": "最佳新人", "首位打者": "打擊王",
  "最多本塁打": "全壘打王", "最多打点": "打點王", "最多盗塁": "盜壘王",
  "最優秀防御率": "防禦率王", "最多勝利": "勝投王", "最高勝率": "勝率王",
  "最多奪三振": "奪三振王",
};

/** 一張年度別的表。cols 為 null 的(表彰)不走這裡。 */
function yjTable(sec) {
  if (!sec || !sec.rows?.length) return "";
  const cols = sec.cols || [];
  // 第一欄(球隊或名次)當列首。選手表的第二、三欄是選手名與球隊,合成一格。
  const isPlayer = cols[1] === "選手";
  const head = isPlayer
    ? [yjCol(cols[0]), "選手"].concat(cols.slice(3).map(yjCol))
    : cols.map(yjCol);
  return `<div class="tw"><table class="stat">
<thead><tr>${head.map((n, i) => `<th${i === 0 ? ' class="sticky-l"' : ""}>${esc(n)}</th>`).join("")}</tr></thead>
<tbody>${sec.rows.map((r) => {
    if (isPlayer) {
      // 球隊欄是「(中日)」這種寫法 —— 去掉括號,對照成中文短名,對不到就原樣
      const team = String(r[2] || "").replace(/[()（）]/g, "");
      return `<tr><th class="sticky-l">${esc(r[0])}</th>`
        + `<td>${rankName(r[1], teamZh(team))}<span class="lt">${esc(teamZh(team) || team)}</span></td>`
        + r.slice(3).map((v) => `<td class="n">${cell(v)}</td>`).join("") + `</tr>`;
    }
    // 隊名連到球團沿革頁。歷年成績表上有 79 個不同的隊名、大半已經不存在,
    // 「南海ホークス 是現在的哪一隊」原本在站上沒有任何地方回答得了。
    return `<tr><th class="sticky-l">${teamLink(r[0])}`
      + `${franName(r[0]) !== r[0] ? `<span class="lt" lang="ja">${esc(r[0])}</span>` : ""}</th>`
      + r.slice(1).map((v) => `<td class="n">${cell(v)}</td>`).join("") + `</tr>`;
  }).join("")}</tbody></table></div>`;
}

/** 表彰。并列的人項目名已經在抓取時補好,這裡把同一個獎的人併成一列。 */
function yjAwards(sec, year) {
  if (!sec || !sec.rows?.length) return "";
  const byLabel = new Map();
  for (const r of sec.rows) {
    const k = r[0];
    if (!byLabel.has(k)) byLabel.set(k, []);
    const team = String(r[2] || "").replace(/[()（）]/g, "");
    byLabel.get(k).push(`${rankName(r[1], teamZh(team))}<span class="lt">${esc(teamZh(team) || team)}</span>`
      + `${r[4] ? `<span class="lv"> ${esc(r[4])}</span>` : ""}`);
  }
  return `<dl class="kv">${[...byLabel].map(([k, v]) =>
    `<div><dt>${esc(YJ_AWARD[k] || k)}</dt><dd>${v.join("、")}</dd></div>`).join("")}</dl>`;
}

function seasonsIndex() {
  if (!ALL_SEASONS.length) return;
  const byDecade = new Map();
  for (const y of ALL_SEASONS) {
    const d = Math.floor(y / 10) * 10;
    if (!byDecade.has(d)) byDecade.set(d, []);
    byDecade.get(d).push(y);
  }
  const q = faq([
    ["本站的日職成績收錄到多早?", `${ALL_SEASONS[ALL_SEASONS.length - 1]} 年起,共 ${ALL_SEASONS.length} 個球季。`
      + "1945 年因戰時停賽沒有球季;1936–1938 不在 npb.jp 的年度別成績索引裡,所以不列。"],
    ["兩聯盟是什麼時候分開的?", "1949 年球季結束後分裂,1950 年起分為中央聯盟與太平洋聯盟。"
      + `本站 1939–1949 年列為日本野球連盟(單一聯盟),1950 年起分兩聯盟。`],
    ["為什麼有些年份的勝敗表最後一欄不是勝差?", "太平洋聯盟 1973–1982 年採前後期制,"
      + "球季分成前後兩段各自排名次,所以那十年列的是「前期 / 後期」的名次,不是勝差。"],
  ]);
  page({
    path: "/standings/",
    crumb: [["首頁", "/"], ["歷年成績", ""]],
    jsonLd: [crumbs([["日本職棒情報站", "/"], ["歷年成績", "/standings/"]]), ...(q.ld ? [q.ld] : [])],
    image: ogCard({
      file: "seasons.png",
      title: "日本職棒歷年成績",
      sub: `${ALL_SEASONS[ALL_SEASONS.length - 1]}–${ALL_SEASONS[0]} 年・共 ${ALL_SEASONS.length} 個球季`,
      stats: [[ALL_SEASONS.length, "個球季"], [2, "聯盟"], [12, "球團"]],
    }),
    title: `日本職棒歷年成績 ${ALL_SEASONS[ALL_SEASONS.length - 1]}–${ALL_SEASONS[0]}｜日本職棒情報站`,
    h1: "歷年成績",
    desc: `日本職棒 ${ALL_SEASONS[ALL_SEASONS.length - 1]} 至 ${ALL_SEASONS[0]} 年共 ${ALL_SEASONS.length} 個球季的`
      + `最終戰績、球團打擊與投手合計、聯盟表彰與個人成績前十。資料取自 npb.jp 官方年度別成績頁。`,
    body: `<p class="lead">${ALL_SEASONS[ALL_SEASONS.length - 1]}–${ALL_SEASONS[0]} 年共 <b>${ALL_SEASONS.length} 個球季</b>。
每一年都有最終戰績、球團打擊與投手合計、聯盟表彰與個人成績前十。</p>
${[...byDecade].map(([d, ys]) => `<section><h2>${d} 年代</h2><p class="mates">${
      // 當季沒有 /standings/{年}/ —— 首頁就是當季,所以那一個連回首頁
      ys.map((y) => `<a href="${BASE}${y === SEASON ? "" : `standings/${y}/`}">${y}${y === SEASON ? "(本季)" : ""}</a>`).join("")
    }</p></section>`).join("")}
<p class="note">1945 年戰時停賽,沒有球季。1939–1949 年為日本野球連盟(單一聯盟),
1950 年起分為中央聯盟與太平洋聯盟。1936–1938 不在 npb.jp 的年度別成績索引裡,本站不列。</p>
${q.html}
<p class="more"><a href="${BASE}champions/">歷年各項王者 →</a>　<a href="${BASE}leaders/">個人排行 →</a></p>`,
  });
}

// ---------------------------------------------------------------------------
// 歷年戰績頁 /standings/{年}/
// ---------------------------------------------------------------------------
function yearPage(y) {
  const ys = String(y);
  const yj = YEARLY[ys];
  // 2017 年起另外有本站回補的 11 個項目前十(archive);更早的年份官方年度別成績頁
  // 只列打擊與投手各前十,**那是來源的差別,不是本站漏抓**,所以頁面上要講出來。
  const arc = existsSync(join(ARCHIVE, `npb_standings_${ys}.json`))
    ? JSON.parse(readFileSync(join(ARCHIVE, `npb_standings_${ys}.json`), "utf8"))
    : null;
  if (!yj && !arc) return;

  const champs = yj
    ? yj.leagues.map((lg) => `${lg.name}${teamZh(lg.standings.rows[0][0]) || lg.standings.rows[0][0]}`).join("、")
    : arc.leagues.map((lg) => `${lg.name}${lg.teams[0].team}`).join("、");
  const split = yj && yj.leagues.some((lg) => (lg.standings.cols || []).includes("順位前後期期"));

  const lgBlocks = (yj ? yj.leagues : []).map((lg) => {
    const arcLg = arc && arc.leagues.find((l) => l.id === lg.id);
    return `<section>
<h2>${esc(lgZh(lg))}　${y} 年最終戰績</h2>
${yjTable(lg.standings)}
${(lg.standings.cols || []).includes("順位前後期期")
      ? `<p class="note">這一年採<b>前後期制</b>:球季分成前後兩段各自排名次,所以最後一欄是「前期 / 後期」的名次,不是勝差。</p>` : ""}
<h3 class="sub">球團打擊合計</h3>${yjTable(lg.team_hitting)}
<h3 class="sub">球團投手合計</h3>${yjTable(lg.team_pitching)}
<h3 class="sub">聯盟表彰</h3>${yjAwards(lg.awards, y)}
${arcLg
      ? `<h3 class="sub">個人排行(前十・11 個項目)</h3>
<div class="lgrid wide">${arcLg.leaders.map((c) => leaderCard(c, 10)).join("")}</div>`
      : `<h3 class="sub">個人打擊成績(前十・依打擊率)</h3>${yjTable(lg.leaders_b)}
<h3 class="sub">個人投手成績(前十・依防禦率)</h3>${yjTable(lg.leaders_p)}`}
</section>`;
  }).join("");

  const note = `<p class="note">取自 npb.jp 的年度別成績頁。現役 12 隊的隊名對照成中文(後面小字是日文原名);
<b>已經解散或改名的球團一律留日文原名</b> —— 查不到通用中文譯名之前不自己音譯,留原名反而顯眼好補。
選手名為台灣通行字形,日文原名在各選手頁上。
官方在表彰那一段自己註明:<b>實際的表彰有無與名稱可能與此不同</b> ——
這一欄是那一年各項成績的第一名,不等於當年正式頒發的獎項。
${arc ? `${y} 年的個人排行是 11 個項目的前十名(本站另外回補的)。`
      : `更早的年份官方年度別成績頁只列打擊與投手各前十,<b>這是來源的差別,不是本站漏抓</b>。`}
${split ? "" : ""}</p>`;

  page({
    path: `/standings/${ys}/`,
    crumb: [["首頁", "/"], ["歷年成績", "standings/"], [`${y} 年`, ""]],
    jsonLd: [crumbs([["日本職棒情報站", "/"], ["歷年成績", "/standings/"], [`${y} 年戰績`, `/standings/${ys}/`]])],
    image: ogCard({
      file: `y-${ys}.png`,
      title: `${y} 年日本職棒`,
      sub: arc ? "最終戰績與各項個人排行前十" : "最終戰績、球團合計、聯盟表彰與個人前十",
      lines: (yj ? yj.leagues : arc.leagues).map((lg) => {
        if (yj) {
          const r = lg.standings.rows[0];
          const c = lg.standings.cols || [];
          const i = (k) => c.indexOf(k);
          return `${lgZh(lg)}優勝　${teamZh(r[0]) || r[0]}(${r[i("勝利")]} 勝 ${r[i("敗北")]} 敗${
            Number(r[i("引分")]) ? ` ${r[i("引分")]} 和` : ""})`;
        }
        return `${lg.name}優勝　${lg.teams[0].team}(${lg.teams[0].w} 勝 ${lg.teams[0].l} 敗)`;
      }),
    }),
    title: `${y} 年日職戰績排名與個人成績｜日本職棒情報站`,
    h1: `${y} 年日本職棒成績`,
    desc: `${y} 年日本職棒${yj && yj.leagues.length === 1 ? lgZh(yj.leagues[0]) : "中央聯盟、太平洋聯盟"}最終戰績表、`
      + `球團打擊與投手合計、聯盟表彰與個人成績前十。該年度優勝:${champs}。資料取自 npb.jp 官方年度別成績頁。`,
    body: yearNav(y) + awardBlock(ys)
      + (lgBlocks || arc.leagues.map((lg) => `<section><h2>${esc(lg.name)}　${y} 年最終戰績</h2>
${standingsTable(lg)}
<h3 class="sub">個人排行(前十)</h3>
<div class="lgrid wide">${lg.leaders.map((c) => leaderCard(c, 10)).join("")}</div></section>`).join(""))
      + note
      + `<p class="more"><a href="${BASE}standings/">全部 ${ALL_SEASONS.length} 個球季 →</a>　`
      + `<a href="${BASE}">看 ${SEASON} 年戰績與 12 球團逐人成績 →</a></p>`,
  });
}

// ---------------------------------------------------------------------------
// 排行榜頁
// ---------------------------------------------------------------------------
function leaders() {
  const cats = standings.leagues[0].leaders.map((c) => [c.key, c.name]);
  // 每張卡的項目名連到該項目的單項頁 —— 這一頁是總覽,深的東西(歷年第一、
  // 進榜次數)在單項頁上,沒有這條連結就等於那 11 頁只有 sitemap 進得去。
  const linked = (c) => leaderCard({ ...c, href: `${BASE}leaders/${c.key}/` }, 10);
  const body = `<p class="lead">${SEASON} 年兩聯盟 11 個項目的前十名。
點項目名可看該項目的<b>歷年第一名</b>與<b>這 ${pastYears.length + 1} 年進榜次數最多的人</b>。</p>
<section><h2>依項目</h2><p class="mates">${
    cats.map(([k, n]) => `<a href="${BASE}leaders/${k}/">${esc(n)}</a>`).join("")
  }</p></section>` + standings.leagues.map((lg) => `<section>
<h2>${esc(lg.name)}</h2>
<div class="lgrid wide">${lg.leaders.map((c) => linked(c)).join("")}</div>
</section>`).join("") + `<p class="note">率類(打擊率、上壘率、防禦率)只列達規定打席/投球局數者,依 npb.jp 官方排行頁。</p>`;
  page({
    path: "/leaders/",
    jsonLd: [crumbs([["日本職棒情報站", "/"], ["個人排行榜", "/leaders/"]])],
    image: ogCard({
      file: "leaders.png",
      title: `${SEASON} 年個人排行`,
      sub: "打擊率・全壘打・打點・防禦率・勝投・三振…共 11 項,兩聯盟各前十名",
      stats: standings.leagues.flatMap((lg) => {
        const short = lg.id === "c" ? "央聯" : "洋聯";   // 切 lg.name 會得到「太平」,那不是一個聯盟的名字
        const pick = (k) => (lg.leaders.find((c) => c.key === k)?.rows?.[0]?.value) ?? null;
        return [[pick("avg"), `${short}打擊王`], [pick("hr"), `${short}全壘打王`]];
      }).filter(([v]) => v != null),
    }),
    title: `${SEASON} 年日職個人排行:打擊率、全壘打、防禦率｜日本職棒情報站`,
    h1: `${SEASON} 年個人排行榜`,
    desc: `${SEASON} 年日本職棒兩聯盟各項個人排行前十:打擊率、全壘打、打點、安打、盜壘、上壘率、防禦率、勝投、三振、救援成功、中繼成功點。`,
    body,
  });
}

// ---------------------------------------------------------------------------
// 球團合計成績(球隊頁的區塊 + /teams/ 的十二隊比較表)
//
// 為什麼要有:球團頁列了 80–120 個球員,卻沒有一列球隊合計 ——
// 「這一隊打擊率多少」「哪一隊防禦率最低」是看球隊頁的人第一個會問的事。
// 名次照官方頁的列序,**不是本站重排的**:自己排會在並列時跟官方對不起來。
// ---------------------------------------------------------------------------
// [欄位, 顯示名, 小數?] —— 比率與投球回在資料裡就是字串(".246"、"1280.1"),
// 照官方寫法印,不補前面那個 0。
const TM_COLS = {
  hitting: [["avg", "打擊率"], ["g", "出賽"], ["pa", "打席"], ["ab", "打數"], ["r", "得分"],
    ["h", "安打"], ["d2", "二壘打"], ["d3", "三壘打"], ["hr", "全壘打"], ["tb", "壘打數"],
    ["rbi", "打點"], ["sb", "盜壘"], ["cs", "盜壘刺"], ["sh", "犧打"], ["sf", "犧飛"],
    ["bb", "四壞"], ["hbp", "死球"], ["so", "三振"], ["gdp", "雙殺打"],
    ["slg", "長打率"], ["obp", "上壘率"]],
  pitching: [["era", "防禦率"], ["g", "出賽"], ["w", "勝"], ["l", "敗"], ["sv", "救援"],
    ["hld", "中繼"], ["cg", "完投"], ["sho", "完封"], ["ip", "投球局數"], ["h", "被安打"],
    ["hr", "被全壘打"], ["bb", "四壞"], ["hbp", "死球"], ["so", "三振"], ["wp", "暴投"],
    ["ra", "失分"], ["er", "自責分"]],
  fielding: [["fpct", "守備率"], ["g", "出賽"], ["tc", "守備機會"], ["po", "刺殺"],
    ["a", "助殺"], ["e", "失誤"], ["dp_team", "雙殺"], ["pb", "捕逸"]],
};
const TM_LABEL = { hitting: "打擊", pitching: "投手", fielding: "守備" };
// 每一類的頭牌數字 —— 官方就是依它排序的,所以名次講的是這一項
const TM_HEAD = { hitting: ["avg", "打擊率"], pitching: ["era", "防禦率"], fielding: ["fpct", "守備率"] };

/** 球隊頁上的合計區塊。 */
function teamTotals(t) {
  const rec = TEAMST_BY_CODE[t.code];
  if (!rec) return "";
  const lgName = LG[t.league];
  const parts = [];
  for (const grp of ["hitting", "pitching", "fielding"]) {
    const r = rec[grp];
    if (!r) continue;
    const [hk, hn] = TM_HEAD[grp];
    parts.push(`<h3>${TM_LABEL[grp]}　<span class="lv">${esc(hn)} ${esc(r[hk])}・${esc(lgName)}第 ${r.rank} 名</span></h3>`
      + kv(TM_COLS[grp].map(([k, n]) => [n, r[k]])));
  }
  if (!parts.length) return "";
  return `<section><h2>${TEAMST.season} 年球隊合計成績</h2>${parts.join("")}
<p class="note">取自 npb.jp 的チーム打撃/投手/守備成績頁(一軍公式戰)。
<b>名次是該聯盟六隊之內的名次</b>,而且直接照官方頁的排序 ——
打擊依打擊率、投手依防禦率、守備依守備率,並列時官方怎麼排就怎麼排,本站不重排。
守備率只反映碰到的球有沒有處理掉,碰不到的球不算(同個人守備表下面那段說明)。
<a href="${BASE}teams/">十二隊一次看 →</a></p></section>`;
}

/** /teams/:十二隊合計成績比較。
 *  為什麼要獨立一頁:球隊頁一次只看得到一隊,而「哪一隊打擊率最高」要的是並排比。
 *  兩聯盟分開列 —— 官方的名次本來就是聯盟內的,把 12 隊混在一張表裡排名次
 *  等於自己發明一個官方沒有的數字。 */
function teamsIndex() {
  if (!TEAMST) return;
  const sec = (grp) => {
    const [hk, hn] = TM_HEAD[grp];
    const cols = TM_COLS[grp];
    return `<section><h2>${TM_LABEL[grp]}(依${esc(hn)})</h2>${standings.leagues.map((l) => {
      const rows = league.teams.filter((t) => LG[t.league] === l.name && TEAMST_BY_CODE[t.code]?.[grp])
        .sort((a, b) => TEAMST_BY_CODE[a.code][grp].rank - TEAMST_BY_CODE[b.code][grp].rank);
      if (!rows.length) return "";
      return `<h3>${esc(l.name)}</h3><div class="tw"><table class="stat">
<thead><tr><th class="sticky-l">球隊</th>${cols.map(([, n]) => `<th>${esc(n)}</th>`).join("")}</tr></thead>
<tbody>${rows.map((t) => {
        const r = TEAMST_BY_CODE[t.code][grp];
        return `<tr><th class="sticky-l">${r.rank}. <a href="${BASE}team/${t.code}/">${esc(t.short)}</a></th>`
          + cols.map(([k]) => `<td class="n">${cell(r[k])}</td>`).join("") + `</tr>`;
      }).join("")}</tbody></table></div>`;
    }).join("")}</section>`;
  };

  const best = (grp, lgName) => {
    const [hk] = TM_HEAD[grp];
    const t = league.teams.filter((x) => LG[x.league] === lgName && TEAMST_BY_CODE[x.code]?.[grp])
      .sort((a, b) => TEAMST_BY_CODE[a.code][grp].rank - TEAMST_BY_CODE[b.code][grp].rank)[0];
    return t ? `${t.short}(${TEAMST_BY_CODE[t.code][grp][hk]})` : "";
  };
  const line = (grp) => standings.leagues.map((l) => `${l.name}${best(grp, l.name)}`).filter(Boolean).join("、");

  const q = faq([
    [`${TEAMST.season} 年哪一隊的團隊打擊率最高?`, line("hitting") ? `${line("hitting")}。` : ""],
    [`${TEAMST.season} 年哪一隊的團隊防禦率最低?`, line("pitching") ? `${line("pitching")}。` : ""],
    ["這裡的名次是 12 隊一起排的嗎?", "不是,是「該聯盟六隊之內」的名次,而且直接照 npb.jp 官方頁的排序。"
      + "兩聯盟的賽程與對手不同(洋聯有指名打擊、央聯沒有),把 12 隊混在一張表裡排名次等於自己發明一個官方沒有的數字。"],
    ["團隊守備率高就代表守備好嗎?", "不代表。守備率只算碰到的球有沒有處理掉,碰不到的球不算 —— "
      + "守備範圍大的球隊反而容易多失誤。npb.jp 不公布守備範圍類的進階指標(UZR、DRS),本站也不自行推估。"],
  ]);

  page({
    path: "/teams/",
    crumb: [["首頁", "/"], ["球隊合計成績", ""]],
    jsonLd: [crumbs([["日本職棒情報站", "/"], ["球隊合計成績", "/teams/"]]), ...(q.ld ? [q.ld] : [])],
    image: ogCard({
      file: "teams.png",
      title: `${TEAMST.season} 年球隊合計成績`,
      sub: "十二隊的團隊打擊、投手、守備成績與聯盟內名次",
      lines: ["hitting", "pitching"].map((g) => `${TM_LABEL[g]}第一　${line(g)}`).filter(Boolean),
    }),
    title: `${TEAMST.season} 年日職球隊打擊率與防禦率排名｜日本職棒情報站`,
    h1: `${TEAMST.season} 年球隊合計成績`,
    desc: `${TEAMST.season} 年日本職棒 12 球團的團隊打擊、投手、守備合計成績與聯盟內名次。`
      + `${line("hitting") ? `團隊打擊率第一:${line("hitting")};` : ""}${line("pitching") ? `團隊防禦率第一:${line("pitching")}。` : ""}`,
    body: `<p class="lead">十二隊的團隊打擊、投手、守備合計成績,依官方排序排列。
名次是<b>該聯盟六隊之內</b>的名次,不是 12 隊一起排。</p>
<nav class="jump">${["hitting", "pitching", "fielding"].map((g) => `<a href="#tm-${g}">${TM_LABEL[g]}</a>`).join("")}</nav>
${["hitting", "pitching", "fielding"].map((g) => sec(g).replace("<section>", `<section id="tm-${g}">`)).join("")}
<p class="note">取自 npb.jp 的チーム打撃成績、チーム投手成績、チーム守備成績(一軍公式戰,${TEAMST.season} 年)。
點球隊名看該隊的逐人成績與選手名單。</p>
${q.html}
<p class="more"><a href="${BASE}">${SEASON} 年戰績 →</a>　<a href="${BASE}leaders/">個人排行 →</a></p>`,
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
    return `<div class="rgrp"><h3>${esc(zhName(pos) || "其他")}(${ps.length})</h3><ul class="rlist">${ps.map((p) =>
      `<li><span class="no">#${esc(p.no)}</span>${playerLink(p)}${p.reg === "育成" ? '<span class="dev">育成</span>' : ""}` +
      `<span class="meta">${p.age ? `${p.age} 歲・` : ""}${esc(p.throws)}投${esc(p.bats)}打${p.ht ? `・${p.ht}cm` : ""}</span></li>`).join("")}</ul></div>`;
  }).join("");

  const dev = t.players.filter((x) => x.reg === "育成").length;
  // 隊內之最。只用一軍、打者設 100 打席門檻 —— 不設的話「全壘打最多」會被
  // 一個打 3 打席打 1 轟的人拿走,那不是讀者問這題時想知道的事。
  // 日職的投球局數寫成 56.2 = 56⅔,直接當小數比大小會把 56.2 看成比 56.1 多一點點,
  // 幸好門檻只是粗略比較,但還是照規矩換算,免得之後有人拿這個函式去算別的東西。
  const ipNum = (ip) => { const [a, b = "0"] = String(ip ?? "0").replace("+", "0").split("."); return (Number(a) || 0) + (Number(b) || 0) / 3; };
  const topOf = (grp, key, asc) => {
    const rows = t.players
      .filter((x) => x.stats?.["一軍"]?.[grp]
        && (grp === "hitting" ? (x.stats["一軍"][grp].pa || 0) >= 100 : ipNum(x.stats["一軍"][grp].ip) >= 30))
      .map((x) => ({ x, raw: x.stats["一軍"][grp][key], v: parseFloat(String(x.stats["一軍"][grp][key]).replace(/^\./, "0.")) }))
      .filter((r) => !Number.isNaN(r.v))
      .sort((a, b) => (asc ? a.v - b.v : b.v - a.v));
    return rows.length ? { name: zhName(rows[0].x.name_ja), v: rows[0].raw } : null;
  };
  const hr = topOf("hitting", "hr", false);
  const era = topOf("pitching", "era", true);
  const tq = faq([
    [`${t.zh} ${SEASON} 年戰績如何?`, st ? `${st.w} 勝 ${st.l} 敗 ${st.t} 和、勝率 ${st.pct},${rank}。` : ""],
    [`${t.zh}隊內全壘打最多的是誰?`, hr ? `${hr.name},${SEASON} 年一軍 ${hr.v} 支(只計 100 打席以上的打者)。` : ""],
    [`${t.zh}防禦率最好的投手是誰?`, era ? `${era.name},${SEASON} 年一軍防禦率 ${era.v}(只計一軍投滿 30 局以上者 —— 不設門檻的話答案會是某個只投一局沒失分的人)。` : ""],
    [`${t.zh}有幾位選手?`, `${SEASON} 年球季結束時名冊上 ${t.players.length} 人,其中育成選手 ${dev} 人。支配下選手每隊上限 70 人,育成選手不佔這個名額。`],
  ]);
  page({
    path: `/team/${t.code}/`,
    crumb: [["首頁", "/"], [t.zh, ""]],
    jsonLd: [crumbs([["日本職棒情報站", "/"], [t.zh, `/team/${t.code}/`]]), ...(tq.ld ? [tq.ld] : [])],
    image: `og/t-${t.code}.png`,
    title: `${t.zh} ${SEASON} 年成績與選手名單｜日本職棒情報站`,
    h1: `${t.zh}`,
    desc: `${t.zh}(${t.ja})${SEASON} 年${st ? `戰績 ${st.w} 勝 ${st.l} 敗 ${st.t} 和、${rank}` : ""}。選手 ${t.players.length} 人(育成 ${dev} 人)的一軍與二軍打擊、投手個人成績。`,
    body: `<p class="lead"><span lang="ja">${esc(t.ja)}</span>・${esc(LG[t.league])}${st ? `　${SEASON} 年 <b>${st.w} 勝 ${st.l} 敗 ${st.t} 和</b>(勝率 ${esc(st.pct)}、${esc(rank)})` : ""}</p>
<nav class="jump">${blocks.map((_, i) => `<a href="#lv${i}">${["一軍", "二軍"][i]}成績</a>`).join("")}<a href="#roster">選手名單</a></nav>
${teamTotals(t)}
${blocks.join("")}
<section id="roster"><h2>選手名單(${t.players.length} 人,育成 ${dev} 人)</h2>${roster}</section>
${twBlock(t.short)}
${tq.html}
${FRAN_BY_CODE.has(t.code) ? `<p class="more"><a href="${BASE}franchise/${t.code}/">${esc(t.zh)}歷代隊名與沿革(${
      FRAN_BY_CODE.get(t.code).first}–${FRAN_BY_CODE.get(t.code).last},${FRAN_BY_CODE.get(t.code).spans.length} 個隊名) →</a></p>` : ""}`,
  });
}

// ---------------------------------------------------------------------------
// 個人頁。刻意比旅外站的球員頁薄很多:那邊一個人有逐場、進階數據、合約、事件摘要,
// 這裡只有「這一季打成怎樣、上了哪些榜、人長什麼樣子」。
// 欄位是照 Search Console 實測的查詢挑的 —— 同一個帳號近半年的資料裡,體育類查詢
// 幾乎都是「{名}成績」「{名}數據」「{名}打擊率/防禦率」「{名}身高」「{名}幾歲」,
// 所以這幾樣都要在頁面上直接看得到(年薪與球速也是熱門查詢,但 npb.jp 沒有這兩種
// 資料,**不編**)。
// ---------------------------------------------------------------------------
// 日文原名那一格標 lang="ja":螢幕閱讀器與瀏覽器朗讀才會用日文發音念它,
// 對搜尋引擎也是一個明確的語言訊號(整頁是 zh-Hant-TW)。
const JA_KEYS = new Set(["日文原名"]);
const kv = (pairs) => `<dl class="kv">${pairs.filter(([, v]) => v !== null && v !== undefined && v !== "")
  .map(([k, v]) => `<div><dt>${esc(k)}</dt><dd${JA_KEYS.has(k) ? ' lang="ja"' : ""}>${esc(v)}</dd></div>`).join("")}</dl>`;

/** 一句話摘要,給 meta description 與頁面開頭共用 */
function oneLine(s, isPitcher) {
  if (!s) return "";
  return isPitcher
    ? `${s.g} 場登板、${s.w} 勝 ${s.l} 敗、防禦率 ${s.era || "—"}、${s.ip} 局、${s.so} 次三振`
    : `${s.g} 場出賽、打擊率 ${s.avg || "—"}、${s.hr} 支全壘打、${s.rbi} 分打點、OPS ${s.ops || "—"}`;
}

/** 逐年成績表。把 history.json 的 2022–2025 與 league.json 的當季併成一張。
 *  只畫有資料的那幾種組合(一軍投手/一軍打擊/二軍投手/二軍打擊),
 *  空的不要留一張空表格 —— 那會讓人以為資料壞了。 */
const teamOf = (p) => (league.teams.find((t) => t.players.includes(p)) || {}).zh || "";

/** 生涯通算。**不能把各年的比率平均起來** —— 打擊率要用總安打÷總打數,防禦率要用
 *  總自責分與總局數重算。沒有分項資料的欄位(上壘率要犧牲打與觸身球、長打率要
 *  二三壘安打)一律留「—」,不用近似值硬湊。投球局數是 56.2 = 56⅔ 的寫法,
 *  所以先換成出局數再加,最後換回去。 */
// 「+」= 0 出局。不特別處理的話 Number("+") 是 NaN,一路傳染到合計列變成 NaN 局。
const ipToOuts = (ip) => {
  const [a, b = "0"] = String(ip ?? "0").replace("+", "0").split(".");
  return (Number(a) || 0) * 3 + (Number(b) || 0);
};
const outsToIp = (o) => `${Math.floor(o / 3)}${o % 3 ? `.${o % 3}` : ""}`;

function careerRow(list, grp) {
  if (list.length < 2) return null;
  const sum = (k) => list.reduce((a, r) => a + (Number(r[k]) || 0), 0);
  const anyNull = (k) => list.some((r) => r[k] === null || r[k] === undefined || r[k] === "");
  if (grp === "hitting") {
    const ab = sum("ab"), h = sum("h");
    return { g: sum("g"), pa: sum("pa"), ab, h, hr: sum("hr"), rbi: sum("rbi"), r: sum("r"),
      sb: sum("sb"), bb: sum("bb"), so: sum("so"),
      avg: ab ? (h / ab).toFixed(3).replace(/^0/, "") : "—", obp: "—", slg: "—", ops: "—" };
  }
  const outs = list.reduce((a, r) => a + ipToOuts(r.ip), 0);
  return { g: sum("g"), w: sum("w"), l: sum("l"), sv: sum("sv"),
    hld: anyNull("hld") ? null : sum("hld"), ip: outsToIp(outs), h: sum("h"), hr: sum("hr"),
    so: sum("so"), bb: sum("bb"),
    era: outs && !anyNull("er") ? ((sum("er") * 27) / outs).toFixed(2) : "—" };
  // 註:合計的防禦率用自責分重算,所以單季的「----」(無法計算)不會汙染它
}

/** 一軍的逐年表。資料來自 npb.jp 的個人年度別成績頁 —— 它涵蓋整個生涯,
 *  而且最後一列的「通算」是 npb.jp 自己算的,不是本站加總的。
 *  這一頁還有球團成績頁沒有的分項(二三壘打、犧打犧飛、死球),所以上壘率與
 *  長打率可以直接給,不必像二軍那樣留空。 */
function careerFirstTeam(p) {
  const c = CAREER[p.id];
  if (!c) return "";
  const out = [];
  for (const [grp, cols, label] of [["pitching", PIT_COLS, "投手"], ["hitting", BAT_COLS, "打擊"]]) {
    const src = c[grp === "pitching" ? "pitching" : "batting"];
    if (!src || !src.years?.length) continue;
    // 投手的打擊表多半整排 0(指名打擊制),沒有打席就不畫
    if (grp === "hitting" && !src.years.some((y) => Number(y.pa) > 0)) continue;
    const val = (r, k) => {
      if (k === "ops") {
        const o = Number(r.obp), g = Number(r.slg);
        return Number.isFinite(o) && Number.isFinite(g) ? (o + g).toFixed(3).replace(/^0/, "") : null;
      }
      return r[k];
    };
    const row = (label2, team, r, cls) =>
      `<tr${cls ? ` class="${cls}"` : ""}><th class="sticky-l">${esc(label2)}</th><td>${esc(team)}</td>`
      + cols.map(([k]) => `<td class="n">${cell(val(r, k))}</td>`).join("") + `</tr>`;
    out.push(`<h3>一軍　${esc(label)}</h3><div class="tw"><table class="stat">
<thead><tr><th class="sticky-l">年度</th><th>球隊</th>${cols.map(([, n]) => `<th>${esc(n)}</th>`).join("")}</tr></thead>
<tbody>${src.years.map((y) => row(y.year, teamZh(y.team), y)).join("")}
${src.total ? row("通算", `${src.years.length} 季`, src.total, "total") : ""}</tbody></table></div>`);
  }
  return out.join("");
}

function careerTables(p) {
  const years = { ...(history[p.id] || {}) };
  if (p.stats) years[String(SEASON)] = p.stats;
  const ys = Object.keys(years).sort();
  if (ys.length <= 1 && !history[p.id]) return "";   // 只有當季就不畫,上面已經有了
  const out = [];
  const firstTeam = careerFirstTeam(p);
  if (firstTeam) out.push(firstTeam);
  // career.json 有這個人就不要再用 history 畫一次一軍 —— 畫兩張一軍表,
  // 而且數字還可能因為涵蓋年份不同而對不起來,是最糟的一種「資料很多」。
  for (const level of (firstTeam ? ["二軍"] : ["一軍", "二軍"])) {
    for (const [grp, cols, label] of [["pitching", PIT_COLS, "投手"], ["hitting", BAT_COLS, "打擊"]]) {
      const rows = ys.filter((y) => years[y]?.[level]?.[grp])
        .filter((y) => grp !== "hitting" || (years[y][level][grp].pa || 0) > 0);
      if (!rows.length) continue;
      out.push(`<h3>${esc(level)}　${esc(label)}</h3><div class="tw"><table class="stat">
<thead><tr><th class="sticky-l">年度</th><th>球隊</th>${cols.map(([, n]) => `<th>${esc(n)}</th>`).join("")}</tr></thead>
<tbody>${rows.map((y) => {
        const st = years[y][level][grp];
        // 當季那一列的 team 是空的(league.json 的成績不帶隊名,它本來就在隊頁底下),
        // 補上目前這一隊 —— 表格裡出現一格空白會讓人以為資料缺了
        return `<tr><th class="sticky-l">${esc(y)}</th><td>${esc(st.team || teamOf(p) || "")}</td>`
          + cols.map(([k]) => `<td class="n">${cell(st[k])}</td>`).join("") + `</tr>`;
      }).join("")}${(() => {
        const tot = careerRow(rows.map((y) => years[y][level][grp]), grp);
        if (!tot) return "";
        // **不要寫「通算」**:這是本站收錄的年份加起來,不是真正的生涯通算。
        // 上澤直之 2014 年就出道,但本站從 2017 開始 —— 標成通算等於謊報一個
        // 看起來很權威的數字,而讀者沒有辦法發現。標年份範圍,誰都看得懂涵蓋到哪。
        return `<tr class="total"><th class="sticky-l">${rows[0]}–${rows[rows.length - 1]} 合計</th><td>${rows.length} 季</td>`
          + cols.map(([k]) => `<td class="n">${cell(tot[k])}</td>`).join("") + `</tr>`;
      })()}</tbody></table></div>`);
    }
  }
  if (!out.length) return "";
  const firstNote = firstTeam
    ? `<b>一軍</b>的逐年與通算取自 npb.jp 的個人年度別成績頁,涵蓋整個生涯;
「通算」那一列是 npb.jp 自己算的數字,不是本站加總的。`
    : `一軍逐年由 npb.jp 各年度球團成績頁回補,最早到 ${pastYears[pastYears.length - 1]} 年,合計只涵蓋這個範圍。`;
  return `<section><h2>逐年成績</h2>${out.join("")}
<p class="note">${firstNote}
<b>二軍的合計只涵蓋 ${pastYears[pastYears.length - 1]}–${SEASON} 年</b>,不是生涯通算。
<a href="${BASE}about/#career">回補範圍與算法</a></p></section>`;
}

/** 同隊其他有個人頁的人。個人頁本來只連回球隊頁,是一條死路 ——
 *  有了這一排,124 頁才連成一張網(爬蟲走得到,讀者也會順手多看一個人)。 */
/** 這一隊的台灣球員 → 姊妹站。對台灣讀者來說,這是整個球隊頁上最可能想點的一條;
 *  而本站只有球季累積,那邊有逐場與每日戰報,剛好互補,不是為了連而連。 */
function twBlock(short) {
  const ps = twPlayers.filter((x) => x.org === short);
  if (!ps.length) return "";
  return `<section><h2>這一隊的台灣球員(${ps.length})</h2>
<p class="mates">${ps.map((x) => `<a href="${SISTER}/player/${x.slug}/">${esc(x.name)}<span class="lt">${esc(x.level)}</span></a>`).join("")}</p>
<p class="note">逐場出賽與每日戰報在姊妹站<a href="${SISTER}/npb/">旅外球員情報站・台灣旅日球員</a>;本站只收球季累積成績。</p></section>`;
}

function mates(e) {
  const others = [...PIDX.values()].filter((x) => x.t.code === e.t.code && x.p !== e.p)
    .sort((a, b) => b.ranks.length - a.ranks.length);
  if (!others.length) return "";
  // 放寬門檻之後一隊可能有三十幾個人,全部列出來會變成一面名字牆。
  // 上榜的排前面,最多 18 個,其餘到球隊頁看。
  const show = others.slice(0, 18);
  return `<section><h2>${esc(e.t.zh)}其他選手</h2><p class="mates">${
    show.map((x) => `<a href="${BASE}player/${encodeURIComponent(x.slug)}/">${esc(x.zh)}</a>`).join("")
  }${others.length > show.length ? `<a href="${BASE}team/${e.t.code}/">⋯其餘 ${others.length - show.length} 人</a>` : ""}</p></section>`;
}

/** 這位球員有沒有本站的球探報告(新的排前面)。報告頁本來就連回球員頁,
 *  球員頁不連過去的話,這條路只有一個方向 —— 而大部分讀者是從球員頁進來的。 */
function reportsOf(p) {
  return scouting.filter((r) => {
    const want = nkey((NAME_ALIAS[r.name] || {}).to || r.name);
    return nkey(p.name_ja) === want || nkey(zhName(p.name_ja)) === nkey(r.name);
  });
}

/** 守備成績。npb.jp 的個人守備成績頁 —— 全站本來一欄守備都沒有,
 *  而「這個捕手擋不擋得住跑者」正是這個位置最常被問的一件事。
 *  三個不能省的交代:
 *   ① 這裡的守位是**實際守過的**,不是登録守位(佐藤輝明登録內野手,實際守三壘與外野)。
 *   ② 捕手才有捕逸與盜壘阻止率,所以那兩欄只在這個人蹲過捕時才出現。
 *   ③ 守備率只算「碰到的球有沒有處理掉」,碰不到的球不算 —— 守備範圍大的人失誤
 *      反而容易多。把它當守備好壞的結論會剛好搞反,所以一定要寫在表下面。 */
function fieldingBlock(p) {
  const rec = FIELD_BY_ID[p.id];
  if (!rec) return "";
  const out = [];
  for (const level of ["一軍", "二軍"]) {
    const rows = rec[level];
    if (!rows || !rows.length) continue;
    const anyC = rows.some((r) => r.pos === "捕手");
    const cols = [["g", "出賽"], ["po", "刺殺"], ["a", "助殺"], ["e", "失誤"], ["dp", "併殺"],
      ["fpct", "守備率"], ...(anyC ? [["pb", "捕逸"], ["cs", "盜壘阻止率"]] : [])];
    out.push(`<h3>${esc(level)}</h3><div class="tw"><table class="stat">
<thead><tr><th class="sticky-l">守位</th>${cols.map(([, n]) => `<th>${esc(n)}</th>`).join("")}</tr></thead>
<tbody>${rows.map((r) => `<tr><th class="sticky-l">${esc(zhName(r.pos))}</th>`
      // 非捕手的那幾列在捕逸/盜壘阻止率底下是「不適用」,不是 0 —— 印 0 會被當成
      // 「一次都沒被盜成功」,那是完全相反的意思。用 — 跟真正的零區分開。
      + cols.map(([k]) => `<td class="n">${k === "pb" || k === "cs"
        ? (r.pos === "捕手" ? cell(r[k]) : "—") : cell(r[k])}</td>`).join("") + `</tr>`).join("")}</tbody></table></div>`);
  }
  if (!out.length) return "";
  return `<section><h2>${FIELD.season} 年守備成績</h2>${out.join("")}
<p class="note">列的是<b>實際守過的位置</b>,不是登録守位。<b>守備率高不等於守備好</b> ——
它只算碰得到的球。<a href="${BASE}about/#fielding">資料來源與算法</a></p></section>`;
}

/** 20-80 評分表。**每一張都要帶著「這是什麼」一起出現** —— 一個沒有說明的
 *  50/65 會被當成球探目測的評價,那是這個站最不想造成的誤會。 */
function gradeBlock(p, zh) {
  const g = GRADES.get(p.id);
  if (!g) return "";
  const one = (lv, d) => {
    const ks = Object.keys(d.grades);
    return `<h3>${esc(lv)}</h3><div class="tw"><table class="stat gr">
<thead><tr>${ks.map((k) => `<th>${esc(k)}</th>`).join("")}</tr></thead>
<tbody><tr>${ks.map((k) => {
      const v = d.grades[k];
      return `<td class="n"><span class="g${v >= 60 ? " g-hi" : v <= 40 ? " g-lo" : ""}">${v}</span></td>`;
    }).join("")}</tr></tbody></table></div>
<p class="note">常模為 ${d.n} 位${esc(lv)}球員的 ${SEASON} 年實際分布;${esc(zh)}本人樣本 ${esc(d.sample)} ${esc(d.unit)}。</p>`;
  };
  return `<section><h2>本站 20-80 評分</h2>
${["一軍", "二軍"].filter((lv) => g[lv]).map((lv) => one(lv, g[lv])).join("")}
<p class="note">50 是該層級的聯盟平均,每 10 分一個標準差。
<b>這不是球探目測的未來潛力</b>,是已發生成績的相對位置。
<a href="${BASE}about/#grades">算式與門檻</a></p></section>`;
}

function playerPage(e) {
  const { p, t, zh } = e;
  const scs = reportsOf(p);
  const isPitcher = p.pos === "投手";
  const first = p.stats?.["一軍"] || null;
  const farm = p.stats?.["二軍"] || null;
  const main1 = first && (isPitcher ? first.pitching : first.hitting);
  const sum = oneLine(main1, isPitcher);

  const statBlock = (level, st) => {
    if (!st) return "";
    const parts = [];
    if (st.pitching) parts.push(`<h3>投手成績</h3>${kv(PIT_COLS.map(([k, n]) => [n, st.pitching[k]]))}`);
    if (st.hitting && (st.hitting.pa || 0) > 0) parts.push(`<h3>打擊成績</h3>${kv(BAT_COLS.map(([k, n]) => [n, st.hitting[k]]))}`);
    if (!parts.length) return "";
    return `<section><h2>${esc(level)}　${SEASON} 年</h2>${parts.join("")}</section>`;
  };

  // 舊版這裡只印官方排行榜的入榜紀錄 —— 那表示 483 位一軍打者裡有 473 位
  // 這一段是空的。現在改成全聯盟名次(見 leagueRanks 上面的說明)。
  const rkRows = leagueRanks(e);
  const rankBlock = leagueRankBlock(e, rkRows);
  const rkBest = rkRows.slice().sort((a, b) => a.rank - b.rank);
  const q = faq([
    [`${zh} ${SEASON} 年成績如何?`, sum ? `${SEASON} 年在${t.zh}的一軍成績是${sum}。` : ""],
    [`${zh}效力哪一隊?`, `${SEASON} 年球季結束時隸屬${t.zh}(${t.ja}),守備位置${zhName(p.pos)}、背號 ${p.no}${p.reg === "育成" ? ",身分是育成選手" : ""}。`],
    [`${zh}幾歲?身高體重多少?`, p.age ? `${p.age} 歲${p.birth ? `(${p.birth} 生)` : ""}${p.ht ? `、身高 ${p.ht} 公分` : ""}${p.wt ? `、體重 ${p.wt} 公斤` : ""},${p.throws}投${p.bats}打。` : ""],
    [`${zh}在${LG[t.league] || "聯盟"}排第幾?`, rkBest.length
      ? `${SEASON} 年一軍,${rkBest.slice(0, 4).map((r) => `${r.label} ${r.value}、${LG[t.league] || ""}第 ${r.rank} 名`
        + `${r.n === null ? "(官方排行榜)" : `(母體 ${r.n} 人)`}`).join(";")}。`
      : ""],
    [`${zh}的日文原名怎麼寫?`, zh === p.name_ja ? "" : `npb.jp 的登録名寫作「${p.name_ja}」;本站把日本新字體換成台灣通行字形,所以顯示為「${zh}」。`],
  ]);
  page({
    path: `/player/${encodeURIComponent(e.slug)}/`,
    crumb: [["首頁", "/"], [t.zh, `team/${t.code}/`], [zh, ""]],
    jsonLd: [
      crumbs([["日本職棒情報站", "/"], [t.zh, `/team/${t.code}/`], [zh, `/player/${encodeURIComponent(e.slug)}/`]]),
      ...(q.ld ? [q.ld] : []),
      // Person:名字的兩種寫法都寫進去(alternateName = 日文原名),讓實體對得起來
      {
        "@context": "https://schema.org", "@type": "Person", name: zh,
        ...(zh === p.name_ja ? {} : { alternateName: p.name_ja }),
        jobTitle: "職業棒球選手", ...(p.birth ? { birthDate: p.birth } : {}),
        ...(p.ht ? { height: `${p.ht} cm` } : {}), ...(p.wt ? { weight: `${p.wt} kg` } : {}),
        affiliation: { "@type": "SportsTeam", name: t.zh, alternateName: t.ja },
        url: `${ORIGIN}/player/${encodeURIComponent(e.slug)}/`,
      },
    ],
    image: `og/p-${p.id}.png`,
    // 標題用球隊**短名**(DeNA、軟銀、日本火腿),不用全名:
    // 「橫濱DeNA海灣之星」九個字會把標題推過搜尋結果的截斷點,而台灣球迷查的
    // 本來就是短名。全名留在 h1 旁與描述裡。
    title: `${zh} ${SEASON} 年成績與數據｜${t.short}｜日本職棒情報站`,
    h1: zh,
    desc: `${zh}${zh === p.name_ja ? "" : `(日文原名 ${p.name_ja})`} ${SEASON} 年效力${t.zh}${sum ? `,一軍 ${sum}` : ""}。背號 ${p.no}、${zhName(p.pos)}`
      + `${p.age ? `、${p.age} 歲` : ""}${p.ht ? `、身高 ${p.ht} 公分` : ""}${p.wt ? `、體重 ${p.wt} 公斤` : ""}、${p.throws}投${p.bats}打。`,
    body: `<p class="lead"><a href="${BASE}team/${t.code}/">${esc(t.zh)}</a>・${esc(zhName(p.pos))}・背號 ${esc(p.no)}`
      + `${p.reg === "育成" ? "・<b>育成選手</b>" : ""}${sum ? `<br>${SEASON} 年一軍:<b>${esc(sum)}</b>` : ""}</p>
${rankBlock}
${statBlock("一軍", first)}
${statBlock("二軍", farm)}
${fieldingBlock(p)}
${awardsBlockOf(p)}
${gradeBlock(p, zh)}
${careerTables(p)}
<section><h2>選手資料</h2>${kv([
      ["日文原名", zh === p.name_ja ? "" : p.name_ja],   // 值會被 esc(),lang 標在 dd 上(見 kv 的 jaKeys) ["球隊", t.zh], ["守備位置", zhName(p.pos)], ["背號", p.no],
      ["年齡", p.age ? `${p.age} 歲` : ""], ["生日", p.birth], ["投打", `${p.throws}投${p.bats}打`],
      ["身高", p.ht ? `${p.ht} 公分` : ""], ["體重", p.wt ? `${p.wt} 公斤` : ""],
      ["契約", p.reg], ["備註", p.note],
    ])}</section>
${scs.length ? `<section><h2>本站的球探報告</h2><p class="mates">${
      scs.map((r) => `<a href="${BASE}scouting/${r.id}/">${esc(zh)} ${SEASON} 球探報告:${esc(r.title)}</a>`).join("")
    }</p></section>` : ""}
${q.html}
${mates(e)}
<p class="more"><a href="${BASE}team/${t.code}/">${esc(t.zh)}全隊成績 →</a></p>`,
  });
}

// ---------------------------------------------------------------------------
// 選手索引 /players/
// 為什麼要有:124 個個人頁原本只能從排行榜或球隊表格點進去,少了一個「全部在這裡」
// 的入口 —— 對讀者是,對爬蟲也是(每多一條合理的內鏈,那一頁就多一條被爬到的路)。
// ---------------------------------------------------------------------------
function playersIndex() {
  const byTeam = new Map();
  for (const e of PIDX.values()) {
    if (!byTeam.has(e.t.code)) byTeam.set(e.t.code, []);
    byTeam.get(e.t.code).push(e);
  }
  const block = (lg) => league.teams.filter((t) => t.league === lg).map((t) => {
    const es = (byTeam.get(t.code) || []).sort((a, b) => b.ranks.length - a.ranks.length);
    if (!es.length) return "";
    return `<div class="rgrp"><h3><a href="${BASE}team/${t.code}/">${esc(t.zh)}</a>(${es.length})</h3>
<p class="mates">${es.map((e) => `<a href="${BASE}player/${encodeURIComponent(e.slug)}/">${esc(e.zh)}</a>`).join("")}</p></div>`;
  }).join("");
  page({
    path: "/players/",
    jsonLd: [crumbs([["日本職棒情報站", "/"], ["選手", "/players/"]])],
    image: ogCard({
      file: "players.png",
      title: `${SEASON} 年選手一覽`,
      sub: "一軍主力的逐年成績與生涯合計,依球團整理",
      stats: [[PIDX.size, "個人頁"], [league.teams.reduce((a, t) => a + t.players.length, 0), "位選手"],
              [12, "球團"]],
    }),
    title: `${SEASON} 年日職選手成績一覽 ${PIDX.size} 人｜日本職棒情報站`,
    h1: `${SEASON} 年選手一覽`,
    desc: `${SEASON} 年日本職棒一軍主力 ${PIDX.size} 位選手,依球團整理。點名字可看該選手的一軍、二軍成績,以及 ${pastYears[pastYears.length - 1]} 年以來的逐年紀錄與合計。`,
    body: `<p class="lead">這裡收的是<b>在一軍出賽過</b>的 ${PIDX.size} 位選手 —— ${SEASON} 年或 ${pastYears[pastYears.length - 1]} 年以來任何一年有一軍紀錄都算,
加上進入各項排行前十的人;在日本職棒的台灣球員不受這個門檻限制,全部都有個人頁。
只有二軍紀錄的選手目前沒有個人頁,他們的成績在各球團頁上。
全部 ${league.teams.reduce((a, t) => a + t.players.length, 0)} 位選手的成績在各球團頁上。</p>
${standings.leagues.map((lg) => `<section><h2>${esc(lg.name)}</h2>${block(lg.id)}</section>`).join("")}`,
  });
}

// 年度別成績的表彰項目 → 本站的排行項目。只有這 7 項對得起來;
// 安打、上壘率、救援成功、中繼成功點**官方的年度別表彰裡沒有**(最多安打 1994 年才
// 成為正式表彰項目),所以那四項的歷年第一只能從 2017 年起算 —— 那是來源的限制,
// 要在頁面上講明白,不能讓讀者以為本站漏抓了八十年。
const HIST_AWARD_CAT = {
  "首位打者": "avg", "最多本塁打": "hr", "最多打点": "rbi", "最多盗塁": "sb",
  "最優秀防御率": "era", "最多勝利": "w", "最多奪三振": "so",
};
/** {項目: {年: {聯盟代碼: [{name, team, value}]}}} —— 1939–2026 */
const HIST_LEAD = (() => {
  const out = {};
  for (const [ys, v] of Object.entries(YEARLY)) {
    for (const lg of v.leagues) {
      for (const r of (lg.awards?.rows || [])) {
        const cat = HIST_AWARD_CAT[r[0]];
        if (!cat) continue;
        const team = String(r[2] || "").replace(/[()（）]/g, "");
        ((out[cat] ||= {})[ys] ||= {})[lg.id] ||= [];
        out[cat][ys][lg.id].push({ name: r[1], team, value: r[4] || "" });
      }
    }
  }
  return out;
})();
// 年度別成績有、但本站沒有對應排行項目的表彰(最高勝率);以及 MVP 與新人王。
// 這幾項不開單項頁(當季沒有對應的排行資料,開了會是半頁空的),但歷年表在年度頁上。
const HIST_LG_ORDER = ["c", "p", "jbl"];
const HIST_LG_YEARS = (() => {
  const out = {};
  for (const [ys, v] of Object.entries(YEARLY)) {
    for (const lg of v.leagues) (out[lg.id] ||= []).push(Number(ys));
  }
  for (const k of Object.keys(out)) out[k].sort((a, b) => b - a);
  return out;
})();

// ---------------------------------------------------------------------------
// 單項排行 /leaders/{項目}/
//
// 為什麼要拆:/leaders/ 一頁塞 11 個項目、22 張表、36KB —— 一頁只能排一個詞,
// 現在那頁在跟自己搶 11 個關鍵字。而「日職全壘打王」想知道的是全壘打這一件事的
// 當季前十**和**歷年第一,那在站上本來要跨 /leaders/ 與 10 個年度頁才拼得出來。
//
// 每頁三塊,**後兩塊是 npb.jp 沒有的**:
//  ① 當季兩聯盟前十(和 /leaders/ 同一份資料)
//  ② 歷年第一名一覽(把 10 個年度頁上的同一欄併成一張表)
//  ③ 十年間進榜次數最多的人 —— 這是本站自己從 archive 數出來的,官方沒有這種統計
// ---------------------------------------------------------------------------
// 王者的通稱。沒有通稱的項目(上壘率、中繼成功點)留空,**不要自己造一個**
// 「上壘率王」這種沒人在講的詞 —— 標題寫一個沒人搜的詞等於浪費那個位置。
const CROWN = {
  avg: "打擊王", hr: "全壘打王", rbi: "打點王", h: "安打王", sb: "盜壘王",
  era: "防禦率王", w: "勝投王", so: "奪三振王", sv: "救援王",
};
const RATE_CATS = new Set(["avg", "obp", "era"]);   // 有規定打席/投球局門檻的項目

function leaderCatPages() {
  const years = [String(SEASON), ...pastYears];
  const data = Object.fromEntries(years.map((y) => [y, y === String(SEASON)
    ? standings
    : JSON.parse(readFileSync(join(ARCHIVE, `npb_standings_${y}.json`), "utf8"))]));
  const cats = standings.leagues[0].leaders.map((c) => [c.key, c.name]);
  const catOf = (y, lgId, k) => data[y].leagues.find((l) => l.id === lgId)?.leaders.find((c) => c.key === k);


  for (const [key, name] of cats) {
    const crown = CROWN[key] || "";
    // ② 歷年第一名:年度 × 兩聯盟
    // ② 歷年第一名。**七個項目接得到 1939 年**(官方年度別成績的表彰段),
    // 其餘四項(安打、上壘率、救援成功、中繼成功點)官方那一段沒有,只能從 2017 起算。
    const hist = HIST_LEAD[key] || null;
    const histYears = hist
      ? Object.keys(hist).map(Number).sort((a, b) => b - a)
      : years.map(Number).sort((a, b) => b - a);
    // 哪幾個聯盟欄要畫:1950 年起央聯洋聯,1939–1949 只有日本野球連盟。
    // 全部年份併成一張表時三欄都要在,否則 1949 以前那十列會整列空白。
    const histLgs = hist
      ? HIST_LG_ORDER.filter((id) => (HIST_LG_YEARS[id] || []).length)
      : standings.leagues.map((l) => l.id);
    const lgHead = (id) => LG_YJ[id] || (standings.leagues.find((l) => l.id === id)?.name) || id;
    const cellFor = (y, id) => {
      if (hist) {
        const rows = hist[String(y)]?.[id];
        if (!rows?.length) return null;
        return rows.map((r) => `${rankName(r.name, teamZh(r.team))}`
          + `<span class="lt">${esc(awTeamZh(r.team))}</span>`
          + `${r.value ? `<span class="lv"> ${esc(r.value)}</span>` : ""}`).join("、");
      }
      const rows = (catOf(String(y), id, key)?.rows || []).filter((r) => r.rank === 1);
      if (!rows.length) return null;
      return rows.map((r) => `${rankName(r.name, r.team)}<span class="lv"> ${esc(r.value)}</span>`).join("、");
    };
    const firstTbl = `<div class="tw"><table class="stat">
<thead><tr><th class="sticky-l">年度</th>${histLgs.map((id) => `<th>${esc(lgHead(id))}</th>`).join("")}</tr></thead>
<tbody>${histYears.map((y) => `<tr><th class="sticky-l">${y === SEASON ? y
      : `<a href="${BASE}standings/${y}/">${y}</a>`}</th>`
      + histLgs.map((id) => `<td>${cellFor(y, id) ?? "—"}</td>`).join("") + `</tr>`).join("")}</tbody></table></div>`;

    // ②b 歷代獲得次數最多的人。只有接得到 1939 年的那七項才算得出來。
    // 跟下面那張「進榜次數」不一樣:這張數的是**拿第一名的次數**(1939–2026),
    // 那張數的是進入前十的次數(2017–2026,因為前十名的資料只回補到那年)。
    const crownTally = (() => {
      if (!hist) return null;
      const m = new Map();
      for (const [ys, byLg] of Object.entries(hist)) {
        for (const [id, rows] of Object.entries(byLg)) {
          for (const r of rows) {
            const k = nkey(r.name);
            if (!m.has(k)) m.set(k, { raw: r.name, team: r.team, n: 0, ys: [] });
            const t = m.get(k);
            t.n += 1;
            t.ys.push(Number(ys));
            t.team = r.team;
          }
        }
      }
      const top = [...m.values()].filter((t) => t.n > 1)
        .sort((a, b) => b.n - a.n || Math.max(...b.ys) - Math.max(...a.ys)).slice(0, 15);
      if (!top.length) return null;
      return `<div class="tw"><table class="stat">
<thead><tr><th class="sticky-l">選手</th><th>次數</th><th>年份</th></tr></thead>
<tbody>${top.map((t) => `<tr><th class="sticky-l">${rankName(t.raw, teamZh(t.team))}</th>`
        + `<td class="n">${t.n}</td><td class="n">${t.ys.slice().sort((a, b) => a - b).join("、")}</td></tr>`).join("")}</tbody></table></div>`;
    })();

    // ③ 進榜次數。用**名字**當 key,不帶球隊 —— 換隊的人換的是球隊不是人,
    // 帶著球隊數會把同一個人拆成兩三個。同名不同人因此會被併在一起,所以
    // 下面的說明要寫出這個限制,不要讓讀者以為這是查核過的生涯統計。
    const tally = new Map();
    for (const y of years) {
      for (const l of standings.leagues) {
        for (const r of (catOf(y, l.id, key)?.rows || [])) {
          const k = nkey(r.name);
          if (!tally.has(k)) tally.set(k, { raw: r.name, team: r.team, n: 0, best: 99, wins: 0, ys: [] });
          const t = tally.get(k);
          t.n += 1;
          t.best = Math.min(t.best, r.rank || 99);
          if (r.rank === 1) t.wins += 1;
          t.ys.push(y);
          t.team = r.team;   // 留最後一次上榜的球隊,連結才連得到現在那一頁
        }
      }
    }
    const top = [...tally.values()].sort((a, b) => b.n - a.n || b.wins - a.wins || a.best - b.best).slice(0, 15);
    const tallyTbl = top.length ? `<div class="tw"><table class="stat">
<thead><tr><th class="sticky-l">選手</th><th>進榜次數</th><th>其中第一</th><th>最佳名次</th><th>年份</th></tr></thead>
<tbody>${top.map((t) => `<tr><th class="sticky-l">${rankName(t.raw, t.team)}</th>`
      + `<td class="n">${t.n}</td><td class="n">${t.wins || "—"}</td><td class="n">${t.best}</td>`
      + `<td class="n">${t.ys.slice().sort().join("、")}</td></tr>`).join("")}</tbody></table></div>` : "";

    const others = cats.filter(([k]) => k !== key);
    const now = standings.leagues.map((l) => {
      const c = catOf(String(SEASON), l.id, key);
      const top1 = c?.rows?.find((r) => r.rank === 1);
      return top1 ? `${l.name}${crown || `${name}第一`}是${zhName(nkey(top1.name))}(${top1.team},${top1.value})` : "";
    }).filter(Boolean).join("、");

    const q = faq([
      [`${SEASON} 年日職${name}第一名是誰?`, now ? `${now}。` : ""],
      [`這個排行怎麼來的?`, `取自 npb.jp 官方的各年度排行頁,每天清晨自動更新一次,兩聯盟各取前十名。`
        + (RATE_CATS.has(key) ? `${name}是率類項目,官方只列達規定打席/投球局數的選手,本站照官方的名單,不自行放寬。` : "")],
      [`歷年${crown || `${name}第一`}有哪些人?`,
        `本站收錄 ${histYears[histYears.length - 1]}–${histYears[0]} 年共 ${histYears.length} 個球季,各聯盟的第一名都列在這一頁上。`
        + (hist ? "" : `${name}這一項官方的年度別表彰段沒有,所以只能從 ${histYears[histYears.length - 1]} 年起算。`)],
      [`進榜次數是什麼意思?`, `${pastYears[pastYears.length - 1]}–${SEASON} 年間進入該聯盟${name}前十名的次數,`
        + `由本站從各年度排行頁數出來 —— npb.jp 沒有這種跨年統計。同名球員會被併在一起。`
        + (hist ? `這跟「歷代${crown || `${name}第一`}次數」不一樣:後者數的是拿第一名的次數,涵蓋 ${histYears.length} 季。` : "")],
    ]);

    page({
      path: `/leaders/${key}/`,
      crumb: [["首頁", "/"], ["個人排行", "leaders/"], [name, ""]],
      jsonLd: [
        crumbs([["日本職棒情報站", "/"], ["個人排行榜", "/leaders/"], [`${name}排行`, `/leaders/${key}/`]]),
        ...(q.ld ? [q.ld] : []),
      ],
      image: ogCard({
        file: `lc-${key}.png`,
        title: `日職${name}排行`,
        sub: `${SEASON} 年兩聯盟前十與 ${histYears[histYears.length - 1]}–${histYears[0]} 年歷年第一`,
        lines: standings.leagues.map((l) => {
          const t1 = catOf(String(SEASON), l.id, key)?.rows?.find((r) => r.rank === 1);
          return t1 ? `${l.name}　${zhName(nkey(t1.name))}　${t1.value}` : "";
        }).filter(Boolean),
      }),
      title: `${SEASON} 年日職${name}排行與歷代${crown || `${name}第一`}｜日本職棒情報站`,
      h1: `日職${name}排行`,
      desc: `${SEASON} 年日本職棒中央聯盟、太平洋聯盟${name}排行前十${now ? `(${now})` : ""},`
        + `以及 ${histYears[histYears.length - 1]}–${histYears[0]} 年歷年${crown || `${name}第一名`}`
        + `${crownTally ? `與歷代拿下次數最多的選手` : ""}。`,
      body: `<p class="lead">${SEASON} 年${name}兩聯盟前十名,以及 ${histYears[histYears.length - 1]}–${histYears[0]} 年`
        + `${histYears.length} 個球季的歷年第一。${now ? `<br>${SEASON} 年:<b>${esc(now)}</b>` : ""}</p>
<section><h2>${SEASON} 年${esc(name)}排行(前十)</h2>
<div class="lgrid wide">${standings.leagues.map((l) => {
        const c = catOf(String(SEASON), l.id, key);
        if (!c) return "";
        // leaderCard 的標題是項目名,這裡一頁只有一個項目、要分的是聯盟,所以改掛聯盟名
        return leaderCard({ ...c, name: l.name }, 10);
      }).join("")}</div>
${RATE_CATS.has(key) ? `<p class="note">${esc(name)}是率類項目,npb.jp 官方只列達規定打席/投球局數者,本站照官方名單。</p>` : ""}</section>

<section><h2>歷年${esc(crown || `${name}第一名`)}(${histYears[histYears.length - 1]}–${histYears[0]})</h2>
${firstTbl}
<p class="note">同一項有兩人以上並列第一時全部列出。點年份看該年度的完整成績。
${hist ? `${histYears[histYears.length - 1]}–${histYears[0]} 年共 ${histYears.length} 季,取自 npb.jp 年度別成績頁的表彰段;
1939–1949 年是兩聯盟分裂前的日本野球連盟。
官方在那一段自己註明:<b>實際的表彰有無與名稱可能與此不同</b> —— 這裡列的是那一年該項目成績的第一名,不等於當年正式頒發的獎項。`
        : `<b>這一項只有 ${histYears[histYears.length - 1]} 年起</b>:官方年度別成績的表彰段沒有${esc(name)}這一項
(最多安打要到 1994 年才成為正式表彰項目),<b>那是來源的限制,不是本站漏抓</b>。`}</p></section>

${crownTally ? `<section><h2>歷代${esc(crown || `${name}第一`)}次數最多的人</h2>
${crownTally}
<p class="note">${histYears[histYears.length - 1]}–${histYears[0]} 年間拿下${esc(name)}第一名的次數,兩聯盟合計,只列兩次以上。
<b>這是本站從各年度表彰段數出來的,npb.jp 沒有這種跨年統計。</b>
用名字比對,所以同名球員會被併在一起;並列第一的年份雙方都算一次。</p></section>` : ""}

${tallyTbl ? `<section><h2>這 ${years.length} 年進榜前十次數最多的人</h2>
${tallyTbl}
<p class="note">算法:${pastYears[pastYears.length - 1]}–${SEASON} 年間進入所屬聯盟${esc(name)}<b>前十名</b>的次數,
兩聯盟合併計算(換聯盟的人兩邊都算)。
<b>跟上面那張不是同一件事</b>:上面數的是拿第一名的次數、涵蓋 ${histYears.length} 季;
這一張數的是進前十的次數,只涵蓋 ${years.length} 季 —— 因為前十名的逐年資料本站只回補到
${pastYears[pastYears.length - 1]} 年,更早的年份官方年度別成績頁只給該項目的第一名。
一樣是用名字比對,<b>同名球員會被併在一起</b>,也不是生涯統計。</p></section>` : ""}

<section><h2>其他項目</h2><p class="mates">${
        others.map(([k, n]) => `<a href="${BASE}leaders/${k}/">${esc(n)}</a>`).join("")
      }</p></section>
${q.html}
<p class="more"><a href="${BASE}leaders/">${SEASON} 年 11 個項目總覽 →</a>　<a href="${BASE}champions/">歷年各項王者一覽 →</a></p>`,
    });
  }
  return cats;
}

// ---------------------------------------------------------------------------
// 歷年表彰 /awards/
//
// 來源:public/data/award_pages.json(scripts/fetch_award_pages.py,npb.jp 官方
// /award/{年}/,2002–2026)。這跟 /leaders/ 的「歷年第一」**不是同一件事**:
//   /leaders/{項目}/  該年該項目成績的第一名,1939 年起,官方自己註明「実際の
//                     表彰の有無、名称とは異なる場合があります」
//   /awards/          **實際頒發的獎項**,2002 年起,包含記者投票選出來的
//                     最有價值球員、最佳新人、最佳九人,以及金手套、沢村賞
// 兩邊的說明文字互相指向對方 —— 不講清楚的話,同一個人在兩頁出現兩種身分會像錯誤。
//
// **得獎者用 npb.jp 的選手編號對回球員頁,不是用名字。** 表彰頁上每個得獎者都連到
// /bis/players/{id}.html,而那個 id 跟 league.json 的 id 是同一組號碼 —— 名字會有
// 全形空白、異體字、改名、同名同姓,編號不會。2002–2005 年的頁面沒有選手連結
// (當年是 <div> 不是 <a>),那四年退回名字比對。
// ---------------------------------------------------------------------------
const AWP = existsSync(join(ROOT, "public/data/award_pages.json"))
  ? JSON.parse(readFileSync(join(ROOT, "public/data/award_pages.json"), "utf8"))
  : null;
const AWP_YEARS = AWP ? Object.keys(AWP.years).map(Number).sort((a, b) => b - a) : [];

/** 獎項名稱逐年漂移,**比對前要正規化**:
 *    最優秀選手(2002–2014) / 最優秀選手賞(2015–)
 *    ベストナイン （投手）(2008,中間一個全形空白) / ベストナイン賞（投手）
 *  NFKC 會把全形括號變成半形,所以正規化後是「ベストナイン(投手)」。
 *  **只拿來比對,不拿來顯示** —— 剝掉「賞」之後「功労賞」會變成「功労」。 */
const awKey = (s) => String(s || "").normalize("NFKC").replace(/\s/g, "").replace(/賞(?=\(|$)/g, "");

// 同一個獎改過名字的,歸到同一個 key,否則一個獎會散成三頁
const AW_ALIAS = {
  "最多本塁打": "最多本塁打者", "最多打点": "最多打点者", "最多盗塁": "最多盗塁者",
  "最高出塁率": "最高出塁率者", "最多奪三振投手": "最多三振奪取投手",
  "カムバック": "カムバック選手", "優勝監督": "最優秀監督",
  "ベストナイン(ベストDH)": "ベストDH(指名打者)",
  "最優秀投手(13勝以上の勝率第1位投手)": "勝率第一位投手",
};
const awk = (s) => { const k = awKey(s); return AW_ALIAS[k] || k; };

const AW_ZH = {
  "最優秀選手": "最有價值球員", "最優秀新人": "最佳新人",
  "ベストナイン(投手)": "最佳九人(投手)", "ベストナイン(捕手)": "最佳九人(捕手)",
  "ベストナイン(一塁手)": "最佳九人(一壘手)", "ベストナイン(二塁手)": "最佳九人(二壘手)",
  "ベストナイン(三塁手)": "最佳九人(三壘手)", "ベストナイン(遊撃手)": "最佳九人(游擊手)",
  "ベストナイン(外野手)": "最佳九人(外野手)", "ベストDH(指名打者)": "最佳指定打擊",
  "最優秀防御率投手": "防禦率第一", "最多勝利投手": "最多勝投", "勝率第一位投手": "勝率第一",
  "最優秀中継ぎ投手": "最佳中繼投手", "最多セーブ投手": "最多救援", "最多三振奪取投手": "最多奪三振",
  "最優秀投手": "最優秀投手", "最優秀救援投手": "最優秀救援投手",
  "首位打者": "首位打者", "最多安打者": "最多安打", "最多本塁打者": "最多全壘打",
  "最多打点者": "最多打點", "最高出塁率者": "最高上壘率", "最多盗塁者": "最多盜壘",
  "最優秀監督": "最佳總教練", "カムバック選手": "最佳復出球員", "新人特別": "新人特別賞",
  "優秀新人": "優秀新人賞", "新人選手特別": "新人選手特別賞",
  "沢村栄治": "沢村榮治賞", "正力松太郎": "正力松太郎賞", "長嶋茂雄": "長嶋茂雄賞",
  "正力松太郎(特別賞)": "正力松太郎賞(特別賞)",
  "投手": "投手", "捕手": "捕手", "一塁手": "一壘手", "二塁手": "二壘手",
  "三塁手": "三壘手", "遊撃手": "游擊手", "外野手": "外野手", "指名打者": "指定打擊",
  // 聯盟特別表彰那一段。這些是普通名詞不是專有球隊名,換成繁體寫法沒有「自己音譯」的風險。
  // リーグ特別賞(2018–2022)與連盟特別賞(2009–2010)官方寫法不同、意思相同,
  // 而且從來沒有在同一年同一聯盟一起出現過,所以併成同一個中文名不會在同一張表裡撞名。
  "功労": "功勞獎", "特別功労": "特別功勞獎", "特別": "特別獎",
  "会長特別": "會長特別獎", "リーグ特別": "聯盟特別獎", "連盟特別": "聯盟特別獎",
  "功労(セ・パ両リーグ功労賞)": "功勞獎(央洋兩聯盟)",
  "審判員奨励": "審判員獎勵獎", "スピードアップ": "比賽加速獎",
  "三冠王": "三冠王", "三冠王記念": "三冠王紀念獎",
  // 下面四個是某一年為了一項紀錄特設的表彰,一次性的,整串當成名稱處理
  "シーズン最多本塁打55": "單季最多全壘打 55 支",
  "シーズン最多長打88": "單季最多長打 88 支",
  "シーズン最多連続試合セーブポイント33": "連續 33 場比賽拿下救援點",
  "連続イニング奪三振28": "連續 28 局奪三振",
};
// 守位的中日對照另外列一份:金手套頁的 award 就是守位,排序也要照守備位置
const AW_POS = ["投手", "捕手", "一塁手", "二塁手", "三塁手", "遊撃手", "外野手", "指名打者"];

const AWP_LG = { "セントラル・リーグ": "c", "パシフィック・リーグ": "p" };

/** 攤平成一筆一列。kind = league(聯盟表彰) / glove(金手套) / special(正力・沢村・長嶋) */
const AWP_ROWS = (() => {
  const out = [];
  if (!AWP) return out;
  for (const [ys, v] of Object.entries(AWP.years)) {
    const year = Number(ys);
    for (const lg of ["c", "p"]) {
      for (const r of v.league?.[lg] || []) {
        out.push({ year, kind: "league", lg, section: r.section, ...r, key: awk(r.award) });
      }
    }
    for (const r of v.glove || []) {
      out.push({ year, kind: "glove", lg: AWP_LG[r.sub] || "", section: "三井ゴールデン・グラブ賞", ...r, key: awk(r.award) });
    }
    for (const r of v.special || []) {
      out.push({ year, kind: "special", lg: "", section: r.section, ...r, key: awk(r.award) });
    }
  }
  return out;
})();

/** 顯示名:中文對照優先,沒有對照就用**官方最近一年的寫法** ——
 *  不要印正規化之後的字根(「功労賞」會變成「功労」)。 */
const AW_OFFICIAL = (() => {
  const m = new Map();
  for (const r of [...AWP_ROWS].sort((a, b) => a.year - b.year)) m.set(r.key, r.award);
  return m;
})();
const awLabel = (key) => AW_ZH[key] || AW_OFFICIAL.get(key) || key;

/** 選手編號 → 個人頁。2002–2005 沒有編號,退回名字(同名的人不猜,直接印名字)。 */
const PIDX_BY_ID = new Map([...PIDX.values()].map((e) => [String(e.p.id), e]));
// 從缺的年份官方把「（該当者なし）」寫在人名欄(最佳復出球員有六年如此)。
// 那是一個狀態不是一個人,照人名處理會變成一個連不到任何地方的假名字。
const AW_NONE = /^[（(]?該当(者)?なし[）)]?$/;

function awName(r) {
  if (AW_NONE.test(String(r.name || "").trim())) return '<span class="lt">從缺</span>';
  const e = (r.pid && PIDX_BY_ID.get(String(r.pid))) || byName.get(nkey(r.name));
  const zh = e ? e.zh : zhName(nkey(r.name));
  return e ? `<a href="${BASE}player/${encodeURIComponent(e.slug)}/">${esc(zh)}</a>` : esc(zh);
}
// 投票結果表上的球團是**一個字的簡稱**(近年)或全名(早年)。現役十二隊給中文短名;
// 已經解散或改名的隊(ダ=福岡ダイエー、近=大阪近鉄、横=横浜)先還原成官方全名,
// 再交給 teamZh —— 查不到通用中文譯名的就留日文原名,不自行音譯(team_zh.json 的規矩)。
const AW_TEAM_ABBR = {
  "神": "阪神", "巨": "読売", "ディ": "横浜DeNA", "ヤ": "東京ヤクルト", "広": "広島東洋", "中": "中日",
  "ソ": "福岡ソフトバンク", "日": "北海道日本ハム", "オ": "オリックス", "楽": "東北楽天", "西": "埼玉西武", "ロ": "千葉ロッテ",
  "ダ": "福岡ダイエー", "近": "大阪近鉄", "横": "横浜",
};
const awTeamZh = (t) => {
  const k = String(t || "").trim();
  if (!k) return "";
  const full = AW_TEAM_ABBR[k] || k;
  return teamZh(full) || full;
};
const awTeam = (r) => (r.team ? `<span class="lt">${esc(awTeamZh(r.team))}</span>` : "");

// npb.jp 的備註欄寫兩種東西:成績(防御率 1.85)與受賞次數(2年連続3度目)。
// 兩種都是日文,**這個站是繁體中文的**,原樣印出來等於要讀者自己翻。
const AW_STAT_ZH = {
  "防御率": "防禦率", "勝率": "勝率", "勝利": "勝投", "セーブ": "救援成功",
  "セーブポイント": "救援點", "ホールドポイント": "中繼成功點", "リリーフポイント": "中繼點",
  "ホールド": "中繼", "奪三振": "奪三振", "打率": "打擊率", "安打": "安打",
  "本塁打": "全壘打", "打点": "打點", "出塁率": "上壘率", "盗塁": "盜壘", "長打率": "長打率",
};
/** 受賞次數。看不懂的寫法照原樣印 —— 猜錯比不翻更糟。 */
function awTimesZh(raw) {
  let t = String(raw || "").trim();
  if (!t) return "";
  // 「初受賞（他に一塁手で1度）」:括號裡是以別的守位得過幾次
  let extra = "";
  const ex = t.match(/[（(]他に(.+?)で(\d+)度[）)]/);
  if (ex) {
    extra = `(另有 ${ex[2]} 次以${AW_ZH[awKey(ex[1])] || ex[1]}入選)`;
    t = t.replace(ex[0], "").trim();
  }
  let m;
  if ((m = t.match(/^(\d+)年連続(\d+)度目$/))) return `連續 ${m[1]} 年、第 ${m[2]} 次${extra}`;
  if ((m = t.match(/^(\d+)年ぶり(\d+)度目$/))) return `睽違 ${m[1]} 年、第 ${m[2]} 次${extra}`;
  if ((m = t.match(/^(\d+)度目$/))) return `第 ${m[1]} 次${extra}`;
  if (/^初(受賞)?$/.test(t)) return `初次獲獎${extra}`;
  return t + extra;
}
/** 備註的一段:開頭是成績項目就翻成績,否則當成受賞次數 */
function awNoteZh(n) {
  const m = String(n || "").trim().match(/^([^\s\u3000]+)[\s\u3000]+(.+)$/);
  if (m && AW_STAT_ZH[m[1]]) return `${AW_STAT_ZH[m[1]]} ${m[2]}`;
  return awTimesZh(n);
}
/** 一列的備註。2002–2005 年成績與受賞次數寫在同一格(用 <br> 分隔),所以會有兩段。 */
const awNotes = (r) => (r.notes || []).map(awNoteZh).filter(Boolean).join("・");

/** 這個人拿過的獎(新的在前)。鍵是選手編號,**沒有編號的年份另外用名字補一份**。 */
const AWP_BY_ID = (() => {
  const m = new Map();
  for (const r of AWP_ROWS) {
    if (!r.pid) continue;
    const k = String(r.pid);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  for (const v of m.values()) v.sort((a, b) => b.year - a.year);
  return m;
})();
const AWP_BY_NAME = (() => {
  const m = new Map();
  for (const r of AWP_ROWS) {
    if (r.pid) continue;              // 有編號的已經在上面那份裡了,不要重複
    const k = nkey(r.name);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  for (const v of m.values()) v.sort((a, b) => b.year - a.year);
  return m;
})();

/** 球員頁的獲獎紀錄。兩份索引都查:2006 年起靠編號,2002–2005 靠名字。 */
function awardsOf(p) {
  const byId = AWP_BY_ID.get(String(p.id)) || [];
  const byNm = AWP_BY_NAME.get(nkey(p.name_ja)) || [];
  return [...byId, ...byNm].sort((a, b) => b.year - a.year);
}

/** 金手套那一頁的「獎項」就是守位,單獨印「一壘手」看不出是什麼獎 */
const awFullLabel = (r) => (r.kind === "glove"
  ? `三井金手套獎(${AW_ZH[r.key] || r.key})`
  : awLabel(r.key));

/** 球員頁的獲獎紀錄。**一年一列** —— 一獎一列的話 2026 年的佐藤輝明會有六行「2026 年」。 */
function awardsBlockOf(p) {
  const aw = awardsOf(p);
  if (!aw.length) return "";
  const byY = new Map();
  for (const r of aw) {
    if (!byY.has(r.year)) byY.set(r.year, []);
    byY.get(r.year).push(r);
  }
  return `<section><h2>獲獎紀錄</h2>
<div class="tw"><table class="stat awt">
<thead><tr><th class="sticky-l">年度</th><th>獎項</th></tr></thead>
<tbody>${[...byY.entries()].map(([y, list]) =>
    `<tr><th class="sticky-l"><a href="${BASE}awards/${y}/">${y}</a></th><td>${
      list.map((r) => esc(awFullLabel(r))).join("、")}</td></tr>`).join("")}</tbody></table></div>
<p class="note">取自 npb.jp 官方表彰頁(<a href="${BASE}awards/">${AWP_YEARS[AWP_YEARS.length - 1]}–${AWP_YEARS[0]} 年</a>),
是<b>實際頒發的獎項</b>,含記者投票選出的最有價值球員、最佳新人、最佳九人,以及金手套與成績獎。
得獎者用 npb.jp 的選手編號對回本站的球員頁,所以改名、換隊都不會對錯;
2002–2005 年的官方頁沒有選手連結,那四年只能用名字比對。
<b>${AWP_YEARS[AWP_YEARS.length - 1]} 年以前沒有</b> —— 官方沒有那之前的表彰頁,這是來源的限制。</p></section>`;
}

/** 得獎次數統計。有編號的用編號數(改名、同名同姓都不會算錯),
 *  2002–2005 沒有編號的只能用名字 —— 那四年的同名同姓會被併在一起,頁面上要講。 */
function awTally(rows, min = 2, top = 15) {
  const m = new Map();
  for (const r of rows) {
    if (AW_NONE.test(String(r.name || "").trim())) continue;   // 從缺不是一個人
    const k = r.pid ? `#${r.pid}` : nkey(r.name);
    if (!m.has(k)) m.set(k, { r, n: 0, ys: [] });
    const t = m.get(k);
    t.n += 1;
    if (!t.ys.includes(r.year)) t.ys.push(r.year);
  }
  return [...m.values()].filter((t) => t.n >= min)
    .sort((a, b) => b.n - a.n || b.ys[0] - a.ys[0]).slice(0, top);
}
function awTallyList(rows, label) {
  const t = awTally(rows);
  if (!t.length) return "";
  return `<section><h2>${esc(label)}</h2>
<div class="tw"><table class="stat">
<thead><tr><th class="sticky-l">選手</th><th>次數</th><th>年份</th></tr></thead>
<tbody>${t.map((x) => `<tr><th class="sticky-l">${awName(x.r)}</th><td class="n">${x.n}</td>`
    + `<td class="n">${x.ys.slice().sort((a, b) => a - b).join("、")}</td></tr>`).join("")}</tbody></table></div>
<p class="note">同一個人用 npb.jp 的選手編號累計,所以改過名字、換過球隊都算在一起。
2002–2005 年的官方表彰頁沒有選手連結,那四年只能用名字比對,<b>同名同姓會被併在一起</b>。</p></section>`;
}

/** 年度 × 兩聯盟的得主表(最有價值球員、最佳新人、最佳總教練用這一種) */
function awByLeagueTable(rows, lgs) {
  const byYear = new Map();
  for (const r of rows) {
    if (!byYear.has(r.year)) byYear.set(r.year, {});
    (byYear.get(r.year)[r.lg || "-"] ||= []).push(r);
  }
  const years = [...byYear.keys()].sort((a, b) => b - a);
  const cell = (list) => (list?.length
    ? list.map((r) => { const n = awNotes(r); return `${awName(r)}${awTeam(r)}${n ? `<span class="lv"> ${esc(n)}</span>` : ""}`; }).join("、")
    : "—");
  return `<div class="tw"><table class="stat awt">
<thead><tr><th class="sticky-l">年度</th>${lgs.map(([, n]) => `<th>${esc(n)}</th>`).join("")}</tr></thead>
<tbody>${years.map((y) => `<tr><th class="sticky-l"><a href="${BASE}awards/${y}/">${y}</a></th>`
    + lgs.map(([id]) => `<td>${cell(byYear.get(y)[id])}</td>`).join("") + `</tr>`).join("")}</tbody></table></div>`;
}

/** 年度 × 守位的得主表(最佳九人、金手套用這一種),一個聯盟一張 */
function awGridTable(rows) {
  const poss = AW_POS.filter((p) => rows.some((r) => r.key.includes(p)));
  const byYear = new Map();
  for (const r of rows) {
    if (!byYear.has(r.year)) byYear.set(r.year, {});
    const pos = poss.find((p) => r.key.includes(p)) || "";
    (byYear.get(r.year)[pos] ||= []).push(r);
  }
  const years = [...byYear.keys()].sort((a, b) => b - a);
  return `<div class="tw tall" tabindex="0" role="region" aria-label="歷年得主表">
<table class="stat awt">
<thead><tr><th class="sticky-l">年度</th>${poss.map((p) => `<th>${esc(AW_ZH[p] || p)}</th>`).join("")}</tr></thead>
<tbody>${years.map((y) => `<tr><th class="sticky-l"><a href="${BASE}awards/${y}/">${y}</a></th>`
    + poss.map((p) => {
      const list = byYear.get(y)[p];
      // 外野手一年三個人,擠在同一格 —— 畫成三欄的話其他守位每一列都要留兩個空格
      return `<td>${list?.length ? list.map((r) => awName(r)).join("、") : "—"}</td>`;
    }).join("") + `</tr>`).join("")}</tbody></table></div>`;
}

// 哪些獎要自己一頁。長嶋茂雄賞 2026 才設立、只有一筆,還不值得一頁 ——
// 它在年度頁與 /awards/ 上都看得到,等有三五年再說。
const AW_PAGES = [
  { slug: "mvp", keys: ["最優秀選手"], zh: "最有價值球員", alt: "MVP", grid: false },
  { slug: "roy", keys: ["最優秀新人"], zh: "最佳新人", alt: "新人王", grid: false },
  { slug: "best9", prefix: "ベストナイン", extra: ["ベストDH(指名打者)"], zh: "最佳九人", alt: "ベストナイン", grid: true },
  { slug: "glove", kind: "glove", zh: "三井金手套獎", alt: "ゴールデン・グラブ賞", grid: true },
  { slug: "sawamura", keys: ["沢村栄治"], zh: "沢村榮治賞", alt: "沢村賞", npb: true },
  { slug: "shoriki", keys: ["正力松太郎"], zh: "正力松太郎賞", alt: "正力賞", npb: true },
  { slug: "manager", keys: ["最優秀監督"], zh: "最佳總教練", alt: "優勝監督賞", grid: false },
];
const awRowsOf = (spec) => AWP_ROWS.filter((r) => (
  spec.kind ? r.kind === spec.kind
    : spec.prefix ? (r.key.startsWith(spec.prefix) || (spec.extra || []).includes(r.key))
      : spec.keys.includes(r.key)));

function awardCatPages() {
  for (const spec of AW_PAGES) {
    const rows = awRowsOf(spec);
    if (!rows.length) continue;
    const ys = rows.map((r) => r.year);
    const lo = Math.min(...ys), hi = Math.max(...ys);
    const body = spec.grid
      ? standings.leagues.map((lg) => `<section><h2>${esc(lg.name)}歷年${esc(spec.zh)}</h2>${
        awGridTable(rows.filter((r) => r.lg === lg.id))}</section>`).join("")
      : `<section><h2>歷年${esc(spec.zh)}</h2>${awByLeagueTable(rows, spec.npb
        ? [["", "得主"]]
        : standings.leagues.map((l) => [l.id, l.name]))}</section>`;
    const q = faq([
      [`${spec.zh}是什麼獎?`, AW_FAQ[spec.slug] || ""],
      [`${SEASON} 年的${spec.zh}是誰?`, (() => {
        const now = rows.filter((r) => r.year === hi);
        if (!now.length) return "";
        return `${hi} 年:${now.map((r) => `${r.lg ? (LG[r.lg] || "") : ""}${
          spec.grid ? `${AW_ZH[AW_POS.find((p) => r.key.includes(p))] || ""} ` : ""}${zhName(nkey(r.name))}(${awTeamZh(r.team)})`).join("、")}。`;
      })()],
      [`本站的${spec.zh}資料從哪一年開始?`, `${lo} 年。npb.jp 的官方表彰頁最早只到 2002 年${
        spec.slug === "glove" ? ",而金手套那一頁要 2003 年才有" : ""};再往前官方沒有這一組頁面,本站不自行補。`],
    ]);
    page({
      path: `/awards/${spec.slug}/`,
      crumb: [["首頁", "/"], ["歷年表彰", "awards/"], [spec.zh, ""]],
      jsonLd: [crumbs([["日本職棒情報站", "/"], ["歷年表彰", "/awards/"], [spec.zh, `/awards/${spec.slug}/`]]),
        ...(q.ld ? [q.ld] : [])],
      image: ogCard({
        file: `aw-${spec.slug}.png`,
        title: `歷年${spec.zh}`,
        sub: `${lo}–${hi} 年・取自 npb.jp 官方表彰頁`,
        stats: [[hi - lo + 1, "個年度"], [rows.length, "人次"]],
      }),
      title: `日職歷年${spec.zh}得主一覽(${lo}–${hi})｜日本職棒情報站`,
      h1: `歷年${spec.zh}(${lo}–${hi})`,
      desc: `日本職棒${spec.zh}${spec.alt ? `(${spec.alt})` : ""} ${lo} 至 ${hi} 年的歷年得主與獲獎次數,資料取自 npb.jp 官方表彰頁。`,
      body: `${body}
${awTallyList(rows, `歷代${spec.zh}獲獎次數最多的人`)}
<p class="note">取自 npb.jp 官方的 <b>${lo}–${hi} 年表彰頁</b>,是<b>實際頒發的獎項</b>。
這跟<a href="${BASE}leaders/">單項排行</a>上的「歷年第一」不一樣 —— 那裡列的是該年該項目成績的第一名
(接得到 1939 年),官方自己註明成績第一名不等於當年正式頒發的獎項。兩邊的人選多數相同,但不是同一件事。
獎項名稱逐年會改(最優秀選手 → 最優秀選手賞、最多本塁打 → 最多本塁打者賞),本站歸成同一個獎並顯示現行名稱。</p>
${q.html}
<p class="more"><a href="${BASE}awards/">歷年表彰總覽 →</a></p>`,
    });
  }
}

// 獎項說明。**不要從 npb.jp 翻句子過來** —— 規則與門檻是事實,事實不受著作權保護,
// 表達受保護。這幾句是讀過官方規定與表彰頁之後自己寫的。
const AW_FAQ = {
  mvp: "由在籍滿五年的記者投票選出,每位投票人列出第一、二、三名,各給 5、3、1 分,總分最高者當選。兩聯盟各一名。",
  roy: "當年度符合新人資格的選手中,由記者投票選出,兩聯盟各一名;票數分散時可能從缺。日職的新人資格看的是過去的一軍出場紀錄,不是年齡,所以旅外回歸或高齡新人也可能入列。",
  best9: "各守備位置表現最好的選手,由記者投票選出,兩聯盟各一套。外野手取三人不分左中右,洋聯另有指定打擊。這是攻守綜合的評價,不是只看守備。",
  glove: "守備表現的獎項,由記者投票選出,兩聯盟各九名(洋聯不含指定打擊)。1972 年創設,早年叫鑽石獎(ダイヤモンドグラブ賞)。本站只收錄 2003 年起 —— npb.jp 的官方表彰頁最早到那一年。",
  sawamura: "頒給當年度最優秀的先發投手,由專門的選考委員會審議,全日職只有一名,條件嚴格時會從缺。評選有七項參考標準(出賽、完投、勝場、勝率、投球局數、奪三振、防禦率),但不是達標就一定得獎。",
  shoriki: "頒給對日本職棒貢獻最大的個人或團體,選手、總教練都可能獲獎,全日職一名。",
  manager: "率隊拿下聯盟冠軍的總教練,兩聯盟各一名。官方早年叫優勝監督賞,後來改稱最優秀監督賞。",
};

// 官方的分段名稱 → 中文。沒有對照的照原樣印(年代久了官方可能加新的段)。
const AW_SECTION_ZH = {
  "記者投票による表彰": "記者投票選出",
  "記録による表彰": "成績決定",
  "連盟特別表彰": "聯盟特別表彰",
  "審判員表彰": "審判員表彰",
};
const AW_SEC_ORDER = ["記者投票による表彰", "記録による表彰", "連盟特別表彰", "審判員表彰"];

/** 一個聯盟、一個分段的得主表。
 *  note 這一欄在官方頁上身兼兩用:記者投票類寫受賞次數(初受賞 / 2年連続3度目),
 *  成績決定類寫的是那一年的成績(防御率 1.85)。所以欄名不能寫死成其中一種。 */
function awSectionTable(rows) {
  return `<div class="tw"><table class="stat awt">
<thead><tr><th class="sticky-l">獎項</th><th>得主</th><th>備註</th></tr></thead>
<tbody>${rows.map((r) => `<tr><th class="sticky-l">${esc(awLabel(r.key))}</th>`
    + `<td>${awName(r)}${awTeam(r)}</td><td>${esc(awNotes(r))}</td></tr>`).join("")}</tbody></table></div>`;
}

/** 投票結果。MVP 有 1/2/3 位票數與點數,新人王只有得票數。 */
function awVoteTable(v, lgId, kind) {
  const rows = v?.[lgId] || [];
  if (!rows.length) return "";
  const mvp = kind === "mvp";
  const cols = mvp ? ["1 位", "2 位", "3 位", "點數"] : ["得票數"];
  const keys = mvp ? ["v1", "v2", "v3", "pts"] : ["votes"];
  return `<div class="tw"><table class="stat">
<thead><tr><th class="sticky-l">選手</th><th>球團</th>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
<tbody>${rows.map((r) => `<tr><th class="sticky-l">${r.win ? "<b>" : ""}${
    awName(r)}${r.win ? "</b>" : ""}</th><td>${esc(awTeamZh(r.team))}</td>`
    + keys.map((k) => `<td class="n">${esc(r[k] ?? "")}</td>`).join("") + `</tr>`).join("")}</tbody></table></div>`;
}

function awardYearPage(y) {
  const v = AWP.years[String(y)];
  const rows = AWP_ROWS.filter((r) => r.year === y);
  const mvpOf = (lg) => rows.find((r) => r.lg === lg && r.key === "最優秀選手");

  const leagueBlocks = standings.leagues.map((lg) => {
    const mine = rows.filter((r) => r.kind === "league" && r.lg === lg.id);
    if (!mine.length) return "";
    const secs = AW_SEC_ORDER.filter((s) => mine.some((r) => r.section === s))
      .concat([...new Set(mine.map((r) => r.section))].filter((s) => !AW_SEC_ORDER.includes(s)));
    return `<section><h2>${esc(lg.name)}</h2>${secs.map((s) =>
      `<h3>${esc(AW_SECTION_ZH[s] || s)}</h3>${awSectionTable(mine.filter((r) => r.section === s))}`).join("")}</section>`;
  }).join("");

  const glove = rows.filter((r) => r.kind === "glove");
  const gloveBlock = glove.length ? `<section><h2>三井金手套獎</h2>${
    standings.leagues.map((lg) => {
      const mine = glove.filter((r) => r.lg === lg.id);
      return mine.length ? `<h3>${esc(lg.name)}</h3>${awSectionTable(mine)}` : "";
    }).join("")}</section>` : "";

  const special = rows.filter((r) => r.kind === "special");
  const specialBlock = special.length
    ? `<section><h2>全日職獎項</h2>${awSectionTable(special)}
<p class="note">沢村榮治賞有從缺的年份,從缺就不列這一行,不要讀成「本站漏抓」。</p></section>` : "";

  const voteBlock = ["mvp", "roy"].map((kind) => {
    const vv = v.voting?.[kind];
    if (!vv) return "";
    const zh = kind === "mvp" ? "最有價值球員" : "最佳新人";
    const tot = vv.totals || {};
    return `<h3>${esc(zh)}</h3>${standings.leagues.map((lg) => {
      const t = awVoteTable(vv, lg.id, kind);
      if (!t) return "";
      const n = Object.entries(tot).map(([k, o]) => `${k} ${o[lg.id]}`).join("、");
      return `<h4>${esc(lg.name)}${n ? `<span class="lt">${esc(n)}</span>` : ""}</h4>${t}`;
    }).join("")}`;
  }).join("");

  const q = faq([
    [`${y} 年日職的最有價值球員是誰?`, (() => {
      const got = standings.leagues.map((lg) => {
        const r = mvpOf(lg.id);
        return r ? `${lg.name}是${zhName(nkey(r.name))}(${awTeamZh(r.team)})` : "";
      }).filter(Boolean);
      return got.length ? `${y} 年${got.join("、")}。` : "";
    })()],
    [`${y} 年的沢村賞是誰拿到的?`, (() => {
      const s = special.filter((r) => r.key === "沢村栄治");
      return s.length ? `${s.map((r) => `${zhName(nkey(r.name))}(${awTeamZh(r.team)})`).join("、")}。沢村榮治賞全日職只有一名,條件嚴格時會從缺。` : "";
    })()],
    ["這一頁的獎項和單項排行的歷年第一有什麼不同?",
      "這一頁是實際頒發的獎項(含記者投票選出的最有價值球員、最佳新人、最佳九人);單項排行上的「歷年第一」是該年該項目成績的第一名,年份接得到 1939 年。官方自己註明成績第一名不等於當年正式頒發的獎項。"],
  ]);

  const i = AWP_YEARS.indexOf(y);
  const nav = [i < AWP_YEARS.length - 1 ? `<a href="${BASE}awards/${AWP_YEARS[i + 1]}/">← ${AWP_YEARS[i + 1]} 年</a>` : "",
    `<a href="${BASE}awards/">歷年表彰</a>`,
    i > 0 ? `<a href="${BASE}awards/${AWP_YEARS[i - 1]}/">${AWP_YEARS[i - 1]} 年 →</a>` : ""].filter(Boolean).join("");

  const mvps = standings.leagues.map((lg) => mvpOf(lg.id)).filter(Boolean);
  page({
    path: `/awards/${y}/`,
    crumb: [["首頁", "/"], ["歷年表彰", "awards/"], [`${y} 年`, ""]],
    jsonLd: [crumbs([["日本職棒情報站", "/"], ["歷年表彰", "/awards/"], [`${y} 年表彰`, `/awards/${y}/`]]),
      ...(q.ld ? [q.ld] : [])],
    image: ogCard({
      file: `aw-${y}.png`,
      title: `${y} 年日職表彰選手`,
      sub: mvps.length ? `最有價值球員 ${mvps.map((r) => zhName(nkey(r.name))).join("、")}` : "取自 npb.jp 官方表彰頁",
      stats: [[rows.length, "個獎項"], [glove.length, "金手套"], [2, "聯盟"]],
    }),
    title: `${y} 年日職表彰選手:MVP、新人王、最佳九人｜日本職棒情報站`,
    h1: `${y} 年表彰選手`,
    desc: `${y} 年日本職棒兩聯盟的表彰選手:最有價值球員、最佳新人、最佳九人、金手套、沢村榮治賞與各項成績獎,附最有價值球員與最佳新人的投票票數。`,
    body: `<nav class="years">${nav}</nav>
${leagueBlocks}
${gloveBlock}
${specialBlock}
${voteBlock ? `<section><h2>投票結果</h2>${voteBlock}
<p class="note">記者投票的獎項官方會公布票數。最有價值球員每位投票人列第一、二、三名,各給 5、3、1 分,
<b>點數</b>就是加總;最佳新人只投一名,所以只有得票數。粗體是當選人。
最佳九人的投票明細本站沒有收錄 —— 一年兩聯盟一百多列,而讀者要的是誰當選,當選名單在上面。</p></section>` : ""}
${q.html}
<p class="more"><a href="${BASE}${y === SEASON ? "" : `standings/${y}/`}">${y} 年戰績與個人排行 →</a></p>`,
  });
}

function awardsIndex() {
  const lo = AWP_YEARS[AWP_YEARS.length - 1], hi = AWP_YEARS[0];
  const q = faq([
    [`日職的最有價值球員怎麼選出來的?`, AW_FAQ.mvp],
    [`沢村賞和最有價值球員有什麼不同?`, "最有價值球員由記者投票,兩聯盟各一名,投手與野手一起比;沢村榮治賞由專門的選考委員會審議,只頒給先發投手,全日職一名,條件嚴格時會從缺。"],
    [`本站的表彰資料從哪一年開始?`, `${lo} 年。npb.jp 的官方表彰頁最早只到 ${lo} 年(金手套要 2003 年才有),再往前官方沒有這一組頁面,本站不自行補。更早的年份可以看單項排行的歷年第一,那接得到 1939 年,但那是成績第一名,不是正式頒發的獎項。`],
  ]);
  page({
    path: "/awards/",
    crumb: [["首頁", "/"], ["歷年表彰", ""]],
    jsonLd: [crumbs([["日本職棒情報站", "/"], ["歷年表彰", "/awards/"]]), ...(q.ld ? [q.ld] : [])],
    image: ogCard({
      file: "awards.png",
      title: "歷年表彰選手",
      sub: `${lo}–${hi} 年・MVP、新人王、最佳九人、金手套、沢村賞`,
      stats: [[AWP_YEARS.length, "個年度"], [AWP_ROWS.length, "個獎項"], [AW_PAGES.length, "個專頁"]],
    }),
    title: `日職歷年表彰選手:MVP、新人王、最佳九人、金手套｜日本職棒情報站`,
    h1: `歷年表彰選手(${lo}–${hi})`,
    desc: `日本職棒 ${lo} 至 ${hi} 年的表彰選手總覽:最有價值球員、最佳新人、最佳九人、三井金手套獎、沢村榮治賞、正力松太郎賞與各項成績獎,附投票票數。`,
    body: `<section><h2>各獎項</h2>
<div class="lgrid">${AW_PAGES.map((s) => {
      const rows = awRowsOf(s);
      if (!rows.length) return "";
      const hiY = Math.max(...rows.map((r) => r.year));
      const now = rows.filter((r) => r.year === hiY);
      // 用 ul 不用 ol —— 同一年的得主沒有名次,編號會讓人以為第一名第二名
      return `<div class="lcard"><h3><a href="${BASE}awards/${s.slug}/">${esc(s.zh)}</a></h3><ul>${
        now.slice(0, 4).map((r) => `<li>${awName(r)}${awTeam(r)}</li>`).join("")}</ul>
<p class="note">${hiY} 年${now.length > 4 ? `等 ${now.length} 人` : ""}</p></div>`;
    }).join("")}</div></section>

<section><h2>各年度</h2>
<nav class="years">${AWP_YEARS.map((y) =>
      `<a href="${BASE}awards/${y}/">${y}</a>`).join("")}</nav>
<p class="note">每一年都包含兩聯盟的記者投票表彰、成績獎與聯盟特別表彰,以及金手套與全日職獎項。</p></section>

<section><h2>這些資料是什麼</h2>
<p class="lead">取自 npb.jp 官方的 <b>${lo}–${hi} 年表彰頁</b>,是<b>實際頒發的獎項</b> ——
記者投票選出的最有價值球員、最佳新人、最佳九人,成績決定的各項成績獎,以及三井金手套獎、沢村榮治賞、正力松太郎賞。</p>
<p class="lead">這跟<a href="${BASE}leaders/">單項排行</a>上的「歷年第一」<b>不是同一件事</b>:那裡列的是該年該項目成績的第一名,
年份接得到 1939 年,而且官方自己註明成績第一名不等於當年正式頒發的獎項。兩邊的人選多數相同,但問的問題不一樣 ——
一邊是「那一年誰打最多全壘打」,一邊是「那一年誰拿到全壘打獎」。</p>
<p class="lead"><b>${lo} 年以前沒有。</b> npb.jp 的官方表彰頁最早只到 ${lo} 年,再往前沒有這一組頁面。
這是來源的限制,不是本站漏抓 —— 更早的成績第一名在<a href="${BASE}leaders/">單項排行</a>上,一路到 1939 年。</p></section>
${q.html}`,
  });
}

// ---------------------------------------------------------------------------
// 球團沿革 /franchise/
//
// 為什麼要有:站上有 79 個歷史隊名散在歷年成績、歷年表彰、球團合計三個地方,
// 其中 60 幾個屬於已經解散或改名的球團,一律留著日文原名 —— 那原本是待辦清單上
// 的一筆債。做成沿革頁之後,每一個舊隊名都有了自己的落點:「南海ホークス 是現在
// 的哪一隊」「近鉄バファローズ 為什麼不見了」在中文圈本來沒有一頁好好回答。
//
// 資料:public/data/franchises.json(scripts/build_franchises.py)。
// **年份全部由 yearly.json 現算,承接關係寫在那支腳本裡並通過三個檢查**
// (隊名不漏不重、同球團年份不重疊、整個球團年份連續)。頁面上要照實寫清楚
// 哪一半是官方資料、哪一半是史實加驗證。
// ---------------------------------------------------------------------------
// 球團名的字形補充表。**跟 kanji_zh.json 分開**:那一份一加字就會改到球員頁的
// 網址(浅→淺那次動了 5 頁),所以加字是要一個一個看過的決定;球團頁的網址用代碼
// (/franchise/b/)不是名字,沒有這個顧慮,可以直接收。
const KANJI_TEAM = JSON.parse(readFileSync(join(ROOT, "scripts/kanji_team.json"), "utf8")).map || {};
/** 官方隊名 → 台灣字形。**只換漢字,片假名原樣留著**(ホークス 不會變成「鷹」:
 *  那是翻譯不是字形,而沒有查證過的譯名本站不自己造)。 */
const franName = (ja) => [...String(ja || "").normalize("NFKC")]
  .map((c) => KANJI_TEAM[c] || kanji.map[c] || c).join("");

const FRAN = existsSync(join(ROOT, "public/data/franchises.json"))
  ? JSON.parse(readFileSync(join(ROOT, "public/data/franchises.json"), "utf8")).franchises
  : [];
const FRAN_BY_CODE = new Map(FRAN.map((f) => [f.code, f]));
/** 隊名 → 球團。年度頁、表彰頁上的舊隊名靠這個連過去。 */
const FRAN_BY_NAME = new Map();
for (const f of FRAN) for (const s of f.spans) FRAN_BY_NAME.set(s.name, f);

const franHref = (f) => `${BASE}franchise/${f.code}/`;
/** 球團名 → 連結。現役隊連到球隊頁,其餘連到沿革頁;對不到就印原樣。 */
function teamLink(ja) {
  const k = String(ja || "").trim();
  const f = FRAN_BY_NAME.get(k);
  // **一律印當年的官方隊名**(漢字換台灣字形)。用本站短名的話,1960 年那張表會
  // 變成「巨人」「中日」跟「大洋ホエールズ」「大阪タイガース」混在同一欄 ——
  // 而且 1960 年本來就沒有「巨人」這個隊名,那是現在的簡稱。
  // 這個函式只給歷年成績表用(當季戰績走 standingsTable,那裡短名是對的)。
  return f ? `<a href="${franHref(f)}">${esc(franName(k))}</a>` : esc(franName(k));
}

const runsText = (runs) => runs.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join("、");
const franState = (f) => (f.merged_into
  ? `${f.merged_year} 年併入${esc(FRAN_BY_CODE.get(f.merged_into)?.zh || f.merged_into)}`
  : f.dissolved ? `${f.dissolved} 年解散` : "現役");

/** 這個球團歷年的勝敗合計與年度勝率第一的次數,全部從 yearly.json 的勝敗表算。 */
const FRAN_REC = (() => {
  const idx = new Map();           // code → {w,l,t,first:[年...]}
  for (const [ys, rec] of Object.entries(YEARLY)) {
    const y = Number(ys);
    for (const lg of rec.leagues || []) {
      const cols = lg.standings?.cols || [];
      const ci = (n) => cols.indexOf(n);
      const [iw, il, it] = ["勝利", "敗北", "引分"].map(ci);
      (lg.standings?.rows || []).forEach((r, i) => {
        const f = FRAN_BY_NAME.get(r[0]);
        if (!f) return;
        if (!idx.has(f.code)) idx.set(f.code, { w: 0, l: 0, t: 0, first: [] });
        const a = idx.get(f.code);
        a.w += Number(r[iw]) || 0; a.l += Number(r[il]) || 0; a.t += Number(r[it]) || 0;
        if (i === 0) a.first.push(y);
      });
    }
  }
  return idx;
})();

function franTable(f) {
  return `<div class="tw"><table class="stat awt">
<thead><tr><th class="sticky-l">年份</th><th>隊名</th><th>季數</th><th>聯盟</th></tr></thead>
<tbody>${f.spans.map((s) => {
    const n = s.runs.reduce((a, [x, y]) => a + (y - x + 1), 0)
      - s.runs.filter(([x, y]) => x <= 1945 && 1945 <= y).length;   // 1945 戰時停賽不算一季
    const zh = franName(s.name);
    return `<tr><th class="sticky-l">${esc(runsText(s.runs))}</th>`
      + `<td>${esc(zh)}${zh !== s.name ? `<span class="lt" lang="ja">${esc(s.name)}</span>` : ""}</td>`
      + `<td class="n">${n}</td><td>${s.leagues.map((id) => esc(LG_YJ[id] || id)).join("、")}</td></tr>`;
  }).join("")}</tbody></table></div>`;
}

function franchisePage(f) {
  const rec = FRAN_REC.get(f.code) || { w: 0, l: 0, t: 0, first: [] };
  const cur = f.merged_into || f.dissolved ? null : league.teams.find((t) => t.code === f.code);
  const names = f.spans.map((s) => franName(s.name));
  // 「這個球團最有名的舊名字」—— 拿來當 FAQ 的主詞。現役球團要排除現在這個名字
  // (問「阪神タイガース是現在的哪一隊」沒有意義),所以取最長壽的非當前隊名。
  const seasonsOf = (sp) => sp.runs.reduce((a, [x, y]) => a + (y - x + 1), 0);
  const isLive = !f.merged_into && !f.dissolved;
  const cand = isLive ? f.spans.slice(0, -1) : f.spans;
  const head = (cand.length ? cand : f.spans).slice().sort((a, b) => seasonsOf(b) - seasonsOf(a))[0];
  const into = f.merged_into ? FRAN_BY_CODE.get(f.merged_into) : null;

  const q = faq([
    [`${franName(head.name)}是現在的哪一隊?`, (() => {
      const last = f.spans[f.spans.length - 1];
      if (cur) return `就是現在的${cur.zh}(${franName(last.name)})。這個球團從 ${f.first} 年起換過 ${f.spans.length} 個隊名,${f.seasons} 個球季都是同一個球團 —— ${franName(head.name)}是它 ${runsText(head.runs)} 年的名字。`;
      if (into) return `已經不在了。${f.merged_year} 年併入${into.zh},現在的${into.zh}就是合併後的球團。`;
      return `已經不在了,${f.dissolved} 年解散,沒有承接的球團。`;
    })()],
    [`${f.zh}換過幾個隊名?`, `${f.first}–${f.last} 年間共 ${f.spans.length} 個:${
      f.spans.map((s) => `${franName(s.name)}(${runsText(s.runs)})`).join("、")}。`],
    [`${f.zh}歷年戰績如何?`, rec.w + rec.l > 0
      ? `${f.first}–${f.last} 年合計 ${rec.w} 勝 ${rec.l} 敗${rec.t ? ` ${rec.t} 和` : ""},勝率 ${(rec.w / (rec.w + rec.l)).toFixed(3).replace(/^0/, "")}${
        rec.first.length ? `;其中 ${rec.first.length} 季在所屬聯盟拿下年度勝率第一(${rec.first.join("、")})` : ""}。` : ""],
  ]);

  page({
    path: `/franchise/${f.code}/`,
    crumb: [["首頁", "/"], ["球團沿革", "franchise/"], [f.zh, ""]],
    jsonLd: [crumbs([["日本職棒情報站", "/"], ["球團沿革", "/franchise/"], [`${f.zh}沿革`, `/franchise/${f.code}/`]]),
      ...(q.ld ? [q.ld] : [])],
    image: ogCard({
      file: `fr-${f.code}.png`,
      title: `${f.zh}球團沿革`,
      sub: `${f.first}–${f.last} 年・${f.spans.length} 個隊名・${franState(f)}`,
      stats: [[f.seasons, "個球季"], [f.spans.length, "個隊名"], [rec.first.length, "季勝率第一"]],
    }),
    title: `${f.zh}球團沿革:歷代隊名(${f.first}–${f.last})｜日本職棒情報站`,
    h1: `${f.zh}球團沿革(${f.first}–${f.last})`,
    desc: `${f.zh}從 ${f.first} 年到 ${f.last} 年用過的 ${f.spans.length} 個隊名與各自的年份:${
      names.slice(0, 5).join("、")}${names.length > 5 ? "等" : ""}。${franState(f)}。資料取自 npb.jp 年度別成績。`,
    body: `<p class="lead">${cur
      ? `現在的<a href="${BASE}team/${cur.code}/">${esc(cur.zh)}</a>。`
      : into ? `${f.merged_year} 年併入<a href="${franHref(into)}">${esc(into.zh)}</a>,球團不再單獨存在。`
        : `${f.dissolved} 年解散,沒有承接的球團。`}
${f.first}–${f.last} 年共 <b>${f.seasons}</b> 個球季、<b>${f.spans.length}</b> 個隊名。</p>

<section><h2>歷代隊名</h2>${franTable(f)}
<p class="note"><b>年份取自 npb.jp 的年度別成績</b>(1939–2026 的勝敗表),不是本站自行認定的。
隊名之間的承接關係是公開史實,本站用三個檢查驗證過:每個隊名只屬於一個球團、同一球團的年份不重疊、
整個球團的年份連續無洞(1945 年戰時停賽除外) —— 接錯幾乎一定會跑出重疊或破洞。
中文寫法<b>只換漢字、不翻片假名</b>(西鉄 → 西鐵、近鉄 → 近鐵),整串片假名又查不到通用中文譯名的留日文原名,不自行音譯。</p></section>

${rec.w + rec.l > 0 ? `<section><h2>歷年戰績合計</h2>
${kv([
      ["期間", `${f.first}–${f.last} 年(${f.seasons} 季)`],
      ["戰績", `${rec.w} 勝 ${rec.l} 敗${rec.t ? ` ${rec.t} 和` : ""}`],
      ["勝率", (rec.w / (rec.w + rec.l)).toFixed(3).replace(/^0/, "")],
      ["年度勝率第一", rec.first.length ? `${rec.first.length} 季(${rec.first.join("、")})` : "沒有"],
    ])}
<p class="note">由 ${f.first}–${f.last} 年的官方勝敗表逐季累加。<b>「年度勝率第一」不等於聯盟優勝</b> ——
太平洋聯盟 1973–1982 年採前後期制,優勝由前後期冠軍打決勝賽決定,勝率第一的球隊不一定是該年的優勝隊。
央聯與洋聯其他年份兩者一致。</p></section>` : ""}

${f.note ? `<section><h2>這個球團發生過什麼</h2><p class="lead">${f.note.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")}</p></section>` : ""}

${q.html}
<p class="more"><a href="${BASE}franchise/">全部 ${FRAN.length} 個球團的沿革 →</a></p>`,
  });
}

function franchiseIndex() {
  const live = FRAN.filter((f) => !f.merged_into && !f.dissolved);
  const gone = FRAN.filter((f) => f.merged_into || f.dissolved);
  // 卡片上要的是「最近用過的三個名字」,所以按**最後一段的迄年**排,不是按起年反轉 ——
  // 中日ドラゴンズ 有 1947–1950 與 1954–2026 兩段,起年比 名古屋ドラゴンズ(1951)早,
  // 反轉的話會把 1951–1953 那個名字排到最前面。
  const card = (f) => {
    const rec = FRAN_REC.get(f.code) || { first: [] };
    return `<div class="lcard"><h3><a href="${franHref(f)}">${esc(f.zh)}</a></h3>
<ul>${f.spans.slice().sort((a, b) => b.runs[b.runs.length - 1][1] - a.runs[a.runs.length - 1][1]).slice(0, 3).map((s) =>
      `<li>${esc(franName(s.name))}<span class="lt">${esc(runsText(s.runs))}</span></li>`).join("")}
${f.spans.length > 3 ? `<li class="lt">⋯共 ${f.spans.length} 個隊名</li>` : ""}</ul>
<p class="note">${f.first}–${f.last}・${f.seasons} 季・${franState(f)}</p></div>`;
  };
  const q = faq([
    ["南海ホークス是現在的哪一隊?", "福岡軟銀鷹。1938 年創立的南海,1988 年球季後把球團賣給大榮、主場從大阪搬到福岡,2005 年再轉手給軟銀。"],
    ["近鐵猛牛為什麼不見了?", "2004 年球季後與歐力士合併,球團不再單獨存在。合併案引發日本職棒史上第一次球員罷工,也直接促成同年樂天創立、補上洋聯少掉的那一隊。"],
    ["日本職棒一共有過幾個球團?", `${FRAN[0]?.first ?? 1939} 年以來共 ${FRAN.length} 個球團、${FRAN.reduce((a, f) => a + f.spans.length, 0)} 個隊名,現在剩下 ${live.length} 個。`],
  ]);
  page({
    path: "/franchise/",
    crumb: [["首頁", "/"], ["球團沿革", ""]],
    jsonLd: [crumbs([["日本職棒情報站", "/"], ["球團沿革", "/franchise/"]]), ...(q.ld ? [q.ld] : [])],
    image: ogCard({
      file: "franchise.png",
      title: "日本職棒球團沿革",
      sub: `${FRAN[0]?.first ?? 1939}–${SEASON} 年・${FRAN.length} 個球團、${FRAN.reduce((a, f) => a + f.spans.length, 0)} 個隊名`,
      stats: [[live.length, "現役"], [gone.length, "已不存在"], [FRAN.reduce((a, f) => a + f.spans.length, 0), "個隊名"]],
    }),
    title: `日本職棒球團沿革:歷代隊名與承接關係｜日本職棒情報站`,
    h1: `球團沿革(${FRAN[0]?.first ?? 1939}–${SEASON})`,
    desc: `日本職棒 ${FRAN.length} 個球團、${FRAN.reduce((a, f) => a + f.spans.length, 0)} 個歷代隊名與各自的年份:南海、阪急、近鐵、西鐵、大洋這些已經不在的名字,現在分別是哪一隊。資料取自 npb.jp 年度別成績。`,
    body: `<p class="lead">歷年成績表上有 ${FRAN.reduce((a, f) => a + f.spans.length, 0)} 個不同的隊名,其中大半已經不存在。
這一頁把它們接回各自的球團:哪些是同一隊改名、哪些是合併、哪些真的解散了。</p>

<section><h2>現役 ${live.length} 個球團</h2><div class="lgrid wide">${live.map(card).join("")}</div></section>
<section><h2>已經不存在的 ${gone.length} 個球團</h2><div class="lgrid wide">${gone.map(card).join("")}</div></section>

<section><h2>這份沿革怎麼來的</h2>
<p class="lead"><b>年份是算出來的。</b>每一個隊名出現在哪幾年,全部取自 npb.jp 年度別成績
(${FRAN[0]?.first ?? 1939}–${SEASON} 年的勝敗表),本站沒有自行認定任何一年。</p>
<p class="lead"><b>承接關係是史實,而且驗證過。</b>改名、合併、解散在勝敗表上長得一樣,沒辦法從資料推出來,
所以那部分是公開史實。但本站用三個檢查把它釘住:每個隊名只能屬於一個球團、同一球團的年份不可重疊、
整個球團的年份必須連續無洞(1945 年戰時停賽除外)。接錯幾乎一定會跑出重疊或破洞,檢查不過就不會產生這份資料。</p>
<p class="lead"><b>中文寫法只換漢字,不翻片假名。</b>西鉄 → 西鐵、近鉄 → 近鐵、阪急 → 阪急 ——
這跟本站對現役球團的做法是同一套,是同一個字的不同寫法,不是翻譯。整串都是片假名、又查不到通用中文譯名的
(イーグルス、パシフィック、クラウンライター)一律留日文原名,<b>不自行音譯</b>。</p></section>
${q.html}`,
  });
}

// ---------------------------------------------------------------------------
// 歷年王者 /champions/
// ---------------------------------------------------------------------------
function champions() {
  const years = [String(SEASON), ...pastYears];
  const data = Object.fromEntries(years.map((y) => [y, y === String(SEASON)
    ? standings
    : JSON.parse(readFileSync(join(ARCHIVE, `npb_standings_${y}.json`), "utf8"))]));
  const cats = standings.leagues[0].leaders.map((c) => [c.key, c.name]);

  const tbl = (lgId) => `<div class="tw"><table class="stat">
<thead><tr><th class="sticky-l">年度</th>${cats.map(([, n]) => `<th>${esc(n)}</th>`).join("")}</tr></thead>
<tbody>${years.map((y) => {
    const lg = data[y].leagues.find((l) => l.id === lgId);
    return `<tr><th class="sticky-l">${y === String(SEASON) ? `${y}` : `<a href="${BASE}standings/${y}/">${y}</a>`}</th>`
      + cats.map(([k]) => {
        const rows = (lg?.leaders.find((c) => c.key === k)?.rows || []).filter((r) => r.rank === 1);
        if (!rows.length) return `<td>—</td>`;
        return `<td>${rows.map((r) => `${rankName(r.name, r.team)}<span class="lv"> ${esc(r.value)}</span>`).join("、")}</td>`;
      }).join("") + `</tr>`;
  }).join("")}</tbody></table></div>`;

  page({
    path: "/champions/",
    jsonLd: [crumbs([["日本職棒情報站", "/"], ["歷年王者", "/champions/"]])],
    image: ogCard({
      file: "champions.png",
      title: "歷年各項王者",
      sub: `${pastYears[pastYears.length - 1]}–${SEASON} 年・中央聯盟與太平洋聯盟`,
      stats: [[pastYears.length + 1, "個球季"], [11, "個項目"], [2, "聯盟"]],
    }),
    title: `日職歷年全壘打王、打擊王、防禦率王｜日本職棒情報站`,
    h1: `歷年各項王者(${pastYears[pastYears.length - 1]}–${SEASON})`,
    desc: `日本職棒中央聯盟、太平洋聯盟 ${pastYears[pastYears.length - 1]} 至 ${SEASON} 年各項個人排行第一名:打擊率、全壘打、打點、安打、盜壘、上壘率、防禦率、勝投、三振、救援成功、中繼成功點。`,
    body: standings.leagues.map((lg) => `<section><h2>${esc(lg.name)}</h2>${tbl(lg.id)}</section>`).join("")
      + `<p class="note">同一項有兩人以上並列第一時全部列出。名字為台灣通行字形,日文原名在各選手頁上。
資料取自 npb.jp 各年度官方排行頁。</p>`,
  });
}

// ---------------------------------------------------------------------------
// 關於 /about/
// ---------------------------------------------------------------------------
function about() {
  const n = league.teams.reduce((a, t) => a + t.players.length, 0);
  page({
    path: "/about/",
    jsonLd: [crumbs([["日本職棒情報站", "/"], ["關於", "/about/"]])],
    image: ogCard({
      file: "about.png",
      title: "關於本站與資料來源",
      sub: "資料全部取自 npb.jp 官方成績頁,每天台灣時間清晨自動更新一次",
      lines: [`收錄 ${n} 位選手的 ${SEASON} 年成績、${PIDX.size} 頁個人頁`,
              `逐年紀錄回補到 ${pastYears[pastYears.length - 1]} 年`],
    }),
    title: `關於本站與資料來源｜日本職棒情報站`,
    h1: "關於本站與資料來源",
    desc: `日本職棒情報站的資料來源、更新頻率、名字寫法的原則,以及這個站沒有收錄哪些資料與原因。`,
    body: `<section><h2>資料從哪裡來</h2>
<p class="lead">全部取自日本野球機構(npb.jp)的官方成績頁:12 球團的選手名冊、一軍與二軍的個人打擊與投手成績、兩聯盟戰績與各項個人排行。
目前收錄 ${n} 位選手的 ${SEASON} 年成績,其中 ${PIDX.size} 位有個人頁(${TIER.name},進入各項排行前十的人,以及全部的台灣球員 —— 台灣球員不受出場門檻限制);逐年成績回補到 ${pastYears[pastYears.length - 1]} 年。
個人頁是分階段開的 —— 一次把一千多人全開,等於一天多出近千頁薄內容。先開上過排行榜的人,再開一軍主力,現在放寬到「任何一年有一軍紀錄」;剩下只有二軍紀錄的選手,等頁面上還能多講一點東西再開。
每天台灣時間清晨自動更新一次,頁尾會寫擷取時間。</p></section>

<section><h2>名字為什麼長這樣</h2>
<p class="lead">日本選手的漢字名在中文裡本來就是同樣的字,所以直接使用,只把日本新字體換成台灣通行字形
(髙橋→高橋、上沢→上澤、浅村→淺村、武内→武內、佐々木→佐佐木)。這不是翻譯,是同一個字的不同寫法。</p>
<p class="lead">片假名登録名(多數是外籍球員)則一律保留原文 —— 沒有查證過的通用中文譯名之前,
自己音譯只會製造一個查不到也對不上的名字。各選手頁上同時列出日文原名。</p></section>

<section><h2>已知的資料缺漏</h2>
<p class="lead">${gaps.length
      ? `以下的球團成績頁在 npb.jp 上抓不到,站上那幾格是空的,不代表球員沒有出賽:${
        gaps.map((g) => `${g.year} 年${g.team}${g.level}${g.group}`).join("、")}。`
      : "目前沒有。每次抓取都會記錄抓不到的來源頁,有缺漏會列在這裡。"}</p></section>

<section id="ranks"><h2>球員頁的「聯盟排名」怎麼算</h2>
<p class="lead">官方的排行榜一個項目只給前十名,所以${SEASON} 年一軍有出賽紀錄的 ${RK_N_FIRST} 位選手裡,
只有 ${RK_N_OFFICIAL} 位上得了那張表 —— 其餘 ${RK_N_FIRST - RK_N_OFFICIAL} 位在站上原本沒有「他站在哪裡」這個資訊。
這一塊就是補那一段:用本站手上同一份官方成績,把每個人在自己聯盟裡的位置算出來。</p>
${kv([
      ["母體", "同聯盟、同一季、一軍有出賽紀錄的選手(打者以有打席計、投手以有登板計),每一列會寫明人數"],
      ["官方優先", "進了官方排行榜前十的項目一律印官方名次,本站不另外算 —— 兩個數字打架時讀者沒辦法判斷誰對"],
      ["並列", "同成績共用名次,下一個跳號(1、2、2、4)。官方排行頁只列到前十名為止,跟第十名同成績的人不會出現在那張表上,本站會"],
      ["規定打席", "打擊率、上壘率、長打率、OPS 須達試合數 × 3.1(進位);沒過門檻不列這一項,而不是給一個很後面的名次"],
      ["規定投球回", "防禦率須達試合數 × 1.0;同上"],
      ["打擊率重算", "本站以安打 ÷ 打數重算到完整精度 —— npb.jp 的成績頁只給到小數第三位,而官方在同率時會用到第四位分名次(2026 年中央聯盟第七、八名就是 .2744 對 .2738)"],
      ["上壘率與長打率", "算式要用到死球與高飛犧牲打,npb.jp 的成績頁沒有那兩欄,所以無法重算,同率就並列"],
      ["累積量 0", "不列。「全壘打第 198 名(0 支)」不是資訊"],
      ["投手與野手", "投手只排投手項目、野手只排打擊項目。央聯投手要打擊,但「這位投手的安打數排第 198 名」只會把表撐長;投手若打到規定打席(二刀流),打擊項目一併排入"],
      ["中繼與中繼成功點", "中繼(H)與官方的中繼成功點(HP = 中繼 + 救援勝投)不是同一個統計。npb.jp 不單獨公布救援勝投,所以官方有名次時印中繼成功點、沒有時印本站算的中繼"],
    ])}
<p class="note">這一塊不需要額外抓取:league.json 裡的成績本來就在手上,只是以前沒有算過。
交流戰與季後賽不計入(官方的個人成績頁本來就只統計公式戰)。</p></section>

<section id="grades"><h2>20-80 評分怎麼算</h2>
<p class="lead">球員頁上那張 50/65/35 的表。<b>這不是球探評分。</b>真正的球探評分是人看出來的未來潛力
(工具、身體、年齡曲線);這裡算的是<b>已經發生的成績在這個層級裡的相對位置</b>,兩件事不一樣。
本站沒有球探,所以只做算得出來的那一半,並且把算式寫在這裡。</p>
${kv([
      ["公式", "評分 = 50 + 10 × z 分數,取 5 分級距,夾在 20–80"],
      ["常模", `${SEASON} 年該層級的實際分布。一軍與二軍各算各的 —— 二軍的 50 分跟一軍的不是同一件事`],
      ["常模門檻", `一軍 ${GRADE_NORMS.一軍.hitting?._n ?? 0} 位打者(300 打席以上)、${GRADE_NORMS.一軍.pitching?._n ?? 0} 位投手(50 局以上);`
        + `二軍 ${GRADE_NORMS.二軍.hitting?._n ?? 0} 位打者(200 打席以上)、${GRADE_NORMS.二軍.pitching?._n ?? 0} 位投手(40 局以上)`],
      ["評分門檻", "本人樣本一軍 100 打席 / 20 局、二軍 80 打席 / 15 局以上才給分,不足就不列"],
      ["打者五項", "打擊(打擊率)、力量(長打率−打擊率)、選球(四壞÷打席)、接觸(三振÷打席,取負)、整體(OPS)"],
      ["投手五項", "三振(每 9 局)、控球(每 9 局四壞,取負)、壓制(防禦率,取負)、被長打(每 9 局被全壘打,取負)、整體(WHIP,取負)"],
      ["為什麼用率值", "用全壘打「支數」這種累積量,出賽少的人會被不公平低估"],
      ["WHIP 自己算", "npb.jp 不公布 WHIP,本站用(被安打+四壞)÷投球局數算出來"],
    ])}
<p class="note">同一套算式與項目定義也用在姊妹站<a href="${SISTER}/">旅外球員情報站</a>上 ——
同一個人在兩個站看到不同的評分會很難解釋,所以兩邊刻意一致。</p></section>

<section><h2>這個站沒有什麼</h2>
<p class="lead"><b>年薪與球速。</b>這兩個是搜尋量很高的題目,但 npb.jp 不公布,
而媒體的推定年俸各家不同 —— 與其填一個不知道哪來的數字,不如空著。</p>
<p class="lead"><b>逐場成績。</b>目前只有球季累積。</p>
<p class="lead"><b>三軍與教育聯盟。</b>不在 npb.jp 的公式戦統計裡,沒有可抓的紀錄。</p>
<p class="lead"><b>守備範圍類的進階指標(UZR、DRS)。</b>球員頁有 npb.jp 公布的守備成績
(刺殺、助殺、失誤、守備率,捕手另有捕逸與盜壘阻止率),但那些只算「碰到的球有沒有處理掉」。
碰不到的球要算進去得有逐球的落點資料,npb.jp 不公布,本站也不自行推估 ——
<b>所以守備率高不等於守備好</b>,守備範圍大的人反而容易多失誤。</p></section>

<section><h2>幾個名詞</h2>
${kv([["一軍", "正式比賽的最高層級"], ["二軍", "イースタン/ウエスタン,相當於小聯盟"],
      ["支配下選手", "正式登錄、可以上一軍的選手(各隊上限 70 人)"],
      ["育成選手", "培養合約,要升格支配下才能上一軍"],
      ["中繼(H)", "中繼投手守住領先局面的次數。npb.jp 的個人成績頁公布這一欄"],
      ["中繼成功點(HP)", "中繼 + 救援勝投。官方排行榜排的是這一個,而救援勝投那一半 npb.jp 沒有單獨公布,所以兩者不可互換"],
      ["守備率", "(刺殺+助殺)÷(刺殺+助殺+失誤)。只看處理掉的球,不看守備範圍"],
      ["盜壘阻止率", "捕手把盜壘跑者刺殺掉的比率,只有捕手有這一欄"]])}</section>

<section id="fielding"><h2>守備成績怎麼看</h2>
<p class="lead">球員頁上的守備表取自 npb.jp 的個人守備成績頁(公式戰,不含交流戰與季後賽)。</p>
${kv([
      ["列的是什麼", "**實際守過的位置**,不是登録守位,所以同一個人會有好幾列"],
      ["守備率", "(刺殺+助殺)÷(刺殺+助殺+失誤)。只反映碰得到的球有沒有處理掉,**碰不到的球不算在內**"],
      ["所以", "守備率高不等於守備好 —— 守備範圍大的人碰得到更多球,反而容易多失誤"],
      ["捕逸與盜壘阻止率", "只有捕手有。其餘守位標「—」表示不適用,不是零"],
      ["沒有的", "守備範圍類的進階指標(UZR、DRS)。那需要逐球落點資料,npb.jp 不公布,本站也不自行推估"],
    ]).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")}</section>

<section id="career"><h2>逐年成績的範圍</h2>
<p class="lead">球員頁上的逐年表,一軍與二軍的來源不同,涵蓋的年份也不同。</p>
${kv([
      ["一軍", `npb.jp 的個人年度別成績頁,是該球員的生涯通算`],
      ["二軍", `由各年度的球團成績頁回補,只涵蓋 ${pastYears[pastYears.length - 1]}–${SEASON} 年 —— **合計那一列不是二軍的生涯通算**,npb.jp 沒有二軍的個人年度別成績頁`],
      ["二軍的率值", "打擊率與防禦率用加總後的安打/打數、自責分/局數重算,不是把各年的比率平均"],
      ["二軍留空的欄", "上壘率、長打率、OPS 要用到二三壘打與犧牲打等分項,球團成績頁沒有那幾欄"],
      ["同名球員", "無法確定是哪一位的一律不列(目前 12 人)"],
    ]).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")}</section>

<section id="franchise"><h2>球團沿革怎麼來的</h2>
<p class="lead">歷年成績表上有 ${FRAN.reduce((a, f) => a + f.spans.length, 0)} 個不同的隊名,大半屬於已經解散或改名的球團。
<a href="${BASE}franchise/">球團沿革</a>把它們接回各自的球團。</p>
${kv([
      ["年份", "全部由 npb.jp 年度別成績的勝敗表現算,本站沒有自行認定任何一年"],
      ["承接關係", "改名、合併、解散在勝敗表上長得一樣,推不出來,所以那部分是公開史實"],
      ["怎麼驗證", "三個檢查:每個隊名只屬於一個球團、同一球團的年份不可重疊、整個球團的年份必須連續無洞(1945 年戰時停賽除外)。接錯幾乎一定會跑出重疊或破洞,檢查不過就不會產生資料"],
      ["中文寫法", "只換漢字(西鉄 → 西鐵、近鉄 → 近鐵),片假名保留原文。整串都是片假名又查不到通用中文譯名的(イーグルス、パシフィック、クラウンライター)留日文原名,不自行音譯"],
      ["字形表分兩份", "球團名用 kanji_team.json,球員名用 kanji_zh.json —— 後者一加字就會改到球員頁的網址,所以兩者不共用"],
      ["年度勝率第一", "不等於聯盟優勝。洋聯 1973–1982 年採前後期制,優勝由前後期冠軍打決勝賽決定"],
    ])}</section>

<section id="awards"><h2>獎項資料</h2>
<p class="lead"><a href="${BASE}awards/">歷年表彰</a>收錄 npb.jp 官方表彰頁的 ${AWP ? `${AWP_YEARS[AWP_YEARS.length - 1]}–${AWP_YEARS[0]}` : ""} 年紀錄:
記者投票選出的最有價值球員、最佳新人、最佳九人,成績決定的各項成績獎,以及三井金手套獎、沢村榮治賞、正力松太郎賞與聯盟特別表彰。</p>
<p class="lead"><b>這跟「歷年第一」不是同一件事。</b><a href="${BASE}leaders/">單項排行</a>上的歷年第一是那一年該項目成績的第一名,
接得到 1939 年;官方在年度別成績的表彰段自己註明,成績第一名不等於當年正式頒發的獎項。兩邊的人選多數相同,但問的問題不一樣。</p>
${kv([
      ["涵蓋年份", `${AWP ? `${AWP_YEARS[AWP_YEARS.length - 1]}–${AWP_YEARS[0]}` : ""} 年。npb.jp 的官方表彰頁最早只到 2002 年(金手套 2003 年起),再往前官方沒有這一組頁面,本站不自行補`],
      ["怎麼對回球員", "用 npb.jp 的選手編號,不是用名字 —— 名字有全形空白、異體字、改名、同名同姓,編號沒有。2002–2005 年的官方頁沒有選手連結,那四年只能用名字比對"],
      ["投票票數", "最有價值球員由記者投票,每人列第一、二、三名,各給 5、3、1 分;最佳新人只投一名。兩者的票數本站都收錄"],
      ["沒有收錄", "最佳九人的投票明細(一年兩聯盟一百多列,而當選名單已經在站上)、月間MVP、サヨナラ賞、HIKESHI賞、スピードアップ賞的細項、二軍表彰"],
      ["獎項改名", "官方的獎項名稱逐年會改(最優秀選手 → 最優秀選手賞、最多本塁打 → 最多本塁打者賞),本站歸成同一個獎,顯示現行名稱"],
    ])}</section>

<section><h2>相關站台</h2>
<p class="lead">追蹤台灣旅外球員(美國職棒、日職、韓職)的每日戰報與逐場紀錄,在姊妹站
<a href="https://players.clutchgtime.com/">旅外球員情報站</a>。</p></section>`,
  });
}

// ---------------------------------------------------------------------------
// 球探報告 /scouting/ 與 /scouting/{id}/
// 為什麼放在這個站:同一位球員姊妹站也有一份,但那邊的材料是旅外脈絡(合約、
// 從哪裡來、跟其他旅外球員比),這邊有的是 NPB 脈絡 —— 逐年一軍/二軍、
// 同隊誰擋在前面、育成還是支配下。兩份互連,不是互相複製。
// ---------------------------------------------------------------------------
function scoutedEntry(r) {
  const want = nkey((NAME_ALIAS[r.name] || {}).to || r.name);
  for (const e of PIDX.values()) {
    if (nkey(e.p.name_ja) === want || nkey(e.zh) === nkey(r.name)) {
      if (!r.team || e.t.code === r.team) return e;
    }
  }
  return null;
}

function scoutingPages() {
  for (const r of scouting) {
    const e = scoutedEntry(r);
    if (!e) { console.log(`  [球探報告] 找不到球員,跳過:${r.id}(${r.name})`); continue; }
    const { p, t, zh } = e;
    const isPitcher = p.pos === "投手";
    const line = (lv) => {
      const st = p.stats?.[lv];
      const m = st && (isPitcher ? st.pitching : st.hitting);
      return m ? oneLine(m, isPitcher) : "";
    };
    const first = line("一軍"), farm = line("二軍");
    const q = faq([
      [`${zh} ${SEASON} 年成績如何?`, first ? `一軍 ${first}${farm ? `;二軍 ${farm}` : ""}。` : (farm ? `${SEASON} 年只有二軍紀錄:${farm}。` : "")],
      [`${zh}是育成選手嗎?`, `${SEASON} 年球季結束時在${t.zh}的身分是${p.reg || "支配下"}選手,背號 ${p.no}。育成選手要先升格支配下才能上一軍。`],
      [`這份報告是球探目測的嗎?`, "不是。本站沒有球探,這份報告的材料只有 npb.jp 的公開成績與本站回補的逐年紀錄,所有判斷都附得出算式與樣本數。"],
    ]);
    page({
      path: `/scouting/${r.id}/`,
      crumb: [["首頁", "/"], ["球探報告", "scouting/"], [zh, ""]],
      jsonLd: [
        crumbs([["日本職棒情報站", "/"], ["球探報告", "/scouting/"], [zh, `/scouting/${r.id}/`]]),
        ...(q.ld ? [q.ld] : []),
        {
          "@context": "https://schema.org", "@type": "Article",
          headline: `${zh} ${SEASON} 年球探報告:${r.title}`,
          description: r.verdict, datePublished: r.date, dateModified: r.date,
          inLanguage: "zh-Hant-TW", url: `${ORIGIN}/scouting/${r.id}/`,
          author: { "@type": "Organization", name: "日本職棒情報站", url: `${ORIGIN}/` },
          publisher: { "@id": `${ORIGIN}/#org` },
          about: { "@type": "Person", name: zh, ...(zh === p.name_ja ? {} : { alternateName: p.name_ja }) },
        },
      ],
      image: r.og ? ogCard({ file: `sc-${r.id}.png`, ...r.og }) : `og/p-${p.id}.png`,
      // 標題不要把報告的長標塞進來 —— 那一行有四五十個字,搜尋結果一定被切,
      // 而被切掉的永遠是後半。長標留在 h2 與描述裡,它們沒有字數上限。
      title: `${zh} ${SEASON} 球探報告｜${t.short}｜日本職棒情報站`,
      h1: `${zh} ${SEASON} 年球探報告`,
      desc: r.verdict.slice(0, 155),
      body: `<p class="lead"><a href="${BASE}team/${t.code}/">${esc(t.zh)}</a>・${esc(zhName(p.pos))}・背號 ${esc(p.no)}`
        + `${p.reg === "育成" ? "・<b>育成選手</b>" : ""}${p.age ? `・${p.age} 歲` : ""}
${first ? `<br>${SEASON} 年一軍:<b>${esc(first)}</b>` : ""}${farm ? `<br>${SEASON} 年二軍:<b>${esc(farm)}</b>` : ""}</p>
<p class="sc-date">${esc(r.date)} 發布</p>
<section><h2>${esc(r.title)}</h2><p class="lead sc-verdict">${esc(r.verdict)}</p>
${r.body.map((x) => `<p>${esc(x)}</p>`).join("\n")}</section>
${gradeBlock(p, zh)}
${r.watch?.length ? `<section><h2>接下來看什麼</h2><ul class="ranks">${r.watch.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></section>` : ""}
${careerTables(p)}
<section><h2>這份報告的材料</h2>
<p class="note">全部來自 npb.jp 的公開成績:${SEASON} 年的一軍與二軍季賽成績,以及本站回補到 ${pastYears[pastYears.length - 1]} 年的逐年紀錄。
<b>本站沒有球探</b>,這裡不做目測評價,也不轉載任何機構的球探評語;數字之外的判斷都寫得出算式與樣本數。
三軍、教育聯盟與各國冬季聯盟不在 npb.jp 的公式戦統計裡,所以不在這份報告的材料內。</p></section>
${q.html}
<section><h2>同一位球員,另一個角度</h2>
<p class="note">姊妹站<a href="${SISTER}/player/${esc(r.sister)}/">旅外球員情報站</a>有他的逐場出賽、合約與每日戰報`
        + `${r.sister_report ? `,以及<a href="${SISTER}/scouting/${esc(r.sister_report)}/">從旅外角度寫的同一份報告</a>` : ""}。
本站看的是 NPB 這一邊:逐年、一二軍的升降、同隊的競爭。</p></section>
<p class="more"><a href="${BASE}player/${encodeURIComponent(e.slug)}/">${esc(zh)}的完整成績頁 →</a>　<a href="${BASE}scouting/">其他球探報告 →</a></p>`,
    });
  }
}

function scoutingIndex() {
  const rows = scouting.map((r) => {
    const e = scoutedEntry(r);
    if (!e) return "";
    return `<li><a href="${BASE}scouting/${r.id}/"><b>${esc(e.zh)}</b>　${esc(r.title)}</a>
<span class="lt">${esc(e.t.short)}・${esc(r.date)}</span></li>`;
  }).filter(Boolean).join("");
  page({
    path: "/scouting/",
    crumb: [["首頁", "/"], ["球探報告", ""]],
    jsonLd: [crumbs([["日本職棒情報站", "/"], ["球探報告", "/scouting/"]])],
    image: ogCard({
      file: "scouting.png",
      title: "台灣球員球探報告",
      sub: "材料只有 npb.jp 的公開成績與本站回補的逐年紀錄",
      stats: [[scouting.length, "份報告"], [twPlayers.length, "位台將"]],
    }),
    title: `日職台灣球員球探報告｜日本職棒情報站`,
    h1: "台灣球員球探報告",
    desc: `在日本職棒的台灣球員,逐位分析 ${SEASON} 年的一軍與二軍成績、逐年變化與隊內處境。材料全部來自 npb.jp 的公開成績,本站不做球探目測、不轉載他家評語。`,
    body: `<p class="lead">在日本職棒的台灣球員,一位一份。看的是 npb.jp 的公開成績:${SEASON} 年的一軍與二軍、
以及回補到 ${pastYears[pastYears.length - 1]} 年的逐年紀錄 —— <b>本站沒有球探</b>,這裡不做目測評價,
每一句判斷都附得出算式與樣本數。</p>
${rows ? `<ul class="sc-list">${rows}</ul>` : "<p class=\"note\">還沒有報告。</p>"}
<p class="note">同一位球員在姊妹站<a href="${SISTER}/scouting/">旅外球員情報站</a>也有一份,
那邊看的是旅外脈絡(從哪裡來、合約、與其他旅外球員對照),這邊看的是 NPB 脈絡。兩份互補,不是同一份貼兩次。</p>`,
  });
}

// ---------------------------------------------------------------------------
// 賽程 /schedule/、/schedule/{年-月}/、/schedule/{球團代碼}/
//
// 為什麼不是照抄 npb.jp:照抄等於做一個比它更差的它。這裡對台灣讀者多三件
// 官方沒有的東西 —— 繁體中文隊名與球場、**台灣時間**(日本早一小時),
// 以及每一隊都連得到本站的球團頁(那一隊現在的成績與選手)。
// ---------------------------------------------------------------------------
const WEEK = ["日", "一", "二", "三", "四", "五", "六"];
const SCODE = new Map(league.teams.map((t) => [t.short, t.code]));
const sTeam = (short) => {
  const code = SCODE.get(short);
  return code ? `<a href="${BASE}team/${code}/">${esc(short)}</a>` : esc(short);
};

function gameTable(games, { showTeam = true } = {}) {
  // npb.jp 的開賽時間是賽程公布之後才陸續補上的(2026-12 查 2027 年:868 場
  // 一場都還沒有)。整欄都是「—」只是噪音,所以沒有任何一場有時間就不畫這一欄。
  const anyTime = games.some((g) => g.tw);
  const byDate = new Map();
  for (const g of games) {
    if (!byDate.has(g.date)) byDate.set(g.date, []);
    byDate.get(g.date).push(g);
  }
  return `<div class="tw"><table class="stat sched">
<thead><tr><th class="sticky-l">日期</th>${anyTime ? "<th>台灣時間</th>" : ""}${showTeam ? "<th>客隊</th><th>主隊</th>" : "<th>對戰</th>"}<th>球場</th></tr></thead>
<tbody>${[...byDate].map(([d, gs]) => {
    const dt = new Date(`${d}T00:00:00+09:00`);
    const label = `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}<span class="wk">（${WEEK[dt.getUTCDay()]}）</span>`;
    return gs.map((g, i) => `<tr>${i === 0
      ? `<th class="sticky-l" rowspan="${gs.length}">${label}</th>` : ""}
${anyTime ? `<td class="n">${esc(g.tw || "—")}</td>` : ""}
${showTeam ? `<td>${sTeam(g.away)}</td><td>${sTeam(g.home)}</td>`
      : `<td>${sTeam(g.away)} <span class="lt">＠</span> ${sTeam(g.home)}</td>`}
<td>${esc(zhName(g.place || ""))}${g.note ? `<span class="lt">${esc(g.note)}</span>` : ""}</td></tr>`).join("");
  }).join("")}</tbody></table></div>`;
}

const schedNote = (season) => {
  const games = SCHED?.games || [];
  const anyTime = games.some((g) => g.tw);
  const fromPage = games.filter((g) => g.place_from === "page").length;
  return `<p class="note">公式戰(例行賽)賽程,取自 npb.jp 的 ${season} 年月份賽程頁。
${anyTime
    ? "<b>表上是台灣時間</b> —— 日本比台灣早一小時,官方表寫的是日本時間,這裡已經換算過。"
    : "<b>開賽時間 npb.jp 還沒公布</b>(通常在球季開打前才陸續補上),所以表上沒有時間欄;公布之後本站會自動帶入,並換算成台灣時間。"}
球場:npb.jp 的賽程頁<b>只有在不是主隊常用球場時才印出球場名</b>(${season} 年 ${games.length} 場裡有 ${fromPage} 場),
其餘由主隊的主場補上 —— 這一部分是本站推得的,不是官方表寫的。沒有通用中文名的球場留日文原名,不自行音譯。
賽程會因天候改期,實際開賽時間以球團公告為準。</p>`;
};

function schedulePages() {
  if (!SCHED?.games?.length) return;
  const season = SCHED.season;
  const games = SCHED.games;
  const months = [...new Set(games.map((g) => g.date.slice(0, 7)))].sort();
  // 開賽時間還沒公布的時候,標題不要寫「(台灣時間)」—— 那是一個頁面上
  // 還沒有的東西,點進來看不到就是標題殺人。
  const TW = games.some((g) => g.tw) ? "(台灣時間)" : "";
  const opening = games.filter((g) => g.date === games[0].date);
  const mLabel = (m) => `${Number(m.slice(5, 7))} 月`;

  // --- 總覽
  page({
    path: "/schedule/",
    crumb: [["首頁", "/"], ["賽程", ""]],
    jsonLd: [crumbs([["日本職棒情報站", "/"], ["賽程", "/schedule/"]])],
    image: ogCard({
      file: "schedule.png",
      title: `${season} 年日職賽程`,
      sub: `開幕 ${opening[0].date.slice(5).replace("-", " 月 ")} 日・全季 ${games.length} 場`,
      stats: [[games.length, "場"], [months.length, "個月"], [12, "球團"]],
    }),
    title: `${season} 年日本職棒賽程表${TW}｜日本職棒情報站`,
    h1: `${season} 年日本職棒賽程`,
    desc: `${season} 年日本職棒公式戰完整賽程,全季 ${games.length} 場、${Number(games[0].date.slice(5, 7))} 月 ${Number(games[0].date.slice(8, 10))} 日開幕。隊名與球場為繁體中文${TW ? ",時間已換算成台灣時間" : ";開賽時間 npb.jp 尚未公布"}。`,
    body: `<p class="lead">${season} 年公式戰全季 <b>${games.length} 場</b>,
從 ${esc(games[0].date)} 開幕到 ${esc(games[games.length - 1].date)}。${TW ? "表上的時間是<b>台灣時間</b>。" : "開賽時間 npb.jp 還沒公布,公布後本站會自動帶入並換算成台灣時間。"}</p>
<section><h2>開幕戰(${esc(games[0].date)})</h2>${gameTable(opening)}</section>
<section><h2>依月份</h2><p class="mates">${months.map((m) =>
      `<a href="${BASE}schedule/${m}/">${esc(mLabel(m))}<span class="lt">${games.filter((g) => g.date.startsWith(m)).length} 場</span></a>`).join("")}</p></section>
<section><h2>依球團</h2><p class="mates">${league.teams.map((t) =>
      `<a href="${BASE}schedule/${t.code}/">${esc(t.zh)}</a>`).join("")}</p></section>
${schedNote(season)}`,
  });

  // --- 每個月
  for (const m of months) {
    const gs = games.filter((g) => g.date.startsWith(m));
    const i = months.indexOf(m);
    page({
      path: `/schedule/${m}/`,
      crumb: [["首頁", "/"], ["賽程", "schedule/"], [mLabel(m), ""]],
      jsonLd: [crumbs([["日本職棒情報站", "/"], ["賽程", "/schedule/"], [`${season} 年${mLabel(m)}`, `/schedule/${m}/`]])],
      title: `${season} 年 ${mLabel(m)}日職賽程${TW}｜日本職棒情報站`,
      h1: `${season} 年 ${mLabel(m)}日本職棒賽程`,
      desc: `${season} 年 ${mLabel(m)}日本職棒公式戰賽程共 ${gs.length} 場,隊名與球場為繁體中文${TW ? ",時間已換算成台灣時間" : ";開賽時間 npb.jp 尚未公布"}。`,
      body: `<p class="lead">${mLabel(m)}共 <b>${gs.length} 場</b>${TW ? ",時間為<b>台灣時間</b>" : ""}。</p>
<nav class="years">${months.map((x) => x === m ? `<b>${esc(mLabel(x))}</b>` : `<a href="${BASE}schedule/${x}/">${esc(mLabel(x))}</a>`).join("")}</nav>
${gameTable(gs)}
${schedNote(season)}
<p class="more">${i > 0 ? `<a href="${BASE}schedule/${months[i - 1]}/">← ${esc(mLabel(months[i - 1]))}</a>　` : ""}
<a href="${BASE}schedule/">全年賽程</a>${i < months.length - 1 ? `　<a href="${BASE}schedule/${months[i + 1]}/">${esc(mLabel(months[i + 1]))} →</a>` : ""}</p>`,
    });
  }

  // --- 每一隊
  for (const t of league.teams) {
    const gs = games.filter((g) => g.home === t.short || g.away === t.short);
    if (!gs.length) continue;
    const home = gs.filter((g) => g.home === t.short).length;
    page({
      path: `/schedule/${t.code}/`,
      crumb: [["首頁", "/"], ["賽程", "schedule/"], [t.zh, ""]],
      jsonLd: [crumbs([["日本職棒情報站", "/"], ["賽程", "/schedule/"], [`${t.zh} ${season} 賽程`, `/schedule/${t.code}/`]])],
      title: `${t.short} ${season} 年賽程表${TW}｜日本職棒情報站`,
      h1: `${t.zh} ${season} 年賽程`,
      desc: `${t.zh}(${t.ja})${season} 年公式戰賽程共 ${gs.length} 場,其中主場 ${home} 場。對手與球場為繁體中文${TW ? ",時間已換算成台灣時間" : ";開賽時間 npb.jp 尚未公布"}。`,
      body: `<p class="lead"><a href="${BASE}team/${t.code}/">${esc(t.zh)}</a>${season} 年公式戰
<b>${gs.length} 場</b>(主場 ${home} 場、客場 ${gs.length - home} 場)${TW ? ",時間為<b>台灣時間</b>" : ""}。</p>
${gameTable(gs, { showTeam: false })}
${schedNote(season)}
<p class="more"><a href="${BASE}team/${t.code}/">${esc(t.zh)}的成績與選手名單 →</a>　<a href="${BASE}schedule/">全年賽程 →</a></p>`,
    });
  }
}

// ---------------------------------------------------------------------------
function main() {
  if (existsSync(DIST)) rmSync(DIST, { recursive: true });
  mkdirSync(DIST, { recursive: true });
  cpSync(join(ROOT, "src/site.css"), join(DIST, "site.css"));
  cpSync(join(ROOT, "src/site.js"), join(DIST, "site.js"));
  // static/ 原樣複製到根目錄:搜尋引擎的驗證檔那類「必須在根路徑、但不是頁面」的東西
  if (existsSync(join(ROOT, "static"))) cpSync(join(ROOT, "static"), DIST, { recursive: true });

  home();
  leaders();
  seasonsIndex();
  // 當季那一年的 /standings/{年}/ 不建 —— 首頁就是當季,建了等於自己跟自己重複
  for (const y of ALL_SEASONS.filter((x) => x !== SEASON)) yearPage(y);
  leaderCatPages();
  champions();
  if (AWP) { awardsIndex(); awardCatPages(); for (const y of AWP_YEARS) awardYearPage(y); }
  if (FRAN.length) { franchiseIndex(); for (const f of FRAN) franchisePage(f); }
  teamsIndex();
  playersIndex();
  about();
  for (const t of league.teams) teamPage(t);
  for (const e of PIDX.values()) playerPage(e);
  if (scouting.length) { scoutingIndex(); scoutingPages(); }
  schedulePages();

  // lastmod 見上面 LASTMOD_PATH 那段:每一頁各自記,內容沒變就沿用舊日期。
  // 給 make_og.py 的清單(它不重算一次「誰有個人頁」與字形轉換)。
  // 這個檔只是 build 的中介產物,不是網站內容 —— 但留在 dist 裡無害,也方便查。
  writeFileSync(join(DIST, "og-index.json"), JSON.stringify(
    // pos 也要帶過去(已經轉成台灣字形的「內野手」)—— make_og.py 不重算一次字形,
    // 不然卡片上會印日文的「内野手」,跟頁面不一致
    [...PIDX.values()].map((e) => ({ id: e.p.id, zh: e.zh, slug: e.slug, pos: zhName(e.p.pos) }))));
  writeFileSync(join(DIST, "og-pages.json"), JSON.stringify(ogCards, null, 1));

  const urls = pages.map((p) => {
    const d = (LASTMOD_NEW[p] || {}).d || TODAY;
    return `  <url><loc>${ORIGIN}${p}</loc><lastmod>${d}</lastmod></url>`;
  }).join("\n");
  writeFileSync(join(DIST, "sitemap.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
  writeFileSync(LASTMOD_PATH, JSON.stringify({
    _說明: "每一頁的內容雜湊與最後變動日,給 sitemap 的 lastmod 用。由 build.mjs 自動維護,"
      + "不要手改。雜湊是切掉 footer 之後的整頁 HTML —— footer 裡的擷取日每天都會變。",
    _注意: "刪掉這個檔會讓下一次 build 把所有頁的 lastmod 都設成當天,等於又送一次假訊號。",
    updated: TODAY,
    pages: Object.fromEntries(Object.entries(LASTMOD_NEW).sort()),
  }, null, 1) + "\n");
  console.log(`  lastmod:${lastmodStats.changed} 頁內容有變(日期更新為 ${TODAY})、`
    + `${lastmodStats.kept} 頁沿用舊日期`);
  // llms.txt:給語言模型看的站台說明(旅外站也有一份)。它不是標準、Google 不讀,
  // 但 AI 問答引擎抓到時,這一頁決定它怎麼描述這個站 —— 與其讓它自己猜,不如寫清楚
  // 資料來源、更新頻率,以及**我們沒有什麼**(年薪與球速)。
  const nAll = league.teams.reduce((a, t) => a + t.players.length, 0);
  writeFileSync(join(DIST, "llms.txt"), `# 日本職棒情報站(npb.clutchgtime.com)

> 日本職棒(NPB)的繁體中文資料庫,收錄 ${ALL_SEASONS[ALL_SEASONS.length - 1]}–${ALL_SEASONS[0]} 年共 ${ALL_SEASONS.length} 個球季。
> 每一季都有最終戰績、球團打擊與投手合計、聯盟表彰與個人成績前十;${SEASON} 年另有 ${nAll} 位選手的一軍與二軍成績(打擊、投球、守備)、十二隊的球團合計與各項個人排行前十,其中 ${PIDX.size} 位有個人頁。

資料來源:日本野球機構(npb.jp)官方成績頁,每天台灣時間清晨自動更新一次,擷取時間 ${(league.fetched_at || "").slice(0, 10)}。
頁面上的數字全部由來源資料直接生成,不含人工推估。

## 名字的寫法
日本選手的漢字名直接使用,只把日本新字體換成台灣通行字形(髙橋→高橋、上沢→上澤、浅村→淺村、佐々木→佐佐木)。
片假名登録名(多為外籍球員)保留原文,沒有查證過的通用中文譯名之前不自行音譯;各選手頁同時列出日文原名。

## 這個站沒有收錄
年薪與球速(npb.jp 不公布,媒體推定各家不同)、逐場成績、三軍與教育聯盟成績(不在官方公式戦統計內)、
守備範圍類的進階指標(UZR、DRS —— 需要逐球落點資料,npb.jp 不公布,本站不自行推估)。

## 守備成績
個人頁上的守備表取自 npb.jp 的個人守備成績頁,列的是**實際守過的位置**(不是登録守位),所以同一人會有好幾列。
守備率 =(刺殺+助殺)÷(刺殺+助殺+失誤),**只反映碰到的球有沒有處理掉,碰不到的球不算**,
因此守備率高不等於守備好。捕逸與盜壘阻止率只有捕手有,其餘守位標「—」表示不適用、不是零。

## 主要頁面
- [首頁:${SEASON} 年兩聯盟戰績與個人排行](${ORIGIN}/)
- [個人排行榜](${ORIGIN}/leaders/): 兩聯盟 11 個項目的前十名。每個項目各有一頁,內容是「${SEASON} 年兩聯盟前十 + ${pastYears[pastYears.length - 1]}–${SEASON} 年歷年第一 + 這 ${pastYears.length + 1} 年進榜次數最多的選手」;**進榜次數是本站從各年度官方排行頁數出來的,npb.jp 沒有這種跨年統計,而且是用名字比對,同名球員會被併在一起**
${standings.leagues[0].leaders.map((c) => `  - [${c.name}排行](${ORIGIN}/leaders/${c.key}/)`).join("\n")}
- [歷年成績](${ORIGIN}/standings/): ${ALL_SEASONS.length} 個球季的索引,依十年分組。1945 年戰時停賽沒有球季;1939–1949 年為日本野球連盟(單一聯盟),1950 年起分為中央聯盟與太平洋聯盟;太平洋聯盟 1973–1982 年採前後期制,勝敗表最後一欄是「前期 / 後期」的名次不是勝差。**已經解散或改名的球團一律留日文原名**,查不到通用中文譯名之前不自行音譯
- [球隊合計成績](${ORIGIN}/teams/): 十二隊的團隊打擊、投手、守備合計與**聯盟內**名次(名次照 npb.jp 官方頁的排序,不是 12 隊一起排 —— 兩聯盟賽程與對手不同,混在一起排等於發明一個官方沒有的數字)
- [歷年表彰選手](${ORIGIN}/awards/): ${AWP ? `${AWP_YEARS[AWP_YEARS.length - 1]}–${AWP_YEARS[0]}` : ""} 年**實際頒發的獎項**,取自 npb.jp 官方表彰頁:最有價值球員、最佳新人、最佳九人、三井金手套獎、沢村榮治賞、正力松太郎賞,以及各項成績獎與聯盟特別表彰。另有最有價值球員與最佳新人的**投票票數**(1/2/3 位票數與點數)。**這跟上面的歷年第一不是同一件事** —— 那是該年該項目成績的第一名(接得到 1939 年),官方自己註明成績第一名不等於當年正式頒發的獎項。得獎者用 npb.jp 的選手編號對回球員頁,不是用名字${AWP ? `
${AW_PAGES.filter((x) => awRowsOf(x).length).map((x) => `  - [歷年${x.zh}](${ORIGIN}/awards/${x.slug}/)`).join("\n")}` : ""}
- [球團沿革](${ORIGIN}/franchise/): ${FRAN.length} 個球團、${FRAN.reduce((a, f) => a + f.spans.length, 0)} 個歷代隊名與各自的年份,以及南海、阪急、近鐵、西鐵、大洋這些已經不存在的名字現在分別是哪一隊。**年份全部取自 npb.jp 年度別成績的勝敗表**;承接關係是公開史實,由本站以三個檢查驗證(每個隊名只屬於一個球團、同一球團年份不重疊、整個球團年份連續無洞)。隊名的中文寫法只換漢字、不翻片假名(西鉄 → 西鐵、近鉄 → 近鐵),整串片假名又查不到通用中文譯名的留日文原名
- [歷年各項王者](${ORIGIN}/champions/): ${pastYears[pastYears.length - 1]}–${SEASON} 年各項第一名
- [選手一覽](${ORIGIN}/players/): ${PIDX.size} 位一軍主力,依球團整理
- 聯盟排名:球員頁上的「${SEASON} 年○○聯盟排名」表,由本站用同一份官方成績算出每個人在自己聯盟一軍的名次(母體是該聯盟該季一軍有出賽紀錄的選手,每一列標明人數)。**進了官方排行榜前十的項目一律印官方名次,本站不另外算**;並列同名次、下一個跳號,所以會出現官方前十名單上沒有的「第 10 名」(那是並列)。打擊率、上壘率、長打率、OPS 須達規定打席(試合數 × 3.1)、防禦率須達規定投球回(試合數 × 1.0),沒過門檻的項目不列而非給一個很後面的名次。打擊率由本站以安打 ÷ 打數重算到完整精度(官方同率時用到小數第四位);上壘率與長打率無法重算(算式需要死球與高飛犧牲打,npb.jp 的成績頁沒有那兩欄)。算法寫在 [關於本站](${ORIGIN}/about/#ranks)
- 20-80 評分:球員頁上的五項評分由本站依**該層級當季的實際分布**計算(50 = 聯盟平均,每 10 分一個標準差),**不是球探目測的未來潛力**;算式、門檻與常模人數寫在 [關於本站](${ORIGIN}/about/#grades)${scouting.length ? `
- [台灣球員球探報告](${ORIGIN}/scouting/): ${scouting.length} 位在日台將的逐位分析,材料只有 npb.jp 的公開成績` : ""}
- [關於本站與資料來源](${ORIGIN}/about/)
${league.teams.map((t) => `- [${t.zh}](${ORIGIN}/team/${t.code}/): ${t.players.length} 位選手的一軍、二軍成績`).join("\n")}
${ALL_SEASONS.filter((y) => y !== SEASON).slice(0, 10).map((y) => `  - [${y} 年](${ORIGIN}/standings/${y}/)`).join("\n")}
  - …共 ${ALL_SEASONS.length} 季,完整清單在 ${ORIGIN}/standings/

## 相關站台
- [旅外球員情報站](https://players.clutchgtime.com/): 同一個維護者的姊妹站,追蹤台灣旅外球員(美國職棒、日職、韓職)的逐場與每日戰報
`);
  // 站標的最後一塊:Android 加到主畫面時用的清單。順便讓 <link rel="manifest">
  // 不是死連結 —— 稽核會抓。
  writeFileSync(join(DIST, "site.webmanifest"), JSON.stringify({
    name: "日本職棒情報站", short_name: "日職情報", lang: "zh-Hant-TW",
    start_url: BASE, display: "browser", background_color: "#11151a", theme_color: "#11151a",
    icons: [
      { src: `${BASE}icon-192.png`, sizes: "192x192", type: "image/png" },
      { src: `${BASE}icon-512.png`, sizes: "512x512", type: "image/png" },
      { src: `${BASE}logo.svg`, sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
  }, null, 1));
  writeFileSync(join(DIST, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap.xml\n`);
  // GitHub Pages 的自訂網域靠 dist 根目錄這個檔(與旅外站 public/CNAME 同一套做法)。
  // 從 SITE_ORIGIN 推出來,不另外寫死 —— 兩個地方各寫一次網域,遲早有一天會不一樣。
  writeFileSync(join(DIST, "CNAME"), new URL(ORIGIN).host + "\n");

  // 改過名的網址 → 轉址頁。球員頁的網址就是中文名,所以字形對照表一改網址就變;
  // GitHub Pages 沒有伺服器端轉址,**meta refresh 0 + canonical 是能做到最接近 301 的做法**
  // (Google 明講會把它當永久轉址處理)。另外一定要有一條**看得見的連結** ——
  // 不跑 JS、不處理 refresh 的爬蟲要靠它才走得到新頁。
  // 轉址頁不走 page(),所以不進 sitemap:它不是一頁內容,是一塊路標。
  if (existsSync(join(ROOT, "scripts/renames.json"))) {
    const rn = JSON.parse(readFileSync(join(ROOT, "scripts/renames.json"), "utf8")).renames || [];
    for (const r of rn) {
      const dir = join(DIST, r.from.replace(/^\/|\/$/g, ""));
      mkdirSync(dir, { recursive: true });
      const to = ORIGIN + encodeURI(r.to);
      writeFileSync(join(dir, "index.html"), `<!doctype html>
<html lang="zh-Hant-TW">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="0; url=${esc(encodeURI(r.to))}">
<link rel="canonical" href="${esc(to)}">
<title>${esc(r.name)}｜日本職棒情報站</title>
<link rel="stylesheet" href="${BASE}site.css">
</head>
<body><main><h1>這一頁搬家了</h1>
<p class="lead">本站把日本新字體統一換成台灣通行字形(浅 → 淺),所以這位選手的網址跟著變了。</p>
<p class="more"><a href="${esc(encodeURI(r.to))}">前往 ${esc(r.name)} 的選手頁 →</a></p>
</main></body></html>
`);
    }
    if (rn.length) console.log(`  轉址頁 ${rn.length} 個(舊網址 → 新網址,不進 sitemap)`);
  }

  // GitHub Pages 的 404。個人頁的網址帶中文,打錯一個字就會掉到這裡 ——
  // 與其給 GitHub 的預設頁,不如給一條回首頁與球隊列表的路。
  // 404 要是一頁真的 404,不是把首頁換個標題 —— 掉到這裡的人需要的是「往哪走」,
  // 不是再看一次戰績表。
  // 變數不能叫 home —— 同一個函式裡有 home() 這個函式,const 會把整個 scope 遮掉,
  // 連前面幾行的 home() 呼叫都會變成 TDZ 錯誤(剛才就踩了一次)
  const homeHtml = readFileSync(join(DIST, "index.html"), "utf8");
  const head = homeHtml.slice(0, homeHtml.indexOf("<main>"));
  writeFileSync(join(DIST, "404.html"),
    head.replace(/<title>.*?<\/title>/, "<title>找不到這一頁｜日本職棒情報站</title>")
    + `<main><h1>找不到這一頁</h1>
<p class="lead">網址可能打錯了,或那一頁已經不在。選手頁的網址帶中文,複製貼上時容易斷掉。</p>
<nav class="jump"><a href="${BASE}">${SEASON} 年戰績</a><a href="${BASE}leaders/">個人排行</a>`
    + `<a href="${BASE}players/">選手一覽</a><a href="${BASE}champions/">歷年王者</a></nav>
</main></body></html>`);

  const players = league.teams.reduce((a, t) => a + t.players.length, 0);
  console.log(`產生 ${pages.length} 頁(首頁 + 排行 + 歷年 ${ALL_SEASONS.length - 1} 季 + ${league.teams.length} 隊 + ${PIDX.size} 個人頁)、`
    + `資料庫 ${players} 位選手、sitemap ${pages.length} 筆`);
}

main();
