#!/usr/bin/env python3
"""歷年表彰選手 2002–2026 → public/data/award_pages.json

為什麼要有這支:站上原本的獎項資料(scripts/awards.json,來自姊妹站)只有
**MVP、最佳新人、沢村賞**三項。而 npb.jp 的 /award/{年}/ 底下是一整組頁面:
最佳九人、金手套、各項記録表彰、正力賞、長嶋賞,還有 **MVP 與最佳新人的投票票數**。
票數那一塊中文圈沒有人整理過 ——「佐藤輝明拿了 213 張第一名票、1,167 分」
這種問題現在查不到答案。

資料來源:npb.jp 官方(無 API,解析 HTML;需瀏覽器 UA)
  /award/{年}/cl.html          中央聯盟表彰(記者投票/記録/連盟特別)
  /award/{年}/pl.html          太平洋聯盟表彰
  /award/{年}/glove.html       三井ゴールデン・グラブ賞(**2003 年起**,2002 是 404)
  /award/{年}/shosawa.html     正力松太郎賞・沢村栄治賞・長嶋茂雄賞
  /award/{年}/voting_mvp.html  最優秀選手 投票結果(1/2/3 位票數與點數)
  /award/{年}/voting_rok.html  最優秀新人 投票結果(得票數)

/award/backnumber.html 上掛的年份是 **2002–2026**,再往前官方沒有這一組頁。
往前的獎項另有來源:public/data/yearly.json 的表彰段接得到 1939 年,
但那一段**只有「該年該項目成績的第一名」,不是正式頒發的獎項**,兩者不要混用。

### 這支刻意不抓的東西
- voting_bt9.html(最佳九人投票):一年兩聯盟 110 列 × 25 年 ≈ 2,800 列,
  而讀者要的是誰當選,不是誰拿到 3 票。**當選名單在 cl/pl 頁上已經有了。**
- month(月間MVP)、sayonara、hikeshi、speedup、farm/2e/2c/2w(二軍)、
  npb(審判員表彰):搜尋需求低,而每一頁都是一套要維護的解析。要加的時候
  再加,一次做完比較省事不是理由 —— 沒人看的解析壞掉不會有人發現。

### 兩個版面細節
 ① **2002 年沒有選手連結。** 2003 年起每個獎項是
    `<a href=".../bis/players/{id}.html" class="player_unit_1">`,
    2002 年是 `<div class="player_unit_1">` —— 同樣的內層結構,少了 id。
    有 id 就存 id:**用 id 對回 league.json 比用名字可靠得多**
    (名字有全形空白、異體字、改名、同名同姓)。
 ② **獎項名稱逐年漂移。** 「最優秀選手」(2002–2014)→「最優秀選手賞」(2026)、
    「ベストナイン （投手）」(2008,中間有個空白)→「ベストナイン（投手）」。
    這裡**照原樣存**,正規化留給 build.mjs ——
    資料檔要能回答「官方那一年是怎麼寫的」,那是原始資料的職責。

值一律存成字串,不轉數字(點數寫成「1,167」,有千分位逗號)。

**這支不進每日流程。** 獎項一年只公布一次,而這是 149 個請求。
球季結束、表彰式之後手動跑一次補當年度就好:
  python3 scripts/fetch_award_pages.py --years 2027

用法:
  python3 scripts/fetch_award_pages.py             # 缺的年份才抓
  python3 scripts/fetch_award_pages.py --force     # 全部重抓(149 個請求)
  python3 scripts/fetch_award_pages.py --years 2002 2026
"""
import argparse
import html as _html
import json
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import _npbsrc as N  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "data" / "award_pages.json"

FIRST_YEAR = 2002           # /award/backnumber.html 上最早的一年
LAST_YEAR = datetime.now(timezone.utc).year
GLOVE_FROM = 2003           # 2002 年的 glove.html 是 404

# 頁面 → 這一頁用哪一種解析。unit = player_unit_1 區塊;vote = 投票結果表格
PAGES = [
    ("cl", "unit"), ("pl", "unit"), ("glove", "unit"), ("shosawa", "unit"),
    ("voting_mvp", "vote"), ("voting_rok", "vote"),
]
# 投票頁的欄位。MVP 是 1/2/3 位票數加點數,新人王只有得票數。
VOTE_COLS = {
    "voting_mvp": ["name", "team", "v1", "v2", "v3", "pts"],
    "voting_rok": ["name", "team", "votes"],
}


