/*!
 * Pipedream v2.8.0 — fly through a generative pen-and-ink machine in 3D
 * (tubes, cables, turned parts, starbursts and eyes that watch you). WebGL1, no dependencies.
 * Inspired by art by Shaun Ford, who made the original drawing.
 * MIT License — Copyright (c) 2026 Brad Stefanov (snicker02)
 */
(function () {
  'use strict';
  var VERSION = '2.8.0';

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
    var t = 1 / Math.tan(fovy / 2), m = new Float32Array(16);
    m[0] = t / asp; m[5] = t; m[10] = (f + n) / (n - f); m[11] = -1; m[14] = 2 * f * n / (n - f);
    return m;
  }
  function lookAt(e, c, up) {
    var z = vnorm(vsub(e, c)), x = vnorm(vcross(up, z)), y = vcross(z, x), m = new Float32Array(16);
    m[0] = x[0]; m[4] = x[1]; m[8] = x[2]; m[12] = -vdot(x, e);
    m[1] = y[0]; m[5] = y[1]; m[9] = y[2]; m[13] = -vdot(y, e);
    m[2] = z[0]; m[6] = z[1]; m[10] = z[2]; m[14] = -vdot(z, e);
    m[15] = 1; return m;
  }
  function mmul(a, b) {
    var o = new Float32Array(16);
    for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) {
      var s = 0; for (var k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s;
    }
    return o;
  }
  var IDENT = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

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
    'varying vec3 vN; varying vec3 vW; varying vec2 vUV; varying float vM; varying vec3 vO; varying vec4 vMatA; varying vec4 vMatB;',
    'void main(){',
    '  vec4 w = uModel * vec4(aP, 1.0);',
    '  vec3 n = normalize((uModel * vec4(aN, 0.0)).xyz);',
    '  w.xyz += n * uOut * length(uCam - w.xyz);',
    '  float slot = floor((aM + 0.5) / 4.0); int si = int(slot);',
    '  vMatA = uMatA[si]; vMatB = uMatB[si];',
    '  vW = w.xyz; vN = n; vO = aN; vUV = aUV; vM = aM - slot * 4.0;',
    '  gl_Position = uVP * w;',
    '}'].join('\n');
  var COMMON = [
    '#extension GL_OES_standard_derivatives : enable',
    'precision highp float;',
    'uniform vec3 uPaper; uniform vec3 uInk; uniform vec3 uL; uniform vec3 uCam;',
    'uniform float uHatch; uniform float uTone; uniform float uFogN; uniform float uFogF;',
    'uniform vec3 uFogCol; uniform float uSolid; uniform float uShine; uniform float uExpo; uniform float uTime; uniform float uGlass;',
    'uniform vec3 uGlow; uniform float uEnv; uniform vec3 uKeyC; uniform vec3 uAmbC; uniform vec4 uPL[8]; uniform vec3 uPC[8];',
    'varying vec3 vN; varying vec3 vW; varying vec2 vUV; varying float vM; varying vec3 vO; varying vec4 vMatA; varying vec4 vMatB;',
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
    'vec3 solid(vec3 N, vec3 V){',
    '  vec3 base = vMatA.rgb * (vM > 1.5 && vM < 2.5 ? 0.6 : 1.0); float m = vMatA.a, r = vMatB.x, coat = vMatB.y;',
    '  if (vM > 0.5 && vM < 1.5) { base = vec3(0.025); m = 0.0; r = 0.35; }',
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
    '  vec3 col = (diff + pl + (spec * 1.3 + refl) * uShine + cc * uShine) * uExpo;',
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
  function disposeCell(c) { freeMesh(c.world); freeMesh(c.glass); c.movers.forEach(function (m) { freeMesh(m.mesh); }); }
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
  function fogFar() { return W * (0.55 + 2.2 * (1 - (S.endless ? Math.max(S.fog, 0.55) : S.fog))); }
  function manageCells() {
    if (!S.endless) return;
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
  function frameM(X, Y, Z, p) { return new Float32Array([X[0], X[1], X[2], 0, Y[0], Y[1], Y[2], 0, Z[0], Z[1], Z[2], 0, p[0], p[1], p[2], 1]); }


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
  function keepNear() { var far = S.fractal && !frac.failed ? 4 : 1.6, lim = [W * far, H * far * 1.1, W * far]; fractalBump(); for (var i = 0; i < 3; i++) if (i === 1 || !S.endless) cam.pos[i] = clamp(cam.pos[i], -lim[i], lim[i]); }
  function resetCam() { cam.s = 0; cam.yawOff = cam.pitchOff = 0; cam.vel = [0, 0, 0]; updateGlide(0); }
  function nudge(v) { cam.pos = vadd(cam.pos, v); keepNear(); }

  /* ================= materials for the solid look ================= */
  // 8 slots: 0-5 general parts, 6 hoses / cables (rubber-like), 7 blocks and dark hoses. [colour, metallic, roughness, clearcoat]
  var PALETTES = {
    brass: [['#d4a24c', 1, 0.28, 0], ['#c8734a', 1, 0.32, 0], ['#8c6a40', 1, 0.45, 0], ['#b9bcc0', 1, 0.22, 0],
            ['#e6dcc4', 0, 0.35, 0.6], ['#9a4f2c', 1, 0.5, 0], ['#151413', 0, 0.62, 0.15], ['#3a3836', 0.85, 0.55, 0]],
    steel: [['#c9ccd1', 1, 0.12, 0], ['#9ea3a9', 1, 0.3, 0], ['#6e7378', 1, 0.42, 0], ['#e2e4e7', 1, 0.06, 0],
            ['#2b2d30', 0.9, 0.35, 0], ['#b0a690', 1, 0.3, 0], ['#121314', 0, 0.55, 0.2], ['#45484c', 0.8, 0.5, 0]],
    enamel: [['#b8322a', 0, 0.3, 0.9], ['#1f6f73', 0, 0.3, 0.9], ['#e8dfc8', 0, 0.3, 0.9], ['#d9a62e', 0, 0.3, 0.9],
             ['#2a3a5a', 0, 0.3, 0.9], ['#c9cbd0', 1, 0.2, 0], ['#141414', 0, 0.6, 0.2], ['#3c5a3a', 0, 0.35, 0.8]],
    bone: [['#e9e0cc', 0, 0.45, 0.35], ['#d8c7a6', 0, 0.5, 0.3], ['#c9a89a', 0, 0.4, 0.5], ['#8a6b52', 0, 0.55, 0.3],
           ['#f2ece0', 0, 0.35, 0.6], ['#a67c5b', 0.6, 0.4, 0], ['#3b2a24', 0, 0.5, 0.4], ['#5a4638', 0, 0.6, 0.2]]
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
    gl.uniform3fv(u.uCam, cam.pos); gl.uniform3fv(u.uL, v.L); gl.uniform3fv(u.uBox, fractalBox()); gl.uniform1f(u.uEnd, S.endless ? 1 : 0); gl.uniform1f(u.uM, fractalMorph()); gl.uniform1f(u.uHue, S.fhue);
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
    var bx = fractalBox(), b = [0, 1, 2].map(function (i) { return bx[i] - Math.abs(p[i]); }), cav = S.endless ? b[1] : Math.min(b[0], b[1], b[2]), m = fractalMorph(), d, i, s = 1, q, t;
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
    if (!S.fractal || frac.failed) { updateGlide(dt); return; }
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
    if (!S.fractal || frac.failed) return;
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
  function lightMode() { return S.style === 'ink' ? 'studio' : S.fractal && !frac.failed && S.light === 'studio' ? 'fractal' : (LIGHTMODES[S.light] ? S.light : 'studio'); }
  // the eight glowing things nearest the camera (bulbs, gauges, pulses) become point lights
  function pickLights(LM) {
    var c = [];
    visCells.forEach(function (cell) {
      cell.lights.forEach(function (l) { c.push([vdist(l.p, cam.pos) / l.r, l.p, l.r, l.c]); });
      cell.flows.forEach(function (f) { var r = 5 + f.path.r * 9; (f.ps || []).forEach(function (q) { c.push([vdist(q.p, cam.pos) / r, q.p, r, f.col]); }); });
    });
    waves.forEach(function (w) { c.push([vdist(w.q.p, cam.pos) / 30, w.q.p, 14, [1.6, 1.2, 0.5]]); });
    c.sort(function (a, b) { return a[0] - b[0]; });
    var pl = new Float32Array(32), pc = new Float32Array(24);
    for (var i = 0; i < 8; i++) {
      var q = c[i];
      if (!q) { pl[i * 4] = 1e5; pl[i * 4 + 3] = 1e-3; continue; }
      pl.set([q[1][0], q[1][1], q[1][2], q[2]], i * 4); pc.set(vmul(q[3], LM.pl), i * 3);
    }
    return { pl: pl, pc: pc };
  }
  function drawScene(w, h, pxScale) {
    var fov = S.fov * Math.PI / 180, fd = camDir();
    var vp = mmul(perspective(fov, w / h, 0.05, W * 8), lookAt(cam.pos, vadd(cam.pos, fd), [0, 1, 0]));
    var paper = hex(S.paper), ink = hex(S.ink);
    var rt = vnorm(vcross(fd, [0, 1, 0])), upv = vcross(rt, fd);
    var solidOn = S.style !== 'ink', mode = lightMode(), LM = LIGHTMODES[mode];
    var back = !solidOn ? paper : mode === 'night' ? vadd(vmul(hex(S.backdrop), 0.22), [0.015, 0.022, 0.05]) : mode === 'day' ? [0.82, 0.88, 0.9] : mode === 'water' ? [0.02, 0.2, 0.26] : mode === 'space' ? [0.012, 0.014, 0.032] : mode === 'fractal' ? [0, 0.12, 0.25].map(function (o) { return 0.04 + 0.08 * (0.5 + 0.5 * Math.cos(6.2832 * (S.fhue + 0.5 + o))); }) : hex(S.backdrop);
    // ink: the light rides with the camera like an illustrator's; solid: one fixed sun so the machine stays put while you fly
    var LIGHT = !solidOn ? vnorm(vadd(vadd(vmul(rt, -0.5), vmul(upv, 0.75)), vmul(fd, -0.45)))
      : mode === 'day' ? SUN : vnorm(vmad(vnorm([-0.45, 0.8, 0.4]), vmad(vmul(rt, -0.5), fd, -0.6), 0.35));
    var pal = (PALETTES[S.metals] || PALETTES.brass).concat(EXTRA), matA = [], matB = [];
    pal.forEach(function (q) { var c = hex(q[0]); matA.push(c[0], c[1], c[2], q[1]); matB.push(q[2], q[3], 0, 0); });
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
    if (S.fractal && !frac.failed) drawFractal(w, h, { fd: fd, rt: rt, up: upv, fov: fov, fogN: fogFar() * 0.35, fogF: fogFar() * 1.25, L: LIGHT, LM: LM, back: back, ink: ink, paper: paper, solid: solidOn, pl: pickLights(LM), live: w === cv.width && h === cv.height && !rec });
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    var fogF = fogFar(), fogN = fogF * 0.12, L8 = pickLights(LM), glow = vmul(WARM, LM.glow);
    function common(P, out) {
      gl.useProgram(P.p); var u = P.u;
      gl.uniformMatrix4fv(u.uVP, false, vp); gl.uniformMatrix4fv(u.uModel, false, IDENT);
      gl.uniform3fv(u.uCam, cam.pos); gl.uniform1f(u.uOut, out);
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
    function eyeModel(e) { return new Float32Array([e.r, 0, 0, 0, 0, e.r, 0, 0, 0, 0, e.r, 0, e.c[0], e.c[1], e.c[2], 1]); }
    function draw(c) { bindMesh(c); gl.drawElements(gl.TRIANGLES, c.n, gl.UNSIGNED_SHORT, 0); }
    function drawWorld(P) {
      var um = P.u.uModel;
      visCells.forEach(function (cell) {
        gl.uniformMatrix4fv(um, false, cell.model); cell.world.forEach(draw);
        cell.movers.forEach(function (m) { if (!m.mesh) return; gl.uniformMatrix4fv(um, false, m.mat || IDENT); m.mesh.forEach(draw); });
        cell.crawlers.forEach(function (c) { if (!c.mat) return; gl.uniformMatrix4fv(um, false, c.mat); CRIT[c.kind].forEach(draw); });
        cell.swims.forEach(function (c) { if (!c.mat || vdist(c.pos, cam.pos) > fogF) return; gl.uniformMatrix4fv(um, false, c.mat); CRIT[c.mesh].forEach(draw); });
      });
      MARBLES.forEach(function (sl) {
        var bound = false;
        visCells.forEach(function (cell) { cell.marbles.forEach(function (m) { (m.ps || []).forEach(function (q, k) {
          if (m.col[k] !== sl || vdist(q.p, cam.pos) > fogF) return; if (!bound) { bindMesh(marbleMesh[sl]); bound = true; }
          gl.uniformMatrix4fv(um, false, frameM([m.r, 0, 0], [0, m.r, 0], [0, 0, m.r], q.p)); gl.drawElements(gl.TRIANGLES, marbleMesh[sl].n, gl.UNSIGNED_SHORT, 0);
        }); }); });
      });
      bindMesh(blobMesh);
      visCells.forEach(function (cell) {
        cell.flows.forEach(function (f) {
          if (P.u.uGlow) gl.uniform3fv(P.u.uGlow, vmul(f.col, LM.glow * 1.3));
          var r = f.path.r;
          (f.ps || []).forEach(function (q) {
            var N = perp(q.T), Bn = vcross(q.T, N), a = r * 2.4, b = r * f.big;
            gl.uniformMatrix4fv(um, false, frameM(vmul(q.T, a), vmul(N, b), vmul(Bn, b), q.p));
            gl.drawElements(gl.TRIANGLES, blobMesh.n, gl.UNSIGNED_SHORT, 0);
          });
        });
      });
      waves.forEach(function (c) {   // chain reactions racing along the pipes
        if (P.u.uGlow) gl.uniform3fv(P.u.uGlow, [2.2, 1.7, 0.7]);
        var q = c.q, N = perp(q.T), Bn = vcross(q.T, N), a = Math.max(1.1, c.path.r * 3.4), b = Math.max(0.3, c.path.r * (c.path.cable ? 3 : 1.6));
        gl.uniformMatrix4fv(um, false, frameM(vmul(q.T, a), vmul(N, b), vmul(Bn, b), q.p)); gl.drawElements(gl.TRIANGLES, blobMesh.n, gl.UNSIGNED_SHORT, 0);
      });
      if (P.u.uGlow) gl.uniform3fv(P.u.uGlow, glow);
      gl.uniformMatrix4fv(um, false, IDENT);
    }
    common(PF, 0); drawWorld(PF);
    var allEyes = []; visCells.forEach(function (c) { allEyes = allEyes.concat(c.eyes); });
    if (allEyes.length) {
      common(PE, 0); gl.uniform3fv(PE.u.uIris, hex(S.iris)); gl.uniform3fv(PE.u.uVein, hex(S.veins));
      bindMesh(eyeMesh);
      allEyes.forEach(function (e) {
        gl.uniformMatrix4fv(PE.u.uModel, false, eyeModel(e)); gl.uniform3fv(PE.u.uLook, e.look); gl.uniform1f(PE.u.uR, e.r); gl.uniform1f(PE.u.uSeed, e.seed);
        gl.uniform1f(PE.u.uBlink, e.lid || 0);
        gl.drawElements(gl.TRIANGLES, eyeMesh.n, gl.UNSIGNED_SHORT, 0);
      });
    }
    if (S.outline > 0 && S.style !== 'solid') {   // ink outlines: the inverted hull, pushed out by a fixed number of pixels
      common(PL, S.outline * pxScale * 2 * Math.tan(fov / 2) / h); drawWorld(PL);
      bindMesh(eyeMesh);
      allEyes.forEach(function (e) { gl.uniformMatrix4fv(PL.u.uModel, false, eyeModel(e)); gl.drawElements(gl.TRIANGLES, eyeMesh.n, gl.UNSIGNED_SHORT, 0); });
    }
    if (visCells.some(function (c) { return c.glass.length; })) {   // clear tubes last, over what is inside them
      common(PF, 0); gl.uniform1f(PF.u.uGlass, 1); gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      visCells.forEach(function (c) { gl.uniformMatrix4fv(PF.u.uModel, false, c.model); c.glass.forEach(draw); });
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
      if (kind === 2) particles.push({ k: 2, p: vadd(p, vmul(randDir(), 0.2)), v: vadd(vmul(d, rnd(0.5, 1.4)), vmul(randDir(), 0.4)), t: 0, max: rnd(2.5, 5), sz: rnd(0.12, 0.42) });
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
      if (q.k === 2) { q.v[1] += 2.4 * dt; q.v = vmul(q.v, Math.pow(0.4, dt)); q.p[0] += Math.sin(q.t * 5 + q.max * 9) * dt * 0.5; }
      else if (q.k === 0) { q.v[1] += 1.1 * dt; q.v = vmul(q.v, Math.pow(0.55, dt)); }
      else { q.v[1] -= 12 * dt; q.v = vmul(q.v, Math.pow(0.7, dt)); }
      q.p = vmad(q.p, q.v, dt);
    }
  }
  function drawParticles(vp, h, fov, fogF, solidOn, mode, ink) {
    if (!particles.length) return;
    for (var i = 0; i < particles.length; i++) {
      var q = particles[i], f = q.t / q.max, o = i * 6;
      ptData[o] = q.p[0]; ptData[o + 1] = q.p[1]; ptData[o + 2] = q.p[2];
      if (q.k === 2) { ptData[o + 3] = q.sz * (0.8 + f * 0.5); ptData[o + 4] = Math.min(1, (1 - f) * 8) * 0.7; }
      else if (q.k === 0) { ptData[o + 3] = q.sz * (1 + f * 3.5); ptData[o + 4] = 0.42 * Math.sin(Math.PI * Math.min(1, f * 1.4)) * (1 - f); }
      else { ptData[o + 3] = q.sz * (1 - f * 0.5); ptData[o + 4] = 1 - f; }
      ptData[o + 5] = q.k;
    }
    gl.useProgram(PT.p); var u = PT.u;
    gl.uniformMatrix4fv(u.uVP, false, vp); gl.uniform1f(u.uPx, h / (2 * Math.tan(fov / 2))); gl.uniform3fv(u.uCam, cam.pos); gl.uniform1f(u.uFogF, fogF);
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
    gl.uniformMatrix4fv(u.uVP, false, vp); gl.uniform1f(u.uPx, h / (2 * Math.tan(fov / 2))); gl.uniform3fv(u.uCam, cam.pos); gl.uniform1f(u.uFogF, 1e6);
    gl.uniform3fv(u.uSteam, solidOn ? [1, 0.82, 0.4] : ink);
    gl.bindBuffer(gl.ARRAY_BUFFER, haloBuf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([c[0], c[1], c[2], r * 2.6, (solidOn ? 0.35 : 0.22) + 0.15 * pulse, 0]), gl.DYNAMIC_DRAW);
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
  function audioOn() {
    if (AC) { if (AC.state === 'suspended' && S.sound) AC.resume(); return; }
    if (!S.sound) return;
    try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { AC = null; return; }
    master = AC.createGain(); master.gain.value = 0; master.connect(AC.destination);
    noiseBuf = AC.createBuffer(1, AC.sampleRate * 2, AC.sampleRate);
    var nd = noiseBuf.getChannelData(0); for (var i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    var ns = AC.createBufferSource(); ns.buffer = noiseBuf; ns.loop = true;
    var bp = AC.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 700; bp.Q.value = 1.5;
    whirG = AC.createGain(); whirG.gain.value = 0; ns.connect(bp); bp.connect(whirG); whirG.connect(master); ns.start();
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
    buzz: function (v, t) { tone('sawtooth', 160, 150, 0.4, 0.05 * v, t); }
  };
  function play(n, v) { if (!AC || !S.sound || AC.state !== 'running' || !SFX[n]) return; SFX[n](v == null ? 1 : v, AC.currentTime + 0.01); }
  function prox(d) { return 1 / (1 + (d / 9) * (d / 9)); }
  function updateSound(dt) {
    if (!AC) return;
    var now = AC.currentTime; master.gain.setTargetAtTime(S.sound ? S.volume : 0, now, 0.1);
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
    romanesco: { snd: 'boing', spin: 1 }, ducks: { snd: 'squeak' }, marble: { snd: 'jingle' }, clam: { snd: 'blub' }, coral: { snd: 'blub', steam: 18 }, anchor: { snd: 'clunk' }, jelly: { snd: 'warble' }, sub: { snd: 'blub', steam: 25 },
    blocks: { snd: 'clunk' }, top: { snd: 'whir', spin: 1 }, stacker: { snd: 'boing' }, train: { snd: 'choo', steam: 20 }, teddy: { snd: 'squeak' },
    planet: { snd: 'chime', spin: 1 }, satellite: { snd: 'beep', spin: 1 }, dish: { snd: 'beep', spin: 1 }, astro: { snd: 'beep' },
    _: { snd: 'clunk', sparks: 18 }
  };
  function blink(e) { e.blinkAt = performance.now(); }
  var NAMES = { spindle: 'Turned spindle', star: 'Starburst', box: 'Block', tassel: 'Tassel', valve: 'Tap', cone: 'Cone', eye: 'Eye',
    kettle: 'Teapot', horn: 'Gramophone horn', duck: 'Rubber duck', gear: 'Gear', propeller: 'Propeller', bulb: 'Light bulb', plunger: 'Plunger',
    spring: 'Spring', bell: 'Bell', nose: 'Funny face', hourglass: 'Hourglass', cup: 'Teacup', toaster: 'Toaster', whisk: 'Whisk', pan: 'Frying pan',
    plates: 'Plates', clock: 'Clock', pendulum: 'Pendulum', plant: 'Potted plant', cactus: 'Cactus', flower: 'Flower', can: 'Watering can',
    toadstool: 'Toadstool', bird: 'Bird', bolts: 'Bracket', knob: 'Knob', puffball: 'Puffball', minibulb: 'Little bulb',
    knot: 'Knot', rings: 'Spinning rings', crystals: 'Crystals', helix: 'Double helix', ufo: 'Flying saucer', rocket: 'Rocket', octopus: 'Octopus',
    snail: 'Snail', carousel: 'Merry-go-round', umbrella: 'Umbrella', teeth: 'Chattering teeth', jack: 'Jack-in-the-box', balloon: 'Hot-air balloon', diver: 'Diving helmet',
    sponge: 'Menger sponge', pyramid: 'Sierpinski pyramid', flake: 'Sphereflake', fractree: 'Fractal tree', hilbert: 'Hilbert pipe', koch: 'Koch snowflakes', romanesco: 'Romanesco', ducks: 'Ducks on ducks',
    marble: 'Marble run', clam: 'Giant clam', coral: 'Coral', anchor: 'Anchor', jelly: 'Jellyfish', sub: 'Submarine', blocks: 'Toy blocks', top: 'Humming top', stacker: 'Stacking rings',
    train: 'Toy train', teddy: 'Teddy bear', planet: 'Planet', satellite: 'Satellite', dish: 'Radar dish', astro: 'Astronaut', fish: 'Fish', plane: 'Toy plane', probe: 'Space probe',
    beetle: 'Beetle', ladybug: 'Ladybird', robot: 'Wind-up robot' };
  function hitName(h) { return h.eye ? 'Eye' : h.crawler ? NAMES[h.crawler.kind] : NAMES[h.dev.kind] || 'Machine part'; }
  // what is under a point of the view: the nearest pokeable thing along the ray, or null
  function pickAt(px, py) {
    var t = Math.tan(S.fov * Math.PI / 360), x = px / cw * 2 - 1, y = 1 - py / ch * 2;
    var fd = camDir(), rt = vnorm(vcross(fd, [0, 1, 0])), up = vcross(rt, fd);
    var d = vnorm(vadd(fd, vadd(vmul(rt, x * t * cw / ch), vmul(up, y * t)))), best = null, bt = 90;
    function test(c, r, hit) {
      var oc = vsub(c, cam.pos), b = vdot(oc, d); if (b < 0) return;
      var q = vdot(oc, oc) - b * b; if (q > r * r) return;
      var th = b - Math.sqrt(r * r - q); if (th < bt) { bt = th; best = hit; }
    }
    visCells.forEach(function (cell) {
      var rid = ride && S.mode === 'ride' ? ride.o : null;
      cell.devs.forEach(function (dv) { test(dv.c, dv.r, { dev: dv, cell: cell }); });
      cell.eyes.forEach(function (e) { test(e.c, e.r * 1.1, { eye: e, cell: cell }); });
      cell.crawlers.concat(cell.swims).forEach(function (c) { if (c.pos && c !== rid) test(c.pos, 1.2, { crawler: c }); });
    });
    return best;
  }
  function poke(px, py) {
    if (!S.poke) return false;
    var best = pickAt(px, py);
    if (!best) return false;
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
        var tgt = S.follow ? vnorm(vsub(cam.pos, e.c)) : vnorm(vmad(e.rest, [Math.sin(now / 1700 + e.seed), 0, Math.cos(now / 2300 + e.seed)], 0.4));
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
    var x = ax[0], y = ax[1], z = ax[2], co = Math.cos(a), s = Math.sin(a), t = 1 - co, m = new Float32Array(16);
    m[0] = t * x * x + co; m[1] = t * x * y + s * z; m[2] = t * x * z - s * y;
    m[4] = t * x * y - s * z; m[5] = t * y * y + co; m[6] = t * y * z + s * x;
    m[8] = t * x * z + s * y; m[9] = t * y * z - s * x; m[10] = t * z * z + co;
    m[12] = c[0] - (m[0] * c[0] + m[4] * c[1] + m[8] * c[2]);
    m[13] = c[1] - (m[1] * c[0] + m[5] * c[1] + m[9] * c[2]);
    m[14] = c[2] - (m[2] * c[0] + m[6] * c[1] + m[10] * c[2]); m[15] = 1;
    return m;
  }
  function shift(v) { var m = new Float32Array(IDENT); m[12] = v[0]; m[13] = v[1]; m[14] = v[2]; return m; }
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
    if (!mv) return new Float32Array(IDENT);
    var r = m.spinA && m.c ? rotAbout(m.c, m.axis, m.spinA) : new Float32Array(IDENT);
    r[12] += mv[0]; r[13] += mv[1]; r[14] += mv[2]; return r;
  }
  function updateMachine(dt) {
    var mo = S.motion, up = [0, 1, 0];
    visCells.forEach(function (cell) {
      var off = cell.off;
      cell.movers.forEach(function (m) {
        m.boost *= Math.pow(0.3, dt); m.t += dt * mo * (1 + 5 * m.boost);
        m.spinA += m.spinV * dt; m.spinV *= Math.pow(0.15, dt);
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

  function tick(t) {
    requestAnimationFrame(tick);
    var dt = Math.min(0.1, Math.max(0, (t - last) / 1000)); last = t;
    if (needGen) {
      needGen = false;
      var t0 = performance.now(); cells.forEach(disposeCell); cells = []; particles = []; waves = []; ride = null;
      if (S.mode !== 'fly') cam.s = 0;
      W = S.world; H = W * 0.6;
      var start = S.endless ? (S.mode === 'fly' ? camCell() : [0, 0]) : [0, 0];
      cells.push(makeCell(start[0], start[1])); lastBuild = performance.now();
      window.pipedream.stats = { ms: Math.round(performance.now() - t0), tris: cells[0].tris, chunks: cells[0].world.length, eyes: cells[0].eyes.length,
        movers: cells[0].movers.length, devices: cells[0].devs.length, pulses: cells[0].flows.length, critters: cells[0].crawlers.length };
      if (S.mode !== 'fly') resetCam(); else keepNear();
    }
    if (S.mode === 'fly') updateFly(dt); else if (S.mode === 'explore') updateExplore(dt); else if (S.mode !== 'ride') updateGlide(dt);
    manageCells();
    visCells = visibleCells();
    window.pipedream.stats.cells = cells.length; window.pipedream.stats.visible = visCells.length;
    updateEyes(dt);
    animT += dt * S.motion; updateMachine(dt); if (S.mode === 'ride') updateRide(dt); updateWaves(dt); updateParticles(dt); updateSound(dt); updateHover();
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
  function goRide() { sayRide(); if (S.mode === 'ride') hopOn(); else setMode('ride'); }   // R: climb aboard, then hop to the next one
  function sayRide() { say(coarse ? 'Riding · drag to look around · double-tap to get off' : 'Riding · drag to look around · R for the next ride · G to get off, or just fly away', 5000); }
  function goExplore() {   // X: let the camera wander through the fractal
    if (S.mode === 'explore') { setMode('glide'); return; }
    if (!kit.get('fractal')) { kit.set('fractal', true); kit.commit(); }
    setMode('explore'); say(coarse ? 'Exploring · drag to look around · double-tap to stop' : 'Exploring · drag to look around · X or G to stop, or just fly away', 5000);
  }
  function setMode(m) { if (S.mode === m) return; explicitUntil = performance.now() + 400; kit.set('mode', m); kit.commit(); }
  var MOVE = { w: 1, a: 1, s: 1, d: 1, arrowup: 1, arrowdown: 1, arrowleft: 1, arrowright: 1, ' ': 1, c: 1, pageup: 1, pagedown: 1 };
  document.addEventListener('keydown', function (e) {
    if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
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
    tip.textContent = hitName(h) + ' \u2014 click to poke';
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
    if (ptrs.size === 1) {
      var now = performance.now();
      down = { t: now, x: p[0], y: p[1], moved: 0 };
      if (!lastTap.hit && now - lastTap.t < 320 && Math.hypot(p[0] - lastTap.x, p[1] - lastTap.y) < 30) { lastTap.t = 0; down = null; setMode(S.mode === 'glide' ? 'fly' : 'glide'); }
      else lastTap = { t: now, x: p[0], y: p[1] };
    } else down = null;
    startGesture();
  });
  cv.addEventListener('pointermove', function (e) {
    if (!ptrs.has(e.pointerId) || !gest) return;
    var p = local(e); ptrs.set(e.pointerId, p);
    var list = Array.from(ptrs.values());
    if (gest.n === 1) { if (down) down.moved += Math.hypot(p[0] - gest.p[0], p[1] - gest.p[1]); look(p[0] - gest.p[0], p[1] - gest.p[1]); gest.p = p; }
    else if (list.length >= 2) {
      var a = list[0], b = list[1], d = Math.hypot(a[0] - b[0], a[1] - b[1]), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      var unit = S.speed / 12 * 0.06;
      setMode('fly');
      var f = camDir(), r = [Math.cos(cam.yaw), 0, Math.sin(cam.yaw)];
      nudge(vmul(f, (d - gest.d) * unit * 1.6));                                                   // pinch: fly forward / back
      nudge(vmad(vmul(r, -(m[0] - gest.m[0]) * unit), [0, 1, 0], (m[1] - gest.m[1]) * unit));      // two-finger drag: slide
      gest.d = d; gest.m = m;
    }
  });
  function up(e) {
    if (!ptrs.has(e.pointerId)) return; ptrs.delete(e.pointerId);
    if (e.type === 'pointerup' && down && !ptrs.size && down.moved < 7 && performance.now() - down.t < 400) lastTap.hit = poke(down.x, down.y);
    down = null; startGesture();
  }
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', function (e) { e.preventDefault(); setMode('fly'); nudge(vmul(camDir(), -e.deltaY * 0.02 * S.speed / 12)); }, { passive: false });

  var coarse = coarsePtr;
  hint.textContent = coarse ? 'drag to look · tap things to poke them · pinch to fly · double-tap: glide / fly'
    : 'drag to look · click things to poke them · WASD / arrows fly · Space / C up, down · G glide · R ride';
  setTimeout(function () { hint.classList.add('on'); }, 600); setTimeout(function () { hint.classList.remove('on'); }, 6500);

  /* ================= confirm changes before applying ================= */
  var GEO = { seed: 1, devices: 1, eyes: 1, columns: 1, world: 1, quirky: 1, theme: 1, endless: 1, pulses: 1, critters: 1, marbles: 1, small: 1, gadgets: 1, pipe: 1, ribbed: 1, couplings: 1, cables: 1, curl: 1, hair: 1 };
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

  /* ================= kit ================= */
  var kit = SnickerKit.create({
    app: 'Pipedream', version: VERSION, viewer: viewer,
    about: 'Fly through a generative machine: turned columns, tubes with couplings, coiled cables, teapots, rubber ducks, spinning gears, bells, light bulbs, marble runs and eyes that turn to watch you. Poke something and the reaction runs down its pipes; press Ride to travel on a pulse, a creature or a marble; switch on the Fractal world and explore an endless fractal around it all. Every pipe and wire is plugged in at both ends. Every seed is a new machine. Inspired by art by Shaun Ford, who made the original pen-and-ink drawing. Record videos from Export.',
    credit: 'Inspired by art by Shaun Ford · Created with help from Claude AI',
    keys: [['W A S D / arrows', 'Fly'], ['Space / C', 'Up / down'], ['Shift', 'Faster'], ['G', 'Glide / fly'], ['R', 'Ride along / next ride'], ['X', 'Explore the fractal world'], ['M', 'Sound on / off'], ['Enter', 'Apply pending changes']],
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
        { id: 'metals', label: 'Materials', value: 'brass', options: [{ value: 'brass', label: 'Brass & copper' }, { value: 'steel', label: 'Steel & chrome' }, { value: 'enamel', label: 'Painted enamel' }, { value: 'bone', label: 'Ivory & bone' }], wide: true },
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
    presets: [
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
      { name: 'Fractal temple', run: explicit(function (k) { k.setAll({ style: 'solid', light: 'studio', theme: 'fractal', metals: 'brass', quirky: 0.7, fractal: true, mode: 'explore', glide: 8, fshape: 'temple', fmorph: 0.5, fhue: 0.62, fglow: 0.6, fog: 0.25, grain: 0.1, vignette: 0.35 }); }) },
      { name: 'Fractal reef', run: explicit(function (k) { k.setAll({ style: 'solid', light: 'studio', theme: 'fractal', metals: 'bone', quirky: 0.7, fractal: true, mode: 'explore', glide: 8, fshape: 'coral', fmorph: 0.4, fhue: 0.95, fglow: 0.7, fog: 0.25, grain: 0.1, vignette: 0.35 }); }) },
      { name: 'Fractal crystals', run: explicit(function (k) { k.setAll({ style: 'solid', light: 'studio', theme: 'fractal', metals: 'steel', quirky: 0.7, fractal: true, mode: 'explore', glide: 8, fshape: 'crystal', fmorph: 0.3, fhue: 0.3, fglow: 0.8, fog: 0.25, grain: 0.1, vignette: 0.35 }); }) },
      { name: 'Endless journey', run: explicit(function (k) { k.setAll({ endless: true, theme: 'mixed', mode: 'glide', glide: 8 }); }) },
      { name: 'Dense machine', run: explicit(function (k) { k.setAll({ devices: 170, small: 160, cables: 140, hair: 40, columns: 6, couplings: 0.8, gadgets: 0.7, world: 60 }); }) },
      { name: 'Sparse', run: explicit(function (k) { k.setAll({ devices: 18, small: 10, cables: 12, hair: 5, eyes: 3, columns: 1, gadgets: 0.2 }); }) }
    ],
    actions: {
      random: explicit(function (k) {
        k.randomize(['machine', 'plumbing']);
        k.set('seed', 1 + Math.floor(Math.random() * 99999)); k.commit();
      })
    },
    export: {
      extra: [
        { label: 'Record video (MP4)', icon: 'render', run: function (o) { startRec('mp4', o); } },
        { label: 'Record video (WebM)', icon: 'render', run: function (o) { startRec('webm', o); } }
      ],
      maxSize: Math.min(8192, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), gl.getParameter(gl.MAX_TEXTURE_SIZE)),
      render: function (w, h, mime, q) {
        return new Promise(function (res) {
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
          x.putImageData(img, 0, 0); c.toBlob(res, mime, q);
        });
      }
    },
    onChange: function (id, v) {
      if (id === 'confirm') { localStorage.setItem(CKEY, v ? '1' : '0'); if (!v) applyPending(); return; }
      if (id === 'mode') { cam.vel = [0, 0, 0]; ride = null; scout.dir = scout.look = scout.yaw = null; if (v !== 'fly') { cam.yawOff = cam.pitchOff = 0; } showRide(); return; }
      if (id === 'rideOn') { ride = null; return; }
      if (id === 'fractal') { if (!v) setTimeout(function () { if (!kit.get('fractal') && kit.get('mode') === 'explore') setMode('glide'); }, 0); return; }
      if (id === 'theme') setTimeout(function () { themeLight(v); }, 0);
      if (id === 'sound') { localStorage.setItem(SKEY, v ? '1' : '0'); showSound(); if (v) audioOn(); return; }
      if (!GEO[id]) return;
      var now = performance.now();
      if (S.confirm && now > explicitUntil && now - fieldTouch < 3000) { pending = true; applyBtn.hidden = false; }
      else { pending = false; applyBtn.hidden = true; needGen = true; }
    }
  });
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
  function showRide() { var on = kit.get('mode') === 'ride';
    rideBtn.textContent = on ? '\uD83D\uDC1E Get off' : '\uD83D\uDC1E Ride';
    rideBtn.title = on ? 'Stop riding and go back to gliding (G)' : 'Ride through the machine on a pulse, a creature or a marble (R)';
  }
  showRide();
  kit.addTop(applyBtn); kit.addTop(stopBtn); kit.addTop(rideBtn); kit.addTop(soundBtn);
  S = kit.values;
  window.pipedream = { kit: kit, version: VERSION, cam: cam, stats: {}, poke: function (x, y) { return poke(x, y); } };
  resize();
  requestAnimationFrame(tick);
})();
