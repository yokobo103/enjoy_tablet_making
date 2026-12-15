/* controls-spec.js — 共通視点操作モジュール（錠剤づくりゲーム 3D展示ページ共通）
 *
 * applyControlSpec(controls, camera, renderer):
 *   - ダンピングを有効化する
 *   - 右ドラッグ = パン を有効化する
 *   - 呼び出し時点のカメラ位置とターゲットを「ホーム」として記録し、
 *     キャンバスのダブルクリックでホームへリセットする
 *   - 左下に共通ヒント「ドラッグ: 視点／ホイール: 拡大／ダブルクリック: リセット」を表示する
 *
 * applyQueryParams(map):
 *   - URLクエリパラメーターをスライダーへ反映する。map は { クエリキー: スライダー要素ID }。
 *   - そのページに存在しないキー・要素は無視する。範囲外の値はスライダーの min/max に丸める。
 *   - 反映後に 'input' イベントを発火し、各ページ既存の更新処理を走らせる。
 *     スクリプト実行中（readyState === 'loading'）に呼ばれた場合は、
 *     各ページのイベント登録が済む DOMContentLoaded まで遅延させる。
 *
 * applyLiveParams(map):
 *   - 親ページ（ゲーム本体）からの postMessage を受け取り、同じ map で
 *     applyQueryParams と同じ経路（丸め＋'input' 発火）でスライダーへ反映する。
 *   - メッセージ形式: { type: 'tablet3d-params', params: { クエリキー: 値, ... } }
 *   - 送信元オリジンが自ページと異なるもの（file: の 'null' を除く）は受け付けない。
 *
 * embed モード（?embed=1）:
 *   - このモジュールが読み込まれた時点で <html> に .embed を付け、埋め込み用
 *     スタイルを注入する。各ページのヘッダーとパラメーターパネル（入力系）を
 *     隠し、シーン＋共通ヒント＋読み出し表示だけにする。単独で開いた場合
 *     （embed=1 なし）は従来どおりパネルありで表示される。
 *   - カメラ補正: iframe のアスペクトがシーン本来の構図（~1.75）より狭い
 *     場合、ホーム方向は変えず距離だけを (1.75 / アスペクト) × 工程別係数
 *     で拡大する。ダブルクリックのリセット先も補正後のホームになる。
 */
