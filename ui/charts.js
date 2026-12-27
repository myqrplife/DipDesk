"use strict";
// Maths on reflections, number formats, and the canvas charts. The charts draw
// into any canvas context, so the screen and the report use the same code.

const HIGH = 9999;
const rr = (g, z0) => {                       // 50 ohm reading, seen from another reference
  if (z0 === 50) return g;
  const [r, x] = zOf(g);
  const nr = r - z0, mr = r + z0, d = mr * mr + x * x;
  return [(nr * mr + x * x) / d, (x * mr - nr * x) / d];
};
const mag = (g) => Math.hypot(g[0], g[1]);
const swrOf = (g, z0) => { const m = mag(rr(g, z0)); return m <= 0.99 ? (1 + m) / (1 - m) : HIGH; };
function zOf(g) {
  const dr = 1 - g[0], d = Math.max(dr * dr + g[1] * g[1], 1e-9);
  return [50 * ((1 + g[0]) * dr - g[1] * g[1]) / d, 50 * (2 * g[1]) / d];
}
// The frequency inside lo..hi where the reading is closest to a pure resistance.
// The reactance is zero exactly where the reflection crosses the real axis, which
// is smooth even where the reactance itself is huge. Of several crossings, the one
// with the lowest SWR counts.
function resonance(s, lo, hi, z0) {
  const n = s.s11.length; let best = null, near = null, all = true;
  for (let i = 0; i < n; i++) {
    const f = freqOf(s, i), g = s.s11[i];
    if (f >= lo && f <= hi) {
      const z = zOf(g), x = Math.abs(z[1]);
      if (x >= 0.5) all = false;
      if (!near || x < Math.abs(near.x)) near = { f, g, x: z[1], pure: x < 0.5 };
    }
    if (i + 1 < n) {
      const q = s.s11[i + 1]; if (g[1] * q[1] > 0 || g[1] === q[1]) continue;
      const t = g[1] / (g[1] - q[1]), fx = f + t * (freqOf(s, i + 1) - f); if (fx < lo || fx > hi) continue;
      const gx = [g[0] + t * (q[0] - g[0]), 0], v = mag(rr(gx, z0));
      if (!best || v < best.v) best = { f: fx, g: gx, x: 0, pure: true, v };
    }
  }
  const r = best || near; if (r) { r.all = all; r.swr = swrOf(r.g, z0); } // all: resistive across the band, as a dummy load is
  return r;
}
const rlOf = (g, z0) => -20 * Math.log10(Math.max(mag(rr(g, z0)), 1e-5));
const dbOf = (g) => 20 * Math.log10(Math.max(mag(g), 1e-7));
const freqOf = (s, i) => s.f0 + (s.f1 - s.f0) * i / (s.s11.length - 1);
const indexOf = (s, f) => Math.max(0, Math.min(s.s11.length - 1, Math.round((f - s.f0) / (s.f1 - s.f0) * (s.s11.length - 1))));

const fSwr = (v) => v < 9.995 ? v.toFixed(2) : "HI";
const cap = (v, d) => Math.abs(v) >= 99999 ? (v < 0 ? "−" : "") + "∞" : (v < 0 ? "−" : "") + Math.abs(v).toFixed(d);
function fFreq(hz, d) {
  if (hz >= 1e6) return (hz / 1e6).toFixed(d ?? (hz >= 1e8 ? 2 : 3)) + " MHz";
  if (hz >= 1e3) return (hz / 1e3).toFixed(hz >= 1e5 ? 0 : 1) + " kHz";
  return Math.round(hz) + " Hz";
}
const fZ = ([r, x]) => `${cap(r, 1)} ${x < 0 ? "−" : "+"} j${cap(Math.abs(x), 1)} Ω`;
function fLC(x, f) {                          // series part that would give this reactance
  const w = 2 * Math.PI * f, a = Math.abs(x);
  if (a < 0.5) return ["SERIES L / C", "resonant"];
  if (a > 9e4) return ["SERIES L / C", "–"];
  if (x > 0) { const l = x / w * 1e9; return ["SERIES L", l >= 1000 ? (l / 1000).toFixed(2) + " µH" : l.toFixed(0) + " nH"]; }
  const c = 1e12 / (w * a);
  return ["SERIES C", c >= 1000 ? (c / 1000).toFixed(2) + " nF" : c.toFixed(c < 10 ? 1 : 0) + " pF"];
}
// "14.074", "14074 kHz", "7.1 MHz": a bare number is MHz if it can be, else kHz, else Hz
function parseFreq(t) {
  const m = String(t).trim().replace(",", ".").match(/^([\d.]+)\s*(hz|khz|k|mhz|m|ghz|g)?$/i);
  if (!m || isNaN(+m[1])) return 0;
  const v = +m[1], u = (m[2] || "").toLowerCase();
  if (u) return Math.round(v * ({ h: 1, k: 1e3, m: 1e6, g: 1e9 })[u[0]]);
  return Math.round(v <= 1500 ? v * 1e6 : v <= 1.5e6 ? v * 1e3 : v);
}

