/* console.js — 配信コンソール（OBSカスタムドック）
   操作は3つだけ：①予想を打つ ②投資額を打つ ③結果を入れる（§8）
   画面上の数字（点数・投資・回収・的中速報・結果パネル）はすべて自動計算。
   書込にはURLの ?key= が必要（初回入力後はlocalStorageに保持）。 */

(function () {
  var params = new URLSearchParams(location.search);
  var KEY = params.get("key") || localStorage.getItem("console_key") || "";
  if (params.get("key")) localStorage.setItem("console_key", params.get("key"));

  /* 保守用の項目を表示する（8/12 Naoto要望）。
     名簿・締切オフセットは配信者が触る場面が無く、画面を圧迫するだけなので既定で隠す。
     ⚠️隠すのはCSSだけで、入力欄はDOMに残したまま値も入れる。
     save() がこの欄を読み戻して state に書くので、要素を消すと保存のたびに
     名簿が空・締切が既定値で上書きされる（＝チームカラーが全部飛ぶ）。
     変更が要るときは URL に &admin=1 を付けて開く。 */
  if (params.get("admin") === "1") document.documentElement.classList.add("admin-on");

  var $ = function (id) { return document.getElementById(id); };
  /** §76 同着の他の着順（複数行）＝行数に合わせて欄の高さを伸び縮み（1行のときは決定着順の欄と同じ高さ） */
  function fitOrder2() { var el = $("res-order2"); if (el) el.rows = Math.max(1, String(el.value || "").split(/\r?\n/).length); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function pad2(n) { return ("0" + n).slice(-2); }
  function todayStr() {
    var d = new Date();
    return "" + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate());
  }
  function fmtYen(n) { return "¥" + Math.round(n).toLocaleString("ja-JP"); }
  function timeToSec(hhmm) {
    var p = String(hhmm || "").split(":");
    if (p.length < 2) return null;
    return (+p[0]) * 3600 + (+p[1]) * 60;
  }
  function nowSec() {
    var d = new Date();
    return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
  }
  /** §132 そのレースの発走（0時からの秒）。時刻表に無ければ null */
  function raceStartSecOf(key) {
    if (!key || !timetable) return null;
    var p = String(key).split("|"), sec = null;
    (timetable.venues || []).forEach(function (v) {
      if (v.name !== p[0]) return;
      (v.races || []).forEach(function (r) { if (r.no === +p[1]) sec = timeToSec(r.start); });
    });
    return sec;
  }
  /* §132（10/8 Naoto）noteでないレースで買目0点の投資は集計しない（derive.resolvePred の counted）＋買目欄の赤枠。&zeroinv=0 で旧 */
  var ZEROINV = params.get("zeroinv") !== "0";
  if (!ZEROINV) window.DERIVE_ZEROINV_OFF = true;
  function fmtCount(sec) {
    if (sec < 0) sec = 0;
    var m = Math.floor(sec / 60);
    if (m >= 60) return Math.floor(m / 60) + ":" + pad2(m % 60) + ":" + pad2(sec % 60); // 12/29 100分以上で頭の数字が欠けていた（433分→「33」）＝OBSのタイマーと同じ形に
    return pad2(m) + ":" + pad2(sec % 60);
  }

  var state = null;
  var stateLoaded = false;  // GASから一度でも正しく読めたか。falseの間は保存を止める（空上書き防止）
  var timetable = null;
  var payoutRows = [];     // 結果入力中の払戻行（ローカル編集用）
  /* 回収は「枚数」で入れる（8/27 FB146・1枚＝100円）。金額は 払戻(100円あたり)×枚数 で自動計算。
     キー＝配信者id + "|" + 式別 + " " + 買い目（＝1レースで複数の的中買目があっても取り違えない）。
     ⚠️stateに保存するのは従来どおり回収「額」（results.refunds）＝derive/オーバーレイは無改修。
        枚数は再編集用に results.refundUnits へ併記する */
  var unitInputs = {};     // "配信者id|3連単 1-2-3" → 枚数
  var saveCount = 0;
  var savePending = false;
  var saveRunning = false;

  /* ---------- 保存（直列キュー・最終状態が必ず載る） ---------- */
  function save() {
    if (!KEY) { setSync("err", "書込キー未設定"); return; }
    /* まだ一度も読めていない＝手元のstateは仮の器。ここで保存すると本物を空で上書きする（8/12） */
    if (!stateLoaded) { setSync("err", "未接続のため保存しません（接続できるまでお待ちください）"); return; }
    /* ⚠️キューより前に流す（8/12）。オーバーレイ・展開ボードへの反映はGAS保存の完了を待たない。
       ここを下に置くと、前の保存がGAS待ちの間の操作が画面に出ず「切り替えたのに変わらない」になる */
    window.Sync.broadcastState(state);
    if (saveRunning) { savePending = true; return; }
    saveRunning = true;
    setSync("", "保存中…");
    window.Sync.saveState(KEY, state).then(function (rev) {
      saveCount++;
      var d = new Date();
      setSync("ok", "保存済み " + pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds()) + "（rev " + rev + "）");
    }).catch(function (e) {
      setSync("err", "保存失敗: " + e.message);
    }).then(function () {
      saveRunning = false;
      if (savePending) { savePending = false; save(); }
      renderDiag();
    });
  }
  function setSync(cls, text) {
    $("sync-dot").className = "sync-dot " + cls;
    $("sync-text").textContent = text;
  }

  /* ---------- タイムテーブル ---------- */
  function venueRaces(name) {
    if (!timetable) return [];
    var v = (timetable.venues || []).filter(function (x) { return x.name === name; })[0];
    return v ? v.races : [];
  }
  /** 車数の自動判定：出走表の最大車番で7車/9車を決める（欠場があっても車番は詰まらないため件数でなく最大値）。
      タイムテーブル未着・出走表なしは9車扱い */
  function autoCars(key) {
    if (!key) return 9;
    var parts = key.split("|");
    var race = venueRaces(parts[0]).filter(function (r) { return r.no === +parts[1]; })[0];
    if (!race || !race.racers || !race.racers.length) return (race && race.cars) || 9; // cars＝時刻表の貼り付け（12/29）
    var maxNo = 0;
    // 旧実装①7車/9車の二択で6車を7車に丸め（FB43）②keirin.jpは空枠・欠場スロットを返すことがあり
    // 実車番最大だと9に化ける（FB45＝名古屋6R実バグ）→名前入りスロットのみ数える
    race.racers.forEach(function (p) {
      var nm = p && p.name ? String(p.name).replace(/\s+/g, "") : "";
      if (!nm || /欠/.test(nm)) return;
      if (+p.no > maxNo) maxNo = +p.no;
    });
    return maxNo >= 2 ? maxNo : 9;
  }
  /* ⚠️8/27 FB138で「車数」セレクタ（手動上書き＝旧carsFix・旧effCars）を撤去（Naoto「自動でOK」）。
     以後は車数＝この自動判定のみ。上書きが必要な事態（keirin.jpの出走表が壊れている等）が
     起きたら、まずautoCarsの判定側を直す。旧stateにcarsFixが残っていても読まない＝無害 */

  /** その場で一番早い発走時刻（0時起点秒）＝「開催の早い順」の物差し（選手DBの sortVenues と同じ定義）。取れなければ null */
  function firstStartSec(name) {
    var sec = null;
    venueRaces(name).forEach(function (r) { var s = timeToSec(r.start); if (s !== null && (sec === null || s < sec)) sec = s; });
    return sec;
  }

  /* 本日の場（state.venues）を開催の早い順に並べ直す（9/26 Naoto「場・レースの場が押した順＝初めて知った・開催が早い順で左から」）。
     activeVenue は番号なので、操作中の場を**場名で**引き継ぐ（番号のままだと別の場に飛ぶ）。
     時刻表が無い間は何もしない・時刻が取れない場は後ろ（sortは安定＝同時刻は元の順）。並びが変わったらtrue（保存は呼び出し側） */
  function sortVenuesHeld() {
    if (!state || !timetable || !state.venues || state.venues.length < 2) return false;
    var key = function (v) { var s = firstStartSec(v.name); return s === null ? 1e9 : s; };
    var sorted = state.venues.slice().sort(function (a, b) { return key(a) - key(b); });
    if (sorted.every(function (v, i) { return v === state.venues[i]; })) return false;
    var cur = activeVenueName();
    state.venues = sorted;
    var idx = 0;
    sorted.forEach(function (v, i) { if (v.name === cur) idx = i; });
    state.activeVenue = idx;
    return true;
  }

  /* 🧪§58（9/28 Naoto）「トークのレース」と「放送のレース」を分ける。テスト（?gas=）だけ既定ON（&split=1／0）。
     トークのレース＝上の場・レース（activeVenue／currentRace）＝人だけが選ぶ＝①の出走表・予想入力（常に同じ）・③。自動追従では動かさない
     放送のレース＝保存せず derive.broadcastRace で毎秒決める（オーバーレイと同じ式）＝②の下・結果入力の既定。
     撤去したもの（9/28）＝§56 放送中の切替確認・§57 ①だけ覚える（talkSl）。SPLIT中は予想入力の場ボタン・②サブ予想・俺たち目の警告も出さない */
  var SPLIT = params.get("split") !== "0"; // ✅9/28 本番既定ON（Naoto「本番反映OK」）
  /* §59（9/28 Naoto）①トークに出す場はオーバーレイが自動で決める（その人が予想を入れている場だけ）＝「①トーク（画面に出す場）」の行は出さない。
     &talkauto=0 で従来の手選び（overlay も同じ引数で戻す）。state.talkRaces は残す（戻したときに使う） */
  var TALKAUTO = params.get("talkauto") !== "0";
  /* §60（9/28 Naoto「この場の情報からが予想入力タブじゃん？」）§58では場・レース＝予想を書くレース。
     場のボタンとRのボタンを予想入力カードの先頭へ移す（場→R→並び→予想が1枚で上から下）。上のカードは「配信」（スイッチャー・席替え・応募・日付）。
     §58（SPLIT）とセット＝SPLITのときだけ。要素のidは変えない＝描画・検証ハーネスはidで引くので移すだけでよい */
  if (SPLIT) (function () {
    var vr = document.getElementById("venue-row"), rc = document.getElementById("race-chips");
    var predCard = document.getElementById("pred-forms") && document.getElementById("pred-forms").closest("details");
    var sum = predCard && predCard.querySelector("summary");
    if (!vr || !rc || !sum) return;
    sum.after(vr); vr.after(rc);
    vr.classList.add("in-pred");
    var h2 = document.getElementById("race-date") && document.getElementById("race-date").parentElement;
    if (h2 && h2.firstChild && h2.firstChild.nodeType === 3) h2.firstChild.nodeValue = "配信 ";
  })();
  /* 🧪§62（9/28 Naoto）配信中に触るものを上へ。テスト（?gas=）だけ既定ON（&con2=1／0）
     ・note勝負レース＝本日設定から出して、予想入力のすぐ下の独立カードへ（Naoto「朝来た時点ではまだ決まってない人多い・配信中に今日はここにしよう！」）。
       発走済みのRと、全レース発走済みの場は出さない（押す必要がない＝縦に短く）
     ・本日設定の「⇄ 席替え」は出さない（上の配信カードに同じボタン。配信者の欄は昼夜のシフト交代でしか触らない＝下のままでよい） */
  var CON2 = params.get("con2") !== "0"; // ✅9/28 本番既定ON
  /* 🧪§65（9/28 Naoto「配信者も若くない・目に優しいコンソールに」）白背景（theme-light）＋小さい字の拡大（bigtext）。
     テスト（?gas=）だけ既定ON。&theme=dark／light・&bigtext=0／1 で切替。見た目は console.css 末尾 */
  var LIGHT = params.get("theme") !== "dark"; // ✅9/28 本番既定ON
  var BIGTEXT = params.get("bigtext") !== "0"; // ✅9/28 本番既定ON
  if (LIGHT) document.documentElement.classList.add("theme-light");
  if (window.Keirin && window.Keirin.setComma) window.Keirin.setComma(true); // §97（9/29 Naoto）4桁以上はカンマ＝コンソールは常に
  if (BIGTEXT) document.documentElement.classList.add("bigtext");
  /* 🧪フォント（9/28 Naoto「BIZ UDPゴシックいいね！これにして」）＝テスト（?gas=）は BIZ UDPゴシックが既定。
     &font=yugo で従来（Yu Gothic UI）・&font=meiryo でメイリオ。本番（gas無し）は従来のまま */
  var FONT = params.get("font") || "bizud"; // ✅9/28 本番既定＝BIZ UDPゴシック
  if (FONT === "meiryo" || FONT === "bizud") document.documentElement.classList.add("font-" + FONT);
  /* 🧪選択中の色の見比べ（9/28 Naoto「紫以外の案を」）＝&sel=navy／black／brown／teal。無指定は紫（白背景のとき） */
  var SEL = params.get("sel");
  if (/^(navy|black|brown|teal)$/.test(SEL || "")) document.documentElement.classList.add("sel-" + SEL);
  /* 🧪§91（9/29 Naoto）選択中の黒を場の開催区分の色に（案C＝☀️朝焼け／デイ青空／🌙紺／⭐黒）。テスト（?gas=）だけ既定ON（&kcol=1／0）。
     付けるのは kubunColorCls（場ボタン・Rボタン・入力先バッジ・本日の場）。色は console.css 末尾 */
  var KCOL = params.get("kcol") !== "0";
  if (KCOL) document.documentElement.classList.add("kcol");
  /** メンバーカラーを「字」に使うとき（名前など）。白背景だと黄・緑が読めない＝白背景のときだけ黒を混ぜて暗くする（塗りはそのまま） */
  /* §93（9/29 Naoto「カズとえーすの色似てる」）一律に黒を混ぜると赤（#942a2a）とオレンジ（#9a470e）がどちらも赤茶になる
     ＝赤とオレンジだけ個別の濃い色（赤＝深い赤・オレンジ＝オレンジらしさを残す）。ほかの色は従来どおり */
  var MC_TEXT_LIGHT = { "#ef4444": "#b91c1c", "#f97316": "#c2410c" };
  function mcText(mc) {
    if (!mc || !LIGHT) return mc;
    return MC_TEXT_LIGHT[String(mc).toLowerCase()] || "color-mix(in srgb, " + mc + " 62%, #000)";
  }
  /* §93 予想カードの中を薄くメンバーカラーで塗る（✅9/29 Naoto「15%いいね・本番反映」＝既定15%。&pftint=N で N%・&pftint=0 で塗らない） */
  var PFTINT = params.get("pftint") === null ? 15 : (+params.get("pftint") || 0);
  if (PFTINT > 0) { document.documentElement.classList.add("pftint"); document.documentElement.style.setProperty("--pf-tint", PFTINT + "%"); }
  if (CON2) (function () {
    document.documentElement.classList.add("con2"); // §66 予想入力の並び・見出し右のレース名を隠す（console.css）
    var np = document.getElementById("note-pick");
    var predCard = document.getElementById("pred-forms") && document.getElementById("pred-forms").closest("details");
    if (np && predCard) {
      var lbl = np.previousElementSibling;
      if (lbl && lbl.classList.contains("lbl")) lbl.remove();
      var card = document.createElement("details");
      card.className = "card"; card.id = "note-card"; card.open = true;
      card.innerHTML = '<summary><h2>page勝負レース</h2> <span class="h-sub">押すと選択・もう一度押すと解除</span></summary>';
      card.appendChild(np);
      // §72（9/28 Naoto）置き場所＝本日設定の下（旧＝予想入力のすぐ下）
      var setup = document.getElementById("setup-card");
      (setup || predCard).after(card);
    }
    var sw = document.getElementById("btn-seat-swap");
    if (sw && sw.parentElement) sw.parentElement.classList.add("hidden"); // ⚠️消さない＝クリックの配線（addEventListener）がidで引く
  })();
  function settleSecOf(key) {
    var r = state && state.results ? state.results[key] : null;
    var t = r && (r.firstAt || r.settledAt);
    if (!t) return null;
    var d = new Date(Date.parse(t)), now = new Date();
    if (isNaN(d) || d.toDateString() !== now.toDateString()) return null; // 前日の確定は数えない
    return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
  }
  function broadcastRaceObj() {
    if (!state || !timetable) return null;
    return window.Derive.broadcastRace(selectedRaces(), settleSecOf, nowSec(), ((state.cfg && state.cfg.closeMin) || 3) * 60, BCHOLD ? (BCLONG ? 360 : 180) : 0, BCHOLD && BCLONG ? 60 : 0);
  }
  var BCHOLD = params.get("bchold") !== "0"; // §111（10/1 Naoto）レース中（発走から3分）は放送のレースを切り替えない（&bchold=0で旧）＝overlay と同じ
  var BCLONG = params.get("bclong") !== "0"; // §125（10/6 Naoto）発走から6分・ただし次の発走1分前には切り替える（&bclong=0で3分の旧）＝overlay と同じ
  function broadcastKey() {
    if (!SPLIT) return currentKey();
    var b = broadcastRaceObj();
    return b ? window.Derive.raceKey(b.venue, b.no) : null;
  }
  /* 🧪§63（9/28 Naoto「2分はちょっと早い・2R終わった後に的中演出もある」）場・レースのRが「終わった」扱い（薄く・赤枠＝次に発走するRが次へ移る）
     になるのは発走から3分後（OBSのタイマーの「レース中」3分と同じ）。テスト（CON2）だけ・本番は従来の2分 */
  var RC_DONE_SEC = CON2 ? 180 : 120;
  function nextRaceOf(name) {
    var now = nowSec();
    var rs = venueRaces(name).filter(function (r) {
      var s = timeToSec(r.start);
      return s !== null && s + RC_DONE_SEC > now;
    });
    return rs.length ? rs[0] : null;
  }

  /* 開催区分の印（9/24 Naoto「選手DBと同じ感じで」）＝☀️モーニング／🌙ナイター／⭐ミッドナイト・デイは無印。
     本日設定の場ボタンと「場・レース」の場ボタンで場名の右に付ける（選手DB riders/js/today.js の KUBUN_MARK と同じ絵文字）。
     判定＝タイムテーブルのグレード表記（GASの kjGrade_ が1R発走時刻から「モーニング」等を付けている）→
     手入力のグレード → 1R発走時刻（kjGrade_ と同じ境目：10時前＝モーニング／15時〜＝ナイター／20時〜＝ミッドナイト）。
     ⚠️ミッドナイトを先に見る（順番の保険。「ミッドナイト」は「ナイター」を含まないが、判定順を明示しておく） */
  var KUBUN_MARKS = [[/モーニング/, "☀️", "モーニング"], [/ミッドナイト/, "⭐", "ミッドナイト"], [/ナイター/, "🌙", "ナイター"]];
  function kubunOf(name) {
    var tv = (timetable && timetable.venues || []).filter(function (x) { return x.name === name; })[0];
    var texts = [tv && tv.grade, state.grade && state.grade[name]];
    for (var t = 0; t < texts.length; t++) {
      for (var k = 0; k < KUBUN_MARKS.length; k++) {
        if (KUBUN_MARKS[k][0].test(String(texts[t] || ""))) return KUBUN_MARKS[k];
      }
    }
    var races = tv ? tv.races || [] : [];
    var s = races.length ? timeToSec(races[0].start) : null;
    if (s === null) return null;
    if (s < 10 * 3600) return KUBUN_MARKS[0];
    if (s >= 20 * 3600) return KUBUN_MARKS[1];
    if (s >= 15 * 3600) return KUBUN_MARKS[2];
    return null; // デイ＝無印
  }
  function kubunMarkHtml(name) {
    var kb = kubunOf(name);
    return kb ? '<span class="kb" title="' + kb[2] + '">' + kb[1] + "</span>" : "";
  }
  /** §91 開催区分の色のクラス（" kc-morning" 等・先頭に空白）。html.kcol のときだけ console.css が効く＝クラスは常に付けてよい */
  var KUBUN_CLS = { "モーニング": "morning", "ナイター": "night", "ミッドナイト": "mid" };
  function kubunColorCls(name) {
    var kb = kubunOf(name);
    return " kc-" + (kb ? KUBUN_CLS[kb[2]] : "day");
  }
  /** ボタンの小さい字からは時間帯の語を外す（印と二重になるため）。⚠️表示だけ＝state.grade は触らない
      （オーバーレイのグレード表示と乾杯/ハイタッチの判定 pairBandOf がこの語を読んでいる） */
  function gradeNoKubun(g) {
    return String(g || "").replace(/\s*(モーニング|ミッドナイト|ナイター)/g, "").trim();
  }

  /* 入力先レースの丸枠「弥彦⭐ 3R🔥」（9/24 Naoto）＝予想入力の各カード見出しと結果入力の見出しで共用。
     🔥＝note予想（勝負レース）。isNote が偽でも要素は出して .off で隠す（予想入力はチェック操作で即座に出し入れするため） */
  /* withLabel＝🔥の右に「note勝負レース」も丸枠の中に（9/25 Naoto・予想入力のカード見出しと結果入力の見出し） */
  function raceTagHtml(key, isNote, withLabel) {
    var parts = String(key || "").split("|");
    /* §79（9/28 Naoto「noteのバッジは青森のバッジとは分けて・『🔥note』でOK」）＝withLabel のときは
       場・Rの黒バッジと、note のバッジ（🔥note）を別々に並べる。.pf-fire／.pf-note-tag のクラスは残す＝出し入れの処理はそのまま */
    if (withLabel) {
      return '<span class="pf-race' + kubunColorCls(parts[0]) + '">' + esc(parts[0]) + kubunMarkHtml(parts[0]) + " " + esc(parts[1]) + "R</span>" +
        '<span class="pf-note-tag pf-nbadge' + (isNote ? "" : " off") + '" title="page予想（勝負レース）">' +
        '<span class="kb pf-fire' + (isNote ? "" : " off") + '">🔥</span>page</span>';
    }
    return '<span class="pf-race' + kubunColorCls(parts[0]) + '">' + esc(parts[0]) + kubunMarkHtml(parts[0]) + " " + esc(parts[1]) + "R" +
      '<span class="kb pf-fire' + (isNote ? "" : " off") + '" title="page予想（勝負レース）">🔥</span>' +
      (withLabel ? '<span class="pf-note-tag' + (isNote ? "" : " off") + '">page予想</span>' : "") + "</span>"; // 9/25「note勝負レース」→「note予想」
  }
  /** §79（9/28 Naoto「改行する場合は隣と俺たち目の位置を合わせて」）予想カードの見出し（h3）の高さを横に並ぶカード同士でそろえる。
      片方だけ見出しが2行に折り返すと、その人の俺たち目・買目欄だけ下にずれていた。上端が同じカード同士だけそろえる（縦積みの狭い画面では何もしない） */
  function alignPredHeads() {
    var hs = Array.prototype.slice.call(document.querySelectorAll("#pred-forms .pred-form > h3"));
    hs.forEach(function (h) { h.style.minHeight = ""; });
    var rows = {};
    hs.forEach(function (h) { var t = Math.round(h.closest(".pred-form").getBoundingClientRect().top); (rows[t] = rows[t] || []).push(h); });
    Object.keys(rows).forEach(function (t) {
      var g = rows[t];
      if (g.length < 2) return;
      var mx = Math.max.apply(null, g.map(function (h) { return h.getBoundingClientRect().height; }));
      g.forEach(function (h) { h.style.minHeight = mx + "px"; });
    });
  }
  window.addEventListener("resize", function () { alignPredHeads(); });
  /** そのレースで誰か1人でも note予想（勝負レース）にチェックが入っているか（結果入力の🔥用）。
      9/24 Naoto「予想入力のチェックと同じタイミングで」＝未保存の下書きのチェックも見る（下書き＞保存値。
      予想入力カードの🔥と同じ優先順位）。保存値だけだと、チェックしてから保存するまで結果入力の🔥が遅れていた */
  function raceHasNote(key) {
    if (!key) return false;
    var r = state.preds && state.preds[key];
    var by = (r && r.byRacer) || {};
    // 9/25 Naoto「チェックが入っていないのに🔥が付く」＝席にいない人（昼→夜で交代した前の人など）の isNote まで拾っていた。
    // 見るのは**今の席の配信者だけ**（予想入力に並んでいる人＝画面で確かめられる人）
    var ids = {};
    (state.racers || []).forEach(function (rc) { ids[rc.id] = 1; });
    return Object.keys(ids).some(function (id) {
      var d = predDrafts[draftKey(key, id)];
      return d ? !!d.note : !!(by[id] && by[id].isNote);
    });
  }
  /** 結果入力の見出しの🔥だけを出し入れする（予想入力のチェック操作から呼ぶ＝結果入力フォームは作り直さない） */
  function refreshResultFire() {
    var on = raceHasNote(resultKey());
    document.querySelectorAll("#result-target .pf-fire, #result-target .pf-note-tag").forEach(function (el) {
      el.classList.toggle("off", !on);
    });
  }

  /* ①トーク・②サブ予想の行（9/24 Naoto）＝名前をメンバーカラーの字に／右の場ボタン群をメンバーカラーの枠で囲む／
     名前の列幅を固定して、場ボタンの並びを縦にそろえる（一番長い名前＝4文字「ピーター」「しょーた」に合わせた幅・CSSの .pr-name）。
     色が無い人は従来の灰色の字・灰色の枠 */
  function personRowHtml(rc, buttonsHtml) {
    var mc = window.Derive.colorOf(rc.color);
    return '<div class="pr-row">' +
      '<span class="pr-name"' + (mc ? ' style="color:' + mcText(mc) + '"' : "") + ">" + esc(rc.name) + "</span>" +
      '<div class="pr-group"' + (mc ? ' style="--mc:' + mc + '"' : "") + ">" + buttonsHtml + "</div>" +
      "</div>";
  }

  /* ---------- 場・レース ---------- */
  function activeVenueName() {
    var v = state.venues[state.activeVenue];
    return v ? v.name : null;
  }
  function currentKey() {
    var name = activeVenueName();
    if (!name) return null;
    var rNo = state.currentRace[name];
    return rNo ? window.Derive.raceKey(name, rNo) : null;
  }

  /* トークの表示場リスト（8/6 FB3・state.talkRaces = {配信者id: [場名,…]} 最大3場）。
     配列の順は押した順のまま保存するが、使うのは「4つ目を押したら一番古いのを外す」だけ＝画面の並びには使わない（9/26）。
     コンソールの操作用の場切替（activeVenue）とは独立＝入力のために場を替えても配信画面は変わらない。
     場構成が変わったら無効な場を除去し、空なら先頭2場を既定にする */
  function ensureTalkRaces() {
    if (!state) return;
    if (!state.talkRaces || typeof state.talkRaces !== "object") state.talkRaces = {};
    var names = (state.venues || []).map(function (v) { return v.name; });
    (state.racers || []).forEach(function (rc) {
      var list = (state.talkRaces[rc.id] || []).filter(function (n) { return names.indexOf(n) >= 0; });
      if (!list.length) list = names.slice(0, 2);
      state.talkRaces[rc.id] = list.slice(0, 3);
    });
  }

  function renderVenueRow() {
    // 表示中データの日付（8/6追加）。今日以外のデータなら赤字で警告
    var dateEl = $("race-date");
    if (dateEl && state && state.date && state.date.length === 8) {
      var dy = +state.date.slice(0, 4), dm = +state.date.slice(4, 6), dd = +state.date.slice(6, 8);
      var dows = ["日", "月", "火", "水", "木", "金", "土"];
      var isToday = state.date === todayStr();
      dateEl.textContent = dm + "/" + dd + "（" + dows[new Date(dy, dm - 1, dd).getDay()] + "）のデータ" +
        (isToday ? "" : "　⚠今日の日付ではありません");
      dateEl.style.color = isToday ? "" : (LIGHT ? "#c62828" : "#ffb3b3");
    }
    var el = $("venue-row");
    /* §91追補（9/29 Naoto）入力枠をクリックしたときの輪の色も今の場（上の場・レース＝予想を書く場）の開催区分の色に。
       html の data-kc を console.css が読む（無いときは従来の紫） */
    var curV = state.venues[state.activeVenue];
    if (curV) document.documentElement.setAttribute("data-kc", kubunColorCls(curV.name).replace(" kc-", ""));
    else document.documentElement.removeAttribute("data-kc");
    if (!state.venues.length) {
      el.innerHTML = '<div class="hint">「本日設定」で場を選んでください</div>';
      return;
    }
    el.innerHTML = state.venues.map(function (v, i) {
      var rNo = state.currentRace[v.name];
      return '<button class="vbtn' + kubunColorCls(v.name) + (i === state.activeVenue ? " active" : "") + '" data-i="' + i + '">' +
        esc(v.name) + kubunMarkHtml(v.name) + "<small>" + (rNo ? rNo + "R" : "-") + "　" + esc(gradeNoKubun(state.grade[v.name])) + "</small></button>";
    }).join("");
    el.querySelectorAll(".vbtn").forEach(function (b) {
      b.addEventListener("click", function () {
        var i = +b.getAttribute("data-i");
        state.activeVenue = i;
        if (TALKADV && state.venues[i]) { // §109 覚えていたRがもう発走済みなら次の未発走Rを開く（昼に選んだまま止まっている場）
          var vn = state.venues[i].name, cr = state.currentRace[vn];
          var crs = cr ? venueRaces(vn).filter(function (r) { return r.no === cr; }) : [];
          var cs = crs.length ? timeToSec(crs[0].start) : null;
          var nx = firstUnstartedRace(vn);
          if (nx && (cs === null || cs <= nowSec())) state.currentRace[vn] = nx.no;
        }
        manualNav(!SPLIT); // 手動の場切替＝自動追従に手動優先を通知（FB96）。§58＝トークの操作では結果入力の入力途中を解除しない
        save();
        renderAll();
      });
    });

    // トークの表示場（8/6 FB3）：配信者ごとに最大3場をトグル選択。
    // 画面の並びは開催の早い順で自動（9/26 Naoto・押した順は廃止＝overlay の talkKeysOf）。ボタンも同じ順に並べる。
    // 操作用の場切替とは独立＝どの場に切り替えて入力しても配信画面の買い目は変わらない
    var sr = $("sub-row");
    if (sr) {
      ensureTalkRaces();
      if (TALKAUTO || !state.venues.length || !state.racers.length) {
        sr.innerHTML = "";
      } else {
        var heldVenues = state.venues.slice().sort(function (a, b) {
          var sa = firstStartSec(a.name), sb = firstStartSec(b.name);
          return (sa === null ? 1e9 : sa) - (sb === null ? 1e9 : sb);
        });
        // 見出しは②サブ予想と揃える（8/27 FB142・①→②の並びにしたのに①側だけ無名だったため）。
        // 「最大3場」は見出しに移したので行のラベルは名前だけ＝②と同じ形・狭いドックでの折返しも減る
        sr.innerHTML = '<div class="lbl">①トーク（画面に出す場）：配信者ごとに最大3場</div>' +
          state.racers.map(function (rc) {
            var list = state.talkRaces[rc.id] || [];
            return personRowHtml(rc,
              heldVenues.map(function (v) {
                var on = list.indexOf(v.name) >= 0;
                var rNo = state.currentRace[v.name];
                return '<button class="vp' + (on ? " sel" : "") + '" data-rid="' + esc(rc.id) + '" data-v="' + esc(v.name) + '">' +
                  esc(v.name) + (rNo ? " " + rNo + "R" : "") + "</button>";
              }).join(""));
          }).join("");
        sr.querySelectorAll(".vp").forEach(function (b) {
          b.addEventListener("click", function () {
            var rid = b.getAttribute("data-rid");
            var vn = b.getAttribute("data-v");
            var list = (state.talkRaces[rid] || []).slice();
            var i = list.indexOf(vn);
            if (i >= 0) {
              if (list.length > 1) list.splice(i, 1); // 最低1場は残す
            } else {
              if (list.length >= 3) list.shift(); // 4つ目は一番古いのを外す
              list.push(vn);
            }
            state.talkRaces[rid] = list;
            manualNav(); // 手動の表示場変更（FB96）
            save();
            renderAll();
          });
        });
      }
    }
  }

  /* ②サブ予想の場（8/6 FB13→FB17で配信者ごとに選択）：レース観戦のワイプ左＝NEXT枠。
     raceSubBy[配信者id]＝場名。全員「なし」＝OFF＝従来レイアウト。
     ⚠️OBS側の操作は不要＝カメラ1/2は常に x1368・544×404 固定。ONのときはカメラの左182pxが
        サブ枠の下に隠れるだけ（8/28に旧「モードごとにカメラを1550/362へ移動」を廃止・§10項86）
     ⚠️8/27 FB137で「▶ 次Rへ」ボタンを撤去（Naoto「押すタイミングが分からない・不要」）。
        サブのR送りは本日設定「発走・②切替時に予想レースを自動で合わせる」（既定ON・Derive.alignToRace）
        が担う＝発走のたびにサブは次に発走する場・レースへ自動で移る。
        手で送りたい時は場ボタンでその場に切り替え→レースチップを押す（メインも動く点は従来どおり） */
  function renderRaceSubRow() {
    var el = $("race-sub-row");
    if (!el) return;
    if (SPLIT) { el.innerHTML = ""; el.classList.add("hidden"); return; } // §58 NEXT枠は常に自動＝「②サブ予想」は出さない（Naoto）
    if (!state.raceSubBy || typeof state.raceSubBy !== "object") state.raceSubBy = {};
    // 旧・共通1場（raceSubVenue）からの移行：全員に同じ場を入れて旧フィールドは空に
    if (state.raceSubVenue) {
      (state.racers || []).forEach(function (rc) {
        if (!state.raceSubBy[rc.id]) state.raceSubBy[rc.id] = state.raceSubVenue;
      });
      state.raceSubVenue = null;
    }
    if (!state.venues.length || !state.racers.length) { el.innerHTML = ""; return; }
    var names = state.venues.map(function (v) { return v.name; });
    /* メインの場はサブの選択肢から外す（9/25 Naoto）＝同じ場を選んでもOBSのNEXT枠は中身が出ない（丸かぶり）。
       ⚠️表示だけ＝保存値は触らない。サブ＝メイン（丸かぶり）の配信者は「なし」を選択表示（OBSも9/25から丸かぶりは
       「なし」と同じく枠ごと畳む＝overlay.js SUB_KEEP_OVERLAP 既定OFF）。次の発走エッジで alignSub が別場へ動かせば自動で復帰する
       （保存値が場名のままなので「人の『なし』＝SUB_OFF」とは違い、自動追従の対象であり続ける） */
    var mainV = activeVenueName();
    el.innerHTML = '<div class="lbl">②サブ予想（ワイプ左のNEXT枠）：配信者ごとに場を選択</div>' +
      state.racers.map(function (rc) {
        var cur = state.raceSubBy[rc.id];
        if (cur && (names.indexOf(cur) < 0 || cur === mainV)) cur = null;
        return personRowHtml(rc,
          '<button class="vp' + (!cur ? " sel" : "") + '" data-rid="' + esc(rc.id) + '" data-v="">なし</button>' +
          state.venues.filter(function (v) { return v.name !== mainV; }).map(function (v) {
            var rNo = state.currentRace[v.name];
            return '<button class="vp' + (cur === v.name ? " sel" : "") + '" data-rid="' + esc(rc.id) + '" data-v="' + esc(v.name) + '">' +
              esc(v.name) + (rNo ? " " + rNo + "R" : "") + "</button>";
          }).join(""));
      }).join("");
    el.querySelectorAll(".vp").forEach(function (b) {
      b.addEventListener("click", function () {
        var rid = b.getAttribute("data-rid");
        var v = b.getAttribute("data-v") || null;
        // 「なし」は明示的な値（SUB_OFF）で保存する（9/9・§10項100）。キー削除だと「未設定」と区別できず、
        // ensureSubDefaults の補完で即座にONへ戻ってしまう（＝人の「なし」が効かない）
        if (v) state.raceSubBy[rid] = v; else state.raceSubBy[rid] = window.Derive.SUB_OFF;
        manualNav(); // 手動のサブ変更＝発走直後の自動追従に上書きさせない（FB96）
        save();
        renderAll();
      });
    });
  }

  function renderRaceChips() {
    var el = $("race-chips");
    var name = activeVenueName();
    if (!name) { el.innerHTML = ""; return; }
    var races = venueRaces(name);
    if (!races.length) {
      el.innerHTML = '<div class="hint">タイムテーブル取得中…（自動で再試行します。急ぐ時は「接続・診断」→再取得）</div>';
      return;
    }
    var next = nextRaceOf(name);
    var now = nowSec();
    el.innerHTML = races.map(function (r) {
      var s = timeToSec(r.start);
      var cls = "rc" + kubunColorCls(name);
      if (state.currentRace[name] === r.no) cls += " cur";
      else if (next && next.no === r.no) cls += " next";
      if (s !== null && s + RC_DONE_SEC <= now) cls += " done";
      var hj = rcAlertBadge(window.Derive.raceKey(name, r.no), r); // §134 補充／§191 欠車（両方なら「欠」）
      if (hj) cls += " has-hoju";
      var gl = girlsHeart(r); // §141
      if (gl) cls += " has-girls";
      return '<button class="' + cls + '" data-no="' + r.no + '">' + gl + r.no + "R<small>" + r.start + "</small>" + hj + "</button>";
    }).join("");
    el.querySelectorAll(".rc").forEach(function (b) {
      b.addEventListener("click", function () {
        var no = +b.getAttribute("data-no");
        state.currentRace[name] = no;
        manualNav(!SPLIT); // 手動のレース切替＝手動優先を通知（FB96）。§58＝トークの操作では結果入力の入力途中を解除しない
        save();
        renderAll();
      });
    });
  }

  /* 「並びを手で直す」欄（#narabi-input／#btn-narabi-save）は9/25に撤去（Naoto「消して」）。
     ⚠️既に保存されている手修正（state.narabi）はOBS・予想入力の並びで引き続き最優先＝データは残す（消す手段は無くなった） */

  // 出しっぱなし警告バー：タップで次レースへ切替（旧「次のレースへ」ボタンの代替）
  $("stale-warn").addEventListener("click", function () {
    var name = activeVenueName();
    if (!name) return;
    var next = nextRaceOf(name);
    if (next) {
      state.currentRace[name] = next.no;
      manualNav(!SPLIT); // 手動のレース送り（FB96）。§58＝トークの操作は結果入力の入力途中を解除しない
      save();
      renderAll();
    }
  });

  /* ---------- 予想の入力先（8/6 FB11：放送用の場・レース切替と分離） ----------
     editVenue=null＝放送に追従（従来どおり）。場を選ぶと入力先だけ固定＝上部の場・レースを
     切り替えても（＝②レース観戦の表示が変わっても）予想フォームの対象は動かない。
     コンソール内だけのローカル状態＝GASにも配信画面にも影響しない */
  var editVenue = null, editRace = null;
  function predKey() {
    if (SPLIT) { editVenue = null; editRace = null; return currentKey(); } // §58 予想入力＝常にトークのレース（場・レース）
    if (editVenue && !state.venues.some(function (v) { return v.name === editVenue; })) { editVenue = null; editRace = null; }
    if (!editVenue) return currentKey();
    var rNo = editRace || state.currentRace[editVenue];
    return rNo ? window.Derive.raceKey(editVenue, rNo) : null;
  }
  function renderPredTarget() {
    var vr = $("pred-venue-row"), rg = $("pred-race-chips");
    if (!vr || !rg) return;
    if (SPLIT) { // §58 予想入力の場ボタンは出さない（入力先＝場・レース）。説明の行も隠す
      vr.innerHTML = ""; rg.innerHTML = ""; vr.classList.add("hidden"); rg.classList.add("hidden");
      var hint = vr.previousElementSibling;
      if (hint && hint.classList.contains("hint")) hint.classList.add("hidden");
      return;
    }
    if (!state.venues.length) { vr.innerHTML = ""; rg.innerHTML = ""; return; }
    /* 8/27 FB139（Naoto「放送に追従ボタンの意味が分かりづらい」）＝常設をやめ、固定中だけ出す。
       ⚠️このボタンは固定を解除する唯一の手段（他は「固定先の場が本日の場から外れた時」と再読み込みだけ）
       なので、無くすのではなく「固定した時だけ現れる」形にした。
       追従中は放送中の場に .live の印を付ける＝ボタンが消えても「今どこに書いているか」が分かるように */
    var liveVenue = activeVenueName();
    vr.innerHTML =
      (editVenue ? '<button class="vbtn unpin" data-v="" title="入力先の固定を外して放送に追従へ戻す">📌解除<small>放送に追従</small></button>' : "") +
      state.venues.map(function (v) {
        var rNo = (editVenue === v.name && editRace) ? editRace : state.currentRace[v.name];
        var isLive = !editVenue && v.name === liveVenue;
        return '<button class="vbtn' + kubunColorCls(v.name) + (editVenue === v.name ? " active" : (isLive ? " live" : "")) + '" data-v="' + esc(v.name) + '"' +
          (isLive ? ' title="いま放送中の場＝追従中はここに書かれます"' : ' title="この場に入力先を固定する（放送の表示は変わりません）"') + '>' +
          esc(v.name) + kubunMarkHtml(v.name) + "<small>" + (rNo ? rNo + "R" : "-") + "</small></button>";
      }).join("");
    vr.querySelectorAll(".vbtn").forEach(function (b) {
      b.addEventListener("click", function () {
        editVenue = b.getAttribute("data-v") || null;
        editRace = null;
        renderPredTarget();
        renderPredForms();
      });
    });
    if (!editVenue) { rg.innerHTML = ""; return; }
    var curNo = editRace || state.currentRace[editVenue];
    rg.innerHTML = venueRaces(editVenue).map(function (r) {
      var hj = rcAlertBadge(window.Derive.raceKey(editVenue, r.no), r); // §134 補充／§191 欠車（両方なら「欠」）
      var gl = girlsHeart(r); // §141
      return '<button class="rc' + kubunColorCls(editVenue) + (curNo === r.no ? " cur" : "") + (hj ? " has-hoju" : "") + (gl ? " has-girls" : "") + '" data-no="' + r.no + '">' + gl + r.no + "R<small>" + r.start + "</small>" + hj + "</button>";
    }).join("");
    rg.querySelectorAll(".rc").forEach(function (b) {
      b.addEventListener("click", function () {
        editRace = +b.getAttribute("data-no");
        renderPredTarget();
        renderPredForms();
      });
    });
  }

  /* ---------- 予想入力 ---------- */
  function ensurePredEntry(key, racerId) {
    if (!state.preds[key]) state.preds[key] = { cars: 9, byRacer: {} };
    if (!state.preds[key].byRacer[racerId]) {
      state.preds[key].byRacer[racerId] = { text: "", defaultType: "3連単", unit: 100, investInput: null, oreTachi: "", isNote: false };
    }
    return state.preds[key].byRacer[racerId];
  }

  /* 入力途中の下書き保持（8/8 FB75）
     #pred-formsはstateから作り直すため、席替え・場切替・設定保存など別の操作をした瞬間に
     未保存の買い目が消えていた。入力のたびにdraftへ退避し、描画時はdraftを優先して復元する。
     draftはコンソールのメモリ内だけ＝サーバーには送らない（打ちかけが放送に出ることはない）。
     「この予想を保存」で破棄＝以後はstateの値が正。 */
  var predDrafts = {}; // key + " " + racerId → { text, invest, ore, note }
  function draftKey(key, racerId) { return key + " " + racerId; }

  /* §84 入力時の合成：このPCで最後に買目を打った時刻（draftKey → ms）と、打ち終わりとみなす間（3秒） */
  var buyEditAt = {}, SYNIN_SETTLE_MS = 3000;
  /** 買目の中身の指紋（式別＋組の並び・切り目/かぶりは除外）＝「入力時の合成」がどの買目のときの値か */
  function buySig(parsed) {
    var a = [];
    (parsed && parsed.lines || []).forEach(function (l) {
      if (!l.ok || l.cut || l.allDup || !l.combos) return;
      l.combos.forEach(function (c) { a.push(l.type + ":" + c.join("")); });
    });
    return a.sort().join(",");
  }

  /* note勝負レースに書いたレース＝note予想チェックの既定ON（8/10 FB117・Naoto依頼「デフォルトで
     入ってた方が配信者もありがたい」）。⚠️適用は「保存済みも下書きもない新規フォームの初期値」だけ：
     一度保存/操作した値は再評価しない。勝負レース一覧の終了自動間引き（FB114）は表示側だけで
     state.noteRacesは不変のため、レースが終わって一覧から消えても保存済みチェックは外れない */
  function isNoteRaceDefault(key, rc) {
    if (!key || !rc || !rc.name) return false;
    var parts = key.split("|");
    var venue = parts[0], rNo = String(+parts[1]);
    var lines = String(state.noteRaces || "").split(/\r?\n/);
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i];
      // 名前の照合は表記ゆれ込み（8/15 FB135・上部バナーと同じDeriveの判定を使う）＝
      // 「むねお／ムネオ」「ピータ／ピーター」どちらで書いても本人のレースとして拾う
      if (!window.Derive.nameHit(l, rc.name) || l.indexOf(venue) < 0) continue;
      var digits = (window.Derive.stripName(l, rc.name).split(venue).join(" ")
        .replace(/[０-９]/g, function (c) { return String("０１２３４５６７８９".indexOf(c)); })
        .match(/\d+/g)) || [];
      if (digits.indexOf(rNo) >= 0) return true;
    }
    return false;
  }

  /* 俺たち目が買目に入っていない保存の検知（8/10 FB118・Naoto案）：
     買目にないと的中しても回収額を入力できない（8/4「俺たち目＝金額計算外」の仕様）ため、
     保存時に【追加して保存】/【追加せず保存】を選ばせる。投資額の有無は見ない（Naoto指定）。
     判定＝買目をパースした全組合せ（BOX・流し・全の展開込み）に俺たち目（書いた順ストレート換算）が
     含まれるか。俺たち目が空・読めない行のときは対象外＝普通に保存 */
  function oreMissingInBuys(key, text, ore) {
    if (!ore || !String(ore).trim()) return null;
    var cars = autoCars(key);
    var op = window.Keirin.parsePrediction(window.Keirin.oreNormalize(ore), "3連単", cars, window.Derive.absentOf(state, key));
    var oreL = op.lines && op.lines[0];
    if (!oreL || !oreL.ok || !oreL.combos.length) return null;
    var keyOf = function (type, c) {
      var cc = (type === "3連複" || type === "2車複" || type === "ワイド") ? c.slice().sort() : c;
      return type + "|" + cc.join("-");
    };
    var have = {};
    window.Keirin.parsePrediction(text, "3連単", cars, window.Derive.absentOf(state, key)).lines.forEach(function (l) {
      if (!l.ok || l.cut) return; // 切り目行は「買っている目」に数えない（8/10 FB122）
      l.combos.forEach(function (c) { have[keyOf(l.type, c)] = true; });
    });
    var missing = false;
    oreL.combos.forEach(function (c) { if (!have[keyOf(oreL.type, c)]) missing = true; });
    return missing ? window.Keirin.oreNormalize(ore) : null;
  }
  /** 確認バー＝ブラウザconfirmはボタン文言を変えられないためフォーム内のインラインUIで出す */
  function showOreGuard(form, oreLine, doSave) {
    var old = form.querySelector(".ore-guard");
    if (old) old.remove();
    var div = document.createElement("div");
    div.className = "ore-guard";
    div.innerHTML = "⚠ 俺たち目 <b>" + oreLine + "</b> が買目に入っていません。" +
      '<div class="row gap">' +
      '<button type="button" class="btn small og-add">追加して保存</button>' +
      '<button type="button" class="btn small og-skip">追加せず保存</button>' +
      "</div>";
    form.appendChild(div);
    div.querySelector(".og-add").addEventListener("click", function () { div.remove(); doSave(oreLine); });
    div.querySelector(".og-skip").addEventListener("click", function () { div.remove(); doSave(); });
  }

  /* ---------- 予想入力の並び（9/25 Naoto「入力先のレースと予想の間に並びを」） ----------
     優先順は overlay.js renderNarabi と同じ＝手修正（state.narabi）＞時刻表に同梱の並び＞GASの action=narabi。
     GASは読むだけ（OBS・stateには影響なし）。1レース1回・失敗したら次の描画で取り直す */
  var predNarabiAuto = {}; // raceKey → { val, pending }
  /* §180 オッズ支持率（10/27 Naoto）＝予想入力の「並び」の行をこのブロックに置き換える。
     見出し「オッズ支持率（3連単の売れ方から逆算）」→ 苗字 → 並びのバッジ（ラインの間に「・」）→ 1着率（個人）→ 1着率（ライン）→ ライン決着率。
     数字は Keirin.marketShares（3連単の全組のオッズから逆算）。ガールズ（時刻表のクラスがＬ級）と並び未発表は車番順に苗字と1着率（個人）だけ
     （ラインの2行と「・」は出さない）。発売前（オッズ無し）は数字なしで「オッズ待ち」。欠車は薄いバッジと「ー」。
     苗字＝出走表の名前の最初の空白まで（overlay.js §167 と同じ対応表）。表示だけ＝state・OBS・判定には出ない。&market=0 で旧の並びの行 */
  var MARKET = params.get("market") !== "0";
  var SURNAME_FIX = { "八日市屋浩之": "八日市屋", "大瀬戸潤一郎": "大瀬戸" };
  function surnameOfFull(f) { f = String(f || ""); return SURNAME_FIX[f.replace(/[\s　]+/g, "")] || f.split(/[\s　]+/)[0]; }
  function renderMarketBlock(box, key, vName, rNo, groups, ent) {
    var race = venueRaces(vName).filter(function (r) { return r.no === rNo; })[0];
    var names = {}, carNos = [];
    ((race && race.racers) || []).forEach(function (p) {
      var nm = p && p.name ? String(p.name).replace(/\s+/g, "") : "";
      if (!nm || /欠/.test(nm) || !+p.no) return;
      names[+p.no] = surnameOfFull(p.name); carNos.push(+p.no);
    });
    if (!carNos.length) { var nC = autoCars(key); for (var i = 1; i <= nC; i++) carNos.push(i); }
    carNos.sort(function (a, b) { return a - b; });
    var girls = !!(race && /[LＬ]\s*級|ガールズ/.test(race.cls || ""));
    var hasLines = !girls && groups.length > 0;
    var absent = {};
    (window.Derive.absentOf(state, key) || []).forEach(function (n) { absent[+n] = true; });
    var odds = CON_ODDS ? conOdds[key] : null;
    var ms = odds ? window.Keirin.marketShares(odds, hasLines ? groups.map(function (g) { return g.split(""); }) : []) : null;
    var pct = function (v) { return Math.round(v * 100) + "%"; };
    var scores = (ent && ent.scores) || {}; // §181 競走得点（並びと一緒に届く・未発表は空欄）
    /* §181 1番高い＝赤字・2番目＝青字（10/27 Naoto）＝競走得点・1着率（個人）・1着率（ライン）。ライン決着率は付けない。
       %は画面に出す値（四捨五入後）で比べる＝同じ数字は同じ色。競走得点は表示は小数第1位に丸めるが、色は元の値（第2位まで）で比べる
       （Naoto「112.84と112.86は表示が同じでも色は分けて＝出走表上は分かれている」）。欠車は外す */
    var rankOf = function (vals) {
      var ds = Object.keys(vals).map(function (k) { return vals[k]; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).sort(function (a, b) { return b - a; });
      var out = {};
      Object.keys(vals).forEach(function (k) { out[k] = vals[k] === ds[0] ? " r1" : ds.length > 1 && vals[k] === ds[1] ? " r2" : ""; });
      return out;
    };
    var scV = {}, winV = {};
    carNos.forEach(function (n) {
      if (absent[n]) return;
      var sc = parseFloat(scores[n] || scores[String(n)]); if (sc > 0) scV[n] = sc;
      if (ms) winV[n] = Math.round((ms.win[n] || 0) * 100);
    });
    var scR = rankOf(scV), winR = rankOf(winV);
    /* §186追補（11/10 Naoto「コンソールの並びも（）つく？」）競りの2人を OBS と同じくカッコでくくる。
       構造版の並び（時刻表 r.lines ／ action=narabi の lines）で、ラインごとの車番が文字列版と一致するときだけ＝順番も構造版（競りに行く側が先）。
       手で直した並び（state.narabi）は競りを書けない＝従来どおり。&nbseri=0 で旧 */
    var seriEdge = {}, lineCars = null;
    var L = (race && race.lines && race.lines.length) ? race.lines : (ent && ent.lines) || [];
    if (hasLines && params.get("nbseri") !== "0" && !((state.narabi || {})[key]) && L.length === groups.length) {
      var ok = true, hasSeri = false;
      lineCars = L.map(function (line, gi) {
        var flat = [];
        (line || []).forEach(function (pos) {
          if (pos.length > 1) hasSeri = true;
          pos.forEach(function (c, i) { flat.push(+c); if (pos.length > 1) seriEdge[+c] = i === 0 ? "a" : i === pos.length - 1 ? "b" : "m"; });
        });
        if (flat.slice().sort().join("") !== groups[gi].split("").map(Number).sort().join("")) ok = false;
        return flat;
      });
      if (!ok || !hasSeri) { lineCars = null; seriEdge = {}; }
    }
    var col = function (n) {
      var num = absent[n] ? '<span class="pm-num none">ー</span>' : ms ? '<span class="pm-num' + (winR[n] || "") + '">' + pct(ms.win[n] || 0) + "</span>" : '<span class="pm-num">&nbsp;</span>';
      var sc = parseFloat(scores[n] || scores[String(n)]);
      var pa = seriEdge[n] === "a" ? '<b class="pm-par">(</b>' : "", pb = seriEdge[n] === "b" ? '<b class="pm-par">)</b>' : "";
      return '<span class="pm-col"><span class="pm-name">' + esc(names[n] || "") + '</span><span class="pm-badge">' + pa + '<i class="pn-car c' + n + (absent[n] ? " abs" : "") + '">' + n + "</i>" + pb + "</span>" +
        '<span class="pm-score' + (scR[n] || "") + '">' + (sc > 0 ? sc.toFixed(1) : "&nbsp;") + "</span>" + num + "</span>";
    };
    var lnV = {};
    if (hasLines && ms) ms.lines.forEach(function (ln, gi) { lnV[gi] = Math.round(ln.win * 100); });
    var lnR = rankOf(lnV);
    var noteLines = !girls && !groups.length ? '<span class="pm-note">並び' + (ent && ent.pending ? "取得中…" : "未発表") + "</span>" : "";
    var noteOdds = !ms ? '<span class="pm-note">オッズ待ち</span>' : "";
    var rows = '<span class="pm-legend"><span class="pm-name">&nbsp;</span><span class="pm-badge">' + (hasLines ? "並び" : "車番") + '</span><span class="pm-score">競走得点</span><span class="pm-num">1着率（個人）</span>' +
      (hasLines ? '<span class="pm-line">1着率（ライン）</span><span class="pm-line">ライン決着率</span>' : "") + "</span>";
    if (hasLines) {
      // ラインごとに薄い枠で囲う（10/27 Naoto「囲むの見やすい」）＝列の間隔を広げてもラインの切れ目が分かる
      rows += groups.map(function (g, gi) {
        var cars = lineCars ? lineCars[gi] : g.split("").map(Number), ln = ms && ms.lines[gi];
        return '<span class="pm-group box"><span class="pm-cars">' + cars.map(col).join("") + "</span>" +
          '<span class="pm-line' + (ln ? lnR[gi] || "" : "") + '">' + (ln ? pct(ln.win) : "&nbsp;") + "</span>" +
          '<span class="pm-line' + (cars.length < 2 ? " solo" : "") + '">' + (cars.length < 2 ? "ー" : ln ? pct(ln.settle) : "&nbsp;") + "</span></span>";
      }).join('<span class="pm-dot">・</span>');
    } else {
      rows += '<span class="pm-group"><span class="pm-cars">' + carNos.map(col).join("") + "</span></span>";
    }
    var html;
    if (FOLD) {
      /* §193追補（11/11 Naoto）＝並び・苗字・競走得点はいつも出す。その下に、たたんだ欄を縦に3つ（オッズ支持率／オッズ一覧／荒れ予報）。
         上と下に同じ表を2回描き、上は%の行・下は名前の行を高さ0にする（console.css の .pm-top／.pm-sub）＝列の位置が上下でそろう */
      html = (noteLines ? '<div class="pm-cap">' + noteLines + "</div>" : "") + '<div class="pm-rows pm-top">' + rows + "</div>" +
        (AI_TRIM ? "" : aiDetails(key, "ms", "オッズ支持率（3連単の売れ方から逆算）" + noteOdds, '<div class="pm-rows pm-sub">' + rows + "</div>") +
        aiListHtml(key, odds));
    } else {
      html = '<div class="pm-cap">オッズ支持率（3連単の売れ方から逆算）' + noteOdds + noteLines + "</div>" + '<div class="pm-rows">' + rows + "</div>";
    }
    html += aiAreHtml(key, odds, Math.max.apply(null, carNos.concat([0])), girls); // §193 AIアシスタント 荒れ予報（たたんで置く）
    box.classList.add("pn-market");
    box.classList.toggle("pm-boxed", hasLines);                                  // 囲いあり＝左の見出しと黒点の高さを合わせる
    box.classList.toggle("pm-nine", Math.max.apply(null, carNos.concat([0])) >= 8); // 8車以上＝少し詰める（9車4ラインが1行に収まる）
    box.innerHTML = html;
    aiBind(box, key);
  }
  /* §193 AIアシスタント（11/10 Naoto・11/5決定「配信者だけが見るアシスタント」）＝荒れ予報（並びの下・7車だけ）。
     🔴AIは買目を出さない（しょーた「AIが当たって俺たちが外れると食われる」）＝荒れやすさの見込みだけ。席の誰かが note のレースでは出さない。
     「買い目の読み」は 11/11 に外した（Naoto「本人が知っていることの言い換え」）＝計算（Keirin.readback）は視聴者向けの第二弾用に残してある。
     §193追補（11/11 Naoto「みんなこの情報見てんのかな」）＝たたむ欄を4つにして、開かれた回数を数える：
       ms＝オッズ支持率／ol＝オッズ一覧（3連単の人気順 上位30）／are＝荒れ予報（ここまで並びの下に縦に3つ）／as＝参考オッズ（各カードの合計の下）
     ・どれも最初は閉じている。開閉はレースごとにこのページの中だけで覚える（レースを替えると閉じた状態から）
     ・開いた回数を state.aiLog に残す（いつ・何を・誰のカード・席の2人・場・レース）＝配信者には見せない。毎時のスナップショットに一緒に残る
     ・コンソールだけ＝OBS・保存する予想・点数・的中には出ない。&ai=0＝荒れ予報を出さない／&fold=0＝支持率と参考オッズを前の出し方（開いたまま）に戻す */
  var AI = params.get("ai") !== "0";
  var FOLD = params.get("fold") !== "0";
  /* L1 ふりかえり（11/26 Naoto）＝11/11〜11/26 の aiLog は 荒れ予報17回・支持率4回・参考オッズ1回・一覧0回 → 荒れ予報だけ残す
     （えーすが使っていてアプリでも見たいと言っている）。支持率・一覧・参考オッズは出さない。&aitrim=0 で 11/11 の形に戻す */
  var AI_TRIM = params.get("aitrim") !== "0";
  var AI_LOG_MAX = 300;
  var aiOpenMem = {}; // aiOpenMem[レースのキー + "|" + 欄の名前] = true（開いている）
  function aiLog(kind, who, key) {
    if (!state || !stateLoaded) return;
    var p = String(key || "").split("|");
    var log = Array.isArray(state.aiLog) ? state.aiLog : [];
    log.push({ t: new Date().toISOString(), k: kind, who: String(who || ""), seats: (state.racers || []).map(function (rc) { return rc.name; }), v: p[0] || "", r: +p[1] || 0 });
    while (log.length > AI_LOG_MAX) log.shift();
    state.aiLog = log;
    save();
  }
  /** たたむ欄の共通の器。id＝欄の名前（"ms"／"ol"／"are"／"as:<配信者id>"） */
  function aiDetails(key, id, cap, body) {
    return '<details class="ai-box" data-ai="' + esc(id) + '"' + (aiOpenMem[key + "|" + id] ? " open" : "") + '><summary class="ai-cap">' + cap + "</summary>" +
      '<div class="ai-body">' + body + "</div></details>";
  }
  /** 描いたあとに開閉を見張る。⚠️Chrome は <details open> を挿入しただけでも toggle が飛ぶ＝覚えている値と違うときだけ「人が押した」と数える */
  function aiBind(root, key) {
    root.querySelectorAll("details[data-ai]").forEach(function (det) {
      det.addEventListener("toggle", function () {
        var id = det.getAttribute("data-ai"), mk = key + "|" + id;
        if (!!aiOpenMem[mk] === det.open) return;
        aiOpenMem[mk] = det.open;
        if (det.open) aiLog(id.split(":")[0], det.getAttribute("data-who") || "", key);
      });
    });
  }
  function aiAreHtml(key, odds, cars, girls) {
    if (!AI || !odds || !window.Keirin.areForecast || raceHasNote(key)) return "";
    var f = window.Keirin.areForecast(odds, cars, girls);
    if (!f) return "";
    // 9車は欄ごと出さない（Keirin.areForecast が null を返す・11/11 Naoto）。f.showPct＝false の車数は%を出さずバッジだけ（今は使っていない）
    // 11/11 Naoto＝行ごとに3段階のバッジ（高め／普通／低め）・堅い決着を上に。色が付くのは「高め」だけ（堅い＝水色・万車＝オレンジ）
    var lvTxt = { hi: "高め", mid: "普通", lo: "低め" };
    var row = function (cls, cap, lv, pct, base) {
      return '<span class="ai-row">' + cap + 'の見込み<b class="ai-lv ' + (lv === "hi" ? cls : "") + '">' + lvTxt[lv] + "</b>" + (f.showPct ? "約" + pct + "%<small>（" + cars + "車の平均は" + base + "%）</small>" : "") + "</span>";
    };
    return aiDetails(key, "are", "🤖 AIアシスタント：荒れ予報",
      row("k-hi", "堅い決着（10倍未満）", f.klv, f.kpct, f.kbase) +
      row("m-hi", "万車券（100倍以上）", f.mlv, f.pct, f.base) +
'<span class="ai-sub">1番人気の目 ' + window.Keirin.oddsInt(f.favOdds) + "倍・オッズが動くと変わります</span>");
  }
  /** オッズ一覧＝3連単の倍率の低い順に上位30（10点×3列・左の列から縦に）。オッズが無い間は「オッズ待ち」 */
  function aiListHtml(key, odds) {
    var body = '<span class="ai-sub">オッズ待ち</span>';
    if (odds) {
      var ks = Object.keys(odds).filter(function (k) { return /^[1-9]{3}$/.test(k) && odds[k] > 0; })
        .sort(function (a, b) { return odds[a] - odds[b] || (a < b ? -1 : 1); }).slice(0, 30);
      var cell = function (k, i) {
        return '<span class="ol-row"><span class="ol-rk">' + (i + 1) + '</span><span class="ol-combo">' +
          k.split("").map(function (n) { return '<i class="pn-car c' + n + '">' + n + "</i>"; }).join('<b class="ol-sep">-</b>') +
          '</span><span class="ol-odds">' + window.Keirin.oddsInt(odds[k]) + "<small>倍</small></span></span>";
      };
      // 1本の列に30行を流し、幅に合わせて3列（10点ずつ）か2列（15点ずつ）に折る＝console.css の columns
      if (ks.length) body = '<div class="ol-cols">' + ks.map(cell).join("") + "</div>";
    }
    return aiDetails(key, "ol", "オッズ一覧（3連単・人気順の上位30）", body);
  }
  function renderPredNarabi(key) {
    var box = $("pred-narabi");
    if (!box) return;
    if (!key) { box.classList.add("hidden"); return; }
    var parts = key.split("|"), vName = parts[0], rNo = +parts[1];
    var manual = (state.narabi || {})[key] || "";
    var tt = "";
    venueRaces(vName).forEach(function (r) { if (r.no === rNo && r.narabi) tt = r.narabi; });
    var ent = predNarabiAuto[key];
    // §181（10/27 Naoto）競走得点も並びと同じ取得（action=narabi の scores）で受け取る＝並びが手修正・時刻表同梱でも1回は取りに行く（旧＝並びが無いときだけ）
    if (!ent) {
      var jo = joCodeOfName(vName);
      if (jo) {
        predNarabiAuto[key] = { val: "", scores: {}, pending: true };
        window.Sync.fetchNarabi(jo, rNo).then(function (info) {
          predNarabiAuto[key] = { val: info.narabi || "", scores: info.scores || {}, lines: info.lines || [] }; // §186追補 lines＝競りの構造
          if (predKey() === key) renderPredNarabi(key);
        }).catch(function () { delete predNarabiAuto[key]; });
      }
    }
    var src = manual || tt || (ent ? ent.val : "");
    var groups = window.Keirin.normalize(src).split(/[^0-9]+/).filter(Boolean);
    box.classList.remove("hidden");
    if (MARKET) { renderMarketBlock(box, key, vName, rNo, groups, ent); return; } // §180 オッズ支持率（並びの行の置き換え）
    box.classList.remove("pn-market");
    if (!groups.length) {
      box.innerHTML = '<span class="pn-lbl">並び</span><span class="pn-none">' +
        (ent && ent.pending ? "取得中…" : "未発表") + "</span>";
      return;
    }
    // 「手修正」の印は9/25に外した（手で直す欄を撤去したため・値の優先順は不変）
    box.innerHTML = '<span class="pn-lbl">並び</span>' +
      groups.map(function (g) {
        return '<span class="pn-group">' + g.split("").map(function (n) {
          return '<i class="pn-car c' + n + '">' + n + "</i>";
        }).join("") + "</span>";
      }).join("");
  }

  /* §134（10/15 Naoto）補充＝keirin.jp JSJ017 の「(補充)」（GAS action=absent に hoju として同梱・5分ごとに loadAbsent が受け取る）。
     追加は出さない。コンソールの表示だけ＝state には書かない（OBSは出走表の「(補)」で別に出している）。&hoju=0 で出さない */
  var HOJU = params.get("hoju") !== "0";
  /* §141（10/16 Naoto・案G）ガールズ（時刻表のクラス「Ｌ級ガ…」）のレースボタンは立体のハート型。
     ボタン自体は切り抜かない＝後ろに同じ形のハートを2枚（裏＝濃い色を2px下へ・表＝グラデ＋1pxの縁）。補充の「補」は今までどおり右上にはみ出す。
     色はほかのボタンと同じ（選択中＝開催区分の色・次のレース＝赤い縁）。見本＝モック/コンソール_ガールズ♥/案G。&girls=0 で出さない */
  var GIRLS = params.get("girls") !== "0";
  var HEART_D = "M50 94 Q45 94 38 91 C14 82 1 74 1 42 C1 16 13 2 29 2 C40 2 47 8 50 16 C53 8 60 2 71 2 C87 2 99 16 99 42 C99 74 86 82 62 91 Q55 94 50 94Z";
  function girlsHeart(r) {
    if (!GIRLS || !r || !/[LＬ]\s*級|ガールズ/.test(r.cls || "")) return "";
    if (!document.getElementById("rc-heart-defs")) { // 表面のグラデーション（全ボタン共通・1回だけ）
      var d = document.createElement("div");
      d.id = "rc-heart-defs"; d.style.cssText = "position:absolute;width:0;height:0;overflow:hidden";
      d.innerHTML = '<svg width="0" height="0"><defs>' +
        '<linearGradient id="rcHeartGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#e8e3d8"/></linearGradient>' +
        '<linearGradient id="rcHeartGradH" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#f1ede4"/></linearGradient>' +
        "</defs></svg>";
      document.body.appendChild(d);
    }
    var svg = function (c) { return '<svg class="rc-heart ' + c + '" viewBox="0 0 100 94" preserveAspectRatio="none" aria-hidden="true"><path d="' + HEART_D + '"/></svg>'; };
    return svg("hb") + svg("hf");
  }
  var hoju = null; // { date, races: { "場|R": [車番] } }
  function hojuOf(key) {
    if (!HOJU || !hoju || !state || hoju.date !== state.date || !key) return [];
    return hoju.races[key] || [];
  }
  /* §191（11/10 Naoto）欠車も補充と同じくレースボタンの印＋予想入力の上のアラート。データ＝state.absent（§129・5分ごとに keirin.jp から）。
     印＝灰色の「欠」。補充と両方あるレースは「欠」だけ（Naoto「どっちにしろ並びの再チェックが要る・欠車の方がレア」）。アラートは両方の文言を出す。&abshow=0 で旧（補充だけ） */
  var ABSHOW = params.get("abshow") !== "0";
  function absOfKey(key) { return ABSHOW && key ? (window.Derive.absentOf(state, key) || []) : []; }
  /* #21（11/19 Naoto）並び予想に競りがあるレースは「競」。重なったら「欠」＞「競」＞「補」で1つだけ。既定ON・&rcseri=0 で旧 */
  var RCSERI = params.get("rcseri") !== "0";
  if (params.get("rcseric") === "blue") document.documentElement.classList.add("rcseri-blue");
  function hasSeri(r) {
    return !!(RCSERI && r && r.lines && r.lines.some(function (ln) { return (ln || []).some(function (pos) { return (pos || []).length > 1; }); }));
  }
  function rcAlertBadge(key, r) {
    if (absOfKey(key).length) return '<span class="rc-hoju rc-abs" title="欠車があります">欠</span>';
    if (hasSeri(r)) return '<span class="rc-hoju rc-seri" title="並び予想に競りがあります">競</span>';
    return hojuOf(key).length ? '<span class="rc-hoju" title="補充の選手がいます">補</span>' : "";
  }
  /** 予想入力の「1R 2R…」と「〇〇 の予想」の間のアラート＝入力先のレースに欠車か補充の選手がいるときだけ */
  function renderHoju(key) {
    var el = $("pred-hoju");
    if (!el) return;
    var cars = hojuOf(key), abs = absOfKey(key);
    if (!cars.length && !abs.length) { el.classList.add("hidden"); el.innerHTML = ""; return; }
    var p = key.split("|");
    var race = venueRaces(p[0]).filter(function (r) { return r.no === +p[1]; })[0];
    var names = {};
    ((race && race.racers) || []).forEach(function (x) { names[+x.no] = x.name; });
    var what = abs.length && cars.length ? "欠車と補充の選手がいます" : abs.length ? "欠車があります" : "補充の選手がいます";
    el.innerHTML = '<div class="hj-ic">⚠️</div><div class="hj-body"><div class="hj-t">' + esc(p[0]) + " " + esc(p[1]) + "R に" + what + "</div>" +
      abs.map(function (no) {
        return '<div class="hj-r hj-abs"><i class="pn-car c' + no + '">' + no + "</i>" + esc(names[no] || "") + "（欠車）</div>";
      }).join("") +
      cars.map(function (no) {
        return '<div class="hj-r"><i class="pn-car c' + no + '">' + no + "</i>" + esc(names[no] || "") + "（補充）</div>";
      }).join("") +
      '<div class="hj-sub">並び・買目を確認してください' + (abs.length ? "（欠車の車番を含む買目は点数から外れます）" : "") + "</div></div>";
    el.classList.remove("hidden");
  }

  function renderPredForms() {
    var key = predKey(); // 入力先＝放送に追従 or 固定（8/6 FB11）
    renderHoju(key); // §134
    // 固定中は「どこに固定しているか」＋「放送は今どこか」を出す（8/27 FB139）。
    // 放送＝固定先が一致している間は括弧を出さない（同じ情報を2回言わない）
    var pinNote = "";
    if (editVenue) {
      var liveKey = currentKey();
      pinNote = "　📌固定中" + (liveKey && liveKey !== key ? "（放送は " + liveKey.replace("|", " ") + "R）" : "");
    }
    $("pred-target").textContent = (key ? key.replace("|", " ") + "R（" + autoCars(key) + "車）" : "（場・レース未選択）") + pinNote;
    mttNbSync(key); // 並びの手入力（12/29）
    renderPredNarabi(key);
    var wrap = $("pred-forms");
    if (!key) { wrap.innerHTML = ""; return; }
    var race = state.preds[key] || { cars: 9 };

    // 打っている最中の再描画でカーソルが飛ばないよう、フォーカス位置と選択範囲を退避
    var ae = document.activeElement;
    var focus = null;
    if (ae && wrap.contains(ae)) {
      var af = ae.closest ? ae.closest(".pred-form") : null;
      focus = {
        racer: af ? af.getAttribute("data-racer") : null,
        cls: (String(ae.className).match(/pf-[a-z]+/) || [])[0],
        s: ae.selectionStart, e: ae.selectionEnd
      };
    }

    /* 9/24 Naoto「どのレースの予想を入力しているのか分かりづらく、入力ミスが頻発する」＝
       ②見出し「〇〇 の予想」をメンバーカラーで ③カードの外枠もメンバーカラー ④見出しの右に入力先のレース（弥彦 1R＋開催区分の印）。
       色は名簿の色名（オレンジ等）を Derive.colorOf で hex にしたもの＝配信画面と同じ色。
       名簿に色が無い人は従来どおり（1人目＝水色・2人目＝赤の見出し／灰色の枠）。
       ⚠️外枠はCSS変数 --mc で渡す（style で border-color を直接書くと、未保存を示す .dirty の金枠の指定が効かなくなるため） */
    /* note予想にチェックが入っている間は「3R」の右（丸枠の中）に🔥（9/24 Naoto）。
       チェックの操作で即座に出し入れする（保存前から）＝下の change ハンドラが .off を付け外しする */
    var raceTag = function (isNote) { return raceTagHtml(key, isNote, true); };
    /* カードの左右＝席の左右（9/25 Naoto「席替えしたら予想入力も入れ替わるように」）。
       席a＝左カメラ・席b＝右カメラ。seat が無い旧データは並び順で1人目＝a（席替えボタン・renderSwitcher と同じ式）。
       ⚠️並べ替えるのは表示だけ＝state.racers の順は触らない。idx（見出し色の既定・水色/赤）は元の並び順のまま */
    var seatOf = function (r, i) { return (r.seat === "a" || r.seat === "b") ? r.seat : (i === 0 ? "a" : "b"); };
    var ordered = state.racers.map(function (rc, i) { return { rc: rc, i: i, s: seatOf(rc, i) }; })
      .sort(function (x, y) { return x.s === y.s ? x.i - y.i : (x.s < y.s ? -1 : 1); });
    wrap.innerHTML = ordered.map(function (o) {
      var rc = o.rc, idx = o.i;
      var mc = window.Derive.colorOf(rc.color);
      var saved = race.byRacer && race.byRacer[rc.id]; // 保存済みエントリの有無＝note既定判定に使う（FB117）
      var p = saved || { text: "", defaultType: "3連単", unit: 100, investInput: null, oreTachi: "", isNote: false };
      var d = predDrafts[draftKey(key, rc.id)]; // 未保存の入力があればそれを表示（消さない）
      var vText = d ? d.text : p.text;
      var vSplit = CUTBOX ? cutSplit(vText) : null; // #27 切り目は専用欄へ
      var vInvest = d ? d.invest : (p.investInput || "");
      var vOre = d ? d.ore : (p.oreTachi || "");
      // note予想チェック＝下書き＞保存値＞（新規のみ）勝負レース照合の既定ON（8/10 FB117）
      var vNote = d ? d.note : (saved ? !!p.isNote : isNoteRaceDefault(key, rc));
      return '<div class="pred-form' + (mc ? " mc" : "") + '" data-racer="' + rc.id + '"' + (mc ? ' style="--mc:' + mc + '"' : "") + ">" +
        '<h3><span class="' + (idx === 1 ? "alt" : "") + '"' + (mc ? ' style="color:' + mcText(mc) + '"' : "") + ">" + esc(rc.name) + " の予想</span>" + raceTag(vNote) +
        /* 9/25 Naoto「チェックボックスはやっぱりいらない（本日設定で勝負レースを決めている）。🔥の右に『note勝負レース』の文字を」
           ＝チェックは隠すだけ（hidden）。⚠️消さない＝保存（isNote）・下書き・未保存判定・自動更新が .pf-note を読む。
           値は従来どおり 下書き＞保存値＞勝負レースの既定ON で入り、勝負レースのチップ操作が保存値と下書きを直接そろえる（cdc4549） */
        '<input type="checkbox" class="pf-note" hidden' + (vNote ? " checked" : "") + ">" +
        "</h3>" +
        // 俺たち目は買目欄の上（9/24 Naoto）
        '<div class="pred-opts pf-ore-row">' +
        // プレースホルダーは例だけ（8/27 FB140・Naoto指定）。「123」はoreNormalizeが1-2-3へ正規化＝1点
        '<label class="lbl inline">俺たち目 <input type="text" class="inp slim pf-ore" value="' + esc(vOre) + '"></label>' +
        '<span class="pf-ore-odds"></span>' + // 俺たち目のオッズ（9/25 Naoto・updatePredInfo が入れる）
        "</div>" +
        /* 9/25 Naoto「横が長すぎて右半分を使っていない」＝買目欄を左に細く縦長、右に読み取り結果を
           行の高さをそろえて並べる（その行が何点に読まれたかが真横に出る）。
           ⚠️そろえるため wrap="off"（長いメモ行は横スクロール）＋高さは中身に合わせて伸ばす（fitPredText）＝欄内スクロールでずれない */
        '<div class="pf-body">' +
        /* ⚠️開始タグ直後の "\n" は必須（9/25）：HTMLは <textarea> 直後の改行を1つ捨てる。保存値が改行で始まる
           （実例＝ムネオ熊本1Rの text "\n"）と欄の値がずれ、保存値と食い違って「未保存」の金の輪が出続けていた */
        '<textarea class="inp pf-text" rows="5" wrap="off">\n' + esc(vSplit ? vSplit.buy : vText) + "</textarea>" +
        '<div class="parse-info pf-info"></div>' +
        // #27 切り目の専用欄＝買目欄と同じ表の左の列（左端・幅がそろう）・間に見出し「切り目」・1行に1つ・「切」は書かなくてよい
        (vSplit ? '<div class="pf-cut-lbl">切り目' +
          '<span class="pf-cn"><input type="hidden" class="pf-cnk" value="' + (vSplit.note ? vSplit.note.k : "") + '">' +
          '<button type="button" class="pf-cn-btn" data-k="none">切り目なしです！</button>' +
          '<button type="button" class="pf-cn-btn" data-k="ari">切り目あります！</button>' +
          '<span class="pf-cn-btn pf-cn-num" data-k="n" role="button">切り目<input type="number" min="1" class="pf-cnnum" value="' + (vSplit.note && vSplit.note.k === "n" ? vSplit.note.n : "") + '">点です！</span>' +
          '</span></div>' +
          '<textarea class="inp pf-cut" rows="1" wrap="off">\n' + esc(vSplit.cut) + "</textarea>" : "") +
        "</div>" +
        '<div class="pred-opts">' +
        // 式別は3連単固定（例外は買い目の行頭に「ワイド」等と書けば行単位で指定可）
        '<input type="hidden" class="pf-type" value="3連単">' +
        // 上下ボタンは1000円刻み（8/27 FB141・Naoto依頼）。⚠️stepはスピナーの刻みなので
        // 端数（例3500）を手打ちするのは従来どおり可（フォーム送信が無いのでstep不一致でも保存に影響しない）。
        // ⚠️回収・払戻は実額＝端数が当たり前なのでstepを付けない
        // 9/25 Naoto＝欄内の上下矢印をやめ、「円」の右に −／＋ ボタン（1000円ずつ）。手打ちの端数はこれまでどおり可
        // 9/25 左右2列にしたので見出しは「投資」（「投資額」だと細いカードで欄が数字1〜2桁ぶんまで潰れる）
        '<label class="lbl inline">投資 <input type="number" step="1000" min="0" class="inp slim pf-invest" value="' + esc(String(vInvest)) + '">円</label>' +
        '<button type="button" class="btn pf-invstep pf-invdown" data-tip="1,000円減らす">−</button>' +
        '<button type="button" class="btn pf-invstep pf-invup" data-tip="1,000円増やす">＋</button>' +
        "</div>" +
        '<div class="parse-total pf-total"></div>' +
        // 「この予想を保存」ボタンは9/25に撤去（打ったそばから保存＝リアルタイムで配信画面に出す）
        "</div>";
    }).join("");
    alignPredHeads();

    wrap.querySelectorAll(".pred-form").forEach(function (form) {
      var racerId = form.getAttribute("data-racer");
      var stash = function () { // 1文字打つごとに下書きへ退避＝以後どんな再描画が来ても残る
        predDrafts[draftKey(key, racerId)] = {
          text: formText(form), // #27 切り目欄も入れた保存の形
          invest: form.querySelector(".pf-invest").value,
          ore: form.querySelector(".pf-ore").value,
          note: form.querySelector(".pf-note").checked
        };
      };
      var update = function () { stash(); updatePredInfo(form, key); };
      /* 9/25 Naoto「買目の書きかけもリアルタイムで出た方が見てる人が見やすい」＝保存ボタンを廃止し、
         人が入力するたびに保存（＝配信画面に出す）。
         ・同じPCのOBSへは save() 冒頭の broadcastState で即時に届く。GASへの保存は直列キュー
           （送信中の入力は終わった後に最新の状態を1回だけ送る）＝打鍵ごとに通信が積み上がらない。
         ・⚠️描画時の update()（下の forEach 末尾）では保存しない＝見ただけのカードに空の予想を作らない。
           保存するのは人の操作（input／noteチェックの change／−＋ボタン＝input発火）だけ。
         ・旧「俺たち目が買目にない→追加して保存／追加せず保存」の確認バーは出せない（止める場所が無い）
           → updatePredInfo のカード内警告に置き換え */
      var live = function () { update(); doSave(); };
      ["pf-text", "pf-invest", "pf-ore", "pf-cut"].forEach(function (cls) {
        var el0 = form.querySelector("." + cls); // #27 pf-cut は &cutbox=0 のとき無い
        if (el0) el0.addEventListener("input", live);
      });
      form.querySelector(".pf-note").addEventListener("change", live);
      // §84 買目を打った時刻を覚え、打ち終わり（3秒）の直後に合成を測り直す＝そこで「入力時の合成」を記録
      // 11/26 切り目の言葉のボタン（1つだけ・もう一度押すと外れる・□点は数字を打つと自動で選ぶ）
      var cnK = form.querySelector(".pf-cnk"), cnNum = form.querySelector(".pf-cnnum");
      if (cnK) {
        form.querySelectorAll(".pf-cn-btn").forEach(function (b) {
          b.addEventListener("click", function (ev) {
            if (b.classList.contains("lock")) return;
            var k = b.getAttribute("data-k");
            if (k === "n" && ev.target === cnNum) { if (cnK.value !== "n") { cnK.value = "n"; live(); } return; } // 数字の欄を押しただけ＝選ぶ（外さない）
            cnK.value = cnK.value === k ? "" : k;
            if (cnK.value === "n") cnNum.focus();
            live();
          });
        });
        cnNum.addEventListener("input", function () { if (cnNum.value) cnK.value = "n"; live(); });
      }
      var cutEl = form.querySelector(".pf-cut"); // #27 切り目も点数と合成が変わる＝買目と同じく打ち終わりで測り直す
      [form.querySelector(".pf-text")].concat(cutEl ? [cutEl] : []).forEach(function (bx) { bx.addEventListener("input", function () {
        buyEditAt[draftKey(key, racerId)] = Date.now();
        setTimeout(function () {
          if (predKey() !== key) return;
          var f = document.querySelector('#pred-forms .pred-form[data-racer="' + racerId + '"]');
          if (f) updatePredInfo(f, key);
        }, SYNIN_SETTLE_MS + 100);
      }); });
      /* §72（9/28 Naoto「投資額は入力完了したらカンマ付けて右寄りに」）CON2＝欄から離れたら「2,000」を欄の上に重ねて表示（右寄せ）。
         欄の値は数字のまま＝保存・計算・未保存判定は従来どおり。クリック（フォーカス）で重ねた表示を消して元の数字を編集 */
      if (CON2) attachYenFmt(form.querySelector(".pf-invest"));
      // 投資額の −／＋（9/25）：1000円ずつ。0以下は空欄（＝未入力。保存値の「投資なし」と同じ扱い＝未保存にならない）。
      // 値を入れたら input を発火＝手打ちと同じ経路（下書き退避・合計・未保存表示）に乗せる
      [[".pf-invdown", -1000], [".pf-invup", 1000]].forEach(function (pair) {
        form.querySelector(pair[0]).addEventListener("click", function () {
          var inp = form.querySelector(".pf-invest");
          var nv = Math.max(0, (+inp.value || 0) + pair[1]);
          inp.value = nv > 0 ? String(nv) : "";
          inp.dispatchEvent(new Event("input", { bubbles: true }));
        });
      });
      form.querySelector(".pf-note").addEventListener("change", function () {
        form.querySelector(".pf-fire").classList.toggle("off", !this.checked);
        form.querySelector(".pf-note-tag").classList.toggle("off", !this.checked);
        alignPredHeads(); // §79 バッジが増減して見出しの行数が変わる＝隣と俺たち目の位置を合わせ直す
        refreshResultFire(); // 結果入力の見出しの🔥も同時に（update→stash で下書きに入った後に呼ぶ）
        if (AI && MARKET) renderPredNarabi(predKey()); // §193 note のレースは荒れ予報を出さない＝チェックと同時に出し入れ
      });
      // 保存本体（8/10 FB118で分離）：extraLine＝【追加して保存】で俺たち目を買目に足す1行
      var doSave = function (extraLine) {
        if (extraLine) {
          var ta = form.querySelector(".pf-text");
          ta.value = (ta.value.trim() ? ta.value.replace(/\s+$/, "") + "\n" : "") + extraLine;
        }
        var entry = ensurePredEntry(key, racerId);
        entry.text = formText(form); // #27 切り目欄は末尾に「切 …」の行で
        entry.defaultType = form.querySelector(".pf-type").value;
        entry.unit = 0; // 単価×点数方式は廃止（投資・回収とも実額入力）
        var inv = +form.querySelector(".pf-invest").value;
        entry.investInput = inv > 0 ? inv : null;
        entry.oreTachi = form.querySelector(".pf-ore").value.trim();
        entry.isNote = form.querySelector(".pf-note").checked;
        state.preds[key].cars = autoCars(key);
        delete predDrafts[draftKey(key, racerId)]; // 保存できたので下書きは破棄
        save();
        renderSettlePreview();
        updatePredInfo(form, key);                 // 「未保存」表示を消す
      };
      update();
    });

    if (focus && focus.racer && focus.cls) { // カーソルを元の欄・元の位置へ戻す
      var back = wrap.querySelector('.pred-form[data-racer="' + focus.racer + '"] .' + focus.cls);
      if (back) {
        back.focus();
        if (focus.s !== null && focus.s !== undefined && back.setSelectionRange) {
          try { back.setSelectionRange(focus.s, focus.e); } catch (e) {}
        }
      }
    }
  }

  /* #27（11/26 Naoto）切り目の専用欄。保存の形は今まで通り（買目テキストの中の「切 1-2-3」の行）＝読むときに分け、保存するときに末尾へ戻す */
  var CUTBOX = params.get("cutbox") !== "0";
  /* 11/26 Naoto 切り目の言葉（note予想のときだけ）＝「切り目なしです！」「切り目あります！」「切り目N点です！」から1つ。保存テキストの末尾に1行。
     画面では買目が入りだしたら消える（overlay.js）。読むときは書き方の揺れ（切り目なし／切り目あり／切り目3点 など）も受ける */
  var CUTNOTE_RE = /^\s*切り?目?\s*(?:(なし|無し)|(あり|有り)(?:ます)?|(\d+)\s*点)[\s!！。.、です]*$/;
  function cutNoteOf(line) { var m = CUTNOTE_RE.exec(line); return m ? (m[1] ? { k: "none" } : m[2] ? { k: "ari" } : { k: "n", n: +m[3] }) : null; }
  function cutNoteText(cn) { return !cn || !cn.k ? "" : cn.k === "none" ? "切り目なしです！" : cn.k === "ari" ? "切り目あります！" : cn.n > 0 ? "切り目" + cn.n + "点です！" : ""; }
  /** 「切 1-2-3」「1-2-3 切」「※1-2-3切」から目だけを取り出す（keirin.js の CUT_RE／CUT_TAIL_RE と同じ書き方を受ける） */
  function cutStrip(s) {
    s = String(s || "");
    var head = /^\s*(切り目|切目|切り|切)[\s:：]*/;
    if (head.test(s)) return s.replace(head, "").trim();
    return s.replace(/\s*(?:は|を)?\s*(切り目|切目|切り|切)\s*$/, "").replace(/^[\s※＊*・●○◎▲△☆★]+/, "").trim();
  }
  /** 保存テキスト → {buy, cut}。切り目として読める行（1行ずつ読んで cut）だけ切り目へ。「思い切」のような文章は買目欄に残る */
  function cutSplit(text) {
    var buy = [], cut = [], note = null;
    String(text || "").split(/\r?\n/).forEach(function (line) {
      var cn = cutNoteOf(line); if (cn) { note = cn; return; } // 切り目の言葉はボタンへ
      var p = line.trim() ? window.Keirin.parsePrediction(line, "3連単", 9, []) : null;
      // 書きかけ（「切 1」「切 1-」＝まだ目として読めない）も、行頭が切で残りが数字と区切りだけなら切り目（描き直しで買目欄へ移らないように）
      var typing = /^\s*(切り目|切目|切り|切)[\s:：]*[\s0-9０-９\-－ー=＝→>＞]*$/.test(line);
      if ((p && p.lines.length === 1 && p.lines[0].cut) || typing) cut.push(cutStrip(line)); else buy.push(line);
    });
    return { buy: buy.join("\n"), cut: cut.join("\n"), note: note };
  }
  function cutLines(cut) { return String(cut || "").split(/\r?\n/).map(cutStrip).filter(Boolean); }
  /** {買目欄, 切り目欄} → 保存テキスト（切り目は末尾に「切 …」の行で）。切り目が無ければ買目欄そのまま */
  function cutJoin(buy, cut, note) {
    var cs = note && note.k === "none" ? [] : cutLines(cut).map(function (c) { return "切 " + c; });
    var nt = cutNoteText(note); if (nt) cs.push(nt); // 切り目の言葉は最後の1行
    if (!cs.length) return buy;
    var b = String(buy || "").replace(/\s+$/, "");
    return (b.trim() ? b + "\n" : "") + cs.join("\n");
  }
  /** カードの入力 → 保存テキスト（切り目欄が無いときは買目欄そのまま） */
  function formText(form) {
    var c = form.querySelector(".pf-cut");
    return c ? cutJoin(form.querySelector(".pf-text").value, c.value, cutNoteForm(form)) : form.querySelector(".pf-text").value;
  }
  /** カードで選んでいる切り目の言葉 {k, n}（無ければ null） */
  function cutNoteForm(form) {
    var kEl = form.querySelector(".pf-cnk"), k = kEl ? kEl.value : "";
    if (!k) return null;
    return k === "n" ? { k: "n", n: +((form.querySelector(".pf-cnnum") || {}).value || 0) } : { k: k };
  }
  /** 保存値と同じか（切り目は並び順・書き方の違いを無視して中身で比べる） */
  function formTextSame(form, savedText) {
    var c = form.querySelector(".pf-cut");
    if (!c) return form.querySelector(".pf-text").value === (savedText || "");
    var s = cutSplit(savedText || "");
    var curNote = cutNoteForm(form);
    return form.querySelector(".pf-text").value.replace(/\s+$/, "") === s.buy.replace(/\s+$/, "") && (curNote && curNote.k === "none" ? "" : cutLines(c.value).join("|")) === cutLines(s.cut).join("|") && cutNoteText(curNote) === cutNoteText(s.note);
  }
  /** 買目欄の高さを中身に合わせる（9/25）＝欄内でスクロールさせない＝右列の読み取り結果と行がずれない。
      最低は rows="5" ぶん（height:auto に戻すと rows の高さになる） */
  /* 9/25 Naoto「隣のカードは全体でなく同じ買目欄が伸びる形に」＝左右に並んだカードの買目欄は高さをそろえる
     （長い方に合わせる）。同じ行に並んでいるか＝カードの上端が同じか で判定＝縦積み（狭い画面）ではそろえない。
     引数は互換のため残す（どのカードから呼ばれても全カードを測り直す） */
  function fitPredText() {
    var tas = Array.prototype.slice.call(document.querySelectorAll("#pred-forms .pf-text"));
    /* §69追補（9/28 Naoto「横スクロールバーは出ないように」）＝長い行が入り切らない欄だけ字を1pxずつ小さく（最小16px）。
       行の高さは px 固定（CSS）＝字が縮んでも右列の「〇点」と行はそろったまま */
    if (CON2) tas.forEach(function (ta) {
      ta.style.fontSize = "";
      var fs = parseFloat(getComputedStyle(ta).fontSize) || 24;
      while (ta.scrollWidth > ta.clientWidth + 1 && fs > 16) { fs -= 1; ta.style.fontSize = fs + "px"; }
    });
    var need = tas.map(function (ta) {
      ta.style.height = "auto";
      var bw = ta.offsetHeight - ta.clientHeight; // 上下の枠線（＋横スクロールバー）
      return ta.scrollHeight + bw;
    });
    tas.forEach(function (ta, i) {
      var top = ta.closest(".pred-form").offsetTop, h = need[i];
      tas.forEach(function (tb, j) { if (tb.closest(".pred-form").offsetTop === top) h = Math.max(h, need[j]); });
      ta.style.height = h + "px";
    });
  }

  /* 買目のリアルタイムオッズ（9/25 Naoto・要件定義§13）＝右列を点数→オッズ（整数）、合計の行の投資の右に合成オッズ。
     テストGAS接続時だけ既定ON（本番GASに action=odds が無い）。&odds=1／0 で明示。取れない行は従来どおり点数。
     予想入力の対象レースだけを30秒ごと（初回は即）に取る。表示だけ＝保存・計算には入れない */
  // 9/25 本番化＝既定ON（本番GAS v12 に action=odds 追加済み）。&odds=0 で点数表示に戻せる
  var CON_ODDS = params.get("odds") ? params.get("odds") !== "0" : true;
  /* §179 買目アシスト「参考オッズ（買目に近い未購入の目）」（10/27 Naoto）＝合計の行の下。買目の1行ごとに1セット・
     2列（左＝3着を変えた目／右＝組み替え）・各列は倍率の高い順に3つまで・目は並びと同じ車番バッジ。計算は Keirin.assistCombos。
     見出しを押すと折りたたみ（既定は開く・2枚のカードは一緒に開閉・開閉はこのPCで覚える）。表示だけ＝保存・OBS・点数には出ない。&assist=0 で出さない */
  var ASSIST = params.get("assist") !== "0";
  var ASSIST_LS = "stagekit.assistOpen";
  function assistOpen() { try { return localStorage.getItem(ASSIST_LS) !== "0"; } catch (e) { return true; } }
  function assistHtml(parsed, odds, cars, absent, key, racerId, who) {
    if (!ASSIST || !odds || !window.Keirin.assistCombos) return "";
    if (FOLD && AI_TRIM) return ""; // L1 ふりかえり（11/26）＝参考オッズは開かれていなかった（15日で1回）
    var sets = window.Keirin.assistCombos(parsed, odds, cars, absent);
    if (!sets.length) return "";
    // バッジの間はハイフン（10/27 Naoto「ハイフンありがいい」＝買目欄の書き方 2-3-7 と同じ形）
    var chips = function (c) { return '<span class="pa-combo">' + c.map(function (n) { return '<i class="pn-car c' + n + '">' + n + "</i>"; }).join('<b class="pa-sep">-</b>') + "</span>"; };
    var col = function (rows) {
      return '<div class="pa-col">' + rows.map(function (r) {
        return '<div class="pa-row">' + chips(r.combo) + '<span class="pa-odds">' + r.txt + "<small>倍</small></span></div>";
      }).join("") + "</div>";
    };
    // §193追補（11/11）＝最初は閉じる・開閉はレースとカードごと（aiOpenMem）・開いたら aiLog に as で残す。&fold=0 は前のまま（開いて始まる・2枚一緒・このPCで覚える）
    var head = FOLD ? '<details class="pf-assist" data-ai="as:' + esc(racerId) + '" data-who="' + esc(who) + '"' + (aiOpenMem[key + "|as:" + racerId] ? " open" : "") + ">"
      : '<details class="pf-assist"' + (assistOpen() ? " open" : "") + ">";
    return head + '<summary class="pa-cap">参考オッズ（買目に近い未購入の目）</summary>' +
      sets.map(function (s) { return '<div class="pa-line">' + esc(s.raw) + '</div><div class="pa-cols">' + col(s.add) + col(s.shift) + "</div>"; }).join("") +
      "</details>";
  }
  /* §179 参考ブロックの上端を、横に並ぶカード同士でそろえる（10/27 Naoto「点線は左右合わせて」）＝合計の行が片方だけ折り返すと点線がずれる。
     alignPredHeads と同じ考え方（上端が同じカード同士だけ）。ブロックの上の余白（既定6px）を足して合わせる */
  function alignAssist() {
    var ds = Array.prototype.slice.call(document.querySelectorAll("#pred-forms .pred-form .pf-assist"));
    ds.forEach(function (d) { d.style.marginTop = ""; });
    var rows = {};
    ds.forEach(function (d) {
      var card = d.closest(".pred-form"), ct = card.getBoundingClientRect().top;
      (rows[Math.round(ct)] = rows[Math.round(ct)] || []).push({ d: d, top: d.getBoundingClientRect().top - ct });
    });
    Object.keys(rows).forEach(function (t) {
      var g = rows[t];
      if (g.length < 2) return;
      var mx = Math.max.apply(null, g.map(function (x) { return x.top; }));
      g.forEach(function (x) { if (mx - x.top > 0.5) x.d.style.marginTop = (6 + mx - x.top) + "px"; });
    });
  }
  window.addEventListener("resize", alignAssist);
  var conOdds = {}, conOddsAt = {}, conOddsPending = {}, conOddsEnd = {};
  /* 買目のオッズ変動（12/22 Naoto）＝カードのいちばん下に、自分の買目を1点ずつに分けて「20分前 → 今」を今のオッズの低い順に縦1列。
     起点は OBS の下落の表と同じ（GAS が覚えている発走20分前のオッズ）。下がった＝赤▼／上がった＝青▲（OBS の動きの色と同じ）。&oddsmove=0 で出さない */
  var ODDSMOVE = params.get("oddsmove") !== "0";
  var MOVEMIN = 20;
  var conOddsBase = {}; // conOddsBase[レースのキー] = 発走20分前のオッズ
  /** 点線の高さを左右のカードでそろえる（合計の行が片方だけ折り返してもずれない）。上端が同じ＝横に並んでいるカードだけ */
  function alignMove() {
    var ds = Array.prototype.slice.call(document.querySelectorAll("#pred-forms .pf-move")), g = {};
    ds.forEach(function (d) { d.style.marginTop = ""; });
    ds.forEach(function (d) {
      var ct = d.closest(".pred-form").getBoundingClientRect().top, t = Math.round(ct);
      (g[t] = g[t] || []).push({ d: d, top: d.getBoundingClientRect().top - ct });
    });
    Object.keys(g).forEach(function (t) {
      var mx = Math.max.apply(null, g[t].map(function (x) { return x.top; }));
      g[t].forEach(function (x) { if (mx - x.top > 0.5) x.d.style.marginTop = (8 + mx - x.top) + "px"; });
    });
  }
  window.addEventListener("resize", alignMove);
  function oddsMoveHtml(parsed, odds, key) {
    if (!ODDSMOVE || !odds) return "";
    var base = conOddsBase[key] || null, seen = {}, rows = [];
    parsed.lines.forEach(function (l) {
      if (!l.ok || l.cut || l.allDup || l.type !== "3連単") return;
      l.combos.forEach(function (c) {
        var k = c.join("");
        if (seen[k]) return; // かぶり目は1回だけ
        seen[k] = true;
        rows.push({ k: k, o: odds[k] > 0 ? odds[k] : null, b: base && base[k] > 0 ? base[k] : null });
      });
    });
    if (!rows.length) return "";
    rows.sort(function (x, y) { return (x.o || 1e9) - (y.o || 1e9) || (x.k < y.k ? -1 : 1); });
    var fmt = function (v) { return v ? window.Keirin.oddsInt(v) : "ー"; };
    var note = "";
    if (!base) {
      var st = raceStartSecOf(key);
      note = st !== null && nowSec() < st - MOVEMIN * 60 ? "発走" + MOVEMIN + "分前から変動が出ます" : st !== null && nowSec() < st - MOVEMIN * 60 + 180 ? "集計中…" : MOVEMIN + "分前の記録なし";
    }
    return '<div class="pf-move">' + (base ? '<div class="mv-row mv-head"><span class="mv-combo"></span><span class="mv-from"><span>発走' + MOVEMIN + '分前</span></span><span class="mv-arr">→</span><span class="mv-to">今</span><span class="mv-mk"></span></div>' : '<div class="mv-cap">今のオッズ<small>（' + note + "）</small></div>") +
      rows.map(function (x) {
        var d = x.o && x.b ? (x.o < x.b ? "dn" : x.o > x.b ? "up" : "eq") : "";
        return '<div class="mv-row ' + d + '"><span class="mv-combo">' + x.k.split("").map(function (n) { return '<i class="pn-car c' + n + '">' + n + "</i>"; }).join("") + "</span>" +
          (base ? '<span class="mv-from">' + fmt(x.b) + '</span><span class="mv-arr">→</span>' : "") +
          '<span class="mv-to">' + fmt(x.o) + "</span>" +
          (base ? '<span class="mv-mk">' + (d === "dn" ? "▼" : d === "up" ? "▲" : "") + "</span>" : "") + "</div>";
      }).join("") + "</div>";
  }
  function ensureConOdds(key, force) {
    if (!CON_ODDS || !key || conOddsPending[key]) return;
    if (!force && conOddsAt[key] && Date.now() - conOddsAt[key] < 25000) return;
    var p = key.split("|"), jo = joCodeOfName(p[0]);
    if (!jo || !+p[1]) return;
    conOddsPending[key] = true;
    window.Sync.fetchOdds(jo, [+p[1]], ODDSMOVE ? MOVEMIN : 0).then(function (res) {
      delete conOddsPending[key];
      conOddsAt[key] = Date.now();
      var d = res[+p[1]];
      if (!d || !d.o) return;
      var baseNew = !!(d.b && d.b.o) && !conOddsBase[key]; // 起点が届いた＝オッズが同じでも描き直す
      if (d.b && d.b.o) conOddsBase[key] = d.b.o;
      var endChanged = !!d.end !== !!conOddsEnd[key];
      conOddsEnd[key] = !!d.end; // 締切済みか＝払戻の自動記入（§46）はこれが立っているときだけ
      if (!endChanged && !baseNew && JSON.stringify(d.o) === JSON.stringify(conOdds[key] || null)) return;
      conOdds[key] = d.o;
      if (resultKey() === key) refreshAutoPayouts();
      if (predKey() !== key) return;
      document.querySelectorAll("#pred-forms .pred-form").forEach(function (f) { updatePredInfo(f, key); });
      if (MARKET) renderPredNarabi(key); // §180 オッズが届いた・変わった＝支持率を描き直す
    }).catch(function () { delete conOddsPending[key]; conOddsAt[key] = Date.now(); });
  }

  /** 入れ忘れの欄の印（9/26）：欄と見出し（包んでいる label）に .pf-missing、欄の中に「未入力」 */
  function markMissing(inp, on) {
    if (!inp) return;
    inp.classList.toggle("pf-missing", on);
    var lbl = inp.closest("label");
    if (lbl) lbl.classList.toggle("pf-missing", on);
    inp.placeholder = on ? "未入力" : "";
  }

  function updatePredInfo(form, key) {
    ensureConOdds(key); // 買目オッズ（§13）＝初回は即・以後は25秒以内の重複を抑える
    var odds = CON_ODDS ? conOdds[key] : null;
    var cars = autoCars(key); // 出走表の最大車番から自動判定（手動上書きは8/27 FB138で廃止）
    var type = form.querySelector(".pf-type").value;
    var ta = form.querySelector(".pf-text");
    fitPredText(ta);
    var parsed = window.Keirin.parsePrediction(formText(form), type, cars, window.Derive.absentOf(state, key)); // §129 欠車は点数から外す／#27 切り目欄も入れて読む（切り目は末尾＝右列は買目欄の行のまま）
    var cutBox = form.querySelector(".pf-cut");
    var cnKey = form.querySelector(".pf-cnk");
    if (cutBox && cnKey) { // 11/26 切り目の言葉：選んでいるボタンに色・「なし」の間は切り目欄に打てない／切り目欄に何かある間は「なし」を選べない／note予想のときだけ見せる（選んであれば見せる）
      var kNow = cnKey.value;
      cutBox.disabled = kNow === "none";
      form.querySelectorAll(".pf-cn-btn").forEach(function (b) {
        var bk = b.getAttribute("data-k");
        b.classList.toggle("on", bk === kNow);
        b.classList.toggle("lock", bk === "none" && kNow !== "none" && !!cutBox.value.trim());
      });
      form.classList.toggle("cutnote-show", !!(form.querySelector(".pf-note") || {}).checked || !!kNow);
      form.classList.toggle("cutnone-on", kNow === "none");
    }
    if (cutBox) { cutBox.style.height = "auto"; cutBox.style.height = (cutBox.scrollHeight + cutBox.offsetHeight - cutBox.clientHeight) + "px"; } // #27 行数に合わせて伸ばす
    var cutWarn = "";
    /* 右列＝買目欄の1行に1行ずつ対応（9/25）。parsePrediction は空行を飛ばすので、
       欄の行を頭から歩いて空行には空の行を置く＝高さがそろう。入力そのものは左に見えているので右には結果だけ */
    var pi = 0;
    form.querySelector(".pf-info").innerHTML = ta.value.split(/\r?\n/).map(function (raw) {
      if (!raw.trim()) return '<div class="pl-row">&nbsp;</div>';
      var l = parsed.lines[pi++];
      if (!l) return '<div class="pl-row">&nbsp;</div>';
      // 1行に切り目を2つ書いた疑い（8/11 FB134）＝黙って誤読される前に打った本人へ知らせる。
      // ブロックはしない（保存は通す）＝FB97「俺たち目の入れ忘れ」と同じ、気づかせるだけの通知。行がずれないよう欄の下（合計の行）へ出す
      if (l.cutMulti && !cutWarn) {
        cutWarn = '<div class="unit-warn">⚠ 切り目は1行に1つずつ（「切 1-2-3」と「切 4-5-6」の2行に分けてください。' +
          "1行に並べると別の目として読まれます）</div>";
      }
      /* 9/25 2人の予想を左右に並べたので右列は細く＝点数だけ（Naoto「→3連単1点は無くてもいい」）。
         式別・かぶり除外・画面表示はマウスを乗せると出る（title）。3連単以外は式別の頭文字を添える（見落とし防止） */
      if (!l.ok) return '<div class="pl-row pl-memo" title="メモ行（点数外）">メモ</div>';
      if (l.cut) return '<div class="pl-row pl-memo" title="切り目（買目から除外・的中判定外）">切り目</div>';
      // §194 かぶり目は消さない＝「除外」は切り目だけ。かぶりは点数に入ったまま（何点かぶっているかだけ添える）。&dupkeep=0 のときは旧の文言
      var cutWord = window.Keirin.dupKeep === false ? "かぶり/切り" : "切り目";
      if (l.allDup) return '<div class="pl-row pl-memo" title="全部' + cutWord + '（0点・画面に出ません）">0点</div>';
      var showDisp = l.disp && l.disp !== window.Keirin.normalize(l.raw).replace(/\s+/g, "");
      var tip = l.type + " " + l.points + "点" + (l.dupCount ? "　" + cutWord + l.dupCount + "点除外" : "") + (l.kaburi ? "　かぶり" + l.kaburi + "点" : "") + (showDisp ? "　画面 " + l.disp : "");
      var typeMark = l.type !== "3連単" ? '<span class="pl-memo">' + esc(l.type) + "</span> " : "";
      var ol = odds ? window.Keirin.oddsLabel(l, odds) : ""; // 9/25 Naoto「右側は点数じゃなくオッズ（整数）」
      // §74（9/28 Naoto）「倍」は付けない・金色・細い字（右列を細くして買目欄を広く）。範囲の「〜」は半角の「~」に＝幅を取らない
      if (ol) return '<div class="pl-row pl-ok pl-odds" title="' + esc(tip) + '">' + "<b>" + String(ol).replace("〜", "~") + "</b>" + "</div>";
      return '<div class="pl-row pl-ok" title="' + esc(tip) + '">' + typeMark + "<b>" + l.points + "点</b>" + (l.dupCount ? '<span class="pl-memo">*</span>' : "") + "</div>";
    }).join("");
    if (cutBox && !cutWarn && parsed.lines.some(function (l) { return l.cutMulti; })) { // #27 切り目欄に1行で2つ書いた
      cutWarn = '<div class="unit-warn">⚠ 切り目は1行に1つずつ（1-2-3 と 4-5-6 は2行に分けてください。1行に並べると別の目として読まれます）</div>';
    }
    var investInput = +form.querySelector(".pf-invest").value || 0;
    /* 入れ忘れの欄を強調（9/26 Naoto「買目を入れたのに投資額と俺たち目を入れ忘れた」）＝買目が1点以上あるのに
       俺たち目／投資が空なら、その欄だけ赤枠＋「未入力」。買目を打った瞬間から出す（Naoto(a)）・カードの枠は変えない。
       保存・放送は止めない（買目だけ先に出す運用＝FB97はそのまま）。文章の注意（.unit-warn）は非表示のまま */
    var needFill = parsed.points > 0;
    markMissing(form.querySelector(".pf-ore"), needFill && !form.querySelector(".pf-ore").value.trim());
    markMissing(form.querySelector(".pf-invest"), needFill && !investInput);
    /* §132（10/8 Naoto）投資があるのに買目0点＝買目欄を赤枠＋「買目が入っていません」。noteでないレースは公式締切から・
       noteのレース（発走後に買目を入れるのが通常運転）は結果が確定しても0点のときだけ。発走後のnoteでないレースは投資を集計していない旨も */
    var noteBox = form.querySelector(".pf-note");
    var isNoteF = !!(noteBox && noteBox.checked);
    var stSec = raceStartSecOf(key), nowS = nowSec();
    var closeS = stSec === null ? null : stSec - ((state.cfg && state.cfg.closeMin) || 3) * 60;
    var settledF = !!(state.results && state.results[key]);
    var needBuy = ZEROINV && investInput > 0 && !(parsed.points > 0) &&
      (isNoteF ? settledF : (settledF || (closeS !== null && nowS >= closeS)));
    markMissing(ta, needBuy);
    ta.placeholder = needBuy ? (!isNoteF && (settledF || (stSec !== null && nowS >= stSec))
      ? "買目が入っていません\n（投資は集計して\nいません）" : "買目が入っていません") : "";
    var syn = odds ? window.Keirin.synthOdds(parsed, odds) : null; // 合成オッズ＝投資の右（9/25 Naoto）
    /* §84（9/28 Naoto）入力時の合成＝「最後に買目を変えたとき」の合成を覚えて「合成 8.2倍（入力時 15.1倍）」。コンソールだけ（OBSには出さない）。
       ・記録＝このPCで買目を打ち、SYNIN_SETTLE_MS 打たなかったら、そのときの合成を予想に保存（entry.synIn／どの買目のときの値かを synInSig）。
         打った時点でオッズが無ければ、最初にオッズが届いた時点の値。買目を変えたら取り直し。
       ・記録するのは打ったPCのコンソールだけ（buyEditAt はこのページのメモリ）＝別PCが打ちかけの買目で記録しない
       ・表示＝今の買目が記録時と同じで、今の合成と四捨五入後に違うときだけ */
    var racerIdI = form.getAttribute("data-racer"), dkI = draftKey(key, racerIdI);
    var entI = state.preds[key] && state.preds[key].byRacer && state.preds[key].byRacer[racerIdI];
    var sigI = buySig(parsed);
    if (syn && sigI && entI && entI.synInSig !== sigI && buyEditAt[dkI] && !predDrafts[dkI] &&
        Date.now() - buyEditAt[dkI] >= SYNIN_SETTLE_MS) {
      entI.synIn = Math.round(syn * 10) / 10;
      entI.synInSig = sigI;
      save();
    }
    var synInHtml = syn && entI && entI.synIn && entI.synInSig === sigI &&
      window.Keirin.synthFmt(entI.synIn) !== window.Keirin.synthFmt(syn)
      ? '<span class="pt-synin">（入力時 ' + window.Keirin.synthFmt(entI.synIn) + "倍）</span>" : "";
    // 俺たち目の右にもオッズ（9/25 Naoto）＝「126」は1-2-6（oreNormalize）で組を出す。OBSと同じ関数
    var oreBox = form.querySelector(".pf-ore-odds");
    if (oreBox) {
      var oreV = form.querySelector(".pf-ore").value.trim();
      var oreL = odds && oreV ? window.Keirin.oddsLabel(window.Keirin.parseLine(window.Keirin.oreNormalize(oreV), "3連単", cars), odds) : "";
      oreBox.textContent = oreL ? oreL + "倍" : "";
    }
    // §72 CON2＝「合計〇点」「投資¥〇」「合成〇倍」をそれぞれひとまとまり（途中で折り返さない＝入り切らなければまとまりごと次の行へ）
    var html = CON2
      ? '<span class="pt-u">合計 ' + parsed.points + '点</span>　<span class="pt-u">投資 ' + fmtYen(investInput) + "</span>" +
        (syn ? '　<span class="pt-u">合成 <span class="pt-syn">' + window.Keirin.synthFmt(syn) + "倍</span>" + synInHtml + "</span>" : "") + cutWarn
      : "合計 " + parsed.points + "点　投資 " + fmtYen(investInput) +
        (syn ? "　合成 " + window.Keirin.synthFmt(syn) + "倍" : "") + cutWarn;
    /* §194（11/12 えーす要望→Naoto）かぶり目の知らせ＝同じ目が2つの行にあっても消さずに出す代わりに、打った本人へ「どの目か」だけ伝える。
       保存・放送は止めない。ほかの注意書き（.unit-warn）は非表示のまま＝これだけ別クラス（.kab-warn）で見せる。5点以上は「ほか◯点」 */
    var kab = parsed.kaburi || [];
    if (kab.length) {
      var kabTxt = kab.slice(0, 4).map(function (x) { return (x.type !== "3連単" ? x.type + " " : "") + x.label; }).join("・") +
        (kab.length > 4 ? " ほか" + (kab.length - 4) + "点" : "");
      var kabRows = kab.every(function (x) { return x.n === 2; }) ? "2つの行" : "複数の行";
      html += '<div class="kab-warn">⚠️ ' + esc(kabTxt) + " が" + kabRows + "でかぶっています</div>";
    }
    // 俺たち目が買目に入っていない（9/25・旧 保存時の確認バー FB118 の置き換え）＝的中しても回収を入れられない
    var oreOut = oreMissingInBuys(key, formText(form), form.querySelector(".pf-ore").value.trim()); // #27 切り目欄も入れて
    if (oreOut) {
      html += '<div class="unit-warn">⚠ 俺たち目 ' + esc(oreOut) + " が買目に入っていません（このままだと的中しても回収を入れられません）</div>";
    }
    if (parsed.points > 0 && !investInput) {
      html += '<div class="unit-warn">⚠ 投資額が未入力（画面の投資・回収の累計に乗りません）</div>';
    }
    // 保存済みの値と違う＝まだ放送に出ていない（8/8 FB75・打ったのに出ていない事故防止）
    var racerId = form.getAttribute("data-racer");
    var savedEntry = ((state.preds[key] || {}).byRacer || {})[racerId];
    var saved = savedEntry || {};
    /* noteチェックの比べる相手（9/25 Naoto「本日設定で勝負レースに選んだら予想入力が未保存になった」）：
       一度も保存していない予想は「勝負レースに選ばれているか」（isNoteRaceDefault）と比べる。
       勝負レースの選択はその場で保存済み＝チェックだけの状態は失うものが無い＝未保存にしない
       （買目を打って保存すればチェックも一緒に保存される）。保存済みの予想は従来どおり保存値と比べる。
       ⚠️自動更新の cuUnsavedWhy も同じ比べ方＝ここと食い違うと「表示は未保存なのに読み直す」等がずれる */
    var rcNow = (state.racers || []).filter(function (x) { return x.id === racerId; })[0];
    var noteBase = savedEntry ? !!savedEntry.isNote : isNoteRaceDefault(key, rcNow);
    var dirty = !formTextSame(form, saved.text) || // #27 切り目は中身で比べる（並び順の違いで未保存にしない）
      (form.querySelector(".pf-invest").value || "") !== (saved.investInput ? String(saved.investInput) : "") ||
      form.querySelector(".pf-ore").value.trim() !== (saved.oreTachi || "") ||
      form.querySelector(".pf-note").checked !== noteBase;
    if (dirty) {
      html += '<div class="draft-warn">✏️ まだ画面に出ていません（入力すると自動で保存されます）</div>';
    }
    // 俺たち目の入れ忘れ通知（8/9 FB97）：「買い目だけ先に保存して見せる→後から俺たち目」は
    // 正規の運用なのでブロックしない。保存済みの買い目があるのに俺たち目欄が空の間だけ知らせる
    // （欄に打ち始めたら消える＝入力の邪魔をしない）
    if (!form.querySelector(".pf-ore").value.trim() && (saved.text || "").trim()) {
      html += '<div class="unit-warn">⚠ 「俺たち目」が入力されていません（買い目だけの表示はOK・レースまでに入力→保存）</div>';
    }
    html += assistHtml(parsed, odds, cars, window.Derive.absentOf(state, key), key, racerId, rcNow ? rcNow.name : racerId); // §179 買目アシスト（いちばん下）
    html += oddsMoveHtml(parsed, odds, key);
    form.querySelector(".pf-total").innerHTML = html;
    aiBind(form.querySelector(".pf-total"), key);
    var det = form.querySelector(".pf-assist");
    if (det && !FOLD) det.addEventListener("toggle", function () {
      // 開閉は2枚のカードで一緒（10/27 Naoto）＝片方を押したらもう片方も同じに。覚える値も1つ。
      // ⚠️Chrome は <details open> を挿入しただけでも toggle が飛ぶ＝描き直しのたびに同じ値を書き直すだけで無害
      var v = det.open;
      document.querySelectorAll("#pred-forms .pf-assist").forEach(function (x) { if (x.open !== v) x.open = v; });
      try { localStorage.setItem(ASSIST_LS, v ? "1" : "0"); } catch (e) {}
    });
    alignMove();
    alignAssist(); // §179 参考ブロックの上端をカード同士でそろえる（片方だけ合計の行が折り返しても点線の高さが同じ）
    form.classList.toggle("dirty", dirty);
  }

  /* ---------- 結果入力 ---------- */
  /** 着順1本ぶん。同じ車番は捨てて先頭3つ */
  function parseOneOrder(text) {
    var raw = window.Keirin.normalize(text || "").replace(/[^0-9]/g, "");
    var order = [];
    for (var i = 0; i < raw.length && order.length < 3; i++) {
      var n = +raw[i];
      if (n >= 1 && n <= 9 && order.indexOf(n) < 0) order.push(n);
    }
    return order.length >= 2 ? order : null;
  }

  /* 同着モード（8/27 FB148）＝着順欄が2本になる。
     同着だと当たりの並びが2通り＝公式の3連単払戻も2本出るので、両方を的中・回収に載せる */
  var deadHeat = false;

  /** 着順（同着なら複数本）。1本目が読めなければ null。戻り値は常に array-of-array。
      同着欄は1行に1つ＝1着同着と3着同着が重なると当たりが4通りになるため（実例＝2026/5/25 静岡3R） */
  function parseOrdersInput() {
    var a = parseOneOrder($("res-order").value);
    if (!a) return null;
    var out = [a], seen = {};
    seen[a.join("-")] = true;
    if (deadHeat) {
      String($("res-order2").value || "").split(/\r?\n/).forEach(function (line) {
        var b = parseOneOrder(line);
        if (!b || seen[b.join("-")]) return;
        seen[b.join("-")] = true;
        out.push(b);
      });
    }
    return out;
  }

  /** 同着欄の開け閉め（見た目だけ・stateやプリセットには触らない） */
  function setDeadHeatUI(on) {
    deadHeat = !!on;
    $("deadheat-wrap").classList.toggle("hidden", !deadHeat);
    $("btn-deadheat").classList.toggle("on", deadHeat);
    $("btn-deadheat").textContent = deadHeat ? "⚖ 同着（解除）" : "⚖ 同着";
  }

  /* 結果入力も買い目と同じ事故が起きる（8/8 FB75）：着順・払戻を打っている途中に別操作で
     renderAllが走ると、下のstate反映でフォームが上書きされて消える。
     同じレースを表示したままで未確定の手入力があるときは、上書きをしない。 */
  var resDirty = false;
  var resKeyShown = null;
  function markResDirty() { resDirty = true; }
  /* 結果フォームの対象レース（8/9 FB96対応＝FB75の延長）：
     入力途中（resDirty）の間は表示中のレース（resKeyShown）に固定＝自動追従（発走・②切替）で
     currentKeyが動いても、打ちかけの着順・払戻・回収を巻き込まない。
     手動のレース移動（場ボタン・レースチップ等）は manualNav(true) で固定を解除＝従来どおり仕切り直し */
  /* §58 結果入力の既定＝放送のレース（Naoto「走り終わったB1Rに自動で合わせてよい」）。
     前のレースを直す・「回収額が未入力」から飛ぶときは resPin（手で選び直したレース）＝確定するか放送のレースが変わると解除 */
  var resPin = null;
  function resBaseKey() { return SPLIT ? (resPin || broadcastKey()) : currentKey(); }
  function resultKey() { return (resDirty && resKeyShown) ? resKeyShown : resBaseKey(); }
  /** §121（10/3 Y「過去レース入れられない時間ってある？」＝結果・回収を後から直したい）選び直しの一覧に出すレース。
      旧＝本日の場の発走済みレースの新しい16件だけ＝①場が自動で外れる（最終R確定＋10分）とその場のレースが消える
      ②3〜4場並走だと1時間半〜2時間前のレースが一覧から落ちる → 後から結果・回収を直せなかった。
      新＝①本日の場の発走済みレース ②場が外れていても「予想か結果が入っている今日のレース」を全部・件数の上限なし（新しい順）。
      発走時刻は時刻表から（無ければ確定時刻）。&respickall=0 で旧 */
  var RESPICK_ALL = params.get("respickall") !== "0";
  function resPickRaces(now) {
    if (!RESPICK_ALL) {
      return selectedRaces().filter(function (r) { return r.startSec <= now; })
        .sort(function (a, b) { return b.startSec - a.startSec; }).slice(0, 16)
        .map(function (r) { return { key: window.Derive.raceKey(r.venue, r.no), venue: r.venue, no: r.no, startSec: r.startSec }; });
    }
    var seen = {}, out = [];
    function add(venue, no, startSec) {
      var k = window.Derive.raceKey(venue, no);
      if (seen[k]) return;
      seen[k] = true;
      out.push({ key: k, venue: venue, no: +no, startSec: startSec });
    }
    selectedRaces().forEach(function (r) { if (r.startSec <= now) add(r.venue, r.no, r.startSec); });
    var today = state.date === todayStr();
    var keys = Object.keys(state.results || {});
    Object.keys(state.preds || {}).forEach(function (k) { if (predHasEntryKey(k)) keys.push(k); });
    keys.forEach(function (k) {
      var parts = k.split("|");
      if (parts.length < 2) return;
      var rs = venueRaces(parts[0]).filter(function (x) { return x.no === +parts[1]; });
      var s = rs.length ? timeToSec(rs[0].start) : null;
      if (s === null) s = settleSecOf(k);
      if (today && s !== null && s > now && !state.results[k]) return; // 今日のまだ走っていないレースは出さない
      add(parts[0], parts[1], s === null ? -1 : s);
    });
    return out.sort(function (a, b) { return b.startSec - a.startSec; });
  }
  function predHasEntryKey(k) {
    var br = (state.preds[k] || {}).byRacer || {};
    return Object.keys(br).some(function (id) { var e = br[id] || {}; return !!(e.text || e.investInput > 0); });
  }
  /** 結果入力の「レースを選び直す」（§58）＝カードの見出しの下。放送のレース（自動）＋今日の発走済みレース（新しい順） */
  function renderResPick() {
    var tgt = $("result-target");
    if (!tgt) return;
    var card = tgt.closest("details");
    var el = $("res-pick-row");
    if (!SPLIT) { if (el) el.classList.add("hidden"); return; }
    if (!el && card) {
      el = document.createElement("div"); el.id = "res-pick-row";
      var sum = card.querySelector("summary");
      sum.parentNode.insertBefore(el, sum.nextSibling);
    }
    if (!el) return;
    var bk = broadcastKey(), now = nowSec();
    var opts = resPickRaces(now);
    var gapKeys = {};
    refundGaps().forEach(function (g) { gapKeys[g.key] = true; });
    var html = "結果を入れるレース：<select id=\"res-pick\"><option value=\"\">放送のレース（自動）" + (bk ? "＝" + esc(bk.replace("|", " ")) + "R" : "") + "</option>" +
      opts.map(function (r) {
        var k = r.key;
        var mark = gapKeys[k] ? "　⚠回収未入力" : (state.results[k] ? "　（確定済み）" : "");
        return "<option value=\"" + esc(k) + "\"" + (resPin === k ? " selected" : "") + ">" + esc(r.venue + " " + r.no + "R" + mark) + "</option>";
      }).join("") + "</select>" + (resPin ? "<span class=\"rp-pin\">📌手で選んだレース（確定すると自動に戻ります）</span>" : "");
    if (el.getAttribute("data-h") !== html) {
      el.setAttribute("data-h", html);
      el.innerHTML = html;
      $("res-pick").addEventListener("change", function () {
        resPin = this.value || null;
        resDirty = false;
        renderResultForm();
        refreshResultFire();
      });
    }
  }

  function renderResultForm() {
    var key = resultKey(); // 入力途中は表示中のレースに固定（自動追従で巻き戻さない・FB96）
    // 見出しのレースは予想入力と同じ丸枠（9/24 Naoto）＋誰かが note予想で保存していれば🔥
    $("result-target").innerHTML = (key ? raceTagHtml(key, raceHasNote(key), true) : "（場・レース未選択）") + // 9/25 Naoto「結果入力も同じ記載に」
      (resDirty && key !== resBaseKey() ? "　📌入力途中のため固定中（レースを選ぶと切替）" : "");
    renderResPick(); // §58
    if (key !== resKeyShown) { resDirty = false; resKeyShown = key; } // レースが変わったら仕切り直し
    else if (resDirty) {                                             // 入力途中＝触らずに帰る
      renderPayoutRows();
      renderSettlePreview();
      renderResultHint();
      return;
    }
    var existing = key ? state.results[key] : null;
    if (existing) {
      // 確定済みが同着（orders 2本）なら同着欄を開いた状態で復元する（8/27 FB148）
      var ex = window.Keirin.normalizeOrders(
        existing.orders && existing.orders.length ? existing.orders : existing.order);
      $("res-order").value = (ex[0] || []).join(""); // §76 ハイフン無しの運用（9/28 Naoto）
      $("res-order2").value = ex.slice(1).map(function (o) { return o.join(""); }).join("\n");
      fitOrder2();
      setDeadHeatUI(ex.length > 1);
      payoutRows = (existing.payouts || []).map(function (p) {
        return { type: p.type, combo: p.combo.slice(), amount: p.amount };
      });
    } else {
      $("res-order").value = "";
      $("res-order2").value = "";
      fitOrder2();
      setDeadHeatUI(false);
      payoutRows = [];
    }
    unitInputs = {}; // 回収枚数はレースごと（別レースの枚数を持ち越さない・8/27 FB146）
    syncPayoutPresets();
    renderResultHint();
  }

  /** 払戻は3連単のみ扱う（買い目が3連単運用のため・8/4）。例外形式は「行を追加」で手動追加 */
  function keepPayouts(payouts) {
    return (payouts || []).filter(function (p) { return p.type === "3連単"; });
  }

  /** 着順から標準の払戻行を用意（入力済み金額は保持）。
      同着なら着順2本ぶん＝3連単の行が2本出る（公式の払戻も2本ある・8/27 FB148） */
  function syncPayoutPresets() {
    var orders = parseOrdersInput();
    if (orders) {
      // プリセット行は3連単のみ（買い目が3連単運用のため・8/4）。他形式は「行を追加」か自動取得で入る
      var want = {};
      window.Keirin.standardCombos(orders).forEach(function (sc) {
        if (sc.type !== "3連単") return;
        var label = window.Keirin.comboLabel(sc.type, sc.combo);
        want[label] = true;
        var exists = payoutRows.some(function (p) {
          return p.type === sc.type && window.Keirin.comboLabel(p.type, p.combo) === label;
        });
        if (!exists) payoutRows.push({ type: sc.type, combo: sc.combo, amount: 0 });
      });
      // 着順を打ち直した・同着を解除した時に、前の並びの空行が残らないよう掃除する（8/27 FB148）。
      // ⚠️金額を入れた行は消さない＝打った数字を勝手に捨てない。他式別（手動追加）にも触らない
      payoutRows = payoutRows.filter(function (p) {
        if (p.type !== "3連単" || p.amount > 0) return true;
        return !!want[window.Keirin.comboLabel(p.type, p.combo)];
      });
      autoFillPayouts();
      // 着順を打った＝払戻を埋めたい瞬間。手元のオッズが10秒より古ければ取り直す（締切前に取った値を使わない）
      var k = resultKey();
      if (k) ensureConOdds(k, Date.now() - (conOddsAt[k] || 0) > 10000);
    }
    renderPayoutRows();
    renderSettlePreview();
  }

  /* 払戻の自動記入（9/26 Naoto・要件定義§46）。3連単の払戻＝最終オッズ×100円（9/26 65レース照合）。
     ①公式の払戻（結果の自動取得）が来ていればそれ ②無ければ締切済みのオッズから。
     入れるのは「空欄で、人が触っていない行」と「前に自動で入れた行」だけ＝人が打った金額は上書きしない。
     同着は払戻がオッズと一致しない＝オッズからは入れない（公式だけ）。&oddspay=0 で止める */
  var ODDS_PAY = params.get("oddspay") !== "0";
  function autoFillPayouts() {
    if (!ODDS_PAY) return false;
    var key = resultKey(), orders = parseOrdersInput();
    if (!key || !orders) return false;
    var off = autoResults[key] ? keepPayouts(autoResults[key].payouts) : [];
    var o = (orders.length === 1 && conOddsEnd[key]) ? conOdds[key] : null;
    var changed = false;
    payoutRows.forEach(function (p) {
      if (p.type !== "3連単" || p.manual) return;
      if (p.amount > 0 && !p.src) return; // 確定済みから復元した金額・人が打った金額
      var label = window.Keirin.comboLabel(p.type, p.combo);
      var amt = 0, src = null;
      off.forEach(function (q) { if (window.Keirin.comboLabel(q.type, q.combo) === label) { amt = q.amount; src = "official"; } });
      if (!src && o && p.combo.length === 3 && o[p.combo.join("")] > 0) { amt = Math.round(o[p.combo.join("")] * 100); src = "odds"; }
      if (!src || (amt === p.amount && src === p.src)) return;
      p.amount = amt; p.src = src; changed = true;
    });
    return changed;
  }
  /** オッズ・公式結果が後から届いたとき：変わった時だけ描き直す（打っている枚数欄を無駄に作り直さない） */
  function refreshAutoPayouts() {
    if (autoFillPayouts()) { renderPayoutRows(); renderSettlePreview(); }
  }

  /** 払戻（100円あたり）→ 倍率の表示。1210→「12.1倍」／1200→「12.0倍」（小数1桁で桁をそろえる）。空・0は空欄 */
  function oddsText(amount) {
    var a = +amount || 0;
    if (a <= 0) return "";
    return (a / 100).toLocaleString("ja-JP", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + "倍";
  }

  function payoutSrcText(src) {
    return src === "odds" ? "最終オッズから自動" : src === "official" ? "公式の払戻" : "";
  }

  /** §72/§92/§94 金額の欄＝欄から離れたら（Enterでも）「2,000」を欄の上に重ねて右寄せ表示／入力中は左寄せ（console.css）。
      欄の値は数字のまま＝保存・計算・未保存判定は従来どおり。クリック（フォーカス）で重ねた表示を消して元の数字を編集。
      予想の投資額（.pf-invest）と結果入力の払戻（.pr-amount・9/29 Naoto「払戻も投資と同じに」）で共用 */
  function attachYenFmt(inp) {
    if (!inp) return;
    var lbl = inp.parentElement;
    var fmt = document.createElement("span");
    fmt.className = "pf-invfmt";
    lbl.classList.add("pf-invlbl");
    lbl.insertBefore(fmt, inp.nextSibling);
    var sync = function () {
      var v = +inp.value;
      var show = document.activeElement !== inp && v > 0;
      fmt.textContent = show ? v.toLocaleString("ja-JP") : "";
      fmt.style.display = show ? "" : "none";
      inp.classList.toggle("pf-inv-covered", show);
      if (show) { fmt.style.left = inp.offsetLeft + "px"; fmt.style.top = inp.offsetTop + "px"; fmt.style.width = inp.offsetWidth + "px"; fmt.style.height = inp.offsetHeight + "px"; }
    };
    fmt.addEventListener("mousedown", function (e) { e.preventDefault(); inp.focus(); });
    inp.addEventListener("focus", sync);
    inp.addEventListener("blur", sync);
    inp.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); inp.blur(); } });
    inp.addEventListener("input", function () { if (document.activeElement !== inp) sync(); });
    requestAnimationFrame(sync);
  }

  /* §130（10/8 Naoto）払戻は必ず10円単位（100円あたり）＝下一桁が0でない金額はありえない。
     10/8 静岡4R 2-1-7 が手で「5739」（公式5,740）と入り、もときの回収が59,398円になった。欄を赤枠＋エラー文・確定も止める。&paycheck=0 で旧 */
  var PAY_CHECK = params.get("paycheck") !== "0";
  function payBad(p) { return PAY_CHECK && p && p.amount > 0 && p.amount % 10 !== 0; }
  var PAY_BAD_MSG = "払戻は10円単位です（下一桁は0）";
  function renderPayoutRows() {
    var el = $("payout-rows");
    el.innerHTML = payoutRows.map(function (p, i) {
      return '<div class="payout-row">' +
        '<span class="pr-label">' + esc(p.type) + " " + esc(window.Keirin.comboLabel(p.type, p.combo)) + "</span>" +
        '<input type="number" class="inp pr-amount' + (payBad(p) ? " pf-missing" : "") + '" data-i="' + i + '" value="' + (p.amount || "") + '" placeholder="払戻">' +
        '<span class="pr-unit">円</span>' + // 8/27 FB146＝単位を明示（上下ボタンはCSSで非表示）
        // 9/25 Naoto「✕は出さず、1210と入れたら12.1倍と出して」＝行を消す✕は撤去。
        // 🔑打ち間違いの行は金額を空にすれば消したのと同じ＝確定は amount>0 の行しか使わない／
        //   3連単の空行は着順を打ち直すと syncPayoutPresets が掃除する
        '<span class="pr-odds" data-i="' + i + '">' + oddsText(p.amount) + "</span>" +
        // 自動で入れた金額の出どころ（§46）。人が打ち直したら消える
        '<span class="pr-src" data-i="' + i + '">' + payoutSrcText(p.src) + "</span>" +
        '<span class="pr-err" data-i="' + i + '">' + (payBad(p) ? PAY_BAD_MSG : "") + "</span></div>"; // §130
    }).join("");
    el.querySelectorAll(".pr-amount").forEach(function (inp) {
      inp.addEventListener("input", function () {
        var i = +inp.getAttribute("data-i");
        payoutRows[i].amount = +inp.value || 0;
        payoutRows[i].manual = true; // 人が触った行は以後自動で入れない（空にした＝消したのと同じ・も守る）
        payoutRows[i].src = null;
        var sr = el.querySelector('.pr-src[data-i="' + i + '"]');
        if (sr) sr.textContent = "";
        var od = el.querySelector('.pr-odds[data-i="' + i + '"]');
        if (od) od.textContent = oddsText(payoutRows[i].amount);
        var bad = payBad(payoutRows[i]); // §130 打った瞬間に赤枠＋エラー文
        inp.classList.toggle("pf-missing", bad);
        var er = el.querySelector('.pr-err[data-i="' + i + '"]');
        if (er) er.textContent = bad ? PAY_BAD_MSG : "";
        markResDirty();
        renderSettlePreview();
      });
      if (CON2) attachYenFmt(inp); // §94 入力中は左寄せ・確定でカンマ付き右寄せ（投資額と同じ）
    });
  }

  // 着順の手入力も「入力途中」として保護する（8/8 FB75。選手名・決まり手の欄は8/27 FB143で撤去）
  $("res-order").addEventListener("input", function () { markResDirty(); syncPayoutPresets(); });
  $("res-order2").addEventListener("input", function () { fitOrder2(); markResDirty(); syncPayoutPresets(); });

  /* 同着ボタン（8/27 FB148）。開くとき2本目が空なら「2着と3着を入れ替えた並び」を下書きする
     ＝2着同着（1着5・2着が2と3 → 5-2-3 と 5-3-2）ならそのまま使える。
     1着同着・3着同着は下書きを直して使う。⚠️下書きは当て推量なので、
     払戻欄に並ぶ2本のラベルが公式の払戻2本と一致しているかで必ず答え合わせすること */
  $("btn-deadheat").addEventListener("click", function () {
    setDeadHeatUI(!deadHeat);
    if (deadHeat) {
      if (!$("res-order2").value) {
        var a = parseOneOrder($("res-order").value);
        if (a && a.length === 3) $("res-order2").value = [a[0], a[2], a[1]].join("");
      }
    } else {
      $("res-order2").value = "";
    }
    fitOrder2();
    markResDirty();
    syncPayoutPresets();
  });

  /* §77（9/28 Naoto「2車複・2車単の例が適切じゃない」）買目欄の例を式別に合わせる（旧＝式別に関係なく「1-9-2」）。ハイフン無しの運用 */
  function payoutAddHint() { $("payout-add-combo").placeholder = "買い目 " + ($("payout-add-type").value.charAt(0) === "3" ? "123" : "12"); }
  $("payout-add-type").addEventListener("change", payoutAddHint);
  payoutAddHint();
  $("btn-payout-add").addEventListener("click", function () {
    var type = $("payout-add-type").value;
    var comboRaw = window.Keirin.normalize($("payout-add-combo").value).replace(/[^0-9]/g, "");
    var combo = comboRaw.split("").map(Number).filter(function (n) { return n >= 1 && n <= 9; });
    var need = type.charAt(0) === "3" ? 3 : 2; // §77 3連複＝3車／2車単・2車複・ワイド＝2車（多く打っても先頭から必要数だけ）
    if (combo.length < need) return;
    payoutRows.push({ type: type, combo: combo.slice(0, need), amount: 0 });
    $("payout-add-combo").value = "";
    renderPayoutRows();
  });

  /** 回収枚数の入力キー（配信者×的中買目） */
  function unitKey(racerId, hit) { return racerId + "|" + hit.type + " " + hit.comboLabel; }

  /** その配信者の回収額＝Σ（払戻100円あたり × 枚数）。8/27 FB146で実額手入力から移行 */
  function refundOf(racerId, hits) {
    var sum = 0;
    (hits || []).forEach(function (h) {
      if (h.amount > 0) sum += h.amount * (unitInputs[unitKey(racerId, h)] || 0);
    });
    return sum;
  }

  /* 旧データ（枚数が無く回収額だけ入っている確定済みレース）を枚数に読み替える。
     ①確定時に併記した refundUnits があればそれ ②無ければ 回収額÷払戻 が割り切れる時だけ換算
     （割り切れない＝端数のある手入力は換算せず0枚＝確定時に「回収枚数が未入力」で止まる＝黙って0円にしない） */
  function seedUnitsFromSaved(key, racerId, hits) {
    var saved = key ? state.results[key] : null;
    if (!saved) return;
    var units = (saved.refundUnits || {})[racerId];
    var money = (saved.refunds || {})[racerId] || 0;
    var moneyHits = (hits || []).filter(function (h) { return h.amount > 0; });
    moneyHits.forEach(function (h) {
      var uk = unitKey(racerId, h);
      if (unitInputs[uk] !== undefined) return;
      var hk = h.type + " " + h.comboLabel;
      if (units && units[hk] != null) { unitInputs[uk] = units[hk]; return; }
      if (moneyHits.length === 1 && money > 0 && h.amount > 0 && money % h.amount === 0) unitInputs[uk] = money / h.amount;
    });
  }

  /** §121（10/3）結果入力で回収を扱う人＝今の席の人＋そのレースに予想（買目か投資）を入れた人＋すでに回収が入っている人。
      旧＝今の席の人だけ（state.racers）＝昼の人のレースを夜に直すと昼の人の回収欄が出ず、確定し直すとその人の回収が消えた。
      席にいない人は名簿（roster）から名前・色を引く（id＝名前） */
  function resRacers(key) {
    var out = state.racers.slice(), ids = {};
    out.forEach(function (rc) { ids[rc.id] = true; });
    if (!RESPICK_ALL || !key) return out;
    var br = (state.preds[key] || {}).byRacer || {};
    var rf = (state.results[key] && state.results[key].refunds) || {};
    Object.keys(br).filter(function (id) { var e = br[id] || {}; return !!(e.text || e.investInput > 0); })
      .concat(Object.keys(rf)).forEach(function (id) {
        if (ids[id]) return;
        ids[id] = true;
        var ro = (state.roster || []).filter(function (r) { return r.name === id; })[0];
        out.push({ id: id, name: id, color: ro ? ro.color : "" });
      });
    return out;
  }

  function renderSettlePreview() {
    var key = resultKey(); // 結果フォームと同じレースを見る（固定中はそのレース・FB96）
    var el = $("settle-preview");
    var orders = parseOrdersInput();
    if (!key || !orders) { el.innerHTML = '<span class="miss">着順を入力すると的中・回収のプレビューが出ます</span>'; return; }
    var payouts = payoutRows.filter(function (p) { return p.amount > 0; });
    // 同着は「何通りで判定しているか」を必ず見せる＝入れ間違いに気づけるように（8/27 FB148）
    var head = orders.length > 1
      ? '<div class="dh-badge">⚖ 同着：' + orders.map(function (o) { return esc(o.join("-")); }).join(" ／ ") +
        " の" + orders.length + "通りで判定しています</div>"
      : "";
    el.innerHTML = head + resRacers(key).map(function (rc) {
      var rp = window.Derive.resolvePred(state, key, rc.id);
      var s = window.Keirin.settle(rp.parsed, 0, orders, payouts);
      /* 9/25 Naoto「的中情報に俺たち目の記載は不要」＝俺たち目の🎯表示は撤去（買目側の🎯で足りる・同じ目が2回並んでいた）。
         名前はメンバーカラーの字（9/25）＝予想入力の見出しと同じ色 */
      var oreHtml = "";
      var mcN = window.Derive.colorOf(rc.color);
      // §95追補（9/29 Naoto「縦がずれてる」＝2人の行で入力欄の列がそろっていない）＝名前を固定幅の欄にして「：」も中に入れる（console.css .sp-name）
      var nm = '<b class="sp-name"' + (mcN ? ' style="color:' + mcText(mcN) + '"' : "") + ">" + esc(rc.name) + "：</b>";
      if (!rp.points) return "<div>" + nm + "予想なし</div>";
      if (!s.hits.length) return "<div>" + nm + '<span class="miss">不的中</span>（投資 ' + fmtYen(rp.invest) + "）</div>";
      seedUnitsFromSaved(key, rc.id, s.hits);
      var moneyHits = s.hits.filter(function (h) { return h.amount > 0; });
      // 的中買目ごとに「何枚買ったか」を入れてもらう（複数式別が当たった時も取り違えない）。
      // 通常＝的中1点なので「回収 [枚] 枚 ＝ ¥○○」の1行に収まる。金額はupdateRefundYen()が入れる
      var unitHtml = moneyHits.map(function (h) {
        var n = unitInputs[unitKey(rc.id, h)] || 0;
        return '<span class="sp-unit">' +
          (moneyHits.length > 1 ? esc(h.type + " " + h.comboLabel) + " " : "") + "回収 " +
          '<input type="number" min="0" step="1" class="inp sp-refund" data-pay="' + h.amount +
          '" data-uk="' + esc(unitKey(rc.id, h)) + '" value="' + (n > 0 ? n : "") + '" placeholder="枚数">枚' +
          // 9/25 Naoto「回収枚数も投資と同じく −／＋ に」＝1枚ずつ（同日「1枚ずつの増減に」で10枚→1枚）。手打ちも可
          '<button type="button" class="btn pf-invstep sp-unitstep" data-d="-1" data-tip="1枚減らす">−</button>' +
          '<button type="button" class="btn pf-invstep sp-unitstep" data-d="1" data-tip="1枚増やす">＋</button>' +
          '<b class="sp-yen"></b></span>';
      }).join("　");
      return '<div class="sp-racer">' + nm + s.hits.map(function (h) {
        if (!h.amount) return '<span class="manche">🎯 ' + h.type + " " + h.comboLabel + " 払戻未入力</span>";
        return '<span class="' + (h.manche ? "manche" : "hit") + '">🎯 ' + h.type + " " + h.comboLabel + " " + window.Keirin.multFmt(h.mult) + "倍</span>";
      }).join(" ") + oreHtml + "　" + unitHtml + '<b class="sp-total"></b></div>';
    }).join("");
    el.querySelectorAll(".sp-refund").forEach(function (inp) {
      inp.addEventListener("input", function () {
        unitInputs[inp.getAttribute("data-uk")] = Math.max(0, Math.floor(+inp.value || 0));
        markResDirty();
        updateRefundYen(); // ⚠️ここで再描画しない＝打っている最中に入力欄が作り直されるとカーソルが飛ぶ（FB75）
      });
    });
    // −／＋（9/25）：値を入れて input を発火＝手打ちと同じ経路（unitInputs・未確定表示・金額）に乗せる。0以下は空欄
    el.querySelectorAll(".sp-unitstep").forEach(function (b) {
      b.addEventListener("click", function () {
        var inp = b.parentNode.querySelector(".sp-refund");
        var nv = Math.max(0, Math.floor(+inp.value || 0) + (+b.getAttribute("data-d")));
        inp.value = nv > 0 ? String(nv) : "";
        inp.dispatchEvent(new Event("input", { bubbles: true }));
      });
    });
    updateRefundYen();
  }

  /** 「＝ ¥○○」と合計だけを書き換える（入力欄には触らない＝フォーカス・カーソルを守る） */
  function updateRefundYen() {
    var el = $("settle-preview");
    if (!el) return;
    el.querySelectorAll(".sp-racer").forEach(function (row) {
      var total = 0, n = 0;
      row.querySelectorAll(".sp-unit").forEach(function (sp) {
        var inp = sp.querySelector(".sp-refund");
        var yen = sp.querySelector(".sp-yen");
        if (!inp || !yen) return;
        var pay = +inp.getAttribute("data-pay") || 0;
        var units = Math.max(0, Math.floor(+inp.value || 0));
        yen.textContent = (units > 0 && pay > 0) ? " ＝ " + fmtYen(pay * units) : "";
        total += pay * units;
        n++;
      });
      var tot = row.querySelector(".sp-total");
      if (tot) tot.textContent = (n > 1 && total > 0) ? "　計 " + fmtYen(total) : "";
    });
  }

  $("btn-settle").addEventListener("click", function () {
    var key = resultKey(); // フォームに出ているレースを確定する（固定中でも取り違えない・FB96）
    if (!key) return;
    var orders = parseOrdersInput(); // 同着なら2本（8/27 FB148）
    if (!orders) { $("settle-preview").innerHTML = '<span class="manche">着順が読めません（例：123）</span>'; return; }
    if (deadHeat && orders.length < 2) {
      $("settle-preview").innerHTML = '<span class="manche">⚖ 同着モードですが、他の着順が読めません（例：132／複数あるときは1行に1つ）　→ 解除するなら「同着（解除）」を押してください</span>';
      return;
    }
    // §130 10円単位でない払戻があれば確定させない（ありえない金額＝打ち間違い）
    var badPays = payoutRows.filter(payBad);
    if (badPays.length) {
      $("settle-preview").innerHTML = '<span class="manche">⚠ ' + PAY_BAD_MSG + "：" + badPays.map(function (p) {
        return esc(p.type + " " + window.Keirin.comboLabel(p.type, p.combo)) + " " + p.amount.toLocaleString("ja-JP") + "円";
      }).join(" ／ ") + "　→ 直してから確定してください</span>";
      var bi = $("payout-rows") && $("payout-rows").querySelector(".pr-amount.pf-missing");
      if (bi) bi.focus();
      return;
    }
    // 的中しているのに払戻が未入力なら確定させない（0倍の的中速報が画面に載る事故防止）
    var validPayouts = payoutRows.filter(function (p) { return p.amount > 0; });
    var missing = [];
    var missingRefund = [];
    var settleRacers = resRacers(key); // §121 席にいない人の回収も扱う（確定し直しで消さない）
    settleRacers.forEach(function (rc) {
      var rp = window.Derive.resolvePred(state, key, rc.id);
      var s = window.Keirin.settle(rp.parsed, 0, orders, validPayouts);
      s.hits.forEach(function (h) {
        var label = h.type + " " + h.comboLabel;
        if (!h.amount && missing.indexOf(label) < 0) missing.push(label);
      });
      // 俺たち目の的中も払戻必須（0倍でティッカーに載る事故防止）
      if (rp.entry.oreTachi) {
        var op = window.Keirin.parsePrediction(window.Keirin.oreNormalize(rp.entry.oreTachi), "3連単", (state.preds[key] || {}).cars || 9, window.Derive.absentOf(state, key));
        window.Keirin.settle(op, 0, orders, validPayouts).hits.forEach(function (h) {
          var label = h.type + " " + h.comboLabel + "（俺たち目）";
          if (!h.amount && missing.indexOf(label) < 0) missing.push(label);
        });
      }
      // 投資額が入っている予想が的中したのに回収枚数未入力→確定不可（回収¥0が画面に載る事故防止）
      if (s.hits.length && rp.invest > 0 && !(refundOf(rc.id, s.hits) > 0)) missingRefund.push(rc.name);
    });
    if (missing.length) {
      $("settle-preview").innerHTML = '<span class="manche">⚠ 的中買目の払戻が未入力：' + missing.map(esc).join(" / ") +
        "　→ 上の払戻欄に入力すると倍率を計算して確定できます</span>";
      return;
    }
    if (missingRefund.length) {
      renderSettlePreview();
      $("settle-preview").insertAdjacentHTML("beforeend",
        '<div class="manche">⚠ 回収枚数が未入力：' + missingRefund.map(esc).join(" / ") +
        "　→ 的中した買い目を何枚買ったかを入力してください（1枚＝100円）</div>");
      return;
    }
    // 回収額＝払戻×枚数の自動計算（8/27 FB146）。stateには従来どおり「額」を保存し、
    // 枚数は再編集用に refundUnits へ併記する（derive・オーバーレイは無改修のまま）
    var refunds = {}, refundUnits = {};
    settleRacers.forEach(function (rc) {
      var rp = window.Derive.resolvePred(state, key, rc.id);
      var hits = window.Keirin.settle(rp.parsed, 0, orders, validPayouts).hits;
      var sum = refundOf(rc.id, hits);
      if (sum > 0) refunds[rc.id] = sum;
      hits.forEach(function (h) {
        var n = unitInputs[unitKey(rc.id, h)] || 0;
        if (h.amount > 0 && n > 0) {
          if (!refundUnits[rc.id]) refundUnits[rc.id] = {};
          refundUnits[rc.id][h.type + " " + h.comboLabel] = n;
        }
      });
    });
    // 選手名・決まり手はコンソールで入力しない（8/27 FB143）＝DOMではなく自動取得／既存stateから
    // 引き継ぐ（空で上書きすると的中演出が名前を失う）。判定はderive.jsの純関数
    var meta = window.Derive.carryResultMeta(autoResults[key], state.results[key], orders[0]);
    var rec = {
      order: orders[0], // 従来どおり1本＝表示・的中演出（選手リスペクト）はこれを見る
      names: meta.names,
      kimarite: meta.kimarite,
      // 自動記入の印（src・manual）は画面だけのもの＝stateには従来の3項目だけ保存
      payouts: payoutRows.filter(function (p) { return p.amount > 0; })
        .map(function (p) { return { type: p.type, combo: p.combo.slice(), amount: p.amount }; }),
      refunds: refunds,
      refundUnits: refundUnits,
      settledAt: new Date().toISOString(),
    };
    // §58 最初に確定した時刻＝②の放送のレースが次へ移る「確定＋2分」はこれで数える（入れ直しで②が前のレースへ戻らない）
    rec.firstAt = (state.results[key] && (state.results[key].firstAt || state.results[key].settledAt)) || rec.settledAt;
    // 同着のときだけ着順2本を持つ（8/27 FB148）。旧データ・通常レースは order だけのまま＝読み手は無改修
    if (orders.length > 1) rec.orders = orders.map(function (o) { return o.slice(); });
    state.results[key] = rec;
    // ⚠️結果シーン（overlay.htmlのscene-result）は8/12の③レース展開新設で運用終了＝OBSに面が無い。
    // resultViewの更新はマークアップが残っているための保険（?scene=resultで直接開いた時だけ効く）
    state.resultView = key;
    resDirty = false;       // 確定できた＝以後はstateの値が正（8/8 FB75）
    resPin = null;          // §58 手で選び直した結果入力のレースは確定したら放送のレースへ戻す
    save();
    renderHitAdmin();
    renderSettlePreview();
  });

  /* 結果ページの貼り付け解析（7/29〜の実験機能）は8/27 FB144で撤去（Naoto「いらない」）。
     結果はkeirin.jpからの自動取得が主経路になり、手入力も着順＋払戻だけで足りるため */

  /* ---------- 的中速報管理 ---------- */
  function renderHitAdmin() {
    var derived = window.Derive.day(state);
    var cnt = $("hit-count");
    if (cnt) cnt.textContent = derived.hits.length ? "本日 " + derived.hits.length + "件" : "";
    $("hit-admin").innerHTML = derived.hits.map(function (h) {
      return '<li class="' + (h.manche ? "manche" : "") + '">' +
        '<span class="ha-name">' + esc(h.racerName) + "</span>" +
        "<span>" + esc(h.place) + " " + esc(h.type) + "</span>" +
        '<span class="ha-mult">' + window.Keirin.multFmt(h.mult) + "倍</span>" +
        '<button class="ha-del" data-id="' + esc(h.id) + '" data-auto="' + (h.auto ? 1 : 0) + '">非表示</button></li>';
    }).join("") || '<li><span class="hint">本日の的中はまだありません</span></li>';
    $("hit-admin").querySelectorAll(".ha-del").forEach(function (b) {
      b.addEventListener("click", function () {
        var id = b.getAttribute("data-id");
        if (b.getAttribute("data-auto") === "1") {
          if (state.hitsHidden.indexOf(id) < 0) state.hitsHidden.push(id);
        } else {
          var idx = +id.replace("manual-", "");
          state.hitsManual.splice(idx, 1);
        }
        save();
        renderHitAdmin();
      });
    });
    // 手動追加のセレクト
    $("hit-add-racer").innerHTML = state.racers.map(function (rc) {
      return "<option>" + esc(rc.name) + "</option>";
    }).join("");
  }

  $("btn-hit-add").addEventListener("click", function () {
    var mult = +$("hit-add-mult").value;
    var place = $("hit-add-place").value.trim();
    if (!place || !(mult > 0)) return;
    state.hitsManual.push({
      racerName: $("hit-add-racer").value,
      place: place,
      mult: mult,
      at: new Date().toISOString(),
    });
    $("hit-add-place").value = "";
    $("hit-add-mult").value = "";
    save();
    renderHitAdmin();
  });

  /* ---------- note勝負レース（9/25 Naoto＝自由記述→クリック式） ----------
     本日の配信者ごとに「名前（メンバーカラー）→本日の場→レース番号のチップ」を並べ、押すとメンバーカラーで塗る。
     🔑保存先は従来どおり state.noteRaces の文章＝「えーす 別府3・6レース」を1行＝1商品で生成する。
       配信画面のバナー（overlay.js renderVenueTabs）と予想入力のnoteチェック既定ON（isNoteRaceDefault）は無改修で読める。
     🔑1商品の単位＝**場ごと**（9/25 Naoto選択）＝同じ人・同じ場で選んだレースは1行にまとまる
       （バナーはその行の最後のレースの次のレースが発走したら行ごと消す＝従来の仕様のまま）。
     ⚠️今の席にいない人の行・この形で読めない行（メモ・複数場の1行など）は**消さずにそのまま残す**
       ＝昼の人が入れた行は夜の人が操作しても消えない。並びは「残した行→今の配信者の行」。
     押した瞬間に保存（本日設定の「設定を保存」は読まない） */
  /* ---------- §184 note勝負レースの登録が「場の消し直し」で落ちないようにする（11/2 Naoto） ----------
     11/1 夜、画面ずれ（§183）の対応で配信者が本日の場を全部消して入れ直したあと、西武園7Rの note 登録（2人分）が落ちていた。
     データ上は、場を消しても state.noteRaces の行（noteParse の keep に残る）も予想の isNote も消えない作りだが、
     入れ直したあとの操作で落ちたとみられる（操作の記録が無く特定できない）。対策は2つ：
       ① 場を足した（入れ直した）瞬間に、その場の note 登録（本日設定の行）に載っているレースの予想へ isNote=true を
          付け直す（本日設定が正）。予想カードの✓と OBS の🔥が「残っている」と見える＝押し直す動機をなくす。
          器が無ければ note チップの ON と同じ形で空の器を作る（買目は空のまま＝投資・点数・的中計算は text/investInput しか見ない）
       ② note 登録が変わるたび「経路・誰の・どの場・何R・ON/OFF・時刻」を state.noteLog に直近 NOTE_LOG_MAX 件だけ残す
          （配信者には見せない。次に同じことが起きたとき GET ?action=state で原因を追える）
     確認ダイアログは入れない（Naoto「外すときだけ一言はいらない」） */
  var NOTE_LOG_MAX = 20;
  /** by＝"chip"（チップの押下）／"del"（ほかの行の✕・who は消した行の文章）／"sync"（①の付け直し） */
  function noteLog(by, who, v, r, on) {
    if (!state) return;
    var log = Array.isArray(state.noteLog) ? state.noteLog : [];
    log.push({ t: new Date().toISOString(), by: by, who: String(who || ""), v: String(v || ""), r: +r || 0, on: !!on });
    while (log.length > NOTE_LOG_MAX) log.shift();
    state.noteLog = log;
  }
  /** 足した場 names について、本日設定の note 登録どおりに予想の isNote を付け直す（保存は呼び出し側）。付け直した件数を返す */
  function noteResyncVenues(names) {
    if (!state || !names || !names.length) return 0;
    var pr = noteParse();
    var n = 0;
    (state.racers || []).forEach(function (rc) {
      var m = pr.model[rc.name] || {};
      names.forEach(function (vn) {
        Object.keys(m[vn] || {}).forEach(function (r) {
          var rk = window.Derive.raceKey(vn, +r);
          var ent = (((state.preds || {})[rk] || {}).byRacer || {})[rc.id];
          if (!ent) {
            ent = ensurePredEntry(rk, rc.id);
            state.preds[rk].cars = autoCars(rk);
          }
          if (ent.isNote) return;
          ent.isNote = true;
          var dd = predDrafts[draftKey(rk, rc.id)];
          if (dd) dd.note = true;
          noteLog("sync", rc.name, vn, +r, true);
          n++;
        });
      });
    });
    return n;
  }

  function noteParse() {
    var roster = (state.roster || []).filter(function (r) { return r && r.name; });
    var cur = {};
    (state.racers || []).forEach(function (rc) { cur[rc.name] = rc; });
    var venues = (state.venues || []).map(function (v) { return v.name; });
    var sorted = venues.slice().sort(function (a, b) { return b.length - a.length; });
    var model = {}, keep = [];
    String(state.noteRaces || "").split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean).forEach(function (l) {
      var hit = window.Derive.matchRacer(l, roster);
      if (!hit || !cur[hit.name]) { keep.push(l); return; }
      var rest = window.Derive.stripName(l, hit.name).trim();
      var venue = null;
      for (var i = 0; i < sorted.length; i++) { if (rest.indexOf(sorted[i]) === 0) { venue = sorted[i]; break; } }
      if (!venue) { keep.push(l); return; }
      var half = rest.slice(venue.length)
        .replace(/[０-９]/g, function (c) { return String("０１２３４５６７８９".indexOf(c)); })
        .split("レース").join(" ");
      if (!/^[\s0-9rRｒＲ・.．,，、]*$/.test(half) || !/\d/.test(half)) { keep.push(l); return; }
      var m = model[hit.name] || (model[hit.name] = {});
      var set = m[venue] || (m[venue] = {});
      (half.match(/\d+/g) || []).forEach(function (n) { set[+n] = 1; });
    });
    return { model: model, keep: keep };
  }
  /** 消した勝負レースの行「名前 場N・Mレース」に当たる予想の isNote を外す（読めない行・名簿にいない名前は何もしない）。
      ⚠️席にいない人の行も対象＝ここで外さないと、予想の器に isNote=true だけが残り続ける（9/25 テスト環境で実際に残っていた） */
  function noteUnsetLine(line) {
    if (!line) return;
    var roster = (state.roster || []).filter(function (r) { return r && r.name; });
    var hit = window.Derive.matchRacer(line, roster);
    if (!hit) return;
    var rest = window.Derive.stripName(line, hit.name).trim();
    var names = [];
    (state.venues || []).forEach(function (v) { names.push(v.name); });
    if (timetable) (timetable.venues || []).forEach(function (tv) { if (names.indexOf(tv.name) < 0) names.push(tv.name); });
    names.sort(function (a, b) { return b.length - a.length; });
    var venue = null;
    for (var i = 0; i < names.length; i++) { if (rest.indexOf(names[i]) === 0) { venue = names[i]; break; } }
    if (!venue) return;
    var half = rest.slice(venue.length)
      .replace(/[０-９]/g, function (c) { return String("０１２３４５６７８９".indexOf(c)); })
      .split("レース").join(" ");
    (half.match(/\d+/g) || []).forEach(function (n) {
      var ent = (((state.preds || {})[window.Derive.raceKey(venue, +n)] || {}).byRacer || {})[hit.name];
      if (ent) ent.isNote = false;
    });
  }
  function noteBuild(parsed) {
    var lines = parsed.keep.slice();
    (state.racers || []).forEach(function (rc) {
      var m = parsed.model[rc.name] || {};
      (state.venues || []).forEach(function (v) {
        var nums = Object.keys(m[v.name] || {}).map(Number).sort(function (a, b) { return a - b; });
        if (nums.length) lines.push(rc.name + " " + v.name + nums.join("・") + "レース");
      });
    });
    return lines.join("\n");
  }
  function renderNotePick() {
    var el = $("note-pick");
    if (!el || !state) return;
    if (!state.racers.length || !state.venues.length) {
      el.innerHTML = '<div class="hint">配信者と本日の場を選ぶと、ここにレースが出ます</div>';
      return;
    }
    var parsed = noteParse();
    var now = nowSec();
    /* §62 ほかの行のうち、本日の場に無い場（時刻表の場）の行は出さない（9/28 Naoto「表示されてる場ベースでまとめて消していい」＝
       本日の場の自動で外れた場の行がここへ落ちてくるため）。データ（state.noteRaces）は消さない */
    var inToday = function (name) { return state.venues.some(function (v) { return v.name === name; }); };
    var keepShown = [];
    parsed.keep.forEach(function (l, i) {
      if (CON2 && timetable && (timetable.venues || []).some(function (tv) { return l.indexOf(tv.name) >= 0 && !inToday(tv.name); })) return;
      keepShown.push(i);
    });
    el.innerHTML = state.racers.map(function (rc) {
      var mc = window.Derive.colorOf(rc.color);
      var m = parsed.model[rc.name] || {};
      return '<div class="np-person"' + (mc ? ' style="--mc:' + mc + '"' : "") + ">" + // §69 囲みのメンバーカラー（CSS html.con2 だけ使う）

        '<div class="np-name"' + (mc ? ' style="color:' + mcText(mc) + '"' : "") + ">" + esc(rc.name) + "</div>" +
        state.venues.map(function (v) {
          var set = m[v.name] || {};
          var races = venueRaces(v.name); // 発走済みのRも残して薄く（9/28 Naoto「終わったレースも今まで通り残していい」）
          return '<div class="np-venue"><span class="np-vname">' + esc(v.name) + kubunMarkHtml(v.name) + "</span>" +
            '<div class="np-races">' +
            (races.length ? races.map(function (r) {
              var on = !!set[r.no];
              var st = timeToSec(r.start);
              var done = st !== null && st + 120 <= now; // 発走済み＝薄く（押せる）
              return '<button type="button" class="np-rc' + (on ? " on" : "") + (done ? " done" : "") + '"' +
                ' data-n="' + esc(rc.name) + '" data-v="' + esc(v.name) + '" data-r="' + r.no + '"' +
                (on && mc ? ' style="background:' + mc + ';border-color:' + mc + '"' : "") + ">" + r.no + "R</button>";
            }).join("") : '<span class="hint">レース未取得</span>') +
            "</div></div>";
        }).join("") +
        "</div>";
    }).join("") +
      // 残している行（今の席にいない人の行・読めない行）＝そのまま残す。✕で消せる（今は自由記述が無いので消す手段をここに置く）
      (keepShown.length ? '<div class="np-keep"><div class="lbl">ほかの行（今の配信者以外・そのまま残しています）</div>' +
        parsed.keep.map(function (l, i) {
          if (keepShown.indexOf(i) < 0) return "";
          return '<span class="np-kline">' + esc(l) + '<button type="button" class="np-kdel" data-k="' + i + '" title="この行を消す">✕</button></span>';
        }).join("") + "</div>" : "");
    el.querySelectorAll(".np-rc").forEach(function (b) {
      b.addEventListener("click", function () {
        var pr = noteParse();
        var n = b.getAttribute("data-n"), v = b.getAttribute("data-v"), r = +b.getAttribute("data-r");
        var m = pr.model[n] || (pr.model[n] = {});
        var set = m[v] || (m[v] = {});
        if (set[r]) delete set[r]; else set[r] = 1;
        state.noteRaces = noteBuild(pr);
        noteLog("chip", n, v, r, !!set[r]);
        /* 予想入力のnote予想チェックと連動（9/25 Naoto「押したのにチェックが付かない」）。
           ⚠️勝負レース照合の既定ON（isNoteRaceDefault）は「保存値も下書きも無い新規カード」にしか効かない。
             下書きは描画のたびに全カード分できる＝一度表示された予想には効かなかった。
             → 押した瞬間に、その人・そのレースの保存値と下書きのチェックを直接そろえる（外したら外す） */
        var on = !!set[r];
        var who = (state.racers || []).filter(function (x) { return x.name === n; })[0];
        if (who) {
          var rk = window.Derive.raceKey(v, r);
          var ent = (((state.preds || {})[rk] || {}).byRacer || {})[who.id];
          /* 9/25 Naoto「コンソールはチェックが付くのにOBSが勝負レース判定されていない」＝
             OBSの🔥（レースラベル）は**保存済みの予想の isNote だけ**を見る（overlay.js resolvePred）。
             まだ保存していない予想は下書きにしかチェックが無く、OBSには届いていなかった。
             → 選んだ瞬間に予想の器を作って isNote だけ保存する（買目は空のまま＝本番にも同じ形の空エントリが普通にある。
               投資・点数・的中計算は text/investInput しか見ないので影響なし）。外したときは器があれば false にするだけ */
          if (!ent && on) {
            ent = ensurePredEntry(rk, who.id);
            state.preds[rk].cars = autoCars(rk);
          }
          if (ent) ent.isNote = on;
          var dd = predDrafts[draftKey(rk, who.id)];
          if (dd) dd.note = on;
        }
        save();
        renderAll();
      });
    });
    el.querySelectorAll(".np-kdel").forEach(function (b) {
      b.addEventListener("click", function () {
        var pr = noteParse();
        var gone = pr.keep.splice(+b.getAttribute("data-k"), 1)[0];
        noteUnsetLine(gone); // 9/25＝行を消しても予想の「noteあり」が残っていた（席にいない人の分）
        noteLog("del", gone, "", 0, false);
        state.noteRaces = noteBuild(pr);
        save();
        renderAll();
      });
    });
  }

  /* ---------- 本日設定 ---------- */
  /** 本日の場を names に置き換える（手の操作と §61 の自動で共用）。保存は呼び出し側 */
  function applyVenueNames(names) {
    var curName = activeVenueName();
    /* §184 足した（入れ直した）場を控える＝下で note 登録を予想へ付け直す */
    var before = (state.venues || []).map(function (v) { return v.name; });
    state.venues = names.map(function (x) { return { name: x }; });
    // 操作中の場は場名で引き継ぐ（外した場が操作中なら先頭へ）→開催の早い順に並べ直す（9/26）
    state.activeVenue = Math.max(0, names.indexOf(curName));
    sortVenuesHeld();
    state.venues.forEach(function (v) {
      if (!state.currentRace[v.name]) {
        var next = nextRaceOf(v.name);
        if (next) state.currentRace[v.name] = next.no;
      }
      // グレードはタイムテーブルの自動取得値をプリセット（手で上書き可）
      if (!state.grade[v.name]) {
        var tv = (timetable && timetable.venues || []).filter(function (x) { return x.name === v.name; })[0];
        if (tv && tv.grade) state.grade[v.name] = tv.grade;
      }
    });
    /* §184 足した場の note 登録（本日設定）どおりに予想の isNote を付け直す（保存は呼び出し側） */
    noteResyncVenues(names.filter(function (x) { return before.indexOf(x) < 0; }));
  }

  /* 🧪§61（9/28 Naoto）本日の場を時刻表で自動に＝1R発走の60分前に足す・最終レースの確定＋10分（確定なしは発走＋30分）で外す・最大4場
     （あふれた場は空きが出たら入る＝今の運用「ナイターは昼の場が終わってから足す」）。判定は derive.autoVenues。
     人が外した場は state.venueOff = {date, names} に覚えて自動では戻さない（その日だけ・足し直せば解除）。
     テスト（?gas=）だけ既定ON（&autovenue=1／0）。書込キーのあるコンソールが保存する（複数あっても同じ式＝同じ結果） */
  var AUTOVENUE = params.get("autovenue") !== "0"; // ✅9/28 本番既定ON
  if (AUTOVENUE) (function () { // §72 本日の場の注意書き（9/28 Naoto「自動で追加・削除する設定になってる旨を記載」）
    var vp = document.getElementById("venue-pick");
    if (!vp) return;
    var h = document.createElement("div");
    h.className = "hint venue-auto-hint";
    h.textContent = "※本日の場は時刻表に合わせて自動で追加・削除されます（1R発走の40分前に追加／最終レースの結果確定から10分後に削除・同時に最大4場）。手で外した場は、その日は自動では戻りません。終わったあとに手で足し直した場は、手で外すまで残ります（過去のレースの投資額などを直す用）。";
    vp.after(h);
  })();
  /* 🆕11/21 人が足した場の時刻＝state.venueAdd = {date, at:{場名: 0時からの秒}}。derive.autoVenues の opt.addedAt
     終わったあとに足した場は、その日は自動で外さない（えーす 11/19 静岡7R＝足しても30秒以内に外れて投資額を直せなかった） */
  function venueAddedAt() {
    var o = state && state.venueAdd;
    return o && o.date === state.date && o.at && typeof o.at === "object" ? o.at : {};
  }
  function markVenueAdded(name, on) {
    var at = {}, cur = venueAddedAt();
    Object.keys(cur).forEach(function (k) { if (k !== name) at[k] = cur[k]; });
    if (on) at[name] = nowSec();
    state.venueAdd = { date: state.date, at: at };
  }
  function venueOffNames() {
    var o = state && state.venueOff;
    return o && o.date === state.date && Array.isArray(o.names) ? o.names.slice() : [];
  }
  function markVenueOff(name, off) {
    var names = venueOffNames().filter(function (x) { return x !== name; });
    if (off) names.push(name);
    state.venueOff = { date: state.date, names: names };
  }
  function autoVenueTick() {
    if (!AUTOVENUE || !stateLoaded || !state || !timetable) return;
    if (state.date !== todayStr() || (timetable.date && timetable.date !== state.date)) return; // 前日のデータ・前日の時刻表では動かさない
    var tt = (timetable.venues || []).map(function (v) {
      return { name: v.name, races: (v.races || []).map(function (r) { return { no: +r.no, startSec: timeToSec(r.start) }; }) };
    });
    var cur = state.venues.map(function (v) { return v.name; });
    var next = window.Derive.autoVenues(tt, cur, venueOffNames(), settleSecOf, nowSec(), { addedAt: venueAddedAt() });
    if (next.join("|") === cur.join("|")) return;
    applyVenueNames(next);
    ensureTalkRaces();
    save();
    renderAll();
  }

  function renderSettings() {
    var el = $("venue-pick");
    var names = timetable ? (timetable.venues || []).map(function (v) { return v.name; }) : [];
    var selected = state.venues.map(function (v) { return v.name; });
    el.innerHTML = names.length
      ? names.map(function (n) {
          return '<button class="vp' + kubunColorCls(n) + (selected.indexOf(n) >= 0 ? " sel" : "") + '" data-n="' + esc(n) + '">' + esc(n) + kubunMarkHtml(n) + "</button>";
        }).join("")
      : '<div class="hint">タイムテーブル読込中（または本日の開催なし）</div>';
    el.querySelectorAll(".vp").forEach(function (b) {
      b.addEventListener("click", function () {
        var n = b.getAttribute("data-n");
        var i = selected.indexOf(n);
        if (i >= 0) selected.splice(i, 1);
        else { if (selected.length >= 4) { var pushed = selected.shift(); if (AUTOVENUE) markVenueAdded(pushed, false); } selected.push(n); } // 最大4場（モーニング→昼の並走帯対応）
        if (AUTOVENUE) markVenueOff(n, i >= 0); // §61 人が外した場は自動で戻さない・足したら解除
        if (AUTOVENUE) markVenueAdded(n, i < 0); // 🆕11/21 足した時刻を控える（終わったあとに足した場は自動で外さない）・外したら消す
        applyVenueNames(selected);
        saveSettings(); // 押した瞬間に保存（9/26 Naoto・旧＝「設定を保存」かほかの操作の保存に便乗するまでOBSに出なかった）
      });
    });

    $("grade-inputs").innerHTML = state.venues.map(function (v, i) {
      return '<label class="lbl">' + esc(v.name) + ' のグレード表示</label>' +
        '<input type="text" class="inp grade-inp" data-n="' + esc(v.name) + '" value="' + esc(state.grade[v.name] || "") + '" placeholder="例）F1 ナイター">';
    }).join("");

    var opts = state.roster.map(function (r) { return "<option>" + esc(r.name) + "</option>"; }).join("");
    var noneOpt = '<option value="">（なし・空席）</option>';
    $("racer-1").innerHTML = noneOpt + opts;
    $("racer-2").innerHTML = noneOpt + opts;
    var bySeat = { a: "", b: "" };
    (state.racers || []).forEach(function (r, i) {
      var s = (r.seat === "a" || r.seat === "b") ? r.seat : (i === 0 ? "a" : "b");
      if (!bySeat[s]) bySeat[s] = r.name;
    });
    $("racer-1").value = bySeat.a;
    $("racer-2").value = bySeat.b;
    renderSeatPick();
    $("roster").value = state.roster.map(function (r) {
      return r.name + (r.color ? " " + r.color : "");
    }).join("\n");
    $("cfg-close").value = state.cfg.closeMin;
    $("cfg-netclose").value = state.cfg.netCloseMin;
    // 3つとも運用が固定したのでUIから隠した（8/27 Naoto判断・console.html参照）。
    // 非adminでは表示値ではなく固定値を入れ直す＝隠した後に save() が走っても必ず上書きされ、
    // 古いstateに逆の値が残っていても自己修復する（UIが無い＝人が直せないため）。
    // 3つとも本番の実運用に合わせてON固定＝結果の自動確定（8/4）・自動シーン切替（8/9 FB95）・
    // 自動追従（8/9 FB96）。⚠️自動確定は「隠すならOFF」で進みかけたが、本番stateが true で
    // 実際に当日33レース中28件が自動確定だったため現状維持に決定（8/27 Naoto判断）
    var adminOn = document.documentElement.classList.contains("admin-on");
    $("cfg-autoresults").checked = adminOn ? !!state.cfg.autoResults : true;
    $("cfg-autoscene").checked = adminOn ? state.cfg.autoScene !== false : true;
    $("cfg-autoalign").checked = adminOn ? state.cfg.autoAlign !== false : true;
    renderNotePick(); // note勝負レース＝クリック式（9/25）
    $("campaign-count").value = (state.campaignCount === null || state.campaignCount === undefined) ? "" : state.campaignCount;
  }

  /* 配信者のボタン式（9/26 Naoto）＝席ごとに「なし＋名簿の全員」。座っている人はメンバーカラーの塗り。
     押すと隠した select の値を書き換えて change を発火＝保存と「同じ人なら席を入れ替え」は change 側の処理をそのまま使う */
  function renderSeatPick() {
    ["racer-1", "racer-2"].forEach(function (id, n) {
      var box = $("seat-pick-" + (n + 1));
      if (!box) return;
      var cur = $(id).value;
      box.innerHTML = '<button class="vp sp-none' + (cur ? "" : " sel") + '" data-n="">なし</button>' +
        state.roster.map(function (r) {
          var mc = window.Derive.colorOf(r.color);
          return '<button class="vp' + (cur === r.name ? " sel" : "") + '" data-n="' + esc(r.name) + '"' +
            (mc ? ' style="--mc:' + mc + '"' : "") + ">" + esc(r.name) + "</button>";
        }).join("");
      box.querySelectorAll(".vp").forEach(function (b) {
        b.addEventListener("click", function () {
          var sel = $(id);
          if (sel.value === b.getAttribute("data-n")) return; // 今の人をもう一度押しても何もしない
          sel.value = b.getAttribute("data-n");
          sel.dispatchEvent(new Event("change"));
        });
      });
    });
  }

  function saveSettings() {
    state.roster = $("roster").value.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean)
      .map(function (line) {
        var parts = line.split(/\s+/);
        return { name: parts[0], color: parts.slice(1).join(" ") };
      });
    var colorFor = function (name) {
      var m = state.roster.filter(function (r) { return r.name === name; })[0];
      return m ? m.color : "";
    };
    // 席1(a)＝左カメラ／席2(b)＝右カメラ。空＝空席（1人配信はどちらの席でも可）。
    // IDは人ベース（＝名前）：席替え・シフト交代しても実績が付け替わらない。同名の重複選択は席1優先
    var picks = [{ name: $("racer-1").value, seat: "a" }, { name: $("racer-2").value, seat: "b" }];
    state.racers = [];
    picks.forEach(function (p) {
      if (!p.name) return;
      if (state.racers.some(function (r) { return r.name === p.name; })) return;
      state.racers.push({ id: p.name, name: p.name, color: colorFor(p.name), seat: p.seat });
    });
    document.querySelectorAll(".grade-inp").forEach(function (inp) {
      state.grade[inp.getAttribute("data-n")] = inp.value.trim();
    });
    state.cfg.closeMin = +$("cfg-close").value || 3;
    state.cfg.netCloseMin = +$("cfg-netclose").value || 5;
    state.cfg.autoResults = $("cfg-autoresults").checked;
    state.cfg.autoScene = $("cfg-autoscene").checked; // 8/9 FB95
    state.cfg.autoAlign = $("cfg-autoalign").checked; // 8/9 FB96
    // note勝負レースは9/25からクリック式＝押した瞬間に保存（ここでは読まない）
    // 応募人数は9/24からキャンペーンカードの「保存」で保存する（ここでは読まない）
    ensureTalkRaces(); // 場の構成が変わったら表示場リストを整える
    ensureSubDefaults(); // 配信者・場が変わったらサブ未設定の席を既定＝ONで埋める（9/9・項100）
    save();
    renderAll();
  }
  $("btn-save-settings").addEventListener("click", saveSettings); // 9/26から admin-only（隠した項目の保存用）
  /* 配信者は選んだ瞬間に保存（9/26 Naoto）。もう一方の席にいる人を選んだら2人の席を入れ替える
     ＝同じ人を両席に選ぶと席2が空席扱いになり、一瞬1人配信の画面に切り替わってしまうため。
     元の席が空席だった人を選んだ場合は「移動」になる（もう一方が空席に） */
  ["racer-1", "racer-2"].forEach(function (id, n) {
    $(id).addEventListener("change", function () {
      var other = $(n === 0 ? "racer-2" : "racer-1");
      var seat = n === 0 ? "a" : "b";
      var prev = "";
      (state.racers || []).forEach(function (r, i) {
        var s = (r.seat === "a" || r.seat === "b") ? r.seat : (i === 0 ? "a" : "b"); // renderSettings と同じ読み方
        if (s === seat && !prev) prev = r.name;
      });
      if ($(id).value && $(id).value === other.value) other.value = prev;
      saveSettings();
    });
  });
  // 席替え：席1⇄席2を入れ替えて即保存（座り位置の変更に1タップで追従）
  $("btn-seat-swap").addEventListener("click", function () {
    var a = $("racer-1").value;
    $("racer-1").value = $("racer-2").value;
    $("racer-2").value = a;
    saveSettings();
  });
  /* 席替えのクイックボタン（8/8 FB74）：本日設定を開かずに1タップで入替＋確定。
     本日設定のフォームは読まない＝編集途中の未保存項目を巻き込んで保存しないため。
     席は a(左カメラ)⇄b(右カメラ) の入替のみ＝もう一度押せば元に戻る（1人配信は席の移動になる）。
     8/29 FB150＝ボタンが2行（大見出し＋説明）になったので、文言は必ずこの2つのspanに書く。
     ⚠️btn.textContent に直接書くと中のspanごと消えて以後ラベルが戻らなくなる */
  var seatSwapTimer = null;
  function setSeatSwapLabel(main, sub) {
    $("seat-swap-label").textContent = main;
    $("seat-swap-sub").textContent = sub;
  }
  function resetSeatSwapLabel() {
    $("btn-seat-swap-quick").classList.remove("done");
    setSeatSwapLabel("⇄　席替え", "左右のカメラを入れ替える");
  }
  $("btn-seat-swap-quick").addEventListener("click", function () {
    var btn = this;
    // 連打で戻しタイマーが重なると、後から来た戻しが次の表示を消す
    if (seatSwapTimer) { clearTimeout(seatSwapTimer); seatSwapTimer = null; }
    if (!(state.racers || []).length) { // 誰も選ばれていない＝入れ替える席がない
      setSeatSwapLabel("本日設定で配信者を選択", "席が両方とも空です");
      seatSwapTimer = setTimeout(resetSeatSwapLabel, 2000);
      return;
    }
    (state.racers || []).forEach(function (r, i) {
      var s = (r.seat === "a" || r.seat === "b") ? r.seat : (i === 0 ? "a" : "b");
      r.seat = (s === "a") ? "b" : "a";
    });
    save();
    renderAll();
    btn.classList.add("done");
    setSeatSwapLabel("⇄　入替えました", "左右のカメラが入れ替わりました");
    seatSwapTimer = setTimeout(resetSeatSwapLabel, 2000);
  });

  /* 現在のスイッチャー（9/24 Naoto）＝席替えボタンの左に「現在のスイッチャー／〇〇」の枠。
     スイッチャー＝配信者2＝席2（右カメラ・seat b）に座っている人。塗りはその人のメンバーカラー。
     席替えで席が入れ替わればこの表示も入れ替わる（seat を読むだけ＝席替えの処理側は無改造）。
     席の既定（seat が無い旧データは並び順で1人目＝a・2人目＝b）は席替えボタンと同じ式。
     席2が空席（1人配信で席1に座っている等）のときは「なし」を灰色で出す */
  function renderSwitcher() {
    var box = $("switcher-box"), nm = $("switcher-name");
    if (!box || !nm || !state) return;
    var who = null;
    (state.racers || []).forEach(function (r, i) {
      var st = (r.seat === "a" || r.seat === "b") ? r.seat : (i === 0 ? "a" : "b");
      if (st === "b" && !who) who = r;
    });
    var mc = who ? window.Derive.colorOf(who.color) : "";
    nm.textContent = who ? who.name : "なし";
    box.classList.toggle("empty", !who);
    box.style.background = mc || "";
    box.style.borderColor = mc || "";
    renderBreakBtns(); // #15
  }
  /* #15（11/26 Naoto）休憩中アイコン＝席ごとのボタン。押すとその人に brk を付けて即保存（もう一度押すと外す）。
     左＝席a（左カメラ）・右＝席b（右カメラ）。席の決め方は席替えボタンと同じ式 */
  var BRKUI = params.get("brkui") || "b"; // 11/26 Naoto 案2＝既定 b（色付き＋絵）・&brkui=a 色付きだけ・&brkui=0 旧
  var BTNUI = params.get("btnui") || "x"; // 11/26 Naoto＝形は案X（立体）＋「押す ▶」の札（席替え・休憩）。&btnui=y でカプセル形・&btnui=0 で旧
  if (BTNUI !== "0") document.documentElement.classList.add("btnui-" + BTNUI, "btnui-3d", "btnui-lab");
  if (BRKUI) document.documentElement.classList.add("brkui-" + BRKUI);
  var BRK_KEY = { "青": "blue", "緑": "green", "オレンジ": "orange", "橙": "orange", "ピンク": "pink", "赤": "red", "黄": "yellow" };

  /* 11/26 Naoto 休憩ボタンの押し忘れ対策（prep51）
     ①促し＝片方の人の買目だけが BRK_N レース続き、もう片方に何も入っていなければ「〇〇さん、休憩中ですか？」
     ②休憩に入ったら席替えも一緒に＝休憩に入らない人が必ずスイッチャー（右の席b） */
  var BRKNUDGE = params.get("brknudge") !== "0";
  var BRK_N = Math.max(1, +params.get("brkn") || 2);
  var BRKSWAP = params.get("brkswap") !== "0";
  var brkNudgeOff = {}; // 名前 → ［いいえ］を押したときの区切り（t0）＝相手の買目がもう1レース増えたらまた出す
  function brkSeatOf(r, i) { return (r.seat === "a" || r.seat === "b") ? r.seat : (i === 0 ? "a" : "b"); }
  function setBreak(rc, on) {
    var rs = state.racers || [];
    if (on) {
      rc.brk = true;
      if (BRKSWAP && rs.length > 1 && brkSeatOf(rc, rs.indexOf(rc)) === "b") {
        rs.forEach(function (r, j) { r.seat = brkSeatOf(r, j) === "a" ? "b" : "a"; });
      }
    } else delete rc.brk;
    save();
    renderAll();
  }
  function brkHasEntry(p) { return !!(p && ((p.text && String(p.text).trim()) || p.isNote || (p.oreTachi && String(p.oreTachi).trim()))); }
  function brkNudgeFor() {
    var rs = state.racers || [];
    if (!BRKNUDGE || rs.length < 2) return null;
    var now = nowSec(), out = null;
    rs.forEach(function (x) {
      if (out || x.brk) return;
      var y = rs.filter(function (r) { return r !== x; })[0];
      if (!y || y.brk) return;
      var ys = [], xs = [];
      Object.keys(state.preds || {}).forEach(function (k) {
        var br = (state.preds[k] || {}).byRacer || {};
        var t = raceStartSecOf(k);
        if (t === null || t > now + 3600 || t < now - 5400) return;
        if (brkHasEntry(br[y.id] || br[y.name])) ys.push(t);
        if (brkHasEntry(br[x.id] || br[x.name])) xs.push(t);
      });
      if (ys.length < BRK_N) return;
      ys.sort(function (a, b) { return b - a; });
      var t0 = ys[BRK_N - 1];
      if (xs.some(function (t) { return t >= t0; })) return;
      if (brkNudgeOff[x.name] === t0) return;
      out = { x: x, y: y, t0: t0 };
    });
    return out;
  }
  function renderBrkNudge() {
    var el = $("brk-nudge");
    if (!el || !state) return;
    var n = brkNudgeFor();
    if (!n) { el.classList.add("hidden"); el.innerHTML = ""; el.removeAttribute("data-sig"); return; }
    var sig = n.x.name + "|" + n.t0;
    if (el.getAttribute("data-sig") === sig && !el.classList.contains("hidden")) return; // 同じ中身なら描き直さない（押そうとしたボタンを作り直さない）
    el.setAttribute("data-sig", sig);
    var mc = window.Derive.colorOf(n.x.color);
    el.style.setProperty("--mc", mc || "#888");
    el.innerHTML = '<div class="bn-title">☕ ' + esc(n.x.name) + "さんは休憩中ですか？</div>" + /* 11/26 Naoto＝押すのは席に残っている人＝その人がもう一人のことを答える言い方 */
      '<div class="bn-sub">' + esc(n.y.name) + "さんの買目だけが" + BRK_N + "レース続いています。" + esc(n.x.name) + "さんが席を外していたら押してください</div>" +
      '<div class="bn-btns"><button class="btn bn-yes">☕ ' + esc(n.x.name) + "さんを休憩中にする" + (BRKSWAP ? "（席替えも自動）" : "") + '</button><button class="btn bn-no">いいえ</button></div>'; /* 11/26 Naoto「いいえだけでOK」 */
    el.classList.remove("hidden");
    el.querySelector(".bn-yes").addEventListener("click", function () { setBreak(n.x, true); });
    el.querySelector(".bn-no").addEventListener("click", function () { brkNudgeOff[n.x.name] = n.t0; renderBrkNudge(); });
  }
  setInterval(function () { try { renderBrkNudge(); } catch (e) {} }, 20000); // 時間がたって条件がそろう分（描き直しが無くても）
  function renderBreakBtns() {
    var row = $("brk-row");
    if (!row || !state) return;
    var by = { a: null, b: null };
    (state.racers || []).forEach(function (r, i) {
      var st = (r.seat === "a" || r.seat === "b") ? r.seat : (i === 0 ? "a" : "b");
      if (!by[st]) by[st] = r;
    });
    row.innerHTML = ["a", "b"].map(function (s) {
      var r = by[s], side = s === "a" ? "左" : "右";
      var mc = r ? window.Derive.colorOf(r.color) : "";
      var on = !!(r && r.brk);
      var thumb = BRKUI === "b" && r && BRK_KEY[r.color] ? '<img class="bk-thumb" alt="" src="break_' + BRK_KEY[r.color] + '.png?r=20261127">' : "";
      return '<button class="btn brk-btn' + (on ? " brk-on" : "") + '" data-seat="' + s + '"' + (r ? "" : " disabled") + (mc ? ' style="--mc:' + mc + '"' : "") + '>' + thumb + '<span class="bk-txt">' +
        '<span class="bk-main">' + (on ? (BTNUI !== "0" ? "☕ 休憩中" : "☕ 休憩中（押すと戻る）") : "☕ 休憩に入る") /* 11/26 札「戻す ▶」があるときは短く */ + "</span>" +
        '<span class="bk-sub">' + side + "の席：" + esc(r ? r.name : "なし") + "</span></span></button>";
    }).join("");
    renderBrkNudge(); // prep51
    row.querySelectorAll(".brk-btn").forEach(function (b) {
      b.addEventListener("click", function () {
        var s = b.getAttribute("data-seat"), hit = null;
        (state.racers || []).forEach(function (r, i) {
          var st = (r.seat === "a" || r.seat === "b") ? r.seat : (i === 0 ? "a" : "b");
          if (st === s && !hit) hit = r;
        });
        if (!hit) return;
        setBreak(hit, !hit.brk); // prep51＝休憩に入るときは席替えも一緒（休憩に入らない人が右の席b）
      });
    });
  }

  /* #45（11/28 Naoto）配信者へのメッセージ。GAS の action=msg を20秒ごとに読み、確認していないメッセージがあれば一番上に枠を出す。
     ［確認しました］＝その場で消して GAS に確認の時刻と席の人の名前を残す（ackMsg）。旧GAS（msg を知らない）なら何も出ない。&nmsg=0 で出さない */
  var NMSG = params.get("nmsg") !== "0";
  var nMsgAcked = {}; // id → true＝この端末で確認済み（GAS への送信が遅れても出し直さない）
  function renderNMsg(m) {
    var el = $("n-msg");
    if (!el) return;
    if (!m || !m.text || m.ackAt || nMsgAcked[m.id]) { el.classList.add("hidden"); el.innerHTML = ""; el.removeAttribute("data-id"); return; }
    if (el.getAttribute("data-id") === m.id && !el.classList.contains("hidden")) return; // 同じメッセージなら描き直さない
    el.setAttribute("data-id", m.id);
    var d = new Date(m.at), at = isNaN(d) ? "" : (d.getHours() + ":" + ("0" + d.getMinutes()).slice(-2));
    el.innerHTML = '<div class="nm-head">📢 お知らせ' + (m.to ? '<span class="nm-to">' + esc(m.to) + 'さんへ</span>' : "") + '<span class="nm-at">' + at + '</span></div>' +
      '<div class="nm-text">' + esc(m.text) + '</div><button class="btn nm-ok">確認しました</button>';
    el.classList.remove("hidden");
    el.querySelector(".nm-ok").addEventListener("click", function () {
      nMsgAcked[m.id] = true; renderNMsg(m);
      var by = ((state && state.racers) || []).map(function (r) { return r.name; }).join("・");
      window.Sync.post({ key: KEY, action: "ackMsg", id: m.id, by: by }).catch(function () {});
    });
  }
  function pollNMsg() {
    if (!NMSG) return;
    fetch(window.APP_CONFIG.GAS_URL + "?action=msg", { cache: "no-store" }).then(function (r) { return r.json(); })
      .then(function (j) { if (j && j.ok) renderNMsg(j.msg); }).catch(function () {});
  }
  if (NMSG) { setTimeout(pollNMsg, 2000); setInterval(pollNMsg, 20000); }

  /* キャンペーン応募人数のクイック増減（8/9 FB98）：配信中に応募が入るたび更新する運用のため、
     本日設定を開かず「場・レース」カード見出しの＋1/−1で1タップ確定（席替えクイックFB74と同じ
     即時保存・本日設定フォームは読まない）。現在人数も隣に常時表示。
     バナーの表示ON/OFF（空欄化）は従来どおり本日設定側で行う（−1は0で止まる＝非表示にはならない） */
  function campCount() {
    if (!state) return null;
    var v = state.campaignCount;
    return (v === null || v === undefined || v === "") ? null : +v;
  }
  function renderCampQuick() {
    var el = $("camp-quick-num");
    if (!el || !state) return;
    var n = campCount();
    el.textContent = "応募 " + (n === null ? "—" : n.toLocaleString("ja-JP") + "人");
  }
  function campQuickAdd(d) {
    if (!state) return;
    var cur = campCount();
    if (cur === null) {
      if (d < 0) return; // バナー非表示中の−1は何もしない（＋1で「1人」から表示開始）
      cur = 0;
    }
    state.campaignCount = Math.max(0, cur + d);
    save();
    renderAll();
  }
  /* キャンペーンカード（9/24 Naoto＝本日設定から独立）。この欄だけを保存＝本日設定フォームは読まない。
     空欄＝バナー非表示（null）。Enterでも保存 */
  function saveCampaign() {
    if (!state) return;
    var v = $("campaign-count").value;
    state.campaignCount = v === "" ? null : Math.max(0, +v || 0);
    save();
    renderAll();
  }
  $("btn-save-campaign").addEventListener("click", saveCampaign);
  $("campaign-count").addEventListener("keydown", function (e) { if (e.key === "Enter") saveCampaign(); });
  $("btn-camp-plus").addEventListener("click", function () { campQuickAdd(1); });
  $("btn-camp-minus").addEventListener("click", function () { campQuickAdd(-1); });

  /* ---------- 広告・待機 ----------
     8/27にコンソールのカードごと撤去（④待機・⑤広告は8/12にOBSから削除済み＝編集先が無い）。
     renderAssets と btn-save-assets のハンドラもここにあったが、DOMを消した以上
     残すと $("ad-title") が null で落ちるので同時に削除した。
     ⚠️state.ad / state.brbMsg 自体は残す（normalizeの既定値・リセット時のkeep対象・
     overlay.js側の④⑤描画がまだ読む）。シーンを復活させるならこの節とconsole.htmlのカードを
     書き戻すだけでよい。※overlay.html にも同じ id の #brb-msg があるが別ドキュメント＝無関係 */

  /* ---------- 新しい日 ---------- */
  function checkNewDay() {
    var warn = $("newday-warn");
    if (state.date !== todayStr()) {
      warn.classList.remove("hidden");
      $("newday-text").textContent = "保存データは " +
        state.date.slice(4, 6) + "/" + state.date.slice(6, 8) + " のものです。";
    } else {
      warn.classList.add("hidden");
    }
  }
  var newdayArmed = false;
  $("btn-newday").addEventListener("click", function () {
    if (!newdayArmed) {
      newdayArmed = true;
      $("btn-newday").textContent = "本当に開始（前日の予想・結果はクリア）";
      $("btn-newday").classList.add("confirm");
      return;
    }
    var keep = { racers: state.racers, roster: state.roster, cfg: state.cfg, ad: state.ad, brbMsg: state.brbMsg };
    state = window.Derive.defaultState(todayStr());
    Object.assign(state, keep);
    // 前日の自動取得キャッシュを破棄（残すと自動確定が前日の結果を新しい日に書き戻す・8/6修正）
    autoResults = {};
    payoutRows = [];
    unitInputs = {};
    predDrafts = {};   // 前日の書きかけを持ち越さない（8/8 FB75）
    resDirty = false;
    resKeyShown = null;
    newdayArmed = false;
    $("btn-newday").textContent = "新しい日を開始";
    $("btn-newday").classList.remove("confirm");
    save();
    renderAll();
  });

  /* ---------- ステータスバー・警告 ---------- */
  var bcastShown = null; // §58 前回の放送のレース＝変わった瞬間に結果入力を描き直す
  function tickStatus() {
    if (!state) return;
    if (SPLIT) {
      var bk = broadcastKey();
      if (bk !== bcastShown) {
        if (bcastShown !== null && !resDirty) resPin = null; // 放送のレースが次へ移った＝手で選び直した結果入力のレースも自動に戻す（入力途中は触らない）
        bcastShown = bk; renderResultForm(); refreshResultFire();
      }
    }
    var now = nowSec();
    // 追跡中の場から次レース（未選択なら全場から）
    var pool = state.venues.length ? state.venues.map(function (v) { return v.name; })
      : (timetable ? (timetable.venues || []).map(function (v) { return v.name; }) : []);
    var best = null;
    pool.forEach(function (name) {
      var r = nextRaceOf(name);
      if (r) {
        var s = timeToSec(r.start);
        if (!best || s < best.startSec) best = { name: name, no: r.no, startSec: s };
      }
    });
    if (best) {
      var close = best.startSec - (state.cfg.closeMin || 3) * 60;
      var label = now < close ? "締切まで " + fmtCount(close - now)
        : now < best.startSec ? "発走まで " + fmtCount(best.startSec - now) : "発走中";
      $("next-race").textContent = "▶ " + best.name + best.no + "R " + label;
    } else {
      $("next-race").textContent = "";
    }

    // 出しっぱなし警告：現在レースの発走から3分超過＆後続レースあり
    var warn = $("stale-warn");
    var name = activeVenueName();
    var rNo = name ? state.currentRace[name] : null;
    if (name && rNo) {
      var races = venueRaces(name).filter(function (r) { return r.no === rNo; });
      var s = races.length ? timeToSec(races[0].start) : null;
      var next = nextRaceOf(name);
      // §58＝トークのレースの警告は「②の放送がそのレースから次へ移った後も①がまだそのレース」のときだけ
      //（発走〜払戻は②でそのレースを見ている時間＝出さない・Naoto）
      var bro = SPLIT ? broadcastRaceObj() : null;
      var staleNow = SPLIT ? (s !== null && now >= s && bro && bro.startSec > s && next && next.no !== rNo)
        : (s !== null && now > s + 180 && next && next.no !== rNo);
      if (staleNow) {
        warn.textContent = SPLIT ? "⚠ ①はまだ " + name + " " + rNo + "R（終了済み）→ タップで " + name + " " + next.no + "R へ"
          : "⚠ " + name + rNo + "R は発走済み → タップで " + next.no + "R（" + next.start + "）へ切替";
        warn.classList.remove("hidden");
      } else {
        warn.classList.add("hidden");
      }
    } else {
      warn.classList.add("hidden");
    }

    // 俺たち目の入れ忘れ警告バー（8/9 FB97）：次のレースが発走10分前を切っても、
    // 買い目だけ保存されて俺たち目が空のままの配信者がいたら上部バーで知らせる。
    // 保存・表示は一切ブロックしない（買い目先出しの運用が正）。タップで入力先を
    // そのレースに固定（📌）して予想入力へジャンプ＝1タップで書ける
    var ow = $("ore-warn");
    if (ow && SPLIT) { ow.classList.add("hidden"); ow.onclick = null; ow = null; } // §58 俺たち目の警告は出さない（Naoto「買目を入れたら赤字表示される」）
    if (ow) {
      var oreMiss = [];
      if (best && best.startSec - now <= 600 && now < best.startSec) {
        var obr = (state.preds[window.Derive.raceKey(best.name, best.no)] || {}).byRacer || {};
        (state.racers || []).forEach(function (rc) {
          var p = obr[rc.id];
          if (p && (p.text || "").trim() && !(p.oreTachi || "").trim()) oreMiss.push(rc.name);
        });
      }
      if (oreMiss.length) {
        ow.textContent = "⚠ 俺たち目が未入力：" + best.name + best.no + "R（" + oreMiss.join("・") + "）→ タップで予想入力へ";
        ow.classList.remove("hidden");
        ow.onclick = function () {
          editVenue = best.name;
          editRace = best.no;
          var card = $("pred-forms").closest("details");
          if (card) card.open = true;
          renderPredTarget();
          renderPredForms();
          $("pred-forms").scrollIntoView({ behavior: "smooth" });
        };
      } else {
        ow.classList.add("hidden");
        ow.onclick = null;
      }
    }
  }

  /* ---------- 発走・②切替に合わせた予想レースの自動追従（8/9 FB96） ----------
     目的：②レース観戦に切り替わった瞬間の「メイン予想・サブ予想・映像のレースがバラバラ」を根治。
     トリガー2系統：
       ①発走時刻（毎秒エッジ検知・1レース1回）＝FB95の自動シーン切替と同じ瞬間に盤面も合う
       ②オーバーレイ②が表示された瞬間（BC通知）＝手動でシーンを切り替えた場合も合う
     合わせ方＝メイン：映像に映っているはずのレース／サブ：その次に発走するレース
       （別の場のときだけ・サブONの配信者のみ。1場運用ではサブは触らない＝derive.alignToRace参照）。
     自動で合わせた後の手動変更は自由＝次のトリガーまで上書きしない。
     発走後すでに手動で盤面を触っていた場合も手動優先（そのレースぶんの発走トリガーは譲る）。
     ON/OFF＝本日設定「発走・②切替時に予想レースを自動で合わせる」（既定ON） */
  var alignDone = {};        // 日付|場|R → 発走トリガー済み（FB71の教訓＝日付をキーに含める）
  var lastManualNavSec = -1; // 場・レース・サブを手で切り替えた時刻（0時からの秒）
  var ALIGN_WIN = 60;   // 発走エッジの有効幅（ドックが裏に回りタイマーが間引かれても拾える幅）
  var ALIGN_LIVE = 240; // ②切替時、発走からこの秒数まではそのレースが映像に映っているとみなす
  var ALIGN_LEAD = 10;  // FB128＝②への自動切替は発走10秒前（オーバーレイのSWITCH_LEADと同値に保つ）

  function manualNav(resetResult) {
    lastManualNavSec = nowSec();
    if (resetResult) resDirty = false; // 手動のレース移動＝結果フォームの固定も解除（仕切り直し）
  }
  function selectedRaces() {
    var out = [];
    ((state && state.venues) || []).forEach(function (v) {
      venueRaces(v.name).forEach(function (r) {
        var s = timeToSec(r.start);
        if (s !== null) out.push({ venue: v.name, no: r.no, startSec: s });
      });
    });
    return out;
  }
  /* ⚠️手動操作（場ボタン・レースチップ・R送り・回収ジャンプ）ではサブ（NEXT）に触らない（9/8）。
     9/7に「メインを変えたらサブを次に発走する別場へ合わせ直す」（旧resyncSub・§10項99）を4か所に
     配線したが、翌9/8朝に「弥彦1Rを保存したのに大垣を入力した瞬間に消える」が発生して撤去した。
     原因＝入力のためにメインを先のレース（大垣2R）へ動かすと、alignSubは「メインより後に発走する
     別場」を探すので未発走の弥彦1Rを飛ばして弥彦2Rを選び、currentRace[弥彦]を書き換える。
     ①②もコンソールの場ボタンもcurrentRaceを見るので、発走10秒前まで買い目が一斉に消えていた。
     サブが自動で動くのは発走エッジ・②切替（alignBoard→Derive.alignToRace→alignSub）だけ＝
     そこではメイン＝いま発走したレースなので「メインより後」＝「今より後」となり飛ばしは起きない。
     ⚠️ここに再配線しないこと（subaligntest.jsが「手動4か所でサブを触らない」を検査している） */
  function alignBoard(race) {
    if (!state || state.cfg.autoAlign === false || state.date !== todayStr()) return;
    if (window.Derive.alignToRace(state, selectedRaces(), race, nowSec())) {
      save();
      renderAll();
    }
  }
  /* 🧪§109（10/1 Naoto）トークのレースは「発走したら次のR」へ自動で送る。配信の流れ＝A1R予想→B1R予想→A1R発走→A2R予想…
     ＝発走した瞬間にその場の話題は次のRへ移る（押し忘れで①の出走表・予想入力が終わったレースのまま残っていた）。
     ・発走の瞬間に1回だけ（発走エッジ・ALIGN_WIN 内）：その場のトークのレースが発走したR以前なら、その場の次の未発走Rへ。全部の場が対象
     ・エッジ方式＝コンソールが何台開いていても同じ結果（冪等）。手で発走済みのRを選び直したら、その場の次の発走までは戻さない
     ・②（放送のレース）・結果入力の既定は変わらない。的中演出の間は①が的中レースを出す（overlay §109）
     ✅10/1 Naoto「本番反映」＝本番も既定ON・&talkadv=0 で従来（押すまで動かない） */
  var TALKADV = SPLIT && params.get("talkadv") !== "0";
  var talkAdvDone = {}; // 日付|場|R → 送り済み
  function firstUnstartedRace(name) {
    var now = nowSec();
    var rs = venueRaces(name).filter(function (r) { var s = timeToSec(r.start); return s !== null && s > now; });
    return rs.length ? rs[0] : null;
  }
  function talkAdvTick() {
    if (!TALKADV || !state || !timetable || !state.venues.length || state.date !== todayStr()) return;
    var now = nowSec(), changed = false;
    selectedRaces().forEach(function (r) {
      if (r.startSec > now || now - r.startSec > ALIGN_WIN) return;
      var k = todayStr() + "|" + r.venue + "|" + r.no;
      if (talkAdvDone[k]) return;
      talkAdvDone[k] = true;
      var cur = state.currentRace[r.venue];
      if (cur && cur > r.no) return; // もう先のRを開いている
      var nx = firstUnstartedRace(r.venue);
      if (nx && nx.no !== cur) { state.currentRace[r.venue] = nx.no; changed = true; }
    });
    if (changed) { save(); renderAll(); }
  }
  function autoAlignTick() {
    if (SPLIT) return; // §58 トークのレースは人だけが選ぶ＝発走時の自動追従はしない（放送のレースは毎回計算・NEXTも自動計算）
    if (!state || !timetable || !state.venues.length) return;
    if (state.cfg.autoAlign === false || state.date !== todayStr()) return;
    var just = window.Derive.justStartedRace(selectedRaces(), nowSec(), ALIGN_WIN);
    if (!just) return;
    var k = todayStr() + "|" + just.venue + "|" + just.no;
    if (alignDone[k]) return;
    alignDone[k] = true;
    if (lastManualNavSec >= just.startSec - ALIGN_LEAD) return; // 発走後＋②切替済みの先読み10秒間（FB128）に手で動かした＝手動優先（エッジが引き戻さない）
    alignBoard(just);
  }

  /* ---------- 結果の自動取得（keirin.jp JSJ018・60秒ポーリング） ----------
     取得結果はいったんautoResultsに保持し、
     ・自動確定OFF（既定）＝結果入力フォームに「⚡取得済み→反映」ボタンを出す（確定は人が1タップ）
     ・自動確定ON＝未確定レースへ即時反映→§8の的中判定〜演出まで人手ゼロ */
  var autoResults = {}; // raceKey → {no, order, names, kimarite, payouts}

  function joCodeOfName(name) {
    var jo = null;
    if (timetable) {
      (timetable.venues || []).forEach(function (tv) { if (tv.name === name) jo = tv.joCode; });
    }
    return jo;
  }

  /* 未発走レースに付いた自動確定の結果を除去する自己修復（8/6）。
     日付境界（深夜〜朝）はkeirin.jpの「本日の結果」がまだ前日の内容を返すため、混入が起きうる。
     手入力の結果は対象外。日跨ぎ運用（state.dateが前日のまま）は誤爆防止のためスキップ */
  function purgeGhostResults() {
    if (!state || !timetable || state.date !== todayStr()) return;
    var changed = false;
    Object.keys(state.results || {}).forEach(function (key) {
      var r = state.results[key];
      if (!r) return;
      var parts = key.split("|");
      var races = venueRaces(parts[0]).filter(function (x) { return x.no === +parts[1]; });
      var s = races.length ? timeToSec(races[0].start) : null;
      if (s === null) return;
      if (r.auto) { if (nowSec() < s + 120) { delete state.results[key]; changed = true; } return; }
      /* 🧪9/28（Naoto「勝手に入ってる結果が消えない」）手入力でも「今日、そのレースの発走より前に確定した結果」は消す
         ＝走る前の確定は実運用ではありえない（テストの入力の残り・§58 broadcastRace も同じ理由で数えない）。テスト（CON2）だけ */
      /* 🐞9/29（Naoto「テスト用OBSで的中情報がコンソール更新で消える」）朝のテストで発走前のレースを確定すると即消していた
         → 消すのは「そのレースの発走時刻を過ぎてから」。発走前のテスト中は残し、発走したら（本物の結果が来る前に）掃除する */
      var st = settleSecOf(key);
      if (CON2 && st !== null && st < s && nowSec() >= s) { delete state.results[key]; changed = true; }
    });
    if (changed) { save(); renderAll(); }
  }

  /* 🎉§182 登録者のお祝い（11/1 Naoto）＝画面上の全幅の金ボタン（目立つ所に・Naoto指定）。
     押す→「もう一度押すと①で流れます」→3秒以内にもう一度で state.celebrate = { at, n } を保存（OBSのドックは confirm() が出ないことがあるため2度押し式・§96と同じ）。
     OBS は②③が映っていれば①へ切り替えてから流す（overlay.js §182）。レース中に押すとレース映像から①へ切り替わる＝レースとレースの間に押す。
     数字は CEL_GOAL（次の節目はここを書き換える） */
  var CEL_GOAL = 10000;
  (function () {
    var b = document.getElementById("btn-celebrate");
    if (!b) return;
    var main = b.querySelector(".cb-main"), sub = b.querySelector(".cb-sub");
    var M0 = "🎉 登録者 " + CEL_GOAL.toLocaleString("en-US") + "人 お祝い演出を流す";
    var S0 = "①トークに約12秒（②③を映していたら①へ自動で切り替わります）";
    var show = function (m, s, armed) { main.textContent = m; sub.textContent = s; b.classList.toggle("armed", !!armed); };
    show(M0, S0);
    var armedUntil = 0, timer = null;
    b.addEventListener("click", function () {
      if (Date.now() > armedUntil) {
        armedUntil = Date.now() + 3000;
        show("もう一度押すと①で流れます", "レース中なら、レースが終わってから押してください", true);
        clearTimeout(timer);
        timer = setTimeout(function () { show(M0, S0); }, 3000);
        return;
      }
      armedUntil = 0; clearTimeout(timer);
      state.celebrate = { at: new Date().toISOString(), n: CEL_GOAL };
      save();
      show("✅ 流しました", "もう一度流すときは、もう一度押してください");
      timer = setTimeout(function () { show(M0, S0); }, 15000);
    });
  })();

  /* 🧪§96（9/29 Naoto「テスト用OBSだけにはリセットボタンほしい」）テスト接続（IS_TEST_BACKEND）のときだけ「配信」カードの見出しに出す。
     押す→「本当にリセット？（もう一度押す）」→3秒以内にもう一度で実行（OBSのドックは confirm() が出ないことがあるため2度押し式）。
     消すもの（Naoto指定）＝今日の結果・的中（手動追加・非表示）・予想（買目・俺たち目・投資・note予想）＋コンソール手元の下書き。
     state.testResetAt を新しくして保存＝テスト接続のOBS（overlay.js）が見て「演出の記憶」（出した演出・回収カウントアップ・プラ転/最高額）を捨てる */
  if (window.APP_CONFIG && window.APP_CONFIG.IS_TEST_BACKEND) (function () {
    var head = document.getElementById("race-date") && document.getElementById("race-date").closest(".card-head");
    if (!head) return;
    var b = document.createElement("button");
    b.className = "btn small danger test-reset";
    b.textContent = "🧪テストをリセット";
    b.title = "テスト接続だけ：今日の結果・的中・予想を消し、テスト用OBSの演出の記憶もリセット";
    head.appendChild(b);
    var armedUntil = 0, timer = null;
    b.addEventListener("click", function () {
      if (Date.now() > armedUntil) {
        armedUntil = Date.now() + 3000;
        b.textContent = "本当にリセット？（もう一度押す）";
        clearTimeout(timer);
        timer = setTimeout(function () { b.textContent = "🧪テストをリセット"; }, 3000);
        return;
      }
      armedUntil = 0; clearTimeout(timer);
      state.results = {};
      state.hitsManual = [];
      state.hitsHidden = [];
      state.preds = {};
      state.testResetAt = new Date().toISOString();
      predDrafts = {}; buyEditAt = {}; unitInputs = {}; payoutRows = [];
      resDirty = false; resPin = null;
      if ($("res-order")) $("res-order").value = "";
      if ($("res-order2")) $("res-order2").value = "";
      if (deadHeat) setDeadHeatUI(false);
      save();
      renderAll();
      b.textContent = "✅リセットしました";
      timer = setTimeout(function () { b.textContent = "🧪テストをリセット"; }, 2500);
    });
  })();

  /* 🐞9/30（Naoto）結果を取りに行く場＝本日の場＋「本日の場から消したが、予想が入っていて結果がまだのレースがある場」。
     最終レースの発走後・結果が出る前に場を消すと自動取得が止まり、ハズレ（いつもの運用＝入力しない）が未精算のまま残っていた
     （9/29 防府7R・広島12R・武雄12R・平塚11R・いわき平9R＝投資は画面に入るのに精算に入らず、しょーたのプラ転が出なかった）。
     消した場は state.date が今日のときだけ＝日跨ぎで「今日の結果」を前日のキーに入れない */
  function resultVenueNames() {
    var names = state.venues.map(function (v) { return v.name; });
    if (state.date !== todayStr()) return names;
    Object.keys(state.preds || {}).forEach(function (key) {
      var name = key.split("|")[0];
      if (names.indexOf(name) >= 0 || (state.results && state.results[key])) return;
      if (predHasEntry(key)) names.push(name);
    });
    // #17（11/18）外した場でも、今日結果が入っている場は全レースの結果がそろうまで取りにいく（最終レースの発走から1時間まで）
    // ＝OBSの①ワイプの帯に最終レースの配当を出し、「終了」札を付けるため。1場あたりの取りにいく回数は最終レースの結果が入るまでの数回だけ
    var gotV = {};
    Object.keys(state.results || {}).forEach(function (k) { gotV[k.split("|")[0]] = 1; });
    Object.keys(gotV).forEach(function (name) {
      if (names.indexOf(name) >= 0) return;
      var races = venueRaces(name) || [];
      if (!races.length) return;
      var last = -1, miss = false;
      races.forEach(function (r) {
        var s = timeToSec(r.start);
        if (s !== null && s > last) last = s;
        if (!state.results[window.Derive.raceKey(name, r.no)]) miss = true;
      });
      if (miss && last >= 0 && nowSec() <= last + 3600) names.push(name);
    });
    return names;
  }
  /** そのレースに誰かが買目か投資を入れているか */
  function predHasEntry(key) {
    var br = ((state.preds || {})[key] || {}).byRacer || {};
    return Object.keys(br).some(function (n) { var e = br[n] || {}; return !!(String(e.text || "").trim() || +e.investInput > 0); });
  }

  /* 🆕9/30（Naoto）結果が取れないレースは不的中として精算する（仮の不的中＝missAuto）。
     的中なら人が着順を入れる運用＝結果が来ないのはほぼハズレ。未精算のままだと精算済みの収支がずれてプラ転・節目が出ない。
     ・今日の分＝予想（買目か投資）が入っていて、発走から MISS_AFTER_MIN 分たっても結果が無いレース（時刻表に無いレースは今日は触らない）
     ・前日の積み残し（state.date が前日以前）＝コンソールを開いたときにまとめて。前日の最終レースも0:30には30分たっている＝0:30以降だけ
     ・中身＝着順なし（order を持たない＝derive は精算しない＝回収0・結果チップにも出ない／空配列だとチップに出る）・払戻なし。公式の結果が取れたら applyAutoResults が上書き・手入力の確定でも上書き
     ・&automiss=0 で止める */
  var AUTO_MISS = params.get("automiss") !== "0";
  var MISS_AFTER_MIN = 30;
  function autoMissTick() {
    if (!AUTO_MISS || !stateLoaded || !state || !state.date) return;
    var today = state.date === todayStr();
    if (!today && !(state.date < todayStr() && nowSec() >= MISS_AFTER_MIN * 60)) return;
    if (today && !timetable) return;
    var iso = new Date().toISOString(), added = 0;
    state.results = state.results || {};
    Object.keys(state.preds || {}).forEach(function (key) {
      if (state.results[key] || !predHasEntry(key)) return;
      if (today) {
        var parts = key.split("|");
        var races = venueRaces(parts[0]).filter(function (x) { return x.no === +parts[1]; });
        var s = races.length ? timeToSec(races[0].start) : null;
        if (s === null || nowSec() < s + MISS_AFTER_MIN * 60) return;
      }
      state.results[key] = { payouts: [], refunds: {}, missAuto: true, settledAt: iso, firstAt: iso };
      added++;
    });
    if (added) { save(); renderAll(); }
  }
  setInterval(autoMissTick, 60000);

  function pollResults(force) {
    if (!state || !timetable) return Promise.resolve();
    var names = resultVenueNames();
    if (!names.length) return Promise.resolve();
    purgeGhostResults();
    return Promise.all(names.map(function (name) {
      var v = { name: name };
      var jo = joCodeOfName(v.name);
      if (!jo) return null;
      return window.Sync.fetchResults(jo, force).then(function (list) {
        (list || []).forEach(function (r) {
          // 発走前のレースに「結果」が来たら捨てる（前日データの混入・8/6）。日跨ぎ運用時は従来通り
          if (state.date === todayStr()) {
            var races = venueRaces(v.name).filter(function (x) { return x.no === r.no; });
            var s = races.length ? timeToSec(races[0].start) : null;
            if (s !== null && nowSec() < s + 120) return;
          }
          autoResults[window.Derive.raceKey(v.name, r.no)] = r;
        });
        applyAutoResults();
        refreshAutoPayouts(); // 最終オッズから入れた払戻を公式の値に差し替える（確定前・§46）
        renderResultHint();
      }).catch(function () { /* 次回ポーリングで再試行 */ });
    }));
  }

  $("btn-res-refresh").addEventListener("click", function (e) {
    e.preventDefault(); // 見出し（summary）の中にある＝既定動作だとカードが開閉する（9/25）
    var hint = $("res-refresh-hint");
    hint.textContent = "取得中…";
    pollResults(true).then(function () {
      var key = resultKey();
      var got = key && (autoResults[key] || (state.results && state.results[key]));
      hint.textContent = got ? "" : "公式の結果がまだ出ていません（確定し次第、自動で反映されます）";
    });
  });

  function applyAutoResults() {
    if (!state || !state.cfg || !state.cfg.autoResults) return;
    var addedKey = null;
    Object.keys(autoResults).forEach(function (key) {
      if (state.results[key] && !state.results[key].missAuto) return; // 手入力済み・確定済みは触らない（仮の不的中＝上書きする・9/30）
      var r = autoResults[key];
      if (!r.order || r.order.length < 2 || !r.payouts || !r.payouts.length) return;
      var pays = keepPayouts(r.payouts);
      // 同着＝3連単の払戻が2本＝当たりの並びが2通り（8/27 FB148）。
      // ⚠️自動取得の着順は着位ごとに先頭1人しか入っていない（2着同着だと「5-2」で3着が欠ける＝
      //   3連単の的中が1件も出ない）ので、着順は払戻から組み直したものを正とする
      var ords = window.Keirin.ordersFromPayouts(pays);
      var base = ords.length ? ords[0] : r.order.slice();
      if (base.length < 2) return;
      // 選手名は着順と並びが一致するときだけ引き継ぐ（ズレたまま名前を付けない）。
      // 落ちた場合はオーバーレイ側が出走表から車番で引く＝表示は正しいまま
      var aligned = base.slice(0, r.order.length).join("-") === r.order.join("-");
      var rec = {
        order: base,
        names: aligned ? (r.names || []).slice() : [],
        kimarite: aligned ? (r.kimarite || []).slice() : [],
        payouts: pays.map(function (p) { return { type: p.type, combo: p.combo.slice(), amount: p.amount }; }),
        settledAt: new Date().toISOString(),
        auto: true,
      };
      rec.firstAt = (state.results[key] && (state.results[key].firstAt || state.results[key].settledAt)) || rec.settledAt; // §58
      if (ords.length > 1) rec.orders = ords.map(function (o) { return o.slice(); });
      state.results[key] = rec;
      addedKey = key;
    });
    if (addedKey) {
      state.resultView = addedKey; // 結果シーンは運用終了（8/12）＝マークアップ残置ぶんの保険
      save();
      renderAll();
    }
  }

  function applyAutoToForm(key) {
    var r = autoResults[key];
    if (!r) return;
    var pays = keepPayouts(r.payouts);
    // 同着なら3連単の払戻が2本＝当たりの並びが2通り（8/27 FB148）。同着欄を自動で開いて両方入れる
    var ords = window.Keirin.ordersFromPayouts(pays);
    $("res-order").value = (ords.length ? ords[0] : (r.order || [])).join("");
    // 当たりが3通り以上（1着同着×3着同着など）でも全部入れる＝1行に1つ
    $("res-order2").value = ords.slice(1).map(function (o) { return o.join(""); }).join("\n");
    fitOrder2();
    setDeadHeatUI(ords.length > 1);
    // 選手名・決まり手はフォームに出さない（8/27 FB143）＝確定時にresultMeta()が自動取得から引き継ぐ
    payoutRows = pays.map(function (p) { return { type: p.type, combo: p.combo.slice(), amount: p.amount }; });
    markResDirty();      // プリフィルも「確定前の入力」＝再描画で消させない（8/8 FB75）
    syncPayoutPresets(); // 標準行の補完＋的中プレビュー再計算
  }

  /** 確定済みの3連単の払戻と公式の払戻の食い違い（同じ組で金額が違うものだけ）。無ければ "" */
  function payoutDiffText(rec, r) {
    var mine = keepPayouts(rec.payouts);
    return keepPayouts(r.payouts).map(function (q) {
      var label = window.Keirin.comboLabel(q.type, q.combo), m = null;
      mine.forEach(function (p) { if (window.Keirin.comboLabel(p.type, p.combo) === label) m = p; });
      if (!m || m.amount === q.amount) return "";
      return esc(label) + " 確定 " + m.amount.toLocaleString("ja-JP") + "円 → 公式 " + q.amount.toLocaleString("ja-JP") + "円";
    }).filter(Boolean).join(" ／ ");
  }

  function renderResultHint() {
    var el = $("auto-result-hint");
    if (!el) return;
    var key = resultKey(); // 結果フォームと同じレースの⚡を出す（固定中はそのレース・FB96）
    var r = key ? autoResults[key] : null;
    var done = r && state.results && state.results[key];
    var diff = done ? payoutDiffText(done, r) : "";
    if (diff) {
      // 確定後に公式の払戻と食い違った（最終オッズからの自動記入がずれた等・§46）。
      // 的中演出はもう出ている＝勝手に書き換えず、直す操作だけ用意する（公式を入れて確定し直す）
      el.classList.remove("hidden");
      el.innerHTML = '<span class="manche">⚠ 公式の払戻と違います：' + diff + "</span>" +
        '　<button class="btn small" id="btn-auto-fill">公式の払戻をフォームに入れる</button>' +
        '<span class="miss">（入れたら「確定」を押し直してください）</span>';
      $("btn-auto-fill").addEventListener("click", function () { applyAutoToForm(key); });
      return;
    }
    if (!r || done) {
      el.classList.add("hidden");
      el.innerHTML = "";
      return;
    }
    var p3 = (r.payouts || []).filter(function (p) { return p.type === "3連単"; });
    // 3連単の払戻が2本＝同着（8/27 FB148）。着順は払戻から組み直して見せる
    // （自動取得の着順は同着だと3着が欠けるため、そのまま出すと「5-2」になって混乱する）
    var ords = window.Keirin.ordersFromPayouts(p3);
    var disp = (ords.length ? ords : [r.order || []]).map(function (o) { return o.join("-"); }).join(" ／ ");
    el.classList.remove("hidden");
    el.innerHTML = "⚡ 結果を自動取得済み：着順 " + esc(disp) +
      (p3.length ? "（3連単 " + p3.map(function (p) {
        return esc(window.Keirin.comboLabel(p.type, p.combo)) + " " + p.amount.toLocaleString("ja-JP") + "円";
      }).join(" ／ ") + "）" : "") +
      (ords.length > 1 ? ' <b class="dh-badge">⚖ 同着</b>' : "") +
      '　<button class="btn small" id="btn-auto-fill">フォームに反映</button>';
    var btn = $("btn-auto-fill");
    if (btn) btn.addEventListener("click", function () { applyAutoToForm(key); });
  }

  setInterval(pollResults, 60000);
  if (CON_ODDS) setInterval(function () { ensureConOdds(predKey(), true); }, 30000); // 買目オッズ（§13）の定期取得

  /* ---------- 診断 ---------- */
  function renderDiag() {
    $("diag-info").textContent =
      "GAS: " + (window.APP_CONFIG.GAS_URL || "").slice(0, 60) + "…　key: " + (KEY ? "設定済み" : "未設定") +
      "　保存回数: " + saveCount + "　rev: " + (state ? state.rev : "-");
  }
  $("btn-bc-test").addEventListener("click", function () {
    window.Sync.bcAlive = false;
    window.Sync.broadcast({ type: "ping" });
    $("diag-result").textContent = "ping送信…";
    setTimeout(function () {
      $("diag-result").textContent = window.Sync.bcAlive
        ? "✅ BC疎通OK：ドック⇔オーバーレイ直結（保存が即時反映）"
        : "BC応答なし → GASポーリング経路で動作（反映まで最大5〜7秒・問題なし）";
    }, 1200);
  });
  // 本日のデータをリセット（8/6）：日付はそのまま、予想・結果・的中だけ全消去。
  // 「新しい日を開始」は日付が変わった時しか出ないため、当日中のテストデータ掃除用に常設
  var dayResetArmed = false;
  $("btn-day-reset").addEventListener("click", function () {
    if (!dayResetArmed) {
      dayResetArmed = true;
      $("btn-day-reset").textContent = "本当にリセット（予想・結果・的中を全消去）";
      $("btn-day-reset").classList.add("confirm");
      setTimeout(function () { // 10秒で解除（誤爆防止）
        dayResetArmed = false;
        $("btn-day-reset").textContent = "本日のデータをリセット";
        $("btn-day-reset").classList.remove("confirm");
      }, 10000);
      return;
    }
    state.preds = {};
    state.results = {};
    state.hitsManual = [];
    state.hitsHidden = [];
    state.resultView = null;
    state.narabi = {};
    autoResults = {};
    payoutRows = [];
    unitInputs = {};
    dayResetArmed = false;
    $("btn-day-reset").textContent = "本日のデータをリセット";
    $("btn-day-reset").classList.remove("confirm");
    save();
    renderAll();
  });
  /* 10/3（Naoto）本番のコンソールではこのボタンを出さない。10/2 23:36 に配信終わりの片付けのつもりで押され、
     当日の予想・結果・回収が消えた（実績CSVは毎時スナップショットから手で復旧）。テスト接続（?gas=）か &dayreset=1 のときだけ出す */
  if (!(window.APP_CONFIG && window.APP_CONFIG.IS_TEST_BACKEND) && params.get("dayreset") !== "1") {
    ["day-reset-row", "day-reset-hint"].forEach(function (id) { var el = $(id); if (el) el.remove(); });
  }

  $("btn-tt-refresh").addEventListener("click", function () {
    $("diag-result").textContent = "タイムテーブル取得中…";
    window.Sync.fetchTimetable(0, true).then(function (t) {
      timetable = t;
      $("diag-result").textContent = "取得OK：" + (t.venues || []).length + "場（" + (t.fetchedAt || "") + "）";
      renderAll();
    }).catch(function (e) {
      $("diag-result").textContent = "取得失敗: " + e.message;
    });
  });

  /* 回収未入力の的中を横断チェック（結果の自動確定は回収を知らないため）。
     警告バーのタップで該当レースへジャンプ→回収を入れて再確定してもらう */
  /** 回収未入力の的中（＝オーバーレイの「集計中」）を全件集める。条件は derive.day の pending と同一
      （買目の的中あり＋投資あり＋回収が空）。10/3＝先頭1件だけ返していたのを全件に（アラートで一覧にする） */
  function refundGaps() {
    var gaps = [];
    if (!state) return gaps;
    Object.keys(state.results || {}).forEach(function (key) {
      var s = window.Derive.settleRace(state, key);
      if (!s) return;
      Object.keys(s.byRacer).forEach(function (pid) {
        var r = s.byRacer[pid];
        if (r.hits.length && r.invest > 0 && !r.refund) gaps.push({ id: key + "|" + pid, key: key, pid: pid, hits: r.hits, invest: r.invest });
      });
    });
    return gaps;
  }
  /** §127（10/6 Naoto）的中したのに投資額が空のレース＝投資0円扱いで「集計中」にならず、回収の入れ忘れにも気づけない。
      条件＝買目（有料分）の的中あり＋投資が空/0（俺たち目だけの的中は対象外＝r.hits に入らない）。&invalert=0 で出さない */
  var INVEST_ALERT = params.get("invalert") !== "0";
  function investGaps() {
    var gaps = [];
    if (!state || !INVEST_ALERT) return gaps;
    Object.keys(state.results || {}).forEach(function (key) {
      var s = window.Derive.settleRace(state, key);
      if (!s) return;
      Object.keys(s.byRacer).forEach(function (pid) {
        var r = s.byRacer[pid];
        if (r.invest > 0) return;
        if (r.hits.length) { gaps.push({ id: "inv|" + key + "|" + pid, kind: "invest", key: key, pid: pid, hits: r.hits }); return; }
        // §127追補（10/6 Naoto）外れでも買目があるのに投資が空なら知らせる（投資合計・回収率から漏れる）。買目0点（俺たち目だけ等）は対象外
        var pts = window.Derive.resolvePred(state, key, pid).points || 0;
        var od = s.result.order || [];
        if (pts > 0) gaps.push({ id: "inv|" + key + "|" + pid, kind: "invest", miss: true, key: key, pid: pid, hits: [], points: pts,
          order: Array.isArray(od[0]) ? od[0].join("-") : od.join("-") });
      });
    });
    return gaps;
  }
  /** §131（10/8 Naoto）手で確定した払戻が公式と違うレース（10/8 静岡4R＝確定 5,739円 → 公式 5,740円）。
      手で確定した結果は公式が来ても上書きしない（applyAutoResults）＝従来はそのレースを結果入力で開いた時だけ警告が出た。
      自動取込（auto）の結果は公式そのもの＝対象外。&paydiff=0 で出さない */
  var PAYDIFF_ALERT = params.get("paydiff") !== "0";
  function payDiffs(rec, r) {
    var mine = keepPayouts(rec.payouts), out = [];
    keepPayouts(r.payouts).forEach(function (q) {
      var label = window.Keirin.comboLabel(q.type, q.combo), m = null;
      mine.forEach(function (p) { if (window.Keirin.comboLabel(p.type, p.combo) === label) m = p; });
      if (m && m.amount !== q.amount) out.push({ label: q.type + " " + label, mine: m.amount, off: q.amount });
    });
    return out;
  }
  function payGaps() {
    var gaps = [];
    if (!state || !PAYDIFF_ALERT) return gaps;
    Object.keys(state.results || {}).forEach(function (key) {
      var rec = state.results[key], r = autoResults[key];
      if (!rec || !r || rec.auto) return;
      var d = payDiffs(rec, r);
      if (!d.length) return;
      gaps.push({ id: "pay|" + key + "|" + d.map(function (x) { return x.label + ":" + x.mine + ">" + x.off; }).join(","), kind: "pay", key: key, diffs: d, hits: [] });
    });
    return gaps;
  }
  /** §131 アラートの「公式の払戻で確定し直す」＝そのレースを結果入力に開き、公式の払戻を入れて確定（枚数は確定時の refundUnits から戻る＝回収も公式×枚数で数え直し） */
  function resettleOfficial(g) {
    openRefundGap(g);
    applyAutoToForm(g.key);
    renderSettlePreview();
    $("btn-settle").click(); // 枚数が戻らない等で止まったら、結果入力に理由が出る（開いたままなので直して確定できる）
    renderAll(); // 確定ボタンはアラートを描き直さない＝直した件をすぐ消す
  }
  /** §127 アラートの欄から投資額を保存（予想入力のカードを開かなくてよい＝トークのレースを動かさない） */
  function saveGapInvest(g, v) {
    if (!(v > 0)) return false;
    var entry = ensurePredEntry(g.key, g.pid);
    entry.investInput = v;
    var d = predDrafts[draftKey(g.key, g.pid)];
    if (d) d.invest = String(v); // 書きかけの下書きがあっても投資だけは今の値に
    save();
    renderAll();
    return true;
  }
  /** 集計待ちのレースを結果入力に開く（警告バーのタップとアラートの「このレースを開く」で共用） */
  function openRefundGap(gap) {
    var parts = gap.key.split("|");
    var idx = -1;
    state.venues.forEach(function (v, i) { if (v.name === parts[0]) idx = i; });
    if (idx < 0 && !SPLIT) return; // §121 SPLIT（本番）は結果入力だけ開く＝場が本日の場から外れていても開ける
    if (SPLIT) { // §58 トークのレースは動かさず、結果入力だけそのレースへ（放送のレースを手で選び直した扱い）
      resPin = gap.key; resDirty = false;
      var rcard = $("result-target") && $("result-target").closest("details");
      if (rcard) rcard.open = true;
      renderResultForm(); refreshResultFire();
      if (rcard) rcard.scrollIntoView({ behavior: "smooth" });
      return;
    }
    state.activeVenue = idx;
    state.currentRace[parts[0]] = +parts[1];
    manualNav(true); // 回収入力のための手動ジャンプ（FB96）
    save();
    renderAll();
  }
  function checkRefundGaps() {
    var el = $("refund-warn");
    if (!el || !state) return;
    var gaps = refundGaps();
    var igaps = investGaps();
    refundAlertUpdate(gaps.concat(igaps, payGaps())); // §131 公式と違う払戻も同じ通知に // 🔔 新しく集計待ち／投資空の的中になった瞬間に目立つ通知（10/3・§127）
    if (!gaps.length && igaps.length) { // §127 投資空だけ＝バーにもどこの何Rかを出し、タップでアラートを開く
      var ig = igaps[0], ip = ig.key.split("|");
      el.textContent = "⚠ 投資額が未入力" + (ig.miss ? "（不的中）" : "の的中") + "：" + ip[0] + ip[1] + "R（" + ig.pid + "）" +
        (igaps.length > 1 ? " ほか" + (igaps.length - 1) + "件" : "") + " → タップで入力";
      el.classList.remove("hidden");
      el.onclick = function () { refundAlertShow(true); };
      return;
    }
    if (!gaps.length) { el.classList.add("hidden"); el.textContent = ""; el.onclick = null; return; }
    var gap = gaps[0], parts = gap.key.split("|");
    el.textContent = "⚠ 回収額が未入力の的中：" + parts[0] + parts[1] + "R（" + gap.pid + "）" +
      (gaps.length > 1 ? " ほか" + (gaps.length - 1) + "件" : "") + " → タップでこのレースを開く";
    el.classList.remove("hidden");
    el.onclick = function () { openRefundGap(gap); };
  }

  /* 🔔 回収未入力アラート（10/3 Naoto「集計中になったタイミングでコンソールにアラート」）
     10/2夜＝前橋1R（21:09自動取込）・青森2R（21:17）の的中が回収枚数の入力まで2時間前後かかった。
     上の警告バー（#refund-warn）はページ最上部にあり、スクロールしていると目に入らない。
     こちらは画面に固定（CSS position:fixed）で、**新しく集計待ちになった瞬間**に出す（起動直後に残っていた分も）。
     文言＝「〇〇さんの前橋1Rの回収枚数が入力されていません」＋的中買目・払戻・投資＋「このレースを開く」。
     「あとで」で閉じても未入力のままなら REFUND_NAG 分ごとにもう一度出す（&refnag=分・既定10・0で再表示なし）。
     &refalert=0 でアラートごと止める（警告バーは従来どおり） */
  var REFUND_ALERT = params.get("refalert") !== "0";
  var REFUND_NAG_MS = Math.max(0, parseFloat(params.get("refnag") || "10") || 0) * 60000;
  var raSeen = {}, raGaps = [], raDismissedAt = 0, raSig = "";
  function refundAlertUpdate(gaps) {
    var el = $("refund-alert");
    if (!el || !REFUND_ALERT) return;
    raGaps = gaps;
    var ids = {};
    gaps.forEach(function (g) { ids[g.id] = true; });
    Object.keys(raSeen).forEach(function (id) { if (!ids[id]) delete raSeen[id]; }); // 解消した件は忘れる＝同じ件がまた空いたら新規扱い
    if (!gaps.length) { el.classList.add("hidden"); el.innerHTML = ""; raDismissedAt = 0; raSig = ""; return; }
    var fresh = gaps.filter(function (g) { return !raSeen[g.id]; });
    gaps.forEach(function (g) { raSeen[g.id] = true; });
    if (fresh.length) { raDismissedAt = 0; refundAlertShow(true); return; }
    if (!el.classList.contains("hidden")) refundAlertShow(false); // 出ている間は中身だけ追従
  }
  function refundAlertShow(fresh) {
    var el = $("refund-alert");
    if (!el || !raGaps.length) return;
    var sig = raGaps.map(function (g) { return g.id; }).join(",");
    if (!fresh && !el.classList.contains("hidden") && sig === raSig) return; // 同じ中身なら描き直さない（押そうとしたボタンを作り直さない）
    raSig = sig;
    var yen = function (n) { return "¥" + (+n || 0).toLocaleString("ja-JP"); };
    var nInv = raGaps.filter(function (g) { return g.kind === "invest"; }).length;
    var nPay = raGaps.filter(function (g) { return g.kind === "pay"; }).length; // §131
    var nRef = raGaps.length - nInv - nPay;
    var title = nPay === raGaps.length ? "公式の払戻と違うレースがあります"
      : nPay ? "入力を確認してください（" + [nRef ? "回収枚数" : "", nInv ? "投資額" : "", "払戻"].filter(Boolean).join("・") + "）"
      : !nInv ? "回収枚数が入力されていません" : nInv === raGaps.length ? "投資額が入力されていません" : "回収枚数・投資額が入力されていません";
    el.innerHTML = '<div class="ra-title">🔔 ' + title + "</div>" +
      raGaps.map(function (g, i) {
        var parts = g.key.split("|");
        var hits = g.hits.map(function (h) { return esc(h.type + " " + h.comboLabel) + "（払戻 " + yen(h.amount) + "）"; }).join(" / ");
        if (g.kind === "pay") { // §131 公式と違う払戻＝ボタン1つで公式の払戻に直して確定し直す
          return '<div class="ra-item ra-pay">' +
            '<div class="ra-msg">' + esc(parts[0] + parts[1]) + "Rの払戻が公式と違います</div>" +
            '<div class="ra-sub">' + g.diffs.map(function (d) { return esc(d.label) + " 確定 " + yen(d.mine) + " → 公式 " + yen(d.off); }).join(" ／ ") + "</div>" +
            '<button type="button" class="btn small ra-repay" data-i="' + i + '">公式の払戻で確定し直す</button></div>';
        }
        if (g.kind === "invest") { // §127 どこの何Rの誰の投資かを明示し、その場で入れられる（トークのレースは動かさない）
          return '<div class="ra-item ra-inv">' +
            '<div class="ra-msg">' + esc(g.pid) + "さんの" + esc(parts[0] + parts[1]) + "Rの投資額が入力されていません" + (g.miss ? "（不的中）" : "") + "</div>" +
            '<div class="ra-sub">' + (g.miss ? "買目 " + g.points + "点・結果 " + esc(g.order || "-") : "的中 " + hits) + "</div>" +
            '<div class="ra-invrow"><span class="ra-invlbl">' + esc(parts[0] + parts[1]) + 'Rの投資</span><input type="number" class="ra-invin" data-i="' + i + '" min="0" step="100" inputmode="numeric"><span>円</span>' +
            '<button type="button" class="btn small ra-invsave" data-i="' + i + '">保存</button></div></div>';
        }
        return '<div class="ra-item">' +
          '<div class="ra-msg">' + esc(g.pid) + "さんの" + esc(parts[0] + parts[1]) + "Rの回収枚数が入力されていません</div>" +
          '<div class="ra-sub">的中 ' + hits + "　投資 " + yen(g.invest) + "</div>" +
          '<button type="button" class="btn small ra-open" data-i="' + i + '">このレースを開く</button></div>';
      }).join("") +
      '<div class="ra-foot"><button type="button" class="btn small ra-later">あとで' +
      (REFUND_NAG_MS ? "（" + (REFUND_NAG_MS / 60000) + "分後にもう一度）" : "") + "</button></div>";
    el.classList.remove("hidden");
    el.classList.toggle("fresh", !!fresh);
    el.querySelectorAll(".ra-open").forEach(function (b) {
      b.addEventListener("click", function () {
        var g = raGaps[+b.getAttribute("data-i")];
        raDismissedAt = Date.now(); el.classList.add("hidden");
        if (g) openRefundGap(g);
      });
    });
    el.querySelectorAll(".ra-repay").forEach(function (b) { // §131
      b.addEventListener("click", function () {
        var g = raGaps[+b.getAttribute("data-i")];
        if (g) resettleOfficial(g);
      });
    });
    el.querySelectorAll(".ra-invsave").forEach(function (b) {
      var i = +b.getAttribute("data-i");
      var inp = el.querySelector('.ra-invin[data-i="' + i + '"]');
      var go = function () {
        var g = raGaps[i], v = Math.round(+(inp && inp.value) || 0);
        if (!g) return;
        if (!(v > 0)) { if (inp) { inp.classList.add("pf-missing"); inp.focus(); } return; }
        saveGapInvest(g, v); // 保存→renderAll で一覧が更新される（回収も空ならすぐ「回収枚数」の件として出直す）
      };
      b.addEventListener("click", go);
      if (inp) inp.addEventListener("keydown", function (e) { if (e.key === "Enter") go(); });
    });
    var later = el.querySelector(".ra-later");
    if (later) later.addEventListener("click", function () { raDismissedAt = Date.now(); el.classList.add("hidden"); });
  }
  function refundAlertTick() {
    var el = $("refund-alert");
    if (!el || !REFUND_ALERT || !REFUND_NAG_MS || !raGaps.length || !raDismissedAt) return;
    if (!el.classList.contains("hidden")) return;
    if (Date.now() - raDismissedAt >= REFUND_NAG_MS) refundAlertShow(true);
  }
  setInterval(refundAlertTick, 15000);

  /* サブ（NEXT）の既定＝ON（9/9・§10項100）：席に座っている配信者にサブの設定が無ければ、
     「別場の・未発走の・最も早いレース」の場を自動で入れる（①トークの ensureTalkRaces と同じ「未設定なら補完」）。
     ⚠️9/9以前は「新しい日を開始」（raceSubByを引き継がない）とシフト交代（キー＝配信者名）のたびに
        全席が黙って「なし」に落ち、畳まれた穴（項98）に下のページ背景が透けていた（白帯4回目・朝も夜も）。
     人が「なし」を選んだ席（SUB_OFF）と選択済みの席は触らない。時刻表が無い間は何もしない（純関数側で判定） */
  function ensureSubDefaults() {
    if (SPLIT) return false; // §58 NEXT枠はオーバーレイが自動計算＝raceSubBy・場ごとのRを書かない
    if (!state || !timetable || !state.venues.length || !state.racers.length) return false;
    return window.Derive.ensureSub(state, selectedRaces(), nowSec());
  }

  /* ---------- 描画一括 ---------- */
  function renderAll() {
    teamRender(); // 12/29 俺たちの買い目
    if (ensureSubDefaults()) save(); // 安全網（時刻表の到着後など）。save() は renderAll を呼ばないので再帰しない
    renderVenueRow();
    renderCampQuick();
    renderSwitcher();
    renderRaceChips();
    renderRaceSubRow();
    renderPredTarget();
    renderPredForms();
    renderResultForm();
    renderHitAdmin();
    renderSettings();
    renderDiag();
    checkNewDay();
    checkRefundGaps();
    tickStatus();
    // 初回（場未選択）は本日設定を自動で開く
    if (state && !state.venues.length) $("setup-card").open = true;
  }

  /* ---------- 起動 ---------- */
  if (!KEY) $("key-warn").classList.remove("hidden");
  $("btn-key-save").addEventListener("click", function () {
    var v = $("key-input").value.trim();
    if (!v) return;
    localStorage.setItem("console_key", v);
    location.reload();
  });

  window.Sync.initChannel(function (msg) { // pong受信でbcAliveが立つ
    // ②レース観戦が表示された瞬間（オーバーレイからのBC通知・8/9 FB96）＝
    // タイマー基準の「映像に映っているはずのレース」へ盤面を合わせる。
    // 直前45秒以内に手動で盤面を触っていたら手動優先（特別なレースを出したまま切り替えられる）
    if (msg && msg.type === "sceneShown" && msg.scene === "race") {
      if (SPLIT) return; // §58 ②を開いてもトークのレースは動かさない（②は放送のレースを自分で計算）
      if (lastManualNavSec >= 0 && nowSec() - lastManualNavSec < 45) return;
      alignBoard(window.Derive.videoRaceAt(selectedRaces(), nowSec(), ALIGN_LIVE));
    }
  });

  /* ---------- コンソールの自動更新（9/25 Naoto「入力中でない・未保存の予想が無いなら自動更新で大丈夫」） ----------
     新しい版を公開したら、福岡で手動の再読み込みをしなくてもコンソールが自分で読み直す。
     ⚠️読み直すのは「入力中でない」かつ「未保存の入力が無い」ときだけ。未保存の予想・結果はコンソールの
       メモリにしか無く、読み直すと消えるため。条件がそろうまで5秒ごとに待ち直す（あきらめない）。
     版の検知＝公開中の console.html を60秒ごとに取り直し、中の console.js?v=<版> と、自分が読み込んだ
       console.js の ?v= を比べる。公開.ps1（全体）も公開_指定ファイルのみ.ps1も console.html に版を刻印する
       ＝🔴指定ファイル公開のときは console.html を必ず一緒に上げる（上げないと版が変わらず検知しない）。
       version.json の版は見ない＝オーバーレイの自動更新とは切り離してある。
     安全網（autoupdate.js と同じ考え方）：同じ版への試行は2回まで・読み直しの間隔は最短120秒・
       移動先の本文に新版の刻印があることを確かめてから移動・URLに &au=0 で無効・version.json の pause:true で停止。
       未刻印（ローカル・検証ハーネス）と file:// では何もしない。
     読み直した後に戻すもの＝スクロール位置・カードの開閉・予想入力の入力先固定（sessionStorage 経由）。
     検証用＝&debug=1 のときだけ &cufast=1（初回3秒・周期5秒）と &cuown=<版>（自分の版を偽装）が効く */
  var CU_DEBUG = params.get("debug") === "1";
  var CU_OWN = (function () {
    if (CU_DEBUG && params.get("cuown")) return params.get("cuown");
    var sc = document.querySelector('script[src*="console.js"]');
    var m = sc && /[?&]v=([0-9A-Za-z._-]+)/.exec(sc.getAttribute("src") || "");
    return m ? m[1] : "";
  })();
  var CU_FAST = CU_DEBUG && params.get("cufast") === "1";
  var cuPending = null;   // 検知した新しい版
  var cuBusy = false;     // 移動手続きの多重起動防止
  var cuWait = null;      // 条件待ちのタイマー（1本だけ）
  function cuSS(k, v) {
    try { if (v === undefined) return sessionStorage.getItem(k); sessionStorage.setItem(k, v); } catch (e) { return null; }
  }
  function cuGet(url, cb) { // タイムアウト付きGET。失敗は cb(0, "")
    try {
      var x = new XMLHttpRequest();
      x.open("GET", url, true);
      x.timeout = 10000;
      x.onload = function () { cb(x.status, x.responseText || ""); };
      x.onerror = x.ontimeout = x.onabort = function () { cb(0, ""); };
      x.send();
    } catch (e) { cb(0, ""); }
  }
  /** 入力中＝文字を打つ欄（テキスト・数値・テキストエリア・セレクト）にカーソルがある。チェックボックスやボタンは入力中に数えない */
  function cuTyping() {
    var ae = document.activeElement;
    if (!ae) return false;
    if (ae.tagName === "TEXTAREA" || ae.tagName === "SELECT") return true;
    if (ae.tagName === "INPUT") return !/^(checkbox|radio|button|submit|reset|hidden)$/i.test(ae.type || "");
    return false;
  }
  /** 読み直すと消える入力があるか。
      ⚠️予想の下書き（predDrafts）は画面を描くたびに全カード分が作られる＝「下書きがある」だけでは判定できない。
        保存値と中身が違うものだけを未保存とする（「未保存」表示＝updatePredInfo の dirty と同じ比べ方）。
        note予想チェックだけは、保存値が無いカードでは勝負レース照合の既定値と比べる（読み直しても同じ既定値に戻るため） */
  function cuUnsavedWhy() { // 未保存の理由（無ければ空文字）
    if (!state) return "";
    if (saveRunning || savePending) return "saving";         // 保存の送信中＝終わるまで待つ
    if (resDirty) return "result";                            // 結果入力の途中
    if (document.querySelector(".ore-guard")) return "oreguard"; // 俺たち目の確認バーが出ている
    var why = "";
    Object.keys(predDrafts).some(function (dk) {
      var d = predDrafts[dk];
      if (!d) return false;
      var sp = dk.indexOf("\u0000"); // ⚠️draftKey の区切りは生のNUL文字（スペースに見えるが違う）
      var key = dk.slice(0, sp), rid = dk.slice(sp + 1);
      var saved = (((state.preds || {})[key] || {}).byRacer || {})[rid];
      var sv = saved || {};
      if ((d.text || "") !== (sv.text || "")) why = "text";
      else if (String(d.invest || "") !== (sv.investInput ? String(sv.investInput) : "")) why = "invest";
      else if (String(d.ore || "").trim() !== (sv.oreTachi || "")) why = "ore";
      else {
        var rc = (state.racers || []).filter(function (r) { return r.id === rid; })[0];
        var defNote = saved ? !!saved.isNote : isNoteRaceDefault(key, rc);
        if (!!d.note !== defNote) why = "note";
      }
      if (why) why += " " + dk;
      return !!why;
    });
    return why;
  }
  function cuUnsaved() { return !!cuUnsavedWhy(); }
  if (CU_DEBUG) window.__cu = { own: CU_OWN, typing: cuTyping, unsaved: cuUnsaved, why: cuUnsavedWhy, state: function () { return state; }, render: function () { renderAll(); } };
  function cuTarget(v) { // 今のパラメータ（key 等）を保ったまま v だけ差し替える。検証用の cuown は落とす＝ループしない
    var p2 = new URLSearchParams(location.search);
    p2.set("v", v);
    p2.delete("cuown");
    return location.pathname + "?" + p2.toString() + (location.hash || "");
  }
  function cuTry() {
    if (!cuPending || cuBusy) return;
    var v = cuPending;
    var tried = parseInt(cuSS("cu_try_" + v) || "0", 10);
    var last = parseInt(cuSS("cu_last") || "0", 10);
    if (tried >= 2) return;                                   // 同じ版に2回失敗＝旧版のまま動き続ける
    if (Date.now() - last < 120000) { cuLater(); return; }    // 間隔の下限
    if (cuTyping() || cuUnsaved()) { cuLater(); return; }     // 入力中・未保存＝待ち直す
    cuBusy = true;
    var url = cuTarget(v);
    cuGet(url, function (status, text) {
      cuBusy = false;
      // XHRの往復の間に打ち始めた・さらに新しい版が出た、なら移動しない
      if (cuPending !== v) return;
      if (cuTyping() || cuUnsaved()) { cuLater(); return; }
      if (status !== 200 || text.indexOf("console.js?v=" + v) === -1) { cuLater(); return; } // 配信前・ネット断＝移動しない
      cuSS("cu_try_" + v, String(tried + 1));
      cuSS("cu_last", String(Date.now()));
      var opens = [];
      document.querySelectorAll("details.card").forEach(function (dt) { opens.push(dt.open ? 1 : 0); });
      cuSS("cu_restore", JSON.stringify({ y: window.scrollY || 0, open: opens, ev: editVenue, er: editRace }));
      try { console.log("[console-update] " + CU_OWN + " → " + v); } catch (e) {}
      location.replace(url);
    });
  }
  function cuLater() {
    if (cuWait) return;
    cuWait = setTimeout(function () { cuWait = null; cuTry(); }, 5000);
  }
  function cuTick() {
    cuGet("version.json?aucb=" + Date.now(), function (st1, t1) {
      try { if (st1 === 200 && JSON.parse(t1).pause) return; } catch (e) {}  // 遠隔キルスイッチ
      cuGet(location.pathname + "?aucb=" + Date.now(), function (status, text) {
        if (status !== 200) return;
        var m = /console\.js\?v=([0-9A-Za-z._-]+)/.exec(text);
        if (!m || m[1] === CU_OWN) return;
        cuPending = m[1];
        cuTry();
      });
    });
  }
  /** 読み直し直後に、スクロール位置・カードの開閉・入力先固定を戻す（初回の描画の後に1回だけ呼ぶ） */
  function cuRestore() {
    var raw = cuSS("cu_restore");
    if (!raw) return;
    try { sessionStorage.removeItem("cu_restore"); } catch (e) {}
    var r = null;
    try { r = JSON.parse(raw); } catch (e) { return; }
    if (!r) return;
    var dts = document.querySelectorAll("details.card");
    (r.open || []).forEach(function (o, i) { if (dts[i]) dts[i].open = !!o; });
    if (r.ev && state && state.venues.some(function (v) { return v.name === r.ev; })) {
      editVenue = r.ev;
      editRace = r.er || null;
      renderAll();
    }
    setTimeout(function () { window.scrollTo(0, r.y || 0); }, 300);
  }
  if (CU_OWN && location.protocol !== "file:" && params.get("au") !== "0") {
    setTimeout(function () { cuTick(); setInterval(cuTick, CU_FAST ? 5000 : 60000); }, CU_FAST ? 3000 : 20000);
  }

  /* 起動時のstate読み込み。**失敗しても空のstateで確定させない**（8/12）。
     以前は失敗時に既定state（場もレースも空）を入れて描いていたため、
     そのまま何か操作すると**本物のstateを空で上書きしてしまう**危険があった
     （GASの転送先がときどき404を返すので、実際に起こりうる）。
     読めるまで5秒ごとに再試行し、それまでは保存を止める（stateLoaded）。 */
  function loadState() {
    window.Sync.fetchState().then(function (s) {
      /* 10/3（要件定義§120）GASは書き込みの最中に読まれると「データなし（null）」を返すことがある。
         本番はもう初期化済み＝null は空振り＝失敗と同じ扱いで読み直す（空の器から始めて保存すると当日分を空で上書きする）。
         本当に空から始めたいとき（新しいGAS・テスト接続）だけ従来どおり＝テスト接続か &initstate=1 */
      if (!s && !(window.APP_CONFIG && window.APP_CONFIG.IS_TEST_BACKEND) && params.get("initstate") !== "1") {
        throw new Error("保存データが読めませんでした（空の応答）");
      }
      if (s) {
        var base = window.Derive.defaultState(todayStr());
        state = Object.assign({}, base, s);
        state.cfg = Object.assign({}, base.cfg, s.cfg || {});
        state.ad = Object.assign({}, base.ad, s.ad || {});
        window.Derive.normalizeState(state);
      } else {
        state = window.Derive.defaultState(todayStr());
      }
      stateLoaded = true;
      setSync("ok", "接続OK（rev " + (state.rev || 0) + "）");
      if (sortVenuesHeld()) save(); // 時刻表が先に着いていた場合（9/26・開催の早い順）
      renderAll();
      autoVenueTick();
      cuRestore(); // 自動更新で読み直した直後なら、画面の状態を戻す（9/25）
      pollResults();
      autoMissTick(); // 前日の積み残し・閉じていた間の分（9/30）
    }).catch(function (e) {
      setSync("err", "GAS接続失敗: " + e.message + "　再試行中…（つながるまで保存しません）");
      // 画面が真っ白にならないよう仮の器だけ用意する。stateLoadedは立てない＝保存は止まったまま
      if (!state) { state = window.Derive.defaultState(todayStr()); renderAll(); }
      setTimeout(loadState, 5000);
    });
  }
  loadState();

  /* タイムテーブル：失敗したら15秒後に自動リトライ＋10分ごとに定期再取得。
     （旧実装は起動時1回きり・失敗すると無言でチップが空のままになるバグがあった） */
  function loadTimetable() {
    window.Sync.fetchTimetable(0).then(function (t) {
      timetable = t;
      mttSync(); // 時刻表の貼り付け（12/29）
      // 押した順で保存済みの本日の場（9/26以前・旧版コンソールの操作）も開催順へ。stateが読めるまでは触らない
      if (stateLoaded && sortVenuesHeld()) save();
      renderAll();
      autoVenueTick();
      pollResults();
    }).catch(function () {
      setTimeout(loadTimetable, 15000);
    });
  }
  loadTimetable();
  setInterval(loadTimetable, window.APP_CONFIG.TT_POLL_MS || 600000);

  /* ══════════ 時刻表の貼り付け（12/29 Naoto・KEIRIN.JP停止中のつなぎ） ══════════
     GASが manualMode を返す間だけカードを出す。1行＝場,R,発走[,車数[,グレード]]（前のタイマー用CSVがそのまま使える） */
  var MTT_VENUES = "函館 青森 いわき平 弥彦 前橋 取手 宇都宮 大宮 西武園 京王閣 立川 松戸 千葉 川崎 平塚 小田原 伊東 静岡 名古屋 岐阜 大垣 豊橋 富山 松阪 四日市 福井 奈良 向日町 和歌山 岸和田 玉野 広島 防府 高松 小松島 高知 松山 小倉 久留米 武雄 佐世保 別府 熊本".split(" ");
  /* ══════════ 俺たちの買い目（12/29 侑司の依頼・KEIRINグランプリ用） ══════════
     state.team に入れて保存するだけ＝予想・精算（preds）とは別。書きかけは「画面に出す」を押すまでOBSに出ない */
  var TEAM_DAYS = ["20261230"], teamDirty = false, teamRaceSig = "";
  function teamOn() { return params.get("team") === "1" || TEAM_DAYS.indexOf(todayStr()) >= 0 || !!(window.APP_CONFIG && window.APP_CONFIG.IS_TEST_BACKEND); }
  function teamInvest() { return +String($("team-invest").value).normalize("NFKC").replace(/[^0-9]/g, "") || 0; }
  function teamInfo() {
    var key = $("team-race").value, p = window.Keirin.parsePrediction($("team-text").value, "3連単", autoCars(key), window.Derive.absentOf(state, key));
    var bad = p.lines.filter(function (l) { return !l.ok; }).map(function (l) { return l.memo || l.raw; }), t = state.team;
    $("team-info").textContent = (p.points ? "合計 " + p.points + "点" : "") + (bad.length ? "　⚠ 買い目として読めない行（文字のまま出ます）：" + bad.join(" ／ ") : "") + (teamDirty && t && t.on ? "　✏ まだ画面には出ていない変更があります" : "");
    $("team-show").textContent = t && t.on ? "画面の内容を更新" : "画面に出す";
    $("team-show").disabled = !key || !$("team-text").value.trim();
    $("team-hide").disabled = !(t && t.on);
    $("team-status").textContent = t && t.on ? "📺 出しています" : "出していません";
  }
  function teamRender() {
    var on = !!(state && stateLoaded && timetable && teamOn());
    $("team-card").classList.toggle("hidden", !on);
    if (!on) return;
    var t = state.team && state.team.date === state.date ? state.team : null, sel = $("team-race"), keys = [], def = "";
    (timetable.venues || []).forEach(function (v) { v.races.forEach(function (r) { keys.push([v.name + "|" + r.no, v.name + " " + r.no + "R（" + r.start + "）"]); if (v.name === "いわき平") def = v.name + "|" + r.no; }); });
    var sig = JSON.stringify(keys), cur = sel.value;
    if (sig !== teamRaceSig) { teamRaceSig = sig; sel.innerHTML = keys.map(function (k) { return '<option value="' + esc(k[0]) + '">' + esc(k[1]) + "</option>"; }).join(""); sel.value = cur || def; }
    if (!teamDirty && t) { sel.value = t.key; $("team-text").value = t.text; $("team-invest").value = t.invest ? t.invest.toLocaleString("ja-JP") : ""; }
    teamInfo();
  }
  ["team-race", "team-text", "team-invest"].forEach(function (id) { $(id).addEventListener("input", function () { teamDirty = true; teamInfo(); }); });
  $("team-show").addEventListener("click", function () {
    var key = $("team-race").value; if (!key || !$("team-text").value.trim()) return;
    state.team = { date: state.date, key: key, title: state.date === "20261230" && key.indexOf("いわき平|") === 0 && key === teamLast("いわき平") ? "KEIRINグランプリ2026" : "", text: $("team-text").value.trim(), invest: teamInvest(), cars: autoCars(key), on: true };
    teamDirty = false; save(); teamRender();
  });
  $("team-hide").addEventListener("click", function () { if (!state.team) return; state.team.on = false; teamDirty = false; save(); teamRender(); });
  function teamLast(name) { var r = venueRaces(name); return r.length ? name + "|" + r[r.length - 1].no : ""; }
  /* 並びの手入力（12/29）＝「147 26 35」。確定（Enter・欄を離れる）で state.narabi に保存＝OBSに即反映。空にすると消える */
  function mttNbSync(key) {
    var on = !!(key && timetable && timetable.manualMode), el = $("mtt-nb-in");
    $("mtt-nb").classList.toggle("hidden", !on);
    if (!on || (document.activeElement === el && el.getAttribute("data-key") === key)) return;
    if (el.getAttribute("data-key") !== key) $("mtt-nb-hint").textContent = "";
    el.setAttribute("data-key", key);
    el.value = (state.narabi || {})[key] || "";
  }
  $("mtt-nb-in").addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.isComposing) this.blur(); });
  $("mtt-nb-in").addEventListener("change", function () {
    var key = this.getAttribute("data-key"), hint = $("mtt-nb-hint");
    if (!key || !state) return;
    var g = this.value.normalize("NFKC").split(/[^0-9]+/).filter(Boolean), all = g.join(""), n = autoCars(key), bad = "";
    all.split("").forEach(function (c, i) { if (+c < 1 || +c > n) bad = c + "番車はいません（" + n + "車立て）"; else if (all.indexOf(c) !== i) bad = c + "番車が2回あります"; });
    if (bad) { hint.textContent = "❌ 保存していません：" + bad; return; }
    if (!state.narabi) state.narabi = {};
    if (g.length) state.narabi[key] = g.join(" "); else delete state.narabi[key];
    this.value = g.join(" ");
    hint.textContent = !g.length ? "並びを消しました" : all.length < n ? "✅ 保存しました（⚠ " + (n - all.length) + "車ぶん入っていません）" : "✅ 保存しました";
    save(); renderAll();
  });
  var mttOpened = false; // ふだんは閉じておき、時刻表が空のときだけ1回自動で開く（12/29 Naoto）
  var mttDay = 0, mttDirty = false, mttBusy = false, mttSeq = 0;
  function mttDate(day) { var d = new Date(); d.setDate(d.getDate() + day); return "" + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()); }
  function mttParse(text) {
    var by = {}, order = [], errors = [], warns = [];
    String(text || "").split(/\r?\n/).forEach(function (raw, i) {
      var line = raw.normalize("NFKC").replace(/^\uFEFF/, "").replace(/、/g, ",").trim();
      if (!line || /^venue\s*,/i.test(line)) return;
      var c = line.split(/[,\t]/).map(function (x) { return x.trim(); });
      var name = c[0], no = +String(c[1] || "").replace(/R$/i, ""), tm = String(c[2] || "").match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
      var cars = c[3] ? +c[3].replace(/車$/, "") : 7;
      var bad = !name || name.length > 10 || /[|<>"&]/.test(name) ? "場名" : !(no >= 1 && no <= 12 && no % 1 === 0) ? "レース番号" :
        !tm || +tm[1] > 23 || +tm[2] > 59 ? "発走時刻" : !(cars >= 4 && cars <= 9 && cars % 1 === 0) ? "車数" : "";
      if (bad) { errors.push((i + 1) + "行目の" + bad + "が読めません：" + line); return; }
      if (!by[name]) {
        by[name] = { name: name, grade: "", races: [] }; order.push(name);
        if (MTT_VENUES.indexOf(name) < 0) warns.push("「" + name + "」は競輪場の名前と一致しません（打ち間違いでないか確認）");
      }
      if (by[name].races.some(function (r) { return r.no === no; })) { errors.push((i + 1) + "行目：" + name + no + "Rが2回あります"); return; }
      if (c[4]) by[name].grade = c[4].slice(0, 20);
      by[name].races.push({ no: no, start: pad2(+tm[1]) + ":" + tm[2], cars: cars });
    });
    var venues = order.map(function (n) { by[n].races.sort(function (a, b) { return a.no - b.no; }); return by[n]; });
    venues.forEach(function (v) {
      for (var i = 1; i < v.races.length; i++) if (timeToSec(v.races[i].start) <= timeToSec(v.races[i - 1].start)) warns.push(v.name + v.races[i].no + "Rの時刻が前のレースより早い（または同じ）です");
      if (v.races[0].no !== 1 || v.races[v.races.length - 1].no !== v.races.length) warns.push(v.name + "のレース番号が飛んでいます");
    });
    return { venues: venues, errors: errors, warns: warns };
  }
  function mttText(t) {
    var out = [];
    ((t && t.source === "manual" && t.venues) || []).forEach(function (v) {
      v.races.forEach(function (r) { out.push([v.name, r.no, r.start, r.cars || 7].concat(v.grade ? [v.grade] : []).join(",")); });
    });
    return out.join("\n");
  }
  function mttPreview() {
    var p = mttParse($("mtt-text").value), el = $("mtt-preview");
    el.innerHTML = p.errors.map(function (x) { return "❌ " + esc(x); }).concat(p.warns.map(function (x) { return "⚠ " + esc(x); }),
      p.venues.map(function (v) {
        var cs = v.races.map(function (r) { return r.cars; }).filter(function (x, i, a) { return a.indexOf(x) === i; }).join("・");
        return esc(v.name) + "　" + v.races.length + "レース　" + v.races[0].start + "〜" + v.races[v.races.length - 1].start + "　" + cs + "車";
      })).join("<br>");
    $("mtt-save").disabled = mttBusy || !!p.errors.length || !p.venues.length;
    return p;
  }
  function mttShowDay() {
    $("mtt-day0").classList.toggle("primary", mttDay === 0);
    $("mtt-day1").classList.toggle("primary", mttDay === 1);
    $("mtt-day0").textContent = "今日（" + mttDate(0).slice(4, 6) + "/" + mttDate(0).slice(6) + "）";
    $("mtt-day1").textContent = "明日（" + mttDate(1).slice(4, 6) + "/" + mttDate(1).slice(6) + "）";
  }
  /* 出走表つきの時刻表（12/29）＝得点・年齢・期別・成績を、自動取得と同じ置き場所へ入れる */
  function mttSeed(t) {
    if (!t || t.source !== "manual") return;
    (t.venues || []).forEach(function (v) { (v.races || []).forEach(function (r) {
      if (!r.racers || !r.racers.length) return;
      var sc = {}, ag = {}, cd = {};
      r.racers.forEach(function (p) { if (p.sc) sc[p.no] = p.sc; if (p.age) ag[p.no] = p.age; cd[p.no] = { c: p.rank || "", t: p.term || "", k: p.kyaku || "", st: p.st || [], h: "" }; });
      predNarabiAuto[window.Derive.raceKey(v.name, r.no)] = { val: "", scores: sc, lines: [] };
    }); });
  }
  function mttSync() { // 時刻表が届くたび。編集中の文字は上書きしない
    var on = !!(timetable && timetable.manualMode);
    $("mtt-card").classList.toggle("hidden", !on);
    if (!on) return;
    mttSeed(timetable);
    var n = (timetable.venues || []).length;
    if (!n && !mttOpened) { mttOpened = true; $("mtt-card").open = true; }
    $("mtt-status").textContent = n ? "今日：" + n + "場 入っています" : "⚠ 今日の時刻表が空です";
    mttShowDay();
    if (mttDay === 0 && !mttDirty && !mttBusy) { $("mtt-text").value = mttText(timetable); mttPreview(); }
  }
  function mttPick(day) {
    if (mttBusy || day === mttDay) return;
    if (mttDirty && !window.confirm("書きかけの時刻表を消して、日にちを切り替えますか？")) return;
    mttDay = day; mttDirty = false; mttShowDay();
    var seq = ++mttSeq;
    if (day === 0) { mttSync(); return; }
    $("mtt-text").value = ""; mttPreview();
    window.Sync.fetchTimetable(1).then(function (t) {
      if (seq !== mttSeq || mttDay !== 1 || mttDirty) return;
      $("mtt-text").value = mttText(t); mttPreview();
    }).catch(function () { if (seq === mttSeq) $("mtt-preview").textContent = "明日の分を読めませんでした（貼り付けはできます）"; });
  }
  $("mtt-day0").addEventListener("click", function () { mttPick(0); });
  $("mtt-day1").addEventListener("click", function () { mttPick(1); });
  $("mtt-text").addEventListener("input", function () { mttDirty = true; mttPreview(); });
  $("mtt-save").addEventListener("click", function () {
    var p = mttPreview(), day = mttDay;
    if (p.errors.length || !p.venues.length || mttBusy) return;
    if (!KEY) { $("mtt-preview").textContent = "書込キーが未設定のため保存できません"; return; }
    mttBusy = true; $("mtt-save").disabled = true; $("mtt-text").disabled = true; $("mtt-save").textContent = "保存中…";
    var msg = "";
    window.Sync.post({ key: KEY, action: "setManualTT", date: mttDate(day), venues: p.venues }).then(function (j) {
      if (!j.ok) throw new Error(j.error || "保存できませんでした");
      mttDirty = false;
      msg = "✅ 保存しました（OBSの画面には最大10分で出ます）";
      if (day === 0) { timetable = j.timetable; mttSeed(timetable); if (stateLoaded && sortVenuesHeld()) save(); if (state) renderAll(); autoVenueTick(); }
    }).catch(function (e) { msg = "❌ 保存できませんでした：" + e.message; }).then(function () {
      mttBusy = false; $("mtt-text").disabled = false; $("mtt-save").textContent = "この時刻表を使う";
      mttSync(); mttPreview();
      $("mtt-preview").innerHTML = esc(msg) + "<br>" + $("mtt-preview").innerHTML;
    });
  });

  /* §129（10/8 えーす要望「欠車なら買い目に反映されないように」）本日の欠車一覧を5分ごとにGASから読み、
     変わったときだけ state.absent（{date, races:{"場|R":[車番]}}）へ書いて保存＝OBS・点数・合成・的中判定が欠車絡みの組を外す。
     時刻表（GAS 3時間キャッシュ）とは別経路＝keirin.jp に「(欠場)」が出てからおおむね5〜10分で反映。&absent=0 で止める */
  var ABSENT_POLL = params.get("absent") !== "0";
  function absentSig(m) {
    return Object.keys(m || {}).sort().map(function (k) { return k + ":" + (m[k] || []).slice().sort(function (a, b) { return a - b; }).join(","); }).join(";");
  }
  function loadAbsent() {
    if (!ABSENT_POLL || !stateLoaded || !state || !window.Sync.fetchAbsent) return;
    window.Sync.fetchAbsent().then(function (a) {
      if (!a || !a.venues || a.date !== state.date) return; // 取れなかった／日付違い（前日のstate）は触らない
      // §134 補充（コンソールの表示だけ・state には書かない）＝変わったときだけレースボタンとアラートを描き直す
      if (!hoju || hoju.date !== a.date || absentSig(hoju.races) !== absentSig(a.hoju || {})) {
        hoju = { date: a.date, races: a.hoju || {} };
        renderRaceChips();
        renderPredTarget();
        renderHoju(predKey());
      }
      var next = a.absent || {};
      var cur = state.absent && state.absent.date === a.date ? state.absent.races : null;
      if (cur && absentSig(next) === absentSig(cur)) return;
      state.absent = { date: a.date, races: next };
      save();
      renderAll();
    }).catch(function () { /* 次の5分で取り直す */ });
  }
  setTimeout(loadAbsent, 8000);
  setInterval(loadAbsent, 300000);

  setInterval(function () { tickStatus(); autoAlignTick(); talkAdvTick(); }, 1000); // 自動追従は毎秒エッジ検知（8/9 FB96）
  // §132 締切・発走・結果確定で「買目が入っていません」の赤枠が変わる＝時間の経過でも描き直す（打っている欄の中身は触らない）
  setInterval(function () {
    if (!ZEROINV || !state) return;
    var k = predKey();
    if (!k) return;
    document.querySelectorAll("#pred-forms [data-racer]").forEach(function (f) { if (f.querySelector(".pf-text")) updatePredInfo(f, k); });
  }, 20000);
  if (AUTOVENUE) setInterval(autoVenueTick, 30000); // §61 本日の場の自動（分単位の判定なので30秒ごとで足りる）
  if (CON2) setInterval(function () { if (state) renderNotePick(); }, 30000); // §62 発走したRを薄くする（描き直さないと薄くならない）
})();

