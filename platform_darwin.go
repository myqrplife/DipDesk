package main

// macOS: the NanoVNA is a USB serial device (/dev/cu.usbmodem…) needing no driver.

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"syscall"

	"golang.org/x/sys/unix"
)

// ---------------------------------------------------------------------------
// Serial port

// usbIDs maps each USB serial port to its device's "vvvv:pppp".
func usbIDs() map[string]string {
	b, err := exec.Command("/usr/sbin/ioreg", "-r", "-c", "IOUSBHostDevice", "-l", "-w", "0").Output()
	if err != nil {
		return map[string]string{}
	}
	return parseIoreg(string(b))
}

type PortInfo struct {
	Name string `json:"name"`
	H4   bool   `json:"h4"` // its USB ID is the NanoVNA's
}

var reCu = regexp.MustCompile(`^/dev/cu\.[A-Za-z0-9._-]+$`)

// listPorts returns the USB serial ports present now, NanoVNAs first.
func listPorts() []PortInfo {
	ids := usbIDs()
	out := []PortInfo{}
	for _, pat := range []string{"/dev/cu.usbmodem*", "/dev/cu.usbserial*", "/dev/cu.wchusbserial*", "/dev/cu.SLAB_USBtoUART*"} {
		found, _ := filepath.Glob(pat)
		for _, f := range found {
			out = append(out, PortInfo{f, isNanoID(ids[f])})
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].H4 && !out[j].H4 })
	return out
}

type cuPort struct {
	fd   int
	name string
}

func openSerial(name string) (Port, error) {
	if !reCu.MatchString(name) {
		return nil, errors.New("pick a USB serial port")
	}
	fd, err := unix.Open(name, unix.O_RDWR|unix.O_NOCTTY|unix.O_NONBLOCK, 0)
	switch {
	case errors.Is(err, unix.EBUSY):
		return nil, fmt.Errorf("%s is in use by another program. Close NanoVNA Saver or anything else using the NanoVNA, then try again", name)
	case errors.Is(err, unix.ENOENT), errors.Is(err, unix.ENXIO), errors.Is(err, unix.ENODEV):
		return nil, fmt.Errorf("%s is gone. Check the USB cable and that the NanoVNA is switched on", name)
	case errors.Is(err, unix.EACCES):
		return nil, fmt.Errorf("this account is not allowed to use %s", name)
	case err != nil:
		return nil, fmt.Errorf("could not open %s: %w", name, err)
	}
	if err := setRawDarwin(fd); err != nil {
		unix.Close(fd)
		if errors.Is(err, unix.EBUSY) {
			return nil, fmt.Errorf("%s is in use by another program. Close NanoVNA Saver or anything else using the NanoVNA, then try again", name)
		}
		return nil, fmt.Errorf("could not set up %s: %w", name, err)
	}
	return &cuPort{fd, name}, nil
}

// setRawDarwin: 115200 8N1, no flow control, every byte passed through untouched.
// Reads wait up to a tenth of a second, then return what they have, or nothing.
func setRawDarwin(fd int) error {
	if err := unix.IoctlSetInt(fd, unix.TIOCEXCL, 0); err != nil { // no one else may open it now
		return err
	}
	t, err := unix.IoctlGetTermios(fd, unix.TIOCGETA)
	if err != nil {
		return err
	}
	t.Iflag, t.Oflag, t.Lflag = 0, 0, 0
	t.Cflag &^= unix.CSIZE | unix.PARENB | unix.CSTOPB | unix.CRTSCTS
	t.Cflag |= unix.CS8 | unix.CREAD | unix.CLOCAL
	t.Ispeed, t.Ospeed = unix.B115200, unix.B115200
	t.Cc[unix.VMIN], t.Cc[unix.VTIME] = 0, 1
	if err := unix.IoctlSetTermios(fd, unix.TIOCSETA, t); err != nil {
		return err
	}
	if err := unix.SetNonblock(fd, false); err != nil {
		return err
	}
	unix.IoctlSetPointerInt(fd, unix.TIOCMBIS, unix.TIOCM_DTR|unix.TIOCM_RTS)
	unix.IoctlSetPointerInt(fd, unix.TIOCFLUSH, 3) // both directions
	return nil
}

func (p *cuPort) Read(b []byte) (int, error) {
	n, err := unix.Read(p.fd, b)
	if errors.Is(err, unix.EINTR) || errors.Is(err, unix.EAGAIN) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	if n == 0 { // nothing within the wait, or the NanoVNA is gone
		if _, err := os.Stat(p.name); err != nil {
			return 0, errors.New("the port closed")
		}
	}
	return max(n, 0), nil
}

func (p *cuPort) Write(b []byte) (int, error) {
	done := 0
	for done < len(b) {
		n, err := unix.Write(p.fd, b[done:])
		if errors.Is(err, unix.EINTR) || errors.Is(err, unix.EAGAIN) {
			continue
		}
		if err != nil {
			return done, err
		}
		done += n
	}
	return done, nil
}

func (p *cuPort) Close() error { return unix.Close(p.fd) }

// ---------------------------------------------------------------------------
// Shell

func showError(s string) {
	fmt.Fprintln(os.Stderr, s)
	q := strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(s)
	exec.Command("/usr/bin/osascript", "-e", `display alert "`+appName+`" message "`+q+`" as critical`).Run()
}

func openURL(u string) error    { return exec.Command("/usr/bin/open", u).Run() }
func openFolder(d string) error { return exec.Command("/usr/bin/open", d).Start() }

func documentsDir() string {
	home, _ := os.UserHomeDir()
	return filepath.Join(home, "Documents")
}

// claim makes this the running copy. If DipDesk is already running, it returns
// false and an address that opens the running one again.
func claim(data string, app *App) (string, bool) {
	running = app
	if os.MkdirAll(data, 0o700) != nil {
		return "", true
	}
	f, err := os.OpenFile(filepath.Join(data, "running"), os.O_RDWR|os.O_CREATE, 0o600)
	if err != nil {
		return "", true
	}
	if syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB) != nil {
		b := make([]byte, 512)
		n, _ := f.Read(b)
		f.Close()
		base, token, _ := strings.Cut(strings.TrimSpace(string(b[:n])), " ")
		return ticketFrom(base, token), false
	}
	f.Truncate(0)
	f.WriteAt([]byte("http://"+app.addr+" "+app.token), 0)
	held = f // open until the program ends
	return "", true
}

var held *os.File

var running *App // for quitting, which ends the program without returning to main

func startURL(a *App) string { return a.ticket() }

const noBrowser = "DipDesk needs a web browser, such as Safari or Chrome. None could be started."

// browserWindow: Chrome, Edge or another Chromium browser as an app window, with a
// profile of its own, as on Linux. opened is false when there is none.
func browserWindow(url, data string) (opened, closed bool) {
	for _, app := range []string{"Google Chrome", "Microsoft Edge", "Chromium", "Brave Browser"} {
		exe := "/Applications/" + app + ".app/Contents/MacOS/" + app
		if _, err := os.Stat(exe); err != nil {
			continue
		}
		cmd := exec.Command(exe, "--app="+url, "--user-data-dir="+filepath.Join(data, "window"), "--window-size=1360,860",
			"--no-first-run", "--no-default-browser-check", "--disable-background-networking", "--disable-sync")
		if cmd.Start() == nil {
			cmd.Wait()
			return true, true
		}
	}
	return false, false
}
