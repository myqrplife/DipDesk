package main

import (
	"context"
	"fmt"
	"math"
	"math/cmplx"
	"testing"
)

// A matched reflection Γ at one-way time τ: impulse peak Γ at τ, step Γ after it.
func TestTDRMath(t *testing.T) {
	df, n := 1e6, 1000
	tau := 50e-9 // one way, about 10 m at VF 0.66
	for _, gam := range []float64{-1, 0.2, 1} {
		s := make([]complex128, n)
		for k := range s {
			s[k] = complex(gam, 0) * cmplx.Rect(1, -2*math.Pi*float64(k+1)*df*2*tau)
		}
		imp, z, dt := tdrAnalyze(s, df, 6, 100e-9)
		i := int(math.Round(tau / dt))
		pk := 0
		for j := range imp {
			if math.Abs(imp[j]) > math.Abs(imp[pk]) {
				pk = j
			}
		}
		if math.Abs(float64(pk-i)) > 1 || math.Abs(imp[pk]-gam) > 0.05*math.Abs(gam)+0.02 {
			t.Errorf("Γ %g: peak %.3f at %d, want %g at %d", gam, imp[pk], pk, gam, i)
		}
		after := (z[i+40] - 50) / (z[i+40] + 50)
		if math.Abs(after-math.Max(-0.999, math.Min(0.999, gam))) > 0.03 {
			t.Errorf("Γ %g: step after it %.3f", gam, after)
		}
		before := (z[i-40] - 50) / (z[i-40] + 50)
		if math.Abs(before) > 0.03 {
			t.Errorf("Γ %g: step before it %.3f", gam, before)
		}
	}
}

// The simulated coax with a 75 ohm patch: found where it is, and the open end too.
func TestTDROnLine(t *testing.T) {
	a := newApp(t.TempDir(), t.TempDir())
	s := newSim(false)
	s.noise = 0
	d, err := openDevice(s, "SIM")
	if err != nil {
		t.Fatal(err)
	}
	a.dev, a.sim = d, s
	s.Attach("tdr-test")
	df, n := tdrGrid(30, 0.66, maxFreq)
	s11, _, _, err := a.sweep(context.Background(), df, df*float64(n), n, 1, false, df, df*float64(n))
	if err != nil {
		t.Fatal(err)
	}
	// the sim's NanoVNA has its own small errors: use its true readings for the maths here
	for k := range s11 {
		s11[k], _ = partS("tdr-test", df*float64(k+1))
	}
	imp, z, dt := tdrAnalyze(s11, df, 6, 30/(0.66*cMps))
	res := 1 / (2 * df * float64(n))
	fs := tdrFeatures(imp, z, dt, res)
	m := func(f tdrFeature) float64 { return f.T * 0.66 * cMps }
	if len(fs) < 3 {
		t.Fatalf("features %+v", fs)
	}
	want := []struct {
		m    float64
		kind string
	}{{4, "change"}, {6, "change"}, {16, "open"}}
	for k, w := range want {
		if math.Abs(m(fs[k])-w.m) > 0.15 || fs[k].Kind != w.kind {
			t.Errorf("feature %d: %.2f m %s, want %.1f m %s (%+v)", k, m(fs[k]), fs[k].Kind, w.m, w.kind, fs[k])
		}
	}
	mid := z[int(5/(0.66*cMps)/dt)]
	if math.Abs(mid-75) > 4 {
		t.Errorf("impedance in the patch %.1f, want 75", mid)
	}
	far := z[int(10/(0.66*cMps)/dt)]
	if math.Abs(far-50) > 4 {
		t.Errorf("impedance after the patch %.1f, want 50", far)
	}
}

// Through the whole path: the TDR calibration, the NanoVNA's own errors corrected, the API's numbers.
func TestTDRCalibrated(t *testing.T) {
	a := newApp(t.TempDir(), t.TempDir())
	s := newSim(false)
	d, err := openDevice(s, "SIM")
	if err != nil {
		t.Fatal(err)
	}
	a.dev, a.sim = d, s
	c := calibrate(t, s, d, tdrCal.Lo, tdrCal.Hi, tdrCal.Points)
	c.Name = "TDR"
	a.cals = append(a.cals, c)
	s.Attach("tdr-test")
	for _, rg := range []float64{15, 30, 100} {
		df, n := tdrGrid(rg, 0.66, maxFreq)
		s11, _, u, err := a.sweep(context.Background(), df, df*float64(n), n, 1, false, tdrCal.Lo, tdrCal.Hi)
		if err != nil || u.Kind != "ok" {
			t.Fatal(err, u)
		}
		imp, z, dt := tdrAnalyze(s11, df, 6, rg/(0.66*cMps))
		fs := tdrFeatures(imp, z, dt, 1/(2*df*float64(n)))
		var got []string
		for _, f := range fs {
			got = append(got, fmt.Sprintf("%.2f m %s", f.T*0.66*cMps, f.Kind))
		}
		tol := max(0.15, 0.66*cMps/(2*df*float64(n))) // about the range's resolution
		find := func(m float64, kind string) bool {
			for _, f := range fs {
				if math.Abs(f.T*0.66*cMps-m) <= tol && f.Kind == kind {
					return true
				}
			}
			return false
		}
		if !find(4, "change") || !find(6, "change") || rg > 16 && !find(16, "open") {
			t.Errorf("%g m range (res %.2f m): %v", rg, tol, got)
		}
		if mid := z[int(5/(0.66*cMps)/dt)]; math.Abs(mid-75) > 6 {
			t.Errorf("%g m range: patch reads %.1f ohms", rg, mid)
		}
	}
}
