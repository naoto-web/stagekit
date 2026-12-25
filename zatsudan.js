/* zatsudan.js — 雑談配信用の重ね表示（①トーク・②レース観戦だけ）

   考え方＝通常の画面には一切手を入れず、上に1枚かぶせるだけ。はがせば通常の画面がそのまま出る。
   通常の画面は、雑談版を出している間も下で普段どおり動き続けている。

   出る条件（全部そろったときだけ。1つでも欠けたら通常の画面）
     1. zatsudan.json が読めて on が true
     2. 今の時刻が from〜until の間
     3. from〜until が24時間以内（期限の書き間違いで出っぱなしになるのを防ぐ）
   戻る道
     ・on を false にする ／ zatsudan.json を消す ／ 期限が来る（この画面の時計で判定＝通信が切れていても戻る）
     ・URLに &zatsu=0 を付ける（OBS側だけで外せる保険）
     ・途中で例外が出たら自分ではがれる */
(function () {
  "use strict";
  var LAYER = "zatsu-layer", STYLE = "zatsu-style", CLS = "zatsu-on";
  var POLL_MS = 30000, CHECK_MS = 5000, MAX_SPAN = 24 * 3600 * 1000;
  var conf = null, drawn = "";

  function remove() {
    drawn = "";
    document.documentElement.classList.remove(CLS);
    [LAYER, STYLE].forEach(function (id) {
      var el = document.getElementById(id);
      if (el && el.parentNode) el.parentNode.removeChild(el);
    });
  }

  var params, scene;
  try {
    params = new URLSearchParams(location.search);
    if (params.get("zatsu") === "0") return;
    scene = document.body.classList.contains("scene-talk") ? "talk"
      : document.body.classList.contains("scene-race") ? "race" : "";
    if (!scene) return;
  } catch (e) { return; }

  function valid(c, now) {
    if (!c || c.on !== true) return false;
    var f = Date.parse(c.from), u = Date.parse(c.until);
    if (!(f > 0) || !(u > f) || u - f > MAX_SPAN) return false;
    return now >= f && now < u;
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  /* ---- コメント欄（中継GASが出してよいと判断した本文だけが届く） ----
     読めない・止められている・期限外 → コメントと数字が消えて、番組ロゴだけになる */
  var CM_URL = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/;
  var CM_POLL = 10000, CM_SPREAD = 14000, CM_MIN = 700, CM_FAIL_MAX = 6;
  var cmSeen = {}, cmQueue = [], cmBusyAt = 0, cmFail = 0;

  var cmNext = 0, cmGap = 0;
  function cmBoxes() { return [].slice.call(document.querySelectorAll("#" + LAYER + " .z-cmlist")); }
  function cmHide() {
    var root = document.getElementById(LAYER);
    if (root) root.classList.remove("z-cm");
    cmBoxes().forEach(function (b) { b.textContent = ""; });
    cmSeen = {}; cmQueue = [];
  }
  /* 数字（登録者・高評価・視聴中）。届いた項目だけ出す */
  var ST = [["subs", "チャンネル登録", "人"], ["likes", "高評価", ""], ["views", "同時接続", "人"]];
  /* 登録者は上から3桁までしか届かない＝1万人以上はYouTubeと同じ「1.01万」の形（細かい数に見せない） */
  function numText(k, n) {
    if (k !== "subs" || n < 10000) return n.toLocaleString("ja-JP");
    var d = n < 100000 ? 100 : n < 1000000 ? 10 : 1;
    return Math.floor(n * d / 10000) / d + "万";
  }
  function stTake(s) {
    var root = document.getElementById(LAYER), box = root && root.querySelector(".z-nums");
    if (!box) return;
    var list = ST.filter(function (d) { return s && typeof s[d[0]] === "number" && s[d[0]] >= 0; });
    root.classList.toggle("z-st", list.length > 0);
    var keys = list.map(function (d) { return d[0]; }).join();
    if (box.getAttribute("data-keys") !== keys) {             // 出す項目が変わったときだけ作り直す（最初の表示は動かさない）
      box.setAttribute("data-keys", keys);
      box.textContent = "";
      list.forEach(function (d) {
        var c = el("div", "z-num"), v = el("div", "z-val"), n = s[d[0]];
        v.appendChild(el("span", "", numText(d[0], n)));
        if (d[2]) v.appendChild(el("small", "", d[2]));
        c.appendChild(el("div", "z-lab", d[1]));
        c.appendChild(v);
        c.zNow = c.zGoal = n;
        box.appendChild(c);
      });
      return;
    }
    list.forEach(function (d, i) { stMove(box.children[i], d[0], s[d[0]]); });
  }
  /* 数字を前の値から新しい値まで数えながら動かす。増えたときだけ色を変えて弾ませ、高評価は「+3」も出す。減ったときは静かに動かすだけ */
  function stMove(c, k, goal) {
    if (c.zGoal === goal) return;
    var from = c.zNow, up = goal - c.zGoal, t0 = Date.now(), span = c.querySelector(".z-val span");
    c.zGoal = goal;
    var step = function () {
      if (c.zGoal !== goal) return;                           // もっと新しい値が来た＝そちらに任せる
      var p = Math.min(1, (Date.now() - t0) / 1200);
      c.zNow = Math.round(from + (goal - from) * (1 - Math.pow(1 - p, 3)));
      span.textContent = numText(k, c.zNow);
      if (p < 1) requestAnimationFrame(step);
    };
    step();
    if (up <= 0 || k === "subs" || !c.animate) return;
    var x = conf && conf.xmas === true, c0 = x ? "#ffffff" : "#16202e", c1 = x ? "#ffd84d" : "#d9480f";
    c.querySelector(".z-val").animate([{ transform: "none", color: c0 }, { transform: "scale(1.12)", color: c1, offset: .15 },
      { transform: "none", color: c1, offset: .6 }, { transform: "none", color: c0 }], { duration: 2000, easing: "ease-out" });
    if (k !== "likes") return;
    var a = el("i", "z-plus", "+" + up.toLocaleString("ja-JP"));
    c.querySelector(".z-lab").appendChild(a);
    a.animate([{ transform: "translateY(60%)", opacity: 0 }, { transform: "none", opacity: 1, offset: .15 },
      { transform: "none", opacity: 1, offset: .8 }, { transform: "translateY(-40%)", opacity: 0 }], { duration: 2500, easing: "ease-out" });
    setTimeout(function () { if (a.parentNode) a.parentNode.removeChild(a); }, 2450);
  }
  function cmTake(j) {
    var root = document.getElementById(LAYER), boxes = cmBoxes();
    if (!root || boxes.length !== 2) return;
    stTake(j && j.ok === true ? j.stats : null);
    if (!j || j.ok !== true || j.show !== true || !Array.isArray(j.items)) { cmHide(); return; }
    var first = !root.classList.contains("z-cm"), live = {};
    root.classList.add("z-cm");
    j.items.forEach(function (i) { live[i.id] = 1; });
    // 一覧から無くなったもの（YouTubeで消された等）は画面からも消す
    boxes.forEach(function (b) {
      [].slice.call(b.children).forEach(function (e) { if (!live[e.getAttribute("data-id")]) b.removeChild(e); });
    });
    cmQueue = cmQueue.filter(function (i) { return live[i.id]; });
    (first ? j.items.slice(-8) : j.items).forEach(function (i) {
      if (!cmSeen[i.id]) cmQueue.push(i);
    });
    j.items.forEach(function (i) { cmSeen[i.id] = 1; });
    if (cmQueue.length > 15) cmQueue = cmQueue.slice(-15);   // 流れが速いときは新しいものを優先
    // 届いた分を次に届くころまで均等に散らす（一気に出て止まる、にしない）。少ないときも3秒以上は待たせない
    if (cmQueue.length) cmGap = Math.max(CM_MIN, Math.min(3000, CM_SPREAD / cmQueue.length));
  }
  function cmLoad() {
    try {
      if (!drawn || !conf || !conf.comments || !CM_URL.test(conf.comments)) return;
      if (document.visibilityState !== "visible") return;    // 映っていない画面では読まない
      if (cmBusyAt && Date.now() - cmBusyAt < 25000) return;
      var mine = cmBusyAt = Date.now(), x = new XMLHttpRequest();
      var bad = function () { cmBusyAt = 0; if (++cmFail >= CM_FAIL_MAX) { cmHide(); stTake(null); } };
      x.open("GET", conf.comments, true);
      x.timeout = 20000;
      x.onload = function () {
        if (cmBusyAt !== mine) return;
        var j = null;
        try { j = JSON.parse(x.responseText); } catch (e) {}
        if (!j) { bad(); return; }
        cmBusyAt = 0; cmFail = 0;
        try { cmTake(j); } catch (e) { cmHide(); }
      };
      x.onerror = x.ontimeout = bad;
      x.send();
    } catch (e) {}
  }
  /* 左上→左下→右上→右下の順に並べる。あふれたら一番古い1件を消し、残りを1つずつ前へ詰める */
  function cmPlace(boxes, list) {
    boxes.forEach(function (b) { b.textContent = ""; });
    var k = 0;
    for (var n = 0; n < list.length; n++) {
      var b = boxes[k];
      b.appendChild(list[n]);
      if (b.children.length > 1 && b.scrollHeight > b.clientHeight) {
        if (k === 1) return false;
        k = 1; n--;                       // 左に入りきらない＝同じものを右の先頭へ
      }
    }
    return true;
  }
  function cmDrip() {
    try {
      var boxes = cmBoxes();
      if (boxes.length !== 2 || !cmQueue.length || Date.now() < cmNext) return;
      cmNext = Date.now() + cmGap;
      var i = cmQueue.shift(), e = el("div", "z-c", String(i.t));
      e.setAttribute("data-id", i.id);
      if (Array.from(String(i.t)).length > 60) e.className += " z-long";   // ②は枠が低いので、長いものだけ字を小さくする
      if (conf && conf.flash === true) {                      // 出た瞬間だけ黄色
        e.className += " z-new";
        setTimeout(function () { e.classList.remove("z-new"); }, 3000);
      }
      var list = [].slice.call(boxes[0].children).concat([].slice.call(boxes[1].children));
      var old = list.map(function (x) { return { e: x, b: x.parentNode, y: x.offsetTop }; });
      list.push(e);
      while (!cmPlace(boxes, list) && list.length > 1) list.shift();
      // 同じ列の中で上がった分だけ、すっと動かす（列をまたぐものは動かさず切り替える）
      old.forEach(function (o) {
        var dy = o.y - o.e.offsetTop;
        if (o.e.parentNode === o.b && dy > 0 && o.e.animate)
          o.e.animate([{ transform: "translateY(" + dy + "px)" }, { transform: "none" }], { duration: 350, easing: "ease-out" });
      });
    } catch (e2) { cmHide(); }
  }
  /* クリスマス仕様（zatsudan.json の xmas）＝枠の背景に雪を降らせる。枠の中だけ＝カメラとPCの画面にはかからない */
  function snow(panel, n) {
    var s = el("div", "z-snow");
    for (var i = 0; i < n; i++) {
      var f = el("i"), size = 4 + Math.random() * 8, sec = 9 + Math.random() * 10;
      f.style.cssText = "left:" + (Math.random() * 100).toFixed(1) + "%;width:" + size.toFixed(1) + "px;opacity:" + (.35 + Math.random() * .5).toFixed(2) +
        ";animation-duration:" + sec.toFixed(1) + "s;animation-delay:-" + (Math.random() * sec).toFixed(1) + "s";
      s.appendChild(f);
    }
    panel.insertBefore(s, panel.firstChild);
  }
  function draw(c) {
    remove();
    cmSeen = {}; cmQueue = [];
    var css = el("style");
    css.id = STYLE;
    css.textContent = c.xmas === true ? CSS + "\n" + XMAS : CSS;
    var root = el("div", "z-" + scene);
    root.id = LAYER;
   // 右の枠＝YouTubeの数字、下の枠＝コメント。届いていない間は番組ロゴだけを出す
    var st = el("div", "z-panel z-stats"), cm = el("div", "z-panel z-comments");
    st.appendChild(el("div", "z-logo"));
    st.appendChild(el("div", "z-nums"));
    cm.appendChild(el("div", "z-logo"));
    cm.appendChild(el("div", "z-head", "みんなのコメント"));
    var cols = el("div", "z-cols");
    cols.appendChild(el("div", "z-cmlist"));
    cols.appendChild(el("div", "z-cmlist"));
    cm.appendChild(cols);
    if (c.xmas === true) { snow(st, 14); snow(cm, 34); }
    root.appendChild(st);
    root.appendChild(cm);
    document.head.appendChild(css);
    document.getElementById("stage").appendChild(root);
    document.documentElement.classList.add(CLS);
  }

  function apply() {
    try {
      if (!valid(conf, Date.now())) { if (drawn) remove(); return; }
      var sig = JSON.stringify(conf);
      if (sig === drawn) return;
      draw(conf);
      drawn = sig;
    } catch (e) { conf = null; try { remove(); } catch (e2) {} }
  }

  function load() {
    try {
      var x = new XMLHttpRequest();
      x.open("GET", "zatsudan.json?_=" + Date.now(), true);
      x.timeout = 10000;
      x.onload = function () {
        // 届いた中身が正。読めない・消えている＝通常の画面へ
        var c = null;
        if (x.status === 200) { try { c = JSON.parse(x.responseText); } catch (e) {} }
        else if (x.status >= 500) return;   // 配信元の一時的な不調＝今の表示のまま（期限は効く）
        conf = c;
        apply();
      };
      x.send();                             // 通信断は何もしない＝今の表示のまま（期限は効く）
    } catch (e) {}
  }

  var CSS = [
    /* 下の通常画面のうち、カメラ枠に重なる物だけ隠す（クラスを外せば元に戻る） */
    "html.zatsu-on .cam{background:transparent!important;border-color:#8a939f!important}",
    "html.zatsu-on .cam>*{visibility:hidden!important}",
    "html.zatsu-on #vtabs,html.zatsu-on #camp-box,html.zatsu-on .winv,html.zatsu-on .ticker{visibility:hidden!important}",
    "#zatsu-layer{position:absolute;inset:0;pointer-events:none;color:#16202e;z-index:20}",
    "#zatsu-layer>*{position:absolute}",
    ".z-panel{background:#fbfcfe;border:3px solid #8a939f;display:flex;flex-direction:column;overflow:hidden}",
    ".z-head{flex:0 0 auto;background:#1f3274;color:#fff;font-weight:900;font-size:28px;line-height:1;padding:12px 20px}",
    ".z-logo{flex:1 1 0;min-height:0;margin:20px;background:url(brand_logo.png) center/contain no-repeat}",
    ".z-cm .z-comments .z-logo,.z-st .z-stats .z-logo{display:none}",
    ".z-comments .z-head,.z-cols,.z-nums{display:none}",
    ".z-cm .z-comments .z-head{display:block}",
    ".z-cm .z-cols{display:flex;flex:1 1 0;min-height:0;gap:12px;padding:12px}",
    ".z-cmlist{flex:1 1 0;min-width:0;min-height:0;overflow:hidden;display:flex;flex-direction:column;gap:8px}",
    ".z-c{flex:0 0 auto;background:#e3eaf4;border-radius:10px;padding:8px 16px;font-weight:800;line-height:1.25;overflow-wrap:anywhere}",
    ".z-c.z-new{background:#ffe066}",
    ".z-st .z-nums{display:flex;flex:1 1 0;min-height:0}",
    ".z-num{flex:1 1 0;min-width:0;display:flex;flex-direction:column;align-items:center;justify-content:center}",
    ".z-lab{position:relative;font-weight:900;color:#1f3274;white-space:nowrap}",
    ".z-plus{position:absolute;left:100%;top:0;margin-left:.4em;font-style:normal;color:#d9480f}",
    ".z-val{font-weight:900;line-height:1.15;font-variant-numeric:tabular-nums;white-space:nowrap}.z-val small{font-size:.45em;margin-left:.15em}",
    /* ①トーク：カメラ＝(8,96)-(1512,519) は空けておく */
    ".z-talk .z-comments{left:8px;top:519px;width:1504px;height:553px}.z-talk .z-c{font-size:38px}",
    ".z-talk .z-stats{left:1512px;top:96px;width:400px;height:976px}.z-talk .z-nums{flex-direction:column}",
    ".z-talk .z-num+.z-num{border-top:3px solid #8a939f}.z-talk .z-lab{font-size:32px}.z-talk .z-val{font-size:92px}",
    /* ②レース観戦：PCの画面＝(8,96)-(1368,864) とカメラ＝(1368,264)-(1912,1072) は空けておく */
    ".z-race .z-comments{left:8px;top:864px;width:1360px;height:208px}.z-race .z-c{font-size:32px;padding:5px 14px}.z-race .z-c.z-long{font-size:24px}",
    ".z-race.z-cm .z-comments .z-head{font-size:22px;padding:7px 16px}.z-race.z-cm .z-cols{padding:8px}",
    ".z-race .z-stats{left:1368px;top:96px;width:544px;height:168px}.z-race .z-logo{margin:8px}",
    ".z-race .z-num+.z-num{border-left:3px solid #8a939f}.z-race .z-lab{font-size:20px}.z-race .z-val{font-size:46px}"
  ].join("\n");

  /* 下に並ぶ木と雪の地面（絵は自前のSVG） */
  var TREES = "url(\"data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="120" viewBox="0 0 400 120">' +
    '<g fill="#1f6a4b"><path d="M60 14l26 38h-14l24 34H24l24-34H34z"/><path d="M212 34l20 28h-11l19 26h-56l19-26h-11z"/><path d="M330 6l30 42h-16l27 40h-82l27-40h-16z"/></g>' +
    '<g fill="#ffd84d"><circle cx="60" cy="13" r="5"/><circle cx="212" cy="33" r="4"/><circle cx="330" cy="6" r="5"/></g>' +
    '<path d="M0 92q50-16 100 0t100 0t100 0t100 0v26H0z" fill="#eef5f6"/></svg>') + "\")";
  var XMAS = [
    "html.zatsu-on .cam{border-color:#d4af4e!important}",
    ".z-panel{background:" + TREES + " 0 calc(100% + 2px)/auto 120px repeat-x,linear-gradient(#0b3527,#16543d);border-color:#d4af4e}",
    ".z-panel>*{position:relative;z-index:1}",
    ".z-panel>.z-snow{position:absolute;inset:0;z-index:0;overflow:hidden}",
    ".z-snow i{will-change:transform;position:absolute;top:0;height:100%;animation:z-fall linear infinite}",
    ".z-snow i::before{content:'';display:block;aspect-ratio:1;border-radius:50%;background:#fff}",
    "@keyframes z-fall{from{transform:translate(0,-5%)}50%{transform:translate(18px,50%)}to{transform:translate(0,102%)}}",
    ".z-head{background:#b3202c}",
    ".z-head::after{content:'';position:absolute;left:330px;right:12px;top:50%;height:16px;margin-top:-8px;animation:z-lamp 2.4s ease-in-out infinite;" +
      "background:radial-gradient(circle,#ffd84d 0 6px,transparent 7px) -60px 0/160px 16px round,radial-gradient(circle,#7fe0a2 0 6px,transparent 7px) -20px 0/160px 16px round," +
      "radial-gradient(circle,#fff 0 6px,transparent 7px) 20px 0/160px 16px round,radial-gradient(circle,#8fd0ff 0 6px,transparent 7px) 60px 0/160px 16px round}",
    "@keyframes z-lamp{50%{opacity:.45}}",
    ".z-c{background:#fffaf0}",
    ".z-lab{color:#ffe9b0}.z-val{color:#fff}.z-plus{color:#ffd84d}",
    ".z-talk .z-num+.z-num,.z-race .z-num+.z-num{border-color:#d4af4e}",
    ".z-race .z-panel{background-size:auto 56px,auto}"
  ].join("\n");

  load();
  setInterval(load, POLL_MS);
  setInterval(apply, CHECK_MS);
  setInterval(cmLoad, CM_POLL);
  setInterval(cmDrip, 100);
})();