/* §75（9/28 Naoto「本日設定をポチポチすると押した瞬間画面が移動する」）押したカードをその場に留める。
   原因＝押すと予想入力（左列）などが描き直され、ページの高さが縮む → 下の方までスクロールしていると
   ブラウザがスクロール位置を押し戻す（実測：場を1つ外すと本日設定のカードが20px下へずれる・縮む量が大きいほど大きく）。
   対策①押した瞬間にページの高さを固定（body の min-height）＝縮まない＝押し戻されない（下に余白を足すだけでは一番下まで下げていると効かなかった）②押したカードの画面上の位置を3秒間固定
   （描き直しがGASの応答や定期更新で少し遅れて来ても追従）。自分でスクロールしたら即やめる */
(function () {
  var pinEl = null, pinTop = 0, pinUntil = 0, raf = 0;
  function loop() {
    raf = 0;
    if (!pinEl || Date.now() > pinUntil || !document.contains(pinEl)) { pinEl = null; return; }
    var d = pinEl.getBoundingClientRect().top - pinTop;
    if (Math.abs(d) >= 1) window.scrollBy(0, d);
    raf = requestAnimationFrame(loop);
  }
  document.addEventListener("pointerdown", function (e) {
    var card = e.target.closest && e.target.closest("main .card");
    if (!card) return;
    pinEl = card; pinTop = card.getBoundingClientRect().top; pinUntil = Date.now() + 3000;
    document.body.style.minHeight = Math.max(document.documentElement.scrollHeight, parseFloat(document.body.style.minHeight) || 0) + "px";
    if (!raf) raf = requestAnimationFrame(loop);
  }, true);
  function stop() { pinEl = null; document.body.style.minHeight = ""; } // 自分でスクロールしたら高さの固定も外す
  window.addEventListener("wheel", stop, { passive: true });
  window.addEventListener("touchmove", stop, { passive: true });
  window.addEventListener("keydown", function (e) {
    if (/^(PageUp|PageDown|Home|End|ArrowUp|ArrowDown| )$/.test(e.key) && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) stop();
  });
})();
/* #57（12/11 ムネオ要望・Naoto決定）数字の欄がホイールや↑↓キーで勝手に増減するのを止める＋俺たち目は半角にそろえる。
   ・ホイール＝数字専用の欄を選んだままポインタが欄の上にあると、ブラウザの標準の動きで1刻みずつ増減する
     （投資は1,000円ずつ）。コンソールをスクロールしようとして金額が変わっていた → 回した瞬間に欄から離す
     ＝金額は変わらず、画面はそのままスクロールする。数字専用の欄すべてが対象
   ・↑↓キー＝投資（.pf-invest）・払戻（.pr-amount）・回収枚数（.sp-refund）では増減させない
   ・俺たち目（.pf-ore）＝全角の数字・ハイフン・空白を半角に置き換える（読み取りはもともと全角でも同じ＝見た目だけ）。
     日本語入力の確定前は触らない（確定した瞬間に置き換え、保存の経路＝input をもう一度流す）
   &numguard=0 で旧 */
