package main

// Measurement maths, ported from DipStick (vna_modules/dt_analyzer.c) by Dude
// Tested and Friends, GPL v3 or later. The S21 / filter analysis is new here.

import (
	"math"
	"math/cmplx"
	"strconv"
)

const (
	cMps    = 299792458.0
	swrHigh = 9999.0 // stands in for "infinite": JSON has no infinity
)

type Band struct {
	ID    int     `json:"id"`
	Name  string  `json:"name"`
	Group int     `json:"group"`
	Lo    float64 `json:"lo"`
	Hi    float64 `json:"hi"`
}

var modeNames = []string{"BAND", "CW", "DIGITAL", "SSB", "AM", "FM"}
var groupNames = []string{"HF", "VHF / UHF", "LoRa / ISM", "Other services"}

// Band edges that differ from Region 2: {band, region, lo, hi}
var edgeOverrides = [][4]float64{
	{0, 1, 1810000, 2000000}, {1, 1, 3500000, 3800000}, {2, 1, 5258500, 5406500},
	{3, 1, 7000000, 7200000}, {10, 1, 50000000, 52000000}, {11, 1, 144000000, 146000000},
	{13, 1, 430000000, 440000000}, {1, 3, 3500000, 3900000}, {3, 3, 7000000, 7200000},
	{13, 3, 420000000, 440000000},
}

type BandInfo struct {
	Band
	DefLo float64    `json:"defLo"` // ITU-region default lo/hi, before any bandEdges override
	DefHi float64    `json:"defHi"`
	Modes [6]float64 `json:"modes"` // target for BAND, CW, DIGITAL, SSB, AM, FM; 0 = not used
	Segs  [6][]Seg   `json:"segs"`  // where each of those modes sits in the band
}

func bandsFor(region int, edges map[string][2]float64) []BandInfo {
	if region < 1 || region > 3 {
		region = 2
	}
	out := make([]BandInfo, len(bandTable))
	for i, b := range bandTable {
		for _, o := range edgeOverrides {
			if int(o[0]) == i && int(o[1]) == region {
				b.Lo, b.Hi = o[2], o[3]
			}
		}
		out[i].DefLo, out[i].DefHi = b.Lo, b.Hi
		if e, ok := edges[strconv.Itoa(i)]; ok {
			b.Lo, b.Hi = e[0], e[1]
		}
		out[i].Band = b
		out[i].Modes[0] = b.Lo + math.Floor((b.Hi-b.Lo)/2)
		for k, f := range modeHz[region-1][i] {
			out[i].Modes[k+1] = f
		}
		for m := 1; m < 6; m++ {
			out[i].Segs[m] = segsFor(region, out[i], m)
		}
	}
	return out
}

func freqAt(f0, f1 float64, n, i int) float64 {
	if n < 2 {
		return f0
	}
	return f0 + (f1-f0)*float64(i)/float64(n-1)
}

// rereference converts a reflection measured against 50 ohm to another reference.
func rereference(g complex128, z0 float64) complex128 {
	if z0 == 50 {
		return g
	}
	if cmplx.Abs(1-g) < 1e-6 {
		return 1
	}
	z := 50 * (1 + g) / (1 - g)
	return (z - complex(z0, 0)) / (z + complex(z0, 0))
}

func swrOf(g complex128) float64 {
	m := cmplx.Abs(g)
	if !(m <= 0.99) {
		return swrHigh
	}
	return (1 + m) / (1 - m)
}

type CheckResult struct {
	Open     bool    `json:"open"`     // nothing usable: open, short or nothing connected
	Flat     bool    `json:"flat"`     // no real dip
	DipBelow bool    `json:"dipBelow"` // lowest at the first point: real dip is below the sweep
	DipAbove bool    `json:"dipAbove"`
	BWValid  bool    `json:"bwValid"`
	BWEdgeLo bool    `json:"bwEdgeLo"`
	BWEdgeHi bool    `json:"bwEdgeHi"`
	SWR      float64 `json:"swr"`
	FDip     float64 `json:"fDip"`
	BWLo     float64 `json:"bwLo"`
	BWHi     float64 `json:"bwHi"`
}