const FONT = '"Hyper","Segoe UI",sans-serif';
const PAL = ["bg", "panel", "text", "strong", "muted", "para", "edge", "rule", "accent", "good", "warn", "trace", "fill", "limit", "star", "ck-good", "ck-ok", "ck-bad", "ck-mark"];
function palette(node = document.documentElement) {
  const s = getComputedStyle(node), p = {};
  for (const k of PAL) p[k] = s.getPropertyValue("--" + k).trim();
  return p;
}

function niceStep(span, n) {
  const raw = span / n, p = Math.pow(10, Math.floor(Math.log10(raw)));
  return [1, 2, 2.5, 5, 10].map((k) => k * p).find((s) => s >= raw * 0.999);
}

// Axes shared by every chart against frequency. Returns the x and y mappings.
function frame(c, w, h, p, o) {
  const L = 58, R = 20, B = 34, pw = w - L - R;
  const x = (f) => L + (f - o.f0) / (o.f1 - o.f0) * pw;
  // Several bands on one chart: their names go above it, on a new line where they would collide
  c.font = `14px ${FONT}`;
  const ends = [], bands = [...(o.bands || [])].sort((p, q) => p.lo - q.lo).map((b) => {
    const tw = c.measureText(b.name).width, lx = Math.max(L, Math.min((x(b.lo) + x(b.hi) - tw) / 2, w - R - tw));
    let k = 0; while (ends[k] > lx - 8) k++; ends[k] = lx + tw;
    return { ...b, lx, k };
  });
  const T = bands.length ? 12 + ends.length * 17 : o.legend ? 30 : 18, ph = h - T - B;
  const y = (v) => T + ph - (Math.max(o.lo, Math.min(o.hi, v)) - o.lo) / (o.hi - o.lo) * ph;
  c.fillStyle = p.bg; c.fillRect(0, 0, w, h);
  c.font = `14px ${FONT}`; c.lineWidth = 1;
  if (o.band) {
    const a = Math.max(L, x(o.band.lo)), b = Math.min(w - R, x(o.band.hi));
    if (b > a) {
      c.fillStyle = p.fill; c.fillRect(a, T, b - a, ph);
      c.fillStyle = p.accent; c.globalAlpha = .7;
      if (o.band.lo > o.f0) c.fillRect(a, T, 1, ph);
      if (o.band.hi < o.f1) c.fillRect(b, T, 1, ph);
      c.globalAlpha = 1; c.textAlign = "left"; c.textBaseline = "top";
      // Second shading: the part of the band for the chosen mode, named at its widest piece
      const segs = (o.segs || []).map((s) => ({ ...s, a: Math.max(L, x(s.lo)), b: Math.min(w - R, x(s.hi)) })).filter((s) => s.b > s.a - 1);
      for (const s of segs) { c.globalAlpha = p.shade ? .5 : .26; c.fillStyle = p.shade || p.accent; c.fillRect(s.a, T, Math.max(3, s.b - s.a), ph); c.globalAlpha = 1; }
      if (segs.length) {
        const s = segs.reduce((m, q) => q.b - q.a > m.b - m.a ? q : m), t = o.modeName + (s.spot ? " calling" : ""), tw = c.measureText(t).width;
        c.fillStyle = p.strong; c.textBaseline = "bottom"; c.fillText(t, Math.max(L + (o.legend ? 150 : 0), Math.min(w - R - tw, (s.a + s.b - tw) / 2)), T - 2); c.textBaseline = "top"; // above the graph, clear of the lines
      }
      c.fillStyle = p.accent; c.fillText(o.band.name, a + 6, T + 5);
    }
  }
  c.textAlign = "left"; c.textBaseline = "bottom";
  for (const b of bands) { // at least a sliver each
    const a = x(b.lo), bw = Math.max(3, x(b.hi) - a);
    c.fillStyle = p.shade || p.accent; c.globalAlpha = p.shade ? .4 : .24; c.fillRect(a, T, bw, ph); c.globalAlpha = 1; c.fillStyle = p.accent;
    c.fillText(b.name, b.lx, T - 4 - b.k * 17);
  }
  c.textBaseline = "middle"; c.textAlign = "right";
  for (const t of o.ticks) {
    c.fillStyle = p.rule; c.fillRect(L, Math.round(y(t)), pw, 1);
    c.fillStyle = p.muted; c.fillText(o.fmt(t), L - 8, y(t));
  }
  const st = niceStep(o.f1 - o.f0, Math.max(3, Math.min(10, pw / 95))), dec = Math.max(0, Math.min(6, Math.ceil(-Math.log10(st / 1e6) - 1e-9) + (String(st)[0] === "2" && String(st)[1] === "5" ? 1 : 0)));
  c.textAlign = "center"; c.textBaseline = "top";
  for (let f = Math.ceil(o.f0 / st) * st; f <= o.f1 + 1; f += st) {
    c.fillStyle = p.rule; c.fillRect(Math.round(x(f)), T, 1, ph);
    if (x(f) > L + 8 && x(f) < w - R - 46) { c.fillStyle = p.muted; c.fillText((f / 1e6).toFixed(dec), x(f), T + ph + 9); }
  }
  c.fillStyle = p.muted; c.textAlign = "right"; c.fillText("MHz", w - R, T + ph + 9);
  c.strokeStyle = p.edge; c.strokeRect(L + .5, T + .5, pw, ph);
  return { x, y, L, R, T, B, pw, ph };
}

