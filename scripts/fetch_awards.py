#!/usr/bin/env python3
"""日本一 → scripts/awards.json

來源是姊妹站 players.clutchgtime.com 已經在維護的那一份(原始出處是 npb.jp 官方的
日本大賽歷年結果頁)。同一個維護者的兩個站,
**同一份資料不要抓兩次** —— 抓兩次就會有兩套可能不一致的數字,
而不一致的那一天不會有人發現。

  https://players.clutchgtime.com/data/npb_awards.json

內容:**只有日本一**(1950 年起:冠軍、亞軍、系列賽比數)。

### 2026-12-29:個人表彰移走了
原本這支還留著 MVP/新人王/沢村賞(同樣來自姊妹站)。現在那三個獎,以及最佳九人、
三井金手套獎、各項成績獎、聯盟特別表彰與投票票數,全部改由
**scripts/fetch_award_pages.py 直接抓 npb.jp 的 /award/{年}/**,寫到
public/data/award_pages.json。

為什麼要搬:那邊的欄位多得多(本站原本只有三個獎,官方頁上有八十個),而且
得獎者帶著 npb.jp 的選手編號,對回 league.json 不必猜名字。**但同一份資料不能
留兩個來源** —— 兩套數字不一致的那一天不會有人發現。搬過去之前逐年比對過
2002–2026 的 125 組 MVP/新人王/沢村賞,兩邊完全一致。

日本一留在這裡,因為它的出處是日本大賽歷年結果頁,不是 /award/ 那一組。

**這支放在每日資料流程裡跑**(與 fetch_tw_players.py 同一班)。日本一一年只變一次,
但每天多一個請求比「記得在日本大賽結束後手動跑一次」可靠。抓不到就保留舊檔。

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
        js = y.get("js") or {}
        if not js.get("champ"):
            continue        # 沒有日本一就沒有要留的東西了(個人表彰見檔頭說明)
        out.append({
            "season": season,
            "js": {k: js.get(k) for k in ("champ", "runner", "result") if js.get(k)},
        })

    OUT.write_text(json.dumps({
        "fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": SRC,
        "_原始出處": "npb.jp 官方的日本大賽歷年結果頁,由姊妹站維護",
        "_說明": "**只有日本一**(1950 年起)。個人表彰 2026-12-29 起改由 "
                 "scripts/fetch_award_pages.py 直接抓 npb.jp 的 /award/{年}/,"
                 "寫到 public/data/award_pages.json —— 同一份資料不要留兩個來源。",
        "years": out,
    }, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    print(f"寫入 {OUT}:日本一 {len(out)} 年,最新 {out[0]['season']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
