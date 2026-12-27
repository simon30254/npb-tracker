#!/usr/bin/env python3
"""年度別成績 1939–2026 → public/data/yearly.json

為什麼要有這支:本站原本只有 2017 年以後,一個「日職資料站」沒有歷史等於沒有骨幹。
npb.jp 的年度別成績頁**一頁就包含那一年那個聯盟的全部**:
  勝敗表、球團打擊、球團投手、聯盟表彰、個人打擊前十、個人投手前十
而且從 1939 年一路到今年都有。164 個網址換 88 個球季。

資料來源:npb.jp 官方(無 API,解析 HTML;需瀏覽器 UA)
  /bis/yearly/yakyuremmei_{年}.html    日本野球連盟 1939–1949(**沒有 1945**,戰時停賽)
  /bis/yearly/centralleague_{年}.html  中央聯盟 1950–
  /bis/yearly/pacificleague_{年}.html  太平洋聯盟 1950–

這幾頁的 HTML 跟成績頁不一樣,**整頁是一個巢狀大表格**,所以不能用
_npbsrc 的 _TableExtractor(它會把巢狀表格併進外層儲存格,正是投球回那個需求)。
這裡改用每一段的錨點 <a name="..."> 之後的第一張表,各自解析。

兩個非解析不可的版面細節:
 ① 投球回拆成兩格:class="yearinPitch1"(整數)+ "yearinPitch2"(.1/.2 的零頭),
    不併起來會變成兩欄,而且第二欄多半是空的。球團投手表是 yeartePitch1/2。
 ② 勝敗表裡有一格 class="stdSpan" 的空白墊片,不丟掉會多一個空欄。

**值一律照原樣存成字串,不轉數字。** 1985 年首位打者是 .3284 對 .3280(四位小數
用來分并列)、勝差寫成「- -」—— 轉成數字就看不出官方到底怎麼寫的了。欄名也照
日文原樣存,年代不同欄位就不同(早年沒有中繼、沒有 HP),由 build.mjs 負責對照成中文。

**這支不進每日流程。** 歷史不會變,當年度那一頁由 fetch_standings.py 負責。
要補新的一年或修正舊資料時手動跑一次就好。

用法:
  python3 scripts/fetch_yearly.py              # 缺的年份才抓
  python3 scripts/fetch_yearly.py --force      # 全部重抓(164 個請求)
  python3 scripts/fetch_yearly.py --years 1985 2026
"""
import argparse
import json
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import _npbsrc as N  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "data" / "yearly.json"

# 聯盟:(網址前綴, 代碼, 日文名, 起, 迄)。jbl 用 league.json 不會出現的代碼,
# 免得跟央聯/洋聯的 c/p 撞在一起。
LEAGUES = [
    ("yakyuremmei", "jbl", "日本野球連盟", 1939, 1949),
    ("centralleague", "c", "セントラル・リーグ", 1950, None),
    ("pacificleague", "p", "パシフィック・リーグ", 1950, None),
]
NO_SEASON = {1945}          # 戰時停賽,npb.jp 也沒有這一年的頁
FIRST_YEAR = 1939

# 錨點 → 輸出的段落名
SECTIONS = [
    ("standings", "standings"),
    ("teamBatting", "team_hitting"),
    ("teamPitching", "team_pitching"),
    ("LeagueLeaders", "awards"),
    ("indBatting", "leaders_b"),
    ("indPitching", "leaders_p"),
]
# 投球回被拆成兩格的 class(整數 + 零頭)
IP_PAIRS = {"yearinpitch1": "yearinpitch2", "yeartepitch1": "yeartepitch2"}
DROP_CLASS = {"stdspan"}    # 勝敗表裡的空白墊片


def cells_of(row_html):
    """→ [(class, 文字), ...]"""
    out = []
    for m in re.finditer(r"(?is)<t([hd])([^>]*)>(.*?)</t\1>", row_html):
        cls = (re.search(r'class="([^"]*)"', m.group(2)) or [None, ""])[1].strip().lower()
        txt = N.strip_tags(m.group(3)).replace("　", "").strip()
        # 球隊名那一格被排版撐開成固定寬度:(名 古 屋)、(ロ ッ テ)、( 翼 )。
        # 空白是版面不是資料,但**只在括號裡面清掉** —— 勝差寫成「- -」、
        # 前後期名次寫成「1 / 2」,那兩種的空白是有意義的,不能一併清。
        if txt.startswith("(") and txt.endswith(")"):
            txt = re.sub(r"\s+", "", txt)
        out.append((cls, txt))
    return out


def merge(cells):
    """丟掉墊片、把投球回的兩格併回一格。"""
    out, i = [], 0
    while i < len(cells):
        cls, txt = cells[i]
        if cls in DROP_CLASS:
            i += 1
            continue
        if cls in IP_PAIRS and i + 1 < len(cells) and cells[i + 1][0] == IP_PAIRS[cls]:
            frac = cells[i + 1][1]
            out.append(txt + (frac if frac.startswith(".") else ""))
            i += 2
            continue
        out.append(txt)
        i += 1
    return out


def norm_col(c):
    """欄名正規化。_npbsrc._norm_header 只換全形的「｜」(U+FF5C),而球團投手表用的是
    **半形** |(セ|ブ)—— 兩種都要換成長音,不然欄名會有兩種寫法。
    (不在 _npbsrc.py 裡改:那個檔只放從旅外站複製過來的程式碼,見它的檔頭。)"""
    return N._norm_header(c).replace("|", "ー")