func analyzeCheck(f0, f1 float64, s11 []complex128, z0 float64) CheckResult {
	n := len(s11)
	var r CheckResult
	if n < 2 {
		r.Open = true
		return r
	}
	s := make([]float64, n)
	imin, smin, smax := 0, math.Inf(1), 0.0
	for i, g := range s11 {
		s[i] = swrOf(rereference(g, z0))
		if s[i] < smin {
			smin, imin = s[i], i
		}
		smax = math.Max(smax, s[i])
	}
	r.SWR = smin
	if smin >= swrHigh {
		r.Open = true
		return r
	}
	r.Flat = smax-smin < 0.05
	r.FDip = freqAt(f0, f1, n, imin)
	switch {
	case imin == 0:
		r.DipBelow = true
	case imin == n-1:
		r.DipAbove = true
	default:
		a, c := s[imin-1], s[imin+1]
		if den := a - 2*smin + c; a < swrHigh && c < swrHigh && den > 0 {
			if d := 0.5 * (a - c) / den; d > -0.5 && d < 0.5 {
				r.FDip += d * (f1 - f0) / float64(n-1)
			}
		}
	}
	if smin <= 2 {
		cross := func(i, j int) float64 {
			t := 0.0
			if s[j] < swrHigh {
				t = math.Min(1, math.Max(0, (2-s[i])/(s[j]-s[i])))
			}
			fi, fj := freqAt(f0, f1, n, i), freqAt(f0, f1, n, j)
			return fi + t*(fj-fi)
		}
		l, h := imin, imin
		r.BWValid = true
		for l > 0 && s[l-1] <= 2 {
			l--
		}
		for h < n-1 && s[h+1] <= 2 {
			h++
		}
		if l == 0 {
			r.BWLo, r.BWEdgeLo = f0, true
		} else {
			r.BWLo = cross(l, l-1)
		}
		if h == n-1 {
			r.BWHi, r.BWEdgeHi = f1, true
		} else {
			r.BWHi = cross(h, h+1)
		}
	}
	return r
}

// ---------------------------------------------------------------------------
// Cable Check: the reflection phase slope gives the round-trip delay, the phase
// at 0 Hz says open or short, and half the return loss is the one-way loss.

type CableResult struct {
	Valid  bool    `json:"valid"`
	Short  bool    `json:"short"`
	Loaded bool    `json:"loaded"`
	Alias  bool    `json:"alias"`
	Delay  float64 `json:"delay"` // seconds, round trip
}

func wrapPi(a float64) float64 {
	for a > math.Pi {
		a -= 2 * math.Pi
	}
	for a < -math.Pi {
		a += 2 * math.Pi
	}
	return a
}

func analyzeCable(f0, f1 float64, s11 []complex128) CableResult {
	var c CableResult
	n := len(s11)
	if n < 8 {
		return c
	}
	var prev, unw, sx, sy, sxx, sxy, mag, maxstep float64
	for i, v := range s11 {
		ph := cmplx.Phase(v)
		if i > 0 {
			d := wrapPi(ph - prev)
			maxstep = math.Max(maxstep, math.Abs(d))
			unw += d
		} else {
			unw = ph
		}
		prev = ph
		x := freqAt(f0, f1, n, i) * 1e-6
		sx += x
		sy += unw
		sxx += x * x
		sxy += x * unw
		mag += cmplx.Abs(v)
	}
	fn := float64(n)
	den := fn*sxx - sx*sx
	if den <= 0 {
		return c
	}
	slope := (fn*sxy - sx*sy) / den
	icpt := (sy - slope*sx) / fn
	c.Valid = true
	c.Loaded = mag/fn < 0.3
	c.Alias = maxstep > 0.75*math.Pi
	c.Short = math.Abs(wrapPi(icpt)) > math.Pi/2
	c.Delay = math.Max(0, -slope/(2*math.Pi)*1e-6)
	return c
}

// cableLossAt is the one-way loss in dB at f, averaged over a few points.
func cableLossAt(f0, f1 float64, s11 []complex128, f float64) float64 {
	n := len(s11)
	i := int(math.Round((f - f0) / (f1 - f0) * float64(n-1)))
	m, k := 0.0, 0
	for j := i - 2; j <= i+2; j++ {
		if j >= 0 && j < n {
			m += cmplx.Abs(s11[j])
			k++
		}
	}
	if k == 0 {
		return -1
	}
	m = math.Min(1, math.Max(1e-4, m/float64(k)))
	return -10 * math.Log10(m)
}

