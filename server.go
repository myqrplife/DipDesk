package main

// The interface is a page shown in the app's own window. It talks to this
// server, which listens on this PC only and needs the token made at start-up.

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"embed"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	appName    = "DipDesk"
	appVersion = "0.7.0"
)

//go:embed ui
var uiFiles embed.FS

type Coax struct {
	Name string  `json:"name"`
	VF   float64 `json:"vf"`
}

var coaxTable = []Coax{{"RG-58", .66}, {"RG-8X", .78}, {"RG-213", .66}, {"LMR-240", .84}, {"LMR-400", .85},
	{"RG-174", .66}, {"RG-316", .69}, {"RG-6", .85}, {"RG-59", .66}}

type lossBand struct {
	Name string
	F    float64
}

var lossTable = []lossBand{{"160m", 1850000}, {"80m", 3650000}, {"60m", 5368500}, {"40m", 7150000}, {"30m", 10125000},
	{"20m", 14175000}, {"17m", 18118000}, {"15m", 21225000}, {"12m", 24940000}, {"10m", 28500000}, {"6m", 50300000},
	{"2m", 146000000}, {"1.25m", 223500000}, {"70cm", 440000000}, {"LoRa 868", 868000000}, {"33cm (LoRa 915)", 915000000}, {"23cm", 1270000000}}

type CalRange struct {
	Name   string  `json:"name"`
	Label  string  `json:"label"`
	Lo     float64 `json:"lo"`
	Hi     float64 `json:"hi"`
	Points int     `json:"points"`
}

var calRanges = []CalRange{
	{"HF ALL", "HF all bands", 1.5e6, 31e6, 401},
	{"VHF/UHF", "VHF / UHF", 45e6, 475e6, 802},
	{"LoRa/33cm", "LoRa / 33cm", 800e6, 1000e6, 401},
	tdrCal,
}

type calSession struct {
	r                 CalRange
	thru              bool
	step              int
	open, short, load []complex128
	leak, thru11, t21 []complex128
}

type App struct {
	mu       sync.Mutex
	dev      *Device
	sim      *Sim
	store    *Store
	settings Settings
	cals     []*Calibration
	cal      *calSession
	coaxOpen []complex128
	coaxCal  string
	coaxF    [2]float64
	progress float64
	token    string
	addr     string
	outDir   string
	lastSeen time.Time
	tickets  map[string]bool // one-time start addresses
	choke    *chokeState
	file     *tsFile // a Touchstone file being looked at, in place of the NanoVNA
	ref      *tsFile // a Touchstone file drawn behind live readings, to compare a change
}

func newApp(root, out string) *App {
	b := make([]byte, 16)
	rand.Read(b)
	a := &App{store: &Store{root: root}, token: hex.EncodeToString(b), outDir: out, lastSeen: time.Now()}
	a.settings = a.store.LoadSettings()
	a.cals = a.store.Cals()
	return a
}

type userError string

func (e userError) Error() string { return string(e) }

func (a *App) listen() (net.Listener, error) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err == nil {
		a.addr = l.Addr().String()
	}
	return l, err
}

func (a *App) url() string { return "http://" + a.addr + "/?t=" + a.token }

// ticket makes an address that opens the app once.
func (a *App) ticket() string {
	b := make([]byte, 16)
	rand.Read(b)
	k := hex.EncodeToString(b)
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.tickets == nil {
		a.tickets = map[string]bool{}
	}
	a.tickets[k] = true
	return "http://" + a.addr + "/start?k=" + k
}

// ticketFrom asks another running copy for one. "" if it doesn't answer.
func ticketFrom(base, token string) string {
	r, err := http.NewRequest("GET", base+"/api/ticket", nil)
	if err != nil {
		return ""
	}
	r.Header.Set("X-Token", token)
	resp, err := (&http.Client{Timeout: 3 * time.Second}).Do(r)
	if err != nil {
		return ""
	}
	defer resp.Body.Close()
	var u string
	if resp.StatusCode != http.StatusOK || json.NewDecoder(resp.Body).Decode(&u) != nil {
		return ""
	}
	return u
}

