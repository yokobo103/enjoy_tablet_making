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
    'html.embed #stage{flex:1;min-width:0}'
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
    var st = document.createElement('style');
    st.id = 'embedSpecStyle';
    st.textContent = EMBED_CSS;
    (document.head || root).appendChild(st);
  }
  initEmbedMode();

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
      'fluidbed.html': 0.88,
      'coating.html': 0.98,
      'mixing.html': 0.74,
      'prototype.html': 0.98,
      'rotary.html': 0.88
    };
    function isEmbedMode() {
      try {
        return !!(document.documentElement && document.documentElement.classList &&
          document.documentElement.classList.contains('embed'));
      } catch (e) { return false; }
    }
    function embedCamFactor() {
      if (!isEmbedMode()) return 1;
      var w = (typeof window !== 'undefined' && window.innerWidth) || 0;
      var h = (typeof window !== 'undefined' && window.innerHeight) || 0;
      if (!w || !h) return 1;
      var a = w / h;
      if (a >= EMBED_NATIVE_ASPECT) return 1;
      var page = '';
      try { page = (location.pathname || '').split('/').pop() || ''; } catch (e) {}
      var coef = EMBED_CAM_COEF[page] || 1;
      var f = (EMBED_NATIVE_ASPECT / a) * coef;
      if (f < 1) f = 1;
      if (f > 2.4) f = 2.4;
      return f;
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
