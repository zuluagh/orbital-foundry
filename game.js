// ===== 00_core (part) =====
// =====================================================================
// ORBITAL FOUNDRY v2 - 00_core.js  (owner: lead; builders treat as READ-ONLY)
// Imports, utilities, number formatting, event bus, tweens, 3D helpers, FX particles, UI helpers.
// Game data lives in 01_data.js, rules in 02_economy.js.
// game.js is ONE ES module concatenated from dev/parts/*.js (see CONTRACT.md).
// =====================================================================
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';

const VERSION = '2.0.0';
const SAVE_KEY = 'orbital-foundry-save-v2';
const QS = new URLSearchParams(location.search);
const IS_TEST = QS.has('test');

// ---------------------------------------------------------------- utils
const TAU = Math.PI * 2;
const UP = new THREE.Vector3(0, 1, 0);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
const randInt = (a, b) => Math.floor(rand(a, b + 1));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
function mulberry32(seed) {
  let a = seed | 0;
  return function () {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const Ease = {
  linear: (t) => t,
  inQuad: (t) => t * t,
  outQuad: (t) => 1 - (1 - t) * (1 - t),
  inCubic: (t) => t * t * t,
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  inOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  outBack: (t) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
  outElastic: (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    const c4 = TAU / 3;
    return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * c4) + 1;
  },
};

// ---------------------------------------------------------------- number formatting (honours Settings.notation)
/** current notation; Settings.set('notation', x) updates FMT.mode */
const FMT = { mode: 'short' };
const SUFFIXES = ['', 'K', 'M', 'B', 'T', 'Qa', 'Qi', 'Sx', 'Sp', 'Oc', 'No', 'Dc', 'Ud', 'Dd', 'Td'];
const WORDS = ['', 'thousand', 'million', 'billion', 'trillion', 'quadrillion', 'quintillion', 'sextillion',
  'septillion', 'octillion', 'nonillion', 'decillion'];
/** Human number in the player's chosen notation: short (1.25K), sci (1.25e3), eng (1.25e3 step 3), full (1,250), words (1.25 thousand) */
function fmt(n, dp = 1) {
  if (n === Infinity) return '∞';
  if (!isFinite(n)) return '0';
  const sign = n < 0 ? '-' : '';
  n = Math.abs(n);
  const mode = FMT.mode;
  if (n < 1000) {
    let s = n >= 100 ? Math.floor(n).toString() : n.toFixed(dp);
    if (s.indexOf('.') >= 0) s = s.replace(/\.?0+$/, '');
    return sign + s;
  }
  if (mode === 'full') return sign + Math.floor(n).toLocaleString('en-US');
  const exp = Math.floor(Math.log10(n));
  if (mode === 'sci') return sign + (n / Math.pow(10, exp)).toFixed(2) + 'e' + exp;
  const e3 = Math.floor(exp / 3);
  const v = n / Math.pow(1000, e3);
  const vs = v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2);
  if (mode === 'eng') return sign + vs + 'e' + (e3 * 3);
  if (mode === 'words' && e3 < WORDS.length) return sign + vs + ' ' + WORDS[e3];
  if (e3 < SUFFIXES.length) return sign + vs + SUFFIXES[e3];
  return sign + (n / Math.pow(10, exp)).toFixed(2) + 'e' + exp;
}
/** "+1.25/s" / "-0.4/s" / "0/s" */
function fmtRate(n) {
  if (Math.abs(n) < 0.005) return '0/s';
  return (n > 0 ? '+' : '') + fmt(n, 2) + '/s';
}
function fmtTime(sec) {
  if (!isFinite(sec)) return '∞';
  sec = Math.max(0, Math.floor(sec));
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m) return `${m}m ${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}
/** "metal 120, gems 40" -> used in tooltips/logs */
function fmtCost(cost) {
  return Object.keys(cost).map((r) => fmt(cost[r]) + ' ' + (RES_INFO[r] ? RES_INFO[r].name : r)).join(', ');
}
const Bus = {
  _h: {},
  on(ev, fn) { (this._h[ev] || (this._h[ev] = [])).push(fn); return fn; },
  off(ev, fn) { const a = this._h[ev]; if (a) { const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); } },
  emit(ev, data = {}) {
    const a = this._h[ev];
    if (!a) return;
    for (const fn of a.slice()) {
      try { fn(data); } catch (e) { console.error('[Bus:' + ev + ']', e); }
    }
  },
};

// ---------------------------------------------------------------- tweens (sim-time, pause-safe)
const Tweens = {
  list: [],
  /** onUpdate(easedT, rawT). Returns handle; set handle.dead = true to cancel. */
  add(duration, onUpdate, { delay = 0, ease = Ease.linear, onDone = null } = {}) {
    const tw = { t: -delay, duration: Math.max(1e-4, duration), onUpdate, ease, onDone, dead: false };
    this.list.push(tw);
    return tw;
  },
  /** run fn after `seconds` of sim time */
  after(seconds, fn) { return this.add(1e-4, () => {}, { delay: seconds, onDone: fn }); },
  update(dt) {
    const cur = this.list;
    this.list = [];
    const keep = [];
    for (const tw of cur) {
      if (tw.dead) continue;
      tw.t += dt;
      if (tw.t < 0) { keep.push(tw); continue; }
      const k = Math.min(1, tw.t / tw.duration);
      try { tw.onUpdate(tw.ease(k), k); } catch (e) { console.error('[Tween]', e); tw.dead = true; continue; }
      if (k >= 1) {
        tw.dead = true;
        if (tw.onDone) { try { tw.onDone(); } catch (e) { console.error('[Tween:done]', e); } }
      } else keep.push(tw);
    }
    this.list = keep.concat(this.list);
  },
};

/** Elastic scale-up "spawn bounce". Sets obj.userData.baseScale. */
function popIn(obj, { delay = 0, duration = 0.9, scale = 1, onDone = null } = {}) {
  const s0 = typeof scale === 'number' ? new THREE.Vector3(scale, scale, scale) : scale.clone();
  obj.userData.baseScale = s0.clone();
  obj.scale.setScalar(1e-4);
  if (delay > 0) obj.visible = false;
  return Tweens.add(duration, (e) => {
    obj.visible = true;
    obj.scale.copy(s0).multiplyScalar(Math.max(1e-4, e));
  }, { delay, ease: Ease.outElastic, onDone });
}
/** Squash-and-stretch wobble on an existing object (uses userData.baseScale). */
function boing(obj, amount = 0.3, duration = 0.6) {
  const base = obj.userData.baseScale || (obj.userData.baseScale = obj.scale.clone());
  return Tweens.add(duration, (e, k) => {
    const s = Math.sin(k * Math.PI * 3) * (1 - k) * amount;
    obj.scale.set(base.x * (1 - s * 0.5), base.y * (1 + s), base.z * (1 - s * 0.5));
  }, { onDone: () => obj.scale.copy(base) });
}

// ---------------------------------------------------------------- 3D helpers
/** rotate obj so its local +Y points along `normal` (unit, in parent space), plus optional spin about it */
function alignToNormal(obj, normal, spin = 0) {
  obj.quaternion.setFromUnitVectors(UP, normal);
  if (spin) obj.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(UP, spin));
  return obj;
}
const _matCache = new Map();
/** SHARED cached flat-shaded standard material. clone() it before animating per-instance. */
function flatMat(color, { rough = 0.78, metal = 0.05, emissive = null, emissiveIntensity = 1, opacity = 1 } = {}) {
  const key = [color, rough, metal, emissive, emissiveIntensity, opacity].join('|');
  let m = _matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: rough, metalness: metal });
    if (emissive) { m.emissive.set(emissive); m.emissiveIntensity = emissiveIntensity; }
    if (opacity < 1) { m.transparent = true; m.opacity = opacity; m.depthWrite = false; }
    _matCache.set(key, m);
  }
  return m;
}
/** SHARED unlit glowing material (blooms). intensity > 1 pushes it over the bloom threshold. */
function glowMat(color, intensity = 1.6, { additive = false, opacity = 1 } = {}) {
  const key = ['glow', color, intensity, additive, opacity].join('|');
  let m = _matCache.get(key);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), toneMapped: false });
    if (additive) { m.blending = THREE.AdditiveBlending; m.transparent = true; m.depthWrite = false; }
    if (opacity < 1) { m.transparent = true; m.opacity = opacity; m.depthWrite = false; }
    _matCache.set(key, m);
  }
  return m;
}
/** Mesh with shadows on by default */
function mkMesh(geo, mat, { cast = true, receive = true } = {}) {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast;
  m.receiveShadow = receive;
  return m;
}
function worldPosOf(obj, local = null, out = new THREE.Vector3()) {
  obj.updateWorldMatrix(true, false);
  return local ? obj.localToWorld(out.copy(local)) : out.setFromMatrixPosition(obj.matrixWorld);
}

// ---------------------------------------------------------------- FX: chunky low-poly particles
// World-space particles (they do NOT rotate with the planet). Two instanced pools:
// lit (debris/dust/smoke, flat-shaded) and glow (additive, unlit, blooms: sparks/flames).
const FX = (() => {
  const MAX = 1400;
  const pool = { lit: [], glow: [] };
  const rings = [];
  let scene = null, litMesh = null, glowMesh = null, ringGeo = null;
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  const tmpV = new THREE.Vector3();
  const black = new THREE.Color(0, 0, 0);

  function init(sc) {
    scene = sc;
    const geo = new THREE.IcosahedronGeometry(1, 0);
    litMesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ flatShading: true, roughness: 0.9, metalness: 0 }), MAX);
    glowMesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), MAX);
    for (const m of [litMesh, glowMesh]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.setColorAt(0, col.set(1, 1, 1));
      m.instanceColor.setUsage(THREE.DynamicDrawUsage);
      m.count = 0;
      m.frustumCulled = false;
      m.castShadow = false;
      m.receiveShadow = false;
      scene.add(m);
    }
    ringGeo = new THREE.RingGeometry(0.82, 1, 40);
  }
  function randDir(out) {
    const u = Math.random() * 2 - 1, th = Math.random() * TAU, s = Math.sqrt(1 - u * u);
    return out.set(s * Math.cos(th), u, s * Math.sin(th));
  }
  /**
   * emit({pos, dir?, cone=1, speed=2, speedJitter=0.5, count=10, life=0.8, size=0.12, sizeEnd=0,
   *       color='#fff', colorEnd?, glow=false, drag=1.5, gravity?: Vector3 (world accel),
   *       gravityCenter?: Vector3, gravityStrength=0, spread=0})
   */
  function emit(o) {
    const n = o.count ?? 10;
    const list = o.glow ? pool.glow : pool.lit;
    const c0 = new THREE.Color(o.color ?? '#ffffff');
    const c1 = new THREE.Color(o.colorEnd ?? o.color ?? '#ffffff');
    for (let i = 0; i < n; i++) {
      if (list.length >= MAX) list.shift();
      const p = {
        pos: o.pos.clone(),
        vel: new THREE.Vector3(),
        age: 0,
        life: (o.life ?? 0.8) * rand(0.7, 1.3),
        s0: (o.size ?? 0.12) * rand(0.6, 1.4),
        s1: o.sizeEnd ?? 0,
        c0, c1,
        drag: o.drag ?? 1.5,
        grav: o.gravity || null,
        gc: o.gravityCenter || null,
        gs: o.gravityStrength || 0,
        rot: new THREE.Euler(rand(0, TAU), rand(0, TAU), rand(0, TAU)),
        spin: rand(-6, 6),
      };
      if (o.spread) p.pos.add(randDir(tmpV).multiplyScalar(Math.random() * o.spread));
      const speed = (o.speed ?? 2) * (1 + (Math.random() * 2 - 1) * (o.speedJitter ?? 0.5));
      if (o.dir) {
        p.vel.copy(o.dir).normalize().addScaledVector(randDir(tmpV), o.cone ?? 1).normalize().multiplyScalar(speed);
      } else {
        randDir(p.vel).multiplyScalar(speed);
      }
      list.push(p);
    }
  }
  /** dusty hemisphere burst along a surface normal (world-space pos & normal) */
  function burst(pos, normal, { color = '#d9c9a8', count = 16, speed = 3, size = 0.12, life = 0.9, glow = false, gravityCenter = null } = {}) {
    emit({ pos, dir: normal, cone: 1.1, speed, count, size, life, color, glow, drag: 2.2,
      gravityCenter: gravityCenter || new THREE.Vector3(0, 0, 0), gravityStrength: 7 });
  }
  /** bright additive sparkle puff */
  function sparkle(pos, { color = '#fff4a8', count = 10, speed = 1.6, size = 0.07, life = 0.7 } = {}) {
    emit({ pos, count, speed, size, life, color, colorEnd: color, glow: true, drag: 2.5 });
  }
  /** expanding flat shock ring lying on the surface (world-space pos & normal) */
  function ring(pos, normal, { color = '#ffffff', radius = 1.6, life = 0.6, opacity = 0.9 } = {}) {
    if (!scene) return;
    const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(1.4), transparent: true, opacity, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    m.position.copy(pos).addScaledVector(normal, 0.03);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    m.scale.setScalar(0.05);
    m.renderOrder = 5;
    scene.add(m);
    rings.push({ m, age: 0, life, radius, opacity });
  }
  function stepList(list, mesh, dt, isGlow) {
    let n = 0;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      p.age += dt;
      if (p.age >= p.life) { list.splice(i, 1); continue; }
      const k = p.age / p.life;
      if (p.grav) p.vel.addScaledVector(p.grav, dt);
      if (p.gc && p.gs) { tmpV.copy(p.gc).sub(p.pos).normalize(); p.vel.addScaledVector(tmpV, p.gs * dt); }
      p.vel.multiplyScalar(Math.exp(-p.drag * dt));
      p.pos.addScaledVector(p.vel, dt);
      p.rot.x += p.spin * dt; p.rot.y += p.spin * 0.7 * dt;
      const s = lerp(p.s0, p.s1, k) * (k < 0.1 ? k / 0.1 : 1);
      dummy.position.copy(p.pos);
      dummy.rotation.copy(p.rot);
      dummy.scale.setScalar(Math.max(1e-4, s));
      dummy.updateMatrix();
      if (n < MAX) {
        mesh.setMatrixAt(n, dummy.matrix);
        col.copy(p.c0).lerp(p.c1, k);
        if (isGlow) col.lerp(black, Math.max(0, (k - 0.5) * 2));
        mesh.setColorAt(n, col);
        n++;
      }
    }
    // v2.1 perf: an empty pool costs no draw call and no buffer upload
    const was = mesh.count;
    mesh.count = n;
    mesh.visible = n > 0;
    if (n || was) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
  function update(dt) {
    if (!scene) return;
    stepList(pool.lit, litMesh, dt, false);
    stepList(pool.glow, glowMesh, dt, true);
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i];
      r.age += dt;
      const k = r.age / r.life;
      if (k >= 1) { scene.remove(r.m); r.m.material.dispose(); rings.splice(i, 1); continue; }
      r.m.scale.setScalar(Math.max(0.05, Ease.outCubic(k) * r.radius));
      r.m.material.opacity = r.opacity * (1 - k);
    }
  }
  function count() { return pool.lit.length + pool.glow.length; }
  return { init, emit, burst, sparkle, ring, update, count };
})();

// ---------------------------------------------------------------- shared DOM helpers for every HUD panel
// Panels from any part build their DOM with these so the look stays consistent. CSS for the
// classes below lives in style.css (HUD owner): .of-card .of-btn(.primary/.ghost/.danger/.small)
// .of-cost .of-chip(.ok/.bad/.cap) .of-row .of-grid .of-section .of-h .of-muted .of-progress>i .of-badge .of-tag .of-list
const UI = {
  /** h('div.of-card.big', {title:'x', onclick}, child|string ...) */
  h(sel, attrs, ...kids) {
    const parts = sel.split('.');
    const el = document.createElement(parts[0] || 'div');
    if (parts.length > 1) el.className = parts.slice(1).join(' ');
    if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
    if (attrs) {
      for (const k in attrs) {
        const v = attrs[k];
        if (v == null || v === false) continue;
        if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k === 'html') el.innerHTML = v;
        else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
        else if (k === 'dataset') Object.assign(el.dataset, v);
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.appendChild(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return el;
  },
  /** small inline icon for a resource; the HUD replaces this with real SVG icons at init */
  resIcon(r) {
    const c = RES_INFO[r] ? RES_INFO[r].color : '#fff';
    return `<span class="of-dot" style="background:${c}"></span>`;
  },
  /** cost chips row; call UI.refreshCost(el) (or UI.refreshAll(root)) to recolour by affordability */
  cost(cost) {
    const el = UI.h('div.of-cost');
    el._cost = cost;
    el.dataset.ofCost = '1';
    UI.setCost(el, cost);
    return el;
  },
  setCost(el, cost) {
    el._cost = cost;
    el.innerHTML = '';
    for (const r in cost) {
      const chip = UI.h('span.of-chip', { 'data-res': r, title: (RES_INFO[r] ? RES_INFO[r].name : r) });
      chip.innerHTML = UI.resIcon(r) + '<b></b>';
      chip.querySelector('b').textContent = fmt(cost[r]);
      el.appendChild(chip);
    }
    UI.refreshCost(el);
  },
  refreshCost(el) {
    const cost = el._cost || {};
    for (const chip of el.children) {
      const r = chip.dataset.res;
      const need = cost[r] || 0;
      const have = G.res[r] || 0;
      chip.classList.toggle('ok', have + 1e-9 >= need);
      chip.classList.toggle('bad', have + 1e-9 < need);
      chip.classList.toggle('cap', need > (G.cap[r] ?? Infinity) + 1e-9);
      const tt = (RES_INFO[r] ? RES_INFO[r].name : r) + ': ' + fmt(have) + ' / ' + fmt(need) +
        (need > (G.cap[r] ?? Infinity) ? ' (needs more storage)' : '');
      if (chip.title !== tt) chip.title = tt;
    }
  },
  refreshAll(root) { root.querySelectorAll('[data-of-cost]').forEach((el) => UI.refreshCost(el)); },
  btn(label, onClick, kind = 'primary', attrs = {}) {
    const b = UI.h('button.of-btn.' + kind, Object.assign({ type: 'button' }, attrs), label);
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      if (typeof Sfx !== 'undefined' && Sfx.play) Sfx.play('click');
      onClick(e);
    });
    return b;
  },
  progress(frac = 0) {
    const el = UI.h('div.of-progress', UI.h('i'));
    UI.setProgress(el, frac);
    return el;
  },
  setProgress(el, frac) { el.firstChild.style.width = (clamp(frac, 0, 1) * 100).toFixed(1) + '%'; },
  /** set textContent only when it changed (cheap for 8 Hz updates) */
  text(el, s) { s = String(s); if (el.textContent !== s) el.textContent = s; },
};

// ===== 01_data (part) =====
// =====================================================================
// ORBITAL FOUNDRY v2 - 01_data.js  (owner: lead; builders treat as READ-ONLY)
// All game content tables. Original names & balance (genre-inspired, not copied).
// =====================================================================

// ---------------------------------------------------------------- resources
const RES = ['metal', 'gems', 'wood', 'charcoal', 'oil', 'silicon', 'uranium', 'lava',
  'regolith', 'methane', 'titanium', 'gold', 'silver',
  'hydrogen', 'helium', 'ice', 'meteorite',
  'energy', 'plasma', 'science', 'fuel', 'antimatter'];
const RES_GROUPS = [
  { id: 'earth', name: 'Earth', res: ['metal', 'gems', 'wood', 'charcoal', 'oil', 'silicon', 'uranium', 'lava'] },
  { id: 'inner', name: 'Inner System', res: ['regolith', 'methane', 'titanium', 'gold', 'silver'] },
  { id: 'outer', name: 'Outer System', res: ['hydrogen', 'helium', 'ice', 'meteorite'] },
  { id: 'special', name: 'Power & Special', res: ['energy', 'plasma', 'science', 'fuel', 'antimatter'] },
];
// storeWith: second resource paid for that resource's Storage Upgrade (40% of the new cap).
// gather: manual button verb. convert: manual conversion recipe per 1 unit.
const RES_INFO = {
  metal:     { name: 'Metal',       color: '#b9c6d8', group: 'earth',   baseCap: 100, gather: 'Mine',  storeWith: null },
  gems:      { name: 'Gems',        color: '#ff5c8a', group: 'earth',   baseCap: 100, gather: 'Dig',   storeWith: 'metal' },
  wood:      { name: 'Wood',        color: '#c98a4b', group: 'earth',   baseCap: 100, gather: 'Chop',  storeWith: 'metal' },
  charcoal:  { name: 'Charcoal',    color: '#8a909c', group: 'earth',   baseCap: 100, convert: { wood: 2 }, convertVerb: 'Burn', storeWith: 'metal' },
  oil:       { name: 'Oil',         color: '#ffb547', group: 'earth',   baseCap: 100, gather: 'Pump',  storeWith: 'metal' },
  silicon:   { name: 'Silicon',     color: '#8fd3ff', group: 'earth',   baseCap: 100, storeWith: 'metal' },
  uranium:   { name: 'Uranium',     color: '#9dff6a', group: 'earth',   baseCap: 100, gather: 'Sift',  storeWith: 'regolith' },
  lava:      { name: 'Lava',        color: '#ff6a2b', group: 'earth',   baseCap: 100, storeWith: 'regolith' },
  regolith:  { name: 'Regolith',    color: '#d8d2c2', group: 'inner',   baseCap: 100, storeWith: 'metal' },
  methane:   { name: 'Methane',     color: '#7cf2c0', group: 'inner',   baseCap: 100, storeWith: 'regolith' },
  titanium:  { name: 'Titanium',    color: '#c7b8ff', group: 'inner',   baseCap: 100, storeWith: 'regolith' },
  gold:      { name: 'Gold',        color: '#f5b83d', group: 'inner',   baseCap: 100, storeWith: 'regolith' },
  silver:    { name: 'Silver',      color: '#e6edf5', group: 'inner',   baseCap: 100, storeWith: 'regolith' },
  hydrogen:  { name: 'Hydrogen',    color: '#6ec3ff', group: 'outer',   baseCap: 100, storeWith: 'regolith' },
  helium:    { name: 'Helium',      color: '#ffb3e6', group: 'outer',   baseCap: 100, storeWith: 'regolith' },
  ice:       { name: 'Ice',         color: '#bff4ff', group: 'outer',   baseCap: 100, storeWith: 'regolith' },
  meteorite: { name: 'Meteorite',   color: '#b07cff', group: 'outer',   baseCap: 100, convert: { plasma: 3 }, convertVerb: 'Forge', storeWith: 'regolith' },
  energy:    { name: 'Energy',      color: '#ffe45c', group: 'special', baseCap: 1000, gather: 'Crank', noStore: true },
  plasma:    { name: 'Plasma',      color: '#ff7ef0', group: 'special', baseCap: 1000, noStore: true },
  science:   { name: 'Science',     color: '#a98bff', group: 'special', baseCap: Infinity, noStore: true },
  fuel:      { name: 'Rocket Fuel', color: '#ff8f5c', group: 'special', baseCap: 100, storeWith: 'metal' },
  antimatter:{ name: 'Antimatter',  color: '#5cffe1', group: 'special', baseCap: 100000, noStore: true },
};

// ---------------------------------------------------------------- buildings
// Every building: {id, name, fam, tier, cat, res, place, cost, growth, prod, use, capAdd, unlock, desc}
//   cat   : dock category -> 'earth' | 'space' | 'power' | 'science' | 'industry' | 'launch'
//   place : where the 3D model goes. Earth-local kinds (Machines part): land ocean desert forest volcano coast orbit base
//           Off-world kinds (Space part): moon venus mars asteroids jupiter saturn pluto station pad
//   unlock: requirement string, see Economy.req(): 'tech:x' 'mon:x' 'place:x' 'up:x' 'res:x' or null (always)
const BUILDINGS = {};
const BUILDING_ORDER = [];
const FAMILIES = {};         // fam id -> {id, label, cat, res, tiers:[building ids]}
const FAMILY_ORDER = [];
const TIER_K = [1, 12, 250, 6000, 150000];          // cost multiplier per tier
const TIER_PROD = [1, 8, 45, 220, 1200];             // output multiplier per tier
const TIER_ENERGY = [0, 2, 9, 40, 180];              // energy use per machine
const TIER_INPUT = [2, 1.5, 1, 0.75, 0.5];           // input-per-output ratio for converter families
const TIER_UNLOCK = [null, 'tech:machines2', 'mon:circuit', 'mon:meteor', 'up:tier5'];
const TIER_MATS = [{}, { gems: 0.25 }, { silicon: 0.35, gold: 0.08 }, { titanium: 0.3, meteorite: 0.02 }, { meteorite: 0.12, helium: 0.25 }];
const TIER_NAMES = ['I', 'II', 'III', 'IV', 'V'];

function addBuilding(b) {
  b.growth = b.growth || 1.1;
  b.prod = b.prod || {};
  b.use = b.use || {};
  BUILDINGS[b.id] = b;
  BUILDING_ORDER.push(b.id);
  if (!FAMILIES[b.fam]) { FAMILIES[b.fam] = { id: b.fam, label: b.famLabel || b.name, cat: b.cat, res: b.res, tiers: [] }; FAMILY_ORDER.push(b.fam); }
  FAMILIES[b.fam].tiers.push(b.id);
  return b;
}
/** producer family with 5 tiers. spec: {label,res,cat,place|places[5],names[5],t1:{cost},unlock,inputs?,prodMul?,energyMul?,descs?} */
function producerFamily(fam, spec) {
  spec.names.forEach((name, i) => {
    const cost = {};
    let sum = 0;
    for (const r in spec.t1) { cost[r] = Math.ceil(spec.t1[r] * TIER_K[i]); sum += spec.t1[r]; }
    for (const r in TIER_MATS[i]) {
      if (r === spec.res) continue;
      cost[r] = (cost[r] || 0) + Math.ceil(sum * TIER_MATS[i][r] * TIER_K[i]);
    }
    const out = +(TIER_PROD[i] * (spec.prodMul || 1)).toFixed(3);
    const use = {};
    if (TIER_ENERGY[i]) use.energy = +(TIER_ENERGY[i] * (spec.energyMul || 1)).toFixed(3);
    if (spec.inputs) for (const r in spec.inputs) use[r] = +(spec.inputs[r] * TIER_INPUT[i] * out).toFixed(3);
    addBuilding({
      id: `${fam}${i + 1}`, name, fam, famLabel: spec.label, tier: i + 1, cat: spec.cat, res: spec.res,
      place: spec.places ? spec.places[i] : spec.place,
      cost, growth: i === 0 ? 1.12 : 1.1, prod: { [spec.res]: out }, use,
      unlock: i === 0 ? spec.unlock : TIER_UNLOCK[i],
      desc: (spec.descs && spec.descs[i]) || `Tier ${TIER_NAMES[i]} ${spec.label.toLowerCase()} production.`,
    });
  });
}

// ---- Earth producers
producerFamily('metal', { label: 'Metal', res: 'metal', cat: 'earth', place: 'land', unlock: null, t1: { metal: 10 },
  names: ['Pick Rig', 'Drill Tower', 'Core Borer', 'Quantum Excavator', 'Multiversal Excavator'],
  descs: ['A hand-cranked pick on a tripod.', 'Powered drill tower with a spinning bit.', 'Bores straight through the crust.', 'Phases ore out of the bedrock.', 'A captive micro-singularity sorts the planet by element.'] });
producerFamily('gems', { label: 'Gems', res: 'gems', cat: 'earth', place: 'land', unlock: null, t1: { metal: 15 },
  names: ['Gem Sifter', 'Crystal Saw', 'Prism Lattice', 'Geode Forge', 'Diamond Loom'],
  descs: ['Shakes gravel until something sparkles.', 'Diamond-edged saw for raw crystal.', 'Grows crystals on a resonant lattice.', 'Pressure-cooks geodes to order.', 'Weaves carbon into flawless gems.'] });
producerFamily('wood', { label: 'Wood', res: 'wood', cat: 'earth', place: 'forest', unlock: null, t1: { metal: 10, wood: 5 },
  names: ['Lumber Camp', 'Saw Mill', 'Harvester Walker', 'Bio-Grove', 'Verdant Engine'],
  descs: ['A cabin, an axe and good intentions.', 'Water-wheel saw mill.', 'Six-legged walker that harvests and replants.', 'Fast-growth engineered grove.', 'A forest that grows in minutes.'] });
producerFamily('charcoal', { label: 'Charcoal', res: 'charcoal', cat: 'earth', place: 'land', unlock: 'tech:combustion', t1: { metal: 25, wood: 20 }, inputs: { wood: 1 },
  names: ['Clay Kiln', 'Brick Furnace', 'Pyro Kiln', 'Carbon Press', 'Graphene Smelter'],
  descs: ['Slow-burns wood into charcoal.', 'Bigger furnace, steadier burn.', 'Pyrolysis at industrial scale.', 'Presses carbon out of biomass.', 'Turns wood into pure carbon sheets.'] });
producerFamily('oil', { label: 'Oil', res: 'oil', cat: 'earth', places: ['land', 'land', 'ocean', 'ocean', 'ocean'], unlock: 'tech:oil', t1: { metal: 40, gems: 20 },
  names: ['Hand Pump', 'Pumpjack', 'Sea Rig', 'Deepwater Platform', 'Abyss Siphon'],
  descs: ['A squeaky hand pump over a seep.', 'The classic nodding donkey.', 'Offshore rig on stilts.', 'Floating deepwater platform.', 'Siphons crude from the deepest trenches.'] });
producerFamily('silicon', { label: 'Silicon', res: 'silicon', cat: 'earth', place: 'desert', unlock: 'tech:silicon', t1: { metal: 300, gems: 200 },
  names: ['Sand Kiln', 'Glass Furnace', 'Dune Crawler', 'Solar Smelter', 'Wafer Foundry'],
  descs: ['Bakes desert sand into silicon.', 'Arc furnace for metallurgical silicon.', 'Crawls dunes, eats sand.', 'Mirror field melts sand with sunlight.', 'Grows perfect silicon boules.'] });
producerFamily('uranium', { label: 'Uranium', res: 'uranium', cat: 'earth', place: 'land', unlock: 'mon:gilded', t1: { metal: 6000, gems: 4000, regolith: 1500 },
  names: ['Ore Sifter', 'Centrifuge', 'Enrichment Hall', 'Isotope Forge', 'Breeder Core'],
  descs: ['Sifts pitchblende from tailings.', 'Gas centrifuge cascade.', 'Industrial enrichment hall.', 'Builds isotopes atom by atom.', 'Breeds more fuel than it burns.'] });
producerFamily('lava', { label: 'Lava', res: 'lava', cat: 'earth', place: 'volcano', unlock: 'mon:ember', t1: { metal: 15000, gems: 10000, titanium: 2500 }, energyMul: 2,
  names: ['Lava Ladle', 'Magma Tap', 'Caldera Pump', 'Mantle Siphon', 'Core Tap'],
  descs: ['A very long, very hot ladle.', 'Taps a magma chamber.', 'Pumps straight out of the caldera.', 'Siphons the upper mantle.', 'Taps the outer core itself.'] });

// ---- Off-world producers
producerFamily('regolith', { label: 'Regolith', res: 'regolith', cat: 'space', place: 'moon', unlock: 'place:moon', t1: { metal: 150, gems: 100 },
  names: ['Moon Rover', 'Regolith Scoop', 'Crater Quarry', 'Mass Driver', 'Lunar Hive'],
  descs: ['Six-wheeled rover with a scoop.', 'Bucket-wheel regolith scoop.', 'Quarries whole crater walls.', 'Flings ore into orbit on a rail.', 'A self-building lunar colony.'] });
producerFamily('methane', { label: 'Methane', res: 'methane', cat: 'space', place: 'venus', unlock: 'place:venus', t1: { metal: 300, regolith: 60 },
  names: ['Cloud Skimmer', 'Vent Harvester', 'Acid Refinery', 'Sky Platform', 'Storm Engine'],
  descs: ['Balloon skimmer in the Venusian clouds.', 'Harvests volcanic vents.', 'Refinery that eats acid rain.', 'Floating city-sized platform.', 'Harnesses a permanent storm.'] });
producerFamily('titanium', { label: 'Titanium', res: 'titanium', cat: 'space', place: 'mars', unlock: 'place:mars', t1: { gems: 500, regolith: 120 },
  names: ['Red Drill', 'Canyon Borer', 'Ridge Smelter', 'Olympus Rig', 'Ferro Colony'],
  descs: ['Drill rig on the red plains.', 'Bores into canyon walls.', 'Smelts ore on the ridge line.', 'Giant rig on the tallest volcano.', 'A colony that lives to mine.'] });
producerFamily('gold', { label: 'Gold', res: 'gold', cat: 'space', place: 'asteroids', unlock: 'place:asteroids', t1: { metal: 1500, regolith: 600, titanium: 120 },
  names: ['Prospector Drone', 'Rock Cracker', 'Asteroid Tug', 'Belt Refinery', 'Midas Array'],
  descs: ['Pokes asteroids for gold.', 'Cracks rocks open with charges.', 'Tows whole asteroids home.', 'Refinery anchored in the belt.', 'Transmutes rubble into gold.'] });
producerFamily('silver', { label: 'Silver', res: 'silver', cat: 'space', place: 'asteroids', unlock: 'place:asteroids', t1: { gems: 1500, regolith: 550, titanium: 140 },
  names: ['Survey Probe', 'Ore Laser', 'Fragment Net', 'Comet Catcher', 'Argent Forge'],
  descs: ['Surveys rocks for silver veins.', 'Vaporises rock, keeps the silver.', 'Nets drifting fragments.', 'Catches passing comets.', 'Forges silver from stellar dust.'] });
producerFamily('hydrogen', { label: 'Hydrogen', res: 'hydrogen', cat: 'space', place: 'jupiter', unlock: 'place:jupiter', t1: { metal: 5000, titanium: 1500, gold: 400 }, energyMul: 3, prodMul: 2,
  names: ['Gas Scoop', 'Ion Collector', 'Storm Siphon', 'Deep Dive Station', 'Jovian Lung'],
  descs: ['Dips into the upper clouds.', 'Magnetic ion collector.', 'Siphons the Great Storm.', 'Station that dives and resurfaces.', 'Breathes the planet in.'] });
producerFamily('helium', { label: 'Helium', res: 'helium', cat: 'space', place: 'saturn', unlock: 'place:saturn', t1: { gems: 6000, titanium: 2200, silver: 600 }, energyMul: 3, prodMul: 2,
  names: ['Ring Skimmer', 'Helium Tanker', 'Ring Harvester', 'Moon Liquefier', 'Saturn Crown'],
  descs: ['Skims the ring plane.', 'Tanker that never stops filling.', 'Harvests ring ice for helium.', 'Liquefies a whole moon\'s atmosphere.', 'A crown of collectors around the planet.'] });
producerFamily('ice', { label: 'Ice', res: 'ice', cat: 'space', place: 'pluto', unlock: 'place:pluto', t1: { metal: 8000, titanium: 2500, hydrogen: 600 }, energyMul: 4, prodMul: 2.5,
  names: ['Ice Pick', 'Frost Drill', 'Glacier Cutter', 'Cryo Quarry', 'Nitrogen Lake'],
  descs: ['A pick, on Pluto. Brave.', 'Heated frost drill.', 'Cuts glaciers into blocks.', 'Quarries cryovolcano fields.', 'Harvests a whole frozen lake.'] });

// ---- Power
function single(id, name, o) { return addBuilding(Object.assign({ id, name, fam: o.fam || id, famLabel: o.famLabel || name, tier: o.tier || 1 }, o)); }
single('engine', 'Combustion Engine', { cat: 'power', res: 'energy', place: 'land', cost: { metal: 50, gems: 25 }, prod: { energy: 2 }, use: { charcoal: 1 }, unlock: 'tech:combustion', desc: 'Burns charcoal for power.' });
single('solar', 'Solar Array', { cat: 'power', res: 'energy', place: 'desert', cost: { metal: 120, gems: 60 }, prod: { energy: 1.5 }, unlock: 'tech:solar', desc: 'Tracks the Sun. Clean and quiet.' });
single('turbine', 'Methane Turbine', { cat: 'power', res: 'energy', place: 'coast', cost: { metal: 6000, regolith: 1500, titanium: 800 }, prod: { energy: 23 }, use: { methane: 6 }, unlock: 'tech:turbine', desc: 'Gas turbine fed with Venusian methane.' });
single('fission', 'Fission Reactor', { cat: 'power', res: 'energy', place: 'coast', cost: { regolith: 12000, titanium: 8000, uranium: 2000 }, prod: { energy: 153 }, use: { uranium: 7 }, unlock: 'mon:gilded', desc: 'Cooling towers and a very warm core.' });
single('dynamo', 'Magma Dynamo', { cat: 'power', res: 'energy', place: 'volcano', cost: { gems: 60000, regolith: 40000, lava: 5000 }, prod: { energy: 191 }, use: { lava: 11 }, unlock: 'mon:ember', desc: 'Thermoelectric plant inside a volcano.' });
single('fusion', 'Fusion Reactor', { cat: 'power', res: 'energy', place: 'coast', cost: { titanium: 120000, silicon: 80000, hydrogen: 20000 }, prod: { energy: 340 }, use: { hydrogen: 9, helium: 9 }, unlock: 'tech:fusion', desc: 'A tokamak ring with a star inside.' });
// batteries (energy storage)
[['Battery Bank', 5e3, { metal: 50000, gems: 50000, regolith: 30000 }, 'tech:batteries1'],
 ['Capacitor Stack', 5e4, { metal: 500000, gems: 500000, regolith: 300000 }, 'tech:batteries2'],
 ['Flywheel Vault', 5e5, { metal: 5e6, titanium: 3e6, regolith: 3e6 }, 'tech:batteries3'],
 ['Graphene Cell', 5e6, { titanium: 4e7, gold: 2e7, silicon: 3e7 }, 'tech:batteries4'],
 ['Zero-Point Cell', 5e7, { titanium: 4e8, meteorite: 5e6, silicon: 3e8 }, 'up:battery5'],
].forEach(([name, add, cost, unlock], i) => single('battery' + (i + 1), name, { fam: 'battery', famLabel: 'Batteries', tier: i + 1, cat: 'power', res: 'energy', place: 'base', cost, capAdd: { energy: add }, unlock, desc: '+' + (add >= 1e6 ? add / 1e6 + 'M' : add / 1e3 + 'K') + ' energy storage.' }));

// ---- Science
[['Field Kit', 0.15, 0, { metal: 12, gems: 8, wood: 10 }, null, 1.12],
 ['School Lab', 1.2, 1, { metal: 600, gems: 400, wood: 500 }, 'tech:labs2', 1.1],
 ['Research Campus', 10, 6, { metal: 9000, gems: 6000, silicon: 4000 }, 'tech:labs3', 1.1],
 ['Observatory', 80, 40, { metal: 180000, silicon: 90000, titanium: 40000 }, 'tech:labs4', 1.1],
 ['Orbital Think-Tank', 600, 250, { titanium: 3e6, gold: 8e5, meteorite: 5e4 }, 'up:lab5', 1.1],
].forEach(([name, sci, e, cost, unlock, growth], i) => single('lab' + (i + 1), name, { fam: 'lab', famLabel: 'Science', tier: i + 1, cat: 'science', res: 'science',
  place: i === 4 ? 'orbit' : 'land', cost, growth, prod: { science: sci }, use: e ? { energy: e } : {}, unlock, desc: 'Produces Science for research.' }));

// ---- Industry: rocket fuel, plasma, plasma storage, meteorite, antimatter, launch pad
single('chem', 'Chemical Plant', { fam: 'fuel', famLabel: 'Rocket Fuel', tier: 1, cat: 'industry', res: 'fuel', place: 'coast', cost: { metal: 1000, gems: 750, oil: 500 }, prod: { fuel: 0.25 }, use: { oil: 6, charcoal: 6 }, unlock: 'tech:rocketry', desc: 'Brews rocket fuel from oil and charcoal.' });
single('oxidizer', 'Oxidizer Tower', { fam: 'fuel', tier: 2, cat: 'industry', res: 'fuel', place: 'coast', cost: { metal: 12000, gems: 8300, oil: 6800 }, prod: { fuel: 2 }, use: { oil: 40, charcoal: 40 }, unlock: 'tech:oxidizer', desc: 'Liquid-oxygen oxidizer plant.' });
single('hydrazine', 'Hydrazine Reactor', { fam: 'fuel', tier: 3, cat: 'industry', res: 'fuel', place: 'coast', cost: { titanium: 120000, silicon: 90000, gold: 70000 }, prod: { fuel: 20 }, use: { methane: 200 }, unlock: 'tech:hydrazine', desc: 'Catalyses methane into hypergolic fuel.' });
single('plasma1', 'Plasma Heater', { fam: 'plasma', famLabel: 'Plasma', tier: 1, cat: 'industry', res: 'plasma', place: 'land', cost: { titanium: 30000, silicon: 20000, regolith: 50000 }, prod: { plasma: 2 }, use: { energy: 80, hydrogen: 4 }, unlock: 'tech:plasma1', desc: 'Superheats hydrogen into plasma.' });
single('plasma2', 'Plasma Pit', { fam: 'plasma', tier: 2, cat: 'industry', res: 'plasma', place: 'land', cost: { titanium: 400000, gold: 150000, silicon: 300000 }, prod: { plasma: 5 }, use: { energy: 1500, hydrogen: 12, helium: 8 }, unlock: 'tech:plasma2', desc: 'Magnetically confined plasma pit.' });
single('plasma3', 'Ion Crucible', { fam: 'plasma', tier: 3, cat: 'industry', res: 'plasma', place: 'land', cost: { titanium: 6e6, meteorite: 2e5, silicon: 5e6 }, prod: { plasma: 40 }, use: { energy: 6000, hydrogen: 40, helium: 40 }, unlock: 'up:plasma3', desc: 'Strips electrons by the trillion.' });
single('psu1', 'Plasma Tank', { fam: 'psu', famLabel: 'Plasma Storage', tier: 1, cat: 'industry', res: 'plasma', place: 'base', cost: { titanium: 2e5, silver: 1e5, silicon: 1.5e5 }, capAdd: { plasma: 5e4 }, unlock: 'tech:psu1', desc: '+50K plasma storage.' });
single('psu2', 'Magnetic Bottle', { fam: 'psu', tier: 2, cat: 'industry', res: 'plasma', place: 'base', cost: { titanium: 3e6, meteorite: 5e4, silicon: 2e6 }, capAdd: { plasma: 5e5 }, unlock: 'tech:psu2', desc: '+500K plasma storage.' });
single('met1', 'Meteor Printer', { fam: 'meteorite', famLabel: 'Meteorite', tier: 1, cat: 'industry', res: 'meteorite', place: 'orbit', cost: { titanium: 80000, silicon: 60000, plasma: 500 }, prod: { meteorite: 2 }, use: { plasma: 2 }, unlock: 'tech:meteorite', desc: 'Prints meteorite out of plasma.' });
single('met2', 'Accretion Net', { fam: 'meteorite', tier: 2, cat: 'industry', res: 'meteorite', place: 'orbit', cost: { titanium: 600000, gold: 200000, plasma: 5000 }, prod: { meteorite: 12 }, use: { plasma: 21 }, unlock: 'tech:meteorite2', desc: 'Nets and fuses orbital dust.' });
single('met3', 'Planetoid Crusher', { fam: 'meteorite', tier: 3, cat: 'industry', res: 'meteorite', place: 'orbit', cost: { titanium: 8e6, ice: 4e6, plasma: 6e4 }, prod: { meteorite: 50 }, use: { plasma: 100 }, unlock: 'up:meteor3', desc: 'Crushes small moons into meteorite.' });
single('met4', 'Nebula Weaver', { fam: 'meteorite', tier: 4, cat: 'industry', res: 'meteorite', place: 'orbit', cost: { titanium: 1e8, helium: 6e7, plasma: 4e5 }, prod: { meteorite: 250 }, use: { plasma: 400 }, unlock: 'up:meteor4', desc: 'Condenses nebula gas into rock.' });
single('collider', 'Antimatter Collider', { fam: 'antimatter', famLabel: 'Antimatter', tier: 1, cat: 'industry', res: 'antimatter', place: 'station', cost: { silver: 2e7, oil: 6e7, meteorite: 1.5e6 }, prod: { antimatter: 0.5 }, use: { plasma: 60, ice: 4000 }, unlock: 'mon:antimatter', desc: 'Particle collider that bottles antimatter.' });
single('pad', 'Launch Pad', { fam: 'pad', cat: 'launch', res: 'fuel', place: 'pad', cost: { metal: 800, gems: 500, oil: 300 }, max: 1, growth: 1, unlock: 'tech:rocketry', desc: 'Where rockets are assembled and launched.' });

// ---------------------------------------------------------------- per-machine output & input
// Matched to the published per-machine numbers of the genre's original browser game (per machine, per
// second). Costs, names and descriptions stay Space Foundry's own.
const RATE_TABLE = {
  metal:     [[1], [8, { energy: 2 }], [108, { energy: 9 }], [427, { energy: 24 }], [4768, { energy: 131 }]],
  gems:      [[1], [4, { energy: 2 }], [89, { energy: 15 }], [358, { energy: 40 }], [3747, { energy: 260 }]],
  wood:      [[1], [6, { energy: 4 }], [74, { energy: 16 }], [297, { energy: 43 }], [3278, { energy: 244 }]],
  charcoal:  [[1, { wood: 2 }], [4, { energy: 3, wood: 6 }], [53, { energy: 13, wood: 56 }], [210, { energy: 34, wood: 148 }], [2267, { energy: 187, wood: 950 }]],
  oil:       [[1], [10, { energy: 4 }], [63, { energy: 12 }], [246, { energy: 44 }], [2627, { energy: 258 }]],
  silicon:   [[1], [9, { energy: 18 }], [40, { energy: 53 }], [157, { energy: 138 }], [1487, { energy: 746 }]],
  uranium:   [[1], [9, { energy: 40 }], [61, { energy: 180 }], [235, { energy: 463 }], [2412, { energy: 2719 }]],
  lava:      [[1], [7, { energy: 58 }], [43, { energy: 237 }], [187, { energy: 689 }], [2103, { energy: 4142 }]],
  regolith:  [[1], [10, { energy: 20 }], [53, { energy: 70 }], [207, { energy: 182 }], [2122, { energy: 1216 }]],
  methane:   [[1], [8, { energy: 16 }], [37, { energy: 49 }], [149, { energy: 132 }], [1393, { energy: 899 }]],
  titanium:  [[1], [9, { energy: 13 }], [49, { energy: 46 }], [197, { energy: 123 }], [2106, { energy: 690 }]],
  gold:      [[1], [8, { energy: 19 }], [51, { energy: 81 }], [211, { energy: 223 }], [2422, { energy: 1324 }]],
  silver:    [[1], [13, { energy: 24 }], [53, { energy: 65 }], [208, { energy: 170 }], [2261, { energy: 1008 }]],
  hydrogen:  [[1], [5, { energy: 63 }], [28, { energy: 238 }], [113, { energy: 613 }], [3562, { energy: 3562 }]],
  helium:    [[1], [11, { energy: 72 }], [57, { energy: 248 }], [232, { energy: 670 }], [2369, { energy: 4075 }]],
  ice:       [[1], [9, { energy: 83 }], [65, { energy: 397 }], [278, { energy: 1135 }], [2973, { energy: 7397 }]],
  meteorite: [[1, { plasma: 3 }], [8, { plasma: 21 }], [72, { plasma: 111 }], [135, { plasma: 142 }]],
  plasma:    [[1, { energy: 1000, hydrogen: 10 }], [10, { energy: 8500, helium: 80 }], [140, { energy: 15000, hydrogen: 100, helium: 100 }]],
  lab:       [[0.1], [1], [10], [100], [1000]],
  fuel:      [[0.2, { oil: 20, charcoal: 20 }], [1.5, { oil: 100, charcoal: 100 }], [20, { methane: 520 }]],
};
const SINGLE_RATES = {
  engine: [2, { charcoal: 1 }], solar: [1.5], turbine: [23, { methane: 6 }], fission: [153, { uranium: 7 }],
  dynamo: [191, { lava: 11 }], fusion: [273, { hydrogen: 10, helium: 10 }], collider: [0.5, { plasma: 100, ice: 12000 }],
};
for (const fam in RATE_TABLE) RATE_TABLE[fam].forEach(([out, use], i) => {
  const b = BUILDINGS[FAMILIES[fam].tiers[i]];
  if (!b) return;
  b.prod = { [b.res]: out };
  b.use = Object.assign({}, use || {});
});
for (const id in SINGLE_RATES) { const b = BUILDINGS[id], [out, use] = SINGLE_RATES[id]; b.prod = { [b.res]: out }; b.use = Object.assign({}, use || {}); }
// batteries hold 50K / 500K / 5M / 50M / 500M energy
FAMILIES.battery.tiers.forEach((id, i) => { const add = 5e4 * Math.pow(10, i); BUILDINGS[id].capAdd = { energy: add }; });

// the original's heavier energy draw needs more power plants: make power and plasma cheaper to build
for (const id of ['turbine', 'fission', 'dynamo', 'fusion', 'plasma1', 'plasma2', 'plasma3']) {
  const b = BUILDINGS[id];
  for (const r in b.cost) b.cost[r] = Math.ceil(b.cost[r] * 0.4);
}

// ---------------------------------------------------------------- descriptions (Space Foundry's own words)
const DESCS = {
  engine: 'Burns a lump of charcoal for a small, steady trickle of power.',
  solar: 'Free power from sunlight. Slow, silent and needs no fuel.',
  turbine: 'Burns Venusian methane in a roaring gas turbine. Big jump in power.',
  fission: 'Splits uranium atoms. Cooling towers steam, the grid hums.',
  dynamo: 'Drinks molten lava straight from the volcano and turns the heat into power.',
  fusion: 'A captive star in a magnetic ring, fusing hydrogen and helium.',
  battery1: 'A bank of chunky cells. +50K energy storage.',
  battery2: 'Stacked capacitors that charge in a blink. +500K energy storage.',
  battery3: 'Spinning flywheels in a vacuum vault. +5M energy storage.',
  battery4: 'Graphene layers packed atom-thin. +50M energy storage.',
  battery5: 'Borrows energy from empty space itself. +500M energy storage.',
  lab1: 'A folding table, a microscope and a lot of curiosity.',
  lab2: 'A proper classroom lab with fume hoods and real equipment.',
  lab3: 'A whole campus of researchers working in shifts.',
  lab4: 'A domed telescope that reads the secrets of the sky.',
  lab5: 'A think-tank in orbit, thinking a thousand times faster than a field kit.',
  chem: 'Brews rocket fuel from oil and charcoal. Thirsty and smoky.',
  oxidizer: 'Liquid-oxygen tower that makes fuel far faster, and burns far more feedstock.',
  hydrazine: 'Turns huge amounts of methane into high-grade rocket fuel.',
  plasma1: 'Superheats hydrogen with a colossal energy draw until it becomes plasma.',
  plasma2: 'A magnetic pit that cooks helium into plasma ten at a time.',
  plasma3: 'Strips electrons by the trillion. Enormous plasma, enormous bill.',
  psu1: 'Magnetic tank that holds 50K plasma without touching the walls.',
  psu2: 'A bottle made of pure magnetic field. +500K plasma storage.',
  met1: 'Prints meteorite out of plasma, one rock at a time.',
  met2: 'A net in orbit that catches dust and fuses it into rock.',
  met3: 'Crushes small moons into meteorite by the ton.',
  met4: 'Condenses nebula gas straight into solid meteorite.',
  collider: 'A ring collider that bottles antimatter. Uses plasma and a glacier of ice.',
  pad: 'Where rockets are stacked, fuelled and launched.',
};
for (const id in DESCS) if (BUILDINGS[id]) BUILDINGS[id].desc = DESCS[id];

// ---------------------------------------------------------------- machine descriptions v3 (serious)
const DESCS_V3 = {
  metal1: 'A single worker with a pickaxe and a tripod winch, chipping metal ore from the surface.',
  metal2: 'A powered drill tower that bores into the bedrock and lifts metal ore in bulk.',
  metal3: 'A massive boring machine that tunnels deep into the crust and extracts ore at enormous speed.',
  metal4: 'Bends the space-time around an ore seam, extracting metal far faster than conventional drilling.',
  metal5: 'Opens a stable rift into parallel universes and draws metal from realities where it is abundant.',
  gems1: 'A worker with a hardened pick who sifts gravel beds for raw gemstones.',
  gems2: 'A diamond-edged saw that cuts raw crystal in bulk. Harder stone keeps it slower than metal drills.',
  gems3: 'Grows and harvests crystal on a resonant lattice using the hardest cutting tips available on Earth.',
  gems4: 'Uses a material harder than diamond to break open geodes no earlier machine can touch.',
  gems5: 'Pulls carbon from the atmosphere and assembles it into flawless diamonds faster than any mine.',
  wood1: 'A woodcutter with an axe, felling trees one at a time.',
  wood2: 'A powered saw mill that cuts and processes timber far faster than hand tools.',
  wood3: 'A six-legged harvesting walker that clears and replants whole hillsides of forest.',
  wood4: 'Compresses plant waste and biomass into dense engineered timber inside a growth dome.',
  wood5: 'Grows and harvests entire forests in minutes using accelerated plant growth.',
  charcoal1: 'A worker who slowly burns wood down into charcoal in a clay kiln.',
  charcoal2: 'An electrically heated brick furnace that chars wood more evenly and efficiently.',
  charcoal3: 'An industrial pyrolysis kiln that produces more charcoal from less wood.',
  charcoal4: 'A high-pressure carbon press that processes timber at industrial scale.',
  charcoal5: 'A nanotech smelter that converts wood into pure carbon sheets with almost no waste.',
  oil1: 'A simple hand pump drawing crude oil up from a shallow seep.',
  oil2: 'An industrial pumpjack that lifts oil from deep wells. Much larger, and powered.',
  oil3: 'An offshore rig on stilts that taps the large reservoirs beneath the continental shelf.',
  oil4: 'A floating deepwater platform that drills far beneath the seabed for crude oil.',
  oil5: 'Reverses the fossil-fuel process, synthesising crude oil from carbon captured out of the air.',
  silicon1: 'A small kiln that heats desert sand into raw silicon, built with off-world materials.',
  silicon2: 'An electric arc furnace that melts sand on a large scale to collect silicon.',
  silicon3: 'A tracked crawler that crosses the dunes, melting the sand beneath it into silicon.',
  silicon4: 'A field of mirrors that focuses sunlight onto the desert and melts sand by the acre.',
  silicon5: 'A foundry that uses concentrated starlight to melt sand into pure silicon wafers at great speed.',
  uranium1: 'Crushes uranium ore so it can be hauled up from deep mine shafts.',
  uranium2: 'A gas centrifuge cascade that separates usable uranium from deep rock.',
  uranium3: 'Enriches mined ore so a far larger share of each rock’s uranium can be used.',
  uranium4: 'Reprocesses spent fuel so that uranium can be used a second time.',
  uranium5: 'A planet-scale breeder reactor that produces uranium from common elements.',
  lava1: 'A heat-resistant crucible on a long arm, used to scoop and store lava.',
  lava2: 'Taps a magma chamber and extracts lava continuously and automatically.',
  lava3: 'Generates lava with extreme heat and pressure, no active volcano required.',
  lava4: 'Siphons the upper mantle and melts quarried rock back into flowing lava.',
  lava5: 'Draws molten material directly from deep within the planet’s core.',
  regolith1: 'A six-wheeled rover crewed by lunar workers, scooping regolith from the surface.',
  regolith2: 'A lightweight bucket-wheel excavator designed for the Moon’s low gravity.',
  regolith3: 'Strip-mines entire crater walls for regolith on a vast scale.',
  regolith4: 'An electromagnetic mass driver that launches mined regolith into orbit for collection.',
  regolith5: 'A self-replicating lunar colony that expands and mines continuously.',
  methane1: 'A balloon-borne skimmer that collects methane from the Venusian cloud layer.',
  methane2: 'A high-suction harvester stationed over volcanic vents to capture methane.',
  methane3: 'A floating refinery that processes the acidic atmosphere into methane.',
  methane4: 'A city-sized aerial platform that captures gas from deep vents below.',
  methane5: 'Harnesses a permanent storm system to draw methane from the entire atmosphere.',
  titanium1: 'Prospectors on the Martian plains collect titanium exposed by dust storms.',
  titanium2: 'A hardened drill capable of boring through the Martian crust for titanium.',
  titanium3: 'A ridge-top mining rig with five drill heads for much greater output.',
  titanium4: 'An immense drilling rig built on the slopes of the tallest volcano in the system.',
  titanium5: 'A self-sufficient mining colony dedicated entirely to titanium extraction.',
  gold1: 'A methane-powered drone that scans passing asteroids for gold.',
  gold2: 'Bores through asteroids with explosive charges and recovers the gold inside.',
  gold3: 'Tows whole asteroids into position and splits them open to extract gold.',
  gold4: 'A refinery that accelerates time inside its chambers to extract more gold from each rock.',
  gold5: 'Transmutes common dust into gold through advanced nuclear processes.',
  silver1: 'A survey probe that searches the asteroid belt for embedded silver.',
  silver2: 'A cutting laser that opens asteroids to reach their silver-rich cores.',
  silver3: 'A large net that captures drifting fragments and extracts their silver.',
  silver4: 'Captures passing comets and vaporises their crust to expose the silver inside.',
  silver5: 'Synthesises silver from the dust of nearby stars.',
  hydrogen1: 'A scoop that orbits Jupiter, gathering hydrogen from the upper clouds to ship home.',
  hydrogen2: 'A magnetic collector that draws in ionised hydrogen to speed up collection.',
  hydrogen3: 'Electrolytic cells that split water into hydrogen using large amounts of power.',
  hydrogen4: 'A deep-diving station that descends into the clouds and returns filled with hydrogen.',
  hydrogen5: 'Skims hydrogen from the outer layers of stars as well as the gas giant itself.',
  helium1: 'A skimmer that locates helium-rich bands along Saturn’s rings and mines them.',
  helium2: 'A large tanker that ferries helium from Saturn back to Earth.',
  helium3: 'Compresses ring gas and ice so helium can be shipped home efficiently.',
  helium4: 'Liquefies the atmosphere of a moon with a giant intake scoop.',
  helium5: 'A ring of collectors around a contained miniature star, fusing atoms into helium.',
  ice1: 'The simplest way to collect frozen water: chipping it out by hand.',
  ice2: 'A heated drill that cuts ice far faster than a pick, at the cost of electricity.',
  ice3: 'Cuts glaciers into transportable blocks of high-purity ice.',
  ice4: 'A large quarry that extracts ice from frozen cryovolcano fields.',
  ice5: 'Rapidly draws heat out of a frozen nitrogen lake to produce ice in vast quantities.',
  engine: 'Burns charcoal to generate a small but steady supply of power.',
  solar: 'Converts sunlight into power. Slow, but it needs no fuel.',
  turbine: 'Burns methane shipped back from Venus in a gas turbine for a large power output.',
  fission: 'Splits uranium atoms in a fission reactor to produce a great deal of power.',
  dynamo: 'Uses superheated lava as fuel, producing a large amount of energy.',
  fusion: 'Fuses hydrogen and helium the way a star does, producing enormous power.',
  battery1: 'A bank of battery cells that raises your maximum energy. +50K storage.',
  battery2: 'High-capacity capacitor stacks holding ten times as much. +500K storage.',
  battery3: 'Vacuum-sealed flywheels that store kinetic energy. +5M storage.',
  battery4: 'Graphene cells with extremely high energy density. +50M storage.',
  battery5: 'Stores energy drawn from the quantum vacuum. +500M storage.',
  lab1: 'A small personal laboratory that begins producing Science.',
  lab2: 'A well-equipped school laboratory that researches much faster.',
  lab3: 'A full research campus pushing the frontier of science further.',
  lab4: 'An observatory that advances research by studying the stars.',
  lab5: 'An orbital laboratory with an unobstructed view of the universe.',
  chem: 'Produces rocket fuel automatically from oil and charcoal.',
  oxidizer: 'A liquid-oxygen plant that produces fuel faster and more efficiently than chemical plants.',
  hydrazine: 'Uses a catalyst to convert methane into high-grade rocket fuel at a rapid rate.',
  plasma1: 'Heats hydrogen with large amounts of electricity until it becomes plasma.',
  plasma2: 'Fires concentrated energy into a helium cloud to produce plasma in bulk.',
  plasma3: 'Strips electrons from hydrogen and helium on a massive scale to produce plasma.',
  psu1: 'A magnetic containment tank that raises your plasma storage. +50K plasma.',
  psu2: 'A larger magnetic bottle with ten times the capacity. +500K plasma.',
  met1: 'Produces meteorite from plasma automatically.',
  met2: 'A radiation-hardened orbital net that captures dust and fuses it into meteorite with plasma.',
  met3: 'Breaks lifeless planetoids apart with focused beams and collects the debris.',
  met4: 'Grows an artificial nebula that condenses into meteorite.',
  collider: 'A ring collider that converts high-energy plasma into antimatter.',
};
for (const id in DESCS_V3) if (BUILDINGS[id]) BUILDINGS[id].desc = DESCS_V3[id];

const BUILD_CATS = [
  { id: 'earth', name: 'Earth Mining' },
  { id: 'space', name: 'Off-World' },
  { id: 'power', name: 'Power' },
  { id: 'science', name: 'Science' },
  { id: 'industry', name: 'Industry' },
];

// ---------------------------------------------------------------- research (Science)
// repeat: max levels (Infinity = no cap); costGrowth per level for repeatables.
const TECHS = {
  storage:    { name: 'Storage Logistics',      cost: 5,      req: [],                    desc: 'Unlocks Storage Upgrades for every resource.' },
  combustion: { name: 'Combustion',             cost: 20,     req: [],                    desc: 'Unlocks Energy, Charcoal and Combustion Engines.' },
  oil:        { name: 'Petroleum',              cost: 30,     req: ['storage'],           desc: 'Unlocks Oil and oil machines.' },
  solar:      { name: 'Photovoltaics',          cost: 50,     req: ['combustion'],        desc: 'Unlocks Solar Arrays.' },
  machines2:  { name: 'Automation',             cost: 100,    req: ['combustion'],        desc: 'Unlocks Tier II machines for every resource.' },
  tooling:    { name: 'Precision Tooling',      cost: 300,    req: ['machines2'],         desc: 'Tier I machines produce 2×.' },
  silicon:    { name: 'Semiconductors',         cost: 400,    req: ['machines2', 'oil'],  desc: 'Unlocks Silicon from desert sand.' },
  decom:      { name: 'Decommissioning',        cost: 500,    req: ['machines2'],         desc: 'Lets you destroy machines (50% refund).' },
  rocketry:   { name: 'Rocketry',               cost: 500,    req: ['machines2', 'oil'],  desc: 'Unlocks Rocket Fuel, Chemical Plants and the Launch Pad.' },
  turbo:      { name: 'Turbocharging',          cost: 1000,   req: ['combustion'],        desc: 'Combustion Engines produce 2×.' },
  labs2:      { name: 'Applied Science',        cost: 500,    req: ['rocketry'],          desc: 'Unlocks School Labs.' },
  labs3:      { name: 'Campus Expansion',       cost: 3000,   req: ['labs2'],             desc: 'Unlocks Research Campuses.' },
  thinfilm:   { name: 'Thin-Film Cells',        cost: 5000,   req: ['solar'],             desc: 'Solar Arrays produce 2×.' },
  batteries1: { name: 'Battery Banks',          cost: 15000,  req: ['thinfilm'],          desc: 'Unlocks Battery Banks (+energy storage).' },
  turbine:    { name: 'Methane Turbines',       cost: 2500,   req: [], place: 'venus',    desc: 'Unlocks Methane Turbines.' },
  oxidizer:   { name: 'Oxidizers',              cost: 45000,  req: ['rocketry'],          desc: 'Unlocks Oxidizer Towers.' },
  labs4:      { name: 'Deep-Space Telescopy',   cost: 60000,  req: ['labs3'],             desc: 'Unlocks Observatories.' },
  batteries2: { name: 'Capacitor Arrays',       cost: 300000, req: ['batteries1'],        desc: 'Unlocks Capacitor Stacks.' },
  fusion:     { name: 'Fusion Ignition',        cost: 250000, req: [], place: 'jupiter',  desc: 'Unlocks Fusion Reactors.' },
  hydrazine:  { name: 'Hydrazine',              cost: 320000, req: ['oxidizer'], place: 'venus', desc: 'Unlocks Hydrazine Reactors.' },
  plasma1:    { name: 'Plasma Physics',         cost: 40000,  req: [], helios: 'plasma',  desc: 'Unlocks Plasma and Plasma Heaters.' },
  plasma2:    { name: 'Plasma Pits',            cost: 60000,  req: ['plasma1'],           desc: 'Unlocks Plasma Pits.' },
  emc:        { name: 'Matter Synthesis',       cost: 60000,  req: [], helios: 'emc',     desc: 'Unlocks the Matter Synthesizer (energy to matter).' },
  meteorite:  { name: 'Synthetic Meteorites',   cost: 100000, req: ['emc'],               desc: 'Unlocks Meteorite and Meteor Printers.' },
  meteorite2: { name: 'Accretion Nets',         cost: 150000, req: ['meteorite'],         desc: 'Unlocks Accretion Nets.' },
  psu1:       { name: 'Magnetic Containment',   cost: 150000, req: ['plasma1'],           desc: 'Unlocks Plasma Tanks.' },
  dyson:      { name: 'Dyson Rings',            cost: 100000, req: [], helios: 'dyson',   desc: 'Unlocks Dyson Segments and Rings.' },
  dyson2:     { name: 'Swarms & Spheres',       cost: 500000, req: ['dyson'],             desc: 'Unlocks Dyson Swarms and Spheres.' },
  batteries3: { name: 'Kinetic Storage',        cost: 3e6,    req: ['batteries2'],        desc: 'Unlocks Flywheel Vaults.' },
  psu2:       { name: 'Magnetic Bottles',       cost: 2e6,    req: ['psu1'],              desc: 'Unlocks Magnetic Bottles.' },
  batteries4: { name: 'Graphene Storage',       cost: 3e7,    req: ['batteries3'],        desc: 'Unlocks Graphene Cells.' },
  effRes:     { name: 'Process Optimization',   cost: 1e5,    req: ['labs3'], repeat: Infinity, costGrowth: 1.12, desc: '+1% to all resource production per level.' },
  effSci:     { name: 'Peer Review',            cost: 1e6,    req: ['labs4'], repeat: Infinity, costGrowth: 1.15, desc: '+2% Science per level.' },
  effEnergy:  { name: 'Power Management',       cost: 1e6,    req: ['batteries2'], repeat: 25, costGrowth: 1.15, desc: '-1% machine energy use per level (max 25, 50 with Grid Mastery).' },
  effBattery: { name: 'Battery Chemistry',      cost: 1e7,    req: ['batteries3'], repeat: 200, costGrowth: 1.08, desc: '+1% battery capacity per level (max 200).' },
};
const TECH_ORDER = Object.keys(TECHS);

// ---------------------------------------------------------------- destinations (rocket fuel)
// pos hints for World: orbit radius around the Sun (system units) - World may adjust.
const PLACES = {
  moon:      { name: 'The Moon',          fuel: 20,   unlocks: ['regolith'],            req: [],            desc: 'Regolith fields and low gravity.' },
  mercury:   { name: 'Mercury',           fuel: 35,   unlocks: [],                      req: ['moon'],      reward: 'Solar Arrays +25% (solar wind data)', bonus: { solar: 1.25 }, desc: 'Scorched and close to the Sun.' },
  venus:     { name: 'Venus',             fuel: 50,   unlocks: ['methane'],             req: ['moon'],      desc: 'Acid clouds full of methane.' },
  mars:      { name: 'Mars',              fuel: 80,   unlocks: ['titanium'],            req: ['moon'],      desc: 'Rust-red titanium plains.' },
  asteroids: { name: 'Asteroid Belt',     fuel: 200,  unlocks: ['gold', 'silver'],      req: ['mars'],      desc: 'A billion rocks, some of them shiny.' },
  station:   { name: 'Relic Station',     fuel: 500,  unlocks: [],                      req: ['asteroids'], reward: 'Unlocks Monuments', desc: 'An ancient derelict hidden in the belt.' },
  jupiter:   { name: 'Jupiter',           fuel: 1000, unlocks: ['hydrogen'],            req: ['asteroids'], desc: 'The gas giant. Hydrogen everywhere.' },
  saturn:    { name: 'Saturn',            fuel: 2000, unlocks: ['helium'],              req: ['jupiter'],   desc: 'Rings of ice and helium skies.' },
  uranus:    { name: 'Uranus',            fuel: 3000, unlocks: [],                      req: ['saturn'],    reward: 'Hydrogen & Helium +15%', bonus: { hydrogen: 1.15, helium: 1.15 }, desc: 'Sideways ice giant.' },
  neptune:   { name: 'Neptune',           fuel: 4000, unlocks: [],                      req: ['uranus'],    reward: 'Ice & Methane +20%', bonus: { ice: 1.2, methane: 1.2 }, desc: 'Supersonic winds.' },
  pluto:     { name: 'Pluto',             fuel: 5000, unlocks: ['ice'],                 req: ['saturn'],    desc: 'Nitrogen glaciers at the edge.' },
  kuiper:    { name: 'Kuiper Belt',       fuel: 6000, unlocks: [],                      req: ['pluto'],     reward: 'Reveals Helios Command', desc: 'Icy debris beyond Neptune.' },
  helios:    { name: 'Helios Command',    fuel: 7000, unlocks: [],                      req: ['kuiper'],    reward: 'Unlocks Helios tab: Plasma, Matter Synthesis, Dyson', desc: 'A forgotten station skimming the Sun.' },
};
const PLACE_ORDER = Object.keys(PLACES);
const ROCKET_COST = { metal: 1200, gems: 900, oil: 1000 };

// ---------------------------------------------------------------- Helios Command research (paid in resources)
const HELIOS = {
  plasma: { name: 'Plasma Theory',   cost: { hydrogen: 2000, uranium: 1500, oil: 12000, wood: 12000 }, desc: 'Lets the lab research Plasma Physics.' },
  emc:    { name: 'Matter Theory',   cost: { energy: 10000, plasma: 100, silicon: 40000 },                             desc: 'Lets the lab research Matter Synthesis.' },
  dyson:  { name: 'Stellar Engineering', cost: { energy: 40000, plasma: 900, meteorite: 1500 },                       desc: 'Lets the lab research Dyson Rings.' },
};
// Matter Synthesizer: energy per 1 unit (meteorite uses plasma instead)
const EMC_RATES = { metal: 1, gems: 1.5, wood: 1, charcoal: 2, oil: 3, silicon: 8, uranium: 20, lava: 30, regolith: 10,
  methane: 12, titanium: 25, gold: 40, silver: 40, hydrogen: 30, helium: 35, ice: 30, meteorite: 3 /* plasma */ };

// ---------------------------------------------------------------- Dyson megastructures
const DYSON = {
  segment: { cost: { titanium: 20000, gold: 8000, silicon: 20000, meteorite: 150, ice: 8000 }, growth: 1.005 },
  ring:    { name: 'Dyson Ring',   segments: 50,  fuel: 50000,   energy: 5000,  tech: 'dyson' },
  swarm:   { name: 'Dyson Swarm',  segments: 100, fuel: 150000,  energy: 25000, tech: 'dyson2' },
  sphere:  { name: 'Dyson Sphere', segments: 160, fuel: 400000, energy: 1e6,   tech: 'dyson2' },
};

// ---------------------------------------------------------------- Monuments (Relic Station, 3 floors)
// floor 1: build then activate (two payments). floors 2-3: one payment activates.
const MONUMENTS = {
  gilded:    { name: 'Gilded Monument',    floor: 1, cost: { gems: 30000, silver: 12000, gold: 12000 },        act: { gems: 60000, silver: 24000, gold: 24000 },   effect: 'Unlocks Uranium and Fission Reactors' },
  ember:     { name: 'Ember Monument',     floor: 1, cost: { wood: 48000, charcoal: 24000, uranium: 4800 },    act: { wood: 96000, charcoal: 48000, uranium: 9600 }, effect: 'Unlocks Lava and Magma Dynamos', req: ['gilded'] },
  circuit:   { name: 'Circuit Monument',   floor: 1, cost: { silicon: 24000, gold: 18000, gems: 36000 },       act: { silicon: 48000, gold: 36000, gems: 72000 },  effect: 'Unlocks Tier III machines' },
  meteor:    { name: 'Meteor Monument',    floor: 1, cost: { meteorite: 3000, ice: 18000, silicon: 36000 },    act: { meteorite: 6000, ice: 36000, silicon: 72000 }, effect: 'Unlocks Tier IV machines and Floor 2', req: ['circuit'] },
  signal:    { name: 'Signal Monument',    floor: 2, cost: { gold: 2e6, silicon: 4e6, ice: 1.5e6 },             effect: 'Interstellar: Communications' },
  thruster:  { name: 'Thruster Monument',  floor: 2, cost: { regolith: 3e6, titanium: 2e6, metal: 8e6 },        effect: 'Interstellar: Starship construction' },
  antimatter:{ name: 'Antimatter Monument',floor: 2, cost: { uranium: 1.5e6, lava: 1.5e6, oil: 6e6, methane: 3e6 }, effect: 'Unlocks Antimatter Colliders' },
  portal:    { name: 'Portal Chamber',     floor: 2, cost: { meteorite: 3e5, helium: 2e6, silicon: 4e6 },       effect: 'Opens Floor 3' },
  stargate:  { name: 'Star Gate',          floor: 3, cost: { plasma: 2e5, silicon: 3e7, meteorite: 2e6 },       effect: 'Interstellar travel and military', req: ['portal'] },
};
const MONUMENT_ORDER = Object.keys(MONUMENTS);

// ---------------------------------------------------------------- Interstellar
const COMMS = {
  breakthrough: { name: 'Deep-Space Breakthrough', cost: { metal: 5e7, ice: 5e6, meteorite: 5e4 }, max: 1, range: 5, desc: '+5 light-years of detection range.' },
  radar:        { name: 'Radar Array',             cost: { metal: 3e7, ice: 3e6, meteorite: 1.2e4 }, growth: 1.1, range: 1, desc: '+1 light-year of detection range each.' },
};
const STARSHIP_PARTS = {
  hull:   { name: 'Hull Plating',  need: 50, cost: { regolith: 80000, titanium: 80000, metal: 80000 } },
  engine: { name: 'Engine Core',   need: 25, cost: { silicon: 400000, meteorite: 8000, hydrogen: 200000 } },
  fin:    { name: 'Aero Fin',      need: 15, cost: { silver: 150000, ice: 250000, gems: 200000 } },
};
const STARSHIP_COST = { fuel: 50000 };
const SHIPS = {
  scout:      { name: 'Scout',         power: 3,  defense: 2,  speed: 15, cost: { metal: 2e7, gems: 1e7, silver: 8e6 } },
  lancer:     { name: 'Lancer',        power: 6,  defense: 5,  speed: 12, cost: { gold: 2e7, regolith: 1.2e8, meteorite: 2.5e5 } },
  corvette:   { name: 'Corvette',      power: 8,  defense: 4,  speed: 10, cost: { titanium: 3e7, ice: 2e7, silicon: 2.5e7 } },
  cruiser:    { name: 'Battlecruiser', power: 15, defense: 13, speed: 9,  cost: { metal: 1e8, uranium: 5e7, hydrogen: 6e7 } },
  dreadnought:{ name: 'Dreadnought',   power: 55, defense: 60, speed: 5,  cost: { regolith: 1.2e8, helium: 1e8, meteorite: 3e7 } },
};
const SHIP_ORDER = Object.keys(SHIPS);
const FACTIONS = {
  ember:    { name: 'Ember Accord',      color: '#ff6b4a', theme: 'Hands-on industry',  desc: 'Miners and makers who respect a firm grip.' },
  aurelian: { name: 'Aurelian Dominion', color: '#ffcf4a', theme: 'Megastructures',     desc: 'An old empire of monuments and star-engines.' },
  lumen:    { name: 'Lumen Conclave',    color: '#9d86ff', theme: 'Science',            desc: 'Scholars who trade only in discoveries.' },
  cobalt:   { name: 'Cobalt Syndicate',  color: '#3ec7ff', theme: 'Automation',         desc: 'A corporation of machines that run themselves.' },
  drift:    { name: 'Drift Nomads',      color: '#5cff9d', theme: 'Travel & rockets',   desc: 'Fleets that never stop moving.' },
  choir:    { name: 'The Silent Choir',  color: '#c9c9de', theme: 'Unknown',            desc: 'Something listens between the stars. It has not answered yet.', hidden: true },
};
const FACTION_ORDER = ['ember', 'aurelian', 'lumen', 'cobalt', 'drift'];
const ABSORB_OPINION = 35;

// Real nearby stars (approximate distances in light-years). Faction, resources, fleet strength and
// sky direction are generated deterministically below (game content, not astronomy).
const STAR_LIST = [
  ['Alpha Centauri', 4.37], ["Barnard's Star", 5.96], ['Wolf 359', 7.86], ['Lalande 21185', 8.31], ['Sirius', 8.6],
  ['Luyten 726-8', 8.73], ['Ross 154', 9.69], ['Ross 248', 10.3], ['Epsilon Eridani', 10.5], ['Lacaille 9352', 10.7],
  ['Ross 128', 11.0], ['EZ Aquarii', 11.1], ['Procyon', 11.4], ['61 Cygni', 11.4], ['Struve 2398', 11.5],
  ['Groombridge 34', 11.6], ['Epsilon Indi', 11.8], ['DX Cancri', 11.8], ['Tau Ceti', 11.9], ['GJ 1061', 12.0],
  ['YZ Ceti', 12.1], ["Luyten's Star", 12.4], ["Teegarden's Star", 12.5], ["Kapteyn's Star", 12.8], ['Lacaille 8760', 12.9],
  ['Kruger 60', 13.1], ['Ross 614', 13.4], ['Wolf 1061', 14.0], ["van Maanen's Star", 14.1], ['Gliese 1', 14.2],
  ['Wolf 424', 14.3], ['TZ Arietis', 14.6], ['Gliese 687', 14.8], ['Gliese 674', 14.8], ['GJ 440', 15.1],
  ['Gliese 1245', 15.2], ['Gliese 876', 15.2], ['Gliese 412', 15.8], ['Gliese 832', 16.2], ['AD Leonis', 16.2],
  ['40 Eridani', 16.3], ['Gliese 682', 16.3], ['EV Lacertae', 16.5], ['70 Ophiuchi', 16.6], ['Altair', 16.7],
  ['Gliese 251', 18.2], ['Gliese 205', 18.6], ['Gliese 229', 18.8], ['Sigma Draconis', 18.8], ['Gliese 693', 19.0],
  ['Gliese 570', 19.2], ['Gliese 754', 19.3], ['Eta Cassiopeiae', 19.4], ['36 Ophiuchi', 19.5], ['82 Eridani', 19.7],
  ['Delta Pavonis', 19.9], ['Gliese 581', 20.5], ['Xi Bootis', 22.0], ['Gliese 667', 23.6], ['Beta Hydri', 24.3],
  ['Vega', 25.0], ['Fomalhaut', 25.1], ['Pollux', 33.8], ['Arcturus', 36.7],
];
const STARS = {};
const STAR_ORDER = [];
(() => {
  const rnd = mulberry32(20261202);
  const pool = ['metal', 'gems', 'wood', 'charcoal', 'oil', 'silicon', 'uranium', 'lava', 'regolith', 'methane', 'titanium', 'gold', 'silver', 'hydrogen', 'helium', 'ice', 'meteorite'];
  // each faction owns a region of the sky
  const homes = {
    ember: [0.9, 0.2, 0.35], aurelian: [-0.7, 0.45, 0.55], lumen: [-0.2, -0.75, 0.6],
    cobalt: [0.25, 0.6, -0.75], drift: [-0.5, -0.3, -0.8],
  };
  for (const k in homes) { const v = homes[k]; const l = Math.hypot(...v); homes[k] = v.map((x) => x / l); }
  STAR_LIST.forEach(([name, dist], i) => {
    const u = rnd() * 2 - 1, th = rnd() * TAU, s = Math.sqrt(1 - u * u);
    const dir = [s * Math.cos(th), u * 0.55, s * Math.sin(th)];
    const dl = Math.hypot(...dir); for (let j = 0; j < 3; j++) dir[j] /= dl;
    let best = 'ember', bd = -2;
    for (const f in homes) { const d = homes[f][0] * dir[0] + homes[f][1] * dir[1] + homes[f][2] * dir[2] + (rnd() - 0.5) * 0.5; if (d > bd) { bd = d; best = f; } }
    const r1 = pool[Math.floor(rnd() * pool.length)];
    let r2 = pool[Math.floor(rnd() * pool.length)];
    if (r2 === r1) r2 = pool[(pool.indexOf(r1) + 5) % pool.length];
    const k = 0.7 + rnd() * 0.6;
    const id = 's' + i;
    STARS[id] = {
      id, name, dist, faction: best, res: [r1, r2], dir,
      power: Math.round((12 + dist * dist * 2.4) * k),
      defense: Math.round((10 + dist * dist * 2.1) * (0.7 + rnd() * 0.6)),
      speed: 5 + Math.floor(rnd() * 11),
      planets: 1 + Math.floor(rnd() * 6),
      color: ['#ffd9a8', '#ffe9c9', '#fff4e8', '#cfe0ff', '#ffb38a', '#ff9a7a'][Math.floor(rnd() * 6)],
    };
    STAR_ORDER.push(id);
  });
})();
const STAR_BONUS = 0.2;   // +20% production of each of a star's two resources per owned star

// ---------------------------------------------------------------- Prestige (Ascension -> Dark Matter)
const UPGRADES = {
  dmBoost:       { faction: null,       name: 'Dark Resonance',       cost: 28, op: 0,  desc: '+1% to all production (incl. Science) per UNSPENT Dark Matter.' },
  ironGrip:      { faction: 'ember',    name: 'Iron Grip',            cost: 4,  op: 6,  desc: 'Manual gather and convert buttons give 20 per click.' },
  headStart:     { faction: 'ember',    name: 'Head-Start Silos',     cost: 9,  op: 10, desc: 'Every run starts with Storage level 6 on all resources.' },
  bulkSilos:     { faction: 'ember',    name: 'Bulk Silos',           cost: 18, op: 16, desc: 'Storage upgrades cost 75% of the resource instead of 100%.' },
  veteranCrews:  { faction: 'ember',    name: 'Veteran Crews',        cost: 14, op: 14, desc: 'Warships cost 25% less.' },
  plasma3:       { faction: 'aurelian', name: 'Ion Crucible Plans',   cost: 12, op: 5,  desc: 'Unlocks the Ion Crucible (Plasma tier III).' },
  patron1:       { faction: 'aurelian', name: 'Patronage I',          cost: 15, op: 9,  desc: 'Floor 1 Monuments cost 15% less.' },
  patron2:       { faction: 'aurelian', name: 'Patronage II',         cost: 20, op: 14, desc: 'Floor 2 and 3 Monuments cost 20% less.' },
  autoSynth:     { faction: 'aurelian', name: 'Auto-Synthesis',       cost: 22, op: 16, desc: 'Matter Synthesizer can auto-convert one resource every second.' },
  endowment:     { faction: 'lumen',    name: 'Endowment',            cost: 6,  op: 3,  desc: 'Every run starts with 20 Field Kits.' },
  grants:        { faction: 'lumen',    name: 'Grant Program',        cost: 14, op: 10, desc: 'Tier II+ labs cost 20% less.' },
  lab5:          { faction: 'lumen',    name: 'Think-Tank Charter',   cost: 25, op: 15, desc: 'Unlocks the Orbital Think-Tank (Science tier V).' },
  gridMastery:   { faction: 'lumen',    name: 'Grid Mastery',         cost: 32, op: 22, desc: 'Power Management can reach 50 levels.' },
  bulkContracts: { faction: 'cobalt',   name: 'Bulk Contracts',       cost: 7,  op: 6,  desc: 'Tier I machines cost 10% less.' },
  battery5:      { faction: 'cobalt',   name: 'Zero-Point Patent',    cost: 15, op: 14, desc: 'Unlocks Zero-Point Cells (Battery tier V).' },
  tier5:         { faction: 'cobalt',   name: 'Fifth Generation',     cost: 30, op: 20, desc: 'Unlocks Tier V machines for every resource.' },
  refinery:      { faction: 'drift',    name: 'Refinery Tuning',      cost: 10, op: 6,  desc: 'Chemical Plants produce 2× rocket fuel.' },
  alloys:        { faction: 'drift',    name: 'Lightweight Alloys',   cost: 21, op: 20, desc: 'Rockets and Starship parts cost 35% less.' },
  meteor3:       { faction: 'drift',    name: 'Crusher Blueprints',   cost: 34, op: 26, desc: 'Unlocks the Planetoid Crusher (Meteorite tier III).' },
  meteor4:       { faction: 'drift',    name: 'Weaver Blueprints',    cost: 45, op: 32, desc: 'Unlocks the Nebula Weaver (Meteorite tier IV).' },
};
const UPGRADE_ORDER = Object.keys(UPGRADES);
const FREE_RESPECS = 3;

// ---------------------------------------------------------------- Achievements (brackets x 5 tiers)
const ACH_RES_TIERS = [50, 5e3, 5e5, 5e7, 5e9];
const ACH_BUILD_TIERS = [5, 25, 75, 150, 250];
const ACHIEVEMENTS = {};
const ACH_ORDER = [];
(() => {
  const add = (id, a) => { ACHIEVEMENTS[id] = a; ACH_ORDER.push(id); };
  for (const r of RES) {
    if (r === 'antimatter') continue;
    add('res_' + r, { name: RES_INFO[r].name + ' Hoarder', kind: 'res', key: r, tiers: ACH_RES_TIERS, desc: `Produce ${RES_INFO[r].name} over all time` });
  }
  for (const id of BUILDING_ORDER) {
    if (BUILDINGS[id].max === 1) continue;
    add('b_' + id, { name: BUILDINGS[id].name + ' Fleet', kind: 'build', key: id, tiers: ACH_BUILD_TIERS, desc: `Own ${BUILDINGS[id].name}s` });
  }
  const sp = (id, name, key, tiers, desc) => add(id, { name, kind: 'stat', key, tiers, desc });
  sp('a_places', 'Explorer', 'places', [1, 3, 6, 9, 13], 'Destinations explored');
  sp('a_monuments', 'Archaeologist', 'monuments', [1, 3, 5, 7, 9], 'Monuments activated');
  sp('a_segments', 'Star Builder', 'segments', [10, 50, 150, 400, 1000], 'Dyson segments built (all time)');
  sp('a_rings', 'Lord of the Rings', 'rings', [1, 2, 4, 8, 16], 'Dyson Rings built');
  sp('a_swarms', 'Swarm Mind', 'swarms', [1, 3, 6, 10, 15], 'Dyson Swarms built');
  sp('a_spheres', 'Kardashev', 'spheres', [1, 2, 3, 5, 8], 'Dyson Spheres built');
  sp('a_stars', 'Star Collector', 'stars', [1, 3, 8, 20, 40], 'Star systems owned');
  sp('a_ships', 'Admiral', 'ships', [1, 10, 50, 150, 400], 'Warships built');
  sp('a_research', 'Scholar', 'research', [5, 10, 20, 30, 40], 'Research levels bought');
  sp('a_clicks', 'Hands On', 'clicks', [100, 1000, 10000, 50000, 100000], 'Manual gather clicks');
  sp('a_rebirths', 'Eternal', 'rebirths', [1, 2, 4, 8, 16], 'Ascensions');
})();
const ACH_POINTS_PER_RANK = 10;

// ---------------------------------------------------------------- objectives (top tracker)
const GOALS = [
  { text: 'Mine 10 Metal by hand',            done: () => G.stats.handMined >= 10 || G.count.metal1 > 0, prog: () => G.stats.handMined / 10 },
  { text: 'Build a Pick Rig',                 done: () => G.count.metal1 >= 1 },
  { text: 'Build a Field Kit',                done: () => G.count.lab1 >= 1 },
  { text: 'Research Storage Logistics',       done: () => Economy.techLevel('storage') > 0 },
  { text: 'Research Combustion',              done: () => Economy.techLevel('combustion') > 0 },
  { text: 'Build a Combustion Engine',        done: () => G.count.engine >= 1 },
  { text: 'Research Automation',              done: () => Economy.techLevel('machines2') > 0 },
  { text: 'Research Rocketry',                done: () => Economy.techLevel('rocketry') > 0 },
  { text: 'Build the Launch Pad',             done: () => G.count.pad >= 1 },
  { text: 'Build a Chemical Plant',           done: () => G.count.chem >= 1 },
  { text: 'Build a rocket',                   done: () => G.rocket > 0 || G.places.moon },
  { text: 'Explore the Moon',                 done: () => G.places.moon === true },
  { text: 'Build a Moon Rover',               done: () => G.count.regolith1 >= 1 },
  { text: 'Explore Mars',                     done: () => G.places.mars === true },
  { text: 'Explore the Asteroid Belt',        done: () => G.places.asteroids === true },
  { text: 'Find the Relic Station',           done: () => G.places.station === true },
  { text: 'Activate the Gilded Monument',     done: () => G.monuments.gilded === 2 },
  { text: 'Explore Jupiter',                  done: () => G.places.jupiter === true },
  { text: 'Reach Helios Command',             done: () => G.places.helios === true },
  { text: 'Unlock Plasma',                    done: () => Economy.techLevel('plasma1') > 0 },
  { text: 'Activate the Meteor Monument',     done: () => G.monuments.meteor === 2 },
  { text: 'Build a Dyson Ring',               done: () => G.dyson.rings >= 1 },
  { text: 'Build a Dyson Swarm',              done: () => G.dyson.swarms >= 1 },
  { text: 'Complete a Dyson Sphere',          done: () => G.dyson.spheres >= 1 },
  { text: 'Build the Star Gate',              done: () => G.monuments.stargate === 2 },
  { text: 'Assemble the Starship',            done: () => G.inter.starship },
  { text: 'Claim a star system',              done: () => Economy.starsOwned() >= 1 },
  { text: 'Ascend (rebirth for Dark Matter)', done: () => G.prestige.rebirths >= 1 },
];

// ===== 02_economy (part) =====
// =====================================================================
// ORBITAL FOUNDRY v2 - 02_economy.js  (owner: lead; builders treat as READ-ONLY)
// Settings, game state G, and the Economy engine (all rules live here).
// =====================================================================
const EARTH_PLACES = ['land', 'ocean', 'desert', 'forest', 'volcano', 'coast', 'orbit', 'base'];   // Machines part
const SPACE_PLACES = ['moon', 'venus', 'mars', 'asteroids', 'jupiter', 'saturn', 'pluto', 'station', 'pad']; // Space part
const PRODUCERS = BUILDING_ORDER.filter((id) => Object.keys(BUILDINGS[id].prod).length || Object.keys(BUILDINGS[id].use).length);
const CAP_BUILDINGS = BUILDING_ORDER.filter((id) => BUILDINGS[id].capAdd);
const TAB_IDS = ['build', 'research', 'solar', 'helios', 'monuments', 'interstellar', 'stargaze', 'achievements', 'stats', 'settings', 'help'];

// ---------------------------------------------------------------- settings (persist across resets)
const SETTINGS_KEY = 'orbital-foundry-settings';
const Settings = {
  data: {
    notation: 'short',      // short | sci | eng | full | words
    theme: 'nebula',        // HUD defines the theme list (Settings.THEMES)
    autosave: 30,           // seconds, 0 = off (30 / 120 / 600 / 0)
    notifications: true, saveToasts: false, hideGather: false, compact: false,
    redCosts: true, redDestroy: true, hideCompleted: false,
    sfx: true, volume: 0.6, bloom: true, shadows: true, reduceMotion: false, spin: true,
    quality: 'auto',        // auto | high | medium | low  (World/Machines/Space read it; Bus 'settings' on change)
  },
  THEMES: ['nebula'],       // HUD replaces with its list at init
  load() {
    try { Object.assign(this.data, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')); } catch (e) { /* ignore */ }
    FMT.mode = this.data.notation;
  },
  get(k) { return this.data[k]; },
  set(k, v) {
    this.data[k] = v;
    if (k === 'notation') FMT.mode = v;
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.data)); } catch (e) { /* ignore */ }
    Bus.emit('settings', { key: k, value: v });
  },
};
Settings.load();

// ---------------------------------------------------------------- state
const zeroRes = () => Object.fromEntries(RES.map((r) => [r, 0]));
function makeStats() {
  return { handMined: 0, clicks: 0, built: 0, destroyed: 0, explored: 0, monumentsBuilt: 0, monumentsActivated: 0,
    segments: 0, rings: 0, swarms: 0, spheres: 0, ships: 0, shipsLost: 0, spyOk: 0, spyFail: 0, invasions: 0,
    absorptions: 0, emc: 0, research: 0, playTime: 0, produced: zeroRes() };
}
/** everything that resets on Ascension */
function makeRunState() {
  return {
    res: zeroRes(), cap: zeroRes(), rate: zeroRes(), prod: zeroRes(), use: zeroRes(),
    store: zeroRes(),
    count: Object.fromEntries(BUILDING_ORDER.map((id) => [id, 0])),
    off: {}, famOff: {}, eff: {},
    tech: {},
    places: {}, launchTime: {}, rocket: 0,
    monuments: Object.fromEntries(MONUMENT_ORDER.map((m) => [m, 0])),
    helios: {}, emcAuto: null,
    dyson: { segments: 0, rings: 0, swarms: 0, spheres: 0 },
    inter: {
      comms: { breakthrough: 0, radar: 0 },
      parts: { hull: 0, engine: 0, fin: 0 }, starship: false,
      ships: Object.fromEntries(SHIP_ORDER.map((s) => [s, 0])),
      active: Object.fromEntries(SHIP_ORDER.map((s) => [s, 0])),
      stars: {},          // starId -> {explored, spied, owned}
      opinionDelta: {},   // faction -> number (this run)
    },
    efficiency: 1, goalIndex: 0, seen: {}, time: 0, victory: false,
    stats: makeStats(),
  };
}
function makeFullState() {
  return Object.assign(makeRunState(), {
    v: 2, company: 'Space Foundry',
    life: makeStats(),
    prestige: { dm: 0, dmTotal: 0, upgrades: {}, rebirths: 0, respecsUsed: 0, achRankAtRebirth: 1 },
    ach: {},
  });
}
// NEVER replace G itself and never cache its nested objects across frames: load/reset/rebirth swap them.
const G = makeFullState();

// ---------------------------------------------------------------- unlock rules
const RES_UNLOCK = {
  metal: null, gems: null, wood: null, science: null,
  charcoal: 'tech:combustion', energy: 'tech:combustion', oil: 'tech:oil', silicon: 'tech:silicon',
  uranium: 'mon:gilded', lava: 'mon:ember', regolith: 'place:moon', methane: 'place:venus', titanium: 'place:mars',
  gold: 'place:asteroids', silver: 'place:asteroids', hydrogen: 'place:jupiter', helium: 'place:saturn', ice: 'place:pluto',
  meteorite: 'tech:meteorite', plasma: 'tech:plasma1', fuel: 'tech:rocketry', antimatter: 'mon:antimatter',
};
const TAB_UNLOCK = {
  build: () => true, research: () => true, achievements: () => true, stats: () => true, settings: () => true, help: () => true,
  solar: () => Economy.techLevel('rocketry') > 0,
  helios: () => G.places.helios === true,
  monuments: () => G.places.station === true,
  interstellar: () => ['signal', 'thruster', 'antimatter', 'stargate'].some((m) => G.monuments[m] === 2),
  stargaze: () => G.dyson.spheres > 0 || G.prestige.rebirths > 0 || G.prestige.dm > 0,
};

// ---------------------------------------------------------------- economy engine
const Economy = {
  silent: false,
  _mult: {}, _starBonus: {}, _acc: 0, _acc1: 0,

  // ---------- generic
  req(s) {
    if (!s) return true;
    const i = s.indexOf(':');
    const k = s.slice(0, i), v = s.slice(i + 1);
    if (k === 'tech') return this.techLevel(v) > 0;
    if (k === 'mon') return G.monuments[v] === 2;
    if (k === 'place') return G.places[v] === true;
    if (k === 'up') return !!G.prestige.upgrades[v];
    if (k === 'res') return this.resVisible(v);
    return false;
  },
  canAfford(cost) { for (const r in cost) if ((G.res[r] || 0) + 1e-9 < cost[r]) return false; return true; },
  overCap(cost) { const out = []; for (const r in cost) if (cost[r] > (G.cap[r] ?? Infinity) + 1e-9) out.push(r); return out; },
  missing(cost) { const out = {}; for (const r in cost) if ((G.res[r] || 0) < cost[r]) out[r] = cost[r] - (G.res[r] || 0); return out; },
  pay(cost) { for (const r in cost) G.res[r] = Math.max(0, (G.res[r] || 0) - cost[r]); },
  scaleCost(cost, f) { const o = {}; for (const r in cost) o[r] = Math.ceil(cost[r] * f); return o; },
  /** seconds until a cost is affordable at current net rates (Infinity if never / over cap) */
  timeToAfford(cost) {
    let t = 0;
    for (const r in cost) {
      const need = cost[r] - (G.res[r] || 0);
      if (need <= 0) continue;
      if (cost[r] > (G.cap[r] ?? Infinity) || G.rate[r] <= 0) return Infinity;
      t = Math.max(t, need / G.rate[r]);
    }
    return t;
  },
  timeToFull(r) { const left = G.cap[r] - G.res[r]; if (left <= 0) return 0; return G.rate[r] > 0 ? left / G.rate[r] : Infinity; },
  _deny(kind, id, cost) { Bus.emit('denied', { kind, id, missing: this.missing(cost), overCap: this.overCap(cost) }); return false; },

  // ---------- visibility (sticky via G.seen, refreshed in checkUnlocks)
  resVisible(r) { return !!G.seen['r:' + r]; },
  isUnlocked(id) { return !!G.seen['b:' + id]; },
  tabVisible(tab) { return !!G.seen['tab:' + tab]; },
  placeVisible(id) { return !!G.seen['p:' + id]; },
  _buildingReq(id) {
    const b = BUILDINGS[id];
    if (!this.req(b.unlock)) return false;
    if (b.tier > 1 && (b.cat === 'earth' || b.cat === 'space')) return this.req(BUILDINGS[FAMILIES[b.fam].tiers[0]].unlock);
    return true;
  },

  // ---------- buildings
  maxOf(id) { return BUILDINGS[id].max ?? Infinity; },
  discount(id) {
    const b = BUILDINGS[id], up = G.prestige.upgrades;
    let d = 1;
    if (up.bulkContracts && b.tier === 1 && (b.cat === 'earth' || b.cat === 'space')) d *= 0.9;
    if (up.grants && b.fam === 'lab' && b.tier >= 2) d *= 0.8;
    return d;
  },
  costOf(id, n = G.count[id]) {
    const b = BUILDINGS[id];
    return this.scaleCost(b.cost, Math.pow(b.growth, n) * this.discount(id));
  },
  costOfN(id, k) {
    const out = {};
    for (let i = 0; i < k; i++) { const c = this.costOf(id, G.count[id] + i); for (const r in c) out[r] = (out[r] || 0) + c[r]; }
    return out;
  },
  buy(id, quiet = false) {
    const b = BUILDINGS[id];
    if (!b || !this.isUnlocked(id) || G.count[id] >= this.maxOf(id)) return false;
    const cost = this.costOf(id);
    if (!this.canAfford(cost)) return quiet ? false : this._deny('building', id, cost);
    this.pay(cost);
    G.count[id]++;
    G.stats.built++; G.life.built++;
    this.recompute();
    Bus.emit('built', { id, count: G.count[id], index: G.count[id] - 1, fam: b.fam, tier: b.tier, place: b.place });
    this.checkProgress();
    return true;
  },
  buyMany(id, k) { let n = 0; while (n < k && this.buy(id, true)) n++; if (n === 0) this.buy(id, false); return n; },
  maxAffordable(id, limit = 1000) {
    const saved = { ...G.res };
    let n = 0;
    while (n < limit && G.count[id] + n < this.maxOf(id)) {
      const c = this.costOf(id, G.count[id] + n);
      if (!this.canAfford(c)) break;
      this.pay(c); n++;
    }
    Object.assign(G.res, saved);
    return n;
  },
  canDestroy() { return this.techLevel('decom') > 0; },
  /** destroy n machines, refunding 50% of their last price (capped by storage) */
  destroy(id, n = 1) {
    if (!this.canDestroy() || !BUILDINGS[id]) return 0;
    let k = 0;
    while (k < n && G.count[id] > 0) {
      G.count[id]--;
      const c = this.costOf(id, G.count[id]);
      for (const r in c) G.res[r] = Math.min(G.cap[r], (G.res[r] || 0) + c[r] * 0.5);
      k++;
    }
    if (k) {
      G.stats.destroyed += k; G.life.destroyed += k;
      this.recompute();
      Bus.emit('destroyed', { id, count: G.count[id], n: k });
    }
    return k;
  },
  isActive(id) { return !G.off[id] && !G.famOff[BUILDINGS[id].fam]; },
  toggle(id) { G.off[id] = !G.off[id]; this.recompute(); Bus.emit('toggled', { id, off: G.off[id] }); },
  /** group switch for a whole family, e.g. 'engine', 'fuel', 'charcoal', 'meteorite', 'plasma' */
  toggleFam(fam) { G.famOff[fam] = !G.famOff[fam]; this.recompute(); Bus.emit('toggled', { fam, off: G.famOff[fam] }); },
  /** per-second output of ONE machine right now (multipliers x input efficiency) */
  unitProd(id) {
    const b = BUILDINGS[id], out = {};
    const f = (this._mult[id] ?? this.mult(id)) * (G.eff[id] ?? 1);
    for (const r in b.prod) out[r] = b.prod[r] * f;
    return out;
  },
  /** per-second input use of ONE machine right now */
  unitUse(id) {
    const b = BUILDINGS[id], out = {};
    for (const r in b.use) out[r] = b.use[r] * (G.eff[id] ?? 1) * (r === 'energy' ? this.energyUseMul() : 1);
    return out;
  },

  // ---------- storage
  storageCost(r) {
    const info = RES_INFO[r];
    if (!info || info.noStore) return null;
    const cap = G.cap[r];
    const c = { [r]: Math.ceil(cap * (G.prestige.upgrades.bulkSilos ? 0.75 : 1)) };
    if (info.storeWith) c[info.storeWith] = (c[info.storeWith] || 0) + Math.ceil(cap * 0.4);
    return c;
  },
  canUpgradeStorage(r) { return this.techLevel('storage') > 0 && this.resVisible(r) && !RES_INFO[r].noStore; },
  upgradeStorage(r) {
    if (!this.canUpgradeStorage(r)) return false;
    const cost = this.storageCost(r);
    if (!this.canAfford(cost)) return this._deny('storage', r, cost);
    this.pay(cost);
    G.store[r]++;
    this.recompute();
    Bus.emit('storage', { res: r, level: G.store[r] });
    this.checkProgress();
    return true;
  },

  // ---------- manual actions
  gatherAmount(r) { return Math.max(G.prestige.upgrades.ironGrip ? 20 : 1, (G.prod[r] || 0) * 0.1); },
  gather(r) {
    const info = RES_INFO[r];
    if (!info || !info.gather || !this.resVisible(r)) return 0;
    const amt = Math.max(0, Math.min(this.gatherAmount(r), G.cap[r] - G.res[r]));
    G.res[r] += amt;
    G.stats.handMined += amt; G.life.handMined += amt;
    G.stats.clicks++; G.life.clicks++;
    G.stats.produced[r] += amt; G.life.produced[r] += amt;
    Bus.emit('gather', { res: r, amount: amt });
    this.checkProgress();
    return amt;
  },
  /** manual conversion (charcoal from wood, meteorite from plasma) */
  convert(r, times = 1) {
    const info = RES_INFO[r];
    if (!info || !info.convert || !this.resVisible(r)) return 0;
    let n = times * (G.prestige.upgrades.ironGrip ? 20 : 1);
    n = Math.min(n, G.cap[r] - G.res[r]);
    for (const s in info.convert) n = Math.min(n, (G.res[s] || 0) / info.convert[s]);
    n = Math.floor(n);
    if (n <= 0) return this._deny('convert', r, info.convert) && 0;
    for (const s in info.convert) G.res[s] -= info.convert[s] * n;
    G.res[r] += n;
    G.stats.clicks++; G.life.clicks++;
    Bus.emit('convert', { res: r, amount: n });
    return n;
  },

  // ---------- research
  techLevel(tid) { return G.tech[tid] || 0; },
  techMax(tid) {
    const t = TECHS[tid];
    if (!t.repeat) return 1;
    if (tid === 'effEnergy' && G.prestige.upgrades.gridMastery) return 50;
    return t.repeat;
  },
  techCost(tid, lvl = this.techLevel(tid)) { const t = TECHS[tid]; return Math.ceil(t.cost * Math.pow(t.costGrowth || 1, lvl)); },
  techVisible(tid) {
    const t = TECHS[tid];
    if (!t) return false;
    if (!t.req.every((q) => this.techLevel(q) > 0)) return false;
    if (t.place && G.places[t.place] !== true) return false;
    if (t.helios && !G.helios[t.helios]) return false;
    return true;
  },
  research(tid) {
    const t = TECHS[tid];
    if (!t || !this.techVisible(tid) || this.techLevel(tid) >= this.techMax(tid)) return false;
    const cost = { science: this.techCost(tid) };
    if (!this.canAfford(cost)) return this._deny('tech', tid, cost);
    this.pay(cost);
    G.tech[tid] = this.techLevel(tid) + 1;
    G.stats.research++; G.life.research++;
    this.recompute();
    Bus.emit('research', { id: tid, level: G.tech[tid] });
    this.checkProgress();
    return true;
  },

  // ---------- rocket & exploration
  rocketCost() { return this.scaleCost(ROCKET_COST, G.prestige.upgrades.alloys ? 0.65 : 1); },
  flightActive() { for (const p in G.places) if (G.places[p] === 'enroute') return p; return null; },
  canBuildRocket() { return G.count.pad >= 1 && G.rocket === 0; },
  buildRocket() {
    if (!this.canBuildRocket()) return false;
    const cost = this.rocketCost();
    if (!this.canAfford(cost)) return this._deny('rocket', 'rocket', cost);
    this.pay(cost);
    G.rocket = 1;
    Bus.emit('rocketBuilt', {});
    this.checkProgress();
    return true;
  },
  placeAvailable(id) {
    const p = PLACES[id];
    return this.placeVisible(id) && G.places[id] !== true && G.places[id] !== 'enroute';
  },
  canExplore(id) {
    return this.placeAvailable(id) && G.rocket > 0 && !this.flightActive() && G.res.fuel + 1e-9 >= PLACES[id].fuel;
  },
  explore(id) {
    if (!this.placeAvailable(id)) return false;
    if (G.rocket < 1) return this._deny('explore', id, this.rocketCost());
    if (this.flightActive()) return false;
    const cost = { fuel: PLACES[id].fuel };
    if (!this.canAfford(cost)) return this._deny('explore', id, cost);
    this.pay(cost);
    G.rocket = 0;
    G.places[id] = 'enroute';
    G.launchTime[id] = G.time;
    Bus.emit('launch', { target: id });
    return true;
  },
  /** called by Space when the rocket reaches its target (core auto-completes after 45 s) */
  arrive(id) {
    if (G.places[id] !== 'enroute') return;
    G.places[id] = true;
    G.stats.explored++; G.life.explored++;
    this.recompute();
    this.checkProgress();
    Bus.emit('arrive', { target: id });
  },
  placesExplored() { let n = 0; for (const p in G.places) if (G.places[p] === true) n++; return n; },

  // ---------- monuments
  monumentVisible(id) {
    const m = MONUMENTS[id];
    if (G.places.station !== true) return false;
    if (m.floor === 2) return G.monuments.meteor === 2;
    if (m.floor === 3) return G.monuments.portal === 2;
    return true;
  },
  monumentReady(id) { const m = MONUMENTS[id]; return this.monumentVisible(id) && (m.req || []).every((q) => G.monuments[q] === 2); },
  monumentCost(id) {
    const m = MONUMENTS[id], up = G.prestige.upgrades, st = G.monuments[id];
    if (st === 2) return null;
    const base = (m.floor === 1 && st === 1) ? m.act : m.cost;
    const d = m.floor === 1 ? (up.patron1 ? 0.85 : 1) : (up.patron2 ? 0.8 : 1);
    return this.scaleCost(base, d);
  },
  /** floor 1: build (state 1) then activate (state 2). floors 2-3: one payment -> state 2 */
  advanceMonument(id) {
    if (!this.monumentReady(id) || G.monuments[id] === 2) return false;
    const cost = this.monumentCost(id);
    if (!this.canAfford(cost)) return this._deny('monument', id, cost);
    this.pay(cost);
    const m = MONUMENTS[id];
    if (m.floor === 1 && G.monuments[id] === 0) { G.monuments[id] = 1; G.stats.monumentsBuilt++; G.life.monumentsBuilt++; }
    else { if (G.monuments[id] === 0) { G.stats.monumentsBuilt++; G.life.monumentsBuilt++; } G.monuments[id] = 2; G.stats.monumentsActivated++; G.life.monumentsActivated++; }
    this.recompute();
    Bus.emit('monument', { id, state: G.monuments[id] });
    this.checkProgress();
    return true;
  },
  monumentsActive() { return MONUMENT_ORDER.filter((m) => G.monuments[m] === 2).length; },

  // ---------- Helios Command
  heliosBuy(id) {
    const h = HELIOS[id];
    if (!h || G.places.helios !== true || G.helios[id]) return false;
    if (!this.canAfford(h.cost)) return this._deny('helios', id, h.cost);
    this.pay(h.cost);
    G.helios[id] = true;
    Bus.emit('helios', { id });
    this.checkProgress();
    return true;
  },
  emcVisible() { return this.techLevel('emc') > 0; },
  emcCostPer(r) { return r === 'meteorite' ? { plasma: EMC_RATES.meteorite } : { energy: EMC_RATES[r] }; },
  emcMaxAmount(r) {
    if (!this.emcVisible() || !EMC_RATES[r] || !this.resVisible(r)) return 0;
    const per = this.emcCostPer(r);
    let n = G.cap[r] - G.res[r];
    for (const s in per) n = Math.min(n, (G.res[s] || 0) / per[s]);
    return Math.max(0, Math.floor(n));
  },
  emc(r, amount, quiet = false) {
    const n = Math.min(Math.floor(amount), this.emcMaxAmount(r));
    if (n <= 0) return quiet ? 0 : (this._deny('emc', r, this.scaleCost(this.emcCostPer(r), Math.max(1, amount))), 0);
    const per = this.emcCostPer(r);
    for (const s in per) G.res[s] -= per[s] * n;
    G.res[r] += n;
    G.stats.emc++; G.life.emc++;
    Bus.emit('emc', { res: r, amount: n, auto: quiet });
    return n;
  },
  setAutoEmc(r) { if (!G.prestige.upgrades.autoSynth) return false; G.emcAuto = r || null; Bus.emit('emcAuto', { res: G.emcAuto }); return true; },

  // ---------- Dyson
  segmentCost() { return this.scaleCost(DYSON.segment.cost, Math.pow(DYSON.segment.growth, G.dyson.segments)); },
  sphereLimit() { return 1 + this.starsOwned(); },
  buySegment() {
    if (this.techLevel('dyson') < 1) return false;
    const cost = this.segmentCost();
    if (!this.canAfford(cost)) return this._deny('dyson', 'segment', cost);
    this.pay(cost);
    G.dyson.segments++;
    G.life.segments++; G.stats.segments++;
    Bus.emit('dyson', { kind: 'segment', count: G.dyson.segments });
    this.checkProgress();
    return true;
  },
  dysonReady(kind) {
    const d = DYSON[kind];
    if (this.techLevel(d.tech) < 1) return false;
    if (kind === 'sphere' && G.dyson.spheres >= this.sphereLimit()) return false;
    return G.dyson.segments >= d.segments && G.res.fuel + 1e-9 >= d.fuel;
  },
  buildDyson(kind) {
    const d = DYSON[kind];
    if (!d || this.techLevel(d.tech) < 1) return false;
    if (kind === 'sphere' && G.dyson.spheres >= this.sphereLimit()) return false;
    if (G.dyson.segments < d.segments || !this.canAfford({ fuel: d.fuel })) return this._deny('dyson', kind, { fuel: d.fuel });
    this.pay({ fuel: d.fuel });
    G.dyson.segments -= d.segments;
    const key = kind + 's';
    G.dyson[key]++;
    G.stats[key]++; G.life[key]++;
    this.recompute();
    Bus.emit('dyson', { kind, count: G.dyson[key] });
    if (kind === 'sphere' && !G.victory) { G.victory = true; Bus.emit('victory', { time: G.stats.playTime }); }
    this.checkProgress();
    return true;
  },
  dysonEnergy() { return G.dyson.rings * DYSON.ring.energy + G.dyson.swarms * DYSON.swarm.energy + G.dyson.spheres * DYSON.sphere.energy; },

  // ---------- interstellar
  interVisible(section) {
    const m = G.monuments;
    if (section === 'comms') return m.signal === 2;
    if (section === 'rockets') return m.thruster === 2;
    if (section === 'antimatter') return m.antimatter === 2;
    if (section === 'travel' || section === 'military') return m.stargate === 2;
    if (section === 'factions') return m.signal === 2;
    return false;
  },
  range() { return G.inter.comms.breakthrough * COMMS.breakthrough.range + G.inter.comms.radar * COMMS.radar.range; },
  commCost(id) { const c = COMMS[id]; return this.scaleCost(c.cost, Math.pow(c.growth || 1, G.inter.comms[id])); },
  buyComm(id) {
    const c = COMMS[id];
    if (!c || !this.interVisible('comms') || (c.max && G.inter.comms[id] >= c.max)) return false;
    const cost = this.commCost(id);
    if (!this.canAfford(cost)) return this._deny('comm', id, cost);
    this.pay(cost);
    G.inter.comms[id]++;
    Bus.emit('comm', { id, count: G.inter.comms[id], range: this.range() });
    this.checkProgress();
    return true;
  },
  partCost(id) { return this.scaleCost(STARSHIP_PARTS[id].cost, G.prestige.upgrades.alloys ? 0.65 : 1); },
  buyPart(id) {
    const p = STARSHIP_PARTS[id];
    if (!p || !this.interVisible('rockets') || G.inter.parts[id] >= p.need || G.inter.starship) return false;
    const cost = this.partCost(id);
    if (!this.canAfford(cost)) return this._deny('part', id, cost);
    this.pay(cost);
    G.inter.parts[id]++;
    Bus.emit('part', { id, count: G.inter.parts[id], need: p.need });
    return true;
  },
  canAssemble() { return this.interVisible('rockets') && !G.inter.starship && Object.keys(STARSHIP_PARTS).every((k) => G.inter.parts[k] >= STARSHIP_PARTS[k].need); },
  assembleStarship() {
    if (!this.canAssemble()) return false;
    if (!this.canAfford(STARSHIP_COST)) return this._deny('starship', 'starship', STARSHIP_COST);
    this.pay(STARSHIP_COST);
    G.inter.starship = true;
    Bus.emit('starship', {});
    this.checkProgress();
    return true;
  },
  shipCost(cls) { return this.scaleCost(SHIPS[cls].cost, Math.pow(1.05, G.inter.ships[cls]) * (G.prestige.upgrades.veteranCrews ? 0.75 : 1)); },
  buyShip(cls) {
    if (!SHIPS[cls] || !this.interVisible('military')) return false;
    const cost = this.shipCost(cls);
    if (!this.canAfford(cost)) return this._deny('ship', cls, cost);
    this.pay(cost);
    G.inter.ships[cls]++; G.inter.active[cls]++;
    G.stats.ships++; G.life.ships++;
    Bus.emit('ship', { cls, count: G.inter.ships[cls] });
    this.checkProgress();
    return true;
  },
  setActive(cls, n) { G.inter.active[cls] = clamp(Math.floor(n), 0, G.inter.ships[cls]); Bus.emit('fleet', {}); },
  fleet() {
    let power = 0, defense = 0, speed = Infinity, ships = 0;
    for (const c of SHIP_ORDER) {
      const n = G.inter.active[c];
      if (!n) continue;
      power += SHIPS[c].power * n; defense += SHIPS[c].defense * n; speed = Math.min(speed, SHIPS[c].speed); ships += n;
    }
    return { power, defense, speed: ships ? speed : 0, ships };
  },
  star(id) { return G.inter.stars[id] || (G.inter.stars[id] = { explored: false, spied: false, owned: false }); },
  starVisible(id) { return this.interVisible('comms') && STARS[id].dist <= this.range() + 1e-9; },
  travelCost(id) { return { antimatter: Math.ceil(25 * STARS[id].dist * STARS[id].dist) }; },
  canTravel(id) { return G.inter.starship && this.interVisible('travel') && this.starVisible(id) && !this.star(id).explored && this.canAfford(this.travelCost(id)); },
  travel(id) {
    if (!G.inter.starship || !this.interVisible('travel') || !this.starVisible(id) || this.star(id).explored) return false;
    const cost = this.travelCost(id);
    if (!this.canAfford(cost)) return this._deny('travel', id, cost);
    this.pay(cost);
    this.star(id).explored = true;
    Bus.emit('travel', { star: id });
    this.checkProgress();
    return true;
  },
  /** 1..12 threat band of a star versus your active fleet */
  threat(id) {
    const s = STARS[id], f = this.fleet();
    const ratio = (s.power + s.defense) / Math.max(1, f.power + f.defense);
    return clamp(Math.ceil(Math.log2(ratio * 4 + 1) * 2), 1, 12);
  },
  spyChance(id) { const scouts = G.inter.active.scout; return scouts ? clamp(0.3 + 0.08 * scouts - 0.03 * this.threat(id), 0.05, 0.95) : 0; },
  spy(id) {
    const st = this.star(id);
    if (!st.explored || st.owned || !G.inter.active.scout) return null;
    const ok = Math.random() < this.spyChance(id);
    let lost = 0;
    if (ok) { st.spied = true; G.stats.spyOk++; G.life.spyOk++; }
    else {
      lost = G.inter.active.scout;
      G.inter.ships.scout -= lost; G.inter.active.scout = 0;
      G.stats.spyFail++; G.life.spyFail++; G.stats.shipsLost += lost; G.life.shipsLost += lost;
    }
    Bus.emit('spy', { star: id, ok, lost });
    return { ok, lost };
  },
  /** deterministic battle preview: score >= 1 wins */
  invadeOdds(id) {
    const s = STARS[id], f = this.fleet();
    if (!f.ships) return { score: 0, win: false, fleet: f };
    const score = (f.power / Math.max(1, s.defense)) * Math.sqrt(f.defense / Math.max(1, s.power)) * Math.pow(Math.max(1, f.speed) / s.speed, 0.25);
    return { score, win: score >= 1, fleet: f };
  },
  invade(id) {
    const st = this.star(id), s = STARS[id];
    if (!st.explored || st.owned || !this.interVisible('military')) return null;
    const odds = this.invadeOdds(id);
    if (!odds.fleet.ships) return null;
    const lost = {};
    let total = 0;
    if (odds.win) {
      const frac = clamp(s.power / Math.max(1, odds.fleet.defense * 3), 0.05, 0.6);
      for (const c of SHIP_ORDER) {
        const k = Math.round(G.inter.active[c] * frac);
        if (k) { lost[c] = k; G.inter.ships[c] -= k; G.inter.active[c] -= k; total += k; }
      }
      st.owned = true;
      G.inter.opinionDelta[s.faction] = (G.inter.opinionDelta[s.faction] || 0) - 10;
      G.stats.invasions++; G.life.invasions++;
    } else {
      for (const c of SHIP_ORDER) {
        const k = G.inter.active[c];
        if (k) { lost[c] = k; G.inter.ships[c] -= k; G.inter.active[c] = 0; total += k; }
      }
    }
    G.stats.shipsLost += total; G.life.shipsLost += total;
    this.recompute();
    Bus.emit('invade', { star: id, ok: odds.win, lost });
    this.checkProgress();
    return { ok: odds.win, lost };
  },
  opinion(f) {
    let o = G.inter.opinionDelta[f] || 0;
    for (const u in G.prestige.upgrades) if (UPGRADES[u] && UPGRADES[u].faction === f) o += UPGRADES[u].op;
    return o;
  },
  absorbCost(id) { return this.scaleCost(this.travelCost(id), 2); },
  canAbsorb(id) { const st = this.star(id); return st.explored && !st.owned && this.opinion(STARS[id].faction) >= ABSORB_OPINION; },
  absorb(id) {
    if (!this.canAbsorb(id)) return false;
    const cost = this.absorbCost(id);
    if (!this.canAfford(cost)) return this._deny('absorb', id, cost);
    this.pay(cost);
    this.star(id).owned = true;
    G.inter.opinionDelta[STARS[id].faction] = (G.inter.opinionDelta[STARS[id].faction] || 0) - 5;
    G.stats.absorptions++; G.life.absorptions++;
    this.recompute();
    Bus.emit('absorb', { star: id });
    this.checkProgress();
    return true;
  },
  starsOwned() { let n = 0; for (const k in G.inter.stars) if (G.inter.stars[k].owned) n++; return n; },
  starBonus(r) { return this._starBonus[r] || 1; },

  // ---------- prestige (Ascension)
  dmBreakdown() {
    const mons = this.monumentsActive() * 3;
    const spheres = G.dyson.spheres > 0 ? 12 + 6 * (G.dyson.spheres - 1) : 0;
    const swarms = Math.floor((Math.sqrt(8 * G.dyson.swarms + 1) - 1) / 2);
    let rep = 0;
    for (const t of TECH_ORDER) if (TECHS[t].repeat) rep += this.techLevel(t);
    const research = Math.floor(rep / 10);
    const achievements = Math.max(0, this.achRank() - G.prestige.achRankAtRebirth);
    const stars = this.starsOwned() * 2;
    return { monuments: mons, spheres, swarms, research, achievements, stars, total: mons + spheres + swarms + research + achievements + stars };
  },
  canRebirth() { return G.dyson.spheres >= 1; },
  rebirth() {
    if (!this.canRebirth()) return false;
    const dm = this.dmBreakdown().total;
    const P = G.prestige;
    P.dm += dm; P.dmTotal += dm; P.rebirths++;
    P.achRankAtRebirth = this.achRank();
    Object.assign(G, makeRunState());
    this.applyStartBonuses();
    this.recompute();
    this.checkProgress(true);
    Bus.emit('rebirth', { dm });
    Bus.emit('load', { fromSave: false, reset: true, rebirth: true });
    this.save();
    return dm;
  },
  applyStartBonuses() {
    const up = G.prestige.upgrades;
    if (up.headStart) for (const r of RES) if (!RES_INFO[r].noStore) G.store[r] = Math.max(G.store[r], 6);
    if (up.endowment) G.count.lab1 = Math.max(G.count.lab1, 20);
  },
  upgradeVisible(id) { const u = UPGRADES[id]; return !!u && (this.tabVisible('stargaze')); },
  buyUpgrade(id) {
    const u = UPGRADES[id], P = G.prestige;
    if (!u || P.upgrades[id]) return false;
    if (P.dm < u.cost) { Bus.emit('denied', { kind: 'upgrade', id, missing: { darkMatter: u.cost - P.dm } }); return false; }
    P.dm -= u.cost;
    P.upgrades[id] = true;
    this.recompute();
    Bus.emit('upgrade', { id });
    return true;
  },
  respecsLeft() { const P = G.prestige; return FREE_RESPECS + Math.floor(P.rebirths / 3) - P.respecsUsed; },
  respec() {
    const P = G.prestige;
    if (this.respecsLeft() <= 0 || !Object.keys(P.upgrades).length) return false;
    const hadHeadStart = !!P.upgrades.headStart;
    for (const u in P.upgrades) P.dm += UPGRADES[u].cost;
    P.upgrades = {};
    P.respecsUsed++;
    for (const id of BUILDING_ORDER) if (BUILDINGS[id].unlock && BUILDINGS[id].unlock.startsWith('up:')) G.count[id] = 0;
    if (hadHeadStart) for (const r of RES) G.store[r] = Math.max(0, G.store[r] - 6);
    this.recompute();
    for (const r of RES) G.res[r] = Math.min(G.res[r], G.cap[r]);
    Bus.emit('respec', {});
    Bus.emit('load', { fromSave: false, respec: true });
    return true;
  },

  // ---------- achievements
  achValue(a) {
    if (a.kind === 'res') return G.life.produced[a.key] || 0;
    if (a.kind === 'build') return G.count[a.key] || 0;
    switch (a.key) {
      case 'places': return this.placesExplored();
      case 'monuments': return this.monumentsActive();
      case 'segments': return G.life.segments;
      case 'rings': return G.life.rings;
      case 'swarms': return G.life.swarms;
      case 'spheres': return G.life.spheres;
      case 'stars': return this.starsOwned();
      case 'ships': return G.life.ships;
      case 'research': return G.life.research;
      case 'clicks': return G.life.clicks;
      case 'rebirths': return G.prestige.rebirths;
    }
    return 0;
  },
  achPoints() { let p = 0; for (const k in G.ach) p += G.ach[k]; return p; },
  achRank() { return 1 + Math.floor(this.achPoints() / ACH_POINTS_PER_RANK); },
  checkAchievements(silent = false) {
    const rank0 = this.achRank();
    for (const id of ACH_ORDER) {
      const a = ACHIEVEMENTS[id], v = this.achValue(a);
      let t = 0;
      while (t < a.tiers.length && v >= a.tiers[t]) t++;
      if (t > (G.ach[id] || 0)) {
        G.ach[id] = t;
        if (!silent && !this.silent) Bus.emit('achievement', { id, tier: t, name: a.name });
      }
    }
    const rank1 = this.achRank();
    if (rank1 > rank0 && !silent && !this.silent) Bus.emit('rank', { rank: rank1 });
  },

  // ---------- production
  energyUseMul() { return 1 - 0.01 * Math.min(this.techLevel('effEnergy'), this.techMax('effEnergy')); },
  mult(id) {
    const b = BUILDINGS[id], up = G.prestige.upgrades;
    let m = 1;
    const mining = b.cat === 'earth' || b.cat === 'space';
    if (mining && b.tier === 1 && this.techLevel('tooling')) m *= 2;
    if (id === 'engine' && this.techLevel('turbo')) m *= 2;
    if (id === 'solar') { if (this.techLevel('thinfilm')) m *= 2; if (G.places.mercury === true) m *= PLACES.mercury.bonus.solar; }
    if (id === 'chem' && up.refinery) m *= 2;
    for (const p of ['uranus', 'neptune']) if (G.places[p] === true && PLACES[p].bonus[b.res]) m *= PLACES[p].bonus[b.res];
    if (mining) m *= this.starBonus(b.res);
    if (b.res === 'science') m *= 1 + 0.02 * this.techLevel('effSci');
    else if (b.res !== 'energy') m *= 1 + 0.01 * this.techLevel('effRes');
    if (up.dmBoost) m *= 1 + 0.01 * G.prestige.dm;
    return m;
  },
  recompute() {
    // caps
    for (const r of RES) {
      const info = RES_INFO[r];
      G.cap[r] = info.noStore ? info.baseCap : info.baseCap * Math.pow(2, G.store[r]);
    }
    const battMul = 1 + 0.01 * this.techLevel('effBattery');
    for (const id of CAP_BUILDINGS) {
      const n = G.count[id];
      if (!n) continue;
      const add = BUILDINGS[id].capAdd;
      for (const r in add) G.cap[r] += add[r] * n * (r === 'energy' ? battMul : 1);
    }
    // star bonuses
    this._starBonus = {};
    for (const k in G.inter.stars) {
      if (!G.inter.stars[k].owned || !STARS[k]) continue;
      for (const r of STARS[k].res) this._starBonus[r] = (this._starBonus[r] || 1) + STAR_BONUS;
    }
    for (const id of PRODUCERS) this._mult[id] = this.mult(id);
    // production with input starvation (fixed-point, demand at full efficiency)
    const eUse = this.energyUseMul();
    const eff = G.eff;
    const demand = zeroRes();
    for (const id of PRODUCERS) {
      eff[id] = 1;
      const n = this.isActive(id) ? G.count[id] : 0;
      if (!n) continue;
      const u = BUILDINGS[id].use;
      for (const r in u) demand[r] += u[r] * n * (r === 'energy' ? eUse : 1);
    }
    const dysonE = this.dysonEnergy() * (G.prestige.upgrades.dmBoost ? 1 + 0.01 * G.prestige.dm : 1);
    const P = G.prod, U = G.use;
    let avail = {};
    for (let iter = 0; iter < 5; iter++) {
      for (const r of RES) { P[r] = 0; U[r] = 0; }
      for (const id of PRODUCERS) {
        const n = this.isActive(id) ? G.count[id] : 0;
        if (!n) continue;
        const b = BUILDINGS[id], f = eff[id], m = this._mult[id];
        for (const r in b.prod) P[r] += b.prod[r] * n * m * f;
        for (const r in b.use) U[r] += b.use[r] * n * f * (r === 'energy' ? eUse : 1);
      }
      P.energy += dysonE;
      avail = {};
      for (const r of RES) avail[r] = (demand[r] > 0 && G.res[r] <= 1e-6 && P[r] < demand[r]) ? clamp(P[r] / demand[r], 0, 1) : 1;
      let changed = false;
      for (const id of PRODUCERS) {
        const u = BUILDINGS[id].use;
        let e = 1;
        for (const r in u) e = Math.min(e, avail[r]);
        if (Math.abs(e - eff[id]) > 1e-7) { eff[id] = e; changed = true; }
      }
      if (!changed) break;
    }
    G.efficiency = avail.energy ?? 1;
    for (const r of RES) G.rate[r] = P[r] - U[r];
  },

  tick(dt) {
    if (!(dt > 0)) return;
    G.time += dt;
    G.stats.playTime += dt; G.life.playTime += dt;
    this.recompute();
    for (const r of RES) {
      G.res[r] = clamp(G.res[r] + G.rate[r] * dt, 0, G.cap[r]);
      if (G.prod[r] > 0) { const p = G.prod[r] * dt; G.stats.produced[r] += p; G.life.produced[r] += p; }
    }
    this._acc += dt;
    if (this._acc >= 0.25) { this._acc = 0; this.checkProgress(); }
    this._acc1 += dt;
    if (this._acc1 >= 1) {
      this._acc1 = 0;
      this.checkAchievements();
      if (G.emcAuto && G.prestige.upgrades.autoSynth) this.emc(G.emcAuto, Infinity, true);
      for (const p in G.places) if (G.places[p] === 'enroute' && G.time - (G.launchTime[p] || 0) > 45) this.arrive(p);
    }
  },

  // ---------- progress, unlocks, objectives
  checkUnlocks(silent) {
    const quiet = silent || this.silent;
    const test = (key, cond, kind, id, name) => {
      if (G.seen[key] || !cond) return;
      G.seen[key] = true;
      if (!quiet) Bus.emit('unlock', { kind, id, name });
    };
    for (const r of RES) test('r:' + r, this.req(RES_UNLOCK[r]), 'resource', r, RES_INFO[r].name);
    for (const id of BUILDING_ORDER) test('b:' + id, this._buildingReq(id), 'building', id, BUILDINGS[id].name);
    for (const t of TAB_IDS) test('tab:' + t, TAB_UNLOCK[t](), 'tab', t, t);
    for (const p of PLACE_ORDER) test('p:' + p, this.techLevel('rocketry') > 0 && PLACES[p].req.every((q) => G.places[q] === true), 'place', p, PLACES[p].name);
  },
  checkProgress(silent = false) {
    const quiet = silent || this.silent;
    this.checkUnlocks(quiet);
    while (G.goalIndex < GOALS.length && GOALS[G.goalIndex].done()) {
      const g = GOALS[G.goalIndex];
      G.goalIndex++;
      if (!quiet) Bus.emit('goal', { index: G.goalIndex - 1, text: g.text, next: GOALS[G.goalIndex] ? GOALS[G.goalIndex].text : null });
    }
  },
  goal() {
    const g = GOALS[G.goalIndex];
    if (!g) return { done: true, text: 'All objectives complete - keep ascending!', progress: 1, index: GOALS.length, total: GOALS.length };
    return { done: false, text: g.text, progress: g.prog ? clamp(g.prog(), 0, 1) : 0, index: G.goalIndex, total: GOALS.length };
  },

  // ---------- save / load / export
  serialize() {
    const places = {};
    for (const p in G.places) places[p] = G.places[p] === 'enroute' ? true : G.places[p];
    return {
      v: 2, savedAt: Date.now(), company: G.company,
      res: G.res, store: G.store, count: G.count, off: G.off, famOff: G.famOff, tech: G.tech,
      places, rocket: G.rocket, monuments: G.monuments, helios: G.helios, emcAuto: G.emcAuto,
      dyson: G.dyson, inter: G.inter, goalIndex: G.goalIndex, seen: G.seen, time: G.time, victory: G.victory,
      stats: G.stats, life: G.life, prestige: G.prestige, ach: G.ach,
    };
  },
  deserialize(d) {
    if (!d || d.v !== 2) return false;
    const fresh = makeFullState();
    const num = (v, def = 0) => (typeof v === 'number' && isFinite(v) ? v : def);
    const mergeNum = (dst, src) => { if (src && typeof src === 'object') for (const k in dst) if (k in src) dst[k] = typeof dst[k] === 'object' && dst[k] ? (mergeNum(dst[k], src[k]), dst[k]) : num(src[k], dst[k]); };
    Object.assign(G, fresh);
    G.company = typeof d.company === 'string' ? d.company.slice(0, 40) : G.company;
    if (G.company === 'Orbital Foundry') G.company = 'Space Foundry';
    mergeNum(G.res, d.res); mergeNum(G.store, d.store); mergeNum(G.count, d.count);
    for (const id in G.count) G.count[id] = Math.max(0, Math.min(Math.floor(G.count[id]), this.maxOf(id)));
    for (const k in d.off || {}) if (BUILDINGS[k]) G.off[k] = !!d.off[k];
    for (const k in d.famOff || {}) if (FAMILIES[k]) G.famOff[k] = !!d.famOff[k];
    for (const t in d.tech || {}) if (TECHS[t]) G.tech[t] = Math.max(0, Math.floor(num(d.tech[t])));
    for (const p in d.places || {}) if (PLACES[p] && d.places[p]) G.places[p] = true;
    G.rocket = num(d.rocket) > 0 ? 1 : 0;
    for (const m in d.monuments || {}) if (MONUMENTS[m]) G.monuments[m] = clamp(Math.floor(num(d.monuments[m])), 0, 2);
    for (const h in d.helios || {}) if (HELIOS[h]) G.helios[h] = !!d.helios[h];
    G.emcAuto = RES_INFO[d.emcAuto] ? d.emcAuto : null;
    mergeNum(G.dyson, d.dyson);
    if (d.inter) {
      mergeNum(G.inter.comms, d.inter.comms); mergeNum(G.inter.parts, d.inter.parts);
      G.inter.starship = !!d.inter.starship;
      mergeNum(G.inter.ships, d.inter.ships); mergeNum(G.inter.active, d.inter.active);
      for (const s in d.inter.stars || {}) if (STARS[s]) { const o = d.inter.stars[s]; G.inter.stars[s] = { explored: !!o.explored, spied: !!o.spied, owned: !!o.owned }; }
      for (const f in d.inter.opinionDelta || {}) if (FACTIONS[f]) G.inter.opinionDelta[f] = num(d.inter.opinionDelta[f]);
    }
    G.goalIndex = Math.floor(num(d.goalIndex));
    Object.assign(G.seen, d.seen || {});
    G.time = num(d.time); G.victory = !!d.victory;
    mergeNum(G.stats, d.stats); mergeNum(G.life, d.life);
    if (d.prestige) {
      const P = G.prestige, s = d.prestige;
      P.dm = num(s.dm); P.dmTotal = num(s.dmTotal); P.rebirths = Math.floor(num(s.rebirths));
      P.respecsUsed = Math.floor(num(s.respecsUsed)); P.achRankAtRebirth = Math.max(1, Math.floor(num(s.achRankAtRebirth, 1)));
      for (const u in s.upgrades || {}) if (UPGRADES[u] && s.upgrades[u]) P.upgrades[u] = true;
    }
    for (const a in d.ach || {}) if (ACHIEVEMENTS[a]) G.ach[a] = clamp(Math.floor(num(d.ach[a])), 0, 5);
    this.recompute();
    for (const r of RES) G.res[r] = clamp(G.res[r], 0, G.cap[r]);
    this.checkProgress(true);
    this.checkAchievements(true);
    return true;
  },
  save() {
    // demos, tests and ?nosave never touch the player's real save (rebirth/import call save())
    if (IS_TEST || QS.has('demo') || QS.has('nosave')) return false;
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(this.serialize()));
      Bus.emit('saved', {});
      return true;
    } catch (e) { return false; }
  },
  /** loads the save into G (does NOT emit 'load'; main does). Returns {away, gained} or null */
  load() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); } catch (e) { d = null; }
    if (!this.deserialize(d)) return null;
    const away = clamp((Date.now() - (d.savedAt || Date.now())) / 1000, 0, 4 * 3600);
    const before = { ...G.res };
    if (away > 5) {
      this.silent = true;
      let left = away;
      while (left > 0) { const s = Math.min(2, left); this.tick(s); left -= s; }
      this.silent = false;
    }
    const gained = {};
    for (const r of RES) gained[r] = G.res[r] - before[r];
    return { away, gained };
  },
  exportSave() {
    const json = JSON.stringify(this.serialize());
    return btoa(unescape(encodeURIComponent(json)));
  },
  importSave(str) {
    let d = null;
    try { d = JSON.parse(decodeURIComponent(escape(atob(String(str).trim())))); } catch (e) { d = null; }
    if (!d || d.v !== 2) return false;
    if (!this.deserialize(d)) return false;
    this.save();
    Bus.emit('load', { fromSave: true, imported: true });
    return true;
  },
  /** wipe ALL progress (prestige included); settings are kept */
  reset() {
    try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ }
    Object.assign(G, makeFullState());
    this.recompute();
    this.checkProgress(true);
    Bus.emit('load', { fromSave: false, reset: true });
  },
  setCompany(name) { G.company = String(name || '').trim().slice(0, 40) || 'Space Foundry'; Bus.emit('company', { name: G.company }); },
};

// ===== 10_world (part) =====
// =====================================================================
// ORBITAL FOUNDRY v2 - 10_world.js  (owner: world builder)
// Renderer + bloom, camera/controls (presets, flights, follow, shake), lights, space backdrop,
// low-poly Earth (continents + biomes: deserts, forests, volcanoes, coasts, satellite orbit rings),
// atmosphere, clouds, Moon, Sun, the whole solar system (planets orbit the Sun on a tilted ecliptic
// that contains Earth), asteroid + Kuiper belts (instanced), Relic Station, Helios Command,
// discovery (dim + "?" beacon until explored), galaxy mode (separate scene + bloom), spot allocation.
// Debug URL params: ?lon=<deg> (longitude facing the opening camera), ?nospin, ?noclouds
// Debug: OF.World.stats() -> draw calls / triangles of one full frame, OF.World.info (build numbers),
//        OF.World.reveal(name) (play the discovery animation), OF.World.views (setView names).
// =====================================================================
const World = (() => {
  const V3 = THREE.Vector3;
  const DEG = Math.PI / 180;
  const W = {
    earthRadius: 10, landHeight: 0.32, moonRadius: 2.6, sunRadius: 10,
    spin: !QS.has('nospin'), spinSpeed: 0.022,
    sunDirection: new V3(-0.55, 0.45, 0.7).normalize(),
    info: {}, mode: 'system', bodies: {}, bodyRadius: {}, stationSlots: [], heliosSlots: [],
  };
  const R = W.earthRadius;
  const SUN_DIST = 160, MOON_DIST = 32, MOON_PERIOD = 110, MOON_INC = 14 * DEG, MOON_A0 = -38 * DEG;
  const FOV = 42;
  const BASE_LL = [39.5, -101.5], PAD_LL = [34.5, -85];
  const OPEN_DIR = new V3(0, 0.19, 1).normalize();
  const START_LON = QS.has('lon') ? (parseFloat(QS.get('lon')) || 0) : -42;
  // solar system layout: orbit radius around the Sun, angular speed (rad/s), start phase, body radius
  const ORB = {
    helios:    { r: 30,  w: 0.018,  p: 0.9,  R: 3.2 },
    mercury:   { r: 60,  w: 0.011,  p: 2.3,  R: 2.2 },
    venus:     { r: 105, w: 0.0075, p: -0.85, R: 4.0 },
    mars:      { r: 230, w: 0.0042, p: 0.55, R: 3.1 },
    asteroids: { r: 300, w: 0.0030, p: 1.75, R: 9 },
    station:   { r: 296, w: 0.0030, p: 1.48, R: 7 },
    jupiter:   { r: 400, w: 0.0021, p: -0.75, R: 11.5 },
    saturn:    { r: 490, w: 0.0016, p: 2.6,  R: 9 },
    uranus:    { r: 570, w: 0.0012, p: -2.1, R: 6.2 },
    neptune:   { r: 640, w: 0.0010, p: 1.05, R: 6 },
    pluto:     { r: 700, w: 0.0008, p: -1.45, R: 1.6 },
    kuiper:    { r: 810, w: 0.0007, p: 2.15, R: 10 },
  };
  const SYS_BODIES = Object.keys(ORB);
  const VIEWS = ['earth', 'system', 'moon', 'sun', 'base', 'galaxy'].concat(SYS_BODIES);

  // ------------------------------------------------------------ deterministic hashing / noise
  function hr(a, b = 0) {
    let h = Math.imul((a | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(((b | 0) + 0x632be5ab) | 0, 0xc2b2ae35);
    h ^= h >>> 16; h = Math.imul(h, 0x7feb352d); h ^= h >>> 15; h = Math.imul(h, 0x846ca68b); h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  const hash3 = (x, y, z) => hr(Math.imul(x, 73856093) ^ Math.imul(y, 19349663), z);
  function vnoise(x, y, z) {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const xf = x - xi, yf = y - yi, zf = z - zi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
    const c = (dx, dy, dz) => hash3(xi + dx, yi + dy, zi + dz);
    return lerp(lerp(lerp(c(0, 0, 0), c(1, 0, 0), u), lerp(c(0, 1, 0), c(1, 1, 0), u), v),
      lerp(lerp(c(0, 0, 1), c(1, 0, 1), u), lerp(c(0, 1, 1), c(1, 1, 1), u), v), w);
  }
  const fbm = (p, f, o = 0) => vnoise(p.x * f + o, p.y * f, p.z * f) * 0.65 + vnoise(p.x * f * 2.13 + 7.3 + o, p.y * f * 2.13, p.z * f * 2.13) * 0.35;

  function llDir(lat, lon, out = new V3()) {
    const la = lat * DEG, lo = lon * DEG;
    return out.set(Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo));
  }
  const dirLat = (d) => Math.asin(clamp(d.y, -1, 1)) / DEG;
  const dirLon = (d) => Math.atan2(d.x, d.z) / DEG;
  const wrapLon = (lo) => ((((lo + 180) % 360) + 360) % 360) - 180;
  function jitterDir(d, id, salt, amt) {
    const t = new V3(hr(id, salt) * 2 - 1, hr(id, salt + 1) * 2 - 1, hr(id, salt + 2) * 2 - 1);
    t.addScaledVector(d, -t.dot(d));
    return d.addScaledVector(t, amt).normalize();
  }

  // ------------------------------------------------------------ geography (rough real outlines, [lon,lat,...])
  const POLY_SRC = [
    // North America + Central America
    [-166, 68.8, -163, 70.3, -156, 71.4, -148, 70.4, -141, 69.7, -134, 69.4, -128, 70.2, -120, 69.4, -115, 68.8, -108, 68.2, -101, 67.8, -96, 68.5, -94, 66, -93.5, 62, -94.6, 59, -92.5, 57, -88, 56, -84.5, 55.2, -82.3, 52.8, -80, 51.5, -79.2, 54.6, -77.4, 56.5, -78.2, 58.7, -77.5, 61.5, -73, 62.3, -70, 61, -69.5, 59, -65.5, 60.2, -64.3, 58.5, -61.5, 56, -58, 54.3, -56, 52.2, -57.2, 51.4, -60, 50.2, -64.5, 50.2, -66.5, 49.3, -64.3, 48.9, -65, 47.8, -64.6, 46.3, -61, 45.6, -63.5, 44.5, -65.8, 43.7, -66.9, 44.9, -70.2, 43.7, -70.6, 42.6, -70, 41.8, -71.5, 41.4, -74, 40.6, -74.1, 39.5, -75.3, 38.6, -76, 37, -75.6, 35.6, -76.6, 34.7, -78.5, 33.8, -80.4, 32.4, -81.4, 30.6, -80.6, 28.5, -80, 26.5, -80.4, 25.2, -81.2, 25.4, -81.8, 26.5, -82.6, 27.8, -82.8, 29.2, -84, 30.1, -85.4, 29.7, -86.6, 30.4, -88.5, 30.4, -89.4, 30.1, -89.2, 29.1, -90.5, 29.1, -92.2, 29.6, -94, 29.6, -95.1, 29.1, -96.8, 28.1, -97.4, 26.5, -97.6, 24.5, -97.6, 22.2, -97.2, 20.6, -96.3, 19.2, -95, 18.5, -94.4, 18.2, -92.5, 18.6, -91.3, 18.6, -90.5, 19.9, -90.4, 21.1, -88.5, 21.5, -87, 21.5, -86.9, 20.1, -87.5, 18.6, -88.2, 17.5, -88.3, 16.1, -86.5, 15.8, -84.3, 15.9, -83.2, 15.1, -83.4, 13.2, -83.6, 11.4, -83.1, 10.2, -82, 9.1, -80.9, 8.9, -79.6, 9.6, -78.4, 9.4, -77.4, 8.7, -77.2, 7.8, -78, 7.2, -79.9, 7.4, -80.4, 7.3, -81.5, 7.8, -83.4, 8.4, -85.2, 9.9, -85.7, 11.1, -87.5, 13, -89.3, 13.4, -91.4, 13.9, -92.4, 14.6, -93.9, 15.9, -95.3, 16.1, -96.6, 15.7, -98.6, 16.4, -101.6, 17.6, -103.5, 18.3, -105.3, 20.3, -105.6, 21.9, -105.7, 23.2, -106.9, 24.2, -108.3, 25.3, -109.4, 26.3, -110.6, 27.9, -112, 29.1, -113.1, 30.8, -114.6, 31.6, -114.8, 30.9, -114.2, 29.8, -113.1, 28.6, -112.3, 27.3, -111.4, 25.9, -110.5, 24.2, -109.9, 23, -110.3, 23.6, -111.5, 24.8, -112.2, 26.1, -114.2, 27.7, -114.4, 28.7, -115.7, 30.1, -116.6, 31.6, -117.2, 32.7, -118.4, 33.9, -120.6, 34.6, -121.8, 36.5, -122.5, 37.6, -123.7, 38.9, -124.3, 40.4, -124.2, 42, -124.5, 43.5, -124, 46.2, -124.7, 48.3, -123.4, 48.7, -122.8, 49.1, -124.8, 49.5, -127.6, 50.7, -128.2, 52.2, -130, 54.4, -131.9, 56.3, -134.2, 58, -136.6, 58.4, -138.6, 59.2, -141.4, 59.9, -144.5, 60.1, -146.8, 60.7, -149.5, 59.9, -151.7, 59.1, -151.6, 60.7, -153.5, 59.3, -154.6, 57.9, -156.5, 56.9, -158.8, 55.8, -161.8, 55.1, -164.6, 54.4, -162, 55.8, -159.6, 56.8, -157.5, 58.3, -158.6, 58.8, -161.9, 58.6, -162.3, 60, -164.6, 60.8, -165.4, 62.4, -164.6, 63.2, -161, 63.5, -160.8, 64.7, -163.5, 64.5, -166.3, 64.6, -168.1, 65.6, -164.5, 66.5, -163.7, 67.1, -165.4, 68.1],
    // South America
    [-77.4, 8.6, -76.2, 9.4, -75.6, 10.6, -74.2, 11.3, -72.5, 11.9, -71.4, 12.4, -70.2, 11.6, -68.3, 10.9, -66.2, 10.6, -64.3, 10.6, -61.9, 10.7, -61, 10.1, -60, 8.5, -59, 8, -57.6, 6.7, -55.6, 5.9, -53.9, 5.8, -52.1, 4.8, -51.3, 4.2, -50.5, 1.9, -50, 0.6, -48.6, -0.9, -47, -0.8, -44.8, -1.6, -43, -2.4, -40, -2.9, -38.2, -3.9, -37, -4.9, -35.4, -5.3, -34.9, -7.4, -35.1, -9, -36.6, -10.6, -37.9, -12.4, -38.9, -13.6, -39, -15.6, -39.2, -17.6, -39.7, -19.5, -40.8, -21.9, -41.8, -22.9, -43.5, -23.1, -45.3, -23.8, -47, -24.8, -48.4, -26, -48.7, -28.3, -49.7, -29.6, -50.7, -31.1, -52.1, -32.4, -53.4, -33.8, -54.9, -34.9, -56.9, -34.6, -58.3, -34.1, -57.2, -35.6, -57.5, -36.9, -58.6, -38.4, -61.4, -38.9, -62.3, -40.1, -62.9, -41, -65, -41.2, -63.8, -42.5, -65.2, -43.3, -65.4, -45, -67.5, -46.4, -66.4, -47.5, -67.8, -48.9, -68.9, -50.7, -68.3, -52.3, -67, -54.6, -68.6, -55.3, -70.8, -55, -72.8, -53.6, -74.6, -52, -75.4, -48.9, -74.4, -46.2, -73.6, -43.6, -73.6, -41.4, -73.7, -39.3, -73.4, -37.3, -72.2, -35, -71.6, -33, -71.4, -30.1, -71.3, -27.5, -70.6, -25.2, -70.3, -22.4, -70.2, -19.7, -70.3, -18.3, -71.8, -17.3, -74.4, -15.7, -76.2, -13.9, -77.3, -12, -78.6, -9.6, -79.6, -7.7, -81.1, -6, -80.9, -4.3, -80.3, -3.4, -79.9, -2.2, -80.9, -1, -80, 0.9, -78.9, 1.5, -78.6, 2.7, -77.5, 3.8, -77.4, 5.6, -77.9, 7],
    // Europe (to the Urals / Caspian / Black Sea)
    [-9.4, 43, -8.3, 43.7, -4.5, 43.4, -1.8, 43.4, -1.2, 44.7, -1.2, 46.2, -2.2, 47.2, -4.4, 47.9, -4.7, 48.5, -3, 48.8, -1.6, 48.7, -1.3, 49.7, 0.2, 49.6, 1.6, 50.2, 1.6, 50.9, 3.4, 51.4, 4.3, 52.2, 4.8, 53, 6.9, 53.5, 8.5, 53.6, 8.6, 54.9, 8.1, 55.6, 8.2, 56.8, 9.5, 57.1, 10.6, 57.7, 10.4, 56.5, 10.9, 56.4, 10.2, 55, 11, 54, 12.8, 54.4, 14.4, 54, 16.8, 54.6, 18.6, 54.7, 19.9, 54.6, 21.2, 55.2, 21, 56.7, 21.6, 57.4, 22.6, 57.7, 24.2, 57.2, 24.4, 58.4, 23.5, 59.2, 26, 59.6, 28, 59.5, 30.2, 59.9, 29, 60.2, 26.5, 60.5, 22.9, 59.9, 21.4, 60.7, 21.5, 61.7, 21.3, 62.7, 22.2, 63.4, 24.6, 64.6, 25.4, 65, 24.2, 65.8, 22.1, 65.6, 21.2, 64.8, 20.3, 63.8, 18.9, 63, 17.7, 62.4, 17.2, 61.3, 17.3, 60.6, 18.8, 60.1, 18.4, 59.3, 16.8, 58.6, 16.5, 57.2, 15.9, 56.1, 14.2, 55.4, 12.9, 55.6, 12.6, 56.5, 11.9, 57.6, 11.2, 58.9, 10.4, 59.2, 9.6, 59, 8.2, 58.1, 6.6, 58.1, 5.5, 58.8, 5.1, 60.2, 5, 61.6, 5.6, 62.4, 7.5, 63.1, 9.6, 63.8, 11, 64.8, 12.6, 66, 14.5, 67.6, 15.9, 68.4, 17, 69, 18.9, 69.8, 21.4, 70.2, 23.6, 70.6, 25.8, 71.1, 28.2, 71, 31.1, 70.4, 33.1, 69.4, 36.5, 69.1, 40.3, 67.9, 41.1, 66.8, 38, 66.1, 34.9, 66.3, 34.6, 64.6, 37.4, 63.9, 40, 64.6, 42.1, 66.4, 44.2, 66, 44, 67.8, 43.6, 68.6, 46.3, 68.2, 49, 67.7, 53.7, 68.9, 57.6, 68.5, 60, 69, 64.5, 69.4, 66, 69.6, 64, 67.5, 60, 63, 60, 56, 57, 51, 53.2, 46.7, 51.2, 47.1, 49.3, 46.4, 47.3, 45.5, 47.6, 43.4, 48.6, 41.8, 47.5, 41.5, 44, 41.5, 41.6, 41.6, 40.3, 43.1, 38.9, 44.2, 37.7, 44.9, 36.5, 45.3, 35.4, 45, 33.5, 44.5, 32.5, 45.4, 33.6, 46.1, 31.9, 46.6, 30.8, 46.5, 29.7, 45.2, 28.6, 43.7, 28, 42.7, 28.1, 41.6, 29, 41.2, 28, 41, 26.6, 40.6, 26, 40.8, 24.5, 40.9, 23.5, 40.3, 22.6, 40.5, 22.9, 39.4, 23, 38.2, 24, 38, 23.2, 37.4, 22.7, 36.5, 21.7, 36.8, 21.6, 37.7, 21.1, 38.3, 20.5, 39.4, 19.4, 40.4, 19.5, 41.8, 18.5, 42.5, 16, 43.5, 15, 44.6, 13.6, 45.6, 12.4, 45.4, 12.3, 44.3, 13.6, 43.5, 14.7, 42.1, 16.2, 41.9, 18, 40.6, 18.5, 40.1, 17.2, 40.5, 16.5, 39.6, 17.1, 39, 16.1, 38, 15.6, 38.2, 15.8, 39.6, 14.9, 40.3, 14, 40.8, 12.6, 41.5, 11.2, 42.4, 10.5, 43.4, 9.7, 44.1, 8.6, 44.3, 7.5, 43.8, 6.6, 43.1, 5, 43.4, 3.9, 43.5, 3.1, 42.4, 3.2, 41.9, 2, 41.2, 0.8, 40.8, -0.3, 39.5, 0.2, 38.8, -0.6, 37.6, -2.1, 36.7, -4.4, 36.7, -5.6, 36, -6.4, 36.8, -7.4, 37.2, -8.9, 37, -8.8, 38.5, -9.5, 38.8, -8.9, 40.2, -8.8, 41.9],
    // Asia (Anatolia, Middle East rim, India, SE Asia, China, Siberia)
    [66, 69.6, 64, 67.5, 60, 63, 60, 56, 57, 51, 53.2, 46.7, 53.1, 45.4, 51.3, 45.3, 50.3, 44.5, 51.3, 43.2, 52.4, 42.8, 52.7, 41.8, 53, 40.5, 53.9, 38.9, 53.9, 37, 50, 37.3, 49, 38.5, 49.5, 40.6, 48.6, 41.8, 47.5, 41.5, 44, 41.5, 41.6, 41.6, 40.2, 41, 38, 41, 36, 41.7, 34.5, 42, 33, 41.9, 31.3, 41.2, 29.1, 41, 28, 40.4, 26.4, 40.1, 26.7, 39, 26.3, 38.3, 27.3, 37.4, 28, 36.7, 29.6, 36.2, 30.6, 36.7, 32.5, 36.1, 34.6, 36.8, 36.2, 36.6, 35.9, 35.4, 35.6, 34.3, 35.1, 33, 34.6, 31.6, 34.2, 31.3, 32.3, 31.2, 32.6, 29.9, 33.4, 28.4, 34.3, 27.8, 34.9, 29.5, 36.5, 30, 40, 31, 44, 30, 47.9, 30, 49.5, 30, 50.3, 29.2, 51.3, 27.9, 52.6, 27.4, 54.5, 26.6, 56.3, 27.2, 57.3, 25.8, 59.5, 25.4, 61.6, 25.2, 64.5, 25.2, 66.6, 25.4, 67.4, 24, 68.6, 23.4, 69.5, 22.5, 70.4, 20.9, 72.7, 21.2, 72.9, 19, 73.4, 16.5, 74.4, 14.2, 75, 12.5, 75.9, 11, 76.5, 9, 77.5, 8.1, 78.2, 8.9, 79.3, 10.3, 79.9, 11.8, 80.3, 13.5, 80.2, 15.5, 81.3, 16.4, 82.4, 17, 84.1, 18.3, 85.4, 19.5, 86.9, 20.7, 87.4, 21.6, 88.6, 21.7, 89.8, 22, 90.6, 22.6, 91.8, 22.3, 92.3, 20.8, 93.5, 19.4, 94.3, 18, 94.4, 16.1, 95.4, 15.8, 96.9, 16.6, 97.7, 16.4, 97.8, 14.8, 98.5, 12.9, 98.5, 10.6, 98.3, 8.7, 98.5, 7.8, 100.1, 6.5, 100.4, 5.2, 101.3, 2.9, 103.3, 1.5, 104.2, 1.4, 103.5, 4.2, 103.4, 5.4, 102.2, 6.2, 101, 6.9, 100.3, 8.4, 99.2, 9.4, 99.3, 10.8, 99.8, 12.3, 100.9, 13.5, 101.8, 12.7, 102.9, 11.7, 103.6, 10.5, 104.8, 10.3, 104.8, 8.7, 106.4, 9.5, 107.4, 10.5, 109.2, 11.6, 109.3, 13.4, 108.8, 15.4, 107.3, 16.8, 106.1, 18.6, 105.7, 19.4, 106.6, 20.4, 107.8, 21.5, 109, 21.6, 110, 20.9, 110.4, 21.4, 111.7, 21.6, 113.5, 22.2, 114.4, 22.6, 116.5, 23, 117.8, 24.3, 118.8, 25.4, 119.6, 26.6, 120.6, 27.9, 121.5, 29.4, 121.9, 30.8, 121.4, 31.7, 120.7, 32.6, 120.2, 34.2, 119.3, 35, 120.4, 36.1, 122.5, 36.9, 121.8, 37.5, 120.6, 37.5, 119.2, 37.2, 118.6, 38, 117.6, 38.8, 118.9, 39.2, 120.8, 40.3, 122.3, 40.5, 124.3, 39.9, 125.3, 39.5, 124.8, 38.2, 126.3, 37.5, 126.4, 35.2, 126.6, 34.4, 127.9, 34.8, 129.3, 35.3, 129.5, 36.8, 129, 38.5, 128.1, 39.7, 129.4, 40.9, 129.9, 42.2, 131.2, 42.8, 132.3, 43.3, 135.1, 43.6, 138.2, 46.8, 140.4, 48.6, 140.6, 50.5, 141.4, 52.2, 140.5, 53.4, 137.5, 54, 136.6, 54.7, 138.1, 56.3, 141.7, 58.6, 145.3, 59.4, 148.5, 59.3, 151.3, 58.9, 152.8, 59.2, 154.8, 59.3, 155.9, 57.6, 155.9, 55.4, 156.7, 51, 158.4, 52.9, 160, 54.3, 162.1, 56, 163.3, 57.8, 162.1, 58.2, 164, 59.9, 166.3, 60.4, 170.3, 60, 172.5, 61, 175.5, 62, 179.9, 62.4, 179.9, 69, 176, 69.8, 170.5, 70.1, 161, 69.6, 158, 71, 151, 71.4, 147, 72.3, 140, 72.6, 138, 71.6, 132, 71.4, 129, 72.9, 126.7, 73.5, 124, 73.7, 118, 73.6, 113.5, 73.6, 110, 74, 113, 75.6, 106, 77.3, 104.3, 77.7, 99, 76.4, 94, 76.1, 89, 75.4, 86.6, 74.7, 80.8, 73.6, 80.6, 72.4, 78, 72.4, 74.6, 72.9, 72.8, 72.2, 69.4, 72.9, 67.9, 72.2, 66.9, 70.7, 68.4, 68.2],
    // Arabia
    [34.9, 29.5, 35.8, 27.6, 37.2, 25, 38.5, 23, 39.2, 21.5, 40.5, 19.5, 41.6, 17.5, 42.7, 15.8, 43, 14, 43.4, 12.7, 44.6, 12.8, 46.5, 13.4, 48.6, 14, 50.5, 15.1, 52.2, 15.7, 53.6, 16.6, 55.2, 17.4, 56.6, 18.3, 57.8, 19.1, 58.7, 20.6, 59.8, 22.4, 58.8, 23.6, 57.2, 23.9, 56.4, 24.8, 56.4, 26.3, 55.6, 25.5, 54.3, 24.3, 52.5, 24.2, 51.6, 24.4, 51.6, 26, 50.9, 25.4, 50.2, 26.5, 49.6, 27.2, 48.6, 28.2, 48, 29.9, 47, 31.5, 43, 32.5, 38, 33, 35.5, 32.6],
    // Africa
    [-5.9, 35.8, -2.2, 35.1, 0, 35.9, 3, 36.8, 6.5, 37.1, 9.8, 37.3, 11.1, 36.9, 10.4, 36, 11.1, 35.2, 10, 34.2, 11.1, 33.3, 13.1, 32.9, 15.3, 32.3, 17.5, 31, 19.1, 30.3, 20.1, 31, 20, 32.1, 21.8, 32.9, 23.2, 32.5, 25.2, 31.6, 27.4, 31.4, 29, 30.9, 30.9, 31.5, 32.3, 31.3, 32.6, 29.9, 33.4, 28.3, 34, 26.8, 35.2, 24.6, 35.7, 23.3, 36.9, 22, 37.3, 20.8, 37.4, 18.9, 38.5, 17.9, 39.3, 15.9, 40.2, 15, 41.2, 14.3, 42.4, 13, 43.3, 11.9, 44.3, 10.5, 46, 10.7, 48, 11.2, 50.8, 11.9, 51.3, 11.3, 50.9, 10, 50.4, 8.4, 49.4, 6.8, 48.2, 4.6, 46.6, 2.8, 44.7, 1.6, 42.9, 0.2, 41.6, -1.4, 40.3, -2.6, 39.6, -4.4, 38.9, -6.2, 39.4, -8, 39.7, -10.2, 40.4, -11.8, 40.6, -14.6, 39.4, -16.6, 37.4, -17.7, 35.6, -19.1, 34.9, -20.7, 35.4, -22.4, 35.5, -24.1, 33, -25.4, 32.8, -26.5, 32.6, -28.3, 31.3, -29.4, 30.2, -31, 28.4, -32.6, 26.6, -33.8, 25, -34, 22.6, -33.9, 20, -34.8, 18.4, -34.2, 18.2, -33.1, 17.9, -31.4, 17, -29.4, 16.5, -28.6, 15.6, -27, 14.9, -25.5, 14.4, -22.9, 13.4, -20.9, 12.4, -19, 11.8, -17.3, 11.8, -15.8, 12.3, -14.2, 13.5, -12.2, 13.7, -10.7, 13.1, -9.4, 12.3, -6.1, 11.9, -4.8, 11.1, -3.9, 9.6, -2.4, 8.9, -0.8, 9.4, 0.9, 9.6, 2.4, 9.8, 3.6, 9.3, 3.9, 8.5, 4.6, 7, 4.4, 5.6, 5.3, 4.6, 6.2, 2.7, 6.3, 1, 5.9, -1, 5, -3, 5, -4.6, 5.2, -7.5, 4.4, -9, 4.9, -10.8, 6.4, -12.4, 7.3, -13.3, 8.4, -13.9, 9.6, -15, 10.8, -16, 11.5, -16.8, 12.4, -16.9, 13.7, -17.5, 14.7, -16.7, 15.6, -16.3, 17.2, -16.1, 19, -16.6, 20, -17, 21, -16.4, 22.5, -15.8, 23.6, -14.6, 24.8, -14.4, 26.2, -13.3, 27.5, -12.4, 28, -10.6, 28.9, -9.8, 30, -9.8, 31.4, -9.2, 32.6, -8.2, 33.6, -6.8, 34.1, -6.2, 35.2],
    // Australia
    [113.7, -22.4, 113.5, -24.6, 114.1, -26.4, 113.9, -27.8, 114.9, -29.7, 115, -31.5, 115.7, -33.3, 115, -34.3, 116.6, -35, 118, -35.1, 119.9, -33.9, 121.9, -33.8, 123.6, -33.9, 124.9, -32.9, 127.1, -32.3, 129.5, -31.6, 131.3, -31.5, 132.9, -32, 134.2, -32.9, 135.2, -34.5, 135.9, -34.9, 136.6, -33.7, 137.9, -33, 137.7, -34.6, 138.5, -35.6, 139.6, -36.2, 140.6, -38, 142.5, -38.4, 144, -38.4, 145.5, -38.6, 146.3, -39.1, 147.6, -38, 149.9, -37.5, 150.2, -35.7, 151.2, -33.9, 152.5, -32.4, 153.1, -30.4, 153.6, -28.6, 153.1, -26, 152.5, -24.6, 150.8, -22.4, 149.5, -21.6, 148.6, -20.2, 146.4, -18.9, 146, -17, 145.4, -15.3, 145.2, -14.8, 144.2, -14.2, 143.6, -12.8, 142.6, -10.7, 141.6, -12.9, 141.5, -15, 141.4, -16.6, 140.6, -17.5, 139.3, -17.3, 137.5, -16.2, 135.8, -15.2, 135.5, -14.1, 136.6, -13.3, 136.6, -12, 135.4, -12, 133, -11.4, 131.8, -11.3, 130.3, -12.4, 129.6, -14.9, 127.8, -14.3, 126, -14, 124.7, -15.3, 123.6, -16.6, 122.2, -17.4, 121.6, -18.6, 120.8, -19.7, 118.9, -20.3, 117, -20.6, 115.5, -21.5, 114.6, -21.8],
    // Greenland
    [-73, 78.2, -68, 80.4, -60, 81.9, -45, 82.6, -30, 83.4, -20, 82, -18, 79.5, -19.5, 76.5, -18.5, 74.6, -22, 72.3, -21.6, 70.5, -25, 69.3, -31, 68.2, -35, 66.2, -38.5, 65.5, -40.5, 64.4, -42.5, 61, -44, 59.8, -46, 60.5, -48.6, 61.3, -50.4, 62.9, -51.6, 64.3, -53, 66, -53.6, 67.9, -53, 69.5, -55, 70.6, -54.6, 72, -56.6, 74.2, -59.5, 75.9, -64.5, 76.6, -68.5, 76.2, -71.5, 77.4],
    // Arctic Canada: Baffin, Victoria, Ellesmere/Devon, Banks/Melville
    [-64, 62.5, -61.5, 66.5, -66, 68.5, -68, 70.4, -73, 71.7, -78, 72.6, -84, 73.6, -89, 72.6, -88, 70.5, -84, 69.6, -81.3, 69.6, -81, 68, -78, 66.5, -75, 65, -73, 63.5, -71, 62.8, -68, 62.3, -65.5, 61.8],
    [-118, 71.5, -113, 73, -105, 73, -101, 70, -105, 68.8, -112, 68.6, -118, 69.7],
    [-95, 74.5, -82, 74.2, -79.5, 76.2, -73, 78.3, -64, 81.6, -70, 82.9, -85, 82.2, -92, 81, -90, 78, -96, 77, -94, 75.7],
    [-125, 71.9, -120, 74.3, -115, 75.9, -105, 76.6, -100, 75.2, -110, 74.3, -117, 73, -123, 71],
    // Chukotka east of the date line
    [-180, 65, -178, 64.5, -174, 64.4, -172.5, 64.4, -172.8, 65.5, -170, 66, -172, 66.9, -176, 67.6, -180, 69],
    // Iceland, Great Britain, Ireland
    [-24.3, 65.6, -22, 66.4, -18.8, 66.2, -16, 66.5, -14.5, 65.9, -13.5, 65.1, -15, 64.3, -18.5, 63.4, -21.6, 63.8, -22.7, 64.1, -24, 64.8],
    [-5.7, 50, -3.5, 50.3, -1, 50.7, 1.4, 51.2, 1.7, 52.6, 0.3, 53.4, -0.3, 54.5, -1.6, 55.6, -2.1, 56.3, -1.8, 57.5, -3.3, 58.6, -5, 58.6, -5.8, 57.6, -6.2, 56.5, -5.4, 55.4, -4.8, 54.8, -3.4, 54.9, -3.2, 54.2, -3.1, 53.3, -4.6, 53.3, -4.1, 52.4, -5.1, 51.8, -3.4, 51.4, -4.6, 51.1],
    [-6.2, 52.2, -6, 53.4, -5.7, 54.6, -7.3, 55.3, -8.5, 54.7, -10, 54.2, -10.1, 53.3, -9.5, 52.3, -10.3, 51.8, -8.3, 51.6],
    // Cuba, Madagascar
    [-84.9, 21.9, -82, 23.1, -80.3, 23, -77.4, 21.8, -75.6, 21, -74.2, 20.2, -75.6, 19.9, -77.7, 19.9, -78, 20.7, -80.3, 21.6, -81.6, 22.2, -83, 22, -84.4, 21.6],
    [49.3, -12, 50.5, -15.4, 49.4, -18, 48, -21.5, 47.2, -24.8, 45.2, -25.6, 43.7, -23.5, 44.4, -20, 44, -17.4, 46.5, -15.8, 48, -13.5],
    // Japan (Honshu/Kyushu/Shikoku), Hokkaido, Sakhalin
    [129.8, 33.2, 130.2, 31.2, 131.3, 31.4, 132, 33.1, 133, 32.8, 134.3, 33.3, 134.7, 33.8, 135.1, 33.5, 136, 33.5, 136.9, 34.3, 138.2, 34.6, 138.9, 34.6, 139.8, 35, 140.9, 35.7, 140.6, 36.8, 141, 38.3, 141.8, 39, 142, 40, 141.4, 41.4, 140.2, 40.8, 139.9, 39.6, 139.5, 38.5, 138.5, 37.8, 137.3, 37.4, 136.7, 37, 136, 35.7, 134, 35.5, 132.6, 35.4, 131.4, 34.4, 130.9, 33.9],
    [140, 41.4, 141.2, 41.8, 143.2, 41.9, 145.6, 43.3, 145.3, 44.3, 143.2, 44.6, 141.9, 45.5, 141.6, 44.3, 141.4, 43.3, 140.3, 43.3, 139.9, 42.3],
    [142, 46, 143.5, 46.3, 143.2, 49.3, 144.4, 49, 143, 52, 143.2, 54.2, 142.4, 54.3, 142.2, 51, 142.1, 48],
    // Sumatra, Java, Borneo, New Guinea, Luzon, Mindanao
    [95.3, 5.6, 97.5, 5.2, 98.7, 3.8, 100.4, 2.2, 101.6, 1.7, 103.7, -1, 105, -2.3, 106, -3.2, 105.9, -5.8, 104.6, -5.9, 103.4, -4.9, 102.2, -3.6, 100.9, -2.2, 100.3, -0.9, 99.2, 0.3, 98.6, 1.7, 97.5, 2.7, 96.4, 3.9],
    [105.2, -6.8, 106.2, -6, 107.7, -6.2, 108.6, -6.7, 110.4, -6.9, 111.6, -6.6, 112.6, -6.9, 114.4, -7.6, 114.6, -8.7, 113.2, -8.3, 111.3, -8.3, 109.4, -7.8, 108, -7.8, 106.5, -7.4, 105.4, -6.9],
    [109, 1.5, 109.6, 2, 111, 1.6, 113, 3.2, 114.6, 4.6, 115.4, 5.4, 116.6, 6.9, 117.7, 6.4, 119.2, 5.4, 118.3, 4.4, 117.6, 3.2, 118, 2.3, 119, 1, 117.9, 0.8, 117.5, -0.8, 116.6, -1.5, 116.5, -3, 115.9, -3.7, 114.6, -4.1, 113, -3.2, 111.7, -3, 110.2, -2.9, 110, -1.3, 109, 0],
    [131, -0.9, 132.4, -0.4, 134.1, -0.9, 134.3, -2.8, 135.5, -3.4, 137.5, -1.5, 139, -2.2, 141, -2.6, 142.8, -3.3, 144.6, -3.9, 145.8, -5, 146, -5.6, 147.6, -6.2, 147.9, -8.1, 149.3, -9.2, 150.5, -10.5, 149.7, -10.6, 147.9, -10.1, 146.3, -8.6, 144.4, -7.6, 142.9, -9.2, 141, -9.1, 139.1, -8.1, 137.9, -8.4, 138.4, -7, 137.7, -5.4, 135.9, -4.5, 134.2, -4, 132.9, -4.1, 131.9, -2.9, 133.1, -2.4, 132.3, -2.2, 131, -1.4],
    [120.6, 18.5, 122.3, 18.4, 122.1, 17, 121.6, 15.9, 121.8, 14.2, 123, 13.8, 124, 12.6, 123.1, 13.1, 121.6, 13.8, 120.7, 13.9, 120.6, 14.8, 119.8, 16.2, 120.4, 17.5],
    [122, 7, 123.6, 7.8, 124.3, 8.6, 125.4, 9.8, 126.4, 8.4, 126.3, 6.6, 125.6, 5.6, 124.1, 6.3, 123, 7.4, 122.1, 6.9],
    // Tasmania, New Zealand
    [144.7, -40.7, 146.6, -41.1, 148.3, -40.9, 148.3, -42.2, 147.9, -43.2, 146.8, -43.6, 145.5, -42.5, 144.8, -41.4],
    [172.7, -34.5, 174.4, -35.6, 175, -36.9, 176, -37.6, 178, -37.6, 178.4, -38.2, 177, -39.5, 176.4, -40.5, 175.3, -41.6, 174.6, -41.2, 175.1, -40.2, 174, -39.4, 174.5, -38.4, 174.5, -37, 173.1, -35.4],
    [172.6, -40.5, 174, -41.3, 174.2, -41.8, 173.5, -42.8, 172.7, -43.8, 171.2, -44.5, 170.6, -45.8, 169, -46.6, 166.5, -46.1, 166.9, -45.2, 168.2, -44.1, 170.2, -43, 171.4, -41.8, 172.1, -40.8],
  ];
  // small islands as [lon, lat, radiusDeg]
  const CIRC_SRC = [
    [-84, 68, 1.6], [-84.5, 64.2, 1.6], [-97, 72.8, 1.6], [-93.5, 73, 1.4], [-72.3, 19, 1.3], [-70.2, 18.9, 1.1], [-77.3, 18.1, 0.9], [-66.5, 18.2, 0.8],
    [-77.6, 24.6, 0.7], [-76.2, 25.4, 0.6], [80.7, 7.6, 1.4], [121, 23.7, 1.4], [109.7, 19.2, 1.1], [14.1, 37.5, 1.2], [9, 40, 1], [9.1, 42.1, 0.6],
    [24.9, 35.2, 0.8], [33.2, 35, 0.8], [16, 78.5, 2.2], [21, 79.5, 1.5], [55, 73.5, 1.6], [58, 75.5, 1.6], [53, 71.5, 1.3], [61, 76.3, 1.2],
    [-155.5, 19.6, 0.9], [-157.8, 21.3, 0.6], [-59.5, -51.7, 1], [125.5, -9, 1], [121, -8.6, 0.9], [117.3, -8.6, 0.7], [98, 79.5, 2], [140, 75.5, 1.5],
    [-125.6, 49.6, 1.2], [-56, 48.6, 2], [-53.6, 47.6, 1], [120.3, -3.5, 1.6], [121, -1.3, 1.3], [123.2, 0.6, 1], [124.6, 1.2, 0.8], [122.2, -4, 1],
    [123.8, 10.6, 1.3], [122.4, 11.2, 1], [124.9, 11.7, 1], [118.7, 9.8, 0.9], [117.9, 9, 0.8], [-91, -0.6, 0.7], [166, -21.5, 1], [178, -17.8, 0.8],
    [-153, 57.4, 1], [-136, 57.5, 1], [-132.5, 53.3, 0.9], [-62, 49.4, 0.8], [151, -5.5, 1.2], [155, -6.5, 0.8], [160, -9.5, 1], [130, -3, 1],
    [127.8, 1, 0.8], [69, -49.3, 0.8], [-37, -54.3, 0.6], [-170, 52.8, 0.6], [-176, 52, 0.5], [-165, 54, 0.6],
  ];
  // Antarctic coast latitude by longitude
  const ANT = [-180, -77.5, -160, -77.8, -150, -76.5, -140, -75, -125, -73.8, -110, -74, -100, -73.5, -85, -73.2, -75, -72.5, -68, -68.5, -65, -65.5, -60, -63.5, -57, -63.2, -56, -64.5, -58, -67, -60, -70, -55, -73, -45, -77.8, -35, -77.5, -28, -75.5, -20, -73.5, -12, -71.5, 0, -70.2, 15, -69.8, 30, -69.5, 40, -68.8, 50, -67, 60, -67.2, 68, -69.5, 72, -69.8, 78, -68.5, 88, -66.5, 100, -65.8, 112, -66, 125, -66.3, 135, -66, 145, -67, 155, -68.8, 163, -70.8, 168, -72.5, 172, -75, 180, -77.5];
  // mountain ranges: polyline [lon,lat,...], half width (deg), height
  const RANGES = [
    [[-152, 62.5, -145, 62, -137, 60.5, -130, 57.5, -125, 54, -120, 50.5, -115, 46.5, -111, 43, -108, 39.5, -106.5, 36, -106, 32], 4.5, 0.42],
    [[-106, 30, -104.5, 25, -102, 21, -98, 18.5, -93, 16.5], 2.8, 0.28],
    [[-75.5, 5.5, -76.5, 3, -78.5, -2, -78, -8, -75, -12.5, -71, -16, -68.5, -20, -67.5, -24, -69, -29, -70.2, -33, -71, -38, -71.8, -43, -73, -48, -72.5, -52], 3.2, 0.55],
    [[66, 37, 71, 37.5, 76, 35.5, 80, 32.5, 84, 29.5, 88, 28, 92, 28.2, 96, 28.8, 99, 27], 3.6, 0.58],
    [[87, 33.5], 9.5, 0.3],
    [[70, 40, 76, 41, 82, 42.5, 88, 43.5, 95, 46.5, 100, 48], 3.2, 0.28],
    [[44, 36.5, 48, 33.5, 52, 30.5, 56, 28], 3, 0.18],
    [[5.5, 44.3, 7.5, 45.8, 10, 46.5, 13, 47, 15.5, 47.3], 2.4, 0.32],
    [[-1, 42.7, 2, 42.5], 1.3, 0.18],
    [[40, 43.3, 44, 42.6, 48, 41.6], 1.8, 0.26],
    [[37, 15, 38.8, 11, 39.5, 8, 37.5, 3, 36.5, -1, 35.5, -5, 34.5, -9], 3.6, 0.3],
    [[-7, 31, -3, 32.5, 2, 34.2, 7, 35.2], 2, 0.2],
    [[6, 59.5, 8.5, 61.5, 12, 64, 15, 66.5, 18, 68.5], 2.6, 0.24],
    [[-86, 34, -82, 36.5, -78, 39.5, -75, 42, -71, 44.5], 2.4, 0.13],
    [[59, 51, 59.5, 57, 60, 63, 64, 67.5], 1.8, 0.13],
    [[-42, 73], 11, 0.32],
    [[147, -37.5, 150, -33, 152, -28, 149, -22, 145.5, -17], 2, 0.1],
    [[136, 36], 2.5, 0.2], [[170, -43.5], 1.6, 0.25], [[29, -29], 3, 0.14], [[22, 47, 25, 46, 26, 45], 1.8, 0.12],
    [[100, 62, 115, 60, 130, 63, 140, 62, 150, 64], 5, 0.12],
  ];
  // [lon, lat, radius, strength]
  const DESERTS = [[10, 23, 17, 1], [-2, 21, 9, 1], [28, 22, 9, 1], [48, 23, 10, 1], [132, -25, 12, 0.9], [124, -22, 7, 0.8], [103, 43, 9, 0.85], [21, -23, 6, 0.7],
    [-112, 33, 6, 0.85], [-116, 38, 4, 0.7], [62, 40, 7, 0.6], [-69, -24, 5, 0.85], [-68, -42, 4, 0.5], [70, 27, 4, 0.6], [16, -24, 4, 0.7]];
  const JUNGLES = [[-62, -5, 12, 1], [-52, -10, 7, 0.8], [22, 0, 8, 1], [14, 3, 5, 0.8], [112, 0, 9, 0.8], [-75, 5, 5, 0.6], [98, 18, 6, 0.6], [104, 12, 5, 0.7], [140, -5, 5, 0.7], [-88, 16, 3, 0.6]];
  // boreal forest belts: [lon0, lon1, lat0, lat1]
  const BOREAL = [[-135, -58, 49, 62], [25, 140, 52, 64]];
  // volcanoes: [lon, lat, name] - low-poly cones with glowing lava craters
  const VOLCANOES = [[-69.6, -19.2], [-19.4, 64.3], [138.7, 35.4], [110.4, -7.4], [37.35, -3.1], [-98.6, 19.1], [-121.8, 46.8]];

  const POLYS = POLY_SRC.map((p) => {
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); }
    return { p, x0, x1, y0, y1 };
  });
  const CIRCS = CIRC_SRC.map(([lo, la, r]) => ({ d: llDir(la, lo), cos: Math.cos(r * DEG) }));

  function inPoly(P, x, y) {
    let inside = false;
    for (let i = 0, j = P.length - 2; i < P.length; j = i, i += 2) {
      const yi = P[i + 1], yj = P[j + 1];
      if ((yi > y) !== (yj > y) && x < ((P[j] - P[i]) * (y - yi)) / (yj - yi) + P[i]) inside = !inside;
    }
    return inside;
  }
  function antLat(lon) {
    for (let i = 0; i + 3 < ANT.length; i += 2) {
      if (lon >= ANT[i] && lon <= ANT[i + 2]) return lerp(ANT[i + 1], ANT[i + 3], (lon - ANT[i]) / (ANT[i + 2] - ANT[i] || 1));
    }
    return -75;
  }
  const _ld = new V3(), _ln = new V3();
  function isLandLL(lat, lon, d) {
    if (lat < antLat(lon)) return true;
    for (const c of CIRCS) if (d.dot(c.d) > c.cos) return true;
    for (const P of POLYS) if (lon >= P.x0 && lon <= P.x1 && lat >= P.y0 && lat <= P.y1 && inPoly(P.p, lon, lat)) return true;
    return false;
  }
  /** land test with a noisy, organic coastline */
  function isLandDir(d) {
    const lat = dirLat(d), lon = dirLon(d);
    const dla = (fbm(d, 2.7) - 0.5) * 3.4, dlo = (fbm(d, 2.7, 31.7) - 0.5) * 3.4;
    const la = clamp(lat + dla, -89.9, 89.9), lo = wrapLon(lon + dlo / Math.max(0.3, Math.cos(lat * DEG)));
    return isLandLL(la, lo, llDir(la, lo, _ln));
  }
  const fall = (x) => (x >= 1 ? 0 : (1 - x) * (1 - x) * (1 + 2 * x));
  function distToLine(P, lat, lon) {
    const cl = Math.cos(lat * DEG), px = lon * cl, py = lat;
    if (P.length === 2) return Math.hypot((lon - P[0]) * cl, lat - P[1]);
    let dmin = 1e9;
    for (let i = 0; i + 3 < P.length; i += 2) {
      const ax = P[i] * cl, ay = P[i + 1], dx = P[i + 2] * cl - ax, dy = P[i + 3] - ay;
      const t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      dmin = Math.min(dmin, Math.hypot(px - ax - dx * t, py - ay - dy * t));
    }
    return dmin;
  }
  function mtnAt(lat, lon) {
    let m = 0;
    for (const [P, w, h] of RANGES) m += h * fall(distToLine(P, lat, lon) / w);
    return m;
  }
  function blobAt(list, lat, lon) {
    let v = 0;
    const cl = Math.cos(lat * DEG);
    for (const [lo, la, r, s] of list) v = Math.max(v, s * fall(Math.hypot((lon - lo) * cl, lat - la) / r));
    return v;
  }

  // ------------------------------------------------------------ icosphere grid (shared by everything)
  /** n subdivisions per icosahedron edge; faces keep base-face + grid coords so coarse cells can be found */
  function gridIco(n) {
    const base = new THREE.IcosahedronGeometry(1, 0).getAttribute('position');
    const dirs = [], map = new Map(), faces = [], ids = [];
    const A = new V3(), B = new V3(), C = new V3(), AB = new V3(), AC = new V3(), p = new V3();
    for (let f = 0; f < 20; f++) {
      A.fromBufferAttribute(base, f * 3); B.fromBufferAttribute(base, f * 3 + 1); C.fromBufferAttribute(base, f * 3 + 2);
      AB.subVectors(B, A); AC.subVectors(C, A);
      if (p.crossVectors(AB, AC).dot(A) < 0) { p.copy(B); B.copy(C); C.copy(p); AB.subVectors(B, A); AC.subVectors(C, A); }
      const grid = [];
      for (let i = 0; i <= n; i++) {
        const row = (grid[i] = []);
        for (let j = 0; j <= n - i; j++) {
          p.copy(A).addScaledVector(AB, i / n).addScaledVector(AC, j / n).normalize();
          const key = Math.round(p.x * 1e5) + ',' + Math.round(p.y * 1e5) + ',' + Math.round(p.z * 1e5);
          let id = map.get(key);
          if (id === undefined) { id = dirs.length; dirs.push(p.clone()); map.set(key, id); }
          row[j] = id;
        }
      }
      ids.push(grid);
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n - i; j++) {
          faces.push({ f, v: [grid[i][j], grid[i + 1][j], grid[i][j + 1]], ij: [i, j, i + 1, j, i, j + 1] });
          if (i + j < n - 1) faces.push({ f, v: [grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]], ij: [i + 1, j, i + 1, j + 1, i, j + 1] });
        }
      }
    }
    return { n, dirs, faces, ids };
  }
  /** flat-shaded faceted sphere: vertFn(dirClone, id) -> position, faceFn(faceIndex, centroid, outColor) */
  function facetSphere(n, vertFn, faceFn) {
    const g = gridIco(n);
    const P = g.dirs.map((d, id) => vertFn(d.clone(), id));
    const nf = g.faces.length, pos = new Float32Array(nf * 9), col = new Float32Array(nf * 9);
    const c = new THREE.Color(), recs = [];
    g.faces.forEach((F, fi) => {
      const a = P[F.v[0]], b = P[F.v[1]], d = P[F.v[2]];
      const cen = new V3().add(a).add(b).add(d).divideScalar(3);
      faceFn(fi, cen, c);
      [a, b, d].forEach((v, q) => { v.toArray(pos, fi * 9 + q * 3); c.toArray(col, fi * 9 + q * 3); });
      recs.push({ a, b, c: d, cen, n: cen.clone().normalize(), i: fi });
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.computeVertexNormals();
    return { geo, recs };
  }
  function randomInTri(r, shrink, out = new V3()) {
    let u = Math.random(), v = Math.random();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    out.copy(r.a).multiplyScalar(1 - u - v).addScaledVector(r.b, u).addScaledVector(r.c, v);
    return out.sub(r.cen).multiplyScalar(shrink).add(r.cen);
  }

  // ------------------------------------------------------------ palette (linear, via THREE.Color)
  const C = (hex) => new THREE.Color(hex);
  const PAL = {
    g1: C('#3ddc4a'), g2: C('#6ee86a'), gBright: C('#8ff27e'), gDeep: C('#27c23e'), jungle: C('#1fb33a'),
    desert: C('#a9e05a'), mtn1: C('#3f9f36'), mtn2: C('#77a23a'), tundra: C('#78d9a0'),
    snow1: C('#f4f8ff'), snow2: C('#dbe8f7'), ice1: C('#eaf4ff'), ice2: C('#c9dcf2'),
    o1: C('#2c69cc'), o2: C('#4a8be6'), oLight: C('#93bdf4'), oDeep: C('#2259b6'),
    sand1: C('#f4d27e'), sand2: C('#e9b860'), sand3: C('#d99a4a'), forest1: C('#16a23c'), forest2: C('#0f8a37'), boreal: C('#1f8f4e'),
  };
  function borealAt(lat, lon) {
    let v = 0;
    for (const [a, b, c, d] of BOREAL) {
      if (lon < a || lon > b || lat < c - 4 || lat > d + 4) continue;
      const e = Math.min(lon - a, b - lon, (lat - c + 4) * 2, (d + 4 - lat) * 2);
      v = Math.max(v, clamp(e / 8, 0, 1));
    }
    return v;
  }

  // ------------------------------------------------------------ scene state
  let landRecs = [], oceanRecs = [], moonRecs = [];
  const used = [], moonUsed = [];
  let landHash = null;
  let tilt = null, clouds = null, sunBody = null, corona = null, corona2 = null, glow1 = null, glow2 = null;
  let orbitRing = null, sky = null, stars = null, starMat = null, skyMat = null, atmoRim = null;
  let desertRecs = [], forestRecs = [], coastRecs = [], baseSlots = [];
  const volcanoes = [];
  let lavaMat = null;

  // ------------------------------------------------------------ volcanoes (merged rock cones + glowing lava)
  function buildVolcanoes(land) {
    const rockGeo = [], lavaGeo = [];
    const SEG = 7;
    const pushTri = (arr, a, b, c, col) => { arr.p.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z); for (let i = 0; i < 3; i++) arr.c.push(col.r, col.g, col.b); };
    const rk = { p: [], c: [] }, lv = { p: [], c: [] };
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new V3(1, 1, 1);
    const cA = C('#86604a'), cB = C('#6c4c3c'), cC = C('#553d33'), cIn = C('#2a201c'), cSnow = C('#eef3fb'), cAsh = C('#837068'), white = C('#ffffff');
    VOLCANOES.forEach(([lo, la], vi) => {
      const dir = llDir(la, lo);
      let hBase = R + 0.12, found = false;
      for (const L of land) if (L.n.dot(dir) > 0.9972) { const r = L.cen.length(); if (!found || r > hBase) hBase = r; found = true; }
      const snowy = Math.abs(la) > 34;
      const H = 0.82 + hr(vi, 301) * 0.2, rings = [[-0.6, 1.02], [0, 0.88], [H * 0.5, 0.56], [H, 0.38]];
      const spin = hr(vi, 302) * TAU;
      const ring = rings.map(([y, r], ri) => {
        const pts = [];
        for (let i = 0; i < SEG; i++) {
          const a = spin + (i / SEG) * TAU, rr = r * (ri === 0 ? 0.9 + hr(vi * 40 + i, 303) * 0.2 : 1);
          pts.push(new V3(Math.cos(a) * rr, y + (ri === 2 ? (hr(vi + i, 304) - 0.5) * 0.08 : 0), Math.sin(a) * rr));
        }
        return pts;
      });
      const floorY = H * 0.74, floorC = new V3(0, floorY - 0.06, 0);
      const inner = ring[3].map((p) => new V3(p.x * 0.66, floorY, p.z * 0.66));
      for (let i = 0; i < SEG; i++) {
        const j = (i + 1) % SEG;
        for (let k = 0; k < 3; k++) {
          const a = ring[k][i], b = ring[k][j], c = ring[k + 1][i], d = ring[k + 1][j];
          let col = k === 0 ? cB : k === 1 ? cA : cC;
          col = col.clone().lerp(cAsh, hr(vi * 50 + k * 7 + i, 305) * 0.35);
          if (k === 2 && snowy && hr(vi * 3 + i, 306) > 0.25) col = cSnow.clone().lerp(white, hr(i, 307) * 0.5);
          pushTri(rk, a, c, b, col); pushTri(rk, b, c, d, col.clone().multiplyScalar(0.92));
        }
        // rim lip + inner crater wall down to the lava
        pushTri(rk, ring[3][i], inner[i], ring[3][j], snowy ? cSnow : cC);
        pushTri(rk, ring[3][j], inner[i], inner[j], cIn);
        pushTri(lv, inner[i], floorC, inner[j], white);
      }
      // two lava rivers down the flank
      for (let s = 0; s < 2; s++) {
        const i = (vi + s * 3) % SEG, a = spin + ((i + 0.5) / SEG) * TAU;
        const ca = Math.cos(a), sa = Math.sin(a), tx = -sa, tz = ca;
        const P = (r, y, w) => new V3(ca * r + tx * w, y, sa * r + tz * w);
        const r0 = 0.37, y0 = H * 0.99, r1 = 0.62, y1 = H * 0.42, r2 = 0.8, y2 = H * 0.14;
        const w0 = 0.07, w1 = 0.055, w2 = 0.025;
        const sc = 0.935;
        pushTri(lv, P(r0 * sc, y0, -w0), P(r1 * sc, y1, -w1), P(r0 * sc, y0, w0), white);
        pushTri(lv, P(r0 * sc, y0, w0), P(r1 * sc, y1, -w1), P(r1 * sc, y1, w1), white);
        pushTri(lv, P(r1 * sc, y1, -w1), P(r2 * sc, y2, -w2), P(r1 * sc, y1, w1), white);
        pushTri(lv, P(r1 * sc, y1, w1), P(r2 * sc, y2, -w2), P(r2 * sc, y2, w2), white);
      }
      q.setFromUnitVectors(UP, dir);
      const base = dir.clone().multiplyScalar(hBase - 0.1);
      m4.compose(base, q, one);
      const v = { dir, base, top: new V3(0, floorY, 0).applyMatrix4(m4), clear: 1.25, t: hr(vi, 309) * 3, H,
        rim: [], area: [], rimR: 0.38, spin };
      for (let k = 0; k < 3; k++) {
        const a = spin + 0.45 + (k / 3) * TAU;
        v.rim.push({ c: new V3(Math.cos(a) * 0.33, H + 0.02, Math.sin(a) * 0.33).applyMatrix4(m4), n: dir.clone() });
      }
      volcanoes.push(v);
      v.m4 = m4.clone();
    });
    // bake transforms
    const bake = (arr, name) => {
      const pos = new Float32Array(arr.p), col = new Float32Array(arr.c);
      let o = 0;
      const tv = new V3();
      for (const v of volcanoes) {
        // each volcano owns a contiguous block; count per volcano is identical for rock/lava
        const per = arr.p.length / volcanoes.length;
        for (let i = 0; i < per; i += 3) { tv.set(pos[o + i], pos[o + i + 1], pos[o + i + 2]).applyMatrix4(v.m4); tv.toArray(pos, o + i); }
        o += per;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.computeVertexNormals();
      return g;
    };
    const rockMesh = mkMesh(bake(rk), new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.92, metalness: 0 }));
    rockMesh.name = 'volcanoes';
    lavaMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: C('#ff6a1f').multiplyScalar(2.3), toneMapped: false, side: THREE.DoubleSide });
    const lavaMesh = new THREE.Mesh(bake(lv), lavaMat);
    lavaMesh.name = 'lava';
    W.earth.add(rockMesh, lavaMesh);
    // ring of buildable faces around every cone
    for (const v of volcanoes) {
      for (const L of land) {
        if (L.snow || L.slope < 0.9) continue;
        const d = L.cen.distanceTo(v.top);
        if (d > 1.3 && d < 2.3) v.area.push({ c: L.cen, n: L.n });
      }
    }
    W.info.volcanoes = volcanoes.length;
  }

  // ------------------------------------------------------------ Earth
  function buildEarth() {
    const M = 8, K = 4, N = M * K; // coarse facets (8/edge) refined 4x for coastlines
    const grid = gridIco(N);
    const baseDir = llDir(BASE_LL[0], BASE_LL[1]), padDir = llDir(PAD_LL[0], PAD_LL[1]);
    const corners = new Map();
    function corner(id) {
      let c = corners.get(id);
      if (c) return c;
      const dir = jitterDir(grid.dirs[id].clone(), id, 11, 0.034);
      const lat = dirLat(dir), lon = dirLon(dir);
      let h = W.landHeight + (fbm(dir, 2.2, 5) - 0.5) * 0.16;
      const m = mtnAt(lat, lon);
      h += Math.min(0.62, m * (0.5 + 0.95 * hr(id, 13)));
      if (lat < -64) h += 0.1 + clamp((-68 - lat) / 12, 0, 1) * 0.22;
      if (dir.angleTo(baseDir) < 0.2 || dir.angleTo(padDir) < 0.13) h = W.landHeight;
      c = { h, m, pos: dir.clone().multiplyScalar(R + h), dir };
      corners.set(id, c);
      return c;
    }
    // --- land top faces (fine faces on coarse planes => big flat facets + detailed coasts)
    const land = [];
    const P = [new V3(), new V3(), new V3()];
    for (const F of grid.faces) {
      const ij = F.ij;
      const u = (ij[0] + ij[2] + ij[4]) / 3 / K, v = (ij[1] + ij[3] + ij[5]) / 3 / K;
      const I = Math.floor(u), J = Math.floor(v), up = u - I + (v - J) > 1;
      const ids = grid.ids[F.f];
      const ca = corner(up ? ids[(I + 1) * K][J * K] : ids[I * K][J * K]);
      const cb = corner(up ? ids[(I + 1) * K][(J + 1) * K] : ids[(I + 1) * K][J * K]);
      const cc = corner(ids[I * K][(J + 1) * K]);
      for (let q = 0; q < 3; q++) {
        const s = ij[q * 2] / K - I, t = ij[q * 2 + 1] / K - J;
        const wa = up ? 1 - t : 1 - s - t, wb = up ? s + t - 1 : s, wc = up ? 1 - s : t;
        P[q].set(0, 0, 0).addScaledVector(ca.pos, wa).addScaledVector(cb.pos, wb).addScaledVector(cc.pos, wc);
      }
      const cen = new V3().add(P[0]).add(P[1]).add(P[2]).divideScalar(3);
      const n = cen.clone().normalize();
      if (!isLandDir(n)) continue;
      const fn = new V3().subVectors(P[1], P[0]).cross(_ld.subVectors(P[2], P[0])).normalize();
      land.push({ v: F.v, p: [P[0].clone(), P[1].clone(), P[2].clone()], cen, n, slope: fn.dot(n),
        cell: F.f * 4096 + I * 64 + J * 2 + (up ? 1 : 0), ca, cb, cc, coast: false, snow: false, col: null });
    }
    // --- cell colours
    const cellCol = new Map();
    const tmpC = new THREE.Color();
    function colorFor(L) {
      let e = cellCol.get(L.cell);
      if (e) return e;
      const { ca, cb, cc } = L;
      const cd = new V3().add(ca.pos).add(cb.pos).add(cc.pos).normalize();
      const lat = dirLat(cd), lon = dirLon(cd);
      const hMax = Math.max(ca.h, cb.h, cc.h), mAvg = (ca.m + cb.m + cc.m) / 3;
      const r1 = hr(L.cell, 41), r2 = hr(L.cell, 42);
      const c = new THREE.Color();
      let snow = false, biome = 'land';
      if (lat < -60) { c.copy(PAL.ice1).lerp(PAL.ice2, r1 * 0.8); snow = true; }
      else if (hMax > (Math.abs(lat) > 58 ? 0.62 : 0.78)) { c.copy(PAL.snow1).lerp(PAL.snow2, r1); snow = true; }
      else {
        c.copy(PAL.g1).lerp(PAL.g2, r1);
        if (r2 < 0.12) c.lerp(PAL.gBright, 0.55); else if (r2 > 0.9) c.lerp(PAL.gDeep, 0.6);
        const cdn = fbm(cd, 3.1, 17) - 0.5;
        const des = blobAt(DESERTS, lat, lon) + cdn * 0.5, jun = Math.max(blobAt(JUNGLES, lat, lon), borealAt(lat, lon) * 0.85) + cdn * 0.45;
        if (des > 0.42 && mAvg < 0.2) {
          biome = 'desert';
          c.copy(PAL.sand1).lerp(PAL.sand2, r1);
          if (r2 > 0.82) c.lerp(PAL.sand3, 0.65); else if (r2 < 0.1) c.lerp(PAL.snow1, 0.18);
        } else if (des > 0.18) c.lerp(PAL.desert, (des - 0.18) * 1.4).lerp(PAL.sand1, clamp((des - 0.3) * 1.2, 0, 0.35));
        else if (jun > 0.42) {
          biome = 'forest';
          c.copy(PAL.forest1).lerp(PAL.forest2, r1);
          if (lat > 40) c.lerp(PAL.boreal, 0.5);
          if (r2 > 0.85) c.lerp(PAL.gDeep, 0.4);
        } else if (jun > 0.15) c.lerp(PAL.jungle, (jun - 0.15) * 1.6);
        if (mAvg > 0.08) c.lerp(tmpC.copy(PAL.mtn1).lerp(PAL.mtn2, r2), clamp((mAvg - 0.08) * 2.6, 0, 0.8));
        if (Math.abs(lat) > 62) c.lerp(PAL.tundra, clamp((Math.abs(lat) - 62) / 16, 0, 0.45));
      }
      e = { c, snow, biome };
      cellCol.set(L.cell, e);
      return e;
    }
    // --- boundary edges -> cliff walls
    const edges = new Map();
    land.forEach((L, li) => {
      for (let e = 0; e < 3; e++) {
        const a = L.v[e], b = L.v[(e + 1) % 3];
        const key = a < b ? a * 65536 + b : b * 65536 + a;
        const ex = edges.get(key);
        if (ex) ex.n++; else edges.set(key, { n: 1, li, e });
      }
    });
    let walls = 0;
    for (const e of edges.values()) if (e.n === 1) walls++;
    const tris = land.length + walls * 2;
    const pos = new Float32Array(tris * 9), col = new Float32Array(tris * 9);
    let o = 0;
    const push = (v, c) => { pos[o] = v.x; pos[o + 1] = v.y; pos[o + 2] = v.z; col[o] = c.r; col[o + 1] = c.g; col[o + 2] = c.b; o += 3; };
    for (const L of land) {
      const e = colorFor(L);
      L.col = e.c; L.snow = e.snow; L.biome = e.biome;
      push(L.p[0], e.c); push(L.p[1], e.c); push(L.p[2], e.c);
    }
    const top = new THREE.Color(), bot = new THREE.Color(), BOT_R = R - 0.4;
    for (const e of edges.values()) {
      if (e.n !== 1) continue;
      const L = land[e.li];
      L.coast = true;
      const A = L.p[e.e], B = L.p[(e.e + 1) % 3];
      const Ab = A.clone().setLength(BOT_R), Bb = B.clone().setLength(BOT_R);
      top.copy(L.col).multiplyScalar(L.snow ? 0.72 : 0.86);
      bot.copy(L.col).multiplyScalar(L.snow ? 0.48 : 0.52);
      push(A, top); push(Ab, bot); push(Bb, bot);
      push(A, top); push(Bb, bot); push(B, top);
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    lg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    lg.computeVertexNormals();
    const landMesh = mkMesh(lg, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.84, metalness: 0 }));
    landMesh.name = 'land';

    // --- ocean: big faceted icosphere
    const oc = facetSphere(5, (d, id) => jitterDir(d, id, 21, 0.05).multiplyScalar(R + (hr(id, 22) - 0.75) * 0.14), (fi, cen, c) => {
      const r = hr(fi, 23), r2 = hr(fi, 24);
      c.copy(PAL.o1).lerp(PAL.o2, r);
      if (r2 > 0.86) c.lerp(PAL.oLight, 0.3 + (r2 - 0.86) * 3.2);
      else if (r2 < 0.1) c.lerp(PAL.oDeep, 0.55);
    });
    const oceanMat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.36, metalness: 0.02 });
    const oceanMesh = mkMesh(oc.geo, oceanMat);
    oceanMesh.name = 'ocean';
    W.earth.add(oceanMesh, landMesh);
    W.oceanMesh = oceanMesh; W.landMesh = landMesh;

    // --- spatial hash of land centroids (ocean spot clearance)
    landHash = new Map();
    const HC = 1;
    const hk = (x, y, z) => ((Math.floor(x / HC) + 64) * 128 + (Math.floor(y / HC) + 64)) * 128 + (Math.floor(z / HC) + 64);
    for (const L of land) {
      const k = hk(L.cen.x, L.cen.y, L.cen.z);
      let a = landHash.get(k);
      if (!a) landHash.set(k, (a = []));
      a.push(L.cen);
    }
    const q = new V3();
    W._nearLand = (p, dist) => {
      q.copy(p).setLength(R + W.landHeight);
      const d2 = dist * dist, bx = Math.floor(q.x / HC), by = Math.floor(q.y / HC), bz = Math.floor(q.z / HC);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const a = landHash.get(((bx + dx + 64) * 128 + (by + dy + 64)) * 128 + (bz + dz + 64));
        if (a) for (const c of a) if (c.distanceToSquared(q) < d2) return true;
      }
      return false;
    };

    // --- base + pad sites (flattened plateau), then spot records
    const flatOk = (L) => !L.coast && !L.snow && L.slope > 0.985;
    const nearest = (dir) => {
      let best = null, bd = -2;
      for (const L of land) { if (!flatOk(L)) continue; const d = L.n.dot(dir); if (d > bd) { bd = d; best = L; } }
      return best;
    };
    const bL = nearest(baseDir), pL = nearest(padDir);
    W.baseSpot = { pos: bL.cen.clone(), normal: bL.n.clone() };
    W.padSpot = { pos: pL.cen.clone(), normal: pL.n.clone() };
    buildVolcanoes(land);
    landRecs = []; desertRecs = []; forestRecs = []; coastRecs = [];
    const nearVolcano = (p) => volcanoes.some((v) => v.top.distanceTo(p) < v.clear);
    for (const L of land) {
      const lat = Math.abs(dirLat(L.n));
      if (L.snow || L.slope < 0.93 || lat > 70) continue;
      if (L.cen.distanceTo(W.baseSpot.pos) < 2.2 || L.cen.distanceTo(W.padSpot.pos) < 2.2) continue;
      if (nearVolcano(L.cen)) continue;
      const rec = { c: L.cen, n: L.n };
      if (L.coast) coastRecs.push(rec);
      else if (L.biome === 'desert') desertRecs.push(rec);
      else if (L.biome === 'forest') forestRecs.push(rec);
      else landRecs.push(rec);
    }
    // base ring slots around the HQ (flattened plateau), skipping the pad side
    baseSlots = [];
    const bn = W.baseSpot.normal, bt1 = new V3().crossVectors(bn, UP).normalize(), bt2 = new V3().crossVectors(bt1, bn);
    [[1.2, 6, 0.3], [1.75, 10, 0]].forEach(([rad, k, a0]) => {
      for (let i = 0; i < k; i++) {
        const a = a0 + (i / k) * TAU;
        const p = W.baseSpot.pos.clone().addScaledVector(bt1, Math.cos(a) * rad).addScaledVector(bt2, Math.sin(a) * rad).setLength(R + W.landHeight);
        if (p.distanceTo(W.padSpot.pos) < 1.3) continue;
        baseSlots.push({ c: p, n: p.clone().normalize() });
      }
    });
    W.info.desertSpots = desertRecs.length; W.info.forestSpots = forestRecs.length; W.info.coastSpots = coastRecs.length; W.info.baseSlots = baseSlots.length;
    oceanRecs = [];
    const tp = new V3();
    for (const r of oc.recs) {
      let ok = !W._nearLand(r.cen, 0.8);
      for (const v of [r.a, r.b, r.c]) if (!ok && !W._nearLand(tp.copy(v).sub(r.cen).multiplyScalar(0.6).add(r.cen), 0.8)) ok = true;
      if (ok) oceanRecs.push(r);
    }
    W.info.landFaces = land.length; W.info.walls = walls; W.info.oceanFaces = oc.recs.length;
    W.info.landSpots = landRecs.length; W.info.oceanSpots = oceanRecs.length;
    W.info.padDistance = +W.baseSpot.pos.distanceTo(W.padSpot.pos).toFixed(2);
  }

  // ------------------------------------------------------------ atmosphere
  const ATMO_VS = `
    varying vec3 vN;
    varying vec3 vV;
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vN = normalize(normalMatrix * normal);
      vV = normalize(-mv.xyz);
      gl_Position = projectionMatrix * mv;
    }`;
  const HALO_FS = `
    uniform vec3 uColor;
    uniform float uEdge;
    uniform float uPow;
    uniform float uStr;
    varying vec3 vN;
    varying vec3 vV;
    void main() {
      float d = dot(normalize(vN), normalize(vV));
      float k = clamp(-d / uEdge, 0.0, 1.0);
      float g = pow(k, uPow) * smoothstep(0.0, 0.1, -d);
      gl_FragColor = vec4(uColor * g * uStr, 1.0);
    }`;
  const RIM_FS = `
    uniform vec3 uColor;
    uniform float uPow;
    uniform float uStr;
    varying vec3 vN;
    varying vec3 vV;
    void main() {
      float d = max(dot(normalize(vN), normalize(vV)), 0.0);
      gl_FragColor = vec4(uColor * pow(1.0 - d, uPow) * uStr, 1.0);
    }`;
  function buildAtmosphere() {
    const haloR = R * 1.12;
    const halo = new THREE.Mesh(new THREE.SphereGeometry(haloR, 72, 48), new THREE.ShaderMaterial({
      vertexShader: ATMO_VS, fragmentShader: HALO_FS, side: THREE.BackSide, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uColor: { value: C('#4ff0a0') }, uEdge: { value: Math.sqrt(1 - Math.pow(R / haloR, 2)) }, uPow: { value: 3.4 }, uStr: { value: 0.62 } },
    }));
    const rim = new THREE.Mesh(new THREE.SphereGeometry(R * 1.075, 72, 48), new THREE.ShaderMaterial({
      vertexShader: ATMO_VS, fragmentShader: RIM_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uColor: { value: C('#5fe6d0') }, uPow: { value: 4.2 }, uStr: { value: 0.32 } },
    }));
    halo.renderOrder = 2; rim.renderOrder = 3;
    atmoRim = rim;
    tilt.add(halo, rim);
  }

  function buildClouds() {
    if (QS.has('noclouds')) return;
    const geos = [];
    const SPOTS = [[31, -44], [-26, -20], [12, -150], [-42, 64], [38, 160], [-30, 100], [8, 72], [-12, -118], [48, -28]];
    const m4 = new THREE.Matrix4(), qq = new THREE.Quaternion(), sc = new V3();
    SPOTS.forEach(([la, lo], ci) => {
      const n = llDir(la, lo);
      const t1 = new V3().crossVectors(n, UP).normalize(), t2 = new V3().crossVectors(t1, n);
      const k = 2 + Math.floor(hr(ci, 91) * 3);
      for (let i = 0; i < k; i++) {
        const r = 0.24 + hr(ci * 10 + i, 92) * 0.2;
        const g = new THREE.IcosahedronGeometry(r, 1);
        const off = (i - (k - 1) / 2) * 0.34;
        const p = n.clone().multiplyScalar(R + 1.0 + hr(ci * 10 + i, 93) * 0.1).addScaledVector(t1, off).addScaledVector(t2, (hr(ci * 10 + i, 94) - 0.5) * 0.3);
        qq.setFromUnitVectors(UP, n);
        m4.compose(p, qq, sc.set(1.15, 0.62, 1));
        g.applyMatrix4(m4);
        geos.push(g);
      }
    });
    clouds = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', flatShading: true, roughness: 0.95, transparent: true, opacity: 0.9, emissive: '#26324f', emissiveIntensity: 0.35 });
    const mesh = mkMesh(BufferGeometryUtils.mergeGeometries(geos), mat, { cast: false, receive: false });
    clouds.add(mesh);
    tilt.add(clouds);
  }

  // ------------------------------------------------------------ Moon
  function moonOrbitPos(a, out) {
    return out.set(MOON_DIST * Math.cos(a), -MOON_DIST * Math.sin(a) * Math.sin(MOON_INC), MOON_DIST * Math.sin(a) * Math.cos(MOON_INC));
  }
  function buildMoon() {
    const moon = (W.moon = new THREE.Group());
    moon.name = 'moon';
    W.scene.add(moon);
    const MR = W.moonRadius;
    const craters = [];
    for (let i = 0; i < 20; i++) {
      const d = new V3(hr(i, 71) * 2 - 1, hr(i, 72) * 2 - 1, hr(i, 73) * 2 - 1).normalize();
      if (i < 11) { d.z = Math.abs(d.z) + 0.35; d.normalize(); }
      craters.push({ d, r: 0.16 + hr(i, 74) * 0.26, depth: 0.08 + hr(i, 75) * 0.1 });
    }
    const res = facetSphere(5, (d, id) => {
      jitterDir(d, id, 81, 0.035);
      let r = MR * (1 + (hr(id, 82) - 0.5) * 0.05);
      for (const c of craters) {
        const a = d.angleTo(c.d);
        if (a < c.r) r -= c.depth * (1 - (a / c.r) * (a / c.r));
        else if (a < c.r * 1.4) r += c.depth * 0.3 * (1 - (a - c.r) / (c.r * 0.4));
      }
      return d.multiplyScalar(r);
    }, (fi, cen, c) => {
      const dn = cen.clone().normalize();
      let cr = 0;
      for (const k of craters) { const a = dn.angleTo(k.d); if (a < k.r * 0.9) cr = Math.max(cr, 1 - a / k.r); }
      c.set('#c9ccd4').lerp(_cc.set('#a7abb6'), hr(fi, 83));
      if (fbm(dn, 1.4, 9) > 0.54) c.lerp(_cc.set('#767b88'), 0.7);
      if (cr > 0) c.lerp(_cc.set('#4f5462'), 0.55 + cr * 0.4);
    });
    const mesh = new THREE.Mesh(res.geo, new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95, metalness: 0 }));
    moon.add(mesh);
    moonRecs = res.recs.filter((r) => r.n.z > 0.3);
    // faint orbit ring (system view)
    const pts = [];
    for (let i = 0; i <= 160; i++) pts.push(moonOrbitPos((i / 160) * TAU, new V3()));
    orbitRing = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: '#8fb4ff', transparent: true, opacity: 0.22, depthWrite: false }));
    orbitRing.visible = false;
    W.scene.add(orbitRing);
  }
  const _cc = new THREE.Color();

  // ------------------------------------------------------------ Sun
  function glowTexture() {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const x = cv.getContext('2d');
    const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.22, 'rgba(255,255,255,0.5)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.13)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }
  function spikes(count, r0, lenA, lenB, radA, radB, colA, colB, salt, scale) {
    const geos = [];
    for (let i = 0; i < count; i++) {
      const y = 1 - ((i + 0.5) / count) * 2, rr = Math.sqrt(1 - y * y), th = i * 2.399963 + salt;
      const d = new V3(Math.cos(th) * rr, y, Math.sin(th) * rr);
      const len = lenA + hr(i, salt) * (lenB - lenA), rad = radA + hr(i, salt + 1) * (radB - radA);
      const g = new THREE.ConeGeometry(rad, len, 4, 1);
      g.translate(0, r0 + len / 2, 0);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d));
      const n = g.getAttribute('position').count, arr = new Float32Array(n * 3);
      const c = C(colA).lerp(C(colB), hr(i, salt + 2)).multiplyScalar(scale);
      for (let k = 0; k < n; k++) c.toArray(arr, k * 3);
      g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      geos.push(g);
    }
    return BufferGeometryUtils.mergeGeometries(geos);
  }
  function buildSun() {
    const sun = (W.sun = new THREE.Group());
    sun.name = 'sun';
    sun.position.copy(W.sunDirection).multiplyScalar(SUN_DIST);
    W.scene.add(sun);
    const SR = W.sunRadius;
    const body = facetSphere(3, (d, id) => jitterDir(d, id, 51, 0.05).multiplyScalar(SR * (1 + (hr(id, 55) - 0.5) * 0.07)), (fi, cen, c) => {
      c.set('#ffd23f').lerp(_cc.set('#ff9a1c'), hr(fi, 57)).multiplyScalar(1.22 + hr(fi, 58) * 0.45);
    });
    sunBody = new THREE.Mesh(body.geo, new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
    corona = new THREE.Mesh(spikes(26, SR * 0.9, 2.6, 6.5, 0.9, 1.6, '#ffc23a', '#ff941c', 61, 1.05),
      new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
    corona2 = new THREE.Mesh(spikes(14, SR * 0.85, 6, 11, 1.2, 2.2, '#ffa62a', '#ff7a18', 67, 0.42),
      new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }));
    const tex = glowTexture();
    glow1 = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: C('#ffbe4a').multiplyScalar(0.6), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }));
    glow1.scale.setScalar(SR * 4.4);
    glow2 = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: C('#ffa040').multiplyScalar(0.14), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }));
    glow2.scale.setScalar(SR * 8);
    glow1.renderOrder = 1; glow2.renderOrder = 0;
    const pl = new THREE.PointLight('#ffd9a0', 3.2, 90, 0);
    sun.add(sunBody, corona, corona2, glow2, glow1, pl);
  }

  // ------------------------------------------------------------ sky: navy vignette + milky way + stars
  const SKY_VS = `
    varying vec3 vDir;
    void main() {
      vDir = position;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`;
  const SKY_FS = `
    uniform vec2 uRes;
    uniform vec3 uBand;
    varying vec3 vDir;
    float h31(vec3 p) {
      p = fract(p * 0.3183099 + 0.1);
      p *= 17.0;
      return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
    }
    float vn(vec3 x) {
      vec3 i = floor(x);
      vec3 f = fract(x);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(mix(h31(i), h31(i + vec3(1.0, 0.0, 0.0)), f.x), mix(h31(i + vec3(0.0, 1.0, 0.0)), h31(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
                 mix(mix(h31(i + vec3(0.0, 0.0, 1.0)), h31(i + vec3(1.0, 0.0, 1.0)), f.x), mix(h31(i + vec3(0.0, 1.0, 1.0)), h31(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z);
    }
    void main() {
      vec3 d = normalize(vDir);
      vec2 uv = gl_FragCoord.xy / uRes;
      vec2 q = (uv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
      float vig = 1.0 - smoothstep(0.1, 1.0, length(q));
      vec3 col = mix(vec3(0.0010, 0.0013, 0.0032), vec3(0.0060, 0.0095, 0.0240), vig);
      float b = dot(d, uBand);
      float n = vn(d * 4.0) * 0.6 + vn(d * 9.0 + 3.0) * 0.4;
      float band = exp(-b * b * 14.0) * (0.2 + n * n);
      col += vec3(0.020, 0.017, 0.040) * band;
      col += vec3(0.018, 0.012, 0.016) * exp(-b * b * 70.0) * n;
      gl_FragColor = vec4(col, 1.0);
    }`;
  const STAR_VS = `
    attribute float aSize;
    attribute vec3 aColor;
    attribute float aPhase;
    uniform float uPR;
    uniform float uTime;
    varying vec3 vColor;
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
      float tw = 0.78 + 0.22 * sin(uTime * (0.6 + aPhase * 1.8) + aPhase * 37.0);
      vColor = aColor * tw;
      gl_PointSize = aSize * uPR;
    }`;
  const STAR_FS = `
    varying vec3 vColor;
    void main() {
      float d = length(gl_PointCoord - 0.5);
      float a = 1.0 - smoothstep(0.05, 0.5, d);
      gl_FragColor = vec4(vColor * a * a, 1.0);
    }`;
  function buildSky() {
    const band = new V3(0.32, 0.86, -0.4).normalize();
    skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VS, fragmentShader: SKY_FS, side: THREE.BackSide, depthWrite: false, depthTest: false,
      uniforms: { uRes: { value: new THREE.Vector2(1, 1) }, uBand: { value: band } },
    });
    sky = new THREE.Mesh(new THREE.SphereGeometry(3000, 32, 24), skyMat);
    sky.renderOrder = -10;
    sky.frustumCulled = false;
    const NS = 4800, pos = new Float32Array(NS * 3), col = new Float32Array(NS * 3), size = new Float32Array(NS), ph = new Float32Array(NS);
    const d = new V3(), tints = [C('#ffffff'), C('#cfe0ff'), C('#ffe2b8'), C('#bcd2ff')];
    for (let i = 0; i < NS; i++) {
      d.set(hr(i, 101) * 2 - 1, hr(i, 102) * 2 - 1, hr(i, 103) * 2 - 1);
      if (d.lengthSq() < 1e-4) d.set(0, 1, 0);
      d.normalize();
      if (hr(i, 104) < 0.32) { d.addScaledVector(band, -d.dot(band) * 0.88).normalize(); }
      d.multiplyScalar(2800).toArray(pos, i * 3);
      const big = Math.pow(hr(i, 105), 5);
      size[i] = 1.1 + big * 3.2 + hr(i, 106) * 0.7;
      const c = tints[Math.floor(hr(i, 107) * tints.length)].clone().multiplyScalar(0.28 + Math.pow(hr(i, 108), 2.5) * 0.9 + big * 0.6);
      c.toArray(col, i * 3);
      ph[i] = hr(i, 109);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
    starMat = new THREE.ShaderMaterial({
      vertexShader: STAR_VS, fragmentShader: STAR_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uPR: { value: 1 }, uTime: { value: 0 } },
    });
    stars = new THREE.Points(g, starMat);
    stars.frustumCulled = false;
    stars.renderOrder = -9;
    W.scene.add(sky, stars);
  }

  // ------------------------------------------------------------ geometry helpers (position + colour only, flat)
  function colored(geo, color, m4) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (m4) g.applyMatrix4(m4);
    const pos = g.getAttribute('position');
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', pos);
    const col = new Float32Array(pos.count * 3);
    const c = color && color.isColor ? color : C(color);
    for (let i = 0; i < pos.count; i++) c.toArray(col, i * 3);
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return out;
  }
  const _m4 = new THREE.Matrix4(), _q4 = new THREE.Quaternion(), _e4 = new THREE.Euler();
  function xf(px, py, pz, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
    return new THREE.Matrix4().compose(new V3(px, py, pz), _q4.setFromEuler(_e4.set(rx, ry, rz)), new V3(sx, sy, sz));
  }
  function mergeLit(list) {
    const g = BufferGeometryUtils.mergeGeometries(list);
    g.computeVertexNormals();
    return g;
  }

  // ------------------------------------------------------------ planet shader: lit by the Sun's real position + discovery tint
  const PLANET_VS = `
    varying vec3 vCol;
    varying vec3 vWP;
    void main() {
      vec4 p = vec4(position, 1.0);
      #ifdef USE_INSTANCING
        p = instanceMatrix * p;
      #endif
      vec4 wp = modelMatrix * p;
      vWP = wp.xyz;
      vCol = vec3(1.0);
      #ifdef USE_COLOR
        vCol = color;
      #endif
      #ifdef USE_INSTANCING_COLOR
        vCol *= instanceColor;
      #endif
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`;
  const PLANET_FS = `
    uniform vec3 uSun;
    uniform vec3 uAmb;
    uniform float uReveal;
    uniform float uFlash;
    uniform float uOpacity;
    uniform float uTwoSide;
    varying vec3 vCol;
    varying vec3 vWP;
    void main() {
      vec3 n = normalize(cross(dFdx(vWP), dFdy(vWP)));
      vec3 V = normalize(cameraPosition - vWP);
      if (dot(n, V) < 0.0) n = -n;
      vec3 L = normalize(uSun - vWP);
      float nl = dot(n, L);
      if (uTwoSide > 0.5) nl = abs(nl) * 0.8 + 0.2;   // thin rings scatter light through: lit from either side
      float diff = smoothstep(-0.14, 0.95, nl);
      vec3 col = vCol;
      float g = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(g) * vec3(0.36, 0.40, 0.56), col, uReveal);
      vec3 c = col * (uAmb + diff * vec3(1.0, 0.96, 0.9));
      float rim = pow(1.0 - max(dot(n, V), 0.0), 3.0);
      c += col * rim * 0.16 + vec3(0.55, 0.78, 1.0) * uFlash;
      gl_FragColor = vec4(c, uOpacity);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;
  const SUNU = { value: new V3() }, AMBU = { value: new V3(0.05, 0.06, 0.13) };
  function planetMat({ opacity = 1, side = THREE.FrontSide } = {}) {
    return new THREE.ShaderMaterial({
      vertexShader: PLANET_VS, fragmentShader: PLANET_FS, vertexColors: true, side,
      uniforms: { uSun: SUNU, uAmb: AMBU, uReveal: { value: 1 }, uFlash: { value: 0 }, uOpacity: { value: opacity }, uTwoSide: { value: side === THREE.DoubleSide ? 1 : 0 } },
      transparent: opacity < 1, depthWrite: opacity >= 1,
    });
  }

  // ------------------------------------------------------------ solar system
  const B = {};                      // name -> body record
  const ECL = { n: new V3(), e1: new V3(), e3: new V3(), q: new THREE.Quaternion() };
  let sys = null, orbitLines = null, earthDot = null, glowTex = null, beaconTex = null;
  const belts = [];
  const satRings = { earth: [], jupiter: [], uranus: [], neptune: [] };
  let station = null, helios = null, saturnRing = null, venusClouds = null;

  function makeBeaconTex() {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const x = cv.getContext('2d');
    const g = x.createRadialGradient(64, 64, 4, 64, 64, 64);
    g.addColorStop(0, 'rgba(140,220,255,0.95)');
    g.addColorStop(0.35, 'rgba(90,170,255,0.45)');
    g.addColorStop(1, 'rgba(60,120,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, 128, 128);
    x.strokeStyle = 'rgba(220,245,255,0.9)'; x.lineWidth = 5;
    x.beginPath(); for (let i = 0; i <= 6; i++) { const a = (i / 6) * TAU + Math.PI / 6; x[i ? 'lineTo' : 'moveTo'](64 + Math.cos(a) * 40, 64 + Math.sin(a) * 40); } x.stroke();
    x.fillStyle = '#ffffff'; x.font = 'bold 54px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText('?', 64, 67);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  /** register a body: group (moves/spins, machines parent here) + vis (visual meshes, bounces on reveal) */
  function addBody(name, { R: rad, tilt = 0, tiltAxis = 0, spinW = 0.02, dot = '#ffffff', view = 4 } = {}) {
    const group = new THREE.Group();
    group.name = name;
    const vis = new THREE.Group();
    group.add(vis);
    sys.add(group);
    const tiltQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.cos(tiltAxis) * tilt, 0, Math.sin(tiltAxis) * tilt));
    const b = { name, group, vis, R: rad, tiltQ, spin: hr(name.length, 401) * TAU, spinW, mats: [], glows: [], explored: true, reveal: 1, view,
      orb: ORB[name], beacon: null, dot: null, recs: [], used: [], minD: clamp(rad * 0.3, 0.55, 1.1) };
    B[name] = b;
    W.bodies[name] = group;
    W.bodyRadius[name] = rad;
    // far-away marker dot (fixed screen size) and "?" beacon
    const dm = new THREE.SpriteMaterial({ map: glowTex, color: C(dot).multiplyScalar(0.9), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false, sizeAttenuation: false, opacity: 0 });
    b.dot = new THREE.Sprite(dm);
    b.dot.scale.setScalar(0.022);
    b.dot.renderOrder = 4;
    sys.add(b.dot);
    const bm = new THREE.SpriteMaterial({ map: beaconTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false, opacity: 0.9 });
    b.beacon = new THREE.Sprite(bm);
    b.beacon.renderOrder = 6;
    b.beaconBase = Math.max(rad * 1.3, 5);
    sys.add(b.beacon);
    return b;
  }
  function bodyMesh(b, geo, mat) {
    const m = new THREE.Mesh(geo, mat || planetMat());
    m.castShadow = false; m.receiveShadow = false;
    if (m.material.uniforms && m.material.uniforms.uReveal) b.mats.push(m.material);
    b.vis.add(m);
    return m;
  }
  function sphereRecs(b, recs, filter) {
    for (const r of recs) if (!filter || filter(r)) b.recs.push({ c: r.cen.clone(), n: r.n.clone() });
  }

  function latOf(d) { return Math.asin(clamp(d.y, -1, 1)) / DEG; }
  function lonOf(d) { return Math.atan2(d.x, d.z) / DEG; }

  function buildMercury() {
    const b = addBody('mercury', { R: ORB.mercury.R, spinW: 0.015, dot: '#b9b2ad', view: 4.4 });
    const RR = b.R;
    const cr = [];
    for (let i = 0; i < 14; i++) cr.push({ d: new V3(hr(i, 411) * 2 - 1, hr(i, 412) * 2 - 1, hr(i, 413) * 2 - 1).normalize(), r: 0.18 + hr(i, 414) * 0.28, k: 0.06 + hr(i, 415) * 0.08 });
    const s = facetSphere(4, (d, id) => {
      jitterDir(d, id, 416, 0.04);
      let r = RR * (1 + (hr(id, 417) - 0.5) * 0.05);
      for (const c of cr) { const a = d.angleTo(c.d); if (a < c.r) r -= RR * c.k * (1 - (a / c.r) ** 2); else if (a < c.r * 1.35) r += RR * c.k * 0.3; }
      return d.multiplyScalar(r);
    }, (fi, cen, c) => {
      const dn = cen.clone().normalize();
      c.set('#a39a93').lerp(_cc.set('#8a817c'), hr(fi, 418));
      if (fbm(dn, 1.6, 4) > 0.55) c.lerp(_cc.set('#6d6560'), 0.6);
      for (const k of cr) if (dn.angleTo(k.d) < k.r * 0.8) { c.lerp(_cc.set('#4f4844'), 0.55); break; }
      if (hr(fi, 419) > 0.93) c.lerp(_cc.set('#d8cfc4'), 0.5);
    });
    bodyMesh(b, s.geo);
    sphereRecs(b, s.recs);
  }

  function buildVenus() {
    const b = addBody('venus', { R: ORB.venus.R, spinW: -0.01, tilt: 0.05, dot: '#f2d58c', view: 4.3 });
    const RR = b.R;
    const s = facetSphere(4, (d, id) => jitterDir(d, id, 421, 0.035).multiplyScalar(RR * (1 + (hr(id, 422) - 0.5) * 0.04)), (fi, cen, c) => {
      const dn = cen.clone().normalize();
      const sw = fbm(dn, 2.2, 3) + Math.sin(latOf(dn) * 0.12 + fbm(dn, 1.3, 9) * 4) * 0.15;
      c.set('#e7c27a').lerp(_cc.set('#f6dea0'), clamp(sw, 0, 1));
      if (hr(fi, 423) > 0.9) c.lerp(_cc.set('#c99a52'), 0.45);
    });
    bodyMesh(b, s.geo);
    sphereRecs(b, s.recs);
    // faceted cloud shell (partial, translucent)
    const geos = [];
    for (let i = 0; i < 26; i++) {
      const d = new V3(hr(i, 424) * 2 - 1, (hr(i, 425) * 2 - 1) * 0.75, hr(i, 426) * 2 - 1).normalize();
      const g = new THREE.IcosahedronGeometry(RR * (0.3 + hr(i, 427) * 0.22), 0);
      const q = new THREE.Quaternion().setFromUnitVectors(UP, d);
      const m = new THREE.Matrix4().compose(d.clone().multiplyScalar(RR * 1.08), q, new V3(1.5, 0.42, 1.2));
      geos.push(colored(g, C('#fff4d6').lerp(C('#f0d79a'), hr(i, 428)), m));
    }
    const cm = planetMat({ opacity: 0.8 });
    venusClouds = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(geos), cm);
    b.mats.push(cm);
    b.vis.add(venusClouds);
    // floating cloud-city spots above the shell
    b.cloud = [];
    for (let i = 0; i < 40; i++) {
      const y = 1 - ((i + 0.5) / 40) * 2, rr = Math.sqrt(1 - y * y), th = i * 2.399963;
      const d = new V3(Math.cos(th) * rr, y * 0.8, Math.sin(th) * rr).normalize();
      b.cloud.push({ c: d.clone().multiplyScalar(RR * 1.42), n: d });
    }
  }

  function buildMars() {
    const b = addBody('mars', { R: ORB.mars.R, spinW: 0.02, tilt: 0.44, dot: '#ff7a4d', view: 4.3 });
    const RR = b.R;
    const olympus = new V3(-0.6, 0.32, 0.73).normalize();
    const s = facetSphere(5, (d, id) => {
      jitterDir(d, id, 431, 0.04);
      let r = RR * (1 + (fbm(d, 2.4, 2) - 0.5) * 0.08);
      const a = d.angleTo(olympus);
      if (a < 0.32) r += RR * 0.09 * (1 - a / 0.32);
      return d.multiplyScalar(r);
    }, (fi, cen, c) => {
      const dn = cen.clone().normalize(), lat = latOf(dn), lon = lonOf(dn);
      c.set('#d0603f').lerp(_cc.set('#e2804f'), hr(fi, 432));
      const fm = fbm(dn, 1.7, 6);
      if (fm > 0.53) c.lerp(_cc.set('#8a3a26'), 0.7);
      else if (fm < 0.4) c.lerp(_cc.set('#eea576'), 0.45);
      if (Math.abs(lat + 6 + Math.sin(lon * DEG * 3) * 2) < 4 && lon > -40 && lon < 70) c.lerp(_cc.set('#6e2c1f'), 0.7);
      if (dn.angleTo(olympus) < 0.2) c.lerp(_cc.set('#b9573a'), 0.5);
      if (Math.abs(lat) > 66 - fbm(dn, 3, 5) * 10) c.set('#f7efe8').lerp(_cc.set('#dfe6f0'), hr(fi, 433) * 0.6);
    });
    bodyMesh(b, s.geo);
    sphereRecs(b, s.recs, (r) => Math.abs(r.n.y) < 0.86);
  }

  function bandedSphere(b, n, bands, extra) {
    const RR = b.R;
    return facetSphere(n, (d, id) => jitterDir(d, id, 441 + n, 0.02).multiplyScalar(RR * (1 + (hr(id, 442) - 0.5) * 0.025)), (fi, cen, c) => {
      const dn = cen.clone().normalize();
      const lat = latOf(dn) + (fbm(dn, 2.6, 7) - 0.5) * 6;
      const t = (lat + 90) / 180 * bands.length;
      const i = clamp(Math.floor(t), 0, bands.length - 1);
      c.copy(bands[i]).lerp(bands[Math.min(bands.length - 1, i + 1)], clamp((t - i - 0.75) * 4, 0, 1) * 0.5);
      c.multiplyScalar(0.94 + hr(fi, 443) * 0.12);
      if (extra) extra(dn, c, fi);
    });
  }
  function buildJupiter() {
    const b = addBody('jupiter', { R: ORB.jupiter.R, spinW: 0.06, tilt: 0.05, dot: '#f0c38e', view: 3.6 });
    const cols = ['#efe2c8', '#d9a978', '#f3e7cf', '#c9875a', '#f6ead2', '#b9764e', '#f4e4c4', '#d8a06c', '#fbf0da', '#c98a60', '#ecd6b2', '#d5a77b', '#e8dcc6'].map(C);
    const spot = new V3(Math.cos(-22 * DEG) * Math.sin(40 * DEG), Math.sin(-22 * DEG), Math.cos(-22 * DEG) * Math.cos(40 * DEG));
    const s = bandedSphere(b, 6, cols, (dn, c) => {
      const a = dn.angleTo(spot);
      if (a < 0.2) c.set(a < 0.12 ? '#d2553a' : '#e88a5c');
    });
    const m = bodyMesh(b, s.geo);
    m.scale.set(1, 0.93, 1);
    addSatRings('jupiter', b.group, [[b.R * 1.75, 0.35, 0.3, 0.05, 20], [b.R * 2.05, -0.25, 1.9, -0.04, 22]], '#ffd9a8');
  }
  function buildSaturn() {
    const b = addBody('saturn', { R: ORB.saturn.R, spinW: 0.055, tilt: 0.47, tiltAxis: 0.6, dot: '#f3dd9a', view: 5.2 });
    const cols = ['#e0bd78', '#f0d595', '#c99853', '#ecd193', '#b98544', '#f3dca2', '#d2a462', '#e8c886', '#c28f4f', '#efd59a'].map(C);
    const s = bandedSphere(b, 5, cols);
    const m = bodyMesh(b, s.geo);
    m.scale.set(1, 0.9, 1);
    // flat low-poly rings: three bands with a dark gap (own group: helium platforms ride on it)
    saturnRing = new THREE.Group();
    saturnRing.name = 'saturnRing';
    const geos = [];
    const bands = [[1.32, 1.58, '#a08a66', 3], [1.6, 1.94, '#e8cf98', 4], [2.0, 2.3, '#c8ab78', 3]];
    for (const [r0, r1, col, rs] of bands) {
      const g = new THREE.RingGeometry(b.R * r0, b.R * r1, 56, rs).toNonIndexed();
      const pos = g.getAttribute('position'), arr = new Float32Array(pos.count * 3), cc = new THREE.Color();
      for (let i = 0; i < pos.count; i += 3) {
        const rr = Math.hypot(pos.getX(i), pos.getY(i)) / b.R;
        cc.set(col).multiplyScalar(0.84 + hr(i, 451) * 0.22 + Math.sin(rr * 40) * 0.05);
        for (let k = 0; k < 3; k++) cc.toArray(arr, (i + k) * 3);
      }
      const og = new THREE.BufferGeometry();
      og.setAttribute('position', pos);
      og.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      og.rotateX(-Math.PI / 2);
      geos.push(og);
    }
    const rm = planetMat({ side: THREE.DoubleSide });
    const ringMesh = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(geos), rm);
    b.mats.push(rm);
    saturnRing.add(ringMesh);
    b.vis.add(saturnRing);
    b.ringSlots = [];
    [[1.48, 14], [1.78, 18], [2.15, 22]].forEach(([k, n], j) => {
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + j * 0.4;
        b.ringSlots.push({ c: new V3(Math.cos(a) * b.R * k, 0.06, Math.sin(a) * b.R * k), n: UP.clone() });
      }
    });
    b.ringOrder = spreadOrder(b.ringSlots.length);
    b.ringTaken = new Set();
  }
  function buildUranus() {
    const b = addBody('uranus', { R: ORB.uranus.R, spinW: 0.04, tilt: 1.7, tiltAxis: 0.2, dot: '#9ff0ff', view: 4.6 });
    const cols = ['#a6ecf2', '#b6f2f5', '#9de3ec', '#c1f5f7', '#a8eaf0', '#b0eef3'].map(C);
    const s = bandedSphere(b, 4, cols);
    bodyMesh(b, s.geo);
    const g = new THREE.RingGeometry(b.R * 1.55, b.R * 1.72, 48, 1);
    g.rotateX(-Math.PI / 2);
    const rm = planetMat({ opacity: 0.55, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(colored(g, '#6c8fa8'), rm);
    b.mats.push(rm);
    b.vis.add(ring);
    addSatRings('uranus', b.group, [[b.R * 2.1, 0.5, 0.4, 0.06, 16]], '#bff6ff');
  }
  function buildNeptune() {
    const b = addBody('neptune', { R: ORB.neptune.R, spinW: 0.045, tilt: 0.5, tiltAxis: 2.2, dot: '#5d86ff', view: 4.4 });
    const cols = ['#2f56d8', '#3a66e6', '#2a4cc4', '#4572ee', '#3159d6', '#3d68e2'].map(C);
    const spot = new V3(Math.cos(-20 * DEG) * Math.sin(-30 * DEG), Math.sin(-20 * DEG), Math.cos(-20 * DEG) * Math.cos(-30 * DEG));
    const s = bandedSphere(b, 4, cols, (dn, c, fi) => {
      if (dn.angleTo(spot) < 0.22) c.set('#1b2f8c');
      else if (hr(fi, 461) > 0.94) c.lerp(_cc.set('#dff0ff'), 0.7);
    });
    bodyMesh(b, s.geo);
    addSatRings('neptune', b.group, [[b.R * 2.1, -0.45, 1.2, -0.05, 16]], '#a8c4ff');
  }
  function buildPluto() {
    const b = addBody('pluto', { R: ORB.pluto.R, spinW: 0.02, tilt: 0.3, dot: '#e8c9a6', view: 5.2 });
    const lobes = [[-14, 12, 17], [12, 12, 17], [0, -6, 13], [0, -16, 8]].map(([lo, la, r]) => ({ d: llDir(la, lo), r: r * DEG }));
    const s = facetSphere(3, (d, id) => jitterDir(d, id, 471, 0.045).multiplyScalar(b.R * (1 + (hr(id, 472) - 0.5) * 0.06)), (fi, cen, c) => {
      const dn = cen.clone().normalize();
      c.set('#c99b6e').lerp(_cc.set('#b07e57'), hr(fi, 473));
      if (fbm(dn, 2, 11) > 0.58) c.lerp(_cc.set('#7a4f36'), 0.55);
      if (lobes.some((l) => dn.angleTo(l.d) < l.r)) c.set('#f6f1ea').lerp(_cc.set('#e9e2da'), hr(fi, 474));
    });
    bodyMesh(b, s.geo);
    sphereRecs(b, s.recs);
  }

  /** rock geometry with per-face colours (hero asteroids) */
  function rockGeo(rad, seed, cols) {
    const s = facetSphere(2, (d, id) => {
      jitterDir(d, id, seed, 0.12);
      const r = rad * (0.72 + fbm(d, 1.8, seed * 0.37) * 0.55);
      return d.multiplyScalar(r).multiply(new V3(1.25, 0.82, 1));
    }, (fi, cen, c) => {
      c.copy(cols[Math.floor(hr(fi, seed + 1) * cols.length)]);
      if (hr(fi, seed + 2) > 0.85) c.multiplyScalar(0.7);
    });
    return s;
  }
  function buildBelt(name, { r0, r1, h, count, cols, sizes, heroCols, dot }) {
    const b = addBody(name, { R: ORB[name].R, spinW: 0.004, dot, view: 3.4 });
    b.rocks = [];
    // hero rocks around the cluster origin (spots live on these)
    const HERO = [[0, 0, 0, 2.6], [6.5, 1.4, -3.4, 1.8], [-5.6, -1.2, 4.2, 2.0], [3.2, -2.4, 6.4, 1.4], [-7.4, 2.2, -3.8, 1.6], [8.4, -1.4, 3.6, 1.25], [-2.4, 3.2, -7.2, 1.5]];
    HERO.forEach(([x, y, z, rr], i) => {
      const s = rockGeo(rr, 480 + i * 7 + name.length, heroCols);
      const holder = new THREE.Group();
      holder.position.set(x, y, z);
      holder.rotation.set(hr(i, 481) * 0.6, hr(i, 482) * TAU, hr(i, 483) * 0.6);
      const mesh = new THREE.Mesh(s.geo, b.rockMat || (b.rockMat = planetMat()));
      if (!b.mats.includes(b.rockMat)) b.mats.push(b.rockMat);
      holder.add(mesh);
      b.vis.add(holder);
      const recs = s.recs.filter((r) => r.n.y > 0.1).map((r) => ({ c: r.cen.clone(), n: r.n.clone() }));
      b.rocks.push({ holder, recs, used: [], spinW: (hr(i, 484) - 0.5) * 0.08 });
    });
    // local debris field
    const dg = new THREE.IcosahedronGeometry(1, 0);
    const dgeo = colored(dg, '#ffffff');
    const deb = new THREE.InstancedMesh(dgeo, b.rockMat, 140);
    const dm = new THREE.Object3D(), dc = new THREE.Color();
    for (let i = 0; i < 140; i++) {
      const a = hr(i, 491) * TAU, rr = 7 + hr(i, 492) * 22;
      dm.position.set(Math.cos(a) * rr, (hr(i, 493) - 0.5) * 9, Math.sin(a) * rr);
      dm.rotation.set(hr(i, 494) * TAU, hr(i, 495) * TAU, 0);
      dm.scale.set(1, 0.7, 0.85).multiplyScalar(0.15 + Math.pow(hr(i, 496), 2.4) * 0.9);
      dm.updateMatrix();
      deb.setMatrixAt(i, dm.matrix);
      deb.setColorAt(i, dc.copy(cols[i % cols.length]));
    }
    deb.frustumCulled = false;
    b.vis.add(deb);
    // the full belt ring (instanced, rotates with the cluster)
    const ring = new THREE.Group();
    ring.name = name + 'Belt';
    sys.add(ring);
    const geos = [new THREE.IcosahedronGeometry(1, 0), new THREE.DodecahedronGeometry(1, 0)].map((g) => {
      const ng = colored(g, '#ffffff');
      const p = ng.getAttribute('position');
      for (let i = 0; i < p.count; i++) { const k = 0.8 + hr(Math.round(p.getX(i) * 97 + p.getY(i) * 31 + p.getZ(i) * 13), 497) * 0.4; p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.8, p.getZ(i) * k); }
      return ng;
    });
    const mat = planetMat();
    b.mats.push(mat);
    // keep the space around co-orbiting bodies (mining cluster, Relic Station) clear of big belt rocks
    const clear = [[ORB[name].p, ORB[name].r, 16]];
    if (name === 'asteroids') clear.push([ORB.station.p, ORB.station.r, 30]);
    const cp = clear.map(([a, r, d]) => [new V3(Math.cos(a) * r, 0, Math.sin(a) * r), d]);
    geos.forEach((g, gi) => {
      const n = Math.floor(count / 2);
      const im = new THREE.InstancedMesh(g, mat, n);
      let k = 0;
      for (let i = 0; i < n * 3 && k < n; i++) {
        const s = gi * 100000 + i;
        const a = hr(s, 501) * TAU;
        const u = (hr(s, 502) + hr(s, 503) + hr(s, 504)) / 3;
        const rr = r0 + (r1 - r0) * u;
        dm.position.set(Math.cos(a) * rr, ((hr(s, 505) + hr(s, 506)) - 1) * h, Math.sin(a) * rr);
        if (cp.some(([c, d]) => dm.position.distanceTo(c) < d)) continue;
        dm.rotation.set(hr(s, 507) * TAU, hr(s, 508) * TAU, hr(s, 509) * TAU);
        dm.scale.setScalar(sizes[0] + Math.pow(hr(s, 510), 3) * (sizes[1] - sizes[0]));
        dm.updateMatrix();
        im.setMatrixAt(k, dm.matrix);
        im.setColorAt(k, dc.copy(cols[Math.floor(hr(s, 511) * cols.length)]).multiplyScalar(0.8 + hr(s, 512) * 0.35));
        k++;
      }
      im.count = k;
      im.frustumCulled = false;
      ring.add(im);
    });
    belts.push({ ring, name });
    b.belt = ring;
  }

  // ------------------------------------------------------------ satellite orbit rings (Earth + gas giants)
  function spreadOrder(n) {
    const idx = [...Array(n).keys()];
    return idx.sort((a, b) => ((a * 0.6180339) % 1) - ((b * 0.6180339) % 1));
  }
  /** rings: [[radius, tiltX, tiltY, spinSpeed, slots]] */
  function addSatRings(key, parent, rings, color) {
    for (const [rad, tx, ty, w, n] of rings) {
      const g = new THREE.Group();
      g.rotation.set(tx, ty, 0);
      const spin = new THREE.Group();
      g.add(spin);
      parent.add(g);
      const pts = [];
      for (let i = 0; i <= 96; i++) { const a = (i / 96) * TAU; pts.push(new V3(Math.cos(a) * rad, 0, Math.sin(a) * rad)); }
      const lm = new THREE.LineBasicMaterial({ color: C(color), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lm);
      line.visible = false;
      g.add(line);
      const slots = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU;
        const d = new V3(Math.cos(a), 0, Math.sin(a));
        slots.push({ c: d.clone().multiplyScalar(rad), n: d });
      }
      satRings[key].push({ g, spin, w, line, slots, order: spreadOrder(n), taken: new Set() });
    }
  }

  // ------------------------------------------------------------ Relic Station (alien derelict, 3 tiers, 9 monument slots)
  function buildStation() {
    const b = addBody('station', { R: ORB.station.R, spinW: 0.025, dot: '#c08bff', view: 5.4 });
    b.minD = 0.8;
    const hull = [], rune = [], core = [];
    const H1 = C('#4a3878'), H2 = C('#33275a'), H3 = C('#5e4896'), H4 = C('#7a62b8');
    const R1 = C('#c48bff'), R2 = C('#62e8ff');
    const tiers = [{ y: 0, r: 5.2, h: 0.9, rot: 0 }, { y: 4.6, r: 3.5, h: 0.7, rot: Math.PI / 6 }, { y: 8.4, r: 2.1, h: 0.6, rot: 0 }];
    tiers.forEach((t, ti) => {
      hull.push(colored(new THREE.CylinderGeometry(t.r, t.r * 0.8, t.h, 6), ti === 1 ? H3 : H1, xf(0, t.y, 0, 0, t.rot)));
      hull.push(colored(new THREE.CylinderGeometry(t.r * 0.86, t.r * 0.86, 0.12, 6), H4, xf(0, t.y + t.h / 2 + 0.05, 0, 0, t.rot)));
      // glowing hex rim on the top lip
      rune.push(colored(new THREE.TorusGeometry(t.r * 0.985, 0.07, 3, 6), ti === 2 ? R2 : R1, xf(0, t.y + t.h / 2 + 0.02, 0, -Math.PI / 2, 0, t.rot + Math.PI / 6)));
      // rune glyphs on every side face
      for (let s = 0; s < 6; s++) {
        const a = t.rot + Math.PI / 6 + (s / 6) * TAU, ap = t.r * 0.9 * Math.cos(Math.PI / 6) + 0.03;
        const nx = Math.sin(a), nz = Math.cos(a);
        for (let k = 0; k < 3; k++) {
          const off = (k - 1) * t.r * 0.28, tall = hr(ti * 40 + s * 3 + k, 521) > 0.5;
          const px = nx * ap + nz * off, pz = nz * ap - nx * off;
          rune.push(colored(new THREE.BoxGeometry(tall ? 0.1 : 0.32, tall ? t.h * 0.6 : 0.1, 0.05), (s + k) % 3 ? R1 : R2, xf(px, t.y, pz, 0, a)));
        }
      }
    });
    // pillars between tiers
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU + Math.PI / 6;
      hull.push(colored(new THREE.CylinderGeometry(0.32, 0.5, 4.2, 4), H2, xf(Math.sin(a) * 2.5, 2.3, Math.cos(a) * 2.5, 0, a)));
      const a2 = a + Math.PI / 3;
      hull.push(colored(new THREE.CylinderGeometry(0.22, 0.36, 3.4, 4), H2, xf(Math.sin(a2) * 1.5, 6.6, Math.cos(a2) * 1.5, 0, a2)));
    }
    // inverted crystal keel + side shards
    hull.push(colored(new THREE.ConeGeometry(3.4, 7.5, 6), H2, xf(0, -4.4, 0, Math.PI, 0, 0)));
    hull.push(colored(new THREE.ConeGeometry(1.4, 4, 6), H3, xf(0, -9.2, 0, Math.PI, Math.PI / 6, 0)));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU;
      hull.push(colored(new THREE.OctahedronGeometry(1, 0), i % 2 ? H3 : H1, xf(Math.sin(a) * 4.6, -2.2, Math.cos(a) * 4.6, 0.5, a, 0, 0.45, 1.9, 0.45)));
      rune.push(colored(new THREE.OctahedronGeometry(0.22, 0), R2, xf(Math.sin(a) * 4.6, -4.3, Math.cos(a) * 4.6)));
    }
    // docking arms (12 dock spots at their tips)
    b.docks = [];
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU;
      const sx = Math.sin(a), sz = Math.cos(a);
      hull.push(colored(new THREE.BoxGeometry(0.8, 0.36, 3.8), H2, xf(sx * 6.7, -0.1, sz * 6.7, 0, a)));
      hull.push(colored(new THREE.CylinderGeometry(1.05, 1.05, 0.34, 6), H3, xf(sx * 9.0, -0.1, sz * 9.0, 0, a)));
      rune.push(colored(new THREE.TorusGeometry(0.95, 0.05, 3, 6), R2, xf(sx * 9.0, 0.09, sz * 9.0, -Math.PI / 2, 0, a + Math.PI / 6)));
      b.docks.push({ c: new V3(sx * 9.0, 0.08, sz * 9.0), n: UP.clone() });
      b.docks.push({ c: new V3(sx * 9.0, -0.28, sz * 9.0), n: new V3(0, -1, 0) });
      b.docks.push({ c: new V3(sx * 6.4 + sz * 0, 0.08, sz * 6.4), n: UP.clone() });
    }
    b.dockOrder = spreadOrder(b.docks.length);
    b.dockTaken = new Set();
    // the 9 monument slots: floor 1 (4 corners), floor 2 (4), floor 3 (1 on top)
    const slotDefs = [];
    for (let i = 0; i < 4; i++) { const a = Math.PI / 4 + (i / 4) * TAU; slotDefs.push([Math.sin(a) * 3.3, tiers[0].y + tiers[0].h / 2 + 0.11, Math.cos(a) * 3.3]); }
    for (let i = 0; i < 4; i++) { const a = (i / 4) * TAU; slotDefs.push([Math.sin(a) * 2.25, tiers[1].y + tiers[1].h / 2 + 0.11, Math.cos(a) * 2.25]); }
    slotDefs.push([0, tiers[2].y + tiers[2].h / 2 + 0.11, 0]);
    W.stationSlots.length = 0;
    MONUMENT_ORDER.forEach((id, i) => {
      const d = slotDefs[Math.min(i, slotDefs.length - 1)];
      const o = new THREE.Object3D();
      o.name = 'slot_' + id;
      o.position.set(d[0], d[1], d[2]);
      o.userData.monument = id;
      o.userData.floor = MONUMENTS[id].floor;
      b.group.add(o);
      W.stationSlots.push(o);
      rune.push(colored(new THREE.TorusGeometry(i === 8 ? 1.0 : 0.85, 0.05, 3, 6), i < 4 ? R1 : R2, xf(d[0], d[1] - 0.06, d[2], -Math.PI / 2, 0, Math.PI / 6)));
      hull.push(colored(new THREE.CylinderGeometry(i === 8 ? 0.95 : 0.8, i === 8 ? 1.05 : 0.9, 0.12, 6), H2, xf(d[0], d[1] - 0.1, d[2])));
    });
    b.slotTaken = new Set();
    // pulsing cores between floors
    core.push(colored(new THREE.OctahedronGeometry(1.15, 0), '#d690ff', xf(0, 2.3, 0)));
    core.push(colored(new THREE.OctahedronGeometry(0.7, 0), '#7ff0ff', xf(0, 6.6, 0, 0, Math.PI / 4)));
    const hullMat = planetMat();
    bodyMesh(b, mergeLit(hull), hullMat);
    const runeMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(1.9, 1.9, 1.9), toneMapped: false });
    runeMat.userData.base = runeMat.color.clone();
    b.glows.push(runeMat);
    b.vis.add(new THREE.Mesh(BufferGeometryUtils.mergeGeometries(rune), runeMat));
    const coreMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(2.2, 2.2, 2.2), toneMapped: false });
    coreMat.userData.base = coreMat.color.clone();
    b.glows.push(coreMat);
    b.core = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(core), coreMat);
    b.vis.add(b.core);
    // drifting debris shards around the derelict
    const sh = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU + hr(i, 531), rr = 11 + hr(i, 532) * 4;
      sh.push(colored(new THREE.TetrahedronGeometry(0.5 + hr(i, 533) * 0.7, 0), i % 3 ? H1 : H3, xf(Math.sin(a) * rr, (hr(i, 534) - 0.5) * 8, Math.cos(a) * rr, hr(i, 535) * 3, hr(i, 536) * 3, 0, 1, 1.8, 0.7)));
    }
    b.shards = new THREE.Mesh(BufferGeometryUtils.mergeGeometries(sh), hullMat);
    b.vis.add(b.shards);
    station = b;
  }

  // ------------------------------------------------------------ Helios Command (sun-skimming station, module slots)
  function buildHelios() {
    const b = addBody('helios', { R: ORB.helios.R, spinW: 0, dot: '#ffd27a', view: 6.2 });
    b.minD = 0.8;
    const hull = [], glow = [];
    const S1 = C('#f3d38a'), S2 = C('#fff1c8'), M1 = C('#d7dce6'), M2 = C('#9aa4b8'), M3 = C('#6c7690');
    // heat shield facing the Sun (+Z)
    hull.push(colored(new THREE.CylinderGeometry(3.6, 3.6, 0.3, 6), S1, xf(0, 0, 2.4, Math.PI / 2)));
    hull.push(colored(new THREE.CylinderGeometry(2.6, 3.2, 0.25, 6), S2, xf(0, 0, 2.66, Math.PI / 2)));
    glow.push(colored(new THREE.TorusGeometry(3.62, 0.09, 3, 6), '#ffb347', xf(0, 0, 2.4, 0, 0, Math.PI / 2)));
    // spine + hab ring + radiators
    hull.push(colored(new THREE.BoxGeometry(0.8, 0.8, 6.4), M1, xf(0, 0, -1.0)));
    hull.push(colored(new THREE.TorusGeometry(2.3, 0.38, 4, 8), M1, xf(0, 0, -0.3, 0, 0, Math.PI / 8)));
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * TAU;
      hull.push(colored(new THREE.BoxGeometry(0.22, 0.22, 2.3), M2, xf(Math.cos(a) * 1.15, Math.sin(a) * 1.15, -0.3, 0, 0, a)));
    }
    for (const s of [-1, 1]) {
      hull.push(colored(new THREE.BoxGeometry(3.6, 0.08, 1.6), M3, xf(s * 2.4, 0, -3.0)));
      glow.push(colored(new THREE.BoxGeometry(3.6, 0.1, 0.08), '#ff8a3d', xf(s * 2.4, 0, -2.2)));
      glow.push(colored(new THREE.BoxGeometry(3.6, 0.1, 0.08), '#ff8a3d', xf(s * 2.4, 0, -3.8)));
    }
    hull.push(colored(new THREE.CylinderGeometry(0.9, 0.6, 1.0, 6), M2, xf(0, 0, -4.6, Math.PI / 2)));
    glow.push(colored(new THREE.CylinderGeometry(0.5, 0.5, 0.1, 6), '#7fe8ff', xf(0, 0, -5.15, Math.PI / 2)));
    for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; glow.push(colored(new THREE.OctahedronGeometry(0.12, 0), '#fff2a8', xf(Math.cos(a) * 2.68, Math.sin(a) * 2.68, -0.3))); }
    const hm = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.5, metalness: 0.35 });
    const hullMesh = new THREE.Mesh(mergeLit(hull), hm);
    b.vis.add(hullMesh);
    const gm = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(2, 2, 2), toneMapped: false });
    gm.userData.base = gm.color.clone();
    b.glows.push(gm);
    b.vis.add(new THREE.Mesh(BufferGeometryUtils.mergeGeometries(glow), gm));
    b.hullStd = hm;
    // 8 module slots: 6 around the hab ring (outward), 2 on the spine
    W.heliosSlots.length = 0;
    b.modules = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU + Math.PI / 6;
      const n = new V3(Math.cos(a), Math.sin(a), 0);
      b.modules.push({ c: new V3(n.x * 2.72, n.y * 2.72, -0.3), n });
    }
    b.modules.push({ c: new V3(0, 0.42, -2.4), n: UP.clone() }, { c: new V3(0, -0.42, -2.4), n: new V3(0, -1, 0) });
    for (const m of b.modules) {
      const o = new THREE.Object3D();
      o.position.copy(m.c);
      alignToNormal(o, m.n);
      b.group.add(o);
      W.heliosSlots.push(o);
    }
    b.modTaken = new Set();
    helios = b;
  }

  // ------------------------------------------------------------ orbit lines (one merged LineSegments)
  const ORBIT_LINES = ['mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto', 'helios'];
  const LSEG = 160;
  function buildOrbitLines() {
    const pos = new Float32Array(ORBIT_LINES.length * LSEG * 6), col = new Float32Array(ORBIT_LINES.length * LSEG * 6);
    ORBIT_LINES.forEach((name, k) => {
      const r = name === 'earth' ? SUN_DIST : ORB[name].r;
      for (let i = 0; i < LSEG; i++) {
        const a0 = (i / LSEG) * TAU, a1 = ((i + 1) / LSEG) * TAU, o = (k * LSEG + i) * 6;
        pos[o] = Math.cos(a0) * r; pos[o + 1] = 0; pos[o + 2] = Math.sin(a0) * r;
        pos[o + 3] = Math.cos(a1) * r; pos[o + 4] = 0; pos[o + 5] = Math.sin(a1) * r;
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    orbitLines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 1, depthWrite: false, blending: THREE.AdditiveBlending }));
    orbitLines.frustumCulled = false;
    orbitLines.visible = false;
    sys.add(orbitLines);
  }
  function paintOrbitLines() {
    if (!orbitLines) return;
    const col = orbitLines.geometry.getAttribute('color');
    const c = new THREE.Color();
    ORBIT_LINES.forEach((name, k) => {
      const ex = name === 'earth' || (B[name] && B[name].explored);
      if (name === 'earth') c.set('#57e3a0').multiplyScalar(0.42);
      else if (name === 'helios') c.set('#ffc466').multiplyScalar(ex ? 0.45 : 0.1);
      else c.set('#7aa6ff').multiplyScalar(ex ? 0.38 : 0.09);
      for (let i = 0; i < LSEG * 2; i++) c.toArray(col.array, (k * LSEG * 2 + i) * 3);
    });
    col.needsUpdate = true;
  }

  function buildSystem() {
    // ecliptic: the plane through the Sun that contains Earth (Earth sits at phase 0, radius SUN_DIST)
    const dir = W.sunDirection;
    ECL.n.copy(UP).addScaledVector(dir, -UP.dot(dir)).normalize();
    ECL.e1.copy(dir).negate();
    ECL.e3.crossVectors(ECL.e1, ECL.n).normalize();
    ECL.q.setFromRotationMatrix(new THREE.Matrix4().makeBasis(ECL.e1, ECL.n, ECL.e3));
    sys = new THREE.Group();
    sys.name = 'solarSystem';
    sys.position.copy(W.sun.position);
    sys.quaternion.copy(ECL.q);
    W.scene.add(sys);
    W.system = sys;
    glowTex = glowTexture();
    beaconTex = makeBeaconTex();
    buildHelios();
    buildMercury();
    buildVenus();
    buildMars();
    buildBelt('asteroids', { r0: 278, r1: 324, h: 7, count: 2600, sizes: [0.35, 2.1],
      cols: ['#8c7b69', '#6f6357', '#a08c73', '#5e554d', '#7d6e62'].map(C), heroCols: ['#8c7b69', '#7a6b5e', '#9b876f', '#6a5e53'].map(C), dot: '#d8b48a' });
    buildStation();
    buildJupiter();
    buildSaturn();
    buildUranus();
    buildNeptune();
    buildPluto();
    buildBelt('kuiper', { r0: 760, r1: 870, h: 16, count: 3000, sizes: [0.5, 3.2],
      cols: ['#9fb6c9', '#7f99b3', '#b9cadb', '#6f88a3', '#8f80a6'].map(C), heroCols: ['#d6e8f5', '#b5cde2', '#eef6fd', '#9fb6cf'].map(C), dot: '#bfe6ff' });
    buildOrbitLines();
    // Earth marker dot for far views
    earthDot = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: C('#58d8ff'), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false, sizeAttenuation: false, opacity: 0 }));
    earthDot.scale.setScalar(0.026);
    W.scene.add(earthDot);
    for (const name of SYS_BODIES) placeBody(name, 0);
    W.info.bodies = Object.keys(B).length;
  }
  const _bp = new V3();
  function placeBody(name, t) {
    const b = B[name], o = ORB[name];
    const a = o.p + o.w * t;
    b.group.position.set(Math.cos(a) * o.r, 0, Math.sin(a) * o.r);
    b.angle = a;
  }

  // ------------------------------------------------------------ discovery
  function applyReveal(b, k) {
    b.reveal = k;
    for (const m of b.mats) m.uniforms.uReveal.value = k;
    for (const g of b.glows) g.color.copy(g.userData.base).multiplyScalar(0.18 + 0.82 * k);
    if (b.hullStd) b.hullStd.color.setScalar(0.35 + 0.65 * k);
  }
  function syncDiscovery() {
    for (const name of SYS_BODIES) {
      const b = B[name];
      b.explored = G.places[name] === true;
      applyReveal(b, b.explored ? 1 : 0);
      b.vis.scale.setScalar(1);
      b.beaconK = b.explored ? 0 : 1;
    }
    paintOrbitLines();
  }
  /** colour a body in with a bounce, flash, shock ring and sparkles */
  function revealBody(name) {
    if (name === 'moon') {
      const mesh = W.moon.children[0];
      if (mesh) { mesh.userData.baseScale = new V3(1, 1, 1); boing(mesh, 0.35, 0.9); }
      const p = W.moon.position.clone();
      FX.ring(p, tA.copy(W.camera.position).sub(p).normalize(), { color: '#bfe0ff', radius: W.moonRadius * 3.4, life: 1.1 });
      FX.emit({ pos: p, count: 26, speed: 4.5, size: 0.22, life: 1.1, color: '#e8f6ff', glow: true, drag: 2, spread: W.moonRadius });
      return;
    }
    const b = B[name];
    if (!b) return;
    const k0 = b.reveal;
    b.explored = true;
    Tweens.add(1.5, (e) => applyReveal(b, lerp(k0, 1, e)), { ease: Ease.outCubic });
    Tweens.add(1.0, (e, k) => { for (const m of b.mats) m.uniforms.uFlash.value = 0.5 * (1 - k) * (1 - k); },
      { onDone: () => { for (const m of b.mats) m.uniforms.uFlash.value = 0; } });
    b.vis.scale.setScalar(0.55);
    Tweens.add(1.25, (e) => b.vis.scale.setScalar(Math.max(0.05, lerp(0.55, 1, e))), { ease: Ease.outElastic });
    Tweens.add(0.6, (e) => { b.beaconK = 1 - e; }, { ease: Ease.inQuad });
    const p = worldPosOf(b.group, null, new V3());
    const toCam = tA.copy(W.camera.position).sub(p).normalize().clone();
    FX.ring(p, toCam, { color: '#9fd8ff', radius: b.R * 3.6, life: 1.2 });
    Tweens.after(0.18, () => FX.ring(p, toCam, { color: '#ffe9a8', radius: b.R * 2.6, life: 0.9 }));
    FX.emit({ pos: p, count: 34, speed: b.R * 1.6, size: Math.max(0.2, b.R * 0.07), life: 1.3, color: '#dff4ff', colorEnd: '#7fc8ff', glow: true, drag: 1.6, spread: b.R * 0.9 });
    paintOrbitLines();
    applyLimits();
  }
  W.reveal = (name) => { if (B[name]) B[name].explored = false; revealBody(name); };

  // ------------------------------------------------------------ galaxy mode (separate scene, own bloom)
  const GSCALE = 6;                       // galaxy units per light-year (~25 ly => 150 units)
  const GAL_CAM = new V3(0, 150, 300);
  const NEB_FS = `
    uniform float uTime;
    varying vec3 vDir;
    float h31(vec3 p) {
      p = fract(p * 0.3183099 + 0.1);
      p *= 17.0;
      return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
    }
    float vn(vec3 x) {
      vec3 i = floor(x);
      vec3 f = fract(x);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(mix(h31(i), h31(i + vec3(1.0, 0.0, 0.0)), f.x), mix(h31(i + vec3(0.0, 1.0, 0.0)), h31(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
                 mix(mix(h31(i + vec3(0.0, 0.0, 1.0)), h31(i + vec3(1.0, 0.0, 1.0)), f.x), mix(h31(i + vec3(0.0, 1.0, 1.0)), h31(i + vec3(1.0, 1.0, 1.0)), f.x), f.y), f.z);
    }
    void main() {
      vec3 d = normalize(vDir);
      float n1 = vn(d * 2.6) * 0.5 + vn(d * 5.3 + 2.0) * 0.3 + vn(d * 11.0 + 5.0) * 0.2;
      float n2 = vn(d * 3.4 + 11.0) * 0.6 + vn(d * 8.0 + 7.0) * 0.4;
      float band = exp(-pow(d.y * 3.0 + (n2 - 0.5) * 1.1, 2.0));
      vec3 col = vec3(0.0016, 0.0019, 0.0055);
      col += vec3(0.060, 0.016, 0.085) * pow(n1, 3.0) * (0.45 + band * 1.6);
      col += vec3(0.008, 0.050, 0.070) * pow(n2, 4.0) * (0.3 + band * 2.0);
      col += vec3(0.030, 0.024, 0.040) * band * band;
      gl_FragColor = vec4(col, 1.0);
    }`;
  let gal = null, nebMat = null, galStarMat = null;
  function buildGalaxy() {
    const scene = new THREE.Scene();
    scene.background = C('#010206');
    const root = new THREE.Group();
    root.name = 'galaxyRoot';
    scene.add(root);
    scene.add(new THREE.AmbientLight('#8090e0', 0.85));
    const kl = new THREE.DirectionalLight('#fff0dc', 2.4);
    kl.position.set(120, 220, 160);
    scene.add(kl, new THREE.HemisphereLight('#c0d4ff', '#1e1438', 0.55));
    nebMat = new THREE.ShaderMaterial({ vertexShader: SKY_VS, fragmentShader: NEB_FS, side: THREE.BackSide, depthWrite: false, depthTest: false, uniforms: { uTime: { value: 0 } } });
    const neb = new THREE.Mesh(new THREE.SphereGeometry(3000, 32, 24), nebMat);
    neb.renderOrder = -10;
    neb.frustumCulled = false;
    scene.add(neb);
    // far stars + a flattened dusty disc of faint stars for depth
    const NS = 7000, NDISC = 5200, NT = NS + NDISC;
    const pos = new Float32Array(NT * 3), col = new Float32Array(NT * 3), size = new Float32Array(NT), ph = new Float32Array(NT);
    const d = new V3(), tints = [C('#ffffff'), C('#cfe0ff'), C('#ffe2b8'), C('#bcd2ff'), C('#ffc6e8')];
    for (let i = 0; i < NT; i++) {
      if (i < NS) {
        d.set(hr(i, 601) * 2 - 1, (hr(i, 602) * 2 - 1) * 0.7, hr(i, 603) * 2 - 1).normalize().multiplyScalar(2200);
        size[i] = 1 + Math.pow(hr(i, 604), 6) * 3.4 + hr(i, 605) * 0.6;
      } else {
        const a = hr(i, 606) * TAU, r = 40 + Math.pow(hr(i, 607), 0.7) * 1100;
        const arm = Math.sin(a * 2 + r * 0.006) * 0.5 + 0.5;
        d.set(Math.cos(a) * r, (hr(i, 608) - 0.5) * (14 + r * 0.05) * (0.4 + arm), Math.sin(a) * r);
        size[i] = 0.9 + hr(i, 609) * 1.4;
      }
      d.toArray(pos, i * 3);
      const c = tints[Math.floor(hr(i, 610) * tints.length)].clone().multiplyScalar(i < NS ? 0.25 + Math.pow(hr(i, 611), 2.5) * 0.9 : 0.12 + hr(i, 612) * 0.22);
      c.toArray(col, i * 3);
      ph[i] = hr(i, 613);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
    galStarMat = new THREE.ShaderMaterial({ vertexShader: STAR_VS, fragmentShader: STAR_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uPR: { value: 1 }, uTime: { value: 0 } } });
    const pts = new THREE.Points(g, galStarMat);
    pts.frustumCulled = false;
    pts.renderOrder = -9;
    scene.add(pts);
    // distance rings every 5 ly + faint radial spokes
    const rp = [];
    for (let k = 1; k <= 5; k++) {
      const r = k * 5 * GSCALE;
      for (let i = 0; i < 96; i++) {
        const a0 = (i / 96) * TAU, a1 = ((i + 1) / 96) * TAU;
        rp.push(Math.cos(a0) * r, 0, Math.sin(a0) * r, Math.cos(a1) * r, 0, Math.sin(a1) * r);
      }
    }
    for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; rp.push(Math.cos(a) * 12, 0, Math.sin(a) * 12, Math.cos(a) * 25 * GSCALE, 0, Math.sin(a) * 25 * GSCALE); }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3));
    const rings = new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: C('#5d7bff'), transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending }));
    scene.add(rings);
    // Sol
    const sol = new THREE.Group();
    sol.name = 'sol';
    // faceted glowing star bodies: per-face brightness so the low-poly facets read through the bloom
    const starGeo = (detail) => {
      const g = new THREE.IcosahedronGeometry(1, detail);
      const n = g.getAttribute('position').count, arr = new Float32Array(n * 3);
      for (let f = 0; f < n; f += 3) { const k = 0.62 + hr(f, 631) * 0.38; for (let q = 0; q < 3; q++) arr.set([k, k, k], (f + q) * 3); }
      g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      return g;
    };
    const starMats = {};
    const starMatFor = (color, k) => starMats[color + k] || (starMats[color + k] = new THREE.MeshBasicMaterial({ vertexColors: true, color: C(color).multiplyScalar(k), toneMapped: false }));
    const solCore = new THREE.Mesh(starGeo(1), starMatFor('#ffd25a', 1.45));
    solCore.scale.setScalar(3.2);
    const solSpikes = new THREE.Mesh(spikes(14, 2.6, 1.6, 3.4, 0.55, 0.95, '#ffc23a', '#ff941c', 61, 1.15), new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
    const solGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: C('#ffbe4a').multiplyScalar(0.8), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }));
    solGlow.scale.setScalar(26);
    sol.add(solGlow, solCore, solSpikes);
    sol.userData.spin = solSpikes;
    root.add(sol);
    // nearby stars
    const stars = {};
    const geo = starGeo(0);
    const sprMats = {};
    const stems = [];
    STAR_ORDER.forEach((id, i) => {
      const s = STARS[id];
      const grp = new THREE.Group();
      grp.name = 'star_' + id;
      grp.position.copy(W.starPos(id));
      const sz = 1.15 + s.planets * 0.3;
      const core = new THREE.Mesh(geo, starMatFor(s.color, 1.2));
      core.scale.setScalar(sz);
      core.rotation.set(hr(i, 621) * TAU, hr(i, 622) * TAU, 0);
      const sm = sprMats[s.color] || (sprMats[s.color] = new THREE.SpriteMaterial({ map: glowTex, color: C(s.color).multiplyScalar(0.32), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }));
      const spr = new THREE.Sprite(sm);
      spr.scale.setScalar(sz * 5.5);
      grp.add(spr, core);
      grp.userData = { core, size: sz, phase: hr(i, 623) * TAU, star: id };
      root.add(grp);
      stars[id] = grp;
      const p = grp.position;
      stems.push(p.x, p.y, p.z, p.x, 0, p.z);
    });
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(stems, 3));
    scene.add(new THREE.LineSegments(sg, new THREE.LineBasicMaterial({ color: C('#8fa6ff'), transparent: true, opacity: 0.13, depthWrite: false, blending: THREE.AdditiveBlending })));
    gal = W.galaxy = { scene, root, stars, sol, neb, dust: pts, rings };
    // spiral-galaxy backdrop lives in 12_galaxy.js (Galaxy); it may hide/replace neb/dust
    if (typeof Galaxy !== 'undefined' && Galaxy.build) Galaxy.build(gal, W);
  }
  function updateGalaxy(dt, t) {
    if (typeof Galaxy !== 'undefined' && Galaxy.update) Galaxy.update(dt, t, W.camera);
    nebMat.uniforms.uTime.value = t;
    galStarMat.uniforms.uTime.value = t;
    gal.neb.position.copy(W.camera.position);
    gal.sol.userData.spin.rotation.y += dt * 0.25;
    gal.sol.userData.spin.scale.setScalar(1 + Math.sin(t * 1.8) * 0.06);
    for (const id in gal.stars) {
      const u = gal.stars[id].userData;
      u.core.rotation.y += dt * 0.35;
      u.core.scale.setScalar(u.size * (1 + Math.sin(t * 1.4 + u.phase) * 0.08));
    }
  }

  // ------------------------------------------------------------ spot allocation (every kind, every body)
  const _cd = new V3();
  function camDirIn(obj) { obj.updateWorldMatrix(true, false); return obj.worldToLocal(_cd.copy(W.camera.position)).normalize(); }
  /** reserve p in list; returns a spot with its own release closure */
  function reserve(list, parent, p, n, extra) {
    const keep = p.clone();
    list.push(keep);
    return Object.assign({ parent, pos: p.clone(), normal: n.clone(), face: -1, _free: () => { const i = list.indexOf(keep); if (i >= 0) list.splice(i, 1); } }, extra);
  }
  /** random facet pick with camera-facing preference (v1 behaviour) */
  function recPick(recs, list, parent, minD, { ocean = false, preferVisible = true, shrink = 0 } = {}) {
    if (!recs.length) return null;
    const camDir = camDirIn(parent);
    const p = new V3();
    const tryRec = (r, minDot) => {
      if (minDot > -1 && r.n.dot(camDir) < minDot) return null;
      if (ocean) {
        randomInTri(r, 0.72, p);
        if (W._nearLand(p, 0.8) || p.distanceTo(W.baseSpot.pos) < 2.2 || p.distanceTo(W.padSpot.pos) < 2.2) return null;
      } else if (shrink && r.a) randomInTri(r, shrink, p);
      else p.copy(r.c || r.cen);
      if (!farFrom(p, list, minD)) return null;
      return reserve(list, parent, p, ocean || shrink ? p.clone().normalize() : r.n, { face: r.i ?? -1 });
    };
    const passes = preferVisible ? [0.55, 0.36, -2] : [-2];
    for (const minDot of passes) {
      for (let i = 0; i < 240; i++) {
        const s = tryRec(recs[Math.floor(Math.random() * recs.length)], minDot);
        if (s) return s;
      }
    }
    const start = Math.floor(Math.random() * recs.length);
    for (let i = 0; i < recs.length; i++) {
      const s = tryRec(recs[(start + i) % recs.length], -2);
      if (s) return s;
    }
    return null;
  }
  function slotPick(slots, list, parent, minD) {
    for (const s of slots) if (farFrom(s.c, list, minD)) return reserve(list, parent, s.c, s.n);
    return null;
  }
  function setPick(slots, order, taken, parent, extra) {
    for (const i of order) {
      if (taken.has(i)) continue;
      taken.add(i);
      const s = slots[i];
      return Object.assign({ parent, pos: s.c.clone(), normal: s.n.clone(), face: -1, slot: i, _free: () => taken.delete(i) }, extra);
    }
    return null;
  }
  function ringPick(key) {
    const rings = satRings[key];
    if (!rings || !rings.length) return null;
    const sorted = rings.slice().sort((a, b) => a.taken.size - b.taken.size || rings.indexOf(a) - rings.indexOf(b));
    for (const ring of sorted) {
      const s = setPick(ring.slots, ring.order, ring.taken, ring.spin, { ring: rings.indexOf(ring) });
      if (s) { ring.line.visible = true; return s; }
    }
    return null;
  }
  function volcanoPick() {
    const camDir = camDirIn(W.earth);
    const order = volcanoes.slice().sort((a, b) => b.dir.dot(camDir) - a.dir.dot(camDir));
    for (const v of order) { const s = slotPick(v.rim, used, W.earth, 0.5); if (s) return Object.assign(s, { rim: true }); }
    for (const v of order) { const s = recPick(v.area, used, W.earth, 0.85, { preferVisible: false }); if (s) return s; }
    return null;
  }
  function earthSpot(kind, opts = {}) {
    if (kind === 'pad') return { parent: W.earth, pos: W.padSpot.pos.clone(), normal: W.padSpot.normal.clone(), face: -1, fixed: true };
    if (kind === 'orbit') return ringPick('earth');
    if (kind === 'volcano') { const s = volcanoPick(); if (s) return s; kind = 'land'; }
    if (kind === 'base') { const s = slotPick(baseSlots, used, W.earth, 0.72); if (s) return s; kind = 'land'; }
    const lists = { land: [landRecs, forestRecs, desertRecs, coastRecs], desert: [desertRecs, landRecs], forest: [forestRecs, landRecs],
      coast: [coastRecs, landRecs], ocean: [oceanRecs] }[kind] || [landRecs];
    for (const recs of lists) {
      const s = recPick(recs, used, W.earth, 0.9, { ocean: kind === 'ocean', preferVisible: opts.preferVisible !== false });
      if (s) return s;
    }
    return null;
  }
  W.spot = (body = 'earth', kind = null, opts = {}) => {
    if (body === 'earth') return earthSpot(kind || 'land', opts);
    if (body === 'moon') return recPick(moonRecs, moonUsed, W.moon, 0.7, { shrink: 0.6 });
    if (body === 'sun') return { parent: W.sun, pos: new V3(), normal: UP.clone(), face: -1 };
    const b = B[body];
    if (!b) return null;
    if (body === 'station') {
      if (kind === 'dock') return setPick(b.docks, b.dockOrder, b.dockTaken, b.group);
      for (let i = 0; i < W.stationSlots.length; i++) {
        if (b.slotTaken.has(i)) continue;
        b.slotTaken.add(i);
        return { parent: W.stationSlots[i], pos: new V3(), normal: UP.clone(), face: -1, slot: i, monument: MONUMENT_ORDER[i], _free: () => b.slotTaken.delete(i) };
      }
      return setPick(b.docks, b.dockOrder, b.dockTaken, b.group);
    }
    if (body === 'helios') {
      for (let i = 0; i < W.heliosSlots.length; i++) {
        if (b.modTaken.has(i)) continue;
        b.modTaken.add(i);
        return { parent: W.heliosSlots[i], pos: new V3(), normal: UP.clone(), face: -1, slot: i, _free: () => b.modTaken.delete(i) };
      }
      return null;
    }
    if (body === 'asteroids' || body === 'kuiper') {
      const rocks = b.rocks.slice().sort((x, y) => x.used.length - y.used.length || b.rocks.indexOf(x) - b.rocks.indexOf(y));
      for (const r of rocks) { const s = recPick(r.recs, r.used, r.holder, 0.62, { preferVisible: false }); if (s) return s; }
      return null;
    }
    if (body === 'saturn') return setPick(b.ringSlots, b.ringOrder, b.ringTaken, saturnRing);
    if (satRings[body]) return ringPick(body);
    if (body === 'venus' && kind === 'cloud') {
      const s = slotPick(b.cloud, b.used, b.group, 1.2);
      if (s) return s;
    }
    return recPick(b.recs, b.used, b.group, b.minD);
  };
  W.surfaceSpot = (kind = 'land', opts = {}) => earthSpot(kind, opts);
  W.moonSpot = () => W.spot('moon', 'surface');
  W.freeSpot = (spot) => {
    if (!spot) return;
    if (spot._free) { spot._free(); spot._free = null; return; }
    if (!spot.pos) return;
    for (const list of [used, moonUsed]) {
      const i = list.findIndex((u) => u.distanceToSquared(spot.pos) < 1e-6);
      if (i >= 0) { list.splice(i, 1); return; }
    }
  };
  W.resetSpots = () => {
    used.length = 0; moonUsed.length = 0;
    for (const k in satRings) for (const r of satRings[k]) { r.taken.clear(); r.line.visible = false; r.line.material.opacity = 0; }
    for (const name in B) {
      const b = B[name];
      b.used.length = 0;
      if (b.rocks) for (const r of b.rocks) r.used.length = 0;
      for (const s of [b.ringTaken, b.dockTaken, b.slotTaken, b.modTaken]) if (s && s.clear) s.clear();
    }
  };

  // ------------------------------------------------------------ per-frame animation of everything outside the Earth
  const _qs = new THREE.Quaternion(), _wp = new V3(), _wn = new V3();
  function updateSystem(dt, t) {
    const on = cam.unlocked;
    sys.visible = on;
    const camD = W.camera.position.distanceTo(W.controls.target);
    orbitLines.material.opacity = clamp((camD - 60) / 170, 0, 1);
    orbitLines.visible = on && orbitLines.material.opacity > 0.01;
    for (const name of SYS_BODIES) {
      const b = B[name];
      placeBody(name, t);
      if (name === 'helios') b.group.lookAt(W.sun.position);
      else {
        b.spin += dt * b.spinW;
        b.group.quaternion.copy(b.tiltQ).multiply(_qs.setFromAxisAngle(UP, b.spin));
      }
      if (!on) continue;
      // "?" beacon above unexplored bodies, marker dot for far views
      const bk = b.beaconK || 0;
      b.beacon.visible = bk > 0.01;
      if (b.beacon.visible) {
        const pulse = 1 + Math.sin(t * 2.4 + b.R) * 0.12;
        b.beacon.position.copy(b.group.position).add(_wp.set(0, b.R * 1.55 + 2.2 + Math.sin(t * 1.3 + b.R) * 0.6, 0));
        b.beacon.scale.setScalar(b.beaconBase * pulse * Math.max(0.01, bk));
        b.beacon.material.opacity = (0.55 + Math.sin(t * 2.4 + b.R) * 0.3) * bk;
      }
      worldPosOf(b.group, null, _wp);
      const dist = _wp.distanceTo(W.camera.position);
      const fade = clamp((dist - b.R * 26) / (b.R * 60), 0, 1);
      b.dot.position.copy(b.group.position);
      b.dot.material.opacity = fade * (b.explored ? 0.9 : 0.4) * (name === 'asteroids' || name === 'kuiper' ? 0.6 : 1);
      b.dot.visible = b.dot.material.opacity > 0.01;
    }
    earthDot.material.opacity = on ? clamp((W.camera.position.length() - 260) / 500, 0, 1) * 0.9 : 0;
    earthDot.visible = earthDot.material.opacity > 0.01;
    for (const bl of belts) bl.ring.rotation.y = -ORB[bl.name].w * t;
    for (const name of ['asteroids', 'kuiper']) for (const r of B[name].rocks) r.holder.rotation.y += dt * r.spinW;
    for (const k in satRings) {
      for (const r of satRings[k]) {
        r.spin.rotation.y += dt * r.w;
        if (r.line.visible) r.line.material.opacity = damp(r.line.material.opacity, r.taken.size ? 0.32 : 0, 3, dt);
      }
    }
    if (venusClouds) venusClouds.rotation.y += dt * 0.05;
    if (station) {
      station.shards.rotation.y += dt * 0.05;
      station.core.rotation.y += dt * 0.7;
      station.core.scale.setScalar(1 + Math.sin(t * 2.1) * 0.07);
      const k = (0.18 + 0.82 * station.reveal) * (0.82 + Math.sin(t * 2.3) * 0.18);
      station.glows[0].color.copy(station.glows[0].userData.base).multiplyScalar(k);
    }
    if (helios) {
      const k = (0.18 + 0.82 * helios.reveal) * (0.9 + Math.sin(t * 3.1) * 0.1);
      helios.glows[0].color.copy(helios.glows[0].userData.base).multiplyScalar(k);
    }
  }
  /** lava glow pulse + occasional smoke puffs / embers from volcanoes facing the camera */
  function updateVolcanoes(dt, t) {
    if (!lavaMat) return;
    lavaMat.color.set('#ff6a1f').multiplyScalar(2.1 + Math.sin(t * 2.7) * 0.35);
    if (W.mode !== 'system') return;
    const camDist = W.camera.position.length();
    if (camDist > 140) return;
    for (const v of volcanoes) {
      v.t -= dt;
      if (v.t > 0) continue;
      v.t = 1.4 + Math.random() * 2.4;
      W.earth.localToWorld(_wp.copy(v.top));
      _wn.copy(_wp).normalize();
      if (!W.isFacingCamera(_wp, 'earth')) continue;
      FX.emit({ pos: _wp.clone().addScaledVector(_wn, 0.12), dir: _wn, cone: 0.22, speed: 0.34, speedJitter: 0.3, count: 3, life: 2.1,
        size: 0.1, sizeEnd: 0.3, color: '#f3f1f7', colorEnd: '#b9b5c4', drag: 0.6, spread: 0.07 });
      if (Math.random() < 0.45) FX.emit({ pos: _wp.clone(), dir: _wn, cone: 0.5, speed: 1.2, count: 3, life: 0.9, size: 0.05, color: '#ffb347', colorEnd: '#ff4a12', glow: true, drag: 1.2 });
    }
  }

  // ------------------------------------------------------------ settings (bloom / shadows / spin)
  function setShadows(on) {
    on = !!on;
    if (W.renderer.shadowMap.enabled === on) return;
    W.renderer.shadowMap.enabled = on;
    W.sunLight.castShadow = on;
    W.scene.traverse((o) => { const m = o.material; if (m) (Array.isArray(m) ? m : [m]).forEach((x) => { x.needsUpdate = true; }); });
  }
  /** bloom internal resolution follows the quality level (W._bloomK of the drawing buffer) */
  function scaleBloom(bp) {
    const f = bp.setSize.bind(bp);
    bp.setSize = (w, h) => f(Math.max(2, Math.round(w * W._bloomK)), Math.max(2, Math.round(h * W._bloomK)));
  }
  function setBloom(on) {
    W.bloom.enabled = !!on;
    if (W.galaxyBloom) W.galaxyBloom.enabled = !!on;
  }
  function applySettings() {
    setBloom(Settings.get('bloom') !== false);
    setShadows(Settings.get('shadows') !== false);
    if (Settings.get('spin') === false) W.spin = false;
  }

  // ------------------------------------------------------------ quality presets (v2.1). Golden rule: every level LOOKS the same.
  // Levels only change invisible costs: pixel-ratio cap on hi-DPI screens (identical on dpr-1 screens), bloom internal
  // resolution (never below 1 render pixel per CSS pixel), shadow-map refresh rate (Earth spins ~0.004 units/frame).
  // All levels: the shadow map (covers only the Earth) is re-rendered only while the Earth is on screen.
  const QUAL = {
    high:   { pr: 2,   bloom: 1,   bloomCss: 1, shadowEvery: 1 },
    medium: { pr: 1.5, bloom: 0.5, bloomCss: 1, shadowEvery: 2 },
    low:    { pr: 1,   bloom: 0.5, bloomCss: 0.5, shadowEvery: 3 },
  };
  const LEVELS = ['high', 'medium', 'low'];
  const AUTO_KEY = 'orbital-foundry-autoq';
  const Q = (W.quality = { mode: 'auto', level: 'high', fps: 60 });
  const qs = { t0: 0, last: 0, S: [], sum: 0, changedAt: 0, upAt: 0, block: {}, blockLen: 45000, frame: 0, lastShadow: -99, stale: true };
  W._bloomK = 1;
  function applyQuality(level, why) {
    if (!QUAL[level]) level = 'high';
    const prev = Q.level, q = QUAL[level], r = W.renderer;
    Q.level = level;
    const pr = Math.min(window.devicePixelRatio || 1, q.pr);
    W._bloomK = Math.min(1, Math.max(q.bloom, q.bloomCss / pr));
    if (r.getPixelRatio() !== pr) {
      r.setPixelRatio(pr);
      W.composer.setPixelRatio(pr);
      if (W.galaxyComposer) W.galaxyComposer.setPixelRatio(pr);
    }
    W.onResize();
    qs.stale = true;
    qs.S.length = 0; qs.sum = 0;
    if (prev !== level) Bus.emit('quality', { level, prev, mode: Q.mode, why: why || '' });
  }
  function setQualityMode(m, boot) {
    Q.mode = QUAL[m] ? m : 'auto';
    qs.changedAt = performance.now();
    qs.block = {}; qs.upAt = 0;
    let lv = Q.mode;
    if (Q.mode === 'auto') {
      lv = Q.level;
      if (boot) { try { const s = localStorage.getItem(AUTO_KEY); if (QUAL[s]) lv = s; } catch (e) { /* ignore */ } }
    }
    applyQuality(lv, boot ? 'boot' : 'setting');
  }
  W.setQuality = (m) => Settings.set('quality', QUAL[m] ? m : 'auto');
  /** real frame timing -> fps; in 'auto' steps high -> medium (< 50 fps) -> low (< 35 fps), back up only with headroom */
  function qualityTick() {
    const now = performance.now();
    const dt = now - qs.last;
    qs.last = now;
    if (!qs.t0) qs.t0 = now;
    if (document.hidden || !(dt > 0) || dt > 250 || now - qs.t0 < 3000) return;
    const S = qs.S;
    S.push(now, dt);
    qs.sum += dt;
    while (S.length > 2 && now - S[0] > 3000) { qs.sum -= S[1]; S.splice(0, 2); }
    const n = S.length / 2;
    if (n < 20) return;
    const fps = (1000 * n) / qs.sum;
    Q.fps = Math.round(fps);
    if (Q.mode !== 'auto' || now - S[0] < 2600 || now - qs.changedAt < 8000) return;
    const i = LEVELS.indexOf(Q.level);
    let to = null;
    if ((i === 0 && fps < 50) || (i === 1 && fps < 35)) {
      to = LEVELS[i + 1];
      // just stepped up and could not hold it: keep away from that level for a while (doubles each time)
      if (qs.upAt && now - qs.upAt < 30000) { qs.block[Q.level] = now + qs.blockLen; qs.blockLen = Math.min(600000, qs.blockLen * 2); }
      qs.upAt = 0;
    } else if (i > 0 && fps >= 57 && now - qs.changedAt > 15000 && now >= (qs.block[LEVELS[i - 1]] || 0)) {
      to = LEVELS[i - 1];
      qs.upAt = now;
    }
    if (!to) return;
    qs.changedAt = now;
    applyQuality(to, 'auto');
    try { localStorage.setItem(AUTO_KEY, to); } catch (e) { /* ignore */ }
  }
  // ---- render helpers shared by all levels
  const _frus = new THREE.Frustum(), _pv = new THREE.Matrix4(), _es = new THREE.Sphere(new V3(), 1);
  /** Earth (+ rings/orbiting machines) inside the view frustum and bigger than ~1.5 px? Machines use it for animation LOD. */
  function earthOnScreen() {
    const camera = W.camera;
    camera.updateMatrixWorld();
    _pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frus.setFromProjectionMatrix(_pv);
    _es.radius = R * 1.9;
    if (!_frus.intersectsSphere(_es)) { W.earthPx = 0; return false; }
    const d = Math.max(1e-3, camera.position.length());
    W.earthPx = (R / (d * Math.tan((camera.fov * DEG) / 2))) * (innerHeight / 2);
    return W.earthPx > 1.5;
  }
  W.earthPx = 999;
  W.frustum = _frus;
  /** shadow map: re-render every Nth frame (level) and only while the Earth region is visible */
  function shadowPolicy() {
    const r = W.renderer, sm = r.shadowMap;
    qs.frame++;
    sm.autoUpdate = false;
    if (!sm.enabled) { qs.stale = true; return; }
    if (!W.earthVisible) { qs.stale = true; return; }
    const every = QS.has('perf') && QS.get('shadowevery') ? parseInt(QS.get('shadowevery'), 10) || 1 : QUAL[Q.level].shadowEvery;
    if (qs.stale || qs.frame - qs.lastShadow >= every) { sm.needsUpdate = true; qs.lastShadow = qs.frame; qs.stale = false; }
  }
  W.earthVisible = true;

  let perfLive = null;
  // ---- ?perf=1: average CPU ms per subsystem per frame -> #testout (sim, then a 60-frame bench, then live every 2 s)
  function perfInit() {
    const SUBS = [['Economy', 'tick'], ['Tweens', 'update'], ['World', 'update'], ['Machines', 'update'], ['Space', 'update'],
      ['Interstellar', 'update'], ['FX', 'update'], ['HUD', 'update'], ['World', 'render']];
    const NS = { Economy, Tweens, World: W, Machines, Space, Interstellar, FX, HUD };
    const acc = {}, cnt = {};
    for (const [n, m] of SUBS) {
      const k = n + '.' + m, ns = NS[n], f = ns && ns[m];
      if (typeof f !== 'function') continue;
      acc[k] = 0; cnt[k] = 0;
      ns[m] = function (...a) { const t0 = performance.now(); try { return f.apply(this, a); } finally { acc[k] += performance.now() - t0; cnt[k]++; } };
    }
    const rep = (title, frames) => {
      const o = {}; let tot = 0;
      for (const k in acc) { o[k] = +(acc[k] / frames).toFixed(3); tot += acc[k]; }
      o.total = +(tot / frames).toFixed(3);
      return title + ' ' + JSON.stringify(o);
    };
    const reset = () => { for (const k in acc) { acc[k] = 0; cnt[k] = 0; } };
    const out = (lines) => { const o = document.getElementById('testout'); if (o) { o.hidden = false; o.textContent = 'PERF\n' + lines.join('\n'); } };
    let head = [];
    W.perfReport = () => rep('LIVE per-frame(ms) frames=' + (cnt['World.render'] || 0), Math.max(1, cnt['World.render'] || 1));
    Bus.on('ready', () => {
      head = [rep('SIM per-step(ms)', Math.max(1, cnt['Economy.tick'] || 1))];
      const N = parseInt(QS.get('perfn') || '60', 10);
      if (N > 0 && window.OF && OF.step) {
        for (let w = 0; w < 5; w++) { OF.step(1 / 60); W.render(); }
        reset();
        const t0 = performance.now();
        for (let i = 0; i < N; i++) { OF.step(1 / 60); W.render(); }
        const wall = performance.now() - t0;
        head.push(rep('BENCH per-frame(ms) N=' + N, N));
        const st = W.stats();
        head.push('wall/frame ' + (wall / N).toFixed(2) + ' ms | calls ' + st.calls + ' tris ' + st.triangles + ' | FX ' + FX.count() + ' | mode ' + W.mode + ' | quality ' + JSON.stringify(Q) + ' earthPx ' + Math.round(W.earthPx));
      }
      out(head);
      reset();
      let live = 0;
      perfLive = () => { if (++live % 120 === 0) { out(head.concat([W.perfReport() + ' fps ' + Q.fps])); reset(); } };
    });
  }

  // ------------------------------------------------------------ camera system
  const cam = { focus: 'earth', unlocked: false, follow: null, fly: null, shakes: [], shakeOff: new V3(), prevQ: new THREE.Quaternion(), customTarget: new V3(), frame: { x: 0.04, y: 0.06 } };
  const pA = new V3(), pB = new V3(), fA = new V3(), fB = new V3(), fC = new V3(), fD = new V3(), tA = new V3(), tB = new V3(), tC = new V3();
  const qA = new THREE.Quaternion(), qB = new THREE.Quaternion();

  function earthDist() {
    const a = W.camera ? W.camera.aspect : innerWidth / innerHeight;
    // integrator: short landscape screens (<900px tall) keep a fixed-px dock, so back off a little
    const short = a > 1.15 ? 1 + clamp((900 - innerHeight) / 900, 0, 0.3) * 0.55 : 1;
    // integrator: portrait phones keep a margin around the planet (12.4 filled the whole width)
    return Math.max(40.5, (a < 1 ? 15.8 : 12.4) / (Math.tan((FOV * DEG) / 2) * Math.min(a, 1.6))) * short;
  }
  /** furthest explored orbit radius around the Sun (Earth counts as 160 once the Moon is reached) */
  function maxOrbit() {
    let m = cam.unlocked ? SUN_DIST : 0;
    for (const name of SYS_BODIES) if (B[name] && B[name].explored) m = Math.max(m, ORB[name].r);
    return m;
  }
  const portraitK = () => { const a = W.camera.aspect; return a < 1 ? Math.min(2.2, 1 / Math.max(0.45, a)) : 1; };
  function bigMax() {
    const o = maxOrbit();
    return (o <= SUN_DIST ? 420 : Math.min(2000, 260 + o * 2.15)) * portraitK();
  }
  const sysWide = () => maxOrbit() > SUN_DIST;
  function sysDist() {
    const a = W.camera.aspect, k = a < 1.25 ? Math.min(2.2, 1.35 / Math.max(a, 0.4)) : 1;
    return Math.min(1950, Math.max(440, maxOrbit() * 1.95)) * k;
  }
  function focusPos(name, out) {
    if (name === 'moon') return out.copy(W.moon.position);
    if (name === 'sun') return out.copy(W.sun.position);
    if (name === 'system') {
      if (sysWide()) return out.copy(W.sun.position).addScaledVector(ECL.e1, maxOrbit() * 0.1);
      return out.copy(W.sunDirection).multiplyScalar(SUN_DIST * 0.44);
    }
    if (name === 'base') return worldPosOf(W.earth, W.baseSpot.pos, out);
    if (name === 'custom') return out.copy(cam.customTarget);
    if (name === 'galaxy') return out.set(0, 0, 0);
    if (B[name]) return worldPosOf(B[name].group, null, out);
    return out.set(0, 0, 0);
  }
  const sysSide = (out) => out.crossVectors(UP, W.sunDirection).normalize();
  function presetOffset(name, out, T, canonical) {
    const camPos = W.camera.position;
    if (name === 'moon') {
      const toE = pA.copy(T).negate().normalize(), side = pB.crossVectors(UP, toE).normalize();
      return out.copy(toE).multiplyScalar(0.78).addScaledVector(side, 0.62).addScaledVector(UP, 0.42).normalize().multiplyScalar(13.5);
    }
    if (name === 'sun') {
      return out.copy(W.sunDirection).multiplyScalar(-0.72).addScaledVector(sysSide(pB), 0.6).addScaledVector(UP, 0.34).normalize().multiplyScalar(88);
    }
    if (name === 'system') {
      if (sysWide()) return out.copy(ECL.n).multiplyScalar(0.78).addScaledVector(ECL.e1, 0.5).addScaledVector(ECL.e3, -0.32).normalize().multiplyScalar(sysDist());
      // integrator: opposite side + 30% further out so the Sun lands top-right and Earth lower-left, both clear of the HUD panels
      const a = W.camera.aspect, k = a < 1.25 ? Math.min(2.2, 1.35 / Math.max(a, 0.4)) : 1;
      return out.copy(sysSide(pB)).multiplyScalar(-224).addScaledVector(UP, 112).multiplyScalar(k);
    }
    if (B[name]) {
      const b = B[name];
      const toSun = pA.copy(W.sun.position).sub(T).normalize();
      const side = pB.crossVectors(ECL.n, toSun).normalize();
      const d = b.R * b.view * (W.camera.aspect < 1 ? 1.5 : 1);
      if (name === 'helios') return out.copy(toSun).multiplyScalar(-0.5).addScaledVector(side, 0.78).addScaledVector(ECL.n, 0.42).normalize().multiplyScalar(d);
      if (name === 'saturn' || name === 'uranus') {
        const rn = tB.copy(UP).applyQuaternion(b.tiltQ).applyQuaternion(ECL.q);
        if (rn.dot(ECL.n) < 0) rn.negate();
        return out.copy(rn).multiplyScalar(0.62).addScaledVector(toSun, 0.55).addScaledVector(side, 0.6).normalize().multiplyScalar(d);
      }
      const up = name === 'station' ? 0.62 : name === 'asteroids' || name === 'kuiper' ? 0.55 : 0.4;
      return out.copy(toSun).multiplyScalar(0.6).addScaledVector(side, 0.74).addScaledVector(ECL.n, up).normalize().multiplyScalar(d);
    }
    if (name === 'base') {
      const n = pA.copy(T).normalize();
      const s = pB.copy(camPos).sub(T);
      s.addScaledVector(n, -s.dot(n));
      if (s.lengthSq() < 1e-4) s.copy(UP).addScaledVector(n, -n.y);
      s.normalize();
      return out.copy(n).multiplyScalar(5.4).addScaledVector(s, 3.8);
    }
    const dir = pA.copy(camPos).sub(T);
    if (canonical || dir.length() > 160 || dir.lengthSq() < 1) dir.copy(OPEN_DIR); else dir.normalize();
    return out.copy(dir).multiplyScalar(earthDist());
  }
  function applyLimits() {
    const c = W.controls, big = bigMax();
    const f = cam.follow ? 'follow' : cam.focus;
    let mn = 14, mx = cam.unlocked ? big : Math.max(55, earthDist() * 1.25);
    if (f === 'moon') { mn = 4.5; mx = cam.unlocked ? big : 60; }
    else if (f === 'sun') { mn = 24; mx = big; }
    else if (f === 'system') { mn = 30; mx = Math.max(big, sysDist() * 1.1); }
    else if (f === 'galaxy') { mn = 25; mx = (typeof Galaxy !== 'undefined' && Galaxy.maxDistance ? Galaxy.maxDistance : 1300) * portraitK(); }
    else if (B[f]) { const b = B[f]; mn = b.name === 'station' || b.name === 'helios' ? b.R * 1.2 : b.R * 1.45; mx = Math.max(big, b.R * b.view * 2); }
    else if (f === 'base') { mn = 2.5; mx = cam.unlocked ? big : 60; }
    else if (f === 'custom' || f === 'follow') { mn = 2; mx = Math.max(mx, 90); }
    c.minDistance = mn;
    c.maxDistance = mx;
  }
  function startFly(tgtFn, offFn, dur, onDone) {
    const ctl = W.controls;
    cam.fly = { t: 0, dur: Math.max(1e-3, dur), tgt0: ctl.target.clone(), off0: W.camera.position.clone().sub(ctl.target), tgtFn, offFn, onDone };
    ctl.enabled = false;
  }
  function stepFly(dt) {
    const f = cam.fly, ctl = W.controls, camera = W.camera;
    f.t += dt;
    const k = Math.min(1, f.t / f.dur), e = Ease.inOutCubic(k);
    const T1 = f.tgtFn(fC);
    const O1 = f.offFn(fD, T1);
    ctl.target.lerpVectors(f.tgt0, T1, e);
    const l0 = Math.max(1e-3, f.off0.length()), l1 = Math.max(1e-3, O1.length());
    const d0 = fA.copy(f.off0).divideScalar(l0), d1 = fB.copy(O1).divideScalar(l1);
    qA.setFromUnitVectors(d0, d1);
    qB.identity().slerp(qA, e);
    d0.applyQuaternion(qB);
    camera.position.copy(ctl.target).addScaledVector(d0, l0 * Math.pow(l1 / l0, e));
    camera.lookAt(ctl.target);
    if (k >= 1) {
      cam.fly = null;
      ctl.enabled = true;
      if (f.onDone) { try { f.onDone(); } catch (err) { console.error('[World.flyTo]', err); } }
    }
  }
  function track(dt) {
    const ctl = W.controls, camera = W.camera;
    if (cam.focus === 'base' && !cam.follow) {
      W.earth.getWorldQuaternion(qA);
      qB.copy(cam.prevQ).invert().premultiply(qA);
      const off = tA.copy(camera.position).sub(ctl.target).applyQuaternion(qB);
      camera.position.copy(ctl.target).add(off);
    }
    let desired = null;
    if (cam.follow) desired = worldPosOf(cam.follow, null, tB);
    else if (cam.focus !== 'custom') desired = focusPos(cam.focus, tB);
    if (desired) {
      const prev = tC.copy(ctl.target);
      ctl.target.lerp(desired, 1 - Math.exp(-(cam.follow ? 7 : 12) * dt));
      camera.position.add(prev.sub(ctl.target).negate());
    }
  }
  function applyFrame() {
    const w = innerWidth, h = innerHeight, a = w / h, camera = W.camera;
    camera.aspect = a;
    const lift = clamp((900 - h) / 900, 0, 0.3) * 0.22;   // integrator: lift the planet above the dock on short screens
    const fx = a > 1.15 ? cam.frame.x : 0, fy = a > 1.15 ? cam.frame.y + lift : cam.frame.y * 1.5;
    if (fx || fy) camera.setViewOffset(w, h, -fx * w, fy * h, w, h); else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }

  // ------------------------------------------------------------ public API
  W.init = (container) => {
    // v2.1: antialias off - everything is drawn into the composer's (non-MSAA) targets and only a fullscreen quad
    // reaches the canvas, so canvas MSAA never changed a pixel; it only cost a 4x-sample buffer + resolve per frame.
    const renderer = (W.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' }));
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(innerWidth, innerHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    container.appendChild(renderer.domElement);

    const scene = (W.scene = new THREE.Scene());
    scene.background = C('#02040a');
    const camera = (W.camera = new THREE.PerspectiveCamera(FOV, innerWidth / innerHeight, 0.5, 6500));
    applyFrame();
    const ctl = (W.controls = new OrbitControls(camera, renderer.domElement));
    ctl.enableDamping = true;
    ctl.dampingFactor = 0.075;
    ctl.enablePan = false;
    ctl.rotateSpeed = 0.55;
    ctl.zoomSpeed = 0.9;
    ctl.minDistance = 14;
    ctl.maxDistance = 55;

    // lights: warm key from the Sun (sharp shadows), blue ambient + back fill so the night side stays deep blue
    const sl = (W.sunLight = new THREE.DirectionalLight('#fff3df', 3.3));
    sl.position.copy(W.sunDirection).multiplyScalar(50);
    sl.castShadow = true;
    sl.shadow.mapSize.set(2048, 2048);
    Object.assign(sl.shadow.camera, { left: -13.5, right: 13.5, top: 13.5, bottom: -13.5, near: 30, far: 72 });
    sl.shadow.camera.updateProjectionMatrix();
    sl.shadow.bias = -0.0004;
    sl.shadow.normalBias = 0.025;
    scene.add(sl, sl.target);
    scene.add(new THREE.AmbientLight('#5a70c8', 0.75));
    const fill = new THREE.DirectionalLight('#3b62ff', 0.85);
    fill.position.copy(W.sunDirection).multiplyScalar(-50).add(new V3(0, -12, 0));
    scene.add(fill);
    W.hemi = new THREE.HemisphereLight('#cfe4ff', '#1d2550', 0.35);
    scene.add(W.hemi);

    buildSky();
    tilt = W.earthTilt = new THREE.Group();
    tilt.rotation.set(0.227, 0, -0.15);
    scene.add(tilt);
    W.earth = new THREE.Group();
    W.earth.name = 'earth';
    W.earth.rotation.y = -START_LON * DEG;
    tilt.add(W.earth);
    buildEarth();
    buildAtmosphere();
    buildClouds();
    buildMoon();
    buildSun();
    moonOrbitPos(MOON_A0, W.moon.position);
    W.moon.lookAt(0, 0, 0);
    W.bodies.earth = W.earth; W.bodies.moon = W.moon; W.bodies.sun = W.sun;
    W.bodyRadius.earth = R; W.bodyRadius.moon = W.moonRadius; W.bodyRadius.sun = W.sunRadius;
    SUNU.value.copy(W.sun.position);
    buildSystem();
    addSatRings('earth', tilt, [[R * 1.36, 0.42, 0.2, 0.07, 26], [R * 1.46, -0.55, 1.4, -0.055, 28], [R * 1.53, 1.15, 2.4, 0.045, 30], [R * 1.6, 0.12, 0.9, -0.04, 32]], '#9fe8ff');
    buildGalaxy();

    const composer = (W.composer = new EffectComposer(renderer));
    composer.addPass(new RenderPass(scene, camera));
    W.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.6, 0.42, 0.86);
    scaleBloom(W.bloom);
    composer.addPass(W.bloom);
    composer.addPass(new OutputPass());
    const gc = (W.galaxyComposer = new EffectComposer(renderer));
    gc.addPass(new RenderPass(gal.scene, camera));
    W.galaxyBloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.62, 0.45, 0.62);
    scaleBloom(W.galaxyBloom);
    gc.addPass(W.galaxyBloom);
    gc.addPass(new OutputPass());
    W.onResize();
    addEventListener('resize', W.onResize);
    applySettings();
    renderer.shadowMap.autoUpdate = false;
    setQualityMode(QS.get('quality') || Settings.get('quality'), true);
    if (QS.has('perf')) perfInit();

    Bus.on('load', (e) => {
      W.resetSpots();
      if (W.mode === 'galaxy') W.setMode('system');
      const reached = G.places.moon === true;
      if (reached) { if (!cam.unlocked) W.unlockSystemView(false); }
      else if (cam.unlocked) {
        cam.unlocked = false;
        if (orbitRing) orbitRing.visible = false;
        W.setView('earth', !(e && e.reset));
      }
      syncDiscovery();
      if (W.mode === 'system' && B[cam.focus] && !reached) W.setView('earth', true);
      applyLimits();
    });
    Bus.on('arrive', (e) => {
      const id = e && e.target;
      if (id === 'moon') { revealBody('moon'); if (!cam.unlocked) W.unlockSystemView(true); return; }
      if (B[id]) { if (!cam.unlocked) W.unlockSystemView(false); revealBody(id); }
    });
    Bus.on('settings', (e) => {
      if (!e) return;
      if (e.key === 'bloom') setBloom(e.value);
      else if (e.key === 'shadows') setShadows(e.value);
      else if (e.key === 'spin') W.spin = !!e.value;
      else if (e.key === 'quality') setQualityMode(e.value, false);
    });
    W.setView('earth', true);
    if (QS.has('wreveal')) Bus.on('load', () => Tweens.after(0.3, () => W.reveal(QS.get('wreveal'))));
    if (QS.has('wstats')) Bus.on('ready', () => { const o = document.getElementById('testout'); if (o) { o.hidden = false; o.textContent = 'WSTATS ' + JSON.stringify(W.stats()); } });
  };

  W.onResize = () => {
    const w = innerWidth, h = innerHeight;
    applyFrame();
    W.renderer.setSize(w, h);
    W.composer.setSize(w, h);
    if (W.galaxyComposer) W.galaxyComposer.setSize(w, h);
    if (galStarMat) galStarMat.uniforms.uPR.value = W.renderer.getPixelRatio();
    const v = W.renderer.getDrawingBufferSize(new THREE.Vector2());
    skyMat.uniforms.uRes.value.copy(v);
    starMat.uniforms.uPR.value = W.renderer.getPixelRatio();
    applyLimits();
  };
  /** shift the planet on screen (fractions of the viewport; +x right, +y up) to clear HUD panels */
  W.setFrameOffset = (x = 0, y = 0) => { cam.frame.x = x; cam.frame.y = y; applyFrame(); };

  // ---- spots
  function farFrom(p, list, minD) {
    const m2 = minD * minD;
    for (const u of list) if (u.distanceToSquared(p) < m2) return false;
    return true;
  }
  W.isFacingCamera = (worldPos, body = 'earth') => {
    if (W.mode === 'galaxy') return false;
    if (body === 'station' || body === 'helios' || body === 'asteroids' || body === 'kuiper') return worldPos.distanceTo(W.camera.position) < 420;
    const c = body === 'moon' ? W.moon.position : body === 'sun' ? W.sun.position : B[body] ? worldPosOf(B[body].group, null, tC) : tC.set(0, 0, 0);
    const n = tA.subVectors(worldPos, c).normalize();
    const v = tB.subVectors(W.camera.position, worldPos).normalize();
    return n.dot(v) > 0.05;
  };

  // ---- camera
  W.flyTo = ({ position = null, target = null, duration = 1.5, onDone = null } = {}) => {
    const T = (target || W.controls.target).clone();
    const O = (position ? position.clone() : W.camera.position.clone()).sub(T);
    if (target) { cam.focus = 'custom'; cam.customTarget.copy(T); }
    applyLimits();
    const c = W.controls, d = O.length();
    c.maxDistance = Math.max(c.maxDistance, d * 1.05);
    c.minDistance = Math.min(c.minDistance, d * 0.9);
    startFly((o) => o.copy(T), (o) => o.copy(O), duration, onDone);
  };
  W.follow = (obj) => {
    cam.follow = obj || null;
    applyLimits();
  };
  W.focus = (name = 'earth', duration) => {
    if (name === 'galaxy') { W.setMode('galaxy', true); return; }
    if (!VIEWS.includes(name)) name = 'earth';
    if (W.mode === 'galaxy') W.setMode('system');
    if (B[name] && !cam.unlocked) W.unlockSystemView(false);
    cam.focus = name;
    cam.follow = null;
    applyLimits();
    const far = B[name] ? W.camera.position.distanceTo(focusPos(name, new V3())) : 0;
    const dur = duration ?? (name === 'system' ? 3.4 : B[name] ? clamp(1.6 + far / 260, 1.8, 3.6) : 1.7);
    const T0 = focusPos(name, new V3());
    const O = presetOffset(name, new V3(), T0, false);
    startFly((o) => focusPos(name, o), name === 'moon' ? (o, T) => presetOffset('moon', o, T, false) : (o) => o.copy(O), dur);
  };
  W.unlockSystemView = (animated = true) => {
    cam.unlocked = true;
    if (orbitRing) orbitRing.visible = true;
    if (animated) W.focus('system'); else applyLimits();
  };
  W.setView = (name = 'earth', instant = true) => {
    if (name === 'galaxy') {
      if (!instant) { W.focus('galaxy'); return; }
      W.setMode('galaxy');
      W.controls.target.set(0, 0, 0);
      W.camera.position.copy(GAL_CAM).multiplyScalar(portraitK());
      W.camera.lookAt(0, 0, 0);
      W.controls.update();
      return;
    }
    if (!VIEWS.includes(name)) name = 'earth';
    if (!instant) { W.focus(name); return; }
    if (W.mode === 'galaxy') W.setMode('system');
    if (B[name] && !cam.unlocked) W.unlockSystemView(false);
    cam.focus = name;
    cam.follow = null;
    cam.fly = null;
    W.controls.enabled = true;
    applyLimits();
    const T = focusPos(name, new V3());
    const O = presetOffset(name, new V3(), T, true);
    W.controls.target.copy(T);
    W.camera.position.copy(T).add(O);
    W.camera.lookAt(T);
    W.controls.update();
  };
  W.shake = (strength = 0.3, duration = 0.4) => { cam.shakes.push({ s: strength, d: Math.max(0.05, duration), t: 0 }); };
  /** 'system' (solar system scene) or 'galaxy' (separate galaxy scene). Each mode remembers its camera. */
  const modeCam = {};
  W.setMode = (m, animate = false) => {
    m = m === 'galaxy' ? 'galaxy' : 'system';
    if (m === W.mode) return;
    const ctl = W.controls;
    modeCam[W.mode] = { pos: W.camera.position.clone(), target: ctl.target.clone(), focus: cam.focus };
    cam.fly = null; cam.follow = null; ctl.enabled = true;
    W.mode = m;
    const s = modeCam[m];
    if (typeof Galaxy !== 'undefined') { if (m === 'galaxy' && Galaxy.enter) Galaxy.enter(W); else if (m !== 'galaxy' && Galaxy.leave) Galaxy.leave(W); }
    if (m === 'galaxy') {
      cam.focus = 'galaxy';
      const tgt = s ? s.target.clone() : new V3();
      const pos = s ? s.pos.clone() : (typeof Galaxy !== 'undefined' && Galaxy.defaultCam ? Galaxy.defaultCam.clone() : GAL_CAM.clone()).multiplyScalar(portraitK());
      applyLimits();
      ctl.target.copy(tgt);
      if (animate) {
        W.camera.position.copy(pos).sub(tgt).multiplyScalar(3).add(tgt);
        ctl.maxDistance = Math.max(ctl.maxDistance, W.camera.position.distanceTo(tgt) * 1.05);
        startFly((o) => o.copy(tgt), (o) => o.copy(pos).sub(tgt), 1.7, () => applyLimits());
      } else { W.camera.position.copy(pos); W.camera.lookAt(tgt); ctl.update(); }
    } else {
      cam.focus = s ? s.focus : 'earth';
      applyLimits();
      if (s) { ctl.target.copy(s.target); W.camera.position.copy(s.pos); W.camera.lookAt(s.target); ctl.update(); }
      else W.setView('earth', true);
    }
  };
  W.starPos = (id) => {
    const s = STARS[id];
    if (!s) return new V3();
    return new V3(s.dir[0], s.dir[1], s.dir[2]).multiplyScalar(s.dist * GSCALE);
  };
  W.views = VIEWS;
  Object.defineProperty(W, 'focusName', { get: () => cam.focus });
  Object.defineProperty(W, 'unlocked', { get: () => cam.unlocked });

  W.update = (dt, t) => {
    const camera = W.camera, ctl = W.controls;
    camera.position.sub(cam.shakeOff);
    cam.shakeOff.set(0, 0, 0);
    W.earth.getWorldQuaternion(cam.prevQ);
    if (W.spin) W.earth.rotation.y += dt * W.spinSpeed;
    if (clouds) clouds.rotation.y += dt * (W.spin ? W.spinSpeed * 1.4 : 0.006);
    moonOrbitPos(MOON_A0 - (t * TAU) / MOON_PERIOD, W.moon.position);
    W.moon.lookAt(0, 0, 0);
    sunBody.rotation.y += dt * 0.04;
    corona.rotation.z += dt * 0.035;
    corona.rotation.y += dt * 0.02;
    corona2.rotation.x -= dt * 0.025;
    corona.scale.setScalar(1 + Math.sin(t * 1.7) * 0.04);
    corona2.scale.setScalar(1 + Math.sin(t * 1.1 + 1) * 0.06);
    glow1.scale.setScalar(W.sunRadius * 4.4 * (1 + Math.sin(t * 2.3) * 0.03));
    atmoRim.material.uniforms.uStr.value = 0.32 + Math.sin(t * 0.8) * 0.03;

    updateSystem(dt, t);
    updateVolcanoes(dt, t);
    if (W.mode === 'galaxy') updateGalaxy(dt, t);

    if (cam.fly) stepFly(dt);
    else { if (W.mode !== 'galaxy') track(dt); ctl.update(); }

    let amp = 0;
    for (let i = cam.shakes.length - 1; i >= 0; i--) {
      const s = cam.shakes[i];
      s.t += dt;
      if (s.t >= s.d) { cam.shakes.splice(i, 1); continue; }
      const k = 1 - s.t / s.d;
      amp += s.s * k * k;
    }
    if (amp > 0) {
      const sc = Math.max(0.3, camera.position.distanceTo(ctl.target) / 34);
      cam.shakeOff.set(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1).multiplyScalar(amp * sc);
      camera.position.add(cam.shakeOff);
    }
    sky.position.copy(camera.position);
    stars.position.copy(camera.position);
    starMat.uniforms.uTime.value = t;
    W.earthVisible = W.mode !== 'galaxy' && earthOnScreen();
  };
  W.render = () => {
    qualityTick();
    if (perfLive) perfLive();
    if (W.mode === 'galaxy') {
      qs.stale = true;
      gal.neb.position.copy(W.camera.position);
      W.galaxyComposer.render();
      return;
    }
    sky.position.copy(W.camera.position);
    stars.position.copy(W.camera.position);
    shadowPolicy();
    W.composer.render();
  };
  /** debug: draw calls / triangles of one full composed frame (incl. shadow + bloom passes) */
  /** debug/tests: has this body been coloured in (explored)? */
  W.isExplored = (n) => (B[n] ? !!B[n].explored : false);
  W.stats = () => {
    const r = W.renderer;
    r.info.autoReset = false;
    r.info.reset();
    if (W.mode !== 'galaxy') r.shadowMap.needsUpdate = true;
    (W.mode === 'galaxy' ? W.galaxyComposer : W.composer).render();
    const out = { calls: r.info.render.calls, triangles: r.info.render.triangles, ...W.info };
    r.info.autoReset = true;
    return out;
  };
  return W;
})();

// ===== 12_galaxy (part) =====
// =====================================================================
// SPACE FOUNDRY v2.1 - 12_galaxy.js  (owner: galaxy agent)
// Procedural barred spiral galaxy behind the interstellar star map (World galaxy mode).
// Hooks called by 10_world.js: Galaxy.build(gal, W), update(dt, t, camera), enter(W), leave(W),
// Galaxy.maxDistance, Galaxy.defaultCam. Extras: Galaxy.overview(), Galaxy.home(), Galaxy.farK
// (0 = local neighbourhood view .. 1 = whole galaxy in view; Interstellar hides its star markers when far).
// Layout: Sol stays at the origin (local star map, 6 units/ly, plane XZ). The galactic centre CEN lies
// DSOL units away in -Z, disc radius RG, so Sol sits on the Local Arm about two thirds of the way out.
// Zooming out drifts the orbit target from Sol toward the centre so the whole spiral ends up framed.
// Look (all generated at load, no image files): one GPU-baked disc texture (diffuse light, bar, bulge,
// 2 major + 2 minor log-spiral arms, dust lanes, star-forming haze; 2048^2, mipmapped, baked once),
// ~150k star points (soft additive sprites, light-conserving size clamp), ~2.7k pink star-forming knots,
// ~15k dust clouds (darkening blend), bulge/core glow sprites, a companion dwarf + an irregular cloud,
// camera-locked far field stars and a "You are here" marker. About 12 draw calls in total.
// Quality: medium/low draw a representative prefix of the (shuffled) stars and dust with proportionally
// larger sprites, so the total light, the spiral, the dust and the glow look the same.
// =====================================================================
const Galaxy = (() => {
  const V3 = THREE.Vector3;
  const DEG = Math.PI / 180;
  const RG = 3000;                        // disc radius (scene units)
  const DSOL = 1900;                      // Sol -> galactic centre
  const CEN = new V3(0, 0, -DSOL);        // galactic centre in galaxy-scene coords
  const HALF = 1.22;                      // half-size of the baked disc plane, in RG
  const B = 0.235;                        // log-spiral b = tan(pitch ~13 deg)
  const R0 = 0.115;                       // arm root radius (bar ends), in RG
  const SOL_R = DSOL / RG, SOL_TH = Math.PI / 2;
  const DEF = { d: 1100, el: 21 * DEG, az: -0.1 };   // first view: neighbourhood + arms + bulge beyond
  const OVR = { d: 9000, el: 72 * DEG, az: 0.18 };   // overview: the whole spiral
  const POSES = { home: DEF, far: OVR, mid: { d: 3600, el: 42 * DEG, az: 0.3 }, top: { d: 10200, el: 89 * DEG, az: 0 },
    edge: { d: 7600, el: 5 * DEG, az: 0.9 }, inside: { d: 260, el: 9 * DEG, az: 0.5 } };
  const N_STARS = 150000, N_DUST = 15000;

  const GA = { maxDistance: 11500, defaultCam: new V3(), farK: 0, debug: null };
  const S = { ok: false, W: null, gal: null, disc: null, level: '', fly: null, camSaved: null, lastT: 0,
    stars: null, dust: null, neb: null, here: null, farPts: null, bgMat: null, nStars: 0, nDust: 0 };
  const U = {                              // uniforms shared by every galaxy material
    uScale: { value: 600 }, uBubR: { value: 200 }, uBubK: { value: 0.2 }, uPR: { value: 1 }, uFar: { value: 0 },
  };
  const _v = new V3(), _v2 = new V3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _db = new THREE.Vector2();

  const offsetFor = (o, k, out) => out.set(Math.sin(o.az) * Math.cos(o.el), Math.sin(o.el), Math.cos(o.az) * Math.cos(o.el)).multiplyScalar(o.d * k);
  offsetFor(DEF, 1, GA.defaultCam);
  /** orbit-target drift: 0 = Sol, 1 = galactic centre, by zoom distance */
  const driftK = (d) => 1 - Math.exp(-Math.max(0, d - 450) / 3000);
  const driftTarget = (d, out) => out.copy(CEN).multiplyScalar(driftK(d));
  const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const portraitK = () => { const a = S.W ? S.W.camera.aspect : 1.6; return a < 1 ? Math.min(2.2, 1 / Math.max(0.45, a)) : 1; };
  function qLevel() {
    const dq = QS.get('gq');                                   // debug override: ?gq=low|medium|high
    if (dq === 'low' || dq === 'medium' || dq === 'high') return dq;
    const q = typeof World !== 'undefined' && World.quality && World.quality.level;
    if (q === 'low' || q === 'medium' || q === 'high') return q;
    const s = Settings.get('quality');
    return s === 'low' || s === 'medium' ? s : 'high';
  }

  // ------------------------------------------------------------ spiral geometry (shared by bake + particles)
  const warp = (r, th) => 0.08 * Math.sin(9 * r + 2 * th) + 0.045 * Math.sin(17 * r - 3 * th + 1.3);
  const psiAt = (r, th) => th + warp(r, th) - Math.log(Math.max(r, 0.004) / R0) / B;
  const PSI_SOL = psiAt(SOL_R, SOL_TH);
  const ARMS = [
    { phi: PSI_SOL + 1.62, w: 1.0, sig: 0.46, rin: R0, rout: 1.0 },             // major arm (inward of Sol)
    { phi: PSI_SOL + 1.62 + Math.PI, w: 1.0, sig: 0.46, rin: R0, rout: 1.0 },   // major arm (outward of Sol)
    { phi: PSI_SOL - 0.12, w: 0.66, sig: 0.36, rin: 0.22, rout: 0.95 },         // Local Arm (Sol on its inner flank)
    { phi: PSI_SOL - 0.12 + Math.PI, w: 0.66, sig: 0.36, rin: 0.22, rout: 0.95 },
  ];
  /** galaxy-local angle of the arm (phase phi, psi offset d) at radius r (inverts the warp) */
  function armTheta(r, phi, d) {
    const base = phi + d + Math.log(r / R0) / B;
    let th = base;
    for (let i = 0; i < 3; i++) th = base - warp(r, th);
    return th;
  }
  const armSig = (a, r) => a.sig * (0.8 + 0.5 * r);
  let BAR_A = ARMS[0].phi;
  for (let i = 0; i < 4; i++) BAR_A = ARMS[0].phi - warp(R0, BAR_A);

  // ------------------------------------------------------------ shaders
  const BAKE_VS = `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
  const BAKE_FS = `
    varying vec2 vUv;
    uniform float uHalf, uB, uR0, uBarA;
    uniform float uPhi[4], uW[4], uSig[4], uRin[4], uRout[4];
    #define PI 3.14159265
    float h12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    float vn(vec2 p) {
      vec2 i = floor(p), f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(mix(h12(i), h12(i + vec2(1.0, 0.0)), u.x), mix(h12(i + vec2(0.0, 1.0)), h12(i + vec2(1.0, 1.0)), u.x), u.y);
    }
    float fbm(vec2 p) {
      float s = 0.0, a = 0.5;
      mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
      for (int i = 0; i < 6; i++) { s += a * vn(p); p = m * p + 3.1; a *= 0.5; }
      return s;
    }
    float ridge(vec2 p) {
      float s = 0.0, a = 0.55;
      mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
      for (int i = 0; i < 5; i++) { float n = 1.0 - abs(vn(p) * 2.0 - 1.0); s += a * n * n * n; p = m * p + 1.7; a *= 0.5; }
      return s;
    }
    float wrapPi(float a) { return a - 2.0 * PI * floor((a + PI) / (2.0 * PI)); }
    float warpF(float r, float th) { return 0.08 * sin(9.0 * r + 2.0 * th) + 0.045 * sin(17.0 * r - 3.0 * th + 1.3); }
    void main() {
      vec2 g = vec2(vUv.x - 0.5, 0.5 - vUv.y) * 2.0 * uHalf;     // galaxy-local (x, z) in disc radii
      float r = length(g);
      float th = atan(g.y, g.x);
      float nA = fbm(g * 7.0), nB = fbm(g * 7.0 + vec2(5.2, 1.3));
      float psi = th + warpF(r, th) - log(max(r, 0.004) / uR0) / uB + (nA - 0.5) * 0.2;
      float arms = 0.0, dust = 0.0, knots = 0.0, young = 0.0;
      for (int k = 0; k < 4; k++) {
        float d = wrapPi(psi - uPhi[k]);
        float span = smoothstep(uRin[k] - 0.04, uRin[k] + 0.09, r) * (1.0 - smoothstep(uRout[k] - 0.22, uRout[k], r));
        float s = uSig[k] * (0.8 + 0.5 * r);
        float wk = uW[k] * span;
        arms += wk * exp(-d * d / (s * s));
        float dd = (d - (0.7 + (nB - 0.5) * 0.5) * s) / (0.24 * s);
        dust += wk * exp(-dd * dd);
        float dk = (d - 0.3 * s) / (0.42 * s);
        knots += wk * exp(-dk * dk);
        float dy = (d + 0.35 * s) / (0.6 * s);
        young += wk * exp(-dy * dy);
      }
      // bar + bulge + core
      vec2 bq = vec2(cos(uBarA) * g.x + sin(uBarA) * g.y, -sin(uBarA) * g.x + cos(uBarA) * g.y);
      float be = length(bq / vec2(uR0 * 1.3, uR0 * 0.36));
      float bar = exp(-be * be * 1.15);
      float bulge = exp(-r / 0.045) + 0.3 * exp(-r * r / 0.025);
      float core = exp(-r / 0.012);
      // feathers / spurs: noise stretched along steeper spirals (two log-polar samples blended to hide the seam)
      float lnr = log(max(r, 0.01));
      float th2 = th < 0.0 ? th + 2.0 * PI : th;
      float fA = fbm(vec2((th - lnr / 0.55) * 2.4, lnr * 9.0));
      float fB = fbm(vec2((th2 - lnr / 0.55) * 2.4 + 11.0, lnr * 9.0 + 5.0));
      float feather = mix(fA, fB, abs(th) / PI);
      float disc = exp(-r / 0.3);
      float halo = exp(-r / 0.6);
      float rim = 1.0 - smoothstep(0.8, 1.07, r + (nB - 0.5) * 0.14);
      float cl = fbm(g * 21.0 + 7.0);
      float clump = smoothstep(0.32, 0.78, cl);
      float fineN = fbm(g * 64.0 + 2.0);
      vec3 cDisc = mix(vec3(1.0, 0.86, 0.70), vec3(0.74, 0.80, 1.0), smoothstep(0.12, 0.75, r));
      vec3 cArm = mix(vec3(1.0, 0.93, 0.86), vec3(0.64, 0.75, 1.0), smoothstep(0.16, 0.7, r));
      vec3 col = vec3(0.0);
      col += cDisc * (disc * 0.22 + halo * 0.045) * rim;
      col += cArm * arms * (0.06 + 0.26 * clump + 0.10 * fineN + 0.16 * smoothstep(0.42, 0.75, feather)) * rim * (0.75 + 0.6 * exp(-r / 0.4));
      col += cArm * smoothstep(0.5, 0.82, feather) * smoothstep(0.02, 0.4, arms) * (1.0 - smoothstep(0.5, 1.0, arms)) * 0.09 * rim * smoothstep(0.18, 0.35, r);
      col += vec3(0.62, 0.74, 1.0) * young * smoothstep(0.5, 0.85, fbm(g * 30.0 + 4.0)) * 0.16 * rim;
      col += vec3(1.0, 0.85, 0.62) * (bar * 0.95 + bulge * 0.7) + vec3(1.0, 0.8, 0.5) * core * 1.25;
      // dust: filaments along the inner arm edges + the bar's leading edges + faint patchy inter-arm dust
      float fil = ridge(g * 15.0 + vec2(nA, nB) * 1.6);
      float lane = exp(-pow((abs(bq.y) - uR0 * 0.3) / (uR0 * 0.07), 2.0)) * smoothstep(uR0 * 0.25, uR0 * 0.55, abs(bq.x)) * (1.0 - smoothstep(uR0 * 0.8, uR0 * 1.3, abs(bq.x))) * step(0.0, bq.x * bq.y);
      float dpatch = smoothstep(0.28, 0.62, fbm(g * 9.0 + 21.0));
      float dAmt = (dust * 0.95 * (0.25 + 0.75 * dpatch) + lane * 0.45) * (0.2 + 0.95 * fil) + 0.24 * smoothstep(0.55, 0.85, fil) * dpatch * smoothstep(0.1, 0.4, r) * (1.0 - smoothstep(0.7, 1.0, r));
      dAmt = clamp(dAmt * smoothstep(0.03, 0.12, r), 0.0, 0.9);
      col = mix(col, col * vec3(0.40, 0.25, 0.16), dAmt);
      // pink star-forming haze + knots just inside the dust lanes
      float kn = knots * smoothstep(0.56, 0.86, fbm(g * 46.0 + 13.0)) * rim;
      col += vec3(1.0, 0.26, 0.46) * kn * 1.05;
      col += vec3(0.9, 0.35, 0.55) * knots * 0.018 * rim;
      gl_FragColor = vec4(sqrt(clamp(col, 0.0, 1.0)), 1.0);
    }`;
  const DISC_VS = `
    varying vec2 vUv;
    varying vec3 vW;
    void main() {
      vUv = uv;
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vW = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`;
  const DISC_FS = `
    uniform sampler2D uMap;
    uniform float uGain, uBubR, uBubK;
    varying vec2 vUv;
    varying vec3 vW;
    void main() {
      vec3 c = texture2D(uMap, vUv).rgb;
      c *= c;
      float bub = mix(uBubK, 1.0, smoothstep(uBubR * 0.4, uBubR * 1.5, length(vW)));
      gl_FragColor = vec4(c * (uGain * bub), 1.0);
    }`;
  // stars / knots: world-size soft sprites; below uMinPx the sprite stays uMinPx wide and dims (light-conserving)
  const PTS_VS = `
    attribute vec3 aColor;
    attribute float aSize;
    uniform float uScale, uSizeK, uMinPx, uMaxPx, uBubR, uBubK, uNear, uGain;
    varying vec3 vCol;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vec4 mv = viewMatrix * wp;
      gl_Position = projectionMatrix * mv;
      float dist = max(-mv.z, 0.01);
      float px = aSize * uSizeK * uScale / dist;
      float k = 1.0;
      if (px < uMinPx) { k = px * px / (uMinPx * uMinPx); px = uMinPx; }
      px = min(px, uMaxPx);
      float bub = mix(uBubK, 1.0, smoothstep(uBubR * 0.4, uBubR * 1.5, length(wp.xyz)));
      float nf = smoothstep(uNear * 0.25, uNear, dist);
      vCol = aColor * (k * bub * nf * uGain);
      gl_PointSize = px;
      if (vCol.r + vCol.g + vCol.b < 0.0004) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    }`;
  const PTS_FS = `
    uniform float uSharp;
    varying vec3 vCol;
    void main() {
      vec2 p = gl_PointCoord * 2.0 - 1.0;
      float r2 = dot(p, p);
      if (r2 > 1.0) discard;
      float a = exp(-r2 * 4.0) * (1.0 - r2) + uSharp * exp(-r2 * 26.0);
      gl_FragColor = vec4(vCol * a, 1.0);
    }`;
  const DUST_VS = `
    attribute float aSize;
    attribute float aAlpha;
    uniform float uScale, uSizeK, uMinPx, uMaxPx, uBubR, uBubK, uNear;
    varying float vA;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vec4 mv = viewMatrix * wp;
      gl_Position = projectionMatrix * mv;
      float dist = max(-mv.z, 0.01);
      float px = aSize * uSizeK * uScale / dist;
      float k = 1.0;
      if (px < uMinPx) { k = px * px / (uMinPx * uMinPx); px = uMinPx; }
      px = min(px, uMaxPx);
      float bub = mix(uBubK * 0.5, 1.0, smoothstep(uBubR * 0.4, uBubR * 1.5, length(wp.xyz)));
      float nf = smoothstep(uNear * 0.3, uNear, dist);
      vA = aAlpha * k * bub * nf;
      gl_PointSize = px;
      if (vA < 0.004) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    }`;
  const DUST_FS = `
    uniform vec3 uCol;
    varying float vA;
    void main() {
      vec2 p = gl_PointCoord * 2.0 - 1.0;
      float r2 = dot(p, p);
      if (r2 > 1.0) discard;
      float a = exp(-r2 * 3.2) * (1.0 - r2);
      gl_FragColor = vec4(uCol, vA * a);
    }`;
  const FAR_VS = `
    attribute vec3 aColor;
    attribute float aSize;
    uniform float uPR;
    varying vec3 vCol;
    void main() {
      vec3 d = (viewMatrix * vec4(position, 0.0)).xyz;
      gl_Position = projectionMatrix * vec4(d * 30000.0, 1.0);
      vCol = aColor;
      gl_PointSize = aSize * uPR;
    }`;
  const FAR_FS = `
    varying vec3 vCol;
    void main() {
      float d = length(gl_PointCoord - 0.5);
      float a = 1.0 - smoothstep(0.05, 0.5, d);
      gl_FragColor = vec4(vCol * a * a, 1.0);
    }`;
  const BG_VS = `
    varying vec3 vDir;
    void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
  const BG_FS = `
    uniform float uFar;
    varying vec3 vDir;
    void main() {
      vec3 d = normalize(vDir);
      float g = 0.5 + 0.5 * d.y;
      vec3 col = mix(vec3(0.0011, 0.0014, 0.0036), vec3(0.0026, 0.0030, 0.0070), g);
      col += vec3(0.0030, 0.0018, 0.0042) * (0.5 + 0.5 * sin(d.x * 3.1 + d.z * 2.3 + sin(d.y * 4.0 + d.x * 2.0)));
      col += vec3(0.006, 0.005, 0.008) * exp(-d.y * d.y * 40.0) * (1.0 - uFar);
      gl_FragColor = vec4(col, 1.0);
    }`;

  // ------------------------------------------------------------ build
  function bakeDisc(renderer) {
    const N = 2048;
    const rt = new THREE.WebGLRenderTarget(N, N, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      depthBuffer: false, stencilBuffer: false });
    rt.texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const mat = new THREE.ShaderMaterial({ vertexShader: BAKE_VS, fragmentShader: BAKE_FS, depthTest: false, depthWrite: false,
      uniforms: { uHalf: { value: HALF }, uB: { value: B }, uR0: { value: R0 }, uBarA: { value: BAR_A },
        uPhi: { value: ARMS.map((a) => a.phi) }, uW: { value: ARMS.map((a) => a.w) }, uSig: { value: ARMS.map((a) => a.sig) },
        uRin: { value: ARMS.map((a) => a.rin) }, uRout: { value: ARMS.map((a) => a.rout) } } });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    quad.frustumCulled = false;
    const sc = new THREE.Scene();
    sc.add(quad);
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const prev = renderer.getRenderTarget(), ac = renderer.autoClear;
    renderer.autoClear = true;
    renderer.setRenderTarget(rt);
    renderer.render(sc, cam);
    renderer.setRenderTarget(prev);
    renderer.autoClear = ac;
    mat.dispose();
    quad.geometry.dispose();
    return rt;
  }
  function glowTex(stops) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 256;
    const x = cv.getContext('2d');
    const g = x.createRadialGradient(128, 128, 0, 128, 128, 128);
    for (const [o, a] of stops) g.addColorStop(o, `rgba(255,255,255,${a})`);
    x.fillStyle = g;
    x.fillRect(0, 0, 256, 256);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }
  function ptsMat(extra, fs = PTS_FS, vs = PTS_VS, blending = THREE.AdditiveBlending) {
    return new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: fs, transparent: true, depthWrite: false, blending,
      uniforms: Object.assign({ uScale: U.uScale, uBubR: U.uBubR, uBubK: U.uBubK, uSizeK: { value: 1 } }, extra) });
  }
  function shuffledSlots(n, rnd) {
    const p = new Uint32Array(n);
    for (let i = 0; i < n; i++) p[i] = i;
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = p[i]; p[i] = p[j]; p[j] = t; }
    return p;
  }

  function buildStars() {
    const rnd = mulberry32(20261203);
    const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(TAU * rnd());
    const n = N_STARS, slot = shuffledSlots(n, rnd);
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n);
    let i = 0;
    const put = (x, y, z, c, lum, s) => {
      if (i >= n) return false;
      const j = slot[i++];
      pos[j * 3] = x; pos[j * 3 + 1] = y; pos[j * 3 + 2] = z;
      col[j * 3] = c[0] * lum; col[j * 3 + 1] = c[1] * lum; col[j * 3 + 2] = c[2] * lum;
      size[j] = s;
      return true;
    };
    const pickC = (pal) => pal[Math.floor(rnd() * pal.length)];
    const giant = (s0, s1) => s0 + (s1 - s0) * Math.pow(rnd(), 9);
    const WARM = [[1, 0.82, 0.58], [1, 0.9, 0.74], [1, 0.74, 0.48], [1, 0.95, 0.85]];
    const BLUE = [[0.72, 0.82, 1], [0.86, 0.91, 1], [1, 0.97, 0.92], [0.62, 0.74, 1]];
    const FIELD = [[1, 0.93, 0.82], [1, 0.84, 0.68], [0.9, 0.92, 1], [1, 0.72, 0.52], [1, 1, 1]];
    const armPick = () => { const tot = ARMS.reduce((s, a) => s + a.w * (a.rout - a.rin), 0); let u = rnd() * tot; for (const a of ARMS) { u -= a.w * (a.rout - a.rin); if (u <= 0) return a; } return ARMS[0]; };
    const armR = (a) => { for (let k = 0; k < 20; k++) { const r = a.rin + rnd() * (a.rout - a.rin); if (rnd() < Math.exp(-(r - a.rin) / 0.5) * (r > a.rout - 0.15 ? (a.rout - r) / 0.15 : 1)) return r; } return a.rin + 0.2; };
    const onArm = (a, r, d, out) => { const th = armTheta(r, a.phi, d); out.x = Math.cos(th) * r * RG; out.z = Math.sin(th) * r * RG; return out; };
    const tmp = { x: 0, z: 0 };
    const cb = Math.cos(BAR_A), sb = Math.sin(BAR_A);
    // 1) bulge spheroid (12%)
    for (let k = 0, m = n * 0.12; k < m; k++) {
      const sc = 0.035 * RG * (0.45 + Math.pow(rnd(), 2) * 1.6);
      put(gauss() * sc, gauss() * sc * 0.62, gauss() * sc, pickC(WARM), 0.5 + rnd() * 0.3, giant(2.4, 9));
    }
    // 2) bar (10%)
    for (let k = 0, m = n * 0.1; k < m; k++) {
      const u = clamp(gauss() * 0.5, -1.15, 1.15) * R0 * RG, v = gauss() * R0 * RG * 0.17, y = gauss() * 42;
      put(u * cb - v * sb, y, u * sb + v * cb, pickC(WARM), 0.5 + rnd() * 0.35, giant(2.4, 8));
    }
    // 3) spiral arms: smooth part + star clouds (40%)
    const clouds = [];
    for (let k = 0; k < 760; k++) {
      const a = armPick(), r = armR(a), s = armSig(a, r);
      onArm(a, r, gauss() * s * 0.45, tmp);
      clouds.push({ x: tmp.x, z: tmp.z, rad: 25 + rnd() * 75 + r * 40, r });
    }
    for (let k = 0, m = n * 0.4; k < m; k++) {
      const c = rnd() < 0.55 ? clouds[Math.floor(rnd() * clouds.length)] : null;
      let r;
      if (c) { tmp.x = c.x + gauss() * c.rad; tmp.z = c.z + gauss() * c.rad; r = c.r; }
      else { const a = armPick(); r = armR(a); onArm(a, r, gauss() * armSig(a, r) * 0.62, tmp); }
      const col0 = r > 0.3 ? pickC(BLUE) : (rnd() < 0.5 ? pickC(WARM) : pickC(BLUE));
      put(tmp.x, gauss() * (16 + r * 22), tmp.z, col0, 0.55 + rnd() * 0.55, giant(2.2, 11));
    }
    // 4) young blue associations just outside the arm centres (5%)
    for (let k = 0, m = n * 0.05; k < m;) {
      const a = armPick(), r = Math.max(0.2, armR(a)), s = armSig(a, r);
      onArm(a, r, -0.35 * s + gauss() * s * 0.25, tmp);
      const cnt = 5 + Math.floor(rnd() * 16), rad = 8 + rnd() * 26;
      for (let q = 0; q < cnt && k < m; q++, k++) put(tmp.x + gauss() * rad, gauss() * 9, tmp.z + gauss() * rad, pickC(BLUE), 1.2 + rnd() * 1.2, giant(3.2, 12));
    }
    // 5) disc field stars (27%)
    for (let k = 0, m = n * 0.27; k < m; k++) {
      let r = -0.26 * Math.log((1 - rnd()) * (1 - rnd()));
      if (r > 1.08) r = rnd() * 1.08;
      const th = rnd() * TAU;
      put(Math.cos(th) * r * RG, gauss() * (26 + r * 50), Math.sin(th) * r * RG, pickC(FIELD), 0.32 + rnd() * 0.45, giant(2.0, 8));
    }
    // 6) halo + globular clusters (3.5%)
    for (let k = 0, m = n * 0.02; k < m; k++) {
      _v.set(gauss(), gauss() * 0.8, gauss()).normalize().multiplyScalar((0.12 + Math.pow(rnd(), 0.6) * 1.0) * RG);
      put(_v.x, _v.y, _v.z, pickC(WARM), 0.28 + rnd() * 0.3, 2.2);
    }
    for (let g = 0; g < 48; g++) {
      _v.set(gauss(), gauss() * 0.7, gauss()).normalize().multiplyScalar((0.1 + Math.pow(rnd(), 0.8) * 0.7) * RG);
      const sc = 6 + rnd() * 10;
      for (let q = 0; q < 110; q++) put(_v.x + gauss() * sc, _v.y + gauss() * sc, _v.z + gauss() * sc, [1, 0.88, 0.7], 0.7 + rnd() * 0.4, 2.4);
    }
    // 7) companion dwarf elliptical + an irregular cloud (beyond the rim)
    const cA = SOL_TH + 2.35, cB = SOL_TH - 2.05;
    S.compA = new V3(Math.cos(cA) * 1.36 * RG, 260, Math.sin(cA) * 1.36 * RG);
    S.compB = new V3(Math.cos(cB) * 1.22 * RG, -190, Math.sin(cB) * 1.22 * RG);
    for (let k = 0; k < 2600; k++) {
      const sc = 0.45 + Math.pow(rnd(), 2) * 1.3;
      put(S.compA.x + gauss() * 90 * sc, S.compA.y + gauss() * 55 * sc, S.compA.z + gauss() * 70 * sc, pickC(WARM), 0.55 + rnd() * 0.35, giant(2.4, 7));
    }
    const sub = [[0, 0, 70], [110, 40, 55], [-70, 90, 45]];
    for (let k = 0; k < 1700; k++) {
      const s = sub[k % 3];
      put(S.compB.x + s[0] + gauss() * s[2], S.compB.y + gauss() * 30, S.compB.z + s[1] + gauss() * s[2], rnd() < 0.15 ? [1, 0.4, 0.6] : pickC(BLUE), 0.6 + rnd() * 0.6, giant(2.4, 8));
    }
    // fill any remainder with disc field stars
    while (i < n) {
      const r = rnd() * 1.0, th = rnd() * TAU;
      put(Math.cos(th) * r * RG, gauss() * 40, Math.sin(th) * r * RG, pickC(FIELD), 0.3, 2.2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.boundingSphere = new THREE.Sphere(new V3(), RG * 1.6);
    const mat = ptsMat({ uMinPx: { value: 1.7 }, uMaxPx: { value: 7 }, uNear: { value: 30 }, uGain: { value: 1 }, uSharp: { value: 0.55 } });
    const p = new THREE.Points(g, mat);
    p.frustumCulled = false;
    p.renderOrder = -6;
    S.nStars = n;
    return p;
  }
  function buildKnots() {
    const rnd = mulberry32(911);
    const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(TAU * rnd());
    const P = [], C = [], Z = [];
    const tmp = { x: 0, z: 0 };
    for (let k = 0; k < 720; k++) {
      const a = ARMS[k % 4 < 2 ? k % 2 : (rnd() < 0.5 ? 2 : 3)];
      const r = a.rin + 0.04 + Math.pow(rnd(), 1.1) * (a.rout - a.rin - 0.16), s = armSig(a, r);
      const th = armTheta(r, a.phi, 0.28 * s + gauss() * s * 0.4);
      tmp.x = Math.cos(th) * r * RG; tmp.z = Math.sin(th) * r * RG;
      const cnt = 2 + Math.floor(rnd() * 6), rad = 5 + rnd() * 18;
      for (let q = 0; q < cnt; q++) {
        P.push(tmp.x + gauss() * rad, gauss() * 5, tmp.z + gauss() * rad);
        const blue = rnd() < 0.2, lum = blue ? 0.7 + rnd() * 0.5 : 0.45 + rnd() * 0.55;
        const c = blue ? [0.7, 0.82, 1] : [1, 0.28 + rnd() * 0.14, 0.46 + rnd() * 0.14];
        C.push(c[0] * lum, c[1] * lum, c[2] * lum);
        Z.push(blue ? 3 + rnd() * 4 : 5 + rnd() * 11);
      }
      if (rnd() < 0.25) { P.push(tmp.x, 0, tmp.z); C.push(0.16, 0.045, 0.075); Z.push(30 + rnd() * 30); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('aColor', new THREE.Float32BufferAttribute(C, 3));
    g.setAttribute('aSize', new THREE.Float32BufferAttribute(Z, 1));
    const mat = ptsMat({ uMinPx: { value: 1.7 }, uMaxPx: { value: 16 }, uNear: { value: 90 }, uGain: { value: 1 }, uSharp: { value: 0.3 } });
    const p = new THREE.Points(g, mat);
    p.frustumCulled = false;
    p.renderOrder = -5;
    return p;
  }
  function buildDust() {
    const rnd = mulberry32(4242);
    const gauss = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(TAU * rnd());
    const n = N_DUST, slot = shuffledSlots(n, rnd);
    const pos = new Float32Array(n * 3), size = new Float32Array(n), al = new Float32Array(n);
    let i = 0;
    const put = (x, y, z, s, a) => { if (i >= n) return; const j = slot[i++]; pos[j * 3] = x; pos[j * 3 + 1] = y; pos[j * 3 + 2] = z; size[j] = s; al[j] = a; };
    const cb = Math.cos(BAR_A), sb = Math.sin(BAR_A);
    // filaments along the inner edges of the arms
    while (i < n * 0.82) {
      const a = ARMS[Math.floor(rnd() * 4)];
      const r0 = a.rin + 0.03 + rnd() * (a.rout - a.rin - 0.12);
      const len = 6 + Math.floor(rnd() * 16), dr = (0.004 + rnd() * 0.01) * (rnd() < 0.5 ? -1 : 1);
      let dOff = 0.72 + gauss() * 0.12;
      const wk = a.w > 0.9 ? 1 : 0.75;
      for (let q = 0; q < len; q++) {
        const r = r0 + dr * q;
        if (r < a.rin || r > a.rout - 0.04) break;
        const s = armSig(a, r);
        dOff += gauss() * 0.05;
        const th = armTheta(r, a.phi, dOff * s);
        put(Math.cos(th) * r * RG + gauss() * 10, gauss() * 7, Math.sin(th) * r * RG + gauss() * 10, 26 + rnd() * 46 + r * 26, (0.16 + rnd() * 0.24) * wk);
      }
    }
    // bar lanes on the leading edges
    for (let k = 0; k < n * 0.08; k++) {
      const side = rnd() < 0.5 ? 1 : -1;
      const u = side * (0.3 + rnd() * 0.9) * R0 * RG, v = side * (0.3 + gauss() * 0.04) * R0 * RG;
      put(u * cb - v * sb, gauss() * 5, u * sb + v * cb, 18 + rnd() * 26, 0.22 + rnd() * 0.2);
    }
    // patchy inter-arm dust
    while (i < n) {
      const r = 0.12 + Math.pow(rnd(), 0.8) * 0.8, th = rnd() * TAU;
      put(Math.cos(th) * r * RG, gauss() * 12, Math.sin(th) * r * RG, 40 + rnd() * 60, 0.06 + rnd() * 0.08);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(al, 1));
    const mat = ptsMat({ uMinPx: { value: 2.2 }, uMaxPx: { value: 90 }, uNear: { value: 140 }, uCol: { value: new THREE.Color(0.034, 0.021, 0.014) } },
      DUST_FS, DUST_VS, THREE.NormalBlending);
    const p = new THREE.Points(g, mat);
    p.frustumCulled = false;
    p.renderOrder = -7;
    S.nDust = n;
    return p;
  }
  function buildFarStars() {
    const rnd = mulberry32(77031);
    const n = 6000, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n);
    const tints = [[1, 1, 1], [0.82, 0.88, 1], [1, 0.9, 0.76], [0.76, 0.84, 1], [1, 0.8, 0.9]];
    for (let i = 0; i < n; i++) {
      _v.set(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1);
      if (_v.lengthSq() < 1e-4) _v.set(0, 1, 0);
      _v.normalize().toArray(pos, i * 3);
      const big = Math.pow(rnd(), 7), t = tints[Math.floor(rnd() * tints.length)], l = 0.12 + Math.pow(rnd(), 2.5) * 0.55 + big * 0.5;
      col[i * 3] = t[0] * l; col[i * 3 + 1] = t[1] * l; col[i * 3 + 2] = t[2] * l;
      size[i] = 1.1 + big * 2.6 + rnd() * 0.6;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    const p = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: FAR_VS, fragmentShader: FAR_FS, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, uniforms: { uPR: U.uPR } }));
    p.frustumCulled = false;
    p.renderOrder = -9;
    return p;
  }
  function labelTex() {
    const cv = document.createElement('canvas');
    cv.width = 640; cv.height = 180;
    const x = cv.getContext('2d');
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.font = '800 60px "Segoe UI", system-ui, sans-serif';
    x.shadowColor = 'rgba(0,0,0,0.85)';
    x.shadowBlur = 14;
    x.fillStyle = '#fff3d2';
    x.fillText('YOU ARE HERE', 320, 62);
    x.font = '600 38px "Segoe UI", system-ui, sans-serif';
    x.fillStyle = '#ffd27a';
    x.fillText('Sol · Local Arm', 320, 132);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }
  function buildHere() {
    const g = new THREE.Group();
    g.name = 'galaxy-you-are-here';
    const mk = (geo, color, opacity) => {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.5), transparent: true, opacity,
        blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, side: THREE.DoubleSide }));
      m.renderOrder = 20;
      return m;
    };
    const ring = mk(new THREE.RingGeometry(0.82, 1, 96).rotateX(-Math.PI / 2), '#ffcf4a', 0.95);
    const ring2 = mk(new THREE.RingGeometry(1.42, 1.5, 96).rotateX(-Math.PI / 2), '#66e3ff', 0.55);
    const fill = mk(new THREE.CircleGeometry(0.82, 64).rotateX(-Math.PI / 2), '#ffcf4a', 0.1);
    const beam = mk(new THREE.PlaneGeometry(0.035, 1).translate(0, 0.5, 0), '#ffe3a0', 0.8);
    const lbl = new THREE.Sprite(new THREE.SpriteMaterial({ map: labelTex(), transparent: true, depthWrite: false, depthTest: false }));
    lbl.center.set(0.5, 0);
    lbl.renderOrder = 21;
    g.add(fill, ring, ring2, beam, lbl);
    g.userData = { ring, ring2, fill, beam, lbl, mats: [ring.material, ring2.material, fill.material, beam.material, lbl.material], base: [0.85, 0.55, 0.04, 0.7, 1] };
    g.visible = false;
    return g;
  }

  GA.build = (gal, W) => {
    const t0 = performance.now();
    try {
      S.W = W; S.gal = gal;
      // retire the old local-only backdrop: faint star disc hidden, nebula sphere restyled as a cheap deep-space gradient
      if (gal.dust) gal.dust.visible = false;
      if (gal.neb) {
        S.bgMat = new THREE.ShaderMaterial({ vertexShader: BG_VS, fragmentShader: BG_FS, side: THREE.BackSide, depthWrite: false, depthTest: false,
          uniforms: { uFar: U.uFar } });
        gal.neb.material = S.bgMat;
      }
      const disc = (S.disc = new THREE.Group());
      disc.name = 'spiral-galaxy';
      disc.position.copy(CEN);
      gal.scene.add(disc);
      const rt = (S.rt = bakeDisc(W.renderer));
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(2 * HALF * RG, 2 * HALF * RG).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
        vertexShader: DISC_VS, fragmentShader: DISC_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        uniforms: { uMap: { value: rt.texture }, uGain: { value: 1 }, uBubR: U.uBubR, uBubK: U.uBubK } }));
      plane.renderOrder = -8;
      plane.frustumCulled = false;
      S.plane = plane;
      S.dust = buildDust();
      S.stars = buildStars();
      S.neb = buildKnots();
      const soft = glowTex([[0, 1], [0.08, 0.8], [0.22, 0.38], [0.45, 0.12], [0.7, 0.03], [1, 0]]);
      const sprite = (color, k, w, h) => {
        const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: soft, color: new THREE.Color(color).multiplyScalar(k), blending: THREE.AdditiveBlending,
          transparent: true, depthWrite: false }));
        s.scale.set(w, h, 1);
        s.renderOrder = -4;
        return s;
      };
      const bulge = sprite('#ffcf9a', 0.42, 0.62 * RG, 0.5 * RG);
      const core = sprite('#fff0d8', 0.85, 0.12 * RG, 0.1 * RG);
      const compA = sprite('#ffe8c8', 0.5, 330, 230); compA.position.copy(S.compA);
      const compB = sprite('#b8ccff', 0.16, 420, 300); compB.position.copy(S.compB);
      disc.add(plane, S.dust, S.stars, S.neb, bulge, core, compA, compB);
      S.farPts = buildFarStars();
      gal.scene.add(S.farPts);
      S.here = buildHere();
      gal.scene.add(S.here);
      applyQuality(qLevel());
      S.ok = true;
      GA.debug = S;
      S.buildMs = Math.round(performance.now() - t0);
      Bus.on('ready', onReady);
      Bus.on('settings', (e) => { if (e && e.key === 'quality') applyQuality(qLevel()); });
    } catch (err) { console.error('[Galaxy.build]', err); S.ok = false; }
  };

  function applyQuality(lv) {
    if (!S.stars) return;
    S.level = lv;
    const frac = lv === 'low' ? 0.5 : lv === 'medium' ? 0.75 : 1;
    S.stars.geometry.setDrawRange(0, Math.floor(S.nStars * frac));
    S.stars.material.uniforms.uSizeK.value = 1 / Math.sqrt(frac);
    S.dust.geometry.setDrawRange(0, Math.floor(S.nDust * frac));
    S.dust.material.uniforms.uSizeK.value = 1 / Math.sqrt(frac);
  }

  // ------------------------------------------------------------ camera: drift, flights, poses
  function stepFly(dt) {
    const f = S.fly, ctl = S.W.controls, cam = S.W.camera;
    f.t += dt;
    const k = Math.min(1, f.t / f.dur), e = Ease.inOutCubic(k);
    ctl.target.lerpVectors(f.t0, f.t1, e);
    const l0 = Math.max(1, f.o0.length()), l1 = Math.max(1, f.o1.length());
    _v.copy(f.o0).divideScalar(l0);
    _v2.copy(f.o1).divideScalar(l1);
    _q.setFromUnitVectors(_v, _v2);
    _q2.identity().slerp(_q, e);
    _v.applyQuaternion(_q2);
    cam.position.copy(ctl.target).addScaledVector(_v, l0 * Math.pow(l1 / l0, e));
    cam.lookAt(ctl.target);
    if (k >= 1) { S.fly = null; ctl.enabled = true; }
  }
  function flyTo(pose, dur) {
    const W = S.W, ctl = W.controls;
    const off = offsetFor(pose, portraitK(), new V3());
    S.fly = { t: 0, dur, t0: ctl.target.clone(), t1: driftTarget(off.length(), new V3()), o0: W.camera.position.clone().sub(ctl.target), o1: off };
    ctl.enabled = false;
  }
  function poseNow(pose) {
    const W = S.W, ctl = W.controls;
    const off = offsetFor(pose, portraitK(), new V3());
    driftTarget(off.length(), ctl.target);
    W.camera.position.copy(ctl.target).add(off);
    W.camera.lookAt(ctl.target);
    ctl.update();
  }
  function go(kind) {
    if (!S.ok) return;
    const W = S.W;
    if (W.mode !== 'galaxy') W.setMode('galaxy');
    flyTo(kind === 'far' ? OVR : DEF, kind === 'far' ? 2.6 : 2.2);
  }
  GA.overview = () => go('far');
  GA.home = () => go('home');
  /** debug: ?gbench=1 -> CPU cost of the galaxy hooks + an Overview/Neighbourhood flight check, printed to #testout */
  function bench() {
    const W = S.W, out = { buildMs: S.buildMs, level: S.level, stars: S.stars.geometry.drawRange.count, dust: S.dust.geometry.drawRange.count };
    if (W.mode !== 'galaxy') W.setMode('galaxy');
    const N = 300;
    let t0 = performance.now();
    for (let i = 0; i < N; i++) GA.update(1 / 60, G.time + i / 60, W.camera);
    out.galaxyUpdateMs = +((performance.now() - t0) / N).toFixed(4);
    if (typeof Interstellar !== 'undefined') {
      t0 = performance.now();
      for (let i = 0; i < N; i++) Interstellar.update(1 / 60, G.time + i / 60);
      out.interUpdateMs = +((performance.now() - t0) / N).toFixed(4);
    }
    const run = (sec) => { for (let i = 0; i < sec * 30; i++) W.update(1 / 30, G.time + i / 30); };
    GA.overview(); run(3.2);
    out.overviewDist = Math.round(W.camera.position.distanceTo(W.controls.target));
    out.overviewTargetToCentre = Math.round(W.controls.target.distanceTo(CEN));
    out.farK = +GA.farK.toFixed(2);
    out.hereVisible = S.here.visible;
    GA.home(); run(3);
    out.homeDist = Math.round(W.camera.position.distanceTo(W.controls.target));
    out.homeTargetToSol = Math.round(W.controls.target.length());
    out.ctlEnabled = W.controls.enabled;
    out.calls = W.stats ? W.stats().calls : -1;
    const o = document.getElementById('testout');
    if (o) { o.hidden = false; o.textContent = 'GBENCH ' + JSON.stringify(out); }
  }
  function onReady() {
    if (QS.has('gbench')) { try { bench(); } catch (err) { console.error('[Galaxy.bench]', err); } return; }
    // debug/screenshots: ?gview=home|far|mid|top|edge|inside ; ?view=galaxy boots into the real first view
    const gv = QS.get('gview') || (QS.get('view') === 'galaxy' ? 'home' : null);
    if (!gv || !POSES[gv] || !S.ok) return;
    const W = S.W;
    if (W.mode !== 'galaxy') W.setMode('galaxy');
    poseNow(POSES[gv]);
    W.update(0, G.time);
    W.render();
  }

  GA.enter = (W) => {
    if (!S.ok) return;
    const cam = W.camera;
    if (!S.camSaved) S.camSaved = { near: cam.near, far: cam.far, zoom: W.controls.zoomSpeed };
    cam.near = 1;
    cam.far = 90000;
    cam.updateProjectionMatrix();
    W.controls.zoomSpeed = Math.max(S.camSaved.zoom, 2.1);   // ~20 wheel notches from Sol to the whole galaxy
    S.fly = null;
  };
  GA.leave = (W) => {
    if (S.fly) { S.fly = null; W.controls.enabled = true; }
    if (S.camSaved) {
      W.camera.near = S.camSaved.near;
      W.camera.far = S.camSaved.far;
      W.camera.updateProjectionMatrix();
      W.controls.zoomSpeed = S.camSaved.zoom;
      S.camSaved = null;
    }
    if (S.here) S.here.visible = false;
  };

  GA.update = (dt, t, camera) => {
    if (!S.ok) return;
    const W = S.W, ctl = W.controls;
    const lv = qLevel();
    if (lv !== S.level) applyQuality(lv);
    // very slow, gently rocking spin about the centre (Sol keeps its place on the Local Arm)
    S.disc.rotation.y = 0.2 * Math.sin((t * TAU) / 600);
    // framing: zooming out drifts the orbit target toward the galactic centre (pan: camera moves with it)
    if (S.fly) stepFly(dt);
    else if (ctl.enabled) {
      const d = camera.position.distanceTo(ctl.target);
      driftTarget(d, _v).sub(ctl.target).multiplyScalar(1 - Math.exp(-5 * Math.min(dt, 0.1)));
      if (_v.lengthSq() > 1e-6) { ctl.target.add(_v); camera.position.add(_v); }
    }
    const zoom = camera.position.distanceTo(ctl.target);
    const far = (GA.farK = sstep(1400, 3600, zoom));
    // per-frame uniforms (sprite scale, local bubble around Sol so the star map stays readable up close)
    W.renderer.getDrawingBufferSize(_db);
    U.uScale.value = _db.y / (2 * Math.tan((camera.fov * DEG) / 2));
    U.uPR.value = W.renderer.getPixelRatio();
    U.uBubR.value = clamp(zoom * 0.5, 150, 1600);
    U.uBubK.value = lerp(0.16, 1, sstep(1500, 3800, zoom));
    U.uFar.value = far;
    S.neb.material.uniforms.uGain.value = lerp(1, 3.6, far);
    S.farPts.position.copy(camera.position);
    if (S.gal.rings) {
      S.gal.rings.visible = far < 0.98;
      S.gal.rings.material.opacity = 0.12 * (1 - far);
    }
    // "You are here" marker: screen-constant, fades in as the camera pulls away from Sol
    const h = S.here, dSol = camera.position.length();
    const a = sstep(1300, 2600, dSol);
    h.visible = a > 0.01;
    if (h.visible) {
      const u = h.userData, sc = dSol * 0.024 * (1 + 0.05 * Math.sin(t * 2.2));
      u.ring.scale.setScalar(sc);
      u.fill.scale.setScalar(sc);
      u.ring2.scale.setScalar(sc * (1 + 0.12 * ((t * 0.6) % 1)));
      u.beam.scale.set(dSol * 0.05, dSol * 0.075, 1);
      u.beam.quaternion.copy(camera.quaternion);
      u.lbl.position.set(0, 1, 0).applyQuaternion(camera.quaternion).multiplyScalar(dSol * 0.077);
      u.lbl.scale.set(dSol * 0.14, dSol * 0.0394, 1);
      u.mats.forEach((m, i) => { m.opacity = u.base[i] * a; });
      u.ring2.material.opacity = u.base[1] * a * (1 - ((t * 0.6) % 1));
    }
  };
  return GA;
})();

// ===== 20_machines (part) =====
// =====================================================================
// ORBITAL FOUNDRY v2 - 20_machines.js  (owner: machines builder)
// Every Earth-side building (land/ocean/desert/forest/volcano/coast/orbit/base) + HQ + storage silos.
// One parametric model builder per family with a tier argument (T1 plain, T2 yellow, T3 cyan glow,
// T4 magenta glow, T5 gold + white-hot core). Models are merged vertex-coloured geometry per
// part x material and drawn with ONE InstancedMesh per (building, part, material, parent), so the
// whole planet costs a few hundred draw calls. Each model keeps a light "virtual" Object3D tree
// (root + parts) in the scene graph for animation, popIns/boings, FX positions and HUD popups.
// Idle animation is declared per part (spin / osc / move / pulse / level / track).
// Debug: ?mgallery=1..4 (all families x tiers in rows, close-up camera), ?mstat=1 (logs draw calls).
// =====================================================================
const Machines = (() => {
  const M = { instances: {}, hq: null, records: [], silos: [] };
  const GALLERY = parseInt(QS.get('mgallery') || '0', 10) || 0;
  const C = {
    steel: '#8792a8', steelD: '#566179', dark: '#3a4257', black: '#23262e', white: '#eef2f8', light: '#c9d2de',
    concrete: '#a3abbb', yellow: '#ffc531', orange: '#ff7a2f', red: '#ec4a3c', pink: '#ff4f9a', cyan: '#57c8ff',
    violet: '#b98aff', green: '#5fd65a', wood: '#b7783f', woodD: '#7d4e2a', leaf: '#4fc94a', leafD: '#2f9a3f',
    clay: '#c9714a', brick: '#b5523b', sand: '#e8c98a', dirt: '#8a6a4a', gold: '#f2b632', goldD: '#c98a1c',
    glass: '#a8e6ff', oil: '#ffb547', navy: '#2549ab', panel: '#1d3c94', ura: '#9dff6a', lava: '#ff6a2b',
    plasma: '#ff7ef0', met: '#b07cff', water: '#4fb6ff', rock: '#6f6a78', soot: '#2b2b30', teal: '#7cf2c0',
  };
  const ACC = ['#d9dee8', '#ffc531', '#3fe0ff', '#ff4fd8', '#f2b632'];   // tier accent paint
  const GLW = ['#ff8a3c', '#ffd84a', '#3fe0ff', '#ff4fd8', '#fff1c2'];   // tier glow
  const BEAC = ['#ff3b3b', '#ffd84a', '#3fe0ff', '#ff4fd8', '#fff6d8'];
  const TSCALE = [0.92, 1.0, 1.1, 1.2, 1.3];

  // ------------------------------------------------------------ scratch objects
  const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _qA = new THREE.Quaternion();
  const _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
  const _va = new THREE.Vector3(), _vb = new THREE.Vector3(), _vc = new THREE.Vector3(), _vd = new THREE.Vector3();
  const _vA = new THREE.Vector3(), _vB = new THREE.Vector3(), _col = new THREE.Color();
  const WHITE = new THREE.Color(1, 1, 1);
  const ZERO_M = new THREE.Matrix4().makeScale(0, 0, 0);
  const earthC = new THREE.Vector3();

  // ------------------------------------------------------------ materials + primitive cache
  const MATS = {
    matte: new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.62, metalness: 0.12 }),
    glow: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
  };
  const P = { box: new THREE.BoxGeometry(1, 1, 1), ico: new THREE.IcosahedronGeometry(1, 0), oct: new THREE.OctahedronGeometry(1, 0) };
  const _gc = new Map();
  const memo = (key, mk) => { let g = _gc.get(key); if (!g) { g = mk(); _gc.set(key, g); } return g; };
  const cylG = (rt, rb, h, seg) => memo(`c${rt}|${rb}|${h}|${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg));
  const coneG = (r, h, seg) => memo(`k${r}|${h}|${seg}`, () => new THREE.ConeGeometry(r, h, seg));
  const torG = (R, t, rs, ts) => memo(`t${R}|${t}|${rs}|${ts}`, () => new THREE.TorusGeometry(R, t, rs, ts));
  const hemiG = (r, ws, hs, up = true) => memo(`h${r}|${ws}|${hs}|${up}`, () => new THREE.SphereGeometry(r, ws, hs, 0, TAU, up ? 0 : Math.PI / 2, Math.PI / 2));
  const sphG = (r, ws, hs) => memo(`s${r}|${ws}|${hs}`, () => new THREE.SphereGeometry(r, ws, hs));

  // ------------------------------------------------------------ geometry kit (merged per part per material)
  function Kit() {
    const parts = { base: { pivot: [0, 0, 0], parent: null, anim: null, rot: null, lists: new Map() } };
    const order = ['base'];
    let cur = parts.base;
    const k = {
      meta: { h: 1.1, fx: [] },
      /** start (or continue) a part. anim: {spin:[ax,rate], osc:[ax,amp,freq,shape], move:[ax,amp,freq,shape], pulse:[amp,freq], level:res, track:'yaw'|'pitch', off, sync} */
      part(name, pivot = [0, 0, 0], parent = null, anim = null, rot = null) {
        if (!parts[name]) { parts[name] = { pivot, parent, anim, rot, lists: new Map() }; order.push(name); }
        cur = parts[name];
        return k;
      },
      to(name) { cur = parts[name]; return k; },
      addM(geo, color, matrix, gi = 0) {
        const mat = gi ? MATS.glow : MATS.matte;
        const g = geo.index ? geo.toNonIndexed() : geo.clone();
        for (const n of Object.keys(g.attributes)) if (n !== 'position' && n !== 'normal') g.deleteAttribute(n);
        g.applyMatrix4(matrix);
        const c = new THREE.Color(color);
        if (gi) c.multiplyScalar(gi);
        const n = g.attributes.position.count, arr = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
        g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
        if (!cur.lists.has(mat)) cur.lists.set(mat, []);
        cur.lists.get(mat).push(g);
        return k;
      },
      add(geo, color, p = [0, 0, 0], r = 0, s = 1, gi = 0) {
        if (typeof s === 'number') s = [s, s, s];
        if (!Array.isArray(r)) r = [0, 0, 0];
        _m4.compose(_p.set(p[0], p[1], p[2]), _q.setFromEuler(_e.set(r[0], r[1], r[2])), _s.set(s[0], s[1], s[2]));
        return k.addM(geo, color, _m4, gi);
      },
      box(col, p, s, r = 0, gi = 0) { return k.add(P.box, col, p, r, s, gi); },
      cy(col, p, rt, rb, h, seg = 6, r = 0, gi = 0) { return k.add(cylG(rt, rb, h, seg), col, p, r, 1, gi); },
      ball(col, p, s, gi = 0, r = 0) { return k.add(P.ico, col, p, r, s, gi); },
      gem(col, p, s, r = 0, gi = 0) { return k.add(P.oct, col, p, r, s, gi); },
      cone(col, p, rad, h, seg = 6, r = 0, gi = 0) { return k.add(coneG(rad, h, seg), col, p, r, 1, gi); },
      tor(col, p, R, t, r = 0, gi = 0, rs = 4, ts = 10) { return k.add(torG(R, t, rs, ts), col, p, r, 1, gi); },
      hemi(col, p, rad, ws = 8, hs = 3, s = 1, gi = 0) { return k.add(hemiG(rad, ws, hs), col, p, 0, s, gi); },
      /** box beam from a to b (w = thickness) */
      beam(a, b, w, col, gi = 0) {
        _va.fromArray(a); _vb.fromArray(b);
        _vd.subVectors(_vb, _va);
        const len = _vd.length();
        _q.setFromUnitVectors(UP, _vd.normalize());
        _vc.addVectors(_va, _vb).multiplyScalar(0.5);
        _m4.compose(_vc, _q, _s.set(w, len, w));
        return k.addM(P.box, col, _m4, gi);
      },
      /** geometry (built along +Y) centred at p and pointing along dir */
      along(geo, col, p, dir, s = 1, gi = 0) {
        _vd.fromArray(dir).normalize();
        _q.setFromUnitVectors(UP, _vd);
        _m4.compose(_p.fromArray(p), _q, typeof s === 'number' ? _s.setScalar(s) : _s.fromArray(s));
        return k.addM(geo, col, _m4, gi);
      },
      fx(kind, p, color) { k.meta.fx.push({ kind, p: new THREE.Vector3().fromArray(p), color }); return k; },
      build() {
        const out = {};
        for (const name of order) {
          const b = parts[name], meshes = [];
          for (const [mat, list] of b.lists) {
            const geo = BufferGeometryUtils.mergeGeometries(list, false);
            list.forEach((g) => g.dispose());
            if (!geo) continue;
            geo.computeBoundingSphere();
            meshes.push({ geo, mat });
          }
          out[name] = { pivot: b.pivot, parent: b.parent, anim: b.anim, rot: b.rot, meshes };
        }
        const idx = {};
        order.forEach((n, i) => { idx[n] = i; });
        return { parts: out, order: order.slice(), parentIdx: order.map((n) => (n === 'base' ? -1 : idx[out[n].parent || 'base'])), meta: k.meta };
      },
    };
    return k;
  }

  // ------------------------------------------------------------ shared detail helpers
  const corners = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
  /** tapered 4-leg lattice tower: centre (cx,cz), half-width hb at y0 -> ht at y1 */
  function lattice(k, cx, cz, y0, y1, hb, ht, legW, legCol, braceCol, braceYs, gi = 0) {
    const hw = (y) => lerp(hb, ht, (y - y0) / (y1 - y0));
    const cp = (c, y) => [cx + corners[c][0] * hw(y), y, cz + corners[c][1] * hw(y)];
    for (let c = 0; c < 4; c++) k.beam(cp(c, y0), cp(c, y1), legW, legCol);
    const ys = [y0 + 0.02, ...braceYs];
    for (let i = 0; i < braceYs.length; i++) {
      for (let c = 0; c < 4; c++) {
        k.beam(cp(c, braceYs[i]), cp((c + 1) % 4, braceYs[i]), legW * 0.6, braceCol, gi);
        const a = (i + c) % 2 ? c : (c + 1) % 4, b = a === c ? (c + 1) % 4 : c;
        k.beam(cp(a, ys[i]), cp(b, braceYs[i]), legW * 0.5, braceCol);
      }
    }
  }
  /** hexagonal foundation sunk into the ground with a tier-coded rim */
  function plinth(k, t, r = 0.42, top = C.steelD, seg = 6) {
    k.cy(C.dark, [0, -0.17, 0], r * 1.02, r * 1.12, 0.4, seg);
    k.cy(top, [0, 0.045, 0], r * 0.97, r * 0.97, 0.05, seg);
    if (t === 1) k.cy(C.light, [0, 0.016, 0], r * 1.035, r * 1.035, 0.03, seg);
    else if (t === 2) {
      const ap = r * 1.03 * Math.cos(Math.PI / seg);
      for (let i = 0; i < seg; i++) {
        const phi = (i + 0.5) * TAU / seg, side = 2 * r * 1.03 * Math.sin(Math.PI / seg);
        for (let j = 0; j < 2; j++) {
          const off = (j - 0.5) * side * 0.5;
          k.box(j ? C.black : C.yellow, [Math.sin(phi) * ap + Math.cos(phi) * off, 0.03, Math.cos(phi) * ap - Math.sin(phi) * off], [side * 0.5, 0.06, 0.04], [0, phi, 0]);
        }
      }
    } else {
      k.cy(GLW[t - 1], [0, 0.02, 0], r * 1.04, r * 1.04, 0.035, seg, 0, t === 5 ? 1.5 : 1.7);
      if (t === 5) k.cy(C.gold, [0, 0.074, 0], r * 0.99, r * 0.99, 0.022, seg);
    }
  }
  /** dirt/sand patch for rustic tier-1 sites */
  function patch(k, col, r = 0.4) { k.cy(col, [0, -0.15, 0], r, r * 1.1, 0.34, 7); k.cy(col, [0, 0.02, 0], r * 0.9, r, 0.03, 7); }
  function beacon(k, t, p, s = 0.045) { k.cy(C.dark, [p[0], p[1] - s, p[2]], s * 0.8, s, s * 0.8, 6); k.ball(BEAC[t - 1], p, s, 3.2); }
  /** tier accent band around a cylinder */
  function band(k, t, p, rad, h, seg = 8) {
    if (t <= 2) k.cy(t === 1 ? C.orange : C.yellow, p, rad, rad, h, seg);
    else if (t === 5) { k.cy(C.gold, p, rad, rad, h, seg); k.cy(GLW[4], p, rad * 1.012, rad * 1.012, h * 0.3, seg, 0, 2.2); }
    else k.cy(GLW[t - 1], p, rad, rad, h, seg, 0, 1.7);
  }
  function tank(k, p, r, h, col, bandCol = null, gi = 0) {
    k.cy(col, [p[0], p[1] + h / 2, p[2]], r, r, h, 8);
    k.hemi(col, [p[0], p[1] + h, p[2]], r, 8, 2, [1, 0.6, 1]);
    if (bandCol) k.cy(bandCol, [p[0], p[1] + h * 0.68, p[2]], r * 1.04, r * 1.04, Math.max(0.025, h * 0.09), 8, 0, gi);
  }
  function pine(k, p, s = 1, col = C.leaf) {
    k.cy(C.woodD, [p[0], p[1] + 0.06 * s, p[2]], 0.025 * s, 0.03 * s, 0.12 * s, 5);
    k.cone(col, [p[0], p[1] + 0.2 * s, p[2]], 0.11 * s, 0.2 * s, 6);
    k.cone(col === C.leaf ? C.leafD : col, [p[0], p[1] + 0.31 * s, p[2]], 0.08 * s, 0.16 * s, 6);
  }
  function rocks(k, list) { for (const [x, y, z, s, c] of list) k.ball(c || C.rock, [x, y, z], [s, s * 0.7, s], 0, [x * 7, z * 5, 0]); }
  function lightsRing(k, col, r, y, n, s = 0.025, gi = 2.6) {
    for (let i = 0; i < n; i++) { const a = (i + 0.5) * TAU / n; k.ball(col, [Math.sin(a) * r, y, Math.cos(a) * r], s, gi); }
  }
  /** horizontal disc/wheel geometry helpers (axis along x / z) */
  const AX_X = [0, 0, Math.PI / 2], AX_Z = [Math.PI / 2, 0, 0];

  // ------------------------------------------------------------ model builders: B[builderKey](k, tier)
  const B = {};
  const HOR = [Math.PI / 2, 0, 0];   // torus lying flat (axis y)

  // ---- METAL: pick rig -> drill tower -> core borer -> quantum excavator -> singularity mine
  B.metal = (k, t) => {
    if (t === 1) {
      patch(k, C.dirt, 0.36);
      const top = [0, 1.0, 0];
      for (let i = 0; i < 3; i++) { const a = i * TAU / 3 + 0.5; k.beam([Math.sin(a) * 0.3, 0.04, Math.cos(a) * 0.3], top, 0.05, C.wood); }
      k.box(C.woodD, [0, 1.0, 0], [0.14, 0.08, 0.14]);
      k.cy(C.light, [0, 1.06, 0], 0.055, 0.055, 0.04, 8, AX_Z);
      k.cy('#d6c7a1', [0, 0.82, 0], 0.012, 0.012, 0.36, 4);
      rocks(k, [[0.2, 0.08, 0.16, 0.1, '#8d949f'], [0.12, 0.07, 0.24, 0.08, '#b07a52'], [-0.22, 0.07, 0.17, 0.07, '#8d949f']]);
      k.gem('#ffd34a', [0.17, 0.15, 0.2], 0.04);
      k.box(C.dark, [-0.24, 0.12, -0.12], [0.12, 0.14, 0.12]);
      k.box(C.orange, [-0.24, 0.2, -0.12], [0.14, 0.025, 0.14]);
      k.box('#ffd06a', [-0.24, 0.26, -0.12], [0.05, 0.07, 0.05], 0, 2.2);
      k.part('pick', [0, 0.47, 0], null, { move: ['y', 0.12, 2.6, 'drop'] });
      k.cy('#d6c7a1', [0, 0.2, 0], 0.012, 0.012, 0.4, 4);
      k.box(C.steel, [0, 0, 0], [0.15, 0.13, 0.15]);
      k.box(C.orange, [0, 0.075, 0], [0.16, 0.03, 0.16]);
      k.cone('#e6ecf5', [0, -0.18, 0], 0.075, 0.24, 6, [Math.PI, 0, 0]);
      k.part('crank', [-0.31, 0.14, -0.12], null, { spin: ['x', 3] });
      k.box(C.yellow, [0, 0, 0], [0.025, 0.22, 0.035]); k.box(C.yellow, [0, 0, 0], [0.025, 0.035, 0.22]);
      k.meta.h = 1.15; k.fx('sparks', [0, 0.06, 0]);
    } else if (t === 2) {
      plinth(k, t, 0.4);
      lattice(k, 0, 0, 0.08, 1.06, 0.19, 0.075, 0.055, C.yellow, C.black, [0.42, 0.76]);
      k.box(C.orange, [0, 1.1, 0], [0.24, 0.1, 0.24]);
      k.box(C.black, [0, 1.17, 0], [0.13, 0.05, 0.13]);
      beacon(k, t, [0, 1.25, 0]);
      k.box(C.dark, [0.27, 0.135, 0.02], [0.13, 0.1, 0.22]);
      rocks(k, [[0.27, 0.2, 0.07, 0.075, '#b07a52'], [0.28, 0.21, -0.04, 0.07, '#8d949f']]);
      k.gem('#e2b23c', [0.25, 0.235, 0], 0.04);
      k.box(C.white, [-0.28, 0.17, 0], [0.1, 0.18, 0.17]);
      k.box(C.yellow, [-0.28, 0.27, 0], [0.12, 0.03, 0.19]);
      k.box('#7dffb0', [-0.334, 0.19, 0], [0.01, 0.07, 0.11], 0, 1.6);
      k.part('drill', [0, 0.045, 0], null, { spin: ['y', 15], move: ['y', 0.085, 2.4] });
      k.cone('#e6ecf5', [0, 0.16, 0], 0.11, 0.32, 6, [Math.PI, 0, 0]);
      k.cone('#8f9bb0', [0, 0.22, 0], 0.125, 0.22, 6, [Math.PI, Math.PI / 6, 0]);
      for (let i = 0; i < 3; i++) { const a = i * TAU / 3; k.box(C.orange, [Math.sin(a) * 0.075, 0.2, Math.cos(a) * 0.075], [0.03, 0.24, 0.05], [0, a, 0.45]); }
      k.cy(C.black, [0, 0.37, 0], 0.07, 0.07, 0.08, 6);
      k.cy(C.light, [0, 0.68, 0], 0.035, 0.035, 0.62, 6);
      k.cy(C.orange, [0, 0.82, 0], 0.075, 0.075, 0.16, 8);
      k.meta.h = 1.3; k.fx('sparks', [0, 0.1, 0]);
    } else if (t === 3) {
      plinth(k, t, 0.44);
      k.cy(C.steelD, [0, 0.3, 0], 0.27, 0.34, 0.5, 8);
      band(k, t, [0, 0.42, 0], 0.305, 0.05);
      k.cy(C.white, [0, 0.6, 0], 0.24, 0.28, 0.1, 8);
      for (const s of [-1, 1]) {
        k.box(C.white, [s * 0.34, 0.36, -0.12], [0.12, 0.62, 0.12]);
        k.box(C.cyan, [s * 0.34, 0.69, -0.12], [0.14, 0.05, 0.14], 0, 1.8);
        k.beam([s * 0.34, 0.5, -0.12], [s * 0.2, 0.56, 0], 0.04, C.steel);
      }
      // ore conveyor down to a cart
      k.beam([0.12, 0.5, 0.2], [0.34, 0.12, 0.36], 0.07, C.dark);
      k.box(C.cyan, [0.23, 0.32, 0.28], [0.02, 0.02, 0.08], [0, 0, -1.05], 1.6);
      k.box(C.dark, [0.36, 0.1, 0.36], [0.16, 0.1, 0.14]);
      rocks(k, [[0.36, 0.17, 0.36, 0.07, '#9aa4b5'], [0.33, 0.18, 0.33, 0.05, '#e2b23c']]);
      k.part('ring', [0, 0.12, 0], null, { spin: ['y', -2.2] });
      k.tor(C.steel, [0, 0, 0], 0.36, 0.035, HOR, 0, 4, 12);
      for (let i = 0; i < 8; i++) { const a = i * TAU / 8; k.box(C.cyan, [Math.sin(a) * 0.36, 0.01, Math.cos(a) * 0.36], [0.05, 0.05, 0.09], [0, a, 0], 1.7); }
      k.part('head', [0, 0.66, 0], null, { spin: ['y', 6] });
      k.cy(C.dark, [0, 0.04, 0], 0.12, 0.16, 0.08, 8);
      for (let i = 0; i < 6; i++) { const a = i * TAU / 6; k.cone('#e6ecf5', [Math.sin(a) * 0.12, 0.13, Math.cos(a) * 0.12], 0.035, 0.12, 4); }
      k.cone(C.cyan, [0, 0.16, 0], 0.05, 0.18, 6, 0, 1.8);
      k.meta.h = 1.0; k.fx('sparks', [0, 0.1, 0.3]);
    } else if (t === 4) {
      plinth(k, t, 0.46);
      k.cy(C.black, [0, 0.07, 0], 0.3, 0.3, 0.02, 10);
      k.tor(GLW[3], [0, 0.085, 0], 0.3, 0.02, HOR, 1.8, 3, 14);
      for (let i = 0; i < 4; i++) {
        const a = (i + 0.5) * TAU / 4, x = Math.sin(a) * 0.38, z = Math.cos(a) * 0.38;
        k.beam([x, 0.05, z], [x * 0.8, 1.05, z * 0.8], 0.08, C.steelD);
        k.beam([x * 0.8, 0.95, z * 0.8], [x * 0.35, 1.0, z * 0.35], 0.04, C.steel);
        k.box(GLW[3], [x * 0.8, 1.08, z * 0.8], [0.09, 0.05, 0.09], 0, 2.2);
      }
      k.cy(GLW[3], [0, 0.42, 0], 0.025, 0.06, 0.62, 6, 0, 2);
      k.part('cube', [0, 0.78, 0], null, { spin: ['y', 1.1], move: ['y', 0.05, 1.6] });
      const e = 0.15, cs = [[-e, -e, -e], [e, -e, -e], [e, -e, e], [-e, -e, e], [-e, e, -e], [e, e, -e], [e, e, e], [-e, e, e]];
      for (const [a, b] of [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]]) k.beam(cs[a], cs[b], 0.025, GLW[3], 2);
      k.ball('#9aa4b5', [0, 0, 0], 0.1, 0, [0.4, 0.2, 0.1]);
      k.gem('#ffd34a', [0.04, 0.03, 0.05], 0.05);
      k.part('ring', [0, 0.78, 0], null, { spin: ['x', 1.6] });
      k.tor(C.light, [0, 0, 0], 0.27, 0.02, 0, 0, 3, 14);
      k.meta.h = 1.25; k.fx('glint', [0, 0.78, 0], '#ff7ef0');
    } else {
      plinth(k, t, 0.48, '#3a3530');
      for (let i = 0; i < 3; i++) {
        const a = i * TAU / 3, x = Math.sin(a) * 0.4, z = Math.cos(a) * 0.4;
        k.beam([x, 0.05, z], [x * 0.55, 0.95, z * 0.55], 0.07, C.gold);
        k.beam([x * 0.55, 0.95, z * 0.55], [0, 1.18, 0], 0.05, C.gold);
        k.box(C.goldD, [x * 0.96, 0.15, z * 0.96], [0.12, 0.2, 0.12], [0, a, 0]);
        k.ball(GLW[4], [x * 0.55, 0.95, z * 0.55], 0.04, 3);
      }
      k.cy(C.black, [0, 0.08, 0], 0.26, 0.26, 0.03, 12);
      k.tor(GLW[4], [0, 0.1, 0], 0.26, 0.018, HOR, 2.4, 3, 16);
      beacon(k, t, [0, 1.25, 0]);
      k.part('ring', [0, 0.66, 0], null, { spin: ['y', 0.9] });
      k.tor(C.gold, [0, 0, 0], 0.32, 0.03, 0, 0, 4, 16);
      k.tor(C.goldD, [0, 0, 0], 0.32, 0.03, [0, Math.PI / 2, 0], 0, 4, 16);
      k.part('orb', [0, 0.66, 0], null, { spin: ['y', 4], pulse: [0.06, 5] });
      k.ball('#08060c', [0, 0, 0], 0.12);
      k.tor('#ffe9b0', [0, 0, 0], 0.18, 0.025, [Math.PI / 2 + 0.3, 0, 0], 3.2, 3, 16);
      k.tor('#ff9a3c', [0, 0, 0], 0.23, 0.012, [Math.PI / 2 + 0.3, 0, 0], 2.6, 3, 16);
      k.meta.h = 1.35; k.fx('glint', [0, 0.66, 0], '#fff1c2');
    }
  };

  // ---- GEMS: sifter -> crystal saw -> prism lattice -> geode forge -> diamond loom
  B.gems = (k, t) => {
    if (t === 1) {
      patch(k, C.dirt, 0.36);
      for (const [sx, sz] of corners) k.beam([sx * 0.2, 0.02, sz * 0.14], [sx * 0.18, 0.46, sz * 0.12], 0.04, C.wood);
      rocks(k, [[0, 0.06, 0, 0.14, '#9b8466'], [0.08, 0.08, 0.06, 0.08, '#7f7366'], [-0.1, 0.07, -0.04, 0.09, '#a3927c']]);
      k.gem(C.pink, [0.27, 0.1, 0.18], [0.05, 0.09, 0.05], [0.2, 0, 0.3]);
      k.gem('#c86bff', [0.24, 0.08, 0.26], [0.035, 0.06, 0.035], [-0.3, 0, 0]);
      k.box(C.woodD, [-0.27, 0.1, 0.16], [0.14, 0.16, 0.12]);
      k.part('sieve', [0, 0.5, 0], null, { move: ['x', 0.035, 9] });
      k.box(C.wood, [0, 0, 0], [0.5, 0.07, 0.34]);
      k.box('#4a4f5c', [0, 0.02, 0], [0.44, 0.02, 0.28]);
      rocks(k, [[0.06, 0.05, 0.04, 0.05, '#9b8466'], [-0.1, 0.05, -0.05, 0.045, '#a3927c']]);
      k.gem(C.pink, [-0.05, 0.07, 0.06], 0.035, 0, 1.6);
      k.meta.h = 0.8; k.fx('glint', [0, 0.55, 0], C.pink);
    } else if (t === 2) {
      plinth(k, t, 0.4);
      k.box(C.steel, [0.06, 0.16, 0], [0.5, 0.1, 0.34]);
      k.box(C.dark, [0.06, 0.09, 0], [0.42, 0.06, 0.26]);
      k.gem('#ff7ab0', [0.18, 0.3, 0.05], [0.07, 0.13, 0.07], [0.2, 0.3, 0.15]);
      k.gem('#c86bff', [0.24, 0.27, -0.06], [0.05, 0.1, 0.05], [-0.3, 0.6, 0]);
      k.gem(C.pink, [-0.12, 0.26, -0.1], [0.05, 0.09, 0.05], [0.25, 0.1, -0.3]);
      k.box(C.yellow, [-0.26, 0.45, 0], [0.1, 0.72, 0.12]);
      k.box(C.black, [-0.26, 0.3, 0], [0.11, 0.05, 0.13]);
      k.box(C.yellow, [-0.1, 0.8, 0], [0.42, 0.08, 0.1]);
      k.box(C.dark, [0.08, 0.72, 0], [0.08, 0.1, 0.08]);
      beacon(k, t, [-0.26, 0.86, 0]);
      k.part('saw', [0.08, 0.5, 0], null, { spin: ['z', -9] });
      k.cy('#d6deea', [0, 0, 0], 0.17, 0.17, 0.02, 12, AX_Z);
      for (let i = 0; i < 8; i++) { const a = i * TAU / 8; k.box(C.yellow, [Math.sin(a) * 0.17, Math.cos(a) * 0.17, 0], [0.04, 0.04, 0.03], [0, 0, -a]); }
      k.cy(C.dark, [0, 0, 0], 0.045, 0.045, 0.05, 6, AX_Z);
      k.meta.h = 1.0; k.fx('sparks', [0.08, 0.33, 0]);
    } else if (t === 3) {
      plinth(k, t, 0.42);
      for (let i = 0; i < 4; i++) {
        const a = (i + 0.5) * TAU / 4, x = Math.sin(a) * 0.3, z = Math.cos(a) * 0.3;
        k.box(C.white, [x, 0.52, z], [0.06, 1.0, 0.06]);
        k.box(GLW[2], [x, 1.04, z], [0.09, 0.06, 0.09], 0, 2);
        const b = (i + 1.5) * TAU / 4;
        k.beam([x, 1.0, z], [Math.sin(b) * 0.3, 1.0, Math.cos(b) * 0.3], 0.035, C.light);
        k.beam([x, 0.12, z], [Math.sin(b) * 0.3, 0.12, Math.cos(b) * 0.3], 0.035, C.light);
        k.box(GLW[2], [x * 0.88, 0.3, z * 0.88], [0.02, 0.18, 0.02], 0, 1.6);
      }
      k.cy(C.dark, [0, 0.1, 0], 0.14, 0.18, 0.08, 8);
      k.cy(GLW[2], [0, 0.15, 0], 0.1, 0.1, 0.02, 8, 0, 2);
      k.gem('#ff7ab0', [0.2, 0.15, -0.05], [0.04, 0.08, 0.04], [0.3, 0, 0.2]);
      k.part('gem', [0, 0.6, 0], null, { spin: ['y', 1.6], move: ['y', 0.05, 1.9] });
      k.gem(C.pink, [0, 0, 0], [0.16, 0.25, 0.16]);
      k.gem('#ffd0e4', [0, 0, 0], [0.08, 0.13, 0.08], [0, 0.5, 0], 2.4);
      k.gem(GLW[2], [0.24, 0.1, 0], 0.035, 0, 2.2); k.gem(GLW[2], [-0.2, -0.12, 0.12], 0.03, 0, 2.2);
      k.meta.h = 1.15; k.fx('glint', [0, 0.6, 0], C.pink);
    } else if (t === 4) {
      plinth(k, t, 0.46);
      k.cy(C.dark, [0, 0.2, 0], 0.3, 0.36, 0.3, 8);
      for (let i = 0; i < 8; i++) { const a = (i + 0.5) * TAU / 8; k.box(GLW[3], [Math.sin(a) * 0.335, 0.2, Math.cos(a) * 0.335], [0.06, 0.12, 0.02], [0, a, 0], 1.8); }
      k.hemi('#5b4a66', [0, 0.35, 0], 0.27, 8, 3, [1, -0.7, 1]);
      for (let i = 0; i < 7; i++) { const a = i * TAU / 7; k.gem(i % 2 ? GLW[3] : '#ff9ae8', [Math.sin(a) * 0.12, 0.42, Math.cos(a) * 0.12], [0.04, 0.1, 0.04], [Math.cos(a) * 0.5, 0, -Math.sin(a) * 0.5], 2); }
      k.gem('#ffd0f4', [0, 0.45, 0], [0.06, 0.14, 0.06], 0, 2.6);
      for (let i = 0; i < 4; i++) { const a = i * TAU / 4; k.beam([Math.sin(a) * 0.36, 0.3, Math.cos(a) * 0.36], [Math.sin(a) * 0.36, 0.92, Math.cos(a) * 0.36], 0.05, C.steel); }
      k.part('lid', [0, 0.62, 0], null, { move: ['y', 0.09, 1.3], spin: ['y', 0.6] });
      k.hemi('#5b4a66', [0, 0, 0], 0.27, 8, 3, [1, 0.75, 1]);
      k.tor(GLW[3], [0, 0.02, 0], 0.27, 0.02, HOR, 2, 3, 12);
      k.cy(C.steelD, [0, 0.22, 0], 0.06, 0.08, 0.1, 6);
      k.meta.h = 1.1; k.fx('glint', [0, 0.5, 0], GLW[3]);
    } else {
      plinth(k, t, 0.48);
      for (const s of [-1, 1]) {
        k.box(C.gold, [s * 0.36, 0.55, 0], [0.09, 1.05, 0.12]);
        k.box(C.goldD, [s * 0.36, 0.08, 0], [0.16, 0.12, 0.18]);
        k.ball(GLW[4], [s * 0.36, 1.12, 0], 0.05, 3);
      }
      k.box(C.gold, [0, 1.05, 0], [0.82, 0.08, 0.1]);
      for (let i = 0; i < 7; i++) { const x = -0.24 + i * 0.08; k.beam([x, 1.0, 0], [x * 0.3, 0.12, 0], 0.012, '#fff1c2', 2.2); }
      k.cy(C.goldD, [0, 0.1, 0], 0.14, 0.18, 0.08, 8);
      k.part('orbit', [0, 0.58, 0], null, { spin: ['y', 1.3] });
      [[C.pink, 0], ['#57e0ff', 2.1], ['#c86bff', 4.2]].forEach(([c, a], i) => {
        k.gem(c, [Math.sin(a) * 0.3, (i - 1) * 0.08, Math.cos(a) * 0.3], [0.07, 0.11, 0.07], [0.3, a, 0]);
        k.gem('#ffffff', [Math.sin(a) * 0.3, (i - 1) * 0.08, Math.cos(a) * 0.3], 0.03, 0, 2.4);
      });
      k.part('core', [0, 0.58, 0], null, { spin: ['y', -2.4], pulse: [0.08, 4] });
      k.gem('#ffffff', [0, 0, 0], [0.11, 0.17, 0.11], 0, 3);
      k.gem(C.gold, [0, 0, 0], [0.15, 0.06, 0.15], [0, 0.4, 0]);
      k.meta.h = 1.3; k.fx('glint', [0, 0.58, 0], '#fff1c2');
    }
  };

  // ---- WOOD (forest): lumber camp -> saw mill -> harvester walker -> bio-grove -> verdant engine
  B.wood = (k, t) => {
    if (t === 1) {
      patch(k, '#6f8a3a', 0.4);
      k.box(C.woodD, [-0.04, 0.16, -0.06], [0.42, 0.3, 0.3]);
      for (let i = 0; i < 4; i++) {
        const y = 0.05 + i * 0.075;
        for (const s of [-1, 1]) {
          k.cy(i % 2 ? C.wood : '#c98a4b', [-0.04, y, -0.06 + s * 0.155], 0.035, 0.035, 0.48, 5, AX_X);
          k.cy(i % 2 ? '#c98a4b' : C.wood, [-0.04 + s * 0.215, y + 0.035, -0.06], 0.035, 0.035, 0.36, 5, AX_Z);
        }
      }
      for (const s of [-1, 1]) k.box('#8b3a2e', [-0.04, 0.42, -0.06 + s * 0.1], [0.52, 0.035, 0.25], [s * 0.72, 0, 0]);
      k.box(C.woodD, [-0.04, 0.5, -0.06], [0.54, 0.03, 0.03]);
      k.box('#ffd06a', [0.04, 0.17, 0.095], [0.08, 0.07, 0.01], 0, 1.8);
      k.box(C.dark, [-0.12, 0.13, 0.095], [0.07, 0.15, 0.01]);
      k.box('#8d8d96', [-0.18, 0.48, -0.14], [0.07, 0.2, 0.07]);
      k.cy(C.wood, [0.27, 0.05, 0.2], 0.07, 0.08, 0.1, 7);
      k.cy('#e8c48a', [0.27, 0.105, 0.2], 0.065, 0.065, 0.01, 7);
      for (let i = 0; i < 3; i++) k.cy(i === 2 ? '#c98a4b' : C.wood, [0.25 + (i === 2 ? 0.0 : 0), 0.04 + (i === 2 ? 0.065 : 0), -0.2 + (i === 2 ? 0 : (i - 0.5) * 0.075)], 0.035, 0.035, 0.26, 5, AX_X);
      pine(k, [-0.3, 0.02, 0.22], 0.9); pine(k, [0.3, 0.02, -0.28], 0.75);
      k.part('axe', [0.27, 0.11, 0.2], null, { osc: ['x', 0.7, 3, 'chop'] });
      k.box(C.wood, [0, 0.12, 0.04], [0.02, 0.24, 0.02], [0.3, 0, 0]);
      k.box(C.light, [0, 0.22, 0.08], [0.02, 0.05, 0.08]);
      k.meta.h = 0.75; k.fx('smoke', [-0.18, 0.6, -0.14]);
    } else if (t === 2) {
      plinth(k, t, 0.42, C.woodD);
      k.box('#d8c39a', [0.05, 0.25, 0], [0.42, 0.36, 0.38]);
      for (const s of [-1, 1]) k.box('#a8442f', [0.05, 0.5, s * 0.11], [0.5, 0.035, 0.28], [s * 0.6, 0, 0]);
      k.box(C.yellow, [0.05, 0.57, 0], [0.52, 0.03, 0.04]);
      k.box(C.dark, [0.27, 0.2, 0.07], [0.02, 0.2, 0.12]);
      k.box('#ffd06a', [0.27, 0.32, -0.1], [0.02, 0.06, 0.08], 0, 1.8);
      k.box(C.water, [-0.33, 0.1, 0], [0.12, 0.06, 0.5], 0, 1.05);
      k.box(C.woodD, [-0.33, 0.06, 0], [0.16, 0.06, 0.52]);
      for (let i = 0; i < 2; i++) k.cy(C.wood, [0.12, 0.06 + i * 0.07, 0.3], 0.035, 0.035, 0.34, 5, AX_X);
      k.part('wheel', [-0.33, 0.3, 0], null, { spin: ['x', 2.2] });
      k.tor(C.woodD, [0, 0, 0], 0.22, 0.025, [0, Math.PI / 2, 0], 0, 4, 10);
      for (let i = 0; i < 8; i++) { const a = i * TAU / 8; k.box(C.wood, [0, Math.cos(a) * 0.2, Math.sin(a) * 0.2], [0.08, 0.05, 0.025], [-a, 0, 0]); k.box(C.woodD, [0, Math.cos(a) * 0.1, Math.sin(a) * 0.1], [0.02, 0.2, 0.02], [-a, 0, 0]); }
      k.cy(C.dark, [0, 0, 0], 0.04, 0.04, 0.12, 6, AX_X);
      k.part('saw', [0.24, 0.17, 0.3], null, { spin: ['z', 10] });
      k.cy('#d6deea', [0, 0, 0], 0.09, 0.09, 0.015, 10, AX_Z);
      k.meta.h = 0.95; k.fx('sparks', [0.24, 0.12, 0.3]);
    } else if (t === 3) {
      plinth(k, t, 0.44, '#4a5a3a');
      pine(k, [0.32, 0.05, 0.25], 0.8); pine(k, [-0.33, 0.05, -0.24], 0.7);
      k.part('legsA', [0, 0, 0], null, { osc: ['y', 0.1, 5] });
      k.part('legsB', [0, 0, 0], null, { osc: ['y', 0.1, 5], off: Math.PI });
      for (let i = 0; i < 6; i++) {
        const a = i * TAU / 6 + Math.PI / 6;
        k.to(i % 2 ? 'legsA' : 'legsB');
        const hip = [Math.sin(a) * 0.17, 0.52, Math.cos(a) * 0.17], knee = [Math.sin(a) * 0.34, 0.66, Math.cos(a) * 0.34], foot = [Math.sin(a) * 0.4, 0.06, Math.cos(a) * 0.4];
        k.beam(hip, knee, 0.045, C.steelD); k.beam(knee, foot, 0.04, C.light);
        k.ball(C.cyan, knee, 0.03, 1.8); k.cy(C.dark, foot, 0.04, 0.05, 0.04, 6);
      }
      k.part('body', [0, 0.55, 0], null, { move: ['y', 0.025, 10] });
      k.cy('#3c8a52', [0, 0, 0], 0.2, 0.17, 0.16, 6);
      k.cy(C.dark, [0, -0.1, 0], 0.15, 0.12, 0.06, 6);
      band(k, t, [0, 0.0, 0], 0.205, 0.03, 6);
      k.box(C.white, [0, 0.12, 0.06], [0.16, 0.1, 0.14]);
      k.box(GLW[2], [0, 0.13, 0.135], [0.12, 0.05, 0.01], 0, 2);
      for (let i = 0; i < 3; i++) k.cy(C.wood, [0, 0.1 + i * 0.045, -0.1], 0.025, 0.025, 0.26, 5, AX_X);
      k.beam([0, 0.02, 0.12], [0, -0.12, 0.33], 0.04, C.yellow);
      k.part('saw', [0, -0.12, 0.33], 'body', { spin: ['x', 12] });
      k.cy('#d6deea', [0, 0, 0], 0.09, 0.09, 0.015, 10, AX_X);
      k.meta.h = 1.0; k.fx('sparks', [0, 0.43, 0.33]);
    } else if (t === 4) {
      plinth(k, t, 0.46, '#5d7a3a');
      k.cy('#6f8a3a', [0, 0.08, 0], 0.38, 0.4, 0.04, 10);
      const top = [0, 0.78, 0];
      for (let i = 0; i < 6; i++) {
        const a = i * TAU / 6;
        let prev = [Math.sin(a) * 0.42, 0.06, Math.cos(a) * 0.42];
        for (let j = 1; j <= 3; j++) {
          const th = j / 3 * Math.PI / 2, rr = 0.42 * Math.cos(th), yy = 0.06 + 0.72 * Math.sin(th);
          const cur = j === 3 ? top : [Math.sin(a) * rr, yy, Math.cos(a) * rr];
          k.beam(prev, cur, 0.035, C.white);
          prev = cur;
        }
      }
      k.tor(C.light, [0, 0.42, 0], 0.37, 0.02, HOR, 0, 3, 12);
      k.tor(GLW[3], [0, 0.68, 0], 0.2, 0.025, HOR, 2.2, 3, 12);
      k.ball(GLW[3], top, 0.05, 2.6);
      k.part('trees', [0, 0.08, 0], null, { pulse: [0.05, 2] });
      pine(k, [0, 0, 0], 1.5); pine(k, [0.2, 0, 0.12], 1.0, '#6be05a'); pine(k, [-0.18, 0, 0.14], 1.1); pine(k, [0.04, 0, -0.22], 0.9, '#6be05a'); pine(k, [-0.2, 0, -0.12], 0.8);
      k.meta.h = 1.0; k.fx('glint', [0, 0.5, 0], '#7dff7a');
    } else {
      plinth(k, t, 0.48, '#4a5a3a');
      k.cy(C.white, [0, 0.62, 0], 0.07, 0.1, 1.2, 8);
      band(k, t, [0, 0.2, 0], 0.11, 0.05);
      k.ball('#7dff7a', [0, 1.32, 0], [0.2, 0.16, 0.2]);
      k.ball(GLW[4], [0, 1.22, 0], 0.07, 3);
      beacon(k, t, [0, 1.46, 0], 0.04);
      k.part('crown', [0, 0, 0], null, { spin: ['y', 0.35] });
      [[0.32, 0.42, 6], [0.25, 0.72, 5], [0.18, 1.0, 4]].forEach(([rr, y, n], j) => {
        k.cy('#6f8a3a', [0, y, 0], rr, rr * 0.9, 0.05, 10);
        k.tor(C.gold, [0, y + 0.02, 0], rr, 0.018, HOR, 0, 3, 12);
        for (let i = 0; i < n; i++) { const a = (i + j * 0.5) * TAU / n; pine(k, [Math.sin(a) * rr * 0.7, y + 0.02, Math.cos(a) * rr * 0.7], 0.75 - j * 0.1, i % 2 ? '#6be05a' : C.leaf); }
      });
      k.meta.h = 1.5; k.fx('glint', [0, 1.2, 0], '#fff1c2');
    }
  };

  // ---- CHARCOAL: clay kiln -> brick furnace -> pyro kiln -> carbon press -> graphene smelter
  B.charcoal = (k, t) => {
    if (t === 1) {
      patch(k, C.dirt, 0.38);
      k.hemi(C.clay, [0, 0.02, 0], 0.3, 8, 3);
      k.tor('#a85a3a', [0, 0.04, 0], 0.3, 0.03, HOR, 0, 3, 8);
      k.box(C.soot, [0, 0.1, 0.27], [0.14, 0.16, 0.06]);
      k.cy('#a85a3a', [-0.08, 0.3, -0.08], 0.05, 0.06, 0.16, 6);
      for (let i = 0; i < 3; i++) k.cy(i === 2 ? '#c98a4b' : C.wood, [0.28, 0.04 + (i === 2 ? 0.06 : 0), -0.2 + (i === 2 ? 0 : (i - 0.5) * 0.075)], 0.035, 0.035, 0.22, 5, AX_Z);
      rocks(k, [[-0.28, 0.05, 0.18, 0.06, C.soot], [-0.22, 0.05, 0.24, 0.05, C.soot]]);
      k.part('fire', [0, 0.09, 0.28], null, { pulse: [0.15, 9] });
      k.box(GLW[0], [0, 0, 0], [0.1, 0.11, 0.03], 0, 2.4);
      k.meta.h = 0.7; k.fx('smoke', [-0.08, 0.42, -0.08]);
    } else if (t === 2) {
      plinth(k, t, 0.4);
      k.box(C.brick, [0, 0.24, 0], [0.46, 0.36, 0.4]);
      for (let i = 0; i < 4; i++) k.box('#d9a08a', [0, 0.1 + i * 0.09, 0], [0.47, 0.012, 0.41]);
      k.box(C.dark, [0, 0.45, 0], [0.5, 0.05, 0.44]);
      k.box(C.yellow, [0, 0.16, 0.205], [0.2, 0.18, 0.02]);
      k.box(C.brick, [0.15, 0.5, -0.12], [0.12, 0.7, 0.12]);
      k.box(C.yellow, [0.15, 0.62, -0.12], [0.13, 0.04, 0.13]); k.box(C.yellow, [0.15, 0.78, -0.12], [0.13, 0.04, 0.13]);
      k.box(C.dark, [0.15, 0.87, -0.12], [0.14, 0.03, 0.14]);
      k.box(C.dark, [-0.3, 0.09, 0.22], [0.12, 0.08, 0.16]);
      rocks(k, [[-0.3, 0.15, 0.22, 0.05, C.soot], [-0.27, 0.16, 0.18, 0.045, C.soot]]);
      k.part('fire', [0, 0.16, 0.215], null, { pulse: [0.12, 8] });
      k.box(GLW[0], [0, 0, 0], [0.15, 0.13, 0.01], 0, 2.6);
      k.meta.h = 1.0; k.fx('smoke', [0.15, 0.9, -0.12]);
    } else if (t === 3) {
      plinth(k, t, 0.44);
      for (const x of [-0.18, 0.18]) { k.box(C.steelD, [x, 0.16, 0], [0.06, 0.26, 0.3]); k.box(C.dark, [x, 0.04, 0], [0.14, 0.04, 0.34]); }
      k.cone(C.steel, [-0.36, 0.56, 0], 0.13, 0.18, 6, [Math.PI, 0, 0]);
      k.cy(C.dark, [-0.36, 0.42, 0], 0.04, 0.04, 0.12, 6);
      k.box(C.white, [0.36, 0.16, -0.16], [0.14, 0.3, 0.14]);
      k.cy(C.steelD, [0.36, 0.5, -0.16], 0.04, 0.05, 0.4, 6);
      band(k, t, [0.36, 0.62, -0.16], 0.055, 0.04, 6);
      k.box(GLW[0], [0.34, 0.12, 0.08], [0.06, 0.06, 0.1], 0, 2.4);
      k.part('drum', [0, 0.36, 0], null, { spin: ['x', 1.6] }, [0, 0, -0.18]);
      k.cy('#7a8296', [0, 0, 0], 0.15, 0.15, 0.76, 8, AX_X);
      for (const x of [-0.22, 0.22]) k.cy(GLW[2], [x, 0, 0], 0.16, 0.16, 0.04, 8, AX_X, 1.8);
      k.cy(C.dark, [0, 0, 0], 0.18, 0.18, 0.05, 12, AX_X);
      for (let i = 0; i < 4; i++) k.box(C.steelD, [0.05, Math.sin(i) * 0.15, Math.cos(i) * 0.15], [0.5, 0.03, 0.03], [i, 0, 0]);
      k.meta.h = 0.9; k.fx('smoke', [0.36, 0.72, -0.16]);
    } else if (t === 4) {
      plinth(k, t, 0.46);
      for (const x of [-0.28, 0.28]) k.box(C.steelD, [x, 0.5, 0], [0.1, 0.9, 0.16]);
      k.box(C.dark, [0, 0.98, 0], [0.7, 0.12, 0.2]);
      k.cy(C.steel, [0, 1.1, 0], 0.09, 0.09, 0.14, 8);
      k.box(GLW[3], [0, 0.99, 0.105], [0.5, 0.03, 0.01], 0, 2);
      k.box(C.dark, [0, 0.12, 0], [0.48, 0.1, 0.3]);
      k.box(GLW[3], [0, 0.18, 0], [0.36, 0.02, 0.2], 0, 2.2);
      for (let i = 0; i < 3; i++) k.box(C.soot, [0.36, 0.06 + i * 0.07, 0.2], [0.12, 0.06, 0.12], [0, i * 0.3, 0]);
      k.part('ram', [0, 0.62, 0], null, { move: ['y', 0.15, 2.2, 'drop'] });
      k.cy(C.light, [0, 0.2, 0], 0.035, 0.035, 0.4, 6);
      k.box(C.steel, [0, 0, 0], [0.4, 0.1, 0.24]);
      k.box(GLW[3], [0, -0.055, 0], [0.34, 0.015, 0.18], 0, 1.8);
      k.meta.h = 1.25; k.fx('sparks', [0, 0.2, 0]);
    } else {
      plinth(k, t, 0.48);
      for (let i = 0; i < 9; i++) k.cy(i % 2 ? C.goldD : C.soot, [0, 0.12 + i * 0.1, 0], 0.26 - i * 0.012, 0.27 - i * 0.012, i % 2 ? 0.03 : 0.08, 6);
      k.cy(GLW[4], [0, 0.55, 0], 0.07, 0.07, 1.0, 6, 0, 2.6);
      for (let i = 0; i < 3; i++) { const a = i * TAU / 3; k.beam([Math.sin(a) * 0.32, 0.05, Math.cos(a) * 0.32], [Math.sin(a) * 0.2, 1.1, Math.cos(a) * 0.2], 0.045, C.gold); }
      beacon(k, t, [0, 1.17, 0]);
      k.part('rings', [0, 0.62, 0], null, { spin: ['y', 1.3] });
      k.tor(C.gold, [0, 0, 0], 0.36, 0.02, HOR, 0, 3, 6);
      for (let i = 0; i < 6; i++) { const a = i * TAU / 6; k.cy(i % 2 ? C.soot : '#4a4f5c', [Math.sin(a) * 0.36, 0, Math.cos(a) * 0.36], 0.06, 0.06, 0.015, 6); k.ball(GLW[4], [Math.sin(a) * 0.36, 0.02, Math.cos(a) * 0.36], 0.02, 3); }
      k.meta.h = 1.3; k.fx('glint', [0, 1.0, 0], '#fff1c2');
    }
  };

  // ---- OIL: hand pump -> pumpjack (land) -> sea rig -> deepwater platform -> abyss siphon (ocean, bobbing)
  B.oil = (k, t) => {
    if (t === 1) {
      patch(k, C.dirt, 0.34);
      k.cy(C.soot, [0.1, 0.025, 0.1], 0.14, 0.14, 0.01, 8);
      k.cy(C.dark, [0, 0.08, 0], 0.07, 0.09, 0.12, 6);
      k.box(C.red, [0, 0.26, 0], [0.1, 0.26, 0.1]);
      k.box(C.dark, [0, 0.4, 0], [0.12, 0.03, 0.12]);
      k.box(C.steel, [0.09, 0.3, 0], [0.12, 0.03, 0.03], [0, 0, -0.4]);
      k.cy(C.oil, [-0.22, 0.12, 0.12], 0.08, 0.08, 0.22, 8);
      k.cy(C.dark, [-0.22, 0.12, 0.12], 0.085, 0.085, 0.03, 8);
      k.cy(C.oil, [-0.2, 0.1, -0.16], 0.07, 0.07, 0.18, 8);
      k.box(C.wood, [0.24, 0.05, -0.18], [0.14, 0.08, 0.1]);
      k.part('lever', [0, 0.43, 0], null, { osc: ['z', 0.35, 3] });
      k.box(C.light, [-0.12, 0.02, 0], [0.32, 0.025, 0.025]);
      k.box(C.dark, [-0.27, 0.02, 0], [0.05, 0.04, 0.04]);
      k.meta.h = 0.65; k.fx('drip', [0.12, 0.28, 0], C.soot);
    } else if (t === 2) {
      plinth(k, t, 0.42, C.concrete);
      k.beam([-0.06, 0.06, 0.12], [0, 0.62, 0], 0.05, C.dark); k.beam([-0.06, 0.06, -0.12], [0, 0.62, 0], 0.05, C.dark);
      k.beam([0.08, 0.06, 0], [0, 0.62, 0], 0.045, C.dark);
      k.box(C.dark, [-0.27, 0.16, 0], [0.14, 0.16, 0.16]);
      k.cy(C.red, [-0.27, 0.22, 0], 0.07, 0.07, 0.08, 8, AX_Z);
      k.box(C.yellow, [-0.33, 0.1, 0.12], [0.1, 0.08, 0.08]);
      k.cy(C.dark, [0.33, 0.1, 0], 0.05, 0.07, 0.14, 6);
      k.cy(C.red, [0.33, 0.2, 0], 0.035, 0.035, 0.06, 6);
      k.cy(C.light, [0.33, 0.34, 0], 0.008, 0.008, 0.3, 4);
      k.part('beam', [0, 0.64, 0], null, { osc: ['z', 0.26, 2] });
      k.box(C.yellow, [0, 0, 0], [0.7, 0.06, 0.07]);
      k.box(C.yellow, [0.36, -0.06, 0], [0.08, 0.2, 0.09], [0, 0, 0.15]);
      k.box(C.black, [0.36, 0.06, 0], [0.09, 0.04, 0.1]);
      k.box(C.dark, [-0.3, -0.04, 0], [0.12, 0.1, 0.1]);
      k.cy(C.black, [0, 0, 0], 0.035, 0.035, 0.12, 6, AX_Z);
      k.meta.h = 0.95; k.fx('drip', [0.33, 0.2, 0], C.soot);
    } else if (t === 3) {
      k.part('body', [0, 0, 0], null, { move: ['y', 0.03, 1.3] });
      for (const [sx, sz] of corners) {
        k.cy(C.oil, [sx * 0.25, -0.07, sz * 0.25], 0.05, 0.06, 0.82, 6);
        k.cy(C.white, [sx * 0.25, 0.0, sz * 0.25], 0.085, 0.085, 0.06, 6);
        k.cy(C.red, [sx * 0.25, 0.06, sz * 0.25], 0.085, 0.085, 0.06, 6);
      }
      for (let c = 0; c < 4; c++) {
        const a = corners[c], b = corners[(c + 1) % 4];
        k.beam([a[0] * 0.25, 0.2, a[1] * 0.25], [b[0] * 0.25, 0.2, b[1] * 0.25], 0.035, '#d18a2a');
        k.beam([a[0] * 0.25, 0.04, a[1] * 0.25], [b[0] * 0.25, 0.32, b[1] * 0.25], 0.025, '#d18a2a');
      }
      k.box('#596480', [0, 0.37, 0], [0.78, 0.08, 0.78]);
      k.box(C.steel, [0, 0.42, 0], [0.74, 0.02, 0.74]);
      lattice(k, -0.17, -0.17, 0.43, 1.22, 0.12, 0.04, 0.042, C.red, C.white, [0.68, 0.95]);
      k.box(C.white, [-0.17, 1.25, -0.17], [0.11, 0.07, 0.11]);
      k.ball(BEAC[2], [-0.17, 1.31, -0.17], 0.035, 3.2);
      k.box(C.white, [0.19, 0.53, -0.2], [0.28, 0.2, 0.24]);
      k.box(GLW[2], [0.19, 0.56, -0.2], [0.29, 0.04, 0.25], 0, 1.4);
      k.box(C.oil, [0.19, 0.645, -0.2], [0.3, 0.03, 0.26]);
      k.beam([-0.12, 0.43, 0.12], [-0.12, 0.66, 0.2], 0.035, C.dark);
      k.beam([-0.12, 0.43, 0.28], [-0.12, 0.66, 0.2], 0.035, C.dark);
      k.cy(C.dark, [-0.33, 0.48, 0.2], 0.035, 0.045, 0.1, 6);
      k.beam([0.25, 0.2, 0.25], [0.36, 0.43, 0.36], 0.035, '#d18a2a');
      k.cy('#2f3645', [0.34, 0.445, 0.34], 0.2, 0.2, 0.03, 8);
      k.cy(C.yellow, [0.34, 0.447, 0.34], 0.165, 0.165, 0.034, 8);
      k.cy('#2f3645', [0.34, 0.449, 0.34], 0.135, 0.135, 0.038, 8);
      k.box(C.white, [0.3, 0.47, 0.34], [0.025, 0.012, 0.13]); k.box(C.white, [0.38, 0.47, 0.34], [0.025, 0.012, 0.13]); k.box(C.white, [0.34, 0.47, 0.34], [0.08, 0.012, 0.025]);
      k.beam([0.36, 0.42, -0.02], [0.56, 0.84, -0.06], 0.035, C.light);
      k.beam([0.36, 0.42, -0.12], [0.56, 0.84, -0.06], 0.025, C.light);
      k.part('pump', [-0.12, 0.66, 0.2], 'body', { osc: ['z', 0.3, 2.4] });
      k.box(C.black, [0, 0.03, 0], [0.44, 0.05, 0.06]);
      k.box(C.oil, [-0.21, -0.01, 0], [0.07, 0.15, 0.08]);
      k.box(C.red, [0.18, -0.03, 0], [0.1, 0.1, 0.1]);
      k.part('flame', [0.56, 0.85, -0.06], 'body', { pulse: [0.18, 17] });
      k.cone('#ff8a2a', [0, 0.12, 0], 0.07, 0.24, 5, 0, 3);
      k.cone('#fff09a', [0, 0.08, 0], 0.04, 0.15, 5, 0, 4);
      k.meta.h = 1.38;
    } else if (t === 4) {
      k.part('body', [0, 0, 0], null, { move: ['y', 0.035, 1.0] });
      for (const s of [-1, 1]) {
        k.cy(C.red, [0, -0.02, s * 0.3], 0.09, 0.09, 0.95, 8, AX_X);
        k.cy(C.white, [0, 0.04, s * 0.3], 0.092, 0.092, 0.6, 8, AX_X);
        for (const x of [-0.3, 0.3]) k.cy(C.steelD, [x, 0.25, s * 0.3], 0.06, 0.07, 0.42, 6);
      }
      k.box('#596480', [0, 0.48, 0], [0.92, 0.1, 0.82]);
      k.box(C.steel, [0, 0.54, 0], [0.88, 0.02, 0.78]);
      k.box(GLW[3], [0, 0.48, 0.415], [0.9, 0.025, 0.01], 0, 1.8); k.box(GLW[3], [0, 0.48, -0.415], [0.9, 0.025, 0.01], 0, 1.8);
      lattice(k, 0.2, -0.15, 0.55, 1.45, 0.14, 0.05, 0.045, C.red, C.white, [0.85, 1.15]);
      k.ball(BEAC[3], [0.2, 1.5, -0.15], 0.04, 3.2);
      k.box(C.white, [-0.22, 0.66, -0.18], [0.36, 0.22, 0.3]);
      k.box(GLW[3], [-0.22, 0.7, -0.18], [0.37, 0.04, 0.31], 0, 1.5);
      k.box(C.white, [-0.26, 0.82, -0.18], [0.26, 0.1, 0.24]);
      k.cy('#2f3645', [-0.24, 0.57, 0.22], 0.2, 0.2, 0.03, 8);
      k.cy(C.yellow, [-0.24, 0.575, 0.22], 0.16, 0.16, 0.034, 8);
      k.cy('#2f3645', [-0.24, 0.58, 0.22], 0.13, 0.13, 0.036, 8);
      k.beam([0.42, 0.55, 0.3], [0.62, 1.0, 0.36], 0.035, C.light);
      k.part('flame', [0.62, 1.02, 0.36], 'body', { pulse: [0.2, 15] });
      k.cone('#ff8a2a', [0, 0.12, 0], 0.08, 0.26, 5, 0, 3); k.cone('#fff09a', [0, 0.08, 0], 0.045, 0.16, 5, 0, 4);
      k.part('crane', [0.3, 0.56, 0.25], 'body', { osc: ['y', 0.9, 0.45] });
      k.cy(C.yellow, [0, 0.15, 0], 0.04, 0.05, 0.3, 6);
      k.beam([0, 0.28, 0], [-0.4, 0.42, 0], 0.035, C.yellow);
      k.cy(C.dark, [-0.4, 0.3, 0], 0.005, 0.005, 0.22, 3);
      k.box(C.orange, [-0.4, 0.18, 0], [0.06, 0.05, 0.06]);
      k.meta.h = 1.5;
    } else {
      k.part('body', [0, 0, 0], null, { move: ['y', 0.035, 0.9] });
      k.tor(C.gold, [0, 0.04, 0], 0.44, 0.07, HOR, 0, 4, 12);
      k.tor(C.white, [0, 0.1, 0], 0.44, 0.03, HOR, 0, 3, 12);
      for (let i = 0; i < 4; i++) { const a = i * TAU / 4 + Math.PI / 4; k.beam([Math.sin(a) * 0.42, 0.08, Math.cos(a) * 0.42], [Math.sin(a) * 0.12, 0.62, Math.cos(a) * 0.12], 0.045, C.gold); k.ball(GLW[4], [Math.sin(a) * 0.44, 0.13, Math.cos(a) * 0.44], 0.035, 3); }
      k.cy(C.white, [0, 0.55, 0], 0.1, 0.14, 0.7, 8);
      band(k, t, [0, 0.72, 0], 0.115, 0.05);
      k.cy(C.gold, [0, 0.93, 0], 0.16, 0.1, 0.08, 8);
      k.ball(GLW[4], [0, 1.02, 0], 0.07, 3.2);
      k.cone(C.goldD, [0, 0.2, 0], 0.2, 0.24, 8, [Math.PI, 0, 0]);
      k.part('vortex', [0, 0.06, 0], 'body', { spin: ['y', 3.2] });
      k.tor('#ffe9b0', [0, 0, 0], 0.3, 0.018, HOR, 2.6, 3, 14);
      k.tor('#ffb547', [0, -0.02, 0], 0.2, 0.015, HOR, 2.4, 3, 12);
      for (let i = 0; i < 4; i++) { const a = i * TAU / 4; k.box('#fff1c2', [Math.sin(a) * 0.25, 0, Math.cos(a) * 0.25], [0.02, 0.012, 0.12], [0, a + 0.9, 0], 2.4); }
      k.meta.h = 1.2;
    }
  };

  // ---- SILICON (desert): sand kiln -> glass furnace -> dune crawler -> solar smelter -> wafer foundry
  B.silicon = (k, t) => {
    if (t === 1) {
      patch(k, C.sand, 0.38);
      k.box('#d6a868', [0, 0.14, 0], [0.34, 0.26, 0.3]);
      k.hemi('#d6a868', [0, 0.27, 0], 0.17, 7, 2, [1, 0.8, 1]);
      k.box(C.soot, [0, 0.12, 0.15], [0.14, 0.12, 0.02]);
      k.cy('#b98a52', [0.1, 0.42, -0.06], 0.04, 0.05, 0.14, 6);
      k.cone(C.sand, [-0.24, 0.08, -0.18], 0.16, 0.16, 7);
      k.box(C.wood, [0.24, 0.05, 0.2], [0.16, 0.04, 0.12]);
      for (let i = 0; i < 3; i++) k.box('#8fa7c0', [0.2 + i * 0.04, 0.09, 0.2], [0.03, 0.04, 0.08]);
      k.part('fire', [0, 0.12, 0.16], null, { pulse: [0.15, 8] });
      k.box('#ffb36a', [0, 0, 0], [0.1, 0.08, 0.01], 0, 2.4);
      k.meta.h = 0.7; k.fx('smoke', [0.1, 0.52, -0.06]);
    } else if (t === 2) {
      plinth(k, t, 0.42, '#b99a6a');
      k.cy(C.steelD, [0, 0.2, 0], 0.28, 0.3, 0.3, 8);
      k.tor(GLW[0], [0, 0.36, 0], 0.27, 0.02, HOR, 2.4, 3, 12);
      k.cy(C.yellow, [0, 0.39, 0], 0.26, 0.28, 0.06, 8);
      k.box(C.yellow, [0.3, 0.14, 0.2], [0.16, 0.22, 0.14]);
      for (let i = 0; i < 3; i++) k.box(C.black, [0.3, 0.06 + i * 0.07, 0.275], [0.16, 0.02, 0.01]);
      k.beam([0.2, 0.25, 0.12], [0.36, 0.12, 0.3], 0.04, C.dark);
      for (let i = 0; i < 3; i++) k.box('#8fa7c0', [-0.3, 0.09, -0.12 + i * 0.09], [0.12, 0.06, 0.06]);
      k.part('electrodes', [0, 0.55, 0], null, { move: ['y', 0.05, 1.4] });
      for (let i = 0; i < 3; i++) { const a = i * TAU / 3; k.cy(C.soot, [Math.sin(a) * 0.1, 0, Math.cos(a) * 0.1], 0.035, 0.035, 0.36, 6); k.ball('#dff4ff', [Math.sin(a) * 0.1, -0.17, Math.cos(a) * 0.1], 0.03, 3); }
      k.box(C.yellow, [0, 0.2, 0], [0.3, 0.05, 0.05]); k.box(C.yellow, [0, 0.2, 0], [0.05, 0.05, 0.28]);
      k.meta.h = 0.95; k.fx('sparks', [0, 0.42, 0]);
    } else if (t === 3) {
      patch(k, C.sand, 0.44);
      k.part('body', [0, 0, 0], null, { move: ['x', 0.06, 0.5] });
      for (const s of [-1, 1]) {
        k.box(C.soot, [0, 0.1, s * 0.22], [0.66, 0.15, 0.13]);
        for (let i = 0; i < 4; i++) k.cy(C.steel, [-0.24 + i * 0.16, 0.1, s * 0.22], 0.055, 0.055, 0.14, 8, AX_Z);
      }
      k.box('#ff9a3c', [-0.04, 0.28, 0], [0.5, 0.16, 0.36]);
      k.box(C.white, [0.14, 0.42, 0], [0.2, 0.14, 0.28]);
      k.box(GLW[2], [0.245, 0.43, 0], [0.01, 0.07, 0.24], 0, 2);
      k.box(GLW[2], [-0.04, 0.28, 0.182], [0.4, 0.03, 0.01], 0, 1.8); k.box(GLW[2], [-0.04, 0.28, -0.182], [0.4, 0.03, 0.01], 0, 1.8);
      k.cy(C.dark, [-0.2, 0.46, -0.1], 0.03, 0.035, 0.18, 6);
      k.box(C.sand, [-0.2, 0.39, 0.06], [0.18, 0.06, 0.18]);
      k.beam([0.2, 0.3, 0], [0.38, 0.26, 0], 0.06, C.dark);
      k.part('treads', [0, 0, 0], 'body', { move: ['x', 0.03, 9] });
      for (const s of [-1, 1]) for (let i = 0; i < 5; i++) k.box(C.black, [-0.28 + i * 0.14, 0.18, s * 0.22], [0.03, 0.01, 0.14]);
      k.part('wheel', [0.4, 0.26, 0], 'body', { spin: ['z', -3] });
      k.tor(C.yellow, [0, 0, 0], 0.15, 0.025, 0, 0, 4, 10);
      for (let i = 0; i < 6; i++) { const a = i * TAU / 6; k.box(C.steelD, [Math.sin(a) * 0.17, Math.cos(a) * 0.17, 0], [0.07, 0.06, 0.12], [0, 0, -a]); }
      k.meta.h = 0.8; k.fx('smoke', [-0.2, 0.58, -0.1]);
    } else if (t === 4) {
      plinth(k, t, 0.48, '#b99a6a');
      lattice(k, 0, 0, 0.06, 1.05, 0.1, 0.05, 0.04, C.white, C.light, [0.45, 0.8]);
      k.cy(C.steel, [0, 1.1, 0], 0.09, 0.07, 0.1, 8);
      k.cy('#ffe0ff', [0, 1.2, 0], 0.08, 0.08, 0.12, 8, 0, 3);
      k.tor(GLW[3], [0, 1.2, 0], 0.1, 0.02, HOR, 2.6, 3, 10);
      k.part('mirrors', [0, 0, 0], null, { osc: ['y', 0.12, 0.5] });
      for (let i = 0; i < 8; i++) {
        const a = (i + 0.5) * TAU / 8, x = Math.sin(a) * 0.4, z = Math.cos(a) * 0.4;
        k.box(C.steelD, [x, 0.12, z], [0.025, 0.16, 0.025]);
        k.box('#dff0ff', [x, 0.22, z], [0.16, 0.012, 0.13], [-0.55 * Math.cos(a), a, 0.55 * Math.sin(a) * 0]);
        k.box('#8fc8ff', [x, 0.213, z], [0.17, 0.008, 0.14], [-0.55 * Math.cos(a), a, 0]);
      }
      k.meta.h = 1.35; k.fx('glint', [0, 1.2, 0], '#ffe0ff');
    } else {
      plinth(k, t, 0.48, '#b99a6a');
      k.box(C.white, [-0.08, 0.24, 0], [0.56, 0.36, 0.5]);
      k.box(C.gold, [-0.08, 0.43, 0], [0.6, 0.04, 0.54]);
      k.box(C.gold, [-0.08, 0.07, 0], [0.58, 0.04, 0.52]);
      for (let i = 0; i < 3; i++) k.box(GLW[2], [-0.25 + i * 0.17, 0.27, 0.252], [0.12, 0.1, 0.01], 0, 1.6);
      for (let i = 0; i < 2; i++) k.box(C.light, [-0.2 + i * 0.22, 0.5, -0.1], [0.14, 0.1, 0.14]);
      k.cy(C.glass, [0.3, 0.38, 0.1], 0.12, 0.12, 0.62, 8);
      k.cy(C.gold, [0.3, 0.7, 0.1], 0.13, 0.13, 0.05, 8); k.cy(C.gold, [0.3, 0.08, 0.1], 0.13, 0.14, 0.05, 8);
      for (let i = 0; i < 4; i++) k.cy(i % 2 ? '#8fa7c0' : '#b9cde6', [0.3, 0.12 + i * 0.018, -0.24], 0.08, 0.08, 0.012, 10);
      beacon(k, t, [0.3, 0.78, 0.1], 0.035);
      k.part('boule', [0.3, 0.4, 0.1], null, { spin: ['y', 1.2], pulse: [0.04, 3] });
      k.cy(GLW[4], [0, 0, 0], 0.065, 0.065, 0.36, 8, 0, 2.8);
      k.cone(GLW[4], [0, -0.22, 0], 0.065, 0.08, 8, [Math.PI, 0, 0], 2.8);
      k.box(C.gold, [0, 0.22, 0], [0.04, 0.1, 0.04]);
      k.meta.h = 1.0; k.fx('glint', [0.3, 0.4, 0.1], '#fff1c2');
    }
  };

  // ---- URANIUM: ore sifter -> centrifuge -> enrichment hall -> isotope forge -> breeder core (green glow)
  B.uranium = (k, t) => {
    const U = C.ura;
    if (t === 1) {
      patch(k, C.dirt, 0.38);
      k.cone(C.steel, [-0.2, 0.42, 0], 0.14, 0.2, 6, [Math.PI, 0, 0]);
      for (const [sx, sz] of corners) k.beam([-0.2 + sx * 0.1, 0.03, sz * 0.1], [-0.2 + sx * 0.09, 0.32, sz * 0.09], 0.03, C.dark);
      for (const s of [-1, 1]) k.box(C.dark, [0.12, 0.12, s * 0.15], [0.05, 0.2, 0.05]);
      for (const [x, z] of [[0.3, 0.22], [0.2, 0.3]]) { k.cy(C.yellow, [x, 0.1, z], 0.06, 0.06, 0.18, 8); k.cy(C.black, [x, 0.13, z], 0.062, 0.062, 0.03, 8); k.cy(U, [x, 0.195, z], 0.05, 0.05, 0.01, 8, 0, 2.4); }
      k.box(C.yellow, [0.3, 0.08, -0.24], [0.02, 0.12, 0.12]); k.gem(C.black, [0.29, 0.08, -0.24], [0.01, 0.04, 0.04]);
      k.part('drum', [0.12, 0.24, 0], null, { spin: ['x', 2.5] });
      k.cy('#7a8296', [0, 0, 0], 0.1, 0.1, 0.34, 8, AX_Z);
      k.cy(U, [0, 0, 0.12], 0.105, 0.105, 0.025, 8, AX_Z, 1.8);
      k.meta.h = 0.65; k.fx('glint', [0.25, 0.25, 0.25], U);
    } else if (t === 2) {
      plinth(k, t, 0.42);
      k.box(C.dark, [0, 0.1, 0], [0.62, 0.06, 0.34]);
      for (const x of [-0.22, 0.22]) { k.cy(C.white, [x, 0.38, 0], 0.07, 0.07, 0.5, 8); k.cy(U, [x, 0.45, 0], 0.075, 0.075, 0.03, 8, 0, 2); k.hemi(C.white, [x, 0.63, 0], 0.07, 8, 2); }
      k.beam([-0.22, 0.66, 0], [0.22, 0.66, 0], 0.03, C.yellow);
      k.box(C.yellow, [0, 0.16, 0.2], [0.3, 0.06, 0.04]);
      beacon(k, t, [0.22, 0.73, 0], 0.03);
      k.part('rotor', [0, 0.14, 0], null, { spin: ['y', 14] });
      k.cy('#dfe6f0', [0, 0.32, 0], 0.09, 0.09, 0.64, 8);
      k.cy(U, [0, 0.25, 0], 0.095, 0.095, 0.03, 8, 0, 2.2); k.cy(U, [0, 0.45, 0], 0.095, 0.095, 0.03, 8, 0, 2.2);
      k.box(C.dark, [0.095, 0.35, 0], [0.01, 0.4, 0.03]);
      k.hemi('#dfe6f0', [0, 0.64, 0], 0.09, 8, 2);
      k.meta.h = 0.95; k.fx('glint', [0, 0.5, 0], U);
    } else if (t === 3) {
      plinth(k, t, 0.46);
      k.box('#dfe3ea', [0, 0.2, -0.08], [0.66, 0.3, 0.34]);
      k.cy(C.light, [0, 0.35, -0.08], 0.17, 0.17, 0.66, 8, AX_X, 0);
      for (let i = 0; i < 4; i++) k.box(GLW[2], [-0.24 + i * 0.16, 0.22, 0.095], [0.09, 0.1, 0.01], 0, 1.6);
      for (let i = 0; i < 4; i++) { const x = -0.24 + i * 0.16; k.cy(C.white, [x, 0.22, 0.25], 0.05, 0.05, 0.36, 8); k.cy(U, [x, 0.3, 0.25], 0.055, 0.055, 0.025, 8, 0, 2.2); k.hemi(C.white, [x, 0.4, 0.25], 0.05, 8, 2); }
      k.beam([-0.3, 0.45, 0.25], [0.3, 0.45, 0.25], 0.025, C.steel);
      k.box(C.steelD, [0.2, 0.55, -0.08], [0.14, 0.06, 0.14]);
      k.part('fan', [0.2, 0.59, -0.08], null, { spin: ['y', 6] });
      for (let i = 0; i < 4; i++) k.box(C.light, [0, 0, 0], [0.13, 0.01, 0.03], [0, i * Math.PI / 4, 0.3]);
      k.meta.h = 0.85; k.fx('steam', [0.2, 0.62, -0.08]);
    } else if (t === 4) {
      plinth(k, t, 0.48);
      for (let i = 0; i < 6; i++) { const a = i * TAU / 6; k.box(C.steelD, [Math.sin(a) * 0.34, 0.2, Math.cos(a) * 0.34], [0.07, 0.3, 0.07]); }
      k.cy(C.dark, [0, 0.18, 0], 0.14, 0.18, 0.24, 8);
      k.part('ring', [0, 0.36, 0], null, { spin: ['y', 2] });
      k.tor(C.steel, [0, 0, 0], 0.34, 0.05, HOR, 0, 4, 14);
      k.tor(GLW[3], [0, 0, 0], 0.34, 0.056, HOR, 1.8, 3, 14);
      for (let i = 0; i < 6; i++) { const a = i * TAU / 6; k.box(C.white, [Math.sin(a) * 0.34, 0, Math.cos(a) * 0.34], [0.1, 0.13, 0.09], [0, a, 0]); }
      k.part('core', [0, 0.52, 0], null, { pulse: [0.12, 3], move: ['y', 0.03, 1.4] });
      k.ball(U, [0, 0, 0], 0.11, 2.6);
      k.ball('#eaffd8', [0, 0, 0], 0.06, 3.4);
      k.meta.h = 0.95; k.fx('glint', [0, 0.52, 0], U);
    } else {
      plinth(k, t, 0.5);
      k.hemi('#e9e2c8', [0, 0.06, 0], 0.38, 10, 4, [1, 0.9, 1]);
      for (let i = 0; i < 6; i++) { const a = i * TAU / 6; k.box(C.gold, [Math.sin(a) * 0.36, 0.14, Math.cos(a) * 0.36], [0.06, 0.18, 0.04], [0, a, 0]); }
      k.cy(C.gold, [0, 0.38, 0], 0.16, 0.2, 0.06, 10);
      beacon(k, t, [0.3, 0.38, 0.1], 0.03);
      k.part('rings', [0, 0.56, 0], null, { spin: ['y', -1.5] });
      k.tor(U, [0, 0, 0], 0.2, 0.02, HOR, 2.2, 3, 14);
      k.tor(C.gold, [0, 0, 0], 0.26, 0.015, [Math.PI / 2 + 0.4, 0, 0], 0, 3, 14);
      k.part('core', [0, 0.56, 0], null, { pulse: [0.1, 4] });
      k.ball(GLW[4], [0, 0, 0], 0.12, 3.2);
      k.ball(U, [0, 0, 0], 0.16, 1.2);
      k.meta.h = 1.0; k.fx('glint', [0, 0.56, 0], '#fff1c2');
    }
  };

  // ---- LAVA (volcano): ladle -> magma tap -> caldera pump -> mantle siphon -> core tap (orange glow + drips)
  B.lava = (k, t) => {
    const L = C.lava;
    if (t === 1) {
      k.cy('#3a3236', [0, -0.15, 0], 0.4, 0.44, 0.34, 7);
      k.tor('#4a4046', [0.12, 0.03, 0.06], 0.17, 0.05, HOR, 0, 4, 9);
      k.cy(L, [0.12, 0.03, 0.06], 0.16, 0.16, 0.02, 9, 0, 2);
      k.box(C.dark, [-0.24, 0.3, -0.06], [0.08, 0.6, 0.08]);
      k.box(C.wood, [-0.24, 0.04, -0.06], [0.2, 0.06, 0.2]);
      k.part('arm', [-0.24, 0.6, -0.06], null, { osc: ['y', 0.7, 0.8] });
      k.beam([0, 0, 0], [0.36, -0.05, 0.12], 0.04, C.orange);
      k.cy(C.dark, [0.36, -0.2, 0.12], 0.006, 0.006, 0.26, 3);
      k.cy(C.soot, [0.36, -0.36, 0.12], 0.07, 0.05, 0.08, 7);
      k.cy(L, [0.36, -0.32, 0.12], 0.06, 0.06, 0.01, 7, 0, 2.4);
      k.meta.h = 0.8; k.fx('drip', [0.12, 0.25, 0.06], L);
    } else if (t === 2) {
      plinth(k, t, 0.42, '#3a3236');
      k.cy(C.dark, [-0.22, 0.25, 0], 0.07, 0.08, 0.46, 8);
      k.cy(C.yellow, [-0.22, 0.4, 0], 0.075, 0.075, 0.04, 8);
      k.beam([-0.22, 0.46, 0], [0.04, 0.46, 0], 0.08, C.dark);
      k.cy(C.dark, [0.04, 0.4, 0], 0.04, 0.05, 0.12, 6);
      k.box('#4a4046', [0.2, 0.08, 0], [0.4, 0.06, 0.16]);
      k.box(L, [0.2, 0.115, 0], [0.36, 0.01, 0.1], 0, 2.2);
      k.cy(L, [0.04, 0.24, 0], 0.025, 0.035, 0.24, 6, 0, 2.4);
      for (const s of [-1, 1]) k.beam([0.02, 0.06, s * 0.14], [0.38, 0.06, s * 0.14], 0.025, C.yellow);
      k.part('valve', [-0.22, 0.52, 0.0], null, { spin: ['y', 2] });
      k.tor(C.red, [0, 0.04, 0], 0.08, 0.015, HOR, 0, 3, 8);
      k.box(C.red, [0, 0.04, 0], [0.16, 0.015, 0.015]); k.box(C.red, [0, 0.04, 0], [0.015, 0.015, 0.16]);
      k.meta.h = 0.75; k.fx('drip', [0.04, 0.3, 0], L);
    } else if (t === 3) {
      plinth(k, t, 0.46, '#3a3236');
      k.box(C.steelD, [0, 0.22, -0.06], [0.5, 0.34, 0.3]);
      k.box(GLW[2], [0, 0.34, 0.095], [0.46, 0.03, 0.01], 0, 1.8);
      k.box(C.dark, [0, 0.41, -0.06], [0.54, 0.04, 0.34]);
      for (const x of [-0.12, 0.12]) k.cy(C.light, [x, 0.5, -0.06], 0.05, 0.05, 0.14, 8);
      k.beam([0.25, 0.15, -0.06], [0.38, 0.15, 0.2], 0.07, C.dark);
      k.cy(L, [0.25, 0.15, 0.18], 0.06, 0.06, 0.2, 8, AX_X, 2.2);
      k.tor('#4a4046', [-0.2, 0.06, 0.24], 0.1, 0.03, HOR, 0, 3, 9); k.cy(L, [-0.2, 0.06, 0.24], 0.1, 0.1, 0.02, 9, 0, 2);
      k.part('pist', [0, 0.6, -0.06], null, { move: ['y', 0.06, 3] });
      for (const x of [-0.12, 0.12]) { k.cy(C.steel, [x, 0, 0], 0.03, 0.03, 0.12, 6); k.cy(C.orange, [x, 0.07, 0], 0.06, 0.06, 0.04, 8); }
      k.meta.h = 0.85; k.fx('drip', [0.32, 0.22, 0.18], L);
    } else if (t === 4) {
      plinth(k, t, 0.46, '#3a3236');
      k.cy(C.dark, [0, 0.62, 0], 0.13, 0.16, 1.2, 8);
      for (let i = 0; i < 5; i++) k.tor(GLW[3], [0, 0.25 + i * 0.18, 0], 0.15, 0.025, HOR, 1.9, 3, 10);
      k.cy(C.steel, [0, 1.26, 0], 0.2, 0.12, 0.1, 8);
      beacon(k, t, [0, 1.36, 0]);
      for (const s of [-1, 1]) { k.beam([0, 1.1, 0], [s * 0.34, 0.3, 0.1], 0.06, C.steelD); k.cy(L, [s * 0.34, 0.15, 0.1], 0.07, 0.08, 0.3, 8, 0, 2); }
      k.part('flow', [0, 0.1, 0.165], null, { pulse: [0.08, 6] });
      k.box(L, [0, 0.5, 0], [0.05, 1.0, 0.01], 0, 2.6);
      k.meta.h = 1.45; k.fx('drip', [0.34, 0.32, 0.1], L);
    } else {
      plinth(k, t, 0.5, '#3a3236');
      k.tor('#4a4046', [0, 0.07, 0], 0.22, 0.05, HOR, 0, 4, 12); k.cy(L, [0, 0.07, 0], 0.22, 0.22, 0.02, 12, 0, 2.2);
      lattice(k, 0, 0, 0.06, 1.2, 0.32, 0.1, 0.06, C.gold, C.goldD, [0.45, 0.85]);
      k.box(C.gold, [0, 1.24, 0], [0.3, 0.1, 0.3]);
      beacon(k, t, [0, 1.33, 0]);
      k.part('drill', [0, 0.36, 0], null, { spin: ['y', 9], move: ['y', 0.06, 1.2] });
      k.cy(C.light, [0, 0.42, 0], 0.03, 0.03, 0.84, 6);
      k.cy(C.gold, [0, 0.15, 0], 0.09, 0.09, 0.08, 8);
      k.cone(GLW[4], [0, -0.06, 0], 0.08, 0.26, 6, [Math.PI, 0, 0], 3);
      k.meta.h = 1.45; k.fx('sparks', [0, 0.15, 0], L); k.fx('drip', [0.15, 0.2, 0.1], L);
    }
  };

  // ---- POWER (singles)
  B.engine = (k) => {
    plinth(k, 2, 0.42, C.concrete);
    k.box('#d0602a', [0, 0.2, 0], [0.46, 0.28, 0.32]);
    k.box(C.dark, [0, 0.36, 0], [0.4, 0.06, 0.26]);
    for (const x of [-0.1, 0.1]) k.box(C.steelD, [x, 0.42, 0], [0.13, 0.08, 0.16]);
    k.box(C.dark, [-0.34, 0.12, -0.12], [0.16, 0.18, 0.14]);
    for (const x of [-0.3, -0.18]) { k.cy(C.soot, [x, 0.4, -0.18], 0.035, 0.04, 0.5, 6); k.cy(C.dark, [x, 0.66, -0.18], 0.045, 0.045, 0.04, 6); }
    k.box('#ffe45c', [0.235, 0.26, 0.08], [0.01, 0.05, 0.05], 0, 2.4);
    k.box(C.yellow, [0, 0.07, 0.165], [0.42, 0.04, 0.01]);
    k.part('pA', [-0.1, 0.5, 0], null, { move: ['y', 0.05, 7], sync: true });
    k.cy(C.light, [0, 0, 0], 0.035, 0.035, 0.12, 6); k.cy(C.orange, [0, 0.07, 0], 0.055, 0.055, 0.03, 6);
    k.part('pB', [0.1, 0.5, 0], null, { move: ['y', 0.05, 7], off: Math.PI, sync: true });
    k.cy(C.light, [0, 0, 0], 0.035, 0.035, 0.12, 6); k.cy(C.orange, [0, 0.07, 0], 0.055, 0.055, 0.03, 6);
    k.part('fly', [0.3, 0.22, 0], null, { spin: ['x', 7] });
    k.cy(C.dark, [0, 0, 0], 0.13, 0.13, 0.04, 10, AX_X);
    k.box(C.yellow, [0.025, 0, 0], [0.01, 0.22, 0.03]); k.box(C.yellow, [0.025, 0, 0], [0.01, 0.03, 0.22]);
    k.meta.h = 0.8; k.fx('smoke', [-0.24, 0.7, -0.18]);
  };
  B.solar = (k) => {
    k.cy('#8e98ab', [0, -0.15, 0], 0.2, 0.27, 0.36, 6);
    k.cy(C.light, [0, 0.29, 0], 0.05, 0.06, 0.52, 6);
    k.box(C.yellow, [0.18, 0.1, 0.1], [0.14, 0.15, 0.12]);
    k.box(C.black, [0.18, 0.185, 0.1], [0.15, 0.025, 0.13]);
    k.box('#fff36b', [0.252, 0.1, 0.1], [0.01, 0.08, 0.06], 0, 2);
    k.part('yaw', [0, 0.55, 0], null, { track: 'yaw' });
    k.box('#59637a', [0, 0.02, 0], [0.12, 0.08, 0.12]);
    k.cy(C.dark, [0, 0.07, 0], 0.035, 0.035, 0.24, 6, AX_X);
    k.part('pitch', [0, 0.07, 0], 'yaw', { track: 'pitch' });
    k.box('#59637a', [0, 0, 0], [0.07, 0.035, 0.5]);
    k.box('#e4ebf6', [0, 0.035, 0], [0.8, 0.035, 0.54]);
    let i = 0;
    for (const x of [-0.262, 0, 0.262]) for (const z of [-0.132, 0.132]) k.box((i++ % 2) ? C.panel : C.navy, [x, 0.058, z], [0.25, 0.02, 0.25]);
    k.meta.h = 0.95; k.fx('glint', [0, 0.7, 0], '#ffffff');
  };
  B.turbine = (k) => {
    plinth(k, 3, 0.44);
    k.box(C.dark, [0, 0.1, 0], [0.6, 0.12, 0.3]);
    k.cy(C.white, [0, 0.34, 0], 0.18, 0.21, 0.56, 10, AX_X);
    k.tor(C.steel, [0.29, 0.34, 0], 0.2, 0.03, [0, Math.PI / 2, 0], 0, 4, 12);
    k.cy(GLW[2], [-0.08, 0.34, 0], 0.205, 0.205, 0.04, 10, AX_X, 1.8);
    k.cy(C.steelD, [-0.3, 0.34, 0], 0.15, 0.17, 0.08, 10, AX_X);
    k.cy(C.soot, [-0.26, 0.6, 0], 0.05, 0.06, 0.32, 6);
    k.ball(C.teal, [0.05, 0.22, -0.3], 0.14); k.cy(C.steelD, [0.05, 0.08, -0.3], 0.06, 0.08, 0.12, 6);
    k.box(C.teal, [-0.1, 0.12, 0.2], [0.24, 0.1, 0.06]);
    k.part('fan', [0.32, 0.34, 0], null, { spin: ['x', 12] });
    k.cone(C.light, [0.04, 0, 0], 0.06, 0.12, 8, [0, 0, -Math.PI / 2]);
    for (let i = 0; i < 6; i++) { const a = i * TAU / 6; k.box(C.steel, [0, Math.cos(a) * 0.1, Math.sin(a) * 0.1], [0.015, 0.16, 0.05], [-a, 0.5, 0]); }
    k.meta.h = 0.85; k.fx('smoke', [-0.26, 0.78, 0]);
  };
  B.fission = (k) => {
    plinth(k, 3, 0.5, C.concrete);
    for (const [x, z] of [[-0.2, -0.16], [0.14, -0.22]]) {
      k.cy('#e8ebf0', [x, 0.22, z], 0.13, 0.19, 0.36, 10);
      k.cy('#e8ebf0', [x, 0.55, z], 0.14, 0.13, 0.3, 10);
      k.cy(C.red, [x, 0.64, z], 0.142, 0.142, 0.04, 10);
      k.cy(C.soot, [x, 0.705, z], 0.12, 0.12, 0.012, 10);
    }
    k.cy(C.white, [0.16, 0.18, 0.2], 0.14, 0.15, 0.26, 10);
    k.hemi(C.white, [0.16, 0.31, 0.2], 0.14, 10, 3);
    k.tor(GLW[2], [0.16, 0.27, 0.2], 0.145, 0.018, HOR, 2, 3, 12);
    k.box(C.light, [-0.18, 0.12, 0.22], [0.22, 0.16, 0.16]);
    k.box(C.ura, [-0.18, 0.15, 0.303], [0.16, 0.04, 0.01], 0, 2);
    k.beam([-0.07, 0.15, 0.22], [0.03, 0.15, 0.2], 0.04, C.steel);
    k.part('core', [0.16, 0.48, 0.2], null, { pulse: [0.15, 3] });
    k.ball(C.ura, [0, 0, 0], 0.04, 3);
    k.meta.h = 0.85; k.fx('steam', [-0.2, 0.72, -0.16]); k.fx('steam', [0.14, 0.72, -0.22]);
  };
  B.dynamo = (k) => {
    plinth(k, 3, 0.46, '#3a3236');
    k.box(C.dark, [0, 0.22, 0], [0.5, 0.32, 0.36]);
    for (let i = 0; i < 4; i++) k.cy(C.lava, [-0.18 + i * 0.12, 0.22, 0.185], 0.04, 0.04, 0.01, 8, AX_Z, 2.2);
    for (let i = 0; i < 4; i++) k.box(GLW[0], [0, 0.1 + i * 0.07, -0.185], [0.42, 0.02, 0.01], 0, 2);
    k.cy(C.steelD, [0, 0.42, 0], 0.16, 0.18, 0.08, 10);
    for (const s of [-1, 1]) { k.beam([s * 0.25, 0.1, 0], [s * 0.36, 0.06, 0.2], 0.07, C.soot); k.cy(C.lava, [s * 0.36, 0.06, 0.2], 0.05, 0.05, 0.05, 8, 0, 2.2); }
    k.part('rotor', [0, 0.5, 0], null, { spin: ['y', 5] });
    k.cy(C.copper || '#d88a4a', [0, 0.06, 0], 0.13, 0.13, 0.12, 8);
    for (let i = 0; i < 8; i++) { const a = i * TAU / 8; k.box(C.orange, [Math.sin(a) * 0.14, 0.06, Math.cos(a) * 0.14], [0.03, 0.13, 0.05], [0, a, 0]); }
    k.ball(GLW[0], [0, 0.16, 0], 0.05, 2.6);
    k.meta.h = 0.8; k.fx('sparks', [0, 0.66, 0], C.lava);
  };
  B.fusion = (k) => {
    plinth(k, 4, 0.5);
    for (let i = 0; i < 4; i++) { const a = (i + 0.5) * TAU / 4; k.beam([Math.sin(a) * 0.4, 0.05, Math.cos(a) * 0.4], [Math.sin(a) * 0.32, 0.32, Math.cos(a) * 0.32], 0.06, C.steelD); }
    for (let i = 0; i < 10; i++) {
      const a = i * TAU / 10;
      k.box(C.light, [Math.sin(a) * 0.34, 0.42, Math.cos(a) * 0.34], [0.07, 0.3, 0.2], [0, a, 0]);
      k.box(C.dark, [Math.sin(a) * 0.4, 0.42, Math.cos(a) * 0.4], [0.03, 0.22, 0.14], [0, a, 0]);
    }
    k.tor(C.steelD, [0, 0.28, 0], 0.34, 0.03, HOR, 0, 3, 14);
    k.cy(C.white, [0, 0.42, 0], 0.08, 0.1, 0.42, 8);
    k.cy(GLW[2], [0, 0.42, 0], 0.085, 0.085, 0.3, 8, 0, 1.6);
    beacon(k, 4, [0, 0.68, 0], 0.035);
    k.part('plasma', [0, 0.42, 0], null, { spin: ['y', 5], pulse: [0.05, 6] });
    k.tor(C.plasma, [0, 0, 0], 0.34, 0.06, HOR, 2.4, 5, 18);
    k.tor('#fff0fc', [0, 0, 0], 0.34, 0.025, HOR, 3.2, 3, 18);
    k.meta.h = 0.9; k.fx('glint', [0, 0.42, 0.34], C.plasma);
  };

  // ---- BATTERIES (base): charge level glows with G.res.energy / G.cap.energy
  B.battery = (k, t) => {
    plinth(k, t, 0.4);
    const lev = (p, w, h, d, col = '#ffe45c') => { k.part('level' + p.join(','), [p[0], p[1], p[2]], null, { level: 'energy' }); k.box(col, [0, h / 2, 0], [w, h, d], 0, 2.2); k.to('base'); };
    if (t === 1) {
      for (let i = 0; i < 3; i++) {
        const x = -0.2 + i * 0.2;
        k.box(C.dark, [x, 0.22, 0], [0.16, 0.34, 0.26]);
        k.box(C.yellow, [x, 0.4, 0], [0.165, 0.03, 0.265]);
        for (const z of [-0.06, 0.06]) k.cy(z < 0 ? C.red : C.light, [x, 0.44, z], 0.025, 0.025, 0.05, 6);
        k.box(C.black, [x, 0.22, 0.131], [0.07, 0.26, 0.005]);
      }
      lev([0, 0.09, 0.135], 0.05, 0.26, 0.01); lev([-0.2, 0.09, 0.135], 0.05, 0.26, 0.01); lev([0.2, 0.09, 0.135], 0.05, 0.26, 0.01);
      k.meta.h = 0.6;
    } else if (t === 2) {
      for (let i = 0; i < 4; i++) { const a = (i + 0.5) * TAU / 4, x = Math.sin(a) * 0.2, z = Math.cos(a) * 0.2; k.cy('#3d6bd6', [x, 0.33, z], 0.1, 0.1, 0.56, 8); k.cy(C.yellow, [x, 0.5, z], 0.105, 0.105, 0.04, 8); k.cy(C.light, [x, 0.63, z], 0.04, 0.04, 0.04, 6); }
      k.cy(C.dark, [0, 0.36, 0], 0.07, 0.07, 0.6, 8);
      lev([0, 0.08, 0], 0.09, 0.62, 0.09);
      beacon(k, t, [0, 0.72, 0], 0.03);
      k.meta.h = 0.8;
    } else if (t === 3) {
      k.cy(C.steelD, [0, 0.22, 0], 0.32, 0.34, 0.34, 10);
      band(k, t, [0, 0.3, 0], 0.325, 0.04, 10);
      k.cy(C.dark, [0, 0.4, 0], 0.3, 0.3, 0.02, 10);
      k.box(C.dark, [0.3, 0.3, 0], [0.08, 0.4, 0.12]);
      lev([0.345, 0.12, 0], 0.01, 0.36, 0.07, GLW[2]);
      k.part('fly', [0, 0.44, 0], null, { spin: ['y', 9] });
      k.cy(C.light, [0, 0, 0], 0.26, 0.26, 0.05, 12);
      for (let i = 0; i < 3; i++) k.box(C.dark, [0, 0.03, 0], [0.5, 0.012, 0.04], [0, i * TAU / 6, 0]);
      k.cy(GLW[2], [0, 0.035, 0], 0.06, 0.06, 0.02, 8, 0, 2);
      k.meta.h = 0.65;
    } else if (t === 4) {
      for (let i = 0; i < 7; i++) k.box(i % 2 ? GLW[3] : C.soot, [0, 0.1 + i * 0.07, 0], [0.5 - (i % 2) * 0.03, i % 2 ? 0.015 : 0.055, 0.4 - (i % 2) * 0.03], [0, i * 0.08, 0], i % 2 ? 1.6 : 0);
      for (const [sx, sz] of corners) k.box(C.light, [sx * 0.24, 0.32, sz * 0.18], [0.04, 0.58, 0.04]);
      lev([0, 0.6, 0], 0.08, 0.3, 0.08, GLW[3]);
      k.meta.h = 1.0;
    } else {
      const e = 0.26, cs = [];
      for (const y of [0.08, 0.6]) for (const [sx, sz] of corners) cs.push([sx * e, y, sz * e]);
      for (let i = 0; i < 4; i++) { k.beam(cs[i], cs[(i + 1) % 4], 0.04, C.gold); k.beam(cs[4 + i], cs[4 + (i + 1) % 4], 0.04, C.gold); k.beam(cs[i], cs[4 + i], 0.04, C.gold); }
      for (const [sx, sz] of corners) lev([sx * e, 0.1, sz * e], 0.02, 0.48, 0.02, '#fff1c2');
      k.part('orb', [0, 0.34, 0], null, { pulse: [0.12, 2.5], spin: ['y', 2] });
      k.ball(GLW[4], [0, 0, 0], 0.11, 3.4);
      k.tor(C.gold, [0, 0, 0], 0.16, 0.015, [0.5, 0, 0], 0, 3, 12);
      k.meta.h = 0.8;
    }
  };

  // ---- SCIENCE: field kit -> school lab -> campus -> observatory (land) -> orbital think-tank (orbit)
  B.lab = (k, t) => {
    const V = C.violet;
    if (t === 1) {
      patch(k, '#7d9a4a', 0.36);
      k.cone('#e8d9a8', [-0.12, 0.2, -0.06], 0.25, 0.4, 4, [0, Math.PI / 4, 0]);
      k.box(C.dark, [-0.12, 0.1, 0.12], [0.1, 0.18, 0.01]);
      k.box(C.wood, [0.2, 0.15, 0.12], [0.26, 0.03, 0.16]);
      for (const [sx, sz] of corners) k.box(C.woodD, [0.2 + sx * 0.11, 0.07, 0.12 + sz * 0.06], [0.02, 0.14, 0.02]);
      k.cy(C.light, [0.13, 0.2, 0.12], 0.02, 0.02, 0.08, 6); k.box(C.dark, [0.26, 0.19, 0.1], [0.04, 0.06, 0.06]);
      k.box(C.woodD, [0.24, 0.06, -0.22], [0.14, 0.1, 0.1]);
      k.part('flask', [0.2, 0.2, 0.15], null, { pulse: [0.15, 3] });
      k.ball(V, [0, 0.02, 0], 0.035, 2.6); k.cy(C.light, [0, 0.07, 0], 0.012, 0.012, 0.06, 5);
      k.meta.h = 0.6; k.fx('glint', [0.2, 0.25, 0.15], V);
    } else if (t === 2) {
      plinth(k, t, 0.42, C.concrete);
      k.box('#f2e6cc', [0, 0.22, 0], [0.56, 0.34, 0.36]);
      for (const s of [-1, 1]) k.box('#a8442f', [0, 0.46, s * 0.1], [0.62, 0.035, 0.26], [s * 0.6, 0, 0]);
      for (let i = 0; i < 3; i++) k.box(V, [-0.18 + i * 0.18, 0.25, 0.182], [0.1, 0.09, 0.01], 0, 1.7);
      k.box(C.yellow, [0, 0.07, 0.185], [0.58, 0.03, 0.01]);
      k.box(C.light, [-0.2, 0.56, 0], [0.04, 0.22, 0.04]);
      beacon(k, t, [0.22, 0.6, 0], 0.035);
      k.part('vane', [-0.2, 0.68, 0], null, { spin: ['y', 4] });
      for (let i = 0; i < 3; i++) { const a = i * TAU / 3; k.beam([0, 0, 0], [Math.sin(a) * 0.1, 0, Math.cos(a) * 0.1], 0.012, C.dark); k.hemi(C.white, [Math.sin(a) * 0.1, -0.02, Math.cos(a) * 0.1], 0.03, 6, 2); }
      k.meta.h = 0.8;
    } else if (t === 3) {
      plinth(k, t, 0.46);
      k.cy(C.white, [0, 0.16, 0], 0.3, 0.32, 0.2, 8);
      k.cy(GLW[2], [0, 0.28, 0], 0.305, 0.305, 0.05, 8, 0, 1.4);
      k.hemi(C.white, [0, 0.3, 0], 0.3, 8, 3);
      k.box(C.light, [0.32, 0.16, 0.2], [0.24, 0.24, 0.2]);
      k.box(V, [0.32, 0.2, 0.302], [0.18, 0.05, 0.01], 0, 1.8);
      k.cy(C.concrete, [0, 0.72, 0], 0.03, 0.045, 0.2, 6);
      k.cy(C.dark, [0, 0.82, 0], 0.1, 0.05, 0.05, 6);
      k.cy(C.concrete, [-0.3, 0.3, -0.22], 0.025, 0.03, 0.56, 6);
      k.part('core', [0, 0.94, 0], null, { spin: ['y', 1.6], pulse: [0.2, 3] });
      k.ball(V, [0, 0, 0], 0.09, 2.8); k.ball('#e9dcff', [0, 0, 0], 0.05, 4, [0.5, 0.5, 0]);
      k.part('ring', [0, 0.94, 0], null, { osc: ['x', 0.6, 1.8] });
      k.tor('#dfe7f3', [0, 0, 0], 0.155, 0.022, HOR, 0, 4, 8);
      k.part('dish', [-0.3, 0.6, -0.22], null, { spin: ['y', 1.1] });
      k.cy(C.dark, [0, 0.03, 0], 0.04, 0.04, 0.06, 6);
      k.cone('#f4f7fc', [0, 0.1, 0.05], 0.16, 0.08, 8, [-0.7 + Math.PI, 0, 0]);
      k.ball('#7dffb0', [0, 0.2, 0.12], 0.022, 2.5);
      k.meta.h = 1.08;
    } else if (t === 4) {
      plinth(k, t, 0.46);
      k.cy(C.white, [0, 0.22, 0], 0.32, 0.34, 0.34, 10);
      band(k, t, [0, 0.36, 0], 0.325, 0.04, 10);
      k.box(C.light, [0.36, 0.12, 0.12], [0.16, 0.16, 0.2]);
      k.part('dome', [0, 0.39, 0], null, { spin: ['y', 0.35] });
      k.hemi('#f4f7fc', [0, 0, 0], 0.31, 10, 4);
      k.box(C.dark, [0, 0.16, 0.18], [0.09, 0.2, 0.2], [-0.6, 0, 0]);
      k.part('scope', [0, 0.1, 0], 'dome', { osc: ['x', 0.25, 0.4], rate: 1 }, [-0.7, 0, 0]);
      k.cy(C.steelD, [0, 0.22, 0], 0.05, 0.065, 0.42, 8);
      k.cy(GLW[3], [0, 0.43, 0], 0.052, 0.052, 0.02, 8, 0, 2.2);
      k.meta.h = 0.95;
    } else {
      k.cy(C.white, [0, 0.3, 0], 0.1, 0.1, 0.42, 8);
      k.cy(C.gold, [0, 0.08, 0], 0.12, 0.08, 0.06, 8);
      k.cy(C.gold, [0, 0.52, 0], 0.08, 0.12, 0.06, 8);
      for (const s of [-1, 1]) { k.beam([s * 0.1, 0.3, 0], [s * 0.26, 0.3, 0], 0.025, C.light); k.box(C.navy, [s * 0.46, 0.3, 0], [0.38, 0.015, 0.2]); k.box(C.gold, [s * 0.46, 0.3, 0], [0.39, 0.01, 0.01]); }
      k.cy(C.light, [0, 0.66, 0], 0.008, 0.008, 0.22, 4); k.ball(BEAC[4], [0, 0.78, 0], 0.025, 3);
      k.part('ring', [0, 0.3, 0], null, { spin: ['y', 0.8] });
      k.tor(C.white, [0, 0, 0], 0.24, 0.035, HOR, 0, 4, 14);
      lightsRing(k, V, 0.24, 0.03, 8, 0.02, 2.6);
      for (let i = 0; i < 3; i++) k.beam([0, 0, 0], [Math.sin(i * TAU / 3) * 0.22, 0, Math.cos(i * TAU / 3) * 0.22], 0.02, C.light);
      k.part('core', [0, 0.3, 0], null, { pulse: [0.15, 3] });
      k.ball(V, [0, 0, 0], 0.07, 3);
      k.meta.h = 0.85;
    }
  };

  // ---- ROCKET FUEL (coast): chemical plant, oxidizer tower, hydrazine reactor
  B.chem = (k) => {
    plinth(k, 1, 0.46, C.concrete);
    tank(k, [-0.2, 0.06, -0.14], 0.12, 0.34, C.white, C.orange);
    tank(k, [0.02, 0.06, -0.2], 0.1, 0.28, C.oil, C.dark);
    k.cy(C.steel, [0.22, 0.4, 0.08], 0.07, 0.08, 0.68, 8);
    for (let i = 0; i < 3; i++) k.cy(C.orange, [0.22, 0.2 + i * 0.18, 0.08], 0.085, 0.085, 0.03, 8);
    k.beam([-0.2, 0.3, -0.14], [0.22, 0.3, 0.08], 0.035, C.light); k.beam([0.02, 0.2, -0.2], [0.22, 0.2, 0.08], 0.03, C.light);
    k.box(C.light, [-0.16, 0.14, 0.2], [0.24, 0.16, 0.14]);
    k.box('#ffb36a', [-0.16, 0.16, 0.272], [0.18, 0.04, 0.01], 0, 1.6);
    k.cy(C.dark, [0.34, 0.42, -0.24], 0.02, 0.025, 0.7, 5);
    k.part('flame', [0.34, 0.78, -0.24], null, { pulse: [0.22, 15] });
    k.cone('#ff8a2a', [0, 0.08, 0], 0.05, 0.18, 5, 0, 3); k.cone('#fff09a', [0, 0.05, 0], 0.03, 0.1, 5, 0, 4);
    k.meta.h = 0.9;
  };
  B.oxidizer = (k) => {
    plinth(k, 2, 0.46, C.concrete);
    k.cy(C.white, [0, 0.55, 0], 0.11, 0.14, 1.0, 8);
    for (let i = 0; i < 4; i++) k.cy('#bff4ff', [0, 0.2 + i * 0.22, 0], 0.13 - i * 0.006, 0.13 - i * 0.006, 0.03, 8, 0, 1.5);
    k.cy(C.yellow, [0, 1.06, 0], 0.13, 0.11, 0.06, 8);
    beacon(k, 2, [0, 1.14, 0], 0.035);
    k.ball('#9fd8ff', [0.27, 0.3, 0.12], 0.17); for (const [sx, sz] of corners) k.beam([0.27 + sx * 0.12, 0.04, 0.12 + sz * 0.12], [0.27 + sx * 0.08, 0.22, 0.12 + sz * 0.08], 0.025, C.steelD);
    k.cy(C.light, [-0.26, 0.2, 0.16], 0.07, 0.07, 0.3, 8);
    k.beam([0.14, 0.4, 0.06], [0.04, 0.5, 0.02], 0.03, C.steel);
    k.part('vent', [0, 1.1, 0], null, { spin: ['y', 3] });
    for (let i = 0; i < 3; i++) k.box(C.steel, [0, 0.02, 0], [0.2, 0.01, 0.04], [0, i * Math.PI / 3, 0.25]);
    k.meta.h = 1.25; k.fx('steam', [0, 1.12, 0]);
  };
  B.hydrazine = (k) => {
    plinth(k, 4, 0.48);
    for (const [sx, sz] of corners) k.beam([sx * 0.22, 0.05, sz * 0.22], [sx * 0.12, 0.38, sz * 0.12], 0.05, C.steelD);
    k.add(sphG(0.245, 10, 6), C.light, [0, 0.52, 0]);
    k.part('ring', [0, 0.52, 0], null, { spin: ['y', 2.2] });
    k.tor(GLW[3], [0, 0, 0], 0.27, 0.025, HOR, 2.2, 3, 16);
    for (let i = 0; i < 4; i++) { const a = i * TAU / 4; k.box(C.white, [Math.sin(a) * 0.27, 0, Math.cos(a) * 0.27], [0.06, 0.07, 0.06]); }
    k.to('base');
    tank(k, [0.3, 0.06, -0.22], 0.07, 0.3, C.teal, C.dark);
    k.cy(C.steel, [0, 0.8, 0], 0.04, 0.05, 0.1, 6);
    k.beam([0, 0.82, 0], [0.3, 0.4, -0.22], 0.03, C.light);
    k.meta.h = 1.0; k.fx('glint', [0, 0.52, 0.27], GLW[3]);
  };

  // ---- PLASMA (land): heater, pit, crucible  /  PLASMA STORAGE (base): tank, magnetic bottle
  B.plasma1 = (k) => {
    plinth(k, 3, 0.44);
    k.cy(C.dark, [0, 0.12, 0], 0.18, 0.22, 0.14, 8);
    for (let i = 0; i < 5; i++) k.tor(i % 2 ? C.steel : '#d88a4a', [0, 0.26 + i * 0.12, 0], 0.13, 0.035, HOR, 0, 4, 10);
    k.cy(C.steelD, [0, 0.9, 0], 0.15, 0.13, 0.06, 8);
    for (const s of [-1, 1]) { k.box(C.light, [s * 0.32, 0.2, 0.06], [0.12, 0.3, 0.12]); k.box(C.plasma, [s * 0.32, 0.37, 0.06], [0.08, 0.03, 0.08], 0, 2); }
    beacon(k, 3, [0, 0.98, 0], 0.035);
    k.part('core', [0, 0.2, 0], null, { pulse: [0.12, 5] });
    k.cy(C.plasma, [0, 0.33, 0], 0.07, 0.07, 0.66, 8, 0, 2.4);
    k.cy('#fff0fc', [0, 0.33, 0], 0.03, 0.03, 0.66, 6, 0, 3.4);
    k.meta.h = 1.1; k.fx('glint', [0, 0.6, 0], C.plasma);
  };
  B.plasma2 = (k) => {
    plinth(k, 4, 0.5);
    k.tor(C.steelD, [0, 0.1, 0], 0.32, 0.06, HOR, 0, 4, 14);
    k.cy(C.black, [0, 0.08, 0], 0.3, 0.3, 0.02, 14);
    for (let i = 0; i < 4; i++) { const a = (i + 0.5) * TAU / 4, x = Math.sin(a) * 0.4, z = Math.cos(a) * 0.4; k.box(C.light, [x, 0.3, z], [0.08, 0.5, 0.08], [0, a, 0]); k.ball(C.plasma, [x, 0.6, z], 0.05, 2.6); k.beam([x, 0.56, z], [x * 0.3, 0.3, z * 0.3], 0.015, '#ffd0f8', 2); }
    k.part('disk', [0, 0.12, 0], null, { spin: ['y', 3], pulse: [0.05, 4] });
    k.cy(C.plasma, [0, 0, 0], 0.26, 0.26, 0.02, 14, 0, 2.2);
    for (let i = 0; i < 4; i++) k.box('#fff0fc', [0, 0.015, 0], [0.5, 0.01, 0.03], [0, i * Math.PI / 4, 0], 3);
    k.ball('#fff0fc', [0, 0.2, 0], 0.08, 3.2);
    k.meta.h = 0.8; k.fx('glint', [0, 0.3, 0], C.plasma);
  };
  B.plasma3 = (k) => {
    plinth(k, 5, 0.5);
    for (let i = 0; i < 3; i++) { const a = i * TAU / 3; k.beam([Math.sin(a) * 0.34, 0.05, Math.cos(a) * 0.34], [Math.sin(a) * 0.2, 0.42, Math.cos(a) * 0.2], 0.05, C.gold); }
    k.cy(C.gold, [0, 0.42, 0], 0.26, 0.16, 0.14, 10);
    k.cy(C.plasma, [0, 0.49, 0], 0.23, 0.23, 0.01, 10, 0, 2.2);
    k.part('orb', [0, 0.82, 0], null, { move: ['y', 0.04, 1.6], pulse: [0.08, 5] });
    k.ball(C.plasma, [0, 0, 0], 0.13, 2.6); k.ball('#ffffff', [0, 0, 0], 0.07, 3.4);
    k.part('rings', [0, 0.82, 0], null, { spin: ['y', 1.8] });
    k.tor(C.gold, [0, 0, 0], 0.22, 0.018, [0.5, 0, 0], 0, 3, 14);
    k.tor(C.goldD, [0, 0, 0], 0.26, 0.015, [-0.6, 0.4, 0], 0, 3, 14);
    k.meta.h = 1.15; k.fx('glint', [0, 0.82, 0], '#ffffff');
  };
  B.psu1 = (k) => {
    plinth(k, 3, 0.42);
    for (const x of [-0.2, 0.2]) k.box(C.steelD, [x, 0.12, 0], [0.08, 0.16, 0.3]);
    k.cy(C.white, [0, 0.34, 0], 0.17, 0.17, 0.5, 10, AX_X);
    for (const s of [-1, 1]) k.add(hemiG(0.17, 10, 3), C.white, [s * 0.25, 0.34, 0], [0, 0, -s * Math.PI / 2]);
    k.box(C.dark, [0, 0.34, 0.165], [0.36, 0.2, 0.02]);
    k.part('level', [0, 0.25, 0.178], null, { level: 'plasma' });
    k.box(C.plasma, [0, 0.09, 0], [0.32, 0.18, 0.01], 0, 2.4);
    k.meta.h = 0.6;
  };
  B.psu2 = (k) => {
    plinth(k, 4, 0.42);
    k.cy(C.steelD, [0, 0.1, 0], 0.2, 0.22, 0.1, 10); k.cy(C.steelD, [0, 0.8, 0], 0.22, 0.2, 0.1, 10);
    for (let i = 0; i < 3; i++) { const a = i * TAU / 3; k.box(C.light, [Math.sin(a) * 0.19, 0.45, Math.cos(a) * 0.19], [0.03, 0.62, 0.03]); }
    beacon(k, 4, [0, 0.88, 0], 0.035);
    k.part('level', [0, 0.15, 0], null, { level: 'plasma' });
    k.cy(C.plasma, [0, 0.3, 0], 0.09, 0.09, 0.6, 8, 0, 2.4); k.cy('#fff0fc', [0, 0.3, 0], 0.04, 0.04, 0.6, 6, 0, 3.4);
    k.part('rings', [0, 0.45, 0], null, { spin: ['y', 2.4] });
    for (let i = 0; i < 3; i++) k.tor(i === 1 ? GLW[3] : C.white, [0, -0.18 + i * 0.18, 0], 0.16, 0.022, HOR, i === 1 ? 2 : 0, 3, 12);
    k.meta.h = 1.0;
  };

  // ---- METEORITE (orbit satellites): printer, accretion net, crusher, nebula weaver
  B.met = (k, t) => {
    const Q = C.met;
    const wings = (span = 0.3) => { for (const s of [-1, 1]) { k.beam([s * 0.14, 0.25, 0], [s * (0.14 + span * 0.35), 0.25, 0], 0.02, C.light); k.box(C.navy, [s * (0.14 + span * 0.7), 0.25, 0], [span, 0.012, 0.16]); } };
    if (t === 1) {
      k.box(C.gold, [0, 0.25, 0], [0.24, 0.22, 0.22]); k.box(C.white, [0, 0.37, 0], [0.2, 0.04, 0.2]);
      wings(0.3);
      k.ball(Q, [0, 0.06, 0.12], 0.08, 0, [0.3, 0.2, 0]); k.ball('#ffd0ff', [0.02, 0.08, 0.16], 0.03, 2.4);
      k.part('arm', [0.08, 0.2, 0.1], null, { osc: ['y', 0.6, 1.2] });
      k.beam([0, 0, 0], [-0.06, -0.06, 0.08], 0.025, C.light); k.cone(Q, [-0.06, -0.1, 0.08], 0.025, 0.06, 5, [Math.PI, 0, 0], 2.6);
      k.meta.h = 0.5;
    } else if (t === 2) {
      k.cy(C.white, [0, 0.25, 0], 0.08, 0.08, 0.2, 8); k.cy(C.gold, [0, 0.36, 0], 0.09, 0.09, 0.03, 8);
      k.ball('#8a7a9a', [0, 0.25, 0.32], 0.09, 0, [0.4, 0.1, 0.2]); k.ball(Q, [0.04, 0.28, 0.36], 0.04, 2.2);
      k.part('net', [0, 0.25, 0], null, { spin: ['y', 0.7] });
      const pts = []; for (let i = 0; i < 6; i++) { const a = i * TAU / 6; pts.push([Math.sin(a) * 0.4, 0, Math.cos(a) * 0.4]); }
      for (let i = 0; i < 6; i++) { k.beam(pts[i], pts[(i + 1) % 6], 0.02, C.light); k.beam(pts[i], [0, 0, 0], 0.012, '#d9c2ff', 1.6); k.ball(Q, pts[i], 0.03, 2.6); }
      for (let i = 0; i < 6; i++) k.beam(pts[i], pts[(i + 2) % 6], 0.008, '#d9c2ff', 1.4);
      k.meta.h = 0.45;
    } else if (t === 3) {
      k.box(C.steelD, [-0.2, 0.25, 0], [0.18, 0.18, 0.18]); k.box(C.gold, [-0.2, 0.25, 0], [0.19, 0.04, 0.19]);
      for (const z of [-0.06, 0.06]) k.cone(C.dark, [-0.34, 0.25, z], 0.04, 0.08, 6, [0, 0, Math.PI / 2]);
      k.ball('#8a7a9a', [0.14, 0.25, 0], 0.11, 0, [0.4, 0.4, 0]); k.ball(Q, [0.17, 0.29, 0.05], 0.04, 2.4);
      k.part('jawA', [-0.1, 0.33, 0], null, { osc: ['z', 0.22, 2, null], sync: true });
      k.beam([0, 0, 0], [0.32, 0.04, 0], 0.05, C.yellow); k.box(C.dark, [0.32, -0.04, 0], [0.06, 0.1, 0.16]);
      k.part('jawB', [-0.1, 0.17, 0], null, { osc: ['z', -0.22, 2, null], sync: true });
      k.beam([0, 0, 0], [0.32, -0.04, 0], 0.05, C.yellow); k.box(C.dark, [0.32, 0.04, 0], [0.06, 0.1, 0.16]);
      k.meta.h = 0.5; k.fx('sparks', [0.14, 0.25, 0], Q);
    } else {
      k.cy(C.white, [0, 0.25, 0], 0.07, 0.07, 0.3, 8); k.ball(GLW[3], [0, 0.42, 0], 0.03, 3);
      k.part('rings', [0, 0.25, 0], null, { spin: ['y', 0.9] });
      k.tor(C.light, [0, 0, 0], 0.34, 0.025, HOR, 0, 3, 16); k.tor(GLW[3], [0, 0, 0], 0.3, 0.02, [0.9, 0, 0], 2, 3, 16);
      k.part('cloud', [0, 0.25, 0], null, { spin: ['y', -0.5], pulse: [0.1, 1.5] });
      for (let i = 0; i < 9; i++) { const a = i * 2.4, r = 0.1 + (i % 3) * 0.06; k.ball(i % 2 ? Q : '#e0b8ff', [Math.sin(a) * r, ((i % 4) - 1.5) * 0.04, Math.cos(a) * r], 0.04 + (i % 3) * 0.015, 1.8); }
      k.meta.h = 0.55;
    }
  };

  // ---- storage silo (tinted per resource via instance colour on 'bands' and 'roof')
  B.silo = (k) => {
    k.cy(C.steelD, [0, -0.1, 0], 1.12, 1.2, 0.24, 8);
    k.part('body', [0, 0, 0]);
    k.cy('#f4f7fc', [0, 0.5, 0], 1, 1, 1, 8);
    k.part('bands', [0, 0, 0], 'body');
    k.cy('#ffffff', [0, 0.82, 0], 1.04, 1.04, 0.08, 8); k.cy('#ffffff', [0, 0.25, 0], 1.04, 1.04, 0.04, 8);
    k.part('roof', [0, 1, 0]);
    k.cone('#ffffff', [0, 0.25, 0], 1.08, 0.5, 8);
    k.ball('#ffffff', [0, 0.6, 0], 0.18, 2.2);
    k.meta.h = 1.2;
  };

  // ------------------------------------------------------------ templates
  const MACHINE_IDS = BUILDING_ORDER.filter((id) => EARTH_PLACES.includes(BUILDINGS[id].place));
  const SCALE = { engine: 1.0, solar: 1.0, turbine: 1.1, fission: 1.3, dynamo: 1.2, fusion: 1.35, chem: 1.1, oxidizer: 1.1,
    hydrazine: 1.2, plasma1: 1.1, plasma2: 1.2, plasma3: 1.3, psu1: 1.0, psu2: 1.1 };
  function builderOf(id) {
    const b = BUILDINGS[id];
    if (!b) return null;
    if (B[id]) return [id, b.tier || 1];
    if (b.fam === 'meteorite') return ['met', b.tier];
    if (B[b.fam]) return [b.fam, b.tier];
    return null;
  }
  function scaleOf(id) {
    const b = BUILDINGS[id];
    if (!b) return 1;
    if (SCALE[id]) return SCALE[id];
    if (b.place === 'orbit') return 1.45 + 0.1 * b.tier;
    if (b.fam === 'battery') return 0.86 + 0.06 * b.tier;
    return TSCALE[b.tier - 1] || 1;
  }
  const TPLS = {};
  function tplOf(id) {
    if (TPLS[id]) return TPLS[id];
    const k = Kit();
    const bo = id === 'silo' ? ['silo', 1] : builderOf(id);
    B[bo[0]](k, bo[1]);
    const tpl = k.build();
    tpl.scale = id === 'silo' ? 1 : scaleOf(id);
    tpl.idx = {};
    tpl.order.forEach((n, i) => { tpl.idx[n] = i; });
    // v2.1 perf: parts that can move each frame (own anim or an animated ancestor); the others only move with the root
    tpl.dyn = [];
    tpl.order.forEach((n, i) => { tpl.dyn[i] = i > 0 && (id === 'silo' || !!tpl.parts[n].anim || !!tpl.dyn[tpl.parentIdx[i]]); });
    return (TPLS[id] = tpl);
  }
  function capOf(id) {
    const b = BUILDINGS[id];
    if (b.fam === 'battery') return 6;
    if (b.cat === 'power') return 10;
    if (b.fam === 'psu') return 4;
    if (b.fam === 'plasma' || b.fam === 'fuel') return [7, 5, 4][b.tier - 1] || 4;
    if (b.fam === 'meteorite') return [6, 5, 4, 3][b.tier - 1] || 3;
    return [12, 9, 7, 5, 4][b.tier - 1] || 4;
  }

  // ------------------------------------------------------------ instanced batches: one InstancedMesh per (template, part, material, parent)
  const batches = new Map();
  const ORDER = { x: 'ZYX', y: 'XZY', z: 'XYZ' };
  function batchFor(key, tpl, parent, cap) {
    const bk = key + '|' + parent.uuid;
    let b = batches.get(bk);
    if (b) return b;
    b = { key: bk, tpl, parent, cap, recs: [], meshes: [], shown: 0, struct: true, always: key === 'silo', sphere: new THREE.Sphere(new THREE.Vector3(), 1) };
    tpl.order.forEach((name, pi) => {
      for (const { geo, mat } of tpl.parts[name].meshes) {
        const im = new THREE.InstancedMesh(geo, mat, cap);
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        im.setColorAt(0, WHITE);
        im.instanceColor.setUsage(THREE.DynamicDrawUsage);
        im.count = 0;
        im.visible = false;
        // v2.1 perf: conservative parent-local bounding sphere (all instances) so the whole batch is culled when the
        // Earth is off-screen (main pass) - writeBatches keeps it up to date when records come and go
        im.boundingSphere = b.sphere;
        im.frustumCulled = true;
        const glow = mat === MATS.glow;
        im.castShadow = !glow;
        im.receiveShadow = !glow;
        im.userData.machines = key;
        parent.add(im);
        b.meshes.push({ im, pi, glow });
      }
    });
    batches.set(bk, b);
    return b;
  }
  function makeRec(id, tpl, parent, cap) {
    const b = batchFor(id, tpl, parent, cap);
    if (b.recs.length >= b.cap) return null;
    const root = new THREE.Object3D();
    const objs = [root], mats = [new THREE.Matrix4()], anim = [];
    for (let i = 1; i < tpl.order.length; i++) {
      const spec = tpl.parts[tpl.order[i]];
      const o = new THREE.Object3D();
      o.position.fromArray(spec.pivot);
      if (spec.rot) {
        if (spec.anim && spec.anim.spin) o.rotation.order = ORDER[spec.anim.spin[0]];
        o.rotation.set(spec.rot[0], spec.rot[1], spec.rot[2]);
      }
      objs[tpl.parentIdx[i]].add(o);
      objs.push(o);
      mats.push(new THREE.Matrix4());
      if (spec.anim) anim.push({ s: spec.anim, o, p0: o.position.clone(), r0: { x: o.rotation.x, y: o.rotation.y, z: o.rotation.z } });
    }
    parent.add(root);
    const rec = { id, root, objs, mats, anim, batch: b, tpl, a: 0, ph: rand(0, TAU), dim: 1, glowK: 1, fl: 0,
      lastPop: clock, nextFx: clock + rand(0.4, 2.5), ready: false, dead: false, dying: false, tint: null, yaw: 0, pitch: 0, snap: true,
      lodDt: 0, animF: -1, wVis: null, wDim: -1, wGlow: -1, wTint: null };
    b.recs.push(rec);
    b.struct = true;
    return rec;
  }
  function dropRec(rec) {
    rec.dead = true;
    const b = rec.batch, i = b.recs.indexOf(rec);
    if (i >= 0) { b.recs.splice(i, 1); b.struct = true; }
    if (rec.root.parent) rec.root.parent.remove(rec.root);
  }
  /** v2.1 perf: only rewrite (and re-upload) instance slots that changed: root moved/scaled/shown, animated parts of
   *  records animated this frame, colour (dim/glow) moved by > 0.2 %. Unchanged batches upload nothing. */
  let mFrame = 0;
  function mEq(a, b) { const x = a.elements, y = b.elements; for (let i = 0; i < 16; i++) if (x[i] !== y[i]) return false; return true; }
  function writeBatches() {
    for (const b of batches.values()) {
      const recs = b.recs, n = recs.length, meshes = b.meshes;
      if (!n) {
        if (b.shown) { for (const mm of meshes) { mm.im.count = 0; mm.im.visible = false; } b.shown = 0; }
        continue;
      }
      const pIdx = b.tpl.parentIdx, dyn = b.tpl.dyn, full = b.struct || b.always || b.shown !== n;
      for (const mm of meshes) { mm.dm = full; mm.dc = full; }
      let rad = 0;
      for (let j = 0; j < n; j++) {
        const r = recs[j], root = r.root;
        root.updateMatrix();
        const vis = root.visible;
        if (full) { const l = root.position.length(); if (l > rad) rad = l; }
        const rootCh = full || vis !== r.wVis || !mEq(root.matrix, r.mats[0]);
        const animCh = r.animF === mFrame;
        const colCh = full || r.tint !== r.wTint || Math.abs(r.dim - r.wDim) > 0.002 || Math.abs(r.glowK - r.wGlow) > 0.002;
        if (!rootCh && !animCh && !colCh) continue;
        if (rootCh || animCh) {
          r.mats[0].copy(root.matrix);
          for (let i = 1; i < r.objs.length; i++) {
            if (!rootCh && !dyn[i]) continue;
            const o = r.objs[i];
            o.updateMatrix();
            r.mats[i].multiplyMatrices(r.mats[pIdx[i]], o.matrix);
          }
        }
        for (let m = 0; m < meshes.length; m++) {
          const mm = meshes[m];
          if (rootCh || (animCh && dyn[mm.pi])) { mm.im.setMatrixAt(j, vis ? r.mats[mm.pi] : ZERO_M); mm.dm = true; }
          if (colCh) {
            const tint = r.tint && r.tint[mm.pi];
            _col.copy(tint || WHITE).multiplyScalar(mm.glow ? r.glowK : r.dim);
            mm.im.setColorAt(j, _col);
            mm.dc = true;
          }
        }
        r.wVis = vis;
        if (colCh) { r.wDim = r.dim; r.wGlow = r.glowK; r.wTint = r.tint; }
      }
      for (const mm of meshes) {
        if (full) { mm.im.count = n; mm.im.visible = true; }
        if (mm.dm) mm.im.instanceMatrix.needsUpdate = true;
        if (mm.dc) mm.im.instanceColor.needsUpdate = true;
      }
      if (full) { b.sphere.radius = rad + 7; b.struct = false; }
      b.shown = n;
    }
  }

  // ------------------------------------------------------------ state
  const recsBy = {};
  for (const id of MACHINE_IDS) { recsBy[id] = []; M.instances[id] = []; }
  const records = M.records;
  let clock = 0, lastQueued = -1, popT = 0, gen = 0, fxBudget = 0;
  const queue = [];
  const pending = {};
  let hq = null, hqParts = null, padAngle = 0, galleryCam = null, galleryGroup = null;
  const silos = M.silos;
  const sunDir = new THREE.Vector3(1, 0, 0);
  const BIOME = { land: ['#cdb68a', '#5fd65a'], forest: ['#8a6a4a', '#4fc94a'], desert: ['#f0d08a', '#ffe2a0'],
    volcano: ['#5a4a4a', '#ff6a2b'], ocean: ['#dff4ff', '#5fb4ff'], coast: ['#e8dcc0', '#5fb4ff'], orbit: ['#ffffff', '#b98aff'], base: ['#cdb68a', '#ffd84a'] };

  // ------------------------------------------------------------ helpers
  const resColor = (id) => { const b = BUILDINGS[id]; return (RES_INFO[b.res] || RES_INFO.metal).color; };
  function upOf(obj, out = new THREE.Vector3()) { obj.getWorldQuaternion(_qA); return out.set(0, 1, 0).applyQuaternion(_qA); }
  function camNear(wp, d = 45) { return World.camera.position.distanceTo(wp) < d; }
  function seen(wp, r) { return camNear(wp, 55) && (r && r.gallery ? true : World.isFacingCamera(wp, 'earth')); }
  function topOf(r, f = 1, out = new THREE.Vector3()) { return worldPosOf(r.root, _vA.set(0, r.tpl.meta.h * f, 0), out); }
  /** World.spot('earth', place) with a fallback for the older surfaceSpot API */
  function getSpot(place) {
    if (World.spot) return World.spot('earth', place);
    if (place === 'orbit') {
      const n = new THREE.Vector3(rand(-1, 1), rand(-0.6, 0.6), rand(-1, 1)).normalize();
      return { parent: World.earth, pos: n.clone().multiplyScalar((World.earthRadius || 10) * 1.45), normal: n };
    }
    const sp = World.surfaceSpot ? World.surfaceSpot(place === 'ocean' ? 'ocean' : 'land') : null;
    if (sp && !sp.parent) sp.parent = World.earth;
    return sp;
  }
  function freeSpot(spot) { try { if (spot && World.freeSpot) World.freeSpot(spot); } catch (e) { /* ignore */ } }

  // ------------------------------------------------------------ spawning
  function spawn(id, { delay = 0, quick = false, spot = null, spin = null, gallery = false } = {}) {
    const d = BUILDINGS[id];
    if (!d || !builderOf(id)) return null;
    spot = spot || getSpot(d.place);
    if (!spot || !spot.parent) return null;
    const tpl = tplOf(id);
    const rec = makeRec(id, tpl, spot.parent, capOf(id) + 3);
    if (!rec) { if (!gallery) freeSpot(spot); return null; }
    Object.assign(rec, { spot, place: d.place, prodRes: Object.keys(d.prod)[0] || null, gallery });
    rec.root.position.copy(spot.pos);
    alignToNormal(rec.root, spot.normal, spin ?? rand(0, TAU));
    rec.root.userData.machine = id;
    recsBy[id].push(rec);
    M.instances[id].push(rec.root);
    records.push(rec);
    popIn(rec.root, { delay, duration: quick ? 0.7 : 0.95, scale: tpl.scale, onDone: () => { rec.ready = true; } });
    return rec;
  }
  function spawnFx(rec) {
    const wp = worldPosOf(rec.root), wn = upOf(rec.root);
    const [c0, c1] = BIOME[rec.place] || BIOME.land;
    const t = BUILDINGS[rec.id].tier || 1;
    if (rec.place !== 'orbit') {
      FX.burst(wp, wn, { color: c0, count: 16, speed: 3.2, size: 0.11 });
      FX.burst(wp, wn, { color: c1, count: 8, speed: 2.4, size: 0.09, glow: rec.place === 'volcano' });
    }
    FX.ring(wp, wn, { color: t >= 3 ? GLW[t - 1] : c1, radius: 1.3 + t * 0.15, life: 0.55 });
    if (t >= 4) Tweens.after(0.12, () => FX.ring(wp, wn, { color: '#ffffff', radius: 1.0 + t * 0.2, life: 0.5 }));
    FX.sparkle(topOf(rec, 0.7), { color: resColor(rec.id), count: 10 + t * 3 });
  }
  /** over visual cap (or no free spot): bounce an existing machine instead */
  function overflow(id) {
    const ready = recsBy[id].filter((r) => r.ready && !r.dying);
    if (!ready.length) { hqPulse(resColor(id)); return; }
    const r = pick(ready);
    boing(r.root, 0.35, 0.55);
    FX.sparkle(topOf(r, 0.6), { color: resColor(id), count: 12 });
    FX.ring(worldPosOf(r.root), upOf(r.root), { color: resColor(id), radius: 1.1, life: 0.45 });
  }
  function onBuilt(e) {
    if (!recsBy[e.id] || !builderOf(e.id)) return;
    const pend = pending[e.id] || 0;
    const alive = recsBy[e.id].filter((r) => !r.dying && !r.doomed).length;
    if (alive + pend >= capOf(e.id)) { overflow(e.id); return; }
    pending[e.id] = pend + 1;
    const at = Math.max(clock, lastQueued + 0.08);
    lastQueued = at;
    queue.push({ id: e.id, at, gen });
  }
  function processQueue() {
    while (queue.length && queue[0].at <= clock) {
      const q = queue.shift();
      if (q.gen !== gen) continue;
      pending[q.id] = Math.max(0, (pending[q.id] || 0) - 1);
      const rec = spawn(q.id);
      if (rec) spawnFx(rec); else overflow(q.id);
    }
  }
  function unlist(rec) {
    const a = recsBy[rec.id]; let i = a ? a.indexOf(rec) : -1; if (i >= 0) a.splice(i, 1);
    const b = M.instances[rec.id]; i = b ? b.indexOf(rec.root) : -1; if (i >= 0) b.splice(i, 1);
    i = records.indexOf(rec); if (i >= 0) records.splice(i, 1);
  }
  function shrinkOut(rec) {
    if (rec.dying) return;
    rec.dying = true;
    unlist(rec);
    const s0 = rec.root.scale.clone();
    const wp = worldPosOf(rec.root), wn = upOf(rec.root);
    Tweens.add(0.5, (e, k) => {
      const s = k < 0.25 ? 1 + 0.22 * Math.sin((k / 0.25) * Math.PI) : Math.pow(1 - (k - 0.25) / 0.75, 2);
      rec.root.scale.copy(s0).multiplyScalar(Math.max(1e-4, s));
    }, { onDone: () => { dropRec(rec); freeSpot(rec.spot); } });
    Tweens.after(0.3, () => {
      const [c0] = BIOME[rec.place] || BIOME.land;
      FX.burst(wp, wn, { color: c0, count: 12, speed: 2.6, size: 0.1 });
      FX.emit({ pos: wp.clone().addScaledVector(wn, 0.3), dir: wn, cone: 0.6, speed: 0.8, count: 6, life: 1.2, size: 0.1, sizeEnd: 0.24, color: '#9aa0aa', colorEnd: '#e6e9ef', drag: 0.8 });
      FX.ring(wp, wn, { color: '#ffb36a', radius: 1.1, life: 0.45 });
    });
  }
  function onDestroyed({ id, count }) {
    if (!recsBy[id]) return;
    const target = Math.min(capOf(id), count ?? G.count[id]);
    const live = recsBy[id].filter((r) => !r.doomed && !r.dying);
    let excess = live.length + (pending[id] || 0) - target;
    for (let i = queue.length - 1; i >= 0 && excess > 0; i--) {
      if (queue[i].id === id && queue[i].gen === gen) { queue.splice(i, 1); pending[id] = Math.max(0, (pending[id] || 0) - 1); excess--; }
    }
    for (let i = live.length - 1, n = 0; i >= 0 && excess > 0; i--, excess--, n++) {
      const r = live[i];
      r.doomed = true;
      Tweens.after(n * 0.06, () => shrinkOut(r));
    }
  }
  function clearAll() {
    gen++;
    queue.length = 0;
    for (const k in pending) pending[k] = 0;
    for (const r of records) dropRec(r);
    records.length = 0;
    for (const id of MACHINE_IDS) { recsBy[id].length = 0; M.instances[id].length = 0; }
    for (const s of silos) dropRec(s);
    silos.length = 0;
  }

  // ------------------------------------------------------------ HQ (regular meshes) + storage silos (instanced, tinted)
  function instantiate(tpl) {
    const root = new THREE.Group(), objs = [root], parts = { base: root };
    tpl.order.forEach((name, i) => {
      const spec = tpl.parts[name];
      let g = root;
      if (i) { g = new THREE.Group(); g.position.fromArray(spec.pivot); objs[tpl.parentIdx[i]].add(g); objs.push(g); parts[name] = g; }
      for (const { geo, mat } of spec.meshes) {
        const m = new THREE.Mesh(geo, mat);
        m.castShadow = m.receiveShadow = mat !== MATS.glow;
        g.add(m);
      }
    });
    return { root, parts };
  }
  function buildHQ() {
    const q = new THREE.Quaternion().setFromUnitVectors(UP, World.baseSpot.normal.clone().normalize());
    const padLocal = World.padSpot ? World.padSpot.pos.clone().sub(World.baseSpot.pos).applyQuaternion(q.clone().invert()) : new THREE.Vector3(0, 0, 1);
    padAngle = Math.atan2(padLocal.x, padLocal.z);
    const k = Kit();
    k.cy(C.white, [0, 0.31, 0], 0.42, 0.48, 0.5, 6);
    k.cy(C.cyan, [0, 0.43, 0], 0.44, 0.452, 0.09, 6, 0, 1.3);
    k.cy(C.orange, [0, 0.63, 0], 0.3, 0.45, 0.14, 6);
    k.cy(C.dark, [0, 0.73, 0], 0.22, 0.3, 0.06, 6);
    k.cy(C.white, [0, 0.86, 0], 0.16, 0.2, 0.2, 6);
    k.cy(C.cyan, [0, 0.9, 0], 0.165, 0.17, 0.05, 6, 0, 1.6);
    k.cy(C.light, [0, 1.3, 0], 0.025, 0.04, 0.8, 5);
    k.box(C.white, [0, 1.38, 0], [0.34, 0.025, 0.025], [0, 0.4, 0]);
    k.box(C.white, [0, 1.55, 0], [0.22, 0.025, 0.025], [0, -0.4, 0]);
    for (const i of [0, 2, 4]) {
      const phi = (i + 0.5) * TAU / 6;
      k.box(C.dark, [Math.sin(phi) * 0.445, 0.17, Math.cos(phi) * 0.445], [0.2, 0.22, 0.05], [0, phi, 0]);
      k.box(C.yellow, [Math.sin(phi) * 0.45, 0.3, Math.cos(phi) * 0.45], [0.22, 0.03, 0.05], [0, phi, 0]);
    }
    const lx = Math.sin(padAngle) * 0.78, lz = Math.cos(padAngle) * 0.78;
    k.cy('#2f3645', [lx, 0.085, lz], 0.25, 0.25, 0.03, 10);
    k.cy(C.yellow, [lx, 0.088, lz], 0.215, 0.215, 0.034, 10);
    k.cy('#2f3645', [lx, 0.09, lz], 0.18, 0.18, 0.038, 10);
    const tx = Math.cos(padAngle), tz = -Math.sin(padAngle);
    for (const s of [-1, 1]) k.box(C.white, [lx + tx * s * 0.05, 0.112, lz + tz * s * 0.05], [0.028, 0.012, 0.15], [0, padAngle, 0]);
    k.box(C.white, [lx, 0.112, lz], [0.1, 0.012, 0.028], [0, padAngle, 0]);
    for (let i = 0; i < 4; i++) { const a = padAngle + Math.PI / 4 + i * Math.PI / 2; k.ball('#7dffb0', [lx + Math.sin(a) * 0.235, 0.11, lz + Math.cos(a) * 0.235], 0.025, 2.5); }
    k.part('plat', [0, 0, 0]);
    k.cy(C.steelD, [0, -0.22, 0], 1.0, 1.07, 0.56, 10);
    k.cy(C.yellow, [0, 0.045, 0], 1.006, 1.006, 0.03, 10);
    k.cy('#b4bdcc', [0, 0.07, 0], 0.97, 0.97, 0.035, 10);
    k.part('beacon', [0, 1.76, 0]);
    k.ball('#ff3b3b', [0, 0, 0], 0.065, 3.5);
    k.part('radar', [0, 1.02, 0]);
    k.cy(C.light, [0, 0.04, 0], 0.02, 0.02, 0.08, 5);
    k.box(C.white, [0, 0.1, 0], [0.3, 0.05, 0.04]);
    k.box(C.dark, [0.13, 0.1, 0], [0.04, 0.07, 0.06]);
    const built = instantiate(k.build());
    hq = built.root;
    hqParts = built.parts;
    hq.position.copy(World.baseSpot.pos);
    hq.quaternion.copy(q);
    hq.userData.machine = 'hq';
    World.earth.add(hq);
    M.hq = hq;
  }
  function hqPulse(color) {
    if (!hq) return;
    boing(hq, 0.12, 0.45);
    FX.sparkle(worldPosOf(hq, _vA.set(0, 1.0, 0), new THREE.Vector3()), { color, count: 12 });
  }
  function animHQ(dt, t) {
    if (!hqParts) return;
    const ph = t % 1.4;
    hqParts.beacon.scale.setScalar(ph < 0.16 || (ph > 0.3 && ph < 0.42) ? 1.3 : 0.001);
    hqParts.radar.rotation.y += dt * 2.6;
  }

  const SILO_RES = RES.filter((r) => !RES_INFO[r].noStore);
  function siloList() { return SILO_RES.filter((r) => Economy.resVisible(r)); }
  function siloTargets(list) {
    const n = list.length;
    const R = 1.16 + 0.026 * Math.min(n, 18);
    const groups = [];
    let g = null;
    for (const r of list) { const gid = RES_INFO[r].group; if (!g || g.id !== gid) { g = { id: gid, res: [] }; groups.push(g); } g.res.push(r); }
    const gap = 0.6, units = Math.max(1, n - 1 + (groups.length - 1) * gap);
    const step = Math.min(0.42, (TAU * 0.78) / units);
    let a = padAngle + Math.PI - (step * units) / 2;
    const out = {};
    groups.forEach((gr, gi) => {
      if (gi) a += step * gap;
      for (const r of gr.res) { const L = G.store[r] | 0; out[r] = { a, R, h: 0.3 + 0.05 * Math.min(L, 24), rad: 0.115 + 0.004 * Math.min(L, 12) }; a += step; }
    });
    return { out, plat: R + 0.3 };
  }
  function applySilo(s) {
    s.root.position.set(Math.sin(s.a) * s.R, 0.07, Math.cos(s.a) * s.R);
    s.root.rotation.y = s.a;
    s.root.updateMatrix();
    const ib = s.tpl.idx;
    s.objs[ib.body].scale.y = s.h / s.rad;
    s.objs[ib.roof].position.y = s.h / s.rad;
  }
  function makeSilo(r, tg) {
    const tpl = tplOf('silo');
    const s = makeRec('silo', tpl, hq, 24);
    if (!s) return null;
    const c = new THREE.Color(RES_INFO[r].color);
    s.tint = []; s.tint[tpl.idx.bands] = c; s.tint[tpl.idx.roof] = c;
    Object.assign(s, { res: r, a: tg.a, R: tg.R, h: tg.h, rad: tg.rad, ready: true, popping: true });
    applySilo(s);
    silos.push(s);
    return s;
  }
  let siloTween = null;
  function layoutSilos(changed = null, instant = false) {
    if (!hq) return;
    const list = siloList();
    const { out, plat } = siloTargets(list);
    const g0 = gen;
    let fresh = 0;
    for (const r of list) {
      if (silos.some((s) => s.res === r)) continue;
      const s = makeSilo(r, out[r]);
      if (!s) continue;
      const delay = instant ? 0.15 + silos.length * 0.04 : 0.2 + fresh * 0.12;
      fresh++;
      popIn(s.root, { delay, duration: 0.85, scale: s.rad, onDone: () => { s.popping = false; } });
      if (!instant) Tweens.after(delay, () => {
        if (g0 !== gen || s.dead) return;
        const wp = worldPosOf(s.root), hn = upOf(hq);
        FX.burst(wp, hn, { color: '#cdb68a', count: 12, speed: 2.6, size: 0.1 });
        FX.sparkle(worldPosOf(s.root, _vA.set(0, s.h / s.rad, 0), new THREE.Vector3()), { color: RES_INFO[r].color, count: 14 });
      });
    }
    if (siloTween) siloTween.dead = true;
    const from = silos.map((s) => ({ a: s.a, R: s.R, h: s.h, rad: s.rad }));
    const p0 = hqParts.plat.scale.x;
    const go = (e) => {
      silos.forEach((s, i) => {
        const tg = out[s.res];
        if (!tg) return;
        const f = from[i];
        s.a = lerp(f.a, tg.a, e); s.R = lerp(f.R, tg.R, e); s.h = lerp(f.h, tg.h, e);
        const rad = lerp(f.rad, tg.rad, e);
        if (Math.abs(rad - s.rad) > 1e-6) { s.rad = rad; if (s.root.userData.baseScale) s.root.userData.baseScale.setScalar(rad); if (!s.popping) s.root.scale.setScalar(rad); }
        applySilo(s);
      });
      const v = lerp(p0, plat, e);
      hqParts.plat.scale.set(v, 1, v);
    };
    if (instant) go(1);
    else siloTween = Tweens.add(0.85, go, { ease: Ease.outBack });
    if (changed) {
      const s = silos.find((x) => x.res === changed);
      const hw = worldPosOf(hq), hn = upOf(hq);
      if (s) Tweens.after(0.1, () => {
        if (g0 !== gen || s.dead) return;
        boing(s.root, 0.32, 0.6);
        FX.sparkle(worldPosOf(s.root, _vA.set(0, s.h / s.rad + 0.3, 0), new THREE.Vector3()), { color: RES_INFO[changed].color, count: 16 });
        FX.ring(worldPosOf(s.root), hn, { color: RES_INFO[changed].color, radius: 0.9, life: 0.5 });
      });
      boing(hq, 0.1, 0.55);
      FX.ring(hw, hn, { color: '#ffd84a', radius: 3.4, life: 0.85 });
      Tweens.after(0.15, () => FX.ring(hw, hn, { color: '#ffffff', radius: 2.4, life: 0.6 }));
      FX.burst(hw, hn, { color: '#cdb68a', count: 18, speed: 3.4, size: 0.11 });
    }
  }

  // ------------------------------------------------------------ reactions: research / toggle
  function affected(tid) {
    const out = new Set();
    const add = (pred) => { for (const id of MACHINE_IDS) if (pred(BUILDINGS[id])) out.add(id); };
    add((b) => b.unlock === 'tech:' + tid);
    switch (tid) {
      case 'tooling': add((b) => b.tier === 1 && b.cat === 'earth'); break;
      case 'machines2': add((b) => b.cat === 'earth' && b.tier <= 2); break;
      case 'turbo': out.add('engine'); break;
      case 'thinfilm': out.add('solar'); break;
      case 'effRes': add((b) => b.cat === 'earth' || b.cat === 'industry'); break;
      case 'effSci': add((b) => b.fam === 'lab'); break;
      case 'effEnergy': add((b) => !!(b.use && b.use.energy)); break;
      case 'effBattery': add((b) => b.fam === 'battery'); break;
    }
    return [...out];
  }
  function flash(list, color = null) {
    for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
    const g0 = gen;
    let fxLeft = 16;
    list.slice(0, 60).forEach((r, i) => {
      Tweens.after(i * 0.025, () => {
        if (g0 !== gen || r.dead || r.dying) return;
        boing(r.root, 0.3, 0.55);
        r.glowK = 2.2;
        if (fxLeft > 0) {
          const wp = topOf(r, 0.7);
          if (seen(wp, r)) {
            fxLeft--;
            FX.sparkle(wp, { color: color || resColor(r.id), count: 10 });
            FX.ring(worldPosOf(r.root), upOf(r.root), { color: color || resColor(r.id), radius: 1.0, life: 0.5 });
          }
        }
      });
    });
  }
  function onResearch({ id }) {
    const ids = affected(id);
    const list = [];
    for (const x of ids) for (const r of recsBy[x] || []) if (r.ready) list.push(r);
    if (list.length) flash(list);
    hqPulse(RES_INFO.science.color);
  }
  function onToggled(e) {
    const list = records.filter((r) => r.ready && (e.id ? r.id === e.id : BUILDINGS[r.id].fam === e.fam));
    let fx = 10;
    list.slice(0, 40).forEach((r, i) => Tweens.after(i * 0.02, () => {
      if (r.dead || r.dying) return;
      boing(r.root, e.off ? 0.18 : 0.3, 0.5);
      if (fx-- <= 0) return;
      const wp = topOf(r, 0.6);
      if (!seen(wp, r)) return;
      if (e.off) FX.emit({ pos: wp, count: 5, speed: 0.6, life: 0.9, size: 0.08, sizeEnd: 0.18, color: '#6a6f7a', colorEnd: '#b8bcc6', drag: 1 });
      else FX.sparkle(wp, { color: resColor(r.id), count: 10 });
    }));
  }

  // ------------------------------------------------------------ animation LOD helpers (v2.1)
  const _lp = new THREE.Vector3(), _ls = new THREE.Sphere(new THREE.Vector3(), 4);
  /** could this record be on screen? (in the camera frustum and not behind the Earth's horizon; generous margins) */
  function recSeen(r, camP, fr, earthR) {
    const par = r.root.parent;
    if (!par) return false;
    _lp.copy(r.root.position).applyMatrix4(par.matrixWorld);
    if (fr) { _ls.center.copy(_lp); if (!fr.intersectsSphere(_ls)) return false; }
    const nx = _lp.x - earthC.x, ny = _lp.y - earthC.y, nz = _lp.z - earthC.z;
    const vx = camP.x - _lp.x, vy = camP.y - _lp.y, vz = camP.z - _lp.z;
    const d2 = nx * nx + ny * ny + nz * nz, v2 = vx * vx + vy * vy + vz * vz;
    const dot = nx * vx + ny * vy + nz * vz;
    if (dot >= 0) return true;
    // horizon test against a sphere 15 % smaller than the Earth (tall towers near the limb still count as visible)
    const rk = earthR * 0.85, k = 1 - (rk * rk) / Math.max(d2, 1e-6);
    return dot * dot < k * d2 * v2;
  }

  // ------------------------------------------------------------ idle animation (declared per part) + FX
  function wave(x, shape) {
    if (shape === 'drop') { const u = ((x / TAU) % 1 + 1) % 1; return u < 0.8 ? -1 + 2 * (u / 0.8) : 1 - 2 * ((u - 0.8) / 0.2); }
    if (shape === 'chop') { const u = ((x / TAU) % 1 + 1) % 1; return u < 0.75 ? -1 + 2 * Ease.inOutSine(u / 0.75) : 1 - 2 * Ease.inQuad((u - 0.75) / 0.25); }
    return Math.sin(x);
  }
  function levelOf(res) { const c = G.cap[res]; return c > 0 && isFinite(c) ? clamp((G.res[res] || 0) / c, 0, 1) : 0; }
  function animate(r, dt, sp) {
    const A = r.anim;
    for (let i = 0; i < A.length; i++) {
      const P = A[i], s = P.s, o = P.o;
      const a = r.a * (s.rate || 1) + (s.off || 0) + (s.sync ? 0 : r.ph);
      if (s.spin) o.rotation[s.spin[0]] += s.spin[1] * dt * sp;
      if (s.osc) o.rotation[s.osc[0]] = P.r0[s.osc[0]] + s.osc[1] * wave(a * s.osc[2], s.osc[3]);
      if (s.move) o.position[s.move[0]] = P.p0[s.move[0]] + s.move[1] * wave(a * s.move[2], s.move[3]);
      if (s.pulse) { const v = 1 + s.pulse[0] * Math.sin(a * s.pulse[1]); o.scale.set(v, v, v); }
      if (s.level) { const f = levelOf(s.level); o.scale.y = Math.max(0.04, f) * (1 + 0.04 * Math.sin(clock * 3 + r.ph)); }
      if (s.track) track(r, P, dt);
    }
  }
  function track(r, P, dt) {
    if (P.s.track === 'yaw') {
      r.root.parent.getWorldQuaternion(_qA);
      _qA.multiply(r.root.quaternion).invert();
      const s = _vB.copy(sunDir).applyQuaternion(_qA);
      let pitchT = 0, yawT = r.yaw;
      if (s.y > -0.03) {
        pitchT = Math.min(Math.acos(clamp(s.y, -1, 1)), 1.25);
        if (Math.hypot(s.x, s.z) > 0.03) yawT = Math.atan2(s.x, s.z);
      }
      if (r.snap) { r.yaw = yawT; r.pitch = pitchT; r.snap = false; }
      else {
        const d = Math.atan2(Math.sin(yawT - r.yaw), Math.cos(yawT - r.yaw));
        r.yaw += d * (1 - Math.exp(-2.5 * dt));
        r.pitch = damp(r.pitch, pitchT, 2.5, dt);
      }
      P.o.rotation.y = r.yaw;
    } else P.o.rotation.x = r.pitch;
  }
  const _fxP = new THREE.Vector3(), _fxN = new THREE.Vector3();
  function emitFx(r, sp) {
    const list = r.tpl.meta.fx;
    let next = 99;
    for (const f of list) {
      const wp = worldPosOf(r.root, f.p, _fxP);
      if (!seen(wp, r)) { next = Math.min(next, rand(1, 2)); continue; }
      const n = upOf(r.root, _fxN);
      const pos = wp.clone();
      switch (f.kind) {
        case 'smoke':
          FX.emit({ pos, dir: n, cone: 0.25, speed: 0.5, count: 2, life: 1.5, size: 0.05, sizeEnd: 0.16, color: '#7d838e', colorEnd: '#e6e9ef', drag: 0.45, spread: 0.03 });
          next = Math.min(next, rand(0.45, 1.0) / sp); break;
        case 'steam':
          FX.emit({ pos, dir: n, cone: 0.3, speed: 0.7, count: 2, life: 1.6, size: 0.06, sizeEnd: 0.2, color: '#e9eef5', colorEnd: '#ffffff', drag: 0.5, spread: 0.05 });
          next = Math.min(next, rand(0.55, 1.1) / sp); break;
        case 'sparks':
          FX.emit({ pos, dir: n, cone: 0.9, speed: 2.2, count: 5, life: 0.42, size: 0.04, color: f.color || '#ffe08a', colorEnd: '#ff5a1f', glow: true, drag: 2.5, gravityCenter: earthC, gravityStrength: 8 });
          next = Math.min(next, rand(1.0, 2.6) / sp); break;
        case 'drip':
          FX.emit({ pos, dir: n, cone: 1.2, speed: 0.35, count: 2, life: 0.8, size: 0.045, sizeEnd: 0.02, color: f.color || C.lava, colorEnd: '#ff2a00', glow: f.color !== C.soot, drag: 0.5, gravityCenter: earthC, gravityStrength: 5 });
          next = Math.min(next, rand(0.6, 1.5) / sp); break;
        default:
          FX.sparkle(pos, { color: f.color || '#ffffff', count: 4, speed: 0.6, size: 0.06, life: 0.5 });
          next = Math.min(next, rand(2, 5) / sp);
      }
    }
    fxBudget--;
    r.nextFx = clock + (next === 99 ? 2 : next);
  }

  // ------------------------------------------------------------ popups (global scheduler, <= ~3/s)
  function tryPopup() {
    if (typeof HUD === 'undefined' || !HUD.popup || !records.length || World.mode === 'galaxy') return;
    if (!GALLERY && World.camera.position.distanceTo(earthC) > 80) return;
    for (let tries = 0; tries < 8; tries++) {
      const r = records[Math.floor(Math.random() * records.length)];
      if (!r || !r.ready || r.dead || r.dying || !r.prodRes) continue;
      const wp = topOf(r, 1);
      if (!r.gallery && !World.isFacingCamera(wp, 'earth')) continue;
      _vB.copy(wp).project(World.camera);
      if (Math.abs(_vB.x) > 0.92 || Math.abs(_vB.y) > 0.9 || _vB.z > 1) continue;
      const res = r.prodRes;
      const per = Economy.unitProd(r.id)[res] || 0;
      const secs = Math.min(10, clock - r.lastPop);
      r.lastPop = clock;
      const amt = per * secs;
      if (!(amt > 0.0001) || !Economy.isActive(r.id)) continue;
      HUD.popup({ obj: r.root, offset: new THREE.Vector3(0, r.tpl.meta.h, 0), text: '+' + fmt(amt) + ' ' + RES_INFO[res].name, color: RES_INFO[res].color, icon: res });
      return;
    }
  }

  // ------------------------------------------------------------ debug gallery (?mgallery=1..4): families x tiers in rows
  const GROWS = [
    FAMILIES.metal.tiers, FAMILIES.gems.tiers, FAMILIES.wood.tiers, FAMILIES.charcoal.tiers,
    FAMILIES.oil.tiers, FAMILIES.silicon.tiers, FAMILIES.uranium.tiers, FAMILIES.lava.tiers,
    ['engine', 'solar', 'turbine', 'fission', 'dynamo', 'fusion'], FAMILIES.battery.tiers, FAMILIES.lab.tiers,
    ['chem', 'oxidizer', 'hydrazine', 'plasma1', 'plasma2', 'plasma3'], ['psu1', 'psu2', 'met1', 'met2', 'met3', 'met4'],
  ];
  function buildGallery(page) {
    const rows = GROWS.slice((page - 1) * 4, page * 4);
    if (!rows.length) return;
    if (!galleryGroup) {
      galleryGroup = new THREE.Group();
      galleryGroup.position.set(0, 0, 70);
      const floor = new THREE.Mesh(new THREE.BoxGeometry(13, 0.4, 9.5), flatMat('#3d5f94'));
      floor.position.y = -0.21; floor.receiveShadow = true;
      galleryGroup.add(floor);
      const key = new THREE.DirectionalLight('#ffffff', 1.5);
      key.position.set(-4, 9, -7);
      key.target.position.set(0, 0, 0);
      galleryGroup.add(key, key.target);
      World.scene.add(galleryGroup);
    }
    rows.forEach((ids, ri) => ids.forEach((id, ci) => {
      const ocean = BUILDINGS[id].place === 'ocean';
      const x = -(ci - (ids.length - 1) / 2) * 1.75, z = (ri - (rows.length - 1) / 2) * 2.0;
      spawn(id, { spot: { parent: galleryGroup, pos: new THREE.Vector3(x, ocean ? 0.12 : 0, z), normal: UP.clone() }, spin: Math.PI + 0.35, quick: true, delay: 0.05 + (ri * 6 + ci) * 0.02, gallery: true });
    }));
    const c = galleryGroup.position;
    galleryCam = { target: c.clone().add(new THREE.Vector3(-0.9, 0.1, 0.5)), pos: c.clone().add(new THREE.Vector3(-0.9, 6.4, -7.9)) };
    if ('spin' in World) World.spin = false;
  }

  // ------------------------------------------------------------ load / rebuild
  function rebuild() {
    clearAll();
    if (hq) { layoutSilos(null, true); popIn(hq, { duration: 0.8 }); }
    if (GALLERY) { buildGallery(GALLERY); return; }
    const ids = MACHINE_IDS.filter((id) => builderOf(id));
    const counts = ids.map((id) => Math.min(G.count[id] | 0, capOf(id)));
    const N = counts.reduce((a, b) => a + b, 0);
    const step = N ? Math.min(0.025, 1.1 / N) : 0;
    let i = 0;
    for (let k = 0, more = true; more; k++) {
      more = false;
      ids.forEach((id, j) => {
        if (k >= counts[j]) return;
        more = true;
        spawn(id, { delay: 0.1 + i * step, quick: true });
        i++;
      });
    }
  }

  // ------------------------------------------------------------ debug stats (?mstat=1 logs after boot)
  M.stats = () => {
    let meshes = 0, shadow = 0;
    for (const b of batches.values()) if (b.recs.length) for (const mm of b.meshes) { meshes++; if (mm.im.castShadow) shadow++; }
    return { models: records.length, silos: silos.length, batches: batches.size, meshes, shadowMeshes: shadow };
  };
  function logStats() {
    const r = World.renderer, info = r && r.info;
    let calls = -1, tris = -1;
    if (info) {
      const ar = info.autoReset;
      info.autoReset = false; info.reset();
      World.render();
      calls = info.render.calls; tris = info.render.triangles;
      info.autoReset = ar;
    }
    console.log('[mstat] ' + JSON.stringify(Object.assign(M.stats(), { calls, tris })));
  }


  // ------------------------------------------------------------ debug self-test (?mtest=<sim second>): exercises every event, logs [mtest]
  function selfTest(at) {
    let pops = 0, lastText = '';
    Tweens.after(at, () => {
      if (typeof HUD !== 'undefined' && HUD.popup) { const orig = HUD.popup; HUD.popup = function (o) { pops++; lastText = o.text; return orig.call(HUD, o); }; }
      const fill = () => { Economy.recompute(); for (const r of RES) G.res[r] = G.cap[r] === Infinity ? 1e9 : G.cap[r]; };
      G.tech.decom = 1;
      fill();
      const n0 = records.length, s0 = silos.length;
      const bought = {};
      for (const id of ['metal1', 'gems2', 'wood1', 'engine', 'lab1', 'solar', 'battery1']) { fill(); bought[id] = Economy.buyMany(id, 3); }
      fill(); const st = Economy.upgradeStorage('metal');
      fill(); const tech = TECH_ORDER.find((t) => !G.tech[t] && Economy.techVisible(t));
      if (tech) Economy.research(tech);
      Economy.gather('metal');
      Economy.toggle('engine');
      const m1 = recsBy.metal1.length;
      Tweens.after(1.0, () => {
        const before = recsBy.metal1.length;
        const k = Economy.destroy('metal1', 4);
        Tweens.after(1.2, () => {
          console.log('[mtest] ' + JSON.stringify({ n0, n1: records.length, s0, s1: silos.length, bought, storage: st, tech, metal1: [m1, before, recsBy.metal1.length, G.count.metal1, k],
            engineOff: !Economy.isActive('engine'), engineDim: recsBy.engine[0] ? +recsBy.engine[0].dim.toFixed(2) : null, pops, lastText, queue: queue.length, errs: (window.__errs || []).length }));
        });
      });
    });
  }

  // ------------------------------------------------------------ public
  M.init = () => {
    if (QS.has('mtest')) selfTest(parseFloat(QS.get('mtest')) || 1);
    buildHQ();
    Bus.on('built', onBuilt);
    Bus.on('destroyed', onDestroyed);
    Bus.on('toggled', onToggled);
    Bus.on('storage', ({ res }) => layoutSilos(res, false));
    Bus.on('research', onResearch);
    Bus.on('gather', ({ res }) => hqPulse((RES_INFO[res] || RES_INFO.metal).color));
    Bus.on('convert', ({ res }) => hqPulse((RES_INFO[res] || RES_INFO.metal).color));
    Bus.on('unlock', (e) => { if (e.kind === 'resource' && hq && SILO_RES.includes(e.id)) layoutSilos(e.id, false); });
    Bus.on('load', rebuild);
    if (QS.has('mstat')) Bus.on('ready', logStats);
  };
  M.count = () => records.length;
  M.update = (dt, t) => {
    clock += dt;
    processQueue();
    if (World.mode === 'galaxy') return;
    worldPosOf(World.earth, null, earthC);
    if (World.sun) sunDir.copy(worldPosOf(World.sun)).sub(earthC).normalize();
    else if (World.sunDirection) sunDir.copy(World.sunDirection);
    fxBudget = 3;
    mFrame++;
    // v2.1 animation LOD (all quality levels): records behind the Earth, off-screen, or when the whole Earth is under
    // ~20 px tall (a machine < 2 px) animate at 1/8 rate with the accumulated dt - nothing visible changes.
    const camP = World.camera.position;
    const allFar = World.earthVisible === false || (World.earthPx !== undefined && World.earthPx < 20);
    const fr = World.frustum || null, earthR = World.earthRadius || 10;
    const slot = mFrame & 7;
    for (let i = 0; i < records.length; i++) {
      const r = records[i];
      const on = Economy.isActive(r.id);
      const eff = G.eff[r.id] ?? 1;
      const sp = on ? (eff < 0.999 ? Math.max(0.15, eff) : 1) : 0;
      r.dim = damp(r.dim, on ? 1 : 0.4, 6, dt);
      if (!on) r.glowK = damp(r.glowK, 0.05, 8, dt);
      else if (eff < 0.999) { r.fl -= dt; if (r.fl <= 0) { r.fl = rand(0.04, 0.22); r.glowK = Math.random() < 0.35 ? 0.08 : 0.45 + 0.55 * eff; } }
      else r.glowK = damp(r.glowK, 1, 5, dt);
      r.a += dt * sp;
      if (r.anim.length) {
        r.lodDt += dt;
        if (GALLERY || r.gallery || ((i & 7) === slot) || (!allFar && recSeen(r, camP, fr, earthR))) {
          animate(r, r.lodDt, sp);
          r.lodDt = 0;
          r.animF = mFrame;
        }
      }
      if (sp > 0 && r.ready && fxBudget > 0 && clock >= r.nextFx && r.tpl.meta.fx.length) emitFx(r, sp);
    }
    animHQ(dt, clock);
    writeBatches();
    popT += dt;
    if (popT >= 0.34) { popT = 0; tryPopup(); }
    if (galleryCam) {
      World.controls.minDistance = 0.5;
      World.controls.target.copy(galleryCam.target);
      World.camera.position.copy(galleryCam.pos);
      World.camera.lookAt(galleryCam.target);
    }
  };
  M.spawn = spawn;
  M.tplOf = tplOf;
  return M;
})();

// ===== 25_space (part) =====
// =====================================================================
// ORBITAL FOUNDRY v2 - 25_space.js  (owner: space builder)
// Launch pad + piece-by-piece rocket, launch cinematic to ANY destination (arcing transfer re-aimed at the
// moving body, landing burn / orbit insertion, flag or beacon), off-world machine families (tiers I-V) on
// their bodies, Relic Station Monuments, Helios Command modules + Matter Synthesizer beam, Dyson segments /
// rings / swarms / spheres around the Sun, and the HUD tabs 'solar', 'helios', 'monuments'.
// Top-level name: Space only.
// Debug params: ?autolaunch=<place>  (on load: top up a rocket + fuel and explore <place>, re-exploring it if needed)
//               ?spview=pad|rocket|<body>  (lock the camera on the pad / flying rocket / a body, for screenshots)
//               ?spmon=1|2           (force every monument to scaffold / complete state on load)
//               ?sptest=1            (scripted live events via the real Economy: rocket, segments, ring/swarm/sphere, EMC, Helios, monument, machines)
//               ?spinfo              (writes draw calls + Space object counts into #testout)
// =====================================================================
const Space = (() => {
  const V3 = THREE.Vector3, Q = THREE.Quaternion;
  const _a = new V3(), _b = new V3(), _c = new V3(), _d = new V3(), _e = new V3(), _ev = new V3(), _rd = new V3();
  const _q1 = new Q(), _q2 = new Q(), _m4 = new THREE.Matrix4(), _eu = new THREE.Euler(), _s3 = new V3(), _p3 = new V3();
  const ZAXIS = new V3(0, 0, 1);

  // ---- pad layout (pad-local units; Earth radius 10)
  const TOP = 0.2, ROOT_Y = 0.42, TX = 0.98, TOWER_H = 3.85;
  const OFFS = [0, 1.1, 1.9, 2.6], HGT = [1.1, 0.8, 0.7, 1.12];
  const FLAME = [{ y: -0.2, r: 0.3, len: 1.9 }, { y: -0.16, r: 0.19, len: 1.3 }, { y: -0.15, r: 0.17, len: 1.15 }];
  const FOOT = 0.175;
  // launch timeline (sim seconds after 'launch')
  const T_IGN = 2.0, T_LIFT = 3.0, T_SEP1 = 5.2, T_XFER = 6.8, T_HOVER = 11.3, T_TOUCH = 12.8, T_DONE = 13.6;
  const CD_TIMES = [0.1, 0.72, 1.34];
  const ORBIT_PLACES = { jupiter: 1, saturn: 1, uranus: 1, neptune: 1, helios: 1 };
  const LAND_KIND = { asteroids: 'rock', kuiper: 'rock', station: 'dock' };
  // tier look
  const TIER_ACC = ['#dfe4ec', '#ffc22e', '#49f2ff', '#ff4fd8', '#ffcf3a'];
  const TIER_GLOW = ['#ffe9a8', '#ffd24a', '#49f2ff', '#ff4fd8', '#fff6dc'];
  const TIER_S = [0.72, 0.84, 0.97, 1.1, 1.27];
  const CAPS = [6, 5, 4, 3, 3];

  // ---- vertex-colour palette (one merged mesh per material class => few draw calls)
  const PAL = {
    concrete: '#a7adb7', concreteDk: '#7c828d', trench: '#1d2026', hazY: '#ffcc29', hazK: '#26282e',
    tower: '#e4473a', towerDk: '#9c2e26', yellow: '#ffc22e', white: '#f5f4ef', orange: '#ff7426', dark: '#2a2e37',
    capsule: '#e7ebf2', shield: '#3b3742', red: '#ff4a3d', grey: '#5c6370', body: '#ffb02e',
  };
  const METAL = { steel: '#c4cad3', bell: '#565a66', gold: '#f2b23a', goldDk: '#b9802a', chrome: '#dfe6ee' };
  const GLOW = {
    bulb: ['#fff1c4', 3], beacon: ['#ff3b30', 3.2], window: ['#8fe6ff', 1.8], core: ['#49f2ff', 2.8], rim: ['#ffcf5a', 2.4],
  };

  let M = null;
  let gen = 0;
  let pad = null, padParts = null, rocketRoot = null, pieces = [null, null, null, null];
  let flame = null, flameLight = null;
  let F = null;
  const debris = [];
  const arm = { a: 0.9, ta: 0.9, y: ROOT_Y + 0.6, ty: ROOT_Y + 0.6 };
  const P = { N: new V3(0, 1, 0), T1: new V3(1, 0, 0), T2: new V3(0, 0, 1), top: new V3(), q: new Q() };
  let ventT = 0, flatRingGeo = null;

  // ------------------------------------------------------------ small helpers
  const Box = (x, y, z) => new THREE.BoxGeometry(x, y, z);
  const Cyl = (rt, rb, h, s = 8, open = false) => new THREE.CylinderGeometry(rt, rb, h, s, 1, open);
  const Cone = (r, h, s = 8, open = false) => new THREE.ConeGeometry(r, h, s, 1, open);
  const Ico = (r, d = 0) => new THREE.IcosahedronGeometry(r, d);
  const Oct = (r) => new THREE.OctahedronGeometry(r, 0);
  const Tor = (r, t, rs = 4, ts = 12) => new THREE.TorusGeometry(r, t, rs, ts);
  const Hemi = (r, ws = 8, hs = 3) => new THREE.SphereGeometry(r, ws, hs, 0, TAU, 0, Math.PI / 2);
  const smooth = (a, b, x) => { const k = clamp((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
  const shake = (s, d) => { if (World.shake) World.shake(s, d); };
  const follow = (o) => { if (World.follow) World.follow(o); };
  function popup(o) { if (typeof HUD !== 'undefined' && HUD && HUD.popup) HUD.popup(o); }
  function toWorld(obj, v) { obj.updateWorldMatrix(true, false); return v.applyMatrix4(obj.matrixWorld); }
  function randUnit(out) {
    const u = Math.random() * 2 - 1, th = Math.random() * TAU, s = Math.sqrt(1 - u * u);
    return out.set(s * Math.cos(th), u, s * Math.sin(th));
  }
  function disposeGeo(obj) { obj.traverse((o) => { if (o.isMesh && o.geometry && !o.userData.shared) o.geometry.dispose(); }); }
  function rate(f, key, perSec, dt) {
    const v = (f.acc[key] || 0) + perSec * dt;
    const n = Math.floor(v);
    f.acc[key] = v - n;
    return n;
  }
  function body(name) { return World.bodies ? World.bodies[name] : null; }
  function bodyR(name) { return (World.bodyRadius && World.bodyRadius[name]) || (name === 'sun' ? 12 : name === 'moon' ? 2.6 : 3); }
  /** FX.emit whose particles also inherit `base` velocity (moving bodies / rocket) */
  function emitV(o, base) {
    const n = o.count ?? 10, sp = o.speed ?? 2, cone = o.cone ?? 1, j = o.speedJitter ?? 0.4;
    for (let i = 0; i < n; i++) {
      randUnit(_rd);
      _ev.copy(o.dir || randUnit(_ev)).normalize().addScaledVector(_rd, cone).normalize()
        .multiplyScalar(sp * (1 + (Math.random() * 2 - 1) * j));
      if (base) _ev.add(base);
      FX.emit(Object.assign({}, o, { dir: _ev, speed: _ev.length(), cone: 0, speedJitter: 0, count: 1 }));
    }
  }
  /** expanding shock ring parented to a (moving) object */
  function localRing(parent, pos, nrm, { color = '#ffffff', radius = 1.5, life = 0.7, opacity = 0.9 } = {}) {
    if (!flatRingGeo) flatRingGeo = new THREE.RingGeometry(0.8, 1, 36);
    const m = new THREE.Mesh(flatRingGeo, new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(1.4), transparent: true, opacity, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    m.position.copy(pos).addScaledVector(nrm, 0.03);
    m.quaternion.setFromUnitVectors(ZAXIS, nrm);
    m.scale.setScalar(0.05);
    m.renderOrder = 5;
    parent.add(m);
    Tweens.add(life, (e, k) => { m.scale.setScalar(Math.max(0.05, Ease.outCubic(k) * radius)); m.material.opacity = opacity * (1 - k); },
      { onDone: () => { m.removeFromParent(); m.material.dispose(); } });
  }
  /** world-space juice at an object's local point: burst + ring + sparkle */
  function juice(obj, { color = '#ffd36b', dust = '#d9d2c2', size = 1, count = 18 } = {}) {
    const wp = worldPosOf(obj, null, new V3());
    const n = _b.set(0, 1, 0).applyQuaternion(obj.getWorldQuaternion(_q1)).clone();
    FX.burst(wp, n, { color: dust, count, speed: 2.4 * size, size: 0.09 * size, life: 0.9, gravityCenter: wp.clone().addScaledVector(n, -4 * size) });
    FX.ring(wp, n, { color, radius: 1.6 * size, life: 0.7 });
    FX.sparkle(wp.clone().addScaledVector(n, 0.4 * size), { color, count: Math.round(count * 0.8), speed: 1.8 * size, size: 0.07 * size });
  }

  // ------------------------------------------------------------ vertex-colour kit (merge everything per material class)
  const _col = new THREE.Color();
  function xf(geo, t = {}) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    g.clearGroups();
    const r = t.r || [0, 0, 0], p = t.p || [0, 0, 0], s = t.s || [1, 1, 1];
    _m4.compose(_p3.set(p[0], p[1], p[2]), _q1.setFromEuler(_eu.set(r[0], r[1], r[2], r[3] || 'XYZ')), _s3.set(s[0], s[1], s[2]));
    g.applyMatrix4(_m4);
    if (t.m) g.applyMatrix4(t.m);
    return g;
  }
  function paint(g, color, mul = 1) {
    _col.set(color).multiplyScalar(mul);
    const n = g.getAttribute('position').count, arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = _col.r; arr[i * 3 + 1] = _col.g; arr[i * 3 + 2] = _col.b; }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return g;
  }
  function mergeList(list) { return list.length === 1 ? list[0] : BufferGeometryUtils.mergeGeometries(list, false); }
  /** K(): add(geo, key|#hex, t) -> lit / metal / glow buckets; build(group) -> <= 3 meshes. clipY skips parts above. */
  function K() {
    const L = [], Mt = [], Gl = [];
    const api = {
      clipY: null,
      _keep(g) {
        if (api.clipY == null) return true;
        g.computeBoundingBox();
        return g.boundingBox.min.y < api.clipY;
      },
      add(geo, key, t) {
        const g = xf(geo, t);
        if (!api._keep(g)) return api;
        if (GLOW[key]) Gl.push(paint(g, GLOW[key][0], GLOW[key][1]));
        else if (METAL[key]) Mt.push(paint(g, METAL[key]));
        else L.push(paint(g, PAL[key] || key));
        return api;
      },
      metal(geo, hex, t) { const g = xf(geo, t); if (api._keep(g)) Mt.push(paint(g, hex)); return api; },
      glow(geo, hex, t, mul = 2.2) { const g = xf(geo, t); if (api._keep(g)) Gl.push(paint(g, hex, mul)); return api; },
      get empty() { return !L.length && !Mt.length && !Gl.length; },
      build(group = new THREE.Group(), glowMat = null) {
        if (L.length) group.add(mkMesh(mergeList(L), M.vc));
        if (Mt.length) group.add(mkMesh(mergeList(Mt), M.vcMetal));
        if (Gl.length) { const m = new THREE.Mesh(mergeList(Gl), glowMat || M.vcGlow); m.name = 'glow'; group.add(m); }
        return group;
      },
    };
    return api;
  }
  /** mark a template's meshes as shared (clones must never dispose them) */
  function markShared(g) { g.traverse((o) => { if (o.isMesh) o.userData.shared = true; }); return g; }

  function makeMats() {
    return {
      vc: new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.72, metalness: 0.06 }),
      vcMetal: new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.36, metalness: 0.5,
        emissive: new THREE.Color('#2a1c08'), emissiveIntensity: 0.6 }),
      vcGlow: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
      flameOut: glowMat('#ff8a2a', 2.2, { additive: true }), flameIn: glowMat('#fff2c4', 3.4, { additive: true }),
    };
  }

  // ------------------------------------------------------------ launchpad
  function lattice(k, key, x, y0, z, h, w, levels) {
    const seg = h / levels, hw = w / 2, dl = Math.hypot(w, seg), da = Math.atan2(seg, w);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.add(Box(0.06, h, 0.06), key, { p: [x + sx * hw, y0 + h / 2, z + sz * hw] });
    for (let i = 0; i <= levels; i++) {
      const y = y0 + i * seg;
      k.add(Box(w, 0.035, 0.035), key, { p: [x, y, z + hw] }).add(Box(w, 0.035, 0.035), key, { p: [x, y, z - hw] });
      k.add(Box(0.035, 0.035, w), key, { p: [x + hw, y, z] }).add(Box(0.035, 0.035, w), key, { p: [x - hw, y, z] });
      if (i === levels) break;
      const yc = y + seg / 2, s = i % 2 ? 1 : -1;
      k.add(Box(dl, 0.03, 0.03), key, { p: [x, yc, z + hw], r: [0, 0, s * da] });
      k.add(Box(dl, 0.03, 0.03), key, { p: [x, yc, z - hw], r: [0, 0, -s * da] });
      k.add(Box(0.03, 0.03, dl), key, { p: [x + hw, yc, z], r: [s * da, 0, 0] });
      k.add(Box(0.03, 0.03, dl), key, { p: [x - hw, yc, z], r: [-s * da, 0, 0] });
    }
  }
  function buildPadModel() {
    const g = new THREE.Group();
    g.name = 'launchpad';
    const k = K();
    k.add(Cyl(1.25, 1.36, 0.62, 6), 'concrete', { p: [0, TOP - 0.31, 0] });
    k.add(Cyl(0.66, 0.7, 0.04, 6), 'concreteDk', { p: [0, TOP + 0.02, 0], r: [0, Math.PI / 6, 0] });
    k.add(Box(0.46, 0.03, 2.3), 'trench', { p: [0, TOP + 0.035, 0] });
    for (const sx of [-1, 1]) k.add(Box(0.07, 0.12, 2.2), 'concreteDk', { p: [sx * 0.27, TOP + 0.06, 0] });
    for (let i = 0; i < 16; i++) {
      const a = ((i + 0.5) / 16) * TAU;
      k.add(Box(0.4, 0.035, 0.13), i % 2 ? 'hazK' : 'hazY', { p: [Math.cos(a) * 1.04, TOP + 0.018, Math.sin(a) * 1.04], r: [0, -a - Math.PI / 2, 0] });
    }
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      k.add(Box(0.1, ROOT_Y - TOP, 0.1), 'steel', { p: [Math.cos(a) * 0.3, (TOP + ROOT_Y) / 2, Math.sin(a) * 0.3] });
    }
    k.add(Box(0.52, 0.12, 0.52), 'concreteDk', { p: [TX, TOP + 0.06, 0] });
    lattice(k, 'tower', TX, TOP + 0.12, 0, TOWER_H - 0.12, 0.34, 10);
    k.add(Box(0.46, 0.24, 0.46), 'towerDk', { p: [TX, TOP + TOWER_H + 0.12, 0] });
    k.add(Box(0.09, 0.2, 0.09), 'steel', { p: [TX, TOP + TOWER_H + 0.34, 0] });
    for (const a of [2.25, 4.05, 5.45]) {
      const mx = Math.cos(a) * 0.95, mz = Math.sin(a) * 0.95;
      k.add(Cyl(0.03, 0.045, 1.5, 5), 'steel', { p: [mx, TOP + 0.75, mz] });
      const hm = new THREE.Matrix4().compose(new V3(mx, TOP + 1.52, mz),
        new Q().setFromEuler(new THREE.Euler(0.45, Math.atan2(-mx, -mz), 0, 'YXZ')), new V3(1, 1, 1));
      k.add(Box(0.26, 0.13, 0.08), 'dark', { m: hm });
      for (const bx of [-0.065, 0.065]) k.add(Box(0.09, 0.08, 0.02), 'bulb', { p: [bx, 0, 0.045], m: hm });
    }
    for (const sz of [-1, 1]) {
      k.add(Ico(0.17, 1), 'white', { p: [-0.86, TOP + 0.22, sz * 0.27] });
      k.add(Cyl(0.05, 0.07, 0.09, 6), 'steel', { p: [-0.86, TOP + 0.045, sz * 0.27] });
    }
    k.build(g);
    const armPivot = new THREE.Group();
    armPivot.position.set(TX, arm.y, 0);
    K().add(Box(0.6, 0.06, 0.08), 'steel', { p: [-0.32, 0, 0] })
      .add(Box(0.06, 0.14, 0.22), 'yellow', { p: [-0.61, 0, 0] })
      .add(Box(0.15, 0.13, 0.15), 'towerDk', {}).build(armPivot);
    g.add(armPivot);
    const crane = new THREE.Group();
    crane.position.set(TX, TOP + TOWER_H + 0.46, 0);
    K().add(Box(1.7, 0.07, 0.09), 'yellow', { p: [-0.45, 0, 0] })
      .add(Box(0.24, 0.18, 0.2), 'dark', { p: [0.34, -0.02, 0] })
      .add(Box(0.012, 0.16, 0.012), 'dark', { p: [-1.22, -0.11, 0] })
      .add(Box(0.07, 0.07, 0.07), 'orange', { p: [-1.22, -0.21, 0] }).build(crane);
    g.add(crane);
    const beacon = new THREE.Group();
    K().add(Oct(0.055), 'beacon', {}).build(beacon);
    beacon.position.set(TX + 0.2, TOP + TOWER_H + 0.3, 0.2);
    g.add(beacon);
    const root = new THREE.Group();
    root.name = 'rocket';
    root.position.set(0, ROOT_Y, 0);
    g.add(root);
    return { g, armPivot, crane, beacon, root };
  }
  function placePad(g) {
    const sp = World.padSpot;
    g.position.copy(sp.pos);
    let spin = 0;
    if (World.baseSpot) {
      _q1.setFromUnitVectors(UP, sp.normal).invert();
      _a.copy(World.baseSpot.pos).sub(sp.pos).applyQuaternion(_q1);
      if (_a.x * _a.x + _a.z * _a.z > 1e-6) spin = Math.atan2(_a.z, -_a.x);
    }
    alignToNormal(g, sp.normal, spin);
  }
  function padBasis() {
    if (!pad) return;
    pad.getWorldQuaternion(P.q);
    P.N.set(0, 1, 0).applyQuaternion(P.q);
    P.T1.set(1, 0, 0).applyQuaternion(P.q);
    P.T2.set(0, 0, 1).applyQuaternion(P.q);
    toWorld(pad, P.top.set(0, TOP + 0.05, 0));
  }
  function buildPad(fromLoad) {
    if (pad || !World.padSpot || !World.earth) return;
    const b = buildPadModel();
    pad = b.g; padParts = b; rocketRoot = b.root; pieces = [null, null, null, null];
    placePad(pad);
    World.earth.add(pad);
    arm.a = arm.ta = 0.9; arm.y = arm.ty = ROOT_Y + 0.6;
    popIn(pad, { delay: fromLoad ? 0.05 : 0, duration: fromLoad ? 0.8 : 1.1 });
    if (!fromLoad) {
      const g0 = gen;
      Tweens.after(0.03, () => {
        if (g0 !== gen || !pad) return;
        padBasis();
        FX.burst(P.top, P.N, { color: '#dccfb4', count: 30, speed: 4, size: 0.14, life: 1.1 });
        FX.ring(P.top, P.N, { color: '#ffd36b', radius: 3.4, life: 0.8 });
        FX.sparkle(_a.copy(P.top).addScaledVector(P.N, 1.2), { color: '#fff4a8', count: 16 });
        shake(0.25, 0.4);
      });
    }
  }

  // ------------------------------------------------------------ rocket pieces (origin = piece bottom)
  function mkBooster() {
    const k = K();
    k.add(Cyl(0.34, 0.36, 1.1, 8), 'white', { p: [0, 0.55, 0] });
    k.add(Cyl(0.375, 0.375, 0.16, 8), 'orange', { p: [0, 0.08, 0] });
    k.add(Cyl(0.352, 0.352, 0.09, 8), 'orange', { p: [0, 0.98, 0] });
    for (const a of [Math.PI / 8, Math.PI / 8 + Math.PI]) k.add(Box(0.2, 0.46, 0.03), 'dark', { p: [Math.sin(a) * 0.335, 0.55, Math.cos(a) * 0.335], r: [0, a, 0] });
    const fs = new THREE.Shape();
    fs.moveTo(0, 0); fs.lineTo(0.3, -0.14); fs.lineTo(0.3, 0.08); fs.lineTo(0, 0.48); fs.closePath();
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      const fg = new THREE.ExtrudeGeometry(fs, { depth: 0.05, bevelEnabled: false });
      fg.translate(0, 0, -0.025);
      k.add(fg, 'orange', { p: [Math.sin(a) * 0.3, 0.06, Math.cos(a) * 0.3], r: [0, a - Math.PI / 2, 0] });
    }
    k.add(Cyl(0.33, 0.33, 0.05, 8), 'dark', {});
    k.add(Cone(0.1, 0.2, 8), 'bell', { p: [0, -0.1, 0] });
    for (let i = 0; i < 4; i++) { const a = (i * Math.PI) / 2; k.add(Cone(0.09, 0.18, 8), 'bell', { p: [Math.sin(a) * 0.2, -0.09, Math.cos(a) * 0.2] }); }
    return k.build();
  }
  function mkTank() {
    const k = K();
    k.add(Cyl(0.34, 0.34, 0.8, 8), 'white', { p: [0, 0.4, 0] });
    for (const y of [0.1, 0.7]) k.add(Cyl(0.35, 0.35, 0.07, 8), 'dark', { p: [0, y, 0] });
    const a = Math.PI / 8;
    k.add(Box(0.13, 0.32, 0.03), 'orange', { p: [Math.sin(a) * 0.33, 0.4, Math.cos(a) * 0.33], r: [0, a, 0] });
    k.add(Cone(0.14, 0.16, 8), 'bell', { p: [0, -0.08, 0] });
    return k.build();
  }
  function upperKit(k, legsOut) {
    k.add(Cyl(0.27, 0.34, 0.2, 8), 'gold', { p: [0, 0.1, 0] });
    k.add(Cyl(0.27, 0.27, 0.5, 8), 'white', { p: [0, 0.45, 0] });
    k.add(Cyl(0.282, 0.282, 0.07, 8), 'gold', { p: [0, 0.63, 0] });
    for (const a of [Math.PI / 8, Math.PI / 8 + Math.PI]) k.add(Box(0.15, 0.22, 0.025), 'gold', { p: [Math.sin(a) * 0.255, 0.4, Math.cos(a) * 0.255], r: [0, a, 0] });
    for (let i = 0; i < 4; i++) { const a = Math.PI / 4 + (i * Math.PI) / 2; k.add(Box(0.05, 0.08, 0.05), 'goldDk', { p: [Math.sin(a) * 0.29, 0.55, Math.cos(a) * 0.29] }); }
    k.add(Cone(0.13, 0.15, 8), 'bell', { p: [0, -0.075, 0] });
    if (legsOut) {
      for (let i = 0; i < 4; i++) {
        const a = Math.PI / 4 + (i * Math.PI) / 2;
        const lm = new THREE.Matrix4().compose(new V3(Math.sin(a) * 0.29, 0.2, Math.cos(a) * 0.29), new Q().setFromEuler(new THREE.Euler(0, a - Math.PI / 2, 0)), new V3(1, 1, 1));
        k.add(Box(0.04, 0.42, 0.04), 'steel', { p: [0.11, -0.18, 0], r: [0, 0, 0.546], m: lm });
        k.add(Cyl(0.07, 0.08, 0.03, 6), 'dark', { p: [0.22, -0.36, 0], m: lm });
      }
    }
    return k;
  }
  function mkUpper() {
    const g = upperKit(K(), false).build();
    const legs = [];
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      const piv = new THREE.Group();
      piv.position.set(Math.sin(a) * 0.29, 0.2, Math.cos(a) * 0.29);
      piv.rotation.y = a - Math.PI / 2;
      K().add(Box(0.04, 0.42, 0.04), 'steel', { p: [0.11, -0.18, 0], r: [0, 0, 0.546] })
        .add(Cyl(0.07, 0.08, 0.03, 6), 'dark', { p: [0.22, -0.36, 0] }).build(piv);
      piv.scale.setScalar(0.001);
      piv.visible = false;
      g.add(piv);
      legs.push(piv);
    }
    g.userData.legs = legs;
    return g;
  }
  function capsuleKit(k, dy = 0) {
    k.add(Cyl(0.28, 0.28, 0.06, 8), 'shield', { p: [0, 0.03 + dy, 0] });
    k.add(Cyl(0.11, 0.27, 0.45, 8), 'capsule', { p: [0, 0.285 + dy, 0] });
    for (let i = 0; i < 3; i++) {
      const a = Math.PI / 8 + i * (Math.PI / 4);
      k.add(Box(0.075, 0.065, 0.02), 'window', { p: [Math.sin(a) * 0.178, 0.3 + dy, Math.cos(a) * 0.178], r: [-0.34, a, 0, 'YXZ'] });
    }
    k.add(Cyl(0.075, 0.11, 0.07, 8), 'shield', { p: [0, 0.545 + dy, 0] });
    k.add(Cyl(0.018, 0.018, 0.3, 5), 'red', { p: [0, 0.73 + dy, 0] });
    k.add(Cyl(0.05, 0.065, 0.15, 6), 'red', { p: [0, 0.91 + dy, 0] });
    k.add(Cone(0.05, 0.13, 6), 'red', { p: [0, 1.05 + dy, 0] });
    for (let i = 0; i < 3; i++) { const a = (i * TAU) / 3; k.add(Cone(0.022, 0.05, 5), 'dark', { p: [Math.sin(a) * 0.055, 0.835 + dy, Math.cos(a) * 0.055], r: [Math.PI, 0, 0] }); }
    return k;
  }
  function mkCapsule() { return capsuleKit(K()).build(); }
  const BUILDERS = [mkBooster, mkTank, mkUpper, mkCapsule];
  function mkFlame() {
    const g = new THREE.Group();
    const og = new THREE.ConeGeometry(1, 1, 8); og.rotateX(Math.PI); og.translate(0, -0.5, 0);
    const ig = new THREE.ConeGeometry(0.55, 0.62, 8); ig.rotateX(Math.PI); ig.translate(0, -0.31, 0);
    const o = new THREE.Mesh(og, M.flameOut), i = new THREE.Mesh(ig, M.flameIn);
    o.renderOrder = 6; i.renderOrder = 7;
    g.add(o, i);
    g.visible = false;
    return g;
  }
  function addPiece(i, mode, delay = 0) {
    if (!rocketRoot || pieces[i]) return;
    const p = BUILDERS[i]();
    pieces[i] = p;
    rocketRoot.add(p);
    const y1 = OFFS[i];
    p.position.y = y1;
    p.userData.baseScale = new V3(1, 1, 1);
    if (mode === 'pop') popIn(p, { delay, duration: 0.7 });
    else if (mode === 'drop') {
      const g0 = gen;
      p.visible = false;
      p.position.y = y1 + 3.2;
      Tweens.after(delay, () => { if (g0 === gen && !F) { arm.ta = 1.3; arm.ty = ROOT_Y + y1 + HGT[i] * 0.55; } });
      Tweens.add(0.6, (e) => { p.visible = true; p.position.y = y1 + 3.2 * (1 - e); },
        { delay: delay + 0.25, ease: Ease.inQuad, onDone: () => { if (g0 === gen && pieces[i] === p) landPiece(i, p); } });
    }
  }
  function landPiece(i, p) {
    const y1 = OFFS[i];
    Tweens.add(0.55, (e, k) => { p.position.y = y1 + Math.abs(Math.sin(k * Math.PI * 2)) * (1 - k) * (1 - k) * 0.22; },
      { onDone: () => { p.position.y = y1; } });
    boing(p, 0.32, 0.6);
    if (!pad || !p.parent) return;
    padBasis();
    const joint = toWorld(p.parent, _a.set(0, y1, 0)).clone();
    FX.ring(joint, P.N, { color: '#ffd36b', radius: 1.1, life: 0.5 });
    FX.sparkle(joint, { color: '#fff4a8', count: 14 });
    FX.burst(P.top, P.N, { color: '#dccfb4', count: 20, speed: 3, size: 0.11, life: 1.0 });
    FX.ring(P.top, P.N, { color: '#ffffff', radius: 2.4, life: 0.7, opacity: 0.6 });
    shake(0.18, 0.3);
    if (!F && i === 3) arm.ta = 0;
  }
  /** 'rocketBuilt': stack the four stages one after another */
  function stackRocket(animated) {
    if (!pad) buildPad(true);
    if (!pad) return;
    if (!rocketRoot) {
      rocketRoot = new THREE.Group();
      rocketRoot.name = 'rocket';
      rocketRoot.position.set(0, ROOT_Y, 0);
      pad.add(rocketRoot);
      pieces = [null, null, null, null];
    }
    let j = 0;
    for (let i = 0; i < 4; i++) {
      if (pieces[i]) continue;
      addPiece(i, animated ? 'drop' : 'pop', animated ? j * 0.55 : 0.15 + j * 0.07);
      j++;
    }
    if (!animated) { arm.a = arm.ta = 0; arm.y = arm.ty = ROOT_Y + OFFS[3] + HGT[3] * 0.55; }
  }

  // ------------------------------------------------------------ landmarks: lander + flag / orbit beacon per explored place
  const landmarks = {};      // place -> {obj, extra?}
  let landerTpl = null, flagTpl = null, beaconTpl = null;
  function getLanderTpl() {
    if (landerTpl) return landerTpl;
    const k = upperKit(K(), true);
    capsuleKit(k, OFFS[3] - OFFS[2]);
    landerTpl = markShared(k.build());
    return landerTpl;
  }
  function getFlagTpl() {
    if (flagTpl) return flagTpl;
    flagTpl = markShared(K().add(Cyl(0.012, 0.012, 0.56, 5), 'steel', { p: [0, 0.28, 0] })
      .add(Box(0.3, 0.18, 0.012), 'orange', { p: [0.15, 0.46, 0] })
      .add(Box(0.3, 0.026, 0.016), 'white', { p: [0.15, 0.4, 0] })
      .add(Box(0.07, 0.07, 0.018), 'white', { p: [0.15, 0.48, 0], r: [0, 0, Math.PI / 4] })
      .add(Oct(0.03), 'rim', { p: [0, 0.58, 0] })
      .build());
    return flagTpl;
  }
  function getBeaconTpl() {
    if (beaconTpl) return beaconTpl;
    const k = K();
    k.add(Cyl(0.16, 0.16, 0.34, 6), 'white', {}).add(Cyl(0.17, 0.17, 0.06, 6), 'orange', { p: [0, 0.12, 0] });
    for (const s of [-1, 1]) {
      k.add(Box(0.5, 0.02, 0.22), '#2f5fb8', { p: [s * 0.44, 0, 0] });
      for (let i = 0; i < 3; i++) k.add(Box(0.012, 0.025, 0.22), 'steel', { p: [s * (0.24 + i * 0.16), 0, 0] });
    }
    k.add(Cone(0.12, 0.08, 8, true), 'chrome', { p: [0, 0.24, 0], r: [Math.PI, 0, 0] });
    k.add(Cyl(0.01, 0.01, 0.2, 4), 'steel', { p: [0, 0.32, 0] });
    k.add(Oct(0.045), 'beacon', { p: [0, 0.44, 0] });
    k.add(Box(0.08, 0.05, 0.02), 'window', { p: [0, 0, 0.165] });
    beaconTpl = markShared(k.build());
    return beaconTpl;
  }
  function landScale(target) {
    if (target === 'asteroids' || target === 'kuiper') return 0.38;
    if (target === 'station') return 0.42;
    return clamp(bodyR(target) * 0.16, 0.3, 0.85);
  }
  /** the reserved landing spot / orbit slot for a destination */
  function targetInfo(target) {
    const bd = body(target);
    if (!bd) return null;
    const R = bodyR(target), orbit = !!ORBIT_PLACES[target];
    let spot = null;
    if (!orbit && World.spot) spot = World.spot(target, LAND_KIND[target] || 'surface');
    let curved = !orbit && !LAND_KIND[target];
    if (!spot) {
      const n = new V3(rand(-1, 1), rand(-0.25, 0.25), rand(-1, 1)).normalize();
      spot = { parent: bd, pos: n.clone().multiplyScalar(orbit ? R * 1.75 : R), normal: n };
    }
    return { body: bd, R, orbit, curved, spot: { parent: spot.parent, pos: spot.pos.clone(), normal: spot.normal.clone().normalize() }, sL: landScale(target) };
  }
  function addFlag(ti, delay, fx) {
    const sp = ti.spot, s = ti.sL / 0.42;
    const f = getFlagTpl().clone();
    const t = _a.set(0, 1, 0).cross(sp.normal);
    if (t.lengthSq() < 1e-4) t.set(1, 0, 0).cross(sp.normal);
    t.normalize();
    const fp = sp.pos.clone().addScaledVector(t, 0.42 * s);
    let fn = sp.normal.clone();
    if (ti.curved) { fp.setLength(sp.pos.length()); fn = fp.clone().normalize(); }
    f.position.copy(fp).addScaledVector(fn, -0.02 * s);
    alignToNormal(f, fn, rand(0, TAU));
    sp.parent.add(f);
    popIn(f, { delay, scale: s * 1.1 });
    if (fx) Tweens.after(delay + 0.05, () => { if (f.parent) juice(f, { color: '#ffcf5a', size: s * 0.7 }); });
    return f;
  }
  function addBeacon(ti, delay, fx) {
    const sp = ti.spot;
    const piv = new THREE.Group();
    // pivot +X points at the insertion point, so the beacon appears exactly where the rocket arrived
    piv.quaternion.setFromUnitVectors(new V3(1, 0, 0), sp.pos.clone().normalize());
    piv.rotateX(rand(-0.4, 0.4));
    sp.parent.add(piv);
    const b = getBeaconTpl().clone();
    const r = Math.max(sp.pos.length(), ti.R * 1.5);
    b.position.set(r, 0, 0);
    b.rotation.z = -Math.PI / 2;
    piv.add(b);
    piv.userData.spin = 0.12 + Math.random() * 0.08;
    popIn(b, { delay, scale: clamp(ti.R * 0.11, 0.45, 1.2) });
    if (fx) Tweens.after(delay + 0.05, () => { if (b.parent) { juice(b, { color: '#7ff6ff', dust: '#ffffff', size: 1.2 }); } });
    return { piv, b };
  }
  function buildLandmark(p, delay, fx) {
    if (landmarks[p]) return;
    const ti = targetInfo(p);
    if (!ti) return;
    if (ti.orbit) {
      const bc = addBeacon(ti, delay, fx);
      landmarks[p] = { obj: bc.piv, beacon: bc.b };
    } else {
      const sp = ti.spot;
      const l = getLanderTpl().clone();
      l.position.copy(sp.pos).addScaledVector(sp.normal, FOOT * ti.sL - 0.02);
      alignToNormal(l, sp.normal, rand(0, TAU));
      sp.parent.add(l);
      popIn(l, { delay, scale: ti.sL });
      landmarks[p] = { obj: l, flag: addFlag(ti, delay + 0.1, fx) };
    }
  }

  // ------------------------------------------------------------ launch cinematic (any destination)
  function startLaunch(e) {
    const target = e && e.target;
    if (!target) return;
    if (F) { const g0 = gen; Tweens.after(3, () => { if (g0 === gen) Economy.arrive(target); }); return; }
    if (!pad) buildPad(true);
    const ti = targetInfo(target);
    if (!pad || !ti) { const g0 = gen; Tweens.after(2.5, () => { if (g0 === gen) Economy.arrive(target); }); return; }
    if (!rocketRoot) stackRocket(false);
    for (let i = 0; i < 4; i++) if (!pieces[i]) addPiece(i, 'instant');
    for (const p of pieces) if (p) { p.visible = true; p.scale.set(1, 1, 1); p.position.y = OFFS[pieces.indexOf(p)]; }
    const sp = ti.spot, hov = ti.orbit ? ti.R * 0.7 : 1.5 * ti.sL / 0.42;
    F = {
      target, ti, t: 0, root: rocketRoot, stage: 0, cd: 3, acc: {}, shakeT: 0, spot: sp,
      pos: new V3(), last: new V3(), vel: new V3(), heading: new V3(0, 1, 0), N: new V3(0, 1, 0), speed: 0,
      B0: new V3(), B1: new V3(), C2: new V3(), lift: new V3(), m0: 1, dist: 30,
      TW: new V3(), nW: new V3(), mq: new Q(), TC: new V3(), TCprev: new V3(), tVel: new V3(), tInit: false,
      Hl: sp.pos.clone().addScaledVector(sp.normal, hov),
      Tl: ti.orbit ? sp.pos.clone() : sp.pos.clone().addScaledVector(sp.normal, FOOT * ti.sL - 0.02),
      lifted: false, sep1: false, sep2: false, hover: false, touched: false, done: false,
    };
    rocketRoot.add(flame);
    flame.position.set(0, FLAME[0].y, 0);
    flame.quaternion.identity();
    flame.visible = false;
    arm.ta = 1.45;
    arm.ty = ROOT_Y + 1.4;
    popup({ obj: pad, offset: new V3(0, 5.2, 0), text: 'T-MINUS 3 to ' + PLACES[target].name.replace(/^The /, ''), color: '#ffe45c' });
  }
  function vent(f) {
    const side = Math.random() < 0.5 ? -1 : 1;
    const p = toWorld(f.root, _a.set(side * 0.36, OFFS[1] + 0.55, 0));
    _b.copy(P.T1).multiplyScalar(side).addScaledVector(P.N, 0.2);
    FX.emit({ pos: p, dir: _b, cone: 0.35, speed: 1.1, count: 1, life: 1.3, size: 0.08, sizeEnd: 0.32, color: '#ffffff', colorEnd: '#cfd8e3', drag: 2.4 });
  }
  function padSmoke(f, dt, k) {
    if (!pad || k <= 0) return;
    const n = rate(f, 'ps', 60 * k, dt);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU;
      _b.copy(P.T1).multiplyScalar(Math.cos(a)).addScaledVector(P.T2, Math.sin(a)).addScaledVector(P.N, 0.12);
      FX.emit({ pos: P.top, dir: _b, cone: 0.25, speed: 3.2, speedJitter: 0.45, count: 1, life: 2.2, size: 0.2, sizeEnd: 0.58, color: '#f3efe6', colorEnd: '#9aa0a9', drag: 1.3 });
    }
    const m = rate(f, 'tj', 34 * k, dt);
    for (let i = 0; i < m; i++) {
      const s = Math.random() < 0.5 ? -1 : 1;
      _b.copy(P.T2).multiplyScalar(s).addScaledVector(P.N, 0.25);
      FX.emit({ pos: P.top, dir: _b, cone: 0.2, speed: 5.5, count: 1, life: 1.7, size: 0.2, sizeEnd: 0.62, color: '#fff7e8', colorEnd: '#a3a8b0', drag: 1.6 });
    }
    const g = rate(f, 'tg', 44 * k, dt);
    for (let i = 0; i < g; i++) {
      const s = Math.random() < 0.5 ? -1 : 1;
      _b.copy(P.T2).multiplyScalar(s).addScaledVector(P.N, 0.1);
      FX.emit({ pos: P.top, dir: _b, cone: 0.2, speed: 6, count: 1, life: 0.35, size: 0.15, sizeEnd: 0.02, color: '#ffe7a0', colorEnd: '#ff5a1e', glow: true, drag: 1.2 });
    }
  }
  function liftoff() {
    const f = F;
    f.lifted = true;
    const root = f.root;
    root.position.set(0, ROOT_Y, 0);
    padBasis();
    World.scene.attach(root);
    f.pos.copy(root.position); f.last.copy(f.pos);
    f.N.copy(P.N); f.heading.copy(P.N); f.speed = 0.3;
    rocketRoot = null;
    follow(root);
    shake(0.55, 0.9);
    FX.ring(P.top, P.N, { color: '#ffd9a0', radius: 3.6, life: 1.0 });
    FX.burst(P.top, P.N, { color: '#e9e2d4', count: 30, speed: 4.5, size: 0.16, life: 1.2 });
    popup({ pos: _a.copy(P.top).addScaledVector(P.N, 2.2).clone(), text: 'LIFTOFF!', color: '#ffb547' });
  }
  function separate(idx) {
    const f = F, old = f.root;
    const next = pieces[idx + 1];
    if (!next) return;
    const nr = new THREE.Group();
    nr.name = 'rocket';
    World.scene.add(nr);
    next.getWorldPosition(nr.position);
    old.getWorldQuaternion(nr.quaternion);
    nr.scale.copy(old.scale);
    for (let j = idx + 1; j < 4; j++) if (pieces[j]) nr.attach(pieces[j]);
    nr.attach(flame);
    pieces[idx] = null;
    f.root = nr;
    f.stage = idx + 1;
    flame.position.set(0, FLAME[f.stage].y, 0);
    flame.quaternion.identity();
    flame.scale.setScalar(0.001);
    _a.copy(nr.position).sub(f.pos);
    f.pos.copy(nr.position);
    f.last.add(_a);
    addDebris(old, f.vel, f.heading);
    follow(nr);
    FX.ring(nr.position, f.heading, { color: '#ffffff', radius: 1.3, life: 0.45 });
    FX.sparkle(nr.position, { color: '#fff0b0', count: 16, speed: 2.5, size: 0.09 });
    emitV({ pos: nr.position, count: 14, speed: 1.6, cone: 1, life: 1.0, size: 0.1, sizeEnd: 0.3, color: '#ffffff', colorEnd: '#c9d0da', drag: 2 }, _b.copy(f.vel).multiplyScalar(0.6));
    shake(0.25, 0.35);
  }
  function addDebris(obj, vel, heading) {
    const mats = [], cache = new Map();
    obj.traverse((o) => {
      if (!o.isMesh) return;
      let m = cache.get(o.material);
      if (!m) { m = o.material.clone(); m.transparent = true; cache.set(o.material, m); mats.push(m); }
      o.material = m;
      o.castShadow = false;
    });
    randUnit(_a);
    _a.addScaledVector(heading, -_a.dot(heading));
    if (_a.lengthSq() < 1e-4) _a.set(1, 0, 0);
    _a.normalize();
    debris.push({ obj, mats, vel: vel.clone().multiplyScalar(0.6).addScaledVector(_a, 0.7), axis: _a.clone().cross(heading).normalize(),
      spin: rand(1.4, 2.4), age: 0, life: 2.8, puff: 0 });
  }
  function aimTargets(f) {
    const par = f.spot.parent;
    par.updateWorldMatrix(true, false);
    f.TW.copy(f.Hl).applyMatrix4(par.matrixWorld);
    par.getWorldQuaternion(f.mq);
    f.nW.copy(f.spot.normal).applyQuaternion(f.mq).normalize();
    worldPosOf(f.ti.body, null, f.TC);
  }
  function beginTransfer() {
    const f = F;
    aimTargets(f);
    f.B0.copy(f.pos);
    f.dist = f.B0.distanceTo(f.TW);
    const L1 = 8 + f.dist * 0.1;
    f.B1.copy(f.pos).addScaledVector(f.heading, L1);
    // arc away from the Sun (never fly through it) and a little out of the plane
    const sun = body('sun');
    _a.copy(f.B0).add(f.TW).multiplyScalar(0.5);
    _c.copy(f.TW).sub(f.B0).normalize();
    if (sun) _b.copy(_a).sub(worldPosOf(sun, null, _d)); else _b.set(0, 1, 0);
    _b.addScaledVector(_c, -_b.dot(_c));
    if (_b.lengthSq() < 1e-6) _b.set(0, 1, 0);
    _b.normalize().multiplyScalar(0.75).add(_d.set(0, 0.55, 0)).normalize();
    f.lift.copy(_b).multiplyScalar(f.dist * 0.3);
    f.m0 = clamp((f.speed * (T_HOVER - T_XFER)) / (3 * L1), 0.3, 2.6);
  }
  function bez(out, a, b, c, d, u) {
    const v = 1 - u;
    return out.set(0, 0, 0).addScaledVector(a, v * v * v).addScaledVector(b, 3 * v * v * u).addScaledVector(c, 3 * v * u * u).addScaledVector(d, u * u * u);
  }
  function bezD(out, a, b, c, d, u) {
    const v = 1 - u;
    return out.set(0, 0, 0)
      .addScaledVector(b, 3 * v * v).addScaledVector(a, -3 * v * v)
      .addScaledVector(c, 6 * v * u).addScaledVector(b, -6 * v * u)
      .addScaledVector(d, 3 * u * u).addScaledVector(c, -3 * u * u);
  }
  function beginDescent() {
    const f = F;
    f.hover = true;
    if (f.ti.orbit) return;
    const up = pieces[2];
    const legs = (up && up.userData.legs) || [];
    legs.forEach((leg, i) => {
      Tweens.add(0.6, (e) => { leg.visible = true; leg.scale.setScalar(Math.max(0.001, e)); }, { delay: i * 0.06, ease: Ease.outBack });
    });
  }
  function touchdown() {
    const f = F, ti = f.ti, sp = f.spot;
    f.touched = true;
    const root = f.root;
    flame.removeFromParent();
    flame.visible = false;
    flameLight.intensity = 0;
    pieces = [null, null, null, null];
    if (ti.orbit) {
      // orbit insertion: the upper stage unfolds into a beacon satellite
      const wp = root.position.clone();
      root.removeFromParent();
      disposeGeo(root);
      FX.sparkle(wp, { color: '#7ff6ff', count: 30, speed: 3.5, size: 0.12 });
      FX.ring(wp, f.nW, { color: '#7ff6ff', radius: 2.6, life: 0.8 });
      const bc = addBeacon(ti, 0.05, true);
      landmarks[f.target] = { obj: bc.piv, beacon: bc.b };
      popup({ obj: bc.b, offset: new V3(0, 1.4, 0), text: 'ORBIT REACHED!', color: '#7ff6ff' });
    } else {
      sp.parent.attach(root);
      root.position.copy(f.Tl);
      alignToNormal(root, sp.normal, 0);
      root.scale.setScalar(ti.sL);
      root.userData.baseScale = new V3(ti.sL, ti.sL, ti.sL);
      boing(root, 0.25, 0.5);
      const wp = toWorld(sp.parent, _c.copy(sp.pos)).clone();
      const wn = f.nW.clone();
      emitV({ pos: wp, dir: wn, cone: 1.0, speed: 2.2, count: 30, size: 0.08, sizeEnd: 0, life: 1.0, color: '#c9c5bc', drag: 0.6, gravityCenter: f.TC, gravityStrength: 3 }, f.tVel);
      emitV({ pos: wp, dir: wn, cone: 1.0, speed: 1.6, count: 18, size: 0.05, life: 0.8, color: '#fff4a8', glow: true, drag: 0.6 }, f.tVel);
      localRing(sp.parent, sp.pos, sp.normal, { color: '#ffe9a8', radius: 1.7 * ti.sL / 0.42, life: 0.85 });
      Tweens.after(0.25, () => localRing(sp.parent, sp.pos, sp.normal, { color: '#7ff6ff', radius: 1.1 * ti.sL / 0.42, life: 0.6 }));
      landmarks[f.target] = { obj: root, flag: addFlag(ti, 0.35, true) };
      popup({ obj: root, offset: new V3(0, 2.4, 0), text: 'TOUCHDOWN!', color: '#7ff6ff' });
    }
    shake(0.2, 0.3);
  }
  function finish() {
    const f = F;
    f.done = true;
    F = null;
    flame.removeFromParent();
    flame.visible = false;
    flameLight.intensity = 0;
    follow(null);
    if (World.focus) { try { World.focus(f.target); } catch (e) { /* world may not know the body */ } }
    Economy.arrive(f.target);
  }

  function updateFlight(dt) {
    const f = F;
    f.t += dt;
    const t = f.t;
    if (pad) padBasis();
    worldPosOf(f.ti.body, null, f.TC);
    if (f.tInit && dt > 0) f.tVel.subVectors(f.TC, f.TCprev).divideScalar(dt);
    f.TCprev.copy(f.TC); f.tInit = true;
    if (f.cd > 0 && t >= CD_TIMES[3 - f.cd]) {
      if (pad) popup({ pos: _a.copy(P.top).addScaledVector(P.N, 4.6).clone(), text: String(f.cd), color: '#ffe45c' });
      f.cd--;
    }
    if (t >= T_LIFT && !f.lifted) liftoff();
    if (t >= T_SEP1 && !f.sep1) { f.sep1 = true; separate(0); }
    if (t >= T_XFER && !f.sep2) { f.sep2 = true; separate(1); beginTransfer(); }
    if (t >= T_HOVER && !f.hover) beginDescent();
    if (t >= T_TOUCH && !f.touched) touchdown();
    if (t >= T_DONE && !f.done) { finish(); return; }
    if (f.touched) return;

    const root = f.root;
    let power = 0, mix = 0.35, smoke = 0;
    if (!f.lifted) {
      if (t < T_IGN) {
        const n = rate(f, 'vent', 26, dt);
        for (let i = 0; i < n; i++) vent(f);
      } else {
        const k = clamp((t - T_IGN) / 0.35, 0, 1);
        power = 0.3 + 0.7 * k;
        padSmoke(f, dt, k);
        f.shakeT -= dt;
        if (f.shakeT <= 0) { f.shakeT = 0.22; shake(0.12 + 0.2 * k, 0.3); }
        root.position.set((Math.random() - 0.5) * 0.014 * k, ROOT_Y, (Math.random() - 0.5) * 0.014 * k);
      }
      f.vel.set(0, 0, 0);
    } else if (t < T_XFER) {
      f.speed += (t < T_SEP1 ? 1.15 : 2.0) * dt;
      if (t - T_LIFT > 0.8) {
        _a.copy(f.TC).sub(f.pos).normalize();
        _a.addScaledVector(f.N, -_a.dot(f.N));
        if (_a.lengthSq() < 1e-4) _a.copy(P.T1);
        _a.normalize();
        _b.copy(f.N).addScaledVector(_a, 1.2).normalize();
        f.heading.lerp(_b, 1 - Math.exp(-0.7 * dt)).normalize();
      }
      f.pos.addScaledVector(f.heading, f.speed * dt);
      root.position.copy(f.pos);
      root.quaternion.setFromUnitVectors(UP, f.heading);
      power = 1;
      smoke = f.pos.length() - (World.earthRadius || 10) < 7 ? 1 : 0;
      padSmoke(f, dt, 1 - (t - T_LIFT) / 1.6);
    } else if (t < T_HOVER) {
      // transfer: cubic Bezier re-aimed every frame at the moving body, arcing away from the Sun
      const k = clamp((t - T_XFER) / (T_HOVER - T_XFER), 0, 1);
      const u = -2 * k * k * k + 3 * k * k + f.m0 * (k * k * k - 2 * k * k + k);
      aimTargets(f);
      _e.copy(f.B1).addScaledVector(f.lift, 0.7);
      f.C2.copy(f.TW).addScaledVector(f.nW, 7 * f.ti.sL / 0.42 + f.dist * 0.08).add(f.lift);
      bez(_a, f.B0, _e, f.C2, f.TW, u);
      const minR = (World.earthRadius || 10) + 2.2;
      if (_a.length() < minR && k < 0.5) _a.setLength(minR);
      f.pos.copy(_a);
      bezD(_b, f.B0, _e, f.C2, f.TW, u);
      if (_b.lengthSq() < 1e-8) _b.copy(f.heading);
      _b.normalize();
      f.heading.copy(_b);
      _q1.setFromUnitVectors(UP, _b);
      _q2.setFromUnitVectors(UP, f.nW);
      root.quaternion.copy(_q1).slerp(_q2, smooth(0.55, 0.92, k));
      root.position.copy(f.pos);
      const boost = clamp(f.dist / 100, 0, 3.5) * Math.sin(Math.PI * k);
      root.scale.setScalar(lerp(1, f.ti.sL, smooth(0.25, 0.8, k)) * (1 + boost));
      power = k < 0.35 ? 1 : k < 0.55 ? 0.45 : 0.85;
      mix = 1;
      if (k > 0.55 && k < 0.9) {
        const n = rate(f, 'rcs', 12, dt);
        for (let i = 0; i < n; i++) {
          const s = Math.random() < 0.5 ? -1 : 1;
          const p = toWorld(root, _c.set(s * 0.3, 1.05, 0));
          _d.set(s, 0, 0).applyQuaternion(root.quaternion);
          emitV({ pos: p, dir: _d, cone: 0.3, speed: 1.6, count: 1, life: 0.35, size: 0.06, sizeEnd: 0, color: '#ffffff', glow: true, drag: 2 }, f.vel);
        }
      }
    } else {
      // landing burn (surface) / orbit insertion (gas giants, Helios) in the destination's local frame
      const k = clamp((t - T_HOVER) / (T_TOUCH - T_HOVER), 0, 1);
      aimTargets(f);
      const par = f.spot.parent;
      _a.copy(f.Hl).lerp(f.Tl, Ease.inOutSine(k));
      toWorld(par, _a);
      f.pos.copy(_a);
      root.position.copy(_a);
      par.getWorldQuaternion(_q1);
      if (f.ti.orbit) {
        // nose along the orbit tangent, gentle roll
        _c.copy(f.spot.normal).cross(UP);
        if (_c.lengthSq() < 1e-4) _c.set(1, 0, 0);
        _c.normalize();
        _q2.setFromUnitVectors(UP, _c);
        root.quaternion.copy(_q1).multiply(_q2);
      } else {
        _q2.setFromUnitVectors(UP, f.spot.normal);
        root.quaternion.copy(_q1).multiply(_q2);
      }
      root.scale.setScalar(f.ti.sL);
      power = f.ti.orbit ? 0.7 - 0.4 * k : 0.95 - 0.35 * k;
      mix = 1;
      if (!f.ti.orbit && k > 0.4) {
        const n = rate(f, 'dust', 40 * k, dt);
        if (n) {
          const wp = toWorld(par, _c.copy(f.spot.pos));
          for (let i = 0; i < n; i++) {
            randUnit(_d);
            _d.addScaledVector(f.nW, -_d.dot(f.nW)).normalize().addScaledVector(f.nW, 0.25);
            emitV({ pos: wp, dir: _d, cone: 0.2, speed: 1.8, count: 1, life: 1.0, size: 0.06, sizeEnd: 0.16, color: '#d4d0c8', colorEnd: '#8d8981', drag: 1.6 }, f.tVel);
          }
        }
      }
    }
    if (f.lifted) {
      f.vel.subVectors(f.pos, f.last).divideScalar(Math.max(dt, 1e-4));
      f.last.copy(f.pos);
    }
    // thrust visuals: flame cone + glowing exhaust + smoke + light (on through the whole flight)
    if (power > 0) {
      const fs = FLAME[f.stage];
      const fl = power * (0.82 + 0.36 * Math.random()), fw = Math.min(1, power * 1.3) * (0.9 + 0.2 * Math.random());
      flame.visible = true;
      flame.scale.set(fs.r * fw, fs.len * fl, fs.r * fw);
      const nz = flame.getWorldPosition(_a);
      f.root.getWorldQuaternion(_q1);
      const down = _b.set(0, -1, 0).applyQuaternion(_q1);
      const sc = f.root.scale.x, ps = Math.max(0.85, sc);
      _c.copy(f.vel).multiplyScalar(mix);
      const n = rate(f, 'fl', (f.stage === 0 ? 95 : 70) * power, dt);
      if (n) emitV({ pos: nz, dir: down, cone: 0.2, speed: 6.5 * ps, speedJitter: 0.3, count: n, life: 0.42, size: (f.stage === 0 ? 0.2 : 0.16) * ps, sizeEnd: 0.03, color: '#fff3b8', colorEnd: '#ff5a1e', glow: true, drag: 1.0 }, _c);
      if (smoke) {
        const m = rate(f, 'sm', 48, dt);
        if (m) emitV({ pos: nz, dir: down, cone: 0.45, speed: 1.6, count: m, life: 2.4, size: 0.2, sizeEnd: 0.68, color: '#f3f3f3', colorEnd: '#8f96a1', drag: 2.4 }, _c.multiplyScalar(0.25));
      } else if (t > T_XFER && t < T_HOVER) {
        // long-haul trail: lingering glow motes left behind in space
        const m = rate(f, 'tr', 70, dt);
        if (m) FX.emit({ pos: nz, count: m, speed: 0.3, spread: 0.3 * ps, life: 1.3, size: 0.1 * ps, sizeEnd: 0.0, color: '#ffc27a', colorEnd: '#ff4a8a', glow: true, drag: 2 });
      }
      flameLight.position.copy(nz).addScaledVector(down, 0.5 * sc);
      flameLight.intensity = 14 * power * (0.85 + 0.3 * Math.random()) * (f.lifted ? 1 : 0.8);
    } else {
      flame.visible = false;
      flameLight.intensity = 0;
    }
  }
  function updateDebris(dt) {
    for (let i = debris.length - 1; i >= 0; i--) {
      const d = debris[i];
      d.age += dt;
      d.vel.addScaledVector(_a.copy(d.obj.position).normalize(), -2.4 * dt);
      d.obj.position.addScaledVector(d.vel, dt);
      d.obj.rotateOnWorldAxis(d.axis, d.spin * dt);
      const o = 1 - smooth(0.9, d.life, d.age);
      for (const m of d.mats) m.opacity = o;
      d.puff -= dt;
      if (d.age < 1.4 && d.puff <= 0) {
        d.puff = 0.07;
        FX.emit({ pos: d.obj.position, count: 1, speed: 0.3, life: 1.2, size: 0.12, sizeEnd: 0.35, color: '#e8e8e8', colorEnd: '#8f96a1', drag: 2 });
      }
      if (d.age >= d.life) {
        d.obj.removeFromParent();
        for (const m of d.mats) m.dispose();
        disposeGeo(d.obj);
        debris.splice(i, 1);
      }
    }
  }
  function updatePad(dt, t) {
    if (!padParts) return;
    arm.a = damp(arm.a, arm.ta, 4.5, dt);
    arm.y = damp(arm.y, arm.ty, 4, dt);
    padParts.armPivot.rotation.y = arm.a;
    padParts.armPivot.position.y = arm.y;
    padParts.crane.rotation.y = Math.sin(t * 0.16) * 1.1 + 0.3;
    padParts.beacon.visible = t % 1.3 < 0.18;
    if (!F && rocketRoot && pieces[1] && pieces[3]) {
      ventT -= dt;
      if (ventT <= 0) {
        ventT = 0.22;
        padBasis();
        const side = Math.random() < 0.5 ? -1 : 1;
        const p = toWorld(rocketRoot, _a.set(side * 0.35, OFFS[1] + 0.6, 0));
        _b.copy(P.T1).multiplyScalar(side).addScaledVector(P.N, 0.1);
        FX.emit({ pos: p, dir: _b, cone: 0.3, speed: 0.5, count: 1, life: 1.4, size: 0.05, sizeEnd: 0.18, color: '#ffffff', colorEnd: '#dfe6ef', drag: 1.5 });
      }
    }
  }
  function updateLandmarks(dt, t) {
    for (const p in landmarks) {
      const L = landmarks[p];
      if (L.beacon) { L.obj.rotation.y += dt * (L.obj.userData.spin || 0.12); }
    }
  }

  // ------------------------------------------------------------ off-world machine kit pieces
  function hexBase(k, r, h, col) { k.add(Cyl(r, r * 1.08, h, 6), col, { p: [0, h / 2, 0] }); }
  function dome(k, r, x, y, z, col) { k.add(Hemi(r, 8, 3), col, { p: [x, y, z] }); }
  function tank(k, r, h, x, y, z, col, band) {
    k.add(Cyl(r, r, h, 7), col, { p: [x, y + h / 2, z] });
    k.add(Hemi(r, 7, 2), col, { p: [x, y + h, z] });
    if (band) k.add(Cyl(r * 1.07, r * 1.07, h * 0.14, 7), band, { p: [x, y + h * 0.55, z] });
  }
  function lamp(k, x, y, z, col, r = 0.035, mul = 2.6) { k.glow(Oct(r), col, { p: [x, y, z] }, mul); }
  function derrick(k, h, w, col, y0 = 0) {
    const hw = w / 2;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.add(Box(0.04, h, 0.04), col, { p: [sx * hw * 0.55 + sx * hw * 0.45 * 0, y0 + h / 2, sz * hw], r: [0, 0, -sx * 0.06] });
    const lv = 3;
    for (let i = 1; i <= lv; i++) {
      const y = y0 + (h * i) / (lv + 0.4), ww = w * (1 - 0.12 * i);
      k.add(Box(ww, 0.03, 0.03), col, { p: [0, y, hw * (1 - 0.06 * i)] }).add(Box(ww, 0.03, 0.03), col, { p: [0, y, -hw * (1 - 0.06 * i)] });
      k.add(Box(0.03, 0.03, ww), col, { p: [hw * (1 - 0.06 * i), y, 0] }).add(Box(0.03, 0.03, ww), col, { p: [-hw * (1 - 0.06 * i), y, 0] });
    }
    k.add(Box(w * 0.7, 0.06, w * 0.7), col, { p: [0, y0 + h, 0] });
  }
  function wings(k, span, y, z, col = '#2f5fb8', frame = 'steel') {
    for (const s of [-1, 1]) {
      k.add(Box(span, 0.02, span * 0.42), col, { p: [s * (span / 2 + 0.12), y, z] });
      k.add(Box(span, 0.03, 0.025), frame, { p: [s * (span / 2 + 0.12), y, z] });
    }
    k.add(Box(0.26, 0.025, 0.025), frame, { p: [0, y, z] });
  }
  function bit(a, r, h, col = 'chrome') {
    a.add(Cyl(r * 0.35, r * 0.35, h * 0.55, 6), 'steel', { p: [0, h * 0.27, 0] });
    a.add(Cone(r, h * 0.5, 6), col, { p: [0, -h * 0.2, 0], r: [Math.PI, 0, 0] });
    for (let i = 0; i < 3; i++) a.add(Box(r * 0.25, h * 0.4, r * 2.1), 'dark', { p: [0, -h * 0.05, 0], r: [0, (i * Math.PI) / 3, 0.25] });
  }

  // ---- regolith (the Moon): rover, bucket-wheel scoop, crater quarry, mass driver, lunar hive
  function famRegolith(k, a, t, ex) {
    const acc = TIER_ACC[t], gl = TIER_GLOW[t];
    if (t === 0) {
      k.add(Box(0.46, 0.12, 0.7), 'body', { p: [0, 0.2, 0] });
      for (const x of [-0.28, 0.28]) for (const z of [-0.24, 0, 0.24]) k.add(Cyl(0.1, 0.1, 0.07, 8), 'dark', { p: [x, 0.1, z], r: [0, 0, Math.PI / 2] });
      k.add(Box(0.3, 0.18, 0.24), 'white', { p: [0, 0.35, -0.16] }).add(Box(0.24, 0.07, 0.02), 'window', { p: [0, 0.38, -0.035] });
      k.add(Box(0.05, 0.05, 0.36), 'steel', { p: [0, 0.27, 0.42], r: [0.4, 0, 0] }).add(Box(0.24, 0.12, 0.14), 'orange', { p: [0, 0.16, 0.6] });
      k.add(Cyl(0.012, 0.012, 0.32, 4), 'steel', { p: [0.14, 0.58, -0.2] });
      a.add(Cone(0.1, 0.05, 8, true), 'chrome', { r: [Math.PI, 0, 0] }).add(Oct(0.025), 'beacon', { p: [0, 0.04, 0] });
      return { piv: [0.14, 0.76, -0.2], axis: 'y', rate: 1.8, sway: 0.35 };
    }
    if (t === 1) {
      k.add(Cyl(0.3, 0.34, 0.08, 6), 'grey', { p: [0, 0.04, 0] });
      for (const x of [-0.22, 0.22]) k.add(Box(0.12, 0.12, 0.6), 'dark', { p: [x, 0.08, 0] });
      k.add(Box(0.36, 0.2, 0.36), 'body', { p: [0, 0.24, -0.05] }).add(Box(0.38, 0.04, 0.38), acc, { p: [0, 0.35, -0.05] });
      k.add(Box(0.15, 0.13, 0.15), 'white', { p: [-0.09, 0.42, -0.12] }).add(Box(0.11, 0.05, 0.012), 'window', { p: [-0.09, 0.44, -0.04] });
      k.add(Box(0.06, 0.06, 0.4), 'steel', { p: [0, 0.27, 0.27], r: [0.33, 0, 0] });
      lamp(k, 0.12, 0.42, -0.2, gl);
      for (let i = 0; i < 8; i++) { const an = (i / 8) * TAU; a.add(Box(0.1, 0.07, 0.07), 'orange', { p: [0, Math.cos(an) * 0.19, Math.sin(an) * 0.19], r: [an, 0, 0] }); }
      a.add(new THREE.TorusGeometry(0.17, 0.03, 4, 8), 'steel', { r: [0, Math.PI / 2, 0] }).add(Cyl(0.03, 0.03, 0.16, 6), 'dark', { r: [0, 0, Math.PI / 2] });
      return { piv: [0, 0.24, 0.48], axis: 'x', rate: -2.4 };
    }
    if (t === 2) {
      k.add(Cyl(0.62, 0.7, 0.1, 6), 'grey', { p: [0, 0.05, 0] });
      k.add(Cyl(0.46, 0.4, 0.12, 6), '#3a3f48', { p: [0, 0.11, 0] }).add(Cyl(0.3, 0.24, 0.13, 6), '#2a2e35', { p: [0, 0.12, 0] });
      for (let i = 0; i < 6; i++) { const an = (i / 6) * TAU + 0.5; lamp(k, Math.cos(an) * 0.6, 0.18, Math.sin(an) * 0.6, gl, 0.03); k.add(Box(0.03, 0.12, 0.03), 'steel', { p: [Math.cos(an) * 0.6, 0.1, Math.sin(an) * 0.6] }); }
      for (let i = 0; i < 3; i++) { const an = (i / 3) * TAU; k.add(Box(0.04, 0.9, 0.04), 'yellow', { p: [Math.cos(an) * 0.18, 0.5, Math.sin(an) * 0.18], r: [Math.sin(an) * 0.2, 0, -Math.cos(an) * 0.2] }); }
      k.add(Box(0.14, 0.05, 0.7), 'dark', { p: [0.55, 0.25, 0.1], r: [0.3, 0.6, 0] }).add(Box(0.2, 0.16, 0.2), 'body', { p: [0.75, 0.1, 0.4] });
      a.add(Box(0.9, 0.05, 0.06), acc, { p: [0.25, 0, 0] }).add(Box(0.14, 0.12, 0.14), 'dark', { p: [-0.18, 0, 0] })
        .add(Box(0.01, 0.35, 0.01), 'dark', { p: [0.64, -0.17, 0] }).add(Box(0.12, 0.08, 0.1), 'orange', { p: [0.64, -0.36, 0] });
      return { piv: [0, 0.94, 0], axis: 'y', rate: 0.5 };
    }
    if (t === 3) {
      k.add(Box(0.6, 0.16, 0.5), 'grey', { p: [0, 0.08, -0.4] }).add(Box(0.3, 0.2, 0.3), 'body', { p: [0.1, 0.26, -0.45] });
      const rm = new THREE.Matrix4().makeRotationX(-0.45);
      k.add(Box(0.14, 0.06, 1.8), 'steel', { p: [0, 0.3, 0.45], m: rm });
      for (let i = 0; i < 6; i++) k.glow(Tor(0.12, 0.025, 3, 8), gl, { p: [0, 0.35, -0.2 + i * 0.26], m: rm }, 2.4);
      for (let i = 0; i < 4; i++) k.add(Box(0.04, 0.3 + i * 0.22, 0.04), 'dark', { p: [0, 0.15 + i * 0.11, 0.05 + i * 0.33] });
      tank(k, 0.1, 0.3, -0.28, 0, -0.25, 'white', acc); tank(k, 0.1, 0.3, -0.28, 0, -0.55, 'white', acc);
      ex.slide = K().add(Box(0.11, 0.09, 0.2), 'body', {}).add(Cone(0.05, 0.1, 6), 'rim', { p: [0, 0, 0.14], r: [Math.PI / 2, 0, 0] });
      return { piv: [0, 0, 0], slide: { from: [0, 0.42, -0.35], to: [0, 1.25, 1.35], period: 2.2 } };
    }
    hexBase(k, 0.6, 0.08, 'grey');
    for (let i = 0; i < 3; i++) { const an = (i / 3) * TAU; const x = Math.cos(an) * 0.38, z = Math.sin(an) * 0.38; dome(k, 0.22, x, 0.08, z, 'white'); k.add(Cyl(0.23, 0.23, 0.04, 8), 'gold', { p: [x, 0.1, z] }); lamp(k, x, 0.32, z, gl, 0.04); }
    k.add(Cone(0.16, 1.1, 6), 'gold', { p: [0, 0.62, 0] }).add(Cyl(0.2, 0.24, 0.2, 6), 'white', { p: [0, 0.18, 0] });
    k.glow(Oct(0.1), '#ffffff', { p: [0, 0.75, 0] }, 3.4);
    a.add(Tor(0.3, 0.03, 3, 12), 'gold', { r: [Math.PI / 2, 0, 0] });
    for (let i = 0; i < 4; i++) { const an = (i / 4) * TAU; a.glow(Oct(0.04), '#fff1b0', { p: [Math.cos(an) * 0.3, 0, Math.sin(an) * 0.3] }, 3); }
    return { piv: [0, 0.75, 0], axis: 'y', rate: 1.1 };
  }

  // ---- methane (Venus clouds): balloon skimmers and floating platforms (bob in the clouds)
  function balloon(k, x, y, z, r, col, band) {
    k.add(Ico(r, 1), col, { p: [x, y, z], s: [1, 0.85, 1.35] });
    k.add(Tor(r * 0.98, r * 0.06, 3, 10), band, { p: [x, y, z], r: [Math.PI / 2, 0, 0], s: [1, 1.35, 1] });
    for (const s of [-1, 1]) k.add(Box(0.012, r * 0.9, 0.012), 'steel', { p: [x + s * r * 0.4, y - r * 0.95, z] });
  }
  function famMethane(k, a, t) {
    const acc = TIER_ACC[t], gl = TIER_GLOW[t], col = '#7cf2c0';
    if (t <= 1) {
      balloon(k, 0, 0.62, 0, 0.3 + t * 0.06, col, t ? acc : '#e8f6ef');
      k.add(Box(0.22, 0.12, 0.3), 'white', { p: [0, 0.16, 0] }).add(Box(0.18, 0.04, 0.012), 'window', { p: [0, 0.18, 0.15] });
      if (t) { k.add(Cyl(0.012, 0.012, 0.5, 4), 'dark', { p: [0, -0.15, 0] }).add(Cone(0.05, 0.08, 6), acc, { p: [0, -0.42, 0], r: [Math.PI, 0, 0] }); tank(k, 0.07, 0.14, 0.16, 0.06, 0, 'orange'); }
      lamp(k, 0, 0.05, -0.12, gl, 0.03);
      a.add(Box(0.3, 0.03, 0.05), 'dark', {}).add(Box(0.05, 0.03, 0.3), 'dark', {}).add(Cyl(0.03, 0.03, 0.05, 6), 'steel', { r: [Math.PI / 2, 0, 0] });
      return { piv: [0, 0.16, -0.2], axis: 'z', rate: 9, bob: 0.07, sway: 0.25 };
    }
    const n = t === 2 ? 2 : t === 3 ? 3 : 4, R0 = t === 2 ? 0.42 : t === 3 ? 0.55 : 0.62;
    k.add(Cyl(R0, R0 * 0.85, 0.08, 6), 'white', { p: [0, 0.1, 0] }).add(Cyl(R0 * 1.02, R0 * 1.02, 0.03, 6), acc, { p: [0, 0.15, 0] });
    k.add(Cone(R0 * 0.6, 0.2, 6), 'grey', { p: [0, -0.04, 0], r: [Math.PI, 0, 0] });
    for (let i = 0; i < n; i++) { const an = (i / n) * TAU + 0.3; balloon(k, Math.cos(an) * R0 * 0.62, 0.7, Math.sin(an) * R0 * 0.62, 0.24, col, acc); }
    tank(k, 0.08, 0.18, R0 * 0.5, 0.14, 0, 'orange', acc); tank(k, 0.08, 0.18, -R0 * 0.5, 0.14, 0.05, 'orange', acc);
    for (let i = 0; i < 6; i++) { const an = (i / 6) * TAU; lamp(k, Math.cos(an) * R0, 0.17, Math.sin(an) * R0, gl, 0.028); }
    if (t === 2) { k.add(Box(0.12, 0.28, 0.12), 'white', { p: [0, 0.28, -0.1] }); lamp(k, 0, 0.45, -0.1, gl, 0.05); }
    if (t >= 3) { k.add(Cyl(0.05, 0.07, 0.6, 6), 'white', { p: [0, 0.45, 0] }); lamp(k, 0, 0.8, 0, gl, 0.06, 3); }
    if (t === 4) {
      a.add(Tor(0.4, 0.035, 3, 14), 'gold', { r: [Math.PI / 2, 0, 0] });
      for (let i = 0; i < 6; i++) a.add(Box(0.22, 0.02, 0.06), 'gold', { p: [Math.cos(i) * 0.24, 0, Math.sin(i) * 0.24], r: [0.4, -i, 0] });
      a.glow(Oct(0.07), '#ffffff', {}, 3.2);
      return { piv: [0, 0.44, 0], axis: 'y', rate: 2.6, bob: 0.06 };
    }
    a.add(Cone(0.12, 0.05, 8, true), 'chrome', { r: [Math.PI, 0, 0] }).add(Box(0.02, 0.1, 0.02), 'steel', { p: [0, -0.05, 0] });
    return { piv: [0.1, t === 2 ? 0.47 : 0.85, 0.1], axis: 'y', rate: 1.4, bob: 0.06 };
  }

  // ---- titanium (Mars): drills, canyon borer, smelter, giant rig, colony domes
  function famTitanium(k, a, t) {
    const acc = TIER_ACC[t], gl = TIER_GLOW[t], frame = t >= 4 ? 'gold' : '#e8d9cb';
    hexBase(k, 0.38 + t * 0.07, 0.08, '#6b4a42');
    if (t === 1) {
      k.add(Box(0.3, 0.26, 0.6), '#e8d9cb', { p: [0, 0.22, -0.05] }).add(Box(0.32, 0.05, 0.62), acc, { p: [0, 0.37, -0.05] });
      k.add(Box(0.16, 0.12, 0.18), 'white', { p: [0, 0.44, -0.2] }).add(Box(0.12, 0.05, 0.01), 'window', { p: [0, 0.46, -0.11] });
      lamp(k, 0.12, 0.42, 0.2, gl);
      a.add(Cyl(0.2, 0.2, 0.08, 8), 'chrome', { r: [Math.PI / 2, 0, 0] });
      for (let i = 0; i < 6; i++) { const an = (i / 6) * TAU; a.add(Cone(0.04, 0.1, 4), 'dark', { p: [Math.cos(an) * 0.17, Math.sin(an) * 0.17, 0.06], r: [Math.PI / 2, 0, 0] }); }
      return { piv: [0, 0.22, 0.3], axis: 'z', rate: 3.2 };
    }
    const h = 0.75 + t * 0.2, w = 0.32 + t * 0.03;
    derrick(k, h, w, frame, 0.08);
    k.add(Box(0.14, 0.1, 0.14), 'dark', { p: [0, 0.08 + h + 0.06, 0] });
    lamp(k, 0, 0.08 + h + 0.15, 0, t ? gl : '#ff3b30', 0.035, 3);
    if (t === 0) k.add(Box(0.18, 0.14, 0.14), '#c8553d', { p: [0.26, 0.15, 0] });
    if (t >= 2) {
      k.add(Box(0.26, 0.3, 0.26), '#8d5a4a', { p: [-0.36, 0.23, 0.12] }).add(Cyl(0.05, 0.06, 0.4, 6), 'dark', { p: [-0.36, 0.58, 0.12] });
      k.glow(Box(0.16, 0.06, 0.16), '#ff8a2a', { p: [-0.36, 0.39, 0.12] }, 2.4);
      lamp(k, -0.36, 0.8, 0.12, gl, 0.04, 3);
    }
    if (t >= 3) {
      tank(k, 0.11, 0.34, 0.34, 0.08, -0.22, 'white', acc); tank(k, 0.11, 0.34, 0.34, 0.08, 0.14, 'white', acc);
      for (let i = 0; i < 4; i++) { const an = (i / 4) * TAU + 0.78; k.glow(Box(0.1, 0.02, 0.02), gl, { p: [Math.cos(an) * w * 0.55, 0.08 + h * 0.66, Math.sin(an) * w * 0.55], r: [0, -an, 0] }, 2.4); }
    }
    if (t === 4) {
      for (let i = 0; i < 3; i++) { const an = (i / 3) * TAU + 1.2; dome(k, 0.17, Math.cos(an) * 0.58, 0.08, Math.sin(an) * 0.58, 'white'); k.add(Cyl(0.18, 0.18, 0.03, 8), 'gold', { p: [Math.cos(an) * 0.58, 0.1, Math.sin(an) * 0.58] }); }
      k.glow(Oct(0.07), '#ffffff', { p: [0, 0.08 + h + 0.32, 0] }, 3.4);
    }
    bit(a, 0.1 + t * 0.012, 0.5 + t * 0.05, t >= 4 ? 'gold' : 'chrome');
    return { piv: [0, 0.3, 0], axis: 'y', rate: 4 + t };
  }

  // ---- gold & silver (asteroid belt): drones, crackers, tugs, refineries, arrays clinging to rocks
  function famBelt(k, a, t, silver) {
    const acc = TIER_ACC[t], gl = TIER_GLOW[t], met = silver ? 'chrome' : 'gold', col = silver ? '#e6edf5' : '#f5b83d';
    if (t === 0) {
      k.add(Box(0.012, 0.3, 0.012), 'steel', { p: [0, 0.15, 0] });
      a.add(Ico(0.13, 0), silver ? 'white' : 'body', {}).add(Box(0.14, 0.05, 0.02), 'window', { p: [0, 0.02, 0.11] });
      for (let i = 0; i < 4; i++) { const an = (i / 4) * TAU + 0.78; a.add(Box(0.2, 0.025, 0.025), 'dark', { p: [Math.cos(an) * 0.13, 0.02, Math.sin(an) * 0.13], r: [0, -an, 0] }).add(Cyl(0.07, 0.07, 0.012, 8), col, { p: [Math.cos(an) * 0.22, 0.05, Math.sin(an) * 0.22] }); }
      if (silver) a.add(Cone(0.08, 0.05, 8, true), 'chrome', { p: [0, 0.12, 0], r: [Math.PI, 0, 0] });
      a.glow(Oct(0.025), silver ? '#9fe6ff' : '#ffcf5a', { p: [0, -0.12, 0] }, 3);
      return { piv: [0, 0.42, 0], axis: 'y', rate: 1.2, bob: 0.08 };
    }
    if (t === 1) {
      for (let i = 0; i < 3; i++) { const an = (i / 3) * TAU; k.add(Box(0.04, 0.4, 0.04), 'dark', { p: [Math.cos(an) * 0.22, 0.16, Math.sin(an) * 0.22], r: [Math.sin(an) * 0.5, 0, -Math.cos(an) * 0.5] }); }
      k.add(Cyl(0.16, 0.2, 0.22, 6), silver ? 'white' : 'body', { p: [0, 0.4, 0] }).add(Cyl(0.17, 0.17, 0.04, 6), acc, { p: [0, 0.5, 0] });
      if (silver) { k.add(Box(0.08, 0.08, 0.3), 'dark', { p: [0, 0.38, 0.22], r: [0.6, 0, 0] }); k.glow(Cyl(0.012, 0.012, 0.36, 4), '#9fe6ff', { p: [0, 0.18, 0.36], r: [0.6, 0, 0] }, 3); }
      for (let i = 0; i < 4; i++) { const an = (i / 4) * TAU; k.add(Box(0.05, 0.08, 0.05), 'orange', { p: [Math.cos(an) * 0.14, 0.06, Math.sin(an) * 0.14] }); lamp(k, Math.cos(an) * 0.14, 0.13, Math.sin(an) * 0.14, gl, 0.018); }
      bit(a, 0.07, 0.4, met);
      return { piv: [0, 0.2, 0], axis: 'y', rate: 6 };
    }
    if (t === 2) {
      k.add(Box(0.34, 0.24, 0.5), silver ? 'white' : 'body', { p: [0, 0.34, 0] }).add(Box(0.36, 0.05, 0.52), acc, { p: [0, 0.46, 0] });
      k.add(Box(0.2, 0.1, 0.12), 'white', { p: [0, 0.52, 0.12] }).add(Box(0.16, 0.05, 0.01), 'window', { p: [0, 0.53, 0.18] });
      for (const s of [-1, 1]) { k.add(Cone(0.08, 0.14, 8, true), 'bell', { p: [s * 0.1, 0.3, -0.31], r: [-Math.PI / 2, 0, 0] }); k.glow(Cyl(0.05, 0.02, 0.2, 6), gl, { p: [s * 0.1, 0.3, -0.45], r: [-Math.PI / 2, 0, 0] }, 2.8); }
      for (const s of [-1, 1]) k.add(Box(0.012, 0.3, 0.012), 'steel', { p: [s * 0.14, 0.12, 0.18], r: [0.3, 0, s * 0.3] });
      if (silver) { for (let i = 0; i < 3; i++) k.add(Box(0.6, 0.01, 0.01), 'steel', { p: [0, 0.62, -0.1 + i * 0.1] }); k.add(Box(0.6, 0.02, 0.24), '#bfe8ff', { p: [0, 0.6, 0] }); }
      a.add(Cone(0.08, 0.04, 8, true), 'chrome', { r: [Math.PI, 0, 0] }).add(Box(0.015, 0.1, 0.015), 'steel', { p: [0, -0.06, 0] });
      return { piv: [0.1, 0.72, -0.1], axis: 'y', rate: 1.5, bob: 0.03 };
    }
    if (t === 3) {
      for (const s of [-1, 1]) for (const z of [-1, 1]) k.add(Box(0.04, 0.5, 0.04), 'dark', { p: [s * 0.3, 0.25, z * 0.24] });
      k.add(Box(0.7, 0.06, 0.6), 'steel', { p: [0, 0.5, 0] });
      tank(k, 0.12, 0.34, -0.18, 0.53, 0.05, silver ? 'white' : 'body', acc); tank(k, 0.12, 0.34, 0.18, 0.53, 0.05, silver ? 'white' : 'body', acc);
      k.add(Box(0.24, 0.2, 0.2), '#3b3f4a', { p: [0, 0.18, 0] }); k.glow(Box(0.16, 0.06, 0.02), gl, { p: [0, 0.2, 0.105] }, 2.6);
      k.add(Cyl(0.04, 0.05, 0.4, 6), 'dark', { p: [0.25, 0.75, -0.2] });
      lamp(k, 0.25, 0.98, -0.2, gl, 0.05, 3);
      a.add(Tor(0.2, 0.025, 3, 10), met, { r: [Math.PI / 2, 0, 0] }).add(Box(0.42, 0.02, 0.04), met, {});
      return { piv: [0, 1.02, 0.05], axis: 'y', rate: 1.8 };
    }
    k.add(Cyl(0.1, 0.16, 0.5, 6), 'dark', { p: [0, 0.25, 0] }).add(Cyl(0.2, 0.2, 0.06, 8), 'gold', { p: [0, 0.5, 0] });
    k.glow(Ico(0.12, 0), '#ffffff', { p: [0, 0.7, 0] }, 3.4);
    for (let i = 0; i < 8; i++) { const an = (i / 8) * TAU; a.add(Box(0.22, 0.02, 0.13), met, { p: [Math.cos(an) * 0.42, 0, Math.sin(an) * 0.42], r: [0.5, -an, 0, 'YXZ'] }); a.glow(Oct(0.025), silver ? '#bff4ff' : '#ffe08a', { p: [Math.cos(an) * 0.3, 0, Math.sin(an) * 0.3] }, 3); }
    a.add(Tor(0.3, 0.02, 3, 16), met, { r: [Math.PI / 2, 0, 0] });
    return { piv: [0, 0.7, 0], axis: 'y', rate: 0.9 };
  }

  // ---- hydrogen (Jupiter orbit): ram scoops that dip toward the cloud tops (+Y = away from the planet)
  function famHydrogen(k, a, t) {
    const acc = TIER_ACC[t], gl = TIER_GLOW[t], s = 1 + t * 0.12;
    k.add(Cyl(0.13 * s, 0.13 * s, 0.4 * s, 7), 'white', { p: [0, 0.1, 0] }).add(Cyl(0.14 * s, 0.14 * s, 0.05, 7), acc, { p: [0, 0.2, 0] });
    k.add(Cone(0.26 * s, 0.32 * s, 8, true), '#6ec3ff', { p: [0, -0.24 * s, 0] }).add(Tor(0.26 * s, 0.025, 3, 10), 'steel', { p: [0, -0.4 * s, 0], r: [Math.PI / 2, 0, 0] });
    wings(k, 0.35 + t * 0.06, 0.18, 0, t >= 4 ? '#d9a23a' : '#2f5fb8');
    lamp(k, 0, 0.36 * s, 0, gl, 0.04, 3);
    if (t >= 1) for (let i = 0; i < 2; i++) k.glow(Tor(0.17 * s, 0.022, 3, 10), gl, { p: [0, -0.02 + i * 0.12, 0], r: [Math.PI / 2, 0, 0] }, 2.4);
    if (t >= 2) { k.add(Cyl(0.015, 0.015, 0.7, 4), 'dark', { p: [0.08, -0.7, 0] }); k.glow(Cone(0.04, 0.08, 6), gl, { p: [0.08, -1.06, 0], r: [Math.PI, 0, 0] }, 2.6); }
    if (t >= 3) for (const sx of [-1, 1]) { k.add(Cyl(0.08, 0.08, 0.26, 6), 'white', { p: [sx * 0.24, -0.06, 0.12] }); k.add(Cone(0.14, 0.18, 8, true), '#6ec3ff', { p: [sx * 0.24, -0.27, 0.12] }); }
    if (t === 4) { k.glow(Ico(0.1, 0), '#ffffff', { p: [0, 0.45, 0] }, 3.4); a.add(Tor(0.42, 0.04, 3, 16), 'gold', { r: [Math.PI / 2, 0, 0] }); for (let i = 0; i < 4; i++) a.add(Box(0.42, 0.02, 0.02), 'gold', { r: [0, (i * Math.PI) / 4, 0] }); return { piv: [0, 0.3, 0], axis: 'y', rate: 1.4, dip: 0.35 }; }
    a.add(Box(0.3 * s, 0.02, 0.05), 'steel', {}).add(Cone(0.06, 0.03, 8, true), 'chrome', { p: [0.14 * s, 0.03, 0], r: [Math.PI, 0, 0] });
    return { piv: [0, 0.34 * s, 0], axis: 'y', rate: 1.2, dip: 0.3 };
  }

  // ---- helium (Saturn's rings): skimmers and tankers cruising along the ring (+Z = travel direction)
  function famHelium(k, a, t) {
    const acc = TIER_ACC[t], gl = TIER_GLOW[t], col = '#ffb3e6';
    const nt = [1, 2, 3, 4, 4][t], len = 0.5 + t * 0.12;
    k.add(Box(0.16, 0.14, len), 'white', { p: [0, 0.1, 0] }).add(Box(0.18, 0.04, len * 0.9), acc, { p: [0, 0.19, 0] });
    for (let i = 0; i < nt; i++) {
      const x = (i % 2 ? 1 : -1) * 0.16, y = 0.1 + Math.floor(i / 2) * 0.2;
      k.add(Cyl(0.08, 0.08, len * 0.8, 7), col, { p: [x, y, 0], r: [Math.PI / 2, 0, 0] });
      for (const z of [-1, 1]) k.add(Ico(0.08, 0), col, { p: [x, y, z * len * 0.4] });
    }
    k.add(Box(0.14, 0.1, 0.14), 'white', { p: [0, 0.24, len * 0.42] }).add(Box(0.11, 0.04, 0.01), 'window', { p: [0, 0.26, len * 0.5] });
    k.add(Cone(0.08, 0.12, 8, true), 'bell', { p: [0, 0.1, -len * 0.56], r: [-Math.PI / 2, 0, 0] });
    k.glow(Cone(0.06, 0.24, 6), gl, { p: [0, 0.1, -len * 0.72], r: [-Math.PI / 2, 0, 0] }, 2.8);
    if (t !== 1) for (const s of [-1, 1]) k.add(Box(0.28 + t * 0.05, 0.02, 0.16), t === 4 ? 'gold' : 'steel', { p: [s * (0.3 + t * 0.03), 0.04, -0.05], r: [0, 0, s * -0.15] });
    if (t === 4) { for (let i = 0; i < 5; i++) k.add(Cone(0.035, 0.16, 4), 'gold', { p: [-0.16 + i * 0.08, 0.42, 0.02] }); k.glow(Oct(0.06), '#ffffff', { p: [0, 0.34, -0.1] }, 3.4); }
    a.add(Cone(0.08, 0.04, 8, true), 'chrome', { r: [Math.PI, 0, 0] }).glow(Oct(0.022), gl, { p: [0, 0.03, 0] }, 3);
    return { piv: [0, 0.28 + (nt > 2 ? 0.2 : 0), -len * 0.2], axis: 'y', rate: 2 };
  }

  // ---- ice (Pluto): picks, frost drills, glacier saws, cryo quarry, nitrogen lake pumps
  function famIce(k, a, t) {
    const acc = TIER_ACC[t], gl = TIER_GLOW[t], ice = '#bff4ff', frame = t === 4 ? 'gold' : '#dfe8f5';
    hexBase(k, 0.36 + t * 0.08, 0.07, '#7d8fb0');
    const blocks = [0, 1, 3, 5, 6][t];
    for (let i = 0; i < blocks; i++) k.add(Box(0.14, 0.12, 0.14), ice, { p: [0.36 + (i % 2) * 0.16, 0.13 + Math.floor(i / 2) * 0.13, -0.2 + (i % 3) * 0.02], r: [0, 0.2 * i, 0] });
    if (t === 2) {
      k.add(Box(0.5, 0.06, 0.12), frame, { p: [-0.05, 0.62, 0] });
      for (const s of [-1, 1]) k.add(Box(0.05, 0.6, 0.05), frame, { p: [s * 0.25 - 0.05, 0.33, 0] });
      k.add(Box(0.18, 0.12, 0.16), 'white', { p: [-0.05, 0.72, 0] }); lamp(k, -0.05, 0.82, 0, gl, 0.04, 3);
      a.add(Cyl(0.28, 0.28, 0.02, 12), 'chrome', { r: [0, 0, Math.PI / 2] });
      for (let i = 0; i < 12; i++) { const an = (i / 12) * TAU; a.add(Box(0.03, 0.06, 0.06), 'dark', { p: [0, Math.cos(an) * 0.29, Math.sin(an) * 0.29], r: [an, 0, 0] }); }
      return { piv: [-0.05, 0.34, 0], axis: 'x', rate: 5 };
    }
    const h = 0.55 + t * 0.18;
    for (let i = 0; i < 3; i++) { const an = (i / 3) * TAU; k.add(Box(0.04, h, 0.04), frame, { p: [Math.cos(an) * 0.18, h / 2, Math.sin(an) * 0.18], r: [Math.sin(an) * 0.22, 0, -Math.cos(an) * 0.22] }); }
    k.add(Cyl(0.1, 0.12, 0.12, 6), 'white', { p: [0, h, 0] });
    lamp(k, 0, h + 0.1, 0, t ? gl : '#ff3b30', 0.035, 3);
    if (t === 1) k.glow(Tor(0.1, 0.025, 3, 8), '#ff8a2a', { p: [0, 0.18, 0], r: [Math.PI / 2, 0, 0] }, 2.6);
    if (t >= 3) {
      k.add(Box(0.04, 0.04, 0.7), frame, { p: [0, h + 0.02, 0.3] }).add(Box(0.01, 0.3, 0.01), 'dark', { p: [0, h - 0.13, 0.62] }).add(Box(0.14, 0.12, 0.14), ice, { p: [0, h - 0.33, 0.62] });
      tank(k, 0.1, 0.3, -0.38, 0.07, 0.1, 'white', acc);
      for (let i = 0; i < 3; i++) k.glow(Box(0.08, 0.02, 0.02), gl, { p: [-0.38, 0.2 + i * 0.07, 0.205] }, 2.4);
    }
    if (t === 4) {
      k.add(Cyl(0.3, 0.3, 0.02, 10), '#9fdcff', { p: [-0.1, 0.075, -0.35] }); k.glow(Cyl(0.22, 0.22, 0.025, 10), '#bff4ff', { p: [-0.1, 0.08, -0.35] }, 1.6);
      dome(k, 0.16, 0.42, 0.07, 0.3, 'white'); k.glow(Oct(0.07), '#ffffff', { p: [0, h + 0.28, 0] }, 3.4);
    }
    bit(a, 0.08 + t * 0.012, 0.45 + t * 0.05, t === 4 ? 'gold' : 'chrome');
    return { piv: [0, 0.28, 0], axis: 'y', rate: 5 + t };
  }

  // ---- antimatter collider (Relic Station dock): a ring collider with a cyan beam inside
  function famCollider(k, a) {
    k.add(Cyl(0.85, 0.9, 0.08, 10), '#3b3f4a', { p: [0, 0.04, 0] });
    k.add(Tor(0.62, 0.09, 4, 16), 'steel', { p: [0, 0.22, 0], r: [Math.PI / 2, 0, 0] });
    for (let i = 0; i < 8; i++) {
      const an = (i / 8) * TAU;
      k.add(Box(0.2, 0.24, 0.16), i % 2 ? '#2d6b8a' : 'white', { p: [Math.cos(an) * 0.62, 0.22, Math.sin(an) * 0.62], r: [0, -an, 0] });
      k.add(Box(0.06, 0.16, 0.06), 'dark', { p: [Math.cos(an) * 0.62, 0.08, Math.sin(an) * 0.62] });
      lamp(k, Math.cos(an) * 0.62, 0.36, Math.sin(an) * 0.62, '#5cffe1', 0.03, 3);
    }
    k.add(Box(0.32, 0.36, 0.3), '#2a2e37', { p: [0.62, 0.26, 0] }).glow(Box(0.2, 0.08, 0.02), '#5cffe1', { p: [0.62, 0.3, 0.16] }, 2.6);
    tank(k, 0.12, 0.32, -0.15, 0.08, 0, 'white', '#5cffe1');
    a.glow(Tor(0.62, 0.035, 3, 24), '#5cffe1', { r: [Math.PI / 2, 0, 0] }, 2.6);
    for (let i = 0; i < 3; i++) { const an = (i / 3) * TAU; a.glow(Ico(0.05, 0), '#ffffff', { p: [Math.cos(an) * 0.62, 0, Math.sin(an) * 0.62] }, 3.4); }
    return { piv: [0, 0.22, 0], axis: 'y', rate: 3.2 };
  }

  const FAM_FN = {
    regolith: famRegolith, methane: famMethane, titanium: famTitanium,
    gold: (k, a, t) => famBelt(k, a, t, false), silver: (k, a, t) => famBelt(k, a, t, true),
    hydrogen: famHydrogen, helium: famHelium, ice: famIce, antimatter: famCollider,
  };
  const PLACE_KIND = { moon: 'surface', venus: 'cloud', mars: 'surface', asteroids: 'rock', jupiter: 'orbit', saturn: 'orbit', pluto: 'surface', station: 'dock' };
  const tplCache = {};
  const inst = {};                 // building id -> [rec]
  let nextAt = {}, ringFrames = {};
  function isSpaceMachine(id) { const b = BUILDINGS[id]; return b && b.place !== 'pad' && SPACE_PLACES.includes(b.place) && !!FAM_FN[b.fam]; }
  function getTpl(id) {
    if (tplCache[id]) return tplCache[id];
    const b = BUILDINGS[id];
    const k = K(), a = K(), ex = {};
    const cfg = FAM_FN[b.fam](k, a, b.tier - 1, ex) || {};
    const g = new THREE.Group();
    k.build(g);
    if (!a.empty) { const piv = new THREE.Group(); piv.name = 'spin'; piv.position.fromArray(cfg.piv || [0, 0, 0]); a.build(piv); g.add(piv); }
    if (ex.slide) { const s = new THREE.Group(); s.name = 'slide'; ex.slide.build(s); g.add(s); }
    g.userData.cfg = cfg;
    tplCache[id] = markShared(g);
    return g;
  }
  function machineScale(place) {
    const R = bodyR(place);
    if (place === 'asteroids') return 0.72;
    if (place === 'station') return clamp(R * 0.13, 0.45, 1.1);
    if (place === 'jupiter' || place === 'saturn') return clamp(R * 0.2, 0.6, 2.4);
    return clamp(R * 0.26, 0.26, 1.1);
  }
  /** Saturn ring frame: pivot quaternion (local +Y = ring normal) + radii, found from a RingGeometry child */
  function ringFrame(place) {
    if (ringFrames[place]) return ringFrames[place];
    const bd = body(place), R = bodyR(place);
    let ring = null;
    bd.traverse((o) => { if (!ring && o.isMesh && o.geometry && o.geometry.type === 'RingGeometry') ring = o; });
    const fr = { q: new Q(), rIn: R * 1.45, rOut: R * 2.0 };
    if (ring) {
      bd.updateWorldMatrix(true, true);
      const qb = bd.getWorldQuaternion(new Q()).invert();
      fr.q.copy(qb.multiply(ring.getWorldQuaternion(new Q()))).multiply(new Q().setFromAxisAngle(new V3(1, 0, 0), Math.PI / 2));
      const sb = bd.getWorldScale(new V3()).x || 1, sr = ring.getWorldScale(new V3()).x || 1;
      const pr = ring.geometry.parameters || {};
      if (pr.innerRadius) { fr.rIn = pr.innerRadius * sr / sb; fr.rOut = pr.outerRadius * sr / sb; }
    }
    ringFrames[place] = fr;
    return fr;
  }
  function stagger(id) {
    const d = Math.max(0, (nextAt[id] || 0) - G.time);
    nextAt[id] = G.time + d + 0.12;
    return d;
  }
  function spawnMachine(id, delay, fx) {
    const b = BUILDINGS[id], place = b.place, bd = body(place);
    const list = inst[id] || (inst[id] = []);
    if (!bd || !World.spot) return null;
    if (list.length >= CAPS[b.tier - 1]) {
      const r = pick(list);
      if (r && r.obj.visible) { boing(r.obj, 0.3, 0.6); if (fx) FX.sparkle(worldPosOf(r.obj, null, _a), { color: TIER_GLOW[b.tier - 1], count: 10, speed: 1.4, size: 0.06 }); }
      return null;
    }
    const tpl = getTpl(id).clone();
    const cfg = tpl.userData.cfg;
    const obj = new THREE.Group(), inner = new THREE.Group();
    obj.add(inner); inner.add(tpl);
    const R = bodyR(place);
    const rec = { id, obj, inner, cfg, spin: tpl.getObjectByName('spin'), slide: tpl.getObjectByName('slide'), phase: rand(0, TAU), lastPop: G.time + rand(0, 3), place, carrier: null };
    if (b.fam === 'helium') {
      // ride the ring: World ring slots live in the ring's own frame (ring plane = local XZ)
      const sp = World.spot(place, 'orbit');
      const frame = new THREE.Group(), carrier = new THREE.Group();
      if (sp && sp.parent !== bd) {
        sp.parent.add(frame);
        carrier.rotation.y = Math.atan2(-sp.pos.z, sp.pos.x);
        obj.position.set(Math.hypot(sp.pos.x, sp.pos.z), sp.pos.y + 0.05, 0);
      } else {
        const fr = ringFrame(place);
        frame.quaternion.copy(fr.q); bd.add(frame);
        carrier.rotation.y = rand(0, TAU);
        obj.position.set(rand(fr.rIn * 1.02, fr.rOut * 0.98), rand(-0.05, 0.05), 0);
      }
      frame.add(carrier);
      obj.rotation.y = Math.PI;
      carrier.add(obj);
      rec.carrier = carrier; rec.frame = frame; rec.carrierRate = 0.05 + Math.random() * 0.03;
    } else {
      let spot = World.spot(place, PLACE_KIND[place] || 'surface');
      let lift = 0;
      if (!spot && place === 'venus') { spot = World.spot('venus', 'surface'); lift = R * 0.25; }
      if (!spot) { tpl.removeFromParent(); return null; }
      const n = spot.normal.clone().normalize();
      obj.position.copy(spot.pos).addScaledVector(n, lift);
      alignToNormal(obj, n, rand(0, TAU));
      spot.parent.add(obj);
    }
    popIn(obj, { delay, scale: machineScale(place) * TIER_S[b.tier - 1], duration: fx ? 0.95 : 0.7 });
    list.push(rec);
    if (fx) {
      const g0 = gen;
      Tweens.after(delay + 0.03, () => {
        if (g0 !== gen || !obj.parent) return;
        juice(obj, { color: TIER_GLOW[b.tier - 1], dust: place === 'mars' ? '#d9805f' : place === 'pluto' ? '#dff6ff' : '#d9d2c2', size: machineScale(place) * 1.3 });
      });
    }
    return rec;
  }
  function removeMachine(id) {
    const list = inst[id];
    if (!list || !list.length) return;
    const r = list.pop();
    const o = r.obj, s0 = o.scale.x;
    FX.sparkle(worldPosOf(o, null, _a), { color: '#ffffff', count: 10, speed: 1.6, size: 0.06 });
    Tweens.add(0.35, (e) => o.scale.setScalar(Math.max(1e-4, s0 * (1 - e))), { ease: Ease.inQuad, onDone: () => { o.removeFromParent(); if (r.frame) r.frame.removeFromParent(); } });
  }
  // v2.1 animation LOD: machines on a body that is off-screen animate at 1/8 rate with the accumulated dt
  // (belts/ring places spread around their body, so they always animate)
  const lodAcc = {}, _ls = new THREE.Sphere();
  let lodF = 0;
  function placeSeen(place, cache) {
    if (cache[place] !== undefined) return cache[place];
    const bd = body(place), fr = World.frustum;
    let v = true;
    if (bd && fr && place !== 'asteroids' && place !== 'kuiper' && place !== 'saturn') {
      worldPosOf(bd, null, _ls.center);
      _ls.radius = bodyR(place) * 2.2 + 4;
      v = fr.intersectsSphere(_ls);
    }
    return (cache[place] = v);
  }
  function updateMachines(dt0, t) {
    lodF++;
    const cache = {};
    for (const id in inst) {
      const list = inst[id];
      if (!list.length) continue;
      lodAcc[id] = (lodAcc[id] || 0) + dt0;
      if (!placeSeen(BUILDINGS[id].place, cache) && (lodF & 7) !== 0) continue;
      const dt = lodAcc[id];
      lodAcc[id] = 0;
      const on = Economy.isActive(id), eff = on ? (G.eff[id] ?? 1) : 0, sp = 0.12 + 0.88 * eff;
      for (const r of list) {
        const c = r.cfg;
        if (r.spin) r.spin.rotation[c.axis || 'y'] += dt * (c.rate || 1) * sp;
        if (c.bob) r.inner.position.y = Math.sin(t * 1.4 + r.phase) * c.bob * (on ? 1 : 0.3);
        if (c.dip) r.inner.position.y = -c.dip * (0.5 + 0.5 * Math.sin(t * 0.45 + r.phase)) * (on ? 1 : 0.2);
        if (c.sway) r.inner.rotation.y = Math.sin(t * 0.5 + r.phase) * c.sway * sp;
        if (r.carrier) r.carrier.rotation.y += dt * r.carrierRate * sp;
        if (r.slide && c.slide) {
          const s = c.slide, k = ((t + r.phase) / s.period) % 1, e = k < 0.75 ? Ease.inQuad(k / 0.75) : 1;
          r.slide.position.set(lerp(s.from[0], s.to[0], e), lerp(s.from[1], s.to[1], e), lerp(s.from[2], s.to[2], e));
          r.slide.visible = k < 0.75;
          r.slide.rotation.x = -0.45;
        }
      }
    }
  }

  // ------------------------------------------------------------ Relic Station monuments (9 original designs)
  // Each builder: (k static, a animated pivot, x extras{}) -> {piv, axis, rate, h, w}. h = full height, w = footprint.
  const MON_BUILD = {
    gilded(k, a) {
      k.add(Box(1.3, 0.16, 1.3), '#e9e2cf', { p: [0, 0.08, 0] }).add(Box(1.0, 0.16, 1.0), '#d8cfb6', { p: [0, 0.24, 0] }).add(Box(0.72, 0.14, 0.72), 'gold', { p: [0, 0.39, 0] });
      k.add(Cyl(0.15, 0.3, 2.1, 4), 'gold', { p: [0, 1.5, 0], r: [0, Math.PI / 4, 0] });
      k.glow(Cone(0.16, 0.34, 4), '#fff1b0', { p: [0, 2.72, 0], r: [0, Math.PI / 4, 0] }, 3.2);
      for (let i = 0; i < 4; i++) {
        const an = (i * Math.PI) / 2;
        for (let j = 0; j < 4; j++) { const rr = 0.215 - j * 0.026; k.glow(Box(0.08, 0.05, 0.012), '#ffd35a', { p: [Math.sin(an) * rr, 0.75 + j * 0.42, Math.cos(an) * rr], r: [0.07, an, 0, 'YXZ'] }, 2.4); }
        const cx = Math.sin(an + Math.PI / 4) * 0.82, cz = Math.cos(an + Math.PI / 4) * 0.82;
        k.add(Cyl(0.05, 0.08, 0.55, 4), '#e9e2cf', { p: [cx, 0.43, cz], r: [0, Math.PI / 4, 0] }); k.glow(Oct(0.05), '#ffd35a', { p: [cx, 0.76, cz] }, 3);
      }
      a.add(Tor(0.55, 0.035, 3, 18), 'gold', { r: [Math.PI / 2, 0, 0] }).add(Tor(0.44, 0.03, 3, 18), 'gold', { p: [0, 0.4, 0], r: [Math.PI / 2 + 0.35, 0, 0] });
      for (let i = 0; i < 3; i++) { const an = (i / 3) * TAU; a.glow(Oct(0.045), '#fff1b0', { p: [Math.cos(an) * 0.55, 0, Math.sin(an) * 0.55] }, 3); }
      return { piv: [0, 1.5, 0], axis: 'y', rate: 0.6, h: 2.9, w: 1.3 };
    },
    ember(k, a, x) {
      k.add(Box(1.2, 0.18, 1.2), '#4a3328', { p: [0, 0.09, 0] }).add(Cyl(0.5, 0.6, 0.2, 8), '#6b4632', { p: [0, 0.28, 0] });
      for (let i = 0; i < 3; i++) { const an = (i / 3) * TAU; k.metal(Box(0.08, 1.2, 0.08), '#9a6232', { p: [Math.cos(an) * 0.42, 0.85, Math.sin(an) * 0.42], r: [Math.sin(an) * -0.3, 0, Math.cos(an) * 0.3] }); }
      k.metal(Cyl(0.78, 0.36, 0.5, 8), '#9a6232', { p: [0, 1.55, 0] }).metal(Tor(0.78, 0.05, 3, 16), '#ffb14a', { p: [0, 1.8, 0], r: [Math.PI / 2, 0, 0] });
      for (let i = 0; i < 9; i++) { const an = i * 2.4, rr = 0.15 + (i % 3) * 0.18; k.glow(Oct(0.1 + (i % 2) * 0.04), i % 2 ? '#ff6a2b' : '#ffb347', { p: [Math.cos(an) * rr, 1.82, Math.sin(an) * rr], r: [i, i * 2, 0] }, 2.6); }
      for (let i = 0; i < 4; i++) { const an = (i / 4) * TAU + 0.4; k.glow(Box(0.06, 0.18, 0.02), '#ff8a2a', { p: [Math.cos(an) * 0.62, 0.28, Math.sin(an) * 0.62], r: [0, -an + Math.PI / 2, 0] }, 2.4); }
      a.glow(Cone(0.42, 1.0, 6), '#ff6a2b', { p: [0, 0.5, 0] }, 2.2).glow(Cone(0.28, 1.25, 6), '#ffb347', { p: [0.06, 0.62, 0.04], r: [0, 0.5, 0] }, 2.6).glow(Cone(0.14, 0.9, 5), '#fff3c4', { p: [0, 0.45, 0] }, 3.4);
      x.flicker = true; x.embers = [0, 2.3, 0];
      return { piv: [0, 1.82, 0], axis: 'y', rate: 1.4, h: 3.0, w: 1.6 };
    },
    circuit(k, a) {
      const C = '#2c3440', T = '#49f2ff';
      const tiers = [[1.0, 0.5, 0.25], [0.8, 0.5, 0.75], [0.6, 0.55, 1.27], [0.42, 0.6, 1.85]];
      for (const [w, h, y] of tiers) {
        k.add(Box(w, h, w), C, { p: [0, y, 0] }).add(Box(w + 0.04, 0.04, w + 0.04), '#46526a', { p: [0, y + h / 2, 0] });
        for (let f = 0; f < 4; f++) {
          const an = (f * Math.PI) / 2, d = w / 2 + 0.006;
          k.glow(Box(0.025, h * 0.8, 0.01), T, { p: [Math.sin(an) * d + Math.cos(an) * w * 0.22, y, Math.cos(an) * d - Math.sin(an) * w * 0.22], r: [0, an, 0] }, 2.4);
          k.glow(Box(w * 0.5, 0.025, 0.01), T, { p: [Math.sin(an) * d - Math.cos(an) * w * 0.05, y + h * 0.18, Math.cos(an) * d + Math.sin(an) * w * 0.05], r: [0, an, 0] }, 2.4);
          k.glow(Box(0.06, 0.06, 0.012), '#ffffff', { p: [Math.sin(an) * d - Math.cos(an) * w * 0.3, y + h * 0.18, Math.cos(an) * d + Math.sin(an) * w * 0.3], r: [0, an, 0] }, 2.8);
        }
      }
      k.add(Cone(0.24, 0.75, 4), C, { p: [0, 2.52, 0], r: [0, Math.PI / 4, 0] }).glow(Oct(0.09), T, { p: [0, 2.96, 0] }, 3.4);
      a.glow(Tor(0.62, 0.025, 3, 4), T, { r: [Math.PI / 2, 0, Math.PI / 4] }, 2.6).glow(Tor(0.5, 0.02, 3, 4), '#ffffff', { p: [0, -0.9, 0], r: [Math.PI / 2, 0, 0] }, 2.2);
      return { piv: [0, 2.1, 0], axis: 'y', rate: 0.8, h: 3.05, w: 1.1 };
    },
    meteor(k, a) {
      k.add(Cyl(0.55, 0.72, 0.3, 8), '#3b3346', { p: [0, 0.15, 0] }).metal(Cyl(0.06, 0.1, 1.25, 6), '#8f7bb8', { p: [0, 0.9, 0] });
      k.add(Ico(0.34, 1), '#b07cff', { p: [0, 1.75, 0] }).glow(Tor(0.48, 0.02, 3, 20), '#d6b8ff', { p: [0, 1.75, 0], r: [Math.PI / 2, 0, 0] }, 2.4);
      for (let i = 0; i < 6; i++) { const an = (i / 6) * TAU; k.glow(Oct(0.035), '#d6b8ff', { p: [Math.cos(an) * 0.64, 0.31, Math.sin(an) * 0.64] }, 2.8); }
      const tilts = [0.25, -0.5, 0.9];
      tilts.forEach((tl, i) => {
        const len = 0.75 + i * 0.22, m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(tl, (i * TAU) / 3, 0, 'YXZ'));
        a.metal(Box(len, 0.03, 0.03), '#8f7bb8', { p: [len / 2, 0, 0], m });
        a.add(Ico(0.13 + i * 0.03, 0), '#5a3d7a', { p: [len, 0, 0], r: [i, i, 0], m }).glow(Oct(0.05), '#ff7ef0', { p: [len, 0.17, 0], m }, 3);
      });
      return { piv: [0, 1.75, 0], axis: 'y', rate: 0.7, h: 2.6, w: 1.4 };
    },
    signal(k, a, x) {
      k.add(Box(0.95, 0.28, 0.95), 'white', { p: [0, 0.14, 0] }).add(Box(1.0, 0.05, 1.0), '#2f5fb8', { p: [0, 0.3, 0] });
      k.add(Cyl(0.16, 0.24, 1.1, 6), 'white', { p: [0, 0.85, 0] }).glow(Box(0.1, 0.04, 0.01), '#7ff6ff', { p: [0, 0.6, 0.2] }, 2.4);
      const dm = new THREE.Matrix4().makeRotationX(-0.55);
      a.add(Box(0.3, 0.2, 0.3), '#cfd8e8', {}).add(Cyl(0.95, 0.24, 0.3, 14), 'white', { p: [0, 0.32, 0], m: dm }).add(Cyl(0.84, 0.84, 0.02, 14), '#c4cedc', { p: [0, 0.475, 0], m: dm });
      a.glow(Tor(0.93, 0.03, 3, 24), '#7ff6ff', { p: [0, 0.47, 0], r: [Math.PI / 2, 0, 0], m: dm }, 2.6);
      for (let i = 0; i < 3; i++) { const an = (i / 3) * TAU; a.add(Box(0.025, 0.85, 0.025), 'steel', { p: [Math.cos(an) * 0.36, 0.85, Math.sin(an) * 0.36], r: [Math.sin(an) * 0.4, 0, -Math.cos(an) * 0.4], m: dm }); }
      a.glow(Oct(0.09), '#ffffff', { p: [0, 1.28, 0], m: dm }, 3.4);
      x.pulse = [0, 2.4, 0];
      return { piv: [0, 1.42, 0], axis: 'y', rate: 0.25, h: 2.7, w: 1.9 };
    },
    thruster(k, a) {
      const D = '#3a3f4f';
      k.add(Box(2.1, 0.16, 0.7), '#4a5063', { p: [0, 0.08, 0] });
      for (const s of [-1, 1]) {
        k.add(Box(0.34, 1.9, 0.46), D, { p: [s * 0.85, 1.1, 0] }).add(Box(0.4, 0.12, 0.52), '#ff4fd8', { p: [s * 0.85, 0.3, 0] });
        for (let i = 0; i < 4; i++) k.glow(Box(0.04, 0.16, 0.012), '#ff4fd8', { p: [s * 0.85, 0.7 + i * 0.32, 0.236] }, 2.4);
      }
      for (let i = 0; i <= 6; i++) { const an = (i / 6) * Math.PI; k.add(Box(0.42, 0.3, 0.5), D, { p: [Math.cos(an) * 0.85, 2.05 + Math.sin(an) * 0.62, 0], r: [0, 0, an + Math.PI / 2] }); }
      for (const xx of [-0.4, 0, 0.4]) { k.metal(Cone(0.17, 0.3, 10, true), '#565a66', { p: [xx, 2.35, 0] }); k.add(Cyl(0.08, 0.1, 0.2, 8), D, { p: [xx, 2.6, 0] }); }
      for (const xx of [-0.4, 0, 0.4]) {
        a.glow(Cone(0.15, 0.9, 8), '#ff4fd8', { p: [xx, -0.45, 0], r: [Math.PI, 0, 0] }, 2.4).glow(Cone(0.08, 0.6, 6), '#ffffff', { p: [xx, -0.3, 0], r: [Math.PI, 0, 0] }, 3);
      }
      return { piv: [0, 2.2, 0], axis: null, rate: 0, flick: true, h: 2.95, w: 2.1 };
    },
    antimatter(k, a) {
      k.add(Cyl(0.75, 0.85, 0.22, 8), '#2a2e37', { p: [0, 0.11, 0] }).add(Cyl(0.6, 0.6, 0.06, 8), '#3d4658', { p: [0, 0.25, 0] });
      const s = 1.1, y0 = 0.3;
      for (const [ax, bx, cx] of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
        for (const u of [-1, 1]) for (const v of [-1, 1]) {
          const p = ax ? [0, y0 + s / 2 + u * s / 2, v * s / 2] : bx ? [u * s / 2, y0 + s / 2, v * s / 2] : [u * s / 2, y0 + s / 2 + v * s / 2, 0];
          k.metal(Box(ax ? s : 0.06, bx ? s : 0.06, cx ? s : 0.06), '#c4cad3', { p });
        }
      }
      for (const u of [-1, 1]) for (const v of [-1, 1]) for (const w of [-1, 1]) k.glow(Oct(0.07), '#5cffe1', { p: [u * s / 2, y0 + s / 2 + v * s / 2, w * s / 2] }, 3);
      k.add(Box(s + 0.2, 0.08, s + 0.2), '#3d4658', { p: [0, y0 + s + 0.04, 0] }).glow(Oct(0.1), '#5cffe1', { p: [0, y0 + s + 0.25, 0] }, 3.2);
      a.glow(Ico(0.22, 1), '#5cffe1', {}, 2.6).glow(Ico(0.12, 0), '#ffffff', {}, 3.4);
      a.glow(Tor(0.36, 0.018, 3, 20), '#5cffe1', { r: [0.6, 0, 0] }, 2.6).glow(Tor(0.4, 0.018, 3, 20), '#9ffff0', { r: [-0.7, 0.4, 0] }, 2.6);
      return { piv: [0, y0 + s / 2, 0], axis: 'y', rate: 1.6, h: 1.8, w: 1.4 };
    },
    portal(k, a) {
      k.add(Box(1.6, 0.2, 0.7), '#3a3352', { p: [0, 0.1, 0] });
      for (const s of [-1, 1]) k.add(Box(0.24, 0.7, 0.36), '#4b3f75', { p: [s * 0.72, 0.5, 0], r: [0, 0, s * 0.25] });
      k.metal(Tor(0.98, 0.15, 4, 16), '#6b4bd8', { p: [0, 1.28, 0] });
      for (let i = 0; i < 8; i++) { const an = (i / 8) * TAU; k.glow(Box(0.12, 0.2, 0.34), '#c79bff', { p: [Math.cos(an) * 0.98, 1.28 + Math.sin(an) * 0.98, 0], r: [0, 0, an] }, 2.6); }
      swirl(a, 0.84, '#7a4bff', '#e0c8ff', 14);
      return { piv: [0, 1.28, 0], axis: 'z', rate: 1.8, h: 2.45, w: 1.6 };
    },
    stargate(k, a, x) {
      const D = '#3a4052';
      k.add(Box(3.0, 0.24, 1.1), '#4a5063', { p: [0, 0.12, 0] }).add(Box(2.2, 0.12, 0.9), '#2f3443', { p: [0, 0.3, 0] });
      for (const s of [-1, 1]) k.add(Box(0.36, 1.0, 0.6), D, { p: [s * 1.15, 0.78, 0], r: [0, 0, s * 0.35] });
      k.metal(Tor(1.75, 0.24, 4, 20), '#59617a', { p: [0, 2.1, 0] }).glow(Tor(1.5, 0.03, 3, 40), '#7ff6ff', { p: [0, 2.1, 0] }, 2.4);
      for (let i = 0; i < 9; i++) { const an = (i / 9) * TAU + Math.PI / 2; k.add(Box(0.3, 0.36, 0.56), D, { p: [Math.cos(an) * 1.78, 2.1 + Math.sin(an) * 1.78, 0], r: [0, 0, an] }); k.glow(Cone(0.1, 0.2, 3), '#ffb347', { p: [Math.cos(an) * 1.98, 2.1 + Math.sin(an) * 1.98, 0.2], r: [0, 0, an - Math.PI / 2] }, 3); }
      x.gate = true;
      return { piv: [0, 2.1, 0], axis: null, rate: 0, h: 4.0, w: 3.0 };
    },
  };
  /** spiral disc of alternating glow wedges (portal / gate event horizon), lying in the XY plane */
  function swirl(kk, r, c1, c2, n) {
    for (let i = 0; i < n; i++) {
      const g = new THREE.CircleGeometry(r, 3, (i / n) * TAU, (TAU / n) * 1.02);
      kk.glow(g, i % 2 ? c1 : c2, { r: [0, 0, i * 0.08] }, i % 2 ? 1.15 : 1.5);
    }
    kk.glow(new THREE.CircleGeometry(r * 0.35, 10), '#ffffff', { p: [0, 0, 0.01] }, 1.9);
    for (let i = 0; i < 6; i++) { const an = (i / 6) * TAU; kk.glow(Box(r * 0.5, 0.04, 0.01), c2, { p: [Math.cos(an) * r * 0.45, Math.sin(an) * r * 0.45, 0.012], r: [0, 0, an + 0.9] }, 2.6); }
  }
  const mons = {};            // id -> {obj, state, mat, spin, cfg, x, gatePortal}
  function slotInfo(i) {
    const st = body('station');
    if (!st) return null;
    const R = bodyR('station');
    const s = World.stationSlots && World.stationSlots[i];
    const def = R * 0.17;
    if (s) {
      if (s.isObject3D) return { parent: s, pos: new V3(), normal: new V3(0, 1, 0), scale: s.userData.size || def };
      if (s.pos) return { parent: s.parent || st, pos: s.pos.clone(), normal: (s.normal || UP).clone().normalize(), scale: s.size || s.scale || def };
      if (s.isVector3) return { parent: st, pos: s.clone(), normal: s.clone().normalize(), scale: def };
    }
    const fl = MONUMENTS[MONUMENT_ORDER[i]].floor;
    let dir;
    if (fl >= 3) dir = new V3(0, 1, 0);
    else { const j = i % 4, y = fl === 2 ? 0.75 : 0.2; dir = new V3(Math.cos(j * Math.PI / 2 + (fl === 2 ? 0.78 : 0)), y, Math.sin(j * Math.PI / 2 + (fl === 2 ? 0.78 : 0))).normalize(); }
    return { parent: st, pos: dir.clone().multiplyScalar(R), normal: dir, scale: def };
  }
  function buildMonumentModel(id, state) {
    const k = K(), a = K(), x = {};
    if (state === 1) { k.clipY = 0.01; }
    const cfg = MON_BUILD[id](k, a, x);
    const g = new THREE.Group();
    const mat = M.vcGlow.clone();
    if (state === 1) {
      // half-built: real structure clipped at ~45% height + scaffolding and a crane
      const k2 = K(); k2.clipY = cfg.h * 0.45;
      MON_BUILD[id](k2, K(), {});
      k2.build(g, mat);
      const sk = K(), w = cfg.w * 0.62 + 0.15, h = cfg.h * 0.62;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) sk.add(Box(0.05, h, 0.05), 'yellow', { p: [sx * w, h / 2, sz * w * 0.7] });
      for (const y of [h * 0.35, h * 0.7, h]) {
        sk.add(Box(w * 2, 0.04, 0.05), 'orange', { p: [0, y, w * 0.7] }).add(Box(w * 2, 0.04, 0.05), 'orange', { p: [0, y, -w * 0.7] });
        sk.add(Box(0.05, 0.04, w * 1.4), 'orange', { p: [w, y, 0] }).add(Box(0.05, 0.04, w * 1.4), 'orange', { p: [-w, y, 0] });
        sk.add(Box(w * 2, 0.025, 0.25), '#c9a36a', { p: [0, y + 0.03, w * 0.7 - 0.12] });
      }
      sk.add(Box(0.07, h * 1.35, 0.07), 'yellow', { p: [w + 0.2, h * 0.67, 0] }).add(Box(w * 1.6, 0.06, 0.07), 'yellow', { p: [w + 0.2 - w * 0.6, h * 1.35, 0] });
      sk.add(Box(0.012, 0.4, 0.012), 'dark', { p: [0.2, h * 1.35 - 0.2, 0] }).add(Box(0.14, 0.1, 0.14), 'orange', { p: [0.2, h * 1.35 - 0.42, 0] });
      sk.glow(Oct(0.05), '#ff3b30', { p: [w + 0.2, h * 1.35 + 0.08, 0] }, 3);
      sk.build(g);
      return { g, mat, cfg, x: {}, spin: null };
    }
    k.build(g, mat);
    let spin = null;
    if (!a.empty) { spin = new THREE.Group(); spin.position.fromArray(cfg.piv); a.build(spin, mat); g.add(spin); }
    let gate = null;
    if (x.gate) {
      gate = new THREE.Group(); gate.position.fromArray(cfg.piv);
      const sk = K(); swirl(sk, 1.48, '#2e7bff', '#bff4ff', 18); sk.build(gate);
      g.add(gate);
    }
    return { g, mat, cfg, x, spin, gate };
  }
  function setMonument(id, state, animate) {
    const i = MONUMENT_ORDER.indexOf(id);
    const old = mons[id];
    if (old && old.state === state) return;
    if (old) {
      const o = old.obj, s0 = o.scale.x;
      Tweens.add(0.25, (e) => o.scale.setScalar(Math.max(1e-4, s0 * (1 - e))), { onDone: () => { o.removeFromParent(); disposeGeo(o); old.mat.dispose(); } });
      delete mons[id];
    }
    if (!state) return;
    const si = slotInfo(i);
    if (!si) return;
    const mm = buildMonumentModel(id, state);
    const obj = mm.g;
    obj.position.copy(si.pos);
    alignToNormal(obj, si.normal, MONUMENTS[id].floor >= 3 ? 0 : (i % 4) * 0.4);
    si.parent.add(obj);
    const sc = si.scale * (id === 'stargate' ? 1.25 : 1);
    popIn(obj, { delay: animate ? 0.05 : rand(0.05, 0.4), scale: sc, duration: animate ? 1.1 : 0.8 });
    const rec = { obj, state, mat: mm.mat, spin: mm.spin, cfg: mm.cfg, x: mm.x, gate: mm.gate, sc, phase: i * 0.7, emberT: 0, pulseT: rand(0, 2), open: 0 };
    mons[id] = rec;
    if (mm.gate) { mm.gate.scale.setScalar(animate ? 1e-3 : 1); rec.open = animate ? 0 : 1; }
    if (animate) {
      const g0 = gen;
      Tweens.after(0.12, () => {
        if (g0 !== gen || !obj.parent) return;
        juice(obj, { color: state === 2 ? '#ffe08a' : '#ffc22e', dust: '#cfc8b8', size: sc * 2.2, count: 26 });
        if (state === 2) {
          const wp = worldPosOf(obj, null, new V3()), n = _b.set(0, 1, 0).applyQuaternion(obj.getWorldQuaternion(_q1)).clone();
          FX.ring(wp.clone().addScaledVector(n, mm.cfg.h * sc * 0.5), n, { color: '#7ff6ff', radius: sc * 6, life: 1.1 });
          FX.sparkle(wp.clone().addScaledVector(n, mm.cfg.h * sc), { color: '#fff4a8', count: 30, speed: 3 * sc, size: 0.12 * sc });
          popup({ obj, offset: new V3(0, mm.cfg.h + 0.6, 0), text: MONUMENTS[id].name.toUpperCase() + ' ONLINE', color: '#ffe08a' });
          shake(0.15, 0.3);
        }
      });
      if (mm.gate) Tweens.add(1.6, (e) => { mm.gate.scale.setScalar(Math.max(1e-3, e)); mm.gate.rotation.z = (1 - e) * 6; rec.open = e; }, { delay: 1.0, ease: Ease.outBack });
    }
  }
  /** live monument change: complete builds go scaffold -> structure for a bit of construction theatre */
  function onMonument(e) {
    const cur = mons[e.id] ? mons[e.id].state : 0;
    if (e.state === 2 && cur === 0) {
      setMonument(e.id, 1, true);
      const g0 = gen;
      Tweens.after(1.0, () => { if (g0 === gen && G.monuments[e.id] === 2) setMonument(e.id, 2, true); });
    } else setMonument(e.id, e.state, true);
  }
  function updateMonuments(dt, t) {
    for (const id in mons) {
      const r = mons[id];
      if (r.state !== 2) continue;
      r.mat.color.setScalar(0.8 + 0.25 * Math.sin(t * 1.6 + r.phase));
      if (r.spin) {
        if (r.cfg.axis) r.spin.rotation[r.cfg.axis] += dt * r.cfg.rate;
        if (r.cfg.flick || r.x.flicker) { const f = 0.85 + 0.25 * Math.sin(t * 17 + r.phase) + 0.1 * Math.random(); r.spin.scale.set(1, f, 1); }
      }
      if (r.gate && r.open > 0.99) r.gate.rotation.z -= dt * 1.2;
      if (World.mode === 'galaxy' || !r.obj.visible) continue;
      if (r.x.embers) {
        r.emberT -= dt;
        if (r.emberT <= 0) {
          r.emberT = 0.12;
          const p = toWorld(r.obj, _a.fromArray(r.x.embers)), n = _b.set(0, 1, 0).applyQuaternion(r.obj.getWorldQuaternion(_q1));
          FX.emit({ pos: p, dir: n, cone: 0.5, speed: 1.2 * r.sc, count: 1, life: 1.1, size: 0.07 * r.sc, sizeEnd: 0, color: '#ffb347', colorEnd: '#ff3b1e', glow: true, drag: 1 });
        }
      }
      if (r.x.pulse) {
        r.pulseT -= dt;
        if (r.pulseT <= 0) {
          r.pulseT = 2.4;
          const p = toWorld(r.obj, _a.fromArray(r.x.pulse)), n = _b.set(0, 1, 0).applyQuaternion(r.obj.getWorldQuaternion(_q1));
          FX.ring(p, n, { color: '#7ff6ff', radius: r.sc * 3.5, life: 1.2, opacity: 0.7 });
        }
      }
    }
  }

  // ------------------------------------------------------------ Helios Command modules + Matter Synthesizer beam
  const HELIOS_COL = { plasma: '#ff7ef0', emc: '#5cffe1', dyson: '#ffcf3a' };
  const helios = {};          // id -> {obj, mat, spin, lit}
  let lastBeam = -9, beamGeo = null;
  function buildHeliosModule(id, spot, i) {
    const col = HELIOS_COL[id] || '#ffffff', k = K(), a = K();
    k.add(Cyl(0.28, 0.28, 0.9, 8), 'white', { p: [0, 0.45, 0] }).add(Hemi(0.28, 8, 3), 'white', { p: [0, 0.9, 0] });
    k.add(Cyl(0.3, 0.3, 0.07, 8), '#2a2e37', { p: [0, 0.2, 0] }).add(Cyl(0.3, 0.3, 0.07, 8), '#2a2e37', { p: [0, 0.7, 0] });
    for (let j = 0; j < 4; j++) { const an = (j / 4) * TAU + 0.4; k.glow(Box(0.1, 0.14, 0.012), col, { p: [Math.sin(an) * 0.285, 0.45, Math.cos(an) * 0.285], r: [0, an, 0] }, 2.4); }
    for (const s of [-1, 1]) { k.add(Box(0.8, 0.025, 0.3), '#d9a23a', { p: [s * 0.75, 0.55, 0] }).add(Box(0.3, 0.035, 0.035), 'steel', { p: [s * 0.3, 0.55, 0] }); }
    if (id === 'plasma') k.glow(Ico(0.12, 0), col, { p: [0, 1.25, 0] }, 2.8).add(Cyl(0.03, 0.03, 0.3, 5), 'steel', { p: [0, 1.05, 0] });
    if (id === 'emc') k.glow(Cone(0.12, 0.3, 4), col, { p: [0, 1.15, 0] }, 2.8);
    if (id === 'dyson') for (let j = 0; j < 6; j++) { const an = (j / 6) * TAU; k.add(Cyl(0.09, 0.09, 0.02, 6), 'gold', { p: [Math.cos(an) * 0.2, 1.08, Math.sin(an) * 0.2], r: [0.5, -an, 0, 'YXZ'] }); }
    a.add(Tor(0.48, 0.035, 3, 14), 'steel', { r: [Math.PI / 2, 0, 0] });
    for (let j = 0; j < 4; j++) { const an = (j / 4) * TAU; a.glow(Oct(0.05), col, { p: [Math.cos(an) * 0.48, 0, Math.sin(an) * 0.48] }, 3); }
    const g = new THREE.Group(), mat = M.vcGlow.clone();
    k.build(g, mat);
    const spin = new THREE.Group(); spin.position.set(0, 0.45, 0); a.build(spin, mat); g.add(spin);
    g.position.copy(spot.pos);
    alignToNormal(g, spot.normal.clone().normalize(), i * 0.9);
    spot.parent.add(g);
    return { obj: g, mat, spin, lit: false, phase: i };
  }
  function buildHelios() {
    const hb = body('helios');
    if (!hb) return;
    const R = bodyR('helios');
    HELIOS_ORDER.forEach((id, i) => {
      let spot = World.spot ? World.spot('helios', 'module') : null;
      if (!spot) { const an = (i / 3) * TAU; const n = new V3(Math.cos(an), 0.35, Math.sin(an)).normalize(); spot = { parent: hb, pos: n.clone().multiplyScalar(R), normal: n }; }
      const h = buildHeliosModule(id, spot, i);
      popIn(h.obj, { delay: 0.1 + i * 0.08, scale: clamp(R * 0.28, 0.35, 1.6) });
      helios[id] = h;
      setHeliosLit(id, !!G.helios[id], false);
    });
  }
  function setHeliosLit(id, lit, fx) {
    const h = helios[id];
    if (!h) return;
    h.lit = lit;
    h.mat.color.setScalar(lit ? 1 : 0.12);
    if (fx && lit) {
      boing(h.obj, 0.35, 0.7);
      const g0 = gen;
      Tweens.after(0.05, () => { if (g0 === gen) juice(h.obj, { color: HELIOS_COL[id], dust: '#ffffff', size: h.obj.scale.x * 2.2, count: 24 }); });
      popup({ obj: h.obj, offset: new V3(0, 1.6, 0), text: HELIOS[id].name.toUpperCase(), color: HELIOS_COL[id] });
    }
  }
  function emcBeam(e) {
    if (World.mode === 'galaxy') return;
    const now = G.time;
    if (now - lastBeam < (e.auto ? 2.5 : 0.35)) return;
    lastBeam = now;
    const hb = body('helios'), sb = body('sun');
    if (!hb || !sb) return;
    const from = worldPosOf(hb, null, new V3()), to = worldPosOf(sb, null, new V3());
    const dir = to.clone().sub(from), dist = dir.length();
    if (dist < 1e-3) return;
    dir.divideScalar(dist);
    const start = from.clone().addScaledVector(dir, bodyR('helios') * 1.2), end = to.clone().addScaledVector(dir, -bodyR('sun') * 1.02);
    const len = start.distanceTo(end);
    if (!beamGeo) { beamGeo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true); }
    const col = (RES_INFO[e.res] && RES_INFO[e.res].color) || '#ffffff';
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(2.4), transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const m = new THREE.Mesh(beamGeo, mat);
    m.position.copy(start).add(end).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(UP, dir);
    m.renderOrder = 6;
    World.scene.add(m);
    const w0 = clamp(bodyR('helios') * 0.18, 0.12, 0.8);
    Tweens.add(0.75, (ee, k) => { const w = w0 * Math.sin(Math.PI * Math.min(1, k * 1.6)) + 0.02; m.scale.set(w, len * Math.min(1, k * 4), w); mat.opacity = 1 - k * k; },
      { onDone: () => { m.removeFromParent(); mat.dispose(); } });
    FX.sparkle(start, { color: col, count: 16, speed: 2.4, size: 0.12 });
    FX.ring(start, dir, { color: col, radius: 2.2, life: 0.5 });
    Tweens.after(0.2, () => FX.sparkle(end, { color: col, count: 12, speed: 3, size: 0.2 }));
    const h = helios.emc;
    if (h) boing(h.obj, 0.2, 0.4);
    if (!e.auto && e.amount > 0) popup({ pos: start.clone().addScaledVector(UP, 1.5), text: '+' + fmt(e.amount) + ' ' + (RES_INFO[e.res] ? RES_INFO[e.res].name : e.res), color: col });
  }
  function updateHelios(dt, t) {
    for (const id in helios) {
      const h = helios[id];
      h.spin.rotation.y += dt * (h.lit ? 1.4 : 0.15);
      if (h.lit) h.mat.color.setScalar(0.85 + 0.25 * Math.sin(t * 2.2 + h.phase));
    }
  }

  // ------------------------------------------------------------ Dyson: pending segment cloud, rings, swarms, spheres (children of the Sun)
  const PEND_CAP = 60, RING_CAP = 6, SWARM_CAP = 3, SPHERE_CAP = 2, RING_N = 40;
  const DY = { root: null, pend: null, rim: null, items: [], shown: 0, rings: [], swarms: [], spheres: [], flyers: 0 };
  let dyG = null;
  function dyAssets() {
    if (dyG) return dyG;
    const hex = new THREE.CylinderGeometry(0.5, 0.5, 0.07, 6);
    const rim = new THREE.TorusGeometry(0.5, 0.05, 3, 6); rim.rotateX(Math.PI / 2); rim.rotateY(Math.PI / 6);
    const dish = new THREE.ConeGeometry(0.5, 0.22, 6);
    const tri = new THREE.CylinderGeometry(1, 1, 1, 3);
    dyG = {
      hex, rim, dish, tri, dot: new THREE.OctahedronGeometry(0.22, 0),
      gold: new THREE.MeshStandardMaterial({ color: '#f7bb3e', flatShading: true, roughness: 0.34, metalness: 0.4, emissive: new THREE.Color('#ff9512'), emissiveIntensity: 0.38 }),
      shell: new THREE.MeshStandardMaterial({ color: '#f2b23a', flatShading: true, roughness: 0.3, metalness: 0.55, emissive: new THREE.Color('#ff8a12'), emissiveIntensity: 0.42 }),
      rimMat: glowMat('#ffcf5a', 2.4), dotMat: glowMat('#fff1b0', 3),
      band: new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffc24a').multiplyScalar(2), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
      edge: new THREE.LineBasicMaterial({ color: new THREE.Color('#ffc23a').multiplyScalar(1.6), transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
    };
    return dyG;
  }
  function IM(geo, mat, n, parent) {
    const m = new THREE.InstancedMesh(geo, mat, n);
    m.frustumCulled = false; m.count = 0; m.castShadow = false; m.receiveShadow = false;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    parent.add(m);
    return m;
  }
  const sunR = () => bodyR('sun');
  function pendItem(i) {
    let it = DY.items[i];
    if (it) return it;
    const r = mulberry32(77 + i * 131);
    it = { r: sunR() * (1.45 + 0.42 * r()), q: new Q().setFromEuler(new THREE.Euler(r() * 1.3 - 0.65, r() * TAU, r() * 1.3 - 0.65)),
      ph: r() * TAU, sp: (0.1 + r() * 0.1) * (r() < 0.2 ? -1 : 1), s: 1, spin: r() * TAU };
    DY.items[i] = it;
    return it;
  }
  function pendPos(i, out) { const it = pendItem(i); return out.set(Math.cos(it.ph) * it.r, 0, Math.sin(it.ph) * it.r).applyQuaternion(it.q); }
  function ensureDyRoot() {
    const sb = body('sun');
    if (!sb) return null;
    if (DY.root) return DY.root;
    dyAssets();
    DY.root = new THREE.Group();
    DY.root.name = 'dyson';
    sb.add(DY.root);
    DY.pend = IM(dyG.hex, dyG.gold, PEND_CAP, DY.root);
    DY.rim = IM(dyG.rim, dyG.rimMat, PEND_CAP, DY.root);
    return DY.root;
  }
  function setInst(mesh, i, p, q, s, sy = s) { _m4.compose(p, q, _s3.set(s, sy, s)); mesh.setMatrixAt(i, _m4); }
  function updatePending(dt) {
    const n = Math.min(G.dyson.segments, PEND_CAP), ps = sunR() * 0.13;
    for (let i = 0; i < n; i++) {
      const it = pendItem(i);
      it.ph += it.sp * dt * 0.4;
      pendPos(i, _a);
      _q1.setFromUnitVectors(UP, _b.copy(_a).normalize());
      _q2.setFromAxisAngle(UP, it.spin); _q1.multiply(_q2);
      const s = Math.max(1e-4, ps * it.s);
      setInst(DY.pend, i, _a, _q1, s); setInst(DY.rim, i, _a, _q1, s);
    }
    DY.pend.count = DY.rim.count = n;
    DY.pend.instanceMatrix.needsUpdate = DY.rim.instanceMatrix.needsUpdate = true;
    DY.shown = n;
  }
  /** a golden hex flies from Helios Command into the pending cloud */
  function flySegment(idx) {
    if (!ensureDyRoot()) return;
    const sb = body('sun'), hb = body('helios');
    const start = hb ? worldPosOf(hb, null, new V3()) : worldPosOf(sb, null, new V3()).add(new V3(sunR() * 4, sunR() * 2, 0));
    const into = idx < PEND_CAP;
    if (into) pendItem(idx).s = 0;
    const g = new THREE.Group();
    g.add(new THREE.Mesh(dyG.hex, dyG.gold), new THREE.Mesh(dyG.rim, dyG.rimMat));
    g.scale.setScalar(sunR() * 0.13);
    World.scene.add(g);
    const c1 = start.clone().add(new V3(0, sunR() * 2.2, 0)), tgt = new V3(), c2 = new V3();
    let trail = 0;
    const g0 = gen;
    Tweens.add(1.7, (e, k) => {
      if (g0 !== gen) return;
      sb.updateWorldMatrix(true, false);
      if (into) pendPos(idx, tgt); else pendPos(randInt(0, Math.max(0, DY.shown - 1)), tgt);
      tgt.applyMatrix4(DY.root.matrixWorld);
      c2.copy(tgt).add(_a.set(0, sunR() * 1.5, 0));
      bez(g.position, start, c1, c2, tgt, e);
      g.rotation.set(k * 9, k * 5, 0);
      trail += 1;
      if (trail % 2 === 0) FX.emit({ pos: g.position, count: 1, speed: 0.3, life: 0.8, size: sunR() * 0.03, sizeEnd: 0, color: '#ffe08a', colorEnd: '#ff8a2a', glow: true, drag: 2 });
    }, { ease: Ease.inOutCubic, onDone: () => {
      g.removeFromParent();
      if (g0 !== gen) return;
      FX.sparkle(tgt, { color: '#ffe08a', count: 18, speed: sunR() * 0.3, size: sunR() * 0.025 });
      FX.ring(tgt, _b.copy(tgt).sub(worldPosOf(sb, null, _c)).normalize(), { color: '#ffd36b', radius: sunR() * 0.35, life: 0.6 });
      if (into) { const it = pendItem(idx); Tweens.add(0.8, (ee) => { it.s = Math.max(1e-3, ee); }, { ease: Ease.outElastic }); }
    } });
  }
  function ringParams(i) {
    const r = mulberry32(4242 + i * 97);
    return { R: sunR() * (1.78 + 0.2 * i), rx: (i % 2 ? 1 : -1) * (0.28 + r() * 0.5), rz: r() * 0.9 - 0.45, ry: r() * TAU, sp: (0.05 + r() * 0.05) * (i % 2 ? -1 : 1) };
  }
  function buildRing(i, animate, starts) {
    const pr = ringParams(i);
    const grp = new THREE.Group(); grp.rotation.set(pr.rx, pr.ry, pr.rz);
    const spin = new THREE.Group(); grp.add(spin);
    DY.root.add(grp);
    const pm = IM(dyG.hex, dyG.gold, RING_N, spin), rm = IM(dyG.rim, dyG.rimMat, RING_N, spin);
    const bandGeo = new THREE.TorusGeometry(pr.R, sunR() * 0.014, 3, 72); bandGeo.rotateX(Math.PI / 2);
    const band = new THREE.Mesh(bandGeo, dyG.band); spin.add(band);
    const chord = (TAU * pr.R) / RING_N, ps = chord * 1.02;
    const tg = [];
    for (let j = 0; j < RING_N; j++) {
      const an = (j / RING_N) * TAU, p = new V3(Math.cos(an) * pr.R, 0, Math.sin(an) * pr.R);
      const q = new Q().setFromUnitVectors(UP, p.clone().normalize()).multiply(new Q().setFromAxisAngle(UP, Math.PI / 6));
      tg.push({ p, q, p0: null });
    }
    pm.count = rm.count = RING_N;
    const rec = { grp, spin, pm, rm, band, pr, tg, ps, anim: animate ? 0 : -1 };
    if (animate) {
      grp.updateWorldMatrix(true, true);
      tg.forEach((t, j) => {
        if (starts && starts[j]) t.p0 = spin.worldToLocal(starts[j].clone());
        else t.p0 = t.p.clone().multiplyScalar(2.3).add(randUnit(_a).multiplyScalar(pr.R * 0.4));
      });
      band.scale.setScalar(1e-3);
    }
    writeRing(rec, animate ? 0 : 99);
    DY.rings.push(rec);
    return rec;
  }
  function writeRing(rec, t) {
    let done = true;
    for (let j = 0; j < RING_N; j++) {
      const T = rec.tg[j];
      const k = clamp((t - j * 0.028) / 1.0, 0, 1);
      if (k < 1) done = false;
      if (T.p0 && k < 1) {
        const e = Ease.outBack(k);
        _a.copy(T.p0).lerp(T.p, e);
        setInst(rec.pm, j, _a, T.q, rec.ps * Math.max(0.3, k)); setInst(rec.rm, j, _a, T.q, rec.ps * Math.max(0.3, k));
      } else { setInst(rec.pm, j, T.p, T.q, rec.ps); setInst(rec.rm, j, T.p, T.q, rec.ps); }
    }
    rec.pm.instanceMatrix.needsUpdate = rec.rm.instanceMatrix.needsUpdate = true;
    return done;
  }
  function buildSwarm(j, animate) {
    const grp = new THREE.Group(); DY.root.add(grp);
    const planes = [];
    for (let p = 0; p < 5; p++) {
      const r = mulberry32(900 + j * 31 + p * 7);
      const tilt = new THREE.Group(); tilt.rotation.set(r() * 2 - 1, r() * TAU, r() * 2 - 1);
      const sp = new THREE.Group(); tilt.add(sp); grp.add(tilt);
      const N = 26, R = sunR() * (2.15 + 0.11 * p + 0.34 * j), s = sunR() * 0.07;
      const dm = IM(dyG.dish, dyG.gold, N, sp), gm = IM(dyG.dot, dyG.dotMat, N, sp);
      for (let i = 0; i < N; i++) {
        const an = (i / N) * TAU + r() * 0.1, rr = R * (1 + (r() - 0.5) * 0.06);
        _a.set(Math.cos(an) * rr, (r() - 0.5) * sunR() * 0.06, Math.sin(an) * rr);
        _q1.setFromUnitVectors(UP, _b.copy(_a).normalize().negate());
        setInst(dm, i, _a, _q1, s); setInst(gm, i, _b.copy(_a).multiplyScalar(0.985), _q1, s * 0.6);
      }
      dm.count = gm.count = N;
      dm.instanceMatrix.needsUpdate = gm.instanceMatrix.needsUpdate = true;
      planes.push({ tilt, sp, rate: (0.06 + r() * 0.06) * (r() < 0.3 ? -1 : 1) });
      if (animate) {
        tilt.scale.setScalar(1e-3);
        const g0 = gen;
        Tweens.add(0.9, (e) => tilt.scale.setScalar(Math.max(1e-3, e)), { delay: p * 0.22, ease: Ease.outElastic,
          onDone: () => { if (g0 === gen) FX.sparkle(worldPosOf(body('sun'), null, new V3()).add(randUnit(_a).multiplyScalar(R)), { color: '#ffe08a', count: 14, speed: 3, size: sunR() * 0.03 }); } });
      }
    }
    const rec = { grp, planes };
    DY.swarms.push(rec);
    return rec;
  }
  function buildSphere(m, animate) {
    const R = sunR() * (2.95 + 0.45 * m), r = mulberry32(555 + m * 17);
    const ico = new THREE.IcosahedronGeometry(1, 2);
    const pos = ico.getAttribute('position');
    const faces = [];
    const v0 = new V3(), v1 = new V3(), v2 = new V3(), c = new V3();
    for (let i = 0; i < pos.count; i += 3) {
      v0.fromBufferAttribute(pos, i); v1.fromBufferAttribute(pos, i + 1); v2.fromBufferAttribute(pos, i + 2);
      if (r() < 0.2) continue;                       // leave gaps so the Sun still shines through
      c.copy(v0).add(v1).add(v2).divideScalar(3);
      const n = c.clone().normalize(), t = v0.clone().sub(c), cr = t.length();
      t.normalize();
      const x = n.clone().cross(t);
      const q = new Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, n, t));
      faces.push({ p: n.clone().multiplyScalar(R), q, s: cr * R * 0.8, d: r() });
    }
    ico.dispose();
    const grp = new THREE.Group(); DY.root.add(grp);
    const mesh = IM(dyG.tri, dyG.shell, faces.length, grp);
    mesh.count = faces.length;
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(R * 1.01, 2)), dyG.edge);
    grp.add(edges);
    const rec = { grp, mesh, faces, R, anim: animate ? 0 : -1, th: sunR() * 0.05 };
    if (animate) edges.visible = false;
    writeSphere(rec, animate ? 0 : 99);
    DY.spheres.push(rec);
    return rec;
  }
  function writeSphere(rec, t) {
    let done = true;
    rec.faces.forEach((f, i) => {
      const k = clamp((t - f.d * 2.4) / 0.9, 0, 1);
      if (k < 1) done = false;
      const e = Ease.outBack(k);
      _a.copy(f.p).multiplyScalar(lerp(1.9, 1, e));
      setInst(rec.mesh, i, _a, f.q, Math.max(1e-3, f.s * Math.min(1, k * 1.5)), rec.th);
    });
    rec.mesh.instanceMatrix.needsUpdate = true;
    return done;
  }
  function buildDysonFromState() {
    if (!ensureDyRoot()) return;
    for (let i = 0; i < Math.min(G.dyson.rings, RING_CAP); i++) buildRing(i, false);
    for (let j = 0; j < Math.min(G.dyson.swarms, SWARM_CAP); j++) buildSwarm(j, false);
    for (let m = 0; m < Math.min(G.dyson.spheres, SPHERE_CAP); m++) buildSphere(m, false);
    DY.root.scale.setScalar(1e-3);
    popIn(DY.root, { delay: 0.15, duration: 1.0 });
  }
  function onDyson(e) {
    if (!ensureDyRoot()) return;
    const sb = body('sun'), sp = worldPosOf(sb, null, new V3());
    if (e.kind === 'segment') { flySegment(G.dyson.segments - 1); return; }
    const burst = (col) => {
      FX.ring(sp, _a.set(0, 1, 0), { color: col, radius: sunR() * 4, life: 1.2 });
      FX.sparkle(sp, { color: col, count: 40, speed: sunR() * 0.6, size: sunR() * 0.04, life: 1.2 });
      shake(0.25, 0.5);
    };
    if (e.kind === 'ring') {
      const i = e.count - 1;
      if (i >= RING_CAP) { const r = pick(DY.rings); if (r) boing(r.grp, 0.2, 0.7); burst('#ffd36b'); return; }
      // the consumed panels leave the pending cloud and snap into the ring
      const nowN = Math.min(G.dyson.segments, PEND_CAP), starts = [];
      sb.updateWorldMatrix(true, true);
      for (let j = nowN; j < DY.shown && starts.length < RING_N; j++) starts.push(pendPos(j, new V3()).applyMatrix4(DY.root.matrixWorld));
      buildRing(i, true, starts);
      Tweens.after(1.0 + RING_N * 0.028, () => burst('#ffd36b'));
      popup({ obj: sb, offset: new V3(0, sunR() * 2.4, 0), text: 'DYSON RING #' + e.count, color: '#ffd36b' });
    } else if (e.kind === 'swarm') {
      if (e.count - 1 < SWARM_CAP) buildSwarm(e.count - 1, true);
      burst('#ffe08a');
      popup({ obj: sb, offset: new V3(0, sunR() * 2.8, 0), text: 'DYSON SWARM #' + e.count, color: '#ffe08a' });
    } else if (e.kind === 'sphere') {
      if (e.count - 1 < SPHERE_CAP) buildSphere(e.count - 1, true);
      Tweens.after(3.2, () => burst('#ffffff'));
      popup({ obj: sb, offset: new V3(0, sunR() * 3.6, 0), text: 'DYSON SPHERE COMPLETE', color: '#fff4a8' });
    }
  }
  function updateDyson(dt, t) {
    if (!DY.root) return;
    updatePending(dt);
    for (const r of DY.rings) {
      r.spin.rotation.y += r.pr.sp * dt;
      if (r.anim >= 0) {
        r.anim += dt;
        r.band.scale.setScalar(Math.max(1e-3, smooth(0.6, 1.6, r.anim)));
        if (writeRing(r, r.anim)) { r.anim = -1; r.band.scale.setScalar(1); boing(r.grp, 0.12, 0.8); }
      }
    }
    for (const s of DY.swarms) for (const p of s.planes) p.sp.rotation.y += p.rate * dt;
    for (const s of DY.spheres) {
      s.grp.rotation.y += dt * 0.015;
      if (s.anim >= 0) {
        s.anim += dt;
        if (writeSphere(s, s.anim)) { s.anim = -1; s.grp.children[1].visible = true; boing(s.grp, 0.06, 0.9); }
      }
    }
    if (dyG) {
      dyG.shell.emissiveIntensity = 0.42 + 0.12 * Math.sin(t * 1.3) + (G.victory ? 0.1 : 0);
      dyG.edge.opacity = 0.22 + 0.08 * Math.sin(t * 2.1);
    }
  }

  // ------------------------------------------------------------ popups (<= ~2/s, facing machines near the camera)
  let popT = 1;
  function updatePopups(dt) {
    popT -= dt;
    if (popT > 0) return;
    popT = 0.5 + Math.random() * 0.25;
    if (World.mode === 'galaxy' || !World.camera) return;
    const ids = Object.keys(inst).filter((id) => inst[id].length && Economy.isActive(id));
    for (let tries = 0; tries < 5 && ids.length; tries++) {
      const id = pick(ids), r = pick(inst[id]);
      if (!r || !r.obj.visible || G.time - r.lastPop < 3) continue;
      const wp = worldPosOf(r.obj, null, _a);
      if (wp.distanceTo(World.camera.position) > bodyR(r.place) * 10 + 25) continue;
      _b.copy(wp).project(World.camera);
      if (Math.abs(_b.x) > 0.92 || Math.abs(_b.y) > 0.92 || _b.z > 1) continue;
      if (World.isFacingCamera && !ORBIT_PLACES[r.place] && r.place !== 'asteroids' && !World.isFacingCamera(wp, r.place)) continue;
      const res = BUILDINGS[id].res, amt = (Economy.unitProd(id)[res] || 0) * Math.min(20, G.time - r.lastPop);
      r.lastPop = G.time;
      if (!(amt > 0)) continue;
      popup({ obj: r.obj, offset: new V3(0, 1.3, 0), text: '+' + fmt(amt) + ' ' + RES_INFO[res].name, color: RES_INFO[res].color, icon: res });
      break;
    }
  }

  // ------------------------------------------------------------ HUD tabs: solar / helios / monuments
  const HELIOS_ORDER = Object.keys(HELIOS);
  const ui = { synthAmt: 1 };
  function injectCss() {
    if (document.getElementById('sp-css')) return;
    const css = [
      '.sp-tab{display:flex;flex-direction:column;gap:10px}',
      '.sp-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;justify-content:space-between}',
      '.sp-l{display:flex;align-items:center;gap:8px;min-width:0;flex:1 1 auto}',
      '.sp-btns{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;align-items:center}',
      '.sp-name{font-weight:700}',
      '.sp-big{font-size:1.1em;font-weight:800;letter-spacing:.02em}',
      '.sp-desc{font-size:.86em;line-height:1.35}',
      '.sp-card{display:flex;flex-direction:column;gap:6px}',
      '.sp-done{opacity:.82}',
      '.sp-off{opacity:.55;filter:saturate(.6)}',
      '.sp-check{color:#5cf2a0;font-weight:800}',
      '.sp-warn{color:#ffb547}',
      '.sp-presets{display:flex;gap:4px;flex-wrap:wrap}',
      '.sp-presets .of-btn.sel{outline:2px solid currentColor;outline-offset:1px}',
      '.sp-synth{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:6px 10px;align-items:center}',
      '.sp-synth .sp-res{display:flex;align-items:center;gap:6px;min-width:0}',
      '.sp-synth .sp-num{font-variant-numeric:tabular-nums;font-size:.85em;opacity:.8;text-align:right}',
      '.sp-sel{background:rgba(255,255,255,.07);color:inherit;border:1px solid rgba(255,255,255,.2);border-radius:8px;padding:5px 8px;font:inherit}',
      '.sp-floor-locked{opacity:.6}',
      '.sp-state{font-size:.72em;letter-spacing:.08em;text-transform:uppercase;font-weight:800;padding:2px 7px;border-radius:999px;background:rgba(255,255,255,.08)}',
      '.sp-state.s1{color:#ffc22e}.sp-state.s2{color:#5cf2a0}.sp-state.s0{opacity:.75}',
      '.sp-meter{display:flex;flex-direction:column;gap:3px}',
      '.sp-kvs{display:grid;grid-template-columns:1fr auto;gap:2px 10px;font-size:.88em}',
    ].join('\n');
    const st = document.createElement('style');
    st.id = 'sp-css';
    st.textContent = css;
    document.head.appendChild(st);
  }
  const H = (s, a, ...k) => UI.h(s, a, ...k);
  function resName(r) { return RES_INFO[r] ? RES_INFO[r].name : r; }
  function iconHtml(r) { return UI.resIcon(r); }
  function section(title, sub) {
    const s = H('div.of-section');
    s.appendChild(H('div.of-h', title));
    if (sub) s.appendChild(H('div.of-muted.sp-desc', sub));
    return s;
  }
  /** wire a rebuild-on-structure-change tab */
  function tabFns(buildFn, keyFn) {
    return {
      build(root) {
        root._spKey = keyFn();
        root._up = [];
        const wrap = H('div.sp-tab');
        buildFn(wrap, (fn) => root._up.push(fn));
        root.appendChild(wrap);
        for (const fn of root._up) fn();
      },
      update(root) {
        if (root._spKey !== keyFn()) { root.innerHTML = ''; this.build(root); return; }
        if (root._up) for (const fn of root._up) fn();
      },
    };
  }
  function flightProgress(p) {
    if (F && F.target === p) return clamp(F.t / T_DONE, 0, 1);
    return clamp((G.time - (G.launchTime[p] || G.time)) / 45, 0, 1);
  }
  // ---- solar
  function solarKey() {
    return [G.count.pad, G.rocket, Economy.flightActive() || '', Economy.isUnlocked('pad') ? 1 : 0,
      PLACE_ORDER.map((p) => (Economy.placeVisible(p) ? 'v' : '-') + (G.places[p] === true ? 'x' : G.places[p] === 'enroute' ? 'e' : '')).join('')].join('|');
  }
  function buildSolar(w, up) {
    // launch complex
    const lc = section('Launch Complex', 'Rockets are single-use: assemble one on the pad, fuel it, pick a destination.');
    const fuelTxt = H('span.sp-big'), fuelRate = H('span.of-muted');
    lc.appendChild(H('div.of-card.sp-card', H('div.sp-row', H('div.sp-l', H('span', { html: iconHtml('fuel') }), H('span.sp-name', 'Rocket Fuel')), H('div.sp-btns', fuelTxt, fuelRate))));
    up(() => { UI.text(fuelTxt, fmt(G.res.fuel) + ' / ' + fmt(G.cap.fuel)); UI.text(fuelRate, fmtRate(G.rate.fuel)); });
    if (G.count.pad < 1) {
      const card = H('div.of-card.sp-card', H('div.sp-row', H('span.sp-name', 'Launch Pad'), H('span.of-chip.bad', 'Not built')),
        H('div.of-muted.sp-desc', BUILDINGS.pad.desc));
      if (Economy.isUnlocked('pad')) card.appendChild(H('div.sp-row', UI.cost(Economy.costOf('pad')), UI.btn('Build Pad', () => Economy.buy('pad'))));
      else card.appendChild(H('div.of-muted.sp-desc', 'Research Rocketry to unlock the Launch Pad.'));
      lc.appendChild(card);
    } else {
      const fa = Economy.flightActive();
      const card = H('div.of-card.sp-card');
      card.appendChild(H('div.sp-row', H('span.sp-name', 'Launch Pad'), H('span.of-chip.ok', 'Operational')));
      if (fa) {
        const lbl = H('span.of-muted'), bar = UI.progress(0);
        card.appendChild(H('div.sp-meter', H('div.sp-row', H('span', 'Rocket en route to ', H('b', PLACES[fa].name)), lbl), bar));
        up(() => { const k = flightProgress(fa); UI.setProgress(bar, k); UI.text(lbl, Math.round(k * 100) + '%'); });
      } else if (G.rocket) {
        card.appendChild(H('div.sp-row', H('span', H('span.sp-check', 'READY '), 'Rocket stacked and waiting on the pad'), H('span.of-tag', 'Pick a destination')));
      } else {
        const rc = UI.cost(Economy.rocketCost());
        card.appendChild(H('div.sp-row', H('span', 'No rocket on the pad'), H('span.of-muted', 'Booster + tank + lander + capsule')));
        card.appendChild(H('div.sp-row', rc, UI.btn('Build Rocket', () => Economy.buildRocket())));
      }
      lc.appendChild(card);
    }
    w.appendChild(lc);
    // destinations
    const ds = section('Destinations', 'Each trip burns Rocket Fuel and the whole rocket. New worlds unlock resources and bonuses.');
    const list = H('div.of-list');
    let teaser = null;
    for (const p of PLACE_ORDER) {
      const P0 = PLACES[p], vis = Economy.placeVisible(p), done = G.places[p] === true, enr = G.places[p] === 'enroute';
      if (!vis && !done) { if (!teaser && Economy.techLevel('rocketry') > 0) teaser = p; continue; }
      if (done) {
        // explored: one compact row (name, what it gave, focus)
        const gave = [];
        if (P0.unlocks && P0.unlocks.length) gave.push(P0.unlocks.map(resName).join(' & '));
        if (P0.reward) gave.push(P0.reward);
        list.appendChild(H('div.of-card.sp-card.sp-done', H('div.sp-row', H('div.sp-l', H('span.sp-check', '✓'), H('span.sp-name', P0.name),
          gave.length ? H('span.of-muted.sp-desc', gave.join(' · ')) : null), UI.btn('Focus', () => { if (World.focus) World.focus(p); }, 'ghost.small'))));
        continue;
      }
      const card = H('div.of-card.sp-card');
      const status = enr ? H('span.of-chip', 'En route') : H('span.of-chip');
      card.appendChild(H('div.sp-row', H('div.sp-l', H('span.sp-name', P0.name), done ? H('span.sp-check', '✓') : null), status));
      card.appendChild(H('div.of-muted.sp-desc', P0.desc));
      const gains = [];
      if (P0.unlocks && P0.unlocks.length) gains.push('Unlocks ' + P0.unlocks.map(resName).join(' & '));
      if (P0.reward) gains.push(P0.reward);
      if (gains.length) card.appendChild(H('div.sp-desc', H('span.of-tag', done ? 'Gained' : 'Reward'), ' ', gains.join(' · ')));
      const btns = H('div.sp-btns');
      btns.appendChild(UI.btn('Focus', () => { if (World.focus) World.focus(p); }, 'ghost.small'));
      if (!done && !enr) {
        const ex = UI.btn('Launch', () => Economy.explore(p), 'primary');
        btns.appendChild(ex);
        up(() => {
          const ok = Economy.canExplore(p);
          ex.classList.toggle('sp-off', !ok);
          UI.text(status, ok ? 'Ready' : !G.rocket ? 'Needs rocket' : Economy.flightActive() ? 'Pad busy' : 'Needs fuel');
          status.classList.toggle('ok', ok); status.classList.toggle('bad', !ok);
        });
        card.appendChild(H('div.sp-row', UI.cost({ fuel: P0.fuel }), btns));
      } else card.appendChild(H('div.sp-row', H('span.of-muted.sp-desc', done ? 'Flag planted' : 'Flight in progress'), btns));
      list.appendChild(card);
    }
    ds.appendChild(list);
    if (teaser) ds.appendChild(H('div.of-card.sp-card.sp-off', H('div.sp-row', H('span.sp-name', 'Uncharted signal'), H('span.of-chip', '???')),
      H('div.of-muted.sp-desc', 'Explore ' + PLACES[teaser].req.map((q) => PLACES[q].name).join(' and ') + ' to reveal the next destination.')));
    w.appendChild(ds);
    // off-world operations summary
    const ops = section('Off-World Operations');
    const kv = H('div.sp-kvs');
    let any = false;
    for (const f of FAMILY_ORDER) {
      const t0 = BUILDINGS[FAMILIES[f].tiers[0]];
      if (!SPACE_PLACES.includes(t0.place) || t0.place === 'pad') continue;
      const v = H('b');
      kv.append(H('span', H('span', { html: iconHtml(FAMILIES[f].res) }), ' ', FAMILIES[f].label, H('span.of-muted', ' · ' + (PLACES[t0.place] ? PLACES[t0.place].name : t0.place))), v);
      up(() => { let n = 0; for (const id of FAMILIES[f].tiers) n += G.count[id]; UI.text(v, n + ' machines'); });
      any = true;
    }
    if (any) { ops.appendChild(kv); w.appendChild(ops); }
  }
  // ---- helios
  function heliosKey() {
    const P = G.prestige.upgrades;
    return [HELIOS_ORDER.map((h) => (G.helios[h] ? 1 : 0)).join(''), Economy.emcVisible() ? 1 : 0, P.autoSynth ? 1 : 0,
      Object.keys(EMC_RATES).filter((r) => Economy.resVisible(r)).join(','), Economy.techLevel('dyson'), Economy.techLevel('dyson2'),
      G.dyson.spheres >= Economy.sphereLimit() ? 1 : 0].join('|');
  }
  function buildHeliosTab(w, up) {
    const hs = section('Helios Command', 'An ancient station skimming the Sun. Restore its modules to unlock new lines of research.');
    const grid = H('div.of-grid');
    for (const id of HELIOS_ORDER) {
      const h = HELIOS[id], on = !!G.helios[id];
      const card = H('div.of-card.sp-card' + (on ? '.sp-done' : ''), H('div.sp-row', H('span.sp-name', h.name), on ? H('span.of-chip.ok', 'Online') : H('span.of-chip', 'Offline')), H('div.of-muted.sp-desc', h.desc));
      if (!on) card.appendChild(H('div.sp-row', UI.cost(h.cost), UI.btn('Restore', () => Economy.heliosBuy(id))));
      grid.appendChild(card);
    }
    hs.appendChild(grid);
    w.appendChild(hs);
    // matter synthesizer
    if (Economy.emcVisible()) {
      const ms = section('Matter Synthesizer', 'Turns raw Energy into matter (Meteorite is printed from Plasma). Capped by free storage.');
      const pre = H('div.sp-presets');
      const AMTS = [[1, '1'], [10, '10'], [100, '100'], [1000, '1K'], ['max', 'MAX']];
      const pbtns = AMTS.map(([v, l]) => { const b = UI.btn(l, () => { ui.synthAmt = v; }, 'ghost.small'); pre.appendChild(b); return [v, b]; });
      up(() => { for (const [v, b] of pbtns) b.classList.toggle('sel', ui.synthAmt === v); });
      ms.appendChild(H('div.sp-row', H('span.of-muted', 'Batch size'), pre));
      const grid2 = H('div.sp-synth');
      for (const r in EMC_RATES) {
        if (!Economy.resVisible(r)) continue;
        const per = Economy.emcCostPer(r), pk = Object.keys(per)[0];
        const have = H('span.sp-num');
        const b = UI.btn('Make', () => {
          const n = ui.synthAmt === 'max' ? Economy.emcMaxAmount(r) : ui.synthAmt;
          Economy.emc(r, Math.max(1, n));
        }, 'small');
        grid2.append(H('div.sp-res', H('span', { html: iconHtml(r) }), H('span.sp-name', resName(r)), H('span.of-muted', '· ' + fmt(per[pk]) + ' ' + resName(pk))), have, b);
        up(() => {
          UI.text(have, fmt(G.res[r]) + ' / ' + fmt(G.cap[r]));
          const n = ui.synthAmt === 'max' ? Economy.emcMaxAmount(r) : ui.synthAmt;
          UI.text(b, ui.synthAmt === 'max' ? 'Make ' + fmt(n) : '+' + fmt(n));
          b.classList.toggle('sp-off', Economy.emcMaxAmount(r) < (ui.synthAmt === 'max' ? 1 : ui.synthAmt));
        });
      }
      ms.appendChild(grid2);
      if (G.prestige.upgrades.autoSynth) {
        const sel = H('select.sp-sel');
        sel.appendChild(H('option', { value: '' }, 'Off'));
        for (const r in EMC_RATES) if (Economy.resVisible(r)) sel.appendChild(H('option', { value: r }, resName(r)));
        sel.value = G.emcAuto || '';
        sel.addEventListener('change', () => Economy.setAutoEmc(sel.value || null));
        up(() => { if (document.activeElement !== sel && sel.value !== (G.emcAuto || '')) sel.value = G.emcAuto || ''; });
        ms.appendChild(H('div.sp-row', H('span', 'Auto-synthesis (every second, as much as fits)'), sel));
      }
      w.appendChild(ms);
    }
    // dyson
    if (Economy.techLevel('dyson') > 0) {
      const dsn = section('Dyson Megastructures', 'Golden collector segments orbit the Sun until you bind them into rings, swarms and spheres.');
      const segN = H('span.sp-big'), tot = H('span.of-muted');
      const segCost = UI.cost(Economy.segmentCost());
      const b1 = UI.btn('Launch Segment', () => Economy.buySegment());
      const b10 = UI.btn('×10', () => { for (let i = 0; i < 10; i++) if (!Economy.buySegment()) break; }, 'ghost');
      dsn.appendChild(H('div.of-card.sp-card', H('div.sp-row', H('div.sp-l', H('span.sp-name', 'Segments in orbit'), segN), tot),
        H('div.sp-row', segCost, H('div.sp-btns', b10, b1))));
      up(() => {
        UI.text(segN, fmt(G.dyson.segments));
        UI.text(tot, 'Dyson output +' + fmt(Economy.dysonEnergy()) + ' energy/s');
        const c = Economy.segmentCost();
        if (JSON.stringify(c) !== JSON.stringify(segCost._cost)) UI.setCost(segCost, c);
      });
      const grid3 = H('div.of-grid');
      for (const kind of ['ring', 'swarm', 'sphere']) {
        const d = DYSON[kind], unlocked = Economy.techLevel(d.tech) > 0;
        const owned = H('span.of-chip'), bar = UI.progress(0), seg = H('span.of-muted');
        const card = H('div.of-card.sp-card' + (unlocked ? '' : '.sp-off'), H('div.sp-row', H('span.sp-name', d.name), owned),
          H('div.of-muted.sp-desc', '+' + fmt(d.energy) + ' energy/s each · binds ' + d.segments + ' segments'),
          H('div.sp-meter', H('div.sp-row', H('span.sp-desc', 'Segments'), seg), bar));
        if (!unlocked) card.appendChild(H('div.sp-desc.sp-warn', 'Research ' + TECHS[d.tech].name + ' to unlock.'));
        else {
          const btn = UI.btn('Build ' + d.name.replace('Dyson ', ''), () => Economy.buildDyson(kind));
          card.appendChild(H('div.sp-row', UI.cost({ fuel: d.fuel }), btn));
          up(() => btn.classList.toggle('sp-off', !Economy.dysonReady(kind)));
        }
        if (kind === 'sphere') {
          const lim = H('span.sp-desc.of-muted');
          card.appendChild(lim);
          up(() => UI.text(lim, 'Sphere limit ' + G.dyson.spheres + ' / ' + Economy.sphereLimit() + ' (one per owned star system, plus Sol)'));
        }
        up(() => {
          UI.text(owned, G.dyson[kind + 's'] + ' built');
          UI.setProgress(bar, G.dyson.segments / d.segments);
          UI.text(seg, fmt(Math.min(G.dyson.segments, d.segments)) + ' / ' + d.segments);
        });
        grid3.appendChild(card);
      }
      dsn.appendChild(grid3);
      w.appendChild(dsn);
    }
  }
  // ---- monuments
  const FLOORS = [
    { name: 'Floor I · The Lower Gallery', floors: [0, 1], lock: null },
    { name: 'Floor II · The Resonance Hall', floors: [2], lock: 'Activate the Meteor Monument to open this floor.' },
    { name: 'Floor III · The Apex Vault', floors: [3], lock: 'Activate the Portal Chamber to open this floor.' },
  ];
  const STATE_TXT = ['Dormant', 'Scaffolded', 'Active'];
  function monKey() { return MONUMENT_ORDER.map((m) => G.monuments[m] + (Economy.monumentVisible(m) ? 'v' : '') + (Economy.monumentReady(m) ? 'r' : '')).join(''); }
  function buildMonTab(w, up) {
    w.appendChild(H('div.sp-row', H('span.of-muted.sp-desc', 'Relic Station holds nine dormant monuments on three floors. Wake them to rewrite what your empire can do.'),
      UI.btn('Focus station', () => { if (World.focus) World.focus('station'); }, 'ghost.small')));
    for (const fl of FLOORS) {
      const ids = MONUMENT_ORDER.filter((m) => fl.floors.includes(MONUMENTS[m].floor));
      const open = ids.some((m) => Economy.monumentVisible(m) || G.monuments[m] > 0);
      const sec = section(fl.name);
      if (!open) { sec.classList.add('sp-floor-locked'); sec.appendChild(H('div.of-card.sp-card', H('span.of-muted', '\u{1F512} ' + (fl.lock || 'Explore the Relic Station first.')))); w.appendChild(sec); continue; }
      const grid = H('div.of-grid');
      for (const id of ids) {
        const m = MONUMENTS[id], st = G.monuments[id], ready = Economy.monumentReady(id);
        const card = H('div.of-card.sp-card' + (st === 2 ? '.sp-done' : ''),
          H('div.sp-row', H('span.sp-name', m.name), H('span.sp-state.s' + st, STATE_TXT[st])),
          H('div.sp-desc', H('span.of-tag', 'Effect'), ' ', m.effect));
        if (st < 2) {
          if (!ready) {
            const why = !Economy.monumentVisible(id) ? (m.floor === 2 ? 'Activate the Meteor Monument to reach this floor.' : m.floor === 3 ? 'Activate the Portal Chamber to reach this floor.' : 'Explore the Relic Station first.')
              : 'Requires ' + (m.req || []).filter((q) => G.monuments[q] !== 2).map((q) => MONUMENTS[q].name).join(', ') + ' to be active.';
            card.appendChild(H('div.sp-desc.sp-warn', why));
          }
          const cost = Economy.monumentCost(id);
          const two = m.floor === 1;
          const label = two ? (st === 0 ? 'Build' : 'Activate') : 'Awaken';
          const btn = UI.btn(label, () => Economy.advanceMonument(id), ready ? 'primary' : 'ghost');
          if (cost) card.appendChild(H('div.sp-row', UI.cost(cost), btn));
          up(() => btn.classList.toggle('sp-off', !ready || !Economy.canAfford(Economy.monumentCost(id) || {})));
        } else card.appendChild(H('div.of-muted.sp-desc', 'Humming quietly. Its effect is permanent this run.'));
        grid.appendChild(card);
      }
      sec.appendChild(grid);
      w.appendChild(sec);
    }
  }
  function registerTabs() {
    if (typeof HUD === 'undefined' || !HUD.registerTab) return;
    const sol = tabFns(buildSolar, solarKey), hel = tabFns(buildHeliosTab, heliosKey), mon = tabFns(buildMonTab, monKey);
    HUD.registerTab({ id: 'solar', label: 'Solar System', icon: 'rocket', order: 30, visible: () => Economy.tabVisible('solar'),
      badge: () => PLACE_ORDER.filter((p) => Economy.canExplore(p)).length || 0, build: (r) => sol.build(r), update: (r) => sol.update(r) });
    HUD.registerTab({ id: 'helios', label: 'Helios', icon: 'sun', order: 40, visible: () => Economy.tabVisible('helios'),
      badge: () => HELIOS_ORDER.filter((h) => !G.helios[h] && Economy.canAfford(HELIOS[h].cost)).length || 0, build: (r) => hel.build(r), update: (r) => hel.update(r) });
    HUD.registerTab({ id: 'monuments', label: 'Monuments', icon: 'monument', order: 50, visible: () => Economy.tabVisible('monuments'),
      badge: () => MONUMENT_ORDER.filter((m) => G.monuments[m] < 2 && Economy.monumentReady(m) && Economy.canAfford(Economy.monumentCost(m) || {})).length || 0,
      build: (r) => mon.build(r), update: (r) => mon.update(r) });
  }

  // ------------------------------------------------------------ lifecycle
  let autoDone = false;
  function clearAll() {
    gen++;
    if (F) { if (F.root) { F.root.removeFromParent(); disposeGeo(F.root); } F = null; follow(null); }
    if (flame) { flame.removeFromParent(); flame.visible = false; }
    if (flameLight) flameLight.intensity = 0;
    for (const d of debris) { d.obj.removeFromParent(); for (const m of d.mats) m.dispose(); disposeGeo(d.obj); }
    debris.length = 0;
    if (pad) { pad.removeFromParent(); disposeGeo(pad); }
    pad = null; padParts = null; rocketRoot = null; pieces = [null, null, null, null];
    for (const p in landmarks) { const L = landmarks[p]; L.obj.removeFromParent(); if (L.flag) L.flag.removeFromParent(); if (!L.beacon) disposeGeo(L.obj); delete landmarks[p]; }
    for (const id in inst) { for (const r of inst[id]) { r.obj.removeFromParent(); if (r.frame) r.frame.removeFromParent(); } delete inst[id]; }
    for (const id in mons) { mons[id].obj.removeFromParent(); disposeGeo(mons[id].obj); mons[id].mat.dispose(); delete mons[id]; }
    for (const id in helios) { helios[id].obj.removeFromParent(); disposeGeo(helios[id].obj); helios[id].mat.dispose(); delete helios[id]; }
    if (DY.root) {
      DY.root.traverse((o) => { if (o.isInstancedMesh) o.dispose(); if ((o.isMesh || o.isLineSegments) && o.geometry && ![dyG.hex, dyG.rim, dyG.dish, dyG.dot, dyG.tri].includes(o.geometry)) o.geometry.dispose(); });
      DY.root.removeFromParent();
    }
    Object.assign(DY, { root: null, pend: null, rim: null, items: [], shown: 0, rings: [], swarms: [], spheres: [] });
    nextAt = {}; ringFrames = {};
  }
  function onLoad() {
    clearAll();
    if (G.count.pad >= 1) { buildPad(true); if (pad && G.rocket) stackRocket(false); }
    for (const p of PLACE_ORDER) if (G.places[p] === true) buildLandmark(p, 0.15 + Math.random() * 0.4, false);
    let k = 0;
    for (const id of BUILDING_ORDER) {
      if (!isSpaceMachine(id)) continue;
      const n = Math.min(G.count[id], CAPS[BUILDINGS[id].tier - 1]);
      for (let i = 0; i < n; i++) spawnMachine(id, 0.1 + (k++) * 0.008, false);
    }
    const forced = QS.get('spmon');
    for (const id of MONUMENT_ORDER) { const st = forced ? clamp(+forced || 0, 0, 2) : G.monuments[id]; if (st) setMonument(id, st, false); }
    buildHelios();
    buildDysonFromState();
    if (QS.has('spinfo')) setTimeout(() => {
      const el = document.getElementById('testout');
      if (!el || !World.renderer) return;
      let machines = 0; for (const id in inst) machines += inst[id].length;
      const ri = World.renderer.info.render;
      el.hidden = false;
      el.textContent = 'SPINFO ' + JSON.stringify({ calls: ri.calls, tris: ri.triangles, machines, monuments: Object.keys(mons).length, landmarks: Object.keys(landmarks).length, dyson: { pending: DY.shown, rings: DY.rings.length, swarms: DY.swarms.length, spheres: DY.spheres.length }, fx: FX.count(), state: Space.state, places: Object.keys(G.places).filter((p) => G.places[p] === true).length, enroute: Economy.flightActive() });
    }, 0);
    if (QS.get('sptest') && !autoDone) { autoDone = true; scriptedTest(gen); }
    const al = QS.get('autolaunch');
    if (al && PLACES[al] && !autoDone) {
      autoDone = true;
      const g0 = gen;
      Tweens.after(0.05, () => {
        if (g0 !== gen) return;
        if (G.count.pad < 1) { G.count.pad = 1; Economy.recompute(); buildPad(true); }
        for (const p in G.places) if (G.places[p] === 'enroute') G.places[p] = true;
        if (G.places[al] === true) delete G.places[al];
        G.seen['p:' + al] = true;
        if (landmarks[al]) { const L = landmarks[al]; L.obj.removeFromParent(); if (L.flag) L.flag.removeFromParent(); delete landmarks[al]; }
        if (!G.rocket) { G.rocket = 1; stackRocket(false); }
        const need = PLACES[al].fuel;
        while (G.cap.fuel < need && G.store.fuel < 60) { G.store.fuel++; Economy.recompute(); }
        G.res.fuel = Math.max(G.res.fuel, need);
        Economy.explore(al);
      });
    }
  }
  /** ?sptest=1: drive every live Space event through the real Economy (debug only) */
  function scriptedTest(g0) {
    const fill = () => { for (const r of RES) G.res[r] = G.cap[r] === Infinity ? 1e12 : G.cap[r]; };
    const at = (s, fn) => Tweens.after(s, () => { if (g0 === gen) { try { fill(); fn(); } catch (err) { console.error('[sptest]', err); } } });
    at(0.2, () => { G.rocket = 0; Economy.buildRocket(); });
    at(0.3, () => { for (let i = 0; i < 3; i++) Economy.buySegment(); });
    at(0.5, () => Economy.emc('metal', 100));
    at(0.6, () => { G.helios.plasma = false; Economy.heliosBuy('plasma'); });
    at(0.7, () => { G.monuments.circuit = 0; Economy.advanceMonument('circuit'); });
    at(0.8, () => { for (const id of ['regolith1', 'helium2', 'gold3', 'collider', 'methane4', 'ice2']) Economy.buy(id); });
    at(1.0, () => { G.dyson.segments = Math.max(G.dyson.segments, 55); Economy.buildDyson('ring'); });
    at(1.3, () => { G.dyson.segments = Math.max(G.dyson.segments, 120); Economy.buildDyson('swarm'); });
    at(1.6, () => { G.dyson.segments = Math.max(G.dyson.segments, 260); Economy.buildDyson('sphere'); });
    at(1.9, () => { Economy.destroy('regolith1', 1); });
  }
  function onBuilt(e) {
    if (e.id === 'pad') buildPad(false);
    else if (isSpaceMachine(e.id)) spawnMachine(e.id, stagger(e.id), true);
  }
  function onDestroyed(e) {
    if (e.id === 'pad' && G.count.pad < 1 && pad && !F) { pad.removeFromParent(); disposeGeo(pad); pad = null; padParts = null; rocketRoot = null; pieces = [null, null, null, null]; return; }
    if (!isSpaceMachine(e.id) || !inst[e.id]) return;
    const want = Math.min(G.count[e.id], CAPS[BUILDINGS[e.id].tier - 1]);
    while (inst[e.id].length > want) removeMachine(e.id);
  }
  function onArrive(e) {
    if (F && F.target === e.target && !F.done) {
      // economy auto-arrived before the cinematic finished: let it play out, it just won't call arrive again
      return;
    }
    if (!landmarks[e.target]) buildLandmark(e.target, 0.1, true);
  }
  function init() {
    M = makeMats();
    flame = mkFlame();
    flameLight = new THREE.PointLight('#ffa24a', 0, 16, 2);
    flameLight.castShadow = false;
    World.scene.add(flameLight);
    injectCss();
    Bus.on('load', onLoad);
    Bus.on('built', onBuilt);
    Bus.on('destroyed', onDestroyed);
    Bus.on('rocketBuilt', () => stackRocket(true));
    Bus.on('launch', startLaunch);
    Bus.on('arrive', onArrive);
    Bus.on('monument', onMonument);
    Bus.on('helios', (e) => setHeliosLit(e.id, true, true));
    Bus.on('emc', emcBeam);
    Bus.on('dyson', onDyson);
    Bus.on('victory', () => {
      if (!DY.root) return;
      const sp = worldPosOf(body('sun'), null, new V3());
      for (let i = 0; i < 4; i++) Tweens.after(i * 0.3, () => FX.ring(sp, randUnit(new V3()), { color: '#fff4a8', radius: sunR() * (4 + i), life: 1.4 }));
    });
    registerTabs();
  }
  // debug camera framing for screenshots: ?spview=pad|rocket|<body>
  const SPV = QS.get('spview');
  function debugCam() {
    if (!SPV || !World.camera || !World.controls) return;
    let tgt = null, off = null;
    if (SPV === 'pad' && pad) { padBasis(); tgt = _a.copy(P.top).addScaledVector(P.N, 2.0); off = _b.copy(P.T2).multiplyScalar(-6.5).addScaledVector(P.N, 1.8).addScaledVector(P.T1, -3); }
    else if (SPV === 'rocket') { const r = F ? F.root : rocketRoot; if (r) { tgt = worldPosOf(r, null, _a); const s = Math.max(1, r.scale.x); off = _b.set(5, 2.5, 8).multiplyScalar(s * 1.2); } }
    else if (body(SPV)) { tgt = worldPosOf(body(SPV), null, _a); const R = bodyR(SPV); off = _b.set(R * 1.5, R * 1.1, R * 2.4); if (SPV === 'sun') off.multiplyScalar(2.4); if (SPV === 'station' || SPV === 'helios') off.multiplyScalar(1.6); }
    if (!tgt) return;
    World.controls.target.copy(tgt);
    World.camera.position.copy(tgt).add(off);
    World.camera.lookAt(tgt);
  }
  function update(dt, t) {
    if (!M) return;
    debugCam();
    // v2.1 perf: the solar-system scene is not rendered in galaxy mode - keep only the flight (it must still arrive)
    if (World.mode === 'galaxy') { if (F) updateFlight(dt); updateDebris(dt); return; }
    updatePad(dt, t);
    if (F) updateFlight(dt);
    updateDebris(dt);
    updateLandmarks(dt, t);
    updateMachines(dt, t);
    updateMonuments(dt, t);
    updateHelios(dt, t);
    updateDyson(dt, t);
    updatePopups(dt);
    debugCam();
  }

  return {
    init, update,
    /** {phase: idle|assembling|ready|flight, target, progress} */
    get state() {
      if (F) return { phase: 'flight', target: F.target, progress: clamp(F.t / T_DONE, 0, 1), t: F.t };
      if (pad && pieces.some(Boolean)) return { phase: pieces.every(Boolean) && G.rocket ? 'ready' : 'assembling', target: null, progress: 0 };
      return { phase: pad ? 'idle' : 'nopad', target: null, progress: 0 };
    },
    get pad() { return pad; },
    get rocket() { return F ? F.root : rocketRoot; },
    get monuments() { return mons; },
    get dyson() { return { root: DY.root, pending: DY.shown, rings: DY.rings.length, swarms: DY.swarms.length, spheres: DY.spheres.length }; },
    get instances() { const o = {}; for (const id in inst) o[id] = inst[id].map((r) => r.obj); return o; },
    get landmarks() { return landmarks; },
    get helios() { return helios; },
    get flight() { return F ? { target: F.target, t: F.t, stage: F.stage, pos: F.pos.clone() } : null; },
  };
})();

// ===== 27_interstellar (part) =====
// =====================================================================
// ORBITAL FOUNDRY v2 - 27_interstellar.js  (owner: interstellar builder)
// Radar dishes on Earth ('comm'), starship assembly at the Star Gate dock ('part'/'starship'),
// warship formation near the Relic Station ('ship'/'fleet'), galaxy-map decoration (territories,
// range sphere, markers, route/spy/battle/absorb animations, star picking), HUD tabs
// 'interstellar' + 'stargaze', Ascension cinematic ('rebirth').
// Debug URL params: ?itest=travel|spy|spyfail|invade|invadefail|absorb|comm|part|ship|rebirth|select
//                   ?isel=<starId> (pre-select a star)
// =====================================================================
const Interstellar = (() => {
  const I = { selected: null, hovered: null };
  const V3 = THREE.Vector3;
  const HP = Math.PI / 2;
  const _v = new V3(), _v2 = new V3(), _v3 = new V3();
  const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
  const _m4 = new THREE.Matrix4(), _e = new THREE.Euler(), _s = new V3(), _p = new V3();
  const ROMAN = ['0', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
  const OWN = '#5cf2a0', CYAN = '#66e3ff', GOLD = '#ffcf4a', RED = '#ff5f73';
  const RADAR_CAP = 8;
  const SHIP_CAP = { scout: 6, lancer: 4, corvette: 4, cruiser: 3, dreadnought: 2 };
  const SHIP_ACCENT = { scout: '#3ec7ff', lancer: '#ffcf4a', corvette: '#5cf2a0', cruiser: '#ff8a3d', dreadnought: '#c77dff' };
  const SHIP_BLURB = {
    scout: 'A quick little dart that slips past patrols. Active scouts run spy missions.',
    lancer: 'One enormous spear-gun with a ship bolted to the back of it.',
    corvette: 'Sturdy escort with a spinning turret and twin drive pods.',
    cruiser: 'Heavy line ship. Thick plating, broadside turrets, steady hands.',
    dreadnought: 'A flying fortress around a glowing core. Slow, and very hard to stop.',
  };
  const factionColor = (f) => (FACTIONS[f] ? FACTIONS[f].color : '#ffffff');
  const motionOK = () => !Settings.get('reduceMotion');
  function outBounce(t) {
    const n1 = 7.5625, d1 = 2.75;
    if (t < 1 / d1) return n1 * t * t;
    if (t < 2 / d1) { t -= 1.5 / d1; return n1 * t * t + 0.75; }
    if (t < 2.5 / d1) { t -= 2.25 / d1; return n1 * t * t + 0.9375; }
    t -= 2.625 / d1; return n1 * t * t + 0.984375;
  }
  function safe(fn) { try { return fn(); } catch (e) { console.error('[Interstellar]', e); return null; } }

  // ------------------------------------------------------------------ merged low-poly kit
  // many primitives -> ONE lit mesh + ONE glow mesh (vertex colours), so every model is 1-2 draw calls
  const KIT_LIT = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.6, metalness: 0.12, side: THREE.DoubleSide, emissive: new THREE.Color('#1b2233') });
  const KIT_GLOW = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
  function kit() {
    const lit = [], glow = [];
    const k = {
      /** add(geo, color, {pos, rot, quat, scale, glow, intensity}) */
      add(geo, color, o = {}) {
        const g = geo.index ? geo.toNonIndexed() : geo.clone();
        for (const a of Object.keys(g.attributes)) if (a !== 'position' && a !== 'normal') g.deleteAttribute(a);
        if (o.quat) _q.copy(o.quat); else { const r = o.rot || [0, 0, 0]; _e.set(r[0], r[1], r[2], o.order || 'XYZ'); _q.setFromEuler(_e); }
        const sc = o.scale == null ? 1 : o.scale;
        if (typeof sc === 'number') _s.set(sc, sc, sc); else _s.set(sc[0], sc[1], sc[2]);
        const p = o.pos || [0, 0, 0];
        _m4.compose(_p.set(p[0], p[1], p[2]), _q, _s);
        g.applyMatrix4(_m4);
        const c = new THREE.Color(color);
        if (o.glow) c.multiplyScalar(o.intensity || 1.8);
        const n = g.attributes.position.count, arr = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
        g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
        (o.glow ? glow : lit).push(g);
        return k;
      },
      geos() {
        return {
          lit: lit.length ? BufferGeometryUtils.mergeGeometries(lit) : null,
          glow: glow.length ? BufferGeometryUtils.mergeGeometries(glow) : null,
        };
      },
      build(cast = true) { return kitGroup(k.geos(), cast); },
    };
    return k;
  }
  function kitGroup(gs, cast = true) {
    const grp = new THREE.Group();
    if (gs.lit) { const m = mkMesh(gs.lit, KIT_LIT, { cast, receive: true }); grp.add(m); grp.userData.lit = m; }
    if (gs.glow) { const m = new THREE.Mesh(gs.glow, KIT_GLOW); grp.add(m); grp.userData.glow = m; }
    return grp;
  }
  /** quaternion that points +Y from a to b, plus the distance */
  function strut(k, a, b, r, color) {
    _v.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = _v.length();
    const q = new THREE.Quaternion().setFromUnitVectors(UP, _v.normalize());
    k.add(GEO.cyl6, color, { pos: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], quat: q, scale: [r, len, r] });
  }

  const GEO = {
    box: new THREE.BoxGeometry(1, 1, 1),
    cyl6: new THREE.CylinderGeometry(0.5, 0.5, 1, 6),
    cyl8: new THREE.CylinderGeometry(0.5, 0.5, 1, 8),
    cone4: new THREE.ConeGeometry(0.5, 1, 4),
    cone6: new THREE.ConeGeometry(0.5, 1, 6),
    cone8: new THREE.ConeGeometry(0.5, 1, 8),
    ico0: new THREE.IcosahedronGeometry(0.5, 0),
    ico1: new THREE.IcosahedronGeometry(0.5, 1),
    oct: new THREE.OctahedronGeometry(0.5, 0),
    torus: new THREE.TorusGeometry(0.5, 0.05, 4, 18),
    dish: new THREE.LatheGeometry([
      new THREE.Vector2(0.001, 0), new THREE.Vector2(0.28, 0.035), new THREE.Vector2(0.56, 0.14),
      new THREE.Vector2(0.8, 0.3), new THREE.Vector2(1, 0.5)], 12),
  };
  (() => {
    const sh = new THREE.Shape();
    sh.moveTo(-0.2, 0); sh.lineTo(0.16, 0); sh.lineTo(-0.08, 0.3); sh.lineTo(-0.24, 0.3); sh.closePath();
    GEO.fin = new THREE.ExtrudeGeometry(sh, { depth: 0.025, bevelEnabled: false });
    GEO.fin.translate(0, 0, -0.0125);
    const fl = new THREE.Shape();
    fl.moveTo(0, 0); fl.lineTo(0.95, 0.32); fl.lineTo(0, 0.64); fl.closePath();
    GEO.flag = new THREE.ShapeGeometry(fl);
  })();

  // ------------------------------------------------------------------ Earth: radar dishes
  const dishes = [];
  let bigDish = null;
  function radarModel(big) {
    const g = new THREE.Group();
    const base = kit();
    if (!big) {
      base.add(GEO.cyl8, '#59637a', { pos: [0, 0.03, 0], scale: [0.62, 0.06, 0.62] })
        .add(GEO.cyl6, '#e9edf5', { pos: [0, 0.11, 0], scale: [0.42, 0.11, 0.42] })
        .add(GEO.box, '#ff8a3d', { pos: [0, 0.13, 0.19], scale: [0.16, 0.04, 0.05] })
        .add(GEO.cyl6, '#c3cad8', { pos: [0, 0.36, 0], scale: [0.11, 0.42, 0.11] })
        .add(GEO.box, '#dfe5ef', { pos: [0.22, 0.1, -0.1], scale: [0.14, 0.14, 0.12] })
        .add(GEO.box, CYAN, { pos: [0.22, 0.12, -0.035], scale: [0.08, 0.035, 0.01], glow: true, intensity: 1.4 });
    } else {
      base.add(GEO.cyl8, '#4a5468', { pos: [0, 0.04, 0], scale: [1.3, 0.08, 1.3] });
      for (let i = 0; i < 3; i++) {
        const a = i * TAU / 3 + 0.5;
        strut(base, [Math.cos(a) * 0.55, 0.06, Math.sin(a) * 0.55], [Math.cos(a) * 0.16, 0.66, Math.sin(a) * 0.16], 0.07, '#d5dbe6');
        strut(base, [Math.cos(a) * 0.55, 0.06, Math.sin(a) * 0.55], [Math.cos(a + 1.05) * 0.16, 0.42, Math.sin(a + 1.05) * 0.16], 0.03, '#9aa6bb');
        base.add(GEO.box, '#ffcf4a', { pos: [Math.cos(a) * 0.55, 0.1, Math.sin(a) * 0.55], scale: [0.14, 0.06, 0.14], rot: [0, -a, 0] });
      }
      base.add(GEO.cyl8, '#e9edf5', { pos: [0, 0.7, 0], scale: [0.5, 0.08, 0.5] })
        .add(GEO.torus, '#ffcf4a', { pos: [0, 0.74, 0], rot: [HP, 0, 0], scale: [1.08, 1.08, 1.6] });
      for (let i = 0; i < 8; i++) {
        const a = i * TAU / 8;
        base.add(GEO.ico0, i % 2 ? CYAN : GOLD, { pos: [Math.cos(a) * 0.58, 0.08, Math.sin(a) * 0.58], scale: 0.07, glow: true, intensity: 2.2 });
      }
    }
    const baseG = base.build();
    g.add(baseG);
    // rotating head (yoke + tilted dish)
    const head = new THREE.Group();
    head.position.y = big ? 0.78 : 0.58;
    const yoke = kit();
    const W = big ? 1.9 : 1;
    yoke.add(GEO.cyl6, '#8b96aa', { pos: [0, 0.02 * W, 0], scale: [0.2 * W, 0.06 * W, 0.2 * W] })
      .add(GEO.box, '#c3cad8', { pos: [0.17 * W, 0.11 * W, 0], scale: [0.05 * W, 0.24 * W, 0.06 * W] })
      .add(GEO.box, '#c3cad8', { pos: [-0.17 * W, 0.11 * W, 0], scale: [0.05 * W, 0.24 * W, 0.06 * W] });
    head.add(yoke.build());
    const dk = kit();
    const R = 0.42 * W;
    dk.add(GEO.dish, '#f4f6fa', { scale: [R, R, R] })
      .add(GEO.cyl8, '#9aa6bb', { pos: [0, -0.03 * W, 0], scale: [0.16 * W, 0.08 * W, 0.16 * W] })
      .add(GEO.torus, big ? GOLD : '#ff8a3d', { pos: [0, R * 0.5, 0], rot: [HP, 0, 0], scale: [R * 2, R * 2, R * 2] });
    const focus = [0, R * 0.95, 0];
    for (let i = 0; i < 3; i++) {
      const a = i * TAU / 3;
      strut(dk, [Math.cos(a) * R * 0.92, R * 0.46, Math.sin(a) * R * 0.92], focus, 0.012 * W, '#c3cad8');
    }
    dk.add(GEO.cone8, '#3a4356', { pos: [0, R * 0.9, 0], rot: [Math.PI, 0, 0], scale: [0.08 * W, 0.1 * W, 0.08 * W] })
      .add(GEO.ico0, big ? GOLD : CYAN, { pos: [0, R * 0.8, 0], scale: 0.06 * W, glow: true, intensity: 2.6 });
    if (big) {
      for (let i = 0; i < 8; i++) {
        const a = i * TAU / 8;
        dk.add(GEO.box, '#9aa6bb', { pos: [Math.cos(a) * R * 0.55, R * 0.12, Math.sin(a) * R * 0.55], rot: [0, -a, 0.35], scale: [R * 0.9, 0.02, 0.03] });
      }
    }
    const dish = dk.build();
    dish.position.y = 0.2 * W;
    dish.rotation.x = -0.75;
    head.add(dish);
    g.add(head);
    const blink = new THREE.Mesh(GEO.ico0, glowMat(big ? GOLD : '#ff4a4a', 2.4));
    blink.scale.setScalar(0.055 * W);
    blink.position.set(0, R * 0.95, 0);
    dish.add(blink);
    let beam = null;
    if (big) {
      beam = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.22, 3.2, 6, 1, true), glowMat(CYAN, 1.2, { additive: true, opacity: 0.35 }).clone());
      beam.position.y = R * 0.95 + 1.6;
      dish.add(beam);
    }
    g.userData.ix = { head, dish, blink, beam, big, phase: Math.random(), spin: (Math.random() < 0.5 ? -1 : 1) * rand(0.25, 0.45) };
    return g;
  }
  function pulseAt(obj, radius, color = CYAN) {
    if (!obj || !obj.parent) return;
    const p = worldPosOf(obj, null, new V3());
    obj.getWorldQuaternion(_q);
    const n = new V3(0, 1, 0).applyQuaternion(_q);
    FX.ring(p, n, { color, radius, life: 0.9 });
    FX.sparkle(p.clone().addScaledVector(n, 0.6), { color, count: 8, size: 0.06 });
  }
  function placeDish(big, delay, fx) {
    const sp = safe(() => World.spot('earth', 'land'));
    if (!sp || !sp.parent) return null;
    const m = radarModel(big);
    m.position.copy(sp.pos);
    alignToNormal(m, sp.normal, rand(0, TAU));
    sp.parent.add(m);
    popIn(m, { delay, duration: fx ? 1.0 : 0.7, scale: big ? 1.25 : 1.0 });
    if (fx) Tweens.after(delay + 0.05, () => {
      pulseAt(m, big ? 3.4 : 1.7, big ? GOLD : CYAN);
      const p = worldPosOf(m, null, new V3());
      FX.burst(p, p.clone().normalize(), { color: '#d9c9a8', count: big ? 24 : 12, speed: 2.4, size: 0.1 });
    });
    if (big) bigDish = m; else dishes.push(m);
    return m;
  }
  function clearDishes() {
    for (const m of dishes) if (m.parent) m.parent.remove(m);
    dishes.length = 0;
    if (bigDish && bigDish.parent) bigDish.parent.remove(bigDish);
    bigDish = null;
  }
  function rebuildDishes() {
    clearDishes();
    let d = 0.15;
    if (G.inter.comms.breakthrough > 0) { placeDish(true, d, false); d += 0.12; }
    const n = Math.min(RADAR_CAP, G.inter.comms.radar);
    for (let i = 0; i < n; i++) { placeDish(false, d, false); d += 0.08; }
  }
  function onComm(e) {
    if (e.id === 'breakthrough' && !bigDish) placeDish(true, 0, true);
    else if (e.id === 'radar' && dishes.length < RADAR_CAP) placeDish(false, 0, true);
    // every array answers with a ring pulse
    const all = dishes.concat(bigDish ? [bigDish] : []);
    all.forEach((m, i) => Tweens.after(0.25 + i * 0.07, () => { pulseAt(m, m === bigDish ? 2.6 : 1.3, m === bigDish ? GOLD : CYAN); boing(m, 0.25, 0.5); }));
    galaxyRangePulse();
  }
  function updateDishes(dt, t) {
    const all = bigDish ? dishes.concat([bigDish]) : dishes;
    for (const m of all) {
      const u = m.userData.ix;
      u.head.rotation.y += dt * u.spin;
      u.dish.rotation.x = -0.75 + Math.sin(t * 0.5 + u.phase * 6) * 0.18;
      u.blink.visible = ((t * 0.9 + u.phase) % 1) < 0.18;
      if (u.beam) {
        const k = 0.5 + 0.5 * Math.sin(t * 2.4);
        u.beam.material.opacity = 0.12 + 0.28 * k;
        u.beam.scale.set(1 + k * 0.2, 1, 1 + k * 0.2);
      }
    }
  }

  // ------------------------------------------------------------------ Station: Star Gate dock + starship
  const ST = { root: null, R: 1, dock: null, arms: null, ship: null, lights: null, ghost: null, pieces: { hull: [], engine: [], fin: [] }, fleet: null, ships: {}, built: false, done: false, hover: 0 };
  const HULL_DEF = [];
  const ENGINE_DEF = [];
  const FIN_DEF = [];
  (() => {
    const W1 = '#eef2f8', W2 = '#d3dae6', OR = '#ff8a3d', DK = '#3a4356', MG = '#9aa6bb';
    HULL_DEF.push((k) => k.add(new THREE.CylinderGeometry(0.2, 0.15, 0.14, 8), W2, { pos: [-0.68, 0, 0], rot: [0, 0, -HP] })
      .add(GEO.box, DK, { pos: [-0.68, 0.16, 0], scale: [0.1, 0.06, 0.08] }));
    const xs = [-0.54, -0.4, -0.26, -0.12, 0.02, 0.16, 0.3];
    xs.forEach((x, i) => HULL_DEF.push((k) => {
      k.add(GEO.cyl8, i % 2 ? W2 : W1, { pos: [x, 0, 0], rot: [0, 0, -HP], scale: [0.4, 0.13, 0.4] });
      if (i === 1 || i === 4) k.add(GEO.cyl8, OR, { pos: [x, 0, 0], rot: [0, 0, -HP], scale: [0.416, 0.035, 0.416] });
      if (i === 2 || i === 5) for (const z of [-1, 1]) k.add(GEO.box, CYAN, { pos: [x, 0.05, z * 0.195], scale: [0.07, 0.035, 0.02], glow: true, intensity: 1.5 });
      if (i === 3) k.add(GEO.box, MG, { pos: [x, 0.22, 0], scale: [0.09, 0.05, 0.07] }).add(GEO.cyl6, MG, { pos: [x, 0.3, 0], scale: [0.012, 0.14, 0.012] });
      if (i === 6) k.add(GEO.box, DK, { pos: [x, -0.19, 0], scale: [0.1, 0.03, 0.16] });
    }));
    HULL_DEF.push((k) => k.add(new THREE.CylinderGeometry(0.16, 0.2, 0.12, 8), W1, { pos: [0.43, 0, 0], rot: [0, 0, -HP] })
      .add(GEO.box, CYAN, { pos: [0.45, 0.13, 0], scale: [0.09, 0.05, 0.2], rot: [0, 0, -0.55], glow: true, intensity: 1.7 }));
    HULL_DEF.push((k) => k.add(GEO.cone8, W1, { pos: [0.6, 0, 0], rot: [0, 0, -HP], scale: [0.32, 0.22, 0.32] })
      .add(GEO.cone8, OR, { pos: [0.735, 0, 0], rot: [0, 0, -HP], scale: [0.07, 0.06, 0.07] }));
    // engines: one big core + 4 boosters
    const eng = (y, z, s) => (k) => {
      k.add(GEO.cyl8, '#59637a', { pos: [-0.78, y, z], rot: [0, 0, -HP], scale: [0.24 * s, 0.07, 0.24 * s] })
        .add(GEO.cone8, DK, { pos: [-0.86, y, z], rot: [0, 0, -HP], scale: [0.24 * s, 0.14 * s, 0.24 * s] })
        .add(GEO.cyl8, OR, { pos: [-0.8, y, z], rot: [0, 0, -HP], scale: [0.25 * s, 0.015, 0.25 * s] })
        .add(GEO.cyl8, CYAN, { pos: [-0.925, y, z], rot: [0, 0, -HP], scale: [0.17 * s, 0.01, 0.17 * s], glow: true, intensity: 1.2 });
      if (y || z) k.add(GEO.box, MG, { pos: [-0.74, y * 0.6, z * 0.6], scale: [0.06, Math.abs(y) * 0.8 + 0.02, Math.abs(z) * 0.8 + 0.02] });
    };
    ENGINE_DEF.push(eng(0, 0, 1), eng(0.15, 0.15, 0.55), eng(-0.15, -0.15, 0.55), eng(0.15, -0.15, 0.55), eng(-0.15, 0.15, 0.55));
    // fins: 3 rear (top, lower-left, lower-right) + 2 canards
    const fin = (x, a, s, light) => (k) => {
      k.add(GEO.fin, OR, { pos: [x, 0.13 * Math.cos(a), 0.13 * Math.sin(a)], rot: [a, 0, 0], scale: [s, s, 1] })
        .add(GEO.box, W1, { pos: [x - 0.16 * s, (0.13 + 0.3 * s) * Math.cos(a), (0.13 + 0.3 * s) * Math.sin(a)], rot: [a, 0, 0], scale: [0.16 * s, 0.025, 0.035] })
        .add(GEO.ico0, light, { pos: [x - 0.24 * s, (0.14 + 0.3 * s) * Math.cos(a), (0.14 + 0.3 * s) * Math.sin(a)], scale: 0.04, glow: true, intensity: 2.4 });
    };
    FIN_DEF.push(fin(-0.48, 0, 1, '#ffffff'), fin(-0.48, 2.094, 1, '#ff4a4a'), fin(-0.48, -2.094, 1, '#4aff8a'),
      fin(0.3, HP, 0.55, '#ff4a4a'), fin(0.3, -HP, 0.55, '#4aff8a'));
  })();

  function buildStation() {
    const st = World.bodies && World.bodies.station;
    if (!st) return;
    ST.R = (World.bodyRadius && World.bodyRadius.station) || 2;
    ST.root = new THREE.Group();
    ST.root.name = 'interstellar-station';
    ST.root.scale.setScalar(ST.R);
    st.add(ST.root);
    // ---- dock frame
    ST.dock = new THREE.Group();
    ST.dock.position.set(1.35, -0.7, 1.1);
    ST.dock.rotation.y = -0.38;
    ST.dock.scale.setScalar(0.72);
    ST.root.add(ST.dock);
    const k = kit();
    k.add(GEO.box, '#465066', { pos: [0, -0.4, 0], scale: [2.1, 0.07, 0.92] })
      .add(GEO.box, '#2c3446', { pos: [0, -0.47, 0], scale: [1.9, 0.07, 0.72] })
      .add(GEO.box, CYAN, { pos: [0, -0.36, 0.45], scale: [2.04, 0.02, 0.02], glow: true, intensity: 1.6 })
      .add(GEO.box, CYAN, { pos: [0, -0.36, -0.45], scale: [2.04, 0.02, 0.02], glow: true, intensity: 1.6 });
    for (let i = 0; i < 7; i++) k.add(GEO.box, i % 2 ? '#ffcf4a' : '#2c3446', { pos: [-0.9 + i * 0.3, -0.36, 0.43], scale: [0.14, 0.012, 0.03] });
    for (const x of [-0.45, 0.05, 0.42]) k.add(GEO.box, '#8d98ad', { pos: [x, -0.29, 0], scale: [0.06, 0.16, 0.34] });
    for (const x of [-0.72, 0.62]) {
      k.add(GEO.box, '#d5dbe6', { pos: [x, 0.1, -0.44], scale: [0.09, 1.0, 0.09] })
        .add(GEO.box, '#ff8a3d', { pos: [x, 0.56, -0.44], scale: [0.13, 0.06, 0.13] })
        .add(GEO.ico0, '#fff1b0', { pos: [x, 0.66, -0.44], scale: 0.1, glow: true, intensity: 2.6 });
      for (let j = 0; j < 4; j++) k.add(GEO.box, '#9aa6bb', { pos: [x, -0.24 + j * 0.2, -0.38], rot: [0, 0, j % 2 ? 0.75 : -0.75], scale: [0.018, 0.26, 0.018] });
    }
    k.add(GEO.box, '#c3cad8', { pos: [-0.05, 0.58, -0.44], scale: [1.48, 0.06, 0.07] });
    for (const z of [-0.3, 0.3]) k.add(GEO.cyl6, '#59637a', { pos: [-1.08, -0.2, z], scale: [0.03, 0.4, 0.03] });
    ST.dock.add(k.build());
    // clamp arms (swing up when the ship is complete)
    ST.arms = new THREE.Group();
    ST.arms.position.set(0, 0.3, -0.44);
    const ak = kit();
    for (const x of [-0.72, 0.62]) {
      ak.add(GEO.box, '#c3cad8', { pos: [x, 0, 0.2], scale: [0.06, 0.05, 0.42] })
        .add(GEO.box, '#ff8a3d', { pos: [x, -0.04, 0.4], scale: [0.1, 0.09, 0.05] })
        .add(GEO.ico0, CYAN, { pos: [x, -0.1, 0.4], scale: 0.035, glow: true, intensity: 2.2 });
    }
    ST.arms.add(ak.build());
    ST.dock.add(ST.arms);
    // ---- starship pieces
    ST.ship = new THREE.Group();
    ST.dock.add(ST.ship);
    const ghostK = kit();
    const mkPieces = (defs, key) => defs.forEach((fn) => {
      const pk = kit(); fn(pk); fn(ghostK);
      const g = pk.build();
      g.visible = false;
      ST.ship.add(g);
      ST.pieces[key].push(g);
    });
    mkPieces(HULL_DEF, 'hull'); mkPieces(ENGINE_DEF, 'engine'); mkPieces(FIN_DEF, 'fin');
    const gg = ghostK.geos().lit;
    ST.ghost = new THREE.LineSegments(new THREE.EdgesGeometry(gg, 25), new THREE.LineBasicMaterial({
      color: new THREE.Color(CYAN).multiplyScalar(1.2), transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    gg.dispose();
    ST.ship.add(ST.ghost);
    // ---- lights + exhaust when complete
    ST.lights = new THREE.Group();
    const lk = kit();
    for (let i = 0; i < 6; i++) lk.add(GEO.ico0, i % 2 ? CYAN : '#ffffff', { pos: [-0.5 + i * 0.18, 0.205, 0], scale: 0.03, glow: true, intensity: 2.4 });
    for (const z of [-1, 1]) for (let i = 0; i < 4; i++) lk.add(GEO.box, CYAN, { pos: [-0.45 + i * 0.22, -0.02, z * 0.2], scale: [0.06, 0.02, 0.012], glow: true, intensity: 2.2 });
    ST.lights.add(lk.build(false));
    const plumeMat = glowMat(CYAN, 2.0, { additive: true, opacity: 0.75 });
    const plumeGeo = new THREE.ConeGeometry(0.5, 1, 8, 1, true);
    ST.plumes = [];
    for (const [y, z, s] of [[0, 0, 1], [0.15, 0.15, 0.55], [-0.15, -0.15, 0.55], [0.15, -0.15, 0.55], [-0.15, 0.15, 0.55]]) {
      const p = new THREE.Mesh(plumeGeo, plumeMat);
      p.rotation.z = HP;
      p.position.set(-0.93 - 0.16 * s, y, z);
      p.scale.set(0.16 * s, 0.32 * s, 0.16 * s);
      p.userData.s = s;
      ST.lights.add(p);
      ST.plumes.push(p);
    }
    ST.lights.visible = false;
    ST.ship.add(ST.lights);
    // ---- fleet
    ST.fleet = new THREE.Group();
    ST.fleet.position.set(-2.05, 0.3, 0.45);
    ST.fleet.rotation.y = -0.55;
    ST.fleet.scale.setScalar(0.9);
    ST.root.add(ST.fleet);
    for (const c of SHIP_ORDER) ST.ships[c] = [];
    ST.built = true;
  }
  function piecesShown(key) {
    const need = STARSHIP_PARTS[key].need, have = G.inter.starship ? need : G.inter.parts[key];
    const n = ST.pieces[key].length;
    return have >= need ? n : Math.min(n - 1, Math.floor(have / need * n + (have > 0 ? 0.999 : 0)));
  }
  function dropIn(g, delay = 0) {
    const home = g.userData.home || (g.userData.home = g.position.clone());
    g.visible = false;
    Tweens.add(0.75, (e, k) => {
      g.visible = true;
      g.position.copy(home); g.position.y += (1 - outBounce(k)) * 0.9;
      g.scale.setScalar(Math.max(1e-3, Ease.outBack(Math.min(1, k * 1.6))));
    }, { delay, onDone: () => {
      g.position.copy(home); g.scale.setScalar(1);
      if (g.parent) {
        const p = worldPosOf(g, null, new V3());
        FX.sparkle(p, { color: '#fff4a8', count: 8, size: 0.05 * ST.R, speed: 0.8 * ST.R });
      }
    } });
  }
  function syncStarship(anim) {
    if (!ST.built) return;
    const vis = Economy.interVisible('rockets') || G.inter.starship || Object.values(G.inter.parts).some((x) => x > 0);
    ST.dock.visible = vis;
    if (!vis) return;
    let d = 0;
    for (const key of ['hull', 'engine', 'fin']) {
      const n = piecesShown(key);
      ST.pieces[key].forEach((g, i) => {
        const want = i < n;
        if (want && !g.visible && !g.userData.dropping) {
          g.userData.dropping = true;
          dropIn(g, anim ? d : d * 0.3);
          Tweens.after((anim ? d : d * 0.3) + 0.8, () => { g.userData.dropping = false; });
          d += anim ? 0.12 : 0.05;
        } else if (!want && g.visible) g.visible = false;
      });
    }
    const done = !!G.inter.starship;
    ST.ghost.visible = !done;
    if (done !== ST.done) {
      ST.done = done;
      ST.lights.visible = done;
      if (done && anim) {
        popIn(ST.lights, { duration: 0.8 });
        boing(ST.ship, 0.3, 0.8);
        const p = worldPosOf(ST.ship, null, new V3());
        FX.sparkle(p, { color: CYAN, count: 30, size: 0.08 * ST.R, speed: 2.2 * ST.R });
        FX.ring(p, new V3(0, 1, 0), { color: CYAN, radius: 3 * ST.R, life: 1.1 });
        Tweens.after(0.25, () => FX.ring(p, new V3(0, 0, 1), { color: GOLD, radius: 2.4 * ST.R, life: 1.0 }));
      }
      const a0 = ST.arms.rotation.x, a1 = done ? -1.05 : 0;
      if (anim) Tweens.add(0.9, (e) => { ST.arms.rotation.x = lerp(a0, a1, e); }, { ease: Ease.outBack });
      else ST.arms.rotation.x = a1;
    }
  }
  function onPart(e) {
    syncStarship(true);
    if (ST.built && ST.dock.visible) {
      const p = worldPosOf(ST.ship, null, new V3());
      Tweens.after(0.7, () => FX.ring(p, new V3(0, 1, 0), { color: '#ff8a3d', radius: 1.2 * ST.R, life: 0.6 }));
    }
  }

  // ------------------------------------------------------------------ warships
  const SHIP_GEO = {};
  function shipGeos(cls) {
    if (SHIP_GEO[cls]) return SHIP_GEO[cls];
    const k = kit(), A = SHIP_ACCENT[cls], W = '#e6ebf3', D = '#3a4356', M = '#9aa6bb', D2 = '#59637a';
    const eng = (x, y, z, r) => k.add(GEO.cyl8, A, { pos: [x, y, z], rot: [0, 0, -HP], scale: [r, 0.012, r], glow: true, intensity: 2.6 });
    if (cls === 'scout') {
      k.add(GEO.cone4, W, { pos: [0.03, 0, 0], rot: [0, 0, -HP], scale: [0.1, 0.34, 0.12] })
        .add(GEO.box, M, { pos: [-0.07, -0.005, 0], scale: [0.13, 0.012, 0.3] })
        .add(GEO.box, A, { pos: [-0.1, -0.005, 0.15], scale: [0.08, 0.025, 0.025] })
        .add(GEO.box, A, { pos: [-0.1, -0.005, -0.15], scale: [0.08, 0.025, 0.025] })
        .add(GEO.box, A, { pos: [-0.1, 0.035, 0], scale: [0.08, 0.06, 0.012], rot: [0, 0, 0.4] })
        .add(GEO.box, D, { pos: [-0.135, 0, 0], scale: [0.04, 0.05, 0.06] })
        .add(GEO.ico0, CYAN, { pos: [0.06, 0.03, 0], scale: [0.07, 0.035, 0.04], glow: true, intensity: 1.8 });
      eng(-0.16, 0, 0, 0.045);
    } else if (cls === 'lancer') {
      k.add(GEO.cyl6, W, { pos: [0, 0, 0], rot: [0, 0, -HP], scale: [0.08, 0.42, 0.08] })
        .add(GEO.cone4, A, { pos: [0.33, 0, 0], rot: [0, 0, -HP], scale: [0.05, 0.26, 0.05] })
        .add(GEO.cyl6, A, { pos: [0.19, 0, 0], rot: [0, 0, -HP], scale: [0.105, 0.03, 0.105] })
        .add(GEO.box, D, { pos: [0.05, 0.045, 0], scale: [0.12, 0.03, 0.05] })
        .add(GEO.box, CYAN, { pos: [0.08, 0.06, 0], scale: [0.05, 0.012, 0.04], glow: true, intensity: 1.8 })
        .add(GEO.box, M, { pos: [-0.12, 0.06, 0], scale: [0.14, 0.08, 0.012], rot: [0, 0, 0.3] });
      for (const z of [-0.1, 0.1]) {
        k.add(GEO.cyl6, D2, { pos: [-0.06, 0, z], rot: [0, 0, -HP], scale: [0.05, 0.22, 0.05] })
          .add(GEO.cone6, A, { pos: [0.075, 0, z], rot: [0, 0, -HP], scale: [0.05, 0.05, 0.05] })
          .add(GEO.box, M, { pos: [-0.06, 0, z / 2], scale: [0.06, 0.015, 0.1] });
        eng(-0.175, 0, z, 0.035);
      }
      eng(-0.215, 0, 0, 0.06);
    } else if (cls === 'corvette') {
      k.add(GEO.box, W, { pos: [0, 0, 0], scale: [0.34, 0.1, 0.18] })
        .add(GEO.cone4, W, { pos: [0.255, 0, 0], rot: [HP / 2, 0, -HP], order: 'ZYX', scale: [0.22, 0.17, 0.22] })
        .add(GEO.box, A, { pos: [0, 0.005, 0], scale: [0.342, 0.022, 0.184] })
        .add(GEO.box, D, { pos: [-0.03, 0.07, 0], scale: [0.2, 0.05, 0.12] })
        .add(GEO.cyl8, M, { pos: [0.06, 0.11, 0], scale: [0.08, 0.04, 0.08] })
        .add(GEO.box, D, { pos: [0.13, 0.115, 0.015], scale: [0.12, 0.014, 0.014] })
        .add(GEO.box, D, { pos: [0.13, 0.115, -0.015], scale: [0.12, 0.014, 0.014] })
        .add(GEO.box, CYAN, { pos: [0.1, 0.045, 0], scale: [0.05, 0.02, 0.15], glow: true, intensity: 1.6 });
      for (const z of [-0.115, 0.115]) {
        k.add(GEO.cyl8, D2, { pos: [-0.15, 0, z], rot: [0, 0, -HP], scale: [0.075, 0.17, 0.075] })
          .add(GEO.cyl8, A, { pos: [-0.1, 0, z], rot: [0, 0, -HP], scale: [0.08, 0.025, 0.08] });
        eng(-0.24, 0, z, 0.055);
      }
    } else if (cls === 'cruiser') {
      k.add(GEO.cyl6, W, { pos: [0, 0, 0], rot: [0, 0, -HP], scale: [0.17, 0.62, 0.23] })
        .add(GEO.cone6, W, { pos: [0.41, 0, 0], rot: [0, 0, -HP], scale: [0.17, 0.2, 0.23] })
        .add(GEO.box, A, { pos: [0.05, 0, 0.11], scale: [0.4, 0.04, 0.02] })
        .add(GEO.box, A, { pos: [0.05, 0, -0.11], scale: [0.4, 0.04, 0.02] })
        .add(GEO.box, D2, { pos: [-0.16, 0.12, 0], scale: [0.13, 0.1, 0.09] })
        .add(GEO.box, W, { pos: [-0.16, 0.19, 0], scale: [0.08, 0.05, 0.14] })
        .add(GEO.box, CYAN, { pos: [-0.12, 0.195, 0], scale: [0.012, 0.02, 0.12], glow: true, intensity: 1.8 })
        .add(GEO.box, M, { pos: [-0.2, 0.26, 0], scale: [0.012, 0.1, 0.012] });
      for (const [x, z] of [[0.18, 0.06], [0.18, -0.06], [0.02, 0.075], [0.02, -0.075]]) {
        k.add(GEO.ico0, M, { pos: [x, 0.075, z], scale: 0.07 })
          .add(GEO.box, D, { pos: [x + 0.06, 0.08, z], scale: [0.09, 0.012, 0.012] });
      }
      for (const z of [-0.075, 0, 0.075]) {
        k.add(GEO.cyl8, D2, { pos: [-0.34, 0, z], rot: [0, 0, -HP], scale: [0.08, 0.08, 0.08] });
        eng(-0.385, 0, z, 0.065);
      }
    } else {
      k.add(GEO.box, D2, { pos: [0, -0.02, 0], scale: [0.98, 0.15, 0.46] })
        .add(GEO.box, W, { pos: [-0.04, 0.1, 0], scale: [0.72, 0.12, 0.32] })
        .add(GEO.cone4, D2, { pos: [0.66, -0.02, 0], rot: [HP / 2, 0, -HP], order: 'ZYX', scale: [0.46, 0.36, 0.46] })
        .add(GEO.cone4, W, { pos: [0.46, 0.1, 0], rot: [HP / 2, 0, -HP], order: 'ZYX', scale: [0.33, 0.2, 0.33] })
        .add(GEO.box, A, { pos: [-0.15, 0.24, 0], scale: [0.48, 0.12, 0.03] })
        .add(GEO.box, D, { pos: [-0.33, 0.22, 0], scale: [0.12, 0.16, 0.1] })
        .add(GEO.box, CYAN, { pos: [-0.27, 0.27, 0], scale: [0.012, 0.025, 0.09], glow: true, intensity: 1.8 })
        .add(GEO.ico1, A, { pos: [0.16, 0.2, 0], scale: 0.14, glow: true, intensity: 2.8 })
        .add(GEO.torus, M, { pos: [0.16, 0.2, 0], rot: [HP, 0, 0], scale: [0.34, 0.34, 0.6] });
      for (const z of [-1, 1]) {
        k.add(GEO.box, M, { pos: [-0.08, -0.03, z * 0.25], scale: [0.34, 0.08, 0.06] })
          .add(GEO.box, A, { pos: [-0.08, -0.03, z * 0.282], scale: [0.3, 0.02, 0.006], glow: true, intensity: 1.6 })
          .add(GEO.box, A, { pos: [0.2, -0.02, z * 0.232], scale: [0.4, 0.03, 0.006] });
        for (let i = 0; i < 3; i++) k.add(GEO.cyl8, M, { pos: [0.25 - i * 0.2, 0.17, z * 0.12], scale: [0.06, 0.03, 0.06] })
          .add(GEO.box, D, { pos: [0.3 - i * 0.2, 0.18, z * 0.12], scale: [0.08, 0.012, 0.012] });
      }
      for (const z of [-0.16, -0.08, 0, 0.08, 0.16]) {
        k.add(GEO.cyl8, D, { pos: [-0.52, -0.02, z], rot: [0, 0, -HP], scale: [0.075, 0.08, 0.075] });
        eng(-0.565, -0.02, z, 0.06);
      }
    }
    SHIP_GEO[cls] = k.geos();
    return SHIP_GEO[cls];
  }
  const FLEET_SLOTS = {
    dreadnought: [[-0.95, 0, -0.6], [-0.95, 0, 0.6]],
    cruiser: [[-0.1, 0.48, -0.85], [-0.1, 0.48, 0], [-0.1, 0.48, 0.85]],
    corvette: [[0.42, -0.38, -1.0], [0.42, -0.38, -0.34], [0.42, -0.38, 0.34], [0.42, -0.38, 1.0]],
    lancer: [[0.75, 0.82, -0.8], [0.75, 0.82, -0.27], [0.75, 0.82, 0.27], [0.75, 0.82, 0.8]],
    scout: [[1.05, -0.86, -0.85], [1.25, -0.86, -0.52], [1.45, -0.86, -0.18], [1.45, -0.86, 0.18], [1.25, -0.86, 0.52], [1.05, -0.86, 0.85]],
  };
  function makeShip(cls, i) {
    const g = kitGroup(shipGeos(cls), true);
    const s = FLEET_SLOTS[cls][i] || [0, 0, 0];
    g.userData.home = new V3(s[0], s[1], s[2]);
    g.userData.cls = cls;
    g.userData.phase = Math.random() * TAU;
    g.position.copy(g.userData.home);
    return g;
  }
  function syncFleet(anim) {
    if (!ST.built) return;
    let d = 0;
    for (const c of SHIP_ORDER) {
      const list = ST.ships[c];
      const want = Math.min(SHIP_CAP[c], G.inter.ships[c] || 0);
      while (list.length < want) {
        const g = makeShip(c, list.length);
        ST.fleet.add(g);
        list.push(g);
        const delay = d; d += anim ? 0.15 : 0.04;
        popIn(g, { delay, duration: anim ? 1.0 : 0.6 });
        if (anim) {
          // warp-in: slide from far ahead + flash
          const home = g.userData.home.clone();
          g.userData.warp = true;
          Tweens.add(0.7, (e) => { g.position.copy(home); g.position.x -= (1 - e) * 3.5; }, { delay, ease: Ease.outCubic,
            onDone: () => {
              g.userData.warp = false;
              const p = worldPosOf(g, null, new V3());
              FX.sparkle(p, { color: SHIP_ACCENT[c], count: 14, size: 0.06 * ST.R, speed: 1.4 * ST.R });
              FX.ring(p, new V3(0, 1, 0), { color: SHIP_ACCENT[c], radius: 0.45 * ST.R, life: 0.6 });
            } });
        }
      }
      while (list.length > want) {
        const g = list.pop();
        const s0 = g.scale.x;
        if (anim) {
          const p = worldPosOf(g, null, new V3());
          FX.emit({ pos: p, count: 14, speed: 1.6 * ST.R, size: 0.05 * ST.R, life: 0.9, color: '#ff9a5a', colorEnd: '#3a4356', glow: false, drag: 1.2 });
          Tweens.add(0.4, (e) => g.scale.setScalar(Math.max(1e-3, s0 * (1 - e))), { onDone: () => g.parent && g.parent.remove(g) });
        } else if (g.parent) g.parent.remove(g);
      }
      const ships = G.inter.ships[c] || 0, act = G.inter.active[c] || 0;
      const lit = ships ? Math.round(list.length * act / ships) : 0;
      list.forEach((g, i) => { g.userData.active = i < lit; if (g.userData.glow) g.userData.glow.visible = i < lit; });
    }
  }
  function clearFleet() {
    for (const c in ST.ships) { for (const g of ST.ships[c]) if (g.parent) g.parent.remove(g); ST.ships[c].length = 0; }
  }
  function updateStation(dt, t) {
    if (!ST.built) return;
    if (World.bodies.station && ST.root.parent !== World.bodies.station) World.bodies.station.add(ST.root);
    if (ST.dock.visible) {
      if (ST.done) {
        ST.hover = Math.min(1, ST.hover + dt * 0.6);
        ST.ship.position.y = ST.hover * (0.12 + Math.sin(t * 1.3) * 0.035);
        ST.ship.rotation.x = Math.sin(t * 0.9) * 0.04 * ST.hover;
        for (const p of ST.plumes) { const f = 0.85 + Math.sin(t * 30 + p.userData.s * 9) * 0.12 + Math.random() * 0.06; p.scale.y = 0.32 * p.userData.s * f; }
      } else {
        ST.hover = 0; ST.ship.position.y = 0; ST.ship.rotation.x = 0;
        ST.ghost.material.opacity = 0.2 + 0.14 * Math.sin(t * 2.2);
      }
    }
    for (const c of SHIP_ORDER) {
      for (const g of ST.ships[c]) {
        if (g.userData.warp) continue;
        const ph = g.userData.phase, h = g.userData.home;
        const act = g.userData.active;
        g.position.set(h.x + (act ? Math.sin(t * 0.4 + ph) * 0.03 : 0), h.y + Math.sin(t * (act ? 1.1 : 0.5) + ph) * (act ? 0.045 : 0.015), h.z);
        g.rotation.x = Math.sin(t * 0.8 + ph) * (act ? 0.07 : 0.02);
        g.rotation.z = Math.sin(t * 0.6 + ph * 2) * 0.03;
      }
    }
  }

  // ------------------------------------------------------------------ GALAXY MAP decoration
  const GX = { ok: false, root: null, deco: null, marks: null, gs: 6, markers: {}, shown: {}, hold: {}, ownLines: null, range: null, rangeR: 0, rangeAnim: null,
    terr: null, halo: null, sel: null, sol: null, billQ: new THREE.Quaternion() };
  const RING = new THREE.RingGeometry(0.78, 1, 32);
  const RING_THIN = new THREE.RingGeometry(0.9, 1, 32);
  const DISC6 = new THREE.CircleGeometry(1, 6);
  const DISC8 = new THREE.CircleGeometry(1, 8);
  const ARROW = new THREE.ConeGeometry(0.42, 1.5, 4).rotateX(HP);
  const _addMats = new Map();
  /** shared additive unlit material (blooms) */
  function addMat(color, opacity = 1, intensity = 1.5) {
    const key = color + '|' + opacity + '|' + intensity;
    let m = _addMats.get(key);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), transparent: true, opacity,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      _addMats.set(key, m);
    }
    return m;
  }
  function freshAddMat(color, opacity = 1, intensity = 1.5) {
    return new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), transparent: true, opacity,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  }
  function starLocal(id, out = new V3()) {
    const o = World.galaxy && World.galaxy.stars && World.galaxy.stars[id];
    if (o && o.parent === GX.root) return out.copy(o.position);
    return out.copy(World.starPos(id));
  }
  function toWorld(local, out = new V3()) { return GX.root.localToWorld(out.copy(local)); }
  /** ~1% of the screen height at that galaxy-local point (keeps markers/FX the same size at any zoom) */
  function S(local) {
    toWorld(local, _v3);
    return Math.max(0.05, World.camera.position.distanceTo(_v3) * 0.0084);
  }
  const FAR_HIDE = 0.6;
  /** 0 = local star map view .. 1 = whole galaxy in view (12_galaxy.js) */
  const galFar = () => (typeof Galaxy !== 'undefined' && Galaxy.farK) || 0;
  /** galaxy camera presets from 12_galaxy.js ('home' = Sol neighbourhood, 'far' = whole spiral) */
  function galView(kind) {
    if (typeof Galaxy !== 'undefined' && Galaxy.overview && Galaxy.home) safe(() => (kind === 'far' ? Galaxy.overview() : Galaxy.home()));
    else viewOnMap(null);
  }
  function starState(id) {
    const st = G.inter.stars[id];
    if (st && st.owned) return 'owned';
    if (st && st.spied) return 'spied';
    if (st && st.explored) return 'explored';
    return Economy.starVisible(id) ? 'range' : 'none';
  }

  function galaxyInit() {
    const gal = World.galaxy;
    if (!gal || !gal.root) return;
    GX.root = gal.root;
    GX.deco = new THREE.Group();
    GX.deco.name = 'interstellar-galaxy';
    GX.root.add(GX.deco);
    // per-star markers, Sol flag + selection live in their own group: hidden when the whole galaxy is in view
    GX.marks = new THREE.Group();
    GX.marks.name = 'interstellar-marks';
    GX.deco.add(GX.marks);
    const s0 = STAR_ORDER[0];
    GX.gs = (World.starPos(s0).length() / STARS[s0].dist) || 6;
    const n = STAR_ORDER.length, dm = new THREE.Object3D();
    // faction territory: hex tiles on the galactic plane + soft faceted halos
    GX.terr = new THREE.InstancedMesh(DISC6, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.13, blending: THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide, toneMapped: false }), n);
    GX.halo = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.05,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), n);
    const rnd = mulberry32(77);
    STAR_ORDER.forEach((id, i) => {
      starLocal(id, dm.position);
      dm.rotation.set(-HP, 0, rnd() * TAU);
      dm.scale.setScalar(GX.gs * (2.1 + rnd() * 0.8));
      dm.updateMatrix(); GX.terr.setMatrixAt(i, dm.matrix);
      dm.rotation.set(rnd() * TAU, rnd() * TAU, 0);
      dm.scale.setScalar(GX.gs * (1.2 + rnd() * 0.5));
      dm.updateMatrix(); GX.halo.setMatrixAt(i, dm.matrix);
      GX.terr.setColorAt(i, new THREE.Color('#ffffff'));
      GX.halo.setColorAt(i, new THREE.Color('#ffffff'));
    });
    for (const m of [GX.terr, GX.halo]) { m.frustumCulled = false; m.renderOrder = -2; GX.deco.add(m); }
    // detection range sphere: low-poly wireframe + equator band + faint fill
    GX.range = new THREE.Group();
    const wire = new THREE.LineSegments(new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(1, 2)), new THREE.LineBasicMaterial({
      color: new THREE.Color(CYAN).multiplyScalar(1.1), transparent: true, opacity: 0.09, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    const eqPts = [];
    for (let i = 0; i <= 96; i++) { const a = i / 96 * TAU; eqPts.push(new V3(Math.cos(a), 0, Math.sin(a))); }
    const eq = new THREE.Line(new THREE.BufferGeometry().setFromPoints(eqPts), new THREE.LineBasicMaterial({
      color: new THREE.Color(CYAN).multiplyScalar(1.6), transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    const fill = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(CYAN), transparent: true,
      opacity: 0.025, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide, toneMapped: false }));
    const ticks = new THREE.Group();
    for (let i = 0; i < 12; i++) {
      const a = i / 12 * TAU;
      const tk = new THREE.Mesh(GEO.box, addMat(CYAN, 0.8, 1.6));
      tk.position.set(Math.cos(a), 0, Math.sin(a));
      tk.rotation.y = -a;
      tk.scale.set(0.012, 0.006, 0.05);
      ticks.add(tk);
    }
    GX.range.add(fill, wire, eq, ticks);
    GX.range.userData = { wire, eq, fill };
    GX.range.visible = false;
    GX.deco.add(GX.range);
    // lines Sol -> owned stars
    GX.ownLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({
      color: new THREE.Color(OWN).multiplyScalar(1.4), transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    GX.ownLines.frustumCulled = false;
    GX.deco.add(GX.ownLines);
    // Sol home marker
    GX.sol = new THREE.Group();
    const solIn = new THREE.Group();
    solIn.add(new THREE.Mesh(RING, addMat(OWN, 0.9, 1.5)));
    const r2 = new THREE.Mesh(RING_THIN, addMat(GOLD, 0.6, 1.4)); r2.scale.setScalar(1.45); solIn.add(r2);
    solIn.add(flagMesh(OWN));
    GX.sol.add(solIn);
    GX.sol.userData.inner = solIn;
    GX.marks.add(GX.sol);
    // selection brackets
    GX.sel = new THREE.Group();
    const bin = new THREE.Group();
    for (let i = 0; i < 4; i++) {
      const c = new THREE.Group();
      const a = new THREE.Mesh(GEO.box, addMat(GOLD, 1, 1.8)); a.scale.set(0.7, 0.14, 0.01); a.position.set(0.28, 0, 0);
      const b = new THREE.Mesh(GEO.box, addMat(GOLD, 1, 1.8)); b.scale.set(0.14, 0.7, 0.01); b.position.set(0, 0.28, 0);
      c.add(a, b);
      c.position.set(i % 2 ? 1.7 : -1.7, i < 2 ? -1.7 : 1.7, 0);
      c.rotation.z = [0, HP, -HP, Math.PI][i];
      bin.add(c);
    }
    GX.sel.add(bin);
    GX.sel.userData.inner = bin;
    GX.sel.visible = false;
    GX.marks.add(GX.sel);
    gpInit();
    GX.ok = true;
  }
  function flagMesh(color) {
    const g = new THREE.Group();
    const pole = new THREE.Mesh(GEO.box, addMat('#ffffff', 0.95, 1.2));
    pole.scale.set(0.09, 1.5, 0.01); pole.position.set(0.95, 1.35, 0);
    const fl = new THREE.Mesh(GEO.flag, addMat(color, 0.95, 1.7));
    fl.position.set(0.99, 1.45, 0);
    g.add(pole, fl);
    return g;
  }
  function eyeGlyph(color) {
    const g = new THREE.Group();
    const lid = new THREE.Mesh(RING, addMat(color, 0.95, 1.7)); lid.scale.set(0.9, 0.48, 1);
    const pupil = new THREE.Mesh(DISC8, addMat(color, 0.95, 1.9)); pupil.scale.setScalar(0.26);
    g.add(lid, pupil);
    g.position.set(-1.2, 1.25, 0);
    g.scale.setScalar(0.75);
    return g;
  }
  function markerGroup(id) {
    let m = GX.markers[id];
    if (!m) {
      m = new THREE.Group();
      starLocal(id, m.position);
      const inner = new THREE.Group();
      m.add(inner);
      m.userData.inner = inner;
      m.userData.id = id;
      GX.marks.add(m);
      GX.markers[id] = m;
    }
    return m;
  }
  function setMarkerState(id, state, anim) {
    const m = markerGroup(id), inner = m.userData.inner;
    inner.clear();
    GX.shown[id] = state;
    m.visible = state !== 'none';
    if (state === 'none') return;
    const fc = factionColor(STARS[id].faction);
    if (state === 'range') {
      inner.add(new THREE.Mesh(RING_THIN, addMat('#ffffff', 0.5, 1.1)));
    } else if (state === 'owned') {
      inner.add(new THREE.Mesh(RING, addMat(OWN, 1, 1.7)));
      const o = new THREE.Mesh(RING_THIN, addMat(fc, 0.8, 1.4)); o.scale.setScalar(1.4); inner.add(o);
      inner.add(flagMesh(OWN));
    } else {
      inner.add(new THREE.Mesh(RING, addMat(fc, 0.9, 1.5)));
      if (state === 'spied') inner.add(eyeGlyph(CYAN));
    }
    if (anim) popIn(inner, { duration: 0.9 });
    else inner.scale.setScalar(1);
  }
  function refreshGalaxy(animIds = null) {
    if (!GX.ok) return;
    const comms = Economy.interVisible('comms');
    GX.range.visible = comms;
    GX.terr.visible = GX.halo.visible = comms;
    const owned = [];
    const col = new THREE.Color();
    STAR_ORDER.forEach((id, i) => {
      const want = GX.hold[id] != null ? GX.hold[id] : (comms ? starState(id) : 'none');
      if (want !== GX.shown[id]) setMarkerState(id, want, !!(animIds && animIds.includes(id)));
      if (GX.shown[id] === 'owned') owned.push(id);
      const inR = Economy.starVisible(id) || (G.inter.stars[id] && G.inter.stars[id].explored);
      col.set(GX.shown[id] === 'owned' ? OWN : factionColor(STARS[id].faction)).multiplyScalar(inR ? 1 : 0.32);
      GX.terr.setColorAt(i, col);
      GX.halo.setColorAt(i, col);
    });
    GX.terr.instanceColor.needsUpdate = true;
    GX.halo.instanceColor.needsUpdate = true;
    const pos = new Float32Array(owned.length * 6);
    owned.forEach((id, i) => { starLocal(id, _v); pos.set([0, 0, 0, _v.x, _v.y, _v.z], i * 6); });
    GX.ownLines.geometry.dispose();
    GX.ownLines.geometry = new THREE.BufferGeometry();
    GX.ownLines.geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    if (!GX.rangeAnim) GX.rangeR = Economy.range();
    GX.range.scale.setScalar(Math.max(0.01, GX.rangeR * GX.gs));
    if (I.selected && !STARS[I.selected]) I.selected = null;
  }
  function galaxyRangePulse() {
    if (!GX.ok) return;
    refreshGalaxy();
    const r0 = GX.rangeR, r1 = Economy.range();
    if (GX.rangeAnim) GX.rangeAnim.dead = true;
    GX.rangeAnim = Tweens.add(1.4, (e) => { GX.rangeR = lerp(r0, r1, e); GX.range.scale.setScalar(Math.max(0.01, GX.rangeR * GX.gs)); },
      { ease: Ease.outElastic, onDone: () => { GX.rangeAnim = null; GX.rangeR = r1; refreshGalaxy(); } });
    gRing({ pos: new V3(), color: CYAN, r0: Math.max(1, r0 * GX.gs), r1: r1 * GX.gs * 1.08, life: 1.3, opacity: 0.7, flat: true });
    gRing({ pos: new V3(), color: '#ffffff', r0: 1, r1: r1 * GX.gs, life: 1.0, opacity: 0.5, flat: true, delay: 0.15 });
  }

  // ---- galaxy particle helper (FX lives in the system scene; this is our own small pool)
  const GP = { mesh: null, list: [], rings: [], flashes: [], extras: [], MAX: 900, lastN: 0 };
  const _gc = new THREE.Color(), _gb = new THREE.Color(0, 0, 0), _gd = new THREE.Object3D();
  function gpInit() {
    GP.mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }), GP.MAX);
    GP.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    GP.mesh.setColorAt(0, _gc.set(1, 1, 1));
    GP.mesh.count = 0;
    GP.mesh.frustumCulled = false;
    GX.deco.add(GP.mesh);
  }
  function randDir(out) {
    const u = Math.random() * 2 - 1, th = Math.random() * TAU, s = Math.sqrt(1 - u * u);
    return out.set(s * Math.cos(th), u, s * Math.sin(th));
  }
  /** gEmit({pos(local), dir?, cone, speed, count, life, size, color, colorEnd, drag, spread}) sizes/speeds in galaxy units */
  function gEmit(o) {
    const c0 = new THREE.Color(o.color || '#ffffff'), c1 = new THREE.Color(o.colorEnd || o.color || '#ffffff');
    for (let i = 0; i < (o.count || 8); i++) {
      if (GP.list.length >= GP.MAX) GP.list.shift();
      const p = { p: o.pos.clone(), v: new V3(), age: 0, life: (o.life || 0.8) * rand(0.7, 1.3), s0: (o.size || 1) * rand(0.6, 1.4), c0, c1, drag: o.drag ?? 2 };
      if (o.spread) p.p.add(randDir(_v).multiplyScalar(Math.random() * o.spread));
      const sp = (o.speed || 2) * rand(0.5, 1.5);
      if (o.dir) p.v.copy(o.dir).normalize().addScaledVector(randDir(_v), o.cone ?? 0.6).normalize().multiplyScalar(sp);
      else randDir(p.v).multiplyScalar(sp);
      GP.list.push(p);
    }
  }
  /** billboard ring growing r0 -> r1 (galaxy units) */
  function gRing({ pos, color = '#ffffff', r0 = 0.5, r1 = 6, life = 0.8, opacity = 0.9, delay = 0, flat = false, thin = false }) {
    if (!GX.ok) return;
    const m = new THREE.Mesh(thin ? RING_THIN : RING, freshAddMat(color, opacity, 1.6));
    m.position.copy(pos);
    m.visible = false;
    if (flat) m.rotation.x = -HP;
    m.renderOrder = 6;
    GX.deco.add(m);
    GP.rings.push({ m, age: -delay, life, r0, r1, op: opacity, flat });
  }
  function gFlash(pos, color, size, life = 0.35, delay = 0) {
    if (!GX.ok) return;
    const m = new THREE.Mesh(GEO.ico1, freshAddMat(color, 1, 2.2));
    m.position.copy(pos);
    m.visible = false;
    m.rotation.set(rand(0, TAU), rand(0, TAU), 0);
    GX.deco.add(m);
    GP.flashes.push({ m, age: -delay, life, size });
  }
  function gpUpdate(dt) {
    if (!GX.ok) return;
    let n = 0;
    for (let i = GP.list.length - 1; i >= 0; i--) {
      const p = GP.list[i];
      p.age += dt;
      if (p.age >= p.life) { GP.list.splice(i, 1); continue; }
      const k = p.age / p.life;
      p.v.multiplyScalar(Math.exp(-p.drag * dt));
      p.p.addScaledVector(p.v, dt);
      _gd.position.copy(p.p);
      _gd.rotation.set(p.age * 5, p.age * 3, 0);
      _gd.scale.setScalar(Math.max(1e-3, p.s0 * (1 - k) * (k < 0.1 ? k / 0.1 : 1)));
      _gd.updateMatrix();
      GP.mesh.setMatrixAt(n, _gd.matrix);
      _gc.copy(p.c0).lerp(p.c1, k).lerp(_gb, Math.max(0, (k - 0.5) * 2));
      GP.mesh.setColorAt(n, _gc);
      n++;
    }
    if (n > 0 || GP.lastN > 0) {
      GP.mesh.instanceMatrix.needsUpdate = true;
      if (GP.mesh.instanceColor) GP.mesh.instanceColor.needsUpdate = true;
    }
    GP.mesh.count = n;
    GP.lastN = n;
    for (let i = GP.rings.length - 1; i >= 0; i--) {
      const r = GP.rings[i];
      r.age += dt;
      if (r.age < 0) continue;
      const k = r.age / r.life;
      if (k >= 1) { GX.deco.remove(r.m); r.m.material.dispose(); GP.rings.splice(i, 1); continue; }
      r.m.visible = true;
      r.m.scale.setScalar(Math.max(0.01, lerp(r.r0, r.r1, Ease.outCubic(k))));
      r.m.material.opacity = r.op * (1 - k);
      if (!r.flat) r.m.quaternion.copy(GX.billQ);
    }
    for (let i = GP.flashes.length - 1; i >= 0; i--) {
      const f = GP.flashes[i];
      f.age += dt;
      if (f.age < 0) continue;
      const k = f.age / f.life;
      if (k >= 1) { GX.deco.remove(f.m); f.m.material.dispose(); GP.flashes.splice(i, 1); continue; }
      f.m.visible = true;
      f.m.scale.setScalar(Math.max(0.01, f.size * (k < 0.25 ? Ease.outBack(k / 0.25) : 1 + (k - 0.25) * 0.4)));
      f.m.material.opacity = k < 0.25 ? 1 : 1 - (k - 0.25) / 0.75;
    }
  }

  // ---- galaxy animations
  function arcPoints(a, b, lift = 0.22, n = 64) {
    const mid = a.clone().add(b).multiplyScalar(0.5);
    const len = a.distanceTo(b);
    const c = mid.add(new V3(0, len * lift, 0));
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, u = 1 - t;
      pts.push(new V3(u * u * a.x + 2 * u * t * c.x + t * t * b.x, u * u * a.y + 2 * u * t * c.y + t * t * b.y, u * u * a.z + 2 * u * t * c.z + t * t * b.z));
    }
    return pts;
  }
  function pathAt(pts, t, out) {
    const f = clamp(t, 0, 1) * (pts.length - 1), i = Math.min(pts.length - 2, Math.floor(f));
    return out.copy(pts[i]).lerp(pts[i + 1], f - i);
  }
  /** glowing low-poly tube along pts, grows with grow(k), fades with fade(k) */
  function routeTube(pts, color, radius) {
    const curve = new THREE.CatmullRomCurve3(pts);
    const segs = 72, rad = 4;
    const geo = new THREE.TubeGeometry(curve, segs, radius, rad, false);
    const m = new THREE.Mesh(geo, freshAddMat(color, 0.85, 1.6));
    geo.setDrawRange(0, 0);
    GX.deco.add(m);
    const total = segs * rad * 6;
    return {
      m,
      grow(k) { geo.setDrawRange(0, Math.floor(total * clamp(k, 0, 1) / 6) * 6); },
      fade(dur, delay = 0) {
        Tweens.add(dur, (e) => { m.material.opacity = 0.85 * (1 - e); }, { delay, onDone: () => { GX.deco.remove(m); geo.dispose(); m.material.dispose(); } });
      },
    };
  }
  function mover(color, scale) {
    const g = new THREE.Group();
    const a = new THREE.Mesh(ARROW, addMat('#ffffff', 1, 1.8));
    const w = new THREE.Mesh(GEO.box, addMat(color, 1, 1.8)); w.scale.set(1.3, 0.08, 0.35); w.position.z = -0.25;
    g.add(a, w);
    g.scale.setScalar(scale);
    GX.deco.add(g);
    return g;
  }
  /** fly `count` arrows along an arc from Sol to the star. cb(onArrive) */
  function flight(id, { color, count = 1, dur, lift = 0.22, size = 1, trail = color, onArrive }) {
    const B = starLocal(id, new V3()), A = new V3();
    const pts = arcPoints(A, B, lift);
    const s = S(B) * 1.3;
    const tube = routeTube(pts, color, s * 0.1);
    const ships = [];
    const offs = [[0, 0, 0], [-1.3, 0.5, 1.1], [-1.3, -0.5, -1.1], [-2.5, 0.9, 2.1], [-2.5, -0.9, -2.1]];
    for (let i = 0; i < count; i++) {
      const g = mover(color, s * size * (i ? 0.75 : 1));
      g.visible = false;
      ships.push(g);
    }
    const look = new V3(), tw = new V3();
    Tweens.add(dur, (e, k) => {
      tube.grow(Math.min(1, k * 1.35));
      ships.forEach((g, i) => {
        const kk = clamp(e - i * 0.015, 0, 1);
        pathAt(pts, kk, g.position);
        pathAt(pts, Math.min(1, kk + 0.02), look);
        const o = offs[i];
        if (i) { _v.set(o[2], o[1], 0).multiplyScalar(s * 0.7); g.position.add(_v); look.add(_v); }
        g.visible = kk > 0.001;
        g.lookAt(toWorld(look, tw));
        if (Math.random() < 0.8) gEmit({ pos: g.position, count: 1, speed: s * 0.4, size: s * 0.28, life: 0.55, color: trail, drag: 3 });
      });
    }, { ease: Ease.inOutSine, onDone: () => {
      ships.forEach((g) => GX.deco.remove(g));
      tube.fade(1.2, 0.3);
      if (onArrive) onArrive(B, s);
    } });
  }
  function release(id, anim = true) { delete GX.hold[id]; refreshGalaxy(anim ? [id] : null); if (HUD_STATE.dirty) HUD_STATE.dirty(); }
  function holdStar(id) { if (GX.ok && GX.hold[id] == null) GX.hold[id] = GX.shown[id] || 'none'; }

  function animTravel(e) {
    const id = e.star;
    if (!GX.ok || !STARS[id]) return;
    holdStar(id);
    const fc = factionColor(STARS[id].faction);
    flight(id, { color: CYAN, dur: 1.6 + STARS[id].dist * 0.05, lift: 0.18, size: 1.3, trail: '#bff4ff', onArrive: (B, s) => {
      gFlash(B, '#ffffff', s * 1.8, 0.45);
      gRing({ pos: B, color: fc, r0: s * 0.5, r1: s * 5, life: 0.9 });
      gRing({ pos: B, color: CYAN, r0: s * 0.3, r1: s * 3.5, life: 0.7, delay: 0.12, thin: true });
      gEmit({ pos: B, count: 26, speed: s * 4, size: s * 0.3, life: 0.9, color: '#ffffff', colorEnd: fc });
      release(id);
    } });
  }
  function animSpy(e) {
    const id = e.star;
    if (!GX.ok || !STARS[id]) return;
    holdStar(id);
    flight(id, { color: '#3ec7ff', dur: 0.9 + STARS[id].dist * 0.025, lift: 0.3, size: 0.75, onArrive: (B, s) => {
      for (let i = 0; i < 3; i++) gRing({ pos: B, color: '#3ec7ff', r0: s * 0.4, r1: s * 4.2, life: 0.8, delay: i * 0.22, thin: true });
      Tweens.after(0.7, () => {
        if (e.ok) {
          gFlash(B, OWN, s * 1.6, 0.4);
          gEmit({ pos: B, count: 16, speed: s * 3, size: s * 0.22, life: 0.7, color: OWN, colorEnd: CYAN });
        } else {
          gFlash(B, RED, s * 2.0, 0.5);
          gRing({ pos: B, color: RED, r0: s * 0.5, r1: s * 4.5, life: 0.7 });
          gEmit({ pos: B, count: 22, speed: s * 3.5, size: s * 0.3, life: 1.1, color: '#ff8a5a', colorEnd: '#4a5468', drag: 1.2 });
        }
        release(id);
      });
    } });
  }
  function animInvade(e) {
    const id = e.star;
    if (!GX.ok || !STARS[id]) return;
    holdStar(id);
    const fc = factionColor(STARS[id].faction);
    flight(id, { color: '#ff8a3d', count: 5, dur: 1.8 + STARS[id].dist * 0.04, lift: 0.14, size: 1.0, trail: '#ffb36b', onArrive: (B, s) => {
      const T = 1.9;
      let acc = 0;
      Tweens.add(T, () => {
        acc += 1;
        if (acc % 2) return;
        const p = B.clone().add(randDir(_v).multiplyScalar(s * rand(0.6, 2.4)));
        gFlash(p, Math.random() < 0.5 ? '#ffb36b' : (Math.random() < 0.5 ? '#ffffff' : fc), s * rand(1.0, 2.2), 0.3);
        const q = B.clone().add(randDir(_v2).multiplyScalar(s * rand(0.6, 2.4)));
        gEmit({ pos: p, dir: q.clone().sub(p), cone: 0.05, count: 3, speed: s * 10, size: s * 0.32, life: 0.3, color: Math.random() < 0.5 ? '#ff6b4a' : CYAN, drag: 0 });
        if (Math.random() < 0.3) gEmit({ pos: p, count: 4, speed: s * 2, size: s * 0.3, life: 0.5, color: '#fff1b0', colorEnd: '#ff6b4a' });
      }, { onDone: () => {
        if (e.ok) {
          gFlash(B, GOLD, s * 2.4, 0.6);
          gRing({ pos: B, color: GOLD, r0: s * 0.6, r1: s * 6, life: 1.0 });
          gRing({ pos: B, color: OWN, r0: s * 0.4, r1: s * 4, life: 0.8, delay: 0.15, thin: true });
          gEmit({ pos: B, count: 30, speed: s * 4.5, size: s * 0.3, life: 1.0, color: '#fff4a8', colorEnd: OWN });
        } else {
          gFlash(B, RED, s * 2.2, 0.5);
          gRing({ pos: B, color: RED, r0: s * 0.6, r1: s * 5.5, life: 0.9 });
          gEmit({ pos: B, count: 34, speed: s * 3.2, size: s * 0.34, life: 1.4, color: '#9aa6bb', colorEnd: '#2c3446', drag: 0.9 });
          gEmit({ pos: B, count: 14, speed: s * 4, size: s * 0.22, life: 0.6, color: '#ff8a5a', drag: 2 });
        }
        release(id);
      } });
    } });
  }
  function animAbsorb(e) {
    const id = e.star;
    if (!GX.ok || !STARS[id]) return;
    holdStar(id);
    const B = starLocal(id, new V3());
    const s = S(B) * 1.3;
    const pts = arcPoints(new V3(), B, 0.1);
    const tube = routeTube(pts, GOLD, s * 0.07);
    Tweens.add(1.8, (e2) => tube.grow(e2), { ease: Ease.inOutSine, onDone: () => tube.fade(1.6, 0.6) });
    for (let i = 0; i < 4; i++) gRing({ pos: B, color: GOLD, r0: s * 0.4, r1: s * 7, life: 2.2, delay: 0.3 + i * 0.45, opacity: 0.7 });
    let acc = 0;
    Tweens.add(2.6, () => {
      if ((acc++ % 3) === 0) gEmit({ pos: B, count: 2, spread: s * 2.5, dir: new V3(0, 1, 0), cone: 0.5, speed: s * 0.9, size: s * 0.24, life: 1.4, color: '#fff1b0', colorEnd: GOLD, drag: 0.4 });
    }, { onDone: () => {
      gFlash(B, GOLD, s * 2.0, 0.6);
      gRing({ pos: B, color: OWN, r0: s * 0.5, r1: s * 4.5, life: 0.9, thin: true });
      release(id);
    } });
  }

  // ---- per-frame galaxy upkeep (billboards, screen-constant scale, labels)
  function updateGalaxy(dt, t) {
    if (!GX.ok) return;
    const on = World.mode === 'galaxy';
    GX.root.getWorldQuaternion(_q).invert();
    GX.billQ.copy(_q).multiply(World.camera.quaternion);
    gpUpdate(dt);
    if (!on) { hideLabels(); return; }
    // zoomed out to the whole spiral (Galaxy.farK): fade the local decorations, hide markers + labels
    const far = galFar(), fk = 1 - clamp((far - 0.3) / 0.45, 0, 1);
    GX.terr.material.opacity = 0.13 * fk;
    GX.halo.material.opacity = 0.05 * fk;
    GX.range.userData.wire.material.opacity = 0.09 * fk;
    GX.range.userData.fill.material.opacity = 0.025 * fk;
    GX.marks.visible = far < FAR_HIDE;
    GX.range.rotation.y += dt * 0.03;
    const eqm = GX.range.userData.eq.material;
    eqm.opacity = (0.5 + 0.25 * Math.sin(t * 1.6)) * fk;
    GX.ownLines.material.opacity = (0.4 + 0.2 * Math.sin(t * 2.0)) * fk;
    if (!GX.marks.visible) { hideLabels(); I.hovered = null; return; }
    for (const id in GX.markers) {
      const m = GX.markers[id];
      if (!m.visible) continue;
      const s = S(m.position) * 1.55;
      m.scale.setScalar(s);
      m.quaternion.copy(GX.billQ);
      if (GX.shown[id] === 'range') m.userData.inner.rotation.z = t * 0.4;
    }
    GX.sol.scale.setScalar(S(GX.sol.position) * 1.9 * (1 + 0.06 * Math.sin(t * 2.5)));
    GX.sol.quaternion.copy(GX.billQ);
    GX.sol.visible = Economy.interVisible('comms') || Economy.tabVisible('interstellar');
    if (I.selected && STARS[I.selected]) {
      GX.sel.visible = true;
      starLocal(I.selected, GX.sel.position);
      GX.sel.scale.setScalar(S(GX.sel.position) * 1.55 * (1 + 0.08 * Math.sin(t * 4)));
      GX.sel.quaternion.copy(GX.billQ);
      GX.sel.userData.inner.rotation.z = Math.sin(t * 0.8) * 0.25;
    } else GX.sel.visible = false;
    updateLabels();
  }

  // ---- star picking + labels
  const LBL = { hover: null, sel: null };
  function mkLabel(kind) {
    const el = UI.h('div.is-starlabel.' + kind);
    document.body.appendChild(el);
    return el;
  }
  function labelHTML(id) {
    const s = STARS[id], f = FACTIONS[s.faction], st = GX.shown[id] || starState(id);
    const tag = { owned: 'Yours', spied: 'Spied', explored: 'Explored', range: 'In range', none: 'Beyond range' }[st] || '';
    return `<i style="background:${f.color}"></i><b>${s.name}</b><span>${s.dist} ly · ${f.name}</span><em class="is-st-${st}">${tag}</em>`;
  }
  let _rect = null;
  addEventListener('resize', () => { _rect = null; });
  const canvasRect = () => _rect || (_rect = World.renderer.domElement.getBoundingClientRect());
  function placeLabel(el, id) {
    if (!id || !STARS[id]) { el.style.display = 'none'; return; }
    toWorld(starLocal(id, _v), _v2).project(World.camera);
    if (_v2.z > 1) { el.style.display = 'none'; return; }
    const r = canvasRect();
    el.style.display = 'block';
    el.style.transform = `translate(${(_v2.x * 0.5 + 0.5) * r.width + r.left}px, ${(-_v2.y * 0.5 + 0.5) * r.height + r.top}px)`;
    if (el._id !== id || el._st !== GX.shown[id]) { el._id = id; el._st = GX.shown[id]; el.innerHTML = labelHTML(id); }
  }
  function updateLabels() {
    if (!LBL.sel) { LBL.sel = mkLabel('sel'); LBL.hover = mkLabel('hover'); }
    placeLabel(LBL.sel, I.selected);
    placeLabel(LBL.hover, I.hovered && I.hovered !== I.selected ? I.hovered : null);
  }
  function hideLabels() { if (LBL.sel) { LBL.sel.style.display = 'none'; LBL.hover.style.display = 'none'; } }
  function pickStar(cx, cy, maxPx = 26) {
    if (!GX.ok || galFar() >= FAR_HIDE) return null;
    const r = canvasRect();
    let best = null, bd = maxPx * maxPx;
    for (const id of STAR_ORDER) {
      toWorld(starLocal(id, _v), _v2).project(World.camera);
      if (_v2.z > 1) continue;
      const x = (_v2.x * 0.5 + 0.5) * r.width + r.left, y = (-_v2.y * 0.5 + 0.5) * r.height + r.top;
      const d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
      if (d < bd) { bd = d; best = id; }
    }
    return best;
  }
  function select(id, { open = true, fx = true } = {}) {
    if (!STARS[id]) return;
    I.selected = id;
    if (GX.ok) {
      starLocal(id, GX.sel.position);
      popIn(GX.sel.userData.inner, { duration: 0.7 });
      if (fx) { const B = starLocal(id, new V3()), s = S(B) * 1.3; gRing({ pos: B, color: GOLD, r0: s, r1: s * 4, life: 0.6, thin: true }); }
    }
    if (typeof Sfx !== 'undefined' && Sfx.play) safe(() => Sfx.play('click'));
    if (open && HUD.openTab) safe(() => HUD.openTab('interstellar'));
    if (HUD_STATE.dirty) HUD_STATE.dirty();
    Tweens.after(0.05, () => { const el = document.querySelector('.is-selcard'); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
  }
  function viewOnMap(id) {
    safe(() => World.focus('galaxy'));
    if (id) select(id, { open: false });
  }
  function initPicking() {
    const cv = World.renderer && World.renderer.domElement;
    if (!cv) return;
    let down = null;
    cv.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
    cv.addEventListener('pointerup', (e) => {
      if (!down || World.mode !== 'galaxy') { down = null; return; }
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      down = null;
      if (moved > 6) return;
      const id = pickStar(e.clientX, e.clientY);
      if (id) select(id);
    });
    cv.addEventListener('pointermove', (e) => {
      if (World.mode !== 'galaxy' || e.buttons) return;
      const id = pickStar(e.clientX, e.clientY, 20);
      if (id !== I.hovered) { I.hovered = id; cv.style.cursor = id ? 'pointer' : ''; }
    });
    cv.addEventListener('pointerleave', () => { I.hovered = null; });
  }

  // ------------------------------------------------------------------ HUD tabs
  const HUD_STATE = { v: 0, dirty() { this.v++; } };
  const SVG = {
    inter: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 18a9 9 0 0 1 9-9"/><path d="M4 18a5 5 0 0 1 5-5"/><circle cx="4.5" cy="17.5" r="1.4"/><path d="M15 4l1.2 2.6L19 7.2l-2 2 .5 2.8L15 10.7 12.5 12l.5-2.8-2-2 2.8-.6z"/></svg>',
    star: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3.2"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M5 5l2.6 2.6M16.4 16.4 19 19M19 5l-2.6 2.6M7.6 16.4 5 19"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>',
    radar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19l3-6"/><path d="M3.5 10.5a9 9 0 0 0 10 10l-10-10z"/><path d="M14 6a6 6 0 0 1 4 4M14 2.5a9.5 9.5 0 0 1 7.5 7.5"/><path d="M8 21h6"/></svg>',
    dm: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 2 20 7v10l-8 5-8-5V7z"/><path d="M12 2v20M4 7l16 10M20 7 4 17" opacity=".45"/></svg>',
  };
  const STATE_LABEL = { owned: 'Yours', spied: 'Spied', explored: 'Explored', range: 'Unexplored', none: 'Beyond range' };
  const threatBand = (n) => (n <= 3 ? 'lo' : n <= 6 ? 'mid' : n <= 9 ? 'hi' : 'max');
  function sections(root, defs) {
    root.innerHTML = '';
    root.classList.add('is-tab');
    root._isSecs = defs.map((d) => {
      const el = UI.h('div.of-section.is-sec.is-sec-' + d.key);
      root.appendChild(el);
      return { d, el, sig: null, ups: [] };
    });
    runSections(root);
  }
  function runSections(root) {
    const secs = root && root._isSecs;
    if (!secs) return;
    for (const s of secs) {
      const vis = !s.d.vis || !!safe(s.d.vis);
      const sig = vis ? HUD_STATE.v + '|' + (s.d.sig ? safe(s.d.sig) : '') : '-';
      if (sig !== s.sig) {
        s.sig = sig; s.el.innerHTML = ''; s.ups = [];
        s.el.style.display = vis ? '' : 'none';
        if (vis) safe(() => s.d.build(s.el, s.ups));
      }
      if (vis) for (const u of s.ups) safe(u);
    }
    UI.refreshAll(root);
  }
  const H = (title, ...right) => UI.h('div.of-h.is-h', UI.h('span', title), UI.h('span.is-hr', ...right));
  const kv = (label, val) => UI.h('div.of-kv.is-kv', UI.h('span', label), val);
  const dmChip = (n) => UI.h('span.of-chip.is-dmchip', { html: SVG.dm + '<b>' + fmt(n) + '</b>', title: 'Dark Matter' });
  const setOk = (b, ok) => b.classList.toggle('is-dis', !ok);
  const cssVar = (el, k, v) => { el.style.setProperty(k, v); return el; };
  function ask(text, onYes, opts = {}) {
    if (HUD.confirm) return HUD.confirm(text, onYes, opts);
    const ov = UI.h('div.is-modal');
    const close = () => ov.remove();
    ov.append(UI.h('div.of-card.is-modal-card', UI.h('div.of-h', opts.title || 'Are you sure?'), UI.h('div.is-modal-text', text),
      UI.h('div.is-row', UI.btn(opts.no || 'Cancel', close, 'ghost'), UI.btn(opts.yes || 'Confirm', () => { close(); onYes(); }, opts.danger ? 'danger' : 'primary'))));
    document.body.appendChild(ov);
  }
  function toast(text, kind, opts) { if (HUD.toast) safe(() => HUD.toast(text, kind, opts)); }
  function goGalaxy() { if (World.mode !== 'galaxy') safe(() => World.focus('galaxy')); }

  // ---- Interstellar tab sections
  function secComms(el, ups) {
    const c = G.inter.comms;
    el.append(H('Deep-Space Comms', UI.h('span.of-tag', 'Signal Monument')));
    const rangeV = UI.h('b.is-big'), countV = UI.h('b.is-mid'), nextV = UI.h('div.of-muted.is-small');
    el.append(UI.h('div.is-hero', UI.h('div.is-hero-ico', { html: SVG.radar }),
      UI.h('div', UI.h('div.of-muted.is-small', 'Detection range'), rangeV),
      UI.h('div', UI.h('div.of-muted.is-small', 'Stars detected'), countV)), nextV);
    ups.push(() => {
      const r = Economy.range();
      UI.text(rangeV, fmt(r) + ' ly');
      UI.text(countV, STAR_ORDER.filter((id) => Economy.starVisible(id)).length + ' / ' + STAR_ORDER.length);
      const next = STAR_ORDER.map((id) => STARS[id].dist).filter((d) => d > r + 1e-9).sort((a, b) => a - b)[0];
      UI.text(nextV, next ? `Next star at ${next} ly (+${fmt(next - r)} ly of range needed)` : 'Every charted star is inside your range.');
    });
    const grid = UI.h('div.is-grid2');
    for (const id of ['breakthrough', 'radar']) {
      const d = COMMS[id], n = c[id], maxed = d.max && n >= d.max;
      const cost = Economy.commCost(id);
      const b = UI.btn(maxed ? 'Online' : id === 'radar' ? 'Build array' : 'Achieve', () => Economy.buyComm(id), maxed ? 'ghost.small' : 'primary.small');
      if (maxed) b.disabled = true;
      grid.append(UI.h('div.of-card.is-card' + (maxed ? '.is-done' : ''),
        UI.h('div.is-ctop', UI.h('b', d.name), UI.h('span.of-badge', id === 'radar' ? '×' + n : (maxed ? 'ONLINE' : '0 / 1'))),
        UI.h('div.of-muted.is-small', d.desc), maxed ? null : UI.cost(cost), b));
      if (!maxed) ups.push(() => setOk(b, Economy.canAfford(cost)));
    }
    el.append(grid);
  }
  function secStarship(el, ups) {
    el.append(H('Starship', UI.h('span.of-tag', 'Thruster Monument')));
    if (G.inter.starship) {
      el.append(UI.h('div.of-card.is-card.is-done', UI.h('div.is-ctop', UI.h('b', 'Starship assembled'), UI.h('span.of-badge', 'READY')),
        UI.h('div.of-muted.is-small', 'Docked at the Star Gate with warm engines. Pick a detected star below and spend antimatter to travel there.'),
        UI.h('div.is-row', UI.btn('See it at the station', () => safe(() => World.focus('station')), 'ghost.small'), UI.btn('Open galaxy map', () => viewOnMap(null), 'ghost.small'))));
      return;
    }
    const totalBar = UI.progress(0), totalV = UI.h('b');
    el.append(UI.h('div.is-row.is-between', UI.h('span.of-muted', 'Assembly progress'), totalV), totalBar);
    ups.push(() => {
      let have = 0, need = 0;
      for (const k in STARSHIP_PARTS) { have += Math.min(G.inter.parts[k], STARSHIP_PARTS[k].need); need += STARSHIP_PARTS[k].need; }
      UI.text(totalV, Math.round(have / need * 100) + '%');
      UI.setProgress(totalBar, have / need);
    });
    for (const k of Object.keys(STARSHIP_PARTS)) {
      const p = STARSHIP_PARTS[k], cost = Economy.partCost(k);
      const cnt = UI.h('span.of-badge'), bar = UI.progress(0);
      const b1 = UI.btn('Build', () => Economy.buyPart(k), 'primary.small');
      const b5 = UI.btn('×5', () => { for (let i = 0; i < 5; i++) if (!Economy.buyPart(k)) break; }, 'ghost.small');
      el.append(UI.h('div.of-card.is-card.is-part', UI.h('div.is-ctop', UI.h('b', p.name), cnt), bar, UI.cost(cost), UI.h('div.is-row', b1, b5)));
      ups.push(() => {
        const n = G.inter.parts[k], done = n >= p.need;
        UI.text(cnt, n + ' / ' + p.need);
        UI.setProgress(bar, n / p.need);
        b1.disabled = b5.disabled = done;
        UI.text(b1, done ? 'Complete' : 'Build');
        setOk(b1, done || Economy.canAfford(cost));
      });
    }
    const ab = UI.btn('Assemble starship', () => { if (Economy.assembleStarship()) safe(() => World.focus('station')); }, 'primary');
    el.append(UI.h('div.of-card.is-card.is-assemble', UI.h('div.is-ctop', UI.h('b', 'Final assembly'), UI.h('span.of-muted.is-small', 'Needs every part')), UI.cost(STARSHIP_COST), ab));
    ups.push(() => { ab.disabled = !Economy.canAssemble(); setOk(ab, Economy.canAssemble() && Economy.canAfford(STARSHIP_COST)); });
  }
  function secAnti(el, ups) {
    el.append(H('Antimatter', UI.h('span.of-tag', 'Antimatter Monument')));
    const amt = UI.h('b.is-mid'), rate = UI.h('span.is-rate'), bar = UI.progress(0), col = UI.h('b'), per = UI.h('span'), full = UI.h('span');
    el.append(UI.h('div.is-hero.is-anti', UI.h('div.is-hero-ico', { html: UI.resIcon('antimatter') }), UI.h('div', UI.h('div.of-muted.is-small', 'Stored'), amt), UI.h('div', UI.h('div.of-muted.is-small', 'Rate'), rate)), bar);
    el.append(UI.h('div.is-kvs', kv('Antimatter Colliders', col), kv('Each collider', per), kv('Full in', full)));
    el.append(UI.h('div.of-muted.is-small', 'Colliders orbit the Relic Station and burn plasma and ice. A trip costs 25 antimatter per light-year squared.'));
    ups.push(() => {
      UI.text(amt, fmt(G.res.antimatter) + ' / ' + fmt(G.cap.antimatter));
      UI.text(rate, fmtRate(G.rate.antimatter));
      rate.classList.toggle('neg', G.rate.antimatter < 0);
      UI.setProgress(bar, G.cap.antimatter ? G.res.antimatter / G.cap.antimatter : 0);
      UI.text(col, String(G.count.collider || 0));
      const u = Economy.unitProd('collider'), use = Economy.unitUse('collider');
      UI.text(per, '+' + fmt(u.antimatter || 0, 2) + '/s, uses ' + Object.keys(use).map((r) => fmt(use[r]) + ' ' + RES_INFO[r].name).join(', '));
      UI.text(full, fmtTime(Economy.timeToFull('antimatter')));
    });
  }
  function actionsFor(id, box, ups) {
    const s = STARS[id], st = G.inter.stars[id] || {}, inR = Economy.starVisible(id);
    if (!st.explored) {
      if (!inR) { box.append(UI.h('div.is-note', `Beyond detection range: build ${fmt(Math.ceil(s.dist - Economy.range()))} ly more range.`)); return; }
      const cost = Economy.travelCost(id);
      const b = UI.btn('Travel here', () => { goGalaxy(); Economy.travel(id); }, 'primary');
      let note = null;
      if (!Economy.interVisible('travel')) { b.disabled = true; note = 'The Star Gate must be active to travel.'; }
      else if (!G.inter.starship) { b.disabled = true; note = 'Assemble the starship first.'; }
      box.append(UI.h('div.is-act', UI.h('div.is-act-l', UI.h('b', 'Travel'), UI.h('span.of-muted.is-small', 'Explore the system and reveal its fleet.')), UI.cost(cost), b));
      if (note) box.append(UI.h('div.is-note', note));
      ups.push(() => setOk(b, Economy.canAfford(cost)));
      return;
    }
    if (st.owned) {
      box.append(UI.h('div.is-note.ok', `Part of your territory: +${Math.round(STAR_BONUS * 100)}% ${RES_INFO[s.res[0]].name} and ${RES_INFO[s.res[1]].name} production.`));
      return;
    }
    // spy
    const chance = Economy.spyChance(id);
    const sb = UI.btn(st.spied ? 'Spy again' : 'Send scouts', () => { goGalaxy(); Economy.spy(id); }, 'ghost');
    sb.disabled = !G.inter.active.scout;
    box.append(UI.h('div.is-act', UI.h('div.is-act-l', UI.h('b', 'Spy'), UI.h('span.of-muted.is-small', G.inter.active.scout
      ? `${Math.round(chance * 100)}% success with ${G.inter.active.scout} active scouts. Failure loses them all.` : 'Needs active scouts (Military).')),
    st.spied ? UI.h('span.of-chip.ok.is-tagchip', 'Intel gathered') : null, sb));
    // invade
    const odds = Economy.invadeOdds(id);
    const ib = UI.btn('Invade', () => ask(`Send your active fleet (${odds.fleet.ships} ships) against ${s.name}? ${odds.win ? 'Your admirals expect a victory, with some losses.' : 'Your admirals expect a DEFEAT: every active ship would be lost.'}`,
      () => { goGalaxy(); Economy.invade(id); }, { title: 'Invade ' + s.name, yes: 'Launch the fleet', danger: !odds.win }), odds.win ? 'primary' : 'danger');
    ib.disabled = !odds.fleet.ships || !Economy.interVisible('military');
    box.append(UI.h('div.is-act', UI.h('div.is-act-l', UI.h('b', 'Invade'), UI.h('span.of-muted.is-small', odds.fleet.ships
      ? `Battle score ${fmt(odds.score, 2)}: ` : 'Assign warships as active (Military). ')),
    odds.fleet.ships ? UI.h('span.of-chip.is-tagchip.' + (odds.win ? 'ok' : 'bad'), odds.win ? 'Victory likely' : 'Defeat likely') : null, ib));
    // absorb
    const op = Economy.opinion(s.faction), cost = Economy.absorbCost(id);
    const can = Economy.canAbsorb(id);
    const abb = UI.btn('Absorb', () => { goGalaxy(); Economy.absorb(id); }, 'primary');
    abb.disabled = !can;
    box.append(UI.h('div.is-act', UI.h('div.is-act-l', UI.h('b', 'Absorb peacefully'), UI.h('span.of-muted.is-small',
      `${FACTIONS[s.faction].name} opinion ${fmt(op)} / ${ABSORB_OPINION}.` + (can ? '' : ' Raise it with their Ascension upgrades.'))), can ? UI.cost(cost) : null, abb));
    if (can) ups.push(() => setOk(abb, Economy.canAfford(cost)));
  }
  function selCard(id, ups) {
    const s = STARS[id], f = FACTIONS[s.faction], state = starState(id), th = Economy.threat(id), fl = Economy.fleet();
    const card = UI.h('div.of-card.is-card.is-selcard', { style: '--fc:' + f.color });
    card.append(UI.h('div.is-ctop', UI.h('div', UI.h('b.is-sname-big', s.name), UI.h('div.of-muted.is-small', `${s.dist} light-years · ${s.planets} planet${s.planets > 1 ? 's' : ''}`)),
      UI.btn('×', () => { I.selected = null; HUD_STATE.dirty(); }, 'ghost.small', { title: 'Clear selection' })));
    card.append(UI.h('div.is-row.is-wrap', UI.h('span.of-chip.is-fchip', UI.h('i', { style: { background: f.color } }), f.name),
      UI.h('span.is-state.' + state, STATE_LABEL[state]), UI.h('span.is-threat.' + threatBand(th), { title: 'Threat versus your active fleet (I to XII)' }, 'Threat ' + ROMAN[th])));
    card.append(UI.h('div.is-row.is-wrap.is-res', { html: s.res.map((r) => `<span class="of-chip">${UI.resIcon(r)}<b>${RES_INFO[r].name}</b></span>`).join('') + `<span class="of-muted is-small">+${Math.round(STAR_BONUS * 100)}% each when yours</span>` }));
    const st = G.inter.stars[id] || {};
    const intel = st.spied || st.owned;
    card.append(UI.h('div.is-vs',
      UI.h('div', UI.h('div.of-muted.is-small', 'Their fleet'), UI.h('div.is-stats', statChips(intel ? s.power : null, intel ? s.defense : null, intel ? s.speed : null))),
      UI.h('div', UI.h('div.of-muted.is-small', 'Your active fleet'), UI.h('div.is-stats', statChips(fl.power, fl.defense, fl.ships ? fl.speed : 0)))));
    if (!intel && st.explored) card.append(UI.h('div.of-muted.is-small', 'Spy on this system to reveal its exact fleet.'));
    const acts = UI.h('div.is-acts');
    actionsFor(id, acts, ups);
    card.append(acts, UI.h('div.is-row', UI.btn('View on map', () => viewOnMap(id), 'ghost.small')));
    return card;
  }
  function statChips(p, d, sp) {
    const q = (v) => (v == null ? '?' : fmt(v));
    return [UI.h('span.is-stat', UI.h('i', 'PWR'), q(p)), UI.h('span.is-stat', UI.h('i', 'DEF'), q(d)), UI.h('span.is-stat', UI.h('i', 'SPD'), q(sp))];
  }
  function secTravel(el, ups) {
    const bHome = UI.btn('Neighbourhood', () => galView('home'), 'ghost.small'), bFar = UI.btn('Overview', () => galView('far'), 'ghost.small');
    bHome.title = 'Open the galaxy map at Sol and the nearby stars';
    bFar.title = 'Zoom out until the whole spiral galaxy is in view';
    el.append(H('Star Map', bHome, bFar));
    if (I.selected && STARS[I.selected]) el.append(selCard(I.selected, ups));
    else el.append(UI.h('div.of-muted.is-small', 'Pick a star below or click one on the galaxy map.'));
    const list = STAR_ORDER.filter((id) => Economy.starVisible(id) || (G.inter.stars[id] && G.inter.stars[id].explored))
      .sort((a, b) => STARS[a].dist - STARS[b].dist);
    const box = UI.h('div.of-list.is-stars');
    for (const id of list) {
      const s = STARS[id], f = FACTIONS[s.faction], state = starState(id), th = Economy.threat(id);
      const canGo = state === 'range' && G.inter.starship && Economy.interVisible('travel');
      const quick = canGo ? UI.btn('Travel', () => { goGalaxy(); Economy.travel(id); }, 'primary.small') : null;
      if (quick) { const c = Economy.travelCost(id); ups.push(() => setOk(quick, Economy.canAfford(c))); quick.title = fmt(c.antimatter) + ' antimatter'; }
      box.append(UI.h('div.is-star' + (id === I.selected ? '.sel' : ''), { onclick: () => select(id, { open: false, fx: true }), style: '--fc:' + f.color },
        UI.h('i.is-fdot'),
        UI.h('div.is-sname', UI.h('b', s.name), UI.h('span', s.dist + ' ly')),
        UI.h('div.is-sres', { html: s.res.map((r) => UI.resIcon(r)).join('') }),
        UI.h('span.is-threat.' + threatBand(th), ROMAN[th]),
        UI.h('span.is-state.' + state, STATE_LABEL[state]),
        quick,
        UI.btn('', () => viewOnMap(id), 'ghost.small.is-pin', { title: 'Show on the galaxy map', html: SVG.pin })));
    }
    el.append(box);
    const beyond = STAR_ORDER.length - list.length;
    if (beyond > 0) el.append(UI.h('div.of-muted.is-small', `${beyond} more charted stars lie beyond your detection range.`));
  }
  function secMilitary(el, ups) {
    el.append(H('Military', UI.h('span.of-tag', 'Star Gate')));
    const tot = UI.h('div.is-stats.is-fleet');
    el.append(UI.h('div.of-card.is-card.is-fleetcard', UI.h('div.is-ctop', UI.h('b', 'Active fleet'), UI.h('span.of-muted.is-small', 'Only active ships fight and spy')), tot));
    ups.push(() => {
      const f = Economy.fleet();
      let all = 0; for (const c of SHIP_ORDER) all += G.inter.ships[c];
      tot.innerHTML = '';
      tot.append(...statChips(f.power, f.defense, f.speed), UI.h('span.is-stat', UI.h('i', 'SHIPS'), f.ships + ' / ' + all));
    });
    const grid = UI.h('div.is-grid2');
    for (const c of SHIP_ORDER) {
      const d = SHIPS[c], cost = Economy.shipCost(c);
      const own = UI.h('span.of-badge'), act = UI.h('b');
      const minus = UI.btn('−', () => Economy.setActive(c, G.inter.active[c] - 1), 'ghost.small');
      const plus = UI.btn('+', () => Economy.setActive(c, G.inter.active[c] + 1), 'ghost.small');
      const all = UI.btn('All', () => Economy.setActive(c, G.inter.ships[c]), 'ghost.small');
      const none = UI.btn('None', () => Economy.setActive(c, 0), 'ghost.small');
      const buy = UI.btn('Build', () => Economy.buyShip(c), 'primary.small');
      grid.append(UI.h('div.of-card.is-card.is-ship', { style: '--sc:' + SHIP_ACCENT[c] },
        UI.h('div.is-ctop', UI.h('b', d.name), own),
        UI.h('div.of-muted.is-small', SHIP_BLURB[c]),
        UI.h('div.is-stats', statChips(d.power, d.defense, d.speed)),
        UI.h('div.is-row.is-step', minus, UI.h('span.is-act-n', act, ' active'), plus, all, none),
        UI.cost(cost), buy));
      ups.push(() => {
        UI.text(own, '×' + G.inter.ships[c]);
        UI.text(act, G.inter.active[c] + ' / ' + G.inter.ships[c]);
        minus.disabled = G.inter.active[c] <= 0;
        plus.disabled = G.inter.active[c] >= G.inter.ships[c];
        setOk(buy, Economy.canAfford(cost));
      });
    }
    el.append(grid);
  }
  function secFactions(el) {
    el.append(H('Factions'));
    el.append(UI.h('div.of-muted.is-small', `Opinion rises with each faction's Ascension upgrades and drops when you invade their stars. At ${ABSORB_OPINION} opinion their systems join you peacefully.`));
    for (const f of FACTION_ORDER.concat(['choir'])) {
      const d = FACTIONS[f];
      const total = STAR_ORDER.filter((id) => STARS[id].faction === f).length;
      const owned = STAR_ORDER.filter((id) => STARS[id].faction === f && G.inter.stars[id] && G.inter.stars[id].owned).length;
      if (d.hidden) {
        el.append(UI.h('div.of-card.is-card.is-faction.is-hidden', UI.h('div.is-ctop', UI.h('b', '??? Unknown signal'), UI.h('span.of-tag', '?')),
          UI.h('div.of-muted.is-small', d.desc), UI.h('div.is-note', 'No contact yet.')));
        continue;
      }
      const op = Economy.opinion(f), bar = UI.progress(clamp(op / ABSORB_OPINION, 0, 1));
      bar.classList.add('is-opbar');
      el.append(UI.h('div.of-card.is-card.is-faction' + (op >= ABSORB_OPINION ? '.is-friend' : ''), { style: '--fc:' + d.color },
        UI.h('div.is-ctop', UI.h('b', UI.h('i.is-fdot'), d.name), UI.h('span.of-tag', d.theme)),
        UI.h('div.of-muted.is-small', d.desc),
        UI.h('div.is-row.is-between', UI.h('span.is-small', 'Opinion ' + fmt(op) + ' / ' + ABSORB_OPINION + (op >= ABSORB_OPINION ? ' · friendly' : '')), UI.h('span.of-muted.is-small', `${owned} / ${total} stars yours`)),
        bar));
    }
  }
  function buildInterTab(root) {
    sections(root, [
      { key: 'locked', vis: () => !Economy.interVisible('comms') && !Economy.interVisible('rockets') && !Economy.interVisible('antimatter') && !Economy.interVisible('travel'),
        build: (el) => el.append(H('Interstellar'), UI.h('div.of-muted', 'Activate the floor 2 Monuments at the Relic Station to reach beyond the Sun.')) },
      { key: 'comms', vis: () => Economy.interVisible('comms'), sig: () => G.inter.comms.breakthrough + ',' + G.inter.comms.radar, build: secComms },
      { key: 'ship', vis: () => Economy.interVisible('rockets'), sig: () => String(G.inter.starship), build: secStarship },
      { key: 'anti', vis: () => Economy.interVisible('antimatter'), build: secAnti },
      { key: 'travel', vis: () => Economy.interVisible('comms'), build: secTravel,
        sig: () => [Economy.range(), I.selected, G.inter.starship, Economy.interVisible('travel'), Economy.interVisible('military'),
          SHIP_ORDER.map((c) => G.inter.active[c]).join(','), STAR_ORDER.map((id) => starState(id)[0]).join(''),
          FACTION_ORDER.map((f) => Economy.opinion(f)).join(',')].join('|') },
      { key: 'military', vis: () => Economy.interVisible('military'), sig: () => SHIP_ORDER.map((c) => G.inter.ships[c]).join(','), build: secMilitary },
      { key: 'factions', vis: () => Economy.interVisible('factions'), sig: () => FACTION_ORDER.map((f) => Economy.opinion(f)).join(',') + '|' + Economy.starsOwned(), build: secFactions },
    ]);
  }

  // ---- Stargaze tab sections
  const DM_ROWS = [['monuments', 'Active Monuments (3 each)'], ['spheres', 'Dyson Spheres'], ['swarms', 'Dyson Swarms'],
    ['research', 'Repeatable research (per 10 levels)'], ['achievements', 'Achievement ranks gained'], ['stars', 'Stars you own (2 each)']];
  function secDM(el, ups) {
    const P = G.prestige;
    const big = UI.h('b.is-dmbig'), sub = UI.h('div.of-muted.is-small');
    el.append(UI.h('div.is-dmhero', UI.h('div.is-dmgem', { html: SVG.dm }), UI.h('div', UI.h('div.of-muted.is-small', 'Dark Matter'), big, sub)));
    ups.push(() => {
      UI.text(big, fmt(P.dm));
      UI.text(sub, `${fmt(P.dmTotal)} earned in total · ${P.rebirths} ascension${P.rebirths === 1 ? '' : 's'}` + (P.upgrades.dmBoost ? ` · Dark Resonance +${fmt(P.dm)}% production` : ''));
    });
  }
  function secAscend(el, ups) {
    el.append(H('Ascension', UI.h('span.of-tag', 'Prestige')));
    const rows = {}, total = UI.h('b');
    const tbl = UI.h('div.is-dmtable');
    for (const [k, label] of DM_ROWS) { rows[k] = UI.h('b'); tbl.append(UI.h('div.is-dmrow', UI.h('span', label), rows[k])); }
    tbl.append(UI.h('div.is-dmrow.total', UI.h('span', 'Dark Matter on ascension'), total));
    el.append(tbl);
    const can = Economy.canRebirth();
    const b = UI.btn('Ascend', () => {
      const dm = Economy.dmBreakdown().total;
      ask(`Collapse this solar system into a single point of light and gain +${fmt(dm)} Dark Matter?\n\nRESETS: machines, resources, storage, research, explored places, Monuments, Helios, Dyson structures, the starship, your fleet and every star.\nKEEPS: Dark Matter, faction upgrades, achievements, lifetime statistics and settings.`,
        () => Economy.rebirth(), { title: 'Ascend?', yes: 'Ascend', no: 'Not yet', danger: true });
    }, can ? 'primary.is-ascbtn' : 'ghost');
    b.disabled = !can;
    el.append(b);
    if (!can) el.append(UI.h('div.is-note', 'Complete a Dyson Sphere to unlock Ascension.'));
    ups.push(() => {
      const d = Economy.dmBreakdown();
      for (const [k] of DM_ROWS) UI.text(rows[k], '+' + fmt(d[k]));
      UI.text(total, '+' + fmt(d.total));
    });
  }
  function upgradeCard(id, ups) {
    const u = UPGRADES[id], P = G.prestige, owned = !!P.upgrades[id];
    const b = owned ? null : UI.btn('Unlock', () => { if (Economy.buyUpgrade(id)) safe(() => FX.sparkle(World.earth ? worldPosOf(World.earth) : new V3(), { color: '#c9a8ff', count: 20 })); }, 'primary.small');
    const card = UI.h('div.of-card.is-card.is-up' + (owned ? '.is-owned' : ''),
      UI.h('div.is-ctop', UI.h('b', u.name), owned ? UI.h('span.of-badge.is-ownbadge', 'OWNED') : dmChip(u.cost)),
      UI.h('div.of-muted.is-small', u.desc),
      u.op ? UI.h('div.is-small.is-op', `+${u.op} opinion`) : null, b);
    if (b) ups.push(() => setOk(b, P.dm >= u.cost));
    return card;
  }
  function secUpgrades(el, ups) {
    el.append(H('Faction Upgrades', UI.h('span.of-muted.is-small', 'Paid with Dark Matter, kept forever')));
    el.append(UI.h('div.is-resonance', upgradeCard('dmBoost', ups)));
    for (const f of FACTION_ORDER) {
      const d = FACTIONS[f];
      const ids = UPGRADE_ORDER.filter((u) => UPGRADES[u].faction === f);
      const op = Economy.opinion(f);
      el.append(UI.h('div.is-fgroup', { style: '--fc:' + d.color },
        UI.h('div.is-fhead', UI.h('i.is-fdot'), UI.h('b', d.name), UI.h('span.of-tag', d.theme), UI.h('span.is-small.is-fop', `opinion ${fmt(op)} / ${ABSORB_OPINION}`)),
        UI.h('div.is-grid2', ids.map((u) => upgradeCard(u, ups)))));
    }
  }
  function secRespec(el) {
    const left = Economy.respecsLeft(), any = Object.keys(G.prestige.upgrades).length > 0;
    el.append(H('Respec'));
    const b = UI.btn(`Refund all upgrades (${left} left)`, () => ask('Refund every faction upgrade for its full Dark Matter cost? This uses one respec and reloads your current run state.',
      () => Economy.respec(), { title: 'Respec upgrades', yes: 'Refund', danger: true }), 'ghost');
    b.disabled = left <= 0 || !any;
    el.append(UI.h('div.of-muted.is-small', 'Respecs refund 100% of spent Dark Matter. You get 3 free, plus one more every 3 ascensions.'), b);
  }
  function buildStarTab(root) {
    sections(root, [
      { key: 'dm', build: secDM },
      { key: 'ascend', sig: () => String(Economy.canRebirth()), build: secAscend },
      { key: 'ups', sig: () => Object.keys(G.prestige.upgrades).sort().join(',') + '|' + FACTION_ORDER.map((f) => Economy.opinion(f)).join(','), build: secUpgrades },
      { key: 'respec', sig: () => Economy.respecsLeft() + '|' + Object.keys(G.prestige.upgrades).length, build: secRespec },
    ]);
  }
  function registerTabs() {
    if (!HUD.registerTab) return;
    HUD.registerTab({ id: 'interstellar', label: 'Interstellar', icon: SVG.inter, order: 60,
      visible: () => Economy.tabVisible('interstellar'),
      badge: () => (Economy.canAssemble() ? '!' : null),
      build: (root) => buildInterTab(root), update: (root) => runSections(root), onShow: (root) => runSections(root) });
    HUD.registerTab({ id: 'stargaze', label: 'Stargaze', icon: SVG.star, order: 70,
      visible: () => Economy.tabVisible('stargaze'),
      badge: () => (Economy.canRebirth() ? '!' : null),
      build: (root) => buildStarTab(root), update: (root) => runSections(root), onShow: (root) => runSections(root) });
  }

  // ------------------------------------------------------------------ Ascension cinematic
  function ascendCinematic(e) {
    const cv = World.renderer && World.renderer.domElement;
    let url = null;
    try { World.render(); url = cv.toDataURL('image/jpeg', 0.9); } catch (err) { url = null; }
    let ox = 50, oy = 50;
    if (World.mode !== 'galaxy' && World.sun) {
      worldPosOf(World.sun, null, _v).project(World.camera);
      if (_v.z < 1 && Math.abs(_v.x) < 1.1 && Math.abs(_v.y) < 1.1) { ox = (_v.x * 0.5 + 0.5) * 100; oy = (-_v.y * 0.5 + 0.5) * 100; }
    }
    const ov = UI.h('div.is-asc');
    const img = url ? UI.h('img.is-asc-img', { src: url, alt: '' }) : UI.h('div.is-asc-img.blank');
    img.style.transformOrigin = `${ox}% ${oy}%`;
    const core = UI.h('div.is-asc-core', { style: { left: ox + '%', top: oy + '%' } });
    const flash = UI.h('div.is-asc-flash');
    const txt = UI.h('div.is-asc-text', UI.h('small', 'ASCENSION ' + G.prestige.rebirths), UI.h('b', '+' + fmt(e.dm || 0) + ' Dark Matter'), UI.h('span', 'A new system condenses out of the light.'));
    ov.append(img, core, flash, txt);
    document.body.appendChild(ov);
    if (typeof Sfx !== 'undefined' && Sfx.play) safe(() => Sfx.play('launch'));
    const shakeOK = motionOK();
    Tweens.add(1.6, (k) => {
      const a = shakeOK ? k * k * 14 : 0;
      img.style.transform = `translate(${rand(-a, a)}px, ${rand(-a, a)}px) scale(${Math.max(0.002, 1 - k)}) rotate(${k * 80}deg)`;
      img.style.filter = `brightness(${1 + k * 5}) saturate(${1 - k * 0.7})`;
      const mk = `radial-gradient(circle at ${ox}% ${oy}%, #000 ${lerp(75, 8, k)}%, transparent ${lerp(110, 40, k)}%)`;
      img.style.webkitMaskImage = mk; img.style.maskImage = mk;
      core.style.transform = `translate(-50%, -50%) scale(${0.15 + k * 2.4})`;
      core.style.opacity = String(0.35 + k * 0.65);
    }, { ease: Ease.inCubic, onDone: () => {
      img.style.display = 'none';
      if (World.mode === 'galaxy') safe(() => (World.setView ? World.setView('earth', true) : World.focus('earth')));
      Tweens.add(0.28, (k) => { flash.style.opacity = String(k); core.style.transform = `translate(-50%, -50%) scale(${2.55 + k * 6})`; }, { onDone: () => {
        core.style.display = 'none';
        ov.style.background = 'transparent';
        txt.classList.add('on');
        if (shakeOK) safe(() => World.shake && World.shake(0.6, 1.0));
        Tweens.add(1.5, (k, raw) => {
          if (cv) cv.style.transform = `scale(${0.45 + 0.55 * k})`;
          flash.style.opacity = String(1 - raw);
        }, { ease: Ease.outElastic, delay: 0.35, onDone: () => { if (cv) cv.style.transform = ''; } });
        Tweens.after(2.6, () => { txt.classList.remove('on'); txt.classList.add('off'); });
        Tweens.after(3.4, () => ov.remove());
        Tweens.after(0.5, () => safe(() => {
          if (World.earth) { const p = worldPosOf(World.earth); FX.sparkle(p.clone().add(new V3(0, 11, 0)), { color: '#e9dcff', count: 30, speed: 4, size: 0.12 }); }
        }));
      } });
    } });
  }

  // ------------------------------------------------------------------ events / lifecycle
  function onLoad(e) {
    safe(rebuildDishes);
    if (ST.built) {
      clearFleet();
      for (const k in ST.pieces) ST.pieces[k].forEach((g) => { g.visible = false; g.userData.dropping = false; });
      ST.done = null;
      safe(() => syncStarship(false));
      safe(() => syncFleet(false));
    }
    if (GX.ok) {
      GX.hold = {};
      GX.shown = {};
      if (GX.rangeAnim) { GX.rangeAnim.dead = true; GX.rangeAnim = null; }
      safe(() => refreshGalaxy());
    }
    if (e && e.rebirth) I.selected = null;
    HUD_STATE.dirty();
    if (!itestDone && QS.get('itest')) safe(runItest);
  }
  function outcomeToast(kind, e) {
    const s = STARS[e.star];
    if (!s) return;
    if (kind === 'travel') toast(`The starship reached ${s.name}.`, 'info', { title: 'New system explored' });
    if (kind === 'spy') toast(e.ok ? `Scouts mapped the defences of ${s.name}.` : `Scouts were caught at ${s.name}. ${e.lost} lost.`, e.ok ? 'info' : 'warn', { title: e.ok ? 'Spy mission success' : 'Spy mission failed' });
    if (kind === 'invade') {
      const lost = Object.values(e.lost || {}).reduce((a, b) => a + b, 0);
      toast(e.ok ? `${s.name} is yours. ${lost} ships lost.` : `The fleet was destroyed at ${s.name}.`, e.ok ? 'goal' : 'warn', { title: e.ok ? 'Invasion victory' : 'Invasion failed' });
    }
    if (kind === 'absorb') toast(`${s.name} joined you peacefully.`, 'goal', { title: 'Star absorbed' });
  }
  let itestDone = false;
  function runItest() {
    itestDone = true;
    const k = QS.get('itest');
    const inRange = STAR_ORDER.filter((id) => Economy.starVisible(id));
    const explored = inRange.filter((id) => G.inter.stars[id] && G.inter.stars[id].explored && !G.inter.stars[id].owned);
    const fill = (cost) => { for (const r in cost) G.res[r] = Math.max(G.res[r] || 0, cost[r]); };
    Tweens.after(0.1, () => safe(() => {
      if (k === 'travel') {
        const id = inRange.find((x) => !(G.inter.stars[x] && G.inter.stars[x].explored));
        if (id) { fill(Economy.travelCost(id)); select(id, { open: false, fx: false }); Economy.travel(id); }
      } else if (k === 'spy' || k === 'spyfail') {
        const id = explored.find((x) => !G.inter.stars[x].spied) || explored[0];
        if (id) {
          if (!G.inter.active.scout) { G.inter.ships.scout = Math.max(3, G.inter.ships.scout); G.inter.active.scout = 3; }
          const r = Math.random; Math.random = () => (k === 'spy' ? 0 : 0.9999);
          try { Economy.spy(id); } finally { Math.random = r; }
        }
      } else if (k === 'invade' || k === 'invadefail') {
        const sorted = explored.slice().sort((a, b) => Economy.invadeOdds(b).score - Economy.invadeOdds(a).score);
        const id = k === 'invade' ? sorted[0] : sorted[sorted.length - 1];
        if (id) { select(id, { open: false, fx: false }); Economy.invade(id); }
      } else if (k === 'absorb') {
        const id = explored[0];
        if (id) { G.inter.opinionDelta[STARS[id].faction] = ABSORB_OPINION + 5; fill(Economy.absorbCost(id)); Economy.absorb(id); }
      } else if (k === 'comm') {
        G.inter.comms.radar = Math.min(G.inter.comms.radar, 5); rebuildDishes(); refreshGalaxy();
        Tweens.after(1.0, () => { fill(Economy.commCost('radar')); Economy.buyComm('radar'); });
      } else if (k === 'part') {
        G.inter.starship = false;
        Object.assign(G.inter.parts, { hull: 30, engine: 12, fin: 6 });
        for (const p in ST.pieces) ST.pieces[p].forEach((g) => { g.visible = false; });
        ST.done = null; syncStarship(false);
        Tweens.after(0.9, () => { for (const p in STARSHIP_PARTS) for (let i = 0; i < 6; i++) { fill(Economy.partCost(p)); Economy.buyPart(p); } });
      } else if (k === 'ship') {
        Object.assign(G.inter.ships, { scout: 2, lancer: 1, corvette: 1, cruiser: 0, dreadnought: 0 });
        Object.assign(G.inter.active, G.inter.ships);
        clearFleet(); syncFleet(false);
        Tweens.after(0.6, () => { for (const c of SHIP_ORDER) { fill(Economy.shipCost(c)); Economy.buyShip(c); } });
      } else if (k === 'rebirth') {
        Economy.rebirth();
      } else if (k === 'select') {
        select(inRange[6] || STAR_ORDER[0], { open: false });
      }
    }));
  }

  I.init = () => {
    injectCSS();
    safe(buildStation);
    safe(galaxyInit);
    safe(initPicking);
    safe(registerTabs);
    Bus.on('load', onLoad);
    Bus.on('comm', (e) => { safe(() => onComm(e)); HUD_STATE.dirty(); });
    Bus.on('part', (e) => safe(() => onPart(e)));
    Bus.on('starship', () => { safe(() => syncStarship(true)); HUD_STATE.dirty(); });
    Bus.on('ship', () => safe(() => syncFleet(true)));
    Bus.on('fleet', () => safe(() => syncFleet(false)));
    Bus.on('travel', (e) => { safe(() => animTravel(e)); Tweens.after(2.2, () => outcomeToast('travel', e)); });
    Bus.on('spy', (e) => { safe(() => animSpy(e)); if (e.lost) safe(() => syncFleet(true)); Tweens.after(2.0, () => outcomeToast('spy', e)); });
    Bus.on('invade', (e) => { safe(() => animInvade(e)); safe(() => syncFleet(true)); Tweens.after(4.4, () => outcomeToast('invade', e)); });
    Bus.on('absorb', (e) => { safe(() => animAbsorb(e)); Tweens.after(2.7, () => outcomeToast('absorb', e)); });
    Bus.on('upgrade', () => { HUD_STATE.dirty(); if (GX.ok) safe(() => refreshGalaxy()); });
    Bus.on('rebirth', (e) => safe(() => ascendCinematic(e)));
    Bus.on('ready', () => {
      const s = QS.get('isel'); if (s && STARS[s]) select(s, { open: false, fx: false });
      // debug: re-aim the camera after the boot sim (moving bodies) and render once
      const v = QS.get('iview'); if (v) safe(() => { World.update(0, G.time); World.setView(v, true); World.update(0, G.time); World.render(); });
    });
  };
  let errOnce = false;
  I.update = (dt, t) => {
    try {
      if (World.mode !== 'galaxy') { updateDishes(dt, t); updateStation(dt, t); }
      updateGalaxy(dt, t);
    } catch (err) { if (!errOnce) { errOnce = true; console.error('[Interstellar.update]', err); } }
  };
  I.select = select;
  I.viewOnMap = viewOnMap;
  I.debug = { ST, GX, GP };

  // ------------------------------------------------------------------ namespaced CSS (.is-*)
  function injectCSS() {
    if (document.getElementById('is-style')) return;
    const css = `
:where(.is-tab) :where(.of-card){background:rgba(255,255,255,.045);border:1px solid rgba(255,255,255,.1);border-radius:12px;padding:10px}
:where(.is-tab) :where(.of-btn){font:600 12px/1 var(--f-title,system-ui);letter-spacing:.04em;padding:8px 12px;border-radius:9px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.08);color:inherit;cursor:pointer}
:where(.is-tab) :where(.of-btn.primary){background:var(--accent,#66e3ff);color:#06121c;border-color:transparent}
:where(.is-tab) :where(.of-btn.danger){background:#ff5f73;color:#1a0408;border-color:transparent}
:where(.is-tab) :where(.of-btn.small){padding:5px 9px;font-size:11px}
:where(.is-tab) :where(.of-btn[disabled]){opacity:.4;cursor:default}
:where(.is-tab) :where(.of-h){font:700 13px/1.2 var(--f-title,system-ui);letter-spacing:.12em;text-transform:uppercase;color:var(--text,#eaf0ff)}
:where(.is-tab) :where(.of-muted){color:var(--muted,#9aa8c4)}
:where(.is-tab) :where(.of-cost){display:flex;flex-wrap:wrap;gap:4px}
:where(.is-tab) :where(.of-chip){display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border-radius:999px;background:rgba(255,255,255,.07);font:600 11px/1.5 var(--f-num,monospace)}
:where(.is-tab) :where(.of-chip.bad){color:#ff8a98}
:where(.is-tab) :where(.of-chip.ok){color:#8ff5c0}
:where(.is-tab) :where(.of-dot){display:inline-block;width:9px;height:9px;border-radius:3px}
:where(.is-tab) :where(.of-badge),:where(.is-tab) :where(.of-tag){font:700 10px/1.6 var(--f-num,monospace);padding:1px 7px;border-radius:6px;background:rgba(255,255,255,.08);color:var(--muted,#9aa8c4);letter-spacing:.06em}
:where(.is-tab) :where(.of-progress){height:6px;border-radius:4px;background:rgba(255,255,255,.08);overflow:hidden}
:where(.is-tab) :where(.of-progress>i){display:block;height:100%;background:var(--accent,#66e3ff);border-radius:4px;transition:width .3s}
.is-tab{display:flex;flex-direction:column;gap:14px}
.is-sec{display:flex;flex-direction:column;gap:8px}
.is-h{display:flex;align-items:center;justify-content:space-between;gap:8px}
.is-hr{display:inline-flex;gap:6px;align-items:center;text-transform:none;letter-spacing:0}
.is-small{font-size:11.5px;line-height:1.35}
.is-row{display:flex;gap:6px;align-items:center}
.is-between{justify-content:space-between}
.is-wrap{flex-wrap:wrap}
.is-grid2{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px}
.is-card{display:flex;flex-direction:column;gap:7px;position:relative;overflow:hidden;animation:is-pop .45s var(--ease-back,cubic-bezier(.34,1.56,.64,1)) both}
.is-ctop{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}
.is-card.is-done{border-color:rgba(92,242,160,.45);background:linear-gradient(135deg,rgba(92,242,160,.12),rgba(92,242,160,.02))}
.is-dis{filter:saturate(.25) brightness(.75)}
.is-hero{display:grid;grid-template-columns:44px 1fr 1fr;gap:12px;align-items:center;padding:10px 12px;border-radius:14px;background:linear-gradient(135deg,rgba(102,227,255,.18),rgba(102,227,255,.03));border:1px solid rgba(102,227,255,.3)}
.is-hero.is-anti{background:linear-gradient(135deg,rgba(92,255,225,.16),rgba(180,120,255,.06));border-color:rgba(92,255,225,.3)}
.is-hero-ico{width:44px;height:44px;border-radius:12px;display:grid;place-items:center;background:rgba(102,227,255,.15);color:#bff4ff;animation:is-bob 2.4s ease-in-out infinite}
.is-hero-ico svg{width:26px;height:26px}.is-hero-ico .of-dot{width:22px;height:22px;border-radius:7px}
.is-big{display:block;font:700 24px/1.1 var(--f-num,monospace);color:#d8f8ff;text-shadow:0 0 14px rgba(102,227,255,.55)}
.is-mid{display:block;font:700 16px/1.2 var(--f-num,monospace)}
.is-rate{font:700 14px/1.2 var(--f-num,monospace);color:#8ff5c0}.is-rate.neg{color:#ff8a98}
.is-kvs{display:grid;gap:4px}
.is-kv{display:flex;justify-content:space-between;gap:10px;font-size:12px}.is-kv b{font-family:var(--f-num,monospace);text-align:right}
.is-note{font-size:11.5px;padding:6px 9px;border-radius:8px;background:rgba(255,171,61,.1);color:#ffd08a;border:1px solid rgba(255,171,61,.25)}
.is-note.ok{background:rgba(92,242,160,.1);color:#a8f7cc;border-color:rgba(92,242,160,.3)}
.is-selcard{border:1px solid var(--fc);box-shadow:0 0 0 1px rgba(0,0,0,.2),0 0 24px -6px var(--fc);background:linear-gradient(160deg,color-mix(in srgb,var(--fc) 16%,transparent),rgba(255,255,255,.03))}
.is-sname-big{font:700 17px/1.2 var(--f-title,system-ui)}
.is-fchip i,.is-fdot{display:inline-block;width:10px;height:10px;border-radius:50%;background:var(--fc,#fff);box-shadow:0 0 8px var(--fc,#fff);margin-right:3px;vertical-align:-1px}
.is-state{font:700 10px/1.6 var(--f-num,monospace);letter-spacing:.06em;padding:1px 7px;border-radius:6px;text-transform:uppercase;background:rgba(255,255,255,.08);color:#cfd8ea;white-space:nowrap}
.is-state.owned{background:rgba(92,242,160,.2);color:#8ff5c0}.is-state.spied{background:rgba(102,227,255,.18);color:#bff4ff}
.is-state.explored{background:rgba(255,207,74,.16);color:#ffe08a}.is-state.none{opacity:.6}
.is-threat{font:800 10.5px/1.6 var(--f-num,monospace);padding:1px 7px;border-radius:6px;white-space:nowrap}
.is-threat.lo{background:rgba(92,242,160,.18);color:#8ff5c0}.is-threat.mid{background:rgba(255,207,74,.18);color:#ffe08a}
.is-threat.hi{background:rgba(255,138,61,.2);color:#ffb37a}.is-threat.max{background:rgba(255,95,115,.25);color:#ff9aa8}
.is-vs{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.is-stats{display:flex;flex-wrap:wrap;gap:4px;margin-top:3px}
.is-stat{display:inline-flex;gap:5px;align-items:baseline;padding:2px 7px;border-radius:6px;background:rgba(255,255,255,.06);font:700 11.5px/1.5 var(--f-num,monospace)}
.is-stat i{font-style:normal;font-size:9px;color:var(--muted,#9aa8c4);letter-spacing:.08em}
.is-acts{display:flex;flex-direction:column;gap:6px}
.is-act{display:grid;grid-template-columns:1fr auto auto;gap:8px;align-items:center;padding:7px 8px;border-radius:10px;background:rgba(0,0,0,.18)}
.is-act-l{display:flex;flex-direction:column;gap:2px;min-width:0}
.is-tagchip{font-family:var(--f-body,system-ui)!important;white-space:nowrap}
.is-stars{display:flex;flex-direction:column;gap:3px;max-height:none}
.is-star{display:grid;grid-template-columns:12px minmax(0,1fr) auto auto auto auto auto;gap:7px;align-items:center;padding:5px 8px;border-radius:9px;cursor:pointer;background:rgba(255,255,255,.03);border:1px solid transparent;transition:background .15s,transform .15s}
.is-star:hover{background:rgba(255,255,255,.08);transform:translateX(2px)}
.is-star.sel{border-color:var(--fc);background:color-mix(in srgb,var(--fc) 14%,transparent)}
.is-star .is-fdot{margin:0}
.is-sname{display:flex;flex-direction:column;min-width:0}.is-sname b{font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.is-sname span{font:11px var(--f-num,monospace);color:var(--muted,#9aa8c4)}
.is-sres{display:flex;gap:2px}
.is-pin{padding:4px 5px!important;line-height:0}.is-pin svg{width:14px;height:14px}
.is-step{flex-wrap:wrap}.is-act-n{font:11.5px var(--f-num,monospace);min-width:64px;text-align:center}
.is-ship{border-top:3px solid var(--sc)}
.is-ship .is-ctop b{color:var(--sc)}
.is-faction{border-left:3px solid var(--fc)}
.is-faction.is-friend{box-shadow:0 0 18px -8px var(--fc)}
.is-faction .is-opbar>i{background:var(--fc)}
.is-faction.is-hidden{border-left-color:#c9c9de;opacity:.8;background:repeating-linear-gradient(135deg,rgba(255,255,255,.03) 0 8px,rgba(255,255,255,.06) 8px 16px)}
.is-dmhero{display:flex;gap:14px;align-items:center;padding:12px 14px;border-radius:16px;background:radial-gradient(120% 140% at 0% 0%,rgba(157,134,255,.35),rgba(20,10,40,.2));border:1px solid rgba(180,150,255,.35)}
.is-dmgem{width:52px;height:52px;display:grid;place-items:center;color:#e3d8ff;filter:drop-shadow(0 0 10px rgba(170,140,255,.8));animation:is-spin 9s linear infinite}
.is-dmgem svg{width:44px;height:44px}
.is-dmbig{display:block;font:800 28px/1.05 var(--f-num,monospace);color:#efe8ff;text-shadow:0 0 18px rgba(170,140,255,.7)}
.is-dmchip{background:rgba(157,134,255,.2)!important;color:#e3d8ff!important}.is-dmchip svg{width:12px;height:12px}
.is-dmtable{display:flex;flex-direction:column;gap:2px;padding:8px 10px;border-radius:12px;background:rgba(0,0,0,.2)}
.is-dmrow{display:flex;justify-content:space-between;font-size:12px;padding:3px 0;border-bottom:1px dashed rgba(255,255,255,.07)}
.is-dmrow b{font-family:var(--f-num,monospace);color:#d9ccff}
.is-dmrow.total{border:0;margin-top:3px;font-weight:700}.is-dmrow.total b{font-size:15px;color:#fff;text-shadow:0 0 10px rgba(170,140,255,.8)}
.is-ascbtn{background:linear-gradient(90deg,#9d86ff,#ff7ad9)!important;color:#12051f!important;font-size:14px!important;padding:11px!important;animation:is-glow 2s ease-in-out infinite}
.is-fgroup{display:flex;flex-direction:column;gap:6px;padding-left:9px;border-left:2px solid var(--fc)}
.is-fhead{display:flex;align-items:center;gap:7px;flex-wrap:wrap}.is-fop{margin-left:auto;color:var(--fc)}
.is-up.is-owned{border-color:rgba(157,134,255,.5);background:linear-gradient(135deg,rgba(157,134,255,.16),rgba(157,134,255,.03))}
.is-ownbadge{background:rgba(157,134,255,.3)!important;color:#efe8ff!important}
.is-op{color:var(--fc,#ffcf4a)}
.is-resonance .is-card{border-color:rgba(157,134,255,.45)}
.is-starlabel{position:fixed;left:0;top:0;z-index:3;pointer-events:none;display:none;margin:-46px 0 0 16px;padding:5px 9px 6px;border-radius:10px;background:rgba(8,12,24,.9);border:1px solid rgba(255,255,255,.14);color:#eaf0ff;font:12px/1.25 var(--f-body,system-ui);white-space:nowrap;}
.is-starlabel.sel{border-color:rgba(255,207,74,.6);box-shadow:0 0 16px -4px rgba(255,207,74,.6)}
.is-starlabel i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px}
.is-starlabel b{font:700 13px var(--f-title,system-ui)}
.is-starlabel span{display:block;color:#9aa8c4;font:11px var(--f-num,monospace)}
.is-starlabel em{font:700 9.5px/1.6 var(--f-num,monospace);font-style:normal;letter-spacing:.08em;text-transform:uppercase;color:#cfd8ea}
.is-starlabel em.is-st-owned{color:#8ff5c0}.is-starlabel em.is-st-spied{color:#bff4ff}.is-starlabel em.is-st-explored{color:#ffe08a}
.is-modal{position:fixed;inset:0;z-index:80;display:grid;place-items:center;background:rgba(2,4,10,.6)}
.is-modal-card{max-width:440px;display:flex;flex-direction:column;gap:12px;background:#0d1426!important;color:#eaf0ff}
.is-modal-text{white-space:pre-line;font-size:13px;line-height:1.45}
.is-asc{position:fixed;inset:0;z-index:90;pointer-events:none;overflow:hidden;background:#04060c}
.is-asc-img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;will-change:transform,filter}
.is-asc-img.blank{background:#04060c}
.is-asc-core{position:absolute;width:160px;height:160px;border-radius:50%;background:radial-gradient(circle,#fff 0,#fff 18%,rgba(230,215,255,.85) 32%,rgba(160,120,255,.35) 55%,transparent 72%);transform:translate(-50%,-50%) scale(.15);mix-blend-mode:screen}
.is-asc-flash{position:absolute;inset:0;background:radial-gradient(circle at 50% 50%,#fff 0,#fff 45%,#efe6ff 75%,#d8c8ff 100%);opacity:0}
.is-asc-text{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) scale(.6);opacity:0;text-align:center;color:#2a1450;display:flex;flex-direction:column;gap:6px;transition:transform .7s var(--ease-back,cubic-bezier(.34,1.56,.64,1)),opacity .5s}
.is-asc-text small{font:700 13px/1 var(--f-num,monospace);letter-spacing:.5em}
.is-asc-text b{font:800 40px/1.1 var(--f-title,system-ui);letter-spacing:.04em}
.is-asc-text span{font:15px var(--f-body,system-ui);opacity:.8}
.is-asc-text.on{opacity:1;transform:translate(-50%,-50%) scale(1)}
.is-asc-text.off{opacity:0;transform:translate(-50%,-60%) scale(1.05)}
@keyframes is-pop{from{opacity:0;transform:translateY(6px) scale(.97)}to{opacity:1;transform:none}}
@keyframes is-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-3px)}}
@keyframes is-spin{to{transform:rotate(360deg)}}
@keyframes is-glow{0%,100%{box-shadow:0 0 0 rgba(255,122,217,0)}50%{box-shadow:0 0 22px rgba(255,122,217,.55)}}
@media (prefers-reduced-motion:reduce){.is-card,.is-hero-ico,.is-dmgem,.is-ascbtn{animation:none}}
`;
    document.head.appendChild(UI.h('style', { id: 'is-style' }, css));
  }

  return I;
})();

// ===== 28_admin (part) =====
// =====================================================================
// SPACE FOUNDRY - 28_admin.js : owner-only Admin panel.
// Unlocks only in Microsoft Edge on a browser that holds the admin key. The key itself is never in
// this file: only its SHA-256 fingerprint. One-time setup: open the game with #admin=<key> in Edge.
// =====================================================================
const Admin = (() => {
  const HASH = 'cd2707ab436b97081f3d2a3c5b5a0a49b22e16bad1507b9b5228a1dcf7404275';
  const CODE_HASH = 'e756fc8644d861c3f4b562d655abc1285315027a3a7e88f32a9d925b803ffd69';   // fingerprint of the owner's unlock code (the code itself is never in this file)
  const LS_KEY = 'space-foundry-admin';
  const A = { enabled: false };
  const isEdge = () => /\bEdg\//.test(navigator.userAgent);

  async function sha256(s) {
    if (!(window.crypto && crypto.subtle)) return '';
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  async function check() {
    let key = null;
    const m = /(?:^|[#&])admin=([^&]+)/.exec(location.hash);
    if (m) {
      key = decodeURIComponent(m[1]);
      history.replaceState(null, '', location.pathname + location.search);   // strip the key from the address bar
    }
    if (!key) { try { key = localStorage.getItem(LS_KEY); } catch (e) { key = null; } }
    if (!key) return false;
    const hk = await sha256(key.trim().toUpperCase() === key.trim() ? key.trim() : key);
    if (hk !== HASH && hk !== CODE_HASH) return false;
    try { localStorage.setItem(LS_KEY, key); } catch (e) { /* ignore */ }
    return true;
  }

  // ---- helpers
  const after = (msg) => {
    Economy.recompute();
    for (const r of RES) G.res[r] = Math.min(G.res[r], G.cap[r]);
    Economy.checkProgress();
    Economy.checkAchievements();
    Bus.emit('load', { admin: true });
    if (msg) HUD.toast(msg, 'info');
    setTimeout(() => HUD.openTab && HUD.openTab('admin'), 50);
  };
  const fill = (frac = 1) => { for (const r of RES) if (Economy.resVisible(r) || frac === 1) G.res[r] = G.cap[r] === Infinity ? Math.max(G.res[r], 1e12) : G.cap[r] * frac; };
  const actions = {
    fillAll() { Economy.recompute(); fill(1); after('All resources filled to cap'); },
    storage5() { for (const r of RES) if (!RES_INFO[r].noStore) G.store[r] += 5; Economy.recompute(); fill(1); after('Storage +5 levels everywhere (x32)'); },
    storage10() { for (const r of RES) if (!RES_INFO[r].noStore) G.store[r] += 10; Economy.recompute(); fill(1); after('Storage +10 levels everywhere (x1024)'); },
    research() {
      for (const t of TECH_ORDER) G.tech[t] = TECHS[t].repeat ? Math.max(G.tech[t] || 0, Math.min(10, Economy.techMax(t))) : 1;
      for (const h in HELIOS) G.helios[h] = true;
      after('All research unlocked');
    },
    explore() {
      G.rocket = 1; G.count.pad = Math.max(G.count.pad, 1);
      for (const p of PLACE_ORDER) G.places[p] = true;
      after('Every destination explored');
    },
    monuments() { for (const m of MONUMENT_ORDER) G.monuments[m] = 2; after('All monuments active'); },
    segments() { G.dyson.segments += 50; after('+50 Dyson segments'); },
    ring() { G.dyson.rings++; after('+1 Dyson Ring'); },
    swarm() { G.dyson.swarms++; after('+1 Dyson Swarm'); },
    sphere() { G.dyson.spheres++; if (!G.victory) { G.victory = true; } after('+1 Dyson Sphere'); },
    interstellar() {
      const I = G.inter;
      I.comms.breakthrough = 1; I.comms.radar += 10;
      for (const k in STARSHIP_PARTS) I.parts[k] = STARSHIP_PARTS[k].need;
      I.starship = true;
      for (const c of SHIP_ORDER) { I.ships[c] += 5; I.active[c] += 5; }
      after('Range +10 ly, starship ready, +5 of every warship');
    },
    stars() {
      for (const id of STAR_ORDER) if (Economy.starVisible(id)) { const s = Economy.star(id); s.explored = true; s.spied = true; s.owned = true; }
      after('Claimed every star in range');
    },
    dm10() { G.prestige.dm += 10; G.prestige.dmTotal += 10; after('+10 Dark Matter'); },
    dm100() { G.prestige.dm += 100; G.prestige.dmTotal += 100; after('+100 Dark Matter'); },
    warp(sec) {
      Economy.silent = true;
      let left = sec;
      while (left > 0) { const s = Math.min(2, left); Economy.tick(s); left -= s; }
      Economy.silent = false;
      after('Time warp: ' + fmtTime(sec));
    },
  };

  function giveMachines(id, n) {
    if (!BUILDINGS[id] || !(n > 0)) return;
    n = Math.min(Math.floor(n), Economy.maxOf(id) - G.count[id]);
    if (n <= 0) return;
    G.seen['b:' + id] = true;
    if (n <= 8) {
      for (let i = 0; i < n; i++) {
        G.count[id]++;
        Economy.recompute();
        const b = BUILDINGS[id];
        Bus.emit('built', { id, count: G.count[id], index: G.count[id] - 1, fam: b.fam, tier: b.tier, place: b.place });
      }
      Economy.checkProgress();
      HUD.toast('+' + n + ' ' + BUILDINGS[id].name, 'info');
    } else {
      G.count[id] += n;
      after('+' + n + ' ' + BUILDINGS[id].name);
    }
  }
  function giveRes(r, amt) {
    if (!RES_INFO[r] || !(amt > 0)) return;
    G.seen['r:' + r] = true;
    G.res[r] = Math.min(G.cap[r], G.res[r] + amt);
    HUD.toast('+' + fmt(amt) + ' ' + RES_INFO[r].name, 'info');
  }

  // ---- lock screen (shown to everyone until the right code is entered)
  let cooldown = 0;
  async function tryCode(code) {
    const c = String(code || '').trim().toUpperCase();
    if (!c) return false;
    if (Date.now() < cooldown) { HUD.toast('Wait a moment before trying again', 'warn', { force: true }); return false; }
    if ((await sha256(c)) !== CODE_HASH) {
      cooldown = Date.now() + 3000;
      HUD.toast('Wrong admin code', 'error', { force: true });
      if (typeof Sfx !== 'undefined') Sfx.play('denied');
      return false;
    }
    try { localStorage.setItem(LS_KEY, c); } catch (e) { /* ignore */ }
    A.enabled = true;
    HUD.toast('Admin panel unlocked', 'success', { force: true });
    if (HUD.refreshTab) HUD.refreshTab('admin');
    return true;
  }
  function buildLock(root) {
    const h = UI.h;
    const inp = h('input', { type: 'password', placeholder: 'Enter admin code', autocomplete: 'off', spellcheck: 'false',
      style: { width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: '10px', border: '1px solid rgba(255,255,255,.18)', background: 'rgba(0,0,0,.35)', color: 'inherit', font: '600 14px/1.2 inherit', letterSpacing: '.12em' } });
    inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') tryCode(inp.value); });
    root.appendChild(h('div.of-section',
      h('div.of-h', 'Admin verification'),
      h('div.of-muted', { style: { margin: '0 0 10px' } }, 'Owner tools are locked. Enter the admin code to unlock them in this browser.'),
      inp,
      h('div.of-row', { style: { marginTop: '10px' } }, UI.btn('Verify', () => tryCode(inp.value), 'primary'))));
  }

  // ---- panel
  function build(root) {
    if (!A.enabled) { buildLock(root); return; }
    const h = UI.h;
    const btn = (label, fn, kind = 'ghost') => UI.btn(label, fn, kind);
    const section = (title, ...kids) => h('div.of-section', h('div.of-h', title), ...kids);
    const row = (...kids) => h('div.of-row', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center', margin: '4px 0' } }, ...kids);
    const input = (attrs) => h('input', Object.assign({ style: { width: '110px', padding: '6px 8px', borderRadius: '8px', border: '1px solid rgba(255,255,255,.18)', background: 'rgba(0,0,0,.35)', color: 'inherit' } }, attrs));
    const select = (opts) => { const s = h('select', { style: { maxWidth: '230px', padding: '6px 8px', borderRadius: '8px', border: '1px solid rgba(255,255,255,.18)', background: 'rgba(10,14,26,.95)', color: 'inherit' } }); for (const [v, t] of opts) s.appendChild(h('option', { value: v }, t)); return s; };

    root.appendChild(h('div.of-muted', { style: { margin: '0 0 8px' } }, 'Owner tools, unlocked in this browser. Changes apply to this browser’s save.'));

    const rSel = select(RES.map((r) => [r, RES_INFO[r].name]));
    const rAmt = input({ type: 'number', value: '1000000', min: '1' });
    root.appendChild(section('Resources',
      row(btn('Fill all to cap', actions.fillAll, 'primary'), btn('Storage +5 (x32)', actions.storage5), btn('Storage +10 (x1024)', actions.storage10)),
      row(rSel, rAmt, btn('Give', () => giveRes(rSel.value, +rAmt.value)))));

    const bSel = select(BUILDING_ORDER.map((id) => [id, (BUILDINGS[id].tier ? TIER_NAMES[BUILDINGS[id].tier - 1] + ' · ' : '') + BUILDINGS[id].name]));
    const bAmt = input({ type: 'number', value: '10', min: '1' });
    root.appendChild(section('Machines', row(bSel, bAmt, btn('Give machines', () => giveMachines(bSel.value, +bAmt.value), 'primary'))));

    root.appendChild(section('Progress',
      row(btn('Unlock all research', actions.research), btn('Explore everything', actions.explore), btn('Activate all monuments', actions.monuments))));
    root.appendChild(section('Dyson',
      row(btn('+50 segments', actions.segments), btn('+1 Ring', actions.ring), btn('+1 Swarm', actions.swarm), btn('+1 Sphere', actions.sphere))));
    root.appendChild(section('Interstellar',
      row(btn('Range, starship & fleet', actions.interstellar), btn('Claim stars in range', actions.stars))));
    root.appendChild(section('Dark Matter', row(btn('+10 DM', actions.dm10), btn('+100 DM', actions.dm100))));
    root.appendChild(section('Time warp',
      row(btn('10 minutes', () => actions.warp(600)), btn('1 hour', () => actions.warp(3600)), btn('4 hours', () => actions.warp(14400)))));
    root.appendChild(section('This browser',
      row(btn('Hide admin panel here', () => HUD.confirm('Lock the admin panel in this browser? You can unlock it again with your admin code.', () => {
        try { localStorage.removeItem(LS_KEY); } catch (e) { /* ignore */ }
        A.enabled = false; HUD.toast('Admin panel locked in this browser', 'info'); if (HUD.refreshTab) HUD.refreshTab('admin');
      }, { title: 'Disable admin?', yes: 'Disable' }), 'danger'))));
  }

  A.init = function () {
    HUD.registerTab({
      id: 'admin', label: 'Admin', order: 120, visible: () => true,
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/></svg>',
      build,
    });
    check().then((ok) => {
      A.enabled = ok;
      if (HUD.refreshTab) HUD.refreshTab('admin');
      if (ok) {
        Bus.emit('unlock', { kind: 'tab', id: 'admin', name: 'Admin' });
        if (QS.get('tab') === 'admin') setTimeout(() => HUD.openTab('admin'), 100);
      }
    }).catch(() => { A.enabled = false; });
  };
  A.give = giveMachines;
  return A;
})();

// ===== 29_scimport (part) =====
// =====================================================================
// SPACE FOUNDRY - 29_scimport.js : "Import from Space Company" save converter.
// Accepts the original browser game's export code (LZ-compressed Base64 of its save JSON) or the raw
// save JSON, maps every machine / research / place / wonder / Dyson / interstellar / Dark Matter
// value to its Space Foundry equivalent, and imports it as a normal v2 save.
// =====================================================================
const ScImport = (() => {
  // ---------- LZ-style Base64 decoder (dictionary codes read LSB-first, 6 bits per Base64 char)
  const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
  const LOOKUP = {};
  for (let i = 0; i < ALPHA.length; i++) LOOKUP[ALPHA[i]] = i;
  function lzFromBase64(input) {
    if (!input) return '';
    const len = input.length;
    let idx = 0, val = LOOKUP[input[idx++]] | 0, mask = 32;
    const readBits = (n) => {
      let out = 0;
      for (let b = 0; b < n; b++) {
        if (val & mask) out |= 1 << b;
        mask >>= 1;
        if (!mask) { mask = 32; val = LOOKUP[input[idx++]] | 0; }
      }
      return out;
    };
    const dict = [0, 1, 2];
    let width = 3, budget = 4, next = 4;
    let code = readBits(2);
    let w;
    if (code === 0) w = String.fromCharCode(readBits(8));
    else if (code === 1) w = String.fromCharCode(readBits(16));
    else return '';
    dict[3] = w;
    const out = [w];
    for (;;) {
      if (idx > len) return '';
      code = readBits(width);
      if (code === 0 || code === 1) {
        dict[next++] = String.fromCharCode(readBits(code === 0 ? 8 : 16));
        code = next - 1;
        if (--budget === 0) { budget = 1 << width; width++; }
      } else if (code === 2) {
        return out.join('');
      }
      let entry;
      if (dict[code] !== undefined && code > 2) entry = dict[code];
      else if (code === next) entry = w + w[0];
      else return null;
      out.push(entry);
      dict[next++] = w + entry[0];
      if (--budget === 0) { budget = 1 << width; width++; }
      w = entry;
    }
  }

  /** text -> Space Company save object (throws on failure) */
  function parse(text) {
    const t = String(text || '').trim();
    if (!t) throw new Error('Paste a Space Company save code first.');
    let obj = null;
    if (t[0] === '{') obj = JSON.parse(t);
    else {
      const clean = t.replace(/\s+/g, '');
      let s = null;
      try { s = lzFromBase64(clean); } catch (e) { s = null; }
      if (s && s[0] === '{') obj = JSON.parse(s);
      else { try { const j = decodeURIComponent(escape(atob(clean))); if (j[0] === '{') obj = JSON.parse(j); } catch (e) { /* ignore */ } }
    }
    if (!obj || typeof obj !== 'object') throw new Error('That does not look like a Space Company save code.');
    if (obj.v === 2 && obj.res) throw new Error('That is already a Space Foundry code - use the normal Import above.');
    if (!('metalStorage' in obj) && !('versionNumber' in obj) && !('miner' in obj)) throw new Error('That does not look like a Space Company save code.');
    return obj;
  }

  // ---------- mapping tables (their save keys -> Space Foundry ids)
  const RES_KEY = { metal: 'metal', gems: 'gem', wood: 'wood', charcoal: 'charcoal', oil: 'oil', silicon: 'silicon', uranium: 'uranium',
    lava: 'lava', regolith: 'lunarite', methane: 'methane', titanium: 'titanium', gold: 'gold', silver: 'silver', hydrogen: 'hydrogen',
    helium: 'helium', ice: 'ice', meteorite: 'meteorite', energy: 'energy', plasma: 'plasma', science: 'science', fuel: 'rocketFuel', antimatter: 'antimatter' };
  const FAM_KEYS = {
    metal: ['miner', 'heavyDrill', 'gigaDrill', 'quantumDrill', 'multiDrill'],
    gems: ['gemMiner', 'advancedDrill', 'diamondDrill', 'carbyneDrill', 'diamondChamber'],
    wood: ['woodcutter', 'laserCutter', 'deforester', 'infuser', 'forest'],
    charcoal: ['woodburner', 'furnace', 'kiln', 'fryer', 'microPollutor'],
    oil: ['pump', 'pumpjack', 'oilField', 'oilRig', 'fossilator'],
    silicon: ['blowtorch', 'scorcher', 'annihilator', 'desert', 'tardis'],
    uranium: ['grinder', 'cubic', 'enricher', 'recycler', 'planetNuke'],
    lava: ['crucible', 'extractor', 'extruder', 'veluptuator', 'condensator'],
    regolith: ['moonWorker', 'moonDrill', 'moonQuarry', 'planetExcavator', 'cloner'],
    methane: ['vacuum', 'suctionExcavator', 'spaceCow', 'vent', 'interCow'],
    titanium: ['explorer', 'lunariteDrill', 'pentaDrill', 'titanDrill', 'club'],
    gold: ['droid', 'destroyer', 'deathStar', 'actuator', 'philosopher'],
    silver: ['scout', 'spaceLaser', 'bertha', 'cannon', 'werewolf'],
    hydrogen: ['collector', 'magnet', 'eCell', 'hindenburg', 'harvester'],
    helium: ['drone', 'tanker', 'compressor', 'skimmer', 'cage'],
    ice: ['icePick', 'iceDrill', 'freezer', 'mrFreeze', 'overexchange'],
    meteorite: ['printer', 'web', 'smasher', 'nebulous'],
    lab: ['lab', 'labT2', 'labT3', 'labT4', 'labT5'],
    battery: ['battery', 'batteryT2', 'batteryT3', 'batteryT4', 'batteryT5'],
    plasma: ['heater', 'plasmatic', 'bath'],
    psu: ['PSU', 'PSUT2'],
    fuel: ['chemicalPlant', 'oxidisation', 'hydrazine'],
  };
  const SINGLE_KEYS = { engine: 'charcoalEngine', solar: 'solarPanel', turbine: 'methaneStation', fission: 'nuclearStation', dynamo: 'magmatic', fusion: 'fusionReactor' };
  const TECH_KEYS = {
    unlockStorage: 'storage', unlockBasicEnergy: 'combustion', unlockOil: 'oil', unlockSolar: 'solar', unlockMachines: 'machines2',
    unlockDestruction: 'decom', unlockSolarSystem: 'rocketry', unlockRocketFuelT2: 'oxidizer', unlockRocketFuelT3: 'hydrazine',
    unlockLabT2: 'labs2', unlockLabT3: 'labs3', unlockLabT4: 'labs4', unlockBatteries: 'batteries1', unlockBatteriesT2: 'batteries2',
    unlockBatteriesT3: 'batteries3', unlockBatteriesT4: 'batteries4', unlockPlasma: 'plasma1', unlockPlasmaTier2: 'plasma2',
    unlockPSU: 'psu1', unlockPSUT2: 'psu2', unlockEmc: 'emc', unlockMeteorite: 'meteorite', unlockMeteoriteTier1: 'meteorite',
    unlockMeteoriteTier2: 'meteorite2', unlockDyson: 'dyson', unlockDysonSphere: 'dyson2', upgradeEngineTech: 'turbo',
    upgradeResourceTech: 'tooling', upgradeSolarTech: 'thinfilm',
  };
  const REPEAT_KEYS = { efficiencyResearch: 'effRes', scienceEfficiencyResearch: 'effSci', energyEfficiencyResearch: 'effEnergy', batteryEfficiencyResearch: 'effBattery' };
  const PLACE_KEYS = { moon: 'moon', venus: 'venus', mars: 'mars', asteroidBelt: 'asteroids', wonderStation: 'station', jupiter: 'jupiter',
    saturn: 'saturn', uranus: 'uranus', neptune: 'neptune', pluto: 'pluto', kuiperBelt: 'kuiper', solCenter: 'helios', mercury: 'mercury' };
  const WONDER_KEYS = { precious: 'gilded', energetic: 'ember', tech: 'circuit', meteorite: 'meteor', comms: 'signal', rocket: 'thruster',
    antimatter: 'antimatter', portalRoom: 'portal', portal: 'portal', stargate: 'stargate' };
  const SHIP_KEYS = { scout: 'scout', frigate: 'lancer', corvette: 'corvette', battlecruiser: 'cruiser', capitalship: 'dreadnought', capitalShip: 'dreadnought' };
  const UPGRADE_KEYS = { increaseProd1: 'dmBoost', empowerManualGains: 'ironGrip', startingStorage: 'headStart', storageDiscount: 'bulkSilos',
    T3Plasma: 'plasma3', floor1Discount: 'patron1', floor23Discount: 'patron2', autoEmc: 'autoSynth', startingLabs: 'endowment',
    labDiscount: 'grants', T5Labs: 'lab5', energyEff: 'gridMastery', T1Discount: 'bulkContracts', T5Batteries: 'battery5',
    T5Machines: 'tier5', chemicalBoost: 'refinery', rocketDiscount: 'alloys', meteoriteTier3: 'meteor3', meteoriteTier4: 'meteor4' };

  const num = (v) => { v = +v; return isFinite(v) && v > 0 ? v : 0; };
  const int = (v) => Math.floor(num(v));
  const stat = (o, k) => { const e = o.statistics && o.statistics.entries && o.statistics.entries[k]; return e ? num(e.va ?? e.v) : 0; };

  /** Space Company save object -> {save (v2 object), summary} */
  function convert(o) {
    const f = makeFullState();
    const d = {
      v: 2, savedAt: Date.now(), company: typeof o.companyName === 'string' && o.companyName.trim() ? o.companyName.trim().slice(0, 40) : 'Space Foundry',
      res: f.res, store: f.store, count: f.count, off: {}, famOff: {}, tech: {}, places: {}, rocket: 0, monuments: f.monuments, helios: {},
      emcAuto: null, dyson: f.dyson, inter: f.inter, goalIndex: 0, seen: {}, time: 0, victory: false, stats: f.stats, life: f.life,
      prestige: f.prestige, ach: {},
    };
    const notes = [];
    // resources + storage (their cap 50*2^n, ours 100*2^level -> same cap when level = log2(cap/100))
    for (const r in RES_KEY) {
      const k = RES_KEY[r];
      d.res[r] = num(o[k]);
      d.stats.produced[r] = d.life.produced[r] = d.res[r];
      if (RES_INFO[r].noStore) continue;
      const cap = num(o[k + 'Storage']) || (r === 'fuel' ? d.res[r] : 0);
      if (cap > RES_INFO[r].baseCap) d.store[r] = Math.max(0, Math.ceil(Math.log2(cap / RES_INFO[r].baseCap) - 1e-9));
    }
    // machines
    let machines = 0;
    for (const fam in FAM_KEYS) FAM_KEYS[fam].forEach((k, i) => { const id = FAMILIES[fam].tiers[i]; if (id) { d.count[id] = int(o[k]); machines += d.count[id]; } });
    for (const id in SINGLE_KEYS) { d.count[id] = int(o[SINGLE_KEYS[id]]); machines += d.count[id]; }
    // research
    const tech = (o.tech && o.tech.i) || {};
    const lvl = (k) => { const e = tech[k]; return e ? int(e.current ?? e.c ?? (e === true ? 1 : 0)) : 0; };
    for (const k in TECH_KEYS) if (lvl(k) > 0) d.tech[TECH_KEYS[k]] = 1;
    for (const k in REPEAT_KEYS) if (lvl(k) > 0) d.tech[REPEAT_KEYS[k]] = lvl(k);
    if (d.count.silicon1 + d.count.silicon2 + d.count.silicon3 + d.count.silicon4 > 0 || num(o.silicon) > 0) d.tech.silicon = 1;
    if (d.count.turbine > 0) d.tech.turbine = 1;
    if (d.count.fusion > 0) d.tech.fusion = 1;
    if (d.count.pad === 0 && (o.rocketLaunched || d.tech.rocketry)) d.count.pad = 1;
    // places, Helios, wonders
    for (const p of o.explored || []) if (PLACE_KEYS[p]) d.places[PLACE_KEYS[p]] = true;
    if (d.places.helios) { if (d.tech.plasma1) d.helios.plasma = true; if (d.tech.emc) d.helios.emc = true; if (d.tech.dyson) d.helios.dyson = true; }
    d.rocket = d.count.pad ? 1 : 0;
    for (const w of o.activated || []) if (WONDER_KEYS[w]) d.monuments[WONDER_KEYS[w]] = 2;
    // Dyson
    d.dyson.segments = int(o.dyson); d.dyson.rings = int(o.ring); d.dyson.swarms = int(o.swarm); d.dyson.spheres = int(o.sphere);
    d.victory = d.dyson.spheres > 0;
    // interstellar
    const I = o.interstellar || {};
    const cnt = (sec, k) => (I[sec] && I[sec][k] ? int(I[sec][k].count) : 0);
    d.inter.comms.breakthrough = Math.min(1, cnt('comms', 'astroBreakthrough'));
    d.inter.comms.radar = cnt('comms', 'IRS');
    d.inter.parts.hull = Math.min(STARSHIP_PARTS.hull.need, cnt('rocketParts', 'shield'));
    d.inter.parts.engine = Math.min(STARSHIP_PARTS.engine.need, cnt('rocketParts', 'engine'));
    d.inter.parts.fin = Math.min(STARSHIP_PARTS.fin.need, cnt('rocketParts', 'aero'));
    d.inter.starship = !!(I.rocket && I.rocket.tier1Rocket && I.rocket.tier1Rocket.built);
    d.count.collider = Math.max(d.count.collider, cnt('antimatter', 'drive'));
    const mil = (I.military && (I.military.entries || I.military)) || {};
    for (const k in SHIP_KEYS) if (mil[k] && typeof mil[k] === 'object') { const n = int(mil[k].count); d.inter.ships[SHIP_KEYS[k]] += n; d.inter.active[SHIP_KEYS[k]] += n; }
    const used = new Set();
    let stars = 0;
    for (const k in I.stars || {}) {
      const s = I.stars[k];
      if (!s || !(s.explored || s.owned || num(s.spy) > 0)) continue;
      let best = null, bd = 0.6;
      for (const id of STAR_ORDER) { if (used.has(id)) continue; const dd = Math.abs(STARS[id].dist - num(s.distance)); if (dd < bd) { bd = dd; best = id; } }
      if (!best) continue;
      used.add(best); stars++;
      d.inter.stars[best] = { explored: !!(s.explored || s.owned), spied: num(s.spy) > 0, owned: !!s.owned };
    }
    // Dark Matter, upgrades, rebirths
    const sg = o.stargaze || {};
    const dmE = sg.entries && sg.entries.darkMatter;
    if (dmE) { d.prestige.dm = int(dmE.count); d.prestige.dmTotal = d.prestige.dm; }
    for (const k in sg.upgradeEntries || {}) {
      const u = sg.upgradeEntries[k];
      if (u && (u.achiev || u.achieved) && UPGRADE_KEYS[k]) { d.prestige.upgrades[UPGRADE_KEYS[k]] = true; d.prestige.dmTotal += UPGRADES[UPGRADE_KEYS[k]].cost; }
    }
    d.prestige.rebirths = int(stat(o, 'rebirthCount'));
    // statistics
    const S = { handMined: stat(o, 'manualResources'), research: stat(o, 'techResearched'), explored: stat(o, 'placesExplored'),
      monumentsBuilt: stat(o, 'wondersBuilt'), monumentsActivated: stat(o, 'wondersActivated'), playTime: stat(o, 'timePlayed') };
    S.clicks = S.handMined;
    S.built = [1, 2, 3, 4, 5, 6].reduce((a, t) => a + stat(o, 'tierOwned' + t), 0) || machines;
    S.ships = SHIP_ORDER.reduce((a, c) => a + d.inter.ships[c], 0);
    for (const k in S) { d.stats[k] = S[k]; d.life[k] = S[k]; }
    d.life.segments = d.dyson.segments + d.dyson.rings * DYSON.ring.segments + d.dyson.swarms * DYSON.swarm.segments + d.dyson.spheres * DYSON.sphere.segments;
    for (const k of ['rings', 'swarms', 'spheres']) d.life[k] = d.stats[k] = d.dyson[k];
    if (num(o.energy) > 0) notes.push('Energy is limited by Space Foundry battery sizes, so very large energy stockpiles are trimmed to your battery cap.');
    for (const p of ['mercury', 'uranus', 'neptune']) if (!d.places[p] && d.places.saturn) { notes.push('Mercury, Uranus and Neptune are extra Space Foundry destinations - fly there for their bonuses.'); break; }
    const summary = {
      company: d.company, machines, research: Object.keys(d.tech).length, places: Object.keys(d.places).length,
      monuments: MONUMENT_ORDER.filter((m) => d.monuments[m] === 2).length, dyson: { ...d.dyson }, stars,
      ships: S.ships, dm: d.prestige.dm, upgrades: Object.keys(d.prestige.upgrades).length, rebirths: d.prestige.rebirths,
      playTime: S.playTime, notes,
    };
    return { save: d, summary };
  }

  /** text -> {code (Space Foundry export code), summary}; throws with a readable message */
  function toCode(text) {
    const { save, summary } = convert(parse(text));
    return { code: btoa(unescape(encodeURIComponent(JSON.stringify(save)))), summary };
  }
  function importText(text) {
    const { code, summary } = toCode(text);
    if (!Economy.importSave(code)) throw new Error('The converted save could not be loaded.');
    return summary;
  }

  // ---------- Settings UI (HUD calls ScImport.ui() inside its Settings tab)
  function describe(s) {
    const lines = [
      `Company: ${s.company}`,
      `${fmt(s.machines)} machines, ${s.research} research, ${s.places} places explored, ${s.monuments}/9 monuments`,
      `Dyson: ${s.dyson.rings} rings, ${s.dyson.swarms} swarms, ${s.dyson.spheres} spheres, ${s.dyson.segments} loose segments`,
      `${s.stars} star systems, ${s.ships} warships, ${s.dm} Dark Matter, ${s.upgrades} upgrades, ${s.rebirths} rebirths`,
      s.playTime ? `Time played: ${fmtTime(s.playTime)}` : null,
    ].filter(Boolean);
    return lines.concat(s.notes);
  }
  function ui() {
    const h = UI.h;
    const ta = h('textarea.of-input.save-box', { rows: 3, spellcheck: 'false', placeholder: 'Paste the export code from the original Space Company game (its Import/Export box), or its raw save.' });
    ta.addEventListener('keydown', (e) => e.stopPropagation());
    const info = h('div.of-muted', { style: { whiteSpace: 'pre-line', fontSize: '12px', lineHeight: '1.5' } },
      'Bring your progress over from the original Space Company. Every machine, research, explored place, wonder, Dyson structure, starship part, warship and Dark Matter upgrade is converted to its Space Foundry equivalent.');
    const check = () => {
      try { const { summary } = toCode(ta.value); UI.text(info, 'Ready to import:\n' + describe(summary).join('\n')); return true; }
      catch (e) { UI.text(info, e.message || String(e)); HUD.toast(e.message || 'Could not read that code', 'error', { force: true }); return false; }
    };
    const go = () => {
      if (!check()) return;
      HUD.confirm('This replaces your current Space Foundry progress with the converted Space Company save. Export a backup first if you want to keep it.', () => {
        try { const s = importText(ta.value); HUD.toast('Imported ' + s.company + ' from Space Company', 'success', { force: true }); ta.value = ''; }
        catch (e) { HUD.toast(e.message || 'Import failed', 'error', { force: true }); }
      }, { title: 'Import from Space Company?', yes: 'Convert & import' });
    };
    return [info, ta, h('div.of-row.btn-row', UI.btn('Check code', check, 'ghost small'), UI.btn('Convert & import', go, 'primary small'))];
  }

  return { parse, convert, toCode, importText, ui, lzFromBase64 };
})();

// ===== 30_hud (part) =====
// =====================================================================
// ORBITAL FOUNDRY v2 - 30_hud.js  (owner: HUD builder)
// Glass HUD shell: top bar (brand/company, objective, view switcher, quick buttons), grouped
// resources panel (gather/convert/storage), navigation rail + right drawer hosting every tab
// (HUD.registerTab), own tabs build/research/achievements/stats/settings/help, toasts, pooled
// 3D->2D popups, confirm/victory modals, rich tooltips, keyboard shortcuts, themes, WebAudio synth.
// Top-level names: Sfx, HUD.  Debug URL: ?hud=toasts,victory,confirm,denied,brown,views,tip,restip,clicks
// (clicks = scripted click-through of every HUD control, result in #testout)
// Other parts may tag their elements with data-deny="<kind>:<id>" (kind/id as in the 'denied'
// event) so the HUD shakes them and flashes the missing cost chips.
// =====================================================================
const Sfx = (() => {
  let ctx = null, master = null, noiseBuf = null;
  const last = {};
  const vol = () => clamp(+Settings.get('volume') || 0, 0, 1) * 0.9;
  /** AudioContext is only created inside a user gesture (no autoplay warnings). */
  function ensure() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try {
        ctx = new AC();
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -16; comp.knee.value = 12; comp.ratio.value = 4;
        master = ctx.createGain();
        master.gain.value = vol();
        master.connect(comp); comp.connect(ctx.destination);
      } catch (e) { ctx = null; return null; }
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }
  const onGesture = () => { if (Settings.get('sfx')) ensure(); };
  addEventListener('pointerdown', onGesture, true);
  addEventListener('keydown', onGesture, true);
  Bus.on('settings', (e) => { if (e.key === 'volume' && master) master.gain.value = vol(); });

  function env(g, t0, v, attack, dur) {
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, v), t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.max(attack + 0.01, dur));
  }
  function tone(f, dur, { type = 'sine', vol: v = 0.15, delay = 0, slide = 0, attack = 0.005 } = {}) {
    const t0 = ctx.currentTime + delay;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, f * slide), t0 + dur);
    env(g, t0, v, attack, dur);
    o.connect(g); g.connect(master);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }
  function noise(dur, { vol: v = 0.15, delay = 0, freq = 1200, freqEnd = 0, q = 0.7, type = 'lowpass', attack = 0.004 } = {}) {
    if (!noiseBuf) {
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const t0 = ctx.currentTime + delay;
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuf; s.loop = true;
    f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(freq, t0);
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, t0 + dur);
    env(g, t0, v, attack, dur);
    s.connect(f); f.connect(g); g.connect(master);
    s.start(t0); s.stop(t0 + dur + 0.05);
  }
  const pitchOf = (res) => 380 + (RES.indexOf(res) % 11) * 55;
  const LIB = {
    click() { tone(1250, 0.045, { type: 'triangle', vol: 0.06 }); tone(760, 0.05, { vol: 0.045, delay: 0.012 }); },
    tick() { tone(1800, 0.03, { type: 'triangle', vol: 0.04 }); },
    toggle(on) { tone(on ? 660 : 440, 0.07, { type: 'triangle', vol: 0.07, slide: on ? 1.4 : 0.7 }); },
    open() { noise(0.18, { vol: 0.05, freq: 600, freqEnd: 2600, type: 'bandpass', q: 1.4 }); tone(520, 0.12, { vol: 0.04, slide: 1.5 }); },
    close() { noise(0.14, { vol: 0.04, freq: 2200, freqEnd: 500, type: 'bandpass', q: 1.4 }); },
    buy(n = 1) {
      const p = 392 * Math.pow(2, Math.min(n, 60) / 80);
      tone(p, 0.1, { type: 'triangle', vol: 0.15, slide: 1.5 });
      tone(p * 1.5, 0.17, { vol: 0.11, delay: 0.055 });
      noise(0.06, { vol: 0.05, freq: 3200, type: 'bandpass', q: 1.2 });
    },
    storage() { tone(330, 0.18, { type: 'triangle', vol: 0.1, slide: 2 }); tone(660, 0.22, { vol: 0.07, delay: 0.1, slide: 1.5 }); noise(0.2, { vol: 0.05, freq: 500, freqEnd: 3000, type: 'bandpass' }); },
    destroy() { noise(0.3, { vol: 0.14, freq: 900, freqEnd: 120 }); tone(180, 0.25, { type: 'square', vol: 0.04, slide: 0.5 }); },
    research() {
      [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => tone(f, 0.24 + i * 0.03, { type: 'triangle', vol: 0.085, delay: i * 0.065 }));
      tone(261.6, 0.7, { vol: 0.05, attack: 0.06, delay: 0.04 });
    },
    gather(res) { const p = pitchOf(res) * rand(0.97, 1.03); tone(p, 0.07, { vol: 0.1, slide: 1.35 }); noise(0.025, { vol: 0.035, freq: 4200, type: 'highpass' }); },
    part() {
      tone(196, 0.22, { type: 'square', vol: 0.045, slide: 0.6 });
      noise(0.13, { vol: 0.12, freq: 1800, type: 'bandpass', q: 2.5 });
      tone(587, 0.25, { type: 'triangle', vol: 0.07, delay: 0.08 });
      tone(880, 0.32, { vol: 0.05, delay: 0.15 });
    },
    launch() {
      noise(4.4, { vol: 0.36, freq: 90, freqEnd: 1500, type: 'lowpass', attack: 1.9, q: 0.9 });
      noise(1.0, { vol: 0.12, freq: 260, type: 'lowpass', attack: 0.05 });
      tone(46, 4, { type: 'sawtooth', vol: 0.06, slide: 2.4, attack: 1.3 });
    },
    unlock() { tone(783.99, 0.5, { vol: 0.09 }); tone(1174.7, 0.6, { vol: 0.07, delay: 0.08 }); tone(1568, 0.8, { vol: 0.045, delay: 0.16 }); },
    goal() { [659.25, 830.6, 987.8, 1318.5].forEach((f, i) => tone(f, 0.55, { type: 'triangle', vol: 0.075, delay: i * 0.075 })); },
    achievement() { [880, 1108.7, 1318.5, 1760].forEach((f, i) => tone(f, 0.35, { type: 'sine', vol: 0.07, delay: i * 0.05 })); noise(0.3, { vol: 0.03, freq: 6000, type: 'highpass', delay: 0.05 }); },
    rank() { [392, 523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, 0.5, { type: 'triangle', vol: 0.09, delay: i * 0.09 })); tone(196, 1.2, { vol: 0.05, attack: 0.2 }); },
    denied() { tone(118, 0.2, { type: 'sawtooth', vol: 0.06 }); tone(111, 0.22, { type: 'square', vol: 0.035, delay: 0.012 }); },
    save() { tone(988, 0.08, { type: 'triangle', vol: 0.05 }); tone(1318.5, 0.12, { type: 'triangle', vol: 0.04, delay: 0.06 }); },
    victory() {
      const seq = [[523.25, 0], [659.25, 0.14], [783.99, 0.28], [1046.5, 0.42], [783.99, 0.62], [1046.5, 0.76]];
      seq.forEach(([f, d], i) => tone(f, i === seq.length - 1 ? 1.3 : 0.22, { type: 'triangle', vol: 0.11, delay: d }));
      [261.6, 329.6, 392].forEach((f) => tone(f, 2, { vol: 0.045, attack: 0.3, delay: 0.76 }));
    },
  };
  return {
    /** play a named effect; ignored before the first user gesture, when sfx is off, or volume is 0 */
    play(name, arg) {
      if (!Settings.get('sfx') || !ctx || !LIB[name] || vol() <= 0) return;
      if (ctx.state !== 'running') { ctx.resume().catch(() => {}); return; }
      const now = performance.now();
      if (now - (last[name] || 0) < 35) return;
      last[name] = now;
      try { LIB[name](arg); } catch (e) { /* audio is optional */ }
    },
    setMuted(m) { Settings.set('sfx', !m); },
    toggle() { const m = !this.muted; this.setMuted(m); if (!m) { ensure(); this.play('click'); } return m; },
    get muted() { return !Settings.get('sfx'); },
  };
})();

const HUD = (() => {
  const H = {};
  const DEBUG = (QS.get('hud') || '').split(',').filter(Boolean);
  const NO_SAVE = QS.has('demo') || IS_TEST || QS.has('nosave');
  const PREF_KEY = 'orbital-foundry-hud2';
  const prefs = { qty: 1, cat: 'earth', groups: {}, fams: {}, achKind: 'all' };
  try { Object.assign(prefs, JSON.parse(localStorage.getItem(PREF_KEY) || '{}')); } catch (e) { /* ignore */ }
  const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch (e) { /* ignore */ } };

  // ------------------------------------------------------------ icons (original inline SVG, 24x24)
  const RES_SVG = {
    metal: '<path d="M6.3 9.6 8.7 5.7h6.6l2.4 3.9z" opacity=".55"/><path d="M2.8 17.8 6.3 9.6h11.4l3.5 8.2z"/><path d="M6.3 9.6h11.4" fill="none" stroke="rgba(0,0,0,.3)" stroke-width="1"/>',
    gems: '<path d="M6.5 4h11l4.2 6L12 21 2.3 10z"/><path d="M2.3 10h19.4M9 4l-2 6 5 11 5-11-2-6" fill="none" stroke="rgba(0,0,0,.3)" stroke-width="1.1" stroke-linejoin="round"/>',
    wood: '<rect x="2.5" y="7.5" width="15" height="9" rx="2"/><ellipse cx="17.5" cy="12" rx="3.6" ry="4.5"/><ellipse cx="17.5" cy="12" rx="1.8" ry="2.4" fill="none" stroke="rgba(0,0,0,.35)" stroke-width="1"/><path d="M5 10.5h7M7 13.5h6" stroke="rgba(0,0,0,.28)" stroke-width="1.1" stroke-linecap="round"/>',
    charcoal: '<path d="M3 16.5 5.5 12h5l2.3 4.5L10.5 21h-5z"/><path d="M11 9.5 13.5 5h5L21 9.5 18.5 14h-5z" opacity=".8"/><path d="M13.5 17.5l1.6-2.8h3.2l1.6 2.8-1.6 2.8h-3.2z" opacity=".6"/>',
    oil: '<path d="M12 2.6s-6.6 7.6-6.6 12.2a6.6 6.6 0 0 0 13.2 0C18.6 10.2 12 2.6 12 2.6z"/><path d="M9.1 15.2a3 3 0 0 0 2.5 3" fill="none" stroke="rgba(255,255,255,.6)" stroke-width="1.5" stroke-linecap="round"/>',
    silicon: '<rect x="6" y="6" width="12" height="12" rx="1.6"/><rect x="9" y="9" width="6" height="6" rx=".8" fill="rgba(0,0,0,.32)"/><path d="M9 2.8v2.4M12 2.8v2.4M15 2.8v2.4M9 18.8v2.4M12 18.8v2.4M15 18.8v2.4M2.8 9h2.4M2.8 12h2.4M2.8 15h2.4M18.8 9h2.4M18.8 12h2.4M18.8 15h2.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
    uranium: '<path d="M10.5 9.4 7.5 4.2a9 9 0 0 1 9 0l-3 5.2a3 3 0 0 0-3 0z"/><path d="M15 12h6a9 9 0 0 1-4.5 7.8l-3-5.2A3 3 0 0 0 15 12z"/><path d="M10.5 14.6l-3 5.2A9 9 0 0 1 3 12h6a3 3 0 0 0 1.5 2.6z"/><circle cx="12" cy="12" r="1.7"/>',
    lava: '<path d="M12 2.5c1 3.5 5.6 5.6 5.6 10.6a5.6 5.6 0 0 1-11.2 0c0-2.4 1.3-3.9 2.6-5 .2 1.7 1 2.7 2 3.1-.3-3.3.2-6.2 1-8.7z"/><path d="M12 13.2c.9 1.4 2.3 2.2 2.3 3.9a2.3 2.3 0 0 1-4.6 0c0-1.5.9-2.5 2.3-3.9z" fill="rgba(255,255,255,.55)"/>',
    regolith: '<path d="M2.5 19.5c2-5 5.5-8 9.5-8s7.5 3 9.5 8z"/><path d="M7 17.5a2 1 0 0 1 4 0M13.5 16a1.6.8 0 0 1 3.2 0" fill="none" stroke="rgba(0,0,0,.3)" stroke-width="1.1"/><circle cx="7.5" cy="7.5" r="2" opacity=".6"/><circle cx="15.5" cy="5.5" r="1.4" opacity=".6"/><circle cx="19" cy="9.5" r=".9" opacity=".5"/>',
    methane: '<path d="M7 19a4 4 0 0 1-.7-7.9 5.6 5.6 0 0 1 10.8-1.6A4.7 4.7 0 0 1 17.3 19z"/><circle cx="5.5" cy="5" r="1.6" opacity=".6"/><circle cx="9.5" cy="3" r="1" opacity=".55"/><path d="M8.5 15.5h7" stroke="rgba(0,0,0,.25)" stroke-width="1.2" stroke-linecap="round"/>',
    titanium: '<path d="M12 2.5l8.2 4.75v9.5L12 21.5l-8.2-4.75v-9.5z"/><circle cx="12" cy="12" r="3.6" fill="rgba(0,0,0,.35)"/><path d="M12 2.5v4.6M20.2 7.25l-4 2.3M3.8 7.25l4 2.3" stroke="rgba(255,255,255,.35)" stroke-width="1"/>',
    gold: '<path d="M2.5 20.5 4.6 15h7l2.1 5.5z"/><path d="M10.3 20.5l2.1-5.5h7l2.1 5.5z" opacity=".82"/><path d="M6.4 14l2.1-5.5h7l2.1 5.5z"/><path d="M8.5 8.5h7" stroke="rgba(255,255,255,.55)" stroke-width="1.1"/>',
    silver: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="6.3" fill="none" stroke="rgba(0,0,0,.25)" stroke-width="1.3"/><path d="M12 8l1.2 2.6 2.8.3-2.1 1.9.6 2.8-2.5-1.4-2.5 1.4.6-2.8-2.1-1.9 2.8-.3z" fill="rgba(0,0,0,.3)"/>',
    hydrogen: '<circle cx="12" cy="12" r="3.6"/><ellipse cx="12" cy="12" rx="9.6" ry="4" fill="none" stroke="currentColor" stroke-width="1.7" transform="rotate(-30 12 12)"/><circle cx="19.6" cy="7.6" r="1.9"/>',
    helium: '<path d="M12 2.5a6.6 6.6 0 0 1 6.6 6.6c0 4.2-3.6 7.6-6.6 8.5-3-.9-6.6-4.3-6.6-8.5A6.6 6.6 0 0 1 12 2.5z"/><path d="M12 17.6c-1.2 1.4 1.2 2.4 0 3.9" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><path d="M9 6.5a3.6 3.6 0 0 0-1.2 2.8" fill="none" stroke="rgba(255,255,255,.6)" stroke-width="1.4" stroke-linecap="round"/>',
    ice: '<path d="M12 2.5l8.5 4.5v10L12 21.5 3.5 17V7z"/><path d="M3.5 7 12 11.5 20.5 7M12 11.5v10" fill="none" stroke="rgba(255,255,255,.6)" stroke-width="1.2"/><path d="M6.5 10.5l2.2 1.2" stroke="rgba(0,0,0,.25)" stroke-width="1.2"/>',
    meteorite: '<path d="M14.6 6.6l4 1.4 2 4-1 4.5-4 2.6-4.6-1-2.5-3.5.6-4.6z"/><circle cx="15" cy="12.5" r="1.4" fill="rgba(0,0,0,.3)"/><path d="M3 3l6.5 4.8M2.5 8.5l5 2.3M7.5 2.5l3.8 4.4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity=".6"/>',
    energy: '<path d="M13.6 2 4.6 13.4h6.3L9.6 22l9.8-12h-6.4z"/>',
    plasma: '<circle cx="12" cy="12" r="9.2" opacity=".35"/><path d="M12 2.8a9.2 9.2 0 0 1 0 18.4 4.6 4.6 0 0 1 0-9.2 4.6 4.6 0 0 0 0-9.2z"/><circle cx="12" cy="7.4" r="1.3" fill="rgba(0,0,0,.35)"/><circle cx="12" cy="16.6" r="1.3"/>',
    science: '<path d="M9 2.8h6v1.7h-1v4.6l5.6 9.4a2 2 0 0 1-1.7 3H6.1a2 2 0 0 1-1.7-3L10 9.1V4.5H9z" opacity=".42"/><path d="M6.6 14.8h10.8l2.2 3.7a2 2 0 0 1-1.7 3H6.1a2 2 0 0 1-1.7-3z"/><circle cx="11" cy="17.8" r="1" fill="rgba(255,255,255,.65)"/>',
    fuel: '<path d="M6.5 6h7.5l4.5 4.5v10H6.5z"/><path d="M8 2.8h4.5V6H8z" opacity=".7"/><path d="M9.5 11.5l6 6M15.5 11.5l-6 6" stroke="rgba(0,0,0,.3)" stroke-width="1.5" stroke-linecap="round"/>',
    antimatter: '<path d="M12 2.5l9.5 9.5-9.5 9.5L2.5 12z" opacity=".38"/><circle cx="12" cy="12" r="4.6"/><circle cx="12" cy="12" r="2" fill="rgba(0,0,0,.6)"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3" stroke="currentColor" stroke-width="1.3"/>',
  };
  const UI_SVG = {
    soundOn: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
    soundOff: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
    spin: '<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v4.5h-4.5"/>',
    save: '<path d="M5 3.5h11l3.5 3.5v13.5H5z"/><path d="M8 3.5v5h7v-5M8 20.5v-6h8v6"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    chevron: '<path d="M6 9.5l6 6 6-6"/>',
    flag: '<path d="M5.5 21V3.5M5.5 4.5h11l-2.5 4 2.5 4h-11"/>',
    spark: '<path d="M12 2.5l2.2 7.3 7.3 2.2-7.3 2.2L12 21.5l-2.2-7.3L2.5 12l7.3-2.2z"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
    warn: '<path d="M12 3.5 21.5 20h-19z"/><path d="M12 10v4.5M12 17.2v.3"/>',
    lock: '<rect x="5.5" y="10.5" width="13" height="10" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    trash: '<path d="M4.5 6.5h15M9.5 6.5V4h5v2.5M6.5 6.5l1 14h9l1-14"/><path d="M10.5 10.5v6M13.5 10.5v6"/>',
    power: '<path d="M12 3v8"/><path d="M7 6.3a7.5 7.5 0 1 0 10 0"/>',
    silo: '<path d="M6 9a6 3.2 0 0 1 12 0v11H6z"/><path d="M6 13h12M6 16.5h12"/><path d="M12 1.8v3.6M10.2 3.6h3.6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    rocket: '<path d="M12 2.5c2.6 2.1 3.6 5.2 3.6 8.3V16H8.4v-5.2c0-3.1 1-6.2 3.6-8.3z"/><path d="M8.4 12.5 6 15.5V19l2.4-1.8M15.6 12.5l2.4 3V19l-2.4-1.8"/><path d="M10.5 19.5 12 22l1.5-2.5"/><circle cx="12" cy="9" r="1.4"/>',
    planet: '<circle cx="12" cy="12" r="6"/><ellipse cx="12" cy="12" rx="10.5" ry="3.6" transform="rotate(-20 12 12)"/>',
    star: '<path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6-4.5-4.2 6.1-.7z"/>',
    trophy: '<path d="M7.5 4h9v5a4.5 4.5 0 0 1-9 0z"/><path d="M7.5 6h-3a3 3 0 0 0 3 4M16.5 6h3a3 3 0 0 1-3 4M12 13.5V17M9.5 17h5v3.5h-5z"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8"/>',
    download: '<path d="M12 3.5v11M7.5 10l4.5 4.5 4.5-4.5M4.5 19.5h15"/>',
    upload: '<path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M4.5 19.5h15"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    bolt: '<path d="M13.6 2 4.6 13.4h6.3L9.6 22l9.8-12h-6.4z"/>',
  };
  const TAB_SVG = {
    build: '<path d="M3 20.5V10.5l5 3v-3l5 3v-3l5 3V4.5h3v16z"/><path d="M2 20.5h20M15 16.5h1.5M10 16.5h1.5M5 16.5h1.5"/>',
    research: '<circle cx="12" cy="12" r="1.7"/><ellipse cx="12" cy="12" rx="9.5" ry="3.7"/><ellipse cx="12" cy="12" rx="9.5" ry="3.7" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="9.5" ry="3.7" transform="rotate(-60 12 12)"/>',
    solar: UI_SVG.rocket,
    helios: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3 7 7M17 17l1.7 1.7M5.3 18.7 7 17M17 7l1.7-1.7"/>',
    monuments: '<path d="M3.5 20.5h17M5.5 20.5v-8.5M9.8 20.5v-8.5M14.2 20.5v-8.5M18.5 20.5v-8.5M3 11.5h18L12 4.5z"/><circle cx="12" cy="8.8" r=".9"/>',
    interstellar: '<circle cx="12" cy="12" r="2.2"/><path d="M12 3a9 9 0 0 1 9 9M12 21a9 9 0 0 1-9-9M21 12a5 5 0 0 1-5 5M3 12a5 5 0 0 1 5-5"/><path d="M18.5 4.5l.01 0M5 19.5l.01 0"/>',
    stargaze: '<path d="M12 3l1.7 5.6L19.5 10l-5.8 1.6L12 17.5l-1.7-5.9L4.5 10l5.8-1.4z"/><path d="M18.5 15.5l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7zM5.5 15.5l.5 1.4 1.4.5-1.4.5-.5 1.4-.5-1.4-1.4-.5 1.4-.5z"/>',
    achievements: UI_SVG.trophy,
    stats: '<path d="M3.5 20.5h17M6.5 17v-5M11 17V6.5M15.5 17v-8M20 17v-3"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2.8l1.7 2.4 2.9-.6.6 2.9 2.4 1.7-1.5 2.8 1.5 2.8-2.4 1.7-.6 2.9-2.9-.6L12 21.2l-1.7-2.4-2.9.6-.6-2.9-2.4-1.7L5.9 12 4.4 9.2l2.4-1.7.6-2.9 2.9.6z"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .9-1 1.7v.6M12 17v.3"/>',
    resources: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 12.5l9 5 9-5M3 16.5l9 5 9-5"/>',
    generic: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12h8M12 8v8"/>',
  };
  const LOGO = '<svg class="logo" viewBox="0 0 32 32" aria-hidden="true"><polygon points="16,4 26.4,10 26.4,22 16,28 5.6,22 5.6,10" fill="#2f6fd0"/><polygon points="16,4 26.4,10 16,16" fill="#4a8ae6"/><polygon points="5.6,10 16,4 16,16" fill="#3a7ee0"/><polygon points="5.6,10 16,16 5.6,22" fill="#3ddc4a"/><polygon points="26.4,10 26.4,22 16,16" fill="#6ee86a"/><polygon points="16,16 26.4,22 16,28" fill="#2a5fb8"/><polygon points="5.6,22 16,16 16,28" fill="#2fbf45"/><path d="M2.5 21c4 3 23-3.5 27-9" stroke="#ffcf4a" stroke-width="1.7" fill="none" stroke-linecap="round"/></svg>';
  const sv = (inner, cls = 's') => `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${inner}</svg>`;
  const uIco = (k) => sv(UI_SVG[k] || UI_SVG.spark, 's');
  const tIco = (k) => sv(TAB_SVG[k] || TAB_SVG.generic, 's');
  const rIco = (r) => {
    const info = RES_INFO[r];
    if (!info) return '<span class="of-dot"></span>';
    return `<svg class="ico f of-ri" viewBox="0 0 24 24" style="color:${info.color}" aria-hidden="true">${RES_SVG[r] || '<circle cx="12" cy="12" r="7"/>'}</svg>`;
  };
  UI.resIcon = rIco;   // every part's cost chips now use the real SVG icons
  const TIER_COL = ['#c3cede', '#ffd84a', '#4ae8ff', '#ff5cf0', '#ffc23d'];
  const BODY_COL = { earth: '#3f9bf0', moon: '#cfd3dc', mercury: '#b5a48e', venus: '#e8c27a', mars: '#e0603d', asteroids: '#a39482',
    station: '#9d86ff', jupiter: '#e5b98a', saturn: '#f0d79a', uranus: '#9fe8ef', neptune: '#4c7bff', pluto: '#e6d2c0',
    kuiper: '#9fd0ff', helios: '#ffcf4a', sun: '#ffb030', system: '#66e3ff', galaxy: '#b48cff' };
  const BODY_NAME = { earth: 'Earth', sun: 'The Sun', system: 'Solar System', galaxy: 'Galaxy' };

  // ------------------------------------------------------------ DOM helpers (write only on change)
  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  function el(tag, className, html) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (html != null) n.innerHTML = html;
    return n;
  }
  function txt(n, s) { s = String(s); if (n && n._t !== s) { n._t = s; n.textContent = s; } }
  function htm(n, s) { if (n && n._h !== s) { n._h = s; n.innerHTML = s; } }
  function tog(n, c, on) { on = !!on; const k = '_c_' + c; if (n && n[k] !== on) { n[k] = on; n.classList.toggle(c, on); } }
  function bar(n, f) {
    f = clamp(isFinite(f) ? f : 0, 0, 1);
    if (n && (n._f === undefined || Math.abs(n._f - f) > 0.0015)) { n._f = f; n.style.transform = `scaleX(${f.toFixed(4)})`; }
  }
  function retrigger(n, c, ms = 500) {
    if (!n) return;
    n.classList.remove(c);
    void n.offsetWidth;
    n.classList.add(c);
    clearTimeout(n['_rt_' + c]);
    n['_rt_' + c] = setTimeout(() => n.classList.remove(c), ms);
  }
  function safe(fn, label) { try { return fn(); } catch (e) { console.error('[HUD' + (label ? ':' + label : '') + ']', e); return undefined; } }

  // ------------------------------------------------------------ perf: quality level + on-screen tracking (invisible optimisations)
  /** active quality level: World.quality.level (auto picks it from fps) or the explicit setting */
  const qLevel = () => {
    const q = typeof World !== 'undefined' && World.quality;
    if (q && (q.level === 'high' || q.level === 'medium' || q.level === 'low')) return q.level;
    const s = Settings.get('quality');
    return s === 'medium' || s === 'low' ? s : 'high';
  };
  // refresh periods in seconds per level: [numbers (resources/top bar), open tab, structure (rail/badges)]
  const RATES = { high: [0.1, 0.125, 0.25], medium: [0.125, 0.125, 0.3], low: [0.2, 0.2, 0.4] };
  const perf = { cards: 0, skipped: 0, rows: 0, rowsSkipped: 0 };
  /** IntersectionObserver wrapper: node._vis = false while the node is off-screen (unknown = treat as visible);
   *  node._onVis() runs when it comes back near the viewport, so it is fresh before the player sees it. */
  function makeWatcher(rootFn, margin) {
    let io = null, gen = 1;
    const nodes = new Set();
    const cb = (entries) => {
      for (const e of entries) {
        const t = e.target, was = t._vis;
        t._vis = e.isIntersecting;
        if (e.isIntersecting && was === false && t._onVis) safe(t._onVis, 'onVis');
      }
    };
    return {
      watch(node, onVis) {
        if (!node || typeof IntersectionObserver === 'undefined') return;
        if (!io) { const root = rootFn(); if (!root) return; io = new IntersectionObserver(cb, { root, rootMargin: margin }); }
        if (nodes.size > 1500) this.reset();
        node._vis = undefined; node._onVis = onVis || null; node._wg = gen;
        nodes.add(node);
        io.observe(node);
      },
      watched: (node) => node._wg === gen,
      reset() { if (io) io.disconnect(); gen++; nodes.clear(); },
      /** big scroll jumps (scrollbar drag, PageDown, Home/End) can outrun the async observer: refresh what is in view
       *  right now, inside the scroll event, so nothing stale is ever painted (layout is clean here: reads are cheap) */
      catchUp() {
        const root = rootFn();
        if (!root || !nodes.size) return;
        const r = root.getBoundingClientRect();
        for (const n of nodes) {
          if (n._vis !== false || !n.isConnected) continue;
          const b = n.getBoundingClientRect();
          if (b.bottom > r.top - 60 && b.top < r.bottom + 60) { n._vis = true; if (n._onVis) safe(n._onVis, 'catchUp'); }
        }
      },
    };
  }
  const drWatch = makeWatcher(() => $.drBody, '360px 0px');
  const resWatch = makeWatcher(() => $.resList, '120px 0px');
  const onScreen = (node) => node._vis !== false;
  /** visibility-aware UI.refreshAll for other parts' tabs: cost rows far off-screen are refreshed when scrolled near */
  function refreshCosts(holder) {
    const list = holder.querySelectorAll('[data-of-cost]');
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!drWatch.watched(c)) { drWatch.watch(c, () => UI.refreshCost(c)); UI.refreshCost(c); }
      else if (c._vis !== false) UI.refreshCost(c);
    }
  }
  const MOBILE = matchMedia('(max-width: 760px)');
  const HOVER = matchMedia('(hover: hover)');
  const SPEED = clamp(parseFloat(QS.get('speed') || '1') || 1, 0.1, 200);
  const etaText = (s) => (!isFinite(s) ? '' : s < 1 ? 'now' : fmtTime(s));
  const resName = (r) => (RES_INFO[r] ? RES_INFO[r].name : r);
  const bodyName = (b) => BODY_NAME[b] || (PLACES[b] ? PLACES[b].name : b);
  const notify = () => Settings.get('notifications') !== false;
  /** min(have/need) over a cost: 0..1 progress towards affording it */
  function costProgress(cost) { let p = 1; for (const r in cost) if (cost[r] > 0) p = Math.min(p, (G.res[r] || 0) / cost[r]); return p; }
  function costSig(cost) { let s = ''; for (const r in cost) s += r + cost[r] + ';'; return s; }

  // ------------------------------------------------------------ tab registry
  const tabs = [];
  const tabById = {};
  let cur = null, drawerOpen = false;
  /** HUD.registerTab({id, label, icon, order, visible(), badge?(), build(root), update?(root, dt), onShow?(root), onHide?()}) */
  function registerTab(t) {
    if (!t || !t.id) return;
    const old = tabById[t.id];
    if (old) tabs.splice(tabs.indexOf(old), 1);
    tabById[t.id] = t;
    tabs.push(t);
    tabs.sort((a, b) => (a.order ?? 500) - (b.order ?? 500));
    railKey = '';
    if (cur && cur.id === t.id && drawerOpen) { cur = t; refreshTab(t.id); }
  }
  const tabVisible = (t) => (t.visible ? !!safe(() => t.visible(), 'visible:' + t.id) : true);
  const tabIcon = (t) => (TAB_SVG[t.id] ? tIco(t.id) : typeof t.icon === 'string' && t.icon.trim().startsWith('<') ? (t.icon.includes('<svg') ? t.icon.replace('<svg', '<svg class="ico s"') : sv(t.icon)) : tIco(t.icon));
  const RAIL_SHORT = { research: 'Tech', solar: 'Launch', monuments: 'Relics', interstellar: 'Stars', stargaze: 'Ascend', achievements: 'Awards', settings: 'Config' };

  // ------------------------------------------------------------ state
  let hudRoot = null, popLayer = null, spopLayer = null;
  const $ = {};
  let railKey = '', resKey = '', primed = false, acc = 0, accTab = 0, accStruct = 0, firstLoad = true;
  let activeView = 'earth';
  let qty = prefs.qty === 10 || prefs.qty === 'max' ? prefs.qty : 1;
  const newB = new Set();         // building ids unlocked this session (NEW badge)
  const newTabs = new Set();      // tab ids unlocked this session
  const tabDot = new Set();       // tabs with fresh content
  const newRes = new Set();       // resources revealed this session
  let resRows = {};
  const toasts = [];

  // ------------------------------------------------------------ shell
  function buildShell() {
    hudRoot = document.getElementById('hud');
    popLayer = document.getElementById('popups');
    hudRoot.innerHTML = `
      <header id="topbar">
        <div class="brand glass" data-tip="brand" data-tip-side="below">${LOGO}<div class="brand-txt"><b id="coName"></b><span id="coSub"></span></div></div>
        <div class="objective glass" id="objective">
          <div class="obj-head"><span class="kicker">${uIco('flag')}Objective</span><span class="obj-step" id="objStep"></span></div>
          <div class="obj-text" id="objText"></div>
          <div class="obj-bar"><span id="objBar"></span></div>
        </div>
        <div class="controls glass">
          <span class="fps-pill" id="fpsPill" hidden title="Frames per second (Settings > Graphics)"><b>--</b>FPS<i></i></span>
          <div class="viewsel" id="viewSel">
            <button class="vbtn" data-h="views" id="viewBtn" title="Camera view (G = galaxy)"><i class="vdot" id="viewDot"></i><span id="viewName">Earth</span>${uIco('chevron')}</button>
            <div class="vmenu glass" id="viewMenu" hidden></div>
          </div>
          <span class="sep"></span>
          <button class="ibtn" data-h="mute" id="muteBtn" title="Sound on/off (M)"></button>
          <button class="ibtn" data-h="spin" id="spinBtn" title="Planet spin on/off">${uIco('spin')}</button>
          <button class="ibtn" data-h="save" id="saveBtn" title="Save now">${uIco('save')}<span class="saved-flash">Saved</span></button>
        </div>
      </header>
      <aside id="resources" class="glass">
        <div class="panel-head"><span class="kicker">${tIco('resources')}Resources</span><span class="panel-sub" id="resSub"></span></div>
        <div class="res-scroll" id="resList"></div>
        <div class="brownout" id="brownout" hidden>${rIco('energy')}<span></span></div>
      </aside>
      <nav id="rail" class="glass" aria-label="Panels"></nav>
      <section id="drawer" class="glass" aria-live="polite">
        <div class="dr-head">
          <div class="dr-ico" id="drIco"></div>
          <div class="dr-title"><b id="drTitle"></b><span id="drSub"></span></div>
          <button class="ibtn" data-h="close" title="Close (Esc)">${uIco('close')}</button>
        </div>
        <div class="dr-body" id="drBody"></div>
      </section>
      <div id="toasts"></div>
      <div id="tip" class="tip" hidden></div>
      <div class="modal-wrap" id="mConfirm" hidden>
        <div class="modal glass">
          <div class="m-ico warn" id="cIco">${uIco('warn')}</div>
          <h2 id="cTitle"></h2>
          <p id="cText"></p>
          <div class="m-actions"><button class="btn" data-h="c-no" id="cNo">Cancel</button><button class="btn danger" data-h="c-yes" id="cYes">Confirm</button></div>
        </div>
      </div>
      <div class="modal-wrap" id="mVictory" hidden>
        <div class="modal glass victory">
          <div class="m-glow"></div>
          <div class="m-ico">${tIco('helios')}</div>
          <div class="kicker">Dyson Sphere complete</div>
          <h2>You caught a star.</h2>
          <p>The Sun is wrapped in your shell and every watt is yours. Ascend for Dark Matter, or keep building outward to the stars.</p>
          <div class="m-stats">
            <div><b id="vTime">0s</b><span>Time played</span></div>
            <div><b id="vBuilt">0</b><span>Machines built</span></div>
            <div><b id="vPlaces">0</b><span>Places explored</span></div>
          </div>
          <div class="m-actions"><button class="btn" data-h="v-stars" id="vStars">Stargaze</button><button class="btn primary" data-h="v-close">Keep playing</button></div>
        </div>
      </div>
      <div id="spops"></div>`;
    for (const id of ['coName', 'coSub', 'objective', 'objStep', 'objText', 'objBar', 'viewSel', 'viewBtn', 'viewDot', 'viewName', 'viewMenu',
      'muteBtn', 'spinBtn', 'saveBtn', 'resources', 'resSub', 'resList', 'brownout', 'rail', 'drawer', 'drIco', 'drTitle', 'drSub', 'drBody',
      'toasts', 'tip', 'mConfirm', 'cIco', 'cTitle', 'cText', 'cNo', 'cYes', 'mVictory', 'vStars', 'spops', 'fpsPill']) $[id] = document.getElementById(id);
    spopLayer = $.spops;
    applySettingsClasses();
  }

  // ------------------------------------------------------------ settings -> classes / theme
  const THEMES = [
    { id: 'nebula', name: 'Nebula', a: '#66e3ff', b: '#b48cff' },
    { id: 'aurora', name: 'Aurora', a: '#5cf2a0', b: '#66e3ff' },
    { id: 'ember', name: 'Ember', a: '#ff8a4a', b: '#ffcf4a' },
    { id: 'abyss', name: 'Abyss', a: '#4c8dff', b: '#3ee0ff' },
    { id: 'verdant', name: 'Verdant', a: '#9cf05c', b: '#f5e35c' },
    { id: 'solaris', name: 'Solaris', a: '#ffcf4a', b: '#ff8f5c' },
    { id: 'graphite', name: 'Graphite', a: '#e6ebf5', b: '#8d9ab4' },
    { id: 'sakura', name: 'Sakura', a: '#ff7eb8', b: '#ffc2e8' },
    { id: 'synth', name: 'Synthwave', a: '#ff4fd8', b: '#4ff0ff' },
    { id: 'frost', name: 'Frost', a: '#8fd8ff', b: '#e8f4ff' },
  ];
  Settings.THEMES = THEMES.map((t) => t.id);
  function applySettingsClasses() {
    const d = document.documentElement;
    const th = THEMES.some((t) => t.id === Settings.get('theme')) ? Settings.get('theme') : 'nebula';
    if (d.dataset.theme !== th) d.dataset.theme = th;
    tog(d, 'reduce-motion', Settings.get('reduceMotion'));
    if (!hudRoot) return;
    tog(hudRoot, 'compact', Settings.get('compact'));
    tog(hudRoot, 'no-gather', Settings.get('hideGather'));
    tog(hudRoot, 'soft-costs', !Settings.get('redCosts'));
    tog(hudRoot, 'soft-destroy', !Settings.get('redDestroy'));
    syncQuick();
    syncFps();
  }

  // ------------------------------------------------------------ optional FPS counter (Settings 'showFps')
  let fpsRaf = 0, fpsN = 0, fpsT0 = 0;
  const LEVEL_TAG = { high: 'HIGH', medium: 'MED', low: 'LOW' };
  function fpsTick(now) {
    fpsRaf = requestAnimationFrame(fpsTick);
    if (!fpsT0) { fpsT0 = now; fpsN = 0; return; }
    fpsN++;
    const span = now - fpsT0;
    if (span < 500) return;
    const fps = Math.round((fpsN * 1000) / span);
    fpsN = 0; fpsT0 = now;
    const p = $.fpsPill;
    txt(p.firstChild, fps);
    tog(p, 'warn', fps < 50 && fps >= 30);
    tog(p, 'bad', fps < 30);
    const q = World.quality;
    txt(p.lastChild, q && q.level ? (Settings.get('quality') === 'auto' ? 'AUTO ' : '') + (LEVEL_TAG[q.level] || '') : '');
  }
  function syncFps() {
    if (!$.fpsPill) return;
    const on = !!Settings.get('showFps');
    if ($.fpsPill.hidden === on) $.fpsPill.hidden = !on;
    if (on && !fpsRaf) { fpsT0 = 0; fpsRaf = requestAnimationFrame(fpsTick); }
    else if (!on && fpsRaf) { cancelAnimationFrame(fpsRaf); fpsRaf = 0; }
  }

  // ------------------------------------------------------------ resources panel
  function resStructKey() {
    let k = '';
    for (const r of RES) k += Economy.resVisible(r) ? '1' : '0';
    return k + '|' + (Economy.techLevel('storage') > 0 ? 1 : 0);
  }
  function buildResources() {
    resWatch.reset();
    $.resList.innerHTML = '';
    resRows = {};
    let n = 0;
    for (const g of RES_GROUPS) {
      const list = g.res.filter((r) => Economy.resVisible(r));
      if (!list.length) continue;
      const wrap = el('div', 'res-group' + (prefs.groups[g.id] ? ' collapsed' : ''));
      wrap.innerHTML = `<button class="rg-head" data-h="rgroup" data-g="${g.id}"><span>${esc(g.name)}</span><i class="rg-count">${list.length}</i>${uIco('chevron')}</button><div class="rg-body"></div>`;
      const body = wrap.lastChild;
      for (const r of list) { const row = makeResRow(r); row.g = g.id; resRows[r] = row; body.appendChild(row.el); n++; }
      $.resList.appendChild(wrap);
    }
    for (const r in resRows) { const row = resRows[r]; resWatch.watch(row.el, () => row.refresh()); }
    txt($.resSub, n + ' / ' + RES.length);
  }
  function makeResRow(r) {
    const info = RES_INFO[r];
    const row = el('div', 'res-row' + (newRes.has(r) ? ' enter' : ''));
    newRes.delete(r);
    row.style.setProperty('--c', info.color);
    row.dataset.tip = 'res'; row.dataset.r = r; row.dataset.tipSide = 'right';
    let act = '';
    if (info.gather) act = `<button class="gather" data-h="gather" data-r="${r}" data-deny="gather:${r}"><span class="g-verb">${esc(info.gather)}</span><span class="g-amt"></span></button>`;
    else if (info.convert) act = `<button class="gather conv" data-h="convert" data-r="${r}" data-deny="convert:${r}" data-tip="convert" data-tip-side="right"><span class="g-verb">${esc(info.convertVerb || 'Make')}</span><span class="g-amt"></span></button>`;
    else act = '<span class="gather-none"></span>';
    const silo = info.noStore ? '' : `<button class="silo" data-h="storage" data-r="${r}" data-deny="storage:${r}" data-tip="storage" data-tip-side="right" aria-label="Upgrade ${esc(info.name)} storage">${uIco('silo')}<i class="silo-lv"></i></button>`;
    row.innerHTML = `
      <div class="res-ico">${rIco(r)}</div>
      <div class="res-main">
        <div class="res-top"><span class="res-name">${esc(info.name)}</span><span class="res-amt"><b></b><i></i></span></div>
        <div class="res-sub"><div class="res-bar"><span></span></div><span class="res-rate"></span></div>
      </div>
      <div class="res-acts">${act}${silo}</div>`;
    const q = (s) => row.querySelector(s);
    const ref = { amt: q('.res-amt b'), cap: q('.res-amt i'), bar: q('.res-bar span'), rate: q('.res-rate'), gbtn: q('.gather'), gamt: q('.g-amt'), silo: q('.silo'), lv: q('.silo-lv') };
    return {
      el: row, ref,
      refresh() {
        const amt = G.res[r], cap = G.cap[r], rate = G.rate[r];
        const inf = cap === Infinity;
        txt(ref.amt, fmt(amt));
        txt(ref.cap, inf ? '' : '/ ' + fmt(cap));
        bar(ref.bar, inf ? (amt > 0 ? 1 : 0) : amt / cap);
        tog(row, 'full', !inf && amt >= cap - 1e-6 && cap > 0);
        tog(row, 'empty', amt < 1e-6 && rate < 0);
        txt(ref.rate, fmtRate(rate));
        tog(ref.rate, 'pos', rate > 0.005);
        tog(ref.rate, 'neg', rate < -0.005);
        if (ref.gamt) {
          if (info.gather) txt(ref.gamt, '+' + fmt(Economy.gatherAmount(r)));
          else { let ok = true; for (const s in info.convert) if ((G.res[s] || 0) < info.convert[s]) ok = false; txt(ref.gamt, '+' + (G.prestige.upgrades.ironGrip ? 20 : 1)); tog(ref.gbtn, 'dim', !ok); }
        }
        if (ref.silo) {
          const can = Economy.canUpgradeStorage(r);
          if (ref.silo._show !== can) { ref.silo._show = can; ref.silo.style.display = can ? '' : 'none'; }
          if (can) {
            const c = Economy.storageCost(r);
            tog(ref.silo, 'can', c && Economy.canAfford(c));
            txt(ref.lv, G.store[r] || '');
          }
        }
      },
    };
  }
  function refreshResources() {
    // skip rows the player cannot see: collapsed groups / scrolled out of the panel (IntersectionObserver)
    // and the whole list while the panel is folded away on phones; they refresh the moment they show
    const hidden = MOBILE.matches && !hudRoot.classList.contains('res-open');
    for (const r in resRows) {
      const row = resRows[r];
      if (hidden || !onScreen(row.el)) { perf.rowsSkipped++; continue; }
      perf.rows++;
      row.refresh();
    }
    const brown = G.efficiency < 0.999 && G.use.energy > 0;
    if ($.brownout.hidden === brown) $.brownout.hidden = !brown;
    if (brown) txt($.brownout.lastChild, `Energy deficit: power users at ${Math.round(G.efficiency * 100)}%`);
  }

  // ------------------------------------------------------------ top bar
  function refreshTop() {
    txt($.coName, G.company || 'Space Foundry');
    const rank = Economy.achRank();
    const dm = G.prestige.dm;
    txt($.coSub, 'Rank ' + rank + ' · ' + Economy.achPoints() + ' pts' + (G.prestige.rebirths ? ' · ' + fmt(dm) + ' DM' : ''));
    const g = Economy.goal();
    txt($.objText, g.text);
    txt($.objStep, g.done ? 'ALL DONE' : `STEP ${g.index + 1} / ${g.total}`);
    bar($.objBar, g.done ? 1 : (g.index + g.progress) / g.total);
    tog($.objective, 'done', g.done);
    // view switcher reflects the world mode (galaxy can be entered via keyboard / other parts)
    if (World.mode === 'galaxy' && activeView !== 'galaxy') activeView = 'galaxy';
    if (World.mode !== 'galaxy' && activeView === 'galaxy') activeView = 'system';
    txt($.viewName, bodyName(activeView));
    if ($.viewDot._c !== activeView) { $.viewDot._c = activeView; $.viewDot.style.background = BODY_COL[activeView] || '#fff'; }
    if (!$.viewMenu.hidden) refreshViewMenu();
  }
  function viewOptions() {
    const out = ['earth'];
    const any = Economy.placesExplored() > 0;
    for (const p of PLACE_ORDER) if (G.places[p] === true && World.bodies && World.bodies[p]) out.push(p);
    if (any) { if (World.bodies && World.bodies.sun) out.push('sun'); out.push('system'); }
    if (Economy.interVisible('comms') || Economy.tabVisible('interstellar')) out.push('galaxy');
    return out;
  }
  function refreshViewMenu() {
    const opts = viewOptions();
    const key = opts.join(',') + '|' + activeView;
    if ($.viewMenu._k === key) return;
    $.viewMenu._k = key;
    $.viewMenu.innerHTML = opts.map((v) => `<button class="vopt${v === activeView ? ' active' : ''}" data-h="view" data-view="${v}"><i class="vdot" style="background:${BODY_COL[v] || '#fff'}"></i>${esc(bodyName(v))}${v === 'galaxy' ? '<kbd>G</kbd>' : ''}</button>`).join('');
  }
  function setView(v) {
    activeView = v;
    if (World.focus) safe(() => World.focus(v), 'focus');
    $.viewMenu.hidden = true;
    refreshTop();
  }
  function syncQuick() {
    if (!$.muteBtn) return;
    htm($.muteBtn, uIco(Sfx.muted ? 'soundOff' : 'soundOn'));
    tog($.muteBtn, 'off', Sfx.muted);
    const spin = Settings.get('spin') !== false;
    tog($.spinBtn, 'on', spin);
    tog($.spinBtn, 'off', !spin);
  }

  // ------------------------------------------------------------ rail + drawer
  function buildRail() {
    const vis = tabs.filter(tabVisible);
    $.rail.innerHTML = '';
    vis.forEach((t, i) => {
      const b = el('button', 'rail-btn');
      b.dataset.h = 'tab'; b.dataset.tab = t.id;
      b.dataset.tip = 'rail'; b.dataset.tipSide = 'left';
      b.innerHTML = `<span class="r-ico">${tabIcon(t)}</span><span class="r-lbl">${esc(RAIL_SHORT[t.id] || t.label || t.id)}</span><i class="r-badge"></i><i class="r-new">NEW</i>${i < 10 ? `<kbd>${(i + 1) % 10}</kbd>` : ''}`;
      if (primed && b._wasNew !== true && newTabs.has(t.id)) b.classList.add('enter');
      $.rail.appendChild(b);
    });
    const rb = el('button', 'rail-btn rail-res');
    rb.dataset.h = 'res-toggle';
    rb.innerHTML = `<span class="r-ico">${tIco('resources')}</span><span class="r-lbl">Resources</span>`;
    $.rail.prepend(rb);
  }
  function refreshRail() {
    const vis = tabs.filter(tabVisible);
    const key = vis.map((t) => t.id).join(',');
    if (key !== railKey) { railKey = key; buildRail(); }
    for (const b of $.rail.children) {
      const id = b.dataset.tab;
      if (!id) { tog(b, 'active', hudRoot.classList.contains('res-open')); continue; }
      const t = tabById[id];
      tog(b, 'active', drawerOpen && cur && cur.id === id);
      tog(b, 'is-new', newTabs.has(id));
      tog(b, 'dot', tabDot.has(id) && !newTabs.has(id));
      let badge = t && t.badge ? safe(() => t.badge(), 'badge:' + id) : null;
      if (badge === true) badge = '!';
      const s = badge ? String(typeof badge === 'number' ? (badge > 99 ? '99+' : badge) : badge) : '';
      const bEl = b._badge || (b._badge = b.querySelector('.r-badge'));
      txt(bEl, s);
      tog(b, 'has-badge', !!s);
    }
  }
  function openTab(id, { toggle = false, keepScroll = false } = {}) {
    const t = tabById[id];
    if (!t || !tabVisible(t)) return false;
    if (toggle && drawerOpen && cur === t) { closeDrawer(); return true; }
    const wasOpen = drawerOpen;
    if (cur && cur.onHide && (cur !== t || !drawerOpen)) safe(() => cur.onHide(), 'onHide');
    const scroll = keepScroll && cur === t ? $.drBody.scrollTop : 0;
    cur = t;
    drawerOpen = true;
    newTabs.delete(id); tabDot.delete(id);
    if (!(t.icon && String(t.icon).includes('<svg'))) htm($.drIco, tabIcon(t)); else htm($.drIco, t.icon);
    txt($.drTitle, t.label || id);
    txt($.drSub, t.subtitle || TAB_SUB[id] || '');
    drWatch.reset();
    $.drBody.innerHTML = '';
    const holder = el('div', 'dr-content' + (keepScroll ? ' quiet' : ''));
    holder.dataset.tab = id;
    $.drBody.appendChild(holder);
    safe(() => t.build(holder), 'build:' + id);
    if (t.onShow) safe(() => t.onShow(holder), 'onShow:' + id);
    if (t.update) safe(() => t.update(holder, 0), 'update:' + id);
    if (!t.ownCosts) UI.refreshAll(holder);
    $.drBody.scrollTop = scroll;
    $.drawer.classList.add('open');
    tog(hudRoot, 'drawer-open', true);
    if (innerWidth <= 760) tog(hudRoot, 'res-open', false);
    if (!wasOpen) { retrigger($.drawer, 'pop', 600); Sfx.play('open'); }
    hideTip();
    refreshRail();
    return true;
  }
  function closeDrawer() {
    if (!drawerOpen) return;
    if (cur && cur.onHide) safe(() => cur.onHide(), 'onHide');
    drawerOpen = false;
    $.drawer.classList.remove('open');
    tog(hudRoot, 'drawer-open', false);
    Sfx.play('close');
    setTimeout(() => { if (!drawerOpen) $.drBody.innerHTML = ''; }, 320);
    refreshRail();
  }
  /** rebuild a tab if it is open (keeps scroll) */
  function refreshTab(id) { if (drawerOpen && cur && (!id || cur.id === id)) openTab(cur.id, { keepScroll: true }); }
  function updateOpenTab(dt) {
    if (!drawerOpen || !cur) return;
    const holder = $.drBody.firstChild;
    if (!holder) return;
    if (!tabVisible(cur)) { closeDrawer(); return; }
    if (cur.update) safe(() => cur.update(holder, dt), 'update:' + cur.id);
    if (!cur.ownCosts) refreshCosts(holder);   // own tabs refresh their (on-screen) cost chips themselves
  }
  const TAB_SUB = {
    build: 'Machines, power and industry', research: 'Spend Science on new technology', solar: 'Rockets and destinations',
    helios: 'Plasma, matter synthesis and Dyson', monuments: 'Relic Station floors', interstellar: 'Comms, starship, fleet and stars',
    stargaze: 'Dark Matter and Ascension', achievements: 'Brackets, tiers and rank', stats: 'This run and all time',
    settings: 'Look, sound, saves', help: 'Guide and FAQ',
  };

  // ------------------------------------------------------------ rich tooltips (one shared element)
  let tipTarget = null;
  const TIPS = {
    res(t) {
      const r = t.dataset.r, info = RES_INFO[r];
      if (!info) return '';
      const cap = G.cap[r], amt = G.res[r], rate = G.rate[r];
      let when = '';
      if (cap === Infinity) when = '';
      else if (amt >= cap - 1e-6 && cap > 0) when = '<span class="tip-ok">Storage full</span>';
      else if (rate > 0.005) when = 'Full in <b>' + fmtTime(Economy.timeToFull(r)) + '</b>';
      else if (rate < -0.005) when = '<span class="tip-bad">Empty in <b>' + fmtTime(amt / -rate) + '</b></span>';
      else when = 'Not changing';
      let extra = '';
      if (r === 'energy') extra = `<div class="tip-row"><span>Grid efficiency</span><b>${Math.round(G.efficiency * 100)}%</b></div>`;
      if (info.convert) extra += `<div class="tip-row"><span>${esc(info.convertVerb || 'Make')} 1 from</span><b>${Object.keys(info.convert).map((s) => fmt(info.convert[s]) + ' ' + resName(s)).join(', ')}</b></div>`;
      return `<div class="tip-h" style="color:${info.color}">${rIco(r)}${esc(info.name)}</div>
        <div class="tip-row"><span>Stored</span><b>${fmt(amt)}${cap === Infinity ? '' : ' / ' + fmt(cap)}</b></div>
        <div class="tip-row"><span>Produced</span><b class="tip-ok">+${fmt(G.prod[r], 2)}/s</b></div>
        <div class="tip-row"><span>Consumed</span><b class="tip-bad">-${fmt(G.use[r], 2)}/s</b></div>
        ${info.noStore ? '' : `<div class="tip-row"><span>Storage level</span><b>${G.store[r] || 0}</b></div>`}${extra}
        ${when ? `<div class="tip-foot">${when}</div>` : ''}`;
    },
    storage(t) {
      const r = t.dataset.r;
      const c = Economy.storageCost(r);
      if (!c) return '';
      const cap = G.cap[r];
      const node = el('div', '', `<div class="tip-h">${uIco('silo')}Expand ${esc(resName(r))} storage</div>
        <div class="tip-row"><span>Level</span><b>${G.store[r] || 0} → ${(G.store[r] || 0) + 1}</b></div>
        <div class="tip-row"><span>Capacity</span><b>${fmt(cap)} → ${fmt(cap * 2)}</b></div>`);
      node.appendChild(UI.cost(c));
      const t2 = Economy.timeToAfford(c);
      node.appendChild(el('div', 'tip-foot', Economy.canAfford(c) ? '<span class="tip-ok">Click to upgrade</span>' : Economy.overCap(c).length ? '<span class="tip-bad">Needs more storage first</span>' : isFinite(t2) ? 'Affordable in <b>' + fmtTime(t2) + '</b>' : 'Not affordable yet'));
      return node;
    },
    convert(t) {
      const r = t.dataset.r, info = RES_INFO[r];
      const n = G.prestige.upgrades.ironGrip ? 20 : 1;
      const cost = {}; for (const s in info.convert) cost[s] = info.convert[s] * n;
      const node = el('div', '', `<div class="tip-h">${rIco(r)}${esc(info.convertVerb || 'Make')} ${n} ${esc(info.name)}</div>`);
      node.appendChild(UI.cost(cost));
      return node;
    },
    rail(t) {
      const tab = tabById[t.dataset.tab];
      if (!tab) return '';
      const i = [...$.rail.querySelectorAll('[data-tab]')].indexOf(t);
      return `<div class="tip-h">${esc(tab.label || tab.id)}${i >= 0 && i < 10 ? `<kbd>${(i + 1) % 10}</kbd>` : ''}</div><div class="tip-sub">${esc(tab.subtitle || TAB_SUB[tab.id] || '')}</div>`;
    },
    brand() {
      const r = Economy.achRank(), p = Economy.achPoints();
      return `<div class="tip-h">${esc(G.company)}</div><div class="tip-row"><span>Achievement rank</span><b>${r}</b></div><div class="tip-row"><span>Points</span><b>${p}</b></div>
        <div class="tip-row"><span>Played (this run)</span><b>${fmtTime(G.stats.playTime)}</b></div>${G.prestige.rebirths ? `<div class="tip-row"><span>Ascensions</span><b>${G.prestige.rebirths}</b></div>` : ''}`;
    },
    text(t) { return `<div class="tip-sub">${esc(t.dataset.tipText || '')}</div>`; },
  };
  function showTip(t) {
    tipTarget = t;
    fillTip();
    if (!tipTarget) return;
    $.tip.hidden = false;
    placeTip();
  }
  function fillTip() {
    const fn = TIPS[tipTarget.dataset.tip];
    const c = fn ? safe(() => fn(tipTarget), 'tip') : '';
    if (!c) { hideTip(); return; }
    if (typeof c === 'string') { if ($.tip._h !== c) { $.tip._h = c; $.tip.innerHTML = c; } }
    else { $.tip._h = null; $.tip.innerHTML = ''; $.tip.appendChild(c); }
  }
  function placeTip() {
    if (!tipTarget || !tipTarget.isConnected) { hideTip(); return; }
    const r = tipTarget.getBoundingClientRect();
    const tw = $.tip.offsetWidth, th = $.tip.offsetHeight;
    const side = tipTarget.dataset.tipSide || 'below';
    let x, y;
    if (side === 'right') { x = r.right + 10; y = r.top + r.height / 2 - th / 2; }
    else if (side === 'left') { x = r.left - tw - 10; y = r.top + r.height / 2 - th / 2; }
    else { x = r.left + r.width / 2 - tw / 2; y = r.bottom + 8; }
    x = clamp(x, 6, innerWidth - tw - 6);
    y = clamp(y, 6, innerHeight - th - 6);
    $.tip.style.transform = `translate(${x.toFixed(0)}px,${y.toFixed(0)}px)`;
  }
  function hideTip() { tipTarget = null; if ($.tip && !$.tip.hidden) $.tip.hidden = true; }

  // ------------------------------------------------------------ toasts
  const TOAST_KIND = {
    info: { icon: 'spark', label: 'Info', color: '#cfd8ea' },
    warn: { icon: 'warn', label: 'Heads up', color: '#ffab3d' },
    error: { icon: 'warn', label: 'Error', color: '#ff5f73' },
    success: { icon: 'check', label: 'Done', color: '#5cf2a0' },
    unlock: { icon: 'spark', label: 'Unlocked', color: '#66e3ff' },
    goal: { icon: 'flag', label: 'Objective complete', color: '#5cf2a0' },
    research: { icon: null, tab: 'research', label: 'Research complete', color: '#b49cff' },
    launch: { icon: 'rocket', label: 'Liftoff', color: '#ff8a5c' },
    arrive: { icon: 'planet', label: 'Touchdown', color: '#e8edf8' },
    monument: { icon: null, tab: 'monuments', label: 'Relic Station', color: '#9d86ff' },
    dyson: { icon: null, tab: 'helios', label: 'Megastructure', color: '#ffcf4a' },
    offline: { icon: 'clock', label: 'Welcome back', color: '#7fb5ff' },
    victory: { icon: 'trophy', label: 'Victory', color: '#ffcf4a' },
    achievement: { icon: 'trophy', label: 'Achievement', color: '#ffcf4a' },
    rank: { icon: 'star', label: 'Rank up', color: '#ffe07a' },
    save: { icon: 'save', label: 'Saved', color: '#5cf2a0' },
    ascend: { icon: null, tab: 'stargaze', label: 'Ascension', color: '#b48cff' },
  };
  /** HUD.toast(text, kind='info', {title, sub (html), icon (html), color, life, force}) */
  function toast(text, kind = 'info', o = {}) {
    if (!$.toasts) return null;
    if (!o.force && !notify() && kind !== 'error' && kind !== 'victory') return null;
    const k = TOAST_KIND[kind] || TOAST_KIND.info;
    const t = el('div', 'toast k-' + (TOAST_KIND[kind] ? kind : 'info'));
    t.style.setProperty('--c', o.color || k.color);
    const icon = o.icon || (k.icon ? uIco(k.icon) : tIco(k.tab));
    t.innerHTML = `<div class="t-ico">${icon}</div><div class="t-body"><div class="t-kicker">${esc(o.title || k.label)}</div>
      <div class="t-text">${esc(text)}</div>${o.sub ? `<div class="t-sub">${o.sub}</div>` : ''}</div><div class="t-life"><span></span></div>`;
    $.toasts.prepend(t);
    const rec = { el: t, age: 0, life: o.life || 5, bar: t.querySelector('.t-life span'), dead: false, anim: null };
    if (rec.bar.animate) rec.anim = safe(() => rec.bar.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: (rec.life * 1000) / SPEED, easing: 'linear', fill: 'forwards' }), 'toastbar') || null;
    t.addEventListener('click', () => killToast(rec));
    toasts.push(rec);
    const alive = toasts.filter((x) => !x.dead);
    if (alive.length > 4) killToast(alive[0]);
    return rec;
  }
  function killToast(rec) {
    if (rec.dead) return;
    rec.dead = true;
    rec.el.classList.add('out');
    setTimeout(() => rec.el.remove(), 380);
    const i = toasts.indexOf(rec);
    if (i >= 0) toasts.splice(i, 1);
  }
  function updateToasts(dt) {
    for (let i = toasts.length - 1; i >= 0; i--) {
      const t = toasts[i];
      t.age += dt;
      if (!t.anim) bar(t.bar, 1 - t.age / t.life);
      if (t.age >= t.life) killToast(t);
    }
  }

  // ------------------------------------------------------------ floating popups (pooled, projected every frame)
  const POP_MAX = 28;
  const pops = [], popPool = [];
  const _v = new THREE.Vector3(), _c = new THREE.Vector3(), ZERO = new THREE.Vector3();
  function makePop() { return { el: el('div', 'pop'), obj: null, offset: new THREE.Vector3(), pos: new THREE.Vector3(), hasPos: false, screen: null, age: 0, life: 1.3 }; }
  function releasePop(p, i) {
    p.el.style.opacity = '0';
    p.el.style.display = 'none';
    p.obj = null;
    pops.splice(i, 1);
    popPool.push(p);
  }
  /** HUD.popup({obj?, offset?, pos?, screen?:{x,y}, text, color, icon?(res id), life?}) */
  function popup(o = {}) {
    if (!popLayer) return null;
    if (!o.screen && World.mode === 'galaxy' && !o.galaxy) return null;
    let p;
    if (pops.length >= POP_MAX) p = pops.shift(); else p = popPool.pop() || makePop();
    p.obj = o.obj || null;
    p.offset.copy(o.offset || ZERO);
    p.hasPos = !!o.pos;
    if (o.pos) p.pos.copy(o.pos);
    p.screen = o.screen || null;
    p.age = 0;
    p.life = o.life || (p.screen ? 0.9 : 1.3);
    p.rise = p.screen ? 38 : 42;
    const layer = p.screen ? spopLayer : popLayer;
    if (p.el.parentNode !== layer) layer.appendChild(p.el);
    p.el.className = 'pop' + (p.screen ? ' pop-screen' : '');
    p.el.style.setProperty('--c', o.color || '#ffffff');
    const ic = o.icon && RES_INFO[o.icon] ? rIco(o.icon) : '';
    p.el.innerHTML = ic + '<span>' + esc(o.text == null ? '' : o.text) + '</span>';
    p.el.style.display = '';
    p.el.style.opacity = '0';
    pops.push(p);
    return p;
  }
  function updatePops(dt) {
    if (!pops.length) return;
    const cam = World.camera;
    const w = innerWidth, h = innerHeight;
    const galaxy = World.mode === 'galaxy';
    if (cam) cam.updateMatrixWorld();
    for (let i = pops.length - 1; i >= 0; i--) {
      const p = pops[i];
      p.age += dt;
      const k = p.age / p.life;
      if (k >= 1) { releasePop(p, i); continue; }
      let x, y;
      if (p.screen) { x = p.screen.x; y = p.screen.y; }
      else {
        if (galaxy || !cam || (!p.obj && !p.hasPos)) { p.el.style.opacity = '0'; continue; }
        if (p.obj) { p.obj.updateWorldMatrix(true, false); _v.copy(p.offset); p.obj.localToWorld(_v); } else _v.copy(p.pos);
        _c.copy(_v).applyMatrix4(cam.matrixWorldInverse);
        if (_c.z > -cam.near) { p.el.style.opacity = '0'; continue; }
        _v.project(cam);
        if (_v.x < -1.08 || _v.x > 1.08 || _v.y < -1.08 || _v.y > 1.08) { p.el.style.opacity = '0'; continue; }
        x = (_v.x + 1) * 0.5 * w;
        y = (1 - _v.y) * 0.5 * h;
      }
      const rise = p.rise * Ease.outCubic(k);
      const s = k < 0.16 ? lerp(0.45, 1.2, Ease.outCubic(k / 0.16)) : k < 0.3 ? lerp(1.2, 1, (k - 0.16) / 0.14) : 1;
      const op = k < 0.07 ? k / 0.07 : k > 0.62 ? 1 - (k - 0.62) / 0.38 : 1;
      p.el.style.transform = `translate3d(${x.toFixed(1)}px,${(y - rise).toFixed(1)}px,0) translate(-50%,-100%) scale(${s.toFixed(3)})`;
      p.el.style.opacity = op.toFixed(3);
    }
  }
  function popupAtEl(node, text, color, icon) {
    if (!node) return;
    const r = node.getBoundingClientRect();
    if (!r.width) return;
    popup({ screen: { x: r.left + r.width / 2 + rand(-10, 10), y: r.top + 2 }, text, color, icon, life: 0.95 });
  }

  // ------------------------------------------------------------ modals
  let confirmYes = null;
  /** HUD.confirm(text, onYes, {title, yes, no, danger=true, icon}) */
  function confirm(text, onYes, o = {}) {
    if (!$.mConfirm) { if (onYes) onYes(); return; }
    txt($.cTitle, o.title || 'Are you sure?');
    txt($.cText, text);
    txt($.cYes, o.yes || 'Confirm');
    txt($.cNo, o.no || 'Cancel');
    $.cYes.className = 'btn ' + (o.danger === false ? 'primary' : 'danger');
    htm($.cIco, o.icon || uIco(o.danger === false ? 'spark' : 'warn'));
    tog($.cIco, 'warn', o.danger !== false);
    confirmYes = onYes || null;
    $.mConfirm.hidden = false;
    retrigger($.mConfirm.firstElementChild, 'pop', 600);
    Sfx.play('open');
  }
  function closeConfirm(yes) {
    if ($.mConfirm.hidden) return;
    $.mConfirm.hidden = true;
    const fn = confirmYes; confirmYes = null;
    if (yes && fn) safe(fn, 'confirm');
  }
  function showVictory() {
    txt(document.getElementById('vTime'), fmtTime(G.stats.playTime || 0));
    txt(document.getElementById('vBuilt'), fmt(G.stats.built || 0));
    txt(document.getElementById('vPlaces'), Economy.placesExplored() + ' / ' + PLACE_ORDER.length);
    $.vStars.hidden = !(tabById.stargaze && tabVisible(tabById.stargaze));
    $.mVictory.hidden = false;
    Sfx.play('victory');
  }
  const anyModal = () => !$.mConfirm.hidden || !$.mVictory.hidden;

  // ------------------------------------------------------------ BUILD tab
  const famHasSwitch = (f) => FAMILIES[f].tiers.length > 1 && FAMILIES[f].tiers.some((id) => {
    const b = BUILDINGS[id];
    return Object.keys(b.use).some((r) => r !== 'energy') || (b.prod.energy > 0);
  });
  const BuildTab = {
    root: null, cards: [], fams: [], key: '', head: null, catBtns: {},
    visibleCats() { return BUILD_CATS.filter((c) => BUILDING_ORDER.some((id) => BUILDINGS[id].cat === c.id && Economy.isUnlocked(id))); },
    structKey() {
      let k = prefs.cat + '|' + (Economy.canDestroy() ? 1 : 0) + '|' + (Settings.get('hideCompleted') ? 1 : 0) + '|';
      for (const id of BUILDING_ORDER) if (Economy.isUnlocked(id)) k += id + ',';
      return k;
    },
    build(root) {
      this.root = root;
      this.key = '';
      const cats = this.visibleCats();
      if (!cats.some((c) => c.id === prefs.cat)) prefs.cat = cats.length ? cats[0].id : 'earth';
      const head = el('div', 'bt-head sticky');
      const catRow = el('div', 'seg cats');
      this.catBtns = {};
      for (const c of cats) {
        const b = el('button', 'cat' + (c.id === prefs.cat ? ' active' : ''), `${esc(c.name)}<i class="cat-dot"></i>`);
        b.dataset.h = 'bcat'; b.dataset.cat = c.id;
        catRow.appendChild(b);
        this.catBtns[c.id] = b;
      }
      const qrow = el('div', 'seg qty', ['1', '10', 'max'].map((q) => `<button data-h="qty" data-q="${q}" class="${String(qty) === q ? 'active' : ''}">${q === 'max' ? 'MAX' : '×' + q}</button>`).join(''));
      qrow.title = 'Buy amount (Shift-click BUY = max)';
      head.append(catRow, qrow);
      root.appendChild(head);
      this.head = head;
      this.body = el('div', 'bt-body');
      root.appendChild(this.body);
      this.sync();
    },
    sync() {
      const k = this.structKey();
      if (k === this.key) return;
      const first = !this.key;
      this.key = k;
      const cats = this.visibleCats();
      if (Object.keys(this.catBtns).length !== cats.length) { openTab('build', { keepScroll: true }); return; }
      this.render(first);
    },
    render(first) {
      this.cards = [];
      this.fams = [];
      drWatch.reset();
      this.body.innerHTML = '';
      const cat = prefs.cat;
      let k = 0;
      for (const f of FAMILY_ORDER) {
        const fam = FAMILIES[f];
        if (fam.cat !== cat) continue;
        const ids = fam.tiers.filter((id) => Economy.isUnlocked(id));
        if (!ids.length) continue;
        const multi = fam.tiers.length > 1;
        const sec = el('div', 'fam' + (prefs.fams[f] ? ' collapsed' : '') + (first ? '' : ' quiet'));
        sec.style.setProperty('--c', RES_INFO[fam.res] ? RES_INFO[fam.res].color : '#66e3ff');
        sec.style.setProperty('--i', k++);
        const sw = famHasSwitch(f) ? `<button class="tgl fam-tgl" data-h="famtoggle" data-fam="${f}" title="Switch the whole ${esc(fam.label)} family on/off"><i></i><span>ON</span></button>` : '';
        sec.innerHTML = `<div class="fam-head">
            <button class="fam-title" data-h="famcollapse" data-fam="${f}"><span class="fam-ico">${rIco(fam.res)}</span><b>${esc(fam.label)}</b>${multi ? `<span class="fam-tiers">${ids.length}/${fam.tiers.length} tiers</span>` : ''}${uIco('chevron')}</button>
            <span class="fam-owned"></span>${sw}</div><div class="fam-body"></div>`;
        const body = sec.lastChild;
        // off-screen families skip layout/paint (content-visibility) and their 8 Hz refresh (IntersectionObserver)
        sec.style.setProperty('contain-intrinsic-block-size', 'auto ' + (28 + ids.length * 127) + 'px');
        const famRef = { owned: sec.querySelector('.fam-owned'), tgl: sec.querySelector('.fam-tgl'), sec, f, ids, cards: [] };
        for (const id of ids) { const c = this.makeCard(id); body.appendChild(c.el); this.cards.push(c); famRef.cards.push(c); }
        famRef.head = () => {
          let n = 0; for (const id of famRef.ids) n += G.count[id];
          txt(famRef.owned, n ? fmt(n) + ' owned' : '');
          if (famRef.tgl) { const off = !!G.famOff[f]; tog(famRef.tgl, 'off', off); tog(famRef.sec, 'fam-off', off); txt(famRef.tgl.lastChild, off ? 'OFF' : 'ON'); }
        };
        famRef.refresh = () => {
          famRef.head();
          if (prefs.fams[f]) { perf.skipped += famRef.cards.length; return; }   // collapsed: cards are not shown
          for (const c of famRef.cards) c.refresh();
          perf.cards += famRef.cards.length;
        };
        this.fams.push(famRef);
        this.body.appendChild(sec);
        drWatch.watch(sec, famRef.refresh);
      }
      if (!this.body.children.length) this.body.appendChild(el('div', 'of-muted empty', 'Nothing to build here yet.'));
      this.update();
    },
    refreshFam(f) { const fr = this.fams.find((x) => x.f === f); if (fr) fr.refresh(); },
    makeCard(id) {
      const b = BUILDINGS[id], max = Economy.maxOf(id);
      const tc = TIER_COL[(b.tier || 1) - 1];
      const isNew = newB.has(id);
      const c = el('div', `bcard t${b.tier}` + (isNew ? ' is-new' : ''));
      c.dataset.deny = 'building:' + id;
      c.dataset.newkey = 'b:' + id;
      c.style.setProperty('--tc', tc);
      c.innerHTML = `${isNew ? '<span class="badge-new">NEW</span>' : ''}
        <div class="bc-head">
          <span class="tier-chip" title="Tier ${TIER_NAMES[b.tier - 1]}">${TIER_NAMES[b.tier - 1]}</span>
          <div class="bc-title"><b>${esc(b.name)}</b><span class="bc-desc">${esc(b.desc || '')}</span></div>
          <div class="bc-side">
            <button class="mini tgl" data-h="toggle" data-id="${id}" title="Switch these machines on/off"><i></i><span>ON</span></button>
            <button class="mini dstr" data-h="destroy" data-id="${id}" title="Destroy one (50% refund). Shift: skip confirm">${uIco('trash')}</button>
            <div class="bc-count"><b>0</b><span>owned</span></div>
          </div>
        </div>
        <div class="bc-stats"></div>
        <div class="bc-foot"><div class="bc-cost"></div>
          <button class="buy" data-h="buy" data-id="${id}"><span class="buy-fill"></span><span class="buy-label">BUY</span><span class="buy-eta"></span></button></div>`;
      const q = (s) => c.querySelector(s);
      const ref = { count: q('.bc-count b'), stats: q('.bc-stats'), costWrap: q('.bc-cost'), buy: q('.buy'), fill: q('.buy-fill'), label: q('.buy-label'), eta: q('.buy-eta'), tgl: q('.tgl'), dstr: q('.dstr') };
      const costEl = UI.cost({});
      ref.costWrap.appendChild(costEl);
      let sig = '';
      const hasIO = Object.keys(b.prod).length || Object.keys(b.use).length;
      return {
        el: c, id,
        refresh() {
          const n = G.count[id];
          txt(ref.count, fmt(n));
          tog(ref.count.parentNode, 'zero', n === 0);
          const active = Economy.isActive(id);
          tog(c, 'off', !active);
          txt(ref.tgl.lastChild, G.off[id] ? 'OFF' : 'ON');
          tog(ref.tgl, 'off', !!G.off[id]);
          if (ref.tgl._show !== (hasIO && n > 0)) { ref.tgl._show = hasIO && n > 0; ref.tgl.style.display = ref.tgl._show ? '' : 'none'; }
          const showD = Economy.canDestroy() && n > 0;
          if (ref.dstr._show !== showD) { ref.dstr._show = showD; ref.dstr.style.display = showD ? '' : 'none'; }
          // per-unit stats
          let s = '';
          if (hasIO) {
            const up = Economy.unitProd(id), uu = Economy.unitUse(id);
            s += '<span class="st-k">each</span>';
            for (const r in up) s += `<span class="st pos">+${fmt(up[r], 2)}${rIco(r)}</span>`;
            for (const r in uu) s += `<span class="st neg">-${fmt(uu[r], 2)}${rIco(r)}</span>`;
            if (n > 0 && active) {
              for (const r in up) s += `<span class="st-k">total</span><span class="st tot">+${fmt(up[r] * n, 2)}/s</span>`;
              const e = G.eff[id] ?? 1;
              if (e < 0.999) s += `<span class="st warn" title="Inputs or energy are short">${uIco('warn')}${Math.round(e * 100)}%</span>`;
            }
          } else if (b.capAdd) {
            for (const r in b.capAdd) s += `<span class="st-k">each</span><span class="st pos">+${fmt(b.capAdd[r])}${rIco(r)} storage</span>`;
          }
          htm(ref.stats, s);
          // cost for the chosen amount
          if (n >= max) {
            tog(c, 'maxed', true); tog(c, 'can', false);
            txt(ref.label, max === 1 ? 'BUILT' : 'MAXED'); txt(ref.eta, ''); bar(ref.fill, 1);
            ref.buy.disabled = true; ref.costWrap.style.visibility = 'hidden';
            return;
          }
          tog(c, 'maxed', false); ref.buy.disabled = false; ref.costWrap.style.visibility = '';
          let k = qty === 'max' ? Economy.maxAffordable(id, 250) : qty;
          k = clamp(k, 1, Math.max(1, max - n));
          const cost = k > 1 ? Economy.costOfN(id, k) : Economy.costOf(id);
          const cs = costSig(cost);
          if (cs !== sig) { sig = cs; UI.setCost(costEl, cost); } else UI.refreshCost(costEl);
          const ok = Economy.canAfford(cost);
          tog(c, 'can', ok);
          const over = Economy.overCap(cost).length > 0;
          tog(c, 'over', over);
          txt(ref.label, 'BUY' + (k > 1 ? ' ×' + k : ''));
          bar(ref.fill, ok ? 1 : costProgress(cost));
          txt(ref.eta, ok ? '' : over ? 'needs storage' : etaText(Economy.timeToAfford(cost)));
        },
      };
    },
    update() {
      this.sync();
      for (const fr of this.fams) {
        if (onScreen(fr.sec)) fr.refresh();
        else perf.skipped += fr.cards.length;
      }
      for (const id in this.catBtns) {
        let has = false;
        for (const b of newB) if (BUILDINGS[b] && BUILDINGS[b].cat === id) { has = true; break; }
        tog(this.catBtns[id], 'has-new', has);
      }
    },
  };

  // ------------------------------------------------------------ RESEARCH tab
  const ResearchTab = {
    root: null, cards: [], key: '',
    structKey() {
      let k = (Settings.get('hideCompleted') ? 1 : 0) + '|';
      for (const t of TECH_ORDER) k += (Economy.techVisible(t) ? 1 : 0) + ':' + (Economy.techLevel(t) >= Economy.techMax(t) ? 1 : 0) + ',';
      return k;
    },
    build(root) { this.root = root; this.key = ''; this.sync(); },
    sync() {
      const k = this.structKey();
      if (k === this.key) return;
      const first = !this.key;
      this.key = k;
      this.render(first);
    },
    render(first) {
      const root = this.root;
      drWatch.reset();
      root.innerHTML = '';
      this.cards = [];
      const avail = [], repeat = [], locked = [], done = [];
      for (const t of TECH_ORDER) {
        const T = TECHS[t], vis = Economy.techVisible(t), lv = Economy.techLevel(t), mx = Economy.techMax(t);
        if (!vis) locked.push(t);
        else if (T.repeat) repeat.push(t);
        else if (lv >= mx) done.push(t);
        else avail.push(t);
      }
      const sci = el('div', 'of-card sci-sum', `<div class="of-row"><span class="sci-ico">${rIco('science')}</span><div><b class="sci-amt"></b><span class="of-muted sci-rate"></span></div>
        <div class="sci-prog"><span class="of-muted">Researched</span><b>${done.length + repeat.filter((t) => Economy.techLevel(t) > 0).length} / ${TECH_ORDER.length}</b></div></div>`);
      root.appendChild(sci);
      const sAmt = sci.querySelector('.sci-amt'), sRate = sci.querySelector('.sci-rate');
      this.cards.push({ refresh() { txt(sAmt, fmt(G.res.science) + ' Science'); txt(sRate, fmtRate(G.rate.science)); } });
      const section = (title, list, mk, cls = '') => {
        if (!list.length) return;
        const s = el('div', 'of-section' + (first ? '' : ' quiet'));
        s.appendChild(el('div', 'of-h', `${esc(title)}<span class="of-badge">${list.length}</span>`));
        const grid = el('div', 'tech-grid ' + cls);
        for (const t of list) { const c = mk(t); grid.appendChild(c.el); if (c.refresh) { this.cards.push(c); drWatch.watch(c.el, () => c.refresh()); } }
        s.appendChild(grid);
        root.appendChild(s);
      };
      section('Available', avail, (t) => this.techCard(t));
      section('Repeatable', repeat, (t) => this.techCard(t));
      section('Locked', locked, (t) => this.lockedCard(t), 'locked');
      if (done.length && !Settings.get('hideCompleted')) {
        const s = el('div', 'of-section');
        s.appendChild(el('div', 'of-h', `Researched<span class="of-badge ok">${done.length}</span>`));
        s.appendChild(el('div', 'done-pills', done.map((t) => `<span class="pill" title="${esc(TECHS[t].desc)}">${uIco('check')}${esc(TECHS[t].name)}</span>`).join('')));
        root.appendChild(s);
      }
      if (!avail.length && !repeat.length && G.res.science <= 0 && !G.count.lab1) root.appendChild(el('div', 'of-muted empty', 'Build a Field Kit to start producing Science.'));
    },
    techCard(t) {
      const T = TECHS[t];
      const isNew = tabDot.has('k:' + t);
      const c = el('div', 'tcard' + (T.repeat ? ' rep' : ''));
      c.dataset.deny = 'tech:' + t;
      c.innerHTML = `<div class="tc-head"><span class="tc-ico">${tIco('research')}</span><b>${esc(T.name)}</b><span class="tc-lv"></span></div>
        <div class="tc-desc">${esc(T.desc)}</div>
        <div class="tc-foot"><div class="tc-cost"></div><button class="buy" data-h="research" data-tech="${t}"><span class="buy-fill"></span><span class="buy-label">RESEARCH</span><span class="buy-eta"></span></button></div>`;
      const q = (s) => c.querySelector(s);
      const ref = { lv: q('.tc-lv'), fill: q('.buy-fill'), eta: q('.buy-eta'), buy: q('.buy') };
      const costEl = UI.cost({});
      q('.tc-cost').appendChild(costEl);
      let sig = '';
      return {
        el: c,
        refresh() {
          const lv = Economy.techLevel(t), mx = Economy.techMax(t);
          if (T.repeat) txt(ref.lv, 'Lv ' + lv + ' / ' + (mx === Infinity ? '∞' : mx));
          const maxed = lv >= mx;
          tog(c, 'maxed', maxed);
          ref.buy.disabled = maxed;
          if (maxed) { txt(ref.eta, 'MAX'); bar(ref.fill, 1); return; }
          const cost = { science: Economy.techCost(t) };
          const cs = costSig(cost);
          if (cs !== sig) { sig = cs; UI.setCost(costEl, cost); } else UI.refreshCost(costEl);
          const ok = Economy.canAfford(cost);
          tog(c, 'can', ok);
          bar(ref.fill, ok ? 1 : costProgress(cost));
          txt(ref.eta, ok ? '' : etaText(Economy.timeToAfford(cost)));
        },
      };
    },
    lockedCard(t) {
      const T = TECHS[t];
      const reqs = [];
      for (const q of T.req) reqs.push(`<span class="req ${Economy.techLevel(q) > 0 ? 'ok' : ''}">${esc(TECHS[q].name)}</span>`);
      if (T.place) reqs.push(`<span class="req ${G.places[T.place] === true ? 'ok' : ''}">${uIco('rocket')}Explore ${esc(PLACES[T.place].name)}</span>`);
      if (T.helios) reqs.push(`<span class="req ${G.helios[T.helios] ? 'ok' : ''}">${tIco('helios')}Helios: ${esc(HELIOS[T.helios].name)}</span>`);
      const c = el('div', 'tcard lock', `<div class="tc-head"><span class="tc-ico">${uIco('lock')}</span><b>${esc(T.name)}</b><span class="tc-lv">${fmt(T.cost)} ${rIco('science')}</span></div>
        <div class="tc-desc">${esc(T.desc)}</div><div class="reqs"><span class="of-muted">Needs</span>${reqs.join('')}</div>`);
      return { el: c };
    },
    update() {
      this.sync();
      for (const c of this.cards) { if (!c.el || onScreen(c.el)) { c.refresh(); perf.cards++; } else perf.skipped++; }
    },
  };

  // ------------------------------------------------------------ ACHIEVEMENTS tab
  const ACH_KINDS = [{ id: 'all', name: 'All' }, { id: 'res', name: 'Resources' }, { id: 'build', name: 'Machines' }, { id: 'stat', name: 'Milestones' }];
  const AchTab = {
    rows: [], key: '',
    build(root) {
      this.root = root;
      this.key = '';
      const head = el('div', 'of-card ach-head');
      head.innerHTML = `<div class="rank-hex"><span>RANK</span><b></b></div>
        <div class="ach-meta"><div class="of-row"><b class="ach-pts"></b><span class="of-muted ach-next"></span></div>
        <div class="of-progress"><i></i></div><div class="of-row of-muted ach-counts"></div></div>`;
      root.appendChild(head);
      const q = (s) => head.querySelector(s);
      this.hRef = { rank: q('.rank-hex b'), pts: q('.ach-pts'), next: q('.ach-next'), prog: q('.of-progress'), counts: q('.ach-counts') };
      const f = el('div', 'seg filt', ACH_KINDS.map((k) => `<button data-h="achkind" data-k="${k.id}" class="${prefs.achKind === k.id ? 'active' : ''}">${k.name}</button>`).join(''));
      root.appendChild(f);
      this.list = el('div', 'ach-list');
      root.appendChild(this.list);
      this.sync();
    },
    sync() {
      const k = prefs.achKind + '|' + (Settings.get('hideCompleted') ? 1 : 0);
      if (k === this.key) return;
      this.key = k;
      drWatch.reset();
      this.list.innerHTML = '';
      this.rows = [];
      const hide = Settings.get('hideCompleted');
      let i = 0;
      for (const id of ACH_ORDER) {
        const a = ACHIEVEMENTS[id];
        if (prefs.achKind !== 'all' && a.kind !== prefs.achKind) continue;
        if (hide && (G.ach[id] || 0) >= a.tiers.length) continue;
        const r = el('div', 'ach-row' + (i++ < 14 ? ' in' : ''));
        r.style.setProperty('--i', Math.min(i, 14));
        const icon = a.kind === 'res' ? rIco(a.key) : a.kind === 'build' ? tIco('build') : uIco('trophy');
        r.innerHTML = `<span class="ach-ico">${icon}</span><div class="ach-main"><div class="of-row"><b>${esc(a.name)}</b><span class="ach-val"></span></div>
          <div class="ach-desc of-muted"></div><div class="of-progress"><i></i></div></div><div class="pips">${a.tiers.map(() => '<i></i>').join('')}</div>`;
        const q = (s) => r.querySelector(s);
        const row = { id, a, el: r, val: q('.ach-val'), desc: q('.ach-desc'), prog: q('.of-progress'), pips: [...r.querySelectorAll('.pips i')] };
        this.rows.push(row);
        this.list.appendChild(r);
        drWatch.watch(r, () => this.refreshRow(row));
      }
      if (!this.rows.length) this.list.appendChild(el('div', 'of-muted empty', 'Every bracket here is complete.'));
    },
    update() {
      this.sync();
      const pts = Economy.achPoints(), rank = Economy.achRank();
      txt(this.hRef.rank, rank);
      txt(this.hRef.pts, pts + ' points');
      const into = pts % ACH_POINTS_PER_RANK;
      txt(this.hRef.next, (ACH_POINTS_PER_RANK - into) + ' to rank ' + (rank + 1));
      UI.setProgress(this.hRef.prog, into / ACH_POINTS_PER_RANK);
      let started = 0, full = 0;
      for (const id of ACH_ORDER) { const t = G.ach[id] || 0; if (t) started++; if (t >= ACHIEVEMENTS[id].tiers.length) full++; }
      txt(this.hRef.counts, `${started} of ${ACH_ORDER.length} brackets started · ${full} complete`);
      for (const row of this.rows) {
        if (onScreen(row.el)) { this.refreshRow(row); perf.cards++; } else perf.skipped++;
      }
    },
    refreshRow(row) {
      const a = row.a, t = G.ach[row.id] || 0, v = Economy.achValue(a);
      const next = a.tiers[t];
      txt(row.val, next === undefined ? 'COMPLETE' : fmt(v) + ' / ' + fmt(next));
      txt(row.desc, a.desc + (next === undefined ? '' : ` · tier ${TIER_NAMES[t]} at ${fmt(next)}`));
      const prev = t ? a.tiers[t - 1] : 0;
      const f = next === undefined ? 1 : (v - prev) / Math.max(1e-9, next - prev);
      if (row._pf === undefined || Math.abs(row._pf - f) > 0.0005) { row._pf = f; UI.setProgress(row.prog, f); }
      tog(row.el, 'done', next === undefined);
      row.pips.forEach((p, i) => tog(p, 'on', i < t));
    },
  };

  // ------------------------------------------------------------ STATS tab
  const STAT_ROWS = [
    ['playTime', 'Play time', fmtTime], ['built', 'Machines built'], ['destroyed', 'Machines destroyed'], ['clicks', 'Manual clicks'],
    ['handMined', 'Gathered by hand'], ['research', 'Research levels'], ['explored', 'Destinations explored'],
    ['monumentsBuilt', 'Monuments built'], ['monumentsActivated', 'Monuments activated'], ['emc', 'Matter syntheses'],
    ['segments', 'Dyson segments'], ['rings', 'Dyson Rings'], ['swarms', 'Dyson Swarms'], ['spheres', 'Dyson Spheres'],
    ['ships', 'Warships built'], ['shipsLost', 'Warships lost'], ['spyOk', 'Spy missions won'], ['spyFail', 'Spy missions lost'],
    ['invasions', 'Invasions won'], ['absorptions', 'Peaceful absorptions'],
  ];
  const StatsTab = {
    build(root) {
      this.cells = [];
      const top = el('div', 'stat-tiles');
      const tile = (label, fn, col) => {
        const t = el('div', 'stat-tile', `<b></b><span>${esc(label)}</span>`);
        if (col) t.style.setProperty('--c', col);
        top.appendChild(t);
        this.cells.push(() => txt(t.firstChild, fn()));
      };
      tile('Places explored', () => Economy.placesExplored() + ' / ' + PLACE_ORDER.length, '#66e3ff');
      tile('Monuments active', () => Economy.monumentsActive() + ' / ' + MONUMENT_ORDER.length, '#9d86ff');
      tile('Stars owned', () => String(Economy.starsOwned()), '#ffcf4a');
      tile('Ascensions', () => String(G.prestige.rebirths), '#b48cff');
      tile('Dark Matter', () => fmt(G.prestige.dm) + ' / ' + fmt(G.prestige.dmTotal), '#ff7ef0');
      tile('Achievement points', () => String(Economy.achPoints()), '#5cf2a0');
      root.appendChild(top);
      // machines by tier
      const tiers = el('div', 'of-card tier-card', '<div class="of-h">Machines by tier</div><div class="tier-bars"></div>');
      const tb = tiers.querySelector('.tier-bars');
      const tierEls = TIER_NAMES.map((n, i) => {
        const r = el('div', 'tier-bar', `<span class="tier-chip" style="--tc:${TIER_COL[i]}">${n}</span><div class="of-progress"><i style="background:${TIER_COL[i]}"></i></div><b></b>`);
        tb.appendChild(r);
        return { prog: r.querySelector('.of-progress'), b: r.querySelector('b') };
      });
      root.appendChild(tiers);
      this.cells.push(() => {
        const cnt = [0, 0, 0, 0, 0];
        for (const id of BUILDING_ORDER) cnt[(BUILDINGS[id].tier || 1) - 1] += G.count[id] || 0;
        const mx = Math.max(1, ...cnt);
        cnt.forEach((n, i) => { UI.setProgress(tierEls[i].prog, n / mx); txt(tierEls[i].b, fmt(n)); });
      });
      // run vs lifetime
      const tbl = el('div', 'of-card stat-table', '<div class="st-row st-hd"><span></span><b>This run</b><b>All time</b></div>');
      for (const [k, label, f] of STAT_ROWS) {
        const r = el('div', 'st-row', `<span>${esc(label)}</span><b></b><b></b>`);
        const a = r.children[1], b = r.children[2];
        const fm = f || ((v) => fmt(v));
        this.cells.push(() => { txt(a, fm(G.stats[k] || 0)); txt(b, fm(G.life[k] || 0)); });
        tbl.appendChild(r);
      }
      root.appendChild(el('div', 'of-h', 'Run vs lifetime'));
      root.appendChild(tbl);
      // produced per resource
      const prod = el('div', 'of-card stat-table', '<div class="st-row st-hd"><span>Resource</span><b>This run</b><b>All time</b></div>');
      for (const r of RES) {
        const row = el('div', 'st-row', `<span>${rIco(r)}${esc(resName(r))}</span><b></b><b></b>`);
        const a = row.children[1], b = row.children[2];
        this.cells.push(() => { const vis = Economy.resVisible(r) || G.life.produced[r] > 0; if (row._v !== vis) { row._v = vis; row.style.display = vis ? '' : 'none'; } if (vis) { txt(a, fmt(G.stats.produced[r] || 0)); txt(b, fmt(G.life.produced[r] || 0)); } });
        prod.appendChild(row);
      }
      root.appendChild(el('div', 'of-h', 'Resources produced'));
      root.appendChild(prod);
    },
    update() { for (const f of this.cells) f(); },
  };

  // ------------------------------------------------------------ SETTINGS tab
  const SettingsTab = {
    build(root) {
      const sec = (title, ...kids) => { const s = el('div', 'of-card set-sec'); s.appendChild(el('div', 'of-h', esc(title))); kids.forEach((k) => s.appendChild(k)); root.appendChild(s); return s; };
      const line = (label, ctl, note) => UI.h('div.set-line', UI.h('div.set-lbl', label, note ? UI.h('span.of-muted', note) : null), ctl);
      const toggle = (key, label, note, after) => {
        const b = el('button', 'switch' + (Settings.get(key) ? ' on' : ''), '<i></i>');
        b.type = 'button';
        b.addEventListener('click', () => { Settings.set(key, !Settings.get(key)); b.classList.toggle('on', !!Settings.get(key)); Sfx.play('toggle', Settings.get(key)); if (after) after(); });
        return line(label, b, note);
      };
      const segm = (key, opts) => {
        const s = el('div', 'seg');
        for (const [v, l] of opts) {
          const b = el('button', Settings.get(key) === v ? 'active' : '', esc(l));
          b.type = 'button';
          b.addEventListener('click', () => { Settings.set(key, v); s.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b)); Sfx.play('click'); });
          s.appendChild(b);
        }
        return s;
      };
      // company
      const inp = UI.h('input.of-input', { type: 'text', maxlength: 40, value: G.company, 'aria-label': 'Company name' });
      const saveName = () => { Economy.setCompany(inp.value); inp.value = G.company; toast('Now trading as ' + G.company, 'success', { title: 'Company renamed', force: true }); };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveName(); e.stopPropagation(); });
      sec('Company', line('Company name', UI.h('div.of-row', inp, UI.btn('Rename', saveName, 'primary small'))));
      // display
      const n = 1234567.89;
      const notation = segm('notation', [['short', 'Short'], ['sci', 'Sci'], ['eng', 'Eng'], ['full', 'Full'], ['words', 'Words']]);
      const sample = el('span', 'of-tag num');
      const upd = () => txt(sample, fmt(n));
      notation.addEventListener('click', upd); upd();
      const themes = el('div', 'themes');
      for (const t of THEMES) {
        const b = el('button', 'theme' + (Settings.get('theme') === t.id ? ' active' : ''), `<i style="background:linear-gradient(135deg,${t.a},${t.b})"></i><span>${esc(t.name)}</span>`);
        b.type = 'button';
        b.addEventListener('click', () => { Settings.set('theme', t.id); themes.querySelectorAll('.theme').forEach((x) => x.classList.toggle('active', x === b)); Sfx.play('click'); });
        themes.appendChild(b);
      }
      sec('Display', line('Number notation', UI.h('div.of-row', notation, sample)), UI.h('div.set-lbl', 'Theme'), themes,
        toggle('compact', 'Compact resources panel', 'one line per resource'),
        toggle('hideGather', 'Hide gather buttons'),
        toggle('redCosts', 'Red unaffordable costs'),
        toggle('redDestroy', 'Red destroy buttons'),
        toggle('hideCompleted', 'Hide completed', 'research and achievements'),
        toggle('notifications', 'Notifications', 'toasts for unlocks and events'),
        toggle('reduceMotion', 'Reduce motion'));
      // graphics & sound
      const vol = UI.h('input.of-range', { type: 'range', min: 0, max: 1, step: 0.05, value: Settings.get('volume') });
      vol.addEventListener('input', () => Settings.set('volume', +vol.value));
      vol.addEventListener('change', () => Sfx.play('buy', 3));
      // performance preset: World reads Settings 'quality' (auto | high | medium | low) and reports World.quality
      const quality = segm('quality', [['auto', 'Auto'], ['high', 'High'], ['medium', 'Medium'], ['low', 'Low']]);
      quality.classList.add('q-seg');
      this.qAuto = el('span', 'of-tag num q-auto');
      quality.addEventListener('click', () => this.update());
      const qNote = el('div', 'set-note of-muted', 'High = full detail. Medium and Low keep every model and effect, but render some internal effects at lower resolution and update hidden things less often, for slower PCs and school laptops. Auto picks for you.');
      sec('Graphics & sound', line('Quality', UI.h('div.of-row.q-row', quality, this.qAuto)), qNote,
        toggle('showFps', 'FPS counter', 'small readout in the top bar'),
        toggle('bloom', 'Bloom glow'), toggle('shadows', 'Shadows'), toggle('spin', 'Earth spin'),
        toggle('sfx', 'Sound effects', null, () => syncQuick()), line('Volume', vol));
      this.update();
      // saves
      const auto = segm('autosave', [[30, '30s'], [120, '2m'], [600, '10m'], [0, 'Off']]);
      const ta = UI.h('textarea.of-input.save-box', { rows: 3, spellcheck: 'false', placeholder: 'Export creates a save code here. Paste a code to import it.' });
      ta.addEventListener('keydown', (e) => e.stopPropagation());
      const file = UI.h('input', { type: 'file', accept: '.txt,text/plain', hidden: true });
      const doImport = (str) => {
        confirm('Importing replaces your current progress with the save code.', () => {
          if (Economy.importSave(str)) toast('Save imported', 'success', { force: true });
          else toast('That save code could not be read', 'error', { force: true });
        }, { title: 'Import save?', yes: 'Import' });
      };
      file.addEventListener('change', () => { const f = file.files && file.files[0]; if (!f) return; f.text().then((s) => { ta.value = s.trim(); doImport(s); }); file.value = ''; });
      const exportNow = () => { ta.value = Economy.exportSave(); ta.select(); return ta.value; };
      sec('Saves',
        line('Autosave', auto, NO_SAVE ? 'off in demo / test mode' : null),
        toggle('saveToasts', 'Toast on save'),
        ta,
        UI.h('div.of-row.btn-row',
          UI.btn([el('span', '', uIco('download')), 'Export'], () => exportNow(), 'ghost small'),
          UI.btn([el('span', '', uIco('copy')), 'Copy'], () => { const s = exportNow(); (navigator.clipboard ? navigator.clipboard.writeText(s) : Promise.reject()).then(() => toast('Save code copied', 'success', { force: true })).catch(() => toast('Select the text and copy it manually', 'warn', { force: true })); }, 'ghost small'),
          UI.btn([el('span', '', uIco('save')), '.txt'], () => {
            const s = exportNow();
            const a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob([s], { type: 'text/plain' }));
            a.download = 'space-foundry-' + new Date().toISOString().slice(0, 10) + '.txt';
            document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
          }, 'ghost small'),
          UI.btn([el('span', '', uIco('upload')), 'Import'], () => { if (ta.value.trim()) doImport(ta.value); else toast('Paste a save code first', 'warn', { force: true }); }, 'primary small'),
          UI.btn([el('span', '', uIco('upload')), 'File'], () => file.click(), 'ghost small'),
          file),
        UI.h('div.of-row.btn-row', UI.btn([el('span', '', uIco('save')), 'Save now'], () => doSave(), 'ghost small')));
      if (typeof ScImport !== 'undefined') sec('Import from Space Company', ...ScImport.ui());
      // danger
      const hard = () => confirm('This wipes EVERYTHING: machines, research, places, Dark Matter, achievements and upgrades. Settings are kept.', () => {
        confirm('Last chance. There is no undo. Really start over from nothing?', () => { closeDrawer(); Economy.reset(); }, { title: 'Really reset?', yes: 'Wipe it all' });
      }, { title: 'Hard reset?', yes: 'Continue' });
      sec('Danger zone', line('Hard reset', UI.btn([el('span', '', uIco('trash')), 'Reset everything'], hard, 'danger small'), 'asks twice'));
      root.appendChild(el('div', 'of-muted ver', 'Space Foundry v' + VERSION + ' · keys: 1-9 panels, M mute, G galaxy, Space mine, Esc close'));
    },
    /** Auto: show the level it picked and the measured fps (World.quality = {mode, level, fps}) */
    update() {
      const a = this.qAuto;
      if (!a || !a.isConnected) return;
      const q = World.quality;
      const auto = (Settings.get('quality') || 'auto') === 'auto' && !!q;
      if (a._show !== auto) { a._show = auto; a.style.display = auto ? '' : 'none'; }
      if (!auto) return;
      const lvl = q && q.level ? q.level.charAt(0).toUpperCase() + q.level.slice(1) : '';
      txt(a, lvl ? 'Using ' + lvl + (q.fps > 0 ? ' · ' + Math.round(q.fps) + ' fps' : '') : 'Measuring...');
    },
  };

  // ------------------------------------------------------------ HELP tab
  const HELP = [
    ['Getting started', `<p>Your foundry starts as a bare planet and a pair of hands. Press <b>Mine</b> next to Metal until you can afford a <b>Pick Rig</b>, then let the machines do the clicking. Gems and Wood follow the same pattern.</p><p>Build a <b>Field Kit</b> early: it produces <b>Science</b>, which pays for every research in the Research panel. The objective at the top always points at a sensible next step.</p>`],
    ['Resources and storage', `<p>Every resource has a storage cap. When the bar is full, production of that resource is wasted, so keep an eye on the glowing <b>FULL</b> rows.</p><p>After <b>Storage Logistics</b>, the small silo button beside each resource doubles its cap. It costs a full silo of that resource (plus some Metal or Regolith for most), so upgrade when the bar tops out. Hover any row to see income, spending and time until full.</p>`],
    ['Power and inputs', `<p>From Tier II upward, machines draw <b>Energy</b>. Combustion Engines burn Charcoal, Solar Arrays are free, and later you get Methane Turbines, Fission, Magma Dynamos, Fusion and even Dyson structures. Batteries raise the Energy cap.</p><p>When demand outruns supply the grid browns out and every power user slows to the same percentage. Converter machines (Charcoal, Rocket Fuel, Plasma, Meteorite, Antimatter) also stall if their inputs run dry. Cards show a warning percentage when that happens; switch families off with their ON/OFF pill to save inputs for what matters.</p>`],
    ['Machine tiers', `<p>Each resource has five machine tiers. Tier I is open from the start, Tier II needs <b>Automation</b> research, Tier III the <b>Circuit Monument</b>, Tier IV the <b>Meteor Monument</b>, and Tier V the <b>Fifth Generation</b> upgrade bought with Dark Matter. Higher tiers cost far more but produce far more per machine, and they look the part on the planet.</p><p>Buy in steps of one, ten or as many as you can afford with the ×1 / ×10 / MAX switch. Shift-click BUY for max.</p>`],
    ['Rockets and destinations', `<p><b>Rocketry</b> unlocks the Launch Pad and Chemical Plants for Rocket Fuel. Each trip needs a freshly built rocket plus fuel for the destination. Explore the Moon first, then branch out: every world reveals a new resource or a permanent bonus.</p><p>Use the view switcher at the top to fly the camera to any explored body.</p>`],
    ['Monuments', `<p>The <b>Relic Station</b> hides in the asteroid belt. Its first floor holds four Monuments that you build and then activate with a second payment. They unlock Uranium, Lava, and machine Tiers III and IV. Floor two has single-payment Monuments for interstellar tech and Antimatter; the Portal Chamber opens floor three and the Star Gate.</p>`],
    ['Helios Command and Dyson', `<p>Far beyond Pluto lies the way to <b>Helios Command</b>, a station skimming the Sun. Its theories unlock Plasma research, the Matter Synthesizer (turn spare Energy into any resource) and Dyson engineering.</p><p>Dyson <b>segments</b> are bought one at a time, then assembled into a <b>Ring</b>, <b>Swarm</b> or <b>Sphere</b> with Rocket Fuel. Each structure adds huge Energy. Completing a Sphere wins the run and unlocks Ascension.</p>`],
    ['Interstellar', `<p>Monuments on the second floor open the stars. Radar arrays extend your detection range in light-years; the Starship needs hull plating, engine cores and fins; Antimatter pays for each jump.</p><p>Once a star is explored you can send scouts to spy, invade with warships (check the odds first) or, if its faction likes you enough, absorb it peacefully. Every owned star boosts two resources by 20%.</p>`],
    ['Ascension', `<p>With a Dyson Sphere complete you may <b>Ascend</b>. The run resets, but you keep achievements and earn <b>Dark Matter</b> from monuments, spheres, swarms, repeatable research, new achievement ranks and owned stars.</p><p>Spend Dark Matter on faction upgrades. Each upgrade also warms that faction to you, which makes peaceful absorption possible. You get a few free respecs, plus one more every three ascensions.</p>`],
  ];
  const FAQ = [
    ['Why is a machine card showing a percentage warning?', 'Its inputs or the energy grid cannot keep up. Build more power or input producers, or switch some consumers off.'],
    ['A cost chip is orange and says it needs storage.', 'The price is bigger than that resource\'s cap. Upgrade its storage with the silo button first.'],
    ['Do machines work while I am away?', 'Yes. When you come back, up to four hours of production is simulated and summarised in a welcome-back note.'],
    ['How do I back up my save?', 'Settings > Saves: Export or download a .txt file. Import accepts a pasted code or the file.'],
    ['What do the tier colours mean?', 'I plain, II yellow, III cyan, IV magenta, V gold. The planet models use the same accents.'],
    ['Keyboard shortcuts?', '1-9 and 0 open panels in rail order, M toggles sound, G toggles the galaxy view, Space mines Metal, Esc closes the drawer or a dialog.'],
  ];
  const HelpTab = {
    build(root) {
      root.appendChild(el('div', 'of-card help-intro', `<div class="of-row">${LOGO}<div><b>Welcome to ${esc(G.company)}</b><div class="of-muted">A quick guide to everything in the foundry.</div></div></div>`));
      root.appendChild(el('div', 'of-h', 'Guide'));
      HELP.forEach(([t, body], i) => {
        const d = el('details', 'of-card help' + (i === 0 ? '' : ''), `<summary><span class="hn">${i + 1}</span>${esc(t)}${uIco('chevron')}</summary><div class="help-body">${body}</div>`);
        if (i === 0) d.open = true;
        root.appendChild(d);
      });
      root.appendChild(el('div', 'of-h', 'FAQ'));
      for (const [q, a] of FAQ) root.appendChild(el('details', 'of-card help faq', `<summary>${esc(q)}${uIco('chevron')}</summary><div class="help-body"><p>${esc(a)}</p></div>`));
    },
  };

  // ------------------------------------------------------------ own tab registration
  registerTab({ id: 'build', label: 'Build', order: 10, visible: () => true,
    badge: () => { let n = 0; for (const id of newB) if (BUILD_CATS.some((c) => c.id === BUILDINGS[id].cat)) n++; return n; },
    build: (r) => BuildTab.build(r), update: () => BuildTab.update(), ownCosts: true });
  registerTab({ id: 'research', label: 'Research', order: 20, visible: () => true,
    badge: () => { let n = 0; for (const t of TECH_ORDER) if (!TECHS[t].repeat && Economy.techVisible(t) && Economy.techLevel(t) < 1 && G.res.science >= Economy.techCost(t)) n++; return n; },
    build: (r) => ResearchTab.build(r), update: () => ResearchTab.update(), ownCosts: true });
  registerTab({ id: 'achievements', label: 'Awards', subtitle: 'Brackets, tiers and rank', order: 80, visible: () => true,
    build: (r) => AchTab.build(r), update: () => AchTab.update(), ownCosts: true });
  registerTab({ id: 'stats', label: 'Stats', order: 90, visible: () => true, build: (r) => StatsTab.build(r), update: () => StatsTab.update() });
  registerTab({ id: 'settings', label: 'Settings', order: 100, visible: () => true, build: (r) => SettingsTab.build(r), update: () => SettingsTab.update() });
  registerTab({ id: 'help', label: 'Help', order: 110, visible: () => true, build: (r) => HelpTab.build(r) });

  // ------------------------------------------------------------ actions
  function doSave() {
    if (NO_SAVE) { toast('Saving is off in demo / test mode', 'warn', { title: 'Not saved', force: true }); return; }
    if (Economy.save()) Sfx.play('save');
  }
  function doGather(r, btn) {
    if (!r || !Economy.resVisible(r)) return;
    if (RES_INFO[r].gather) Economy.gather(r);
    else if (RES_INFO[r].convert) Economy.convert(r, 1);
    if (btn) retrigger(btn, 'pressed', 160);
  }
  function doBuy(id, shift, btn) {
    let k = shift ? 'max' : qty;
    if (k === 'max') k = Math.max(1, Economy.maxAffordable(id));
    const n = k <= 1 ? (Economy.buy(id) ? 1 : 0) : Economy.buyMany(id, k);
    if (n > 0 && btn) {
      const b = BUILDINGS[id];
      popupAtEl(btn, '+' + n + ' ' + b.name, TIER_COL[(b.tier || 1) - 1]);
      retrigger(btn.closest('.bcard'), 'bump', 450);
    }
  }
  function onClick(e) {
    const b = e.target.closest('[data-h]');
    if (!b || !hudRoot.contains(b)) { if (!e.target.closest('#viewSel')) $.viewMenu.hidden = true; return; }
    const act = b.dataset.h;
    if (act !== 'views' && act !== 'view') $.viewMenu.hidden = true;
    switch (act) {
      case 'gather': case 'convert': doGather(b.dataset.r, b); break;
      case 'storage': Economy.upgradeStorage(b.dataset.r); break;
      case 'rgroup': {
        const g = b.dataset.g;
        prefs.groups[g] = !prefs.groups[g];
        b.parentNode.classList.toggle('collapsed', !!prefs.groups[g]);
        if (!prefs.groups[g]) for (const r in resRows) if (resRows[r].g === g) resRows[r].refresh();
        savePrefs(); Sfx.play('tick');
        break;
      }
      case 'tab': openTab(b.dataset.tab, { toggle: true }); break;
      case 'close': closeDrawer(); break;
      case 'res-toggle': hudRoot.classList.toggle('res-open'); if (hudRoot.classList.contains('res-open')) closeDrawer(); Sfx.play('click'); refreshRail(); refreshResources(); break;
      case 'views': $.viewMenu.hidden = !$.viewMenu.hidden; if (!$.viewMenu.hidden) { $.viewMenu._k = ''; refreshViewMenu(); } Sfx.play('click'); break;
      case 'view': setView(b.dataset.view); Sfx.play('click'); break;
      case 'mute': Sfx.toggle(); syncQuick(); break;
      case 'spin': Settings.set('spin', Settings.get('spin') === false); Sfx.play('toggle', Settings.get('spin')); break;
      case 'save': doSave(); break;
      case 'c-yes': Sfx.play('click'); closeConfirm(true); break;
      case 'c-no': Sfx.play('click'); closeConfirm(false); break;
      case 'v-close': $.mVictory.hidden = true; Sfx.play('click'); break;
      case 'v-stars': $.mVictory.hidden = true; openTab('stargaze'); break;
      // build tab
      case 'bcat': prefs.cat = b.dataset.cat; savePrefs(); Sfx.play('tick'); openTab('build', { keepScroll: false }); break;
      case 'qty':
        qty = b.dataset.q === 'max' ? 'max' : +b.dataset.q; prefs.qty = qty; savePrefs();
        b.parentNode.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
        Sfx.play('tick'); BuildTab.update();
        break;
      case 'buy': doBuy(b.dataset.id, e.shiftKey, b); break;
      case 'toggle': Economy.toggle(b.dataset.id); Sfx.play('toggle', !G.off[b.dataset.id]); BuildTab.update(); break;
      case 'famtoggle': Economy.toggleFam(b.dataset.fam); Sfx.play('toggle', !G.famOff[b.dataset.fam]); BuildTab.update(); break;
      case 'famcollapse': {
        const f = b.dataset.fam; prefs.fams[f] = !prefs.fams[f]; savePrefs();
        b.closest('.fam').classList.toggle('collapsed', !!prefs.fams[f]); Sfx.play('tick');
        if (!prefs.fams[f]) BuildTab.refreshFam(f);
        break;
      }
      case 'destroy': {
        const id = b.dataset.id, nm = BUILDINGS[id].name;
        const go = () => { if (Economy.destroy(id, 1)) { Sfx.play('destroy'); popupAtEl(b, '-1 ' + nm, '#ff5f73'); } };
        if (e.shiftKey) go();
        else confirm(`Destroy one ${nm}? You get back half of what the last one cost.`, go, { title: 'Destroy machine?', yes: 'Destroy' });
        break;
      }
      case 'research': Economy.research(b.dataset.tech); break;
      case 'achkind': prefs.achKind = b.dataset.k; savePrefs(); b.parentNode.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b)); Sfx.play('tick'); AchTab.update(); break;
      default: return;
    }
    if (b.blur && act !== 'gather' && act !== 'convert') b.blur();
  }
  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tg = e.target;
    if (tg && (tg.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName))) return;
    if (e.key === 'Escape') {
      if (!$.mConfirm.hidden) closeConfirm(false);
      else if (!$.mVictory.hidden) $.mVictory.hidden = true;
      else if (!$.viewMenu.hidden) $.viewMenu.hidden = true;
      else if (drawerOpen) closeDrawer();
      else if (hudRoot.classList.contains('res-open')) { hudRoot.classList.remove('res-open'); refreshRail(); }
      return;
    }
    if (anyModal()) { if (e.key === 'Enter' && !$.mConfirm.hidden) closeConfirm(true); return; }
    if (/^[0-9]$/.test(e.key)) {
      const vis = tabs.filter(tabVisible);
      const i = e.key === '0' ? 9 : +e.key - 1;
      if (vis[i]) { openTab(vis[i].id, { toggle: true }); Sfx.play('click'); }
    } else if (e.key === 'm' || e.key === 'M') { Sfx.toggle(); syncQuick(); }
    else if (e.key === 'g' || e.key === 'G') {
      if (World.mode === 'galaxy') setView('system');
      else if (viewOptions().includes('galaxy')) setView('galaxy');
      else { Sfx.play('denied'); toast('The galaxy map opens once you have deep-space communications.', 'info', { title: 'Galaxy view locked' }); }
    } else if (e.code === 'Space' || e.key === ' ') {
      e.preventDefault();
      const a = document.activeElement;
      if (a && a !== document.body && a.blur) a.blur();
      if (!e.repeat) doGather('metal', resRows.metal && resRows.metal.ref.gbtn);
    }
  }

  // ------------------------------------------------------------ event batching (many unlocks at once -> one toast)
  let unlockQ = [], achQ = [];
  function flushUnlocks() {
    const q = unlockQ; unlockQ = [];
    const groups = { building: [], resource: [], tab: [], place: [] };
    for (const e of q) (groups[e.kind] || (groups[e.kind] = [])).push(e);
    const bs = groups.building;
    if (bs.length === 1) {
      const d = BUILDINGS[bs[0].id];
      toast(bs[0].name, 'unlock', { title: 'New machine · Tier ' + TIER_NAMES[(d.tier || 1) - 1], sub: esc(d.desc || ''), icon: rIco(d.res), color: TIER_COL[(d.tier || 1) - 1] });
    } else if (bs.length > 1) {
      toast(bs.length + ' new machines', 'unlock', { title: 'Blueprints unlocked', sub: bs.slice(0, 6).map((e) => esc(e.name)).join(' · ') + (bs.length > 6 ? ' ...' : ''), icon: tIco('build') });
    }
    for (const e of groups.resource) toast(e.name, 'unlock', { title: 'New resource', icon: rIco(e.id), color: RES_INFO[e.id] && RES_INFO[e.id].color, sub: 'Now tracked in the Resources panel.' });
    for (const e of groups.tab) {
      const t = tabById[e.id];
      const i = tabs.filter(tabVisible).indexOf(t);
      toast((t ? t.label : e.id) + ' panel', 'unlock', { title: 'New panel', icon: t ? tabIcon(t) : uIco('spark'), sub: i >= 0 && i < 10 ? 'Press ' + ((i + 1) % 10) + ' or use the rail on the right.' : 'Open it from the rail on the right.' });
    }
    const ps = groups.place;
    if (ps.length) toast(ps.map((e) => e.name).join(', '), 'unlock', { title: ps.length > 1 ? 'New destinations' : 'New destination', icon: uIco('rocket'), color: '#ff8a5c' });
    Sfx.play('unlock');
  }
  function flushAch() {
    const q = achQ; achQ = [];
    if (q.length === 1) toast(q[0].name + ' ' + TIER_NAMES[q[0].tier - 1], 'achievement', { sub: esc(ACHIEVEMENTS[q[0].id] ? ACHIEVEMENTS[q[0].id].desc : '') });
    else if (q.length > 1) toast(q.length + ' achievement tiers', 'achievement', { sub: q.slice(0, 4).map((e) => esc(e.name) + ' ' + TIER_NAMES[e.tier - 1]).join(' · ') });
    Sfx.play('achievement');
  }
  function shake(node, missing) {
    if (!node) return;
    retrigger(node, 'denied', 480);
    for (const r in missing || {}) node.querySelectorAll(`.of-chip[data-res="${r}"]`).forEach((c) => retrigger(c, 'flash', 620));
  }

  // ------------------------------------------------------------ bus wiring
  function wireBus() {
    Bus.on('load', (e) => {
      primed = false;
      newB.clear(); newTabs.clear(); tabDot.clear(); newRes.clear();
      resKey = ''; railKey = '';
      if (e && (e.reset || e.rebirth)) { $.mVictory.hidden = true; closeConfirm(false); }
      activeView = World.mode === 'galaxy' ? 'galaxy' : 'earth';
      structTick(true);
      refreshAll(0);
      if (drawerOpen) refreshTab();
      primed = true;
      if (firstLoad) {
        firstLoad = false;
        const want = QS.get('tab');
        if (want) openTab(want);
        if (DEBUG.length) Tweens.after(0.05, runDebug);
      } else if (e && e.reset && !e.rebirth) toast('A brand-new planet awaits. Start by mining Metal by hand.', 'info', { title: 'Fresh start', icon: uIco('spark') });
    });
    Bus.on('built', (e) => { Sfx.play('buy', e.count); });
    Bus.on('destroyed', () => {});
    Bus.on('storage', (e) => {
      const row = resRows[e.res];
      Sfx.play('storage');
      if (row) { retrigger(row.el, 'upgraded', 900); popupAtEl(row.ref.silo, 'CAP ×2', RES_INFO[e.res].color); }
    });
    Bus.on('research', (e) => {
      const t = TECHS[e.id];
      if (t && notify()) toast(t.name + (t.repeat ? ' ' + e.level : ''), 'research', { sub: esc(t.desc), life: t.repeat ? 3 : 5 });
      Sfx.play('research');
    });
    Bus.on('gather', (e) => {
      const row = resRows[e.res];
      Sfx.play('gather', e.res);
      if (!row || !row.ref.gbtn) return;
      if (e.amount > 0) popupAtEl(row.ref.gbtn, '+' + fmt(e.amount), RES_INFO[e.res].color);
      else popupAtEl(row.ref.gbtn, 'FULL', '#ffab3d');
    });
    Bus.on('convert', (e) => {
      const row = resRows[e.res];
      Sfx.play('gather', e.res);
      if (row && row.ref.gbtn) popupAtEl(row.ref.gbtn, '+' + fmt(e.amount), RES_INFO[e.res].color);
    });
    Bus.on('denied', (e) => {
      Sfx.play('denied');
      const nodes = hudRoot.querySelectorAll(`[data-deny="${e.kind}:${e.id}"]`);
      nodes.forEach((n) => shake(n, e.missing));
      if (e.kind === 'storage' && tipTarget && tipTarget.dataset.r === e.id) retrigger($.tip, 'denied', 480);
      if (e.kind === 'gather' || e.kind === 'convert') { const row = resRows[e.id]; if (row) popupAtEl(row.ref.gbtn, 'need ' + Object.keys(e.missing || {}).map(resName).join(', '), '#ff5f73'); }
    });
    Bus.on('unlock', (e) => {
      if (!primed) return;
      if (e.kind === 'building') { newB.add(e.id); tabDot.add('build'); }
      else if (e.kind === 'resource') newRes.add(e.id);
      else if (e.kind === 'tab') newTabs.add(e.id);
      else if (e.kind === 'place') tabDot.add('solar');
      if (!notify()) return;
      if (!unlockQ.length) queueMicrotask(flushUnlocks);
      unlockQ.push(e);
    });
    Bus.on('goal', (e) => {
      toast(e.text, 'goal', { sub: e.next ? 'Next: ' + esc(e.next) : 'Every objective complete!' });
      retrigger($.objective, 'flash', 1000);
      Sfx.play('goal');
    });
    Bus.on('achievement', (e) => {
      if (!notify()) return;
      if (!achQ.length) queueMicrotask(flushAch);
      achQ.push(e);
      tabDot.add('achievements');
    });
    Bus.on('rank', (e) => { toast('Rank ' + e.rank + ' reached', 'rank', { sub: 'Achievement ranks add Dark Matter when you ascend.', life: 6 }); Sfx.play('rank'); });
    Bus.on('launch', (e) => {
      Sfx.play('launch');
      const p = PLACES[e.target];
      toast('Next stop: ' + (p ? p.name : e.target), 'launch', { sub: p ? esc(p.desc) : '' });
    });
    Bus.on('arrive', (e) => {
      const p = PLACES[e.target];
      if (!p) return;
      const sub = [];
      if (p.unlocks && p.unlocks.length) sub.push('New: ' + p.unlocks.map(resName).join(', '));
      if (p.reward) sub.push(esc(p.reward));
      toast(p.name + ' explored', 'arrive', { sub: sub.join(' · ') || esc(p.desc), color: BODY_COL[e.target], life: 7 });
      Sfx.play('goal');
      refreshTop();
    });
    Bus.on('monument', (e) => {
      const m = MONUMENTS[e.id];
      if (!m) return;
      toast(m.name + (e.state === 2 ? ' activated' : ' built'), 'monument', { sub: e.state === 2 ? esc(m.effect) : 'Pay again to activate it.' });
      Sfx.play('part');
    });
    Bus.on('helios', (e) => { const h = HELIOS[e.id]; if (h) { toast(h.name, 'research', { title: 'Helios Command', sub: esc(h.desc) }); Sfx.play('research'); } });
    Bus.on('dyson', (e) => {
      if (e.kind === 'segment') { Sfx.play('part'); return; }
      const d = DYSON[e.kind];
      if (d) { toast(d.name + ' complete', 'dyson', { sub: '+' + fmt(d.energy) + ' Energy/s from the Sun.', life: 7 }); Sfx.play('goal'); }
    });
    Bus.on('rebirth', (e) => { toast('Ascended with ' + fmt(e.dm || 0) + ' Dark Matter', 'ascend', { sub: 'A new run begins. Spend Dark Matter in Stargaze.', life: 9, force: true }); Sfx.play('victory'); });
    Bus.on('victory', () => showVictory());
    Bus.on('offline', (e) => {
      const gained = (e && e.gained) || {};
      const list = RES.filter((r) => gained[r] > 0.5 && Economy.resVisible(r)).sort((a, b) => gained[b] / (G.cap[b] || 1) - gained[a] / (G.cap[a] || 1)).slice(0, 8);
      const parts = list.map((r) => `<span class="tchip">${rIco(r)}+${fmt(gained[r])}</span>`).join('');
      toast('You were away ' + fmtTime((e && e.away) || 0), 'offline', { sub: parts || 'Your machines kept the lights on.', life: 10, force: true });
    });
    Bus.on('saved', () => { retrigger($.saveBtn, 'saved', 1400); if (Settings.get('saveToasts')) toast('Progress saved', 'save', { life: 2 }); });
    Bus.on('settings', () => applySettingsClasses());
    Bus.on('company', () => refreshTop());
    Bus.on('emcAuto', () => {});
  }

  // ------------------------------------------------------------ debug states (?hud=toasts,victory,confirm,denied,brown)
  function runDebug() {
    if (DEBUG.includes('toasts')) {
      toast(BUILDINGS.metal2.name, 'unlock', { title: 'New machine · Tier II', sub: esc(BUILDINGS.metal2.desc), icon: rIco('metal'), color: TIER_COL[1] });
      toast(GOALS[3].text, 'goal', { sub: 'Next: ' + esc(GOALS[4].text) });
      toast('Mars explored', 'arrive', { sub: 'New: Titanium', color: BODY_COL.mars });
      toast('You were away 12m 04s', 'offline', { sub: ['metal', 'gems', 'wood'].map((r, i) => `<span class="tchip">${rIco(r)}+${fmt(1234 / (i + 1))}</span>`).join(''), life: 9 });
    }
    if (DEBUG.includes('victory')) showVictory();
    if (DEBUG.includes('clicks')) Tweens.after(0.2, () => {
      const log = [];
      const q = (sel) => hudRoot.querySelector(sel);
      const click = (sel, o = {}) => { const n = q(sel); if (!n) { log.push('MISSING ' + sel); return; } n.dispatchEvent(new MouseEvent('click', Object.assign({ bubbles: true }, o))); };
      const m0 = G.count.metal1;
      click('[data-h="gather"][data-r="metal"]');
      click('[data-h="storage"][data-r="metal"]');
      openTab('build');
      click('[data-h="qty"][data-q="10"]'); click('[data-h="buy"][data-id="metal1"]');
      click('[data-h="qty"][data-q="max"]'); click('[data-h="buy"][data-id="gems1"]');
      click('[data-h="qty"][data-q="1"]');
      click('[data-h="toggle"][data-id="metal2"]'); click('[data-h="famtoggle"]'); click('[data-h="famcollapse"]');
      click('[data-h="destroy"][data-id="metal1"]', { shiftKey: true });
      click('[data-h="bcat"][data-cat="power"]'); BuildTab.update();
      log.push('metal1 ' + m0 + '->' + G.count.metal1 + ' cat=' + prefs.cat + ' cards=' + BuildTab.cards.length);
      openTab('research'); click('[data-h="research"]'); ResearchTab.update();
      openTab('achievements'); click('[data-h="achkind"][data-k="build"]'); AchTab.update();
      openTab('stats'); StatsTab.update();
      openTab('settings'); [...hudRoot.querySelectorAll('.switch')].slice(0, 3).forEach((b) => { b.click(); b.click(); });
      hudRoot.querySelectorAll('.theme')[2].click();
      log.push('theme=' + document.documentElement.dataset.theme);
      const ex = Economy.exportSave(); log.push('export ' + ex.length);
      openTab('help');
      click('[data-h="views"]'); click('[data-h="view"][data-view="system"]');
      onKey({ key: '2', target: document.body, preventDefault() {} });
      log.push('open=' + (drawerOpen && cur ? cur.id : '-'));
      onKey({ key: 'Escape', target: document.body, preventDefault() {} });
      log.push('closed=' + !drawerOpen + ' pops=' + pops.length + ' toasts=' + toasts.length);
      Settings.set('theme', 'nebula');
      document.getElementById('testout').textContent = 'CLICKS ' + log.join(' | ');
    });
    if (DEBUG.includes('views')) { $.viewMenu.hidden = false; $.viewMenu._k = ''; refreshViewMenu(); }
    if (DEBUG.includes('tip')) Tweens.after(0.1, () => { if (resRows.metal && resRows.metal.ref.silo) showTip(resRows.metal.ref.silo); });
    if (DEBUG.includes('restip')) Tweens.after(0.1, () => { if (resRows.energy) showTip(resRows.energy.el); });
    if (DEBUG.includes('confirm')) confirm('Destroy one Drill Tower? You get back half of what the last one cost.', () => {}, { title: 'Destroy machine?', yes: 'Destroy' });
    if (DEBUG.includes('brown')) { G.count.lab3 = (G.count.lab3 || 0) + 60; G.res.energy = 0; Economy.recompute(); }
    if (DEBUG.includes('denied')) Tweens.after(0.1, () => { Economy.buy('metal5'); Economy.buy('metal1'); });
  }

  // ------------------------------------------------------------ periodic refresh
  function structTick(force) {
    const rk = resStructKey();
    if (force || rk !== resKey) { resKey = rk; buildResources(); }
    refreshRail();
  }
  function refreshAll() {
    refreshResources();
    refreshTop();
    if (tipTarget) { fillTip(); placeTip(); }
  }

  // ------------------------------------------------------------ public API
  H.init = () => {
    buildShell();
    hudRoot.addEventListener('click', onClick);
    document.addEventListener('click', (e) => { if (!$.viewMenu.hidden && !e.target.closest('#viewSel')) $.viewMenu.hidden = true; });
    hudRoot.addEventListener('pointerover', (e) => {
      const t = e.target.closest && e.target.closest('[data-tip]');
      if (t && hudRoot.contains(t) && t !== tipTarget && HOVER.matches) showTip(t);
      const n = e.target.closest && e.target.closest('.is-new');
      if (n && hudRoot.contains(n)) {
        const k = n.dataset.newkey || '';
        if (k.startsWith('b:')) newB.delete(k.slice(2));
        n.classList.remove('is-new');
        const badge = n.querySelector(':scope > .badge-new');
        if (badge) { badge.classList.add('out'); setTimeout(() => badge.remove(), 300); }
      }
    });
    hudRoot.addEventListener('pointerout', (e) => {
      if (!tipTarget) return;
      const to = e.relatedTarget;
      if (!to || !tipTarget.contains(to)) hideTip();
    });
    let lastSt = 0;
    $.drBody.addEventListener('scroll', () => {
      hideTip();
      const st = $.drBody.scrollTop;
      if (Math.abs(st - lastSt) > 200) drWatch.catchUp();
      lastSt = st;
    }, { passive: true });
    $.resList.addEventListener('scroll', () => { hideTip(); resWatch.catchUp(); }, { passive: true });
    addEventListener('keydown', onKey);
    addEventListener('resize', () => { if (tipTarget) placeTip(); });
    wireBus();
    structTick(true);
    refreshAll();
  };
  H.update = (dt) => {
    if (!hudRoot) return;
    updatePops(dt);
    updateToasts(dt);
    acc += dt; accTab += dt; accStruct += dt;
    const rt = RATES[qLevel()] || RATES.high;   // low quality: numbers at ~5 Hz instead of 8-10 Hz
    if (accStruct >= rt[2]) { accStruct = 0; structTick(false); }
    if (acc >= rt[0]) { acc = 0; refreshAll(); }
    if (accTab >= rt[1]) { const d = accTab; accTab = 0; updateOpenTab(d); }
  };
  /** debug counters for the perf harness: cards/rows refreshed vs skipped since the last call */
  H._perf = () => { const o = Object.assign({ level: qLevel() }, perf); perf.cards = perf.skipped = perf.rows = perf.rowsSkipped = 0; return o; };
  H.registerTab = registerTab;
  H.openTab = (id) => openTab(id);
  H.setTab = H.openTab;
  H.closeDrawer = closeDrawer;
  H.refreshTab = refreshTab;
  H.refresh = () => { structTick(true); refreshAll(); refreshTab(); };
  H.popup = popup;
  H.toast = toast;
  H.confirm = confirm;
  H.showVictory = showVictory;
  H.resIcon = rIco;
  H.icon = (k) => (TAB_SVG[k] ? tIco(k) : uIco(k));
  H.tierColor = (t) => TIER_COL[clamp((t || 1) - 1, 0, 4)];
  Object.defineProperty(H, 'current', { get: () => (drawerOpen && cur ? cur.id : null) });
  Object.defineProperty(H, 'popCount', { get: () => pops.length });
  Object.defineProperty(H, 'tabs', { get: () => tabs.map((t) => t.id) });
  return H;
})();

// ===== 95_test (part) =====
// =====================================================================
// ORBITAL FOUNDRY v2 - 95_test.js  (integrator)
// ?test=1 : drives a whole run through the REAL Economy + 3D parts (fresh G, never saved) and asserts
// the rules and the 3D/HUD side effects. Results go to #testout: "PASS name" / "FAIL name: why" and a
// final "TESTS n/m PASS" line. Run headless: python dev/shot.py "index.html?test=1" --dom --budget 60000
// =====================================================================
function runTests() {
  const out = document.getElementById('testout');
  const lines = [];
  let pass = 0, total = 0;
  const t0 = performance.now();
  const errs0 = (window.__errs || []).length;
  const consoleErrs = [];
  const origErr = console.error;
  console.error = function (...a) { consoleErrs.push(a.map((x) => (x && x.stack) || String(x)).join(' ').slice(0, 240)); return origErr.apply(console, a); };
  const assert = (c, msg) => { if (!c) throw new Error(msg || 'assertion failed'); };
  function T(name, fn) {
    total++;
    try { const r = fn(); pass++; lines.push('PASS ' + name + (r ? '  [' + r + ']' : '')); }
    catch (e) { lines.push('FAIL ' + name + ': ' + (e && e.message ? e.message : e)); }
  }
  const sim = (s, h = 0.1) => Main.simulate(s, h);
  /** raise storage (stored resources) until the cost fits, then top those resources up.
   *  energy/plasma/antimatter are capped by machines, so tests just inject them right before paying. */
  function ensure(cost) {
    if (!cost) return;
    const raised = [];
    for (const r in cost) {
      if (!RES_INFO[r] || RES_INFO[r].noStore) continue;
      while (G.cap[r] < cost[r]) { G.store[r]++; Economy.recompute(); if (!raised.includes(r)) raised.push(r); }
    }
    for (const r in cost) G.res[r] = Math.max(G.res[r] || 0, RES_INFO[r] && RES_INFO[r].noStore && G.cap[r] < cost[r] ? cost[r] : Math.min(G.cap[r], cost[r]));
    for (const r of raised) Bus.emit('storage', { res: r, level: G.store[r] });
    if (raised.length) Economy.checkProgress();
  }
  const buyOne = (id) => { ensure(Economy.costOf(id)); return Economy.buy(id); };
  /** buy one of every unlocked tier that we do not own yet; returns ids bought */
  function buyEveryUnlocked() {
    Economy.checkProgress();
    const got = [];
    for (const id of BUILDING_ORDER) {
      if (id === 'pad' || G.count[id] > 0 || !Economy.isUnlocked(id)) continue;
      if (buyOne(id)) got.push(id);
    }
    return got;
  }
  /** research every visible non-repeatable tech (loops while new ones appear) */
  function researchAll() {
    let n = 0, again = true;
    while (again) {
      again = false;
      for (const tid of TECH_ORDER) {
        if (TECHS[tid].repeat || !Economy.techVisible(tid) || Economy.techLevel(tid) >= 1) continue;
        ensure({ science: Economy.techCost(tid) });
        if (Economy.research(tid)) { n++; again = true; }
      }
    }
    return n;
  }
  const modelCount = (id) => {
    const p = BUILDINGS[id].place;
    if (EARTH_PLACES.includes(p)) return (Machines.instances[id] || []).length;
    const si = Space.instances || {};
    return (si[id] || []).length;
  };
  const bought = new Set();
  function checkModels(ids) {
    const missing = ids.filter((id) => BUILDINGS[id].place !== 'pad' && modelCount(id) < 1);
    assert(!missing.length, 'no 3D model for ' + missing.join(','));
  }

  // ------------------------------------------------------------ early game
  T('boot: fresh state, world + HUD up', () => {
    assert(G.time < 2 && G.count.metal1 === 0 && G.prestige.rebirths === 0, 'not a fresh run');
    assert(World.scene && World.renderer && World.bodies.earth && World.bodies.sun, 'world missing');
    assert(Machines.hq, 'HQ missing');
    assert(document.getElementById('hud').children.length > 0, 'HUD not built');
    assert(Economy.tabVisible('build') && !Economy.tabVisible('solar'), 'tab visibility');
    return Object.keys(World.bodies).length + ' bodies';
  });
  T('gather by hand advances the objective', () => {
    for (let i = 0; i < 12; i++) Economy.gather('metal');
    Economy.gather('gems'); Economy.gather('wood');
    assert(G.res.metal >= 10, 'metal ' + G.res.metal);
    assert(G.goalIndex >= 1, 'goal not advanced');
    sim(0.5);
    return 'goal ' + G.goalIndex;
  });
  T('buy Pick Rig with real resources -> model pops in', () => {
    assert(Economy.buy('metal1'), 'buy failed');
    sim(1.5);
    assert(Machines.instances.metal1.length === 1, 'metal1 models ' + Machines.instances.metal1.length);
    const m = Machines.instances.metal1[0];
    assert(m.visible !== false && m.scale.x > 0.3, 'model hidden/not popped (scale ' + m.scale.x.toFixed(2) + ')');
  });
  T('cannot buy when broke (denied event)', () => {
    let denied = 0; const h = Bus.on('denied', () => denied++);
    G.res.metal = 0;
    const ok = Economy.buy('metal1');
    Bus.off('denied', h);
    assert(!ok && denied === 1, 'ok=' + ok + ' denied=' + denied);
  });
  T('Field Kit + first research (storage, combustion)', () => {
    assert(buyOne('lab1'), 'lab1');
    ensure({ science: 30 });
    assert(Economy.research('storage') && Economy.research('combustion'), 'research');
    assert(Economy.resVisible('charcoal') && Economy.resVisible('energy'), 'charcoal/energy not revealed');
  });
  T('storage upgrade doubles the cap + silo', () => {
    const lv = G.store.metal, cap = G.cap.metal;
    ensure(Economy.storageCost('metal'));
    assert(Economy.upgradeStorage('metal'), 'upgrade failed');
    assert(G.store.metal === lv + 1 && G.cap.metal === cap * 2, 'cap ' + G.cap.metal);
    sim(1);
    assert(Machines.silos && Machines.silos.length >= 1, 'no silo');
    return 'cap ' + G.cap.metal + ', silos ' + Machines.silos.length;
  });
  T('engine + charcoal convert -> energy flows', () => {
    assert(buyOne('engine'), 'engine');
    G.res.wood = Math.min(G.cap.wood, 100);
    assert(Economy.convert('charcoal', 5) > 0, 'convert');
    sim(1);
    assert(G.prod.energy > 0, 'no energy production');
  });
  T('research chain (every reachable tech)', () => {
    const n = researchAll();
    for (const t of ['machines2', 'tooling', 'rocketry', 'decom', 'labs3', 'batteries1', 'silicon']) assert(Economy.techLevel(t) > 0, t + ' missing');
    return n + ' techs';
  });
  T('tiers I-II across every family -> models', () => {
    const got = buyEveryUnlocked();
    got.forEach((id) => bought.add(id));
    sim(2.5);
    checkModels(got);
    assert(got.includes('metal2') && got.includes('gems2') && got.includes('solar'), 'missing tier II / solar');
    return got.length + ' kinds';
  });
  T('toggle off/on changes production', () => {
    buyOne('metal1'); sim(0.3);
    const p0 = G.prod.metal;
    Economy.toggle('metal1');
    assert(G.off.metal1 && !Economy.isActive('metal1') && G.prod.metal < p0, 'toggle off');
    sim(0.5);
    Economy.toggle('metal1');
    assert(Economy.isActive('metal1') && Math.abs(G.prod.metal - p0) < 1e-6, 'toggle on');
  });
  T('destroy refunds + removes a model', () => {
    const n = G.count.metal1, m0 = Machines.instances.metal1.length;
    G.res.metal = 0;
    assert(Economy.destroy('metal1', 1) === 1 && G.count.metal1 === n - 1, 'destroy');
    assert(G.res.metal > 0, 'no refund');
    sim(1.5);
    assert(Machines.instances.metal1.length === Math.min(m0, n - 1), 'models ' + Machines.instances.metal1.length);
  });

  // ------------------------------------------------------------ rockets & the solar system
  T('launch pad + rocket stack', () => {
    assert(buyOne('pad'), 'pad');
    sim(1);
    assert(Space.state.phase === 'idle', 'phase ' + Space.state.phase);
    ensure(Economy.rocketCost());
    assert(Economy.buildRocket() && G.rocket === 1, 'rocket');
    sim(5);
    assert(Space.state.phase === 'ready', 'phase ' + Space.state.phase);
  });
  const arriveT = {};
  T('explore every destination (cinematic arrives on its own)', () => {
    for (const p of PLACE_ORDER) {
      assert(Economy.placeAvailable(p), p + ' not available');
      if (!G.rocket) { ensure(Economy.rocketCost()); assert(Economy.buildRocket(), 'rocket for ' + p); sim(3); }
      ensure({ fuel: PLACES[p].fuel });
      assert(Economy.explore(p), 'explore ' + p);
      sim(0.3);
      assert(Space.state.phase === 'flight' && Space.state.target === p, p + ' phase ' + Space.state.phase);
      const ts = G.time;
      let k = 0;
      while (G.places[p] !== true && k++ < 30) sim(1);
      assert(G.places[p] === true, p + ' never arrived');
      arriveT[p] = +(G.time - ts).toFixed(1);
      assert(arriveT[p] < 40, p + ' only auto-arrived (' + arriveT[p] + 's)');
      sim(2);
      if (p !== 'moon') assert(World.isExplored(p), p + ' not coloured in');
    }
    return Object.values(arriveT).map((x) => Math.round(x)).join('/') + ' s';
  });
  T('off-world families get models', () => {
    const got = buyEveryUnlocked();
    got.forEach((id) => bought.add(id));
    sim(2.5);
    checkModels(got);
    for (const id of ['regolith1', 'methane1', 'titanium1', 'gold1', 'silver1', 'hydrogen1', 'helium1', 'ice1']) assert(G.count[id] > 0, id);
    return got.length + ' kinds';
  });

  // ------------------------------------------------------------ monuments
  T('monuments: Floor I is build + activate', () => {
    ensure(Economy.monumentCost('gilded'));
    assert(Economy.advanceMonument('gilded') && G.monuments.gilded === 1, 'scaffold');
    const c = Economy.monumentCost('gilded');
    assert(c && c.gems === MONUMENTS.gilded.act.gems, 'activation cost wrong');
    sim(1.5);
    assert(Space.monuments.gilded, 'no scaffold model');
    ensure(c);
    assert(Economy.advanceMonument('gilded') && G.monuments.gilded === 2, 'activate');
  });
  T('monuments: all nine awake + models', () => {
    for (const m of MONUMENT_ORDER) {
      let k = 0;
      while (G.monuments[m] < 2 && k++ < 3) {
        assert(Economy.monumentReady(m), m + ' not ready');
        ensure(Economy.monumentCost(m));
        assert(Economy.advanceMonument(m), 'advance ' + m);
        sim(0.3);
      }
    }
    sim(3);
    const bad = MONUMENT_ORDER.filter((m) => G.monuments[m] !== 2 || !Space.monuments[m] || Space.monuments[m].state !== 2);
    assert(!bad.length, 'not complete: ' + bad.join(','));
    assert(Economy.tabVisible('interstellar'), 'interstellar tab locked');
  });
  T('monument unlocks: uranium, lava, tiers III-IV', () => {
    researchAll();
    const got = buyEveryUnlocked();
    got.forEach((id) => bought.add(id));
    sim(2.5);
    checkModels(got);
    for (const id of ['uranium1', 'lava1', 'fission', 'dynamo', 'metal3', 'metal4', 'regolith4']) assert(G.count[id] > 0, id + ' not bought');
    return got.length + ' kinds';
  });

  // ------------------------------------------------------------ Helios, synthesis, Dyson
  T('Helios Command research lights modules', () => {
    for (const h in HELIOS) { ensure(HELIOS[h].cost); assert(Economy.heliosBuy(h), h); }
    sim(2.5);
    const lit = Object.keys(Space.helios || {}).filter((k) => Space.helios[k].lit);
    assert(lit.length >= 3, 'lit modules ' + lit.length);
    const n = researchAll();
    for (const t of ['plasma1', 'emc', 'dyson', 'dyson2', 'meteorite', 'psu1']) assert(Economy.techLevel(t) > 0, t);
    const got = buyEveryUnlocked();
    got.forEach((id) => bought.add(id));
    sim(2.5);
    checkModels(got);
    return n + ' techs, ' + got.length + ' kinds';
  });
  T('Matter Synthesizer converts energy to matter', () => {
    G.res.metal = 0;
    ensure({ energy: 500 });
    const n = Economy.emc('metal', 100);
    assert(n === 100 && G.res.metal >= 100, 'emc ' + n);
    sim(0.5);
  });
  T('Dyson: ring -> swarm -> sphere -> victory', () => {
    let victory = 0; const h = Bus.on('victory', () => victory++);
    const build = (kind) => {
      while (G.dyson.segments < DYSON[kind].segments) { ensure(Economy.segmentCost()); assert(Economy.buySegment(), 'segment'); }
      ensure({ fuel: DYSON[kind].fuel });
      assert(Economy.buildDyson(kind), kind);
      sim(2);
    };
    build('ring'); assert(G.dyson.rings === 1 && Space.dyson.rings >= 1, 'ring model');
    build('swarm'); assert(G.dyson.swarms === 1 && Space.dyson.swarms >= 1, 'swarm model');
    build('sphere'); assert(G.dyson.spheres === 1 && Space.dyson.spheres >= 1, 'sphere model');
    Bus.off('victory', h);
    assert(G.victory && victory === 1, 'victory');
    assert(Economy.dysonEnergy() > 0 && G.prod.energy > DYSON.sphere.energy, 'dyson energy');
    sim(2);
    return 'segments life ' + G.life.segments;
  });

  // ------------------------------------------------------------ interstellar
  T('comms: breakthrough + radar range', () => {
    ensure(Economy.commCost('breakthrough'));
    assert(Economy.buyComm('breakthrough'), 'breakthrough');
    for (let i = 0; i < 8; i++) { ensure(Economy.commCost('radar')); assert(Economy.buyComm('radar'), 'radar'); }
    assert(Economy.range() === 13, 'range ' + Economy.range());
    sim(1.5);
    const vis = STAR_ORDER.filter((s) => Economy.starVisible(s));
    assert(vis.length >= 8, 'visible ' + vis.length);
    return vis.length + ' stars in range';
  });
  T('starship parts + assembly', () => {
    for (const k in STARSHIP_PARTS) {
      while (G.inter.parts[k] < STARSHIP_PARTS[k].need) { ensure(Economy.partCost(k)); assert(Economy.buyPart(k), 'part ' + k); }
    }
    assert(Economy.canAssemble(), 'cannot assemble');
    ensure(STARSHIP_COST);
    assert(Economy.assembleStarship() && G.inter.starship, 'assemble');
    sim(2);
  });
  T('warships of every class + fleet models', () => {
    for (const c of SHIP_ORDER) { ensure(Economy.shipCost(c)); assert(Economy.buyShip(c), c); }
    for (let i = 0; i < 9; i++) { ensure(Economy.shipCost('scout')); Economy.buyShip('scout'); }
    for (let i = 0; i < 10; i++) { ensure(Economy.shipCost('dreadnought')); Economy.buyShip('dreadnought'); }
    sim(2.5);
    const ST = Interstellar.debug && Interstellar.debug.ST;
    if (ST && ST.ships) for (const c of SHIP_ORDER) assert((ST.ships[c] || []).length >= 1, 'no ' + c + ' model');
    const f = Economy.fleet();
    return 'power ' + f.power + ' def ' + f.defense;
  });
  const vis = () => STAR_ORDER.filter((s) => Economy.starVisible(s));
  let s0 = null;
  T('travel, spy and invade a star', () => {
    s0 = vis()[0];
    ensure(Economy.travelCost(s0));
    assert(Economy.travel(s0) && Economy.star(s0).explored, 'travel');
    sim(2);
    let k = 0;
    while (!Economy.star(s0).spied && k++ < 12) {
      if (!G.inter.active.scout) { for (let i = 0; i < 8; i++) { ensure(Economy.shipCost('scout')); Economy.buyShip('scout'); } }
      Economy.spy(s0); sim(0.3);
    }
    assert(Economy.star(s0).spied, 'spy never succeeded');
    const odds = Economy.invadeOdds(s0);
    assert(odds.win, 'odds ' + odds.score.toFixed(2));
    const r = Economy.invade(s0);
    assert(r && r.ok && Economy.star(s0).owned && Economy.starsOwned() === 1, 'invade');
    sim(3);
    assert(Economy.sphereLimit() === 2, 'sphere limit');
    return STARS[s0].name + ' threat ' + Economy.threat(s0);
  });
  T('peaceful absorption via faction opinion', () => {
    G.prestige.dm += 400;
    const cand = vis().find((s) => s !== s0 && STARS[s].faction !== STARS[s0].faction);
    assert(cand, 'no candidate star');
    const f = STARS[cand].faction;
    for (const u of UPGRADE_ORDER) if (UPGRADES[u].faction === f) Economy.buyUpgrade(u);
    assert(Economy.opinion(f) >= ABSORB_OPINION, 'opinion ' + Economy.opinion(f));
    ensure(Economy.travelCost(cand)); assert(Economy.travel(cand), 'travel');
    assert(Economy.canAbsorb(cand), 'cannot absorb');
    ensure(Economy.absorbCost(cand));
    assert(Economy.absorb(cand) && Economy.star(cand).owned, 'absorb');
    sim(3);
    return FACTIONS[f].name + ' opinion ' + Economy.opinion(f);
  });

  // ------------------------------------------------------------ 3D/HUD sanity mid-run
  T('popups appear for producing machines', () => {
    sim(3);
    const n = (HUD.popCount || 0) + document.querySelectorAll('#popups > *').length;
    assert(n > 0, 'no popups');
    return n + ' live';
  });
  T('FX pool sane', () => { const n = FX.count(); assert(n < 2800, 'fx ' + n); return n + ' particles'; });

  // ------------------------------------------------------------ prestige
  T('Ascension: Dark Matter gained, run reset, upgrades persist, start bonuses', () => {
    for (const u of ['headStart', 'endowment', 'tier5']) if (!G.prestige.upgrades[u]) { G.prestige.dm += UPGRADES[u].cost; assert(Economy.buyUpgrade(u), u); }
    const got = buyEveryUnlocked();     // tier V now unlocked
    assert(G.count.metal5 > 0, 'tier V not buyable');
    sim(2); checkModels(got);
    Economy.checkAchievements();
    const dm0 = G.prestige.dm, bd = Economy.dmBreakdown().total, ups = Object.keys(G.prestige.upgrades).length;
    assert(Economy.canRebirth(), 'cannot rebirth');
    const dm = Economy.rebirth();
    assert(dm === bd && dm > 0 && G.prestige.dm === dm0 + dm, 'dm ' + dm + ' vs ' + bd);
    assert(G.prestige.rebirths === 1 && G.count.metal1 === 0 && !G.places.moon && G.dyson.spheres === 0 && !G.inter.starship, 'run not reset');
    assert(Object.keys(G.prestige.upgrades).length === ups, 'upgrades lost');
    assert(G.store.metal >= 6 && G.count.lab1 >= 20, 'start bonuses');
    sim(2.5);
    assert(Machines.instances.lab1.length >= 1 && Machines.instances.metal1.length === 0, '3D not rebuilt');
    assert(Space.dyson.spheres === 0 && Object.keys(Space.monuments).filter((m) => Space.monuments[m]).length === 0, 'space visuals not cleared');
    return '+' + dm + ' DM';
  });
  T('respec refunds Dark Matter', () => {
    const left = Economy.respecsLeft(), dm0 = G.prestige.dm;
    let spent = 0; for (const u in G.prestige.upgrades) spent += UPGRADES[u].cost;
    assert(Economy.respec(), 'respec');
    assert(G.prestige.dm === dm0 + spent && !Object.keys(G.prestige.upgrades).length && Economy.respecsLeft() === left - 1, 'refund');
    sim(1);
  });
  T('achievements + rank grew', () => {
    Economy.checkAchievements();
    assert(Economy.achPoints() >= 30 && Economy.achRank() >= 4, 'points ' + Economy.achPoints());
    return Economy.achPoints() + ' pts, rank ' + Economy.achRank();
  });
  T('export / import round trip', () => {
    buyOne('metal1'); buyOne('metal1');
    const s = Economy.exportSave();
    const snap = JSON.stringify([G.count, G.store, G.prestige, G.ach, G.tech]);
    G.count.metal1 = 77; G.prestige.dm = 0; G.store.gems = 0;
    assert(Economy.importSave(s), 'import failed');
    assert(JSON.stringify([G.count, G.store, G.prestige, G.ach, G.tech]) === snap, 'state differs after import');
    assert(!Economy.importSave('not a save'), 'garbage accepted');
    sim(2);
    assert(Machines.instances.metal1.length === G.count.metal1, 'models after import ' + Machines.instances.metal1.length);
  });
  T('settings: notation + theme', () => {
    const n0 = Settings.get('notation'), th0 = Settings.get('theme');
    try {
      Settings.set('notation', 'sci'); assert(fmt(12345) === '1.23e4', 'sci ' + fmt(12345));
      Settings.set('notation', 'eng'); assert(fmt(12345) === '12.3e3', 'eng ' + fmt(12345));
      Settings.set('notation', 'short'); assert(fmt(12345) === '12.3K', 'short ' + fmt(12345));
      const th = (Settings.THEMES || []).find((x) => x !== th0);
      if (th) { Settings.set('theme', th); assert(document.documentElement.dataset.theme === th, 'theme not applied'); }
      return (Settings.THEMES || []).length + ' themes';
    } finally { Settings.set('notation', n0); Settings.set('theme', th0); }
  });
  T('every HUD tab builds without errors', () => {
    const e0 = consoleErrs.length;
    OF.demo('galaxy'); sim(1);
    for (const id of TAB_IDS) { if (HUD.openTab) HUD.openTab(id); sim(0.3); }
    if (HUD.closeDrawer) HUD.closeDrawer();
    assert(consoleErrs.length === e0, consoleErrs.slice(e0, e0 + 2).join(' | '));
  });

  // ------------------------------------------------------------ performance
  T('late demo draw calls <= 1000', () => {
    OF.demo('late'); sim(2);
    World.setView && World.setView('earth', true);
    sim(0.5);
    const st = World.stats();
    assert(st.calls <= 1000, st.calls + ' calls');
    return st.calls + ' calls, ' + fmt(st.triangles) + ' tris';
  });
  T('galaxy view renders', () => {
    OF.demo('galaxy'); sim(1);
    World.setView('galaxy', true); sim(1);
    assert(World.mode === 'galaxy', 'mode ' + World.mode);
    const st = World.stats();
    assert(st.calls > 0 && st.calls <= 1000, st.calls + ' calls');
    World.setView('earth', true); sim(0.5);
    return st.calls + ' calls';
  });
  T('no runtime errors', () => {
    const e = (window.__errs || []).slice(errs0);
    assert(!e.length && !consoleErrs.length, [...e, ...consoleErrs].slice(0, 3).join(' | '));
  });

  console.error = origErr;
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  lines.push(`TESTS ${pass}/${total} PASS (${secs}s)`);
  if (out) { out.hidden = false; out.textContent = lines.join('\n'); }
  console.log(lines.join('\n'));
  return { pass, total };
}

// ===== 99_main (part) =====
// =====================================================================
// ORBITAL FOUNDRY v2 - 99_main.js  (owner: lead; builders treat as READ-ONLY)
// Boot order, main loop, demo presets, debug handle window.OF.
// URL params: ?reset  ?demo=early|mid|late|galaxy|ascended  ?sim=<seconds>  ?view=<body|system|galaxy>
//             ?tab=<hud tab id>  ?speed=<x>  ?nosave  ?test=1
// =====================================================================
const Main = (() => {
  const clock = new THREE.Clock();
  const timeScale = clamp(parseFloat(QS.get('speed') || '1') || 1, 0.1, 200);
  let booted = false;

  function step(dt) {
    dt = clamp(dt, 0, 0.25);
    Economy.tick(dt);
    Tweens.update(dt);
    World.update(dt, G.time);
    Machines.update(dt, G.time);
    Space.update(dt, G.time);
    Interstellar.update(dt, G.time);
    FX.update(dt);
    HUD.update(dt);
  }
  /** advance the whole sim synchronously (headless screenshots / tests), then render once */
  function simulate(seconds, h = 1 / 30) {
    let left = seconds;
    while (left > 1e-6) { const s = Math.min(h, left); step(s); left -= s; }
    World.render();
  }
  function frame() {
    requestAnimationFrame(frame);
    const dt = Math.min(clock.getDelta(), 0.1) * timeScale;
    step(dt);
    World.render();
  }

  // ---- demo presets (state only; no saving while a demo is active)
  function fam(f, counts) { FAMILIES[f].tiers.forEach((id, i) => { G.count[id] = counts[i] || 0; }); }
  function setPlaces(list) { for (const p of list) G.places[p] = true; }
  function setTech(list) { for (const t of list) G.tech[t] = Math.max(1, G.tech[t] || 0); }
  function applyDemo(kind) {
    Object.assign(G, makeFullState());
    const earlyTech = ['storage', 'combustion', 'oil', 'solar', 'machines2', 'tooling', 'turbo'];
    const midTech = earlyTech.concat(['silicon', 'decom', 'rocketry', 'labs2', 'labs3', 'thinfilm', 'batteries1', 'turbine', 'oxidizer']);
    const lateTech = TECH_ORDER.filter((t) => !TECHS[t].repeat);
    if (kind === 'early') {
      fam('metal', [8, 2]); fam('gems', [6, 1]); fam('wood', [6, 1]); fam('charcoal', [3]); fam('oil', [2]);
      fam('lab', [6]); G.count.engine = 4; G.count.solar = 2;
      setTech(earlyTech); for (const r of RES) G.store[r] = 2;
    } else if (kind === 'mid') {
      fam('metal', [18, 8, 2]); fam('gems', [14, 6, 1]); fam('wood', [12, 5]); fam('charcoal', [8, 3]); fam('oil', [6, 4, 2]);
      fam('silicon', [6, 2]); fam('lab', [20, 6, 2]); G.count.engine = 12; G.count.solar = 14; G.count.turbine = 3;
      G.count.pad = 1; G.count.chem = 4; G.count.battery1 = 2; G.rocket = 1;
      fam('regolith', [8, 3]); fam('methane', [5, 1]); fam('titanium', [6, 2]); fam('gold', [4]); fam('silver', [4]);
      setTech(midTech); setPlaces(['moon', 'mercury', 'venus', 'mars', 'asteroids', 'station']);
      G.monuments.gilded = 2; G.monuments.circuit = 1;
      for (const r of RES) G.store[r] = 6;
    } else if (kind === 'late' || kind === 'galaxy' || kind === 'ascended') {
      for (const f of FAMILY_ORDER) {
        const t = FAMILIES[f].tiers;
        if (BUILDINGS[t[0]].cat === 'earth' || BUILDINGS[t[0]].cat === 'space') fam(f, [20, 12, 8, 4]);
      }
      fam('lab', [30, 12, 6, 3]); fam('battery', [6, 3, 1]); fam('plasma', [6, 2]); fam('psu', [2]); fam('meteorite', [6, 3]); fam('fuel', [8, 4, 2]);
      Object.assign(G.count, { engine: 20, solar: 30, turbine: 10, fission: 8, dynamo: 6, fusion: 8, pad: 1, collider: 2 });
      G.rocket = 1;
      setTech(lateTech); G.tech.effRes = 12; G.tech.effSci = 4; G.tech.effEnergy = 10;
      setPlaces(PLACE_ORDER); for (const h in HELIOS) G.helios[h] = true;
      for (const m of MONUMENT_ORDER) G.monuments[m] = MONUMENTS[m].floor === 1 ? 2 : (kind === 'late' ? (m === 'signal' ? 2 : 0) : 2);
      G.dyson.rings = 2; G.dyson.swarms = kind === 'late' ? 0 : 1; G.dyson.segments = 60;
      for (const r of RES) G.store[r] = 16;
      if (kind !== 'late') {
        G.inter.comms.breakthrough = 1; G.inter.comms.radar = 12; G.inter.starship = true;
        for (const k in STARSHIP_PARTS) G.inter.parts[k] = STARSHIP_PARTS[k].need;
        Object.assign(G.inter.ships, { scout: 6, lancer: 4, corvette: 4, cruiser: 2, dreadnought: 1 });
        Object.assign(G.inter.active, G.inter.ships);
        STAR_ORDER.slice(0, 12).forEach((id, i) => { G.inter.stars[id] = { explored: true, spied: i < 8, owned: i < 4 }; });
        G.dyson.spheres = 1; G.victory = true;
      }
      if (kind === 'ascended') {
        Object.assign(G.prestige, { dm: 42, dmTotal: 120, rebirths: 2, upgrades: { dmBoost: true, ironGrip: true, headStart: true, endowment: true, bulkContracts: true, refinery: true, tier5: true, patron1: true } });
        for (const f of FAMILY_ORDER) { const t = FAMILIES[f].tiers; if (t.length === 5) G.count[t[4]] = 2; }
      }
    }
    Economy.recompute();
    for (const r of RES) G.res[r] = Math.min(G.cap[r], G.cap[r] === Infinity ? 1e6 : G.cap[r] * 0.6);
    Economy.checkProgress(true);
    Economy.checkAchievements(true);
  }

  function showFatal(err) {
    console.error(err);
    const el = document.createElement('div');
    el.style.cssText = 'position:fixed;inset:0;display:grid;place-items:center;background:#05070d;color:#ffb4b4;font:16px system-ui;z-index:99;padding:24px;text-align:center';
    el.textContent = 'Space Foundry could not start: ' + (err && err.message ? err.message : err) + ' (WebGL required)';
    document.body.appendChild(el);
  }

  let saveTimer = null;
  function scheduleAutosave(noSave) {
    if (saveTimer) { clearInterval(saveTimer); saveTimer = null; }
    const s = Settings.get('autosave');
    if (noSave || !s) return;
    saveTimer = setInterval(() => Economy.save(), s * 1000);
  }

  function boot() {
    try {
      World.init(document.getElementById('scene'));
      FX.init(World.scene);
      Machines.init();
      Space.init();
      Interstellar.init();
      if (typeof Admin !== 'undefined') Admin.init();
      HUD.init();
    } catch (e) { showFatal(e); return; }

    const demo = QS.get('demo');
    const noSave = !!demo || IS_TEST || QS.has('nosave');
    let offline = null;
    if (QS.has('reset')) { try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* ignore */ } }
    if (demo) applyDemo(demo);
    else if (!IS_TEST) offline = Economy.load();
    Economy.recompute();
    Economy.checkProgress(true);
    Bus.emit('load', { fromSave: !!offline, demo: demo || null });
    if (offline && offline.away > 30) Bus.emit('offline', offline);

    if (QS.has('view') && World.setView) World.setView(QS.get('view'), true);
    const sim = parseFloat(QS.get('sim') || '0');
    if (sim > 0) simulate(sim);
    else World.render();

    scheduleAutosave(noSave);
    Bus.on('settings', (e) => { if (e.key === 'autosave') scheduleAutosave(noSave); });
    if (!noSave) {
      addEventListener('beforeunload', () => { if (Settings.get('autosave')) Economy.save(); });
      document.addEventListener('visibilitychange', () => { if (document.hidden && Settings.get('autosave')) Economy.save(); });
    }
    booted = true;
    clock.getDelta();
    requestAnimationFrame(frame);
    const loader = document.getElementById('loader');
    if (loader) { loader.classList.add('hidden'); setTimeout(() => loader.remove(), 900); }
    Bus.emit('ready', {});
    if (IS_TEST && typeof runTests === 'function') runTests();
  }

  return { boot, step, simulate, applyDemo, get booted() { return booted; } };
})();

window.OF = {
  VERSION, G, Economy, Settings, World, Machines, Space, Interstellar, HUD, FX, Tweens, Bus, UI,
  RES, RES_INFO, BUILDINGS, FAMILIES, TECHS, PLACES, MONUMENTS, HELIOS, DYSON, STARS, FACTIONS, SHIPS, UPGRADES, ACHIEVEMENTS, GOALS,
  step: Main.step, simulate: Main.simulate, demo: (k) => { Main.applyDemo(k); Bus.emit('load', { demo: k }); },
  /** debug: fill every resource to cap (optionally raise every storage level first) */
  cheat(storageLevels = 0) {
    for (const r of RES) if (!RES_INFO[r].noStore) G.store[r] += storageLevels;
    Economy.recompute();
    for (const r of RES) G.res[r] = G.cap[r] === Infinity ? Math.max(G.res[r], 1e9) : G.cap[r];
    Economy.checkProgress();
    if (storageLevels) for (const r of RES) if (!RES_INFO[r].noStore) Bus.emit('storage', { res: r, level: G.store[r] });
  },
};

Main.boot();