function legend(c, a, items) {
  c.textAlign = "left"; c.textBaseline = "middle"; let x = a.L;
  for (const [t, color] of items.filter(Boolean)) { c.fillStyle = color; c.fillRect(x, 13, 18, 3); c.fillText(t, x + 25, 15); x += 45 + c.measureText(t).width; }
}

function trace(c, a, n, fx, fy, color, width = 2.5, dash) {
  c.save(); c.beginPath(); c.rect(a.L, a.T, a.pw, a.ph); c.clip();
  c.beginPath(); c.strokeStyle = color; c.lineWidth = width; c.lineJoin = "round"; c.setLineDash(dash || []);
  for (let i = 0; i < n; i++) i ? c.lineTo(fx(i), fy(i)) : c.moveTo(fx(i), fy(i));
  c.stroke(); c.restore();
}

function vline(c, a, x, color, dash, w = 1.5) {
  if (x < a.L || x > a.L + a.pw) return;
  c.save(); c.strokeStyle = color; c.lineWidth = w; c.setLineDash(dash || []); c.beginPath(); c.moveTo(x, a.T); c.lineTo(x, a.T + a.ph); c.stroke(); c.restore();
}

function dot(c, x, y, p) { c.fillStyle = p.bg; c.strokeStyle = p.strong; c.lineWidth = 2.5; c.beginPath(); c.rect(x - 5, y - 5, 10, 10); c.fill(); c.stroke(); }

