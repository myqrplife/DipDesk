package main

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

// ---------------------------------------------------------------------------
// Serial port

type PortInfo struct {
	Name string `json:"name"`
	H4   bool   `json:"h4"` // its USB ID is the NanoVNA's
}

var (
	sysTTY = "/sys/class/tty" // tests point this elsewhere
	reTTY  = regexp.MustCompile(`^/dev/(ttyACM|ttyUSB|pts/)\d+$`)
)

// listPorts returns the USB serial ports present now, NanoVNAs first.
func listPorts() []PortInfo {
	out := []PortInfo{}
	for _, pat := range []string{"ttyACM*", "ttyUSB*"} {
		found, _ := filepath.Glob(filepath.Join(sysTTY, pat))
		for _, f := range found {
			out = append(out, PortInfo{"/dev/" + filepath.Base(f), isNanoID(usbID(f))})
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.H4 != b.H4 {
			return a.H4
		}
		if len(a.Name) != len(b.Name) { // ttyACM2 before ttyACM10
			return len(a.Name) < len(b.Name)
		}
		return a.Name < b.Name
	})
	return out
}

// usbID walks up from a port to the USB device that owns it.
func usbID(port string) string {
	d, err := filepath.EvalSymlinks(filepath.Join(port, "device"))
	for i := 0; err == nil && i < 4; i++ {
		v, e1 := os.ReadFile(filepath.Join(d, "idVendor"))
		p, e2 := os.ReadFile(filepath.Join(d, "idProduct"))
		if e1 == nil && e2 == nil {
			return strings.TrimSpace(string(v)) + ":" + strings.TrimSpace(string(p))
		}
		d = filepath.Dir(d)
	}
	return ""
}

// heldBy names another program that has the port open. Linux lets two programs
// share a port, and each then gets half of the other's replies.
func heldBy(name string) string {
	if real, err := filepath.EvalSymlinks(name); err == nil { // a port can have other names
		name = real
	}
	fds, _ := filepath.Glob("/proc/[0-9]*/fd/*")
	self := fmt.Sprintf("/proc/%d/", os.Getpid())
	for _, f := range fds {
		if strings.HasPrefix(f, self) {
			continue
		}
		if t, err := os.Readlink(f); err == nil && t == name {
			c, _ := os.ReadFile(filepath.Join(filepath.Dir(filepath.Dir(f)), "comm"))
			if s := strings.TrimSpace(string(c)); s != "" {
				return s
			}
			return "another program"
		}
	}
	return ""
}

type ttyPort struct{ f *os.File }

func openSerial(name string) (Port, error) {
	if !reTTY.MatchString(name) {
		return nil, errors.New("pick a USB serial port")
	}
	busy := func(who string) error {
		return fmt.Errorf("%s is in use by %s. Close NanoVNA Saver or anything else using the NanoVNA, then try again", name, who)
	}
	if who := heldBy(name); who != "" {
		return nil, busy(who)
	}
	f, err := os.OpenFile(name, os.O_RDWR|syscall.O_NOCTTY|syscall.O_NONBLOCK, 0)
	switch {
	case errors.Is(err, os.ErrPermission):
		return nil, fmt.Errorf("this account is not allowed to use %s. Unplug the NanoVNA and plug it in again. If that doesn't help, type this in a terminal, then restart the computer: sudo usermod -aG dialout $USER", name)
	case errors.Is(err, syscall.EBUSY):
		return nil, busy("another program")
	case errors.Is(err, os.ErrNotExist), errors.Is(err, syscall.ENXIO), errors.Is(err, syscall.ENODEV):
		return nil, fmt.Errorf("%s is gone. Check the USB cable and that the NanoVNA is switched on", name)
	case err != nil:
		return nil, fmt.Errorf("could not open %s: %w", name, err)
	}
	if err = setRaw(f); err != nil {
		f.Close()
		return nil, fmt.Errorf("could not set up %s: %w", name, err)
	}
	return &ttyPort{f}, nil
}

// setRaw: 115200 8N1, no flow control, every byte passed through untouched.
func setRaw(f *os.File) error {
	c, err := f.SyscallConn()
	if err != nil {
		return err
	}
	var e syscall.Errno
	err = c.Control(func(fd uintptr) {
		call := func(req, arg uintptr) syscall.Errno {
			_, _, n := syscall.Syscall(syscall.SYS_IOCTL, fd, req, arg)
			return n
		}
		var t syscall.Termios
		if e = call(syscall.TCGETS, uintptr(unsafe.Pointer(&t))); e != 0 {
			return
		}
		const cbaud, crtscts = 0x100f, 0x80000000
		t.Iflag, t.Oflag, t.Lflag = 0, 0, 0
		t.Cflag &^= cbaud | crtscts | syscall.CSIZE | syscall.PARENB | syscall.CSTOPB
		t.Cflag |= syscall.B115200 | syscall.CS8 | syscall.CREAD | syscall.CLOCAL
		t.Cc[syscall.VMIN], t.Cc[syscall.VTIME] = 1, 0
		if e = call(syscall.TCSETS, uintptr(unsafe.Pointer(&t))); e != 0 {
			return
		}
		const tcflsh, tiocexcl, tiocmbis = 0x540B, 0x540C, 0x5416
		call(tiocexcl, 0) // no one else may open it now
		lines := int32(syscall.TIOCM_DTR | syscall.TIOCM_RTS)
		call(tiocmbis, uintptr(unsafe.Pointer(&lines)))
		call(tcflsh, syscall.TCIOFLUSH)
	})
	if err == nil && e != 0 {
		err = e
	}
	return err
}

