"use strict";
// The screens. Each has mount() to build it and update() to refresh readings.

const VIEWS = {};
const put = (id, ...v) => { const e = $(id); if (e) e.replaceChildren(...v.flat().filter((x) => x !== null && x !== undefined && x !== false && x !== 0)); return e; };
const row = (label, id, cls, tip) => h("div.row", { id: id + "-r", "data-tip": tip || false }, h("span", { id: id + "-l" }, label), h("b", { id, className: cls || "" }, "–"));
const box = (label, v, tip = label) => h("div", { "data-tip": tip }, h("span.lbl", label), h("b", v));

// Plain definitions, shown when the mouse rests on a reading
const goal = () => set().ref;
const TIPS = {
  "MARKER": () => "The frequency all these readings are for: the white line on the chart. Click the chart to move it, or use the left and right arrow keys. Double-click to put it back.",
  "SWR": () => "Standing wave ratio: how well the antenna matches the coax and radio. 1.00 is perfect, under 1.5 is good, and under 2 is fine for most radios.",
  "IMPEDANCE": () => `What the antenna looks like to the radio, in ohms. The first number is resistance and the j number is reactance: + is inductive, − is capacitive. The goal is close to ${goal()} + j0.`,
  "RETURN LOSS": () => "How much weaker the reflected signal is than the one sent. Higher is better: 10 dB is an SWR of about 1.9, 14 dB about 1.5, and 20 dB about 1.2.",
  "|Z|": () => `The size of the impedance as one number, with resistance and reactance combined. ${goal()} Ω here doesn't prove a good match, so check the SWR too.`,
  "SERIES L": () => "L is inductance. At this frequency the antenna acts like a resistor with a coil of this size in line. Near its resonance, a simple antenna that reads L is usually a little too long.",
  "SERIES C": () => "C is capacitance. At this frequency the antenna acts like a resistor with a capacitor of this size in line. Near its resonance, a simple antenna that reads C is usually a little too short.",
  "SERIES L / C": () => "The coil (L) or capacitor (C) that would give the same reactance. “Resonant” means there is almost none, which is what you want.",
  "PHASE": () => "The angle between resistance and reactance. 0° is pure resistance, + is inductive and − is capacitive. Near 0° means close to resonance.",
  "Q": () => "Reactance divided by resistance at this frequency. Near 0 means close to resonance.",
  "SWR AT TARGET": () => "How well the antenna matches at the frequency you care about. 1.00 is perfect, under 1.5 is good, and under 2 is fine for most radios.",
  "BEST SWR": () => "The lowest SWR in this sweep and the frequency where it happens, called the dip. Adjusting the antenna's length moves the dip up or down.",
  "MOST RESONANT FREQ": () => "Where in the band the reading is closest to a pure resistance, and the SWR there. Green means it is purely resistive: the reactance reaches zero. This is measured at the NanoVNA's end of the coax, which can shift it from the antenna's own resonance.",
  "Z AT TARGET": () => `The impedance at your target frequency: resistance, then reactance (the j number). The goal is close to ${goal()} + j0.`,
  "2:1 WIDTH": () => "How wide a range of frequencies stays at or under an SWR of 2. Wider means less retuning. “>” means it runs past the edge of this sweep.",
  "BAND EDGES": () => "The SWR at the bottom and the top of the band. If both are under 2, the whole band is usable on most radios.",
  "BAND": () => "The band being checked. Changing it starts a new sweep and moves the target to the new band.",
  "TARGET": () => "The frequency you want the antenna to work on. Type one in, or choose a MODE to use the band plan.",
  "MODE": () => "What you'll use the band for, such as CW or SSB. Each one uses a different part of the band, so this moves the target there and shades that part on the graph.",
  "TRIM": () => "Roughly how much to change the antenna's length to bring the dip to your target. Change a little at a time and measure again: adding wire back is harder than cutting it.",
  "LOOKS LIKE": () => "The type of filter that this response resembles. Low-pass passes lower frequencies, high-pass passes higher ones, band-pass passes a range, and band-stop blocks one.",
  "INSERTION LOSS": () => "Signal lost on the way through, at the frequency that passes best. Lower is better: 0.5 dB loses about 11% of the power, and 3 dB loses half.",
  "−3 dB, LOW SIDE": () => "The lower frequency where the power getting through is half of the best. This is usually taken as the filter's lower edge.",
  "−3 dB, HIGH SIDE": () => "The upper frequency where the power getting through is half of the best. This is usually taken as the filter's upper edge.",
  "WIDTH": () => "The distance between the two −3 dB points, also called bandwidth.",
  "CENTER": () => "The middle of the range between the two −3 dB points.",
  "Q (FILTER)": () => "Center frequency divided by width: how sharp the filter is. A higher number means a narrower filter.",
  "DEEPEST": () => "The most this filter blocks anywhere in the sweep. A more negative number means more blocking. Below about −75 dB is too faint to measure reliably.",
  "LOSS": () => "How much weaker the signal is at PORT 2 than at PORT 1, at the marker. 0 dB is everything, 3 dB is half the power, 10 dB a tenth and 20 dB a hundredth.",
  "LEAST LOSS": () => "The frequency in this sweep where the most signal gets through, and how much is lost there. For a filter, this is its insertion loss.",
  "VIEW": () => "BAND shows the band as Antenna Check sweeps it, with half a band either side. WIDE shows from a third of the band's frequency to three times it, to show a filter's skirts and its harmonics.",
  "SWEEP RANGE": () => "What is being swept. WIDE stays inside a calibration with the THRU step, so it can be narrower than a third to three times.",
  "CHOKE dB": () => "How much the choke blocks on that band, measured at the middle of the band. More dB down is better: 30 dB or more is good, 20 to 29 okay, under 20 not effective.",
  "CHOKE Z": () => "The choke's impedance there, worked out from the dB. 30 dB is about 3 kΩ, which is a good choke. More is better.",
  "S21 GAIN": () => "How much signal gets from PORT 1 to PORT 2. 0 dB is all of it, −3 dB is half the power, and −20 dB is a hundredth. Above 0 dB means it was amplified.",
  "S21 PHASE": () => "How far the signal's wave has shifted by the time it reaches PORT 2, in degrees. Longer paths shift it more.",
  "S11 SWR": () => "How well the input of the filter or cable matches at this frequency. 1.00 is perfect. A filter normally reads high outside its passband.",
  "S11 IMPEDANCE": () => "What the input looks like, in ohms: resistance, then reactance (the j number). In a filter's passband it should be close to 50 + j0.",
};
const stars = (v) => { const n = !(v < 3.005) ? 0 : v < 1.205 ? 5 : v < 1.505 ? 4 : v < 2.005 ? 3 : v < 2.505 ? 2 : 1; return n ? h("span.stars", { title: n + " of 5" }, [1, 2, 3, 4, 5].map((i) => h("i", { className: i <= n ? "on" : "" }))) : null; };
const verdict = (v) => v <= 1.5 ? ["GOOD", "good", "under 1.5 : 1"] : v <= 2 ? ["OK", "", "under 2 : 1"] : ["HIGH", "warn", "over 2 : 1"];
const pauseKey = () => [paused ? "RESUME" : "PAUSE", togglePause, { title: "Space" }];
const ready = () => ({ disabled: !last });
const bandOptions = (id) => S.groups.map((g, gi) => h("optgroup", { label: g }, S.bands.filter((b) => b.group === gi).map((b) => h("option", { value: b.id, selected: b.id === id }, b.name))));
const slug = (t) => t.replace(/[^\w.]+/g, "-");

// ---------------------------------------------------------------- shared chart
const KINDS = [["swr", "SWR"], ["smith", "Smith"], ["rx", "R + jX"], ["rl", "Return loss"]];
let kind = "swr", scale = 4, geo = null;
const DETAIL = [101, 201, 401, 801, 1601, 3201, 6401];

function detailTools() {
  if (S.file) return []; // a file has the points it has
  const mx = S.device?.maxPoints || 401;
  return [h("label", "Points ", h("select.field.plain", { title: "More than the NanoVNA's own limit joins several sweeps", onchange: async (e) => { await save({ points: +e.target.value }); e.target.blur(); restart(true); } },
    DETAIL.map((n) => h("option", { value: n, selected: n === set().points }, n + (n > mx ? ` (×${Math.ceil(n / mx)})` : ""))))),
  h("label", "Average ", h("select.field.plain", { onchange: async (e) => { await save({ avg: +e.target.value }); e.target.blur(); restart(true); } }, [1, 2, 4, 8, 16].map((n) => h("option", { value: n, selected: n === set().avg }, n === 1 ? "off" : "×" + n))))];
}

function chartPane(extra, tools = detailTools()) {
  const cv = h("canvas", { id: "plot", "aria-label": "Chart. Left and right arrow keys move the marker." });
  const pickAt = (e) => {
    if (!last || !geo) return;
    const b = cv.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top;
    const i = geo.smith ? geo.at(x, y) : indexOf(last, atX(x));
    marker = freqOf(last, i); V.update();
  };
  cv.addEventListener("pointerdown", (e) => { cv.setPointerCapture(e.pointerId); pickAt(e); });
  cv.addEventListener("pointermove", (e) => { if (e.buttons) pickAt(e); });
  cv.addEventListener("dblclick", () => { marker = null; V.update(); });
  return h("div.right",
    h("div.tabs", { id: "tabs" }, V.tabs?.(), h("div.tools", extra, tools)),
    h("div.plot", cv), h("div.marks", { id: "marks" }));
}
const kindTabs = () => KINDS.map(([k, t]) => h("button", { role: "tab", "aria-selected": String(k === kind), onclick: () => { if (kind === k && k === "swr") scale = { 4: 10, 10: 2, 2: 4 }[scale]; kind = k; show(vName, true); }, title: k === "swr" ? "Click again to change the scale" : "" }, t + (k === "swr" && kind === "swr" ? ` 1–${scale}` : "")));

function paint(o) {
  const cv = $("plot"); if (!cv) return;
  const r = devicePixelRatio || 1, w = cv.clientWidth, hh = cv.clientHeight; if (!w || !hh) return;
  cv.width = w * r; cv.height = hh * r; const c = cv.getContext("2d"); c.scale(r, r);
  const p = palette();
  if (!last) { c.fillStyle = p.muted; c.font = `18px ${FONT}`; c.textAlign = "center"; c.fillText(o.empty || sweepErr || (S.connected ? "Sweeping…" : ""), w / 2, hh / 2); geo = null; return; }
  geo = drawChart(c, w, hh, p, last, o); geo.o = o;
}
addEventListener("resize", () => (V?.chart || V === VIEWS.tdr) && V.update?.());
document.fonts?.addEventListener?.("loadingdone", () => V?.chart && S && V.update?.());

const chartOpts = (extra) => ({ kind, scale, z0: set().ref, mk: markIndex(), ...extra });
function markBoxes() {
  if (!last) return put("marks");
  const i = markIndex(), g = last.s11[i], z = zOf(g), f = freqOf(last, i), lc = fLC(z[1], f);
  const rg = !compare && refAt(f);
  put("marks", box(marker == null ? "MARKER, BEST SWR" : "MARKER", fFreq(f, 4), "MARKER"), box("SWR", fSwr(swrOf(g, set().ref))), rg && box("REFERENCE SWR", fSwr(swrOf(rg, set().ref))), box("IMPEDANCE", fZ(z)), box("RETURN LOSS", rlOf(g, set().ref).toFixed(1) + " dB"), box("|Z|", cap(Math.hypot(...z), 1) + " Ω"), !rg && box(...lc));
}

function freqField(id, hz, apply, cls = "field") {
  const e = h("input." + cls, { id, value: (hz / 1e6).toFixed(hz >= 1e8 ? 3 : 4).replace(/0$/, ""), spellcheck: false, title: "In MHz, or type a unit: 7100 kHz",
    onfocus: () => e.select(), onkeydown: (q) => { if (q.key === "Enter") e.blur(); if (q.key === "Escape") { e.value = e.defaultValue; e.blur(); } },
    onchange: () => { const f = parseFreq(e.value); if (f >= 1e4 && f <= 1.5e9) apply(f); else { toast("Type a frequency from 0.01 to 1500 MHz.", true); e.value = e.defaultValue; } } });
  return e;
}

