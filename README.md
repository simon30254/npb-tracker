# 日本職棒情報站（npb-tracker）

NPB 12 球團的戰績、個人排行與全體選手季賽成績，繁體中文靜態站。
零相依、零建置工具：`node scripts/build.mjs` 直接產出 `dist/`。

```
python3 scripts/fetch_standings.py   # 兩聯盟戰績 + 22 份個人排行 → public/data/standings.json
python3 scripts/fetch_league.py      # 12 隊名單 + 一軍/二軍打擊投手成績 → public/data/league.json
node scripts/build.mjs               # → dist/（145 頁）
python3 scripts/make_og.py           # 分享圖卡 + apple-touch-icon（要 Pillow 與中文字型）
node scripts/audit.mjs               # 死鏈、孤島頁、title 重複、description 過長
python3 -m http.server 8311 --directory dist
```

## 部署：GitHub Pages（跟旅外站同一套）

`npb.clutchgtime.com` 走 GitHub Pages，不是 Cloudflare Pages —— 旅外站
`players.clutchgtime.com` 就是這樣跑的（`actions/deploy-pages@v4` + `CNAME` 檔），
而 clutchgtime.com 的 DNS 在 **Bluehost**（`ns1/ns2.bluehost.com`），不在 Cloudflare。

- `.github/workflows/deploy.yml`：push 到 main 或每日資料更新跑完 → build → 稽核 → 發佈
- `dist/CNAME` 由 `build.mjs` 從 `SITE_ORIGIN` 推出來，不另外寫死網域
- DNS 那一筆要在 Bluehost 加：`npb` CNAME → `simon30254.github.io`
- **repo 必須是 public**：免費方案的 GitHub Pages 不支援 private repo

## 這個站跟「旅外球員情報站」的關係

旅外站（`players.clutchgtime.com`，repo `tw-baseball`）每天就在抓 npb.jp 的同一批頁面，
只是**只挑 14 位台灣球員、其餘全部丟掉**。這個站把丟掉的那些留下來，所以：

- `scripts/_npbsrc.py` 是從 `tw-baseball/scripts/fetch_npb.py` **整段複製**的解析器
- `scripts/fetch_standings.py` 是從 `tw-baseball/scripts/fetch_npb_standings.py` 整份複製的

兩邊共用的規矩：**npb.jp 改版時先在旅外站修好、驗過，再整段覆蓋這裡**，不要兩邊各改一半。
這是「複製一份」這種做法唯一能活下去的用法。

## 兩條內容規矩

**球員姓名照 npb.jp 原文。** 日文漢字在中文裡本來就是同樣的字，不需要翻；片假名登録名
（外籍球員，1083 人裡 114 人、10.5%）沒有可查證的通用中文譯名之前一律留原文，
**不自行音譯**。同旅外站 `team_zh.json` 的「查不到就別加，留原文反而顯眼好補」。

**數字沒有就寫「—」，不要補 0。** 0 是一個斷言（例：二軍成績頁沒有中繼欄，寫 0 等於
宣稱他二軍零中繼，而我們其實是不知道）。

## 名字對不上的兩種情況

成績頁與名冊頁的登録名偶爾對不上，分兩種，處理方式不同：

1. **Unicode 相容漢字** —— 伊藤大海的「海」在成績頁是 `U+FA45`、名冊頁是 `U+6D77`，
   肉眼一模一樣。一律由 `fetch_league.py` 的 NFKC 正規化處理，不要手動列。
   （這一條在旅外站是潛在的漏抓：那邊用人工 `roster_match` 繞過，但沒有 NFKC。）
2. **異體字與登録名不同** —— 俠/侠 是兩個不同的統一漢字，NFKC 不會合併；張峻瑋在名冊頁
   登記為片假名「張峻ウェイ」。這種列在 `scripts/name_aliases.json`，每筆要寫原因。

目前 1083 人、對不上 0 人。

## 資料來源與授權

資料取自日本野球機構（npb.jp）官方成績頁，無官方 API，解析 HTML。
`npb.jp/robots.txt` 回 404（站上沒有 robots.txt），因此沒有像韓職官網那樣的明文禁止；
抓取量為每天 60 個網址（12 隊名冊 + 48 份成績頁），每次請求間隔 0.25–0.4 秒。
**事實不受著作權保護，表達受保護** —— 這個站只呈現數據本身，不搬運任何一家的句子。

## 選手個人頁：只做上過排行榜的 124 人

1083 人全開等於一次生出一千頁沒人搜、內容又一樣薄的孤島頁。開的是**排行榜上的人**
（22 份榜 × 前十，去重後 124 人），由 `build.mjs` 的 `playerIndex()` 決定；要放寬條件
（例如一軍 300 打席以上）改那一個函式即可。

頁面欄位是照 Search Console 實測的查詢挑的。同一個帳號近半年的體育類查詢幾乎都是
`{名}成績`、`{名}數據`、`{名}打擊率`／`{名}防禦率`、`{名}身高`、`{名}幾歲`，所以
這些都直接寫在頁面上。**`{名}年薪` 與 `{名}球速` 同樣是熱門查詢，但 npb.jp 沒有這
兩種資料，就不寫** —— 要補得另外找可查證的來源。

### 字形：台灣人搜尋時打的是台灣字形

`scripts/kanji_zh.json` 把日本新字體換成台灣通行字形（髙橋→高橋、上沢→上澤、
佐々木→佐佐木、武内→武內⋯共 36 個字，1083 人裡實際出現過的才列）。

這不是翻譯，是同一個字的不同寫法，所以跟「片假名不自行音譯」那條規矩不衝突。
而且有實測支撐：clutchgtime.com 近半年有「佐佐木朗希身高」1174 次曝光，**沒有任何
一個查詢寫「佐々木」**。保險做法是頁面同時印出日文原名，兩種寫法都查得到。

## 還沒做

- 逐場成績 / 每日賽果：解析器（旅外站的 `parse_box`）還沒搬過來，季外也沒有比賽
- 歷年資料：`fetch_standings.py --season YYYY` 已經支援回補，但還沒跑
- 年薪與球速：熱門查詢，但 npb.jp 沒有，需要另外的可查證來源
- 片假名登錄名的外籍球員（124 人裡 18 人）目前照原文，沒有中文譯名
