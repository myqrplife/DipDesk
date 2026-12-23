package main

import (
	"math"
	"math/cmplx"
	"net/http"
	"time"
)

// Choke Check, as DipStick DT-2.01 does it: how much a common-mode choke blocks
// on each band from 160m to 10m, and on 6m and 2m. The choke's shield goes
// between the two center pins, so it is an impedance Z in series in a 100 ohm
// loop and S21 = 100 / (100 + Z): 30 dB down is about 3 k ohm.
//
// On 6m and 2m the test leads matter. Like DipStick, DipDesk reads them first,
// clipped together and then parted, and takes them out of the result.

type chokeRow struct {
	Name  string  `json:"name"`
	Band  int     `json:"band"`
	F     float64 `json:"f"`     // the band's middle, where it is measured
	Group int     `json:"group"` // 0: HF, 1: 6m and 2m
	State int     `json:"state"` // 0 not measured, 1 measured
	DB    float64 `json:"db"`    // S21 through the choke, so negative
	R     float64 `json:"r"`
	X     float64 `json:"x"`
	Z     float64 `json:"z"`     // |Z|
	Bad   bool    `json:"bad"`   // the leads upset this reading: not rated
	Leads bool    `json:"leads"` // 6m or 2m, measured with the leads still in it
}

type chokeGroup struct {
	Lo, Hi float64
	Cal    string `json:"cal"`  // the calibration with a THRU step it uses, "" for none
	Need   string `json:"need"` // the range to calibrate when Cal is ""
}

type chokeState struct {
	rows   []chokeRow
	jig    [][3]complex128 // per row: S21 and S11 with the leads joined, S21 with them apart
	jigOK  [2]bool         // per group: the joined leads were read
	jigBad [][2]bool       // per row: the leads alone already upset it, joined [0] or apart [1]
	step   int             // reading the leads: 0 no, 1 joined, 2 apart
	err    int             // 1 the leads did not read as joined, 2 they still read as joined
	done   bool            // both lead readings taken since Choke Check was opened
	at     string          // when the choke was last measured
}

// chokeBands: 160m to 10m, then 6m and 2m.
func chokeBands(region int, edges map[string][2]float64) []chokeRow {
	var out []chokeRow
	for _, b := range bandsFor(region, edges) {
		if b.Group == 0 || b.Name == "6m" || b.Name == "2m" {
			g := 0
			if b.Group != 0 {
				g = 1
			}
			out = append(out, chokeRow{Name: b.Name, Band: b.ID, F: math.Round((b.Lo + b.Hi) / 2), Group: g})
		}
	}
	return out
}

func (a *App) chokeReset() {
	rows := chokeBands(a.settings.Region, a.settings.BandEdges)
	a.choke = &chokeState{rows: rows, jig: make([][3]complex128, len(rows)), jigBad: make([][2]bool, len(rows))}
}

// chokeGroups: what each group sweeps and the calibration it would use.
func (a *App) chokeGroups(rows []chokeRow) [2]chokeGroup {
	var g [2]chokeGroup
	for k := range g {
		g[k].Lo = math.Inf(1)
	}
	for _, r := range rows {
		b := bandsFor(a.settings.Region, a.settings.BandEdges)[r.Band]
		g[r.Group].Lo, g[r.Group].Hi = math.Min(g[r.Group].Lo, b.Lo), math.Max(g[r.Group].Hi, b.Hi)
	}
	for k := range g {
		if c := a.pickCal(g[k].Lo, g[k].Hi, true); c != nil {
			g[k].Cal = c.Name
		}
		for _, r := range calRanges {
			if r.Lo <= g[k].Lo && r.Hi >= g[k].Hi {
				g[k].Need = r.Label
				break
			}
		}
	}
	return g
}

// chokeZ takes the leads out and gives the choke's own impedance. s is S21
// with the choke in, j the leads as read (or none). The choke is in series
// between the ports, with PORT 2 and the leads (Zl) after it, so its
// S21 = (50 + Zl) / (50 + Zl + Z). Divided by the joined leads' S21, s / (1 - s)
// is (50 + Zl) / Z. What gets across the leads apart is an admittance beside
// the choke's, so it comes off, and 1 - S11 of the joined leads, 100 / (50 + Zl),
// leaves y = 100 / Z.
func chokeZ(s complex128, j [3]complex128) complex128 {
	sv := s / j[0]
	y := sv / (1 - sv)
	o := j[2] / j[0]
	y -= o / (1 - o)
	y *= 1 - j[1]
	if y == 0 {
		return complex(math.Inf(1), 0)
	}
	return 100 / y
}

func chokeDB(z complex128) float64 { return 20 * math.Log10(100/cmplx.Abs(100+z)) }

