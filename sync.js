/* sync.js — GASとの状態同期＋BroadcastChannel高速経路（コンソール・オーバーレイ共有）
   経路は2段構え：
   ① BroadcastChannel（同一オリジン・OBS内でドック⇔ブラウザソースが通れば即時反映）
   ② GASポーリング（確実な経路・5秒間隔）
   ①はOBSのプロセス分離で通らない可能性があるため（issue #6202）、②が常に土台。 */

(function () {
  var cfg = window.APP_CONFIG || {};
  /* ⚠️チャンネル名はバックエンドごとに分ける（8/12）。
     以前は本番・テストで同名だったため、**テストコンソールの保存通知が本番のオーバーレイにも届いていた**。
     通知は保存の前に投げる楽観送信なので、テストを操作すると本番画面が一瞬テストの内容に変わり、
     次のポーリング（最大5秒）まで戻らない＝配信中にテストを触れない状態だった。
     名前を分ければ、テストと本番は同じOBS内に同居しても互いに干渉しない。 */
  var BC_NAME = "live-sync-v1" + (cfg.IS_TEST_BACKEND ? "-test" : "");

  var SAVE_RETRY = 3;         // 保存のやり直し回数（0.6→1.2→1.8秒と間隔を空ける）
  var SAVE_BACKOFF_MS = 600;
  var READ_RETRY = 2;         // 読み取りのやり直し回数（0.5→1.0秒）
  var READ_BACKOFF_MS = 500;

  /* 読み取りのやり直し（8/12）。
     GASの `/exec` は302で script.googleusercontent.com へ飛ぶが、
     **この転送先がときどき404を返す**（実測：1段目は常に302で、2段目だけ失敗する）。
     Google側の一時的な不安定さなので、少し待って叩き直せば通る。
     ⚠️読み取りは何度やっても副作用が無いので、やり直して安全 */
  function getJson(url, attempt, timeoutMs, toTried) {
    attempt = attempt || 0;
    return fetchWithTimeout(url, timeoutMs).then(asJson).catch(function (e) {
      // §196 時間切れは1回だけすぐ取り直す（GASの順番待ちに1回つかまっても、2回目はふつう1秒で返る）
      if (e && e.isReadTimeout) {
        if (toTried) throw e;
        return getJson(url, attempt, timeoutMs, true);
      }
      if (attempt >= READ_RETRY) throw e;
      return new Promise(function (r) { setTimeout(r, READ_BACKOFF_MS * (attempt + 1)); })
        .then(function () { return getJson(url, attempt + 1, timeoutMs, toTried); });
    });
  }

  /* §196 読み取りの時間切れ（11/17 配信中「結果入力のオッズが自動で入らない・出走表が出たり出なかったり」）。
     GASは保存済みの値を返すだけの問い合わせでも、ときどき処理の始まりまで37〜93秒待たされる（11/17 実測）。
     以前は返事が来るまで待ちっぱなし＝その間コンソールは同じレースを取り直さず、オッズ・結果が空のままだった。
     ⚠️打ち切ってもGAS側の処理は止まらない＝取り直しは1回だけ（雪だるまにしない）。&rdto=0 で旧（待ちっぱなし） */
  var READ_TO = (function () {
    try { return new URLSearchParams(location.search).get("rdto") !== "0"; } catch (e) { return true; }
  })();
  var TO_SHORT = 12000;     // 結果・オッズ・並び（ふだん1〜3秒）
  var TO_ABSENT = 30000;    // 欠車一覧（取り直しで全場を読む回がある）
  var TO_TT = 45000;        // 時刻表（作り直しは keirin.jp 9場直列で20〜40秒＝それより長く）
  function fetchWithTimeout(url, ms) {
    if (!READ_TO || !ms) return fetch(url, { redirect: "follow" });
    var ac = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer;
    var to = new Promise(function (_, rej) {
      timer = setTimeout(function () {
        var err = new Error("GASの返事が" + Math.round(ms / 1000) + "秒来ませんでした");
        err.isReadTimeout = true;
        rej(err); // 先に時間切れで決着させてから止める（AbortError を普通の失敗として数えない）
        if (ac) { try { ac.abort(); } catch (e) {} }
      }, ms);
    });
    var req = fetch(url, ac ? { redirect: "follow", signal: ac.signal } : { redirect: "follow" });
    return Promise.race([req, to]).then(function (r) { clearTimeout(timer); return r; },
      function (e) { clearTimeout(timer); throw e; });
  }

  /* GASは混雑・エラー・権限切れのとき、JSONではなく**HTMLのエラーページ**を返す。
     そのまま r.json() に渡すと「Unexpected token '<'」という中身の分からない例外になり、
     生HTMLの断片が画面に出てしまう（8/12・コンソールの保存失敗として実際に発生）。
     ここで1か所に集約し、短く意味の分かるエラーへ翻訳する。 */
  function asJson(r) {
    return r.text().then(function (t) {
      try { return JSON.parse(t); }
      catch (e) {
        var why = r.status === 401 || r.status === 403 ? "権限（再承認が要るかも）"
          : r.status >= 500 ? "GAS側のエラー"
          : "混雑かエラーページ";
        throw new Error("GASがJSONを返しませんでした（HTTP " + r.status + "・" + why + "）");
      }
    });
  }

  var Sync = {
    channel: null,
    lastRev: 0,
    bcAlive: false, // BroadcastChannelで受信実績があるか（B2テストの観測点）

    /* ---------- BroadcastChannel ---------- */
    initChannel: function (onMessage) {
      if (typeof BroadcastChannel === "undefined") return null;
      try {
        this.channel = new BroadcastChannel(BC_NAME);
        var self = this;
        this.channel.onmessage = function (ev) {
          var msg = ev.data || {};
          if (msg.type === "state" || msg.type === "pong" || msg.type === "ping") self.bcAlive = true;
          if (msg.type === "ping" && self.channel) self.channel.postMessage({ type: "pong" });
          if (onMessage) onMessage(msg);
        };
      } catch (e) { this.channel = null; }
      return this.channel;
    },
    broadcast: function (msg) {
      if (this.channel) { try { this.channel.postMessage(msg); } catch (e) {} }
    },

    /* ---------- GAS読み取り ---------- */
    fetchState: function () {
      return getJson(cfg.GAS_URL + "?action=state")
        .then(function (j) {
          if (!j.ok) throw new Error(j.error || "state fetch failed");
          return j.state; // 未初期化ならnull
        });
    },
    fetchTimetable: function (day, refresh) {
      var url = cfg.GAS_URL + "?action=timetable&day=" + (day ? 1 : 0) + (refresh ? "&refresh=1" : "");
      return getJson(url, 0, TO_TT)
        .then(function (j) {
          if (!j.ok) throw new Error(j.error || "timetable fetch failed");
          return j.timetable;
        });
    },
    /** §129 本日の欠車一覧 {date, absent:{"場|R":[車番]}, venues}（GAS 5分キャッシュ・コンソールが5分ごとに読む） */
    fetchAbsent: function () {
      return getJson(cfg.GAS_URL + "?action=absent", 0, TO_ABSENT).then(function (j) {
        if (!j.ok) throw new Error(j.error || "absent fetch failed");
        return j.absent;
      });
    },
    /** 確定済みレース結果の自動取得。[{no, order, names, kimarite, payouts}] */
    fetchResults: function (jo, force) {
      var url = cfg.GAS_URL + "?action=results&jo=" + encodeURIComponent(jo) + (force ? "&force=1" : "");
      return getJson(url, 0, TO_SHORT)
        .then(function (j) {
          if (!j.ok) throw new Error(j.error || "results fetch failed");
          return j.results || [];
        });
    },
    /** 並び予想（ライン）＋競走得点＋年齢の自動取得。
        {narabi:'147 26 35', scores:{車番:'111.72'}, ages:{車番:'36'}} */
    fetchNarabi: function (jo, race) {
      var url = cfg.GAS_URL + "?action=narabi&jo=" + encodeURIComponent(jo) + "&race=" + (+race || 0);
      return getJson(url, 0, TO_SHORT)
        .then(function (j) {
          if (!j.ok) throw new Error(j.error || "narabi fetch failed");
          // lines＝競り込みの並び構造／cards＝車番→{c:級班,t:期別,k:脚質,st:直近4ヶ月10列}（9/25・空席の出走表用。旧GASは返さない＝空）
          return { narabi: j.narabi || "", scores: j.scores || {}, ages: j.ages || {},
            lines: j.lines || [], cards: j.cards || {} };
        });
    },
    /** 買目のリアルタイムオッズ（§13・3連単）。races＝[2,3] → { '2': {st,end,fin,cnt,at,o:{'123':65.1}}|null } */
    fetchOdds: function (jo, races, baseMin) {
      var url = cfg.GAS_URL + "?action=odds&jo=" + encodeURIComponent(jo) + "&races=" + races.join(",") + (baseMin > 0 ? "&base=" + baseMin : ""); // #75 起点の分
      return getJson(url, 0, TO_SHORT)
        .then(function (j) {
          if (!j.ok) throw new Error(j.error || "odds fetch failed");
          return j.odds || {};
        });
    },

    /* ---------- GAS書き込み（コンソール専用・keyが要る） ----------
       Content-Type: text/plain でプリフライトを回避（GASはOPTIONSに応答しないため） */
    post: function (body) {
      return fetch(cfg.GAS_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(body),
        redirect: "follow",
      }).then(asJson);
    },
    /* GASは混雑時にHTMLのエラーページを返したり、ときどき落ちたりする（8/12・実測で本番が36秒や失敗）。
       1回失敗しただけで配信者の入力（予想・結果）が消えるのは配信事故なので、**自動で数回やり直す**。
       同じstateを2回書いてもrevが進むだけで害はない＝やり直して安全な操作。
       @param {number} [attempt] 内部用の試行回数 */
    /** 画面へ即座に流す（保存の完了を待たない・8/6の楽観送信をここへ独立させた）。
        revを外して送る＝受信側の「同一revはスキップ」ガードを通過させるため。

        ⚠️**保存のキューより前に呼ぶこと**（8/12）。以前は saveState の中にあったため、
          前の保存がGAS待ちで走っていると（実測で最大36秒）その間の操作は
          `savePending` に積まれるだけで**通知が出ず、出走表も展開ボードも動かなかった**。
          画面反映と保存は別物＝画面は待たせない。 */
    broadcastState: function (state) {
      var optimistic = Object.assign({}, state);
      delete optimistic.rev;
      this.broadcast({ type: "state", state: optimistic });
    },

    saveState: function (key, state, attempt) {
      var self = this;
      attempt = attempt || 0;
      return this.post({ key: key, action: "setState", state: state }).then(function (j) {
        if (!j.ok) throw new Error(j.error || "save failed");
        state.rev = j.rev;
        self.lastRev = j.rev;
        self.broadcast({ type: "state", state: state }); // rev確定版も送る
        return j.rev;
      }).catch(function (e) {
        // 鍵ちがい等の「やり直しても直らない失敗」は即座に諦める（無駄打ちで混雑を悪化させない）
        if (attempt >= SAVE_RETRY || /key|権限/i.test(e && e.message || "")) throw e;
        self.saveRetries++;
        return new Promise(function (r) { setTimeout(r, SAVE_BACKOFF_MS * (attempt + 1)); })
          .then(function () { return self.saveState(key, state, attempt + 1); });
      });
    },
    saveRetries: 0,   // やり直した回数（診断表示用）

    /* ---------- オーバーレイ用ポーリング ---------- */
    /* 🆕10/27 返事待ちの見張り（10/20〜22 本番GASが遅い＝state 最大49秒の対策・保険）。
       旧＝前の返事を待たずに5秒ごとに送る＝GASが遅いと1枚で何本も重なり、GASの同時実行の上限に詰まってさらに遅くなる（雪だるま）。
       新＝返事が来るまで次を送らない（60秒来なければ見切って送る）／返事にかかった時間が間隔より長いときは、その時間だけ空けてから次。
       ふだん（約1秒）は旧と同じ5秒ごと。?pollguard=0 で旧 */
    startPolling: function (onState, onError) {
      var self = this;
      var guard = new URLSearchParams(location.search).get("pollguard") !== "0";
      var busyAt = 0, nextAt = 0;
      var tick = function () {
        var now = Date.now();
        if (guard && ((busyAt && now - busyAt < 60000) || now < nextAt)) return;
        var mine = busyAt = now;
        self.fetchState().then(function (state) {
          if (state && state.rev !== self.lastRev) {
            self.lastRev = state.rev;
            onState(state, "poll");
          }
          if (onError) onError(null);
        }).catch(function (e) { if (onError) onError(e); }).then(function () {
          if (busyAt !== mine) return; // 見切った後に届いた古い返事
          busyAt = 0;
          var took = Date.now() - mine;
          if (took > (cfg.POLL_MS || 5000)) nextAt = Date.now() + took;
        });
      };
      tick();
      return setInterval(tick, cfg.POLL_MS || 5000);
    },
  };

  window.Sync = Sync;
})();