func (a *App) handler() http.Handler {
	ui, _ := fs.Sub(uiFiles, "ui")
	mux := http.NewServeMux()
	files := http.FileServer(http.FS(ui))
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'")
		files.ServeHTTP(w, r)
	})
	mux.HandleFunc("/start", func(w http.ResponseWriter, r *http.Request) {
		k := r.URL.Query().Get("k")
		a.mu.Lock()
		ok := a.tickets[k]
		delete(a.tickets, k)
		a.mu.Unlock()
		if !ok {
			http.Error(w, "This address has been used. Start DipDesk again.", http.StatusForbidden)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		http.Redirect(w, r, "/?t="+a.token, http.StatusSeeOther)
	})
	api := func(path string, f func(*http.Request) (any, error)) {
		mux.HandleFunc("/api/"+path, func(w http.ResponseWriter, r *http.Request) {
			if subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Token")), []byte(a.token)) != 1 {
				http.Error(w, "forbidden", http.StatusForbidden)
				return
			}
			r.Body = http.MaxBytesReader(w, r.Body, 64<<20)
			v, err := f(r)
			w.Header().Set("Content-Type", "application/json")
			if err != nil {
				w.WriteHeader(http.StatusBadRequest)
				v = map[string]string{"error": err.Error()}
			}
			if v == nil {
				v = map[string]bool{"ok": true}
			}
			json.NewEncoder(w).Encode(v)
		})
	}
	api("ticket", func(*http.Request) (any, error) { return a.ticket(), nil })
	api("state", a.apiState)
	api("file", a.apiFile)
	api("ports", func(*http.Request) (any, error) { return allPorts(), nil })
	api("connect", a.apiConnect)
	api("disconnect", func(*http.Request) (any, error) { a.disconnect(); return nil, nil })
	api("settings", a.apiSettings)
	api("attach", a.apiAttach)
	api("sweep", a.apiSweep)
	api("progress", func(*http.Request) (any, error) {
		a.mu.Lock()
		defer a.mu.Unlock()
		return a.progress, nil
	})
	api("multi", a.apiMulti)
	api("wide", a.apiWide)
	api("cable", a.apiCable)
	api("tdr", a.apiTDR)
	api("choke", a.apiChoke)
	api("coax", a.apiCoax)
	api("cal/begin", a.apiCalBegin)
	api("cal/measure", a.apiCalMeasure)
	api("cal/redo", a.apiCalRedo)
	api("cal/cancel", func(*http.Request) (any, error) { a.mu.Lock(); a.cal = nil; a.mu.Unlock(); return nil, nil })
	api("cal/delete", a.apiCalDelete)
	api("results", a.apiResults)
	api("export", a.apiExport)
	api("save", a.apiSave)
	api("savecsv", func(r *http.Request) (any, error) {
		q, err := body[struct{ Name, Text string }](r)
		if err != nil {
			return nil, err
		}
		return a.writeOut(q.Name, ".csv", []byte(q.Text))
	})
	api("reveal", a.apiReveal)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != a.addr { // another site pointing its name at this PC
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		a.mu.Lock()
		a.lastSeen = time.Now()
		a.mu.Unlock()
		mux.ServeHTTP(w, r)
	})
}

func body[T any](r *http.Request) (T, error) {
	var v T
	err := json.NewDecoder(r.Body).Decode(&v)
	if err != nil {
		err = userError("bad request")
	}
	return v, err
}

// ---------------------------------------------------------------------------

type calInfo struct {
	ID      string  `json:"id"`
	Name    string  `json:"name"`
	Lo      float64 `json:"lo"`
	Hi      float64 `json:"hi"`
	Points  int     `json:"points"`
	Created string  `json:"created"`
	HasThru bool    `json:"hasThru"`
}

