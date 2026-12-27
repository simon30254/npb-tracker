#!/usr/bin/env python3
"""球團合計成績 → public/data/team_stats.json

為什麼要有這支:球團頁列了 80–120 個球員,**卻沒有一列球隊合計**。
「這一隊打擊率多少」「哪一隊防禦率最低」是看球隊頁的人第一個會問的事,
而官方一直都有公布,六個網址就抓得完。

資料來源:npb.jp 官方(無 API,解析 HTML;需瀏覽器 UA)
  /bis/{年}/stats/tmb_{c,p}.html   チーム打撃成績
  /bis/{年}/stats/tmp_{c,p}.html   チーム投手成績
  /bis/{年}/stats/tmf_{c,p}.html   チーム守備成績
三張表都是單一表格、六隊一列,而且**官方已經依該類的頭牌數字排好序**
(打擊依打率、投手依防御率、守備依守備率),所以聯盟內名次直接用列的順序,
不自己重排 —— 自己排會在並列時跟官方對不起來。

球隊名在這三頁上用的是**短寫法**(DeNA、巨人、広島、ソフトバンク),跟個人年度別
成績頁的長寫法(横浜DeNA、読売、広島東洋)是兩套。一律查 team_ja_zh.json 換成
中文短名,再用 teams.json 的 short 對回球團代碼;對不到就記進 unmatched,不猜。

用法:
  python3 scripts/fetch_team_stats.py
  python3 scripts/fetch_team_stats.py --year 2025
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
SCRIPTS = Path(__file__).resolve().parent
LEAGUE = ROOT / "public" / "data" / "league.json"
OUT = ROOT / "public" / "data" / "team_stats.json"

TEAM_JA = json.loads((SCRIPTS / "team_ja_zh.json").read_text(encoding="utf-8"))["map"]
TEAM_DEFS = json.loads((SCRIPTS / "teams.json").read_text(encoding="utf-8"))["teams"]
SHORT_TO_CODE = {t["short"]: t["code"] for t in TEAM_DEFS}

# 官方欄名 → 本站欄位。**率值一律留字串**(".246"、"2.79"、"1280.1"),
# 轉成 float 會把 .246 印成 0.246,而日職的寫法沒有前面那個 0。
GROUPS = {
    "hitting": ("tmb", {
        "打率": "avg", "試合": "g", "打席": "pa", "打数": "ab", "得点": "r", "安打": "h",
        "二塁打": "d2", "三塁打": "d3", "本塁打": "hr", "塁打": "tb", "打点": "rbi",
        "盗塁": "sb", "盗塁刺": "cs", "犠打": "sh", "犠飛": "sf", "四球": "bb",
        "故意四": "ibb", "死球": "hbp", "三振": "so", "併殺打": "gdp",
        "長打率": "slg", "出塁率": "obp",
    }),
    "pitching": ("tmp", {
        "防御率": "era", "試合": "g", "勝利": "w", "敗北": "l", "セーブ": "sv",
        "ホールド": "hld", "ＨＰ": "hp", "完投": "cg", "完封勝": "sho", "無四球": "nbb",
        "勝率": "pct", "打者": "tbf", "投球回": "ip", "安打": "h", "本塁打": "hr",
        "四球": "bb", "故意四": "ibb", "死球": "hbp", "三振": "so", "暴投": "wp",
        "ボーク": "bk", "失点": "ra", "自責点": "er",
    }),
    "fielding": ("tmf", {
        "守備率": "fpct", "試合": "g", "守備機会": "tc", "刺殺": "po", "補殺": "a",
        "失策": "e", "併殺・参加": "dp_part", "併殺・球団": "dp_team", "捕逸": "pb",
    }),
}
# 字串欄位(比率與投球回)。其餘一律轉整數。
TEXT_COLS = {"avg", "slg", "obp", "era", "pct", "fpct", "ip"}


def parse(html, cols):
    """→ [(球隊短名, {欄位: 值}), ...],順序照官方(= 聯盟內名次)。"""
    ex = N._TableExtractor()
    ex.feed(html)
    for rows in ex.tables:
        if len(rows) < 3:
            continue
        head = [N._norm_header(h) for h in rows[0]]
        if head[0] not in ("チーム", "球団"):
            continue
        out = []
        for r in rows[1:]:
            if len(r) != len(head):
                continue
            cell = dict(zip(head, r))
            team = N.norm_name(r[0])
            if not team:
                continue
            rec = {}
            for ja, en in cols.items():
                if ja not in cell:
                    continue
                v = re.sub(r"\s+", "", cell[ja])
                rec[en] = v if en in TEXT_COLS else N.to_num(v)
            out.append((team, rec))
        if out:
            return out
    return []


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--year", type=int)
    args = ap.parse_args()
    season = args.year or json.loads(LEAGUE.read_text(encoding="utf-8"))["season"]

    teams, unmatched = {}, []
    for grp, (prefix, cols) in GROUPS.items():
        for lg in ("c", "p"):
            url = f"{N.BASE}/bis/{season}/stats/{prefix}_{lg}.html"
            html = N.get(url)
            if html is None:
                if N.host_down():
                    print("  [WARN] npb.jp 判定不可用 → 停止,不覆寫既有檔案")
                    return 1
                print(f"  [WARN] 抓不到 {url}")
                continue
            rows = parse(html, cols)
            if not rows:
                print(f"  [WARN] {url} 解析不到球團列 —— 官方可能改版了,先不寫這一組")
                continue
            for i, (ja, rec) in enumerate(rows, 1):
                code = SHORT_TO_CODE.get(TEAM_JA.get(ja, ""))
                if not code:
                    unmatched.append({"group": grp, "league": lg, "team_ja": ja,
                                      "why": "team_ja_zh.json 或 teams.json 對不到"})
                    continue
                # 名次直接用官方的列序 —— 這三頁都已經依該類頭牌數字排好
                teams.setdefault(code, {})[grp] = {"rank": i, **rec}
            print(f"  {prefix}_{lg}: {len(rows)} 隊")
            time.sleep(0.5)

    if len(teams) != 12:
        print(f"  [WARN] 只對到 {len(teams)} 隊(應該 12)→ 不覆寫既有檔案")
        return 1

    OUT.write_text(json.dumps({
        "season": season,
        "fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": f"{N.BASE}/bis/{season}/stats/tmb_*.html, tmp_*.html, tmf_*.html",
        "_名次說明": "rank 是該聯盟內的名次,直接取官方頁的列序(打擊依打率、投手依防御率、"
                     "守備依守備率排序),不是本站重排的。並列時官方怎麼排就怎麼排。",
        "_欄位說明": "比率(avg/slg/obp/era/pct/fpct)與投球回(ip)留字串,照官方寫法"
                     "(.246 不是 0.246);其餘為整數。",
        "teams": teams,
        "unmatched": unmatched,
    }, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"寫入 {OUT.relative_to(ROOT)}:12 隊 × {len(GROUPS)} 類,對不到 {len(unmatched)} 筆")
    return 0


if __name__ == "__main__":
    sys.exit(main())
