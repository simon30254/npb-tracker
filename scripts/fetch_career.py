#!/usr/bin/env python3
"""生涯通算成績 → public/data/career.json

為什麼要有這支:站上每一張逐年表底下都掛著這句話 ——

    合計那一列只涵蓋本站收錄的年份(最早 2017 年),球員在那之前的成績不在內

那句但書是誠實的,但一個想被當成「查日職成績就來這裡」的站,不能每一頁都帶著它。
npb.jp 的個人成績頁 /bis/players/{id}.html 就是答案:它有**從出道到今年的完整
年度別成績**,而且最後一列是 npb.jp 自己算好的「通算」—— 不是我們加總的,
是官方的數字。

這一頁還補上了球團成績頁沒有的欄位:二壘打、三壘打、犧打、犧飛、死球、
壘打數、併殺打,以及直接給的打率/長打率/出塁率。本站的逐年表原本因為缺這些
分項而把上壘率與 OPS 留空,有了這份就補得起來。

**只有一軍。** npb.jp 的個人成績頁不收二軍 —— 二軍仍然用 fetch_history.py
回補的 2017 年起那份。兩者在頁面上要分開標示,不要混成一張表。

**這支不進每日流程。** 1083 人就是 1083 個請求,每天跑一次是擾民;而且年度別
成績一年只變一次(球季結束後)。球季中要更新當年那一列,跑 --force 就好。

  python3 scripts/fetch_career.py            # 只抓還沒有的人(新加入的選手)
  python3 scripts/fetch_career.py --force    # 全部重抓(球季結束後跑一次)
  python3 scripts/fetch_career.py --limit 20 # 先試水溫

用法上的提醒:跑完**不要**順手把 dist 推上去 —— build 會自己讀新的 career.json。
"""
import argparse
import json
import re
import sys
import time
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import _npbsrc as N  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
LEAGUE = ROOT / "public" / "data" / "league.json"
OUT = ROOT / "public" / "data" / "career.json"

# npb.jp 的欄位名 → 本站的鍵。沒列到的欄位就是不收。
BAT = {
    "試合": "g", "打席": "pa", "打数": "ab", "得点": "r", "安打": "h", "二塁打": "2b",
    "三塁打": "3b", "本塁打": "hr", "塁打": "tb", "打点": "rbi", "盗塁": "sb",
    "盗塁刺": "cs", "犠打": "sh", "犠飛": "sf", "四球": "bb", "死球": "hbp",
    "三振": "so", "併殺打": "gidp", "打率": "avg", "長打率": "slg", "出塁率": "obp",
}
PIT = {
    "登板": "g", "勝利": "w", "敗北": "l", "セーブ": "sv", "H": "hld", "HP": "hp",
    "完投": "cg", "完封勝": "sho", "無四球": "nbb", "勝率": "wpct", "打者": "tbf",
    "投球回": "ip", "安打": "h", "本塁打": "hr", "四球": "bb", "死球": "hbp",
    "三振": "so", "暴投": "wp", "ボーク": "bk", "失点": "r", "自責点": "er", "防御率": "era",
}


class Tables(HTMLParser):
    """把頁面裡的表格讀成 [[列][格]]。

    **為什麼不用正規表示式**:投手頁的「投球回」是一個**巢狀表格**
    (<td><table><td>155</td><td>.2</td></table></td> = 155.2 局),
    非貪婪的 <td>(.*?)</td> 會先match到裡面那一格,整列就錯位了。
    這裡用深度計數:只在最外層表格切列與格,巢狀表格的文字直接併進當前那一格。
    """

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tables, self._depth, self._row, self._cell = [], 0, None, None

    def handle_starttag(self, tag, attrs):
        if tag == "table":
            self._depth += 1
            if self._depth == 1:
                self.tables.append([])
        elif self._depth == 1 and tag == "tr":
            self._row = []
        elif self._depth == 1 and tag in ("td", "th"):
            self._cell = []

    def handle_endtag(self, tag):
        if tag == "table":
            if self._depth == 1 and self._row:
                self.tables[-1].append(self._row)
                self._row = None
            self._depth = max(0, self._depth - 1)
        elif self._depth == 1 and tag == "tr":
            if self._row is not None and self._row:
                self.tables[-1].append(self._row)
            self._row = None
        elif self._depth == 1 and tag in ("td", "th"):
            if self._cell is not None and self._row is not None:
                # **格子裡的空白全部拿掉**,不是只 strip 兩端:巢狀的投球回表格
                # 會在 "791" 與 ".2" 之間留下換行與縮排,接起來就是
                # "791\r\n      .2"。這裡的值不是數字就是球團名,沒有一個需要空白。
                self._row.append(re.sub(r"\s+", "", "".join(self._cell)).replace("　", ""))
            self._cell = None

    def handle_data(self, data):
        if self._cell is not None:
            self._cell.append(data)


