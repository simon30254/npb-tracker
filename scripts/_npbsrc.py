"""npb.jp 的 HTML 解析器(原封不動取自 tw-baseball/scripts/fetch_npb.py)。
==========================================================================
這個檔案**只放從旅外站複製過來的解析程式碼**,不要在這裡加新功能 —— 兩邊各改一半
是這類「複製一份」最常見的爛法。npb.jp 改版時,先在旅外站那邊修好、驗過,再整段
覆蓋這個檔,diff 才看得出來誰動了什麼。

複製來源:tw-baseball/scripts/fetch_npb.py(2026-12-11 當時的版本)
 - get()/斷路器:整站連不上時不要空轉幾小時(那邊 2026-10-24 踩過)
 - parse_stats_table():球隊成績頁 → {登録名: {日文欄名: 值}};**它回傳那一頁的
   所有人**,旅外站只是在呼叫端挑台灣球員,這個站不挑,差別就只有這樣
 - season_hitting()/season_pitching():日文欄名 → 本站欄位
"""
import re
import time
import urllib.request
from datetime import datetime, timezone, timedelta
from html.parser import HTMLParser

UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
      "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36")
BASE = "https://npb.jp"
JST = timezone(timedelta(hours=9))



# 斷路器:npb.jp 整站連不上時,一個網址要耗掉 3 次重試 × 30 秒逾時 + 退避 ≈ 96 秒。
# 季賽成績頁有 48 個網址,2026-10-24 那班因此在逾時上空轉 3.5 小時,接著歷代那支
# 又 1.4 小時 —— 既拖垮整條流程,也延後部署。連續抓不到就認定整站不可用、直接跳過
# 後續請求;任何一次成功都會把計數歸零,所以單一網址壞掉或零星逾時不會誤觸。
HOST_DOWN_AFTER = 6
_down = {"streak": 0, "tripped": False}


def host_down():
    """整站是否已被判定不可用(給呼叫端決定要不要沿用既有資料)。"""
    return _down["tripped"]


def get(url):
    """帶重試的 GET,回傳 HTML 文字。斷路器跳開後直接回 None,不再重試。"""
    if _down["tripped"]:
        return None
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=30) as resp:
                body = resp.read().decode("utf-8", "replace")
            _down["streak"] = 0
            return body
        except Exception as e:
            if attempt == 2:
                _down["streak"] += 1
                print(f"  [WARN] 放棄 {url}: {e}")
                if _down["streak"] >= HOST_DOWN_AFTER:
                    _down["tripped"] = True
                    print(f"  [WARN] 連續 {HOST_DOWN_AFTER} 個網址抓不到 → 判定 npb.jp 整站不可用,"
                          f"後續請求一律跳過(既有資料沿用,不覆寫)")
                return None
            time.sleep(2 * (attempt + 1))


def strip_tags(s):
    s = re.sub(r"<[^>]+>", "", s)
    s = s.replace("&nbsp;", " ").replace("　", "").replace("&amp;", "&")
    return s.strip()


def norm_name(s):
    """正規化姓名:去標籤、去空白、去左右打標記(* ＊ ○ ◎ ◇ ＋ + # 等),便於比對。"""
    s = re.sub(r"\s+", "", strip_tags(s))
    return s.lstrip("*＊○◎◇＋+#△▲☆・")


def to_num(s, integer=True):
    s = (s or "").strip()
    if s in ("", "-", "----", ".---"):
        return 0 if integer else s
    try:
        return int(s) if integer else s
    except ValueError:
        return 0 if integer else s


# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------

class _TableExtractor(HTMLParser):
    """把 HTML 內所有(頂層)表格解析成 rows;正確處理巢狀表格(如投球回的巢狀 table):
    巢狀表格的文字會併入其所在儲存格,不會被誤當成外層的列/欄。"""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tables = []          # 完成的頂層表格:[ [ [cell,...], ... ], ... ]
        self._tbl = []            # 表格堆疊(每層 = rows list)
        self._row = []            # 每層目前的 row(list 或 None)
        self._cell = []           # 儲存格文字緩衝堆疊

    def handle_starttag(self, tag, attrs):
        if tag == "table":
            self._tbl.append([])
            self._row.append(None)
        elif tag == "tr" and self._row:
            self._row[-1] = []
        elif tag in ("td", "th"):
            self._cell.append([])

    def handle_data(self, data):
        if self._cell:
            self._cell[-1].append(data)

    def handle_endtag(self, tag):
        if tag in ("td", "th"):
            if self._cell:
                text = re.sub(r"\s+", " ", "".join(self._cell.pop())).strip()
                if self._row and self._row[-1] is not None:
                    self._row[-1].append(text)
                elif self._cell:
                    self._cell[-1].append(" " + text)
        elif tag == "tr":
            if self._row and self._row[-1] is not None and self._tbl:
                self._tbl[-1].append(self._row[-1])
                self._row[-1] = None
        elif tag == "table":
            if self._tbl:
                t = self._tbl.pop()
                if self._row:
                    self._row.pop()
                if self._tbl:  # 巢狀表格 → 文字併回外層儲存格
                    if self._cell:
                        self._cell[-1].append(" " + " ".join(c for r in t for c in r))
                else:
                    self.tables.append(t)


