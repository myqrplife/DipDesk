package main

// TDR: time-domain reflectometry, worked out from a frequency sweep. Sweeping S11 at
// whole multiples of one step (Δf, 2Δf … NΔf) and taking the inverse FFT gives what a
// short pulse sent down the line would bring back, by distance:
//
//	impulse: how much is reflected at each point (connectors, damage, the far end)
//	step:    the line's impedance along its length, as a step-pulse TDR shows it
//
// A Kaiser window over the spectrum trades sharpness for less ringing. The step
// response needs the reflection at 0 Hz, which can't be measured; it's estimated from
// the lowest points, and readings far along a long line are the least exact for it.

import (
	"errors"
	"fmt"
	"math"
	"math/cmplx"
	"net/http"
)

const tdrMaxPoints = 1601

// TDR calibration: one wide range for every TDR range.
var tdrCal = CalRange{"TDR", "TDR (0.05 to 1500 MHz)", 50e3, 1500e6, 3201}

type tdrResult struct {
	Df       float64      `json:"df"`     // the frequency step, Hz
	Points   int          `json:"points"` // swept points
	Fmax     float64      `json:"fmax"`
	Dt       float64      `json:"dt"`  // one-way time between samples, s
	Imp      []float64    `json:"imp"` // reflection at each sample
	Z        []float64    `json:"z"`   // impedance, ohms
	Features []tdrFeature `json:"features"`
	Cal      usedCal      `json:"cal"`
	File     string       `json:"file,omitempty"`
}

type tdrFeature struct {
	T     float64 `json:"t"`     // one-way time, s
	I     int     `json:"i"`     // sample
	Peak  float64 `json:"peak"`  // reflection there
	ZFrom float64 `json:"zfrom"` // impedance before and after
	ZTo   float64 `json:"zto"`
	Kind  string  `json:"kind"` // short, open, change, bump
}

// tdrGrid: the step and point count for a line of up to rangeM meters at velocity factor
// vf. The time window is four times the line's round trip, so the far end is well clear
// of the window's own end and the 0 Hz estimate matters less.
func tdrGrid(rangeM, vf, fmax float64) (df float64, n int) {
	df = vf * cMps / (2 * 4 * rangeM)
	n = min(tdrMaxPoints, int(fmax/df))
	return
}

func besselI0(x float64) float64 {
	s, t := 1.0, 1.0
	for k := 1; k < 50; k++ {
		t *= (x / 2) / float64(k)
		s += t * t
	}
	return s
}

// fftInPlace: radix-2, len(a) a power of two; inverse when inv (unscaled).
func fftInPlace(a []complex128, inv bool) {
	n := len(a)
	for i, j := 1, 0; i < n; i++ {
		bit := n >> 1
		for ; j&bit != 0; bit >>= 1 {
			j ^= bit
		}
		j ^= bit
		if i < j {
			a[i], a[j] = a[j], a[i]
		}
	}
	sign := -1.0
	if inv {
		sign = 1
	}
	for l := 2; l <= n; l <<= 1 {
		w := cmplx.Rect(1, sign*2*math.Pi/float64(l))
		for i := 0; i < n; i += l {
			wk := complex(1, 0)
			for k := 0; k < l/2; k++ {
				u, v := a[i+k], a[i+k+l/2]*wk
				a[i+k], a[i+k+l/2] = u+v, u-v
				wk *= w
			}
		}
	}
}

// tdrAnalyze turns S11 at Δf … NΔf into impulse and step responses out to show one-way seconds.
func tdrAnalyze(s11 []complex128, df float64, beta float64, show float64) (imp, z []float64, dt float64) {
	n := len(s11)
	m := 1
	for m < 8*n {
		m <<= 1
	}
	// 0 Hz: the curve through the three lowest points, carried down to 0 Hz; real there
	dc := 3*real(s11[0]) - 3*real(s11[1]) + real(s11[2])
	dc = math.Max(-1, math.Min(1, dc))
	x := make([]complex128, m)
	wsum := 1.0
	x[0] = complex(dc, 0)
	for k := 1; k <= n; k++ {
		r := float64(k) / float64(n+1)
		w := besselI0(beta*math.Sqrt(1-r*r)) / besselI0(beta)
		v := s11[k-1] * complex(w, 0)
		x[k], x[m-k] = v, cmplx.Conj(v)
		wsum += 2 * w
	}
	fftInPlace(x, true)
	dt = 1 / (float64(m) * df) / 2 // one way: half the round trip
	count := min(m, int(math.Ceil(show/dt))+1)
	imp, z = make([]float64, count), make([]float64, count)
	// the step starts a little before 0, where half of the port's own reflection falls
	step := 0.0
	for u := m - m/32; u < m; u++ {
		step += real(x[u]) / float64(m)
	}
	for t := 0; t < count; t++ {
		v := real(x[t]) / float64(m)
		step += v
		imp[t] = v * float64(m) / wsum
		rho := math.Max(-0.999, math.Min(0.999, step))
		z[t] = 50 * (1 + rho) / (1 - rho)
	}
	return
}

