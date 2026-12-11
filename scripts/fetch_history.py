#!/usr/bin/env python3
"""歷年成績回補 → public/data/history.json

為什麼要有這支:現在每位選手頁只有當季一行,124 頁都偏薄,而「薄」正是新網域
最容易被搜尋引擎冷處理的地方。補上逐年表之後,一頁才回答得了「他這幾年打成怎樣」。

做法與 fetch_league.py 同源,差別只有兩點:
 ① 掃 **全部 12 隊** 再用名字對人,不是只看他現在這一隊 —— 球員會換隊,
    2023 年的成績在前東家那一頁上。
 ② 只留目前名單上的人(有個人頁的人)。離隊、退休的人的成績不是不重要,
    是這個站現在沒有地方放。

**這支不進每日流程。** 歷年資料不會變,每天重抓 192 個網址只是擾民;
要補新的一年或修正舊資料時,手動跑一次就好。

用法:
  python3 scripts/fetch_history.py                 # 預設補當季前 4 年
  python3 scripts/fetch_history.py --years 2021 2022
  python3 scripts/fetch_history.py --force         # 已經有的年份也重抓
"""
import argparse
import json
import sys
import time
import unicodedata
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import _npbsrc as N  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
LEAGUE = ROOT / "public" / "data" / "league.json"
OUT = ROOT / "public" / "data" / "history.json"
ALIAS_PATH = Path(__file__).resolve().parent / "name_aliases.json"
ALIAS = {k: v["to"] for k, v in json.loads(ALIAS_PATH.read_text(encoding="utf-8"))["aliases"].items()}


def key(name):
    """與 fetch_league.py 的 key() 同一套(NFKC + 異體字對照)。
    相容漢字那個坑在歷年頁一樣會踩到,見該檔註解。"""
    n = unicodedata.normalize("NFKC", name)
    return ALIAS.get(n, n)


def main():
    league = json.loads(LEAGUE.read_text(encoding="utf-8"))
    season = league["season"]
    ap = argparse.ArgumentParser()
    ap.add_argument("--years", type=int, nargs="+", default=list(range(season - 4, season)))
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()

    teams = [{"code": t["code"], "zh": t["zh"], "short": t["short"]} for t in league["teams"]]
    # 名字 → (球員 id, 目前球隊)。同名的人先記下來,之後遇到就跳過不猜。
    byname, dupes = {}, set()
    for t in league["teams"]:
        for p in t["players"]:
            k = key(p["name_ja"])
            if k in byname:
                dupes.add(k)
            byname[k] = p["id"]
    for k in dupes:
        byname.pop(k, None)
    if dupes:
        print(f"同名球員 {len(dupes)} 人,歷年成績無法確定是誰,略過:{'、'.join(sorted(dupes))}")

    hist = {}
    if OUT.exists() and not args.force:
        hist = json.loads(OUT.read_text(encoding="utf-8")).get("players", {})

    for year in args.years:
        if not args.force and any(str(year) in v for v in hist.values()):
            print(f"{year}:已有資料,跳過(要重抓加 --force)")
            continue
        hit = 0
        for t in teams:
            for level, suffix in (("一軍", "1"), ("二軍", "2")):
                for grp, letter in (("hitting", "idb"), ("pitching", "idp")):
                    html = N.get(f"{N.BASE}/bis/{year}/stats/{letter}{suffix}_{t['code']}.html")
                    time.sleep(0.3)
                    if not html:
                        continue
                    for name, rec in N.parse_stats_table(html, grp == "pitching").items():
                        pid = byname.get(key(name))
                        if not pid:
                            continue        # 當年在、現在不在名單上的人,這個站沒有地方放
                        s = N.season_pitching(rec) if grp == "pitching" else N.season_hitting(rec)
                        if grp == "pitching":
                            s["er"] = N.to_num(rec.get("自責点"))
                        s["team"] = t["zh"]  # 當年效力的球隊,跟現在可能不一樣
                        hist.setdefault(pid, {}).setdefault(str(year), {}).setdefault(level, {})[grp] = s
                        hit += 1
        print(f"{year}:對到 {hit} 筆(12 隊 × 一二軍 × 投打 = 48 頁)")
        if N.host_down():
            print("::warning::npb.jp 判定不可用,中止,已抓到的不寫入")
            return 1

    OUT.write_text(json.dumps({
        "fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": "npb.jp",
        "players": hist,
    }, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    yrs = sorted({y for v in hist.values() for y in v})
    print(f"\n寫入 {OUT}:{len(hist)} 位球員、年份 {', '.join(yrs)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