// s: sweep, o: {kind, z0, band, target, mk (index), ref (saved result), scale}
function drawChart(c, w, h, p, s, o) {
  if (o.kind === "smith") return drawSmith(c, w, h, p, s, o);
  if (o.kind === "choke") return drawChoke(c, w, h, p, o.rows);
  const n = s.s11.length, F = (i) => freqOf(s, i);
  const [v0, v1] = o.view || [s.f0, s.f1], fr = { f0: v0, f1: v1, band: o.band, bands: o.bands, segs: o.segs, modeName: o.modeName };
  let a, val, color = p.trace;
  if (o.kind === "swr") {
    const hi = o.scale || 4;
    a = frame(c, w, h, p, { ...fr, lo: 1, hi, ticks: hi === 2 ? [1, 1.2, 1.4, 1.6, 1.8, 2] : hi === 4 ? [1, 1.5, 2, 2.5, 3, 3.5, 4] : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], fmt: (t) => t % 1 ? t.toFixed(1) : t + (t === hi ? "+" : "") });
    c.save(); c.strokeStyle = p.limit; c.setLineDash([7, 5]); c.lineWidth = 1.5; c.beginPath(); c.moveTo(a.L, a.y(2)); c.lineTo(a.L + a.pw, a.y(2)); c.stroke(); c.restore();
    val = (g) => swrOf(g, o.z0);
  } else if (o.kind === "rl") {
    a = frame(c, w, h, p, { ...fr, lo: -40, hi: 0, ticks: [-40, -30, -20, -10, 0], fmt: (t) => cap(t, 0) });
    val = (g) => -rlOf(g, o.z0);
  } else if (o.kind === "rx") {
    let m = 0;
    const zs = s.s11.map(zOf), sorted = zs.map(([r, x]) => Math.max(Math.abs(r), Math.abs(x))).sort((q, v) => q - v);
    m = Math.min(5000, Math.max(50, sorted[Math.floor(n * .9)] * 1.1));
    const st = niceStep(2 * m, 8), hi = Math.ceil(m / st) * st, ticks = [];
    for (let t = -hi; t <= hi + .1; t += st) ticks.push(Math.round(t));
    a = frame(c, w, h, p, { ...fr, legend: true, lo: -hi, hi, ticks, fmt: (t) => cap(t, 0) });
    c.fillStyle = p.edge; c.fillRect(a.L, Math.round(a.y(0)), a.pw, 1);
    if (o.ref) trace(c, a, o.ref.s11.length, (i) => a.x(freqOf(o.ref, i)), (i) => a.y(zOf(o.ref.s11[i])[0]), p.muted, 2, [5, 4]);
    trace(c, a, n, (i) => a.x(F(i)), (i) => a.y(zs[i][1]), p.good);
    val = (g) => zOf(g)[0];
    legend(c, a, [["R (Ω)", p.trace], ["X (Ω)", p.good]]);
  } else if (o.kind === "loss") {
    // DipStick's scale: 0 dB at the top unless there is gain, and 30, 60 or 90 dB below it
    const g = s.s21.map(dbOf), hi = Math.max(...g), lo = Math.min(...g); let top = 0;
    while (top < 60 && hi > top + 0.5) top += 10;
    const span = lo >= top - 28 ? 30 : lo >= top - 57 ? 60 : 90, st = span === 30 ? 5 : 10, ticks = [];
    for (let t = top - span; t <= top; t += st) ticks.push(t);
    a = frame(c, w, h, p, { ...fr, legend: true, lo: top - span, hi: top, ticks, fmt: (t) => cap(t, 0) });
    if (top - span < -60) { // what the NanoVNA can't tell from nothing
      const y = a.y(-60); c.save(); c.fillStyle = p.muted; c.globalAlpha = .1; c.fillRect(a.L, y, a.pw, a.T + a.ph - y); c.restore();
      c.fillStyle = p.muted; c.font = `13px ${FONT}`; c.textAlign = "right"; c.textBaseline = "top"; c.fillText("too faint to measure", a.L + a.pw - 6, y + 4);
    }
    legend(c, a, [["S21 (dB)", p.trace], o.ref?.s21 && ["Reference", p.muted]]);
    if (o.ref?.s21) trace(c, a, o.ref.s21.length, (i) => a.x(freqOf(o.ref, i)), (i) => a.y(Math.max(top - span, dbOf(o.ref.s21[i]))), p.muted, 2, [5, 4]);
    trace(c, a, n, (i) => a.x(F(i)), (i) => a.y(g[i]), color);
    if (o.mk != null) { vline(c, a, a.x(F(o.mk)), p.strong); dot(c, a.x(F(o.mk)), a.y(g[o.mk]), p); }
    a.pts = (i) => [[a.x(F(i)), a.y(g[i])]];
    return a;
  } else if (o.kind === "s21") {
    const g = s.s21.map(dbOf), top = Math.max(0, Math.ceil(Math.max(...g) / 10) * 10), lo = Math.max(top - 90, Math.min(top - 40, Math.floor(Math.min(...g) / 10) * 10));
    const ticks = []; for (let t = lo; t <= top; t += 10) ticks.push(t);
    a = frame(c, w, h, p, { ...fr, legend: true, lo, hi: top, ticks, fmt: (t) => cap(t, 0) });
    if (o.showS11) trace(c, a, n, (i) => a.x(F(i)), (i) => a.y(-rlOf(s.s11[i], 50)), p.good, 1.5);
    const fl = s.filter;
    if (fl && fl.kind !== "none" && fl.kind !== "flat") for (const f of [fl.loF, fl.hiF]) if (f) vline(c, a, a.x(f), p.accent, [4, 4]);
    legend(c, a, [["S21 gain (dB)", p.trace], o.showS11 && ["S11 (dB)", p.good], o.ref?.s21 && ["Reference", p.muted]]);
    if (o.ref?.s21) trace(c, a, o.ref.s21.length, (i) => a.x(freqOf(o.ref, i)), (i) => a.y(Math.max(lo, dbOf(o.ref.s21[i]))), p.muted, 2, [5, 4]);
    trace(c, a, n, (i) => a.x(F(i)), (i) => a.y(g[i]), color);
    if (o.mk != null) { vline(c, a, a.x(F(o.mk)), p.strong); dot(c, a.x(F(o.mk)), a.y(g[o.mk]), p); }
    a.pts = (i) => [[a.x(F(i)), a.y(g[i])], o.showS11 && [a.x(F(i)), a.y(-rlOf(s.s11[i], 50))]].filter(Boolean);
    return a;
  }
  if (o.target) vline(c, a, a.x(o.target), p.accent, [3, 4]);
  if (o.ref && o.kind !== "rx") trace(c, a, o.ref.s11.length, (i) => a.x(freqOf(o.ref, i)), (i) => a.y(val(o.ref.s11[i])), p.muted, 2, [5, 4]);
  trace(c, a, n, (i) => a.x(F(i)), (i) => a.y(val(s.s11[i])), color);
  if (o.mk != null && F(o.mk) >= v0 && F(o.mk) <= v1) { vline(c, a, a.x(F(o.mk)), p.strong); dot(c, a.x(F(o.mk)), a.y(val(s.s11[o.mk])), p); }
  a.pts = (i) => [[a.x(F(i)), a.y(val(s.s11[i]))], o.kind === "rx" && [a.x(F(i)), a.y(zOf(s.s11[i])[1])]].filter(Boolean);
  return a;
}

