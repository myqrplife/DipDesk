package main

// The H4's USB console: text commands ending in CR, echoed back, with "ch> "
// after each reply. Sweeps use "scan start stop points mask", in binary where
// the firmware has it.

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Port is a byte link. Read returns 0, nil when nothing arrived within a short wait.
type Port interface {
	Read([]byte) (int, error)
	Write([]byte) (int, error)
	Close() error
}

const (
	prompt       = "ch> "
	maskS11      = 2
	maskS21      = 4
	maskNoCal    = 8
	maskNoEdelay = 16
	maskNoS21Off = 32
	maskBinary   = 128
)

type Device struct {
	mu        sync.Mutex
	port      Port
	PortName  string
	Version   string
	Board     string
	MaxPoints int
	MinPoints int  // some take no fewer than this in one sweep (the NanoVNA-F V3: 11)
	DevCal    bool // the H4 has a calibration of its own switched on
	binary    bool
	rawMask   bool // firmware can skip its calibration per scan
	calIsOff  bool
	oldSweep  string
	battery   int
	batteryAt time.Time
	buf       []byte
	dead      error
	v2        v2State // a NanoVNA V2, which speaks in registers (device_v2.go)
}

var errNoReply = errors.New("the NanoVNA did not answer")

func (d *Device) fail(err error) error { d.dead = err; return err }

func (d *Device) fill() (int, error) {
	var tmp [16384]byte
	n, err := d.port.Read(tmp[:])
	if n > 0 {
		d.buf = append(d.buf, tmp[:n]...)
	}
	if err != nil {
		return n, d.fail(fmt.Errorf("lost the link to the NanoVNA: %w", err))
	}
	return n, nil
}

// need waits until done(buf) is true. idle is the longest silence allowed.
func (d *Device) need(idle time.Duration, done func([]byte) bool) error {
	last := time.Now()
	for !done(d.buf) {
		n, err := d.fill()
		if err != nil {
			return err
		}
		if n > 0 {
			last = time.Now()
		} else if time.Since(last) > idle {
			return errNoReply
		}
	}
	return nil
}

func atPrompt(b []byte) bool { return bytes.HasSuffix(b, []byte(prompt)) }

func (d *Device) send(line string) error {
	d.buf = d.buf[:0]
	if _, err := d.port.Write([]byte(line + "\r")); err != nil {
		return d.fail(fmt.Errorf("lost the link to the NanoVNA: %w", err))
	}
	return nil
}

// resync gets back to a clean prompt after a half-read reply.
func (d *Device) resync() error {
	if d.v2.on {
		return d.v2Reset()
	}
	for try := 0; try < 3; try++ {
		for { // drain
			d.buf = d.buf[:0]
			n, err := d.fill()
			if err != nil {
				return err
			}
			if n == 0 {
				break
			}
		}
		if err := d.send(""); err != nil {
			return err
		}
		if d.need(1500*time.Millisecond, atPrompt) == nil {
			return nil
		} else if d.dead != nil {
			return d.dead
		}
	}
	return errNoReply
}

func (d *Device) command(line string, idle time.Duration) (string, error) {
	if err := d.send(line); err != nil {
		return "", err
	}
	if err := d.need(idle, atPrompt); err != nil {
		return "", err
	}
	s := strings.TrimSuffix(string(d.buf), prompt)
	if i := strings.Index(s, "\r\n"); i >= 0 { // the echo
		s = s[i+2:]
	}
	return strings.TrimSpace(s), nil
}

// "sweep points exceeds range 401", or with the least as well: "… range 11-201"
var reLimit = regexp.MustCompile(`exceeds range\s+(?:(\d+)\s*-\s*)?(\d+)`)
var reVer = regexp.MustCompile(`(\d+)\.(\d+)\.(\d+)`)