// measureChoke runs one MEASURE. step 0 measures the choke, 1 the leads joined, 2 the leads apart.
func (a *App) measureChoke(r *http.Request, step int) error {
	a.mu.Lock()
	if a.choke == nil {
		a.chokeReset()
	}
	ck, groups := a.choke, a.chokeGroups(a.choke.rows)
	a.mu.Unlock()
	type read struct{ s21, s11 complex128 }
	got := map[int]read{}
	for k, g := range groups {
		if g.Cal == "" {
			continue // no calibration with the THRU step: "–"
		}
		const n = 801
		s11, s21, _, err := a.sweep(r.Context(), g.Lo, g.Hi, n, 1, true, g.Lo, g.Hi)
		if err != nil {
			return err
		}
		for i, row := range ck.rows {
			if row.Group == k {
				p := int(math.Round((row.F - g.Lo) / (g.Hi - g.Lo) * (n - 1)))
				got[i] = read{s21[p], s11[p]}
			}
		}
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.choke != ck {
		return nil // opened again meanwhile
	}
	if step == 0 {
		for i := range ck.rows {
			ck.rows[i].State = 0
		}
	}
	if step == 0 {
		ck.at = time.Now().Format("2006-01-02 15:04:05")
	}
	ck.err = 0
	unjoined := [2]bool{}
	first := [2]int{-1, -1}
	for i, row := range ck.rows {
		if first[row.Group] < 0 {
			first[row.Group] = i
		}
		v, ok := got[i]
		if !ok {
			continue
		}
		j := &ck.jig[i]
		switch step {
		case 1:
			j[0], j[1], j[2] = v.s21, v.s11, 0
			ck.jigBad[i] = [2]bool{}
			// Joined leads read near 1 after the THRU step. Under 0.3 on the group's
			// lowest row (or 0.05 on any) they were not joined, or a choke was still
			// between them: dividing by so little shows a choke as gain. Under 0.3
			// higher up, the leads are too long for that band.
			jp := real(v.s21)*real(v.s21) + imag(v.s21)*imag(v.s21)
			if !(jp > 0.0025) || jp < 0.09 && i == first[row.Group] {
				unjoined[row.Group] = true
			} else if jp < 0.09 {
				ck.jigBad[i][0] = true
			}
		case 2:
			o := v.s21 / j[0]
			p := real(o)*real(o) + imag(o)*imag(o)
			// Over 0.15 (1.7 pF on 2m): the leads couple or resonate. Judged again on
			// every try, so a try with the leads still joined leaves no mark behind.
			ck.jigBad[i][1] = p > 0.0225
			if p < 0.49 {
				j[2] = v.s21
			} else if row.Name == "6m" { // 0.7 or more: the leads were still joined (judged on 6m: long leads can resonate on 2m)
				ck.err = 2
			}
		default:
			jj := [3]complex128{1, 0, 0}
			if ck.jigOK[row.Group] {
				jj = *j
			}
			z := chokeZ(v.s21, jj)
			rr := &ck.rows[i]
			rr.State, rr.DB, rr.R, rr.X, rr.Z = 1, chokeDB(z), real(z), imag(z), cmplx.Abs(z)
			// R below 0: no choke does that, so it is the leads. Not judged under
			// −60 dB, what the NanoVNA can't tell from nothing.
			rr.Bad = ck.jigOK[row.Group] && (ck.jigBad[i][0] || ck.jigBad[i][1]) || rr.DB >= -60 && rr.R < -5 && rr.R < -0.2*math.Abs(rr.X)
			rr.Leads = row.Group == 1 && !ck.jigOK[1]
		}
	}
	switch step {
	case 1:
		for k, u := range unjoined {
			if _, measured := got[first[k]]; measured {
				ck.jigOK[k] = !u
			}
		}
		if !ck.jigOK[1] {
			ck.err = 1
		} else {
			ck.step = 2
		}
	case 2:
		if ck.err == 0 { // the readings from before had the leads in them
			ck.step, ck.done = 0, true
			for i := range ck.rows {
				ck.rows[i].State = 0
			}
		}
	}
	return nil
}

func (a *App) chokeView() map[string]any {
	ck := a.choke
	g := a.chokeGroups(ck.rows)
	return map[string]any{"rows": ck.rows, "groups": g, "step": ck.step, "err": ck.err, "done": ck.done, "at": ck.at}
}

// apiChoke: "open" starts afresh (the leads may not be the same ones), "state"
// reads, "measure" measures, "leads" starts reading the leads and "cancel" stops it.
func (a *App) apiChoke(r *http.Request) (any, error) {
	q, err := body[struct{ Do string }](r)
	if err != nil {
		return nil, err
	}
	a.mu.Lock()
	if a.choke == nil || q.Do == "open" {
		a.chokeReset()
	}
	ck := a.choke
	switch q.Do {
	case "leads":
		ck.step, ck.err = 1, 0
	case "cancel":
		ck.step, ck.err = 0, 0
	}
	step := ck.step
	a.mu.Unlock()
	if q.Do == "measure" {
		if err := a.measureChoke(r, step); err != nil {
			return nil, err
		}
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.chokeView(), nil
}
