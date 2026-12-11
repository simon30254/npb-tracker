#!/usr/bin/env python3
"""分享圖卡 → dist/og/*.png(1200×630)

為什麼要有:這個站被分享到 FB / Threads / LINE 的時候,沒有圖就只有一行藍字。
卡上放的東西跟頁面標題同一組 —— 名字 + 這一季最有資訊量的那幾個數字,
讓人不點進來也知道在講誰。

**要在 build.mjs 之後跑**(圖片寫進 dist/),而且產物不進 git:
一百多張 PNG 的二進位差異會把 repo 撐爆,每次部署重產就好。
runner 沒有中文字型,CI 要先裝 fonts-noto-cjk,否則整張圖是一排豆腐。

檔名用 id 不用名字:球員名有中文與片假名,走網址會被編碼,出事的時候很難查。
  首頁        og/home.png
  球隊        og/t-{code}.png
  選手        og/p-{npb.jp 的球員 id}.png

用法:python3 scripts/make_og.py(沒有 Pillow 或沒有中文字型就印訊息跳過,不擋部署)
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "dist" / "og"
sys.path.insert(0, str(Path(__file__).resolve().parent))

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError:
    print("沒有 Pillow,跳過分享圖卡(不影響網站)")
    sys.exit(0)

import og_fonts  # noqa: E402  (從旅外站複製,見該檔檔頭)

W, H = 1200, 630
BG = (17, 21, 26)          # 與 site.css 的深色底同一個值
PANEL = (23, 28, 35)
INK = (232, 236, 241)
INK2 = (154, 165, 177)
ACCENT = (107, 168, 255)
ACCENT2 = (255, 122, 138)

CJK_PATH, CJK_IDX = og_fonts.cjk()
LAT = og_fonts.latin()
if not CJK_PATH:
    print("找不到中文字型,跳過分享圖卡(CI 要裝 fonts-noto-cjk)")
    sys.exit(0)


def f_cjk(size, weight=0):
    return ImageFont.truetype(CJK_PATH, size, index=CJK_IDX[weight])


def f_num(size):
    if LAT and LAT[0]:
        return ImageFont.truetype(LAT[0], size, index=LAT[1])
    return f_cjk(size, 2)


def canvas():
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, 14, H], fill=ACCENT)                      # 左側色條
    d.text((54, 46), "日本職棒情報站", font=f_cjk(28), fill=INK2)
    d.text((54, 86), "npb.clutchgtime.com", font=f_num(22), fill=(90, 100, 112))
    return img, d


def stat_row(d, y, items):
    """一排「數字 + 標籤」。數字用拉丁窄體重字 —— 中文字型的數字放大後是軟的。"""
    x = 54
    for value, label in items:
        d.text((x, y), str(value), font=f_num(72), fill=INK)
        w = d.textlength(str(value), font=f_num(72))
        d.text((x, y + 86), label, font=f_cjk(24), fill=INK2)
        x += max(w, d.textlength(label, font=f_cjk(24))) + 56


def save(img, name):
    OUT.mkdir(parents=True, exist_ok=True)
    img.save(OUT / name, "PNG", optimize=True)


def player_card(p, team, season):
    img, d = canvas()
    zh = p["name_zh"]
    d.text((54, 170), zh, font=f_cjk(96, 2), fill=INK)
    sub = f"{team}・{p['pos']}・背號 {p['no']}"
    if p["name_zh"] != p["name_ja"]:
        sub += f"・{p['name_ja']}"
    d.text((54, 292), sub, font=f_cjk(30), fill=ACCENT)

    st = (p.get("stats") or {}).get("一軍") or {}
    pit, bat = st.get("pitching"), st.get("hitting")
    if p["pos"] in ("投手", "投手") and pit:
        items = [(pit["g"], "登板"), (f"{pit['w']}勝{pit['l']}敗", "勝敗"),
                 (pit.get("era") or "—", "防禦率"), (pit["so"], "三振")]
    elif bat and (bat.get("pa") or 0) > 0:
        items = [(bat["g"], "出賽"), (bat.get("avg") or "—", "打擊率"),
                 (bat["hr"], "全壘打"), (bat["rbi"], "打點")]
    else:
        items = []
        d.text((54, 400), f"{season} 年一軍無出賽紀錄", font=f_cjk(34), fill=INK2)
    if items:
        d.text((54, 388), f"{season} 年一軍", font=f_cjk(26), fill=INK2)
        stat_row(d, y=424, items=items)
    save(img, f"p-{p['id']}.png")


def team_card(t, st, season):
    img, d = canvas()
    d.text((54, 170), t["zh"], font=f_cjk(96, 2), fill=INK)
    d.text((54, 292), t["ja"], font=f_cjk(30), fill=ACCENT)
    if st:
        stat_row(d, y=400, items=[(st["w"], "勝"), (st["l"], "敗"), (st["t"], "和"),
                                  (st["pct"], "勝率")])
    d.text((54, 556), f"{season} 年・{len(t['players'])} 位選手的一軍與二軍成績",
           font=f_cjk(28), fill=INK2)
    save(img, f"t-{t['code']}.png")


def home_card(league, season):
    img, d = canvas()
    d.text((54, 180), f"日本職棒 {season} 年", font=f_cjk(88, 2), fill=INK)
    d.text((54, 300), "12 球團・兩聯盟戰績・個人排行・逐人成績", font=f_cjk(34), fill=ACCENT)
    n = sum(len(t["players"]) for t in league["teams"])
    stat_row(d, y=400, items=[(12, "球團"), (n, "位選手"), (2, "聯盟")])
    save(img, "home.png")


def main():
    league = json.loads((ROOT / "public/data/league.json").read_text(encoding="utf-8"))
    standings = json.loads((ROOT / "public/data/standings.json").read_text(encoding="utf-8"))
    index = json.loads((ROOT / "dist/og-index.json").read_text(encoding="utf-8"))
    season = league["season"]
    st_of = {t["team"]: t for lg in standings["leagues"] for t in lg["teams"]}

    home_card(league, season)
    for t in league["teams"]:
        team_card(t, st_of.get(t["zh"]), season)
    made = 0
    by_id = {p["id"]: (p, t) for t in league["teams"] for p in t["players"]}
    for item in index:          # build.mjs 寫的「哪些人有個人頁」,含台灣字形的名字
        hit = by_id.get(item["id"])
        if not hit:
            continue
        p, t = hit
        player_card({**p, "name_zh": item["zh"], "pos": item.get("pos") or p["pos"]}, t["zh"], season)
        made += 1
    print(f"分享圖卡:首頁 1、球隊 {len(league['teams'])}、選手 {made},寫到 {OUT}")


if __name__ == "__main__":
    main()
