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
  站標        favicon.ico、icon-192.png、icon-512.png、apple-touch-icon.png(根目錄)
  其餘頁面    og/leaders.png、champions.png、players.png、about.png、y-{年}.png
             (規格由 build.mjs 寫在 dist/og-pages.json —— 排行與戰績的資料在那邊,
              在這裡重新解析一次 standings.json 等於養第二份會走鐘的邏輯)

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
    img.paste(mark(56), (54, 40), mark(56))
    d.text((122, 46), "日本職棒情報站", font=f_cjk(28), fill=INK2)
    d.text((122, 80), "npb.clutchgtime.com", font=f_num(22), fill=(90, 100, 112))
    return img, d


def stat_row(d, y, items):
    """一排「數字 + 標籤」。數字用拉丁窄體重字 —— 中文字型的數字放大後是軟的。"""
    x = 54
    for value, label in items:
        d.text((x, y), str(value), font=f_num(72), fill=INK)
        w = d.textlength(str(value), font=f_num(72))
        d.text((x, y + 86), label, font=f_cjk(24), fill=INK2)
        x += max(w, d.textlength(label, font=f_cjk(24))) + 56


def _bezier(p0, p1, p2, p3, n=40):
    """三次貝茲取樣。縫線要跟 static/logo.svg 的 path 長得一樣,
    所以直接用同一組控制點算點,不另外手調一條像的曲線出來。"""
    pts = []
    for i in range(n + 1):
        t = i / n
        u = 1 - t
        pts.append((u**3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t**3 * p3[0],
                    u**3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t**3 * p3[1]))
    return pts


def mark(size):
    """站標的點陣版(static/logo.svg 的同一個圖形)。給 apple-touch-icon 與圖卡用 ——
    Pillow 畫不了 SVG,所以這裡照同樣的座標重畫一次;改標誌時兩邊要一起改。"""
    k = size / 64
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=14 * k, fill=(15, 22, 32))
    d.ellipse([(32 - 25) * k, (32 - 25) * k, (32 + 25) * k, (32 + 25) * k], fill=(244, 246, 248))
    red = (200, 16, 46)
    for sx in (1, -1):
        ox = 32 + sx * -17.5          # 14.5 與 49.5
        pts = _bezier((ox, 15.5), (ox + sx * 6.5, 23), (ox + sx * 6.5, 41), (ox, 48.5))
        d.line([(x * k, y * k) for x, y in pts], fill=red, width=max(2, round(4 * k)), joint="curve")
        for (x1, y1), (x2, y2) in (((19.5, 22), (24.5, 20)), ((20.8, 32), (26.2, 32)), ((19.5, 42), (24.5, 44))):
            if sx < 0:
                x1, x2 = 64 - x1, 64 - x2
            d.line([(x1 * k, y1 * k), (x2 * k, y2 * k)], fill=red, width=max(2, round(3.4 * k)))
    return img


def icons():
    """站標的各種尺寸。**不需要中文字型**,所以在字型檢查之前就要寫出來 ——
    這些檔案是 <link rel="icon"> 指過去的,少一個就是死連結。

      favicon.ico        16/32/48/96/128 五個尺寸包在一個檔裡。Google 的
                         favicon 爬蟲在搜尋結果旁邊顯示的就是它,而且它會先要
                         根目錄的 /favicon.ico —— 只掛一個 SVG 的話,那一格是空的。
                         Google 要求是正方形、邊長 48 的倍數,所以 48/96 一定要在。
      icon-192/512.png   Android 加到主畫面、以及 Organization.logo 用的點陣圖
      apple-touch-icon   iOS 不吃 SVG,一定要 PNG
    """
    d = ROOT / "dist"
    d.mkdir(parents=True, exist_ok=True)
    mark(180).convert("RGB").save(d / "apple-touch-icon.png", "PNG", optimize=True)
    for n in (192, 512):
        mark(n).save(d / f"icon-{n}.png", "PNG", optimize=True)
    # 每個尺寸各畫一次再包進 ICO,不是從大圖縮 —— 16px 的縫線靠 mark() 裡的
    # max(2, …) 保住最小線寬,用縮圖會糊成一團灰。
    sizes = [16, 32, 48, 96, 128]
    frames = [mark(n) for n in sizes]
    frames[-1].save(d / "favicon.ico", format="ICO",
                    sizes=[(n, n) for n in sizes], append_images=frames[:-1])
    print(f"站標:favicon.ico({'/'.join(map(str, sizes))})、icon-192、icon-512、apple-touch-icon")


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


def fit(d, text, sizes, maxw=W - 108, weight=2):
    """標題字級由長度決定。固定字級的卡片遲早會有一張爆框,而爆的那張
    通常是分享最多的那一張 —— 寧可小一號,不要切一半。"""
    for sz in sizes:
        f = f_cjk(sz, weight)
        if d.textlength(text, font=f) <= maxw:
            return f
    return f_cjk(sizes[-1], weight)


def spec_card(spec):
    """build.mjs 指定的那幾張(排行、歷年王者、選手一覽、關於、各年度戰績)。
    版面跟球員卡同一組座標,看起來才像同一個站的東西。"""
    img, d = canvas()
    title = spec["title"]
    f = fit(d, title, (96, 84, 72, 60))
    d.text((54, 170), title, font=f, fill=INK)
    if spec.get("sub"):
        d.text((54, 292), spec["sub"], font=fit(d, spec["sub"], (32, 28, 24), weight=0), fill=ACCENT)
    y = 384
    for line in spec.get("lines") or []:
        d.text((54, y), line, font=fit(d, line, (34, 30, 26), weight=0), fill=INK2)
        y += 52
    stats = [(v, l) for v, l in (spec.get("stats") or [])]
    if stats:
        stat_row(d, y=max(y, 400), items=stats)
    save(img, spec["file"])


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

    icons()
    if not CJK_PATH:
        print("找不到中文字型,跳過分享圖卡(CI 要裝 fonts-noto-cjk);站標已經寫出來了")
        return
    OUT.mkdir(parents=True, exist_ok=True)
    home_card(league, season)
    specs = json.loads((ROOT / "dist/og-pages.json").read_text(encoding="utf-8"))
    for spec in specs:
        spec_card(spec)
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
    print(f"分享圖卡:首頁 1、其他頁面 {len(specs)}、球隊 {len(league['teams'])}、"
          f"選手 {made},寫到 {OUT}")


if __name__ == "__main__":
    main()