function drawSmith(c, w, h, p, s, o) {
  const R = Math.min(w, h) / 2 - 26, cx = w / 2, cy = h / 2, X = (g) => cx + g[0] * R, Y = (g) => cy - g[1] * R;
  c.fillStyle = p.bg; c.fillRect(0, 0, w, h);
  c.save(); c.beginPath(); c.arc(cx, cy, R, 0, 7); c.clip();
  c.strokeStyle = p.edge; c.globalAlpha = .55; c.lineWidth = 1;
  for (const r of [.2, .5, 1, 2, 5]) { c.beginPath(); c.arc(cx + R * r / (1 + r), cy, R / (1 + r), 0, 7); c.stroke(); }
  for (const x of [.2, .5, 1, 2, 5]) for (const k of [-1, 1]) { c.beginPath(); c.arc(cx + R, cy - k * R / x, R / x, 0, 7); c.stroke(); }
  c.beginPath(); c.moveTo(cx - R, cy); c.lineTo(cx + R, cy); c.stroke(); c.restore();
  c.strokeStyle = p.muted; c.lineWidth = 1.5; c.beginPath(); c.arc(cx, cy, R, 0, 7); c.stroke();
  c.strokeStyle = p.limit; c.lineWidth = 2; c.beginPath(); c.arc(cx, cy, R / 3, 0, 7); c.stroke();
  c.font = `14px ${FONT}`; c.textBaseline = "middle"; c.fillStyle = p.muted;
  c.textAlign = "right"; c.fillText("short", cx - R - 8, cy); c.textAlign = "left"; c.fillText("open", cx + R + 8, cy);
  c.fillText(`2:1`, cx + R / 3 * .72 + 6, cy - R / 3 * .72 - 6);
  c.fillText("inductive", cx + R * .72 + 8, cy - R * .72 - 4); c.fillText("capacitive", cx + R * .72 + 8, cy + R * .72 + 8);
  const line = (v, color, width, dash) => {
    c.save(); c.beginPath(); c.arc(cx, cy, R + 2, 0, 7); c.clip(); c.setLineDash(dash || []); c.strokeStyle = color; c.lineWidth = width; c.lineJoin = "round"; c.beginPath();
    v.s11.forEach((g, i) => { const q = rr(g, o.z0); i ? c.lineTo(X(q), Y(q)) : c.moveTo(X(q), Y(q)); }); c.stroke(); c.restore();
  };
  if (o.ref) line(o.ref, p.muted, 2, [5, 4]);
  line(s, p.trace, 2.5);
  if (o.mk != null) { const q = rr(s.s11[o.mk], o.z0); dot(c, X(q), Y(q), p); }
  return { smith: true, pts: (i) => { const q = rr(s.s11[i], o.z0); return [[X(q), Y(q)]]; }, at: (mx, my) => { let b = 0, bd = 1e9; s.s11.forEach((g, i) => { const q = rr(g, o.z0), d = Math.hypot(X(q) - mx, Y(q) - my); if (d < bd) { bd = d; b = i; } }); return b; } };
}

