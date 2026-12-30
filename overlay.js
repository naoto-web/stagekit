/* overlay.js — オーバーレイ描画エンジン
   URLパラメータ:
     ?scene=talk|race|tenkai|result|brb|ad … このソースが描画するシーン（OBSのシーンごとに1ソース）
     ?theme=a|b|c                  … 配色
     ?debug=1                      … 透過穴の代わりにプレースホルダ表示＋同期状態バッジ
     ?wm=0                         … ヘッダー帯のCTC透かしを非表示（既定＝表示・8/6反転。CTC承認NGなら&wm=0で消す）
     ?fx=<演出キー>                 … 的中演出の抽選をやめて指定の演出を出す（検証用・本番URLには付けない）
                                      rain|yakumono|yakumono_gold|yakumono_rainbow|adjust|slot|sumo
                                      |pray|tea|samba|peye|thanks|morotade|ori|auto
                                      ⚠️テスト接続（?gas=）も**本番と同じ抽選**（8/29〜・旧＝thanks固定8/25）
   データ: GAS状態（5秒ポーリング＋BroadcastChannel即時反映）＋タイムテーブル（10分毎） */

(function () {
  var params = new URLSearchParams(location.search);
  // tenkai＝③レース展開（8/12追加）。中央は透過穴で、展開ボードを別ソースとして下に敷く
  var SCENES = ["talk", "race", "tenkai", "result", "brb", "ad", "prep"]; // #63 配信準備画面＝prep
  var SCENE = SCENES.indexOf(params.get("scene")) >= 0 ? params.get("scene") : "talk";
  var DEBUG = params.get("debug") === "1";
  /* §183 OBSの中で表示倍率がずれたとき、ページ側で打ち消す（11/2 Naoto）。
     11/1 23:30 配信者OBSで①②③が同時に約1.1倍（左上起点・右下が切れる）になった。レース映像・カメラは無事、
     ページ（本番ファイル）は無変更、Naotoのテスト用OBSでは正常＝配信者OBSの中で「このサイトの拡大110%」が
     記憶された事故と判定。Ctrl+0・OBS再起動・ロック解除→「画面に合わせる」のどれでも戻らなかった。
     仕組み＝この画面は1920×1080固定。OBSの中（window.obsstudio）で見えている幅が1920と違えば、
     body を transform で縮めて（または広げて）1920×1080がちょうど収まるようにする。
     getBoundingClientRect は transform 後の見た目の値を返すので、レイアウト値（offsetWidth・clientWidth 等）と
     混ぜて使っている既存コードがずれないよう、倍率で割って元の座標系に戻す。
     普段（幅1920）は何もしない。倍率が途中で変わっても resize で追従する。
     検証＝ブラウザで &fit=1 を付け、Ctrl+ホイールで拡大・縮小しても画面が崩れないこと。
     🔴止める＝ソースURLに &fit=0（デプロイ不要）
     §185（11/2 Naoto「えーす予想の文字の上に線が入ってる」）＝transform で縮めると要素の縁が小数画素になり、
     同色で重なる「カメラ枠の下端｜パネル枠｜帯（panel-head）」の境目に下の色（透過＝OBSの背景・パネルのクリーム）が
     1行だけ透けて薄い筋になる（1745×982 で再現＝検証ハーネス/fit_seam.js）。CSS の zoom は配置そのものを縮めて
     画素に揃えるので境目に隙間が出ない → transform から zoom に変更（普段＝幅1920 のときは何もしないのは同じ）。
     zoom のときの getBoundingClientRect は Chromium 128 以降（zoom 標準化後）は画面座標（縮んだ値）、
     それより前（古い CEF）は縮む前の値を返す＝どちらでも合うように、body の実測（見た目の幅÷レイアウト幅）で割る倍率を決める */
  var FIT = params.get("fit") === "0" ? false : (!!window.obsstudio || params.get("fit") === "1");
  var fitK = 1;
  /* §185 getBoundingClientRect を割る倍率＝標準化後の Chromium では fitK・旧 CEF では 1（fitApply が実測で決める） */
  var fitR = 1;
  var fitOrigRect = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function () {
    var r = fitOrigRect.call(this);
    if (fitR === 1) return r;
    return new DOMRect(r.x / fitR, r.y / fitR, r.width / fitR, r.height / fitR);
  };
  function fitApply() {
    if (!FIT) return;
    var w = window.innerWidth, h = window.innerHeight;
    if (!w || !h) return;
    var k = Math.min(w / 1920, h / 1080);
    if (Math.abs(k - 1) < 0.005) k = 1;
    if (k < 0.5 || k > 2) k = 1;
    if (k === fitK) return;
    fitK = k;
    /* §185 transform（縁の隙間＝薄い筋）→ zoom（配置ごと縮める＝隙間なし）。古い transform の残りは消しておく */
    document.body.style.transformOrigin = "";
    document.body.style.transform = "";
    document.body.style.zoom = k === 1 ? "" : String(k);
    /* 標準化後の Chromium は zoom 後の見た目の幅（1920×k）、旧 CEF は 1920 を返す＝その比で割る */
    var bw = fitOrigRect.call(document.body).width, lw = document.body.offsetWidth || 1920;
    fitR = (k !== 1 && bw > 0 && lw > 0 && Math.abs(bw / lw - 1) > 0.005) ? bw / lw : 1;
    if (DEBUG) console.log("fit", k, w, h, "rect/layout", fitR);
  }
  fitApply();
  window.addEventListener("resize", fitApply);
  /* ②レース観戦の中央ライン＋メンバーカラー枠の太線化（8/13 Naoto案）。
     2026-08-13にテスト検証を経て本番既定ONへ昇格。
     ロールバック＝ソースURLに &v2=0（旧レイアウトへ即復帰・デプロイ不要）。
     &ln=0 … 車番チップの下の苗字だけ消す（ラインと枠はそのまま） */
  var V2 = params.get("v2") !== "0";
  /* ②サブ予想枠の出し方（8/28 §10項86 → 9/7改定 §10項98）。
     枠（182px）が出るとワイプ穴は362px（x1550〜）・畳むと544px（x1368〜）＝OBSのカメラ座標と噛み合う幾何。
     既定＝「その席がサブ場を選んでいる」なら枠を出す／「なし」（未選択・本日の場に無い）なら枠ごと畳んで
     ワイプ全幅（9/7 Naoto依頼「なしにしたのに枠だけ出る」）。席ごとに独立（CSSグリッド・overlay.css参照）。
     ⚠️ただし「メインと同じ場＝丸かぶり」だけは枠を残す（SUB_KEEP_OVERLAP・既定ON）＝夜は自動追従が
        「次に発走する場」を追ってメインと同じ場に落ちるのが常で、その瞬間に畳むとカメラが362幅の運用では
        左182pxが素通し（8/27・8/30の空白事故）。丸かぶりは人の操作でなく自動で起きるので枠を維持し、
        畳むのは人が「なし」を選んだときだけ＝結果が目に見える操作に限る。
     ⚠️帯の色の正体（9/2実測）＝畳んだ穴から透けるのはOBS背景の黒でなく、下に敷かれたレース映像
        ウィンドウ（ブラウザ）のページ背景。カメラが設計どおり1368/544なら透けない。
     経緯＝8/27夜の空白事故→8/28既定ON→8/29既定OFF→8/30夜に再発（丸かぶり）→8/30 23:24既定ON恒久化
        →9/7「なし」だけ畳む方式へ（席ごと独立）。
     切替＝&subfix=1 …常時枠を固定（非常用・8/30〜9/2の既定と同じ）／&subfix=keep …丸かぶりの枠を残す（9/7〜9/25の既定）
     🔄9/25 Naoto「サブがメインと同じ場に移ったら『なし』と同じ挙動に」＝丸かぶりも畳むを既定に（8/29の旧既定へ戻す）。
        9/7に枠を残した理由（自動追従が毎晩丸かぶりを作る）は 9/7 項99 の alignSub が「別場だけ」を選ぶ設計で消えている
        ＝今の丸かぶりは人がメインの場を切り替えたときだけ。⚠️畳んだ穴にカメラが 1550/362 だと左182pxが透ける（8/30・9/9の白帯）
        ＝カメラが設計どおり 1368/544 であることが前提（「なし」を選んだときと同じ前提）。戻すなら &subfix=keep */
  var SUB_FIXED = params.get("subfix") === "1";
  var SUB_KEEP_OVERLAP = params.get("subfix") === "keep";
  /* 苗字は既定ON（8/13 Naoto判断）。出すにはヘッダー行を82pxまで広げる必要があり、
     その差分（約30px）は買い目エリアから借りている＝トレードオフを承知のうえでの選択。
     レース映像に重ねる案は映像利用の条件で不可・予想帯208pxは伸ばせないため他に置き場がない。
     &ln=0 で苗字なし（買い目が元の高さに戻る）へ即ロールバックできる */
  var LINE_NAMES = params.get("ln") !== "0";
  /* note予想レースの予想枠を「燃えるように光る枠」に（9/25 Naoto・🧪試作＝既定OFF）。
     &nfire=1 …note予想の枠だけ点灯（本番化するときの挙動）／&nfire=all …配信者のいる枠を全部点灯（見た目確認用）。
     付けなければ class も付かない＝本番のOBS（URLにnfire無し）の挙動は1文字も変わらない。
     判定＝②③は操作中のメインレースの isNote（見出しの🔥と同じ基準）／①トークは表示中の1〜3場のどれかが note */
  // 9/25 Naoto「俺のOBSのテスト画面で確認したい」＝テストGAS（?gas=）に繋いでいるときだけ既定で &nfire=1 相当。
  // 本番（?gas= なし）は既定OFFのまま。&nfire=0 で明示的に消せる
  // 9/25 Naoto「本番反映お願いします」＝本番も既定ON（試作→本番）。&nfire=0 で消せる・&nfire=all は全枠点灯の確認用
  // 9/26 Naoto「買目や投資額が見えづらいので非公開に」＝既定OFFへ戻す（コードは残置）。&nfire=1 で再び点く
  var NFIRE = params.get("nfire") || "";
  if (NFIRE === "0") NFIRE = "";
  /* 1人配信の空席ワイプに出走表（9/25 Naoto・🧪試作）。①トークの空席（752×423）＝ライン順・直近4ヶ月の10列つき。
     既定ON（9/25 本番化・それまではテストGAS接続時だけ）。&seatcard=0 で消せる（OBSのソースURLだけで戻せる保険）。
     ⚠️10列・級班・競り込みの並びは GAS の narabi 応答の新項目（lines/cards）＝GASが古いと空欄になる */
  // 9/25 Naoto「テスト用OBSでの見え方OK・本番反映お願いします」＝本番も既定ON（本番GASも lines/cards を返す版へ更新）
  var SEATCARD = params.get("seatcard") || "1";
  if (SEATCARD === "0") SEATCARD = "";
  /* 買目のリアルタイムオッズ（9/25 Naoto・要件定義§13・🧪試作）。3連単の行の右端に倍率（1点）／幅（複数点）。
     テストGAS接続時（?gas=）だけ既定ON・本番は既定OFF（本番GASに action=odds が無い）。&odds=1／0 で明示 */
  // 9/25 Naoto「いい感じ・本番反映」＝本番も既定ON（本番GAS v12 に action=odds を追加済み）。&odds=0 で消せる
  /* ②NEXT枠の見せ方（9/26 Naoto「一番狭いところ・もっと見やすく」・要件定義§39）
     既定＝slim（✅9/26本番）＝ごく短いハイフン・バッジ細め（幅85%）・余白を削る・車番は枠いっぱいまで全行同じ大きさ（fitSubGrow）・
     28pxでも1行に入らない長い買目だけ区切りの後ろで折り返す（縞＋字下げ）・合計/投資は「計5点 投¥5,000」の1行・noteは札の右に🔥だけ。
     &subv=tight＝正方形バッジ版／&subv=col＝着順の列（見送り案）／&subv=0＝従来 */
  var SUBV = params.get("subv") || "slim";
  /* #49（11/28 Naoto「3場配信の時、NEXT欄に入らない分は交互に表示」）NEXTに出せるレースが2つ以上なら NXROT 秒ごとに順番に。見出しに「●○」。&nxrot=秒・0 で旧 */
  var NXROT = params.has("nxrot") ? Math.max(0, +params.get("nxrot") || 0) : 15; // 12/5 Naoto「切り替えが頻繁すぎる」8→15秒
  var nxMulti = false, nxTick = 0, nxLast = null, nxPrevKey = {}; // nxMulti＝どこかのNEXT欄が2つ以上を回している／nxLast＝直前に選んだ {i, n}
  /* 🔄11/28 Naoto「ドアがバタンってなるパターン」＝切り替えは2段階：①今の中身が出ていく（.nx-out・0.28秒）→②描き直して新しい中身が入る（.nx-swap）。
     動きの種類＝&nxanim=drop（既定＝11/28 Naoto「C案」・上から落ちて弾む）｜door（左の蝶番でバタン）｜spin（くるっと回転）｜slide（横にスライド） */
  var NXANIM = params.get("nxanim") || "drop"; // 11/28 Naoto「C案でお願いします」＝既定は drop
  document.documentElement.classList.add("nxa-" + NXANIM);
  // 🔄11/28 Naoto「それぞれのアニメーションもっとゆっくり」＝動きの時間の倍率（既定2＝最初の案の2倍の時間）。&nxk=1 で最初の速さ
  var NXK = Math.max(0.3, +params.get("nxk") || 2);
  document.documentElement.style.setProperty("--nxk", String(NXK));
  if (NXROT) setInterval(function () {
    var t = Math.floor(Date.now() / (NXROT * 1000));
    if (t === nxTick || nxTick === -1) return;
    if (!(nxMulti && state && SCENE !== "talk")) { nxTick = t; return; }
    var outs = document.querySelectorAll(".sub-line.nx-rot");
    Array.prototype.forEach.call(outs, function (b) { b.classList.remove("nx-swap"); b.classList.add("nx-out"); });
    nxTick = -1; // 出ていく間は次の判定を止める
    setTimeout(function () {
      nxTick = t;
      Array.prototype.forEach.call(outs, function (b) { b.classList.remove("nx-out"); });
      try { renderPreds(); } catch (e) {}
    }, outs.length ? Math.round(280 * NXK) : 0);
  }, 200);
  // #47（11/28 Naoto「俺たち目のバッジ小さい？」）NEXT枠の俺たち目の車番を買目と同じ大きさに（旧＝0.8倍）・札「俺」も合わせて大きく。&nxore=0 で旧
  if (params.get("nxore") !== "0") document.documentElement.classList.add("nxore");
  if (SUBV === "0") SUBV = "";
  var SUBV_SLIM = SUBV === "slim"; // slim＝tight の細めバッジ版（CSS .subv-tight と .subv-slim の両方を付ける）
  if (SUBV_SLIM) SUBV = "tight";
  var ODDS = params.get("odds") || "1";
  if (ODDS === "0") ODDS = "";
  // ②レース観戦も買目の右に倍率を出す（9/25 Naoto・一度外して戻した）。②のNEXT枠（サブ）は倍率・合成とも出さない（raceBuyHtml の noOdds）
  /* ①トークの合計・合成・投資を②③と同じ「右下の角に固定」に（9/25 Naoto）。1場＝パネル右下の固定枠（tband-meta）／
     2〜3場＝場の区画ごとに右下へ寄せる（1つの角に3レース分は入らない）。
     オッズと同じ既定（9/25 本番化＝ON）。&tmeta=0 で従来のインラインに戻せる */
  var TMETA = params.get("tmeta") ? params.get("tmeta") !== "0" : !!ODDS;
  // 1場の固定枠を帯の拡大率に合わせて大きくする（9/26 Naoto）。&tmetak=0 で27px固定に戻す
  var TMETAK = params.get("tmetak") !== "0";
  // ①の買目がまだ無い区画はレースの札（場名R）を大きく（9/26 Naoto）。&headbig=0 で戻す／&headpx= で上限
  var HEADBIG = params.get("headbig") !== "0";
  var HEAD_EMPTY_PX = +(params.get("headpx") || 44);   // 1場
  var HEAD_EMPTY_PX2 = +(params.get("headpx2") || 38); // 2〜3場
  // 幅のある倍率を下の段へ回すのは、右に並べると等倍未満に縮むときだけ（9/26 Naoto）。&stack=grow で旧ルール（拡大の途中でも5%以上なら回す）
  var STACK_GROW = params.get("stack") === "grow";
  // ②の1人配信＝右下の合計欄を買目の倍率に合わせて大きく・列間を広く（9/26 Naoto）。&solorb=0 で2人配信と同じに
  var SOLORB = params.get("solorb") !== "0";
  // 1人配信の②で買目2行は縦に積む（9/26 Naoto・packRaceBand）。&solov2=0 で倍率優先（横並びもあり）に戻す
  var SOLOV2 = params.get("solov2") !== "0";
  // ③の右下の合計欄を買目の倍率に合わせて大きく（9/26 Naoto・packRaceBand の META_RB）。&tkmeta=0 で従来の大きさ
  var TKMETA = params.get("tkmeta") !== "0";
  // note勝負バナーは本日設定の場にある場だけ出す（9/26 Naoto・renderVenueTabs）。&nhvenue=0 で旧＝場に関係なく出す
  var NH_VENUE = params.get("nhvenue") !== "0";
  // ②の並びの窓の上端（px）＝パネルの枠線の内側から（9/26 Naoto「上が映像と被って切れる」）。旧＝0（帯の外側）
  var RL_TOP = +(params.get("rltop") || 6);
  /* 🧪②レース観戦の買目を大きく（9/25 Naoto「買目が多いと字が小さくて見づらい」・A+B+C案）。②のページだけ：
     A＝「別府 7R 🔥」を買目の帯から見出し行（〇〇予想 と 投資/回収 の間）へ移す＝帯の1列ぶんが買目に使える
     B＝複数点の行の倍率は下限だけ「49〜」（行幅を縮める）／C＝右下の合計・合成・投資を1行に
     9/25 Naoto「OK・本番反映」＝本番も既定ON。&rb2=0 で従来の②に戻せる（OBSのソースURLだけで） */
  var RB2 = (SCENE === "race" || SCENE === "tenkai") && params.get("rb2") !== "0";
  /* #15（11/26 Naoto）休憩中アイコン＝コンソールで「休憩に入る」を押した人（state.racers[].brk）の席のワイプに break_<色キー>.png を重ねる。
     演出中は隠す＝演出の部品（FX_ROOTS）が画面にある・どこかのワイプが hit-fx の間。0.3秒ごとに見る（描き直しの経路に混ぜない＝どのシーンでも同じ動き）。&brk=0 で出さない */
  var BRK = params.get("brk") !== "0";
  /* #43（11/28 Naoto「休憩中を押しても反応しない・読み込み直すと出る」）全画面演出の入れ物（#fx-proto-host）は万車の前奏のあと空のまま残る＝
     それを「演出中」と数えてアイコンを隠し続けていた。入れ物は中に演出が入っている間だけ数える。&brkhost=0 で旧 */
  var BRKHOST = params.get("brkhost") !== "0";
  /* #44（11/28 Naoto「理想は的中バッジが上のレイヤーになって被って表示」）隠すのは前奏の間だけ＝バッジ（.hit-fx-badge）と枠の光（.cam.hit-fx）では隠さない
     （バッジ z-index 5 がアイコン 3 の上に重なる）。&brkbadge=0 で旧 */
  var BRKBADGE = params.get("brkbadge") !== "0";
  function brkTick() {
    if (!state || !state.racers) return;
    var seats = seatMap();
    var brkSel = BRKHOST ? FX_ROOTS.replace(", .fx-proto-host", ", .fx-proto-host:not(:empty)") : FX_ROOTS;
    var fx = !!document.querySelector(BRKBADGE ? brkSel.replace(", .hit-fx-badge", "") : brkSel + ", .cam.hit-fx");
    document.documentElement.classList.toggle("brk-fx", fx);
    Array.prototype.forEach.call(document.querySelectorAll(".cam.slot-a, .cam.slot-b"), function (cam) {
      if (cam.classList.contains("fx-proto-host")) return;
      var rc = seats[cam.classList.contains("slot-a") ? "a" : "b"];
      var key = rc && rc.brk ? memberKey(rc) : "";
      var img = cam.querySelector(":scope > .brk-ic");
      if (!key) { if (img) img.remove(); return; }
      if (!img) { img = document.createElement("img"); img.className = "brk-ic"; img.alt = ""; cam.appendChild(img); }
      var src = "break_" + key + ".png?r=20261127"; // 11/27 しょーたの絵を差し替え＝古い絵のキャッシュを避ける（絵を替えたらこの数字も替える）
      if (img.getAttribute("src") !== src) img.setAttribute("src", src);
    });
  }
  if (BRK) setInterval(function () { try { brkTick(); } catch (e) {} }, 300);
  if (params.get("rbgap") === "0") document.documentElement.classList.add("rbgap-off"); // #26 ②の俺たち目のすき間を旧に
  /* ③レース展開も②の詰め方（RB2）を使う（9/26 Naoto「③は買目と右下の投資額の文字サイズの調整ができていない・トークと同じ要領で」）。
     ③の予想帯は②と同じ .race-band の部品＝パッキング（並べ替え総当たり・列間の自動調整・合計欄2段/1行の選択）と
     チップの詰め（CSS .rb2 .race-band）がそのまま効く。②だけのもの（見出しへ移す場名・🔥note札・並びの窓・俺たち目の「俺」1文字）は
     従来どおり②（bp "band-"／SCENE==="race"）に限る。右下の合計欄の拡大は③では2人配信でも行う（packRaceBand の META_RB）。戻す＝&rb2=0 */
  // ②NEXT枠は入力があるレースだけ出す（9/25 Naoto・詳細は renderPreds の subHasContent）。9/25 本番既定ON・&subauto=0 で従来（選べば常に出す）
  var SUBAUTO = params.get("subauto") !== "0";
  // NEXT枠の補完（サブの場が空なら入力のある別の場のレース・renderPreds の effSubOf）。9/25 本番既定ON・&subfb=0 で止める
  var SUBFB = params.get("subfb") !== "0";
  /* 🧪①③は幅のある倍率（「40〜308」）を買目の下の段に回し、買目の右端にそろえる（9/25 Naoto「横長の買目だと小さくなる」）。
     ①は行ごとに枠幅へ縮める作り＝倍率ぶん行が短くなれば縮まない。②は縦が狭いので対象外（1段のまま）。
     1点の行・俺たち目は倍率が短いので従来どおり右。9/25 本番既定ON・&odds2=0 で1段に戻す */
  var ODDS2 = SCENE !== "race" && params.get("odds2") !== "0";
  /* 11/26 Naoto「倍率が下の段に改行されると見づらい・バッジが小さくなっても改行なしの方がいい」＝①トークだけ倍率を下の段へ回さない（入らない行は行ごと縮める）。&nostack=0 で旧 */
  var NOSTACK = SCENE === "talk" && params.get("nostack") !== "0";
  // ⚠️tmeta-on は下の className 代入の中で付ける（9/25 当初は classList.add を先に書いていて、直後の代入で消えていた
  //    ＝①の2〜3場で合計欄が区画の右下に寄らなかった）

  document.body.className = "scene-" + SCENE + (DEBUG ? " debug" : "") +
    (V2 ? " v2" + (LINE_NAMES ? " ln-name" : "") : "") +
    (params.get("wm") === "0" ? "" : " wm-on") + // CTC透かし＝既定ON（8/6）・&wm=0で非表示
    (SEATCARD ? " seatcard-on" : "") +
    (TMETA ? " tmeta-on" : "") +
    (RB2 ? " rb2" : "");
  // テーマ：①トーク・②レース観戦は白（w）が既定（7/30 FB10）。
  // URLの &theme=a|b|c|w が最優先＝OBS側だけで即時に戻せる保険
  var THEMES = ["a", "b", "c", "w"];
  var theme = THEMES.indexOf(params.get("theme")) >= 0
    ? params.get("theme")
    : (SCENE === "talk" || SCENE === "race" || SCENE === "tenkai" || SCENE === "prep" ? "w" : "a"); // #63 prep も白（①と同じタイマーの色）
  document.body.setAttribute("data-theme", theme);

  /* テスト用バックエンドに繋いでいるときは、画面に赤い「TEST」を出す（8/12）。
     ねらいは2つ：
       ①テストのデータを本番配信に出してしまう事故を防ぐ（見れば分かる）
       ②③の出走表とボードで別のバックエンドを掴んでいるとき、どちらがテストかすぐ分かる
         （?gas= の付け忘れで「出走表は8R・展開図は6R」というズレが実際に起きた）
     ⚠️本番（?gas=なし）では何も出ないので、通常運用の見た目は一切変わらない */
  if (window.APP_CONFIG && window.APP_CONFIG.IS_TEST_BACKEND) {
    document.addEventListener("DOMContentLoaded", function () {
      var b = document.createElement("div");
      b.className = "test-badge";
      b.textContent = "TEST";
      document.body.appendChild(b);
    });
  }
  /* 🧪§97（9/29 Naoto「4桁以上はカンマ」）オッズ・合成・的中倍率に3桁区切りのカンマ。テスト接続だけ既定ON（&comma=1／0）＝Naoto確認後に本番ON */
  var COMMA = params.get("comma") !== "0";
  if (window.Keirin && window.Keirin.setComma) window.Keirin.setComma(COMMA);
  function multTxt(m) { return window.Keirin && window.Keirin.multFmt ? window.Keirin.multFmt(m) : String(m); }
  /* §99（9/29 Naoto）②の予想帯で、放送のレースに予想を入れていない人の側（空いた半分）に3連単の人気順1〜9位。
     ✅9/29 本番既定ON（Naoto「いい感じ・本番反映」）。止める＝&rkodds=0 */
  var RKODDS = params.get("rkodds") !== "0";
  /* #22（11/19 Naoto）③レース展開の予想帯も、何も入れていない人の側に3連単オッズ人気順（②§99と同じ決まり）。既定ON・&tkrk=0 で旧 */
  var TKEMPTYRK = params.get("tkrk") !== "0";
  var TKRK3 = params.get("tkrkcol") === "3";
  /* 11/21 Naoto決定＝片側18位（6段×3列）・2人とも24位（6段×4列）。&tkrkn=9 / &tkrkm=18 で前の件数 */
  var TKRKN = +params.get("tkrkn") || 18, TKRKM = +params.get("tkrkm") || 24;
  function tkRkCount(n) { return n > 9 ? TKRKM : TKRKN; }
  function tkRkPerCol(c) { return TKRK3 || c <= 9 ? 3 : c === 12 ? 4 : 6; }

  var $ = function (id) { return document.getElementById(id); };
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function fmtYen(n) { return "¥" + Math.round(n).toLocaleString("ja-JP"); }
  function pad2(n) { return ("0" + n).slice(-2); }
  function todayStr() {
    var d = new Date();
    return "" + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate());
  }

  var state = window.Derive.defaultState(todayStr());
  var derived = window.Derive.day(state);
  var timetable = null;
  var syncPath = "-";
  var lastSyncAt = null;
  var timerRowKeys = ""; // タイマー行の再構築判定用

  /* ---------- 時刻ユーティリティ ---------- */
  function timeToSec(hhmm) {
    var p = String(hhmm || "").split(":");
    if (p.length < 2) return null;
    return (+p[0]) * 3600 + (+p[1]) * 60;
  }
  function secToHHMM(sec) {
    sec = ((sec % 86400) + 86400) % 86400;
    return Math.floor(sec / 3600) + ":" + pad2(Math.floor(sec / 60) % 60);
  }
  // &mocknow=HH:MM＝時刻を固定する検証ハーネス用パラメータ（8/10 FB113＝終了判定の絵作り用。実運用では付けない）
  var MOCK_NOW = (function () {
    var m = params.get("mocknow"); if (!m) return null;
    var p = m.split(":"); return (+p[0] || 0) * 3600 + (+p[1] || 0) * 60;
  })();
  // &tshift=秒＝時計を進める／戻す検証用パラメータ（9/26・タイマー演出のモック撮影用。実運用では付けない）
  var TSHIFT_MS = (+params.get("tshift") || 0) * 1000;
  /* §160（10/18 Naoto）配信の遅れ（YouTube 約20秒）ぶん、締切を早めに数える＝視聴者の画面で本当の締切ちょうどに0・「締切」になる。
     早めるのは締切がらみだけ（カウントダウン・色・ピピッ・ハンコ・締切カード・①買目のグレー）。
     発走！・レース中・自動シーン切替・放送のレース（②）は映像と一緒に遅れて届く＝ずれていないので今のまま。
     締切の時刻表示（1時間以上前の「15:27」）は本当の時刻のまま。&lag=秒 で変える（&lag=0 で旧） */
  var CLOSE_LAG = params.get("lag") === null ? 20 : (+params.get("lag") || 0);
  function nowDate() { return new Date(Date.now() + TSHIFT_MS); }
  function nowSec() {
    if (MOCK_NOW !== null) return MOCK_NOW;
    var d = nowDate();
    return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
  }
  function fmtCount(sec) {
    if (sec < 0) sec = 0;
    var m = Math.floor(sec / 60), s = sec % 60;
    if (m >= 60) return Math.floor(m / 60) + ":" + pad2(m % 60) + ":" + pad2(s);
    return m + ":" + pad2(s); // 10分未満は頭の0なし＝「9:25」「0:45」（9/27 Naoto・旧「09:25」）
  }

  /* ---------- タイムテーブル ---------- */
  function allRaces() {
    if (!timetable || !timetable.venues) return [];
    var out = [];
    timetable.venues.forEach(function (v) {
      (v.races || []).forEach(function (r) {
        var sec = timeToSec(r.start);
        if (sec !== null) out.push({ venue: v.name, no: r.no, start: r.start, startSec: sec, cls: r.cls || "" });
      });
    });
    out.sort(function (a, b) { return a.startSec - b.startSec; });
    return out;
  }
  function upcoming() {
    var now = nowSec();
    return allRaces().filter(function (r) { return r.startSec > now; }); // 発走したら即・次レースへ
  }

  /* ---------- ③レース展開の対象レース（8/12・設計変更／要件§11.8改） ----------
     **コンソールが唯一の親**。③の出走表・ライン・予想帯は①トーク・②レース観戦とまったく同じ
     「操作中の場＋そのレース」を見る＝③だけのための特別な配線は無い。

     経緯：当初は展開ボードのドックを親にしていたが、ドック→③の伝送が実機で成立しなかった
     （BroadcastChannelは変化の瞬間しか流れず、localStorage共有もOBSでは効かなかった）。
     中央の展開図とのズレは、**ボード側をコンソールに追従させる**ことで解決した
     （tenkai の「配信に追従」・既定ON）。＝親は1つ、ボードもオーバーレイもそれを見る、
     という形になり、両者のあいだの通信そのものが不要になった。 */

  /* ---------- ヘッダー：本日のnote勝負（旧・場タブ）（8/9 FB99） ----------
     場タブはタイマーカード・予想帯の場名Rラベルと情報が重複するため廃止し、
     note販売の訴求（本日のnote勝負レース）に置き換えた。ヘッダーは全シーン共通なので、
     ②レース観戦にも1か所の変更で乗る（①出走表下の旧note勝負欄はFB99で廃止＝ヘッダーに一本化）。
     行内に本日の開催場名を見つけたらグレードバッジ（GI赤等）を自動付与。
     保険＝ソースURLに &vtabs=1 で旧・場タブ表示へ即復帰（デプロイ不要） */
  var SHOW_VTABS = params.get("vtabs") === "1";
  /** 場のグレード文字列：手入力/自動プリセット（state.grade）→時刻表（未選択の場も拾える）の順 */
  function gradeOfVenue(name) {
    var g = (state.grade || {})[name];
    if (!g && timetable) {
      (timetable.venues || []).forEach(function (tv) { if (tv.name === name && tv.grade) g = tv.grade; });
    }
    return g || "";
  }
  /* note勝負の終了判定（8/10 FB113・Naoto仕様）＝「同じ場の次のレースの発走時刻が来たら終了」
     （例：佐世保7・8Rの8Rは、佐世保9Rの発走時刻が来た時点で終了→表示から個々に消す）。
     時刻表に次のレースがない（＝その場の最終レース）は消さない。時刻は0時起点秒（鉄則） */
  var nhBoundary = null; // 次に表示が変わる発走時刻（0時起点秒）。跨いだら毎秒ループが再描画
  function nextRaceStartSec(venueName, no) {
    if (!timetable || !timetable.venues) return null;
    var next = null;
    timetable.venues.forEach(function (tv) {
      if (tv.name !== venueName) return;
      (tv.races || []).forEach(function (r) {
        if (+r.no > no && (!next || +r.no < +next.no)) next = r; // 番号が次に大きいレース＝欠番でもOK
      });
    });
    return next ? timeToSec(next.start) : null;
  }
  /* 🧪§64（9/28 Naoto）note勝負バナーは**発走から3分たったRを番号ごとに消す**（「武雄 ５・９R」→5Rの発走＋3分で「武雄 ９R」→9Rの＋3分で行ごと消える）。
     経緯＝9/25のボタン式で「1人×1場＝1行」になり、別商品の5Rと9Rも同じ行＝行単位（FB114）だと10Rの発走まで残る→配信者が手で外していた
     （外すとその予想の note 印も外れる＝note的中にならない副作用）。Naoto「配信者の手間を削減・7・8Rで1商品でも残っているレースだけでいい」。
     時刻表に無い番号は残す。テスト（?gas=）だけ既定ON（&nhnum=1／0）。本番は従来の行単位 */
  var NHNUM = params.get("nhnum") !== "0"; // ✅9/28 本番既定ON
  var NHNUM_SEC = 180;
  function nhLiveNums(venueName, nums) {
    var tv = timetable && (timetable.venues || []).filter(function (v) { return v.name === venueName; })[0];
    var now = nowSec();
    return nums.filter(function (n) {
      var r = tv && (tv.races || []).filter(function (x) { return +x.no === +n; })[0];
      var s = r ? timeToSec(r.start) : null;
      if (s === null) return true;
      if (now >= s + NHNUM_SEC) return false;
      if (nhBoundary === null || s + NHNUM_SEC < nhBoundary) nhBoundary = s + NHNUM_SEC; // 跨いだら毎秒ループが描き直す
      return true;
    });
  }
  /* 今の席の配信者（9/25 Naoto「配信者を変更（席替え以外）したら、もともといた人のnoteレースと的中情報はOBS画面から消していい」）。
     ⚠️**データは消さない・表示だけ絞る**：
       ・的中＝derived.hits は演出の新規判定（checkNewHits の seenHits／firedFx）がそのまま使う。ここから人を抜くと、
         前の人が同じ日に席へ戻ったとき（間にオーバーレイの読み直しがあると）過去の的中が「新規」に見えて演出が再発火しうる
       ・note勝負＝state.noteRaces は保存したまま（コンソールの「ほかの行」に残る）
     席替え（a⇄b）は顔ぶれが同じ＝何も変わらない。戻ってきた人の分は自然にまた出る */
  function seatedNames() {
    var m = {};
    (state.racers || []).forEach(function (rc) { if (rc && rc.name) m[rc.name] = 1; });
    return m;
  }
  function shownHits() {
    var m = seatedNames();
    return derived.hits.filter(function (h) { return m[h.racerName]; });
  }
  function renderVenueTabs() {
    var el = $("vtabs");
    if (!el) return;
    if (SHOW_VTABS) { // 旧・場タブ（ロールバック用にそのまま残置）
      el.className = "venue-tabs";
      el.innerHTML = state.venues.map(function (v, i) {
        var rNo = state.currentRace[v.name];
        return '<button class="vtab' + (i === state.activeVenue ? " active" : "") + '">' +
          esc(v.name) + (rNo ? "<small>" + rNo + "R</small>" : "") + gradeBadge(v.name) + "</button>";
      }).join("");
      return;
    }
    var lines = (state && state.noteRaces ? String(state.noteRaces) : "")
      .split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
    /* 🐞§88（9/28 Naoto「ピーターの玉野7・9がバナーに乗ってない」）＝旧 .slice(0, 8)＝先頭8行しか読んでいなかった。
       ボタン式（9/25）で「1人×1場＝1行」になり、朝の席にいない人・終わった場の行が前に溜まる＝9行目以降の今夜の分が切り捨てられていた。
       上限は間引いた後の表示件数（nh-n の Math.min(visCount, 8)）で効いている＝ここでは切らない */
    el.className = "venue-tabs note-head"; // 件数クラスは終了レースの間引き後に確定（8/10 FB113）
    nhBoundary = null;
    if (!lines.length) { el.innerHTML = ""; return; }
    // 場名の照合リスト（8/9 FB104＝表示順の基準も兼ねる）：選択中の場→時刻表の場の順＝
    // タイマーカードと同じ並び。照合は長い名前から（部分一致の誤マッチ防止）
    var venueOrder = [];
    (state.venues || []).forEach(function (v) { if (venueOrder.indexOf(v.name) < 0) venueOrder.push(v.name); });
    if (timetable) (timetable.venues || []).forEach(function (tv) { if (venueOrder.indexOf(tv.name) < 0) venueOrder.push(tv.name); });
    var sorted = venueOrder.slice().sort(function (a, b) { return b.length - a.length; });
    // 配信者ごとに1枠へグループ化（8/9 FB101「配信者は配信者で1つの枠に・視聴者に見やすく」）：
    // 行から名簿（state.roster）の名前を検出し、同じ配信者の行を1つの枠にまとめる。
    // 枠線＝メンバーカラー＝画面全体の「色＝人」の視覚言語と統一（視聴者は色だけで誰のか分かる）。
    // 名前が検出できない行は独立の枠でそのまま表示（自由入力は壊さない）
    // 名前の照合は表記ゆれを無視（8/15 FB135）＝「むねお」でも「ムネオ」でも、「ピータ」でも「ピーター」でも本人。
    // 判定はDerive側（コンソールのnote予想チェック既定ONと同じ関数）に集約＝ルールが2か所に割れないように
    var roster = (state.roster || []).filter(function (r) { return r && r.name; });
    var groups = [], byName = {};
    var seatedNB = seatedNames();
    /* 本日設定の場と連動（9/26 Naoto「場の選択で青森を外したのにバナーに青森が残っていた」）＝場が読める行は、
       本日の場に無い場の分を出さない。⚠️表示だけ＝state.noteRaces は残す（場を選び直せば戻る・席にいない人の行と同じ考え方）。
       場が読めない自由文は従来どおり出す。本日の場が1つも無いとき（設定前）は絞らない。戻す＝&nhvenue=0 */
    var selV = null;
    if (NH_VENUE && (state.venues || []).length) {
      selV = {};
      state.venues.forEach(function (v) { selV[v.name] = 1; });
    }
    lines.forEach(function (l, seq) {
      var hit = window.Derive.matchRacer(l, roster);
      if (hit && !seatedNB[hit.name]) return; // 席にいない人のnote勝負は出さない（9/25）
      var key = hit ? hit.name : "|" + groups.length; // 名前なし行＝独立枠（まとめない）
      var g = byName[key];
      if (!g) { g = { racer: hit, items: [] }; byName[key] = g; groups.push(g); }
      // 行から名前を除いた残り＝レース表記（残った区切り記号・余分な空白を掃除）。
      // 除去も表記ゆれ込み＝書かれた通りの「ピータ」を取り除ける
      var rest = hit ? window.Derive.stripName(l, hit.name) : l;
      rest = rest.replace(/^[\s:：、・/／|｜-]+/, "").replace(/[\s、・/／|｜-]+$/, "").replace(/\s+/g, " ").trim();
      if (!rest) return;
      /* ── 複数場の1行対応（8/10 FB125・Naoto「前橋と四日市が別で表示されれば」）：
         「前橋3・四日市6レース」のように**すべての場に自分の番号が続く**行だけ、場ごとの行に分割する。
         番号の付かない場が混じる行（「前橋四日市３・６」）は、3・6がどちらの場のものか機械では決められず、
         位置で割り当てると存在しない商品（前橋3R）を捏造表示してしまう＝従来どおり原文のまま（8/10実事故の教訓）。
         分割後は各場が独立に整形＋終了間引きの対象＝ナイター場とミッドナイト場の同居行でも終わった場から消える */
      var segs = null;
      (function () {
        var found = [], pos = 0;
        while (pos < rest.length) {           // 場名の出現を左から拾う（長い名前優先＝部分一致の誤マッチ防止）
          var hitV = null;
          for (var si = 0; si < sorted.length; si++) {
            if (rest.slice(pos, pos + sorted[si].length) === sorted[si]) { hitV = sorted[si]; break; }
          }
          if (hitV) { found.push({ v: hitV, at: pos }); pos += hitV.length; }
          else pos++;
        }
        var names = {};
        found.forEach(function (f) { names[f.v] = 1; });
        if (found.length < 2 || Object.keys(names).length < 2) return;         // 異なる場が2つ以上の行だけ対象
        if (!/^[\s:：、・/／|｜-]*$/.test(rest.slice(0, found[0].at))) return; // 場の前にメモ文＝原文のまま
        var out = [];
        for (var fi = 0; fi < found.length; fi++) {
          var end = fi + 1 < found.length ? found[fi + 1].at : rest.length;
          var seg = rest.slice(found[fi].at + found[fi].v.length, end);
          var segHalf = seg.replace(/[０-９]/g, function (c) { return String("０１２３４５６７８９".indexOf(c)); })
            .split("レース").join(" ");       // 「〜レース」表記対応（FB124と同じ）
          if (!(/^[\s0-9rRｒＲ・.．,，、\-〜~]*$/.test(segHalf) && /\d/.test(segHalf))) return; // 番号なしの場あり＝分割しない
          out.push({ v: found[fi].v, nums: segHalf.match(/\d+/g) || [] });
        }
        segs = out;
      })();
      if (segs) {
        segs.forEach(function (sg) {
          if (selV && !selV[sg.v]) return;        // 本日の場から外した場（9/26）
          if (NHNUM) { sg.nums = nhLiveNums(sg.v, sg.nums); if (!sg.nums.length) return; } // §64 発走＋3分のRは番号ごとに消す
          var maxNo = 0;
          sg.nums.forEach(function (n) { if (+n > maxNo) maxNo = +n; });
          var b = nextRaceStartSec(sg.v, maxNo);
          if (b !== null) {
            if (nowSec() >= b) return;          // この場のぶんだけ終了＝非表示
            if (nhBoundary === null || b < nhBoundary) nhBoundary = b;
          }
          var rTxt = sg.nums.map(function (n) {
            return n.replace(/\d/g, function (d) { return "０１２３４５６７８９".charAt(+d); }); // 8/11 FB129＝2桁も全角
          }).join("・") + "R";
          g.items.push({ t: sg.v + " " + rTxt, v: sg.v, r: rTxt, nums: sg.nums, seq: seq }); // r＝R部分（場名の列そろえ用・9/25）／nums＝§143
        });
        return;                                 // 分割済み＝以降の単場処理はしない
      }
      var venue = null;
      for (var vi = 0; vi < sorted.length; vi++) {
        if (rest.indexOf(sorted[vi]) >= 0) { venue = sorted[vi]; break; }
      }
      if (venue && selV && !selV[venue]) return; // 本日の場から外した場（9/26）
      // 表記の正規化＋終了商品の間引き（8/10 FB113→FB114修正）：場が特定でき、残りが
      // 数字とR・区切りだけの行は「場名␣番号R」に整形（半角スペース／番号は全角＝
      // 8/11 FB129で2桁も全角化・旧FB113の「2桁は半角」はNaoto依頼で撤回）。
      // FB124＝「川崎５・９レース」の「レース」表記も整形・間引きの対象に（現場の実書式が
      // 「レース」で、ホワイトリスト外＝両機能とも眠っていた8/10実測への対応。判定前に除去する。
      // 「前橋四日市３・６レース」のような場2つ混じり・メモ混じりは従来どおり原文のまま＝安全側）
      // ⚠️終了判定は行（＝note商品）単位（FB114・Naoto「7・8Rで1つのnoteとして販売＝1商品」）：
      // 行内の最終レース（最大番号）の次のレースが発走したら行ごと消す。番号単位では消さない。
      // 自由文（場不明・メモ入り）は原文のまま＝入力を壊さない
      var t = rest, rPart = "";
      if (venue) {
        var tail = rest.split(venue).join(" ");
        var half = tail.replace(/[０-９]/g, function (c) { return String("０１２３４５６７８９".indexOf(c)); })
          .split("レース").join(" "); // 「〜レース」表記をR相当として扱う（8/10 FB124）
        if (/^[\s0-9rRｒＲ・.．,，、\-〜~]*$/.test(half) && /\d/.test(half)) {
          var nums = half.match(/\d+/g) || [];
          if (NHNUM) { nums = nhLiveNums(venue, nums); if (!nums.length) return; } // §64 発走＋3分のRは番号ごとに消す
          var maxNo = 0;
          nums.forEach(function (n) { if (+n > maxNo) maxNo = +n; });
          var b = nextRaceStartSec(venue, maxNo); // 最終レースの次＝商品終了の合図（時刻表に次がなければ消さない）
          if (b !== null) {
            if (nowSec() >= b) return;            // 商品まるごと終了＝行ごと非表示
            if (nhBoundary === null || b < nhBoundary) nhBoundary = b;
          }
          rPart = nums.map(function (n) {
            return n.replace(/\d/g, function (d) { return "０１２３４５６７８９".charAt(+d); }); // 8/11 FB129＝2桁も全角
          }).join("・") + "R";
          t = venue + " " + rPart;
        }
      }
      g.items.push({ t: t, v: venue, r: rPart, nums: rPart ? nums : null, seq: seq }); // r が無い行（自由文）は原文のまま1つの文字列／nums＝§143
    });
    // 枠内の並び＝場の順で自動ソート（8/9 FB104・Naoto指定）＝タイマーカードと同じ順。
    // 場が読めない行は末尾（同順位は書いた順の安定ソート）
    groups.forEach(function (g) {
      g.items.sort(function (a, b) {
        var ra = a.v ? venueOrder.indexOf(a.v) : 999;
        var rb = b.v ? venueOrder.indexOf(b.v) : 999;
        return ra - rb || a.seq - b.seq;
      });
    });
    // 枠（配信者）の並び＝席1が左・席2が右（8/9 FB105・Naoto指定）＝カメラ・予想帯と同じ並び。
    // 席についていない名前・名前なし枠はその後ろ（入力の初登場順のまま）
    var seats = seatMap();
    groups.forEach(function (g, gi) {
      g.rank = g.racer && seats.a && g.racer.name === seats.a.name ? 0
        : g.racer && seats.b && g.racer.name === seats.b.name ? 1 : 2;
      g.gi = gi;
    });
    groups.sort(function (a, b) { return a.rank - b.rank || a.gi - b.gi; });
    // 間引き後の実件数で表示クラスを確定（8/10 FB113）＝レースが減るたび文字サイズ段も自動で戻る
    groups = groups.filter(function (g) { return g.items.length; });
    var visCount = 0;
    groups.forEach(function (g) { visCount += g.items.length; });
    if (!visCount) { el.innerHTML = ""; return; } // 全部終了＝丸ごと非表示
    el.className = "venue-tabs note-head nh-n" + Math.min(visCount, 8);
    // 枠内は場ごとに縦積み・最大2行×列送り（8/9 FB102→FB104「Max2行にして2列に」）＝
    // 3場以上でも文字サイズを落とさず右の列へ流す（CSSグリッドの2行縦流し）。
    // 全員が1行ずつの日＝枠を縦積み（配信者1の下に配信者2・8/9 FB107）＝2行分の高さを有効活用
    var maxItems = 0;
    groups.forEach(function (g) { if (g.items.length > maxItems) maxItems = g.items.length; });
    if (maxItems === 1 && groups.length >= 2) el.classList.add("nh-stack");
    // 表示行数（8/10 FB110→FB111）＝3件まで1列縦積み・4件だけ2行×2列（Naoto指定）・5件〜は3行×列送り。
    // nh-rows3（字サイズ縮小＋ラベル3行組み）は「実際に3行表示される枠がある日」だけ付ける
    // （4件=2行表示なのでmaxItems基準だと不要な縮小がかかる＝FB111で表示行数基準へ変更）
    var rowsOf = function (n) { return n === 4 ? 2 : Math.min(n, 3); };
    var maxRows = 0;
    groups.forEach(function (g) { var r = rowsOf(g.items.length); if (r > maxRows) maxRows = r; });
    if (maxRows >= 3) el.classList.add("nh-rows3");
    // 金チップ（8/10 FB112）＝どれかの枠が3件以上の日は常に3行組み20px（nh-l3）。
    // 4+4の日（表示は2行×2列）も3+3と同じ大きさのチップに＝Naoto指示。2件以下の日は2行組み24pxのまま
    var lab3 = maxItems >= 3;
    if (lab3) el.classList.add("nh-l3");
    el.innerHTML = '<span class="nh-label">' +
      (lab3 ? "本日の<br>page<br>勝負レース" : "本日のpage<br>勝負レース") + "</span>" +
      '<span class="nh-groups">' +
      groups.map(function (g) {
        var col = g.racer ? window.Derive.colorOf(g.racer.color) : "";
        // 名前チップも予想帯ヘッダーと同じ白の太字＋黒フチで統一（8/15 FB136・Naoto指定）＝
        // 明色メンバー（黄）だけ黒文字になる旧仕様（textOn）を全画面で廃止
        var name = g.racer
          ? '<span class="nh-name txt-edge"' + (col ? ' style="background:' + col + ';color:#fff"' : "") + ">" +
            esc(g.racer.name) + "</span>"
          : "";
        /* 場名の列そろえ（9/25 Naoto「1Rの位置が上下でズレてる→長い方に合わせて」）＝
           「場名」と「〇R」を別の部品にし、場名の欄の幅を枠内でいちばん長い場名の文字数（em）にそろえる。
           場名は全角だけ＝1文字1em で幅が決まる。整形できない自由文の行（r なし）は従来どおり1つの文字列 */
        var nhv = 0;
        // §143 枠が上下に積まれる日（全員1行ずつ＝nh-stack）は、場名の欄・番号の枠を全員の行で合わせる＝上下の枠どうしでも「・」がそろう
        var nhPool = NHDOT && maxItems === 1 && groups.length >= 2 ? groups.reduce(function (a, x) { return a.concat(x.items); }, []) : g.items;
        nhPool.forEach(function (it) { if (it.r && it.v.length > nhv) nhv = it.v.length; });
        // §143 番号の枠の幅（j番目の番号どうし）＝a：その列でいちばん長い番号のけた数／b：どれも2けた／c：1つ目の番号だけ（2つ目以降は詰めて書く）
        var slotW = [];
        if (NHDOT) nhPool.forEach(function (it) {
          if (it.r && it.nums) it.nums.forEach(function (n, j) { if ((NHDOT === "c" && j > 0) || NHDOT === "d" || NHDOT === "e" || NHDOT === "f" || NHDOT === "g" || NHDOT === "h") return; var w = NHDOT === "b" ? 2 : String(n).length; if (!(slotW[j] >= w)) slotW[j] = w; });
        });
        // d：最後の「・」とRをそろえる（10/16 Naoto）＝番号の部分を右寄せ（全行同じ幅 rowU）＋最後の番号の枠だけ幅 lastW
        var lastW = 0, rowU = 0;
        if (NHDOT === "d" || NHDOT === "e") {
          nhPool.forEach(function (it) { if (it.r && it.nums && it.nums.length) { var L = String(it.nums[it.nums.length - 1]).length; if (L > lastW) lastW = L; } });
          nhPool.forEach(function (it) {
            if (!(it.r && it.nums && it.nums.length)) return;
            var u = (NHDOT === "e" ? String(it.nums[it.nums.length - 1]).length : lastW) + it.nums.length - 1;
            it.nums.slice(0, -1).forEach(function (n) { u += String(n).length; });
            if (u > rowU) rowU = u;
          });
        }
        var nhFw = function (n) { return String(n).replace(/\d/g, function (d) { return "０１２３４５６７８９".charAt(+d); }); };
        var nhNumHtml = function (it) {
          if (NHDOT === "d" || NHDOT === "e") { // e：Rだけ右でそろえ、番号は詰めて書く
            var last = it.nums.length - 1;
            return '<span class="nh-rr" style="width:' + rowU + 'em">' + it.nums.map(function (n, j) {
              return j === last && NHDOT === "d" ? '<span class="nh-num" style="width:' + lastW + 'em">' + nhFw(n) + "</span>" : nhFw(n);
            }).join('<span class="nh-dot">・</span>') + "</span>R";
          }
          return it.nums.map(function (n, j) {
            return '<span class="nh-num"' + (slotW[j] ? ' style="width:' + slotW[j] + 'em"' : "") + '>' + String(n).replace(/\d/g, function (d) { return "０１２３４５６７８９".charAt(+d); }) + "</span>";
          }).join('<span class="nh-dot">・</span>') + "R"; // R は今までどおり（rTxt と同じ）
        };
        var items = g.items.map(function (it) {
          // グレードバッジ＝8/10 FB111で廃止（Naoto指示・タイマーカードの〇R右バッジは存続）
          if (it.r) return '<span class="nh-item nh-split"><span class="nh-v">' + esc(it.v) + '</span><span class="nh-r">' +
            (NHDOT && it.nums ? nhNumHtml(it) : esc(it.r)) + "</span></span>";
          return '<span class="nh-item">' + esc(it.t) + "</span>";
        }).join("");
        return '<span class="nh-group"' + (col ? ' style="border-color:' + col + '"' : "") + ">" + name +
          '<span class="nh-items' + (g.items.length === 4 ? " nh-r2" : "") + (NHDOT === "f" ? " nh-f" : NHDOT === "g" ? " nh-g" : "") + '"' + (nhv && NHDOT !== "f" && NHDOT !== "g" ? ' style="--nhv:' + nhv + 'em"' : "") + ">" +
          items + "</span></span>";
      }).join("") + "</span>";
    if (NHDOT === "h") { // §143
      var hset = el.classList.contains("nh-stack") ? [el] : Array.prototype.slice.call(el.querySelectorAll(".nh-items"));
      hset.forEach(function (sc) {
        var vs = sc.querySelectorAll(".nh-split .nh-v"), rs = sc.querySelectorAll(".nh-split .nh-r"), mv = 0, mr = 0;
        vs.forEach(function (x) { x.style.width = "auto"; mv = Math.max(mv, x.getBoundingClientRect().width); });
        rs.forEach(function (x) { x.style.width = ""; x.style.display = "inline-block"; mr = Math.max(mr, x.getBoundingClientRect().width); });
        if (mv > 0) vs.forEach(function (x) { x.style.width = Math.ceil(mv) + "px"; });
        if (mr > 0) rs.forEach(function (x) { x.style.boxSizing = "border-box"; x.style.paddingRight = ""; x.style.textAlign = "right"; x.style.width = Math.ceil(mr) + "px"; });
        // レースの数が少ない行（10/16 Naoto「1レースのRを2レースの・の位置に」）＝その行のRの中心を、いちばん多い行の
        // 「右から数えて（足りない数）番目の・」の中心に合わせる（右の余白で左へずらす）。1レース×2レース＝Rが・の真下
        var cnt = function (x) { return x.querySelectorAll(".nh-dot").length + 1; }, rsa = Array.prototype.slice.call(rs), mc = 0;
        rsa.forEach(function (x) { mc = Math.max(mc, cnt(x)); });
        var ref = rsa.filter(function (x) { return cnt(x) === mc; })[0];
        if (ref && mc > 1) rsa.forEach(function (x) {
          var k = cnt(x);
          if (k >= mc || !x.lastChild || x.lastChild.nodeType !== 3) return;
          var dots = ref.querySelectorAll(".nh-dot"), dot = dots[dots.length - (mc - k)];
          if (!dot) return;
          var rg = document.createRange(); rg.selectNodeContents(x.lastChild);
          var rb = rg.getBoundingClientRect(), db = dot.getBoundingClientRect();
          var shift = (rb.left + rb.right) / 2 - (db.left + db.right) / 2;
          if (shift > 0) x.style.paddingRight = Math.round(shift) + "px";
        });
      });
    }
    // 名前の札の幅をいちばん広い札にそろえる（9/27 Naoto「カズとムネオの文字数の違いで場名の頭がずれる」）＝縦積みのときだけ。
    // 文字数em の見積もりでは合わなかった（書体の字幅が1emより狭い）＝描いた後に実寸で測る
    if (el.classList.contains("nh-stack")) {
      var nms = el.querySelectorAll(".nh-name"), mw = 0;
      nms.forEach(function (n) { mw = Math.max(mw, n.getBoundingClientRect().width); });
      if (mw > 0) nms.forEach(function (n) { n.style.boxSizing = "border-box"; n.style.minWidth = Math.ceil(mw) + "px"; });
      if (NHDOT === "g") { // §143
        var its = el.querySelectorAll(".nh-item.nh-split"), iw = 0;
        its.forEach(function (x) { x.style.minWidth = ""; iw = Math.max(iw, x.getBoundingClientRect().width); });
        if (iw > 0) its.forEach(function (x) { x.style.boxSizing = "border-box"; x.style.minWidth = Math.ceil(iw) + "px"; });
      }
    }
  }

  /* §143（10/16 Naoto「しょーたの別府と四日市で・の位置がズレてる」）note勝負バナーの番号を1つずつ枠に入れ、縦に並ぶ番号どうしで枠の幅をそろえる（右寄せ）＝「・」が縦にそろう */
  var NHDOT = params.get("nhdot") === "0" ? "" : (params.get("nhdot") || "h");
  // §162（10/19 Naoto）右上の時計も配信の遅れ（CLOSE_LAG・実測で約20秒）ぶん進める＝視聴者の画面で本当の時刻。&clklag=0 で時計だけ旧
  var CLK_LAG_MS = params.get("clklag") === "0" ? 0 : CLOSE_LAG * 1000;
  function tickClock() {
    var now = new Date(Date.now() + CLK_LAG_MS);
    var days = ["日", "月", "火", "水", "木", "金", "土"];
    var d = now.getFullYear() + "/" + (now.getMonth() + 1) + "/" + now.getDate() + "（" + days[now.getDay()] + "）";
    var t = pad2(now.getHours()) + ":" + pad2(now.getMinutes()); // 秒は出さない（8/5 FB）
    document.querySelectorAll("[data-clock-date]").forEach(function (el) { el.textContent = d; });
    document.querySelectorAll("[data-clock-time]").forEach(function (el) { el.textContent = t; });
  }

  /* ---------- タイマー（右レール共通）＝場別締切カード
     現行配信の締切ボードを踏襲：場ごとに次レースの 発走／民間締切／公式締切 をMM:SSでカウントダウン。
     表示中の場のカードは赤ヘッダー。発走時刻を過ぎたら即・次レースへ自動送り。
     民間締切の信号機色：残5分＝緑→残3分＝黄→残1分＝赤（締切後も赤キープ）＋切替時にピピッ音。 ---------- */
  function nextByVenue() {
    var names = state.venues.map(function (v) { return v.name; });
    if (!names.length && timetable) {
      names = (timetable.venues || []).slice(0, 2).map(function (v) { return v.name; });
    }
    var now = nowSec();
    var races = allRaces();
    return names.map(function (name) {
      var next = null, last = null;
      races.forEach(function (r) {
        if (r.venue === name && r.startSec > now && !next) next = r;
        if (r.venue === name && r.startSec <= now) last = r; // 直前に発走したレース（TFX）
      });
      var c = { venue: name, race: next };
      if (TFX && last) {
        var el = now - last.startSec;
        if (el < TFX_FLASH) { c.race = last; c.flash = true; }                  // 発走の瞬間＝「🚴 発走！」
        else if (el < TFX_RACE) { c.race = last; c.run = true; }   // §89 発走からちょうど3分まで「レース中」（発走！の長さに関係なく終わりを固定・9/28 Naoto）
      }
      return c;
    });
  }
  /* タイマー演出（9/26 Naoto・要件定義§40・✅本番既定ON・&tfx=0 で従来に戻す）
     A＝締切カード（公式締切〜発走）は「発走 15:36／発走まで 2:57／🔔 締切りました！」／発走の瞬間に「🚴 発走！」（TFX_FLASH秒）／
       その後 TFX_RACE秒は同じレースのまま黒地に「レース中」＋カウントダウン→0で次のレースへ
     B＝残り10秒は数字が変わる瞬間に1回ずつ脈打つ／締切の瞬間に「締切」をハンコ（水平）
     D＝note予想のレースは見出しのR番号の右に🔥（ゆらゆら） */
  var TFX = params.get("tfx") !== "0";
  /* 🧪§90（9/28 Naoto「最後のレースが終わって本日の場を全部消したら、タイマー枠にお礼のメッセージ・予想枠にも何か」）モック＝&byemsg=1|2 のときだけ。
     本日の場が0場（時刻表は取得済み）で、タイマー枠＝お礼カード1枚／予想枠＝1「本日のまとめ」（的中・最高倍率・回収率）・2 お礼の一言 */
  var BYEMSG = +params.get("byemsg") || 0;
  // ✅§90 タイマー枠のお礼カードは本番（9/28 Naoto「タイマーのところはいい感じ・先に本番」）。&byetimer=0 で止める。予想枠はまだモック（BYEMSG）
  var BYETIMER = params.get("byetimer") !== "0";
  var TFX_FLASH = 20, TFX_RACE = +params.get("trace") || 180; // 発走！は20秒（§87追補 9/28 Naoto「20秒にすると映像で発走するタイミングになる」・16秒←8秒←4秒）。レース中は**発走からちょうど3分で終わる**（§89 9/28 Naoto＝旧「発走！のあと3分」だと発走！を伸ばすたび終わりが後ろへずれた。TFX_RACE＝発走からの秒）
  if (TFX && document.body) document.body.classList.add("tfx");
  /** そのレースを席にいる誰かが note予想にしているか（D） */
  function timerNoteOn(venue, no) {
    var k = window.Derive.raceKey(venue, no);
    return (state.racers || []).some(function (rc) {
      var p = rc ? window.Derive.resolvePred(state, k, rc.id) : null;
      return !!(p && p.entry && p.entry.isNote);
    });
  }
  var timerModes = {}; // 場→前回のモード（締切カードへ切り替わった瞬間だけスタンプを押すため）
  /* 🧪本日終了の演出（9/27 Naoto「本日終了の演出どうする？」・&vdonefx=1|2|3）
     1＝「本日終了」の赤いハンコがドン→約4秒後にふだんの本日終了（グレー）へ
     2＝シャッターが上から下りて閉まる（閉まったままが本日終了の見た目）
     3＝「おつかれさまでした！」を約4秒→「本日終了」へふわっと切替 */
  var DONEFX = +(params.get("vdonefx") || 2); // 9/27 本番化＝案2シャッター（Naoto「シャッターいいね」）。&vdonefx=0 で演出なし
  var DONEFX_MS = 4200;
  function scheduleDoneFx(venue, fx) {
    setTimeout(function () {
      document.querySelectorAll('.vt-card.dfx[data-venue="' + venue.replace(/"/g, "") + '"]').forEach(function (card) {
        if (fx === 3) {
          var t = card.querySelector(".vt-done");
          if (t) { t.textContent = "本日終了"; t.classList.add("dn-swap"); }
        }
        card.classList.remove("dfx", "dfx1", "dfx3"); // 2（シャッター）は閉まったまま＝dfx2 の動きだけ終わる
      });
      fitTimerHeads();
    }, fx === 2 ? 1600 : DONEFX_MS);
  }

  /* 警告音：Web Audio合成（素材ファイル不使用＝ライセンス管理外）。
     発音担当＝「いま表示されているソース」（8/7 FB60）。旧＝②固定は、①表示中に非表示の②が
     OBSに裏画面扱い（タイマー間引き＋音声バッファ遅延）され音が実測9秒遅れた。OBSはソースの
     表示/非表示をPage Visibilityで通知してくるため、タイマーを持つ①②が自分の表示中だけ鳴らせば
     見ている画面の色切替と同一ソース発音＝ズレゼロ・二重発音もなし。
     タイマーの無い⑤等の表示中は無音（8/7 Naoto了承）。
     ⚠️③レース展開は8/12 Step3で②と同じタイマーを持ったので発音対象に含める（8/15 追加）。
        当初の「タイマーの無い③」という前提が変わったのに、この行だけ8/7のまま取り残されていた
        ＝③表示中は色だけ変わって無音になっていた（Naoto指摘で発覚）。
        表示中の1ソースだけが鳴らす設計（audible）は不変なので、③を足しても二重発音は起きない。
     &sound=0＝完全無効／&sound=1＝表示状態に関わらず発音（旧挙動・検証用）。
     色切替と音ズレしないよう、コンテキストは起動時に初期化しておく（鳴らす瞬間の初期化遅延をなくす）。 */
  var SOUND_FORCE = params.get("sound") === "1";
  var SOUND = SOUND_FORCE || (params.get("sound") !== "0" &&
    (SCENE === "race" || SCENE === "talk" || SCENE === "tenkai"));
  function audible() { return SOUND && (SOUND_FORCE || document.visibilityState === "visible"); }
  var audioCtx = null;
  if (SOUND) {
    try {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      // 無音キープアライブ＝出力ストリームを開きっぱなしにする（初音の出力遅延・suspend復帰遅延の対策・8/6 FB6）
      var kaG = audioCtx.createGain(); kaG.gain.value = 0;
      var kaO = audioCtx.createOscillator(); kaO.frequency.value = 40;
      kaO.connect(kaG); kaG.connect(audioCtx.destination); kaO.start();
      setInterval(function () { if (audioCtx.state === "suspended") audioCtx.resume(); }, 1000);
    } catch (e) {}
  }
  function beepAt(atTime) {
    if (!audible()) return;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === "suspended") audioCtx.resume();
      var t = Math.max(atTime || 0, audioCtx.currentTime);
      [0, 0.18].forEach(function (off) { // 短音2連＝ピピッ
        var o = audioCtx.createOscillator();
        var g = audioCtx.createGain();
        o.type = "square";
        o.frequency.value = 1175;
        g.gain.setValueAtTime(0.0001, t + off);
        g.gain.exponentialRampToValueAtTime(0.18, t + off + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + off + 0.13);
        o.connect(g);
        g.connect(audioCtx.destination);
        o.start(t + off);
        o.stop(t + off + 0.15);
      });
    } catch (e) { /* 音を出せない環境では無音のまま */ }
  }
  /* ══ §159 回収額のカウントアップの音（10/18 Naoto・決定の経緯＝モック/カウントアップ音/再開メモ.md・試聴.html の案H2） ══
     ・「＋¥」が浮かんでカウントが始まる0.4秒前に「ドゥン」→ カウント開始と同時に遊戯王のライフポイント風「とぅるるる」
       （700Hz 一定・1秒に15回点滅・和音なし）→ 数字が止まった瞬間にピタッと止めて大判コイン「チャリーン」＋回収額をポンと弾ませる
     ・プラ転（カウントが投資を追い越した瞬間）＝「ピコーン」／万車の的中＝チャリーンの余韻が長い・キラキラ多め・低音強め
     ・鳴らすのはタイマーの「ピピッ」と同じく表示中の1ソースだけ（audible＝①②③で二重にならない）。回収が減った（確定し直し）ときは鳴らさない
     ・テスト接続のOBSで Naoto が配信者の声との音量バランスを確認（10/18・0.6は大きい→0.45）→ ✅本番既定ON。
       &cusnd=0 で止める／&cuvol=0.45 音量（試聴ページの音量つまみと同じ目盛り）
     ⚠️ヘッドレスEdgeでは AudioContext の時計が進まない＝音そのものはクロコ側で確かめられない（JSエラーの有無まで）。聞こえ方は Naoto の耳で */
  var CUSND = params.get("cusnd") !== "0";
  // 点滅の速さ＝10/18 Naoto「15回/秒に」（試聴の既定30から変更）。&curate= で試せる
  // 音量＝10/18 Naoto がテストOBSで聞いて「大きい」→ 0.6 → 0.45 → 10/18夜「ちょっと大きい」→ 0.3 → 0.2 → 0.1 → 10/19 §165 の音に変えて試聴ページで 0.3。&cuvol= で試せる
  var CU_VOL = +(params.get("cuvol") || 0.3), CU_PITCH = 700, CU_RATE = +(params.get("curate") || 15), CU_DUN_LEAD_MS = 400;
  var cuMaster = null, cuManche = {}; // cuManche＝配信者ID→万車の的中を出した時刻（次のカウントアップを「大きい的中」の音にする）
  function cuCtx() {
    if (!CUSND || !audible()) return null;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === "suspended") audioCtx.resume();
      if (!cuMaster) { cuMaster = audioCtx.createGain(); cuMaster.gain.value = CU_VOL; cuMaster.connect(audioCtx.destination); }
      return audioCtx;
    } catch (e) { return null; }
  }
  function cuTone(t, freq, dur, type, peak, freqEnd) {
    var o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type || "sine"; o.frequency.setValueAtTime(freq, t);
    if (freqEnd) o.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak || 0.2, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(cuMaster); o.start(t); o.stop(t + dur + 0.02);
  }
  function cuBoom(t, amp) { // 「ドゥン」＝150Hz→45Hz に落ちる低い一発
    var o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = "sine"; o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.35);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(amp, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
    o.connect(g); g.connect(cuMaster); o.start(t); o.stop(t + 0.5);
  }
  function cuCoinRing(t, f0, dur, amp) { // 金属の円板の鳴り（整数倍でない倍音を重ねる）
    [[1, 0.1], [1.47, 0.06], [2.09, 0.05], [2.56, 0.03], [3.1, 0.02]].forEach(function (p) {
      cuTone(t, f0 * p[0], dur / Math.sqrt(p[0]), "sine", p[1] * amp);
      cuTone(t, f0 * p[0] * 1.004, dur / Math.sqrt(p[0]), "sine", p[1] * amp * 0.6);
    });
  }
  function cuDun() { try { if (cuCtx()) cuBoom(audioCtx.currentTime + 0.01, 0.3); } catch (e) {} }
  function cuChime(big) { // 大判コイン「チャリーン」＋キラキラ（試聴 CHIMES.shine）
    if (CUKATA) return cuTinrun(); // §165 ティンるんてぃんるん（万車も同じ）
    try {
      if (!cuCtx()) return;
      var t = audioCtx.currentTime + 0.01;
      cuBoom(t, big ? 0.3 : 0.18);
      cuCoinRing(t, 1976, big ? 2.2 : 1.6, 1.6);
      cuCoinRing(t + 0.09, 2960, big ? 1.8 : 1.2, 1.1);
      for (var i = 0; i < (big ? 10 : 5); i++) cuTone(t + 0.15 + i * 0.07, 4200 + Math.random() * 2500, 0.3, "sine", 0.035);
    } catch (e) {}
  }
  function cuPikon() { // プラ転「ピコーン」（試聴 PLATENS.pikon）
    if (CUKATA || CUDREAM) return; // §165 ピコーンは鳴らさない（10/19 Naoto）・§169 も同じ
    try {
      if (!cuCtx()) return;
      var t = audioCtx.currentTime + 0.01;
      cuTone(t, 1175, 0.06, "square", 0.07, 2349); cuTone(t + 0.06, 2349, 0.35, "sine", 0.12); cuTone(t + 0.06, 3520, 0.2, "sine", 0.04);
    } catch (e) {}
  }
  /* ══ §165（10/19 Naoto）カウントアップの音を競輪場の払戻機に＝試聴.html の「K3＋最後は『ティンるんてぃんるん』」（モーターなし・ピコーンなし） ══
     ・カウント中＝払戻機がお札を数える音（K3）＝Naoto の YouTube（shorts/33W-Jeqm9Es 10.9〜14.2秒）を数字で測った値：
       1秒に28回（ゆらぎ±5%）・約0.22秒ごとの強弱（4.5回/秒）・粒＝帯域を絞った雑音（1.7〜2.1kHz 13ms＋2.4kHz の細い鳴り 16ms＋6.5kHz のシャー 8ms）。粒の大きさ CU_K3_GAIN＝2.5倍
     ・止まった瞬間＝お札が戻る「ティンるんてぃんるん」＝YouTube（shorts/F6SASttfHT8 18.57秒〜）の測定値：高いド（1047＋2093Hz）とソ（784＋1568＋3136Hz）を約0.26秒おきに ド・ソ・ド・ソ（最後のソは0.6秒で消える）。万車も同じ
     ・プラ転のピコーンは鳴らさない（見た目の金色・プラ転！は今のまま）。始まりのドゥン・数字のポンは今のまま。音量 CU_VOL＝0.3
     ・&cukata=0 で §159 の音（とぅるるる＋チャリーン＋ピコーン）／&cuk3=＝粒の大きさ。元の音は使わない（数字をまねて合成） */
  var CUKATA = params.get("cukata") !== "0";
  var CU_K3_GAIN = +(params.get("cuk3") || 2.5);
  // §165改（10/19 Naoto「カタカタ→ティンるんの間に一拍置きたい」→ 試聴で0.4秒／「ポンを音に合わせて2回」）
  //   最後の粒が鳴り終わってから CU_TIN_GAP 秒あけて「ティンるんてぃんるん」・ポンはティン（0秒）とてぃん（0.52秒）の頭。&cugap=秒・&cubump2=0 で1回
  var CU_TIN_GAP = params.get("cugap") === null ? 0.4 : (+params.get("cugap") || 0), CU_BUMP2 = params.get("cubump2") !== "0";
  var cuNoiseBuf = null;
  function cuNoise() {
    if (!cuNoiseBuf) {
      cuNoiseBuf = audioCtx.createBuffer(1, audioCtx.sampleRate * 2, audioCtx.sampleRate);
      var d = cuNoiseBuf.getChannelData(0);
      for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    var src = audioCtx.createBufferSource(); src.buffer = cuNoiseBuf; return src;
  }
  function cuBand(t, freq, q, dur, amp) { // 帯域を絞った雑音の短い1粒
    var n = cuNoise(), f = audioCtx.createBiquadFilter(), g = audioCtx.createGain();
    f.type = "bandpass"; f.frequency.value = freq; f.Q.value = q;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(amp, t + 0.0015); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    n.connect(f); f.connect(g); g.connect(cuMaster); n.start(t, Math.random()); n.stop(t + dur + 0.02);
  }
  function cuK3Grain(t) {
    var ph = (t * 4.5) % 1, acc = 0.65 + 0.35 * Math.pow(Math.cos(ph * Math.PI * 2) * 0.5 + 0.5, 2);
    var a = acc * (0.85 + Math.random() * 0.15) * CU_K3_GAIN;
    cuBand(t, 1700 + Math.random() * 400, 1.6, 0.013, 0.36 * a);
    cuBand(t, 2400, 9, 0.016, 0.22 * a);
    cuBand(t + 0.001, 6500, 1.2, 0.008, 0.08 * a);
  }
  /** カタカタを鳴らし始める＝粒を AudioContext の時刻で0.08秒先まで予約し続ける（33msごと）。戻り値 { stop } か null */
  function cuKataStart() {
    try {
      if (!cuCtx()) return null;
      var c = audioCtx, nextT = c.currentTime + 0.01;
      var fill = function () { var until = c.currentTime + 0.08; while (nextT < until) { cuK3Grain(nextT); nextT += (1 / 28) * (1 + (Math.random() * 2 - 1) * 0.05); } };
      fill();
      var timer = setInterval(function () { try { fill(); } catch (e) {} }, 33);
      return { stop: function () { clearInterval(timer); return nextT - 1 / 28 + 0.02; } }; // §165改 最後の粒の鳴り終わり
    } catch (e) { return null; }
  }
  function cuTinrun(at) { // お札が戻る「ティンるんてぃんるん」（試聴 CHIMES.henkyaku）。at＝鳴らし始める AudioContext の時刻（省略＝今）
    try {
      if (!cuCtx()) return;
      var t = Math.max(audioCtx.currentTime + 0.01, at || 0);
      var C = [[1047, 1], [2093, 0.8]], G = [[784, 1], [1568, 0.9], [3136, 0.45]];
      [[0, C, 0.36, 0.11], [0.26, G, 0.36, 0.11], [0.52, C, 0.36, 0.12], [0.79, G, 0.6, 0.12]].forEach(function (n) {
        n[1].forEach(function (pt) { cuTone(t + n[0], pt[0], n[2] / Math.sqrt(pt[0] / n[1][0][0]), "sine", n[3] * pt[1]); });
      });
    } catch (e) {}
  }
  /* ══ §169（10/24 Naoto）カウントアップの音を「ブルル→ブシューン＋ベル＋コイン」に＝試聴.html の案M1＋決定音B6 ══
     ・きっかけ＝視聴者「§165 のカタカタが虫が飛んでるみたい」。Naoto 指定の動画（pSiukQrmHWM・30〜35秒）を数字で測った値：
       カウント中＝200Hz の正弦（高さ一定）を1秒に13.4回の正弦で強弱（いちばん弱いところで約1割＝ゲイン 0.555±0.445）。元の音は使わない
     ・止まった瞬間（間0秒）＝ブシューン（低い音が160→45Hz に下がる「ブ」＋雑音の帯域が7k→1.2kHz へ流れる「シュー」0.45秒・強さ0.7）
       ＋ベル（1936Hz＋1952Hz のうなり＋7742Hz＋3871Hz＋661Hz・約1.3秒）＋コイン（cuCoinRing 2637Hz）。決定音だけ0.35倍（10/26 0.7→0.35）
     ・万車（大きい的中）＝シューが1.3倍長く・ベルとコインの余韻が長い。数字のポンは1回＝決定音の頭から 0.05秒＋PCの音の出遅れ（outputLatency）だけ遅らせる
     ・始まりのドゥン（カウント0.4秒前）は今のまま・プラ転のピコーンは鳴らさない。&cudream=0 で §165（カタカタ＋ティンるん）
     ・&cubrr=倍（ブルルの大きさ）／&cudvol=倍（決定音の大きさ）／&cubumpdly=秒（ポンの遅れ） */
  var CUDREAM = params.get("cudream") !== "0";
  var CU_BRR_GAIN = +(params.get("cubrr") || 1), CU_DECIDE_VOL = +(params.get("cudvol") || 0.35); // 10/24 試聴1.5倍→今の本番より約12dB大きい（測定）→ Naoto 0.7倍（約6dB大きい程度）→ 10/26 Naoto「決定音だけ音量半分」0.35倍
  var CU_BUMP_DLY = params.get("cubumpdly") === null ? 0.05 : (+params.get("cubumpdly") || 0); // 10/24 Naoto 0.3→0.05秒
  /** ブルルを鳴らし始める。戻り値 { stop }（stop の返り値＝鳴り終わりの AudioContext 時刻）か null */
  function cuBrrStart() {
    try {
      if (!cuCtx()) return null;
      var c = audioCtx, t = c.currentTime, peak = 0.22 * CU_BRR_GAIN;
      var o = c.createOscillator(), am = c.createGain(), vol = c.createGain(), lfo = c.createOscillator(), lfoAmp = c.createGain(), off = c.createConstantSource();
      o.frequency.value = 200; lfo.frequency.value = 13.4; lfoAmp.gain.value = 0.445; off.offset.value = 0.555; am.gain.value = 0;
      lfo.connect(lfoAmp); lfoAmp.connect(am.gain); off.connect(am.gain); o.connect(am); am.connect(vol); vol.connect(cuMaster);
      vol.gain.setValueAtTime(0.0001, t); vol.gain.exponentialRampToValueAtTime(peak, t + 0.02);
      [o, lfo, off].forEach(function (n) { n.start(t); });
      return { stop: function () {
        try {
          var s = c.currentTime; vol.gain.cancelScheduledValues(s); vol.gain.setValueAtTime(peak, s); vol.gain.exponentialRampToValueAtTime(0.0001, s + 0.04);
          [o, lfo, off].forEach(function (n) { n.stop(s + 0.06); });
          return s;
        } catch (e) { return null; }
      } };
    } catch (e) { return null; }
  }
  function cuBushu(t, big, amp, len) { // 「ブ」＋「シュー」
    var o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.setValueAtTime(160, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.25);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.55 * amp, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.connect(g); g.connect(cuMaster); o.start(t); o.stop(t + 0.4);
    var L = len * (big ? 1.3 : 1), n = cuNoise(), f = audioCtx.createBiquadFilter(), ng = audioCtx.createGain();
    f.type = "bandpass"; f.Q.value = 1.2; f.frequency.setValueAtTime(7000, t); f.frequency.exponentialRampToValueAtTime(1200, t + L);
    ng.gain.setValueAtTime(0.0001, t); ng.gain.exponentialRampToValueAtTime(0.45 * amp, t + 0.015); ng.gain.exponentialRampToValueAtTime(0.12 * amp, t + L * 0.5); ng.gain.exponentialRampToValueAtTime(0.0001, t + L);
    n.connect(f); f.connect(ng); ng.connect(cuMaster); n.start(t, Math.random()); n.stop(t + L + 0.02);
  }
  function cuDreamBell(t, big) { // ベル（試聴 mBell）
    var L = big ? 1.8 : 1.3;
    [[1936, 0.16, L], [1952, 0.1, L], [7742, 0.034, L * 0.45], [3871, 0.006, L * 0.5], [661, 0.055, L * 0.45]].forEach(function (p) {
      var o = audioCtx.createOscillator(), g = audioCtx.createGain(); o.frequency.value = p[0];
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(p[1], t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + p[2]);
      o.connect(g); g.connect(cuMaster); o.start(t); o.stop(t + p[2] + 0.05);
    });
  }
  /** 決定音（試聴 DECIDE.B6）。at＝鳴らし始める AudioContext の時刻。決定音だけ CU_DECIDE_VOL 倍（つなぐ間だけ cuMaster を差し替える） */
  function cuDecide(at, big) {
    try {
      if (!cuCtx()) return;
      var t = Math.max(audioCtx.currentTime + 0.01, at || 0), real = cuMaster, g = audioCtx.createGain();
      g.gain.value = CU_DECIDE_VOL; g.connect(real); cuMaster = g;
      try { cuBushu(t, big, 0.7, 0.45); cuDreamBell(t + 0.04, big); cuCoinRing(t + 0.06, 2637, big ? 1.8 : 1.4, 1.5); } finally { cuMaster = real; }
    } catch (e) {}
  }
  /** 「とぅるるる」を鳴らし始める＝700Hzの矩形波＋1オクターブ上のサイン波を、CU_RATE（15Hz）の矩形波で点滅させる。戻り値 { stop } か null */
  function cuLifeStart() {
    if (CUDREAM) return cuBrrStart(); // §169 ブルル
    if (CUKATA) return cuKataStart(); // §165 カタカタ
    try {
      if (!cuCtx()) return null;
      var c = audioCtx, t = c.currentTime;
      var o = c.createOscillator(), o2 = c.createOscillator(), gate = c.createGain(), vol = c.createGain();
      var lfo = c.createOscillator(), lfoAmp = c.createGain(), off = c.createConstantSource(), o2g = c.createGain();
      o.type = "square"; o.frequency.value = CU_PITCH; o2.type = "sine"; o2.frequency.value = CU_PITCH * 2;
      lfo.type = "square"; lfo.frequency.value = CU_RATE; lfoAmp.gain.value = 0.5; off.offset.value = 0.5;
      gate.gain.value = 0; lfo.connect(lfoAmp); lfoAmp.connect(gate.gain); off.connect(gate.gain);
      o2g.gain.value = 0.4;
      o.connect(gate); o2.connect(o2g); o2g.connect(gate); gate.connect(vol); vol.connect(cuMaster);
      vol.gain.setValueAtTime(0.0001, t); vol.gain.exponentialRampToValueAtTime(0.07, t + 0.02);
      [o, o2, lfo, off].forEach(function (n) { n.start(t); });
      return { stop: function () {
        try {
          var s = c.currentTime; vol.gain.cancelScheduledValues(s); vol.gain.setValueAtTime(vol.gain.value, s); vol.gain.linearRampToValueAtTime(0, s + 0.02);
          [o, o2, lfo, off].forEach(function (n) { n.stop(s + 0.05); });
        } catch (e) {}
      } };
    } catch (e) { return null; }
  }
  /* 色切替と音のズレ対策（8/6 FB6）：境界の実時刻にサンプル精度で事前予約する。
     キー＝「日付|民間締切の絶対秒|境界秒」＝レースごと・境界ごとに1回だけ（即時フォールバックとの二重鳴り防止）。
     ⚠️日付を前置するのは、締切の絶対秒が「0時からの経過秒」で日付を持たないため（8/15 追加）。
        ミッドナイトは毎日ほぼ同じ20分グリッド＝前日と発走時刻が一致した瞬間にキーが衝突し、
        OBSソースを開きっぱなしにしていると「もう鳴らした」扱いで永久に無音になっていた。
        autoSwitched（FB71）・narabiAuto（8/8）と同じ日跨ぎ事故で、ここだけ対策が漏れていた。
        呼び出し側ではなくこの中で足す＝予約と即時フォールバックの両方に一度で効く。 */
  var beepDone = {};
  function scheduleBeep(key, delaySec) {
    if (!audible()) return; // 非表示中は「鳴らした扱い」にもしない（表示切替直後の境界はフォールバックが拾える）
    var k = todayStr() + "|" + key;
    if (beepDone[k]) return;
    beepDone[k] = true;
    beepAt(audioCtx ? audioCtx.currentTime + Math.max(0, delaySec) : 0);
  }

  /* ---------- 発走時刻の自動シーン切替（8/9 FB95・8/11 FB128で発走10秒前に前倒し） ----------
     トーク中の切替忘れ対策：レースの発走10秒前になったらOBSのシーンを②レース観戦へ自動で切り替える。
     （当初は発走ちょうど＝視聴者から「レース映像切り替わってないよ？」の心配コメントが出たため前倒し。
       判定時刻に先読み秒を足すだけ＝共用のjustStartedRaceは不変・遅れ拾いの後端120秒も維持）
     実行者＝「いま表示されているソース」（FB60と同じPage Visibility判定）＝①トーク・③レース展開・（旧）③結果。
       ④待機は対象外＝無人でレース映像だけが流れる区間を作らない（§2-3の審査設計を壊さない）。
       ⑤広告も対象外＝案件の表示義務がある画面を自動で中断しない。②自身は切替不要。
     ⚠️**③レース展開は8/12に追加**。発走直前の隊列解説にいちばん使う画面＝①と同じ「出しっぱなし」事故が
       起きる場所なので、①と同じ扱いにする。発走から120秒を過ぎて開いた③は対象外なので、
       レース後に展開を振り返る使い方は引っ張られない。
     window.obsstudio.setCurrentScene は、OBS側でこのソースの「ページの権限」を
     「OBSへの高度なアクセス」にしたときだけ効く（未設定なら何も起きない＝安全側・手順書参照）。
     ON/OFF＝コンソール本日設定「発走時刻に②レース観戦へ自動切替」（既定ON）。
     切替先は②で始まるシーン名を自動検出（&racescene=名前 で上書き可＝OBS側だけの保険）。
     発火は1レース1回（キーはFB71の教訓で日付込み）。発走から2分以内なら遅れて表示されたソース
     （⑤広告からの復帰・OBS再起動直後）でも切り替える＝「出しっぱなし」を拾う */
  var AUTOSW = SCENE === "talk" || SCENE === "tenkai" || SCENE === "result";
  var SWITCH_LEAD = 10;  // 発走の何秒前に切り替えるか（8/11 FB128・0で発走ちょうどの旧動作。コンソール側ALIGN_LEADと同値に保つ）
  var SWITCH_WIN = 120;  // 発走からこの秒数まで＝そのレースが映像に映っているとみなし切替してよい
  var autoSwitched = {}; // 日付|場|R → 済
  var obsCtrlLevel = null; // OBSページ権限（デバッグ表示用。4以上＝切替可）
  if (window.obsstudio && window.obsstudio.getControlLevel) {
    try { window.obsstudio.getControlLevel(function (l) { obsCtrlLevel = l; }); } catch (e) {}
  }
  function autoSceneTick() {
    if (!AUTOSW || !window.obsstudio || typeof window.obsstudio.setCurrentScene !== "function") return;
    if (!state || !timetable || !state.venues.length) return;
    if (state.cfg.autoScene === false) return;
    if (document.visibilityState !== "visible") return; // 表示中のソースだけが切り替える（FB60）
    var names = {};
    state.venues.forEach(function (v) { names[v.name] = true; });
    var just = window.Derive.justStartedRace(
      allRaces().filter(function (r) { return names[r.venue]; }),
      nowSec() + SWITCH_LEAD, SWITCH_LEAD + SWITCH_WIN);
    if (!just) return;
    var k = todayStr() + "|" + just.venue + "|" + just.no;
    if (autoSwitched[k]) return;
    autoSwitched[k] = true;
    switchToRaceScene();
  }
  /* 切替先のシーンは**実機から名前を検出**する（頭の丸数字→キーワード→固定名の順）。
     ⚠️FB95（②へ）とFB149（①へ）で同じ手口なので**1つの表と1つの関数**にしてある。
        写して2本持つと、片方だけ直したときに「②は追従するのに①はしない」が起きる。
       param…OBS側だけで上書きしたいとき用のURLパラメータ（シーン名を大きく変えた場合の保険） */
  var SCENE_TARGETS = {
    race: { param: "racescene", head: "②", word: "レース", name: "②レース観戦" },
    talk: { param: "talkscene", head: "①", word: "トーク", name: "①トーク" }
  };
  function switchToScene(kind) {
    var t = SCENE_TARGETS[kind];
    var go = function (name) { try { window.obsstudio.setCurrentScene(name); } catch (e) {} };
    var fixed = params.get(t.param);
    if (fixed) return go(fixed);
    try { // シーン名は改名に備えて実機から検出（頭の丸数字→キーワードを含む→固定名の順）
      window.obsstudio.getScenes(function (list) {
        var target = null;
        (list || []).forEach(function (n) { if (!target && n.charAt(0) === t.head) target = n; });
        (list || []).forEach(function (n) { if (!target && n.indexOf(t.word) >= 0) target = n; });
        go(target || t.name);
      });
    } catch (e) { go(t.name); }
  }
  function switchToRaceScene() { switchToScene("race"); }

  /* ---------- 的中演出はトーク画面で見せる（8/29 FB149・Naoto依頼） ----------
     「的中演出はトークの大きいワイプで見てほしい」＝**②レース観戦・③レース展開を映している
     ときに的中演出が出たら、OBSのシーンを①トークへ自動で切り替える**。FB95（発走10秒前に②へ）
     のちょうど裏返しで、仕組み・注意点も同じ：
       実行者＝「いま表示されているソース」（Page Visibility・FB60）＝②③（旧③結果）だけ。
         ①自身は切替不要。**⑤広告・④待機は対象外**＝案件の表示義務がある画面／無人区間を
         自動で中断しない（FB95と同じ判断・§2-3の審査設計）。
       権限＝OBS側でそのソースの「ページの権限」が「OBSへの高度なアクセス」のときだけ効く。
         ⚠️**FB95では①と③にだけ設定してあれば足りていたが、これは②のソースにも要る**
         （②を映しているときに切り替えるのは②のページ自身だから）。未設定なら何も起きない＝安全側。
       トリガ＝`fireHitFx`＝**的中演出が出る瞬間そのもの**。だから「結果を確定した瞬間」と
         自動的に一致する（FB47＝自動確定由来では演出が出ない、も自動的に引き継ぐ）。
         リロード後に過去の的中で切り替わることもない（既存のseenHitsが再発火を止めている）。
       発火は**1レース1回**（FB95と同じ考え方）＝同じレースを2人が当てても1回。
         手で②へ戻した直後に、同じレースの遅れて来た的中で引き戻されない。
     ON/OFF＝FB95と同じ `state.cfg.autoScene`（既定ON・コンソールでは非表示＝常時ON）。
       OBS側だけで止めたいときは①②③のURLに `&hitscene=0`（緊急用の逃げ道）。 */
  var HITSW = SCENE === "race" || SCENE === "tenkai" || SCENE === "result";
  var HITSW_OFF = params.get("hitscene") === "0";
  var hitSwitched = {};   // 日付|場|R → 済（キーは日付込み＝FB71の教訓）
  function hitSceneSwitch(hit) {
    if (!HITSW || HITSW_OFF) return;
    if (!window.obsstudio || typeof window.obsstudio.setCurrentScene !== "function") return;
    if (state && state.cfg && state.cfg.autoScene === false) return;
    if (document.visibilityState !== "visible") return; // 表示中のソースだけが切り替える（FB60）
    // 的中IDは 場|R|配信者|式別|買い目（derive.jsのhitId）＝頭2つがレース。
    // 手動追加（manual-0等）はその文字列ごとキーにする＝レース単位に畳めないが二重発火は防げる
    var k = todayStr() + "|" + String((hit && hit.id) || "?").split("|").slice(0, 2).join("|");
    if (hitSwitched[k]) return;
    hitSwitched[k] = true;
    switchToScene("talk");
  }
  /* ══ §182 登録者のお祝い（11/1 Naoto「登録者1万人いった」）＝コンソールの「🎉お祝い」ボタン → state.celebrate = { at, n } ══
     ・出すのは①トークだけ（全画面・約11.5秒）。②③が映っているときに押されたら、映っているソースが①へ切り替える（FB149と同じ手口・同じ権限）
     ・①は「映っている」ときだけ流す。裏で受け取ったら、映った瞬間に流す（押してから CEL_FRESH 秒まで）
     ・流れ＝暗転＋紙吹雪 → 0→(n−10)を1.5秒・最後の10人は1人ずつ間を広げて → ドン（フラッシュ・後光・決定音）→「ありがとう！」
       → 6色が乾杯ポーズで下から登場（2人ずつ3組で向かい合ってグラスを合わせる）→ フェードアウト。見本＝モック/登録者1万人お祝い/
     ・同じ合図は1回だけ（localStorage に記憶＝読み直しで2回流れない・②③も①が流した合図では切り替えない）。
       押してから CEL_FRESH 秒を過ぎた合図は流さない（翌日・遅れて開いたOBS）
     ・コマ送り・紙吹雪は setTimeout/setInterval 駆動（rAF が来ない環境でも止まらない・サンバと同じ）
     ・&cel=0 で止める */
  var CEL = params.get("cel") !== "0";
  var CEL_FRESH = 120;
  var CEL_KEY = "stagekit.celebrated";
  var CEL_COLORS = ["pink", "red", "orange", "yellow", "green", "blue"];
  // 絵の元の向きが色でまちまち＝組の左は右向き・組の右は左向きにそろえる反転の表（red・yellow・green は元が右向き）
  var CEL_FLIP = { pink: true, red: true, orange: true, yellow: true, green: false, blue: false };
  var celPending = null, celBusy = false, celSwitched = {};
  function celSeen(id) {
    try { return (localStorage.getItem(CEL_KEY) || "").split(",").indexOf(id) >= 0; } catch (e) { return false; }
  }
  function celMark(id) {
    try {
      var a = (localStorage.getItem(CEL_KEY) || "").split(",").filter(Boolean).slice(-9);
      a.push(id);
      localStorage.setItem(CEL_KEY, a.join(","));
    } catch (e) {}
  }
  function celFresh(c) {
    var t = Date.parse(c && c.at);
    return !!t && Math.abs(Date.now() - t) < CEL_FRESH * 1000;
  }
  function celebrateCheck(s) {
    if (!CEL || !s || !s.celebrate || !s.celebrate.at) return;
    var c = s.celebrate;
    if (!celFresh(c) || celSeen(c.at)) return;
    if (SCENE === "talk") {
      if (celBusy) return;
      celPending = c;
      celTry();
      return;
    }
    if (SCENE !== "race" && SCENE !== "tenkai") return;
    if (celSwitched[c.at] || HITSW_OFF) return;
    if (!window.obsstudio || typeof window.obsstudio.setCurrentScene !== "function") return;
    if (document.visibilityState !== "visible") return; // 表示中のソースだけが切り替える（FB60）
    celSwitched[c.at] = true;
    switchToScene("talk");
  }
  function celTry() {
    if (!celPending || celBusy) return;
    if (document.visibilityState !== "visible") return;
    var c = celPending;
    celPending = null;
    if (!celFresh(c) || celSeen(c.at)) return;
    celMark(c.at);
    spawnCelebrate(+c.n || 10000);
  }
  if (SCENE === "talk") document.addEventListener("visibilitychange", celTry);
  var CEL_CF = ["#ffd23e", "#ff5fa2", "#35d07f", "#48b7ff", "#ff9430", "#c66bff", "#fff"];
  function celConfetti(box, n, fast) {
    for (var i = 0; i < n; i++) {
      var p = document.createElement("span");
      p.className = "cel-cf";
      p.style.left = (Math.random() * 100) + "%";
      p.style.setProperty("--c", CEL_CF[Math.floor(Math.random() * CEL_CF.length)]);
      p.style.setProperty("--d", (fast ? 1.6 + Math.random() : 2.6 + Math.random() * 1.6) + "s");
      p.style.setProperty("--sx", Math.round((Math.random() - .5) * 500) + "px");
      p.style.setProperty("--rot", Math.round(360 + Math.random() * 720) + "deg");
      box.appendChild(p);
      p.addEventListener("animationend", function () { this.remove(); });
    }
  }
  function spawnCelebrate(goal) {
    var stage = $("stage");
    if (!stage) return;
    celBusy = true;
    var fmt = function (v) { return v.toLocaleString("en-US"); };
    var box = document.createElement("div");
    box.className = "cel";
    box.innerHTML =
      '<div class="cel-dim"></div><div class="cel-halo"></div>' +
      '<div class="cel-txt"><div class="cel-sub">チャンネル登録者</div>' +
      '<div class="cel-num"><span>0</span><small>人</small></div><div class="cel-thx">ありがとう！</div></div>' +
      '<div class="cel-row"></div><div class="cel-clink" style="left:50%"><i></i><b>カンッ！</b></div><div class="cel-flash"></div>';
    var num = box.querySelector(".cel-num span"), row = box.querySelector(".cel-row");
    CEL_COLORS.forEach(function (c, i) {
      var d = document.createElement("div");
      d.className = "cel-ch" + (CEL_FLIP[c] ? " l" : "") + (i % 2 ? " pr" : " pl");
      d.style.backgroundImage = 'url("fx_kp_' + c + '_p.png")';
      row.appendChild(d);
    });
    stage.appendChild(box);
    // 端の2組にも「カンッ」の光（文字は真ん中の組だけ）＝組の境目に置く
    var chs = row.children;
    for (var p = 0; p < chs.length; p += 2) {
      if (p === 2) continue;
      var ck = document.createElement("div");
      ck.className = "cel-clink";
      ck.style.left = Math.round(row.offsetLeft + chs[p + 1].offsetLeft + 6) + "px";
      ck.innerHTML = "<i></i>";
      box.appendChild(ck);
    }
    var RUN = 1500, LAST = Math.min(10, goal), STEP0 = 70, STEPUP = 22;
    var CU = RUN;
    for (var s = 0; s < LAST; s++) CU += STEP0 + s * STEPUP;
    var base = goal - LAST, snd = null;
    setTimeout(function () {
      box.classList.add("on");
      snd = cuLifeStart();
    }, 30);
    var rain = setInterval(function () {
      if (!box.isConnected) { clearInterval(rain); return; }
      celConfetti(box, 5, false);
    }, 150);
    var st = Date.now();
    (function run() {
      if (!box.isConnected) return;
      var t = Math.min(1, (Date.now() - st) / RUN);
      num.textContent = fmt(Math.round(base * (1 - Math.pow(1 - t, 3))));
      if (t < 1) return setTimeout(run, 33);
      (function last(k) {
        if (k > LAST) return;
        setTimeout(function () { num.textContent = fmt(base + k); last(k + 1); }, STEP0 + (k - 1) * STEPUP);
      })(1);
    })();
    setTimeout(function () {
      if (snd) { try { snd.stop(); } catch (e) {} }
      cuDecide(0, true);
      box.classList.add("boom");
      celConfetti(box, 90, true);
    }, CU + 50);
    setTimeout(function () { box.classList.add("thx"); }, CU + 450);
    for (var i = 0; i < chs.length; i++) (function (el, k) {
      setTimeout(function () { el.classList.add("in"); }, CU + 900 + [2, 3, 1, 4, 0, 5][k] * 160);
    })(chs[i], i);
    setTimeout(function () { box.classList.add("kp"); celConfetti(box, 70, true); }, CU + 2100);
    setTimeout(function () { clearInterval(rain); box.classList.add("out"); }, CU + 7200);
    setTimeout(function () {
      if (box.parentNode) box.parentNode.removeChild(box);
      celBusy = false;
      celTry();
    }, CU + 8000);
  }
  /* ②が表示された瞬間をコンソールへ通知（FB96＝予想レースの自動追従のトリガー）。
     OBS内のソースだけが送る＝通常ブラウザで閲覧しているだけのタブが盤面を動かさないように */
  if (SCENE === "race" && window.obsstudio) {
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") {
        window.Sync.broadcast({ type: "sceneShown", scene: "race" });
      }
    });
  }

  var zoneRank = { "": 0, green: 1, yellow: 2, red: 3 };
  var zones = {}; // 場名 → 現在の信号機色（切替検知・発音用）
  function zoneOf(remain) {
    if (remain <= 60) return "red";     // 締切後もキープ
    if (remain <= 180) return "yellow";
    if (remain <= 300) return "green";
    return "";
  }
  function renderTimers() {
    var cards = nextByVenue();
    var now = nowSec();
    var offSec = (state.cfg.closeMin || 3) * 60 + CLOSE_LAG; // §160 締切カードも配信の遅れぶん早めに
    // 公式締切〜発走の間は「締切ました」CTAカードに切り替える（モードもキーに含めて跨いだ瞬間に再構築）
    // グレードもキーに含める＝場タブ廃止（FB99）でバッジがここへ移設・後着のグレードでも再構築される
    var keys = cards.map(function (c) {
      var closed = c.race && now >= c.race.startSec - offSec;
      return c.venue + "|" + (c.race ? c.race.no : "-") + (closed ? "C" : "") + "|" + gradeOfVenue(c.venue) +
        (TFX ? "|" + (c.flash ? "F" : "") + (c.run ? "R" : "") + (c.race && timerNoteOn(c.venue, c.race.no) ? "N" : "") : "");
    }).join(",");
    var bye = byeTimerOn(); // §90 お礼カード（本番）
    if (bye) keys = "BYE" + BYEMSG;
    // §152 お礼カードに切り替わった瞬間に明日の出走表も（旧＝5秒ごとの見直し待ち）
    if (TMSYNC && bye && keys !== timerRowKeys && SCENE === "talk") setTimeout(applyTomorrow, 0);
    if (keys !== timerRowKeys) {
      timerRowKeys = keys;
      var html = bye ? byeTimerHtml() : cards.map(function (c) {
        var closed = c.race && now >= c.race.startSec - offSec;
        if (TFX) {
          var mode = !c.race ? "done" : c.flash ? "flash" : c.run ? "run" : closed ? "closed" : "open";
          var prevMode = timerModes[c.venue];
          timerModes[c.venue] = mode;
          var liveIn = prevMode && prevMode !== mode; // 画面を見ている間に切り替わった（読み込み直後は演出しない）
          return tfxCardHtml(c, closed, mode, liveIn);
        }
        // グレードバッジ＝「〇R」の右（8/9 FB100・Naoto指定。FB99の場名横から移動）
        // 3〜4場でも表示する（8/11 FB126・松山GⅠ実戦でNaoto指摘）：カード幅に収めるため
        // 長い場名（3場=4字〜・4場=3字〜）はvh-tightで頭ごと一段縮小＝「いわき平＋GⅠ」でも折り返さない
        var gb = gradeBadge(c.venue);
        var tight = gb && cards.length >= 3 && c.venue.length >= (cards.length >= 4 ? 3 : 4);
        var head = '<div class="vt-head' + (tight ? " vh-tight" : "") + '">' + esc(c.venue) +
          (c.race ? '<span class="vt-r">' + c.race.no + "R</span>" : "") + gb + girlsBadge(c.venue, null, c.race) + "</div>";
        var body;
        if (!c.race) {
          body = '<div class="vt-rows"><div class="vt-done">' + (timetable ? "本日終了" : "時刻取得中…") + "</div></div>";
        } else if (closed) {
          // 発走時刻はヘッダーの小さい表示をやめ、CTA本文に大きく出す（8/6 FB10）
          body = '<div class="vt-rows vt-cta">' +
            '<div class="vt-cta-main">🔔 締切ました</div>' +
            '<div class="vt-cta-start">発走 ' + c.race.start + "</div>" +
            '<div class="vt-cta-line"><span class="vt-nb">チャンネル登録</span>・<span class="vt-nb">グッドボタン</span></div>' +
            '<div class="vt-cta-line">お願いします!!</div>' +
            "</div>";
        } else {
          body = '<div class="vt-rows">' +
            '<div class="vt-row"><span>発走</span><b>' + c.race.start + "</b></div>" +
            '<div class="vt-row"><span>民間<i class="vt-lx">締切</i></span><b data-net="' + c.race.startSec + '"></b></div>' +
            '<div class="vt-row"><span>公式<i class="vt-lx">締切</i></span><b data-off="' + c.race.startSec + '"></b></div>' +
            "</div>";
        }
        return '<li class="vt-card' + (!c.race ? " vt-done-card" : "") + '" data-venue="' + esc(c.venue) + '">' + head + body + "</li>";
      }).join("");
      // ③レース展開も②と同じタイマー（8/12 Step3）＝右レールは②と同一構造
      ["timer-talk", "timer-race", "timer-tk", "timer-prep"].forEach(function (id) { // #63 prep も
        var el = $(id);
        if (!el) return;
        el.innerHTML = html;
        // 場数に応じてカードをコンパクト化（3〜4場＝モーニング→昼の並走帯）
        el.className = id === "timer-prep" ? "timer-cards vt-n2 vt-p" + Math.max(2, Math.min(cards.length, 4)) // #63 prep は縦に積む
          : "timer-cards vt-n" + Math.max(2, Math.min(cards.length, 4));
      });
      // 見出し・ハンコの実測フィット（フォントの読み込みが遅れることがある＝少し後にもう2回）
      if (TFX) { fitTimerHeads(); setTimeout(fitTimerHeads, 800); setTimeout(fitTimerHeads, 2500); }
    }
    tickTimerCounts();
  }
  /** §90 モック：本日の場が0場（時刻表は取得済み）＝配信の終わり */
  function byeOn() { return !!(BYEMSG && timetable && state && !(state.venues || []).length); }
  /** §90 タイマー枠のお礼カード（本番）＝本日の場が0場 かつ 時刻表のその日の最後のレースの発走を過ぎた。
      ⚠️朝いちばんの場が入る前（1R発走の40分前まで）も0場＝「最後のレースの後」で絞らないと朝にお礼が出る。
      &byemsg（モック）のときは時刻の条件なしで出す（いつでも見た目を確かめられるように） */
  /* 10/1 Naoto「場を手で消さないと明日の出走表が出ない・23:36に配信を切った」＝本日の場が残っていても、
     残っている場が全部「本日終了」（最終レースの発走＋レース中 TFX_RACE 秒）になってから BYE_DONE_WAIT 秒たてば出す（お礼カード・明日の出走表）。
     旧＝0場になるまで出ない（コンソールが場を外すのは最終レースの結果から10分後＝9/30は23:51。前橋7Rの結果は23:41）。&byedone=0 で旧 */
  var BYEDONE = params.get("byedone") !== "0", BYE_DONE_WAIT = 60;
  function allVenuesDone() {
    var vs = (state && state.venues) || [];
    if (!vs.length || !timetable) return false;
    var names = {}, last = {};
    vs.forEach(function (v) { names[v.name] = 1; });
    allRaces().forEach(function (r) { if (names[r.venue] && (!(r.venue in last) || r.startSec > last[r.venue])) last[r.venue] = r.startSec; });
    var now = nowSec();
    return vs.every(function (v) { return (v.name in last) && now >= last[v.name] + TFX_RACE + BYE_DONE_WAIT; });
  }
  /** 時刻表のその日の最後のレースの発走（秒）・無ければ null */
  function lastRaceSec() {
    var last = null;
    allRaces().forEach(function (r) { if (typeof r.startSec === "number" && (last === null || r.startSec > last)) last = r.startSec; });
    return last;
  }
  /* §152（10/17 Naoto「最終レースが終わると本日の場を全部消す→明日の出走表がすぐ出ない」）
     ①0場になったのが、時刻表の最後のレースの発走 BYE_EARLY_MIN 分前より後なら、発走を待たずにお礼カード＋明日の出走表（&byeearly=0 で旧）
       ※「夕方以降なら」だと夜の部の開始前（まだ場を入れていない時間）にお礼が出てしまう＝最後のレースの近くだけに絞る
     ②お礼カードに切り替わった瞬間に明日の出走表も描く（&tmsync=0 で旧＝5秒ごとの見直し待ち）
     ③明日の時刻表は最後のレースの TMRW_PRE_MIN 分前から10分ごとに前もって取っておく（GASの作り直し20〜40秒を待たない・&tmpre=0 で旧） */
  var BYEEARLY = params.get("byeearly") !== "0", BYE_EARLY_MIN = 30;
  var TMSYNC = params.get("tmsync") !== "0";
  var TMPRE = params.get("tmpre") !== "0", TMRW_PRE_MIN = 60;
  function byeTimerOn() {
    if (byeOn()) return true;
    if (BYETIMER && BYEDONE && timetable && state && allVenuesDone()) return true;
    if (!BYETIMER || !timetable || !state || (state.venues || []).length) return false;
    // 0〜5時は前の日の配信の続き（9/30）＝本日の場0場ならもう終わっている。時刻表は0時に翌日へ切り替わる＝下の「最後のレースの後」が外れてお礼が消えていた
    if (nowSec() < 5 * 3600) return true;
    var last = lastRaceSec();
    return last !== null && nowSec() >= last - (BYEEARLY ? BYE_EARLY_MIN * 60 : 0);
  }
  function byeTimerHtml() {
    return '<li class="vt-card vt-bye-card"><div class="vt-rows vt-bye">' +
      '<div class="vt-bye-main">本日も最後までご視聴いただき<br>ありがとうございました！</div>' +
      '<div class="vt-bye-sub">チャンネル登録・グッドボタン<br>よろしくお願いします!!</div>' +
      "</div></li>";
  }
  /** §90 モック：予想枠の中身（1＝本日のまとめ／2＝お礼の一言） */
  /* §100 配信の終わり＝①右の出走表枠に「明日の出走表」（9/29〜30 Naoto・✅9/30 本番）。
     出す時＝タイマー枠のお礼カードと同じ（byeTimerOn＝本日の場0場＋その日の最後のレースの後／0〜5時は前の日の配信の続き）。止める＝&tmrw=0
     中身＝明日の昼の部・夜の部ごとに配信者（シフト表＝GAS action=shift）＋場（区分・グレード・開催何日目・1R〜最終R発走）。
     「明日」＝配信を始めた日の翌日（0〜5時は今日の時刻表がすでに「明日」）。
     検証用：&tmrwforce=1＝本日の場0場なら時刻に関係なく出す／&tmrwshift=えーす,ムネオ(モNG)|カズ,しょーた(ミッドのみ)＝配信者を手で渡す（昼|夜） */
  var TMRW = params.get("tmrw") !== "0";
  var TMRWFORCE = params.get("tmrwforce") === "1";
  var TMLIGHT = params.get("tmlight") !== "0"; // 夜の部の見出しを薄い紺＝濃い字（9/30 Naoto）。&tmlight=0 で紺地
  var TMFIT = params.get("tmfit") !== "0"; // 場が多い日は行の余白を詰めて枠に収める（10/1）
  var TMBYE = params.get("tmbye") !== "0"; // 明日の出走表の一番下に「明日も絶対見てくれよな✋」（10/1 Naoto・A案＝紺字）。&tmbye=0 で出さない
  var tmrwTT = null, tmrwBusy = false, tmrwDay = null, tmrwSig = "", tmrwAt = 0;
  var TMPEND = params.get("tmpend") !== "0"; // 🆕10/1 出走表がまだ出ていない場（明日のミッドナイト）も「時刻未発表」で並べる。&tmpend=0 で出さない
  var tmrwSh = {}, tmrwShBusy = {}, tmrwShAt = {}, TMRW_SHIFT_MS = 600000;
  /** 「えーす,ムネオ(モNG)」→[{name,note}]。括弧＝半休の書き方（シフト表の「半（モNG）」「メモの〇〇ミッドのみ」と同じ） */
  function tmrwParse(s) {
    return String(s || "").split(",").map(function (x) {
      var m = /^\s*([^()（）]+?)\s*(?:[(（]([^)）]*)[)）])?\s*$/.exec(x);
      return m ? { name: m[1], note: m[2] || "" } : null;
    }).filter(function (x) { return x && x.name; });
  }
  /** 明日の配信者＝GAS action=shift（10分ごとに取り直す・失敗は1分後に再試行）。取れるまでは null */
  function tmrwShiftOf(date) {
    if (params.get("tmrwshift") !== null) { var p = String(params.get("tmrwshift")).split("|"); return { day: tmrwParse(p[0]), night: tmrwParse(p[1]) }; }
    var now = Date.now(), url = window.APP_CONFIG && window.APP_CONFIG.GAS_URL;
    if (url && date && !tmrwShBusy[date] && (!tmrwSh[date] || now - (tmrwShAt[date] || 0) > TMRW_SHIFT_MS) && now - (tmrwShAt[date] || 0) > 60000) {
      tmrwShBusy[date] = true;
      fetch(url + "?action=shift&date=" + date, { redirect: "follow" }).then(function (r) { return r.json(); }).then(function (j) {
        tmrwShBusy[date] = false; tmrwShAt[date] = Date.now();
        if (j && j.ok && j.shift) { tmrwSh[date] = j.shift; applyTomorrow(); }
      }).catch(function () { tmrwShBusy[date] = false; tmrwShAt[date] = Date.now(); });
    }
    return tmrwSh[date] || null;
  }
  /** 半休の添え書き＝その部（昼＝モ・デ／夜＝ナ・ミ）のうち出られる区分から「〇〇から」「〇〇のみ」。部の全部に出られる・書き方が読めないときは "" */
  var TM_KB = { "モ": "モーニング", "デ": "デイ", "ナ": "ナイター", "ミ": "ミッド" };
  function tmrwHalf(note, part) {
    var kb = part === "day" ? ["モ", "デ"] : ["ナ", "ミ"];
    var ok;
    note = String(note || "");
    if (/ミッドのみ/.test(note)) ok = ["ミ"];
    else if (/NG/i.test(note)) { var ng = note.replace(/NG.*/i, ""); ok = kb.filter(function (k) { return ng.indexOf(k) < 0; }); }
    else return "";
    ok = kb.filter(function (k) { return ok.indexOf(k) >= 0; });
    if (!ok.length || ok.length === kb.length) return "";
    return TM_KB[ok[0]] + (ok[0] === kb[kb.length - 1] ? "から" : "のみ");
  }
  // 検証用（&debug=1）＝明日の時刻表を書き換えて描き直す（いわき平など長い場名の撮影用）
  if (DEBUG) window.__tmrwEdit = function (fn) { if (!tmrwTT) return "no tt"; tmrwTT = JSON.parse(JSON.stringify(tmrwTT)); fn(tmrwTT); tmrwDay = tmrwOffset() === 0 ? -1 : 1; tmrwSig = ""; applyTomorrow(); return "ok"; };
  /** 「明日」＝配信を始めた日の翌日（9/29 Naoto）。0〜5時は前の日の配信の続き＝今日の時刻表がすでに「明日」 */
  function tmrwOffset() { return nowSec() < 5 * 3600 ? 0 : 1; }
  /** 昼の部・夜の部の見出しを1行に（9/30）＝入り切らないときだけ縮める。順＝①名前を22pxまで ②（〇〇から）を15pxまで ③名前を18pxまで */
  function fitTmHeads() {
    document.querySelectorAll("#slist-talk .tm-head").forEach(function (h) {
      var nms = h.querySelectorAll(".tm-nme"), hos = h.querySelectorAll(".tm-hout");
      [].slice.call(nms).concat([].slice.call(hos)).forEach(function (e) { e.style.fontSize = ""; });
      var fs = function (e) { return parseFloat(getComputedStyle(e).fontSize); };
      var step = function (list, min) {
        var did = false;
        [].forEach.call(list, function (e) { if (fs(e) > min) { e.style.fontSize = (fs(e) - 1) + "px"; did = true; } });
        return did;
      };
      for (var guard = 0; guard < 20 && h.scrollWidth > h.clientWidth + 1; guard++) {
        if (!step(nms, 22) && !step(hos, 15) && !step(nms, 18)) break;
      }
    });
    if (TMFIT) fitTmHeight();
  }
  /** 場が多い日（9場など）に枠の下からはみ出さないように（10/1 Naoto）＝入り切らないときだけ ①行の上下の余白 8→2px ②部と部の間 10→4px の順に詰める。&tmfit=0 で旧 */
  function fitTmHeight() {
    var list = $("slist-talk"), wrap = list && list.querySelector(".tm-wrap");
    if (!wrap) return;
    var rows = wrap.querySelectorAll(".tm-row");
    var setPad = function (p) { [].forEach.call(rows, function (r) { r.style.paddingTop = r.style.paddingBottom = p === null ? "" : p + "px"; }); };
    setPad(null); wrap.style.gap = "";
    var over = function () { return list.scrollHeight > list.clientHeight + 1; };
    for (var p = 7; p >= 2 && over(); p--) setPad(p);
    for (var g = 9; g >= 4 && over(); g--) wrap.style.gap = g + "px";
  }
  /* 日本の祝日（9/30 Naoto「土曜は青・日曜祝日は赤」）＝スマホアプリ util.js holidays の写し（祝日法どおり：固定日・ハッピーマンデー・
     春分/秋分（1980〜2099の近似式）・国民の休日・振替休日）。法改正があればアプリと両方直す。返り＝{ "YYYY-MM-DD": 名前 } */
  var jpHolCache = {};
  function jpHolidays(y) {
    if (jpHolCache[y]) return jpHolCache[y];
    var p2 = function (n) { return (n < 10 ? "0" : "") + n; };
    var ymd = function (d) { return d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate()); };
    var parse = function (s) { var a = s.split("-"); return new Date(+a[0], +a[1] - 1, +a[2]); };
    var nthMon = function (m, n) { var d = new Date(y, m - 1, 1); return 1 + (8 - d.getDay()) % 7 + (n - 1) * 7; };
    var h = {}, k = y - 1980;
    var put = function (m, d, name) { h[y + "-" + p2(m) + "-" + p2(d)] = name; };
    put(1, 1, "元日"); put(1, nthMon(1, 2), "成人の日"); put(2, 11, "建国記念の日"); put(2, 23, "天皇誕生日");
    put(3, Math.floor(20.8431 + 0.242194 * k - Math.floor(k / 4)), "春分の日"); put(4, 29, "昭和の日");
    put(5, 3, "憲法記念日"); put(5, 4, "みどりの日"); put(5, 5, "こどもの日"); put(7, nthMon(7, 3), "海の日"); put(8, 11, "山の日");
    put(9, nthMon(9, 3), "敬老の日"); put(9, Math.floor(23.2488 + 0.242194 * k - Math.floor(k / 4)), "秋分の日");
    put(10, nthMon(10, 2), "スポーツの日"); put(11, 3, "文化の日"); put(11, 23, "勤労感謝の日");
    Object.keys(h).forEach(function (s) { // 国民の休日：前日と翌日が祝日の平日
      var d = parse(s); d.setDate(d.getDate() + 2);
      var mid = new Date(d); mid.setDate(mid.getDate() - 1);
      if (h[ymd(d)] && !h[ymd(mid)] && mid.getDay() !== 0) h[ymd(mid)] = "国民の休日";
    });
    Object.keys(h).sort().forEach(function (s) { // 振替休日：日曜の祝日のあと、最初の祝日でない日
      var d = parse(s);
      if (d.getDay() !== 0 || h[s] === "振替休日") return;
      do { d.setDate(d.getDate() + 1); } while (h[ymd(d)]);
      h[ymd(d)] = "振替休日";
    });
    return (jpHolCache[y] = h);
  }
  /** 時刻「8:30」「10:45」を桁そろえで描く（9/30 Naoto「〜や：の位置が縦でずれてる」）＝数字1文字ずつ同じ幅の箱（.tm-d）・
      時が1桁なら頭に空の箱＝どの行も「〜」「:」が同じ位置に並ぶ */
  function tmTimeHtml(s) {
    var p = String(s || "").split(":");
    if (p.length !== 2) return esc(s);
    var h = String(+p[0]), m = p[1];
    var d = function (c) { return '<span class="tm-d">' + c + "</span>"; };
    return (h.length < 2 ? d("") : "") + h.split("").map(d).join("") + '<span class="tm-col">:</span>' + m.split("").map(d).join("");
  }
  function tmrwKubun(g) { g = String(g || ""); return /ミッドナイト/.test(g) ? "mid" : /ナイター/.test(g) ? "night" : /モーニング/.test(g) ? "morning" : "day"; }
  function applyTomorrow() {
    // 出している間は body.tmrw-on＝出走表の下の並び・note勝負を必ず隠す（9/30 Naoto「一番下の並びが消えていない」＝あとから届いた並びを renderNarabi が表示に戻していた）
    var on = TMRW && timetable && state && (!(state.venues || []).length || (BYEDONE && allVenuesDone())) && (TMRWFORCE || byeTimerOn()); // 場が残っていても全部「本日終了」＋1分なら（10/1）
    if (!on) { document.body.classList.remove("tmrw-on"); return; }
    var list = $("slist-talk");
    if (!list) return;
    var off = tmrwOffset();
    if (off === 0) { if (tmrwDay !== -1) { tmrwTT = timetable; tmrwDay = 0; } } // 0時を過ぎた＝今日の時刻表が「配信を始めた日の翌日」（-1＝検証で書き換え中）
    else if (!tmrwTT || (tmrwDay !== 1 && tmrwDay !== -1) ||
      (tmrwDay === 1 && (tmrwTT.pending || []).some(function (v) { return !v.first; }) && Date.now() - tmrwAt > 10 * 60 * 1000)) { // 🆕10/1 時刻未発表の場がある間は10分ごとに取り直す（GASも20分キャッシュ）
      if (tmrwTT && tmrwDay === 1) tmrwAt = Date.now(); // 取り直し中も今の表は出したまま（下で描く）＝連打しない
      if (!tmrwBusy) { tmrwBusy = true; window.Sync.fetchTimetable(1).then(function (t) {
        tmrwBusy = false;
        if (TMPRE && t && t.building && !(t.venues || []).length) return; // §152 GASが作り直し中の空の返事は使わない（次の見直しで取り直す）
        tmrwTT = t; tmrwDay = 1; tmrwAt = Date.now(); applyTomorrow(); }).catch(function () { tmrwBusy = false; }); }
      if (!(tmrwTT && tmrwDay === 1)) return;
    }
    var d = String(tmrwTT.date || "");
    var dt = d.length === 8 ? new Date(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)) : null;
    // 日付は大きく・平日は黒／土曜は青／日曜・祝日は赤（9/30 Naoto）
    var dcls = "";
    if (dt) dcls = dt.getDay() === 0 || jpHolidays(dt.getFullYear())[d.slice(0, 4) + "-" + d.slice(4, 6) + "-" + d.slice(6, 8)] ? " tm-sun" : dt.getDay() === 6 ? " tm-sat" : "";
    var subHtml = '<b class="sl-vr">明日の出走表</b>' + (dt ? '<span class="tm-date' + dcls + '">' + (dt.getMonth() + 1) + "/" + dt.getDate() + "（" + "日月火水木金土"[dt.getDay()] + "）</span>" : "");
    var roster = state.roster || [];
    var colorOfP = function (p) { var r = roster.filter(function (x) { return x.name === p; })[0]; return r ? window.Derive.colorOf(r.color) : "#888"; };
    var sh = tmrwShiftOf(d) || { day: [], night: [] }; // 取れるまでは名前なし（取れたら描き直す）
    var ICON = { morning: "☀️", day: "", night: "🌙", mid: "⭐" };
    var rows = (tmrwTT.venues || []).map(function (v) {
      var rs = (v.races || []).filter(function (r) { return r && r.start; });
      var g = String(v.grade || ""), k = tmrwKubun(g);
      var gm = /G\s*P|GP/.test(g) ? "GP" : (/G\s*([1-3Ⅰ-Ⅲ])/.exec(g) || [])[0] || (/F\s*[12]/.exec(g) || [])[0] || "";
      gm = gm.replace(/\s/g, "").replace("G1", "GⅠ").replace("G2", "GⅡ").replace("G3", "GⅢ");
      return { name: v.name, k: k, grade: gm, first: rs.length ? rs[0].start : "", last: rs.length ? rs[rs.length - 1].start : "",
        nichiji: String(v.nichiji || "") }; // 開催何日目（GAS §100）
    });
    /* 🆕10/1（Naoto「明日の出走表にミッドナイトが出てない」）出走表がまだ出ていない場（GAS pending＝明日のミッドナイト）も並べる。
       時刻はオッズパークで取れた場だけ・取れなければ「時刻未発表」。&tmpend=0 で出さない */
    if (TMPEND) (tmrwTT.pending || []).forEach(function (v) {
      if (rows.some(function (r) { return r.name === v.name; })) return;
      var g = String(v.grade || ""), gm = (/G\s*([1-3])/.exec(g) || [])[0] || (/F\s*[12]/.exec(g) || [])[0] || "";
      gm = gm.replace(/\s/g, "").replace("G1", "GⅠ").replace("G2", "GⅡ").replace("G3", "GⅢ");
      rows.push({ name: v.name, k: tmrwKubun(g), grade: gm, first: v.first || "", last: v.last || "", nichiji: String(v.nichiji || "") });
    });
    rows.sort(function (a, b) { return (a.first || "99:99") < (b.first || "99:99") ? -1 : 1; }); // 時刻未発表はその部の最後
    var block = function (label, cls, names, vs, part) {
      // 半休の人は右（後ろ）へ＝（〇〇から）が行の途中に挟まらない（9/30 Naoto）。それ以外はシフト表の順のまま
      names = (names || []).map(function (p, i) { return { p: p, i: i, h: tmrwHalf(p.note, part) ? 1 : 0 }; })
        .sort(function (a, b) { return a.h - b.h || a.i - b.i; }).map(function (x) { return x.p; });
      return '<div class="tm-blk ' + cls + '"><div class="tm-head"><span class="tm-lbl">' + label + "</span>" +
        names.map(function (p) {
          // 名前＝●メンバーカラー＋濃い字・枠なし（9/30 Naoto E案）。半休は（）付きで名前のすぐ後ろ
          var half = tmrwHalf(p.note, part);
          return '<span class="tm-person"><span class="tm-nme"><i class="tm-dot" style="background:' + colorOfP(p.name) + '"></i>' + esc(p.name) + "</span>" +
            (half ? '<span class="tm-hout">（' + half + "）</span>" : "") + "</span>";
        }).join("") +
        "</div>" + vs.map(function (v) {
          // G戦はOBSのほかの場所と同じグレードバッジ（GP金・GⅠ赤・GⅡ青・GⅢ緑）／F1・F2は灰色の小札
          var gcls = { "GP": "gp", "GⅠ": "g1", "GⅡ": "g2", "GⅢ": "g3" }[v.grade];
          var gb = gcls ? '<span class="grade-badge ' + gcls + ' tm-gb">' + v.grade + "</span>" : v.grade ? '<span class="tm-g">' + v.grade + "</span>" : "";
          return '<div class="tm-row"><span class="tm-ic">' + ICON[v.k] + '</span><b class="tm-vn">' + esc(v.name) + "</b>" + gb +
            (v.nichiji ? '<span class="tm-nj' + (v.nichiji === "最終日" ? " tm-last" : v.nichiji === "初日" ? " tm-first" : "") + '">' + esc(v.nichiji) + "</span>" : "") +
            (v.first ? '<span class="tm-tm">' + tmTimeHtml(v.first) + '<span class="tm-sep">〜</span>' + tmTimeHtml(v.last) + "</span>"
              : '<span class="tm-tm tm-tbd">時刻未発表</span>') + "</div>";
        }).join("") + "</div>";
    };
    var dayV = rows.filter(function (v) { return v.k === "morning" || v.k === "day"; });
    var nightV = rows.filter(function (v) { return v.k === "night" || v.k === "mid"; });
    var html = '<li class="tm-wrap' + (TMLIGHT ? " tm-light" : "") + '"><div class="tm-msg">明日はこのメンバーでお届けします！</div>' +
      block("昼の部", "tm-day", sh.day, dayV, "day") + block("夜の部", "tm-night", sh.night, nightV, "night") +
      (TMBYE ? '<div class="tm-bye">また明日も絶対見てくれよな<span class="tm-bye-hand">✋</span></div>' : "") + "</li>";
    // #60（12/14）前のレースの勝ち上がり条件の行（#59 の期間のラベルもここ）を残さない＝明日の出走表には要らない
    var kcBox = list.previousElementSibling;
    if (kcBox && kcBox.classList.contains("sl-kachi")) kcBox.parentNode.removeChild(kcBox);
    // 5秒ごとの見直しでも呼ばれる＝中身が同じなら描き直さない（出走表の描画で消された後は描き直す）
    if (html === tmrwSig && list.querySelector(".tm-wrap")) { document.body.classList.add("tmrw-on"); return; }
    tmrwSig = html;
    var sub = $("slist-sub");
    if (sub) sub.innerHTML = subHtml;
    ["narabi-talk", "note-races-talk"].forEach(function (id) { var e = $(id); if (e) e.classList.add("hidden"); });
    list.innerHTML = html;
    document.body.classList.add("tmrw-on");
    requestAnimationFrame(fitTmHeads);
  }
  /** §152③ 明日の時刻表（＋明日のシフト）を、最後のレースの TMRW_PRE_MIN 分前から10分ごとに取っておく。失敗・作り直し中は1分後に再挑戦 */
  var tmrwPreAt = 0;
  function tmrwPrefetch() {
    if (!TMPRE || !TMRW || !timetable || tmrwOffset() !== 1 || tmrwBusy) return;
    var last = lastRaceSec();
    if (last === null || nowSec() < last - TMRW_PRE_MIN * 60) return;
    var have = tmrwTT && tmrwDay === 1;
    if (Date.now() - tmrwPreAt < (have ? 600000 : 60000)) return;
    tmrwPreAt = Date.now(); tmrwBusy = true;
    window.Sync.fetchTimetable(1).then(function (t) {
      tmrwBusy = false;
      if (!t || (t.building && !(t.venues || []).length)) { tmrwPreAt = Date.now() - 540000; return; } // GASが作り直し中＝1分後にもう一度
      tmrwTT = t; tmrwDay = 1; tmrwAt = Date.now();
      tmrwShiftOf(String(t.date || "")); // 明日の配信者も先に取っておく
    }).catch(function () { tmrwBusy = false; tmrwPreAt = Date.now() - 540000; });
  }
  // 最後のレースの発走を過ぎた瞬間は state が変わらない＝出走表の描き直しが起きない→5秒ごとに見直す（条件外なら何もしない）
  if (TMRW && SCENE === "talk") setInterval(function () { tmrwPrefetch(); applyTomorrow(); }, 5000);
  function byeBandHtml(rc) {
    if (BYEMSG === 2) {
      return '<div class="bye-band"><div class="bye-main">' + esc(rc.name) + "の予想は以上です</div>" +
        '<div class="bye-sub">本日もありがとうございました！</div></div>';
    }
    var hs = (derived.hits || []).filter(function (h) { return h.racerName === rc.name; });
    var best = 0;
    hs.forEach(function (h) { var m = parseFloat(h.mult); if (m > best) best = m; });
    var t = derived.totals[rc.id] || { invest: 0, refund: 0 };
    var rate = t.invest > 0 ? Math.round(t.refund / t.invest * 100) : null;
    return '<div class="bye-band"><div class="bye-title">本日のまとめ</div><div class="bye-stats">' +
      '<span>的中 <b>' + hs.length + "本</b></span>" +
      (best ? "<span>最高 <b>" + best + "倍</b></span>" : "") +
      (rate !== null ? "<span>回収率 <b>" + rate + "%</b></span>" : "") +
      '</div><div class="bye-sub">本日もありがとうございました！</div></div>';
  }
  /** 🧪TFXのカード1枚（A・B・D）。従来カードと同じ部品（vt-head／vt-rows）を使い、足すだけ */
  function tfxCardHtml(c, closed, mode, liveIn) {
    var cards = nextByVenue().length;
    // 3〜4場はグレードを「Ⅲ」だけに（9/26 Naoto「字が小さい・必要ならGⅢ→Ⅲでよい」）。2場は「GⅢ」のまま
    var gb = cards >= 3 ? gradeBadgeShort(c.venue) : gradeBadge(c.venue);
    var note = c.race && timerNoteOn(c.venue, c.race.no);
    // 見出しの縮小は文字数の当て推量（vh-tight）でなく実測（fitTimerHeads＝入るまで1pxずつ）に変更（9/26）
    var head = '<div class="vt-head">' +
      (note ? '<span class="vt-fire">🔥</span>' : "") + esc(c.venue) + // 🔥は場名の前（9/26 Naoto「🔥岐阜10R」・旧＝グレードバッジの右）
      (c.race ? '<span class="vt-r">' + c.race.no + "R</span>" : "") + gb + girlsBadge(c.venue, null, c.race) + "</div>";
    var body, cls = "vt-card";
    if (mode === "done") {
      cls += " vt-done-card"; // 本日終了のカード（9/27・CSSは :has を使わずこのクラスで）
      // 🧪本日終了の演出（&vdonefx=1|2|3・9/27 Naoto）＝画面を見ている間に「レース中」→「本日終了」へ変わった瞬間だけ
      var dfx = DONEFX && liveIn && timetable ? DONEFX : 0;
      if (dfx) { cls += " dfx dfx" + dfx; scheduleDoneFx(c.venue, dfx); }
      if (DONEFX === 2 && timetable) cls += " dshut"; // 案2はシャッターが閉まったままが「本日終了」の見た目
      body = '<div class="vt-rows"><div class="vt-done">' + (timetable ? (dfx === 3 ? "おつかれ<br>さまでした！" : "本日終了") : "時刻取得中…") + "</div></div>";
    } else if (mode === "flash") {
      cls += " vt-flash-card";
      body = '<div class="vt-rows vt-flash"><div class="vt-flash-main">🚴 発走！</div></div>';
    } else if (mode === "closed") {
      // 締切カード（9/26 Naoto）＝発走時刻はほかのカードと同じ1行目／2行目に発走までの秒読み／3行目に「🔔 締切りました！」（跨いだ瞬間はハンコ）。
      // 地は薄いグレー＝白（平常）・信号機色（締切前）と分ける（赤→グレー→金→黒と段階ごとに色が変わる）
      cls += " vt-closed-card";
      body = '<div class="vt-rows">' +
        '<div class="vt-row"><span>発走</span><b>' + c.race.start + "</b></div>" +
        '<div class="vt-row"><span>発走まで</span><b data-go="' + c.race.startSec + '"></b></div>' +
        '<div class="vt-closed-msg"><span class="vt-stamp' + (liveIn ? " stamp-in" : "") + '"><i class="vt-bell">🔔</i> 締切りました！</span></div>' +
        "</div>";
    } else if (mode === "run") {
      // レース中（9/26 Naoto）＝同じレースのまま中身を黒地・白字に。3分で裏で次のレースへ（カウントダウンは出さない＝何の数字か分からないため）。
      // 下にレースの種別（時刻表の「S級予選」等）＝今どのレースかを確かめられる
      cls += " vt-run-card";
      body = '<div class="vt-rows vt-racing">' +
        '<div class="vt-racing-main"><span class="vt-live">●</span>レース中</div>' +
        (c.race.cls ? '<div class="vt-racing-sub">' + esc(c.race.cls) + "</div>" : "") +
        "</div>";
    } else {
      body = '<div class="vt-rows">' +
        '<div class="vt-row"><span>発走</span><b>' + c.race.start + "</b></div>" +
        '<div class="vt-row"><span>民間<i class="vt-lx">締切</i></span><b data-net="' + c.race.startSec + '"></b></div>' +
        '<div class="vt-row"><span>公式<i class="vt-lx">締切</i></span><b data-off="' + c.race.startSec + '"></b></div>' +
        "</div>";
    }
    return '<li class="' + cls + '" data-venue="' + esc(c.venue) + '">' + head + body + "</li>";
  }
  /** 残り10秒の脈打ち（9/26 Naoto「タイミングを合わせて」）＝表示の数字が変わった瞬間に1回だけ打つ。
      旧＝1秒周期のアニメを回しっぱなし＝始まった時刻しだいで数字の切り替わりとズレていた */
  function setPulseText(el, txt, pulse) {
    if (el.textContent === txt) return;
    el.textContent = txt;
    el.classList.remove("cd-pulse");
    if (pulse) { void el.offsetWidth; el.classList.add("cd-pulse"); }
  }
  /** 3〜4場のタイマー用＝「GⅢ」→「Ⅲ」（GPはそのまま） */
  /* §142（10/16 Naoto）ガールズ（時刻表のクラス「Ｌ級ガ…」）のレースは、グレードの札と同じ形のピンクの♥の札。
     グレードがある開催（GⅠの中のガールズ等）はグレードの札の右に並べる。レースが決まっている場所だけ（場名だけのタブ・表の見出しは出さない）。&gbheart=0 で出さない */
  var GBHEART = params.get("gbheart") !== "0";
  function girlsBadge(vName, rNo, race) {
    if (!GBHEART) return "";
    var r = race || null;
    if (!r && timetable && vName && rNo) (timetable.venues || []).forEach(function (tv) {
      if (tv.name === vName) (tv.races || []).forEach(function (x) { if (x.no === +rNo) r = x; });
    });
    return r && /[LＬ]\s*級|ガールズ/.test(r.cls || "") ? '<span class="grade-badge girls" title="ガールズ">♥</span>' : "";
  }
  function gradeBadgeShort(venueName) { return gradeBadge(venueName).replace(/>G([ⅠⅡⅢ])</, ">$1<"); }
  /** 見出し（🔥場名R グレード）と締切のハンコを、カードの幅に入るまで1pxずつ縮める（表示中の容器だけ＝非表示は幅0で測れない）。
      旧＝文字数の当て推量で一段縮めていた（4場＋🔥＋GⅢで14pxまで落ちて「字が小さい」9/26 Naoto）。
      ハンコは字を縮める前に🔔を落とす（「締切りました！」の大きさを守る） */
  function fitTimerHeads() {
    ["timer-talk", "timer-race", "timer-tk", "timer-prep"].forEach(function (id) { // #63 prep も
      var box = $(id);
      if (!box || !box.clientWidth) return;
      box.querySelectorAll(".vt-head").forEach(function (h) {
        h.style.fontSize = "";
        var fs = parseFloat(getComputedStyle(h).fontSize), g = 0;
        while (h.scrollWidth > h.clientWidth + 1 && fs > 13 && g++ < 12) { fs -= 1; h.style.fontSize = fs + "px"; }
      });
      // 「レース中」とレース種別（🧪&vrun=1で拡大）＝カード幅に入るまで1pxずつ縮める（長い種別「Ａ級チャレンジ予選」等）
      box.querySelectorAll(".vt-racing-main, .vt-racing-sub, .vt-done").forEach(function (t) {
        t.style.fontSize = "";
        var room = t.parentElement.clientWidth - 8, fs = parseFloat(getComputedStyle(t).fontSize), g = 0;
        while (t.scrollWidth > room && fs > 10 && g++ < 20) { fs -= 1; t.style.fontSize = fs + "px"; }
      });
      box.querySelectorAll(".vt-stamp").forEach(function (s) {
        s.style.fontSize = ""; s.classList.remove("no-bell");
        var room = s.parentElement.clientWidth;
        if (s.offsetWidth > room) s.classList.add("no-bell");
        var fs = parseFloat(getComputedStyle(s).fontSize), g = 0;
        while (s.offsetWidth > room && fs > 12 && g++ < 12) { fs -= 1; s.style.fontSize = fs + "px"; }
      });
    });
  }
  /** TFXの毎tick（0.25秒）：締切カードの「発走まで」の秒読み。数え方はほかの行と同じ整数秒 */
  function tfxTick() {
    var now = nowSec();
    document.querySelectorAll("[data-go]").forEach(function (el) {
      var r = +el.getAttribute("data-go") - now;
      setPulseText(el, fmtCount(Math.max(0, r)), r > 0 && r <= 10);
    });
  }
  /* tgt＝締切の時刻（0時からの秒）。締切まで1時間以上あるときは残りでなく締切の時刻そのもの（9/26 Naoto）＝
     「5:02:42」の時・分・秒は読みにくく、4場のカード幅では右端が切れていた */
  function setCount(el, remain, tgt) {
    // 時刻表示のときは灰色（.at-clock）＝同じ「数字:数字」の残り時間（例 15:41＝残り15分41秒）と見分ける
    var clock = remain >= 3600 && tgt != null;
    el.classList.toggle("at-clock", clock);
    if (clock) {
      el.textContent = secToHHMM(tgt);
      el.classList.remove("closed", "stamp-in", "cd-pulse");
      el._open = true;
      return;
    }
    if (remain <= 0) {
      el.textContent = "締切";
      el.classList.add("closed");
      // TFX＝画面を見ている間に締切を跨いだときだけハンコを押す（読み込み直後から締切なら押した後の見た目だけ）
      if (TFX && el._open) el.classList.add("stamp-in");
      el._open = false;
      el.classList.remove("cd-pulse");
    } else {
      if (TFX) setPulseText(el, fmtCount(remain), remain <= 10); // 残り10秒は数字が変わるたびに脈打つ
      else el.textContent = fmtCount(remain);
      el.classList.remove("closed", "stamp-in");
      el._open = true;
    }
  }
  function tickTimerCounts() {
    var now = nowSec();
    // §160 tgt＝配信の遅れぶん早めた締切（数え・色・音はこれ）／時刻の表示だけ本当の締切（tgt + CLOSE_LAG）
    var netSec = (state.cfg.netCloseMin || 5) * 60 + CLOSE_LAG;
    var offSec = (state.cfg.closeMin || 3) * 60 + CLOSE_LAG;
    document.querySelectorAll("[data-net]").forEach(function (el) {
      var tgt = +el.getAttribute("data-net") - netSec; // 民間締切の絶対秒
      var remain = tgt - now;
      setCount(el, remain, tgt + CLOSE_LAG);
      // 民間締切ベースの信号機色をカードに反映＋色が上がる瞬間にピピッ。
      // 色・音とも小数秒で判定（旧＝秒切り捨てで色が最大1秒先行し音が後追いだった・8/6 FB6）
      var card = el.closest(".vt-card");
      if (!card) return;
      var venue = card.getAttribute("data-venue");
      // ⚠️時刻基準はnowSec()と同じ「0時からの経過秒」（エポック秒を使うと全カード赤の事故＝8/6実発生）
      var dd = nowDate();
      var nowF = dd.getHours() * 3600 + dd.getMinutes() * 60 + dd.getSeconds() + dd.getMilliseconds() / 1000;
      var remainF = tgt - nowF;
      var z = zoneOf(remainF);
      card.classList.remove("zone-green", "zone-yellow", "zone-red");
      if (z) card.classList.add("zone-" + z);
      // 音＝2.5秒以内に来る境界をWeb Audioへ事前予約（tick間隔の量子化ズレなし）
      [300, 180, 60].forEach(function (b) {
        var d = remainF - b;
        if (d > 0 && d <= 2.5) scheduleBeep(tgt + "|" + b, d);
      });
      var prev = zones[venue];
      zones[venue] = z;
      if (prev !== undefined && zoneRank[z] > zoneRank[prev]) {
        // 予約が間に合わなかった時だけの即時フォールバック（予約済みならbeepDoneで抑止される）
        scheduleBeep(tgt + "|" + ({ green: 300, yellow: 180, red: 60 }[z] || 0), 0);
      }
    });
    document.querySelectorAll("[data-off]").forEach(function (el) {
      var tgtOff = +el.getAttribute("data-off") - offSec;
      setCount(el, tgtOff - now, tgtOff + CLOSE_LAG);
    });
    if (TFX) tfxTick();
    applyRaceClosed(); // §53 ①の買目区画を締切でグレーに（既定ON・&rcclose=0で旧）
    if (SPLIT && SCENE !== "talk" && broadcastKey() !== bcastLast) { renderPreds(); renderStartList(); } // §58 放送のレースが変わった瞬間に②を描き直す
  }

  /* ---------- 予想・投資（①トーク／②バンド） ---------- */
  /* 🧪§58（9/28 Naoto）「トークのレース」と「放送のレース」を分ける。テスト（?gas=）だけ既定ON（&split=1／0）。
     currentKey()＝トークのレース（コンソールの場・レース＝人だけが選ぶ）＝①の出走表・③。
     broadcastKey()＝放送のレース（derive.broadcastRace＝最後に発走したレース→結果の最初の確定＋2分か次の締切で次へ）＝②の下・NEXT枠の基準。
     放送のレースは保存しない＝コンソールと同じ式で毎秒決める（変わったら描き直す＝timer の tick） */
  var SPLIT = params.get("split") !== "0"; // ✅9/28 本番既定ON（Naoto「本番反映OK」）
  /* §59（9/28 Naoto）①トークに出す場＝その人が予想を入れている場だけ（コンソールの手選び「①トーク（画面に出す場）」は撤去）。
     入力が1つも無い人は買目エリアを空に。&talkauto=0 で従来（state.talkRaces の手選び） */
  var TALKAUTO = params.get("talkauto") !== "0";
  function settleSecOf(key) {
    var r = state && state.results ? state.results[key] : null;
    var t = r && (r.firstAt || r.settledAt);
    if (!t) return null;
    var d = new Date(Date.parse(t)), now = nowDate();
    if (isNaN(d) || d.toDateString() !== now.toDateString()) return null; // 前日の確定は数えない
    return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
  }
  function broadcastRaceObj() {
    if (!state || !timetable) return null;
    var names = {};
    (state.venues || []).forEach(function (v) { names[v.name] = 1; });
    var races = allRaces().filter(function (r) { return names[r.venue]; });
    return window.Derive.broadcastRace(races, settleSecOf, nowSec(), ((state.cfg && state.cfg.closeMin) || 3) * 60, BCHOLD ? (BCLONG ? 360 : TFX_RACE) : 0, BCHOLD && BCLONG ? 60 : 0);
  }
  var BCHOLD = params.get("bchold") !== "0"; // §111（10/1 Naoto）レース中（発走からTFX_RACE＝3分）は放送のレースを切り替えない（&bchold=0で旧）
  var BCLONG = params.get("bclong") !== "0"; // §125（10/6 Naoto）止める時間を発走から6分に・ただし次の発走1分前には切り替える（タイマーのレース中 TFX_RACE とは別・&bclong=0で3分の旧）
  function broadcastKey() {
    if (!SPLIT) return currentKey();
    var b = broadcastRaceObj();
    return b ? window.Derive.raceKey(b.venue, b.no) : null;
  }
  var bcastLast = null; // 前回描いた放送のレース＝変わった瞬間に②を描き直す
  function currentKey() {
    var v = state.venues[state.activeVenue];
    if (!v) return null;
    var rNo = state.currentRace[v.name];
    if (!rNo) return null;
    return window.Derive.raceKey(v.name, rNo);
  }

  /** メンバーカラー背景に対する文字色（明るい色＝黒・暗い色＝白）。
      ⚠️8/15 FB136で全表示（予想帯ヘッダー・note勝負の名前チップ）が「白＋黒フチ固定」になり、
      現在の呼び出し元はゼロ。色を増やしたときの判定用に関数だけ残してある */
  function textOn(hex) {
    var m = /^#?([0-9a-fA-F]{6})$/.exec(hex || "");
    if (!m) return "#fff";
    var n = parseInt(m[1], 16);
    var yiq = ((n >> 16 & 255) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000;
    return yiq >= 150 ? "#16181c" : "#fff";
  }

  /** 買い目1行を車番色チップの並びとして描画する */
  /** hlCombo（8/10 FB119）＝的中した組合せ [1,2,4]。渡された行では該当車番チップに hit-glow を付ける。
      ポジション厳密照合は「-」区切りの素直な並びのときだけ（1-23-45で1-2-4なら1・2・4だけ光る）。
      ＝（折返し）・BOX・区切りなしは順序が入れ替わり得るので「組合せに含まれる車番」を光らせる。
      「全」チップは行が的中していれば光らせる（当たり車番がその裏に居るため）
      ⚠️8/27 FB148＝**組合せは複数渡せる**（[[5,2,3],[5,3,2]] の形）。同着で1行が2つの目に当たったとき、
        片方しか光らないと「両方持っているのに1つしか光らない」になる＝どちらかに当たる車番を全部光らせる */
  /* noSep＝区切り（- =）を描かない（9/26 Naoto「俺たち目はハイフンを入れて入力しても画面ではハイフン無しで」）。
     当たり目を光らせる判定（strict＝区切りが全部「-」なら着順どおりに照合）は入力どおりの区切りで行う＝表示だけ消す */
  function lineChips(raw, small, hlCombo, noSep, kbCombos) {
    var toks = window.Keirin.displayTokens(raw);
    var kbs = kbCombos && kbCombos.length ? kbCombos : null; // §138 かぶった組
    // 単一の [5,2,3] でも複数の [[5,2,3],[5,3,2]] でも受ける
    var hls = !hlCombo || !hlCombo.length ? null
      : (Array.isArray(hlCombo[0]) ? hlCombo.filter(function (c) { return c && c.length; }) : [hlCombo]);
    if (hls && !hls.length) hls = null;
    var strict = false;
    if (hls || kbs) {
      var seps = toks.filter(function (t) { return t.t === "sep"; });
      strict = seps.length > 0 &&
        seps.every(function (t) { return t.v === "-"; }) &&
        !toks.some(function (t) { return t.t === "box"; });
    }
    var pos = 0;
    return toks.map(function (tk) {
      switch (tk.t) {
        case "car": {
          var glow = !!hls && hls.some(function (c) {
            return strict ? c[pos] === tk.v : c.indexOf(tk.v) >= 0;
          });
          var kbOn = !!kbs && kbs.some(function (c) { return strict ? c[pos] === tk.v : c.indexOf(tk.v) >= 0; });
          return '<i class="car ' + (small ? "sm " : "") + "c" + tk.v + (glow ? " hit-glow" : "") + (kbOn ? " kb-on" : "") + '"' + (glow ? hitPhaseStyle() : "") + ">" + tk.v + "</i>";
        }
        case "sep": pos++; return noSep ? "" : '<span class="pl-sep">' + (tk.v === "=" ? "=" : "−") + "</span>";
        case "label": return '<span class="pl-type">' + esc(tk.v) + "</span>";
        case "all": return '<span class="pl-all' + (small ? " sm" : "") + (hls ? " hit-glow" : "") + (kbs ? " kb-on" : "") + '"' + (hls ? hitPhaseStyle() : "") + ">全</span>";
        case "box": return '<span class="pl-box' + (small ? " sm" : "") + '">BOX</span>';
        case "gap": return '<span class="pl-gap"></span>';
        default: return '<span class="pl-txt">' + esc(tk.v) + "</span>";
      }
    }).join("");
  }

  /* 席割り：racers[].seat（"a"=席1左／"b"=席2右）優先・seatの無い旧データはインデックス順 */
  function seatMap() {
    var m = { a: null, b: null };
    (state.racers || []).forEach(function (rc, i) {
      var s = (rc.seat === "a" || rc.seat === "b") ? rc.seat : (i === 0 ? "a" : "b");
      if (!m[s]) m[s] = rc;
    });
    return m;
  }

  function keyLabel(k) { return k ? String(k).replace("|", " ") + "R" : ""; }

  /** グレードバッジ（8/6 FB36）：場のグレード文字列からGP/GⅠ〜GⅢを検出（F級は非表示）。
      GP=金・GⅠ=赤・GⅡ=青・GⅢ=緑。サイズは.72em＝置き場所の文字サイズに追従 */
  function gradeBadge(venueName) {
    // 8/9 FB99：state.gradeに無い場（コンソール未選択）も時刻表のグレードで拾う
    var g = String(gradeOfVenue(venueName))
      .replace(/Ⅰ/g, "1").replace(/Ⅱ/g, "2").replace(/Ⅲ/g, "3").toUpperCase();
    var cls = /GP|グランプリ/.test(g) ? "gp" : /G\s*1/.test(g) ? "g1" : /G\s*2/.test(g) ? "g2" : /G\s*3/.test(g) ? "g3" : null;
    if (!cls) return "";
    return '<span class="grade-badge ' + cls + '">' + { gp: "GP", g1: "GⅠ", g2: "GⅡ", g3: "GⅢ" }[cls] + "</span>";
  }

  /** レースキー→発走秒（0時起点）。※note予想の締切連動公開（FB22〜24）は不具合のためFB39で撤去
      ＝note予想も保存即表示。ラベルの🔥note予想表記は存続 */
  function raceStartSecOf(key) {
    if (!key || !timetable) return null;
    var parts = String(key).split("|");
    var sec = null;
    (timetable.venues || []).forEach(function (tv) {
      if (tv.name !== parts[0]) return;
      (tv.races || []).forEach(function (r) {
        if (r.no === +parts[1]) { var s = timeToSec(r.start); if (s !== null) sec = s; }
      });
    });
    return sec;
  }

  /** 1配信者×1レースの買い目ブロック（俺たち目・買い目行・メモ・合計）。small=2レース表示用の縮小チップ。
      noMeta=true＝合計/投資行を出さない（②は右下の固定枠band-metaに分離・8/6 FB57）
      keepAll=true＝「全」を展開せず元の記法のまま描く（8/8 FB70→FB74→FB77で①②の全帯に適用）。
        通常は展開後の実車番（dispOf＝来ようのない番号を落とした正確な集合）を出すが、
        「24-1-全」が11チップに膨らんで幅を食い、自動縮小で小さくなってしまう
        （NEXT枠は幅182pxで判読不能・メイン帯も帯全体の倍率を引き下げる）。
        FB77で①トークにも展開＝同じ買い目が①と②で違う見た目になるのを解消した。
        ⚠️かぶり目が削られた行（dupCount>0）は元記法と実際の点数がズレるので対象外＝展開表示のまま */
  /* 書きかけの買目（9/25 Naoto・コンソールのリアルタイム保存に合わせて）：
     コンソールは1文字ごとに保存する＝「1」「1-」「1-2-」のような打ちかけが画面に届く。
     ・数字と区切り記号だけの行（「1」「1-」「２→」）＝買目として不成立（メモ扱い）だが、メモの小さな字でなく
       車番チップで描く＝打っているそばからバッジが並んで見える
     ・成立している行でも末尾が区切り記号（「1-2-」は2車単1-2として読める）＝整形表示（disp）だと
       最後の「−」が消えるので、打ったとおりの形で描く
     ⚠️点数・的中・投資の計算（derive）は触らない＝見た目だけの扱い */
  /* 買目のリアルタイムオッズ（§13）。oddsData[raceKey]＝GAS action=odds の1レース分
     {st, end, fin, o:{'123':65.1}}。oddsWant[raceKey]＝そのレースを描いた renderPreds の通し番号（oddsSeq）。
     最新の描画に出ているレースだけ取る（9/25 旧＝「90秒以内に描いた」判定だと、オッズが変わらない間に描き直しが
     無いまま90秒を超えて取得が止まり、買目を触るまで更新されなかった）。
     ⚠️表示だけ＝点数・投資・回収・的中の計算（derive）には一切入れない（§8の実額転記は不変） */
  var oddsData = {}, oddsWant = {}, oddsPending = {}, oddsDate = "", oddsKick = null, oddsSeq = 0;
  /* 取得中の印＝送った時刻。20秒たっても返事が無ければ取得中とみなさない（9/26 岸和田7R＝②に切り替わってから
     ずっと倍率が出なかった。fetch には時間切れが無い＝返事の来ない1本が残ると、その印のせいで二度と取りに行かなかった） */
  /* 🆕10/27 保険（10/20〜22 本番GASが遅い＝odds 10〜63秒）＝20秒で送り直すと遅い返事を待つ間に注文が重なる（雪だるま）→60秒。
     返事に10秒より長くかかったら、その時間だけ次の取得を空ける（oddsSlowUntil）。&pollguard=0 で旧（20秒・空けない） */
  var POLLGUARD = params.get("pollguard") !== "0";
  var ODDS_PENDING_MS = POLLGUARD ? 60000 : 20000;
  var oddsSlowUntil = 0;
  function oddsBusy(k, now) { return !!oddsPending[k] && now - oddsPending[k] < ODDS_PENDING_MS; }
  function oddsHtml(k, l, small) {
    if (!ODDS || !k || l.type !== "3連単" || !l.combos || !l.combos.length) return "";
    // 初めて画面に出たレース＝30秒の定期を待たずにすぐ取りに行く（9/25 Naoto「なかなか出ない」＝最悪35〜40秒かかっていた）
    if (!oddsData[k] && !oddsBusy(k, Date.now()) && !oddsKick) oddsKick = setTimeout(function () { oddsKick = null; pollOdds(); }, 300);
    oddsWant[k] = oddsSeq;
    var d = oddsData[k];
    var txt = d ? window.Keirin.oddsLabel(l, d.o) : ""; // 整数・四捨五入（9/25 Naoto）＝コンソールと同じ関数
    // （9/25 RB2のB「幅の行は下限だけ『49〜』」は撤回＝Naoto「11〜で文字が切れて見える」→①③と同じ「11〜14」）
    // 「倍」は付けない（9/25 Naoto「文字数大事・みんな分かる」）。合成オッズの「倍」は残す
    if (!txt) return "";
    // 数字1つずつ .odn（上下の演出の単位・9/26 §35）。幅の表示は両端を別々に＝id は レース｜組の並び｜lo/hi
    var sig = k + "|" + l.combos.map(function (c) { return c.join(""); }).join(",");
    var parts = txt.split("〜");
    var inner = parts.map(function (p, i) {
      return '<span class="odn" data-ok="' + esc(sig + "|" + (i ? "hi" : "lo")) + '">' + p + "</span>";
    }).join("〜");
    return '<span class="pl-odds' + (small ? " sm" : "") + (d.fin ? " od-fin" : "") + '" data-rk="' + esc(k) + '">' + inner + "</span>";
  }
  /** 合成オッズ（9/25 Naoto）＝keirin.js synthOdds（1÷Σ(1/倍率)）。出せないときは ""。
      9/26 §35＝数字は .odn（上下の演出）・「数字＋倍」は .od-v（最終で金色） */
  function synthText(k, rp) {
    if (!ODDS || !k || !rp || !oddsData[k]) return "";
    var s = window.Keirin.synthOdds(rp.parsed, oddsData[k].o);
    if (!s) return "";
    var sig = k + "|syn|" + rp.parsed.lines.map(function (l) {
      return l.ok && !l.cut && !l.allDup && l.combos ? l.combos.map(function (c) { return c.join(""); }).join(",") : "";
    }).join(";");
    return '合成 <span class="od-v' + (oddsData[k].fin ? " od-fin" : "") + '" data-rk="' + esc(k) + '">' +
      '<span class="odn" data-ok="' + esc(sig) + '">' + window.Keirin.synthFmt(s) + "</span>倍</span>" + synInText(rp, s);
  }
  /* §85（9/28 Naoto「OBSにも出そう・合成〇倍（〇）・枠の問題で倍は出さない」）入力時の合成（コンソール§84が記録した entry.synIn）を
     合成の右に「(15.1)」。出すのは今の買目が記録時と同じ（synInSig）で、四捨五入後に今の合成と違うときだけ（コンソールと同じ条件）。
     金色・キラーンの対象（.od-v）の外に置く＝最終の演出は今の合成だけ */
  function synInText(rp, s) {
    var e = rp && rp.entry;
    if (!e || !e.synIn || !e.synInSig) return "";
    var a = [];
    rp.parsed.lines.forEach(function (l) {
      if (!l.ok || l.cut || l.allDup || !l.combos) return;
      l.combos.forEach(function (c) { a.push(l.type + ":" + c.join("")); }); // console.js buySig と同じ指紋
    });
    if (a.sort().join(",") !== e.synInSig) return "";
    var f = window.Keirin.synthFmt(e.synIn);
    return f === window.Keirin.synthFmt(s) ? "" : '<span class="od-synin">(' + f + ")</span>";
  }
  /* 🧪§99 3連単の人気順1〜9位（②の空いた予想帯）。縦に1〜3位・4〜6位・7〜9位の3列（列ごとに薄い灰色の区画）。
     倍率は2桁以上も小数第1位まで（9/29 Naoto）・4桁以上はカンマ。.odn で上下▲▼・締切後の金色も同じ演出に乗る。
     見出しは「3連単オッズ」＋灰色（帯の描き分け側）＝枠の中の札は出さない。発売前（票0）・未取得は ""＝帯は今までどおり空 */
  var RK_GRAY = "#6b7280";
  /* 10/1 Naoto「回収枚数を15枚→17枚に直して確定し直したとき」（9/30 広島10R）＝確定し直しで回収額が変わったら、
     的中演出（前奏）は出さずに的中バッジだけ出し直し、差額を「＋¥」カウントアップ／「−¥」カウントダウン。
     旧＝増えた分はピコーンのみ（バッジなし）・減った分は数字がいきなり変わる。&refix=0 で旧 */
  var REFIX = params.get("refix") !== "0";
  var refPrev = {}, refixAt = {}; // 配信者id → { "場|R": 回収額 } ／ 確定し直しを見つけた時刻
  /* 9/30 Naoto「3場予想の右上の文字めっちゃ小さい」＝①3場の右の上下の区画だけ縦を詰める（枠の大きさはそのまま）。&sidecmp=0 で旧 */
  var SIDECMP = params.get("sidecmp") !== "0";
  if (SIDECMP) document.documentElement.classList.add("sidecmp");
  var RKSOLO = params.get("rksolo") !== "0"; // 9/30 本番化＝1人配信で予想なし＝1〜18番人気
  var RK2ND = params.get("rk2") !== "0";
  var NXSKIP = params.get("nxskip") !== "0"; // 10/1 本番化＝NEXTの第一候補がnoteで買目なしなら、後ろの買目入りレースを先に
  var RKMERGE = params.get("rkmerge") !== "0"; // 10/1 本番化＝②で2人とも予想なし＝右のパネルを隠して左を横いっぱい・1〜18番人気（1人配信と同じ見た目） // 9/30 本番化＝左右とも予想なしなら右は10〜18番人気
  var NXLAB = params.get("nxlab") !== "0"; // 9/30 本番化＝②NEXT枠の見出しを「名前 (NEXT)」に（&nxlab=0 で旧「予想(NEXT)」）
  /* §99追補（9/30 Naoto「3着の車番とオッズをもうちょっと近づけて」「3つのグレーの枠は離して」）既定ON・&rktight=0 で旧 */
  var RKTIGHT = params.get("rktight") !== "0";
  var NBBOX = params.get("nbbox") !== "0", NBW = +params.get("nbw") || 6; // ②並びの窓の場名Rを太枠で（10/1 Naoto「見つけづらい」・線は札の外側6px）。&nbbox=0 で旧
  if (NBBOX) { document.documentElement.classList.add("nbbox"); document.documentElement.style.setProperty("--nbw", NBW + "px"); }
  var TKNOYOSO = params.get("tknoyoso") !== "0"; // ①枠全体がオッズのとき見出しは「名前」だけ（10/1）。&tknoyoso=0 で「名前 予想」
  var TK1SOLO = params.get("tk1solo") !== "0"; // ✅10/4 本番既定ON（§124）①1人配信の予想枠にオッズ（renderPreds の tk1）・&tk1solo=0 で旧（①1人配信はオッズなし）
  var tk1Shown = null; // ①1人配信で予想枠に出しているオッズのレース（null＝この仕組みを使っていない）
  /* #41（11/28 Naoto「一人配信のトーク画面、出走表だしたレースのオッズがでない」→「予想枠の中がいい」）出走表のレースが予想に無い1場・2場の日も
     予想枠に出走表のレースの人気順（1場＝買目｜そのオッズ｜出走表のオッズ／2場＝買目A｜買目B｜出走表のオッズ）。既定ON・&slodds=0 で旧 */
  var SLODDS = params.get("slodds") !== "0";
  var TKRK = params.get("tkrk") !== "0"; // §110（10/1 Naoto「本番反映」）①2人配信の人気順オッズ（tkOddsPlan）。&tkrk=0 で出さない
  function rkFmt(v) {
    var s = (Math.round(v * 10) / 10).toFixed(1).split(".");
    return s[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "." + s[1];
  }
  /* 小数点の縦位置をそろえる（9/29 Naoto「買目の右のオッズと同じ字体で」）＝Yu Gothic UI は「1」だけ細く、等幅の指定も効かない。
     数字1文字ずつを決まった幅の箱（.rk-d）に入れる＝「.」だけでなく十の位・一の位も縦にそろう（9/29 Naoto「31.6と38.6の3がずれる」）。
     文字としては「11.1」のまま（textContent）＝上下▲▼の比較・数値化はそのまま。数字の書き換え（odHoldStep）もこの形で書く */
  function rkNumHtml(txt) {
    return String(txt).replace(/[0-9]|[^0-9]+/g, function (ch) {
      return /^[0-9]$/.test(ch) ? '<span class="rk-d">' + ch + "</span>" : esc(ch);
    });
  }
  function setOdnText(el, txt) {
    if (el.textContent === txt) return;
    if (el.classList.contains("rk-num")) el.innerHTML = rkNumHtml(txt); else el.textContent = txt;
  }
  /* 🧪（10/1 Naoto）人気順の表で、席にいる配信者がそのレースで買っている3連単の目は、車番バッジの周りをその人のメンバーカラーで光らせる（大きさは変えない）。
     ✅10/1 本番既定ON（&rkmine=0 で出さない）＝B案（3つまとめた枠で光る）。2人とも買っている目は2色を交互（rkMineAlt）。
     対象＝3連単の行（切り目・重複行は除く＝合成オッズと同じ数え方） */
  var RKMINE = params.get("rkmine") !== "0" ? "b" : "";
  if (RKMINE) document.documentElement.classList.add("rkmine-" + RKMINE);
  var RKMINE_CYCLE = 2400;
  /* #24（11/21 Naoto・C案）買っている目の囲みを1行まるごと（順位の数字＋車番＋オッズ）＋メンバーカラーの薄い地。
     順位・車番・オッズを1つの箱（.rk-pair）にまとめ、光と地はその箱に付ける。既定ON・&rkwide=0 で旧（車番だけ光る） */
  var RKWIDE = params.get("rkwide") !== "0";
  if (RKWIDE) document.documentElement.classList.add("rkwide"); // 2色の交互の1周（ms）＝CSS rkMineAlt と同じ
  /* 🧪（10/2 Naoto「レース展開シーンのワイプでもNEXTの枠出せる？」）③の右レールを②と同じ形（.race-sub-wrap＝NEXTパネル182px＋カメラ）に組み替える。
     ✅10/2 本番既定ON（&tknext=0 で旧）。③のワイプは②と同寸・同位置（OBSのカメラ x1368・544×404）＝NEXTが出る席はカメラの左182pxがパネルの下に隠れるだけ（②と同じ）。
     中身は②のNEXT枠と同じ（描画は sband-/ksband- を同じループで描く） */
  var TKNEXT = params.get("tknext") !== "0"; // ✅10/2 本番既定ON（&tknext=0 で旧＝③にNEXT枠なし）。NEXTの中身＝③の盤面のレース基準（Naoto B案・nxCtxT）
  if (TKNEXT) (function () {
    var rail = document.querySelector("#scene-tenkai .race-rail"), wipes = rail && rail.querySelector(".race-wipes");
    if (!wipes) return;
    var wrap = document.createElement("div"); wrap.className = "race-sub-wrap";
    var sub = document.createElement("div"); sub.className = "race-sub";
    sub.innerHTML = ["a", "b"].map(function (s) {
      return '<div class="panel sub-panel slot-' + s + '"><div class="panel-head sub-head" id="ksband-head-' + s + '"><span id="ksband-name-' + s + '"></span></div>' +
        '<div class="buy-line sub-line" id="ksband-pred-' + s + '"></div></div>';
    }).join("");
    rail.insertBefore(wrap, wipes); wrap.appendChild(sub); wrap.appendChild(wipes);
  })();
  function rkMineMap(k) {
    var out = {}, seats = seatMap();
    ["a", "b"].forEach(function (s) {
      var rc = seats[s];
      if (!rc || !state.preds || !state.preds[k]) return;
      var rp = window.Derive.resolvePred(state, k, rc.id);
      var col = window.Derive.colorOf(rc.color);
      rp.parsed.lines.forEach(function (l) {
        if (!l.ok || l.cut || l.allDup || l.type !== "3連単") return;
        l.combos.forEach(function (c) {
          var key = c.join("");
          out[key] = out[key] || [];
          if (out[key].indexOf(col) < 0) out[key].push(col);
        });
      });
    });
    return out;
  }
  function rankOddsHtml(k, from, count, perCol) {
    perCol = perCol || 3; // 1列の段数（②は3段。①§110モックは18件を6段×3列にもできる）
    from = from || 0; // 9/30 左右とも予想なし＝右は10〜18番人気（from=9）
    count = count || 9; // 9/30 1人配信で予想なし＝1枠に1〜18番人気（count=18）
    if (!ODDS || !k) return "";
    if (!oddsData[k] && !oddsBusy(k, Date.now()) && !oddsKick) oddsKick = setTimeout(function () { oddsKick = null; pollOdds(); }, 300);
    oddsWant[k] = oddsSeq;
    var d = oddsData[k];
    if (!d || !d.o || !(d.cnt > 0)) return "";
    var top = Object.keys(d.o).sort(function (a, b) { return d.o[a] - d.o[b] || (a < b ? -1 : 1); }).slice(from, from + count);
    if (!top.length) return "";
    var mine = RKMINE ? rkMineMap(k) : {};
    var cells = top.map(function (c, i) {
      var raw = c.split("").join("-");
      var mc = mine[c] || [];
      // 2人とも買っている目＝2色を交互に（10/1 Naoto）。描き直すたびに要素が作り直される＝時計で位相を合わせる（負の delay）＝頭からやり直さない
      var mineAttr = mc.length ? ' rk-mine' + (mc.length > 1 ? " rk-mine2" : "") + '" style="--mc1:' + mc[0] + ";--mc2:" + (mc[1] || mc[0]) +
        (mc.length > 1 ? ";animation-delay:-" + (Date.now() % RKMINE_CYCLE) + "ms" : "") : "";
      // 区切りの「−」は省く（俺たち目と同じ）＝その分車番を大きく
      var nHtml = '<span class="rk-n' + (from + i < 3 ? " rk-top" : "") + '">' + (from + i + 1) + '</span>';
      var vHtml = '<span class="pl-odds rk-v' + (d.fin ? " od-fin" : "") + '" data-rk="' + esc(k) + '"><span class="odn rk-num' + (ODCOL ? (d.o[c] < 10 ? " od-lo" : d.o[c] >= 100 ? " od-hi" : "") : "") + '" data-ok="' + esc(k + "|rk|" + c) + '">' + rkNumHtml(rkFmt(d.o[c])) + "</span></span>";
      if (RKWIDE) return '<div class="rk-cell"><span class="rk-pair' + mineAttr + '">' + nHtml + '<span class="rk-chips chips">' + lineChips(raw, false, null, true) + "</span>" + vHtml + "</span></div>"; // #24
      return '<div class="rk-cell">' + nHtml + '<span class="rk-chips chips' + mineAttr + '">' + lineChips(raw, false, null, true) + "</span>" +
        vHtml + "</div>";
    });
    var cols = "";
    for (var ci = 0; ci < cells.length; ci += perCol) cols += '<div class="rk-col">' + cells.slice(ci, ci + perCol).join("") + "</div>";
    return '<div class="rk-odds' + (RKTIGHT ? " rk-tight" : "") + (from ? " rk-2nd" : "") + (count > 9 ? " rk-solo" : "") + '">' + cols + "</div>";
  }
  /* #75（12/22 Naoto）発走◯分前からの下落トップ5（人気順の表の右に1列）。起点は GAS が覚える（odds の b）。&drop=0 で出さない */
  var DROP = params.get("drop") !== "0";
  var DROPMIN = Math.max(1, Math.min(60, +params.get("dropmin") || 20));
  var DROPN = Math.max(1, Math.min(8, +params.get("dropn") || 5));
  var DROPNSW = Math.max(1, Math.min(9, +params.get("dropn") || 7)); // 1/4の切り替えの下落の面は7件（12/22 Naoto「トップ7ぐらいまで出して」）
  var DROPPOOL = Math.max(5, +params.get("droppool") || 50);
  var DROPRK = [6, 12, 18].indexOf(+params.get("droprk")) >= 0 ? +params.get("droprk") : 12; // 下落を出すときの人気順の数（12＝2列＝表を縮めない）
  var DROPHALF = /^[abcs]$/.test(params.get("drophalf") || "") ? params.get("drophalf") : "s";
  var DROPSW_MS = Math.max(6, +params.get("dropsw") || 40) * 1000; // 切り替えの1周（人気順20秒＋下落20秒＝40秒・12/22 15:30 Naoto「下落を20秒に」・その前は20秒＋15秒、さらに前は15秒＋10秒）
  var DROPFULL = /^(b|lr)$/.test(params.get("dropfull") || "") ? params.get("dropfull") : "s"; // 1/2（枠全面1〜18）＝既定は1/4と同じ切り替え（12/22 決定）・&dropfull=b で旧B案・lr＝左に人気順1〜9／右に下落7（不採用）
  var RACEHALFCOLS = Math.max(1, Math.min(3, +params.get("racehcols") || 2)); // ②の1/2の下落の面＝何列（×3行）
  var DROPSORT = params.get("dropsort") === "r" ? "r" : "o";
  var SOLODROP = params.get("solodrop") !== "0"; // 1人配信の空いた席のワイプにも下落（切り替え）・&solodrop=0 で出さない
  var SOLODROPN = Math.max(1, Math.min(12, +params.get("solodropn") || 8)); // ワイプの下落の件数（1列）・9件だと下にはみ出して残り時間の線と重なる＝8件
  var KBDROP = params.get("kbdrop") !== "0"; // ③レース展開の予想帯にも下落（切り替え）・&kbdrop=0 で出さない
  var RACEONE = params.get("raceone") === "lr" ? "lr" : "sw"; // ②の下の帯・1/1＝sw 切り替え／lr 左右に分ける（12/22 見本）
  var DROPONE = params.get("dropone") === "s" ? "s" : "c"; // 1/1＝c（12/22 Naoto 決定）左は人気順1〜18のまま・右19〜36の場所に下落12をずっと／s 左だけ1/2と同じ切り替え
  var DROPFULLCOLS = Math.max(1, Math.min(2, +params.get("dropfcols") || 2)); // 1/2の下落の面＝何列（既定2）
  var DROPFULLN = Math.max(1, Math.min(9, +params.get("dropfn") || 6)); // 1列あたり何件（既定6＝2列で12件）
  var DROPHALFRK = Math.max(1, Math.min(6, +params.get("drophalfrk") || 3));
  var DROPHI = Math.max(0, Math.min(90, +(params.get("drophi") || 40))) / 100; // 下落率がこれ以上の行は今のオッズを赤の太字（12/22 Naoto・40%）・オッズ確定後も赤のまま・&drophi=0 で出さない
  var DROP_GRACE = 120; // GAS と同じ＝起点の時刻から2分以内に取れた値だけを起点にする
  function dropRows(k, n) {
    var d = oddsData[k];
    if (!d || !d.o || !d.b || !d.b.o) return null;
    var bo = d.b.o, rkOf = {};
    Object.keys(d.o).sort(function (a, b) { return d.o[a] - d.o[b] || (a < b ? -1 : 1); }).forEach(function (c, i) { rkOf[c] = i + 1; }); // 今の人気順（人気順の表と同じ並べ方）
    return Object.keys(bo).sort(function (a, b) { return bo[a] - bo[b] || (a < b ? -1 : 1); }).slice(0, DROPPOOL)
      .filter(function (c) { return d.o[c] > 0 && d.o[c] < bo[c]; })
      .map(function (c) { return { c: c, b: bo[c], o: d.o[c], r: 1 - d.o[c] / bo[c], n: rkOf[c] }; })
      .sort(function (x, y) { return y.r - x.r || x.b - y.b; }).slice(0, n || DROPN)
      .sort(function (x, y) { return DROPSORT === "r" ? 0 : x.o - y.o || y.r - x.r; }); // 12/22 Naoto＝選ぶのは下落率の大きい順・並べるのは今のオッズの低い順（&dropsort=r で下落率の順のまま）
  }
  function dropColHtml(k, noHead, nCols, nRows) { // nCols・nRows＝1/2の区画で何列×何行にするか（既定＝1列×DROPNSW）
    nCols = nCols || 1;
    var d = oddsData[k] || {}, rows = dropRows(k, noHead ? (nRows || DROPNSW) * nCols : 0), body = "";
    if (rows && rows.length && noHead) { // 1/4の切り替え（12/22 Naoto）＝1件1行［人気の番号｜買目｜起点｜→｜今｜−%］・列は縦にそろえる・配信者の買っている目は人気順の表と同じ囲み
      var mine = RKMINE ? rkMineMap(k) : {};
      var rowHtml = function (x) {
        var mc = mine[x.c] || [];
        var mineAttr = mc.length ? " rk-mine" + (mc.length > 1 ? " rk-mine2" : "") + '" style="--mc1:' + mc[0] + ";--mc2:" + (mc[1] || mc[0]) +
          (mc.length > 1 ? ";animation-delay:-" + (Date.now() % RKMINE_CYCLE) + "ms" : "") : "";
        return '<span class="rk-pair rk-drow' + (DROPHI > 0 && x.r >= DROPHI ? " rk-dbig" : "") + mineAttr + '"><span class="rk-n' + (x.n <= 3 ? " rk-top" : "") + '">' + x.n + "</span>" +
          '<span class="rk-chips chips">' + lineChips(x.c.split("").join("-"), false, null, true) + "</span>" +
          '<span class="rk-dfrom rk-num">' + rkNumHtml(rkFmt(x.b)) + '</span><span class="rk-darr">→</span>' +
          '<span class="rk-dto' + (d.fin ? " rk-dfin" : "") + '"><span class="rk-num">' + rkNumHtml(rkFmt(x.o)) + "</span></span></span>"; // 12/22 Naoto「−◯%はいらない」＝並びは下落率の大きい順のまま・%は出さない
      };
      var per = Math.ceil(rows.length / nCols), out = "";
      for (var ci = 0; ci < nCols && ci * per < rows.length; ci++) out += '<div class="rk-col rk-drop rk-dv">' + rows.slice(ci * per, ci * per + per).map(rowHtml).join("") + "</div>";
      return out;
    }
    if (rows && rows.length) {
      body = rows.map(function (x) {
        return '<div class="rk-cell rk-dcell"><span class="rk-chips chips">' + lineChips(x.c.split("").join("-"), false, null, true) + "</span>" +
          '<span class="rk-dfrom rk-num">' + rkNumHtml(rkFmt(x.b)) + "</span>" +
          '<span class="rk-dto' + (d.fin ? " rk-dfin" : "") + '"><span class="rk-darr">→</span><span class="rk-num">' + rkNumHtml(rkFmt(x.o)) + "</span></span>" +
          '<span class="rk-dpct">−' + Math.max(1, Math.round(x.r * 100)) + "%</span></div>";
      }).join("");
    } else {
      var st = raceStartSecOf(k), now = nowSec(), t = st === null ? null : st - DROPMIN * 60;
      var note = rows ? "下落なし" : t !== null && now < t ? "まだ" : t !== null && now <= t + DROP_GRACE + 60 ? "集計中" : "記録なし";
      body = '<div class="rk-dnote">' + note + "</div>";
    }
    return '<div class="rk-col rk-drop">' + (noHead ? "" : '<div class="rk-dhead">発走' + DROPMIN + "分前から下落</div>") + body + "</div>";
  }
  /* 🧪§110（10/1 Naoto・場面1〜15で確定）①2人配信で、どちらの枠に・どのレースの3連単人気順を出すか。
     T＝出走表のレース（トークのレース）／Lk・Rk＝左右の人の①に出ているレース（note予想で買目なしも「入力あり」）。
     返り＝{a, b}：null（出さない）｜{t:"full", k, from}（枠全面に from+1〜from+18・6段×3列）｜{t:"half", k}（左に買目・右に1〜9）｜{t:"split", ks}（左右に1〜9ずつ）
     ・2人とも無し＝左1〜18・右19〜36（場面1）
     ・無し⇔1場X：X＝T→空き枠にT・買目の人は全面（2）／X≠T→買目の人の右半分にX・空き枠にT（4・14）
     ・無し⇔2場以上：2場でTを含む→空き枠を隣と同じ並びで半分ずつ（7）／それ以外→左に残りで発走の遅いレース・右にT（10・11）
     ・1場X⇔1場Y：X≠Y→各自の右半分に自分のレース（5・15）／X＝Y＝T→右の人だけT（3＝出走表に近い方）／X＝Y≠T→左はX・右はT（6）
     ・1場⇔2場以上：1場の人の右半分にT（8・9・12）／2場以上どうし＝出さない（13）。1人配信は出さない */
  function tkOddsPlan(T, Lk, Rk) {
    var P = { a: null, b: null }, nL = Lk.length, nR = Rk.length;
    var half = function (k) { return { t: "half", k: k }; };
    if (!T) return P;
    if (!nL && !nR) { P.a = { t: "full", k: T, from: 0 }; P.b = { t: "full", k: T, from: 18 }; return P; }
    if (nL >= 2 && nR >= 2) return P;
    if (!nL || !nR) {
      var eS = !nL ? "a" : "b", oS = !nL ? "b" : "a", Ok = !nL ? Rk : Lk;
      if (Ok.length === 1) {
        if (Ok[0] !== T) P[oS] = half(Ok[0]);
        P[eS] = { t: "full", k: T, from: 0 };
      } else if (Ok.length === 2 && Ok.indexOf(T) >= 0) {
        P[eS] = { t: "split", ks: [Ok[0], Ok[1]] };
      } else {
        var late = null, lateSec = -1;
        Ok.forEach(function (k) { if (k === T) return; var s = raceStartSecOf(k); if (s === null) s = 0; if (s > lateSec) { lateSec = s; late = k; } });
        P[eS] = late ? { t: "split", ks: [late, T] } : { t: "full", k: T, from: 0 };
      }
      return P;
    }
    if (nL === 1 && nR === 1) {
      var X = Lk[0], Y = Rk[0];
      if (X !== Y) { P.a = half(X); P.b = half(Y); }
      else if (X === T) P.b = half(T);
      else { P.a = half(X); P.b = half(T); }
      return P;
    }
    P[nL === 1 ? "a" : "b"] = half(T);
    return P;
  }
  /* 🧪（10/1 Naoto「公式締切で買目がグレー＋締切ハンコになるのを、3連単オッズも同じタイミングで」）&tkrkclose=1
     オッズの区画（全面なら帯・半分/左右なら .tk-rk-col）に §53 と同じ印（data-rck＝そのオッズのレース）を付ける＝applyRaceClosed が毎秒判定。
     data-rid は空＝オッズは誰の買目でもない＝的中ハンコには押し替えない */
  var TKRKCLOSE = params.get("tkrkclose") !== "0"; // ✅10/1 本番既定ON・&tkrkclose=0 で旧（オッズは締切でもそのまま）
  /* 🧪（10/1 Naoto「オッズの周りの枠の中までグレーアウト」）締切で区画はグレーになるが、人気順の箱（.rk-col #eef0f3）の中が白いまま残る。
     ✅10/1 本番既定ON（&tkrkbox=0 で旧）＝箱の地と枠線を半透明にして、締切のシャッターが箱の中も一緒に下りる。CSS＝overlay.css 末尾 */
  var TKRKBOX = params.get("tkrkbox") !== "0";
  /* （10/1 Naoto）①の人気順の札の文言「3連単オッズ」→「3連単オッズ人気順」。✅10/1 B案（=2）を本番既定＝全面1〜18だけ長く・
     半分/左右の1〜9は「3連単人気順」（今と同じ文字数。長いと右上の締切ハンコと重なった）。&tksub=1 全部長く｜0 旧「3連単オッズ」 */
  var TKSUB = params.get("tksub") || "2";
  /* 🧪（10/1 Naoto「金色は1〜3だけ・レース映像の方はそうなってる」）人気順の番号の金色＝旧「最初の列」（①の全面1〜6・半分1〜9が金）→番号1〜3だけ。
     ✅10/1 本番既定ON（&rktop3=0 で旧）＝html.rktop3・.rk-n.rk-top */
  if (params.get("rktop3") !== "0") document.documentElement.classList.add("rktop3");
  var RKSUB = params.get("rksub") || "2"; // ✅10/1 ②の空いた帯の見出し＝B案（=2）を本番既定＝1つの表（1〜18）は「3連単オッズ人気順」・半分は「3連単人気順」（&rksub=1 全部長く｜0 旧「3連単オッズ」）
  function tkSubText(count) {
    if (TKSUB === "1" || (TKSUB === "2" && count > 9)) return "3連単オッズ人気順";
    if (TKSUB === "2") return "3連単人気順";
    return "3連単オッズ";
  }
  if (TKRKBOX) document.documentElement.classList.add("tkrkbox-a");
  function tkMarkClose(band, spec, slot) {
    if (!TKRKCLOSE || !RCCLOSE || !spec) return;
    var cols = band.querySelectorAll(".tk-rk-col");
    var mark = function (el, k) { el.setAttribute("data-rck", k); el.setAttribute("data-slot", slot + "-rk"); el.setAttribute("data-rid", ""); };
    if (spec.t === "full") mark(band, spec.k);
    else if (spec.t === "split") Array.prototype.forEach.call(cols, function (c, i) { if (spec.ks[i]) mark(c, spec.ks[i]); });
    else if (spec.t === "half" && cols[0]) mark(cols[0], spec.k);
  }
  /* §135（10/15 Naoto）①2人とも予想なし（左1〜18・右19〜36）＝1つの表に見せる：白い本文の真ん中の線を消す・右の「場R 3連単オッズ人気順」は隠す
     （CSS .talk-band.tk-join）・左右の表の大きさを小さいほうにそろえる（別々に合わせると字の大きさ・行の高さがずれた）。&tkjoin=0 で旧 */
  var TKJOIN = params.get("tkjoin") !== "0";
  /* #53（11/29 Naoto）1つの表に見せているときは「締切」ハンコを右上の1個だけに（左＝slot-a のハンコを CSS で隠す）。&tkjstamp=0 で旧 */
  if (params.get("tkjstamp") !== "0") document.documentElement.classList.add("tkj1stamp");
  function tkJoinScale() {
    var ba = $("tband-pred-a"), bb = $("tband-pred-b"), wrap = ba && ba.closest(".talk-band");
    if (!wrap || !bb) return;
    var on = TKJOIN && ba.classList.contains("tk-full2") && bb.classList.contains("tk-full2");
    wrap.classList.toggle("tk-join", on);
    if (!on) return;
    var sa = +ba.getAttribute("data-rks0"), sb = +bb.getAttribute("data-rks0");
    if (!(sa > 0 && sb > 0)) return;
    var s = Math.min(sa, sb).toFixed(3);
    [ba, bb].forEach(function (b) { b.setAttribute("data-rks", s); var t = b.querySelector(".rk-odds"); if (t) t.style.transform = "scale(" + s + ")"; });
  }
  /* §155（10/17 Naoto「3連単人気順が改行されて表が下にずれてる」）①の人気順の札「京王閣 12R [GⅢ] 3連単人気順」は
     §144でグレード札が入って幅が足りず「順」だけ2行目へ落ち、札が2段になったぶん表が下がっていた。
     → 札は1行のまま（CSS nowrap）、区画の幅に入らないときだけ札の字を縮める（下限は元の65%）。&tklabfit=0 で旧 */
  var TKLABFIT = params.get("tklabfit") !== "0";
  if (TKLABFIT) document.documentElement.classList.add("tklabfit");
  function fitTkLab(lab, aw) {
    fitTkLab0(lab, aw);
    var hd = lab.nextElementSibling; // #75 下落の面の2段の札（元の札のすぐ後ろ・同じ場所に重ねる）
    if (!hd || !hd.classList.contains("rk-swhd")) return;
    // 元の札は下落の面のあいだ消える（同じ時計で）＝それぞれの札が自分の文字ぴったりの箱（12/22 Naoto「名古屋は箱が右まで伸びてる」）
    lab.classList.add("rk-swlab");
    lab.style.setProperty("--swd", hd.style.getPropertyValue("--swd")); lab.style.setProperty("--swms", hd.style.getPropertyValue("--swms"));
    var lcs = getComputedStyle(lab);
    hd.style.left = lab.offsetLeft + "px"; hd.style.top = lab.offsetTop + "px";
    hd.style.backgroundColor = lcs.backgroundColor; hd.style.borderRadius = lcs.borderRadius;
    hd.style.fontSize = lcs.fontSize; hd.style.fontWeight = lcs.fontWeight; hd.style.color = lcs.color; hd.style.fontFamily = lcs.fontFamily;
    for (var j = 0; j < 3 && aw > 0 && hd.offsetWidth > aw; j++) {
      var cur = parseFloat(getComputedStyle(hd).fontSize) || 26;
      hd.style.fontSize = Math.max(cur * 0.6, cur * aw / hd.offsetWidth - 0.5).toFixed(1) + "px";
    }
  }
  function fitTkLab0(lab, aw) {
    lab.style.fontSize = "";
    if (!(aw > 0) || lab.offsetWidth <= aw) return;
    var fs0 = parseFloat(getComputedStyle(lab).fontSize) || 26, fs = fs0;
    for (var i = 0; i < 3 && lab.offsetWidth > aw && fs > fs0 * 0.65; i++) { // 字の幅に比例して縮む＝2〜3回で収まる
      fs = Math.max(fs0 * 0.65, fs * aw / lab.offsetWidth - 0.5);
      lab.style.fontSize = fs.toFixed(1) + "px";
    }
  }
  function fitTkOdds(band) {
    var cols = band.querySelectorAll(".tk-rk-col");
    if (cols.length) Array.prototype.forEach.call(cols, fitRankOdds); else fitRankOdds(band);
    tkJoinScale(); // §135
  }
  /** 人気順の表を帯いっぱいに（縮小も拡大も・上限1.6倍＝②の買目の拡大と同じ） */
  function fitRankOdds(band) {
    var t = band && band.querySelector(".rk-odds");
    if (!t) return;
    var lab = band.querySelector(".tk-rk-lab"); // §110 ①B案＝札の下の残りに合わせる
    var cs = getComputedStyle(band);
    var aw = band.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    if (lab && TKLABFIT) fitTkLab(lab, aw);
    var labH = lab ? lab.offsetHeight + 6 : 0;
    /* 🐞9/29 Naoto「オッズがたまにポンって大きくなる」＝描き直すたびに表が1.0倍で出て、次のフレームで1.05倍に合わせていた。
       前回の縮尺（data-rks）を先にかけて出す＝描き直しでも大きさが変わらない。transform は配置に影響しない＝測り方は同じ */
    var prev = band.getAttribute("data-rks");
    t.style.transformOrigin = "center center";
    if (prev) t.style.transform = "scale(" + prev + ")";
    var ah = band.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0) - labH;
    // offsetWidth/Height＝表そのものの大きさ（scrollWidth は確定の「キラン」の✦＝はみ出す飾りまで含み、キラン中の1秒だけ縮んでいた・9/29 Naoto「確定のあとピクッ」）
    if (t.classList.contains("rk-sw")) { // #75
      t.style.transform = ""; t.style.width = "100%"; t.style.height = "100%"; // 2つの面＝区画いっぱい（それぞれ真ん中に置く）
      if (!(aw > 0 && ah > 0)) return;
      var pa = t.querySelector(".rk-swa > .rk-odds"), pbw = t.querySelector(".rk-swb"), pb = pbw && pbw.querySelector(".rk-odds"), dv = pb && pb.querySelector(".rk-dv");
      if (!pa || !(pa.offsetWidth > 0 && pa.offsetHeight > 0)) return;
      // 人気順の面＝本番とまったく同じ縮尺（12/22 Naoto「人気順の表が小さくなるのはダメ」）
      var sA = Math.min(1.6, aw / pa.offsetWidth, ah / pa.offsetHeight);
      pa.style.transformOrigin = "center center"; pa.style.transform = "scale(" + sA.toFixed(3) + ")";
      if (!pb) return;
      // 下落の面＝買目の札は人気順と同じ縮尺（12/22 Naoto「買目の大きさは裏のオッズ表とそろえて」）。
      //   入らないときは、札以外（番号・倍率・%）の字と行の間を詰める（--dk＝字の倍率・--dg＝行の間）。それでも入らなければ最後に面ごと縮める
      var hd = band.querySelector(".rk-swhd"), labEl = band.querySelector(".tk-rk-lab");
      var over = hd && labEl ? Math.max(0, hd.offsetHeight - labEl.offsetHeight - 6) : 0; // 2段の見出しが下へはみ出す分＝下落の面はその下から
      pbw.style.paddingTop = over + "px";
      var ahB = ah - over, dk = 1, dg = 10;
      pb.style.columnGap = ""; pb.style.paddingLeft = pb.style.paddingRight = ""; // 均等割り（下）を外してから測る
      if (dv) {
        pb.style.setProperty("--dk", "1"); pb.style.setProperty("--dg", "10px"); // 列が2つでも同じ字・同じ行の間（pb に置いて受け継がせる）
        for (var q = 0; q < 25 && pb.offsetWidth * sA > aw && dk > 0.6; q++) { dk = Math.max(0.6, dk - 0.02); pb.style.setProperty("--dk", dk.toFixed(2)); }
        for (q = 0; q < 10 && pb.offsetHeight * sA > ahB && dg > 2; q++) { dg = Math.max(2, dg - 1); pb.style.setProperty("--dg", dg + "px"); }
      }
      var sB = Math.min(sA, aw / pb.offsetWidth, ahB / pb.offsetHeight);
      pb.style.transformOrigin = "center center"; pb.style.transform = "scale(" + sB.toFixed(3) + ")";
      // 列が2つ以上＝余った横幅を「左の余白・列の間・右の余白」に均等に配る（12/22 Naoto「真ん中のスペースがせまい・均等に」）。大きさ（sB）は変えない
      if (pb.classList.contains("rk-dcols")) {
        var dcs = [].filter.call(pb.children, function (c) { return c.classList.contains("rk-col"); }), dsum = 0;
        dcs.forEach(function (c) { dsum += c.offsetWidth; });
        var slot = Math.floor((aw / sB - dsum) / (dcs.length + 1)) - 1;
        if (dcs.length > 1 && slot > 18) { pb.style.columnGap = slot + "px"; pb.style.paddingLeft = pb.style.paddingRight = slot + "px"; }
      }
      return;
    }
    var w = t.offsetWidth, h = t.offsetHeight;
    if (!(aw > 0 && ah > 0 && w > 0 && h > 0)) return;
    var s = Math.min(1.6, aw / w, ah / h).toFixed(3);
    band.setAttribute("data-rks", s);
    band.setAttribute("data-rks0", s); // §135 その枠だけで合わせた縮尺（左右をそろえるときの元）
    t.style.transform = "scale(" + s + ")"; // 置き場所は CSS（.rk-on＝flex で真ん中）・ここは縮尺だけ
  }
  /* オッズの上下と最終の演出（9/26 Naoto・要件定義§35・OBSだけ＝コンソールは演出なし）
     ・上下＝表示の数字が変わった瞬間だけ、その数字を赤▲（上がった）／青▼（下がった）で0.9秒。全行・絞りなし。
       表示が変わらない小さな動き（10倍以上の小数など）は出さない
     ・最終＝GASの fin（締切後に票数が止まった・odds.gs oddsSettled_）に変わった瞬間、倍率と合成が金色に一度光り
       薄い金の光が左→右へ1回（1.3秒）。**その後も金色のまま**（.od-fin）。読み直した後に最初から最終だったレースは光らせず金色だけ
     ⚠️renderPreds は何度も描き直す＝演出は「始まった時刻」を覚えておき、描き直すたびに負の animation-delay で続きから再生する */
  var odShown = {}, odMove = {}, odFinAt = {};
  // 9/26 Naoto＝上下は3秒（旧1.5）・光の帯は2.6秒でゆっくり（旧1.3・CSS odSweep と同じ）
  var OD_MOVE_MS = 3000, OD_FIN_MS = 1600, OD_SWEEP_MS = 2600, OD_STALE_MS = 120000;
  /* オッズ確定を分かりやすく（9/26 Naoto・要件定義§41・✅本番既定ON・&odfx=1 で旧演出）＝光の帯（od-sweep）が通過した瞬間に、その位置の数字が
     1つずつ「キラン」（膨らんで白く光り✦）→金属の金（グラデーション）に（数秒おきの光は不要＝Naoto）。
     「確定」の文字は出さない（Naoto「ダサい・光って金色で分かれば文字はいらない」） */
  var ODFX2 = params.get("odfx") !== "1";
  if (ODFX2 && document.body) document.body.classList.add("odfx2");
  var OD_KIRA_MS = 900; // キラン1回の長さ（CSS odKira と同じ）
  /* オッズが変わったとき、演出の途中で数字を切り替える（9/26 Naoto「増減演出が入って、その真ん中あたりで数字が変わる」・&odhold=0 で旧＝すぐ切り替え）。
     数字は先に新しい値で描かれる→ここで演出の半分（通常1.5秒／大幅2.5秒）までは元の値を書き戻して見せる＝「元の値＋▲▼→新しい値」の順に読める。
     （カウントで進める案は Naoto「実際見ると微妙」で撤回） */
  var ODHOLD = params.get("odhold") !== "0", odHoldRaf = 0;
  if (ODHOLD && document.body) document.body.classList.add("odhold");
  // じわっと切り替え（9/26 Naoto）＝切替の直前 OD_FADE_OUT で元の数字が薄れ、切替後 OD_FADE_IN で新しい数字が浮かぶ
  var OD_FADE_OUT = 350, OD_FADE_IN = 450;
  /** 新しい数字に変わってから赤／青（9/26 Naoto「元の数字の時は黒で、変わった時に青赤」）。残りの時間でふつうの色へ戻る */
  function odNumColor(el, mv, now) {
    el.classList.add(mv.dir === "up" ? "od-nup" : "od-ndown");
    el.style.setProperty("--odnd", -(now - mv.switchAt) + "ms");
    el.style.setProperty("--odh", ((mv.big ? OD_BIG_MS : OD_MOVE_MS) / 2) + "ms");
  }
  function odHoldKick() { if (ODHOLD && !odHoldRaf) odHoldRaf = requestAnimationFrame(odHoldStep); }
  function odHoldStep() {
    odHoldRaf = 0;
    var now = Date.now(), active = false;
    Object.keys(odMove).forEach(function (id) {
      var mv = odMove[id];
      if (!mv || mv.fromText == null || mv.done) return;
      var txt, op = null, after = now >= mv.switchAt;
      if (!after) {                                    // 元の数字（黒）＋▲▼。切替の直前だけ薄れていく
        active = true; txt = mv.fromText;
        if (now > mv.switchAt - OD_FADE_OUT) op = (mv.switchAt - now) / OD_FADE_OUT;
      } else if (now < mv.switchAt + OD_FADE_IN) {     // 新しい数字が浮かび上がる
        active = true; txt = mv.toText; op = (now - mv.switchAt) / OD_FADE_IN;
      } else { mv.done = true; txt = mv.toText; }
      document.querySelectorAll('.odn[data-ok="' + id.replace(/"/g, '\\"') + '"]').forEach(function (el) {
        setOdnText(el, txt); // §99 人気順の表は小数第1位を箱に入れた形で書く
        // 数字の文字だけ薄くする（opacity だと▲▼の矢印まで一緒に薄れる）＝CSS の --odop（color-mix）
        if (op === null) el.style.removeProperty("--odop");
        else el.style.setProperty("--odop", Math.max(0, Math.min(1, op)).toFixed(3));
        if (after) odNumColor(el, mv, now);
      });
    });
    if (active) odHoldRaf = requestAnimationFrame(odHoldStep);
  }
  var OD_BIG_RATIO = 0.15, OD_BIG_MS = 5000; // 大きい変動＝±15%以上・5秒（CSS .od-big と同じ長さ）。9/26 Naoto＝20%→15%・3秒→5秒
  /* #38（11/28 Naoto「一人配信のレース観戦シーンのオッズ表にも確定キラーン・買目と同じやつ」）
     空いた席のワイプの3連単オッズ人気順（soloOddsWipe）にも、オッズ確定の演出（§41＝金の光の帯が左→右・通った数字から「キラン」✦→金色）。
     markOdds は予想パネル（.panel）の中しか見ない＋ワイプは renderPreds の後に描き直される＝ワイプを描いた直後にここを呼ぶ。
     時刻は買目と同じ odFinAt（確定に変わった瞬間）＝描き直しても続きから。ワイプの表は拡大縮小される＝通過時刻は見た目の位置の割合で出す。
     既定ON・&wipefin=0 で旧（金色になるだけ） */
  var WIPEFIN = params.get("wipefin") !== "0";
  function wipeFin(boxes) {
    if (!WIPEFIN) return;
    var now = Date.now();
    boxes.forEach(function (b) {
      b.querySelectorAll(".od-sweep").forEach(function (o) { o.remove(); });
      if (!ODDS) return;
      var body = b.querySelector(".stc-rkbody");
      if (!body || !body.clientWidth) return;
      var br = body.getBoundingClientRect();
      var passAt = function (el) {
        var r = el.getBoundingClientRect();
        if (!r.width || !br.width) return null;
        return Math.max(0, Math.min(1, ((r.left + r.right) / 2 - br.left) / br.width)) * OD_SWEEP_MS;
      };
      var sweepAt = 0;
      b.querySelectorAll(".od-fin").forEach(function (e) {
        var at = odFinAt[e.getAttribute("data-rk")];
        if (!at || now - at >= (ODFX2 ? OD_SWEEP_MS + OD_KIRA_MS : OD_FIN_MS)) return;
        if (!ODFX2) { e.classList.add("od-finfx"); e.style.setProperty("--odf", -(now - at) + "ms"); }
        else {
          e.querySelectorAll(".odn").forEach(function (n) {
            var t = passAt(n);
            if (t === null || now - at >= t + OD_KIRA_MS) return;
            n.classList.add("od-kira");
            n.style.setProperty("--odkr", (t - (now - at)) + "ms");
          });
          var tb = passAt(e);
          if (tb !== null && now - at < tb + OD_KIRA_MS) { e.classList.add("od-kira-box"); e.style.setProperty("--odkb", (tb - (now - at)) + "ms"); }
        }
        if (now - at < OD_SWEEP_MS) sweepAt = at;
      });
      if (!sweepAt) return;
      // 光の帯＝見出し（場名・3連単オッズ人気順）より下の表の面だけ（買目の帯が予想パネルの見出しより下を通るのと同じ）
      var sw = document.createElement("div");
      sw.className = "od-sweep";
      sw.style.cssText = "left:" + body.offsetLeft + "px;top:" + body.offsetTop + "px;width:" + body.offsetWidth + "px;height:" + body.offsetHeight + "px;";
      sw.style.setProperty("--ods", -(now - sweepAt) + "ms");
      b.appendChild(sw);
    });
  }
  /* #67 大きい変動の差の出し方（12/19 Naoto・&od67=0 で旧） */
  var OD67 = params.get("od67") !== "0";
  var OD67FS = Math.min(1.2, Math.max(.5, +params.get("oddvfs") || 1)); // 12/19 Naoto「表の差の字をもっと大きく」＝.65→1.0（.85 と見比べて1.0に決定）
  if (OD67) {
    document.documentElement.classList.add("od67");
    // 出ている時間（ふつう5秒・大きい8秒）。CSS の長さも同じ値（--odms／--odbigms）
    OD_MOVE_MS = Math.max(1000, (+params.get("odsec") || 5) * 1000);
    OD_BIG_MS = Math.max(1000, (+params.get("odbigsec") || 8) * 1000);
    document.documentElement.style.setProperty("--odms", OD_MOVE_MS + "ms");
    document.documentElement.style.setProperty("--odbigms", OD_BIG_MS + "ms");
    document.documentElement.style.setProperty("--oddvfs", OD67FS + "em"); // 表の差の字の大きさ（数字の何倍か）
  }
  var od67Cv = null;
  function od67Fit(e) {
    try {
      if (!od67Cv) od67Cv = document.createElement("canvas").getContext("2d");
      var cs = getComputedStyle(e), fs0 = parseFloat(cs.fontSize) || 16, r = e.getBoundingClientRect(), dv = e.getAttribute("data-dv") || "";
      if (!r.width) return;
      if (e.classList.contains("rk-num")) { // 表＝右に出す。はみ出しを切る枠の右端まで入らなければ▲▼だけ
        od67Cv.font = "900 " + (fs0 * OD67FS) + "px " + cs.fontFamily;
        var need = od67Cv.measureText(dv).width + fs0 * .12, clip = window.innerWidth;
        for (var a = e.parentElement; a && a !== document.body; a = a.parentElement) { var s = getComputedStyle(a); if (s.overflowX !== "visible") clip = Math.min(clip, a.getBoundingClientRect().right); }
        e.classList.toggle("od-dvnar", r.right + need > clip);
      } else { // 予想欄＝同じ場所で入れ替え。差が数字より長ければ縮める
        od67Cv.font = cs.fontWeight + " " + (fs0 * .95) + "px " + cs.fontFamily;
        var wl = od67Cv.measureText(dv).width;
        e.style.setProperty("--dvs", wl > 0 ? Math.min(1, r.width / wl).toFixed(3) : "1");
      }
    } catch (err) {}
  }
  /* #52（11/28 Naoto）オッズの色分け＝人気順の表・買目の倍率は10倍未満 赤／100倍以上 青（合成は付けない・金色が勝つ）＋上下の演出は上昇 青・下落 赤に。&odcol=0 で旧 */
  var ODCOL = params.get("odcol") !== "0";
  if (ODCOL) document.documentElement.classList.add("odcol");
  function markOdds() {
    document.querySelectorAll(".od-sweep").forEach(function (o) { if (!(WIPEFIN && o.closest(".seat-card"))) o.remove(); }); // #38 ワイプの帯は wipeFin
    if (!ODDS) return;
    var now = Date.now();
    document.querySelectorAll(".odn").forEach(function (e) {
      var id = e.getAttribute("data-ok"), t = e.textContent, prev = odShown[id];
      var hold = odMove[id];
      // 切り替え待ち（odHoldStep が元の値を書き戻している）＝その字を「変化」と取り違えない
      if (ODHOLD && hold && hold.fromText != null && !hold.done && t === hold.fromText) t = hold.toText;
      if (prev && prev.t !== t && now - prev.at < OD_STALE_MS) { // 長く画面に無かった数字の変化は演出しない
        var a = parseFloat(String(prev.t).replace(/,/g, "")), b = parseFloat(String(t).replace(/,/g, "")); // §97 カンマ付き（1,234）でも数として読む
        if (!isNaN(a) && !isNaN(b) && a !== b) {
          /* 大きい変動（9/26 Naoto）＝前の表示から±20%以上なら、動いた幅を「+4」「−60」で矢印と一緒に出し、1.5秒に延ばす。
             判定は割合・見せるのは差（倍）＝案A。差の書式は倍率と同じ（10未満は小数第1位・以上は整数） */
          var big = Math.abs(b - a) / a >= OD_BIG_RATIO;
          odMove[id] = { dir: b > a ? "up" : "down", at: now, big: big,
            dv: big ? (b > a ? "+" : "−") + window.Keirin.oddsInt(Math.abs(b - a)) : "",
            // 演出の半分までは元の値を見せる（9/26 Naoto「何から何に変わったか分かりづらい」）
            fromText: prev.t, toText: t, switchAt: now + (big ? OD_BIG_MS : OD_MOVE_MS) / 2 };
          odHoldKick();
        }
      }
      odShown[id] = { t: t, at: now };
      if (ODCOL && id && id.indexOf("|syn|") < 0) { // #52 ふだんの色（切り替え待ちのときは変わったあとの値で）
        var ov = parseFloat(String(t).replace(/,/g, ""));
        e.classList.toggle("od-lo", !isNaN(ov) && ov < 10);
        e.classList.toggle("od-hi", !isNaN(ov) && ov >= 100);
      }
      var mv = odMove[id];
      if (mv && now - mv.at < (mv.big ? OD_BIG_MS : OD_MOVE_MS)) {
        e.classList.add(mv.dir === "up" ? "od-up" : "od-down");
        if (mv.big) { e.classList.add("od-big"); e.setAttribute("data-dv", mv.dv); if (OD67) od67Fit(e); } // #67
        e.style.setProperty("--odd", -(now - mv.at) + "ms");
        if (ODHOLD && mv.fromText != null && now >= mv.switchAt) odNumColor(e, mv, now); // 描き直しても色の続きを出す
      }
    });
    // 描き直し直後は新しい値が一瞬見える＝切り替え待ちなら元の値をすぐ書き戻す
    if (ODHOLD && odHoldRaf) { cancelAnimationFrame(odHoldRaf); odHoldStep(); }
    var swept = []; // 同じ帯に帯を2本重ねない（1つの帯に同じレースの数字は何個もある）
    document.querySelectorAll(".od-fin").forEach(function (e) {
      var rk = e.getAttribute("data-rk"), at = odFinAt[rk];
      if (!at || now - at >= (ODFX2 ? OD_SWEEP_MS + OD_KIRA_MS : OD_FIN_MS)) return;
      if (!ODFX2) {
        e.classList.add("od-finfx");
        e.style.setProperty("--odf", -(now - at) + "ms");
      }
      // 光の帯＝その人の予想パネルの見出しより下（①の2〜3場はそのレースの区画 .race-col だけ）。
      // パネル（.panel＝position:relative・overflow:hidden）基準に重ねる
      var panel = e.closest(".panel");
      if (!panel || !panel.clientWidth) return; // 表示していないシーンのパネル
      var col = e.closest(".race-col"), area = col || panel;
      var box, cb = col ? boxIn(col, panel) : null; // .race-col は拡大縮小（transform）される＝見た目の箱でなく本来の箱
      if (cb) {
        box = [cb.l, cb.t, cb.r - cb.l, cb.b - cb.t];
      } else {
        var head = panel.querySelector(".panel-head"), ht = head ? head.offsetTop + head.offsetHeight : 0;
        box = [0, ht, panel.clientWidth, panel.clientHeight - ht];
      }
      if (ODFX2) {
        // 🧪光の帯が数字の上を通る瞬間に、その数字だけ「キラン」＝数字の横位置から通過時刻を出す（帯は区画の左端→右端を OD_SWEEP_MS で進む）
        var passAt = function (el) {
          var b = boxIn(el, panel);
          if (!b) return null;
          return Math.max(0, Math.min(1, ((b.l + b.r) / 2 - box[0]) / Math.max(1, box[2]))) * OD_SWEEP_MS;
        };
        e.querySelectorAll(".odn").forEach(function (n) {
          var t = passAt(n);
          if (t === null || now - at >= t + OD_KIRA_MS) return;
          n.classList.add("od-kira");
          n.style.setProperty("--odkr", (t - (now - at)) + "ms");
        });
        // 数字以外の字（合成の「倍」・幅の「〜」）も光が通るまで元の色（9/26 Naoto「光が通る前に『倍』が先に金色」）
        var tb = passAt(e);
        if (tb !== null && now - at < tb + OD_KIRA_MS) {
          e.classList.add("od-kira-box");
          e.style.setProperty("--odkb", (tb - (now - at)) + "ms");
        }
      }
      if (now - at >= OD_SWEEP_MS || swept.indexOf(area) >= 0) return;
      swept.push(area);
      var sw = document.createElement("div");
      sw.className = "od-sweep";
      sw.style.cssText = "left:" + box[0] + "px;top:" + box[1] + "px;width:" + box[2] + "px;height:" + box[3] + "px;";
      sw.style.setProperty("--ods", -(now - at) + "ms");
      panel.appendChild(sw);
    });
  }
  /* 11/26 Naoto（①3場の右側の狭い区画）＝合成・合計・投資を1行に詰めて「合4.9倍(5) 計4点 投¥4,000」＝買目に使える高さを空ける。
     対象＝①トークの狭い区画（3場の右上下 .race-t-side／1人配信3場の1/4幅 .solo3 の .wide 以外／1人配信オッズ列つきの .tk1-4）。&tkm1=0 で旧（2段） */
  var TKM1 = params.get("tkm1") !== "0";
  var TKM1R = +(params.get("tkm1r") || 1.2);// 下の1行の高さ＝買目のバッジの高さ×これ（11/26）
  var TKM1ORE = params.get("tkm1ore") !== "0"; // 狭い区画の俺たち目の箱は倍率の計算から外して、はみ出す分だけ縮める（11/26）
  var TKM1OREMIN = +(params.get("tkm1oremin") || 0.75); // その下限（元の大きさの何倍まで）
  function tkMetaOneLine(band) {
    if (!TKM1 || !band) return;
    band.querySelectorAll(".race-t-side > .race-col > .bm-total, .solo3 > .race-col:not(.wide) > .bm-total, .tk1-4 > .race-col > .bm-total").forEach(function (m) {
      m.classList.add("tk-m1");
      var syn = m.querySelector(".bm-syn");
      if (syn && syn.firstChild && syn.firstChild.nodeType === 3) syn.firstChild.nodeValue = syn.firstChild.nodeValue.replace(/^合成\s*/, "合");
      var p = m.querySelector(".bm-pts"); if (p) p.textContent = p.textContent.replace(/^合計\s*/, "計");
      var i = m.querySelector(".bm-inv"); if (i) i.textContent = i.textContent.replace(/^投資\s*/, "投");
    });
  }
  /** 合計・合成・投資の中身（9/25 Naoto）＝1段目 合計｜合成・2段目 投資（合成の真下）。合成が無いときは従来の1行 */
  function metaPartsHtml(points, st, invest) {
    var a = points ? '<span class="bm-part bm-pts">合計 ' + points + "点</span>" : "";
    var b = invest > 0 ? '<span class="bm-part bm-inv">投資 ' + fmtYen(invest) + "</span>" : "";
    return (st ? '<span class="bm-part bm-syn">' + st + "</span>" : "") + a + b;
  }
  /* 🧪§145（10/16 Naoto「買目が多いと、バッジは小さいのに余白がある」）②の合計・合成・投資（＋俺たち目）を買目の枠から外す見本。
     &rbmeta=left＝枠の左の1列（俺たち目／合／点／投 を縦に）・右を買目に全部使う／&rbmeta=top＝枠の一番上に1行。②の予想枠（band-pred-*）だけ。手元のみ */
  //   &rbmeta=bottom＝枠の一番下に1行（上に区切り線・左端に俺たち目・右に合成／合計／投資）＝10/16 Naoto「やっぱり一番下の一列」
  //   ✅10/16 本番は bottom が既定。&rbmeta=0 で旧（右下の固定枠）／left・top は見本のまま残置
  var RBMETA = params.get("rbmeta") === "0" ? "" : /^(left|top|bottom)$/.test(params.get("rbmeta") || "") ? params.get("rbmeta") : "bottom";
  var RBLEFT = params.get("rbleft") !== "0"; // §146 左詰め（packRaceBand の search）
  var RBEVEN = params.get("rbeven") !== "0"; // §151 上・行の間・下を均等
  var RB2V = params.get("rb2v") !== "0"; // §148 2行は縦に積む（packRaceBand の KEEP_PRED_COL）
  /* #39（11/28 Naoto「横にしたいわけではなく、あきらかに横が大きいなら横・バッジが大きく表示されるなら2行でも全然OK」）
     ②の買目2行は「縦に積む」決まり（9/26 SOLOV2・§148 RB2V）を外し、バッジが大きく入る方（縦／横）をそのまま選ぶ。既定ON・&rb2h=0 で旧（2行は縦） */
  var RB2H = params.get("rb2h") !== "0";
  /* #40（11/28 Naoto「一人配信の俺たち目＝左寄せだけど1マス分空ける」）②の一人配信は下の1行の俺たち目の左に、すぐ上の買目の車番バッジ N個ぶんの空き。
     バッジの大きさは帯ごとに変わる＝買目を組んだ直後と見回り（fitRaceBands）で測り直す。&orer=0.5（既定＝半マス）｜1｜2｜0＝旧（左端） */
  var ORER_N = params.get("orer") === "0" ? 0 : (+params.get("orer") > 0 ? +params.get("orer") : 0.5);
  function orePad(band) {
    var meta = band && band.parentElement ? band.parentElement.querySelector(".band-meta.rbm-bottom") : null;
    var ore = meta ? meta.querySelector(".rbm-ore") : null;
    if (!ore) return;
    var solo = document.body.classList.contains("seat-a-off") !== document.body.classList.contains("seat-b-off");
    var car = ORER_N && solo ? band.querySelector(".pred-line .car") : null;
    var w = car ? car.getBoundingClientRect().width : 0;
    ore.style.marginLeft = w > 0 ? (w * ORER_N).toFixed(1) + "px" : "";
  }
  /* #48（11/28 Naoto「俺たち目のオッズの右側の枠線が切れてる」）下の1行（rbm-bottom）の俺たち目は縮めない（CSS html.rbmfit）。
     1行に入らないときは下の1行の字を1pxずつ小さくする（下限16px）。組んだ直後と見回り（fitRaceBands）で確かめる。&rbmfit=0 で旧 */
  var RBMFIT = params.get("rbmfit") !== "0";
  if (RBMFIT) document.documentElement.classList.add("rbmfit");
  function rbmFit(band) {
    if (!RBMFIT || !band || !band.parentElement) return;
    var meta = band.parentElement.querySelector(".band-meta.rbm-bottom");
    if (!meta || meta.classList.contains("hidden") || !meta.clientWidth) return;
    var fs = parseFloat(getComputedStyle(meta).fontSize) || 24, g = 0;
    while (meta.scrollWidth > meta.clientWidth + 0.5 && fs > 16 && g++ < 12) { fs -= 1; meta.style.fontSize = fs + "px"; }
  }
  var RB1COL = params.get("rb1col") !== "0", RB1COL_PX = +(params.get("rb1colpx") || 25); // §150 1列のときの左の空き（上限px）
  function rbMetaMode(band) { return RBMETA && SCENE === "race" && /^band-pred-/.test(band.id || "") ? RBMETA : ""; }
  /** 合計欄（band-meta）を左の列／上の1行に置き、俺たち目をその中へ移し、買目が使える場所（帯の padding）を空ける。
      戻り値＝置いたら true（packRaceBand は合計欄との衝突判定をしない） */
  function rbMetaPlace(band) {
    var mode = rbMetaMode(band), meta = band.parentElement ? band.parentElement.querySelector(".band-meta") : null;
    band.style.paddingLeft = ""; band.style.paddingRight = ""; band.style.paddingTop = ""; band.style.paddingBottom = "";
    if (!meta) return false;
    var ore = band.querySelector(":scope > .ore-row");
    if (ore) {
      var old = meta.querySelector(".rbm-ore"); if (old) old.remove();
      var w = document.createElement("div");
      w.className = "buy-line rbm-ore";
      w.appendChild(ore);
      meta.insertBefore(w, meta.firstChild);
      meta.classList.remove("hidden");
      // 下の1行は横に余裕がある＝札は「俺」でなく「俺たち目」（10/16 Naoto）
      var ol = mode === "bottom" ? w.querySelector(".ore-label") : null;
      if (ol) ol.textContent = "俺たち目";
    }
    meta.classList.remove("rbm-left", "rbm-top", "rbm-bottom", "m1");
    if (meta.classList.contains("hidden")) return true;
    meta.classList.add("rbm-" + mode);
    meta.style.fontSize = ""; meta.style.top = ""; meta.style.left = ""; meta.style.width = ""; meta.style.transform = "";
    var bt = band.offsetTop, bl = band.offsetLeft, bh = band.clientHeight;
    if (mode === "bottom") { // 帯の底に横いっぱい（線は帯の左右の内側まで）＝買目はその上の残りで組む
      meta.style.left = (bl + 10) + "px"; meta.style.width = (band.clientWidth - 20) + "px";
      meta.style.top = (bt + bh - meta.offsetHeight - 4) + "px";
      // 買目は区切り線の3px上まで・左右の余白は 16→8px（10/16 Naoto「下線の近くまで・右も攻めて」）
      band.style.paddingBottom = (meta.offsetHeight + 7) + "px";
      band.style.paddingLeft = "8px"; band.style.paddingRight = "8px";
      return true;
    }
    meta.style.top = (bt + (mode === "left" ? 6 : 4)) + "px";
    meta.style.left = (bl + 10) + "px";
    if (mode === "left") {
      // 縦に入るまで字を1pxずつ縮める（4段×約30px＝帯の高さ約135pxに収まる大きさ）
      var fs = parseFloat(getComputedStyle(meta).fontSize) || 24, g = 0;
      while (meta.offsetHeight > bh - 10 && fs > 12 && g++ < 20) { fs -= 1; meta.style.fontSize = fs + "px"; }
      band.style.paddingLeft = (meta.offsetWidth + 22) + "px";
    } else {
      band.style.paddingTop = (meta.offsetHeight + 8) + "px";
    }
    return true;
  }
  /** 右下の固定枠（②③＝band-meta／①の1場表示＝tband-meta）に 合計・合成・投資 を入れる。合成が無いときは従来の1行テキスト */
  function fillBandMeta(bMeta, rc, key) {
    if (!bMeta) return;
    by65MetaTag(bMeta, rc, key);
    var rpm = rc && key ? window.Derive.resolvePred(state, key, rc.id) : null;
    var st = rpm ? synthText(key, rpm) : ""; // 合成オッズ（§13）＝投資の上・右寄せ
    var has = !!(rpm && (rpm.points || rpm.invest > 0));
    if (RBMETA && SCENE === "race" && /^band-meta-/.test(bMeta.id || "")) { // 🧪§145 上の1行＝短い札（合／点／投）／左の列＝今までどおりの言葉（10/16 Naoto「俺たち目が一番長い＝左の列はフルで使っていい」）
      var full = RBMETA !== "top";
      bMeta.innerHTML = has ? (st ? '<span class="bm-part bm-syn">' + (full ? st : st.replace(/^合成\s*/, '<i class="rbm-l">合</i>')) + "</span>" : "") +
        (rpm.points ? '<span class="bm-part bm-pts">' + (full ? "合計 " : "") + rpm.points + "点</span>" : "") +
        (rpm.invest > 0 ? '<span class="bm-part bm-inv">' + (full ? "投資 " : '<i class="rbm-l">投</i>') + fmtYen(rpm.invest) + "</span>" : "") : "";
      bMeta.classList.remove("has-synth");
      bMeta.classList.toggle("hidden", !has);
      return;
    }
    if (st && has) {
      bMeta.innerHTML = metaPartsHtml(rpm.points, st, rpm.invest);
    } else {
      bMeta.textContent = has
        ? (rpm.points ? "合計 " + rpm.points + "点" : "") +
          (rpm.invest > 0 ? (rpm.points ? "　" : "") + "投資 " + fmtYen(rpm.invest) : "")
        : "";
    }
    bMeta.classList.toggle("has-synth", !!(st && has));
    bMeta.classList.toggle("hidden", !has);
  }
  /** 30秒ごと：画面に出ている（90秒以内に描画要求のあった）3連単レースを場ごとにまとめて取る。最終オッズは取り直さない */
  function pollOdds() {
    if (!ODDS) return;
    // 時刻表（場名→場コード）がまだ無い＝起動直後。空振りで30秒待たせない（9/25 Naoto「OBSだけ出るのが遅い」の原因）。
    // 時刻表が届いた時点でも loadTimetable から呼ぶ
    if (!timetable) return;
    if (POLLGUARD && Date.now() < oddsSlowUntil) return; // 🆕10/27 GASが遅い間は間を空ける
    // 🐞9/27「②に切り替えても倍率が出ない」の真因＝ここで oddsWant まで消していた。読み込み直後は oddsDate が "" なので、
    //   時刻表が届いた最初の取得で「日付が変わった」扱いになり、先に描画で登録した「取りたいレース」を全部捨てていた
    //   →以後は誰かが入力して描き直すまで一度も取りに行かない（公開の自動読み直しのたびに起きうる）。
    //   消すのは前日のオッズだけ。取りたいレースは描画の通し番号（oddsSeq）で自然に入れ替わる
    if (timetable.date && timetable.date !== oddsDate) { if (oddsDate) oddsData = {}; oddsDate = timetable.date; }
    var now = Date.now(), byJo = {};
    Object.keys(oddsWant).forEach(function (k) {
      if (oddsWant[k] < oddsSeq) { delete oddsWant[k]; return; } // 最新の描画に出ていない＝画面から消えた
      if (oddsBusy(k, now) || (oddsData[k] && oddsData[k].fin)) return;
      var p = k.split("|"), jo = joCodeOf(p[0]);
      if (!jo || !+p[1]) return;
      (byJo[jo] = byJo[jo] || { name: p[0], races: [] }).races.push(+p[1]);
    });
    Object.keys(byJo).forEach(function (jo) {
      var g = byJo[jo];
      var sentAt = now;
      g.races.forEach(function (r) { oddsPending[g.name + "|" + r] = sentAt; });
      window.Sync.fetchOdds(jo, g.races, DROP ? DROPMIN : 0).then(function (res) {
        oddsSlowCheck(sentAt);
        var changed = false;
        g.races.forEach(function (r) {
          var k = g.name + "|" + r, d = res[r];
          if (oddsPending[k] === sentAt) delete oddsPending[k]; // 時間切れ後に送り直した分の印は消さない
          if (d && d.o && JSON.stringify(d.o) !== JSON.stringify((oddsData[k] || {}).o)) changed = true;
          if (d && d.b && !(oddsData[k] || {}).b) changed = true; // #75 起点が届いた
          // 最終に変わった瞬間（§35）＝このページで最終前の値を見ていたレースだけ光らせる（読み直し直後から最終なら金色だけ）
          if (d && d.o && d.fin && oddsData[k] && !oddsData[k].fin) { odFinAt[k] = Date.now(); changed = true; }
          if (d && d.o) oddsData[k] = d;
        });
        if (changed) renderPreds();
        if (changed && SOLOODDS && (SCENE === "race" || (SCENE === "tenkai" && TKSOLO))) renderStartList(); // 🧪10/4 1人配信の空きワイプの人気順も新しいオッズで（③は &tksolo=1）
      }).catch(function () {
        oddsSlowCheck(sentAt);
        g.races.forEach(function (r) { var k = g.name + "|" + r; if (oddsPending[k] === sentAt) delete oddsPending[k]; });
      });
    });
  }
  /* #75 全レースの発走◯分前に1回だけオッズを取りに行く＝GAS がそれを起点として覚える（配信者がそのレースを画面に出していなくても） */
  var dropAsked = {}, dropAskDate = "";
  function dropPrefetch() {
    if (!DROP || !ODDS || !timetable || !window.Sync || !window.Sync.fetchOdds) return;
    if (timetable.date !== dropAskDate) { dropAsked = {}; dropAskDate = timetable.date; }
    var now = nowSec(), byJo = {}, nameOf = {};
    (timetable.venues || []).forEach(function (tv) {
      if (!tv.joCode) return;
      nameOf[tv.joCode] = tv.name;
      (tv.races || []).forEach(function (r) {
        var st = timeToSec(r.start), k = tv.name + "|" + r.no;
        if (st === null || dropAsked[k] === "ok" || (oddsData[k] && oddsData[k].b)) return;
        var t = st - DROPMIN * 60;
        if (now < t || now > t + DROP_GRACE - 10) return;
        if (dropAsked[k] && now - dropAsked[k] < 30) return; // 取れるまで30秒おきに（受付の2分のあいだ・1回の失敗で「記録なし」にしない）
        dropAsked[k] = now;
        (byJo[tv.joCode] = byJo[tv.joCode] || []).push(r.no);
      });
    });
    Object.keys(byJo).forEach(function (jo) {
      for (var i = 0; i < byJo[jo].length; i += 4) window.Sync.fetchOdds(jo, byJo[jo].slice(i, i + 4), DROPMIN).then(function (res) {
        Object.keys(res || {}).forEach(function (no) { if (res[no] && res[no].b) dropAsked[nameOf[jo] + "|" + no] = "ok"; });
      }).catch(function () {});
    });
  }
  if (DROP) setInterval(dropPrefetch, 15000);
  /** 🆕10/27 返事に10秒より長くかかった＝GASが混んでいる→かかった時間だけ次のオッズ取得を空ける */
  function oddsSlowCheck(sentAt) {
    var took = Date.now() - sentAt;
    if (POLLGUARD && took > 10000) oddsSlowUntil = Math.max(oddsSlowUntil, Date.now() + took);
  }
  // 検証用（&debug=1 のときだけ）＝そのレースのオッズを「今この瞬間に確定した」扱いにする（確定演出の撮影用）
  // 検証用（&debug=1）＝そのレースの倍率を全部 factor 倍にする（オッズの上下・カウントの撮影用）
  if (DEBUG) window.__odBump = function (k, factor) {
    var d = oddsData[k];
    if (!d) return "no odds for " + k;
    var o = {};
    Object.keys(d.o).forEach(function (c) { o[c] = Math.round(d.o[c] * factor * 10) / 10; });
    oddsData[k] = Object.assign({}, d, { o: o }); renderPreds(); return "ok";
  };
  // 検証用（&debug=1）＝オッズ取得の内部状態（9/27「②で倍率が出ない」の調査用）
  if (DEBUG) window.__odState = function () {
    return { want: oddsWant, seq: oddsSeq, pending: oddsPending, data: Object.keys(oddsData), tt: !!timetable, ttDate: timetable && timetable.date, oddsDate: oddsDate, kick: !!oddsKick };
  };
  if (DEBUG) window.__odFin = function (k) {
    if (!oddsData[k]) return "no odds for " + k;
    oddsData[k].fin = true; odFinAt[k] = Date.now(); renderPreds(); return "ok";
  };
  var TYPING_RE = /^[\s0-9０-９\-－ー=＝→>＞]+$/;
  var TRAIL_SEP_RE = /[\-－ー=＝→>＞]\s*$/;
  function isTypingLine(l) { return !l.ok && !l.cut && TYPING_RE.test(l.raw || "") && /[0-9０-９]/.test(l.raw || ""); }
  /* noOdds=true＝倍率・合成を出さない（②のNEXT枠＝182pxに入らない・9/25 Naoto） */
  function raceBuyHtml(rc, k, small, noMeta, keepAll, noOdds) { return by65Tag(raceBuyHtml0(rc, k, small, noMeta, keepAll, noOdds), rc, k); }
  function raceBuyHtml0(rc, k, small, noMeta, keepAll, noOdds) {
    var rp = rc && k ? window.Derive.resolvePred(state, k, rc.id) : null;
    // 表示する行＝成立した買目＋書きかけ（チップで描く）。メモ＝それ以外の不成立行（書きかけは除く）
    var okLines = rp ? rp.parsed.lines.filter(function (l) { return (l.ok && !l.allDup) || isTypingLine(l); }) : [];
    var memos = rp ? rp.parsed.lines.filter(function (l) { return !l.ok && !isTypingLine(l) && l.memo; })
      .map(function (l) { return l.memo; }) : [];
    /* 11/26 Naoto 切り目の言葉（コンソールのボタン＝「切り目なしです！」「切り目あります！」「切り目N点です！」）は買目を出す前に切り目の情報だけ先に出すためのもの
       ＝買目（書きかけを含む・切り目の行は数えない）が1行でも入ったら出さない。&cutnonehide=0 で旧（出しっぱなし） */
    if (okLines.some(function (l) { return !l.cut; }) && params.get("cutnonehide") !== "0") memos = memos.filter(function (m) { return !/^\s*切り?目?\s*(なし|無し|あり|有り|\d+\s*点)/.test(m); });
    var ore = rp && rp.entry.oreTachi ? rp.entry.oreTachi : "";
    // 合計・投資の行：買い目が無くても投資額が入っていれば表示する（メモだけの運用対応・8/6）
    var metaLine = "";
    if (!noMeta && rp && (rp.points || rp.invest > 0)) {
      // 合計と投資はパーツ化：トーク・②メインは1行（gapで従来どおり）・サブは縦2行（8/6 FB15）
      var st0 = noOdds ? "" : synthText(k, rp); // 合成オッズ（§13）＝投資の上・右寄せ（9/25 Naoto）
      // bm-total＝①の2〜3場表示で区画の右下へ寄せる目印（TMETA・CSS body.tmeta-on）
      metaLine = '<div class="buy-meta bm-total' + (st0 ? " has-synth" : "") + '">' +
        metaPartsHtml(rp.points, st0, rp.invest) + "</div>";
    }
    // 的中買目の車番強調（8/10 FB119）＝このレース×この配信者に有効な的中があれば、
    // 該当する行（式別＋組合せ一致）にだけ当たり組合せを渡してチップを光らせる
    // ⚠️8/27 FB148＝的中は同時に複数立ち得る（同着で並びが2通り／複数式別）。
    // 「最初の1件だけ」を光らせると、両方持っていても片方しか光らない
    var glows = rc && k ? glowsFor(k, rc.id) : [];
    var oreGlow = [];
    glows.forEach(function (g) { if (g.type === "俺たち目") oreGlow.push(g.combo); });
    var kb = KABURI && rc && k ? kaburiOf(k, rc) : null; // §138
    // 俺たち目の右にもオッズ（9/25 Naoto）。俺たち目は「126」＝1-2-6 の記法補正を通してから組を出す
    var oreOdds = ore && !noOdds ? oddsHtml(k, window.Keirin.parseLine(window.Keirin.oreNormalize(ore), "3連単"), small) : "";
    // ②レース観戦（RB2）は札の文字を「俺」だけに（9/25 Naoto・狭い②だけ。①③は「俺たち目」のまま＝言葉を覚えてもらう）
    return (ore ? '<div class="ore-row"><span class="ore-label">' + (RB2 && SCENE === "race" ? "俺" : "俺たち目") + "</span>" + lineChips(ore, small, oreGlow, true) + oreOdds + "</div>" : "") +
      okLines.map(function (l) {
        // 切り目行（8/10 FB122・C案）＝グレー帯＋「切り目」バッジ（幅不足の行はfitCutLabelsが「切」へ短縮）。
        // チップは通常色のまま・的中強調の対象外（そもそも的中しない）
        if (l.cut) {
          // ②レース観戦（RB2）は常に「切」（9/29 Naoto「枠が狭いから切だけに」・俺たち目→「俺」と同じ扱い）＝.cut-short は fitCutLabels が「切り目」に戻さない
          var cutShort = RB2 && SCENE === "race";
          return '<div class="pred-line chips cut-line"><span class="pl-cut' + (small ? " sm" : "") + (cutShort ? " cut-short" : "") + '">' + (cutShort ? "切" : "切り目") + "</span>" +
            lineChips(/全/.test(l.rawRest || "") ? l.rawRest : (l.disp || l.rawRest || l.raw), small) + "</div>";
        }
        // §129 行の全部が欠車絡み（「2-7-1」で2番が欠車）＝切り目と同じグレー帯に「欠車」の札・0点（.cut-short＝fitCutLabels が「切り目」に書き換えない）
        if (l.ok && l.absentAll) {
          return '<div class="pred-line chips cut-line abs-line"><span class="pl-cut pl-abs cut-short' + (small ? " sm" : "") + '">欠車</span>' +
            lineChips(l.disp || String(l.raw).trim(), small) + "</div>";
        }
        if (!l.ok) return '<div class="pred-line chips">' + lineChips(String(l.raw).trim(), small) + "</div>"; // 書きかけ
        var g = [];
        glows.forEach(function (gl) {
          // 俺たち目の的中＝FB53の重複排除でhitsは俺たち目名義だけになるが、同じ目を持つ
          // 買目行も同じように光らせる（8/11 FB127・Naoto「普通の買目の方も同じように強調して」）
          if (gl.type !== l.type && gl.type !== "俺たち目") return;
          l.combos.forEach(function (c) {
            if (window.Keirin.comboLabel(l.type, c) === gl.comboLabel) g.push(gl.combo);
          });
        });
        var kc = [];
        if (kb) l.combos.forEach(function (c) { if (kb.set[l.type + "|" + window.Keirin.comboLabel(l.type, c)]) kc.push(c); });
        var kbAttr = kc.length ? ' style="--kbc:' + kb.col + '"' : "";
        var src = (keepAll && !l.dupCount && /全/.test(l.raw)) ? l.raw : (l.disp || l.raw);
        if (!l.dupCount && TRAIL_SEP_RE.test(l.raw || "")) src = String(l.raw).trim(); // 末尾が区切り＝打ちかけの形のまま
        var oh = noOdds ? "" : oddsHtml(k, l, small);
        // ODDS2（①③）＝幅のある倍率の行は .pl-2row（まず1段・入りきらなければ fitPredLines が .stack で下の段へ）
        if (ODDS2 && oh && oh.indexOf("〜") > 0) {
          return '<div class="pred-line pl-2row"' + kbAttr + '><span class="pl-chips chips">' + lineChips(src, small, g, false, kc) + "</span>" + oh + "</div>";
        }
        return '<div class="pred-line chips"' + kbAttr + '>' + lineChips(src, small, g, false, kc) + oh + "</div>";
      }).join("") +
      (memos.length ? '<div class="buy-meta">' + esc(memos.join("　")) + "</div>" : "") +
      metaLine;
  }

  /* §138（10/16 Naoto）2人が同じレースを予想しているとき、かぶった買目を見せる（10/16 Naoto「札はいらない・合計も的中演出も不要」＝チップの光だけ・&kaburi=0 で出さない）。
     かぶり＝同じ券種・同じ組（comboLabel）。相手＝席にいるもう1人。切り目・欠車だけの行・俺たち目は数えない */
  // 🔄10/16 夜 Naoto「目がちかちかする・バッジが小さいとハイフンやオッズと被って見づらい」＝既定OFF（&kaburi=1 で出す）
  var KABURI = params.get("kaburi") === "1";
  function kaburiOf(k, rc) {
    var seats = seatMap(), other = seats.a && seats.a.id === rc.id ? seats.b : (seats.b && seats.b.id === rc.id ? seats.a : null);
    if (!other) return null;
    var rp2 = window.Derive.resolvePred(state, k, other.id);
    if (!rp2) return null;
    var set = {}, n = 0;
    rp2.parsed.lines.forEach(function (l) {
      if (!l.ok || l.cut || l.absentAll || l.allDup || !l.combos) return;
      l.combos.forEach(function (c) { set[l.type + "|" + window.Keirin.comboLabel(l.type, c)] = 1; n++; });
    });
    return n ? { set: set, col: window.Derive.colorOf(other.color) || "#888" } : null;
  }
  /** 予想帯ヘッダーのはみ出し防止（8/6 FB）：投資/回収の金額とnoteバッジを段階的に縮小して1行に収める */
  function fitBandHead(headEl) {
    // §133追補（10/14 Naoto）②ワイプの上の帯＝ワイプが広いとき（NEXT枠なし・532px）だけ字を大きく（.wide）。隠れている間は測れないので前の判定のまま
    if (headEl.classList.contains("winv")) winvPlace(headEl); // §133追補4 位置と幅を合わせてから測る（旧＝ワイプの幅で .wide を切り替え）
    var inv = headEl.querySelector(".band-inv");
    var badge = headEl.querySelector(".note-badge");
    var race = headEl.querySelector(".bh-race"); // RB2（②）＝見出しに移したレース名も一緒に縮める
    [inv, badge, race].forEach(function (el) { if (el) el.style.fontSize = ""; });
    // 🔥note の札は、字を縮める前に「note」を落として🔥だけにする（9/26 Naoto「スペースがなければ炎だけでいいので大きく」）
    if (race) {
      race.classList.remove("fire-only");
      if (headEl.scrollWidth > headEl.clientWidth + 1 && race.querySelector(".bhn-t")) race.classList.add("fire-only");
    }
    // §161 はみ出しの判定に「投資・回収の右端が右の余白（padding）の内側か」も足す＝scrollWidth は余白に食い込んだ分を数えない
    //（20px の余白へ7px食い込んでも縮まず、回収額が帯の右端にかかって見えた）。②ワイプの上の帯（.winv）は今のまま
    var padIn = BHGAP && inv && (BHWINV || !headEl.classList.contains("winv"));
    var over = function () {
      if (headEl.scrollWidth > headEl.clientWidth + 1) return true;
      if (!padIn) return false;
      return inv.getBoundingClientRect().right > headEl.getBoundingClientRect().right - (parseFloat(getComputedStyle(headEl).paddingRight) || 0) + 1;
    };
    var guard = 0;
    while (over() && guard < 8) {
      var shrunk = false;
      [inv, badge, race].forEach(function (el) {
        if (!el) return;
        var cur = parseFloat(getComputedStyle(el).fontSize);
        if (cur > 11) { el.style.fontSize = (cur - 2) + "px"; shrunk = true; }
      });
      if (!shrunk) break;
      guard++;
    }
  }

  /** 切り目バッジの文言フィット（8/10 FB122・Naoto「基本は切り目・横が長すぎるときは切」）＝
      行が枠幅に入らない時だけ「切」へ短縮してから、残りは既存の縮小フィットに任せる */
  function fitCutLabels(scope) {
    if (!scope) return;
    scope.querySelectorAll(".pred-line.cut-line .pl-cut").forEach(function (b) {
      if (b.classList.contains("cut-short")) return; // ②は常に「切」（raceBuyHtml）
      if (b.textContent !== "切り目") b.textContent = "切り目";
      var line = b.closest(".pred-line");
      var parent = line && line.parentElement;
      if (!parent) return;
      var cs = getComputedStyle(parent);
      var avail = parent.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      if (avail > 0 && line.scrollWidth > avail) b.textContent = "切";
    });
  }

  /** 買い目行のはみ出し自動縮小（8/6）：折り返す代わりに、枠幅に収まる倍率へスケールする */
  function fitPredLines(scope) {
    if (!scope) return;
    fitCutLabels(scope); // 先にバッジ文言を確定させてから幅を測る（FB122）
    scope.querySelectorAll(".pred-line.chips, .pred-line.pl-2row").forEach(function (el) { // pl-2row＝ODDS2の行
      el.style.transform = "";
      var parent = el.parentElement;
      if (!parent) return;
      var cs = getComputedStyle(parent);
      var avail = parent.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      // ODDS2：まず1段で測り、入りきらないときだけ倍率を下の段へ（.stack）→測り直す
      if (el.classList.contains("pl-2row")) {
        el.classList.remove("stack");
        if (avail > 0 && el.scrollWidth > avail && !NOSTACK) el.classList.add("stack"); // 11/26 ①は下の段へ回さない
      }
      var w = el.scrollWidth;
      if (w > avail && avail > 0) {
        el.style.transform = "scale(" + Math.max(0.4, avail / w) + ")";
        el.style.transformOrigin = "left center";
      }
    });
  }

  /** トーク帯の再フィット一括（8/6 FB32）：描画直後は高さ確定前に測って縮小が発動しないことがある
      （見切れ残り事故2件の恒久対策）→renderPreds直後のrAF/300ms再測定＋毎秒の巡回で自己修復する */
  function fitTalkBands() {
    ["tband-pred-a", "tband-pred-b"].forEach(function (id) {
      var band = $(id);
      if (band) { fitPredLines(band); fitRaceCols(band); }
    });
  }

  /** ②サブ予想の行フィット（8/6 FB14）：買い目・俺たち目・合計行を折り返さず幅ぴったりに縮める */
  /** 🧪&subv=col：車番と区切りだけの行を「着順の列」に組み替える（区切りで分けた塊ごとに縦に積む）。
      BOX・全・式別つきなど、それ以外を含む行は触らない（横並びのまま） */
  function subColumns(scope) {
    scope.querySelectorAll(".pred-line.chips").forEach(function (ln) {
      if (ln.classList.contains("cut-line")) return;
      var kids = Array.prototype.slice.call(ln.children);
      if (!kids.length || !kids.some(function (k) { return k.classList.contains("pl-sep"); })) return;
      if (!kids.every(function (k) { return k.classList.contains("car") || k.classList.contains("pl-sep"); })) return;
      var cols = [[]];
      kids.forEach(function (k) { if (k.classList.contains("pl-sep")) cols.push([]); else cols[cols.length - 1].push(k); });
      ln.innerHTML = "";
      ln.classList.add("sc-row");
      cols.forEach(function (c) {
        var d = document.createElement("span");
        d.className = "sc-col";
        c.forEach(function (k) { d.appendChild(k); });
        ln.appendChild(d);
      });
    });
  }
  /** 🧪&subv=：1行に詰める（9/26 Naoto）＝note予想は札の右に🔥だけ／合計・投資は「計5点 投¥5,000」の1行 */
  function subPolish(scope) {
    scope.querySelectorAll(".note-tag").forEach(function (e) { e.innerHTML = '<span class="nt-fire">🔥</span>'; });
    // グレードは「GⅢ」→「Ⅲ」（9/26 Naoto「幅が狭くて字が小さくなる」）。GPはそのまま
    scope.querySelectorAll(".grade-badge").forEach(function (e) { e.textContent = e.textContent.replace(/^G(?=[ⅠⅡⅢ])/, ""); });
    var pts = scope.querySelector(".bm-pts"), inv = scope.querySelector(".bm-inv");
    if (pts) pts.textContent = pts.textContent.replace(/^合計\s*/, "計");
    if (inv) inv.textContent = inv.textContent.replace(/^投資\s*/, "投");
  }
  /** 🧪&subv=tight：車番と区切りだけの行を「塊＋直後の区切り」の単位（.sg）に分ける＝折り返すなら区切りの後ろで */
  function subGroups(scope) {
    var n = 0;
    scope.querySelectorAll(".pred-line.chips").forEach(function (ln) {
      ln.classList.toggle("sg-alt", n++ % 2 === 1); // 買目ごとの縞＝折り返した2段目が別の買目に見えないように
      if (ln.classList.contains("cut-line")) return;
      var kids = Array.prototype.slice.call(ln.children);
      if (!kids.length || !kids.every(function (k) { return k.classList.contains("car") || k.classList.contains("pl-sep"); })) return;
      ln.innerHTML = "";
      var g = null;
      kids.forEach(function (k) {
        if (!g) { g = document.createElement("span"); g.className = "sg"; ln.appendChild(g); }
        g.appendChild(k);
        if (k.classList.contains("pl-sep")) g = null;
      });
    });
  }
  /** 🧪&subv=：車番の大きさ（--cz）を枠に収まる最大まで上げる（全行同じ大きさ）。
      tight＝28pxでも1行に入らない長い行（1-23-45678 等）だけ区切りの後ろで折り返してよい＝その行のせいで全体を小さくしない */
  // 9/26 Naoto「2マスで改行しているのがある・デフォルトはそこまで大きくなくていい」＝上限40px／折り返す行は2段まで
  var SUB_WRAP_CZ = 28, SUB_MAX_CZ = 40, SUB_WRAP_ROWS = 2;
  /* §156（10/17 Naoto「投資額とか点数が見切れてます」）NEXT枠の買目が多い（俺たち目＋11行など）と、車番18pxまで縮めても入らず、
     最後の買目と一番下の合計・投資（計○点 投¥○）が枠の外へ押し出されていた（行と行の間には最低限の空きがあるので、
     車番を小さくし続けても14行などは入らない）。→ 1列で18px以上にできないときは、買目を2列（書いた順に左の列→右の列）に
     分けた形も試し、1列で入らないとき・車番が3px以上大きくなるときだけ2列にする。どちらも入らないときは10pxまで縮める。
     少ない日は今までどおり（1列で18px以上なら2列は試さない）。&nx2col=0 で2列を試さない・&nxmin=18 で旧の下限 */
  var SUB_MIN_CZ = +(params.get("nxmin") || 10), SUB_2COL_BELOW = 18, NX2COL = params.get("nx2col") !== "0";
  var NXBMOFF = params.get("nxbmoff") !== "0"; // §156改 多いときは合計欄を出さない
  function fitSubGrow(scope) {
    var cs = getComputedStyle(scope);
    var avail = scope.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    subUnwrap2(scope);
    var lines = Array.prototype.slice.call(scope.querySelectorAll(".pred-line, .ore-row"));
    var bm = scope.querySelector(":scope > .bm-total");
    if (bm) bm.classList.remove("nx-bm-off");
    var r1 = subTryFit(scope, lines, avail);
    /* §156改（10/17 Naoto「こんなに小さくなるなら投資額と点数は表示しないで枠確保」）＝1列で18px以上にできないときは
       合計・投資（計○点 投¥○）を出さず、その場所も買目に使う（その日の投資・回収は上の帯§133に出ている）。&nxbmoff=0 で出したまま縮める */
    if (NXBMOFF && bm && (!r1.ok || r1.cz < SUB_2COL_BELOW)) {
      bm.classList.add("nx-bm-off");
      r1 = subTryFit(scope, lines, avail);
    }
    var preds = Array.prototype.slice.call(scope.querySelectorAll(":scope > .pred-line"));
    if (NX2COL && SUBV === "tight" && (!r1.ok || r1.cz < SUB_2COL_BELOW) && preds.length >= 4) {
      var box = subWrap2(scope, preds);
      var colW = (avail - SUB_2COL_GAP) / 2;
      var r2 = subTryFit(scope, lines, colW);
      // 2列は1列で入らないとき、または車番が3px以上大きくなるときだけ（幅170pxの枠を2つに割ると1列あたり約77px＝
      // 長い買目が折れて縞が増える割に大きくならないことが多い・11行で1列13px／2列14px だった）
      if ((r2.ok && !r1.ok) || (r2.ok && r2.cz >= r1.cz + 3)) { r1 = r2; }
      else { subUnwrap2(scope); r1 = subTryFit(scope, lines, avail); }
      void box;
    }
    r1.long.forEach(subAlignRight);
    subWrapMark(lines); // §149 背景は行間の計算より前に付ける（padding は変わらないが念のため順番を固定）
    if (!scope.querySelector(":scope > .nx-2col")) subSpread(scope, lines, r1.cz); // 2列のときは行の間を広げない（もう余りがない）
  }
  /** 車番の大きさ（--cz）を、幅 avail・枠の高さに入る最大まで上げる。戻り値 {cz, ok, long} */
  function subTryFit(scope, lines, avail) {
    lines.forEach(function (l) {
      l.classList.remove("sg-wrap");
      Array.prototype.forEach.call(l.querySelectorAll(".sg"), function (g) { g.style.marginLeft = ""; });
    });
    var long = [];
    if (SUBV === "tight") {
      scope.style.setProperty("--cz", SUB_WRAP_CZ + "px");
      long = lines.filter(function (l) { return l.querySelector(".sg") && l.scrollWidth > avail + 1; });
      long.forEach(function (l) { l.classList.add("sg-wrap"); });
    }
    var ok = false;
    for (var cz = SUB_MAX_CZ; cz >= SUB_MIN_CZ; cz--) {
      scope.style.setProperty("--cz", cz + "px");
      ok = scope.scrollHeight <= scope.clientHeight + 1;
      for (var i = 0; ok && i < lines.length; i++) if (lines[i].scrollWidth > avail + 1) ok = false;
      // 折り返す行は2段まで（大きくしすぎて「23-／23-／156／7」と細かく折れていた）
      for (var j = 0; ok && j < long.length; j++) {
        if (subRows(long[j]) > SUB_WRAP_ROWS) { ok = false; break; }
        // 折るなら1段目をできるだけ埋める＝最後の塊（3着）の前だけで折る（9/26 Naoto「15-／15-24 は2マスで改行？」＝
        // 40pxだと1段目に「15-15-」が入らず「15-」だけで折れて2段＝合格になっていた）。28px未満まで縮めても無理な行はあきらめる
        var gs = long[j].querySelectorAll(":scope > .sg").length;
        if (gs >= 3 && cz >= SUB_WRAP_CZ && subFirstRowGroups(long[j]) < gs - 1) { ok = false; break; }
      }
      if (ok) break;
    }
    if (!ok) { cz = SUB_MIN_CZ; scope.style.setProperty("--cz", cz + "px"); }
    return { cz: cz, ok: ok, long: long };
  }
  /** §156 買目を2列の箱へ（書いた順に左の列を上から→右の列）。俺たち目・場名の札・合計欄は箱の外のまま */
  var SUB_2COL_GAP = 8;
  function subWrap2(scope, preds) {
    var box = document.createElement("div");
    box.className = "nx-2col";
    box.style.setProperty("--nxr", String(Math.ceil(preds.length / 2)));
    preds[0].parentNode.insertBefore(box, preds[0]);
    preds.forEach(function (l) { box.appendChild(l); });
    return box;
  }
  function subUnwrap2(scope) {
    var box = scope.querySelector(":scope > .nx-2col");
    if (!box) return;
    while (box.firstChild) scope.insertBefore(box.firstChild, box);
    box.parentNode.removeChild(box);
  }
  /* §147（10/16 Naoto「NEXT枠は縦にスペースがある＝買目の行と行の間をもう少し広げて・1つの買目の折り返しは詰めたまま」）
     ＝縦の余り（最後の行の下〜合計欄の上）を、買目どうしの間（2行目以降の上）に均等に配る。1間あたり上限＝チップの半分。
     折り返しの段の間（.sg-wrap の row-gap）は触らない。&nxgap=0 で旧 */
  var NXGAP = params.get("nxgap") !== "0";
  if (NXGAP) document.documentElement.classList.add("nxgap"); // 行の間が空く＝買目ごとのグレーの縞は消す（10/16 Naoto）
  function subSpread(scope, lines, cz) {
    lines.forEach(function (l) { l.style.marginTop = ""; });
    if (!NXGAP || lines.length < 2) return;
    var last = lines[lines.length - 1], bm = scope.querySelector(":scope > .bm-total");
    var sr = scope.getBoundingClientRect(), lr = last.getBoundingClientRect();
    var floor = bm && !bm.classList.contains("hidden") && bm.offsetHeight ? bm.getBoundingClientRect().top - 6
      : sr.bottom - (parseFloat(getComputedStyle(scope).paddingBottom) || 0);
    var free = floor - lr.bottom;
    if (free <= 2) return;
    var each = Math.min(free / (lines.length - 1), (cz || 28) * 0.5);
    lines.forEach(function (l, i) { if (i) l.style.marginTop = each.toFixed(1) + "px"; });
  }
  /* §149（10/16 Naoto「NEXT枠で改行している買目だけ、ひとまとまりと分かるように背景グレー」）＝実際に2段以上に折れている買目だけ .nx-wrapped。&nxwrapbg=0 で出さない */
  var NXWRAPBG = params.get("nxwrapbg") !== "0";
  function subWrapMark(lines) {
    lines.forEach(function (l) { l.classList.toggle("nx-wrapped", NXWRAPBG && l.classList.contains("sg-wrap") && subRows(l) > 1); });
  }
  /** 折り返した行の段数（車番バッジの縦位置の種類で数える） */
  function subRows(line) {
    var tops = {};
    Array.prototype.forEach.call(line.querySelectorAll(".car, .pl-all, .pl-box"), function (c) { tops[Math.round(c.offsetTop / 4)] = 1; });
    return Object.keys(tops).length || 1;
  }
  /** 折り返した行の1段目に入っている塊の数 */
  function subFirstRowGroups(line) {
    var gs = line.querySelectorAll(":scope > .sg"), n = 0;
    for (var i = 0; i < gs.length; i++) { if (Math.abs(gs[i].offsetTop - gs[0].offsetTop) <= 2) n++; else break; }
    return n;
  }
  /** 折り返した2段目以降は右寄せ（9/26 Naoto）＝各段の先頭の塊に margin-left:auto（折り返し位置は変わらない） */
  function subAlignRight(line) {
    var top0 = null;
    Array.prototype.forEach.call(line.querySelectorAll(":scope > .sg"), function (g) {
      if (top0 === null) { top0 = g.offsetTop; return; }
      if (g.offsetTop > top0 + 2) { g.style.marginLeft = "auto"; top0 = g.offsetTop; }
    });
  }
  function fitSubRows(scope) {
    if (!scope) return;
    fitCutLabels(scope); // ②サブ＝幅182pxで最タイト＝「切」への短縮を先に確定（FB122）
    var cs = getComputedStyle(scope);
    var avail = scope.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    scope.querySelectorAll(".pred-line, .ore-row, .buy-meta, .race-col-head").forEach(function (el) {
      el.style.transform = "";
      var w = el.scrollWidth;
      if (avail > 0 && w > avail + 1) {
        el.style.transform = "scale(" + Math.max(0.4, avail / w) + ")";
        // 合計/投資（bm-total）は右下寄せ（9/25）＝右下を基準に縮める（左基準だと右端から離れる）
        el.style.transformOrigin = el.classList.contains("bm-total") ? "right bottom" : "left center";
      }
    });
  }

  /** ②予想帯の必要サイズ測定（8/6 FB27）：⚠️column-wrapのflexはscrollWidth/Heightがあふれを報告しない
      ことがある（3列切れの実バグ）→子要素の実右端・下端座標で測る */
  function bandNeed(band) {
    var br = band.getBoundingClientRect();
    var cs = getComputedStyle(band);
    var padR = parseFloat(cs.paddingRight) || 0;
    var padB = parseFloat(cs.paddingBottom) || 0;
    var maxRight = br.left, maxBottom = br.top;
    for (var i = 0; i < band.children.length; i++) {
      var r = band.children[i].getBoundingClientRect();
      if (r.right > maxRight) maxRight = r.right;
      if (r.bottom > maxBottom) maxBottom = r.bottom;
    }
    return { need: maxRight - br.left, avail: br.width - padR,
             needH: maxBottom - br.top, availH: br.height - padB };
  }

  /** ②予想帯の横あふれ自動縮小（8/6 FB12）：サイズ段階を落としても収まらない時の最終手段 */
  function fitRaceBand(band) {
    if (!band) return;
    band.style.transform = "";
    if (band.clientWidth <= 0) return;
    var m = bandNeed(band);
    if (m.need > m.avail + 1) {
      band.style.transform = "scale(" + Math.max(0.35, m.avail / m.need) + ")";
      band.style.transformOrigin = "left top";
    }
  }

  /** ②予想帯のサイズ段階フィット一式（8/6 FB37）：常に特大→大→標準の順で試し「入る最大サイズ」を採用
      （行数からの決め打ちを廃止＝縦横を使い切る）。標準でもあふれる時だけ全体縮小。冪等＝毎秒巡回可。
      FB38：収まった後の余白は、折返し計算に影響しないtransform拡大で枠いっぱいまで使う（上限1.6倍） */
  function fitRaceBandFull(band) {
    var sizes = ["buy-xl", "buy-lg", ""];
    var fitted = false;
    for (var si = 0; si < sizes.length; si++) {
      band.classList.remove("buy-xl", "buy-lg");
      if (sizes[si]) band.classList.add(sizes[si]);
      fitPredLines(band);
      band.style.transform = "";
      var bm = bandNeed(band);
      if (bm.need <= bm.avail + 1) { fitted = true; break; }
    }
    if (!fitted) { fitRaceBand(band); }
    else {
      var m = bandNeed(band);
      var up = Math.min(m.avail / Math.max(1, m.need), m.availH / Math.max(1, m.needH));
      if (up > 1.02) {
        band.style.transform = "scale(" + Math.min(1.6, up).toFixed(3) + ")";
        band.style.transformOrigin = "left top";
      }
    }
    // 最終検証（8/6 FB50）：拡大縮小の適用後、実際の描画位置がパネル外に出ていないかを直接確認し、
    // はみ出しが消えるまで段階的に縮める＝測定と実描画の食い違いがどんな原因でも結果を保証する
    var cur = parseFloat((String(band.style.transform).match(/scale\(([\d.]+)\)/) || [])[1]) || 1;
    for (var guard = 0; guard < 8 && bandSticksOut(band); guard++) {
      cur = Math.max(0.35, cur * 0.9);
      band.style.transform = "scale(" + cur.toFixed(3) + ")";
      band.style.transformOrigin = "left top";
      if (cur <= 0.35) break;
    }
  }
  /** 帯の子要素が親パネルの外に描画されていないか（transform込みの実座標で判定・8/6 FB50） */
  function bandSticksOut(band) {
    var host = band.parentElement ? band.parentElement.getBoundingClientRect() : null;
    if (!host || host.width <= 0) return false;
    for (var i = 0; i < band.children.length; i++) {
      var r = band.children[i].getBoundingClientRect();
      if (r.right > host.right + 1 || r.bottom > host.bottom + 1) return true;
    }
    return false;
  }
  function fitRaceBands() {
    // ③レース展開の帯（kband-）も②と同じパッキングなので同じ自己修復に乗せる（8/12 Step3）
    ["band-pred-a", "band-pred-b", "kband-pred-a", "kband-pred-b"].forEach(function (id) {
      var band = $(id);
      if (!band || band.clientWidth <= 0) return;
      // §99 人気順の表は買目のパッキングに通さない（通すと表の縮尺が消え、次の描画で戻る＝「ポン」と大きさが変わっていた・9/29）
      if (band.classList.contains("rk-on")) { fitRankOdds(band); return; }
      // 非表示中にrenderPredsされた帯はパック未実施のまま残る（旧48px予約も廃止済み）→表示復帰を検知して自己修復
      if (band.firstChild && !band.querySelector(".rb-flow")) { packRaceBand(band); return; }
      fitRbScale(band);
      orePad(band); // #40
      rbmFit(band); // #48
    });
  }

  /** ②買い目の自前パッキング（8/6 FB51→FB58で厳密化）：行順を保った連続分割（最大5列）を総当たりし、
      「枠からはみ出さない・1行は折り返さない」の制約下で最も大きく拡大できる割り方を厳密に選ぶ。
      高さは全列とも帯の底まで使い（旧・全列一律の下48px予約は廃止）、右下固定の合計/投資とは
      列ごとの実座標で衝突判定＝右下に届く列だけが避ける。場Rラベル・メモ行には列幅の決定権を
      持たせない（チップ行より幅広なら行側を列幅へ縮小）。renderPredsのたびに再構成する */
  function packRaceBand(band) {
    var rbm = rbMetaMode(band) ? rbMetaPlace(band) : false; // 🧪§145 合計欄を左の列／上の1行へ（先に場所を取ってから買目を組む）
    var rows = Array.prototype.slice.call(band.children);
    if (!rows.length) return;
    var cs = getComputedStyle(band);
    var padL = parseFloat(cs.paddingLeft) || 0, padT = parseFloat(cs.paddingTop) || 0;
    var availW = band.clientWidth - padL - (parseFloat(cs.paddingRight) || 0);
    var availH = band.clientHeight - padT - (parseFloat(cs.paddingBottom) || 0);
    if (availW <= 0 || availH <= 0) return;
    // 測定は本番と同じ入れ物（rb-col）で行う＝親コンテナのalign-items差で行幅が狂わない
    var flow = document.createElement("div");
    flow.className = "rb-flow";
    var mcol = document.createElement("div");
    mcol.className = "rb-col";
    rows.forEach(function (el) { el.style.width = ""; el.style.transform = ""; mcol.appendChild(el); });
    flow.appendChild(mcol);
    band.innerHTML = "";
    band.appendChild(flow);
    var hs = rows.map(function (el) { return el.offsetHeight; });
    var ws = rows.map(function (el) { return el.offsetWidth; });
    // チップ行（俺たち目・買い目）だけが列幅を決める
    var hard = rows.map(function (el) {
      return el.classList.contains("ore-row") || el.classList.contains("pred-line");
    });
    var hasPred = false;
    hard.forEach(function (v) { if (v) hasPred = true; });
    var ROWGAP = 5, COLGAP = RB2 ? 14 : 40, MARGIN = 6; // gapはCSSの.rb-col/.rb-flowと一致させること（RB2＝②は列間を詰める・CSS .rb2 .rb-flow）
    var COLGAP_CSS = COLGAP, COLGAP_MAX = 40;
    /* 1人配信（9/26 Naoto「右下の合成・点数・投資と買目の大きさが合っていない・買目の間ももう少し離して」）＝帯が2人分の幅＝
       ①右下の合計欄も買目の倍率に合わせて大きく（上限1.5倍・下で2回目の探索）②列間は36〜72px（2人配信は14〜40px）。戻す＝&solorb=0 */
    var SOLO_RB = RB2 && SOLORB && band.closest(".race-band") &&
      document.body.classList.contains("seat-a-off") !== document.body.classList.contains("seat-b-off");
    if (SOLO_RB) { COLGAP = 36; COLGAP_MAX = 72; }
    // 右下の合計欄を買目の倍率に合わせて大きくする＝②の1人配信＋③（9/26 Naoto・③は予想帯の高さが②の約2倍＝2人配信でも買目が大きくなる）
    var META_RB = SOLO_RB || (RB2 && SCENE === "tenkai" && TKMETA && !!band.closest(".race-band"));
    var CAP = hasPred ? 3.0 : 1.5;           // ラベルだけの帯は控えめに留める
    // 右下固定の合計/投資：表示中なら帯コンテンツ原点からの左端・上端（renderPredsが先にmetaを確定させる前提）
    var metaL = Infinity, metaT = Infinity;
    var meta = band.parentElement && !rbm ? band.parentElement.querySelector(".band-meta") : null; // §145 合計欄を外へ出したら衝突判定は不要
    if (meta) meta.style.fontSize = ""; // 1人配信で大きくした分を毎回戻してから測る（席が2人に戻ったとき残らないように）
    function measureMeta() {
      metaL = Infinity; metaT = Infinity;
      if (meta && !meta.classList.contains("hidden")) {
        var br = band.getBoundingClientRect(), mr = meta.getBoundingClientRect();
        if (mr.width > 0) { metaL = mr.left - br.left - padL - MARGIN; metaT = mr.top - br.top - padT - MARGIN; }
      }
    }
    measureMeta();
    function colWidth(idx) {
      var w = 0, wAny = 0;
      idx.forEach(function (i) { if (ws[i] > wAny) wAny = ws[i]; if (hard[i] && ws[i] > w) w = ws[i]; });
      return w || wAny; // チップ行のない列（ラベルだけ等）は行の実幅
    }
    function evalCols(cols, gap) {
      if (gap == null) gap = COLGAP;
      var k = CAP, sumW = gap * (cols.length - 1), x = 0, i, j;
      var cw = [], ch = [];
      for (i = 0; i < cols.length; i++) {
        cw[i] = colWidth(cols[i]);
        var s = 0;
        for (j = 0; j < cols[i].length; j++) s += hs[cols[i][j]];
        ch[i] = s + ROWGAP * (cols[i].length - 1);
        sumW += cw[i];
      }
      if (sumW > 0) k = Math.min(k, availW / sumW);
      for (i = 0; i < cols.length; i++) {
        if (ch[i] > 0) k = Math.min(k, availH / ch[i]);
        var right = x + cw[i];
        // 合計/投資とは「横で手前に収まる」か「縦で上に収まる」のどちらかを満たせば重ならない
        if (right > 0 && ch[i] > 0) k = Math.min(k, Math.max(metaL / right, metaT / ch[i]));
        x = right + gap;
      }
      return k;
    }
    var best = null;
    var maxCols = Math.min(5, rows.length);
    /* 試す行の並び（seq）。通常＝書いた順だけ。
       🧪RB2（②・9/25 Naoto「書いた順でなくていいから全体の文字が大きくなるように」）＝買目行を長い順／短い順にも並べ替えて試す
       （長さの近い行が同じ列にまとまる＝列幅が短い行のすき間で太らない）。俺たち目は常に先頭（左上）・メモ等は常に最後。
       振り分けが決まったら各列の中は書いた順に戻す（1行足したときに他の行が飛び回りにくい） */
    var seqs = [rows.map(function (_, i) { return i; })];
    if (RB2) {
      var head = [], mid = [], tail = [];
      rows.forEach(function (el, i) {
        // ③は場名の札（.race-col-head）が帯の中にある（②は見出しへ移した）＝俺たち目より前の先頭に固定（9/26）
        if (el.classList.contains("race-col-head")) head.unshift(i);
        else if (el.classList.contains("ore-row")) head.push(i);
        else if (hard[i]) mid.push(i);
        else tail.push(i);
      });
      var byW = function (dir) {
        return head.concat(mid.slice().sort(function (a, b) { return dir * (ws[b] - ws[a]) || a - b; }), tail);
      };
      seqs.push(byW(1), byW(-1));
    }
    /* 1人配信で買目が2行以下なら縦に積む（9/26 Naoto「2行なら横じゃなくて縦の方が見やすい」）＝買目行を別々の列に分ける配置は候補から外す
       （帯が2人分の幅＝横に並べた方が倍率は上がるが、読みにくい）。俺たち目の列・メモ行は従来どおり。戻す＝&solov2=0 */
    var predIdx = [];
    rows.forEach(function (el, i) { if (el.classList.contains("pred-line")) predIdx.push(i); });
    /* §148（10/16 Naoto「1行2列と2行1列なら2行の方が見やすい・バッジが小さくなっても」）＝②の下の1行のときは2人配信でも買目2行は縦に積む。&rb2v=0 で旧 */
    var KEEP_PRED_COL = !(RB2H && SCENE === "race") && (SOLO_RB && SOLOV2 || (rbm && RBMETA === "bottom" && RB2V)) && predIdx.length === 2; // #39 ②は大きく入る方
    function predTogether(cols) {
      return cols.some(function (c) { return predIdx.every(function (i) { return c.indexOf(i) >= 0; }); });
    }
    /* 🧪§146（10/16 Naoto「バッジの大きさが変わらないなら左詰め」）＝②の下の1行のとき、いちばん大きい倍率の99%以上の組み方の中から
       左の列ほど行が多いもの（列ごとの行数を左から比べて大きい方）を選ぶ＝3行なら「左1・右2」でなく「左2・右1」。&rbleft=0 で旧 */
    var LEFTPACK = rbm && RBMETA === "bottom" && RBLEFT;
    function leftHeavier(a, b) {
      for (var i = 0; i < Math.max(a.length, b.length); i++) {
        var x = a[i] ? a[i].length : 0, y = b[i] ? b[i].length : 0;
        if (x !== y) return x > y;
      }
      return false;
    }
    function search() {
      var b = null, cands = [];
      seqs.forEach(function (seq) {
        (function rec(start, cols) {
          for (var end = start + 1; end <= seq.length; end++) {
            cols.push(seq.slice(start, end));
            if (end === seq.length) {
              if (KEEP_PRED_COL && !predTogether(cols)) { cols.pop(); continue; }
              var k = evalCols(cols);
              if (LEFTPACK) cands.push({ k: k, cols: cols.map(function (c) { return c.slice(); }) });
              if (!b || k > b.k + 1e-6) b = { k: k, cols: cols.map(function (c) { return c.slice(); }) };
            } else if (cols.length < maxCols) {
              rec(end, cols);
            }
            cols.pop();
          }
        })(0, []);
      });
      if (LEFTPACK && b) { // §146 99%以上の中で左詰め（同じ詰め方なら大きい方）
        var top = b;
        cands.forEach(function (c) {
          if (c.k < top.k * 0.99) return;
          if (leftHeavier(c.cols, b.cols) || (!leftHeavier(b.cols, c.cols) && c.k > b.k + 1e-6)) b = c;
        });
      }
      return b;
    }
    /* 🧪RB2＝右下の 合計・合成・投資 の形を2通り試して、買目が大きく入る方を採る（9/25 Naoto「バランスで選んで」）：
       2段（合成を投資の上に乗せる＝既定の has-synth）／1行（.m1）。同じ大きさなら2段を優先 */
    function choose() {
      if (RB2 && meta && meta.classList.contains("has-synth") && !meta.classList.contains("hidden")) {
        meta.classList.remove("m1"); measureMeta();
        var bStack = search();
        meta.classList.add("m1"); measureMeta();
        var bLine = search();
        if (bLine.k > bStack.k * 1.01) { best = bLine; }
        else { best = bStack; meta.classList.remove("m1"); measureMeta(); }
      } else {
        if (meta) meta.classList.remove("m1");
        best = search();
      }
    }
    choose();
    /* 1人配信＝合計欄を買目の倍率に合わせて大きくし（上限1.5倍）、その大きさで配置を測り直す。
       ⚠️買目優先：合計欄を大きくすると買目の場所が減る＝1.5倍から0.1刻みで下げ、買目の倍率が元の95%以上を保てる一番大きい倍率を採る
       （1.5倍固定だと買目が多い帯で買目が2〜3割小さくなった＝撮影で確認） */
    if (META_RB && meta && !meta.classList.contains("hidden") && best && best.k > 1.02) {
      var mBase = parseFloat(getComputedStyle(meta).fontSize) || 26;
      var k0 = best.k, keep = { best: best, m1: meta.classList.contains("m1") }, ok = false;
      /* ③は合計欄を買目のチップの8割の大きさまで（9/26・①の1場と同じ見え方＝チップ48px:合計欄38px）。
         ②の1人配信のルールだけだと、行が多くチップが小さい帯で合計欄の方が大きくなった（チップ28px・合計欄39px） */
      var msMax = 1.5;
      if (SCENE === "tenkai") {
        var car0 = band.querySelector(".pred-line .car");
        if (car0 && car0.offsetHeight) msMax = Math.min(msMax, TK_META_RATIO * car0.offsetHeight * k0 / mBase);
      }
      for (var ms = Math.min(msMax, k0); ms > 1.02; ms -= 0.1) {
        meta.style.fontSize = (mBase * ms).toFixed(1) + "px";
        choose();
        if (best.k >= k0 * 0.95) { ok = true; break; }
      }
      if (!ok) { // どの大きさでも買目が小さくなる＝合計欄は元の大きさ
        meta.style.fontSize = "";
        best = keep.best; meta.classList.toggle("m1", keep.m1); measureMeta();
      }
    }
    if (RB2) best.cols.forEach(function (c) { c.sort(function (a, b) { return a - b; }); }); // 列の中は書いた順
    /* RB2＝横が余っているときは列間を広げる（9/25夜 Naoto「1列目と2列目が近い・右にスペースあるならもう少し離して」）。
       最小14px（CSS .rb2 .rb-flow）〜最大40px（従来の②）の範囲で、倍率 best.k を1ミリも下げない一番広い列間を選ぶ
       ＝縦で頭打ちのとき（横が余る）だけ広がり、横で頭打ちのときは14pxのまま */
    var colGapUsed = COLGAP;
    if (RB2 && best.cols.length > 1) {
      for (var tg = COLGAP_MAX; tg > COLGAP; tg -= 2) {
        if (evalCols(best.cols, tg) >= best.k - 1e-6) { colGapUsed = tg; break; }
      }
    }
    if (colGapUsed !== COLGAP_CSS) flow.style.columnGap = colGapUsed + "px";
    // 診断フック（body.debug系と同趣旨・通常は不発）：パッキングの入力と採用解を記録
    if (window.__RB_DEBUG) window.__RB_DEBUG.push({ availW: availW, availH: availH, metaL: metaL, metaT: metaT,
      hs: hs, ws: ws, hard: hard, bestK: best.k, cols: best.cols });
    best.cols.forEach(function (idx) {
      var col = document.createElement("div");
      col.className = "rb-col";
      var cw = colWidth(idx);
      idx.forEach(function (i) {
        // ラベル・メモ行がチップ行より幅広なら列幅に縮めて格納（列を太らせない）。
        // ⚠️下限フロア禁止＝比率そのままで縮める（フロアがあると視覚幅が列幅を超えて隣列/合計枠へ
        // インクが滲出し、transform由来のためどの検査にも映らない＝FB58レビューで実証済み）
        if (!hard[i] && ws[i] > cw + 1) {
          rows[i].style.width = cw + "px";
          rows[i].style.transform = "scale(" + (cw / ws[i]).toFixed(3) + ")";
          rows[i].style.transformOrigin = "left center";
        }
        col.appendChild(rows[i]);
      });
      flow.appendChild(col);
    });
    flow.removeChild(mcol);
    var k2 = Math.max(0.35, best.k * (rbm && RBMETA === "bottom" ? 0.99 : 0.97)); // 3%マージン（丸め・フォント描画ゆらぎの吸収）／§145 下の1行は1%まで攻める（はみ出しは fitRbScale が実測で縮める）
    // オッズ更新のたびの伸び縮みを止める（keepScale）＝同じ並べ方なら6%未満の拡大は据え置き
    k2 = keepScale(band.id, k2, best.cols.map(function (c) { return c.join(","); }).join("/") + "|" + rows.length);
    if (k2 < 0.995 || k2 > 1.02) {
      flow.style.transform = "scale(" + k2.toFixed(3) + ")";
      flow.style.transformOrigin = "left top";
    }
    /* 🧪§145 下の1行（10/16 Naoto）＝横幅で頭打ちのとき縦が余る→余りを行の間に配って区切り線の近くまで使う。
       どの列も同じ行間にする（行数の違う列どうしでも行の高さがそろう） */
    if (rbm && RBMETA === "bottom") {
      var maxN = 0;
      best.cols.forEach(function (c) { if (c.length > maxN) maxN = c.length; });
      var room = availH / Math.max(k2, 0.35) - flow.offsetHeight; // offsetHeight は縮尺前の高さ
      /* §151（10/16 Naoto「上・1行目と2行目の間・2行目と下線の間が同じくらいに」）＝余りを 行数＋1 か所に均等に配る
         （上の空き＝flow の margin-top は縮尺の外なので k2 を掛ける）。&rbeven=0 で旧（行の間だけ） */
      if (RBEVEN && room > 1) {
        var ge = room * 0.98 / (maxN + 1);
        flow.style.marginTop = (ge * k2).toFixed(1) + "px";
        if (maxN > 1) Array.prototype.forEach.call(flow.children, function (c) { c.style.rowGap = (ROWGAP + ge).toFixed(1) + "px"; });
      } else if (maxN > 1 && room > 1) {
        var rg = ROWGAP + room * 0.98 / (maxN - 1);
        Array.prototype.forEach.call(flow.children, function (c) { c.style.rowGap = rg.toFixed(1) + "px"; });
      }
      /* §150（10/16 Naoto「1列（2行）だと右が空いて左寄りに見える＝左から少し空けて」）＝列が1つのときだけ、
         右の余りの半分（上限 RB1COL_PX）を左に空ける。&rb1col=0 で旧 */
      // 🔄10/16 夜 Naoto「3行（2列以上）でも右が空いていれば同じぐらい左を空けて・1行も同様」＝列の数を問わない
      if (RB1COL) {
        var freeW = availW - flow.offsetWidth * k2;
        // 10/16 Naoto「あと半バッジ分左に」→「1行も3行も2行と同じぐらい」＝バッジの大きさに関係なく固定の上限（2行のときの見た目＝約25px）
        var sh = Math.min(freeW / 2, RB1COL_PX);
        if (freeW > 8 && sh > 1) flow.style.marginLeft = sh.toFixed(1) + "px";
      }
    }
    /* ③の場名の札は①と同じく最大1.6倍まで（9/26）＝買目が1行だけだと帯ごと3倍になり札が巨大になった。
       札だけ元に戻す向きに縮める（場所は取ったまま＝下の買目の位置は変わらない） */
    if (SCENE === "tenkai" && k2 > LABEL_CAP) {
      rows.forEach(function (el) {
        if (!el.classList.contains("race-col-head")) return;
        var s0 = parseFloat((String(el.style.transform).match(/scale\(([\d.]+)\)/) || [])[1]) || 1;
        el.style.transform = "scale(" + (s0 * LABEL_CAP / k2).toFixed(3) + ")";
        el.style.transformOrigin = "left top";
      });
    }
    fitRbScale(band); // 実描画ベースの最終検証（はみ出し・合計/投資への重なりが残れば縮める）
    orePad(band); // #40
    rbmFit(band); // #48
  }
  /* 🐞9/29 Naoto「入力していなくても買目欄がぴくぴくする」＝リアルタイムオッズの文字数が変わる（「31」→「8.2」）たびに
     「枠いっぱいの倍率」を計算し直し、区画全体が 1.529⇄1.55倍 のように伸び縮みしていた（20〜30秒ごと）。
     ⇒ 余裕を持たせる：同じ中身（行の数・並べ方が同じ）で、今の倍率のまま入る（新しい倍率 ≧ 今）＋差が6%未満なら据え置き。
       入り切らなくなったとき（新しい倍率 < 今）はすぐ縮める・行を足した／消した等の大きな変化は今までどおり。戻す＝&fitkeep=0 */
  var FITKEEP = params.get("fitkeep") !== "0", FITKEEP_RATIO = 1.06, fitKeep = {};
  function keepScale(id, k, sig) {
    if (!FITKEEP || !id) return k;
    var p = fitKeep[id];
    if (p && p.sig === sig && k >= p.k && k < p.k * FITKEEP_RATIO) k = p.k;
    fitKeep[id] = { k: k, sig: sig };
    return k;
  }
  var LABEL_CAP = 1.6;
  var TK_META_RATIO = +(params.get("tkmr") || 0.8); // ③の合計欄の上限＝買目のチップの高さ×0.8（&tkmr= で調整）

  /** パッキング後の実描画検証（8/6 FB51→FB58）：パネル外へのはみ出しと、右下固定の合計/投資への
      列の重なりを実座標で検査し、残っていれば収まる倍率へ補正（縮小のみ）。毎秒巡回でも実行 */
  function fitRbScale(band) {
    var flow = band.querySelector(".rb-flow");
    if (!flow || !band.parentElement) return;
    var host = band.parentElement.getBoundingClientRect();
    if (host.width <= 0) return;
    var fr = flow.getBoundingClientRect();
    var overW = fr.right - (host.right - 8);
    var overH = fr.bottom - (host.bottom - 4);
    var fixW = overW > 1 ? (fr.width - overW) / fr.width : 1;
    var fixH = overH > 1 ? (fr.height - overH) / fr.height : 1;
    // 合計/投資への列の重なり：列ごとに「横で手前に収まる」「縦で上に収まる」の緩い方の必要倍率を
    // 実座標から厳密に出し、一発で解消する倍率へ補正（過小補正の段階縮小が映るのを防ぐ・FB58レビュー反映）
    var fixM = 1;
    var meta = band.parentElement.querySelector(".band-meta");
    if (meta && !meta.classList.contains("hidden") && !rbMetaMode(band)) { // §145 外へ出した合計欄とは重ならない
      var mr = meta.getBoundingClientRect();
      if (mr.width > 0) {
        for (var i = 0; i < flow.children.length; i++) {
          var cr = flow.children[i].getBoundingClientRect();
          if (cr.right > mr.left + 2 && cr.bottom > mr.top + 2) {
            var fh = (mr.left - fr.left) / Math.max(1, cr.right - fr.left);
            var fv = (mr.top - fr.top) / Math.max(1, cr.bottom - fr.top);
            var f = Math.max(fh, fv);
            if (f < fixM) fixM = f;
          }
        }
      }
    }
    if (fixW >= 1 && fixH >= 1 && fixM >= 0.999) return;
    var cur = parseFloat((String(flow.style.transform).match(/scale\(([\d.]+)\)/) || [])[1]) || 1;
    var k = Math.max(0.35, cur * Math.min(fixW, Math.min(fixH, fixM)));
    flow.style.transform = "scale(" + k.toFixed(3) + ")";
    flow.style.transformOrigin = "left top";
  }

  /** 1列ぶんの箱フィット（8/6 FB9→FB41で双方向化）：はみ出しは縮小（下限0.35）・余白は改行なしの
      まま拡大（上限1.6倍・レースラベルだけの空列は拡大しない）。子要素の実座標で測る
      （⚠️scrollWidth/Heightはflexであふれを報告しないことがある＝FB27/28実バグ） */
  /* §166（10/19 Naoto）①トーク1場の帯＝2列になったときだけ表に組み替えて左右の行の上端をそろえる（CSS html.blgrid）。
     いったん縦の折り返しに戻して2列になるか（右へ折り返す行があるか）を見て、なるなら左右に半分ずつ（左が多いか同じ）の段数の表にする
     （⚠️「左の列に何個入るか」を段数にすると、数えた時点では倍率が右に並んで行が低く、その後 fitColBox が下の段へ回すと左に7行・右に2行と偏った）。
     大きさの計算は今まで通り fitColBox。&blgrid=0 で旧 */
  var BLGRID = params.get("blgrid") !== "0", BLCLIP = params.get("blclip") !== "0";
  if (BLGRID) document.documentElement.classList.add("blgrid");
  if (BLCLIP) document.documentElement.classList.add("blclip");
  function blGrid(band) {
    band.classList.remove("bl-grid", "bl-grid2"); band.style.gridTemplateRows = "";
    var kids = band.children;
    band.style.rowGap = ""; // 11/26 前回足したすき間も消す（blGrid2 の余りの配り直し）
    for (var c0 = 0; c0 < kids.length; c0++) { kids[c0].style.gridRow = ""; kids[c0].style.gridColumn = ""; } // 11/26 前回の置き場所を消してから折り返しを見る
    if (kids.length < 2) return;
    var x0 = kids[0].offsetLeft, n1 = 0;
    for (var i = 0; i < kids.length; i++) if (kids[i].offsetLeft <= x0 + 4) n1++; else break;
    if (n1 >= kids.length) return; // 1列＝今まで通り
    if (BL2) { blGrid2(band); return; }
    band.style.gridTemplateRows = "repeat(" + Math.ceil(kids.length / 2) + ", auto)";
    band.classList.add("bl-grid");
  }
  /* 11/26 Naoto「左右4行ずつ高さをそろえる方がきれい・空いた右上に俺たち目」＝1段目に札（左）と俺たち目（右の列の頭）・
     2段目から買目（とメモ）を左右に半分ずつ（左が多いか同じ）。同じ段の左右は上端がそろう（段の高さ＝高い方）。&bl2=0 で旧 */
  var BL2 = params.get("bl2") !== "0";
  var MFIX = params.get("mfix") !== "0"; // 11/27 ①1場の列の数と合計欄の形を決める順番（&mfix=0 で旧）
  function blGrid2(band) {
    var kids = Array.prototype.slice.call(band.children);
    var head = kids.filter(function (k) { return k.classList.contains("race-col-head"); })[0] || null;
    var ore = kids.filter(function (k) { return k.classList.contains("ore-row"); })[0] || null;
    var items = kids.filter(function (k) { return k !== head && k !== ore; });
    var r = Math.ceil(items.length / 2);
    band.classList.add("bl-grid", "bl-grid2");
    // under＝俺たち目を札の下（2段目・左）／それ以外＝右上（1段目・右の列の頭）
    var place = function (under) {
      var top = head || ore ? (under && head && ore ? 2 : 1) : 0;
      band.style.gridTemplateRows = "repeat(" + (r + top) + ", auto)";
      if (head) { head.style.gridRow = "1"; head.style.gridColumn = "1"; }
      if (ore) { ore.style.gridRow = under && head ? "2" : "1"; ore.style.gridColumn = under || !head ? "1" : "2"; }
      items.forEach(function (it, i) { it.style.gridRow = String(1 + top + (i < r ? i : i - r)); it.style.gridColumn = i < r ? "1" : "2"; });
    };
    /* 11/26 Naoto「俺たち目は場の下に（下が空いているので）」＝札の下に置いてもバッジが小さくならない（2%以内）なら札の下・小さくなるなら右上。&bl2ore=0 で常に右上 */
    if (BL2ORE && head && ore) {
      place(true); var ku = blFitK(band);
      place(false); var kr = blFitK(band);
      if (ku >= kr * 0.98) place(true);
    } else place(false);
  }
  var BL2ORE = params.get("bl2ore") !== "0";
  /** 帯の中身が帯に収まる倍率（上限1.6）＝fitColBox と同じ測り方の簡易版（子の実座標・帯の拡大は外してある前提） */
  function blFitK(band) {
    var cr = band.getBoundingClientRect(), cs = getComputedStyle(band);
    var aw = cr.width - (parseFloat(cs.paddingRight) || 0), ah = cr.height - (parseFloat(cs.paddingBottom) || 0);
    var mr = cr.left, mb = cr.top;
    for (var i = 0; i < band.children.length; i++) { var q = band.children[i].getBoundingClientRect(); if (q.right > mr) mr = q.right; if (q.bottom > mb) mb = q.bottom; }
    if (mr <= cr.left || mb <= cr.top) return 0;
    return Math.min(1.6, aw / (mr - cr.left), ah / (mb - cr.top));
  }
  function fitColBox(col) {
    col.style.transform = "";
    if (BLGRID && col.classList.contains("buy-line") && col.closest(".talk-band")) blGrid(col); // §166
    /* ①2〜3場の右下の合計欄（TMETA・.bm-total）＝CSSの margin-top:auto で区画の底へ寄せると、測った中身が常に
       区画の高さいっぱい＝拡大が一度も効かなかった（9/25夜 Naoto「川崎2Rの買目もっと大きくできそう」）。
       合計欄は倍率の計算から外して別に扱う：区画を拡大しても合計欄は元の大きさのまま（拡大すると合計欄の横幅が
       先に区画いっぱいになり買目が大きくならなかった）・区画を縮めるときだけ一緒に縮める。置き場所は右下の角（px指定） */
    var meta = document.body.classList.contains("tmeta-on") ? col.querySelector(":scope > .bm-total") : null;
    if (meta) { meta.style.marginTop = "0px"; meta.style.marginLeft = "0px"; meta.style.alignSelf = "flex-start"; meta.style.transform = ""; }
    /* 買目がまだ無い区画はレースの札（.race-col-head）を大きく（9/26 Naoto「買目を入れる前のデフォルトがもっと大きい方がいい・
       買目を入れたあとは今まで通り」）。中身が札だけ（合計欄はあってもよい）のときだけ、区画の幅に収まる範囲で最大 HEAD_EMPTY_PX。
       ⚠️一度「札を常に34pxにそろえる」案を作ったが、買目を入れたあとは今まで通りでよい（Naoto）で取り消し。
       1秒ごとの見直しでも呼ばれる＝毎回いったん元に戻してから測る。戻す＝&headbig=0 */
    var head = col.querySelector(":scope > .race-col-head");
    if (head) head.style.fontSize = "";
    var emptyCol = HEADBIG && head && Array.prototype.every.call(col.children, function (c) { return c === head || c === meta; });
    if (emptyCol) {
      /* 大きさは区画ごとに計算せず固定（9/26 Naoto「グレード付きとそうでない札で大きさが違う＝グレード付きの方に合わせて」）：
         1場＝HEAD_EMPTY_PX（44）／2〜3場＝HEAD_EMPTY_PX2（38＝2場でグレード付きの札が入った大きさ）。区画に入り切らない時だけ縮める。
         2〜3場の札は🔥note予想の前で必ず改行（raceColHead の split）＝1行目の幅で入るかを見る */
      var hBase = parseFloat(getComputedStyle(head).fontSize) || 26;
      var hRoom = (col.getBoundingClientRect().width - (parseFloat(getComputedStyle(col).paddingLeft) || 0) - (parseFloat(getComputedStyle(col).paddingRight) || 0)) * 0.96;
      var hTarget = col.classList.contains("race-col") && !col.classList.contains("wide") ? HEAD_EMPTY_PX2 : HEAD_EMPTY_PX; // 1人配信の広い区画は1場扱い
      head.style.whiteSpace = "nowrap"; // 折り返し前の幅（2〜3場は <br> で区切った長い方の行）
      var hW = head.getBoundingClientRect().width;
      head.style.whiteSpace = "";
      var hPx = Math.min(hTarget, hW > 0 ? hBase * hRoom / hW : hTarget);
      if (hPx > hBase) head.style.fontSize = hPx.toFixed(1) + "px";
    }
    var cr = col.getBoundingClientRect();
    if (cr.height <= 0) return;
    var cs = getComputedStyle(col);
    var padR = parseFloat(cs.paddingRight) || 0;
    var padB = parseFloat(cs.paddingBottom) || 0;
    var padL = parseFloat(cs.paddingLeft) || 0;
    var rowGap = parseFloat(cs.rowGap) || 0;
    var availW = cr.width - padR, availH = cr.height - padB;
    var mw = meta ? meta.offsetWidth : 0, mh = meta ? meta.offsetHeight : 0;
    var MGAP = 4, mScale = 1;
    var oreFree = null; // 11/26 .tk-m1＝幅を数えない俺たち目の箱
    if (meta && meta.classList.contains("tk-m1") && TKM1ORE) { oreFree = col.querySelector(":scope > .ore-row"); if (oreFree) { oreFree.style.transform = ""; oreFree.style.transformOrigin = ""; } }
    var chipH = 0; // 11/26 .tk-m1＝買目のバッジの高さ（区画を拡大する前の大きさ）
    if (meta && meta.classList.contains("tk-m1")) col.querySelectorAll(".pred-line .car").forEach(function (c) { var h = c.getBoundingClientRect().height; if (h > chipH) chipH = h; });
    var needW, needH;
    function measureK() {
      var maxRight = cr.left, maxBottom = cr.top;
      for (var i = 0; i < col.children.length; i++) {
        if (col.children[i] === meta) continue;
        var r = col.children[i].getBoundingClientRect();
        if (r.right > maxRight && !(chipH > 0 && col.children[i] === oreFree)) maxRight = r.right; // 11/26 俺たち目の箱の幅は数えない
        if (r.bottom > maxBottom) maxBottom = r.bottom;
      }
      needW = maxRight - cr.left; needH = maxBottom - cr.top;
      if (!meta) return Math.min(availW / needW, availH / needH);
      if (chipH > 0) { // 11/26 .tk-m1＝下にバッジ1段ぶんだけ取って買目の倍率を決める（横幅で買目を縮めない）
        var km = Math.min(availW / needW, (availH - MGAP) / (needH + TKM1R * chipH));
        if (oreFree) { // 11/26 俺たち目の箱は元の TKM1OREMIN 倍より小さくしない＝そこまで縮めても入らない倍率にはしない
          var or0 = oreFree.getBoundingClientRect(), oL0 = or0.left - cr.left;
          if (oL0 > 0) km = Math.min(km, (availW - or0.width * TKM1OREMIN) / oL0);
        }
        mScale = Math.min(TKM1R * chipH * Math.min(1.6, km) / Math.max(1, mh), (availW - padL) / Math.max(1, mw));
        return km;
      }
      // 一緒に縮める場合（従来と同じ＝合計欄も同じ倍率）
      var kj = Math.min(availW / needW, availH / (needH + MGAP + mh), (availW - padL) / Math.max(1, mw));
      if (kj < 1) { mScale = kj; return kj; }
      // 拡大できる場合＝合計欄は等倍のまま右下に置き、残りの高さで買目を拡大
      mScale = 1;
      var k1 = Math.min(availW / needW, (availH - mh - MGAP) / needH);
      /* 9/26 Naoto「2場も投資額を大きく（note予想は締切後まで買目を書かず投資額だけ先に入れる＝空いた感じ）」＝
         買目の倍率（上限1.6）を決めたあと、**余った高さの範囲で**合計欄も大きくする（上限1.4倍＝1場の固定枠と同じ）。
         買目が小さくなる大きさにはしない（9/25夜＝合計欄を一緒に拡大したら買目が大きくならなかった教訓）。戻す＝&tmetak=0 */
      // 1人配信の広い区画（.wide）は2人配信の1場と同じ＝合計欄も区画の倍率に合わせて大きく（上限1.4）し、その高さを先に取ってから買目の倍率を決める
      if (TMETAK && col.classList.contains("wide") && k1 > 1.02) {
        // 買目が無い区画は区画を拡大しない＝倍率で頭打ちにしない（札が長い区画だけ合計欄が小さくなった）
        var sw = Math.min(1.4, emptyCol ? 1.4 : Math.min(1.6, k1), (availW - padL) / Math.max(1, mw));
        var kw = Math.min(availW / needW, (availH - mh * sw - MGAP) / needH);
        if (sw > 1.02 && kw >= 1) { mScale = sw; return kw; }
      }
      if (TMETAK) {
        var kUse = Math.min(1.6, k1);
        var s = Math.min(1.4, (availW - padL) / Math.max(1, mw), (availH - MGAP - kUse * needH) / Math.max(1, mh));
        if (s > 1.02) mScale = s;
      }
      return k1;
    }
    var k = measureK();
    if (needW <= 0 || needH <= 0) return;
    /* ODDS2（①）＝1段で入った倍率つきの行も、倍率を下の段へ回した方が区画全体を大きくできるなら回す（9/25夜 Naoto
       「川崎2R」＝横幅で頭打ち・縦は余っていた）。
       🔄9/26 Naoto「改行しないでいいのに改行しているのが多い」＝**右に並べたままだと等倍未満に縮めないと入らないときだけ**回す
       （旧＝拡大の途中でも5%以上大きくなれば回した。幅の狭い区画では短い買目でも+19〜42%と出て改行されていた・実測）。
       戻す＝&stack=grow（旧ルール） */
    var flat = col.querySelectorAll(".pred-line.pl-2row:not(.stack)");
    if (flat.length && !NOSTACK && (STACK_GROW ? k < 1.6 : k < 1)) { // 11/26 ①は下の段へ回さない
      var saved = [];
      flat.forEach(function (el) { saved.push(el.style.transform); el.style.transform = ""; el.classList.add("stack"); });
      var wOld = needW, hOld = needH, kStack = measureK();
      if (kStack > k * (STACK_GROW ? 1.05 : 1)) { k = kStack; }
      else {
        flat.forEach(function (el, j) { el.classList.remove("stack"); el.style.transform = saved[j]; });
        needW = wOld; needH = hOld;
      }
    }
    /* 9/30 Naoto「右上の買目の右が空いている」（SIDECMP・①3場の右の区画だけ）＝逆向きも試す：等倍の幅で下の段へ回した行
       （fitPredLines の .stack）を右に並べ直した方が区画全体を大きくできるなら並べ直す（区画ごと縮める＝縮めた後なら右に入る） */
    var stacked = SIDECMP && col.parentElement && col.parentElement.classList.contains("race-t-side") && col.closest(".talk-band")
      ? col.querySelectorAll(".pred-line.pl-2row.stack") : [];
    if (stacked.length) {
      var saved2 = [];
      stacked.forEach(function (el) { saved2.push(el.style.transform); el.style.transform = ""; el.classList.remove("stack"); });
      var wOld2 = needW, hOld2 = needH, kFlat = measureK();
      if (kFlat > k * 1.02) { k = kFlat; }
      else {
        stacked.forEach(function (el, j) { el.classList.add("stack"); el.style.transform = saved2[j]; });
        needW = wOld2; needH = hOld2; measureK();
      }
    }
    // オッズ更新のたびの伸び縮みを止める（keepScale）＝区画の場所（帯・何番目）が同じで、行の数・段組が同じなら6%未満の拡大は据え置き
    var band0 = col.closest(".buy-line") || col;
    var colIdx = Array.prototype.indexOf.call(band0.querySelectorAll(".race-col"), col);
    var hd = col.querySelector(":scope > .race-col-head");
    k = keepScale(band0.id + ":" + colIdx, k, col.children.length + "|" + col.querySelectorAll(".pred-line.stack").length + "|" + (hd ? hd.textContent : ""));
    if (k < 1) {
      col.style.transform = "scale(" + Math.max(0.35, k).toFixed(3) + ")";
    } else if (k > 1.02 && col.children.length > 1 && !emptyCol) { // 買目が無い区画は札の大きさを固定したので区画は拡大しない（9/26）
      col.style.transform = "scale(" + Math.min(1.6, k).toFixed(3) + ")";
    }
    if (col.style.transform) col.style.transformOrigin = "left top";
    if (oreFree && chipH > 0) { // 11/26 区画の右端（拡大後）からはみ出す分だけ俺たち目の箱を縮める
      var ko = parseFloat((String(col.style.transform).match(/scale\(([\d.]+)\)/) || [])[1]) || 1;
      var orr = oreFree.getBoundingClientRect(), ccr = col.getBoundingClientRect();
      var oL = (orr.left - ccr.left) / ko, oW = orr.width / ko, room = availW / ko - oL;
      if (oW > room && room > 0) { oreFree.style.transform = "scale(" + (room / oW).toFixed(3) + ")"; oreFree.style.transformOrigin = "left center"; }
    }
    if (meta) {
      var kk = parseFloat((String(col.style.transform).match(/scale\(([\d.]+)\)/) || [])[1]) || 1;
      // 合計欄の見た目の倍率＝縮めるときは区画と一緒（mScale<1）／拡大は余った高さの範囲だけ（mScale>1・9/26）
      var ms = mScale > 1 ? mScale : Math.min(mScale, kk);
      if (chipH > 0) ms = Math.min(TKM1R * chipH * kk / Math.max(1, mh), (availW - padL) / Math.max(1, mw)); // 11/26 .tk-m1＝決まった区画の倍率のバッジに合わせる
      // 区画の拡大を打ち消して ms 倍で描く。右下の角を基準に縮めるので、その角（レイアウト上）を区画の右下に合わせる
      if (Math.abs(ms / kk - 1) > 0.001) {
        meta.style.transform = "scale(" + (ms / kk).toFixed(4) + ")";
        meta.style.transformOrigin = "right bottom";
      }
      meta.style.marginTop = (availH / kk - needH - rowGap - mh).toFixed(1) + "px";
      meta.style.marginLeft = (availW / kk - padL - mw).toFixed(1) + "px";
    }
    /* 11/26 ①1場の2列（blGrid2）＝買目の倍率が決まったあと、下に余った高さを段と段のすき間（1段目と2段目の間も含む）に均等に足す。倍率の計算には入れない */
    if (col.classList.contains("bl-grid2")) {
      var kq = parseFloat((String(col.style.transform).match(/scale\(([\d.]+)\)/) || [])[1]) || 1;
      var nRows = parseInt((String(col.style.gridTemplateRows).match(/repeat\((\d+)/) || [])[1], 10) || 0;
      var cq = col.getBoundingClientRect(), mbq = cq.top;
      for (var qi = 0; qi < col.children.length; qi++) { var rq = col.children[qi].getBoundingClientRect(); if (rq.bottom > mbq) mbq = rq.bottom; }
      var freeH = availH / kq - (mbq - cq.top) / kq - 10; // 下に少し余白を残す
      var chq = 0; col.querySelectorAll(".pred-line .car").forEach(function (c) { var h = c.getBoundingClientRect().height / kq; if (h > chq) chq = h; }); // 11/26 すき間はバッジ1つ分まで（Naoto「買目の間は買目ぐらい」）
      if (nRows > 1 && freeH > 2) col.style.rowGap = (rowGap + Math.min(freeH / (nRows - 1), chq > 0 ? chq : 1e9)).toFixed(1) + "px";
    }
  }
  function fitRaceCols(scope) {
    if (!scope) return;
    var cols = scope.querySelectorAll(".race-col");
    if (cols.length) {
      // ⚠️1場表示は帯そのものにscaleを掛ける（下のelse）＝2〜3場へ切り替えた時に帯の拡大が残留し、
      // 中身全体が1.6倍で描かれ右列が見切れる実バグ（8/7 FB61・えーすnote＋和歌山で実発生）→必ず解除
      scope.style.transform = "";
      // 🐞§166改（10/20 Naoto「2場で投資額・合計が出ていない」）1場で付けた表（.bl-grid）が2〜3場に切り替わっても残り、区画の並びが崩れて合計欄が帯の外へ出ていた→必ず外す
      scope.classList.remove("bl-grid"); scope.style.gridTemplateRows = "";
      for (var i = 0; i < cols.length; i++) fitColBox(cols[i]);
    } else {
      fitColBox(scope); // 1場表示＝帯そのものを1つの箱として扱う
    }
  }

  /** 予想ブロックの表示行数（3場の自動配置用・8/6 FB33）＝俺たち目＋有効買い目＋メモ＋合計 */
  function predRowCount(rc, k) {
    var rp = rc && k ? window.Derive.resolvePred(state, k, rc.id) : null;
    if (!rp) return 0;
    var lines = rp.parsed.lines.filter(function (l) { return (l.ok && !l.allDup) || isTypingLine(l); }).length;
    var memoN = rp.parsed.lines.filter(function (l) { return !l.ok && !isTypingLine(l) && l.memo; }).length;
    return (rp.entry.oreTachi ? 1 : 0) + lines + (memoN ? 1 : 0) +
      ((rp.points || rp.invest > 0) ? 1 : 0);
  }

  /** 2レース表示の列見出し（場名R＋そのレースがnote予想なら🔥note予想）。
      🔥note予想はひと塊で改行（語中でちぎれない・入らない時は塊ごと2行目へ＝8/7 FB63）。
      split=true（②用・8/7 FB64）＝note表記を常に2行目へ＝ラベル幅が半分になり、
      「ラベルは列幅まで縮小」ルール下でも約2倍の大きさで表示できる（チップの列幅計算には無影響） */
  /* 締切の区画をグレーに（9/27 Naoto・要件定義§53・既定ON・&rcclose=0で旧）＝①の買目区画（2〜3場は .race-col、1場は帯）を、そのレースの公式締切で薄いグレーに＋「締切」ハンコ。
     タイマーの締切カードと同じ判定（発走−closeMin）。発走後も入力先が次へ移るまでグレーのまま（勝負中の買目＝もう動かない）。
     買目が空でも文字は足さない（Naoto A①＝グレー＋ハンコだけ）。①だけ（B①）。
     区画は fitColBox が transform:scale（左上基準）で拡大縮小する＝グレー・ハンコ（::before/::after）は --rcinv（1/倍率）で打ち消して区画いっぱいに。
     演出＝画面を見ている間に締切を跨いだときだけ（上からじわっとグレー＋ハンコがドン）。再描画で要素が作り直されても rcFxAt で続きから */
  var RCCLOSE = params.get("rcclose") !== "0"; // 9/27 本番化（Naoto「本番反映して大丈夫」）＝既定ON。&rcclose=0 で旧
  var RCFX_MS = 1400;
  var rcPrev = {}, rcFxAt = {};
  function raceCloseAt(k) {
    var parts = String(k || "").split("|"), hit = null;
    allRaces().forEach(function (r) { if (r.venue === parts[0] && +r.no === +parts[1]) hit = r; });
    return hit ? hit.startSec - (state.cfg.closeMin || 3) * 60 - CLOSE_LAG : null; // §160 配信の遅れぶん早めに
  }
  /* 11/26 Naoto「ピーター側は枠の外に白い線」＝①トークの帯の中の区画（買目｜人気順・2〜3場）は帯の内側の余白が塗られず白く残った。
     帯の端に接している辺だけ、帯の外枠までグレーを広げる（--rcl/--rct/--rcr/--rcb＝見た目のpx）。区画どうしの仕切り側は広げない。&rcfill=0 で旧 */
  var RCFILL = params.get("rcfill") !== "0";
  function rcFillEdges(el, closed, sc) {
    var band = RCFILL && closed && el.closest ? el.closest(".talk-band .buy-line") : null;
    if (!band || band === el) { ["--rcl", "--rct", "--rcr", "--rcb"].forEach(function (p) { el.style.removeProperty(p); }); return; }
    var br = band.getBoundingClientRect(), bs = getComputedStyle(band), er = el.getBoundingClientRect();
    var eR = er.left + er.width / sc, eB = er.top + er.height / sc; // 区画の枠（拡大縮小する前の大きさ＝区画の場所いっぱい）
    var d = { l: er.left - br.left, t: er.top - br.top, r: br.right - eR, b: br.bottom - eB };
    var pad = { l: parseFloat(bs.paddingLeft) || 0, t: parseFloat(bs.paddingTop) || 0, r: parseFloat(bs.paddingRight) || 0, b: parseFloat(bs.paddingBottom) || 0 };
    ["l", "t", "r", "b"].forEach(function (s) {
      var v = d[s] > 0.5 && d[s] <= pad[s] + 4 ? d[s] : 0; // 帯の中身の端に接している辺だけ
      el.style.setProperty("--rc" + s, v.toFixed(1) + "px");
    });
  }
  function applyRaceClosed() {
    if (!RCCLOSE) return;
    var now = nowSec(), ms = Date.now();
    document.querySelectorAll("[data-rck]").forEach(function (el) {
      var k = el.getAttribute("data-rck");
      var at = k ? raceCloseAt(k) : null;
      var closed = at != null && now >= at;
      var id = (el.getAttribute("data-slot") || "") + "|" + k;
      if (closed && rcPrev[id] === false) rcFxAt[id] = ms;
      rcPrev[id] = closed;
      var sc = parseFloat((String(el.style.transform).match(/scale\(([\d.]+)\)/) || [])[1]) || 1;
      el.style.setProperty("--rcinv", (1 / sc).toFixed(4));
      el.classList.toggle("rc-closed", closed);
      rcFillEdges(el, closed, sc); // 11/26 帯の余白まで塗る
      var fx = closed && rcFxAt[id] && ms - rcFxAt[id] < RCFX_MS;
      el.classList.toggle("rc-fx", !!fx);
      if (fx) el.style.setProperty("--rcd", -(ms - rcFxAt[id]) + "ms");
      // §54 的中したら「締切」ハンコを「的中」に押し替え。新しい的中は的中バッジが出る瞬間に（rcHitAt）・それ以前からの的中は最初から「的中」
      var hk = k + "|" + (el.getAttribute("data-rid") || "");
      var isHit = RCHIT && closed && derived.hits.some(function (h) { return String(h.id).indexOf(hk + "|") === 0; });
      var hitAt = rcHitAt[hk] || 0;
      var hit = isHit && ms >= hitAt;
      el.classList.toggle("rc-hit", hit);
      el.classList.toggle("rc-hitlive", hit && ms < (rcHitUntil[hk] || 0)); // ハンコの金の光はバッジと一緒に消える（「的中」の字は残る）
      var hfx = hit && hitAt && ms - hitAt < RCFX_MS;
      el.classList.toggle("rc-hitfx", !!hfx);
      if (hfx) el.style.setProperty("--rchd", -(ms - hitAt) + "ms");
    });
  }
  /* §54（9/27 Naoto）的中したら①の出走表も光らせる＋締切ハンコ→的中ハンコ。
     ・出走表＝的中ハンコの後（バッジ＋0.6秒）からバッジが消えるまで、①の出走表を的中レースに一時的に切り替えて、当たり目の車番の行（車番バッジ＋名前）を金色に光らせる→終われば元のレースへ。
       2人同時の的中は同じ行を光らせるだけ（車番を合わせて光らせる）。着順の札は付けない（Naoto）。名前の色は変えない（地元の濃い金と区別）
     ・発火は演出と同じ条件（checkNewHits の新規＝手動確定のみ）。&slhit=0／&rchit=0 で止める */
  /* 🧪9/28 まずNaotoのテスト用OBSで見る＝テストGAS接続時（?gas=）だけ既定ON・本番OBSは従来のまま（&hit54=1／0 で明示）。
     HIT54 が切るもの＝出走表の光・的中ハンコ・買目チップの光のタイミング（バッジ基準）の3つ */
  // ✅9/28 Naoto「テスト用OBSで確認できた・本番反映OK」＝本番も既定ON。&hit54=0 で従来（確定の瞬間から35秒・大小あり・出走表の光/的中ハンコなし）
  var HIT54 = params.get("hit54") !== "0";
  if (HIT54) document.documentElement.classList.add("hit54"); // CSS側の切替（俺たち目の控えめな光）
  var SLHIT = HIT54 && params.get("slhit") !== "0", RCHIT = HIT54 && params.get("rchit") !== "0";
  // §109（10/1 Naoto）的中演出の間は①の予想枠も的中レースに（出走表と同じ時間）。✅10/1 本番既定ON・&tkhit=0 で従来
  var TKHIT = SLHIT && params.get("tkhit") !== "0";
  var rcHitAt = {};   // 場|R|配信者 → 的中ハンコを押す時刻（新しい的中だけ＝バッジが出る時刻）
  var rcHitUntil = {}; // 場|R|配信者 → ハンコの金の光が消える時刻（バッジと一緒）
  var slHit = null;   // {key, cars:{車番:1}, from, until}＝from/until は買目チップの光と同じ（§54 9/28）
  function slHitNow() {
    var ms = Date.now();
    return slHit && ms >= slHit.from && ms < slHit.until ? slHit : null;
  }
  function noteFreshHits(list, at, until, glows) {
    if (!list.length) return;
    var byKey = {}, hks = [];
    list.forEach(function (h) {
      var p = String(h.id).split("|");
      if (p.length < 5) return;
      var key = p[0] + "|" + p[1];
      var hk = key + "|" + p[2];
      rcHitAt[hk] = Infinity; // 押すまでは「締切」のまま
      rcHitUntil[hk] = until;
      hks.push(hk);
      var cars = byKey[key] || (byKey[key] = {});
      String(h.comboLabel || "").split("-").forEach(function (t) { var n = parseInt(t, 10); if (n >= 1 && n <= 9) cars[n] = 1; });
    });
    if (RCHIT) setTimeout(applyRaceClosed, Math.max(0, until - Date.now()) + 20);
    var sl = null;
    if (SLHIT) {
      // 複数レースが同時に当たったら最後のレース（まれ・出走表は1枚しかない）
      var keys = Object.keys(byKey);
      var key = keys[keys.length - 1];
      if (key && Object.keys(byKey[key]).length) {
        sl = slHit = { key: key, cars: byKey[key], from: Infinity, until: until };
        var kp = key.split("|");
        ensureNarabi(kp[0], +kp[1], key); // 得点・期・年齢を前奏の間に先読み（直前まで出していたレースなら取得済み＝何もしない）
        setTimeout(function () { renderStartList(); if (TKHIT) renderPreds(); }, Math.max(0, until - Date.now()) + 50); // §109 予想枠も元のレースへ戻す
      }
    }
    setTimeout(function () { beginHitEmphasis(hks, glows || [], sl, 0); }, Math.max(0, at - Date.now()));
  }
  /* バッジの時刻＝ハンコを押す→HIT_GLOW_LEAD 後に買目チップと出走表が光り始める。
     🐞9/28 Naoto「的中ハンコの押す演出が見えない」＝万車は前奏が全画面（#fx-proto-host）で、バッジの時刻はその退場の始まり＝
     ハンコがコインの下で押されていた→全画面の前奏が消えきるまで待つ（最大4秒）。ワイプだけの前奏はそのまま */
  function beginHitEmphasis(hks, glows, sl, tries) {
    var host = document.getElementById("fx-proto-host");
    if (host && host.children.length && tries < 40) {
      setTimeout(function () { beginHitEmphasis(hks, glows, sl, tries + 1); }, 100);
      return;
    }
    var t = Date.now();
    hks.forEach(function (hk) { rcHitAt[hk] = t; });
    glows.forEach(function (g) { g.from = t + HIT_GLOW_LEAD; });
    if (sl && slHit === sl) sl.from = t + HIT_GLOW_LEAD;
    hitPhase0 = t + HIT_GLOW_LEAD;
    applyRaceClosed();
    setTimeout(function () { renderPreds(); renderStartList(); }, HIT_GLOW_LEAD + 20);
  }
  /* §188（11/10 Naoto「炎マークは基本、名前の左側にあるはず＝他の表示に合わせたい」）NEXT枠の🔥を場名の左へ（タイマーの「🔥奈良 1R」と同じ並び）。
     fireLeft＝NEXT枠だけ（renderPreds の sband-/ksband-）。①の2〜3場の列見出し（🔥note予想の2行目）は今のまま。&nxfire=0 で旧（場名の右） */
  var NXFIRE = params.get("nxfire") !== "0";
  /* §190（11/10 Naoto）①トークだけ・場ごとの色＝場名の札（買目の列見出し・人気順の札・出走表の見出しの帯・空席ワイプの人気順の札）の地を、
     その日の場の順番（state.venues の並び）で決めた薄い4色にする（人気順の表の地も同じ色で一段薄く）。
     ねらい＝①は出走表・オッズ・買目が点在する＝「この出走表の買目はどれ・この買目のオッズはどれ」を色でつなぐ。
     決まり（11/10 Naoto）＝タイマーは色を付けない（緑→黄→赤に変わる地とぶつかる）／公式締切を過ぎたレースは札も人気順の地も出走表の見出しもグレー
     （買目の区画のグレーアウトと同じ判定 raceCloseAt）／②③は今までどおり（迷う所が無く、つなぐ相手も無い）。
     描いた後の札の文字から場名とRを読んで data-vc を付けるだけ（各描画には手を入れない）＝やめるときはこの塊と CSS を消せば済む。&vcol=0 で出さない */
  var VCOL = SCENE === "talk" && params.get("vcol") !== "0";
  if (VCOL) {
    document.documentElement.classList.add("vcol");
    /* 🐞11/10 18:00（Naoto「本番で一瞬グレーになる」）＝①は数秒ごとに札を描き直す→0.4秒おきの見回りだけだと、次の見回りまで元のグレーで見えていた
       （手元の計測＝20秒で10回・最大約0.4秒）。描き直しを MutationObserver で拾って、画面に出る前（同じ描画の中）に色を付ける。
       見回りは締切を跨いだときの色の外し用に残す（1秒おき） */
    var vcolApply = function () {
      var names = (state.venues || []).map(function (v) { return v.name; });
      if (!names.length) return;
      document.querySelectorAll("#scene-talk .race-col-head, #scene-talk .sl-vr, #scene-talk .stc-vr").forEach(function (el) {
        var t = el.textContent || "", hit = 0, vn = "";
        names.forEach(function (n, i) { if (n && t.indexOf(n) >= 0) { hit = (i % 4) + 1; vn = n; } });
        if (hit) {
          var rm = t.match(/(\d+)\s*R/), cAt = rm ? raceCloseAt(vn + "|" + rm[1]) : null;
          // 出走表の見出しの帯は元がクリーム色＝締切後は札と同じグレーにそろえる（data-vc="0"）。札は消す＝元のグレー
          if (cAt != null && nowSec() >= cAt) hit = el.classList.contains("sl-vr") ? "0" : 0;
        }
        // 人気順の表の地（.rk-col）も同じ色に＝①の区画（札 .tk-rk-lab のすぐ下の .rk-box）／空席ワイプ（同じカードの中）
        var vcNx = el.nextElementSibling; if (vcNx && vcNx.classList.contains("rk-swhd")) vcNx = vcNx.nextElementSibling; // #75 下落の見出しを飛ばす
        var cols = el.classList.contains("tk-rk-lab") && vcNx && vcNx.classList.contains("rk-box") ? vcNx.querySelectorAll(".rk-col")
          : el.classList.contains("stc-vr") && el.closest(".seat-card") ? el.closest(".seat-card").querySelectorAll(".rk-col") : [];
        Array.prototype.forEach.call(cols, function (c) { if (hit && hit !== "0") c.setAttribute("data-vcb", hit); else c.removeAttribute("data-vcb"); });
        // 出走表は見出しの帯ごと色を付ける（.sl-vr の2つ上＝見出しの帯）／空席ワイプは札の帯（.stc-hd）ごと
        var tg = el.classList.contains("sl-vr") && el.parentElement && el.parentElement.parentElement ? el.parentElement.parentElement
          : el.classList.contains("stc-vr") && el.parentElement ? el.parentElement : el;
        if (hit) { if (tg.getAttribute("data-vc") !== String(hit)) tg.setAttribute("data-vc", hit); }
        else if (tg.hasAttribute("data-vc")) tg.removeAttribute("data-vc");
        // 12/5 #55 勝ち上がり条件の行（見出しの帯のすぐ下）も見出しと同じ色に
        var kcRow = el.classList.contains("sl-vr") && tg.parentElement ? tg.parentElement.querySelector(".sl-kachi") : null;
        if (kcRow) { if (hit) { if (kcRow.getAttribute("data-vc") !== String(hit)) kcRow.setAttribute("data-vc", hit); } else if (kcRow.hasAttribute("data-vc")) kcRow.removeAttribute("data-vc"); }
        var swHd = el.classList.contains("tk-rk-lab") && el.nextElementSibling && el.nextElementSibling.classList.contains("rk-swhd") ? el.nextElementSibling : null; // #75 下落の見出しも元の札と同じ色に
        if (swHd) { var swBg = getComputedStyle(el).backgroundColor; if (swHd.style.backgroundColor !== swBg) swHd.style.backgroundColor = swBg; }
      });
    };
    setInterval(vcolApply, 1000);
    // 札の付け外し（属性の変更）は childList ではない＝自分の変更で呼び戻されない
    var vcolRoot = document.getElementById("scene-talk");
    if (vcolRoot && window.MutationObserver) new MutationObserver(vcolApply).observe(vcolRoot, { childList: true, subtree: true });
  }
  function raceColHead(rc, k, split, fireLeft) {
    var p = rc && k ? window.Derive.resolvePred(state, k, rc.id) : null;
    var note = p && p.entry.isNote;
    if (note && fireLeft && NXFIRE) return '<div class="race-col-head nx-fire-l"><span class="note-tag"><span class="nt-fire">🔥</span></span>' + esc(keyLabel(k)) +
      (k ? gradeBadge(String(k).split("|")[0]) + girlsBadge(String(k).split("|")[0], String(k).split("|")[1]) : "") + "</div>";
    return '<div class="race-col-head">' + esc(keyLabel(k)) +
      (k ? gradeBadge(String(k).split("|")[0]) + girlsBadge(String(k).split("|")[0], String(k).split("|")[1]) : "") +
      (note ? (split ? '<br>' : " ") + '<span class="note-tag"><span class="nt-fire">🔥</span>page予想</span>' : "") + // 🔥だけゆらゆら（9/27 Naoto・①も）
      "</div>";
  }

  /* ══════════ 🧪回収額のピコーン（9/25 Naoto案・試作＝テストGAS接続時は既定ON・本番は &refpop=1 で） ══════════
     回収が増えた（結果を確定で回収が入った）ら、見出しの「回収 ¥○○」の上に「＋¥24,000」を浮かべ、
     そのあと数字を旧→新へ1秒でカウントアップする。音なし。
     ・順番＝的中演出の前奏が終わってバッジ（🎯的中！）が出た直後（fireHitFx が window.__fxBadgeAt に時刻を置く）。
       新しい的中を伴わない増え方（回収の打ち直し等）は演出が出ないので即ピコーン
     ・増える間は見出しに**古い表示（旧額 or 集計中）を保持**する＝「＋¥」→増える、の順を守るため
     ・1回の更新で複数レース分が入っても差額の合計で1回だけ／減ったときは出さずに黙って差し替える
     ・見出しの幅はカウントアップの最終値で先に fitBandHead する＝途中で縮小が動いて字が跳ねない
     ・ピコーンは見出しの上に浮かべる別要素（.refpop・body直下）＝パネルの overflow:hidden に切られず、見出しの幅も動かさない
     状態は配信者ごと（refAnim[配信者id]）＝席が変わっても追える。表示先は実行時に seatMap() で引く */
  // 9/25 Naoto「本番反映お願いします」＝本番も既定ON（試作→本番）。&refpop=0 で消せる
  var REFPOP = params.get("refpop") || "1";
  if (REFPOP === "0") REFPOP = "";
  var REFPOP_COUNT_MS = 3000, REFPOP_AFTER_BADGE_MS = 500, REFPOP_POP_LEAD_MS = 4000; // 9/25 Naoto＝カウント3倍ゆっくり（1000→3000）／カウント開始は「＋¥」が消える1秒前（CSS 5s−1s＝4000・350→700→4000）
  var refAnim = {}; // 配信者id → { shown: 最後に見せた回収額(数値・未確定はnull), text: 見出しに出している文字列, target, waiting, running }
  /** 見出しの「投資 ¥○○　回収 ¥○○」を画面に入れる（9/25 Naoto「金額だけ『〇〇 予想』と同じ大きさに」）。
      文字列はそのまま（refAnim.text 等の比較・カウントアップは従来どおり文字列で回す）、描くときだけ
      金額（¥…／集計中）を .bi-v で包む＝CSSで金額だけ大きく。同じ文字列なら触らない */
  /* §133（10/14 Naoto・配信者の要望）②ワイプの上に投資・回収＝①の見出しと同じ中身（その日の投資・回収・ピコーン・プラ転の金）。
     席にいる人だけ。的中バッジは帯の下へ（CSS .winv-on）。&winv=0で旧 */
  var WINV = params.get("winv") !== "0";
  /** §133追補4（10/15 Naoto「NEXTの文字を消して全部NEXTなし版にそろえる」）帯の位置と幅＝その席のワイプの上辺。
      NEXT枠が出ている席は NEXT枠の左端から（「〇〇 (NEXT)」の見出しは帯の下に隠れる）。シーンが隠れている間は測れないので前の位置のまま */
  function winvPlace(h) {
    var slot = h.id.slice(-1), cam = document.querySelector("#scene-race .race-wipes .cam.slot-" + slot);
    var rail = cam && cam.closest(".vrail");
    if (!cam || !rail) return;
    var cr = cam.getBoundingClientRect();
    if (!cr.width) return;
    var rr = rail.getBoundingClientRect(), sub = document.querySelector("#scene-race .sub-panel.slot-" + slot);
    var sr = sub && sub.classList.contains("sub-on") ? sub.getBoundingClientRect() : null;
    // 追補5（10/15 Naoto「名前の左下にへこみ」）＝NEXT枠がある席は NEXT枠の縁（3px）の内側から。ワイプの縁（6px）で測ると左下に白い隙間がのぞいた
    var bl = cam.clientLeft, bt = cam.clientTop, left = sr && sr.width ? sr.left + sub.clientLeft : cr.left + bl;
    h.style.left = (left - rr.left - rail.clientLeft).toFixed(1) + "px";
    h.style.top = (cr.top + bt - rr.top - rail.clientTop).toFixed(1) + "px";
    h.style.width = (cr.right - bl - left).toFixed(1) + "px";
  }
  /* §161（10/18 Naoto「回収の数字の右が右端にかかって見える・予想と投資の間はせまいのに投資額と回収の間は空いている」）
     見出しの余白をそろえる＝投資額〜「回収」を全角1文字→0.6em／「予想」〜「投資」は最低0.3em／右端に金の光（drop-shadow 約8px）ぶんの余白。
     入らない日は従来どおり fitBandHead が字を縮める（余白も込みで測る）。②ワイプの上の帯（.winv）は今のまま。&bhgap=0 で旧 */
  var BHGAP = params.get("bhgap") !== "0";
  if (BHGAP) document.documentElement.classList.add("bhgap");
  // §163（10/19 Naoto「②の帯も投資額と回収が離れている」→「本番反映お願いします」）②ワイプの上の帯にも同じ詰め方＝既定ON・&bhwinv=0 で旧
  var BHWINV = BHGAP && params.get("bhwinv") !== "0";
  if (BHWINV) document.documentElement.classList.add("bhwinv");
  function setBandInv(el, text) {
    if (!el || el._biText === text) return;
    el._biText = text;
    var html = esc(text || "").replace(/(¥[0-9,]+|集計中)/g, '<span class="bi-v">$1</span>');
    if (BHGAP) html = html.replace("　", '<span class="bi-gap"></span>'); // §161 投資額と「回収」の間（全角スペース）を詰める＝文字列は不変（比較・カウントアップ用）
    // プラ転（9/26）＝回収＞投資の間は回収額を金色（同額・集計中は付かない）。カウントアップの途中も文字列で判定＝追い越した瞬間に金になる
    if (PLATEN) {
      var m = String(text || "").match(/投資 ¥([0-9,]+)　回収 ¥([0-9,]+)/);
      if (m && +m[2].replace(/,/g, "") > +m[1].replace(/,/g, "")) html = html.replace(/(回収 )<span class="bi-v">/, '$1<span class="bi-v pl-gold">');
    }
    el.innerHTML = html;
  }

  /* ══════════ プラ転（9/26 Naoto・要件定義§19） ══════════
     ・見出しの投資＝**発走したレースの投資だけ**（時刻表の発走時刻から加算・遅延も時刻表どおり・時刻表に無いレースは入力時点・
       結果の出たレースは必ず含む・日跨ぎ（state.date が前日）は全部含む）。回収・集計中は従来どおり derive の totals
     ・判定は**結果が入った瞬間だけ**（回収額か「結果の出たレースの投資」が変わったとき）。集計中は判定しない
       ＝結果が出た時点で精算済みの収支（結果の出たレースだけ）がマイナスなら「負けている人」→その後、画面の数字が回収＞投資になったらプラ転。
       一時的なへこみ（新しいレースの発走で投資が先に増えた）ではプラ転しない（Naotoの例：投資10,000回収12,000→追加5,000が的中＝非プラ転）
     ・1レース目の的中は非プラ転（一度も負けていない）／返還は収支不変／同額は非プラ／毎回出す（1日何回でも・打ち直しで出るのは許容）
     ・演出＝ピコーンのカウントアップが投資を追い越した瞬間に、帯の金フラッシュ＋「プラ転！」。&platen=0 で金色ごと止める */
  /* 🧪①トークのワイプ左右の黒い帯の活用（9/26 Naoto・モック段階・&talkbar=1）
     ①のワイプ穴は752×423・カメラは4:3（564×423）＝左右に94pxずつ黒が残る（9/26 配信のコマで実測＝映像 x854〜1417・穴 x760〜1512）。穴の中に画面側から重ねる（OBS作業なし）
     B＝各ワイプの左右の端をその人のメンバーカラーの帯に（&tbw=幅px・既定94）
     A＝2人配信のときは真ん中の2本（左ワイプの右端＋右ワイプの左端）をつなげて成績ボード（上段＝左の人・下段＝右の人）＝回収率（大）・的中数・投資・回収 */
  var TALKBAR = params.get("talkbar") === "1";
  var TB_W = +params.get("tbw") || 94;
  function renderTalkBars(seats) {
    var host = document.querySelector(".talk-cams");
    if (!host) return;
    host.style.setProperty("--tbw", TB_W + "px");
    var cams = { a: host.querySelector(".cam.slot-a"), b: host.querySelector(".cam.slot-b") };
    var both = !!(seats.a && seats.b);
    ["a", "b"].forEach(function (slot) {
      var cam = cams[slot];
      if (!cam) return;
      var rc = seats[slot];
      ["l", "r"].forEach(function (side) {
        var el = cam.querySelector(".tb-" + side);
        if (!el) { el = document.createElement("div"); el.className = "tb tb-" + side; cam.insertBefore(el, cam.firstChild); } // 先頭＝ネームプレートより下に描く
        // 空席は出走表のカードで穴ごと覆う＝帯は出さない／2人配信の内側は成績ボードが覆う
        var inner = both && ((slot === "a" && side === "r") || (slot === "b" && side === "l"));
        el.hidden = !rc || inner;
        if (rc) el.style.setProperty("--tbc", window.Derive.colorOf(rc.color) || "#444");
      });
    });
    var board = document.getElementById("talk-board");
    if (!board) { board = document.createElement("div"); board.id = "talk-board"; host.appendChild(board); }
    board.hidden = !both;
    if (!both) return;
    board.innerHTML = ["a", "b"].map(function (slot) {
      var rc = seats[slot];
      var t = headTotals(rc.id);
      var races = {};
      derived.hits.forEach(function (h) {
        if (h.racerName !== rc.name) return;
        var p = String(h.id).split("|");
        races[p.length >= 5 ? p[0] + "|" + p[1] : h.id] = 1;
      });
      var nHit = Object.keys(races).length;
      var rate = t.invest > 0 ? Math.round(t.refund / t.invest * 100) : null;
      var col = window.Derive.colorOf(rc.color) || "#444";
      return '<div class="tbd-card' + (rate !== null && rate >= 100 ? " plus" : "") + '" style="--tbc:' + col + '">' +
        '<div class="tbd-name txt-edge">' + esc(rc.name) + "</div>" +
        '<div class="tbd-rate-l">回収率</div>' +
        '<div class="tbd-rate">' + (rate === null ? "—" : rate + '<small>%</small>') + "</div>" +
        '<div class="tbd-row"><span>的中</span><b>' + nHit + "本</b></div>" +
        '<div class="tbd-row"><span>投</span><b>' + fmtYen(t.invest) + "</b></div>" +
        '<div class="tbd-row"><span>回</span><b>' + (t.pending ? "集計中" : fmtYen(t.refund)) + "</b></div>" +
        "</div>";
    }).join("");
  }
  var PLATEN = params.get("platen") !== "0";
  /* §164改2（10/19）ポン（.cu-bump＝cuBump 0.45秒）が終わったら印を外す＝付けたままだと金の回収額の animation が cuBump で上書きされ、
     キラーン（plShine）が次に回収額が変わるまで止まっていた（最初のカウントアップの後はずっと出ていなかった）。
     animationend は待たない＝画面に出ていない帯（①②③のほか）は動きが始まらず合図が来ない。0.6秒後に必ず外す（2回目のポンが来たら数え直し） */
  function cuBumpOff(v) { clearTimeout(v._cuBumpT); v._cuBumpT = setTimeout(function () { v.classList.remove("cu-bump"); }, 600); }
  /* §164（10/19 Naoto「プラスの金文字にキラーン」→「本番反映お願いします」）金の回収額に白い光の帯が左→右へ横切る（CSS だけ・8秒に1回・約1.5秒＝10/19 Naoto「8秒に1回・1.5秒」・旧5秒に1回0.8秒）。
     既定ON・&plshine=0 で旧。&shinesec=＝くり返しの秒数（既定8・横切る時間は周期の約19%） */
  if (PLATEN && params.get("plshine") !== "0") {
    document.documentElement.classList.add("plshine");
    if (+params.get("shinesec") > 0) document.documentElement.style.setProperty("--shine-sec", (+params.get("shinesec")) + "s");
  }
  if (params.get("zeroinv") === "0") window.DERIVE_ZEROINV_OFF = true; // §132 &zeroinv=0＝買目0点の投資も集計（旧）
  var platenSt = {}; // 配信者id → { refund, sInv, losing, armed }
  function headTotals(rid) {
    var bt = derived.totals[rid] || { invest: 0, refund: 0, pending: false };
    if (!PLATEN) return { invest: bt.invest, refund: bt.refund, pending: bt.pending, sInv: 0 };
    var inv = 0, sInv = 0, late = !!(state.date && state.date < todayStr()), now = nowSec();
    Object.keys(state.preds || {}).forEach(function (key) {
      var br = (state.preds[key] || {}).byRacer || {};
      if (!br[rid]) return;
      var v = window.Derive.resolvePred(state, key, rid).counted; // §132 noteでない買目0点は数えない
      if (!v) return;
      var done = !!(state.results && state.results[key]);
      var s = raceStartSecOf(key);
      if (done || late || s === null || now >= s) inv += v;
      if (done) sInv += v;
    });
    return { invest: inv, refund: bt.refund, pending: bt.pending, sInv: sInv };
  }
  /* 回収率の節目（9/26 Naoto・要件定義§20）＝200%から100%刻み→§154（10/17）150%から50%刻み（MS_START/MS_STEP）。考え方はプラ転と同じ：
     ・判定は結果の瞬間だけ・画面の数字（回収÷発走済み投資）が節目を**超えた**ら（ちょうどは出さない）
     ・節目ごとの「出せる状態」＝精算済みの回収率（結果の出たレースだけ）がその節目以下になったら戻る＝本当に割ってからまた超えたら何度でも
       （発走で一時的に下がって見えただけでは戻らない）
     ・1レース目の的中でも出す（1日の始まりは全節目が「出せる状態」）・一気に複数超えたら一番上だけ
     ・プラ転と重なったら「プラ転！」→「回収率○○%突破！」の順（popUntil で後ろへずらす）
     ・読み込み直後は、その時点の精算済み回収率より上の節目だけ「出せる状態」＝読み直しで過去の突破を再生しない */
  // 節目を出す最低のもうけ（円）。§154（10/17 Naoto）既定0＝もうけの条件は外し「投資の合計1万円以上」（MS_MIN_INVEST）だけに。
  //   §128 の投資条件が入ってからは、少額で派手に出る場面（9/26「1,000円が3,500円」）はそちらで防げている。&msmin=10000 で旧
  var MS_MIN_PROFIT = +(params.get("msmin") || 0);
  var MS_MIN_INVEST = params.get("msinv") !== null ? +params.get("msinv") : 10000; // §128 節目を出す最低の投資の合計（円）・&msinv=0で旧
  // §154（10/17 Naoto）節目は150%から50%刻み（150・200・250・300…）。&msstep=100 で旧（200%から100%刻み）
  var MS_STEP = params.get("msstep") === "100" ? 100 : 50;
  var MS_START = MS_STEP === 100 ? 200 : 150;
  function msElig(p, T) { return Object.prototype.hasOwnProperty.call(p.ms, T) ? p.ms[T] : T >= p.msInit; }
  function platenCheck(rid, ht) {
    if (!PLATEN) return;
    var p = platenSt[rid];
    var dispR = ht.invest > 0 ? ht.refund / ht.invest * 100 : 0;
    var setR = ht.sInv > 0 ? ht.refund / ht.sInv * 100 : 0;
    if (!p) { // 読み込み直後＝出さない
      platenSt[rid] = { refund: ht.refund, sInv: ht.sInv, losing: ht.refund - ht.sInv < 0, armed: false,
        ms: {}, msInit: setR, msArmed: 0, popUntil: 0 };
      return;
    }
    if (ht.pending) return; // 集計中＝回収が入るまで判定しない（入った瞬間を「結果の瞬間」として見る）
    if (ht.refund === p.refund && ht.sInv === p.sInv) return; // 結果・回収に変化なし（発走で投資が増えただけ等）
    p.refund = ht.refund; p.sInv = ht.sInv;
    if (ht.refund - ht.invest > 0 && p.losing) { p.losing = false; p.armed = true; }
    else if (ht.refund - ht.sInv < 0) p.losing = true;
    // 節目：超えたもののうち「出せる状態」だった一番上を出す。超えた節目は全部「出した」扱い
    var top = 0;
    for (var T = MS_START; T < dispR; T += MS_STEP) { if (msElig(p, T)) top = T; p.ms[T] = false; }
    Object.keys(p.ms).forEach(function (t) { if (!p.ms[t] && setR <= +t) p.ms[t] = true; }); // 本当に割った＝また出せる
    // もうけ（回収−投資）が MS_MIN_PROFIT 未満なら出さない（9/26 Naoto「1,000円が3,500円で派手なのは恥ずかしい」）。
    // 出さなかった節目も「出した」扱いのまま＝あとで額が増えても突破の瞬間でないので遅れて出さない。プラ転には下限なし
    if (top && ht.refund - ht.invest < MS_MIN_PROFIT) top = 0;
    // §128（10/7 Naoto）投資の合計（発走済み＝画面の数字）が MS_MIN_INVEST 未満でも出さない（もとき 投資2,000→回収12,100で600%突破が出た）
    if (top && ht.invest < MS_MIN_INVEST) top = 0;
    if (top > p.msArmed) p.msArmed = top;
    if (!REFPOP) { platenFire(rid); msFire(rid); } // ピコーンを止めている場合は即
  }
  /** 見出しの右上に大きな文字を出す共通処理（プラ転・節目）。帯の金フラッシュつき。
      文字の幅が席のパネルに収まらなければ字を縮める（「回収率1000%突破！」が①の左の席で画面外へ出ないように） */
  function bigPop(rid, cls, html, ms) {
    refpopBandInvs(rid).forEach(function (el) {
      var r = el.getBoundingClientRect();
      if (!r.width || !r.height) return; // 非表示のシーン
      var head = el.closest(".band-head");
      if (head) {
        head.classList.remove("pl-flash"); void head.offsetWidth; head.classList.add("pl-flash");
        setTimeout(function () { head.classList.remove("pl-flash"); }, 1700);
      }
      var pop = document.createElement("div");
      pop.className = cls;
      pop.innerHTML = html;
      pop.style.left = r.right + "px"; pop.style.top = r.top + "px";
      document.body.appendChild(pop);
      var panel = el.closest(".panel") || el.closest(".winv"); // §133 ②ワイプの上はワイプの幅に収める
      var avail = panel ? r.right - panel.getBoundingClientRect().left - 16 : r.right - 16;
      if (avail > 0 && pop.offsetWidth > avail) {
        pop.style.fontSize = (parseFloat(getComputedStyle(pop).fontSize) * avail / pop.offsetWidth).toFixed(1) + "px";
      }
      setTimeout(function () { if (pop.parentNode) pop.parentNode.removeChild(pop); }, ms + 300);
    });
  }
  function platenFire(rid) {
    var p = platenSt[rid];
    if (!p || !p.armed) return;
    p.armed = false;
    var wait = Math.max(0, p.popUntil - Date.now()); // 最高額のピコーン（§21）が消えきるまで待つ
    p.popUntil = Date.now() + wait + 3000; // 続く節目の演出は「プラ転！」が消え始めるころ（CSS 4s の75%）から
    setTimeout(function () { bigPop(rid, "platen-pop", "プラ転！", 4000); }, wait);
  }
  function msFire(rid) {
    var p = platenSt[rid];
    if (!p || !p.msArmed) return;
    var T = p.msArmed;
    p.msArmed = 0;
    var tier = T >= 1000 ? " t10" : T >= 500 ? " t5" : "";
    var dur = T >= 1000 ? 5000 : 4000;
    var wait = Math.max(0, p.popUntil - Date.now());
    p.popUntil = Date.now() + wait + dur * 0.75;
    setTimeout(function () {
      bigPop(rid, "platen-pop ms" + tier, '<span class="ms-l">回収率</span><span class="ms-b">' + T + "%突破！</span>", dur);
    }, wait);
  }

  /* 最高額更新（9/26 Naoto・要件定義§21）＝1レースの回収額（円）がその区分の最高を超えたら「最高額更新！」／同額なら「最高額タイ！」。
     ・区分＝昼と夜で別（pairBandOf＝開催区分→発走15時。ハイタッチ／乾杯の出し分けと同じ）。区分の中は配信者を問わず全員の的中が対象（二人合わせて）
     ・その区分の最初の的中は出さない／回収額1万円以上だけ／同じ更新で複数人（同じレースを2人的中等）なら額の大きい人だけ
     ・判定＝回収額が新しく入った（または増えた）瞬間。比べる相手は「今のデータ」の他の的中＝打ち直しで下がった記録は残らない
     ・順番＝プラ転→節目→最高額（ピコーンのカウントアップを数え終えたら・popUntil で前の演出の後ろへ）
     ・読み込み直後は今あるものを「見た」扱いにするだけ（読み直しで過去の更新を再生しない） */
  var REC_MIN = +(params.get("recmin") || 10000);
  var recSeen = null; // "場|R|配信者id" → 回収額
  function recCheck() {
    if (!PLATEN || !state) return;
    var cur = {};
    Object.keys(state.results || {}).forEach(function (key) {
      var rf = (state.results[key] || {}).refunds || {};
      Object.keys(rf).forEach(function (pid) { if (rf[pid] > 0) cur[key + "|" + pid] = rf[pid]; });
    });
    if (recSeen === null) { recSeen = cur; return; }
    var fresh = [];
    Object.keys(cur).forEach(function (id) { if (!(recSeen[id] >= cur[id])) fresh.push(id); });
    recSeen = cur;
    if (!fresh.length) return;
    var keyOf = function (id) { return id.split("|").slice(0, 2).join("|"); };
    var byBand = {};
    fresh.forEach(function (id) { var b = pairBandOf(keyOf(id)); (byBand[b] = byBand[b] || []).push(id); });
    Object.keys(byBand).forEach(function (b) {
      var ids = byBand[b], top = null, prev = 0, any = false;
      ids.forEach(function (id) { if (!top || cur[id] > cur[top]) top = id; });
      Object.keys(cur).forEach(function (id) {
        if (ids.indexOf(id) >= 0 || pairBandOf(keyOf(id)) !== b) return;
        any = true;
        if (cur[id] > prev) prev = cur[id];
      });
      var amt = cur[top];
      if (!any || amt < REC_MIN || amt < prev) return; // 区分の最初の的中・1万円未満・記録に届かない
      var rid = top.split("|").slice(2).join("|");
      var ps = platenSt[rid];
      if (!ps) return;
      ps.recArmed = { amt: amt, tie: amt === prev, band: b };
      if (!REFPOP) recFire(rid);
    });
  }
  /* §98（9/29 Naoto「最高額更新って何の？ってなる」）＝昼は「本日の最高回収額！」・夜は「今夜の最高回収額！」（記録は昼夜で別に数える＝言葉を合わせる）。
     同額は「…タイ！」 */
  function recLabel(r) { return (r && r.band === "night" ? "今夜" : "本日") + "の最高回収額" + (r && r.tie ? "タイ！" : "！"); }
  function recFire(rid) {
    var p = platenSt[rid];
    if (!p || !p.recArmed) return;
    var r = p.recArmed;
    p.recArmed = null;
    var wait = Math.max(0, p.popUntil - Date.now());
    p.popUntil = Date.now() + wait + 3000;
    setTimeout(function () {
      bigPop(rid, "platen-pop rec", '<span class="ms-l">' + recLabel(r) + '</span><span class="ms-b">' + fmtYen(r.amt) + "</span>", 4000);
    }, wait);
  }
  /** 見出しの投資/回収を2秒ごとに取り直す（9/26）＝発走時刻で投資が増えるのは state の変化を伴わないため。
      文字列が変わったときだけ書き換え＋幅合わせ。ピコーン中は refundHeaderText が表示を保持するので干渉しない */
  function refreshBandInvs() {
    if (!PLATEN || !state || !derived) return;
    var seats = seatMap();
    ["a", "b"].forEach(function (slot) {
      var rc = seats[slot];
      if (!rc) return;
      ["band-", "tband-", "kband-", "winv-"].forEach(function (bp) { // winv-＝§133 ②ワイプの上
        var el = $(bp + "inv-" + slot);
        if (!el) return;
        var before = el._biText;
        setBandInv(el, refundHeaderText(rc, derived.totals[rc.id] || { invest: 0, refund: 0 }));
        /* §133 ②は画面に出たときに幅を合わせ直す（隠れている間は測れない） */ if (el._biText !== before || bp === "winv-") { var head = el.closest(".band-head"); if (head) fitBandHead(head); }
      });
    });
  }
  setInterval(refreshBandInvs, 2000);
  function refundHeaderText(rc, bt) {
    /* 10/26 Naoto「強制更新で回収額が0からカウントアップし直して音も鳴った」＝起動直後の1回目の描画は既定の state（しょーた・ピーター着席・回収0）で走る
       → その0をカウントアップの起点（refAnim）・プラ転・最高額の記憶にしていた。本物の state を一度受け取るまでは何も覚えない */
    if (rc && !stateApplied) return "投資 " + fmtYen(bt.invest) + "　回収 " + (bt.pending ? "集計中" : fmtYen(bt.refund));
    if (rc) { bt = headTotals(rc.id); platenCheck(rc.id, bt); recCheck(); refixDetect(rc); }
    var normal = "投資 " + fmtYen(bt.invest) + "　回収 " + (bt.pending ? "集計中" : fmtYen(bt.refund));
    if (!REFPOP || !rc) return normal;
    var a = refAnim[rc.id];
    if (!a) { a = refAnim[rc.id] = { shown: bt.pending ? null : bt.refund, text: normal, target: null, waiting: false, running: false }; return normal; }
    if (a.waiting || a.running) { // 演出待ち・カウント中＝目標だけ最新にして表示は保持
      if (!bt.pending && a.target !== null && bt.refund > a.target) a.target = bt.refund;
      else if (REFIX && !bt.pending && refixAt[rc.id] && (a.waiting ? a.target !== bt.refund : a.runTo !== bt.refund)) a.target = bt.refund; // 確定し直し＝減る方向も
      return a.text;
    }
    if (bt.pending) { a.text = normal; return normal; } // 集計中＝数字は出さない（shown は最後の数値のまま）
    if (REFIX && a.shown !== null && bt.refund < a.shown && refixAt[rc.id] && Date.now() - refixAt[rc.id] < 15000) {
      a.target = bt.refund; a.waiting = true; a.invest = bt.invest; // 確定し直しで減った＝バッジの後に「−¥」でカウントダウン
      setTimeout(function () { refpopWait(rc.id); }, 300);
      return a.text;
    }
    if (a.shown === null || bt.refund <= a.shown) { // 初回・減額・同額＝即差し替え
      a.shown = bt.refund; a.text = normal;
      if (platenSt[rc.id] && (platenSt[rc.id].armed || platenSt[rc.id].msArmed || platenSt[rc.id].recArmed)) setTimeout(function () { platenFire(rc.id); msFire(rc.id); recFire(rc.id); }, 0); // カウントアップが無い増え方＝その場で（プラ転→節目→最高額の順）
      return normal;
    }
    a.target = bt.refund; a.waiting = true; // 増えた＝演出後にピコーン
    a.invest = bt.invest;
    // ⚠️ここは renderAll の途中＝的中演出（checkNewHits→fireHitFx）は**この後**に走り、そこで __fxBadgeAt が置かれる。
    //   直ちに判定すると古い __fxBadgeAt を見て「演出なし」と誤って即ピコーンになる（9/25 ハーネスで実測）→ 300ms 置いてから見る
    setTimeout(function () { refpopWait(rc.id); }, 300);
    return a.text;
  }
  /** 確定し直しの検出（REFIX）＝すでに回収が入っていたレースの額が変わった。1回目のピコーン待ちの間なら行き先の差し替えだけ */
  function refixDetect(rc) {
    if (!REFIX || !rc) return;
    var cur = {};
    Object.keys(state.results || {}).forEach(function (k) {
      var v = (((state.results[k] || {}).refunds) || {})[rc.id];
      if (v > 0) cur[k] = v;
    });
    var prev = refPrev[rc.id];
    refPrev[rc.id] = cur;
    if (!prev) return; // 読み込み直後＝覚えるだけ
    var ch = null;
    Object.keys(cur).forEach(function (k) { if (prev[k] > 0 && prev[k] !== cur[k]) ch = k; });
    if (!ch) return;
    var a = refAnim[rc.id];
    if (a && a.waiting) return;
    refixAt[rc.id] = Date.now();
    refixBadge(rc, ch);
  }
  /** 確定し直しのとき的中バッジだけ出し直す（前奏・演出なし）。回収のピコーンはこのバッジの0.5秒後（__fxBadgeAt） */
  function refixBadge(rc, k) {
    var seats = seatMap();
    var slot = seats.a && seats.a.id === rc.id ? "a" : seats.b && seats.b.id === rc.id ? "b" : null;
    if (!slot) return;
    var hs = (derived.hits || []).filter(function (h) {
      var p = String(h.id).split("|");
      return p.length >= 5 && p[0] + "|" + p[1] === k && p[2] === rc.id;
    });
    if (!hs.length) return;
    var h = mergeHits(hs), key = memberKey(rc);
    window.__fxBadgeAt = Math.max(window.__fxBadgeAt || 0, Date.now());
    showBadgeAt(slot, h, key, HIT_FX_MS); // §157 席替えでついて行くバッジとして出す（中身は従来と同じ＝枠の光＋バッジ）
  }
  function refpopWait(rid) {
    var a = refAnim[rid];
    if (!a || !a.waiting) return;
    var at = (window.__fxBadgeAt || 0) + REFPOP_AFTER_BADGE_MS;
    if (Date.now() < at) { setTimeout(function () { refpopWait(rid); }, Math.min(500, at - Date.now())); return; }
    a.waiting = false;
    refpopRun(rid);
  }
  function refpopBandInvs(rid) { // その人が今座っている席の見出し（①②③）のうち画面に出ているもの
    var seats = seatMap(), out = [];
    ["a", "b"].forEach(function (slot) {
      if (!seats[slot] || seats[slot].id !== rid) return;
      ["tband-", "band-", "kband-", "winv-"].forEach(function (bp) {
        var el = $(bp + "inv-" + slot);
        if (el) out.push(el);
      });
    });
    return out;
  }
  /* §187（11/10 Naoto）的中で回収額がカウントアップしている間、回収額のところをメンバーカラーの上矢印が下から上へ流れる（すべての的中・増えたときだけ）。
     矢印はシーン（.scene）の直下に置く（.cuarrow）＝見出しの中身はカウントのたびに描き直すので、中に入れると消える。数字の裏を通す（下の cu-top）。
     位置は出すたびに回収額（最後の .bi-v）を測る＝桁が増えて幅が変わってもついていく。数字が止まったら新しい矢印は出さない（流れている分は約0.9秒で消える）。
     &cuarrow=0 で出さない／&cuarrowms=＝矢印を出す間隔（ミリ秒・既定110） */
  var CUARROW = params.get("cuarrow") !== "0";
  var CUARROW_MS = +params.get("cuarrowms") > 0 ? +params.get("cuarrowms") : 110;
  var CUARROW_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 120"><path d="M50 6 L94 56 H68 V114 H32 V56 H6 Z" fill="currentColor" stroke="#fff" stroke-width="9" stroke-linejoin="round"/></svg>';
  function cuArrowTick(rid, a) {
    var now = Date.now();
    if (a._arAt && now - a._arAt < CUARROW_MS) return;
    a._arAt = now;
    // 色＝その人のメンバーカラー（白フチつき＝同じ色の帯の上でも形が分かる）
    var seats = seatMap(), rc = seats.a && seats.a.id === rid ? seats.a : seats.b && seats.b.id === rid ? seats.b : null;
    var col = (rc && window.Derive.colorOf(rc.color)) || "#22d45a";
    refpopBandInvs(rid).forEach(function (el) {
      var vs = el.querySelectorAll(".bi-v"), v = vs[vs.length - 1]; // 最後の金額＝回収
      var scene = el.closest(".scene");
      if (!v || !scene) return;
      var r = v.getBoundingClientRect();
      if (!r.width || !r.height) return; // 非表示のシーン
      // 矢印は数字の裏を通す＝シーンの中に置き（.cuarrow z5）、数えている間だけ見出しの金額を手前へ（.cu-top z6）。
      //   ②ワイプの上の帯（.winv z6・中を切り抜く）は帯ごと手前＝矢印は帯の裏から上へ出てくる
      el.classList.add("cu-top");
      clearTimeout(el._cuTopT); el._cuTopT = setTimeout(function () { el.classList.remove("cu-top"); }, 1300);
      var s = r.height * (0.5 + Math.random() * 0.3); // 矢印の幅＝数字の高さの5〜8割
      var ar = document.createElement("div");
      ar.className = "cuarrow";
      ar.style.color = col;
      ar.innerHTML = CUARROW_SVG;
      ar.style.width = s.toFixed(1) + "px"; ar.style.height = (s * 1.2).toFixed(1) + "px";
      // 横＝回収額の幅（左右に少しはみ出す）のどこか／縦＝数字の下端あたりから出て、上へ抜ける
      ar.style.left = (r.left - s * 0.5 + Math.random() * r.width).toFixed(1) + "px";
      ar.style.top = (r.bottom - s * 0.9).toFixed(1) + "px";
      ar.style.setProperty("--rise", (-(r.height * 1.5 + s)).toFixed(1) + "px");
      scene.appendChild(ar);
      setTimeout(function () { if (ar.parentNode) ar.parentNode.removeChild(ar); }, 1000); // CSS 0.9s＋余裕
    });
  }
  function refpopRun(rid) {
    var a = refAnim[rid];
    if (!a || a.running || a.target === null) return;
    var bt = headTotals(rid); // 投資＝発走したレースまで（プラ転・9/26）
    var from = a.shown || 0, to = a.target, delta = to - from;
    a.running = true; a.target = null; a.runTo = to;
    var invs = refpopBandInvs(rid);
    var textOf = function (v) { return "投資 " + fmtYen(bt.invest) + "　回収 " + fmtYen(Math.round(v)); };
    // 最終値で先に幅合わせ（fitBandHead は見出し要素を取る）
    invs.forEach(function (el) { setBandInv(el, textOf(to)); var head = el.closest(".band-head"); if (head) fitBandHead(head); setBandInv(el, a.text); });
    // ピコーン＝見えている見出しの「回収」の上に浮かべる
    /* 最高額更新（§21・9/26 Naoto「＋¥が出るタイミングで」）＝同じ場所なので重ねず、ピコーン自体をシルバーの
       「最高額更新！＋¥30,000」に置き換える（ここで recArmed を使い切る＝後続のプラ転・節目より前に出る）。
       金額は記録の額（そのレースの回収）。1回の更新で複数レース分が入り差額と違うときは「＋」を付けない */
    var ps0 = platenSt[rid], rec = ps0 && ps0.recArmed;
    if (rec) {
      ps0.recArmed = null;
      ps0.popUntil = Date.now() + 4600; // 2段で背が高い＝プラ転・節目はこのピコーンが上へ抜けてから（CSS refpop 5s の終盤）
      invs.forEach(function (el) { var head = el.closest(".band-head"); if (head && head.getBoundingClientRect().width) { head.classList.remove("pl-flash"); void head.offsetWidth; head.classList.add("pl-flash"); setTimeout(function () { head.classList.remove("pl-flash"); }, 1700); } });
    }
    invs.forEach(function (el) {
      var r = el.getBoundingClientRect();
      if (!r.width || !r.height) return; // 非表示のシーン
      var pop = document.createElement("div");
      pop.className = "refpop" + (rec ? " rec" : "") + (delta < 0 ? " minus" : "");
      if (rec) pop.innerHTML = '<span class="ms-l">' + recLabel(rec) + '</span><span class="ms-b">' +
        (rec.amt === delta ? "＋" : "") + fmtYen(rec.amt) + "</span>";
      else pop.textContent = delta < 0 ? "−" + fmtYen(-delta) : "＋" + fmtYen(delta);
      pop.style.left = r.right + "px"; pop.style.top = r.top + "px";
      document.body.appendChild(pop);
      // §133 ②ワイプの上から出すピコーンは①の約半分の字（99px→54px）＋ワイプの幅に収める（①の大きさだと左の列・上のタイマーまで覆った）
      var wCam = el.closest(".winv"); // 追補4＝帯の幅に収める
      if (wCam) {
        pop.style.fontSize = "54px";
        var wAvail = r.right - wCam.getBoundingClientRect().left - 16;
        if (wAvail > 0 && pop.offsetWidth > wAvail) pop.style.fontSize = (54 * wAvail / pop.offsetWidth).toFixed(1) + "px";
      }
      setTimeout(function () { if (pop.parentNode) pop.parentNode.removeChild(pop); }, 5400); // CSS 5s＋余裕
    });
    var t0 = Date.now() + REFPOP_POP_LEAD_MS;
    // §159 カウントアップの音（回収が増えたときだけ）。万車の的中のあとなら「大きい的中」の音
    var cuOn = CUSND && delta > 0, cuBig = false, cuLp = null, cuLast = null, cuEnded = false;
    if (cuOn) {
      cuBig = !!(cuManche[rid] && Date.now() - cuManche[rid] < 180000); delete cuManche[rid];
      setTimeout(cuDun, Math.max(0, REFPOP_POP_LEAD_MS - CU_DUN_LEAD_MS)); // カウント開始の0.4秒前に「ドゥン」
    }
    (function step() {
      var p = Math.min(1, Math.max(0, (Date.now() - t0) / REFPOP_COUNT_MS));
      var e = 1 - Math.pow(1 - p, 3); // ease-out
      var cur = from + delta * e;
      // §159 音ありのときは、数字が見た目で動かなくなった（ease-out の最後）ところで終わりにする＝音と数字を同時に止める（試聴ページと同じ）
      if (cuOn && p < 1) { var sv = Math.round(cur); if (sv === cuLast && p > 0.6) p = 1; cuLast = sv; }
      if (cuOn && p > 0 && !cuLp && !cuEnded) cuLp = cuLifeStart(); // カウント開始と同時に「とぅるるる」
      a.text = textOf(p >= 1 ? to : cur);
      refpopBandInvs(rid).forEach(function (el) { setBandInv(el, a.text); });
      if (CUARROW && delta > 0 && p > 0 && p < 1) cuArrowTick(rid, a); // §187 数字が増えている間だけ緑の上矢印
      // プラ転＝カウントアップが投資を追い越した瞬間（9/26 Naoto「的中演出→ピコーン→投資を追い越したところでプラ転」）
      var ps = platenSt[rid], shownV = Math.round(p >= 1 ? to : cur);
      if (ps && ps.armed && shownV > bt.invest) { if (cuOn) cuPikon(); platenFire(rid); } // §159 プラ転の瞬間に「ピコーン」
      // 回収率の節目（§20）＝カウントアップが「投資×節目%」を追い越した瞬間。プラ転と重なれば msFire がプラ転の後ろへずらす
      if (ps && ps.msArmed && shownV * 100 > bt.invest * ps.msArmed) { if (ps.armed) { if (cuOn) cuPikon(); platenFire(rid); } msFire(rid); }
      // ⚠️requestAnimationFrame ではなく 33ms のタイマー（9/25）＝rAF は見えていないページ・ヘッドレスで間引かれ、
      //   「消える1秒前に開始」が8秒後にずれた（ハーネス実測）。OBSのブラウザソースでも同じ間引きが起こりうる
      if (p < 1) { setTimeout(step, 33); return; }
      if (cuOn && !cuEnded) { // §159 止まった瞬間＝「とぅるるる」をピタッと止めて「チャリーン」＋回収額をポン
        cuEnded = true;
        var cuEndT = cuLp ? cuLp.stop() : null;
        cuLp = null;
        var cuBump = function () {
          refpopBandInvs(rid).forEach(function (el) {
            var vs = el.querySelectorAll(".bi-v"), v = vs[vs.length - 1]; // 最後の金額＝回収
            if (v) { v.classList.remove("cu-bump"); void v.offsetWidth; v.classList.add("cu-bump"); cuBumpOff(v); }
          });
        };
        if (CUDREAM) { // §169 ブルルが止まった瞬間（間0秒）に決定音・ポンは1回＝決定音の頭＋0.05秒＋PCの音の出遅れ
          var cdAt = audioCtx ? Math.max(cuEndT || 0, audioCtx.currentTime) : 0;
          cuDecide(cdAt, cuBig);
          var cdLat = audioCtx ? (audioCtx.outputLatency || audioCtx.baseLatency || 0) : 0;
          setTimeout(cuBump, (audioCtx ? Math.max(0, cdAt - audioCtx.currentTime) : 0) * 1000 + (cdLat + CU_BUMP_DLY) * 1000);
        } else if (CUKATA) { // §165改 最後の粒の鳴り終わり＋一拍で「ティンるんてぃんるん」・ポンは音に合わせて（2回）
          var cuAt = (audioCtx && cuEndT ? Math.max(cuEndT, audioCtx.currentTime) : (audioCtx ? audioCtx.currentTime : 0)) + CU_TIN_GAP;
          var cuWait = audioCtx ? Math.max(0, (cuAt - audioCtx.currentTime) * 1000) : CU_TIN_GAP * 1000;
          cuTinrun(cuAt);
          setTimeout(cuBump, cuWait);
          if (CU_BUMP2) setTimeout(cuBump, cuWait + 520);
        } else { cuChime(cuBig); cuBump(); }
      }
      a.shown = to; a.running = false;
      if (a.target !== null && (REFIX ? a.target !== a.shown : a.target > a.shown)) { a.waiting = true; refpopWait(rid); } // カウント中にさらに増えた（REFIX＝確定し直しで減った時も）
    })();
  }
  if (DEBUG) window.__refpop = { anim: refAnim, run: refpopRun };

  /** 🧪燃える枠を点けるか（&nfire=1＝そのレースが note予想／&nfire=all＝配信者がいてレースがあれば全部）。NFIRE無しは常に false */
  function noteFireOn(rc, k) {
    if (!NFIRE || !rc || !k) return false;
    if (NFIRE === "all") return true;
    var p = window.Derive.resolvePred(state, k, rc.id);
    return !!(p && p.entry.isNote);
  }


  /* #65（12/20 Naoto「ウザくならなすぎる程度」）買目を入れた・直したときに控えめに動かす＝①トーク（tband-）・③展開（kband-）だけ。
     ・描き直しのたびに state の予想を前回と見比べる（文字が変わった人×レースだけ行を読み直す）
     ・新しく出た行＝「入れた」の動き／前からあった行が変わった＝「直した」の動き（入れたより弱い）／投資額が変わった＝合計欄に「直した」（初めて入れたときは「入れた」）
     ・コンソールは1文字ごとに配信画面へ出す＝最後に打ってから2.5秒以内の変化は「打っている途中」として動かさない（何度も動かない）
     ・描き直しで要素が作り直されても、始まった時刻から負の遅れで続きを流す（途中から始め直さない）
     ・行の大きさは fitPredLines が transform で合わせている＝動きは translate／opacity／filter だけ（transform を触らない）
     &by65=0 で旧。見本＝入れたとき &by65=a|b|c|d ／ 直したとき &by65f=a|b|c */
  var BY65 = params.get("by65") !== "0";
  var BY65IN = /^[abcd]$/.test(params.get("by65") || "") ? params.get("by65") : "a";
  // 直したとき n＝行には何も付けない（chip なら打ち足した札だけふわっと）・金額は新しい金額がふわっと（12/20 Naoto「2a〜2c は全部びみょう」）
  var BY65FX = /^[abcn]$/.test(params.get("by65f") || "") ? params.get("by65f") : "n"; // ✅12/20 Naoto決定＝n
  var BY65_W = 2500; // 打っている途中とみなす間（ms）
  /* 入れたときの「いつ動かすか」（12/20 Naoto「1と2両方みたい」）＝&by65u=
     line（既定）＝行が出た瞬間（1文字目）に行ごと／chip＝足された札（車番・−）を1つずつ／
     ok＝書きかけはそのまま・買目が成立した瞬間に行が少し浮いて戻る／okdim＝書きかけは薄く・成立した瞬間にふわっと濃くなる */
  var BY65U = /^(line|chip|ok|okdim)$/.test(params.get("by65u") || "") ? params.get("by65u") : "chip"; // ✅12/20 Naoto決定＝chip（4 1文字ずつふわっと）
  var BY65OK = BY65U === "ok" || BY65U === "okdim";
  var BY65_D = { "in": BY65OK ? 650 : { a: 500, b: 420, c: 900, d: 1000 }[BY65IN], fix: { a: 700, b: 380, c: 1000, n: 380 }[BY65FX], chip: 380 };
  if (BY65) { document.documentElement.classList.add("by65-in-" + BY65IN, "by65-fx-" + BY65FX, "by65-u-" + BY65U); }
  var by65Raw = null, by65Mem = {}, by65Marks = {}, by65Wip = {}, by65Chip = {}, by65Loop = false, by65T0 = Date.now();
  function by65Sig(e) { return [e.text || "", e.investInput || 0, e.oreTachi || "", e.defaultType || "", e.isNote ? 1 : 0].join("\u0001"); }
  function by65Read(k, id) {
    var rp = window.Derive.resolvePred(state, k, id);
    if (!rp) return { lines: [], oks: [], ore: "", inv: 0 };
    var ls = rp.parsed.lines.filter(function (l) { return (l.ok && !l.allDup) || isTypingLine(l); });
    return {
      lines: ls.map(function (l) { return String(l.raw).trim(); }), oks: ls.map(function (l) { return !!l.ok; }),
      ore: String(rp.entry.oreTachi || "").trim(), inv: rp.invest || 0
    };
  }
  function by65Fresh(rk, cur, now) { // 最初の1回＝今の姿を覚えるだけ（動かさない）
    by65Mem[rk] = { lines: cur.lines.map(function (s, j) { return { s: s, ok: cur.oks[j], edit: 0, mk: null, isNew: false, fired: true, born: 0 }; }), ore: cur.ore, oreEdit: 0, oreMk: null, inv: cur.inv, invEdit: 0, invMk: null };
  }
  function by65Diff(rk, cur, now) {
    var p = by65Mem[rk] || { lines: [], ore: "", oreEdit: 0, oreMk: null, inv: 0, invEdit: 0, invMk: null };
    var used = p.lines.map(function () { return false; }), out = cur.lines.map(function () { return null; });
    cur.lines.forEach(function (s, j) { // ①同じ文字の行はそのまま
      for (var i = 0; i < p.lines.length; i++) if (!used[i] && p.lines[i].s === s) { used[i] = true; out[j] = p.lines[i]; return; }
    });
    var restP = []; p.lines.forEach(function (o, i) { if (!used[i]) restP.push(o); });
    cur.lines.forEach(function (s, j) { // ②残りは前から順に組にする＝変わった行／組の相手が無い＝新しい行
      if (out[j]) return;
      var o = restP.shift(), ok = cur.oks[j];
      if (!o) { // 新しい行
        var fire = BY65U === "line" || (BY65OK && ok);
        out[j] = { s: s, ok: ok, edit: now, isNew: true, fired: fire || BY65U === "chip", born: now, mk: fire ? { kind: "in", at: now } : null };
        return;
      }
      var n1 = { s: s, ok: ok, edit: now, isNew: o.isNew, fired: o.fired, born: o.born, mk: o.mk };
      if (o.isNew && !o.fired) { // ok／okdim＝入れている途中の行が初めて成立した瞬間（間が空いても「入れている途中」のまま）
        if (ok) { n1.fired = true; n1.mk = { kind: "in", at: now }; }
      } else if (!(o.edit && now - o.edit < BY65_W)) {
        n1.mk = BY65FX === "n" ? null : { kind: "fix", at: now }; n1.isNew = false; // 前からあった行を直した
      }
      out[j] = n1;
    });
    out.forEach(function (o, j) { if (o.ok !== cur.oks[j]) o.ok = cur.oks[j]; });
    var n = { lines: out, ore: cur.ore, oreEdit: p.oreEdit, oreMk: p.oreMk, inv: cur.inv, invEdit: p.invEdit, invMk: p.invMk };
    if (cur.ore !== p.ore && cur.ore) {
      n.oreMk = p.oreEdit && now - p.oreEdit < BY65_W ? p.oreMk : { kind: p.ore ? "fix" : "in", at: now };
      n.oreEdit = now;
    }
    if (cur.inv !== p.inv && cur.inv > 0) {
      n.invMk = p.invEdit && now - p.invEdit < BY65_W ? p.invMk : { kind: p.inv > 0 ? "fix" : "in", at: now };
      n.invEdit = now;
    }
    by65Mem[rk] = n;
  }
  function by65Scan() {
    if (!BY65 || !state || !state.preds) return;
    // 開いた直後（起動時の仮の state→本物が届く）は覚えるだけ＝ページを開いたとたんに全部の行が動かない
    var now = Date.now(), raw = {}, first = by65Raw === null || now - by65T0 < 3000;
    Object.keys(state.preds).forEach(function (k) {
      var br = (state.preds[k] || {}).byRacer || {};
      Object.keys(br).forEach(function (id) { raw[id + "|" + k] = by65Sig(br[id] || {}); });
    });
    Object.keys(raw).forEach(function (rk) {
      if (!first && by65Raw[rk] === raw[rk]) return;
      var i = rk.indexOf("|"), cur = by65Read(rk.slice(i + 1), rk.slice(0, i));
      if (first) by65Fresh(rk, cur, now); else by65Diff(rk, cur, now);
    });
    by65Raw = raw;
    by65Marks = {}; by65Wip = {};
    Object.keys(by65Mem).forEach(function (rk) {
      var m = by65Mem[rk];
      m.lines.forEach(function (o, j) {
        if (o.mk && now - o.mk.at < BY65_D[o.mk.kind]) by65Marks[rk + "|" + j] = o.mk;
        if (BY65U === "okdim" && !o.ok) by65Wip[rk + "|" + j] = 1; // 書きかけ＝薄く
        if (BY65U === "chip" && o.isNew && now - o.born < 800) by65Wip[rk + "|" + j] = 2; // 出たばかりの行＝札を全部「新しい」と数える
      });
      if (m.oreMk && now - m.oreMk.at < BY65_D[m.oreMk.kind]) by65Marks[rk + "|o"] = m.oreMk;
      if (m.invMk && now - m.invMk.at < BY65_D[m.invMk.kind]) by65Marks[rk + "|m"] = m.invMk;
    });
  }
  function by65Tag(h, rc, k) {
    if (!BY65 || !rc || !k || !h) return h;
    var pre = esc(rc.id + "|" + k + "|"), i = 0;
    return h.replace(/<div class="(pred-line|ore-row|buy-meta bm-total)/g, function (m, c) {
      var id = c === "ore-row" ? "o" : c.indexOf("buy-meta") === 0 ? "m" : String(i++);
      return '<div data-b65="' + pre + id + '" class="' + c;
    });
  }
  function by65MetaTag(el, rc, key) {
    if (BY65 && rc && key && /^(tband|kband)-meta-/.test(el.id || "")) el.setAttribute("data-b65", rc.id + "|" + key + "|m");
    else el.removeAttribute("data-b65");
  }
  // chip＝札（車番・−・全・BOX）を前回の並びと比べ、後ろに足された札だけ1つずつふわっと。出たばかりの行は札を全部「新しい」と数える
  var BY65_TOK = /(^|\s)(car|pl-sep|pl-all|pl-box|pl-type|pl-txt)(\s|$)/;
  function by65ChipApply(el, attr, now) {
    var box = el.querySelector(".pl-chips") || el, live = false;
    var toks = Array.prototype.filter.call(box.children, function (t) { return BY65_TOK.test(t.className || ""); });
    var keys = toks.map(function (t) { return t.className.split(" ")[0] + t.textContent; });
    var rec = by65Chip[attr];
    if (!rec) {
      var j = +attr.slice(attr.lastIndexOf("|") + 1), m = by65Mem[attr.slice(0, attr.lastIndexOf("|"))];
      var it = m && m.lines[j], born = by65Wip[attr] === 2 && it ? it.born : 0;
      rec = by65Chip[attr] = { keys: keys, times: keys.map(function () { return born; }) };
    } else if (rec.keys.join("\u0001") !== keys.join("\u0001")) {
      var p = 0; while (p < keys.length && p < rec.keys.length && keys[p] === rec.keys[p]) p++;
      rec.times = rec.times.slice(0, p).concat(keys.slice(p).map(function () { return now; }));
      rec.keys = keys;
    }
    toks.forEach(function (t, i) {
      var at = rec.times[i];
      if (!at || now - at >= BY65_D.chip) { if (t.__b65at) { t.classList.remove("by65-chip"); t.__b65at = 0; } return; }
      live = true;
      if (t.__b65at === at) return;
      t.style.animationDelay = -(now - at) + "ms";
      t.classList.add("by65-chip");
      t.__b65at = at;
    });
    return live;
  }
  function by65Apply() {
    if (!BY65) return;
    var now = Date.now(), live = false;
    Array.prototype.forEach.call(document.querySelectorAll("[data-b65]"), function (el) {
      var host = /^(tband|kband)-/.test(el.id || "") ? el : el.closest('[id^="tband-pred-"],[id^="kband-pred-"]');
      if (!host) return;
      var attr = el.getAttribute("data-b65");
      if (BY65U === "okdim") el.classList.toggle("by65-wip", by65Wip[attr] === 1);
      if (BY65U === "chip" && /\|\d+$/.test(attr) && by65ChipApply(el, attr, now)) live = true;
      var mk = by65Marks[attr];
      var gone = !mk || now - mk.at >= BY65_D[mk.kind];
      if (gone) { if (el.__b65at) { el.classList.remove("by65-in", "by65-fix"); el.style.animationDelay = ""; el.__b65at = 0; } return; }
      live = true;
      if (el.__b65at === mk.at && el.classList.contains("by65-" + mk.kind)) return;
      el.classList.remove("by65-in", "by65-fix");
      void el.offsetWidth;
      el.style.animationDelay = -(now - mk.at) + "ms";
      el.classList.add("by65-" + mk.kind);
      el.__b65at = mk.at;
    });
    if (live && !by65Loop) { by65Loop = true; setTimeout(function () { by65Loop = false; by65Apply(); }, 150); }
  }
  function renderPreds() {
    by65Scan(); // #65
    oddsSeq++; // 買目オッズ（§13）＝この描画で oddsHtml を通ったレースが「今画面に出ている」レース
    var key = currentKey();
    var mainName = state.venues[state.activeVenue] ? state.venues[state.activeVenue].name : "";
    // §58 ②（band-）とNEXT枠の基準＝放送のレース。①（tband-・talkKeys）と③（kband-）はトークのレース（key）のまま
    var bKey = broadcastKey();
    bcastLast = bKey;
    var bRace = SPLIT ? broadcastRaceObj() : null;
    if (SPLIT) mainName = bKey ? bKey.split("|")[0] : "";
    // トークの表示レース＝配信者ごとの固定リスト（8/6 FB3・state.talkRaces・最大3場）。
    // コンソールの操作用の場切替に引きずられない。旧データ（talkRaces無し）はメイン＋人別サブで互換
    // 並び＝開催の早い順（1Rの発走が早い順・選手DBと同じ定義）＝2場は左→右、3場は左→右上→右下が基準
    // （9/26 Naoto「押した順だと左右の人で場の並びが逆になり分かりづらい」→押した順は廃止）
    function venueFirstSec(name) {
      var sec = null;
      if (timetable) (timetable.venues || []).forEach(function (tv) {
        if (tv.name !== name || sec !== null) return;
        (tv.races || []).forEach(function (r) { var s = timeToSec(r.start); if (s !== null && (sec === null || s < sec)) sec = s; });
      });
      return sec;
    }
    function byHeldOrder(a, b) { // 時刻が取れない場は本日の場の並びで後ろへ（sortは安定）
      var sa = venueFirstSec(a), sb = venueFirstSec(b);
      if (sa !== null && sb !== null && sa !== sb) return sa - sb;
      if ((sa === null) !== (sb === null)) return sa === null ? 1 : -1;
      var vi = function (n) { for (var i = 0; i < state.venues.length; i++) if (state.venues[i].name === n) return i; return 999; };
      return vi(a) - vi(b);
    }
    function talkKeysOf(rc) {
      if (!rc) return key ? [key] : [];
      if (TALKAUTO) {
        /* §59 各場の今のトークのレース（場・レースのR）に、その人の買目・俺たち目・投資・note予想のどれかがあれば出す。
           4場以上に入力があれば締切が近い3場（発走前を発走の早い順→発走済みは新しい順）。画面の並びは従来どおり開催の早い順 */
        var now = nowSec(), cand = [];
        // 🧪§109（10/1 Naoto）的中演出の間（①の出走表が的中レースへ一時切替している間）は、その場の予想枠も的中レースに
        //（トークのレースはもう次のRへ進んでいる）。その人に的中レースの入力が無ければ今のレースのまま
        var slh = TKHIT && SCENE === "talk" ? slHitNow() : null, slp = slh ? slh.key.split("|") : null;
        state.venues.forEach(function (v) {
          var r = state.currentRace[v.name];
          if (slp && slp[0] === v.name && hasContentKey(rc, slh.key)) r = +slp[1];
          if (!r) return;
          var k = window.Derive.raceKey(v.name, r);
          if (hasContentKey(rc, k)) cand.push({ name: v.name, k: k, sec: raceStartSecOf(k) });
        });
        if (cand.length > 3) {
          var rank = function (c) { return c.sec === null ? 3e5 : (c.sec > now ? c.sec : 2e5 - c.sec); };
          cand.sort(function (a, b) { return rank(a) - rank(b); });
          cand = cand.slice(0, 3);
        }
        return cand.sort(function (a, b) { return byHeldOrder(a.name, b.name); }).map(function (c) { return c.k; });
      }
      var names = (state.talkRaces || {})[rc.id];
      if (names && names.length) {
        return names.filter(function (n) {
          return state.venues.some(function (v) { return v.name === n; }) && state.currentRace[n];
        }).slice(0, 3).sort(byHeldOrder).map(function (n) { return window.Derive.raceKey(n, state.currentRace[n]); });
      }
      var ks = key ? [key] : [];
      var subName = (state.subVenueBy || {})[rc.id] || state.subVenue;
      if (subName && subName !== mainName && state.currentRace[subName] &&
          state.venues.some(function (v) { return v.name === subName; })) {
        ks.push(window.Derive.raceKey(subName, state.currentRace[subName]));
      }
      return ks;
    }
    // 空席の畳み込み：カメラ穴は塞ぎ・予想帯は全幅化（CSSのbody.seat-*-off）。1人配信はどちらの席でも可
    var seats = seatMap();
    document.body.classList.toggle("seat-a-off", !seats.a);
    document.body.classList.toggle("seat-b-off", !seats.b);
    // ②サブ予想（8/6 FB13・FB17で配信者ごとに選択）：raceSubBy[配信者id]＝場名。旧raceSubVenueは互換読み
    var rawSubOf = function (rc) { // 保存されている選択そのもの（場名 or null）
      return rc ? ((state.raceSubBy || {})[rc.id] || state.raceSubVenue || null) : null;
    };
    var subVenueOf = function (rc) { // 中身を出せる有効なサブ場（丸かぶり・本日の場に無いはnull）
      var vn = rawSubOf(rc);
      // メインと同じ場＝丸かぶり → 中身は「なし」扱い（8/28 Naoto指定）。
      // currentRaceは場単位なので「場が同じ＝レースも必ず同じ」＝場名の比較だけで判定できる。
      // 1場運用に落ちた日（もう一方が本日終了で場リストから外れる）に必ず起きる
      if (vn && vn === mainName) return null;
      return vn && state.venues.some(function (v) { return v.name === vn; }) ? vn : null;
    };
    // 枠（182px）を出すか＝席ごと（9/7・§10項98）。有効なサブ場あり／丸かぶり（SUB_KEEP_OVERLAP）／SUB_FIXED なら出す。
    // 「なし」（未選択・本日の場に無い）は畳んでワイプ全幅。枠の有無＝OBSカメラ座標と噛み合う幾何（§10項86）
    /* 🧪SUBAUTO（9/25 Naoto）＝サブの場を選んでいても、そのレースに入力が無ければ枠を畳む（「なし」と同じ幾何＝OBS側の変更なし）。
       入力あり＝買目欄（メモ行だけでも）・俺たち目・投資額のどれか（案B）／note予想のレースは入力が無くても出す。
       レースが進んで新しいレースが空なら畳まれ、1文字打った瞬間に出る（配信者ごとに出る出ないが分かれてよい） */
    var subHasContent = function (rc, vn) {
      var r = state.currentRace[vn];
      if (!r) return false;
      var p = window.Derive.resolvePred(state, window.Derive.raceKey(vn, r), rc.id);
      var e = (p && p.entry) || {};
      return !!(e.isNote || String(e.text || "").trim() || String(e.oreTachi || "").trim() || (p && p.invest > 0));
    };
    /* 🧪SUBFB（9/25 Naoto「えーすさん弥彦1Rを入れていたのに出ない」）＝サブの場（自動追従＝次に発走する場）のレースが空なら、
       メイン以外の場の今のレースから、その人の入力がある（またはnoteの）レースを発走の早い順に1つ出す。
       人が「なし」（SUB_OFF）を選んだ席は対象外。テストGAS接続時だけ既定ON・&subfb=1／0 */
    var effSubOf = function (rc) {
      var svn = subVenueOf(rc);
      if (!SUBAUTO || !SUBFB || !rc) return svn;
      if (svn && subHasContent(rc, svn)) return svn;
      if (rawSubOf(rc) === window.Derive.SUB_OFF) return svn;
      var best = null, bestSec = Infinity;
      state.venues.forEach(function (v) {
        var vn = v.name;
        if (vn === mainName || vn === svn || !state.currentRace[vn] || !subHasContent(rc, vn)) return;
        var sec = raceStartSecOf(window.Derive.raceKey(vn, state.currentRace[vn]));
        if (sec === null) sec = Infinity - 1;
        if (sec < bestSec) { bestSec = sec; best = vn; }
      });
      return best || svn;
    };
    /* §58 NEXT枠＝常に自動（コンソールの「②サブ予想」は撤去・保存済みの「なし」も自動扱い）。レース単位で決める：
       放送のレースの次に発走する別場のレース（Derive.nextSubRace）→その人の入力が無ければ、放送の場以外の各場の今のレース
       （場・レースのR＝トーク側）のうち入力のあるものを発走の早い順に1つ（SUBFBと同じ）→どちらも無ければ自動のレース */
    var hasContentKey = function (rc, k) {
      if (!rc || !k) return false;
      var p = window.Derive.resolvePred(state, k, rc.id);
      var e = (p && p.entry) || {};
      return !!(e.isNote || String(e.text || "").trim() || String(e.oreTachi || "").trim() || (p && p.invest > 0));
    };
    var splitAutoNext = null;
    if (SPLIT) {
      var vnames = {};
      state.venues.forEach(function (v) { vnames[v.name] = 1; });
      var nx = window.Derive.nextSubRace(allRaces().filter(function (r) { return vnames[r.venue]; }),
        bRace ? bRace.venue : null, bRace ? bRace.startSec : null, nowSec());
      splitAutoNext = nx ? window.Derive.raceKey(nx.venue, nx.no) : null;
    }
    /* 🧪10/2 Naoto（③のNEXT枠＝B案）NEXTの基準レースを差し替えられるように＝ctx {name: 基準の場, auto: 基準の次に発走する別場のレース}。
       ②＝放送のレース（従来どおり）／③＝③の盤面のレース（トークのレース key） */
    var nxCtxB = { name: mainName, auto: splitAutoNext };
    var nxCtxT = nxCtxB;
    if (TKNEXT && SPLIT && key) {
      var tkVn = key.split("|")[0], vnamesT = {};
      state.venues.forEach(function (v) { vnamesT[v.name] = 1; });
      var nxT = window.Derive.nextSubRace(allRaces().filter(function (r) { return vnamesT[r.venue]; }), tkVn, raceStartSecOf(key), nowSec());
      nxCtxT = { name: tkVn, auto: nxT ? window.Derive.raceKey(nxT.venue, nxT.no) : null };
    }
    var nextKeyOf = function (rc, ctx) {
      if (!rc) return null;
      ctx = ctx || nxCtxB;
      var splitAutoNext = ctx.auto, mainName = ctx.name; // 以下は従来の式のまま（名前だけ基準に差し替え）
      /* 10/1 Naoto「3場予想の3場目が②に出ない」＝NEXTの第一候補が note予想で**買目が無い**レース
         （投資額だけ・「切り目あります」等のメモだけ・切り目の行だけ＝points 0）で、その後ろに買目を入れた通常のレースがあれば、そちらをNEXTに（&nxskip=0 で旧）
         （noteはバナーで分かる。Naoto「noteでも買目が入っていたらそのレースが優先」＝noteで買目ありは飛ばさない）。
         候補の順は従来と同じ（放送の次に発走する別場のレース→ほかの場の今のレースを発走の早い順）。無ければ従来どおり */
      if (NXSKIP) {
        var cands = [];
        if (splitAutoNext && hasContentKey(rc, splitAutoNext)) cands.push(splitAutoNext);
        var others = [];
        state.venues.forEach(function (v) {
          var vn = v.name, r = state.currentRace[vn];
          if (vn === mainName || !r) return;
          var k = window.Derive.raceKey(vn, r);
          if (k === splitAutoNext || !hasContentKey(rc, k)) return;
          var sec = raceStartSecOf(k);
          if (sec !== null && sec <= nowSec()) return;
          others.push({ k: k, sec: sec === null ? Infinity : sec });
        });
        others.sort(function (a, b) { return a.sec - b.sec; });
        others.forEach(function (o) { cands.push(o.k); });
        var entryOf = function (k) { var p = window.Derive.resolvePred(state, k, rc.id); return { note: !!(p && p.entry && p.entry.isNote), buys: !!(p && p.points > 0) }; };
        if (cands.length && entryOf(cands[0]).note && !entryOf(cands[0]).buys) {
          for (var ci = 1; ci < cands.length; ci++) { var e = entryOf(cands[ci]); if (!e.note && e.buys) return cands[ci]; }
        }
      }
      if (splitAutoNext && hasContentKey(rc, splitAutoNext)) return splitAutoNext;
      var best = null, bestSec = Infinity;
      state.venues.forEach(function (v) {
        var vn = v.name, r = state.currentRace[vn];
        if (vn === mainName || !r) return;
        var k = window.Derive.raceKey(vn, r);
        if (k === splitAutoNext || !hasContentKey(rc, k)) return;
        var sec = raceStartSecOf(k);
        if (sec !== null && sec <= nowSec()) return; // 発走済みはNEXTに出さない
        if (sec === null) sec = Infinity - 1;
        if (sec < bestSec) { bestSec = sec; best = k; }
      });
      return best || splitAutoNext;
    };
    // #49 NEXTに出せるレースが2つ以上なら順番に（今の選び方の1つ目＋ほかの場の今のレースで入力あり・未発走）。
    // 🔄11/28 Naoto「切り替わるならレース順の表示でいい・noteが先ならそれでも」＝回すときは全部を発走の早い順に並べる（noteで買目なしを後ろへ回す §NXSKIP は1つだけのときに残る）
    var nextKeyOf0 = nextKeyOf;
    nextKeyOf = function (rc, ctx) {
      var k0 = nextKeyOf0(rc, ctx);
      nxLast = null;
      if (!NXROT || !k0 || !rc) return k0;
      ctx = ctx || nxCtxB;
      var s0 = raceStartSecOf(k0), list = [], more = [{ k: k0, sec: s0 === null ? Infinity : s0 }];
      state.venues.forEach(function (v) {
        var vn = v.name, r = state.currentRace[vn];
        if (vn === ctx.name || !r) return;
        var k = window.Derive.raceKey(vn, r);
        if (k === k0 || !hasContentKey(rc, k)) return;
        var sec = raceStartSecOf(k);
        if (sec !== null && sec <= nowSec()) return;
        more.push({ k: k, sec: sec === null ? Infinity : sec });
      });
      more.sort(function (a, b) { return a.sec - b.sec; }); // 発走の早い順（同じ時刻は今の選び方を先）
      more.forEach(function (o) { list.push(o.k); });
      if (list.length < 2) return k0;
      nxMulti = true;
      var tk = nxTick > 0 ? nxTick : Math.floor(Date.now() / (NXROT * 1000));
      var i = (tk % list.length + list.length) % list.length;
      nxLast = { i: i, n: list.length };
      return list[i];
    };
    var subFrameOf = function (rc, ctx) {
      if (!rc) return false;
      if (SPLIT) { var nk = nextKeyOf(rc, ctx); return !!nk && (SUB_FIXED || !SUBAUTO || hasContentKey(rc, nk)); }
      if (SUB_FIXED) return true;
      var svn0 = effSubOf(rc);
      if (svn0) return SUBAUTO ? subHasContent(rc, svn0) : true;
      var raw = rawSubOf(rc);
      return !!(SUB_KEEP_OVERLAP && raw && raw === mainName);
    };
    // 互換：どちらかの席に枠が出ていれば body.race-sub-on（レイアウト自体はCSSグリッドで席ごとに決まる）
    document.body.classList.toggle("race-sub-on", subFrameOf(seats.a) || subFrameOf(seats.b));
    requestAnimationFrame(buildBackdrop); // 下で席ごとに枠を出し入れする＝穴の形が変わりうる（9/26 白帯の真因の対処）
    if (TALKBAR) renderTalkBars(seats);
    ["a", "b"].forEach(function (slot) {
      var rc = seats[slot];
      var name = rc ? rc.name : "";
      var color = rc ? window.Derive.colorOf(rc.color) : "";
      ["np-talk-", "np-race-", "np-result-", "np-ad-", "np-tk-"].forEach(function (p) {
        var el = $(p + slot);
        if (!el) return;
        el.textContent = name;
        // チームカラー：ネームプレートのアクセントとカメラ枠線
        var plate = el.parentElement;
        if (plate && plate.classList.contains("nameplate")) {
          plate.style.borderLeftColor = color;
          var dot = plate.querySelector(".np-dot");
          if (dot) dot.style.background = color;
        }
        var cam = el.closest(".cam");
        if (cam) cam.style.borderColor = color;
      });
      // §133 ②ワイプの上の投資・回収（10/14）
      var wHead = $("winv-head-" + slot);
      if (wHead) {
        var wOn = WINV && !!rc, wCam = document.querySelector("#scene-race .race-wipes .cam.slot-" + slot); // 追補4＝帯はワイプの外
        wHead.classList.toggle("hidden", !wOn);
        if (wCam) wCam.classList.toggle("winv-on", wOn);
        if (wOn) {
          wHead.style.background = color;
          wHead.classList.add("wide"); // 追補4＝いつも「名前が左・投資回収が右」
          var wName = $("winv-name-" + slot); if (wName) wName.textContent = name; // 追補2：ワイプが広いとき（.wide）だけCSSで出す
          setBandInv($("winv-inv-" + slot), refundHeaderText(rc, derived.totals[rc.id] || { invest: 0, refund: 0 }));
          fitBandHead(wHead);
        }
      }
      var rp = rc && key ? window.Derive.resolvePred(state, key, rc.id) : null;
      var isNote = !!(rp && rp.entry.isNote);  // note予想（勝負レース）＝ヘッダーバッジはメインレース基準
      var talkKeys = talkKeysOf(rc);           // この配信者のトーク表示レース（1〜3）

      // 予想帯＝①トーク（tband-）・②レース観戦（band-）・③レース展開（kband-）で同一様式：
      // メンバーカラーのヘッダー（〇〇予想＋noteバッジ＋投資/回収の日次累計）＋俺たち目＋買い目チップ
      // ③は②とまったく同じレース（操作中のレース）を見る＝専用の配線は持たない（8/12設計変更）
      ["band-", "tband-", "kband-"].forEach(function (bp) {
        var bandHead = $(bp + "head-" + slot);
        if (!bandHead) return;
        if (RKMERGE && bp === "band-" && slot === "a") document.body.classList.remove("rk-merge");
        if (RKMERGE && bp === "kband-" && slot === "a") document.body.classList.remove("rk-merge-tk"); // #22 ③は別の印（②と同じページで描くため） // 右のパネルを隠す印は毎回左の席で付け直す（10/1）
        // §58 帯ごとのレース＝②（band-）は放送のレース／③（kband-）はトークのレース（SPLIT無しなら同じ）
        var k = bp === "band-" ? bKey : key;
        var rpk = rc && k ? window.Derive.resolvePred(state, k, rc.id) : null;
        var bandName = $(bp + "name-" + slot);
        // note予想バッジは廃止（8/6 FB25・レースラベル側の🔥表記のみ残す）。
        // 空席は文言ごと出さない＝③は席を畳まないので「名前の無い『予想』」が画面に残るため（8/12）
        if (bandName) {
          // A（RB2・②だけ）＝帯の中のレース名ラベルは出さない（場名・Rは中央の並びの窓に出ている）。
          // note予想のレースの人だけ「🔥note」の札（9/25 Naoto）＝左の席は名前の右・右の席は名前の左（中央の並びに寄せる）
          // 「note」の字は .bhn-t＝並びの窓が入り切らない日は🔥だけにする（9/26 Naoto・fitRaceLine が body.rbn-compact を付ける）
          // ③も同じ（9/26 Naoto「熊本1Rのバッジいらない」＝場名Rは左の出走表の見出しに出ている）。③は並びの窓が無いので🔥noteは両席とも名前の右
          // 🔥は .bh-fire でゆらゆら（タイマーと同じ）・札は34px（9/26 Naoto「もう少し大きく」）。入らないときは note の字を落として🔥だけ大きく（fitBandHead の fire-only／rbn-compact）
          var bhNote = (RB2 && (bp === "band-" || bp === "kband-") && rpk && rpk.entry.isNote) ? '<span class="bh-race"><span class="bh-fire">🔥</span><span class="bhn-t">page</span></span>' : "";
          var bhLeft = slot === "b" && bp === "band-";
          bandName.innerHTML = !name ? ""
            : (bhLeft && bhNote ? bhNote + " " : "") + esc(name) + " 予想" + (!bhLeft && bhNote ? " " + bhNote : "");
        }
        var bandInv = $(bp + "inv-" + slot);
        if (bandInv) {
          var bt = rc ? (derived.totals[rc.id] || { invest: 0, refund: 0 }) : null;
          // 回収未入力の的中を抱えている間は金額でなく「集計中」（8/8）＝
          // ティッカーが的中を流しているのに回収¥0、という食い違いを見せない
          // 🧪回収のピコーン（9/25）＝増えたときは古い表示を保持→演出後に「＋¥」→カウントアップ（refundHeaderText）
          setBandInv(bandInv, bt ? refundHeaderText(rc, bt) : "");
        }
        if (color) {
          bandHead.style.background = color;
          // 予想帯の「〇〇 予想」は色に関係なく白の太字＋黒フチで統一（8/15 FB136・Naoto指定）。
          // 旧＝明色（黄）だけ黒文字（textOn）＝ムネオの帯だけ見え方が違っていた
          bandHead.style.color = "#fff";
          bandHead.classList.add("txt-edge");
          if (bandHead.parentElement) bandHead.parentElement.style.borderColor = color;
        } else {
          // 空席になったら前の配信者の色を消す（8/12）。起動時の既定stateには配信者が2人入っている
          // ので、1人配信の実stateが届いた後も席bに初期メンバーの色が残り続けていた。
          // ①②は空席パネルがdisplay:noneなので見えなかったが、③は席を畳まないので露出する。
          // ネームプレート・カメラ枠は無条件代入で""が入る＝あちらは元から消えている
          bandHead.style.background = "";
          bandHead.style.color = "";
          bandHead.classList.remove("txt-edge");
          if (bandHead.parentElement) bandHead.parentElement.style.borderColor = "";
        }
        fitBandHead(bandHead); // 名前＋バッジ＋投資/回収が1行に収まるよう自動縮小
        var band = $(bp + "pred-" + slot);
        if (!band) return;
        // ①トーク＝配信者ごとの表示レース1〜3場（8/6 FB3）。1場＝全面／2場＝左右分割／3場＝左の大枠＋右上下（FB26）。
        // talkKeys は開催の早い順（9/26）。
        // ②レース観戦は従来どおり操作中のメインレースのみ
        if (bp === "tband-") {
          /* 🧪§110 モック（&tkrk=1）①2人配信の3連単人気順＝どこに何を出すかは tkOddsPlan。見出しは「〇〇 予想 投資 回収」のまま・区画の左上に札「場 R 3連単オッズ」 */
          band.classList.remove("rk-on", "tk-rk", "tk-full2");
          tkJoinScale(); // §135 この枠が人気順でなくなったら「つなげる」を外す
          var tkSpec = TKRK && rc && TALKAUTO && seats.a && seats.b ? tkOddsPlan(key, talkKeysOf(seats.a), talkKeysOf(seats.b))[slot] : null;
          var tkOddsCol = function (k, from, count, perCol) { // オッズの区画＝札（場R 3連単オッズ）＋表
            var dropOn = DROP && !from && count === 18 && DROPFULL === "b", dropSub = null; // #75 枠全面（1〜18）＝&dropfull=b のときだけ旧B案（人気順12＋下落の列）
            var h = rankOddsHtml(k, from, dropOn ? DROPRK : count, perCol);
            if (h && dropOn) h = h.replace(/<\/div>$/, dropColHtml(k) + "</div>"); // #75 人気順の右に下落の列
            // #75 1/1（2人とも予想なし＝左1〜18・右19〜36）＝&dropone=c のとき：左は人気順1〜18のまま（切り替えない）・右の19〜36の場所に下落12（2列×6）をずっと出す
            var oneOne = DROP && DROPONE === "c" && count === 18 && seats.a && seats.b && (function () { var pl = tkOddsPlan(key, talkKeysOf(seats.a), talkKeysOf(seats.b)); return pl.b && pl.b.t === "full" && pl.b.from === 18; })();
            if (oneOne && from === 18) {
              h = dropRows(k) ? '<div class="rk-odds rk-lr rk-one"><div class="rk-lrr"><div class="rk-lrhd">発走' + DROPMIN + '分前からの下落</div><div class="rk-odds rk-dstack rk-dcols">' + dropColHtml(k, true, 2, DROPFULLN) + "</div></div></div>" : h;
            }
            if (DROP && !from && count === 18 && DROPFULL === "lr") { // #75 1/2＝左半分に人気順1〜9・右半分に下落7（切り替えなし）
              var lrL = rankOddsHtml(k, 0, 9, 9);
              h = lrL ? '<div class="rk-odds rk-lr">' + lrL + '<div class="rk-lrr"><div class="rk-lrhd">発走' + DROPMIN + '分前からの下落</div><div class="rk-odds rk-dstack">' + dropColHtml(k, true) + "</div></div></div>" : "";
            }
            if (DROP && !from && !oneOne && (count === 9 || (count === 18 && DROPFULL === "s"))) { // #75 1/2の区画（枠全面）も切り替え（12/22 Naoto「次は1/2」）／1/4の区画（右半分・左右分割）＝&drophalf=a 人気順1〜3の下に下落／b 人気順1〜9の右に下落／c 下落だけ
              if (DROPHALF === "s" || count === 18) { // 12/22 Naoto 決定＝切り替え（人気順1〜9 ⇔ 下落5）。時計に合わせた位相＝描き直しても続きから
                var swRows = dropRows(k);
                if (h && swRows && swRows.length) {
                  var swSt = "--swd:" + -(Date.now() % DROPSW_MS) + "ms;--swms:" + DROPSW_MS + "ms";
                  h = '<div class="rk-odds rk-sw" style="' + swSt + '"><div class="rk-swp rk-swa">' + h + '</div><div class="rk-swp rk-swb"><div class="rk-odds rk-dstack' + (count === 18 && DROPFULLCOLS > 1 ? " rk-dcols" : "") + '">' + (count === 18 ? dropColHtml(k, true, DROPFULLCOLS, DROPFULLN) : dropColHtml(k, true)) + '</div></div><div class="rk-swbar"></div></div>'; // 残り時間の線（12/22 Naoto「枠の一番下」）
                  // 見出し（12/22 Naoto）＝人気順の面は本番と同じ1行の札のまま。下落の面は同じ札の上に2段の札を重ねる（1段目＝場 R・2段目＝灰色の「発走◯分前からの下落」）
                  //   重ねた札は下へはみ出す（表の上の空き）＝札の場所の高さは変わらない＝人気順の面の表は動かない
                  // 1/2（count 18）は横に余裕がある＝見出しを改行せず1行に（12/22 Naoto「1/2の時は見出しは改行しない方がいい」）
                  dropSub = '<span class="rk-swhd' + (count === 18 ? " rk-swhd-1l" : "") + '" style="' + swSt + '"><span class="rk-swhd1">' + esc(keyLabel(k)) + gradeBadge(k.split("|")[0]) + girlsBadge(k.split("|")[0], k.split("|")[1]) +
                    '</span><span class="rk-swhd2">発走' + DROPMIN + "分前からの下落</span></span>";
                }
              }
              else if (DROPHALF === "b") h = h ? h.replace(/<\/div>$/, dropColHtml(k) + "</div>") : "";
              else if (DROPHALF === "c") h = h ? '<div class="rk-odds rk-dstack">' + dropColHtml(k) + "</div>" : "";
              else { var r3 = rankOddsHtml(k, 0, DROPHALFRK, DROPHALFRK); h = r3 ? r3.replace(/^<div class="rk-odds/, '<div class="rk-odds rk-dstack').replace(/<\/div>$/, dropColHtml(k) + "</div>") : ""; }
            }
            return h ? '<div class="race-col-head tk-rk-lab">' + esc(keyLabel(k)) + gradeBadge(k.split("|")[0]) + girlsBadge(k.split("|")[0], k.split("|")[1]) + ' <span class="tk-rk-sub">' + tkSubText(count) + '</span></div>' + (dropSub || "") + '<div class="rk-box">' + h + "</div>" : "";
          };
          var tkHalf = ""; // 1場の人の右半分に出すオッズ（下の通常描画で左に買目を置く）
          if (tkSpec && tkSpec.t === "half") tkHalf = tkOddsCol(tkSpec.k, 0, 9, 9);
          var tkRk = "";
          if (tkSpec && tkSpec.t === "full") tkRk = tkOddsCol(tkSpec.k, tkSpec.from, 18, 6);
          /* （10/4 Naoto・§124・✅本番既定ON・&tk1solo=0 で旧）①の1人配信も予想枠にオッズ。予想枠が横いっぱいに広い＝場数ぶん出す：
             0場＝枠全面に出走表のレースの1〜18／1場＝左に買目・右にそのレースの1〜18（9段×2列）／
             2場＝縦4等分で［買目A｜A の1〜9｜買目B｜B の1〜9］／3場＝縦4等分（並びは下の3場の分岐）。
             空きワイプ＝出走表のレースの人気順が予想枠に出ていないときだけ人気順（出ていれば出走表のまま＝被らない・soloOddsWipe） */
          var tk1 = TK1SOLO && TKRK && TALKAUTO && rc && !seats.a !== !seats.b;
          if (tk1 && !talkKeys.length && key) { tkRk = tkOddsCol(key, 0, 18, 6); tkSpec = { t: "full", k: key }; }
          if (tk1) tk1Shown = !talkKeys.length && tkRk ? [key] : [];
          if (tkSpec && tkSpec.t === "split") {
            var c1 = tkOddsCol(tkSpec.ks[0], 0, 9, 9), c2 = tkOddsCol(tkSpec.ks[1], 0, 9, 9);
            if (c1 && c2) tkRk = '<div class="race-split tk-rk-split"><div class="tk-rk-col">' + c1 + '</div><div class="tk-rk-col">' + c2 + "</div></div>";
          }
          if (tkRk) {
            // 枠全体がオッズ＝見出しの「予想」を外す（10/1 Naoto「ピーターの買目かと思った」と視聴者から）。投資・回収は残す
            if (TKNOYOSO && bandName && name) { bandName.innerHTML = esc(name); fitBandHead(bandHead); }
            band.innerHTML = tkRk;
            band.classList.add("rk-on", "tk-rk");
            if (tkSpec && tkSpec.t === "full" && !tk1) band.classList.add("tk-full2"); // §135
            band.classList.remove("note-fire", "rc-closed", "rc-fx");
            band.removeAttribute("data-rck");
            tkMarkClose(band, tkSpec, slot); // 締切でオッズもグレー＋ハンコ（&tkrkclose=0 で旧）
            band.style.transform = ""; band.style.paddingBottom = "";
            var tMeta0 = $(bp + "meta-" + slot);
            if (tMeta0) { tMeta0.classList.add("hidden"); tMeta0.textContent = ""; }
            fitTkOdds(band);
            requestAnimationFrame(function () { fitTkOdds(band); });
            return;
          }
          // 第5引数keepAll=true＝①トークも「全」を展開せず元記法で描く（8/8 FB77で②に合わせた）。
          // 第4引数noMetaはfalse固定＝①は合計/投資を帯の中にインラインで出す仕様のまま
          /* 1人配信（9/26 Naoto「2人分の買目欄を1人で使う」）＝区画が2人配信の1人分と同じくらい広い＝「広い区画」（.wide）は
             2人配信の1場と同じルール（札は1行・チップは通常サイズ・買目前の札は HEAD_EMPTY_PX）。
             2場＝左右とも広い区画／3場＝横に3列（左半分｜1/4｜1/4・左だけ広い区画）＝右上下の2段は使わない */
          var solo = !seats.a !== !seats.b;
          var colHtml = function (k, wide) {
            return '<div class="race-col' + (wide ? " wide" : "") + '">' + raceColHead(rc, k, !wide) + raceBuyHtml(rc, k, !wide, false, true) + "</div>";
          };
          var tk1Html = "", tk1Odds = []; // [{k}]＝予想枠に出したオッズの列（締切の印・ワイプとの被り判定）
          var tkFire = null; // #41 .race-col の並びが talkKeys と違うとき
          if (tk1 && talkKeys.length) {
            var oc = function (k, count, pair) { // pair＝すぐ左の買目と組（同じレース）＝間の線を消して組に見せる
              var h = tkOddsCol(k, 0, count, 9);
              if (!h) return "";
              tk1Odds.push(k);
              return '<div class="tk-rk-col' + (pair ? " tk1-pair" : "") + '">' + h + "</div>";
            };
            var slOut = SLODDS && key && talkKeys.indexOf(key) < 0; // #41 出走表のレースを予想していない
            if (talkKeys.length === 1 && slOut) {
              tk1Html = '<div class="race-split tk1-3">' + colHtml(talkKeys[0], true) + oc(talkKeys[0], 9, true) + oc(key, 9) + "</div>";
            } else if (talkKeys.length === 2 && slOut) {
              // 🔄11/28 Naoto「平塚か松阪のオッズも出して4枠に」＝締切の近い方のオッズを、その買目のすぐ右に（右端は出走表のレースのオッズ）
              var slNow = nowSec(), slRank = function (k) { var s = raceStartSecOf(k); return s === null ? 3e5 : (s > slNow ? s : 2e5 - s); };
              var slNear = slRank(talkKeys[0]) <= slRank(talkKeys[1]) ? talkKeys[0] : talkKeys[1], slFar = slNear === talkKeys[0] ? talkKeys[1] : talkKeys[0];
              tkFire = [slFar, slNear]; // .race-col の並び（締切のグレー・燃える枠の対応）
              tk1Html = '<div class="race-split tk1-4">' + colHtml(slFar, false) + colHtml(slNear, false) + oc(slNear, 9, true) + oc(key, 9) + "</div>";
            } else if (talkKeys.length === 1) {
              tk1Html = '<div class="race-split">' + colHtml(talkKeys[0], true) + oc(talkKeys[0], 18, true) + "</div>";
            } else if (talkKeys.length === 2) {
              tk1Html = '<div class="race-split tk1-4">' + colHtml(talkKeys[0], false) + oc(talkKeys[0], 9, true) + colHtml(talkKeys[1], false) + oc(talkKeys[1], 9, true) + "</div>";
            } else {
              /* 10/4 Naoto「防府の買目→防府のオッズ→松阪の買目→松戸の買目の方がいい」＝オッズは組になる買目のすぐ右（どのレースのオッズか迷わない・2場と同じ読み方）。
                 出走表のレースを予想している＝［そのレースの買目｜オッズ｜残り2場（発走の早い順）］／予想していない＝［3場の買目（発走の早い順）｜出走表のレースのオッズ］（右端の出走表に一番近い位置） */
              var bySt = function (a, b) { return (raceStartSecOf(a) || 0) - (raceStartSecOf(b) || 0); };
              var tIn = key && talkKeys.slice(0, 3).indexOf(key) >= 0;
              var rest = talkKeys.slice(0, 3).filter(function (k) { return k !== key || !tIn; }).sort(bySt);
              var tk = tIn ? [key].concat(rest) : rest; // .race-col の並び（締切・燃える枠の対応＝fireKeys）
              tk1Html = '<div class="race-split tk1-4">' + (tIn
                ? colHtml(key, false) + oc(key, 9, true) + colHtml(rest[0], false) + colHtml(rest[1], false)
                : colHtml(rest[0], false) + colHtml(rest[1], false) + colHtml(rest[2], false) + (key ? oc(key, 9) : "")) + "</div>";
            }
          }
          if (tk1Html) {
            band.innerHTML = tk1Html;
          } else if (tkHalf && talkKeys.length === 1) { // §110 左に買目｜右にオッズ1〜9（合計・投資は区画の中＝右下の固定枠は使わない）
            band.innerHTML = '<div class="race-split"><div class="race-col">' + raceColHead(rc, talkKeys[0], true) + raceBuyHtml(rc, talkKeys[0], true, false, true) +
              '</div><div class="tk-rk-col">' + tkHalf + "</div></div>";
          } else if (talkKeys.length >= 3 && solo) {
            var tk = talkKeys.slice().sort(function (a, b) { return predRowCount(rc, b) - predRowCount(rc, a); }); // 左半分＝行数最多（FB33）
            band.innerHTML = '<div class="race-split solo3">' + colHtml(tk[0], true) + colHtml(tk[1], false) + colHtml(tk[2], false) + "</div>";
          } else if (talkKeys.length === 2 && solo) {
            band.innerHTML = '<div class="race-split">' + colHtml(talkKeys[0], true) + colHtml(talkKeys[1], true) + "</div>";
          } else if (talkKeys.length >= 3) {
            // 左＝フル高の大枠／右＝上下2段（8/6 FB26・Naotoスケッチ準拠）。
            // 大枠には行数最多のレースを自動配置（FB33・同数なら開催の早い順のまま＝安定ソート）
            var tk = talkKeys.slice().sort(function (a, b) { return predRowCount(rc, b) - predRowCount(rc, a); });
            band.innerHTML =
              '<div class="race-t">' +
              '<div class="race-t-main race-col">' + raceColHead(rc, tk[0], true) + raceBuyHtml(rc, tk[0], true, false, true) + "</div>" +
              '<div class="race-t-side">' +
              '<div class="race-col">' + raceColHead(rc, tk[1], true) + raceBuyHtml(rc, tk[1], true, false, true) + "</div>" +
              '<div class="race-col">' + raceColHead(rc, tk[2], true) + raceBuyHtml(rc, tk[2], true, false, true) + "</div>" +
              "</div></div>";
          } else if (talkKeys.length === 2) {
            band.innerHTML =
              '<div class="race-split">' +
              '<div class="race-col">' + raceColHead(rc, talkKeys[0], true) + raceBuyHtml(rc, talkKeys[0], true, false, true) + "</div>" +
              '<div class="race-col">' + raceColHead(rc, talkKeys[1], true) + raceBuyHtml(rc, talkKeys[1], true, false, true) + "</div>" +
              "</div>";
          } else if (TALKAUTO && !talkKeys.length) {
            band.innerHTML = ""; // §59 入力が1つも無い人＝空（「青森1R」だけの空の区画は出さない。見出しの名前・投資・回収は残る）
          } else {
            // TMETA（9/25）＝1場は合計欄をパネル右下の固定枠へ（noMeta）。本番（TMETA無効）は従来のインライン
            band.innerHTML = raceColHead(rc, talkKeys[0] || null) + raceBuyHtml(rc, talkKeys[0] || null, false, TMETA, true);
          }
          // ①の固定枠：1場表示のときだけ使う。買目が枠の下に潜らないよう、枠の高さぶん買目エリアの下を空ける
          var tMeta = $(bp + "meta-" + slot);
          if (tMeta) {
            if (TMETA && talkKeys.length <= 1 && !(tkHalf && talkKeys.length === 1) && !tk1Html) fillBandMeta(tMeta, rc, talkKeys[0] || null);
            else { tMeta.classList.add("hidden"); tMeta.textContent = ""; }
            band.style.paddingBottom = (TMETA && !tMeta.classList.contains("hidden")) ? (tMeta.offsetHeight + 12) + "px" : "";
          }
          // 🧪燃える枠は「場の区画」単位（9/25 Naoto「〇〇予想の見出しまで光る・複数場だとおかしい」）＝
          // 2〜3場は note の場の .race-col だけ、1場は買目エリア（band）全体
          var fireKeys = tkFire || (talkKeys.length >= 3 ? tk : talkKeys);
          var fireCols = band.querySelectorAll(".race-col");
          band.classList.toggle("note-fire", fireCols.length === 0 && noteFireOn(rc, talkKeys[0]));
          Array.prototype.forEach.call(fireCols, function (col, ci) { col.classList.toggle("note-fire", noteFireOn(rc, fireKeys[ci])); });
          if (RCCLOSE) { // §53 締切の区画をグレーに＝区画（1場は帯）にレースのキーを付けておき、applyRaceClosed が毎秒判定
            Array.prototype.forEach.call(fireCols, function (col, ci) { col.setAttribute("data-rck", fireKeys[ci] || ""); col.setAttribute("data-slot", slot); col.setAttribute("data-rid", rc ? rc.id : ""); });
            if (!fireCols.length && talkKeys[0]) { band.setAttribute("data-rck", talkKeys[0]); band.setAttribute("data-slot", slot); band.setAttribute("data-rid", rc ? rc.id : ""); }
            else { band.removeAttribute("data-rck"); band.classList.remove("rc-closed", "rc-fx"); }
          }
          tkMetaOneLine(band); // 11/26 狭い区画の合計欄を1行に（縮小の計算より先）
          fitPredLines(band); // 長い行は枠幅に合わせて自動縮小
          fitRaceCols(band);  // 買い目が多い列は縦にも自動縮小（見切れ防止・8/6 FB9）
          // 11/27 Naoto「6行なのに2列・2列なのに合計欄が1行になっていない」＝列の数と合計欄の形を決める順番をそろえる（&mfix=0 で旧）。
          //   ①合計欄は2段のまま大きさ（帯の拡大に合わせる）まで決めて並べる→1列ならそれで終わり
          //   ②2列になったら合計欄を1行にして、大きさから並べ直す→2列のまま（2列＋1行）か、空いた高さで1列に戻る（1列＋1行＝列を増やさない方）
          if (MFIX && tMeta && !tMeta.classList.contains("hidden")) {
            var sizeMeta = function () {
              tMeta.style.fontSize = "";
              band.style.paddingBottom = (tMeta.offsetHeight + 12) + "px";
              fitRaceCols(band);
              if (!TMETAK) return;
              var bk = parseFloat((String(band.style.transform).match(/scale\(([\d.]+)\)/) || [])[1]) || 1;
              var onlyHead = Array.prototype.every.call(band.children, function (c) { return c.classList.contains("race-col-head"); });
              if (onlyHead) bk = 1.4;
              if (bk > 1.02) {
                tMeta.style.fontSize = Math.round(27 * Math.min(1.4, bk)) + "px";
                if (tMeta.classList.contains("tb-m1") && tMeta.offsetWidth > band.clientWidth * 0.96) tMeta.style.fontSize = Math.max(27, Math.floor(parseFloat(tMeta.style.fontSize) * band.clientWidth * 0.96 / tMeta.offsetWidth)) + "px";
                band.style.paddingBottom = (tMeta.offsetHeight + 12) + "px";
                fitRaceCols(band);
              }
            };
            tMeta.classList.remove("tb-m1");
            sizeMeta();
            if (BL2 && band.classList.contains("bl-grid2")) { tMeta.classList.add("tb-m1"); sizeMeta(); }
          } else {
            // 11/26 Naoto「2列のとき合成・合計・投資は下に1行」＝1場の固定枠を1行に→下の余白を取り直して測り直す（1列のときは今まで通り2段）
            if (tMeta) tMeta.classList.remove("tb-m1");
            if (BL2 && tMeta && !tMeta.classList.contains("hidden") && band.classList.contains("bl-grid2")) {
              tMeta.classList.add("tb-m1");
              band.style.paddingBottom = (tMeta.offsetHeight + 12) + "px";
              fitRaceCols(band);
            }
          }
          if (tkHalf || tk1Odds.length) { fitTkOdds(band); requestAnimationFrame(function () { fitTkOdds(band); }); } // §110 右半分のオッズ／🧪1人配信の列
          if (tkHalf && !tk1Html) { tkMarkClose(band, tkSpec, slot); applyRaceClosed(); }
          if (tk1Odds.length && TKRKCLOSE && RCCLOSE) { // 🧪1人配信のオッズ列にも締切の印（そのオッズのレース・誰の買目でもない）
            Array.prototype.forEach.call(band.querySelectorAll(".tk-rk-col"), function (c, i) { if (tk1Odds[i]) { c.setAttribute("data-rck", tk1Odds[i]); c.setAttribute("data-slot", slot + "-rk"); c.setAttribute("data-rid", ""); } });
            applyRaceClosed();
          }
          if (tk1) tk1Shown = tk1Odds.slice(); // ワイプとの被り判定（soloOddsWipe）
          if (!MFIX) {
            // 1場の右下の固定枠は帯の拡大率に合わせて大きく（9/26 Naoto「買目の大きさに対して点数と投資の字が小さい」）。
            // 帯は最大1.6倍に拡大されるが固定枠は帯の外＝27pxのまま取り残されていた。上限1.4倍（約38px）。
            // 枠が大きくなると買目に使える高さが減る＝大きさを決めてから下の余白を取り直し、もう一度だけ測り直す。戻す＝&tmetak=0
            if (TMETAK && tMeta && !tMeta.classList.contains("hidden")) {
              tMeta.style.fontSize = "";
              var bk = parseFloat((String(band.style.transform).match(/scale\(([\d.]+)\)/) || [])[1]) || 1;
              // 買目がまだ無い（中身が札だけ）＝帯は拡大されない→上限の1.4倍で（9/26・note予想は投資額だけ先に入れる運用）
              var onlyHead = Array.prototype.every.call(band.children, function (c) { return c.classList.contains("race-col-head"); });
              if (onlyHead) bk = 1.4;
              if (bk > 1.02) {
                tMeta.style.fontSize = Math.round(27 * Math.min(1.4, bk)) + "px";
                if (tMeta.classList.contains("tb-m1") && tMeta.offsetWidth > band.clientWidth * 0.96) tMeta.style.fontSize = Math.max(27, Math.floor(parseFloat(tMeta.style.fontSize) * band.clientWidth * 0.96 / tMeta.offsetWidth)) + "px"; // 11/26 1行は帯の幅まで
                band.style.paddingBottom = (tMeta.offsetHeight + 12) + "px";
                fitRaceCols(band);
              }
            }
          }
          applyRaceClosed(); // §53（倍率が決まった後に打ち消し値を入れる）
        } else {
          // メイン帯にも「場名 R」ラベルを表示（サブ予想との区別・8/6 FB13）。
          // 合計/投資は右下の固定枠へ分離（8/6 FB57）。パッキングが実座標で衝突判定するため
          // metaを先に確定させてから買い目を組む（FB58・順序に意味あり）
          fillBandMeta($(bp + "meta-" + slot), rc, k);
          band.classList.remove("buy-xl", "buy-lg");
          // 🧪§99 ②で放送のレースに何も入れていない人の側＝3連単の人気順（オッズが無ければ従来どおり空）
          // 9/30 Naoto「誰も予想していないと左右同じ」＝左の席の人もこのレースに入力なし→右は10〜18番人気（&rk2=0 で左右とも1〜9）
          var rkFrom = RK2ND && slot === "b" && seats.a && !hasContentKey(seats.a, k) ? 9 : 0;
          // 9/30 Naoto＝1人配信（席が1つだけ）＝下の枠は1つ＝1〜18番人気をまとめて（&rksolo=0 で1〜9）
          var rkMerge = RKMERGE && slot === "a" && seats.a && seats.b && k && !hasContentKey(seats.a, k) && !hasContentKey(seats.b, k); // 10/1 2人とも予想なし＝左のパネルを横いっぱいにして1〜18（1人配信と同じ見た目）
          var rkCount = (RKSOLO && !(seats.a && seats.b)) || rkMerge ? 18 : 9;
          // 🧪10/4 Naoto（SOLOODDS）1人配信の人気順は空きワイプに固定＝入力なしでも予想枠には出さない（空けておく）
          var soloWipeRk = SOLOODDS && !(seats.a && seats.b);
          var rkHtml = RKODDS && (bp === "band-" || (TKEMPTYRK && bp === "kband-")) && rc && k && !hasContentKey(rc, k) && !soloWipeRk ? (bp === "kband-" ? rankOddsHtml(k, rkFrom, tkRkCount(rkCount), tkRkPerCol(tkRkCount(rkCount))) : rankOddsHtml(k, rkFrom, rkCount)) : "";
          // 10/1 Naoto「2人とも予想なしで18番人気まで出すときは、間の線と右上の『3連単オッズ』はいらない」→「1人配信で予想なしと同じ見た目に」
          //   ＝右のパネルを隠し（CSS body.rk-merge）、左のパネルが横いっぱいになって1〜18番人気。&rkmerge=0 で旧（左1〜9・右10〜18）
          if (rkMerge && rkHtml) document.body.classList.add(bp === "kband-" ? "rk-merge-tk" : "rk-merge");
          // ✅12/22 Naoto＝1/1は切り替え・見出しは白字のまま（人気順と同じ）。1/2（片方だけ予想なし＝帯の半分に1〜9）も同じ切り替え（下落6＝2列×3）
          // ③レース展開（kband-）も同じ切り替え（12/22 Naoto「③から見本」）＝1/1（1〜24）・1/2（1〜18）とも下落12（2列×6）・見出しは長いまま（③の見出しは広い）
          var rcKb = bp === "kband-";
          var rcDrop = DROP && (bp === "band-" || rcKb) && rkHtml && !rkFrom && dropRows(k) ? (rcKb ? (KBDROP ? "sw" : "") : rkMerge ? RACEONE : rkCount === 9 ? "sw" : "") : ""; // #75
          if (rcDrop === "lr") rkHtml = '<div class="rk-odds rk-lr">' + rankOddsHtml(k, 0, 9) + '<div class="rk-odds rk-dstack rk-dcols">' + dropColHtml(k, true, 2, 3) + "</div></div>";
          var rcSwSt = "--swd:" + -(Date.now() % DROPSW_MS) + "ms;--swms:" + DROPSW_MS + "ms";
          if (rcDrop === "sw") rkHtml = '<div class="rk-odds rk-sw" style="' + rcSwSt + '"><div class="rk-swp rk-swa">' + rkHtml + '</div><div class="rk-swp rk-swb"><div class="rk-odds rk-dstack rk-dcols">' + (rcKb ? dropColHtml(k, true, 2, 6) : dropColHtml(k, true, rkMerge ? 4 : RACEHALFCOLS, 3)) + '</div></div><div class="rk-swbar"></div></div>';
          band.classList.toggle("rk-on", !!rkHtml);
          // 見出しも「〇〇 予想」→「3連単オッズ」・メンバーカラー→灰色（9/29 Naoto）。投資/回収は隠す（.rk-head）。
          // 名前・色は上の見出し処理が毎回描き直す＝予想を入れ始めたら次の描画で元に戻る
          bandHead.classList.toggle("rk-head", !!rkHtml);
          if (rkHtml) {
            if (bandName) bandName.textContent = RKSUB === "1" || (RKSUB === "2" && rkCount > 9) ? "3連単オッズ人気順" : RKSUB === "2" ? "3連単人気順" : "3連単オッズ";
            if (bandName && rcDrop === "sw") bandName.innerHTML = '<span class="rk-swt rk-rcsw" style="' + rcSwSt + '"><span class="rk-swa">' + esc(bandName.textContent) + '</span><span class="rk-swb">' + (rkMerge || rcKb ? "発走" + DROPMIN + "分前からの下落" : DROPMIN + "分前から下落") + '</span></span>'; // #75 1/2は見出しの幅が狭い（長いと右の並びが縮む）＝短く
            if (bandName && rcDrop === "lr") bandName.textContent = "3連単人気順・" + DROPMIN + "分前からの下落"; // #75 // 🧪10/1 Naoto（①§113と同じ文言に）＝手元だけ &rksub=1（全部長く）｜2（1〜18の1つの表だけ長く・半分は「3連単人気順」）
            bandHead.style.background = RK_GRAY;
            if (bandHead.parentElement) bandHead.parentElement.style.borderColor = RK_GRAY;
            fitBandHead(bandHead);
            band.style.paddingLeft = ""; band.style.paddingRight = ""; band.style.paddingTop = ""; band.style.paddingBottom = ""; // §145 下の1行で詰めた余白を戻す
            // §145 合計欄も元に戻して隠す（10/16 Naoto「3連単人気順にも下線が入ってる」＝区切り線つきの欄が表の上に残っていた）
            var rkMeta = $(bp + "meta-" + slot);
            if (rkMeta) { rkMeta.classList.remove("rbm-left", "rbm-top", "rbm-bottom"); rkMeta.style.top = ""; rkMeta.style.left = ""; rkMeta.style.width = ""; rkMeta.classList.add("hidden"); }
            band.innerHTML = rkHtml;
            band.classList.remove("note-fire");
            band.style.transform = "";
            fitRankOdds(band);
            requestAnimationFrame(function () { fitRankOdds(band); }); // 描画直後は帯の大きさが未確定のことがある＝次のフレームで測り直す
            return;
          }
          // 第5引数keepAll=true＝②メイン帯も「全」を展開せず元記法で描く（8/8 FB74）。
          // 空席は中身ごと空にする＝③は席を畳まないので、誰もいない枠にレースラベルだけ
          // 残ると「予想を出し忘れている」ように見える（8/12）
          band.innerHTML = !rc ? ""
            : (k && !(RB2 && (bp === "band-" || bp === "kband-")) ? raceColHead(rc, k, true) : "") + // A：②はラベルを見出しへ移した／③は左の出走表に出ているので出さない（9/26）
              raceBuyHtml(rc, k, false, true, true);
          band.classList.toggle("note-fire", noteFireOn(rc, k)); // 🧪燃える枠＝買目エリアの内側だけ
          packRaceBand(band); // 自前パッキング＋最適倍率（8/6 FB51→FB58で全分割総当たり化）
        }
      });

      // ②サブ予想帯（8/6 FB13・FB17）：配信者ごとの場＝raceSubBy。サブ未選択の配信者の枠は畳む
      // 🧪10/2 Naoto「③レース展開のワイプにもNEXT枠」＝③にも同じ枠（ksband-）を作って描く（中身は③の盤面のレース基準）
      if (slot === "a") nxMulti = false; // #49 席aの描き直しから数え直す
      [["sband-", "#scene-race", nxCtxB], ["ksband-", "#scene-tenkai", nxCtxT]].forEach(function (sp) {
      var sHead = $(sp[0] + "head-" + slot);
      if (sHead) {
        var svn = effSubOf(rc); // SUBFB＝サブの場が空なら入力のある別の場（無ければ従来どおり subVenueOf）
        var sPanel = sHead.parentElement;
        // 席ごとに枠を出し入れ（9/7・§10項98）：ON＝パネル表示＋カメラ穴362（.sub-on）／OFF＝パネル非表示＋カメラ穴544。
        // 丸かぶり・SUB_FIXEDでは svn が null でも枠は出る（ヘッダーだけ残る）
        var sFrame = subFrameOf(rc, sp[2]);
        var nxDots = nxLast && nxLast.n > 1 ? '<span class="nx-dots">' + Array.apply(null, Array(nxLast.n)).map(function (_, j) { return j === nxLast.i ? "●" : "○"; }).join("") + "</span>" : ""; // #49
        if (sPanel) sPanel.classList.toggle("sub-on", sFrame);
        var sCam = document.querySelector(sp[1] + " .race-sub-wrap .race-wipes .cam.slot-" + slot);
        if (sCam) sCam.classList.toggle("sub-on", sFrame);
        var sName = $(sp[0] + "name-" + slot);
        if (sName) {
          // 「予想（NEXT）」は添え字（.sub-sfx＝0.62em）に分離＝同サイズで並べると
          // 名前が9文字分に引きずられて頭打ちになるため（8/13 FB「文字が小さい」）
          // 括弧は半角＝全角（）は1文字ぶんの幅を取るため、半角にするだけで全体が約1割詰まり、
          // 自動フィットのぶん名前が大きくなる（8/13 FB）
          // 9/30 Naoto「予想（NEXT）が小さい」＝「予想」を消して(NEXT)だけ・名前の0.8倍（旧0.62）。&nxlab=0 で旧「予想(NEXT)」
          sName.innerHTML = name ? esc(name) + (NXLAB ? '<span class="sub-sfx nx2">(NEXT)</span>' : '<span class="sub-sfx">予想(NEXT)</span>') : "";
          // 幅にぴったり収まるフォントサイズを自動計算（8/6 FB34：縮小だけでなく拡大もして枠パンパンに・改行なし）
          sName.style.transform = "";
          sName.style.fontSize = "";
          var sAvail = sHead.clientWidth - 14; // ヘッダー左右padding分（8/13に10→7へ変更）
          if (sAvail > 0 && sName.scrollWidth > 0) {
            var sBase = parseFloat(getComputedStyle(sName).fontSize) || 18;
            var sFs = Math.max(12, Math.min(34, sBase * sAvail / sName.scrollWidth));
            sName.style.fontSize = sFs.toFixed(1) + "px";
          }
        }
        if (color) {
          sHead.style.background = color;
          sHead.style.color = "#fff"; // メイン帯と同じ白＋黒フチで統一（8/15 FB136）
          sHead.classList.add("txt-edge");
          if (sPanel) sPanel.style.borderColor = color;
        }
        var sBand = $(sp[0] + "pred-" + slot);
        if (sBand) {
          var sKey = SPLIT ? nextKeyOf(rc, sp[2]) // §58 NEXT枠はレース単位の自動（③は盤面のレース基準＝nxCtxT）
            : svn && state.currentRace[svn] ? window.Derive.raceKey(svn, state.currentRace[svn]) : null;
          // 第5引数keepAll=true＝NEXT枠だけ「全」を展開せず元記法で描く（8/8 FB70）
          sBand.innerHTML = sKey ? raceColHead(rc, sKey, false, true) + raceBuyHtml(rc, sKey, false, false, true, true) : ""; // NEXT枠はオッズなし・§188 🔥は場名の左
          if (nxDots) { var nxHd = sBand.querySelector(".race-col-head"); if (nxHd) nxHd.insertAdjacentHTML("beforeend", nxDots); } // #49
          sBand.classList.toggle("note-fire", noteFireOn(rc, sKey)); // 🧪NEXT枠も、そのレースが note なら内側だけ
          if (SUBV) {
            sBand.classList.add("subv-" + SUBV);
            if (SUBV_SLIM) sBand.classList.add("subv-slim");
            subPolish(sBand);
            if (SUBV === "col") subColumns(sBand); else subGroups(sBand);
            fitSubGrow(sBand);
          }
          fitSubRows(sBand); // 買い目・合計とも折り返さず幅ぴったりに自動縮小（8/6 FB14）
          // #49 順番に出しているレースが替わった瞬間だけ入ってくる動き（大きさを測り終えたあとに付ける）
          var nxId = sp[0] + slot, nxWas = nxPrevKey[nxId];
          nxPrevKey[nxId] = sKey;
          sBand.classList.toggle("nx-rot", !!nxDots); // 順番に出している枠の目印（出ていく動きの対象）
          if (nxDots && nxWas && sKey && nxWas !== sKey) { sBand.classList.remove("nx-swap"); void sBand.offsetWidth; sBand.classList.add("nx-swap"); clearTimeout(sBand.__nxT); sBand.__nxT = setTimeout(function () { sBand.classList.remove("nx-swap"); }, Math.round(900 * NXK)); }
        }
      }
      });
    });
    if (byeOn()) { // §90 モック：場が0場＝予想枠にまとめ／お礼
      ["a", "b"].forEach(function (slot) {
        var rc = seats[slot];
        if (!rc) return;
        ["band-", "tband-", "kband-"].forEach(function (bp) {
          var band = $(bp + "pred-" + slot);
          if (!band) return;
          band.innerHTML = byeBandHtml(rc);
          band.classList.remove("note-fire");
          band.style.transform = "";
          var m = $(bp + "meta-" + slot);
          if (m) { m.classList.add("hidden"); m.textContent = ""; }
        });
      });
    }
    // 描画直後の測定は不確実なことがある→次フレーム＋300ms後に再フィット（8/6 FB32）
    requestAnimationFrame(fitTalkBands);
    setTimeout(fitTalkBands, 300);
    placeNoteFires();
    requestAnimationFrame(placeNoteFires);
    markOdds(); // オッズの上下・最終の演出（§35）＝描き終わった数字を前回と比べる
    by65Apply(); // #65
  }

  /* 🧪燃える枠の光は .note-fire（目印）の上に別の層（.nfire-ov）を重ねて描く（9/25 FB「3場表示で枠がずれる・下枠が無い」）。
     .race-col／1場の .buy-line は fitColBox が transform:scale（0.35〜1.6倍）で中身に合わせるため、要素自身に
     影を付けると影ごと拡大されてずれ・はみ出して切れた。offsetLeft/Top/Width/Height は transform の影響を受けない
     ＝本来の区画の位置にパネル基準（.panel は position:relative）で重ねれば、拡大縮小に関係なく区画の内側にぴったり乗る */
  // パネル基準の本来の箱（transform を無視した layout の位置）＝燃える枠・最終オッズの光の帯（§35）で共用
  function boxIn(el, panel) {
    var x = 0, y = 0, n = el;
    while (n && n !== panel) { x += n.offsetLeft; y += n.offsetTop; n = n.offsetParent; }
    return n === panel ? { l: x, t: y, r: x + el.offsetWidth, b: y + el.offsetHeight } : null;
  }
  function placeNoteFires() {
    document.querySelectorAll(".nfire-ov").forEach(function (o) { o.remove(); });
    if (!NFIRE) return;
    document.querySelectorAll(".note-fire").forEach(function (el) {
      var panel = el.closest(".panel");
      if (!panel || !el.offsetWidth || !el.offsetHeight) return;
      var bx = boxIn(el, panel);
      if (!bx) return; // 途中に別の位置決め要素がある＝座標が取れないので出さない
      /* 区画の辺が買目エリア（.buy-line＝見出しの下の白い面）の端に近い（24px以内＝帯の内側の余白ぶん）なら、
         その辺はエリアの端まで伸ばす。区画は余白の内側で終わるが、中身は拡大されて余白まで描かれるため
         （9/25 3場の右列で光の右端が区画より約17px手前で止まって見えた） */
      var area = el.closest(".buy-line");
      var ab = area ? boxIn(area, panel) : null;
      if (ab) {
        if (bx.l - ab.l <= 24) bx.l = ab.l;
        if (bx.t - ab.t <= 24) bx.t = ab.t;
        if (ab.r - bx.r <= 24) bx.r = ab.r;
        if (ab.b - bx.b <= 24) bx.b = ab.b;
      }
      var ov = document.createElement("div");
      ov.className = "nfire-ov";
      ov.style.left = bx.l + "px"; ov.style.top = bx.t + "px";
      ov.style.width = (bx.r - bx.l) + "px"; ov.style.height = (bx.b - bx.t) + "px";
      // 描画のたびに作り直すので、揺れの位相は時計で合わせる（作り直しで揺れが頭から始まってカクつかない）。13600＝CSSの周期（overlay.css .nfire-ov と必ずそろえる）
      ov.style.animationDelay = "-" + (Date.now() % 13600) + "ms";
      panel.appendChild(ov);
    });
  }

  /* ---------- 出走表（①トーク右下／③レース展開の左） ----------
     ①＝コンソールの操作中レース／③＝展開ボードのドックが選んだレース（§11.8）。
     描画は完全に同じなので、対象のid3点と場・レースだけ差し替えて共用する */
  var SL_TALK = { list: "slist-talk", sub: "slist-sub", narabi: "narabi-talk" };
  var SL_TK = { list: "slist-tk", sub: "slist-sub-tk", narabi: "narabi-tk" };

  function renderStartList() {
    var v = state.venues[state.activeVenue];
    var vName = v ? v.name : "";
    var rNo = v ? state.currentRace[v.name] : null;
    // §58 ②（並びの窓・空席ワイプ）は放送のレース。①③はトークのレース（コンソールの場・レース）のまま
    if (SPLIT && SCENE === "race") {
      var bk = broadcastKey();
      vName = bk ? bk.split("|")[0] : ""; rNo = bk ? +bk.split("|")[1] : null;
    }
    var sh = SCENE === "talk" ? slHitNow() : null; // §54 的中の間だけ①の出走表を的中レースへ（ほかの描画は今のレースのまま）
    var hp = sh ? sh.key.split("|") : null;
    renderStartListInto(SL_TALK, hp ? hp[0] : vName, hp ? +hp[1] : rNo);
    if (SEATCARD && STC_BOX[SCENE]) renderSeatCard(vName, rNo); // ①＝10列つき／②③＝得点まで
    // ③は①とまったく同じレースを描く（8/12設計変更）。中央の展開図はボード側が
    // 同じコンソールに追従するので揃う＝ここに専用の分岐は要らない
    if (SCENE === "tenkai") renderStartListInto(SL_TK, vName, rNo);
    // ②は出走表を出す場所が無いので、ラインだけを予想帯ヘッダーの中央へ差し込む（8/13 v2）。
    // 戦型（三分戦等）は出さない＝Naoto「二分戦とかの情報はいらない」
    if (SCENE === "race" && V2) {
      renderNarabi(vName, rNo, "narabi-race", { names: LINE_NAMES, noType: true, race: true });
      fitRaceLine();
    }
    applyTomorrow(); // §100 配信の終わり＝①右の出走表枠を明日の出走表に（お礼カードと同じ時）
  }

  /* §144（10/16 Naoto）出走表の見出し（①③・空席ワイプ）にもグレードの札・ガールズの♥（§142と同じ札）。&slgb=0 で出さない */
  var SLGB = params.get("slgb") !== "0";
  /* 12/5（しょーたの要望）出走表の見出しに開催何日目の札（初日＝青・最終日＝赤・ほかは灰色＝明日の出走表の札と同じ色分け）。
     &slnj=vr＝場名Rの右／&slnj=0＝出さない。時刻表に nichiji が無い場（オッズパーク経路）は何も出さない */
  var SLNJ = params.get("slnj") === "0" ? "" : params.get("slnj") === "vr" ? "vr" : "cls";
  /* #73 「終」「最終日」などの札＝白い地に色の枠と字（CSS html.njc）。&njc=0 で旧 */
  if (params.get("njc") !== "0") document.documentElement.classList.add("njc");
  function slNj(vName) {
    var nj = "";
    ((timetable && timetable.venues) || []).forEach(function (tv) { if (tv.name === vName) nj = String(tv.nichiji || ""); });
    return nj ? '<span class="sl-nj' + (nj === "最終日" ? " nj-last" : nj === "初日" ? " nj-first" : "") + '">' + esc(nj) + "</span>" : "";
  }
  function slBadges(vName, rNo, race) {
    return SLGB && vName && rNo ? '<span class="sl-gb">' + gradeBadge(vName) + girlsBadge(vName, rNo, race) + (SLNJ === "vr" ? slNj(vName) : "") + "</span>" : "";
  }
  /* 12/5（しょーたの要望・第2段）出走表の見出しの下に勝ち上がり条件の1行。&slkc=1 全文1行／&slkc=2 全文2行／&slkc=0 出さない */
  var SLKC = params.get("slkc") === "0" ? "" : params.get("slkc") === "1" ? "1" : params.get("slkc") === "2" ? "2" : "chip";
  /** 「1着〜3着は決勝、4着〜6着は特秀へ」→ [{who:"1〜3着", to:"決勝"}, …]（「全員準決勝へ」→ who=全員） */
  function kachiParts(t) {
    return String(t).replace(/へ$/, "").split("、").map(function (c) {
      var m = /^(.+)は(.+)$/.exec(c) || /^(全員)(.+)$/.exec(c);
      if (!m) return { who: "", to: c };
      return { who: m[1].replace(/(\d)着〜(\d)着/g, "$1〜$2着"), to: m[2] };
    });
  }
  function slRotLab(el, vName) { // #59 勝ち上がり条件の行の右端に期間のラベル（面ごとに1つ・CSS で今の面だけ出す）
    var box = el.previousElementSibling;
    if (!SLROT || !box || !box.classList.contains("sl-kachi")) return;
    if (!box.querySelector(".slrot-lab")) {
      var s = document.createElement("span"); s.className = "slrot-lab";
      s.style.setProperty("--hb70-d", "-" + ((Date.now() - slRotT0) / 1000).toFixed(2) + "s"); // #70
      s.innerHTML = SLROT_FACES.map(function (f, k) { return '<b class="rl rl' + k + ' rl-' + f.src + '">' + f.lab + "</b>"; }).join("");
      box.appendChild(s);
    }
    // 条件の無い行＝時刻表の何日目が「最終日」のときだけ理由を書く（取り込みの失敗などで空のときに、違う理由を書かない）
    if (box.classList.contains("kc-none")) {
      var nj = "";
      ((timetable && timetable.venues) || []).forEach(function (tv) { if (tv.name === vName) nj = String(tv.nichiji || ""); });
      var msg = nj === "最終日" ? "最終日のため勝ち上がり条件なし" : "";
      var m = box.querySelector(".kc-msg");
      if (!m) { m = document.createElement("span"); m.className = "kc-msg"; box.insertBefore(m, box.firstChild); }
      if (m.textContent !== msg) m.textContent = msg;
    }
  }
  /* #69 勝ち上がり条件の書き方 */
  var KC69 = params.get("kc69") !== "0";
  if (KC69) document.documentElement.classList.add("kc69");
  function kc69w(w) { return KC69 ? w.replace(/(\d)着(\d+)名/g, "$1着から$2名") : w; }
  function slKachi(el, race) {
    var box = el.previousElementSibling;
    if (!box || !box.classList.contains("sl-kachi")) box = null;
    // kachi＝GAS（kachiagari.gs）の [{w:"1〜3着", t:"決勝"}, …]。文字列（「1着〜3着は決勝、…へ」）でも受ける
    var raw = race ? race.kachi : "";
    var arr = Object.prototype.toString.call(raw) === "[object Array]" ? raw.map(function (p) { return { who: String(p.w || ""), to: String(p.t || "") }; }) : null;
    var t = !SLKC || !race ? "" : arr ? (arr.length ? arr.map(function (p) { return p.who + "は" + p.to; }).join("、") + "へ" : "") : String(raw || "").replace(/～/g, "〜").trim();
    if (!t) {
      if (SLROT && race) { // #59 期間のラベルを置く行
        if (!box) { box = document.createElement("div"); el.parentNode.insertBefore(box, el); }
        if (box._key !== "none") { box.className = "sl-kachi kc-none"; box.innerHTML = ""; box._key = "none"; box._html = null; }
      } else if (box) box.parentNode.removeChild(box);
      return;
    }
    if (!box) { box = document.createElement("div"); box.className = "sl-kachi"; el.parentNode.insertBefore(box, el); }
    var html;
    if (SLKC === "chip") {
      // 12/5 Naoto決定＝札はいつも1行。①いちばん下の行き先は出さない（残り全員なので逆算できる）②残りが1行に入ればそのまま ③入らなければいちばん上の札だけ。行き先が1つ（全員）のときはそのまま出す
      var ps = arr || kachiParts(t);
      if (ps.length > 1) ps = ps.slice(0, -1);
      var chip = function (p) { return '<span class="kc-c">' + (p.who ? '<span class="kc-w">' + esc(kc69w(p.who)).replace(/・/g, '<i class="kc-d">' + (KC69 ? "＋" : "・") + '</i>') + "</span>" : "") + '<b class="kc-to">' + esc(p.to) + "</b></span>"; };
      if (params.get("kcd") != null) box.style.setProperty("--kcd", (parseFloat(params.get("kcd")) || 0) + "px"); // 見比べ用：&kcd=0〜（「・」の左右の余白px・既定3）
      html = ps.map(chip).join("");
      box.className = "sl-kachi kc-chip";
      var key = html + "|" + box.clientWidth; // 幅が変わったら測り直す（非表示のあいだは幅0）
      if (box._key === key) return;
      box._key = key; if (KC69) box.style.fontSize = ""; box.innerHTML = html;
      var kc = box.children;
      if (kc.length > 1 && kc[kc.length - 1].offsetTop > kc[0].offsetTop + 2) box.innerHTML = chip(ps[0]);
      if (KC69 && box.firstElementChild) { // #69 行き先が切れないように
        var cs69 = getComputedStyle(box), av69 = box.clientWidth - parseFloat(cs69.paddingLeft) - parseFloat(cs69.paddingRight);
        for (var f69 = parseFloat(cs69.fontSize); f69 > 13 && box.firstElementChild.offsetWidth > av69 + 0.5; f69--) box.style.fontSize = (f69 - 1) + "px";
      }
      return;
    } else if (SLKC === "2") {
      var cs = t.split("、"), best = 1, bd = 1e9;
      for (var i = 1; i < cs.length; i++) { var d = Math.abs(cs.slice(0, i).join("、").length - cs.slice(i).join("、").length); if (d < bd) { bd = d; best = i; } }
      html = cs.length < 2 ? '<span class="kc-l">' + esc(t) + "</span>" : '<span class="kc-l">' + esc(cs.slice(0, best).join("、")) + '、</span><span class="kc-l">' + esc(cs.slice(best).join("、")) + "</span>";
    } else html = '<span class="kc-l">' + esc(t) + "</span>";
    box.className = "sl-kachi kc-" + SLKC;
    if (box._html !== html) { box.innerHTML = html; box._html = html; }
    if (SLKC !== "chip" && box.clientWidth) { // 全文＝入るまで字を小さく
      for (var fs = 17; fs >= 10; fs--) {
        box.style.fontSize = fs + "px";
        var over = false;
        Array.prototype.forEach.call(box.querySelectorAll(".kc-l"), function (l) { if (l.scrollWidth > l.clientWidth + 0.5) over = true; });
        if (!over) break;
      }
    }
  }
  if (params.get("kcgap") != null) document.documentElement.style.setProperty("--kcgap", (parseFloat(params.get("kcgap")) || 0) + "px"); // 12/5 #55 見比べ用
  function renderStartListInto(ids, vName, rNo) {
    var el = $(ids.list);
    if (!el) return;
    var race = null;
    if (vName && rNo && timetable) {
      (timetable.venues || []).forEach(function (tv) {
        if (tv.name !== vName) return;
        (tv.races || []).forEach(function (r) { if (r.no === +rNo) race = r; });
      });
    }
    // 金帯＝場名Rを主役に拡大（8/10 FB115・Naoto「どの出走表を出してるかはめっちゃ大事」）
    // ＝場名R（大）とクラス（小）を別スパンに分離。サイズはCSS .sl-vr / .sl-cls
    var subEl = $(ids.sub);
    if (subEl) {
      if (vName && rNo) {
        // §144 場名Rの右にグレードの札・ガールズの♥（sl-vr の中＝見出しの縮小計算に札の幅も入る）
        subEl.innerHTML = '<b class="sl-vr">' + esc(vName) + " " + rNo + "R" + slBadges(vName, rNo, race) + "</b>" +
          (race && race.cls ? '<span class="sl-cls">' + (SLNJ === "cls" ? slNj(vName) : "") + esc(race.cls) + "</span>" : "");
      } else {
        subEl.textContent = "";
      }
    }
    if (ids === SL_TALK || ids === SL_TK) { slKachi(el, race && race.racers && race.racers.length ? race : null); slRotLab(el, vName); } // 12/5 第2段＝行の高さの計算（fitSl2）より前に置く
    if (!race || !race.racers || !race.racers.length) {
      el.innerHTML = '<li class="slist-empty">' + (timetable && timetable.source === "manual" ? "出走表はお休み中です" : "出走表データ取得待ち") + '</li>';
      // 前のレースのライン行を残さない（別レースの並びが出たままになるのを防ぐ）
      var nb0 = $(ids.narabi);
      if (timetable && timetable.source === "manual") renderNarabi(vName, rNo, ids.narabi); // 12/29 時刻表の貼り付け中＝手で入れた並びだけは出す（無ければ中で隠れる）
      else if (nb0) { nb0.classList.add("hidden"); nb0.innerHTML = ""; }
      return;
    }
    var key = window.Derive.raceKey(vName, rNo);
    if (ids === SL_TALK || ids === SL_TK) fitSlHead(subEl); // ③の出走表も同じ見出し（9/27）
    if (SL2 && (ids === SL_TALK || (TKSL2 && ids === SL_TK))) { // 2段版（§47）＝①と③（9/30）
      if (!narabiAuto[key]) ensureNarabi(vName, rNo, key);
      renderSl2(el, race, key);
      renderNarabi(vName, rNo, ids.narabi);
      fitSl2(el);
      return;
    }
    var scores = narabiAuto[key] ? narabiAuto[key].scores || {} : {};
    var ages = narabiAuto[key] ? narabiAuto[key].ages || {} : {}; // 年齢＝得点と同じkeirin.jp JSJ002由来（8/15）
    // 競走得点の1位＝赤・2位＝青（同点は同色）
    var scoreVals = [];
    race.racers.forEach(function (p) {
      if (slAbsent(key, p)) return; // §129 欠場は順位の色から外す
      var sv = parseFloat(scores[String(p.no)]);
      if (!isNaN(sv) && scoreVals.indexOf(sv) < 0) scoreVals.push(sv);
    });
    scoreVals.sort(function (a, b) { return b - a; });
    var top1 = scoreVals[0], top2 = scoreVals[1];
    el.innerHTML = race.racers.map(function (p) {
      // keirin.jp経路は期別の代わりに脚質（逃/追/両）が来る
      var sub = [p.pref, p.term ? p.term + "期" : (p.kyaku || "")].filter(Boolean).join("・");
      var sc = scores[String(p.no)] || "";
      var sv = parseFloat(sc);
      var scls = "sl-score" + (sv === top1 ? " top1" : sv === top2 ? " top2" : "");
      // 年齢＝選手名の右に半角の(36)（8/15）。名前と同じspanの中＝行のgapを挟まずぴったり続ける
      var age = String(ages[String(p.no)] || "").replace(/[^0-9]/g, "");
      var jm = isJimoto(vName, p.pref); // 地元＝名前と府県を濃い金（§52）
      var ab = slAbsent(key, p); // §129
      if (ab) scls = "sl-score";
      return '<li class="slist-row' + (ab ? " sl-abs" : "") + '"><i class="car c' + p.no + '">' + p.no + "</i>" +
        '<span class="sl-name">' + (jm ? '<span class="jm">' + esc(p.name) + "</span>" : esc(p.name)) +
        (age ? '<span class="sl-age">(' + age + ")</span>" : "") + (ab ? ABS_TAG : "") +
        '</span><span class="sl-sub">' + (jm && sub.indexOf(p.pref) === 0 ? '<span class="jm">' + esc(p.pref) + "</span>" + esc(sub.slice(p.pref.length)) : esc(sub)) + "</span>" +
        (sc ? '<span class="' + scls + '">' + esc(sc) + "</span>" : "") + "</li>";
    }).join("");
    renderNarabi(vName, rNo, ids.narabi);
    fitSlist(ids.list); // ライン表示で高さが変わった後に9車の収まりを確認（8/6 FB30）
  }

  /* ---------- 🧪①出走表の2段版（9/27 Naoto・要件定義§47・&sl2=1） ----------
     「縦長で下が空いている」→1人2段にして情報を増やす。空席ワイプの出走表（renderSeatCard）と同じデータ
     （narabi応答の cards＝級 c／脚 k／期 t／st[4..7]＝B H S 勝率）。
     上段＝車番・選手名／下段＝府県 期 年齢。右に2段ぶちぬきで 脚｜得点｜B・H・S｜勝率（9/27 Naoto＝級は不要・脚は表の列に）。
     得点・B・H・S・勝率はレース内の1位赤・2位青（空席ワイプと同じ）。行の高さは fitSl2 が実寸から割る */
  var SL2 = params.get("sl2") !== "0"; // 9/27 本番化（Naoto OK）＝既定ON。&sl2=0 で旧1段版
  var TKSL2 = params.get("tksl2") !== "0"; // 9/30 本番化（Naoto「③の出走表も①と同じ内容に」）＝③レース展開の左の出走表も2段版。&tksl2=0 で③だけ旧1段版
  var SL2_LINE = params.get("slline") !== "0"; // 9/27 本番化（Naoto OK）＝既定ON。&slline=0 で車番順
  // 12/6 Naoto＝S→H→B の順に（&shb=0 で旧 B→H→S）
  var SHB = params.get("shb") !== "0";
  var SL2_COLS = SHB ? [{ i: 6, h: "S" }, { i: 5, h: "H" }, { i: 4, h: "B" }, { i: 7, h: "勝率" }] : [{ i: 4, h: "B" }, { i: 5, h: "H" }, { i: 6, h: "S" }, { i: 7, h: "勝率" }];
  // 🧪&sl3=1（9/27 Naoto「名前をもっと大きく」）＝勝率の列を消して名前の欄を広げる／補充・追加は名前全体を（ ）で囲む
  // 🧪&vth=1（9/27 Naoto「タイマーの場名をもっと大きく」）＝①のタイマー見出しを拡大（CSS html.vth）。入らないカードは fitTimerHeads が縮める
  if (params.get("vth") !== "0") document.documentElement.classList.add("vth"); // 9/27 本番化（Naoto OK）＝既定ON。&vth=0 で旧
  // 🧪&vtshort=1（9/27）＝②の3〜4場だけラベルを「民間」「公式」に（「締切」＝.vt-lx を隠す）＝空いた幅で数字を大きく
  if (params.get("vtshort") !== "0") document.documentElement.classList.add("vtshort"); // 9/27 本番化（B案）＝既定ON。&vtshort=0 で「民間締切」表記
  // 🧪&vrun=1（9/27 Naoto「レース中の下の種別が小さい・レース中も大きく」）＝CSS html.vrun
  if (params.get("vrun") !== "0") document.documentElement.classList.add("vrun"); // 9/27 本番化（Naoto OK）＝既定ON。&vrun=0 で旧
  // 🧪&vdone=1（9/27 Naoto「本日終了はどうする？」）＝本日終了のカードを大きく・地を薄いグレーに（CSS html.vdone）
  if (params.get("vdone") !== "0") document.documentElement.classList.add("vdone"); // 9/27 本番化（シャッターと一緒に）＝既定ON
  // 🧪&slhd=1|2|3（9/27 Naoto「出走表の見出しのレース名・A級予選が見えづらい」）＝①出走表の金帯の見せ方の案（CSS html.slhd1〜3）
  (function (v) { // 🧪見出しの案＝クラスの組み合わせ（slfit＝レースごとに最大へ／slnolab＝「出走表」の文字なし／slink＝金の地に黒字）
    var map = { "1": "slhd1", "2": "slhd2", "3": "slhd3", "4": "slhd3 slfit slnolab", "5": "slink slfit", "6": "slink slfit slnolab", "7": "slink slmid", "8": "slink slmid slyel" };
    if (map[v]) map[v].split(" ").forEach(function (c) { document.documentElement.classList.add(c); });
    // 🧪色の見比べ用＝&slbg=ffd54f&slfg=14204a（16進6桁）で見出しの地と字を差し替え（slhd=8のとき）
    ["slbg", "slfg"].forEach(function (k) {
      var x = params.get(k) || (k === "slbg" ? "f3e7cc" : "14204a"); // 既定＝クリームの地×紺字（9/27 Naoto・白→銀グレー（上と被る）→クリームに確定。黄はムネオカラーに近い）
      if (x && /^[0-9a-f]{6}$/i.test(x)) document.documentElement.style.setProperty("--" + k, "#" + x);
    });
  })(params.get("slhd") || "8"); // 9/27 本番化＝既定は8（高さ45px固定・「出走表」なし・クラス右詰め・場名R中央・白地×紺字）。&slhd=0 で旧の金帯
  var SL3 = params.get("sl3") !== "0"; // 9/27 本番化（Naoto OK）＝既定ON。&sl3=0 で勝率つき・(補)札の版
  if (SL3) SL2_COLS = SL2_COLS.slice(0, 3);
  /* #59（12/14 Naoto）出走表の右の3列ぶんを時間差で切り替える。&slrot=0 で旧（S H B だけ） */
  var SLROT = SL3 && params.get("slrot") !== "0";
  var SLROT_SEC = Math.max(2, +params.get("slrotsec") || 15); // 12/22 Naoto 12→15秒（#75 と一緒に）
  var SLROT_FIX = params.get("slface");
  var SLROT_KINDS = [SL2_COLS.slice(0, 3), [{ i: 0, h: "逃" }, { i: 1, h: "捲" }, { i: 2, h: "差" }, { i: 3, h: "マ" }], [{ i: 7, h: "勝率", r: 1 }, { i: 8, h: "2連", r: 1 }, { i: 9, h: "3連", r: 1 }]];
  var SLROT_FACES = [];
  SLROT_KINDS.forEach(function (cols) {
    if (params.get("sly1") !== "0") SLROT_FACES.push({ cols: cols, src: "y1", lab: "(直近1年)" });
    SLROT_FACES.push({ cols: cols, src: "st", lab: "(直近4ヶ月)" });
  });
  var slRotT0 = Date.now();
  if (SLROT && params.get("kysc") !== "0") document.documentElement.classList.add("kysc");
  if (SLROT && params.get("nmgap") !== "0") document.documentElement.classList.add("nmgap");
  /* #70 残り時間の線を札の下へ */
  if (SLROT && params.get("hb70") !== "0") document.documentElement.classList.add("hb70");
  if (SLROT) {
    document.documentElement.classList.add("slrot");
    document.documentElement.style.setProperty("--slrot-sec", SLROT_SEC + "s");
    var slRotSet = function (f) { var d = document.documentElement.dataset; d.slface = f; d.slsrc = SLROT_FACES[f].src; };
    var slRotNext = function (f) { var n = SLROT_FACES.length, g = f; do { g = (g + 1) % n; } while (!slY1 && SLROT_FACES[g].src === "y1" && g !== f); return g; };
    if (SLROT_FIX != null && SLROT_FIX !== "") slRotSet(+SLROT_FIX % SLROT_FACES.length);
    else { slRotSet(slRotNext(SLROT_FACES.length - 1)); setInterval(function () { var f = +document.documentElement.dataset.slface; slRotT0 = Date.now(); slRotSet(slRotNext(f)); document.querySelectorAll(".sl2-rot .rbar").forEach(function (b) { b.style.animationDelay = "0s"; }); document.querySelectorAll(".slrot-lab").forEach(function (b) { b.style.setProperty("--hb70-d", "0s"); }); }, SLROT_SEC * 1000); }
  }
  /* 直近1年＝riders/data/y1.json（1時間ごとに取り直す・取れなければ前のまま） */
  var slY1 = null;
  function slY1Load() {
    if (!SLROT || params.get("sly1") === "0") return;
    fetch("riders/data/y1.json?h=" + Math.floor(Date.now() / 3600000), { cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { if (j && j.riders) { var first = !slY1; slY1 = j.riders; if (first) renderStartList(); } }).catch(function () {});
  }
  slY1Load(); setInterval(slY1Load, 3600000);
  function slY1Of(p) { if (!slY1 || !p) return []; var nm = String(p.name || "").replace(/[\s　()（）]/g, ""), pf = String(p.pref || "").replace(/[\s　]/g, ""); return slY1[nm + "|" + pf] || slY1[nm] || []; }
  function slRotVals(c, face, p) { return face.src === "y1" ? slY1Of(p) : (((c || {}).st) || []); }
  function slRotHtml(c, ranks, head, p) { // c＝その選手の cards・p＝出走表の選手（見出しのときは null）
    return '<span class="sl2-rot">' + SLROT_FACES.map(function (face, k) {
      var vals = head ? null : slRotVals(c, face, p);
      return "" +
        '<span class="rf rf' + k + ' g' + face.cols.length + '">' + face.cols.map(function (col, j) {
        if (head) return '<span>' + col.h + '</span>';
        var v = String(vals[col.i] == null ? "" : vals[col.i]).trim();
        return '<span class="' + (col.r ? "rr" : "") + (!v || v === "0" ? " z" : "") + topCls(v, ranks[k][j]) + '">' + esc(v === "" ? "-" : v) + "</span>";
      }).join("") + "</span>";
    }).join("") + (head ? '<i class="rbar" style="animation-delay:-' + ((Date.now() - slRotT0) / 1000).toFixed(2) + 's"></i>' : "") + "</span>";
  }
  function rankOf(vals) { // 大きい順・重複なし・0と空は数えない
    var vs = [];
    vals.forEach(function (v) { v = parseFloat(v); if (v > 0 && vs.indexOf(v) < 0) vs.push(v); });
    return vs.sort(function (a, b) { return b - a; });
  }
  function topCls(v, rk) {
    v = parseFloat(v);
    return !(v > 0) ? "" : v === rk[0] ? " top1" : (rk.length > 1 && v === rk[1]) ? " top2" : "";
  }
  /* 地元の色付け（9/27 Naoto・要件定義§52）＝開催場と同じ県の選手（地元）は名前と府県を濃い金に。
     地元＝同じ県だけ（競輪の慣用＝隣県・同地区は「準地元」で別物）。印の文字は足さない（枠が狭い） */
  var JIMOTO = params.get("jimoto") !== "0"; // 9/27 Naoto「濃い金で・他の出走表と②の並びも」＝既定ON。&jimoto=0 で色なし
  (function (x) { // 🧪色の見比べ用＝&jmc=<16進6桁>（名前と下段の県名の色）
    if (x && /^[0-9a-f]{6}$/i.test(x)) document.documentElement.style.setProperty("--jmc", "#" + x);
  })(params.get("jmc"));
  var VENUE_PREF = {
    "函館": "北海道", "青森": "青森", "いわき平": "福島", "弥彦": "新潟", "前橋": "群馬", "取手": "茨城", "宇都宮": "栃木",
    "大宮": "埼玉", "西武園": "埼玉", "京王閣": "東京", "立川": "東京", "松戸": "千葉", "千葉": "千葉",
    "川崎": "神奈川", "平塚": "神奈川", "小田原": "神奈川", "伊東": "静岡", "静岡": "静岡",
    "名古屋": "愛知", "豊橋": "愛知", "岐阜": "岐阜", "大垣": "岐阜", "富山": "富山", "松阪": "三重", "四日市": "三重",
    "福井": "福井", "奈良": "奈良", "向日町": "京都", "和歌山": "和歌山", "岸和田": "大阪",
    "玉野": "岡山", "広島": "広島", "防府": "山口", "高松": "香川", "小松島": "徳島", "高知": "高知", "松山": "愛媛",
    "小倉": "福岡", "久留米": "福岡", "武雄": "佐賀", "佐世保": "長崎", "別府": "大分", "熊本": "熊本"
  };
  /* §129（10/8 Naoto）欠場の選手は出走表で灰色＋「欠」＝出走表の印（時刻表 racers[].absent・GAS 3時間キャッシュ）か
     コンソールが5分ごとに書く欠車一覧（state.absent）のどちらか。得点などの1位赤・2位青からも外す。&slabs=0 で旧 */
  var SLABS = params.get("slabs") !== "0";
  function slAbsent(key, p) {
    if (!SLABS || !p) return false;
    var cd = ((narabiAuto[key] || {}).cards || {})[String(p.no)] || {};
    return !!p.absent || /欠/.test(cd.h || "") || window.Derive.absentOf(state, key).indexOf(+p.no) >= 0;
  }
  var ABS_TAG = '<span class="abs-tag">欠</span>';
  /* #46（11/28 Naoto「（）の選手って何？とよく聞かれる」）補充・追加＝「補」「追」の札（欠と同じ形）。札は名前の前（欠も）・補＝青／追＝緑。
     &hjpos=post＝名前の後ろ（欠も後ろ＝旧の位置）／&hjcol=same＝補・追とも青／&hjtag=0＝旧（括弧・欠は後ろ） */
  var HJTAG = params.get("hjtag") !== "0";
  // #50（11/28 Naoto「やっぱり名前の後ろ・車番と近い・名前の書き出しがずれる」）既定＝後ろ。&hjpos=pre で前
  var HJPRE = HJTAG && params.get("hjpos") === "pre";
  if (HJTAG && params.get("hjcol") === "same") document.documentElement.classList.add("hjcol-same");
  /* #51（11/28 Naoto「2文字出して縦表示に・追加は薄い赤・補充は薄い青」）札の文字を2文字の縦書きに（欠場は「欠車」）。&hjv=0 で旧（1文字） */
  var HJV = HJTAG && params.get("hjv") !== "0";
  var HJSIDE = HJV && !HJPRE && params.get("hjside") !== "0"; // 🔄札を名前＋下の段の2行ぶんの右に大きく
/* #64（12/19 Naoto「赤字がつぶれて見える・枠と字が被る」）①③の札＝白い地に色の枠と字・真ん中そろえ（CSS html.hj64）。&hj64=0 で旧 */
var HJ64 = HJSIDE && params.get("hj64") !== "0";
if (HJ64) document.documentElement.classList.add("hj64");
  if (HJV) ABS_TAG = '<span class="abs-tag v2">欠車</span>';
  function hjTag(hj) { var k = String(hj).charAt(0), t = HJV ? (k === "追" ? "追加" : k === "補" ? "補充" : String(hj).slice(0, 2)) : k; return '<span class="abs-tag hj-tag' + (k === "追" ? " hj-tsui" : "") + (HJV ? " v2" : "") + (HJPRE ? " pre" : "") + '">' + esc(t) + "</span>"; }
  function absTag() { return HJPRE ? (HJV ? '<span class="abs-tag v2 pre">欠車</span>' : '<span class="abs-tag pre">欠</span>') : ABS_TAG; }
  function isJimoto(vName, pref) {
    var vp = VENUE_PREF[String(vName || "").replace(/\s/g, "")];
    return !!(JIMOTO && vp && String(pref || "").replace(/\s/g, "") === vp);
  }
  function renderSl2(el, race, key) {
    var na = narabiAuto[key] || {};
    var vName = String(key || "").split("|")[0];
    var scores = na.scores || {}, ages = na.ages || {}, cards = na.cards || {};
    var stOf = function (p) { return (cards[String(p.no)] || {}).st || []; };
    var live = race.racers.filter(function (p) { return !slAbsent(key, p); }); // §129 欠場は順位の色から外す
    var scRank = rankOf(live.map(function (p) { return scores[String(p.no)]; }));
    var colRank = SL2_COLS.map(function (c) { return rankOf(live.map(function (p) { return stOf(p)[c.i]; })); });
    var head = '<li class="sl2-th"><span></span><span></span><span class="sl2-ky">脚</span><span class="sl2-sc">得点</span>' +
      (SLROT ? slRotHtml(null, null, true) : SL2_COLS.map(function (c) { return '<span class="sl2-n' + (c.i === 7 ? " sl2-wr" : "") + '">' + c.h + "</span>"; }).join("")) + "</li>";
    var rotRank = SLROT ? SLROT_FACES.map(function (face) { return face.cols.map(function (col) { return rankOf(live.map(function (p) { return slRotVals(cards[String(p.no)], face, p)[col.i]; })); }); }) : null;
    // 🧪ライン順（9/27 Naoto「空席ワイプと同じくラインごとの並び・区切りは横線」・&slline=1）。
    //   並べ方は空席ワイプと同じ stcOrder（競りも同じ位置に並べる・並びが未発表なら車番順）
    var ord = SL2_LINE && !girlsNoOrd(race) ? stcOrder(race.racers, seatLinesOf(key, race)) : race.racers.map(function (p) { return { p: p, gap: false }; });
    // §186 競りの車番を縦のカッコではさむ（ライン順のときだけ＝競りの2人が上下に並んでいる）
    var seriEdge = NBSERI && SL2_LINE && !girlsNoOrd(race) ? seriEdgeOf(seatLinesOf(key, race)) : {};
    el.innerHTML = head + ord.map(function (o) {
      var p = o.p;
      var c = cards[String(p.no)] || {}, st = stOf(p);
      var sc = scores[String(p.no)] || "";
      var age = String(ages[String(p.no)] || "").replace(/[^0-9]/g, "");
      var sub = [p.pref, c.t ? c.t + "期" : "", age ? age + "歳" : ""].filter(Boolean).join(" ");
      var nums = SLROT ? slRotHtml(c, rotRank, false, p) : SL2_COLS.map(function (col, j) {
        var v = String(st[col.i] == null ? "" : st[col.i]).trim();
        return '<span class="sl2-n' + (col.i === 7 ? " sl2-wr" : "") + (!v || v === "0" ? " z" : "") +
          topCls(v, colRank[j]) + '">' + esc(v === "" ? "-" : v) + "</span>";
      }).join("");
      var shl = slHitNow(); // §54 的中の車番の行を光らせる
      var hitRow = !!(shl && shl.key === key && shl.cars[+p.no]);
      // 的中の行＝車番バッジは買目チップと同じ hit-glow（同じ拍子・光だけ）＋行を光の帯がキラーンと横切る（--shd＝全行同時・9/28 Naoto）
      var ph = hitRow ? hitPhaseStyle() : "";
      var shd = hitRow ? ' style="--shd:-' + (((Date.now() - hitPhase0) % 2000 + 2000) % 2000) + 'ms"' : "";
      var ab = slAbsent(key, p); // §129
      var hj = c.h && !/欠/.test(c.h) ? c.h : ""; // 補充・追加だけ（keirin.jp の同じ欄に「(欠場)」も入る＝括弧付きの補充扱いにしない）
      return '<li class="sl2-row' + (seriEdge[+p.no] ? " sl2-seri sl2-seri-" + seriEdge[+p.no] : "") + (o.gap ? " sl2-lg" : "") + (hitRow ? " sl2-hit" : "") + (ab ? " sl-abs" : "") + '"' + shd + '><i class="car c' + p.no + (hitRow ? " hit-glow" : "") + '"' + ph + ">" + p.no + "</i>" +
        '<span class="sl2-nm' + (HJSIDE && (hj || ab) ? " nm-side" : "") + '"><span class="sl2-name' + (isJimoto(vName, p.pref) ? " jm" : "") + '">' + (HJPRE ? (ab ? absTag() : "") + (hj ? hjTag(hj) : "") : "") + (SL3 && hj && !HJTAG ? "(" + esc(p.name) + ")" : esc(p.name)) +
        (HJPRE || HJSIDE ? "" : (hj && HJTAG ? hjTag(hj) : !SL3 && hj ? '<span class="sl2-hj">(' + esc(String(hj).charAt(0)) + ")</span>" : "") + (ab ? ABS_TAG : "")) + "</span>" +
        '<span class="sl2-sub">' + (isJimoto(vName, p.pref) && sub.indexOf(p.pref) === 0 // 地元は下段の県名も同じ色（§52）
          ? '<span class="jm">' + esc(p.pref) + "</span>" + esc(sub.slice(p.pref.length)) : esc(sub)) + "</span>" +
        (HJSIDE && (hj || ab) ? '<span class="sl2-tags">' + (hj ? hjTag(hj) : "") + (ab ? ABS_TAG : "") + "</span>" : "") + "</span>" +
        '<span class="sl2-ky">' + esc(c.k || p.kyaku || "") + "</span>" +
        '<span class="sl2-sc' + topCls(sc, scRank) + '">' + esc(sc || "-") + "</span>" + nums + "</li>";
    }).join("");
    el.classList.add("sl2");
    el.classList.toggle("sl3", SL3);
  }
  /** 🧪slhd=4：①出走表の見出し＝場名R（上限40px）とクラス（×0.63）を、どちらも1行に収まる最大へ（9/27 Naoto「もっと大きく」）。
      実測＝案3で「出走表」ありだと いわき平12R＋Ｓ級一次予選は27px・武雄3Rなら41px＝長さで大きく違うのでレースごとに決める */
  function fitSlHead(subEl) {
    if (subEl && document.documentElement.classList.contains("slmid")) return fitSlHeadMid(subEl);
    if (!subEl || !document.documentElement.classList.contains("slfit")) return;
    var vr = subEl.querySelector(".sl-vr"), cls = subEl.querySelector(".sl-cls");
    if (!vr) return;
    for (var fs = 40; fs >= 20; fs--) {
      var cf = Math.round(fs * 0.63);
      vr.style.fontSize = fs + "px"; if (cls) cls.style.fontSize = cf + "px";
      if (!vr.offsetHeight) return; // 非表示（①以外のシーン）＝測れない
      if (vr.offsetHeight < fs * 1.6 && (!cls || cls.offsetHeight < cf * 1.9)) break;
    }
  }
  /** 🧪slhd=7|8（9/27 Naoto「高さは変えない・出走表の文字は不要・その範囲で最大・クラスは右詰め・場名Rは残りの左の中央」）。
      見出しの高さ45pxは固定（CSS）。場名R＝高さに入る上限（45−6px）から、横に入るまで1pxずつ下げる。クラスは場名Rの0.62倍（上限22px） */
  function fitSlHeadMid(subEl) {
    var vr = subEl.querySelector(".sl-vr"), cls = subEl.querySelector(".sl-cls");
    var head = subEl.parentElement;
    if (!vr || !head || !head.clientHeight) return;
    var top = Math.min(40, head.clientHeight - 6);
    for (var fs = top; fs >= 18; fs--) {
      var cf = Math.min(22, Math.round(fs * 0.62));
      vr.style.fontSize = fs + "px"; if (cls) cls.style.fontSize = cf + "px";
      if (vr.scrollWidth <= vr.clientWidth + 0.5) break;
    }
  }
  /** 行の高さ＝（リストの高さ − 見出し）÷ 車数（上限 SL2_ROW）。字の大きさは行の高さに比例（CSS --sl2-rh） */
  var SL2_ROW = 66;
  function fitSl2(el) {
    var n = el.querySelectorAll(".sl2-row").length, th = el.querySelector(".sl2-th");
    if (!n || !el.clientHeight) return;
    var rh = Math.min(SL2_ROW, Math.floor((el.clientHeight - (th ? th.offsetHeight : 0) - 4) / n));
    el.style.setProperty("--sl2-rh", rh + "px");
    // 長い名前（「川口 公太朗」＋(補)等）は欄に入るまでその名前だけ縮める（9/27 数字の列を広げた分、名前の欄が細くなった）
    el.querySelectorAll(".sl2-name, .sl2-sub").forEach(function (nm) { // 下段（「神奈川 105期 43歳」等）も同じ
      nm.style.fontSize = "";
      if (nm.scrollWidth > nm.clientWidth + 1) {
        var fs = parseFloat(getComputedStyle(nm).fontSize);
        nm.style.fontSize = Math.max(12, Math.floor(fs * nm.clientWidth / nm.scrollWidth)) + "px";
      }
    });
  }

  /* ---------- 空席ワイプの出走表（9/25 Naoto・🧪SEATCARD） ----------
     ①トークで席が1つ空いたとき、その穴（752×423・不透明で塞いである）に「ライン順の出走表＋直近4ヶ月の10列」。
     見た目の正本＝モック/空席出走表_試作5.png（Naoto OK）。並べ方・役割は選手DB（riders/js/today.js の
     lineOrder / rolesFromLines）の写し＝選手DBと同じ順・同じ言葉で出す。
     描くのは両方の席の箱（#seatcard-a/b）で、見えるのは空いている席だけ（CSS body.seat-*-off）。 */
  var seatLinesMemo = {}; // raceKey → lines（一度取れた並びは当日中は空で上書きしない＝keirin.jpは発走後に並びを落とす）
  var STC_ROLE = { head: "先頭", bante: "番手", third: "3番手", fourth: "4番手〜", solo: "単騎", seri: "競り" };
  // 箱の高さの配分（px）＝CSSの .stc-hd / .stc-th / .stc-gap と同じ値。行の高さだけJSで決める
  // 行の高さ＝残りを車数で割る（9車・5ラインで36px＝試作5）。7車立て等で下が余らないよう最大46pxまで伸ばす
  var STC_H = 420 - 4, STC_HD = 38, STC_TH = 22, STC_GAP = 7, STC_ROW = 46;
  // ②③のワイプ（544×404）＝①の「得点」までの列だけ（9/25 Naoto「①の得点までのバージョンでいい」）。箱の高さ＝404−枠3−カード枠4
  var STC_H_CMP = 404 - 3 - 4;
  var STC_BOX = { talk: ["seatcard-a", "seatcard-b"], race: ["seatcard-race-a", "seatcard-race-b"], tenkai: ["seatcard-tk-a", "seatcard-tk-b"] };

  /** 「25 417 36」→ [[[2],[5]],[[4],[1],[7]],[[3],[6]]]（競りは分からない＝全部1人ずつ） */
  function linesFromText(t) {
    return window.Keirin.normalize(t || "").split(/[^0-9]+/).filter(Boolean).map(function (g) {
      return g.split("").map(function (c) { return [+c]; });
    });
  }
  /** 使う並び＝手修正（state.narabi）＞構造版（時刻表 r.lines ／ narabi応答 lines）＞当日の記憶＞文字列版 */
  function seatLinesOf(key, race) {
    var manual = key ? ((state.narabi || {})[key] || "") : "";
    if (manual) return linesFromText(manual);
    var na = key ? narabiAuto[key] : null;
    var L = (race && race.lines && race.lines.length) ? race.lines
      : (na && na.lines && na.lines.length) ? na.lines
      : linesFromText((race && race.narabi) || (na && na.val) || "");
    if (L.length) { seatLinesMemo[key] = L; return L; }
    return seatLinesMemo[key] || [];
  }
  function stcRoles(lines) {
    var map = {};
    lines.forEach(function (line) {
      var isSolo = line.length === 1 && line[0].length === 1;
      line.forEach(function (pos, i) {
        if (pos.length > 1) { pos.forEach(function (c) { map[c] = "seri"; }); return; }
        map[pos[0]] = isSolo ? "solo" : i === 0 ? "head" : i === 1 ? "bante" : i === 2 ? "third" : "fourth";
      });
    });
    return map;
  }
  /* §139（10/16 えーす要望）ガールズ（クラス「Ｌ級ガ…」）の出走表は車番順（全員単騎＝並び順にする意味がない）。
     ①③の出走表・空席ワイプとも。下の並び（ライン無し ← …）は keirin.jp のまま。&glno=0 で旧（並び順） */
  var GLNO = params.get("glno") !== "0";
  function girlsNoOrd(race) { return GLNO && /[LＬ]\s*級|ガールズ/.test((race && race.cls) || ""); }
  /** 行の順＝並び順（ラインの切れ目に gap）。並びに無い車は末尾に車番順＝黙って消さない */
  function stcOrder(racers, lines) {
    if (!lines.length) return racers.map(function (p) { return { p: p, gap: false }; });
    var byNo = {}, used = {}, out = [];
    racers.forEach(function (p) { byNo[p.no] = p; });
    lines.forEach(function (line) {
      var first = true;
      line.forEach(function (pos) {
        pos.forEach(function (c) {
          if (!byNo[c] || used[c]) return;
          used[c] = 1;
          out.push({ p: byNo[c], gap: first && out.length > 0 });
          first = false;
        });
      });
    });
    racers.filter(function (p) { return !used[p.no]; }).forEach(function (p, i) {
      out.push({ p: p, gap: i === 0 && out.length > 0 });
    });
    return out;
  }
  /* 🧪（10/4 Naoto）②の1人配信＝下の予想枠はその人の買目で丸々使い、空いた席のワイプ（出走表）に放送のレースの3連単人気順。
     手元だけのモック＝&soloodds=9（1〜9・3段×3列）｜18（1〜18・6段×3列）。席の人が放送のレースに入力なし＝予想枠がもう1〜18番人気＝ワイプは従来の出走表 */
  // ✅10/4 本番既定ON（18件）・&soloodds=0 で旧（ワイプは出走表・予想なしは予想枠に1〜18）／&soloodds=9 で1〜9
  var SOLOODDS = params.get("soloodds") === "0" ? 0 : (params.get("soloodds") === "9" ? 9 : 18);
  /* 🧪（10/4 Naoto「③も②と同じような感じで」）③レース展開の1人配信も、空いた席のワイプに3連単オッズ人気順。
     レースは③の盤面のレース（トークのレース＝左の出走表と同じ）。③の予想帯はもともと人気順を出さない＝そのまま。✅10/4 本番既定ON・&tksolo=0 で旧（ワイプは出走表） */
  var TKSOLO = params.get("tksolo") !== "0";
  function soloOddsWipe(vName, rNo, boxes) {
    if (!SOLOODDS || !(SCENE === "race" || (SCENE === "tenkai" && TKSOLO) || (SCENE === "talk" && TK1SOLO)) || !vName || !rNo) return false;
    // ①（§124）＝出走表のレースの人気順が予想枠にもう出ているならワイプは出走表のまま（被らない）
    if (SCENE === "talk" && (!tk1Shown || tk1Shown.indexOf(window.Derive.raceKey(vName, rNo)) >= 0)) return false;
    var seats = seatMap(), rc = seats.a && !seats.b ? seats.a : (seats.b && !seats.a ? seats.b : null);
    if (!rc) return false;
    var k = window.Derive.raceKey(vName, rNo);
    // 10/4 Naoto「予想枠を空ける」＝入力の有無に関係なく人気順はワイプ（予想枠には出さない・renderPreds の soloWipeRk）
    // ワイプは縦長に近い（532×354）＝3列だと横で頭打ち（0.84〜0.88倍）→2列（1〜9＝5段＋4段／1〜18＝9段×2列）で大きく
    var rk = rankOddsHtml(k, 0, SOLOODDS, Math.ceil(SOLOODDS / 2));
    if (!rk) return false; // オッズ取得待ち＝出走表のまま（届いたら renderPreds から描き直す）
    // 10/4 Naoto＝タイトル帯は灰色の地に黒文字・大きく・文言は「3連単オッズ人気順」（枠に余裕がある）
    var soSw = DROP && SOLODROP && dropRows(k), soSt = "--swd:" + -(Date.now() % DROPSW_MS) + "ms;--swms:" + DROPSW_MS + "ms"; // #75
    if (soSw) rk = '<div class="rk-odds rk-sw" style="' + soSt + '"><div class="rk-swp rk-swa">' + rk + '</div><div class="rk-swp rk-swb"><div class="rk-odds rk-dstack">' + dropColHtml(k, true, 1, SOLODROPN) + '</div></div><div class="rk-swbar"></div></div>';
    var html = '<div class="stc-hd stc-rkhd"><b class="stc-vr">' + esc(vName + " " + rNo + "R") + '</b><span class="stc-rklab">' +
      (soSw ? '<span class="rk-swt rk-rcsw" style="' + soSt + '"><span class="rk-swa">3連単オッズ人気順</span><span class="rk-swb">発走' + DROPMIN + "分前からの下落</span></span>" : "3連単オッズ人気順") + "</span></div>" +
      '<div class="stc-rkbody">' + rk + "</div>";
    if (soSw) html = html.replace(/--swd:-?\d+ms/g, "--swd:0ms"); // data-rkh の比べ直しで毎回描き直さない（位相は下の style で時計に合わせる）
    boxes.forEach(function (b) {
      if (b.getAttribute("data-rkh") !== html) { b.setAttribute("data-rkh", html); b.innerHTML = html; }
      if (soSw) Array.prototype.forEach.call(b.querySelectorAll(".rk-sw, .rk-rcsw"), function (e) { e.style.setProperty("--swd", -(Date.now() % DROPSW_MS) + "ms"); }); // #75 時計に合わせた位相
      b.classList.add("stc-rk");
      var body = b.querySelector(".stc-rkbody");
      fitRankOdds(body);
      requestAnimationFrame(function () { fitRankOdds(body); });
    });
    wipeFin(boxes); // #38 確定キラーン
    requestAnimationFrame(function () { wipeFin(boxes); });
    return true;
  }
  /* #17（11/17〜18 Naoto）①トークのカメラのワイプの左右の帯（4:3のカメラの左右の黒）に、終わったレースの3連単の配当。既定ON・&sidepay=0 で旧（帯なし）。
     帯1本＝1場（帯は左から①②③④＝左の人の左・右、右の人の左・右）。上に場名・下へ1R→（1行「7R 1,036」・「倍」は付けない・12Rまで入る）。
     対象＝今日、結果が1つでも出た場＋今の本日設定の場（本日設定から外した場も残す）。並び＝1Rの発走が早い順に左から埋める。
     5場目＝全レースが終わり本日設定にもない場の一番早いものを押し出して左へ詰め、新しい場は④（本日設定の場は押し出さない＝なるべく4場表示）。
     終わって本日設定から外れた場は見出しを灰色＋「終了」。使わない帯は白いまま。
     的中＝今の席の人が当てた行をメンバーカラーの薄い地（2人的中＝右上の角→左下の角の斜め線で2色）。勝負レース（note予想）は R の右に🔥。新しい結果は少し落ちて金色にふわっと光る。
     一人配信＝帯は2人配信と同じ4本。空いた席のワイプは真ん中の4:3に縮めて真っ白（中身は未定・人気順はワイプに出さない＝予想枠には出ている） */
  var SIDEPAY = params.get("sidepay") !== "0";
  /* #18（11/18 Naoto＝C案）帯の文字を大きく。既定ON・&sp18=0 で旧 */
  var SP18 = params.get("sp18") !== "0";
  if (SP18) document.documentElement.classList.add("sp18");
  /* #19（11/19 Naoto）倍率の色分け＝10倍未満は赤（オッズ画面の赤オッズと同じ読み方）・100倍以上は青。既定ON・&sp19=0 で旧 */
  var SP19 = params.get("sp19") !== "0";
  function sp19Cls(amount) { var m = amount / 100; return !SP19 ? "" : m < 10 ? " sp-lo" : m >= 100 ? " sp-hi" : ""; }
  /* #20（11/19 Naoto）倍率の数字を1文字ずつ同じ幅の箱に＝「1」だけ細くて桁がずれるのを直す。既定ON・&sp20=0 で旧 */
  var SP20 = params.get("sp20") !== "0";
  function sp20Dig(s) { return !SP20 ? s : s.replace(/\d/g, '<u class="sp-dg">$&</u>'); }
  function sp18Mult(amount) { // 整数と小数を別の箱に（小数点の位置を縦にそろえる・1,000倍以上は整数だけ）
    var t = spMult(amount), i = t.indexOf(".");
    var a = i < 0 ? t : t.slice(0, i), b = i < 0 ? "" : t.slice(i);
    return '<span class="sp-m' + (t.length >= 6 ? " sp-m-long" : "") + sp19Cls(amount) + '"><b class="sp-mi">' + sp20Dig(a) + '</b><i class="sp-md">' + sp20Dig(b) + "</i></span>";
  }
  function sp18FitHead(el) { // 場名が帯の幅に入りきらなければ1pxずつ縮める（22px→最小14px）
    var hd = el.querySelector(".sp-head");
    if (!hd || !hd.clientWidth) return;
    hd.style.fontSize = "";
    var fs = parseFloat(getComputedStyle(hd).fontSize) || 22;
    while (hd.scrollWidth > hd.clientWidth + 1 && fs > 14) { fs -= 1; hd.style.fontSize = fs + "px"; }
  }
  /* #28（11/21 Naoto）帯に全レース（まだのレースは番号だけ）・空白は斜めの縞・新しい結果は右から滑り込む・押し出しは縦。既定ON・&sp28=0 で旧 */
  var SP28 = SIDEPAY && params.get("sp28") !== "0";
  var SP28PSEC = 4, SP28STEP = 1067;
  var SP28CXL = params.get("sp28cxl") !== "0"; // #28 追補（11/21）後のレースの結果があるのに結果の無いレース＝「中止」 // 押し出し＝4秒・帯ごとのずれ（右の帯から）
  if (SP28) document.documentElement.classList.add("sp28");
  var SP_ITEM_H = 31, SP_HEAD_H = 36; // 1行の高さ・場名の高さ
  var SP_END_AFTER = 30 * 60; // 外した場は最終レースの発走からこれだけたったら「終了」（結果が全部そろわなくても）
  if (SIDEPAY) document.documentElement.classList.add("sidepay");
  function spMult(amount) { // 100円あたりの払戻→倍率（1,000倍以上はカンマ付きの整数）
    var m = amount / 100;
    return m >= 1000 ? Math.round(m).toLocaleString("ja-JP") : (Math.round(m * 10) / 10).toFixed(1);
  }
  function spColorOfName(name) { // 名前→メンバーカラー（名簿＝全員。なければ今の顔ぶれ）
    var c = null;
    (state.roster || []).forEach(function (r) { if (r && r.name === name && r.color) c = r.color; });
    if (!c) (state.racers || []).forEach(function (r) { if (r && r.name === name && r.color) c = r.color; });
    return (c && window.Derive.colorOf(c)) || "#888";
  }
  function spHitColors(vName, no) { // 11/18 Naoto（B案）＝今日そのレースを当てた人を全員（席にいない人も）。今の席の人（a→b）が先・最大2色
    var seats = seatMap(), place = vName + no + "R", who = [];
    (derived.hits || []).forEach(function (h) { if (h.place === place && who.indexOf(h.racerName) < 0) who.push(h.racerName); });
    if (!who.length) return [];
    var names = [];
    ["a", "b"].forEach(function (s) { var rc = seats[s]; if (rc && who.indexOf(rc.name) >= 0) names.push(rc.name); });
    who.forEach(function (n) { if (names.indexOf(n) < 0) names.push(n); });
    return names.slice(0, 2).map(spColorOfName);
  }
  function spVenueList() { // 帯に出す場 [{name, f, ended, set}]（左→右の順・最大4）
    var set = {}; (state.venues || []).forEach(function (v) { set[v.name] = 1; });
    var has = {}; Object.keys(state.results || {}).forEach(function (k) { has[k.split("|")[0]] = 1; });
    var out = [];
    (timetable.venues || []).forEach(function (tv) {
      if (!set[tv.name] && !has[tv.name]) return;
      var f = 1e9, last = -1, all = (tv.races || []).length > 0;
      (tv.races || []).forEach(function (r) { var s = timeToSec(r.start); if (s !== null && s < f) f = s; if (s !== null && s > last) last = s; if (!(state.results && state.results[window.Derive.raceKey(tv.name, r.no)])) all = false; });
      // 終了＝本日設定から外れていて、全レースの結果がそろった か 最終レースの発走から30分たった（11/18 本番＝外した場の最終レースの結果が取れていなかった）
      out.push({ name: tv.name, f: f, ended: !set[tv.name] && (all || (last >= 0 && nowSec() >= last + SP_END_AFTER)), set: !!set[tv.name] });
    });
    out.sort(function (a, b) { return a.f - b.f; });
    while (out.length > 4) { // 押し出し＝終わった場の古い方から。なければ本日設定にない古い方から
      var i = -1;
      out.some(function (v, j) { if (v.ended) { i = j; return true; } return false; });
      if (i < 0) out.some(function (v, j) { if (!v.set) { i = j; return true; } return false; });
      if (i < 0) i = 0;
      out.splice(i, 1);
    }
    return out;
  }
  function spBlankWipe() { // 一人配信の空いた席のワイプ＝真っ白（出したら true＝出走表・人気順は描かない）
    var boxes = (STC_BOX.talk || []).map(function (id) { return $(id); }).filter(Boolean);
    var sm = seatMap(), one = SIDEPAY && SCENE === "talk" && state ? (sm.a && !sm.b ? "b" : (sm.b && !sm.a ? "a" : null)) : null;
    var hit = false;
    boxes.forEach(function (b) {
      if (one && b.id === "seatcard-" + one) {
        if (!b.classList.contains("stc-blank")) { b.innerHTML = ""; b._html = ""; b._stcN = 0; }
        b.classList.add("stc-blank");
        b.classList.remove("stc-rk", "stc-one");
        b.removeAttribute("data-rkh");
        hit = true;
      } else if (b.classList.contains("stc-blank")) { // 白をやめる＝次の描画で出走表を描き直させる
        b.classList.remove("stc-blank");
        b._html = null;
      }
    });
    return hit;
  }
  function sidePayRender() {
    if (!SIDEPAY || SCENE !== "talk" || !state || !timetable) return;
    var seats = seatMap();
    var vs = spVenueList();
    var done = []; // 帯に出す場の終わったレース（3連単の払戻が入っている）を発走の順に
    vs.forEach(function (v) {
      (timetable.venues || []).forEach(function (tv) {
        if (tv.name !== v.name) return;
        (tv.races || []).forEach(function (r) {
          var k = window.Derive.raceKey(tv.name, r.no), res = state.results && state.results[k];
          if (!res || !res.payouts) return;
          var p = res.payouts.filter(function (x) { return x.type === "3連単" && x.amount > 0; })[0];
          if (p) done.push({ k: k, v: tv.name, no: r.no, s: timeToSec(r.start) || 0, amount: p.amount });
        });
      });
    });
    done.sort(function (a, b) { return a.s - b.s; });
    var strips = []; // 帯＝左の人の左・右、右の人の左・右（一人配信でも4本）。誰も座っていなければ出さない
    ["a", "b"].forEach(function (s) {
      var cam = document.querySelector("#scene-talk .talk-cams .cam.slot-" + s);
      if (!cam) return;
      var mk = function (side) {
        var el = cam.querySelector(".sp-strip.sp-" + side);
        if (!seats.a && !seats.b) { if (el) el.parentNode.removeChild(el); return; }
        if (!el) { el = document.createElement("div"); el.className = "sp-strip sp-compact sp-" + side; cam.appendChild(el); }
        var w = Math.max(0, Math.round((cam.clientWidth - cam.clientHeight * 4 / 3) / 2)); // 4:3のカメラの左右の黒の幅
        el.style.width = w + "px";
        cam.style.setProperty("--spw", w + "px"); // 名札・連続的中の札をカメラの映像の中へ
        strips.push(el);
      };
      mk("l"); mk("r");
    });
    spBlankWipe();
    strips.forEach(function (el, si) {
      var v = vs[si] || null; // 左から埋める
      var capN = Math.max(0, Math.floor((el.clientHeight - SP_HEAD_H) / SP_ITEM_H));
      var mine = v ? done.filter(function (x) { return x.v === v.name; }) : [];
      if (SP28) { sp28Strip(el, si, strips.length, v, mine, capN); return; } // #28
      mine = mine.slice(Math.max(0, mine.length - capN)); // 入りきらなければその場の古いレースから押し出す
      var h = v ? '<div class="sp-head' + (v.ended ? " sp-ended" : "") + '">' + esc(v.name) + (v.ended ? '<small class="sp-end">' + (SP18 ? "終" : "終了") + '</small>' : gradeBadgeShort(v.name)) + "</div>" + mine.map(function (x) {
        var hc = spHitColors(x.v, x.no), st = "";
        if (hc.length) st = ' style="--c1:' + hc[0] + ";--c2:" + (hc[1] || hc[0]) + '"';
        return '<div class="sp-item' + (hc.length ? " sp-hit" : "") + (hc.length > 1 ? " sp-hit2" : "") + '" data-k="' + esc(x.k) + '"' + st + '><span class="sp-vr">' + x.no + (SP18 ? "" : "R") + '</span>' + (SP18 ? sp18Mult(x.amount) : '<span class="sp-m">' + spMult(x.amount) + "</span>") + "</div>";
      }).join("") : "";
      if (el.getAttribute("data-h") === h) return;
      var had = {};
      el.querySelectorAll(".sp-item").forEach(function (it) { had[it.getAttribute("data-k")] = 1; });
      el.setAttribute("data-h", h); el.innerHTML = h;
      if (SP18) sp18FitHead(el);
      if (el.getAttribute("data-init")) el.querySelectorAll(".sp-item").forEach(function (it) { if (!had[it.getAttribute("data-k")]) it.classList.add("sp-new"); });
      el.setAttribute("data-init", "1");
    });
  }
  if (SIDEPAY && SCENE === "talk") setInterval(sidePayRender, 1000);
  /* #28 帯1本の中身。全レースを番号順に（終わったレース＝倍率／まだのレース＝番号だけ）・最終Rより下は縞。中身は .sp-in の箱に入れる（押し出しで古い箱と新しい箱を一緒に動かすため） */
  function sp28Strip(el, si, nStrips, v, mine, capN) {
    var rows = [], doneBy = {};
    mine.forEach(function (x) { doneBy[x.no] = x; });
    if (v) (timetable.venues || []).forEach(function (tv) {
      if (tv.name !== v.name) return;
      (tv.races || []).slice().sort(function (a, b) { return a.no - b.no; }).forEach(function (r) { rows.push(doneBy[r.no] || { no: r.no, wait: true }); });
    });
    if (SP28CXL) { // 後のレースの結果がもう入っているのに結果の無いレース＝中止（または不成立）
      var lastDoneNo = -1; rows.forEach(function (x) { if (!x.wait && x.no > lastDoneNo) lastDoneNo = x.no; });
      // 12/30 Naoto：KEIRIN.JP停止中（時刻表が手入力）は、結果が取れていないだけのレース（結果なし・仮の不的中 missAuto）を中止と書かず空欄のまま
      var rsM = timetable.manualMode || timetable.source === "manual" ? state.results || {} : null;
      rows.forEach(function (x) {
        if (!x.wait || x.no >= lastDoneNo) return;
        if (rsM) { var rr = rsM[window.Derive.raceKey(v.name, x.no)]; if (!rr || rr.missAuto) return; }
        x.wait = false; x.cxl = true;
      });
    }
    if (rows.length > capN) { // 入りきらない＝終わったレースの古い方から外す（まだのレースは3つ残す）
      var nDone = rows.filter(function (x) { return !x.wait; }).length;
      var st = Math.max(0, Math.min(rows.length - capN, nDone - capN + 3));
      rows = rows.slice(st, st + capN);
    }
    var head = v ? '<div class="sp-head' + (v.ended ? " sp-ended" : "") + '">' + esc(v.name) + (v.ended ? '<small class="sp-end">' + (SP18 ? "終" : "終了") + '</small>' : gradeBadgeShort(v.name)) + "</div>" : "";
    var body = rows.map(function (x) {
      if (x.cxl) return '<div class="sp-item sp-cxl" data-c="' + x.no + '"><span class="sp-vr">' + x.no + (SP18 ? "" : "R") + '</span><span class="sp-m sp-cxlm">中止</span></div>';
      if (x.wait) return '<div class="sp-item sp-wait" data-w="' + x.no + '"><span class="sp-vr">' + x.no + (SP18 ? "" : "R") + '</span><span class="sp-m"></span></div>';
      var hc = spHitColors(x.v, x.no), stl = "";
      if (hc.length) stl = ' style="--c1:' + hc[0] + ";--c2:" + (hc[1] || hc[0]) + '"';
      return '<div class="sp-item' + (hc.length ? " sp-hit" : "") + (hc.length > 1 ? " sp-hit2" : "") + '" data-k="' + esc(x.k) + '"' + stl + '><span class="sp-vr">' + x.no + (SP18 ? "" : "R") + '</span>' + (SP18 ? sp18Mult(x.amount) : '<span class="sp-m">' + spMult(x.amount) + "</span>") + "</div>";
    }).join("");
    var h = v ? head + body + '<div class="sp-fill"></div>' : '<div class="sp-fill sp-unused"></div>';
    var cur = el.querySelector(".sp-in:not(.sp-out)");
    var vName = v ? v.name : "";
    if (cur && cur.getAttribute("data-h") === h) return;
    var had = {};
    if (cur) cur.querySelectorAll(".sp-item[data-k]").forEach(function (it) { had[it.getAttribute("data-k")] = 1; });
    var prevV = el.getAttribute("data-v");
    var init = !!el.getAttribute("data-init");
    var markNew = function (box) { box.querySelectorAll(".sp-item[data-k]").forEach(function (it) { if (!had[it.getAttribute("data-k")]) it.classList.add("sp-new28"); }); };
    var box;
    if (init && cur && prevV !== vName) { // 押し出し＝古い箱は下へ・新しい箱は上から（同じ速さで一緒に）。右の帯から順に動き出す
      var dl = Math.max(0, nStrips - 1 - si) * SP28STEP;
      el.querySelectorAll(".sp-in.sp-out").forEach(function (o) { o.parentNode.removeChild(o); });
      box = document.createElement("div"); box.className = "sp-in sp-from"; box.setAttribute("data-h", h); box.innerHTML = h;
      cur.classList.remove("sp-from"); cur.classList.add("sp-out"); cur.style.animationDelay = dl + "ms";
      box.style.animationDelay = dl + "ms";
      el.appendChild(box);
      el._spPushUntil = Date.now() + SP28PSEC * 1000 + dl;
      setTimeout(function () { if (cur.parentNode) cur.parentNode.removeChild(cur); box.classList.remove("sp-from"); box.style.animationDelay = ""; }, SP28PSEC * 1000 + 300 + dl);
    } else if (cur && (el._spPushUntil || 0) > Date.now()) { // 押し出しの途中に中身が変わった＝動いている新しい箱の中身だけ差し替える（動きは止めない）
      cur.setAttribute("data-h", h); cur.innerHTML = h; box = cur;
      if (prevV === vName) markNew(box);
    } else {
      el.querySelectorAll(".sp-in").forEach(function (o) { o.parentNode.removeChild(o); });
      box = document.createElement("div"); box.className = "sp-in"; box.setAttribute("data-h", h); box.innerHTML = h;
      el.appendChild(box);
      if (init && prevV === vName) markNew(box);
    }
    el.setAttribute("data-v", vName);
    el.setAttribute("data-init", "1");
    var hd = box.querySelector(".sp-head");
    if (SP18 && hd && hd.clientWidth) { hd.style.fontSize = ""; var fs = parseFloat(getComputedStyle(hd).fontSize) || 22; while (hd.scrollWidth > hd.clientWidth + 1 && fs > 14) { fs -= 1; hd.style.fontSize = fs + "px"; } }
  }
  function renderSeatCard(vName, rNo) {
    var cmp = SCENE !== "talk"; // ②③＝得点までの短い版
    var boxes = (STC_BOX[SCENE] || []).map(function (id) { return $(id); }).filter(Boolean);
    if (!boxes.length) return;
    if (SCENE === "talk" && spBlankWipe()) return; // #17 一人配信の空いた席のワイプ＝真っ白
    if (soloOddsWipe(vName, rNo, boxes)) return;
    boxes.forEach(function (b) { b.classList.remove("stc-rk"); b.removeAttribute("data-rkh"); });
    var race = null;
    if (vName && rNo && timetable) {
      (timetable.venues || []).forEach(function (tv) {
        if (tv.name !== vName) return;
        (tv.races || []).forEach(function (r) { if (r.no === +rNo) race = r; });
      });
    }
    var html;
    if (!race || !race.racers || !race.racers.length) {
      html = '<div class="stc-hd"><b class="stc-vr">' + esc(vName && rNo ? vName + " " + rNo + "R" : "") +
        '</b></div><div class="stc-empty">' + (timetable && timetable.source === "manual" ? "出走表はお休み中です" : "出走表データ取得待ち") + '</div>';
      boxes.forEach(function (b) { b.classList.remove("stc-one"); });
    } else {
      var key = window.Derive.raceKey(vName, rNo);
      if (!narabiAuto[key]) ensureNarabi(vName, rNo, key);
      var na = narabiAuto[key] || {};
      var scores = na.scores || {}, ages = na.ages || {}, cards = na.cards || {};
      var lines = seatLinesOf(key, race);
      var roles = stcRoles(lines);
      var ord = stcOrder(race.racers, girlsNoOrd(race) ? [] : lines); // §139 ガールズは車番順
      // 得点1位＝赤・2位＝青（同点は同色）＝右レールの出走表と同じ
      var vals = [];
      race.racers.forEach(function (p) {
        if (slAbsent(key, p)) return; // §129 欠場は順位の色から外す
        var v = parseFloat(scores[String(p.no)]);
        if (!isNaN(v) && vals.indexOf(v) < 0) vals.push(v);
      });
      vals.sort(function (a, b) { return b - a; });
      /* B・H・S も得点と同じ＝レース内の1位赤・2位青（同じ数字は同じ色・0と空は数えない）（9/26 Naoto）。st[4..6]＝B H S */
      var bhsRank = {};
      [4, 5, 6].forEach(function (i) {
        var vs = [];
        race.racers.forEach(function (p) {
          if (slAbsent(key, p)) return;
          var v = parseFloat(((cards[String(p.no)] || {}).st || [])[i]);
          if (v > 0 && vs.indexOf(v) < 0) vs.push(v);
        });
        bhsRank[i] = vs.sort(function (a, b) { return b - a; });
      });
      // 9車立て＝名前の下の段（府県・期・年齢）をやめて1段に・府県だけ名前の右に小さく（9/26 Naoto＝2段だと下の段が約11pxで読めない）
      var one = ord.length >= 9;
      var gaps = ord.filter(function (o) { return o.gap; }).length;
      var rh = Math.min(STC_ROW, Math.floor(((cmp ? STC_H_CMP : STC_H) - STC_HD - STC_TH - gaps * STC_GAP) / ord.length));
      // 列の区切り（mid＝右の列を広げて線を左右の数字のまん中へ・試作4〜5のNaoto指定）
      var SEP = SHB ? { 0: 1, 6: 1, 7: 1 } : { 0: 1, 4: 1, 7: 1 }; // 区切り線は組の先頭（S→H→B なら S＝st[6]）
      var COLI = cmp ? (SHB ? [6, 5, 4] : [4, 5, 6]) : (SHB ? [0, 1, 2, 3, 6, 5, 4, 7, 8, 9] : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
      // ②③＝得点の右に B H S（9/25 Naoto）＝得点｜Bに区切り線
      var gapRow = cmp
        ? '<div class="stc-row stc-gap">' + new Array(6).join("<span></span>") + '<span class="sep"></span><span></span><span></span></div>'
        : '<div class="stc-row stc-gap">' + new Array(6).join("<span></span>") +
        '<span class="sep"></span><span></span><span></span><span></span><span class="sep"></span>' +
        '<span></span><span></span><span class="sep"></span><span></span><span></span><span class="sep"></span></div>';
      var body = ord.map(function (o) {
        var p = o.p, c = cards[String(p.no)] || {};
        var st = c.st || [];
        var sc = scores[String(p.no)] || "";
        var sv = parseFloat(sc);
        var scls = sv === vals[0] ? " top1" : (vals.length > 1 && sv === vals[1]) ? " top2" : "";
        var age = String(ages[String(p.no)] || "").replace(/[^0-9]/g, "");
        var sub = one ? (p.pref || "") : [p.pref, c.t ? c.t + "期" : "", age].filter(Boolean).join(" ");
        var jm = isJimoto(vName, p.pref); // 地元＝名前と府県を濃い金（§52）
        var nums = "";
        for (var ci = 0; ci < COLI.length; ci++) { // ②③＝S H B（st[6..4]）だけ
          var i = COLI[ci];
          var v = String(st[i] == null ? "" : st[i]).trim();
          var rk = bhsRank[i], fv = parseFloat(v);
          var tcls = rk && fv > 0 ? (fv === rk[0] ? " top1" : fv === rk[1] ? " top2" : "") : "";
          nums += '<span class="n' + (SEP[i] ? " sep" : "") + (!v || v === "0" ? " z" : "") + tcls + '">' +
            esc(v === "" ? "-" : v) + "</span>";
        }
        var ab = slAbsent(key, p); // §129
        if (ab) scls = "";
        var hj = c.h && !/欠/.test(c.h) ? c.h : ""; // 補充・追加だけ（欠場は括弧にしない）
        return (o.gap ? gapRow : "") +
          '<div class="stc-row stc-tr' + (ab ? " sl-abs" : "") + '"><span><i class="car c' + p.no + '">' + p.no + "</i></span>" +
          // 補充・追加の選手は名前の後ろに「(補)」「(追)」（9/25 Naoto・当初「(補充)」→頭1文字に短縮。GAS cards.h＝「補充」「追加」のまま）
          '<span class="nm">' + (HJPRE && ab ? absTag() : "") + (hj ? '<span class="nm1' + (jm ? " jm" : "") + '">' + (HJPRE ? hjTag(hj) : "") + esc(p.name) + (HJPRE ? "" : HJTAG ? hjTag(hj) : '<span class="hj">(' + esc(String(hj).charAt(0)) + ")</span>") + "</span>"
            : (jm ? '<span class="jm">' + esc(p.name) + "</span>" : esc(p.name))) + (!HJPRE && ab ? ABS_TAG : "") +
          "<small>" + (jm && sub.indexOf(p.pref) === 0 ? '<span class="jm">' + esc(p.pref) + "</span>" + esc(sub.slice(p.pref.length)) : esc(sub)) + "</small></span>" +
          "<span>" + esc(c.c || "") + "</span><span>" + esc(c.k || p.kyaku || "") + "</span>" +
          '<span class="sc' + scls + '">' + esc(sc) + "</span>" + nums +
          (cmp ? "" : '<span class="role sep">' + esc(STC_ROLE[roles[p.no]] || "") + "</span>") + "</div>";
      }).join("");
      html = '<div class="stc-hd"><b class="stc-vr">' + esc(vName + " " + rNo + "R") + slBadges(vName, rNo, race) + "</b>" +
        (race.cls ? '<span class="stc-cls">' + (SLNJ === "cls" ? slNj(vName) : "") + esc(race.cls) + "</span>" : "") +
        (race.lineType ? '<span class="stc-lt">' + esc(race.lineType) + "</span>" : "") + "</div>" +
        '<div class="stc-row stc-th"><span>車</span><span>選手名</span><span>級</span><span>脚</span>' +
        '<span class="sc">得点</span>' + (cmp ? (SHB ? '<span class="n sep">S</span><span class="n">H</span><span class="n">B</span></div>' : '<span class="n sep">B</span><span class="n">H</span><span class="n">S</span></div>') : '<span class="n sep">逃</span><span class="n">捲</span><span class="n">差</span>' +
        '<span class="n">マ</span>' + (SHB ? '<span class="n sep">S</span><span class="n">H</span><span class="n">B</span>' : '<span class="n sep">B</span><span class="n">H</span><span class="n">S</span>') +
        '<span class="n sep">勝率</span><span class="n">2連</span><span class="n">3連</span>' +
        '<span class="role sep">役割</span></div>') + body;
      boxes.forEach(function (b) {
        b.style.setProperty("--stc-rh", rh + "px");
        b._stcN = ord.length; b._stcGaps = gaps;
        b.classList.toggle("stc-one", one);
      });
    }
    // 同じ中身なら触らない（毎回innerHTMLを差し替えると描画が無駄に走る）
    boxes.forEach(function (b) { if (b._html !== html) { b.innerHTML = html; b._html = html; } fitSeatCard(b); });
  }
  /** 行の高さを実寸で合わせ直す（9/25）＝上の STC_H は見積もり。②③のワイプで最後の行が切れた
      （枠線・列名の下線のぶん見積もりより狭い）ので、見えている箱は実際の高さから割り直す。
      非表示（席が埋まっている）の箱は高さ0＝見積もりのまま。席が空いた瞬間に効くよう1秒ごとの自己修復からも呼ぶ */
  function fitSeatCard(b) {
    if (!b || !b._stcN || !b.clientHeight) return;
    var hd = b.querySelector(".stc-hd"), th = b.querySelector(".stc-th"), gp = b.querySelector(".stc-gap");
    if (!hd || !th) return;
    var avail = b.clientHeight - hd.offsetHeight - th.offsetHeight - b._stcGaps * (gp ? gp.offsetHeight : STC_GAP);
    var rh = Math.min(STC_ROW, Math.floor(avail / b._stcN)) + "px";
    if (b.style.getPropertyValue("--stc-rh") !== rh) b.style.setProperty("--stc-rh", rh);
  }
  function fitSeatCards() {
    if (!SEATCARD) return;
    (STC_BOX[SCENE] || []).forEach(function (id) { fitSeatCard($(id)); });
  }

  /** ライン（並び予想）＋競走得点＋年齢＝GAS経由でkeirin.jpから自動取得。並びは手入力があれば優先（修正用） */
  var narabiAuto = {}; // raceKey → { val, scores, ages, pending, at }
  var narabiDate = ""; // narabiAutoに入っている値の取得日（yyyyMMdd）＝日跨ぎ検知用
  function joCodeOf(venueName) {
    var jo = null;
    if (timetable) {
      (timetable.venues || []).forEach(function (tv) { if (tv.name === venueName) jo = tv.joCode; });
    }
    return jo;
  }
  function hasRaceInfo(e) {
    return e && (e.val || (e.scores && Object.keys(e.scores).length > 0) ||
      (e.ages && Object.keys(e.ages).length > 0));
  }
  function ensureNarabi(vName, rNo, key) {
    if (narabiAuto[key]) return;
    var jo = joCodeOf(vName);
    if (!jo) return; // 時刻表の取得待ち
    narabiAuto[key] = { val: "", scores: {}, ages: {}, pending: true };
    window.Sync.fetchNarabi(jo, rNo).then(function (info) {
      narabiAuto[key] = { val: info.narabi, scores: info.scores, ages: info.ages,
        lines: info.lines, cards: info.cards, at: Date.now() };
      if (hasRaceInfo(narabiAuto[key])) renderStartList();
    }).catch(function () { delete narabiAuto[key]; }); // 失敗時は次の描画で再試行
  }
  /** 車番→フルネーム（出走表から）。時刻表の出走表は「阪本 正和」形式。
      選手リスペクト演出（8/25）の名前の主経路：本番運用は結果の自動取得を待たず
      着順＋払戻だけ手入力で確定する＝state.resultsのnamesはほぼ空。
      しかも手入力済みレースは後からのスクレイプで上書きしない（console.js「手入力済みは触らない」）
      ＝結果側から名前が来ることは期待できない。着順の車番→出走表で引くのが実態に合う */
  function fullNameOf(vName, rNo, no) {
    var out = "";
    if (!timetable || !vName || !rNo) return out;
    (timetable.venues || []).forEach(function (tv) {
      if (tv.name !== vName) return;
      (tv.races || []).forEach(function (r) {
        if (r.no !== +rNo) return;
        (r.racers || []).forEach(function (p) {
          if (+p.no === +no) out = String(p.name || "").trim();
        });
      });
    });
    return out;
  }
  /** 車番→府県（地元の色付け・§52） */
  function prefOf(vName, rNo, no) {
    var out = "";
    if (!timetable || !vName || !rNo) return out;
    (timetable.venues || []).forEach(function (tv) {
      if (tv.name !== vName) return;
      (tv.races || []).forEach(function (r) {
        if (r.no !== +rNo) return;
        (r.racers || []).forEach(function (p) { if (+p.no === +no) out = String(p.pref || ""); });
      });
    });
    return out;
  }
  /** 車番→苗字（②中央ライン用）＝フルネームの最初の空白まで。
      🐞§167（10/22 Naoto「八日市屋さんが並びでフルネーム」）keirin.jp の名前は「姓 名」で6文字まで＝姓名あわせて6文字の選手は空白が入らない。
      直近12か月の全選手（選手DB 1,881人）で該当は2人だけ＝対応表で苗字にする（カタカナ1語の外国籍選手はそのままで正しい） */
  var SURNAME_FIX = { "八日市屋浩之": "八日市屋", "大瀬戸潤一郎": "大瀬戸" };
  function surnameOf(vName, rNo, no) {
    var f = fullNameOf(vName, rNo, no);
    return SURNAME_FIX[f.replace(/[\s　]+/g, "")] || f.split(/[\s　]+/)[0];
  }
  /* §136（10/16 Naoto）欠車は並び（①出走表の下・②レース観戦の中央）の車番も出走表と同じ灰色。&nbabs=0 で旧 */
  var NBABS = params.get("nbabs") !== "0";
  /* §137（10/16 Naoto）②の並びの苗字も、補充・追加なら半角括弧「(三宅)」。&nbhj=0 で旧 */
  // 🔄10/16 夜 Naoto「レース観戦の並びは（）なしに戻して」＝既定OFF（&nbhj=1 で出す）
  var NBHJ = params.get("nbhj") === "1";
  /* §186（11/10 Naoto）競りの表記。並び（①②③）＝競りの2人をカッコでくくる／出走表（①③）＝競りの車番を縦のカッコではさむ。&nbseri=0 で旧 */
  var NBSERI = params.get("nbseri") !== "0";
  /** 構造版の並び L に競り（同じ位置に2人以上）があり、文字列版 groups と車番がそろっていれば L を返す。それ以外は null */
  function nbSeriLines(groups, L) {
    if (!L || !L.length) return null;
    var has = false, flat = [];
    L.forEach(function (line) { (line || []).forEach(function (pos) { if (pos.length > 1) has = true; pos.forEach(function (c) { flat.push(+c); }); }); });
    if (!has) return null;
    var want = groups.join("").split("").map(Number).sort().join(""), got = flat.slice().sort().join("");
    return want === got ? L : null;
  }
  /** 出走表用：競りの車番 → "a"（上端）／"m"（中）／"b"（下端）。並び順に上下に並ぶ前提（stcOrder と同じ順） */
  function seriEdgeOf(lines) {
    var map = {};
    (lines || []).forEach(function (line) { (line || []).forEach(function (pos) {
      if (pos.length < 2) return;
      pos.forEach(function (c, i) { map[+c] = i === 0 ? "a" : i === pos.length - 1 ? "b" : "m"; });
    }); });
    return map;
  }
  /* opts.names＝車番チップの下に苗字を出す／opts.noType＝戦型（三分戦等）を出さない。
     どちらも②の中央ライン専用。①③は従来どおり（引数なし＝挙動不変） */
  function renderNarabi(vName, rNo, nbId, opts) {
    var nb = $(nbId);
    if (!nb) return;
    var o = opts || {};
    var key = vName && rNo ? window.Derive.raceKey(vName, rNo) : null;
    var manual = key ? ((state.narabi || {})[key] || "") : "";
    // keirin.jp経路では時刻表に並び・戦型（三分戦等）が同梱されている
    var ttNarabi = "";
    var ttLines = [];
    var lineType = "";
    var nbAbs = {}; // §136 欠車の車番
    if (vName && rNo && timetable) {
      (timetable.venues || []).forEach(function (tv) {
        if (tv.name !== vName) return;
        (tv.races || []).forEach(function (r) {
          if (r.no !== +rNo) return;
          if (r.narabi) ttNarabi = r.narabi;
          if (r.lines && r.lines.length) ttLines = r.lines;
          if (r.lineType) lineType = r.lineType;
          if (NBABS) (r.racers || []).forEach(function (p) { if (slAbsent(key, p)) nbAbs[+p.no] = 1; });
        });
      });
    }
    // 時刻表に選手が無いとき（旧経路等）もコンソールの欠車一覧（state.absent）は効かせる
    if (NBABS && SLABS && key) window.Derive.absentOf(state, key).forEach(function (n) { nbAbs[+n] = 1; });
    var auto = key && narabiAuto[key] ? narabiAuto[key].val : "";
    if (key && !narabiAuto[key]) ensureNarabi(vName, rNo, key); // 得点＋並びの保険はエンドポイントから
    var groups = window.Keirin.normalize(manual || ttNarabi || auto).split(/[^0-9]+/).filter(Boolean);
    if (!groups.length) { nb.classList.add("hidden"); nb.innerHTML = ""; return; } // 12/29 中身も消す＝CSSの display が hidden に勝ち、前のレースの並びが残って見えた
    nb.classList.remove("hidden");
    // §186 競りの2人をカッコでくくる。構造版の並び（[ライン][位置][車番]）に競りがあるときだけ使う。
    //   手で直した並びは競りを書けない＝従来どおり。文字列版と車番がずれていたら使わない（古い構造を出さない）
    var nbSeri = NBSERI && !manual ? nbSeriLines(groups, ttNarabi ? ttLines : ((narabiAuto[key] || {}).lines || [])) : null;
    var nbStruct = nbSeri || groups.map(function (g) { return g.split("").map(function (n) { return [n]; }); });
    // §54（9/28 Naoto）的中の間は①の出走表の下の並びでも当たり目の車番を光らせる（買目チップと同じ拍子・光だけ）
    // §78（9/28 Naoto）②レース観戦の並び（narabi-race）も同じく光らせる。②は並びのレースを切り替えない＝出しているレースが的中レースのときだけ
    var shn = nbId === SL_TALK.narabi || nbId === "narabi-race" ? slHitNow() : null;
    var nbHit = shn && shn.key === key ? shn.cars : null;
    // 「ライン」の見出し文字＝8/10 FB115で削除（Naoto「いらないかも」・そのぶんチップを大きく）
    nb.innerHTML = ((lineType && !o.noType) ? '<span class="nb-type">' + esc(lineType) + "</span>" : "") +
      // 場名＋R＝②は場名バーを置いていない（7/29 FB4）ので、ラインの左に添えて「どのレースの並びか」を示す
      // 場名とRは2段組み＝1行だと「西武園 11R」で240px近く食い、そのぶん苗字が縮小される。
      // 縦は枠を広げた分の余りがあるので、高さを使って幅を節約する（8/13 FB）
      // グレードバッジ＝R番号の右（9/26 Naoto「並びの左の場にグレードバッジを」）。F級は出ない（gradeBadge が空）
      (o.race ? '<span class="nb-race"><b>' + esc(vName) + "</b><b>" + esc(String(rNo)) + "R</b>" + gradeBadge(vName) + girlsBadge(vName, rNo) + "</span>" : "") +
      '<span class="nb-arrow">←</span>' +
      nbStruct.map(function (line) {
        return '<span class="nb-group">' + line.map(function (pos) {
          // 競り（同じ位置に2人以上）＝カッコでくくる。1人ならそのまま
          if (pos.length > 1) return '<span class="nb-seri"><span class="nb-par">(</span>' + pos.map(nbCell).join("") + '<span class="nb-par">)</span></span>';
          return nbCell(pos[0]);
        }).join("") + "</span>";
      }).join('<span class="nb-dot">・</span>');
    function nbCell(n) {
          var glowN = !!(nbHit && nbHit[+n]);
          var abN = !!nbAbs[+n]; // §136 欠車＝出走表と同じ灰色（②は苗字ごと）
          var chip = '<i class="car c' + n + (glowN ? " hit-glow" : "") + (abN && !o.names ? " sl-abs" : "") + '"' + (glowN ? hitPhaseStyle() : "") + ">" + n + "</i>";
          if (!o.names) return chip;
          // 苗字が取れない選手（時刻表が旧経路等）はチップだけ＝高さが揃うよう空要素は残す
          // §137 補充・追加の選手は苗字を半角括弧で（出走表の「(名前)」と同じ印・欠場は括弧にしない）
          var nm = surnameOf(vName, rNo, n), hjN = NBHJ && nm ? ((((narabiAuto[key] || {}).cards || {})[String(n)] || {}).h || "") : "";
          if (hjN && !/欠/.test(hjN)) nm = "(" + nm + ")";
          return '<span class="nb-cell' + (abN ? " sl-abs" : "") + '">' + chip +
            '<b class="nb-nm' + (isJimoto(vName, prefOf(vName, rNo, n)) ? " jm" : "") + '">' + esc(nm) + "</b></span>";
    }
    fitNarabi(nbId); // 収まらない時は行ごと縮小（8/6 FB44）
  }

  /* ②中央ラインの位置決め（8/13 v2）＝左右の「〇〇 予想」の実測位置の隙間へ差し込む。
     配信者名の長さで空きが変わるので、CSSの固定値ではなく毎回測る。
     入り切らないぶんは fitNarabi（行ごと縮小・FB44）が最後に吸収する */
  /* 9/26 Naoto「並びが長くて入り切らない日は🔥noteの札を🔥だけに」＝まず🔥noteのまま置く→文字を縮めないと入らなかったら
     body.rbn-compact（「note」の字を消す）を付けて置き直す。同じ同期処理の中なので画面にちらつきは出ない */
  window.fitRaceLineNow = function () { fitRaceLine(); }; // 俺たちの買い目（team.js）が出る・消えるときに並びの窓を測り直す（12/30）
  function fitRaceLine() {
    document.body.classList.remove("rbn-compact");
    fitRaceLineOnce();
    var nb = $("narabi-race");
    if (nb && nb.getAttribute("data-shrunk") === "1" && document.querySelector("#scene-race .bh-race")) {
      document.body.classList.add("rbn-compact");
      fitRaceLineOnce();
    }
  }
  function fitRaceLineOnce() {
    var box = $("rb-line");
    if (!box) return;
    var inner = $("narabi-race");
    var band = document.querySelector("#scene-race .race-band");
    var na = $("band-name-a"), nbB = $("band-name-b");
    // ライン未発表・並び不明の日は枠ごと出さない（空の窓だけが残るのを防ぐ）
    if (!inner || inner.classList.contains("hidden") || !band || !na || !nbB) {
      box.classList.add("hidden");
      return;
    }
    var br = band.getBoundingClientRect();
    var ar = na.getBoundingClientRect(), brr = nbB.getBoundingClientRect();
    var PAD = 10; // 配信者名とラインの間に空ける余白（8/13 FB「もっと横に広げてOK」で22→10）
    // 1人配信で空いている側（パネルごと非表示＝幅0）は帯の端を基準にする（9/26 席1だけの1人配信で窓ごと消えていた）
    var left = ar.width > 0 ? Math.max(0, ar.right - br.left + PAD) : PAD;
    var right = brr.width > 0 ? Math.min(br.width, brr.left - br.left - PAD) : br.width - PAD;
    var w = right - left;
    if (w < 140) { box.classList.add("hidden"); return; } // 名前が長すぎて隙間が無い日は諦める
    box.classList.remove("hidden");
    box.style.left = Math.round(left) + "px";
    box.style.width = Math.round(w) + "px";
    /* 高さ＝ヘッダー行の実寸にぴったり合わせる（8/13 Naoto指定）。
       ⚠️ここでヘッダーを広げてはいけない＝予想帯208pxの中で買い目エリアが痩せるため。
       与えられた高さの中でチップ・苗字を最大化する（固定pxで決め打ちすると「入らない→枠を広げる」
       という買い目を削る方向に流れる）。苗字なしのときは高さを全部チップに回す */
    var head = $("band-head-a");
    var hr = head ? head.getBoundingClientRect() : null;
    // 席1が空席（1人配信で席2だけ）＝席1の見出しは非表示で高さ0→席2の見出しで測る（9/26：高さ・上端・文字サイズが初期値のまま＝上が切れて場名が小さかった）
    if (!hr || hr.height <= 0) { head = $("band-head-b"); hr = head ? head.getBoundingClientRect() : null; }
    if (hr && hr.height > 0) {
      /* 上端は「帯の見た目の上端」＝予想パネルの枠線の外側に合わせる（8/13 FB）。
         枠線はメンバーカラーで塗られていて帯の一部に見えるため、ヘッダー本体の上端
         （＝枠線6pxの内側）に合わせると、その6pxが色の帯として上に残ってズレて見える。
         高さ＝帯の上端からヘッダー行の下端まで＝買い目エリアには一切かからない */
      // 下端はヘッダー帯の下辺から1px上げる（8/13 FB）＝帯の色が下に1本残って窓が締まって見える。
      // 上端は詰め切っているので、そのぶん枠の高さが1px短くなる
      /* 🔄9/26 Naoto「本番では上がレース映像と被って切れている」＝上端を帯の外側（映像のすぐ下）に合わせていたため、
         OBSで映像がわずかに重なると窓の上辺が隠れた→パネルの枠線（RL_TOP＝6px）の内側から始める。&rltop= で調整 */
      var h = hr.bottom - br.top - 1 - RL_TOP;
      box.style.top = RL_TOP + "px";
      box.style.height = Math.round(h) + "px";
      var inner = h - 6;                    // padding 1×2＋border 2×2（9/26 上下の余白 3→1px＝車番・苗字を大きく）
      var nm = 0, chip;
      if (LINE_NAMES) {
        nm = Math.max(12, Math.min(26, Math.round(inner * 0.37)));
        chip = Math.max(16, Math.round(inner - nm - 1));
      } else {
        chip = Math.max(16, Math.round(inner));
      }
      box.style.setProperty("--rbchip", chip + "px");
      box.style.setProperty("--rbnm", nm + "px");
      // 場名Rは1行（8/13 FB「縦より横に余裕があるから1行で大きく」）＝内寸の62%まで使う
      // 🔄9/26 Naoto「買目の帯にレース名を出さなくなったので、ここの『青森4R』がとても重要＝大きく」→80%
      box.style.setProperty("--rbrace", Math.round(inner * 0.85) + "px"); // 9/26 2回目「もっと大きくできるはず」＝85%
    }
    fitNarabi("narabi-race"); // 幅が確定してから縮小判定（先に測ると常に0幅になる）
  }

  /** ライン行の幅フィット（8/6 FB44）：「ライン無し」の全バラ表示等で右端チップが切れる→行ごと縮小 */
  function fitNarabi(nbId) {
    var nb = $(nbId);
    if (!nb || nb.classList.contains("hidden")) return;
    nb.style.transform = "";
    /* ②の並びの窓（9/26）＝白い枠を中身ぴったりの幅にしてから、置き場所（.rb-line）に入るまで枠ごと縮める（上辺の中央を基準）。
       旧＝枠の幅を max-width:100% で抑えたまま枠ごと縮めていた＝中身が枠からはみ出したまま一緒に縮むだけで、
       ガールズ7車＋2人ともnoteの日に中身が白い枠の外（🔥note札の上）へはみ出した（撮影で確認） */
    /* 🔄9/26 2回目（Naoto「枠の高さは帯いっぱいに・車番や選手名を枠いっぱいに大きく」）＝枠ごと縮めると高さまで縮んで
       文字が小さくなった→**枠の高さは帯いっぱいのまま、文字の大きさ（--rbchip/--rbnm/--rbrace）だけを入る比率まで下げる**（最大3回で詰める） */
    if (nbId === "narabi-race") {
      nb.style.maxWidth = "none";
      nb.setAttribute("data-shrunk", "0"); // 文字を縮めたか（fitRaceLine が🔥だけに切り替える判定に使う）
      var host = nb.parentElement;
      for (var t = 0; t < 3 && host; t++) {
        var hw = host.clientWidth, nw = nb.offsetWidth;
        if (!(hw > 0 && nw > hw)) break;
        nb.setAttribute("data-shrunk", "1");
        var f = Math.max(0.5, hw / nw * 0.99);
        ["--rbchip", "--rbnm", "--rbrace"].forEach(function (v) {
          var cur = parseFloat(host.style.getPropertyValue(v));
          if (cur > 0) host.style.setProperty(v, Math.max(10, Math.floor(cur * f)) + "px");
        });
      }
      return;
    }
    var nr = nb.getBoundingClientRect();
    if (nr.width <= 0) return;
    var padR = parseFloat(getComputedStyle(nb).paddingRight) || 0;
    var maxRight = nr.left;
    for (var i = 0; i < nb.children.length; i++) {
      var r = nb.children[i].getBoundingClientRect();
      if (r.right > maxRight) maxRight = r.right;
    }
    var need = maxRight - nr.left;
    var avail = nr.width - padR;
    if (need > avail + 1) {
      nb.style.transform = "scale(" + Math.max(0.5, avail / need).toFixed(3) + ")";
      nb.style.transformOrigin = "left center";
    }
  }

  /** 出走表の縦フィット（8/6 FB30）：ライン・note勝負を下に固定したまま、9車が入り切らない時は
      出走表リストだけを自動縮小（他の枠に干渉しない）。子要素の実下端で測る（scrollHeight不使用） */
  function fitSlist(listId) {
    var el = $(listId);
    if (!el) return;
    el.style.transform = "";
    var er = el.getBoundingClientRect();
    if (er.height <= 0) return;
    var maxBottom = er.top;
    for (var i = 0; i < el.children.length; i++) {
      var r = el.children[i].getBoundingClientRect();
      if (r.bottom > maxBottom) maxBottom = r.bottom;
    }
    var need = maxBottom - er.top;
    if (need > er.height + 1) {
      el.style.transform = "scale(" + Math.max(0.5, er.height / need) + ")";
      el.style.transformOrigin = "left top";
    }
  }

  /** 本日のキャンペーン応募人数（バナー・時計の左・8/6 FB21）：空＝非表示 */
  function renderCampaign() {
    var box = $("camp-box");
    if (!box) return;
    var n = state ? state.campaignCount : null;
    var show = n !== null && n !== undefined && n !== "" && !isNaN(+n);
    box.classList.toggle("hidden", !show);
    if (show) $("camp-num").textContent = (+n).toLocaleString() + "人";
  }

  /* 本日のnote勝負レース＝①出走表下の欄は廃止し、ヘッダー（旧・場タブ位置）へ一本化（8/9 FB99）。
     #note-races-talk はHTML側の初期クラスhiddenのまま触らない（検証ハーネスの写しと同期を保つため要素は残置） */

  /* ②レース観戦：場名/Rバーは廃止（7/29 FB4＝映像は別ウィンドウのキャプチャで
     コンソールの場情報と実映像がズレうるため）。シーン固有の描画はタイマーカードと予想帯のみ */

  /* ---------- ③結果・的中 ---------- */
  function renderResultScene() {
    var chips = derived.chips;
    var viewKey = state.resultView;
    if (!viewKey || !state.results[viewKey]) viewKey = chips.length ? chips[chips.length - 1].key : null;

    $("race-chips-body").innerHTML = chips.map(function (c) {
      return '<span class="rchip' + (c.key === viewKey ? " active" : "") + '">' +
        (c.hit ? "🎯 " : "") + esc(c.label) + "</span>";
    }).join("");

    var badge = $("hit-badge");
    if (!viewKey) {
      $("result-title").textContent = "レース結果";
      $("result-rows").innerHTML = "";
      $("payout-grid").innerHTML = "";
      badge.classList.add("hidden");
    } else {
      var parts = viewKey.split("|");
      var r = state.results[viewKey];
      $("result-title").textContent = "レース結果　" + parts[0] + " " + parts[1] + "R";
      var posLabel = thxPosLabels(r); // 同着なら「1着・2着・2着」等（8/27 FB148）
      $("result-rows").innerHTML = (r.order || []).slice(0, 3).map(function (car, i) {
        var name = (r.names && r.names[i]) ? r.names[i] : car + "番車";
        var kim = (r.kimarite && r.kimarite[i]) ? r.kimarite[i] : "";
        return '<div class="result-row"><span class="pos">' + posLabel[i] + '</span><i class="car c' + car + '">' + car + "</i>" +
          '<span class="r-name">' + esc(name) + '</span><span class="r-kim">' + esc(kim) + "</span></div>";
      }).join("");
      $("payout-grid").innerHTML = (r.payouts || []).filter(function (p) { return p.amount > 0; })
        .slice(0, 8).map(function (p) {
          return "<div><span>" + esc(p.type) + " " + esc(window.Keirin.comboLabel(p.type, p.combo)) + "</span><b>" + fmtYen(p.amount) + "</b></div>";
        }).join("");

      // 的中バッジ：表示中レースの最高倍率の的中
      var raceLabel = parts[0] + parts[1] + "R";
      var best = null;
      shownHits().forEach(function (h) { // 今の席の人だけ（9/25）
        if (h.place === raceLabel && (!best || h.mult > best.mult)) best = h;
      });
      if (best) {
        badge.classList.remove("hidden");
        $("hit-main").textContent = "🎯 予想的中！";
        $("hit-sub").textContent = best.racerName +
          (best.type && best.type !== "3連単" ? " " + best.type : "") + " " + multTxt(best.mult) + "倍（無料公開）";
      } else {
        badge.classList.add("hidden");
      }
    }
    renderTicker();
  }

  /* 9/26 Naoto（2回目）「右から流すとシュール」→**収まる間は左から並べて止める／収まらなくなったら流す**。
     流すときは「同じ中身2つ＋半幅ずらし」の継ぎ目なしループ（旧方式）＝中身が画面より長いときだけ使うので2つ同時には見えない。
     止まった位置からそのまま左へ動き出す＝切り替わりも自然。速さ一定（TICK_PX・&tickspd=）。
     **新しい的中は演出が一段落してから足して、その1件だけ金色に光らせる**（.tick-new）：
       前奏→🎯バッジ→回収のピコーン（→プラ転・節目・最高額）が終わるまで的中ロールには出さない
       ＝演出に埋もれない・バッジより先に倍率が下に出るネタバレもしない。演出が無い的中（自動確定等）はピコーンが終われば出る。
     「新しい」＝このページが初めて知った的中（席に関係なく全員分で見る）＝配信者の交代で入ってきた人の過去の的中は光らない。
       読み込み直後（TICK_QUIET_MS）に届いた分は既知扱い＝読み直しで一斉に光らない。
     （9/26 07:35 の「右端の外から入る」テロップ方式は1時間で撤回） */
  var tickSeen = null, tickHold = {}, tickGlow = {}, tickTimer = null;
  function tickKey(h) { // 手動の的中は id が並び順（manual-0…）で、追加でずれる＝中身で見分ける
    return /^manual-/.test(String(h.id || "")) ? "m|" + h.racerName + "|" + h.place + "|" + h.type + "|" + h.mult : String(h.id);
  }
  /* §144（10/16 Naoto）的中速報にも場Rの右にグレードの札・ガールズの♥（§142と同じ札）。&tickgb=0 で出さない。
     場・レースは的中の id（場|R|配信者|…）から・手動の的中は place（「青森5R」）から読む */
  var TICKGB = params.get("tickgb") !== "0";
  function hitBadges(h) {
    if (!TICKGB) return "";
    var v = "", r = "", p = String(h.id || "").split("|");
    if (!/^manual-/.test(String(h.id || "")) && p.length >= 2) { v = p[0]; r = p[1]; }
    else { var m = /^(.+?)(\d+)R$/.exec(String(h.place || "")); if (m) { v = m[1]; r = m[2]; } }
    return v ? gradeBadge(v) + girlsBadge(v, r) : "";
  }
  /* §144 noteの万車＝大小（tick-m）はそのまま・文字は赤でなくほかのnote的中と同じ金＋光の帯（✨も今どおり）。&mnnote=0 で旧（赤字） */
  var MNNOTE = params.get("mnnote") !== "0";
  function tickItemHtml(h) {
    // 式別ラベルは3連単運用のため省略（俺たち目・例外買いのワイド等だけ残す・8/6 FB）
    var typeLabel = h.type && h.type !== "3連単" ? " " + esc(h.type) : "";
    var noteLabel = h.note ? " page" : ""; // note予想レースの的中は場Rの後ろにnote表記（8/6 FB53）
    var gb = hitBadges(h);
    // 札は金文字（.tn-t＝背景を文字で切り抜く）の外に置く＝札の地まで切り抜かれない
    function gold(a, b) { return gb ? '<span class="tn-t">' + a + "</span>" + gb + '<span class="tn-t">' + b + "</span>" : '<span class="tn-t">' + a + b + "</span>"; }
    var head = esc(h.racerName) + " " + esc(h.place), tail = noteLabel + typeLabel + " " + multTxt(h.mult);
    if (h.manche && h.amount) {
      // §175（10/26 Naoto「万車noteも炎マークに」）note万車の頭も🔥（&tnfire=0 で💥）
      if (TICKNOTE && MNNOTE && h.note) return '<span class="tick-manche tick-mn-note">' + (TNFIRE ? "🔥 " : "💥 ") + gold("万車速報：" + head, tail + "倍") + "</span>";
      return '<span class="tick-manche">💥 万車速報：' + head + gb + tail + "倍</span>";
    }
    // §175（10/26 Naoto）note的中の頭の絵文字＝🔥（note の印にそろえる・旧🎯）。&tnfire=0 で🎯
    if (TICKNOTE && h.note) return "<span>" + (TNFIRE ? "🔥 " : "🎯 ") + gold(head, tail + "倍 的中") + "</span>"; // §126 文字だけ金にする（絵文字は色を変えない）
    return "<span>🎯 " + head + gb + tail + "倍 的中</span>";
  }
  /* §126（10/6 Naoto・配信者の声「下の的中レースってnoteレースだけもっとギラギラにさりげなく」）＝的中速報のnote的中だけ
     金文字＋光の帯＋前後に✨がまたたく（B案）。noteの万車は文字は赤のまま✨だけ付く。&ticknote=0で旧 */
  var TICKNOTE = params.get("ticknote") !== "0";
  var TNFIRE = params.get("tnfire") !== "0"; // §175
  if (TICKNOTE) document.documentElement.classList.add("ticknote");
  /* §168（10/24 Naoto・視聴者「色盲なせいか的中の金文字が見えにくい」）note的中の金文字の見え方。
     既定＝3（E案ノーマル＝黒文字＋後ろに長方形の金の板と光）／&tnaura=0 で旧の金文字／1・2＝D案（文字のフチに金のオーラ・ノーマル／強め）／4＝E案強め */
  var TNAURA = params.get("tnaura") || "3";
  // &tnaura=3（ノーマル）／=4（強め）＝E案＝文字は黒のまま・後ろに長方形の金の板＋光
  if (/^[1-4]$/.test(TNAURA || "")) document.documentElement.classList.add("tnaura");
  if (TNAURA === "2") document.documentElement.classList.add("tnaura2");
  if (TNAURA === "3" || TNAURA === "4") document.documentElement.classList.add("tnbox");
  if (TNAURA === "4") document.documentElement.classList.add("tnbox2");
  /** 演出が一段落する時刻＝バッジ＋ピコーン（0.5s後に出て4s後からカウント3s）／プラ転・節目・最高額（popUntil）／ピコーンの実行中 */
  function fxQuietAt() {
    var t = (window.__fxBadgeAt || 0) + REFPOP_AFTER_BADGE_MS + REFPOP_POP_LEAD_MS + REFPOP_COUNT_MS + 500;
    Object.keys(platenSt).forEach(function (k) { t = Math.max(t, (platenSt[k].popUntil || 0) + 500); });
    Object.keys(refAnim).forEach(function (k) { if (refAnim[k].running || refAnim[k].waiting) t = Math.max(t, Date.now() + 500); });
    return t;
  }

  /* ══ #29 note全的中（12/8 Naoto）══ ※画面に出す文字は「page」（#58 12/11＝販売先が note→page に移った・中身の印 isNote はそのまま）
     条件＝1人×1場で、その人がその場で出した note（isNote）が2本以上あり、全部に結果が入って全部が的中（買目の的中・俺たち目だけは数えない・隠した的中は数えない）。
       8/14〜11/30 の記録では note は1人1場2本がほとんど＝2本とも的中が約3日に1回。
     ①ワイプ＝その条件がそろった的中（2本目）の演出が終わってから（的中バッジが消える＝__fxUntil と、fxQuietAt＝2人分のバッジ・回収のピコーン/カウントアップ・プラ転・節目・最高額 の遅い方）
       NALL_GAP 後に、当てた人の席のワイプの上（バッジがあった位置）へ金の札を NALL_MS。待つ間に別の的中が来たら待ち直し（fxQuietAt が延びる）・
       出ている最中に新しい的中が来たら引っ込める（fireHitFx）・回収の入力待ちで延び続けるときは NALL_CAP で打ち切って出す。
       当てた人が席にいなければワイプには出さない（③の一覧には出る）。1日1場1人につき1回（sessionStorage＝読み直しても二度出さない）
     ③最後の画面＝お礼カードが出ている間（byeTimerOn）の①トークで、2人の予想枠の上に「本日の note 全的中」＝その日の全員分（昼の組も）。無い日は出さない
     &nall=0 で出さない・&nallsec=秒 */
  var NALL = params.get("nall") !== "0";
  var NALL_MS = (+params.get("nallsec") || 10) * 1000, NALL_GAP = 600, NALL_CAP = 180000;
  var NALL_SS = "okl-nall-" + todayStr();
  var nallFired = (function () { try { return JSON.parse(sessionStorage.getItem(NALL_SS) || "{}") || {}; } catch (e) { return {}; } })();
  var nallQ = [], nallTimer = null;
  /** pid の venue での note 全的中＝{pid, v, races:[{no, mult}], at} ／ 条件を満たさなければ null */
  function nallInfo(pid, v) {
    if (!state || !state.preds) return null;
    var hidden = {};
    (state.hitsHidden || []).forEach(function (h) { hidden[h] = true; });
    var races = [], at = 0, ok = true;
    Object.keys(state.preds).forEach(function (key) {
      if (!ok || key.split("|")[0] !== v) return;
      var e = ((state.preds[key] || {}).byRacer || {})[pid];
      if (!e || !e.isNote || !e.text) return;
      var s = state.results[key] ? window.Derive.settleRace(state, key) : null;
      var r = s && s.byRacer[pid];
      var hits = r ? r.hits.filter(function (h) { return !hidden[key + "|" + pid + "|" + h.type + "|" + h.comboLabel]; }) : [];
      if (!hits.length) { ok = false; return; } // 結果待ち・外れ
      races.push({ no: +key.split("|")[1], mult: hits.reduce(function (m, h) { return Math.max(m, h.mult || 0); }, 0) });
      var t = Date.parse((state.results[key] || {}).settledAt || "") || 0;
      if (t > at) at = t;
    });
    if (!ok || races.length < 2) return null;
    races.sort(function (a, b) { return a.no - b.no; });
    return { pid: pid, v: v, races: races, at: at };
  }
  /** その日の全的中を全員分（終わった順） */
  function nallAll() {
    var seen = {}, out = [];
    Object.keys((state && state.preds) || {}).forEach(function (key) {
      var v = key.split("|")[0], br = (state.preds[key] || {}).byRacer || {};
      Object.keys(br).forEach(function (pid) {
        if (!br[pid] || !br[pid].isNote || seen[pid + "|" + v]) return;
        seen[pid + "|" + v] = 1;
        var i = nallInfo(pid, v);
        if (i) out.push(i);
      });
    });
    return out.sort(function (a, b) { return a.at - b.at; });
  }
  function nallCheck(fresh) {
    fresh.forEach(function (h) {
      if (!h.note) return;
      var p = String(h.id).split("|"); // 場|R|配信者|式別|組合せ
      if (p.length < 5) return;
      var k = p[2] + "|" + p[0];
      if (nallFired[k]) return;
      var info = nallInfo(p[2], p[0]);
      if (!info) return;
      nallFired[k] = true;
      try { sessionStorage.setItem(NALL_SS, JSON.stringify(nallFired)); } catch (e) {}
      nallQ.push({ info: info, until: Date.now() + NALL_CAP });
    });
    if (nallQ.length && !nallTimer) nallTimer = setTimeout(nallRelease, 300);
  }
  function nallRelease() {
    nallTimer = null;
    if (!nallQ.length) return;
    var q = nallQ[0];
    var at = Math.min(Math.max(fxQuietAt(), window.__fxUntil || 0) + NALL_GAP, q.until); // 的中バッジが消えてから（__fxUntil＝前奏＋バッジの終わり）
    var pend = Date.now() < q.until && derived && derived.totals && derived.totals[q.info.pid] && derived.totals[q.info.pid].pending; // 回収が「集計中」＝入力を待つ（最長 NALL_CAP）
    if (pend) q.after = Date.now() + 2500; // 入力された直後はカウントアップが始まるまで少し待つ（始まれば fxQuietAt が延びる）
    if (Date.now() < at || pend || Date.now() < (q.after || 0) || document.querySelector(".nall-card")) { nallTimer = setTimeout(nallRelease, 300); return; }
    nallQ.shift();
    nallShow(q.info);
    if (nallQ.length) nallTimer = setTimeout(nallRelease, NALL_MS + 800);
  }
  function nallMults(info) {
    return info.races.map(function (r) { return '<span class="nall-r">' + r.no + 'R <b>' + multTxt(r.mult) + '倍</b></span>'; }).join('<i class="nall-plus">＋</i>');
  }
  function nallShow(info) {
    var slot = slotOfRacer(info.pid);
    if (!slot) return; // 席にいない＝ワイプには出さない（最後の画面の一覧には出る）
    fxWipes(slot).forEach(function (cam) {
      var el = document.createElement("div");
      el.className = "nall-card";
      el.innerHTML = '<div class="nall-main">' + esc(info.v) + ' page 全的中！</div><div class="nall-sub">' + nallMults(info) + "</div>";
      cam.appendChild(el);
      var fs = 48, guard = 0, avail = cam.clientWidth - 40; // ワイプ幅に収める
      while (avail > 0 && el.scrollWidth > avail && fs > 24 && guard < 14) { fs -= 2; el.style.fontSize = fs + "px"; guard++; }
      setTimeout(function () { el.classList.add("out"); setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 600); }, NALL_MS);
    });
  }
  function nallHide() {
    Array.prototype.forEach.call(document.querySelectorAll(".nall-card"), function (el) { if (el.parentNode) el.parentNode.removeChild(el); });
  }
  if (DEBUG) window.__nall = { info: nallInfo, all: nallAll, show: nallShow };
  /* ③最後の画面 */
  var nallEndSig = "";
  function nallEndTick() {
    var scene = $("scene-talk");
    var on = NALL && scene && SCENE === "talk" && state && timetable && byeTimerOn();
    var list = on ? nallAll() : [];
    var old = $("nall-end");
    if (!list.length) { if (old) old.parentNode.removeChild(old); nallEndSig = ""; return; }
    var panels = Array.prototype.filter.call(scene.querySelectorAll(".panel.slot-a, .panel.slot-b"), function (p) { return p.offsetWidth > 0; });
    if (!panels.length) return;
    var sr = scene.getBoundingClientRect(), k = sr.width / (scene.offsetWidth || sr.width) || 1;
    var L = Infinity, T = Infinity, R = -Infinity, B = -Infinity;
    panels.forEach(function (p) { var r = p.getBoundingClientRect(); L = Math.min(L, r.left); T = Math.min(T, r.top); R = Math.max(R, r.right); B = Math.max(B, r.bottom); });
    var head = panels[0].firstElementChild ? panels[0].firstElementChild.getBoundingClientRect().height : 64; // 「◯◯ 予想 投資 回収」の見出しは残す
    var box = { l: (L - sr.left) / k, t: (T - sr.top) / k + head / k, w: (R - L) / k, h: (B - T - head) / k };
    var rc = function (name) { var r = (state.roster || []).filter(function (x) { return x.name === name; })[0]; return window.Derive.colorOf(r && r.color) || "#999"; };
    var html = '<div class="nall-end-title">🎉 本日の page 全的中 🎉</div>' + list.map(function (i) {
      return '<div class="nall-end-row"><span class="nall-end-who"><i style="background:' + rc(i.pid) + '"></i>' + esc(i.pid) + '</span><span class="nall-end-v">' + esc(i.v) + '</span><span class="nall-end-m">' + nallMults(i) + "</span></div>";
    }).join("");
    var sig = html + JSON.stringify(box);
    if (sig === nallEndSig && old) return;
    nallEndSig = sig;
    if (!old) { old = document.createElement("div"); old.id = "nall-end"; scene.appendChild(old); }
    old.style.left = box.l + "px"; old.style.top = box.t + "px"; old.style.width = box.w + "px"; old.style.height = box.h + "px";
    old.innerHTML = '<div class="nall-end-card' + (list.length >= 4 ? " many" : "") + '">' + html + "</div>";
  }
  setInterval(nallEndTick, 1000);
  /* 9/26 Naoto「的中速報に足すのは回収額の更新が終わって10秒後でいい」＝演出が一段落（fxQuietAt＝カウントアップの後の
     プラ転・節目・最高額まで含む）してから10秒待つ。&tickwait=ms で調整 */
  var TICK_WAIT_MS = params.get("tickwait") !== null ? +params.get("tickwait") : 10000;
  function tickRelease() {
    tickTimer = null;
    var at = fxQuietAt() + TICK_WAIT_MS;
    if (Date.now() < at) { tickTimer = setTimeout(tickRelease, Math.max(50, Math.min(500, at - Date.now()))); return; }
    Object.keys(tickHold).forEach(function (k) { tickGlow[k] = true; });
    tickHold = {};
    renderTicker();
  }
  function renderTicker() {
    var quiet = tickSeen === null || Date.now() - TICK_T0 < TICK_QUIET_MS;
    if (quiet) tickSeen = {};
    var added = false;
    derived.hits.forEach(function (h) {
      var k = tickKey(h);
      if (tickSeen[k]) return;
      tickSeen[k] = true;
      if (!quiet) { tickHold[k] = true; added = true; }
    });
    // ⚠️ここは renderAll の途中＝的中演出（fireHitFx が __fxBadgeAt を置く）は**この後**に走る＝300ms 置いてから待ち時間を見る（ピコーンと同じ）
    if (added && !tickTimer) tickTimer = setTimeout(tickRelease, 300);
    var tHits = shownHits().filter(function (h) { return !tickHold[tickKey(h)]; }); // 今の席の人の的中だけ（9/25）・演出待ちは除く
    var items = tHits.slice().reverse().map(function (h) { return { k: tickKey(h), s: tickItemHtml(h), m: !!(h.manche && h.amount), n: !!(TICKNOTE && h.note) }; }); // 古い順（n＝§126 note的中・万車も✨だけ付く＝文字は赤のまま）
    var sig = items.map(function (it) { return it.s; }).join("");
    // ③結果と①トークの両方のティッカーに同じ内容を流す（的中ゼロでもバーは常時表示。②への追加は比率崩れのためFB31で撤回）
    [["ticker", "ticker-result"], ["ticker-talk-wrap", "ticker-talk"]].forEach(function (pair) {
      var wrap = $(pair[0]);
      var el = $(pair[1]);
      if (!wrap || !el) return;
      wrap.classList.remove("hidden");
      if (!tHits.length) {
        el.classList.remove("scroll");
        el.classList.add("static");
        el.style.animationDuration = "";
        el.innerHTML = "<span>🎯 的中速報｜本日の的中はここに流れます</span>";
        el.removeAttribute("data-tick");
        return;
      }
      el.classList.remove("static");
      if (el.getAttribute("data-tick") === sig) return; // 同じ中身＝流れを途切れさせない
      el.setAttribute("data-tick", sig);
      layoutTicker(wrap, el, items, sig, tickGlow);
    });
    tickGlow = {}; // 光らせるのは足された瞬間の1回だけ
  }
  // 流れる速さ（px/秒）。旧方式は中身の長さ次第で約30〜70（3件で約45）＝読みやすさを変えないよう70。&tickspd= で調整
  var TICK_PX = +(params.get("tickspd") || 70);
  // 読み込み直後に届いた的中は既知扱い（0件を一瞬経由して実データが届くと、全件が「新しい」扱いで一斉に光るため）
  var TICK_T0 = Date.now(), TICK_QUIET_MS = 8000;
  /** まず1つ並べて止め、バーに収まるか測る。収まる＝そのまま／収まらない＝2つ並べて流す。
      glow＝今回足された的中（tickKey→true）。バーの幅が測れない間（非表示）は1秒ごとに測り直す */
  function layoutTicker(wrap, el, items, sig, glow) {
    var html = items.map(function (it) {
      return '<span class="tick-item' + (it.m ? " tick-m" : "") + (it.n ? " tick-note" : "") + (glow && glow[it.k] ? " tick-new" : "") + '">' + it.s + "</span>";
    }).join("");
    el.classList.remove("scroll");
    el.style.animationDuration = "";
    el.innerHTML = '<div class="tick-copy">' + html + "</div>";
    var avail = wrap.clientWidth - (parseFloat(getComputedStyle(wrap).paddingLeft) || 0) - 12;
    if (wrap.clientWidth <= 0) {
      setTimeout(function () { if (el.getAttribute("data-tick") === sig) layoutTicker(wrap, el, items, sig, null); }, 1000);
      return;
    }
    if (el.scrollWidth <= avail) return; // 収まる＝止めて表示
    el.innerHTML = '<div class="tick-copy">' + html + '</div><div class="tick-copy">' + html + "</div>";
    el.classList.add("scroll");
    var cw = el.firstChild.offsetWidth; // 1つ分（右の余白込み）＝-50%で動く距離
    el.style.animation = "none";
    void el.offsetWidth; // 先頭（止まっていた位置）から流し始める
    el.style.animation = "";
    el.style.animationDuration = (cw / (TICK_PX || 70)).toFixed(1) + "s";
  }

  /* ---------- ④待機 ---------- */
  function renderBrb() {
    $("brb-msg").textContent = state.brbMsg || "まもなく再開します";
    var rows = upcoming().slice(0, 3);
    var next = rows[0];
    $("brb-next").innerHTML = next
      ? "NEXT&nbsp;" + esc(next.venue) + " " + next.no + 'R<span class="brb-count" data-count="' + next.startSec + '"></span>'
      : "本日の全レース終了";
    $("brb-list").innerHTML = rows.map(function (r) {
      return "<li><span>" + r.start + "</span>" + esc(r.venue) + " " + r.no + "R</li>";
    }).join("");
    tickBrb();
  }
  function tickBrb() {
    var el = document.querySelector(".brb-count[data-count]");
    if (!el) return;
    var start = +el.getAttribute("data-count");
    var now = nowSec();
    el.textContent = now < start
      ? "発走 " + secToHHMM(start) + "（あと " + fmtCount(start - now) + "）"
      : "発走 " + secToHHMM(start);
  }

  /* ---------- ⑤広告 ---------- */
  function renderAd() {
    var ad = state.ad || {};
    $("ad-title").textContent = ad.title || "";
    $("ad-list").innerHTML = (ad.lines || []).map(function (l) { return "<li>" + esc(l) + "</li>"; }).join("");
    var prog = $("ad-progress");
    if (ad.showProgress && ad.max > 0) {
      prog.classList.remove("hidden");
      $("ad-goal").textContent = ad.goalLabel || "応募状況";
      $("ad-bar-fill").style.width = Math.min(100, Math.round((ad.cur / ad.max) * 100)) + "%";
      var unit = ad.unit || "";
      $("ad-nums").textContent = "現在 " + ad.cur + unit + " ／ 目標 " + ad.max + unit;
    } else {
      prog.classList.add("hidden");
    }
  }

  /* ---------- 的中演出（結果入力で的中が出たら当たった配信者のワイプに表示） ----------
     状態更新のたびに的中リストを前回と比較し、増えた的中だけ発火（リロード時は再生しない）。 */
  var seenHits = null; // null＝初回未初期化
  /* 演出を出した的中ID（8/26 演出2連続再生の根治）。GAS応答の遅延・順序逆転でstateが一瞬
     古い内容に巻き戻ると、seenHitsも巻き戻り、次の新鮮なstateで同じ的中が「新規」や
     「auto→手動の置き換わり」に見えて演出が再発火していた（8/26朝 高知2R・スロット2連続で実測。
     再発火は抽選も引き直す＝スロット→リスペクトの異種2連続も同根）。
     このページの寿命内は「的中1件＝演出1回」をここで確定させる。
     リロード後の再生はseenHits初回初期化が抑止する従来のまま。
     fxlabは発火ごとにレース番号を進める＝IDが毎回変わるので連打に影響なし */
  /* 9/26 リロードと結果確定が重なった取りこぼし対策（別府7R・えーす的中で演出が出なかった）：
     公開直後の自動読み直しの最中に結果が確定すると、読み直したページは初回の seenHits にその的中を入れてしまい演出が出ない。
     ⇒ 出した演出の記録（firedFx）を sessionStorage に残し（読み直しても消えない＝二度出しはしない）、
       初回でも「HIT_REPLAY_MS 以内に手動確定した的中で、このページがまだ出していないもの」は演出する */
  var FIRED_SS = "okl-firedfx-" + todayStr();
  var HIT_REPLAY_MS = 90000;
  var firedFx = (function () { try { return JSON.parse(sessionStorage.getItem(FIRED_SS) || "{}") || {}; } catch (e) { return {}; } })();
  function saveFired() { try { sessionStorage.setItem(FIRED_SS, JSON.stringify(firedFx)); } catch (e) {} }
  var HIT_FX_MS = 25000; // 8/6 FB46：12秒→20秒→8/7 FB62：27秒→8/10 FB121：35秒に延長→11/10 §189：25秒に短縮（バッジ・買目チップ強調共通）
  // §189（11/10 Naoto「的中の札の表示時間を短く・出走表の光る時間も同じ」）＝札・買目チップの光・出走表/並びの光はすべてこの1つの数字。&hitsec=秒 で上書き
  if (+params.get("hitsec") > 0) HIT_FX_MS = +params.get("hitsec") * 1000;

  /* 的中買目の車番強調（8/10 FB119・Naoto依頼「当たった買目の車番だけ強調」）＝
     予想帯（①トーク・②メイン/サブ共通＝raceBuyHtml）の該当行で、当たり組合せの車番チップに
     hit-glow（金リング＋パルス）を付ける。発火条件は演出と同一（手動確定のみ）・
     持続もワイプ的中演出と同じHIT_FX_MS＝期限切れは0.25秒ループが掃除して再描画 */
  /* 🔄9/28 Naoto「強調はワイプの的中バッジと同じタイミングで出して同じタイミングで消す・的中ハンコが押されたあとに光り始める」（§54）＝
     旧＝結果を確定した瞬間から35秒（前奏の間に光り始め、バッジより数秒早く消えていた）→
     from＝バッジが出る時刻＋ハンコが押し終わるまで（HIT_GLOW_LEAD）／until＝バッジが消える時刻（バッジ＋HIT_FX_MS）。
     出走表の光（slHit）も同じ from/until。脈打ちの位相は hitPhase0 を起点に時計で合わせる（再描画で頭から始まらない・チップと出走表がそろう） */
  var HIT_GLOW_LEAD = 600; // ハンコ（0.45秒）が押し終わってから光る
  var HIT_PULSE_MS = 1800; // hitGlowPulse（.9s alternate）の1往復＝CSSとそろえる
  var hitPhase0 = 0;
  function hitPhaseStyle() {
    var d = ((Date.now() - hitPhase0) % HIT_PULSE_MS + HIT_PULSE_MS) % HIT_PULSE_MS;
    return ' style="animation-delay:-' + d + 'ms"';
  }
  var hitGlows = []; // {key, racerId, type, comboLabel, combo:[..], from, until}
  function addHitGlow(h, from, until) {
    var p = String(h.id).split("|"); // id＝場|R|配信者|式別|組合せ（hitId）
    if (p.length < 5) return;
    var combo = String(h.comboLabel).split("-").map(Number).filter(Boolean);
    if (!combo.length) return;
    hitGlows.push({ key: p[0] + "|" + p[1], racerId: p[2], type: h.type,
      comboLabel: h.comboLabel, combo: combo, from: from || Date.now(), until: until || Date.now() + HIT_FX_MS });
  }
  function glowsFor(key, racerId) {
    var now = Date.now();
    return hitGlows.filter(function (g) { return g.from <= now && g.until > now && g.key === key && g.racerId === racerId; });
  }
  function sweepHitGlows() { // 期限切れ＝配列から外して帯を通常表示へ戻す
    if (!hitGlows.length) return;
    var now = Date.now();
    var alive = hitGlows.filter(function (g) { return g.until > now; });
    if (alive.length !== hitGlows.length) { hitGlows = alive; renderPreds(); }
  }
  /** 同時に立った複数の的中を1回の発火にまとめる（8/27 FB148）。
      同着（並びが2通り）や複数式別では、同じ人の的中が同じタイミングで2件以上立つ。
      ⚠️1件ずつfireHitFxすると**演出が同時に2つ走り、バッジは後勝ちで片方の倍率しか残らない**。
      代表＝いちばん高い倍率（演出の抽選・スロットの出目・バッジの見出しはこれを使う）。
      倍率は全部バッジに並べる。万車・noteはどれか1件でも該当すれば立てる＝大きい方のニュースを優先。
      買目チップの強調はまとめない＝的中1件ごとに付ける（両方の並びが光る） */
  function mergeHits(list) {
    if (list.length === 1) return list[0];
    var sorted = list.slice().sort(function (a, b) { return (b.mult || 0) - (a.mult || 0); });
    var top = sorted[0];
    var merged = {};
    Object.keys(top).forEach(function (k) { merged[k] = top[k]; });
    merged.mults = sorted.map(function (h) { return h.mult; }).filter(function (m) { return m > 0; });
    merged.manche = sorted.some(function (h) { return h.manche; });
    merged.note = sorted.some(function (h) { return h.note; });
    // 式別が混ざったら式別ラベルは出さない（片方だけ出すと嘘になる）。type自体は代表のまま
    // ＝演出側（スロットの出目など）が見るのは代表の的中なので整合する
    merged.mixedType = !sorted.every(function (h) { return h.type === top.type; });
    // 3連単が2件以上＝同着（通常レースで3連単の当たりは1通りしかない）
    merged.deadHeat = !merged.mixedType && top.type === "3連単" && sorted.length > 1;
    return merged;
  }

  /** ダブル的中（8/28）＝この回のパスで**席aと席bが同じレースを的中させたか**。
      成立したら pairEffectOf を引いて共演演出のキーを返す。出なければ ""。
      ⚠️「同じレース」に限る理由＝結果を確定した瞬間、そのレースの全員分の的中が同じ1回の
        パスで同時に立つ（derive.jsのhitsは結果×買い目から毎回まとめて計算される）。
        だから発火**前**に「2人揃ったか」を判定できる＝先に出た演出を後から上書きせずに済む。
      ⚠️別レース同士・手動追加の的中・結果確定後に相方の買い目を入れた場合は別パスになる＝
        ダブル不成立（いつもどおり個人演出）。ここは割り切り（8/28 Naoto了承）
      ⚠️席に座っている2人だけが対象＝画面に映っていない人とのハイタッチは出さない */
  function pairFxFor(seats, fresh) {
    if (!seats.a || !seats.b) return "";
    var ka = memberKey(seats.a), kb = memberKey(seats.b);
    if (!ka || !kb || ka === kb) return "";
    if (!pairEffectOf(ka, kb, "day") && !pairEffectOf(ka, kb, "night")) return "";  // どの素材も無い色
    var byRace = {};
    for (var i = 0; i < fresh.length; i++) {
      var p = String(fresh[i].id).split("|");       // id＝場|R|配信者|式別|組合せ
      if (p.length < 5) continue;                   // 手動追加（manual-N）はレースが特定できない
      var rk = p[0] + "|" + p[1];
      if (!byRace[rk]) byRace[rk] = {};
      if (fresh[i].racerName === seats.a.name) byRace[rk].a = true;
      if (fresh[i].racerName === seats.b.name) byRace[rk].b = true;
      // 演出の種類は**当てたレース**の時間帯で決める（9/14）＝同じ2人でも昼はハイタッチ・夜は乾杯
      if (byRace[rk].a && byRace[rk].b) return pairEffectOf(ka, kb, pairBandOf(rk));
    }
    return "";
  }

  function checkNewHits() {
    var ids = {};
    var glowAdded = false; // FB119：この呼び出しで買目強調が追加されたか
    derived.hits.forEach(function (h) { ids[h.id] = h; });
    if (seenHits === null) {
      seenHits = {};
      var replay = 0;
      Object.keys(ids).forEach(function (id) {
        var h = ids[id], p = String(id).split("|");
        var r = p.length >= 5 ? (state.results || {})[p[0] + "|" + p[1]] : null;
        var t = r && r.settledAt ? Date.parse(r.settledAt) : 0;
        // 直前（90秒以内）に手動確定した・まだ出していない的中だけ「新規」として下の通常処理へ回す。それ以外は従来どおり既知扱い
        if (!h.resAuto && t && Date.now() - t < HIT_REPLAY_MS && !firedFx[id]) { replay++; return; }
        seenHits[id] = h;
      });
      if (!replay) { seenHits = ids; return; }
    }
    var groups = {}, groupOrder = []; // 「同じレース×同じ人」の同時的中をまとめる（8/27 FB148）
    var fresh = [];                   // この回の新規的中（ダブル判定に使う・8/28）
    Object.keys(ids).forEach(function (id) {
      var h = ids[id];
      var prev = seenHits[id];
      // 既知の的中は原則スキップ。例外＝自動確定→手動確定への置き換わり（回収入力での上書き）は発火（8/6 FB47）
      if (prev && !(prev.resAuto && !h.resAuto)) return;
      // 自動確定由来は演出を出さない（8/6 FB47・手動の「結果を確定」の時だけ演出）＝記録だけ残す
      if (h.resAuto) return;
      if (firedFx[id]) return; // 同じ的中で二度は鳴らさない（8/26根治・firedFxのコメント参照）
      firedFx[id] = true;
      saveFired();
      glowAdded = true; // 予想帯の的中買目チップ強調（8/10 FB119）＝時刻がバッジ基準になったので下の発火の後で足す（§54）
      fresh.push(h);
      if (STKWAIT && h.racerName) stkHold[h.racerName] = Math.max(stkHold[h.racerName] || 0, Date.now() + FXWAIT_MS + 60000); // #30 仮置き（fireHitFx で正しい長さに）
      var gk = h.place + "|" + h.racerName;
      if (!groups[gk]) { groups[gk] = []; groupOrder.push(gk); }
      groups[gk].push(h);
    });
    seenHits = ids;
    if (!fresh.length) return;
    /* 10/1（Naoto「ピーターの相撲が『ごっちゃんです』から・えーすのてくてくが真ん中で足踏み」）＝②を映している間に確定→①へ自動切替。
       ①は確定の瞬間（まだ非表示）に演出を始めていた＝非表示のページは描画が止まりタイマーも遅れる→映った時には体の移動だけ終わって
       「立ち止まれ」のタイマーが遅れていた。→演出は「このページが映っていて、1回描けたのを確かめてから」頭から始める。
       非表示の間は待つ（FXWAIT_MS 以内に映れば頭から・過ぎたら出さない＝そのシーンは見られていない）。&fxwait=0 で旧（確定の瞬間に開始） */
    var run = function () { fireFreshFx(groupOrder, groups, fresh); };
    if (!FXWAIT) { run(); return; }
    if (document.visibilityState === "visible") { whenPainted(run); return; }
    fxPending.push({ run: run, at: Date.now() });
  }
  var FXWAIT = params.get("fxwait") !== "0", FXWAIT_MS = 20000;
  var fxPending = [];
  function whenPainted(fn) { requestAnimationFrame(function () { requestAnimationFrame(fn); }); }
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState !== "visible" || !fxPending.length) return;
    var list = fxPending, now = Date.now();
    fxPending = [];
    list.forEach(function (p) { if (now - p.at < FXWAIT_MS) whenPainted(p.run); });
  });
  function fireFreshFx(groupOrder, groups, fresh) {
    var glowAdded = true;
    if (NALL) setTimeout(function () { nallCheck(fresh); }, 300); // #29
    var seats = seatMap();
    // ダブル成立なら2人とも共演演出に差し替える（個人演出・結果発表は出さない・8/28）
    var pairFx = pairFxFor(seats, fresh);
    groupOrder.forEach(function (gk) {
      var h = mergeHits(groups[gk]);
      ["a", "b"].forEach(function (slot) {
        if (seats[slot] && seats[slot].name === h.racerName) fireHitFx(slot, h, seats[slot], pairFx);
      });
    });
    if (fresh.length) { // §54 バッジが出る→ハンコ→光る→バッジと一緒に消える（fireHitFx が置いたバッジの時刻に合わせる）
      var nowMs = Date.now();
      var badgeAt = Math.max(nowMs, window.__fxBadgeAt || 0);
      if (!HIT54) { // 従来＝結果を確定した瞬間から35秒
        fresh.forEach(function (h) { addHitGlow(h, nowMs, nowMs + HIT_FX_MS); });
        hitPhase0 = nowMs;
      } else {
        // 光り始めは「ハンコを押した後」＝押す時刻は beginHitEmphasis が決める（万車の全画面前奏が消えるのを待つことがある）。それまでは保留（Infinity）
        var gUntil = badgeAt + HIT_FX_MS;
        var gl = [];
        fresh.forEach(function (h) { addHitGlow(h, Infinity, gUntil); gl.push(hitGlows[hitGlows.length - 1]); });
        noteFreshHits(fresh, badgeAt, gUntil, gl);
      }
    }
    // 帯はcheckNewHitsより先（renderAll内）に描画済みのため、強調が追加された時だけ描き直す（FB119）
    if (glowAdded) renderPreds();
    if (STKWAIT) { // #30 席にいない人（演出なし）の仮置きを外す
      var seatedNow = {}; ["a", "b"].forEach(function (s) { if (seats[s]) seatedNow[seats[s].name] = 1; });
      fresh.forEach(function (h) { if (h.racerName && !seatedNow[h.racerName]) delete stkHold[h.racerName]; });
    }
  }

  /* ══════════ 配信者ごとの個人演出（8/8 FB73＝テーブル化） ══════════
     方針：コードにも公開リポジトリにも人名を出さない（8/7 FB65から継続）。すべて「色キー」で表現する。
     しくみ：的中演出の3つの面に必ず m-<色キー> が付く
             ・アイコン走行の箱 → .hit-rain.m-orange
             ・ワイプ枠         → .cam.hit-fx.m-orange
             ・的中バッジ       → .hit-fx-badge.m-orange
       → 見た目だけの個人演出は overlay.css にセレクタを足すだけで足りる（JS変更不要）。
     MEMBER_FXは「JSでしか変えられない量」と「名前を付けて使い回す効果クラス」を書く場所：
             fx     …付与するクラス（複数メンバーで使い回せる効果に名前を付ける）
             count  …走るアイコンの体数（既定80）
             size   …[最小px, 最大px]（既定[80,180]・奥のレーンほど小さい）
             dur    …1体の走破秒[最小,最大]（既定[2.2,3.2]）
             rainMs …走行の長さ＝バッジが出るまでの時間ms（既定4500）
             effect / effects …❌8/27に廃止＝**どの演出をどの確率で出すかは下の MEMBER_RATES が正本**。
                      MEMBER_FXは見た目の量だけを持つ（確率は書かない＝二重管理を作らない）
     追加手順：①MEMBER_RATESに演出と%を書く ②見た目の量が要るならこの表にも色キーの行を足す
               ③必要ならoverlay.cssに見た目を書く ④`node 検証ハーネス/fxdisttest.js` を通す
               ⑤検証ハーネス raintest.html?key=<色キー> で撮って確認
                 （動きを見る演出は 検証ハーネス/fxlab.html を実ブラウザで開く） */
  var COLOR_KEY = { "青": "blue", "緑": "green", "オレンジ": "orange", "橙": "orange",
    "赤": "red", "ピンク": "pink", "桃": "pink", "黄": "yellow", "黄色": "yellow" };
  var MEMBER_FX = {
    // ⚠️確率はここに書かない（下のMEMBER_RATESが正本）。ここは「アイコン走行の見た目の量」だけ
    orange: { fx: ["dust-xl"] },  // 白いモクモクの砂埃（8/8 FB72）＝走行が出たときの見た目
    blue:   {},                   // 専用演出のみ（走行なし）＝見た目の量は不要
    pink:   {},
    green:  {},
    yellow: {},
    red:    {}
    // 例）purple: { fx: ["dust-xl"], count: 120, size: [90, 200], dur: [1.8, 2.6], rainMs: 5200 }
  };
  var RAIN_DEFAULT = { count: 80, size: [80, 180], dur: [2.2, 3.2], rainMs: 4500 };

  /* ══════════ 演出の出現確率テーブル（8/27・確率の唯一の正本） ══════════
     「誰のどの演出を何%で出すか」を**そのまま数字で書く場所**。計算で作らない＝
     指示（例「40%40%20%にして」）とこの表を見比べるだけで、仕様どおりかを目で確認できる。
     ⚠️確率を変える・演出を足すときは**この表だけ**を触る。抽選の仕組み（weightedPick）は触らない。
       経緯＝8/26、20%を作るために抽選の計算方式ごと作り替えて事故った（場によって結果発表が
       ほぼ0%/ほぼ100%になり、欠陥ビルドが本番配信に流出）。仕組みを固定して表だけ動かす形に
       作り替えたのがこの表＝「%指定のたびに仕組みを触る」構造そのものを無くすのが目的。
     書き方＝色キー: { 演出キー: %, … } で**合計100**（0.5等の小数も可・分解能0.01%）。
       演出キー＝rain（既定のアイコン走行）／yakumono＝役物合体／slot＝スロット／sumo＝相撲
                 ／pray＝念仏／pray_ng＝念仏の眼鏡なし（8/31・絵違いだけ＝尺と動きはprayと共通）
                 ／tea＝お茶／nicha＝ニチャー／samba＝サンバ／dance＝ダンス
                 ／adjust＝アジャスト／peye＝ピーターズ・アイ／thanks＝選手リスペクト（結果発表・全員共通）
                 ／morotade＝もろたで（9/1・黄の3つ目＝吹き出し2つ・相方の名前入り）
                 ／entrance＝プロレス入場（9/15・赤の3つ目＝暗転の花道→白フラッシュで両腕を広げるポーズ＋金の札吹雪）
     ⚠️合計100でない／演出名のタイプミスは起動時の自己検査（auditRates）で警告＋テストがFAILする */
  /* ⚠️🚴選手リスペクト（thanks）は**8/29から全色0%＝いったん封印中**（Naoto指示・「みんなの反応が微妙だった」）。
       演出そのものは消していない＝`?fx=thanks`・テスト接続（?gas=）では今までどおり出る。抽選から外しただけ。
       行を0%で残してあるのは「封印中」だと表を見て分かるようにするため（0%は必ず抽選から外れる＝weightedPickのw>0）。
       戻すとき＝各色の thanks を20に戻し、その分を個人演出から引く（下の等分ルールで合計100を維持）。
     個人演出の等分ルール（8/26）＝thanksを除いた残りを演出の数で等分（端数0.01%だけ調整して合計100）。 */
  var MEMBER_RATES = {
    orange: { rain: 33.34, tea: 33.33, nicha: 33.33, thanks: 0 }, // 走行／お茶（FB90）／ニチャー（8/29）
    blue:   { yakumono: 50, adjust: 50, thanks: 0 },  // 役物合体（FB82）／アジャスト（FB130）
    // ⚠️青は**note的中・万車的中もこの表を使わない**（9/4・KIND_FX参照）＝note→🥇金の役物一択
    //   （アジャストはnote以外の的中で出る）／万車→🌈虹の役物（noteの万車も虹が優先）。
    //   ここに書かない＝書くと通常の的中でも金や虹が出てしまう（安全弁はFX_KNOWN側）
    // ⚠️青は**ガールズレースの的中だけ**この表を使わず「ギャル神」100%（9/1・GIRLS_FX参照）。
    //   ギャル神はこの表に書かない＝書くと通常レースでも出てしまう（安全弁はFX_KNOWN側）
    pink:   { slot: 100, thanks: 0 },                 // スロット（FB83）
    green:  { sumo: 50, peye: 50, thanks: 0 },        // 相撲（FB86）／ピーターズ・アイ（8/25）
    // 9/2夜 Naoto指示＝**眼鏡あり念仏50／眼鏡ありもろたで50**。眼鏡なし念仏（pray_ng）は0%封印
    // （thanksと同じ流儀＝行を消さず0で残す・戻すときは数字だけ）
    yellow: { pray: 50, pray_ng: 0, morotade: 50, thanks: 0 },
    // 9/15 プロレス入場（entrance）を追加＝3つを等分（ニチャー追加時の橙と同じ流儀・端数0.01は先頭へ）
    red:    { samba: 33.34, dance: 33.33, entrance: 33.33, thanks: 0 } // サンバ（FB121）／ダンス（8/25）／プロレス入場（9/15）
    // 例）purple: { rain: 50, slot: 30, thanks: 20 }
  };

  /* ══════════ ダブル的中の共演演出（8/28 Naoto案・新しい軸） ══════════
     ここまでの演出は全部「**誰が**当てたか」で決まる。この表はもう一つの軸＝
     「**2人が同じレースを当てたか**」で決まる演出を持つ。成立したら個人演出も結果発表も出さず、
     両方のワイプに**同じ絵**が同期して出る（＝2画面で1つの出来事が起きているように見せる）。
     成立条件＝**同じレース**を席aと席bの両方が的中（→ pairFxFor）。
       同じレースなら「結果を確定」1回で両方の的中が同時に立つので、押しズレは起きない。
     ⚠️**ペアの一覧表は持たない**（8/28改訂）。ハイタッチは1色ずつの部品（歩行＋ポーズ）から
       実行時に合成するので、**素材がある色どうしなら全部の組み合わせで成立する**＝
       HT_CHARSに色を1行足すだけで、その色を含む組み合わせが全部増える。
       （ペアごとにキメ絵を用意する方式だと、色が増えるたびに組み合わせの数＝2乗で絵が要った） */
  /* ══ どちらのペア演出を出すか＝**時間帯**で切り替える（9/14 Naoto仕様） ══
       モーニング・昼＝🙌ハイタッチ／ナイター・ミッドナイト＝🍻乾杯。
     ⚠️見るのは「配信が昼か夜か」ではなく「**当てたレースが昼の場か夜の場か**」。
       昼配信の終盤に夜の場（ナイター）を当てたら乾杯が出る＝レースの時間帯に素直に従う。
       15〜17時台は昼の場とナイターの場が同時に走っているので、時計で決めると必ずどちらかを間違える。
     判定の材料は3段（上から順に、使えるものを採用）：
       1. その場の開催区分ラベル（gradeOfVenue＝「F1 ナイター」等。GASの kjGrade_ が keirin.jp の
          night/midnight タグ、または初レースの発走時刻から付けている）。ナイター／ミッドナイト＝夜が決定、
          モーニング＝昼が決定。ラベルに時間帯の語が無い（「F1」だけ・空）なら次へ
       2. その場の1Rの発走時刻（10/1〜・旧＝そのレースの発走時刻）＝15:00以降なら夜（GASの kjGrade_ と同じ境界）
       3. いまの時計（nowSec）＝15:00以降なら夜（時刻表が未着のときの最後の保険）
     spawnPairFx 側は素材表（PAIR_FX）を引くだけなので無改造。 */
  var NIGHT_FROM_SEC = 15 * 3600;   // 0時起点秒。GASの kjGrade_ と同じ「15時以降＝ナイター」
  function pairBandOf(raceKey) {
    var venue = raceKey ? String(raceKey).split("|")[0] : "";
    var g = venue ? gradeOfVenue(venue) : "";
    if (/ナイター|ミッドナイト/.test(g)) return "night";
    if (/モーニング/.test(g)) return "day";
    /* 10/1 Naoto＝時間帯の語が無い場（デイ＝「F1」「G3」だけ）は**その場の1Rの発走時刻**で決める。
       旧＝そのレースの発走時刻＝デイの場でも15時以降のレース（9/30 広島10R 15:08）が夜扱いになり、ダブル的中が乾杯・最高額が夜の区分になっていた。
       GASの kjGrade_ が区分を付けるときも初レースの発走時刻で見ている。1Rが時刻表に無い（0時を過ぎて翌日の時刻表になった等）ときだけ従来どおり */
    var sec = null;
    if (venue) allRaces().forEach(function (r) { if (r.venue === venue && (sec === null || r.startSec < sec)) sec = r.startSec; });
    if (typeof sec !== "number") sec = raceKey ? raceStartSecOf(raceKey) : null;
    if (typeof sec !== "number") sec = nowSec();
    return sec >= NIGHT_FROM_SEC ? "night" : "day";
  }
  /* band＝"day"|"night"（pairBandOf の結果）。省略時は昼扱い。
     夜でも乾杯の素材が無い色が混ざっていたらハイタッチに落とす（出ないより出る）。
     どちらの素材も無い色が混ざっていたら空＝いつもどおり個人演出。 */
  function pairEffectOf(ka, kb, band) {
    if (band === "night" && KP_CHARS[ka] && KP_CHARS[kb]) return "kanpai";
    if (HT_CHARS[ka] && HT_CHARS[kb]) return "hitouch";
    return "";   // 別のペア演出を足すときはここに条件を並べる
  }
  /* ⚠️ラボ用の公開（window.__HT_COLORS）は **HT_CHARS の宣言の直後** に置いてある。
     ここに書いてはいけない：varは巻き上げられるので**この時点では中身がundefined**で、
     `window.__HT_COLORS = HT_CHARS` が空になる（8/28に実際にやって、fxlabで相方のワイプが
     空のままになった）。関数の中で参照するぶんには呼び出し時に解決されるので問題ない。 */

  /* 役物合体の尺（8/8 FB82）。倍率kを掛けるのは「焦らし」の2つ（寄る・震える）だけ。
     ⚠️合体の一撃(CSS .fx-piece.lock の0.13秒)には掛けない：
        伸ばすと叩きつけでなくスーッと寄るだけになり迫力が消える（Naoto実見でk=3に決定）
     HOLD＝合体後の余韻。8/8は1100で「間延びする」判定だったが、8/11 FB132で2400へ延長＝
        フチが消えるまでピカピカし続けるようになり「見せっぱなし」でなくなったため（Naoto依頼） */
  var YAK_K = 3;
  var YAK_BASE = { IN: 50, FLY: 1400, SHAKE: 700, GLOW_LAG: 180, HOLD: 2400, FADE: 450 };
  function yakTimes() {
    var t = { IN: YAK_BASE.IN, FLY: YAK_BASE.FLY * YAK_K, SHAKE_LEN: YAK_BASE.SHAKE * YAK_K };
    t.SHAKE = t.IN + t.FLY;                 // 震え始め
    t.LOCK  = t.SHAKE + t.SHAKE_LEN;        // ガシャーン！
    t.GLOW  = t.LOCK + YAK_BASE.GLOW_LAG;   // 後光
    t.END   = t.GLOW + YAK_BASE.HOLD;       // 退場開始＝ここでバッジにバトンを渡す
    t.GONE  = t.END + YAK_BASE.FADE;
    return t;
  }

  /* 役物の「輝き」スキン（9/4 Naoto依頼「役物自体が金色／レインボーに輝くバージョン」）。
     絵も動きも尺も本体（yakumono）と完全に同じで、**色だけ**が違う＝演出キーを分けただけ。
     色を付けているのは全部CSS（overlay.css の .fx-yak.gold / .fx-yak.rainbow）＝
     JSがやるのは「スキン名をboxのクラスに足す」「合体後の光の層 .fx-shine を1枚足す」の2つだけ。
     出し分け＝**的中の種別**（9/4 Naoto決定・KIND_FX参照）＝青の万車→虹／青のnote→金。
     ⚠️**MEMBER_RATES にも FX_KNOWN にも書かない**＝抽選には入れない限定枠
        （galgod/ori/hitouchと同じ流儀）。書くと通常の的中でも金や虹が出てしまう。 */
  var YAK_SKIN = { yakumono: "", yakumono_gold: "gold", yakumono_rainbow: "rainbow" };
  // 役物の一族なら "" / "gold" / "rainbow" を、そうでなければ null を返す（＝分岐の判定にも使う）
  function yakSkinOf(eff) {
    return Object.prototype.hasOwnProperty.call(YAK_SKIN, eff) ? YAK_SKIN[eff] : null;
  }

  /* スロットの尺（8/8 FB83・8/9 FB84でレバー追加・8/10 FB122でキャラ入場・8/10 FB123で右入場＋溜め。ピンクメンバー専用）。
     流れ＝①筐体が出る（リール静止）②キャラが右からぴょんぴょん入場③到着＝一拍止まる→しゃがんで溜める
           ④バッと手上げポーズに切替＝その手がレバーの玉を掴む→レバーが下りる⑤引き切った瞬間に回り出す⑥左から順に停まる⑦ピカピカ
       WAIT   …筐体が出てからキャラが跳ね始めるまでの間ms（筐体を見せる間）
       HOP    …キャラの入場ms（右画面外→定位置）／HOPSTEP…1跳ねms（HOP÷HOPSTEPは整数に＝着地で終わる）
       PAUSE  …到着してからしゃがみ始めるまでの間ms（①のまま静止＝「ちょっとだけ止まる」）
       TAME   …しゃがんで溜めているms（切れた瞬間にバッと立つ＝手上げ②＋レバー）
       LEVER  …レバーを引き下ろすのにかかるms（引き切った瞬間＝回転開始）
       SPIN1  …回り出してから1つ目のリールが停まるまでのms
       GAP    …2つ目までの間隔ms／GROW…3つ目はその何倍焦らすか（試作の700ms刻みは
                「2つ目・3つ目が早すぎる」＝Naoto指摘。溜めを作るのはこの2つの数字）
       DECEL  …各リールが減速に使う時間ms（この間だけ速度が落ちる＝クルクル→スーッ→ドン）
       CELL_MS…等速で回っているときの1コマあたりms（小さいほど速く回る）
     ⚠️ENDがバッジまでの時間（fireHitFxがrainMsとして使う）。伸ばすと演出全体が長くなる
        （バッジの表示時間 HIT_FX_MS=27秒 は別枠でその後ろに乗る。FB122のHOP＋FB123の溜めで計+2.1秒＝バッジ約11.8秒） */
  var SLOT_BASE = { WAIT: 380, HOP: 1280, HOPSTEP: 320, PAUSE: 420, TAME: 380,
    LEVER: 340, SPIN1: 2000, GAP: 1900, GROW: 1.28, DECEL: 1400,
    PIKA_LAG: 140, HOLD: 2500, FADE: 500, CELL_MS: 60 }; // HOLD＝揃ってキラキラを見せる時間（8/9 FB85で+1秒）
  var SLOT_LOOP = 9; // 1周＝車番1〜9の9コマ（当たり目は1周に必ず1回だけ出る）
  /* キャラ入場（8/10 FB122）＝「拳＝レバーの玉」の位置合わせ用の実測定数（fx_slotchar_make.pyが出力。
     ⚠️絵を差し替えたらスクリプトを再実行して3つとも貼り直す） */
  var SCHAR_AR = 681 / 800; // fx_slotchar1..2.png の実寸比（横/縦）
  var SCHAR_FX = 0.683;     // ②の拳（ナックル）中心x＝画像幅に対する比率（⚠️絵は左右反転して使う＝実効は 1-SCHAR_FX）
  var SCHAR_FY = 0.408;     // ②の拳（ナックル）中心y＝画像高に対する比率
  var SCHAR_DY = 0.30;      // キャラの立ち位置を筐体の底からさらに下げる量（cell単位・8/10 FB123「もうちょっと下」。
                            //   下げたぶん拳は玉より下にずれるが完全一致は不要＝Naoto了承済み）
  function slotTimes(n) {
    n = n || 3;
    var t = { HOPIN: SLOT_BASE.WAIT };                    // キャラが跳ね始める
    t.ARRIVE = SLOT_BASE.WAIT + SLOT_BASE.HOP;            // 到着＝跳ね停止（①のまま一拍おく）
    t.TAME = t.ARRIVE + SLOT_BASE.PAUSE;                  // しゃがんで溜め始める
    t.PULL = t.TAME + SLOT_BASE.TAME;                     // バッと立つ＝手上げ②切替＋レバーを引き始める
    t.SPIN = t.PULL + SLOT_BASE.LEVER;                    // 引き切った＝回転開始（レバーはバネで戻る）
    t.STOPS = [t.SPIN + SLOT_BASE.SPIN1];
    for (var i = 1; i < n; i++) {
      t.STOPS.push(Math.round(t.STOPS[i - 1] + SLOT_BASE.GAP * Math.pow(SLOT_BASE.GROW, i - 1)));
    }
    t.PIKA = t.STOPS[n - 1] + SLOT_BASE.PIKA_LAG; // 全部揃ってから光り出す
    t.END  = t.PIKA + SLOT_BASE.HOLD;             // 退場開始＝ここでバッジにバトンを渡す
    t.GONE = t.END + SLOT_BASE.FADE;
    return t;
  }
  /* 相撲の尺（8/9 FB86・8/9 FB87で15体化。緑メンバー専用）
       COUNT     …何体で来るか（8/9 FB87でNaoto指定＝15体）
       STAGGER   …1体ずつずらす間隔ms（先頭から最後尾まで STAGGER×(COUNT-1)）
       CHARGE    …1体が奥から出て通り過ぎ切るまでのms（74%地点が「手前まで来た」瞬間）
       DODON_LAG …最後の1体が抜けてから文字が出るまでの間ms
       DODON2    …「どどん」の2発目までのms
       HOLD      …文字を見せる時間ms／FADE…退場ms
     ⚠️ENDがバッジまでの時間（fireHitFxがrainMsとして使う） */
  var SUMO_BASE = { COUNT: 15, STAGGER: 70, CHARGE: 3200,
    DODON_LAG: 220, DODON2: 300, HOLD: 3600, FADE: 450 };
  var SUMO_AR = 681 / 1000; // fx_sumo.png の実寸比（横/縦）＝絵を差し替えたらここも直す
  function sumoTimes() {
    var t = {};
    t.LAST   = SUMO_BASE.STAGGER * (SUMO_BASE.COUNT - 1) + SUMO_BASE.CHARGE; // 最後の1体が抜け切る
    t.BOOM   = t.LAST - 140;                                // 白フラッシュ＋揺れ＝群れが抜ける直前
    t.DODON  = t.LAST + SUMO_BASE.DODON_LAG;
    t.DODON2 = t.DODON + SUMO_BASE.DODON2;
    t.END    = t.DODON2 + SUMO_BASE.HOLD;                   // 退場開始＝ここでバッジにバトンを渡す
    t.GONE   = t.END + SUMO_BASE.FADE;
    return t;
  }

  /* 念仏の尺（8/9 FB88・黄メンバー専用）
       IN     …ふわっと出るまでのms（この間は合掌したまま）
       CALM   …静かに祈っている時間ms（呼吸でわずかに上下）
       SHAKE  …プルプルが4段階で増していく時間ms＝同時に顔へ寄る時間でもある
       SQUEEZE…見開く直前に「ぎゅっ」と溜める時間ms（この分だけOPENより手前で始まる）
       HALO   …見開いてから後光が回り出すまでの間ms
       HOLD   …見開いたあとの余韻ms／FADE…退場ms
     ⚠️ENDがバッジまでの時間（fireHitFxがrainMsとして使う）＝伸ばすと演出全体が長くなる */
  var PRAY_BASE = { IN: 60, CALM: 2200, SHAKE: 2300, SQUEEZE: 200, HALO: 120, HOLD: 1300, FADE: 450 };
  var PRAY_AR = 661 / 1000; // fx_pray.png の実寸比（横/縦）＝絵を差し替えたらここも直す
  var PRAY_ZOOM = 2.4;      // 見開く瞬間の寄り倍率（顔が枠いっぱいになる）
  function prayTimes() {
    var t = { IN: PRAY_BASE.IN };
    t.SHAKE = t.IN + PRAY_BASE.CALM;                              // 震え始め＝寄り始め
    t.S2 = t.SHAKE + Math.round(PRAY_BASE.SHAKE * 0.28);
    t.S3 = t.SHAKE + Math.round(PRAY_BASE.SHAKE * 0.54);
    t.S4 = t.SHAKE + Math.round(PRAY_BASE.SHAKE * 0.78);
    t.OPEN = t.SHAKE + PRAY_BASE.SHAKE;                           // カッ！＝見開く＋目がピカッ
    t.SQUEEZE = t.OPEN - PRAY_BASE.SQUEEZE;
    t.HALO = t.OPEN + PRAY_BASE.HALO;
    t.END  = t.OPEN + PRAY_BASE.HOLD;                             // 退場開始＝ここでバッジにバトンを渡す
    t.GONE = t.END + PRAY_BASE.FADE;
    return t;
  }

  /* もろたでの尺（9/1・黄の3つ目の演出）
       IN   …発火から登場ポップまでの間ms
       POP  …キャラのポップイン（跳ねて着地）のms
       B1   …着地から吹き出し①「このレース、」までの間ms
       B2   …①から吹き出し②「もろたで〇〇!!!」までの間ms（＝漫画の「一拍」）
       HOLD …②が出てから退場開始までのms（①②とも出したまま＝両方残す・9/1 Naoto指定）
       FADE …退場フェードms */
  // 9/2 Naoto FB「間をもうちょっと伸ばして」＝B1 700→1100・B2 1050→1600（バッジ約5.0→5.9秒）
  var MORO_BASE = { IN: 60, POP: 480, B1: 1100, B2: 1600, HOLD: 2700, FADE: 450 };

  /* オリハルコンレースの尺（9/2・橙の低倍率限定演出・Y依頼）
       IN→WALK＝ツルハシを担いで左から歩いてくる（STEP＝歩行2コマの切替間隔）
       RAISE＝岩の前で振りかぶる間 → SWING間隔で3打（DOWNMS＝振り下ろしを見せる時間）
       CRACK＝3打目から岩が割れるまで → GEMRISE＝鉱石がせり上がる → KIME＝キメポーズ＋タイトル
       HOLD＝キメの余韻（END＝バッジへバトン） */
  // 9/2 Naoto FB「歩きが速い」＝WALK 1500→2600（⚠️STEPも同率で200→350＝
  // 移動だけ遅くすると足が滑って見える・お茶の教訓。バッジ約6.9→8.0秒）
  var ORI_BASE = { IN: 60, WALK: 2600, STEP: 350, RAISE: 380, SWING: 500, DOWNMS: 190,
                   CRACK: 90, GEMRISE: 520, KIME: 700, HOLD: 2600, FADE: 450 };
  /* 実寸比と体の重心x比＝素材加工/fx_ori_make.py の出力（絵を差し替えたら再実行して貼り直す） */
  // 9/6 Naoto FB「岩の右・歩きの柄の先・振り上げの柄の先・キメの足元が切れている」＝素材の切り抜き枠が
  //   絵より狭かった（CSS/配置の問題ではない）→ 枠を広げて8枚とも再生成・定数を貼り直し
  var ORI_AR_W = 0.7350, ORI_CX_W = 0.5263; // 歩行（w1/w2共通枠・体の重心x比）
  var ORI_AR_S = 1.0280, ORI_CX_S = 0.4753; // 振り（up/dn共通枠）
  var ORI_AR_K = 0.8280, ORI_CX_K = 0.4440; // キメ（9/6＝足元まで入って枠が縦に6%伸びた）
  var ORI_AR_R = 1.1970, ORI_R1_L = 0.0723, ORI_R1_W = 0.8594; // 岩（rock1/rock2共通枠・割れる前の岩の左端比と幅比）
  var ORI_AR_G = 0.9810;                    // 鉱石（9/6＝結晶の先端まで入った）
  function oriTimes() {
    var t = { IN: ORI_BASE.IN };
    t.ARRIVE = t.IN + ORI_BASE.WALK;             // 歩き終わり＝振りかぶりへ
    t.S1 = t.ARRIVE + ORI_BASE.RAISE;            // 1打目（カチッ！）
    t.S2 = t.S1 + ORI_BASE.SWING;                // 2打目（カチッ！）
    t.S3 = t.S2 + ORI_BASE.SWING;                // 3打目（カチーン！＝大）
    t.CRACK = t.S3 + ORI_BASE.CRACK;             // 岩パカッ＝鉱石＋当たり目チップ
    t.KIME = t.CRACK + ORI_BASE.GEMRISE + ORI_BASE.KIME; // キメポーズ＋タイトル
    t.END = t.KIME + ORI_BASE.HOLD;              // 退場開始＝バッジにバトンを渡す
    t.GONE = t.END + ORI_BASE.FADE;
    return t;
  }
  var MORO_AR = 909 / 1000; // fx_moro.png の実寸比（横/縦）＝絵を差し替えたらここも直す（素材加工/fx_moro_make.py が出力する）
  // 🕶9/2夜＝絵は**眼鏡あり版（もろたで②）に本番昇格**（Naoto指示「メガネありのもろたで」）。
  //   テスト限定ゲート（MORO_B/fx_moro_b.png）は撤去済み＝一本化。眼鏡なし①へ戻すときは
  //   fx_moro_make.pyのSRCを①に戻して再生成＋MORO_ARを892へ
  function moroTimes() {
    var t = { IN: MORO_BASE.IN };
    t.B1 = t.IN + MORO_BASE.POP + MORO_BASE.B1;   // 吹き出し①（キャラの右上）
    t.B2 = t.B1 + MORO_BASE.B2;                   // 吹き出し②（キャラの左）＝①は消さない
    t.END = t.B2 + MORO_BASE.HOLD;                // 退場開始＝バッジにバトンを渡す
    t.GONE = t.END + MORO_BASE.FADE;
    return t;
  }

  /* 神降臨（10/17 Naoto案・ピンクのラッキーナンバー限定＝LUCKY_FX）の尺
       10/17 改（Naoto「最初のピカッを長く→ゆっくり降臨→当たった数字を1着左上・2着右の真ん中・3着左下に
       じわっじわっじわっ→全部出たら下に台詞」）
       FLASH_HOLD…真っ白に光りっぱなしの時間／FLASH_FADE…そこから後光の画面へ明けていく時間
       DROP_AT・DESCEND…キャラが降り始める時刻・降りきるまで（ゆっくり）
       NUM_AT…1着の数字が浮かび始める時刻／NUM…次の数字までの間隔／NUM_IN…1つが浮かびきるまで
       LINE…最後の数字が浮かび始めてから台詞まで（＝浮かびきってから一拍）／HOLD＝台詞の余韻（END＝バッジ） */
  var KAMI_BASE = { FLASH_HOLD: 1000, FLASH_FADE: 1200, DROP_AT: 1500, DESCEND: 3000,
                    NUM_AT: 4700, NUM: 1200, NUM_IN: 1100, LINE: 1500, HOLD: 2800, FADE: 600 };
  function kamiTimes(n) {
    var t = { DROP: KAMI_BASE.DROP_AT, NUM0: KAMI_BASE.NUM_AT };
    t.LINE = t.NUM0 + Math.max(0, (n || 3) - 1) * KAMI_BASE.NUM + KAMI_BASE.LINE;
    t.END = t.LINE + KAMI_BASE.HOLD;
    t.GONE = t.END + KAMI_BASE.FADE;
    return t;
  }
  /* 台詞＝動画「占い師が選んだ4つの数字だけで勝負したら奇跡が起きた！」（もときの武雄回）から。
     配列の1要素＝1行（狭いワイプでも読めるよう長い台詞は2行に割ってある）。
     どれが出るかは的中IDで決まる＝OBSの全ソースで同じ台詞（抽選と同じ決定性） */
  var KAMI_LINES = [
    ["これが神の力です"],
    ["これを人々は", "的中と呼ぶのでしょう"],
    ["非常に幸福です"],
    ["数字が", "我々を選んでいます"]
  ];

  /* お茶の尺（8/9 FB90・橙メンバーの2つ目の演出）
       WALK   …画面右からてくてく歩いて中央に着くまでのms
       STEP   …歩行2コマの切替間隔ms（小さいほど小刻み＝速足に見える）
       SETTLE …止まってから湯呑みを掲げるまでの間ms（一拍おく）
       RAISE  …掲げる動きのms
       BEAM_LAG…掲げてから湯呑みが光る（キラッ＋一筋の光）までのms（8/9 FB91）
       CAP_LAG …掲げてから「マテニチャー」が出はじめるまでのms／CAP_IN…じわっと出る時間ms
       HOLD   …文字を見せる時間ms／FADE…退場ms
     ⚠️ENDがバッジまでの時間（fireHitFxがrainMsとして使う）
     ⚠️WALKとSTEPは連動させる：歩く速さだけ変えると足の回転が合わず「滑って」見える
        （8/9 FB91で歩きをゆっくりに＝2.6→3.4秒／コマ切替も190→250msへ同率で延ばした） */
  var TEA_BASE = { WALK: 3400, STEP: 250, SETTLE: 260, RAISE: 420,
    BEAM_LAG: 180, CAP_LAG: 700, CAP_IN: 800, HOLD: 2400, FADE: 450 };
  var TEA_AR = 442 / 800; // fx_tea_*.png の実寸比（横/縦）＝絵を差し替えたらここも直す
  var TEA_CAP = "マテニチャー";
  function teaTimes() {
    var t = { STOP: TEA_BASE.WALK };                 // 中央で止まる
    t.RAISE = t.STOP + TEA_BASE.SETTLE;              // 掲げ始め
    t.BEAM  = t.RAISE + TEA_BASE.BEAM_LAG;           // 湯呑みがピカッ＋一筋の光
    t.CAP   = t.RAISE + TEA_BASE.CAP_LAG;            // 文字がじわっと出はじめる
    t.END   = t.CAP + TEA_BASE.CAP_IN + TEA_BASE.HOLD; // 退場開始＝ここでバッジにバトンを渡す
    t.GONE  = t.END + TEA_BASE.FADE;
    return t;
  }
  /* ⚠️CSSの .fx-tea-run { bottom: 6% } と対の値（足元のライン＝ワイプ高に対する比）。
     ニチャーのズーム原点をpxで計算するのに要る＝片方だけ直すと寄る先が顔からずれる */
  var TEA_BOTTOM = 0.06;

  /* ══════════ ニチャーの尺（8/29 Naoto案・橙メンバーの3つ目の演出） ══════════
     お茶（FB90）の派生。**中央に着くまでは完全にお茶と同じ**（同じ歩行2コマ・同じ尺を共有＝
     TEA_BASE.WALK/STEP/SETTLEをそのまま使う。Naoto指定「歩いてくるまでは一緒」）。
     そこから先が違う＝湯呑みを掲げずに、**立ち姿がニチャー顔に入れ替わり**、「ニチャ～」が
     じわっと出て、**顔がどんどんズームアップ**していく。
       MORPH_LAG …中央で一拍おいてから入れ替わりが始まるまでms（＝お茶が掲げ始めるのと同じ間）
       MORPH  …じわっと入れ替わる時間ms（クロスフェード）
       ZOOM_LAG…入れ替わってからカメラが寄り始めるまでms（ニチャー顔を一度見せる間）
       CAP_LAG…入れ替わりから「ニチャ～」が出はじめるまでms／CAP_IN…じわっと出る時間ms
       HOLD   …文字を見せる時間ms／FADE…退場ms
     ⚠️ズームの長さは定数で持たない＝**END−ZOOM**（退場の瞬間まで寄り続ける＝「どんどん」の担保）。
     ⚠️ENDがバッジまでの時間（fireHitFxがrainMsとして使う）＝7560ms＝**お茶と同じ**。
        意図的に揃えてある（同じ橙の人の演出で前奏の長さが変わらない） */
  var NICHA_BASE = { MORPH: 420, ZOOM_LAG: 240, CAP_LAG: 700, CAP_IN: 800, HOLD: 2400, FADE: 450 };
  /* 素材の実測値（⚠️**素材加工/fx_nicha_make.py が出力したものを丸ごと貼る**・手で書き換えない。
     絵を差し替えたら再実行して貼り直す）
       NICHA_AR …fx_nicha.png の実寸比（横/縦）
       NICHA_FX/FY …顔の中心（幅・高さに対する比）＝**ズームの原点**。目は閉じ絵なので
                    白目基準（peye方式）は使えず、上半身の肌の重心で測っている＝鼻〜口元に落ちる
       NICHA_SX …衣装（橙）の重心x＝**お茶の立ち姿と横位置を合わせる目印**。
                  ⚠️アルファの中央は使わない：湯呑み・やかんに引っ張られる
       TEA_SX   …同じ測り方をした fx_tea_stand.png 側の値（お茶の枠は4コマの合併なので
                  絵の中心と枠の中心が一致しない＝この2つを突き合わせて初めて重なる） */
  var NICHA_AR = 613 / 1300;
  var NICHA_FX = 0.5077, NICHA_FY = 0.2704;
  var NICHA_SX = 0.5238, TEA_SX = 0.5814;
  var NICHA_ZOOM = 3.6;    // 最終倍率＝顔が枠の高さの9割になる寄り（実測で決めた値）
  var NICHA_AIM_Y = 0.45;  // 寄り切ったとき顔の中心を置くワイプ内の高さ（比）
  var NICHA_CAP = "ニチャ～";
  function nichaTimes() {
    var t = { STOP: TEA_BASE.WALK };                    // 中央で止まる（ここまでお茶と同一）
    t.MORPH = t.STOP + TEA_BASE.SETTLE;                 // じわっと入れ替わり始め
    t.ZOOM  = t.MORPH + NICHA_BASE.ZOOM_LAG;            // 顔へ寄り始める
    t.CAP   = t.MORPH + NICHA_BASE.CAP_LAG;             // 文字がじわっと出はじめる
    t.END   = t.CAP + NICHA_BASE.CAP_IN + NICHA_BASE.HOLD; // 退場開始＝ここでバッジにバトンを渡す
    t.GONE  = t.END + NICHA_BASE.FADE;
    return t;
  }

  /* ══════════ ハイタッチの尺（8/28・ダブル的中＝橙×緑の共演） ══════════
     流れ＝①左右の画面外から2人がてくてく歩いてくる ②中央手前で止まって一拍おく
           ③パチン！＝白閃光＋衝撃波＋揺れの瞬間に**キメ絵へ差し替え** ④「W的中！！」⑤退場
       WALK   …画面外から止まる位置までのms（お茶と同じテンポ感＝Naoto指定「てくてく歩き」）
       STRIDE …1コマで背丈の何倍進むか＝**コマ送り間隔はここから逆算する**（spawnPairFxのstepMs）。
              ⚠️お茶FB91の教訓「歩く速さだけ変えると足の回転が合わず滑って見える」への答え。
                お茶は距離も間隔も固定値だったが、この演出は歩く距離がワイプ幅で変わる
                （①752px／②544px）ので、間隔を固定にすると狭い②で必ず滑る。実測値＝お茶の
                歩き（1コマ34px／背丈330px）から 0.104
              ⚠️**この値は演出ごとに持つ**（9/12・PAIR_FXのstride）＝ここはハイタッチの既定値。
                🔴9/12にNaotoから「腕を振る回数が多くて勢いよく振っているみたい」の指摘。原因＝
                **この値が絵に描かれている歩幅より小さい**と、少ししか進まないうちに次のコマへ
                送るので歩数（＝腕の振り）が増える。素材の実測（素材加工/stride_diag.py＝足元の
                帯で前足と後足の重心距離を測る）＝**乾杯0.285／ハイタッチ0.254**に対して0.104＝
                乾杯で2.7倍・ハイタッチで2.4倍も多くコマを送っていた。乾杯は実測値に直した（下の
                KP_STRIDE）。ハイタッチは本番稼働中なので保留していた
                →✅§158（10/18 Naoto「ハイタッチの歩くスピードを乾杯に合わせる」）で HT_STRIDE＝0.254 に（PAIR_FX の hitouch.stride）
       STEP_MIN/MAX …逆算した間隔の上下限ms（極端なワイプ比でパラパラ/ヌルヌルになるのを防ぐ）
              ⚠️②レース観戦は歩く距離が短い（254px＝背丈より短い）ので、絵どおりの歩幅にすると
                逆算値がMAXを超えて**クランプされる**＝そのぶんは滑る（足が進まず刻む感じ）。
                的中演出は必ず①トークへ切り替わる（FB149・hitSceneSwitch）ので、合わせるのは①側
       SETTLE …止まってから手を合わせるまでの間ms（一拍おく＝「せーの」の溜め）
       CAP_LAG…パチンから「W的中！！」が出はじめるまでms／CAP_IN…出る時間ms
       HOLD   …文字を見せる時間ms／FADE…退場ms
     ⚠️ENDがバッジまでの時間（fireHitFxがrainMsとして使う）＝約6.9秒。
        歩き→キメの差し替えは**閃光の下で行う**（8/28設計）。素材の縮尺は実測定数で合わせて
        あるが完全一致ではないので、閃光が消えてから切り替えると乗り換えが見える */
  var HT_BASE = { WALK: 4200, STRIDE: 0.104, STEP_MIN: 180, STEP_MAX: 620, SETTLE: 300,
    CAP_LAG: 620, CAP_IN: 700, HOLD: 2400, FADE: 450 };
  /* ⚠️大きさの基準は「背丈」ではなく**手の高さ**（8/28・合成方式への作り替えで変更）。
     絵によって腕を上げる高さが違うので、背丈を揃えると**手が合わない**。手を揃えると
     別の絵から来た2人に数%の身長差が出るが、そちらのほうが自然（＝身長差のある2人に見える）。
     0.469＝4色の平均の背丈がワイプ高の約76%になる値（実測の pHY から逆算）。
     ⚠️素材加工/fx_hitouch_make.py の検算画像も同じ数字を使っている＝変えたら両方直す */
  var HT_HANDH = 0.469; // 手を合わせる高さ＝足元のラインから上へ・ワイプ高に対する比
  var HT_BOTTOM = 0.96; // 足元のライン＝ワイプ高に対する比（1.0で下端）
  var HT_CAP_Y = 0.74;  // キメ文字の高さ＝ワイプ高に対する比
  /* 文字の大きさ＝ワイプ高に対する比（幅に収まらなければ自動で縮む）。
     8/29 Naoto「もっと大きく」で 0.17→0.26。またぎのときは**それぞれのワイプの中央**に置くので
     （境目に寄せていた頃と違い）幅に余裕があり、この大きさでも収まる */
  var HT_CAP_H = 0.26;
  /* ══════════ 色ごとの素材の実測値（8/28・合成方式） ══════════
     ⚠️**素材加工/fx_hitouch_make.py が出力したものを丸ごと貼る**（手で書き換えない）。
       絵を差し替えたら再実行して貼り直す。1つでも古いとパチンの瞬間にキャラが瞬間移動する。
     w*＝歩行素材／p*＝ハイタッチのポーズ素材
       AR   …横/縦
       SX   …衣装色の重心x（幅に対する比）＝歩き→ポーズで体を横に動かさないための目印
       pHX/pHY …手の接点（幅・高さに対する比）。**ここを相手の手と重ねる**
       Face …その絵がどちらを向いているか（"r"＝右向き／"l"＝左向き）。
              左に立つ人は右向きが要る＝違えば実行時に左右反転する
     ⚠️**この表に色を1行足すと、その色を含む組み合わせが全部増える**（ペアの表は持たない）。
       CSSにも3行（w1/w2/ポーズの画像指定）を足すこと＝overlay.cssの .ht-img.c-〇〇 の並び */
  var HT_CHARS = {
    orange: { wAR: 0.5990, wSX: 0.5350, wFace: "r",
              pAR: 0.6720, pSX: 0.4981, pHX: 0.9982, pHY: 0.3645, pFace: "r" },
    green:  { wAR: 0.5320, wSX: 0.4483, wFace: "l",
              pAR: 0.6960, pSX: 0.5055, pHX: 0.0000, pHY: 0.3718, pFace: "l" },
    blue:   { wAR: 0.5920, wSX: 0.4483, wFace: "l",
              pAR: 0.6600, pSX: 0.4809, pHX: 0.0000, pHY: 0.4038, pFace: "l" },
    pink:   { wAR: 0.5730, wSX: 0.5182, wFace: "l",
              pAR: 0.6590, pSX: 0.4579, pHX: 0.9982, pHY: 0.3890, pFace: "r" },
    /* ⚠️黄・赤のポーズ値は9/2に更新＝⑩の切断xを効果線重心(674)→実測の接点シーム(655)へ
       （POSE_CUT・fx_hitouch_make.py）。旧素材は黄側に相手の手が焼き込まれ（本番で手が2重）、
       赤側は手が途中で切れていた（Naoto実見） */
    yellow: { wAR: 0.5860, wSX: 0.5028, wFace: "l",
              pAR: 0.6720, pSX: 0.4460, pHX: 0.9982, pHY: 0.3848, pFace: "r" },
    red:    { wAR: 0.5980, wSX: 0.5252, wFace: "l",
              pAR: 0.6820, pSX: 0.5415, pHX: 0.0000, pHY: 0.3857, pFace: "l" }
  };
  /* 検証ハーネス（fxlab）専用の窓口＝ラボが「ペアになれる色」を知るため。
     ⚠️**必ずHT_CHARSの宣言より後に置く**（varの巻き上げでundefinedが入る・8/28に踏んだ）。
       これが空だとラボは的中を1人ぶんしか作れず、**またぎ表示で片方のワイプが空になる**。
       本番の動作には一切関与しない（__clearHitFx と同じ立ち位置） */
  window.__HT_COLORS = HT_CHARS;
  /* キメ文字（8/28 Naoto指定→同日改定）。
     ⚠️またぎ表示では**境目の線が文字を割る**（初版は「W的中！！」を境目の真上に1本置いたので
       「中」の真ん中を枠線が通った＝Naoto指摘）。**意味の切れ目で2枚に分け、線を挟んで並べる**＝
       左のワイプに「ダブル」／右のワイプに「的中！！」。単独表示（②③④）はつなげて1本で出す。
     ⚠️左右は**席順に関係なく固定**（文字は左から読むので反転させない）。
       キメ文字は .ht-world の外に置いてある＝左右反転の対象にならない */
  var HT_CAP = "ダブル的中！！";                     // 単独表示（1つのワイプに2人）
  var HT_CAP_L = "ダブル", HT_CAP_R = "的中！！";    // またぎ表示＝左のワイプ／右のワイプ
  function htTimes() {
    var t = { STOP: HT_BASE.WALK };                    // 2人が止まる
    t.CLAP = t.STOP + HT_BASE.SETTLE;                  // パチン！＝閃光・衝撃波・揺れ・キメ絵へ差し替え
    t.CAP  = t.CLAP + HT_BASE.CAP_LAG;                 // 文字が出はじめる
    t.END  = t.CAP + HT_BASE.CAP_IN + HT_BASE.HOLD;    // 退場開始＝ここでバッジにバトンを渡す
    t.GONE = t.END + HT_BASE.FADE;
    return t;
  }

  /* ══════════ 🍻乾杯（9/11 Naoto案・ダブル的中の共演＝夜配信版） ══════════
     ハイタッチと**まったく同じ段取り・同じ尺・同じ光り方**で、違うのは素材と接点の高さだけ
     （2人が外から歩いてくる → 止まる → 一拍 → カチン！＝閃光＋衝撃波＋揺れ → キメ文字）。
     だから動きのコードもCSSも共有し、ここでは「どの絵を使うか」だけを表で差し替える（下のPAIR_FX）。
     ✅**発動条件＝9/14に付けた**：当てたレースがナイター／ミッドナイトの場なら乾杯、
       モーニング／昼ならハイタッチ（pairBandOf → pairEffectOf）。spawnPairFx側は無改造。
     ⚠️素材の実測値は**素材加工/fx_kanpai_make.py が出力したものを丸ごと貼る**（手で書き換えない）。
       値の意味はHT_CHARSと同じ。ただし接点（pHX/pHY）は**グラスがカチンと当たる1点**で、
       左右で**同じ1点を共有**している（2人が同じ1枚に描かれているため＝元絵の位置関係がそのまま
       再現され、合成後に高さズレも身長差も出ない）。pHXが1をわずかに超える／0をわずかに下回るのは
       接点が自分の枠の数px外にあるから＝正常。 */
  var KP_CHARS = {
    blue:   { wAR: 0.6620, wSX: 0.4567, wFace: "l",
              pAR: 0.7360, pSX: 0.4434, pHX: -0.0030, pHY: 0.2979, pFace: "l" },
    green:  { wAR: 0.5870, wSX: 0.4280, wFace: "l",
              pAR: 0.6970, pSX: 0.5060, pHX: 0.9992, pHY: 0.3796, pFace: "r" },
    orange: { wAR: 0.6200, wSX: 0.4201, wFace: "l",
              pAR: 0.7020, pSX: 0.5063, pHX: -0.0008, pHY: 0.3522, pFace: "l" },
    red:    { wAR: 0.6330, wSX: 0.6110, wFace: "l",
              pAR: 0.7210, pSX: 0.3566, pHX: 1.0015, pHY: 0.2946, pFace: "r" },
    pink:   { wAR: 0.6180, wSX: 0.6171, wFace: "l",
              pAR: 0.7010, pSX: 0.6574, pHX: -0.0025, pHY: 0.2856, pFace: "l" },
    yellow: { wAR: 0.6300, wSX: 0.4523, wFace: "l",
              pAR: 0.7170, pSX: 0.4858, pHX: 1.0019, pHY: 0.2976, pFace: "r" }
  };
  window.__KP_COLORS = KP_CHARS;   // 検証ハーネス（fxlab）専用の窓口＝__HT_COLORSと同じ立ち位置
  /* グラスを合わせる高さ／ワイプ高（fx_kanpai_make.py が背丈76%から逆算）。
     🔴9/14に6色化して 0.534→0.514→**0.518**（⑧を1度描き直した後の値）。
     ⚠️背丈は ph = KP_HANDH / (1 - pHY) ＝**pHYが大きい色ほど大きく描かれる**。
     🔴**未解決**：キメ絵⑧（緑×橙）だけグラスを**目の高さ**で持っている（他の4色は額＝鉢巻の高さ）。
       実測＝グラスが頭の天辺から下に 緑0.337・橙0.325／青0.242・赤0.259・桃0.259・黄0.251。
       この差でpHYが 0.35〜0.38（他は0.29）となり、**緑・橙が15%背が高く出る**。
       「身長を揃える」「グラスが合う」「足が床に着く」は**同時に2つまでしか満たせない**ので、
       画像処理では救えない＝⑧を「グラスを額の高さまで掲げた絵」に描き直すのが唯一の直し
       （素材加工/乾杯_指示文/26_緑x橙_キメ_グラス高め.txt）。 */
  var KP_HANDH = 0.518;
  /* 背丈の揃え方（9/14 Naoto指示）。
       "even"（既定）＝**全員同じ背丈**にする。緑・橙が他の4色と同じ大きさになる代わりに、
                      グラスの高さは絵なりにズレる（緑・橙のグラスが他より低い位置で合う）。
       "glass"        ＝グラスの接点の高さで正規化する元の設計。グラスは必ず合うが緑・橙が15%大きい。
     ⚠️`?kpsize=glass` を付ければ元の挙動に戻せる＝fxlabで**同じ組み合わせを見比べられる**。
     KP_PHY_REF＝「ふつうの4色（青0.2979・赤0.2946・桃0.2856・黄0.2976）の平均」。
       この4色を基準にすることで、**4色どうしの10通りではグラスがほぼ合ったまま**（差0.6%＝数px）、
       ズレるのは緑か橙が入る組み合わせだけに閉じ込められる。 */
  var KP_SIZE_MODE = params.get("kpsize") === "glass" ? "glass" : "even";
  var KP_PHY_REF = 0.2939;
  /* 色ごとの見た目の大きさ（9/14 Naoto指示・fxlabで6色を見比べて決めた値）。
     「背丈を揃える」だけだと、髪の盛りや羽根で枠の高さが違うぶん見た目の大きさが揃わない。
     赤・黄を1として、この倍率を背丈（＝歩きもポーズも）に掛ける。
     ⚠️"even" モードだけに効く（?kpsize=glass の元の設計には掛けない＝比較の基準を汚さない）。
     ⚠️絵を差し替えたら見た目が変わるので、この表も見直す */
  // 初版（桃0.97／橙1.05／青緑1.10）は「差が出すぎ」で9/14に半分に詰めた
  var KP_SIZE = { red: 1.00, yellow: 1.00, pink: 0.98, orange: 1.02, blue: 1.05, green: 1.05 };
  /* 1コマで背丈の何倍進むか（＝コマ送り間隔の逆算元・HT_BASE.STRIDEの説明を参照）。
     🔴9/12 Naoto「腕を振る回数が多くて勢いよく振っているみたい」への直し＝**絵の実測値**にした。
     0.285＝素材加工/stride_diag.py が乾杯①②の足元で測った前足と後足の重心距離（背丈比）の平均
     （黄0.255/0.308・青0.272/0.305）。旧0.104では2.7倍多くコマを送っていた＝①トークで
     1コマ192ms（4.2秒に22回）→ 526ms（8回）。⚠️絵より小さくすると慌ただしく・大きくすると滑る。
     ✅9/14に6色化して取り直した＝**平均0.284**（緑0.275/0.294・橙0.281/0.300・赤0.254/0.301・
     桃0.239/0.317）＝現行値のままでよい（差0.001）。Geminiには④を型に描かせたので歩幅も揃った */
  var KP_STRIDE = 0.285;
  /* §158（10/18 Naoto「ハイタッチの歩く（腕を振る）スピードを乾杯に合わせる」）＝乾杯と同じく**絵の実測値**に。
     0.254＝stride_diag.py が6色のハイタッチ歩行（fx_ht_<色>_w1/w2）で測った平均（緑0.206/0.223・青0.224/0.240・
     桃0.239/0.274・黄0.255/0.308・赤0.244/0.301・橙0.281/重なり）。旧 HT_BASE.STRIDE 0.104 では2.4倍多くコマを送っていた。
     乾杯（0.285）とぴったり同じ数字にしないのは、絵の歩幅より大きくすると足が滑るため（お茶FB91）。&htstride=0.104 で旧 */
  var HT_STRIDE = +(params.get("htstride") || 0.254);

  /* ══════════ ペア演出の「見た目ちがい」表 ══════════
     段取り・尺・光り方は spawnPairFx / overlay.css の .fx-ht 一式で共通。ここが持つのは
       chars … 色ごとの素材の実測値（上の2つの表）
       handh … 接点（手／グラス）を合わせる高さ・ワイプ高に対する比
       stride… 1コマで背丈の何倍進むか＝**コマ送り間隔の逆算元**（9/12・HT_BASE.STRIDEの説明を参照）
       pre   … CSSの色クラスの前置き＝`.ht-img.c-<pre><色>`（素材の出し分けはCSS側・下の⚠️参照）
       cls   … 箱に足すクラス（CSSで見た目を足したいとき用のフック）
       cap   … キメ文字。単独表示（1つのワイプに2人）／capL+capR＝またぎ表示（左のワイプ／右のワイプ）
     ⚠️演出を1つ足すときに触るのはこの表＋CSSの画像3行だけ。動きのコードは複製しない。 */
  var PAIR_FX = {
    // stride＝§158（10/18）で絵の実測値 HT_STRIDE（0.254）に。旧 HT_BASE.STRIDE（0.104）は絵の2.4倍コマを送り「腕を振りすぎ」だった
    hitouch: { chars: HT_CHARS, handh: HT_HANDH, stride: HT_STRIDE, pre: "", cls: "",
               sizeRef: null, size: null,
               cap: HT_CAP, capL: HT_CAP_L, capR: HT_CAP_R },
    // キメ文字は当面ハイタッチと同じ（きっかけが「ダブル的中」なのは同じため）。
    // 乾杯ならではの文言にするならここの3つだけ差し替える
    // sizeRef … 背丈を「この pHY の絵」として揃える（＝全員同じ背丈）。null なら色ごとのpHYで
    //           正規化＝接点の高さが揃う元の設計。ハイタッチは6色とも絵が揃っているので null のまま
    // size    … 色ごとの見た目の倍率（sizeRef と組で使う。null なら全色1）
    kanpai:  { chars: KP_CHARS, handh: KP_HANDH, stride: KP_STRIDE, pre: "kp-", cls: " v-kanpai",
               sizeRef: KP_SIZE_MODE === "even" ? KP_PHY_REF : null,
               size: KP_SIZE_MODE === "even" ? KP_SIZE : null,
               cap: HT_CAP, capL: HT_CAP_L, capR: HT_CAP_R }
  };
  /* ペア演出なら設定を、そうでなければ null を返す（＝分岐の判定にも使う・yakSkinOfと同じ流儀）。
     ⚠️`PAIR_FX[eff]` を直に見ない＝?fx=toString のような入力でObject.prototypeの中身を拾う */
  function pairFxOf(eff) {
    var v = eff && PAIR_FX[eff];
    return (v && v.chars) ? v : null;
  }

  /* サンバの尺（8/10 FB121・赤メンバー専用＝ラボsambatest.htmlの本番移植）
       ENTER…中央にドン！と登場するms（この間はコマ送り開始前）
       DANCE…サンバ（3コマ送り＋紙吹雪＋♪）のms
       KIME …キメ（腕組み①コマ固定＋ズーム＋フラッシュ＋後光＋「〇〇的中！！」）のms
              （8/10 Naoto FBで1400→2600＝文字をもうちょい長く見せる）
       OUT  …退場フェードms／BEAT…1拍ms（コマ送りは1拍の半分刻み・①→②→③→②）
     ⚠️ENDがバッジまでの時間（fireHitFxがrainMsとして使う）＝約8.4秒 */
  var SAMBA_BASE = { ENTER: 500, DANCE: 5300, KIME: 2600, OUT: 600, BEAT: 500 };
  var SAMBA_AR = 1047 / 1000; // fx_samba1..3.png の実寸比（横/縦）＝絵を差し替えたらここも直す
  function sambaTimes() {
    var t = { ENTER: SAMBA_BASE.ENTER };
    t.KIME = SAMBA_BASE.ENTER + SAMBA_BASE.DANCE; // キメ開始（文字・フラッシュ・後光）
    t.END  = t.KIME + SAMBA_BASE.KIME;            // 退場開始＝ここでバッジにバトンを渡す
    t.GONE = t.END + SAMBA_BASE.OUT;
    return t;
  }

  /* ダンスの尺（8/25 Naoto依頼・赤メンバーの2つ目＝本人がクロール腕回しで踊る）
     流れ＝①腕回しループ（12コマ＝クロールの交互回し・手のひらが進行方向・クロスステップ）を
           LOOPS周 ②タメ→振り上げ→伸び上がり（3コマ）③キメ＝天指しポーズで静止
           （ズーム＋フラッシュ＋後光はサンバのキメと同型）
       STEP …ループ1コマms（12コマ×STEP＝1周1.2秒）／LOOPS…何周回すか
       FSTEP…フィニッシュ3コマ（タメ・振り上げ・伸び上がり）の1コマms
       HOLD …キメを見せる時間ms／FADE…退場ms
     ⚠️ENDがバッジまでの時間（fireHitFxがrainMsとして使う）＝約6.1秒
     ✅8/25 Naoto承認で本番投入済み（確率はMEMBER_RATES.red＝samba50/dance50・thanksは8/29に0%＝封印中） */
  var DANCE_BASE = { STEP: 100, LOOPS: 3, FSTEP: 170, HOLD: 2000, FADE: 450 };
  var DANCE_AR = 446 / 500; // fx_dance.png の1コマ実寸比（横/縦）＝絵を差し替えたら素材加工/fx_dance_make.pyの出力で更新
  var DANCE_LOOP_N = 12;    // 4×4シートの0..11＝腕回しループ／12タメ／13振り上げ／14伸び上がり／15キメ
  function danceTimes() {
    var t = { FIN: DANCE_BASE.STEP * DANCE_LOOP_N * DANCE_BASE.LOOPS }; // ループを回り切った時刻
    t.POSE = t.FIN + DANCE_BASE.FSTEP * 3;   // キメ（天指し）が出る時刻
    t.END  = t.POSE + DANCE_BASE.HOLD;       // 退場開始＝ここでバッジにバトンを渡す
    t.GONE = t.END + DANCE_BASE.FADE;
    return t;
  }

  /* プロレス入場の尺（9/15 Naoto依頼・赤メンバーの3つ目＝先方要望「東京ドームの花道入場のような派手さ」）
     流れ＝①暗転＋レーザーが振れる＋天井スポットの筋（DARK＝この間キャラは出ない）
           ②シルエットが花道の奥から近づいてくる（WALK・左右にも上下にも揺らさず大きくなるだけ＝9/24 FB）
           ③白フラッシュ＝色つきの本体に変わり、両腕を広げたポーズがズーム＋金の札吹雪がひらひら降り続ける
             ＋回る後光＋ネックレスのきらめき（KIME）
           ④「配当の雨が降るぞ！！」がドン（KIME＋CAPGAP）⑤HOLDだけ見せて退場（OUT）
       ※9/24 FB＝タイトル「〇〇的中！！」は廃止（要らない）・暗転を0.45→1秒に
       DARK  …暗転＋レーザーだけの時間ms（幕のフェード自体はCSSの.45s）／WALK…寄ってくるms
       CAPGAP…フラッシュからキメ文字までのms／HOLD…キメを見せるms／OUT…退場ms
     ⚠️ENDがバッジまでの時間（fireHitFxがrainMsとして使う）＝約7.9秒（サンバ8.4／お茶7.56の帯） */
  var ENT_BASE = { DARK: 1000, WALK: 2600, CAPGAP: 520, HOLD: 4300, OUT: 600 };
  var ENT_AR = 842 / 1200;  // fx_ent.png の実寸比（横/縦）＝絵を差し替えたら素材加工/fx_ent_make.pyの出力で更新
  var ENT_H = 0.84;         // キャラの背丈（ワイプ高に対する比）
  var ENT_ZOOM = 1.05;      // キメのズーム倍率（足元原点）。上げるほど頭が枠の上端に近づく
  var ENT_CAP_K = 0.145;    // キメ文字の文字高（ワイプ高に対する比）
  var ENT_CAP = "配当の雨が降るぞ！！"; // キメ文字（文言はここ1か所）
  function entTimes() {
    var t = {};
    t.KIME = ENT_BASE.DARK + ENT_BASE.WALK;     // 白フラッシュ＝色つきに変わってポーズ・札吹雪の始まり
    t.CAP  = t.KIME + ENT_BASE.CAPGAP;          // 「配当の雨が降るぞ！！」
    t.END  = t.KIME + ENT_BASE.HOLD;            // 退場開始＝ここでバッジにバトンを渡す
    t.GONE = t.END + ENT_BASE.OUT;
    return t;
  }

  /* アジャストの尺（8/11 FB130・青メンバーの2つ目の演出＝Naoto案）
       流れ＝①「アジャ・・」が右から左へ流れる（最初は少なく→どんどん多く）②一通り流れたら
             本人が右からてくてく歩いてきて中央で止まる③一拍→しゃがんで溜める
             ④バッ！とダブルバイセップス＝「アジャストー！！」がドン
       RAIN   …「アジャ・・」を湧かせ続ける時間ms（湧いた文字はこの後FLYぶん流れて消える）
       AJA_N  …「アジャ・・」の総数／FLY_MIN/MAX…1枚が流れ切るms（個体差のランダム幅）
       RAINGAP…湧き終わりから歩き出しまでの間ms（流れの残りをはかせる＝「一通り流れた後」）
       WALK   …右画面外→中央までのms／STEP…歩き2コマの切替間隔ms（⚠️WALKと同率で動かす＝お茶の教訓）
       PAUSE  …中央到着（直立①）から溜めまでの一拍ms／TAME…しゃがみ溜めms
       HOLD   …キメ（④＋文字）を見せる時間ms／FADE…退場ms
     ⚠️ENDがバッジまでの時間（fireHitFxがrainMsとして使う）＝約10.3秒 */
  var ADJ_BASE = { RAIN: 3000, AJA_N: 26, FLY_MIN: 1400, FLY_MAX: 2200, RAINGAP: 800,
    WALK: 3000, STEP: 260, PAUSE: 450, TAME: 420, HOLD: 2600, FADE: 500 };
  var ADJ_AR = 693 / 1000; // fx_adj1..4.png の実寸比（横/縦）＝絵を差し替えたら素材加工/fx_adjust_make.pyを再実行
  var ADJ_KIME = "アジャストー！！";
  function adjTimes() {
    var t = { WALKIN: ADJ_BASE.RAIN + ADJ_BASE.RAINGAP };  // 歩き出し
    t.STOP = t.WALKIN + ADJ_BASE.WALK;                     // 中央到着＝直立①で一拍
    t.TAME = t.STOP + ADJ_BASE.PAUSE;                      // しゃがんで溜め始める
    t.POSE = t.TAME + ADJ_BASE.TAME;                       // バッ！＝ダブルバイセップス④＋「アジャストー！！」
    t.END  = t.POSE + ADJ_BASE.HOLD;                       // 退場開始＝ここでバッジにバトンを渡す
    t.GONE = t.END + ADJ_BASE.FADE;
    return t;
  }

  /* ピーターズ・アイの尺（8/25 Naoto案・緑メンバーの2つ目の演出）
       由来＝ピーターの口癖「これはピーターズ・アイだと、、1-2-3だな！」（接戦の着順を見抜く目）。
       流れ＝①ニコニコ(f1)登場②暗転＝シルエットで顔に寄る③閃光が左→右へピカーン＋集中線＋揺れ
             ④「ピーターズ・アイ発動！！」⑤「これは、、、」（覗き込む溜め）⑥白フラッシュ明転＝キリッ(f2)
             ⑦的中目を車番チップで「[1][2][3]だ！！」。文言は一つずつ＝次が出たら前は消える（Naoto FB）。
       IN…①がふわっと出るms／CALM…いつもの顔で見せる間／DARK…暗転にかかるms
       TENSE…暗闇の溜めms（⚠️DARKと合わせた1.6秒＝overlay.cssの.fx-peye-zoomの寄り所要と連動＝変えたら両方直す）
       TITLE_LAG…閃光→「発動！！」の間／TITLE_HOLD…発動を見せる間（切れたら「これは、、、」へ）
       MUT_HOLD…「これは、、、」で覗き込む間／COMBO_LAG…明転→車番バッジの間
       HOLD…キメを見せる間／FADE…退場ms
     ⚠️ENDがバッジまでの時間（fireHitFxがrainMsとして使う）＝約8.35秒（相撲8.3s・サンバ8.4sと同じ帯）
     ラボ原型＝検証ハーネス/peyetest.html（自己完結写し）。素材＝素材加工/fx_peye_make.py
     ⚠️「目だけ明るく」案は8/25実見→Naoto判断で撤回済み＝再提案しない */
  var PEYE_BASE = { IN: 500, CALM: 800, DARK: 700, TENSE: 900, TITLE_LAG: 200,
    TITLE_HOLD: 1300, MUT_HOLD: 1400, COMBO_LAG: 350, HOLD: 2200, FADE: 450 };
  var PEYE_AR = 688 / 1000;  // fx_peye1..2.png の実寸比（fx_peye_make.pyが出力・絵を差し替えたら再実行して貼り直す）
  var PEYE_EYE = { y: 0.4084, xc: 0.4193 }; // 目のライン／左右の目の中点（同上＝白目重心の実測。集中線・寄り・閃光の中心）
  /* 集中線を実寸で持つ上限px（8/30）。超えたぶんはCSSのscale（--lsc）で伸ばす＝spawnPeyeのコメント参照。
     ⚠️本番のワイプは①1,955px／②1,414pxで**どちらもこの下**＝本番の見た目は一切変わらない。
       下げると全画面のマスク輪郭が甘くなり、上げると塗り面積が二乗で増える（2,200²×2枚＝9.7MP） */
  var PEYE_LINES_MAX = 2200;
  /* 軽量版（fxLite＝大きい箱）でのさらに小さい上限。全画面(1920)なら本来4,992px角＝a・b2枚で49.8MP
     ＝画面24枚ぶんを塗る。1,400pxまで落とすと2枚で3.9MP＝**約1/13**。
     ⚠️本番は fxLite が立たないので常に PEYE_LINES_MAX(2200) 側＝今までと同一。
     ⚠️MAXより小さいこと自体をhosttestが見ている（逆転させると軽量版のほうが重くなる） */
  var PEYE_LINES_LITE = 1400;
  function peyeTimes() {
    var t = { DK: PEYE_BASE.IN + PEYE_BASE.CALM };        // 暗転開始＝寄り開始
    t.GLINT = t.DK + PEYE_BASE.DARK + PEYE_BASE.TENSE;    // 閃光ピカーン＋集中線＋揺れ
    t.TITLE = t.GLINT + PEYE_BASE.TITLE_LAG;              // 「ピーターズ・アイ発動！！」
    t.MUT = t.TITLE + PEYE_BASE.TITLE_HOLD;               // 「これは、、、」じわっ（＝発動消える）
    t.REVEAL = t.MUT + PEYE_BASE.MUT_HOLD;                // 白フラッシュ＝明転・キリッに切替（＝これは消える）
    t.COMBO = t.REVEAL + PEYE_BASE.COMBO_LAG;             // 車番チップ[1][2][3]＋「だ！！」
    t.END = t.COMBO + PEYE_BASE.HOLD;                     // 退場開始＝バッジにバトンを渡す
    t.GONE = t.END + PEYE_BASE.FADE;
    return t;
  }

  /* ギャル神の尺（9/1 Naoto案・青のガールズレース限定演出＝GIRLS_FX参照）
       流れ＝⓪光に包まれてスタート→光が明けて階段が見えてくる（9/1夜v5 Naoto指示）
             ①黄金の階段を**視点だけ**がどんどん駆け上がる（人物は映さない・9/1確認）
             ②頂上の光に包まれて白フラッシュ→玉座のギャル神が降臨
             ③「ギャル神」の金塊が上からゆっくり降りてくる→キメ
       OPEN_HOLD…光に包まれている間ms／OPEN_FADE…光が明けて階段が見えてくるms
                 （歩き出しは明け55%地点＝galgodTimesのCLIMB_START。「明け切ってから」だと間延び）
       CLIMB    …階段パン（下端→頂上の光へ・加速しながら寄る）ms
       FLASH_IN …白フラッシュが真っ白になるまでms（真っ白の瞬間に玉座へ差し替える）
       FLASH_OUT…白が明けるms／TITLE_LAG…降臨から金塊降下開始までの一拍ms
       DROP     …「ギャル神」が上から降り切るms（Naoto指定「ゆっくり」）
       HOLD     …キメを見せる時間ms（9/1夜v5「もうちょっと長め」＝2100→3400）／FADE…退場ms
     ⚠️ENDがバッジまでの時間（fireHitFxがrainMsとして使う）＝約9.7秒（アジャスト10.3秒の帯）
     素材＝fx_galgod_stairs/throne.jpg（素材加工/fx_galgod_make.py・元絵はOBS/ギャル神①⑥.jpg） */
  var GALGOD_BASE = { OPEN_HOLD: 350, OPEN_FADE: 900, CLIMB: 3000, FLASH_IN: 260, FLASH_OUT: 600,
    TITLE_LAG: 520, DROP: 1700, HOLD: 3400, FADE: 500 };
  var GALGOD_AR_S = 1122 / 1402; // 階段①の実寸比（横/縦）＝絵を差し替えたらfx_galgod_make.pyの出力で更新
  var GALGOD_AR_T = 1672 / 941;  // 玉座⑥の実寸比（同上）。⚠️9/1夜に②（縦長・顔アップ）→③（16:9全景）へ
                                 //   差し替え（Naoto「キメはワイプ画面を大きく使って表示」）＝ほぼ無クロップで敷ける
                                 //   ⚠️9/10にさらに③→⑥（白トーガの神様版）へ差し替え＝**寸法が同一なのでこの比は据え置き**
  var GALGOD_AR_I = 1280 / 427;  // 金塊④の切り抜き実寸比（同上）。9/1夜v7＝CSS描き→Naoto支給④へ
  var GALGOD_AR_F = 420 / 251;   // 金の羽⑤の切り抜き実寸比（同上）。9/1夜v7＝インラインSVG→支給⑤へ
  function galgodTimes() {
    var t = { OPENED: GALGOD_BASE.OPEN_HOLD };            // 光が明け始める＝階段が透けてくる
    t.CLIMB_START = t.OPENED + Math.round(GALGOD_BASE.OPEN_FADE * 0.55); // 明け55%で歩き出す
    t.FLASH = t.CLIMB_START + GALGOD_BASE.CLIMB;          // 頂上到達＝白フラッシュ開始
    t.REVEAL = t.FLASH + GALGOD_BASE.FLASH_IN;            // 真っ白の裏で玉座へ差し替え
    t.TITLE = t.REVEAL + GALGOD_BASE.TITLE_LAG;           // 「ギャル神」金塊の降下開始
    t.FEA = t.REVEAL; // 金の羽＝玉座の降臨と同時（v6着地間際→降下と同時→v7 Naoto
                      // 「インゴットが下りてくるより前から降らしていてOK」＝さらに前倒し）
    t.END = t.TITLE + GALGOD_BASE.DROP + GALGOD_BASE.HOLD; // 退場開始＝バッジにバトンを渡す
    t.GONE = t.END + GALGOD_BASE.FADE;
    return t;
  }

  /** 的中の組合せ（comboLabel "1-3-5"）→ リールに出す車番配列。
      手動追加の的中はcomboLabelを持たない＝数字を作り話にしないため空配列を返す（呼び出し側で走行に落とす） */
  function slotCombo(hit) {
    var out = [];
    String((hit && hit.comboLabel) || "").split("-").forEach(function (tk) {
      var n = parseInt(tk, 10);
      if (n >= 1 && n <= 9) out.push(n);
    });
    return (out.length >= 2 && out.length <= 3) ? out : [];
  }

  ["blue", "green", "orange", "red", "pink", "yellow"].forEach(function (k) {
    var im = new Image(); im.src = "ic_" + k + ".png"; // 先読み＝初回的中でアイコンが欠けない
  });
  (function () { var im = new Image(); im.src = "fx_coin.png"; })(); // 役物のコインも先読み（8/8 FB82）
  (function () { var im = new Image(); im.src = "fx_sumo.png"; })(); // 相撲も先読み（8/9 FB86）
  (function () { var im = new Image(); im.src = "fx_kami.png"; })(); // 神降臨も先読み（10/17）
  ["fx_tea_w1.png", "fx_tea_w2.png", "fx_tea_stand.png", "fx_tea_up.png"].forEach(function (f) {
    var im = new Image(); im.src = f;   // お茶は4コマ（8/9 FB90）＝歩き出しでコマ落ちしないよう先読み
  });
  (function () { var im = new Image(); im.src = "fx_nicha.png"; })(); // ニチャー（8/29・橙の3つ目）＝
  // ⚠️先読み必須：入れ替えはクロスフェード＝読み込みが遅れると「立ち姿が消えて空白」の瞬間ができる
  ["fx_adj1.png", "fx_adj2.png", "fx_adj3.png", "fx_adj4.png"].forEach(function (f) {
    var im = new Image(); im.src = f;   // アジャストも4コマ（8/11 FB130）＝同じく先読み
  });
  ["fx_peye1.png", "fx_peye2.png"].forEach(function (f) {
    var im = new Image(); im.src = f;   // ピーターズ・アイは2コマ（8/25）＝明転の切替でコマ落ちしないよう先読み
  });
  ["fx_pray.png", "fx_pray_shut.png",
   "fx_pray_ng.png", "fx_pray_shut_ng.png"].forEach(function (f) {   // 念仏は2枚重ね（8/9 FB88）＋眼鏡なし版（8/31）
    var im = new Image(); im.src = f;                                // ⚠️閉じ目が遅れて乗ると開き目で始まる
  });
  (function () { var im = new Image(); im.src = "fx_moro.png"; })(); // もろたで（9/1・黄の3つ目）＝
  // 登場ポップと同時に絵が要る＝先読みしないと初回だけ「吹き出しが無人に出る」
  ["fx_ori_w1.png", "fx_ori_w2.png", "fx_ori_up.png", "fx_ori_dn.png",
   "fx_ori_kime.png", "fx_ori_rock1.png", "fx_ori_rock2.png", "fx_ori_gem.png"].forEach(function (f) {
    var im = new Image(); im.src = f;  // オリハルコン8枚（9/2）＝歩行コマ落ち・岩パカッの入れ替え対策
  });
  ["fx_samba1.png", "fx_samba2.png", "fx_samba3.png"].forEach(function (f) {
    var im = new Image(); im.src = f;  // サンバは3コマ（8/10 FB121）＝初回的中でコマ落ちしないよう先読み
  });
  (function () { var im = new Image(); im.src = "fx_ent.png"; })(); // プロレス入場（9/15・赤の3つ目）＝
  // 暗転の中をシルエットで近づく＝未読込だと花道が無人になり、白フラッシュ明けに突然現れる
  try { document.fonts.load('40px "OKL Ent Cap"', ENT_CAP); } catch (e) {} // キメ文字のフォント（9/24）＝
  // @font-faceは使う瞬間まで読まない＝初回の的中で一瞬ゴシックで出る（か空白）のを防ぐ先読み
  ["fx_slotchar1.png", "fx_slotchar2.png"].forEach(function (f) {
    var im = new Image(); im.src = f;  // スロットのキャラ2ポーズ（8/10 FB122）＝入場でコマ落ちしないよう先読み
  });
  ["fx_galgod_stairs.jpg", "fx_galgod_throne.jpg",
   "fx_galgod_ingot.png", "fx_galgod_fea.png"].forEach(function (f) {
    var im = new Image(); im.src = f;  // ギャル神4枚（9/1・v7で金塊④と羽⑤を追加）＝
  });                                  // ⚠️玉座は白フラッシュの裏で差し替える＝未読込だと白明けが空白。
                                       //   金塊・羽も演出中の途中登場＝先読み必須
  /** メンバーカラー→色キー（未登録の色は個人演出なし＝アイコンも雨も出ない従来動作） */
  function memberKey(rc) { return rc && COLOR_KEY[rc.color] ? COLOR_KEY[rc.color] : ""; }
  /* ══════════ 大きい箱のときだけ落とす「軽量版」の判定（8/30）══════════
     演出を全画面に出す試作（§出し先）で、アイコン走行とピーターズ・アイが実測でカクついた。
     真因は要素数ではなく**塗る面積**＝箱が6.5倍になれば、体数を増やさなくても
     1体が2.55倍になるので総ピクセルは6.5倍のまま。そこで面積で効く部品を落とす：
       ・per要素のフィルタ（drop-shadow／blur）＝要素ごとに別パスが走る
       ・砂埃の雲＝1.5em×1.05emをscale2.2まで育てる＝いちばん塗る部品
       ・集中線のテクスチャ＝下の PEYE_LINES_LITE でさらに小さく持つ

     ⚠️閾値は**本番のワイプがどれも絶対に届かない**値にしてある（本番最大＝①トーク752×423＝318,096px。
       ②544×404＝219,776／④480×270＝129,600／⑤560×315＝176,400）。
       つまり本番の**ワイプ**の見た目は変わらない＝hosttest.js が4種すべてを検算している。
       全画面ホスト（＝万車の前奏・8/30に本番機能へ昇格）では**意図して**掛かる＝そのための軽量版。
     ⚠️ここを下げると本番のワイプにも掛かる（＝影が消える・砂埃が半分になる）。下げるなら必ずNaotoに確認。 */
  var FX_LITE_AREA = 600000;
  function fxLite(cam) {
    return (cam.clientWidth || 0) * (cam.clientHeight || 0) > FX_LITE_AREA;
  }

  /* 大きい箱（fx-proto-host）に出すときの拡大率＝ホスト面積÷そのシーンのワイプ面積の**平方根**
     （線形比）。走行の1体をこれで伸ばすと、体数80のまま見た目の密度が変わらない（「大きさで追従」・
     8/30決定）。ワイプに出すときは必ず1＝本番のワイプの見た目は不変。
     ラボ（fxlab）は __FX_SCALE で明示上書きできる（spawnRain側が先に見る・「そのまま」比較用） */
  function fxScale(cam) {
    if (!cam.classList || !cam.classList.contains("fx-proto-host")) return 1;
    var wipe = document.querySelector("#scene-" + SCENE + " .cam");
    var a = wipe ? wipe.clientWidth * wipe.clientHeight : 0;
    var m = (cam.clientWidth || 0) * (cam.clientHeight || 0);
    return a > 0 && m > 0 ? Math.sqrt(m / a) : 1;
  }

  function fxConf(key) {
    var c = MEMBER_FX[key] || {};
    return { fx: c.fx || [], count: c.count || RAIN_DEFAULT.count, size: c.size || RAIN_DEFAULT.size,
      dur: c.dur || RAIN_DEFAULT.dur, rainMs: c.rainMs || RAIN_DEFAULT.rainMs };
  }

  /* 的中者アイコンの走行（8/7 FB65→FB67で真横化）：バッジの前にその人のアイコンが右→左へ流れる前奏。
     アイコンは色キー→中立ファイル名で解決（的中者との一致は色キーで構造保証） */
  function spawnRain(cam, key) {
    var old = cam.querySelector(".hit-rain");
    if (old) old.parentNode.removeChild(old);
    var conf = fxConf(key);
    var box = document.createElement("div");
    var lite = fxLite(cam);
    box.className = ["hit-rain", "m-" + key].concat(conf.fx).join(" ") + (lite ? " lite" : "");
    var w = cam.clientWidth || 400, h = cam.clientHeight || 400;
    /* 箱を広げたときの1体の大きさ＝「大きさで追従」（8/30決定・fxScaleのコメント参照）。
       ラボ（fxlab）だけが __FX_SCALE で明示上書き（「そのまま」との見比べ用）。
       本番＝ワイプなら fxScale が1を返す＝従来どおり／万車の全画面ホストなら線形比で伸びる。
       ⚠️体数を面積比ぶん増やす案（80→521体）は8/30に実測でカクついて**廃止**（Naoto判断）。
         なお「大きさで追従なら軽い」わけではない＝**塗る面積は結局6.5倍のまま**（体数を減らしても
         1体が大きくなる）。効いているのはフィルタと雲の塗りなので、そこは lite が落とす。 */
    var scale = window.__FX_SCALE || fxScale(cam);
    // FB66：既定は数80・1体2.2〜3.2秒・群れ全体で約4.5秒（中央ゆっくりのS字＝CSS側）
    // FB67：右→左の真横走行＋砂埃。laneT＝奥行き（下のレーンほど大きく手前・前面に）
    for (var i = 0; i < conf.count; i++) {
      var run = document.createElement("span");
      run.className = "hit-runner";
      var laneT = Math.random();
      // 手前ほど大きい（砂埃は親のfont-size基準のemなので、この1か所を倍率で伸ばせば全部ついてくる）
      var size = Math.round((conf.size[0] + laneT * (conf.size[1] - conf.size[0])) * scale);
      run.style.top = Math.round(h * 0.06 + laneT * h * 0.60) + "px";
      run.style.left = "100%";
      run.style.fontSize = size + "px"; // 砂埃のサイズをキャラに連動させる基準（em）
      run.style.zIndex = String(1 + Math.round(laneT * 5));
      run.style.setProperty("--dx", -(w + 700) + "px");
      run.style.setProperty("--dur", (conf.dur[0] + Math.random() * (conf.dur[1] - conf.dur[0])).toFixed(2) + "s");
      run.style.setProperty("--dly", (Math.random() * 2.2).toFixed(2) + "s");
      var im = document.createElement("img");
      im.className = "hit-rain-ic";
      im.src = "ic_" + key + ".png";
      im.style.height = size + "px";
      run.appendChild(im);
      var d1 = document.createElement("i"); d1.className = "dust";
      run.appendChild(d1);
      // 砂埃の2枚目は lite では出さない＝**塗り面積のいちばん大きい部品**（雲は1.5em×1.05emを
      // scale2.2まで育てる＝1枚で1体ぶんの数倍）。大きい箱では1枚でも見た目の密度は足りる
      if (!lite) {
        var d2 = document.createElement("i"); d2.className = "dust d2";
        run.appendChild(d2);
      }
      box.appendChild(run);
    }
    cam.appendChild(box);
    setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, conf.rainMs + 1200);
  }

  /* 役物合体（8/8 FB82・青メンバー専用）：コイン1枚を4象限に割り、四隅から寄せて合体させる。
     この演出のメンバーはアイコン走行を出さない（fireHitFx側で分岐）＝二重演出にしない。
     skin＝""（従来）／"gold"／"rainbow"（9/4・YAK_SKIN参照）。動きと尺は3つとも同一 */
  function spawnYakumono(cam, key, skin) {
    var old = cam.querySelector(".fx-yak");
    if (old) old.parentNode.removeChild(old);
    var T = yakTimes();
    // コイン全体の大きさ＝枠に収まる範囲で縦横比を保つ（カケラ1枚はその半分）。
    // ⚠️四隅に散らした状態でも枠内に収まることが上限（合体後の大きさだけで決めると散開時に見切れる）
    var AR = 448 / 404; // fx_coin.png の実寸比
    var maxW = cam.clientWidth * .52, maxH = cam.clientHeight * .62;
    var fullW = Math.min(maxW, maxH * AR);
    var pw = Math.round(fullW / 2), ph = Math.round(fullW / AR / 2);
    var box = document.createElement("div");
    box.className = ["fx-yak", "m-" + key].join(" ") + (skin ? " " + skin : "");
    box.style.setProperty("--pw", pw + "px");
    box.style.setProperty("--ph", ph + "px");
    box.style.setProperty("--fly", (T.FLY / 1000) + "s");

    var W = cam.clientWidth || 400, H = cam.clientHeight || 400, GAP = .30;
    var defs = [ // 出発点＝枠外の四隅／待機位置＝合体位置から外へ少し離す
      { cls: "tl", ox: -W * .75, oy: -H * .85, rot: "-22deg", gx: -pw * GAP, gy: -ph * GAP },
      { cls: "tr", ox:  W * .75, oy: -H * .85, rot:  "20deg", gx:  pw * GAP, gy: -ph * GAP },
      { cls: "bl", ox: -W * .75, oy:  H * .85, rot:  "18deg", gx: -pw * GAP, gy:  ph * GAP },
      { cls: "br", ox:  W * .75, oy:  H * .85, rot: "-24deg", gx:  pw * GAP, gy:  ph * GAP },
    ];
    var pieces = defs.map(function (d) {
      var el = document.createElement("div");
      el.className = "fx-piece " + d.cls;
      el.style.setProperty("--ox", Math.round(d.ox) + "px");
      el.style.setProperty("--oy", Math.round(d.oy) + "px");
      el.style.setProperty("--rot", d.rot);
      el.style.setProperty("--gx", Math.round(d.gx) + "px");
      el.style.setProperty("--gy", Math.round(d.gy) + "px");
      box.appendChild(el);
      return el;
    });
    /* 金/虹スキンのときだけ、合体後に「1枚のコイン」全面へ被せる光の層を足す（CSS .fx-shine 参照）。
       ⚠️流れる光をカケラ側に持たせると4枚それぞれの中を走って**継ぎ目に4本の線**が見える＝
         必ず全面1枚でやる。カケラの直後に入れる＝光はコインの上／白フラッシュと衝撃波はさらに上 */
    if (skin) {
      var shine = document.createElement("div");
      shine.className = "fx-shine";
      box.appendChild(shine);
    }
    // fx-rimlight＝合体の瞬間のフチ光（8/11 FB131・Naoto「フチがもっとピカっと」）。
    // カケラの背後（haloの上）に置く＝白シルエット本体はコインに隠れ、はみ出したフチと後光だけが見える
    ["fx-halo", "fx-rimlight", "fx-boom", "fx-ring", "fx-ring r2"].forEach(function (c) {
      var e = document.createElement("div"); e.className = c;
      if (c === "fx-halo" || c === "fx-rimlight") box.insertBefore(e, pieces[0]); else box.appendChild(e);
    });
    cam.appendChild(box);

    setTimeout(function () { pieces.forEach(function (p) { p.classList.add("in"); }); }, T.IN);
    setTimeout(function () { pieces.forEach(function (p) { p.classList.add("shake"); }); }, T.SHAKE);
    setTimeout(function () {
      pieces.forEach(function (p) { p.classList.remove("shake"); p.classList.add("lock"); });
      box.classList.add("boom");
    }, T.LOCK);
    setTimeout(function () { box.classList.remove("boom"); box.classList.add("glow"); }, T.GLOW);
    setTimeout(function () { box.classList.add("out"); }, T.END);
    setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, T.GONE);
  }

  /* スロット（8/8 FB83・ピンクメンバー専用）：当たり目の車番を1つずつリールに割り当て、
     左から順に「クルクル→減速→ドン」で停める。全部揃ったら箱ごとピカピカ光ってバッジへ。
     このメンバーはアイコン走行を出さない（fireHitFx側で分岐）＝二重演出にしない。
     ⚠️寸法はここでpx計算して固定する＝回っている間と停まった後で見た目が変わらない
       （幅autoのflex縮みに任せると、✨の出入りやコマ数でリール幅が動く。試作版の違和感の正体） */
  function spawnSlot(cam, key, hit, combo) {
    var old = cam.querySelector(".fx-slot");
    if (old) old.parentNode.removeChild(old);
    var oldC = cam.querySelector(".fx-schar");
    if (oldC) oldC.parentNode.removeChild(oldC);
    var n = combo.length;
    var T = slotTimes(n);
    var cw = cam.clientWidth || 400, ch = cam.clientHeight || 300;
    var RAD = Math.PI / 180;
    // 箱幅＝cell*n ＋ すき間(cell*.14)*(n-1) ＋ 内余白(cell*.18)*2
    var wUnit = n + 0.14 * (n - 1) + 0.36;
    /* キャラの幾何（8/10 FB122・8/10 FB123で右側へ移設）＝すべて「拳＝レバーの玉」から逆算する：
         レバーは右側面（既定＝静止−10°で筐体側へ傾く）→玉の静止位置(knob)を計算
         →キャラは「②の拳（絵を左右反転して使う＝x比率 1-SCHAR_FX）が玉に重なる」大きさに置き、
         立ち位置はそこから SCHAR_DY だけ下げる（FB123・拳と玉の完全一致は不要＝Naoto了承）。
       キャラの胴体は筐体の右に立ち、腕側は筐体の背面(z順で下)に隠れる＝リールの出目は隠れない */
    var boxHu = 1.36;                                                  // 箱高（cell単位・cell+pad×2）
    var knobYu = 0.54 * boxHu - Math.cos(10 * RAD) * 0.75 - 0.036;     // 玉中心y（箱上端基準・少し上に出る）
    var knobXu = 0.15 - Math.sin(10 * RAD) * 0.75;                     // 玉中心x（箱右端基準・ほぼ右上角）
    var fxm = 1 - SCHAR_FX;                                            // 反転後の拳x比率（画像左端基準）
    var charHu = (boxHu - knobYu) / (1 - SCHAR_FY);                    // 拳の高さ＝玉・足元＝箱の底（下げる前）
    var charWu = charHu * SCHAR_AR;
    var overUnit = knobXu + SCHAR_FX * charWu;                         // 筐体右への張り出し幅（cell単位）
    var cell = Math.floor(Math.min((cw * 0.88) / (wUnit + overUnit), (ch * 0.80) / (charHu + SCHAR_DY)));
    if (cell < 24) cell = 24;
    var gap = Math.round(cell * 0.14), pad = Math.round(cell * 0.18);
    var box = document.createElement("div");
    box.className = ["fx-slot", "m-" + key].join(" ") + (hit && hit.manche ? " manche" : "");
    box.style.setProperty("--cell", cell + "px");
    box.style.setProperty("--gap", gap + "px");
    box.style.setProperty("--pad", pad + "px");
    box.style.setProperty("--lvms", (SLOT_BASE.LEVER / 1000) + "s");
    var bw = cell * n + gap * (n - 1) + pad * 2;
    var bh = cell + pad * 2;
    box.style.width = bw + "px";
    // キャラの張り出しぶん筐体を左へ寄せる＝「キャラ＋筐体」で見た目の中心を取る（FB122・FB123で右→左に反転）
    var over = Math.round(overUnit * cell);
    box.style.marginLeft = -Math.round(over / 2) + "px";
    ["s1", "s2", "s3", "s4"].forEach(function (c) { // ✨は絶対配置＝レイアウトに参加しない
      var sp = document.createElement("span");
      sp.className = "fx-spark " + c; sp.textContent = "✨";
      box.appendChild(sp);
    });
    var base = document.createElement("div"); base.className = "fx-lever-base";
    var lever = document.createElement("div"); lever.className = "fx-lever";
    lever.innerHTML = '<i class="fx-rod"></i><i class="fx-knob"></i>';
    box.appendChild(base); box.appendChild(lever);
    var reels = combo.map(function (num) { return buildSlotReel(box, num, cell); });
    cam.appendChild(box);
    // キャラ本体（camに絶対配置・z＝筐体より下＝重なった腕側は筐体の裏に隠れる）
    var charH = Math.round((bh - knobYu * cell) / (1 - SCHAR_FY));
    var charW = Math.round(charH * SCHAR_AR);
    var boxAbsL = Math.round((cw - bw) / 2 - over / 2);
    var boxAbsT = Math.round((ch - bh) / 2);
    var charAbsL = Math.round(boxAbsL + bw + knobXu * cell - fxm * charW);
    var charAbsT = Math.round(boxAbsT + bh - charH + SCHAR_DY * cell);         // FB123＝立ち位置を下げる
    var schar = document.createElement("div");
    schar.className = "fx-schar";
    schar.style.left = charAbsL + "px";
    schar.style.top = charAbsT + "px";
    schar.style.width = charW + "px";
    schar.style.height = charH + "px";
    schar.style.setProperty("--hx", (cw - charAbsL + 30) + "px");              // 右画面外からの距離
    schar.style.setProperty("--hop", (SLOT_BASE.HOP / 1000) + "s");
    schar.style.setProperty("--hopstep", (SLOT_BASE.HOPSTEP / 1000) + "s");
    schar.style.setProperty("--hopd", (SLOT_BASE.WAIT / 1000) + "s");          // 筐体を見せる間だけ待つ
    schar.style.setProperty("--tame", (SLOT_BASE.TAME / 1000) + "s");          // しゃがみ込みの尺
    schar.innerHTML = '<div class="fx-schar-run"><div class="fx-schar-body">' +
      '<i class="fx-schar-img p1 on"></i><i class="fx-schar-img p2"></i></div></div>';
    cam.appendChild(schar);
    runSlotReels(reels, T, cell);
    setTimeout(function () {  // 到着＝ぴょんぴょん停止（①のまま一拍おく）
      schar.classList.add("arrive");
    }, T.ARRIVE);
    setTimeout(function () {  // しゃがんで溜める
      schar.classList.add("tame");
    }, T.TAME);
    setTimeout(function () {  // バッと立ち上がる＝手上げ②へ切替・その手でレバーを引く
      schar.classList.remove("tame");
      schar.classList.add("up");
      var i1 = schar.querySelector(".p1"), i2 = schar.querySelector(".p2");
      if (i1) i1.classList.remove("on");
      if (i2) i2.classList.add("on");
      lever.classList.add("pull");
    }, T.PULL);
    setTimeout(function () { lever.classList.remove("pull"); lever.classList.add("back"); }, T.SPIN);
    setTimeout(function () { box.classList.add("pika"); }, T.PIKA);
    setTimeout(function () { box.classList.add("out"); schar.classList.add("out"); }, T.END);
    setTimeout(function () {
      if (box.parentNode) box.parentNode.removeChild(box);
      if (schar.parentNode) schar.parentNode.removeChild(schar);
    }, T.GONE);
  }
  /** リール1本＝1〜9をシャッフルした9コマを2周ぶん並べたもの（2周ぶん描くと継ぎ目なくループできる） */
  function buildSlotReel(box, target, cell) {
    var el = document.createElement("div"); el.className = "fx-reel";
    var strip = document.createElement("div"); strip.className = "fx-strip";
    var seq = [1, 2, 3, 4, 5, 6, 7, 8, 9];
    for (var i = seq.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1)), tmp = seq[i]; seq[i] = seq[j]; seq[j] = tmp;
    }
    for (var k = 0; k < seq.length * 2; k++) {
      var num = seq[k % seq.length];
      var c = document.createElement("div"); c.className = "fx-cell";
      c.innerHTML = '<i class="car c' + num + '">' + num + "</i>";
      strip.appendChild(c);
    }
    el.appendChild(strip);
    var fl = document.createElement("div"); fl.className = "fx-flash"; el.appendChild(fl);
    box.appendChild(el);
    return { el: el, strip: strip, target: seq.indexOf(target) * cell };
  }
  /** 回転の駆動（requestAnimationFrame 1本で3リールぶん）。
      前半＝等速（クルクル）／後半DECEL＝easeOutQuadで減速し、当たり目にピタリで着地。
      位置は「1周ぶんで折り返す」剰余で持つので、何秒回してもコマは尽きない。
      ⚠️減速の距離distは「1周ぶんの端数＋必要なら1周」＝等速の速さと減速開始の速さが極端にズレない値を選ぶ
        （でないと減速の頭で急に速くなったり失速したりして見える）
      ⚠️位置は「経過時刻から毎回計算し直す」＝コマ送りの積み上げにしない。
         OBSの裏に回ったソースやヘッドレスではrAFが1枚も来ないことがあり（実測で確認）、
         積み上げ方式だと回転が途中で凍って当たり目に着かない。
         同じ理由で「ドン」と最終位置の固定はsetTimeout側で必ず打つ＝rAFはあくまで滑らかさの担当 */
  function runSlotReels(reels, T, cell) {
    var loopH = SLOT_LOOP * cell;
    var v = cell / SLOT_BASE.CELL_MS;          // 等速の速さ（px/ms）
    var ideal = v * SLOT_BASE.DECEL / 2;       // easeOutQuadで速度が繋がる理想の減速距離
    var nowMs = function () {
      return (window.performance && performance.now) ? performance.now() : Date.now();
    };
    reels.forEach(function (r, i) {
      r.stopAt = T.STOPS[i] - T.SPIN;  // 「回り出してから」の相対ms（レバーを引く間は止まっている）
      r.decelAt = Math.max(0, r.stopAt - SLOT_BASE.DECEL);
      r.decelLen = r.stopAt - r.decelAt;
      r.base = v * r.decelAt;
      var need = ((r.target - r.base) % loopH + loopH) % loopH; // 当たり目まであと何px
      r.dist = need + loopH * Math.max(0, Math.round((ideal - need) / loopH));
      r.done = false;
    });
    var last = reels[reels.length - 1].stopAt;
    var t0 = nowMs() + T.SPIN;         // 回転開始の時刻
    function place(r, t) {
      var off;
      if (t < r.decelAt) off = v * t;
      else if (t < r.stopAt) {
        var p = (t - r.decelAt) / r.decelLen;
        off = r.base + r.dist * (1 - (1 - p) * (1 - p)); // easeOutQuad
      } else {
        off = r.base + r.dist;                           // ＝当たり目（剰余で一致する）
      }
      r.strip.style.transform = "translateY(-" + (off % loopH).toFixed(1) + "px)";
    }
    reels.forEach(function (r) {
      place(r, 0); // レバーを引き終わるまでは止まったまま見せる
      setTimeout(function () { // ドン！＝停止の跳ね＋白フラッシュ。位置もここで確実に当たり目へ
        r.done = true;
        place(r, r.stopAt);
        r.el.classList.add("don");
      }, T.SPIN + r.stopAt);
    });
    function frame() {
      var t = nowMs() - t0;
      if (t >= 0) reels.forEach(function (r) { if (!r.done) place(r, t); });
      if (t < last + 40 && document.body.contains(reels[0].el)) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  /* 相撲（8/9 FB86・緑メンバー専用）：奥から張り手で迫る→カメラを通り過ぎる→「ごっちゃんです！！」がどどん！
     このメンバーはアイコン走行を出さない（fireHitFx側で分岐）＝二重演出にしない */
  function spawnSumo(cam, key, hit) {
    var old = cam.querySelector(".fx-sumo");
    if (old) old.parentNode.removeChild(old);
    var T = sumoTimes();
    var cw = cam.clientWidth || 400, ch = cam.clientHeight || 300;
    var lite = fxLite(cam);   // 全画面ホスト＝通過倍率とテクスチャを抑える（overlay.cssの.fx-sumo.lite参照）
    // 手前まで来たとき（scale 1）＝枠の縦を少しはみ出す大きさ＝「デカい」印象を作る
    var sh = Math.round(ch * 1.12), sw = Math.round(sh * SUMO_AR);
    var box = document.createElement("div");
    box.className = ["fx-sumo", "m-" + key].join(" ") + (lite ? " lite" : "");
    box.style.setProperty("--sw", sw + "px");
    box.style.setProperty("--sh", sh + "px");
    /* どどんの集中線＝peyeの集中線と同じ理屈でテクスチャに上限（liteのみ・全画面だと3072px角
       ＝9.4MPをdodonの瞬間に初描画していた）。maskで内側が抜けたドーナツなので、
       多少小さくても文字の後光としての役は変わらない */
    var burst = Math.round(Math.max(cw, ch) * 1.6);
    if (lite) burst = Math.min(burst, 2200);
    box.style.setProperty("--burst", burst + "px");
    /* 群れ（8/9 FB87）：先頭は中央・ど真ん中を通す。以降は左右交互に振り分けて
       だんだん外側＆小さめ（＝奥のレーン）にする。横位置はscaleの内側で効くので
       奥では中央の一点に集まり、近づくにつれて扇状に広がる */
    for (var i = 0; i < SUMO_BASE.COUNT; i++) {
      var run = document.createElement("div");
      run.className = "fx-sumo-run" + (i === 0 ? " lead charge" : " charge");
      var lane = Math.ceil(i / 2);                                   // 0,1,1,2,2,3,3…＝中央からの遠さ
      var side = (i % 2) ? 1 : -1;
      var s = i === 0 ? 1.06 : Math.max(0.5, 1.02 - lane * 0.075 + (Math.random() - .5) * .08);
      var dx = side * (lane * cw * 0.30 + (Math.random() - .5) * cw * 0.10) / s; // 手前での実距離をsで割り戻す
      var dy = (Math.random() - .5) * ch * 0.22 / s;
      run.style.setProperty("--s", s.toFixed(3));
      run.style.setProperty("--dx", Math.round(dx) + "px");
      run.style.setProperty("--dy", Math.round(dy) + "px");
      run.style.setProperty("--t", (SUMO_BASE.CHARGE / 1000) + "s");
      run.style.setProperty("--d", (i * SUMO_BASE.STAGGER / 1000) + "s");
      run.style.setProperty("--slap", (0.38 + Math.random() * 0.12).toFixed(2) + "s"); // 張り手の速さを個体差に
      run.style.zIndex = String(1 + Math.round(s * 10));             // 大きい＝手前
      // 張り手の白い衝撃は手前の数体だけ（15体ぶん光らせるとチカチカしすぎ＆重い）
      run.innerHTML = '<i class="fx-sumo-img"></i>' +
        (s >= 0.9 ? '<i class="fx-slap s-l"></i><i class="fx-slap s-r"></i>' : "");
      box.appendChild(run);
    }
    var flash = document.createElement("div"); flash.className = "fx-sumo-flash";
    var burst = document.createElement("div"); burst.className = "fx-gotchan-burst";
    var text = document.createElement("div"); text.className = "fx-gotchan";
    text.innerHTML = "<span>ごっちゃんです！！</span>";
    box.appendChild(flash); box.appendChild(burst); box.appendChild(text);
    cam.appendChild(box);
    fitGotchan(text.firstChild, cw);

    setTimeout(function () { box.classList.add("boom"); }, T.BOOM);
    // 揺れは最後まで見せてから外す（途中で外すと揺れが切れて跳ねる）。文字とは別要素なので重なってよい
    setTimeout(function () { box.classList.remove("boom"); }, T.BOOM + 420);
    setTimeout(function () { box.classList.add("dodon"); }, T.DODON);
    setTimeout(function () { box.classList.add("dodon2"); }, T.DODON2);
    setTimeout(function () { box.classList.add("out"); }, T.END);
    setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, T.GONE);
  }
  /** 「ごっちゃんです！！」の字を枠いっぱいに（はみ出す時だけ段階縮小＝的中バッジと同じ手法）。
      ⚠️2発目で1.22倍まで膨らむので、その分を見込んだ幅で判定する */
  function fitGotchan(span, camW) {
    var avail = camW * 0.94 / 1.24;
    if (avail <= 0) return;
    var fs = Math.round(camW * 0.115);
    span.style.fontSize = fs + "px";
    var guard = 0;
    while (span.scrollWidth > avail && fs > 14 && guard < 40) {
      fs -= 2; span.style.fontSize = fs + "px"; guard++;
    }
    span.parentNode.style.setProperty("--gfs", fs + "px");
  }

  /* 念仏（8/9 FB88・黄メンバー専用）：合掌して祈る→プルプル震えが増していく（同時に顔へ寄る）→
     カッと見開いて目がピカッ＋金の後光。このメンバーはアイコン走行を出さない（fireHitFx側で分岐）。
     ⚠️見開きは「閉じ目レイヤー(fx_pray_shut.png)を消す」だけ＝元絵の開き目がそのまま出る。
        絵を差し替えているわけではないので、2枚がズレる余地が構造的にない */
  /* ⚠️ng=true（8/31）＝眼鏡なしバージョン（pray_ng）。ニチャー（spawnTeaのvariant）と同じ
       「同じ関数の分岐」方式＝絵の差し替え（CSSの .fx-pray.ng）だけで、尺・動き・目の閃光は共通。
       素材＝fx_pray_ng.png / fx_pray_shut_ng.png（作り方＝素材加工/fx_pray_ng_make.py・
       目の座標は現行絵と1%未満の一致＝--eye-*系のCSS変数を共有できる） */
  function spawnPray(cam, key, ng) {
    var old = cam.querySelector(".fx-pray");
    if (old) old.parentNode.removeChild(old);
    var T = prayTimes();
    var ch = cam.clientHeight || 300;
    // 全身が枠に収まる大きさで登場し、寄りで顔が枠いっぱいになる
    var ph = Math.round(ch * 0.92), pw = Math.round(ph * PRAY_AR);
    var box = document.createElement("div");
    box.className = ["fx-pray", "m-" + key].concat(ng ? ["ng"] : []).join(" ");
    box.style.setProperty("--pw", pw + "px");
    box.style.setProperty("--ph", ph + "px");
    box.style.setProperty("--z", String(PRAY_ZOOM));
    box.style.setProperty("--zdur", (PRAY_BASE.SHAKE / 1000) + "s"); // 震えている間ずっと寄り続ける
    box.innerHTML =
      '<div class="fx-pray-run in">' +
        '<i class="fx-pray-halo"></i><i class="fx-pray-aura"></i>' +
        '<div class="fx-pray-body pray"><div class="fx-pray-pose">' +
          '<i class="fx-pray-art"></i><i class="fx-pray-lid"></i>' +
          '<i class="fx-pray-beam e-l"></i><i class="fx-pray-beam e-r"></i>' +
          '<i class="fx-pray-eye e-l"></i><i class="fx-pray-eye e-r"></i>' +
          // 白い核＝広がる輪が消えたあとも目に残る光（8/9 FB89）
          '<i class="fx-pray-eye core e-l"></i><i class="fx-pray-eye core e-r"></i>' +
        '</div></div>' +
      '</div><div class="fx-pray-flash"></div>';
    cam.appendChild(box);
    var run = box.querySelector(".fx-pray-run");
    var body = box.querySelector(".fx-pray-body");
    // 震えの段階＝bodyのクラスを差し替えるだけ（キーフレームは1本・変数だけ読み直される）。
    // 箱にも同じ段階を付ける＝気（オーラ）の濃さがCSS側で連動する
    function stage(n) {
      body.className = "fx-pray-body shake s" + n;
      box.classList.remove("s1", "s2", "s3", "s4");
      box.classList.add("s" + n);
    }
    setTimeout(function () { stage(1); run.classList.add("zoom"); }, T.SHAKE);
    setTimeout(function () { stage(2); }, T.S2);
    setTimeout(function () { stage(3); }, T.S3);
    setTimeout(function () { stage(4); }, T.S4);
    // 溜めに入ったら震えを完全停止（8/9 FB89・Naoto指示「光る瞬間は震えなし」）。
    // shakeを外し still で90msかけて中心へ収める（--a/--r を読むので s4 は残す）
    setTimeout(function () {
      body.className = "fx-pray-body s4 still";
      box.classList.add("squeeze");
    }, T.SQUEEZE);
    setTimeout(function () { box.classList.add("open"); }, T.OPEN);
    setTimeout(function () { box.classList.add("halo"); }, T.HALO);
    setTimeout(function () { box.classList.add("out"); }, T.END);
    setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, T.GONE);
  }

  /* もろたで（9/1 Naoto案・黄の3つ目）：キャラ（もろたで①.jpgの右の1体＝素材加工/fx_moro_make.py）が
     右下にドンとポップイン → キャラの右上に吹き出し①「このレース、」→ 一拍おいて
     キャラの左に吹き出し②「もろたで〇〇!!!」（①は消さず両方残す＝漫画のコマ）。
     〇〇＝**その日の相方（もう片方の席）の名簿の名前**＝人名をコードに書かない方針の維持
     （サンバのキメ文字と同じ考え方・色の割当を変えても自動で追従）。一人配信＝「もろたで!!!」だけ。
     ⚠️素材は上・右・下が見切れた絵（元絵がそう）＝キャラは枠の右下に**少しはみ出して**置き、
        切れた縁を枠の外に隠す（縮めて中に置くと頭とワイプの間に「平らな切り口」が見える） */
  function spawnMorotade(cam, key, rc) {
    var old = cam.querySelector(".fx-moro");
    if (old) old.parentNode.removeChild(old);
    var T = moroTimes();
    var cw = cam.clientWidth || 400, ch = cam.clientHeight || 300;
    var mh = Math.round(ch * 1.06), mw = Math.round(mh * MORO_AR);
    /* 相方＝もう片方の席の名簿名。的中したrcと**名前が違う方**の席を採る
       （席オブジェクトの同一性に頼らない＝?fx=強制やラボでrcが席と別物でも安全）。
       片席しか埋まっていない日（一人配信）＝相方なし＝「もろたで!!!」だけ */
    var seats = seatMap(), mate = "";
    if (seats.a && seats.b) {
      var myName = rc && rc.name;
      var other = (seats.a.name === myName) ? seats.b
        : (seats.b.name === myName) ? seats.a
        : (memberKey(seats.a) !== key ? seats.a : seats.b);
      if (other && other.name && other.name !== myName) mate = String(other.name);
    }
    var box = document.createElement("div");
    box.className = "fx-moro m-" + key;
    box.style.setProperty("--mw", mw + "px");
    box.style.setProperty("--mh", mh + "px");
    box.innerHTML =
      '<div class="fx-moro-body"><i class="fx-moro-art"></i></div>' +
      '<div class="fx-moro-b b1"><span>このレース、</span></div>' +
      '<div class="fx-moro-b b2"><span></span>' + (mate ? "<span></span>" : "") + "</div>";
    var b2 = box.querySelectorAll(".fx-moro-b.b2 span");
    // 相方あり＝2行（「もろたで」＋「〇〇!!!」）で名前を大きく見せる／一人配信＝1行
    b2[0].textContent = mate ? "もろたで" : "もろたで!!!";
    if (mate) b2[1].textContent = mate + "!!!";
    cam.appendChild(box);
    fitMoroCap(box.querySelector(".fx-moro-b.b1"), cw * 0.36, ch * 0.105);
    // ②の幅＝キャラの左端までの空き幅から逆算（固定%だと狭いワイプで白い吹き出しが顔に掛かる）。
    // はみ出し先が暗い法衣・耳の縁に少し乗るのは漫画の重なりとして許容（目には掛からない）。
    // 9/2 Naoto FB「もろたでの吹き出しをもうちょっと大きく」＝基準0.145→0.175・下限0.30→0.34。
    // 名前が長くてもfitMoroCapのwhileが幅に収まるまで縮める＝最長のピーター(4文字)でもはみ出さない
    fitMoroCap(box.querySelector(".fx-moro-b.b2"), Math.max(cw * 0.34, cw * 0.99 - mw), ch * 0.175);
    setTimeout(function () { box.classList.add("pop"); }, T.IN);
    setTimeout(function () { box.classList.add("talk1"); }, T.B1);
    setTimeout(function () { box.classList.add("talk2"); }, T.B2);
    setTimeout(function () { box.classList.add("out"); }, T.END);
    setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, T.GONE);
  }

  /* 神降臨（10/17 Naoto案・ピンクのラッキーナンバー限定）：
     真っ白にピカッ（長め）→ 明けると後光・虹の輪・金の光の粒 → 白装束のキャラが上からゆっくり降りてくる →
     当たった数字だけを 1着＝左上・2着＝右の真ん中・3着＝左下 に1つずつじわっと浮かべる
     （白い明朝に数字ごとの色の光＝動画のテロップ「4_1457の数字2」・1白・4水色・5金・7橙）→
     全部出たら下に明朝の台詞（KAMI_LINES）→ バッジへ。
     絵（fx_kami.png）＝Naoto が Gemini で起こした白装束・両手を広げるポーズ（10/17）を
     素材加工/fx_kami_make.py（isnet-anime で切り抜き）で作る。差し替えたら KAMI_AR も貼り直す */
  var KAMI_NUM_POS = ["p1", "p2", "p3"]; // 着順→置き場所（p1＝左上・p2＝右の真ん中・p3＝左下）
  var KAMI_AR = 891 / 1000; // fx_kami.png の実寸比（横/縦）＝fx_kami_make.py の出力
  function spawnKami(cam, key, hit, combo) {
    var old = cam.querySelector(".fx-kami");
    if (old) old.parentNode.removeChild(old);
    var T = kamiTimes(combo.length);
    var cw = cam.clientWidth || 400, ch = cam.clientHeight || 300;
    // window.__KAMI_LINE＝確認用に台詞を番号（0〜3）で固定（ラボ・撮影だけ。本番は的中IDで決まる）
    var li = window.__KAMI_LINE != null ? +window.__KAMI_LINE
      : fxHash(String((hit && hit.id) || Math.random()) + "|kami") % KAMI_LINES.length;
    var lines = KAMI_LINES[li] || KAMI_LINES[0];
    var box = document.createElement("div");
    box.className = "fx-kami m-" + key;
    box.style.setProperty("--kh", Math.round(ch * 0.84) + "px");
    box.style.setProperty("--kw", Math.round(ch * 0.84 * KAMI_AR) + "px");
    box.style.setProperty("--knum", Math.round(ch * 0.30) + "px");
    box.style.setProperty("--kring", Math.round(ch * 0.78) + "px");
    // 尺をCSSへ（アニメの長さをJSの定数と1か所でそろえる）
    box.style.setProperty("--kflash", (KAMI_BASE.FLASH_HOLD + KAMI_BASE.FLASH_FADE) / 1000 + "s");
    box.style.setProperty("--kfhold", KAMI_BASE.FLASH_HOLD / 1000 + "s");
    box.style.setProperty("--kdesc", KAMI_BASE.DESCEND / 1000 + "s");
    box.style.setProperty("--knumin", KAMI_BASE.NUM_IN / 1000 + "s");
    var html = '<i class="fx-kami-veil"></i><i class="fx-kami-rays"></i><i class="fx-kami-ring"></i>' +
      '<div class="fx-kami-sparks">';
    for (var i = 0; i < 26; i++) {
      html += '<i style="left:' + (Math.random() * 100).toFixed(1) + '%;top:' + (8 + Math.random() * 84).toFixed(1) +
        '%;--d:' + (Math.random() * 2.4).toFixed(2) + 's;--s:' + (0.5 + Math.random() * 0.9).toFixed(2) + '"></i>';
    }
    // 絵はCSSの background（url はCSSファイル基準＝ラボ等どのページから読んでも同じ所を指す・ほかの演出と同じ流儀）
    html += '</div><div class="fx-kami-body"><i class="fx-kami-art"></i></div>';
    // 当たった数字だけ・着順の場所に置く（2車単なら左上と右の真ん中の2つ）
    combo.forEach(function (n, i) {
      html += '<span class="fx-kami-num n' + n + ' ' + KAMI_NUM_POS[i] + '">' + n + '</span>';
    });
    html += '<div class="fx-kami-line">' + lines.map(function (s) { return "<span>" + s + "</span>"; }).join("<br>") + '</div>' +
      '<i class="fx-kami-flash"></i>';
    box.innerHTML = html;
    cam.appendChild(box);
    fitKamiLine(box.querySelector(".fx-kami-line"), cw, ch);
    setTimeout(function () { box.classList.add("veil"); }, 30);           // ピカッ（白）＋その下で後光の画面を用意
    setTimeout(function () { box.classList.add("glow"); }, KAMI_BASE.FLASH_HOLD); // 明け始め＝後光・虹の輪・粒
    setTimeout(function () { box.classList.add("drop"); }, T.DROP);
    // 1着→2着→3着の順にじわっと浮かべる
    var nums = box.querySelectorAll(".fx-kami-num");
    Array.prototype.forEach.call(nums, function (el, i) {
      setTimeout(function () { el.classList.add("lit"); }, T.NUM0 + i * KAMI_BASE.NUM);
    });
    setTimeout(function () { box.classList.add("line"); }, T.LINE);
    setTimeout(function () { box.classList.add("out"); }, T.END);
    setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, T.GONE);
  }
  /** 台詞の字を枠に合わせる＝各行を幅いっぱい（上限＝ワイプ高の14%）・はみ出す時だけ段階縮小 */
  function fitKamiLine(el, cw, ch) {
    var fs = Math.round(ch * 0.14), avail = cw * 0.92, guard = 0;
    el.style.fontSize = fs + "px";
    var widest = function () {
      var w = 0;
      Array.prototype.forEach.call(el.querySelectorAll("span"), function (s) { w = Math.max(w, s.scrollWidth); });
      return w;
    };
    while (widest() > avail && fs > 14 && guard < 60) { fs -= 2; el.style.fontSize = fs + "px"; guard++; }
  }
  /** 吹き出しの文字を幅に収める（fitTeaCapと同じ手法・複数行は一番長い行で判定） */
  function fitMoroCap(bubble, availW, baseFs) {
    if (!bubble || availW <= 0) return;
    var spans = bubble.querySelectorAll("span");
    var fs = Math.round(baseFs), guard = 0;
    bubble.style.setProperty("--bfs", fs + "px");
    function wide() {
      var w = 0;
      for (var i = 0; i < spans.length; i++) w = Math.max(w, spans[i].scrollWidth);
      return w;
    }
    while (wide() > availW && fs > 12 && guard < 40) {
      fs -= 2; bubble.style.setProperty("--bfs", fs + "px"); guard++;
    }
  }

  /* オリハルコンレース（9/2 Y依頼・橙の**低倍率限定**演出）：LOWODDS_MAX未満の的中＝カチカチの固いレース。
     ちびキャラ（Naoto支給シート→素材加工/fx_ori_make.py）がツルハシを担いで左から歩いてくる →
     岩の前で振りかぶり「カチッ！」×2＋「カチーン！」の大振り → 岩がパカッと割れて
     オリハルコン鉱石＋**金属化した当たり目チップ**が飛び出す → キメポーズ＋金属光沢タイトル。
     発動はMEMBER_RATESでなく LOWODDS_FX（100%・pickEffect参照）。
     ⚠️当たり目チップ＝slotComboが取れた時だけ（手動追加等は鉱石だけ＝数字の作り話をしない・スロットと同じ）
     ⚠️体の見た目の大きさ＝**枠の高さをフェーズごとに変えて**揃える（歩き枠は体がほぼ全高だが、
        振り・キメ枠はツルハシが頭上に伸びる分だけ枠が高い＝同じ高さで置くと体が縮んで見える）。
        横は各フェーズの「体の重心x比」（ORI_CX_*）でアンカーに合わせる＝入れ替えで体が跳ばない */
  function spawnOri(cam, key, hit) {
    var old = cam.querySelector(".fx-ori");
    if (old) old.parentNode.removeChild(old);
    var T = oriTimes();
    var cw = cam.clientWidth || 400, ch = cam.clientHeight || 300;
    var wh = Math.round(ch * 0.56), ww = Math.round(wh * ORI_AR_W);
    var sh = Math.round(ch * 0.62), sw = Math.round(sh * ORI_AR_S);
    // 9/6＝キメ枠は足元まで入って縦に6%伸びた（旧0.60）→体の見た目を振り枠と同じ高さに保つため0.64
    var kh = Math.round(ch * 0.64), kw = Math.round(kh * ORI_AR_K);
    var rh = Math.round(ch * 0.32), rw = Math.round(rh * ORI_AR_R);
    var gh = Math.round(ch * 0.395), gw = Math.round(gh * ORI_AR_G); // 9/6 結晶の先端まで入って4%伸びた分（旧0.38）
    var rockL = Math.round((cw - rw) / 2);        // 岩＝中央（9/2 Naoto FB・初版は右寄り）
    /* 9/6＝共通枠の幅は「割れた後」（rock2＝左右に開く）で決まり、割れる前の岩は枠の内側
       （左端比ORI_R1_L・幅比ORI_R1_W）に収まる。打点と体の立ち位置は**割れる前の岩の実体**で決める
       （枠比のままだと枠が広がった分だけ左へズレる） */
    var r1L = rockL + rw * ORI_R1_L, r1W = rw * ORI_R1_W;
    /* 体のアンカーx＝**振り下ろしのツルハシ先端が岩の左肩（左から30%）に当たる**逆算位置。
       振り枠の右端≒ツルハシ先端なので、先端までの距離＝sw×(1-体の重心x比)。
       体を岩の位置に置くと重なって埋まる（初版の実写で確認） */
    var manX = Math.round(r1L + r1W * 0.30 - sw * (1 - ORI_CX_S));
    var box = document.createElement("div");
    box.className = "fx-ori m-" + key;
    var v = { "--walk": (ORI_BASE.WALK / 1000) + "s", "--step": (ORI_BASE.STEP / 1000) + "s",
      "--mx": manX + "px", "--x0": -(manX + sw) + "px",
      "--ww": ww + "px", "--wh": wh + "px", "--wl": -Math.round(ORI_CX_W * ww) + "px",
      "--sw": sw + "px", "--sh": sh + "px", "--sl": -Math.round(ORI_CX_S * sw) + "px",
      "--kw": kw + "px", "--kh": kh + "px", "--kl": -Math.round(ORI_CX_K * kw) + "px",
      "--rx": rockL + "px", "--rw": rw + "px", "--rh": rh + "px",
      "--gw": gw + "px", "--gh": gh + "px", "--cs": Math.round(ch * 0.145) + "px" };
    Object.keys(v).forEach(function (k) { box.style.setProperty(k, v[k]); });
    box.innerHTML =
      '<div class="fx-ori-rockbox">' +
        '<i class="fx-ori-rock r1"></i><i class="fx-ori-rock r2"></i>' +
        '<i class="fx-ori-gem"></i>' +
      "</div>" +
      '<div class="fx-ori-man">' +
        '<i class="fx-ori-img w1"></i><i class="fx-ori-img w2"></i>' +
        '<i class="fx-ori-img up"></i><i class="fx-ori-img dn"></i>' +
        '<i class="fx-ori-img kime"></i>' +
      "</div>" +
      '<i class="fx-ori-flash"></i>' +
      '<div class="fx-ori-sweep"></div>' +
      '<div class="fx-ori-cap"><span>オリハルコンレース！！</span></div>';
    // 当たり目チップ＝**彫るごとに1枚ずつ**岩から飛び出す（9/2 Naoto FB・初版はパカッで一斉）。
    // 数はcomboに追従＝2連単なら2枚（3打目はパカッ担当）。出す合図はJSが打撃時刻に.onを付ける
    var combo = slotCombo(hit);
    var rockbox = box.querySelector(".fx-ori-rockbox");
    var cs = Math.round(ch * 0.145);
    var chips = combo.map(function (n, i) {
      var c = document.createElement("span");
      // 色＝**競輪標準の車番9色**（既存の.c1〜.c9に乗る・9/2 Naoto FB「車番の色表示した方がいい」）。
      // オリハルコン感は青緑の縁と光で持つ（選手リスペクトの「寸法だけ変えて色は.cNに乗る」と同じ流儀）
      c.className = "fx-ori-chip c" + n;
      c.textContent = n;
      // 横＝岩の中心から**1枚ぶん右へ寄せた列**（9/2 FB＝キメポーズのツルハシが
      // 左端のチップに被った。キメの絵は体の右上にツルハシが伸びる＝列ごと右へ逃がす）
      c.style.setProperty("--tx", Math.round((i - (combo.length - 1) / 2) * cs * 1.3 + cs * 1.05) + "px");
      // 高さ＝鉱石の先端の高さに並ぶ（タイトルと十分離す・初版はタイトルに接触した）
      c.style.setProperty("--ty", -Math.round(rh * 0.42 + gh * 0.62) + "px");
      rockbox.appendChild(c);
      return c;
    });
    cam.appendChild(box);
    fitMoroCap(box.querySelector(".fx-ori-cap"), cw * 0.92, ch * 0.16);

    /* 打撃の光と擬音（3打目＝大きい光のみ）。要素はアニメ終わりに自分で消える。
       ⚠️「カチーン！」の文字は**出さない**（9/2 Naoto FB＝タイトルと被った）＝
         擬音は1・2打目の小さい「カチッ！」だけ（0.62秒で消える＝タイトルより先にいなくなる） */
    function strike(big) {
      if (!box.isConnected) return;
      var hitFx = document.createElement("i");
      hitFx.className = "fx-ori-hitfx" + (big ? " big" : "");
      hitFx.style.left = (r1L + r1W * 0.20) + "px";   // 9/6 割れる前の岩の実体基準（枠比→岩比）
      hitFx.style.bottom = Math.round(ch * 0.045 + rh * 0.78) + "px";
      box.appendChild(hitFx);
      var se = null;
      if (!big) {
        se = document.createElement("span");
        se.className = "fx-ori-se";
        se.textContent = "カチッ！";
        se.style.right = (cw - rockL - rw * 0.5) + "px";
        se.style.top = Math.round(ch * (0.14 + Math.random() * 0.08)) + "px";
        box.appendChild(se);
      }
      setTimeout(function () {
        if (hitFx.parentNode) hitFx.parentNode.removeChild(hitFx);
        if (se && se.parentNode) se.parentNode.removeChild(se);
      }, 620);
      if (big) box.classList.add("quake");
    }
    box.classList.add("walking");
    setTimeout(function () { box.classList.remove("walking"); box.classList.add("ready"); }, T.ARRIVE);
    [T.S1, T.S2, T.S3].forEach(function (ts, i) {
      setTimeout(function () {
        box.classList.add("dn");
        strike(i === 2);
        if (chips[i]) chips[i].classList.add("on");  // 彫るごとに当たり目が1枚ずつ飛び出す
      }, ts);
      if (i < 2) setTimeout(function () { box.classList.remove("dn"); }, ts + ORI_BASE.DOWNMS + 120);
    });
    setTimeout(function () { box.classList.add("cracked"); }, T.CRACK);
    setTimeout(function () {   // キメ＝振りのコマを畳んでキメポーズ＋タイトル
      box.classList.remove("ready", "dn");
      box.classList.add("kime");
    }, T.KIME);
    setTimeout(function () { box.classList.add("out"); }, T.END);
    setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, T.GONE);
  }

  /* お茶（8/9 FB90・橙メンバーの2つ目）：画面右からてくてく歩いてきて、中央で止まり、湯呑みを掲げる。
     歩行は足違いの2コマ（w1/w2）をsteps(1)で交互に出す本物のコマ送り。
     ⚠️4コマは共通の枠で切り出してあるので、重ねても体がズレない（素材の作り方が肝＝要件定義 §10 FB89） */
  /* ⚠️variant="nicha"（8/29）＝**同じ関数の分岐**にしてある（別関数に写さない）。
       Naoto指定「中央まで歩いてくるところは一緒」＝歩きのDOM・尺・素材を共有していれば
       お茶側を直したときにニチャーが置いていかれることが構造的に起きない。
       分かれるのは中央に着いたあとだけ＝お茶は掲げる（raised/beam）／ニチャーは
       立ち姿をニチャー顔へ入れ替えて（nicha）顔へ寄る。 */
  function spawnTea(cam, key, variant) {
    var old = cam.querySelector(".fx-tea");
    if (old) old.parentNode.removeChild(old);
    var nicha = variant === "nicha";
    var T = nicha ? nichaTimes() : teaTimes();
    var cw = cam.clientWidth || 400, ch = cam.clientHeight || 300;
    var th = Math.round(ch * 0.78), tw = Math.round(th * TEA_AR);
    var box = document.createElement("div");
    box.className = ["fx-tea", "m-" + key].concat(nicha ? ["v-nicha"] : []).join(" ");
    box.style.setProperty("--tw", tw + "px");
    box.style.setProperty("--th", th + "px");
    box.style.setProperty("--walk", (TEA_BASE.WALK / 1000) + "s");
    box.style.setProperty("--step", (TEA_BASE.STEP / 1000) + "s");
    box.style.setProperty("--capin", (nicha ? NICHA_BASE.CAP_IN : TEA_BASE.CAP_IN) / 1000 + "s");
    // 出発点＝枠の外（右）。中央までの距離＝枠の半分＋体の半分
    box.style.setProperty("--x0", Math.round(cw / 2 + tw / 2) + "px");
    box.innerHTML =
      '<div class="fx-tea-run">' +
        '<div class="fx-tea-body">' +
          '<i class="fx-tea-img w1"></i><i class="fx-tea-img w2"></i>' +
          '<i class="fx-tea-img stand"></i><i class="fx-tea-img up"></i>' +
          '<i class="fx-tea-steam s1"></i><i class="fx-tea-steam s2"></i><i class="fx-tea-steam s3"></i>' +
          '<span class="fx-tea-spark p1">✨</span><span class="fx-tea-spark p2">✨</span>' +
          '<span class="fx-tea-spark p3">✨</span>' +
          '<i class="fx-tea-beam bl"></i><i class="fx-tea-beam br"></i><i class="fx-tea-glint"></i>' +
        "</div>" +
        '<i class="fx-tea-dust d1"></i><i class="fx-tea-dust d2"></i>' +
        (nicha ? '<i class="fx-nicha-img"></i>' : "") +
      "</div>" +
      '<div class="fx-tea-cap"><span></span></div>';
    box.querySelector(".fx-tea-cap span").textContent = nicha ? NICHA_CAP : TEA_CAP;
    if (nicha) setNichaVars(box, cw, ch, tw, th, T);
    cam.appendChild(box);
    fitTeaCap(box.querySelector(".fx-tea-cap span"), cw);

    box.classList.add("walking");
    setTimeout(function () { box.classList.remove("walking"); box.classList.add("standing"); }, T.STOP);
    if (nicha) {
      // standingは付けたまま＝下の立ち姿をCSSがフェードアウトさせ、上のニチャー顔が
      // 同じ時間でフェードインする（＝クロスフェード）。
      // ⚠️ここでstandingを外すと下の絵が先に消えて「一瞬いなくなる」
      setTimeout(function () { box.classList.add("nicha"); }, T.MORPH);
    } else {
      setTimeout(function () { box.classList.remove("standing"); box.classList.add("raised"); }, T.RAISE);
      setTimeout(function () { box.classList.add("beam"); }, T.BEAM);
    }
    setTimeout(function () { box.classList.add("capin"); }, T.CAP);
    setTimeout(function () { box.classList.add("out"); }, T.END);
    setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, T.GONE);
  }

  /** ニチャーの絵の置き方とズームをCSS変数で渡す（8/29）。
      ⚠️**座標をCSSに直書きしない**＝ワイプの寸法で全部変わる（①752×423／②544×404）。
      ・置き方＝背丈はお茶の立ち姿と同じ（NICHA_HKに相当する係数は1.0＝定数を置いていない）、
        横は**衣装の重心どうし**を合わせる。2枚は同じ構図の別表情版なので、これで顔だけが変わる
      ・ズーム＝原点は顔の中心。倍率は等比で刻む（3.6^t）＝寄る速さが一定に見える。
        translateは「顔をワイプの中央へ寄せる量」＝**px**で渡す
        （transformは translate→scale の順に書く＝scaleが先に効くのでtranslateは拡大されない） */
  function setNichaVars(box, cw, ch, tw, th, T) {
    var nh = th, nw = Math.round(nh * NICHA_AR);
    var nl = Math.round(tw * TEA_SX - nw * NICHA_SX);
    box.style.setProperty("--nw", nw + "px");
    box.style.setProperty("--nh", nh + "px");
    box.style.setProperty("--nl", nl + "px");
    box.style.setProperty("--nox", (NICHA_FX * 100).toFixed(2) + "%");
    box.style.setProperty("--noy", (NICHA_FY * 100).toFixed(2) + "%");
    box.style.setProperty("--morph", (NICHA_BASE.MORPH / 1000) + "s");
    box.style.setProperty("--zoomlag", (NICHA_BASE.ZOOM_LAG / 1000) + "s");
    box.style.setProperty("--zoom", ((T.END - T.ZOOM) / 1000) + "s");
    // 顔の中心が今どこにあるか（ワイプ座標・px）
    var faceX = (cw - tw) / 2 + nl + nw * NICHA_FX;
    var faceY = ch * (1 - TEA_BOTTOM) - nh * (1 - NICHA_FY);
    box.style.setProperty("--zx", Math.round(cw / 2 - faceX) + "px");
    box.style.setProperty("--zy", Math.round(ch * NICHA_AIM_Y - faceY) + "px");
    box.style.setProperty("--zs", String(NICHA_ZOOM));
    for (var i = 1; i <= 3; i++) {                       // 等比の中間点（25/50/75%）
      box.style.setProperty("--zs" + i, Math.pow(NICHA_ZOOM, i / 4).toFixed(4));
    }
  }

  /** 「マテニチャー」を枠いっぱいに（はみ出す時だけ段階縮小＝的中バッジと同じ手法・8/9 FB91） */
  function fitTeaCap(span, camW) {
    var avail = camW * 0.94;
    if (avail <= 0) return;
    var fs = Math.round(camW * 0.115);
    span.style.fontSize = fs + "px";
    var guard = 0;
    while (span.scrollWidth > avail && fs > 14 && guard < 40) {
      fs -= 2; span.style.fontSize = fs + "px"; guard++;
    }
    span.parentNode.style.setProperty("--cfs", fs + "px");
  }

  /** キメ文字のフィット。⚠️お茶（fitTeaCap）と違い**大きさはワイプの高さ基準**にする＝
      またぎ表示では2枚のワイプに分かれて出るので、幅基準だと左右で字の大きさが変わる。
      ⚠️texts＝**同時に画面へ出る文字を全部渡す**（またぎなら「ダブル」と「的中！！」の両方）。
        いちばん長いものに合わせて縮める＝2枚のワイプで**必ず同じ大きさ**になる＝並べて1本に見える。
      幅は「はみ出したら縮める」側でだけ効かせる（的中バッジ・お茶と同じ段階縮小） */
  function fitHtCap(span, availW, camH, texts) {
    var fs = Math.round(camH * HT_CAP_H);
    var keep = span.textContent;
    var avail = availW * 0.94, guard = 0;
    span.style.fontSize = fs + "px";
    while (avail > 0 && fs > 14 && guard < 40) {
      var over = false;
      for (var i = 0; i < texts.length; i++) {
        span.textContent = texts[i];
        if (span.scrollWidth > avail) { over = true; break; }
      }
      if (!over) break;
      fs -= 2; span.style.fontSize = fs + "px"; guard++;
    }
    span.textContent = keep;
    span.parentNode.style.setProperty("--cfs", fs + "px");
  }

  /* ══════════ ペア演出の本体＝ハイタッチ（8/28）／乾杯（9/11） ══════════
     他の演出と決定的に違う点＝**個人ではなくペアに紐づく**（PAIR_FX参照）。
     両方のワイプに同じ絵を出すので、2画面で1つの出来事が起きているように見える。
     ⚠️**ハイタッチと乾杯はこの1つの関数で出す**（9/11）＝段取り・尺・光り方が同じで、違うのは
       素材と接点の高さとキメ文字だけ。違いは PAIR_FX の表が持つ＝ここには演出名で分岐を書かない
       （書くと絵が増えるたびに同じ段取りのコピーが増える）。

     ⚠️設計の肝＝「歩き（2体バラバラの素材）」から「キメ（2体が1枚に描かれた素材）」への差し替え。
       素材ごとに元の描かれ方（スケール・立ち位置）が違うので、fx_hitouch_make.py が出した
       実測比（HT_*）で**歩き終わりの位置と大きさをキメ絵の中の立ち位置に合わせて**おく。
       そのうえで**差し替えは白閃光の下で行う**＝残る微差は閃光が隠す（二重の保険）。
     ⚠️歩く距離はワイプの幅で決まる（①752px／②544px）ため、コマ送り間隔を固定にすると
       狭い②で足が滑る。**間隔は距離から逆算**（HT_BASE.STRIDE＝1コマあたり背丈の何倍進むか）。
       ⚠️尺そのもの（WALK等のms）は固定＝①②が必ず同時に進む（「同期して出る」の担保）。
         ここを距離依存にすると2つのワイプでパチンの瞬間がズレる */
  function spawnPairFx(cam, variant) {
    var V = pairFxOf(variant) || PAIR_FX.hitouch;   // 未知の名前でも従来どおり出す（保険）
    var CHARS = V.chars;
    var old = cam.querySelector(".fx-ht");
    if (old) old.parentNode.removeChild(old);
    var T = htTimes();
    var gen = fxGen;
    var rawW = cam.clientWidth, rawH = cam.clientHeight;   // ⚠️非表示シーンでは0（下の判定で使う）
    var cw = rawW || 400, ch = rawH || 300;

    /* ══ 相方のワイプを探して「またぎ」にできるか判定（8/28 Naoto要望「境目でハイタッチ」） ══
       **①トークだけワイプが横並び**（752×423が隙間ゼロで2枚）＝境目でハイタッチできる。
       **②レース観戦・③レース展開・④広告は縦積み**＝横向きの歩きでは境目に届かないので、
       従来どおり「1つのワイプの中に2人」で出す（またぎと単独の2モードを自動で切り替える）。
       ⚠️判定は実測（getBoundingClientRect）＝**CSSのレイアウトを変えても自動で追従する**。
         ここにシーン名や寸法を直書きしない（書くとレイアウト変更時に黙って崩れる）。 */
    var sibs = cam.parentNode ? cam.parentNode.querySelectorAll(".cam") : [];
    var partner = null;
    for (var si = 0; si < sibs.length; si++) if (sibs[si] !== cam) { partner = sibs[si]; break; }
    var straddle = false, partnerRight = false, pw = 0;
    /* ⚠️`.scene { display:none }` ＝**表示中でないシーンのワイプは寸法が全部0**になる。
       0どうしを比べると「上端も高さも同じ・辺も接している」が全部成立して**縦積みのシーンまで
       またぎと誤判定する**（＝各ワイプに1人しか映らない絵になる）。実寸が取れたときだけ判定する。
       ⚠️本番では **OBSのソースごとに別ページ（?scene=…で固定）** なので、見えているシーンは
         必ず実寸が取れる＝この保険が働くのは裏で回っている非表示シーンだけ。 */
    if (partner && rawW && rawH) {
      var meR = cam.getBoundingClientRect(), prR = partner.getBoundingClientRect();
      // 横並び＝上端と高さが揃っていて、どちらかの辺どうしが接している（枠線ぶんの隙間は許容）
      var sameRow = prR.width > 0 && prR.height > 0 &&
        Math.abs(meR.top - prR.top) < 4 && Math.abs(meR.height - prR.height) < 4;
      if (sameRow && Math.abs(prR.left - meR.right) < 8) { straddle = true; partnerRight = true; }
      else if (sameRow && Math.abs(meR.left - prR.right) < 8) { straddle = true; }
      if (straddle) pw = partner.clientWidth || cw;
    }

    /* ══ 誰と誰か＝**席順そのまま**（左のワイプ＝席a・右のワイプ＝席b） ══
       合成方式では**どちらの色でも左右どちらにも立てる**（向きが合わなければ絵を反転する）ので、
       「絵に合わせて人を入れ替える」必要がない＝席順に素直に従える（8/28の作り替えで解消）。
       ⚠️?fx=hitouch で無理やり出したときなど、素材の無い色が席にいたら表の先頭2色で代用する */
    var seats = seatMap();
    var ka = memberKey(seats.a), kb = memberKey(seats.b);
    if (!CHARS[ka] || !CHARS[kb] || ka === kb) {
      var ks = Object.keys(CHARS);
      ka = ks[0]; kb = ks[1];
    }

    var baseY = Math.round(ch * HT_BOTTOM);          // 足元のライン（2人ともここに立つ）
    var handY = Math.round(baseY - ch * V.handh);    // 接点の高さ（手／グラス・2人ともここで合わせる）
    /* 「世界」＝2枚のワイプをつないだ座標（原点＝自分のワイプの左上）。
       またぎのときは**両方のワイプが同じ世界を描き**、はみ出しはワイプのoverflow:hiddenが切る＝
       2枚の絵が境目でぴたりと繋がる（各ワイプは自分の担当キャラだけが見える結果になる）。 */
    var worldL = straddle ? (partnerRight ? 0 : -pw) : 0;
    var worldR = straddle ? (partnerRight ? cw + pw : cw) : cw;
    var bx = straddle ? (partnerRight ? cw : 0) : cw / 2;   // ハイタッチが起きるx（境目／単独なら中央）

    /* 1人ぶんの寸法と位置を組む。
       ・ポーズ＝**手の高さで正規化**（手から足元までの比で割る）＝どの絵でも手が同じ高さに来る
       ・歩き  ＝**胴の高さをポーズに合わせる**＝パチンで体の大きさが変わらない
       ・横位置＝ポーズは手を境目に、歩きはポーズの衣装色重心に合わせる＝差し替えで横に動かない
       ・向き  ＝必要な向きと違う絵は左右反転（反転すると比率 x は 1-x になる） */
    function layout(key, isLeft) {
      var C = CHARS[key], need = isLeft ? "r" : "l";
      var pFlip = C.pFace !== need, wFlip = C.wFace !== need;
      /* 背丈。V.sizeRef があれば**その1つの値で全員を正規化**＝色によらず同じ背丈になる
         （そのぶん接点＝グラスの高さは絵なりにズレる・上のKP_SIZE_MODEを参照）。
         null なら色ごとの pHY で正規化＝接点が必ず揃う元の設計（ハイタッチはこちら） */
      var phyRef = (V.sizeRef == null) ? C.pHY : V.sizeRef;
      // 色ごとの見た目の倍率（KP_SIZE・9/14）。歩きは wh = ph なので同じ倍率がかかる
      var sizeMul = (V.size && V.size[key] > 0) ? V.size[key] : 1;
      var ph = (baseY - handY) / (1 - phyRef) * sizeMul, pw2 = ph * C.pAR;
      var pHX = pFlip ? (1 - C.pHX) : C.pHX;
      var pLeft = bx - pHX * pw2;
      /* 歩きの背丈＝ポーズと同じ（8/29 Naoto「赤が歩いてくるとき大きい」で変更）。
         ⚠️どちらの素材も**頭のてっぺんから足元まで**で切ってあるので、枠の高さ＝背丈。
           以前は胴（衣装色）の高さを合わせていたが、衣装色の採れ方が絵ごとに微妙に違い
           （赤は6%ぶん歩きが大きくなっていた）、パチンで体の大きさが変わって見えた。
         ⚠️前提＝ポーズで**上げた手が頭より上に出ていない**こと（現素材はすべて眉〜目の高さ）。
           手が頭を越える絵を足したら、その絵だけ枠が伸びるのでここに補正が要る */
      var wh = ph, ww = wh * C.wAR;
      var wLeft = (pLeft + (pFlip ? (1 - C.pSX) : C.pSX) * pw2) - (wFlip ? (1 - C.wSX) : C.wSX) * ww;
      var from = isLeft ? (worldL - ww - 8) : (worldR + 8);   // 出発点＝世界の外側
      return { key: key, pFlip: pFlip, wFlip: wFlip,
        pw: Math.round(pw2), ph: Math.round(ph), pl: Math.round(pLeft), pt: Math.round(baseY - ph),
        ww: Math.round(ww), wh: Math.round(wh), wl: Math.round(wLeft), wt: Math.round(baseY - wh),
        // この絵で手／グラスが実際に来るy。sizeRef を使うと絵ごとにズレるので閃光の位置に使う
        handY: baseY - ph * (1 - C.pHY),
        x0: Math.round(from - wLeft), dist: Math.abs(wLeft - from) };
    }
    var A = layout(ka, true), B = layout(kb, false);

    /* コマ送り間隔＝歩く距離から逆算（滑り防止）。⚠️極端なワイプ比でも破綻しないよう上下限で挟む。
       ⚠️またぎ（歩く距離700px級）と単独（250px級）で距離が3倍違う＝同じ間隔にすると必ず片方が滑る。
         上下限を広めに取って**どちらも足が地面と合う**ようにしてある（単独側はゆっくり歩きになる） */
    /* ⚠️歩幅は**演出ごと**（PAIR_FXのstride・9/12）＝絵に描かれている歩幅に合わせる。
       `window.__PAIR_STRIDE` は**検証ハーネス専用のツマミ**（立てるのはfxlab/httestだけ＝
       本番URLでは未定義でこの行は素通り）。数字を変えながら見比べて決めるための窓口で、
       決まった値はPAIR_FXの表に書く（__FX_HOST / __FX_FORCE と同じ立ち位置） */
    var stride = (+window.__PAIR_STRIDE > 0) ? +window.__PAIR_STRIDE : V.stride;
    function stepMs(dist, h) {
      return Math.round(Math.min(HT_BASE.STEP_MAX, Math.max(HT_BASE.STEP_MIN,
        HT_BASE.WALK * stride * h / Math.max(1, dist))));
    }
    /* ✋手が触れる点＝閃光・衝撃波・キラッの中心。リングは最も遠い角まで届けば画面を抜け切る。
       ⚠️yは**2人の手／グラスの実際の高さの中点**（9/14）。sizeRef で背丈を揃えると絵ごとに
         接点の高さがズレるので、handY 決め打ちだと光る場所と手がズレる。
         sizeRef を使わない設計（ハイタッチ）では2人とも handY に来る＝この式は同じ値になる */
    var tx = bx, ty = Math.round((A.handY + B.handY) / 2);
    function far(x, y) { return Math.sqrt(x * x + y * y); }
    var reach = Math.max(far(tx, ty), far(cw - tx, ty), far(tx, ch - ty), far(cw - tx, ch - ty));
    /* キメ文字＝またぎなら**それぞれのワイプの中央**に1語ずつ（8/29 Naoto指示）。
       ⚠️8/28は境目を挟んで寄せていたが、字を大きくすると境目付近が窮屈になるため中央へ。
         左のワイプに「ダブル」・右のワイプに「的中！！」＝2枚並べて1つのフレーズに読める */
    var capText = straddle ? (partnerRight ? V.capL : V.capR) : V.cap;
    var capAll  = straddle ? [V.capL, V.capR] : [V.cap];   // 大きさは長いほうに合わせる

    var box = document.createElement("div");
    box.className = "fx-ht" + V.cls + (straddle ? " straddle" : "");
    var v = {
      "--a-ww": A.ww + "px", "--a-wh": A.wh + "px", "--a-wl": A.wl + "px", "--a-wt": A.wt + "px",
      "--a-x0": A.x0 + "px", "--a-step": (stepMs(A.dist, A.wh) / 1000) + "s",
      "--a-pw": A.pw + "px", "--a-ph": A.ph + "px", "--a-pl": A.pl + "px", "--a-pt": A.pt + "px",
      "--a-wf": A.wFlip ? "-1" : "1", "--a-pf": A.pFlip ? "-1" : "1",
      "--b-ww": B.ww + "px", "--b-wh": B.wh + "px", "--b-wl": B.wl + "px", "--b-wt": B.wt + "px",
      "--b-x0": B.x0 + "px", "--b-step": (stepMs(B.dist, B.wh) / 1000) + "s",
      "--b-pw": B.pw + "px", "--b-ph": B.ph + "px", "--b-pl": B.pl + "px", "--b-pt": B.pt + "px",
      "--b-wf": B.wFlip ? "-1" : "1", "--b-pf": B.pFlip ? "-1" : "1",
      "--walk": (HT_BASE.WALK / 1000) + "s", "--capin": (HT_BASE.CAP_IN / 1000) + "s",
      "--tx": Math.round(tx) + "px", "--ty": Math.round(ty) + "px",
      "--ring": Math.round(reach * 2.1) + "px",
      "--spark": Math.round(ch * 0.16) + "px",           // パチンのキラッの大きさ
      // キメ文字＝またぎでも単独でも**自分のワイプの中央**に置く（8/29）
      "--cap-x": Math.round(cw / 2) + "px",
      "--cap-y": Math.round(ch * HT_CAP_Y) + "px",
      "--cap-tx": "-50%", "--cap-o": "50% 50%"
    };
    Object.keys(v).forEach(function (k) { box.style.setProperty(k, v[k]); });
    /* ⚠️絵のURLは**CSS側**に持つ（`.ht-img.c-<色>`）＝相対URLがCSSの位置で解決される。
       JSで背景画像を入れると、ページの位置で解決されて検証ハーネスから404になる（既存の教訓） */
    function walkHtml(slot, key) {
      return '<div class="ht-run ' + slot + '"><div class="ht-body"><div class="ht-flip">' +
        '<i class="ht-img w1 c-' + V.pre + key + '"></i><i class="ht-img w2 c-' + V.pre + key + '"></i>' +
        "</div></div></div>";
    }
    box.innerHTML =
      '<div class="ht-stage"><div class="ht-world">' +
        walkHtml("a", A.key) + walkHtml("b", B.key) +
        '<div class="ht-pw a"><i class="ht-pose c-' + V.pre + A.key + '"></i></div>' +
        '<div class="ht-pw b"><i class="ht-pose c-' + V.pre + B.key + '"></i></div>' +
      "</div></div>" +
      '<i class="ht-ring"></i><i class="ht-spark"><b></b></i><i class="ht-flash"></i>' +
      '<div class="ht-cap"><span></span></div>';
    box.querySelector(".ht-cap span").textContent = capText;
    cam.appendChild(box);
    // 文字の大きさはワイプの高さ基準。⚠️使える幅は**自分のワイプの中だけ**（またぎでも世界の幅ではない）
    fitHtCap(box.querySelector(".ht-cap span"), cw, ch, capAll);

    box.classList.add("walking");
    setTimeout(function () {
      if (gen !== fxGen || !box.parentNode) return;
      box.classList.remove("walking");                  // 止まる＝コマ送りを切ってw1で固定
      box.classList.add("standing");
    }, T.STOP);
    setTimeout(function () {
      if (gen !== fxGen || !box.parentNode) return;
      box.classList.remove("standing");
      box.classList.add("clap");                        // パチン！＝閃光の下でキメ絵へ差し替え
    }, T.CLAP);
    setTimeout(function () { if (gen === fxGen) box.classList.add("capin"); }, T.CAP);
    setTimeout(function () { if (gen === fxGen) box.classList.add("out"); }, T.END);
    setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, T.GONE);
  }

  /* アジャスト（8/11 FB130・青メンバーの2つ目＝Naoto案）：「アジャ・・」が右から左へ流れる
     （まばら→どんどん密に）→一通り流れたら本人が右からてくてく歩いて中央で止まる→一拍→
     しゃがんで溜める→バッ！とダブルバイセップス＝「アジャストー！！」がドン。
     役物合体との抽選（effects・8/9 FB90の仕組み）。このメンバーはアイコン走行を出さない。
     ⚠️歩き・コマ送りの作りはお茶（FB90）と同型＝2階建てtransform（run=移動／body=歩調・溜め・キメ） */
  function spawnAdjust(cam, key) {
    var old = cam.querySelector(".fx-adj");
    if (old) old.parentNode.removeChild(old);
    var T = adjTimes();
    var cw = cam.clientWidth || 400, ch = cam.clientHeight || 300;
    var ah = Math.round(ch * 0.86), aw = Math.round(ah * ADJ_AR);
    var box = document.createElement("div");
    box.className = ["fx-adj", "m-" + key].join(" ");
    box.style.setProperty("--aw", aw + "px");
    box.style.setProperty("--ah", ah + "px");
    box.style.setProperty("--walk", (ADJ_BASE.WALK / 1000) + "s");
    box.style.setProperty("--step", (ADJ_BASE.STEP / 1000) + "s");
    box.style.setProperty("--tame", (ADJ_BASE.TAME / 1000) + "s");
    box.style.setProperty("--x0", Math.round(cw / 2 + aw / 2) + "px"); // 出発点＝枠の外（右）
    box.innerHTML =
      '<div class="fx-adj-run"><div class="fx-adj-body">' +
        '<i class="fx-adj-img w1"></i><i class="fx-adj-img w2"></i>' +
        '<i class="fx-adj-img stand"></i><i class="fx-adj-img pose"></i>' +
      "</div></div>" +
      '<i class="fx-adj-flash"></i>' +
      '<div class="fx-adj-kime"><span></span></div>';
    box.querySelector(".fx-adj-kime span").textContent = ADJ_KIME;
    cam.appendChild(box);
    fitSambaKime(box.querySelector(".fx-adj-kime span"), cw, ch); // キメ文字のフィット＝サンバと同手法（枠高20%基準）
    // 「アジャ・・」の湧き時刻＝√カーブ（序盤はまばら・終盤ほど密）＋ゆらぎ。流し切りはCSSのadjFly
    for (var i = 0; i < ADJ_BASE.AJA_N; i++) {
      var at = Math.round(ADJ_BASE.RAIN * Math.sqrt((i + 0.5) / ADJ_BASE.AJA_N) + Math.random() * 240 - 120);
      setTimeout(function () {
        if (!box.parentNode) return; // 退場後は湧かせない
        var s = document.createElement("span");
        s.className = "fx-adj-aja";
        s.textContent = "アジャ・・";
        var fs = Math.round(ch * (0.07 + Math.random() * 0.09)); // 大小ランダム
        s.style.fontSize = fs + "px";
        s.style.top = Math.round(Math.random() * Math.max(1, ch - fs * 1.4)) + "px";
        s.style.left = cw + "px";
        s.style.setProperty("--fly",
          ((ADJ_BASE.FLY_MIN + Math.random() * (ADJ_BASE.FLY_MAX - ADJ_BASE.FLY_MIN)) / 1000).toFixed(2) + "s");
        s.style.setProperty("--dx", -(cw + fs * 6) + "px");  // 枠幅＋文字ぶん＝流れ切る距離
        s.style.setProperty("--tilt", (Math.random() * 10 - 5).toFixed(1) + "deg");
        box.appendChild(s);
        s.addEventListener("animationend", function () { this.remove(); });
      }, Math.max(0, at));
    }
    setTimeout(function () { box.classList.add("walking"); }, T.WALKIN);
    setTimeout(function () {  // 中央到着＝歩き停止・直立①で一拍
      box.classList.remove("walking"); box.classList.add("standing");
    }, T.STOP);
    setTimeout(function () { box.classList.add("tame"); }, T.TAME);  // しゃがんで溜める
    setTimeout(function () {  // バッ！＝ダブルバイセップス④＋フラッシュ＋「アジャストー！！」
      box.classList.remove("tame"); box.classList.add("posed");
    }, T.POSE);
    setTimeout(function () { box.classList.add("out"); }, T.END);
    setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, T.GONE);
  }

  /* サンバ（8/10 FB121・赤メンバー専用）：周りの4人がサンバで盛り上げ、本人は腕組みでキメ。
     ラボ（検証ハーネス/sambatest.html）で詰めた試作の本番移植＝3コマ送り（①→②→③→②・1拍の半分刻み）
     ＋紙吹雪＋♪ → キメ（①腕組みコマ固定・ズーム・フラッシュ・回る後光・「〇〇的中！！」）→ 退場。
     ⚠️キメ文字は名簿の名前から組む（rc.name＋"的中！！"）＝人名をコードに書かない方針の維持・
        色の割当を変えても名前が自動で追従する（ラボの直書き「カズ的中！！」は本番では組み立て式）
     ⚠️コマ送り・紙吹雪はsetInterval駆動＋box.isConnectedで自己停止＝rAFが来ない環境（OBSの
        裏画面）でも凍らず、除去後のリークもない（FB83「rAFが1枚も来ないケース」の教訓と同系） */
  var SAMBA_CF = ["#ffd23e", "#ff5fa2", "#35d07f", "#48b7ff", "#ff9430", "#c66bff", "#fff"];
  function spawnSamba(cam, key, name) {
    var old = cam.querySelector(".fx-samba");
    if (old) old.parentNode.removeChild(old);
    var T = sambaTimes();
    var cw = cam.clientWidth || 400, ch = cam.clientHeight || 300;
    var sh = Math.round(ch * 0.96), sw = Math.round(sh * SAMBA_AR);
    var box = document.createElement("div");
    box.className = ["fx-samba", "m-" + key].join(" ");
    box.style.setProperty("--sw", sw + "px");
    box.style.setProperty("--sh", sh + "px");
    box.style.setProperty("--beat", (SAMBA_BASE.BEAT / 1000) + "s");
    box.innerHTML =
      '<div class="fx-samba-run"><div class="fx-samba-body"><div class="fx-samba-stack">' +
        '<i class="fx-samba-img f1 on"></i><i class="fx-samba-img f2"></i><i class="fx-samba-img f3"></i>' +
      "</div></div></div>" +
      '<div class="fx-samba-kime"><span></span></div>';
    var span = box.querySelector(".fx-samba-kime span");
    span.textContent = (name || "") + "的中！！";
    cam.appendChild(box);
    fitSambaKime(span, cw, ch);

    // コマ送り＝①→②→③→②を1拍の半分刻み（ラボのSEQと同じ）
    var imgs = box.querySelectorAll(".fx-samba-img");
    var SEQ = [0, 1, 2, 1], step = 0;
    var flip = setInterval(function () {
      if (!box.isConnected) { clearInterval(flip); return; }
      step = (step + 1) % SEQ.length;
      for (var i = 0; i < imgs.length; i++) imgs[i].classList.toggle("on", i === SEQ[step]);
    }, SAMBA_BASE.BEAT / 2);
    // 紙吹雪＋♪＝登場の途中から降りはじめ、キメで一斉60枚に切替
    var conf = null;
    setTimeout(function () {
      if (!box.isConnected) return;
      conf = setInterval(function () {
        if (!box.isConnected) { clearInterval(conf); return; }
        sambaConfetti(box, ch, 4, false);
        if (Math.random() < .45) sambaNote(box);
      }, 170);
    }, Math.round(SAMBA_BASE.ENTER * 0.6));

    setTimeout(function () {  // キメ＝コマ送りを止めて①（腕組み）に固定
      clearInterval(flip);
      if (conf) clearInterval(conf);
      if (!box.isConnected) return;
      for (var i = 0; i < imgs.length; i++) imgs[i].classList.toggle("on", i === 0);
      box.classList.add("kime");
      sambaConfetti(box, ch, 60, true);
    }, T.KIME);
    setTimeout(function () { box.classList.add("out"); }, T.END);
    setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, T.GONE);
  }
  function sambaConfetti(box, ch, n, fast) {
    for (var i = 0; i < n; i++) {
      var p = document.createElement("span");
      p.className = "fx-samba-cf";
      p.style.left = (Math.random() * 100) + "%";
      p.style.setProperty("--c", SAMBA_CF[Math.floor(Math.random() * SAMBA_CF.length)]);
      p.style.setProperty("--d", (fast ? (1.1 + Math.random() * .8) : (1.8 + Math.random() * 1.4)) + "s");
      p.style.setProperty("--fall", Math.round(ch * 1.15) + "px");
      p.style.setProperty("--sx", Math.round((Math.random() - .5) * ch * .5) + "px");
      p.style.setProperty("--rot", Math.round(360 + Math.random() * 540) + "deg");
      box.appendChild(p);
      p.addEventListener("animationend", function () { this.remove(); });
    }
  }
  function sambaNote(box) {
    var s = document.createElement("span");
    s.className = "fx-samba-note";
    s.textContent = Math.random() < .5 ? "♪" : "♫";
    s.style.left = (8 + Math.random() * 84) + "%";
    box.appendChild(s);
    s.addEventListener("animationend", function () { this.remove(); });
  }
  /** キメ文字を枠に収める（名前の長さに追従・fitTeaCapと同じ手法）。
      基本＝枠高の20%（8/10 Naoto FB「文字大き目」＝.155→.20）・収まらない時だけ段階縮小 */
  function fitSambaKime(span, camW, camH) {
    var avail = camW * 0.94;
    if (avail <= 0) return;
    var fs = Math.round(camH * 0.20);
    span.style.fontSize = fs + "px";
    var guard = 0;
    while (span.scrollWidth > avail && fs > 14 && guard < 40) {
      fs -= 2; span.style.fontSize = fs + "px"; guard++;
    }
  }

  /* ピーターズ・アイ（8/25 Naoto案・緑メンバーの2つ目）：段取りはPEYE_BASEのコメント参照。
     的中目はピンクのスロットと同じ slotCombo(hit)＝comboLabel から取る（8/25 Naoto要件）。
     無い的中（手動追加）は数字を作り話にせず「見えた！！」に差し替え＝スロットと違い走行へは落とさない
     （8/25 Naoto承認済み）。
     ⚠️閃光・グリントは -char の外（-eyefx）＝シルエット化のbrightness(.13)を浴びせない
       （ラボで閃光が「全然見えない」事故になった要注意点） */
  function spawnPeye(cam, key, hit) {
    var old = cam.querySelector(".fx-peye");
    if (old) old.parentNode.removeChild(old);
    var T = peyeTimes();
    var cw = cam.clientWidth || 400, ch = cam.clientHeight || 300;
    var ph = Math.round(ch * 0.92), pw = Math.round(ph * PEYE_AR);
    // 目のcam座標＝暗転幕のグラデ中心・集中線の放射中心・寄りの原点の3役
    var left = (cw - pw) / 2, top = ch - Math.round(ch * 0.02) - ph;
    var ex = left + pw * PEYE_EYE.xc, ey = top + ph * PEYE_EYE.y;
    var combo = slotCombo(hit);
    var lite = fxLite(cam);   // 大きい箱＝塗りで効く部品を落とす（fxLiteのコメント参照）
    var box = document.createElement("div");
    box.className = ["fx-peye", "m-" + key].join(" ") + (lite ? " lite" : "");
    box.style.setProperty("--pw", pw + "px");
    box.style.setProperty("--ph", ph + "px");
    box.style.setProperty("--eyy", Math.round(ph * PEYE_EYE.y) + "px");
    box.style.setProperty("--ex", ex.toFixed(1) + "px");
    box.style.setProperty("--ey", ey.toFixed(1) + "px");
    /* 集中線の一辺（ラボの260vmaxのpx版）。⚠️実寸で持つのは PEYE_LINES_MAX まで＝それ以上は
       テクスチャを頭打ちにして、足りない分は transform: scale（--lsc）で伸ばす。
       **放射線は中心から拡大しても線の見た目が変わらない**（線が中心を通る＝拡大しても線幅の比が同じ）
       ので、実寸を捨てても絵はほぼ同じ。マスクの輪郭だけが倍率ぶん甘くなる。
       8/30＝全画面の試作でカクついた実測から入れた。1枚 max(cw,ch)×2.6 角を**a・bの2枚**持つので、
       ワイプ(752)なら1,955px角＝7.6MPだが、全画面(1920)だと4,992px角＝**49.8MP＝画面24枚ぶん**になり、
       しかも `.fx-peye.lit` で線の色（--lc/--lc2）が変わる＝その全面が塗り直される。
       ⚠️本番のワイプは①752→1,955／②544→1,414＝どちらも上限に触らない＝`--lsc`は1.0＝**今までと同一**。 */
    var lwant = Math.round(Math.max(cw, ch) * 2.6);
    var lsz = Math.min(lwant, lite ? PEYE_LINES_LITE : PEYE_LINES_MAX);
    box.style.setProperty("--lsz", lsz + "px");
    box.style.setProperty("--lsc", (lwant / lsz).toFixed(4));   // CSSのscaleに掛かる（既定1）
    // 文字サイズ＝高さ基準とし、幅が狭いワイプ（544×404）では幅基準で頭打ち＝はみ出し防止
    box.style.setProperty("--mfs", Math.round(Math.min(ch * 0.16, cw * 0.09)) + "px");   // これは、、、
    box.style.setProperty("--tfs", Math.round(Math.min(ch * 0.18, cw * 0.104)) + "px");  // 発動1行目（2行目は1.45倍）
    box.style.setProperty("--bfs", Math.round(Math.min(ch * 0.24, cw * 0.14)) + "px");   // 車番チップの一辺
    var comboHtml = combo.length
      ? combo.map(function (n) {
          return '<i class="car c' + n + ' fx-peye-car">' + n + "</i>";
        }).join("") + '<span class="fx-peye-da">だ！！</span>'
      : '<span class="fx-peye-da solo">見えた！！</span>';
    box.innerHTML =
      '<div class="fx-peye-shake">' +
        '<div class="fx-peye-dark"></div>' +
        '<i class="fx-peye-lines a"></i><i class="fx-peye-lines b"></i>' +
        '<div class="fx-peye-zoom">' +
          '<div class="fx-peye-char"><i class="fx-peye-img f1"></i><i class="fx-peye-img f2"></i></div>' +
          '<div class="fx-peye-eyefx">' +
            '<i class="fx-peye-beam"></i><i class="fx-peye-glint e-l"></i><i class="fx-peye-glint e-r"></i>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="fx-peye-mutter"><span>これは、、、</span></div>' +
      '<div class="fx-peye-title"><div class="fx-peye-title-in">' +
        '<span class="l1">ピーターズ・アイ</span><span class="l2">発動！！</span>' +
      '</div></div>' +
      '<div class="fx-peye-combo"><span class="fx-peye-combo-in">' + comboHtml + '</span></div>' +
      '<div class="fx-peye-flash"></div>';
    cam.appendChild(box);
    setTimeout(function () { box.classList.add("dk"); }, T.DK);
    setTimeout(function () { box.classList.add("burst", "shake"); }, T.GLINT);
    setTimeout(function () { box.classList.remove("shake"); }, T.GLINT + 400);
    setTimeout(function () { box.classList.add("title"); }, T.TITLE);
    setTimeout(function () { box.classList.add("mut"); }, T.MUT);      // 発動消える＋「これは、、、」
    setTimeout(function () { box.classList.remove("dk"); box.classList.add("lit"); }, T.REVEAL);
    setTimeout(function () { box.classList.add("combo", "shake"); }, T.COMBO);
    setTimeout(function () { box.classList.remove("shake"); }, T.COMBO + 400);
    setTimeout(function () { box.classList.add("out"); }, T.END);
    setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, T.GONE);
  }

  /* ダンス（8/25 Naoto依頼・赤メンバーの2つ目）：クロールの腕回し（右腕と左腕が反対位相・
     手のひらが進行方向）＋クロスステップのループ→タメ→振り上げ→天指しでキメ。
     素材＝web/fx_dance.png（4×4シート16コマ・素材加工/fx_dance_make.py が生成）。
     コマ送り＝background-positionの差し替えをsetInterval駆動＋box.isConnectedで自己停止
     （rAFが来ないOBSの裏画面でも凍らない＝サンバFB121と同系）。 */
  function spawnDance(cam, key) {
    var old = cam.querySelector(".fx-dance");
    if (old) old.parentNode.removeChild(old);
    var T = danceTimes();
    var ch = cam.clientHeight || 300;
    var dh = Math.round(ch * 0.96), dw = Math.round(dh * DANCE_AR);
    var box = document.createElement("div");
    box.className = ["fx-dance", "m-" + key].join(" ");
    box.style.setProperty("--dw", dw + "px");
    box.style.setProperty("--dh", dh + "px");
    // 前後ステップバウンス＝足が入れ替わる周期（6コマ）で1往復。コマ送りと同じSTEPから導出＝速度を変えてもズレない
    box.style.setProperty("--dstep", (DANCE_BASE.STEP * 6 / 1000) + "s");
    box.innerHTML = '<div class="fx-dance-run"><div class="fx-dance-body"><i class="fx-dance-img"></i></div></div>';
    cam.appendChild(box);
    var img = box.querySelector(".fx-dance-img");
    function setFrame(i) {   // 4×4シート＝背景位置は 0 / 33.33 / 66.67 / 100 %
      img.style.backgroundPosition =
        ((i % 4) * 100 / 3) + "% " + (Math.floor(i / 4) * 100 / 3) + "%";
    }
    setFrame(0);
    var step = 0;
    var flip = setInterval(function () {          // ループ＝0..11を回し続ける
      if (!box.isConnected) { clearInterval(flip); return; }
      step = (step + 1) % DANCE_LOOP_N;
      setFrame(step);
    }, DANCE_BASE.STEP);
    [0, 1, 2].forEach(function (k) {              // フィニッシュ＝タメ→振り上げ→伸び上がり
      setTimeout(function () {
        if (k === 0) clearInterval(flip);
        if (!box.isConnected) return;
        if (k === 0) box.classList.add("fin");    // ループ終了＝前後バウンスも停止
        setFrame(DANCE_LOOP_N + k);
      }, T.FIN + DANCE_BASE.FSTEP * k);
    });
    setTimeout(function () {                      // キメ＝天指し＋ズーム＋フラッシュ＋後光
      if (!box.isConnected) return;
      setFrame(15);
      box.classList.add("kime");
    }, T.POSE);
    setTimeout(function () { box.classList.add("out"); }, T.END);
    setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, T.GONE);
  }

  /* プロレス入場（9/15 Naoto依頼・赤メンバーの3つ目）：段取りはENT_BASEのコメント参照。
     素材＝web/fx_ent.png（両腕を広げた立ち姿1枚・素材加工/fx_ent_make.py）。歩きのコマは無いので
     「暗転した花道の奥からシルエットで近づいてくる」を scale＋上下動で作り、白フラッシュの裏で
     色つきに切り替える（=ギャル神の玉座と同じ「フラッシュで乗り換えを隠す」語彙）。
     ⚠️札吹雪・きらめきはsetInterval駆動＋box.isConnectedで自己停止（rAFが来ないOBSの裏画面でも
        凍らず、除去後のリークもない＝サンバFB121と同系）
     ⚠️元ネタ（先方が示した入場映像）の団体名・選手名・技名・決め台詞そのものは演出内・ファイル名・
        コードのどこにも書かない（8/18のダンスと同じ整理＝連想パーツを積まない）。文言はENT_CAPだけ */
  function spawnEntrance(cam, key) {
    var old = cam.querySelector(".fx-ent");
    if (old) old.parentNode.removeChild(old);
    var T = entTimes();
    var cw = cam.clientWidth || 400, ch = cam.clientHeight || 300;
    var eh = Math.round(ch * ENT_H), ew = Math.round(eh * ENT_AR);
    var box = document.createElement("div");
    box.className = ["fx-ent", "m-" + key].join(" ");
    if (fxLite(cam)) box.classList.add("lite"); // 大きい箱＝レーザーのグロー・札の奥行きfilter・きらめきの影を落とす
    box.style.setProperty("--ew", ew + "px");
    box.style.setProperty("--eh", eh + "px");
    box.style.setProperty("--walk", (ENT_BASE.WALK / 1000) + "s");
    box.style.setProperty("--dark", (ENT_BASE.DARK / 1000) + "s");
    box.style.setProperty("--zoom", ENT_ZOOM);
    box.style.setProperty("--bw", Math.round(ch * 0.13) + "px");   // 札1枚の横（ワイプ高の13%）
    box.style.setProperty("--bh", Math.round(ch * 0.05) + "px");   // 札1枚の縦（横:縦2.6:1＝9/24 FB「もっと横長」。寝かせる分やや厚めに）
    // レーザー4本＝左右2本ずつ・緑と黄を交互に。--lx根元／--la0,--la1振れ幅／--ld周期
    var LASERS = [
      { lx: "6%",  a0: "-42deg", a1: "-12deg", c: "#8dff4a", d: "1.7s" },
      { lx: "22%", a0: "-26deg", a1: "4deg",   c: "#ffe94a", d: "1.45s" },
      { lx: "78%", a0: "26deg",  a1: "-4deg",  c: "#ffe94a", d: "1.55s" },
      { lx: "94%", a0: "42deg",  a1: "12deg",  c: "#8dff4a", d: "1.8s" }
    ];
    var lasers = LASERS.map(function (l) {
      return '<i class="fx-ent-laser" style="--lx:' + l.lx + ';--la0:' + l.a0 + ';--la1:' + l.a1 +
        ';--lc:' + l.c + ';--ld:' + l.d + '"></i>';
    }).join("");
    box.innerHTML =
      '<div class="fx-ent-dark"></div>' +
      '<div class="fx-ent-stage">' +
        '<div class="fx-ent-spot"></div>' + lasers + '<div class="fx-ent-rays"></div>' +
        '<div class="fx-ent-run"><div class="fx-ent-body"><i class="fx-ent-img"></i></div></div>' +
      "</div>";
    cam.appendChild(box);

    var rain = null, glint = null;
    setTimeout(function () {   // キメ＝白フラッシュ・色つきに切替・ズーム・札吹雪・後光・きらめき
      if (!box.isConnected) return;
      box.classList.add("kime");
      entBills(box, ch, 36, true);                       // まず一斉に
      rain = setInterval(function () {                   // あとは降り続ける（札が大きく滞空も長い分、数は絞る）
        if (!box.isConnected) { clearInterval(rain); return; }
        entBills(box, ch, 3, false);
      }, 150);
      glint = setInterval(function () {
        if (!box.isConnected) { clearInterval(glint); return; }
        entGlints(box, cw, ch, ew, eh, 2);
      }, 240);
    }, T.KIME);
    setTimeout(function () {   // キメ文字
      if (!box.isConnected) return;
      // 9/24 FB＝同じ文字を2枚重ねる（i＝重ね置きの枠）：奥のu＝濃紺の太フチだけ／手前のspan＝白の本体＋赤い影。
      // text-strokeは線の半分が字の内側に食い込む＝1枚で太フチにすると字が痩せるので、フチは奥に敷く
      var c = document.createElement("div");
      c.className = "fx-ent-cap";
      var w = document.createElement("i");
      var o = document.createElement("u");
      var s = document.createElement("span");
      o.textContent = s.textContent = ENT_CAP;
      w.appendChild(o); w.appendChild(s);
      c.appendChild(w);
      box.appendChild(c);
      fitEntText(w, cw, ch, ENT_CAP_K);
    }, T.CAP);
    setTimeout(function () {
      if (rain) clearInterval(rain);
      if (glint) clearInterval(glint);
      box.classList.add("out");
    }, T.END);
    setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, T.GONE);
  }
  /** 金の札吹雪（burst＝キメの一斉・それ以外＝降り続け）。約40%はキャラの奥（.bk）に降る。
      9/24 FB＝絵は最初の金札のまま横長に（短冊は廃止）。落ち方はギャル神の金の羽と同じ2層
      （親＝linearでまっすぐ落ちる／子b＝左右の揺り戻し＋傾き・落下とは別周期）。
      --d落下の尺／--sx全体の横流れ／--bsw揺れの周期／--bph揺れの位相（負のdelay＝途中から揺れ始める）
      --rot傾きの最大（符号で振り始めの向き）／--tx寝かせ角（9/24 FB3回目＝横から見た形。大きいほど薄い） */
  function entBills(box, ch, n, burst) {
    for (var i = 0; i < n; i++) {
      var p = document.createElement("span");
      var back = Math.random() < .4;
      p.className = "fx-ent-bill" + (back ? " bk" : "");
      p.style.left = (Math.random() * 100) + "%";
      p.style.setProperty("--k", (.75 + Math.random() * .45).toFixed(2));
      p.style.setProperty("--d", (burst ? (2.6 + Math.random() * 1.0) : (2.8 + Math.random() * 1.8)).toFixed(2) + "s");
      p.style.setProperty("--fall", Math.round(ch * 1.2) + "px");
      p.style.setProperty("--sx", Math.round((Math.random() - .5) * ch * .15) + "px");
      p.style.setProperty("--bsw", (1.1 + Math.random() * .8).toFixed(2) + "s");
      p.style.setProperty("--bph", (-Math.random() * 1.9).toFixed(2) + "s");
      p.style.setProperty("--rot", ((Math.random() < .5 ? -1 : 1) * (20 + Math.random() * 12)).toFixed(0) + "deg");
      p.style.setProperty("--tx", (48 + Math.random() * 18).toFixed(0) + "deg");   // 寝かせ角48〜66°（揺れで±14°）
      p.innerHTML = "<b></b>"; // b＝ひらひら層・親（span）＝落下層
      if (burst) p.style.animationDelay = (Math.random() * .5).toFixed(2) + "s";
      box.appendChild(p);
      p.addEventListener("animationend", function () { this.remove(); });
    }
  }
  /** きらめき＝キャラの上半身（ネックレス・肩）のあたりに「✦」を散らす */
  function entGlints(box, cw, ch, ew, eh, n) {
    for (var i = 0; i < n; i++) {
      var s = document.createElement("span");
      s.className = "fx-ent-glint";
      s.textContent = "✦";
      s.style.left = Math.round(cw / 2 + (Math.random() - .5) * ew * .9) + "px";
      s.style.top = Math.round(ch - eh * ENT_ZOOM + eh * ENT_ZOOM * (0.10 + Math.random() * 0.5)) + "px";
      s.style.fontSize = Math.round(ch * (.06 + Math.random() * .06)) + "px";
      s.style.setProperty("--gd", (.6 + Math.random() * .5).toFixed(2) + "s");
      box.appendChild(s);
      s.addEventListener("animationend", function () { this.remove(); });
    }
  }
  /** 文字を枠幅（94%）に収める＝基本の高さは k×ワイプ高・収まらない時だけ段階縮小（fitSambaKimeと同型） */
  function fitEntText(span, camW, camH, k) {
    var avail = camW * 0.94;
    if (avail <= 0) return;
    var fs = Math.round(camH * k);
    span.style.fontSize = fs + "px";
    var guard = 0;
    while (span.scrollWidth > avail && fs > 14 && guard < 40) {
      fs -= 2; span.style.fontSize = fs + "px"; guard++;
    }
  }

  /** その的中で出す専用演出を決める。effects（配列）があれば抽選＝1人で複数の演出を持てる（8/9 FB90）。
      ⚠️抽選は「的中IDのハッシュ」で決める（8/26 FB付・乱数廃止）。
        OBSの①トーク・②レース観戦・③は別ページで、非表示中も裏でそれぞれ発火している。
        Math.random()だとソースごとに別の演出を引き、シーン切替で演出が変わって見える（8/26 Naoto報告）。
        同じ的中IDなら全ソースが同じ計算＝どのシーンに切り替えても同じ絵になる。 */
  /* ?fx=<演出キー> … 抽選をやめて指定の演出を必ず出す（検証用。本番のソースURLには付けない）。
       rain＝アイコン走行／yakumono（＋9/4の輝きスキン yakumono_gold／yakumono_rainbow）
       ／adjust／slot／sumo／pray／tea／nicha／samba／dance／entrance（9/15）／peye
       ／hitouch・kanpai＝ダブル的中の共演（⚠️本来は2人揃わないと出ない＝これで単独確認できる。
         kanpai＝🍻乾杯・9/11追加→9/14から本番でも出る＝当てたレースがナイター/ミッドナイトの場のとき）
     window.__FX_FORCE … 同じことをリロードなしでやるためのフック（fxlabの「演出」選択が使う）。
       本番では未定義＝この行は素通り。⚠️絵柄は演出ごとに固定なので、その演出を持たない色を
       選んだ状態で強制すると「絵は別人・枠の色は選んだ人」という組み合わせになる（ラボ用途では想定内） */
  var FX_FORCE = params.get("fx") || "";
  /* ⚠️テスト接続（?gas=）の既定は**本番と同じ抽選**（8/29 Naoto指示）。
     旧＝thanks固定（8/25「テストなんだから必ず出るように」）。**8/29に結果発表を封印（0%）した時点で、
     テストだけ「本番では二度と出ない演出」を見せる状態になった**＝直したものを確認したり
     人に触ってもらったりする場面で、本番と違う絵を見てOKと判断してしまう。
     どのみち演出は必ず何か出る（rainも演出）ので「必ず出る」目的は抽選のままでも満たされる。
     テストで狙った演出を見たい時＝`?fx=<キー>`（従来どおり最優先）か、検証ハーネス/fxlab.html */
  function fxHash(s) { // 的中ID→抽選値。全ソースで同じ値になることだけが役目（暗号用途ではない）
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    // ⚠️仕上げ混ぜ（murmur3のfmix32）＝必須。これが無いと上位ビットの混ざりが弱く、
    //   [0,1)正規化の帯判定で似たID（同じ場名・同じ長さ）が同じ帯に固まり、
    //   「結果発表20%」が場によってほぼ0%/偏出になる（8/26実測＝高知84IDでthanks0回）
    h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0;
    h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0;
    h ^= h >>> 16;
    return h >>> 0;
  }
  /* ⚠️今だけの固定枠（8/26 Naoto指示「また指示したら元に戻す」）＝
       色キーを書くと、その人の的中は必ずこの演出（個人演出の抽選もMEMBER_RATESも効かない）。
       ?fx=強制（検証用）とダブル的中の共演だけはこれより優先。恒久機能ではなく一時運用のスイッチ。
     ✅8/29 Naoto指示で**空に戻した**（8/26からの「赤＝ダンス100%」を解除）＝赤も表どおり samba/dance 50/50。
       また使うとき＝ { red: "dance" } のように書いて再publish（戻し忘れは fxdisttest が毎回先頭で知らせる）
     🟡9/2昼「今だけもろたで100%」→**同日夜に解除**（Naoto指示＝黄の抽選を念仏50/もろたで50へ改定と同時） */
  var FX_PIN = {}; // 固定なし＝通常運用（全色 MEMBER_RATES の抽選どおり）

  /* ══════════ ガールズレース限定演出（9/1 Naoto案＝ギャル神） ══════════
     演出を決める3つ目の軸。「誰が」（MEMBER_RATES）「2人揃ったか」（pairEffectOf）に続く
     「**どんなレースを**当てたか」＝色キーを書くと、その人がガールズのレースを的中させたとき
     **必ずこの演出**（案A・9/1 Naoto決定＝抽選なしの100%）。
     優先順位＝?fx=強制 > ダブル的中の共演 > FX_PIN > **この表** > MEMBER_RATESの抽選。
       FX_PINより下に置く理由＝PINは「今だけ必ずこれ」という手動の一時運用＝約束を守る。
     ⚠️MEMBER_RATESには書かない（書くと通常レースでも出る）。FX_KNOWNにも入れない＝
       間違って表に書いたら未知の演出名として警告が出る（hitouchと同じ安全弁） */
  var GIRLS_FX = { blue: "galgod" }; // 青＝👑ギャル神
  /* ガールズレース判定＝的中ID（場|R|配信者|式別|買い目）の場|Rで時刻表を引き、
     種目（keirin.jp JSJ017のsyumoku＝r.cls）に「ガールズ」を含むか（保険で「Ｌ級/L級」も拾う）。
     オッズパーク経路にフォールバックしても種目は「第7R ガールズ予選」の見出し由来＝同様に含む。
     判定できない的中（手動追加manual-N・時刻表未取得・場名不一致）は false
     ＝通常の抽選に落ちるだけで事故にはならない（安全側・9/1 Naoto了承） */
  function isGirlsHit(hit) {
    var p = String((hit && hit.id) || "").split("|");
    if (p.length < 5 || !timetable) return false;
    var girls = false;
    (timetable.venues || []).forEach(function (tv) {
      if (tv.name !== p[0]) return;
      (tv.races || []).forEach(function (r) {
        if (r.no === +p[1] && /ガールズ|[ＬL]級/.test(String(r.cls || ""))) girls = true;
      });
    });
    return girls;
  }

  /* ══════════ 低倍率レース限定演出（9/2 Y依頼＝⛏オリハルコンレース） ══════════
     ギャル神と同じ「限定枠」の流儀＝色キーを書くと、その人が**LOWODDS_MAX未満の倍率**を
     的中させたとき必ずこの演出（100%・抽選なし・9/2 Naoto決定＝ギャル神方式）。
     「オリハルコン＝カチカチに固い伝説の鉱物」＝ガチガチの本命レースだった、の意。
     優先順位＝?fx=強制 > ダブル的中の共演 > FX_PIN > ギャル神 > **この表** > MEMBER_RATESの抽選。
     ⚠️MEMBER_RATESにもFX_KNOWNにも書かない（書くと通常倍率でも出る・galgod/hitouchと同じ安全弁） */

  /* ══════════ 高倍率限定演出（11/26 Naoto #16＝ムネオ「ギャンブラーなめんな！！」の動画） ══════════
     オリハルコン（LOWODDS_FX）の裏返し＝色キーを書くと、その人が HIGHODDS_MIN 倍**以上**を的中させたとき必ずこの演出（100%・抽選なし）。
     11/26 Naoto＝A案「30倍以上は確定でなめんな」（10/1〜11/25 のムネオの的中183回のうち43回＝約1/4・万車8回も含む）。
     倍率判定＝的中の倍率（同着で複数持つ時は一番高い方）。倍率が取れない的中（手動追加等）は通常の抽選へ。
     ⚠️MEMBER_RATESにもFX_KNOWNにも書かない（書くと通常倍率でも出る・オリハルコンと同じ安全弁）。&nmn=0 で止める／&nmnmin=数 で線 */
  var HIGHODDS_FX = params.get("nmn") === "0" ? {} : { yellow: "namenna" };
  var HIGHODDS_MIN = +params.get("nmnmin") || 30;
  function isHighOddsHit(hit) {
    var ms = ((hit && hit.mults && hit.mults.length) ? hit.mults : [hit && hit.mult])
      .filter(function (m) { return typeof m === "number" && m > 0; });
    if (!ms.length) return false;
    return Math.max.apply(null, ms) >= HIGHODDS_MIN;
  }
  /* 動画カットイン＝ワイプ全体（万車は全画面ホスト）を動画で覆い、セリフ・当たり目・払戻をコードで重ねる。
     文字を出す時刻は動画の中身に合わせた秒数（ms）＝動画を作り直したらここを直す（11/13 のテスト用ページ main.js の T と同じ値）。
     時計は動画の再生位置（再生が遅れて始まっても文字がずれない）。動画が止まったときの保険＝始めてからの実時間−1.5秒より遅れない */
  var NMN_T = { SERIF_IN: 2250, SERIF_OUT: 4600, HIT_IN: 5000, OUT: 9400, END: 9900 };
  function nmnTimes() { return NMN_T; }
  var NMN_HOLD = params.get("nmnhold") !== "0"; // 11/26 Naoto 案1＝セリフは決めポーズの間も残す（フェードアウトまで）。&nmnhold=0 で叫ぶ間だけ
  function spawnNamenna(cam, key, hit) {
    var el = document.createElement("div");
    el.className = "fx-nmn";
    var v = document.createElement("video");
    v.muted = true; v.setAttribute("muted", ""); v.playsInline = true; v.setAttribute("playsinline", ""); v.preload = "auto";
    v.src = "fx_nmn_yellow.mp4";
    el.appendChild(v);
    var se = document.createElement("div");
    se.className = "nmn-serif";
    se.textContent = "ギャンブラーなめんな！！"; // 11/26 ギザギザの吹き出し案は見送り（顔にかかる・漫画のコマっぽくなる）
    el.appendChild(se);
    // 11/26 Naoto「下の帯の的中情報（3連単・当たり目・払戻）は表示不要」＝セリフだけ重ねる（的中の中身は後のバッジが出す）
    cam.appendChild(el);
    var t0 = Date.now();
    var p = v.play(); if (p && p.catch) p.catch(function () {});
    requestAnimationFrame(function () { el.classList.add("on"); });
    (function step() {
      if (!el.parentNode) return;
      var t = Math.max(v.currentTime * 1000, Date.now() - t0 - 1500);
      var sOut = NMN_HOLD ? NMN_T.OUT : NMN_T.SERIF_OUT; // 案1＝フェードアウトまで残す
      se.classList.toggle("on", t >= NMN_T.SERIF_IN && t < sOut);
      se.classList.toggle("off", t >= sOut);
      el.classList.toggle("out", t >= NMN_T.OUT);
      if (t >= NMN_T.END + 300) { if (el.parentNode) el.parentNode.removeChild(el); return; }
      requestAnimationFrame(step);
    })();
  }
  var LOWODDS_FX = { orange: "ori" }; // 橙＝⛏オリハルコンレース
  var LOWODDS_MAX = 5;                // 「5倍未満」＝この値**未満**（5.0ちょうどは対象外）。
                                      // 9/2＝3（Y指定）→ 9/3 Naoto指示で5へ拡大
  /* 倍率判定＝的中の倍率（同着で複数持つ時は**一番高い方**）がLOWODDS_MAX未満か。
     一番高い方で見る理由＝並びのどれかが固かっただけでは「カチカチのレース」とは言えない。
     倍率が取れない的中（手動追加等）＝判定不能→通常の抽選に落ちる（安全側・ギャル神と同じ） */
  function isLowOddsHit(hit) {
    var ms = ((hit && hit.mults && hit.mults.length) ? hit.mults : [hit && hit.mult])
      .filter(function (m) { return typeof m === "number" && m > 0; });
    if (!ms.length) return false;
    return Math.max.apply(null, ms) < LOWODDS_MAX;
  }

  /* ══════════ ラッキーナンバー限定演出（10/17 Naoto案＝🙏神降臨） ══════════
     ギャル神・オリハルコンと同じ「限定枠」の流儀＝その人の**当たり目がラッキーナンバーだけ**で
     できているとき必ずこの演出（100%・抽選なし）。元ネタ＝もときの武雄回（1457のボックスだけで勝負）。
       例）1-5-7・4-7・7-1-4 → 神降臨／1-3-5（3が混ざる）→ 従来どおりスロット
     優先順位＝?fx=強制 > ダブル的中の共演 > FX_PIN > ギャル神 > オリハルコン > **この表** > 種別枠 > 抽選。
     判定できない的中（手動追加＝当たり目なし）は false＝通常の抽選に落ちる（安全側）。
     &kami=0 で止める（従来どおりスロット）。
     ⚠️MEMBER_RATESにもFX_KNOWNにも書かない（galgod/ori/hitouchと同じ安全弁＝書くと通常の的中でも出る） */
  var LUCKY_FX = { pink: { fx: "kami", nums: [1, 4, 5, 7] } };
  var KAMI_ON = params.get("kami") !== "0";
  function isLuckyHit(key, hit) {
    var t = LUCKY_FX[key];
    if (!t || !KAMI_ON) return false;
    var combo = slotCombo(hit);
    return combo.length > 0 && combo.every(function (n) { return t.nums.indexOf(n) >= 0; });
  }

  /* ══════════ 的中の「種別」で決まる枠（9/4 Naoto指示＝役物の輝きスキン） ══════════
     演出を決める4つ目の軸。「誰が」（MEMBER_RATES）「2人揃ったか」（pairEffectOf）
     「どんなレースを」（GIRLS_FX / LOWODDS_FX）に続く「**どんな当たり方をしたか**」。
       青の万車的中     → 🌈虹の役物（yakumono_rainbow）
       青のnote的中     → 🥇金の役物（yakumono_gold）＝**金一択**（アジャストとの抽選をしない）
       それ以外（通常） → 従来どおり yakumono / adjust の50/50（MEMBER_RATES）
     ⚠️**noteの万車は虹が優先**（9/4 Naoto指示）＝万車を先に見る。
        理由＝万車のほうが珍しく、バッジ・枠パルスも「note＝黄金／万車＝レインボー」で
        万車が上書きする既存の語彙に合わせる（画面全体で色の意味が食い違わない）。
     ⚠️色は青だけ＝役物は青の個人演出。他の色のnote/万車的中は今までと1文字も変わらない。
     優先順位＝?fx=強制 > ダブル的中の共演 > FX_PIN > ギャル神 > オリハルコン > **この表**
              > MEMBER_RATESの抽選（＝ハイタッチ・ギャル神が上・9/4 Naoto了承）
     ⚠️MEMBER_RATESにもFX_KNOWNにも書かない（galgod/ori/hitouchと同じ安全弁＝
       書くと**通常の的中でも金や虹が出てしまう**） */
  var KIND_FX = { blue: { manche: "yakumono_rainbow", note: "yakumono_gold" } };
  function kindFxFor(key, hit) {
    var t = KIND_FX[key];
    if (!t || !hit) return "";
    if (hit.manche && t.manche) return t.manche; // 万車が先＝noteの万車は虹（9/4 Naoto指示）
    if (hit.note && t.note) return t.note;
    return "";
  }

  /* ══════════ 確率テーブルから1つ引く仕組み（8/27） ══════════
     ⚠️ここは**仕組み**＝確率を変えるときに触る場所ではない（触るのはMEMBER_RATESの数字だけ）。
     ・引き方＝ハッシュの**下の桁**（% RATE_SCALE）で整数の当たり枠に落とす。
       ⚠️8/26の事故は上の桁（[0,1)正規化して帯で切る方式）を使ったのが原因＝上の桁は
         似たID（同じ場名）でほとんど動かず場ごとに偏る。下の桁はR番号・買い目で激しく動く＝
         一昨日から実績のある側。fxHashの仕上げ混ぜ（fmix32）と合わせて二重の保険。
     ・10000枠のうち「40%なら4000枠」と**数えて割り当てる**＝配分は統計でなく算数で合う。
     ・同じ的中IDなら常に同じ結果＝OBS全ソース・全シーンで同じ演出（8/26の決定性はここが担保）。
       ⚠️キーの並び順が引く結果を決める＝表の行を並べ替えると出る演出が変わる（確率は不変） */
  var RATE_SCALE = 10000; // 確率の分解能＝0.01%
  function weightedPick(id, rates) {
    var keys = Object.keys(rates), total = 0, i, w;
    for (i = 0; i < keys.length; i++) { w = rates[keys[i]]; if (w > 0) total += w; }
    if (!total) return "";
    var r = fxHash(String(id)) % RATE_SCALE, acc = 0;
    for (i = 0; i < keys.length; i++) {
      w = rates[keys[i]];
      acc += (w > 0 ? w : 0) / total * RATE_SCALE;
      if (r < acc) return keys[i] === "rain" ? "" : keys[i];
    }
    var last = keys[keys.length - 1];         // 端数の保険＝合計が100でない表でも必ず1つ返す
    return last === "rain" ? "" : last;
  }
  /* 表の自己検査（8/27）＝合計100か・演出名のタイプミスがないか。
     ⚠️OBSではコンソールが見えない＝これは補助。本当の関門は公開前の fxdisttest.js */
  /* ⚠️ここに hitouch・kanpai（ダブル的中の共演）は**入れない**。あれは2人揃って初めて成立する演出で、
     MEMBER_RATESに書いても「1人の的中で出る」ようにはならない（正しい置き場は pairEffectOf）。
     入れないでおくと、間違ってこの表に書いたときに未知の演出名として警告が出る＝安全弁
     ⚠️galgod（ギャル神・9/1）も同じ理由で**入れない**＝ガールズレース限定（正しい置き場はGIRLS_FX）。
     MEMBER_RATESに書くと通常レースでも出てしまう
     ⚠️ori（オリハルコンレース・9/2）も同じ理由で**入れない**＝低倍率限定（正しい置き場はLOWODDS_FX） */
  var FX_KNOWN = { rain: 1, yakumono: 1, slot: 1, sumo: 1, pray: 1, pray_ng: 1, tea: 1, nicha: 1,
    samba: 1, dance: 1, adjust: 1, peye: 1, thanks: 1, morotade: 1, entrance: 1 };
  function auditRates() {
    Object.keys(MEMBER_RATES).forEach(function (k) {
      var rates = MEMBER_RATES[k], sum = 0;
      Object.keys(rates).forEach(function (e) {
        sum += rates[e];
        if (!FX_KNOWN[e]) console.warn("[FX] 未知の演出名 " + k + "." + e + "（タイプミス？）");
      });
      if (Math.abs(sum - 100) > 0.01) console.warn("[FX] " + k + " の合計が " + sum + "%（100にすること）");
    });
  }
  auditRates();

  function pickEffect(key, hit, pairFx) {
    var force = window.__FX_FORCE || FX_FORCE;
    if (force && force !== "auto") return force === "rain" ? "" : force;
    /* ダブル的中の共演演出（8/28）＝**一時固定（FX_PIN）より優先**。
       理由＝ダブルは滅多に出ない特別枠なのに、戻し忘れた固定が生きていると黙って消える。
       「今だけ○○固定」の期間にたまたまダブルが出たら、そっちを見せたい（Naoto確認済み） */
    if (pairFx) return pairFx;
    if (FX_PIN[key]) return FX_PIN[key]; // 今だけの固定枠（上のFX_PIN参照・戻し忘れ注意）
    if (GIRLS_FX[key] && isGirlsHit(hit)) return GIRLS_FX[key]; // ガールズ限定枠＝ギャル神（9/1）
    if (LOWODDS_FX[key] && isLowOddsHit(hit)) return LOWODDS_FX[key]; // 低倍率限定枠＝オリハルコン（9/2）
    if (isLuckyHit(key, hit)) return LUCKY_FX[key].fx; // ラッキーナンバー限定枠＝神降臨（10/17）
    if (HIGHODDS_FX[key] && isHighOddsHit(hit)) return HIGHODDS_FX[key]; // 高倍率限定枠＝ムネオのなめんな（11/26・30倍以上）
    var kindFx = kindFxFor(key, hit); // 種別枠＝青の万車→虹の役物／note→金の役物（9/4・KIND_FX参照）
    if (kindFx) return kindFx;
    var rates = MEMBER_RATES[key];
    if (!rates) return "";               // 表に無い色＝名簿外＝既定のアイコン走行（従来動作）
    // IDが取れない経路（保険）だけ乱数。通常の的中は必ずid付き（derive.jsのhits）
    return weightedPick((hit && hit.id) ? hit.id : ("x" + Math.random()), rates);
  }

  /* ══════════ 選手リスペクト演出 "thanks"（8/23 Naoto案） ══════════
     「結果発表！！／3着 ○○選手！／2着 ○○選手！／1着 ○○選手！／おめざいます！！」をワイプの中に1枚ずつ出す。
     ⚠️8/25＝表彰台＋チビキャラ版を実装したが同日取りやめ（台に目が行って名前に注目が行かない懸念）。
       着順チップ＋車番チップ方式へ戻し、代わりに先頭の「結果発表！！」と🚴を追加した。
     ねらい＝的中演出が配信者だけを映すものになっているので、走った選手を出す面を1枚足す。
     （YouTube収益化の「独自の付加価値」・C社への説明材料としても使える）

     ⚠️8/23にNaoto指示で「映像中央の独立パネル」から**他と同じ枠の演出**へ作り直した。
       ・出る場所＝cam（ワイプ）の中。尺の流儀も他と同じ＝ENDで的中バッジにバトンを渡す
       ・違いは絵柄が特定の人に紐づかないこと＝誰の的中でも出せる「全員共通」の演出
       ・寸法は①(752×423)と②(544×404)で変わるので、文字は --thx-h（＝ワイプの高さ）基準で組む
     ✅8/25 本番の抽選に投入済み。✅8/26 配分＝全員20%（40/40/20・80/20）
       →✅8/27 確率はMEMBER_RATESに各色20%と明記（表方式・変えるならその数字だけ）
     ⚠️最後の札は8/25に「的中！！」→「おめざいます！！」へ変更（Naoto指定）。
       **誤字ではない**＝「おめでとうございます」に直さないこと。
       （副次効果＝hit-mainバッジ／ティッカー／サンバのキメ文字「的中」との文言重複も解消）
     ⚠️落車・失格のガードは入れていない（8/23判断）。1〜3着しか出さないので落車選手の名前は
       そもそも出ず、失格・降着はJSJ018の確定値に反映済みのため

     ⚠️8/23 Naoto指示で「1枚ずつ・バン！バン！バン！」に作り直した（一覧で並べるのをやめた）。
       **単独の札**が入れ替わる＝1枚しか出さないぶん字を大きく取れる＝544pxのワイプでも読める。
       切り替えのたびに叩きつけの閃光＋画面の揺れが入る。

     ══ 発表順＝**1着→2着→3着**（8/25夜 Naoto指示→8/26テスト確認で確定） ══
       ・競輪の実況・場内発表と同じ順を優先（視聴者の耳に馴染んだ順）。
         各着の扱い（色・回転・煽り）は**着順に紐づけたまま**＝1着は先頭でも金・ロングリーチ
       ・⚠️経緯＝8/23には逆の「3着→2着→1着」（表彰式型・弱→強のステップアップ）を
         いったん採用していた＝「盛り上がりなら321」という対立軸ごとNaoto判断で123に確定。
         変えるとき＝THX_STEPSの3行を丸ごと並べ替える（tier等の値は行に付けたまま動かす）
       ・色は **青→緑→金**＝期待度の階段。説明なしで伝わる唯一の共通言語
       ・溜めは **1着だけ長い**＝ロングリーチ。均等なテンポは緊張を生まない
       ・回転は 2→3→4回転。1着だけ「止まりかけてもう1回転」の煽り付き（擬似連・スベリ）
       ・最後の「的中！！」は **回転なし**（8/23 Naoto指示）＝大きく迫って一撃で止まる
     ⚠️煽りは必ず昇格で終わらせる（落とさない）。この演出は的中確定後にしか出ないので、
       パチンコ流の「煽って外す」を持ち込むと視聴者に「ハズレるかも」と誤読される
     ⚠️派手さは最後の「的中！！」に寄せ、選手の札は"格上げ"止まりにする。
       選手を役物のように振り回すとリスペクトの趣旨と衝突する

     THX_STEPS＝選手3枚の設計（配列の順＝出る順）
       idx  …r.order の添字（0＝1着）。⚠️ここを並べ替えるだけで順番が変わる
       tier …色の段（1:青 2:緑 3:金）→ CSSの .t1/.t2/.t3
       spin …回転量deg。⚠️360の倍数にすること（半端だと傾いたまま止まる）
       hold …その札を見せているms（次の札に変わるまで）。⚠️lag+bangより十分長く保つ
       bang …名前の登場アニメのms（--thx-bang でCSSへ渡す）
       lag  …着順チップが出てから名前が飛び込むまでのms（--thx-lag）。
              「3着は…（誰だ）…○○選手！」の読み順を作る溜め。⚠️0にすると同時に出て煽りにならない
       don  …叩きつけの瞬間が bang のどこか（0〜1）。揺れを鳴らすタイミング（実際は lag+bang*don）。
              ⚠️overlay.css の thxBang=68% / thxBangTease=82% / thxKimeIn=22% と対応。
                片方だけ動かすとズレる
       shk  …揺れの強さ倍率（--shk）／tease…止まりかけてもう1回転する */
  var THX_STEPS = [
    { idx: 0, tier: 3, spin: 1440, hold: 3200, bang: 1350, lag: 500, don: 0.82, shk: 1.7, tease: true },
    { idx: 1, tier: 2, spin: 1080, hold: 2100, bang: 950,  lag: 450, don: 0.68, shk: 1.1 },
    { idx: 2, tier: 1, spin: 720,  hold: 2800, bang: 950,  lag: 450, don: 0.68, shk: 0.8 }
  ];
  /* ⚠️最後の札（現在は3着）のholdが「おめざいます！！」までの間＝8/26 Naoto指示で1900→2800
     （123順にした際、最後の札が1着hold3200→3着hold1900になりキメまでが駆け足になっていた） */
  /* 最後の「的中！！」。spinなし＝回転しない・前置きも無いのでlagなし。
     色は既存バッジの区分（通常/note/万車）に接続 */
  var THX_KIME_STEP = { hold: 3000, bang: 750, lag: 0, don: 0.22, shk: 2.0 };
  /* 先頭の「結果発表！！」（8/25 Naoto指示）＝的中！！と同じ登場（thxKimeIn＝回転なしの一撃）。
     何が始まるのかを1枚で宣言してから1着に入る */
  var THX_INTRO = "結果発表！！";
  var THX_INTRO_STEP = { hold: 1400, bang: 750, lag: 0, don: 0.22, shk: 1.2 };
  var THX_FADE = 520;   // 退場ms
  /* ⚠️ENDがバッジまでの時間（fireHitFxがrainMsとして使う）＝1400+3200+2100+2800+3000＝約12.5秒
     （最長だったアジャスト10.3秒を超える。長いと感じたら INTRO と KIME の hold から削る） */
  var THX_KIME = "おめざいます！！";   // 8/25 Naoto指定。⚠️誤字ではない＝この表記のまま（直さない）
  var THX_SFX  = "選手！";     // 名前の後ろに付ける敬称＋感嘆
  /* 表示は1パターンに確定（8/25 Naoto実機確認）＝着順＋🚴＋車番＋フルネーム（均等）。
     旧・切替（?thxv＝名前だけ/決まり手・?thxn＝姓大名小/姓だけ）は撤去した＝
     URLパラメータの既定値で意図しないパターンが出る事故（テストで姓大が出た件）の根治 */
  /* thanks（結果発表）は全色共通の演出＝絵柄が人に紐づかないので誰の的中でも出せる（8/23）。
     ✅8/25 Naoto承認で本番投入（8/26＝各色20%指定→8/27に表方式へ）。
     ⛔8/29 Naoto指示で**全色0%＝封印中**（視聴者の反応が微妙だった）。
        止め方＝MEMBER_RATESのthanksを0にし、その分を個人演出へ等分で振った（合計100は維持）。
        **コードは生かしたまま**＝`?fx=thanks`・テスト接続（?gas=）では今までどおり出せる（見た目の作り込みは無駄にならない）。
        戻すとき＝MEMBER_RATESの数字だけを戻す（20に戻し、個人演出から同じだけ引く） */
  /** その札の前置き（着順チップ）→名前までの溜め。
      ⚠️CSSに渡す --thx-lag と揺れのタイミング計算の両方でこれを使う（片方だけだとズレる） */
  function thxLagOf(st) { return st.lag || 0; }

  function thxTimes() {
    var kime = THX_INTRO_STEP.hold;   // 結果発表！！＋選手3枚を見せ切ったところ＝「的中！！」が出る時刻
    for (var i = 0; i < THX_STEPS.length; i++) kime += THX_STEPS[i].hold;
    return { KIME: kime, END: kime + THX_KIME_STEP.hold,
      GONE: kime + THX_KIME_STEP.hold + THX_FADE };
  }

  /** 的中したレースの1〜3着を返す（揃わなければnull）。
      ⚠️結果のnamesはあれば使うが**期待しない**（8/25 Naoto指摘＝実運用は自動取得を待たず
        着順＋払戻だけの手入力で確定する→namesは空のまま・後からのスクレイプでも上書きされない）。
        名前は出走表（fullNameOf）から着順の車番で引くのが主経路。それも引けなければ「〇番車」＝
        選手名を作り話にしない。誤表示はリスペクトの真逆になるため */
  function thxResult(hit) {
    var p = String(hit && hit.id).split("|");      // id＝場|R|配信者|式別|組合せ
    if (p.length < 5) return null;
    var r = state.results[p[0] + "|" + p[1]];
    if (!r || !r.order || r.order.length < 3) return null;  // 2車単だけの結果などでは出さない
    return r;
  }

  /** 着順札のラベル（8/27 FB148）。同着＝結果に orders（並び2通り）があるとき、
      同着になった着位は同じ数字を2枚出す（2着同着なら「1着・2着・2着」＝そのレースに3着は存在しない）。
      判定＝2本の並びのどこが入れ替わっているか。
      ⚠️3着同着（1着5・2着2・3着が3と4）は札が3枚しかなく同着の相手を出す枠が無い＝ラベルは通常のまま
        （出るのは orders[0] 側の1人）。ここを変えるなら札を4枚にする設計変更が要る */
  function thxPosLabels(r) {
    var base = ["1着", "2着", "3着"];
    var os = r && r.orders;
    if (!os || os.length < 2 || !os[0] || !os[1]) return base;
    var a = os[0], b = os[1];
    if (a.length < 3 || b.length < 3) return base;
    if (a[0] !== b[0] && a[1] !== b[1] && a[2] === b[2]) return ["1着", "1着", "3着"]; // 1着同着
    if (a[0] === b[0] && a[1] !== b[1] && a[2] !== b[2]) return ["1着", "2着", "2着"]; // 2着同着
    return base;
  }

  function spawnThanks(cam, key, hit) {
    var old = cam.querySelector(".fx-thx");
    if (old) old.parentNode.removeChild(old);
    var r = thxResult(hit);
    if (!r) return;
    var T = thxTimes();
    var idp = String(hit.id).split("|");   // id＝場|R|配信者|式別|組合せ → 出走表を引く鍵

    /* 札は5枚（結果発表！！・3着・2着・1着・おめざいます！！）。全部DOMに置いて .on を付け替えて1枚ずつ見せる。
       ⚠️display:none で隠さない：幅が測れなくなって fitThxNames が効かない
       尺と回転は札ごとに違うので、インライン style で各札に持たせる
       （あとから付けると .on を足した瞬間のアニメに間に合わないことがある） */
    var posLabel = thxPosLabels(r); // 同着なら「1着・2着・2着」等（8/27 FB148）
    // 先頭＝結果発表！！（8/25）。class kime＝的中！！と同じ登場（回転なしの一撃）を使い回す。
    // k-* は付けない＝色は基本の金のまま（虹・黄金は本物の的中！！だけの格）
    var cards = ['<div class="thx-card kime" style="--thx-bang:' + THX_INTRO_STEP.bang + 'ms">' +
      '<div class="thx-kime">' + esc(THX_INTRO) + '</div></div>'];
    THX_STEPS.forEach(function (st) {
      var car = r.order[st.idx];
      // 名前の優先順（8/25）：結果に入っていれば最優先（自動取得済み・手で直した場合）
      // →出走表から車番で引く（★実運用の主経路＝手入力確定はnamesが空のため）→「○番車」
      var nm = (r.names && r.names[st.idx]) || fullNameOf(idp[0], idp[1], car) || (car + "番車");
      // 並び＝着順→🚴→車番（8/25）。名前＝フルネーム均等（8/25確定・切替なし）
      cards.push('<div class="thx-card t' + st.tier + (st.tease ? " tease" : "") +
        '" style="--thx-bang:' + st.bang + 'ms;--thx-spin:' + st.spin + 'deg;--thx-lag:' +
        thxLagOf(st) + 'ms">' +
        '<div class="thx-head"><span class="thx-pos">' + posLabel[st.idx] + '</span>' +
        '<span class="thx-bike">🚴</span>' +
        '<i class="thx-car c' + car + '">' + car + '</i></div>' +
        '<div class="thx-name">' + esc(nm) + '<span class="sfx">' + THX_SFX + '</span></div></div>');
    });
    // 的中！！＝回転なし。色は既存バッジと同じ区分（万車＝虹／note＝黄金／通常＝金）
    cards.push('<div class="thx-card kime ' +
      (hit.manche ? "k-manche" : (hit.note ? "k-note" : "k-normal")) +
      '" style="--thx-bang:' + THX_KIME_STEP.bang + 'ms">' +
      '<div class="thx-kime">' + esc(THX_KIME) + '</div></div>');

    var box = document.createElement("div");
    box.className = "fx-thx" + (key ? " m-" + key : "");
    // 文字はワイプの高さ基準で組む＝①(752×423)でも②(544×404)でも同じ見え方になる
    box.style.setProperty("--thx-h", (cam.clientHeight || 400) + "px");
    box.innerHTML = '<div class="thx-stage">' + cards.join("") + '</div>';
    cam.appendChild(box);
    fitThxNames(box, cam);

    var stage = box.querySelector(".thx-stage");
    var els = box.querySelectorAll(".thx-card");
    var plan = [THX_INTRO_STEP].concat(THX_STEPS, [THX_KIME_STEP]);
    var gen = fxGen;
    var at = 0;
    plan.forEach(function (st, n) {
      var showAt = at;
      at += st.hold;
      setTimeout(function () {
        if (gen !== fxGen || !box.parentNode) return;
        stage.style.setProperty("--shk", st.shk);
        for (var j = 0; j < els.length; j++) els[j].classList.toggle("on", j === n);
        // 揺れは「クルクル」の途中ではなく着弾（ドン！）の瞬間に鳴らす＝閃光と同時。
        // ⚠️着順チップの前置き（lag）ぶん後ろにずれる＝CSSに渡している値と必ず揃える（thxLagOf）
        setTimeout(function () {
          if (gen !== fxGen || !box.parentNode) return;
          // 毎回鳴らし直す＝クラスを外して強制リフローしてから付け直す
          stage.classList.remove("shake");
          void stage.offsetWidth;
          stage.classList.add("shake");
        }, thxLagOf(st) + Math.round(st.bang * st.don));
      }, showAt);
    });
    setTimeout(function () { if (gen === fxGen) box.classList.add("out"); }, T.END);
    setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, T.GONE);
  }

  /** はみ出す時だけ縮める（的中バッジの fitHitBadge と同じ流儀）。
      8/25に名前を「結果発表！！」と同格（.24h）へ拡大したので、②の544px幅では長い名前が
      普通にあふれる＝この縮小が常用の前提になった。
      ・名前3枚＝札ごとに字の大きさが変わるとチカチカするので、1枚でもあふれたら3枚まとめて縮める
      ・kime札（結果発表！！／おめざいます！！）＝文言が違い同時に見えないので1枚ずつ縮める
        （「おめざいます！！」8字は②では確実にあふれる＝ここが吸収する） */
  function fitThxNames(box, cam) {
    if (!cam.clientWidth) return;
    var names = box.querySelectorAll(".thx-name");
    for (var step = 0; names.length && step < 6; step++) {
      var over = false;
      for (var i = 0; i < names.length; i++) {
        if (names[i].scrollWidth > names[i].clientWidth + 1) { over = true; break; }
      }
      if (!over) break;
      var next = Math.round((parseFloat(getComputedStyle(names[0]).fontSize) || 30) * 0.9);
      for (var j = 0; j < names.length; j++) names[j].style.fontSize = next + "px";
    }
    var kimes = box.querySelectorAll(".thx-kime");
    for (var k = 0; k < kimes.length; k++) {
      for (var s = 0; s < 6 && kimes[k].scrollWidth > kimes[k].clientWidth + 1; s++) {
        var f = Math.round((parseFloat(getComputedStyle(kimes[k]).fontSize) || 40) * 0.9);
        kimes[k].style.fontSize = f + "px";
      }
    }
  }

  /* ══════════ 演出の掃除（8/23 Naoto依頼「次の演出を押したら前のは消える」）══════════
     ⚠️本番の fireHitFx からは呼ばない。理由2つ：
       ①fireHitFx は slot a/b それぞれで呼ばれる＝中で呼ぶと片方がもう片方を消す
       ②本番では別々の配信者が別レースを同時に的中させることがあり、
         後の的中が前の演出を消す挙動は望ましくない
     fxGen＝世代番号。掃除のたびに繰り上げ、掃除前に予約された setTimeout は
     自分の世代と違えば何もしない（止められないタイマーの空振り対策） */
  /* ══════════ ギャル神（9/1 Naoto案・青のガールズレース限定＝GIRLS_FX） ══════════
     ⓪光に包まれてスタート（v5）＝白金の光レイヤー（.fx-galgod-open）が全面を覆い、OPEN_HOLD後に
       OPEN_FADEかけて明ける＝光の中から階段が見えてくる。歩き出しは明け55%（.climbクラス）
     ①階段パン＝画像を幅100%で置くと縦が必ず余る（全ワイプ・全画面とも横長）ので、
       下端合わせ（--y0＝マイナス）から上端0へtranslateY＝視点が駆け上がって見える。
       同時にscale1→1.35（origin上端中央＝頂上の光へ寄る）＋歩幅の縦揺れ（ggBob）＋光のせり上がり
     ②白フラッシュの真っ白の瞬間（T.REVEAL）に玉座へ差し替え＝つなぎ目を見せない
     ③玉座＝③の16:9全景をカバーで敷いて降臨（9/1夜 Naoto「ワイプ画面を大きく使って」＝
       ②の縦長顔アップから差し替え）→ゆっくりズームアウトで着座
     ④「ギャル神」＝**支給④の金塊（文字ごと3Dレンダリング・v7で画像化）**が上からワイプ中央
       （48%）までゆっくり降下（ggDrop・1.7秒＝照り返しスイープ＋きらめき星つき）。
       金の羽＝支給⑤（v7で画像化）が玉座の降臨と同時から降り続ける
     尺＝GALGOD_BASE／見た目＝overlay.cssの.fx-galgod群 */
  function spawnGalgod(cam, key) {
    var old = cam.querySelector(".fx-galgod");
    if (old) old.parentNode.removeChild(old);
    var T = galgodTimes();
    var cw = cam.clientWidth || 400, ch = cam.clientHeight || 300;
    var sh = Math.round(cw / GALGOD_AR_S);  // 階段＝幅100%時の縦px（必ずch超＝全ワイプ横長）
    // 玉座③＝16:9の全景＝カバーで敷く（足りない方に合わせて拡大・中央寄せ）。
    // ①トーク/全画面は比率がほぼ同じ＝ほぼ等倍で全景がそのまま入る。②(約4:3)は左右を少し切るだけ
    var th = Math.max(ch, Math.round(cw / GALGOD_AR_T));
    var tw = Math.round(th * GALGOD_AR_T);
    var box = document.createElement("div");
    box.className = "fx-galgod m-" + key;
    box.style.setProperty("--gw", cw + "px");
    box.style.setProperty("--gsh", sh + "px");
    box.style.setProperty("--gtw", tw + "px");
    box.style.setProperty("--gth", th + "px");
    box.style.setProperty("--y0", (ch - sh) + "px");           // 階段の開始位置＝下端合わせ
    box.style.setProperty("--ty", -Math.round((th - ch) / 2) + "px"); // 玉座＝縦の余りは中央寄せ
    box.style.setProperty("--bob", Math.max(4, Math.round(ch * 0.02)) + "px"); // 歩幅の縦揺れ量
    box.style.setProperty("--climb", (GALGOD_BASE.CLIMB / 1000) + "s");
    box.style.setProperty("--openfade", (GALGOD_BASE.OPEN_FADE / 1000) + "s");
    box.style.setProperty("--flash", ((GALGOD_BASE.FLASH_IN + GALGOD_BASE.FLASH_OUT) / 1000) + "s");
    box.style.setProperty("--drop", (GALGOD_BASE.DROP / 1000) + "s");
    var fs = Math.round(ch * 0.22);                            // きらめき星・影のem基準（v7で文字は廃止）
    box.style.setProperty("--fs", fs + "px");
    // 金塊④の表示寸法＝幅82%を上限に、高さ45%相当まで大きく（v7＝支給画像・文字入り）
    var giw = Math.round(Math.min(cw * 0.82, ch * 0.45 * GALGOD_AR_I));
    var gih = Math.round(giw / GALGOD_AR_I);
    box.style.setProperty("--giw", giw + "px");
    box.style.setProperty("--gih", gih + "px");
    // 着地＝ワイプの48%（9/1夜 Naoto「文字はもっと下まで降りてきていい」＝玉座③は顔が上1/4に
    // 小さく入る全景なので、中央まで降ろしても顔に被らない）。降下開始位置は画面上端の外＝
    // 着地点までの距離をpxで渡す（%だと自身の高さ基準になり上端から入って来ない）。
    // 1.15＝金塊の高さより少し大きい安全マージン
    box.style.setProperty("--dropy0", -Math.round(ch * 0.48 + gih * 1.15) + "px");
    box.innerHTML =
      '<div class="fx-galgod-walk"><i class="fx-galgod-stairs"></i></div>' +
      '<i class="fx-galgod-glow"></i>' +
      '<i class="fx-galgod-throne"></i>' +
      '<div class="fx-galgod-feas"></div>' + // 金の羽の降り場（v6・.feaが付くまでdisplay:none）
      '<div class="fx-galgod-flash"></div>' +
      '<div class="fx-galgod-open"></div>' + // ⓪の光＝最初は真っ白・opened で明けて階段が見えてくる（v5）
      '<div class="fx-galgod-title"><span>' + // span＝支給④の金塊画像（文字入り・v7でCSS文字は廃止）
        '<i class="gg-spark s1"></i><i class="gg-spark s2"></i><i class="gg-spark s3"></i>' +
      '</span></div>'; // spark＝金塊の面のきらめき（9/1夜v4）
    /* 金の羽（9/1夜v6 Naoto「金色の羽が降ってくる演出とか追加できたりする？笑」）＝
       キメの間じゅう降り続ける。個体差（位置・大きさ・落下/ひらひらの周期・出遅れ）は乱数で
       ばらまく＝見た目だけの乱数なので決定性は不要（spawnRainと同じ扱い）。
       落下距離--fallはpx（%だと自身の高さ基準で画面を渡り切れない）。ループはinfinite＝
       .fea（着地間際）から.out（退場フェード）まで途切れず降る */
    var feas = box.querySelector(".fx-galgod-feas");
    for (var fi = 0; fi < 10; fi++) { // 16→10枚（9/1夜 Naoto「もうすこし減らしてOK」）
      var fea = document.createElement("i");
      fea.className = "gg-fea";
      var fsz = Math.round(ch * (0.11 + Math.random() * 0.07)); // --fsz＝羽⑤の表示幅（v7＝横長画像）
      fea.style.left = (2 + Math.random() * 94) + "%";
      fea.style.top = (-fsz * 2) + "px";
      fea.style.setProperty("--fsz", fsz + "px");
      fea.style.setProperty("--fall", (ch + fsz * 3) + "px");
      fea.style.setProperty("--fdur", (2.8 + Math.random() * 1.8).toFixed(2) + "s");
      fea.style.setProperty("--fdel", (Math.random() * 2.5).toFixed(2) + "s");
      fea.style.setProperty("--fsw", (1.1 + Math.random() * 0.8).toFixed(2) + "s");
      fea.style.setProperty("--flip", Math.random() < 0.5 ? "-1" : "1"); // 左右反転の個体差
      fea.innerHTML = "<b></b>"; // b＝ひらひら層（揺り戻し＋回転）・親＝落下層
      feas.appendChild(fea);
    }
    if (fxLite(cam)) box.classList.add("lite"); // 大きい箱＝羽のグロー（filter）を落とす（8/30の流儀）
    cam.appendChild(box);
    setTimeout(function () { box.classList.add("opened"); }, T.OPENED); // 光が明け始める
    setTimeout(function () { box.classList.add("climb"); }, T.CLIMB_START); // 歩き出し（パン・揺れ・光のせり上がり）
    setTimeout(function () { box.classList.add("flash"); }, T.FLASH);
    setTimeout(function () { box.classList.add("revealed"); }, T.REVEAL);
    setTimeout(function () { box.classList.add("title-on"); }, T.TITLE);
    setTimeout(function () { box.classList.add("fea"); }, T.FEA); // 金の羽＝金塊の降下と同時（v6改）
    setTimeout(function () { box.classList.add("out"); }, T.END);
    setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, T.GONE);
  }

  var fxGen = 0;
  var FX_ROOTS = ".hit-rain, .fx-yak, .fx-slot, .fx-schar, .fx-sumo, .fx-pray, .fx-tea, .fx-moro," +
    " .fx-ori, .fx-adj, .fx-samba, .fx-dance, .fx-ent, .fx-peye, .fx-galgod, .fx-thx, .fx-ht, .hit-fx-badge, .fx-proto-host, .fx-nmn, .nall-card";
  function clearHitFx() {
    fxGen++;
    badgeLive = {}; // §157 消したバッジは追いかけない
    var nodes = document.querySelectorAll(FX_ROOTS);
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].parentNode) nodes[i].parentNode.removeChild(nodes[i]);
    }
    var cams = document.querySelectorAll(".cam");
    // 掃除対象＝2つの表の色キーの合併（片方にしか無い色でも m-<色> を残さない・8/27）
    var keys = Object.keys(MEMBER_FX).concat(Object.keys(MEMBER_RATES));
    for (var j = 0; j < cams.length; j++) {
      cams[j].classList.remove("hit-fx", "hit-fx-note", "hit-fx-manche");
      for (var k = 0; k < keys.length; k++) cams[j].classList.remove("m-" + keys[k]);
    }
    // 予想帯の買目強調も一緒に落とす。強調が無いときは描き直さない
    // （＝stateが来る前に叩かれても renderPreds に入らないようにする保険）
    if (hitGlows.length) { hitGlows = []; renderPreds(); }
    if (slHit) { slHit = null; renderStartList(); } // §54 出走表の光と一時切替も一緒に落とす
  }
  window.__clearHitFx = clearHitFx;   // 検証ハーネス（fxlab）から叩く

  /* ══════════ 演出の出し先（8/30・試作→万車の本番機能に昇格）══════════
     バッジ・枠パルス＝**常にワイプ**（fxWipes）。前奏（走行・専用演出）だけが出し先を選べる：
       本番＝**万車的中のとき全画面ホスト**（fxStageHost・8/30 Naoto決定「前奏だけ全画面」＝
             放送画面を長く覆わない。35秒残るバッジ・虹パルスは従来どおりワイプ側）
       ラボ＝window.__FX_HOST で任意に上書き（fxlabだけが立てる・""＝ワイプを明示）
     ⚠️undefined と "" を区別する＝undefined「ラボ外（＝本番）」／""「ラボがワイプを指定」。
       truthy判定に書き換えると、ラボで万車×ワイプの見比べができなくなる。 */
  function fxWipes(slot) {
    var out = [];
    // ③レース展開でも発火させる（8/12・③結果・的中シーンを消したため。要件§11.2）
    ["np-talk-", "np-race-", "np-result-", "np-ad-", "np-tk-"].forEach(function (p) {
      var el = $(p + slot);
      if (!el) return;
      var cam = el.closest(".cam");
      if (cam) out.push(cam);
    });
    return out;
  }

  /* 万車＝全画面の対象シーン。**⑤広告・④待機は除外＝FB149と同じ判断**
     （案件表示義務のある画面を覆わない・無人画面の挙動を変えない）→従来どおりワイプへ。
     **②レース観戦も除外（8/30夜・本番初出動の実測でNaotoが発見）**＝福岡の実OBSでは
     「レース映像」ソースがオーバーレイより**上**に積まれている（設計JSONは「映像が下・穴から
     見せる」だが、映像ウィンドウの位置合わせは映像が見えないとできない＝上に置くのが運用上の
     必然で、実機はそうなっていた）。ブラウザソースの中のz-indexでは**他のOBSソースの上には
     絶対に出られない**＝役物がレース映像の裏に隠れた（21:41実見・全画面演出すべてに共通の構造）。
     ②はワイプ演出に落とす。FB149の自動切替（的中の瞬間に②→①トーク）が効けば全画面は①で出る
     ＝**②ソースの「ページの権限」設定（福岡の残タスク）がその前提**。
     ⚠️raceをここへ戻すのは、福岡の②でオーバーレイが最上段になったのを実機で確認してから。
     &fsfx=0 ＝OBS側だけで止める緊急の逃げ道（&hitscene=0 と同型・コンソール設定は作らない） */
  var FSFX_OFF = params.get("fsfx") === "0";
  var FSFX_SCENES = { talk: 1, result: 1, tenkai: 1 };
  function fxStageHost(hit) {
    var mode = window.__FX_HOST !== undefined
      ? window.__FX_HOST
      : (hit && hit.manche && !FSFX_OFF && FSFX_SCENES[SCENE] ? "full" : "");
    return mode ? protoHost(mode) : null;
  }

  /* ステージ直下に「大きなワイプ」を1枚作り、そこへ**本番と同じ spawn 系**を撃たせる。
     演出はどれも cam.clientWidth/clientHeight から寸法を逆算しているので、箱を大きくすれば
     絵も文字も**引き伸ばしではなくネイティブに大きく**なる（transform拡大ではない＝ボケない）。
       full … 1920×1080（全画面）＝**本番の万車はこれ**
     ⚠️8/30に「帯（1920×756・ヘッダーと下段を残す案）」も並べて見比べたが、Naoto確認の結果
       **全画面で問題なし→帯は不要**と判断して削除した。**復活させない**（hosttestが行数を固定）。
     ⚠️箱を**全幅**にしてあるのは、横に歩いて入る演出（走行・お茶・相撲・サンバ）が
       `.cam`のoverflow:hiddenで切られるため。中央寄せの狭い箱だと、キャラが画面の途中から
       湧いて出たように見えて、案そのものより先に違和感が立つ。
     箱には class="cam" を付ける＝バッジのフィット等が本番と同じ経路で走る。 */
  var PROTO_SIZES = { full: [1920, 1080] };
  function protoHost(mode) {
    var sz = PROTO_SIZES[mode];
    var stage = $("stage");
    if (!sz || !stage) return null;
    var el = document.getElementById("fx-proto-host");
    if (!el) {
      el = document.createElement("div");
      el.id = "fx-proto-host";
      el.className = "cam fx-proto-host";   // camクラス＝枠パルス等を本番と同じCSSで受ける
      stage.appendChild(el);
    }
    el.style.width = sz[0] + "px";
    el.style.height = sz[1] + "px";
    el.style.left = Math.round((1920 - sz[0]) / 2) + "px";
    el.style.top = Math.round((1080 - sz[1]) / 2) + "px";
    return el;
  }

  function fireHitFx(slot, hit, rc, pairFx) {
    if (NALL) nallHide(); // #29 新しい的中が先
    hitSceneSwitch(hit);   // 的中演出はトークの大きいワイプで見せる（8/29 FB149）
    var key = memberKey(rc);
    // ⚠️pairFxは色キーが無い人には立たない（pairFxForが両者の色キーを要求する）＝keyなしでも安全
    var eff = pickEffect(key, hit, pairFx);
    var gen = fxGen;
    if (hit.manche && hit.racerName) cuManche[hit.racerName] = Date.now(); // §159 次のカウントアップは「大きい的中」の音
    // スロットは当たり目の数字そのものを見せる演出。車番が取れない的中（手動追加）では
    // 数字を作り話にせず、既定のアイコン走行に落とす
    var combo = (eff === "slot" || eff === "kami") ? slotCombo(hit) : [];
    if ((eff === "slot" || eff === "kami") && !combo.length) eff = ""; // 神降臨も当たり目が要る（?fx=kami の手動追加など）
    // 選手リスペクトは結果の1〜3着が要る。揃わない的中では既定のアイコン走行に落とす
    if (eff === "thanks" && !thxResult(hit)) eff = "";
    // バッジまでの待ち時間＝その人の前奏の長さ。専用演出は退場開始と同時に出す（消えきるのを待たない）
    // ⚠️役物は金/虹（9/4）も尺が同じ＝一族まとめて yakSkinOf で判定する（キーを足すたびに書き足さない）
    var rainMs = yakSkinOf(eff) !== null ? yakTimes().END
      : eff === "slot" ? slotTimes(combo.length).END
      : eff === "sumo" ? sumoTimes().END
      // ⚠️pray_ngも尺はprayと共通（8/31）。9/1まで抜けていて、眼鏡なしの回だけバッジが
      //    約1.4秒早く（既定の4500msで）出ていた＝もろたで追加のついでに修正
      : eff === "pray" || eff === "pray_ng" ? prayTimes().END
      : eff === "morotade" ? moroTimes().END
      : eff === "namenna" ? nmnTimes().END   // ギャンブラーなめんな（11/26・黄の30倍以上）
      : eff === "ori" ? oriTimes().END
      : eff === "kami" ? kamiTimes(combo.length).END   // 神降臨（10/17・ピンクのラッキーナンバー限定）
      : eff === "tea" ? teaTimes().END
      : eff === "nicha" ? nichaTimes().END
      : eff === "samba" ? sambaTimes().END
      : eff === "dance" ? danceTimes().END
      : eff === "entrance" ? entTimes().END   // プロレス入場（9/15・赤の3つ目）
      : eff === "adjust" ? adjTimes().END
      : eff === "peye" ? peyeTimes().END
      : eff === "galgod" ? galgodTimes().END
      : eff === "thanks" ? thxTimes().END
      // ペア演出（ハイタッチ／乾杯・9/11）は尺が共通＝PAIR_FXにある名前をまとめて拾う
      : pairFxOf(eff) ? htTimes().END
      : (key ? fxConf(key).rainMs : 0);
    // 遠隔自動更新（autoupdate.js・要件§12）への「演出中」通知＝force時はこの時刻まで待つ。
    // rainMs＝バッジが出るまで／HIT_FX_MS＝バッジ・買目強調の持続
    window.__fxUntil = Math.max(window.__fxUntil || 0, Date.now() + rainMs + HIT_FX_MS);
    window.__fxBadgeAt = Math.max(window.__fxBadgeAt || 0, Date.now() + rainMs); // 前奏が終わりバッジが出る時刻（回収のピコーンが待つ・9/25）
    if (STKWAIT && hit.racerName) stkHold[hit.racerName] = Date.now() + rainMs + HIT_FX_MS; // #30 札はバッジが消えてから
    var wipes = fxWipes(slot);
    var stage = fxStageHost(hit);
    /* バッジ・枠パルス＝**常にワイプ**（8/30 Naoto決定「前奏だけ全画面」＝35秒残るのはこちら側
       だけ。全画面ホストには前奏が終わったあと何も残らない） */
    wipes.forEach(function (cam) { hitCamOn(cam, hit, key); });
    /* 掃除（clearHitFx）が挟まったらバッジは出さない＝消したのに後から出る事故を防ぐ。
       §157（10/18 Naoto）バッジは「出る瞬間に当てた人がいる席」のワイプに出す＝前奏の途中で席替えしても、
       前奏は元の席でやり切り、バッジから新しい席へ（前奏の枠の光は元の席から外す）。&badgefollow=0 で旧（元の席のまま） */
    setTimeout(function () {
      if (gen !== fxGen) return;
      var now = BADGEFOLLOW ? (slotOfRacer(hit.racerName) || slot) : slot;
      if (now !== slot) wipes.forEach(function (cam) { hitCamOff(cam, key); });
      showBadgeAt(now, hit, key, HIT_FX_MS);
    }, rainMs);
    /* 前奏＝アイコンの走行（8/7 FB65）／専用演出のメンバーは走行を出さない
       （役物FB82・スロットFB83・相撲FB86・念仏FB88）。
       万車＝全画面ホスト**1枚だけ**に出す（5シーンぶん撒かない・fxStageHostのコメント参照） */
    (stage ? [stage] : wipes).forEach(function (cam) {
      if (yakSkinOf(eff) !== null) spawnYakumono(cam, key, yakSkinOf(eff)); // 役物＝従来/金/虹（9/4）
      else if (eff === "slot") spawnSlot(cam, key, hit, combo);
      else if (eff === "sumo") spawnSumo(cam, key, hit);
      else if (eff === "pray" || eff === "pray_ng") spawnPray(cam, key, eff === "pray_ng");
      else if (eff === "morotade") spawnMorotade(cam, key, rc);  // もろたで（9/1・黄の3つ目＝相方の名前入り）
      else if (eff === "namenna") spawnNamenna(cam, key, hit);  // ギャンブラーなめんな（11/26・黄の30倍以上＝動画）
      else if (eff === "ori") spawnOri(cam, key, hit);           // オリハルコン（9/2・橙の低倍率限定）
      else if (eff === "kami") spawnKami(cam, key, hit, combo);  // 神降臨（10/17・ピンクのラッキーナンバー限定）
      else if (eff === "tea") spawnTea(cam, key);
      else if (eff === "nicha") spawnTea(cam, key, "nicha");  // ニチャー（8/29・お茶の派生＝歩きは共通）
      else if (eff === "samba") spawnSamba(cam, key, rc && rc.name);
      else if (eff === "dance") spawnDance(cam, key);   // ダンス（8/25・赤の2つ目）
      else if (eff === "entrance") spawnEntrance(cam, key); // プロレス入場（9/15・赤の3つ目。9/24にタイトル廃止＝名前は使わない）
      else if (eff === "adjust") spawnAdjust(cam, key);
      else if (eff === "peye") spawnPeye(cam, key, hit);       // ピーターズ・アイ（8/25・的中目はスロットと同源）
      else if (eff === "galgod") spawnGalgod(cam, key);        // ギャル神（9/1・青のガールズレース限定）
      else if (eff === "thanks") spawnThanks(cam, key, hit);   // 全員共通（8/23）
      // ダブル的中の共演（8/28ハイタッチ／9/11乾杯）＝PAIR_FXの表が素材だけを差し替える
      else if (pairFxOf(eff)) spawnPairFx(cam, eff);
      else if (key) spawnRain(cam, key);
    });
  }
  /* 連続的中（9/26 Naoto・要件定義§22）＝この的中が「その人の何連続目の的中か」。2以上なら的中バッジを「N連続的中！」に。
     ・数えるのは**その人が買目を入れたレース**（点数＞0）で**結果が出たもの**を**発走時刻の順**に並べ、このレースから遡って
       買目の的中（俺たち目だけの的中は数えない・トリガミは数える）が何回続いているか
     ・結果の出ていないレースは飛ばす（あとで外れと分かっても出た表示は取り消さない）／買目を入れていないレースは途切れさせない
     ・範囲＝その人のその日の全部（昼夜で分けない）。手動追加の的中（manual-N）はレースが分からないので数えない */
  function hitStreakOf(hit) {
    var p = String(hit && hit.id || "").split("|");
    if (p.length < 5 || !state) return 0;
    return streakAt(p[2], p[0] + "|" + p[1]);
  }
  /* §173（10/26 Naoto）結果待ちのレースの扱いを変える＝**後に発走したレースの結果が入ったら、それより前に発走して
     まだ結果が入っていない（買目を入れた）レースは外れとみなして連続を切る**。
     きっかけ＝3連続中にA場5Rの外れの結果が遅れ、その間に後から走ったB場5Rの的中が「4連続的中！」と出た。
     間違えるなら少なく言う側へ（多く言った表示は取り消せない・少なく言った分は結果が入れば常時表示が数え直す）。
     時刻表に発走時刻が無いレースはこの判定に使わない（いつ走ったか分からない）。&stkpend=0 で旧（結果待ちは飛ばす） */
  var STKPEND = params.get("stkpend") !== "0";
  function stkSecOf(key) {
    var s = raceStartSecOf(key);
    if (s !== null) return s;
    var d = new Date((state.results[key] || {}).settledAt || 0); // 時刻表に無いレース＝結果を確定した時刻で代用
    return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
  }
  /** pid（配信者ID）の、レース target の時点の連続的中数（target 自体が的中でなければ 0） */
  function streakAt(pid, target) {
    if (!state || !state.results || !state.results[target]) return 0;
    var tSec = stkSecOf(target), list = [];
    Object.keys(state.preds || {}).forEach(function (key) {
      if (!((state.preds[key] || {}).byRacer || {})[pid]) return;
      if (!(window.Derive.resolvePred(state, key, pid).points > 0)) return;       // 買目を入れたレースだけ
      if (!state.results[key]) {                                                   // 結果の出ていないレース
        // §173 このレースより前に発走した結果待ち＝外れとみなす（旧＝飛ばす）
        var ps = STKPEND && key !== target ? raceStartSecOf(key) : null;
        if (ps !== null && ps < tSec) list.push({ key: key, sec: ps, pending: true });
        return;
      }
      var sec = stkSecOf(key);
      if (key !== target && sec > tSec) return;                                    // このレースより後に発走したものは見ない
      list.push({ key: key, sec: sec });
    });
    // このレース自体に買目が無い（俺たち目だけの的中）＝連続の対象外（普通の「的中！」）
    if (!list.some(function (x) { return x.key === target; })) return 0;
    list.sort(function (a, b) { return a.sec - b.sec || (a.key === target ? 1 : b.key === target ? -1 : 0); });
    var n = 0;
    for (var i = list.length - 1; i >= 0; i--) {
      if (list[i].pending) break;                                                  // §173 結果待ち＝外れとみなす
      var s = window.Derive.settleRace(state, list[i].key);
      var r = s && s.byRacer[pid];
      if (!r || !r.hits.length) break;
      n++;
    }
    return n;
  }
  /* ══ §173 連続的中中の常時表示（10/26 Naoto）══
     ・その人の「今の連続数」＝結果が入っている買目ありのレースのうち、いちばん後に発走したレースの時点の連続数（streakAt）。
       2以上なら ①トーク・②レース観戦のその人のワイプの右下に「🎯N連続中」（B案＝金の札に紺の字・4以上は光る）。
       次に買目を入れたレースが外れと決まる（または後のレースの結果が入って前の結果待ちが外れとみなされる）と消える
     ・結果を入力し直せば数え直す（毎秒と描き直しのたびに計算）。的中バッジが出ている間（35秒）はそのワイプでは隠す＝情報が二重
     ・記号は🎯（🔥は note の印と重なるため使わない・10/26 Naoto）。&stkchip=0 で出さない
     ・段階（10/26 Naoto「2と3でも大きく違う」）＝t2 光が脈打つ／t3 光の帯／t4 虹のふち＋弾む＋✨／t5（5以上）さらに大きい虹＋ワイプの内側のふちが金色（.stk-frame）
     ・数が増えた瞬間＝ポン（.up）／途切れた瞬間＝A 砕ける・B 灰色→しぼむ・C 落ちる をランダム（.outA/B/C・約1.5秒で片付け）。
       途切れた＝前回まで2以上で見えていて、同じ人のまま2未満になった。的中バッジで隠す・配信者が変わった ときは消え方を付けない */
  var STKCHIP = params.get("stkchip") !== "0";
  /* #30（11/21 Naoto）新しい的中の演出（前奏＋的中バッジ）が終わってから札を出す。
     stkHold[名前]＝この時刻まで隠す（checkNewHits で仮置き→fireHitFx で「前奏＋バッジの長さ」に）。
     まだ checkNewHits が見ていない新しい的中（描画が先に走る）も隠す。&stkwait=0 で旧（確定の瞬間に出る） */
  var STKWAIT = params.get("stkwait") !== "0";
  var stkHold = {};
  function stkHeld(name) {
    if (!STKWAIT || !name) return false;
    if ((stkHold[name] || 0) > Date.now()) return true;
    if (seenHits === null || !derived || !derived.hits) return false;
    return derived.hits.some(function (h) { return h.racerName === name && !h.resAuto && !seenHits[h.id] && !firedFx[h.id]; });
  }
  // 既定＝5分10秒（10/26 Naoto 8分→7分→5分30秒→5分10秒）
  var STKHIDE = params.has("stkhide") ? +params.get("stkhide") || 0 : 310 / 60;
  // 10/26 Naoto「右下だと顔に被りそう」＝札はワイプの右上の角（&stkpos=br で旧の右下）
  if (params.get("stkpos") !== "br") document.body.classList.add("stk-tr");
  /* #42（11/28 Naoto）連続の数で色が変わる＝2 オレンジ→3 赤→4 紫→5〜 虹（的中バッジ .skN・札は body.skc で t2〜t5 の地を変える）。
     note・万車のバッジは地を残して外側の輪だけ色。既定ON・&skcolor=0 で旧 */
  var SKCOLOR = params.get("skcolor") !== "0";
  /* #59 6連続以上の段階（12/17 Naoto・配信中に5連→「6連はどうなる？」）＝札は黒×金＋👑・ワイプのふちが虹・的中バッジも黒×金＋虹の輪。&stk6=0 で旧（6以上も5と同じ） */
  var STK6 = params.get("stk6") !== "0";
  if (SKCOLOR) document.body.classList.add("skc");
  /* #66（12/20 Naoto）札の出る・消えるを大きく＝画面の真ん中に大きく→札の位置へ（出る）／札の位置→真ん中で消える（消える）。
     本物の札（.cam の中）はワイプの overflow で切れるので、写しを stage 直下の層（.stk-big）に出して動かす。
     stkLastN[pid]＝その人に最後に見せた数（読み込み直後は記録だけ＝演出しない）。2人同時は stkBigQ で順番。&stkbig=0 で旧 */
  var STKBIG = params.get("stkbig") !== "0";
  var STKBIG_S = +params.get("stkbigs") || 0, STKBIG_HOLD = params.has("stkbighold") ? +params.get("stkbighold") || 0 : 1000;
  var stkLastN = {}, stkBigQ = Promise.resolve(), stkReal66 = false;
  var STKSEAM = params.get("stkseam") !== "0"; // #66c 着いたらポンしない
  var STKORDER = params.get("stkorder") !== "0", stkBigPend = [], stkBigPendT = 0, stkBigPendAt = 0; // #66b 2人同時は小さい数から
  var STKVIS = params.get("stkvis") !== "0"; // #74 OBSで映っているページだけ（&stkvis=0 で旧）
  function stkPageShown() { return !STKVIS || document.visibilityState === "visible"; }
  function stkCamShown(cam) { return !!(stkPageShown() && cam && cam.getClientRects().length && cam.closest(".scene") && getComputedStyle(cam.closest(".scene")).display !== "none"); }
  function stkStageBox(el) { // 要素の位置を stage の座標（1920×1080）で
    var st = $("stage").getBoundingClientRect(), k = st.width / 1920 || 1, r = el.getBoundingClientRect();
    return { x: (r.left - st.left) / k, y: (r.top - st.top) / k, w: r.width / k, h: r.height / k };
  }
  function stkGhost(chip, txt) { // 札の写し（段階の色・動きはそのまま）を包みに入れて stage へ
    var wrap = document.createElement("div"); wrap.className = "stk-big";
    var g = document.createElement("div");
    g.className = chip.className.replace(/\b(up|outA|outB|outC)\b/g, "").trim() + " stk-big-chip";
    g.textContent = txt || chip.textContent;
    wrap.appendChild(g);
    var burst = document.createElement("div"); burst.className = "stk-big-burst"; wrap.appendChild(burst);
    $("stage").appendChild(wrap);
    return { wrap: wrap, chip: g, burst: burst };
  }
  function stkBigScale(w) { return STKBIG_S || Math.max(3, Math.min(6, 760 / Math.max(w, 1))); }
  function stkAnim(el, kf, opt) { return new Promise(function (res) { var a = el.animate(kf, opt); a.onfinish = res; a.oncancel = res; }); }
  // 演出の飾り（stage 直下・札の写しの後ろ＝z 59）
  var stkRootEl = null; // 消えるとき＝ワイプの中の層（null＝画面全体）
  function stkRoot() { return stkRootEl || $("stage"); }
  function stkFx(cls, html) { var d = document.createElement("div"); d.className = "stk-fx " + cls; if (html) d.innerHTML = html; stkRoot().appendChild(d); return d; }
  function stkWait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  // 火の粉：真ん中（cx,cy）から。up＝上へ立ちのぼる／それ以外＝周りへはじける
  function stkEmbers(n, cx, cy, up, spread, tone) {
    for (var i = 0; i < n; i++) (function (i) {
      var e = stkFx("stk-ember" + (tone ? " " + tone : "")), sz = 6 + Math.random() * 10, a = Math.random() * Math.PI * 2, dist = (spread || 420) * (.4 + Math.random() * .6);
      var x0 = cx + (up ? (Math.random() - .5) * (spread || 900) : 0), y0 = cy + (up ? 120 + Math.random() * 300 : 0);
      var x1 = up ? x0 + (Math.random() - .5) * 160 : cx + Math.cos(a) * dist, y1 = up ? y0 - 300 - Math.random() * 400 : cy + Math.sin(a) * dist * .7;
      e.style.width = e.style.height = sz + "px"; e.style.left = x0 + "px"; e.style.top = y0 + "px";
      var d = up ? 1100 + Math.random() * 900 : 700 + Math.random() * 600;
      stkAnim(e, [{ transform: "translate(0,0) scale(1)", opacity: 0 }, { opacity: 1, offset: .12 }, { transform: "translate(" + (x1 - x0) + "px," + (y1 - y0) + "px) scale(.3)", opacity: 0 }],
        { duration: d, delay: (up ? Math.random() * 900 : Math.random() * 120), easing: "cubic-bezier(.2,.6,.4,1)", fill: "both" }).then(function () { e.remove(); });
    })(i);
  }
  // 真ん中に出るまで（段階ごとの演出）。終わったとき札の写しは真ん中で大きさ S
  function stkIntroBasic(gh, S) { // 2連（と、まだ決めていない段階）＝ポンと弾んで出る＋光の輪
    stkAnim(gh.burst, [{ transform: "scale(.2)", opacity: 0 }, { transform: "scale(1)", opacity: 1, offset: .25 }, { transform: "scale(1.6)", opacity: 0 }], { duration: 900, easing: "ease-out", fill: "forwards" });
    return stkAnim(gh.wrap, [{ transform: "scale(" + S * .2 + ")", opacity: 0 }, { transform: "scale(" + S * 1.18 + ")", opacity: 1, offset: .55 }, { transform: "scale(" + S + ")", opacity: 1 }],
      { duration: 450, easing: "cubic-bezier(.2,1.4,.4,1)", fill: "forwards" }).then(function () { return stkWait(STKBIG_HOLD); });
  }
  function stkIntro3C(gh, S) { // 3連 C 赤いライン＝左右から赤い光の帯が走ってきて真ん中でぶつかり、札が飛び出す
    var L = stkFx("stk-line3 l"), R = stkFx("stk-line3 r");
    gh.wrap.style.opacity = 0;
    stkAnim(L, [{ transform: "translateX(-100%)" }, { transform: "translateX(0)" }], { duration: 420, easing: "cubic-bezier(.7,0,.9,.6)", fill: "forwards" });
    return stkAnim(R, [{ transform: "translateX(100%)" }, { transform: "translateX(0)" }], { duration: 420, easing: "cubic-bezier(.7,0,.9,.6)", fill: "forwards" }).then(function () {
      var fl = stkFx("stk-flash3 white");
      stkAnim(fl, [{ opacity: 0, transform: "scale(.2)" }, { opacity: 1, transform: "scale(1)", offset: .2 }, { opacity: 0, transform: "scale(1.6)" }], { duration: 700, easing: "ease-out", fill: "forwards" }).then(function () { fl.remove(); });
      [L, R].forEach(function (b) { stkAnim(b, [{ opacity: 1, transform: "scaleY(1)" }, { opacity: 1, transform: "scaleY(3)", offset: .15 }, { opacity: 0, transform: "scaleY(.2)" }], { duration: 900, easing: "ease-out", fill: "forwards" }).then(function () { b.remove(); }); });
      gh.wrap.style.opacity = "";
      stkEmbers(22, 960, 540, false, 700);
      return stkAnim(gh.wrap, [{ transform: "scale(" + S * .1 + ")", opacity: 0 }, { transform: "scale(" + S * 1.25 + ")", opacity: 1, offset: .5 }, { transform: "scale(" + S + ")", opacity: 1 }],
        { duration: 500, easing: "cubic-bezier(.2,1.5,.4,1)", fill: "forwards" });
    }).then(function () { return stkWait(1100); });
  }
  function stkDim(to, ms) { // 画面を暗く（stk-dim は1枚だけ）
    var d = document.querySelector(".stk-fx.stk-dim") || stkFx("stk-dim");
    return stkAnim(d, [{ opacity: +getComputedStyle(d).opacity || 0 }, { opacity: to }], { duration: ms, easing: "ease-in-out", fill: "forwards" }).then(function () { if (!to) d.remove(); });
  }
  function stkShake(ms, px) { // 画面がガタッと揺れる（stage の今の transform に足す）
    var st = stkRoot(), kf = [];
    for (var i = 0; i <= 8; i++) kf.push({ transform: i === 8 ? "translate(0,0)" : "translate(" + Math.round((Math.random() - .5) * px * 2 * (1 - i / 8)) + "px," + Math.round((Math.random() - .5) * px * 2 * (1 - i / 8)) + "px)" });
    try { return stkAnim(st, kf, { duration: ms, composite: "add" }); } catch (e) { return stkWait(ms); }
  }
  function stkFlash(cls, ms) { var fl = stkFx(cls); return stkAnim(fl, [{ opacity: 0, transform: "scale(.3)" }, { opacity: 1, transform: "scale(1)", offset: .2 }, { opacity: 0, transform: "scale(1.5)" }], { duration: ms || 800, easing: "ease-out", fill: "forwards" }).then(function () { fl.remove(); }); }
  function stkPopIn(gh, S, ms, from) {
    gh.wrap.style.opacity = "";
    return stkAnim(gh.wrap, [{ transform: "scale(" + S * (from || .1) + ")", opacity: 0 }, { transform: "scale(" + S * 1.25 + ")", opacity: 1, offset: .5 }, { transform: "scale(" + S + ")", opacity: 1 }],
      { duration: ms || 500, easing: "cubic-bezier(.2,1.5,.4,1)", fill: "forwards" });
  }
  function stkIntro4A(gh, S) { // 稲妻＝暗くなる→紫の稲妻が真ん中に落ちる（白く光る・揺れる）→落ちた所から札
    gh.wrap.style.opacity = 0;
    return stkDim(.55, 450).then(function () { return stkWait(350); }).then(function () {
      var pts = [[930, -20]], x = 930, y = -20;
      while (y < 500) { y += 50 + Math.random() * 40; x += (Math.random() - .5) * 130; pts.push([Math.round(x), Math.round(Math.min(y, 540))]); }
      pts.push([960, 540]);
      var p = pts.map(function (q) { return q.join(","); }).join(" ");
      var br = pts[3], br2 = [br[0] + 120, br[1] + 90], br3 = [br2[0] + 40, br2[1] + 110];
      var bolt = stkFx("stk-bolt", '<svg viewBox="0 0 1920 1080" width="1920" height="1080"><polyline class="g" points="' + p + '"/><polyline class="c" points="' + p + '"/>' +
        '<polyline class="g s" points="' + br.join(",") + " " + br2.join(",") + " " + br3.join(",") + '"/><polyline class="c s" points="' + br.join(",") + " " + br2.join(",") + " " + br3.join(",") + '"/></svg>');
      stkAnim(bolt, [{ opacity: 1 }, { opacity: .3, offset: .15 }, { opacity: 1, offset: .3 }, { opacity: .5, offset: .55 }, { opacity: 1, offset: .65 }, { opacity: 0 }], { duration: 1100, fill: "forwards" }).then(function () { bolt.remove(); });
      var wf = stkFx("stk-whiteout");
      stkAnim(wf, [{ opacity: .9 }, { opacity: 0 }], { duration: 450, easing: "ease-out", fill: "forwards" }).then(function () { wf.remove(); });
      stkShake(500, 18);
      stkFlash("stk-flash4", 900);
      stkEmbers(30, 960, 540, false, 700, "p");
      return stkPopIn(gh, S, 520);
    }).then(function () { stkDim(0, 700); return stkWait(1200); });
  }
  var RAINBOW = ["#ff3b3b", "#ff9f1a", "#ffe14d", "#3ddc6a", "#35b8ff", "#5a6bff", "#c25bff"];
  function stkConfetti(n, ms) { // 虹色の紙吹雪（上から降る）
    for (var i = 0; i < n; i++) (function (i) {
      var c = stkFx("stk-confetti"), w = 10 + Math.random() * 12;
      c.style.left = Math.round(Math.random() * 1920) + "px"; c.style.top = "-30px"; c.style.width = w + "px"; c.style.height = Math.round(w * (1.6 + Math.random())) + "px";
      c.style.background = RAINBOW[i % RAINBOW.length];
      var dx = (Math.random() - .5) * 300, rot = (Math.random() - .5) * 1440;
      stkAnim(c, [{ transform: "translate(0,0) rotate(0deg)", opacity: 1 }, { opacity: 1, offset: .85 }, { transform: "translate(" + dx + "px," + (1100 + Math.random() * 100) + "px) rotate(" + rot + "deg)", opacity: 0 }],
        { duration: (ms || 2600) * (.7 + Math.random() * .5), delay: Math.random() * 700, easing: "cubic-bezier(.3,.2,.6,1)", fill: "both" }).then(function () { c.remove(); });
    })(i);
  }
  function stkIntro5A(gh, S) { // 虹の光の柱＝暗くなる→下から虹の柱が1本ずつ5本→真ん中で合体→札
    gh.wrap.style.opacity = 0;
    var cols = ["#ff3b3b", "#ff9f1a", "#3ddc6a", "#35b8ff", "#c25bff"], ps = [];
    return stkDim(.6, 400).then(function () {
      var chain = Promise.resolve();
      cols.forEach(function (c, i) {
        chain = chain.then(function () {
          var p = stkFx("stk-pillar"); p.style.left = (960 + (i - 2) * 300 - 45) + "px"; p.style.setProperty("--pc", c); ps.push(p);
          stkAnim(p, [{ transform: "scaleY(0)", opacity: 1 }, { transform: "scaleY(1.04)", opacity: 1, offset: .7 }, { transform: "scaleY(1)", opacity: 1 }], { duration: 260, easing: "cubic-bezier(.2,1,.3,1)", fill: "forwards" });
          stkShake(160, 6 + i * 2);
          return stkWait(340);
        });
      });
      return chain;
    }).then(function () { return stkWait(150); }).then(function () {
      return Promise.all(ps.map(function (p, i) { return stkAnim(p, [{ transform: "translateX(0) scaleX(1)" }, { transform: "translateX(" + (2 - i) * 300 + "px) scaleX(1.6)" }], { duration: 380, easing: "cubic-bezier(.7,0,.9,.6)", fill: "forwards" }); }));
    }).then(function () {
      ps.forEach(function (p) { stkAnim(p, [{ opacity: 1 }, { opacity: 0 }], { duration: 600, fill: "forwards" }).then(function () { p.remove(); }); });
      var wf = stkFx("stk-whiteout"); stkAnim(wf, [{ opacity: .95 }, { opacity: 0 }], { duration: 600, easing: "ease-out", fill: "forwards" }).then(function () { wf.remove(); });
      stkFlash("stk-flash5", 1100); stkShake(500, 20); stkConfetti(90, 2600);
      return stkPopIn(gh, S, 560);
    }).then(function () { stkDim(0, 800); return stkWait(1500); });
  }
  function stkGoldDust(n, ms) { // 金の粉が上から舞い落ちる
    for (var i = 0; i < n; i++) (function () {
      var e = stkFx("stk-ember g"), sz = 4 + Math.random() * 8, x = 360 + Math.random() * 1200;
      e.style.width = e.style.height = sz + "px"; e.style.left = x + "px"; e.style.top = (-20 - Math.random() * 200) + "px";
      stkAnim(e, [{ transform: "translate(0,0)", opacity: 0 }, { opacity: 1, offset: .15 }, { opacity: 1, offset: .75 }, { transform: "translate(" + ((Math.random() - .5) * 200) + "px," + (700 + Math.random() * 400) + "px)", opacity: 0 }],
        { duration: (ms || 3000) * (.7 + Math.random() * .5), delay: Math.random() * 900, easing: "linear", fill: "both" }).then(function () { e.remove(); });
    })();
  }
  function stkGoldFlash(ms) { var wf = stkFx("stk-whiteout gold"); stkAnim(wf, [{ opacity: .95 }, { opacity: 0 }], { duration: ms || 700, easing: "ease-out", fill: "forwards" }).then(function () { wf.remove(); }); }
  function stkIntro6C(gh, S) { // 黄金の渦＝暗転→画面のふちから金の粒が渦を巻いて集まる→真ん中で固まって札→衝撃波
    gh.wrap.style.opacity = 0;
    var core;
    return stkDim(.85, 500).then(function () {
      core = stkFx("stk-core6");
      stkAnim(core, [{ transform: "scale(0)", opacity: 0 }, { transform: "scale(.4)", opacity: .8, offset: .3 }, { transform: "scale(1.2)", opacity: 1 }], { duration: 2600, easing: "ease-in", fill: "forwards" });
      for (var i = 0; i < 140; i++) (function (i) {
        var e = stkFx("stk-ember g"), sz = 6 + Math.random() * 10, a0 = Math.random() * Math.PI * 2, r0 = 900 + Math.random() * 300, turns = 1.2 + Math.random() * .6, kf = [];
        e.style.width = e.style.height = sz + "px"; e.style.left = "960px"; e.style.top = "540px";
        for (var k = 0; k <= 10; k++) { var t = k / 10, a = a0 + t * turns * Math.PI * 2, r = r0 * Math.pow(1 - t, 1.3); kf.push({ transform: "translate(" + Math.round(Math.cos(a) * r * 1.2) + "px," + Math.round(Math.sin(a) * r * .75) + "px) scale(" + (1 - t * .6) + ")", opacity: k === 0 ? 0 : (k === 10 ? 0 : 1) }); }
        stkAnim(e, kf, { duration: 1500 + Math.random() * 700, delay: Math.random() * 700, easing: "cubic-bezier(.4,0,.8,.6)", fill: "both" }).then(function () { e.remove(); });
      })(i);
      return stkWait(2600);
    }).then(function () {
      // 固まる（ぎゅっと縮んで震える）
      return stkAnim(core, [{ transform: "scale(1.2)" }, { transform: "scale(.7) translateX(-5px)", offset: .4 }, { transform: "scale(.6) translateX(5px)", offset: .7 }, { transform: "scale(.55)" }], { duration: 400, fill: "forwards" });
    }).then(function () {
      stkAnim(core, [{ transform: "scale(.55)", opacity: 1 }, { transform: "scale(3)", opacity: 0 }], { duration: 500, easing: "ease-out", fill: "forwards" }).then(function () { core.remove(); });
      [0, 160].forEach(function (d) { var sw = stkFx("stk-shock6"); stkAnim(sw, [{ transform: "scale(.1)", opacity: 1 }, { transform: "scale(1)", opacity: 0 }], { duration: 900, delay: d, easing: "cubic-bezier(.2,.7,.4,1)", fill: "both" }).then(function () { sw.remove(); }); });
      stkGoldFlash(600); stkShake(550, 22); stkEmbers(40, 960, 540, false, 800, "g");
      return stkPopIn(gh, S, 560);
    }).then(function () { stkGoldDust(40, 2600); return stkWait(1500); }).then(function () { stkDim(0, 700); return stkWait(400); });
  }
  function stkWrapAnim(gh, S, kf, opt) { // 包みの動き（scale S を前提に足す）
    return stkAnim(gh.wrap, kf.map(function (k) { var o = {}; for (var p in k) o[p] = k[p]; o.transform = (k.transform || "") + " scale(" + S * (k.s || 1) + ")"; delete o.s; return o; }), opt);
  }
  function stkShards(n, cx, cy, cls) { // 破片が飛び散る
    for (var i = 0; i < n; i++) (function () {
      var sh = stkFx("stk-shard" + (cls ? " " + cls : "")), a = Math.random() * Math.PI * 2, d = 400 + Math.random() * 600, w = 50 + Math.random() * 110;
      var x = cx + Math.cos(a) * Math.random() * 300, y = cy + Math.sin(a) * Math.random() * 80;
      sh.style.left = (x - w / 2) + "px"; sh.style.top = (y - w / 2) + "px"; sh.style.width = sh.style.height = w + "px";
      sh.style.clipPath = "polygon(" + [0, 1, 2].map(function () { return Math.round(Math.random() * 100) + "% " + Math.round(Math.random() * 100) + "%"; }).join(",") + ")";
      stkAnim(sh, [{ transform: "translate(0,0) rotate(0)", opacity: 1 }, { transform: "translate(" + Math.round(Math.cos(a) * d) + "px," + Math.round(Math.sin(a) * d * .6 + 380) + "px) rotate(" + Math.round((Math.random() - .5) * 720) + "deg)", opacity: 0 }],
        { duration: 900 + Math.random() * 500, easing: "cubic-bezier(.3,.6,.6,1)", fill: "forwards" }).then(function () { sh.remove(); });
    })();
  }
  function stkPuffs(n, cx, cy, cls, up) { // 煙・空気のかたまり
    for (var i = 0; i < n; i++) (function (i) {
      var p = stkFx("stk-puff" + (cls ? " " + cls : "")), sz = 40 + Math.random() * 70;
      p.style.width = p.style.height = sz + "px"; p.style.left = (cx - sz / 2 + (Math.random() - .5) * 60) + "px"; p.style.top = (cy - sz / 2) + "px";
      var dx = up ? (Math.random() - .5) * 120 : 160 + Math.random() * 220, dy = up ? -(200 + Math.random() * 200) : (Math.random() - .5) * 160;
      stkAnim(p, [{ transform: "translate(0,0) scale(.4)", opacity: 0 }, { opacity: .85, offset: .2 }, { transform: "translate(" + dx + "px," + dy + "px) scale(1.6)", opacity: 0 }],
        { duration: 900 + Math.random() * 500, delay: i * (up ? 110 : 60), easing: "ease-out", fill: "both" }).then(function () { p.remove(); });
    })(i);
  }
  // ── 2連 ──
  function stkOut2B(gh, S) { // ネタ：空気が抜けてしおれ、ひらひら落ちる
    stkPuffs(10, 960 + gh.chip.offsetWidth * S * .45, 540, "air", false);
    return stkWrapAnim(gh, S, [{ transform: "rotate(0)" }, { transform: "rotate(-5deg)", s: .95, offset: .2 }, { transform: "rotate(5deg)", s: .88, offset: .4 }, { transform: "rotate(-4deg)", s: .8, offset: .6 }, { transform: "rotate(3deg)", s: .74, offset: .8 }, { transform: "rotate(14deg)", s: .68 }],
      { duration: 800, fill: "forwards" }).then(function () {
      stkAnim(gh.chip, [{ filter: "none" }, { filter: "saturate(.35) brightness(.85)" }], { duration: 300, fill: "forwards" });
      return stkWrapAnim(gh, S, [{ transform: "translate(0,0) rotate(14deg)", s: .68, opacity: 1 }, { transform: "translate(90px,180px) rotate(-12deg)", s: .66, offset: .3 }, { transform: "translate(-70px,360px) rotate(16deg)", s: .64, offset: .6 }, { transform: "translate(40px,620px) rotate(-8deg)", s: .62, opacity: 0 }],
        { duration: 1500, easing: "ease-in", fill: "forwards" });
    });
  }
  // ── 3連 ──
  function stkOut3B(gh, S) { // ネタ：火が消えたように煙がプスプス→黒ずんで消える
    var top = 540 - gh.chip.offsetHeight * S * .5;
    stkPuffs(5, 960 - 120, top, "smoke", true);
    stkAnim(gh.chip, [{ filter: "none" }, { filter: "brightness(.75) saturate(.6)", offset: .4 }, { filter: "brightness(.35) saturate(.2)" }], { duration: 1700, fill: "forwards" });
    return stkWrapAnim(gh, S, [{ transform: "translateX(0)" }, { transform: "translateX(-6px)", offset: .1 }, { transform: "translateX(6px)", offset: .2 }, { transform: "translateX(0)", offset: .3 }, { transform: "translateX(0)", offset: .55 }, { transform: "translateX(-5px)", offset: .62 }, { transform: "translateX(5px)", offset: .7 }, { transform: "translateX(0)" }], { duration: 1700, fill: "forwards" })
      .then(function () { stkPuffs(4, 960 + 80, top, "smoke", true); return stkWait(300); })
      .then(function () { return stkWrapAnim(gh, S, [{ transform: "translateY(0)", opacity: 1 }, { transform: "translateY(40px)", s: .9, opacity: 0 }], { duration: 700, easing: "ease-in", fill: "forwards" }); });
  }
  function stkBolt(x0) {
    var pts = [[x0, -20]], x = x0, y = -20;
    while (y < 500) { y += 50 + Math.random() * 40; x += (Math.random() - .5) * 130; pts.push([Math.round(x), Math.round(Math.min(y, 540))]); }
    pts.push([960, 540]);
    var p = pts.map(function (q) { return q.join(","); }).join(" ");
    var bolt = stkFx("stk-bolt", '<svg viewBox="0 0 1920 1080" width="1920" height="1080"><polyline class="g" points="' + p + '"/><polyline class="c" points="' + p + '"/></svg>');
    bolt.style.zIndex = 62;
    stkAnim(bolt, [{ opacity: 1 }, { opacity: .3, offset: .15 }, { opacity: 1, offset: .3 }, { opacity: .5, offset: .55 }, { opacity: 1, offset: .65 }, { opacity: 0 }], { duration: 900, fill: "forwards" }).then(function () { bolt.remove(); });
  }
  function stkOut4A(gh, S) { // 稲妻が落ちて砕け散る
    return stkDim(.5, 300).then(function () { return stkWait(250); }).then(function () {
      stkBolt(940);
      var wf = stkFx("stk-whiteout"); stkAnim(wf, [{ opacity: .85 }, { opacity: 0 }], { duration: 400, easing: "ease-out", fill: "forwards" }).then(function () { wf.remove(); });
      stkShake(500, 18); stkFlash("stk-flash4", 800);
      stkShards(26, 960, 540, "p4"); stkEmbers(24, 960, 540, false, 700, "p");
      gh.wrap.style.opacity = 0;
      return stkWait(1300);
    }).then(function () { stkDim(0, 600); return stkWait(400); });
  }
  function stkOut5D(gh, S) { // ネタ：虹色の風船になって、ふわふわ空へ
    var w = gh.chip.offsetWidth, b = document.createElement("div"); b.className = "stk-balloon5";
    b.style.width = (w * .26) + "px"; b.style.height = (w * .32) + "px"; b.style.marginLeft = (-w * .13) + "px";
    gh.wrap.appendChild(b);
    stkWrapAnim(gh, S, [{ transform: "translate(0,0)" }, { transform: "translate(0,190px)", s: .62 }], { duration: 450, easing: "ease-out", fill: "forwards" });
    return stkAnim(b, [{ transform: "scale(0)" }, { transform: "scale(1.15)", offset: .7 }, { transform: "scale(1)" }], { duration: 500, easing: "cubic-bezier(.2,1.4,.4,1)", fill: "forwards" })
      .then(function () { return stkWait(350); })
      .then(function () {
        return stkWrapAnim(gh, S, [{ transform: "translate(0,190px) rotate(0)", s: .62 }, { transform: "translate(60px,-20px) rotate(5deg)", s: .62, offset: .3 }, { transform: "translate(-50px,-300px) rotate(-5deg)", s: .58, offset: .6 }, { transform: "translate(40px,-900px) rotate(4deg)", s: .55 }], { duration: 2300, easing: "cubic-bezier(.4,0,.7,.6)", fill: "forwards" });
      });
  }
  function stkOut6A(gh, S) { // 出るときの逆：金の粒にほどけて、渦を巻きながら外へ散る
    var core;
    return stkDim(.85, 400).then(function () {
      core = stkFx("stk-core6");
      stkAnim(gh.chip, [{ filter: "none" }, { filter: "brightness(2.2) sepia(.6)" }], { duration: 400, fill: "forwards" });
      return stkWait(400);
    }).then(function () {
      stkWrapAnim(gh, S, [{ opacity: 1 }, { s: .6, opacity: 0 }], { duration: 400, fill: "forwards" });
      stkAnim(core, [{ transform: "scale(1.2)", opacity: 1 }, { transform: "scale(0)", opacity: 0 }], { duration: 2000, easing: "ease-out", fill: "forwards" }).then(function () { core.remove(); });
      for (var i = 0; i < 140; i++) (function () {
        var e = stkFx("stk-ember g"), sz = 6 + Math.random() * 10, a0 = Math.random() * Math.PI * 2, r1 = 900 + Math.random() * 300, turns = 1 + Math.random() * .6, kf = [];
        e.style.width = e.style.height = sz + "px"; e.style.left = "960px"; e.style.top = "540px";
        for (var k = 0; k <= 10; k++) { var t = k / 10, a = a0 + t * turns * Math.PI * 2, r = r1 * Math.pow(t, 1.3); kf.push({ transform: "translate(" + Math.round(Math.cos(a) * r * 1.2) + "px," + Math.round(Math.sin(a) * r * .75) + "px) scale(" + (.4 + t * .6) + ")", opacity: k === 10 ? 0 : 1 }); }
        stkAnim(e, kf, { duration: 1700 + Math.random() * 700, delay: Math.random() * 300, easing: "cubic-bezier(.2,.4,.6,1)", fill: "both" }).then(function () { e.remove(); });
      })();
      return stkWait(2300);
    }).then(function () { stkDim(0, 800); return stkWait(500); });
  }
  // 真ん中に出るまで（段階ごと）＝2連 ポン／3連 赤いライン／4連 稲妻／5連 虹の光の柱／6連以上 黄金の渦
  function stkIntro(gh, S, n, txt) {
    if (n >= 6) return stkIntro6C(gh, S, n, txt);
    if (n === 5) return stkIntro5A(gh, S, n, txt);
    if (n === 4) return stkIntro4A(gh, S, n, txt);
    if (n === 3) return stkIntro3C(gh, S, n, txt);
    return stkIntroBasic(gh, S, n, txt);
  }
  // 消える（ワイプの中央に来たあと）＝2連 今の3種＋空気が抜ける のランダム／3連 煙／4連 稲妻で砕ける／5連 風船／6連以上 粒になって散る
  function stkOutro(gh, S, kind) {
    var m = /(\d+)連/.exec(gh.chip.textContent), n = m ? +m[1] : 2;
    if (n >= 6) return stkOut6A(gh, S, n);
    if (n === 5) return stkOut5D(gh, S, n);
    if (n === 4) return stkOut4A(gh, S, n);
    if (n === 3) return stkOut3B(gh, S, n);
    if (Math.random() < .25) return stkOut2B(gh, S, n);
    gh.chip.classList.add(kind); return stkWait(1500); // 今の3種（砕ける／しぼむ／落ちる）
  }
  // 出る：真ん中に大きく（段階ごとの演出）→札の位置へ。終わるまで本物の札は visibility:hidden
  function stkBigIn(chip, n) {
    chip.__bigIn = true; chip.style.visibility = "hidden"; chip.classList.remove("up");
    var txt = chip.textContent.replace("連中", "連続中");
    if (!STKORDER) return stkBigRun(chip, n, txt);
    stkBigPend.push({ chip: chip, n: n, txt: txt, i: stkBigPend.length });
    if (!stkBigPendT) { stkBigPendAt = Date.now(); stkBigPendT = setTimeout(stkBigFlush, 0); }
  }
  function stkBigFlush() { // #66b 映っているワイプの的中バッジが全部消えたら、数の小さい順に順番待ちへ
    var busy = [].some.call(document.querySelectorAll(".hit-fx-badge"), function (b) { return stkCamShown(b.closest(".cam")); });
    if (busy && Date.now() - stkBigPendAt < 15000) { stkBigPendT = setTimeout(stkBigFlush, 150); return; }
    var list = stkBigPend; stkBigPend = []; stkBigPendT = 0;
    list.sort(function (x, y) { return x.n - y.n || x.i - y.i; });
    list.forEach(function (o) { stkBigRun(o.chip, o.n, o.txt); });
  }
  function stkBigRun(chip, n, txt) {
    stkBigQ = stkBigQ.then(function () {
      if (!chip.__bigIn || chip.style.display === "none" || !stkPageShown()) { chip.__bigIn = false; chip.style.visibility = ""; return; } // #74 映っていなければ出さない
      var gh = stkGhost(chip, txt), w = gh.chip.offsetWidth, h = gh.chip.offsetHeight, S = stkBigScale(w);
      gh.wrap.style.left = (960 - w / 2) + "px"; gh.wrap.style.top = (540 - h / 2) + "px"; gh.wrap.style.width = w + "px"; gh.wrap.style.height = h + "px";
      return stkIntro(gh, S, n, txt).then(function () {
        // 行き先＝本物の札（隠したまま位置は決まっている）。②の短い文字「連中」は着く直前に入れ替え
        var t = stkStageBox(chip), ww = gh.chip.offsetWidth;
        var dx = (t.x + t.w / 2) - 960, dy = (t.y + t.h / 2) - 540, k = t.w / ww;
        if (chip.textContent !== txt) setTimeout(function () { gh.chip.textContent = chip.textContent; }, 560);
        return stkAnim(gh.wrap, [{ transform: "translate(0,0) scale(" + S + ")" }, { transform: "translate(" + dx + "px," + dy + "px) scale(" + k + ")" }],
          { duration: 800, easing: "cubic-bezier(.6,0,.3,1)", fill: "forwards" });
      }).then(function () {
        gh.wrap.remove(); chip.__bigIn = false; chip.style.visibility = "";
        if (STKSEAM) { chip.classList.remove("up"); return; } // #66c 動きのまま止まる
        chip.classList.remove("up"); void chip.offsetWidth; chip.classList.add("up");
        setTimeout(function () { chip.classList.remove("up"); }, 600);
      });
    }).catch(function () { chip.__bigIn = false; chip.style.visibility = ""; });
  }
  // 消える：札の位置から真ん中へ大きく→そこで今の消え方（砕ける／しぼむ／落ちる）
  // 消えるのはワイプの中だけ（12/20 Naoto「全画面は申し訳ない」）＝ワイプの上に切り抜きの層を置き、中を 1920×1080 の仮の画面として縮めて使う。&stkoutlocal=0 で全画面
  var STKLOCAL = params.get("stkoutlocal") !== "0";
  function stkLocal(cb) {
    var k = cb.w / 1920, o = document.createElement("div"), i = document.createElement("div");
    o.className = "stk-local"; o.style.left = cb.x + "px"; o.style.top = cb.y + "px"; o.style.width = cb.w + "px"; o.style.height = cb.h + "px";
    i.className = "stk-local-in"; i.style.top = (cb.h / 2 - 540 * k) + "px"; i.style.transform = "scale(" + k + ")";
    o.appendChild(i); $("stage").appendChild(o);
    return { outer: o, inner: i, k: k };
  }
  function stkBigOut(chip, kind) {
    var cam = chip.closest(".cam") || chip.parentNode, from = stkStageBox(chip), cb = stkStageBox(cam), gh = stkGhost(chip);
    gh.wrap.style.visibility = "hidden";
    var w = gh.chip.offsetWidth, h = gh.chip.offsetHeight;
    gh.wrap.style.left = (960 - w / 2) + "px"; gh.wrap.style.top = (540 - h / 2) + "px"; gh.wrap.style.width = w + "px"; gh.wrap.style.height = h + "px";
    var L = null;
    stkBigQ = stkBigQ.then(function () {
      if (!stkPageShown()) { gh.wrap.remove(); return; } // #74 映っていなければ消え方を出さない
      L = STKLOCAL && cb.w > 50 ? stkLocal(cb) : null;
      var k = L ? L.k : 1, S = L ? Math.max(2, Math.min(9, 1300 / Math.max(w, 1))) : stkBigScale(w);
      var vx = L ? (from.x + from.w / 2 - cb.x) / k : from.x + from.w / 2, vy = L ? (from.y + from.h / 2 - cb.y - cb.h / 2) / k + 540 : from.y + from.h / 2;
      var dx = vx - 960, dy = vy - 540, kk = (from.w / k) / w;
      if (L) { L.inner.appendChild(gh.wrap); stkRootEl = L.inner; }
      gh.wrap.style.visibility = "";
      return stkAnim(gh.wrap, [
        { transform: "translate(" + dx + "px," + dy + "px) scale(" + kk + ")" },
        { transform: "translate(0,0) scale(" + S + ")" }
      ], { duration: 650, easing: "cubic-bezier(.5,0,.3,1)", fill: "forwards" }).then(function () {
        return new Promise(function (r) { setTimeout(r, 350); });
      }).then(function () {
        return stkOutro(gh, S, kind);
      }).then(function () { gh.wrap.remove(); if (L) L.outer.remove(); stkRootEl = null; });
    }).catch(function () { gh.wrap.remove(); if (L) L.outer.remove(); stkRootEl = null; });
  }
  function currentStreakOf(pid) {
    if (!state || !state.results) return 0;
    var best = null, bestSec = -1;
    Object.keys(state.preds || {}).forEach(function (key) {
      if (!((state.preds[key] || {}).byRacer || {})[pid] || !state.results[key]) return;
      if (!(window.Derive.resolvePred(state, key, pid).points > 0)) return;
      var sec = stkSecOf(key);
      if (sec > bestSec) { bestSec = sec; best = key; }
    });
    if (!best) return 0;
    /* 🆕10/26（Naoto・カズ 名古屋11R＝その場の最終レースで外れ→結果が入らず札が残り続けた）
       そのあとに買目を入れたレースが発走から STKHIDE 分たっても結果が入らない＝ほぼ外れ（的中なら配信者がすぐ入れる）→札を隠す。
       あとで的中の結果が入れば数え直して戻る。&stkhide=分（0で止める） */
    if (STKHIDE > 0) {
      var now = nowSec(), stale = Object.keys(state.preds || {}).some(function (key) {
        if (state.results[key] || !((state.preds[key] || {}).byRacer || {})[pid]) return false;
        if (!(window.Derive.resolvePred(state, key, pid).points > 0)) return false;
        var ps = raceStartSecOf(key);
        return ps !== null && ps > bestSec && now >= ps + STKHIDE * 60;
      });
      if (stale) return 0;
    }
    return streakAt(pid, best);
  }
  function renderStreakChips() {
    if (!STKCHIP || !state) return;
    var seats = seatMap();
    ["a", "b"].forEach(function (slot) {
      var rc = seats[slot], n = 0, pid = rc ? rc.id : "";
      try { n = rc ? currentStreakOf(rc.id) : 0; } catch (e) { n = 0; }
      var prev66 = pid && stkLastN.hasOwnProperty(pid) ? stkLastN[pid] : null, held66 = false; // #66
      ["np-talk-", "np-race-"].forEach(function (p) {
        var el = $(p + slot), cam = el && el.closest(".cam");
        if (!cam) return;
        var chip = cam.querySelector(".stk-chip"), frame = cam.querySelector(".stk-frame");
        var setFrame = function (on) {
          if (on && !frame) { frame = document.createElement("div"); frame.className = "stk-frame"; cam.appendChild(frame); }
          if (frame) frame.style.display = on ? "" : "none";
        };
        var hide = function () { // 普通に消す（消え方なし）
          if (chip) { chip.style.display = "none"; chip.className = "stk-chip"; chip.__n = 0; chip.__out = false; }
          setFrame(false);
        };
        if (chip && chip.__out) return;                                  // 消え方の途中は触らない
        if (chip && chip.__pid !== pid) hide();                           // 配信者が変わった
        var shown = !!chip && chip.style.display !== "none" && (chip.__n || 0) >= 2;
        if (cam.querySelector(".hit-fx-badge") || stkHeld(rc && rc.name)) { // 的中バッジの間は隠す（数は覚えたまま）・#30 新しい的中の演出が終わるまでも
          if (chip) chip.style.display = "none";
          setFrame(false);
          held66 = true; // #66 隠している間は「見せた数」を進めない＝出たときに大きく
          return;
        }
        if (n < 2) {
          if (shown && chip.__pid === pid) {                              // 途切れた＝ランダムな消え方
            var k = (DEBUG && window.__stkOutKind) || ["outA", "outB", "outC"][Math.floor(Math.random() * 3)];
            if (STKBIG && stkCamShown(cam) && !chip.__bigIn) { stkBigOut(chip, k); hide(); return; } // #66 大きく消える（本物の札はすぐ消す）
            if (!stkPageShown()) { chip.__bigIn = false; chip.style.visibility = ""; hide(); return; } // #74 映っていない＝消え方なし
            chip.__bigIn = false; chip.style.visibility = "";
            chip.__out = true; setFrame(false);
            chip.classList.remove("up"); chip.classList.add(k);
            setTimeout(function () { chip.__out = false; hide(); }, 1500);
          } else hide();
          return;
        }
        if (!chip) { chip = document.createElement("div"); chip.className = "stk-chip"; chip.__n = 0; cam.appendChild(chip); }
        chip.__pid = pid;
        chip.style.display = "";
        // 右上の②＝投資・回収の帯（winv-head・ワイプの外からワイプの上端に重ねている）が出ていればその下へ
        if (document.body.classList.contains("stk-tr")) {
          var wh = p === "np-race-" ? $("winv-head-" + slot) : null, top = "";
          if (wh && !wh.classList.contains("hidden") && wh.offsetHeight && wh.offsetParent === cam.offsetParent) {
            var hb = wh.offsetTop + wh.offsetHeight - cam.offsetTop;
            if (hb > 0) top = Math.round(hb + 4) + "px";
          }
          if (chip.style.top !== top) chip.style.top = top;
        }
        var tier = Math.min(n, STK6 ? 6 : 5); // #59 6連続以上は t5＋t6
        ["t2", "t3", "t4", "t5", "t6"].forEach(function (c) { chip.classList.toggle(c, c === "t" + tier || (tier === 6 && c === "t5")); });
        // 右上の②は場所が狭い＝「🎯N連中」（10/26 Naoto）
        var txt = "🎯" + n + (p === "np-race-" && document.body.classList.contains("stk-tr") ? "連中" : "連続中");
        if (chip.textContent !== txt) chip.textContent = txt;
        // 右上の①＝ワイプが広い＝角から内側へ（10/26 Naoto「縦は半バッジ分下・横はバッジの長さの1/4左」）。大きさは段階で変わる＝その都度測る
        if (p === "np-talk-" && document.body.classList.contains("stk-tr")) {
          var tTop = Math.round(4 + chip.offsetHeight / 2) + "px", tRight = Math.round(4 + chip.offsetWidth / 4) + "px";
          if (chip.style.top !== tTop) chip.style.top = tTop;
          if (chip.style.right !== tRight) chip.style.right = tRight;
        }
        var big66 = STKBIG && prev66 !== null && n > prev66 && stkCamShown(cam);
        if (big66) stkBigIn(chip, n);                                           // #66 数が増えた＝大きく出る
        else if (n > (chip.__n || 0) && !chip.__bigIn) {                   // 数が増えた（出た瞬間も）＝ポン
          chip.classList.remove("up"); void chip.offsetWidth; chip.classList.add("up");
          setTimeout(function () { chip.classList.remove("up"); }, 600);
        }
        chip.__n = n;
        setFrame(n >= 5);
        if (frame) frame.classList.toggle("f6", STK6 && n >= 6); // #59
      });
      if (pid && !held66 && stkReal66) stkLastN[pid] = n; // #66（#66b 本物の state が届くまでは覚えない）
    });
  }
  if (DEBUG) window.__stk = { at: streakAt, cur: currentStreakOf, render: renderStreakChips, hold: stkHold, lastN: stkLastN };
  /* ══ §157 バッジは当てた人について行く（10/18 Naoto「席替えしたら演出はそのままやり切って、バッジから移す」） ══
     ・前奏（スロット・神降臨など）は始まった席でやり切る（途中の演出を動かすと CSS の動きとタイマーがずれる＝作り直しが要る）
     ・バッジは出る瞬間に当てた人の席へ（fireHitFx）／バッジが出ている35秒の間に席替えしたら、残り時間のままバッジと枠の光を新しい席へ（followBadges）
     ・移した先では 0.5秒の「ポン」（hitPop）がもう一度入る＝移ったことが分かる
     ・当てた人が席にいない（配信者を変えた）ときは動かさない。&badgefollow=0 で旧 */
  var BADGEFOLLOW = params.get("badgefollow") !== "0";
  var badgeLive = {}; // 的中ID → { hit, key, slot, until }＝いま出ているバッジ
  function slotOfRacer(name) {
    if (!name || !state) return null;
    var s = seatMap();
    return s.a && s.a.name === name ? "a" : s.b && s.b.name === name ? "b" : null;
  }
  function hitCamOn(cam, hit, key) {
    cam.classList.add("hit-fx");
    if (key) cam.classList.add("m-" + key);             // 個人演出のフック（8/8 FB73）
    if (hit.note) cam.classList.add("hit-fx-note");     // note＝黄金の強パルス（8/7 FB59）
    if (hit.manche) cam.classList.add("hit-fx-manche"); // 万車＝レインボーパルス（8/7 FB59・旧赤）
  }
  function hitCamOff(cam, key) {
    if (cam.querySelector(".hit-fx-badge")) return; // ほかの的中のバッジが残っている＝光はそのまま
    cam.classList.remove("hit-fx", "hit-fx-note", "hit-fx-manche");
    if (key) cam.classList.remove("m-" + key);
  }
  function showBadgeAt(slot, hit, key, ms) {
    badgeLive[hit.id] = { hit: hit, key: key, slot: slot, until: Date.now() + ms };
    fxWipes(slot).forEach(function (cam) { hitCamOn(cam, hit, key); showHitBadge(cam, hit, key, ms); });
  }
  function followBadges() {
    if (!BADGEFOLLOW) return;
    var now = Date.now();
    Object.keys(badgeLive).forEach(function (id) {
      var b = badgeLive[id];
      if (b.until <= now) { delete badgeLive[id]; return; }
      var to = slotOfRacer(b.hit.racerName);
      if (!to || to === b.slot) return;
      fxWipes(b.slot).forEach(function (cam) {
        Array.prototype.forEach.call(cam.querySelectorAll(".hit-fx-badge"), function (el) {
          if (el.getAttribute("data-hid") === String(id)) el.parentNode.removeChild(el);
        });
        hitCamOff(cam, b.key);
      });
      if (b.until - now > 300) showBadgeAt(to, b.hit, b.key, b.until - now);
      else delete badgeLive[id];
    });
  }
  function showHitBadge(cam, hit, key, ms) {
    ms = ms || HIT_FX_MS;
    var old = cam.querySelector(".hit-fx-badge");
    if (old) old.parentNode.removeChild(old);
    var badge = document.createElement("div");
    badge.setAttribute("data-hid", String(hit.id)); // §157 席替えで移すときの目印
    var streak = hitStreakOf(hit);
    badge.className = "hit-fx-badge" + (hit.manche ? " manche" : "") + (hit.note ? " note" : "") +
      (streak >= 2 ? " streak" : "") + (streak >= 4 ? " streak-hi" : "") + (SKCOLOR && streak >= 2 ? " sk" + Math.min(streak, 5) + (STK6 && streak >= 6 ? " sk6" : "") : "") + (key ? " m-" + key : "");
    // 式別が混ざった同時的中ではラベルを出さない（片方だけ出すと嘘になる・8/27 FB148）
    var typeLabel = (!hit.mixedType && hit.type && hit.type !== "3連単") ? " " + hit.type : "";
    // 同時に複数当たったら倍率を全部並べる（同着で両方の並びを持っていた時など・8/27 FB148）。
    // 高い方が先＝見出しになる
    var mults = (hit.mults && hit.mults.length ? hit.mults : [hit.mult]).filter(Boolean);
    var multLabel = mults.length ? " " + mults.map(function (m) { return multTxt(m) + "倍"; }).join("＋") : "";
    // 万車＝レインボー・note＝黄金（8/7 FB59）。万車×noteは虹背景＋noteラベルで両立
    // 連続的中（§22）＝「的中！」の部分を「3連続的中！」に（万車・note・同着の頭の言葉はそのまま前に付く）
    var hitWord = streak >= 2 ? streak + "連続的中！" : "的中！";
    // §83（9/28 Naoto）連続中の万車も「🌈 万車 3連続的中！」→「3連続的中！ 🌈 万車」（万車が3連続と読まれない）。連続でない万車は「🌈 万車的中！」のまま
    badge.textContent = hit.manche
      ? (streak >= 2 ? hitWord + " 🌈 万車" : "🌈 万車" + hitWord) + (hit.note ? " page" : "") + multLabel
      /* §82（9/28 Naoto）連続中のnote的中は「🔥 note 3連続的中！」だと「noteが3連続」と読める＝「🔥 3連続的中！ note」（万車と同じ後ろ付け）。
         連続でない note 的中は従来どおり「🔥 note的中！」 */
      : (hit.note ? (streak >= 2 ? "🔥 " + hitWord + " page" : "🔥 page" + hitWord) : hit.deadHeat ? "🎯 同着ダブル" + (streak >= 2 ? " " : "") + hitWord : "🎯 " + hitWord) + typeLabel + multLabel;
    cam.appendChild(badge);
    fitHitBadge(badge, cam); // ワイプ幅いっぱいの最大サイズ（はみ出す時だけ段階縮小・8/7 FB59）
    setTimeout(function () {
      if (badge.parentNode) badge.parentNode.removeChild(badge);
      if (!cam.querySelector(".hit-fx-badge")) {
        cam.classList.remove("hit-fx"); cam.classList.remove("hit-fx-manche"); cam.classList.remove("hit-fx-note");
        if (key) cam.classList.remove("m-" + key); // 個人演出のフックも一緒に外す（8/8 FB73）
      }
    }, ms);
  }

  /** 的中バッジの自動フィット（8/7 FB59）：基本サイズ＝ワイプ幅いっぱい・実テキストが収まらない時だけ
      font-sizeを段階縮小（transformはバウンスのアニメが専有しているためサイズはフォントで合わせる） */
  function fitHitBadge(badge, cam) {
    var avail = cam.clientWidth - 20;
    if (avail <= 0) return;
    var fs = parseFloat(getComputedStyle(badge).fontSize) || 40;
    var guard = 0;
    while (badge.scrollWidth > avail && fs > 16 && guard < 14) {
      fs -= 2;
      badge.style.fontSize = fs + "px";
      guard++;
    }
  }

  /* ---------- 背景（透過穴つき） ---------- */
  /* 🔴9/26 白帯の真因＝この背景の穴は読み込み時に1回だけ開けていた。読み込んだ瞬間にNEXT枠が出ていた席は穴が362幅で固定され、
     あとで枠を畳んで .cam が544に広がっても左182pxに背景（白テーマ #dde4ec→#f9fbfd）が残っていた＝8/27以来の白帯すべて。
     カメラ・OBSは無関係。→ 穴の位置が変わったら開け直す（1秒ごと＋描画直後。形が同じなら何もしない） */
  var backdropSig = "";
  function buildBackdrop() {
    var svg = $("backdrop");
    var cs = getComputedStyle(document.body);
    var bg1 = cs.getPropertyValue("--bg1").trim();
    var bg2 = cs.getPropertyValue("--bg2").trim();
    var holes = [];
    if (!DEBUG) {
      var stageRect = $("stage").getBoundingClientRect();
      document.querySelectorAll("#scene-" + SCENE + " [data-hole]").forEach(function (el) {
        var r = el.getBoundingClientRect();
        holes.push({
          x: r.left - stageRect.left, y: r.top - stageRect.top,
          w: r.width, h: r.height,
        });
      });
    }
    var d = "M0 0H1920V1080H0Z" + holes.map(function (h) {
      return "M" + h.x + " " + h.y + "h" + h.w + "v" + h.h + "h-" + h.w + "Z";
    }).join("");
    var sig = d + "|" + bg1 + "|" + bg2;
    if (sig === backdropSig) return;
    backdropSig = sig;
    svg.innerHTML =
      '<defs><radialGradient id="bgGrad" cx="30%" cy="20%" r="80%">' +
      '<stop offset="0%" stop-color="' + bg2 + '"/><stop offset="100%" stop-color="' + bg1 + '"/>' +
      "</radialGradient></defs>" +
      '<path d="' + d + '" fill="url(#bgGrad)" fill-rule="evenodd"/>';
  }

  /* ---------- 状態反映 ---------- */
  /* maxSeenRev＝適用済みの最大rev（8/26 演出2連続再生の根治）。
     従来の「今のstate.revと同一なら捨てる」だけでは古いrevを弾けず、遅れて届いた
     古いポーリング応答（GASの302→404リトライ等で応答が追い越されることがある）が
     適用されて状態が数秒だけ巻き戻り、的中演出の再発火の引き金になっていた。
     ・楽観BC（revなし）は常に適用＝コンソールの最新の意図
     ・巻き戻り2000以上だけはバックエンド初期化とみなして受け入れる
       （revの進みは1日600前後＝遅延応答がそこまで古いことはあり得ない） */
  var maxSeenRev = 0;
  // 本物の state を一度でも受け取ったか（起動直後の既定 state での描画を演出の記憶に使わない・10/26）
  var stateApplied = false;
  /* 🧪§96（9/29 Naoto「テスト用OBSだけにはリセットボタンほしい」）コンソールの「🧪テストをリセット」が state.testResetAt を新しくする
     → テスト接続（IS_TEST_BACKEND）のOBSだけ「演出の記憶」を捨てる＝同じ結果を入れ直しても演出が最初から出る。本番のOBSは何もしない。
     捨てるもの＝出した演出（firedFx・sessionStorage 分も）／既知の的中（seenHits）／回収カウントアップ（refAnim）／
     プラ転・節目（platenSt）／最高額（recSeen）／的中ロール（tick*）／買目の強調（hitGlows）／的中時の自動シーン切替（hitSwitched） */
  var TEST_BE = !!(window.APP_CONFIG && window.APP_CONFIG.IS_TEST_BACKEND);
  var lastTestReset; // undefined＝まだ一度も見ていない（読み込み直後の値は「見た」扱いにするだけ）
  function testResetCheck(s) {
    if (!TEST_BE) return;
    var tr = (s && s.testResetAt) || "";
    if (lastTestReset === undefined) { lastTestReset = tr; return; }
    if (tr === lastTestReset) return;
    lastTestReset = tr;
    firedFx = {}; saveFired();
    seenHits = {};
    refAnim = {}; platenSt = {}; recSeen = null;
    tickSeen = null; tickHold = {}; tickGlow = {};
    hitGlows = []; hitPhase0 = 0;
    hitSwitched = {};
  }
  /* §128（10/7 Naoto）日付が変わったら演出の記憶を捨てる（§96のテスト用リセットと同じもの・本番も）。
     10/7 ムネオの今日最初の的中で「プラ転！」＝前日 10/6 をマイナスで終えた platenSt.losing が、OBSが夜のあいだ読み直されず残っていた。
     進んだ時だけ（日付が戻る遅延応答では捨てない）。読み込み直後の日付は「見た」扱いにするだけ。&dayfx=0 で旧 */
  var DAYFX = params.get("dayfx") !== "0";
  var lastStateDate;
  function dateResetCheck(s) {
    if (!DAYFX || !s || !s.date) return;
    if (lastStateDate === undefined) { lastStateDate = s.date; return; }
    if (s.date <= lastStateDate) return;
    lastStateDate = s.date;
    firedFx = {}; saveFired();
    seenHits = null; // 起動直後と同じ扱い＝その日すでにある的中をまとめて演出しない（§96は {}＝入れ直した的中を出すため）
    refAnim = {}; platenSt = {}; recSeen = null;
    tickSeen = null; tickHold = {}; tickGlow = {};
    hitGlows = []; hitPhase0 = 0;
    hitSwitched = {};
  }
  function applyState(s, path) {
    if (!s) return;
    if (s.rev) {
      var back = maxSeenRev - s.rev;
      if (back >= 0 && back < 2000) return; // 同一・古いrevの遅延応答は適用しない
      maxSeenRev = s.rev;
    }
    var base = window.Derive.defaultState(todayStr());
    var merged = Object.assign({}, base, s);
    merged.cfg = Object.assign({}, base.cfg, s.cfg || {});
    merged.ad = Object.assign({}, base.ad, s.ad || {});
    state = window.Derive.normalizeState(merged);
    stkReal66 = true; // #66b 本物の state が届いた
    derived = window.Derive.day(state);
    testResetCheck(state); // §96 テスト接続だけ＝リセットの合図なら演出の記憶を捨ててから描く
    dateResetCheck(state); // §128 日付が進んだら演出の記憶を捨てる（前日の「マイナス中」でプラ転が出ないように）
    syncPath = path;
    lastSyncAt = new Date();
    stateApplied = true;
    renderAll();
    followBadges(); // §157 席替えでバッジを新しい席へ
    checkNewHits();
    if (STKWAIT) { try { renderStreakChips(); } catch (e) {} } // #30
    celebrateCheck(state); // §182 登録者のお祝い
    if (window.TeamBuy) window.TeamBuy.state(state); // 12/29 俺たちの買い目（team.js）
  }

  function renderAll() {
    renderVenueTabs();
    renderPreds();
    renderStartList();
    renderCampaign();
    renderResultScene();
    renderBrb();
    renderAd();
    renderTimers();
    renderStreakChips(); // §173
    renderDbg();
  }
  setInterval(function () { try { renderStreakChips(); } catch (e) {} }, 1000); // §173 的中バッジが消えたら札を戻す（バッジの出入りは描き直しを起こさない）

  function renderDbg() {
    if (!DEBUG) return;
    // 今どのレースを描いているか＝①②③とも同じ（操作中のレース）
    var cv = state.venues[state.activeVenue];
    var tk = cv ? "｜" + cv.name + " " + (state.currentRace[cv.name] || "?") + "R" : "";
    $("dbg").textContent = "scene:" + SCENE + tk + "｜rev " + state.rev +
      "｜経路 " + syncPath + "｜BC " + (window.Sync.bcAlive ? "alive" : "-") +
      // OBS権限＝自動シーン切替（FB95）の可否確認用。4以上＝setCurrentScene可
      (window.obsstudio ? "｜OBS権限 " + (obsCtrlLevel === null ? "?" : obsCtrlLevel + (obsCtrlLevel >= 4 ? "(切替可)" : "(切替不可・要設定)")) : "") +
      (lastSyncAt ? "｜" + pad2(lastSyncAt.getHours()) + ":" + pad2(lastSyncAt.getMinutes()) + ":" + pad2(lastSyncAt.getSeconds()) : "");
  }

  /* ---------- 起動 ---------- */
  window.Sync.initChannel(function (msg) {
    if (msg.type === "state") applyState(msg.state, "BC");
    renderDbg();
  });
  window.Sync.startPolling(function (s) { applyState(s, "poll"); });

  /* 出走表つきの時刻表（12/29）＝得点・年齢・期別・成績を、自動取得と同じ置き場所へ入れる */
  function mttSeed(t) {
    if (!t || t.source !== "manual") return;
    (t.venues || []).forEach(function (v) { (v.races || []).forEach(function (r) {
      if (!r.racers || !r.racers.length) return;
      var sc = {}, ag = {}, cd = {};
      r.racers.forEach(function (p) { if (p.sc) sc[p.no] = p.sc; if (p.age) ag[p.no] = p.age; cd[p.no] = { c: p.rank || "", t: p.term || "", k: p.kyaku || "", st: p.st || [], h: "" }; });
      narabiAuto[window.Derive.raceKey(v.name, r.no)] = { val: "", scores: sc, ages: ag, lines: [], cards: cd, at: Date.now() };
    }); });
  }
  function loadTimetable() {
    window.Sync.fetchTimetable(0).then(function (t) {
      timetable = t;
      timerRowKeys = ""; // 行再構築
      // 日跨ぎで得点・ラインを全破棄。raceKeyは「場|R」で日付を持たないため、OBSソースを
      // 開きっぱなしにすると前日の同じ場・同じRの値が残り続ける（8/8・視聴者指摘で発覚）
      if (t && t.date && t.date !== narabiDate) {
        narabiAuto = {};
        seatLinesMemo = {};
        narabiDate = t.date;
      }
      var now = Date.now();
      Object.keys(narabiAuto).forEach(function (k) {
        var e = narabiAuto[k];
        if (e.pending) return;
        // 未発表で空だったものは10分ごとに再試行（GAS側にも10分のネガティブキャッシュあり）／
        // 取得済みも60分で捨てて取り直す（欠場・補充で出走表が入れ替わるため）
        if (!hasRaceInfo(e) || (e.at && now - e.at > 3600000)) delete narabiAuto[k];
      });
      mttSeed(t);
      if (window.TeamBuy) window.TeamBuy.timetable(t);
      renderTimers();
      renderBrb();
      renderStartList();
      renderVenueTabs(); // note勝負の終了判定は時刻表基準（8/10 FB113）＝時刻表が届いたら即再評価
      if (ODDS) { renderPreds(); pollOdds(); } // 買目オッズ（§13）＝場コードが引けるようになった瞬間に取りに行く
    }).catch(function () {
      setTimeout(loadTimetable, 15000); // 起動直後の取得失敗で10分空白にならないよう即リトライ
    });
  }
  loadTimetable();
  setInterval(loadTimetable, (window.APP_CONFIG.TT_POLL_MS || 600000));
  if (ODDS) { setTimeout(pollOdds, 3000); setInterval(pollOdds, 10000); } // 買目オッズ（§13）＝10秒ごと（GASは20秒キャッシュ＝keirin.jpへの実アクセスは増えない・9/25）

  var fitTick = 0;
  setInterval(function () {
    tickClock();
    renderTimers();     // カードセット変化時のみDOM再構築
    tickBrb();
    autoSceneTick();    // 発走時刻の自動シーン切替（8/9 FB95・表示中ソースのみ実行）
    // 毎秒＝①②③帯・ライン行の自己修復（8/6 FB32/37/44・8/12で③を追加）
    if (++fitTick % 4 === 0) {
      fitTalkBands(); fitRaceBands();
      fitNarabi(SL_TALK.narabi); fitNarabi(SL_TK.narabi);
      fitSeatCards(); // 空席の出走表＝席が空いた瞬間に行の高さを実寸へ（9/25）
    }
    if (nhBoundary !== null && nowSec() >= nhBoundary) renderVenueTabs(); // note勝負＝終了レースを個々に消す（8/10 FB113）
    sweepHitGlows();    // 的中買目チップ強調の期限切れ掃除（8/10 FB119・27秒で通常表示へ）
  }, 250);              // 0.25秒刻み＝信号機色の切替と音のズレを知覚できない範囲に抑える

  tickClock();
  renderAll();
  requestAnimationFrame(buildBackdrop);
  setInterval(buildBackdrop, 1000); // 穴の位置が変わったら開け直す（NEXT枠の出し入れ・席替え等。変化なしなら即return）
})();
