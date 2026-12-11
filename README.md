# 日職資料庫（npb-tracker）

NPB 12 球團的戰績、個人排行與全體選手季賽成績，繁體中文靜態站。
零相依、零建置工具：`node scripts/build.mjs` 直接產出 `dist/`。

```
python3 scripts/fetch_standings.py   # 兩聯盟戰績 + 22 份個人排行 → public/data/standings.json
python3 scripts/fetch_league.py      # 12 隊名單 + 一軍/二軍打擊投手成績 → public/data/league.json
node scripts/build.mjs               # → dist/（14 頁）
python3 -m http.server 8311 --directory dist
```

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

## 還沒做

- 選手個人頁（1083 頁）：要先有內部連結結構與片假名對照表，否則會變成一堆孤島頁
- 逐場成績 / 每日賽果：解析器（`_npbsrc.py` 之外的 `parse_box`）還沒搬過來，季外也沒有比賽
- 歷年資料：`fetch_standings.py --season YYYY` 已經支援回補，但還沒跑