def section(html, anchor):
    """錨點之後的第一張表 → {cols, rows}(表彰段沒有表頭,回 rows)。"""
    m = re.search(r'(?is)<a\s+name="%s"\s*>.*?(<table[^>]*>.*?</table>)' % re.escape(anchor), html)
    if not m:
        return None
    rows = [merge(cells_of(r)) for r in re.findall(r"(?is)<tr[^>]*>(.*?)</tr>", m.group(1))]
    rows = [r for r in rows if any(x for x in r)]
    if not rows:
        return None
    # 表頭:第一列全是 <th> 就當表頭。表彰段整段都是 <td>,沒有表頭。
    first = re.search(r"(?is)<tr[^>]*>(.*?)</tr>", m.group(1)).group(1)
    has_head = "<th" in first.lower()
    if not has_head:
        # 表彰段:**項目名空白的那一列代表「跟上一列同一個獎」**(并列),不是壞資料。
        # 1943 年名古屋的加藤正二與古川清蔵同為 4 支本壘打,就長這樣。
        # 在這裡就把項目名補上去,不要讓 build.mjs 再猜一次。
        label = ""
        for r in rows:
            if r and r[0]:
                label = r[0]
            elif r:
                r[0] = label
        # 頁尾的「(注)」那種說明列不是獎項,丟掉
        rows = [r for r in rows if r and r[0] and not r[0].startswith("(")]
        return {"cols": None, "rows": rows}
    cols = [norm_col(c) for c in rows[0]]
    body = rows[1:]
    # 投球回在資料列被併成一格(整數 + 零頭),但**表頭那一格的 <th> 還在**,
    # 所以欄名會比資料多一個空的。把緊接在投球回後面的那個空欄名拿掉 ——
    # 不能從右邊砍空欄名了事:選手後面那個空欄名是球隊欄,是真的有值的。
    if "投球回" in cols:
        i = cols.index("投球回")
        if i + 1 < len(cols) and cols[i + 1] == "":
            cols.pop(i + 1)
    if body and len(cols) != len(body[0]):
        print(f"  [WARN] {anchor}:欄名 {len(cols)} 個、資料 {len(body[0])} 格,對不起來 → "
              f"{cols}")
    return {"cols": cols, "rows": body}


def fetch(prefix, year):
    html = N.get(f"{N.BASE}/bis/yearly/{prefix}_{year}.html")
    if html is None:
        return None
    out = {}
    for anchor, key in SECTIONS:
        sec = section(html, anchor)
        if sec:
            out[key] = sec
    return out or None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--years", type=int, nargs="+")
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()

    have = {}
    if OUT.exists():
        have = json.loads(OUT.read_text(encoding="utf-8")).get("seasons", {})

    this_year = datetime.now(timezone.utc).astimezone().year
    years = args.years or [y for y in range(FIRST_YEAR, this_year + 1) if y not in NO_SEASON]

    seasons = dict(have)
    got = skipped = 0
    for year in years:
        ys = str(year)
        for prefix, code, name, lo, hi in LEAGUES:
            if year < lo or (hi and year > hi):
                continue
            if not args.force and any(l.get("id") == code for l in seasons.get(ys, {}).get("leagues", [])):
                skipped += 1
                continue
            data = fetch(prefix, year)
            if N.host_down():
                print("  [WARN] npb.jp 判定不可用 → 停止,已抓到的照樣寫檔")
                years = []
                break
            if not data:
                print(f"  [WARN] {prefix}_{year} 抓不到或解析不出東西")
                continue
            entry = seasons.setdefault(ys, {"season": year, "leagues": []})
            entry["leagues"] = [l for l in entry["leagues"] if l.get("id") != code]
            entry["leagues"].append({"id": code, "name": name, **data})
            entry["leagues"].sort(key=lambda l: ["jbl", "c", "p"].index(l["id"]))
            got += 1
            time.sleep(0.4)
        if got and got % 20 == 0:
            print(f"  …{year} 年,已抓 {got} 份")

    if not seasons:
        print("  [WARN] 一筆都沒有 → 不覆寫既有檔案")
        return 1

    OUT.write_text(json.dumps({
        "fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": f"{N.BASE}/bis/yearly/{{yakyuremmei|centralleague|pacificleague}}_{{年}}.html",
        "_值的寫法": "一律照官方原樣的字串,不轉數字:1985 年首位打者 .3284 對 .3280"
                     "(四位小數用來分并列)、勝差「- -」。轉成數字就看不出官方怎麼寫的。",
        "_欄名": "照日文原樣。年代不同欄位就不同(早年沒有中繼、沒有 HP),"
                 "由 build.mjs 對照成中文;對不到的欄位要看得出來,不要默默吃掉。",
        "_沒有的年份": "1945 年戰時停賽,npb.jp 沒有這一年;1936–1938 不在 npb.jp 的"
                      "年度別成績索引裡,所以本站的歷史從 1939 年起算,不寫 1936。",
        "seasons": dict(sorted(seasons.items())),
    }, ensure_ascii=False, indent=1), encoding="utf-8")
    n_lg = sum(len(v["leagues"]) for v in seasons.values())
    print(f"寫入 {OUT.relative_to(ROOT)}:{len(seasons)} 個球季、{n_lg} 份聯盟資料"
          f"(這次新抓 {got}、沿用 {skipped})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