// ---------------------------------------------------------------- Antenna Check
function bandSweep(lo, hi, points, avg) { const b = band(); return { f0: lo, f1: hi, points: points ?? set().points, avg: avg ?? set().avg, calLo: Math.max(lo, b.lo), calHi: Math.min(hi, b.hi) }; }
function checkRows(s) {                       // readings for the screen and the report
  const c = s.check, t = target(), b = band(), z0 = set().ref, i = indexOf(s, t), q = resonance(s, b.lo, b.hi, z0), at = (f) => fSwr(swrOf(s.s11[indexOf(s, f)], z0));
  return { pure: !!q?.pure && s.cal.kind !== "none", reso: !q ? "–" : q.all ? "whole band" : `${fSwr(q.swr)} at ${fFreq(q.f)}`,
    tSwr: swrOf(s.s11[i], z0), best: fSwr(c.swr) + (c.dipBelow ? " at low edge" : c.dipAbove ? " at high edge" : " at " + fFreq(c.fDip)), z: fZ(zOf(s.s11[i])),
    width: c.bwValid ? (c.bwEdgeLo || c.bwEdgeHi ? ">" : "") + fFreq(c.bwHi - c.bwLo) : "none", edges: at(b.lo) + "  ·  " + at(b.hi) };
}
// Antenna Check trim model, kept in sync with NanoVNA-DipStick firmware's
// Antenna Trim feature. Constants are the classic feet-per-MHz for a
// resonant wire in free air (built-in ~0.95 velocity factor): 468 for a
// half-wave (dipole or end-fed), 234 for a 1/4-wave vertical, 1005 for a
// full-wave loop. `scale` is the fraction of the total length the operator
// physically cuts/adds at one place; `where` says where.
const ANT_TYPES = [
  { id: "",         label: "Off" },
  { id: "dipole",   label: "Dipole / inv-V",   ftMHz: 468,  scale: 0.5, where: "per end" },
  { id: "vertical", label: "Vertical 1/4",     ftMHz: 234,  scale: 1,   where: "from the top" },
  { id: "endfed",   label: "End-fed 1/2",      ftMHz: 468,  scale: 1,   where: "at the feed" },
  { id: "loop",     label: "Loop (full-wave)", ftMHz: 1005, scale: 1,   where: "cut once" },
];
const antSpec = () => ANT_TYPES.find(t => t.id === (set().antType || "")) || ANT_TYPES[0];
// DipStick firmware's Antenna Trim always prints inches or cm, never ft or m,
// so DipDesk matches it on both sides of the wire.
function fmtLen(m) {
  return set().metres ? (m * 100).toFixed(1) + " cm" : (m * 39.3701).toFixed(1) + " in";
}
// Physical change to move fDip to target, from the antenna type's resonant
// formula. change = length_ft * (dip - target)/target, where length_ft is
// the chosen model's ftMHz / f_MHz_dip. Returns null when ANTENNA is Off.
function trimLen(fDipHz, pct) {
  const a = antSpec();
  if (!a.ftMHz) return null;
  const changeM = (a.ftMHz / (fDipHz / 1e6)) * (pct / 100) * a.scale * 0.3048;
  return { amt: fmtLen(changeM), where: a.where };
}
function trimHint(s) {
  const c = s.check, t = target();
  if (s.cal.kind === "none") return ["NOT CALIBRATED", "warn", "Readings are rough. Calibrate first."];
  if (c.open) return ["", "", ""];
  if (c.flat) return ["NO DIP", "", "Broadband antenna, dummy load or lossy coax"];
  if (c.dipBelow) return ["▼ SHORTEN", "", "dip is outside the sweep"];
  if (c.dipAbove) return ["▲ LENGTHEN", "", "dip is outside the sweep"];
  const r = c.fDip / t, pct = Math.abs(1 - r) * 100;
  if (pct < 0.3) return ["✓ ON TARGET", "good", ""];
  const dir = r < 1 ? "▼ SHORTEN " : "▲ LENGTHEN ";
  const dipText = `dip is ${fFreq(Math.abs(c.fDip - t))} ${r < 1 ? "below" : "above"} target`;
  const tl = trimLen(c.fDip, pct);
  return tl
    ? [dir + tl.amt + "  ·  " + pct.toFixed(1) + "%", "", tl.where + " · " + dipText]
    : [dir + pct.toFixed(1) + "%", "", dipText];
}
const modeShade = () => ({ segs: band().segs[set().mode], modeName: S.modes[set().mode] });
const refCurve = () => compare ? { ...compare } : last?.ref || null;
// The reference file's reading at frequency f, or null where it doesn't cover it
function refAt(f, which = "s11") { const r = last?.ref, v = r?.[which]; if (!v || f < r.f0 - 1 || f > r.f1 + 1) return null; return v[Math.round((f - r.f0) / (r.f1 - r.f0) * (v.length - 1))]; }
VIEWS.check = {
  title: "Antenna Check", needs: true, chart: true,
  help: ["The big number is the SWR at your target, rated GOOD, OK or HIGH and with up to five squares. BEST SWR is the lowest point of the sweep and where it is.",
    "#TARGET AND MODE", "MODE is what you'll use the band for. The target moves to that part of the band plan for your ITU region. Type in the target box for an exact frequency; press MODE to go back to the band plan.",
    "On the graph, the faint shading is the whole band and the stronger shading is the part for your mode, from the ARRL or IARU band plan. It is a guide to where the mode is used. Your license may allow less.",
    "#TRIMMING", "SHORTEN: the dip is below your target, so the antenna is too long. LENGTHEN: it is too short. Pick your antenna in the ANTENNA row and DipDesk turns the percent into a length to cut or add, using the classic wire constants (468 / f for a dipole or end-fed half-wave, 234 / f for a 1/4-wave vertical, 1005 / f for a full-wave loop, in feet — these already include the ~0.95 velocity factor of bare wire in air). A dipole shows how much per end; a vertical from the top; an end-fed at the feed; a loop in one cut. Units follow the SHOW FEET / SHOW METERS toggle in Cable Check. Leave ANTENNA on Off and only the percent shows.",
    "#KEYBOARD", "Left and right arrows move the marker (Shift for bigger steps). Up and down arrows step bands. M changes mode, S saves, Space pauses. Double-click the chart to put the marker back on the dip."],
  range: () => [band().lo, band().hi],
  job: () => bandSweep(...viewRange(band())),
  tabs: kindTabs,
  mount() {
    return [h("div.left",
      h("div.hero", { "data-tip": "SWR AT TARGET" }, h("div", h("label", "SWR AT TARGET"), h("div.num", { id: "swr" }, "–")), h("div.side", { id: "tag" })),
      row("BEST SWR", "best", "", "BEST SWR"), row("MOST RESONANT FREQ", "reso", "", "MOST RESONANT FREQ"), row("Z AT TARGET", "zt", "", "Z AT TARGET"), row("2:1 WIDTH", "bw", "", "2:1 WIDTH"), row("BAND EDGES", "edges", "", "BAND EDGES"),
      h("div.row", { "data-tip": "BAND" }, h("span", "BAND"), h("select.field", { id: "bandsel", "aria-label": "Band", onchange: async (e) => { await setBand(+e.target.value, true); $("bandsel")?.focus(); } }, bandOptions(set().band))),
      h("div.row", { "data-tip": "TARGET" }, h("span", "TARGET (MHz)"), freqField("target", target(), (f) => { S.target = f; V.update(); })),
      h("div.row", { "data-tip": "MODE" }, h("span", "MODE"), h("select.field", { id: "mode", onchange: (e) => { VIEWS.check.mode(+e.target.value); e.target.blur(); } }, S.modes.map((m, i) => band().modes[i] ? h("option", { value: i, selected: i === set().mode }, m) : null))),
      h("div.row", { "data-tip": "ANTENNA" }, h("span", "ANTENNA"), h("select.field", { id: "ant", "aria-label": "Antenna type", onchange: async (e) => { await save({ antType: e.target.value }); V.update(); } }, ANT_TYPES.map(t => h("option", { value: t.id, selected: (set().antType || "") === t.id }, t.label)))),
      h("div.trim", { id: "trim" })), chartPane()];
  },
  async mode(m) { S.target = 0; await save({ mode: m }); const t = $("target"); t.value = t.defaultValue = String(target() / 1e6); $("mode").value = m; this.update(); },
  nextMode() { let m = set().mode; do m = (m + 1) % S.modes.length; while (!band().modes[m]); this.mode(m); },
  update() {
    const s = last, c = s?.check;
    markBoxes(); paint(chartOpts({ band: band(), target: target(), ref: refCurve(), ...modeShade() })); drawKeys();
    const num = $("swr"); if (!num) return; $("reso").className = "";
    const hint = s ? trimHint(s)[0] : ""; if (/SHORTEN|LENGTHEN|ON TARGET/.test(hint)) $("trim").dataset.tip = "TRIM"; else delete $("trim").dataset.tip;
    num.className = "num" + (!s || c.open ? " word" : "");
    if (!s) { num.textContent = sweepErr ? "No reading" : paused ? "Paused" : "Sweeping…"; for (const k of ["best", "reso", "zt", "bw", "edges"]) put(k, "–"); put("tag"); put("trim", sweepErr ? h("strong.warn", sweepErr) : ""); return; }
    if (c.open) { num.textContent = "No load"; num.classList.add("warn"); for (const k of ["best", "reso", "zt", "bw", "edges"]) put(k, "–"); put("tag"); put("trim", s.cal.kind === "none" ? h("strong.warn", "NOT CALIBRATED") : "Nothing is taking power. Check the coax and connector."); return; }
    const r = checkRows(s), v = c.flat ? ["FLAT", "warn", ""] : verdict(r.tSwr);
    num.textContent = fSwr(r.tSwr);
    put("tag", h("div.tag", { className: "tag " + v[1] }, v[0]), h("div.muted", compare ? `was ${fSwr(compare.tSwr)}` : refAt(target()) ? `reference ${fSwr(swrOf(refAt(target()), set().ref))}` : v[2]), s.cal.kind === "ok" && !c.flat ? stars(r.tSwr) : null);
    put("best", r.best).className = c.dipBelow || c.dipAbove ? "warn" : ""; put("reso", r.reso).className = r.pure ? "good" : ""; put("zt", r.z); put("bw", r.width); put("edges", r.edges);
    const t = trimHint(s); put("trim", h("strong", { className: t[1] }, t[0]), h("span", t[2]));
  },
  keys: () => [["▼ BAND", () => stepBand(-1), { title: "Down arrow" }], ["BAND", pickBand], ["▲ BAND", () => stepBand(1), { title: "Up arrow" }], ["MODE", () => VIEWS.check.nextMode(), { title: "M" }], compare && ["CLEAR COMPARE", () => { compare = null; V.update(); }], pauseKey(), null,
    ["S1P", () => exportAs("s1p", last, band().name + "-antenna"), { ...ready(), title: "Save a Touchstone file" }], ["CSV", () => exportAs("csv", last, band().name + "-antenna"), ready()], ["REPORT", () => VIEWS.check.report(), { ...ready(), title: "Save a one-page picture" }],
    last && last.cal.kind === "none" ? ["CALIBRATE", () => show("cal"), { main: true }] : ["SAVE", () => VIEWS.check.save(), { main: true, disabled: !last || last.check.open, title: "S" }]].filter((x) => x !== false && x !== undefined),
  onkey(k, go) { if (k === "ArrowUp") go(() => stepBand(1)); else if (k === "ArrowDown") go(() => stepBand(-1)); else if (k === "m") go(() => this.nextMode()); else if (k === "s" && last && !last.check.open) go(() => this.save()); },
  async save() {
    const s = last, t = target();
    try { await api("results", { add: { band: set().band, target: t, tSwr: swrOf(s.s11[indexOf(s, t)], set().ref), swr: s.check.swr, fDip: s.check.fDip, f0: s.f0, f1: s.f1, cal: calNote(s.cal), s11: s.s11 } }); await loadSaved(); drawSide(); toast("Saved. Compare it later from Saved Results.", false, ["OPEN", () => show("saved")]); } catch (e) { toast(e.message, true); }
  },
  report() {
    const r = checkRows(last), t = trimHint(last);
    report(last, chartOpts({ band: band(), target: target(), ref: refCurve(), ...modeShade() }), band().name + "-report", `${band().name} antenna check`,
      [["Target", fFreq(target()) + (set().mode && band().modes[set().mode] ? ", " + S.modes[set().mode] : "")], ["SWR at target", last.check.open ? "no load" : `${fSwr(r.tSwr)}  ${verdict(r.tSwr)[0]}`, last.check.open ? "warn" : verdict(r.tSwr)[1]], ["Best SWR", last.check.open ? "–" : r.best], ["Most resonant frequency", last.check.open ? "–" : r.reso, !last.check.open && r.pure ? "good" : ""], ["Impedance at target", r.z], ["2:1 width", r.width], ["SWR at band edges", r.edges], ["Trim", t[0].replace(/^[▼▲✓] /, "") || "–"], ["Reference", set().ref + " Ω"]]);
  },
};