(function () {
  if (new URLSearchParams(location.search).get("numguard") === "0") return;
  function isNum(el) { return !!el && el.tagName === "INPUT" && el.type === "number"; }
  document.addEventListener("wheel", function (e) {
    var el = document.activeElement;
    if (isNum(el) && (e.target === el || (el.parentElement && el.parentElement.contains(e.target)))) el.blur();
  }, { capture: true, passive: true });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    var el = e.target;
    if (isNum(el) && /(^|\s)(pf-invest|pr-amount|sp-refund)(\s|$)/.test(el.className)) e.preventDefault();
  }, true);
  function toHalf(s) {
    return String(s).replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xfee0); })
      .replace(/[ー−‐―－]/g, "-").replace(/　/g, " ");
  }
  function fixOre(el) {
    if (!el || !el.classList || !el.classList.contains("pf-ore")) return false;
    var nv = toHalf(el.value);
    if (nv === el.value) return false;
    var a = el.selectionStart, b = el.selectionEnd;
    el.value = nv;
    try { el.setSelectionRange(a, b); } catch (err) {}
    return true;
  }
  document.addEventListener("input", function (e) { if (!e.isComposing) fixOre(e.target); }, true);
  document.addEventListener("compositionend", function (e) {
    var el = e.target;
    if (fixOre(el)) el.dispatchEvent(new Event("input", { bubbles: true }));
  }, true);
})();
