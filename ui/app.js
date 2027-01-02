"use strict";
// Shell: talking to the app, the sweep loop, menu, status bar, panels, exports.

const token = new URLSearchParams(location.search).get("t") || "";
const $ = (id) => document.getElementById(id);

// h("div.cls", {onclick}, child, ...)
function h(tag, ...kids) {
  const [t, ...cls] = tag.split("."), e = document.createElement(t || "div");
  if (cls.length) e.className = cls.join(" ");
  if (kids[0] && typeof kids[0] === "object" && !(kids[0] instanceof Node) && !Array.isArray(kids[0])) {
    for (const [k, v] of Object.entries(kids.shift())) {
      if (v === undefined || v === false) continue;
      if (k === "title" && S?.settings?.tips === false) { if (v) e.setAttribute("aria-label", v); continue; } // tool tips are off
      if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (k in e && !k.startsWith("aria")) e[k] = v; else e.setAttribute(k, v);
    }
  }
  for (const k of kids.flat(3)) if (k !== null && k !== undefined && k !== false && k !== 0) e.append(k);
  return e;
}

async function api(path, data, signal) {
  const r = await fetch("/api/" + path, { method: data === undefined ? "GET" : "POST", headers: { "X-Token": token }, body: data === undefined ? undefined : JSON.stringify(data), signal });
  let v = null;
  try { v = await r.json(); } catch { /* not JSON: the status says enough */ }
  if (!r.ok) throw new Error(v?.error || "The app did not answer.");
  return v;
}

let S = null;                 // what the app last told us
let V = null, vName = "";     // the screen on show
let last = null;              // last sweep of this screen
let paused = false, compare = null, marker = null; // marker: a frequency, or null to follow the dip
let userOff = false, connecting = "", connErr = "", triedPort = "";
const set = () => S.settings;
const band = () => S.bands[set().band];
const target = () => S.target || band().modes[set().mode] || band().modes[0];

async function refresh() { S = { ...(await api("state")), target: S?.target, ports: S?.ports || [], saved: S?.saved || 0, savedList: S?.savedList || [] }; document.documentElement.dataset.theme = set().theme; document.body.classList.toggle("tips", set().tips); }
async function save(part) { Object.assign(set(), part); await api("settings", part); }

// ---------------------------------------------------------------- sweep loop
let gen = 0, ctl = null, wake = null, sweepErr = "";
function restart(keep) { gen++; if (!keep) last = null; sweepErr = ""; ctl?.abort(); wake?.(); V?.update?.(); }
const nap = (ms) => new Promise((ok) => { const t = setTimeout(ok, ms); wake = () => { clearTimeout(t); ok(); }; });

async function loop() {
  for (;;) {
    const job = S?.connected && !paused && !busy && !choosing() && !(S.file && last) ? V?.job?.() : null; // a file doesn't change: once per view; nothing changes under an open list
    if (!job) { await nap(250); continue; }
    const g = gen; ctl = new AbortController();
    try {
      const r = await api("sweep", job, ctl.signal);
      while (choosing() && g === gen) await nap(200); // a sweep that was under way when a list opened: shown once it closes
      if (g === gen) { last = r; sweepErr = ""; V.sweep?.(r); V.update?.(); drawStatus(); tipSync(); }
    } catch (e) {
      if (g === gen && e.name !== "AbortError") { const again = sweepErr === e.message; sweepErr = e.message; await refresh().catch(() => {}); if (!S.connected) lost(); else { V.update?.(); if (again) { drawSide(); drawStatus(); } else drawAll(); } await nap(1200); } // the same error again: nothing new to rebuild
    }
  }
}

// One-off measurements: stop the loop, show progress, hand back the result
let busy = false;
async function once(path, data, signal) {
  busy = true; ctl?.abort(); drawKeys();
  try { return await api(path, data, signal); }
  catch (e) { if (e.name === "AbortError") return null; toast(e.message, true); await refresh().catch(() => {}); if (!S.connected) { lost(); } return null; }
  finally { busy = false; wake?.(); drawStatus(); drawKeys(); }
}

async function progressLoop() {
  let on = 0;
  for (;;) {
    await new Promise((ok) => setTimeout(ok, 150));
    const live = S?.connected && (busy || V?.job?.() && !paused), slow = busy || (set()?.points || 0) * (set()?.avg || 1) > 1000;
    if (live && slow) { on = await api("progress").catch(() => 0); } else on = 0;
    $("progress").firstElementChild.style.width = (on >= 1 ? 0 : on * 100) + "%";
  }
}

