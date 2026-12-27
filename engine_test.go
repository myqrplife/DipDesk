package main

import (
	"context"
	"math"
	"math/cmplx"
	"testing"
)

func simDev(t *testing.T, mod func(*Sim)) (*Sim, *Device) {
	t.Helper()
	s := newSim(false)
	if mod != nil {
		mod(s)
	}
	d, err := openDevice(s, "SIM")
	if err != nil {
		t.Fatal(err)
	}
	return s, d
}

func scan(t *testing.T, d *Device, f0, f1 float64, n int, raw, w21 bool) ([]complex128, []complex128) {
	t.Helper()
	a, b, err := d.Scan(context.Background(), f0, f1, n, 1, raw, w21, nil)
	if err != nil {
		t.Fatal(err)
	}
	return a, b
}

func calibrate(t *testing.T, s *Sim, d *Device, lo, hi float64, n int) *Calibration {
	t.Helper()
	get := func(p string) ([]complex128, []complex128) { s.Attach(p); return scan(t, d, lo, hi, n, true, true) }
	o, _ := get("open")
	sh, _ := get("short")
	l, x := get("load")
	t1, t2 := get("thru")
	for step, w := range []int{checkPart(0, o, sh, l), checkPart(1, o, sh, l), checkPart(2, o, sh, l), checkThru(t2, x)} {
		if w != 0 {
			t.Fatalf("good part at step %d flagged %d", step, w)
		}
	}
	c := computeCal(o, sh, l, x, t1, t2)
	c.Lo, c.Hi = lo, hi
	return c
}

func near(t *testing.T, what string, got, want, tol float64) {
	t.Helper()
	if math.Abs(got-want) > tol || math.IsNaN(got) {
		t.Errorf("%s: got %.6g, want %.6g +/- %.3g", what, got, want, tol)
	}
}

func TestConnect(t *testing.T) {
	_, d := simDev(t, nil)
	if d.Board != "NanoVNA-H 4" || d.Version != "1.2.40" || d.MaxPoints != 401 || !d.binary || !d.rawMask || !d.DevCal {
		t.Fatalf("%+v", d)
	}
	near(t, "battery", float64(d.battery), 87, 1)
}

func TestRestoresDevice(t *testing.T) {
	s, d := simDev(t, nil)
	scan(t, d, 1e6, 2e6, 11, true, false)
	d.Close()
	n := len(s.log)
	if s.log[n-2] != "sweep 50000 900000000 401" || s.log[n-1] != "resume" {
		t.Fatal(s.log)
	}
}

// Corrected readings must match the true part for every range, across the
// generator's mode changes, and at point counts unlike the calibration's.
func TestCalibrationAccuracy(t *testing.T) {
	for _, r := range []struct {
		lo, hi float64
		n      int
	}{{1.5e6, 31e6, 401}, {45e6, 475e6, 802}, {800e6, 1000e6, 401}} {
		s, d := simDev(t, nil)
		c := calibrate(t, s, d, r.lo, r.hi, r.n)
		for _, part := range []string{"antenna", "cable-open", "lowpass", "thru", "open", "short", "load"} {
			s.Attach(part)
			a, b := scan(t, d, r.lo, r.hi, 1601, true, true)
			c.apply(r.lo, r.hi, a, b)
			w1, w2 := 0.0, 0.0
			for i := range a {
				g, h := partS(part, math.Round(freqAt(r.lo, r.hi, 1601, i)))
				w1 = math.Max(w1, cmplx.Abs(a[i]-g))
				w2 = math.Max(w2, cmplx.Abs(b[i]-h))
			}
			if w1 > 0.004 || w2 > 0.004 {
				t.Errorf("%s %.0f MHz: worst S11 error %.4f, S21 %.4f", part, r.lo/1e6, w1, w2)
			}
		}
	}
}

