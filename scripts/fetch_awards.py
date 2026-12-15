#!/usr/bin/env python3
"""日本一與個人表彰 → scripts/awards.json

來源是姊妹站 players.clutchgtime.com 已經在維護的那一份(原始出處是 npb.jp 官方:
日本大賽歷年結果頁,以及 /award/{年}/ 的表彰頁)。同一個維護者的兩個站,
**同一份資料不要抓兩次** —— 抓兩次就會有兩套可能不一致的數字,
而不一致的那一天不會有人發現。

  https://players.clutchgtime.com/data/npb_awards.json

內容:
  日本一        1950 年起(冠軍、亞軍、系列賽比數)
  MVP/新人王     2002 年起,兩聯盟各一;npb.jp 的表彰頁只收錄到 2002 年
  沢村賞        2002 年起(某些年從缺,資料裡是空陣列,不要填成「無」)

這個站怎麼用它(**刻意跟姊妹站的呈現方式不同**,不是把同一頁再貼一次):
  - 選手頁:這個人拿過什麼獎,一行一年 —— 姊妹站的選手頁只有台灣球員,沒有這些人
  - 年度頁:該年的日本一與四個獎項,接在那一年的戰績與排行後面
姊妹站那邊是一個「歷年獎項」的總表,這邊是把獎掛回人與年份上。

**這支放在每日資料流程裡跑**(與 fetch_tw_players.py 同一班)。獎項一年只變一次,
但每天多一個 22KB 的請求比「記得在球季結束後手動跑一次」可靠。抓不到就保留舊檔。

用法:python3 scripts/fetch_awards.py
"""
import json
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

SRC = "https://players.clutchgtime.com/data/npb_awards.json"
OUT = Path(__file__).resolve().parent / "awards.json"
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0 Safari/537.36")


def main():
    try:
        req = urllib.request.Request(SRC, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=30) as r:
            src = json.load(r)
    except Exception as e:
        print(f"::warning::抓不到 {SRC}({e}),保留舊檔")
        return 0

    years = src.get("years") or []
    if not isinstance(years, list) or not years:
        print("::warning::來源沒有 years 陣列,保留舊檔")
        return 0

    # 只留要用的欄位,並且把年份排好 —— 原始檔是 list,順序不保證
    out = []
    for y in sorted(years, key=lambda x: x.get("season") or 0, reverse=True):
        season = y.get("season")
        if not season:
            continue
        row = {"season": season}
        js = y.get("js") or {}
        if js.get("champ"):
            row["js"] = {k: js.get(k) for k in ("champ", "runner", "result") if js.get(k)}
        aw = y.get("awards") or {}
        keep = {}
        for lg in ("cl", "pl"):
            d = aw.get(lg) or {}
            got = {k: d[k] for k in ("mvp", "roy") if d.get(k)}
            if got:
                keep[lg] = got
        if aw.get("sawamura"):
            keep["sawamura"] = aw["sawamura"]
        if keep:
            row["awards"] = keep
        out.append(row)

    OUT.write_text(json.dumps({
        "fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": SRC,
        "_原始出處": "npb.jp 官方(日本大賽歷年結果頁 + /award/{年}/ 表彰頁),由姊妹站維護",
        "_說明": "日本一 1950 年起;MVP/新人王/沢村賞 2002 年起(npb.jp 的表彰頁只收錄到 2002)。"
                 "沢村賞某些年從缺,那幾年的陣列是空的 —— 空的就不要在頁面上寫「無」,直接不顯示那一列。",
        "years": out,
    }, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    withaw = sum(1 for y in out if y.get("awards"))
    print(f"寫入 {OUT}:{len(out)} 個年度(日本一 {sum(1 for y in out if y.get('js'))} 年、"
          f"個人表彰 {withaw} 年),最新 {out[0]['season']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
