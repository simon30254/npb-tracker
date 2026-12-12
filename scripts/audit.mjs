/**
 * 產出後的自我檢查。node scripts/audit.mjs(要先 build)
 * 旅外站那支 audit_dist.py 的精簡版,只留這個站現在真的會踩到的四條:
 *   ① 站內連結指到不存在的頁(連結數一多就一定會發生,而且沒人會手動點)
 *   ② 孤島頁:sitemap 裡有、但沒有任何一頁連過去 —— 1083 人裡只開 124 個人頁,
 *      就是為了不要製造這種頁;真的出現要馬上知道
 *   ③ title 重複(同名球員沒加隊代碼的話會撞)
 *   ④ meta description 過長(超過 160 字會被 Google 切掉)
 * 警告就是警告,不讓 CI 失敗 —— 失敗會擋住資料更新,代價比一條警告大。
 */
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const DIST = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const htmls = [];
(function walk(d) {
  for (const f of readdirSync(d)) {
    const full = join(d, f);
    if (statSync(full).isDirectory()) walk(full);
    else if (f.endsWith(".html")) htmls.push(full);
  }
})(DIST);

const pageOf = (f) => "/" + f.slice(DIST.length + 1).replace(/index\.html$/, "");

// 「本站的頁面」以 sitemap 為準。404.html、搜尋引擎驗證檔(static/ 複製過來的)
// 這些是檔案不是頁面 —— 對它們查 title/description/孤島只會製造每天都出現、
// 而且每天都要忽略的警告,那種警告很快就會沒有人看。死鏈仍然全部檢查。
const sitemap = readFileSync(join(DIST, "sitemap.xml"), "utf8");
const isPage = (p) => sitemap.includes(`<loc>${(process.env.SITE_ORIGIN || "https://npb.clutchgtime.com").replace(/\/+$/, "")}${encodeURI(p)}</loc>`);
const linked = new Set();
const problems = [];
const titles = new Map();

for (const f of htmls) {
  const h = readFileSync(f, "utf8");
  const here = pageOf(f);
  if (isPage(here)) {
    const t = (h.match(/<title>(.*?)<\/title>/) || [])[1] || "";
    if (titles.has(t)) problems.push(`title 重複:「${t}」 ${titles.get(t)} 與 ${here}`);
    titles.set(t, here);
    // 中文的搜尋結果標題大約 30 出頭個字就會被切掉(是按像素算的),而尾綴
    // 「｜日本職棒情報站」就吃掉 8 個字 —— 超過 34 代表前面那段有東西看不到。
    if (t.length > 34) problems.push(`title ${t.length} 字(>34,搜尋結果會被切):${here}`);
    const d = (h.match(/name="description" content="(.*?)"/) || [])[1] || "";
    if (!d) problems.push(`沒有 description:${here}`);
    else if (d.length > 160) problems.push(`description ${d.length} 字(>160,會被切):${here}`);
  }
  for (const m of h.matchAll(/href="(\/[^"#]*)"/g)) {
    const url = decodeURIComponent(m[1]);
    // 有副檔名的是檔案(logo.svg、apple-touch-icon.png、site.css⋯),直接查檔案在不在;
    // 沒有副檔名的才是頁面,查目錄下的 index.html。
    // 原本只跳過 css/js/xml/txt,所以加了站標之後 <link rel="icon"> 被當成死連結。
    // {2,12}:.webmanifest 有 11 個字母,原本的 5 會把它當成一個頁面路徑去找 index.html
    const isFile = /\.[a-z0-9]{2,12}$/i.test(url);
    if (isFile) {
      if (!existsSync(join(DIST, url))) problems.push(`連到不存在的檔案:${here} → ${m[1]}`);
      continue;
    }
    linked.add(url);
    if (!existsSync(join(DIST, url, "index.html"))) problems.push(`連到不存在的頁:${here} → ${m[1]}`);
  }
}
// 404.html 本來就不該有人連過去(GitHub Pages 自己會在找不到頁面時送出它)
const orphans = htmls.map(pageOf).filter((p) => p !== "/" && isPage(p) && !linked.has(p));
for (const o of orphans) problems.push(`孤島頁(沒有任何一頁連過去):${o}`);

// 來源缺漏:抓取時記下的「npb.jp 上抓不到的球團成績頁」。這種缺漏在頁面上看起來
// 就是一格空白,跟「這個人那年沒出賽」分不出來,所以一定要有人主動把它印出來。
for (const f of ["league.json", "history.json"]) {
  const path = join(DIST, "..", "public", "data", f);
  if (!existsSync(path)) continue;
  const miss = JSON.parse(readFileSync(path, "utf8")).missing || [];
  for (const m of miss) problems.push(`來源缺漏:${m.year} ${m.team} ${m.level}${m.group}成績頁抓不到`);
}

console.log(`稽核:${htmls.length} 頁、${linked.size} 個站內連結目標`);
if (!problems.length) console.log("  沒有發現問題 ✓");
else { console.log(`  ${problems.length} 項:`); for (const p of problems.slice(0, 25)) console.log("   - " + p); }