func TestWrongParts(t *testing.T) {
	for _, r := range [][2]float64{{1.5e6, 31e6}, {45e6, 475e6}, {800e6, 1000e6}} {
		s, d := simDev(t, nil)
		get := func(p string) []complex128 {
			s.Attach(p)
			a, _ := scan(t, d, r[0], r[1], 401, true, false)
			return a
		}
		o, sh, l := get("open"), get("short"), get("load")
		for _, c := range []struct {
			name      string
			step      int
			o, s, l   []complex128
			want, alt int
		}{
			{"open again at SHORT", 1, o, o, nil, warnOpen, warnOpen},
			{"load at SHORT", 1, o, l, nil, warnLoad, warnLoad},
			{"load at OPEN, unclear at SHORT", 1, l, sh, nil, warnOpenBad, 0},
			{"load at OPEN, caught at LOAD", 2, l, sh, l, warnOpenBad, warnOpenBad},
			{"short at LOAD", 2, o, sh, sh, warnShort, warnShort},
			{"open at LOAD", 2, o, sh, o, warnOpen, warnOpen},
		} {
			if got := checkPart(c.step, c.o, c.s, c.l); got != c.want && got != c.alt {
				t.Errorf("%.0f MHz, %s: got %d want %d", r[0]/1e6, c.name, got, c.want)
			}
		}
	}
}

func TestAntennaCheck(t *testing.T) {
	s, d := simDev(t, nil)
	c := calibrate(t, s, d, 1.5e6, 31e6, 401)
	s.Attach("antenna")
	a, _ := scan(t, d, 13.825e6, 14.525e6, 401, true, false)
	c.apply(13.825e6, 14.525e6, a, nil)
	r := analyzeCheck(13.825e6, 14.525e6, a, 50)
	best, at := 99.0, 0.0
	for f := 13.825e6; f < 14.525e6; f += 500 {
		g, _ := partS("antenna", f)
		if v := swrOf(g); v < best {
			best, at = v, f
		}
	}
	near(t, "dip SWR", r.SWR, best, 0.01)
	near(t, "dip frequency", r.FDip, at, 8000)
	a, _ = scan(t, d, 12.5e6, 15.5e6, 401, true, false)
	c.apply(12.5e6, 15.5e6, a, nil)
	r = analyzeCheck(12.5e6, 15.5e6, a, 50)
	g, _ := partS("antenna", r.BWHi)
	near(t, "SWR at 2:1 edge", swrOf(g), 2, 0.02)
	if r.Open || r.Flat || !r.BWValid {
		t.Errorf("%+v", r)
	}
	s.Attach("none")
	a, _ = scan(t, d, 13.825e6, 14.525e6, 101, true, false)
	c.apply(13.825e6, 14.525e6, a, nil)
	if !analyzeCheck(13.825e6, 14.525e6, a, 50).Open {
		t.Error("nothing connected was not reported")
	}
	s.Attach("load")
	a, _ = scan(t, d, 13.825e6, 14.525e6, 101, true, false)
	c.apply(13.825e6, 14.525e6, a, nil)
	if !analyzeCheck(13.825e6, 14.525e6, a, 50).Flat {
		t.Error("dummy load was not reported flat")
	}
	near(t, "50 ohm load against 75", swrOf(rereference(0, 75)), 1.5, 1e-9)
}