// ---------------------------------------------------------------- connection
async function connect(port, auto) {
  const was = connErr; connecting = port; connErr = ""; drawAll();
  try { await api("connect", { port }); userOff = false; paused = false; if (/^(wifi|ble):/.test(port)) try { localStorage.lastBridge = port; } catch {} }
  catch (e) { connErr = auto && was ? was : e.message; triedPort = port; } // a failed try by itself keeps the reason it was lost
  connecting = ""; await refresh(); await loadSaved(); show(vName, true);
}
async function disconnect() { fileRange = null; userOff = true; S.connected = false; ctl?.abort(); await api("disconnect", {}); await refresh(); await loadSaved(); show(vName, true); }
function lost() { if (!connErr) connErr = /^Bridge|by (Wi-Fi|Bluetooth)/.test(S.device?.port || lastPortLabel) ? "Lost the wireless link: the bridge went out of range or was switched off, or the NanoVNA was unplugged from it." : "The NanoVNA was unplugged or switched off."; triedPort = ""; show(vName, true); }
// ---------------------------------------------------------------- Touchstone files
let fileRange = null; // the part of an open file that Charts and Filter / S21 show, or null for all of it
const fileSpan = () => fileRange || [S.file.f0, S.file.f1];
let asRef = (() => { try { return localStorage.asRef === "1"; } catch { return false; } })(); // open files as a reference behind live readings
const refBox = () => h("label.refbox", { title: "The file is drawn as a dashed line behind the live readings, on Antenna Check, Charts, Filter / S21 and Loss / Gain. The NanoVNA stays connected." },
  h("input", { type: "checkbox", checked: asRef, onchange: (e) => { asRef = e.target.checked; try { localStorage.asRef = asRef ? "1" : ""; } catch {} } }), " Use it as a reference behind live readings");
async function clearRef() { await api("file", { do: "unref" }); await refresh(); drawAll(); restart(true); }

function openFile() {
  const inp = h("input", { type: "file", accept: ".s1p,.s2p,.S1P,.S2P" });
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    if (f.size > 20e6) return toast("That file is too big to be a Touchstone file from a NanoVNA.", true);
    if (asRef) {
      try { await api("file", { do: "ref", name: f.name, text: await f.text() }); } catch (e) { return toast(e.message, true); }
      await refresh(); restart(true); drawAll();
      return toast(`Reference: ${f.name}. It shows as a dashed line behind live readings where it covers them.`);
    }
    const go = async () => {
      const text = await f.text();
      try { await api("file", { do: "open", name: f.name, text }); } catch (e) { return toast(e.message, true); }
      userOff = true; paused = false; fileRange = null; connErr = ""; await refresh();
      const in_ = (x) => x.hi >= S.file.f0 && x.lo <= S.file.f1, m = (S.file.f0 + S.file.f1) / 2;
      if (!in_(band())) { const b = S.bands.find((x) => x.lo <= m && x.hi >= m) || S.bands.find(in_); if (b) { S.target = 0; await save({ band: b.id }); } } // a band the file is about
      const can = ["check", "charts", ...(S.file.s21 ? ["filter", "loss"] : [])];
      show(can.includes(vName) && (vName !== "check" || in_(band())) ? vName : S.file.s21 ? "filter" : "charts");
    };
    if (S.connected && !S.file && !S.demo) ask("Open a file?", "Opening a file disconnects the NanoVNA. Connect it again when you've finished with the file.", "OPEN FILE", go); else go();
  };
  inp.click();
}
async function closeFile() { await disconnect(); }

function lastBridge() { try { return localStorage.lastBridge || ""; } catch { return ""; } }
let lastPortLabel = "";
const portLabel = (name) => (S.ports || []).find((p) => p.name === name)?.label || (name.startsWith("wifi:") ? "the bridge at " + name.slice(5) : name.startsWith("ble:") ? "the bridge by Bluetooth" : name);

async function watch() {
  for (;;) {
    try {
      if (S && !S.connected && !connecting) {
        const r = await api("ports"), p = r.ports, was = JSON.stringify([S.ports, S.ble]);
        S.ports = p; S.ble = r.ble;
        // by itself: a NanoVNA on USB, or the bridge used last time
        const h4 = p.find((x) => x.h4 && !x.bridge) || p.find((x) => x.h4 && x.name === lastBridge());
        if (!h4) triedPort = "";
        if (h4 && set().autoConnect && !userOff && triedPort !== h4.name) await connect(h4.name, true);
        else if (was !== JSON.stringify([p, r.ble]) && $("ports") && document.activeElement?.id !== "bridgeaddr") drawAll();
      } else if (S?.connected && !connecting) {
        await refresh(); if (!S.connected) lost(); else if (!choosing()) { drawStatus(); drawSide(); }
      }
      $("offline")?.remove();
    } catch { if (!$("offline")) document.body.append(h("div.box", { id: "offline", style: "position:fixed;left:40%;top:60px;background:var(--bg);z-index:20" }, "DipDesk has stopped. Close this window and start it again.")); }
    await new Promise((ok) => setTimeout(ok, S?.connected ? 5000 : 1500));
  }
}

// ---------------------------------------------------------------- chrome
const MENU = [["check", "Antenna Check"], ["multi", "Multi-band Scan"], ["tune", "Tune Mode"], ["charts", "Charts"], ["cable", "Cable Check"], ["tdr", "TDR"], ["coax", "Coax Test"], ["filter", "Filter / S21"], ["loss", "Loss / Gain"], ["choke", "Choke Check"], ["saved", "Saved Results"], ["cal", "Calibrate"], ["settings", "Settings"]];