func openDevice(p Port, name string) (*Device, error) {
	d := &Device{port: p, PortName: name, MaxPoints: 101, battery: -1}
	if v2, err := d.isV2(); err != nil {
		p.Close()
		return nil, err
	} else if v2 {
		if err := d.openV2(); err != nil {
			p.Close()
			if d.dead != nil {
				return nil, d.dead
			}
			return nil, fmt.Errorf("the NanoVNA V2 on %s didn't answer properly: %v", name, err)
		}
		d.readBatteryV2()
		return d, nil
	}
	if err := d.resync(); err != nil {
		// A V2 caught halfway through a command: clear it and ask again
		if d.dead == nil && d.v2Reset() == nil {
			if err := d.openV2(); err == nil {
				d.readBatteryV2()
				return d, nil
			}
		}
		p.Close()
		if d.dead != nil {
			return nil, d.dead
		}
		return nil, fmt.Errorf("nothing that speaks like a NanoVNA answered on %s", name)
	}
	const t = 3 * time.Second
	d.Version, _ = d.command("version", t)
	info, _ := d.command("info", t)
	for _, l := range strings.Split(info, "\n") {
		l = strings.TrimSpace(l)
		if strings.HasPrefix(strings.ToLower(l), "board:") {
			d.Board = strings.TrimSpace(l[6:])
		}
	}
	if d.Board == "" {
		d.Board = "NanoVNA"
	}
	help, _ := d.command("help", t)
	d.binary = strings.Contains(help, "scan_bin")
	if m := reVer.FindStringSubmatch(d.Version); m != nil {
		a, _ := strconv.Atoi(m[1])
		b, _ := strconv.Atoi(m[2])
		d.rawMask = d.binary && (a > 1 || a == 1 && b >= 2)
	}
	// Asking for far too many points names the limit and measures nothing
	if r, _ := d.command("scan 1000000 2000000 50000", t); reLimit.MatchString(r) {
		m := reLimit.FindStringSubmatch(r)
		d.MaxPoints, _ = strconv.Atoi(m[2])
		d.MinPoints, _ = strconv.Atoi(m[1])
	}
	if d.MaxPoints < 11 || d.MaxPoints > 5000 {
		d.MaxPoints = 101
	}
	if d.MinPoints < 0 || d.MinPoints > d.MaxPoints || d.MinPoints > 1001 {
		d.MinPoints = 0
	}
	if r, _ := d.command("sweep", t); len(strings.Fields(r)) == 3 {
		d.oldSweep = strings.Join(strings.Fields(r), " ")
	}
	cal, _ := d.command("cal", t)
	d.DevCal = strings.Contains(cal, "cal'ed")
	d.readBattery()
	if d.dead != nil {
		p.Close()
		return nil, d.dead
	}
	return d, nil
}

func (d *Device) readBattery() {
	if d.v2.on {
		d.readBatteryV2()
		return
	}
	d.batteryAt = time.Now()
	r, err := d.command("vbat", 2*time.Second)
	if err != nil {
		return
	}
	if f := strings.Fields(r); len(f) > 0 {
		if mv, e := strconv.Atoi(f[0]); e == nil && mv > 0 {
			d.battery = min(100, max(0, (mv-3200)*100/900)) // DipStick's scale
		}
	}
}

// Battery returns percent or -1. It only asks the H4 when that won't delay a sweep.
func (d *Device) Battery() int {
	if d.mu.TryLock() {
		if d.dead == nil && time.Since(d.batteryAt) > 30*time.Second {
			d.readBattery()
		}
		defer d.mu.Unlock()
		return d.battery
	}
	return d.battery
}

// Close puts the H4 back as it was found and lets it sweep by itself again.
func (d *Device) Close() {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.dead == nil && d.v2.on {
		d.closeV2()
		d.dead = errors.New("closed")
	} else if d.dead == nil {
		if d.calIsOff {
			d.command("cal on", time.Second)
		}
		if d.oldSweep != "" {
			d.command("sweep "+d.oldSweep, time.Second)
		}
		d.command("resume", time.Second)
		d.dead = errors.New("closed")
	}
	d.port.Close()
}

// scanSome measures n points, even fewer than the device takes at once: it then
// sweeps more points, chosen so that every one asked for is among them.
func (d *Device) scanSome(f0, f1 int64, n int, raw, want21 bool) (s11, s21 []complex128, err error) {
	if n >= d.MinPoints {
		return d.scanOnce(f0, f1, n, raw, want21)
	}
	step, m := 0, d.MinPoints
	if n > 1 {
		step = (d.MinPoints - 1 + n - 2) / (n - 1) // every step-th point of m is one asked for
		m = (n-1)*step + 1
	}
	if m > d.MaxPoints {
		return d.scanOnce(f0, f1, n, raw, want21)
	}
	a, b, err := d.scanOnce(f0, f1, m, raw, want21)
	if err != nil {
		return nil, nil, err
	}
	s11 = make([]complex128, n)
	for i := range s11 {
		s11[i] = a[i*step]
	}
	if b != nil {
		s21 = make([]complex128, n)
		for i := range s21 {
			s21[i] = b[i*step]
		}
	}
	return s11, s21, nil
}