def tidy(v):
    """'' → None;數字照原樣存字串(打率 .306、投球回 155.2 都要保留寫法)。"""
    v = (v or "").strip()
    return v or None


def parse_player(html):
    """→ {'batting': {...}, 'pitching': {...}},沒有就不放那個鍵。"""
    t = Tables()
    t.feed(html)
    out = {}
    for tb in t.tables:
        if len(tb) < 2:
            continue
        head = tb[0]
        if not head or head[0] != "年度":
            continue
        is_pit = "登板" in head
        colmap = PIT if is_pit else BAT
        years, total = [], None
        for row in tb[1:]:
            if len(row) != len(head):
                continue
            rec = {}
            for k, v in zip(head, row):
                key = colmap.get(k)
                if key and key not in rec:        # 安打/本塁打 在投手表只出現一次,但保險
                    rec[key] = tidy(v)
            year, team = tidy(row[0]), tidy(row[1])
            if team == "通算" or not year:
                total = rec
            else:
                years.append({"year": year, "team": team, **rec})
        if years or total:
            out["pitching" if is_pit else "batting"] = {"years": years, "total": total}
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    args = ap.parse_args()

    league = json.loads(LEAGUE.read_text(encoding="utf-8"))
    people = [(p["id"], p["name_ja"]) for t in league["teams"] for p in t["players"]]

    data, missing = {}, []
    if OUT.exists() and not args.force:
        prev = json.loads(OUT.read_text(encoding="utf-8"))
        data = prev.get("players", {})

    todo = [(i, n) for i, n in people if args.force or i not in data]
    if args.limit:
        todo = todo[: args.limit]
    print(f"名單 {len(people)} 人,這次要抓 {len(todo)} 人"
          + ("" if args.force else "(已有的跳過,要重抓加 --force)"))

    got = 0
    for n, (pid, name) in enumerate(todo, 1):
        html = N.get(f"{N.BASE}/bis/players/{pid}.html")
        time.sleep(0.4)
        if not html:
            missing.append({"id": pid, "name": name})
            continue
        rec = parse_player(html)
        if not rec:
            # 抓得到頁面但沒有年度別成績 = 今年剛入團、還沒有一軍紀錄。
            # 這不是錯誤,但要記成空的,否則下次又會去抓一次。
            rec = {}
        data[pid] = rec
        got += 1
        if n % 100 == 0:
            print(f"  {n}/{len(todo)} …")
        if N.host_down():
            print("::warning::npb.jp 判定不可用,中止;已經抓到的照常寫入")
            break

    withrec = sum(1 for v in data.values() if v)
    OUT.write_text(json.dumps({
        "fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": "npb.jp /bis/players/{id}.html(個人年度別成績)",
        "_說明": "**只有一軍。** npb.jp 的個人成績頁不收二軍成績,二軍仍由 fetch_history.py "
                 "回補的 2017 年起那份負責。total 那一欄是 npb.jp 自己算好的通算,不是本站加總的。"
                 "空的 {} 代表抓得到頁面但沒有年度別成績(今年剛入團、還沒有一軍紀錄)。",
        "missing": missing,
        "players": data,
    }, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"\n寫入 {OUT}:{len(data)} 人(其中 {withrec} 人有一軍年度別成績)"
          + (f"、抓不到 {len(missing)} 人" if missing else ""))
    for m in missing[:10]:
        print(f"  缺:{m['name']}({m['id']})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
