#!/usr/bin/env python3
"""姊妹站的旅日台灣球員名單 → scripts/tw_players.json

為什麼要抓而不是手寫一份:球員會換隊、會被下放、會回中職。手寫的名單在三個月後
一定是錯的,而錯的名單比沒有名單糟 —— 球隊頁上寫著「這一隊的台灣球員:某某」
而他早就不在那一隊了,是那種沒有人會發現的錯。

來源是姊妹站自己發佈的公開資料檔(同一個維護者的站,不是別人的資料):
  https://players.clutchgtime.com/data/players.json

只取 league == "npb" 的人,而且只留顯示需要的四個欄位。對應球隊靠 org 欄 ——
它的值跟本站 scripts/teams.json 的 short 是同一套寫法(樂天、日本火腿、歐力士⋯),
所以不需要比對人名,也就沒有片假名登録名那一類的麻煩。

**這支放在每日資料流程裡跑**(與 fetch_league.py 同一班),抓不到就保留舊檔。
用法:python3 scripts/fetch_tw_players.py
"""
import json
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

SRC = "https://players.clutchgtime.com/data/players.json"
OUT = Path(__file__).resolve().parent / "tw_players.json"


def main():
    try:
        req = urllib.request.Request(SRC, headers={"User-Agent": "npb-tracker (same owner as players.clutchgtime.com)"})
        with urllib.request.urlopen(req, timeout=30) as r:
            data = json.loads(r.read().decode("utf-8"))
    except Exception as e:  # noqa: BLE001
        print(f"::warning::抓不到 {SRC}({e}),保留現有的 {OUT.name}")
        return 0

    players = data.get("players", data if isinstance(data, list) else [])
    rows = [{"name": p["name"], "slug": p["slug"], "org": p.get("org", ""), "level": p.get("level", "")}
            for p in players if p.get("league") == "npb" and p.get("slug")]
    rows.sort(key=lambda r: (r["org"], r["name"]))
    if not rows:
        print("::warning::來源裡沒有任何旅日球員,保留現有檔案(多半是對方改了格式)")
        return 0

    OUT.write_text(json.dumps({
        "_說明": "姊妹站 players.clutchgtime.com 的旅日台灣球員,由 fetch_tw_players.py 每天更新。"
                 "球隊頁的「這一隊的台灣球員」用它;org 對應 teams.json 的 short。手動編輯沒有意義,下次跑就被覆蓋。",
        "fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": SRC,
        "players": rows,
    }, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    teams = {}
    for r in rows:
        teams[r["org"]] = teams.get(r["org"], 0) + 1
    print(f"旅日台灣球員 {len(rows)} 人,分布:" + "、".join(f"{k} {v}" for k, v in sorted(teams.items())))
    return 0


if __name__ == "__main__":
    sys.exit(main())