def _norm_header(h):
    # 舊版成績頁用全形直線代替長音:「セ｜ブ」「ボ｜ク」—— 不換掉的話 season_pitching
    # 找「セーブ」永遠對不上,舊球季救援數全被讀成 0
    return h.replace("　", "").replace(" ", "").replace("｜", "ー").strip()


def parse_stats_table(html, is_pitching):
    """把成績頁的表解析成 {全名正規化: {header: value}}。用 HTML parser 處理巢狀表格,
    對新版(thead)與舊球季(legacy 無 thead + 巢狀投球回)版面皆適用。"""
    out = {}
    p = _TableExtractor()
    try:
        p.feed(html)
    except Exception:
        return out
    for table in p.tables:
        # 找出表頭列(含已知欄位名)
        headers, hidx = None, -1
        for i, row in enumerate(table):
            joined = "".join(_norm_header(c) for c in row)
            if any(k in joined for k in ("登板", "試合", "防御率", "打率", "投球回")):
                headers = [_norm_header(c) for c in row]
                hidx = i
                break
        if not headers:
            continue
        # 名字欄:表頭為 選手/投手/打者 的那欄(legacy 版首欄是空的左右投記號欄)
        name_idx = 0
        for i, h in enumerate(headers):
            if h in ("選手", "投手", "打者"):
                name_idx = i
                break
        for row in table[hidx + 1:]:
            if len(row) <= name_idx or len(row) < len(headers):
                continue
            name = norm_name(row[name_idx])
            if not name or row[name_idx].replace("　", "").strip() in ("選手", "投手", "打者", "チーム計"):
                continue
            rec = dict(zip(headers, row[:len(headers)]))
            # 舊版(約 2005–2014)把投球回拆成兩格:「3」+「.1」,第二格表頭是空的。
            # 不接回去的話 3⅓ 局會變成 3 局(防禦率 2.70 卻只投 3 局,對不上)
            frac = rec.pop("", None)
            if frac and re.fullmatch(r"\.[12]", frac.strip()) and rec.get("投球回", "").strip().isdigit():
                rec["投球回"] = rec["投球回"].strip() + frac.strip()
            # 投球回:巢狀表格會被攤平成「39 2 3」(整局 分子 分母3)→ 39.2
            ip = rec.get("投球回")
            if ip:
                nums = re.findall(r"\d+", ip)
                if len(nums) >= 3 and nums[-1] == "3":
                    rec["投球回"] = f"{nums[0]}.{nums[1]}" if nums[1] != "0" else nums[0]
                elif nums:
                    rec["投球回"] = nums[0] if len(nums) == 1 else ".".join(nums[:2])
            out[name] = rec
    return out


def iso_birth(bd):
    """'2000.06.12' → '2000-06-12'。名冊本來就有生年月日,原本只用它算年齡就丟掉;
    年齡每年會漂、生日不會,結構化資料的實體辨識要用生日。"""
    m = re.match(r"(\d{4})\.(\d{1,2})\.(\d{1,2})$", (bd or "").strip())
    return f"{m.group(1)}-{int(m.group(2)):02d}-{int(m.group(3)):02d}" if m else None


def age_from(bd):
    """'2000.06.12' → 目前年齡。"""
    m = re.match(r"(\d{4})\.(\d{1,2})\.(\d{1,2})", bd or "")
    if not m:
        return None
    y, mo, d = map(int, m.groups())
    t = datetime.now(JST).date()
    return t.year - y - ((t.month, t.day) < (mo, d))


def season_hitting(rec):
    obp = to_num(rec.get("出塁率"), False)
    slg = to_num(rec.get("長打率"), False)
    try:
        ops = f"{float(obp) + float(slg):.3f}".lstrip("0")  # OPS = OBP + SLG(npb 無直接欄位)
    except (ValueError, TypeError):
        ops = ""
    return {
        "g": to_num(rec.get("試合")), "pa": to_num(rec.get("打席")),
        "ab": to_num(rec.get("打数")),
        "h": to_num(rec.get("安打")), "hr": to_num(rec.get("本塁打")),
        "rbi": to_num(rec.get("打点")), "r": to_num(rec.get("得点")),
        "sb": to_num(rec.get("盗塁")), "bb": to_num(rec.get("四球")),
        "so": to_num(rec.get("三振")),
        "avg": to_num(rec.get("打率"), False), "obp": obp, "slg": slg, "ops": ops,
    }


def season_pitching(rec):
    return {
        "g": to_num(rec.get("登板")), "gs": 0,
        "w": to_num(rec.get("勝利")), "l": to_num(rec.get("敗北")),
        "sv": to_num(rec.get("セーブ")),
        # 二軍成績頁沒有 ホールド 欄。缺欄就不要給 0 —— 那會變成「二軍零中繼」的
        # 斷言,而我們其實不知道;留 None 讓表格畫成「0/—」。
        "hld": to_num(rec["ホールド"]) if "ホールド" in rec else None,
        "ip": to_num(rec.get("投球回"), False),
        "h": to_num(rec.get("安打")), "hr": to_num(rec.get("本塁打")),
        "tbf": to_num(rec.get("打者")),
        "so": to_num(rec.get("三振")), "bb": to_num(rec.get("四球")),
        "era": to_num(rec.get("防御率"), False), "whip": "",
    }