// ---------------------------------------------------------------- Charts
VIEWS.charts = {
  title: "Charts", needs: true, chart: true,
  help: ["SWR, Smith, R + jX and return loss, across the band or any range you type.", "Click or drag on the chart to move the marker; its readings are underneath. Double-click to put it back on the lowest SWR. On the Smith chart the green circle is SWR 2:1: inside it is under 2.",
    "#DETAIL", "The NanoVNA measures a limited number of points at once. Choose more and DipDesk joins several sweeps, which shows narrow dips over a wide range but takes longer. Average reduces noise."],
  lo: () => S.file ? fileSpan()[0] : set().chartLo || viewRange(band())[0], hi: () => S.file ? fileSpan()[1] : set().chartHi || viewRange(band())[1],
  range() { return S.file || set().chartLo ? [this.lo(), this.hi()] : [band().lo, band().hi]; },
  job() { return S.file ? { f0: this.lo(), f1: this.hi(), points: Math.min(6401, Math.max(set().points, S.file.points)), avg: 1 } : set().chartLo ? { f0: this.lo(), f1: this.hi(), points: set().points, avg: set().avg } : bandSweep(this.lo(), this.hi()); },
  tabs: kindTabs,
  mount() {
    const ap = async (lo, hi) => { if (hi - lo < 1000) return toast("The high end must be above the low end.", true); marker = null; if (S.file) fileRange = [lo, hi]; else await save({ chartLo: lo, chartHi: hi }); show("charts", true); restart(); };
    return chartPane([freqField("clo", this.lo(), (f) => ap(f, this.hi()), "field.plain"), "to", freqField("chi", this.hi(), (f) => ap(this.lo(), f), "field.plain"), "MHz",
      S.file ? fileRange && h("button.key", { onclick: () => { fileRange = null; marker = null; show("charts", true); restart(); } }, "WHOLE FILE") : set().chartLo ? h("button.key", { onclick: async () => { await save({ chartLo: 0, chartHi: 0 }); show("charts", true); restart(); } }, "BACK TO " + band().name) : null]);
  },
  update() { markBoxes(); paint(chartOpts({ band: band(), ref: refCurve() })); drawKeys(); },
  name: () => S.file ? S.file.name.replace(/\.[^.]*$/, "") : set().chartLo ? `${(set().chartLo / 1e6).toFixed(3)}-${(set().chartHi / 1e6).toFixed(3)}MHz` : band().name,
  keys() {
    return [...(S.file ? [["OPEN FILE", openFile]] : [["▼ BAND", () => stepBand(-1)], ["BAND", pickBand], ["▲ BAND", () => stepBand(1)], pauseKey()]), null, ["S1P", () => exportAs("s1p", last, this.name()), ready()], ["CSV", () => exportAs("csv", last, this.name()), ready()], ["REPORT", () => {
      const i = markIndex(), g = last.s11[i], c = last.check;
      report(last, chartOpts({ band: band(), ref: refCurve() }), this.name() + "-" + kind, KINDS.find((k) => k[0] === kind)[1] + " chart", [["Range", `${(last.f0 / 1e6).toFixed(3)} to ${(last.f1 / 1e6).toFixed(3)} MHz`], ["Lowest SWR", c.open ? "no load" : `${fSwr(c.swr)} at ${fFreq(c.fDip)}`], ["Marker", fFreq(freqOf(last, i), 4)], ["SWR at marker", fSwr(swrOf(g, set().ref))], ["Impedance at marker", fZ(zOf(g))], ["Return loss at marker", rlOf(g, set().ref).toFixed(1) + " dB"], ["Reference", set().ref + " Ω"]]);
    }, { main: true, ...ready() }]];
  },
  onkey(k, go) { if (S.file) return; if (k === "ArrowUp") go(() => stepBand(1)); else if (k === "ArrowDown") go(() => stepBand(-1)); },
};

// ---------------------------------------------------------------- Multi-band Scan
let mGroup = 0, mRes = {}, mNow = -1, mStop = false, mView = "list", mWide = {}, mCtl = null;
let mZoom = null, mFine = null, mTimer, mFineCtl = null; // the part zoomed in on, and its own closer sweep
VIEWS.multi = {
  device: true, // needs the NanoVNA itself, not a file
  title: "Multi-band Scan", needs: true,
  get chart() { return mView === "sweep"; },
  help: ["Good for fan dipoles, end-fed wires and verticals: see every band of a group together. Click a band to open it in Antenna Check.",
    "#BAND LIST", "Sweeps the bands one at a time and shows the best SWR and its frequency in each. This is the more exact view, because all the points go inside the bands.",
    "#SINGLE SWEEP", "One sweep from the lowest band of the group to the highest, on one chart, with every band shaded. It also shows what the antenna does between bands. Click the chart to move the marker.",
    "#ZOOMING IN", "Turn the mouse wheel over the chart to zoom in or out at the mouse. Hold Shift and turn it, or hold the right mouse button and drag, to move left or right. When you stop, the NanoVNA measures the part you are looking at again, with points closer together. WHOLE RANGE goes back.",
    "Over a wide group such as VHF / UHF the points are far apart, so a very narrow dip can be missed. Each part uses the calibration that covers it; bands without one are marked."],
  enter() { mRes = {}; mWide = {}; mZoom = mFine = null; }, leave() { mStop = true; mCtl?.abort(); this.dropFine(); },
  list: () => S.bands.filter((b) => b.group === mGroup),
  range() { const l = this.list(); return mView === "sweep" ? this.span() : [l[0].lo, l[0].hi]; },
  span() { const l = this.list(), lo = Math.min(...l.map((b) => b.lo)), hi = Math.max(...l.map((b) => b.hi)), m = (hi - lo) / 100; return [lo - m, hi + m]; },
  tabs() { return S.groups.map((g, i) => h("button", { role: "tab", "aria-selected": String(i === mGroup), disabled: mNow >= 0 || busy, onclick: () => { if (i === mGroup) return; mGroup = i; mRes = {}; mWide = {}; mZoom = null; this.dropFine(); marker = null; this.open(mView); } }, g)); },
  views() { return [["list", "BAND LIST"], ["sweep", "SINGLE SWEEP"]].map(([k, t]) => h("button.key", { className: "key" + (k === mView ? " main" : ""), "aria-pressed": String(k === mView), disabled: mNow >= 0 || busy, onclick: () => { if (k !== mView) this.open(k); } }, t)); },
  open(k) { mView = k; last = null; show("multi", true); if (k === "sweep" && !mWide.s11 && S.connected) this.sweepAll(); },
  mount() {
    if (mView === "sweep") {
      const pane = chartPane([h("button.key", { title: "Change the SWR scale", onclick: () => { scale = { 4: 10, 10: 2, 2: 4 }[scale]; show("multi", true); } }, `SWR 1–${scale}`), h("button.key", { id: "mfull", hidden: !mZoom, title: "Show every band again", onclick: () => this.zoomTo(null) }, "WHOLE RANGE"), this.views()], []);
      const plot = pane.querySelector("#plot");
      plot.addEventListener("wheel", (e) => this.wheel(e), { passive: false });
      // Right button held down and dragged: slide along while zoomed in
      plot.addEventListener("contextmenu", (e) => e.preventDefault());
      plot.addEventListener("pointerdown", (e) => {
        if (e.button !== 2 || !mZoom || !geo) return;
        e.preventDefault(); plot.setPointerCapture(e.pointerId); plot.classList.add("panning");
        const x0 = e.clientX, [a0, b0] = mZoom, [lo, hi] = this.span(), w = b0 - a0;
        const move = (m) => { const p = Math.max(lo, Math.min(hi - w, a0 - (m.clientX - x0) / geo.pw * w)); this.zoomTo([p, p + w]); };
        const end = () => { plot.classList.remove("panning"); plot.removeEventListener("pointermove", move); plot.removeEventListener("pointerup", end); plot.removeEventListener("pointercancel", end); };
        plot.addEventListener("pointermove", move); plot.addEventListener("pointerup", end); plot.addEventListener("pointercancel", end);
      });
      pane.append(h("div.chips", { id: "chips" })); return pane;
    }
    return h("div.wide", h("div.tabs", this.tabs(), h("div.tools", this.views())),
      h("div.list", this.list().map((b) => {
        const r = mRes[b.id], cv = r?.s11 ? h("canvas") : null; if (cv) { sparkline(cv, r.s11, set().ref); cv.spark = { s11: r.s11, f0: b.lo, f1: b.hi }; }
        const v = mNow === b.id ? h("span.acc", "scanning…") : !r ? h("span.muted", "–") : r.swr >= 5 ? h("span.warn", "HIGH") : h("span", { className: r.swr <= 1.5 ? "good" : r.swr > 2 ? "warn" : "" }, `${fSwr(r.swr)}  ·  ${fFreq(r.f)}`);
        return h("button.item", { onclick: () => { if (mNow < 0) setBand(b.id); } }, h("strong", b.name), h("span.muted", `${(b.lo / 1e6).toFixed(3)} to ${(b.hi / 1e6).toFixed(3)} MHz`), h("span.end", cv, h("span", { style: "width:96px" }, r && r.swr < 5 && r.cal.kind === "ok" ? stars(r.swr) : null), r && r.cal.kind !== "ok" ? h("span.warn", r.cal.kind === "h4" ? "NanoVNA cal" : "no cal") : null, h("span", { style: "min-width:170px;text-align:right" }, v)));
      })), h("p.note", mNow >= 0 ? "Scanning, one band at a time…" : "Best SWR and its frequency in each band. Press SCAN to measure."));
  },
  // Best reading of each band inside the single sweep
  best() {
    const s = mWide; if (!s.s11) return [];
    return this.list().sort((p, q) => p.lo - q.lo).map((b) => {
      const i0 = indexOf(s, b.lo), i1 = indexOf(s, b.hi); let i = i0;
      for (let k = i0; k <= i1; k++) if (swrOf(s.s11[k], set().ref) < swrOf(s.s11[i], set().ref)) i = k;
      const kinds = s.segs.filter((g) => g.to >= i0 && g.from <= i1).map((g) => g.cal);
      return { b, i, swr: swrOf(s.s11[i], set().ref), f: freqOf(s, i), cal: kinds.find((c) => c.kind === "none") || kinds.find((c) => c.kind === "h4") || kinds[0] };
    });
  },
  opts() { const [a, b] = mZoom || this.span(); return { kind: "swr", scale, z0: set().ref, mk: markIndex(), view: mZoom, bands: this.list().filter((q) => q.hi > a && q.lo < b) }; },
  follow(s) { // the marker starts at the best SWR on screen
    const [a, b] = mZoom || [s.f0, s.f1], i1 = indexOf(s, b); let i = indexOf(s, a);
    for (let k = i; k <= i1; k++) if (swrOf(s.s11[k], set().ref) < swrOf(s.s11[i], set().ref)) i = k;
    return freqOf(s, i);
  },
  wheel(e) {
    if (e.ctrlKey || !mWide.s11 || !geo) return; // Ctrl and the wheel resizes the whole window
    e.preventDefault();
    const [lo, hi] = this.span(), [a, b] = mZoom || [lo, hi], x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    const px = (v) => Math.max(-240, Math.min(240, v * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 240 : 1)));
    const side = e.shiftKey ? px(e.deltaY || e.deltaX) : Math.abs(e.deltaX) > Math.abs(e.deltaY) ? px(e.deltaX) : 0;
    let w = b - a, p = a;
    if (side) p += side / 800 * w;
    else {
      const r = Math.max(0, Math.min(1, (x - geo.L) / geo.pw)), f = a + r * w;
      w = Math.max(1e5, Math.min(hi - lo, w * Math.exp(px(e.deltaY) * .0022))); p = f - r * w;
    }
    p = Math.max(lo, Math.min(hi - w, p)); this.zoomTo(w > (hi - lo) * .995 ? null : [p, p + w]);
  },
  zoomTo(z) {
    if (String(z) === String(mZoom)) return;
    mZoom = z; mFineCtl?.abort(); clearTimeout(mTimer); $("mfull").hidden = !z;
    if (marker != null && z && (marker < z[0] || marker > z[1])) marker = null;
    this.update(); if (z) mTimer = setTimeout(() => this.refine(), 350); else mFine = null;
  },
  dropFine() { mFineCtl?.abort(); mFineCtl = mFine = null; clearTimeout(mTimer); },
  async refine() {
    if (!mZoom || !mWide.s11 || busy || !S.connected) return;
    const me = mFineCtl = new AbortController(), [f0, f1] = mZoom, [lo, hi] = this.span();
    try {
      const r = await api("wide", { f0, f1, points: f1 - f0 > .45 * (hi - lo) ? 1601 : 801 }, me.signal); if (mFineCtl !== me || me.signal.aborted) return;
      const c = r.segs.map((g) => g.cal); r.cal = c.find((q) => q.kind === "none") || c.find((q) => q.kind === "h4") || c[0]; mFine = r;
      if (vName === "multi") this.update();
    } catch (e) { if (e.name !== "AbortError" && !me.signal.aborted) { toast(e.message, true); await refresh().catch(() => {}); if (!S.connected) lost(); } }
  },
  update() {
    if (mView !== "sweep") return;
    last = !mWide.s11 ? null : mZoom && mFine && mFine.f0 <= mZoom[0] && mFine.f1 >= mZoom[1] ? mFine : mWide;
    markBoxes();
    put("chips", this.best().map(({ b, i, swr, f, cal }) => h("button", { title: "Open in Antenna Check", onclick: () => { if (!busy) setBand(b.id); } }, h("strong", b.name),
      h("span", { className: swr >= 5 ? "warn" : swr <= 1.5 ? "good" : swr > 2 ? "warn" : "" }, swr >= 5 ? "HIGH" : fSwr(swr)), h("small", swr >= 5 ? "–" : fFreq(f)), cal.kind !== "ok" && h("small.warn", cal.kind === "h4" ? "NanoVNA cal" : "no cal"))));
    paint(last ? this.opts() : { empty: mCtl ? "Sweeping the whole range…" : "Press SCAN to sweep the whole range." }); // last: the rows above set its size
    tipSync(); // the value by the mouse belongs to the graph just drawn
  },
  async sweepAll() {
    const me = mCtl = new AbortController(), [f0, f1] = this.span(); this.dropFine(); mWide = {}; last = null; marker = null; busy = true; show("multi", true);
    const r = await once("wide", { f0, f1, points: 1601 }, me.signal);
    if (mCtl !== me) return;
    mCtl = null; if (me.signal.aborted) return;
    if (r) {
      mWide = r; const c = this.best().map((q) => q.cal), bad_ = c.find((q) => q.kind === "none") || c.find((q) => q.kind === "h4");
      r.cal = bad_ || { kind: "ok", name: [...new Set(c.map((q) => q.name))].join(" + ") };
    }
    if (vName === "multi") { show("multi", true); this.refine(); }
  },
  async scanList() { mRes = {}; mStop = false; for (const b of this.list()) { mNow = b.id; show("multi", true); const r = await once("multi", { band: b.id }); if (mStop || !r) break; mRes[b.id] = r; } mNow = -1; if (vName === "multi") show("multi", true); },
  keys() {
    if (mView !== "sweep") return [["SCAN", () => this.scanList(), { main: true, disabled: mNow >= 0 }]];
    const n = slug(S.groups[mGroup]) + "-sweep", no = { disabled: !mWide.s11 }, part = () => n + (last === mFine ? "-zoom" : "");
    return [["SCAN", () => this.sweepAll(), { main: true }], null, ["S1P", () => exportAs("s1p", last, part()), no], ["CSV", () => exportAs("csv", last, part()), no],
      ["REPORT", () => report(last, this.opts(), part(), S.groups[mGroup] + " in a single sweep", this.best().map((q) => [q.b.name, q.swr >= 5 ? "HIGH" : `${fSwr(q.swr)} at ${fFreq(q.f)}`, q.swr <= 1.5 ? "good" : q.swr > 2 ? "warn" : ""])), no]];
  },
};

