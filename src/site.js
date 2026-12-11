/* 成績表排序。整個站只有這一支前端程式 —— 頁面本身是靜態 HTML,沒有這支也完全能讀,
   所以不用管載入順序,也不會有「JS 壞掉就空白」的問題。 */
(function () {
  const num = (s) => {
    s = (s || "").trim();
    if (s === "" || s === "—") return null;          // 沒有這個欄位 ≠ 0,排序時一律沉到最後
    if (/^\.\d+$/.test(s)) return parseFloat("0" + s); // .306 這種率值
    const n = parseFloat(s.replace(/[^\d.\-]/g, ""));
    return Number.isNaN(n) ? null : n;
  };

  document.querySelectorAll("table[data-sortable]").forEach((tbl) => {
    const tb = tbl.tBodies[0];
    if (!tb) return;
    const orig = [...tb.rows];
    tbl.querySelectorAll("thead th[data-k]").forEach((th, i) => {
      const col = [...th.parentNode.children].indexOf(th);
      // 鍵盤也要能排序:表頭是 <th> 不是 <button>,不自己接 Enter/Space 的話,
      // 只有滑鼠使用者排得了序
      const sort = () => {
        const first = th.dataset.asc ? "ascending" : "descending";   // 越小越好的欄位先升冪
        const second = first === "descending" ? "ascending" : "descending";
        const cur = th.getAttribute("aria-sort");
        const dir = cur === first ? second : cur === second ? null : first;
        tbl.querySelectorAll("thead th").forEach((x) => x.removeAttribute("aria-sort"));
        if (!dir) { orig.forEach((r) => tb.appendChild(r)); return; }  // 第三次點回到原順序
        th.setAttribute("aria-sort", dir);
        const sign = dir === "descending" ? -1 : 1;
        [...tb.rows]
          .map((r) => [num(r.cells[col]?.textContent), r])
          .sort((a, b) => {
            if (a[0] === null && b[0] === null) return 0;
            if (a[0] === null) return 1;                 // 空值永遠在最後,不隨升降反轉
            if (b[0] === null) return -1;
            return (a[0] - b[0]) * sign;
          })
          .forEach(([, r]) => tb.appendChild(r));
      };
      th.addEventListener("click", sort);
      th.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); sort(); }
      });
    });
  });
})();
