package main

// Settings, calibrations and saved results, kept as plain JSON files.

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
)

type Settings struct {
	Theme    int     `json:"theme"`
	Ref      int     `json:"ref"`    // 50 or 75 ohm
	Region   int     `json:"region"` // ITU 1 to 3
	Band     int     `json:"band"`
	Mode     int     `json:"mode"`
	Coax     int     `json:"coax"`
	CustomVF float64 `json:"customVf"` // 0 = use the coax list
	Metres   bool    `json:"metres"`
	Points   int     `json:"points"`
	Avg      int     `json:"avg"`
	AutoConn bool    `json:"autoConnect"`
	Tips     bool    `json:"tips"`
	Readout  bool    `json:"readout"`
	TuneF    float64 `json:"tuneF"`
	ChartLo  float64 `json:"chartLo"` // 0 = follow the band
	ChartHi  float64 `json:"chartHi"`
	FilterLo float64 `json:"filterLo"`
	FilterHi float64 `json:"filterHi"`
	TDRRange float64 `json:"tdrRange"` // meters of line TDR looks along
	TDRWin   int     `json:"tdrWin"`   // 0 normal, 1 sharp, 2 smooth
	// BandEdges narrows (or widens) a band's lo/hi, keyed by band id as a
	// string. Nil means "no overrides, use the ITU-region default edges".
	BandEdges map[string][2]float64 `json:"bandEdges"`
}

func defaultSettings() Settings {
	return Settings{Ref: 50, Region: 2, Band: 5, Points: 401, Avg: 1, AutoConn: true, Tips: true, Readout: true, TuneF: 14.2e6, FilterLo: 1.5e6, FilterHi: 100e6, TDRRange: 30.48}
}

func (s *Settings) clean() {
	d := defaultSettings()
	if s.Ref != 75 {
		s.Ref = 50
	}
	if s.Region < 1 || s.Region > 3 {
		s.Region = d.Region
	}
	if s.Band < 0 || s.Band >= len(bandTable) {
		s.Band = d.Band
	}
	if s.Mode < 0 || s.Mode >= len(modeNames) {
		s.Mode = 0
	}
	if s.TDRRange < 5 || s.TDRRange > 400 {
		s.TDRRange = d.TDRRange
	}
	if s.TDRWin < 0 || s.TDRWin > 2 {
		s.TDRWin = 0
	}
	if s.Theme < 0 || s.Theme > 4 {
		s.Theme = 0
	}
	if s.Coax < 0 || s.Coax >= len(coaxTable) {
		s.Coax = 0
	}
	if s.CustomVF != 0 && (s.CustomVF < 0.3 || s.CustomVF > 1) {
		s.CustomVF = 0
	}
	if s.Points < 51 || s.Points > 6401 {
		s.Points = d.Points
	}
	if s.Avg < 1 || s.Avg > 32 {
		s.Avg = 1
	}
	for k, v := range s.BandEdges {
		id, err := strconv.Atoi(k)
		if err != nil || id < 0 || id >= len(bandTable) ||
			v[0] < 1e4 || v[1] <= v[0] || v[1] > 1.5e9 {
			delete(s.BandEdges, k)
		}
	}
	if len(s.BandEdges) == 0 {
		s.BandEdges = nil
	}
}

type SavedResult struct {
	ID      int          `json:"id"`
	Created string       `json:"created"`
	Note    string       `json:"note"`
	Band    int          `json:"band"`
	Target  float64      `json:"target"`
	TSWR    float64      `json:"tSwr"`
	SWR     float64      `json:"swr"`
	FDip    float64      `json:"fDip"`
	F0      float64      `json:"f0"`
	F1      float64      `json:"f1"`
	Cal     string       `json:"cal"`
	S11     [][2]float64 `json:"s11"`
}

type Store struct {
	mu   sync.Mutex
	root string // app data folder
	demo bool   // demo data stays apart from real measurements
}

func (s *Store) dir() string {
	d := s.root
	if s.demo {
		d = filepath.Join(d, "demo")
	}
	os.MkdirAll(filepath.Join(d, "calibrations"), 0o755)
	return d
}

func readJSON(p string, v any) error {
	b, err := os.ReadFile(p)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, v)
}

// writeJSON never leaves a half-written file behind.
func writeJSON(p string, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	tmp := p + ".tmp"
	if err = os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, p)
}

func (s *Store) LoadSettings() Settings {
	v := defaultSettings()
	if readJSON(filepath.Join(s.root, "settings.json"), &v) != nil {
		v = defaultSettings()
	}
	v.clean()
	return v
}

func (s *Store) SaveSettings(v Settings) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	os.MkdirAll(s.root, 0o755)
	return writeJSON(filepath.Join(s.root, "settings.json"), v)
}

func (c *Calibration) ok() bool {
	n := c.Points
	return n >= 11 && c.Hi > c.Lo && len(c.Ed) == n && len(c.Es) == n && len(c.Er) == n &&
		(!c.HasThru || len(c.Ex) == n && len(c.Et) == n)
}

func (s *Store) Cals() []*Calibration {
	s.mu.Lock()
	defer s.mu.Unlock()
	files, _ := filepath.Glob(filepath.Join(s.dir(), "calibrations", "*.json"))
	var out []*Calibration
	for _, f := range files {
		c := &Calibration{}
		if readJSON(f, c) == nil && c.ok() {
			c.ID = strings.TrimSuffix(filepath.Base(f), ".json")
			out = append(out, c)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Lo < out[j].Lo || out[i].Lo == out[j].Lo && out[i].Hi < out[j].Hi })
	return out
}

var unsafeName = regexp.MustCompile(`[^A-Za-z0-9._-]+`)

func safeName(n string) string {
	n = strings.Trim(unsafeName.ReplaceAllString(n, "-"), "-.")
	if n == "" {
		n = "file"
	}
	if len(n) > 80 {
		n = n[:80]
	}
	return n
}

// SaveCal replaces an earlier calibration of the same range.
func (s *Store) SaveCal(c *Calibration) error {
	for _, o := range s.Cals() {
		if o.Lo == c.Lo && o.Hi == c.Hi {
			s.DeleteCal(o.ID)
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	c.ID = safeName(c.Name + "-" + c.Created)
	return writeJSON(filepath.Join(s.dir(), "calibrations", c.ID+".json"), c)
}

func (s *Store) DeleteCal(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if id == "" || id != safeName(id) {
		return errors.New("no such calibration")
	}
	return os.Remove(filepath.Join(s.dir(), "calibrations", id+".json"))
}

func (s *Store) results() []SavedResult {
	var v []SavedResult
	readJSON(filepath.Join(s.dir(), "results.json"), &v)
	return v
}

func (s *Store) Results() []SavedResult {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.results()
}

func (s *Store) AddResult(r SavedResult) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	v := s.results()
	r.ID = 1
	for _, o := range v {
		r.ID = max(r.ID, o.ID+1)
	}
	return r.ID, writeJSON(filepath.Join(s.dir(), "results.json"), append(v, r))
}

func (s *Store) EditResult(id int, note *string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	v := s.results()
	for i := range v {
		if v[i].ID == id {
			if note != nil {
				v[i].Note = *note
			} else {
				v = append(v[:i], v[i+1:]...)
			}
			return writeJSON(filepath.Join(s.dir(), "results.json"), v)
		}
	}
	return errors.New("no such result")
}