// ---------------------------------------------------------------- Tune Mode
const STEPS = [100, 1e3, 1e4, 1e5, 1e6]; let tStep = 2, tBest = 0, tHist = [], tWhen = [];
VIEWS.tune = {
  device: true, // needs the NanoVNA itself, not a file
  title: "Tune Mode", needs: true,
  help: ["One frequency, measured live: for adjusting a tuner, a matching network or a whip while you watch.", "Type the frequency, or move it by the step with − and + (or the up and down arrows). The white line on the meter is the best SWR since you arrived at this frequency."],
  enter() { tBest = 0; tHist = []; tWhen = []; },
  range: () => [set().tuneF, set().tuneF],
  job: () => ({ f0: set().tuneF, f1: set().tuneF, points: 21, avg: 1 }),
  async go(f) { f = Math.round(Math.max(5e4, Math.min(1.5e9, f))); tBest = 0; tHist = []; tWhen = []; await save({ tuneF: f }); drawSide(); show("tune", true); restart(); },
  sweep(s) { const n = s.s11.length, g = s.s11.reduce((a, q) => [a[0] + q[0] / n, a[1] + q[1] / n], [0, 0]); s.g = g; s.v = swrOf(g, set().ref); if (s.v < 50 && (!tBest || s.v < tBest)) tBest = s.v; tHist.push(s.v); tWhen.push(Date.now()); if (tHist.length > 240) { tHist.shift(); tWhen.shift(); } },
  mount() {
    return [h("div.left", h("div.hero", h("div", h("label", "SWR"), h("div.num", { id: "swr" })), h("div.side", { id: "tag" })),
      h("div.row", h("span", "FREQUENCY (MHz)"), freqField("tf", set().tuneF, (f) => this.go(f))),
      h("div.row", h("span", "STEP"), h("select.field.plain", { onchange: (e) => { tStep = +e.target.value; e.target.blur(); } }, STEPS.map((s, i) => h("option", { value: i, selected: i === tStep }, fFreq(s, 0))))),
      row("IMPEDANCE", "tz", "", "IMPEDANCE"), row("SERIES L / C", "lc", "", "SERIES L / C"), row("RETURN LOSS", "trl", "", "RETURN LOSS"), row("|Z|", "tm", "", "|Z|"), row("PHASE", "tp", "", "PHASE"), row("Q", "tq", "", "Q")),
    h("div.right", h("div.meter", h("span.lbl", "SWR METER"), h("div.bar", { id: "bar" })), h("span.lbl", { style: "padding:0 24px 4px" }, "SWR OVER TIME"), h("div.plot", h("canvas", { id: "hist", style: "cursor:default" })))];
  },
  update() {
    const s = last, num = $("swr"); if (!num) return; drawKeys();
    const X = (v) => Math.min(1, (v - 1) / (v + 1) * 2) * 100, ok = s && s.v < 50;
    num.className = "num" + (ok ? "" : " word"); num.textContent = !s ? (sweepErr || (paused ? "Paused" : "Measuring…")) : ok ? fSwr(s.v) : "No load";
    const v = ok && verdict(s.v); put("tag", ok && [h("div.tag", { className: "tag " + v[1] }, v[0]), tBest && h("div.muted", "best " + fSwr(tBest)), s.cal.kind === "ok" ? stars(s.v) : h("span.warn", s.cal.kind === "h4" ? "NanoVNA cal" : "no cal")]);
    const z = ok && zOf(s.g), m = z && Math.hypot(...z), lc = z && fLC(z[1], set().tuneF);
    put("tz", z ? fZ(z) : "–"); put("lc", lc ? lc[1] : "–"); put("lc-l", lc ? lc[0] : "SERIES L / C"); $("lc-r").dataset.tip = lc ? lc[0] : "SERIES L / C"; put("trl", z ? rlOf(s.g, set().ref).toFixed(1) + " dB" : "–"); put("tm", z ? cap(m, 1) + " Ω" : "–"); put("tp", z ? cap(Math.atan2(z[1], z[0]) * 180 / Math.PI, 1) + "°" : "–"); put("tq", z ? Math.min(999, Math.abs(z[1]) / Math.max(z[0], .01)).toFixed(2) : "–");
    put("bar", ok && h("i", { style: `width:${X(s.v)}%;background:var(--${s.v <= 1.5 ? "good" : s.v <= 2 ? "accent" : "warn"})` }), tBest && h("u", { style: `left:${X(tBest)}%` }), [1, 1.5, 2, 3].map((t) => h("span", { style: `left:${X(t)}%` }, t === 3 ? "3+" : String(t))));
    const cv = $("hist"), r = devicePixelRatio || 1, w = cv.clientWidth, hh = cv.clientHeight, c = cv.getContext("2d"), p = palette(); cv.width = w * r; cv.height = hh * r; c.scale(r, r);
    const y = (q) => hh - 20 - (Math.min(4, q) - 1) / 3 * (hh - 40); c.font = `14px ${FONT}`;
    for (const t of [1, 1.5, 2, 3, 4]) { c.fillStyle = t === 2 ? p.limit : p.rule; c.fillRect(58, y(t), w - 82, 1); c.fillStyle = p.muted; c.textAlign = "right"; c.fillText(t === 4 ? "4+" : t, 48, y(t) + 5); }
    c.strokeStyle = p.trace; c.lineWidth = 2.5; c.beginPath(); tHist.forEach((q, i) => { const x = 58 + i / 239 * (w - 82); i ? c.lineTo(x, y(q)) : c.moveTo(x, y(q)); }); c.stroke();
  },
  keys() { return [["−", () => this.go(set().tuneF - STEPS[tStep]), { title: "Down arrow" }], ["+", () => this.go(set().tuneF + STEPS[tStep]), { title: "Up arrow" }], ["USE " + band().name + " TARGET", () => this.go(target())], null, pauseKey()]; },
  onkey(k, go) { if (k === "ArrowUp" || k === "+") go(() => this.go(set().tuneF + STEPS[tStep])); else if (k === "ArrowDown" || k === "-") go(() => this.go(set().tuneF - STEPS[tStep])); },
};

// ---------------------------------------------------------------- Cable Check
let cab = null, cabBusy = false;
const vfNow = () => set().customVf || S.coax[set().coax].vf;
const len = (m, other) => (set().metres !== !!other) ? [m.toFixed(m < 10 ? 2 : 1), "m"] : [(m * 3.28084).toFixed(m * 3.28084 < 10 ? 2 : 1), "ft"];
const coaxPicker = (then) => [h("select.field", { onchange: async (e) => { const v = +e.target.value; await save(v < 0 ? { customVf: vfNow() } : { coax: v, customVf: 0 }); drawSide(); then(); } }, S.coax.map((c, i) => h("option", { value: i, selected: !set().customVf && i === set().coax }, `${c.name}  (VF ${c.vf.toFixed(2)})`)), h("option", { value: -1, selected: !!set().customVf }, "Custom VF"))];
VIEWS.cable = {
  device: true, // needs the NanoVNA itself, not a file
  title: "Cable Check", needs: true,
  help: ["Connect the coax to PORT 1 and leave the far end open, with nothing on it. Choose the coax and press MEASURE.", "Length comes from the coax's velocity factor, so the right type matters. If you don't know it, measure it with Coax Test.",
    "Loss is one way through the whole run. If the far end reads as a short, the length shown is the distance to it: look for a short or a crushed spot there.", "Needs the HF calibration. VHF / UHF makes short cables more exact and adds loss at those bands; LoRa / 33cm adds 868 and 915 MHz. For 23cm, calibrate it under One band only."],
  range: () => [1.5e6, 31e6],
  mount() {
    const c = cab?.cable, m = c ? 299792458 * vfNow() * c.delay / 2 : 0, good = c?.valid && !c.loaded && !c.alias, again = () => show("cable", true);
    const l = good && len(m), o = good && len(m, true), noCal = cab?.cal === "none";
    const note = noCal ? "Calibrate first: choose Calibrate, then HF all bands." : c?.loaded ? "Most of the signal is soaked up at the far end: an antenna or load is still connected. Disconnect it and measure again." : c?.alias ? "The cable is too long for this sweep to follow." : c?.short ? "The far end reads as a SHORT. The length is the distance to it." : c ? "" : "Connect the cable to PORT 1 and leave the far end open. Choose the coax, then press MEASURE.";
    return [h("div.left", h("div.hero", h("div", h("label", c?.short ? "DISTANCE TO THE SHORT" : "CABLE LENGTH"), cabBusy ? h("div.num.word", "Measuring…") : good ? h("div.num", l[0], h("small", l[1])) : h("div.num.word", { className: "num word warn" }, noCal ? "No calibration" : c?.loaded ? "Far end loaded" : c?.alias ? "Too long" : "–")), h("div.side", good && h("div.muted", o.join(" ")))),
      h("div.row", h("span", "COAX"), coaxPicker(again)),
      set().customVf ? h("div.row", h("span", "VELOCITY FACTOR"), h("input.field", { value: set().customVf.toFixed(2), onchange: async (e) => { const v = parseFloat(e.target.value); if (v >= .3 && v <= 1) { await save({ customVf: v }); drawSide(); } else toast("A velocity factor is between 0.30 and 1.00.", true); again(); } })) : null,
      h("div.row", h("span", "FAR END"), h("b", { className: c?.short ? "warn" : "" }, good ? (c.short ? "SHORT" : "OPEN") : "–")),
      h("div.row", h("span", "DELAY (ONE WAY)"), h("b", good ? (c.delay / 2 * 1e9).toFixed(1) + " ns" : "–")),
      note && h("p.note", { className: "note" + (c || noCal ? " warn" : "") }, note), cab && cab.cal !== "none" && cab.rough && h("p.note.warn", ((r) => r.length > 8 ? "These readings use the calibration stored on the NanoVNA. Calibrate here for better accuracy." : `Rough, because it uses the NanoVNA's own calibration: ${r.join(", ")}. Calibrate here for better accuracy.`)(cab.table.filter((t) => t.rough).map((t) => t.name)))),
    h("div.wide.losses", h("table", h("thead", h("tr", h("th", "Band"), h("th", "MHz"), h("th", "Loss"), h("th", set().metres ? "per 100 m" : "per 100 ft"))), h("tbody", (cab?.table || []).map((t) => h("tr", h("td", t.name), h("td", (t.f / 1e6).toFixed(t.f < 1e8 ? 3 : 1)), h("td", { className: t.loss > 3 ? "warn" : "" }, t.loss < 0 ? "–" : t.loss.toFixed(2) + " dB"), h("td", t.loss < 0 || !good || m < .5 ? "–" : (t.loss * 100 / (set().metres ? m : m * 3.28084)).toFixed(2) + " dB"))))), !cab && h("p.note.muted", "Loss for every band appears here after MEASURE."))];
  },
  keys: () => [[set().metres ? "SHOW FEET" : "SHOW METERS", async () => { await save({ metres: !set().metres }); show("cable", true); }], null, ["CSV", async () => {
    const m = 299792458 * vfNow() * cab.cable.delay / 2; const p = (v) => v < 0 ? "" : v.toFixed(3);
    const lines = [["Length (m)", m.toFixed(3)], ["Velocity factor", vfNow()], ["Far end", cab.cable.short ? "short" : "open"], [], ["Band", "Frequency (Hz)", "Loss (dB)"], ...cab.table.map((t) => [t.name, t.f, p(t.loss)])];
    try { savedTo(await api("savecsv", { name: (S.demo ? "DEMO-" : "") + "cable-loss", text: lines.map((l) => l.join(",")).join("\r\n") + "\r\n" })); } catch (e) { toast(e.message, true); }
  }, { disabled: !cab || cab.cal === "none" }], ["MEASURE", async () => { cabBusy = true; show("cable", true); const r = await once("cable", {}); cabBusy = false; if (r) cab = r; if (vName === "cable") show("cable", true); }, { main: true }]],
};