def txt(s):
    """去標籤 + 解 HTML entity。全形空白保留 —— 官方的人名就是用全形空白分隔
    姓與名(「佐藤 輝明」),去掉會跟 league.json 的登録名對不上,
    而對名字的事統一由 build.mjs 的 nkey() 處理。"""
    return re.sub(r"[ \t\r\n]+", " ", _html.unescape(re.sub(r"(?s)<[^>]+>", "", s))).strip()


def one(pat, s):
    m = re.search(pat, s, re.I | re.S)
    return txt(m.group(1)) if m else ""


def notes(blk):
    """備註欄 → 依 <br> 切開的字串陣列。見下面 parse_units 裡的說明。"""
    m = re.search(r'<dd class="comment">(.*?)</dd>', blk, re.I | re.S)
    if not m:
        return []
    return [x for x in (txt(p) for p in re.split(r"(?i)<br\s*/?>", m.group(1))) if x]


def parse_units(page):
    """player_unit_1 區塊 → [{section, award, name, team, note, pid}]

    區塊沒有結束標記可以靠(2002 是 div、之後是 a,而且巢狀),所以用**偏移量**切:
    把 h4/h5 與每個 player_unit_1 的位置排在一起,每個區塊取到下一個區塊為止。
    """
    marks = []
    for m in re.finditer(r"(?is)<h([45])[^>]*>(.*?)</h\1>", page):
        marks.append((m.start(), "h" + m.group(1), txt(m.group(2))))
    for m in re.finditer(r'(?is)<(a|div)([^>]*?)class="player_unit_1"', page):
        marks.append((m.start(), "unit", m.group(2)))
    marks.sort(key=lambda x: x[0])

    out, h4, h5 = [], "", ""
    for i, (pos, kind, val) in enumerate(marks):
        if kind == "h4":
            h4, h5 = val, ""
            continue
        if kind == "h5":
            h5 = val
            continue
        end = marks[i + 1][0] if i + 1 < len(marks) else len(page)
        blk = page[pos:end]
        name = one(r'<dt class="name">(.*?)</dt>', blk)
        if not name:
            continue
        pid = ""
        pm = re.search(r"/bis/players/(\d+)\.html", val)
        if pm:
            pid = pm.group(1)
        out.append({
            # 金手套頁用 h5 分聯盟、h4 是空的;cl/pl 頁用 h4 分表彰類別、沒有 h5。
            # 兩個都留著,由 build.mjs 決定怎麼用 —— 這裡猜一個「主要」的反而會丟資訊。
            "section": h4, "sub": h5,
            "award": one(r"<h6[^>]*>(.*?)</h6>", blk),
            "name": name,
            # 球團寫成「（阪神）」,括號去掉再存:它是版面,不是資料
            "team": one(r'<dd class="team">(.*?)</dd>', blk).strip("（）()"),
            # 備註欄。**要照 <br> 切開** —— 2002–2005 年把兩件事塞在同一格:
            #   <dd class="comment">勝利　17<br>3年ぶり2度目</dd>
            # 併成一個字串會得到「勝利　173年ぶり2度目」,17 跟 3 黏在一起,
            # 之後再怎麼拆都還原不回來。<br> 是來源裡真實存在的分隔,不能丟。
            # 2006 年起多半只有一段(成績或受賞次數),那就是只有一個元素的陣列。
            "notes": notes(blk),
            "pid": pid,
        })
    return out


def parse_vote(page, key):
    """投票結果頁 → {total, valid, c:[...], p:[...]}

    三張表:[0] 投票總數/有效投票數、[1] 中央聯盟、[2] 太平洋聯盟。
    2002 年到 2026 年這個結構完全沒變過。
    """
    tables = re.findall(r"(?is)<table[^>]*>(.*?)</table>", page)
    if len(tables) < 3:
        return None
    cols = VOTE_COLS[key]

    def cells(tr):
        return [txt(c) for c in re.findall(r"(?is)<t[dh][^>]*>(.*?)</t[dh]>", tr)]

    head = [cells(tr) for tr in re.findall(r"(?is)<tr[^>]*>(.*?)</tr>", tables[0])]
    totals = {}
    for row in head:
        if len(row) >= 3 and row[0]:
            totals[row[0]] = {"c": row[1], "p": row[2]}

    out = {"totals": totals}
    for lg, tbl in (("c", tables[1]), ("p", tables[2])):
        rows = []
        for tr in re.findall(r"(?is)<tr[^>]*>(.*?)</tr>", tbl)[1:]:
            cs = cells(tr)
            # 最佳九人那頁會有只有一格的守位分隔列;MVP/新人王頁沒有,
            # 但留著這個防呆,免得哪一年官方加了分組列就整頁解析歪掉
            if len(cs) < len(cols) + 1:
                continue
            row = dict(zip(cols, cs[1:]))
            # 球團在票數表上寫成「（神）」(近年是一個字的簡稱)或「読売」(早年是全名),
            # 括號是版面不是資料,去掉;簡稱與全名照原樣留著 —— 統一成哪一種是顯示層的事
            row["team"] = row.get("team", "").strip("（）()")
            # 第一格是得獎記號「◎」。存成布林,不要存那個符號 ——
            # 符號是版面,而且不同年份不保證用同一個字
            row["win"] = bool(cs[0].strip())
            rows.append(row)
        out[lg] = rows
    return out


