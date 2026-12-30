/* team.js — 「俺たちの買い目」＝チームで1つの買い目を①②に出す（2026-12-29 侑司の依頼・KEIRINグランプリ用）
   考え方は zatsudan.js と同じ＝通常の画面には手を入れず、予想の帯の上に1枚かぶせるだけ。はがせば元の画面がそのまま出る。
   データ＝state.team {date, key:"場|R", title, text, invest, cars, on}（コンソールの「俺たちの買い目」カードが保存）
   消えるとき＝コンソールで引っ込める／日付が変わる／発走から15分／途中で例外／URLに &team=0 */
(function () {
  "use strict";
  var K = window.Keirin, scene = "", last = null, tt = null, drawn = "", HIDE_SEC = 15 * 60;
  try { if (new URLSearchParams(location.search).get("team") === "0") return; } catch (e) { return; }
  function esc(x) { return String(x == null ? "" : x).replace(/[&<>"']/g, function (c) { return "&#" + c.charCodeAt(0) + ";"; }); }
  function band() {
    var b = document.body.classList;
    scene = b.contains("scene-talk") ? "talk" : b.contains("scene-race") ? "race" : "";
    return scene ? document.querySelector("." + scene + "-band") : null;
  }
  function mark(on) { // 出る・消えるの変わり目で、②の並びの窓を測り直す（幅が変わるため）
    var c = document.documentElement.classList; if (c.contains("team-on") === on) return;
    c.toggle("team-on", on);
    try { if (scene === "race" && window.fitRaceLineNow) window.fitRaceLineNow(); } catch (e) {}
  }
  function remove() {
    drawn = ""; mark(false);
    var el = document.getElementById("team-buy"); if (el) el.remove();
  }
  function startSec(key) {
    var p = key.split("|"), out = null;
    ((tt && tt.venues) || []).forEach(function (v) { if (v.name === p[0]) v.races.forEach(function (r) { if (r.no === +p[1]) { var m = r.start.split(":"); out = m[0] * 3600 + m[1] * 60; } }); });
    return out;
  }
  function visible(s) {
    var t = s && s.team;
    if (!t || t.on !== true || !t.key || !String(t.text || "").trim() || t.date !== s.date) return false;
    var d = new Date(), st = startSec(t.key);
    if (t.date !== "" + d.getFullYear() + ("0" + (d.getMonth() + 1)).slice(-2) + ("0" + d.getDate()).slice(-2)) return false;
    return st === null || d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() < st + HIDE_SEC;
  }
  function chips(raw, win) {
    return K.displayTokens(raw).map(function (t) {
      if (t.t === "car") return '<i class="car c' + t.v + (win && win.indexOf(t.v) >= 0 ? " hit-glow" : "") + '">' + t.v + "</i>";
      if (t.t === "sep") return '<span class="tb-sep">' + (t.v === "=" ? "＝" : "－") + "</span>";
      if (t.t === "all") return '<span class="tb-w">全</span>';
      if (t.t === "box") return '<span class="tb-w">BOX</span>';
      if (t.t === "gap") return '<span class="tb-gap"></span>';
      return '<span class="' + (t.t === "label" ? "tb-lab" : "tb-txt") + '">' + esc(t.v) + "</span>";
    }).join("");
  }
  /* みんなの買い目を1つにまとめる（12/30 Naoto）＝名前の行があるときだけ。名前を消し、重なった目を1回にして、短い形（BOX・流し）に組み直す。
     組み直した目が元と1つでも違えば null＝元の書き方のまま名前だけ消して出す */
  function merge(parsed, cars, abs) {
    var R = {}, all = [], out = [], n0, c, a, i;
    if (!parsed.lines.some(function (l) { return !l.ok; }) || !parsed.points) return "";
    var ok = parsed.lines.filter(function (l) { return l.ok && !l.cut && l.points; });
    if (ok.some(function (l) { return l.type !== "3連単"; })) return null;
    ok.forEach(function (l) { l.combos.forEach(function (x) { R[x.join("-")] = 1; }); });
    n0 = Object.keys(R).sort().join();
    for (c = 1; c <= cars; c++) all.push(c);
    function bits(m) { return all.filter(function (x) { return m >> (x - 1) & 1; }); }
    function perms(s) { var o = []; s.forEach(function (x) { s.forEach(function (y) { s.forEach(function (z) { if (x !== y && y !== z && x !== z) o.push(x + "-" + y + "-" + z); }); }); }); return o; }
    function take(ks) { ks.forEach(function (k) { delete R[k]; }); }
    for (;;) { // ①BOX（大きい順）
      var bx = null;
      for (i = 7; i < 1 << cars; i++) { var s = bits(i); if (s.length < 3 || (bx && s.length <= bx.length)) continue; if (perms(s).every(function (k) { return R[k]; })) bx = s; }
      if (!bx) break;
      out.push(bx.join("") + "BOX"); take(perms(bx));
    }
    for (a = 1; a <= cars; a++) for (;;) { // ②1着ごとの流し（いちばん多く入る形から）
      var best = null;
      for (i = 1; i < 1 << cars; i++) {
        var B = bits(i); if (B.indexOf(a) >= 0) continue;
        var C = all.filter(function (z) { return z !== a && (B.length > 1 || z !== B[0]) && B.every(function (b) { return b === z || R[a + "-" + b + "-" + z]; }); });
        var ks = []; B.forEach(function (b) { C.forEach(function (z) { if (b !== z) ks.push(a + "-" + b + "-" + z); }); });
        if (B.some(function (b) { return !C.some(function (z) { return z !== b; }); })) continue;
        if (ks.length && (!best || ks.length > best.ks.length || (ks.length === best.ks.length && B.length + C.length < best.w))) best = { ks: ks, w: B.length + C.length, B: B, C: C };
      }
      if (!best) break;
      out.push(a + "-" + (best.B.length === cars - 1 ? "全" : best.B.join("")) + "-" + (best.C.length === cars - (best.B.length > 1 ? 1 : 2) && best.C.length > 2 ? "全" : best.C.join(""))); take(best.ks);
    }
    var txt = out.join("\n"), chk = {}, pts = 0;
    K.parsePrediction(txt, "3連単", cars, abs).lines.forEach(function (l) { (l.combos || []).forEach(function (x) { chk[x.join("-")] = 1; pts++; }); });
    var keys = Object.keys(chk).sort();
    return keys.join() === n0 && pts === keys.length ? txt : null;
  }
  function html(s) {
    var t = s.team, p = t.key.split("|"), abs = window.Derive.absentOf ? window.Derive.absentOf(s, t.key) : [];
    var parsed = K.parsePrediction(t.text, "3連単", t.cars || 9, abs), r = (s.results || {})[t.key], hits = [], mg = merge(parsed, t.cars || 9, abs);
    if (mg === null) mg = parsed.lines.filter(function (l) { return l.ok; }).map(function (l) { return l.raw; }).join("\n");
    if (mg) parsed = K.parsePrediction(mg, "3連単", t.cars || 9, abs);
    if (r && !r.missAuto) hits = K.settle(parsed, 0, r.orders && r.orders.length ? r.orders : r.order, r.payouts || []).hits;
    var cells = parsed.lines.map(function (l) {
      if (!l.ok) return '<div class="tb-row tb-memo">' + esc(l.memo || l.raw) + "</div>";
      var h = l.cut ? null : hits.filter(function (x) { return x.type === l.type && l.combos.some(function (c) { return K.comboLabel(l.type, c) === x.comboLabel; }); })[0];
      return '<div class="tb-row' + (l.cut ? " tb-cut" : "") + (h ? " tb-hit" : "") + '">' + (l.cut ? '<span class="tb-lab">切</span>' : "") + chips(l.cut ? l.rawRest : String(l.raw).trim(), h && h.combo) + "</div>";
    });
    // 名前（買い目でない行）は、すぐ下の買い目とひとかたまりにする＝列の境目で名前と買い目が離れない（12/30）
    var rows = "", i = 0, k;
    while (i < cells.length) {
      k = 1;
      if (!parsed.lines[i].ok) while (k < 4 && i + k < cells.length && parsed.lines[i + k].ok) k++;
      rows += k > 1 ? '<div class="tb-grp" data-n="' + k + '" style="grid-row:span ' + k + '">' + cells.slice(i, i + k).join("") + "</div>" : cells[i];
      i += k;
    }
    var top = hits[0], meta = parsed.points ? "合計 " + parsed.points.toLocaleString("ja-JP") + "点" : "";
    if (+t.invest > 0) meta += (meta ? "　" : "") + "投資 ¥" + (+t.invest).toLocaleString("ja-JP");
    return '<div class="tb-head"><b>俺たちの買い目</b>' + (scene === "talk" ? '<span class="tb-race">' + esc(p[0] + " " + p[1] + "R") + (t.title ? "　" + esc(t.title) : "") + "</span>" : "") +
      '<span class="tb-meta">' + (top ? '<em>🎯 的中！' + (top.mult ? " " + top.mult.toLocaleString("ja-JP") + "倍" : "") + "</em>" : meta) + '</span></div><div class="tb-body"><div class="tb-list">' + rows + "</div></div>";
  }
  function fit(el) { // 入る中でいちばん大きい字にする（列は行数に合わせて1〜4）
    var body = el.querySelector(".tb-body"), list = el.querySelector(".tb-list"), n = list.querySelectorAll(".tb-row").length, min = 1, best = [0, n];
    list.querySelectorAll(".tb-grp").forEach(function (g) { min = Math.max(min, +g.getAttribute("data-n")); });
    for (var r = n; r >= Math.max(min, Math.ceil(n / 4)); r--) {
      list.style.gridTemplateRows = "repeat(" + r + ", auto)";
      var lo = 12, hi = scene === "talk" ? 84 : 60;
      while (lo < hi) { var m = Math.ceil((lo + hi) / 2); list.style.fontSize = m + "px"; if (list.scrollWidth <= body.clientWidth - 24 && list.scrollHeight <= body.clientHeight - 8) lo = m; else hi = m - 1; }
      if (lo > best[0]) best = [lo, r];
    }
    list.style.gridTemplateRows = "repeat(" + best[1] + ", auto)"; list.style.fontSize = best[0] + "px";
  }
  function draw() {
    try {
      var b = band();
      if (!b || !last || !visible(last)) { remove(); return; }
      var h = html(last), el = document.getElementById("team-buy");
      if (el && h === drawn) return;
      if (!el) { el = document.createElement("div"); el.id = "team-buy"; b.appendChild(el); }
      el.className = "tb-" + scene; el.innerHTML = h; drawn = h;
      mark(true); fit(el);
    } catch (e) { try { remove(); } catch (x) {} }
  }
  var css = document.createElement("style");
  css.textContent = '#team-buy{position:absolute;inset:0;z-index:2;display:flex;flex-direction:column;background:#fff;border:6px solid #c8102e;box-sizing:border-box;overflow:hidden}' +
    '#team-buy .tb-head{flex:none;display:flex;align-items:center;gap:22px;background:linear-gradient(90deg,#c8102e,#8f0b20);color:#fff;font-weight:900;font-size:42px;line-height:1;padding:9px 20px;white-space:nowrap}' +
    '#team-buy .tb-race{font-size:32px;color:#ffe08a}#team-buy .tb-meta{margin-left:auto;font-size:34px}#team-buy .tb-meta em{font-style:normal;color:#ffe45c}' +
    '#team-buy.tb-race .tb-head{height:46px;box-sizing:border-box;padding:0 14px;font-size:30px}#team-buy.tb-race .tb-meta{font-size:25px}' +
    '#team-buy .tb-body{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;overflow:hidden}' +
    '#team-buy .tb-list{display:grid;grid-auto-flow:column;gap:.28em 1.2em;width:max-content}' +
    '#team-buy .tb-row{display:flex;align-items:center;white-space:nowrap;font-weight:900;color:#14204a;padding:.04em .12em;border-radius:.15em}' +
    '#team-buy .tb-grp{display:flex;flex-direction:column;justify-content:center;gap:.12em}' +
    '#team-buy .car{width:.92em;height:1.12em;font-size:1em;border-radius:.13em;margin:0 .03em;flex:none}' +
    '#team-buy .tb-sep{font-size:.55em;color:#5b6785;padding:0 .1em}#team-buy .tb-gap{width:.35em}#team-buy .tb-lab{font-size:.5em;background:#14204a;color:#fff;border-radius:.2em;padding:.15em .35em;margin-right:.4em}' +
    '#team-buy .tb-w{font-size:.8em;line-height:1.3;border:.06em solid #8b93a7;background:#d5d9e2;border-radius:.16em;padding:0 .14em}#team-buy .tb-txt,#team-buy .tb-memo{font-size:.6em}' +
    '#team-buy .tb-cut{background:#d9dce3;opacity:.85}#team-buy .tb-hit{background:#ffe45c;box-shadow:0 0 .35em #ffb300}' +
    'html.team-on #scene-race .rb-line{left:226px!important;width:730px!important}';
  document.head.appendChild(css);
  window.TeamBuy = { merge: merge, state: function (s) { last = s; draw(); }, timetable: function (t) { tt = t; draw(); } };
  setInterval(draw, 5000);
})();
