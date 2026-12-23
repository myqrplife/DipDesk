package main

// macOS: USB serial through /dev/cu.usbmodem*, a window of its own in a
// Chromium-type browser, and macOS's own ways to show errors and open things.

import (
	"bufio"
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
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

var reTTY = regexp.MustCompile(`^/dev/cu\.(usbmodem|usbserial|wchusbserial|SLAB_USBtoUART)[A-Za-z0-9_.-]*$`)

// listPorts returns the USB serial ports present now, NanoVNAs first.
func listPorts() []PortInfo {
	nano := nanoPorts()
	out := []PortInfo{}
	for _, pat := range []string{"/dev/cu.usbmodem*", "/dev/cu.usbserial*", "/dev/cu.wchusbserial*", "/dev/cu.SLAB_USBtoUART*"} {
		found, _ := filepath.Glob(pat)
		for _, f := range found {
			out = append(out, PortInfo{f, nano[f]})
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].H4 != out[j].H4 {
			return out[i].H4
		}
		return out[i].Name < out[j].Name
	})
	return out
}

// nanoPorts asks the USB registry which serial ports belong to a NanoVNA:
// USB 0483:5740 (NanoVNA-H, H4 and most others) or 04b4:0008 (NanoVNA V2, SAA-2N).
func nanoPorts() map[string]bool {
	found := map[string]bool{}
	b, err := exec.Command("/usr/sbin/ioreg", "-r", "-c", "IOUSBHostDevice", "-l", "-w0").Output()
	if err != nil {
		return found
	}
	reNum := regexp.MustCompile(`"(idVendor|idProduct)" = (\d+)`)
	reDev := regexp.MustCompile(`"IOCalloutDevice" = "([^"]+)"`)
	flush := func(vid, pid int, devs []string) {
		if isNanoID(fmt.Sprintf("%04x:%04x", vid, pid)) {
			for _, d := range devs {
				found[d] = true
			}
		}
	}
	vid, pid, devs := 0, 0, []string(nil)
	sc := bufio.NewScanner(bytes.NewReader(b))
	sc.Buffer(make([]byte, 1<<20), 1<<20)
	for sc.Scan() {
		l := sc.Text()
		if strings.HasPrefix(l, "+-o ") { // a new USB device
			flush(vid, pid, devs)
			vid, pid, devs = 0, 0, nil
			continue
		}
		if m := reNum.FindStringSubmatch(l); m != nil && !strings.Contains(l, "|   |") {
			n, _ := strconv.Atoi(m[2])
			if m[1] == "idVendor" && vid == 0 {
				vid = n
			} else if m[1] == "idProduct" && pid == 0 {
				pid = n
			}
		}
		if m := reDev.FindStringSubmatch(l); m != nil {
			devs = append(devs, m[1])
		}
	}
	flush(vid, pid, devs)
	return found
}

// heldBy names another program that has the port open.
func heldBy(name string) string {
	b, err := exec.Command("/usr/sbin/lsof", "-t", name).Output()
	if err != nil {
		return ""
	}
	for _, f := range strings.Fields(string(b)) {
		if pid, _ := strconv.Atoi(f); pid != 0 && pid != os.Getpid() {
			c, _ := exec.Command("/bin/ps", "-p", f, "-o", "comm=").Output()
			if s := filepath.Base(strings.TrimSpace(string(c))); s != "" && s != "." {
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
		return nil, fmt.Errorf("this account is not allowed to use %s", name)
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

// Hardware flow control bits from <sys/termios.h>; Go's syscall package lacks them on darwin.
const cctsOflow, crtsIflow = 0x00010000, 0x00020000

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
		if e = call(syscall.TIOCGETA, uintptr(unsafe.Pointer(&t))); e != 0 {
			return
		}
		t.Iflag, t.Oflag, t.Lflag = 0, 0, 0
		t.Cflag &^= syscall.CSIZE | syscall.PARENB | syscall.CSTOPB | cctsOflow | crtsIflow
		t.Cflag |= syscall.CS8 | syscall.CREAD | syscall.CLOCAL
		t.Ispeed, t.Ospeed = syscall.B115200, syscall.B115200
		t.Cc[syscall.VMIN], t.Cc[syscall.VTIME] = 1, 0
		if e = call(syscall.TIOCSETA, uintptr(unsafe.Pointer(&t))); e != 0 {
			return
		}
		call(syscall.TIOCEXCL, 0) // no one else may open it now
		lines := int32(syscall.TIOCM_DTR | syscall.TIOCM_RTS)
		call(syscall.TIOCMBIS, uintptr(unsafe.Pointer(&lines)))
		flush := int32(3) // FREAD | FWRITE: drop anything waiting both ways
		call(syscall.TIOCFLUSH, uintptr(unsafe.Pointer(&flush)))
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

var browsers = []string{
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
	"/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
	"/Applications/Chromium.app/Contents/MacOS/Chromium",
}

// runWindow gives DipDesk a window of its own using a Chromium-type browser with a
// separate profile. On macOS a browser keeps running after its last window closes,
// so the window's end is noticed by the page going quiet (quietLimit), and
// closeWindow then quits that browser. opened is false when there is no such
// browser, and the caller should use the default one.
func runWindow(url, data string) (opened, closed bool) {
	home, _ := os.UserHomeDir()
	for _, b := range browsers {
		for _, exe := range []string{b, filepath.Join(home, b)} {
			if _, err := os.Stat(exe); err != nil {
				continue
			}
			cmd := exec.Command(exe, "--app="+url, "--user-data-dir="+profileDir(data), "--window-size=1360,860",
				"--no-first-run", "--no-default-browser-check", "--disable-background-networking", "--disable-sync",
				"--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows")
			if cmd.Start() != nil {
				continue
			}
			window = cmd
			return true, false
		}
	}
	return false, false
}

var window *exec.Cmd

// quietLimit: the page asks for news every few seconds, even minimised.
const quietLimit = 12 * time.Second

func closeWindow() {
	if window != nil && window.Process != nil {
		window.Process.Signal(syscall.SIGTERM)
	}
}

func profileDir(data string) string {
	if c, err := os.UserCacheDir(); err == nil {
		return filepath.Join(c, appName, "window")
	}
	return filepath.Join(data, "window")
}

func showError(s string) {
	fmt.Fprintln(os.Stderr, s)
	exec.Command("/usr/bin/osascript", "-e", "on run argv", "-e",
		`display alert "`+appName+`" message (item 1 of argv) as critical`, "-e", "end run", s).Run()
}

func openURL(u string) error    { return exec.Command("/usr/bin/open", u).Run() }
func openFolder(d string) error { return exec.Command("/usr/bin/open", d).Start() }

func documentsDir() string {
	home, _ := os.UserHomeDir()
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

const noBrowser = "DipDesk needs a web browser, such as Chrome or Safari. None could be started."
