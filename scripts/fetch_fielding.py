#!/usr/bin/env python3
"""個人守備成績 → public/data/fielding.json

為什麼要有這支:全站到今天為止只有打擊與投球,**守備一欄都沒有**。
那不是某一欄沒印,是整個資料維度缺席 —— 點進任何一個捕手的頁,看不出他擋不擋得住
跑者,而那是這個位置最常被問的一件事。npb.jp 官方一直都有公布,12 個網址就能覆蓋
全部的個人頁。

資料來源:npb.jp 官方(無 API,解析 HTML;需瀏覽器 UA)
  /bis/{年}/stats/idf1_{球團代碼}.html   一軍 個人守備成績
  /bis/{年}/stats/idf2_{球團代碼}.html   二軍(ファーム)個人守備成績
兩層的表格結構完全一樣:<h5>守位</h5> 後面接一張表,一頁 7 個守位
(一塁手/二塁手/三塁手/遊撃手/外野手/捕手/投手)。捕手多兩欄:捕逸、盗塁阻止率。

**同一個人會出現在多個守位的表裡**(木浪聖也 2026 年二壘、三壘、游擊各一列),
所以每人存成 list,不是存一筆。守位順序照官方頁,不重排。

球隊代碼會隨年份變(歐力士 2017 以前是 bs),查 teams.json 的 codes_by_year;
用錯只會拿到 404,而那跟「這一年沒有這份資料」長得一模一樣。

名字對人:只在**該球團自己的名單內**比對(頁面本身就告訴我們是哪一隊),
比 fetch_history.py 的全聯盟比對安全。對不到的人(季中離隊、育成註銷)記進
unmatched,不猜。

用法:
  python3 scripts/fetch_fielding.py            # 當季一軍 + 二軍,24 個請求
  python3 scripts/fetch_fielding.py --level 1  # 只抓一軍
"""
import argparse
import json
import re
import sys
import time
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import _npbsrc as N  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SCRIPTS = Path(__file__).resolve().parent
LEAGUE = ROOT / "public" / "data" / "league.json"
OUT = ROOT / "public" / "data" / "fielding.json"
ALIAS = {k: v["to"] for k, v in
         json.loads((SCRIPTS / "name_aliases.json").read_text(encoding="utf-8"))["aliases"].items()}

LEVELS = {"1": "一軍", "2": "二軍"}
# 官方欄名 → 本站欄位。捕手表多出來的兩欄放最後。
COLS = {
    "試合": "g", "刺殺": "po", "補殺": "a", "失策": "e", "併殺": "dp",
    "守備率": "fpct", "捕逸": "pb", "盗塁阻止率": "cs",
}
POSITIONS = ["一塁手", "二塁手", "三塁手", "遊撃手", "外野手", "捕手", "投手"]


def key(name):
    """與 fetch_league.py / fetch_history.py 的 key() 同一套。"""
    n = unicodedata.normalize("NFKC", N.norm_name(name))
    return ALIAS.get(n, n)


def parse(html):
    """→ [(守位, [{選手, g, po, ...}, ...]), ...],順序照頁面。"""
    out = []
    for m in re.finditer(r"(?s)<h5>(.*?)</h5>\s*<table[^>]*>(.*?)</table>", html):
        pos = N.strip_tags(m.group(1))
        if pos not in POSITIONS:
            continue
        ex = N._TableExtractor()
        ex.feed("<table>" + m.group(2) + "</table>")
        rows = ex.tables[0] if ex.tables else []
        if not rows:
            continue
        head = [N._norm_header(h) for h in rows[0]]
        recs = []
        for r in rows[1:]:
            if len(r) != len(head):
                continue
            cell = dict(zip(head, r))
            name = N.norm_name(cell.get("選手", ""))
            if not name:
                continue
            rec = {"pos": pos}
            for ja, en in COLS.items():
                if ja not in cell:
                    continue
                # 守備率/盗塁阻止率是 .993 這種字串,照官方原樣留著(除法會生出假精度)
                rec[en] = cell[ja].strip() if en in ("fpct", "cs") else N.to_num(cell[ja])
            recs.append((name, rec))
        if recs:
            out.append((pos, recs))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--level", choices=["1", "2"], nargs="+", default=["1", "2"])
    ap.add_argument("--year", type=int)
    args = ap.parse_args()

    league = json.loads(LEAGUE.read_text(encoding="utf-8"))
    season = args.year or league["season"]
    defs = json.loads((SCRIPTS / "teams.json").read_text(encoding="utf-8"))["teams"]
    code_hist = {t["code"]: t.get("codes_by_year", []) for t in defs}

    def code_for(code, year):
        for row in code_hist.get(code, []):
            if year <= row["until"]:
                return row["code"]
        return code

    players, unmatched = {}, []
    for team in league["teams"]:
        roster = {}
        for p in team["players"]:
            roster.setdefault(key(p["name_ja"]), []).append(p["id"])
        src = code_for(team["code"], season)
        for lv in args.level:
            url = f"{N.BASE}/bis/{season}/stats/idf{lv}_{src}.html"
            html = N.get(url)
            if html is None:
                if N.host_down():
                    print("  [WARN] npb.jp 判定不可用 → 停止,不覆寫既有檔案")
                    return 1
                continue
            for pos, recs in parse(html):
                for name, rec in recs:
                    ids = roster.get(key(name), [])
                    if len(ids) != 1:
                        unmatched.append({"team": team["code"], "level": LEVELS[lv],
                                          "pos": pos, "name": name,
                                          "why": "同名多人" if ids else "不在名單"})
                        continue
                    players.setdefault(ids[0], {}).setdefault(LEVELS[lv], []).append(rec)
            time.sleep(0.5)
        print(f"  {team['short']}: {sum(1 for v in players.values() if v)} 人累計")

    if not players:
        print("  [WARN] 一筆都沒抓到 → 不覆寫既有檔案")
        return 1

    # 每人的守位照官方頁順序排,出賽多的在前(同守位不會重複)
    order = {p: i for i, p in enumerate(POSITIONS)}
    for v in players.values():
        for lv in v:
            v[lv].sort(key=lambda r: (order.get(r["pos"], 99), -r.get("g", 0)))

    out = {
        "season": season,
        "fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": f"{N.BASE}/bis/{season}/stats/idf1_*.html, idf2_*.html",
        "_欄位說明": "g 出賽 / po 刺殺 / a 補殺 / e 失策 / dp 併殺 / fpct 守備率 / "
                     "pb 捕逸(限捕手) / cs 盜壘阻止率(限捕手)。"
                     "fpct 與 cs 照官方原樣留字串,不自行換算。",
        "_守備說明": "這是**實際守過的位置**,不是登録守位;同一人會有多列。"
                     "季後賽與交流戰不在這份資料內(官方分開公布)。",
        "players": players,
        "unmatched": unmatched,
    }
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    n_rec = sum(len(r) for v in players.values() for r in v.values())
    print(f"寫入 {OUT.relative_to(ROOT)}:{len(players)} 人、{n_rec} 列守位紀錄、"
          f"對不到 {len(unmatched)} 列")
    return 0


if __name__ == "__main__":
    sys.exit(main())
