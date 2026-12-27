package main

// A simulated NanoVNA-H4. It answers the same console commands, byte for byte,
// as the NanoVNA-D firmware, so the tests and the demo mode go through exactly
// the code a real H4 does.

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"math"
	"math/cmplx"
	"math/rand"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Sim struct {
	mu       sync.Mutex
	out      bytes.Buffer
	line     []byte
	attached string
	calOn    bool
	closed   bool
	slow     bool // take about as long as the real thing
	maxPts   int
	minPts   int // a NanoVNA-F V3 takes 11 to 201 and says so as a range
	noBinary bool
	noise    float64
	rng      *rand.Rand
	log      []string
	v2       *simV2 // acting as a NanoVNA V2 instead
}

func newSim(slow bool) *Sim {
	return &Sim{attached: "antenna", calOn: true, slow: slow, maxPts: 401, noise: 3e-5, rng: rand.New(rand.NewSource(1))}
}

var simParts = [][2]string{
	{"antenna", "Multiband antenna"}, {"none", "Nothing"},
	{"open", "Cal kit OPEN"}, {"short", "Cal kit SHORT"}, {"load", "Cal kit LOAD"}, {"thru", "THRU cable, port 1 to 2"},
	{"cable-open", "50 ft RG-58, end open"}, {"cable-short", "50 ft RG-58, end shorted"},
	{"cable75-open", "20 ft RG-6, end open"}, {"cable75-short", "20 ft RG-6, end shorted"},
	{"lowpass", "30 MHz low-pass filter"}, {"bandpass", "20m band-pass filter"}, {"atten20", "20 dB attenuator"},
	{"tdr-test", "Coax with a 75 ohm patch: 4 m, 2 m of 75 ohm, 10 m, open"},
	{"choke", "Choke, on clip leads"}, {"leads-joined", "Clip leads, clipped together"}, {"leads-apart", "Clip leads, parted"},
}

// simulateIO makes the program itself behave like an H4, for testing the USB side.
func simulateIO() {
	s := newSim(false)
	go func() {
		b := make([]byte, 4096)
		for {
			n, err := s.Read(b)
			if err != nil {
				return
			}
			os.Stdout.Write(b[:n])
		}
	}()
	b := make([]byte, 256)
	for {
		n, err := os.Stdin.Read(b)
		if err != nil {
			return
		}
		s.Write(b[:n])
	}
}

func (s *Sim) Attach(p string) { s.mu.Lock(); s.attached = p; s.mu.Unlock() }
func (s *Sim) Attached() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.attached
}

func (s *Sim) Close() error { s.mu.Lock(); s.closed = true; s.mu.Unlock(); return nil }

func (s *Sim) Read(p []byte) (int, error) {
	for i := 0; i < 10; i++ {
		s.mu.Lock()
		if s.closed {
			s.mu.Unlock()
			return 0, fmt.Errorf("port closed")
		}
		if s.out.Len() > 0 {
			n, _ := s.out.Read(p)
			s.mu.Unlock()
			return n, nil
		}
		s.mu.Unlock()
		time.Sleep(2 * time.Millisecond)
	}
	return 0, nil
}

func (s *Sim) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return 0, fmt.Errorf("port closed")
	}
	if s.v2 != nil {
		s.v2Input(p)
		return len(p), nil
	}
	for _, c := range p {
		switch {
		case c == '\r':
			s.out.WriteString("\r\n")
			l := string(s.line)
			s.line = s.line[:0]
			s.run(l)
			s.out.WriteString(prompt)
		case c >= ' ' && len(s.line) < 63:
			s.out.WriteByte(c)
			s.line = append(s.line, c)
		}
	}
	return len(p), nil
}