function calFor(lo, hi) {                     // what would be used for lo..hi
  if (S.file) return S.file.f1 >= lo && S.file.f0 <= hi ? { kind: "ok", name: "file", thru: S.file.s21 } : { kind: "none" };
  const c = S.cals.filter((k) => k.lo <= lo && k.hi >= hi).sort((a, b) => (a.hi - a.lo) - (b.hi - b.lo))[0];
  return c ? { kind: "ok", name: c.name, thru: c.hasThru } : S.device?.ownCal ? { kind: "h4", name: "NanoVNA" } : { kind: "none" };
}
const viewRange = (b) => { const m = (b.hi - b.lo) / 2; return [b.lo - m, b.hi + m]; };

// Redraw only when something looks different: a button replaced between mouse
// down and mouse up never gets its click.
function swap(node, kids, extra = "") {
  const sig = kids.map((k) => k.outerHTML || k).join("") + extra;
  if (node.sig !== sig) { node.sig = sig; node.replaceChildren(...kids); }
}

function drawSide() {
  const bc = calFor(band().lo, band().hi);
  const info = { check: band().name, multi: "", tune: fFreq(set().tuneF), charts: "", cable: set().customVf ? "VF " + set().customVf.toFixed(2) : S.coax[set().coax].name, tdr: "", coax: "Z0, VF", filter: "", loss: band().name, choke: "PORT 2", saved: S.saved ? S.saved + " saved" : "none",
    cal: !S.cals.length ? ["START HERE", "warn"] : bc.kind === "ok" ? ["OK", "good"] : ["NEEDED", "warn"], settings: "" };
  if (S.file) for (const k of Object.keys(VIEWS)) if (VIEWS[k].device) info[k] = "";
  const d = S.device;
  const y = $("side").scrollTop;
  swap($("side"), [
    h("div.brand", h("img", { src: "icon.svg", alt: "" }), "DIPDESK"),
    h("nav", MENU.map(([k, t]) => { const v = info[k], a = Array.isArray(v); return h("button", { onclick: () => show(k), "aria-current": k === vName ? "page" : undefined, className: S.file && VIEWS[k].device ? "off" : "", title: S.file && VIEWS[k].device ? "Needs the NanoVNA: close the file first" : "" }, t, h("small", { className: a ? v[1] : "" }, a ? v[0] : v)); })),
    h("div.dev", S.file ? [h("b", "File"), h("span.fname", { title: S.file.note || S.file.name }, S.file.name), `${mhzRange(S.file.f0, S.file.f1)} · ${S.file.points} points${S.file.s21 ? " · S11, S21" : " · S11"}`, h("div.acts", h("button.key", { onclick: openFile }, "OPEN"), h("button.key", { onclick: closeFile }, "CLOSE FILE"))]
      : S.connected ? [h("b", S.demo ? "Demo NanoVNA" : /V2/.test(d.board || "") ? d.board : "NanoVNA"), S.demo ? "Simulated readings" : `${(lastPortLabel = d.port)} · firmware ${d.version}`, h("button.key", { onclick: disconnect }, S.demo ? "LEAVE DEMO" : "DISCONNECT")]
      : [h("b", connecting ? "Connecting…" : "Not connected"), connecting ? portLabel(connecting) : "Plug in the NanoVNA by USB, or use the DipDesk Bridge"]),
    ...[S.ref && h("div.dev.refline", h("b", "Reference"), h("span.fname", { title: S.ref.name }, S.ref.name), `${mhzRange(S.ref.f0, S.ref.f1)} · dashed line`, h("button.key", { onclick: clearRef }, "REMOVE REFERENCE"))].filter(Boolean)]);
  $("side").scrollTop = y;
}

const mhzRange = (a, b) => `${+(a / 1e6).toFixed(a < 1e8 ? 3 : 1)} to ${+(b / 1e6).toFixed(b < 1e8 ? 3 : 1)} MHz`;