// Choke Check: how many dB each band blocks, as bars, against DipStick's 20 and 30 dB marks
const ckRate = (db) => { const v = Math.round(-db); return v >= 30 ? "good" : v >= 20 ? "ok" : "bad"; };
function drawChoke(c, w, h, p, rows) {
  const L = 58, R = 96, T = 30, B = 34, pw = w - L - R, ph = h - T - B, top = 60, y = (v) => T + Math.min(top, Math.max(0, v)) / top * ph;
  c.fillStyle = p.bg; c.fillRect(0, 0, w, h); c.font = `14px ${FONT}`; c.lineWidth = 1;
  c.save(); c.globalAlpha = .12; c.fillStyle = p["ck-bad"]; c.fillRect(L, T, pw, y(20) - T); c.fillStyle = p["ck-ok"]; c.fillRect(L, y(20), pw, y(30) - y(20)); c.fillStyle = p["ck-good"]; c.fillRect(L, y(30), pw, T + ph - y(30)); c.restore();
  c.textAlign = "right"; c.textBaseline = "middle";
  for (let v = 0; v <= top; v += 10) { c.fillStyle = p.rule; c.fillRect(L, Math.round(y(v)), pw, 1); c.fillStyle = p.muted; c.fillText(v ? "−" + v : "0", L - 8, y(v)); }
  c.fillStyle = p.muted; c.textAlign = "left"; c.textBaseline = "top"; c.fillText("dB blocked", L, 6);
  c.textAlign = "left"; c.fillStyle = p["ck-good"]; c.fillText("good", L + pw + 8, y(30) + 4); c.fillStyle = p["ck-ok"]; c.fillText("okay", L + pw + 8, y(20) + 4); c.fillStyle = p["ck-bad"]; c.fillText("not", L + pw + 8, T + 4); c.fillText("effective", L + pw + 8, T + 21);
  const bw = pw / rows.length;
  rows.forEach((r, i) => {
    const x = L + i * bw, cx = x + bw / 2;
    c.fillStyle = p.muted; c.textAlign = "center"; c.textBaseline = "top"; c.font = `${bw < 40 ? 12 : 14}px ${FONT}`; c.fillText(r.name, cx, T + ph + (bw < 40 && i % 2 ? 19 : 6)); c.font = `14px ${FONT}`;
    if (r.state !== 1) return;
    if (r.bad) { c.fillStyle = p["ck-mark"]; c.fillText("leads?", cx, T + ph / 2); return; }
    const v = Math.min(top, -r.db);
    c.fillStyle = p["ck-" + ckRate(r.db)]; if (r.leads) c.globalAlpha = .55;
    c.fillRect(x + bw * .2, T, bw * .6, y(v) - T); c.globalAlpha = 1;
    c.textBaseline = "bottom"; c.fillStyle = p.strong; c.fillText(r.db < -60 ? "60+" : Math.round(-r.db), cx, Math.max(T + 16, y(v) - 3));
  });
  c.fillStyle = p.edge; c.fillRect(L, T, pw, 1);
  return { pts: () => [] };
}