func (s *Sim) run(line string) {
	f := strings.Fields(line)
	if len(f) == 0 {
		return
	}
	s.log = append(s.log, line)
	nl := func(t string) { s.out.WriteString(t + "\r\n") }
	switch f[0] {
	case "version":
		nl("1.2.40")
	case "info":
		nl("Board: NanoVNA-H 4")
		nl("2019-2024 Copyright NanoVNA.com")
		nl("Version: 1.2.40 [p:401, IF:12k, ADC:192k, Lcd:480x320]")
	case "help":
		b := " scan_bin"
		if s.noBinary {
			b = ""
		}
		nl("Commands: scan" + b + " data frequencies sweep power bandwidth cal save recall pause resume vbat info version")
	case "vbat":
		nl("3990 mV")
	case "sweep":
		if len(f) == 1 {
			nl("50000 900000000 401")
		}
	case "cal":
		if len(f) == 1 {
			if s.calOn {
				nl("load Es Er Et cal'ed ")
			} else {
				nl("load Es Er Et ")
			}
		} else if f[1] == "on" || f[1] == "off" {
			s.calOn = f[1] == "on"
		}
	case "scan":
		s.scan(f[1:])
	case "resume", "pause":
	default:
		nl(f[0] + "?")
	}
}

func (s *Sim) scan(a []string) {
	num := func(i int) int { v, _ := strconv.Atoi(a[i]); return v }
	if len(a) < 2 || len(a) > 4 {
		s.out.WriteString("usage: scan {start(Hz)} {stop(Hz)} [points] [outmask]\r\n")
		return
	}
	f0, f1, n, mask := num(0), num(1), 101, 0
	if f0 == 0 || f1 == 0 || f0 > f1 {
		s.out.WriteString("frequency range is invalid\r\n")
		return
	}
	if len(a) > 2 {
		n = num(2)
		if n <= 0 || n > s.maxPts || n < s.minPts {
			if s.minPts > 0 {
				s.out.WriteString(fmt.Sprintf("sweep points exceeds range %d-%d\r\n", s.minPts, s.maxPts))
			} else {
				s.out.WriteString(fmt.Sprintf("sweep points exceeds range %d\r\n", s.maxPts))
			}
			return
		}
	}
	if len(a) > 3 {
		mask = num(3)
	}
	if s.slow {
		s.mu.Unlock()
		time.Sleep(time.Duration(n) * 700 * time.Microsecond)
		s.mu.Lock()
	}
	if mask == 0 {
		return
	}
	bin := mask&maskBinary != 0 && !s.noBinary
	if bin {
		binary.Write(&s.out, binary.LittleEndian, uint16(mask))
		binary.Write(&s.out, binary.LittleEndian, uint16(n))
	}
	for i := 0; i < n; i++ {
		f := math.Round(freqAt(float64(f0), float64(f1), n, i))
		m11, m21 := s.measure(f, s.calOn && mask&maskNoCal == 0)
		var v []float32
		if mask&maskS11 != 0 {
			v = append(v, float32(real(m11)), float32(imag(m11)))
		}
		if mask&maskS21 != 0 {
			v = append(v, float32(real(m21)), float32(imag(m21)))
		}
		if bin {
			binary.Write(&s.out, binary.LittleEndian, v)
		} else {
			for _, x := range v {
				fmt.Fprintf(&s.out, "%f ", x)
			}
			s.out.WriteString("\r\n")
		}
	}
}

// measure adds the instrument's own errors to the attached part.
func (s *Sim) measure(f float64, corrected bool) (complex128, complex128) {
	g, t := partS(s.attached, f)
	nz := func(k float64) complex128 {
		return complex(s.rng.NormFloat64(), s.rng.NormFloat64()) * complex(s.noise*k, 0)
	}
	if corrected { // the H4's own calibration: close, not perfect
		return g*complex(0.995, 0.004) + 0.004 + nz(1.5), t*complex(0.99, 0.005) + nz(1.5)
	}
	w := 2 * math.Pi * f
	gain, ph := 0.82, 0.3
	if f > 300000100 {
		gain, ph = 0.45, 1.4
	}
	if f > 900000300 {
		gain, ph = 0.28, -0.6
	}
	ed := cmplx.Rect(0.05+0.02*f/1e9, 0.8-w*0.4e-9)
	es := cmplx.Rect(0.15, -0.5-w*0.3e-9)
	er := cmplx.Rect(gain*(1-0.1*f/1e9), ph-w*0.55e-9)
	et := cmplx.Rect(gain*0.9, ph-w*0.7e-9)
	return ed + er*g/(1-es*g) + nz(1), 2e-5 + et*t/(1-es*g) + nz(1)
}