function drawStatus() {
  const c = last?.cal || calFor(...(V?.range?.() || [band().lo, band().hi]));
  const cal = !S.connected ? null : S.file ? ["FILE", "", "Readings from " + S.file.name + ", as the file has them"] : c.kind === "ok" ? ["CAL OK", "good", "Corrected with " + c.name] : c.kind === "h4" ? ["NanoVNA CAL", "warn", "Using the calibration stored on the NanoVNA"] : ["NO CAL", "warn", "Readings are rough until you calibrate"];
  const bat = S.device?.battery;
  swap($("status"), [
    h("h1", V.title.toUpperCase()), V.help && h("button.q", { title: "Help for this screen", onclick: () => showHelp(V) }, "?"), h("div.spacer"),
    S.connected && !S.file && V.job && h("div.cell", { className: "cell " + (paused ? "warn" : "muted") }, paused ? "PAUSED" : "LIVE"),
    h("button.cell.acc", { onclick: pickBand, title: "Choose a band" }, band().name + " ▾"),
    cal && h("button.cell", { className: "cell " + cal[1], title: cal[2], onclick: () => show("cal") }, cal[0]),
    S.ref && h("button.cell", { className: "cell muted", title: `Reference: ${S.ref.name}, the dashed line. Click to remove it.`, onclick: () => ask("Remove the reference?", S.ref.name + " stops showing behind the readings.", "REMOVE", clearRef) }, "REF"),
    set().ref === 75 && h("div.cell", "75 Ω"),
    S.connected && bat >= 0 && h("div.cell", { title: "NanoVNA battery" }, bat + "%")].filter(Boolean));
  const dm = $("demo"); dm.hidden = !S.demo;
  if (S.demo && document.activeElement?.parentNode !== dm) swap(dm, [h("b", "DEMO"), "On the simulated ports:",
    h("select.field.plain", { onchange: async (e) => { await api("attach", { part: e.target.value }); S.demo.attached = e.target.value; e.target.blur(); restart(true); } }, S.demo.parts.map(([k, t]) => h("option", { value: k, selected: k === S.demo.attached }, t))),
    h("span.muted", "Nothing here is a real measurement.")], S.demo.attached);
}

// keys: [label, action, {main, disabled, title}] or null for a gap
function drawKeys() {
  const k = (!S.connected && V.needs ? [] : V.keys?.() || []);
  swap($("keys"), k.map((q) => q ? h("button.key", { className: "key" + (q[2]?.main ? " main" : ""), disabled: !!q[2]?.disabled || busy, title: q[2]?.title || "", onclick: q[1] }, q[0]) : h("div.gap")));
  $("keys").hidden = !k.length;
}
// A list someone has open (Points, Average, Band…) can close if anything on the
// page changes under it; some browsers, such as Firefox, close it at the least
// change. So while one has the focus, sweeping and redrawing wait.
// The wait ends when a choice is made, when the list loses focus, or after 15 s
// (a list closed without a change keeps the focus, and readings shouldn't stop for good).
let choosingAt = 0;
const choosing = () => { const e = document.activeElement; return e?.tagName === "SELECT" && $("screen").contains(e) && Date.now() - choosingAt < 15000; };
for (const ev of ["pointerdown", "keydown", "focusin"]) document.addEventListener(ev, (e) => { if (e.target?.tagName === "SELECT") choosingAt = Date.now(); }, true);
document.addEventListener("focusout", (e) => { if (e.target?.tagName === "SELECT") setTimeout(() => { if (!choosing() && S?.connected) { drawSide(); drawStatus(); V?.update?.(); } }); }, true);
function drawAll() { if (choosing()) return; drawSide(); show(vName, true); }

function show(name, keep) {
  if (!keep || name !== vName) { V?.leave?.(); last = null; marker = null; gen++; ctl?.abort(); if (name !== "check") compare = null; if (name !== vName) paused = false; }
  if (!keep) { V = null; }
  if (name !== vName) $("toast").className = "";
  vName = name; const next = VIEWS[name]; const fresh = V !== next; V = next; if (fresh) V.enter?.();
  $("screen").replaceChildren(...(V.needs && !S.connected ? [connectPanel()] : S.file && V.device ? [filePanel()] : [V.mount()].flat()));
  drawSide(); drawStatus(); drawKeys(); if (S.connected || !V.needs) V.update?.(); wake?.(); tipSync();
}

function filePanel() {
  return h("div.connect", h("h2", `${V.title} needs the NanoVNA`), h("p", `You're looking at a file, ${S.file.name}. Antenna Check, Charts, Filter / S21 and Loss / Gain can show it. Close the file to use the NanoVNA again.`),
    h("div.acts", h("button.key.main", { onclick: () => show("charts") }, "SHOW THE FILE IN CHARTS"), h("button.key", { onclick: closeFile }, "CLOSE FILE")));
}