// A small SWR curve for the multi-band list
function sparkline(cv, s11, z0) {
  const r = devicePixelRatio || 1, w = 220, h = 40, c = cv.getContext("2d"), p = palette();
  cv.width = w * r; cv.height = h * r; c.scale(r, r);
  const y = (v) => 3 + (Math.min(4, v) - 1) / 3 * -34 + 34;
  c.strokeStyle = p.limit; c.setLineDash([4, 4]); c.beginPath(); c.moveTo(0, y(2)); c.lineTo(w, y(2)); c.stroke(); c.setLineDash([]);
  c.strokeStyle = p.trace; c.lineWidth = 2; c.beginPath();
  s11.forEach((g, i) => { const X = i / (s11.length - 1) * w, Y = y(swrOf(g, z0)); i ? c.lineTo(X, Y) : c.moveTo(X, Y); }); c.stroke();
}

// TDR: impedance (o.view "z") or reflection ("imp") against distance along the line.
function drawTdr(c, w, h, p, t, o) {
  const L = 58, R = 20, T = 18, B = 34, pw = w - L - R, ph = h - T - B, n = t.z.length;
  const zv = o.view === "z", vals = zv ? t.z : t.imp;
  let lo, hi, ticks, fmt;
  if (zv) { // 0 to 150 ohms, more if the line goes higher before its end
    const top = Math.min(1000, Math.max(150, ...vals.slice(0, Math.max(2, Math.round(n * .98))).filter((v) => v < 2000)));
    hi = top > 300 ? 500 : top > 150 ? 300 : 150; lo = 0;
    const st = hi === 150 ? 25 : hi === 300 ? 50 : 100; ticks = []; for (let v = 0; v <= hi; v += st) ticks.push(v); fmt = (v) => v + " Ω";
  } else {
    const m = Math.max(0.1, ...vals.map(Math.abs)); hi = m > 0.5 ? 1 : m > 0.2 ? 0.5 : m > 0.1 ? 0.2 : 0.1; lo = -hi;
    ticks = [-hi, -hi / 2, 0, hi / 2, hi]; fmt = (v) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(hi < 0.5 ? 2 : 1);
  }
  const x = (i) => L + i / (n - 1) * pw, y = (v) => T + ph - (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo) * ph;
  c.fillStyle = p.bg; c.fillRect(0, 0, w, h); c.font = `14px ${FONT}`; c.lineWidth = 1;
  c.textBaseline = "middle"; c.textAlign = "right";
  for (const v of ticks) { c.fillStyle = v === 0 && !zv ? p.edge : p.rule; c.fillRect(L, Math.round(y(v)), pw, 1); c.fillStyle = p.muted; c.fillText(fmt(v), L - 8, y(v)); }
  if (zv) { c.save(); c.strokeStyle = p.good; c.setLineDash([6, 5]); c.globalAlpha = .7; c.beginPath(); c.moveTo(L, y(50)); c.lineTo(L + pw, y(50)); c.stroke(); c.restore(); }
  const st = niceStep(o.dmax, Math.max(3, Math.min(10, pw / 90)));
  c.textAlign = "center"; c.textBaseline = "top";
  for (let d = 0; d <= o.dmax + 1e-9; d += st) {
    const xx = L + d / o.dmax * pw; c.fillStyle = p.rule; c.fillRect(Math.round(xx), T, 1, ph);
    if (xx < w - R - 30) { c.fillStyle = p.muted; c.fillText(+d.toFixed(2) + "", xx, T + ph + 9); }
  }
  c.fillStyle = p.muted; c.textAlign = "right"; c.fillText(o.unit, w - R, T + ph + 9);
  c.strokeStyle = p.edge; c.strokeRect(L + .5, T + .5, pw, ph);
  const a = { L, T, pw, ph };
  for (const f of o.feats || []) if (f.kind !== "echo") vline(c, a, x(f.i), f.kind === "short" || f.kind === "open" ? p.warn : p.accent, [3, 4], 1.2);
  trace(c, a, n, x, (i) => y(vals[i]), p.trace, 2);
  const mk = o.mk;
  if (mk != null) { vline(c, a, x(mk), p.strong); dot(c, x(mk), y(vals[mk]), p); }
  return { L, T, pw, ph, x, y, vals };
}