// partS returns the true S11 and S21 of a part.
func partS(part string, f float64) (complex128, complex128) {
	toG := func(z complex128) complex128 { return (z - 50) / (z + 50) }
	line := func(z0, length, vf, dbPerM100 float64, end complex128) complex128 {
		loss := dbPerM100 * math.Sqrt(f/100e6) * length
		g := end * cmplx.Rect(math.Pow(10, -2*loss/20), -4*math.Pi*f*length/(cMps*vf))
		return toG(complex(z0, 0) * (1 + g) / (1 - g))
	}
	switch part {
	case "open", "none":
		return 1, 0
	case "short":
		return -1, 0
	case "load":
		return 0, 0
	case "thru":
		return 0, cmplx.Rect(1, 0)
	case "tdr-test": // impedance changes at 4 m and 6 m, open at 16 m
		zin := func(zl complex128, z0, length, vf, dbPerM100 float64) complex128 { // the far end seen through a line
			loss := dbPerM100 * math.Sqrt(f/100e6) * length
			g := (zl - complex(z0, 0)) / (zl + complex(z0, 0)) * cmplx.Rect(math.Pow(10, -2*loss/20), -4*math.Pi*f*length/(cMps*vf))
			return complex(z0, 0) * (1 + g) / (1 - g)
		}
		z := zin(1e12, 50, 10, 0.66, 0.148)
		z = zin(z, 75, 2, 0.66, 0.148)
		return toG(zin(z, 50, 4, 0.66, 0.148)), 0
	case "cable-open":
		return line(50, 15.24, 0.66, 0.148, 1), 0
	case "cable-short":
		return line(50, 15.24, 0.66, 0.148, -1), 0
	case "cable75-open":
		return line(75, 6.096, 0.85, 0.065, 1), 0
	case "cable75-short":
		return line(75, 6.096, 0.85, 0.065, -1), 0
	case "atten20": // matched, 20 dB down
		return 0, 0.1
	case "choke", "leads-joined", "leads-apart":
		return chokePart(part, f)
	case "lowpass", "bandpass":
		return ladder(part == "bandpass", f)
	}
	// Antenna: series R-L-C resonators side by side, one per band
	var y complex128
	for _, r := range [][3]float64{ // resonance MHz, R, Q
		{3.62, 45, 14}, {7.11, 58, 13}, {14.05, 60, 11}, {21.24, 55, 11}, {28.45, 52, 11},
		{50.6, 48, 12}, {145.6, 47, 14}, {223, 60, 14}, {436, 54, 13}, {868, 42, 14}, {918, 46, 20}, {1270, 55, 14},
	} {
		x := f / 1e6 / r[0]
		y += 1 / (complex(r[1], 0) * complex(1, r[2]*(x-1/x)))
	}
	return toG(1 / y), 0
}

// chokePart: a ferrite common-mode choke between the two center pins, on 10 cm
// clip leads (150 nH in series, 0.6 pF between their far ends, across the choke).
func chokePart(part string, f float64) (complex128, complex128) {
	w := 2 * math.Pi * f
	leads := complex(0.3, w*150e-9)
	var z complex128
	switch part {
	case "leads-joined":
		z = leads
	case "leads-apart":
		z = leads + 1/complex(0, w*0.6e-12)
	default: // a parallel R-L-C: high on HF, about 400 ohm on 2m
		yc := 1/complex(9000, 0) + 1/complex(0, w*60e-6) + complex(0, w*2.6e-12)
		z = leads + 1/(yc+complex(0, w*0.6e-12))
	}
	return z / (z + 100), 100 / (z + 100)
}

// ladder is a five-pole Butterworth filter between 50 ohm ports.
func ladder(bandpass bool, f float64) (complex128, complex128) {
	g := [5]float64{0.618, 1.618, 2, 1.618, 0.618}
	var om float64
	if bandpass {
		lo, hi := 13.7e6, 14.7e6
		c := math.Sqrt(lo * hi)
		om = c / (hi - lo) * (f/c - c/f)
	} else {
		om = f / 30e6
	}
	a, b, c, d := complex(1, 0), complex(0, 0), complex(0, 0), complex(1, 0)
	loss := 0.015
	for i, gk := range g {
		x := complex(gk*loss, gk*om)
		if i%2 == 0 { // shunt C
			a, c = a+b*x, c+d*x
		} else { // series L
			b, d = b+a*x, d+c*x
		}
	}
	den := a + b + c + d
	return (a + b - c - d) / den, 2 / den
}