// ---------------------------------------------------------------- TDR
let tdr = null, tdrBusy = false, tdrView = "z", tdrMk = null;
const TDR_RANGES = [[15.24, "50 ft · 15 m"], [30.48, "100 ft · 30 m"], [100.58, "330 ft · 100 m"], [304.8, "1000 ft · 300 m"]];
const TDR_WINDOWS = [["NORMAL", 6], ["SHARP", 0], ["SMOOTH", 13]];
const tdrM = (i) => i * tdr.dt * vfNow() * 299792458;              // sample to meters along the line
const tdrKind = (f) => ({ short: "Short", open: "Open end", change: `${Math.round(f.zto)} Ω from here`, bump: "Bump", echo: "Echo" })[f.kind];
const tdrWhat = (f) => ({ short: "the line is shorted or crushed here", open: "the end of the line, or a break",
  change: `impedance changes from ${Math.round(f.zfrom)} to ${Math.round(f.zto)} Ω: a different coax, or a bad adapter`,
  bump: `return loss ${(-20 * Math.log10(Math.max(Math.abs(f.peak), 1e-4))).toFixed(1)} dB: a connector, a splice, or damage`,
  echo: "beyond the end of the line: the pulse bouncing back and forth, not more coax" })[f.kind];
const tdrEnd = () => tdr?.features?.find((f) => f.kind === "short" || f.kind === "open") || tdr?.features?.filter((f) => f.kind !== "echo").pop() || null;
VIEWS.tdr = {
  title: "TDR", needs: true,
  help: ["Time-domain reflectometry: what a short pulse sent down the coax would bring back, worked out from a sweep. It shows where along the line the impedance changes, and where there are faults.",
    "Connect the coax to PORT 1. Choose its type, so distances come out right, and a range a little longer than the line. Then press MEASURE.",
    "IMPEDANCE shows the line's impedance along its length: flat at 50 Ω for good 50 Ω coax, down to 0 at a short, up high at an open end. REFLECTION shows each place that sends some of the pulse back.",
    "Longer ranges see farther but less sharply. WINDOW: SHARP tells close things apart, SMOOTH rings least. ECHO in the list means past the end of the line: the pulse bouncing back and forth. Calibrate TDR for the truest impedances."],
  mount() {
    const r = tdr, again = () => show("tdr", true), noCal = r && r.cal.kind === "none", far = tdrEnd();
    const cv = h("canvas", { id: "tdrplot", "aria-label": "TDR chart. Left and right arrow keys move the marker." });
    const pick = (e) => { if (!tdr || !cv.geo) return; const b = cv.getBoundingClientRect(), g = cv.geo; tdrMk = Math.max(0, Math.min(tdr.z.length - 1, Math.round((e.clientX - b.left - g.L) / g.pw * (tdr.z.length - 1)))); this.update(); };
    cv.addEventListener("pointerdown", (e) => { cv.setPointerCapture(e.pointerId); pick(e); });
    cv.addEventListener("pointermove", (e) => { if (e.buttons) pick(e); });
    const sel = (opts, cur, on) => h("select.field", { onchange: (e) => on(e.target.value) }, opts.map(([v, t]) => h("option", { value: v, selected: v === cur }, t)));
    return [h("div.left", h("div.hero", h("div", h("label", far ? (far.kind === "short" ? "SHORT AT" : far.kind === "open" ? "LINE ENDS AT" : "FARTHEST CHANGE AT") : "TDR"),
          tdrBusy ? h("div.num.word", "Measuring…") : far ? h("div.num", ...len(tdrM(far.i)).map((t, k) => k ? h("small", " " + t) : t)) : h("div.num.word", r ? "Nothing found" : "–"))),
        h("div.row", h("span", "COAX"), coaxPicker(() => { again(); })),
        h("div.row", h("span", "RANGE"), sel(TDR_RANGES.map(([m, t]) => [String(m), t]), String(set().tdrRange), async (v) => { await save({ tdrRange: +v }); again(); })),
        h("div.row", h("span", "WINDOW"), sel(TDR_WINDOWS.map(([t], i) => [String(i), t]), String(set().tdrWin), async (v) => { await save({ tdrWin: +v }); again(); })),
        h("div.list.tdrlist", (r?.features || []).map((f) => h("button.item", { onclick: () => { tdrMk = f.i; this.update(); }, title: tdrWhat(f) },
          h("b", len(tdrM(f.i)).join(" ")), h("span", { className: f.kind === "short" || f.kind === "open" ? "warn" : f.kind === "echo" ? "muted" : "" }, tdrKind(f))))),
        noCal ? h("p.note.warn", "Not calibrated: distances are right, but impedances aren't. Choose Calibrate, then TDR.")
          : r && r.cal.kind === "h4" ? h("p.note.warn", "Uses the calibration stored on the NanoVNA. For the truest impedances, calibrate DipDesk's TDR range.")
          : r ? h("p.note", `${r.file ? "Used" : "Swept"} ${r.points} points to ${(r.fmax / 1e6).toFixed(0)} MHz${r.file ? " from " + r.file : ""}. Tells apart things about ${len(299792458 * vfNow() / (2 * r.fmax) * [1.5, 1, 2][set().tdrWin]).join(" ")} apart.`) : h("p.note", "Press MEASURE.")),
      h("div.right", h("div.tabs", { id: "tabs" }, [["z", "Impedance"], ["imp", "Reflection"]].map(([k, t]) => h("button", { role: "tab", "aria-selected": String(k === tdrView), onclick: () => { tdrView = k; again(); } }, t))),
        h("div.plot", cv), h("div.marks", { id: "marks" }))];
  },
  update() {
    const cv = $("tdrplot"); if (!cv) return;
    const r = devicePixelRatio || 1, w = cv.clientWidth, hh = cv.clientHeight; if (!w || !hh) return;
    cv.width = w * r; cv.height = hh * r; const c = cv.getContext("2d"); c.scale(r, r);
    const p = palette();
    if (!tdr) { c.fillStyle = p.bg; c.fillRect(0, 0, w, hh); c.fillStyle = p.muted; c.font = `18px ${FONT}`; c.textAlign = "center"; c.fillText(tdrBusy ? "Measuring…" : "Press MEASURE", w / 2, hh / 2); cv.geo = null; put("marks"); return; }
    const ft = !set().metres, k = ft ? 3.28084 : 1;
    cv.geo = drawTdr(c, w, hh, p, tdr, { view: tdrView, dmax: tdrM(tdr.z.length - 1) * k, unit: ft ? "ft" : "m", mk: tdrMk ?? tdrEnd()?.i, feats: tdr.features });
    cv.tdr = { at: (x) => Math.round((x - cv.geo.L) / cv.geo.pw * (tdr.z.length - 1)) };
    const i = tdrMk ?? tdrEnd()?.i ?? 0, z = tdr.z[i];
    put("marks", box("DISTANCE", len(tdrM(i)).join(" ")), box("IMPEDANCE", z >= 1000 ? "> 1 kΩ" : z.toFixed(1) + " Ω"), box("REFLECTION HERE", tdr.imp[i].toFixed(3)),
      box("RETURN LOSS HERE", (-20 * Math.log10(Math.max(Math.abs(tdr.imp[i]), 1e-4))).toFixed(1) + " dB"), box("TIME, ONE WAY", (i * tdr.dt * 1e9).toFixed(2) + " ns"));
  },
  onkey(key, go) { if (!tdr) return; if (key === "ArrowLeft" || key === "ArrowRight") go(() => { tdrMk = Math.max(0, Math.min(tdr.z.length - 1, (tdrMk ?? 0) + (key === "ArrowLeft" ? -1 : 1) * Math.max(1, Math.round(tdr.z.length / 400)))); this.update(); }); },
  keys() {
    return [[set().metres ? "SHOW FEET" : "SHOW METERS", async () => { await save({ metres: !set().metres }); show("tdr", true); }], null,
      ["CSV", async () => {
        const lines = [["Distance (m)", "Time one way (ns)", "Impedance (ohm)", "Reflection"], ...tdr.z.map((z, i) => [tdrM(i).toFixed(3), (i * tdr.dt * 1e9).toFixed(3), z.toFixed(2), tdr.imp[i].toFixed(4)])];
        try { savedTo(await api("savecsv", { name: (S.demo ? "DEMO-" : "") + "tdr", text: `# Velocity factor ${vfNow()}\r\n` + lines.map((l) => l.join(",")).join("\r\n") + "\r\n" })); } catch (e) { toast(e.message, true); }
      }, { disabled: !tdr }],
      ["MEASURE", async () => {
        tdrBusy = true; show("tdr", true);
        const r = await once("tdr", { range: set().tdrRange, vf: vfNow(), beta: TDR_WINDOWS[set().tdrWin][1] });
        tdrBusy = false; if (r) { tdr = r; tdrMk = null; } if (vName === "tdr") show("tdr", true);
      }, { main: true }]];
  },
};

// ---------------------------------------------------------------- Coax Test
let cx = { step: 0, len: "" };
VIEWS.coax = {
  device: true, // needs the NanoVNA itself, not a file
  title: "Coax Test", needs: true,
  help: ["Measures a cable's impedance (Z0) and, if you know its real length, its velocity factor (VF). Handy for unmarked coax and home-made lines.", "It measures with the far end open, then shorted: Z0 is the square root of Z open times Z short, so it needs no length or VF. Needs the HF calibration, and VHF / UHF for short cables.", "USE VF saves the measured velocity factor for Cable Check."],
  range: () => [1.5e6, 31e6], enter() { cx = { step: 0, len: cx.len }; },
  metres: () => { const v = parseFloat(cx.len); return v > 0 ? (set().metres ? v : v / 3.28084) : 0; },
  mount() {
    const u = set().metres ? "m" : "ft";
    if (cx.step < 2) return h("div.wiz", h("div.body", h("span.lbl", `STEP ${cx.step + 1} OF 2`), h("h2", cx.busy ? "Measuring…" : cx.step ? "Now put a SHORT on the far end" : "Leave the far end OPEN"),
      h("p", cx.step ? "Use a shorting plug, or tie the center pin to the shield. Then press MEASURE." : "Connect the cable to PORT 1 and leave the far end open, with nothing on it. Then press MEASURE."),
      cx.step === 0 && h("div.row", { style: "padding-left:0" }, h("span", `CABLE LENGTH (${u}), IF YOU KNOW IT`), h("input.field", { value: cx.len, placeholder: "optional", oninput: (e) => { cx.len = e.target.value.replace(",", "."); } })), cx.err && h("div.box", cx.err)));
    const lm = this.metres(), vf = lm && cx.delay ? 2 * lm / (299792458 * cx.delay) : 0, odd = vf && (vf < .3 || vf > 1); cx.vf = odd ? 0 : vf;
    return h("div.left", h("div.hero", h("div", h("label", "IMPEDANCE (Z0)"), cx.z0 ? h("div.num", cx.z0.toFixed(cx.z0 < 100 ? 1 : 0), h("small", "Ω")) : h("div.num.word.warn", "Couldn't tell"))),
      h("div.row", h("span", "VELOCITY FACTOR"), h("b", { className: odd ? "warn" : "acc" }, vf ? vf.toFixed(2) : "enter a length")), h("div.row", h("span", `LENGTH (YOURS, ${u})`), h("input.field", { value: cx.len, onchange: (e) => { cx.len = e.target.value.replace(",", "."); show("coax", true); } })), h("div.row", h("span", "DELAY (ONE WAY)"), h("b", (cx.delay / 2 * 1e9).toFixed(1) + " ns")),
      h("p.note", { className: "note" + (odd || !cx.z0 ? " warn" : "") }, !cx.z0 ? "Try a longer cable, or check both ends." : odd ? "That velocity factor is unlikely (real coax is about 0.60 to 0.95): check the length you entered." : "Most coax is 50 or 75 Ω; twin-lead and ladder line are higher."), cx.cal === "h4" && h("p.note.warn", "Measured with the calibration stored on the NanoVNA. Calibrate HF here for better accuracy."));
  },
  async measure() { cx.busy = true; cx.err = ""; show("coax", true); busy = true; drawKeys(); try { const r = await api("coax", { step: cx.step ? "short" : "open" }); if (cx.step) { cx.z0 = r.z0; cx.step = 2; } else { cx.delay = r.cable.delay; cx.cal = r.cal; cx.step = 1; } } catch (e) { cx.err = e.message; } busy = false; cx.busy = false; if (vName === "coax") show("coax", true); },
  keys() { return cx.step < 2 ? [cx.step === 1 && ["BACK", () => { cx.step = 0; cx.err = ""; show("coax", true); }], null, ["MEASURE", () => this.measure(), { main: true }]].filter((x) => x !== false) : [["MEASURE AGAIN", () => { cx = { step: 0, len: cx.len }; show("coax", true); }], null, cx.vf ? ["USE VF " + cx.vf.toFixed(2), async () => { await save({ customVf: +cx.vf.toFixed(2) }); show("cable"); }, { main: true }] : null].filter((x, i) => x || i === 1); },
};