func TestCableAndCoax(t *testing.T) {
	s, d := simDev(t, nil)
	c := calibrate(t, s, d, 1.5e6, 31e6, 401)
	get := func(p string) []complex128 {
		s.Attach(p)
		a, _ := scan(t, d, 1.5e6, 31e6, 401, true, false)
		c.apply(1.5e6, 31e6, a, nil)
		return a
	}
	o, sh := get("cable-open"), get("cable-short")
	r := analyzeCable(1.5e6, 31e6, o)
	near(t, "length", cMps*0.66*r.Delay/2, 15.24, 0.1)
	near(t, "loss at 28 MHz", cableLossAt(1.5e6, 31e6, o, 28e6), 0.148*math.Sqrt(0.28)*15.24, 0.05)
	if r.Short || r.Loaded || r.Alias {
		t.Errorf("open cable: %+v", r)
	}
	if !analyzeCable(1.5e6, 31e6, sh).Short {
		t.Error("shorted cable not seen")
	}
	near(t, "Z0 of 50 ohm cable", coaxZ0(o, sh), 50, 0.5)
	near(t, "Z0 of 75 ohm cable", coaxZ0(get("cable75-open"), get("cable75-short")), 75, 0.8)
	if !analyzeCable(1.5e6, 31e6, get("load")).Loaded {
		t.Error("loaded far end not seen")
	}
}

func TestFilters(t *testing.T) {
	run := func(p string, f0, f1 float64) FilterResult {
		v := make([]complex128, 1601)
		for i := range v {
			_, v[i] = partS(p, freqAt(f0, f1, len(v), i))
		}
		return analyzeFilter(f0, f1, v)
	}
	lp := run("lowpass", 1e6, 100e6)
	if lp.Kind != "low-pass" {
		t.Error(lp)
	}
	near(t, "low-pass corner", lp.HiF, 30e6, 1e6)
	bp := run("bandpass", 10e6, 20e6)
	if bp.Kind != "band-pass" {
		t.Error(bp)
	}
	near(t, "band-pass centre", bp.CenterF, math.Sqrt(13.7*14.7)*1e6, 3e4)
	near(t, "band-pass width", bp.Width, 1e6, 8e4)
}

func TestTextModeFirmware(t *testing.T) {
	s, d := simDev(t, func(s *Sim) { s.noBinary = true; s.maxPts = 101 })
	if d.binary || d.rawMask || d.MaxPoints != 101 {
		t.Fatalf("%+v", d)
	}
	c := calibrate(t, s, d, 1.5e6, 31e6, 201)
	s.Attach("antenna")
	a, _ := scan(t, d, 14e6, 14.35e6, 250, true, false)
	c.apply(14e6, 14.35e6, a, nil)
	g, _ := partS("antenna", 14e6)
	near(t, "text-mode S11", cmplx.Abs(a[0]-g), 0, 0.004)
	d.Close()
	if !s.calOn {
		t.Error("the H4's own calibration was left off")
	}
}

func TestTuneAndCancel(t *testing.T) {
	_, d := simDev(t, nil)
	a, _ := scan(t, d, 14e6, 14e6, 21, true, false)
	if len(a) != 21 {
		t.Fatal(len(a))
	}
	ctx, stop := context.WithCancel(context.Background())
	stop()
	if _, _, err := d.Scan(ctx, 1e6, 2e6, 1601, 1, true, false, nil); err == nil {
		t.Fatal("cancel ignored")
	}
	scan(t, d, 1e6, 2e6, 11, true, false)
}

// A NanoVNA-F V3 names its limits as a range, 11 to 201, and refuses fewer than 11.
func TestPointRange(t *testing.T) {
	s := newSim(false)
	s.minPts, s.maxPts = 11, 201
	d, err := openDevice(s, "SIM")
	if err != nil {
		t.Fatal(err)
	}
	if d.MinPoints != 11 || d.MaxPoints != 201 {
		t.Fatalf("limits %d-%d", d.MinPoints, d.MaxPoints)
	}
	s.noise = 0
	for _, n := range []int{2, 3, 5, 7, 10, 11, 101, 202, 401, 1601} {
		a, _ := scan(t, d, 14e6, 14.35e6, n, true, false)
		for i := range a {
			g, _ := s.measure(math.Round(freqAt(14e6, 14.35e6, n, i)), false)
			if cmplx.Abs(a[i]-g) > 1e-6 {
				t.Fatalf("%d points: point %d is %v, want %v", n, i, a[i], g)
			}
		}
	}
}
