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

    defs = json.loads((Path(__file__).resolve().parent / "teams.json").read_text(encoding="utf-8"))["teams"]
    code_hist = {t["code"]: t.get("codes_by_year", []) for t in defs}

    def code_for(code, year):
        """npb.jp 的球隊代碼會變(歐力士 2017 以前是 bs)。用錯只會拿到 404,
        而那跟「這一年沒有這份資料」長得一模一樣,所以一定要查表。"""
        for row in code_hist.get(code, []):
            if year <= row["until"]:
                return row["code"]
        return code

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

    # **--force 只是重抓指定的年份,不是把整個檔案倒掉。** 原本的寫法在 --force 時
    # 連既有資料都不讀,寫回去就會把其他年份一起弄丟 —— 那是個只要按錯一次就
    # 損失十分鐘抓取的地雷,所以改成:永遠讀舊檔,force 時只清掉要重抓的那幾年。
    hist, missing = {}, []
    years = [str(y) for y in args.years]
    if OUT.exists():
        prev = json.loads(OUT.read_text(encoding="utf-8"))
        hist = prev.get("players", {})
        missing = [m for m in prev.get("missing", []) if m["year"] not in years]
        if args.force:
            for h in hist.values():
                for y in years:
                    h.pop(y, None)

    for year in args.years:
        if any(str(year) in v for v in hist.values()):
            print(f"{year}:已有資料,跳過(要重抓加 --force)")
            continue
        hit = 0
        for t in teams:
            for level, suffix in (("一軍", "1"), ("二軍", "2")):
                for grp, letter in (("hitting", "idb"), ("pitching", "idp")):
                    html = N.get(f"{N.BASE}/bis/{year}/stats/{letter}{suffix}_{code_for(t['code'], year)}.html")
                    time.sleep(0.3)
                    if not html:
                        # 抓不到就記下來。不記的話這種缺漏只活在一行 log 裡,
                        # 跑完就消失 —— 下次再缺幾頁,沒有人會知道。
                        missing.append({"year": str(year), "team": t["zh"], "level": level,
                                        "group": "投手" if grp == "pitching" else "打擊"})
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
        "_missing 說明": "npb.jp 上不存在或抓不到的球團成績頁。這些格子在站上會是空的,"
                         "不是球員沒出賽。audit.mjs 會把它印出來,/about/ 也會列。",
        "missing": sorted(missing, key=lambda m: (m["year"], m["team"], m["level"])),
        "players": hist,
    }, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    yrs = sorted({y for v in hist.values() for y in v})
    print(f"\n寫入 {OUT}:{len(hist)} 位球員、年份 {', '.join(yrs)}"
          + (f"、抓不到 {len(missing)} 頁" if missing else ""))
    for m in missing:
        print(f"  缺:{m['year']} {m['team']} {m['level']}{m['group']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