def fetch_year(year, log):
    """抓一年的六頁。任何一頁抓不到就回 None,不要存半年份的資料。"""
    got = {}
    for name, kind in PAGES:
        if name == "glove" and year < GLOVE_FROM:
            continue
        url = f"{N.BASE}/award/{year}/{name}.html"
        page = N.get(url)
        if page is None:
            log.append(f"{year} {name} 抓不到")
            return None
        if kind == "unit":
            got[name] = parse_units(page)
        else:
            got[name] = parse_vote(page, name)
        time.sleep(0.4)

    if not got.get("cl") or not got.get("pl"):
        log.append(f"{year} 聯盟表彰是空的")
        return None
    return {
        "league": {"c": got["cl"], "p": got["pl"]},
        "glove": got.get("glove") or [],
        "special": got.get("shosawa") or [],
        "voting": {"mvp": got.get("voting_mvp"), "roy": got.get("voting_rok")},
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true", help="已經有的年份也重抓")
    ap.add_argument("--years", nargs="+", type=int, help="只抓這幾年")
    args = ap.parse_args()

    old = {}
    if OUT.exists():
        old = (json.loads(OUT.read_text(encoding="utf-8")) or {}).get("years") or {}

    want = args.years or list(range(FIRST_YEAR, LAST_YEAR + 1))
    todo = [y for y in want if args.force or args.years or str(y) not in old]
    if not todo:
        print(f"{OUT} 已經有 {len(old)} 個年度,沒有要補的(--force 可全部重抓)")
        return 0

    years = dict(old)
    log, ok = [], 0
    for y in todo:
        if N.host_down():
            log.append(f"{y} 起跳過(npb.jp 連不上)")
            break
        rec = fetch_year(y, log)
        if rec is None:
            continue
        years[str(y)] = rec
        ok += 1
        n = len(rec["league"]["c"]) + len(rec["league"]["p"]) + len(rec["glove"]) + len(rec["special"])
        print(f"  {y}:表彰 {n} 筆、投票 {'有' if rec['voting']['mvp'] else '無'}")

    if not ok:
        print("::warning::一年也沒抓到,保留舊檔")
        return 0

    OUT.write_text(json.dumps({
        "fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": "https://npb.jp/award/{年}/",
        "_說明": "npb.jp 官方表彰頁,2002 年起(再往前官方沒有這一組頁)。"
                 "金手套 2003 年起(2002 年的 glove.html 是 404)。"
                 "獎項名稱照官方原樣存,逐年會漂移(最優秀選手 / 最優秀選手賞),正規化由 build.mjs 做。"
                 "pid 是 npb.jp 的選手編號,對得回 league.json 的 id;2002 年的頁面沒有選手連結,所以那一年是空的。"
                 "notes 是備註欄依 <br> 切開的陣列:記者投票類的獎寫受賞次數(初受賞 / 2年連続3度目),"
                 "記録による表彰寫那一年的成績(防御率 1.85 / 安打 165),2002–2005 年兩者寫在同一格、"
                 "用 <br> 分隔,所以會有兩個元素。沒有備註就是空陣列,不要填「無」。",
        "_不含": "最佳九人投票(voting_bt9)、月間MVP、サヨナラ賞、HIKESHI賞、"
                 "スピードアップ賞、二軍表彰、審判員表彰 —— 刻意不抓,見檔頭說明。",
        "years": dict(sorted(years.items())),
    }, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    for line in log:
        print(f"::warning::{line}")
    print(f"寫入 {OUT}:這次 {ok} 個年度,檔案共 {len(years)} 年"
          f"({min(years)}–{max(years)})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
