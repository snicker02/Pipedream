/*!
 * Pipedream v2.11.0 — fly through a generative pen-and-ink machine in 3D
 * (tubes, cables, turned parts, starbursts and eyes that watch you). WebGL1, no dependencies.
 * Inspired by art by Shaun Ford, who made the original drawing.
 * MIT License — Copyright (c) 2026 Brad Stefanov (snicker02)
 */
(function () {
  'use strict';
  var VERSION = '2.12.1';

  /* ================= random ================= */
  var R = Math.random;
  function mulberry(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function rnd(a, b) { return b === undefined ? R() * a : a + R() * (b - a); }
  function ri(a, b) { return Math.floor(rnd(a, b + 1)); }
  function pick(arr) { return arr[Math.floor(R() * arr.length)]; }
  function chance(p) { return R() < p; }
  function wpick(obj) { var t = 0, k; for (k in obj) t += obj[k]; var x = R() * t; for (k in obj) { x -= obj[k]; if (x <= 0) return k; } return k; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* ================= vectors / matrices ================= */
  function vadd(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function vsub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function vmul(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function vmad(a, b, s) { return [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s]; }
  function vdot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function vcross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function vlen(a) { return Math.hypot(a[0], a[1], a[2]); }
  function vnorm(a) { var l = vlen(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
  function vdist(a, b) { return vlen(vsub(a, b)); }
  function perp(v) { var a = Math.abs(v[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]; return vnorm(vcross(v, a)); }
  function randDir() { var z = rnd(-1, 1), t = rnd(Math.PI * 2), r = Math.sqrt(1 - z * z); return [r * Math.cos(t), z, r * Math.sin(t)]; }
  function randPerp(d) { var p = perp(d), q = vcross(d, p), a = rnd(Math.PI * 2); return vadd(vmul(p, Math.cos(a)), vmul(q, Math.sin(a))); }

  function perspective(fovy, asp, n, f) {
    var t = 1 / Math.tan(fovy / 2), m = new Float64Array(16);
    m[0] = t / asp; m[5] = t; m[10] = (f + n) / (n - f); m[11] = -1; m[14] = 2 * f * n / (n - f);
    return m;
  }
  function lookAt(e, c, up) {
    var z = vnorm(vsub(e, c)), x = vnorm(vcross(up, z)), y = vcross(z, x), m = new Float64Array(16);
    m[0] = x[0]; m[4] = x[1]; m[8] = x[2]; m[12] = -vdot(x, e);
    m[1] = y[0]; m[5] = y[1]; m[9] = y[2]; m[13] = -vdot(y, e);
    m[2] = z[0]; m[6] = z[1]; m[10] = z[2]; m[14] = -vdot(z, e);
    m[15] = 1; return m;
  }
  function mmul(a, b) {
    var o = new Float64Array(16);
    for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) {
      var s = 0; for (var k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s;
    }
    return o;
  }
  var IDENT = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

  /* ================= mesh builder (16-bit index chunks for WebGL1) ================= */
  // vertex: position 3, normal 3, uv 2, material 1 (0 paper + hatching, 1 solid ink, 2 darker hatching)
  function Builder() { this.chunks = []; this.newChunk(); }
  Builder.prototype.newChunk = function () { this.cur = { v: [], i: [], n: 0 }; this.chunks.push(this.cur); };
  Builder.prototype.ensure = function (nv) { if (this.cur.n + nv > 65000) this.newChunk(); };
  // the material float also carries the part's material slot (0-7) for the solid look: kind + 4 * slot
  Builder.prototype.vert = function (p, n, u, v, m) { var c = this.cur; c.v.push(p[0], p[1], p[2], n[0], n[1], n[2], u, v, m + 4 * (this.slot || 0)); return c.n++; };
  Builder.prototype.tri = function (a, b, c) { this.cur.i.push(a, b, c); };
  Builder.prototype.tris = function () { var t = 0; this.chunks.forEach(function (c) { t += c.i.length / 3; }); return t; };

  // a rows x cols surface, wrapped around (cols+1 columns so uv seams stay clean); split into chunks as needed
  function grid(B, rows, cols, fn, mat) {
    var maxRows = Math.max(2, Math.floor(60000 / (cols + 1)));
    for (var r0 = 0; r0 < rows - 1; r0 += maxRows - 1) {
      var r1 = Math.min(rows - 1, r0 + maxRows - 1), nr = r1 - r0 + 1;
      B.ensure(nr * (cols + 1));
      var base = B.cur.n;
      for (var i = r0; i <= r1; i++) for (var j = 0; j <= cols; j++) { var q = fn(i, j); B.vert(q[0], q[1], q[2], q[3], mat); }
      for (var a = 0; a < nr - 1; a++) for (var b = 0; b < cols; b++) {
        var k = base + a * (cols + 1) + b, l = k + cols + 1;
        B.tri(k, l, k + 1); B.tri(k + 1, l, l + 1);
      }
    }
  }
  function disc(B, c, ax, N, Bv, r, cols, mat, sign) {
    B.ensure(cols + 2);
    var n = vmul(ax, sign), ctr = B.vert(c, n, 0, 0, mat);
    for (var j = 0; j <= cols; j++) {
      var a = j / cols * Math.PI * 2;
      B.vert(vadd(c, vadd(vmul(N, Math.cos(a) * r), vmul(Bv, Math.sin(a) * r))), n, r, a * r, mat);
    }
    for (var k = 0; k < cols; k++) B.tri(ctr, ctr + 1 + k, ctr + 2 + k);
  }

  // tube along a centre line with parallel-transport frames; rf(i) radius per sample
  function tube(B, P, rf, o) {
    o = o || {}; var n = P.length; if (n < 2) return null;
    var seg = o.seg || 8, mat = o.mat || 0;
    var T = [], N = [], Bn = [], S = [0], i;
    for (i = 0; i < n; i++) {
      T.push(vnorm(vsub(P[Math.min(i + 1, n - 1)], P[Math.max(i - 1, 0)])));
      if (i) S.push(S[i - 1] + vdist(P[i], P[i - 1]));
    }
    N[0] = perp(T[0]);
    for (i = 1; i < n; i++) { var q = vsub(N[i - 1], vmul(T[i], vdot(N[i - 1], T[i]))); N[i] = vlen(q) < 1e-5 ? perp(T[i]) : vnorm(q); }
    for (i = 0; i < n; i++) Bn.push(vcross(T[i], N[i]));
    var R0 = rf(0);
    grid(B, n, seg, function (i, j) {
      var a = j / seg * Math.PI * 2, d = vadd(vmul(N[i], Math.cos(a)), vmul(Bn[i], Math.sin(a))), r = rf(i);
      var i0 = Math.max(i - 1, 0), i1 = Math.min(i + 1, n - 1), ds = (S[i1] - S[i0]) || 1, slope = (rf(i1) - rf(i0)) / ds;
      return [vmad(P[i], d, r), vnorm(vsub(d, vmul(T[i], slope))), S[i], a * R0];
    }, mat);
    return { T: T, N: N, B: Bn, S: S };
  }
  function sphere(B, c, r, mat, rows, cols) {
    rows = rows || 10; cols = cols || 14;
    grid(B, rows + 1, cols, function (i, j) {
      var th = i / rows * Math.PI, ph = j / cols * Math.PI * 2;
      var d = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
      return [vmad(c, d, r), d, th * r, ph * r];
    }, mat);
  }
  function box(B, c, X, Y, Z, h, mat) {
    var axes = [[X, Y, Z, h[0], h[1], h[2]], [Y, Z, X, h[1], h[2], h[0]], [Z, X, Y, h[2], h[0], h[1]]];
    axes.forEach(function (A) {
      [-1, 1].forEach(function (s) {
        var n = vmul(A[0], s), fc = vmad(c, A[0], A[3] * s);
        B.ensure(4); var b0 = B.cur.n;
        [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (k) {
          B.vert(vadd(fc, vadd(vmul(A[1], A[4] * k[0]), vmul(A[2], A[5] * k[1]))), n, (k[0] + 1) * A[4], (k[1] + 1) * A[5], mat);
        });
        B.tri(b0, b0 + 1, b0 + 2); B.tri(b0 + 1, b0 + 3, b0 + 2);
      });
    });
  }

  // a squashed sphere along the axes X, Y, Z (unit, at right angles) with radii s
  function ellipsoid(B, c, X, Y, Z, s, mat, rows, cols) {
    rows = rows || 12; cols = cols || 18;
    grid(B, rows + 1, cols, function (i, j) {
      var th = i / rows * Math.PI, ph = j / cols * Math.PI * 2;
      var u = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
      var p = vadd(c, vadd(vadd(vmul(X, u[0] * s[0]), vmul(Y, u[1] * s[1])), vmul(Z, u[2] * s[2])));
      var n = vnorm(vadd(vadd(vmul(X, u[0] / s[0]), vmul(Y, u[1] / s[1])), vmul(Z, u[2] / s[2])));
      return [p, n, th * s[1], ph * s[0]];
    }, mat);
  }
  function frameOf(ax) { var X = perp(ax); return [X, ax, vcross(X, ax)]; }

  /* ---------- turned parts: a stack of profile pieces along an axis ---------- */
  function lathe(B, o, ax, parts, mat, cols) {
    cols = cols || 20; mat = mat || 0;
    var N = perp(ax), Bv = vcross(ax, N), pos = 0;
    parts.forEach(function (pt) {
      var m = pt.bulge ? 10 : 1, start = pos;
      function rad(t) { return Math.max(0.02, pt.r0 + (pt.r1 - pt.r0) * t + (pt.bulge || 0) * Math.sin(Math.PI * t)); }
      grid(B, m + 1, cols, function (i, j) {
        var t = i / m, a = j / cols * Math.PI * 2, d = vadd(vmul(N, Math.cos(a)), vmul(Bv, Math.sin(a))), r = rad(t);
        var slope = (rad(Math.min(1, t + 0.01)) - rad(Math.max(0, t - 0.01))) / (0.02 * pt.len || 1);
        return [vmad(vmad(o, ax, start + pt.len * t), d, r), vnorm(vsub(d, vmul(ax, slope))), start + pt.len * t, a * r];
      }, mat);
      if (pt.cap0 !== false && rad(0) > 0.05) disc(B, vmad(o, ax, start), ax, N, Bv, rad(0), cols, mat, -1);
      if (pt.cap1 !== false && rad(1) > 0.05) disc(B, vmad(o, ax, start + pt.len), ax, N, Bv, rad(1), cols, mat, 1);
      pos += pt.len;
    });
    return { end: vmad(o, ax, pos), len: pos, N: N, B: Bv };
  }
  var PART = {
    stem: function (b) { var r = b * rnd(0.45, 0.65); return [{ len: b * rnd(1.6, 5), r0: r, r1: r }]; },
    disc: function (b) { var r = b * rnd(1.3, 2); return [{ len: b * rnd(0.45, 0.9), r0: r, r1: r }]; },
    cone: function (b) { var w = b * rnd(1.2, 1.7), l = b * rnd(1.6, 3.6); return chance(0.5) ? [{ len: l, r0: w, r1: b * 0.45 }] : [{ len: l, r0: b * 0.45, r1: w }]; },
    bulb: function (b) { return [{ len: b * rnd(2, 3.6), r0: b * 0.5, r1: b * 0.5, bulge: b * rnd(0.5, 0.9) }]; },
    rings: function (b) { var k = ri(3, 6), o = []; for (var i = 0; i < k; i++) { o.push({ len: b * 0.42, r0: b * 1.15, r1: b * 1.15 }); o.push({ len: b * 0.24, r0: b * 0.8, r1: b * 0.8 }); } return o; },
    collar: function (b) { var r = b * rnd(0.95, 1.15); return [{ len: b * rnd(0.7, 1.3), r0: r, r1: r }]; }
  };
  function spindleParts(b, total) {
    var parts = [{ len: b * 0.7, r0: b * 0.75, r1: b * 0.75 }], len = b * 0.7;
    while (len < total) {
      var ps = PART[wpick({ stem: 3, disc: 1.4, cone: 1.4, bulb: 1, rings: 1, collar: 1.2 })](b);
      ps.forEach(function (p) { parts.push(p); len += p.len; });
    }
    parts.push({ len: b * 0.7, r0: b * 0.75, r1: b * 0.75 });
    return parts;
  }

  /* ================= the machine ================= */
  var S = {};                       // kit values
  var W = 60, H = 36;               // half extents of the world box
  var B, ports, occ, eyes = [], glidePath = [[0, 0, 0], [0, 0, -1]], flows = [], crawlers = [];
  var sockets = [], cols3 = [], movers = [];
  // records the rest of the app needs: pipe paths (pulses, crawlers), pokeable devices, lights, steam vents, plugs (sparks)
  var paths = [], devs = [], lights = [], emitters = [], plugs = [], curDev = null, genI = 0, genJ = 0, dens = 1, areas = [];
  function addEye(e) { e.dev = curDev; eyes.push(e); if (curDev) (curDev.eyes = curDev.eyes || []).push(e); }
  function light(p, r, c) { lights.push({ p: p, r: r, c: c || [1, 0.78, 0.45] }); }
  function vent(p, d, rate, puff) { emitters.push({ p: p, d: d, rate: rate, puff: puff || 0, acc: rnd(1), k: themeAt(p) === 'sea' ? 2 : 0 }); }   // under water, steam becomes bubbles
  // a point inside a device's fixed body where loose pipes and cables can plug in
  function socket(dev, p) { sockets.push({ p: p, dev: dev }); }
  // parts that move: built into their own mesh, drawn with a model matrix every frame
  function mover(def, fn) { var save = B, mb = new Builder(); mb.slot = save.slot; B = mb; try { fn(); } finally { B = save; } def.b = mb; def.ph = rnd(7); def.t = 0; def.boost = 0; def.spinA = 0; def.spinV = 0; movers.push(def); if (curDev) curDev.movers.push(def); return def; }

  function inside(p, m) { return Math.abs(p[0]) < W - m && Math.abs(p[2]) < W - m && Math.abs(p[1]) < H - m; }
  function free(p, r) {
    if (!inside(p, r * 0.5)) return false;
    for (var i = 0; i < occ.length; i++) if (vdist(p, occ[i].p) < (r + occ[i].r) * 0.72) return false;
    return true;
  }
  function port(dev, p, d, r) { ports.push({ p: p, d: vnorm(d), r: r, dev: dev, used: false }); }

  function devSpindle(id, p) {
    var ax = randDir(), len = rnd(8, 16), b = rnd(0.7, 1.2), o = vmad(p, ax, -len / 2);
    var L = lathe(B, o, ax, spindleParts(b, len));
    socket(id, p);
    port(id, o, vmul(ax, -1), b * 0.62); port(id, L.end, ax, b * 0.62);
    if (chance(0.35)) port(id, vmad(p, L.N, b * 1.1), L.N, b * 0.45);
  }
  function devEye(id, p) {
    var ax = vnorm(vadd([0, 1.2, 0], randDir())), er = rnd(1.5, 2.8), b = rnd(0.55, 0.8), stalk = rnd(3, 7);
    var base = vmad(p, ax, -(stalk + er) / 2);
    var parts = [{ len: b * 0.8, r0: b * 0.8, r1: b * 0.8 }].concat(chance(0.5) ? PART.rings(b) : PART.stem(b));
    var used = parts.reduce(function (s, q) { return s + q.len; }, 0);
    parts.push({ len: Math.max(0.8, stalk - used - 1.2), r0: b * 0.55, r1: b * 0.55 });
    parts.push({ len: 1.3, r0: b * 0.6, r1: er * 0.8 });
    var L = lathe(B, base, ax, parts);
    var c = vmad(L.end, ax, er * 0.55);
    addEye({ c: c, r: er, rest: ax, look: ax.slice(), seed: rnd(100) });
    socket(id, vmad(base, ax, 0.4));
    port(id, base, vmul(ax, -1), b * 0.6);
  }
  function devStar(id, p) {
    var n = ri(10, 18);
    sphere(B, p, 0.9, 0);
    for (var i = 0; i < n; i++) {
      var d = randDir();
      if (chance(0.3)) lathe(B, vmad(p, d, 0.5), d, [{ len: rnd(4, 9), r0: rnd(0.35, 0.55), r1: 0.03 }], 0, 10);
      else {
        var len = rnd(3, 9), e = vmad(p, d, 0.9 + len);
        tube(B, [vmad(p, d, 0.8), e], function () { return 0.07; }, { seg: 4, mat: 1 });
        if (chance(0.5)) sphere(B, e, 0.25, 0, 6, 8);
      }
    }
    socket(id, p);
    port(id, p, randDir(), 0.4); if (chance(0.6)) port(id, p, randDir(), 0.4);
  }
  function devBox(id, p) {
    var yaw = rnd(Math.PI * 2), tilt = rnd(-0.3, 0.3);
    var X = vnorm([Math.cos(yaw), tilt, Math.sin(yaw)]), Z = vnorm(vcross(X, [0, 1, 0])), Y = vcross(Z, X);
    var h = [rnd(1.2, 2.6), rnd(1.2, 2.6), rnd(1.2, 2.6)];
    box(B, p, X, Y, Z, h, chance(0.3) ? 2 : 0);
    var rr = Math.min(h[0], h[1]) * 0.35;
    lathe(B, vmad(p, Z, h[2]), Z, [{ len: 0.3, r0: rr, r1: rr }], 0, 12);
    socket(id, p);
    port(id, vmad(p, Y, -h[1]), vmul(Y, -1), rnd(0.45, 0.7));
    port(id, vmad(p, Y, h[1]), Y, rnd(0.4, 0.6));
    if (chance(0.6)) port(id, vmad(p, X, -h[0]), vmul(X, -1), rnd(0.4, 0.65));
  }
  function devTassel(id, p) {
    var ax = randDir(), b = rnd(0.55, 0.8), o = vmad(p, ax, -2.5);
    var parts = [{ len: b, r0: b, r1: b }].concat(PART.rings(b)).concat([{ len: b * 1.3, r0: b * 1.1, r1: b * 1.7 }]);
    var L = lathe(B, o, ax, parts), F = frameOf(ax);
    for (var i = 0, k = ri(6, 11); i < k; i++) {   // petals: every wire loops out and back into the collar
      var a = i / k * Math.PI * 2 + rnd(-0.2, 0.2), side = vadd(vmul(F[0], Math.cos(a)), vmul(F[2], Math.sin(a))), tw = vcross(ax, side);
      var len = rnd(3, 8), w = rnd(0.5, 1.4), root = vmad(L.end, side, b * 0.6);
      var tip = vmad(vmad(L.end, ax, len * 0.55), side, len * 0.8);
      var cp = [vmad(root, tw, -b * 0.3), vmad(vmad(vmad(L.end, ax, len * 0.3), side, len * 0.45), tw, -w), tip, vmad(vmad(vmad(L.end, ax, len * 0.3), side, len * 0.45), tw, w), vmad(root, tw, b * 0.3)];
      tube(B, resample(catmull(cp, 10), 0.15), function () { return 0.12; }, { seg: 5 });
      if (chance(0.5)) sphere(B, tip, 0.24, 0, 6, 8);
    }
    socket(id, vmad(o, ax, b * 0.5));
    port(id, o, vmul(ax, -1), b * 0.7);
  }
  function devValve(id, p) {
    var b = rnd(0.6, 0.85), up = [0, 1, 0];
    var body = [{ len: b * 0.8, r0: b * 1.2, r1: b * 1.2 }, { len: b * 2.2, r0: b, r1: b, bulge: b * 0.35 }, { len: b * 0.5, r0: b * 1.3, r1: b * 1.3 }, { len: b * 1.4, r0: b * 0.35, r1: b * 0.35 }];
    var L = lathe(B, vmad(p, up, -2), up, body);
    var yaw = rnd(Math.PI * 2), X = [Math.cos(yaw), 0, Math.sin(yaw)], Z = vcross(X, up), hw = rnd(1.6, 2.6);
    lathe(B, vmad(L.end, X, -hw), X, [{ len: 0.5, r0: 0.3, r1: 0.3, bulge: 0.18 }, { len: hw * 2 - 1, r0: 0.17, r1: 0.17 }, { len: 0.5, r0: 0.3, r1: 0.3, bulge: 0.18 }], 0, 8);
    var s0 = vmad(p, up, -0.6), tipP = vmad(vmad(s0, Z, b * 2.7), up, -2.6);
    tube(B, catmull([s0, vmad(s0, Z, b * 2), vmad(vmad(s0, Z, b * 2.6), up, -1.4), tipP], 8), function () { return b * 0.42; }, { seg: 10 });
    vent(vmad(p, up, 0.2), up, 0, 1);
    var sl = B.slot; B.slot = 3;   // a drop that keeps falling from the tap
    mover({ type: 'drip', axis: [0, -1, 0], dist: 3.5, freq: 0.7 }, function () { ellipsoid(B, vmad(tipP, up, -0.45), [1, 0, 0], up, [0, 0, 1], [0.22, 0.32, 0.22], 0, 8, 10); });
    B.slot = sl;
    socket(id, vmad(p, up, -1.5));
    port(id, vmad(vmad(p, up, -1), X, -b), vmul(X, -1), b * 0.6);
    port(id, vmad(p, up, -2), [0, -1, 0], b * 0.6);
  }
  function devCone(id, p) {
    var ax = randDir(), b = rnd(0.9, 1.5), o = vmad(p, ax, -3);
    lathe(B, o, ax, [{ len: b * 0.5, r0: b * 0.9, r1: b * 0.9 }, { len: rnd(4, 7), r0: b * 1.6, r1: 0.03 }], chance(0.4) ? 2 : 0, 6);
    socket(id, vmad(o, ax, 0.25));
    port(id, o, vmul(ax, -1), b * 0.5);
  }

  /* ---------- quirky objects ---------- */
  function yawFrame() { var a = rnd(Math.PI * 2), X = [Math.cos(a), 0, Math.sin(a)], up = [0, 1, 0]; return [X, up, vcross(X, up)]; }
  function at(p, X, x, Y, y, Z, z) { var q = vmad(p, X, x); if (Y) q = vmad(q, Y, y); return Z ? vmad(q, Z, z) : q; }
  function withSlot(s, fn) { var sl = B.slot; B.slot = s; fn(); B.slot = sl; }

  function devKettle(id, p) {   // a teapot puffing steam
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2], base = vmad(p, up, -2);
    lathe(B, base, up, [{ len: 0.3, r0: 2, r1: 2 }, { len: 2.8, r0: 2, r1: 1.4, bulge: 0.8 }, { len: 0.6, r0: 1.4, r1: 0.9 }, { len: 0.3, r0: 1, r1: 1 }, { len: 0.4, r0: 0.25, r1: 0.25 }, { len: 0.5, r0: 0.35, r1: 0.35, bulge: 0.15 }]);
    var sp = resample(catmull([at(p, X, 1.7, up, -0.9), at(p, X, 2.8, up, -0.4), at(p, X, 3.6, up, 0.6), at(p, X, 4.2, up, 1.4)], 10), 0.2), n = sp.length;
    tube(B, sp, function (i) { return 0.45 - 0.2 * i / (n - 1); }, { seg: 10 });
    tube(B, resample(catmull([at(p, X, -1.5, up, 0.6), at(p, X, -2.9, up, 0.4), at(p, X, -3.0, up, -0.8), at(p, X, -1.8, up, -1.4)], 10), 0.2), function () { return 0.22; }, { seg: 8 });
    var tip = sp[n - 1]; vent(tip, vnorm(vsub(sp[n - 1], sp[n - 3])), 9);
    withSlot(4, function () {
      mover({ type: 'bob', c: p, axis: up, amp: 0.35, freq: 1.3 }, function () {
        sphere(B, vmad(tip, up, 0.8), 0.4, 0, 8, 10); sphere(B, at(tip, up, 1.5, X, 0.3), 0.55, 0, 8, 10); sphere(B, at(tip, up, 2.4, X, -0.1), 0.72, 0, 8, 12);
      });
    });
    socket(id, p);
    port(id, base, [0, -1, 0], 0.6); port(id, vmad(p, Z, -1.8), vmul(Z, -1), 0.45);
  }
  function devHorn(id, p) {   // a gramophone horn with a crank that turns
    var ax = randDir(), F = frameOf(ax), o = vmad(p, ax, -3.5);
    var parts = [{ len: 1.2, r0: 0.5, r1: 0.5 }, { len: 0.5, r0: 0.8, r1: 0.8 }, { len: 1.5, r0: 0.35, r1: 0.35 }], r = 0.35;
    for (var k = 0; k < 7; k++) { var r1 = r * 1.45; parts.push({ len: 0.75, r0: r, r1: r1, cap0: false, cap1: false }); r = r1; }
    parts.push({ len: 0.15, r0: r, r1: r * 1.06, cap0: false, cap1: false });
    lathe(B, o, ax, parts, 0, 28);
    var bc = vmad(o, ax, -1.3);
    withSlot(7, function () { box(B, bc, F[0], ax, F[2], [1.4, 1.2, 1.4], 0); });
    var cc = vmad(bc, F[0], 1.5);
    lathe(B, vmad(bc, F[0], 1.4), F[0], [{ len: 0.3, r0: 0.25, r1: 0.25 }]);
    mover({ type: 'spin', c: cc, axis: F[0], speed: 2.2 }, function () {
      tube(B, [cc, vmad(cc, F[2], 1.3)], function () { return 0.12; }, { seg: 6 });
      lathe(B, vmad(cc, F[2], 1.3), F[0], [{ len: 0.8, r0: 0.2, r1: 0.2, bulge: 0.1 }], 0, 10);
    });
    socket(id, bc);
    port(id, vmad(bc, ax, -1.2), vmul(ax, -1), 0.5);
  }
  function devDuck(id, p) {   // a bobbing rubber duck on a pedestal
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2], base = vmad(p, up, -3.4);
    lathe(B, base, up, [{ len: 0.4, r0: 0.9, r1: 0.9 }, { len: 1.4, r0: 0.3, r1: 0.3 }, { len: 0.25, r0: 1.1, r1: 1.1 }]);
    mover({ type: 'bob', c: p, axis: up, amp: 0.22, freq: 1.7 }, function () {
      ellipsoid(B, p, X, up, Z, [2.2, 1.35, 1.6]);
      lathe(B, at(p, X, -1.8, up, 0.3), vnorm(vadd(vmul(X, -1), up)), [{ len: 1.1, r0: 0.7, r1: 0.05 }], 0, 12);
      var head = at(p, X, 1.3, up, 1.65);
      sphere(B, head, 1.05, 0, 12, 16);
      [-1, 1].forEach(function (s) {
        ellipsoid(B, at(p, X, -0.1, up, 0.25, Z, 1.45 * s), X, up, Z, [1.2, 0.6, 0.25]);
        sphere(B, at(head, X, 0.72, up, 0.38, Z, 0.45 * s), 0.15, 1, 6, 8);
      });
      withSlot(3, function () { ellipsoid(B, at(head, X, 1.05, up, -0.15), X, up, Z, [0.65, 0.18, 0.45]); });
    });
    socket(id, vmad(base, up, 0.8));
    port(id, base, [0, -1, 0], 0.5);
  }
  function devGear(id, p) {   // a spinning cog on an axle
    var ax = randDir(), F = frameOf(ax), R = rnd(2, 3.2);
    lathe(B, vmad(p, ax, -2.6), ax, [{ len: 0.4, r0: 0.55, r1: 0.55 }, { len: 4.4, r0: 0.3, r1: 0.3 }, { len: 0.4, r0: 0.55, r1: 0.55 }]);
    mover({ type: 'spin', c: p, axis: ax, speed: rnd(0.5, 1.3) * (chance(0.5) ? 1 : -1) }, function () {
      lathe(B, vmad(p, ax, -0.35), ax, [{ len: 0.7, r0: R, r1: R }], 0, 40);
      lathe(B, vmad(p, ax, -0.7), ax, [{ len: 1.4, r0: 0.75, r1: 0.75 }]);
      for (var i = 0, n = Math.round(R * 5); i < n; i++) {
        var a = i / n * Math.PI * 2, d = vadd(vmul(F[0], Math.cos(a)), vmul(F[2], Math.sin(a)));
        box(B, vmad(p, d, R + 0.22), d, ax, vnorm(vcross(d, ax)), [0.3, 0.34, 0.24], 0);
      }
      for (var h = 0; h < 4; h++) { var hd = vadd(vmul(F[0], Math.cos(h * 1.571)), vmul(F[2], Math.sin(h * 1.571))); lathe(B, vmad(vmad(p, hd, R * 0.6), ax, -0.4), ax, [{ len: 0.8, r0: R * 0.18, r1: R * 0.18 }], 2, 12); }
    });
    socket(id, vmad(p, ax, 2));
    port(id, vmad(p, ax, -2.6), vmul(ax, -1), 0.45); port(id, vmad(p, ax, 2.6), ax, 0.45);
  }
  function devPropeller(id, p) {   // a whirring propeller
    var ax = randDir(), F = frameOf(ax), o = vmad(p, ax, -3.2);
    lathe(B, o, ax, [{ len: 0.6, r0: 0.9, r1: 0.9 }, { len: 1.8, r0: 0.45, r1: 0.45 }, { len: 0.7, r0: 0.75, r1: 0.5 }]);
    var nb = ri(2, 4), pitch = rnd(0.3, 0.6);
    mover({ type: 'spin', c: p, axis: ax, speed: rnd(5, 9) }, function () {
      lathe(B, vmad(p, ax, -0.3), ax, [{ len: 0.4, r0: 0.6, r1: 0.6 }, { len: 0.9, r0: 0.55, r1: 0.05, bulge: 0.15 }], 0, 16);
      for (var i = 0; i < nb; i++) {
        var a = i / nb * Math.PI * 2, d = vadd(vmul(F[0], Math.cos(a)), vmul(F[2], Math.sin(a))), tg = vcross(ax, d);
        var Yb = vnorm(vadd(vmul(tg, Math.cos(pitch)), vmul(ax, Math.sin(pitch))));
        ellipsoid(B, vmad(p, d, 1.7), d, Yb, vcross(d, Yb), [1.55, 0.5, 0.1], 0, 8, 14);
      }
    });
    socket(id, vmad(o, ax, 1.4));
    port(id, o, vmul(ax, -1), 0.55);
  }
  function devBulb(id, p) {   // a glowing light bulb
    var ax = randDir(), F = frameOf(ax), o = vmad(p, ax, -1.9);
    withSlot(chance(0.5) ? 0 : 3, function () { lathe(B, o, ax, PART.rings(0.55).concat([{ len: 0.35, r0: 0.55, r1: 0.75 }])); });
    ellipsoid(B, vmad(p, ax, 0.8), F[0], ax, F[2], [1.2, 1.55, 1.2], 3, 14, 20); light(vmad(p, ax, 0.8), 18);
    socket(id, vmad(o, ax, 0.4));
    port(id, o, vmul(ax, -1), 0.45);
  }
  function devPlunger(id, p) {   // a plunger that wobbles: boing
    var ax = randDir(), o = vmad(p, ax, -3.2);
    sphere(B, o, 0.5, 0, 10, 12);
    mover({ type: 'swing', c: o, axis: perp(ax), amp: 0.22, freq: 2.4 }, function () {
      lathe(B, vmad(o, ax, 0.3), ax, [{ len: 4.8, r0: 0.2, r1: 0.2 }], 0, 10);
      withSlot(6, function () { lathe(B, vmad(o, ax, 5), ax, [{ len: 0.4, r0: 0.3, r1: 0.5 }, { len: 1.3, r0: 0.5, r1: 1.7, bulge: 0.35, cap1: false }], 0, 24); });
    });
    socket(id, o);
    port(id, o, vmul(ax, -1), 0.4);
  }
  function devSpring(id, p) {   // a spring with a bouncing ball
    var ax = vnorm(vmad([0, 1, 0], randDir(), 0.4)), F = frameOf(ax), o = vmad(p, ax, -3), pts = [], turns = 8;
    lathe(B, o, ax, [{ len: 0.4, r0: 1.4, r1: 1.4 }]);
    for (var i = 0; i <= 240; i++) { var t = i / 240, a = t * turns * Math.PI * 2; pts.push(vadd(vmad(o, ax, 0.4 + 4.5 * t), vadd(vmul(F[0], Math.cos(a) * 0.9), vmul(F[2], Math.sin(a) * 0.9)))); }
    withSlot(3, function () { tube(B, pts, function () { return 0.13; }, { seg: 6 }); });
    mover({ type: 'bounce', c: p, axis: ax, amp: 1.6, freq: 2.6 }, function () { sphere(B, vmad(o, ax, 5.85), 0.9, 0, 12, 16); });
    socket(id, vmad(o, ax, 0.2));
    port(id, o, vmul(ax, -1), 0.5);
  }
  function devBell(id, p) {   // a bell with a swinging clapper
    var up = [0, 1, 0], o = vmad(p, up, 2.2), X = randPerp(up);
    lathe(B, o, [0, -1, 0], [{ len: 0.5, r0: 0.3, r1: 0.3, bulge: 0.2 }, { len: 0.4, r0: 0.9, r1: 0.9 }, { len: 2.6, r0: 0.9, r1: 2.0, bulge: 0.35, cap1: false }, { len: 0.25, r0: 2.0, r1: 2.2, cap0: false, cap1: false }], 0, 28);
    var piv = vmad(o, up, -0.9);
    withSlot(7, function () {
      mover({ type: 'swing', c: piv, axis: X, amp: 0.4, freq: 1.8 }, function () {
        tube(B, [piv, vmad(piv, up, -2.3)], function () { return 0.08; }, { seg: 6 });
        sphere(B, vmad(piv, up, -2.6), 0.45, 0, 10, 12);
      });
    });
    socket(id, vmad(o, up, -0.6));
    port(id, o, up, 0.4);
  }
  function devNose(id, p) {   // a face: big nose, curly moustache, top hat and two googly eyes
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2];
    ellipsoid(B, p, X, up, Z, [1.3, 1.1, 1.0]);
    [-1, 1].forEach(function (s) {
      sphere(B, at(p, X, 1.0, up, -0.55, Z, 0.4 * s), 0.2, 1, 6, 8);
      addEye({ c: at(p, X, 0.2, up, 1.45, Z, 0.85 * s), r: 0.75, rest: X, look: X.slice(), seed: rnd(100) });
      withSlot(6, function () {
        var m = resample(catmull([at(p, X, 0.95, up, -0.9, Z, 0.1 * s), at(p, X, 1.0, up, -1.1, Z, 1.2 * s), at(p, X, 0.8, up, -0.7, Z, 2.3 * s), at(p, X, 0.6, up, 0.1, Z, 2.8 * s), at(p, X, 0.6, up, 0.5, Z, 2.4 * s), at(p, X, 0.6, up, 0.2, Z, 2.1 * s)], 10), 0.12), n = m.length;
        tube(B, m, function (i) { return 0.36 - 0.28 * i / (n - 1); }, { seg: 8 });
        tube(B, resample(catmull([at(p, X, 0.6, up, 2.2, Z, 0.5 * s), at(p, X, 0.75, up, 2.45, Z, 0.9 * s), at(p, X, 0.6, up, 2.3, Z, 1.35 * s)], 8), 0.1), function () { return 0.1; }, { seg: 6 });
        if (s > 0) lathe(B, at(p, X, -0.2, up, 2.3), up, [{ len: 0.15, r0: 1.7, r1: 1.7 }, { len: 1.5, r0: 1.0, r1: 1.05 }], 0, 24);
      });
    });
    socket(id, p);
    port(id, vmad(p, X, -1.2), vmul(X, -1), 0.5);
  }
  function devHourglass(id, p) {   // an hourglass that keeps turning over
    var F = yawFrame(), X = F[0], up = F[1];
    lathe(B, vmad(p, X, -2.4), X, [{ len: 0.4, r0: 0.45, r1: 0.45 }, { len: 4.0, r0: 0.16, r1: 0.16 }, { len: 0.4, r0: 0.45, r1: 0.45 }]);
    mover({ type: 'spin', c: p, axis: X, speed: 0.45 }, function () {
      var o = vmad(p, up, -2.2);
      lathe(B, o, up, [{ len: 0.3, r0: 1.4, r1: 1.4 }], 0, 24);
      withSlot(4, function () { lathe(B, vmad(o, up, 0.3), up, [{ len: 1.8, r0: 0.22, r1: 0.22, bulge: 1.0 }, { len: 0.2, r0: 0.2, r1: 0.2 }, { len: 1.8, r0: 0.22, r1: 0.22, bulge: 1.0 }], 0, 20); });
      lathe(B, vmad(o, up, 4.1), up, [{ len: 0.3, r0: 1.4, r1: 1.4 }], 0, 24);
      for (var k = 0; k < 3; k++) { var a = k / 3 * Math.PI * 2 + 0.5, d = vadd(vmul(X, Math.cos(a)), vmul(F[2], Math.sin(a))); lathe(B, vmad(vmad(o, up, 0.3), d, 1.1), up, [{ len: 3.8, r0: 0.1, r1: 0.1 }], 0, 8); }
    });
    socket(id, vmad(p, X, 2.2));
    port(id, vmad(p, X, -2.4), vmul(X, -1), 0.4); port(id, vmad(p, X, 2.4), X, 0.4);
  }

  /* ---------- themed objects: kitchen, clock tower, greenhouse ---------- */
  var LEAF = 8, RED = 9, PORC = 10, TERRA = 11, YELLOW = 12, WOOD = 13;
  function devCup(id, p) {   // a steaming cup on a saucer
    var up = [0, 1, 0], F = yawFrame(), o = vmad(p, up, -1.2);
    withSlot(PORC, function () {
      lathe(B, o, up, [{ len: 0.12, r0: 1.3, r1: 1.75 }, { len: 0.1, r0: 1.75, r1: 1.75 }]);
      lathe(B, vmad(o, up, 0.2), up, [{ len: 0.15, r0: 0.5, r1: 0.6 }, { len: 1.7, r0: 0.75, r1: 1.15, bulge: 0.12, cap1: false }], 0, 24);
      tube(B, resample(catmull([at(p, F[0], 0.95, up, 0.3), at(p, F[0], 1.7, up, 0.1), at(p, F[0], 1.65, up, -0.6), at(p, F[0], 0.85, up, -0.8)], 8), 0.1), function () { return 0.13; }, { seg: 6 });
    });
    withSlot(WOOD, function () { lathe(B, vmad(o, up, 1.6), up, [{ len: 0.05, r0: 1.05, r1: 1.05 }]); });
    vent(vmad(o, up, 2.0), up, 3);
    socket(id, vmad(o, up, 0.3)); port(id, o, [0, -1, 0], 0.4);
  }
  function devToaster(id, p) {   // toast keeps popping up
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2];
    withSlot(3, function () { box(B, p, X, up, Z, [1.8, 1.3, 1.1], 0); });
    [-0.45, 0.45].forEach(function (z) { box(B, at(p, up, 1.31, Z, z), X, up, Z, [1.2, 0.02, 0.18], 1); });
    box(B, at(p, X, 1.85, up, 0.3), X, up, Z, [0.12, 0.25, 0.2], 0);
    withSlot(TERRA, function () {
      mover({ type: 'pop', c: p, axis: up, amp: 1.6, freq: 0.45 }, function () {
        [-0.45, 0.45].forEach(function (z) { box(B, at(p, up, 0.9, Z, z), X, up, Z, [1.0, 0.75, 0.12], 0); });
      });
    });
    socket(id, p); port(id, vmad(p, up, -1.3), [0, -1, 0], 0.45); port(id, vmad(p, X, -1.8), vmul(X, -1), 0.35);
  }
  function devWhisk(id, p) {   // a whisk spinning in mid air
    var ax = randDir(), F = frameOf(ax), o = vmad(p, ax, -3);
    withSlot(WOOD, function () { lathe(B, o, ax, [{ len: 0.3, r0: 0.35, r1: 0.35 }, { len: 2.2, r0: 0.3, r1: 0.38, bulge: 0.05 }]); });
    var h = vmad(o, ax, 2.5);
    mover({ type: 'spin', c: h, axis: ax, speed: rnd(4, 7) }, function () {
      for (var k = 0; k < 5; k++) {
        var a = k / 5 * Math.PI, d = vadd(vmul(F[0], Math.cos(a)), vmul(F[2], Math.sin(a))), pts = [];
        for (var i = 0; i <= 30; i++) { var t = i / 30 * Math.PI * 2; pts.push(vadd(vmad(h, ax, 1.5 - 1.5 * Math.cos(t)), vmul(d, Math.sin(t) * 0.9 * (1 + 0.4 * (1 - Math.cos(t)) / 2)))); }
        tube(B, pts, function () { return 0.05; }, { seg: 4 });
      }
    });
    socket(id, vmad(o, ax, 1)); port(id, o, vmul(ax, -1), 0.3);
  }
  function devPan(id, p) {   // a frying pan with a sizzling egg
    var up = [0, 1, 0], F = yawFrame(), X = F[0], o = vmad(p, up, -0.4);
    mover({ type: 'swing', c: o, axis: F[2], amp: 0.12, freq: 1.1 }, function () {
      withSlot(7, function () {
        lathe(B, o, up, [{ len: 0.15, r0: 1.9, r1: 1.9 }, { len: 0.5, r0: 1.9, r1: 2.3, cap1: false }], 0, 28);
        lathe(B, at(o, X, 2.2, up, 0.3), X, [{ len: 3, r0: 0.2, r1: 0.22 }]);
      });
      withSlot(PORC, function () { ellipsoid(B, at(o, up, 0.2, X, 0.1), X, up, F[2], [1.1, 0.08, 0.9], 0, 6, 14); });
      withSlot(YELLOW, function () { sphere(B, at(o, up, 0.32, X, 0.25), 0.38, 0, 8, 10); });
    });
    vent(vmad(o, up, 0.5), up, 2);
    socket(id, vmad(o, up, -0.1)); port(id, vmad(o, up, -0.1), [0, -1, 0], 0.4);
  }
  function devPlates(id, p) {   // a wobbly stack of plates
    var up = [0, 1, 0], o = vmad(p, up, -1.5);
    withSlot(PORC, function () {
      for (var k = 0; k < ri(5, 9); k++) lathe(B, vadd(vmad(o, up, k * 0.28), [rnd(-0.15, 0.15), 0, rnd(-0.15, 0.15)]), up, [{ len: 0.08, r0: 0.9, r1: 1.6 }, { len: 0.12, r0: 1.6, r1: 1.7 }], 0, 24);
    });
    socket(id, vmad(o, up, 0.3)); port(id, o, [0, -1, 0], 0.4);
  }
  function devClock(id, p) {   // a clock with hands that go round
    var ax = vnorm([rnd(-1, 1), rnd(-0.2, 0.2), rnd(-1, 1)]), F = frameOf(ax), R0 = rnd(1.8, 2.6), up = vnorm(vsub([0, 1, 0], vmul(ax, ax[1])));
    var sd = vcross(up, ax);
    lathe(B, vmad(p, ax, -0.5), ax, [{ len: 0.5, r0: R0 * 1.12, r1: R0 * 1.12 }], 0, 36);
    withSlot(PORC, function () { lathe(B, p, ax, [{ len: 0.06, r0: R0, r1: R0 }], 0, 36); });
    for (var k = 0; k < 12; k++) { var a = k / 12 * Math.PI * 2, d = vadd(vmul(up, Math.cos(a)), vmul(sd, Math.sin(a))); box(B, vmad(vmad(p, ax, 0.08), d, R0 * 0.82), d, sd, ax, [k % 3 ? 0.12 : 0.22, 0.04, 0.02], 1); }
    var hc = vmad(p, ax, 0.12);
    mover({ type: 'spin', c: hc, axis: vmul(ax, -1), speed: 0.9 }, function () { box(B, vmad(vmad(hc, ax, 0.02), up, R0 * 0.38), up, sd, ax, [R0 * 0.4, 0.06, 0.02], 1); });
    mover({ type: 'spin', c: hc, axis: vmul(ax, -1), speed: 0.075 }, function () { box(B, vmad(vmad(hc, ax, 0.06), up, R0 * 0.25), up, sd, ax, [R0 * 0.27, 0.1, 0.02], 1); sphere(B, vmad(hc, ax, 0.1), 0.14, 1, 6, 8); });
    socket(id, vmad(p, ax, -0.3)); port(id, vmad(p, ax, -0.5), vmul(ax, -1), 0.45);
  }
  function devPendulum(id, p) {   // a long pendulum ticking back and forth
    var up = [0, 1, 0], X = randPerp(up), top = vmad(p, up, 3.2);
    box(B, top, X, up, vcross(X, up), [1.2, 0.3, 0.4], 0);
    mover({ type: 'swing', c: top, axis: vcross(X, up), amp: 0.45, freq: 2.2 }, function () {
      tube(B, [top, vmad(top, up, -5.2)], function () { return 0.08; }, { seg: 6 });
      lathe(B, vmad(vmad(top, up, -5.6), vcross(X, up), -0.2), vcross(X, up), [{ len: 0.4, r0: 0.9, r1: 0.9, bulge: 0.1 }], 0, 24);
    });
    socket(id, top); port(id, vmad(top, up, 0.3), up, 0.4);
  }
  function pot(o, up, r) { withSlot(TERRA, function () { lathe(B, o, up, [{ len: r * 1.2, r0: r * 0.7, r1: r }, { len: r * 0.3, r0: r * 1.12, r1: r * 1.12 }]); }); withSlot(WOOD, function () { lathe(B, vmad(o, up, r * 1.45), up, [{ len: 0.02, r0: r * 0.98, r1: r * 0.98 }]); }); return vmad(o, up, r * 1.45); }
  function devPlant(id, p) {   // a potted plant swaying
    var up = [0, 1, 0], o = vmad(p, up, -3), soil = pot(o, up, 1.2);
    withSlot(LEAF, function () {
      mover({ type: 'swing', c: soil, axis: randPerp(up), amp: 0.08, freq: 0.9 }, function () {
        for (var k = 0, n = ri(5, 8); k < n; k++) {
          var d = vnorm(vmad(up, randPerp(up), rnd(0.3, 0.9))), L = rnd(2, 4.5), tip = vmad(vmad(soil, d, L), up, 0.4);
          tube(B, resample(catmull([soil, vmad(soil, d, L * 0.5), tip], 8), 0.15), function () { return 0.07; }, { seg: 4 });
          var lx = vnorm(vsub(tip, soil)), ly = vnorm(vcross(lx, randPerp(lx)));
          ellipsoid(B, vmad(tip, lx, 0.7), lx, ly, vcross(lx, ly), [0.9, 0.08, 0.45], 0, 6, 10);
        }
      });
    });
    socket(id, vmad(o, up, 0.5)); port(id, o, [0, -1, 0], 0.5);
  }
  function devCactus(id, p) {   // a prickly cactus with a flower on top
    var up = [0, 1, 0], o = vmad(p, up, -3), soil = pot(o, up, 1.1), X = randPerp(up);
    withSlot(LEAF, function () {
      lathe(B, vmad(soil, up, -0.1), up, [{ len: 3.2, r0: 0.75, r1: 0.6, bulge: 0.15 }, { len: 0.5, r0: 0.6, r1: 0.1 }], 0, 16);
      [-1, 1].forEach(function (s) { if (chance(0.8)) { var b = vmad(vmad(soil, up, rnd(1, 2)), X, s * 0.6); tube(B, catmull([b, vmad(b, X, s * 0.9), vmad(vmad(b, X, s * 1.1), up, 1.2)], 8), function () { return 0.32; }, { seg: 10 }); } });
    });
    for (var k = 0; k < 40; k++) { var h = rnd(0.2, 3.3), a = rnd(7), d = [Math.cos(a), 0, Math.sin(a)], q = vmad(vmad(soil, up, h), d, 0.65); tube(B, [q, vmad(q, d, 0.3)], function () { return 0.02; }, { seg: 3, mat: 1 }); }
    withSlot(RED, function () { var tp = vmad(soil, up, 3.6); for (var k2 = 0; k2 < 5; k2++) { var dd = vnorm(vmad(up, [Math.cos(k2 * 1.257), 0, Math.sin(k2 * 1.257)], 1.2)); ellipsoid(B, vmad(tp, dd, 0.3), dd, perp(dd), vcross(dd, perp(dd)), [0.35, 0.08, 0.18], 0, 6, 8); } });
    socket(id, vmad(o, up, 0.5)); port(id, o, [0, -1, 0], 0.5);
  }
  function devFlower(id, p) {   // a giant flower nodding in the breeze
    var up = [0, 1, 0], base = vmad(p, up, -4), head = vmad(p, up, 2.2), face = vnorm(vmad(randPerp(up), up, 0.4));
    lathe(B, base, up, [{ len: 0.4, r0: 0.7, r1: 0.7 }]);
    mover({ type: 'swing', c: base, axis: vcross(up, face), amp: 0.1, freq: 0.8 }, function () {
      withSlot(LEAF, function () {
        tube(B, resample(catmull([base, vmad(base, up, 3), vmad(head, face, -0.3)], 10), 0.2), function () { return 0.16; }, { seg: 6 });
        [-1, 1].forEach(function (s) { var lp = vmad(base, up, 2 + s * 0.4), ld = vnorm(vmad(vcross(up, face), up, 0.5 * s * s)); ellipsoid(B, vmad(lp, vmul(ld, s), 0.9), vmul(ld, s), up, vcross(ld, up), [1, 0.08, 0.4], 0, 6, 10); });
      });
      var fx = perp(face), fy = vcross(face, fx), pc = ri(7, 11), petalSlot = chance(0.7) ? RED : PORC;
      withSlot(petalSlot, function () { for (var k = 0; k < pc; k++) { var a = k / pc * Math.PI * 2, d = vadd(vmul(fx, Math.cos(a)), vmul(fy, Math.sin(a))); ellipsoid(B, vmad(head, d, 1.25), d, face, vcross(d, face), [1.0, 0.1, 0.45], 0, 6, 10); } });
      withSlot(YELLOW, function () { ellipsoid(B, vmad(head, face, 0.1), fx, face, fy, [0.75, 0.3, 0.75], 0, 8, 12); });
    });
    socket(id, vmad(base, up, 0.2)); port(id, base, [0, -1, 0], 0.4);
  }
  function devCan(id, p) {   // a watering can that drips
    var up = [0, 1, 0], F = yawFrame(), X = F[0], o = vmad(p, up, -1.6);
    withSlot(chance(0.5) ? 3 : LEAF, function () {
      lathe(B, o, up, [{ len: 2.4, r0: 1.3, r1: 1.2 }, { len: 0.4, r0: 1.2, r1: 0.5 }]);
      var sp = resample(catmull([at(o, X, 1.1, up, 0.5), at(o, X, 2.4, up, 1.4), at(o, X, 3.4, up, 2.6)], 8), 0.15);
      tube(B, sp, function (i) { return 0.28 - 0.12 * i / sp.length; }, { seg: 8 });
      lathe(B, at(o, X, 3.4, up, 2.6), vnorm(vadd(X, up)), [{ len: 0.3, r0: 0.25, r1: 0.45 }], 0, 12);
      tube(B, resample(catmull([at(o, X, -0.9, up, 2.5), at(o, X, 0, up, 3.6), at(o, X, 0.9, up, 2.6)], 8), 0.15), function () { return 0.14; }, { seg: 6 });
    });
    withSlot(3, function () { mover({ type: 'drip', axis: [0, -1, 0], dist: 3, freq: 0.9 }, function () { sphere(B, at(o, X, 3.7, up, 2.6), 0.14, 0, 6, 8); }); });
    socket(id, vmad(o, up, 1)); port(id, o, [0, -1, 0], 0.5);
  }
  function devToadstool(id, p) {   // a red toadstool with white spots
    var up = [0, 1, 0], o = vmad(p, up, -3);
    withSlot(PORC, function () { lathe(B, o, up, [{ len: 0.4, r0: 0.9, r1: 0.7 }, { len: 3, r0: 0.6, r1: 0.5, bulge: 0.15 }]); });
    mover({ type: 'bob', c: p, axis: up, amp: 0.12, freq: 2 }, function () {
      var cb = vmad(o, up, 3.3);
      withSlot(RED, function () { lathe(B, cb, up, [{ len: 0.3, r0: 2.3, r1: 2.4 }, { len: 1.5, r0: 2.4, r1: 0.1, bulge: 0.6 }], 0, 28); });
      withSlot(PORC, function () { for (var k = 0; k < 9; k++) { var a = rnd(7), h = rnd(0.3, 1.2), rr = 2.4 * (1 - h / 1.6) + 0.5 * Math.sin(Math.PI * h / 1.6); sphere(B, vmad(vmad(cb, up, 0.3 + h), [Math.cos(a), 0, Math.sin(a)], rr), rnd(0.18, 0.32), 0, 6, 8); } });
    });
    socket(id, vmad(o, up, 0.5)); port(id, o, [0, -1, 0], 0.5);
  }
  /* ---------- more shapes: knots, rings, crystals, and more silly things ---------- */
  function ring(c, X, Y, R0, r, o) {   // a torus lying in the plane of X and Y
    var pts = []; for (var i = 0; i <= 48; i++) { var a = i / 48 * Math.PI * 2; pts.push(at(c, X, Math.cos(a) * R0, Y, Math.sin(a) * R0)); }
    tube(B, pts, function () { return r; }, o || { seg: 8 });
  }
  function around(X, Z, a) { return vadd(vmul(X, Math.cos(a)), vmul(Z, Math.sin(a))); }
  function devKnot(id, p) {   // a torus knot turning on an axle
    var ax = randDir(), F = frameOf(ax), q = pick([3, 5]), w = 2, s = 1.25, pts = [], n = 60 * q;
    lathe(B, vmad(p, ax, -2.9), ax, [{ len: 0.4, r0: 0.5, r1: 0.5 }, { len: 5, r0: 0.17, r1: 0.17 }, { len: 0.4, r0: 0.5, r1: 0.5 }]);
    withSlot(pick([0, 3, RED, 4]), function () {
      mover({ type: 'spin', c: p, axis: ax, speed: rnd(0.4, 0.9) }, function () {
        for (var i = 0; i <= n; i++) { var t = i / n * Math.PI * 2, r = 2.1 + Math.cos(q * t); pts.push(vmad(vmad(p, around(F[0], F[2], w * t), r * s), ax, -Math.sin(q * t) * s)); }
        tube(B, pts, function () { return 0.36; }, { seg: 12 });
        sphere(B, p, 0.45, 0, 10, 12);
        for (var k = 0; k < q; k++) tube(B, [p, vmad(p, around(F[0], F[2], w * (2 * k + 1) * Math.PI / q), 1.1 * s)], function () { return 0.13; }, { seg: 6 });
      });
    });
    socket(id, vmad(p, ax, -2.7));
    port(id, vmad(p, ax, -2.9), vmul(ax, -1), 0.42); port(id, vmad(p, ax, 2.9), ax, 0.42);
  }
  function devRings(id, p) {   // nested rings swinging round a glowing core
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2];
    lathe(B, vmad(p, X, -3.3), X, [{ len: 0.4, r0: 0.5, r1: 0.5 }, { len: 5.8, r0: 0.12, r1: 0.12 }, { len: 0.4, r0: 0.5, r1: 0.5 }]);
    ring(p, X, up, 2.95, 0.17);
    sphere(B, p, 0.6, 3, 12, 16); light(p, 16);
    [2.4, 1.85, 1.3].forEach(function (r, i) {
      var a = rnd(Math.PI * 2);
      withSlot([3, 0, 7][i], function () { mover({ type: 'spin', c: p, axis: X, speed: [0.7, -1.1, 1.7][i] }, function () { ring(p, X, around(up, Z, a), r, 0.13); }); });
    });
    lathe(B, vmad(p, up, -3.6), up, [{ len: 0.3, r0: 0.8, r1: 0.8 }, { len: 0.5, r0: 0.3, r1: 0.3 }]);
    socket(id, vmad(p, up, -3.3));
    port(id, vmad(p, up, -3.6), [0, -1, 0], 0.45); port(id, vmad(p, X, -3.3), vmul(X, -1), 0.4);
  }
  function devCrystals(id, p) {   // a cluster of six-sided crystals, one of them glowing
    var ax = randDir(), o = vmad(p, ax, -1.6), slot = pick([4, 2, RED, LEAF]);
    lathe(B, vmad(o, ax, -0.5), ax, [{ len: 0.5, r0: 0.8, r1: 1.2 }, { len: 0.4, r0: 1.2, r1: 0.9 }]);
    withSlot(slot, function () {
      for (var k = 0, n = ri(7, 11); k < n; k++) {
        var d = k ? vnorm(vmad(ax, randPerp(ax), rnd(0.35, 1.3))) : ax, r = k ? rnd(0.25, 0.55) : 0.75, L = k ? rnd(1.2, 3.2) : 3.6;
        lathe(B, vmad(o, d, 0.1), d, [{ len: L, r0: r * 0.8, r1: r }, { len: r * 1.8, r0: r, r1: 0.03 }], k === 1 ? 3 : 0, 6);
        if (k === 1) light(vmad(o, d, L), 14, [0.6, 0.85, 1]);
      }
    });
    socket(id, o); port(id, vmad(o, ax, -0.5), vmul(ax, -1), 0.5);
  }
  function devHelix(id, p) {   // a twisting double helix
    var ax = randDir(), F = frameOf(ax), o = vmad(p, ax, -3.6), L = 7.2, turns = 1.75;
    lathe(B, vmad(o, ax, -0.6), ax, [{ len: 0.6, r0: 0.45, r1: 0.45 }]); lathe(B, vmad(o, ax, L), ax, [{ len: 0.6, r0: 0.45, r1: 0.45 }]);
    function P(t, s) { return vmad(vmad(o, ax, t * L), around(F[0], F[2], t * turns * Math.PI * 2 + s * Math.PI), 1.25); }
    mover({ type: 'spin', c: p, axis: ax, speed: 0.8 }, function () {
      [0, 1].forEach(function (s) { withSlot(s ? RED : 4, function () { var pts = []; for (var i = 0; i <= 90; i++) pts.push(P(i / 90, s)); tube(B, pts, function () { return 0.2; }, { seg: 8 }); }); });
      [0, L - 0.2].forEach(function (h) { lathe(B, vmad(o, ax, h), ax, [{ len: 0.2, r0: 1.5, r1: 1.5 }], 0, 28); });
      for (var k = 1; k < 14; k++) { var a = P(k / 14, 0), b = P(k / 14, 1), m = vmul(vadd(a, b), 0.5); withSlot(YELLOW, function () { tube(B, [a, m], function () { return 0.1; }, { seg: 6 }); }); withSlot(PORC, function () { tube(B, [m, b], function () { return 0.1; }, { seg: 6 }); }); }
    });
    socket(id, vmad(o, ax, -0.3));
    port(id, vmad(o, ax, -0.6), vmul(ax, -1), 0.4); port(id, vmad(o, ax, L + 0.6), ax, 0.4);
  }
  function devUfo(id, p) {   // a flying saucer with a nosy green pilot
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2], o = vmad(p, up, -0.5);
    lathe(B, vmad(o, up, -3), up, [{ len: 0.3, r0: 0.8, r1: 0.8 }, { len: 1.9, r0: 0.22, r1: 0.22 }]);
    lathe(B, vmad(o, up, -0.9), up, [{ len: 0.7, r0: 0.9, r1: 2.5 }, { len: 0.3, r0: 3, r1: 3, bulge: 0.12 }, { len: 0.7, r0: 2.6, r1: 1.4, bulge: 0.12 }], 0, 40);
    mover({ type: 'spin', c: o, axis: up, speed: 1.6 }, function () { for (var k = 0; k < 10; k++) sphere(B, vmad(vmad(o, up, -0.05), around(X, Z, k / 10 * Math.PI * 2), 3.05), 0.24, k % 2 ? 3 : 0, 8, 10); });
    withSlot(LEAF, function () {
      ellipsoid(B, vmad(o, up, 1.35), X, up, Z, [0.95, 1.05, 1.1], 0, 12, 16);
      [-1, 1].forEach(function (s) { var t = at(o, up, 3.2, Z, s * 0.75); tube(B, catmull([at(o, up, 2.2, Z, s * 0.3), at(o, up, 2.8, Z, s * 0.4), t], 8), function () { return 0.06; }, { seg: 5 }); sphere(B, t, 0.17, 3, 6, 8); });
    });
    [-1, 1].forEach(function (s) { addEye({ c: at(o, X, 0.72, up, 1.6, Z, 0.45 * s), r: 0.42, rest: X, look: X.slice(), seed: rnd(100) }); });
    light(vmad(o, up, -1.2), 14, [0.6, 1, 0.7]);
    socket(id, vmad(o, up, -2.8)); port(id, vmad(o, up, -3), [0, -1, 0], 0.45);
  }
  function devRocket(id, p) {   // a little rocket with somebody looking out of the porthole
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2], o = vmad(p, up, -2);
    withSlot(PORC, function () { lathe(B, o, up, [{ len: 3.4, r0: 0.85, r1: 0.95, bulge: 0.3 }], 0, 28); });
    withSlot(RED, function () {
      lathe(B, vmad(o, up, 3.4), up, [{ len: 0.2, r0: 1.02, r1: 1.02 }, { len: 1.6, r0: 0.95, r1: 0.05, bulge: 0.25 }], 0, 28);
      for (var k = 0; k < 3; k++) { var d = around(X, Z, 1.05 + k * 2.094), dn = vnorm(vmad(d, up, -0.7)); box(B, vmad(vmad(o, d, 1.35), up, 0.2), dn, vcross(vcross(d, up), dn), vcross(d, up), [0.85, 0.42, 0.08], 0); }
    });
    lathe(B, vmad(o, up, -0.5), up, [{ len: 0.5, r0: 0.75, r1: 0.5 }], 0, 20);
    withSlot(3, function () { ring(at(o, X, 1.14, up, 2.1), Z, up, 0.56, 0.13); });
    addEye({ c: at(o, X, 0.82, up, 2.1), r: 0.52, rest: X, look: X.slice(), seed: rnd(100) });
    withSlot(YELLOW, function () { mover({ type: 'bob', c: p, axis: up, amp: 0.22, freq: 7 }, function () { lathe(B, vmad(o, up, -0.35), vmul(up, -1), [{ len: 0.5, r0: 0.4, r1: 0.5 }, { len: 1.4, r0: 0.5, r1: 0.03 }], 3, 14); }); });
    vent(vmad(o, up, -2), [0, -1, 0], 5); light(vmad(o, up, -1.3), 14, [1, 0.6, 0.25]);
    lathe(B, vmad(o, X, -1.9), X, [{ len: 0.25, r0: 0.5, r1: 0.5 }, { len: 1, r0: 0.25, r1: 0.25 }]);
    socket(id, vmad(o, up, 1.5)); port(id, vmad(o, X, -1.9), vmul(X, -1), 0.4);
  }
  function devOctopus(id, p) {   // an octopus with waving arms, hanging from a hose
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2], c = vmad(p, up, 1), slot = pick([RED, 4, TERRA]);
    withSlot(slot, function () {
      ellipsoid(B, vmad(c, up, 0.5), X, up, Z, [1.5, 1.75, 1.5], 0, 16, 20);
      ellipsoid(B, vmad(c, up, -0.9), X, up, Z, [1.25, 0.6, 1.25], 0, 8, 16);
      [0, 1].forEach(function (g) {
        mover({ type: 'swing', c: vmad(c, up, -0.9), axis: g ? X : Z, amp: 0.1, freq: 1.3 + g * 0.4 }, function () {
          for (var k = g; k < 8; k += 2) {
            var d = around(X, Z, (k + 0.5) / 8 * Math.PI * 2), o = vmad(c, up, -0.9), e = rnd(0.7, 1.3);
            var pts = resample(catmull([vmad(o, d, 0.6), at(o, d, 1.6, up, -0.6), at(o, d, 2.1, up, -1.8), at(o, d, 2.7, up, -2.7 * e), at(o, d, 3.6, up, -2.6 * e), at(o, d, 3.7, up, -1.9 * e), at(o, d, 3.2, up, -1.9 * e)], 10), 0.15), n = pts.length;
            tube(B, pts, function (i) { return 0.42 - 0.33 * i / (n - 1); }, { seg: 8 });
          }
        });
      });
    });
    [-1, 1].forEach(function (s) { addEye({ c: at(c, X, 1.15, up, 0.35, Z, 0.62 * s), r: 0.55, rest: X, look: X.slice(), seed: rnd(100) }); });
    lathe(B, vmad(c, up, 2.1), up, [{ len: 0.4, r0: 0.55, r1: 0.4 }, { len: 0.3, r0: 0.5, r1: 0.5 }]);
    socket(id, vmad(c, up, 0.8)); port(id, vmad(c, up, 2.8), up, 0.45);
  }
  function devSnail(id, p) {   // a snail with a spiral shell and eyes on stalks
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2], o = vmad(p, up, -1.6), sc = at(o, X, -0.6, up, 2.5), aM = Math.PI * 6;
    lathe(B, vmad(o, up, -1.2), up, [{ len: 0.3, r0: 0.7, r1: 0.7 }, { len: 0.6, r0: 0.3, r1: 0.3 }, { len: 0.2, r0: 2.2, r1: 2.2 }], 0, 32);
    withSlot(YELLOW, function () {
      ellipsoid(B, at(o, up, 0.15), X, up, Z, [2.5, 0.45, 0.75], 0, 10, 20);
      tube(B, resample(catmull([at(o, X, 1.3, up, 0.2), at(o, X, 2.1, up, 0.6), at(o, X, 2.4, up, 1.5), at(o, X, 2.6, up, 1.9)], 8), 0.15), function () { return 0.5; }, { seg: 12 });
      sphere(B, at(o, X, 2.65, up, 1.95), 0.56, 0, 10, 12);
      [-1, 1].forEach(function (s) { tube(B, [at(o, X, 2.6, up, 2.2, Z, 0.2 * s), at(o, X, 2.8, up, 3.2, Z, 0.5 * s)], function () { return 0.1; }, { seg: 6 }); });
    });
    [-1, 1].forEach(function (s) { addEye({ c: at(o, X, 2.85, up, 3.4, Z, 0.52 * s), r: 0.36, rest: X, look: X.slice(), seed: rnd(100) }); });
    withSlot(pick([TERRA, RED, 3]), function () {
      mover({ type: 'swing', c: vmad(o, up, 0.4), axis: Z, amp: 0.06, freq: 1.4 }, function () {
        var pts = [], n = 150, rr = function (i) { return 1.6 * Math.exp(-0.16 * aM * (1 - i / n)); };
        for (var i = 0; i <= n; i++) pts.push(at(sc, X, Math.cos(aM * i / n - 1.4) * rr(i), up, Math.sin(aM * i / n - 1.4) * rr(i)));
        tube(B, pts, function (i) { return rr(i) * 0.52; }, { seg: 14 }); sphere(B, pts[n], rr(n) * 0.52, 0, 10, 14);
      });
    });
    socket(id, vmad(o, up, -0.1)); port(id, vmad(o, up, -1.2), [0, -1, 0], 0.45);
  }
  function devCarousel(id, p) {   // a merry-go-round of little ducks
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2], o = vmad(p, up, -2.6);
    lathe(B, vmad(o, up, -0.5), up, [{ len: 0.5, r0: 0.7, r1: 0.7 }, { len: 0.25, r0: 2.9, r1: 2.9 }], 0, 40);
    mover({ type: 'spin', c: p, axis: up, speed: 0.7 }, function () {
      lathe(B, o, up, [{ len: 0.45, r0: 2.6, r1: 2.6 }, { len: 3.6, r0: 0.35, r1: 0.35 }], 0, 36);
      withSlot(RED, function () { lathe(B, vmad(o, up, 3.8), up, [{ len: 0.35, r0: 2.9, r1: 2.9 }, { len: 1.4, r0: 2.9, r1: 0.15 }], 0, 36); });
      withSlot(YELLOW, function () { sphere(B, vmad(o, up, 5.7), 0.3, 0, 8, 10); });
      for (var k = 0; k < 12; k++) sphere(B, vmad(vmad(o, up, 3.85), around(X, Z, k / 12 * Math.PI * 2), 2.85), 0.17, k % 2 ? 3 : 0, 6, 8);
      for (k = 0; k < 6; k++) {
        var a = k / 6 * Math.PI * 2, d = around(X, Z, a), g = vcross(d, up), q = vmad(vmad(o, d, 2), up, k % 2 ? 1.7 : 2.3);
        withSlot(3, function () { tube(B, [vmad(vmad(o, d, 2), up, 0.4), vmad(vmad(o, d, 2), up, 3.9)], function () { return 0.07; }, { seg: 6 }); });
        withSlot([YELLOW, PORC, 4][k % 3], function () {
          ellipsoid(B, q, g, up, d, [0.7, 0.42, 0.42], 0, 8, 12); sphere(B, vmad(vmad(q, g, 0.5), up, 0.55), 0.33, 0, 8, 10);
          [-1, 1].forEach(function (s) { sphere(B, at(q, g, 0.74, up, 0.64, d, 0.15 * s), 0.06, 1, 5, 6); });
        });
        withSlot(RED, function () { lathe(B, vmad(vmad(q, g, 0.78), up, 0.5), g, [{ len: 0.28, r0: 0.12, r1: 0.03 }], 0, 8); });
      }
    });
    socket(id, vmad(o, up, -0.3)); port(id, vmad(o, up, -0.5), [0, -1, 0], 0.5);
  }
  function devUmbrella(id, p) {   // an umbrella twirling by itself
    var ax = vnorm(vmad([0, 1, 0], randDir(), 0.5)), F = frameOf(ax), o = vmad(p, ax, -3.2), top = vmad(p, ax, 1.2);
    lathe(B, o, ax, [{ len: 5.9, r0: 0.11, r1: 0.11 }, { len: 0.5, r0: 0.16, r1: 0.03 }]);
    withSlot(WOOD, function () { tube(B, resample(catmull([vmad(o, ax, 0.5), o, at(o, ax, -0.6, F[0], 0.25), at(o, ax, -0.75, F[0], 0.8), at(o, ax, -0.3, F[0], 1.15)], 10), 0.12), function () { return 0.22; }, { seg: 10 }); sphere(B, at(o, ax, -0.3, F[0], 1.15), 0.22, 0, 8, 10); sphere(B, vmad(o, ax, 0.5), 0.22, 0, 8, 10); });
    mover({ type: 'spin', c: p, axis: ax, speed: 0.9 }, function () {
      withSlot(pick([RED, 4, YELLOW]), function () { lathe(B, top, ax, [{ len: 0.5, r0: 3, r1: 2.65, cap0: false, cap1: false }, { len: 0.5, r0: 2.65, r1: 1.85, cap0: false, cap1: false }, { len: 0.4, r0: 1.85, r1: 0.1, cap0: false }], 0, 8); });
      for (var k = 0; k < 8; k++) { var d = around(F[0], F[2], k / 8 * Math.PI * 2); tube(B, [vmad(p, ax, 0.6), vmad(vmad(top, ax, 0.45), d, 2.45)], function () { return 0.045; }, { seg: 4 }); sphere(B, vmad(top, d, 3), 0.1, 0, 6, 8); }
      lathe(B, vmad(p, ax, 0.45), ax, [{ len: 0.3, r0: 0.24, r1: 0.24 }], 0, 12);
    });
    socket(id, vmad(o, ax, 0.1)); port(id, vmad(o, ax, -0.5), vmul(ax, -1), 0.3);
  }
  function devTeeth(id, p) {   // wind-up chattering teeth
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2], hinge = vmad(p, X, -1.9);
    function jaw(y, s) {
      var pts = [], i; for (i = 0; i <= 30; i++) { var a = (i / 30 - 0.5) * Math.PI; pts.push(at(p, X, Math.cos(a) * 3 - 1.5, up, y, Z, Math.sin(a) * 1.6)); }
      withSlot(RED, function () { tube(B, pts, function () { return 0.45; }, { seg: 10 }); sphere(B, pts[0], 0.45, 0, 8, 10); sphere(B, pts[30], 0.45, 0, 8, 10); });
      withSlot(PORC, function () { for (i = 0; i < 11; i++) { var b = (i / 10 - 0.5) * Math.PI * 0.92, q = at(p, X, Math.cos(b) * 3 - 1.5, up, y + s * 0.55, Z, Math.sin(b) * 1.6), n = vnorm(vadd(vmul(X, Math.cos(b) * 1.6), vmul(Z, Math.sin(b) * 3))); box(B, q, vcross(up, n), up, n, [0.27, 0.36, 0.16], 0); } });
    }
    jaw(-1, 1);
    mover({ type: 'swing', c: hinge, axis: Z, amp: 0.13, freq: 9 }, function () { jaw(1.5, -1); tube(B, [at(hinge, up, 0.3), at(p, X, -1.5, up, 1.5)], function () { return 0.3; }, { seg: 8 }); box(B, at(p, X, -1.5, up, 1.5), X, up, Z, [0.3, 0.3, 1.6], 0); });
    box(B, at(p, X, -1.8, up, -0.5), X, up, Z, [0.5, 0.85, 1.5], 0);
    [-1, 1].forEach(function (s) { withSlot(YELLOW, function () { ellipsoid(B, at(p, X, 0.3, up, -2.1, Z, s * 0.9), X, up, Z, [1.1, 0.3, 0.55], 0, 8, 12); }); tube(B, [at(p, X, -0.2, up, -2, Z, s * 0.9), at(p, X, -0.2, up, -1.2, Z, s * 1.3)], function () { return 0.16; }, { seg: 6 }); });
    var kc = at(p, X, -1.8, up, -0.5, Z, 2);
    mover({ type: 'spin', c: kc, axis: Z, speed: 3 }, function () { tube(B, [vmad(kc, Z, -0.6), vmad(kc, Z, 0.5)], function () { return 0.12; }, { seg: 6 }); [-1, 1].forEach(function (s) { ring(at(kc, Z, 0.75, up, s * 0.35), up, Z, 0.3, 0.09); }); });
    socket(id, at(p, X, -1.8, up, -0.5)); port(id, at(p, X, -2.3, up, -0.5), vmul(X, -1), 0.45);
  }
  function devJack(id, p) {   // a jack-in-the-box bobbing on its spring
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2], o = vmad(p, up, -1.9), tp = vmad(o, up, 1.3), hd = vmad(o, up, 4.1), pts = [];
    withSlot(4, function () {
      [-1, 1].forEach(function (s) { box(B, vmad(o, X, s * 1.25), X, up, Z, [0.1, 1.3, 1.35], 0); box(B, vmad(o, Z, s * 1.25), X, up, Z, [1.35, 1.3, 0.1], 0); });
      var ld = vnorm(vmad(up, X, -0.45)); box(B, vmad(vmad(tp, X, -1.35), ld, 1.35), ld, vcross(Z, ld), Z, [1.35, 0.08, 1.35], 0);
    });
    box(B, vmad(o, up, -1.2), X, up, Z, [1.35, 0.12, 1.35], 0);
    withSlot(YELLOW, function () { [-1, 1].forEach(function (s) { ellipsoid(B, vmad(o, Z, s * 1.36), X, up, Z, [0.7, 0.7, 0.08], 0, 6, 16); }); });
    mover({ type: 'bob', c: p, axis: up, amp: 0.4, freq: 2.6 }, function () {
      for (var i = 0; i <= 180; i++) { var a = i / 180 * Math.PI * 12; pts.push(vmad(vmad(o, up, -0.6 + i / 180 * 4), around(X, Z, a), 0.65)); }
      withSlot(3, function () { tube(B, pts, function () { return 0.09; }, { seg: 6 }); });
      withSlot(PORC, function () { sphere(B, hd, 1, 0, 14, 18); });
      withSlot(RED, function () { sphere(B, vmad(hd, X, 1.05), 0.3, 0, 8, 10); tube(B, catmull([at(hd, X, 0.85, up, -0.2, Z, -0.5), at(hd, X, 0.92, up, -0.5), at(hd, X, 0.85, up, -0.2, Z, 0.5)], 8), function () { return 0.07; }, { seg: 5 }); [-1, 1].forEach(function (s) { sphere(B, at(hd, up, 0.35, Z, s * 0.95), 0.45, 0, 8, 10); }); });
      [-1, 1].forEach(function (s) { ellipsoid(B, at(hd, X, 0.85, up, 0.35, Z, s * 0.35), X, up, Z, [0.1, 0.22, 0.13], 1, 6, 8); });
      withSlot(LEAF, function () { lathe(B, vmad(hd, up, 0.75), up, [{ len: 0.15, r0: 0.8, r1: 0.8 }, { len: 1.5, r0: 0.6, r1: 0.05 }], 0, 18); });
      withSlot(YELLOW, function () { sphere(B, vmad(hd, up, 2.45), 0.22, 0, 8, 10); });
    });
    var cc = vmad(o, Z, 1.6);
    mover({ type: 'spin', c: cc, axis: Z, speed: 2 }, function () { tube(B, [vmad(cc, Z, -0.3), vmad(cc, Z, 0.15), at(cc, Z, 0.15, up, 0.7)], function () { return 0.09; }, { seg: 6 }); lathe(B, at(cc, Z, 0.1, up, 0.7), Z, [{ len: 0.6, r0: 0.16, r1: 0.16 }], 0, 10); });
    socket(id, vmad(o, up, -1.2)); port(id, vmad(o, up, -1.3), [0, -1, 0], 0.5);
  }
  function devBalloon(id, p) {   // a hot-air balloon on a tether
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2], b = vmad(p, up, -2.3), a = pick([RED, 4, YELLOW]), c = vmad(p, up, 1.4);
    lathe(B, vmad(p, up, -4.8), up, [{ len: 0.4, r0: 0.7, r1: 0.7 }, { len: 0.5, r0: 0.35, r1: 0.35 }]);
    mover({ type: 'bob', c: p, axis: up, amp: 0.25, freq: 0.9 }, function () {
      withSlot(a, function () { ellipsoid(B, c, X, up, Z, [2.2, 2.3, 2.2], 0, 18, 28); lathe(B, vmad(c, up, -2.7), up, [{ len: 1.1, r0: 0.75, r1: 1.6, cap0: false, cap1: false }], 0, 28); });
      withSlot(PORC, function () { for (var k = 0; k < 4; k++) { var d = around(X, Z, k / 4 * Math.PI); ring(c, d, up, 2.24, 0.1); } ring(c, X, Z, 2.24, 0.12); });
      withSlot(WOOD, function () { box(B, b, X, up, Z, [0.6, 0.45, 0.6], 0); });
      [-1, 1].forEach(function (s) { [-1, 1].forEach(function (t) { tube(B, [at(b, X, s * 0.55, up, 0.4, Z, t * 0.55), at(c, X, s * 0.52, up, -2.65, Z, t * 0.52)], function () { return 0.04; }, { seg: 4, mat: 1 }); }); });
      lathe(B, vmad(b, up, 0.55), up, [{ len: 0.35, r0: 0.18, r1: 0.12 }], 3, 10);
      tube(B, [vmad(b, up, -0.4), vmad(b, up, -2.1)], function () { return 0.05; }, { seg: 5 });
    });
    light(vmad(b, up, 0.8), 12, [1, 0.65, 0.3]);
    socket(id, vmad(p, up, -4.5)); port(id, vmad(p, up, -4.8), [0, -1, 0], 0.4);
  }
  function devDiver(id, p) {   // an old diving helmet with one big eye inside
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2];
    withSlot(3, function () {
      sphere(B, p, 1.8, 0, 18, 26);
      lathe(B, vmad(p, up, -2.3), up, [{ len: 0.35, r0: 2.1, r1: 2.0 }, { len: 0.7, r0: 1.6, r1: 1.4 }], 0, 32);
      lathe(B, vmad(p, up, 1.65), up, [{ len: 0.4, r0: 0.55, r1: 0.55 }, { len: 0.3, r0: 0.7, r1: 0.7 }], 0, 16);
      ring(vmad(p, X, 1.62), up, Z, 1.02, 0.2);
      [-1, 1].forEach(function (s) { ring(vmad(p, Z, 1.68 * s), X, up, 0.6, 0.14); for (var k = -1; k < 2; k++) tube(B, [at(p, X, k * 0.28, up, -0.5, Z, 1.74 * s), at(p, X, k * 0.28, up, 0.5, Z, 1.74 * s)], function () { return 0.06; }, { seg: 5 }); });
      for (var b = 0; b < 8; b++) { sphere(B, vmad(vmad(p, up, -1.95), around(X, Z, b / 8 * Math.PI * 2 + 0.2), 1.85), 0.14, 0, 6, 8); var ba = b / 8 * Math.PI * 2; sphere(B, at(p, X, 1.78, up, Math.cos(ba) * 1.02, Z, Math.sin(ba) * 1.02), 0.11, 0, 6, 8); }
    });
    addEye({ c: vmad(p, X, 1.0), r: 0.98, rest: X, look: X.slice(), seed: rnd(100) });
    vent(at(p, X, -1.6, up, 1.1), up, 3);
    var vc = at(p, X, 0.9, up, -2.15, Z, 0);
    withSlot(RED, function () { mover({ type: 'spin', c: vmad(vc, X, 1.3), axis: X, speed: 1 }, function () { var w = vmad(vc, X, 1.3); ring(w, up, Z, 0.35, 0.08); [up, Z].forEach(function (d) { tube(B, [vmad(w, d, -0.35), vmad(w, d, 0.35)], function () { return 0.05; }, { seg: 5 }); }); tube(B, [w, vmad(w, X, -0.4)], function () { return 0.08; }, { seg: 6 }); }); });
    socket(id, vmad(p, up, -1)); port(id, vmad(p, up, 2.35), up, 0.45); port(id, vmad(p, up, -2.3), [0, -1, 0], 0.5);
  }

  /* ---------- clear tubes and marble runs ---------- */
  var BLUE = 14, PINK = 15, GB = null, marbles = [], swims = [];
  var MARBLES = [RED, YELLOW, LEAF, BLUE, PORC, PINK];
  function glass(fn) { var s = B; B = GB; B.slot = PORC; try { fn(); } finally { B = s; } }
  // turns a path into a timetable: marbles gain speed downhill, lose it to friction, ride lifts at a steady pace and stop short in cups
  function timed(pts, rule) {
    var T = [0], v = 2;
    for (var i = 1; i < pts.length; i++) {
      var ds = vdist(pts[i], pts[i - 1]), k = rule ? rule(i) : 0;
      if (k === 'lift') v = 2.2;
      else if (k === 'cup') v = 1.6;
      else v = Math.sqrt(Math.max(2.6, v * v + 18 * (pts[i - 1][1] - pts[i][1]) - 0.12 * v * v * ds));
      T.push(T[i - 1] + ds / v);
    }
    return { pts: pts, S: T };
  }
  function addMarbles(tp, r, gap, clinks) {
    var L = tp.S[tp.S.length - 1], n = Math.max(1, Math.round(L / gap)), s = [], c = [];
    for (var k = 0; k < n; k++) { s.push(k / n * L); c.push(pick(MARBLES)); }
    var run = { path: tp, L: L, s: s, col: c, r: r, boost: 0, clinks: clinks || [] }; marbles.push(run); return run;
  }
  function marbleRun(id, p, h) {   // a lift in the middle, a clear tube winding down round it, cups to drop into
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2], base = vmad(p, up, -h / 2), R0 = 4, tr = 0.72, sg = chance(0.5) ? 1 : -1, n = h > 13 ? 2 : 1;
    function hp(a, y) { return vmad(vmad(base, up, y), around(X, Z, a), R0); }
    function collar(q, d) { B.slot = 3; lathe(B, vmad(q, d, -0.2), d, [{ len: 0.4, r0: tr * 1.18, r1: tr * 1.18, cap0: false, cap1: false }], 0, 20); }
    var lift = []; for (var y = 0.6; y < h; y += 0.3) lift.push(vmad(base, up, y));
    glass(function () { tube(B, [vmad(base, up, 0.3), vmad(base, up, h)], function () { return tr; }, { seg: 18 }); });
    withSlot(RED, function () {
      mover({ type: 'spin', c: base, axis: up, speed: 9.9 }, function () {
        var c = [], m = Math.round(h / 1.4 * 18); for (var i = 0; i <= m; i++) c.push(vmad(vmad(base, up, 0.4 + (h - 0.5) * i / m), around(X, Z, i / 18 * Math.PI * 2), 0.6));
        tube(B, c, function () { return 0.07; }, { seg: 5 });
      });
    });
    B.slot = 0; lathe(B, vmad(base, up, -0.6), up, [{ len: 0.5, r0: 1.1, r1: 1.1 }, { len: 0.4, r0: 2, r1: 1.6 }], 0, 28);
    var all = lift.slice(), nl = all.length, marks = {}, a = rnd(7), yy = h - 0.2, D = (h - 3.2 - n * 2.7) / n, cup = null, cups = [];
    for (var k = 0; k < n; k++) {
      var span = rnd(1.1, 1.45) * Math.PI * 2, cp = k ? [cup, vmad(cup, up, -0.5)] : [vmad(base, up, h), vmad(vmad(base, up, h + 0.9), around(X, Z, a - sg * 0.5), R0 * 0.4)];
      for (var i = k ? 2 : 1; i <= 18; i++) cp.push(hp(a + sg * span * i / 18, yy - D * i / 18));
      var t = resample(catmull(cp, 8), 0.22), e = t[t.length - 1], T = vnorm(vsub(e, t[t.length - 3]));
      glass(function () { tube(B, t, function () { return tr; }, { seg: 16 }); });
      collar(e, T); if (k) collar(t[2], vnorm(vsub(t[3], t[1])));
      for (var g = 12; g < t.length - 6; g += 22) {   // brackets back to the lift
        var q = t[g], Tq = vnorm(vsub(t[g + 1], t[g - 1])), N = perp(Tq), ly = clamp(q[1] - base[1], 0.6, h - 0.3), lp = vmad(base, up, ly), dir = vnorm(vsub(q, lp));
        if (vdist(q, lp) < 2) continue;
        B.slot = 0; ring(q, N, vcross(Tq, N), tr * 1.05, 0.07, { seg: 6 }); ring(lp, X, Z, tr * 1.05, 0.08, { seg: 6 });
        tube(B, [vmad(lp, dir, tr), vmad(q, dir, -tr)], function () { return 0.08; }, { seg: 6 });
      }
      all = all.concat(t);
      var ct = vmad(vmad(e, T, 1.1), up, -1.7);   // the cup's rim, below and ahead of the tube
      for (i = 1; i <= 8; i++) { var f = i / 8; all.push(vmad(vmad(e, T, 1.1 * f), up, -2.3 * f * f)); }
      marks[all.length - 1] = 'cup'; cups.push(all.length - 1);
      cup = vmad(ct, up, -1.2);
      withSlot([PORC, YELLOW, BLUE, PINK][ri(0, 3)], function () {
        lathe(B, cup, up, [{ len: 1.2, r0: tr * 0.9, r1: 1.35, bulge: 0.18, cap0: false, cap1: false }, { len: 0.12, r0: 1.42, r1: 1.42, cap0: false, cap1: false }], 0, 24);
        tube(B, resample(catmull([at(cup, vcross(T, up), 1.2, up, 1), at(cup, vcross(T, up), 1.95, up, 0.9), at(cup, vcross(T, up), 1.85, up, 0.3), at(cup, vcross(T, up), 0.9, up, 0.25)], 8), 0.15), function () { return 0.12; }, { seg: 6 });
      });
      B.slot = 0; var cl = vmad(base, up, cup[1] - base[1] + 0.5), cd = vnorm(vsub(vmad(cup, up, 0.5), cl)); tube(B, [vmad(cl, cd, tr), vmad(vmad(cup, up, 0.5), cd, -0.95)], function () { return 0.1; }, { seg: 6 });
      a = Math.atan2(vdot(vsub(cup, base), Z), vdot(vsub(cup, base), X)); yy = cup[1] - base[1] - 0.6;
    }
    var rt = vnorm([base[0] - cup[0], 0, base[2] - cup[2]]);
    var back = resample(catmull([cup, vmad(cup, up, -0.5), vmad(vmad(base, rt, -R0 * 0.6), up, Math.max(0.9, (cup[1] - base[1]) * 0.45)), vmad(vmad(base, rt, -1.2), up, 0.75), vmad(base, up, 0.6)], 8), 0.22);
    glass(function () { tube(B, back, function () { return tr; }, { seg: 16 }); }); collar(back[2], vnorm(vsub(back[3], back[1])));
    all = all.concat(back);
    var tp = timed(all, function (i) { return i < nl ? 'lift' : marks[i] || 0; });
    if (curDev) curDev.run = addMarbles(tp, 0.46, 1.4, cups.map(function (i) { return tp.S[i]; }));
    B.slot = 0; socket(id, vmad(base, up, -0.2)); port(id, vmad(base, up, -0.6), [0, -1, 0], 0.5);
    lathe(B, vmad(base, up, h + 1.5), up, [{ len: 0.4, r0: 0.45, r1: 0.45 }]); tube(B, [vmad(base, up, h), vmad(base, up, h + 1.6)], function () { return 0.12; }, { seg: 6 });
    port(id, vmad(base, up, h + 1.9), up, 0.4);
  }

  /* ---------- under the sea ---------- */
  // a thin curved sheet drawn on both sides; fn(u, v) gives the point, u and v run 0..1
  function sheet(rows, cols, fn, thick) {
    [1, -1].forEach(function (s) {
      grid(B, rows + 1, cols, function (i, j) {
        var u = i / rows, v = j / cols, e = 0.01, p = fn(u, v), du = vsub(fn(Math.min(1, u + e), v), fn(Math.max(0, u - e), v)), dv = vsub(fn(u, Math.min(1, v + e)), fn(u, Math.max(0, v - e)));
        var n = vcross(du, dv); n = vlen(n) < 1e-9 ? [0, s, 0] : vmul(vnorm(n), s);
        return [vmad(p, n, thick || 0.03), n, u * 2, v * 2];
      }, 0);
    });
  }
  function devClam(id, p) {   // a giant clam opening and closing round its pearl
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2], hg = at(p, X, -1.9, up, -0.6), slot = pick([PINK, 4, TERRA]);
    function shell(s, tilt) {
      sheet(8, 40, function (u, v) {
        var t = (v - 0.5) * 2.9, r = u * 2.3 * (1 + 0.06 * Math.cos(t * 13) * u), x = Math.cos(t * 0.55) * r * 1.6, z = Math.sin(t * 0.75) * r * 1.15, y = s * 1.05 * Math.sin(Math.PI * Math.min(1, u * 0.96 + 0.04)) * (0.55 + 0.45 * Math.cos(t * 0.7)) + s * 0.07 * Math.cos(t * 13) * u;
        return at(hg, X, x * Math.cos(tilt) - y * Math.sin(tilt), up, x * Math.sin(tilt) + y * Math.cos(tilt), Z, z);
      });
    }
    withSlot(slot, function () { shell(-1, 0); mover({ type: 'swing', c: hg, axis: Z, amp: 0.2, freq: 0.9 }, function () { shell(1, 0.5); }); lathe(B, vmad(hg, Z, -0.6), Z, [{ len: 1.2, r0: 0.28, r1: 0.28, bulge: 0.08 }], 0, 12); });
    withSlot(PORC, function () { sphere(B, at(p, X, 0.1, up, -0.55), 0.62, 0, 12, 16); });
    lathe(B, vmad(p, up, -3), up, [{ len: 0.3, r0: 0.8, r1: 0.8 }, { len: 1.3, r0: 0.35, r1: 0.35 }]);
    vent(at(p, X, 0.6, up, 0.2), up, 1.5);
    socket(id, vmad(p, up, -2.7)); port(id, vmad(p, up, -3), [0, -1, 0], 0.45);
  }
  function devCoral(id, p) {   // a branching coral
    var up = [0, 1, 0], o = vmad(p, up, -3);
    lathe(B, o, up, [{ len: 0.5, r0: 0.7, r1: 1.3, bulge: 0.15 }]);
    function branch(q, d, L, r, k) {
      var m = vmad(vmad(q, d, L * 0.5), randPerp(d), L * 0.12), e = vmad(q, d, L);
      tube(B, catmull([q, m, e], 5), function (i) { return r * (1 - 0.03 * i); }, { seg: 8 }); sphere(B, e, r * (k ? 0.95 : 1.25), 0, 8, 10);
      if (k) for (var i = 0, n = ri(2, 3); i < n; i++) branch(e, vnorm(vmad(vmad(d, randPerp(d), rnd(0.5, 0.9)), up, 0.3)), L * rnd(0.6, 0.85), r * 0.72, k - 1);
    }
    withSlot(pick([RED, PINK, YELLOW, PORC]), function () { for (var i = 0, n = ri(2, 4); i < n; i++) branch(vmad(o, up, 0.4), vnorm(vmad(up, randPerp(up), rnd(0.2, 0.7))), rnd(1.6, 2.2), 0.4, 2); });
    vent(vmad(p, up, 1), up, 1.2);
    socket(id, vmad(o, up, 0.2)); port(id, o, [0, -1, 0], 0.45);
  }
  function devAnchor(id, p) {   // a ship's anchor swaying on its chain
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2], t = vmad(p, up, 3);
    lathe(B, vmad(t, up, 0.4), up, [{ len: 0.4, r0: 0.5, r1: 0.5 }]);
    mover({ type: 'swing', c: t, axis: Z, amp: 0.12, freq: 1.1 }, function () {
      ring(t, X, up, 0.5, 0.14);
      lathe(B, vmad(t, up, -5.6), up, [{ len: 5.2, r0: 0.34, r1: 0.22 }], 0, 14);
      withSlot(WOOD, function () { lathe(B, at(t, X, -1.5, up, -1.1), X, [{ len: 3, r0: 0.2, r1: 0.2, bulge: 0.12 }], 0, 12); });
      var arc = []; for (var i = 0; i <= 24; i++) { var a = Math.PI * (1.1 + 0.8 * i / 24); arc.push(at(t, X, Math.cos(a) * 2.5, up, -3.2 + Math.sin(a) * 2.5)); }
      tube(B, arc, function (i) { return 0.2 + 0.16 * Math.sin(Math.PI * i / 24); }, { seg: 10 });
      [0, 24].forEach(function (i) { var d = vnorm(vsub(arc[i], arc[i ? i - 1 : 1])); ellipsoid(B, vmad(arc[i], d, -0.1), d, vcross(Z, d), Z, [0.75, 0.16, 0.5], 0, 8, 12); });
    });
    socket(id, vmad(t, up, 0.6)); port(id, vmad(t, up, 0.8), up, 0.4);
  }
  function devJelly(id, p) {   // a jellyfish pulsing on a line
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2], c = vmad(p, up, 0.6);
    lathe(B, vmad(p, up, 3.6), up, [{ len: 0.5, r0: 0.5, r1: 0.5 }]);
    mover({ type: 'bob', c: p, axis: up, amp: 0.4, freq: 1.5 }, function () {
      tube(B, [vmad(c, up, 1.5), vmad(c, up, 3.4)], function () { return 0.05; }, { seg: 5 });
      withSlot(pick([PINK, BLUE, PORC]), function () {
        sheet(12, 28, function (u, v) { var t = u * 1.75, a = v * Math.PI * 2, r = Math.sin(t) * 1.9 * (1 + 0.05 * Math.cos(a * 8) * u); return vmad(vmad(c, up, Math.cos(t) * 1.6), around(X, Z, a), r); });
        for (var k = 0; k < 4; k++) { var pts = [], d = around(X, Z, k * 1.571 + 0.4); for (var i = 0; i <= 30; i++) pts.push(vmad(vmad(vmad(c, up, 0.9 - i * 0.11), d, 0.3 + 0.12 * Math.sin(i * 0.6 + k)), vcross(d, up), 0.2 * Math.cos(i * 0.6 + k))); tube(B, pts, function (i) { return 0.24 - 0.006 * i; }, { seg: 7 }); }
      });
      for (var j = 0; j < 12; j++) { var dj = around(X, Z, j / 12 * Math.PI * 2), q = []; for (var m = 0; m <= 24; m++) q.push(vmad(vmad(vmad(c, up, -0.2 - m * 0.13), dj, 1.8), vcross(dj, up), 0.16 * Math.sin(m * 0.7 + j))); tube(B, q, function () { return 0.035; }, { seg: 4 }); sphere(B, vmad(vmad(c, up, -0.25), dj, 1.86), 0.12, 3, 6, 8); }
    });
    light(c, 12, [0.8, 0.6, 1]);
    socket(id, vmad(p, up, 3.8)); port(id, vmad(p, up, 4.1), up, 0.35);
  }
  function devSub(id, p) {   // a little yellow submarine with crew at the portholes
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2];
    withSlot(YELLOW, function () {
      ellipsoid(B, p, X, up, Z, [3, 1.35, 1.3], 0, 16, 26);
      lathe(B, at(p, X, 0.2, up, 1), up, [{ len: 1, r0: 0.75, r1: 0.65 }, { len: 0.12, r0: 0.75, r1: 0.75 }], 0, 20);
      [-1, 1].forEach(function (s) { box(B, at(p, X, -2.4, Z, s * 0.9), X, up, Z, [0.45, 0.07, 0.55], 0); box(B, at(p, X, -2.4, up, s * 0.9), X, Z, up, [0.45, 0.07, 0.5], 0); });
    });
    withSlot(RED, function () { tube(B, resample(catmull([at(p, X, 0.2, up, 2), at(p, X, 0.2, up, 3), at(p, X, 0.4, up, 3.2), at(p, X, 0.9, up, 3.2)], 8), 0.1), function () { return 0.13; }, { seg: 8 }); });
    [-1, 1].forEach(function (s) { [-0.9, 0.2, 1.3].forEach(function (x, i) { var z = 1.3 * Math.sqrt(1 - x * x / 9); withSlot(3, function () { ring(at(p, X, x, up, 0.1, Z, s * z), X, up, 0.42, 0.09); }); if (i === 1) addEye({ c: at(p, X, x, up, 0.1, Z, s * (z - 0.2)), r: 0.4, rest: vmul(Z, s), look: vmul(Z, s), seed: rnd(100) }); else sphere(B, at(p, X, x, up, 0.1, Z, s * (z - 0.25)), 0.36, 3, 8, 12); }); });
    var pc = at(p, X, -3.2);
    lathe(B, at(p, X, -2.8), vmul(X, -1), [{ len: 0.6, r0: 0.3, r1: 0.2 }]);
    mover({ type: 'spin', c: pc, axis: X, speed: 6 }, function () { sphere(B, pc, 0.22, 0, 8, 10); for (var k = 0; k < 3; k++) { var d = around(up, Z, k * 2.094), Yb = vnorm(vmad(vcross(X, d), X, 0.6)); ellipsoid(B, vmad(pc, d, 0.6), d, Yb, vcross(d, Yb), [0.55, 0.26, 0.06], 0, 6, 10); } });
    vent(at(p, X, -3.7), vmul(X, -1), 4); light(at(p, X, 3.2), 10);
    withSlot(0, function () { lathe(B, vmad(p, up, -2.4), up, [{ len: 0.3, r0: 0.6, r1: 0.6 }, { len: 1.1, r0: 0.3, r1: 0.3 }]); });
    socket(id, p); port(id, vmad(p, up, -2.4), [0, -1, 0], 0.45);
  }

  /* ---------- the toy box ---------- */
  var TOYS = [RED, YELLOW, BLUE, LEAF, PINK];
  function devBlocks(id, p) {   // a tower of toy blocks, the top one jumping
    var up = [0, 1, 0], o = vmad(p, up, -2.6);
    lathe(B, vmad(o, up, -0.5), up, [{ len: 0.3, r0: 0.6, r1: 0.6 }, { len: 0.2, r0: 2.4, r1: 2.4 }], 0, 28);
    function block(c, s, k) {
      var F = yawFrame(); withSlot(TOYS[k % 5], function () { box(B, c, F[0], up, F[2], [s, s, s], 0); });
      withSlot(PORC, function () { [F[0], F[2]].forEach(function (d) { [-1, 1].forEach(function (g) { var e = vcross(d, up), f = vmad(c, d, g * s); if (k % 2) lathe(B, f, vmul(d, g), [{ len: 0.06, r0: s * 0.6, r1: s * 0.6 }], 0, k % 4 === 1 ? 3 : 20); else { box(B, f, e, up, d, [s * 0.6, s * 0.17, 0.06], 0); box(B, f, e, up, d, [s * 0.17, s * 0.6, 0.06], 0); } }); }); });
    }
    var F0 = yawFrame(), k0 = ri(0, 4);
    block(at(o, F0[0], -1.05, up, 0.65), 0.85, k0); block(at(o, F0[0], 1.05, up, 0.65), 0.85, k0 + 1); block(vmad(o, up, 2.3), 0.8, k0 + 2); block(vmad(o, up, 3.8), 0.7, k0 + 3);
    mover({ type: 'pop', c: p, axis: up, amp: 1.1, freq: 0.5 }, function () { block(vmad(o, up, 5.05), 0.55, k0 + 4); });
    socket(id, vmad(o, up, -0.3)); port(id, vmad(o, up, -0.5), [0, -1, 0], 0.45);
  }
  function devTop(id, p) {   // a humming top
    var ax = vnorm(vmad([0, 1, 0], randPerp([0, 1, 0]), 0.18)), o = vmad(p, ax, -1.6);
    lathe(B, vmad(o, [0, 1, 0], -1.5), [0, 1, 0], [{ len: 0.3, r0: 0.7, r1: 0.7 }, { len: 0.9, r0: 0.3, r1: 0.3 }, { len: 0.25, r0: 1, r1: 1 }], 0, 24);
    mover({ type: 'spin', c: o, axis: ax, speed: 8 }, function () {
      var h = 0; [[0.5, 0.06, 0.6], [0.55, 0.6, 1.6], [0.35, 1.6, 2.2], [0.35, 2.2, 2.2], [0.35, 2.2, 1.6], [0.5, 1.6, 0.5]].forEach(function (q, i) { withSlot(TOYS[(i * 2) % 5], function () { lathe(B, vmad(o, ax, h), ax, [{ len: q[0], r0: q[1], r1: q[2], cap0: false, cap1: false }], 0, 30); }); h += q[0]; });
      withSlot(WOOD, function () { lathe(B, vmad(o, ax, h - 0.1), ax, [{ len: 1, r0: 0.16, r1: 0.16 }, { len: 0.3, r0: 0.3, r1: 0.3, bulge: 0.1 }], 0, 12); });
      var F = frameOf(ax); for (var k = 0; k < 8; k++) sphere(B, vmad(vmad(o, ax, 1.57), around(F[0], F[2], k / 8 * Math.PI * 2), 2.2), 0.16, 3, 6, 8);
    });
    socket(id, vmad(o, [0, 1, 0], -1.3)); port(id, vmad(o, [0, 1, 0], -1.5), [0, -1, 0], 0.45);
  }
  function devStacker(id, p) {   // stacking rings with a ball that bounces off the top
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2], o = vmad(p, up, -2.8), y = 0.75;
    withSlot(WOOD, function () { lathe(B, o, up, [{ len: 0.35, r0: 2, r1: 2, bulge: 0.08 }, { len: 4.4, r0: 0.35, r1: 0.25 }], 0, 28); });
    for (var k = 0; k < 5; k++) { var t = 0.46 - k * 0.03; withSlot(TOYS[k], function () { ring(vmad(o, up, y), X, Z, 1.5 - k * 0.22, t, { seg: 14 }); }); y += t * 1.85; }
    withSlot(RED, function () { mover({ type: 'bounce', c: p, axis: up, amp: 1.3, freq: 2.4 }, function () { sphere(B, vmad(o, up, 5.35), 0.6, 0, 12, 16); }); });
    socket(id, vmad(o, up, 0.15)); port(id, o, [0, -1, 0], 0.45);
  }
  function devTrain(id, p) {   // a toy train going round and round
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2], o = vmad(p, up, -0.8), R1 = 3.1;
    withSlot(WOOD, function () { for (var k = 0; k < 26; k++) { var d = around(X, Z, k / 26 * Math.PI * 2); box(B, vmad(o, d, R1), d, up, vcross(d, up), [0.65, 0.07, 0.13], 0); } });
    withSlot(3, function () { ring(vmad(o, up, 0.12), X, Z, R1 - 0.36, 0.06, { seg: 6 }); ring(vmad(o, up, 0.12), X, Z, R1 + 0.36, 0.06, { seg: 6 }); });
    for (var s = 0; s < 4; s++) tube(B, [vmad(o, up, -0.6), vmad(vmad(o, up, -0.1), around(X, Z, s * 1.571 + 0.12), R1)], function () { return 0.1; }, { seg: 6 });
    lathe(B, vmad(o, up, -1.6), up, [{ len: 0.3, r0: 0.7, r1: 0.7 }, { len: 1, r0: 0.4, r1: 0.4 }, { len: 0.3, r0: 0.6, r1: 0.6 }]);
    withSlot(LEAF, function () { lathe(B, vmad(o, up, 0), up, [{ len: 1.1, r0: 1.1, r1: 0.35 }, { len: 1, r0: 0.9, r1: 0.25 }, { len: 0.9, r0: 0.65, r1: 0.03 }], 0, 18); });
    mover({ type: 'spin', c: o, axis: up, speed: 0.9 }, function () {
      for (var c = 0; c < 4; c++) {
        var a = c * 0.52, d = around(X, Z, a), f = vcross(up, d), q = vmad(vmad(o, d, R1), up, 0.62);   // f points the way it travels
        withSlot([RED, BLUE, YELLOW, LEAF][c], function () {
          if (!c) { lathe(B, at(q, f, -0.1, up, 0.1), f, [{ len: 0.85, r0: 0.34, r1: 0.34 }, { len: 0.1, r0: 0.38, r1: 0.38 }], 0, 16); box(B, at(q, f, -0.4, up, 0.25), f, up, d, [0.3, 0.55, 0.42], 0); }
          else { box(B, q, f, up, d, [0.6, 0.3, 0.42], 0); }
        });
        if (!c) { withSlot(YELLOW, function () { lathe(B, at(q, f, 0.5, up, 0.35), up, [{ len: 0.5, r0: 0.12, r1: 0.22 }], 0, 12); box(B, at(q, f, -0.4, up, 0.85), f, up, d, [0.42, 0.06, 0.52], 0); }); sphere(B, at(q, f, 0.9, up, 0.1), 0.14, 3, 6, 8); }
        else withSlot(MARBLES[c + 1], function () { [-0.28, 0.28].forEach(function (x) { sphere(B, at(q, f, x, up, 0.42), 0.26, 0, 8, 10); }); });
        [-1, 1].forEach(function (e) { [-0.35, 0.35].forEach(function (x) { lathe(B, at(q, f, x, up, -0.28, d, e * 0.4), vmul(d, e), [{ len: 0.12, r0: 0.22, r1: 0.22 }], 1, 12); }); });
      }
    });
    socket(id, vmad(o, up, -1.4)); port(id, vmad(o, up, -1.6), [0, -1, 0], 0.45);
  }
  function devTeddy(id, p) {   // a teddy bear waving
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2], h = vmad(p, up, 1.35), fur = pick([TERRA, WOOD, PORC]);
    withSlot(fur, function () {
      ellipsoid(B, vmad(p, up, -0.6), X, up, Z, [1.1, 1.35, 1.2], 0, 14, 18); sphere(B, h, 1, 0, 14, 18);
      [-1, 1].forEach(function (s) {
        sphere(B, at(h, up, 0.8, Z, s * 0.75), 0.38, 0, 8, 12);
        tube(B, resample(catmull([at(p, X, 0.2, up, -1.5, Z, s * 0.7), at(p, X, 1.1, up, -1.6, Z, s * 0.85), at(p, X, 1.8, up, -1.5, Z, s * 1)], 8), 0.12), function () { return 0.45; }, { seg: 12 }); sphere(B, at(p, X, 1.85, up, -1.45, Z, s * 1), 0.5, 0, 8, 12);
      });
      tube(B, [at(p, up, 0.1, Z, -1), at(p, X, 0.5, up, -0.7, Z, -1.6)], function () { return 0.36; }, { seg: 10 }); sphere(B, at(p, X, 0.5, up, -0.7, Z, -1.6), 0.4, 0, 8, 12);
      var sh = at(p, up, 0.15, Z, 1);
      mover({ type: 'swing', c: sh, axis: X, amp: 0.35, freq: 4 }, function () { sphere(B, sh, 0.36, 0, 8, 12); tube(B, [sh, at(sh, up, 1.1, Z, 0.95)], function () { return 0.36; }, { seg: 10 }); sphere(B, at(sh, up, 1.15, Z, 1), 0.42, 0, 8, 12); });
    });
    withSlot(fur === PORC ? PINK : PORC, function () { ellipsoid(B, at(h, X, 0.85, up, -0.25), X, up, Z, [0.4, 0.33, 0.42], 0, 8, 12); ellipsoid(B, at(p, X, 0.45, up, -0.6), X, up, Z, [0.75, 0.9, 0.8], 0, 10, 14); });
    sphere(B, at(h, X, 1.24, up, -0.12), 0.13, 1, 6, 8); [-1, 1].forEach(function (s) { sphere(B, at(h, X, 0.86, up, 0.25, Z, s * 0.38), 0.14, 1, 8, 10); });
    withSlot(RED, function () { [-1, 1].forEach(function (s) { ellipsoid(B, at(p, X, 1, up, 0.45, Z, s * 0.4), Z, up, X, [0.4, 0.26, 0.14], 0, 8, 10); }); sphere(B, at(p, X, 1.05, up, 0.45), 0.16, 0, 6, 8); });
    lathe(B, vmad(p, up, -3), up, [{ len: 0.3, r0: 0.7, r1: 0.7 }, { len: 0.6, r0: 0.35, r1: 0.35 }, { len: 0.2, r0: 2, r1: 2 }], 0, 28);
    socket(id, vmad(p, up, -2.7)); port(id, vmad(p, up, -3), [0, -1, 0], 0.45);
  }

  /* ---------- the space station ---------- */
  function devPlanet(id, p) {   // a ringed planet with moons on arms
    var ax = vnorm(vmad([0, 1, 0], randPerp([0, 1, 0]), 0.4)), F = frameOf(ax), s = pick([[BLUE, LEAF], [TERRA, YELLOW], [PINK, PORC], [RED, TERRA]]);
    lathe(B, vmad(p, ax, -3.4), ax, [{ len: 0.4, r0: 0.6, r1: 0.6 }, { len: 1.6, r0: 0.15, r1: 0.15 }]);
    withSlot(s[0], function () { mover({ type: 'spin', c: p, axis: ax, speed: 0.5 }, function () {
      sphere(B, p, 1.6, 0, 18, 28);
      withSlot(s[1], function () { for (var k = 0; k < 9; k++) { var d = randDir(), Fd = frameOf(d); ellipsoid(B, vmad(p, d, 1.53), Fd[0], d, Fd[2], [rnd(0.25, 0.6), 0.12, rnd(0.25, 0.6)], 0, 8, 12); } });
    }); });
    withSlot(3, function () { [2.15, 2.4, 2.65].forEach(function (r, i) { ring(p, F[0], F[2], r, [0.07, 0.11, 0.05][i], { seg: 6 }); }); });
    tube(B, [vmad(p, F[0], -2.65), vmad(p, F[0], 2.65)], function () { return 0.05; }, { seg: 5 });
    [[3.4, 0.35, 0.9, -2.2], [4, 0.24, -0.6, -2.5]].forEach(function (m, i) { withSlot([PORC, YELLOW][i], function () { mover({ type: 'spin', c: p, axis: ax, speed: m[2] }, function () {
      var c = vmad(p, ax, m[3]), d = around(F[0], F[2], i * 2), e = vmad(c, d, m[0]); ring(c, F[0], F[2], 0.2, 0.08, { seg: 6 }); tube(B, resample(catmull([vmad(c, d, 0.2), e, vmad(e, ax, 1.6)], 8), 0.15), function () { return 0.05; }, { seg: 5 }); sphere(B, vmad(e, ax, 1.8), m[1], 0, 10, 12);
    }); }); });
    socket(id, vmad(p, ax, -3.1)); port(id, vmad(p, ax, -3.4), vmul(ax, -1), 0.45);
  }
  function devSatellite(id, p) {   // a satellite turning its solar panels
    var ax = randDir(), F = frameOf(ax), X = F[0], Z = F[2];
    lathe(B, vmad(p, ax, -3), ax, [{ len: 0.4, r0: 0.55, r1: 0.55 }, { len: 1.8, r0: 0.18, r1: 0.18 }]);
    mover({ type: 'spin', c: p, axis: ax, speed: 0.35 }, function () {
      withSlot(YELLOW, function () { box(B, p, X, ax, Z, [0.8, 1, 0.8], 0); });
      [-1, 1].forEach(function (s) {
        tube(B, [vmad(p, X, s * 0.8), vmad(p, X, s * 1.5)], function () { return 0.1; }, { seg: 6 });
        withSlot(BLUE, function () { box(B, vmad(p, X, s * 2.9), X, ax, Z, [1.4, 0.85, 0.05], 0); });
        withSlot(3, function () { for (var k = 0; k < 5; k++) box(B, vmad(p, X, s * (1.5 + k * 0.7)), X, ax, Z, [0.03, 0.9, 0.08], 0); [-0.85, 0, 0.85].forEach(function (y) { box(B, at(p, X, s * 2.9, ax, y), X, ax, Z, [1.42, 0.03, 0.08], 0); }); });
      });
      withSlot(PORC, function () { sheet(5, 24, function (u, v) { return vmad(vmad(vmad(p, Z, 1.1 + u * u * 0.5), X, Math.cos(v * 6.2832) * u * 0.9), ax, Math.sin(v * 6.2832) * u * 0.9); }); });
      tube(B, [vmad(p, Z, 0.8), vmad(p, Z, 1.8)], function () { return 0.06; }, { seg: 5 }); sphere(B, vmad(p, Z, 1.85), 0.12, 3, 6, 8);
      tube(B, [vmad(p, ax, 1), vmad(p, ax, 2.4)], function () { return 0.04; }, { seg: 4 }); sphere(B, vmad(p, ax, 2.45), 0.13, 3, 6, 8);
    });
    socket(id, vmad(p, ax, -2.7)); port(id, vmad(p, ax, -3), vmul(ax, -1), 0.42);
  }
  function devDish(id, p) {   // a radar dish sweeping the sky
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2], o = vmad(p, up, -2.8), c = vmad(p, up, 0.3), d = vnorm(vmad(X, up, 0.7)), E = frameOf(d);
    lathe(B, o, up, [{ len: 0.4, r0: 1.2, r1: 1.2 }, { len: 1.4, r0: 0.9, r1: 0.45 }, { len: 0.4, r0: 0.65, r1: 0.65 }], 0, 24);
    mover({ type: 'spin', c: p, axis: up, speed: 0.6 }, function () {
      [-1, 1].forEach(function (s) { tube(B, [at(o, up, 2.2, Z, s * 0.4), at(c, Z, s * 0.4)], function () { return 0.13; }, { seg: 6 }); });
      lathe(B, vmad(c, Z, -0.6), Z, [{ len: 1.2, r0: 0.28, r1: 0.28 }], 0, 12);
      withSlot(PORC, function () { sheet(8, 36, function (u, v) { return vmad(vmad(c, d, 0.2 + u * u * 1), around(E[0], E[2], v * Math.PI * 2), 0.05 + u * 2.4); }); });
      for (var k = 0; k < 3; k++) tube(B, [vmad(vmad(c, d, 0.85), around(E[0], E[2], k * 2.094), 1.9), vmad(c, d, 2.4)], function () { return 0.05; }, { seg: 5 });
      withSlot(RED, function () { sphere(B, vmad(c, d, 2.4), 0.24, 0, 8, 10); }); sphere(B, vmad(c, d, 2.7), 0.13, 3, 6, 8);
    });
    socket(id, vmad(o, up, 0.2)); port(id, o, [0, -1, 0], 0.5);
  }
  function devAstro(id, p) {   // an astronaut floating on an air hose
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2], h = vmad(p, up, 1.35);
    mover({ type: 'swing', c: vmad(p, X, -1.2), axis: Z, amp: 0.12, freq: 0.9 }, function () {
      withSlot(PORC, function () {
        ellipsoid(B, p, X, up, Z, [0.85, 1.1, 0.95], 0, 14, 18); sphere(B, h, 0.95, 0, 16, 20); box(B, at(p, X, -0.95, up, 0.2), X, up, Z, [0.4, 0.9, 0.75], 0);
        [-1, 1].forEach(function (s) {
          var arm = s > 0 ? [at(p, up, 0.6, Z, 0.8), at(p, X, 0.3, up, 1, Z, 1.6), at(p, X, 0.5, up, 1.9, Z, 1.8)] : [at(p, up, 0.6, Z, -0.8), at(p, X, 0.4, up, 0.1, Z, -1.5), at(p, X, 1.1, up, -0.1, Z, -1.5)];
          tube(B, resample(catmull(arm, 8), 0.12), function () { return 0.32; }, { seg: 10 });
          var leg = [at(p, up, -0.8, Z, s * 0.45), at(p, X, 0.4, up, -1.7, Z, s * 0.6), at(p, X, 0.1 - s * 0.3, up, -2.5, Z, s * 0.6)]; tube(B, resample(catmull(leg, 8), 0.12), function () { return 0.38; }, { seg: 10 });
          withSlot(RED, function () { sphere(B, arm[2], 0.38, 0, 8, 12); ellipsoid(B, vmad(leg[2], X, 0.15), X, up, Z, [0.6, 0.32, 0.38], 0, 8, 12); });
        });
      });
      withSlot(3, function () { ellipsoid(B, vmad(h, X, 0.32), X, up, Z, [0.75, 0.62, 0.74], 0, 14, 18); });
      box(B, at(p, X, 0.85, up, 0.15), X, up, Z, [0.12, 0.25, 0.4], 0); [-0.2, 0, 0.2].forEach(function (z, i) { withSlot(TOYS[i], function () { sphere(B, at(p, X, 0.98, up, 0.2, Z, z), 0.07, 0, 6, 8); }); });
    });
    lathe(B, vmad(p, X, -2), X, [{ len: 0.3, r0: 0.5, r1: 0.5 }, { len: 0.6, r0: 0.3, r1: 0.3 }]);
    socket(id, vmad(p, X, -1.6)); port(id, vmad(p, X, -2), vmul(X, -1), 0.42);
  }

  /* ---------- fractal objects ---------- */
  function devSponge(id, p) {   // a Menger sponge
    var ax = vnorm(vmad([0, 1, 0], randPerp([0, 1, 0]), 0.5)), F = frameOf(ax), X = F[0], Z = F[2], h = 1.9;
    lathe(B, vmad(p, ax, -4.2), ax, [{ len: 0.4, r0: 0.6, r1: 0.6 }, { len: 2.4, r0: 0.2, r1: 0.2 }]);
    function solid(x, y, z) { if (Math.min(x, y, z) < 0 || Math.max(x, y, z) > 8) return false; for (var k = 0; k < 2; k++) { if ((x % 3 === 1) + (y % 3 === 1) + (z % 3 === 1) > 1) return false; x = Math.floor(x / 3); y = Math.floor(y / 3); z = Math.floor(z / 3); } return true; }
    var s = h / 9, A = [X, ax, Z];
    withSlot(pick([YELLOW, BLUE, PINK, 0, 1]), function () { mover({ type: 'spin', c: p, axis: ax, speed: 0.4 }, function () {
      for (var x = 0; x < 9; x++) for (var y = 0; y < 9; y++) for (var z = 0; z < 9; z++) {
        if (!solid(x, y, z)) continue; var c = vmad(vmad(vmad(p, X, (2 * x - 8) * s), ax, (2 * y - 8) * s), Z, (2 * z - 8) * s);
        for (var a = 0; a < 3; a++) for (var g = -1; g < 2; g += 2) {   // only the faces that show
          var n = [0, 0, 0]; n[a] = g; if (solid(x + n[0], y + n[1], z + n[2])) continue;
          var N = vmul(A[a], g), U = A[(a + 1) % 3], V = A[(a + 2) % 3], f = vmad(c, N, s); B.ensure(4); var b0 = B.cur.n;
          [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (k) { B.vert(vmad(vmad(f, U, k[0] * s), V, k[1] * s), N, k[0] * s, k[1] * s, 0); });
          B.tri(b0, b0 + 1, b0 + 2); B.tri(b0 + 1, b0 + 3, b0 + 2);
        }
      }
    }); });
    socket(id, vmad(p, ax, -4)); port(id, vmad(p, ax, -4.2), vmul(ax, -1), 0.45);
  }
  function devPyramid(id, p) {   // a Sierpinski pyramid with a glowing heart
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2], o = vmad(p, up, -1.6), slot = pick([RED, LEAF, YELLOW, BLUE]);
    lathe(B, vmad(o, up, -1.8), up, [{ len: 0.3, r0: 0.8, r1: 0.8 }, { len: 1.2, r0: 0.3, r1: 0.3 }, { len: 0.2, r0: 2.4, r1: 2.4 }], 0, 30);
    var top = vmad(o, up, 4.4), b = [0, 1, 2].map(function (k) { return vmad(o, around(X, Z, k * 2.0944), 3); });
    function tet(v, k) {
      if (k) { for (var i = 0; i < 4; i++) tet(v.map(function (q) { return vmul(vadd(q, v[i]), 0.5); }), k - 1); return; }
      var m = vmul(vadd(vadd(v[0], v[1]), vadd(v[2], v[3])), 0.25);
      [[0, 1, 2], [0, 2, 3], [0, 3, 1], [1, 3, 2]].forEach(function (t) {
        var P = t.map(function (i) { return v[i]; }), n = vnorm(vcross(vsub(P[1], P[0]), vsub(P[2], P[0]))); if (vdot(n, vsub(P[0], m)) < 0) n = vmul(n, -1);
        B.ensure(3); var b0 = B.cur.n; P.forEach(function (q, i) { B.vert(q, n, i, i === 1 ? 1 : 0, 0); }); B.tri(b0, b0 + 1, b0 + 2);
      });
    }
    mover({ type: 'spin', c: o, axis: up, speed: 0.35 }, function () { withSlot(slot, function () { tet([top].concat(b), 4); }); sphere(B, vmad(o, up, 1.2), 0.42, 3, 8, 12); });
    light(vmad(o, up, 1.2), 11);
    socket(id, vmad(o, up, -1.6)); port(id, vmad(o, up, -1.8), [0, -1, 0], 0.45);
  }
  function devFlake(id, p) {   // a sphereflake: balls covered in balls covered in balls
    var ax = randDir(), slots = pick([[BLUE, PORC, RED], [0, 3, 1], [PINK, YELLOW, BLUE], [3, 3, 3]]);
    lathe(B, vmad(p, ax, -4), ax, [{ len: 0.4, r0: 0.55, r1: 0.55 }, { len: 2.4, r0: 0.2, r1: 0.2 }]);
    mover({ type: 'spin', c: p, axis: ax, speed: -0.5 }, function () {
      (function ball(c, r, d, k) {
        withSlot(slots[k], function () { sphere(B, c, r, 0, [18, 10, 6][k], [26, 14, 8][k]); }); if (k > 1) return;
        var F = frameOf(d);
        for (var i = 0; i < 9; i++) { var el = i < 6 ? 0 : 0.96, a = i < 6 ? i * 1.0472 : i * 2.0944 + 0.5, e = vadd(vmul(around(F[0], F[2], a), Math.cos(el)), vmul(d, Math.sin(el))); ball(vmad(c, e, r * 1.36), r * 0.37, e, k + 1); }
      })(p, 1.6, ax, 0);
    });
    socket(id, vmad(p, ax, -3.7)); port(id, vmad(p, ax, -4), vmul(ax, -1), 0.42);
  }
  function devFractree(id, p) {   // a tree whose every branch is a smaller tree
    var up = [0, 1, 0], o = vmad(p, up, -3.4), tw = rnd(0.42, 0.62), fruit = pick([RED, PINK, YELLOW]);
    withSlot(TERRA, function () { lathe(B, o, up, [{ len: 1.1, r0: 0.8, r1: 1.2 }, { len: 0.25, r0: 1.35, r1: 1.35 }], 0, 24); });
    mover({ type: 'swing', c: vmad(o, up, 1.2), axis: randPerp(up), amp: 0.05, freq: 1.1 }, function () {
      (function branch(q, d, s, L, k) {
        var e = vmad(q, d, L), r = L * 0.11; withSlot(WOOD, function () { tube(B, [q, vmul(vadd(q, e), 0.5), e], function (i) { return r * (1 - i * 0.14); }, { seg: k > 2 ? 8 : 5 }); });
        if (!k) { withSlot(chance(0.15) ? fruit : LEAF, function () { ellipsoid(B, e, d, s, vcross(d, s), [0.3, 0.17, 0.1], 0, 5, 7); }); return; }
        withSlot(WOOD, function () { sphere(B, e, r * 0.75, 0, 5, 7); });
        var t = vcross(d, s);   // each fork turns a quarter, so the crown fills out
        [-1, 1].forEach(function (g) { var nd = vnorm(vadd(vmul(d, Math.cos(tw)), vmul(s, g * Math.sin(tw)))); branch(e, nd, t, L * 0.78, k - 1); });
      })(vmad(o, up, 1.2), up, randPerp(up), 1.5, 6);
    });
    socket(id, vmad(o, up, 0.2)); port(id, o, [0, -1, 0], 0.5);
  }
  function devHilbert(id, p) {   // one pipe folded into a cube: a Hilbert curve
    var F = yawFrame(), P = [], n = chance(0.5) ? 4 : 8, L = 5.2 / (n - 1), r = L * 0.24;
    P = hilbertPoints(n);
    var at3 = P.map(function (q) { var v = p; for (var t = 0; t < 3; t++) v = vmad(v, F[t], q[t] * L - 2.6); return v; }), pts = [at3[0]];
    for (var i = 1; i < at3.length - 1; i++) { var a = at3[i - 1], c = at3[i], e = at3[i + 1]; pts.push(vadd(vmul(c, 0.7), vmul(a, 0.3)), vadd(vmul(c, 0.84), vmul(vadd(a, e), 0.08)), vadd(vmul(c, 0.7), vmul(e, 0.3))); }
    pts.push(at3[at3.length - 1]);
    withSlot(pick([0, 1, 3, RED, BLUE]), function () { tube(B, pts, function () { return r; }, { seg: n > 4 ? 6 : 10 }); });
    [[0, 1], [at3.length - 1, at3.length - 2]].forEach(function (q) {   // both ends come out as ports
      var e = at3[q[0]], d = vnorm(vsub(e, p)), m = vmad(e, d, 1); sphere(B, e, r, 0, 8, 10); tube(B, [e, m], function () { return r; }, { seg: 10 });
      lathe(B, vmad(e, d, 0.7), d, [{ len: 0.4, r0: r, r1: 0.5 }, { len: 0.3, r0: 0.6, r1: 0.6 }]); port(id, vmad(e, d, 1.4), d, 0.42);
    });
    socket(id, at3[0]);
  }
  function hilbertPoints(n) {   // Skilling's transform: step number -> grid point, so neighbours in the list are neighbours in space
    var bits = Math.round(Math.log(n) / Math.LN2), out = [];
    for (var h = 0; h < n * n * n; h++) {
      var X = [0, 0, 0], i, Q, t;
      for (i = 0; i < bits * 3; i++) if (h >> (bits * 3 - 1 - i) & 1) X[i % 3] |= 1 << (bits - 1 - Math.floor(i / 3));
      t = X[2] >> 1; for (i = 2; i > 0; i--) X[i] ^= X[i - 1]; X[0] ^= t;
      for (Q = 2; Q !== n; Q <<= 1) { var M = Q - 1; for (i = 2; i >= 0; i--) { if (X[i] & Q) X[0] ^= M; else { t = (X[0] ^ X[i]) & M; X[0] ^= t; X[i] ^= t; } } }
      out.push(X);
    }
    return out;
  }
  function devKoch(id, p) {   // Koch snowflakes turning inside each other
    var ax = vnorm([rnd(-1, 1), rnd(-0.3, 0.3), rnd(0.3, 1)]), F = frameOf(ax), X = F[0], Z = F[2];
    lathe(B, vmad(p, ax, -1), ax, [{ len: 2, r0: 0.22, r1: 0.22 }], 0, 12); [-1, 1].forEach(function (s) { sphere(B, vmad(p, ax, s), 0.34, 0, 8, 12); });
    [[3.1, 3, 0.35], [2.05, 2, -0.6], [1.15, 1, 1]].forEach(function (q, j) {
      var v = [], k; for (k = 0; k < 3; k++) v.push([Math.cos(k * 2.0944), Math.sin(k * 2.0944)]);
      for (var it = 0; it < q[1]; it++) { var w = []; v.forEach(function (a, i) { var b = v[(i + 1) % v.length], d = [(b[0] - a[0]) / 3, (b[1] - a[1]) / 3], c = [a[0] + d[0], a[1] + d[1]]; w.push(a, c, [c[0] + d[0] * 0.5 + d[1] * 0.866, c[1] + d[1] * 0.5 - d[0] * 0.866], [c[0] + d[0], c[1] + d[1]]); }); v = w; }
      var P = v.map(function (a) { return vmad(vmad(p, X, a[0] * q[0]), Z, a[1] * q[0]); }); P.push(P[0]);
      withSlot([PORC, BLUE, 3][j], function () { mover({ type: 'spin', c: p, axis: ax, speed: q[2] }, function () {
        for (var i = 0; i < P.length - 1; i++) { var d = vnorm(vsub(P[i + 1], P[i])), m = vmul(vadd(P[i], P[i + 1]), 0.5); box(B, m, d, ax, vcross(d, ax), [vdist(P[i], P[i + 1]) / 2 + 0.04, 0.16, 0.06], 0); }
        for (k = 0; k < 3; k++) tube(B, [p, vmad(vmad(p, X, Math.cos(k * 2.0944) * q[0]), Z, Math.sin(k * 2.0944) * q[0])], function () { return 0.05; }, { seg: 5 });
      }); });
    });
    lathe(B, vmad(p, ax, -4), ax, [{ len: 0.4, r0: 0.55, r1: 0.55 }, { len: 2.7, r0: 0.18, r1: 0.18 }]);
    socket(id, vmad(p, ax, -3.7)); port(id, vmad(p, ax, -4), vmul(ax, -1), 0.42);
  }
  function devRomanesco(id, p) {   // a romanesco: a cauliflower made of cauliflowers
    var up = [0, 1, 0], o = vmad(p, up, -1.8);
    lathe(B, vmad(o, up, -1.6), up, [{ len: 0.3, r0: 0.7, r1: 0.7 }, { len: 1, r0: 0.32, r1: 0.32 }, { len: 0.2, r0: 1.9, r1: 1.9 }], 0, 28);
    withSlot(LEAF, function () {
      for (var k = 0; k < 7; k++) { var d = around([1, 0, 0], [0, 0, 1], k * 0.8976), l = vnorm(vmad(d, up, 0.9)), sd = vnorm(vcross(l, up)); ellipsoid(B, vmad(vmad(o, d, 2), up, 0.3), l, sd, vcross(l, sd), [1.2, 0.75, 0.1], 0, 7, 10); }
      mover({ type: 'spin', c: p, axis: up, speed: 0.25 }, function () {
        (function head(c, d, R, n, k) {   // buds in a golden spiral, big at the rim and tiny at the tip
          var F = frameOf(d); lathe(B, c, d, [{ len: R * 1.5, r0: R * 0.85, r1: R * 0.1 }], 0, k ? 14 : 6);
          for (var i = 0; i < n; i++) {
            var t = Math.pow((i + 0.5) / n, 0.62), e = around(F[0], F[2], i * 2.39996), r = R * 0.34 * (1.06 - t * 0.85);
            var q = vmad(vmad(c, d, R * 1.5 * t), e, R * (0.85 - 0.75 * t)), nd = vnorm(vmad(vmul(e, 0.85 * (1 - t) + 0.1), d, 0.45 + t));
            if (k) head(q, nd, r * 1.25, 9, k - 1); else lathe(B, q, nd, [{ len: r * 2.1, r0: r * 1.15, r1: 0.005 }], 0, 5);
          }
        })(o, up, 2, 46, 1);
      });
    });
    socket(id, vmad(o, up, -1.4)); port(id, vmad(o, up, -1.6), [0, -1, 0], 0.45);
  }
  function devDucks(id, p) {   // a duck on a duck on a duck on a duck
    var F = yawFrame(), X = F[0], up = F[1], Z = F[2], c = vmad(p, up, -1.9), s = 1.75;
    lathe(B, vmad(p, up, -4.4), up, [{ len: 0.3, r0: 0.7, r1: 0.7 }, { len: 1, r0: 0.32, r1: 0.32 }, { len: 0.2, r0: 1.7, r1: 1.7 }], 0, 28);
    function duck(c, s) {
      withSlot(YELLOW, function () {
        ellipsoid(B, c, X, up, Z, [1.15 * s, 0.75 * s, 0.85 * s], 0, 12, 16);
        var tl = vnorm(vmad(X, up, -0.8)); ellipsoid(B, at(c, X, -1.05 * s, up, 0.35 * s), tl, vcross(Z, tl), Z, [0.4 * s, 0.22 * s, 0.35 * s], 0, 7, 9);
        sphere(B, at(c, X, 0.85 * s, up, 0.95 * s), 0.56 * s, 0, 10, 14); [-1, 1].forEach(function (g) { ellipsoid(B, at(c, X, -0.15 * s, up, 0.1 * s, Z, g * 0.8 * s), X, up, Z, [0.6 * s, 0.36 * s, 0.14 * s], 0, 7, 10); });
      });
      withSlot(RED, function () { ellipsoid(B, at(c, X, 1.42 * s, up, 0.88 * s), X, up, Z, [0.34 * s, 0.1 * s, 0.26 * s], 0, 6, 10); });
      [-1, 1].forEach(function (g) { sphere(B, at(c, X, 1.22 * s, up, 1.15 * s, Z, g * 0.32 * s), 0.1 * s, 1, 6, 8); });
    }
    mover({ type: 'swing', c: vmad(c, up, -1.2), axis: X, amp: 0.07, freq: 1.6 }, function () {
      for (var k = 0; k < 6; k++) { duck(c, s); c = at(c, up, s * 1.03, X, -0.32 * s); s *= 0.62; }
    });
    socket(id, vmad(p, up, -4.1)); port(id, vmad(p, up, -4.4), [0, -1, 0], 0.45);
  }

  // a bird perched on a cable that pecks now and then
  function birdOn(path, k) {
    var q = path.pts[k], T = vnorm(vsub(path.pts[Math.min(k + 1, path.pts.length - 1)], path.pts[Math.max(k - 1, 0)])), up = [0, 1, 0];
    if (Math.abs(T[1]) > 0.6) return;
    var F = vnorm(vcross(T, up)); if (chance(0.5)) F = vmul(F, -1);
    var feet = vmad(q, up, path.r), c = vmad(feet, up, 0.55), side = vcross(F, up);
    curDev = { c: c, r: 1.1, kind: 'bird', movers: [] }; devs.push(curDev);
    var slot = pick([RED, 4, 7, TERRA, 2]);
    tube(B, [vmad(feet, side, 0.12), vmad(vmad(feet, side, 0.12), up, 0.35)], function () { return 0.04; }, { seg: 3, mat: 1 });
    tube(B, [vmad(feet, side, -0.12), vmad(vmad(feet, side, -0.12), up, 0.35)], function () { return 0.04; }, { seg: 3, mat: 1 });
    withSlot(slot, function () {
      mover({ type: 'peck', c: feet, axis: side, amp: 0.7, freq: rnd(0.6, 1.2) }, function () {
        ellipsoid(B, c, F, up, side, [0.6, 0.42, 0.4], 0, 8, 12);
        var hd = vmad(vmad(c, F, 0.5), up, 0.35); sphere(B, hd, 0.28, 0, 8, 10);
        ellipsoid(B, vmad(vmad(c, F, -0.65), up, 0.1), vnorm(vmad(F, up, -0.4)), up, side, [0.4, 0.06, 0.2], 0, 5, 8);
        withSlot(YELLOW, function () { lathe(B, vmad(hd, F, 0.22), F, [{ len: 0.28, r0: 0.1, r1: 0.01 }], 0, 8); });
        [-1, 1].forEach(function (s) { sphere(B, vmad(vmad(hd, F, 0.14), side, s * 0.2), 0.05, 1, 5, 6); });
      });
    });
    curDev = null;
  }

  var DEV = { spindle: devSpindle, star: devStar, box: devBox, tassel: devTassel, valve: devValve, cone: devCone, eye: devEye,
    kettle: devKettle, horn: devHorn, duck: devDuck, gear: devGear, propeller: devPropeller, bulb: devBulb, plunger: devPlunger,
    spring: devSpring, bell: devBell, nose: devNose, hourglass: devHourglass,
    cup: devCup, toaster: devToaster, whisk: devWhisk, pan: devPan, plates: devPlates, clock: devClock, pendulum: devPendulum,
    plant: devPlant, cactus: devCactus, flower: devFlower, can: devCan, toadstool: devToadstool,
    knot: devKnot, rings: devRings, crystals: devCrystals, helix: devHelix, ufo: devUfo, rocket: devRocket, octopus: devOctopus, snail: devSnail,
    carousel: devCarousel, umbrella: devUmbrella, teeth: devTeeth, jack: devJack, balloon: devBalloon, diver: devDiver,
    clam: devClam, coral: devCoral, anchor: devAnchor, jelly: devJelly, sub: devSub, blocks: devBlocks, top: devTop, stacker: devStacker, train: devTrain, teddy: devTeddy,
    planet: devPlanet, satellite: devSatellite, dish: devDish, astro: devAstro,
    sponge: devSponge, pyramid: devPyramid, flake: devFlake, fractree: devFractree, hilbert: devHilbert, koch: devKoch, romanesco: devRomanesco, ducks: devDucks };
  var DEV_R = { spindle: 7, star: 8, box: 4, tassel: 6, valve: 4, cone: 4, eye: 6,
    kettle: 6, horn: 7, duck: 5, gear: 5, propeller: 6, bulb: 4, plunger: 6, spring: 5, bell: 5, nose: 5, hourglass: 5,
    cup: 4, toaster: 4, whisk: 4, pan: 5, plates: 4, clock: 5, pendulum: 6, plant: 5, cactus: 5, flower: 6, can: 5, toadstool: 5,
    knot: 5, rings: 5, crystals: 5, helix: 6, ufo: 5, rocket: 5, octopus: 6, snail: 5, carousel: 5, umbrella: 5, teeth: 5, jack: 5, balloon: 6, diver: 4,
    clam: 5, coral: 5, anchor: 5, jelly: 5, sub: 6, blocks: 5, top: 5, stacker: 5, train: 5, teddy: 5, planet: 6, satellite: 6, dish: 5, astro: 5, sponge: 6, pyramid: 5, flake: 5.5, fractree: 6, hilbert: 5.5, koch: 5.5, romanesco: 5, ducks: 5.5 };
  // each theme: plain machine parts (c) and funny objects (q)
  var THEMES = {
    workshop: { c: { spindle: 3, star: 0.9, box: 1, tassel: 1.2, valve: 0.9, cone: 1.3, knot: 0.7, rings: 0.5, crystals: 0.5, helix: 0.6 },
      q: { kettle: 1, horn: 1, duck: 1, gear: 1.2, propeller: 1.1, bulb: 1, plunger: 0.9, spring: 1, bell: 1, nose: 0.9, hourglass: 0.8,
        ufo: 1, rocket: 1, diver: 1, teeth: 0.8, octopus: 0.8, jack: 0.6, rings: 0.6, umbrella: 0.4 } },
    kitchen: { c: { spindle: 1.5, box: 1, valve: 1.2, cone: 0.5, tassel: 0.5, knot: 0.4 },
      q: { kettle: 2, cup: 2, toaster: 1.5, whisk: 1.3, pan: 1.3, plates: 1, duck: 0.6, bulb: 0.6, nose: 0.4, teeth: 1, octopus: 0.9 } },
    clock: { c: { spindle: 2, star: 0.6, box: 0.8, cone: 1, tassel: 0.6, knot: 0.6, helix: 0.5 },
      q: { clock: 2.6, pendulum: 1.6, gear: 2.6, bell: 1.5, hourglass: 1.2, spring: 0.6, bulb: 0.5, rings: 1.6, carousel: 1.2, jack: 1.2 } },
    garden: { c: { spindle: 1, valve: 1.2, tassel: 1, star: 0.5, cone: 0.4, crystals: 0.9 },
      q: { plant: 2.5, cactus: 1.5, flower: 2.2, can: 1.2, toadstool: 1.6, duck: 0.8, bulb: 0.4, snail: 1.6, umbrella: 1, balloon: 1.2 } },
    sea: { c: { spindle: 1, valve: 1, coral: 2.5, tassel: 1, crystals: 0.7, anchor: 0.8 },
      q: { octopus: 1.8, jelly: 2, clam: 1.8, sub: 1.5, diver: 1.6, coral: 1.5, anchor: 1, snail: 0.8, duck: 0.5 } },
    toys: { c: { spindle: 1.2, blocks: 1.5, stacker: 1, box: 0.6, knot: 0.6, cone: 0.5 },
      q: { blocks: 1.6, top: 1.6, stacker: 1.4, train: 1.8, teddy: 1.8, jack: 1.3, carousel: 1.2, teeth: 0.9, duck: 1.1, spring: 0.8, rocket: 0.6 } },
    fractal: { c: { spindle: 1.2, sponge: 1, hilbert: 1.4, flake: 0.8, knot: 0.6, crystals: 0.6, helix: 0.4 },
      q: { sponge: 1.6, pyramid: 1.6, flake: 1.5, fractree: 1.7, hilbert: 1.2, koch: 1.6, romanesco: 1.5, ducks: 1.5, rings: 0.5 } },
    space: { c: { spindle: 1.5, box: 0.8, crystals: 0.9, rings: 0.7, helix: 0.5, dish: 0.8 },
      q: { planet: 2.2, satellite: 2, dish: 1.3, astro: 1.8, ufo: 1.7, rocket: 1.7, rings: 0.9, bulb: 0.5 } }
  };
  function themeAt(p) {
    if (areas.length === 1) return areas[0].t;
    var best = areas[0], bd = 1e9;
    areas.forEach(function (a) { var d = vdist(p, a.p); if (d < bd) { bd = d; best = a; } });
    return best.t;
  }

  function column(id, x, z) {
    var b = rnd(1.4, 2.1), parts = [], h = 0, total = H * 2 + 6;
    while (h < total) {
      var kind = wpick({ hive: 1, stem: 2, disc: 1.2, bulb: 1, cup: 0.8, rings: 0.8 }), add = [];
      if (kind === 'hive') {
        var hv = ri(5, 9);
        for (var i = 0; i < hv; i++) { var f = Math.sin((i + 0.5) / hv * Math.PI), r = b * (1.4 + 1.3 * f); add.push({ len: b * 0.55, r0: r, r1: r }, { len: b * 0.2, r0: r * 0.9, r1: r * 0.9 }); }
      } else if (kind === 'cup') add.push({ len: b * 2, r0: b * 0.6, r1: b * 1.7 }, { len: b * 0.5, r0: b * 1.9, r1: b * 1.9 }, { len: b * 1.6, r0: b * 1.3, r1: b * 0.45 });
      else if (kind === 'stem') add.push({ len: b * rnd(3, 8), r0: b * 0.45, r1: b * 0.45 });
      else add = PART[kind](b);
      add.forEach(function (q) { parts.push(q); h += q.len; });
    }
    lathe(B, [x, -H - 3, z], [0, 1, 0], parts, 0, 40);
    cols3.push({ x: x, z: z, b: b, dev: id });
    for (var y = -H; y < H; y += 6) {
      if (chance(0.55)) {
        var a = rnd(Math.PI * 2), d = vnorm([Math.cos(a), rnd(-0.2, 0.2), Math.sin(a)]), ab = rnd(0.55, 0.9), len = rnd(6, 14);
        var L = lathe(B, [x, y, z], d, spindleParts(ab, len));
        port(id, L.end, d, ab * 0.62);
      }
      occ.push({ p: [x, y, z], r: b * 2.6 });
    }
  }

  /* ---------- free lines ---------- */
  function turtle(p, d, len, o) {
    var step = o.step || 0.25, pts = [p.slice()], w = [0, 0, 0], loop = 0, loopW = null, curl = o.curl == null ? 1 : o.curl;
    for (var s = 0; s < len; s += step) {
      if (loop > 0) { d = vnorm(vadd(d, vsub(loopW, vmul(d, vdot(loopW, d))))); loop--; }
      else {
        w = vmad(vmul(w, 0.94), randPerp(d), 0.012 * curl * step / 0.25);
        w = vsub(w, vmul(d, vdot(w, d)));
        d = vnorm(vadd(d, w));
        if (o.loops && chance(0.004 * curl)) { var k = rnd(0.07, 0.12); loopW = vmul(randPerp(d), k); loop = Math.round(Math.PI * 2 / k); }
      }
      if (o.keepIn && !inside(p, 4)) d = vnorm(vmad(d, vnorm(vmul(p, -1)), 0.06));
      p = vmad(p, d, step); pts.push(p);
    }
    if (o.curlEnd) {
      var ax = randPerp(d), kk = rnd(0.06, 0.1), st = step;
      for (var j = 0; j < 90; j++) { kk *= 1.04; st = Math.max(step * 0.2, st * 0.975); d = vnorm(vadd(d, vmul(vcross(ax, d), kk))); p = vmad(p, d, st); pts.push(p); if (kk > 1) break; }
    }
    return pts;
  }
  function catmull(cp, seg) {
    var out = [], n = cp.length;
    for (var i = 0; i < n - 1; i++) {
      var p0 = cp[Math.max(i - 1, 0)], p1 = cp[i], p2 = cp[i + 1], p3 = cp[Math.min(i + 2, n - 1)];
      for (var j = 0; j < seg; j++) {
        var t = j / seg, t2 = t * t, t3 = t2 * t, q = [];
        for (var k = 0; k < 3; k++) q.push(0.5 * ((2 * p1[k]) + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3));
        out.push(q);
      }
    }
    out.push(cp[n - 1].slice());
    return out;
  }
  function resample(pts, ds) {
    var out = [pts[0].slice()], acc = 0;
    for (var i = 1; i < pts.length; i++) {
      var a = pts[i - 1], b = pts[i], d = vdist(a, b), pos = 0;
      if (d === 0) continue;
      while (acc + (d - pos) >= ds) { pos += ds - acc; acc = 0; var t = pos / d; out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]); }
      acc += d - pos;
    }
    if (acc > ds * 0.3) out.push(pts[pts.length - 1].slice());
    return out;
  }
  /* ---------- connecting loose ends ---------- */
  // the nearest place to plug in: a device's socket, or the side of a column (with a flange)
  function anchorFor(from, excl, minD) {
    var best = null, bd = 1e9;
    sockets.forEach(function (a) {
      if (a.dev === excl) return; var d = vdist(from, a.p); if (d < minD || d >= bd) return;
      bd = d; best = { p: a.p.slice(), d: vnorm(vsub(from, a.p)), dev: a.dev, joint: true };
    });
    cols3.forEach(function (c) {
      if (c.dev === excl) return;
      var q = [c.x, clamp(from[1], -H + 1, H - 1), c.z], h = vnorm([from[0] - c.x, 0, from[2] - c.z]), s = vmad(q, h, c.b * 0.55), d = vdist(from, s);
      if (d < minD || d >= bd) return;
      bd = d; best = { p: s, d: h, dev: c.dev, flange: true };
    });
    return best;
  }
  function randomEnd() {
    if (ports.length && chance(0.5)) { var q = pick(ports); return { p: q.p, d: q.d, dev: q.dev }; }
    if (!sockets.length) return null;
    var a = pick(sockets); return { p: a.p, d: randDir(), dev: a.dev };
  }
  function plugEnd(t, r) {   // what a pipe ends in: a flange on a column, a ball joint in a device
    if (t.flange) lathe(B, vmad(t.p, t.d, -0.1), t.d, [{ len: 0.35, r0: r * 1.9, r1: r * 1.9 }, { len: 0.45, r0: r * 1.3, r1: r * 1.3 }], 0, 16);
    else if (t.joint) sphere(B, t.p, r * 1.45, 0, 8, 12);
  }
  // a wandering path between two ends, with an optional coil in the middle
  function wirePath(s, e, curl, ds) {
    var dd = vdist(s.p, e.p), dir = vnorm(vsub(e.p, s.p)), lead = Math.min(3, dd * 0.2);
    var w1 = vmad(vadd(vmul(s.p, 0.67), vmul(e.p, 0.33)), randPerp(dir), dd * rnd(0.1, 0.45) * curl);
    var w2 = vmad(vadd(vmul(s.p, 0.33), vmul(e.p, 0.67)), randPerp(dir), dd * rnd(0.1, 0.45) * curl);
    var pts = resample(catmull([s.p, vmad(s.p, s.d, lead), w1, w2, vmad(e.p, e.d, lead), e.p], 14), ds);
    if (curl > 0 && chance(0.55 * Math.min(1, curl)) && pts.length > 40) {
      var i0 = Math.floor(pts.length * 0.35), i1 = Math.floor(pts.length * 0.62), u = vnorm(vsub(pts[i1], pts[i0])), N = perp(u), Bv = vcross(u, N);
      var turns = ri(3, 8), R = rnd(0.5, 1.2) * Math.min(1.5, curl);
      for (var i = i0; i <= i1; i++) {
        var t = (i - i0) / (i1 - i0), a = t * turns * Math.PI * 2, env = Math.sin(Math.PI * t);
        pts[i] = vadd(pts[i], vmul(vadd(vmul(N, Math.cos(a) - 1), vmul(Bv, Math.sin(a))), R * env));
      }
    }
    return pts;
  }
  // a bundle of fine ink lines running from one part to another, gathered at both ends
  function hairBundle(s, e, k, gap) {
    var base = wirePath(s, e, 0.8, 0.4), n = base.length;
    if (n < 4) return;
    var F = frameOf(vnorm(vsub(e.p, s.p)));
    for (var i = 0; i < k; i++) {
      var off = (i - (k - 1) / 2) * gap, side = rnd(-gap, gap), psi = rnd(7);
      var pts = base.map(function (b, j) {
        var t = j / (n - 1), env = Math.pow(Math.sin(Math.PI * t), 0.6);
        return vadd(b, vmul(vadd(vmul(F[0], off + Math.sin(j * 0.07 + psi) * gap * 0.4), vmul(F[2], side)), env));
      });
      tube(B, pts, function () { return 0.06; }, { seg: 3, mat: 1 });
    }
  }

  /* ---------- gadgets on pipes ---------- */
  function pipeGadget(q, T, r, pipeSlot) {
    var N = perp(T), Bn = vcross(T, N), kind = wpick({ gauge: 1.2, wheel: 1, junction: 0.9, tap: 0.7 });
    if (kind === 'gauge') {   // a pressure gauge whose needle twitches
      var gr = Math.max(0.7, r * 1.3), stemL = r + 0.5, c = vmad(q, N, stemL + gr);
      withSlot(0, function () {
        lathe(B, vmad(q, N, r * 0.6), N, [{ len: stemL - r * 0.6 + 0.1, r0: 0.18, r1: 0.18 }]);
        lathe(B, vmad(c, Bn, -0.3), Bn, [{ len: 0.4, r0: gr, r1: gr }, { len: 0.12, r0: gr * 1.1, r1: gr * 1.1 }], 0, 28);
      });
      withSlot(3, function () { lathe(B, vmad(c, Bn, 0.22), Bn, [{ len: 0.02, r0: gr * 0.92, r1: gr * 0.92 }], 3, 28); });
      light(vmad(c, Bn, 0.8), 5, [0.55, 0.9, 1]);
      mover({ type: 'swing', c: vmad(c, Bn, 0.28), axis: Bn, amp: rnd(0.3, 1.1), freq: rnd(1.5, 5) }, function () {
        var hub = vmad(c, Bn, 0.28);
        box(B, vmad(hub, N, gr * 0.35), N, T, Bn, [gr * 0.4, 0.05, 0.05], 1);
        sphere(B, hub, 0.1, 1, 6, 8);
      });
    } else if (kind === 'wheel') {   // a handwheel that slowly turns
      var wr = Math.max(0.9, r * 1.8), wc = vmad(q, N, r + 1.2), ring = [];
      lathe(B, vmad(q, N, r * 0.6), N, [{ len: 0.6 + r * 0.4, r0: 0.25, r1: 0.25 }, { len: 0.3, r0: 0.35, r1: 0.35 }]);
      for (var i = 0; i <= 40; i++) { var a = i / 40 * Math.PI * 2; ring.push(vadd(wc, vadd(vmul(T, Math.cos(a) * wr), vmul(Bn, Math.sin(a) * wr)))); }
      withSlot(chance(0.5) ? 3 : 7, function () {
        mover({ type: 'spin', c: wc, axis: N, speed: rnd(0.2, 0.7) * (chance(0.5) ? 1 : -1) }, function () {
          tube(B, ring, function () { return 0.13; }, { seg: 6 });
          for (var k = 0; k < 4; k++) { var d = vadd(vmul(T, Math.cos(k * 1.5708)), vmul(Bn, Math.sin(k * 1.5708))); tube(B, [wc, vmad(wc, d, wr)], function () { return 0.07; }, { seg: 5 }); }
          sphere(B, wc, 0.28, 0, 8, 10);
        });
      });
    } else if (kind === 'junction') {   // a bolted junction box
      var h = r * 1.6 + 0.3;
      withSlot(chance(0.5) ? 7 : pipeSlot, function () { box(B, q, T, N, Bn, [h * 1.1, h, h], 0); });
      [-1, 1].forEach(function (u) { [-1, 1].forEach(function (v) { sphere(B, vadd(vadd(vmad(q, N, h), vmul(T, u * h * 0.75)), vmul(Bn, v * h * 0.7)), 0.12, 0, 5, 6); }); });
      socket(-1, q); if (chance(0.35)) vent(vmad(q, N, h), N, 0, 1);
    } else {   // a little tap with a dripping drop
      var tb = vmad(q, N, r * 0.6), down = vmul(N, 1);
      lathe(B, tb, N, [{ len: r * 0.5 + 0.6, r0: 0.18, r1: 0.18 }, { len: 0.35, r0: 0.3, r1: 0.3 }]);
      var ttip = vmad(tb, N, r * 0.5 + 1.0);
      tube(B, [vmad(q, Bn, r * 0.8), vmad(vmad(q, Bn, r + 0.9), N, 0.2)], function () { return 0.12; }, { seg: 6 });
      withSlot(3, function () { mover({ type: 'drip', axis: down, dist: 2.5, freq: rnd(0.5, 1.1) }, function () { sphere(B, vmad(ttip, N, 0.25), 0.16, 0, 6, 8); }); });
    }
  }
  // small fillers tucked into the gaps between bigger devices
  function devBolts(id, p) {   // a bracket plate with bolts
    var ax = randDir(), F = frameOf(ax);
    box(B, p, F[0], ax, F[2], [1.1, 0.15, 0.8], 0);
    [-1, 1].forEach(function (u) { [-1, 1].forEach(function (v) { lathe(B, vadd(vadd(vmad(p, ax, 0.15), vmul(F[0], u * 0.8)), vmul(F[2], v * 0.5)), ax, [{ len: 0.15, r0: 0.18, r1: 0.18 }], 0, 6); }); });
    socket(id, p); port(id, vmad(p, ax, -0.15), vmul(ax, -1), 0.3);
  }
  function devKnob(id, p) {   // a knob with a pointer, on a short post
    var ax = randDir();
    lathe(B, vmad(p, ax, -1), ax, [{ len: 0.3, r0: 0.6, r1: 0.6 }, { len: 0.7, r0: 0.2, r1: 0.2 }]);
    mover({ type: 'swing', c: p, axis: ax, amp: rnd(0.5, 2), freq: rnd(0.3, 1.2) }, function () {
      lathe(B, p, ax, [{ len: 0.6, r0: 0.55, r1: 0.45, bulge: 0.05 }], 0, 16);
      box(B, vmad(vmad(p, ax, 0.62), perp(ax), 0.25), perp(ax), ax, vcross(perp(ax), ax), [0.25, 0.04, 0.06], 1);
    });
    socket(id, vmad(p, ax, -0.8)); port(id, vmad(p, ax, -1), vmul(ax, -1), 0.3);
  }
  function devPuffball(id, p) {   // a fuzzy ball of spikes
    sphere(B, p, 0.45, 0, 8, 10);
    for (var i = 0; i < 26; i++) { var d = randDir(); tube(B, [vmad(p, d, 0.4), vmad(p, d, rnd(0.9, 1.5))], function () { return 0.035; }, { seg: 3, mat: 1 }); }
    socket(id, p); port(id, p, randDir(), 0.25);
  }
  function devMiniBulb(id, p) {
    var ax = randDir(), F = frameOf(ax);
    lathe(B, vmad(p, ax, -0.9), ax, [{ len: 0.25, r0: 0.35, r1: 0.35 }, { len: 0.15, r0: 0.28, r1: 0.28 }, { len: 0.25, r0: 0.35, r1: 0.35 }]);
    ellipsoid(B, vmad(p, ax, 0.05), F[0], ax, F[2], [0.5, 0.65, 0.5], 3, 10, 14); light(vmad(p, ax, 0.05), 9);
    socket(id, vmad(p, ax, -0.7)); port(id, vmad(p, ax, -0.9), vmul(ax, -1), 0.25);
  }
  var SMALL = { bolts: devBolts, knob: devKnob, puffball: devPuffball, minibulb: devMiniBulb };

  function generate() {
    R = mulberry(((S.seed | 0) * 2654435761 + 7 + genI * 73856093 + genJ * 19349663) | 0);
    W = S.world; H = W * 0.6;
    B = new Builder(); GB = new Builder(); marbles = []; swims = []; ports = []; occ = []; eyes = []; sockets = []; cols3 = []; movers = [];
    paths = []; devs = []; lights = []; emitters = []; plugs = []; curDev = null;
    var TN = ['workshop', 'kitchen', 'clock', 'garden', 'sea', 'toys', 'space', 'fractal'];
    areas = S.theme === 'mixed' ? shuffleT(TN).map(function (t) { return { t: t, p: [rnd(-W, W), rnd(-H, H) * 0.5, rnd(-W, W)] }; }) : [{ t: S.theme, p: [0, 0, 0] }];
    function shuffleT(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(R() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a.slice(0, ri(2, 4)); }
    var id = 0, cols = Math.round(S.columns * (dens < 1 ? 0.7 : 1));
    for (var c = 0; c < cols; c++) {
      var cx = 0, cz = 0;
      if (cols > 1) for (var t = 0; t < 30; t++) { cx = rnd(-W * 0.7, W * 0.7); cz = rnd(-W * 0.7, W * 0.7); if (occ.every(function (o) { return Math.hypot(o.p[0] - cx, o.p[2] - cz) > W * 0.35; })) break; }
      B.slot = themeAt([cx, 0, cz]) === 'garden' && chance(0.5) ? LEAF : ri(0, 4); column(id++, cx, cz);
    }
    for (var mI = 0, mN = Math.round(S.marbles * (dens < 1 ? 0.6 : 1)); mI < mN; mI++) for (var mT = 0; mT < 60; mT++) {   // marble runs
      var mh = Math.min(17, H * 1.5), mp = [rnd(-W + 8, W - 8), rnd(-H, H) * 0.6, rnd(-W + 8, W - 8)], lv = [-0.34, 0, 0.34].map(function (f) { return [mp[0], mp[1] + mh * f, mp[2]]; });
      if (Math.abs(mp[1]) + mh / 2 > H || !lv.every(function (q) { return free(q, 6.5); })) continue;
      lv.forEach(function (q) { occ.push({ p: q, r: 6.5 }); });
      curDev = { c: mp, r: 3.5, kind: 'marble', movers: [], id: id }; devs.push(curDev); B.slot = 0; marbleRun(id++, mp, mh); curDev = null; break;
    }
    var kinds = [];
    for (var e = 0; e < S.eyes; e++) kinds.push('eye');
    for (var d = 0; d < Math.round(S.devices * dens); d++) kinds.push(null);
    kinds.forEach(function (kind0) {
      var kind = kind0, r = kind ? DEV_R[kind] : 7;
      for (var tries = 0; tries < 120; tries++) {
        var p = [rnd(-W + r, W - r), rnd(-H + r, H - r), rnd(-W + r, W - r)];
        if (!free(p, r)) continue;
        if (!kind) { var th = THEMES[themeAt(p)]; kind = wpick(chance(S.quirky) ? th.q : th.c); r = DEV_R[kind]; if (!free(p, r)) { kind = null; r = 7; continue; } }
        occ.push({ p: p, r: r }); B.slot = kind === 'box' && chance(0.6) ? 7 : ri(0, 5);
        curDev = { c: p, r: r * 0.75, kind: kind, movers: [], id: id, wet: themeAt(p) === 'sea' }; devs.push(curDev); DEV[kind](id++, p); curDev = null; return;
      }
    });
    for (var sI = 0; sI < Math.round(S.small * dens); sI++) {   // little fillers squeezed into the gaps
      for (var st = 0; st < 30; st++) {
        var sp = [rnd(-W + 2, W - 2), rnd(-H + 2, H - 2), rnd(-W + 2, W - 2)];
        if (!free(sp, 1.6)) continue;
        occ.push({ p: sp, r: 1.6 }); B.slot = ri(0, 7);
        var sk = wpick({ bolts: 1, knob: 1, puffball: 0.8, minibulb: 0.8 }); curDev = { c: sp, r: 1.3, kind: sk, movers: [], id: id }; devs.push(curDev);
        SMALL[sk](id++, sp); curDev = null; break;
      }
    }
    // pipes between ports
    var maxD = W * 0.7;
    for (var i = ports.length - 1; i > 0; i--) { var j = Math.floor(R() * (i + 1)), tt = ports[i]; ports[i] = ports[j]; ports[j] = tt; }
    ports.forEach(function (pA) {
      if (pA.used) return;
      pA.used = true;
      var cands = ports.filter(function (pB) { return !pB.used && pB.dev !== pA.dev && vdist(pA.p, pB.p) < maxD; })
        .sort(function (u, v) { return vdist(pA.p, u.p) - vdist(pA.p, v.p); }).slice(0, 3);
      var pB = null, r = Math.max(0.15, pA.r * S.pipe * rnd(0.85, 1.15)), cp, linked = cands.length > 0, target = null;
      if (!linked) target = anchorFor(pA.p, pA.dev, 3);   // no free port nearby: plug into a device or a column instead
      if (target) {
        var td = vdist(pA.p, target.p), tl = Math.min(td * 0.35, 10) + r * 2;
        var tm = vmad(vmul(vadd(pA.p, target.p), 0.5), randPerp(vnorm(vsub(target.p, pA.p))), td * rnd(0, 0.3) * S.curl);
        cp = [pA.p, vmad(pA.p, pA.d, tl), tm, vmad(target.p, target.d, tl), target.p];
        linked = true;
      } else if (linked) {
        pB = pick(cands); pB.used = true; r = Math.max(0.15, Math.min(pA.r, pB.r) * S.pipe * rnd(0.85, 1.15));
        var dd = vdist(pA.p, pB.p), lead = Math.min(dd * 0.35, 12) * rnd(0.7, 1.3) + r * 2;
        var mid = vmul(vadd(pA.p, pB.p), 0.5);
        mid = vmad(mid, randPerp(vnorm(vsub(pB.p, pA.p))), dd * rnd(0, 0.35) * S.curl);
        cp = [pA.p, vmad(pA.p, pA.d, lead), mid, vmad(pB.p, pB.d, lead), pB.p];
      } else {
        cp = [pA.p, vmad(pA.p, pA.d, 4), vmad(pA.p, vnorm(vmad(pA.d, randDir(), 0.6)), rnd(15, 40))];
      }
      var endB = target ? target.dev : pB ? pB.dev : -1;
      if (S.marbles > 0 && r > 0.3 && chance(Math.min(0.3, S.marbles * 0.05))) {   // a clear tube with marbles rolling through it
        var gr = Math.max(r, 0.5), gp = resample(catmull(cp, 12), 0.3);
        if (target) plugEnd(target, gr);
        glass(function () { tube(B, gp, function () { return gr; }, { seg: 16 }); });
        B.slot = 3; [[1, 3], [gp.length - 2, gp.length - 4]].forEach(function (e) { if (!gp[e[1]]) return; lathe(B, gp[e[0]], vnorm(vsub(gp[e[1]], gp[e[0]])), [{ len: 0.5, r0: gr * 1.2, r1: gr * 1.2, cap0: false, cap1: false }], 0, 18); });
        var gl0 = [0]; for (var gi = 1; gi < gp.length; gi++) gl0.push(gl0[gi - 1] + vdist(gp[gi], gp[gi - 1]));
        paths.push({ pts: gp, S: gl0, r: gr, cable: false, glass: true, a: pA.dev, b: endB });
        addMarbles(timed(gp[0][1] >= gp[gp.length - 1][1] ? gp : gp.slice().reverse()), gr * 0.66, rnd(1.2, 2.6)); return;
      }
      var ribbed = chance(S.ribbed), ds = ribbed ? Math.min(0.2, r * 0.22) : 0.35, pts = resample(catmull(cp, 12), ds);
      var pipeSlot = ribbed ? (chance(0.7) ? 6 : 7) : ri(0, 5); B.slot = pipeSlot;
      if (target) plugEnd(target, r);
      if (!ribbed && r > 0.3 && chance(0.07)) {   // a bead chain instead of a pipe
        resample(pts, r * 1.6).forEach(function (q) { sphere(B, q, r * 1.05, 0, 6, 10); }); return;
      }
      var period = r * 1.1;
      var fr = tube(B, pts, ribbed ? function (i) { var s = i * ds / period; return r * (1 + 0.09 * (1 - Math.cos(s * Math.PI * 2))); } : function () { return r; },
        { seg: r > 0.5 ? 12 : 9, mat: ribbed && chance(0.4) ? 2 : 0 });
      if (fr) paths.push({ pts: pts, S: fr.S, r: r * (ribbed ? 1.09 : 1), cable: false, a: pA.dev, b: endB });
      if (!ribbed && fr) {   // couplings: short wider rings on the pipe
        var total = fr.S[fr.S.length - 1], at = [];
        if (chance(S.couplings)) at.push(r * 2.2);
        if (linked && chance(S.couplings)) at.push(total - r * 2.2);
        for (var a = rnd(6, 12); a < total - 5; a += rnd(7, 18)) if (chance(S.couplings * 0.6)) at.push(a);
        at.forEach(function (sAt) {
          var k = 0; while (k < fr.S.length - 1 && fr.S[k] < sAt) k++;
          var w = r * rnd(0.9, 1.6), rr = r * 1.3, q0 = vmad(pts[k], fr.T[k], -w / 2);
          B.slot = chance(0.6) ? 0 : pipeSlot;
          lathe(B, q0, fr.T[k], chance(0.4) ? [{ len: w * 0.3, r0: rr, r1: rr }, { len: w * 0.4, r0: rr * 0.88, r1: rr * 0.88 }, { len: w * 0.3, r0: rr, r1: rr }] : [{ len: w, r0: rr, r1: rr }], 0, 12);
        });
        for (var gA = rnd(5, 10); gA < total - 5; gA += rnd(9, 22)) if (chance(S.gadgets)) {
          var gk = 0; while (gk < fr.S.length - 1 && fr.S[gk] < gA) gk++;
          B.slot = pipeSlot; pipeGadget(pts[gk], fr.T[gk], r, pipeSlot);
        }
      }
    });
    // cables: thin wires wandering from one part to another, sometimes coiled like a phone cord
    for (var cI = 0; cI < Math.round(S.cables * dens); cI++) {
      var cs = randomEnd(); if (!cs) break;
      var ce = anchorFor(vmad(cs.p, randDir(), rnd(8, 30)), cs.dev, 4); if (!ce) continue;
      var cr = rnd(0.12, 0.3), wp = wirePath(cs, ce, S.curl, 0.25), vine = /garden|sea/.test(themeAt(cs.p)) && chance(0.6);
      B.slot = vine ? LEAF : chance(0.6) ? 6 : 1;
      var cf = tube(B, wp, function () { return cr; }, { seg: 6 });
      if (vine) for (var lk = 6; lk < wp.length - 6; lk += ri(5, 10)) {   // vines grow leaves
        var lt = vnorm(vsub(wp[lk + 1], wp[lk - 1])), ld = randPerp(lt), lq = vmad(wp[lk], ld, cr + 0.35);
        ellipsoid(B, lq, ld, vcross(ld, lt), lt, [0.45, 0.05, 0.25], 0, 5, 8);
      }
      if (cf) paths.push({ pts: wp, S: cf.S, r: cr, cable: true, a: cs.dev, b: ce.dev });
      plugs.push({ p: ce.p, d: ce.d }); if (chance(0.5)) plugs.push({ p: cs.p, d: cs.d });
      plugEnd(ce, cr);
    }
    // flowing lines: bundles of fine ink strands strung between parts
    for (var hI = 0; hI < Math.round(S.hair * dens); hI++) {
      var hs = randomEnd(); if (!hs) break;
      var he = anchorFor(vmad(hs.p, randDir(), rnd(15, 45)), hs.dev, 8); if (!he) continue;
      B.slot = 6; hairBundle(hs, he, ri(4, 9), rnd(0.25, 0.45));
    }
    // birds on cables
    var cablesP = paths.filter(function (q) { return q.cable && q.pts.length > 20; }), nb = Math.round(S.critters * 0.6 * dens);
    for (var bI = 0; bI < nb && cablesP.length; bI++) { B.slot = 0; var cp0 = pick(cablesP); birdOn(cp0, ri(5, cp0.pts.length - 6)); }
    // glowing pulses running along some pipes and cables
    flows = []; var GLOWS = [[1, 0.75, 0.35], [0.4, 0.9, 1], [0.55, 1, 0.5], [1, 0.45, 0.7], [1, 0.95, 0.6]];
    paths.forEach(function (q) {
      var L = q.S[q.S.length - 1]; if (q.glass || L < 6 || !chance(S.pulses)) return;
      var n = Math.max(1, Math.round(L / rnd(10, 22))), ss = [];
      for (var k = 0; k < n; k++) ss.push(k / n * L);
      flows.push({ path: q, L: L, s: ss, v: rnd(4, 10) * (chance(0.5) ? 1 : -1), col: pick(GLOWS), big: q.cable ? 2.2 : 1.35 });
    });
    // little creatures crawling along pipes
    crawlers = []; var pipesP = paths.filter(function (q) { return q.r >= 0.22 && q.S[q.S.length - 1] > 10; });
    for (var kI = 0; kI < Math.round(S.critters * dens) && pipesP.length; kI++) {
      var cq = pick(pipesP), cL = cq.S[cq.S.length - 1];
      crawlers.push({ path: cq, L: cL, s: rnd(cL), v: rnd(0.8, 2.2) * (chance(0.5) ? 1 : -1), kind: wpick({ beetle: 1, ladybug: 1, robot: 1.1 }), ph: rnd(7), boost: 0, spin: 0 });
    }
    // schools of fish, toy planes or probes looping through the theme areas that have them
    for (var fI = 0, fN = Math.round(S.critters * 1.5 * dens); fI < fN; fI++) {
      var fp = [rnd(-W, W) * 0.9, rnd(-H, H) * 0.8, rnd(-W, W) * 0.9], fk = { sea: 'fish', toys: 'plane', space: 'probe' }[themeAt(fp)]; if (!fk || (fk !== 'fish' && chance(0.6))) continue;
      var fr1 = rnd(5, 13), fs = rnd(1.5, 3.5) * (chance(0.5) ? 1 : -1), fph = rnd(7), fy = rnd(0.5, 2.5), fm = fk === 'fish' ? 'fish' + ri(0, 2) : fk;
      for (var fk1 = 0, fkn = fk === 'fish' ? ri(1, 6) : 1; fk1 < fkn; fk1++) swims.push({ c: vadd(fp, fk1 ? [rnd(-1.6, 1.6), rnd(-1.4, 1.4), rnd(-1.6, 1.6)] : [0, 0, 0]), R: fr1, v: fs / fr1, a: fph - fk1 * 0.1 * rnd(1, 2), y: fy, kind: fk, mesh: fm, sc: rnd(0.8, 1.3), ph: rnd(7), boost: 0, spin: 0 });
    }
    // a closed glide loop through the machine
    var K = 8, wp = [];
    for (var g = 0; g < K; g++) {
      var ang = g / K * Math.PI * 2 + rnd(-0.25, 0.25), rad = W * rnd(0.3, 0.75);
      wp.push([Math.cos(ang) * rad, rnd(-H * 0.55, H * 0.55), Math.sin(ang) * rad]);
    }
    var loopPts = catmull([wp[K - 1]].concat(wp, [wp[0], wp[1]]), 24);
    glidePath = resample(loopPts.slice(24, loopPts.length - 24), 0.5);
  }

  /* ================= WebGL ================= */
  var viewer = document.getElementById('viewer'), cv = document.getElementById('cv'), hint = document.getElementById('hint');
  var gl = cv.getContext('webgl', { antialias: true, alpha: false }) || cv.getContext('experimental-webgl');
  if (!gl) { hint.textContent = 'This browser has no WebGL, so the 3D view cannot run.'; hint.classList.add('on'); return; }
  gl.getExtension('OES_standard_derivatives');

  var VS = [
    'attribute vec3 aP; attribute vec3 aN; attribute vec2 aUV; attribute float aM;',
    'uniform mat4 uVP; uniform mat4 uModel; uniform vec3 uCam; uniform float uOut;',
    'uniform vec4 uMatA[16]; uniform vec4 uMatB[16];',   // per slot: rgb + metallic, roughness + clearcoat
    'varying vec3 vN; varying vec3 vW; varying vec2 vUV; varying float vM; varying vec3 vO; varying vec4 vMatA; varying vec4 vMatB; varying vec3 vP;',
    'void main(){',
    '  vec4 w = uModel * vec4(aP, 1.0);',
    '  vec3 n = normalize((uModel * vec4(aN, 0.0)).xyz);',
    '  w.xyz += n * uOut * length(uCam - w.xyz);',
    '  float slot = floor((aM + 0.5) / 4.0); int si = int(slot);',
    '  vMatA = uMatA[si]; vMatB = uMatB[si];',
    '  vW = w.xyz; vN = n; vO = aN; vP = aP; vUV = aUV; vM = aM - slot * 4.0;',
    '  gl_Position = uVP * w;',
    '}'].join('\n');
  var COMMON = [
    '#extension GL_OES_standard_derivatives : enable',
    'precision highp float;',
    'uniform vec3 uPaper; uniform vec3 uInk; uniform vec3 uL; uniform vec3 uCam;',
    'uniform float uHatch; uniform float uTone; uniform float uFogN; uniform float uFogF;',
    'uniform vec3 uFogCol; uniform float uSolid; uniform float uShine; uniform float uExpo; uniform float uTime; uniform float uGlass;',
    'uniform vec3 uGlow; uniform float uEnv; uniform vec3 uKeyC; uniform vec3 uAmbC; uniform vec4 uPL[8]; uniform vec3 uPC[8];',
    'varying vec3 vN; varying vec3 vW; varying vec2 vUV; varying float vM; varying vec3 vO; varying vec4 vMatA; varying vec4 vMatB; varying vec3 vP;',
    // a simple studio around the machine for reflections: warm lights above, dark floor, a bright key highlight
    'vec3 env(vec3 R){',
    '  if (uEnv > 2.5) return mix(vec3(0.01, 0.1, 0.14), vec3(0.4, 0.95, 0.95), smoothstep(-0.5, 1.0, R.y)) + vec3(0.8, 1.0, 1.0) * pow(max(dot(R, uL), 0.0), 60.0) * 1.5;',
    '  if (uEnv > 1.5) { vec3 h = vec3(0.82, 0.88, 0.9); vec3 c = R.y > 0.0 ? mix(h, vec3(0.33, 0.55, 0.82), pow(R.y, 0.6)) : mix(h, vec3(0.45, 0.42, 0.38), pow(-R.y, 0.5));',
    '    return c * 1.1 + vec3(1.0, 0.95, 0.85) * pow(max(dot(R, uL), 0.0), 200.0) * 4.0; }',
    '  if (uEnv > 0.5) return mix(vec3(0.008, 0.01, 0.02), vec3(0.05, 0.07, 0.12), smoothstep(-0.2, 0.9, R.y)) + vec3(0.6, 0.7, 0.9) * pow(max(dot(R, uL), 0.0), 300.0) * 2.0;',
    '  float t = R.y * 0.5 + 0.5;',
    '  vec3 c = mix(vec3(0.10, 0.085, 0.07), vec3(0.95, 0.9, 0.8), smoothstep(0.3, 0.8, t));',
    '  c += vec3(0.5, 0.45, 0.38) * (1.0 - smoothstep(0.0, 0.08, abs(R.y - 0.05)));',
    '  c += vec3(1.0, 0.95, 0.85) * pow(max(dot(R, uL), 0.0), 40.0) * 2.0; return c; }',
    // solid look: metals, enamel and rubber with key + fill light, specular, Fresnel reflections and a brushed grain
    'float h3(vec3 p){ p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }',
    'float ns(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);',
    '  return mix(mix(mix(h3(i), h3(i + vec3(1, 0, 0)), f.x), mix(h3(i + vec3(0, 1, 0)), h3(i + vec3(1, 1, 0)), f.x), f.y), mix(mix(h3(i + vec3(0, 0, 1)), h3(i + vec3(1, 0, 1)), f.x), mix(h3(i + vec3(0, 1, 1)), h3(i + vec3(1, 1, 1)), f.x), f.y), f.z); }',
    'float ns2(vec3 p){ return ns(p) * 0.6 + ns(p * 2.1 + 7.0) * 0.27 + ns(p * 4.3 + 3.0) * 0.13; }',
    'vec3 hue(float h){ return 0.5 + 0.5 * cos(6.2832 * (h + vec3(0.0, 0.33, 0.67))); }',
    'float edge(float x){ float w = fwidth(x) + 0.001; return mix(smoothstep(-w, w, x), 0.5, smoothstep(0.4, 1.0, w)); }',
    // surface patterns: 1 wood grain, 2 marble veins, 3 patina, 4 rust, 5 candy stripes, 6 rainbow film, 7 neon, 8 painted china, 9 jewel or coloured glass, 10 speckled stone
    'vec3 pattern(vec3 N, vec3 V, inout vec3 b, inout float m, inout float r, inout float coat){',
    '  float k = floor(vMatB.z + 0.5), a = vMatB.w, nv = max(dot(N, V), 0.0); vec3 g = vec3(0.0);',
    '  if (k < 1.5) { vec3 q = vP * vec3(0.9, 0.22, 0.9); float d = length(q.xz) * 5.0 + ns2(q * 1.6) * 5.0, f = fract(d); float ring = smoothstep(0.0, 0.7, f) * (1.0 - smoothstep(0.85, 1.0, f)); float fib = ns(vP * vec3(17.0, 1.6, 17.0)); b *= 1.0 - a * (0.5 * ring + 0.28 * fib - 0.12); r += 0.15 * fib; }',
    '  else if (k < 2.5) { float w = ns2(vP * 0.8) * 5.0, v = abs(sin(vP.x * 0.8 + vP.y * 1.3 + vP.z * 0.6 + w)), v2 = abs(sin(vP.x * 2.1 - vP.y * 1.1 + w * 2.2 + 1.0)); float n = (1.0 - smoothstep(0.0, 0.16, v)) * 0.75 + (1.0 - smoothstep(0.0, 0.09, v2)) * 0.35; b = mix(b, b.r > 0.4 ? vec3(0.32, 0.33, 0.36) : vec3(0.95, 0.88, 0.72), clamp(n * a, 0.0, 0.9)); b *= 0.92 + 0.12 * ns(vP * 0.7); }',
    '  else if (k < 3.5) { float n = ns2(vP * 1.3) + 0.16 * N.y + 0.05; float t = smoothstep(0.62 - a * 0.28, 0.72 - a * 0.22, n); vec3 c = mix(vec3(0.16, 0.42, 0.36), vec3(0.42, 0.72, 0.62), ns(vP * 5.0)); b = mix(b * 0.8, c, t); m *= 1.0 - t; r = mix(r, 0.85, t); }',
    '  else if (k < 4.5) { float n = ns2(vP * 1.7); float t = smoothstep(0.62 - a * 0.3, 0.7 - a * 0.22, n); vec3 c = mix(vec3(0.24, 0.09, 0.04), vec3(0.72, 0.32, 0.1), ns(vP * 6.0)); b = mix(b, c, t); m *= 1.0 - t; r = mix(r, 0.95, t); coat *= 1.0 - t; }',
    '  else if (k < 5.5) { float x = dot(vP, vec3(0.8, 1.15, 0.8)) * 1.35; b = mix(b, vec3(0.97, 0.94, 0.9), edge(abs(fract(x) - 0.5) - 0.25) * a); }',
    '  else if (k < 6.5) { vec3 c = hue(nv * 1.1 + vP.y * 0.05 + ns(vP * 0.45) * 0.9 + b.r); b = mix(b, c * 0.75 + 0.2, a); }',
    '  else if (k < 7.5) { g = b * a * (0.45 + 1.7 * pow(1.0 - nv, 1.6)) * (0.94 + 0.06 * sin(uTime * 2.0 + vP.y)); b *= 0.35; }',
    '  else if (k < 8.5) { vec2 u = vUV * 1.6; vec2 c = fract(u) - 0.5; float d = length(c), t = atan(c.y, c.x); float pet = edge(0.24 + 0.12 * cos(t * 6.0) - d) * (1.0 - edge(0.09 - d)) + edge(0.045 - d);  vec2 c2 = fract(u + 0.5) - 0.5; pet = max(pet, edge(0.075 - length(c2))); pet *= 1.0 - smoothstep(0.25, 0.7, fwidth(u.x) + fwidth(u.y)); b = mix(b, b.r > 0.5 ? vec3(0.07, 0.17, 0.5) : vec3(0.92, 0.94, 0.95), pet * a); }',
    '  else if (k < 9.5) { float f = pow(1.0 - nv, 2.0); vec3 T = refract(-V, N, 0.72); g = (b * b * 0.5 + b * 0.5) * a * env(T) * (0.55 + 0.5 * f) * max(uKeyC, uAmbC); b *= 0.45; }',
    '  else { float n = ns(vP * 14.0), n2 = ns(vP * 7.0 + 9.0); b *= 1.0 - a * 0.7 * smoothstep(0.62, 0.72, n); b = mix(b, vec3(0.95), a * 0.6 * smoothstep(0.7, 0.78, n2)); }',
    '  return g; }',
    'vec3 solid(vec3 N, vec3 V){',
    '  vec3 base = vMatA.rgb * (vM > 1.5 && vM < 2.5 ? 0.6 : 1.0); float m = vMatA.a, r = vMatB.x, coat = vMatB.y;',
    '  if (vM > 0.5 && vM < 1.5) { base = vec3(0.025); m = 0.0; r = 0.35; }',
    '  vec3 own = vec3(0.0); if (vMatB.z > 0.5 && (vM < 0.5 || vM > 1.5)) own = pattern(N, V, base, m, r, coat);',
    '  float br = sin(vUV.x * 55.0 + sin(vUV.y * 2.0) * 3.0) * 0.5 + sin(vUV.x * 151.0) * 0.5;',
    '  r = clamp(r + br * 0.05 * m, 0.04, 1.0);',
    '  vec3 L = uL; vec3 H = normalize(L + V);',
    '  float nl = max(dot(N, L), 0.0), nv = max(dot(N, V), 0.001);',
    '  vec3 L2 = normalize(vec3(-L.x, 0.25, -L.z)); float nl2 = max(dot(N, L2), 0.0);',
    '  float sp = exp2(mix(11.0, 2.5, r));',
    '  vec3 F0 = mix(vec3(0.04), base, m);',
    '  vec3 F = F0 + (1.0 - F0) * pow(1.0 - nv, 5.0) * (1.0 - r * 0.8);',
    '  float hemi = N.y * 0.5 + 0.5;',
    '  float sun = 1.0;',   // light rippling down through water
    '  if (uEnv > 2.5) { vec2 w = vW.xz * 0.55 + vW.y * 0.2; w += vec2(sin(w.y * 1.7 + uTime * 0.9), cos(w.x * 1.5 - uTime * 0.7)) * 0.6; float k = abs(sin(w.x * 1.6 + uTime * 0.5) + sin(w.y * 1.9 - uTime * 0.6)); sun = 0.7 + 1.3 * pow(max(0.0, 1.0 - k), 4.0); }',
    '  nl *= sun;',
    '  vec3 diff = base * (1.0 - m) * ((nl * 0.9 + nl2 * 0.22) * uKeyC + (hemi * 0.28 + 0.05) * uAmbC);',
    '  vec3 spec = F * pow(max(dot(N, H), 0.0), sp) * (sp + 8.0) / 30.0 * nl * uKeyC;',
    '  vec3 pl = vec3(0.0);',
    '  for (int i = 0; i < 8; i++) { vec3 d = uPL[i].xyz - vW; float dd = dot(d, d); float a = max(0.0, 1.0 - dd / (uPL[i].w * uPL[i].w)); a *= a;',
    '    if (a > 0.0) { vec3 Ld = d * inversesqrt(dd + 1e-4); float nd = max(dot(N, Ld), 0.0);',
    '      pl += uPC[i] * a * (base * (1.0 - m) * nd * 1.4 + F0 * pow(max(dot(N, normalize(Ld + V)), 0.0), sp) * (sp + 8.0) / 30.0 * nd); } }',
    '  vec3 refl = env(reflect(-V, N)) * F * (1.0 - r * 0.8) * (0.15 + 0.85 * m);',
    '  vec3 cc = vec3(0.04 + 0.96 * pow(1.0 - nv, 5.0)) * coat * (env(reflect(-V, N)) * 0.6 + pow(max(dot(N, H), 0.0), 400.0) * 6.0 * nl);',
    '  vec3 col = (own + diff + pl + (spec * 1.3 + refl) * uShine + cc * uShine) * uExpo;',
    '  col *= 0.55 + 0.45 * smoothstep(-0.2, 0.6, nv);',   // a touch of darkening towards the edges
    '  return 1.0 - exp(-col * 1.5); }',
    'float hl(float x, float w){ float q = abs(fract(x + 0.5) - 0.5); float fw = fwidth(x);',
    '  float c = 1.0 - smoothstep(w - fw, w + fw, q); return mix(c, 2.0 * w, smoothstep(0.3, 0.6, fw)); }',
    'float hatch(vec2 uv, float dark){',
    '  float w = 0.08 + 0.16 * dark;',
    '  float c = hl(uv.x * uHatch, w) * smoothstep(0.34, 0.46, dark);',
    '  c = max(c, hl(uv.y * uHatch, w) * smoothstep(0.54, 0.66, dark));',
    '  c = max(c, hl((uv.x + uv.y) * uHatch * 0.7071, w) * smoothstep(0.72, 0.84, dark));',
    '  return c; }',
    'vec3 fog(vec3 col){ float f = smoothstep(uFogN, uFogF, length(uCam - vW)); return mix(col, uFogCol, f); }'
  ].join('\n');
  var FS_FILL = COMMON + '\n' + [
    'void main(){',
    '  vec3 N = normalize(vN); vec3 V = normalize(uCam - vW);',
    '  if (uGlass > 0.5) {',   // clear tubes: mostly see-through, brighter at the edges, with reflections
    '    float g = abs(dot(N, V)), ff = 1.0 - smoothstep(uFogN, uFogF, length(uCam - vW));',
    '    if (uSolid < 0.5) { gl_FragColor = vec4(uInk, smoothstep(0.5, 0.2, g) * 0.8 * ff); return; }',
    '    if (dot(N, V) < 0.0) N = -N; float e = pow(1.0 - g, 2.5);',
    '    vec3 gc = env(reflect(-V, N)) * 0.6 * uKeyC + vec3(0.25, 0.32, 0.34) * uAmbC; float hi = pow(max(dot(N, normalize(uL + V)), 0.0), 180.0);',
    '    gl_FragColor = vec4(1.0 - exp(-(gc + hi * 4.0) * uExpo), min(0.85, 0.07 + 0.5 * e + hi) * ff); return;',
    '  }',
    '  if (uSolid > 0.5) {',
    '    vec3 sc = dot(N, V) < -0.3 ? vMatA.rgb * 0.06 : solid(N, V);',
    '    if (vM > 2.5) sc = uGlow * (0.95 + 0.25 * pow(max(dot(N, V), 0.0), 2.0)) * (0.92 + 0.08 * sin(uTime * 9.0 + vW.x * 2.0));',
    '    gl_FragColor = vec4(fog(sc), 1.0); return;',
    '  }',
    '  float lam = dot(N, uL) * 0.5 + 0.5;',
    '  float dark = (1.0 - lam) * uTone + (vM > 1.5 ? 0.22 : 0.0);',
    '  float c = hatch(vUV, dark);',
    '  if (vM > 0.5 && vM < 1.5) c = 1.0;',
    '  if (vM > 2.5) c = 0.0;',
    '  if (dot(N, V) < -0.3) c = max(c, 0.9);',          // looking into an open pipe end
    '  gl_FragColor = vec4(fog(mix(uPaper, uInk, c)), 1.0);',
    '}'].join('\n');
  var FS_LINE = COMMON + '\n' + [
    'void main(){',
    '  if (dot(normalize(vN), normalize(uCam - vW)) > 0.0) discard;',
    '  gl_FragColor = vec4(fog(uInk), 1.0);',
    '}'].join('\n');
  var FS_EYE = COMMON + '\n' + [
    'uniform vec3 uLook; uniform vec3 uIris; uniform vec3 uVein; uniform float uR; uniform float uSeed; uniform float uBlink;',
    'void main(){',
    '  vec3 N = normalize(vN); vec3 V = normalize(uCam - vW); vec3 o = normalize(vO);',
    '  float ca = dot(o, uLook);',
    '  vec3 t1 = normalize(cross(uLook, abs(uLook.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0))); vec3 t2 = cross(uLook, t1);',
    '  float ang = atan(dot(o, t2), dot(o, t1));',
    '  vec3 col = mix(uPaper, vec3(1.0), 0.6);',
    '  float vein = 1.0 - smoothstep(0.0, 0.07, abs(sin(ang * 4.0 + uSeed + sin(ca * 9.0 + ang * 3.0 + uSeed) * 1.3)));',
    '  vein *= smoothstep(0.78, 0.25, ca) * smoothstep(-0.6, 0.1, ca);',
    '  col = mix(col, uVein, vein * 0.85);',
    '  if (ca > 0.80) {',
    '    float st = 0.5 + 0.5 * sin(ang * 38.0);',
    '    col = mix(uIris * 0.45, uIris * 1.3, smoothstep(0.80, 0.97, ca)) * (0.8 + 0.25 * st);',
    '  }',
    '  vec3 dk = uSolid > 0.5 ? vec3(0.02) : uInk;',
    '  col = mix(col, dk, 1.0 - smoothstep(0.0, 0.012, abs(ca - 0.805)));',
    '  if (ca > 0.957) col = dk;',
    '  float lu = -dot(o, t2), th = 1.0 - 2.05 * uBlink;',
    '  if (uBlink > 0.001 && lu > th) col = lu - th < 0.06 ? dk : (uSolid > 0.5 ? vec3(0.72, 0.52, 0.4) : uPaper);',
    '  float lam = dot(N, uL) * 0.5 + 0.5;',
    '  if (uSolid > 0.5) {',   // a wet, glossy eye
    '    float nv = max(dot(N, V), 0.0);',
    '    col *= 0.22 * uAmbC + 0.85 * max(dot(N, uL), 0.0) * uKeyC + 0.12 * (N.y * 0.5 + 0.5) * uAmbC;',
    '    col += env(reflect(-V, N)) * (0.03 + 0.5 * pow(1.0 - nv, 4.0)) * uShine;',
    '    col += vec3(1.0) * pow(max(dot(N, normalize(uL + V)), 0.0), 300.0) * 3.0 * uShine;',
    '    col = 1.0 - exp(-col * uExpo * 1.5);',
    '  } else {',
    '    float c = hatch(vec2(acos(clamp(o.y, -1.0, 1.0)), atan(o.z, o.x)) * uR, (1.0 - lam) * uTone);',
    '    col = mix(col, uInk, c * 0.85);',
    '    float sp = pow(max(dot(reflect(-uL, N), V), 0.0), 60.0);',
    '    col = mix(col, vec3(1.0), smoothstep(0.5, 0.7, sp));',
    '  }',
    '  gl_FragColor = vec4(fog(col), 1.0);',
    '}'].join('\n');
  var VS_POST = 'attribute vec2 aQ; void main(){ gl_Position = vec4(aQ, 0.0, 1.0); }';
  var FS_SKY = [   // the day sky: blue above, haze at the horizon, a sun and soft clouds
    'precision highp float; uniform vec2 uRes; uniform vec3 uF; uniform vec3 uR; uniform vec3 uU; uniform float uT; uniform float uA; uniform vec3 uSun; uniform float uMode; uniform float uTime; uniform vec3 uBack;',
    'float hs(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }',
    'void main(){',
    '  vec2 q = gl_FragCoord.xy / uRes * 2.0 - 1.0; vec3 d = normalize(uF + uR * q.x * uT * uA + uU * q.y * uT);',
    '  if (uMode > 1.5) {',   // space: stars and a faint band of haze
    '    vec3 c = uBack; float b = exp(-pow(dot(d, normalize(vec3(0.3, 0.8, -0.5))), 2.0) * 9.0);',
    '    c += b * (0.5 + 0.5 * sin(d.x * 9.0 + sin(d.z * 7.0) * 2.0)) * vec3(0.07, 0.04, 0.12) + b * vec3(0.015, 0.03, 0.06);',
    '    for (int i = 0; i < 2; i++) { float sc = i == 0 ? 45.0 : 90.0; vec3 g = d * sc, id = floor(g), f = fract(g) - 0.5; float r = hs(id + float(i) * 7.0);',
    '      if (r > 0.965) { vec3 o = (vec3(hs(id + 1.0), hs(id + 2.0), hs(id + 3.0)) - 0.5) * 0.5; float q = length(f - o); c += smoothstep(0.16, 0.0, q) * (0.5 + 0.5 * sin(uTime * 2.0 + r * 900.0) * 0.5) * mix(vec3(1.0, 0.8, 0.6), vec3(0.7, 0.85, 1.0), hs(id + 4.0)) * (i == 0 ? 1.3 : 0.7); } }',
    '    gl_FragColor = vec4(c, 1.0); return; }',
    '  if (uMode > 0.5) {',   // water: bright above, dark below, shafts of light
    '    vec3 c = d.y > 0.0 ? mix(uBack, vec3(0.25, 0.75, 0.78), pow(d.y, 1.3)) : mix(uBack, uBack * 0.35, pow(-d.y, 0.6));',
    '    float a = atan(d.z, d.x); float ray = sin(a * 9.0 + uTime * 0.25) * sin(a * 23.0 - uTime * 0.4) * 0.5 + 0.5; c += vec3(0.2, 0.4, 0.4) * ray * ray * smoothstep(-0.1, 0.9, d.y) * (1.0 - smoothstep(0.9, 1.0, d.y)) * 0.6;',
    '    gl_FragColor = vec4(c, 1.0); return; }',
    '  vec3 hz = vec3(0.82, 0.88, 0.9); vec3 c = d.y > 0.0 ? mix(hz, vec3(0.33, 0.55, 0.82), pow(d.y, 0.6)) : mix(hz, vec3(0.62, 0.6, 0.55), pow(-d.y, 0.5));',
    '  float s = max(dot(d, uSun), 0.0); c += vec3(1.0, 0.9, 0.7) * (pow(s, 900.0) * 3.0 + pow(s, 12.0) * 0.25);',
    '  if (d.y > 0.0) { vec2 cp = d.xz / (d.y + 0.15) * 1.5; float n = sin(cp.x * 1.3) * sin(cp.y * 1.1 + 1.0) + 0.5 * sin(cp.x * 2.7 + cp.y * 1.9);',
    '    c = mix(c, vec3(0.97), smoothstep(0.6, 1.3, n) * 0.5 * smoothstep(0.0, 0.25, d.y)); }',
    '  gl_FragColor = vec4(c, 1.0);',
    '}'].join('\n');
  var VS_PT = [   // steam and sparks as soft points
    'attribute vec3 aP; attribute vec3 aD; uniform mat4 uVP; uniform float uPx; uniform vec3 uCam; uniform float uFogF;',
    'varying float vA; varying float vK;',
    'void main(){ vec4 c = uVP * vec4(aP, 1.0); gl_Position = c; gl_PointSize = clamp(aD.x * uPx / max(c.w, 0.1), 1.0, 256.0);',
    '  vA = aD.y * (1.0 - smoothstep(uFogF * 0.5, uFogF, length(uCam - aP))); vK = aD.z; }'].join('\n');
  var FS_PT = [
    'precision mediump float; uniform vec3 uSteam; uniform vec3 uSpark; uniform float uAdd; varying float vA; varying float vK;',
    'void main(){ vec2 q = gl_PointCoord * 2.0 - 1.0; float d = dot(q, q); if (d > 1.0) discard;',
    '  if (vK > 9.5) { bool cf = vK > 19.5; float hu = (vK - (cf ? 20.0 : 10.0)) / 6.0; vec3 c = 0.55 + 0.5 * cos(6.2832 * (hu + vec3(0.0, 0.33, 0.67)));',
    '    if (cf) { if (abs(q.y) > 0.45 || abs(q.x) > 0.8) discard; gl_FragColor = vec4(c * vA, vA); } else { float a = vA * (1.0 - d); gl_FragColor = vec4(c * a * 1.7, a * (1.0 - uAdd)); } return; }',
    '  if (vK > 1.5) { float a = vA * (smoothstep(0.45, 0.85, d) * 0.75 + 0.1 + smoothstep(0.12, 0.0, dot(q + vec2(0.35, 0.35), q + vec2(0.35, 0.35))) * 0.8); gl_FragColor = vec4(uSteam * a, a); return; }',
    '  if (vK < 0.5) { float a = vA * (1.0 - d) * (1.0 - d); gl_FragColor = vec4(uSteam * a, a); }',
    '  else { float a = vA * (1.0 - d); gl_FragColor = vec4(uSpark * a, a * (1.0 - uAdd)); } }'].join('\n');
  var FS_POST = [
    'precision highp float; uniform vec2 uRes; uniform float uGrain; uniform float uVig; uniform float uPx;',
    'float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }',
    'void main(){',
    '  vec2 uv = gl_FragCoord.xy / uRes; float n = h(floor(gl_FragCoord.xy / uPx)) - 0.5;',
    '  vec2 d = (uv - 0.5) * vec2(uRes.x / uRes.y, 1.0); float v = smoothstep(0.35, 1.05, length(d)) * uVig * 0.6;',
    '  float g = abs(n) * uGrain * 0.22; float light = n > 0.0 ? g : 0.0; float darkA = n > 0.0 ? 0.0 : g;',
    '  float a = 1.0 - (1.0 - v) * (1.0 - max(light, darkA));',
    '  gl_FragColor = vec4(vec3(light * (1.0 - v)), a);',
    '}'].join('\n');

  function compile(type, src) {
    var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  function program(vs, fs, attrs) {
    var p = gl.createProgram(); gl.attachShader(p, compile(gl.VERTEX_SHADER, vs)); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    attrs.forEach(function (a, i) { gl.bindAttribLocation(p, i, a); });
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    var u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (var i = 0; i < n; i++) { var name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
    return { p: p, u: u };
  }
  var MA = ['aP', 'aN', 'aUV', 'aM'];
  var PF = program(VS, FS_FILL, MA), PL = program(VS, FS_LINE, MA), PE = program(VS, FS_EYE, MA), PP = program(VS_POST, FS_POST, ['aQ']);
  var PSKY = program(VS_POST, FS_SKY, ['aQ']), PT = program(VS_PT, FS_PT, ['aP', 'aD']);
  var quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

  function upload(builder) {
    return builder.chunks.filter(function (c) { return c.i.length; }).map(function (c) {
      var vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(c.v), gl.STATIC_DRAW);
      var ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(c.i), gl.STATIC_DRAW);
      return { vb: vb, ib: ib, n: c.i.length };
    });
  }
  function freeMesh(m) { (m || []).forEach(function (c) { gl.deleteBuffer(c.vb); gl.deleteBuffer(c.ib); }); }
  function bindMesh(c) {
    gl.bindBuffer(gl.ARRAY_BUFFER, c.vb); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, c.ib);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 36, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 36, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 36, 24);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 1, gl.FLOAT, false, 36, 32);
  }
  var eyeMesh = (function () { var b = new Builder(); sphere(b, [0, 0, 0], 1, 0, 28, 36); return upload(b)[0]; })();
  var blobMesh = (function () { var b = new Builder(); sphere(b, [0, 0, 0], 1, 3, 8, 12); return upload(b)[0]; })();
  // little creatures, built at the origin facing +Z with +Y up
  var CRIT = (function () {
    var X = [1, 0, 0], Y = [0, 1, 0], Z = [0, 0, 1], out = {};
    function legs(b) { [-1, 1].forEach(function (sd) { [-0.3, 0, 0.3].forEach(function (z) { tube(b, catmull([[sd * 0.22, 0.25, z], [sd * 0.45, 0.3, z + 0.05], [sd * 0.55, 0.0, z + 0.12]], 4), function () { return 0.03; }, { seg: 3, mat: 1 }); }); }); }
    function antennae(b, y, z) { [-1, 1].forEach(function (sd) { tube(b, catmull([[sd * 0.06, y, z], [sd * 0.18, y + 0.15, z + 0.2], [sd * 0.3, y + 0.2, z + 0.32]], 5), function () { return 0.02; }, { seg: 3, mat: 1 }); }); }
    var b = new Builder(); b.slot = 7;   // a glossy black beetle
    ellipsoid(b, [0, 0.3, -0.05], X, Y, Z, [0.33, 0.24, 0.5], 0, 10, 14); b.slot = 6; sphere(b, [0, 0.27, 0.48], 0.17, 0, 8, 10);
    legs(b); antennae(b, 0.3, 0.6); out.beetle = upload(b);
    b = new Builder(); b.slot = 9;     // a ladybird
    ellipsoid(b, [0, 0.28, 0], X, Y, Z, [0.36, 0.26, 0.42], 0, 10, 14); b.slot = 6; sphere(b, [0, 0.26, 0.42], 0.16, 0, 8, 10);
    [[0.15, 0.5, 0.15], [-0.15, 0.5, 0.15], [0.2, 0.45, -0.15], [-0.2, 0.45, -0.15], [0, 0.53, -0.02]].forEach(function (q) { sphere(b, q, 0.07, 1, 5, 6); });
    box(b, [0, 0.5, 0], X, Y, Z, [0.012, 0.03, 0.38], 1); legs(b); antennae(b, 0.3, 0.55); out.ladybug = upload(b);
    b = new Builder(); b.slot = 3;     // a wind-up tin robot
    [-1, 1].forEach(function (sd) { b.slot = 7; box(b, [sd * 0.13, 0.12, 0.03], X, Y, Z, [0.08, 0.12, 0.12], 0); b.slot = 3; box(b, [sd * 0.36, 0.6, 0], X, Y, Z, [0.06, 0.2, 0.06], 0); });
    box(b, [0, 0.55, 0], X, Y, Z, [0.28, 0.3, 0.2], 0); box(b, [0, 1.02, 0], X, Y, Z, [0.22, 0.17, 0.18], 0);
    [-1, 1].forEach(function (sd) { sphere(b, [sd * 0.09, 1.04, 0.18], 0.06, 3, 6, 8); });
    box(b, [0, 0.95, 0.185], X, Y, Z, [0.1, 0.015, 0.01], 1);
    tube(b, [[0, 1.19, 0], [0, 1.42, 0]], function () { return 0.025; }, { seg: 4, mat: 1 }); b.slot = 9; sphere(b, [0, 1.46, 0], 0.07, 0, 6, 8);
    b.slot = 12; tube(b, [[0, 0.6, -0.2], [0, 0.6, -0.38]], function () { return 0.03; }, { seg: 4 }); box(b, [0, 0.6, -0.4], X, Y, Z, [0.17, 0.08, 0.02], 0);
    out.robot = upload(b);
    [9, 12, 14].forEach(function (sl, i) {   // fish
      var f = new Builder(); f.slot = sl;
      ellipsoid(f, [0, 0, 0], X, Y, Z, [0.16, 0.34, 0.6], 0, 10, 14);
      [-1, 1].forEach(function (sd) { var d = vnorm([0, sd * 0.7, -1]); ellipsoid(f, vmad([0, 0, -0.55], d, 0.25), X, vcross(d, X), d, [0.04, 0.12, 0.3], 0, 6, 8); });
      f.slot = [12, 10, 15][i]; ellipsoid(f, [0, 0.33, -0.05], X, Y, Z, [0.03, 0.14, 0.28], 0, 6, 8); ellipsoid(f, [0, 0, 0.05], X, Y, Z, [0.168, 0.3, 0.09], 0, 8, 12);
      [-1, 1].forEach(function (sd) { ellipsoid(f, [sd * 0.2, -0.08, 0.1], X, Y, Z, [0.1, 0.03, 0.14], 0, 5, 8); f.slot = 10; sphere(f, [sd * 0.1, 0.08, 0.4], 0.085, 0, 6, 8); sphere(f, [sd * 0.15, 0.08, 0.43], 0.05, 1, 5, 6); f.slot = [12, 10, 15][i]; });
      out['fish' + i] = upload(f);
    });
    b = new Builder(); b.slot = 9;     // a toy plane
    ellipsoid(b, [0, 0, 0], X, Y, Z, [0.17, 0.2, 0.7], 0, 10, 14); b.slot = 12; box(b, [0, 0.2, 0.15], X, Y, Z, [0.95, 0.025, 0.18], 0); box(b, [0, -0.12, 0.15], X, Y, Z, [0.85, 0.025, 0.18], 0);
    box(b, [0, 0.05, -0.6], X, Y, Z, [0.35, 0.02, 0.12], 0); box(b, [0, 0.2, -0.62], X, Y, Z, [0.02, 0.16, 0.12], 0);
    [-0.6, 0.6].forEach(function (x) { tube(b, [[x, -0.12, 0.15], [x, 0.2, 0.15]], function () { return 0.02; }, { seg: 4, mat: 1 }); });
    b.slot = 14; box(b, [0, 0, 0.74], X, Y, Z, [0.34, 0.045, 0.02], 0); sphere(b, [0, 0, 0.74], 0.07, 0, 6, 8); b.slot = 10; sphere(b, [0, 0.2, -0.12], 0.13, 0, 8, 10); out.plane = upload(b);
    b = new Builder(); b.slot = 3;     // a little space probe
    sphere(b, [0, 0, 0], 0.36, 0, 12, 16); [[0.5, 0.35], [-0.5, 0.35], [0.5, -0.35], [-0.5, -0.35]].forEach(function (q) { tube(b, [[q[0] * 0.5, q[1] * 0.5, -0.1], [q[0] * 1.3, q[1] * 1.3, -1.3]], function () { return 0.025; }, { seg: 4 }); });
    sphere(b, [0, 0, 0.34], 0.1, 3, 6, 8); out.probe = upload(b);
    return out;
  })();
  var marbleMesh = {}; MARBLES.forEach(function (sl) { var b = new Builder(); b.slot = sl; sphere(b, [0, 0, 0], 1, 0, 12, 16); marbleMesh[sl] = upload(b)[0]; });
  var cells = [], visCells = [], lastBuild = 0, particles = [];
  function disposeCell(c) { (c.own || []).forEach(freeMesh); freeMesh(c.world); freeMesh(c.glass); c.movers.forEach(function (m) { if (!m.shared) freeMesh(m.mesh); }); }
  // one block of machine; the endless world is a grid of these, each with its own seed
  function makeCell(i, j) {
    genI = i; genJ = j; dens = S.endless ? 0.5 : 1;
    generate();
    var off = [i * 2 * W, 0, j * 2 * W], o = function (q) { return vadd(q, off); };
    movers.forEach(function (m) { m.mesh = upload(m.b); m.b = null; m.mat = IDENT; });
    if (i || j) {
      eyes.forEach(function (e) { e.c = o(e.c); }); devs.forEach(function (d) { d.c = o(d.c); });
      paths.forEach(function (q) { q.pts = q.pts.map(o); }); lights.forEach(function (l) { l.p = o(l.p); });
      marbles.forEach(function (m) { m.path.pts = m.path.pts.map(o); }); swims.forEach(function (w) { w.c = o(w.c); });
      emitters.forEach(function (e) { e.p = o(e.p); }); plugs.forEach(function (q) { q.p = o(q.p); });
    }
    return { i: i, j: j, off: off, model: shift(off), world: upload(B), glass: upload(GB), marbles: marbles, swims: swims, paths: paths, cols: cols3.map(function (c) { var q = o([c.x, 0, c.z]); return { x: q[0], z: q[2], r: c.b * 2.9 + 0.6 }; }), tris: B.tris() + GB.tris(), movers: movers, eyes: eyes, devs: devs,
      flows: flows, crawlers: crawlers, lights: lights, emitters: emitters, plugs: plugs };
  }
  function cellDist(i, j) { var dx = Math.max(0, Math.abs(cam.pos[0] - i * 2 * W) - W), dz = Math.max(0, Math.abs(cam.pos[2] - j * 2 * W) - W); return Math.hypot(dx, dz); }
  function camCell() { return [Math.floor((cam.pos[0] + W) / (2 * W)), Math.floor((cam.pos[2] + W) / (2 * W))]; }
  function fogFar() { if (S.escher) return 1e3; return W * (0.55 + 2.2 * (1 - (S.endless ? Math.max(S.fog, 0.55) : S.fog))); }
  function manageCells() {
    if (S.rube || S.escher || !S.endless) return;
    var cc = camCell();
    cells = cells.filter(function (c) { var keep = Math.abs(c.i - cc[0]) <= 2 && Math.abs(c.j - cc[1]) <= 2; if (!keep) disposeCell(c); return keep; });
    var reach = fogFar() + W * 0.25, want = null, wd = 1e9;
    for (var i = cc[0] - 1; i <= cc[0] + 1; i++) for (var j = cc[1] - 1; j <= cc[1] + 1; j++) {
      if (cells.some(function (c) { return c.i === i && c.j === j; })) continue;
      var d = cellDist(i, j); if (d < reach && d < wd) { wd = d; want = [i, j]; }
    }
    if (want && (wd === 0 || performance.now() - lastBuild > 400)) { cells.push(makeCell(want[0], want[1])); lastBuild = performance.now(); }
  }
  function visibleCells() {
    if (S.escher) return cells;
    if (S.rube) { var rf = fogFar(); return cells.filter(function (c) { return vdist(c.mid, cam.pos) - c.rad < rf; }); }
    if (!S.endless) return cells;
    // only blocks inside the fog and inside the camera's sideways view (with a margin)
    var f = camDir(), far = fogFar() * 1.02, hf = vnorm([f[0], 0, f[2]]);
    var half = Math.atan(Math.tan(S.fov * Math.PI / 360) * (cw / ch)) + 0.35, cosH = Math.cos(Math.min(Math.PI, half));
    return cells.filter(function (c) {
      var d = cellDist(c.i, c.j); if (d > far) return false;
      if (d < W * 0.3) return true;
      for (var a = -1; a <= 1; a += 0.5) for (var b = -1; b <= 1; b += 0.5) {   // a 5 x 5 grid of points over the block
        var v = vnorm([c.off[0] + a * W - cam.pos[0], 0, c.off[2] + b * W - cam.pos[2]]);
        if (vdot(v, hf) > cosH) return true;
      }
      return false;
    });
  }
  function pathAt(q, s) {
    var A = q.S, n = A.length, lo = 0, hi = n - 1; s = clamp(s, 0, A[n - 1]);
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (A[mid] < s) lo = mid; else hi = mid; }
    var a = q.pts[lo], b = q.pts[hi], f = (s - A[lo]) / ((A[hi] - A[lo]) || 1);
    return { p: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f], T: vnorm(vsub(b, a)) };
  }
  function frameM(X, Y, Z, p) { return new Float64Array([X[0], X[1], X[2], 0, Y[0], Y[1], Y[2], 0, Z[0], Z[1], Z[2], 0, p[0], p[1], p[2], 1]); }


  function hex(c) { var x = parseInt(c.slice(1), 16); return [(x >> 16 & 255) / 255, (x >> 8 & 255) / 255, (x & 255) / 255]; }

  /* ================= camera ================= */
  var cam = { pos: [0, 0, 0], yaw: 0, pitch: 0, s: 0, yawOff: 0, pitchOff: 0, vel: [0, 0, 0] };
  var lookHeld = 0, keys = {};
  function fwd(yaw, pitch) { return [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)]; }
  function camDir() { return fwd(cam.yaw, cam.pitch); }
  function glideAt(s) {
    if (S.endless) return [s, H * (0.3 * Math.sin(s * 0.019) + 0.15 * Math.sin(s * 0.051)), W * (0.45 * Math.sin(s * 0.011) + 0.2 * Math.sin(s * 0.037))];
    var n = glidePath.length, L = n * 0.5, t = (((s % L) + L) % L) / 0.5, i = Math.floor(t), f = t - i;
    var a = glidePath[i % n], b = glidePath[(i + 1) % n];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  }
  function updateGlide(dt) {
    cam.s += dt * S.glide;
    var p = glideAt(cam.s), q = glideAt(cam.s + 3), d = vnorm(vsub(q, p));
    var y0 = Math.atan2(d[0], -d[2]), p0 = Math.asin(clamp(d[1], -1, 1));
    if (performance.now() - lookHeld > 1500) { cam.yawOff *= Math.pow(0.3, dt); cam.pitchOff *= Math.pow(0.3, dt); }
    cam.pos = p; cam.yaw = y0 + cam.yawOff; cam.pitch = clamp(p0 + cam.pitchOff, -1.45, 1.45);
  }
  function updateFly(dt) {
    var f = camDir(), r = [Math.cos(cam.yaw), 0, Math.sin(cam.yaw)], m = [0, 0, 0];
    if (keys.w || keys.arrowup) m = vadd(m, f);
    if (keys.s || keys.arrowdown) m = vsub(m, f);
    if (keys.d || keys.arrowright) m = vadd(m, r);
    if (keys.a || keys.arrowleft) m = vsub(m, r);
    if (keys[' '] || keys.pageup) m = vadd(m, [0, 1, 0]);
    if (keys.c || keys.pagedown) m = vsub(m, [0, 1, 0]);
    var sp = S.speed * (keys.shift ? 3 : 1), target = vlen(m) > 0 ? vmul(vnorm(m), sp) : [0, 0, 0];
    cam.vel = vadd(cam.vel, vmul(vsub(target, cam.vel), 1 - Math.pow(0.002, dt)));
    cam.pos = vmad(cam.pos, cam.vel, dt);
    keepNear();
  }
  function fractalOn() { return S.fractal && !S.escher && !frac.failed; }
  function keepNear() { var far = fractalOn() ? 4 : 1.6, lim = [W * far, H * far * 1.1, W * far]; fractalBump(); for (var i = 0; i < 3; i++) if (i === 1 || !wide()) cam.pos[i] = clamp(cam.pos[i], -lim[i], lim[i]); }
  function resetCam() { cam.s = 0; cam.yawOff = cam.pitchOff = 0; cam.vel = [0, 0, 0]; updateGlide(0); }
  function nudge(v) { cam.pos = vadd(cam.pos, v); keepNear(); }

  /* ================= materials for the solid look ================= */
  // 8 slots: 0-5 general parts, 6 hoses / cables (rubber-like), 7 blocks and dark hoses. [colour, metallic, roughness, clearcoat, pattern, pattern strength]
  var PALETTES = {
    brass: [['#d4a24c', 1, 0.28, 0], ['#c8734a', 1, 0.32, 0], ['#8c6a40', 1, 0.45, 0], ['#b9bcc0', 1, 0.22, 0],
            ['#e6dcc4', 0, 0.35, 0.6], ['#9a4f2c', 1, 0.5, 0], ['#151413', 0, 0.62, 0.15], ['#3a3836', 0.85, 0.55, 0]],
    steel: [['#c9ccd1', 1, 0.12, 0], ['#9ea3a9', 1, 0.3, 0], ['#6e7378', 1, 0.42, 0], ['#e2e4e7', 1, 0.06, 0],
            ['#2b2d30', 0.9, 0.35, 0], ['#b0a690', 1, 0.3, 0], ['#121314', 0, 0.55, 0.2], ['#45484c', 0.8, 0.5, 0]],
    enamel: [['#b8322a', 0, 0.3, 0.9], ['#1f6f73', 0, 0.3, 0.9], ['#e8dfc8', 0, 0.3, 0.9], ['#d9a62e', 0, 0.3, 0.9],
             ['#2a3a5a', 0, 0.3, 0.9], ['#c9cbd0', 1, 0.2, 0], ['#141414', 0, 0.6, 0.2], ['#3c5a3a', 0, 0.35, 0.8]],
    bone: [['#e9e0cc', 0, 0.45, 0.35], ['#d8c7a6', 0, 0.5, 0.3], ['#c9a89a', 0, 0.4, 0.5], ['#8a6b52', 0, 0.55, 0.3],
           ['#f2ece0', 0, 0.35, 0.6], ['#a67c5b', 0.6, 0.4, 0], ['#3b2a24', 0, 0.5, 0.4], ['#5a4638', 0, 0.6, 0.2]],
    gold: [['#f0b93a', 1, 0.16, 0], ['#f5cf7a', 1, 0.24, 0], ['#c0162c', 0, 0.08, 1, 9, 1], ['#fff0c8', 1, 0.1, 0], ['#0f7a4a', 0, 0.08, 1, 9, 1], ['#e0a02c', 1, 0.35, 0], ['#3a1420', 0, 0.5, 0.4], ['#1c3fa8', 0, 0.08, 1, 9, 1]],
    black: [['#17171a', 0, 0.16, 1], ['#e2ad42', 1, 0.2, 0], ['#1d1c20', 0, 0.4, 0.4], ['#f2c763', 1, 0.14, 0], ['#0f0f12', 0, 0.12, 1], ['#a87a2a', 1, 0.35, 0], ['#0c0c0d', 0, 0.6, 0.2], ['#2b2a2e', 0.8, 0.4, 0]],
    rose: [['#e8a48e', 1, 0.18, 0], ['#f1eeea', 0, 0.22, 0.7, 2, 0.7], ['#d98d78', 1, 0.3, 0], ['#f3c3b2', 1, 0.12, 0], ['#f4f1ee', 0, 0.2, 0.8, 2, 0.8], ['#b96f5c', 1, 0.38, 0], ['#5a4a48', 0, 0.55, 0.2], ['#2c2b30', 0, 0.25, 0.8, 2, 0.6]],
    verdigris: [['#b8693c', 1, 0.35, 0, 3, 1], ['#a85c34', 1, 0.4, 0, 3, 0.6], ['#8a5a34', 1, 0.45, 0, 3, 1], ['#c98a5a', 1, 0.28, 0, 3, 0.3], ['#5f9c88', 0, 0.75, 0, 10, 0.3], ['#7a4a2c', 1, 0.5, 0, 3, 0.8], ['#1b1815', 0, 0.65, 0.1], ['#3f5a50', 0, 0.7, 0, 3, 0.6]],
    rust: [['#77706a', 1, 0.5, 0, 4, 1], ['#8a5a3a', 0.6, 0.6, 0, 4, 0.8], ['#565350', 1, 0.55, 0, 4, 0.8], ['#a09c96', 1, 0.35, 0, 4, 0.5], ['#3f6a72', 0, 0.5, 0.4, 4, 0.7], ['#6a4430', 0.4, 0.7, 0, 4, 1], ['#161412', 0, 0.7, 0.05], ['#3c3835', 0.8, 0.6, 0, 4, 0.6]],
    wood: [['#b9783c', 0, 0.45, 0.35, 1, 1], ['#7d4524', 0, 0.42, 0.4, 1, 1], ['#d9ad6e', 0, 0.5, 0.3, 1, 0.9], ['#c9a050', 1, 0.28, 0], ['#5a2f1b', 0, 0.4, 0.5, 1, 0.9], ['#a2602f', 0, 0.45, 0.35, 1, 1], ['#241710', 0, 0.65, 0.1], ['#3d2417', 0, 0.5, 0.3, 1, 0.8]],
    marble: [['#efece6', 0, 0.2, 0.8, 2, 1], ['#a8763c', 1, 0.3, 0], ['#2d3b37', 0, 0.2, 0.85, 2, 0.8], ['#c89a58', 1, 0.22, 0], ['#dcc7b4', 0, 0.22, 0.75, 2, 0.8], ['#f3f0ea', 0, 0.2, 0.8, 2, 0.8], ['#2a2724', 0, 0.6, 0.2], ['#1d1d21', 0, 0.18, 0.9, 2, 0.8]],
    stone: [['#9a9892', 0, 0.75, 0.1, 10, 0.9], ['#6d7276', 0, 0.7, 0.1, 10, 0.7], ['#b89f86', 0, 0.8, 0, 10, 0.8], ['#c4c7c9', 1, 0.3, 0], ['#7c5a52', 0, 0.75, 0.1, 10, 0.8], ['#8b8f86', 0, 0.8, 0, 10, 0.9], ['#1d1d1e', 0, 0.7, 0.1], ['#42474b', 0, 0.65, 0.2, 10, 0.6]],
    china: [['#f2f4f5', 0, 0.14, 1, 8, 1], ['#1d3f94', 0, 0.14, 1, 8, 0.9], ['#f4f5f4', 0, 0.14, 1, 8, 0.9], ['#e0b75a', 1, 0.2, 0], ['#eef2f5', 0, 0.12, 1], ['#2a56b5', 0, 0.14, 1], ['#16203a', 0, 0.5, 0.4], ['#152c66', 0, 0.16, 1]],
    glass: [['#e8482c', 0, 0.06, 1, 9, 1], ['#1f8fd0', 0, 0.06, 1, 9, 1], ['#f0b41e', 0, 0.06, 1, 9, 1], ['#c9ccd1', 1, 0.12, 0], ['#2da85c', 0, 0.06, 1, 9, 1], ['#a03cc0', 0, 0.06, 1, 9, 1], ['#22242a', 0, 0.4, 0.5], ['#2438a8', 0, 0.06, 1, 9, 1]],
    candy: [['#e2263a', 0, 0.16, 1, 5, 1], ['#f58ab4', 0, 0.18, 1], ['#38b8a0', 0, 0.16, 1, 5, 1], ['#f7f1ea', 0, 0.14, 1], ['#ffc83a', 0, 0.16, 1, 5, 0.9], ['#9a5ad0', 0, 0.18, 1], ['#5a2a1c', 0, 0.3, 0.7], ['#2f8fd8', 0, 0.16, 1, 5, 1]],
    pastel: [['#f7b5b0', 0, 0.4, 0.4], ['#a9d8c8', 0, 0.4, 0.4], ['#fbe3a4', 0, 0.4, 0.4], ['#f7f4ef', 0, 0.35, 0.5], ['#b8c4ec', 0, 0.4, 0.4], ['#dcb8e4', 0, 0.4, 0.4], ['#6e6a80', 0, 0.55, 0.2], ['#8fa8c4', 0, 0.45, 0.3]],
    rainbow: [['#8a8c98', 1, 0.14, 0, 6, 0.9], ['#5a5c70', 1, 0.2, 0, 6, 1], ['#c0c2cc', 1, 0.1, 0, 6, 0.65], ['#e2e4e7', 1, 0.06, 0], ['#38394a', 1, 0.16, 0, 6, 0.9], ['#9a9cab', 1, 0.25, 0, 6, 0.8], ['#14141a', 0, 0.35, 0.7], ['#2a2b38', 1, 0.22, 0, 6, 0.8]],
    neon: [['#ff2f7e', 0, 0.3, 0.6, 7, 1], ['#16d8ff', 0, 0.3, 0.6, 7, 1], ['#2a2a38', 0, 0.25, 0.9], ['#8a8ca0', 1, 0.15, 0], ['#a24bff', 0, 0.3, 0.6, 7, 1], ['#3dff8a', 0, 0.3, 0.6, 7, 0.9], ['#14141c', 0, 0.5, 0.4], ['#ff9a1f', 0, 0.3, 0.6, 7, 0.9]]
  };

  // slots 8-15 are shared by every palette: leaf, red, porcelain, toast / terracotta, yellow, wood, blue, pink
  var EXTRA = [['#4f7f35', 0, 0.55, 0.25], ['#c23b2e', 0, 0.35, 0.7], ['#efe8da', 0, 0.25, 0.8], ['#c98a4b', 0, 0.6, 0.15],
               ['#e8b020', 0, 0.35, 0.6], ['#7a5532', 0, 0.7, 0], ['#2f74b8', 0, 0.35, 0.7], ['#dd7aa0', 0, 0.4, 0.6]];

  /* ================= the fractal world: an endless fractal, computed per pixel, with the machine in a hollow inside it ================= */
  var FRAG_DEPTH = gl.getExtension('EXT_frag_depth');
  var FS_FRACTAL = [
    'precision highp float; uniform vec2 uRes; uniform vec3 uF; uniform vec3 uR; uniform vec3 uU; uniform vec3 uCam; uniform float uT; uniform float uA; uniform vec3 uL;',
    'uniform vec3 uBox; uniform float uEnd; uniform float uM; uniform float uHue; uniform float uGlowA; uniform float uTime; uniform float uFogN; uniform float uFogF; uniform float uSolid; uniform float uExpo;',
    'uniform vec3 uBack; uniform vec3 uInk; uniform vec3 uPaper; uniform vec3 uKeyC; uniform vec3 uAmbC; uniform vec4 uPL[8]; uniform vec3 uPC[8];',
    'float trap;',
    'float de(vec3 p){',
    '  vec3 b = uBox - abs(p); float cav = uEnd > 0.5 ? b.y : min(b.x, min(b.y, b.z)); if (cav > 1.5) return cav;',
    '#if SHAPE == 0',   // temple: an endless Menger sponge
    '  vec3 q = p / 27.0; float d = -1e3, s = 1.0, w = 1.0 + 0.5 * (0.5 - uM); trap = 0.0;',
    '  for (int i = 0; i < 5; i++) { vec3 a = mod(q * s, 2.0) - 1.0; s *= 3.0; vec3 r = abs(1.0 - 3.0 * abs(a)); vec3 m = max(r, r.yzx); float c = (min(m.x, min(m.y, m.z)) - w) / s; if (c > d) { d = c; trap = float(i) * 0.2; } }',
    '  d *= 27.0;',
    '#elif SHAPE == 1',   // coral: folding space through spheres (an Apollonian packing)
    '  vec3 q = p / 21.0; float s = 1.0, k0 = 1.08 + 0.3 * uM; trap = 1e3;',
    '  for (int i = 0; i < 7; i++) { q = -1.0 + 2.0 * fract(0.5 * q + 0.5); float r2 = dot(q, q); trap = min(trap, r2); float k = k0 / r2; q *= k; s *= k; }',
    '  float d = 0.25 * abs(q.y) / s * 21.0 - 0.02; trap = sqrt(trap);',
    '#else',   // crystals: octahedra folded into octahedra
    '  vec3 q = abs(mod(p / 17.0, 4.0) - 2.0) - 1.0; float s = 1.0, an = (uM - 0.3) * 0.5, ca = cos(an), sa = sin(an); trap = 1e3;',
    '  for (int i = 0; i < 6; i++) { q = abs(q); if (q.x < q.y) q.xy = q.yx; if (q.x < q.z) q.xz = q.zx; if (q.y < q.z) q.yz = q.zy; q.yz = mat2(ca, sa, -sa, ca) * q.yz; q.xy = mat2(ca, sa, -sa, ca) * q.xy; trap = min(trap, length(q - vec3(0.6, 0.2, 0.0))); q = q * 2.0 - vec3(1.0, 0.0, 0.0); s *= 2.0; }',
    '  q = abs(q); float d = (q.x + q.y + q.z - 1.0) * 0.57735 / s * 17.0;',
    '#endif',
    '  return max(d, cav); }',
    'void main(){',
    '  vec2 c2 = gl_FragCoord.xy / uRes * 2.0 - 1.0; vec3 rd = normalize(uF + uR * c2.x * uT * uA + uU * c2.y * uT);',
    '  float t = 0.05, px = uT * 2.0 / uRes.y, h = 0.0; bool hit = false;',
    '  for (int i = 0; i < 120; i++) { h = de(uCam + rd * t); if (h < max(0.004, t * px * 0.7)) { hit = true; break; } t += h * STEP; if (t > uFogF) break; }',
    '  if (!hit && t < uFogF) hit = true;',
    '  if (!hit) { gl_FragColor = vec4(uBack, 1.0); return; }',
    '  vec3 p = uCam + rd * t; float e = max(0.01, t * px); vec2 k = vec2(1.0, -1.0);',
    '  vec3 N = normalize(k.xyy * de(p + k.xyy * e) + k.yyx * de(p + k.yyx * e) + k.yxy * de(p + k.yxy * e) + k.xxx * de(p + k.xxx * e) + 1e-7);',
    '  de(p); float tr = trap; if (dot(N, rd) > 0.0) N = -N;',
    '  float ao = clamp(0.35 * de(p + N * 0.5) / 0.5 + 0.35 * de(p + N * 1.4) / 1.4 + 0.3 * de(p + N * 3.5) / 3.5, 0.0, 1.0); ao = ao * 0.85 + 0.15;',
    '  float f = smoothstep(uFogN, uFogF, t), nl = max(dot(N, uL), 0.0);',
    '  if (uSolid < 0.5) {',   // ink: hatching in the shade and lines where the surface turns
    '    float lam = dot(N, uL) * 0.5 + 0.5, dk = (1.0 - lam) * 0.5 + (1.0 - ao) * 0.75; vec3 an = abs(N); vec2 uv = an.y > max(an.x, an.z) ? p.xz : an.x > an.z ? p.zy : p.xy;',
    '    float x = (uv.x + uv.y) * 2.2, wl = fwidth(x), l = 1.0 - smoothstep(0.12 + 0.3 * dk - wl, 0.12 + 0.3 * dk + wl, abs(fract(x) - 0.5)); l = mix(l, 0.3, smoothstep(0.3, 0.7, wl)) * smoothstep(0.35, 0.6, dk);',
    '    float ed = smoothstep(0.5, 1.2, length(fwidth(N))) * (1.0 - smoothstep(0.2, 0.7, t / uFogF));',
    '    gl_FragColor = vec4(mix(mix(uPaper, uInk, max(l * 0.8, ed)), uBack, f), sqrt(t / uFogF)); return; }',
    '  vec3 ca = 0.5 + 0.5 * cos(6.2832 * (uHue + tr * 0.45 + vec3(0.0, 0.12, 0.25))), cb = 0.5 + 0.5 * cos(6.2832 * (uHue + 0.42 + tr * 0.3 + vec3(0.0, 0.2, 0.4)));',
    '  ca = mix(vec3(dot(ca, vec3(0.33))), ca, 0.8) * 0.85 + 0.12;',
    '  vec3 V = -rd, H = normalize(uL + V); float fr = pow(1.0 - max(dot(N, V), 0.0), 4.0);',
    '  vec3 c = ca * ((nl * 1.15 + max(dot(N, vec3(-uL.x, 0.2, -uL.z)), 0.0) * 0.35) * uKeyC * (0.35 + 0.65 * ao) + (0.3 + 0.35 * (N.y * 0.5 + 0.5)) * ao * uAmbC) + (pow(max(dot(N, H), 0.0), 60.0) * 0.5 * uKeyC + fr * 0.25 * uAmbC) * ao;',
    '  for (int i = 0; i < 8; i++) { vec3 d = uPL[i].xyz - p; float dd = dot(d, d), w = uPL[i].w * 1.6, a = max(0.0, 1.0 - dd / (w * w)); c += uPC[i] * ca * a * a * max(dot(N, d * inversesqrt(dd + 1e-4)), 0.0) * 1.6; }',
    '  float wv = pow(0.5 + 0.5 * sin(tr * 14.0 + length(p) * 0.12 - uTime * 0.7), 6.0);',   // light that wanders along the creases
    '  c += cb * (pow(1.0 - ao, 3.0) * 0.9 + wv * 0.5 * (1.0 - ao * 0.6)) * uGlowA * 1.4;',
    '  c = 1.0 - exp(-c * uExpo * 1.5);',
    '  gl_FragColor = vec4(mix(c, uBack, f), sqrt(t / uFogF));',
    '}'].join('\n');
  var FS_FRPUT = (FRAG_DEPTH ? '#extension GL_EXT_frag_depth : enable\n' : '') + [   // lays the picture behind the machine, with its depth where the browser allows
    'precision highp float; uniform sampler2D uTex; uniform vec2 uRes; uniform vec3 uF; uniform vec3 uR; uniform vec3 uU; uniform float uT; uniform float uA; uniform float uFogF; uniform vec2 uNF;',
    'void main(){ vec2 uv = gl_FragCoord.xy / uRes; vec4 c = texture2D(uTex, uv); if (c.a > 0.998) discard;',
    FRAG_DEPTH ? '  vec2 q = uv * 2.0 - 1.0; float z = max(0.06, c.a * c.a * uFogF / length(uF + uR * q.x * uT * uA + uU * q.y * uT)); gl_FragDepthEXT = clamp(0.5 * ((uNF.y + uNF.x) - 2.0 * uNF.y * uNF.x / z) / (uNF.y - uNF.x) + 0.5, 0.0, 1.0);' : '',
    '  gl_FragColor = vec4(c.rgb, 1.0); }'].join('\n');
  var SHAPES = ['temple', 'coral', 'crystal'], STEPS = ['1.0', '0.9', '0.8'];
  var frac = { progs: {}, put: null, tex: null, fb: null, w: 0, h: 0, q: 1, last: 0, ms: 16, wait: 0, hold: 0, failed: false };
  function fractalBox() { return [W * 1.04, H * 1.1, W * 1.04]; }
  function fractalMorph() { return clamp(S.fmorph + 0.06 * Math.sin(animT * 0.11) * S.fbreathe, 0, 1); }
  function drawFractal(w, h, v) {
    var sh = Math.max(0, SHAPES.indexOf(S.fshape)), live = v.live;
    try {
      if (!frac.progs[sh]) frac.progs[sh] = program(VS_POST, '#extension GL_OES_standard_derivatives : enable\n#define SHAPE ' + sh + '\n#define STEP ' + STEPS[sh] + '\n' + FS_FRACTAL, ['aQ']);
      if (!frac.put) frac.put = program(VS_POST, FS_FRPUT, ['aQ']);
    } catch (e) { frac.failed = true; if (window.console) console.warn('Fractal world is not available here: ' + e.message); return; }
    // live frames are computed at a lower resolution if the graphics card can't keep up; exports and recordings aren't
    var now = performance.now(), gap = now - frac.last; frac.last = now;
    if (live && gap < 250) {
      frac.ms += (gap - frac.ms) * 0.08; frac.wait -= gap;
      if (frac.wait < 0 && frac.ms > 27 && frac.q > 0.36) { frac.q = Math.max(0.35, frac.q * 0.82); frac.wait = 900; frac.hold = now + 15000; }
      else if (frac.wait < 0 && frac.ms < 18 && frac.q < 1 && now > frac.hold) { frac.q = Math.min(1, frac.q * 1.1); frac.wait = 2500; }
    }
    var f = live ? S.fdetail * frac.q : 1, lim = live ? (coarsePtr ? 4e5 : 2e6) : 4e6; f = Math.min(f, Math.sqrt(lim / (w * h)));
    var fw = Math.max(8, Math.round(w * f)), fh = Math.max(8, Math.round(h * f)), out = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    if (!frac.tex) { frac.tex = gl.createTexture(); frac.fb = gl.createFramebuffer(); }
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, frac.tex);
    if (frac.w !== fw || frac.h !== fh) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, fw, fh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); frac.w = fw; frac.h = fh;
      [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach(function (k) { gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE); });
      [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach(function (k) { gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR); });
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, frac.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, frac.tex, 0);
    gl.bindTexture(gl.TEXTURE_2D, null); gl.viewport(0, 0, fw, fh); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    function view(u, a, b) { gl.uniform2f(u.uRes, a, b); gl.uniform3fv(u.uF, v.fd); gl.uniform3fv(u.uR, v.rt); gl.uniform3fv(u.uU, v.up); gl.uniform1f(u.uT, Math.tan(v.fov / 2)); gl.uniform1f(u.uA, w / h); gl.uniform1f(u.uFogF, v.fogF); }
    var u = frac.progs[sh].u; gl.useProgram(frac.progs[sh].p); view(u, fw, fh);
    gl.uniform3fv(u.uCam, cam.pos); gl.uniform3fv(u.uL, v.L); gl.uniform3fv(u.uBox, fractalBox()); gl.uniform1f(u.uEnd, wide() ? 1 : 0); gl.uniform1f(u.uM, fractalMorph()); gl.uniform1f(u.uHue, S.fhue);
    gl.uniform1f(u.uGlowA, S.fglow); gl.uniform1f(u.uTime, animT); gl.uniform1f(u.uFogN, v.fogN); gl.uniform1f(u.uSolid, v.solid ? 1 : 0); gl.uniform1f(u.uExpo, S.bright);
    gl.uniform3fv(u.uBack, v.back); gl.uniform3fv(u.uInk, v.ink); gl.uniform3fv(u.uPaper, v.paper); gl.uniform3fv(u.uKeyC, v.LM.key); gl.uniform3fv(u.uAmbC, v.LM.amb);
    gl.uniform4fv(u['uPL[0]'], v.pl.pl); gl.uniform3fv(u['uPC[0]'], v.pl.pc);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, out); gl.viewport(0, 0, w, h); gl.bindTexture(gl.TEXTURE_2D, frac.tex);
    u = frac.put.u; gl.useProgram(frac.put.p); view(u, w, h); gl.uniform1i(u.uTex, 0); if (u.uNF) gl.uniform2f(u.uNF, 0.05, W * 8);
    if (FRAG_DEPTH) { gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.ALWAYS); }
    gl.drawArrays(gl.TRIANGLES, 0, 3); gl.depthFunc(gl.LESS); gl.bindTexture(gl.TEXTURE_2D, null);
  }
  // the same shapes on the processor, so you bump into walls instead of flying through them
  function fractalDist(p) {
    var bx = fractalBox(), b = [0, 1, 2].map(function (i) { return bx[i] - Math.abs(p[i]); }), cav = wide() ? b[1] : Math.min(b[0], b[1], b[2]), m = fractalMorph(), d, i, s = 1, q, t;
    if (cav > 1.5) return cav;
    function mod(x, n) { return x - n * Math.floor(x / n); }
    if (S.fshape === 'coral') {
      q = vmul(p, 1 / 21);
      for (i = 0; i < 7; i++) { q = q.map(function (x) { return -1 + 2 * mod(0.5 * x + 0.5, 1); }); var k = (1.08 + 0.3 * m) / vdot(q, q); q = vmul(q, k); s *= k; }
      d = 0.25 * Math.abs(q[1]) / s * 21;
    } else if (S.fshape === 'crystal') {
      var a = (m - 0.3) * 0.5, c = Math.cos(a), n = Math.sin(a); q = p.map(function (x) { return Math.abs(mod(x / 17, 4) - 2) - 1; });
      for (i = 0; i < 6; i++) { q = q.map(Math.abs).sort(function (x, y) { return y - x; }); t = [q[0], c * q[1] - n * q[2], n * q[1] + c * q[2]]; q = [(c * t[0] - n * t[1]) * 2 - 1, (n * t[0] + c * t[1]) * 2, t[2] * 2]; s *= 2; }
      d = (Math.abs(q[0]) + Math.abs(q[1]) + Math.abs(q[2]) - 1) * 0.57735 / s * 17;
    } else {
      d = -1e3; var w = 1 + 0.5 * (0.5 - m);
      for (i = 0; i < 5; i++) { var r = p.map(function (x) { return Math.abs(1 - 3 * Math.abs(mod(x / 27 * s, 2) - 1)); }); s *= 3; d = Math.max(d, (Math.min(Math.max(r[0], r[1]), Math.max(r[1], r[2]), Math.max(r[2], r[0])) - w) / s); }
      d *= 27;
    }
    return Math.max(d, cav);
  }
  // Explore: the camera finds its own way, heading for the most open direction while it follows a slow wandering target
  var scout = { t: 0, dir: null };
  function updateExplore(dt) {
    if (!fractalOn()) { updateGlide(dt); return; }
    if (!scout.dir) { scout.dir = camDir(); scout.t = rnd(100); }
    scout.t += dt * S.glide / 5;
    var t = scout.t * 0.035, goal = [Math.cos(t) * W * (1.5 + 0.9 * Math.sin(t * 1.7)), H * 1.6 * Math.sin(t * 1.3), Math.sin(t) * W * (1.5 + 0.9 * Math.sin(t * 1.7))];
    if (S.endless) goal = [cam.pos[0] + 60, H * 2 * Math.sin(t * 1.3), cam.pos[2] + 40 * Math.sin(t)];
    var d = scout.dir, side = perp(d), up2 = vcross(side, d), want = vnorm(vsub(goal, cam.pos)), best = null, top = -1e9;
    for (var i = 0; i < 17; i++) {
      var sp = i === 0 ? 0 : i < 9 ? 0.4 : 1, a = i * 0.7854 + (i > 8 ? 0.39 : 0);
      var c = vnorm(vadd(d, vmul(vadd(vmul(side, Math.cos(a)), vmul(up2, Math.sin(a))), sp))), s = 1, mn = 9;
      for (var j = 0; j < 9 && s < 34; j++) { var q = fractalDist(vmad(cam.pos, c, s)); mn = Math.min(mn, q + 0.6); if (q < 0.5) break; s += Math.max(q, 0.8); }
      var sc = Math.min(s, 34) / 34 * 2 + Math.min(mn, 3) * 0.25 + vdot(c, want) * 0.75 + vdot(c, d) * 0.6; if (sc > top) { top = sc; best = c; }
    }
    scout.dir = vnorm(vadd(d, vmul(best, 1 - Math.pow(0.35, dt))));
    if (Math.abs(scout.dir[1]) > 0.8) { var fl = Math.hypot(scout.dir[0], scout.dir[2]) || 1e-3, hx = fl > 0.02 ? scout.dir[0] / fl : 1, hz = fl > 0.02 ? scout.dir[2] / fl : 0; scout.dir = [hx * 0.6, scout.dir[1] > 0 ? 0.8 : -0.8, hz * 0.6]; }   // never straight up or down
    var room = fractalDist(cam.pos), v = S.glide * clamp(room / 3, 0.45, 2.2);
    cam.vel = vadd(cam.vel, vmul(vsub(vmul(scout.dir, v), cam.vel), 1 - Math.pow(0.1, dt)));
    cam.pos = vmad(cam.pos, cam.vel, dt); cells.forEach(function (cell) { cam.pos = keepOut(cell, cam.pos); }); fractalBump();
    if (performance.now() - lookHeld > 1500) { cam.yawOff *= Math.pow(0.3, dt); cam.pitchOff *= Math.pow(0.3, dt); }
    var look = vlen(cam.vel) > 0.2 ? vnorm(cam.vel) : scout.dir; scout.look = scout.look ? vnorm(vadd(scout.look, vmul(look, 1 - Math.pow(0.15, dt)))) : camDir();
    if (scout.yaw == null) scout.yaw = cam.yaw;
    var ty = Math.atan2(scout.look[0], -scout.look[2]) - scout.yaw; ty = Math.atan2(Math.sin(ty), Math.cos(ty)); scout.yaw += clamp(ty * Math.min(1, dt * 4), -1.3 * dt, 1.3 * dt);
    cam.yaw = scout.yaw + cam.yawOff; cam.pitch = clamp(Math.asin(clamp(scout.look[1], -1, 1)) + cam.pitchOff, -1.45, 1.45);
  }
  function fractalBump() {
    if (!fractalOn()) return;
    for (var i = 0; i < 6; i++) {
      var d = fractalDist(cam.pos), e = 0.15; if (d > 0.9) return;
      var g = [0, 1, 2].map(function (k) { var a = cam.pos.slice(), b = cam.pos.slice(); a[k] += e; b[k] -= e; return fractalDist(a) - fractalDist(b); });
      if (vlen(g) < 1e-6) g = vmul(cam.pos, -1);
      cam.pos = vmad(cam.pos, vnorm(g), 0.95 - d);
    }
  }

  /* ================= drawing ================= */
  var cw = 1, ch = 1, dpr = 1, coarsePtr = matchMedia('(pointer: coarse)').matches;
  var LIGHTMODES = {
    studio: { key: [1, 1, 1], amb: [1, 1, 1], pl: 0.45, glow: 1, env: 0 },
    night: { key: [0.32, 0.37, 0.56], amb: [0.26, 0.31, 0.5], pl: 2, glow: 1.4, env: 1 },
    day: { key: [1.2, 1.08, 0.95], amb: [0.85, 0.95, 1.15], pl: 0.2, glow: 0.9, env: 2 },
    water: { key: [0.75, 1.1, 1.08], amb: [0.45, 0.95, 1.1], pl: 0.7, glow: 1.15, env: 3 },
    space: { key: [1.15, 1.1, 1.05], amb: [0.3, 0.33, 0.55], pl: 1.1, glow: 1.3, env: 1 },
    fractal: { key: [0.95, 0.9, 0.95], amb: [0.75, 0.7, 1.05], pl: 1.1, glow: 1.2, env: 0 }
  };
  var WARM = [1, 0.86, 0.55], SUN = vnorm([0.45, 0.8, 0.35]);
  function lightMode() { return S.style === 'ink' ? 'studio' : fractalOn() && S.light === 'studio' ? 'fractal' : (LIGHTMODES[S.light] ? S.light : 'studio'); }
  // the eight glowing things nearest the camera (bulbs, gauges, pulses) become point lights
  function pickLights(LM, o) {   // o: the point positions are measured from
    var c = [];
    visCells.forEach(function (cell) {
      cell.lights.forEach(function (l) { c.push([vdist(l.p, cam.pos) / l.r, l.p, l.r, l.c]); });
      cell.flows.forEach(function (f) { var r = 5 + f.path.r * 9; (f.ps || []).forEach(function (q) { c.push([vdist(q.p, cam.pos) / r, q.p, r, f.col]); }); });
    });
    waves.forEach(function (w) { c.push([vdist(w.q.p, cam.pos) / 30, w.q.p, 14, [1.6, 1.2, 0.5]]); });
    if (S.rube && rube && rube.f) c.push([0, vadd(rube.f, [0, 2.6, 0]), 15, [1.5, 1.3, 1]]);   // a light that travels with the ball
    if (S.escher && esch) [[esch.d, 1.5, 2.4], [vadd(vmad(vmul(esch.d, 0.7), esch.r, -1), [0, 0.2, 0]), 1.8, 1.9]].forEach(function (q) { q[2] *= Math.min(1, 0.45 / LM.pl) * (LM.env === 1 ? 0.6 : 1); c.push([0, vmad(esch.C, vnorm(q[0]), esch.rad * q[1] * 1.6), esch.rad * 6, [q[2], q[2] * 0.95, q[2] * 0.86]]); });   // a fill light, so no side goes black
    c.sort(function (a, b) { return a[0] - b[0]; });
    var pl = new Float32Array(32), pc = new Float32Array(24);
    for (var i = 0; i < 8; i++) {
      var q = c[i];
      if (!q) { pl[i * 4] = 1e5; pl[i * 4 + 3] = 1e-3; continue; }
      pl.set(vsub(q[1], o || [0, 0, 0]).concat(q[2]), i * 4); pc.set(vmul(q[3], LM.pl), i * 3);
    }
    return { pl: pl, pc: pc };
  }
  // Far from the start, positions are too big for the graphics card to tell close surfaces apart, so everything is drawn relative to a point near the camera.
  var org = [0, 0, 0], M4 = new Float32Array(16);
  function m4(loc, m) { M4.set(m); M4[12] = m[12] - org[0]; M4[13] = m[13] - org[1]; M4[14] = m[14] - org[2]; gl.uniformMatrix4fv(loc, false, M4); }
  function view4(loc, m) { M4.set(m); gl.uniformMatrix4fv(loc, false, M4); }
  function drawScene(w, h, pxScale) {
    org = cam.pos.map(function (v) { return Math.round(v / 512) * 512; });
    var fov = viewFov(w / h) * Math.PI / 180, fd = camDir();
    var vp = mmul(perspective(fov, w / h, S.escher && S.mode !== 'fly' ? 4 : S.rube && S.mode !== 'fly' ? 0.15 : 0.05, S.escher ? 400 : W * 8), lookAt(vsub(cam.pos, org), vadd(vsub(cam.pos, org), fd), [0, 1, 0]));
    var paper = hex(S.paper), ink = hex(S.ink);
    var rt = vnorm(vcross(fd, [0, 1, 0])), upv = vcross(rt, fd);
    var solidOn = S.style !== 'ink', mode = lightMode(), LM = LIGHTMODES[mode];
    var back = !solidOn ? paper : mode === 'night' ? vadd(vmul(hex(S.backdrop), 0.22), [0.015, 0.022, 0.05]) : mode === 'day' ? [0.82, 0.88, 0.9] : mode === 'water' ? [0.02, 0.2, 0.26] : mode === 'space' ? [0.012, 0.014, 0.032] : mode === 'fractal' ? [0, 0.12, 0.25].map(function (o) { return 0.04 + 0.08 * (0.5 + 0.5 * Math.cos(6.2832 * (S.fhue + 0.5 + o))); }) : hex(S.backdrop);
    // ink: the light rides with the camera like an illustrator's; solid: one fixed sun so the machine stays put while you fly
    var LIGHT = !solidOn ? vnorm(vadd(vadd(vmul(rt, -0.5), vmul(upv, 0.75)), vmul(fd, -0.45)))
      : mode === 'day' ? SUN : vnorm(vmad(vnorm([-0.45, 0.8, 0.4]), vmad(vmul(rt, -0.5), fd, -0.6), 0.35));
    var pal = (PALETTES[S.metals] || PALETTES.brass).concat(EXTRA), matA = [], matB = [];
    pal.forEach(function (q) { var c = hex(q[0]); matA.push(c[0], c[1], c[2], q[1]); matB.push(q[2], q[3], q[4] || 0, q[5] || 0); });
    gl.viewport(0, 0, w, h);
    gl.clearColor(back[0], back[1], back[2], 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    for (var a0 = 1; a0 < 4; a0++) gl.disableVertexAttribArray(a0);
    if (solidOn && /day|water|space/.test(mode)) {   // sky, sea or stars behind everything
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.useProgram(PSKY.p); var su = PSKY.u;
      gl.uniform2f(su.uRes, w, h); gl.uniform3fv(su.uF, fd); gl.uniform3fv(su.uR, rt); gl.uniform3fv(su.uU, upv);
      gl.uniform1f(su.uT, Math.tan(fov / 2)); gl.uniform1f(su.uA, w / h); gl.uniform3fv(su.uSun, SUN);
      gl.uniform1f(su.uMode, mode === 'space' ? 2 : mode === 'water' ? 1 : 0); gl.uniform1f(su.uTime, animT); gl.uniform3fv(su.uBack, back);
      gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    if (fractalOn()) drawFractal(w, h, { fd: fd, rt: rt, up: upv, fov: fov, fogN: fogFar() * 0.35, fogF: fogFar() * 1.25, L: LIGHT, LM: LM, back: back, ink: ink, paper: paper, solid: solidOn, pl: pickLights(LM), live: w === cv.width && h === cv.height && !rec });
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    var fogF = fogFar(), fogN = fogF * 0.12, L8 = pickLights(LM, org), glow = vmul(WARM, LM.glow);
    function common(P, out) {
      gl.useProgram(P.p); var u = P.u;
      view4(u.uVP, vp); m4(u.uModel, IDENT);
      gl.uniform3fv(u.uCam, vsub(cam.pos, org)); gl.uniform1f(u.uOut, out);
      if (u.uPaper) gl.uniform3fv(u.uPaper, paper);
      gl.uniform3fv(u.uInk, ink);
      if (u.uL) gl.uniform3fv(u.uL, LIGHT);
      if (u.uHatch) gl.uniform1f(u.uHatch, 3.2 * S.fine);
      if (u.uTone) gl.uniform1f(u.uTone, S.hatch);
      gl.uniform1f(u.uFogN, fogN); gl.uniform1f(u.uFogF, fogF);
      if (u.uFogCol) gl.uniform3fv(u.uFogCol, back);
      if (u.uSolid) gl.uniform1f(u.uSolid, solidOn ? 1 : 0);
      if (u.uShine) gl.uniform1f(u.uShine, S.shine);
      if (u.uExpo) gl.uniform1f(u.uExpo, S.bright);
      if (u.uTime) gl.uniform1f(u.uTime, animT);
      if (u.uGlow) gl.uniform3fv(u.uGlow, glow);
      if (u.uEnv) gl.uniform1f(u.uEnv, LM.env);
      if (u.uGlass) gl.uniform1f(u.uGlass, 0);
      if (u.uKeyC) gl.uniform3fv(u.uKeyC, LM.key);
      if (u.uAmbC) gl.uniform3fv(u.uAmbC, LM.amb);
      if (u['uPL[0]']) gl.uniform4fv(u['uPL[0]'], L8.pl);
      if (u['uPC[0]']) gl.uniform3fv(u['uPC[0]'], L8.pc);
      if (u['uMatA[0]']) gl.uniform4fv(u['uMatA[0]'], matA);
      if (u['uMatB[0]']) gl.uniform4fv(u['uMatB[0]'], matB);
    }
    function eyeModel(e) { return new Float64Array([e.r, 0, 0, 0, 0, e.r, 0, 0, 0, 0, e.r, 0, e.c[0], e.c[1], e.c[2], 1]); }
    function draw(c) { bindMesh(c); gl.drawElements(gl.TRIANGLES, c.n, gl.UNSIGNED_SHORT, 0); }
    function drawWorld(P) {
      var um = P.u.uModel;
      visCells.forEach(function (cell) {
        m4(um, cell.model); cell.world.forEach(draw);
        cell.movers.forEach(function (m) { if (!m.mesh || m.hide) return; m4(um, m.mat || IDENT); m.mesh.forEach(draw); });
        cell.crawlers.forEach(function (c) { if (!c.mat) return; m4(um, c.mat); CRIT[c.kind].forEach(draw); });
        cell.swims.forEach(function (c) { if (!c.mat || vdist(c.pos, cam.pos) > fogF) return; m4(um, c.mat); CRIT[c.mesh].forEach(draw); });
      });
      MARBLES.forEach(function (sl) {
        var bound = false;
        visCells.forEach(function (cell) { cell.marbles.forEach(function (m) { (m.ps || []).forEach(function (q, k) {
          if (m.col[k] !== sl || vdist(q.p, cam.pos) > fogF) return; if (!bound) { bindMesh(marbleMesh[sl]); bound = true; }
          m4(um, frameM([m.r, 0, 0], [0, m.r, 0], [0, 0, m.r], q.p)); gl.drawElements(gl.TRIANGLES, marbleMesh[sl].n, gl.UNSIGNED_SHORT, 0);
        }); }); });
      });
      bindMesh(blobMesh);
      visCells.forEach(function (cell) {
        cell.flows.forEach(function (f) {
          if (P.u.uGlow) gl.uniform3fv(P.u.uGlow, vmul(f.col, LM.glow * 1.3));
          var r = f.path.r;
          (f.ps || []).forEach(function (q) {
            var N = perp(q.T), Bn = vcross(q.T, N), a = r * 2.4, b = r * f.big;
            m4(um, frameM(vmul(q.T, a), vmul(N, b), vmul(Bn, b), q.p));
            gl.drawElements(gl.TRIANGLES, blobMesh.n, gl.UNSIGNED_SHORT, 0);
          });
        });
      });
      waves.forEach(function (c) {   // chain reactions racing along the pipes
        if (P.u.uGlow) gl.uniform3fv(P.u.uGlow, [2.2, 1.7, 0.7]);
        var q = c.q, N = perp(q.T), Bn = vcross(q.T, N), a = Math.max(1.1, c.path.r * 3.4), b = Math.max(0.3, c.path.r * (c.path.cable ? 3 : 1.6));
        m4(um, frameM(vmul(q.T, a), vmul(N, b), vmul(Bn, b), q.p)); gl.drawElements(gl.TRIANGLES, blobMesh.n, gl.UNSIGNED_SHORT, 0);
      });
      if (P.u.uGlow) gl.uniform3fv(P.u.uGlow, glow);
      m4(um, IDENT);
    }
    common(PF, 0); drawWorld(PF);
    var allEyes = []; visCells.forEach(function (c) { allEyes = allEyes.concat(c.eyes); });
    if (allEyes.length) {
      common(PE, 0); gl.uniform3fv(PE.u.uIris, hex(S.iris)); gl.uniform3fv(PE.u.uVein, hex(S.veins));
      bindMesh(eyeMesh);
      allEyes.forEach(function (e) {
        m4(PE.u.uModel, eyeModel(e)); gl.uniform3fv(PE.u.uLook, e.look); gl.uniform1f(PE.u.uR, e.r); gl.uniform1f(PE.u.uSeed, e.seed);
        gl.uniform1f(PE.u.uBlink, e.lid || 0);
        gl.drawElements(gl.TRIANGLES, eyeMesh.n, gl.UNSIGNED_SHORT, 0);
      });
    }
    if (S.outline > 0 && S.style !== 'solid') {   // ink outlines: the inverted hull, pushed out by a fixed number of pixels
      common(PL, S.outline * pxScale * 2 * Math.tan(fov / 2) / h); drawWorld(PL);
      bindMesh(eyeMesh);
      allEyes.forEach(function (e) { m4(PL.u.uModel, eyeModel(e)); gl.drawElements(gl.TRIANGLES, eyeMesh.n, gl.UNSIGNED_SHORT, 0); });
    }
    if (visCells.some(function (c) { return c.glass.length; })) {   // clear tubes last, over what is inside them
      common(PF, 0); gl.uniform1f(PF.u.uGlass, 1); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      visCells.forEach(function (c) { m4(PF.u.uModel, c.model); c.glass.forEach(draw); });
      gl.depthMask(true); gl.disable(gl.BLEND);
    }
    drawParticles(vp, h, fov, fogF, solidOn, mode, ink);
    if (hover && !rec) drawHalo(vp, h, fov, solidOn, ink);
    if (S.grain > 0 || S.vignette > 0) {   // paper grain + vignette
      gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(PP.p); gl.uniform2f(PP.u.uRes, w, h); gl.uniform1f(PP.u.uGrain, S.grain); gl.uniform1f(PP.u.uVig, S.vignette); gl.uniform1f(PP.u.uPx, pxScale);
      for (var a = 1; a < 4; a++) gl.disableVertexAttribArray(a);
      gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }

  /* ================= steam and sparks ================= */
  var MAXP = 2000, ptData = new Float32Array(MAXP * 6), ptBuf = gl.createBuffer();
  function spawn(kind, p, d, n) {
    for (var i = 0; i < n && particles.length < MAXP; i++) {
      if (kind >= 20) particles.push({ k: 20 + ri(0, 5), p: p.slice(), v: vmul(vnorm(vadd(d, vmul(randDir(), 0.55))), rnd(9, 24)), t: 0, max: rnd(3, 6), sz: rnd(0.24, 0.42) });
      else if (kind >= 10) particles.push({ k: kind, p: p.slice(), v: vmul(randDir(), rnd(9, 13)), t: 0, max: rnd(1.1, 2), sz: rnd(0.32, 0.55) });
      else if (kind === 2) particles.push({ k: 2, p: vadd(p, vmul(randDir(), 0.2)), v: vadd(vmul(d, rnd(0.5, 1.4)), vmul(randDir(), 0.4)), t: 0, max: rnd(2.5, 5), sz: rnd(0.12, 0.42) });
      else if (kind === 0) particles.push({ k: 0, p: vadd(p, vmul(randDir(), 0.15)), v: vadd(vmul(d, rnd(1.2, 2.6)), vmul(randDir(), 0.35)), t: 0, max: rnd(1.8, 3.4), sz: rnd(0.35, 0.6) });
      else particles.push({ k: 1, p: p.slice(), v: vmul(vnorm(vadd(d, vmul(randDir(), 0.9))), rnd(3, 9)), t: 0, max: rnd(0.35, 0.9), sz: rnd(0.1, 0.16) });
    }
  }
  function updateParticles(dt) {
    var far = fogFar();
    visCells.forEach(function (cell) {
      cell.emitters.forEach(function (e) {
        if (vdist(e.p, cam.pos) > far) return;
        if (e.rate) { e.acc += e.rate * dt * S.steam; while (e.acc >= 1) { e.acc -= 1; spawn(e.k, e.p, e.d, 1); } }
        if (e.puff && Math.random() < dt * 0.25 * S.steam) spawn(e.k, e.p, e.d, 14);
      });
      cell.plugs.forEach(function (q) { if (Math.random() < dt * 0.06 * S.sparks && vdist(q.p, cam.pos) < far * 0.7) spawn(1, q.p, q.d, 16); });
    });
    for (var i = particles.length - 1; i >= 0; i--) {
      var q = particles[i]; q.t += dt;
      if (q.t > q.max) { particles[i] = particles[particles.length - 1]; particles.pop(); continue; }
      if (q.k >= 20) { q.v[1] -= 6 * dt; q.v = vmul(q.v, Math.pow(0.16, dt)); q.p[0] += Math.sin(q.t * 4 + q.max * 9) * dt * 0.9; q.p[2] += Math.cos(q.t * 3 + q.max * 7) * dt * 0.7; }
      else if (q.k >= 10) { q.v[1] -= 3.5 * dt; q.v = vmul(q.v, Math.pow(0.3, dt)); }
      else if (q.k === 2) { q.v[1] += 2.4 * dt; q.v = vmul(q.v, Math.pow(0.4, dt)); q.p[0] += Math.sin(q.t * 5 + q.max * 9) * dt * 0.5; }
      else if (q.k === 0) { q.v[1] += 1.1 * dt; q.v = vmul(q.v, Math.pow(0.55, dt)); }
      else { q.v[1] -= 12 * dt; q.v = vmul(q.v, Math.pow(0.7, dt)); }
      q.p = vmad(q.p, q.v, dt);
    }
  }
  function drawParticles(vp, h, fov, fogF, solidOn, mode, ink) {
    if (!particles.length) return;
    for (var i = 0; i < particles.length; i++) {
      var q = particles[i], f = q.t / q.max, o = i * 6;
      ptData[o] = q.p[0] - org[0]; ptData[o + 1] = q.p[1] - org[1]; ptData[o + 2] = q.p[2] - org[2];
      if (q.k >= 20) { ptData[o + 3] = q.sz * (0.45 + 0.55 * Math.abs(Math.sin(q.t * 7 + q.max * 9))); ptData[o + 4] = Math.min(1, (1 - f) * 4); }
      else if (q.k >= 10) { ptData[o + 3] = q.sz * (1 - f * 0.5); ptData[o + 4] = Math.min(1, (1 - f) * 1.6); }
      else if (q.k === 2) { ptData[o + 3] = q.sz * (0.8 + f * 0.5); ptData[o + 4] = Math.min(1, (1 - f) * 8) * 0.7; }
      else if (q.k === 0) { ptData[o + 3] = q.sz * (1 + f * 3.5); ptData[o + 4] = 0.42 * Math.sin(Math.PI * Math.min(1, f * 1.4)) * (1 - f); }
      else { ptData[o + 3] = q.sz * (1 - f * 0.5); ptData[o + 4] = 1 - f; }
      ptData[o + 5] = q.k;
    }
    gl.useProgram(PT.p); var u = PT.u;
    view4(u.uVP, vp); gl.uniform1f(u.uPx, h / (2 * Math.tan(fov / 2))); gl.uniform3fv(u.uCam, vsub(cam.pos, org)); gl.uniform1f(u.uFogF, fogF);
    gl.uniform3fv(u.uSteam, !solidOn ? ink : mode === 'night' ? [0.45, 0.5, 0.62] : [0.92, 0.92, 0.9]);
    gl.uniform3fv(u.uSpark, solidOn ? [1, 0.68, 0.28] : ink); gl.uniform1f(u.uAdd, solidOn ? 1 : 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, ptBuf); gl.bufferData(gl.ARRAY_BUFFER, ptData.subarray(0, particles.length * 6), gl.DYNAMIC_DRAW);
    for (var a = 2; a < 4; a++) gl.disableVertexAttribArray(a);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
    gl.drawArrays(gl.POINTS, 0, particles.length);
    gl.depthMask(true); gl.disable(gl.BLEND);
  }

  var haloBuf = gl.createBuffer();
  function drawHalo(vp, h, fov, solidOn, ink) {
    var c = hover.eye ? hover.eye.c : hover.crawler ? hover.crawler.pos : hover.dev.c;
    var r = hover.eye ? hover.eye.r * 1.6 : hover.crawler ? 1.6 : hover.dev.r * 1.25;
    var pulse = 0.5 + 0.5 * Math.sin(performance.now() / 180);
    gl.useProgram(PT.p); var u = PT.u;
    view4(u.uVP, vp); gl.uniform1f(u.uPx, h / (2 * Math.tan(fov / 2))); gl.uniform3fv(u.uCam, vsub(cam.pos, org)); gl.uniform1f(u.uFogF, 1e6);
    gl.uniform3fv(u.uSteam, solidOn ? [1, 0.82, 0.4] : ink);
    gl.bindBuffer(gl.ARRAY_BUFFER, haloBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([c[0] - org[0], c[1] - org[1], c[2] - org[2], r * 2.6, (solidOn ? 0.35 : 0.22) + 0.15 * pulse, 0]), gl.DYNAMIC_DRAW);
    for (var a = 2; a < 4; a++) gl.disableVertexAttribArray(a);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND);
    if (solidOn) gl.blendFunc(gl.ONE, gl.ONE); else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(gl.POINTS, 0, 1);
    gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST);
  }

  /* ================= sound: everything is synthesised, nothing to download ================= */
  var AC = null, master, noiseBuf, whirG, humG, amb = { tick: 0, tock: 0 };
  var rollG = null;
  function audioOn() {
    if (AC) { if (AC.state === 'suspended' && S.sound) AC.resume(); return; }
    if (!S.sound) return;
    try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { AC = null; return; }
    master = AC.createGain(); master.gain.value = 0; master.connect(AC.destination);
    noiseBuf = AC.createBuffer(1, AC.sampleRate * 2, AC.sampleRate);
    var nd = noiseBuf.getChannelData(0); for (var i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    var ns = AC.createBufferSource(); ns.buffer = noiseBuf; ns.loop = true;
    var bp = AC.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 700; bp.Q.value = 1.5;
    whirG = AC.createGain(); whirG.gain.value = 0; ns.connect(bp); bp.connect(whirG); whirG.connect(master);
    var rl = AC.createBiquadFilter(); rl.type = 'lowpass'; rl.frequency.value = 260; rollG = AC.createGain(); rollG.gain.value = 0; ns.connect(rl); rl.connect(rollG); rollG.connect(master); ns.start();
    var o1 = AC.createOscillator(), o2 = AC.createOscillator(); o1.frequency.value = 55; o2.type = 'triangle'; o2.frequency.value = 110.4;
    humG = AC.createGain(); humG.gain.value = 0; o1.connect(humG); o2.connect(humG); humG.connect(master); o1.start(); o2.start();
  }
  function envG(g, t0, d, peak) { g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t0 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.01 + d); }
  function tone(type, f0, f1, d, peak, t0) {
    var o = AC.createOscillator(), g = AC.createGain(); o.type = type; o.frequency.setValueAtTime(f0, t0);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t0 + d);
    envG(g, t0, d, peak); o.connect(g); g.connect(master); o.start(t0); o.stop(t0 + d + 0.05);
  }
  function hiss(d, freq, q, peak, t0, type) {
    var src = AC.createBufferSource(), f = AC.createBiquadFilter(), g = AC.createGain(); src.buffer = noiseBuf;
    f.type = type || 'bandpass'; f.frequency.value = freq; f.Q.value = q; envG(g, t0, d, peak);
    src.connect(f); f.connect(g); g.connect(master); src.start(t0, Math.random() * 1.5); src.stop(t0 + d + 0.05);
  }
  var SFX = {
    squeak: function (v, t) { tone('square', 1400, 2300, 0.12, 0.1 * v, t); tone('square', 2100, 1300, 0.15, 0.08 * v, t + 0.13); },
    whistle: function (v, t) { tone('sine', 1800, 2150, 1.3, 0.16 * v, t); hiss(1.1, 3000, 2, 0.05 * v, t); },
    clink: function (v, t) { [2600, 3900, 5200].forEach(function (f, i) { tone('sine', f, f, 0.5 - i * 0.1, 0.07 * v, t); }); },
    ding: function (v, t) { [520, 1300, 1784, 2470].forEach(function (f, i) { tone('sine', f, f * 0.998, 2.5 - i * 0.5, [0.2, 0.1, 0.07, 0.04][i] * v, t); }); },
    whir: function (v, t) { tone('sawtooth', 90, 420, 0.9, 0.05 * v, t); hiss(0.9, 900, 1, 0.12 * v, t); },
    honk: function (v, t) { tone('sawtooth', 330, 300, 0.32, 0.12 * v, t); tone('square', 333, 302, 0.32, 0.05 * v, t); },
    boing: function (v, t) { tone('sine', 520, 140, 0.55, 0.22 * v, t); tone('triangle', 260, 90, 0.5, 0.1 * v, t); },
    zap: function (v, t) { hiss(0.25, 4000, 0.8, 0.15 * v, t, 'highpass'); tone('sawtooth', 1200, 200, 0.2, 0.05 * v, t); },
    sizzle: function (v, t) { hiss(1.2, 6000, 0.5, 0.12 * v, t, 'highpass'); },
    cuckoo: function (v, t) { tone('sine', 740, 740, 0.22, 0.2 * v, t); tone('sine', 587, 587, 0.35, 0.2 * v, t + 0.28); },
    tick: function (v, t) { hiss(0.03, 3000, 3, 0.25 * v, t); },
    tock: function (v, t) { hiss(0.05, 1400, 4, 0.35 * v, t); },
    rustle: function (v, t) { hiss(0.6, 2500, 0.7, 0.12 * v, t); },
    chirp: function (v, t) { for (var i = 0; i < 3; i++) tone('sine', 2800, 4300, 0.07, 0.09 * v, t + i * 0.1); },
    drip: function (v, t) { tone('sine', 900, 1900, 0.08, 0.15 * v, t); },
    pop: function (v, t) { tone('sine', 500, 900, 0.07, 0.15 * v, t); },
    clunk: function (v, t) { hiss(0.15, 300, 1, 0.3 * v, t, 'lowpass'); tone('square', 120, 70, 0.12, 0.07 * v, t); },
    chime: function (v, t) { [1047, 1319, 1568, 2093].forEach(function (f, i) { tone('sine', f, f, 1.1, 0.09 * v, t + i * 0.07); }); },
    warble: function (v, t) { for (var i = 0; i < 5; i++) tone('sine', i % 2 ? 1100 : 600, i % 2 ? 600 : 1100, 0.14, 0.12 * v, t + i * 0.13); },
    whoosh: function (v, t) { hiss(1.1, 500, 0.7, 0.35 * v, t); tone('sawtooth', 60, 180, 0.8, 0.05 * v, t); },
    blub: function (v, t) { for (var i = 0; i < 4; i++) tone('sine', 220 + i * 60, 520 + i * 90, 0.1, 0.16 * v, t + i * 0.12); },
    jingle: function (v, t) { [784, 988, 1175, 988, 1175, 1568].forEach(function (f, i) { tone('triangle', f, f, 0.28, 0.1 * v, t + i * 0.15); }); },
    plink: function (v, t) { var f = 1500 + Math.random() * 900; tone('sine', f, f * 0.98, 0.18, 0.1 * v, t); },
    choo: function (v, t) { [0, 0.28].forEach(function (d) { tone('square', 466, 460, 0.2, 0.04 * v, t + d); tone('square', 587, 580, 0.2, 0.04 * v, t + d); hiss(0.2, 1500, 1, 0.08 * v, t + d); }); },
    beep: function (v, t) { [0, 0.16, 0.32].forEach(function (d, i) { tone('sine', i === 1 ? 1320 : 990, i === 1 ? 1320 : 990, 0.09, 0.13 * v, t + d); }); },
    chatter: function (v, t) { for (var i = 0; i < 8; i++) hiss(0.03, 2200, 4, 0.35 * v, t + i * 0.08); },
    note: function (v, t, f) { tone('sine', f, f, 0.9, 0.2 * v, t); tone('sine', f * 4, f * 4, 0.25, 0.05 * v, t); hiss(0.03, 2500, 2, 0.12 * v, t); },
    fanfare: function (v, t) { [[523, 0], [523, 0.16], [523, 0.32], [698, 0.48], [880, 0.8], [698, 1.0], [1047, 1.2]].forEach(function (q, i) { var d = i === 6 ? 1.6 : i > 2 ? 0.3 : 0.15; [1, 1.26, 1.5].forEach(function (m) { tone('sawtooth', q[0] * m, q[0] * m, d, 0.045 * v, t + q[1]); tone('triangle', q[0] * m, q[0] * m, d, 0.06 * v, t + q[1]); }); }); },
    clap: function (v, t) { for (var i = 0; i < 70; i++) hiss(0.03, 1100 + Math.random() * 1400, 1.5, (0.05 + Math.random() * 0.14) * v, t + Math.pow(Math.random(), 1.2) * 3.6); },
    firework: function (v, t) { hiss(0.9, 240, 0.6, 0.45 * v, t, 'lowpass'); for (var i = 0; i < 9; i++) hiss(0.03, 4500, 2, 0.12 * v, t + 0.25 + Math.random() * 0.8); },
    knock: function (v, t, f) { f = f || 480; tone('sine', f, f * 0.8, 0.08, 0.2 * v, t); hiss(0.04, 1800, 3, 0.25 * v, t); },
    boom: function (v, t) { hiss(1.3, 160, 0.6, 0.9 * v, t, 'lowpass'); tone('sine', 110, 34, 0.7, 0.4 * v, t); hiss(0.2, 1500, 0.7, 0.25 * v, t); },
    bang: function (v, t) { hiss(0.16, 1600, 0.6, 0.6 * v, t); tone('square', 320, 80, 0.08, 0.1 * v, t); },
    drum: function (v, t) { tone('sine', 210, 80, 0.32, 0.35 * v, t); hiss(0.08, 700, 1, 0.18 * v, t); },
    click: function (v, t) { hiss(0.03, 3200, 3, 0.3 * v, t); tone('square', 900, 600, 0.03, 0.05 * v, t + 0.05); },
    snap: function (v, t) { hiss(0.05, 2600, 1.2, 0.6 * v, t); tone('triangle', 700, 240, 0.12, 0.12 * v, t); },
    punch: function (v, t) { tone('sine', 170, 60, 0.18, 0.4 * v, t); hiss(0.07, 900, 1, 0.35 * v, t); tone('sine', 420, 180, 0.4, 0.08 * v, t + 0.03); },
    chug: function (v, t) { hiss(0.12, 700, 0.8, 0.3 * v, t); },
    blip: function (v, t, f) { tone('sine', f || 900, f || 900, 0.12, 0.16 * v, t); },
    buzz: function (v, t) { tone('sawtooth', 160, 150, 0.4, 0.05 * v, t); }
  };
  function play(n, v, f) { if (!AC || !S.sound || AC.state !== 'running' || !SFX[n]) return; SFX[n](v == null ? 1 : v, AC.currentTime + 0.01, f); }
  function prox(d) { return 1 / (1 + (d / 9) * (d / 9)); }
  function updateSound(dt) {
    if (!AC) return;
    var now = AC.currentTime; master.gain.setTargetAtTime(S.sound ? S.volume : 0, now, 0.1);
    if (rollG) rollG.gain.setTargetAtTime(S.rube && rube && !rube.ready && rube.f && S.sound ? Math.min(0.5, rube.speed * 0.05) * prox(vdist(rube.f, cam.pos) * 0.5) : 0, now, 0.08);
    if (!S.sound) return;
    var whir = 0, tk = 1e9, tc = 1e9, bell = 1e9, kettle = 1e9, bird = 1e9;
    visCells.forEach(function (cell) {
      cell.devs.forEach(function (d) {
        var k = d.kind, dd = vdist(d.c, cam.pos); if (dd > 45) return;
        if (k === 'propeller' || k === 'whisk' || k === 'gear') whir += prox(dd);
        if (k === 'knob' || k === 'gear' || k === 'hourglass') tk = Math.min(tk, dd);
        if (k === 'clock' || k === 'pendulum') tc = Math.min(tc, dd);
        if (k === 'bell') bell = Math.min(bell, dd);
        if (k === 'kettle') kettle = Math.min(kettle, dd);
        if (k === 'bird') bird = Math.min(bird, dd);
      });
    });
    var m = Math.min(1.5, S.motion);
    whirG.gain.setTargetAtTime(Math.min(0.3, whir * 0.22 * m), now, 0.25);
    humG.gain.setTargetAtTime(0.02 * m, now, 0.5);
    amb.tick -= dt * S.motion; if (amb.tick < 0) { amb.tick = 0.33; if (tk < 45) play('tick', prox(tk) * 0.8); }
    amb.tock -= dt * S.motion; if (amb.tock < 0) { amb.tock = 1; if (tc < 45) play('tock', prox(tc)); }
    if (bell < 35 && Math.random() < dt * 0.05) play('ding', prox(bell) * 0.7);
    if (kettle < 30 && Math.random() < dt * 0.025) play('whistle', prox(kettle) * 0.7);
    if (bird < 35 && Math.random() < dt * 0.2) play('chirp', prox(bird));
  }

  /* ================= poking things ================= */
  var REACT = {
    duck: { snd: 'squeak', spin: 1 }, kettle: { snd: 'whistle', steam: 40 }, cup: { snd: 'clink', steam: 15 }, bell: { snd: 'ding' },
    gear: { snd: 'whir' }, propeller: { snd: 'whir' }, hourglass: { snd: 'whir' }, whisk: { snd: 'whir' }, horn: { snd: 'honk' },
    nose: { snd: 'honk' }, spring: { snd: 'boing' }, plunger: { snd: 'boing' }, toadstool: { snd: 'boing' }, toaster: { snd: 'boing' },
    bulb: { snd: 'zap', sparks: 30 }, minibulb: { snd: 'zap', sparks: 14 }, pan: { snd: 'sizzle', steam: 25 }, plates: { snd: 'clink' },
    clock: { snd: 'cuckoo' }, pendulum: { snd: 'tock' }, plant: { snd: 'rustle' }, flower: { snd: 'rustle' }, cactus: { snd: 'squeak' },
    can: { snd: 'drip' }, bird: { snd: 'chirp' }, eye: { snd: 'pop' }, knob: { snd: 'tick' }, valve: { snd: 'sizzle', steam: 30 },
    knot: { snd: 'whir', spin: 1 }, rings: { snd: 'chime', spin: 1 }, crystals: { snd: 'chime', sparks: 16 }, helix: { snd: 'whir', spin: 1 },
    ufo: { snd: 'warble', spin: 1 }, rocket: { snd: 'whoosh', steam: 40 }, octopus: { snd: 'blub' }, snail: { snd: 'squeak' },
    carousel: { snd: 'jingle', spin: 1 }, umbrella: { snd: 'rustle', spin: 1 }, teeth: { snd: 'chatter' }, jack: { snd: 'boing' },
    balloon: { snd: 'whoosh' }, diver: { snd: 'blub', steam: 25 },
    sponge: { snd: 'chime', spin: 1 }, pyramid: { snd: 'warble', spin: 1 }, flake: { snd: 'jingle', spin: 1 }, fractree: { snd: 'jingle' }, hilbert: { snd: 'warble' }, koch: { snd: 'chime', spin: 1 },
    walker: { snd: 'boing' }, tilefish: { snd: 'blub' }, ladybug: { snd: 'squeak' }, beetle: { snd: 'squeak' },
    romanesco: { snd: 'boing', spin: 1 }, ducks: { snd: 'squeak' }, marble: { snd: 'jingle' }, clam: { snd: 'blub' }, coral: { snd: 'blub', steam: 18 }, anchor: { snd: 'clunk' }, jelly: { snd: 'warble' }, sub: { snd: 'blub', steam: 25 },
    blocks: { snd: 'clunk' }, top: { snd: 'whir', spin: 1 }, stacker: { snd: 'boing' }, train: { snd: 'choo', steam: 20 }, teddy: { snd: 'squeak' },
    planet: { snd: 'chime', spin: 1 }, satellite: { snd: 'beep', spin: 1 }, dish: { snd: 'beep', spin: 1 }, astro: { snd: 'beep' },
    _: { snd: 'clunk', sparks: 18 }
  };
  function blink(e) { e.blinkAt = performance.now(); }
  var NAMES = { pull: 'String', push: 'Ball', spindle: 'Turned spindle', star: 'Starburst', box: 'Block', tassel: 'Tassel', valve: 'Tap', cone: 'Cone', eye: 'Eye',
    kettle: 'Teapot', horn: 'Gramophone horn', duck: 'Rubber duck', gear: 'Gear', propeller: 'Propeller', bulb: 'Light bulb', plunger: 'Plunger',
    spring: 'Spring', bell: 'Bell', nose: 'Funny face', hourglass: 'Hourglass', cup: 'Teacup', toaster: 'Toaster', whisk: 'Whisk', pan: 'Frying pan',
    plates: 'Plates', clock: 'Clock', pendulum: 'Pendulum', plant: 'Potted plant', cactus: 'Cactus', flower: 'Flower', can: 'Watering can',
    toadstool: 'Toadstool', bird: 'Bird', bolts: 'Bracket', knob: 'Knob', puffball: 'Puffball', minibulb: 'Little bulb',
    knot: 'Knot', rings: 'Spinning rings', crystals: 'Crystals', helix: 'Double helix', ufo: 'Flying saucer', rocket: 'Rocket', octopus: 'Octopus',
    snail: 'Snail', carousel: 'Merry-go-round', umbrella: 'Umbrella', teeth: 'Chattering teeth', jack: 'Jack-in-the-box', balloon: 'Hot-air balloon', diver: 'Diving helmet',
    sponge: 'Menger sponge', pyramid: 'Sierpinski pyramid', flake: 'Sphereflake', fractree: 'Fractal tree', hilbert: 'Hilbert pipe', koch: 'Koch snowflakes', romanesco: 'Romanesco', ducks: 'Ducks on ducks',
    marble: 'Marble run', clam: 'Giant clam', coral: 'Coral', anchor: 'Anchor', jelly: 'Jellyfish', sub: 'Submarine', blocks: 'Toy blocks', top: 'Humming top', stacker: 'Stacking rings',
    train: 'Toy train', teddy: 'Teddy bear', planet: 'Planet', satellite: 'Satellite', dish: 'Radar dish', astro: 'Astronaut', fish: 'Fish', plane: 'Toy plane', probe: 'Space probe',
    beetle: 'Beetle', ladybug: 'Ladybird', robot: 'Wind-up robot', walker: 'Walker', tilefish: 'Fish' };
  function hitName(h) { return h.eye ? 'Eye' : h.crawler ? NAMES[h.crawler.kind] : NAMES[h.dev.kind] || 'Machine part'; }
  // what is under a point of the view: the nearest pokeable thing along the ray, or null
  function pickAt(px, py) {
    var t = Math.tan(viewFov(cw / ch) * Math.PI / 360), x = px / cw * 2 - 1, y = 1 - py / ch * 2;
    var fd = camDir(), rt = vnorm(vcross(fd, [0, 1, 0])), up = vcross(rt, fd);
    var d = vnorm(vadd(fd, vadd(vmul(rt, x * t * cw / ch), vmul(up, y * t)))), best = null, bt = 90;
    function test(c, r, hit) {
      var oc = vsub(c, cam.pos), b = vdot(oc, d); if (b < 0) return;
      var q = vdot(oc, oc) - b * b; if (q > r * r) return;
      var th = b - Math.sqrt(r * r - q); if (th < bt) { bt = th; best = hit; }
    }
    visCells.forEach(function (cell) {
      var rid = ride && S.mode === 'ride' ? ride.o : null;
      cell.devs.forEach(function (dv) { if ((dv.kind === 'pull' || dv.kind === 'push') && !(rube && rube.ready)) return; test(dv.c, dv.r, { dev: dv, cell: cell }); });
      cell.eyes.forEach(function (e) { test(e.c, e.r * 1.1, { eye: e, cell: cell }); });
      cell.crawlers.concat(cell.swims).forEach(function (c) { if (c.pos && c !== rid) test(c.pos, 1.2, { crawler: c }); });
    });
    return best;
  }
  function poke(px, py) {
    if (!S.poke) return false;
    var best = pickAt(px, py);
    if (!best) return false;
    if (best.dev && (best.dev.kind === 'pull' || best.dev.kind === 'push')) return rubeFire(best.dev.kind);
    if (best.eye) { blink(best.eye); play('pop'); if (best.eye.dev) startChain(best.cell, best.eye.dev.id, S.chain, {}); return true; }
    if (best.crawler && best.crawler.mesh) { best.crawler.boost = 1; best.crawler.spinV = best.crawler.kind === 'fish' ? 0 : 14; play(best.crawler.kind === 'fish' ? 'blub' : best.crawler.kind === 'plane' ? 'whir' : 'warble', 0.8); return true; }
    if (best.crawler) { var cr = best.crawler; cr.v = -cr.v; cr.spinV = 14; cr.boost = 1; play(cr.kind === 'robot' ? 'buzz' : 'squeak', 0.8); return true; }
    react(best.dev, 1); startChain(best.cell, best.dev.id, S.chain, {});
    return true;
  }
  function react(dv, vol) {
    var R0 = REACT[dv.kind] || REACT._, wet = dv.wet ? 2 : 0;
    if (dv.run) dv.run.boost = 1;
    dv.movers.forEach(function (m) { m.boost = 1; if (R0.spin) m.spinV = 16; });
    (dv.eyes || []).forEach(blink);
    if (R0.steam) spawn(wet, vmad(dv.c, [0, 1, 0], dv.r * 0.4), [0, 1, 0], R0.steam);
    if (R0.sparks || (!dv.movers.length && !R0.steam && !(dv.eyes || []).length)) spawn(1, dv.c, [0, 1, 0], R0.sparks || 14);
    play(R0.snd, vol);
  }

  function updateEyes(dt) {
    var k = 1 - Math.pow(0.02, dt), now = performance.now();
    visCells.forEach(function (cell) {
      cell.eyes.forEach(function (e) {
        var tgt = cell.rube && rube && rube.f ? vnorm(vsub(rube.f, e.c)) : S.follow ? vnorm(vsub(cam.pos, e.c)) : vnorm(vmad(e.rest, [Math.sin(now / 1700 + e.seed), 0, Math.cos(now / 2300 + e.seed)], 0.4));
        e.look = vnorm(vadd(e.look, vmul(vsub(tgt, e.look), k)));
        if (!e.nextBlink) e.nextBlink = now + rnd(1000, 7000);
        if (now > e.nextBlink) { e.blinkAt = now; e.nextBlink = now + Math.random() * 6000 + 2500; }
        var bt = (now - (e.blinkAt || -1e9)) / 240; e.lid = bt >= 0 && bt < 1 ? 1 - Math.abs(bt * 2 - 1) : 0;
      });
    });
  }

  /* ================= loop ================= */
  var needGen = true, last = performance.now(), animT = 0;
  // rotation about an axis through c (Rodrigues), as a column-major matrix
  function rotAbout(c, ax, a) {
    var x = ax[0], y = ax[1], z = ax[2], co = Math.cos(a), s = Math.sin(a), t = 1 - co, m = new Float64Array(16);
    m[0] = t * x * x + co; m[1] = t * x * y + s * z; m[2] = t * x * z - s * y;
    m[4] = t * x * y - s * z; m[5] = t * y * y + co; m[6] = t * y * z + s * x;
    m[8] = t * x * z + s * y; m[9] = t * y * z - s * x; m[10] = t * z * z + co;
    m[12] = c[0] - (m[0] * c[0] + m[4] * c[1] + m[8] * c[2]);
    m[13] = c[1] - (m[1] * c[0] + m[5] * c[1] + m[9] * c[2]);
    m[14] = c[2] - (m[2] * c[0] + m[6] * c[1] + m[10] * c[2]); m[15] = 1;
    return m;
  }
  function shift(v) { var m = new Float64Array(IDENT); m[12] = v[0]; m[13] = v[1]; m[14] = v[2]; return m; }
  function moverMatrix(m) {
    var t = m.t, boost = 1 + 1.5 * m.boost, mv = null, f;
    switch (m.type) {
      case 'spin': return rotAbout(m.c, m.axis, t * m.speed + m.ph);
      case 'swing': return rotAbout(m.c, m.axis, m.amp * boost * Math.sin(t * m.freq + m.ph));
      case 'peck': return rotAbout(m.c, m.axis, m.amp * Math.pow(Math.max(0, Math.sin(t * m.freq + m.ph)), 12) + 0.5 * m.boost * Math.sin(t * 20));
      case 'bob': mv = vmul(m.axis, m.amp * boost * Math.sin(t * m.freq + m.ph)); break;
      case 'bounce': mv = vmul(m.axis, m.amp * boost * Math.abs(Math.sin(t * m.freq + m.ph))); break;
      case 'pop': f = (t * m.freq + m.ph) % 1; mv = vmul(m.axis, f < 0.25 ? m.amp * Math.sin(Math.PI * f / 0.25) : 0); break;
      case 'drip': f = (t * m.freq + m.ph) % 1; return shift(vmul(m.axis, m.dist * f * f));
    }
    if (!mv) return new Float64Array(IDENT);
    var r = m.spinA && m.c ? rotAbout(m.c, m.axis, m.spinA) : new Float64Array(IDENT);
    r[12] += mv[0]; r[13] += mv[1]; r[14] += mv[2]; return r;
  }
  function updateMachine(dt) {
    var mo = S.motion, up = [0, 1, 0];
    visCells.forEach(function (cell) {
      var off = cell.off;
      cell.movers.forEach(function (m) {
        m.boost *= Math.pow(0.3, dt); m.t += dt * mo * (1 + 5 * m.boost);
        m.spinA += m.spinV * dt; m.spinV *= Math.pow(0.15, dt);
        if (cell.rube) { m.mat = mmul(cell.fr, m.type === 'fn' ? m.fn(cell.t) : moverMatrix(m)); return; }
        if (cell.esch) { m.mat = m.fn(esch.t); return; }
        var mat = moverMatrix(m);
        mat[12] += off[0]; mat[14] += off[2]; m.mat = mat;
      });
      cell.flows.forEach(function (f) {
        f.ps = f.s.map(function (s, k) { var ns = (((s + f.v * dt * mo) % f.L) + f.L) % f.L; f.s[k] = ns; return pathAt(f.path, ns); });
      });
      cell.crawlers.forEach(function (c) {
        c.boost *= Math.pow(0.3, dt); c.spinV = (c.spinV || 0) * Math.pow(0.15, dt); c.spin += (c.spinV || 0) * dt;
        c.s += c.v * dt * mo * (1 + 2.5 * c.boost); c.ph += dt * mo * (1 + 2 * c.boost);
        if (c.s < 0.6) { c.s = 0.6; c.v = Math.abs(c.v); } if (c.s > c.L - 0.6) { c.s = c.L - 0.6; c.v = -Math.abs(c.v); }
        var q = pathAt(c.path, c.s), T = c.v < 0 ? vmul(q.T, -1) : q.T, n = vsub(up, vmul(T, vdot(T, up)));
        n = vlen(n) < 0.2 ? perp(T) : vnorm(n);
        var X = vcross(n, T), a = c.spin + (c.kind === 'robot' ? 0.12 * Math.sin(c.ph * 9) : 0.08 * Math.sin(c.ph * 14));
        var Tz = vadd(vmul(T, Math.cos(a)), vmul(X, Math.sin(a))), Xz = vcross(n, Tz), sc = c.kind === 'robot' ? 1.25 : 1.4;
        c.pos = vmad(q.p, n, c.path.r + (c.kind === 'robot' ? 0.02 + 0.04 * Math.abs(Math.sin(c.ph * 9)) : 0));
        c.mat = frameM(vmul(Xz, sc), vmul(n, sc), vmul(Tz, sc), c.pos); c.n = n; c.T = T;
      });
      cell.marbles.forEach(function (m) {
        m.boost *= Math.pow(0.4, dt);
        m.ps = m.s.map(function (t, k) {
          var nt = t + dt * mo * (1 + 2 * m.boost);
          m.clinks.forEach(function (c) { if (t < c && nt >= c) { var q = pathAt(m.path, c).p, d = vdist(q, cam.pos); if (d < 30) play('plink', prox(d)); } });
          m.s[k] = nt % m.L; return pathAt(m.path, m.s[k]);
        });
      });
      cell.swims.forEach(function (c) {
        c.boost *= Math.pow(0.35, dt); c.spinV = (c.spinV || 0) * Math.pow(0.15, dt); c.spin += c.spinV * dt; var g = dt * mo * (1 + 5 * c.boost); c.a += c.v * g; c.ph += g;
        function at1(a) { return [c.c[0] + Math.cos(a) * c.R, c.c[1] + Math.sin(a * 2) * c.y, c.c[2] + Math.sin(a) * c.R * 0.75]; }
        var q = at1(c.a), T = vnorm(vsub(at1(c.a + 0.02 * (c.v > 0 ? 1 : -1)), q)), X = vnorm(vcross(up, T)), n = vcross(T, X);
        var w = c.kind === 'fish' ? 0.35 * Math.sin(c.ph * 9) : 0, Tz = vadd(vmul(T, Math.cos(w)), vmul(X, Math.sin(w))), Xz = vcross(n, Tz), rl = c.spin + (c.kind === 'plane' ? (c.v > 0 ? 0.4 : -0.4) : 0);
        var X2 = vadd(vmul(Xz, Math.cos(rl)), vmul(n, Math.sin(rl))), n2 = vcross(Tz, X2), sc = c.sc * (c.kind === 'fish' ? 1 : 1.3);
        c.pos = q; c.n = n; c.T = T; c.mat = frameM(vmul(X2, sc), vmul(n2, sc), vmul(Tz, sc), q);
      });
    });
  }
  /* ---------- chain reactions: a poke races down the pipes and sets off whatever is at the other end ---------- */
  var waves = [], WSPEED = 26;
  function startChain(cell, id, hop, seen) {
    if (hop <= 0 || !cell || !(id >= 0)) return; seen[id] = 1;
    var out = cell.paths.filter(function (q) { return q.a >= 0 && q.b >= 0 && ((q.a === id && !seen[q.b]) || (q.b === id && !seen[q.a])); });
    for (var i = out.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = out[i]; out[i] = out[j]; out[j] = t; }
    out.slice(0, 3).forEach(function (q) {
      var fwd1 = q.a === id, to = fwd1 ? q.b : q.a; if (seen[to] || waves.length > 40) return; seen[to] = 1;
      var L = q.S[q.S.length - 1]; waves.push({ cell: cell, path: q, L: L, s: fwd1 ? 0 : L, dir: fwd1 ? 1 : -1, to: to, hop: hop - 1, seen: seen, q: pathAt(q, fwd1 ? 0 : L) });
    });
  }
  function updateWaves(dt) {
    var go = waves; waves = [];
    go.forEach(function (c) {
      c.s += c.dir * WSPEED * dt; c.q = pathAt(c.path, c.s);
      if (c.s > 0 && c.s < c.L) { waves.push(c); if (Math.random() < dt * 14) spawn(1, c.q.p, perp(c.q.T), 2); return; }
      var dv = c.cell.devs.filter(function (d) { return d.id === c.to; })[0];
      if (dv) react(dv, 0.3 + 0.7 * prox(vdist(dv.c, cam.pos))); else spawn(1, c.q.p, vmul(c.q.T, -c.dir), 14);
      startChain(c.cell, c.to, c.hop, c.seen);
    });
  }

  /* ---------- ride along: the camera travels on a pulse, behind a marble or on a creature's back ---------- */
  var ride = null;
  function rideList(kind) {
    var L = [];
    visCells.concat(cells).forEach(function (cell, ci, arr) {
      if (arr.indexOf(cell) !== ci) return;
      if (kind === 'pulse') cell.flows.forEach(function (f) { if (f.L > 10) f.s.forEach(function (s, k) { L.push({ kind: kind, cell: cell, o: f, k: k, p: pathAt(f.path, s).p }); }); });
      if (kind === 'marble') cell.marbles.forEach(function (m) { if (m.clinks.length) m.s.forEach(function (s, k) { L.push({ kind: kind, cell: cell, o: m, k: k, p: pathAt(m.path, s).p }); }); });
      if (kind === 'creature') { cell.crawlers.forEach(function (c) { if (c.pos) L.push({ kind: kind, cell: cell, o: c, p: c.pos }); }); cell.swims.forEach(function (c) { if (c.pos) L.push({ kind: kind, cell: cell, o: c, p: c.pos, swim: true }); }); }
    });
    return L;
  }
  function board(r, dir) { r.from = cam.pos.slice(); r.b = 0; r.dir = dir || camDir(); ride = r; }
  function hopOn() {   // step onto something near the camera, not the thing just left
    var want = S.rideOn, old = ride, L = [];
    [want, 'pulse', 'creature', 'marble'].some(function (k) { L = rideList(k).filter(function (r) { return !old || r.o !== old.o; }); return L.length; });
    if (!L.length) { ride = null; return false; }
    L.sort(function (a, b) { return vdist(a.p, cam.pos) - vdist(b.p, cam.pos); });
    board(L[Math.floor(Math.random() * Math.min(6, L.length))], old && old.dir); return true;
  }
  function changePulse(end) {   // at the end of a pipe, carry on with a pulse that sets out from nearby
    var old = ride, best = [];
    ride.cell.flows.forEach(function (f) { if (f === old.o || f.L < 8) return; var st = f.v > 0 ? f.path.pts[0] : f.path.pts[f.path.pts.length - 1]; best.push([vdist(st, end), f]); });
    if (!best.length) return; best.sort(function (a, b) { return a[0] - b[0]; });
    var near = best.filter(function (q) { return q[0] < 9 && q[1] !== old.last; }), f = (near.length ? near[Math.floor(Math.random() * Math.min(3, near.length))] : best[0])[1];
    f.s[0] = f.v > 0 ? 0.01 : f.L - 0.01; board({ kind: 'pulse', cell: old.cell, o: f, k: 0, last: old.o }, old.dir);
  }
  function keepOut(cell, p) {   // push the riding camera out of columns and objects
    cell.devs.forEach(function (d) {
      if (d.kind === 'marble') return; var v = vsub(p, d.c), l = vlen(v), R = d.r * 1.2 + 0.4;
      if (l < R && l > 1e-3) p = vmad(d.c, v, R / l);
    });
    cell.cols.forEach(function (c) { var x = p[0] - c.x, z = p[2] - c.z, l = Math.hypot(x, z); if (l < c.r && l > 1e-3) p = [c.x + x / l * c.r, p[1], c.z + z / l * c.r]; });
    return p;
  }
  function updateRide(dt) {
    if (ride && cells.indexOf(ride.cell) < 0) ride = null;
    if (!ride && !hopOn()) { updateGlide(dt); return; }
    var r = ride, o = r.o, T, n, pos, up = [0, 1, 0];
    if (r.kind === 'creature') {
      if (!o.pos) return; T = o.T; n = o.n;
      pos = r.swim ? vmad(vmad(o.pos, T, -2.6), n, 0.8) : vmad(vmad(o.pos, T, -1.5), n, 1.7);
    } else {
      var s = o.s[r.k], q = pathAt(o.path, s), sg = r.kind === 'pulse' && o.v < 0 ? -1 : 1;
      if (r.prev != null && Math.abs(s - r.prev) > o.L * 0.5) { r.prev = s; if (r.kind === 'pulse') { changePulse(pathAt(o.path, sg > 0 ? o.L : 0).p); r = ride; o = r.o; s = o.s[r.k]; q = pathAt(o.path, s); sg = o.v < 0 ? -1 : 1; } }
      r.prev = s; T = vmul(q.T, sg); n = vsub(up, vmul(T, vdot(T, up))); n = vlen(n) < 0.25 ? (r.n || perp(T)) : vnorm(n); r.n = n;
      if (r.kind === 'marble') { var bk = pathAt(o.path, Math.max(0, s - 0.55)); pos = bk.p; T = vnorm(vadd(vsub(q.p, bk.p), vmul(T, 0.5))); }
      else {   // follow along the pipe, stopping short of the objects at its ends
        var gap = 2.6 + o.path.r * 2.4, m1 = Math.min(3.5, o.L * 0.3);
        pos = vmad(pathAt(o.path, clamp(s - sg * gap, m1, o.L - m1)).p, n, o.path.r + 1.2);
      }
    }
    if (r.kind !== 'marble') pos = keepOut(r.cell, pos);
    r.b = Math.min(1, r.b + dt / 1.4); var e = r.b * r.b * (3 - 2 * r.b);
    r.at = r.at ? vadd(r.at, vmul(vsub(pos, r.at), 1 - Math.pow(r.kind === 'marble' ? 1e-9 : 1e-5, dt))) : pos;
    cam.pos = vadd(vmul(r.from, 1 - e), vmul(r.at, e));
    var d = vadd(r.dir, vmul(vsub(T, r.dir), 1 - Math.pow(0.03, dt))); r.dir = vlen(d) < 0.05 ? vnorm(vadd(T, vmul(perp(T), 0.3))) : vnorm(d);
    if (performance.now() - lookHeld > 1500) { cam.yawOff *= Math.pow(0.3, dt); cam.pitchOff *= Math.pow(0.3, dt); }
    if (Math.hypot(r.dir[0], r.dir[2]) > 0.08) r.yaw = Math.atan2(r.dir[0], -r.dir[2]); if (r.yaw == null) r.yaw = cam.yaw;
    cam.yaw = r.yaw + cam.yawOff; cam.pitch = clamp(Math.asin(clamp(r.dir[1], -1, 1)) * 0.85 - (r.kind === 'marble' ? 0 : 0.16) + cam.pitchOff, -1.45, 1.45);
  }

  /* ================= the Rube Goldberg world: an endless contraption where every step sets off the next ================= */
  // Each step is a block of its own with a local frame (x forward, y up, z to the right) and its own clock t, which starts
  // when the ball arrives at the origin. Movement is scripted from t, so steps always hand over cleanly and never jam.
  var rube = null, st = null, GRAV = 18, XA = [1, 0, 0], YA = [0, 1, 0], ZA = [0, 0, 1];
  function wide() { return S.endless || S.rube || S.escher; }   // worlds without side walls
  function sm(u) { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); }
  function mix3(a, b, u) { return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u]; }
  function toW(c, p) { var m = c.fr; return [m[0] * p[0] + m[8] * p[2] + m[12], p[1] + m[13], m[2] * p[0] + m[10] * p[2] + m[14]]; }
  function dirW(c, p) { var m = c.fr; return [m[0] * p[0] + m[8] * p[2], p[1], m[2] * p[0] + m[10] * p[2]]; }
  function line3(a, b, n) { var o = []; for (var i = 0; i <= n; i++) o.push(mix3(a, b, i / n)); return o; }
  // a timeline of positions: wait, roll along a path, fly through the air, or move by hand
  function track(p) {
    var segs = [], o = { now: 0, pos: p.slice(), v: 3 };
    o.add = function (d, f) { d = Math.max(d, 1e-3); segs.push({ a: o.now, b: o.now + d, f: f }); o.now += d; o.pos = f(1); return o; };
    o.wait = function (d) { var q = o.pos; return o.add(d, function () { return q; }); };
    o.until = function (t) { return t > o.now ? o.wait(t - o.now) : o; };
    o.to = function (q, d, e) { var a = o.pos; return o.add(d, function (u) { return mix3(a, q, e ? e(u) : sm(u)); }); };
    o.fly = function (q, h) {
      var a = o.pos, top = Math.max(a[1], q[1]) + (h || 0), t1 = Math.sqrt(2 * (top - a[1]) / GRAV), T = t1 + Math.sqrt(2 * (top - q[1]) / GRAV);
      return o.add(T, function (u) { var s = u * T - t1, m = mix3(a, q, u); m[1] = top - GRAV / 2 * s * s; return m; });
    };
    o.roll = function (pts, v0, top) {
      var T = [0], v = v0 || o.v; top = top || 9;
      for (var i = 1; i < pts.length; i++) {
        var ds = vdist(pts[i], pts[i - 1]); v = clamp(Math.sqrt(Math.max(4.4, v * v + 1.5 * GRAV * (pts[i - 1][1] - pts[i][1]) - 0.05 * v * v * ds)), 2.1, top);
        T.push(T[i - 1] + ds / v);
      }
      var path = { pts: pts, S: T }, L = T[T.length - 1]; o.v = v;
      return o.add(L, function (u) { return pathAt(path, u * L).p; });
    };
    o.line = function (q, v0) { return o.roll(line3(o.pos, q, Math.max(2, Math.ceil(vdist(o.pos, q) * 3))), v0); };
    o.at = function (t) { if (t <= 0) return p; for (var i = 0; i < segs.length; i++) if (t < segs[i].b) return segs[i].f((t - segs[i].a) / (segs[i].b - segs[i].a)); return o.pos; };
    return o;
  }
  /* ---------- building blocks ---------- */
  function mv(fn, build) { return mover({ type: 'fn', fn: fn }, build); }
  function scaleAt(c, s) { return frameM([s[0], 0, 0], [0, s[1], 0], [0, 0, s[2]], [c[0] * (1 - s[0]), c[1] * (1 - s[1]), c[2] * (1 - s[2])]); }
  function on(t, p, snd, o) { st.ev.push({ t: t, p: p, s: snd, o: o || {} }); }   // a sound, sparks or a function at time t
  function look3(t, f) { st.foc.push([t, f]); }                                  // from time t the camera watches f (a point or a timeline)
  function post(p) { st.posts.push(p); }
  function rod(a, b, r, mat) { tube(B, [a, mix3(a, b, 0.5), b], function () { return r; }, { seg: 8, mat: mat || 0 }); }
  function rope(cp, r, sl) { withSlot(sl == null ? 6 : sl, function () { tube(B, resample(catmull(cp, 8), 0.2), function () { return r; }, { seg: 5 }); }); }
  function shelf(x0, x1, y, o) {   // a plank the ball rolls along; y is the height of the ball's centre
    o = o || {}; var z = o.z || 0, w = o.w || 0.95, c = (x0 + x1) / 2;
    withSlot(WOOD, function () { box(B, [c, y - 0.62, z], XA, YA, ZA, [(x1 - x0) / 2, 0.12, w], 0); });
    withSlot(st.trim, function () { [-1, 1].forEach(function (s) { rod([x0, y - 0.42, z + s * w], [x1, y - 0.42, z + s * w], 0.09); [x0, x1].forEach(function (x) { sphere(B, [x, y - 0.42, z + s * w], 0.15, 0, 6, 8); }); }); });
    if (!o.nopost) for (var n = Math.max(1, Math.round((x1 - x0) / 5)), i = 0; i < n; i++) post([x0 + (x1 - x0) * (i + 0.5) / n, y - 0.72, z]);
  }
  var BALLS = ['red', 'steel', 'orange', 'eight', 'eyeball', 'beach', 'tennis', 'bowling', 'yellow', 'planet'];
  function ballMesh(k) {
    var r = 0.5, O = [0, 0, 0];
    function sp(s, m) { withSlot(s, function () { sphere(B, O, r, m || 0, 14, 20); }); }
    function spot(d, a, s, m) { d = vnorm(d); withSlot(s, function () { lathe(B, vmul(d, r * Math.cos(a) - 0.004), d, [{ len: r * (1 - Math.cos(a)) + 0.012, r0: r * Math.sin(a) * 1.02, r1: r * Math.sin(a) * 0.8 }], m || 0, 16); }); }
    function band(X, Y, s, w) { withSlot(s, function () { ring(O, X, Y, r * 0.985, w || 0.03, { seg: 5 }); }); }
    if (k === 'steel') { sp(3); band(XA, ZA, 0); }
    else if (k === 'orange') { sp(TERRA); spot(YA, 0.2, LEAF); band(XA, YA, YELLOW, 0.02); }
    else if (k === 'eight') { sp(7); spot(XA, 0.5, PORC); spot([1, 0.1, 0], 0.2, 7, 1); }
    else if (k === 'eyeball') { sp(PORC); spot(XA, 0.62, BLUE); spot(XA, 0.34, 7, 1); band(ZA, YA, RED, 0.02); }
    else if (k === 'beach') { sp(PORC); [RED, BLUE, YELLOW].forEach(function (s, i) { var a = i * Math.PI / 3; band(YA, [Math.cos(a), 0, Math.sin(a)], s, 0.07); }); spot(YA, 0.25, RED); }
    else if (k === 'tennis') { sp(YELLOW); [1, -1].forEach(function (s) { withSlot(PORC, function () { ring([0, 0.2 * s, 0], XA, ZA, 0.455, 0.03, { seg: 5 }); }); }); }
    else if (k === 'bowling') { sp(BLUE); spot([1, 0.3, 0.1], 0.13, 7, 1); spot([1, -0.05, 0.3], 0.13, 7, 1); spot([1, -0.05, -0.1], 0.13, 7, 1); }
    else if (k === 'yellow') { sp(YELLOW); spot([1, 0.35, 0.4], 0.14, 7, 1); spot([1, 0.35, -0.4], 0.14, 7, 1); withSlot(7, function () { tube(B, catmull([[0.42, -0.12, 0.26], [0.47, -0.22, 0], [0.42, -0.12, -0.26]], 6), function () { return 0.035; }, { seg: 5, mat: 1 }); }); }
    else if (k === 'planet') { sp(TERRA); withSlot(YELLOW, function () { ring(O, XA, vnorm([0, 0.3, 1]), 0.62, 0.05, { seg: 6 }); }); band(XA, ZA, WOOD, 0.05); }
    else { sp(RED); band(XA, YA, PORC, 0.05); }
  }
  function ball(kind, tl, from, to) {   // a ball that follows a timeline, turning as it rolls
    var rot = IDENT, prev = null, m = mv(function (t) {
      m.hide = t < (from == null ? -1e9 : from) || t >= (to == null ? 1e9 : to); if (m.hide) { prev = null; return IDENT; }
      var p = tl.at(t);
      if (prev) { var d = vsub(p, prev), l = vlen(d); if (l > 1e-4 && l < 2) { var ax = vcross(YA, d); if (vlen(ax) > 1e-5) rot = mmul(rotAbout([0, 0, 0], vnorm(ax), Math.hypot(d[0], d[2]) / 0.5), rot); } }
      prev = p; var q = new Float64Array(rot); q[12] = p[0]; q[13] = p[1]; q[14] = p[2]; return q;
    }, function () { ballMesh(kind); });
    m.isBall = true; m.from = from; m.to = to; return m;
  }
  function through(tl) { ball(st.inB, tl, 0, tl.now); st.dur = tl.now; st.v = tl.v; st.outB = st.inB; look3(0, tl); }   // the ball that came in also goes out
  function newBall() { var k; do k = pick(BALLS); while (k === st.inB); return k; }
  function handOver(tIn, tl, tOut, k) { ball(st.inB, tIn, 0); k = k || newBall(); ball(k, tl, null, tl.now); st.outB = k; st.dur = tl.now; st.v = tl.v; look3(0, tIn); look3(tOut, tl); }
  function rails(pts, o) {
    o = o || {}; var L = [[], []], n = pts.length, ups = [], sds = [], acc = 0, pacc = 2;
    for (var i = 0; i < n; i++) {
      var T = vnorm(vsub(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)])), s = o.side ? vnorm(vsub(o.side, vmul(T, vdot(T, o.side)))) : vnorm(vcross(T, YA)), u = vcross(s, T);
      ups.push(u); sds.push(s); [-1, 1].forEach(function (k, j) { L[j].push(vmad(vmad(pts[i], s, k * 0.36), u, -0.45)); });
    }
    withSlot(st.trim, function () { L.forEach(function (q) { tube(B, q, function () { return 0.09; }, { seg: 6 }); }); });
    for (i = 0; i < n; i++) {
      if (i) { var ds = vdist(pts[i], pts[i - 1]); acc += ds; pacc += ds; }
      if (acc > 1.1 || !i) { acc = 0; withSlot(o.tie || WOOD, function () { box(B, vmad(pts[i], ups[i], -0.58), sds[i], ups[i], vcross(sds[i], ups[i]), [0.55, 0.05, 0.12], 0); }); }
      if (!o.nopost && pacc > 5.5 && i < n - 4) { pacc = 0; var pt = vmad(pts[i], ups[i], -0.6); pt.w = Math.max(0.17, 0.4 * (1 - 0.8 * Math.sqrt(Math.max(0, 1 - ups[i][1] * ups[i][1])))); post(pt); }
    }
  }
  function clearTube(pts, nopost) {
    glass(function () { tube(B, pts, function () { return 0.68; }, { seg: 16 }); });
    for (var i = 1; i < pts.length - 1; i += 14) { var T = vnorm(vsub(pts[i + 1], pts[i - 1])); withSlot(st.trim, function () { lathe(B, vmad(pts[i], T, -0.15), T, [{ len: 0.3, r0: 0.78, r1: 0.78, cap0: false, cap1: false }], 0, 18); }); if (i % 28 === 1 && !nopost) post(vmad(pts[i], YA, -0.75)); }
  }
  function course(L, hf, yf) {   // walk forward, turning by hf and climbing by yf (both of 0..1)
    var p = [0, 0, 0], o = [p], n = Math.ceil(L / 0.25), d = L / n;
    for (var i = 1; i <= n; i++) { var h = hf((i - 0.5) / n); p = [p[0] + Math.cos(h) * d, yf(i / n), p[2] + Math.sin(h) * d]; o.push(p); }
    return o;
  }
  function pulley(c, r) { withSlot(3, function () { mv(function (t) { return rotAbout(c, ZA, t > 0 ? -Math.min(t, 6) * 3 : 0); }, function () { ring(c, XA, YA, r, 0.09, { seg: 6 }); for (var i = 0; i < 4; i++) rod(c, vadd(c, vmul(around(XA, YA, i * Math.PI / 2), r)), 0.05); }); }); withSlot(0, function () { lathe(B, vmad(c, ZA, -0.25), ZA, [{ len: 0.5, r0: 0.14, r1: 0.14 }], 0, 10); }); }
  function lamp(p) { withSlot(0, function () { lathe(B, vmad(p, YA, -0.35), YA, [{ len: 0.25, r0: 0.16, r1: 0.22 }], 0, 12); }); sphere(B, p, 0.24, 3, 8, 12); light(p, 9); }

  // part of a step built facing another way or at another height: everything fn makes is moved by M
  function ap(m, p) { return [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]]; }
  function facing(p, a) { var c = Math.cos(a), s = Math.sin(a); return frameM([c, 0, s], YA, [-s, 0, c], p); }
  function placed(M, fn) {
    var was = [B, GB].map(function (b) { return b.chunks.map(function (c) { return c.v.length; }); }), L = [movers, st.ev, st.foc, st.posts, lights].map(function (q) { return q.length; }), O = ap(M, [0, 0, 0]); function dir(d) { return vsub(ap(M, d), O); }
    fn();
    [B, GB].forEach(function (b, k) { b.chunks.forEach(function (c, ci) { for (var j = was[k][ci] || 0, v = c.v; j < v.length; j += 9) { var p = ap(M, [v[j], v[j + 1], v[j + 2]]), n = dir([v[j + 3], v[j + 4], v[j + 5]]); v[j] = p[0]; v[j + 1] = p[1]; v[j + 2] = p[2]; v[j + 3] = n[0]; v[j + 4] = n[1]; v[j + 5] = n[2]; } }); });
    movers.slice(L[0]).forEach(function (m) { var f = m.fn; m.fn = function (t) { return mmul(M, f(t)); }; });
    st.ev.slice(L[1]).forEach(function (e) { e.p = ap(M, e.p); if (e.o.d) e.o.d = dir(e.o.d); });
    st.foc.slice(L[2]).forEach(function (q) { var f = q[1]; q[1] = Array.isArray(f) ? ap(M, f) : function (t) { return ap(M, f.at ? f.at(t) : f(t)); }; });
    for (var i = L[3]; i < st.posts.length; i++) st.posts[i] = ap(M, st.posts[i]);
    lights.slice(L[4]).forEach(function (l) { l.p = ap(M, l.p); });
  }
  function leave(tl, p, a, L) { var M = facing(p, a); placed(M, function () { shelf(-0.9, L, 0); }); tl.line(ap(M, [L, 0, 0]), 4); exit(tl.pos, a); }   // land on a shelf that faces a, and roll off
  function mast(top, y0) { withSlot(1, function () { lathe(B, [top[0], y0, top[2]], YA, [{ len: 0.3, r0: 0.6, r1: 0.35 }, { len: top[1] - y0 - 0.55, r0: 0.3, r1: 0.26 }, { len: 0.25, r0: 0.42, r1: 0.42 }], 0, 16); }); post([top[0], y0, top[2]]); }
  function under(c, d) { var o = [], n = c.length - 1; for (var i = 0; i <= 6; i++) o.push(vadd(c[Math.round(n * i / 6)], [0, i === 0 || i === 6 ? -4.6 : -d, 0])); o.pop(); return o; }   // the big pipe follows a track

  /* ---------- tracks between the steps ---------- */
  var STEP = {
    curve: function () { var a = st.want, d = rnd(0.7, 1.4), L = rnd(9, 14), c = course(L, function (u) { return a * sm(u); }, function (u) { return -d * sm(u); }); rails(c); through(track(c[0]).roll(c, st.v0)); fin(c, a); },
    sbend: function () { var a = st.want, d = rnd(0.9, 1.5), L = rnd(13, 18), A = rnd(0.6, 0.95) * (chance(0.5) ? 1 : -1), c = course(L, function (u) { return a * sm(u) + A * Math.sin(u * Math.PI * 2); }, function (u) { return -d * sm(u); }); rails(c, { tie: RED }); through(track(c[0]).roll(c, st.v0)); fin(c, a); },
    hills: function () { var a = st.want, n = ri(2, 3), d = 1.3, L = n * 6.5, c = course(L, function (u) { return a * sm(u); }, function (u) { return -d * sm(u) - (1.5 - 0.7 * u) * (0.5 - 0.5 * Math.cos(u * n * Math.PI * 2)); }); rails(c, { tie: BLUE }); through(track(c[0]).roll(c, Math.max(5, st.v0))); fin(c, a); },
    glasstube: function () { var a = st.want, d = rnd(1, 2), L = rnd(12, 16), A = rnd(-0.8, 0.8), c = course(L, function (u) { return a * sm(u) + A * Math.sin(u * Math.PI * 2); }, function (u) { return -d * sm(u) + 0.6 * Math.sin(u * Math.PI * 4) * u * (1 - u) * 4; }); clearTube(c); through(track(c[0]).roll(c, st.v0)); fin(c, a); },
    loop: function () {
      var r = rnd(1.7, 2.3), d = r * 2 + 1.4, xl = 8, off = 1.5, c = [], n = 2, i, k;
      for (i = 0; i <= 28; i++) { var u = i / 28; c.push([xl * u, -d * sm(u), 0]); }
      for (k = 0; k < n; k++) for (i = 1; i <= 40; i++) { var th = i / 40 * Math.PI * 2; c.push([xl + r * Math.sin(th) + k * 0.6 + 0.6 * i / 40, -d + r * (1 - Math.cos(th)), off * (k + sm(i / 40))]); }
      var e = c[c.length - 1]; for (i = 1; i <= 16; i++) c.push([e[0] + i * 0.3, e[1], e[2]]);
      rails(c, { side: ZA, nopost: true, tie: YELLOW }); var sl = vnorm(vsub(c[6], c[4])), pt = [c[5][0] + sl[1] * 0.62, c[5][1] - sl[0] * 0.62, 0]; pt.w = 0.2; post(pt); post([e[0] + 3.5, -d - 0.65, e[2]]); post([xl, -d - 0.65, 0]);
      var t = track(c[0]).roll(c, st.v0, 13); t.v = 7; through(t); st.wide = 1.25; fin(c, 0); on(t.now * 0.55, [xl, -d + r, 0], 'whoosh');
    },
    helix: function () {
      var R0 = rnd(2.6, 3.4), n = st.leg === 'dive' ? ri(3, 4) : ri(2, 3), pitch = st.leg === 'dive' ? 2.6 : 2.1, s = chance(0.5) ? 1 : -1, x0 = 4.2, c = [], i, N = n * 44, D = n * pitch + 0.6;
      for (i = 0; i < 12; i++) c.push([x0 * i / 12, -0.3 * i / 12, 0]);
      for (i = 0; i <= N; i++) { var a = i / N * n * Math.PI * 2; c.push([x0 + R0 * Math.sin(a), -0.3 - pitch * n * i / N, s * R0 * (1 - Math.cos(a))]); }
      for (i = 1; i <= 26; i++) c.push([x0 + (R0 + 2.5) * i / 26, -0.3 - pitch * n - 0.3 * i / 26, 0]);
      rails(c, { nopost: true, tie: LEAF });
      var ctr = [x0, -D - 1, s * R0]; withSlot(1, function () { lathe(B, ctr, YA, spindleParts(0.4, D + 2.4), 0, 16); });
      withSlot(0, function () { for (i = 18; i < N; i += 11) { var q = c[12 + i]; rod(vmad(q, YA, -0.6), [ctr[0], q[1] - 0.6, ctr[2]], 0.07); } });
      post(ctr); st.drop = true; lamp([x0, 2.1, s * R0]);
      through(track(c[0]).roll(c, st.v0, st.leg === 'dive' ? 10.5 : 7.5)); st.wide = 1.15; fin(c, 0);
    },

    /* ---------- set pieces ---------- */
    dominoes: function () {
      var n = ri(9, 17), A = rnd(0, 0.8) * (chance(0.5) ? 1 : -1), grow = chance(0.5), gap = 0.9, L = n * gap, c = course(L, function (u) { return A * Math.sin(u * Math.PI * 2); }, function () { return 0; }), t1, h, i, zs = 0;
      c.forEach(function (q) { zs = Math.max(zs, Math.abs(q[2])); });
      var tin = track([0, 0, 0]).line([1.4, 0, 0], st.v0); t1 = tin.now; tin.to([1.1, 0, 0], 0.5);
      var hit = t1 + (n - 1) * 0.13 + 0.26, cols = shuffled([RED, YELLOW, BLUE, LEAF, PORC, PINK]);
      for (i = 0; i < n; i++) (function (i) {
        var q = c[Math.round(i / n * (c.length - 1))], q2 = c[Math.min(c.length - 1, Math.round(i / n * (c.length - 1)) + 1)], T = vnorm(vsub(q2, q)), Zs = vcross(T, YA); h = grow ? 0.75 + 0.75 * i / n : 1.05;
        var b = [q[0] + 2.05, -0.5, q[2]], pv = vmad(b, T, 0.11), t0 = t1 + i * 0.13, H1 = h, mx = i === n - 1 ? 1.15 : 1.22;
        B.slot = cols[i % cols.length];
        mv(function (t) { var u = clamp((t - t0) / 0.42, 0, 1); return rotAbout(pv, Zs, -mx * u * u); }, function () {
          box(B, vmad(b, YA, H1), Zs, YA, T, [0.55, H1, 0.11], 0);
          B.slot = 6; [[-0.22, 0.6], [0.22, 0.6], [0.22, -0.55], [-0.22, -0.55], [0, 0.02]].slice(0, 1 + i % 5).forEach(function (d) { box(B, vmad(vmad(vmad(b, YA, H1 * (1 + d[1] * 0.75)), Zs, d[0]), T, -0.115), Zs, YA, T, [0.07, 0.07, 0.01], 1); });
        });
        on(t0 + 0.12, b, 'knock', { v: 0.8, f: 500 + 40 * (grow ? n - i : i) });
      })(i);
      var xo = c[c.length - 1][0] + 2.05 + 0.55 - gap + 0.35 + (grow ? 0.45 : 0.1), zo = c[c.length - 1][2], tl = track([xo + 0.3, 0, zo]).wait(hit).line([xo + 4.5, 0, zo], 5);
      var w = zs + 1.1; shelf(-0.3, xo + 4.5, 0, { w: w });
      handOver(tin, tl, hit, null); look3(t1, function (t) { var u = clamp((t - t1) / (hit - t1), 0, 1); return pathAt({ pts: c, S: c.map(function (q, j) { return j / (c.length - 1); }) }, u).p.map(function (v, j) { return j === 0 ? v + 2 : v; }); }); look3(hit, tl);
      exit(tl.pos, 0);
    },
    stairs: function () {
      var n = ri(7, 10), run = 1.7, dr = rnd(0.75, 0.95), tl = track([0, 0, 0]).line([1, 0, 0], st.v0), SC = [523, 587, 659, 784, 880, 1047, 1175, 1319, 1568, 1760], up = chance(0.5), i;
      shelf(-0.2, 1.1, 0);
      for (i = 0; i < n; i++) (function (i) {
        var q = [2.2 + i * run, -dr * (i + 1), 0]; tl.fly(q, i ? 0.55 : 0.15); var t0 = tl.now, len = 1.5 - 0.09 * i;
        B.slot = [RED, TERRA, YELLOW, LEAF, BLUE, PINK][i % 6];
        mv(function (t) { var a = t - t0; return shift([0, a > 0 ? -0.16 * Math.exp(-a * 5) * Math.cos(a * 30) : 0, 0]); }, function () { box(B, [q[0], q[1] - 0.6, 0], XA, YA, ZA, [0.62, 0.1, len], 0); B.slot = 3; [-1, 1].forEach(function (s) { sphere(B, [q[0], q[1] - 0.47, s * (len - 0.22)], 0.1, 0, 6, 8); }); });
        on(t0, q, 'note', { f: SC[up ? i % 10 : 9 - i % 10], v: 1.2 });
      })(i);
      var e = [2.2 + n * run, -dr * n - 0.35, 0]; withSlot(0, function () { [-0.6, 0.6].forEach(function (z) { rod([1.2, -1.2, z * 0.9], [e[0] - 0.6, e[1] - 0.95, z * 0.9], 0.13); }); });
      tl.fly(e, 0.3); on(tl.now, e, 'tock'); tl.line([e[0] + 3, e[1], 0], 4); shelf(e[0] - 0.8, e[0] + 3, e[1]); post([4, -0.9 - dr * 1.8 - 0.6, 0.5]);
      st.drop = true; st.wide = 1.15; through(tl); exit(tl.pos, 0);
    },
    pegs: function () {   // a ball bouncing down through a board of pegs
      var rows = ri(5, 7), dy = 1.25, dx = 1.5, wd = 4.4, x0 = 5, tl = track([0, 0, 0]).line([1.2, 0, 0], st.v0), H0 = rows * dy + 1.2, x = x0 + (chance(0.5) ? -0.75 : 0.75), i, j;
      shelf(-0.2, 1.3, 0);
      withSlot(BLUE, function () { box(B, [x0, -H0 / 2 + 0.3, -0.85], XA, YA, ZA, [wd, H0 / 2 + 0.9, 0.1], 0); }); withSlot(WOOD, function () { [-1, 1].forEach(function (s) { if (s < 0) box(B, [x0 - wd, -H0 / 2 - 0.5, 0], XA, YA, ZA, [0.12, H0 / 2 - 0.6, 0.85], 0); else box(B, [x0 + wd, -H0 / 2 + 1.6, 0], XA, YA, ZA, [0.12, H0 / 2 - 1.1, 0.85], 0); }); });
      for (i = 0; i < rows; i++) for (j = -3; j <= 3; j++) { var px = x0 + j * dx + (i % 2 ? dx / 2 : 0); if (Math.abs(px - x0) > wd - 0.5) continue; withSlot([YELLOW, RED, PORC][i % 3], function () { lathe(B, [px, -1.2 - i * dy, -0.8], ZA, [{ len: 1.35, r0: 0.13, r1: 0.13 }, { len: 0.12, r0: 0.2, r1: 0.14 }], 0, 10); }); }
      var lane = 0; tl.fly([x0 + lane, -1.2 + 0.63, 0], 0.5);
      for (i = 0; i < rows; i++) { on(tl.now, tl.pos, 'plink', { v: 1.4 }); if (i === rows - 1) break; var s = chance(0.5) ? 1 : -1; if (Math.abs(lane + s * dx / 2) > wd - 1.4) s = -s; lane += s * dx / 2; tl.fly([x0 + lane, -1.2 - (i + 1) * dy + 0.63, 0], 0.25); }
      var y = -H0 - 0.3; tl.fly([Math.min(x0 + lane + 0.8, x0 + wd - 1), y, 0], 0.15); on(tl.now, tl.pos, 'tock'); tl.line([x0 + wd + 2.2, y, 0], 4); shelf(x0 - wd, x0 + wd + 2.2, y);
      st.drop = true; st.wide = 1.3; through(tl); exit(tl.pos, 0);
    },
    trampolines: function () {
      var n = ri(4, 6), tl = track([0, 0, 0]).line([1.2, 0, 0], st.v0), i; shelf(-0.2, 1.3, 0);
      for (i = 0; i < n; i++) (function (i) {
        var q = [4 + i * 3.1, -1.4 + rnd(-0.6, 0.6), i === n - 1 ? 0 : rnd(-1.6, 1.6)]; tl.fly(q, rnd(1.4, 2.8)); var t0 = tl.now, c = [q[0], q[1] - 0.55, q[2]], sh = i % 2;
        mv(function (t) { var a = t - t0, k = a > 0 ? 0.45 * Math.exp(-a * 4) * Math.cos(a * 18) : 0; return scaleAt([c[0], c[1] - 1, c[2]], [1 + k * 0.2, 1 - k * 0.5, 1 + k * 0.2]); }, function () {
          if (sh) { B.slot = PORC; lathe(B, vmad(c, YA, -1), YA, [{ len: 0.7, r0: 0.3, r1: 0.4, bulge: 0.08 }], 0, 14); B.slot = RED; lathe(B, vmad(c, YA, -0.45), YA, [{ len: 0.3, r0: 1.15, r1: 1.0, bulge: 0.12 }, { len: 0.14, r0: 0.95, r1: 0.4 }], 0, 24); B.slot = PORC; for (var k = 0; k < 6; k++) sphere(B, vadd(vmad(c, YA, -0.24), vmul(around(XA, ZA, k * 1.05), 1.1)), 0.15, 0, 6, 8); }
          else { B.slot = [BLUE, YELLOW, LEAF][i % 3]; lathe(B, vmad(c, YA, -1), YA, [{ len: 0.9, r0: 0.95, r1: 1.05 }], 0, 24); B.slot = PORC; lathe(B, vmad(c, YA, -0.1), YA, [{ len: 0.1, r0: 1.08, r1: 1.0 }], 0, 24); B.slot = 3; ring(vmad(c, YA, -0.1), XA, ZA, 1.08, 0.07, { seg: 6 }); }
        });
        post(vmad(c, YA, -1)); on(t0, q, sh ? 'boing' : 'drum');
      })(i);
      var ex = 4 + n * 3.1; tl.fly([ex, 0, 0], 1.3); on(tl.now, tl.pos, 'tock'); tl.line([ex + 3, 0, 0], 4); shelf(ex - 0.9, ex + 3, 0); st.wide = 1.2; through(tl); exit(tl.pos, 0);
    },
    cradle: function () {   // Newton's cradle
      var n = 5, y = 0.1, L = 3.6, x0 = 3, top = y + L, tin = track([0, 0, 0]).line([x0 - 1, 0, 0], st.v0), t1 = tin.now, P = 0.52, i; tin.to([x0 - 1.7, 0, 0], 0.6);
      var hit = t1 + P * 4 + P * 0.42, xe = x0 + (n - 1) * 1.0;
      function ang(t, k) {   // k: 0 first ball, 1 last ball
        var s = (t - t1) / P, a = 0; if (s < 0) return 0;
        if (k && s < 2) a = 0.42 * Math.sin(Math.PI * s / 2); else if (!k && s >= 2 && s < 4) a = -0.5 * Math.sin(Math.PI * (s - 2) / 2); else if (k && s >= 4) a = s < 6 ? 0.7 * Math.sin(Math.PI * (s - 4) / 2) : 0; return a;
      }
      for (i = 0; i < n; i++) (function (i) { var x = x0 + i; mv(function (t) { return i === 0 || i === n - 1 ? rotAbout([x, top, 0], ZA, ang(t, i ? 1 : 0)) : IDENT; }, function () { B.slot = 3; sphere(B, [x, y, 0], 0.5, 0, 14, 20); [-1, 1].forEach(function (s) { rod([x, y + 0.45, 0], [x, top, s * 0.9], 0.025, 1); }); }); })(i);
      withSlot(0, function () { [-1, 1].forEach(function (s) { tube(B, resample(catmull([[x0 - 1.2, -0.5, s * 1.3], [x0 - 1.2, top - 0.5, s * 1.1], [x0 - 0.7, top, s * 0.9], [xe + 0.7, top, s * 0.9], [xe + 1.2, top - 0.5, s * 1.1], [xe + 1.2, -0.5, s * 1.3]], 8), 0.2), function () { return 0.12; }, { seg: 8 }); }); });
      [0, 2, 4].forEach(function (k) { on(t1 + P * k, [xe, y, 0], 'clink', { v: 1.2 }); });
      var bx = xe + 1.95, by = 0.45; shelf(-0.3, x0 - 0.6, 0); shelf(x0 - 1.6, xe + 1.3, -0.35, { w: 1.5 }); shelf(bx - 0.5, bx + 5, by);
      var tl = track([bx, by, 0]).wait(hit).line([bx + 5, by, 0], 5.5); on(hit, tl.at(0), 'clunk'); handOver(tin, tl, hit); look3(t1, [xe - 1, y + 0.6, 0]); look3(hit, tl); exit(tl.pos, 0);
    },
    seesaw: function () {   // a heavy weight drops on one end, and the ball on the other end flies up
      var tin = track([0, 0, 0]).line([1.4, 0, 0], st.v0), t1 = tin.now, yb = -3.4, pv = [6, yb + 0.9, 0], hl = 2.7, a0 = 0.32, up = rnd(2.5, 5), wx = 3.35, landY = pv[1] + Math.sin(a0) * hl + 0.12;
      tin.to([1.1, 0, 0], 0.5); shelf(-0.3, 2.9, 0);
      var fall = track([2.65, -0.5, 0]).wait(t1).to([wx, -0.5, 0], 0.35), t2; fall.fly([wx, landY, 0], 0.01); t2 = fall.now;
      function an(t) { return t < t2 ? a0 : a0 - 2 * a0 * clamp((t - t2) / 0.13, 0, 1); }
      B.slot = 7; mv(function (t) { if (t < t2) return shift(fall.at(t)); var a = an(t); return mmul(shift([pv[0] - Math.cos(a) * hl, pv[1] + Math.sin(a) * hl + 0.12, 0]), rotAbout([0, 0, 0], ZA, -a)); }, function () { lathe(B, [0, 0, 0], YA, [{ len: 1.1, r0: 0.75, r1: 0.5 }, { len: 0.12, r0: 0.5, r1: 0.3 }], 0, 20); B.slot = 3; ring([0, 1.42, 0], XA, YA, 0.24, 0.07, { seg: 6 }); B.slot = YELLOW; ring([0, 0.35, 0], XA, ZA, 0.68, 0.05, { seg: 5 }); });
      B.slot = RED; mv(function (t) { return rotAbout(pv, ZA, -an(t)); }, function () { box(B, pv, XA, YA, ZA, [hl + 0.5, 0.1, 0.7], 0); B.slot = 3; ring(vadd(pv, [hl, 0.12, 0]), XA, ZA, 0.42, 0.07, { seg: 6 }); });
      withSlot(BLUE, function () { lathe(B, [pv[0], yb - 0.3, 0], YA, [{ len: 1.1, r0: 0.9, r1: 0.15 }], 0, 24); }); shelf(2.6, 9.4, yb + 0.2, { w: 1.1 });
      var b0 = [pv[0] + Math.cos(a0) * hl, pv[1] - Math.sin(a0) * hl + 0.62, 0], ex = 13, tl = track(b0).wait(t2).fly([ex, up, 0], 1.6); on(t2, [wx, landY, 0], 'clunk', { v: 1.5, k: 1, n: 18 }); on(t2 + 0.05, b0, 'boing'); on(tl.now, tl.pos, 'tock');
      tl.line([ex + 3.5, up, 0], 4); shelf(ex - 1, ex + 3.5, up); withSlot(st.trim, function () { box(B, [ex - 1.2, up - 0.35, 0], XA, YA, ZA, [0.06, 0.3, 0.9], 0); });
      st.wide = 1.35; handOver(tin, tl, t2); look3(t1, fall); look3(t2, tl); exit(tl.pos, 0);
    },
    cannon: function () {
      var tin = track([0, 0, 0]).line([2, 0, 0], st.v0), t1 = tin.now, th = rnd(0.75, 0.95), c = [7, 0.6, 0], ax = [Math.cos(th), Math.sin(th), 0], up = rnd(3, 6), far = rnd(13, 17); tin.to([1.7, 0, 0], 0.4); shelf(-0.3, 9.5, 0, { w: 1.4 });
      B.slot = RED; mv(function (t) { return rotAbout([2.65, -0.5, 0], ZA, -0.7 * sm((t - t1) / 0.15)); }, function () { box(B, [2.65, 0.2, 0], XA, YA, ZA, [0.08, 0.7, 0.45], 0); });
      var f = resample(catmull([[2.9, -0.2, 0], [3.6, 0.5, 0.5], [4.4, -0.35, 0.7], [5.2, 0.4, 0.2], vadd(vmad(c, ax, -1.25), [0, 0.35, 0])], 10), 0.12), fp = { pts: f, S: f.map(function (q, i) { return i / (f.length - 1); }) }, ft = 1.5, t2 = t1 + 0.12 + ft, sp = function (t) { return pathAt(fp, clamp((t - t1 - 0.12) / ft, 0, 1)).p; };
      withSlot(PORC, function () { tube(B, f, function () { return 0.05; }, { seg: 5 }); }); fuseSpark(sp, t1 + 0.12, t2);
      var rec1 = function (t) { var a = t - t2; return a > 0 ? -1.0 * Math.exp(-a * 2.5) * Math.min(1, a * 25) : 0; };
      B.slot = 7; mv(function (t) { return shift([rec1(t), 0, 0]); }, function () {
        lathe(B, vmad(c, ax, -1.3), ax, [{ len: 0.35, r0: 0.35, r1: 0.8 }, { len: 1.2, r0: 0.86, r1: 0.76 }, { len: 0.18, r0: 0.92, r1: 0.92 }, { len: 1.5, r0: 0.74, r1: 0.66 }, { len: 0.25, r0: 0.84, r1: 0.84 }], 0, 26); lathe(B, vmad(c, ax, 2.2), ax, [{ len: 0.02, r0: 0.6, r1: 0.6 }], 1, 24); sphere(B, vmad(c, ax, -1.45), 0.24, 0, 8, 12);
        [-1, 1].forEach(function (s) { B.slot = WOOD; ring([c[0], 0.35, s * 0.95], XA, YA, 0.78, 0.1, { seg: 6 }); for (var k = 0; k < 4; k++) { var d = around(XA, YA, k * Math.PI / 4); rod(vadd([c[0], 0.35, s * 0.95], vmul(d, 0.75)), vadd([c[0], 0.35, s * 0.95], vmul(d, -0.75)), 0.06); } B.slot = 0; sphere(B, [c[0], 0.35, s * 1.0], 0.18, 0, 8, 10); });
      });
      var m0 = vmad(c, ax, 1.6), ex = c[0] + far, tl = track(m0).wait(t2).fly([ex, up, 0], rnd(2, 3.5)); on(t1, [2.6, 0, 0], 'tick'); on(t1 + 0.12, [3, 0, 0], 'sizzle', { v: 1.3 }); on(t2, vmad(c, ax, 2.4), 'boom', { k: 1, n: 40, d: ax }); on(t2, vmad(c, ax, 2.4), null, { k: 0, n: 40, d: ax }); on(tl.now, tl.pos, 'clink');
      withSlot(3, function () { lathe(B, [ex, up - 0.95, 0], YA, [{ len: 0.4, r0: 0.5, r1: 0.7, cap1: false }, { len: 1.3, r0: 0.75, r1: 1.9, cap0: false, cap1: false }], 0, 26); }); post([ex, up - 0.95, 0]);
      tl.to([ex, up - 0.2, 0], 0.15).to([ex + 0.9, up - 0.35, 0], 0.4).line([ex + 5, up - 0.6, 0], 3); shelf(ex + 0.7, ex + 5, up - 0.6);
      st.wide = 1.55; handOver(tin, tl, t2, chance(0.6) ? 'eight' : null); look3(t1, sp); look3(t2, tl); exit(tl.pos, 0);
    },
    wrecking: function () {
      var tin = track([0, 0, 0]).line([1.6, 0, 0], st.v0), t1 = tin.now, pv = [9, 8.2, 0], L = 7.6, a0 = 1.15, w = 1.75, t0 = t1 + 0.35, hit = t0 + Math.PI / 2 / w, r = 1.35, by = pv[1] - L, up = rnd(2.5, 4.5); tin.to([1.4, 0, 0], 0.4); shelf(-0.3, 3, 0);
      B.slot = YELLOW; mv(function (t) { return shift([0.35 * sm((t - t1) / 0.15), 0, 0]); }, function () { lathe(B, [2.1, 0, 0], XA, [{ len: 0.25, r0: 0.4, r1: 0.4 }, { len: 0.6, r0: 0.12, r1: 0.12 }], 0, 16); }); withSlot(0, function () { lathe(B, [2.75, -0.5, 0], YA, [{ len: 1, r0: 0.35, r1: 0.25 }], 0, 14); });
      B.slot = 7; mv(function (t) { var u = t - t0, a = u < 0 ? -a0 : -a0 * Math.cos(w * u) * (u > Math.PI / 2 / w ? 0.55 * Math.exp(-(u - 0.9) * 0.18) : 1); return rotAbout(pv, ZA, a); }, function () { sphere(B, [pv[0], by, 0], r, 0, 18, 26); B.slot = 0; ring([pv[0], by, 0], XA, ZA, r * 1.0, 0.1, { seg: 6 }); lathe(B, [pv[0], by + r - 0.05, 0], YA, [{ len: 0.35, r0: 0.4, r1: 0.25 }], 0, 14); B.slot = 3; for (var y = by + r + 0.4; y < pv[1]; y += 0.42) ring([pv[0], y, 0], Math.round(y / 0.42) % 2 ? XA : ZA, YA, 0.17, 0.05, { seg: 4 }); });
      withSlot(1, function () { [-1, 1].forEach(function (s) { rod([pv[0], pv[1], 0], [pv[0] - 1.5, -2.5, s * 3.2], 0.16); rod([pv[0], pv[1], 0], [pv[0] + 1.5, -2.5, s * 3.2], 0.16); post([pv[0] - 1.5, -2.5, s * 3.2]); post([pv[0] + 1.5, -2.5, s * 3.2]); }); sphere(B, pv, 0.4, 0, 10, 14); });
      var held = vadd(pv, [-Math.sin(a0) * L, -Math.cos(a0) * L, 0]); rope([[3, 0.2, 0], [2.6, 2.2, -1.2], [held[0] - 1.2, held[1] - 1, -0.8], vadd(held, [-0.4, -1.25, -0.4])], 0.05, PORC); on(t1, [2, 0, 0], 'clunk'); on(t0, held, 'whoosh');
      var b0 = [pv[0] + r + 0.5, by, 0], ex = b0[0] + 9, tl = track(b0).wait(hit).fly([ex, up, 0], 2); on(hit, b0, 'boom', { v: 0.7, k: 1, n: 25 }); on(tl.now, tl.pos, 'tock'); tl.line([ex + 3.5, up, 0], 5); shelf(b0[0] - 0.4, b0[0] + 1.6, by); shelf(ex - 1, ex + 3.5, up);
      st.wide = 1.6; handOver(tin, tl, hit); look3(t1, function (t) { var u = clamp((t - t1) / (hit - t1), 0, 1); return mix3([3, 2, 0], b0, u * u); }); look3(hit, tl); exit(tl.pos, 0);
    },
    lift: function () {   // the ball rides up on a rocket, a balloon or a duck-powered elevator
      var kind = pick(['rocket', 'balloon', 'elevator']), up = rnd(5, 8), x = 3, tl = track([0, 0, 0]).line([x, 0, 0], st.v0), t1 = tl.now, wt = kind === 'rocket' ? 1.5 : 0.6, dur = kind === 'rocket' ? 1.7 : 3; st.name = { rocket: 'Rocket lift', balloon: 'Balloon lift', elevator: 'Duck-powered elevator' }[kind];
      shelf(-0.3, 1.9, 0); tl.wait(wt); var ta = tl.now; tl.to([x, up, 0], dur, function (u) { return kind === 'rocket' ? u * u * (1.6 - 0.6 * u) : sm(u); }); var tb = tl.now;
      function y(t) { return tl.at(clamp(t, t1, tb))[1]; }
      function bobM(t) { return shift([0, y(t) + (t > tb ? 0.06 * Math.sin((t - tb) * 3) : 0), 0]); }
      B.slot = 0; mv(function (t) { return mmul(shift([0, y(t), 0]), rotAbout([x + 0.9, -0.55, 0], ZA, -0.45 * sm((t - tb) / 0.3) * (1 - sm((t - tb - 1.6) / 0.5)))); }, function () { box(B, [x, -0.6, 0], XA, YA, ZA, [0.95, 0.07, 0.85], 0); [-1, 1].forEach(function (s) { rod([x - 0.9, -0.3, s * 0.85], [x + 0.9, -0.3, s * 0.85], 0.06); }); });
      if (kind === 'rocket') {
        B.slot = RED; mv(bobM, function () { var o = [x, -0.9, -1.9]; B.slot = PORC; lathe(B, o, YA, [{ len: 2.6, r0: 0.62, r1: 0.55, bulge: 0.22 }], 0, 26); B.slot = RED; lathe(B, vmad(o, YA, 2.6), YA, [{ len: 1.2, r0: 0.55, r1: 0.06 }], 0, 26); lathe(B, vmad(o, YA, -0.35), YA, [{ len: 0.4, r0: 0.6, r1: 0.35 }], 0, 20); for (var k = 0; k < 3; k++) { var d = around(XA, ZA, k * 2.094 + 0.5); box(B, vadd(vmad(o, YA, 0.1), vmul(d, 0.85)), d, YA, vcross(d, YA), [0.35, 0.55, 0.05], 0); } B.slot = 3; ring(vadd(o, [0, 1.7, 0.72]), XA, YA, 0.28, 0.07, { seg: 6 }); B.slot = BLUE; lathe(B, vadd(o, [0, 1.7, 0.62]), ZA, [{ len: 0.1, r0: 0.26, r1: 0.26 }], 0, 16); B.slot = 0; rod(vadd(o, [0, 0.4, 0.6]), [x, -0.6, -0.8], 0.1); });
        for (var k = 0; k < 3; k++) on(t1 + 0.1 + k * 0.42, [x, 0, -1.9], 'blip', { f: 880 }); on(ta, [x, -1, -1.9], 'whoosh', { v: 1.5 }); for (k = 0; k < 14; k++) (function (s) { on(ta + s * dur, [x, y(ta + s * dur) - 1.4, -1.9], null, { k: 0, n: 7, d: [0, -1.6, 0] }); on(ta + s * dur, [x, y(ta + s * dur) - 1.3, -1.9], null, { k: 1, n: 6, d: [0, -1, 0] }); })(k / 14);
      } else if (kind === 'balloon') {
        var pop = tb + 0.9, ctr = [x, 4.6, 0], bm;
        B.slot = pick([RED, YELLOW, PINK, BLUE]); bm = mv(function (t) { bm.hide = t > pop; var w = 0.04 * Math.sin(animT * 1.5); return mmul(shift([0, y(t), 0]), rotAbout([x, 0, 0], ZA, w)); }, function () { ellipsoid(B, ctr, XA, YA, ZA, [1.7, 2.05, 1.7], 0, 18, 26); lathe(B, vadd(ctr, [0, -2.3, 0]), YA, [{ len: 0.3, r0: 0.25, r1: 0.1 }], 0, 12); B.slot = PORC; for (var k = 0; k < 4; k++) { var d = around(XA, ZA, k * Math.PI / 2 + 0.785); rod(vadd([x, -0.4, 0], vmul(d, 1.1)), vadd(ctr, [d[0] * 0.2, -2.1, d[2] * 0.2]), 0.03); } });
        withSlot(3, function () { lathe(B, [x, up + 6.75, 0], [0, 1, 0], [{ len: 1.2, r0: 0.015, r1: 0.09 }, { len: 0.3, r0: 0.25, r1: 0.25 }], 0, 10); }); withSlot(0, function () { tube(B, resample(catmull([[x, up + 8.2, 0], [x, up + 8.8, -0.6], [x, up + 8, -2.2], [x, up, -2.6], [x, -2.5, -2.6]], 8), 0.3), function () { return 0.14; }, { seg: 8 }); }); post([x, -2.5, -2.6]); on(pop, [x, up + 4.6, 0], 'bang', { k: 1, n: 40 }); on(ta, [x, 0, 0], 'whir', { v: 0.6 });
      } else {
        withSlot(1, function () { [-1, 1].forEach(function (s) { rod([x + 0.0, -2.5, s * 1.05], [x, up + 2.6, s * 1.05], 0.12); }); rod([x, up + 2.6, -1.05], [x, up + 2.6, 1.05], 0.12); }); post([x, -2.5, -1.05]); post([x, -2.5, 1.05]);
        var wc = [x + 3.2, 0.2, -2.2]; B.slot = 0; mv(function (t) { return rotAbout(wc, ZA, -y(t) * 1.6); }, function () { [-0.5, 0.5].forEach(function (z) { ring(vmad(wc, ZA, z), XA, YA, 1.35, 0.09, { seg: 6 }); }); for (var k = 0; k < 14; k++) { var d = around(XA, YA, k * Math.PI / 7); rod(vadd(wc, [d[0] * 1.35, d[1] * 1.35, -0.5]), vadd(wc, [d[0] * 1.35, d[1] * 1.35, 0.5]), 0.05); if (k % 2) rod(vadd(wc, [0, 0, 0.5]), vadd(wc, [d[0] * 1.35, d[1] * 1.35, 0.5]), 0.05); } });
        B.slot = YELLOW; mv(function (t) { var g = t > ta && t < tb; return shift([0, g ? 0.14 * Math.abs(Math.sin(t * 14)) : 0, 0]); }, function () { var q = vadd(wc, [0, -0.72, 0]); ellipsoid(B, q, XA, YA, ZA, [0.52, 0.38, 0.36], 0, 10, 14); sphere(B, vadd(q, [0.4, 0.45, 0]), 0.27, 0, 10, 12); B.slot = TERRA; lathe(B, vadd(q, [0.62, 0.42, 0]), XA, [{ len: 0.26, r0: 0.12, r1: 0.03 }], 0, 10); B.slot = 6; [-1, 1].forEach(function (s) { sphere(B, vadd(q, [0.55, 0.55, s * 0.17]), 0.045, 1, 5, 6); }); });
        rope([vadd(wc, [-1.35, 0.4, 0]), [x + 1, up * 0.6, -1.4], [x, up + 2.75, 0], [x, up + 2.7, 0.05]], 0.05, PORC); post(vadd(wc, [0, -1.5, 0])); on(ta, wc, 'squeak'); on(ta + 1.1, wc, 'squeak'); on(ta + 2.1, wc, 'squeak');
        B.slot = 6; mv(function (t) { var h = up + 2.6 - y(t) + 0.3; return frameM([1, 0, 0], [0, h, 0], [0, 0, 1], [x, y(t) - 0.3, 0]); }, function () { [-1, 1].forEach(function (s) { rod([0, 0, s * 0.8], [0, 1, s * 0.03], 0.03, 1); }); });
      }
      on(tb, [x, up, 0], 'ding'); tl.wait(0.2).to([x + 1.1, up - 0.25, 0], 0.35, function (u) { return u * u; }).line([x + 5, up - 0.4, 0], 3); shelf(x + 1, x + 5, up - 0.4); st.wide = 1.3; through(tl); exit(tl.pos, 0);
    },
    screw: function () {   // an Archimedes screw
      var a = rnd(0.6, 0.8), L = rnd(8, 11), o = [1.6, -0.1, 0], ax = [Math.cos(a), Math.sin(a), 0], e = vmad(o, ax, L), tl = track([0, 0, 0]).line(o, st.v0), t1 = tl.now, i; shelf(-0.3, 1.3, 0); tl.to(e, L / 2.6, function (u) { return u; }); var t2 = tl.now;
      glass(function () { tube(B, line3(vmad(o, ax, -0.6), vmad(e, ax, 0.6), 30), function () { return 1.0; }, { seg: 20 }); }); var U = [-ax[1], ax[0], 0], oc = vmad(o, U, 0.35);
      withSlot(3, function () { [0.2, 0.5, 0.8].forEach(function (f) { ring(vmad(mix3(o, e, f), U, 0), U, ZA, 1.04, 0.09, { seg: 6 }); post(vmad(mix3(o, e, f), U, -1.05)); }); });
      B.slot = RED; mv(function (t) { return rotAbout(oc, ax, (t > 0 ? clamp(t, 0, t2 + 1) : 0) * 2.6 / 1.3 * Math.PI * 2 * -1 + animT * 0.4); }, function () { var c = [], n = Math.round((L + 0.8) / 1.3 * 20); for (i = 0; i <= n; i++) c.push(vadd(vmad(oc, ax, -0.4 + (L + 0.8) * i / n), vmul(around(U, ZA, i / 20 * Math.PI * 2), 0.52))); tube(B, c, function () { return 0.075; }, { seg: 5 }); B.slot = 0; rod(vmad(oc, ax, -0.5), vmad(oc, ax, L + 1.4), 0.1); var g = vmad(oc, ax, L + 1.5); ring(g, U, ZA, 0.7, 0.12, { seg: 6 }); for (i = 0; i < 10; i++) { var d = around(U, ZA, i * Math.PI / 5); box(B, vmad(g, d, 0.86), d, ax, vcross(d, ax), [0.12, 0.1, 0.1], 0); if (i % 2) rod(g, vmad(g, d, 0.7), 0.06); } });
      on(t1, o, 'whir'); on(t1 + 1.6, mix3(o, e, 0.5), 'whir', { v: 0.8 }); var ex = e[0] + 1.6; tl.fly([ex, e[1] - 0.3, 0], 0.35); on(tl.now, tl.pos, 'tock'); tl.line([ex + 3.5, e[1] - 0.3, 0], 3); shelf(ex - 0.7, ex + 3.5, e[1] - 0.3); st.wide = 1.25; through(tl); exit(tl.pos, 0);
    },
    wheel: function () {   // a wheel of teacups
      var Rw = rnd(3, 4), n = 8, a0 = Math.PI + 0.5, c = [1.4 + Rw * Math.cos(0.5), Rw * Math.sin(0.5) + 0.15, 0], tl = track([0, 0, 0]), t1, t2, tot = Math.PI + 0.5 - 0.35, i;
      function th(t) { return tot * sm((t - t1) / 3.4); }
      function cupAt(t, i) { var a = a0 + i * Math.PI * 2 / n - th(t); return [c[0] + Math.cos(a) * Rw, c[1] + Math.sin(a) * Rw, 0]; }
      t1 = 0; var c0 = cupAt(-1, 0); shelf(-0.3, c0[0] - 0.95, 0); tl.line([c0[0] - 0.8, 0, 0], st.v0).fly([c0[0], c0[1] - 0.1, 0], 0.55); t1 = tl.now; on(t1, c0, 'clink'); tl.add(3.4, function (u) { var q = cupAt(t1 + u * 3.4, 0); return [q[0], q[1] - 0.1, q[2]]; }); t2 = tl.now;
      B.slot = 0; mv(function (t) { return rotAbout(c, ZA, -th(t)); }, function () { [-0.95, 0.95].forEach(function (z) { ring(vmad(c, ZA, z), XA, YA, Rw, 0.11, { seg: 6 }); for (var k = 0; k < n; k++) rod(vmad(c, ZA, z), vadd(vmad(c, ZA, z), vmul(around(XA, YA, a0 + k * Math.PI * 2 / n), Rw)), 0.07); }); for (var k = 0; k < n; k++) { var d = vadd(c, vmul(around(XA, YA, a0 + k * Math.PI * 2 / n), Rw)); rod(vmad(d, ZA, -0.95), vmad(d, ZA, 0.95), 0.05); } });
      for (i = 0; i < n; i++) (function (i) { B.slot = [PORC, RED, YELLOW, BLUE, PINK, LEAF][i % 6]; mv(function (t) { var q = cupAt(t, i), tp = i ? 0 : -1.5 * sm((t - t2) / 0.3) * (1 - sm((t - t2 - 1.4) / 0.6)); return mmul(shift(q), rotAbout([0, 0, 0], ZA, tp + 0.05 * Math.sin(animT * 2 + i))); }, function () { lathe(B, [0, -0.72, 0], YA, [{ len: 0.7, r0: 0.35, r1: 0.76, bulge: 0.1, cap1: false }], 0, 20); ring([0, -0.02, 0], XA, ZA, 0.76, 0.05, { seg: 6 }); ring([-0.82, -0.32, 0], XA, YA, 0.2, 0.055, { seg: 5 }); }); })(i);
      withSlot(1, function () { [-1, 1].forEach(function (s) { rod(vmad(c, ZA, s * 1.2), [c[0] - 1.6, c[1] - Rw - 1.6, s * 1.5], 0.14); rod(vmad(c, ZA, s * 1.2), [c[0] + 1.6, c[1] - Rw - 1.6, s * 1.5], 0.14); post([c[0], c[1] - Rw - 1.6, s * 1.5]); rod([c[0] - 1.6, c[1] - Rw - 1.6, s * 1.5], [c[0] + 1.6, c[1] - Rw - 1.6, s * 1.5], 0.14); }); lathe(B, vmad(c, ZA, -1.3), ZA, [{ len: 2.6, r0: 0.24, r1: 0.24 }], 0, 16); });
      var q = tl.pos, ey = q[1] - 0.9, ex = q[0] + 1.6; tl.wait(0.12).fly([ex, ey, 0], 0.25); on(tl.now, tl.pos, 'tock'); on(t1 + 1.2, c, 'whir', { v: 0.5 }); tl.line([ex + 3.2, ey, 0], 3.5); shelf(ex - 0.6, ex + 3.2, ey); st.wide = 1.35; through(tl); exit(tl.pos, 0);
    },
    train: function () {   // the ball rides in a wagon
      var L = rnd(11, 16), tl = track([0, 0, 0]).line([1, 0, 0], st.v0), w0 = 2.4, y0 = -0.55, t1, t2, i; shelf(-0.3, 1.1, 0); tl.fly([w0, y0, 0], 0.2); t1 = tl.now; tl.wait(0.45); var ta = tl.now; tl.to([w0 + L, y0, 0], L / 4.2, function (u) { return u < 0.15 ? u * u / 0.15 * 0.54 : u > 0.85 ? 1 - (1 - u) * (1 - u) / 0.15 * 0.54 : 0.081 + (u - 0.15) / 0.7 * 0.838; }); t2 = tl.now;
      function sx(t) { return tl.at(clamp(t, t1, t2))[0] - w0; }
      var yr = y0 - 1.0; withSlot(3, function () { [-0.45, 0.45].forEach(function (z) { rod([w0 - 1.2, yr, z], [w0 + L + 4.6, yr, z], 0.07); }); }); withSlot(WOOD, function () { for (var x = w0 - 1; x < w0 + L + 4.6; x += 0.8) box(B, [x, yr - 0.12, 0], XA, YA, ZA, [0.13, 0.06, 0.8], 0); }); for (i = 0; i < 3; i++) post([w0 + (L + 3) * (i + 0.4) / 3, yr - 0.2, 0]);
      function wheels(x, r, n) { B.slot = 7; for (var k = 0; k < n; k++) [-1, 1].forEach(function (s) { lathe(B, [x + k * 1.0, yr + r + 0.05, s * 0.5 - 0.06], ZA, [{ len: 0.12, r0: r, r1: r }], 0, 14); }); }
      mv(function (t) { return shift([sx(t), 0, 0]); }, function () {
        var x = w0 + 2.4, y = yr + 0.5; B.slot = RED; box(B, [x + 0.3, y, 0], XA, YA, ZA, [1.15, 0.14, 0.6], 0); box(B, [x - 0.45, y + 0.75, 0], XA, YA, ZA, [0.4, 0.65, 0.55], 0); B.slot = YELLOW; box(B, [x - 0.45, y + 1.48, 0], XA, YA, ZA, [0.55, 0.08, 0.68], 0); B.slot = LEAF; lathe(B, [x - 0.1, y + 0.55, 0], XA, [{ len: 1.35, r0: 0.44, r1: 0.44 }, { len: 0.12, r0: 0.5, r1: 0.4 }], 0, 20); B.slot = 0; lathe(B, [x + 0.95, y + 0.95, 0], YA, [{ len: 0.45, r0: 0.14, r1: 0.14 }, { len: 0.22, r0: 0.17, r1: 0.28 }], 0, 14); sphere(B, [x + 0.4, y + 1.02, 0], 0.17, 0, 8, 10); wheels(x - 0.4, 0.28, 3); B.slot = 0; rod([w0 + 0.8, y, 0], [x - 0.8, y, 0], 0.05);
      });
      var hx = w0 + 0.95; B.slot = BLUE; mv(function (t) { var tp = -0.75 * sm((t - t2 - 0.25) / 0.3) * (1 - sm((t - t2 - 1.8) / 0.5)); return mmul(shift([sx(t), 0, 0]), rotAbout([hx, y0 - 0.55, 0.7], XA, 0 - tp)); }, function () { box(B, [w0, y0 - 0.58, 0], XA, YA, ZA, [0.85, 0.07, 0.66], 0); [-1, 1].forEach(function (s) { box(B, [w0 + s * 0.85, y0 - 0.25, 0], XA, YA, ZA, [0.06, 0.36, 0.66], 0); }); box(B, [w0, y0 - 0.25, -0.66], XA, YA, ZA, [0.85, 0.36, 0.06], 0); box(B, [w0, y0 - 0.42, 0.66], XA, YA, ZA, [0.85, 0.14, 0.06], 0); wheels(w0 - 0.5, 0.25, 2); });
      on(t1, [w0, y0, 0], 'clunk'); on(ta, [w0 + 2, 0, 0], 'choo', { v: 1.4 }); for (i = 0; i < 16; i++) (function (s) { on(ta + s, [w0 + 3.35 + sx(ta + s), yr + 2.3, 0], i % 2 ? 'chug' : null, { k: 0, n: 3, d: YA, v: 0.6 }); })((t2 - ta) * i / 16); on(t2, [w0 + L, 0, 0], 'choo');
      var xe = w0 + L, ye = y0 - 1.5; tl.wait(0.4).to([xe, y0 - 0.15, 0.75], 0.3, function (u) { return u * u; }).fly([xe, ye, 1.9], 0.02); on(tl.now, tl.pos, 'tock');
      var c = resample(catmull([[xe, ye, 1.9], [xe + 1.2, ye - 0.15, 2.7], [xe + 3, ye - 0.4, 2.9], [xe + 6.5, ye - 0.8, 2.9]], 10), 0.25); tl.roll(c, 2.5); rails(c, { tie: RED }); withSlot(WOOD, function () { box(B, [xe, ye - 0.62, 1.8], XA, YA, ZA, [0.9, 0.08, 0.75], 0); }); st.wide = 1.15; through(tl); exit(tl.pos, 0);
    },
    toaster: function () {   // drops in like a slice of bread, and pops
      var x = 3.7, up = rnd(3, 5.5), tl = track([0, 0, 0]).line([1.3, 0, 0], st.v0), k; shelf(-0.3, 1.7, 0); tl.fly([x, -0.45, 0], 0.7); on(tl.now, tl.pos, 'clunk'); tl.wait(0.15); var t1 = tl.now; tl.to([x, -1.25, 0], 0.25); var td = tl.now; on(td, [x, -1, 0], 'click', { v: 1.4 }); tl.wait(1.5); var t2 = tl.now;
      for (k = 0; k < 4; k++) on(td + 0.3 + k * 0.33, [x, 0, 0], 'tick');
      withSlot(3, function () { [-1, 1].forEach(function (s) { box(B, [x, -1.35, s * 0.98], XA, YA, ZA, [1.55, 1.0, 0.3], 0); box(B, [x + s * 1.35, -1.35, 0], XA, YA, ZA, [0.3, 0.98, 0.7], 0); tube(B, [[x - 1.55, -0.35, s * 0.98], [x, -0.35, s * 0.98], [x + 1.55, -0.35, s * 0.98]], function () { return 0.3; }, { seg: 12 }); }); });
      withSlot(RED, function () { box(B, [x, -2.42, 0], XA, YA, ZA, [1.75, 0.1, 1.4], 0); [[0.6, -1], [0.95, 1]].forEach(function (q) { lathe(B, [x - 0.8 + q[0], -1.5, 1.27], ZA, [{ len: 0.14, r0: 0.2, r1: 0.17 }], 0, 14); }); }); [-1, 1].forEach(function (s) { post([x + s * 1.1, -2.5, 0]); });
      function dn(t) { return sm((t - t1) / 0.25) * (1 - sm((t - t2) / 0.07)); }
      B.slot = RED; mv(function (t) { return shift([0, -0.85 * dn(t), 0]); }, function () { box(B, [x + 1.85, -0.75, 0], XA, YA, ZA, [0.25, 0.12, 0.35], 0); });
      var gl = mv(function (t) { gl.hide = t < td || t > t2 + 0.3; return IDENT; }, function () { [-1, 1].forEach(function (s) { for (var i = 0; i < 4; i++) rod([x - 1.0, -0.85 - i * 0.35, s * 0.62], [x + 1.0, -0.85 - i * 0.35, s * 0.62], 0.05, 3); }); rod([x - 1.2, -0.28, 0.6], [x + 1.2, -0.28, 0.6], 0.04, 3); rod([x - 1.2, -0.28, -0.6], [x + 1.2, -0.28, -0.6], 0.04, 3); });
      [-1, 1].forEach(function (s) { B.slot = TERRA; mv(function (t) { var a = t - t2, h = a > 0 ? 6.5 * a - 9 * a * a : 0; if (a > 0.72) h = 0; return mmul(shift([0, -0.75 * dn(t) + Math.max(0, h) * (s > 0 ? 1.7 : 1.3), 0]), rotAbout([x, 0, s * 0.98], YA, a > 0 && a < 0.72 ? a / 0.72 * Math.PI * 2 : 0)); }, function () { box(B, [x, -0.15, s * 0.98], XA, YA, ZA, [0.8, 0.6, 0.1], 0); [-0.4, 0.4].forEach(function (d) { lathe(B, [x + d, 0.42, s * 0.98 - 0.1], ZA, [{ len: 0.2, r0: 0.44, r1: 0.44 }], 0, 18); }); B.slot = YELLOW; box(B, [x + 0.1, 0.05, s * 0.98 + 0.11], XA, YA, ZA, [0.24, 0.2, 0.03], 0); }); });
      on(t2, [x, 0, 0], 'boing', { v: 1.5, k: 0, n: 26 }); on(t2, [x, 0, 0], 'ding'); var ex = x + 6.5; tl.fly([ex, up, 0], 1.6); on(tl.now, tl.pos, 'tock'); tl.line([ex + 3.5, up, 0], 4); shelf(ex - 1, ex + 3.5, up); st.wide = 1.3; through(tl); exit(tl.pos, 0);
    },
    catapult: function () {   // rolls into the spoon, and over it goes
      var pv = [6, -0.4, 0], L = 3.7, f0 = -0.28, f1 = 1.3, up = rnd(2.5, 5), far = rnd(9, 12), tl = track([0, 0, 0]).line([1, 0, 0], st.v0), i; shelf(-0.3, 1.3, 0);
      function sp(f) { return [pv[0] - L * Math.cos(f) + 0.58 * Math.sin(f), pv[1] + L * Math.sin(f) + 0.58 * Math.cos(f), 0]; }
      tl.fly(sp(f0), 0.35); on(tl.now, tl.pos, 'clunk'); var ta = tl.now; tl.wait(1.0); var t1 = tl.now, d = 0.34; for (i = 0; i < 3; i++) on(ta + 0.25 + i * 0.25, pv, 'tick'); on(t1, pv, 'snap', { v: 1.3 }); tl.add(d, function (u) { return sp(f0 + (f1 - f0) * u * u); }); var t2 = tl.now; on(t2, tl.pos, 'whoosh');
      function an(t) { var u = (t - t1) / d; return u <= 0 ? f0 - 0.05 * sm((t - ta) / 0.8) * (u < 0 ? 1 : 0) * 0 : u < 1 ? f0 + (f1 - f0) * u * u : f1 + 0.45 * (1 - Math.exp(-(t - t2) * 9)) + 0.12 * Math.exp(-(t - t2) * 2) * Math.sin((t - t2) * 11); }
      B.slot = WOOD; mv(function (t) { return rotAbout(pv, ZA, -an(t)); }, function () { box(B, [pv[0] - 0.7, pv[1], 0], XA, YA, ZA, [2.5, 0.13, 0.2], 0); B.slot = 0; lathe(B, [pv[0] - L, pv[1] - 0.1, 0], YA, [{ len: 0.12, r0: 0.3, r1: 0.55 }, { len: 0.34, r0: 0.55, r1: 0.72, cap0: false, cap1: false }], 0, 22); ring([pv[0] - L, pv[1] + 0.36, 0], XA, ZA, 0.72, 0.06, { seg: 6 }); B.slot = 3; ring([pv[0] - 0.6, pv[1], 0], YA, ZA, 0.26, 0.05, { seg: 5 }); });
      B.slot = 7; mv(function (t) { var a = an(t), q = [pv[0] + 1.75 * Math.cos(a), pv[1] - 1.75 * Math.sin(a), 0]; return shift(q); }, function () { rod([0, 0, 0], [0, -0.5, 0], 0.07); box(B, [0, -1.0, 0], XA, YA, ZA, [0.6, 0.5, 0.5], 0); B.slot = YELLOW; [-1, 1].forEach(function (s) { box(B, [0, -1.0, s * 0.505], XA, vnorm([1, 1, 0]), ZA, [0.12, 0.3, 0.01], 0); }); });
      withSlot(RED, function () { [-1, 1].forEach(function (s) { rod([pv[0], pv[1], s * 0.75], [pv[0] - 1.5, -2.9, s * 1.2], 0.14); rod([pv[0], pv[1], s * 0.75], [pv[0] + 1.5, -2.9, s * 1.2], 0.14); rod([pv[0] - 1.5, -2.9, s * 1.2], [pv[0] + 1.5, -2.9, s * 1.2], 0.12); post([pv[0], -2.95, s * 1.2]); }); B.slot = 0; lathe(B, vmad(pv, ZA, -0.95), ZA, [{ len: 1.9, r0: 0.18, r1: 0.18 }], 0, 14); }); withSlot(PORC, function () { tube(B, [0, 1, 2, 3, 4, 5, 6].map(function (k) { return [pv[0] - 1.5 + k * 0.5, -2.9, 0]; }), function () { return 0.1; }, { seg: 6 }); [-1.5, 1.5].forEach(function (q) { rod([pv[0] + q, -2.9, -1.2], [pv[0] + q, -2.9, 1.2], 0.1); }); });
      var ex = pv[0] + far; tl.fly([ex, up, 0], rnd(1.6, 2.6)); on(tl.now, tl.pos, 'boing', { v: 0.8 }); var tn = tl.now;   // a net to land in
      withSlot(BLUE, function () { ring([ex, up + 0.35, 0], XA, ZA, 1.35, 0.1, { seg: 7 }); }); B.slot = PORC; mv(function (t) { var a = t - tn; return scaleAt([ex, up + 0.35, 0], [1, a > 0 ? 1 + 0.35 * Math.exp(-a * 4) * Math.cos(a * 14) : 1, 1]); }, function () { for (var i = 0; i < 14; i++) { var g = i / 14 * Math.PI * 2; [-1, 1].forEach(function (s) { tube(B, [0, 1, 2, 3, 4].map(function (k) { var u = k / 4; return vadd([ex, up + 0.35 - 0.95 * Math.sin(u * 1.57), 0], vmul(around(XA, ZA, g + s * u * 0.5), 1.35 - 0.85 * u * u)); }), function () { return 0.028; }, { seg: 4 }); }); } ring([ex, up - 0.6, 0], XA, ZA, 0.5, 0.05, { seg: 5 }); });
      [-1, 1].forEach(function (s) { withSlot(BLUE, function () { rod([ex, up + 0.35, s * 1.35], [ex, up - 1.4, s * 1.35], 0.09); }); post([ex, up - 1.4, s * 1.35]); });
      tl.wait(0.25).fly([ex + 2.4, up - 0.3, 0], 0.9); on(tl.now, tl.pos, 'tock'); tl.line([ex + 5.5, up - 0.3, 0], 3.5); shelf(ex + 1.6, ex + 5.5, up - 0.3); st.wide = 1.45; through(tl); exit(tl.pos, 0);
    },
    bowling: function () {   // strike!
      var y = -1.3, c = resample(catmull([[0, 0, 0], [1, 0, 0], [2.4, -0.55, 0], [3.8, y, 0], [5, y, 0]], 10), 0.2), tl = track([0, 0, 0]).roll(c, st.v0), xp = 9.5, x1 = 17, i, r, j, pins = []; rails(c.slice(0, -4), { nopost: true }); post([0.8, -0.6, 0]); tl.line([x1, y, 0], Math.max(6.5, tl.v)); shelf(4.4, x1, y, { w: 2.1 }); on(0.6, [3, y, 0], 'whir', { v: 0.5 });
      withSlot(RED, function () { [-1, 1].forEach(function (s) { for (i = 0; i < 3; i++) { var q = [6.6 + (2 - Math.abs(i - 1)) * 0.3, y - 0.49, (i - 1) * 0.7]; if (s > 0) box(B, q, vnorm([1, 0, 0.5]), YA, vnorm([-0.5, 0, 1]), [0.26, 0.012, 0.07], 0); } }); });
      function when(x) { var a = 0, b = tl.now; for (var n = 0; n < 24; n++) { var m = (a + b) / 2; if (tl.at(m)[0] < x) a = m; else b = m; } return b; }
      for (r = 0; r < 4; r++) for (j = 0; j <= r; j++) pins.push([xp + r * 0.78, (j - r / 2) * 0.92, r]);
      pins.forEach(function (p, i) { var s = p[1] ? Math.sign(p[1]) : i % 2 ? 1 : -1, t0 = when(p[0] - 0.65) + Math.abs(p[1]) * 0.09, zt = s * rnd(1.35, 1.85) - p[1], xt = rnd(0.3, 1.5), ax = vnorm([s * 0.9 + rnd(-0.3, 0.3), 0, -0.7]), sp = rnd(0.9, 1.3), hop = rnd(0.5, 1.7);
        var o = [p[0], y - 0.5, p[1]]; B.slot = PORC; mv(function (t) { var u = clamp((t - t0) / 0.75, 0, 1), e = 1 - (1 - u) * (1 - u), roll = 1.5 + 2 * Math.PI * (i % 3 === 0 ? 1 : 0); return u <= 0 ? IDENT : mmul(shift([xt * e, hop * 4 * u * (1 - u) + 0.2 * Math.min(1, u * 3), zt * e]), rotAbout(o, vnorm([ax[0], 0, ax[2]]), Math.min(1, u * sp) * roll)); }, function () { lathe(B, o, YA, [{ len: 0.5, r0: 0.15, r1: 0.28 }, { len: 0.42, r0: 0.28, r1: 0.12 }, { len: 0.12, r0: 0.12, r1: 0.12 }], 0, 16); sphere(B, vadd(o, [0, 1.2, 0]), 0.19, 0, 10, 14); B.slot = RED; ring(vadd(o, [0, 0.96, 0]), XA, ZA, 0.125, 0.035, { seg: 6 }); });
        on(t0, o, i % 2 ? 'knock' : 'clunk', { f: 420 + i * 45, v: 1.1 }); });
      var ts = when(xp + 2.6), ax2 = 13.6; on(ts, [ax2, 1, 0], 'chime', { v: 1.3, k: 1, n: 30 }); withSlot(BLUE, function () { [-1, 1].forEach(function (s) { rod([ax2, y - 0.6, s * 2.25], [ax2, 1.4, s * 2.25], 0.14); post([ax2, y - 0.6, s * 2.25]); }); tube(B, line3([0, 0, 0], [1, 0, 0], 16).map(function (q) { var g = q[0] * Math.PI; return [ax2, 1.4 + Math.sin(g) * 1.5, 2.25 * Math.cos(g)]; }), function () { return 0.16; }, { seg: 8 }); });
      [0, 1].forEach(function (h) { var m = mv(function (t) { m.hide = t < ts || (t < ts + 4 && Math.floor(t * 6) % 2 === h); return IDENT; }, function () { for (var k = h; k <= 12; k += 2) { var g = k / 12 * Math.PI; sphere(B, [ax2 - 0.18, 1.4 + Math.sin(g) * 1.5, 2.25 * Math.cos(g)], 0.13, 3, 6, 8); } }); });
      st.wide = 1.2; through(tl); exit(tl.pos, 0);
    },
    pinball: function () {   // bumpers, bells and a flick of the flipper
      var up = rnd(1.6, 3), x0 = 6.4, wd = 4.6, tl = track([0, 0, 0]).line([1.2, 0, 0], st.v0), C = [[4.6, -1.7, RED], [8.4, -1.1, BLUE], [6.5, 1.1, YELLOW]], hits = [[], [], []], R1 = 0.85, i; shelf(-0.2, 1.4, 0);
      withSlot(WOOD, function () { box(B, [x0, -0.6, -0.95], XA, YA, ZA, [wd, 3.7, 0.12], 0); }); withSlot(st.trim, function () { [[-wd, -4.3, -wd, -1.0], [-wd, 3.1, wd, 3.1], [wd, -4.3, wd, 0.2], [-wd, 1.3, -wd, 3.1]].forEach(function (q) { rod([x0 + q[0], q[1], -0.5], [x0 + q[2], q[3], -0.5], 0.16); }); }); withSlot(LEAF, function () { box(B, [x0, -0.6, -0.82], XA, YA, ZA, [wd - 0.3, 3.4, 0.02], 0); }); withSlot(YELLOW, function () { for (i = 0; i < 9; i++) { var g = i * 0.7; lathe(B, [x0 + Math.cos(g) * (2 + i * 0.17), -0.4 + Math.sin(g) * (1.6 + i * 0.12), -0.8], ZA, [{ len: 0.02, r0: 0.13, r1: 0.13 }], 0, 5); } }); post([x0 - 2, -4.3, -0.95]); post([x0 + 2, -4.3, -0.95]);
      function bump(k, a, h) { var q = [C[k][0] + Math.cos(a) * (R1 + 0.5), C[k][1] + Math.sin(a) * (R1 + 0.5), 0]; tl.fly(q, h); hits[k].push(tl.now); on(tl.now, q, k === 2 ? 'ding' : 'blip', { v: 1.3, k: 1, n: 10 }); }
      bump(0, 1.15, 0.5); bump(1, 2.5, 0.5); bump(2, -1.4, 0.02); bump(1, 1.9, 0.05); bump(0, 0.7, 0.5);
      C.forEach(function (c, k) { B.slot = c[2]; mv(function (t) { var e = 0; hits[k].forEach(function (h) { if (t >= h) e = Math.exp(-(t - h) * 9); }); return scaleAt([c[0], c[1], 0], [1 + e * 0.16, 1 + e * 0.16, 1]); }, function () { lathe(B, [c[0], c[1], -0.82], ZA, [{ len: 0.7, r0: 0.55, r1: 0.55 }, { len: 0.45, r0: 0.7, r1: R1 }, { len: 0.16, r0: R1, r1: 0.6 }], 0, 26); B.slot = PORC; ring([c[0], c[1], -0.1], XA, YA, 0.62, 0.09, { seg: 6 }); lathe(B, [c[0], c[1], 0.48], ZA, [{ len: 0.03, r0: 0.4, r1: 0.4 }], 0, 5); });
        var m = mv(function (t) { m.hide = !hits[k].some(function (h) { return t >= h && t < h + 0.3; }); return IDENT; }, function () { ring([c[0], c[1], 0.3], XA, YA, R1 * 0.92, 0.12, { seg: 8, mat: 3 }); }); });
      var fl = [7.05, -3.0, 0]; tl.fly(fl, 0.1); tl.wait(0.12); var tf = tl.now; on(tf, fl, 'clunk', { v: 1.4 }); on(tf, fl, 'whoosh', { v: 0.6 });
      [[8.5, 1], [4.3, -1]].forEach(function (q) { var p = [q[0], -3.1, 0], s = q[1]; B.slot = RED; mv(function (t) { var u = t - tf, k = u < 0 ? 0 : u < 0.07 ? u / 0.07 : Math.max(0, 1 - (u - 0.25) * 5); return rotAbout(p, ZA, -s * (Math.min(1, k) * 0.95 - 0.3)); }, function () { tube(B, [p, [p[0] - s * 0.9, p[1], 0], [p[0] - s * 1.8, p[1], 0]], function (i) { return 0.3 - i * 0.05; }, { seg: 12 }); sphere(B, p, 0.32, 0, 10, 14); sphere(B, [p[0] - s * 1.8, p[1], 0], 0.2, 0, 8, 12); }); withSlot(0, function () { rod([p[0], p[1], -0.9], [p[0], p[1], 0.35], 0.12); }); });
      var ex = x0 + wd + 2.2; tl.fly([ex, up, 0], 1.0); on(tl.now, tl.pos, 'tock'); tl.line([ex + 3.5, up, 0], 4); shelf(ex - 0.9, ex + 3.5, up); st.wide = 1.35; through(tl); look3(0, function (t) { var q = tl.at(t); return mix3(q, [x0, -0.4, 0], t < tf ? 0.55 * sm((t - 0.3) / 0.9) : 0.55 * (1 - sm((t - tf) / 0.8))); }); exit(tl.pos, 0);
    },
    funnel: function () {   // round and round and down the hole
      var RR = rnd(3.3, 4), D = 3.7, c = [2.6, 0, RR - 0.5], turns = 3.5, i, P = [], n = 190; function sy(r) { return -0.5 - D * Math.pow(clamp(1 - (r - 0.55) / (RR - 0.55), 0, 1), 2.4); }
      for (i = 0; i <= n; i++) { var u = i / n, r = (RR - 0.5) * (1 - u) + 0.12 * u, a = -Math.PI / 2 + turns * Math.PI * 2 * (0.55 * u + 0.45 * u * u); P.push([c[0] + Math.cos(a) * r, sy(r + 0.3) + 0.5 - 0.5 * Math.max(0, u - 0.93), c[2] + Math.sin(a) * r]); }
      var tl = track([0, 0, 0]).line([c[0] - 0.4, 0, 0], st.v0); P = P.filter(function (p, i) { return i > 1; }); tl.to(P[0], 0.12, function (u) { return u; }); on(tl.now, tl.pos, 'clink'); var t0 = tl.now; tl.roll(P, 7, 10.5); var t1 = tl.now; shelf(-0.3, c[0] - 0.9, 0, { w: 0.6 });
      for (i = 0; i < 7; i++) on(t0 + (t1 - t0) * (0.1 + 0.13 * i), c, 'note', { f: 520 + i * 70, v: 0.5 });
      glass(function () { grid(B, 26, 44, function (i, j) { var r = 0.62 + (RR + 0.1 - 0.62) * i / 25, a = j / 44 * Math.PI * 2, e = 0.03, sl = (sy(r + e) - sy(r - e)) / (2 * e), d = [Math.cos(a), 0, Math.sin(a)]; return [vadd(vmad(c, d, r), [0, sy(r) - 0.05, 0]), vnorm([-d[0] * sl, 1, -d[2] * sl]), r, a * r]; }, 0); tube(B, [[c[0], sy(0.62), c[2]], [c[0], -5, c[2]], [c[0], -5.6, c[2]]], function () { return 0.62; }, { seg: 18 }); });
      withSlot(RED, function () { ring(vadd(c, [0, sy(RR) + 0.02, 0]), XA, ZA, RR + 0.1, 0.15, { seg: 9 }); }); withSlot(st.trim, function () { [0.78, 0.55, 0.32].forEach(function (f) { var r = RR * f; ring(vadd(c, [0, sy(r) - 0.14, 0]), XA, ZA, r, 0.05, { seg: 6 }); }); ring(vadd(c, [0, -4.4, 0]), XA, ZA, 0.68, 0.09, { seg: 6 }); ring(vadd(c, [0, -5.6, 0]), XA, ZA, 0.68, 0.09, { seg: 6 });
        for (i = 0; i < 4; i++) { var g = i * Math.PI / 2 + 0.785, d = [Math.cos(g), 0, Math.sin(g)]; tube(B, catmull([vadd(vmad(c, d, RR + 0.1), [0, -0.5, 0]), vadd(vmad(c, d, RR * 0.95), [0, -3, 0]), vadd(vmad(c, d, 1.6), [0, -4.3, 0]), vadd(vmad(c, d, 0.7), [0, -4.4, 0])], 8), function () { return 0.1; }, { seg: 7 }); } });
      var fp = vadd(c, [-0.78, -4.5, 0]); fp.w = 0.22; post(fp); var ye = -7; tl.fly([c[0], ye, c[2]], 0); on(t1, c, 'whoosh', { v: 0.7 }); on(tl.now, tl.pos, 'tock'); tl.fly([c[0] + 1.3, ye, c[2]], 0.25); tl.line([c[0] + 5.5, ye, c[2]], 4); shelf(c[0] - 0.8, c[0] + 5.5, ye, { z: c[2] }); st.drop = true; st.wide = 1.3; through(tl); look3(0, function (t) { return mix3(tl.at(t), vadd(c, [0, -1.4, 0]), 0.75 * sm((t - t0) / 1.2) * (1 - sm((t - t1 + 0.7) / 0.8))); }); exit(tl.pos, 0);
    },
    crane: function () {   // a magnet picks the ball up and carries it over
      var up = rnd(1.5, 5), H = up + 4.6, xa = 2.4, xb = xa + rnd(6, 8), tl = track([0, 0, 0]).line([xa, 0, 0], st.v0), t0 = tl.now, y1 = up + 1.3; shelf(-0.3, xa + 1, 0); withSlot(RED, function () { box(B, [xa + 0.85, -0.2, 0], XA, YA, ZA, [0.1, 0.32, 0.6], 0); });
      tl.wait(0.95); var t1 = tl.now; tl.wait(0.2).to([xa, y1, 0], 0.35 + y1 * 0.2).add((xb - xa) / 3.4, function (u) { var x = xa + (xb - xa) * sm(u); return [x, y1 + 0.12 * Math.sin(u * 9) * (1 - u), 0]; }); tl.to([xb, up + 0.1, 0], 0.55); var t2 = tl.now; tl.fly([xb, up, 0], 0); on(tl.now, tl.pos, 'tock');
      function mag(t) { var x = tl.at(t); if (t < t1) return [xa, 0.62 + (H - 2 - 0.62) * (1 - sm((t - t0 + 0.25) / 1.15)), 0]; if (t < t2) return [x[0], x[1] + 0.62, 0]; return [xb, up + 0.72 + (H - 2 - up - 0.72) * sm((t - t2 - 0.15) / 1.2), 0]; }
      B.slot = RED; mv(function (t) { return shift(mag(t)); }, function () { tube(B, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map(function (k) { var g = k / 12 * Math.PI; return [Math.cos(g) * 0.5, 0.35 + Math.sin(g) * 0.5, 0]; }), function () { return 0.2; }, { seg: 10 }); [-1, 1].forEach(function (s) { B.slot = PORC; lathe(B, [s * 0.5, -0.12, 0], YA, [{ len: 0.48, r0: 0.21, r1: 0.21 }], 0, 14); }); B.slot = 0; ring([0, 1.12, 0], XA, YA, 0.13, 0.05, { seg: 5 }); });
      B.slot = 6; mv(function (t) { var q = mag(t), b = q[1] + 1.2; return frameM(XA, [0, H - 0.3 - b, 0], ZA, [q[0], b, 0]); }, function () { rod([0, 0, 0], [0, 1, 0], 0.045, 1); });
      B.slot = YELLOW; mv(function (t) { return shift([mag(t)[0], H, 0]); }, function () { box(B, [0, 0, 0], XA, YA, ZA, [0.6, 0.28, 0.5], 0); B.slot = 3; [-0.35, 0.35].forEach(function (x) { [-1, 1].forEach(function (s) { lathe(B, [x, 0.32, s * 0.42 - 0.08], ZA, [{ len: 0.16, r0: 0.2, r1: 0.2 }], 0, 14); }); }); });
      withSlot(st.trim, function () { [-0.42, 0.42].forEach(function (z) { rod([xa - 1.4, H + 0.55, z], [xb + 1.4, H + 0.55, z], 0.1); }); [xa - 1.4, xb + 1.4].forEach(function (x, i) { var b = i ? up - 0.9 : -1; [-1, 1].forEach(function (s) { rod([x, H + 0.55, s * 0.42], [x, b, s * 1.5], 0.13); post([x, b, s * 1.5]); }); rod([x, H + 0.55, -0.42], [x, H + 0.55, 0.42], 0.1); }); for (var x = xa - 1; x < xb + 1.4; x += 1.2) rod([x, H + 0.55, -0.42], [x + 0.6, H + 0.55, 0.42], 0.05); });
      on(t0, [xa, H, 0], 'whir', { v: 0.7 }); on(t1, [xa, 0.6, 0], 'clink', { v: 1.3, k: 1, n: 16 }); on(t1, [xa, 0.6, 0], 'zap', { v: 0.7 }); on(t1 + 0.5, [xa, H, 0], 'whir', { v: 0.6 }); on(t2, [xb, up, 0], 'click'); tl.wait(0.25).line([xb + 5, up, 0], 3); shelf(xb - 0.9, xb + 5, up); st.wide = 1.35; through(tl); exit(tl.pos, 0);
    },
    whale: function () {   // a ride up on the spout
      var up = rnd(3.5, 6), wx = 4.6, h = [wx - 0.4, -0.35, 0], tl = track([0, 0, 0]).line([1.2, 0, 0], st.v0); shelf(-0.3, 1.6, 0); tl.fly(h, 0.7); on(tl.now, h, 'boing', { v: 0.7 }); var t0 = tl.now; tl.wait(0.75); var t1 = tl.now, top = up + 0.7; tl.to([h[0], top, 0], 0.8, function (u) { return 1 - Math.pow(1 - u, 2.4); }); var ta = tl.now; tl.add(1.0, function (u) { return [h[0] + 0.1 * Math.sin(u * 12), top + 0.3 * Math.sin(u * Math.PI * 3) * (1 - u), 0]; }); var t2 = tl.now;
      function sw(t) { var a = t - t0; return a < 0 ? 0 : t < t1 ? 0.14 * sm(a / 0.7) : 0.14 * Math.exp(-(t - t1) * 2.2) + 0.02 * Math.sin(t * 20) * (t < t2 ? 1 : 0); }
      B.slot = BLUE; mv(function (t) { var s = sw(t); return scaleAt([wx, -2.9, 0], [1 + s * 0.35, 1 + s * 0.25, 1 + s]); }, function () { ellipsoid(B, [wx, -2.15, 0], XA, YA, ZA, [2.5, 1.35, 1.45], 0, 20, 30); B.slot = PORC; ellipsoid(B, [wx - 0.35, -2.55, 0], XA, YA, ZA, [2.25, 1.08, 1.4], 0, 16, 26); B.slot = BLUE; tube(B, catmull([[wx + 1.7, -2.1, 0], [wx + 2.8, -1.7, 0], [wx + 3.3, -0.7, 0]], 8), function (i) { return 0.8 - i * 0.034; }, { seg: 14 }); [-1, 1].forEach(function (s) { ellipsoid(B, [wx + 3.45, -0.35, s * 0.55], vnorm([1, 0.3, 0]), vnorm([-0.3, 1, 0]), ZA, [0.38, 0.13, 0.7], 0, 8, 14); ellipsoid(B, [wx - 0.5, -2.5, s * 1.5], XA, vnorm([0, 1, s * 0.6]), vnorm([0, -0.6 * s, 1]), [0.65, 0.12, 0.6], 0, 8, 14); }); B.slot = 7; lathe(B, [h[0], -0.92, 0], YA, [{ len: 0.12, r0: 0.45, r1: 0.4 }], 0, 18);
        [-1, 1].forEach(function (s) { B.slot = PORC; sphere(B, [wx - 1.5, -1.75, s * 1.06], 0.28, 0, 10, 14); sphere(B, [wx - 1.62, -1.72, s * 1.27], 0.14, 1, 8, 10); tube(B, catmull([[wx - 2.35, -2.2, s * 0.45], [wx - 1.9, -2.45, s * 1.0], [wx - 1.3, -2.3, s * 1.32]], 8), function () { return 0.045; }, { seg: 5, mat: 1 }); }); });
      B.slot = BLUE; var jet = mv(function (t) { jet.hide = t < t1 || t > t2 + 0.6; var y = t < t2 ? tl.at(t)[1] - 0.45 : top - 0.45 - (top + 0.4) * sm((t - t2) / 0.6), k = 1 + 0.08 * Math.sin(t * 31); return frameM([k, 0, 0], [0, Math.max(0.05, y + 0.85), 0], [0, 0, k], [h[0], -0.85, 0]); }, function () { lathe(B, [0, 0, 0], YA, [{ len: 0.8, r0: 0.26, r1: 0.2 }, { len: 0.2, r0: 0.2, r1: 0.42 }], 0, 16); });
      B.slot = PORC; for (var i = 0; i < 9; i++) (function (i) { var g = i * 2.4, m = mv(function (t) { m.hide = t < t1 + 0.15 || t > t2 + 0.2; var u = (t * 1.5 + i / 9) % 1, y = tl.at(Math.min(t, t2))[1] - 0.4, r = 0.3 + u * 1.0; return shift([h[0] + Math.cos(g) * r, y + 0.45 * u - 2.4 * u * u, Math.sin(g) * r]); }, function () { sphere(B, [0, 0, 0], 0.11, 0, 6, 8); }); })(i);
      withSlot(WOOD, function () { lathe(B, [wx, -3.75, 0], YA, [{ len: 0.2, r0: 2.4, r1: 2.6 }, { len: 1.05, r0: 2.6, r1: 3.0, cap0: false, cap1: false }], 0, 32); }); withSlot(BLUE, function () { lathe(B, [wx, -2.95, 0], YA, [{ len: 0.05, r0: 2.75, r1: 2.75 }], 0, 32); }); withSlot(3, function () { ring([wx, -3.2, 0], XA, ZA, 2.74, 0.08, { seg: 6 }); ring([wx, -2.55, 0], XA, ZA, 3.0, 0.1, { seg: 6 }); }); post([wx, -3.75, 0.4]);
      on(t0 + 0.1, h, 'blub', { v: 1.2 }); on(t1, h, 'whoosh', { v: 1.2, k: 0, n: 24 }); on(t1 + 0.7, h, 'blub'); for (i = 0; i < 9; i++) on(t1 + 0.2 + i * 0.18, [h[0], top - 0.3, 0], null, { k: 2, n: 5 }); var ex = h[0] + 5.5; tl.fly([ex, up, 0], 0.7); on(tl.now, tl.pos, 'tock'); tl.line([ex + 3.5, up, 0], 3.5); shelf(ex - 0.9, ex + 3.5, up); st.wide = 1.4; through(tl); exit(tl.pos, 0);
    },
    frog: function () {   // gulp. burp.
      var xs = 2.3, q = [7.2, 0, 0], tin = track([0, 0, 0]).line([xs, 0, 0], st.v0), t0 = tin.now + 0.55, t1 = t0 + 0.13, t2 = t1 + 0.16, tm = [q[0] - 1.25, 0.65, 0]; shelf(-0.3, xs + 0.9, 0); tin.wait(0.68).to(tm, 0.16, function (u) { return u; });
      var tt = t2 + 0.85, th = tt + 0.5, ts = th + 0.35, i; function turn(t) { return Math.PI * sm((t - tt) / 0.5) - Math.PI * sm((t - ts - 2.2) / 0.6); }
      function puff(t) { return t < t2 ? 0 : t < ts ? 0.2 + 0.05 * Math.sin((t - t2) * 16) * Math.exp(-(t - t2) * 2) + 0.12 * sm((t - th) / 0.35) : -0.1 * Math.exp(-(t - ts) * 5) * Math.cos((t - ts) * 18); }
      B.slot = LEAF; mv(function (t) { var s = puff(t), hop = t > tt && t < th ? 1.1 * Math.sin((t - tt) / 0.5 * Math.PI) : 0; return mmul(mmul(shift([0, hop, 0]), rotAbout(q, YA, turn(t))), scaleAt([q[0], -0.5, 0], [1 + s, 1 + s * 0.6, 1 + s * 1.3])); }, function () {
        ellipsoid(B, [q[0], 0.35, 0], XA, YA, ZA, [1.35, 1.0, 1.15], 0, 18, 26); ellipsoid(B, [q[0] - 0.75, 0.75, 0], XA, YA, ZA, [0.85, 0.55, 0.95], 0, 14, 22); B.slot = YELLOW; ellipsoid(B, [q[0] - 0.42, 0.12, 0], XA, YA, ZA, [1.12, 0.72, 0.9], 0, 14, 20);
        [-1, 1].forEach(function (s) { B.slot = LEAF; ellipsoid(B, [q[0] + 0.55, -0.1, s * 1.05], vnorm([1, 0.35, 0]), vnorm([-0.35, 1, 0]), ZA, [0.85, 0.42, 0.36], 0, 10, 16); ellipsoid(B, [q[0] + 0.1, -0.42, s * 1.35], XA, YA, ZA, [0.7, 0.1, 0.3], 0, 6, 12); tube(B, catmull([[q[0] - 0.6, 0.2, s * 0.85], [q[0] - 0.95, -0.1, s * 1.1], [q[0] - 1.0, -0.42, s * 1.0]], 6), function () { return 0.16; }, { seg: 8 }); ellipsoid(B, [q[0] - 1.15, -0.44, s * 1.0], XA, YA, ZA, [0.35, 0.08, 0.28], 0, 6, 10); sphere(B, [q[0] - 0.75, 1.3, s * 0.52], 0.36, 0, 12, 16); B.slot = PORC; sphere(B, [q[0] - 0.92, 1.36, s * 0.6], 0.27, 0, 10, 14); sphere(B, [q[0] - 1.09, 1.38, s * 0.66], 0.14, 1, 8, 10); B.slot = LEAF; });
        B.slot = RED; tube(B, catmull([[q[0] - 1.0, 0.72, -0.86], [q[0] - 1.48, 0.6, -0.45], [q[0] - 1.6, 0.57, 0], [q[0] - 1.48, 0.6, 0.45], [q[0] - 1.0, 0.72, 0.86]], 6), function () { return 0.05; }, { seg: 6 }); });
      B.slot = PINK; var tg = mv(function (t) { tg.hide = t < t0 || t > t2; var e = t < t1 ? (t - t0) / 0.13 : 1 - (t - t1) / 0.16, a = [q[0] - 1.35, 0.6, 0], b = mix3(a, [xs + 0.45, 0.05, 0], clamp(e, 0.02, 1)), d = vsub(b, a), X = vnorm(d), N = perp(X); return frameM(d, N, vcross(X, N), a); }, function () { tube(B, [[0, 0, 0], [0.5, 0, 0], [1, 0, 0]], function () { return 0.13; }, { seg: 10 }); ellipsoid(B, [0.98, 0, 0], XA, YA, ZA, [0.07, 0.3, 0.3], 0, 8, 12); });
      withSlot(LEAF, function () { lathe(B, [q[0], -0.72, 0], YA, [{ len: 0.12, r0: 2.0, r1: 2.15 }, { len: 0.1, r0: 2.15, r1: 2.05 }], 0, 30); }); withSlot(PINK, function () { for (i = 0; i < 7; i++) { var d = around(XA, ZA, i * 0.898); ellipsoid(B, vadd([q[0] + 0.9, -0.32, 1.72], vmul(d, 0.2)), vnorm(vadd(d, [0, 0.9, 0])), vnorm(vsub(YA, vmul(d, 0.9))), vcross(d, YA), [0.26, 0.05, 0.12], 0, 6, 8); } B.slot = YELLOW; sphere(B, [q[0] + 0.9, -0.24, 1.72], 0.1, 0, 6, 8); }); post([q[0], -0.72, 0]);
      on(t0, tm, 'whoosh', { v: 0.6 }); on(t1, [xs, 0, 0], 'pop', { v: 1.4 }); on(t2, q, 'blub', { v: 1.5 }); on(tt, q, 'boing', { v: 0.7 }); on(th, q, 'clunk', { v: 0.6 }); on(ts, [q[0] + 1.6, 0.7, 0], 'honk', { v: 1.2, k: 2, n: 14 });
      var tl = track([q[0] + 1.4, 0.65, 0]).wait(ts), ex = q[0] + 5.6; tl.fly([ex, 0, 0], 0.9); on(tl.now, tl.pos, 'tock'); tl.line([ex + 4, 0, 0], 5); shelf(ex - 1.2, ex + 4, 0); ball(st.inB, tin, 0, t2); ball(st.inB, tl, ts, tl.now); st.outB = st.inB; st.dur = tl.now; st.v = tl.v; look3(0, tin); look3(t0, [q[0] - 1.6, 0.4, 0]); look3(tt, [q[0], 0.4, 0]); look3(ts, tl); exit(tl.pos, 0);
    },
    trays: function () {   // each tray tips under the ball and pours it onto the next
      var n = pick([3, 5]), x0 = 5, gap = 2.05, hl = 2.35, tl = track([0, 0, 0]).line([1.3, 0, 0], st.v0), i, ps = []; shelf(-0.3, 1.6, 0);
      for (i = 0; i < n; i++) (function (i) {
        var d = i % 2 ? -1 : 1, pv = [x0, -1.7 - i * gap, 0]; ps.push(pv); function an(a) { return 0.09 - 0.42 * sm((a - 0.1) / 0.45) + 0.42 * sm((a - 1.35) / 0.6); }   // back a little, over, and home again
        function at1(s, a) { var g = an(a), X = [d * Math.cos(g), Math.sin(g), 0], N = [-d * Math.sin(g), Math.cos(g), 0]; return vadd(vmad(pv, X, s), vmul(N, 0.62)); }
        tl.fly(at1(-1.75, 0), i ? 0.02 : 0.3); var t0 = tl.now; on(t0, tl.pos, 'clunk', { v: 0.8 }); on(t0 + 0.35, pv, 'squeak', { v: 0.35 }); tl.add(1.05, function (u) { return at1(-1.75 + 4.15 * Math.pow(u, 2.1), u * 1.05); });
        B.slot = [RED, YELLOW, BLUE, LEAF, PINK][i]; mv(function (t) { return rotAbout(pv, ZA, d * an(Math.max(0, t - t0))); }, function () { box(B, vadd(pv, [0, 0.04, 0]), XA, YA, ZA, [hl, 0.08, 0.75], 0); [-1, 1].forEach(function (s) { box(B, vadd(pv, [0, 0.22, s * 0.72]), XA, YA, ZA, [hl, 0.16, 0.05], 0); }); box(B, vadd(pv, [-d * hl, 0.35, 0]), XA, YA, ZA, [0.06, 0.34, 0.75], 0); B.slot = 0; lathe(B, vadd(pv, [0, -0.12, -0.8]), ZA, [{ len: 1.6, r0: 0.14, r1: 0.14 }], 0, 12); });
      })(i);
      var yb = ps[n - 1][1] - 1.6; withSlot(st.trim, function () { [-1, 1].forEach(function (s) { rod([x0, ps[0][1] + 0.9, s * 1.05], [x0, yb - 0.6, s * 1.05], 0.13); sphere(B, [x0, ps[0][1] + 0.95, s * 1.05], 0.2, 0, 8, 12); post([x0, yb - 0.6, s * 1.05]); ps.forEach(function (p) { rod(vadd(p, [0, -0.12, s * 0.75]), vadd(p, [0, -0.12, s * 1.05]), 0.13); }); }); });
      tl.fly([x0 + hl + 1.2, yb, 0], 0.02); on(tl.now, tl.pos, 'tock'); tl.line([x0 + hl + 5, yb, 0], 4); shelf(x0 + hl - 0.2, x0 + hl + 5, yb); st.drop = true; st.wide = 1.2; through(tl); exit(tl.pos, 0);
    },
    conveyor: function () {   // going up, with ducks
      var a = rnd(0.45, 0.62), L = rnd(8, 11), ax = [Math.cos(a), Math.sin(a), 0], U = [-ax[1], ax[0], 0], o = [2.5, -0.5, 0], r = 0.5, v = 2.7, tl = track([0, 0, 0]).line([1.3, 0, 0], st.v0), i; shelf(-0.3, 1.5, 0); tl.fly(o, 0.3); var t1 = tl.now; on(t1, o, 'clunk'); tl.to(vmad(o, ax, L), L / v, function (u) { return u; }); var t2 = tl.now;
      var b0 = vmad(o, U, -0.5 - r - 0.08), b1 = vmad(b0, ax, L), P = 2 * L + 2 * Math.PI * r, n = Math.round(P / 1.75); b0 = vmad(b0, ax, -0.1); L += 0.1; P = 2 * L + 2 * Math.PI * r;
      function belt(s) { s = ((s % P) + P) % P; var c, d; if (s < L) return [vmad(vmad(b0, ax, s), U, r), ax, U]; s -= L; if (s < Math.PI * r) { c = s / r; d = vadd(vmul(U, Math.cos(c)), vmul(ax, Math.sin(c))); return [vmad(b1, d, r), vcross(d, ZA), d]; } s -= Math.PI * r; if (s < L) return [vmad(vmad(b1, ax, -s), U, -r), vmul(ax, -1), vmul(U, -1)]; c = (s - L) / r; d = vadd(vmul(U, -Math.cos(c)), vmul(ax, -Math.sin(c))); return [vmad(b0, d, r), vcross(d, ZA), d]; }
      withSlot(6, function () { var q = []; for (i = 0; i <= 90; i++) q.push(belt(i / 90 * P)); [-0.6, -0.3, 0, 0.3, 0.6].forEach(function (z) { tube(B, q.map(function (b) { return vmad(b[0], ZA, z); }), function () { return 0.075; }, { seg: 5 }); }); }); withSlot(7, function () { box(B, vmad(vmad(b0, ax, L / 2), U, 0), ax, U, ZA, [L / 2, r * 0.75, 0.6], 0); });
      withSlot(st.trim, function () { [-1, 1].forEach(function (s) { rod(vmad(b0, ZA, s * 0.82), vmad(b1, ZA, s * 0.82), 0.12); [0.25, 0.75].forEach(function (f) { var p = vmad(mix3(b0, b1, f), ZA, s * 0.82); rod(p, vadd(p, [0, -1, 0]), 0.1); post(vadd(p, [0, -1, 0])); }); }); });
      [b0, b1].forEach(function (c) { B.slot = 0; mv(function (t) { return rotAbout(c, ZA, -v / r * clamp(t - t1 + 0.4, 0, t2 - t1 + 1.6)); }, function () { [-1, 1].forEach(function (s) { ring(vmad(c, ZA, s * 0.72), XA, YA, 0.42, 0.08, { seg: 6 }); for (var k = 0; k < 3; k++) { var d = around(XA, YA, k * Math.PI / 3); rod(vadd(vmad(c, ZA, s * 0.72), vmul(d, 0.42)), vadd(vmad(c, ZA, s * 0.72), vmul(d, -0.42)), 0.05); } }); rod(vmad(c, ZA, -0.9), vmad(c, ZA, 0.9), 0.12); }); });
      for (i = 0; i < n; i++) (function (i) { B.slot = i % 2 ? YELLOW : RED; mv(function (t) { var s = 0.1 - 0.68 + i * P / n + v * (clamp(t, t1 - 0.4, t2 + 1.2) - t1), q = belt(s); return frameM(q[1], q[2], vcross(q[1], q[2]), q[0]); }, function () { box(B, [0, 0.22, 0], XA, YA, ZA, [0.05, 0.22, 0.68], 0); if (i % 2 === 0 && i > 1) { B.slot = YELLOW; ellipsoid(B, [0.62, 0.36, 0], XA, YA, ZA, [0.4, 0.27, 0.28], 0, 10, 14); sphere(B, [0.88, 0.76, 0], 0.22, 0, 10, 12); B.slot = TERRA; lathe(B, [1.05, 0.73, 0], XA, [{ len: 0.2, r0: 0.1, r1: 0.03 }], 0, 8); B.slot = 6; [-1, 1].forEach(function (s) { sphere(B, [1.0, 0.85, s * 0.14], 0.035, 1, 5, 6); }); } }); })(i);
      on(t1 - 0.3, o, 'whir', { v: 0.8 }); on(t1 + 1.2, vmad(o, ax, 4), 'squeak', { v: 0.8 }); on(t1 + 2.3, vmad(o, ax, 6), 'squeak', { v: 0.8 }); var e = tl.pos, ex = e[0] + 1.9; tl.fly([ex, e[1] - 0.5, 0], 0.3); on(tl.now, tl.pos, 'tock'); tl.line([ex + 3.5, e[1] - 0.5, 0], 3.5); shelf(ex - 0.8, ex + 3.5, e[1] - 0.5); st.wide = 1.2; through(tl); exit(tl.pos, 0);
    },
    /* ---------- steps that climb, dive and turn ---------- */
    plunge: function () {   // a coaster drop
      var a = st.want, D = rnd(7, 11), L = rnd(16, 20), c = course(L, function (u) { return a * sm(u); }, function (u) { return -D * sm((u - 0.1) / 0.62) + 1.3 * Math.sin(Math.PI * clamp((u - 0.7) / 0.3, 0, 1)); });
      rails(c, { tie: YELLOW }); var tl = track(c[0]).roll(c, st.v0, 13); st.drop = true; st.cp = under(c, 5); st.wide = 1.25; through(tl); on(tl.now * 0.35, c[Math.floor(c.length * 0.3)], 'whoosh', { v: 1.2 }); fin(c, a);
    },
    coaster: function () {   // up on a chain, then over the top
      var a = st.want, up = rnd(4.5, 7), H = up + 3, L = rnd(24, 28), c = course(L, function (u) { return a * sm(u); }, function (u) { return H * sm((u - 0.03) / 0.5) - 4.5 * sm((u - 0.56) / 0.22) + 1.5 * sm((u - 0.8) / 0.2); }), k = Math.floor(c.length * 0.56), A = c.slice(0, k + 1), Z = c.slice(k), S1 = [0], i;
      for (i = 1; i < A.length; i++) S1.push(S1[i - 1] + vdist(A[i], A[i - 1])); var pa = { pts: A, S: S1 }, LA = S1[S1.length - 1], v = 5.2, tl = track(c[0]).add(LA / v, function (u) { return pathAt(pa, u * LA).p; }), t1 = tl.now; tl.roll(Z, 2.4, 12);
      rails(c, { tie: RED }); withSlot(6, function () { tube(B, A.map(function (p, i) { var T = vnorm(vsub(A[Math.min(k, i + 1)], A[Math.max(0, i - 1)])), h = Math.hypot(T[0], T[2]) || 1; return vadd(p, [T[0] / h * T[1] * 0.52, -h * 0.52, T[2] / h * T[1] * 0.52]); }), function () { return 0.07; }, { seg: 5 }); });
      B.slot = YELLOW; for (i = 0; i < 12; i++) (function (i) { mv(function (t) { var q = pathAt(pa, (((i / 12 * LA - 0.62 + v * clamp(t, 0, t1 + 1)) % LA) + LA) % LA), N = vnorm(vsub(YA, vmul(q.T, q.T[1]))); return frameM(q.T, N, vcross(q.T, N), vmad(q.p, N, -0.42)); }, function () { box(B, [0, 0.1, 0], XA, YA, ZA, [0.07, 0.22, 0.2], 0); }); })(i);
      for (i = 0; i < 9; i++) on(0.2 + i * t1 / 9, pathAt(pa, i / 9 * LA).p, 'tick', { v: 1.3 }); on(t1 + 0.3, c[k], 'whoosh', { v: 1.2 }); st.cp = under(c, 5); st.wide = 1.35; through(tl); fin(c, a);
    },
    vacuum: function () {   // sucked up a clear tube, once round and out at the top
      var a = st.want, s = a <= 0 ? -1 : 1, r = 2.9, up = rnd(7, 10), tot = Math.PI * 2 + Math.abs(a), c = [2, 0, s * r], P = [], i, n = 96, S1 = [0]; function at1(g) { return [c[0] + r * Math.sin(g), 0, c[2] - s * r * Math.cos(g)]; }
      function yy(g) { var u = g / tot; return up * (0.15 * u * u * u + 0.85 * sm(u)); }
      for (i = 0; i < 6; i++) P.push([i / 3, 0, 0]); for (i = 0; i <= n; i++) { var g = i / n * tot, q = at1(g); q[1] = yy(g); P.push(q); } var D = [Math.cos(a), 0, Math.sin(a)], e = P[P.length - 1]; for (i = 1; i <= 18; i++) P.push(vmad(e, D, i * 0.25));
      for (i = 1; i < P.length; i++) S1.push(S1[i - 1] + vdist(P[i], P[i - 1])); var pa = { pts: P, S: S1 }, L = S1[S1.length - 1], tl = track(P[0]).add(L / 9.5, function (u) { return pathAt(pa, L * (0.35 * u + 0.65 * u * u * (1.6 - 0.6 * u))).p; }); tl.v = 6;
      clearTube(P, true); mast([c[0], up + 1.2, c[2]], -1.6); withSlot(0, function () { for (i = 14; i < P.length - 20; i += 12) rod(vmad(P[i], vnorm([c[0] - P[i][0], 0, c[2] - P[i][2]]), 0.72), [c[0], P[i][1] - 0.5, c[2]], 0.08); });
      B.slot = RED; mv(function (t) { return rotAbout([c[0], up + 1.3, c[2]], YA, 9 * clamp(t, -1, tl.now + 1)); }, function () { for (i = 0; i < 4; i++) { var d = around(XA, ZA, i * Math.PI / 2); ellipsoid(B, vadd(vmad([c[0], up + 1.45, c[2]], d, 0.7), [0, 0, 0]), d, vnorm(vadd(YA, vmul(vcross(d, YA), 0.5))), vnorm(vcross(d, vadd(YA, vmul(vcross(d, YA), 0.5)))), [0.65, 0.05, 0.25], 0, 6, 10); } sphere(B, [c[0], up + 1.5, c[2]], 0.22, 0, 8, 12); });
      on(0, P[0], 'whoosh', { v: 1.3 }); on(tl.now, tl.pos, 'pop', { v: 1.3 }); st.wide = 1.3; through(tl); exit(tl.pos, a);
    },
    pole: function () {   // a gloved hand winds the ball up a barber's pole
      var a = st.want, s = a <= 0 ? -1 : 1, r = 2.7, tot = Math.PI * 4 + Math.abs(a), up = rnd(6.5, 9), c = [2.6, 0, s * r], P = [], i, n = 150, D = [Math.cos(a), 0, Math.sin(a)]; function at1(g) { return [c[0] + r * Math.sin(g), up * g / tot, c[2] - s * r * Math.cos(g)]; }
      for (i = 0; i < 9; i++) P.push([c[0] * i / 9, 0, 0]); for (i = 0; i <= n; i++) P.push(at1(i / n * tot)); var e = P[P.length - 1]; for (i = 1; i <= 14; i++) P.push(vadd(vmad(e, D, i * 0.28), [0, -0.02 * i, 0])); rails(P, { nopost: true, tie: YELLOW }); post([0.6, -0.65, 0]); post(vadd(P[P.length - 3], [0, -0.6, 0]));
      var tl = track([0, 0, 0]).line([c[0], 0, 0], st.v0), t0 = tl.now, d1 = tot * r / 7; tl.add(d1, function (u) { return at1(u * tot); }); var t1 = tl.now; tl.roll(P.slice(-15), 5);
      B.slot = PORC; mv(function (t) { return rotAbout(c, YA, -s * tot * clamp((t - t0) / d1, -0.2, 1.1) + animT * 0.3 * -s); }, function () { lathe(B, [c[0], -1.4, c[2]], YA, [{ len: up + 3.6, r0: 0.75, r1: 0.75 }], 0, 26); [RED, BLUE].forEach(function (sl, k) { B.slot = sl; var q = []; for (i = 0; i <= 120; i++) { var g = i / 120 * (up + 3.4) * 1.1 + k * Math.PI; q.push([c[0] + Math.cos(g) * 0.72, -1.3 + i / 120 * (up + 3.4), c[2] + s * Math.sin(g) * 0.72]); } tube(B, q, function () { return 0.16; }, { seg: 6 }); }); });
      withSlot(0, function () { [-1.75, up + 2.2].forEach(function (y) { lathe(B, [c[0], y, c[2]], YA, [{ len: 0.35, r0: 0.85, r1: 1.05 }, { len: 0.12, r0: 1.05, r1: 0.9 }], 0, 26); }); sphere(B, [c[0], up + 3.1, c[2]], 0.75, 0, 14, 20); }); post([c[0], -1.75, c[2]]);
      function hg(t) { var u = clamp((t - t0) / d1, 0, 1) * tot; return t < t0 ? -1.05 : u - 1.05 * (1 - sm((t - t0) / 0.35)) - 0.9 * sm((t - t1) / 0.5); }
      B.slot = 0; mv(function (t) { var g = hg(t); return mmul(shift([0, up * clamp(g, 0, tot) / tot, 0]), rotAbout(c, YA, -s * g)); }, function () { ring([c[0], 0, c[2]], XA, ZA, 0.92, 0.12, { seg: 8 }); rod([c[0] - 0.35, 0, c[2] - s * 0.85], [c[0] - 0.95, 0, s * 0.35], 0.11); B.slot = PORC; ellipsoid(B, [c[0] - 0.8, 0, 0], XA, YA, ZA, [0.24, 0.42, 0.4], 0, 12, 16); [-0.24, 0, 0.24].forEach(function (y) { tube(B, [[c[0] - 0.85, y + 0.05, -s * 0.2], [c[0] - 0.6, y + 0.05, -s * 0.5], [c[0] - 0.35, y + 0.05, -s * 0.58]], function () { return 0.1; }, { seg: 8 }); }); });
      var ge = Math.abs(a) + 0.76, best = 0, bd = -1; for (i = 0; i < 12; i++) { var m = 9; for (var k = 0; k < 3; k++) [-0.76, ge].forEach(function (x) { var d = Math.abs(((i / 12 * 2.094 + k * 2.094 - x) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI); m = Math.min(m, d); }); if (m > bd) { bd = m; best = i / 12 * 2.094; } }
      withSlot(st.trim, function () { for (var k = 0; k < 3; k++) { var g0 = best + k * 2.094, d = [Math.sin(g0), 0, -s * Math.cos(g0)], b = vmad(c, d, r + 1.05); rod(vadd(b, [0, -1.4, 0]), vadd(b, [0, up + 1.9, 0]), 0.11); sphere(B, vadd(b, [0, up + 1.95, 0]), 0.2, 0, 8, 10); post(vadd(b, [0, -1.4, 0])); rod(vadd(b, [0, up + 1.9, 0]), vadd(vmad(c, d, 0.8), [0, up + 2.4, 0]), 0.09); for (var g = g0; g < tot; g += 2 * Math.PI) { var q = at1(g); rod(vadd(b, [0, q[1] - 0.6, 0]), vadd(q, [0, -0.58, 0]), 0.08); } } });
      for (i = 0; i < 7; i++) on(t0 + i * d1 / 7, at1(i / 7 * tot), 'note', { f: [523, 587, 659, 698, 784, 880, 988][i], v: 0.8 }); on(t0, P[9], 'whir', { v: 0.7 }); st.wide = 1.35; through(tl); exit(tl.pos, a);
    },
    record: function () {   // round once on a giant record
      var a = st.want, s = a <= 0 ? -1 : 1, r = 2.7, x0 = 4.9, y = -0.35, c = [x0, 0, s * r], tot = Math.PI * 2 + Math.abs(a), w = 1.9, i; function at1(g) { return [c[0] + r * Math.sin(g), y, c[2] - s * r * Math.cos(g)]; }
      var tl = track([0, 0, 0]).line([x0 - 2.9, 0, 0], st.v0).fly([x0 - 2.1, y, 0], 0.02).line([x0, y, 0]), t0 = tl.now; tl.add(tot / w, function (u) { return at1(u * tot); }); var t1 = tl.now, e = at1(tot), M = facing(e, a); tl.line(ap(M, [3.3, -0.12, 0]), 5).line(ap(M, [7.2, -0.12, 0])); shelf(-0.3, x0 - 2.9, 0); placed(M, function () { shelf(2.6, 7.2, -0.12); });
      function th(t) { return -s * w * (clamp(t, -1.5, t1 + 1.5) - t0); }
      B.slot = 7; mv(function (t) { return rotAbout(c, YA, th(t)); }, function () { lathe(B, [c[0], y - 0.72, c[2]], YA, [{ len: 0.2, r0: 3.4, r1: 3.4 }], 0, 56); B.slot = 6; [1.7, 2.0, 2.3, 2.95, 3.2].forEach(function (q) { ring([c[0], y - 0.52, c[2]], XA, ZA, q, 0.025, { seg: 4 }); }); B.slot = RED; lathe(B, [c[0], y - 0.52, c[2]], YA, [{ len: 0.05, r0: 1.35, r1: 1.35 }], 0, 32); B.slot = YELLOW; for (i = 0; i < 3; i++) box(B, vadd(c, vadd(vmul(around(XA, ZA, i * 2.094), 0.8), [0, y - 0.46, 0])), around(XA, ZA, i * 2.094), YA, vcross(around(XA, ZA, i * 2.094), YA), [0.35, 0.02, 0.1], 0); });
      withSlot(WOOD, function () { box(B, [c[0], -1.8, c[2]], XA, YA, ZA, [3.9, 0.35, 3.9], 0); }); withSlot(st.trim, function () { [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(function (q, i, A) { var n = A[(i + 1) % 4]; rod([c[0] + q[0] * 3.9, -1.45, c[2] + q[1] * 3.9], [c[0] + n[0] * 3.9, -1.45, c[2] + n[1] * 3.9], 0.12); sphere(B, [c[0] + q[0] * 3.9, -1.45, c[2] + q[1] * 3.9], 0.2, 0, 8, 10); }); lathe(B, [c[0], -1.45, c[2]], YA, [{ len: 0.4, r0: 0.7, r1: 0.5 }, { len: 0.95, r0: 0.09, r1: 0.09 }], 0, 16); });
      [-2, 2].forEach(function (q) { post([c[0] + q, -2.15, c[2]]); });
      withSlot(YELLOW, function () { var h = [c[0] - 3.0, -1.45, c[2] + s * 3.0], q = resample(catmull([h, vadd(h, [-0.1, 1.6, 0]), vadd(h, [-0.1, 3.4, s * 0.1]), vadd(h, [0.7, 4.9, -s * 0.5]), vadd(h, [2.0, 5.3, -s * 1.4])], 10), 0.15), m = q.length; tube(B, q, function (i) { var u = i / (m - 1); return 0.13 + 0.25 * u + 1.25 * Math.pow(u, 5); }, { seg: 28 }); });
      B.slot = 3; var pv = [c[0] - 3.55, 0, c[2] + s * 0.4]; mv(function (t) { return rotAbout(pv, YA, s * 0.16 * clamp((t - t0) / (t1 - t0), 0, 1)); }, function () { lathe(B, [pv[0], -1.45, pv[2]], YA, [{ len: 2.0, r0: 0.16, r1: 0.13 }], 0, 12); tube(B, catmull([[pv[0], 0.5, pv[2]], [pv[0] + 1.3, 0.62, pv[2] - s * 0.1], [pv[0] + 2.0, 0.45, pv[2] - s * 0.2], [pv[0] + 2.1, -0.75, pv[2] - s * 0.25]], 8), function () { return 0.08; }, { seg: 8 }); });
      var F = [523, 659, 784, 1047, 784, 659, 880, 1047]; for (i = 0; i < 8; i++) on(t0 + i * (t1 - t0) / 8, at1(i / 8 * tot), 'note', { f: F[i], v: 1.1, k: 1, n: 3 }); st.wide = 1.25; through(tl); exit(tl.pos, a);
    },
    octopus: function () {   // passed from arm to arm
      var a = st.want, m = 6, c = [5, 0, 0], r = 2.95, up = st.leg === 'climb' ? rnd(3.5, 5) : rnd(0.4, 1.6), s = a <= 0 ? 1 : -1, tl = track([0, 0, 0]).line([0.6, 0, 0], st.v0), i, col = pick([PINK, BLUE, LEAF]); shelf(-0.3, 0.9, 0);
      function tip(i) { var g = s * (Math.PI - i * (Math.PI + Math.abs(a)) / (m - 1)); return [c[0] + r * Math.cos(g), up * i / (m - 1), r * Math.sin(g)]; }
      for (i = 0; i < m; i++) (function (i) {
        var p = tip(i), d = vnorm([p[0] - c[0], 0, p[2]]); tl.fly(p, i ? 1.15 : 0.35); var t0 = tl.now; function dip(t) { var u = (t - t0) / 0.26; return u <= 0 || u >= 2 ? 0 : u < 1 ? -0.4 * Math.sin(u * Math.PI) : 0.12 * Math.sin((u - 1) * Math.PI); } tl.add(0.26, function (u) { return vadd(p, [0, -0.4 * Math.sin(u * Math.PI), 0]); }); on(t0, p, 'pop', { v: 1.2 }); on(t0 + 0.2, p, i % 2 ? 'blub' : 'boing', { v: 0.4 });
        B.slot = col; mv(function (t) { return shift([0, dip(t), 0]); }, function () { var q = resample(catmull([vadd(vmad(c, d, 0.3), [0, -1.0, 0]), vadd(vmad(c, d, 1.4), [0, -1.55, 0]), vadd(vmad(c, d, 2.5), [0, Math.min(-1.3, p[1] * 0.4 - 1.2), 0]), vadd(vmad(c, d, r + 0.55), [0, p[1] * 0.75 - 0.9, 0]), vadd(p, [0, -0.62, 0])], 10), 0.15), n = q.length; tube(B, q, function (i) { return 0.44 - 0.26 * i / n; }, { seg: 12 }); lathe(B, vadd(p, [0, -0.68, 0]), YA, [{ len: 0.12, r0: 0.18, r1: 0.42 }, { len: 0.2, r0: 0.42, r1: 0.52, cap0: false, cap1: false }], 0, 18); });
      })(i);
      B.slot = col; mv(function (t) { var k = 0.04 * Math.sin(t * 6) * (t > 0 && t < tl.now ? 1 : 0.3); return scaleAt([c[0], -1.4, 0], [1 - k, 1 + k, 1 - k]); }, function () { ellipsoid(B, [c[0], 0.5, 0], XA, YA, ZA, [1.45, 1.9, 1.4], 0, 20, 28); ellipsoid(B, [c[0], -1.0, 0], XA, YA, ZA, [1.25, 0.6, 1.25], 0, 12, 24); B.slot = YELLOW; [[0.4, 1.7, 1.1], [-0.7, 1.5, 0.95], [0.9, 0.9, 1.0], [0.1, 1.6, -1.15]].forEach(function (q) { ellipsoid(B, [c[0] + q[0], q[1], q[2] * 0.93], XA, YA, ZA, [0.2, 0.22, 0.12], 0, 8, 10); }); B.slot = 6; lathe(B, [c[0], 2.25, 0], YA, [{ len: 0.08, r0: 1.05, r1: 1.05 }, { len: 0.95, r0: 0.66, r1: 0.72 }], 1, 24); B.slot = RED; lathe(B, [c[0], 2.34, 0], YA, [{ len: 0.24, r0: 0.7, r1: 0.71 }], 0, 24); });
      [-0.55, 0.55].forEach(function (x) { addEye({ c: [c[0] + x, 0.45, 1.32], r: 0.42, look: [0, 0, 1], rest: [0, 0, 1], seed: rnd(100) }); });
      withSlot(st.trim, function () { lathe(B, [c[0], -2.2, 0], YA, [{ len: 0.3, r0: 0.6, r1: 1.4 }, { len: 0.35, r0: 1.4, r1: 1.4 }], 0, 28); }); post([c[0], -2.2, 0]);
      var D = [Math.cos(a), 0, Math.sin(a)], e = vadd(vmad(c, D, r + 4.4), [0, up, 0]); tl.fly(e, 1.3); on(tl.now, e, 'tock'); st.wide = 1.35; leave(tl, e, a, 4); through(tl); look3(0, function (t) { return mix3(tl.at(t), [c[0], up * 0.5, 0], 0.4 * sm(t / 0.8) * (1 - sm((t - tl.now + 1.6) / 0.8))); });
    },
    saucer: function () {   // beamed up
      var a = st.want, s = a <= 0 ? -1 : 1, D = [Math.cos(a), 0, Math.sin(a)], up = rnd(5, 8.5), p3 = [12, up + 4.5, -s * 0.8], E = vadd(vmad(p3, D, 4.6), [0, -1.1, 0]), P = resample(catmull([[3, 3.4, 0], [4.6, 4.6, -s * 2.2], [8.8, up * 0.5 + 4.8, -s * 3.4], p3, E], 14), 0.2), S1 = [0], i; for (i = 1; i < P.length; i++) S1.push(S1[i - 1] + vdist(P[i], P[i - 1]));
      var pa = { pts: P, S: S1 }, L = S1[S1.length - 1], tl = track([0, 0, 0]).line([3, 0, 0], st.v0), t0 = tl.now + 0.45, t1 = t0 + 0.9, dur = L / 6.2, t2 = t1 + dur, t3 = t2 + 0.8, hh = 1.35; shelf(-0.3, 4, 0); function sp(t) { return pathAt(pa, L * sm(clamp((t - t1) / dur, 0, 1))).p; }
      tl.wait(0.45).to([3, 3.4 - hh, 0], 0.9); tl.add(dur, function (u) { return vadd(sp(t1 + u * dur), [0.25 * Math.sin(u * 14) * (1 - u) * u * 3, -hh, 0]); }); var ld = vadd(E, [0, -3.4, 0]); tl.to(ld, 0.8); on(tl.now, ld, 'tock');
      B.slot = 3; mv(function (t) { var q = sp(t), v = vsub(sp(t + 0.06), sp(t - 0.06)), g = clamp(vlen(v) * 0.35, 0, 0.35), ax = vlen(v) > 1e-4 ? vnorm([v[2], 0, -v[0]]) : XA; return mmul(shift(vadd(q, [0, 0.06 * Math.sin(animT * 3), 0])), vlen(ax) > 0.5 ? rotAbout([0, 1, 0], ax, g) : IDENT); }, function () { lathe(B, [0, -0.45, 0], YA, [{ len: 0.2, r0: 0.6, r1: 0.9 }, { len: 0.3, r0: 0.9, r1: 1.75 }, { len: 0.12, r0: 1.75, r1: 1.75 }, { len: 0.35, r0: 1.7, r1: 0.8 }], 0, 40); B.slot = LEAF; ellipsoid(B, [0, 0.62, 0], XA, YA, ZA, [0.36, 0.42, 0.34], 0, 14, 18); [-1, 1].forEach(function (k) { rod([k * 0.12, 0.95, 0], [k * 0.28, 1.3, 0], 0.03); sphere(B, [k * 0.28, 1.32, 0], 0.07, 0, 6, 8); sphere(B, [k * 0.15, 0.7, 0.29], 0.1, 1, 8, 10); }); B.slot = 0; ring([0, 0.5, 0], XA, ZA, 0.86, 0.07, { seg: 6 }); [0, 1, 2, 3].forEach(function (k) { var d = around(XA, ZA, k * Math.PI / 2 + 0.785); tube(B, catmull([vmad([0, 0.5, 0], d, 0.84), vmad([0, 1.05, 0], d, 0.62), [0, 1.5, 0]], 6), function () { return 0.04; }, { seg: 6 }); }); rod([0, 1.45, 0], [0, 1.95, 0], 0.06); B.slot = 3; [-0.12, 0.12].forEach(function (x) { sphere(B, [x, 2.0, 0], 0.13, 0, 8, 10); }); for (i = 0; i < 10; i++) { B.slot = [RED, YELLOW, BLUE][i % 3]; sphere(B, vmad([0, 0.12, 0], around(XA, ZA, i * 0.6283), 1.74), 0.13, 3, 6, 8); } });
      for (i = 0; i < 5; i++) (function (i) { B.slot = YELLOW; var m = mv(function (t) { var u = (t * 1.6 + i / 5) % 1, up1 = t < t1 + 0.1, q = sp(t), h = 3.4; m.hide = !((t > t0 - 0.25 && t < t1 + 0.1) || (t > t2 - 0.1 && t < t3)); if (m.hide) return IDENT; if (up1) u = 1 - u; return mmul(shift([q[0], q[1] - 0.5 - (h - 0.1) * u, q[2]]), scaleAt([0, 0, 0], [0.5 + 0.5 * u, 1, 0.5 + 0.5 * u])); }, function () { ring([0, 0, 0], XA, ZA, 1.0, 0.045, { seg: 5, mat: 3 }); }); })(i);
      withSlot(6, function () { tube(B, P.map(function (q) { return vadd(q, [0, 1.88, 0]); }), function () { return 0.06; }, { seg: 6 }); }); var W0 = [3, 5.28, 0], M = facing(ld, a), WE = vadd(E, [0, 1.88, 0]);
      withSlot(st.trim, function () { [[[1.3, -0.9, s * 1.9], W0], [ap(M, [1.9, -0.9, s * 1.9]), WE]].forEach(function (q) { var k = [q[0][0], q[1][1] - 0.5, q[0][2]]; tube(B, resample(catmull([q[0], mix3(q[0], k, 0.5), k, vadd(mix3(k, q[1], 0.5), [0, 0.45, 0]), q[1]], 8), 0.25), function () { return 0.13; }, { seg: 8 }); sphere(B, q[1], 0.18, 0, 8, 10); post(q[0]); }); });
      [0.3, 0.68].forEach(function (f) { var q = vadd(pathAt(pa, f * L).p, [0, 1.88, 0]), z = q[2] + -s * 2.7, k = [q[0], q[1] + 0.9, z]; withSlot(st.trim, function () { tube(B, resample(catmull([q, vadd(q, [0, 0.8, -s * 0.9]), k, [q[0], q[1] - 1.5, z], [q[0], f * up - 2, z]], 8), 0.3), function () { return 0.12; }, { seg: 8 }); }); post([q[0], f * up - 2, z]); });
      on(t0 - 0.25, [3, 2, 0], 'warble', { v: 1.2 }); on(t1, P[0], 'whoosh', { v: 0.8 }); on(t1 + dur * 0.5, sp(t1 + dur * 0.5), 'warble', { v: 0.7 }); on(t2, E, 'warble', { v: 1 }); st.wide = 1.5; leave(tl, ld, a, 4.6); through(tl);
    },
    pirate: function () {   // three swings, each higher, and overboard
      var pv = [4.3, 4.5, 0], L = 4.5, w = 2.5, up = rnd(4, 6.5), tl = track([0, 0, 0]).line([1.1, 0, 0], st.v0), i; shelf(-0.3, 1.3, 0); function dk(g) { return [pv[0] + L * Math.sin(g), pv[1] - L * Math.cos(g), 0]; }
      tl.fly(dk(0), 0.6); var t0 = tl.now, dur = (2.5 * Math.PI * 2 + 0.95) / w; on(t0, dk(0), 'clunk'); function an(t) { var u = t - t0; if (u <= 0) return 0; var A = 1.12 * Math.min(1, 0.22 + 0.78 * u / dur); if (u > dur) A *= Math.exp(-(u - dur) * 0.35); return A * Math.sin(w * u) * sm(u / 0.5); }
      tl.add(dur, function (u) { return dk(an(t0 + u * dur)); }); var t1 = tl.now;
      B.slot = WOOD; mv(function (t) { return rotAbout(pv, ZA, an(t)); }, function () {
        grid(B, 25, 16, function (i, j) { var u = i / 24 * 2 - 1, g = Math.PI * j / 16, wd = 1.05 * Math.sqrt(Math.max(0.002, 1 - Math.pow(Math.abs(u), 3.2))), y = -0.45 + 0.75 * u * u, d = 0.95 * (1 - 0.55 * u * u); return [[pv[0] + u * 2.5, y - Math.sin(g) * d, Math.cos(g) * wd], vnorm([u * 0.6, -Math.sin(g), Math.cos(g)]), u * 2.5, g]; }, 0);
        box(B, [pv[0], -0.6, 0], XA, YA, ZA, [1.9, 0.06, 0.85], 0); B.slot = RED; [-1, 1].forEach(function (s) { var q = []; for (i = 0; i <= 24; i++) { var u = i / 12 - 1; q.push([pv[0] + u * 2.5, -0.42 + 0.75 * u * u, s * (1.05 * Math.sqrt(Math.max(0.002, 1 - Math.pow(Math.abs(u), 3.2))) + 0.02)]); } tube(B, q, function () { return 0.09; }, { seg: 8 }); });
        B.slot = 0; [-1, 1].forEach(function (s) { [-1.3, 1.3].forEach(function (x) { rod([pv[0] + x, -0.3, s * 0.98], [pv[0], pv[1], s * 1.05], 0.07); }); }); lathe(B, vmad(pv, ZA, -1.3), ZA, [{ len: 2.6, r0: 0.2, r1: 0.2 }], 0, 14);
        B.slot = YELLOW; tube(B, catmull([[pv[0] + 2.3, 0.1, 0], [pv[0] + 2.8, 0.7, 0], [pv[0] + 2.7, 1.3, 0], [pv[0] + 3.0, 1.7, 0]], 8), function (i) { return 0.26 - i * 0.004; }, { seg: 10 }); ellipsoid(B, [pv[0] + 3.2, 1.75, 0], XA, YA, ZA, [0.42, 0.25, 0.24], 0, 10, 14); B.slot = 6; [-1, 1].forEach(function (s) { sphere(B, [pv[0] + 3.2, 1.88, s * 0.18], 0.06, 1, 6, 8); });
        B.slot = 6; rod([pv[0] - 2.35, 0.1, 0], [pv[0] - 2.75, 2.3, 0], 0.06); box(B, [pv[0] - 3.2, 1.95, 0], XA, YA, ZA, [0.5, 0.34, 0.02], 1); B.slot = PORC; sphere(B, [pv[0] - 3.2, 2.0, 0], 0.17, 0, 8, 10); [-1, 1].forEach(function (s) { rod([pv[0] - 3.45, 1.75 + s * 0.09, 0.03], [pv[0] - 2.95, 1.75 - s * 0.09, 0.03], 0.035); });
      });
      withSlot(st.trim, function () { [-1, 1].forEach(function (s) { [-2.6, 2.6].forEach(function (x) { rod([pv[0], pv[1], s * 1.35], [pv[0] + x, -2.4, s * 2.3], 0.15); post([pv[0] + x, -2.4, s * 2.3]); }); rod([pv[0] - 2.6, -2.4, s * 2.3], [pv[0] + 2.6, -2.4, s * 2.3], 0.13); sphere(B, [pv[0], pv[1], s * 1.35], 0.32, 0, 10, 14); }); });
      for (i = 0; i < 5; i++) on(t0 + (i + 0.5) * Math.PI / w, dk(0), i % 2 ? 'squeak' : 'whoosh', { v: 0.4 + i * 0.12 }); var a = st.want * 0.45, D = [Math.cos(a), 0, Math.sin(a)], e = vadd(vmad(tl.pos, D, 6.5), [0, up - tl.pos[1], 0]); on(t1, tl.pos, 'boing', { v: 0.9 }); on(t1, tl.pos, 'whoosh', { v: 1.1 }); tl.fly(e, 1.6); on(tl.now, e, 'tock'); st.wide = 1.5; leave(tl, e, a, 4.4); through(tl);
      look3(0, function (t) { return mix3(tl.at(t), [pv[0], 1, 0], 0.55 * sm((t - t0 + 0.6) / 0.8) * (1 - sm((t - t1) / 0.6))); });
    },
    tuba: function () {   // in at the mouthpiece, out of the bell
      var a = st.want, r = 1.95, x0 = 4.8, P = [], i, top = 5.6, D = [Math.cos(a), 0, Math.sin(a)], up = rnd(5, 7.5); for (i = 0; i <= 10; i++) P.push([1.7 + (x0 - 1.7) * i / 10, 0, 0]); for (i = 1; i <= 80; i++) { var g = i / 80 * Math.PI * 2.5; P.push([x0 + r * Math.sin(g), r - r * Math.cos(g), -1.25 * sm(i / 80)]); } var q0 = P[P.length - 1]; for (i = 1; i <= 24; i++) P.push([q0[0], q0[1] + (top - q0[1]) * i / 24, q0[2]]);
      var S1 = [0]; for (i = 1; i < P.length; i++) S1.push(S1[i - 1] + vdist(P[i], P[i - 1])); var pa = { pts: P, S: S1 }, L = S1[S1.length - 1], n = P.length; shelf(-0.3, 1.6, 0); var tl = track([0, 0, 0]).line([1.7, 0, 0], st.v0), t0 = tl.now, dur = 2.7; tl.add(dur, function (u) { return pathAt(pa, L * (0.55 * u + 0.45 * u * u * u)).p; }); var t1 = tl.now, bell = tl.pos;
      withSlot(0, function () { tube(B, P, function (i) { var v = clamp((i - (n - 26)) / 25, 0, 1); return (i < 4 ? 0.85 - i * 0.07 : 0.6) + 0.25 * v + 1.15 * Math.pow(v, 4); }, { seg: 28 }); ring(bell, XA, ZA, 2.0, 0.1, { seg: 8 }); ring([1.7, 0, 0], YA, ZA, 0.86, 0.08, { seg: 8 }); }); withSlot(6, function () { lathe(B, vadd(bell, [0, -0.9, 0]), YA, [{ len: 0.02, r0: 0.8, r1: 0.8 }], 1, 20); });
      withSlot(3, function () { [0.18, 0.36, 0.54, 0.7].forEach(function (f) { var i = Math.floor(f * n), T = vnorm(vsub(P[i + 1], P[i - 1])); ring(P[i], perp(T), vcross(T, perp(T)), 0.63, 0.08, { seg: 6 }); }); });
      B.slot = 0; var bm = mv(function (t) { bm.hide = t < t0 + 0.12 || t > t1 - 0.12; return shift(tl.at(clamp(t, t0, t1))); }, function () { sphere(B, [0, 0, 0], 0.8, 0, 14, 20); });
      for (i = 0; i < 3; i++) (function (i) { var x = x0 - 1.0 + i * 0.62; withSlot(3, function () { lathe(B, [x, 0.4, 0.15], YA, [{ len: 1.7, r0: 0.24, r1: 0.24 }], 0, 14); }); B.slot = PORC; mv(function (t) { var u = t - t0 - 0.3 - i * 0.24; return shift([0, u > 0 && t < t1 ? -0.32 * Math.max(0, Math.sin(u * 8.5)) : 0, 0]); }, function () { rod([x, 2.0, 0.15], [x, 2.55, 0.15], 0.07); lathe(B, [x, 2.5, 0.15], YA, [{ len: 0.12, r0: 0.24, r1: 0.24 }], 0, 14); }); })(i);
      withSlot(st.trim, function () { [[3, -0.6, 0], [x0, -0.6, -0.05]].forEach(function (p) { lathe(B, vadd(p, [0, -0.3, 0]), YA, [{ len: 0.4, r0: 0.2, r1: 0.45 }], 0, 14); post(vadd(p, [0, -0.3, 0])); }); rod([q0[0], 2.4, q0[2] - 0.6], [q0[0], -1, q0[2] - 0.9], 0.12); post([q0[0], -1, q0[2] - 0.9]); });
      [0, 1, 2, 3, 4].forEach(function (i) { on(t0 + 0.2 + i * 0.5, pathAt(pa, L * i / 5).p, 'honk', { v: 0.45 + i * 0.1 }); }); on(t1, bell, 'honk', { v: 1.6, k: 1, n: 26 }); on(t1, bell, 'boom', { v: 0.35, k: 0, n: 30 });
      var e = vadd(vmad(bell, D, 6.8), [0, up - bell[1], 0]); tl.fly(e, 1.9); on(tl.now, e, 'tock'); st.wide = 1.45; leave(tl, e, a, 4.2); through(tl);
    },
    domspiral: function () {   // dominoes falling up a winding stair
      var a = st.want, s = a <= 0 ? -1 : 1, r = 3.3, n = 23 + Math.round(Math.abs(a) * 2.6), rise = rnd(0.24, 0.3), tot = Math.PI * 2 + Math.abs(a), c = [3.0, 0, s * r], g0 = 0.12, dt = 0.115, i, H1 = 0.95, cols = shuffled([RED, YELLOW, BLUE, LEAF, PORC, PINK]); function gg(i) { return g0 + (tot - g0) * i / n; } function pt(g, y) { return [c[0] + r * Math.sin(g), y, c[2] - s * r * Math.cos(g)]; } function hd(g) { return [Math.cos(g), 0, s * Math.sin(g)]; }
      var tin = track([0, 0, 0]).line([c[0] - 0.25, 0, 0], st.v0), t1 = tin.now; tin.to([c[0] - 0.6, 0, 0], 0.5); shelf(-0.3, c[0] - 0.1, 0); mast([c[0], n * rise + 1.6, c[2]], -1.8);
      for (i = 0; i < n; i++) (function (i) {
        var g = gg(i), T = hd(g), Z = vcross(T, YA), b = pt(g, -0.5 + i * rise), pv = vmad(b, T, 0.11), t0 = t1 + i * dt, mx = i === n - 1 ? 1.1 : 1.0; withSlot(WOOD, function () { box(B, vadd(b, [0, -0.09, 0]), Z, YA, T, [0.72, 0.09, 0.42], 0); }); withSlot(st.trim, function () { rod(vadd(b, [0, -0.14, 0]), [c[0], b[1] - 0.5, c[2]], 0.07); });
        B.slot = cols[i % cols.length]; mv(function (t) { var u = clamp((t - t0) / 0.36, 0, 1); return rotAbout(pv, Z, -mx * u * u); }, function () { box(B, vmad(b, YA, H1), Z, YA, T, [0.52, H1, 0.11], 0); B.slot = 6; [[-0.22, 0.6], [0.22, 0.6], [0.22, -0.55], [-0.22, -0.55], [0, 0.02]].slice(0, 1 + i % 5).forEach(function (d) { [-1, 1].forEach(function (k) { box(B, vmad(vmad(vmad(b, YA, H1 * (1 + d[1] * 0.75)), Z, d[0]), T, k * 0.115), Z, YA, T, [0.07, 0.07, 0.01], 1); }); }); }); on(t0 + 0.1, b, 'knock', { v: 0.8, f: 420 + 22 * i });
      })(i);
      var hit = t1 + (n - 1) * dt + 0.26, ge = tot, D = hd(ge), M = facing(vmad(pt(ge, n * rise + 0.35), D, 1.35), s * ge), p0 = ap(M, [0, 0, 0]), tl = track(p0).wait(hit); tl.line(ap(M, [4.8, 0, 0]), 5); placed(M, function () { shelf(-0.6, 4.8, 0); }); on(hit, p0, 'clunk'); st.wide = 1.4; handOver(tin, tl, hit); look3(t1, function (t) { var u = clamp((t - t1) / (hit - t1), 0, 1); return mix3(pt(u * tot, u * n * rise + 0.5), [c[0], u * n * rise + 0.5, c[2]], 0.35); }); look3(hit, tl); exit(tl.pos, a);
    },
    umbrella: function () {   // off the board and gently down
      var a = st.want, x = 3.1, H = rnd(8.5, 13), k1 = rnd(1.2, 2) * (chance(0.5) ? 1 : -1), tl = track([0, 0, 0]).line([1.7, 0, 0], st.v0), i, c2 = shuffled([RED, YELLOW, BLUE, PINK, PORC]), p0 = [x, -0.35, 0]; shelf(-0.3, 1.9, 0); tl.fly(p0, 0.45); var t0 = tl.now; tl.wait(0.35); var t1 = tl.now, dur = H / 2.6; function fl(u) { u = clamp(u, 0, 1); var e = u * (1 - 0.22 * Math.pow(1 - u, 3)) , f = Math.sin(Math.PI * u); return [x + 5.5 * sm(u) + 0.9 * f * Math.sin(u * 13), p0[1] - H * (e * 0.8 + 0.2 * u * u), k1 * f * Math.sin(u * Math.PI * 4)]; }
      tl.add(dur, fl); var t2 = tl.now, E = tl.pos; on(t0, p0, 'clunk'); on(t1 - 0.12, vadd(p0, [0, 3, 0]), 'pop', { v: 1.8 }); on(t1, p0, 'whoosh', { v: 0.6 }); on(t2, E, 'clunk'); for (i = 1; i < 5; i++) on(t1 + dur * i / 5, fl(i / 5), 'chirp', { v: 0.25 });
      function pose(t) { var u = (t - t1) / dur, p = u <= 0 ? p0 : fl(u), q = u <= 0 || u >= 1 ? [0, 0, 0] : vsub(fl(u + 0.03), fl(u - 0.03)), m = shift(p), g = sm(u / 0.1) * sm((1 - u) / 0.12) * 0.9; return mmul(m, mmul(rotAbout([0, 1.5, 0], ZA, -q[0] * g * 0.5), rotAbout([0, 1.5, 0], XA, q[2] * g * 0.5))); }
      B.slot = WOOD; mv(pose, function () { rod([0, -0.62, -0.62], [0, 4.1, 0], 0.07); lathe(B, [0, -0.72, 0], YA, [{ len: 0.12, r0: 0.3, r1: 0.66 }, { len: 0.5, r0: 0.66, r1: 0.78, cap0: false, cap1: false }], 0, 20); B.slot = 3; ring([0, -0.1, 0], XA, ZA, 0.78, 0.05, { seg: 6 }); sphere(B, [0, 4.15, 0], 0.12, 0, 8, 10); });
      mv(function (t) { var o = 0.22 + 0.78 * sm((t - t1 + 0.18) / 0.22) - 0.55 * sm((t - t2 - 0.3) / 0.6), h = 1 + 1.1 * (1 - o); return mmul(pose(t), frameM([o, 0, 0], [0, h, 0], [0, 0, o], [0, 4.0, 0])); }, function () { for (var k = 0; k < 8; k++) { B.slot = c2[k % 2]; grid(B, 9, 6, function (i, j) { var g = (k + j / 6) * Math.PI / 4, q = i / 8, r = 2.5 * q * (1 - 0.06 * Math.sin(j / 6 * Math.PI) * q), y = -1.25 * q * q; return [[Math.cos(g) * r, y, Math.sin(g) * r], vnorm([Math.cos(g) * q, 1, Math.sin(g) * q]), r, g]; }, 0); B.slot = 3; var g = k * Math.PI / 4; tube(B, [0, 0.25, 0.5, 0.75, 1].map(function (q) { return [Math.cos(g) * 2.5 * q, -1.25 * q * q - 0.03, Math.sin(g) * 2.5 * q]; }), function () { return 0.03; }, { seg: 5 }); sphere(B, [Math.cos(g) * 2.5, -1.27, Math.sin(g) * 2.5], 0.08, 0, 6, 8); } });
      withSlot(st.trim, function () { tube(B, resample(catmull([[1.5, -0.7, -1.3], [1.4, 3, -1.5], [1.7, 5.2, -1.2], [x, 5.6, -0.3], [x, 5.0, 0], [x, 4.3, 0.05]], 8), 0.2), function () { return 0.1; }, { seg: 8 }); }); post([1.5, -0.7, -1.3]); var pd = vadd(E, [0, -1.05, 0]); withSlot(RED, function () { lathe(B, pd, YA, [{ len: 0.3, r0: 1.25, r1: 1.25, bulge: 0.12 }], 0, 28); }); post(pd);
      var D = [Math.cos(a), 0, Math.sin(a)], e = vadd(vmad(E, D, 2.3), [0, -0.6, 0]); tl.wait(0.2).fly(e, 0.75); on(tl.now, e, 'tock'); st.drop = true; st.wide = 1.5; leave(tl, e, a, 4.4); through(tl); look3(0, function (t) { return vadd(tl.at(t), [0, 1.3 * sm((t - t0) / 0.8) * (1 - sm((t - t2) / 0.6)), 0]); });
    },
    trapdoors: function () {   // the floor keeps opening
      var a = st.want, n = ri(4, 5), gap = 2.9, x = 3.6, tl = track([0, 0, 0]).line([1.3, 0, 0], st.v0), i, cs = shuffled([RED, YELLOW, BLUE, LEAF, PINK]), yb; shelf(-0.3, 1.6, 0);
      for (i = 0; i < n; i++) (function (i) { var y = -0.9 - i * gap; tl.fly([x, y, 0], i ? 0 : 0.35); var t0 = tl.now; on(t0, tl.pos, 'drum', { v: 0.9 }); tl.fly([x, y, 0], 0.16); tl.wait(0.16); var t1 = tl.now; on(t1, tl.pos, 'snap', { v: 0.9 }); on(t1, tl.pos, 'squeak', { v: 0.4 });
        [-1, 1].forEach(function (s) { var pv = [x + s * 1.3, y - 0.57, 0]; B.slot = cs[i]; mv(function (t) { var u = t - t1; return rotAbout(pv, ZA, s * (u <= 0 ? 0 : 1.5 * Math.min(1, u * u / 0.012) * (1 - sm((u - 1.1) / 0.5)) + (u < 1.1 ? 0.12 * Math.exp(-u * 4) * Math.sin(u * 22) : 0))); }, function () { box(B, [x + s * 0.66, y - 0.57, 0], XA, YA, ZA, [0.62, 0.07, 1.0], 0); B.slot = PORC; [-0.6, 0, 0.6].forEach(function (z) { box(B, [x + s * 0.66, y - 0.49, z], XA, YA, ZA, [0.5, 0.015, 0.09], 0); }); B.slot = 0; lathe(B, [pv[0], pv[1], -1.1], ZA, [{ len: 2.2, r0: 0.11, r1: 0.11 }], 0, 10); }); }); })(i);
      yb = -0.9 - n * gap + 0.3; tl.fly([x, yb, 0], 0); on(tl.now, tl.pos, 'tock'); var D = [Math.cos(a), 0, Math.sin(a)], C = [[-1, -1], [-1, 1], [1, -1], [1, 1]].sort(function (p, q) { return p[0] * D[0] + p[1] * D[2] - q[0] * D[0] - q[1] * D[2]; });
      withSlot(st.trim, function () { C.forEach(function (q, j) { var b = [x + q[0] * 1.45, 0, q[1] * 1.15], y1 = j < 2 ? yb - 0.9 : yb + 1.9; rod(vadd(b, [0, y1, 0]), vadd(b, [0, 0.7, 0]), 0.12); sphere(B, vadd(b, [0, 0.75, 0]), 0.2, 0, 8, 10); if (j < 2) post(vadd(b, [0, y1, 0])); }); for (i = 0; i <= n; i++) { var y = i === n ? yb + 1.9 : -1.47 - i * gap; [-1, 1].forEach(function (s) { rod([x - 1.45, y, s * 1.15], [x + 1.45, y, s * 1.15], 0.08); rod([x + s * 1.45, y, -1.15], [x + s * 1.45, y, 1.15], 0.08); }); } });
      st.drop = true; st.wide = 1.3; leave(tl, [x, yb, 0], a, 5); through(tl);
    },
    zigzag: function () {   // to and fro down a stack of chutes, towards you and away again
      var a = st.want, n = ri(4, 5), x = 4, h = 3.2, dr = 0.95, fall = 1.15, y = -0.7, i, s; if (Math.abs(a) > 0.5) { s = a < 0 ? -1 : 1; if (n % 2 === 0) s = -s; } else s = chance(0.5) ? 1 : -1;
      var tl = track([0, 0, 0]).line([1.5, 0, 0], st.v0); shelf(-0.3, 1.9, 0); 
      for (i = 0; i < n; i++) { (function (i, s, y) { var A = [x, y, -s * (h + 0.2)], E = [x, y - dr, s * h]; if (!i) { A = [x, y, 0]; } tl.fly(A, i ? 0.05 : 0.3); on(tl.now, A, 'knock', { f: 700 - i * 60 }); tl.roll(line3(A, E, 20), 4.6, 8); var T = vnorm(vsub(E, [x, y, -s * h])), N = vnorm(vcross(XA, T)); if (N[1] < 0) N = vmul(N, -1); var za = i ? -h - 0.75 : -1.1, L = h - 0.35 - za, mid = vadd(vmad([x, y - dr / 2, 0], T, (za + h - 0.35) / 2), vmul(N, -0.6)); B.slot = [RED, YELLOW, BLUE, LEAF, PINK, TERRA][i];
        withSlot(B.slot, function () { box(B, mid, XA, N, T, [0.72, 0.08, L / 2], 0); [-1, 1].forEach(function (k) { box(B, vadd(vmad(mid, N, 0.28), [k * 0.72, 0, 0]), XA, N, T, [0.06, 0.32, L / 2], 0); }); box(B, vmad(vmad(mid, T, -L / 2), N, 0.45), XA, N, T, [0.78, 0.5, 0.06], 0); }); [-1.9, 1.9].forEach(function (z) { if (!i && z * s < -1) return; withSlot(0, function () { var yy = y - dr / 2 - 0.68 - (z * s) * dr / (2 * h); rod([x - 1.1, yy, z], [x + 1.1, yy, z], 0.08); }); }); })(i, s, y); y -= dr + fall; s = -s; }
      s = -s; var yb = y + 0.1; withSlot(st.trim, function () { [-1, 1].forEach(function (k) { [-1.9, 1.9].forEach(function (z) { rod([x + k * 1.1, 0.4, z], [x + k * 1.1, yb + 0.9, z], 0.11); sphere(B, [x + k * 1.1, 0.45, z], 0.18, 0, 8, 10); }); rod([x + k * 1.1, 0.1, -1.9], [x + k * 1.1, 0.1, 1.9], 0.08); }); [-1.9, 1.9].forEach(function (z) { rod([x - 1.1, 0.2, z], [x + 1.1, 0.2, z], 0.08); }); }); [-1, 1].forEach(function (k) { post([x + k * 1.1, yb + 0.9, -s * 1.9]); });
      var e = [x, yb, s * (h + 0.75)]; tl.fly(e, 0.05); on(tl.now, e, 'tock'); st.drop = true; st.wide = 1.35; leave(tl, e, a, 4.6); through(tl);
    },
    gadget: gadget,
    start: startStep,
    finale: finale
  };
  function fin(c, a) { exit(c[c.length - 1], a); }
  function exit(p, a) { st.exit = p.slice(); st.turn = a || 0; }
  function shuffled(a) { a = a.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(R() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
  function fuseSpark(at1, t0, t1) { var m; m = mv(function (t) { m.hide = t < t0 || t > t1; return m.hide ? IDENT : shift(at1(t)); }, function () { sphere(B, [0, 0, 0], 0.13, 3, 8, 10); }); for (var s = t0; s < t1; s += 0.07) on(s, at1(s), null, { k: 1, n: 3 }); }

  /* ---------- the gadget: a random trigger, link, funny object and way of letting the next ball go ---------- */
  var TRIG = {
    button: function (x) { B.slot = RED; var t1; function h(t) { return shift([0.28 * sm((t - t1) / 0.08), 0, 0]); } mv(h, function () { lathe(B, [x + 0.52, 0, 0], XA, [{ len: 0.3, r0: 0.42, r1: 0.5, bulge: 0.03 }, { len: 0.5, r0: 0.16, r1: 0.16 }], 0, 22); }); withSlot(YELLOW, function () { box(B, [x + 1.5, 0, 0], XA, YA, ZA, [0.35, 0.55, 0.6], 0); }); return { hit: function (t) { t1 = t; on(t, [x, 0, 0], 'click'); }, out: [x + 1.5, 0.55, 0] }; },
    lever: function (x) { var t1, pv = [x + 0.62, -0.5, 0]; B.slot = LEAF; mv(function (t) { return rotAbout(pv, ZA, -0.75 * sm((t - t1) / 0.14)); }, function () { box(B, vadd(pv, [0, 0.75, 0]), XA, YA, ZA, [0.08, 0.75, 0.5], 0); B.slot = RED; sphere(B, vadd(pv, [0, 1.65, 0]), 0.24, 0, 10, 12); }); withSlot(0, function () { lathe(B, vadd(pv, [0, 0, -0.7]), ZA, [{ len: 1.4, r0: 0.13, r1: 0.13 }], 0, 12); }); return { hit: function (t) { t1 = t; on(t, [x, 0, 0], 'clunk'); }, out: vadd(pv, [0.75, 0.2, -0.3]) }; },
    bell: function (x) { var t1, pv = [x + 1.05, 2.5, 0]; B.slot = 0; mv(function (t) { var a = t - t1; return rotAbout(pv, ZA, a > 0 ? 0.5 * Math.exp(-a * 1.4) * Math.sin(a * 7) : 0); }, function () { rod(pv, vadd(pv, [0, -1.0, 0]), 0.05); lathe(B, vadd(pv, [0, -2.4, 0]), YA, [{ len: 0.12, r0: 0.72, r1: 0.66 }, { len: 0.9, r0: 0.62, r1: 0.36, bulge: 0.06 }, { len: 0.4, r0: 0.36, r1: 0.12 }], 0, 24); }); withSlot(1, function () { [-1, 1].forEach(function (s) { rod([pv[0], -0.5, s * 0.88], [pv[0], 2.5, s * 0.88], 0.09); }); rod([pv[0], 2.5, -0.88], [pv[0], 2.5, 0.88], 0.09); }); return { hit: function (t) { t1 = t; on(t, [x, 0, 0], 'ding'); }, out: vadd(pv, [0, 0, -0.88]), stop: -0.15 }; },
    trap: function (x) { var t1, pv = [x + 0.75, -0.42, 0]; withSlot(TERRA, function () { box(B, [x + 0.75, -0.47, 0], XA, YA, ZA, [1.25, 0.05, 0.7], 0); }); withSlot(YELLOW, function () { box(B, [x + 0.78, -0.22, 0], vnorm([1, 0.25, 0]), vnorm([-0.25, 1, 0]), ZA, [0.24, 0.2, 0.3], 0); }); B.slot = 3; mv(function (t) { return rotAbout(pv, ZA, Math.PI * 0.72 * clamp((t - t1) / 0.09, 0, 1)); }, function () { [-1, 1].forEach(function (s) { rod(vadd(pv, [0, 0, s * 0.6]), vadd(pv, [1.15, 0.05, s * 0.6]), 0.05); }); rod(vadd(pv, [1.15, 0.05, -0.6]), vadd(pv, [1.15, 0.05, 0.6]), 0.05); }); return { hit: function (t) { t1 = t; on(t, [x, 0, 0], 'snap', { k: 1, n: 8 }); }, out: [x + 1.95, -0.4, 0] }; },
    drum: function (x) { var t1; B.slot = PORC; mv(function (t) { var a = t - t1; return shift([a > 0 ? 0.12 * Math.exp(-a * 6) * Math.cos(a * 40) : 0, 0, 0]); }, function () { B.slot = RED; lathe(B, [x + 0.55, 0.35, 0], XA, [{ len: 0.9, r0: 0.85, r1: 0.85 }], 0, 28); B.slot = PORC; lathe(B, [x + 0.5, 0.35, 0], XA, [{ len: 0.06, r0: 0.8, r1: 0.8 }], 0, 28); B.slot = 0; ring([x + 0.55, 0.35, 0], YA, ZA, 0.86, 0.07, { seg: 6 }); ring([x + 1.42, 0.35, 0], YA, ZA, 0.86, 0.07, { seg: 6 }); }); return { hit: function (t) { t1 = t; on(t, [x, 0, 0], 'drum', { v: 1.4 }); }, out: [x + 1.5, 0.6, -0.3] }; },
    cushion: function (x) { var t1; B.slot = PINK; mv(function (t) { var a = t - t1, k = a > 0 ? 0.45 * Math.exp(-a * 1.6) : 0; return scaleAt([x + 1.35, -0.5, 0], [1 - k * 1.1, 1 + k * 0.35, 1 + k * 0.5]); }, function () { ellipsoid(B, [x + 1.35, 0.1, 0], XA, YA, ZA, [0.84, 0.6, 0.72], 0, 16, 22); B.slot = RED; lathe(B, [x + 2.1, 0.12, 0], XA, [{ len: 0.35, r0: 0.16, r1: 0.12 }, { len: 0.1, r0: 0.22, r1: 0.26 }], 0, 14); }); return { hit: function (t) { t1 = t; on(t, [x, 0, 0], 'honk', { v: 1.4, k: 0, n: 14, d: [1, 0.3, 0] }); }, out: [x + 1.35, 0.68, 0] }; },
    toggle: function (x) { var t1, pv = [x + 0.95, 0.25, 0]; withSlot(PORC, function () { box(B, [x + 1.15, 0.25, 0], XA, YA, ZA, [0.14, 0.85, 0.62], 0); }); B.slot = RED; mv(function (t) { return rotAbout(pv, ZA, 0.42 - 0.84 * sm((t - t1) / 0.07)); }, function () { box(B, vadd(pv, [-0.08, 0, 0]), XA, YA, ZA, [0.16, 0.5, 0.34], 0); }); var m = mv(function (t) { m.hide = t < t1; return IDENT; }, function () { sphere(B, [x + 1.0, 0.95, 0.4], 0.12, 3, 8, 10); }); return { hit: function (t) { t1 = t; on(t, [x, 0, 0], 'click', { v: 1.6 }); }, out: [x + 1.15, 1.1, 0], stop: 0.05 }; },
    jackpot: function (x) { var t1; withSlot(BLUE, function () { box(B, [x + 1.3, 0.55, 0], XA, YA, ZA, [0.6, 1.05, 0.75], 0); }); withSlot(YELLOW, function () { box(B, [x + 1.3, 1.68, 0], XA, YA, ZA, [0.68, 0.1, 0.83], 0); }); withSlot(PORC, function () { box(B, [x + 1.3, 0.85, 0.76], XA, YA, ZA, [0.48, 0.34, 0.02], 0); }); B.slot = 0; [0, 1, 2].forEach(function (k) { var c = [x + 0.99 + k * 0.31, 0.85, 0.62]; mv(function (t) { var a = t - t1; return rotAbout(c, XA, a > 0 ? 18 * Math.min(a, 0.35 + k * 0.22) : 0); }, function () { lathe(B, vadd(c, [-0.13, 0, 0]), XA, [{ len: 0.26, r0: 0.27, r1: 0.27 }], 0, 16); for (var i = 0; i < 6; i++) { B.slot = [RED, YELLOW, LEAF][i % 3]; sphere(B, vadd(c, vmul(around(YA, ZA, i * 1.047), 0.26)), 0.07, 0, 6, 8); } B.slot = 0; }); }); B.slot = RED; mv(function (t) { var a = t - t1; return rotAbout([x + 0.62, -0.2, 0], ZA, a > 0 ? -0.5 * Math.exp(-a * 2) * sm(a / 0.1) : 0); }, function () { box(B, [x + 0.58, 0.1, 0], XA, YA, ZA, [0.07, 0.42, 0.42], 0); }); return { hit: function (t) { t1 = t; on(t, [x, 0, 0], 'whir', { v: 0.7 }); on(t + 0.35, [x, 0, 0], 'blip'); on(t + 0.57, [x, 0, 0], 'blip'); on(t + 0.79, [x + 1.3, 1.7, 0], 'jingle', { k: 1, n: 16 }); }, out: [x + 1.3, 1.78, 0] }; }
  };
  var LINK = {   // how the message travels: [seconds per unit, rope colour, sound]
    fuse: function (P, t0, t1, at1) { withSlot(PORC, function () { tube(B, P, function () { return 0.05; }, { seg: 5 }); }); fuseSpark(at1, t0, t1); on(t0, P[0], 'sizzle'); },
    wire: function (P, t0, t1, at1) { withSlot(RED, function () { tube(B, P, function () { return 0.075; }, { seg: 6 }); }); var m = mv(function (t) { m.hide = t < t0 || t > t1; return m.hide ? IDENT : shift(at1(t)); }, function () { sphere(B, [0, 0, 0], 0.26, 3, 10, 12); }); on(t0, P[0], 'zap', { k: 1, n: 16 }); on(t1, P[P.length - 1], 'zap', { k: 1, n: 16 }); },
    string: function (P, t0, t1, at1) { withSlot(PORC, function () { tube(B, P, function () { return 0.045; }, { seg: 5 }); }); [0.3, 0.7].forEach(function (f) { var c = P[Math.round(f * (P.length - 1))]; pulley(vadd(c, [0, -0.36, 0]), 0.34); withSlot(0, function () { rod(vadd(c, [0, -0.36, 0]), vadd(c, [0, -2.2, 0]), 0.08); }); post(vadd(c, [0, -2.2, 0])); }); B.slot = RED; mv(function (t) { return shift(at1(clamp(t, t0, t1))); }, function () { sphere(B, [0, 0, 0], 0.2, 0, 10, 12); lathe(B, [0, -0.6, 0], YA, [{ len: 0.45, r0: 0.02, r1: 0.18 }], 0, 10); }); on(t0, P[0], 'whir', { v: 0.7 }); },
    capsule: function (P, t0, t1, at1) { glass(function () { tube(B, P, function () { return 0.36; }, { seg: 12 }); }); withSlot(0, function () { [2, P.length - 3].forEach(function (i) { ring(P[i], perp(vnorm(vsub(P[i + 1], P[i - 1]))), vcross(vnorm(vsub(P[i + 1], P[i - 1])), perp(vnorm(vsub(P[i + 1], P[i - 1])))), 0.38, 0.07, { seg: 6 }); }); }); B.slot = YELLOW; mv(function (t) { var a = at1(clamp(t, t0, t1)), b = at1(clamp(t + 0.05, t0 + 0.06, t1 + 0.0001)), T = vsub(b, a); T = vlen(T) < 1e-4 ? XA : vnorm(T); var N = perp(T); return frameM(T, N, vcross(T, N), a); }, function () { lathe(B, [-0.35, 0, 0], XA, [{ len: 0.12, r0: 0.16, r1: 0.25 }, { len: 0.46, r0: 0.22, r1: 0.22 }, { len: 0.12, r0: 0.25, r1: 0.16 }], 0, 14); }); on(t0, P[0], 'whoosh', { v: 0.8 }); },
    ladybird: function (P, t0, t1, at1) { withSlot(WOOD, function () { tube(B, P, function () { return 0.12; }, { seg: 7 }); }); movers.push({ type: 'fn', shared: pick([CRIT.ladybug, CRIT.beetle]), ph: 0, t: 0, boost: 0, spinA: 0, spinV: 0, fn: function (t) { var u = clamp(t, t0, t1), a = at1(u), T = vnorm(vsub(at1(Math.min(t1, u + 0.05)), at1(Math.max(t0, u - 0.05)))), n = vnorm(vsub(YA, vmul(T, vdot(T, YA)))), X = vcross(n, T); return frameM(vmul(X, 1.5), vmul(n, 1.5), vmul(T, 1.5), vmad(a, n, 0.12 + (t > t0 && t < t1 ? 0.05 * Math.abs(Math.sin(t * 16)) : 0))); } }); on(t0, P[0], 'squeak', { v: 0.7 }); },
    plane: function (P, t0, t1, at1) { withSlot(PORC, function () { tube(B, P, function () { return 0.03; }, { seg: 4 }); }); movers.push({ type: 'fn', shared: CRIT.plane, ph: 0, t: 0, boost: 0, spinA: 0, spinV: 0, fn: function (t) { var u = clamp(t, t0, t1), a = at1(u), T = vnorm(vsub(at1(Math.min(t1, u + 0.05)), at1(Math.max(t0, u - 0.05)))), n = vsub(YA, vmul(T, vdot(T, YA))); n = vlen(n) < 0.15 ? perp(T) : vnorm(n); var X = vcross(n, T), g = t > t0 && t < t1 ? 0.5 * Math.sin(t * 7) : 0; var X2 = vadd(vmul(X, Math.cos(g)), vmul(n, Math.sin(g))); return frameM(X2, vcross(T, X2), T, vmad(a, n, 0.2)); } }); on(t0, P[0], 'whir', { v: 1 }); for (var s = t0; s < t1; s += 0.12) on(s, at1(s), null, { k: 0, n: 1 }); },
    cablecar: function (P, t0, t1, at1) { withSlot(6, function () { tube(B, P, function () { return 0.05; }, { seg: 5 }); }); B.slot = RED; mv(function (t) { return mmul(shift(at1(clamp(t, t0, t1))), rotAbout([0, 0, 0], XA, t > t0 ? 0.16 * Math.sin((t - t0) * 6) * Math.exp(-Math.max(0, t - t1)) : 0)); }, function () { rod([0, 0, 0], [0, -0.4, 0], 0.04); box(B, [0, -0.72, 0], XA, YA, ZA, [0.36, 0.3, 0.28], 0); B.slot = YELLOW; box(B, [0, -0.4, 0], XA, YA, ZA, [0.42, 0.05, 0.34], 0); B.slot = PORC; [-1, 1].forEach(function (s) { [-0.16, 0.16].forEach(function (x) { box(B, [x, -0.66, s * 0.285], XA, YA, ZA, [0.11, 0.13, 0.01], 0); }); }); B.slot = 3; [-0.12, 0.12].forEach(function (x) { lathe(B, [x, 0.08, -0.04], ZA, [{ len: 0.08, r0: 0.09, r1: 0.09 }], 0, 10); }); }); on(t0, P[0], 'ding', { v: 0.5 }); }
  };
  var LINKV = { fuse: 7, wire: 13, string: 7, capsule: 11, ladybird: 6, plane: 8, cablecar: 6 };
  var FREE = {   // each returns when the ball at x gets going, for a signal at time t
    gate: function (x, t) { B.slot = RED; mv(function (s) { return shift([0, 1.7 * sm((s - t) / 0.25), 0]); }, function () { box(B, [x + 0.62, 0.2, 0], XA, YA, ZA, [0.07, 0.68, 0.75], 0); B.slot = PORC; box(B, [x + 0.54, 0.25, 0], XA, vnorm([0, 1, 1]), vnorm([0, -1, 1]), [0.02, 0.1, 0.7], 0); }); withSlot(0, function () { [-1, 1].forEach(function (s) { rod([x + 0.62, -0.5, s * 0.86], [x + 0.62, 2.7, s * 0.86], 0.08); }); rod([x + 0.62, 2.7, -0.86], [x + 0.62, 2.7, 0.86], 0.08); }); on(t, [x, 1, 0], 'click'); return { go: t + 0.15, v: 2.6, at: [x + 0.62, 2.7, -0.86] }; },
    boot: function (x, t) { return swinger(x, t, function (p) { B.slot = BLUE; tube(B, line3(p, vadd(p, [0, -2.2, 0]), 6), function (i) { return 0.3 - 0.015 * i; }, { seg: 12 }); B.slot = TERRA; lathe(B, vadd(p, [0, -2.95, 0]), YA, [{ len: 0.95, r0: 0.34, r1: 0.4 }, { len: 0.12, r0: 0.45, r1: 0.45 }], 0, 16); ellipsoid(B, vadd(p, [0.32, -2.98, 0]), XA, YA, ZA, [0.62, 0.3, 0.33], 0, 10, 16); B.slot = 7; box(B, vadd(p, [0.22, -3.27, 0]), XA, YA, ZA, [0.66, 0.06, 0.33], 0); }, 'clunk'); },
    mallet: function (x, t) { return swinger(x, t, function (p) { B.slot = WOOD; rod(p, vadd(p, [0, -3.05, 0]), 0.09); B.slot = [RED, YELLOW, 7][ri(0, 2)]; lathe(B, vadd(p, [-0.5, -3.1, 0]), XA, [{ len: 0.14, r0: 0.4, r1: 0.45 }, { len: 1.05, r0: 0.4, r1: 0.4 }, { len: 0.14, r0: 0.45, r1: 0.4 }], 0, 20); }, 'knock'); },
    glove: function (x, t) {
      var go = t + 0.1, x0 = x - 4.2; function ext(s) { return s < t ? 0 : s < go ? (s - t) / 0.1 * 1.55 : 1.55 * Math.max(0.12, Math.exp(-(s - go) * 1.6) * (0.75 + 0.25 * Math.cos((s - go) * 16))); }
      withSlot(BLUE, function () { box(B, [x0 - 0.4, 0.1, 0], XA, YA, ZA, [0.5, 0.6, 0.65], 0); });
      B.slot = 3; mv(function (s) { return frameM([1.6 + ext(s), 0, 0], [0, 1, 0], [0, 0, 1], [x0 + 0.1, 0.05, 0]); }, function () { var c = []; for (var i = 0; i <= 90; i++) c.push([i / 90, 0.26 * Math.cos(i / 90 * 14 * Math.PI), 0.26 * Math.sin(i / 90 * 14 * Math.PI)]); tube(B, c, function () { return 0.035; }, { seg: 4 }); });
      B.slot = RED; mv(function (s) { return shift([ext(s), 0, 0]); }, function () { var q = [x0 + 2.1, 0.05, 0]; ellipsoid(B, q, XA, YA, ZA, [0.52, 0.46, 0.44], 0, 14, 18); ellipsoid(B, vadd(q, [-0.05, 0.32, 0.22]), XA, YA, ZA, [0.32, 0.18, 0.17], 0, 10, 12); B.slot = PORC; lathe(B, vadd(q, [-0.72, 0, 0]), XA, [{ len: 0.36, r0: 0.36, r1: 0.34 }], 0, 16); });
      on(go, [x, 0, 0], 'punch', { k: 1, n: 10 }); return { go: go, v: 6.5, at: [x0 - 0.4, 0.7, 0], from: x0 - 1.1 };
    },
    teacup: function (x, t) { B.slot = pick([PORC, PINK, YELLOW]); var pv = [x + 0.55, 0.9, 0]; mv(function (s) { return rotAbout(pv, ZA, -1.75 * sm((s - t) / 0.45) + 1.75 * sm((s - t - 1.8) / 0.8)); }, function () { lathe(B, [x, 0.55, 0], YA, [{ len: 0.75, r0: 0.4, r1: 0.78, bulge: 0.12, cap1: false }], 0, 22); ring([x, 1.3, 0], XA, ZA, 0.78, 0.05, { seg: 6 }); ring([x - 0.85, 0.95, 0], XA, YA, 0.24, 0.06, { seg: 5 }); }); withSlot(0, function () { [-1, 1].forEach(function (s) { rod([x + 0.55, -0.5, s * 0.86], [x + 0.55, 0.9, s * 0.86], 0.08); }); rod([x + 0.55, 0.9, -0.86], [x + 0.55, 0.9, 0.86], 0.07); }); on(t + 0.1, [x, 1, 0], 'clink'); return { go: t, v: 3, cup: function (u) { var g = 1.75 * sm(u / 0.45), q = 0.15 + 1.25 * Math.pow(clamp((u - 0.17) / 0.31, 0, 1), 2), c = Math.cos(g), k = Math.sin(g); return [pv[0] - 0.55 * c + q * k, pv[1] + 0.55 * k + q * c, 0]; }, at: [x + 0.55, 0.9, -0.86] }; },
    fan: function (x, t) { var c = [x - 1.75, 0.35, 0], go = t + 0.45; withSlot(3, function () { [0, 0.4].forEach(function (d) { ring(vmad(c, XA, 0.05 + d), YA, ZA, 0.95, 0.06, { seg: 6 }); }); for (var k = 0; k < 8; k++) { var d = around(YA, ZA, k * Math.PI / 4); tube(B, [vadd(vmad(c, XA, 0.05), vmul(d, 0.95)), vadd(vmad(c, XA, 0.45), vmul(d, 0.95)), vadd(vmad(c, XA, 0.52), vmul(d, 0.15))], function () { return 0.025; }, { seg: 4 }); } }); withSlot(BLUE, function () { lathe(B, vmad(c, XA, -0.45), XA, [{ len: 0.5, r0: 0.25, r1: 0.32 }], 0, 16); rod(vadd(c, [-0.2, 0, 0]), [c[0] - 0.2, -0.5, 0], 0.13); }); B.slot = YELLOW; mv(function (s) { var a = s - t; return rotAbout(c, XA, a > 0 ? 26 * (a < 0.4 ? a * a / 0.8 : a < 2.5 ? a - 0.2 : 2.3 + 0.7 * (1 - Math.exp(-(a - 2.5) / 0.7))) : 0); }, function () { for (var k = 0; k < 4; k++) { var d = around(YA, ZA, k * Math.PI / 2), e = vcross(XA, d); ellipsoid(B, vadd(vmad(c, XA, 0.22), vmul(d, 0.48)), d, vnorm(vadd(e, vmul(XA, 0.6))), vcross(d, vnorm(vadd(e, vmul(XA, 0.6)))), [0.4, 0.2, 0.04], 0, 8, 12); } B.slot = RED; sphere(B, vmad(c, XA, 0.25), 0.15, 0, 8, 12); }); on(t, c, 'whir', { v: 1.3 }); for (var k = 0; k < 8; k++) on(t + 0.2 + k * 0.1, vmad(c, XA, 0.6), null, { k: 0, n: 3, d: XA }); return { go: go, v: 4.2, at: vadd(c, [-0.2, 0.3, 0]) }; },
    springer: function (x, t) { var hit = t + 0.55; function d(s) { var a = s - t; return a < 0 ? 0 : a < 0.45 ? -0.75 * sm(a / 0.45) : a < 0.55 ? -0.75 + 0.85 * (a - 0.45) / 0.1 : 0.1 * Math.exp(-(a - 0.55) * 6) * Math.cos((a - 0.55) * 30); } var x0 = x - 2.6; withSlot(RED, function () { box(B, [x0, 0.05, 0], XA, YA, ZA, [0.12, 0.6, 0.6], 0); }); B.slot = 0; mv(function (s) { return shift([d(s), 0, 0]); }, function () { rod([x0 - 1.0, 0, 0], [x - 0.75, 0, 0], 0.09); lathe(B, [x - 0.8, 0, 0], XA, [{ len: 0.25, r0: 0.38, r1: 0.42 }], 0, 18); B.slot = YELLOW; sphere(B, [x0 - 1.1, 0, 0], 0.27, 0, 10, 14); }); B.slot = 3; mv(function (s) { return frameM([1.68 + d(s), 0, 0], YA, ZA, [x0 + 0.12, 0, 0]); }, function () { var c = []; for (var i = 0; i <= 100; i++) c.push([i / 100, 0.27 * Math.cos(i / 100 * 16 * Math.PI), 0.27 * Math.sin(i / 100 * 16 * Math.PI)]); tube(B, c, function () { return 0.04; }, { seg: 5 }); }); on(t, [x0, 0, 0], 'squeak', { v: 0.6 }); on(hit, [x, 0, 0], 'boing', { v: 1.3, k: 1, n: 10 }); return { go: hit, v: 6.2, at: [x0, 0.65, 0] }; }
  };
  function swinger(x, t, build, snd) {   // something on a pivot that draws back, then swings into the ball
    var pv = [x - 1.0 - 0.45, 3.05, 0], hit = t + 0.52; function a(s) { s -= t; if (s < 0) return -0.12; if (s < 0.36) return -0.12 - 0.85 * sm(s / 0.36); if (s < 0.6) return -0.97 + 1.55 * Math.pow((s - 0.36) / 0.24, 1.5); return 0.58 * Math.exp(-(s - 0.6) * 1.2) * Math.cos((s - 0.6) * 4.5); }
    mv(function (s) { return rotAbout(pv, ZA, a(s)); }, function () { build(pv); });
    withSlot(0, function () { [-1, 1].forEach(function (s) { rod([pv[0], -0.5, s * 0.9], [pv[0], pv[1], s * 0.9], 0.1); }); rod(vadd(pv, [0, 0, -0.9]), vadd(pv, [0, 0, 0.9]), 0.1); });
    on(hit, [x, 0, 0], snd, { v: 1.3 }); on(hit - 0.15, [x, 0, 0], 'whoosh', { v: 0.35 }); return { go: hit, v: 5.5, at: vadd(pv, [0, 0, -0.9]) };
  }
  function gadget() {
    var xT = 2.4, tk = pick(Object.keys(TRIG)), n = chance(0.35) ? 2 : 1, dy = st.leg === 'climb' ? rnd(4, 7.5) : st.leg === 'dive' ? -rnd(4, 7.5) : rnd(-2.2, 2.6), a = st.want, gx = xT + 3.4, th = THEMES[areas[0].t].q, i, kinds = [];
    shelf(-0.3, xT + 2.2, 0); var trig = TRIG[tk](xT), tin = track([0, 0, 0]).line([xT + (trig.stop || 0), 0, 0], st.v0), t = tin.now; trig.hit(t); tin.to([xT - 0.35, 0, 0], 0.5); look3(0, tin);
    var from = trig.out, links = shuffled(Object.keys(LINK)), li = 0;
    function link(a, b, t0) {
      var hgt = Math.max(a[1], b[1]) + rnd(1.4, 2.2), k = links[li++ % links.length], P = resample(catmull([a, [a[0] + 0.5, hgt, a[2] - 0.4], [(a[0] + b[0]) / 2, hgt + 0.3, (a[2] + b[2]) / 2], [b[0] - 0.4, hgt, b[2]], b], 10), 0.2), L = P.length * 0.2 / LINKV[k], q = { pts: P, S: P.map(function (_, j) { return j / (P.length - 1); }) }, t1 = t0 + L;
      function at1(s) { return pathAt(q, clamp((s - t0) / L, 0, 1)).p; }
      LINK[k](P, t0, t1, at1); look3(t0, at1); return t1;
    }
    t += 0.12;
    for (i = 0; i < n; i++) {
      var k, tries = 0; do { k = wpick(th); tries++; } while ((rube.gags.indexOf(k) >= 0 || !DEV[k]) && tries < 20); rube.gags.push(k); if (rube.gags.length > 7) rube.gags.shift(); kinds.push(k);
      var r = DEV_R[k], c = [gx + r * 0.62, 1.3 + (dy > 0 ? dy * 0.6 * (i + 0.5) / n : dy * 0.35 * i / n), -(r * 0.62 + 1.7)]; gx += r * 1.25 + 1.4;
      var ta = link(from, vadd(c, [-r * 0.14, r * 0.05, r * 0.05]), t); B.slot = ri(0, 5);
      var dv = { c: c, r: r * 0.75, kind: k, movers: [], id: 900 + i, wet: false }; curDev = dv; devs.push(dv); DEV[k](900 + i, c); curDev = null; st.hang.push([c, r]);
      (function (dv) { on(ta, c, null, { fn: function () { react(dv, prox(vdist(dv.c, cam.pos) * 0.6)); } }); })(dv); on(ta, c, null, { k: 1, n: 12 }); look3(ta, [c[0], c[1] - 0.2, c[2] + 1]); on(ta + 0.45, c, null, { fn: (function (dv) { return function () { react(dv, 0); }; })(dv) });
      from = vadd(c, [r * 0.14, r * 0.05, r * 0.05]); t = ta + 0.95;
    }
    var fk = pick(Object.keys(FREE)), x = gx + 2.4, aim = { gate: [0.62, 2.7, -0.86], boot: [-1.45, 3.05, -0.9], mallet: [-1.45, 3.05, -0.9], glove: [-4.6, 0.7, 0], fan: [-1.95, 0.65, 0], springer: [-2.6, 0.65, 0], teacup: [0.55, 0.9, -0.86] }[fk];
    // the next ball waits higher or lower, and facing another way
    var M = facing([x + (Math.abs(a) > 0.6 ? 1.2 : 0), dy, 0], a), tb = link(from, ap(M, aim), t), nb = newBall(), tl, go;
    placed(M, function () {
      var f = FREE[fk](0, tb); tl = track([0, f.cup ? 1.05 : 0, 0]).wait(f.go); go = f.go; if (f.cup) { tl.add(0.48, function (u) { return f.cup(u * 0.48); }).fly([2.7, 0, 0], 0.02); on(tl.now, tl.pos, 'tock'); } tl.line([5, 0, 0], f.v);
      shelf(fk === 'glove' ? -5.2 : fk === 'springer' ? -3 : fk === 'fan' ? -2.4 : -1.9, 5, 0); look3(tb, [0, 0.3, 0]); look3(go, tl); ball(nb, tl, null, tl.now);
    });
    ball(st.inB, tin, 0); st.outB = nb; st.dur = tl.now; st.v = tl.v; st.wide = 1.1 + Math.abs(dy) * 0.03; st.drop = dy < -3; exit(ap(M, tl.pos), a);
    st.name = kinds.map(function (k) { return NAMES[k] || k; }).join(' + '); st.name = { button: 'Button', lever: 'Lever', bell: 'Bell', trap: 'Mousetrap', drum: 'Drum', cushion: 'Whoopee cushion', toggle: 'Light switch', jackpot: 'Slot machine' }[tk] + ' \u2192 ' + st.name.toLowerCase() + ' \u2192 ' + { gate: 'gate', boot: 'boot', mallet: 'mallet', glove: 'boxing glove', fan: 'fan', springer: 'spring plunger', teacup: 'teacup' }[fk];
  }

  /* ---------- the first step: a string to pull and a ball to push ---------- */
  function startStep() {
    var go = 0.52, tl = track([0, 0, 0]).wait(go).line([5, 0, 0], 5), hx = 1.9, hz = 1.7, hy = 1.6, top = 5.4; shelf(-3.4, 5, 0, { w: 1.1 });
    withSlot(3, function () { ring([0, -0.47, 0], XA, ZA, 0.36, 0.06, { seg: 6 }); });
    swingerStart(go);
    withSlot(1, function () { tube(B, resample(catmull([[-3, -0.5, -0.9], [-3, 4.4, -0.9], [-2.3, top + 0.3, -0.6], [0, top + 0.5, 0.4], [hx + 0.1, top + 0.3, hz]], 10), 0.2), function () { return 0.15; }, { seg: 8 }); }); pulley([hx, top - 0.1, hz], 0.32); pulley([-1.45, top - 0.1, 0], 0.32);
    rope([[hx, top + 0.2, hz], [0.3, top + 0.22, 0.8], [-1.45, top + 0.2, 0], [-1.75, 4.2, 0], [-1.5, 3.1, 0]], 0.045, PORC);
    B.slot = PORC; mv(function () { var h = top - 0.1 - hy + pullY(); return frameM([1, 0, 0], [0, h, 0], [0, 0, 1], [hx, top - 0.1 - h, hz]); }, function () { rod([0, 0, 0], [0, 1, 0], 0.045); });
    B.slot = RED; var hm = mv(function () { return shift([hx + 0.04 * Math.sin(animT * 1.7), hy - pullY(), hz]); }, function () { ring([0, -0.42, 0], XA, YA, 0.42, 0.13, { seg: 10 }); B.slot = YELLOW; sphere(B, [0, 0.06, 0], 0.18, 0, 10, 12); });
    devs.push({ c: [hx, hy - 0.4, hz], r: 0.95, kind: 'pull', movers: [hm], id: 1 }, { c: [0, 0, 0], r: 0.7, kind: 'push', movers: [], id: 2 });
    lamp([-3, 5.2, -0.9]); st.outB = st.inB; ball(st.inB, tl, null, tl.now); st.dur = tl.now; st.v = tl.v; look3(-1e9, [0.6, 1.5, 0.6]); look3(go, tl); st.ready = true; st.wide = 0.95; exit(tl.pos, 0);
  }
  function pullY() { return 1.25 * (rube ? rube.pull : 0); }
  function swingerStart(go) { var f = FREE.boot(0, 0); st.ev.forEach(function (e) { e.o.boot = true; }); return f; }

  /* ---------- the grand finale ---------- */
  var GLYPH = { T: [[0, 1, 1, 1], [0.5, 1, 0.5, 0]], H: [[0, 0, 0, 1], [1, 0, 1, 1], [0, 0.5, 1, 0.5]], E: [[0, 0, 0, 1], [0, 1, 1, 1], [0, 0.5, 0.8, 0.5], [0, 0, 1, 0]], N: [[0, 0, 0, 1], [0, 1, 1, 0], [1, 0, 1, 1]], D: [[0, 0, 0, 1], [0, 1, 0.6, 1], [0.6, 1, 1, 0.7], [1, 0.7, 1, 0.3], [1, 0.3, 0.6, 0], [0.6, 0, 0, 0]] };
  function finale() {
    var cx = 10, fy = -1.7, tl = track([0, 0, 0]).line([1.5, 0, 0], st.v0), i, k; shelf(-0.3, 1.7, 0);
    // a round stage, a podium and a trophy for the ball to land in
    withSlot(WOOD, function () { lathe(B, [cx, fy - 0.5, 0], YA, [{ len: 0.5, r0: 7.6, r1: 8 }], 0, 56); }); withSlot(RED, function () { lathe(B, [cx, fy, 0], YA, [{ len: 0.06, r0: 7.4, r1: 7.4 }], 0, 56); });
    withSlot(st.trim, function () { ring([cx, fy + 0.02, 0], XA, ZA, 8, 0.14, { seg: 8 }); }); post([cx, fy - 0.5, 0]); [2.2, 4.3].forEach(function (a) { post([cx + Math.cos(a) * 5, fy - 0.5, Math.sin(a) * 5]); });
    withSlot(PORC, function () { lathe(B, [cx, fy, 0], YA, [{ len: 0.6, r0: 2.2, r1: 2.2 }, { len: 0.6, r0: 1.5, r1: 1.5 }], 0, 36); }); var cy = fy + 1.2;
    withSlot(YELLOW, function () { lathe(B, [cx, cy, 0], YA, [{ len: 0.25, r0: 0.85, r1: 0.7 }, { len: 0.2, r0: 0.6, r1: 0.22 }, { len: 0.7, r0: 0.18, r1: 0.18 }, { len: 0.16, r0: 0.34, r1: 0.34 }, { len: 1.5, r0: 0.3, r1: 1.15, bulge: 0.34, cap1: false }], 0, 32); ring([cx, cy + 2.8, 0], XA, ZA, 1.15, 0.08, { seg: 6 }); [-1, 1].forEach(function (s) { ring([cx + s * 1.3, cy + 2.1, 0], XA, YA, 0.45, 0.1, { seg: 6 }); }); });
    // a drum to bounce off
    var dr = [4, -1.0, 0]; tl.fly([dr[0], dr[1] + 0.5, 0], 0.6); var tb = tl.now; tl.fly([cx, cy + 2.75, 0], 3.4); var tc = tl.now; tl.to([cx, cy + 2.55, 0], 0.15);
    B.slot = BLUE; mv(function (t) { var a = t - tb, q = a > 0 ? 0.4 * Math.exp(-a * 4) * Math.cos(a * 18) : 0; return scaleAt([dr[0], fy, 0], [1, 1 - q * 0.5, 1]); }, function () { lathe(B, [dr[0], fy, 0], YA, [{ len: 0.65, r0: 1.0, r1: 1.1 }], 0, 26); B.slot = PORC; lathe(B, [dr[0], fy + 0.62, 0], YA, [{ len: 0.08, r0: 1.05, r1: 1 }], 0, 26); }); on(tb, dr, 'drum', { v: 1.4 }); on(tc, [cx, cy + 2.6, 0], 'ding', { v: 1.5, k: 1, n: 30 });
    // THE END, lit one letter at a time
    var zs = -5, yl = 5.6, wL = 1.6, hL = 2.7, x = cx - 7.55, word = 'THE END', tL = tc + 0.45, nL = 0, SC = [523, 659, 784, 1047, 1319, 1568];
    for (i = 0; i < word.length; i++) { if (word[i] === ' ') { x += 1.3; continue; } (function (g, x, t0, n) {
      function strokes(r, mat) { g.forEach(function (q) { var a = [x + q[0] * wL, yl + q[1] * hL, zs], b = [x + q[2] * wL, yl + q[3] * hL, zs]; rod(a, b, r, mat); sphere(B, a, r, mat, 8, 10); sphere(B, b, r, mat, 8, 10); }); }
      withSlot(RED, function () { strokes(0.2, 0); }); var m = mv(function (t) { m.hide = t < t0; return IDENT; }, function () { strokes(0.24, 3); });
      on(t0, [x + 0.8, yl + 1.3, zs], 'note', { f: SC[n], v: 1.6, k: 1, n: 16 });
    })(GLYPH[word[i]], x, tL + nL * 0.28, nL); nL++; x += wL + 0.85; }
    withSlot(st.trim, function () { [-1, 1].forEach(function (s) { rod([cx + s * 8.5, fy, zs], [cx + s * 8.5, yl + hL + 1.1, zs], 0.2); sphere(B, [cx + s * 8.5, yl + hL + 1.3, zs], 0.4, 0, 10, 14); }); [yl - 0.7, yl + hL + 0.7].forEach(function (y) { rod([cx - 8.5, y, zs], [cx + 8.5, y, zs], 0.14); }); for (k = 0; k < 6; k++) { var px = cx - 7.55 + 0.8 + k * 2.45 + (k > 2 ? 1.3 : 0); rod([px, yl - 0.7, zs], [px, yl, zs], 0.07); rod([px, yl + hL, zs], [px, yl + hL + 0.7, zs], 0.07); } });
    for (var h = 0; h < 2; h++) (function (h) { var m = mv(function (t) { m.hide = t < tc || (t > tc + 2.5 && Math.floor(t * 3) % 2 === h); return IDENT; }, function () { for (var j = h; j <= 20; j += 2) { sphere(B, [cx - 8 + j * 0.8, yl + hL + 0.95, zs], 0.15, 3, 6, 8); sphere(B, [cx - 8 + j * 0.8, yl - 0.95, zs], 0.15, 3, 6, 8); } }); })(h);
    light([cx - 4, yl + 1, zs + 2.5], 13); light([cx + 4, yl + 1, zs + 2.5], 13);
    // guests: two objects that join in, and an audience of eyes
    var gs = shuffled(['carousel', 'jack', 'teddy', 'octopus', 'duck', 'teeth', 'nose', 'train']).slice(0, 2), tp = tL + nL * 0.28 + 0.3, dvs = [];
    gs.forEach(function (g, j) { var c = [cx + (j ? 4.6 : -4.4), fy + 2.6, -1.9]; withSlot(st.trim, function () { rod([c[0], fy, c[2]], c, 0.2); lathe(B, [c[0], fy, c[2]], YA, [{ len: 0.2, r0: 0.7, r1: 0.5 }], 0, 18); }); B.slot = ri(0, 5); var dv = { c: c, r: DEV_R[g] * 0.75, kind: g, movers: [], id: 950 + j, wet: false }; curDev = dv; devs.push(dv); DEV[g](950 + j, c); curDev = null; dvs.push(dv); });
    [[-6.6, 0.5], [6.6, 0.4], [-6.9, 2.2], [6.9, 2]].forEach(function (q, j) { var r = 0.55 + 0.12 * (j % 3), c = [cx + q[0], fy + 1.5 + 0.35 * j, q[1]]; withSlot(pick([PINK, LEAF, BLUE]), function () { rod([c[0], fy, c[2]], [c[0], c[1] - r * 0.8, c[2]], 0.13); }); addEye({ c: c, r: r, look: [0, 0, 1], rest: [0, 0, 1], seed: rnd(100) }); });
    // confetti, fireworks and applause
    on(tc + 0.4, [cx, 0, 0], null, { fn: function () { var c = rubeCell(); if (c) { c.wide = 2.25; c.party = true; } } });
    on(tp, [cx, 4, 0], 'fanfare', { v: 1.6 }); on(tp + 1.4, [cx, 3, 0], 'clap', { v: 1.8 }); on(tp + 5, [cx, 3, 0], 'clap', { v: 1.4 }); on(tp + 9, [cx, 3, 0], 'clap', { v: 1 });
    [-1, 1].forEach(function (s) { var g = [cx + s * 6.4, fy, 3.6]; withSlot(YELLOW, function () { lathe(B, g, vnorm([-s * 0.35, 1, -0.1]), [{ len: 1.3, r0: 0.3, r1: 0.5, cap1: false }], 0, 18); }); [0, 1.5, 4, 8].forEach(function (d) { on(tp + d, vadd(g, [0, 1.3, 0]), 'pop', { v: 1.5, k: 20, n: 160, d: [-s * 0.4, 1, -0.1] }); }); });
    dvs.forEach(function (dv, j) { for (var q = 0; q < 7; q++) on(tp + 0.6 + j * 0.9 + q * 2.6, dv.c, null, { fn: function () { react(dv, 0.5); } }); });
    for (i = 0; i < 26; i++) (function (t0) { var p = [cx + rnd(-13, 13), rnd(9, 17), rnd(-16, -8)], u = 0.75; for (var q = 0; q < 9; q++) on(t0 - u + u * q / 9, [p[0], fy + (p[1] - fy) * Math.sqrt(q / 9), p[2]], null, { k: 1, n: 2 }); on(t0, p, 'firework', { v: 1.6, k: 10 + ri(0, 5), n: 130 }); if (chance(0.5)) on(t0 + 0.12, p, null, { k: 10 + ri(0, 5), n: 50 }); })(tp + 0.9 + i * 0.55 + i * i * 0.022);
    on(tp + 6, [cx, 0, 0], null, { fn: function () { if (rube) { rube.over = true; showRube(); } } });
    withSlot(rube.pipe, function () { sphere(B, [cx, -4.6, 0], 0.85, 0, 14, 20); });
    ball(st.inB, tl, 0); st.outB = st.inB; st.dur = 1e9; st.v = 3; st.wide = 1.25; look3(0, tl); look3(tc + 0.4, [cx, 3.3, -1.5]); exit([cx, 0, 0], 0);
  }
  function rubeFinish() {   // swap everything after the next bit of track for the finale
    var r = rube; if (!r || r.ready || r.ending) return false; var c = rubeCell(); if (!c) return false;
    var keep = RTRACK[c.kind] ? r.cur : r.cur + 1; while (r.n <= keep) addStep(); r.ending = true;
    cells = cells.filter(function (q) { if (q.no <= keep) return true; if (vdist(q.mid, cam.pos) < 60) spawn(0, q.mid, YA, 40); dropRube(q); return false; });
    var a = cells[cells.length - 1].after; for (var k in a) r[k] = a[k]; r.leg = { k: 'level', y: r.p[1], n: 9 };
    if (crowd(0, 8) > 4) addStep('curve');   // turn away first if the stage would not fit
    var f = addStep('finale'); cells = cells.filter(function (q) { if (q === f || q.no >= r.cur || !q.vox) return true; var n = 0; q.vox.forEach(function (key) { if (f.vox.has(key)) n++; }); if (n < 3) return true; dropRube(q); return false; }); play('whoosh', 0.6); showRube(); return true;
  }

  /* ---------- running it ---------- */
  var RNAME = { curve: 'Rolling along', sbend: 'S-bend', hills: 'Rolling hills', glasstube: 'Glass tube', loop: 'Loop the loop', helix: 'Spiral', dominoes: 'Dominoes', stairs: 'Musical stairs', pegs: 'Peg board', trampolines: 'Mushrooms and drums', cradle: 'Newton\u2019s cradle', seesaw: 'Seesaw', cannon: 'Cannon', wrecking: 'Wrecking ball', screw: 'Screw lift', wheel: 'Teacup wheel', train: 'Train ride', toaster: 'Giant toaster', catapult: 'Catapult', bowling: 'Strike!', pinball: 'Pinball', funnel: 'Whirlpool funnel', crane: 'Magnet crane', whale: 'Whale spout', frog: 'Hungry frog', trays: 'Tipping trays', conveyor: 'Duck conveyor', plunge: 'The big drop', coaster: 'Chain lift', vacuum: 'Up the tube', pole: 'Barber\u2019s pole', record: 'Record player', octopus: 'Juggling octopus', saucer: 'Beamed up', pirate: 'Pirate ship', tuba: 'Tuba blast', domspiral: 'Domino staircase', umbrella: 'Umbrella drop', trapdoors: 'Trapdoors', zigzag: 'Zigzag chutes', finale: 'The grand finale', start: 'Pull the string' };
  var RTRACK = { curve: 3, sbend: 2, hills: 1.5, glasstube: 1.5, loop: 1.3, helix: 1.2, plunge: 0.6, coaster: 0.7, vacuum: 0.7 }, RCLIMB = { vacuum: 3, coaster: 2, curve: 1 }, RDIVE = { plunge: 2.4, helix: 1.8, hills: 0.8, glasstube: 0.8, loop: 1.2, sbend: 0.6 };
  var RUP = { seesaw: 1, cannon: 1, wrecking: 1, lift: 1.5, screw: 1, wheel: 1, toaster: 1, catapult: 1, pinball: 1, crane: 1, whale: 1, conveyor: 1, pole: 1.4, octopus: 0.8, saucer: 1.4, pirate: 1.4, tuba: 1.4, domspiral: 1.4 }, RFLAT = { dominoes: 1.4, trampolines: 1, cradle: 1, train: 1, bowling: 1.2, frog: 1.2, record: 1.5, octopus: 1 }, RDOWN = { stairs: 1.2, pegs: 1.2, funnel: 1.2, trays: 1.2, umbrella: 1.5, trapdoors: 1.4, zigzag: 1.5 }, RSTRAIGHT = { loop: 1, helix: 1 }, RCOIL = { helix: 1, vacuum: 1, pole: 1, domspiral: 1, record: 1, octopus: 1, saucer: 1, umbrella: 1 };   // RCOIL: no lamps or eyes on stalks growing through these
  function choose() {
    var r = rube, y = r.p[1] - r.leg.y, w = {}, k, L = r.leg.k;
    if (!r.n) return 'start';
    if (r.lastTrack) {
      if (chance(L === 'level' ? S.rgags : S.rgags * (0.5 + 0.5 * S.rgags))) return 'gadget';
      (L === 'climb' ? [[RUP, 1]] : L === 'dive' ? [[RDOWN, 1]] : [[RUP, y > 9 ? 0 : clamp(0.35 - y * 0.12, 0.08, 3)], [RFLAT, 1.6], [RDOWN, y < -9 ? 0 : clamp(0.45 + y * 0.15, 0.1, 3)]]).forEach(function (q) { for (k in q[0]) if (q[1]) w[k] = q[0][k] * q[1]; });
    } else { var T = L === 'climb' ? RCLIMB : L === 'dive' ? RDIVE : RTRACK; for (k in T) w[k] = T[k] * (RSTRAIGHT[k] && Math.abs(st.want) > 0.6 ? 0.2 : 1); }
    r.hist.forEach(function (h) { if (w[h] && Object.keys(w).length > 1) delete w[h]; }); return wpick(w);
  }
  /* ---------- the route: it climbs, dives and turns, and keeps clear of what it has already built ---------- */
  function voxKey(x, y, z) { return ((Math.round(x / 3) + 2e5) * 4e5 + Math.round(z / 3) + 2e5) * 2e3 + Math.round(y / 3) + 1e3; }
  function voxAt(p) { var v = rube.vox.get(voxKey(p[0], p[1], p[2])); return v === undefined ? -1 : v; }
  function dropRube(c) { (c.vox || []).forEach(function (k) { if (rube.vox.get(k) === c.no) rube.vox.delete(k); }); disposeCell(c); }
  function nextLeg() {   // a few machines up, a few down, or a wander on the level
    var r = rube, y = r.p[1], tw = S.rtwist, was = r.leg && r.leg.k, w = { climb: y > 60 ? 0 : (1.2 - y * 0.012) * tw, dive: y < -60 ? 0 : (1.2 + y * 0.012) * tw, level: was ? 1.2 + 1.2 * (1 - tw) : 0.01 };
    if (was && was !== 'level') delete w[was]; else if (was && tw > 0) w.level *= 0.3; var k = tw < 0.03 ? 'level' : wpick(w);
    r.leg = { k: k, y: k === 'level' && tw < 0.03 ? 0 : y, n: k === 'climb' ? ri(2, 4) : k === 'dive' ? ri(2, 3) : ri(2, 3), spin: chance(0.45) };
  }
  function crowd(a, wideBy) {   // how much stands in the way of heading off at angle a
    var r = rube, n = 0, h = r.h + a, D = [Math.cos(h), 0, Math.sin(h)], Z = [-D[2], 0, D[0]], q0 = vadd(r.p, [Math.cos(r.h + a / 2) * 9, 0, Math.sin(r.h + a / 2) * 9]), sl = r.leg.k === 'climb' ? 0.22 : r.leg.k === 'dive' ? -0.3 : 0;
    for (var d = 0; d <= 44; d += 4) [-1, 0, 1, 2.2].forEach(function (s) { [-5, 0, 5].forEach(function (y) { var p = vadd(vmad(vmad(q0, D, d), Z, s * (wideBy || 4)), [0, y + sl * d, 0]); if (vdist(p, r.p) > 8 && voxAt(p) >= 0) n += s > 2 ? 0.5 : 1; }); });
    return n;
  }
  function plan() {   // which way to turn: what this stretch would like, as long as the way is clear
    var r = rube, tw = S.rtwist, want = (r.leg.spin ? rnd(-1.8, -1) : rnd(-1.1, 1.3)) * tw   /* a tight spiral, or a wander */ + (1 - tw) * clamp(rnd(-0.75, 0.75) - r.h, -0.8, 0.8), best = 0, bs = 1e9;
    for (var i = 0; i <= 16; i++) { var a = -2.1 + i * 0.2, q = Math.abs(a - want) * 2 + crowd(a) * 0.6; if (q < bs) { bs = q; best = a; } }
    return best;
  }
  function addStep(force) {   // build the next step where the last one ends; if it would run into something, try others and keep the clearest
    var r = rube, seed = (S.seed | 0) * 2654435761 + 99 + r.n * 83492791, best = 0, bh = 1e9, gags = r.gags.slice(), q;
    R = mulberry((seed + 7) | 0); if (r.leg.n <= 0 && !r.lastTrack && !force) nextLeg(); if (r.lastTrack && !force) r.leg.n--;
    for (var i = 0; i < 8; i++) { r.gags = gags.slice(); q = makeStep(force, seed + i * 77003); if (q.hits < bh) { bh = q.hits; best = i; } if (force || q.hits <= 5) break; }
    if (i === 8 && best !== 7) { r.gags = gags.slice(); q = makeStep(force, seed + best * 77003); }
    return placeStep(q);
  }
  function pointGrid() {   // a set of points that can say whether one of them is near
    var g = new Map(); function key(x, y, z) { return ((x + 500) * 1000 + y + 500) * 1000 + z + 500; }
    return { add: function (p) { var k = key(Math.floor(p[0] / 2), Math.floor(p[1] / 2), Math.floor(p[2] / 2)), a = g.get(k); if (a) a.push(p); else g.set(k, [p]); },
      near: function (p, R) { if (!g.size) return false; for (var x = Math.floor((p[0] - R) / 2); x <= Math.floor((p[0] + R) / 2); x++) for (var y = Math.floor((p[1] - R) / 2); y <= Math.floor((p[1] + R) / 2); y++) for (var z = Math.floor((p[2] - R) / 2); z <= Math.floor((p[2] + R) / 2); z++) { var a = g.get(key(x, y, z)); if (a) for (var i = 0; i < a.length; i++) if (vdist(a[i], p) < R) return true; } return false; } };
  }
  function makeStep(force, seed) {
    var r = rube, k; R = mulberry(seed | 0);
    B = new Builder(); GB = new Builder(); marbles = []; swims = []; ports = []; occ = []; eyes = []; sockets = []; cols3 = []; movers = []; paths = []; devs = []; lights = []; emitters = []; plugs = []; curDev = null;
    var TH = ['workshop', 'kitchen', 'clock', 'garden', 'sea', 'toys', 'space', 'fractal']; areas = [{ t: S.theme === 'mixed' ? pick(TH) : S.theme, p: [0, 0, 0] }];
    st = { ev: [], foc: [], posts: [], hang: [], inB: r.ball, v0: r.v, wide: 1, trim: r.trim, want: force ? 0 : plan(), leg: r.leg.k, v: 4 }; if (force === 'curve') st.want = plan(); k = force || choose(); B.slot = 0;
    STEP[k](); var s = st, e = s.exit, isT = !!RTRACK[k];
    var ch = Math.cos(r.h), sh = Math.sin(r.h), fr = frameM([ch, 0, sh], YA, [-sh, 0, ch], r.p), out = pointGrid(), all = pointGrid(), others = pointGrid(), trk = [], pipes = [], cross = 0;
    // where the ball goes, here and in the steps around: no pipe may cut through it
    movers.forEach(function (m) { if (!m.isBall) return; var l = null; for (var t = Math.max(0, m.from || 0), z = Math.min(s.dur, m.to == null ? 1e9 : m.to, 14); t < z; t += 0.02) { var M = m.fn(t), p = [M[12], M[13], M[14]]; if (m.hide || (l && vdist(p, l) < 0.4)) continue; l = p; trk.push(p); out.add(p); all.add(p); } });
    cells.forEach(function (c) { (c.trk || []).forEach(function (w) { var p = home(w); if (vlen(p) < 70) { all.add(p); if (vlen(p) > 2.5) others.add(p); if (vlen(p) > 2.5 && out.near(p, 0.95)) cross++; } }); (c.pipes || []).forEach(function (q) { var p = home(q); if (vlen(p) > 2.5 && out.near(p, q[3] + 0.5)) cross++; }); });
    function home(w) { var x = w[0] - r.p[0], z = w[2] - r.p[2]; return [x * ch + z * sh, w[1] - r.p[1], z * ch - x * sh]; }
    function inWay(P, R, from, d) { var n = 0; P.forEach(function (p) { if ((!from || vdist(p, from) > d) && all.near(p, R)) n++; }); return n; }
    function keepPipe(P, rad) { P.forEach(function (p) { var w = ap(fr, p); w.push(rad); pipes.push(w); }); }
    var y0 = -4.6, De = [Math.cos(s.turn), 0, Math.sin(s.turn)]; function back(d, h) { return [e[0] - De[0] * d, y0 + h, e[2] - De[2] * d]; }
    var cp = s.cp || (s.drop ? [[0, y0, 0], [0.8, y0 - 0.5, 0], [1.2, y0 + e[1] * 0.6, 0], [2.6, y0 + e[1], 0], back(4, e[1])] : e[1] > 2 ? [[0, y0, 0], [e[0] * 0.4, y0, e[2] * 0.3], back(4, 0.2), back(2, e[1] * 0.55)] : [[0, y0, 0], [e[0] * 0.33, y0 + e[1] * 0.2, 0], back(4, e[1] * 0.85)]);
    var end = [e[0], y0 + e[1], e[2]]; function run(q) { var t = resample(catmull(q.concat([end]), 12), 0.4); t.push(end); return t; }
    var tr = run(cp), bad = inWay(tr, 1.3);
    if (bad) (function () {   // the big pipe would cross the track: try other ways up or down
      var solid = new Set(), Ne = [-De[2], 0, De[0]], bs = 1e9, L = [], D = e[1]; function sk(p) { return Math.round(p[0]) + ',' + Math.round(p[1]) + ',' + Math.round(p[2]); }
      B.chunks.forEach(function (c) { for (var j = 0; j < c.v.length; j += 27) solid.add(sk([c.v[j], c.v[j + 1], c.v[j + 2]])); });
      [0, -2, 2, -4, 4, -6.5, 6.5, -9, 9].forEach(function (z) {
        if (D < 0) [0.3, 1.5, 3, 5, e[0] * 0.5, e[0]].forEach(function (x) { L.push([[0, y0, 0], [x * 0.5, y0 - 0.4, z * 0.5], [x, y0 + D * 0.3, z], [x, y0 + D * 0.75, z], [mix3([x, 0, z], e, 0.3)[0], y0 + D, mix3([x, 0, z], e, 0.3)[2]], back(3, D)]); });
        [-2, -4, -6.5, -9, 1].forEach(function (x) { var C = vadd(vmad(vmad(e, De, x), Ne, z), [0, -D, 0]); L.push([[0, y0, 0], [C[0] * 0.5, y0, C[2] * 0.5], [C[0], y0 + D * 0.15, C[2]], [C[0], y0 + D * 0.75, C[2]], [mix3(C, e, 0.45)[0], y0 + D * 0.98, mix3(C, e, 0.45)[2]]]); });
      });
      L.forEach(function (q) { var t = run(q), n = inWay(t, 1.3), sc = n * 10 + t.length * 0.03; if (sc >= bs) return; t.forEach(function (p) { if (solid.has(sk(p))) sc += 0.6; }); if (sc < bs) { bs = sc; tr = t; bad = n; } });
    })();
    cross += bad; keepPipe(tr, 0.6);
    withSlot(r.pipe, function () { tube(B, tr, function () { return 0.6; }, { seg: 14 }); }); withSlot(3, function () { for (var i = 0; i < tr.length - 1; i += 16) { var T = vnorm(vsub(tr[i + 1], tr[i])); lathe(B, vmad(tr[i], T, -0.2), T, [{ len: 0.4, r0: 0.78, r1: 0.78 }], 0, 16); } });
    function near(p) { var b = tr[0], d = 1e9; tr.forEach(function (q) { var h = Math.hypot(q[0] - p[0], q[2] - p[2]) + Math.max(0, q[1] - p[1] + 1) * 4; if (h < d) { d = h; b = q; } }); return b; }
    function toTrunk(p, d, rad, sl, extra) {   // a pipe from p, leaving along d, into the big pipe, round the track if need be; false: an extra that found no way
      var R0 = rad + 0.62, skip = d[1] < -0.9 ? 1.1 : 0.4; function way(q, o) {
        var low = Math.min(q[1] + 1.2, p[1] - 0.4), flat = Math.hypot(q[0] - p[0], q[2] - p[2]);
        return catmull(o ? [p, vadd(vmad(p, d, 0.8), vmul(o, 0.35)), vadd(mix3(p, q, 0.35), o), vadd(mix3(p, q, 0.72), vmul(o, 0.8)), q] : flat < 0.7 ? [p, mix3(p, q, 0.5), q] : [p, vmad(p, d, 1.1), [p[0] + (d[0] || 0) * 1.4, (p[1] + low) / 2, p[2] + (d[2] || 0) * 1.4], [mix3(p, q, 0.25)[0], low, mix3(p, q, 0.25)[2]], q], 8);
      }
      var P = resample(way(near(p)), 0.25), n = inWay(P, R0, p, skip);
      if (n) { var Q = tr.filter(function (q, i) { return i % 3 === 0 && q[1] < p[1] + 1; }).sort(function (a, b) { return vdist(a, p) - vdist(b, p); }).slice(0, 14);
        Q.some(function (q) { return [0, 1.5, 3, 5].some(function (o) { for (var g = 0; g < (o ? 8 : 1); g++) { var W = resample(way(q, vmul(around(XA, ZA, g * Math.PI / 4), o)), 0.25), m = inWay(W, R0, p, skip); if (m < n) { n = m; P = W; } if (!n) return true; } return false; }); }); }
      if (n && extra) return false; cross += n; keepPipe(P, rad);
      withSlot(sl, function () { tube(B, P, function () { return rad; }, { seg: 8 }); }); return true;
    }
    s.posts.forEach(function (p) { withSlot(st.trim, function () { lathe(B, vmad(p, YA, -0.2), YA, [{ len: 0.22, r0: 0.17, r1: p.w || 0.4 }], 0, 12); }); toTrunk(p, [0, -1, 0], 0.15, 1); });
    function busy(c, d) { return [[0, 0, 0], [d, 0, 0], [-d, 0, 0], [0, d, 0], [0, -d, 0], [0, 0, d], [0, 0, -d], [0, -d - 3, 0]].some(function (q) { return voxAt(ap(fr, vadd(c, q))) >= 0; }); }
    // onlookers: devices on their own pipes behind the machine, and eyes on stalks that watch the ball
    s.hang.forEach(function (q) { occ.push({ p: q[0], r: q[1] }); });
    for (var i = 0, flat = Math.hypot(e[0], e[2]), nd = Math.round(S.rscene * flat / 9 + rnd(-0.4, 0.4)); i < nd && k !== 'start' && k !== 'finale'; i++) for (var t = 0; t < 8; t++) {
      var th = THEMES[areas[0].t], dk = wpick(chance(S.quirky) ? th.q : th.c), dr = DEV_R[dk], low = chance(0.35), c = [rnd(-1, Math.abs(s.turn) > 0.5 ? Math.max(1, e[0] * 0.3) : Math.max(1, e[0] - 5)), low ? Math.min(0, e[1]) - rnd(10, 15) : rnd(-3, 7) + e[1] * 0.5, low ? rnd(-9, 5) : -rnd(11, 19)];
      if (occ.some(function (o) { return vdist(o.p, c) < (o.r + dr) * 0.8; }) || busy(c, dr) || all.near(c, dr * 0.9 + 0.6)) continue; occ.push({ p: c, r: dr }); B.slot = ri(0, 5); curDev = { c: c, r: dr * 0.75, kind: dk, movers: [], id: i }; devs.push(curDev); DEV[dk](i, c); curDev = null; s.hang.push([c, dr]); break;
    }
    var free1 = ports; ports = []; s.hang.forEach(function (h) { var mine = free1.filter(function (p) { return vdist(p.p, h[0]) < h[1] * 1.3; }).sort(function (a, b) { return a.d[1] - b.d[1]; }).slice(0, 3); if (!mine.length) mine = [{ p: vadd(h[0], [0, -h[1] * 0.25, 0]), d: [0, -1, 0], r: 0.2 }]; mine.forEach(function (p, j) { toTrunk(p.p, p.d, clamp(p.r * 0.8, 0.12, 0.4), j ? 6 : ri(0, 5)); }); });
    if (isT && !RCOIL[k] && chance(0.6)) for (i = 0; i < ri(1, 3); i++) { var ec = [e[0] * rnd(0.2, 0.9), Math.max(0, e[1]) + rnd(0.4, 2.2), e[2] * 0.5 - rnd(2.6, 4.2)], er = rnd(0.4, 0.75); if (all.near(ec, er + 0.7) || !toTrunk(vadd(ec, [0, -er * 0.8, 0]), [0, -1, 0], 0.13, pick([LEAF, PINK, 6]), true)) continue; addEye({ c: ec, r: er, look: [0, 0, 1], rest: [0, 0, 1], seed: rnd(100) }); }
    if (chance(0.5) && !RCOIL[k] && k !== 'start' && k !== 'finale') { var lp = [e[0] * 0.5, Math.max(0, e[1]) + 3.4, -2.3]; if (!all.near(lp, 1) && toTrunk(vadd(lp, [0, -0.3, 0]), [0, -1, 0], 0.08, 1, true)) lamp(lp); }
    // where it stands, in blocks of 3, and how many of them are taken
    var vox = new Set(), hits = 0; function mark(p) { p = ap(fr, p); vox.add(voxKey(p[0], p[1], p[2])); }
    [B, GB].concat(movers.map(function (m) { return m.shared || m.isBall || k === 'start' ? null : m; })).forEach(function (b) { if (!b) return; var m = b.b ? b : null, M = m && m.type === 'fn' ? m.fn(0) : IDENT; (m ? m.b : b).chunks.forEach(function (c) { for (var j = 0; j < c.v.length; j += 45) { var p = [c.v[j], c.v[j + 1], c.v[j + 2]]; if (m) p = ap(M, p); mark(p); if (others.near(p, 0.45)) cross++; } }); });
    if (s.dur < 1e6) s.foc.forEach(function (q, i) { var f = q[1], a = Math.max(0, q[0]), z = i + 1 < s.foc.length ? s.foc[i + 1][0] : s.dur; if (Array.isArray(f)) return; for (var u = 0; u <= 16; u++) { var t = a + (z - a) * u / 16; mark(f.at ? f.at(t) : f(t)); } });
    vox.forEach(function (key) { var v = r.vox.get(key); if (v === undefined) return; if (v < r.n - 1) hits++; else { var y = key % 2e3, g = (key - y) / 2e3, z = g % 4e5, x = (g - z) / 4e5, d = vdist([(x - 2e5) * 3, (y - 1e3) * 3, (z - 2e5) * 3], r.p); if (d > 11) hits += 0.5; } });
    hits += Math.min(cross, 40) * 6;
    var made = { trk: trk.map(function (p) { return ap(fr, p); }), pipes: pipes, k: k, s: s, e: e, isT: isT, fr: fr, vox: vox, hits: hits, B: B, GB: GB, movers: movers, eyes: eyes, devs: devs, lights: lights, emitters: emitters }; st = null; return made;
  }
  function placeStep(q) {   // put it in the world
    var r = rube, k = q.k, s = q.s, e = q.e, isT = q.isT, B = q.B, GB = q.GB, movers = q.movers, eyes = q.eyes, devs = q.devs, lights = q.lights, emitters = q.emitters, cell = { rube: true, i: 0, j: 0, off: r.p.slice(), fr: q.fr, tris: B.tris() + GB.tris(), marbles: [], swims: [], paths: [], cols: [], movers: movers, eyes: eyes, devs: devs, flows: [], crawlers: [], lights: lights, emitters: emitters, plugs: [] };
    cell.model = cell.fr; cell.world = upload(B); cell.glass = upload(GB);
    movers.forEach(function (m) { if (m.shared) m.mesh = m.shared; else { cell.tris += m.b.tris(); m.mesh = upload(m.b); } m.b = null; m.mat = cell.fr; if (m.hide === undefined) m.hide = false; });
    eyes.forEach(function (q) { q.c = toW(cell, q.c); q.rest = dirW(cell, q.rest || ZA); q.look = q.rest.slice(); }); devs.forEach(function (d) { d.c = toW(cell, d.c); }); lights.forEach(function (l) { l.p = toW(cell, l.p); }); emitters.forEach(function (m) { m.p = toW(cell, m.p); m.d = dirW(cell, m.d); });
    s.ev.sort(function (a, b) { return a.t - b.t; }); s.foc.sort(function (a, b) { return a[0] - b[0]; });
    cell.kind = k; cell.name = s.name || RNAME[k]; cell.ev = s.ev; cell.evI = 0; cell.foc = s.foc; cell.dur = s.dur; cell.wide = s.wide; cell.no = r.n; cell.t = -1; cell.mid = toW(cell, mix3([0, 0, 0], e, 0.5)); cell.rad = vlen(e) / 2 + 16; cell.heading = r.h; cell.leg = r.leg.k; cell.vox = q.vox; cell.trk = q.trk; cell.pipes = q.pipes; q.vox.forEach(function (key) { r.vox.set(key, r.n); });
    r.p = toW(cell, e); r.h += s.turn; r.v = clamp(s.v, 2.5, 8); r.ball = s.outB; r.n++; r.lastTrack = isT; r.hist.push(k); if (r.hist.length > 7) r.hist.shift();
    cell.after = { p: r.p.slice(), h: r.h, v: r.v, ball: r.ball, n: r.n, lastTrack: r.lastTrack, hist: r.hist.slice(), gags: r.gags.slice(), leg: { k: r.leg.k, y: r.leg.y, n: r.leg.n, spin: r.leg.spin } }; cells.push(cell); return cell;
  }
  function nextLeg0() { R = mulberry((S.seed | 0) * 7919 + 11); rube.leg.k = null; nextLeg(); }
  function newRube() {
    R = mulberry((S.seed | 0) * 7919 + 5); rube = { p: [0, 3, 0], h: 0, v: 4, n: 0, ball: pick(BALLS), trim: ri(0, 3), pipe: pick([0, 1, 2, 5]), gags: [], hist: [], lastTrack: false, vox: new Map(), leg: { k: 'level', y: 3, n: 1 }, cur: 0, t: 0, ready: true, pull: 0, pullTo: 0, T: 0, f: null, zoom: rube ? rube.zoom : 1, done: 0, speed: 0 };
    addStep(); rube.leg.n = 0; nextLeg0(); for (var i = 0; i < 3; i++) addStep(); showRube();
  }
  function rubeCell() { for (var i = 0; i < cells.length; i++) if (cells[i].no === rube.cur) return cells[i]; return null; }
  function rubeFire(how) {   // 'pull' swings the boot; 'push' sets the ball rolling straight away
    if (!rube || !rube.ready) return false; var c = rubeCell(); rube.ready = false; c.how = how; c.t = how === 'push' ? 0.52 : 0;
    if (how === 'push') c.movers[0].fn = (function () { return function () { return rotAbout([-1.45, 3.05, 0], ZA, -0.12); }; })(); else rube.pullTo = 1;
    c.ev = c.ev.filter(function (e) { return !e.o.boot || how !== 'push'; }); play(how === 'push' ? 'tock' : 'click'); showRube(); return true;
  }
  function focusOf(c) { var f = null; c.foc.forEach(function (q) { if (f === null || c.t >= q[0]) f = q[1]; }); return toW(c, Array.isArray(f) ? f : f.at ? f.at(c.t) : f(c.t)); }
  function updateRube(dt) {
    var r = rube, c = rubeCell(), d = dt * S.rspeed; if (!c) return;
    if (!grab) { r.pull += (r.pullTo - r.pull) * (1 - Math.pow(0.0005, dt)); if (r.pullTo && r.pull > 0.9) r.pullTo = 0; }
    cells.forEach(function (q) { if (q.t >= 0) q.t += d; });
    while (!r.ready && c.t >= c.dur) {
      var over = c.t - c.dur; r.cur++; if (!cells.some(function (q) { return q.no === r.cur; })) addStep(); c = rubeCell(); c.t = over; r.done++; aimCam(c); showRube();
    }
    cells.forEach(function (q) {
      while (q.evI < q.ev.length && q.t >= q.ev[q.evI].t) {
        var e = q.ev[q.evI++], p = toW(q, e.p), dd = vdist(p, cam.pos); if (e.o.fn) e.o.fn();
        if (e.s) play(e.s, (e.o.v || 1) * prox(dd * 0.55), e.o.f); if (e.o.k != null && dd < 70) spawn(e.o.k, p, dirW(q, e.o.d || YA), e.o.n);
      }
    });
    var p = focusOf(c); r.speed = r.lastP ? vdist(p, r.lastP) / Math.max(dt, 1e-3) : 0; r.lastP = p; r.f = r.f ? vadd(r.f, vmul(vsub(p, r.f), 1 - Math.pow(0.012, dt))) : p;
    // keep the road ahead built and drop what is far behind; one step a frame
    var last = cells[cells.length - 1]; if (!r.ending && last.no - r.cur < 7 && performance.now() - lastBuild > 120) { addStep(); lastBuild = performance.now(); }
    if (cells[0].no < r.cur - 6) dropRube(cells.shift());
  }
  function aimCam(c) {   // where to watch this step from: a fresh angle, with as little as possible in the way
    if (c.kind === 'finale') { c.az = 0.28; c.el = 0.26; return; }
    var r = rube, X = [Math.cos(c.heading), 0, Math.sin(c.heading)], Z = [-X[2], 0, X[0]], tw = S.rtwist, ds = 8.6 * c.wide * Math.sqrt(Math.max(1, 1.25 * ch / cw)), t0 = c.t, P = [0.1, 0.35, 0.6, 0.9].map(function (u) { c.t = u * c.dur; return focusOf(c); }), bs = 1e9; c.t = t0;
    var wantA = 0.28 + (Math.random() * 1.9 - 1.05) * tw, wantE = c.leg === 'climb' ? 0.12 : c.leg === 'dive' ? 0.42 : 0.26;
    [-0.7, -0.35, 0, 0.28, 0.6, 0.9, 1.15].forEach(function (a) { [0.08, 0.26, 0.5, 0.8].forEach(function (el) {
      var V = vadd(vmul(vsub(vmul(Z, Math.cos(a)), vmul(X, Math.sin(a))), Math.cos(el)), [0, Math.sin(el), 0]), q = Math.abs(a - wantA) * 2.2 * (tw + 0.3) + Math.abs(a - (r.az || 0.28)) * 0.8 + Math.abs(el - wantE) * 3;
      P.forEach(function (p) { for (var d = 4; d <= ds + 1.5; d += 1.5) { var v = voxAt(vmad(p, V, d)); if (v >= 0) q += (v === c.no ? 0.35 : 0.8) * (d > ds - 3 ? 2 : 1); } }); if (q < bs) { bs = q; c.az = a; c.el = el; }
    }); });
  }
  function updateFollow(dt) {   // the camera keeps the action in view; drag to look round it, scroll or pinch to move closer
    var r = rube, c = rubeCell(); if (!c || !r.f) return;
    if (r.yaw == null) { r.yaw = c.heading; r.dist = 8.6 * c.wide; r.dir = [Math.cos(r.yaw), 0, Math.sin(r.yaw)]; }
    r.yaw += (c.heading - r.yaw) * (1 - Math.pow(0.35, dt)); var held = performance.now() - lookHeld < 5000; if (!held) { cam.yawOff *= Math.pow(0.4, dt); cam.pitchOff *= Math.pow(0.4, dt); }
    var X = [Math.cos(r.yaw), 0, Math.sin(r.yaw)], Z = [-X[2], 0, X[0]], tgt;
    if (S.mode === 'ride' && !c.party) {
      var v = r.pf ? vsub(r.f, r.pf) : X, l = vlen(v); r.pf = r.f.slice(); if (l > 0.02) r.dir = vnorm(vadd(r.dir, vmul(vsub(vnorm(vadd(vmul(v, 1 / l), vmul(X, 0.2))), r.dir), 1 - Math.pow(0.02, dt))));
      var D = vnorm([r.dir[0], 0, r.dir[2]]); tgt = vadd(vmad(r.f, D, -2.7 * r.zoom), [0, 1.35 * r.zoom, 0]); r.at = r.at ? vadd(r.at, vmul(vsub(tgt, r.at), 1 - Math.pow(0.002, dt))) : tgt; cam.pos = r.at.slice(); var a = vsub(vmad(r.f, D, 2.5), cam.pos), y1 = Math.atan2(a[0], -a[2]); cam.yaw = y1 + cam.yawOff; cam.pitch = clamp(Math.atan2(a[1], Math.hypot(a[0], a[2])) + cam.pitchOff, -1.45, 1.45); return;
    }
    r.dist += (8.6 * c.wide * Math.sqrt(Math.max(1, 1.25 * ch / cw)) - r.dist) * (1 - Math.pow(0.3, dt));
    r.az = r.az == null ? 0.28 : r.az + ((c.party ? 0.02 : c.az == null ? 0.28 : c.az) - r.az) * (1 - Math.pow(0.4, dt)); r.el = r.el == null ? 0.26 : r.el + ((c.el == null || c.party ? 0.26 : c.el) - r.el) * (1 - Math.pow(0.4, dt)); var az = r.az + 0.22 * Math.sin(animT * 0.11) - cam.yawOff * 1.4, el = clamp(r.el + 0.08 * Math.sin(animT * 0.17) - cam.pitchOff, -0.9, 1.4), ds = r.dist * r.zoom, V = vsub(vmul(Z, Math.cos(az)), vmul(X, Math.sin(az))); tgt = vadd(vmad(r.f, V, ds * Math.cos(el)), [0, ds * Math.sin(el), 0]);
    r.at = r.at && vdist(r.at, tgt) < 60 ? vadd(r.at, vmul(vsub(tgt, r.at), 1 - Math.pow(0.004, dt))) : tgt; cam.pos = r.at.slice(); var q = vsub(vadd(vmad(r.f, X, 1.3 * Math.cos(az)), [0, 0.3, 0]), cam.pos); cam.yaw = Math.atan2(q[0], -q[2]); cam.pitch = clamp(Math.atan2(q[1], Math.hypot(q[0], q[2])), -1.45, 1.45);
  }
  function goRube() {   // P: switch the contraption on, pull the string, or set it up again from the start
    if (!S.rube) { setRube(true); return; }
    if (rube && rube.ready) rubeFire('pull'); else { needGen = true; if (S.mode === 'fly') setMode('glide'); }
  }
  function setRube(v) { kit.set('rube', v); kit.commit(); }
  function zoomRube(k) { if (S.escher) { if (esch) esch.zoom = clamp(esch.zoom * k, 0.2, 2); return; } rube.zoom = clamp(rube.zoom * k, 0.35, 3); }
  var rubeChip = document.createElement('button'); rubeChip.type = 'button'; rubeChip.id = 'pdrube'; rubeChip.hidden = true; viewer.appendChild(rubeChip);
  rubeChip.addEventListener('click', function () { audioOn(); if (rube && (rube.ready || rube.over)) goRube(); });
  var rubeEnd = document.createElement('button'); rubeEnd.type = 'button'; rubeEnd.id = 'pdrubeend'; rubeEnd.hidden = true; rubeEnd.textContent = '\uD83C\uDFC1 Finish'; rubeEnd.title = 'Send the ball to the grand finale'; viewer.appendChild(rubeEnd);
  rubeEnd.addEventListener('click', function () { audioOn(); rubeFinish(); });
  function showRube() {
    var on1 = !!(S.rube && rube), c = on1 && rubeCell(); rubeChip.hidden = !on1; rubeEnd.hidden = !on1 || rube.ready || !!rube.ending; if (!on1) return;
    rubeChip.classList.toggle('go', rube.ready || !!rube.over); rubeChip.disabled = !rube.ready && !rube.over; rubeChip.textContent = rube.over ? '\u21BB Do it again' : rube.ready ? '\u25BC Pull the string' : (c && c.kind === 'finale') ? c.name : 'Step ' + rube.cur + ' \u00B7 ' + (c ? c.no ? c.name : 'Off it goes' : '');
  }
  var grab = null;
  function grabStart(p) {   // take hold of the string's ring or the ball
    if (!S.rube || !rube || !rube.ready) return false; var h = pickAt(p[0], p[1]), k = h && h.dev && h.dev.kind; if (k !== 'pull' && k !== 'push') return false;
    grab = { k: k, x: p[0], y: p[1], m: 0 }; cv.classList.add('drag'); return true;
  }
  function grabMove(p) {
    grab.m = Math.max(grab.m, Math.hypot(p[0] - grab.x, p[1] - grab.y));
    if (grab.k === 'pull') { rube.pull = clamp((p[1] - grab.y) / 110, 0, 1); if (rube.pull > 0.75 && rube.ready) { rubeFire('pull'); grab.done = true; } } else if (grab.m > 22 && rube.ready) { rubeFire('push'); grab.done = true; }
  }
  function grabEnd(ok) { var g1 = grab; grab = null; cv.classList.remove('drag'); if (!rube) return; if (!g1.done && ok && g1.m < 7) rubeFire(g1.k); else rube.pullTo = 0; }

  /* ================= the Escher world: impossible things that really are built in 3D ================= */
  // The impossible ones are ordinary solids with a gap (or a lean) hidden along one line of sight. They are laid out as if seen
  // from infinitely far away, then every point goes through a lens (a projective map, so straight edges stay straight) that makes
  // the picture exact from the one spot where the camera stands. Swing round and the trick shows.
  var esch = null, ESN = { stairs: 'Endless stairs', falls: 'Uphill waterfall', beams: 'Impossible beams', gravity: 'Three gravities', fish: 'Fish out of the pattern', band: 'One-sided boardwalk' };
  var ESK = ['stairs', 'falls', 'beams', 'gravity', 'fish', 'band'], ESM = null;
  function lens(p) {
    var E = esch; if (!E.D) return { p: p, k: 1 };
    var q = vsub(p, E.C), k = E.D / (E.D + vdot(q, E.d));
    return { p: vadd(vmad(E.C, E.d, E.D), vadd(vmul(E.d, -E.D * k), vadd(vmul(E.r, vdot(q, E.r) * k), vmul(E.u, vdot(q, E.u) * k)))), k: k };
  }
  function lensM(X, Y, Z, p, s) { var l = lens(p); s = (s || 1) * l.k; return frameM(vmul(X, s), vmul(Y, s), vmul(Z, s), l.p); }
  function eMover(mesh, fn) { var m = { type: 'fn', fn: fn, mesh: mesh, shared: true, boost: 0, t: 0, ph: 0, spinA: 0, spinV: 0, hide: false }; movers.push(m); return m; }
  function eMesh(sl, fn) { var s = B; B = new Builder(); B.slot = sl; fn(); var m = upload(B); B = s; return m; }
  function eOwn(sl, build, fn) { var m = eMover(eMesh(sl, build), fn); m.shared = false; return m; }   // thrown away with the scene
  function bx(x0, x1, y0, y1, z0, z1, mat) { box(B, [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], XA, YA, ZA, [(x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2], mat || 0); }
  function quad4(a, b, c, d, n, mat) { B.ensure(4); var i = B.cur.n, U = vnorm(vsub(b, a)), V = vcross(n, U); [a, b, c, d].forEach(function (p) { var q = vsub(p, a); B.vert(p, n, vdot(q, U), vdot(q, V), mat || 0); }); B.tri(i, i + 1, i + 2); B.tri(i, i + 2, i + 3); }
  function eMeshes() {   // the little walkers and other shared parts, made once
    if (ESM) return ESM; ESM = { body: [], fish: [] };
    [RED, BLUE, YELLOW, LEAF, PINK, TERRA].forEach(function (sl, i) { ESM.body.push(eMesh(sl, function () {
      ellipsoid(B, [0, 0.72, 0], XA, YA, ZA, [0.25, 0.36, 0.21], 0, 12, 16); [-1, 1].forEach(function (s) { ellipsoid(B, [s * 0.27, 0.72, 0.03], XA, vnorm([s * 0.25, 1, 0]), vnorm([1, -s * 0.25, 0]), [0.07, 0.24, 0.07], 0, 8, 8); });
      B.slot = PORC; sphere(B, [0, 1.17, 0], 0.2, 0, 12, 16); [-1, 1].forEach(function (s) { sphere(B, [s * 0.08, 1.21, 0.165], 0.05, 1, 6, 8); }); B.slot = [YELLOW, RED, BLUE, PINK, LEAF, RED][i]; sphere(B, [0, 1.15, 0.21], 0.05, 0, 6, 8);
      if (i % 3 === 0) { B.slot = 6; lathe(B, [0, 1.3, 0], YA, [{ len: 0.03, r0: 0.27, r1: 0.27 }, { len: 0.28, r0: 0.16, r1: 0.18 }], 1, 16); }
      else if (i % 3 === 1) lathe(B, [0, 1.3, 0], YA, [{ len: 0.42, r0: 0.18, r1: 0.02 }], 0, 14);
      else { B.slot = 6; lathe(B, [0, 1.29, 0], YA, [{ len: 0.03, r0: 0.26, r1: 0.26 }, { len: 0.16, r0: 0.17, r1: 0.06, bulge: 0.05 }], 1, 16); }
    })); });
    ESM.leg = eMesh(7, function () { tube(B, [[0, 0, 0], [0, -0.2, 0], [0, -0.38, 0]], function () { return 0.065; }, { seg: 8 }); B.slot = 6; ellipsoid(B, [0, -0.37, 0.06], XA, YA, ZA, [0.08, 0.06, 0.14], 1, 6, 8); });
    ESM.foam = eMesh(PORC, function () { ellipsoid(B, [0, 0, 0], XA, YA, ZA, [0.13, 0.05, 0.34], 0, 6, 10); });
    return ESM;
  }
  // someone who walks for ever: at(t) gives the feet, the way up, the way forward and the size
  function eWalker(i, at, sc) {
    var M = eMeshes(), dv = { c: [0, 0, 0], r: 0.8, kind: 'walker', movers: [], id: 700 + i, wet: false }, F = null, ph = rnd(7); sc = sc || 1; devs.push(dv);
    var b = eMover(M.body[Math.floor(rnd(M.body.length))], function (t) {
      var q = at(t), Z = vnorm(vsub(q.f, vmul(q.n, vdot(q.f, q.n)))), X = vcross(q.n, Z), a = t * 7 + ph, up = 0.05 * Math.abs(Math.cos(a)) + 1.1 * b.boost * Math.abs(Math.sin(animT * 7)), tilt = 0.06 * Math.sin(a);
      var X2 = vadd(vmul(X, Math.cos(tilt)), vmul(q.n, Math.sin(tilt))); F = lensM(X2, vcross(Z, X2), Z, vmad(q.p, q.n, up * sc), sc); F.a = a; b.hide = !!q.hide; dv.c = lens(vmad(q.p, q.n, sc * 0.8 + up)).p; dv.r = q.hide ? 0 : 0.95 * sc; return F;
    }); dv.movers.push(b);
    [-1, 1].forEach(function (s) { var l = eMover(M.leg, function () { l.hide = b.hide; var m = rotAbout([0, 0, 0], XA, s * 0.65 * Math.sin(F.a)); m[12] = s * 0.12; m[13] = 0.43; return mmul(F, m); }); });
  }
  function eWalkers(n) { return Math.max(0, Math.round(n * S.ewalk)); }

  var ESCENE = {
    stairs: function (E) {   // a square staircase whose last step meets the first
      var a = ri(6, 8), c = ri(2, 4), n = 2 * (a + c), L = 1.5, p = a - c, h = p * L * Math.SQRT2 * Math.tan(0.6) / n, cells1 = [], i, hw = L / 2;
      E.view([p * L, n * h, p * L]); E.name = 'Endless stairs'; E.tip = 'They climb for ever and never get any higher';
      for (i = 0; i < a; i++) cells1.push([i, 0]); for (i = 0; i < a; i++) cells1.push([a, i]); for (i = 0; i < c; i++) cells1.push([a - i, a]); for (i = 0; i < c; i++) cells1.push([a - c, a - i]);
      var D = [p * L, n * h, p * L], base = -6.6, floor = -2.3, tone = pick([TERRA, WOOD, BLUE, RED]);
      cells1.forEach(function (q, i) {
        var x = q[0] * L, z = q[1] * L, y = i * h, deep = i >= a && i <= a + a + c;
        withSlot(PORC, function () { bx(x - hw, x + hw, y - 0.16, y, z - hw, z + hw); }); withSlot(tone, function () { bx(x - hw, x + hw, deep ? base : floor - 1, y - 0.16, z - hw, z + hw); });
        if (deep) {   // arches and windows in the outer walls
          var e = i === a || i === 2 * a || i === 2 * a + c;
          for (var y1 = base + 1.2, r = 0; y1 + 1.7 < y - 0.6; y1 += 2.7, r++) if (!e && (i + r) % 2 === 0) { var fx = i < 2 * a, u = fx ? ZA : XA, N = fx ? XA : ZA, o = fx ? [x + hw, y1, z] : [x, y1, z + hw];
            withSlot(6, function () { box(B, vadd(vmad(o, N, 0.015), [0, 0.5, 0]), u, YA, N, [0.3, 0.5, 0.02], 1); lathe(B, vadd(vmad(o, N, -0.02), [0, 1, 0]), N, [{ len: 0.055, r0: 0.3, r1: 0.3 }], 1, 18); });
            withSlot(PORC, function () { bx(o[0] - (fx ? 0 : 0.42), o[0] + (fx ? 0.12 : 0.42), y1 - 0.12, y1, o[2] - (fx ? 0.42 : 0), o[2] + (fx ? 0.42 : 0.12)); tube(B, [0, 1, 2, 3, 4, 5, 6, 7, 8].map(function (k) { var g = k / 8 * Math.PI; return vadd(vmad(o, u, Math.cos(g) * 0.36), [0, 1 + Math.sin(g) * 0.36, 0]); }), function () { return 0.06; }, { seg: 6 }); }); }
        }
      });
      withSlot(PORC, function () { var x1 = a * L + hw, z1 = a * L + hw, x0 = (a - c) * L - hw; bx(a * L - hw, x1 + 0.2, base - 0.5, base, -hw, z1 + 0.2); bx(x0, x1 + 0.2, base - 0.5, base, z1 - L, z1 + 0.2); });
      // the floor of the well inside, laid where the line of sight needs it
      var K = [[0, 0], [a, a], [2 * a, 2 * a], [2 * a + c, 2 * a + c]].map(function (q) { var g = cells1[q[0]], P = [g[0] * L, q[0] * h, g[1] * L]; return vmad(P, D, -(P[1] - floor) / D[1]); });
      withSlot(LEAF, function () { quad4(K[0], K[1], K[2], K[3], YA); }); var mid = vmul(vadd(vadd(K[0], K[1]), vadd(K[2], K[3])), 0.25);
      withSlot(PORC, function () { lathe(B, mid, YA, [{ len: 0.3, r0: 1.1, r1: 1.1 }, { len: 0.15, r0: 1.25, r1: 1.25 }], 0, 28); }); addEye({ c: vadd(mid, [0, 1.25, 0]), r: 1.05, look: E.d.slice(), rest: E.d.slice(), seed: rnd(100) });
      var CX = (a - c / 2) * L, side = [[0, -1], [1, 0], [0, 1], [-1, 0]];
      function lane(o) { var P = cells1.map(function (q, i) { var s = i < a ? 0 : i < 2 * a ? 1 : i < 2 * a + c ? 2 : 3, u = side[s].slice(), prev = side[(s + 3) % 4]; if (i === 0 || i === a || i === 2 * a || i === 2 * a + c) u = [u[0] + prev[0], u[1] + prev[1]]; return [q[0] * L + u[0] * o, i * h, q[1] * L + u[1] * o]; }); return function (i) { return vmad(P[((i % n) + n) % n], D, Math.floor(i / n)); }; }
      var up = lane(0.36), dn = lane(-0.36), W1 = eWalkers(n / 2);
      function path(P, s, back) { var i = Math.floor(s), f = s - i, A = P(i), C = P(i + 1), G = P(i + 2), y = sm((back ? f - 0.25 : f - 0.2) / 0.45), u = sm((f - 0.6) / 0.4) * 0.5, u0 = sm(1 - f / 0.4) * 0.5, Z = P(i - 1); function hd(p, q) { return vnorm([q[0] - p[0], 0, q[2] - p[2]]); }
        var g = vadd(vmul(hd(A, C), 1 - u - u0), vadd(vmul(hd(C, G), u), vmul(hd(Z, A), u0))); return { p: [A[0] + (C[0] - A[0]) * f, A[1] + h * y, A[2] + (C[2] - A[2]) * f], n: YA, f: back ? vmul(g, -1) : g }; }
      for (i = 0; i < W1; i++) (function (i) { var s0 = i * n / Math.ceil(W1 / 2) / (1), back = i % 2; s0 = Math.floor(i / 2) * n / Math.ceil(W1 / 2) + (back ? 0.9 : 0); eWalker(i, function (t) { var s = ((s0 + (back ? -1 : 1) * t * 1.1) % n + n) % n; return path(back ? dn : up, s, back); }, 0.95); })(i);
    },
    falls: function (E) {   // water that runs away from you along a level channel and lands back where it began
      var p = 6.4, hw = 0.85, w = 0.2, dep = 0.75, e = Math.SQRT2 * Math.tan(0.6), dl = 0.12, Q = [[0, 0, 0], [-p, -dl, 0], [-p, -2 * dl, -p], [-2 * p, -3 * dl, -p], [-2 * p, -4 * dl, -2 * p]], i, V = [1, e, 1], HW = hw + w;
      E.view(V); E.name = 'Uphill waterfall'; E.tip = 'The water runs downhill all the way, back to the top'; var tone = pick([TERRA, WOOD, RED]);
      function wall(c, X, Z, hx, hz, y) { box(B, [c[0], y - dep / 2 + 0.12, c[2]], X, YA, Z, [hx, dep / 2 + 0.12, hz], 0); }
      function water(c, X, Z, hx, hz) { withSlot(BLUE, function () { box(B, vadd(c, [0, -0.12, 0]), X, YA, Z, [hx, 0.02, hz], 0); }); }
      function floorAt(c, hx, hz) { withSlot(tone, function () { bx(c[0] - hx, c[0] + hx, c[1] - dep - 0.3, c[1] - dep, c[2] - hz, c[2] + hz); }); }
      for (i = 0; i < 4; i++) { var a = Q[i], b = Q[i + 1], X = vnorm(vsub(b, a)), alongX = i % 2 === 0, m = mix3(a, b, 0.5), hl = p / 2 - HW, Z = vcross(XA, YA); m[1] = (a[1] + b[1]) / 2;
        if (alongX) { floorAt(m, hl, HW); withSlot(PORC, function () { [-1, 1].forEach(function (s) { bx(m[0] - hl, m[0] + hl, m[1] - dep, m[1] + 0.24, m[2] + s * hw + (s < 0 ? -w : 0), m[2] + s * hw + (s < 0 ? 0 : w)); }); }); water(m, XA, ZA, hl, hw); }
        else { floorAt(m, HW, hl); withSlot(PORC, function () { [-1, 1].forEach(function (s) { bx(m[0] + s * hw + (s < 0 ? -w : 0), m[0] + s * hw + (s < 0 ? 0 : w), m[1] - dep, m[1] + 0.24, m[2] - hl, m[2] + hl); }); }); water(m, XA, ZA, hw, hl); } }
      // corners: [open towards -x, +x, -z, +z]
      [[1, 1, 0, 0], [0, 1, 1, 0], [1, 0, 0, 1], [0, 1, 1, 0], [0, 1, 0, 1]].forEach(function (o, i) { var c = Q[i]; floorAt(c, HW, HW); water(c, XA, ZA, HW, HW); withSlot(PORC, function () { var y0 = c[1] - dep, y1 = c[1] + 0.24;
        if (!o[0]) bx(c[0] - HW, c[0] - hw, y0, y1, c[2] - HW, c[2] + HW); if (!o[1]) bx(c[0] + hw, c[0] + HW, y0, y1, c[2] - HW, c[2] + HW); if (!o[2]) bx(c[0] - HW, c[0] + HW, y0, y1, c[2] - HW, c[2] - hw); if (!o[3]) bx(c[0] - HW, c[0] + HW, y0, y1, c[2] + hw, c[2] + HW); }); });
      // the basin the water lands in, with a wheel that it turns
      var x1 = 4.4, wc = [2.75, 1.0, 0], wr = 1.45; floorAt([(HW + x1) / 2, 0, 0], (x1 - HW) / 2, HW); water([(HW + x1) / 2, 0, 0], XA, ZA, (x1 - HW) / 2, hw);
      withSlot(PORC, function () { bx(HW, x1, -dep, 0.24, -HW, -hw); bx(HW, x1, -dep, 0.24, hw, HW); bx(x1 - w, x1, -dep, 0.24, -HW, HW); [-1, 1].forEach(function (s) { bx(wc[0] - 0.18, wc[0] + 0.18, 0.2, wc[1] + 0.25, s * (hw + 0.1) - 0.1, s * (hw + 0.1) + 0.1); }); });
      eOwn(WOOD, function () { for (var k = 0; k < 10; k++) { var g = k / 10 * Math.PI * 2, A = [Math.cos(g), Math.sin(g), 0], T = [-A[1], A[0], 0]; box(B, vmul(A, wr * 0.78), A, T, ZA, [wr * 0.24, 0.05, hw * 0.72], 0); [-1, 1].forEach(function (s) { rod([0, 0, s * hw * 0.62], vadd(vmul(A, wr * 0.95), [0, 0, s * hw * 0.62]), 0.05); }); } B.slot = 1; [-1, 1].forEach(function (s) { ring([0, 0, s * hw * 0.72], XA, YA, wr * 0.9, 0.07, { seg: 6 }); }); lathe(B, [0, 0, -hw - 0.15], ZA, [{ len: 2 * hw + 0.3, r0: 0.13, r1: 0.13 }], 0, 12); }, function (t) { return lensM([Math.cos(-t * 1.3), Math.sin(-t * 1.3), 0], [-Math.sin(-t * 1.3), Math.cos(-t * 1.3), 0], ZA, wc); });
      // things that lean along the line of sight: upright from the camera's spot, slanting from anywhere else
      function flip(n) { var k = n[0] + n[2]; return [n[0] - k, n[1], n[2] - k]; }   // they lean so far that it is their far side you see, so it is lit as the near one
      function leaning(lo, hi, build) { var f = B.chunks.map(function (c) { return c.v.length; }), n0 = B.chunks.length; build(); B.chunks.forEach(function (c, ci) { for (var j = ci < n0 ? f[ci] : 0; j < c.v.length; j += 9) { var g = clamp((c.v[j + 1] - lo) / (hi - lo), 0, 1); c.v[j] -= V[0] * p * g; c.v[j + 1] -= V[1] * p * g; c.v[j + 2] -= V[2] * p * g; var nn = flip([c.v[j + 3], c.v[j + 4], c.v[j + 5]]); c.v[j + 3] = nn[0]; c.v[j + 5] = nn[2]; } }); }
      [0, 1, 2].forEach(function (i) { var c = Q[i], hi = Q[i + 2][1] - dep - 0.3 + p * e, lo = c[1] + 0.24;
        [[-1, 1], [-1, -1], [1, -1], [1, 1]].forEach(function (s) { var q = [c[0] + s[0] * (hw + w / 2), lo, c[2] + s[1] * (hw + w / 2)]; leaning(lo, hi, function () { withSlot(PORC, function () { var k, m = 12; tube(B, line3(q, [q[0], hi, q[2]], m), function (j) { return j === 0 || j === m ? 0.2 : 0.115; }, { seg: 10 }); }); }); }); });
      // the fall itself
      var yT = Q[4][1] + 2 * p * e - 0.1, xf = HW + 0.05, yb = 0.9, FL = function (u) { return [xf + 1.15 * Math.sqrt(u) * 0.62, yT - (yT - yb) * u, 0]; }, slant = function (q) { return vmad(q, V, -2 * p * clamp((q[1] - yb) / (yT - yb), 0, 1)); };
      withSlot(BLUE, function () { grid(B, 25, 12, function (i, j) { var u = i / 24, q = FL(u), g = j / 12 * Math.PI * 2, z = Math.cos(g) * hw * 0.8, x = Math.sin(g) * 0.1; return [slant([q[0] + x, q[1], z]), flip(vnorm([Math.sin(g) * 1.5, 0.15, Math.cos(g)])), u * 12, g]; }, 0); });
      var M = eMeshes(), nF = 54, len = 4 * p, dur = len / 2.6;
      for (i = 0; i < nF; i++) (function (i) { var z = rnd(-0.62, 0.62), o = i / nF * dur, sz = rnd(0.5, 1); var m = eMover(M.foam, function (t) { var s = ((o + t) % dur) / dur * 4, k = Math.min(3, Math.floor(s)), f = s - k, c = mix3(Q[k], Q[k + 1], f), al = k % 2 === 0; c = al ? [c[0], c[1] - 0.07, c[2] + z] : [c[0] + z, c[1] - 0.07, c[2]]; return lensM(al ? ZA : XA, YA, al ? vmul(XA, -1) : vmul(ZA, -1), c, sz); }); })(i);
      for (i = 0; i < 34; i++) (function (i) { var z = rnd(-0.6, 0.6), o = i / 34, sz = rnd(0.6, 1.2); eMover(M.foam, function (t) { var u = Math.pow((o + t * 0.62) % 1, 1.6), q = FL(u); return lensM(ZA, XA, YA, slant([q[0] + 0.1, q[1], z]), sz); }); })(i);
      emitters.push({ p: [xf + 0.9, 0.5, 0], d: YA, rate: 9, puff: 0, acc: 0, k: 0 });
      // the mill underneath, and roofs on top
      var g0 = -6.4; withSlot(tone, function () { bx(-p - HW + 0.15, x1 - 0.2, g0, -dep - 0.3 - dl, -HW + 0.15, HW - 0.15); });
      for (i = 0; i < 6; i++) (function (x) { withSlot(6, function () { bx(x - 0.42, x + 0.42, g0 + 0.1, g0 + 2.4, HW - 0.2, HW - 0.12, 1); lathe(B, [x, g0 + 2.4, HW - 0.17], ZA, [{ len: 0.05, r0: 0.42, r1: 0.42 }], 1, 20); }); withSlot(PORC, function () { tube(B, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(function (k) { var g = k / 10 * Math.PI; return [x + Math.cos(g) * 0.5, g0 + 2.4 + Math.sin(g) * 0.5, HW - 0.12]; }), function () { return 0.07; }, { seg: 6 }); }); })(-p + 0.4 + i * 1.95);
      withSlot(LEAF, function () { lathe(B, [-1.6, g0 - 0.6, 0.5], YA, [{ len: 0.3, r0: 7.6, r1: 7.9 }, { len: 0.3, r0: 7.9, r1: 7.5 }], 0, 48); });
      [3, 4].forEach(function (i) { var c = Q[i], ht = i === 4 ? 2.2 : 1.7; withSlot(PORC, function () { [[-1, 1], [-1, -1], [1, -1], [1, 1]].forEach(function (s) { rod([c[0] + s[0] * (hw + w / 2), c[1] + 0.2, c[2] + s[1] * (hw + w / 2)], [c[0] + s[0] * (hw + w / 2), c[1] + ht, c[2] + s[1] * (hw + w / 2)], 0.11); }); bx(c[0] - HW - 0.15, c[0] + HW + 0.15, c[1] + ht, c[1] + ht + 0.2, c[2] - HW - 0.15, c[2] + HW + 0.15); });
        withSlot(RED, function () { lathe(B, [c[0], c[1] + ht + 0.2, c[2]], YA, i === 4 ? [{ len: 1.7, r0: 1.25, r1: 0.05 }] : [{ len: 0.9, r0: 1.1, r1: 0.1, bulge: 0.25 }], 0, 28); }); withSlot(YELLOW, function () { sphere(B, [c[0], c[1] + ht + (i === 4 ? 2 : 1.25), c[2]], 0.2, 0, 10, 12); }); });
      for (i = 0; i < eWalkers(4); i++) (function (i) { var o = i * 3.1, R1 = 6.6; eWalker(i, function (t) { var g = 0.25 + 1.15 * Math.sin((t * 0.5 + o) * 0.4), dr = Math.cos((t * 0.5 + o) * 0.4) > 0 ? 1 : -1; return { p: [-1.6 + Math.sin(g) * R1, g0, 0.5 + Math.cos(g) * R1], n: YA, f: [Math.cos(g) * dr, 0, -Math.sin(g) * dr] }; }, 1); })(i);
    },
    beams: function (E) {   // three straight beams, each at right angles to the last, that close into a triangle
      var T = 1.7, N = 6, L = T * N, i, two = shuffled([[PORC, RED], [PORC, BLUE], [PORC, YELLOW], [PORC, LEAF], [YELLOW, BLUE]])[0]; E.view([1, 1, 1]); E.name = 'Impossible beams'; E.tip = 'Follow a ladybird: it visits every side';
      function cube(x, y, z, n) { withSlot(two[n % 2], function () { bx(x * T, (x + 1) * T, y * T, (y + 1) * T, z * T, (z + 1) * T, n % 2 && S.style === 'ink' ? 2 : 0); }); }
      for (i = 0; i <= N; i++) cube(i, 0, 0, i); for (i = 1; i <= N; i++) cube(N, i, 0, N + i); for (i = 1; i < N - 1; i++) cube(N, N, i, 2 * N + i);
      withSlot(two[(3 * N - 1) % 2], function () { var dk = S.style === 'ink' ? 2 : 0, a = L, b = L + T, z0 = L - T, z1 = L; box(B, [0, 0, 0], XA, YA, ZA, [0, 0, 0]);   // the last block is cut along the line of sight
        quad4([a, b, z0], [a, b, z1], [b, b, z1], [b, b, z0], YA, dk); quad4([b, a, z0], [b, b, z0], [b, b, z1], [b, a, z0], XA, dk); quad4([a, a, z0], [a, b, z0], [a, b, z1], [a, a, z0], [-1, 0, 0], dk); });
      var m = T / 2, q = Math.SQRT1_2, D = [L, L, L], P = [[[m, T, m], YA], [[0.36 * L, T, m], YA], [[0.45 * L, T, T], [0, q, q]], [[0.54 * L, m, T], ZA], [[L + m, m, T], ZA], [[L + m, 0.42 * L, T], ZA], [[L + T, 0.5 * L, T], [q, 0, q]], [[L + T, 0.58 * L, m], XA], [[L + T, L + m, m], XA], [[L + T, L + m, 0.4 * L], XA], [[L + T, L + T, 0.48 * L], [q, q, 0]], [[L + m, L + T, 0.56 * L], YA], [[L + m, L + T, L + m], YA]], SS = [0];
      for (i = 1; i < P.length; i++) SS.push(SS[i - 1] + vdist(P[i][0], P[i - 1][0])); var len = SS[SS.length - 1];
      function at(s) { s = ((s % len) + len) % len; for (var i = 1; i < P.length - 1 && SS[i] < s; i++); var f = (s - SS[i - 1]) / (SS[i] - SS[i - 1]); return { p: mix3(P[i - 1][0], P[i][0], f), n: vnorm(mix3(P[i - 1][1], P[i][1], f)) }; }
      var cnt = eWalkers(6); for (i = 0; i < cnt; i++) (function (i) { var o = i / cnt * len, k = i % 3 === 2 ? 'beetle' : 'ladybug', dv = { c: [0, 0, 0], r: 0.8, kind: k, movers: [], id: 700 + i, wet: false }; devs.push(dv); var mv1 = eMover(CRIT[k], function (t) { var s = o + t * 1.5, q0 = at(s), q1 = at(s + 0.05), f = vsub(q1.p, q0.p); if (vlen(f) > 1) f = vsub(q0.p, at(s - 0.05).p);
        var hd = [0, 0, 0]; [-0.5, -0.25, 0, 0.25, 0.5].forEach(function (d) { var A = at(s + d), C = at(s + d + 0.05), g = vsub(C.p, A.p); if (vlen(g) < 1) hd = vadd(hd, vnorm(g)); }); f = vnorm(vsub(hd, vmul(q0.n, vdot(hd, q0.n)))); dv.c = lens(q0.p).p; return lensM(vcross(q0.n, f), q0.n, f, vmad(q0.p, q0.n, 0.02 + 1.2 * mv1.boost * Math.abs(Math.sin(animT * 7))), 1.15); }); dv.movers.push(mv1); })(i);
      // a stand under the first beam
      withSlot(1, function () { lathe(B, [L * 0.5 + m, -5.2, m], YA, [{ len: 0.4, r0: 2.3, r1: 2.1 }, { len: 0.4, r0: 1.6, r1: 0.5 }, { len: 3.6, r0: 0.32, r1: 0.32 }, { len: 0.8, r0: 0.4, r1: 0.95 }], 0, 32); });
    },
    gravity: function (E) {   // six flights of stairs, and three ways to be the right way up
      var n = 14, run = 0.8, rise = 0.5, wd = 1.35, z0 = 7, len = n * run, ht = n * rise, tone = shuffled([TERRA, BLUE, LEAF, WOOD, RED]), id = 0; E.name = 'Three gravities'; E.tip = 'Everyone here is standing upright, and nobody agrees which way is up';
      E.free(14.6, 0.42);
      for (var g = 0; g < 3; g++) (function (g) {
        var A = [[XA, YA, ZA], [YA, ZA, XA], [ZA, XA, YA]][g]; [1, -1].forEach(function (sd) {
          var X = vmul(A[0], sd), Y = A[1], Z = vmul(A[2], sd), o = vmul(Z, z0); function P(x, y, z) { return vadd(vadd(o, vmul(X, x)), vadd(vmul(Y, y), vmul(Z, z))); }
          function b(x0, x1, y0, y1, zz0, zz1, mat) { box(B, P((x0 + x1) / 2, (y0 + y1) / 2, (zz0 + zz1) / 2), X, Y, Z, [(x1 - x0) / 2, (y1 - y0) / 2, (zz1 - zz0) / 2], mat || 0); }
          var x0 = -len / 2, y0 = -ht / 2, i, pl = 3.4;
          for (i = 0; i < n; i++) { withSlot(PORC, function () { b(x0 + i * run, x0 + (i + 1) * run, y0 + i * rise, y0 + (i + 1) * rise, -wd, wd); }); withSlot(tone[g], function () { b(x0 + i * run, x0 + (i + 1) * run, y0 + (i - 1.3) * rise, y0 + i * rise, -wd, wd); }); }
          withSlot(tone[g], function () { b(x0 - pl, x0, y0 - 0.65, y0, -wd, wd); b(-x0, -x0 + pl, -y0 - 0.65, -y0, -wd, wd); });
          withSlot(1, function () { [-1, 1].forEach(function (s) { var zz = s * (wd - 0.1); for (i = 0; i <= n; i += 2) { var xx = x0 + i * run, yy = y0 + i * rise; tube(B, [P(xx, yy, zz), P(xx, yy + 1.1, zz)], function () { return 0.05; }, { seg: 6 }); } tube(B, [P(x0 - pl + 1.6, y0 + 1.1, zz), P(x0, y0 + 1.1, zz), P(-x0, -y0 + 1.1, zz), P(-x0 + pl - 1.6, -y0 + 1.1, zz)], function () { return 0.075; }, { seg: 8 }); [[x0 - pl + 1.6, y0], [-x0 + pl - 1.6, -y0]].forEach(function (q) { tube(B, [P(q[0], q[1], zz), P(q[0], q[1] + 1.1, zz)], function () { return 0.05; }, { seg: 6 }); }); }); });
          // a little gatehouse at each end, where the walkers turn round
          [[-1, x0 - pl, y0], [1, -x0 + pl, -y0]].forEach(function (q) { var s = q[0], xe = q[1], yy = q[2], xa = Math.min(xe, xe - s * 1.6), xb = Math.max(xe, xe - s * 1.6); withSlot(PORC, function () { b(xa, xb, yy, yy + 2.5, -wd, wd); }); withSlot(tone[g], function () { b(xa - 0.12, xb + 0.12, yy + 2.5, yy + 2.75, -wd - 0.12, wd + 0.12); });
            var fc = P(xe - s * 1.6, yy, 0), N = vmul(X, -s); withSlot(6, function () { box(B, vmad(vmad(fc, Y, 0.8), N, 0.02), Z, Y, N, [0.6, 0.8, 0.02], 1); lathe(B, vmad(vmad(fc, Y, 1.6), N, -0.01), N, [{ len: 0.05, r0: 0.6, r1: 0.6 }], 1, 22); }); withSlot(YELLOW, function () { sphere(B, vmad(vmad(vmad(fc, Y, 1.95), N, 0.1), Z, 0.95), 0.13, 3, 8, 10); });
            withSlot(tone[g], function () { lathe(B, P((xa + xb) / 2, yy + 2.75, 0), Y, [{ len: 1.1, r0: 0.95, r1: 0.05 }], 0, 4); }); });
          withSlot(2, function () { rod(vmul(Z, 2), vmad(P(0, -rise, 0), Z, -wd + 0.1), 0.16); });
          var T = 2 * (len + 2 * pl - 1.6), k0 = eWalkers(2), hl = T / 4;
          for (i = 0; i < k0; i++) (function (off) { eWalker(id++, function (t) { var s = (off + t * 1.15) % T, fw = s < T / 2, x = fw ? -hl + s : hl - (s - T / 2), u = clamp((x - x0) / run, 0, n), f = u - Math.floor(u), y = u >= n ? n : u <= 0 ? 0 : Math.floor(u) + (fw ? 1 : 0) + (fw ? 0 : sm(f / 0.5)); if (fw && u > 0 && u < n) y = Math.floor(u) + sm((f + 0.35) / 0.5); if (fw && u <= 0) y = sm((x - x0 + 0.28) / 0.28 * 0.5) * 0;
            var zz = fw ? 0.5 : -0.5, e = hl - Math.abs(x); if (e < 0.5) zz *= e / 0.5; return { p: P(x, y0 + y * rise, zz), n: Y, f: vmul(X, fw ? 1 : -1), hide: e < 0.15 }; }, 1.05); })(i * T / Math.max(1, k0) + rnd(3));
        }); })(g);
      addEye({ c: [0, 0, 0], r: 2.3, look: E.d.slice(), rest: E.d.slice(), seed: rnd(100) });
    },
    fish: function (E) {   // a floor of fish that fit together with no gaps; they swell, swim off and settle back in
      var a = 2.4, b = 1.7, rows = 5, half = 4 * a, NF = 30, per = NF * a, Rr = (per - 4 * half) / (2 * Math.PI), i, j; E.name = 'Fish out of the pattern'; E.tip = 'One shape, no gaps, and then they swim away';
      // a lattice bent by two waves: whatever the waves, the pieces fit. f shapes the nose (and so the notch in the tail), g the back and belly
      function f(v) { return 0.36 * Math.cos(2 * Math.PI * v); }
      function g(u) { return 0.27 * Math.exp(-Math.pow((u - 0.13) / 0.17, 2)) - 0.22 * Math.exp(-Math.pow((u + 0.27) / 0.14, 2)); }
      function P2(u, v) { return [a * u + f(v), b * v + g(u)]; }
      var sets = shuffled([[BLUE, YELLOW], [RED, PORC], [LEAF, PINK], [BLUE, PORC]])[0];
      var dark = S.style === 'ink' ? 1 : 0, mesh = [0, 1, 2, 3].map(function (n) { var k = n % 2, thick = n < 2 ? 1 : 0.1, md = k && dark ? 1 : 0; return eMesh(sets[k], function () {   // fat ones for the air, flat ones for the floor
        function P(u, v, s) { var q = P2(u * 0.487, v * 0.485); return [q[0], s * 0.5 * thick * Math.sqrt(Math.max(0, (1 - Math.pow(Math.abs(u), 7)) * (1 - Math.pow(Math.abs(v), 5)))) * (0.8 + 0.2 * u), q[1]]; }
        function nr(u, v, s) { var e = 0.03, U = clamp(u, -0.97, 0.97), V = clamp(v, -0.97, 0.97), n = vnorm(vcross(vsub(P(U, V + e, s), P(U, V - e, s)), vsub(P(U + e, V, s), P(U - e, V, s)))); return n[1] * s < 0 ? vmul(n, -1) : n; }
        [1, -1].forEach(function (s) { grid(B, 29, 20, function (i, j) { var u = Math.sin((i / 28 - 0.5) * Math.PI), v = Math.sin((j / 20 - 0.5) * Math.PI), p = P(u, v, s); return [p, nr(u, v, s), p[0], p[2]]; }, md); });
        [1, -1].forEach(function (s) { var e = P(0.6, -0.36, s); B.slot = PORC; ellipsoid(B, e, XA, YA, ZA, [0.17, 0.08 * thick, 0.17], md ? 3 : 0, 8, 12); ellipsoid(B, vadd(e, [0.04, s * 0.05 * thick, 0]), XA, YA, ZA, [0.085, 0.06 * thick, 0.085], 1, 6, 10); });
        B.slot = sets[1 - k]; [1, -1].forEach(function (s) { [0.2, -0.12, -0.44].forEach(function (u) { tube(B, [-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6].map(function (q) { return P(u - 0.08 * Math.cos(q / 6 * 1.4), q / 6 * 0.68, s); }), function () { return n < 2 ? 0.04 : 0.025; }, { seg: 6, mat: dark ? (k ? 3 : 1) : 0 }); }); });
      }); }); E.own = mesh;
      for (j = 0; j < rows; j++) for (i = 0; i < NF; i++) (function (i, j) { var z = (j - (rows - 1) / 2) * b, dv = { c: [0, 0, 0], r: 0.9, kind: 'tilefish', movers: [], id: 700 + j * NF + i, wet: false }; devs.push(dv);
        var m = eMover(mesh[(i + j) % 2], function (t) { var s = (((i * a + t * 1.25) % per) + per) % per, p, T, N, F = 2 * half, arc = Math.PI * Rr, up = 0, zz = z;
          if (s < F) { p = [s - half, 0]; T = [1, 0]; up = 0; } else if (s < F + arc) { var g1 = (s - F) / Rr; p = [half + Math.sin(g1) * Rr, Rr - Math.cos(g1) * Rr]; T = [Math.cos(g1), Math.sin(g1)]; up = g1 / Math.PI; } else if (s < 2 * F + arc) { p = [half - (s - F - arc), 2 * Rr]; T = [-1, 0]; up = 1; } else { var g2 = (s - 2 * F - arc) / Rr; p = [-half - Math.sin(g2) * Rr, Rr + Math.cos(g2) * Rr]; T = [-Math.cos(g2), -Math.sin(g2)]; up = 1 - g2 / Math.PI; }
          m.mesh = mesh[(i + j) % 2 + (up > 0.001 ? 0 : 2)]; var fat = up > 0.001 ? 0.1 + 0.95 * sm(up / 0.22) : 1, air = sm(up / 0.6), wob = air * 0.22 * Math.sin(t * 5 + i * 2.1 + j), rl = Math.PI * sm((up - 0.12) / 0.76), X = [T[0], T[1], 0], N0 = [-T[1], T[0], 0]; zz = z * (1 + 0.28 * air); p = [p[0], p[1] + air * (0.55 * Math.sin(t * 0.9 + i * 0.9 + j * 1.7) + 0.5)];
          X = vnorm([X[0], X[1], wob * 0.8]); N0 = vnorm(vsub(N0, vmul(X, vdot(N0, X)))); var Z0 = vcross(X, N0); N = vadd(vmul(N0, Math.cos(rl)), vmul(Z0, Math.sin(rl))); var c = [p[0], p[1] + 0.06, zz], sc = 1 - 0.12 * air; dv.c = c; c = vmad(c, YA, 1.6 * m.boost * Math.abs(Math.sin(animT * 6)));
          return frameM(vmul(X, sc), vmul(N, fat * sc), vmul(vcross(X, N), sc), c); }); dv.movers.push(m); })(i, j);
      // the drawing table they live on
      var hz = rows * b / 2 + 0.9, hx = half - a * 0.2; withSlot(WOOD, function () { bx(-hx - 0.4, hx + 0.4, -0.55, -0.06, -hz - 0.5, hz + 0.5); [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (s) { lathe(B, [s[0] * (hx - 0.6), -7, s[1] * (hz - 0.5)], YA, [{ len: 0.4, r0: 0.35, r1: 0.35 }, { len: 3, r0: 0.25, r1: 0.4 }, { len: 0.4, r0: 0.55, r1: 0.55 }, { len: 2.7, r0: 0.4, r1: 0.4 }], 0, 16); }); });
      withSlot(6, function () { bx(-hx, hx, -0.07, -0.02, -hz, hz); });
      withSlot(YELLOW, function () { var o = [1.5, 0.22, hz - 0.12], X = vnorm([1, 0, -0.06]); lathe(B, o, X, [{ len: 4.6, r0: 0.2, r1: 0.2 }], 0, 6); B.slot = WOOD; lathe(B, vmad(o, X, 4.6), X, [{ len: 0.5, r0: 0.2, r1: 0.05 }], 0, 12); B.slot = 6; lathe(B, vmad(o, X, 5.1), X, [{ len: 0.13, r0: 0.05, r1: 0.01 }], 1, 8); B.slot = 3; lathe(B, vmad(o, X, -0.4), X, [{ len: 0.4, r0: 0.22, r1: 0.22 }], 0, 14); B.slot = PINK; lathe(B, vmad(o, X, -0.8), X, [{ len: 0.4, r0: 0.18, r1: 0.2 }], 0, 14); });
      E.free(13.6, 0.4, [0, 2.6, 0], 0.5);
    },
    band: function (E) {   // a Moebius strip of planks: one side, one edge
      var RR = 7.4, w = 1.75, n = 92, i, two = shuffled([[WOOD, PORC], [RED, PORC], [BLUE, PORC], [TERRA, YELLOW]])[0]; E.name = 'One-sided boardwalk'; E.tip = 'It has one side and one edge: everyone walks both sides without turning round';
      function fr(g) { var e = [Math.cos(g), 0, Math.sin(g)], W = vadd(vmul(e, Math.cos(g / 2)), vmul(YA, Math.sin(g / 2))), c = vadd(vmul(e, RR), [0, 0, 0]), T = [-Math.sin(g), 0, Math.cos(g)]; return { c: c, W: W, T: T, n: vcross(T, W) }; }
      for (i = 0; i < n; i++) { var f = fr((i + 0.5) / n * Math.PI * 2); withSlot(two[i % 2], function () { box(B, f.c, f.T, f.n, f.W, [Math.PI * RR / n * 0.86, 0.09, w], i % 2 && S.style === 'ink' ? 2 : 0); }); }
      withSlot(1, function () { var P = []; for (i = 0; i <= 400; i++) { var f = fr(i / 400 * Math.PI * 4); P.push(vmad(f.c, f.W, w)); } tube(B, P, function () { return 0.13; }, { seg: 10 }); });
      var cnt = eWalkers(16); for (i = 0; i < cnt; i++) (function (o, i) { eWalker(i, function (t) { var f = fr(o + t * 1.2 / RR); return { p: vmad(f.c, f.n, 0.09), n: f.n, f: f.T }; }, 1.15); })(i / cnt * Math.PI * 4, i);
      E.free(11, 0.5, [0, 0, 0], 0.75); withSlot(1, function () { ring([0, 0, 0], XA, YA, 2.6, 0.1, { seg: 8 }); ring([0, 0, 0], ZA, YA, 2.35, 0.1, { seg: 8 }); }); addEye({ c: [0, 0, 0], r: 1.7, look: E.d.slice(), rest: E.d.slice(), seed: rnd(100) });
      withSlot(1, function () { for (i = 0; i < 6; i++) { var g = i / 6 * Math.PI * 2 + 0.3, f = fr(g), e = [Math.cos(g), 0, Math.sin(g)]; } });
    }
  };
  function newEsch() {   // build the chosen picture
    R = mulberry((S.seed | 0) * 6151 + 17); var old = esch, k = ESCENE[S.escene] ? S.escene : 'stairs', E = esch = { kind: k, C: [0, 0, 0], D: 0, t: 0, d: [0, 0, 1], orbit: 0, rev: -1, zoom: 1, warp: false };
    E.dir = function (v) { E.d = vnorm(v); E.r = vnorm(vcross(vmul(E.d, -1), YA)); E.u = vcross(E.r, vmul(E.d, -1)); };
    E.view = function (v) { E.warp = true; E.dir(v); }; E.free = function (r, el, c, sway) { E.dir([Math.sin(0.65) * Math.cos(el), Math.sin(el), Math.cos(0.65) * Math.cos(el)]); E.rad = r; E.C = c || [0, 0, 0]; E.sway = sway; };
    B = new Builder(); GB = new Builder(); eyes = []; movers = []; devs = []; lights = []; emitters = []; curDev = null; E.dir([1, 1, 1]); eMeshes(); ESCENE[k](E);
    if (E.warp) {   // centre it on what the camera will see, then put every point through the lens
      var lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], ax = [E.r, E.u, E.d]; B.chunks.forEach(function (c) { for (var j = 0; j < c.v.length; j += 9) for (var q = 0; q < 3; q++) { var x = c.v[j] * ax[q][0] + c.v[j + 1] * ax[q][1] + c.v[j + 2] * ax[q][2]; lo[q] = Math.min(lo[q], x); hi[q] = Math.max(hi[q], x); } });
      E.C = [0, 1, 2].reduce(function (s, q) { return vmad(s, ax[q], (lo[q] + hi[q]) / 2); }, [0, 0, 0]); E.hx = (hi[0] - lo[0]) / 2; E.hy = (hi[1] - lo[1]) / 2; E.rad = Math.hypot(E.hx, E.hy, (hi[2] - lo[2]) / 2) * 0.8; E.D = 64;
      B.chunks.forEach(function (c) { for (var j = 0; j < c.v.length; j += 9) { var p = lens([c.v[j], c.v[j + 1], c.v[j + 2]]).p; c.v[j] = p[0]; c.v[j + 1] = p[1]; c.v[j + 2] = p[2]; } });
      eyes.forEach(function (q) { var l = lens(q.c); q.c = l.p; q.r *= l.k; }); emitters.forEach(function (q) { q.p = lens(q.p).p; });
    }
    E.dist = E.D || E.rad * 3.1; if (old && old.kind === k) E.zoom = old.zoom;
    var cell = { esch: true, i: 0, j: 0, off: [0, 0, 0], model: IDENT, mid: E.C, rad: E.rad, tris: B.tris(), world: upload(B), glass: [], marbles: [], swims: [], paths: [], cols: [], movers: movers, eyes: eyes, devs: devs, flows: [], crawlers: [], lights: lights, emitters: emitters, plugs: [], own: E.own };
    cells.push(cell); showEsch();
  }
  function updateEsch(dt) {
    var E = esch; E.t += dt * S.espeed; if (E.rev >= 0) { E.rev += dt / 11; if (E.rev >= 1) { E.rev = -1; showEsch(); } }
    if (S.etour && E.t0 !== null) { E.age = (E.age || 0) + dt; if (E.warp && !E.shown && E.age > 9) { E.shown = true; eReveal(); } if (E.age > (E.warp ? 24 : 16) && E.rev < 0) { E.age = -1e9; eNext(1); } }
    // an endless scale: every note is several octaves at once, fading in at the bottom and out at the top, so it never arrives
    if (S.escale && AC && S.sound && AC.state === 'running' && (E.kind === 'stairs' || E.kind === 'falls')) { E.nt = (E.nt || 0) + dt * S.espeed; if (E.nt > 0.42) { E.nt %= 0.42; E.note = (E.note || 0) + (E.kind === 'stairs' ? 1 : -1); var st1 = ((E.note * 2) % 12 + 12) % 12; for (var o = 0; o < 7; o++) { var x = (o + st1 / 12) / 7, g = Math.exp(-Math.pow((x - 0.48) / 0.2, 2)), f = 55 * Math.pow(2, o + st1 / 12); if (g > 0.03) tone(E.kind === 'stairs' ? 'triangle' : 'sine', f, f, 0.6, 0.075 * g, AC.currentTime); } } }
  }
  function eschCam(dt) {   // stand on the spot; drag to look round it, let go and the camera drifts back into place
    var E = esch, held = performance.now() - lookHeld < 3500; if (!held) { cam.yawOff *= Math.pow(0.25, dt); cam.pitchOff *= Math.pow(0.25, dt); }
    var az0 = Math.atan2(E.d[0], E.d[2]), el0 = Math.asin(E.d[1]), ox = -cam.yawOff * 1.9, oy = -cam.pitchOff * 1.5;
    if (E.warp) { if (E.rev >= 0) { var u = E.rev, v = sm(u / 0.32) - sm((u - 0.66) / 0.34); ox += 1.25 * v + 0.35 * v * Math.sin(u * 7); oy += -0.22 * v; } }
    else if (E.sway) ox += E.sway * Math.sin(animT * 0.16); else ox += animT * 0.11;
    var el = clamp(el0 + oy, -1.45, 1.45), az = az0 + ox, D = [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];
    E.off = E.warp ? 1 - Math.pow(Math.max(0, vdot(D, E.d)), 6) : 1; cam.pos = vmad(E.C, D, E.dist); cam.yaw = Math.atan2(-D[0], D[2]); cam.pitch = Math.asin(clamp(-D[1], -1, 1));
  }
  function viewFov(asp) {   // the Escher camera frames its picture whatever the shape of the window
    var E = esch; if (!S.escher || !E || S.mode === 'fly') return S.fov;
    var f = E.off || 0, hx = E.warp ? E.hx + (E.rad - E.hx) * f : E.rad, hy = E.warp ? E.hy + (E.rad - E.hy) * f : E.rad * 0.86, h = Math.max(hy, hx / asp) * (cw < 760 ? 1.24 : 1.12) * E.zoom * S.fov / 70; return clamp(Math.atan(h / E.dist) * 360 / Math.PI, 3, 110);
  }
  function eReveal() { if (!esch) return; if (!esch.warp) { say(esch.tip, 5000); return; } if (S.mode === 'fly') setMode('glide'); esch.rev = esch.rev >= 0 ? Math.max(esch.rev, 0.66) : 0; play('whoosh', 0.5); showEsch(); }
  function eNext(d) { var i = ESK.indexOf(S.escene); kit.set('escene', ESK[(i + d + ESK.length) % ESK.length]); kit.commit(); }
  function setEscher(v) { kit.set('escher', v); kit.commit(); }
  function goEscher() { if (!S.escher) setEscher(true); else if (S.mode === 'fly') setMode('glide'); else explicit(function () { eNext(1); })(); }   // I: switch it on, then on to the next picture
  var eBar = document.createElement('div'); eBar.id = 'pdesch'; eBar.hidden = true; viewer.appendChild(eBar); var eRow = document.createElement('div'); eBar.appendChild(eRow);
  function eBtn(txt, title, fn) { var b = document.createElement('button'); b.type = 'button'; b.textContent = txt; b.title = title; b.setAttribute('aria-label', title); b.addEventListener('click', function () { audioOn(); fn(); }); eRow.appendChild(b); return b; }
  eBtn('\u2039', 'Previous picture', explicit(function () { eNext(-1); })); var eName = document.createElement('span'); eRow.appendChild(eName); eBtn('\u203A', 'Next picture (I)', explicit(function () { eNext(1); }));
  eRow = document.createElement('div'); eBar.appendChild(eRow); var eShow = eBtn('', 'Swing the camera round to see how it is done', eReveal); eShow.className = 'show';
  function showEsch() { var on1 = !!(S.escher && esch); eBar.hidden = !on1; if (!on1) return; eName.textContent = ESN[esch.kind]; eShow.hidden = !esch.warp; eShow.textContent = esch.rev >= 0 && esch.rev < 0.66 ? 'Back to the illusion' : 'Reveal the trick'; }

  function tick(t) {
    requestAnimationFrame(tick);
    var dt = Math.min(0.1, Math.max(0, (t - last) / 1000)); last = t;
    if (!needGen && !rec && pic.open()) return;   // the world waits while you look through the pictures
    if (needGen) {
      needGen = false;
      var t0 = performance.now(); cells.forEach(disposeCell); cells = []; particles = []; waves = []; ride = null; lastBuild = performance.now();
      if (!S.rube) { rube = null; grab = null; showRube(); }
      if (!S.escher) { esch = null; showEsch(); }
      if (S.mode !== 'fly') cam.s = 0;
      W = S.world; H = W * 0.6;
      var start = S.endless ? (S.mode === 'fly' ? camCell() : [0, 0]) : [0, 0];
      if (S.escher) newEsch(); else if (S.rube) newRube(); else cells.push(makeCell(start[0], start[1])); lastBuild = performance.now();
      window.pipedream.stats = { ms: Math.round(performance.now() - t0), tris: cells[0].tris, chunks: cells[0].world.length, eyes: cells[0].eyes.length,
        movers: cells[0].movers.length, devices: cells[0].devs.length, pulses: cells[0].flows.length, critters: cells[0].crawlers.length };
      if (S.rube || S.escher) { if (S.mode !== 'fly') cam.yawOff = cam.pitchOff = 0; } else if (S.mode !== 'fly') { resetCam(); if (pic.at) { cam.s = pic.at; updateGlide(0); } } else keepNear(); pic.at = 0;
    }
    if (S.escher) { updateEsch(dt); if (S.mode === 'fly') updateFly(dt); else eschCam(dt); }
    else if (S.rube) { updateRube(dt); if (S.mode === 'fly') updateFly(dt); else updateFollow(dt); }
    else if (S.mode === 'fly') updateFly(dt); else if (S.mode === 'explore') updateExplore(dt); else if (S.mode !== 'ride') updateGlide(dt);
    manageCells();
    visCells = visibleCells();
    window.pipedream.stats.cells = cells.length; window.pipedream.stats.visible = visCells.length;
    updateEyes(dt);
    animT += dt * S.motion; updateMachine(dt); if (S.mode === 'ride' && !S.rube && !S.escher) updateRide(dt); updateWaves(dt); updateParticles(dt); updateSound(dt); updateHover();
    drawScene(cv.width, cv.height, rec ? Math.max(1, cv.height / ch) : dpr);
    if (rec) recTick();
  }
  function resize() {
    if (rec) return;   // while recording the canvas keeps the video's size
    var r = viewer.getBoundingClientRect();
    cw = Math.max(1, r.width); ch = Math.max(1, r.height); dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr);
  }
  new ResizeObserver(resize).observe(viewer);

  /* ================= input ================= */
  function typing(t) { return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable); }
  function goRide() {
    if (S.escher) setEscher(false);
    if (S.rube) { if (S.mode === 'ride') setMode('glide'); else { setMode('ride'); say(coarse ? 'Riding behind the ball \u00b7 double-tap to step back' : 'Riding behind the ball \u00b7 R or G to step back', 4000); } return; }
    sayRide(); if (S.mode === 'ride') hopOn(); else setMode('ride'); }   // R: climb aboard, then hop to the next one
  function sayRide() { say(coarse ? 'Riding · drag to look around · double-tap to get off' : 'Riding · drag to look around · R for the next ride · G to get off, or just fly away', 5000); }
  function goExplore() {
    if (S.escher) setEscher(false);
    if (S.rube) setRube(false);   // X: let the camera wander through the fractal
    if (S.mode === 'explore') { setMode('glide'); return; }
    if (!kit.get('fractal')) { kit.set('fractal', true); kit.commit(); }
    setMode('explore'); say(coarse ? 'Exploring · drag to look around · double-tap to stop' : 'Exploring · drag to look around · X or G to stop, or just fly away', 5000);
  }
  function setMode(m) { if (S.mode === m) return; explicitUntil = performance.now() + 400; kit.set('mode', m); kit.commit(); }
  var MOVE = { w: 1, a: 1, s: 1, d: 1, arrowup: 1, arrowdown: 1, arrowleft: 1, arrowright: 1, ' ': 1, c: 1, pageup: 1, pagedown: 1 };
  document.addEventListener('keydown', function (e) {
    if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey || pic.open()) return;
    var k = e.key.toLowerCase(); audioOn();
    if (k === 'shift') { keys.shift = true; return; }
    if (MOVE[k]) {
      if (e.target && e.target.closest && e.target.closest('.sk-pals, .sk-panel, .sk-top, .sk-menu')) return;
      e.preventDefault(); keys[k] = true;
      if (S.mode !== 'fly') { cam.vel = [0, 0, 0]; setMode('fly'); }
      return;
    }
    if (k === 'g') { setMode(S.mode === 'glide' ? 'fly' : 'glide'); return; }
    if (k === 'r') { goRide(); return; }
    if (k === 'x') { goExplore(); return; }
    if (k === 'p') { goRube(); return; }
    if (k === 'i') { goEscher(); return; }
    if (k === 'm') { setSound(!kit.get('sound')); return; }
    if (k === 'enter' && pending && !(e.target && e.target.tagName === 'BUTTON')) { e.preventDefault(); applyPending(); }
  });
  document.addEventListener('keyup', function (e) { var k = e.key.toLowerCase(); keys[k] = false; if (k === 'shift') keys.shift = false; });
  addEventListener('blur', function () { keys = {}; });

  var ptrs = new Map(), gest = null, lastTap = { t: 0, x: 0, y: 0 };
  function local(e) { var r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
  function startGesture() {
    var list = Array.from(ptrs.values());
    if (!list.length) { gest = null; cv.classList.remove('drag'); return; }
    if (list.length === 1) gest = { n: 1, p: list[0].slice() };
    else { var a = list[0], b = list[1]; gest = { n: 2, d: Math.hypot(a[0] - b[0], a[1] - b[1]), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; }
    cv.classList.add('drag');
  }
  function look(dx, dy) {
    var k = (S.fov / 70) * 0.0042;
    lookHeld = performance.now();
    if (S.mode === 'fly') { cam.yaw -= dx * k; cam.pitch = clamp(cam.pitch - dy * k, -1.5, 1.5); }
    else { cam.yawOff -= dx * k; cam.pitchOff = clamp(cam.pitchOff - dy * k, -1.4, 1.4); }
  }
  var down = null, hover = null, hoverXY = null, tip = document.createElement('div');
  tip.id = 'pdtip'; viewer.appendChild(tip);
  function setHover(h, p) {
    hover = h; cv.classList.toggle('poke', !!h);
    if (!h) { tip.classList.remove('on'); return; }
    var hk = h.dev && h.dev.kind; tip.textContent = hk === 'pull' ? 'Pull the string' : hk === 'push' ? 'Push the ball' : hitName(h) + ' \u2014 click to poke';
    tip.style.left = Math.min(p[0] + 16, cw - tip.offsetWidth - 6) + 'px'; tip.style.top = Math.max(6, p[1] - 30) + 'px';
    tip.classList.add('on');
  }
  cv.addEventListener('pointermove', function (e) { if (e.pointerType === 'mouse' && !ptrs.size) hoverXY = local(e); });
  cv.addEventListener('pointerleave', function () { hoverXY = null; setHover(null); });
  function updateHover() {   // once a frame, so moving things and the gliding camera keep it right
    if (!S.poke || !hoverXY || ptrs.size || rec) { if (hover) setHover(null); return; }
    var h = pickAt(hoverXY[0], hoverXY[1]), now = performance.now();
    if (h) { updateHover.last = now; setHover(h, hoverXY); }
    else if (hover && now - (updateHover.last || 0) > 250) setHover(null);   // a short hold, so it doesn't flicker as things drift past
  }
  cv.addEventListener('pointerdown', function (e) {
    audioOn();
    var p = local(e); cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, p);
    if (ptrs.size === 1 && grabStart(p)) { down = null; lastTap.t = 0; gest = null; return; }
    if (ptrs.size === 1) {
      var now = performance.now();
      down = { t: now, x: p[0], y: p[1], moved: 0 };
      if (!lastTap.hit && now - lastTap.t < 320 && Math.hypot(p[0] - lastTap.x, p[1] - lastTap.y) < 30) { lastTap.t = 0; down = null; setMode(S.mode === 'glide' ? 'fly' : 'glide'); }
      else lastTap = { t: now, x: p[0], y: p[1] };
    } else down = null;
    startGesture();
  });
  cv.addEventListener('pointermove', function (e) {
    if (grab && ptrs.has(e.pointerId)) { grabMove(local(e)); return; }
    if (!ptrs.has(e.pointerId) || !gest) return;
    var p = local(e); ptrs.set(e.pointerId, p);
    var list = Array.from(ptrs.values());
    if (gest.n === 1) { if (down) down.moved += Math.hypot(p[0] - gest.p[0], p[1] - gest.p[1]); look(p[0] - gest.p[0], p[1] - gest.p[1]); gest.p = p; }
    else if (list.length >= 2) {
      var a = list[0], b = list[1], d = Math.hypot(a[0] - b[0], a[1] - b[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      var unit = S.speed / 12 * 0.06;
      if ((S.rube || S.escher) && S.mode !== 'fly') { if (d > 10 && gest.d > 10) zoomRube(gest.d / d); gest.d = d; gest.m = m; return; }
      setMode('fly');
      var f = camDir(), r = [Math.cos(cam.yaw), 0, Math.sin(cam.yaw)];
      nudge(vmul(f, (d - gest.d) * unit * 1.6));                                                   // pinch: fly forward / back
      nudge(vmad(vmul(r, -(m[0] - gest.m[0]) * unit), [0, 1, 0], (m[1] - gest.m[1]) * unit));      // two-finger drag: slide
      gest.d = d; gest.m = m;
    }
  });
  function up(e) {
    if (!ptrs.has(e.pointerId)) return; ptrs.delete(e.pointerId);
    if (grab) { grabEnd(e.type === 'pointerup'); startGesture(); return; }
    if (e.type === 'pointerup' && down && !ptrs.size && down.moved < 7 && performance.now() - down.t < 400) lastTap.hit = poke(down.x, down.y);
    down = null; startGesture();
  }
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', function (e) { e.preventDefault(); if ((S.escher || S.rube && rube) && S.mode !== 'fly') { zoomRube(Math.exp(e.deltaY * 0.001)); return; } setMode('fly'); nudge(vmul(camDir(), -e.deltaY * 0.02 * S.speed / 12)); }, { passive: false });

  var coarse = coarsePtr;
  hint.textContent = coarse ? 'drag to look · tap things to poke them · pinch to fly · double-tap: glide / fly'
    : 'drag to look · click things to poke them · WASD / arrows fly · Space / C up, down · G glide · R ride';
  setTimeout(function () { hint.classList.add('on'); }, 600); setTimeout(function () { hint.classList.remove('on'); }, 6500);

  /* ================= confirm changes before applying ================= */
  var GEO = { seed: 1, devices: 1, eyes: 1, columns: 1, world: 1, quirky: 1, theme: 1, endless: 1, pulses: 1, critters: 1, marbles: 1, small: 1, gadgets: 1, pipe: 1, ribbed: 1, couplings: 1, cables: 1, curl: 1, hair: 1 };
  var RGEO = { seed: 1, theme: 1, quirky: 1, world: 1 };   // the settings that rebuild the contraption
  var CKEY = 'Pipedream.confirm', pending = false, explicitUntil = 0, fieldTouch = 0;
  var applyBtn = document.createElement('button');
  applyBtn.type = 'button'; applyBtn.className = 'pd-apply'; applyBtn.textContent = 'Apply'; applyBtn.title = 'Rebuild the machine with the changed settings (Enter)'; applyBtn.hidden = true;
  applyBtn.addEventListener('click', function () { applyPending(); });
  function applyPending() { if (!pending) return; pending = false; applyBtn.hidden = true; needGen = true; }
  function touchField(e) {
    var t = e.target; if (!t || !t.closest) return;
    if (t.closest('.sk-pals, .sk-panel, .sk-strip')) fieldTouch = performance.now();
    else if (t.closest('.sk-top, .sk-menu')) fieldTouch = 0;
  }
  ['pointerdown', 'wheel', 'keydown'].forEach(function (ev) { document.addEventListener(ev, touchField, true); });
  document.addEventListener('keydown', function (e) { if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key)) fieldTouch = 0; }, true);
  function explicit(fn) { return function (k) { explicitUntil = performance.now() + 600; fn(k); }; }

  /* ================= video recording ================= */
  // records the live canvas (and the app's own sound) while the machine runs; MP4 where the browser can, WebM everywhere else
  var rec = null;
  var VTYPES = {
    mp4: ['video/mp4;codecs=avc1.640033,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1.640033', 'video/mp4;codecs=avc1', 'video/mp4'],
    webm: ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
  };
  function pickType(ext, audio) {
    if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return null;
    var list = VTYPES[ext].filter(function (t) { return audio || !/opus|mp4a/.test(t); });
    for (var i = 0; i < list.length; i++) if (MediaRecorder.isTypeSupported(list[i])) return list[i];
    return null;
  }
  var stopBtn = document.createElement('button');
  stopBtn.type = 'button'; stopBtn.className = 'pd-rec'; stopBtn.hidden = true; stopBtn.title = 'Stop recording now and save the video (Esc)';
  stopBtn.addEventListener('click', function () { stopRec(); });
  function say(msg, ms) { hint.textContent = msg; hint.classList.add('on'); clearTimeout(say.t); if (ms) say.t = setTimeout(function () { hint.classList.remove('on'); }, ms); }
  function startRec(ext, o) {
    if (rec) return;
    audioOn();
    var withSound = !!(AC && S.sound && S.volume > 0), type = pickType(ext, withSound) || (withSound && pickType(ext, false));
    if (type && withSound && !/opus|mp4a/.test(type)) withSound = false;
    if (!type || !cv.captureStream) { say(ext === 'mp4' ? 'This browser cannot record MP4 videos. Try WebM.' : 'This browser cannot record videos.', 5000); return; }
    // the size picked in the Export panel, kept to what the encoder and the GPU can manage, in even numbers
    var mx = Math.min(3840, gl.getParameter(gl.MAX_VIEWPORT_DIMS)[0], gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
    var f = Math.min(1, mx / Math.max(o.w, o.h)), w = Math.round(o.w * f / 2) * 2, h = Math.round(o.h * f / 2) * 2;
    var fps = +S.vfps || 30, stream = cv.captureStream(fps), dest = null;
    if (withSound) { dest = AC.createMediaStreamDestination(); master.connect(dest); dest.stream.getAudioTracks().forEach(function (t) { stream.addTrack(t); }); }
    var mr;
    try { mr = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: Math.round(clamp(w * h * fps * 0.15, 4e6, 4e7)) }); }
    catch (e) { say('Recording could not start in this browser.', 5000); return; }
    var chunks = [];
    mr.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
    mr.onstop = function () {
      var blob = new Blob(chunks, { type: type.split(';')[0] }), a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'Pipedream.' + ext; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
      say('Video saved (' + (blob.size / 1048576).toFixed(1) + ' MB).', 4000);
    };
    rec = { mr: mr, dest: dest, start: performance.now(), len: S.vlen * 1000, ext: ext };
    cv.width = w; cv.height = h; cv.classList.add('rec');
    mr.start(1000);
    stopBtn.hidden = false; recTick();
  }
  function recTick() {
    var left = Math.max(0, rec.len - (performance.now() - rec.start));
    stopBtn.textContent = '\u25A0 Stop  ' + Math.ceil(left / 1000) + ' s';
    if (left <= 0) stopRec();
  }
  function stopRec() {
    if (!rec) return;
    var r = rec; rec = null;
    if (r.mr.state !== 'inactive') r.mr.stop();
    if (r.dest) try { master.disconnect(r.dest); } catch (e) {}
    stopBtn.hidden = true; cv.classList.remove('rec'); resize();
  }
  document.addEventListener('keydown', function (e) { if (rec && e.key === 'Escape') { e.preventDefault(); stopRec(); } }, true);

  function still(w, h) {   // the view as it is now, drawn at any size
    var tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    var rb = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
    var fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
    drawScene(w, h, Math.max(1, h / ch));
    var px = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(fb); gl.deleteRenderbuffer(rb); gl.deleteTexture(tex);
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var x = c.getContext('2d'), img = x.createImageData(w, h), row = w * 4;
    for (var y = 0; y < h; y++) img.data.set(px.subarray((h - 1 - y) * row, (h - y) * row), y * row);
    x.putImageData(img, 0, 0);
    return c;
  }

  /* ================= the controls on the picture (ui/simple.js) =================
     Simple and My setup show them; the kit's setups decide which. */
  var PM = [{ value: 'brass', label: 'Brass & copper' }, { value: 'steel', label: 'Steel & chrome' }, { value: 'enamel', label: 'Painted enamel' }, { value: 'bone', label: 'Ivory & bone' }, { value: 'gold', label: 'Gold & jewels' }, { value: 'black', label: 'Black & gold' }, { value: 'rose', label: 'Rose gold & marble' }, { value: 'verdigris', label: 'Weathered copper' }, { value: 'rust', label: 'Rusty iron' }, { value: 'wood', label: 'Carved wood' }, { value: 'marble', label: 'Marble & bronze' }, { value: 'stone', label: 'Granite & slate' }, { value: 'china', label: 'Blue & white china' }, { value: 'glass', label: 'Coloured glass' }, { value: 'candy', label: 'Candy stripes' }, { value: 'pastel', label: 'Pastel plastic' }, { value: 'rainbow', label: 'Rainbow metal' }, { value: 'neon', label: 'Neon' }];
  var UI = window.SimpleUI, MATS = {}, LOOK = ['style', 'metals', 'light', 'backdrop', 'paper', 'ink', 'iris', 'veins', 'shine', 'bright', 'outline', 'fog', 'grain', 'vignette'];
  // your own preferences: a world doesn't change these
  var MINE = ['confirm', 'sound', 'volume', 'poke', 'chain', 'fdetail', 'vlen', 'vfps', 'rideOn', 'speed', 'fov', 'follow', 'rspeed', 'espeed', 'etour', 'escale', 'ewalk'];
  var FRESH = null;   // every setting as the app starts, filled in once the kit is there
  function lookOf(v) { var o = {}; LOOK.forEach(function (k) { o[k] = v[k]; }); return o; }
  function any(a) { return a[Math.floor(Math.random() * a.length)]; }
  function span(a, b) { return a + (b - a) * Math.random(); }
  var DARKS = ['#24211e', '#1c2026', '#2a2320', '#1d1018', '#18211d', '#1a1626', '#101317', '#2b2520'];
  var PAPERS = [['#d9d5c9', '#1c1a18', '#4e6b3c', '#a5332b'], ['#d8c49a', '#3b2414', '#6b4a1f', '#8e2f1c'], ['#1f3f6e', '#e9f0f7', '#9fd3ff', '#ffb3a8'], ['#f6f4ef', '#111111', '#3a6e8f', '#c0392b'], ['#16181c', '#f0e6d0', '#e0a030', '#ff7a6b'], ['#dfe6d8', '#1f3a2c', '#8a5a1f', '#a5332b'], ['#f0d9d0', '#4a1f35', '#2f6b6b', '#a5332b']];
  // another set of materials and light for the same machine; bag: the materials still unused
  function newLook(bag, theme) {
    var o = lookOf(FRESH), u = Math.random(); o.style = u < 0.72 ? 'solid' : u < 0.86 ? 'mixed' : 'ink';
    if (!bag.length) bag.push.apply(bag, Object.keys(MATS).filter(function (k) { return k !== S.metals; }).sort(function () { return Math.random() - 0.5; }));
    o.metals = bag.pop(); o.light = any(['studio', 'studio', 'night', 'day', 'day']); if (Math.random() < 0.7) o.light = { sea: 'water', space: 'space' }[theme || S.theme] || o.light;
    o.backdrop = any(DARKS); o.shine = span(0.7, 1.4); o.bright = span(0.95, 1.2); o.outline = o.style === 'ink' ? span(1.2, 2) : 1.4; o.fog = span(0.35, 0.55); o.grain = o.style === 'ink' ? span(0.15, 0.6) : 0.1; o.vignette = span(0.15, 0.5);
    if (o.style === 'ink') { var p = any(PAPERS); o.paper = p[0]; o.ink = p[1]; o.iris = p[2]; o.veins = p[3]; }
    return o;
  }
  function saySoon(m) { setTimeout(function () { kit.toast(m); }, 0); }
  var WORLDS = [
    ['Machines', ['Brass machine', 'Chrome lab', 'Enamel toy', 'Bone cathedral', 'Night machine', 'Dense machine', 'Sparse', 'Endless journey']],
    ['Places', ['Under the sea', 'Space station', 'Toy box', 'Kitchen chaos', 'Sunny greenhouse', 'Clock tower at night']],
    ['Rube Goldberg: pull the string and watch', ['Rube Goldberg workshop', 'Rube Goldberg toy room', 'Rube Goldberg in ink']],
    ['Escher: pictures that cannot be', ['Escher print'].concat(ESK.map(function (k) { return 'escher:' + k; }))],
    ['Fractal worlds', ['Fractal temple', 'Fractal reef', 'Fractal crystals']],
    ['Rich materials', ['Treasure vault', 'Marble gallery', 'Candy factory', 'Neon night', 'Scrapyard']],
    ['Pen and ink', ['Ink study', 'Sepia plate', 'Blueprint', 'Clean white']]
  ];
  var PRESETS = [
    { name: 'Ink study', run: explicit(function (k) { k.setAll({ style: 'ink', paper: '#d9d5c9', ink: '#1c1a18', iris: '#4e6b3c', veins: '#a5332b', grain: 0.5, vignette: 0.4, fog: 0.5 }); }) },
    { name: 'Sepia plate', run: explicit(function (k) { k.setAll({ style: 'ink', paper: '#d8c49a', ink: '#3b2414', iris: '#6b4a1f', veins: '#8e2f1c', grain: 0.7, vignette: 0.55, fog: 0.55 }); }) },
    { name: 'Blueprint', run: explicit(function (k) { k.setAll({ style: 'ink', paper: '#1f3f6e', ink: '#e9f0f7', iris: '#9fd3ff', veins: '#ffb3a8', grain: 0.3, vignette: 0.3, fog: 0.45 }); }) },
    { name: 'Clean white', run: explicit(function (k) { k.setAll({ style: 'ink', paper: '#f6f4ef', ink: '#111111', iris: '#3a6e8f', veins: '#c0392b', grain: 0.15, vignette: 0, fog: 0.35 }); }) },
    { name: 'Brass workshop (solid)', run: explicit(function (k) { k.setAll({ style: 'solid', metals: 'brass', backdrop: '#24211e', shine: 1, bright: 1, fog: 0.5, grain: 0.15, vignette: 0.5 }); }) },
    { name: 'Chrome lab (solid)', run: explicit(function (k) { k.setAll({ style: 'solid', metals: 'steel', backdrop: '#1c2026', shine: 1.3, bright: 1.1, fog: 0.45, grain: 0.1, vignette: 0.45 }); }) },
    { name: 'Enamel toy (solid + ink)', run: explicit(function (k) { k.setAll({ style: 'mixed', metals: 'enamel', backdrop: '#e9e3d6', shine: 1, bright: 1.15, outline: 1.4, fog: 0.4, grain: 0.2, vignette: 0.2 }); }) },
    { name: 'Bone cathedral (solid)', run: explicit(function (k) { k.setAll({ style: 'solid', metals: 'bone', backdrop: '#2a2320', shine: 0.8, bright: 1.1, fog: 0.6, grain: 0.25, vignette: 0.55 }); }) },
    { name: 'Night machine', run: explicit(function (k) { k.setAll({ style: 'solid', light: 'night', metals: 'brass', pulses: 0.7, fog: 0.45, grain: 0.15, vignette: 0.5 }); }) },
    { name: 'Sunny greenhouse', run: explicit(function (k) { k.setAll({ style: 'solid', light: 'day', theme: 'garden', metals: 'enamel', fog: 0.4, grain: 0.1, vignette: 0.2 }); }) },
    { name: 'Kitchen chaos', run: explicit(function (k) { k.setAll({ style: 'solid', light: 'studio', theme: 'kitchen', metals: 'steel', quirky: 0.75, steam: 1.6 }); }) },
    { name: 'Clock tower at night', run: explicit(function (k) { k.setAll({ style: 'solid', light: 'night', theme: 'clock', metals: 'brass', quirky: 0.7 }); }) },
    { name: 'Under the sea', run: explicit(function (k) { k.setAll({ style: 'solid', light: 'water', theme: 'sea', metals: 'brass', quirky: 0.7, critters: 30, fog: 0.5, grain: 0.1, vignette: 0.4 }); }) },
    { name: 'Toy box', run: explicit(function (k) { k.setAll({ style: 'solid', light: 'day', theme: 'toys', metals: 'enamel', quirky: 0.75, marbles: 5, fog: 0.4, grain: 0.1, vignette: 0.2 }); }) },
    { name: 'Space station', run: explicit(function (k) { k.setAll({ style: 'solid', light: 'space', theme: 'space', metals: 'steel', quirky: 0.7, pulses: 0.6, fog: 0.35, grain: 0.1, vignette: 0.4 }); }) },
    { name: 'Fractal temple', run: explicit(function (k) { k.setAll({ escher: false, rube: false, style: 'solid', light: 'studio', theme: 'fractal', metals: 'brass', quirky: 0.7, fractal: true, mode: 'explore', glide: 8, fshape: 'temple', fmorph: 0.5, fhue: 0.62, fglow: 0.6, fog: 0.25, grain: 0.1, vignette: 0.35 }); }) },
    { name: 'Fractal reef', run: explicit(function (k) { k.setAll({ escher: false, rube: false, style: 'solid', light: 'studio', theme: 'fractal', metals: 'bone', quirky: 0.7, fractal: true, mode: 'explore', glide: 8, fshape: 'coral', fmorph: 0.4, fhue: 0.95, fglow: 0.7, fog: 0.25, grain: 0.1, vignette: 0.35 }); }) },
    { name: 'Fractal crystals', run: explicit(function (k) { k.setAll({ escher: false, rube: false, style: 'solid', light: 'studio', theme: 'fractal', metals: 'steel', quirky: 0.7, fractal: true, mode: 'explore', glide: 8, fshape: 'crystal', fmorph: 0.3, fhue: 0.3, fglow: 0.8, fog: 0.25, grain: 0.1, vignette: 0.35 }); }) },
    { name: 'Rube Goldberg workshop', run: explicit(function (k) { k.setAll({ escher: false, rube: true, style: 'solid', light: 'studio', theme: 'mixed', metals: 'brass', fractal: false, fog: 0.45, grain: 0.1, vignette: 0.35 }); }) },
    { name: 'Rube Goldberg toy room', run: explicit(function (k) { k.setAll({ escher: false, rube: true, style: 'solid', light: 'day', theme: 'toys', metals: 'enamel', fractal: false, fog: 0.4, grain: 0.1, vignette: 0.2 }); }) },
    { name: 'Rube Goldberg in ink', run: explicit(function (k) { k.setAll({ escher: false, rube: true, style: 'ink', theme: 'mixed', paper: '#d9d5c9', ink: '#1c1a18', fractal: false, fog: 0.4, grain: 0.3, vignette: 0.35 }); }) },
    { name: 'Escher print', run: explicit(function (k) { k.setAll({ rube: false, escher: true, escene: 'stairs', style: 'ink', paper: '#e4dcc8', ink: '#1b1713', outline: 1.4, hatch: 1.05, fine: 1.3, grain: 0.35, vignette: 0.3 }); }) },
    { name: 'Escher in colour', run: explicit(function (k) { k.setAll({ rube: false, escher: true, escene: 'falls', style: 'solid', light: 'day', metals: 'brass', grain: 0.1, vignette: 0.2 }); }) },
    { name: 'Treasure vault', run: explicit(function (k) { k.setAll({ style: 'solid', light: 'studio', metals: 'gold', backdrop: '#1d1018', shine: 1.1, bright: 1, fog: 0.45, grain: 0.1, vignette: 0.45 }); }) },
    { name: 'Marble gallery', run: explicit(function (k) { k.setAll({ style: 'solid', light: 'day', metals: 'marble', shine: 1, bright: 1, fog: 0.4, grain: 0.1, vignette: 0.2 }); }) },
    { name: 'Candy factory', run: explicit(function (k) { k.setAll({ style: 'solid', light: 'day', metals: 'candy', shine: 1, bright: 1.05, fog: 0.4, grain: 0.05, vignette: 0.15 }); }) },
    { name: 'Neon night', run: explicit(function (k) { k.setAll({ style: 'solid', light: 'night', metals: 'neon', shine: 1.2, bright: 1, fog: 0.4, grain: 0.1, vignette: 0.4 }); }) },
    { name: 'Scrapyard', run: explicit(function (k) { k.setAll({ style: 'solid', light: 'studio', metals: 'rust', backdrop: '#2b2520', shine: 0.9, bright: 1.05, fog: 0.5, grain: 0.2, vignette: 0.45 }); }) },
    { name: 'Endless journey', run: explicit(function (k) { k.setAll({ escher: false, rube: false, endless: true, theme: 'mixed', mode: 'glide', glide: 8 }); }) },
    { name: 'Dense machine', run: explicit(function (k) { k.setAll({ devices: 170, small: 160, cables: 140, hair: 40, columns: 6, couplings: 0.8, gadgets: 0.7, world: 60 }); }) },
    { name: 'Sparse', run: explicit(function (k) { k.setAll({ devices: 18, small: 10, cables: 12, hair: 5, eyes: 3, columns: 1, gadgets: 0.2 }); }) }
  ];
  function worldName(n) { return n.indexOf('escher:') ? n : ESN[n.slice(7)]; }
  function worldFile(n) { return n.toLowerCase().replace(/[^a-z0-9]+/g, '-'); }
  // the machine and the spot on its track that each world's picture shows
  var START = {'Brass machine': [3018, 63], 'Chrome lab': [6704, 27], 'Enamel toy': [4376, 0.1], 'Bone cathedral': [5055, 0.1], 'Night machine': [6067, 27], 'Dense machine': [420, 72], 'Sparse': [3718, 36], 'Endless journey': [7771, 81], 'Under the sea': [5443, 27], 'Space station': [7404, 72], 'Toy box': [808, 81], 'Kitchen chaos': [2748, 54], 'Sunny greenhouse': [6455, 63], 'Clock tower at night': [5097, 45], 'Treasure vault': [3524, 27], 'Marble gallery': [1196, 0.1], 'Candy factory': [4882, 18], 'Neon night': [2554, 81], 'Scrapyard': [6240, 81], 'Ink study': [6919, 54], 'Sepia plate': [7598, 54], 'Blueprint': [5270, 63], 'Clean white': [2963, 54]};
  function worldValues(n) {   // all of it, so that you get what its picture shows
    var o = {}; for (var k in FRESH) if (MINE.indexOf(k) < 0) o[k] = FRESH[k];
    if (!n.indexOf('escher:')) return Object.assign(o, { escher: true, escene: n.slice(7), light: 'day', grain: 0.1, vignette: 0.2 });
    var p = PRESETS.filter(function (q) { return q.name.replace(/ \(.*/, '') === n; })[0]; if (p) p.run({ setAll: function (v) { Object.assign(o, v); }, commit: function () {} });
    if (o.theme === 'sea') o.light = 'water'; if (o.theme === 'space') o.light = 'space';
    if (START[n]) o.seed = START[n][0];
    return o;
  }
  var pic = { cur: null, open: function () { return this.gallery.isOpen || this.grid.isOpen; } };
  function enter(o) { explicitUntil = performance.now() + 600; audioOn(); lastTheme = o.theme || S.theme; kit.setAll(o, { nocommit: true }); kit.commit(); cam.vel = [0, 0, 0]; pending = false; applyBtn.hidden = true; needGen = true; }
  pic.world = function (n) { pic.cur = n; enter(worldValues(n)); pic.at = START[n] ? START[n][1] : 0; saySoon(worldName(n)); };
  pic.fresh = function () {   // a new machine, a new contraption, or the next impossible picture
    pic.cur = null; if (S.escher) { goEscher(); return; } audioOn(); explicitUntil = performance.now() + 600;
    kit.set('seed', 1 + Math.floor(Math.random() * 99999)); kit.commit(); needGen = true; saySoon(S.rube ? 'A new contraption' : 'A new machine');
  };
  pic.surprise = function () {
    var th = any(['mixed', 'mixed', 'workshop', 'kitchen', 'clock', 'garden', 'sea', 'toys', 'space', 'fractal']), o = worldValues('Brass machine');
    Object.assign(o, newLook([], th), { seed: 1 + Math.floor(Math.random() * 99999), theme: th, devices: Math.round(span(60, 140)), small: Math.round(span(30, 130)), quirky: span(0.4, 0.9), pipe: span(0.75, 1.5), ribbed: Math.random(), marbles: Math.round(span(2, 6)), cables: Math.round(span(30, 120)), curl: span(0.5, 2), hair: Math.round(span(5, 40)), pulses: span(0.3, 0.8), critters: Math.round(span(10, 35)), eyes: Math.round(span(3, 11)) });
    if (th === 'sea') o.light = 'water'; if (th === 'space') o.light = 'space';
    if (th === 'fractal') Object.assign(o, { style: 'solid', light: 'studio', fractal: true, fshape: any(['temple', 'coral', 'crystal']), fmorph: span(0.2, 0.8), fhue: Math.random(), fog: 0.25 });
    pic.cur = null; enter(o); saySoon(o.style === 'ink' ? 'Pen and ink' : MATS[o.metals]);
  };
  (function () {
    var made = UI.buildBar(viewer, [
      ['worlds', 'worlds', 'Worlds', 'Pick a world by its picture', function () { pic.gallery.open(); }],
      ['fresh', 'machine', 'New machine', 'Build another one like this', function () { pic.fresh(); }],
      ['looks', 'looks', 'More looks', 'The same place in other materials and light', function () { pic.grid.open(true); }],
      ['surprise', 'surprise', 'Surprise me', 'A brand-new world', function () { pic.surprise(); }],
      ['ride', 'ride', 'Ride', 'Travel along with something that moves', function () { audioOn(); if (S.mode === 'ride') setMode('glide'); else goRide(); }],
      ['back', 'view', 'Back on track', 'Stop flying on your own', function () { setMode('glide'); }]
    ]);
    pic.btn = made.btn; made.btn.back.hidden = true;
    pic.gallery = new UI.Gallery({ host: viewer, title: 'Worlds', version: VERSION, current: function () { return pic.cur; }, onPick: function (n) { pic.world(n); },
      groups: function () { return WORLDS.map(function (g) { return [g[0], g[1].map(function (n) { return { key: n, name: worldName(n), file: worldFile(n) }; })]; }); } });
    pic.grid = new UI.MutationGrid({ host: viewer, name: 'More looks', aspect: function () { return cw / ch; }, parent: function () { return lookOf(S); }, bag: [], breed: function () { return newLook(this.bag); },
      apply: function (o) { explicitUntil = performance.now() + 600; kit.setAll(o, { nocommit: true }); kit.commit(); pic.cur = null; }, begin: function () { this.bag = []; }, end: function () {},
      frame: function (tiles) {   // one small picture a frame
        var t = tiles.filter(function (q) { return q.look && !q.ready; })[0]; if (!t) return; var was = S; S = Object.assign({}, was, t.look);
        try { t.cv.getContext('2d').drawImage(still(t.cv.width, t.cv.height), 0, 0); } finally { S = was; } this.ready(t);
      } });
    pic.sync = function () {
      if (!kit) return; var b = pic.btn, m = kit.get('mode'), e = kit.get('escher'), r = kit.get('rube');
      UI.setBtn(b.ride, 'ride', m === 'ride' ? 'Get off' : 'Ride'); b.ride.classList.toggle('on', m === 'ride'); b.ride.hidden = e; b.back.hidden = m !== 'fly' && m !== 'explore';
      UI.setBtn(b.back, 'view', e ? 'Back to the picture' : r ? 'Follow the ball' : 'Back on track'); UI.setBtn(b.fresh, e ? 'next' : 'machine', e ? 'Next picture' : 'New machine'); b.fresh.title = e ? 'The next impossible picture' : r ? 'Build another contraption' : 'Build another one like this';
    };
  })();
  var PB = pic.btn, onPic = 'On the picture';
  var levels = {
    simple: ['top.undo', 'top.export', 'top.sound', 'bar.worlds', 'bar.fresh', 'bar.looks', 'bar.surprise', 'bar.ride', 'bar.back', 'hint'],
    labels: { export: 'Save' },
    save: function () { if (rec) return; var f = Math.min(3, 2560 / Math.max(cw, ch)), w = Math.round(cw * f), h = Math.round(ch * f); still(w, h).toBlob(function (b) {
      if (!b) { kit.toast('Saving did not work'); return; } var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'Pipedream.png'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000); kit.toast('Saved ' + w + ' × ' + h); }, 'image/png'); },
    items: [
      { id: 'bar.worlds', label: 'Worlds', group: onPic, tip: 'Every world as a picture', els: [PB.worlds] },
      { id: 'bar.fresh', label: 'New machine', group: onPic, tip: 'Another one like this', els: [PB.fresh] },
      { id: 'bar.looks', label: 'More looks', group: onPic, tip: 'The same place in eight other materials', els: [PB.looks] },
      { id: 'bar.surprise', label: 'Surprise me', group: onPic, tip: 'A brand-new world', els: [PB.surprise] },
      { id: 'bar.ride', label: 'Ride', group: onPic, tip: 'Travel along with something that moves', els: [PB.ride] },
      { id: 'bar.back', label: 'Back on track', group: onPic, tip: 'Shows once you fly on your own', els: [PB.back] },
      { id: 'hint', label: 'Mouse and touch hint', group: onPic, els: [hint] }
    ],
    note: false,   // every world sets dozens of values: "hidden in use" would always be on
    onChange: function () { if (pending && !kit.itemShown('confirm')) applyPending(); }
  };
  var shelfBtn = document.createElement('button'); shelfBtn.type = 'button'; shelfBtn.hidden = true; document.body.appendChild(shelfBtn);
  if (window.SnickerShelf) window.SnickerShelf.mount({ app: 'Pipedream', button: shelfBtn, getImage: function () { var f = Math.min(2, 2048 / Math.max(cw, ch)); return still(Math.round(cw * f), Math.round(ch * f)); } });

  /* ================= kit ================= */
  var kit = SnickerKit.create({
    app: 'Pipedream', version: VERSION, viewer: viewer, levels: levels,
    about: 'Fly through a generative machine: turned columns, tubes with couplings, coiled cables, teapots, rubber ducks, spinning gears, bells, light bulbs, marble runs and eyes that turn to watch you. Poke something and the reaction runs down its pipes; press Ride to travel on a pulse, a creature or a marble; switch on the Fractal world and explore an endless fractal around it all; or press Rube Goldberg, pull the string and watch an endless contraption set itself off. Press Escher for impossible stairs, an uphill waterfall and other pictures in the spirit of M. C. Escher, then swing round to see how each one is done. Every pipe and wire is plugged in at both ends. Every seed is a new machine. Inspired by art by Shaun Ford, who made the original pen-and-ink drawing. Record videos from Export.',
    credit: 'Inspired by art by Shaun Ford · Created with help from Claude AI',
    keys: [['W A S D / arrows', 'Fly'], ['Space / C', 'Up / down'], ['Shift', 'Faster'], ['G', 'Glide / fly'], ['R', 'Ride along / next ride'], ['X', 'Explore the fractal world'], ['P', 'Contraption: switch on / pull the string / start again'], ['I', 'Escher world: switch on / next picture'], ['M', 'Sound on / off'], ['Enter', 'Apply pending changes']],
    sections: [
      { id: 'machine', title: 'Machine', icon: 'shape', params: [
        { id: 'seed', label: 'Seed', value: 1977, min: 1, max: 99999, int: true, norand: true },
        { id: 'devices', label: 'Devices', value: 80, min: 0, max: 260, int: true },
        { id: 'small', label: 'Small parts', value: 60, min: 0, max: 300, int: true },
        { id: 'eyes', label: 'Eyes', value: 6, min: 0, max: 20, int: true },
        { id: 'columns', label: 'Columns', value: 4, min: 0, max: 8, int: true },
        { id: 'world', label: 'World size', value: 60, min: 25, max: 140, int: true },
        { id: 'quirky', label: 'Quirky objects', value: 0.55, min: 0, max: 1, step: 0.01, wide: true },
        { id: 'theme', label: 'Theme', value: 'mixed', options: [{ value: 'mixed', label: 'Mixed areas' }, { value: 'workshop', label: 'Workshop' }, { value: 'kitchen', label: 'Kitchen' }, { value: 'clock', label: 'Clock tower' }, { value: 'garden', label: 'Greenhouse' }, { value: 'sea', label: 'Underwater' }, { value: 'toys', label: 'Toy box' }, { value: 'space', label: 'Space station' }, { value: 'fractal', label: 'Fractal' }], wide: true },
        { id: 'endless', label: 'Endless world', value: false, norand: true, wide: true },
        { id: 'confirm', label: 'Confirm changes before applying', value: localStorage.getItem(CKEY) !== '0', norand: true, wide: true },
        { id: 'newMachine', label: 'New machine', run: explicit(function (k) { k.set('seed', 1 + Math.floor(Math.random() * 99999)); k.commit(); }) }
      ] },
      { id: 'plumbing', title: 'Plumbing', icon: 'warp', params: [
        { id: 'pipe', label: 'Pipe size', value: 1, min: 0.4, max: 2.2, step: 0.01 },
        { id: 'ribbed', label: 'Ribbed', value: 0.3, min: 0, max: 1, step: 0.01 },
        { id: 'couplings', label: 'Couplings', value: 0.6, min: 0, max: 1, step: 0.01 },
        { id: 'gadgets', label: 'Pipe gadgets', value: 0.45, min: 0, max: 1, step: 0.01, wide: true },
        { id: 'marbles', label: 'Marble runs', value: 3, min: 0, max: 8, int: true, wide: true },
        { id: 'cables', label: 'Cables', value: 60, min: 0, max: 250, int: true },
        { id: 'curl', label: 'Curl', value: 1, min: 0, max: 2.5, step: 0.01 },
        { id: 'hair', label: 'Flowing lines', value: 20, min: 0, max: 80, int: true, wide: true }
      ] },
      { id: 'ink', title: 'Ink & paper', icon: 'color', params: [
        { id: 'paper', label: 'Paper', value: '#d9d5c9' },
        { id: 'ink', label: 'Ink', value: '#1c1a18' },
        { id: 'iris', label: 'Iris', value: '#4e6b3c' },
        { id: 'veins', label: 'Veins', value: '#a5332b' },
        { id: 'outline', label: 'Outline', value: 1.6, min: 0, max: 5, step: 0.01, unit: ' px' },
        { id: 'hatch', label: 'Hatching', value: 1, min: 0, max: 2, step: 0.01 },
        { id: 'fine', label: 'Hatch fineness', value: 1, min: 0.3, max: 3, step: 0.01, wide: true },
        { id: 'fog', label: 'Fog', value: 0.5, min: 0, max: 1, step: 0.01 },
        { id: 'grain', label: 'Paper grain', value: 0.2, min: 0, max: 1, step: 0.01 },
        { id: 'vignette', label: 'Vignette', value: 0.4, min: 0, max: 1, step: 0.01 }
      ] },
      { id: 'material', title: 'Material', icon: 'light', params: [
        { id: 'style', label: 'Look', value: 'solid', options: [{ value: 'ink', label: 'Ink' }, { value: 'solid', label: 'Solid' }, { value: 'mixed', label: 'Solid + ink' }], norand: true, wide: true },
        { id: 'metals', label: 'Materials', value: 'brass', options: PM, wide: true },
        { id: 'backdrop', label: 'Backdrop', value: '#24211e' },
        { id: 'shine', label: 'Shine', value: 1, min: 0, max: 2, step: 0.01 },
        { id: 'bright', label: 'Brightness', value: 1, min: 0.3, max: 2.5, step: 0.01 },
        { id: 'light', label: 'Lighting', value: 'studio', options: [{ value: 'studio', label: 'Studio' }, { value: 'night', label: 'Night' }, { value: 'day', label: 'Day sky' }, { value: 'water', label: 'Underwater' }, { value: 'space', label: 'Space' }], wide: true }
      ] },
      { id: 'fractal', title: 'Fractal', icon: 'sparkle', params: [
        { id: 'fractal', label: 'Fractal world', value: false, norand: true, wide: true },
        { id: 'goExplore', label: 'Explore it', run: explicit(function () { goExplore(); }) },
        { id: 'fshape', label: 'Shape', value: 'temple', options: [{ value: 'temple', label: 'Temple' }, { value: 'coral', label: 'Coral' }, { value: 'crystal', label: 'Crystals' }], wide: true },
        { id: 'fmorph', label: 'Morph', value: 0.5, min: 0, max: 1, step: 0.01, wide: true },
        { id: 'fhue', label: 'Colours', value: 0.62, min: 0, max: 1, step: 0.01 },
        { id: 'fglow', label: 'Glow', value: 0.6, min: 0, max: 1.5, step: 0.01 },
        { id: 'fbreathe', label: 'Breathing', value: 0.5, min: 0, max: 1, step: 0.01 },
        { id: 'fdetail', label: 'Sharpness', value: coarsePtr ? 0.5 : 0.75, min: 0.3, max: 1, step: 0.01, norand: true }
      ] },
      { id: 'rubeSec', title: 'Rube Goldberg', icon: 'curve', params: [
        { id: 'rube', label: 'Rube Goldberg machine', value: false, norand: true, wide: true },
        { id: 'rubeGo', label: 'Pull the string', run: explicit(function () { if (!S.rube) setRube(true); else goRube(); }) },
        { id: 'rubeStop', label: 'Finish', run: explicit(function () { if (!rubeFinish()) say(rube && rube.ending ? 'The finale is on its way' : 'Pull the string first, then finish whenever you like', 4000); }) },
        { id: 'rubeNew', label: 'New contraption', run: explicit(function (k) { k.set('seed', 1 + Math.floor(Math.random() * 99999)); if (!k.get('rube')) k.set('rube', true); k.commit(); }) },
        { id: 'rspeed', label: 'Speed', value: 1, min: 0.25, max: 3, step: 0.01, norand: true },
        { id: 'rgags', label: 'Gadgets', value: 0.45, min: 0, max: 1, step: 0.01 },
        { id: 'rtwist', label: 'Twists & climbs', value: 1, min: 0, max: 1, step: 0.01, wide: true },
        { id: 'rscene', label: 'Onlookers', value: 1, min: 0, max: 2, step: 0.01, wide: true }
      ] },
      { id: 'escherSec', title: 'Escher', icon: 'layers', params: [
        { id: 'escher', label: 'Escher world', value: false, norand: true, wide: true },
        { id: 'escene', label: 'Picture', value: 'stairs', options: ESK.map(function (k) { return { value: k, label: ESN[k] }; }), norand: true, wide: true },
        { id: 'eReveal', label: 'Reveal the trick', run: explicit(function () { if (!S.escher) setEscher(true); else eReveal(); }) },
        { id: 'eNext', label: 'Next picture', run: explicit(function () { if (!S.escher) setEscher(true); else eNext(1); }) },
        { id: 'ewalk', label: 'Walkers', value: 1, min: 0, max: 2, step: 0.01, norand: true },
        { id: 'espeed', label: 'Speed', value: 1, min: 0, max: 3, step: 0.01, norand: true },
        { id: 'etour', label: 'Tour every picture', value: false, norand: true, wide: true },
        { id: 'escale', label: 'Endless scale', value: true, norand: true, wide: true }
      ] },
      { id: 'life', title: 'Life', icon: 'anim', params: [
        { id: 'poke', label: 'Poke objects', value: true, norand: true, wide: true },
        { id: 'chain', label: 'Chain reactions', value: 4, min: 0, max: 10, int: true, wide: true },
        { id: 'pulses', label: 'Glowing pulses', value: 0.45, min: 0, max: 1, step: 0.01, wide: true },
        { id: 'critters', label: 'Creatures', value: 16, min: 0, max: 80, int: true },
        { id: 'steam', label: 'Steam', value: 1, min: 0, max: 3, step: 0.01 },
        { id: 'sparks', label: 'Sparks', value: 1, min: 0, max: 3, step: 0.01 },
        { id: 'sound', label: 'Sound', value: true, norand: true },
        { id: 'volume', label: 'Volume', value: 0.5, min: 0, max: 1, step: 0.01 }
      ] },
      { id: 'flight', title: 'Flight', icon: 'camera', params: [
        { id: 'mode', label: 'Camera', value: 'glide', options: [{ value: 'glide', label: 'Glide' }, { value: 'fly', label: 'Fly' }, { value: 'ride', label: 'Ride' }, { value: 'explore', label: 'Explore' }], norand: true, wide: true },
        { id: 'rideOn', label: 'Ride on', value: 'pulse', options: [{ value: 'pulse', label: 'Pulse' }, { value: 'creature', label: 'Creature' }, { value: 'marble', label: 'Marble' }], norand: true, wide: true },
        { id: 'nextRide', label: 'Next ride', run: explicit(function () { goRide(); }) },
        { id: 'glide', label: 'Glide speed', value: 5, min: 0, max: 30, step: 0.1 },
        { id: 'speed', label: 'Fly speed', value: 12, min: 2, max: 60, step: 0.1 },
        { id: 'fov', label: 'Field of view', value: 70, min: 30, max: 110, int: true, unit: '°', wide: true },
        { id: 'follow', label: 'Eyes follow you', value: true },
        { id: 'motion', label: 'Machine motion', value: 1, min: 0, max: 3, step: 0.01, wide: true },
        { id: 'vlen', label: 'Video length', value: 10, min: 2, max: 120, int: true, unit: ' s', wide: true },
        { id: 'vfps', label: 'Video frame rate', value: '30', options: [{ value: '30', label: '30 fps' }, { value: '60', label: '60 fps' }], norand: true, wide: true },
        { id: 'restart', label: 'Back to start', run: explicit(function (k) { k.set('mode', 'glide'); k.commit(); resetCam(); }) }
      ] }
    ],
    presets: PRESETS,
    actions: {
      random: explicit(function (k) {
        k.randomize(['machine', 'plumbing']);
        k.set('seed', 1 + Math.floor(Math.random() * 99999)); k.commit();
      }),
      shelf: window.SnickerShelf ? function () { shelfBtn.click(); } : null
    },
    export: {
      extra: [
        { label: 'Record video (MP4)', icon: 'render', run: function (o) { startRec('mp4', o); } },
        { label: 'Record video (WebM)', icon: 'render', run: function (o) { startRec('webm', o); } }
      ],
      maxSize: Math.min(8192, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), gl.getParameter(gl.MAX_TEXTURE_SIZE)),
      render: function (w, h, mime, q) { return new Promise(function (res) { still(w, h).toBlob(res, mime, q); }); }
    },
    onChange: function (id, v) {
      if (id === 'confirm') { localStorage.setItem(CKEY, v ? '1' : '0'); if (!v) applyPending(); return; }
      if (id === 'rube') { cam.vel = [0, 0, 0]; cam.yawOff = cam.pitchOff = 0; if (v) setTimeout(function () { if (kit.get('escher')) setEscher(false); setMode('glide'); say(coarse ? 'Pull the string down, or push the ball \u00b7 drag to look round \u00b7 pinch to zoom' : 'Pull the string down, or push the ball \u00b7 drag to look round \u00b7 scroll to zoom \u00b7 R ride behind the ball', 9000); }, 0); needGen = true; showRubeBtn(); return; }
      if (id === 'escher') { cam.vel = [0, 0, 0]; cam.yawOff = cam.pitchOff = 0; if (v) setTimeout(function () { if (kit.get('rube')) { kit.set('rube', false); kit.commit(); } setMode('glide'); say(coarse ? 'Drag to look round it \u00b7 let go and it falls back into place \u00b7 pinch to zoom' : 'Drag to look round it \u00b7 let go and it falls back into place \u00b7 scroll to zoom \u00b7 I next picture', 9000); }, 0); needGen = true; showEschBtn(); return; }
      if (id === 'style' && S.escher) needGen = true;   // ink gets its own darks
      if (id === 'escene' || id === 'ewalk') { if (S.escher) needGen = true; return; }
      if (id === 'mode' && S.escher && (v === 'ride' || v === 'explore')) setTimeout(function () { if (kit.get('escher') && kit.get('mode') === v) setEscher(false); }, 0);
      if (id === 'mode') { cam.vel = [0, 0, 0]; ride = null; scout.dir = scout.look = scout.yaw = null; if (v !== 'fly') { cam.yawOff = cam.pitchOff = 0; } showRide(); return; }
      if (id === 'rideOn') { ride = null; return; }
      if (id === 'fractal') { if (!v) setTimeout(function () { if (!kit.get('fractal') && kit.get('mode') === 'explore') setMode('glide'); }, 0); return; }
      if (id === 'theme') setTimeout(function () { themeLight(v); }, 0);
      if (id === 'sound') { localStorage.setItem(SKEY, v ? '1' : '0'); showSound(); if (v) audioOn(); return; }
      if (!GEO[id] || (S.escher ? id !== 'seed' : S.rube && !RGEO[id])) return;
      var now = performance.now();
      if (S.confirm && kit.itemShown('confirm') && now > explicitUntil && now - fieldTouch < 3000) { pending = true; applyBtn.hidden = false; }
      else { pending = false; applyBtn.hidden = true; needGen = true; }
    }
  });
  FRESH = Object.assign({}, kit.values); PM.forEach(function (o) { MATS[o.value] = o.label; });
  // the sea and space themes bring their own lighting, and put it back when you leave them
  var lastTheme = 'mixed';
  function themeLight(v) {
    if (kit.get('theme') !== v) return;
    var was = lastTheme; lastTheme = v;   // the fractal theme switches its world on, and off again afterwards
    if (v !== was && (v === 'fractal' || was === 'fractal') && kit.get('fractal') !== (v === 'fractal')) { kit.set('fractal', v === 'fractal'); kit.commit(); }
    var own = { sea: 'water', space: 'space' }[v], now = kit.get('light');
    if (own ? now !== own : now === 'water' || now === 'space') { kit.set('light', own || 'studio'); kit.commit(); }
  }
  // a speaker in the top bar for sound on / off, remembered between visits
  var SKEY = 'Pipedream.sound', soundBtn = document.createElement('button');
  soundBtn.type = 'button'; soundBtn.className = 'pd-sound';
  soundBtn.addEventListener('click', function () { setSound(!kit.get('sound')); });
  function showSound() { var on = kit.get('sound');
    soundBtn.innerHTML = on ? '\uD83D\uDD0A<span> Sound on</span>' : '\uD83D\uDD07<span> Sound off</span>';
    soundBtn.setAttribute('aria-label', on ? 'Sound on' : 'Sound off');
    soundBtn.title = (on ? 'Turn the sound off' : 'Turn the sound on') + ' (M)';
    soundBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }
  function setSound(on) { kit.set('sound', on); kit.commit(); showSound(); }
  if (localStorage.getItem(SKEY) === '0') { kit.set('sound', false); kit.commit(); }
  showSound();
  // Ride / Get off in the top bar
  var rideBtn = document.createElement('button'); rideBtn.type = 'button'; rideBtn.className = 'pd-sound';
  rideBtn.addEventListener('click', function () { if (S.mode === 'ride') setMode('glide'); else goRide(); });
  function showRide() { var on = kit.get('mode') === 'ride'; pic.sync();
    rideBtn.innerHTML = '\uD83D\uDC1E<span> ' + (on ? 'Get off' : 'Ride') + '</span>'; rideBtn.setAttribute('aria-label', on ? 'Get off' : 'Ride');
    rideBtn.title = on ? 'Stop riding and go back to gliding (G)' : 'Ride through the machine on a pulse, a creature or a marble (R)';
  }
  showRide();
  var rubeBtn = document.createElement('button'); rubeBtn.type = 'button'; rubeBtn.className = 'pd-sound';
  rubeBtn.addEventListener('click', function () { audioOn(); setRube(!kit.get('rube')); });
  function showRubeBtn() { var on = kit.get('rube'); pic.sync();
    rubeBtn.innerHTML = '\uD83C\uDFB3<span> ' + (on ? 'Back to the machine' : 'Rube Goldberg') + '</span>';
    rubeBtn.setAttribute('aria-label', on ? 'Back to the machine' : 'Rube Goldberg machine');
    rubeBtn.title = on ? 'Leave the contraption and go back to the machine' : 'Pull a string and set off an endless Rube Goldberg machine (P)';
  }
  showRubeBtn();
  var eschBtn = document.createElement('button'); eschBtn.type = 'button'; eschBtn.className = 'pd-sound';
  eschBtn.addEventListener('click', function () { audioOn(); setEscher(!kit.get('escher')); });
  function showEschBtn() { var on = kit.get('escher'); pic.sync();
    eschBtn.innerHTML = '\uD83C\uDF00<span> ' + (on ? 'Back to the machine' : 'Escher') + '</span>'; eschBtn.setAttribute('aria-label', on ? 'Back to the machine' : 'Escher world');
    eschBtn.title = on ? 'Leave the Escher world and go back to the machine' : 'Impossible stairs, uphill water and other things that cannot be (I)';
  }
  showEschBtn();
  kit.addTop(applyBtn); kit.addTop(stopBtn); kit.addTop(rubeBtn); kit.addTop(eschBtn); kit.addTop(rideBtn); kit.addTop(soundBtn);
  [['top.rube', 'Rube Goldberg', rubeBtn], ['top.escher', 'Escher', eschBtn], ['top.ride', 'Ride', rideBtn], ['top.sound', 'Sound on or off', soundBtn]].forEach(function (q) { levels.items.push({ id: q[0], label: q[1], group: 'Top bar', els: [q[2]] }); });
  kit.setLevel(kit.level);
  S = kit.values;
  window.pipedream = { spot: function (s) { cam.s = s; updateGlide(0); visCells = visibleCells(); }, kit: kit, pic: pic, still: still, worlds: WORLDS, worldFile: worldFile, get S() { return S; }, get busy() { return needGen; }, version: VERSION, cam: cam, stats: {}, poke: function (x, y) { return poke(x, y); }, pull: function () { return goRube(); } };
  resize();
  requestAnimationFrame(tick);
})();