// ---------------------------------------------------------------- Filter / S21
let fS11 = true;
VIEWS.filter = {
  title: "Filter / S21", needs: true, chart: true,
  help: ["Measures what passes from PORT 1 to PORT 2: filters, duplexers, attenuators, cable loss, chokes.", "Connect the input to PORT 1 and the output to PORT 2. The screen works out the filter type, its −3 dB points and the loss.",
    "#CALIBRATION", "For accurate gain, calibrate the range with “Include PORT 2” ticked. That adds a THRU step: a cable joining the two ports.", "#AMPLIFIERS", "Never feed an amplifier's output into PORT 2 without an attenuator: it can damage the NanoVNA."],
  range: () => S.file ? fileSpan() : [set().filterLo, set().filterHi], follow: (s) => s.filter.kind === "band-stop" ? s.filter.minF : s.filter.peakF,
  job() { const [f0, f1] = this.range(); return { f0, f1, points: S.file ? Math.min(6401, Math.max(set().points, S.file.points)) : set().points, avg: S.file ? 1 : set().avg, s21: true }; },
  tabs: () => h("button", { role: "tab", "aria-selected": "true" }, "S21 gain"),
  mount() {
    const ap = async (lo, hi) => { if (hi - lo < 1000) return toast("The high end must be above the low end.", true); marker = null; if (S.file) fileRange = [lo, hi]; else await save({ filterLo: lo, filterHi: hi }); show("filter", true); restart(); };
    const [lo, hi] = this.range();
    return [h("div.left", h("div.hero", { "data-tip": "LOOKS LIKE" }, h("div", h("label", "LOOKS LIKE"), h("div.num.word", { id: "fk" }, "–"), h("div.muted", { id: "fs" }))), row("INSERTION LOSS", "fl", "", "INSERTION LOSS"), row("−3 dB, LOW SIDE", "f1", "", "−3 dB, LOW SIDE"), row("−3 dB, HIGH SIDE", "f2", "", "−3 dB, HIGH SIDE"), row("WIDTH", "fw", "", "WIDTH"), row("CENTER", "fc", "", "CENTER"), row("Q", "fq", "", "Q (FILTER)"), row("DEEPEST", "fd", "", "DEEPEST"), h("p.note.warn", { id: "fn" })),
      chartPane([h("label", h("input", { type: "checkbox", checked: fS11, onchange: (e) => { fS11 = e.target.checked; V.update(); } }), " S11"), freqField("flo", lo, (f) => ap(f, this.range()[1]), "field.plain"), "to", freqField("fhi", hi, (f) => ap(this.range()[0], f), "field.plain"), "MHz", S.file && fileRange && h("button.key", { onclick: () => { fileRange = null; marker = null; show("filter", true); restart(); } }, "WHOLE FILE")])];
  },
  rows(f) { const has = !["none", "flat"].includes(f.kind), q = (v) => has && v ? fFreq(v) : "–"; return { fl: f.kind === "none" ? "–" : (-f.peakDb).toFixed(2) + " dB at " + fFreq(f.peakF), f1: q(f.loF), f2: q(f.hiF), fw: q(f.width), fc: q(f.centerF), fq: has && f.q ? f.q.toFixed(2) : "–", fd: f.minDb < -75 ? "below −75 dB" : `${cap(f.minDb, 1)} dB at ${fFreq(f.minF)}` }; },
  names: { none: "No signal", flat: "Passes all", "low-pass": "Low-pass", "high-pass": "High-pass", "band-pass": "Band-pass", "band-stop": "Band-stop" },
  update() {
    const f = last?.filter; paint({ kind: "s21", mk: markIndex(), showS11: fS11, ref: last?.ref }); drawKeys(); if (!$("fk")) return;
    put("fk", f ? this.names[f.kind] : sweepErr || (paused ? "Paused" : "Sweeping…")); if (!f) { put("marks"); return; }
    put("fs", f.kind === "none" ? "Nothing arrives at PORT 2. Check both connections." : "in this range");
    for (const [k, v] of Object.entries(this.rows(f))) put(k, v);
    put("fn", S.file || last.cal.kind === "ok" && last.cal.thru ? "" : last.cal.kind === "h4" ? "Uses the calibration stored on the NanoVNA, which may not cover this range or PORT 2." : "No PORT 2 calibration for this range: gain is only rough. In Calibrate, choose a range that covers it and tick Include PORT 2.");
    const i = markIndex(), g = last.s21[i];
    put("marks", box("MARKER", fFreq(freqOf(last, i), 4)), box("S21 GAIN", cap(dbOf(g), 2) + " dB"), box("S21 PHASE", cap(Math.atan2(g[1], g[0]) * 180 / Math.PI, 1) + "°"), refAt(freqOf(last, i), "s21") && box("REFERENCE S21", cap(dbOf(refAt(freqOf(last, i), "s21")), 2) + " dB"), box("S11 SWR", fSwr(swrOf(last.s11[i], set().ref))), box("S11 IMPEDANCE", fZ(zOf(last.s11[i]))));
  },
  keys() { const [a, b] = this.range(), n = S.file ? S.file.name.replace(/\.[^.]*$/, "") + "-S21" : `S21-${(a / 1e6).toFixed(2)}-${(b / 1e6).toFixed(2)}MHz`; return [S.file ? ["OPEN FILE", openFile] : pauseKey(), null, ["S2P", () => exportAs("s2p", last, n), { ...ready(), title: "Touchstone with S11 and S21. The NanoVNA cannot measure S12 and S22, so they are zero." }], ["CSV", () => exportAs("csv", last, n), ready()], ["REPORT", () => { const r = this.rows(last.filter); report(last, { kind: "s21", mk: markIndex(), showS11: fS11, ref: last.ref }, n, "Filter: " + this.names[last.filter.kind].toLowerCase(), [["Insertion loss", r.fl], ["−3 dB, low side", r.f1], ["−3 dB, high side", r.f2], ["Width", r.fw], ["Center", r.fc], ["Q", r.fq], ["Deepest", r.fd]]); }, { main: true, ...ready() }]]; },
};

// ---------------------------------------------------------------- Loss / Gain (DipStick DT-2.0)
let lWide = false;
const fDb = (v) => { if (v > 0 && v <= 0.5) v = 0; const a = Math.abs(v); return a.toFixed(a < 9.95 ? 1 : 0) + " dB"; }; // a bare cable can read +0.1 dB: that is no loss, not gain
const thruFor = (lo, hi) => S.cals.filter((k) => k.hasThru && k.lo <= lo && k.hi >= hi);
VIEWS.loss = {
  title: "Loss / Gain", needs: true, chart: true,
  help: ["What gets from PORT 1 to PORT 2, in dB: 0 is everything, 20 dB down is a hundredth of the power, and above 0 is gain. For filters, attenuators, cable loss and chokes.",
    "Click the chart or use the arrow keys to move the marker. WIDE shows from a third of the band's frequency to three times it, and BAND ONLY the band itself. FILTER reads the curve for you on Filter / S21.",
    "#THRU", "The ports must be calibrated together once: in Calibrate, tick “Include PORT 2” and join PORT 1 to PORT 2 with the cables you will use, with nothing between them.",
    "The NanoVNA can't tell less than about 60 dB down from nothing, so a loss past that reads “at least 60 dB”."],
  // The band as Antenna Check sweeps it, or wide: a third of its middle to a little past three times it,
  // kept inside a calibration with the THRU step (the one that shows most of it), as DipStick does.
  range() {
    const b = band(), [vl, vh] = viewRange(b), m = (b.lo + b.hi) / 2;
    let lo = lWide ? m / 3 : vl, hi = lWide ? m * 3 + m / 8 : vh;
    lo = Math.max(1e4, lo); hi = Math.min(1.5e9, hi);
    const cs = thruFor(b.lo, b.hi), seen = (k) => Math.min(k.hi, hi) - Math.max(k.lo, lo);
    if (!S.file && cs.length && !cs.some((k) => k.lo <= lo && k.hi >= hi)) { const k = cs.sort((p, q) => seen(q) - seen(p) || (p.hi - p.lo) - (q.hi - q.lo))[0]; lo = Math.max(lo, k.lo); hi = Math.min(hi, k.hi); }
    return [lo, hi];
  },
  follow: () => { const b = band(); return (b.lo + b.hi) / 2; }, // until moved, the marker sits on the middle of the band
  job() { const [f0, f1] = this.range(), b = band(); return { f0, f1, points: set().points, avg: set().avg, s21: true, calLo: b.lo, calHi: b.hi }; },
  tabs: () => h("button", { role: "tab", "aria-selected": "true" }, "Loss / Gain"),
  mount() {
    return [h("div.left", h("div.hero", { "data-tip": "LOSS" }, h("div", h("label", { id: "lk" }, "LOSS"), h("div.num", { id: "lv" }, "–"), h("div.muted", { id: "ls" }))),
      row("LEAST LOSS", "lp", "", "LEAST LOSS"), row("MARKER", "lm", "", "MARKER"),
      h("div.row", { "data-tip": "BAND" }, h("span", "BAND"), h("select.field", { onchange: (e) => setBand(+e.target.value, true) }, bandOptions(set().band))),
      h("div.row", { "data-tip": "VIEW" }, h("span", "VIEW"), h("select.field", { onchange: (e) => this.wide(e.target.value === "1") }, h("option", { value: "0", selected: !lWide }, "Band"), h("option", { value: "1", selected: lWide }, "Wide"))),
      row("SWEEP RANGE", "lr", "", "SWEEP RANGE"), h("p.note.warn", { id: "ln" })),
    chartPane([])];
  },
  wide(on) { lWide = on; marker = null; last = null; show("loss", true); restart(); },
  update() {
    const [f0, f1] = this.range(), b = band(), cal = !!S.file || thruFor(b.lo, b.hi).length > 0;
    put("lr", `${(f0 / 1e6).toFixed(f0 < 1e8 ? 3 : 1)} to ${(f1 / 1e6).toFixed(f1 < 1e8 ? 3 : 1)} MHz`);
    put("ln", cal ? "" : last?.cal.kind === "h4" ? "No calibration here has the THRU step, so this uses the one stored on the NanoVNA: treat it as rough. In Calibrate, choose a range that covers this band and tick Include PORT 2." : "No calibration with the THRU step covers this band, so the readings are rough. In Calibrate, choose a range that covers it and tick Include PORT 2.");
    paint(last ? { kind: "loss", mk: markIndex(), band: b, ref: last.ref } : { empty: sweepErr || "Sweeping…" }); drawKeys();
    if (!last) { put("lv", "–"); put("ls", sweepErr || (paused ? "Paused" : "Sweeping…")); put("marks"); return; }
    const g = last.s21.map(dbOf), i = markIndex(), v = g[i]; let k = 0;
    g.forEach((q, j) => { if (q > g[k]) k = j; });
    const gain = v > 0.5, deep = v < -60, e = $("lv");
    put("lk", gain ? "GAIN" : deep ? "LOSS, AT LEAST" : "LOSS"); put("lv", fDb(deep ? -60 : v)); e.className = "num " + (!cal ? "muted" : gain || v >= -3 ? "good" : "");
    put("ls", "at " + fFreq(freqOf(last, i), 4));
    put("lp-l", g[k] > 0.5 ? "MOST GAIN" : "LEAST LOSS"); put("lp", `${g[k] < -60 ? "over 60 dB" : fDb(g[k])} at ${fFreq(freqOf(last, k))}`); put("lm", fFreq(freqOf(last, i), 4));
    const q = last.s21[i];
    const rq = refAt(freqOf(last, i), "s21");
    put("marks", box("MARKER", fFreq(freqOf(last, i), 4)), box("S21 GAIN", cap(v, 2) + " dB"), rq && box("REFERENCE S21", cap(dbOf(rq), 2) + " dB"), box("S21 PHASE", cap(Math.atan2(q[1], q[0]) * 180 / Math.PI, 1) + "°"), box("S11 SWR", fSwr(swrOf(last.s11[i], set().ref))), box("S11 IMPEDANCE", fZ(zOf(last.s11[i]))));
  },
  keys() {
    const n = `${band().name}-loss${lWide ? "-wide" : ""}`;
    return [["▼ BAND", () => stepBand(-1), { title: "Down arrow" }], ["BAND", pickBand], ["▲ BAND", () => stepBand(1), { title: "Up arrow" }], [lWide ? "BAND ONLY" : "WIDE", () => this.wide(!lWide), { title: "W" }], pauseKey(), null,
      ["FILTER", () => { const [lo, hi] = this.range(); if (S.file) { fileRange = [lo, hi]; show("filter"); } else save({ filterLo: lo, filterHi: hi }).then(() => show("filter")); }, { title: "Read this curve as a filter on Filter / S21" }],
      ["S2P", () => exportAs("s2p", last, n), { ...ready(), title: "Touchstone with S11 and S21" }], ["CSV", () => exportAs("csv", last, n), ready()],
      ["REPORT", () => { const g = last.s21.map(dbOf), i = markIndex(); let k = 0; g.forEach((q, j) => { if (q > g[k]) k = j; });
        report(last, { kind: "loss", mk: i, band: band(), ref: last.ref }, n, `Loss / Gain, ${band().name}${lWide ? ", wide" : ""}`, [[g[i] > 0.5 ? "Gain at marker" : "Loss at marker", (g[i] < -60 ? "at least 60 dB" : fDb(g[i])) + " at " + fFreq(freqOf(last, i), 4)], [g[k] > 0.5 ? "Most gain" : "Least loss", (g[k] < -60 ? "over 60 dB" : fDb(g[k])) + " at " + fFreq(freqOf(last, k))], ["Range", `${(last.f0 / 1e6).toFixed(3)} to ${(last.f1 / 1e6).toFixed(3)} MHz`]]); }, { main: true, ...ready() }]];
  },
  onkey(k, go) { if (k === "ArrowUp") go(() => stepBand(1)); else if (k === "ArrowDown") go(() => stepBand(-1)); else if (k === "w") go(() => this.wide(!lWide)); },
};