// tdrFeatures: the clearest reflections, from the near end out.
func tdrFeatures(imp, z []float64, dt, res float64) []tdrFeature {
	var out []tdrFeature
	gap := max(2, int(res/dt))
	for i := 1; i < len(imp)-1; i++ {
		a := math.Abs(imp[i])
		if a < 0.04 || a < math.Abs(imp[i-1]) || a < math.Abs(imp[i+1]) {
			continue
		}
		if len(out) > 0 && i-out[len(out)-1].I < gap {
			if a > math.Abs(out[len(out)-1].Peak) {
				out = out[:len(out)-1]
			} else {
				continue
			}
		}
		out = append(out, tdrFeature{T: float64(i) * dt, I: i, Peak: imp[i]})
	}
	for k := range out {
		f := &out[k]
		// impedance either side, clear of the peak's own width (the window widens it)
		f.ZFrom = z[max(0, f.I-3*gap)]
		f.ZTo = z[min(len(z)-1, f.I+3*gap)]
		if k > 0 && out[k-1].I > f.I-6*gap { // close behind another: from just after that one
			f.ZFrom = z[min(len(z)-1, (out[k-1].I+f.I)/2)]
		}
		switch {
		case f.ZTo < 15 || f.Peak < -0.5:
			f.Kind = "short"
		case f.ZTo > 200 || f.Peak > 0.5:
			f.Kind = "open"
		case math.Abs(f.ZTo-f.ZFrom) > 6:
			f.Kind = "change"
		default:
			f.Kind = "bump"
		}
	}
	// After the line's end, what comes back is the pulse bouncing between the end and
	// what's before it: echoes, not more line.
	for k := range out {
		if out[k].Kind == "short" || out[k].Kind == "open" {
			for j := k + 1; j < len(out); j++ {
				out[j].Kind = "echo"
			}
			break
		}
	}
	// at most the 10 strongest, kept in order of distance
	for len(out) > 10 {
		w := 0
		for k := range out {
			if math.Abs(out[k].Peak) < math.Abs(out[w].Peak) {
				w = k
			}
		}
		out = append(out[:w], out[w+1:]...)
	}
	return out
}

func (a *App) apiTDR(r *http.Request) (any, error) {
	q, err := body[struct {
		Range, VF, Beta float64
	}](r)
	if err != nil {
		return nil, err
	}
	if q.VF < 0.3 || q.VF > 1 || q.Range < 1 || q.Range > 2000 {
		return nil, userError("bad request")
	}
	a.mu.Lock()
	file := a.file
	a.mu.Unlock()
	var df float64
	var n int
	if file != nil { // a file: its own lowest frequency is the step
		df = file.lo()
		n = min(tdrMaxPoints, int(file.hi()/df+1e-6))
		if df > 5e6 || n < 50 {
			return nil, userError(fmt.Sprintf("This file starts at %s MHz. TDR needs a sweep from near 0 Hz with many points, such as 1 to 1000 MHz.", mhz(df)))
		}
	} else {
		df, n = tdrGrid(q.Range, q.VF, maxFreq)
		if df < 10e3 {
			return nil, userError("That range is too long for the NanoVNA. Choose a shorter one.")
		}
	}
	s11, _, u, err := a.sweep(r.Context(), df, df*float64(n), n, 1, false, tdrCal.Lo, tdrCal.Hi)
	if err != nil {
		return nil, err
	}
	if len(s11) != n {
		return nil, errors.New("the sweep came back the wrong size")
	}
	show := q.Range / (q.VF * cMps)
	imp, z, dt := tdrAnalyze(s11, df, q.Beta, show)
	res := 1 / (2 * df * float64(n)) // one-way time the window can tell apart, about
	out := tdrResult{Df: df, Points: n, Fmax: df * float64(n), Dt: dt, Imp: round4(imp), Z: round4(z),
		Features: tdrFeatures(imp, z, dt, res), Cal: u}
	if file != nil {
		out.File = file.Name
	}
	return out, nil
}

func round4(v []float64) []float64 {
	for i := range v {
		v[i] = math.Round(v[i]*1e4) / 1e4
	}
	return v
}