// scanOnce measures up to MaxPoints points.
func (d *Device) scanOnce(f0, f1 int64, n int, raw, want21 bool) (s11, s21 []complex128, err error) {
	if d.v2.on {
		return d.scanV2(f0, f1, n, want21)
	}
	mask := maskS11
	if want21 {
		mask |= maskS21
	}
	if raw && d.rawMask {
		mask |= maskNoCal | maskNoEdelay | maskNoS21Off
	}
	if !d.rawMask && d.DevCal && raw != d.calIsOff {
		c := "cal on"
		if raw {
			c = "cal off"
		}
		if _, err = d.command(c, 3*time.Second); err != nil {
			return
		}
		d.calIsOff = raw
	}
	// Silence while it sweeps: long at narrow bandwidths
	idle := 10*time.Second + time.Duration(n)*60*time.Millisecond
	s11 = make([]complex128, n)
	if want21 {
		s21 = make([]complex128, n)
	}
	if !d.binary {
		var txt string
		if txt, err = d.command(fmt.Sprintf("scan %d %d %d %d", f0, f1, n, mask), idle); err != nil {
			return
		}
		lines := strings.Split(txt, "\n")
		if len(lines) != n {
			return nil, nil, fmt.Errorf("unexpected reply from the NanoVNA: %.60q", txt)
		}
		for i, l := range lines {
			f := strings.Fields(l)
			v := [4]float64{}
			if len(f) < 2 || want21 && len(f) < 4 {
				return nil, nil, fmt.Errorf("unexpected reply from the NanoVNA: %.60q", l)
			}
			for k := 0; k < len(f) && k < 4; k++ {
				if v[k], err = strconv.ParseFloat(f[k], 64); err != nil {
					return nil, nil, fmt.Errorf("unexpected reply from the NanoVNA: %.60q", l)
				}
			}
			s11[i] = complex(v[0], v[1])
			if want21 {
				s21[i] = complex(v[2], v[3])
			}
		}
		return
	}
	mask |= maskBinary
	line := fmt.Sprintf("scan %d %d %d %d", f0, f1, n, mask)
	if err = d.send(line); err != nil {
		return
	}
	echo := []byte(line + "\r\n")
	start := -1
	if err = d.need(5*time.Second, func(b []byte) bool {
		if i := bytes.Index(b, echo); i >= 0 {
			start = i + len(echo)
		}
		return start >= 0
	}); err != nil {
		return
	}
	per := 8
	if want21 {
		per = 16
	}
	total := start + 4 + n*per
	if err = d.need(idle, func(b []byte) bool { return len(b) >= start+4 }); err != nil {
		return
	}
	h := d.buf[start:]
	if int(binary.LittleEndian.Uint16(h)) != mask || int(binary.LittleEndian.Uint16(h[2:])) != n {
		d.need(2*time.Second, atPrompt)
		msg := strings.TrimSpace(strings.TrimSuffix(string(d.buf[start:]), prompt))
		return nil, nil, fmt.Errorf("the NanoVNA refused the sweep: %.80q", msg)
	}
	if err = d.need(5*time.Second, func(b []byte) bool { return len(b) >= total+len(prompt) }); err != nil {
		return
	}
	b := d.buf[start+4:]
	f32 := func(o int) float64 { return float64(math.Float32frombits(binary.LittleEndian.Uint32(b[o:]))) }
	for i := 0; i < n; i++ {
		o := i * per
		s11[i] = complex(f32(o), f32(o+4))
		if want21 {
			s21[i] = complex(f32(o+8), f32(o+12))
		}
	}
	if !bytes.HasPrefix(d.buf[total:], []byte(prompt)) {
		return nil, nil, fmt.Errorf("reply from the NanoVNA was garbled")
	}
	return
}

// Scan measures n points from f0 to f1, joining several sweeps when n is more
// than the H4 does at once, and averaging avg passes.
func (d *Device) Scan(ctx context.Context, f0, f1 float64, n, avg int, raw, want21 bool, progress func(float64)) (s11, s21 []complex128, err error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.dead != nil {
		return nil, nil, d.dead
	}
	if n < 2 {
		n = 2
	}
	if avg < 1 {
		avg = 1
	}
	s11 = make([]complex128, n)
	if want21 {
		s21 = make([]complex128, n)
	}
	chunks := (n + d.MaxPoints - 1) / d.MaxPoints
	k := complex(1/float64(avg), 0)
	for c := 0; c < chunks; c++ {
		a, b := c*n/chunks, (c+1)*n/chunks
		ca := int64(math.Round(freqAt(f0, f1, n, a)))
		cb := int64(math.Round(freqAt(f0, f1, n, b-1)))
		for p := 0; p < avg; p++ {
			if err = ctx.Err(); err != nil {
				return nil, nil, err
			}
			var r11, r21 []complex128
			r11, r21, err = d.scanSome(ca, cb, b-a, raw, want21)
			if err != nil && d.dead == nil { // a garbled reply: clean up and try once more
				if err = d.resync(); err == nil {
					r11, r21, err = d.scanSome(ca, cb, b-a, raw, want21)
				}
			}
			if err != nil {
				if errors.Is(err, errNoReply) {
					d.fail(errNoReply)
				}
				return nil, nil, err
			}
			for i, v := range r11 {
				if bad(v) {
					v = 1
				}
				s11[a+i] += v * k
			}
			for i, v := range r21 {
				if bad(v) {
					v = 0
				}
				s21[a+i] += v * k
			}
			if progress != nil {
				progress(float64(c*avg+p+1) / float64(chunks*avg))
			}
		}
	}
	return s11, s21, nil
}

func (d *Device) Dead() error { // safe to read late: only used for status
	if d.mu.TryLock() {
		defer d.mu.Unlock()
		return d.dead
	}
	return nil
}
