#!/usr/bin/env python3
"""NPB 全聯盟名單與季賽成績 → public/data/league.json

資料來源:npb.jp 官方(無 API,解析 HTML)。這個站跟旅外站的差別只有一個:
**旅外站抓同樣的頁面、只挑 14 位台灣球員,其餘丟掉;這裡全部留下來。**
抓取量幾乎一樣 —— 12 隊名冊頁 12 個網址 + 季賽成績頁 48 個網址。

  名冊:/bis/teams/rst_{隊}.html       背號、登録名、生日、身高體重、投打、支配下/育成
  成績:/bis/{年}/stats/id{b,p}{1,2}_{隊}.html   一軍/二軍 × 打擊/投手

球員名一律照 npb.jp 原文(日文漢字或片假名),**不自行音譯**。漢字名在中文裡本來
就是同樣的字,不需要翻;片假名(外籍球員與少數日本選手)要有可查證的中文或英文
對照才會顯示譯名,對照表還沒建,所以現在一律原文 —— 這條規矩跟旅外站 team_zh.json
的「查不到就別加,留原文反而顯眼好補」是同一條。

用法:python3 scripts/fetch_league.py [--season 2026] [--teams t,g]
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
import _npbsrc as N  # noqa: E402  (npb.jp 的解析器,從旅外站複製,見該檔檔頭)

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "data" / "league.json"
TEAMS_PATH = Path(__file__).resolve().parent / "teams.json"
ALIAS_PATH = Path(__file__).resolve().parent / "name_aliases.json"
ALIAS = {k: v["to"] for k, v in json.loads(ALIAS_PATH.read_text(encoding="utf-8"))["aliases"].items()}


def key(name):
    """名冊頁與成績頁對人用的鍵。

    **一定要 NFKC**:npb.jp 兩頁會混用 Unicode 相容漢字 —— 伊藤大海 的「海」在成績頁
    是 U+FA45、名冊頁是 U+6D77,印出來一模一樣,直接比字串會漏掉一整個人,而且漏得
    無聲無息(他只是沒有成績而已,頁面照常長出來)。NFKC 之後才查 name_aliases.json,
    那份只收異體字與登録名不同的個案。"""
    n = unicodedata.normalize("NFKC", name)
    return ALIAS.get(n, n)


def roster(code, season):
    """一隊的名單。回傳 list[dict];抓不到回空 list(呼叫端自己決定要不要沿用舊檔)。"""
    html = N.get(f"{N.BASE}/bis/teams/rst_{code}.html")
    time.sleep(0.4)
    if not html:
        return []
    # 支配下/育成的分界:頁面用 ■ 支配下選手 / ■ 育成選手 兩個小標,按出現位置切
    dev_at = html.find("■ 育成選手")
    dev_at = dev_at if dev_at >= 0 else len(html) + 1
    out, pos = [], ""
    # 守備位置寫在每個區塊的表頭列裡(<th class="rosterPos">投手</th>),不是獨立標題,
    # 所以要逐列掃:碰到表頭列就換 pos,碰到球員列就套用目前的 pos。
    for m in re.finditer(r'<tr[^>]*>(.*?)</tr>', html, re.S):
        row = m.group(1)
        ph = re.search(r'<th class="rosterPos"[^>]*>(.*?)</th>', row, re.S)
        if ph:
            pos = N.strip_tags(ph.group(1))
            continue
        link = re.search(r'players/(\d+)\.html">([^<]+)</a>', row)
        if not link:
            continue
        cells = [N.strip_tags(c) for c in re.findall(r"<t[dh][^>]*>(.*?)</t[dh]>", row, re.S)]
        if len(cells) < 7:
            continue
        note = re.search(r'<td class="rosterdetail">(.*?)</td>', row, re.S)
        out.append({
            "id": link.group(1),
            "no": cells[0],
            "name_ja": N.norm_name(link.group(2)),
            "pos": pos,
            "reg": "育成" if m.start() > dev_at else "支配下",
            "birth": N.iso_birth(cells[2]),
            "age": N.age_from(cells[2]),
            "ht": N.to_num(cells[3]) or None,
            "wt": N.to_num(cells[4]) or None,
            "throws": cells[5],
            "bats": cells[6],
            "note": N.strip_tags(note.group(1)) if note else "",
        })
    return out


def team_stats(code, season, missing=None, zh=""):
    """一隊的季賽累積。回傳 {(level, grp): {登録名: rec}};抓不到的頁記進 missing。"""
    cache = {}
    for level, suffix in (("一軍", "1"), ("二軍", "2")):
        for grp, letter in (("hitting", "idb"), ("pitching", "idp")):
            html = N.get(f"{N.BASE}/bis/{season}/stats/{letter}{suffix}_{code}.html")
            time.sleep(0.3)
            if html:
                cache[(level, grp)] = N.parse_stats_table(html, grp == "pitching")
            elif missing is not None:
                missing.append({"year": str(season), "team": zh, "level": level,
                                "group": "投手" if grp == "pitching" else "打擊"})
    return cache


def default_season():
    """當季年度。三月之前算前一年(見 --season 的說明)。"""
    now = datetime.now(N.JST)
    return now.year - 1 if now.month < 3 else now.year


def main():
    ap = argparse.ArgumentParser()
    # **一月二月的「當季」是去年,不是日曆年。** 日職球季三月開打、十一月結束,
    # 而 npb.jp 的 /bis/{年}/stats/ 在一月一日就換成新的一年 —— 那時候新球季
    # 一場都還沒打,成績頁是空的。2027-01-01 這支照日曆年抓 2027,拿回 0 筆成績,
    # 然後把 2026 年 1023 人的成績整個覆寫掉,站上 848 個球員頁瞬間沒有數字。
    ap.add_argument("--season", type=int, default=default_season())
    ap.add_argument("--teams", default="", help="只抓這幾隊(逗號分隔的 npb.jp 隊代碼),預設全部")
    ap.add_argument("--force", action="store_true", help="成績整批消失時照樣覆寫(見下方護欄)")
    args = ap.parse_args()

    defs = json.loads(TEAMS_PATH.read_text(encoding="utf-8"))["teams"]
    if args.teams:
        want = set(args.teams.split(","))
        defs = [t for t in defs if t["code"] in want]

    teams, miss_total, stat_total = [], 0, 0
    missing = []
    for t in defs:
        ros = roster(t["code"], args.season)
        st = team_stats(t["code"], args.season, missing, t["zh"])
        # 成績頁的登録名 → 名冊的人。對不上的另外列出來,不要默默吞掉:
        # 季中離隊、登録名與名冊不同(片假名登録)都會落在這裡,是要人看的訊號。
        by_name = {key(p["name_ja"]): p for p in ros}
        unmatched = {}
        for (level, grp), table in st.items():
            for name, rec in table.items():
                p = by_name.get(key(name))
                if not p:
                    unmatched.setdefault(name, []).append(f"{level}{grp}")
                    continue
                s = N.season_pitching(rec) if grp == "pitching" else N.season_hitting(rec)
                if grp == "pitching":
                    # 自責分。season_pitching() 沒有收(旅外站不需要),但生涯通算
                    # 防禦率要用它重算 —— 把各年的防禦率平均起來是錯的。
                    s["er"] = N.to_num(rec.get("自責点"))
                p.setdefault("stats", {}).setdefault(level, {})[grp] = s
        with_stats = sum(1 for p in ros if p.get("stats"))
        stat_total += with_stats
        miss_total += len(unmatched)
        teams.append({**t, "players": ros, "unmatched": sorted(unmatched)})
        print(f"{t['zh']}({t['code']}):名單 {len(ros)} 人(育成 "
              f"{sum(1 for p in ros if p['reg'] == '育成')})、有成績 {with_stats} 人"
              f"、成績頁對不上名冊 {len(unmatched)} 人")

    if N.host_down():
        print("::warning::npb.jp 判定不可用,這次不覆寫 league.json")
        return 1

    # **成績整批消失就不要覆寫。** 上面那個 host_down 只擋得住「整站連不上」;
    # 2027-01-01 踩到的是另一種:名冊抓得到(npb.jp 跨年不會清名冊)、成績頁是空的,
    # 每一個請求都成功,斷路器不會跳,於是 1023 人的成績被 0 筆蓋掉。
    # 判準用「有成績的人數」跟既有檔案比,掉到一半以下就保留舊檔 ——
    # 季中正常的波動不會有這種幅度,會有的只有抓錯年份或來源改版。
    if OUT.exists():
        try:
            old = json.loads(OUT.read_text(encoding="utf-8"))
            old_n = sum(1 for t in old.get("teams", []) for p in t.get("players", []) if p.get("stats"))
        except Exception:
            old_n = 0
        if old_n and stat_total < old_n * 0.5:
            print(f"::warning::有成績的選手從 {old_n} 人掉到 {stat_total} 人"
                  f"(抓的是 {args.season} 年),這不像正常波動,保留舊檔不覆寫。"
                  f"確定要覆寫就加 --force")
            if not args.force:
                return 1

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({
        "season": args.season,
        "fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": "npb.jp",
        "_missing 說明": "這次抓不到的球團成績頁(npb.jp 上不存在,或當下連不上)。"
                         "站上那幾格會是空的,不是球員沒出賽。",
        "missing": missing,
        "teams": teams,
    }, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    tot = sum(len(t["players"]) for t in teams)
    print(f"\n寫入 {OUT}:{len(teams)} 隊、{tot} 人、其中 {stat_total} 人有季賽成績"
          f"、成績頁對不上名冊共 {miss_total} 筆")
    return 0


if __name__ == "__main__":
    sys.exit(main())