(function (global) {
  'use strict';

  /* ---------- embed mode ---------- */
  var EMBED_CSS = [
    'html.embed header{display:none!important}',
    /* panel-type pages (fluidbed / mixing / coating): stage on top, readouts as a bottom strip */
    'html.embed .layout{grid-template-columns:minmax(0,1fr)!important;grid-template-rows:minmax(0,1fr) auto;gap:0!important;height:100dvh;min-height:0;align-items:stretch}',
    'html.embed .stage{min-height:0}',
    /* panel-type scenes: the stage grid item otherwise stops at ~62% of the
       iframe height, leaving a dead band under the canvas and squashing the
       portrait fit. Fill the row so the canvas is truly portrait. */
    'html.embed .layout>.stage{height:100%}',
    'html.embed .panel{border-left:none!important;border-top:1px solid var(--line);overflow:visible;padding:8px 14px 10px}',
    'html.embed .panel h2{display:none!important}',
    'html.embed .panel .ctl,html.embed .panel .presets,html.embed .panel .modes,html.embed .panel .note,html.embed .panel .legend{display:none!important}',
    'html.embed .outs{grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}',
    'html.embed .out{padding:6px 10px}',
    'html.embed .out .num{font-size:19px}',
    /* coating: full-bleed wrap, no caption text, keep readout + status sections only */
    'html.embed .wrap{max-width:none;padding:0}',
    'html.embed .stage{display:flex;flex-direction:column}',
    'html.embed .stage .caption{display:none!important}',
    'html.embed #view{flex:1;height:auto;min-height:0}',
    'html.embed .panel section:nth-of-type(1),html.embed .panel section:nth-of-type(4){display:none!important}',
    'html.embed .panel section+section{margin-top:8px!important}',
    /* prototype / rotary: HUD readouts live on the stage, so the whole aside goes away */
    'html.embed aside{display:none!important}',
    'html.embed #stage{flex:1;min-width:0}',
    /* with the stage filling the frame, the bottom-left legend would sit
       under the shared hint pill; lift it above the pill */
    'html.embed .legend{bottom:46px}',
    /* the camera hint pill leaves the bottom-left (owner pass 2026-12-08):
       at the stage's bottom edge it sat on the readout strip / legend.
       Default embed spot is the top centre of the stage, where no page
       puts text; press pages override it to the bottom-right below. */
    'html.embed #ctrlSpecHint{left:50%!important;right:auto!important;top:10px!important;bottom:auto!important;transform:translateX(-50%)}',
    /* top-of-stage text runs a size smaller in embed (owner's pass 2026-11-30):
       the state badge on panel-type scenes and the press HUD */
    'html.embed .state-badge{padding:8px 11px}',
    'html.embed .state-badge .cap{font-size:10px}',
    'html.embed .state-badge .state{font-size:18px}',
    'html.embed .state-badge .hint{font-size:11px;line-height:1.55}',
    'html.embed .hud-phase .value{font-size:1.45rem}',
    'html.embed .hud-spec .row{font-size:.84rem}'
  ].join('\n');

  /* ---------- read band (fluidbed / mixing / milling embeds) ----------
     Owner pass 2026-12-01: the state badge and the particle legend sat ON
     the machine and were hard to read. On these three pages the canvas
     gives up a fixed band at the bottom of the stage, and both texts live
     in that band over the plain stage background — always in the same
     place, never over the drawing. Other pages are untouched. */
  var READBAND_CSS = [
    'html.embed.readband #view{bottom:146px}',
    'html.embed.readband #gl{bottom:178px}',
    'html.embed.readband .state-badge{top:auto;bottom:46px;left:10px}',
    'html.embed.readband .badge{top:auto;bottom:52px;left:10px;max-width:44%}',
    'html.embed.readband .legend{bottom:8px;left:10px}',
    'html.embed.readband .legend:has(ul){left:auto;right:10px;max-width:48%}',
    /* the shared camera hint pill would otherwise sit on the readout
       strip at the iframe's bottom edge; it goes to the top centre,
       clear of the whole read band (owner pass 2026-12-08) */
    'html.embed.readband #ctrlSpecHint{left:50%!important;right:auto!important;top:10px!important;bottom:auto!important;transform:translateX(-50%)}'
  ].join('\n');

  /* press pages (prototype / rotary): both top corners carry HUD text
     (phase left, spec right), so the hint pill parks at the bottom-right,
     opposite the legend (owner pass 2026-12-08) */
  var PRESS_CSS = [
    'html.embed #ctrlSpecHint{left:auto!important;right:10px!important;top:auto!important;bottom:10px!important;transform:none}'
  ].join('\n');

  function initEmbedMode() {
    var embed = false;
    try { embed = new URLSearchParams(location.search).get('embed') === '1'; }
    catch (e) { return; }
    if (!embed) return;
    var root = document.documentElement;
    if (!root) return;
    if (root.classList) root.classList.add('embed');
    else root.className += ' embed';
    var page = '';
    try { page = (location.pathname || '').split('/').pop() || ''; } catch (e) {}
    var rb = (page === 'fluidbed.html' || page === 'mixing.html' || page === 'milling.html');
    if (rb) { if (root.classList) root.classList.add('readband'); else root.className += ' readband'; }
    var press = (page === 'prototype.html' || page === 'rotary.html');
    var tour = false;
    try { tour = new URLSearchParams(location.search).get('tour') === '1'; } catch (e) {}
    if (tour && root.classList) root.classList.add('tour');
    /* Prologue (tour=1): Nyabit's line already says what is happening, so
       the state badge (造粒中/乾燥中 + hint), the particle legend and the
       camera hint only sit on the machine. Hide them and give the canvas
       the read band back. The game console (no tour=1) keeps its readouts. */
    var TOUR_CSS = [
      'html.embed.tour .state-badge,html.embed.tour .badge,html.embed.tour .legend,html.embed.tour #ctrlSpecHint{display:none!important}',
      'html.embed.tour.readband #view{bottom:0}',
      'html.embed.tour.readband #gl{bottom:0}'
    ].join('\n');
    var st = document.createElement('style');
    st.id = 'embedSpecStyle';
    st.textContent = EMBED_CSS + (rb ? READBAND_CSS : '') + (press ? PRESS_CSS : '') + (tour ? TOUR_CSS : '');
    (document.head || root).appendChild(st);
    if (rb) setTimeout(function () { try { window.dispatchEvent(new Event('resize')); } catch (e) {} }, 60);
  }
  initEmbedMode();

  /* ---------- milling embed: keep the batch looping ----------
     The co-mill scene runs ONE finite batch and then sits finished
     (badge 整粒完了, rotor idling) for good — it is the only tour
     station that stops. In embed mode only, watch the badge and, a
     few seconds after a batch completes, press the page's own reset
     button so a fresh batch starts and the station keeps moving for
     as long as the visitor stays. The standalone exhibit (no
     embed=1) keeps its single-batch behaviour, and the scene file
     itself is untouched: this lives entirely in the embed layer. */
  function initMillingAutoLoop() {
    var page = '';
    try { page = (location.pathname || '').split('/').pop() || ''; } catch (e) { return; }
    if (page !== 'milling.html') return;
    if (!document.documentElement || !document.documentElement.classList ||
        !document.documentElement.classList.contains('embed')) return;
    var pending = false;
    setInterval(function () {
      var badge = document.getElementById('badgeNow');
      var btn = document.getElementById('resetBtn');
      if (!badge || !btn) return;
      if (badge.textContent.indexOf('整粒完了') < 0) { pending = false; return; }
      if (pending) return;
      pending = true;
      setTimeout(function () {
        var b2 = document.getElementById('badgeNow');
        if (b2 && b2.textContent.indexOf('整粒完了') >= 0) btn.click();
      }, 3000);
    }, 800);
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initMillingAutoLoop);
    else initMillingAutoLoop();
  }

  /* ---------- camera spec ---------- */
  function applyControlSpec(controls, camera, renderer) {
    if (!controls || !camera) return;

    controls.enableDamping = true;
    controls.enablePan = true;
    if (controls.mouseButtons) {
      // 左 = 回転、右 = パン を明示（OrbitControls の既定と同じ割り当て）
      if (typeof THREE !== 'undefined') {
        controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
        controls.mouseButtons.RIGHT = THREE.MOUSE.PAN;
      }
    }

    var homePos = camera.position.clone();
    var homeTarget = controls.target ? controls.target.clone() : null;

    /* ----- embed camera correction -----
     * The scenes were composed for a wide standalone screen (aspect ~1.75).
     * Inside the console iframe the frame is narrower, so the subject overflows.
     * In embed mode only, pull the camera straight back along the home
     * direction by (nativeAspect / frameAspect) x per-scene coefficient.
     * Standalone display (no embed=1) is never corrected. */
    var EMBED_NATIVE_ASPECT = 1.75;
    var EMBED_CAM_COEF = {
      /* v7: the console main is portrait now (aspect ~0.89 vs ~1.02 in v6),
         so the coefficients come down by the same ratio (~x0.87) to keep
         each subject at the size that composed well in the v6 frame. */
      'fluidbed.html': 0.82,
      'coating.html': 0.95,
      'mixing.html': 0.72,
      'prototype.html': 0.98,
      'rotary.html': 0.88
    };
    /* Embed-only vertical framing (owner's pass 2026-11-30): the console
     * main is portrait, so each machine should sit in the lower half of the
     * frame, fitted to that portrait shape. Raising the home target's Y by
     * this amount (embed mode only) moves the subject down on screen by the
     * same amount. The press framing was approved as-is, so it gets 0. */
    var EMBED_TARGET_DY = {
      'fluidbed.html': 1.9,
      'coating.html': 0.35,
      'mixing.html': 1.15,
      'prototype.html': 0,
      'rotary.html': 0
    };
    function isEmbedMode() {
      try {
        return !!(document.documentElement && document.documentElement.classList &&
          document.documentElement.classList.contains('embed'));
      } catch (e) { return false; }
    }
    /* Tour mode (factory-tour prologue): the stage is wide but shorter than
     * the standalone composition, so the press overflows vertically. With
     * tour=1, pull the camera back by a per-page factor instead. Only the
     * prologue passes tour=1; the game console never does. */
    var TOUR_WIDE_COEF = {
      'prototype.html': 1.45
    };
    function isTourMode() {
      try { return new URLSearchParams(location.search).get('tour') === '1'; }
      catch (e) { return false; }
    }
    function embedCamFactor() {
      if (!isEmbedMode()) return 1;
      var w = (typeof window !== 'undefined' && window.innerWidth) || 0;
      var h = (typeof window !== 'undefined' && window.innerHeight) || 0;
      if (!w || !h) return 1;
      var a = w / h;
      if (a >= EMBED_NATIVE_ASPECT) {
        if (isTourMode()) {
          var tPage = '';
          try { tPage = (location.pathname || '').split('/').pop() || ''; } catch (e) {}
          return TOUR_WIDE_COEF[tPage] || 1;
        }
        return 1;
      }
      var page = '';
      try { page = (location.pathname || '').split('/').pop() || ''; } catch (e) {}
      var coef = EMBED_CAM_COEF[page] || 1;
      var f = (EMBED_NATIVE_ASPECT / a) * coef;
      if (f < 1) f = 1;
      if (f > 2.4) f = 2.4;
      return f;
    }
    /* Apply the embed target-Y shift before the home is captured below, so
     * the distance correction, the resize handler and the double-click
     * reset all work around the shifted target. */
    if (isEmbedMode() && homeTarget) {
      var dyPage = '';
      try { dyPage = (location.pathname || '').split('/').pop() || ''; } catch (e) {}
      var dyShift = EMBED_TARGET_DY[dyPage] || 0;
      if (dyShift) {
        homeTarget = homeTarget.clone();
        homeTarget.y += dyShift;
        if (controls.target) controls.target.copy(homeTarget);
        if (typeof controls.update === 'function') controls.update();
      }
    }
    var basePos = homePos.clone();
    var baseTarget = homeTarget;
    var curFactor = embedCamFactor();
    function correctedHome(f) {
      if (!baseTarget) return basePos.clone();
      return baseTarget.clone().add(basePos.clone().sub(baseTarget).multiplyScalar(f));
    }
    if (curFactor !== 1) {
      homePos = correctedHome(curFactor);
      camera.position.copy(homePos);
      if (typeof controls.update === 'function') controls.update();
    }
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('resize', function () {
        var nf = embedCamFactor();
        if (nf === curFactor || !baseTarget || !controls.target) return;
        var ratio = nf / curFactor;
        var off = camera.position.clone().sub(controls.target);
        camera.position.copy(controls.target.clone().add(off.multiplyScalar(ratio)));
        curFactor = nf;
        homePos = correctedHome(curFactor);
        homeTarget = baseTarget;
        if (typeof controls.update === 'function') controls.update();
      });
    }

    var dom = renderer && renderer.domElement;
    if (dom && dom.addEventListener) {
      dom.addEventListener('dblclick', function () {
        camera.position.copy(homePos);
        if (homeTarget && controls.target) controls.target.copy(homeTarget);
        if (typeof controls.update === 'function') controls.update();
      });
    }

    if (typeof document !== 'undefined' && document.body && !document.getElementById('ctrlSpecHint')) {
      var hint = document.createElement('div');
      hint.id = 'ctrlSpecHint';
      hint.textContent = 'ドラッグ: 視点／ホイール: 拡大／ダブルクリック: リセット';
      hint.style.cssText = [
        'position:fixed', 'left:10px', 'bottom:10px', 'z-index:9999',
        'background:rgba(10,22,38,.74)', 'color:#eaf2fb',
        'font-size:12px', 'line-height:1.5', 'padding:5px 11px',
        'border-radius:999px', 'pointer-events:none',
        'font-family:"Hiragino Kaku Gothic ProN","Noto Sans JP",sans-serif'
      ].join(';');
      document.body.appendChild(hint);
    }
  }

  /* ---------- parameter application (shared core) ---------- */
  function applyParamValues(map, getRaw) {
    Object.keys(map).forEach(function (key) {
      var raw = getRaw(key);
      if (raw === null || raw === undefined || raw === '') return;
      var el = document.getElementById(map[key]);
      if (!el) return;
      var v = parseFloat(raw);
      if (isNaN(v)) return;
      var min = parseFloat(el.min);
      var max = parseFloat(el.max);
      if (!isNaN(min)) v = Math.max(min, v);
      if (!isNaN(max)) v = Math.min(max, v);
      var step = parseFloat(el.step);
      if (!isNaN(step) && step > 0) v = Math.round(v / step) * step;
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  function applyQueryParams(map) {
    if (!map || typeof location === 'undefined') return;
    var run = function () {
      var q;
      try { q = new URLSearchParams(location.search); } catch (e) { return; }
      applyParamValues(map, function (key) { return q.get(key); });
    };
    if (typeof document !== 'undefined' && document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', run);
    } else {
      run();
    }
  }

  function applyLiveParams(map) {
    if (!map || typeof window === 'undefined' || !window.addEventListener) return;
    var pending = null;
    var flush = function () {
      if (!pending) return;
      var p = pending;
      pending = null;
      applyParamValues(map, function (key) {
        return Object.prototype.hasOwnProperty.call(p, key) ? p[key] : null;
      });
    };
    window.addEventListener('message', function (ev) {
      var d = ev && ev.data;
      if (!d || d.type !== 'tablet3d-params' || !d.params) return;
      var o = ev.origin || '';
      if (o && o !== 'null' && typeof location !== 'undefined' && location.origin && o !== location.origin) return;
      pending = d.params;
      if (typeof document !== 'undefined' && document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', flush);
      } else {
        flush();
      }
    });
  }

  global.applyControlSpec = applyControlSpec;
  global.applyQueryParams = applyQueryParams;
  global.applyLiveParams = applyLiveParams;
})(typeof window !== 'undefined' ? window : this);