// ---------------------------------------------------------------- Choke Check (DipStick DT-2.01)
let ck = null, ckBusy = false;
const ckStars = (db) => { const v = -Math.round(-db), n = v <= -33 ? 5 : v <= -30 ? 4 : v <= -25 ? 3 : v <= -20 ? 2 : v <= -10 ? 1 : 0; return n ? h("span.stars.ck", { title: n + " of 5" }, [1, 2, 3, 4, 5].map((i) => h("i", { className: i <= n ? "on" : "" }))) : null; };
const fOhm = (z) => z >= 1000 ? (z / 1000).toFixed(z >= 10000 ? 0 : 1) + " kΩ" : Math.round(z) + " Ω";
const fCk = (db) => db < -60 ? "< −60 dB" : (Math.round(Math.abs(db)) === 0 ? "" : db < 0 ? "−" : "+") + Math.round(Math.abs(db)) + " dB";
VIEWS.choke = {
  device: true, // needs the NanoVNA itself, not a file
  title: "Choke Check", needs: true,
  help: ["How much a common-mode choke blocks on each band: 160m to 10m on the HF all bands calibration, and 6m and 2m on VHF / UHF. More dB down is better: 30 dB is about 3 kΩ, a good choke.",
    "#CONNECTING IT", "The signal must go through the SHIELD, not the inside of the coax. Join the shield at one end of the choke to the center pin of PORT 1, and the shield at the other end to the center pin of PORT 2.",
    "Two short clip leads will do. For a choke wound with two wires, join both wires together at each end.",
    "#6M AND 2M", "On 6m and 2m the leads are part of what is measured. READ LEADS measures them first, clipped together and then parted, and takes them out of the result.",
    "#CALIBRATION", "Both ranges need the THRU step: in Calibrate, tick “Include PORT 2”. Click a band to see its curve in Loss / Gain."],
  async enter() { ck = null; try { ck = await api("choke", { do: "open" }); } catch (e) { toast(e.message, true); } if (vName === "choke") show("choke", true); },
  mount() {
    return [h("div.left.ckleft", h("div.list.chokes", { id: "cklist" }), h("div.ckbox", { id: "cknote" })),
      h("div.right", h("div.tabs", h("button", { role: "tab", "aria-selected": "true" }, "Blocking by band")), h("div.plot", h("canvas", { id: "plot", "aria-label": "Bar chart of how many dB the choke blocks on each band" })))];
  },
  note() {
    if (!ck) return [h("p", "…")];
    const g = ck.groups, out = [], measured = ck.rows.some((r) => r.state === 1);
    if (ckBusy) return [h("p", "Measuring…")];
    if (ck.step) return [h("p.step", ck.err === 1 ? "The leads did not read as joined. Clip them together, or shorten them, then press MEASURE."
      : ck.err === 2 ? "The leads still read as joined. Part them, then press MEASURE."
      : ck.step === 1 ? "6m and 2m, step 1 of 2: clip the two leads together, with no choke, then press MEASURE." : "Step 2 of 2: part the leads as far apart as the choke's ends, then press MEASURE.")];
    for (const [k, t] of [[0, "160m to 10m"], [1, "6m and 2m"]]) if (!g[k].cal) out.push(h("p.warn", `${t} need the ${g[k].need} calibration with Include PORT 2 ticked.`));
    if (ck.done && !measured) out.push(h("p", "Leads read. Now put the choke between them and press MEASURE."));
    else out.push(h("p", "Connect the choke between PORT 1 and PORT 2, then press MEASURE. 30 dB or more is a good choke."));
    if (ck.rows.some((r) => r.state === 1 && r.leads)) out.push(h("p.muted", "6m and 2m still have the test leads in them. Press READ LEADS to take them out."));
    if (ck.rows.some((r) => r.state === 1 && r.bad)) out.push(h("p.ck-mark", "A band marked “leads?” was upset by the leads. Shorten them, or read them again."));
    return out;
  },
  update() {
    if (!$("cklist")) return;
    put("cklist", (ck?.rows || []).map((r) => {
      const m = r.state === 1, rate = m && !r.bad ? ckRate(r.db) : "";
      return h("button.item", { title: "See this band in Loss / Gain", onclick: () => { if (ckBusy || ck.step) return; lWide = true; save({ band: r.band }).then(() => show("loss")); } },
        h("strong", r.name), h("span.muted.tag", m && r.leads ? "leads in" : ""),
        h("span.end", m && !r.bad ? ckStars(r.db) : null, h("span.db", { className: "db " + (r.bad ? "ck-mark" : rate ? "ck-" + rate : "muted"), "data-tip": "CHOKE dB" }, !m ? "–" : r.bad ? "leads?" : fCk(r.db)),
          h("span.zz.muted", { "data-tip": "CHOKE Z" }, m && !r.bad ? "about " + fOhm(r.z) : "")));
    }));
    put("cknote", this.note());
    const cv = $("plot"); if (cv && ck) { const r = devicePixelRatio || 1, w = cv.clientWidth, hh = cv.clientHeight; if (w && hh) { cv.width = w * r; cv.height = hh * r; const c = cv.getContext("2d"); c.scale(r, r); drawChoke(c, w, hh, palette(), ck.rows); } }
    drawKeys();
  },
  async run(what) { ckBusy = true; this.update(); const r = await once("choke", { do: what }); ckBusy = false; if (r) ck = r; if (vName === "choke") this.update(); },
  keys() {
    if (!ck) return [];
    const can = ck.groups.some((g) => g.cal);
    if (ck.step) return [["CANCEL", () => this.run("cancel")], null, ["MEASURE", () => this.run("measure"), { main: true, disabled: !ck.groups[1].cal }]];
    const m = ck.rows.some((r) => r.state === 1), name = "choke";
    return [["READ LEADS", () => this.run("leads"), { disabled: !ck.groups[1].cal, title: "For 6m and 2m: measure the test leads, so they can be taken out" }], null,
      ["CSV", () => { const l = [["Band", "Frequency (MHz)", "Blocks (dB)", "R (ohm)", "X (ohm)", "|Z| (ohm)", "Note"], ...ck.rows.filter((r) => r.state === 1).map((r) => [r.name, (r.f / 1e6).toFixed(4), r.db.toFixed(2), r.r.toFixed(0), r.x.toFixed(0), r.z.toFixed(0), r.bad ? "upset by the leads" : r.leads ? "leads not taken out" : ckRate(r.db) === "good" ? "good" : ckRate(r.db) === "ok" ? "okay" : "not effective"])];
        api("savecsv", { name: (S.demo ? "DEMO-" : "") + name, text: l.map((x) => x.join(",")).join("\r\n") + "\r\n" }).then(savedTo, (e) => toast(e.message, true)); }, { disabled: !m }],
      ["REPORT", () => report({ at: ck.at || new Date().toLocaleString("sv").slice(0, 19), s11: [], points: "12 bands", cal: { kind: "ok", name: ck.groups.filter((g) => g.cal).map((g) => g.cal).join(" + ") } }, { kind: "choke", rows: ck.rows }, name, "Choke Check",
        ck.rows.map((r) => [r.name, r.state !== 1 ? "–" : r.bad ? "leads?" : `${fCk(r.db)}, about ${fOhm(r.z)}`, r.state === 1 && !r.bad ? (ckRate(r.db) === "good" ? "good" : ckRate(r.db) === "bad" ? "warn" : "") : ""])), { disabled: !m }],
      can ? ["MEASURE", () => this.run("measure"), { main: true }] : ["CALIBRATE", () => show("cal"), { main: true }]];
  },
};

// ---------------------------------------------------------------- Saved Results
VIEWS.saved = {
  title: "Saved Results", help: ["Results you saved in Antenna Check. COMPARE lays the saved curve under a live sweep of the same band: before and after a trim, a storm or a new feedline.", "Type a note beside a result to remember what it was."],
  mount() {
    const l = [...(S.savedList || [])].reverse();
    return h("div.wide.list.saved", h("div.item.filebar", h("button.key", { onclick: openFile, title: "Look at a .s1p or .s2p file on Antenna Check, Charts, Filter / S21 and Loss / Gain" }, "OPEN TOUCHSTONE FILE"), refBox()), l.map((r) => h("div.item", h("strong", S.bands[r.band].name), h("span.muted", r.created), h("input.field.plain", { value: r.note, placeholder: "Add a note", onchange: async (e) => { r.note = e.target.value; await api("results", { id: r.id, note: r.note }).catch((q) => toast(q.message, true)); } }),
      h("span.end", stars(r.tSwr), h("span", { className: r.tSwr <= 1.5 ? "good" : r.tSwr > 2 ? "warn" : "" }, `${fSwr(r.tSwr)} at ${fFreq(r.target)}`), h("span.muted.best", `best ${fSwr(r.swr)} · ${fFreq(r.fDip)}`),
        h("button.key", { onclick: async () => { await save({ band: r.band }); S.target = r.target; compare = r; V?.leave?.(); V = null; last = null; marker = null; const c = compare; vName = "check"; show("check", true); compare = c; V.update(); } }, "COMPARE"),
        h("button.key", { onclick: () => exportAs("s1p", { ...r, at: r.created, cal: { kind: "ok", name: r.cal.replace("calibration: ", "") } }, `${S.bands[r.band].name}-saved-${r.id}`) }, "S1P"),
        h("button.key", { title: "Delete", onclick: () => ask("Delete this result?", `${S.bands[r.band].name}, ${r.created}. This can't be undone.`, "DELETE", async () => { await api("results", { delete: r.id }); await loadSaved(); show("saved", true); }) }, "DELETE")))),
    !l.length && h("p.note", "Nothing saved yet. In Antenna Check, press SAVE to keep a result to compare against later."));
  },
};