function connectPanel() {
  const all = S.ports || [], usb = all.filter((p) => !p.bridge), air = all.filter((p) => p.bridge);
  const addr = () => $("bridgeaddr")?.value.trim();
  const byAddr = () => addr() && connect("wifi:" + addr());
  return h("div.connect", { id: "ports" }, h("h2", connecting ? `Connecting to ${portLabel(connecting)}…` : "Connect the NanoVNA"),
    connErr && h("div.box", connErr),
    h("div.cols", h("div", h("h3", "By USB"),
    h("ol", h("li", "Switch the NanoVNA on."), h("li", "Plug it into this computer with a USB data cable. Some cables only charge."), h("li", "Close NanoVNA Saver if it is running: only one program can use the NanoVNA at a time.")),
    h("p", usb.length ? "" : "No USB serial port found yet. Still looking…"),
    h("div.acts", usb.map((p) => h("button.key", { className: "key" + (p.h4 ? " main" : ""), disabled: !!connecting, onclick: () => connect(p.name) }, p.h4 ? `CONNECT NANOVNA ON ${p.name}` : p.name)),
      h("button.key", { disabled: !!connecting, onclick: () => connect("demo") }, "TRY THE DEMO"))),
    h("div", h("h3", "Wireless, through the DipDesk Bridge"),
    h("p", air.length ? "" : "No bridge found yet. Switch it on, and join this computer to the bridge's own Wi-Fi or the home network it's on." + (S.ble === "off" ? " Bluetooth isn't available on this computer." : "")),
    air.length > 0 && h("div.acts.bridges", air.map((p) => h("button.key", { className: "key" + (p.h4 ? " main" : ""), disabled: !!connecting || !p.h4, title: p.name.startsWith("ble:") ? p.name.slice(4) : p.name.slice(5), onclick: () => connect(p.name) },
      p.h4 ? "CONNECT: " + p.label : p.label + (p.busy ? " (in use)" : " (no NanoVNA plugged in)")))),
    h("div.addr", h("input", { id: "bridgeaddr", placeholder: "Address, e.g. 192.168.4.1", "aria-label": "Bridge address", onkeydown: (e) => { if (e.key === "Enter") byAddr(); } }),
      h("button.key", { disabled: !!connecting, onclick: byAddr }, "CONNECT BY WI-FI")))),
    h("h3", "Or look at a saved sweep"),
    h("p", "Open a Touchstone file (.s1p or .s2p), from DipDesk or any other program, to see it on Antenna Check, Charts, Filter / S21 and Loss / Gain."),
    h("div.acts", h("button.key", { disabled: !!connecting, onclick: openFile }, "OPEN TOUCHSTONE FILE"), refBox()));
}

