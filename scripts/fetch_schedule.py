#!/usr/bin/env python3
"""公式戦賽程 → public/data/schedule.json

來源:npb.jp 的月份賽程頁(沒有官方 API,所以照慣例爬 HTML)
  https://npb.jp/games/{年}/schedule_{MM}_detail.html

**不是照抄官方表。** 照抄等於做一個比 npb.jp 更差的 npb.jp,排名也贏不了它。
這一份對台灣讀者多三件官方沒有的東西:
  ① 繁體中文隊名與球場名
  ② 台灣時間(日本 UTC+9、台灣 UTC+8,台灣時間永遠早一小時)
  ③ 每一場連得到本站的球團頁,看得到那一隊現在的成績與選手

解析方式沿用姊妹站 players.clutchgtime.com 的 fetch_npb_schedule.py —— 同一個
HTML、同一組 class 名,兩邊各寫一套解析只會各壞各的。要修先修那邊再同步過來。

球季結束後 npb.jp 就會放出下一年的賽程(本站 2026-12-24 查到 2027 年 3 月起
都已經上線),所以這支可以在季外先跑,把下一季的賽程先建起來。

  python3 scripts/fetch_schedule.py              # 預設抓下一個球季
  python3 scripts/fetch_schedule.py --year 2026  # 指定年份(已結束的球季會帶比分)
"""
import argparse
import json
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "data" / "schedule.json"
BASE = "https://npb.jp"
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
      "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36")

# 隊名對照用本站 teams.json 的 short,兩邊不該各寫各的
TEAMS = json.loads((Path(__file__).resolve().parent / "teams.json").read_text(encoding="utf-8"))["teams"]
SHORT = {t["short"]: t["code"] for t in TEAMS}
# 短名 → 主場。npb.jp 的賽程頁只有在「不是主隊常用球場」時才印球場名,
# 其餘空白的意思是「在主隊主場」—— 空白不是缺資料,但顯示成空白會讓人以為缺了。
HOME_PARK = {t["short"]: t.get("home_park", "") for t in TEAMS}
# npb.jp 賽程頁上的簡稱 → 本站短名。跟成績頁的寫法不完全一樣(那邊是「読売」)。
TEAM_ZH = {
    "巨人": "巨人", "阪神": "阪神", "広島": "廣島", "ヤクルト": "養樂多",
    "中日": "中日", "DeNA": "DeNA", "ロッテ": "羅德", "楽天": "樂天",
    "ソフトバンク": "軟銀", "オリックス": "歐力士", "西武": "西武",
    "日本ハム": "日本火腿",
}
# 球場 → 繁中名。**查不到就留原文**,不要自己音譯 —— 留日文原名反而顯眼好補。
STADIUM = {
    "横浜": "橫濱球場", "京セラD大阪": "京瓷巨蛋大阪", "マツダスタジアム": "MAZDA 廣島球場",
    "ZOZOマリン": "ZOZO 海洋球場", "神宮": "明治神宮球場", "エスコンＦ": "ES CON FIELD 北海道",
    "甲子園": "阪神甲子園球場", "東京ドーム": "東京巨蛋", "バンテリンドーム": "Vantelin 巨蛋名古屋",
    "みずほPayPay": "福岡 PayPay 巨蛋", "楽天モバイル": "樂天 Mobile 宮城",
    "ベルーナドーム": "Belluna 巨蛋", "ほっと神戸": "Hotto Motto 神戶",
}
ROW = re.compile(r'<tr id="date(\d{4})"[^>]*>(.*?)</tr>', re.S)


def get(url, tries=3):
    for _ in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            return urllib.request.urlopen(req, timeout=30).read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return ""          # 該月沒有賽程(季外),不是錯誤
            time.sleep(3)
        except Exception:
            time.sleep(3)
    return ""


def cell(body, cls):
    m = re.search(r'<div class="%s">(.*?)</div>' % cls, body, re.S)
    return re.sub(r"\s+", "", re.sub(r"<[^>]+>", "", m.group(1))).strip() if m else ""


def tw_time(jst):
    """日本 UTC+9、台灣 UTC+8 —— 台灣時間永遠早一小時。官方表沒有這一欄。"""
    m = re.match(r"^(\d{1,2}):(\d{2})$", jst or "")
    if not m:
        return ""
    return f"{(int(m.group(1)) - 1) % 24:02d}:{m.group(2)}"


def fetch_month(year, month):
    html = get(f"{BASE}/games/{year}/schedule_{month:02d}_detail.html")
    out, unknown = [], set()
    for mmdd, body in ROW.findall(html):
        home, away = cell(body, "team1"), cell(body, "team2")
        if not (home and away):
            continue
        place = cell(body, "place")
        if place and place not in STADIUM:
            unknown.add(place)
        jst = cell(body, "time")
        # 比分只在已結束的場次出現,用它判斷狀態
        s1, s2 = cell(body, "score1"), cell(body, "score2")
        home_zh = TEAM_ZH.get(home, home)
        g = {
            "date": f"{year}-{mmdd[:2]}-{mmdd[2:]}",
            "home": home_zh, "away": TEAM_ZH.get(away, away),
            "place": STADIUM.get(place, place) or HOME_PARK.get(home_zh, ""),
            # 球場是從主隊推出來的(官方表那一格是空的)就記下來,
            # 頁面上要說得出哪一種是推的 —— 不說的話,推出來的跟抓到的長得一樣。
            "place_from": "page" if place else "home",
            "jst": jst, "tw": tw_time(jst),
            "note": cell(body, "comment"),
        }
        if s1.isdigit() and s2.isdigit():
            g["score"] = f"{s1}-{s2}"
        out.append(g)
    return out, unknown


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--year", type=int, default=0)
    args = ap.parse_args()
    # 預設抓「下一個球季」:季外(11 月之後)看的人想知道的是明年幾號開打
    today = date.today()
    year = args.year or (today.year + 1 if today.month >= 11 else today.year)

    games, unknown = [], set()
    for m in range(3, 11):
        g, u = fetch_month(year, m)
        games += g
        unknown |= u
        print(f"  {year}-{m:02d}:{len(g)} 場")
        time.sleep(0.4)

    if not games:
        print(f"::warning::{year} 年沒有抓到任何賽程,保留舊檔")
        return 0
    games.sort(key=lambda g: (g["date"], g["jst"], g["home"]))
    if unknown:
        # 沒有中文名的球場留日文原名。印出來是為了讓人決定要不要補,
        # 不是錯誤 —— 地方球場每年都會換幾個。
        print(f"  沒有中文名的球場({len(unknown)}):{'、'.join(sorted(unknown))}")

    OUT.write_text(json.dumps({
        "season": year,
        "fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": f"npb.jp /games/{year}/schedule_MM_detail.html",
        "_說明": "公式戦(例行賽)賽程。tw 是台灣時間(比日本早一小時),官方表沒有這一欄。"
                 "score 只有已結束的場次才有。球場沒有通用中文名的留日文原名,不自行音譯。"
                 "交流戰與主場輪替照官方表,本站不另外標記。",
        "unknown_places": sorted(unknown),
        "games": games,
    }, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    days = sorted({g["date"] for g in games})
    print(f"\n寫入 {OUT}:{year} 年 {len(games)} 場、{len(days)} 個比賽日"
          f"({days[0]} – {days[-1]})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