func (a *App) apiState(*http.Request) (any, error) {
	a.mu.Lock()
	dev := a.dev
	a.mu.Unlock()
	st := map[string]any{"connected": false, "app": appName, "version": appVersion}
	if dev != nil {
		bat := dev.Battery()
		if err := dev.Dead(); err != nil {
			a.dropDead(dev)
			st["lost"] = err.Error()
		} else {
			st["connected"] = true
			st["device"] = map[string]any{"port": dev.PortName, "board": dev.Board, "version": dev.Version,
				"maxPoints": dev.MaxPoints, "battery": bat, "ownCal": dev.DevCal}
		}
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if f := a.file; f != nil {
		st["connected"] = true
		st["file"] = map[string]any{"name": f.Name, "note": f.Note, "f0": f.lo(), "f1": f.hi(), "points": len(f.F), "s21": f.S21 != nil}
	}
	if f := a.ref; f != nil {
		st["ref"] = map[string]any{"name": f.Name, "f0": f.lo(), "f1": f.hi(), "s21": f.S21 != nil}
	}
	if a.sim != nil {
		st["demo"] = map[string]any{"attached": a.sim.Attached(), "parts": simParts}
	}
	cals := []calInfo{}
	for _, c := range a.cals {
		cals = append(cals, calInfo{c.ID, c.Name, c.Lo, c.Hi, c.Points, c.Created, c.HasThru})
	}
	st["cals"], st["settings"], st["bands"] = cals, a.settings, bandsFor(a.settings.Region, a.settings.BandEdges)
	st["groups"], st["modes"], st["coax"], st["calRanges"] = groupNames, modeNames, coaxTable, calRanges
	st["outDir"], st["dataDir"] = a.outDir, a.store.dir()
	return st, nil
}

func (a *App) dropDead(dev *Device) {
	a.mu.Lock()
	mine := a.dev == dev
	if mine {
		a.dev, a.cal = nil, nil
		a.setSim(nil)
	}
	a.mu.Unlock()
	if mine {
		dev.Close()
	}
}

// setSim switches between real and demo data. Call with a.mu held.
func (a *App) setSim(s *Sim) {
	a.sim = s
	a.store.demo = s != nil
	a.cals = a.store.Cals()
	a.coaxOpen = nil
}

func (a *App) disconnect() {
	a.mu.Lock()
	dev := a.dev
	a.dev, a.cal, a.file = nil, nil, nil
	a.setSim(nil)
	a.mu.Unlock()
	if dev != nil {
		dev.Close()
	}
}

func (a *App) apiConnect(r *http.Request) (any, error) {
	q, err := body[struct{ Port string }](r)
	if err != nil {
		return nil, err
	}
	a.disconnect()
	var p Port
	var sim *Sim
	name := q.Port
	if q.Port == "demo" {
		sim = newSim(true)
		p, name = sim, "Demo"
	} else if q.Port == "demo-v2" { // for testing: a simulated NanoVNA V2
		sim = newSimV2(true)
		p, name = sim, "Demo"
	} else if isWireless(q.Port) {
		if p, err = openWireless(q.Port); err != nil {
			return nil, err
		}
		name = wirelessLabel(q.Port)
	} else if p, err = openSerial(q.Port); err != nil {
		return nil, err
	}
	dev, err := openDevice(p, name)
	if err != nil {
		if isWireless(q.Port) {
			err = hungUp(err)
		}
		return nil, err
	}
	a.mu.Lock()
	a.dev = dev
	a.setSim(sim)
	a.mu.Unlock()
	return nil, nil
}

func (a *App) apiSettings(r *http.Request) (any, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	body, err := io.ReadAll(r.Body)
	if err != nil {
		return nil, userError("bad request")
	}
	// Go's json.Unmarshal merges map keys into an existing non-nil map, so a
	// client that drops an entry (e.g. RESET clearing a band override) would
	// leave the old key in place. For every map the request explicitly names,
	// nil the target first so the decode replaces the map wholesale.
	var probe map[string]json.RawMessage
	if json.Unmarshal(body, &probe) != nil {
		return nil, userError("bad request")
	}
	v := a.settings // fields not sent keep their value
	if _, ok := probe["bandEdges"]; ok {
		v.BandEdges = nil
	}
	if json.Unmarshal(body, &v) != nil {
		return nil, userError("bad request")
	}
	v.clean()
	a.settings = v
	return nil, a.store.SaveSettings(v)
}

func (a *App) apiAttach(r *http.Request) (any, error) {
	q, err := body[struct{ Part string }](r)
	if err != nil {
		return nil, err
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.sim == nil {
		return nil, userError("only in the demo")
	}
	for _, p := range simParts {
		if p[0] == q.Part {
			a.sim.Attach(q.Part)
			return nil, nil
		}
	}
	return nil, userError("no such part")
}

// ---------------------------------------------------------------------------
// Sweeps

type usedCal struct {
	Kind string `json:"kind"` // ok = made here, h4 = the unit's own, none
	Name string `json:"name"`
	Thru bool   `json:"thru"`
}

// pickCal chooses the narrowest calibration made here that covers lo..hi.
func (a *App) pickCal(lo, hi float64, needThru bool) *Calibration {
	var best *Calibration
	for _, c := range a.cals {
		if c.Lo > lo || c.Hi < hi || needThru && !c.HasThru {
			continue
		}
		if best == nil || c.Hi-c.Lo < best.Hi-best.Lo {
			best = c
		}
	}
	return best
}

func (a *App) device() (*Device, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.file != nil {
		return nil, userError("That needs the NanoVNA. Close the file first.")
	}
	if a.dev == nil {
		return nil, userError("The NanoVNA is not connected.")
	}
	return a.dev, nil
}

func (a *App) setProgress(p float64) { a.mu.Lock(); a.progress = p; a.mu.Unlock() }

const maxFreq = 1.5e9

// sweep measures with the best calibration there is for calLo..calHi.
func (a *App) sweep(ctx context.Context, f0, f1 float64, n, avg int, w21 bool, calLo, calHi float64) (s11, s21 []complex128, u usedCal, err error) {
	a.mu.Lock()
	file := a.file
	a.mu.Unlock()
	if file != nil {
		return file.sweep(f0, f1, n, w21)
	}
	dev, err := a.device()
	if err != nil {
		return
	}
	if !(f0 >= 10e3 && f1 >= f0 && f1 <= maxFreq) {
		err = userError("The sweep must be between 10 kHz and 1500 MHz, low end first.")
		return
	}
	n = min(max(n, 11), 6401)
	avg = min(max(avg, 1), 32)
	a.mu.Lock()
	var c *Calibration
	for _, thru := range []bool{w21, false} {
		if c = a.pickCal(f0, f1, thru); c == nil {
			c = a.pickCal(calLo, calHi, thru)
		}
		if c != nil {
			break
		}
	}
	a.progress = 0
	a.mu.Unlock()
	raw := c != nil
	s11, s21, err = dev.Scan(ctx, f0, f1, n, avg, raw, w21, a.setProgress)
	if err != nil {
		if dev.Dead() != nil {
			a.dropDead(dev)
		}
		return
	}
	switch {
	case c != nil:
		c.apply(f0, f1, s11, s21)
		u = usedCal{"ok", c.Name, c.HasThru}
	case dev.DevCal:
		u = usedCal{"h4", "NanoVNA", true}
	default:
		u = usedCal{Kind: "none"}
	}
	return
}

func round6(v []complex128) [][2]float64 {
	o := make([][2]float64, len(v))
	for i, c := range v {
		o[i] = [2]float64{math.Round(real(c)*1e7) / 1e7, math.Round(imag(c)*1e7) / 1e7}
	}
	return o
}

func (a *App) apiSweep(r *http.Request) (any, error) {
	q, err := body[struct {
		F0, F1, CalLo, CalHi float64
		Points, Avg          int
		S21                  bool
	}](r)
	if err != nil {
		return nil, err
	}
	if q.CalLo == 0 {
		q.CalLo, q.CalHi = q.F0, q.F1
	}
	a.mu.Lock()
	if a.file != nil { // show what the file has of this range
		q.F0, q.F1 = max(q.F0, a.file.lo()), min(q.F1, a.file.hi())
	}
	a.mu.Unlock()
	s11, s21, u, err := a.sweep(r.Context(), q.F0, q.F1, q.Points, q.Avg, q.S21, q.CalLo, q.CalHi)
	if err != nil {
		return nil, err
	}
	a.mu.Lock()
	z0 := float64(a.settings.Ref)
	a.mu.Unlock()
	out := map[string]any{"f0": q.F0, "f1": q.F1, "s11": round6(s11), "cal": u, "check": analyzeCheck(q.F0, q.F1, s11, z0),
		"at": time.Now().Format("2006-01-02 15:04:05")}
	if q.S21 {
		out["s21"], out["filter"] = round6(s21), analyzeFilter(q.F0, q.F1, s21)
	}
	a.mu.Lock()
	ref := a.ref
	a.mu.Unlock()
	if r := ref.part(q.F0, q.F1, len(s11)); r != nil {
		out["ref"] = r
	}
	return out, nil
}

// apiMulti measures one band of a multi-band scan.
func (a *App) apiMulti(r *http.Request) (any, error) {
	q, err := body[struct{ Band int }](r)
	if err != nil || q.Band < 0 || q.Band >= len(bandTable) {
		return nil, userError("bad request")
	}
	a.mu.Lock()
	b, z0 := bandsFor(a.settings.Region, a.settings.BandEdges)[q.Band], float64(a.settings.Ref)
	a.mu.Unlock()
	s11, _, u, err := a.sweep(r.Context(), b.Lo, b.Hi, 101, 1, false, b.Lo, b.Hi)
	if err != nil {
		return nil, err
	}
	best, at := swrHigh, b.Lo
	for i, g := range s11 {
		if s := swrOf(rereference(g, z0)); s < best {
			best, at = s, freqAt(b.Lo, b.Hi, len(s11), i)
		}
	}
	return map[string]any{"swr": best, "f": at, "cal": u, "s11": round6(s11)}, nil
}

type wideSeg struct {
	From int     `json:"from"` // point numbers, To included
	To   int     `json:"to"`
	Cal  usedCal `json:"cal"`
}

// apiWide measures one evenly spaced sweep that may be wider than any single
// calibration: each stretch is corrected with the calibration that covers it.
func (a *App) apiWide(r *http.Request) (any, error) {
	q, err := body[struct {
		F0, F1 float64
		Points int
	}](r)
	if err != nil {
		return nil, err
	}
	if !(q.F0 >= 10e3 && q.F1 > q.F0 && q.F1 <= maxFreq) {
		return nil, userError("The sweep must be between 10 kHz and 1500 MHz, low end first.")
	}
	dev, err := a.device()
	if err != nil {
		return nil, err
	}
	n := min(max(q.Points, 11), 6401)
	a.mu.Lock()
	whole, cals, z0 := a.pickCal(q.F0, q.F1, false), a.cals, float64(a.settings.Ref)
	a.progress = 0
	a.mu.Unlock()
	calAt := func(f float64) *Calibration { // the widest that covers f, so one band's own doesn't split the sweep
		best := whole
		if whole == nil {
			for _, c := range cals {
				if c.Lo <= f && c.Hi >= f && (best == nil || c.Hi-c.Lo > best.Hi-best.Lo) {
					best = c
				}
			}
		}
		return best
	}
	s11, segs := make([]complex128, 0, n), []wideSeg{}
	for i := 0; i < n; {
		c, j := calAt(freqAt(q.F0, q.F1, n, i)), i+1
		for j < n && calAt(freqAt(q.F0, q.F1, n, j)) == c {
			j++
		}
		// A lone point is measured together with a neighbour that is then dropped
		lo, hi := i, j
		if hi-lo < 2 {
			if hi < n {
				hi++
			} else {
				lo--
			}
		}
		fa, fb := freqAt(q.F0, q.F1, n, lo), freqAt(q.F0, q.F1, n, hi-1)
		v, _, err := dev.Scan(r.Context(), fa, fb, hi-lo, 1, c != nil, false, func(p float64) {
			a.setProgress((float64(i) + p*float64(j-i)) / float64(n))
		})
		if err != nil {
			if dev.Dead() != nil {
				a.dropDead(dev)
			}
			return nil, err
		}
		u := usedCal{Kind: "none"}
		if c != nil {
			c.apply(fa, fb, v, nil)
			u = usedCal{"ok", c.Name, c.HasThru}
		} else if dev.DevCal {
			u = usedCal{"h4", "NanoVNA", true}
		}
		s11 = append(s11, v[i-lo:j-lo]...)
		segs = append(segs, wideSeg{i, j - 1, u})
		i = j
	}
	return map[string]any{"f0": q.F0, "f1": q.F1, "s11": round6(s11), "segs": segs, "check": analyzeCheck(q.F0, q.F1, s11, z0),
		"at": time.Now().Format("2006-01-02 15:04:05")}, nil
}

// ---------------------------------------------------------------------------
// Cable Check and Coax Test

const (
	hfLo, hfHi     = 1.5e6, 31e6
	vhfLo, vhfHi   = 45e6, 475e6
	loraLo, loraHi = 800e6, 1000e6
	shfLo, shfHi   = 1240e6, 1300e6
)

type cableSweep struct {
	f0, f1 float64
	s11    []complex128
	cal    usedCal
}

func (a *App) cableSweep(ctx context.Context, lo, hi float64) (*cableSweep, error) {
	s, _, u, err := a.sweep(ctx, lo, hi, 401, 1, false, lo, hi)
	if err != nil {
		return nil, err
	}
	return &cableSweep{lo, hi, s, u}, nil
}

func (a *App) apiCable(r *http.Request) (any, error) {
	type lossRow struct {
		Name  string  `json:"name"`
		F     float64 `json:"f"`
		Loss  float64 `json:"loss"`
		Rough bool    `json:"rough"`
	}
	var sw [4]*cableSweep
	var cr [4]CableResult
	worst := "ok"
	for i, rg := range [][2]float64{{hfLo, hfHi}, {vhfLo, vhfHi}, {loraLo, loraHi}, {shfLo, shfHi}} {
		s, err := a.cableSweep(r.Context(), rg[0], rg[1])
		if err != nil {
			return nil, err
		}
		if s.cal.Kind == "none" {
			if i == 0 {
				worst = "none"
			}
			continue
		}
		if s.cal.Kind == "h4" && i == 0 && worst == "ok" {
			worst = "h4"
		}
		sw[i], cr[i] = s, analyzeCable(s.f0, s.f1, s.s11)
	}
	ok := func(c CableResult) bool { return c.Valid && !c.Alias }
	// Short cables: VHF turns the phase further and reads finer. Long ones: only HF can follow.
	res := cr[0]
	if ok(cr[1]) && (!ok(cr[0]) || cMps*0.66*cr[0].Delay/2 < 15) {
		res = cr[1]
	}
	lossAt := func(f float64) (l float64, rough bool) {
		for i, s := range sw {
			if s != nil && !cr[i].Loaded && f >= s.f0 && f <= s.f1 {
				return cableLossAt(s.f0, s.f1, s.s11, f), s.cal.Kind != "ok"
			}
		}
		return -1, false
	}
	rows, rough := []lossRow{}, false
	for _, t := range lossTable {
		l, rg := lossAt(t.F)
		rough = rough || rg
		rows = append(rows, lossRow{t.Name, t.F, l, rg})
	}
	return map[string]any{"cable": res, "table": rows, "cal": worst, "rough": rough}, nil
}

// apiCoax: step "open" then "short".
func (a *App) apiCoax(r *http.Request) (any, error) {
	q, err := body[struct{ Step string }](r)
	if err != nil {
		return nil, err
	}
	if q.Step == "open" {
		s, err := a.cableSweep(r.Context(), hfLo, hfHi)
		if err != nil {
			return nil, err
		}
		if s.cal.Kind == "none" {
			return nil, userError("No reading: calibrate HF all bands first (and VHF/UHF for short cables).")
		}
		c := analyzeCable(s.f0, s.f1, s.s11)
		if c.Valid && !c.Alias && !c.Loaded && cMps*0.66*c.Delay/2 < 10 {
			v, err := a.cableSweep(r.Context(), vhfLo, vhfHi)
			if err != nil {
				return nil, err
			}
			// Keep HF unless the VHF reading is at least as well calibrated and agrees
			if vc := analyzeCable(v.f0, v.f1, v.s11); v.cal.Kind == s.cal.Kind && vc.Valid && !vc.Alias && vc.Short == c.Short {
				s, c = v, vc
			}
		}
		switch {
		case c.Loaded:
			return nil, userError("Most of the signal is soaked up at the far end: take the antenna or load off.")
		case c.Alias:
			return nil, userError("Too long for this sweep to measure.")
		case c.Short:
			return nil, userError("The far end reads as a short. Open it and measure again. If it is already open, the cable has a fault.")
		}
		a.mu.Lock()
		a.coaxOpen, a.coaxF, a.coaxCal = s.s11, [2]float64{s.f0, s.f1}, s.cal.Kind
		a.mu.Unlock()
		return map[string]any{"cable": c, "cal": s.cal.Kind}, nil
	}
	a.mu.Lock()
	open, f := a.coaxOpen, a.coaxF
	a.mu.Unlock()
	if open == nil {
		return nil, userError("Measure with the far end open first.")
	}
	s, err := a.cableSweep(r.Context(), f[0], f[1])
	if err != nil {
		return nil, err
	}
	if c := analyzeCable(s.f0, s.f1, s.s11); !c.Valid || !c.Short || c.Loaded {
		return nil, userError("The far end doesn't read as a short. Check the short and measure again.")
	}
	return map[string]any{"z0": coaxZ0(open, s.s11), "cal": s.cal.Kind}, nil
}

// ---------------------------------------------------------------------------
// Calibration wizard

func (a *App) apiCalBegin(r *http.Request) (any, error) {
	q, err := body[struct {
		Name   string
		Lo, Hi float64
		Thru   bool
	}](r)
	if err != nil {
		return nil, err
	}
	if _, err = a.device(); err != nil {
		return nil, err
	}
	if !(q.Lo >= 50e3 && q.Hi >= q.Lo+10e3 && q.Hi <= maxFreq) {
		return nil, userError("A calibration must lie between 50 kHz and 1500 MHz, low end first.")
	}
	rg := CalRange{Name: q.Name, Lo: math.Round(q.Lo), Hi: math.Round(q.Hi), Points: 401}
	if span := q.Hi - q.Lo; span > 600e6 {
		rg.Points = 1604
	} else if span > 250e6 {
		rg.Points = 802
	}
	if rg.Name = strings.TrimSpace(rg.Name); rg.Name == "" {
		rg.Name = "Custom"
	}
	a.mu.Lock()
	a.cal = &calSession{r: rg, thru: q.Thru}
	a.mu.Unlock()
	return map[string]any{"range": rg, "step": 0}, nil
}

func (a *App) apiCalRedo(*http.Request) (any, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.cal == nil {
		return nil, userError("No calibration in progress.")
	}
	a.cal.step = 0
	return map[string]any{"step": 0}, nil
}

// apiCalMeasure measures the part for the current step. With accept it keeps a
// part that was just flagged as looking wrong.
func (a *App) apiCalMeasure(r *http.Request) (any, error) {
	q, err := body[struct{ Accept bool }](r)
	if err != nil {
		return nil, err
	}
	dev, err := a.device()
	if err != nil {
		return nil, err
	}
	a.mu.Lock()
	c := a.cal
	a.mu.Unlock()
	if c == nil {
		return nil, userError("No calibration in progress.")
	}
	if !q.Accept {
		s11, s21, err := dev.Scan(r.Context(), c.r.Lo, c.r.Hi, c.r.Points, 2, true, c.thru && c.step >= 2, a.setProgress)
		if err != nil {
			if dev.Dead() != nil {
				a.dropDead(dev)
			}
			return nil, err
		}
		warn := 0
		switch c.step {
		case 0:
			c.open = s11
		case 1:
			c.short = s11
			warn = checkPart(1, c.open, c.short, nil)
		case 2:
			c.load, c.leak = s11, s21
			warn = checkPart(2, c.open, c.short, c.load)
		case 3:
			c.thru11, c.t21 = s11, s21
			warn = checkThru(c.t21, c.leak)
		}
		if warn != 0 {
			return map[string]any{"step": c.step, "warn": warn}, nil
		}
	} else if c.step == 1 && c.short == nil || c.step == 2 && c.load == nil || c.step == 3 && c.t21 == nil {
		return nil, userError("Measure this part first.")
	}
	c.step++
	if c.step < 3 || c.step == 3 && c.thru {
		return map[string]any{"step": c.step, "warn": 0}, nil
	}
	done := computeCal(c.open, c.short, c.load, c.leak, c.thru11, c.t21)
	done.Name, done.Lo, done.Hi = c.r.Name, c.r.Lo, c.r.Hi
	done.Created = time.Now().Format("2006-01-02 15.04.05")
	a.mu.Lock()
	defer a.mu.Unlock()
	a.cal = nil
	if err := a.store.SaveCal(done); err != nil {
		return nil, fmt.Errorf("the calibration could not be saved: %w", err)
	}
	a.cals = a.store.Cals()
	return map[string]any{"done": true, "range": c.r, "thru": c.thru}, nil
}

func (a *App) apiCalDelete(r *http.Request) (any, error) {
	q, err := body[struct{ ID string }](r)
	if err != nil {
		return nil, err
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	err = a.store.DeleteCal(q.ID)
	a.cals = a.store.Cals()
	return nil, err
}

// ---------------------------------------------------------------------------
// Saved results and files

func (a *App) apiResults(r *http.Request) (any, error) {
	if r.Method == http.MethodGet {
		v := a.store.Results()
		if v == nil {
			v = []SavedResult{}
		}
		return v, nil
	}
	q, err := body[struct {
		Add    *SavedResult
		Delete int
		ID     int
		Note   *string
	}](r)
	switch {
	case err != nil:
		return nil, err
	case q.Add != nil:
		if len(q.Add.S11) < 2 || q.Add.Band < 0 || q.Add.Band >= len(bandTable) {
			return nil, userError("bad request")
		}
		q.Add.Created = time.Now().Format("2006-01-02 15:04")
		id, err := a.store.AddResult(*q.Add)
		return map[string]int{"id": id}, err
	case q.Delete > 0:
		return nil, a.store.EditResult(q.Delete, nil)
	case q.Note != nil:
		return nil, a.store.EditResult(q.ID, q.Note)
	}
	return nil, userError("bad request")
}

func (a *App) writeOut(name, ext string, data []byte) (any, error) {
	if err := os.MkdirAll(a.outDir, 0o755); err != nil {
		return nil, err
	}
	base := safeName(name) + "_" + time.Now().Format("2006-01-02_150405")
	for i := 0; ; i++ {
		n := base
		if i > 0 {
			n += "-" + strconv.Itoa(i+1)
		}
		p := filepath.Join(a.outDir, n+ext)
		f, err := os.OpenFile(p, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
		if errors.Is(err, fs.ErrExist) && i < 100 {
			continue
		}
		if err != nil {
			return nil, err
		}
		_, err = f.Write(data)
		if e := f.Close(); err == nil {
			err = e
		}
		return map[string]string{"path": p, "name": n + ext}, err
	}
}

func (a *App) apiExport(r *http.Request) (any, error) {
	q, err := body[struct {
		Kind, Name, Note string
		F0, F1           float64
		S11, S21         [][2]float64
	}](r)
	if err != nil {
		return nil, err
	}
	s11, s21 := unpack(q.S11), unpack(q.S21)
	if len(s11) < 2 || len(s21) != 0 && len(s21) != len(s11) {
		return nil, userError("There is no sweep to export yet.")
	}
	if len(s21) == 0 {
		s21 = nil
	}
	a.mu.Lock()
	z0 := float64(a.settings.Ref)
	a.mu.Unlock()
	switch q.Kind {
	case "s1p":
		return a.writeOut(q.Name, ".s1p", []byte(touchstone(q.F0, q.F1, s11, nil, q.Note)))
	case "s2p":
		if s21 == nil {
			return nil, userError("This sweep has no S21.")
		}
		return a.writeOut(q.Name, ".s2p", []byte(touchstone(q.F0, q.F1, s11, s21, q.Note)))
	case "csv":
		return a.writeOut(q.Name, ".csv", []byte(csvTable(q.F0, q.F1, s11, s21, z0)))
	}
	return nil, userError("bad request")
}

func (a *App) apiSave(r *http.Request) (any, error) { // report pictures
	q, err := body[struct{ Name, PNG string }](r)
	if err != nil {
		return nil, err
	}
	b, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(q.PNG, "data:image/png;base64,"))
	if err != nil || len(b) < 8 || string(b[1:4]) != "PNG" {
		return nil, userError("bad request")
	}
	return a.writeOut(q.Name, ".png", b)
}

func (a *App) apiReveal(r *http.Request) (any, error) {
	q, err := body[struct{ What string }](r)
	if err != nil {
		return nil, err
	}
	a.mu.Lock()
	dir := a.outDir
	if q.What == "data" {
		dir = a.store.dir()
	}
	a.mu.Unlock()
	os.MkdirAll(dir, 0o755)
	return nil, openFolder(dir)
}
