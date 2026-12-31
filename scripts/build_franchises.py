#!/usr/bin/env python3
"""球團沿革 → public/data/franchises.json

為什麼要有這支:站上有 79 個歷史隊名散在歷年成績、歷年表彰、球團合計三個地方,
其中 60 幾個是已經解散或改名的球團,一律留著日文原名。那是待辦清單上的一筆債 ——
**但這筆債做成沿革頁就變成 60 幾個有搜尋需求的入口**:「南海鷹是現在的哪一隊」
「近鐵猛牛為什麼不見了」在中文圈沒有一頁好好回答。

### 年份是算出來的,承接關係是寫下來的

這份檔案**只記錄「哪些隊名屬於同一個球團」**,年份一律從 public/data/yearly.json
(npb.jp 官方年度別成績)現算。這樣做的理由:年份是官方資料,不該有第二份;
而且每次重算都會對一次帳,寫錯了跑不過檢查。

承接關係本身沒有辦法從資料推出來 —— 改名、合併、解散在勝敗表上長得一樣。
所以它是寫在下面 LINEAGE 裡的史實。**但它不是隨便寫的**:這支腳本會檢查

  ① 79 個隊名每一個都要被指派到恰好一個球團,不能漏也不能重複
  ② 同一個球團內各隊名的年份不可以重疊
  ③ 各球團的年份併起來要連續(1945 年戰時停賽除外),中間不能有洞

承接關係接錯幾乎一定會製造出重疊或破洞,所以這三個檢查是有力的。頁面上也要
照實寫:年份取自官方,承接關係是公開史實並以「年份必須無縫銜接」驗證過。

### 中文怎麼寫
**只換漢字,不翻片假名。** 阪急ブレーブス → 阪急、西鉄ライオンズ → 西鐵、
近鉄バファローズ → 近鐵 —— 這跟本站對現役球團的做法是同一套(読売 → 巨人、
広島 → 廣島),是同一個字的不同寫法,不是翻譯。整串都是片假名、沒有漢字可換的
(イーグルス、パシフィック、クラウンライター),一律留日文原名,不自行音譯
(team_zh.json 的規矩)。短名由 scripts/team_ja_zh.json 負責,這裡不重複一份。

### 這支不進每日流程
沿革不會變。隊名有異動(改名、新球團)時手動跑一次:
  python3 scripts/build_franchises.py
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
YEARLY = ROOT / "public" / "data" / "yearly.json"
OUT = ROOT / "public" / "data" / "franchises.json"

NO_SEASON = {1945}          # 戰時停賽,官方也沒有這一年

# code 用本站 teams.json 的球團代碼;已經不存在的球團用 x- 開頭,不會跟現役撞。
# names 的順序不重要(顯示順序由首次登場年決定),但**寫成按時間排有助於校對**。
LINEAGE = [
    # ---- 現役 12 球團 ----
    {"code": "g", "zh": "巨人", "names": ["東京巨人", "読売ジャイアンツ"]},
    {"code": "t", "zh": "阪神", "names": ["大阪タイガース", "阪神", "阪神タイガース"],
     "note": "1940–1946 年隊名是「阪神」,1947 年又改回「大阪タイガース」,1961 年才定為現在的阪神タイガース。"},
    {"code": "d", "zh": "中日", "names": ["名古屋", "産業", "中部日本", "中日ドラゴンズ", "名古屋ドラゴンズ"],
     "note": "1951–1953 年叫名古屋ドラゴンズ,之後改回中日ドラゴンズ。"},
    {"code": "s", "zh": "養樂多", "names": ["国鉄スワローズ", "サンケイスワローズ", "サンケイアトムズ",
                                          "アトムズ", "ヤクルトアトムズ", "ヤクルトスワローズ", "東京ヤクルトスワローズ"],
     "note": "母企業從國鐵到產經再到養樂多,隊名在燕子(スワローズ)與原子小金剛(アトムズ)之間來回過。"},
    {"code": "db", "zh": "DeNA", "names": ["大洋ホエールズ", "大洋松竹ロビンス", "横浜大洋ホエールズ",
                                          "横浜ベイスターズ", "横浜DeNAベイスターズ"],
     "note": "1953–1954 年與松竹合併為大洋松竹ロビンス,1955 年起恢復大洋ホエールズ。"},
    {"code": "c", "zh": "廣島", "names": ["広島カープ", "広島東洋カープ"]},
    {"code": "h", "zh": "軟銀", "names": ["南海", "近畿日本", "近畿グレートリング",
                                         "南海ホークス", "福岡ダイエーホークス", "福岡ソフトバンクホークス"],
     "note": "1988 年球季結束後南海把球團賣給大榮,主場從大阪搬到福岡。"},
    {"code": "b", "zh": "歐力士", "names": ["阪急", "阪急ブレーブス", "オリックス・ブレーブス",
                                           "オリックス・ブルーウェーブ", "オリックス・バファローズ"],
     "note": "1988 年球季結束後阪急把球團賣給歐力士。2005 年與大阪近鐵合併,隊名取了近鐵的バファローズ。"},
    {"code": "l", "zh": "西武", "names": ["西鉄クリッパース", "西鉄ライオンズ", "太平洋クラブ・ライオンズ",
                                         "クラウンライター・ライオンズ", "西武ライオンズ", "埼玉西武ライオンズ"],
     "note": "1973–1978 年兩度換冠名贊助(太平洋俱樂部、クラウンライター),1979 年西武買下後搬到埼玉所澤。"},
    {"code": "m", "zh": "羅德", "names": ["毎日オリオンズ", "毎日大映オリオンズ", "東京オリオンズ",
                                         "ロッテ・オリオンズ", "千葉ロッテマリーンズ"],
     "note": "1992 年搬到千葉之前,主場換過好幾次(東京、仙台、川崎)。"},
    {"code": "f", "zh": "日本火腿", "names": ["セネタース", "東急フライヤーズ", "急映フライヤーズ", "東映フライヤーズ",
                                            "日拓ホーム・フライヤーズ", "日本ハム・ファイターズ", "北海道日本ハムファイターズ"],
     "note": "1973 年日拓那一年只打了一季就把球團賣給日本火腿。2004 年從東京搬到北海道。"},
    {"code": "e", "zh": "樂天", "names": ["東北楽天ゴールデンイーグルス"],
     "note": "2005 年新設。前一年近鐵與歐力士合併,洋聯少了一隊,樂天是補上來的新球團。"},

    # ---- 併入現役球團的 ----
    {"code": "x-kintetsu", "zh": "近鐵", "merged_into": "b", "merged_year": 2005,
     "names": ["近鉄パールス", "近鉄バファロー", "近鉄バファローズ", "大阪近鉄バファローズ"],
     "note": "2004 年球季後與歐力士合併。合併案引發日本職棒史上第一次球員罷工,也直接促成樂天創立。"},
    {"code": "x-shochiku", "zh": "松竹", "merged_into": "db", "merged_year": 1953,
     "names": ["ライオン", "朝日", "パシフィック", "太陽ロビンス", "大陽ロビンス", "松竹ロビンス"],
     "note": "1950 年央聯創始球團之一。1953 年與大洋合併成大洋松竹ロビンス,兩年後松竹的名字就從隊名裡消失了。"},
    {"code": "x-daiei", "zh": "大映", "merged_into": "m", "merged_year": 1958,
     "names": ["ゴールドスター", "金星スターズ", "大映スターズ", "大映ユニオンズ"],
     "note": "1957 年先吸收高橋ユニオンズ,隔年自己併進毎日,成為毎日大映オリオンズ。"},
    {"code": "x-unions", "zh": "高橋", "merged_into": "x-daiei", "merged_year": 1957,
     "names": ["高橋ユニオンズ", "トンボユニオンズ"],
     "note": "洋聯為了湊成八隊而成立,只存在三年。1955 年冠名蜻蜓鉛筆,是日本職棒最早的冠名球團之一。"},
    {"code": "x-nishinippon", "zh": "西日本", "merged_into": "l", "merged_year": 1951,
     "names": ["西日本パイレーツ"],
     "note": "只打過 1950 年一季,隔年就併進西鐵。"},

    # ---- 已經解散的 ----
    {"code": "x-senators", "zh": "東京參議員", "dissolved": 1943,
     "names": ["東京セネタース", "翼", "大洋", "西鉄"],
     "note": "戰前球團。1941 年與名古屋金鯱合併成大洋軍,1943 年以西鉄軍之名解散。"
             "**這個「大洋」「西鉄」跟戰後的大洋ホエールズ、西鉄ライオンズ沒有關係**,只是名字相同。"},
    {"code": "x-kinshachi", "zh": "名古屋金鯱", "merged_into": "x-senators", "merged_year": 1941,
     "names": ["名古屋金鯱"],
     "note": "1941 年與翼軍合併成大洋軍。"},
    {"code": "x-eagles", "zh": "鷲軍", "dissolved": 1943,
     "names": ["イーグルス", "黒鷲", "大和"],
     "note": "戰前球團,1943 年解散。隊名從老鷹換成黑鷲再換成大和。"},
]


def main():
    seasons = json.loads(YEARLY.read_text(encoding="utf-8"))["seasons"]

    # 每個隊名實際出現過的年份(與聯盟),全部來自官方年度別成績
    years_of = {}
    league_of = {}
    for ys, rec in seasons.items():
        y = int(ys)
        for lg in rec["leagues"]:
            for row in lg["standings"]["rows"]:
                n = row[0]
                years_of.setdefault(n, set()).add(y)
                league_of.setdefault(n, set()).add(lg["id"])

    problems = []

    # ① 每個隊名恰好被指派一次
    assigned = {}
    for fr in LINEAGE:
        for n in fr["names"]:
            if n in assigned:
                problems.append(f"隊名「{n}」被指派給 {assigned[n]} 和 {fr['code']} 兩個球團")
            assigned[n] = fr["code"]
            if n not in years_of:
                problems.append(f"隊名「{n}」({fr['code']})在年度別成績裡找不到")
    for n in years_of:
        if n not in assigned:
            problems.append(f"隊名「{n}」沒有被指派給任何球團")

    out = []
    for fr in LINEAGE:
        # ② 同一球團內年份不可重疊
        spans, seen = [], set()
        for n in fr["names"]:
            ys = years_of.get(n, set())
            dup = ys & seen
            if dup:
                problems.append(f"{fr['code']} 的「{n}」與同球團其他隊名在 {sorted(dup)} 重疊")
            seen |= ys
            # 把年份壓成連續區間(中日ドラゴンズ 有兩段:1947–1950 與 1954–)
            runs, cur = [], None
            for y in sorted(ys):
                if cur and y == cur[1] + 1:
                    cur[1] = y
                else:
                    cur = [y, y]
                    runs.append(cur)
            spans.append({"name": n, "runs": [list(r) for r in runs],
                          "leagues": sorted(league_of.get(n, []))})
        # ③ 整個球團的年份要連續(1945 除外)
        allyrs = sorted(seen)
        if allyrs:
            gaps = [y for y in range(allyrs[0], allyrs[-1] + 1)
                    if y not in seen and y not in NO_SEASON]
            if gaps:
                problems.append(f"{fr['code']} 的年份有洞:{gaps}")
        spans.sort(key=lambda s: s["runs"][0][0])
        out.append({**{k: v for k, v in fr.items() if k != "names"},
                    "first": allyrs[0] if allyrs else None,
                    "last": allyrs[-1] if allyrs else None,
                    "seasons": len(allyrs),
                    "spans": spans})

    if problems:
        print("::error::沿革對不上年度別成績:")
        for p in problems:
            print(f"  - {p}")
        return 1

    out.sort(key=lambda f: (f["code"].startswith("x-"), -(f["last"] or 0), f["first"]))
    OUT.write_text(json.dumps({
        "_說明": "球團沿革。**年份全部由 public/data/yearly.json(npb.jp 官方年度別成績)現算**,"
                 "這個檔只記錄哪些隊名屬於同一個球團。承接關係是公開史實,"
                 "由 scripts/build_franchises.py 以三個檢查驗證:隊名不漏不重、同球團年份不重疊、"
                 "整個球團的年份連續(1945 年戰時停賽除外)。",
        "_怎麼改": "改 scripts/build_franchises.py 裡的 LINEAGE,再跑一次。檢查不過不會寫檔。",
        "_代碼": "現役球團用 teams.json 的代碼;已經不存在的用 x- 開頭。"
                 "merged_into 指併進哪個球團,dissolved 指解散年份。",
        "franchises": out,
    }, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    live = sum(1 for f in out if not f["code"].startswith("x-"))
    names = sum(len(f["spans"]) for f in out)
    print(f"寫入 {OUT}:{len(out)} 個球團({live} 現役、{len(out) - live} 已不存在)、"
          f"{names} 個隊名、{min(f['first'] for f in out)}–{max(f['last'] for f in out)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