// ---------------------------------------------------------------- Calibrate
let wiz = null, calSel = 0, calBand = 0, calThru = false, calCustom = [1e6, 60e6];
const PARTS = ["OPEN", "SHORT", "LOAD", "THRU"];
const WARN = { 1: "That reads like an OPEN.", 2: "That reads like a SHORT.", 3: "That reads like a LOAD.", 4: "The part at the OPEN step was probably not the OPEN.", 5: "OPEN and SHORT read alike, so this can't give a calibration. Start again from the OPEN.", 6: "Hardly any signal reached PORT 2. Check that the cable joins PORT 1 and PORT 2." };
const svg = (html) => { const d = new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 250 330" font-family="Hyper" role="img" aria-label="NanoVNA with the ports on top; PORT 1 is on the right">${html}</svg>`, "image/svg+xml"); return document.importNode(d.documentElement, true); };
function portPicture(thru) {
  const port = (x, on) => `<rect x="${x - 11}" y="104" width="22" height="30" fill="${on ? "var(--accent)" : "var(--edge)"}"/><rect x="${x - 17}" y="118" width="34" height="9" fill="${on ? "var(--accent)" : "var(--edge)"}"/>`;
  return svg(`<rect x="36" y="134" width="178" height="186" fill="var(--panel)" stroke="var(--edge)" stroke-width="2"/><rect x="54" y="168" width="142" height="134" fill="var(--bg)" stroke="var(--edge)"/><path d="M62 190C95 194 108 270 125 270S155 194 188 190" fill="none" stroke="var(--trace)" stroke-width="3"/>
    ${port(82, thru)}${port(168, true)}<text x="82" y="156" text-anchor="middle" font-size="14" fill="var(--muted)">PORT 2</text><text x="168" y="156" text-anchor="middle" font-size="14" font-weight="700" fill="var(--accent-text)">PORT 1</text>` +
    (thru ? `<path d="M82 100C82 20 168 20 168 100" fill="none" stroke="var(--accent)" stroke-width="9"/>` : `<path d="M158 8h20v52h16L168 94L142 60h16z" fill="var(--accent)"/>`));
}
VIEWS.cal = {
  device: true, // needs the NanoVNA itself, not a file
  title: "Calibrate", needs: true,
  help: ["You need the OPEN, SHORT and LOAD that came with the NanoVNA. It takes about a minute, and every band in the range is then ready to measure. If you attach the wrong part, DipDesk tells you.",
    "Calibrations are kept on this PC. Nothing is written to the NanoVNA, and its own calibration stays as it is.", "#WHEN TO REDO IT", "Calibrate again if you add a cable or adapter between the NanoVNA and what you measure, or if readings of the LOAD drift away from 1.00.",
    "#PORT 2", "Tick Include PORT 2 for filters and other S21 measurements. It adds a step with a cable joining both ports."],
  enter() { wiz = null; calBand = set().band; }, leave() { if (wiz && !wiz.done) api("cal/cancel", {}).catch(() => {}); wiz = null; },
  options() { const b = S.bands[calBand], v = viewRange(b); return [...S.calRanges, { name: b.name, label: "One band only", band: true, lo: Math.max(5e4, Math.round(v[0])), hi: Math.min(1.5e9, Math.round(v[1])) }, { name: "", label: "Custom range", lo: calCustom[0], hi: calCustom[1], custom: true }]; },
  mount() {
    if (wiz) return this.wizard();
    const opts = this.options(), mhz = (v) => +(v / 1e6).toFixed(3), re = () => show("cal", true);
    return h("div.split.wide", h("div.wide.list", h("h3", "WHAT TO CALIBRATE"), opts.map((o, i) => o.band ? h("div.item", { className: "item pick" + (i === calSel ? " sel" : ""), onclick: () => { if (calSel !== i) { calSel = i; re(); } } }, h("strong", o.label),
        h("select.field", { id: "calband", "aria-label": "Band to calibrate", onclick: (e) => e.stopPropagation(), onchange: (e) => { calBand = +e.target.value; calSel = i; re(); $("calband").focus(); } }, bandOptions(calBand)),
        h("span.end.muted", `${mhz(o.lo)} to ${mhz(o.hi)} MHz`)) : h("button.item", { className: "item" + (i === calSel ? " sel" : ""), onclick: () => { calSel = i; re(); } }, h("strong", o.label), h("span.end.muted", `${mhz(o.lo)} to ${mhz(o.hi)} MHz`))),
      opts[calSel].custom && h("div.row", h("span", "RANGE (MHz)"), h("span", freqField("k0", calCustom[0], (f) => { calCustom[0] = f; re(); }), " to ", freqField("k1", calCustom[1], (f) => { calCustom[1] = f; re(); }))),
      h("label.row", { style: "cursor:pointer" }, h("input", { type: "checkbox", checked: calThru, onchange: (e) => { calThru = e.target.checked; }, style: "width:20px;height:20px" }), h("b", { style: "margin-left:0;text-align:left" }, "Include PORT 2, for filters and S21 (needs a cable to join the ports)")),
      h("p.note", "You need the OPEN, SHORT and LOAD from the kit. It takes about a minute, and every band in the range is then ready to measure.")),
    h("div.left", { style: "border-right:0;border-left:1px solid var(--edge);width:440px" }, h("h3", "SAVED ON THIS PC"), S.cals.map((c) => h("div.item", h("div", h("strong", c.name), h("div.muted", `${mhz(c.lo)} to ${mhz(c.hi)} MHz · ${c.created.slice(0, 10)}`), h("div.muted", c.hasThru ? "PORT 1 and PORT 2" : "PORT 1")), h("span.end", h("button.key", { onclick: () => ask("Delete this calibration?", `${c.name}, ${mhz(c.lo)} to ${mhz(c.hi)} MHz. You would have to calibrate that range again.`, "DELETE", async () => { try { await api("cal/delete", { id: c.id }); } catch (e) { toast(e.message, true); } await refresh(); re(); }) }, "DELETE")))),
      !S.cals.length && h("p.note", S.device?.ownCal ? "None yet. Until then DipDesk uses the calibration stored on the NanoVNA. It can't see which range that covers, so treat those readings as rough." : "None yet, and the NanoVNA has none of its own in use. Readings can't be trusted until you calibrate.")));
  },
  wizard() {
    const steps = wiz.thru ? 4 : 3, p = PARTS[wiz.step];
    if (wiz.done) { const in_ = S.bands.filter((b) => b.lo >= wiz.r.lo && b.hi <= wiz.r.hi); return h("div.wiz", h("div.body", h("span.lbl", wiz.r.name), h("h2.good", "Calibration saved"), h("p", in_.length ? "Ready to measure: " + in_.map((b) => b.name).join(", ") + "." : "Ready to measure in this range."), h("p", "To check it, leave the LOAD on PORT 1 and open Antenna Check: it should read close to 1.00."))); }
    return h("div.wiz", portPicture(wiz.step === 3), h("div.body", h("span.lbl", `${wiz.r.name}  ·  STEP ${wiz.step + 1} OF ${steps}`), h("h2", wiz.busy ? "Measuring…" : wiz.step === 3 ? "Join PORT 1 and PORT 2" : "Attach the " + p),
      h("p", wiz.step === 3 ? "Connect a cable from PORT 1 to PORT 2. Then press MEASURE." : `Screw the ${p} onto PORT 1 (it may be marked CH0 or S11). Finger-tight is enough.${wiz.step === 2 && wiz.thru ? " Leave PORT 2 empty." : ""}`),
      PARTS.slice(0, steps).map((q, i) => h("div.item", { className: "item" + (i === wiz.step ? " sel" : "") }, h("span.muted", i + 1), h("strong", q), h("span.end", { className: "end " + (i < wiz.step ? "good" : "muted") }, i < wiz.step ? "done" : i === wiz.step ? "now" : ""))),
      wiz.warn && h("div.box", WARN[wiz.warn] + (wiz.warn < 4 || wiz.warn === 6 ? ` Attach the ${p} and measure again.` : "")), S.demo && h("p", "In the demo, choose the part in the bar at the top."), !wiz.warn && wiz.step < 3 && h("p.muted", "The parts are usually stamped O, S and L. A wrong part is caught at the next step.")));
  },
  async begin() { const o = this.options()[calSel], r = await once("cal/begin", { name: o.custom ? `${+(o.lo / 1e6).toFixed(2)}-${+(o.hi / 1e6).toFixed(2)} MHz` : o.name, lo: o.lo, hi: o.hi, thru: calThru }); if (r) { wiz = { r: r.range, step: 0, thru: calThru, band: o.band ? calBand : null }; show("cal", true); } },
  async measure(accept) {
    wiz.busy = true; wiz.warn = 0; show("cal", true); const w = wiz, r = await once("cal/measure", { accept: !!accept }); w.busy = false;
    if (wiz !== w || vName !== "cal") return;
    if (r?.done) { wiz.done = true; await refresh(); } else if (r) { wiz.step = r.step; wiz.warn = r.warn; }
    show("cal", true);
  },
  async redo() { await once("cal/redo", {}); wiz.step = 0; wiz.warn = 0; show("cal", true); },
  keys() {
    if (!wiz) return [null, ["START", () => this.begin(), { main: true }]];
    if (wiz.done) return [["CALIBRATE ANOTHER", () => { wiz = null; show("cal", true); }], null, ["ANTENNA CHECK", () => wiz.band === null ? show("check") : setBand(wiz.band), { main: true }]];
    const out = [["CANCEL", () => { this.leave(); show("cal", true); }], null];
    if (wiz.warn === 4 || wiz.warn === 5) out.push(wiz.warn === 4 && ["IGNORE", () => this.measure(true)], ["REDO OPEN", () => this.redo(), { main: true }]);
    else out.push(wiz.warn && ["IGNORE", () => this.measure(true)], [wiz.busy ? "MEASURING" : wiz.warn ? "MEASURE AGAIN" : "MEASURE", () => this.measure(), { main: true, disabled: wiz.busy }]);
    return out.filter((x) => x === null || x);
  },
};

// ---------------------------------------------------------------- Settings
const THEMES = ["DT (black and yellow)", "Night red", "Daylight", "Phosphor green", "Colorblind-safe"];
VIEWS.settings = {
  title: "Settings", mount() {
    const re = async (p) => { await save(p); await refresh(); show("settings", true); }, sel = (o, v, f) => h("select.field", { onchange: (e) => f(+e.target.value) }, o.map(([k, t]) => h("option", { value: k, selected: k === v }, t)));
    const r = (t, c, n) => h("div.row", { style: "min-height:56px" }, h("div", h("b", t), n && h("div.muted", { style: "font-size:14px" }, n)), c);
    return h("div.wide", { style: "max-width:860px" }, r("Theme", sel(THEMES.map((t, i) => [i, t]), set().theme, (v) => re({ theme: v }))),
      r("Reference impedance", sel([[50, "50 Ω"], [75, "75 Ω"]], set().ref, (v) => re({ ref: v })), "75 Ω is for TV coax and 75 Ω antennas. Still calibrate with the usual 50 Ω LOAD."),
      r("ITU region", sel([[1, "1: Europe, Africa"], [2, "2: Americas"], [3, "3: Asia-Pacific"]], set().region, (v) => { S.target = 0; re({ region: v }); }), "Sets band edges and Antenna Check's MODE targets."),
      r("Lengths", sel([[0, "Feet"], [1, "Meters"]], +set().metres, (v) => re({ metres: !!v }))),
      r("Tool tips", h("input", { id: "tipsbox", type: "checkbox", "aria-label": "Tool tips", checked: set().tips, style: "width:20px;height:20px", onchange: (e) => re({ tips: e.target.checked }) }), "Short explanations that appear when the mouse rests on a reading or button."),
      r("Graph readout", h("input", { id: "readbox", type: "checkbox", "aria-label": "Graph readout", checked: set().readout, style: "width:20px;height:20px", onchange: (e) => re({ readout: e.target.checked }) }), "Frequency and value under the mouse on any graph."),
      r("Connect by itself when the NanoVNA is plugged in", h("input", { type: "checkbox", checked: set().autoConnect, style: "width:20px;height:20px", onchange: (e) => re({ autoConnect: e.target.checked }) })),
      r("Exported files", h("button.key", { onclick: () => api("reveal", { what: "files" }) }, "OPEN FOLDER"), S.outDir), r("Calibrations and saved results", h("button.key", { onclick: () => api("reveal", { what: "data" }) }, "OPEN FOLDER"), "Copy this folder to back them up. " + S.dataDir),
      h("p.note", h("b", `${S.app} ${S.version}`), h("br"), "Based on DipStick by Dude Tested and Friends, and NanoVNA-D by DiSlord. An independent project, not made or endorsed by them. Free software under the GNU GPL v3, with no warranty."));
  },
};

// ---------------------------------------------------------------- start
(async () => {
  try { await refresh(); } catch { document.body.textContent = "Open DipDesk from its own window."; return; }
  fitScreen();
  await loadSaved(); show("check"); loop(); watch(); progressLoop();
})();

// A window bigger than the screen (a 1366 × 768 laptop) is brought inside it, where the browser allows.
function fitScreen() {
  const aw = screen.availWidth, ah = screen.availHeight;
  if (!aw || !ah || (window.outerWidth <= aw + 8 && window.outerHeight <= ah + 8)) return;
  try { window.moveTo(screen.availLeft || 0, screen.availTop || 0); window.resizeTo(Math.min(1360, aw), Math.min(860, ah)); } catch {}
}