// ---------------------------------------------------------------- panels
function sheet(...kids) {
  const close = () => { $("layer").replaceChildren(); document.removeEventListener("keydown", esc, true); };
  const esc = (e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
  document.addEventListener("keydown", esc, true);
  const s = h("div.sheet", { role: "dialog", "aria-modal": "true", tabIndex: -1 }, ...kids);
  $("layer").replaceChildren(s); $("layer").onclick = (e) => { if (e.target === $("layer")) close(); }; s.focus();
  return close;
}
function showHelp(v) { const close = sheet(h("h2", v.title), v.help.map((t) => t[0] === "#" ? h("h4", t.slice(1)) : h("p", t)), h("div.acts", h("button.key.main", { onclick: () => close() }, "CLOSE"))); }
function ask(title, text, yes, go) { const close = sheet(h("h2", title), h("p", text), h("div.acts", h("button.key.main", { onclick: () => { close(); go(); } }, yes), h("button.key", { onclick: () => close() }, "CANCEL"))); }

function pickBand() {
  const edges = () => set().bandEdges || {};
  const mhz = (hz) => (hz / 1e6).toFixed(hz >= 1e8 ? 3 : 5).replace(/0+$/, "").replace(/\.$/, "");
  const parseMhz = (str) => { const v = parseFloat(String(str).trim().replace(",", ".")); return isFinite(v) && v > 0 ? v * 1e6 : NaN; };
  const saveEdge = async (id, loHz, hiHz) => {
    const next = { ...edges() };
    const b = S.bands.find((x) => x.id === id);
    // RESET, or values typed back to the ITU-region default, clear the override.
    if (loHz === null || (b && loHz === b.defLo && hiHz === b.defHi)) delete next[String(id)];
    else next[String(id)] = [loHz, hiHz];
    await save({ bandEdges: next });
    await refresh();
    // Redraw the sheet so new effective lo/hi and RESET visibility are current,
    // and the active band's sweep picks up the new range.
    close(); pickBand();
    if (id === set().band) { last = null; show(vName, true); restart(); }
  };
  const field = (val, onSet) => h("input", {
    value: mhz(val), style: "width:72px;font-size:12px;padding:2px 4px;border:1px solid var(--edge);background:var(--bg);color:var(--strong);border-radius:3px",
    onclick: (e) => e.stopPropagation(),
    onkeydown: (e) => { if (e.key === "Enter") e.target.blur(); if (e.key === "Escape") { e.target.value = mhz(val); e.target.blur(); } },
    onchange: (e) => { const hz = parseMhz(e.target.value); if (!isFinite(hz)) { toast("Type a frequency in MHz, e.g. 14.1", true); e.target.value = mhz(val); return; } onSet(hz); }
  });
  const applyReset = async (keep) => {
    await save({ bandEdges: keep });
    await refresh();
    close(); pickBand();
    last = null; show(vName, true); restart();
  };
  const resetGroup = (gi) => applyReset(Object.fromEntries(Object.entries(edges()).filter(([id]) => {
    const b = S.bands.find((x) => x.id === +id);
    return !b || b.group !== gi;
  })));
  const lastGi = S.groups.length - 1;
  const close = sheet(h("h2", "Bands"),
    h("p.muted", { style: "margin:4px 0 14px;font-size:13px" }, "Click a band to pick it. Type new lo / hi to narrow it; RESET to go back to the ITU-region default."),
    S.groups.map((g, gi) => {
      const cells = S.bands.filter((b) => b.group === gi).map((b) => {
        const c = calFor(b.lo, b.hi), isCustom = !!edges()[String(b.id)];
        return h("button", { className: (b.id === set().band ? "sel " : "") + (isCustom ? "custom" : ""), onclick: () => { close(); setBand(b.id); } },
          b.name,
          h("small", { className: c.kind === "ok" ? "" : "warn" }, c.kind === "ok" ? c.name : c.kind === "h4" ? "NanoVNA cal" : "no cal"),
          isCustom ? h("button.tiny.reset", { onclick: (e) => { e.stopPropagation(); saveEdge(b.id, null, null); } }, "RESET") : null,
          h("div.edge", { onclick: (e) => e.stopPropagation() },
            field(b.lo, (hz) => saveEdge(b.id, hz, b.hi)),
            h("span", "–"),
            field(b.hi, (hz) => saveEdge(b.id, b.lo, hz)),
            h("span", "MHz")));
      });
      if (gi === 0 && S.bands.some((b) => b.group === 0 && edges()[String(b.id)])) {
        cells.push(h("button.reset-cell", { onclick: (e) => { e.stopPropagation(); resetGroup(0); } },
          h("span", "Reset all HF"), h("small", "to ITU-region defaults")));
      }
      if (gi === lastGi && Object.keys(edges()).length) {
        cells.push(h("button.reset-cell", { onclick: (e) => { e.stopPropagation(); applyReset({}); } },
          h("span", "Reset ALL bands"), h("small", "to ITU-region defaults")));
      }
      return [h("h4", g), h("div.bands", cells)];
    }));
}
async function setBand(id, stay) {
  if (compare && compare.band !== id) compare = null;
  S.target = 0; marker = null;
  await save({ band: id, ...(vName === "charts" ? { chartLo: 0, chartHi: 0 } : {}) });
  if (!stay && !["check", "charts", "loss"].includes(vName)) show("check"); else { last = null; show(vName, true); restart(); }
}
function stepBand(dir) {
  const b = band(), g = b.group < 2 ? [0, 1] : [b.group];
  const list = S.bands.filter((x) => g.includes(x.group)).sort((p, q) => p.lo - q.lo), i = list.findIndex((x) => x.id === b.id) + dir;
  if (list[i]) setBand(list[i].id, true);
}

// ---------------------------------------------------------------- definitions on hover
// Readings are redrawn with every sweep, so this follows the mouse position, not the element.
let mouse = null;
function tipSync() { defSync(); readSync(); }

// Cursor readout on the graphs: the measured point nearest the mouse
const atX = (x) => { const [a, b] = geo.o.view || [last.f0, last.f1]; return a + (x - geo.L) / geo.pw * (b - a); }; // frequency at a place on the graph
function readAt() {
  const cv = mouse && S?.settings?.readout && document.elementFromPoint(...mouse); if (cv?.tagName !== "CANVAS") return null;
  const b = cv.getBoundingClientRect(), mx = mouse[0] - b.left, my = mouse[1] - b.top, z0 = set().ref, abs = (p) => [p[0] + b.left, p[1] + b.top];
  if (cv.id === "plot") {
    if (!geo?.pts || !last) return null;
    let i;
    if (geo.smith) { i = geo.at(mx, my); const [x, y] = geo.pts(i)[0]; if (Math.hypot(x - mx, y - my) > 40) return null; }
    else { if (mx < geo.L || mx > geo.L + geo.pw || my < geo.T || my > geo.T + geo.ph) return null; i = indexOf(last, atX(mx)); }
    const g = last.s11[i], f = freqOf(last, i), z = zOf(g), o = geo.o, k = o.kind;
    const rows = k === "s21" ? [["S21 gain", cap(dbOf(last.s21[i]), 2) + " dB"], o.showS11 && ["S11", cap(-rlOf(g, 50), 2) + " dB"]]
      : k === "rx" ? [["R", cap(z[0], 1) + " Ω"], ["X", cap(z[1], 1) + " Ω"]]
      : k === "rl" ? [["Return loss", rlOf(g, z0).toFixed(1) + " dB"]]
      : k === "smith" ? [["Impedance", fZ(z)], ["SWR", fSwr(swrOf(g, z0))]] : [["SWR", fSwr(swrOf(g, z0))]];
    if (k === "swr" && o.ref && f >= o.ref.f0 && f <= o.ref.f1) rows.push(["Saved", fSwr(swrOf(o.ref.s11[indexOf(o.ref, f)], z0))]);
    const inBand = (o.bands || []).find((q) => f >= q.lo && f <= q.hi);
    return { title: fFreq(f, 4) + (inBand ? "  ·  " + inBand.name : ""), rows, pts: geo.pts(i).map(abs), line: geo.smith ? null : [b.top + geo.T, geo.ph] };
  }
  if (cv.id === "hist" && tHist.length) {
    const w = cv.clientWidth - 82, hh = cv.clientHeight, i = Math.round((mx - 58) / w * 239); if (i < 0 || i >= tHist.length) return null;
    const ago = Math.round((Date.now() - tWhen[i]) / 1000);
    return { title: fFreq(set().tuneF), rows: [["SWR", fSwr(tHist[i])], ["When", ago < 1 ? "now" : ago < 60 ? ago + " s ago" : Math.floor(ago / 60) + " min " + ago % 60 + " s ago"]],
      pts: [abs([58 + i / 239 * w, hh - 20 - (Math.min(4, tHist[i]) - 1) / 3 * (hh - 40)])], line: [b.top + 20, hh - 40] };
  }
  if (cv.tdr && cv.geo && tdr) { // TDR: distance, impedance and reflection under the mouse
    const g = cv.geo; if (mx < g.L || mx > g.L + g.pw) return null; const i = Math.max(0, Math.min(tdr.z.length - 1, cv.tdr.at(mx))), z = tdr.z[i];
    return { title: len(tdrM(i)).join(" ") + " along the line", rows: [["Impedance", z >= 1000 ? "> 1 kΩ" : z.toFixed(1) + " Ω"], ["Reflection", tdr.imp[i].toFixed(3)]], pts: [abs([g.x(i), g.y(g.vals[i])])], line: [b.top + g.T, g.ph] };
  }
  if (cv.spark) {
    const s = cv.spark, i = Math.max(0, Math.min(s.s11.length - 1, Math.round(mx / b.width * (s.s11.length - 1))));
    return { title: fFreq(freqOf(s, i)), rows: [["SWR", fSwr(swrOf(s.s11[i], z0))]], pts: [], line: [b.top, b.height], x: b.left + i / (s.s11.length - 1) * b.width };
  }
  return null;
}
function readSync() {
  const r = readAt(), box = $("read"), ln = $("readline"), dots = [$("read1"), $("read2")];
  box.hidden = !r; ln.hidden = !r?.line; dots.forEach((d, i) => { d.hidden = !r?.pts[i]; if (!d.hidden) { d.style.left = r.pts[i][0] + "px"; d.style.top = r.pts[i][1] + "px"; } });
  if (!r) return;
  box.replaceChildren(h("b", r.title), r.rows.filter(Boolean).map(([k, v]) => h("div", h("span", k), h("strong", v))).reduce((f, e) => { f.append(e); return f; }, document.createDocumentFragment()));
  if (r.line) { ln.style.left = (r.x ?? r.pts[0][0]) + "px"; ln.style.top = r.line[0] + "px"; ln.style.height = r.line[1] + "px"; }
  const w = box.offsetWidth, hh = box.offsetHeight, [x, y] = mouse;
  box.style.left = (x + 18 + w > innerWidth - 6 ? x - 18 - w : x + 18) + "px";
  box.style.top = (y - 14 - hh < 6 ? y + 20 : y - 14 - hh) + "px";
}

function defSync() {
  const t = $("tip"), e = mouse && S?.settings?.tips && document.elementFromPoint(...mouse)?.closest("[data-tip]"), text = e && TIPS[e.dataset.tip]?.();
  if (!text) { t.className = ""; return; }
  if (t.dataset.k !== e.dataset.tip + text) { t.dataset.k = e.dataset.tip + text; t.replaceChildren(h("b", e.dataset.tip), text); }
  const r = e.getBoundingClientRect(), side = !!e.closest(".left"), w = t.offsetWidth, hh = t.offsetHeight;
  t.style.left = (side ? r.right + 8 : Math.max(8, Math.min(innerWidth - w - 8, r.left))) + "px";
  t.style.top = Math.max(8, Math.min(innerHeight - hh - 8, side ? r.top : r.top - hh - 8)) + "px";
  t.className = "on";
}
document.addEventListener("pointermove", (e) => { mouse = [e.clientX, e.clientY]; tipSync(); });
document.addEventListener("pointerdown", (e) => { mouse = [e.clientX, e.clientY]; tipSync(); });
document.documentElement.addEventListener("pointerleave", () => { mouse = null; tipSync(); });

let toastT;
function toast(text, bad, act) {
  const t = $("toast"); t.replaceChildren(h("span", text), act ? h("button.key", { onclick: act[1] }, act[0]) : ""); t.className = "on" + (bad ? " bad" : "");
  clearTimeout(toastT); toastT = setTimeout(() => { t.className = ""; }, act || bad ? 8000 : 3500);
}

// ---------------------------------------------------------------- exports
const calNote = (c) => c.kind === "ok" ? "calibration: " + c.name : c.kind === "h4" ? "calibration stored on the NanoVNA" : "NOT CALIBRATED";
async function exportAs(kind, s, name) {
  if (!s) return toast("Wait for a sweep first.", true);
  const note = `${S.demo ? "SIMULATED DEMO DATA, " : ""}${s.at}, ${s.s11.length} points, ${calNote(s.cal)}`;
  try { savedTo(await api("export", { kind, name: (S.demo ? "DEMO-" : "") + name, note, f0: s.f0, f1: s.f1, s11: s.s11, s21: s.s21 || null })); } catch (e) { toast(e.message, true); }
}
function savedTo(r) { toast("Saved " + r.name, false, ["OPEN FOLDER", () => api("reveal", { what: "files" })]); }

// A one-page picture: DipDesk's black and yellow on a white page, so it prints well.
// Yellow is for areas only; text and lines use darker tones that show on white.
const PAPER = { bg: "#ffffff", panel: "#f6f4ec", text: "#1a1a1a", strong: "#000000", muted: "#5e5a4e", para: "#2a2a2a", edge: "#8a8576", rule: "#e4e0d2",
  accent: "#806000", shade: "#ffd000", good: "#0b7a3b", warn: "#b85000", trace: "#1a1a1a", fill: "#fff9df", limit: "#3f9a66", star: "#e6a500", "ck-good": "#0b7a3b", "ck-ok": "#aa6e00", "ck-bad": "#c41e1e", "ck-mark": "#b85000" };
// rows: [label, value, "good" or "warn"]
async function report(s, o, name, title, rows) {
  if (!s) return toast("Wait for a sweep first.", true);
  const W = 1600, H = 1000, p = PAPER, cv = h("canvas"), c = cv.getContext("2d"); cv.width = W * 2; cv.height = H * 2; c.scale(2, 2);
  c.fillStyle = p.bg; c.fillRect(0, 0, W, H);
  c.fillStyle = "#000"; c.fillRect(0, 0, W, 112); c.fillStyle = p.shade; c.fillRect(0, 112, W, 5); c.fillRect(0, 0, 112, 112);
  c.strokeStyle = "#000"; c.lineWidth = 12; c.beginPath(); c.moveTo(14, 25); c.bezierCurveTo(38, 28, 42, 84, 58, 84); c.bezierCurveTo(74, 84, 77, 32, 98, 25); c.stroke(); // the app's icon
  c.textBaseline = "alphabetic"; c.fillStyle = p.shade; c.font = `700 40px ${FONT}`; c.fillText(title, 140, 56);
  c.font = `20px ${FONT}`; c.fillStyle = "#cfcfcf"; c.fillText(`${s.at}   ·   ${S.file ? "File " + S.file.name : "NanoVNA"}   ·   ${s.points || s.s11.length + " points"}   ·   ${calNote(s.cal)}`, 140, 90);
  if (S.demo) { c.fillStyle = "#ff9e1b"; c.font = `700 24px ${FONT}`; c.textAlign = "right"; c.fillText("SIMULATED DEMO DATA", W - 50, 54); c.textAlign = "left"; }
  const step = Math.min(84, 800 / rows.length); let y = 142;
  for (const [k, v, tone] of rows) {
    if (tone) { c.fillStyle = p.panel; c.fillRect(36, y, 324, step - 6); c.fillStyle = tone === "good" ? p.good : p.warn; c.fillRect(36, y, 6, step - 6); }
    c.font = `18px ${FONT}`; c.fillStyle = p.muted; c.fillText(k, 56, y + 25); c.font = `600 26px ${FONT}`; c.fillStyle = tone ? p[tone] : p.strong; c.fillText(v, 56, y + 56, 298); y += step;
  }
  c.save(); c.translate(390, 138); drawChart(c, W - 430, H - 200, p, s, o); c.restore();
  c.textAlign = "left"; c.textBaseline = "alphabetic"; c.fillStyle = p.rule; c.fillRect(0, H - 48, W, 1); c.font = `16px ${FONT}`; c.fillStyle = p.muted; c.fillText(`${S.app} ${S.version}`, 56, H - 19);
  try { savedTo(await api("save", { name: (S.demo ? "DEMO-" : "") + name, png: cv.toDataURL("image/png") })); } catch (e) { toast(e.message, true); }
}

async function loadSaved() { S.savedList = await api("results").catch(() => []); S.saved = S.savedList.length; }

// ---------------------------------------------------------------- keyboard
document.addEventListener("keydown", (e) => {
  if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || $("layer").firstChild || e.ctrlKey || e.altKey || !S) return;
  const k = e.key, go = (f) => { e.preventDefault(); f(); };
  if (k === " " && V.job && e.target.tagName !== "BUTTON") go(togglePause);
  else if ((k === "ArrowLeft" || k === "ArrowRight") && last && V.chart) go(() => moveMarker((k === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 10 : 1)));
  else if (V.onkey) V.onkey(k, go);
});
function togglePause() { paused = !paused; drawStatus(); drawKeys(); wake?.(); }
function markIndex() { if (!last) return null; return marker == null ? indexOf(last, V.follow ? V.follow(last) : last.check.fDip || last.f0) : indexOf(last, marker); }
function moveMarker(d) { const i = Math.max(0, Math.min(last.s11.length - 1, markIndex() + d)); marker = freqOf(last, i); V.update(); }