func (p *ttyPort) Read(b []byte) (int, error) {
	if err := p.f.SetReadDeadline(time.Now().Add(50 * time.Millisecond)); err != nil {
		return 0, err
	}
	n, err := p.f.Read(b)
	if errors.Is(err, os.ErrDeadlineExceeded) {
		err = nil
	} else if err == io.EOF {
		err = errors.New("the port closed")
	}
	return n, err
}

func (p *ttyPort) Write(b []byte) (int, error) {
	if err := p.f.SetWriteDeadline(time.Now().Add(2 * time.Second)); err != nil {
		return 0, err
	}
	n, err := p.f.Write(b)
	if errors.Is(err, os.ErrDeadlineExceeded) {
		err = errors.New("write timed out")
	}
	return n, err
}

func (p *ttyPort) Close() error { return p.f.Close() }

// ---------------------------------------------------------------------------
// Window and shell

var browsers = []string{"chromium", "chromium-browser", "google-chrome-stable", "google-chrome", "microsoft-edge-stable", "brave-browser"}

// runWindow gives DipDesk a window of its own using a Chromium-type browser,
// with a separate profile. opened is false when there is no such browser, and the
// caller should use the default one. closed is false when the window was handed to
// a browser that was already running, so its end can't be seen.
func runWindow(url, data string) (opened, closed bool) {
	if os.Geteuid() == 0 { // they refuse to run as root
		return false, false
	}
	runtime.LockOSThread() // Pdeathsig follows the thread that started the browser
	defer runtime.UnlockOSThread()
	for _, b := range browsers {
		exe, err := exec.LookPath(b)
		if err != nil {
			continue
		}
		size := "--window-size=1360,860"
		if smallScreen() { // a 1366 × 768 laptop: fill the screen instead of spilling off it
			size = "--start-maximized"
		}
		cmd := exec.Command(exe, "--app="+url, "--user-data-dir="+profileDir(exe, data), "--class=dipdesk", size,
			"--no-first-run", "--no-default-browser-check", "--disable-background-networking", "--disable-sync", "--password-store=basic")
		cmd.SysProcAttr = &syscall.SysProcAttr{Pdeathsig: syscall.SIGTERM}
		start := time.Now()
		err = cmd.Run()
		if long := time.Since(start) > 4*time.Second; err == nil || long {
			return true, long
		}
	}
	return false, false
}

var reScreen = regexp.MustCompile(`current (\d+) x (\d+)`)

// smallScreen: under 1400 × 960, there's no room for the usual window with the
// desktop's bars and the window's title. Asked of X (or XWayland) through xrandr.
func smallScreen() bool {
	b, err := exec.Command("xrandr", "--current").Output()
	if err != nil {
		return false
	}
	m := reScreen.FindStringSubmatch(string(b))
	if m == nil {
		return false
	}
	w, _ := strconv.Atoi(m[1])
	h, _ := strconv.Atoi(m[2])
	return w < 1400 || h < 960
}

// profileDir: a browser installed as a snap can only write in its own folder.
func profileDir(exe, data string) string {
	home, _ := os.UserHomeDir()
	real, _ := filepath.EvalSymlinks(exe)
	if _, err := os.Stat("/snap/bin/chromium"); (err == nil && strings.Contains(exe, "chromium")) || strings.HasPrefix(real, "/snap/") {
		return filepath.Join(home, "snap", "chromium", "common", "dipdesk")
	}
	if c, err := os.UserCacheDir(); err == nil {
		return filepath.Join(c, appName, "window")
	}
	return filepath.Join(data, "window")
}

func showError(s string) {
	fmt.Fprintln(os.Stderr, s)
	for _, c := range [][]string{{"zenity", "--error", "--no-markup", "--title=" + appName, "--text=" + s}, {"notify-send", appName, s}} {
		if exec.Command(c[0], c[1:]...).Run() == nil {
			return
		}
	}
}

func openURL(u string) error    { return exec.Command("xdg-open", u).Run() }
func openFolder(d string) error { return exec.Command("xdg-open", d).Start() }

func documentsDir() string {
	home, _ := os.UserHomeDir()
	if b, err := exec.Command("xdg-user-dir", "DOCUMENTS").Output(); err == nil {
		if d := strings.TrimSpace(string(b)); filepath.IsAbs(d) && filepath.Clean(d) != filepath.Clean(home) {
			return d
		}
	}
	return filepath.Join(home, "Documents")
}

// ---------------------------------------------------------------------------
// One copy at a time

// claim makes this the running copy. If DipDesk is already running, it returns
// false and an address that opens the running one again.
func claim(data string, app *App) (string, bool) {
	if os.MkdirAll(data, 0o700) != nil {
		return "", true
	}
	f, err := os.OpenFile(filepath.Join(data, "running"), os.O_RDWR|os.O_CREATE, 0o600)
	if err != nil {
		return "", true
	}
	if syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) != nil {
		b, _ := io.ReadAll(f)
		f.Close()
		base, token, _ := strings.Cut(strings.TrimSpace(string(b)), " ")
		return ticketFrom(base, token), false
	}
	f.Truncate(0)
	f.WriteAt([]byte("http://"+app.addr+" "+app.token), 0)
	held = f // open until the program ends
	return "", true
}

var held *os.File

// startURL is the address to hand to a browser. Anyone on the computer can read a
// running program's command line, so it must not hold the real token.
func startURL(a *App) string { return a.ticket() }

const noBrowser = "DipDesk needs a web browser, such as Chromium or Firefox. None could be started."