// coaxZ0 works out a line's impedance from its open-end and shorted-end sweeps:
// Z0 = sqrt(Zopen x Zshort), skipping points near a quarter-wave resonance.
func coaxZ0(open, short []complex128) float64 {
	z := func(g complex128) float64 {
		d := 1 - g
		if cmplx.Abs(d) < 3e-5 {
			d = 3e-5
		}
		return cmplx.Abs(50 * (1 + g) / d)
	}
	sum, k := 0.0, 0
	for i := range open {
		if i >= len(short) {
			break
		}
		mo, ms := z(open[i]), z(short[i])
		if mo < 1e-3 || ms < 0.1*mo || ms > 10*mo {
			continue
		}
		sum += math.Sqrt(mo * ms)
		k++
	}
	if k < 5 {
		return 0
	}
	return sum / float64(k)
}

// ---------------------------------------------------------------------------
// S21: what kind of filter this looks like, its -3 dB points and losses.

type FilterResult struct {
	Kind    string  `json:"kind"` // low-pass, high-pass, band-pass, band-stop, flat, none
	PeakDB  float64 `json:"peakDb"`
	PeakF   float64 `json:"peakF"`
	MinDB   float64 `json:"minDb"`
	MinF    float64 `json:"minF"`
	LoF     float64 `json:"loF"` // -3 dB points, 0 = not inside the sweep
	HiF     float64 `json:"hiF"`
	Width   float64 `json:"width"`
	CenterF float64 `json:"centerF"`
	Q       float64 `json:"q"`
}

func gainDB(v complex128) float64 {
	return 20 * math.Log10(math.Max(cmplx.Abs(v), 1e-7))
}

func analyzeFilter(f0, f1 float64, s21 []complex128) FilterResult {
	n := len(s21)
	r := FilterResult{Kind: "none"}
	if n < 5 {
		return r
	}
	g := make([]float64, n)
	ip, im := 0, 0
	for i, v := range s21 {
		g[i] = gainDB(v)
		if g[i] > g[ip] {
			ip = i
		}
		if g[i] < g[im] {
			im = i
		}
	}
	r.PeakDB, r.PeakF = g[ip], freqAt(f0, f1, n, ip)
	r.MinDB, r.MinF = g[im], freqAt(f0, f1, n, im)
	if r.PeakDB < -60 {
		return r
	}
	lim := r.PeakDB - 3.0103
	cross := func(i, j int) float64 {
		t := (lim - g[i]) / (g[j] - g[i])
		fi, fj := freqAt(f0, f1, n, i), freqAt(f0, f1, n, j)
		return fi + t*(fj-fi)
	}
	if g[0] >= lim && g[n-1] >= lim && r.MinDB < r.PeakDB-10 {
		r.Kind = "band-stop"
		l, h := im, im
		for l > 0 && g[l] < lim {
			l--
		}
		for h < n-1 && g[h] < lim {
			h++
		}
		r.LoF, r.HiF = cross(l, l+1), cross(h, h-1)
	} else {
		l, h := ip, ip
		for l > 0 && g[l-1] >= lim {
			l--
		}
		for h < n-1 && g[h+1] >= lim {
			h++
		}
		if l > 0 {
			r.LoF = cross(l, l-1)
		}
		if h < n-1 {
			r.HiF = cross(h, h+1)
		}
		switch {
		case r.LoF > 0 && r.HiF > 0:
			r.Kind = "band-pass"
		case r.HiF > 0:
			r.Kind = "low-pass"
		case r.LoF > 0:
			r.Kind = "high-pass"
		default:
			r.Kind = "flat"
		}
	}
	if r.LoF > 0 && r.HiF > 0 {
		r.Width = r.HiF - r.LoF
		r.CenterF = math.Sqrt(r.LoF * r.HiF)
		if r.Width > 0 {
			r.Q = r.CenterF / r.Width
		}
	}
	return r
}
