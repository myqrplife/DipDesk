package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"unsafe"

	webview2 "github.com/jchv/go-webview2"
	"github.com/jchv/go-webview2/webviewloader"
	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// ---------------------------------------------------------------------------
// Serial port

type PortInfo struct {
	Name string `json:"name"`
	H4   bool   `json:"h4"` // its USB ID is the NanoVNA's
}

var reCom = regexp.MustCompile(`^COM\d{1,3}$`)

// listPorts returns the COM ports present now, NanoVNAs first.
func listPorts() []PortInfo {
	out := []PortInfo{}
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, `HARDWARE\DEVICEMAP\SERIALCOMM`, registry.QUERY_VALUE)
	if err != nil {
		return out
	}
	defer k.Close()
	names, _ := k.ReadValueNames(0)
	nano := nanoPorts()
	for _, n := range names {
		if v, _, err := k.GetStringValue(n); err == nil && reCom.MatchString(v) {
			out = append(out, PortInfo{v, nano[v]})
		}
	}
	num := func(p PortInfo) int { n, _ := strconv.Atoi(p.Name[3:]); return n }
	sort.Slice(out, func(i, j int) bool {
		if out[i].H4 != out[j].H4 {
			return out[i].H4
		}
		return num(out[i]) < num(out[j])
	})
	return out
}

// nanoPorts finds every COM number Windows ever gave a NanoVNA: USB 0483:5740
// (NanoVNA-H, H4 and most others) or 04b4:0008 (NanoVNA V2, SAA-2N).
func nanoPorts() map[string]bool {
	m := map[string]bool{}
	for _, base := range []string{`VID_0483&PID_5740`, `VID_04B4&PID_0008`, `VID_04B4&PID_0008&MI_00`} {
		base = `SYSTEM\CurrentControlSet\Enum\USB\` + base
		k, err := registry.OpenKey(registry.LOCAL_MACHINE, base, registry.ENUMERATE_SUB_KEYS)
		if err != nil {
			continue
		}
		subs, _ := k.ReadSubKeyNames(0)
		k.Close()
		for _, s := range subs {
			p, err := registry.OpenKey(registry.LOCAL_MACHINE, base+`\`+s+`\Device Parameters`, registry.QUERY_VALUE)
			if err != nil {
				continue
			}
			if v, _, err := p.GetStringValue("PortName"); err == nil {
				m[v] = true
			}
			p.Close()
		}
	}
	return m
}

type winPort struct{ h windows.Handle }

func openSerial(name string) (Port, error) {
	if !reCom.MatchString(name) {
		return nil, errors.New("pick a COM port")
	}
	p, _ := windows.UTF16PtrFromString(`\\.\` + name)
	h, err := windows.CreateFile(p, windows.GENERIC_READ|windows.GENERIC_WRITE, 0, nil, windows.OPEN_EXISTING, 0, 0)
	switch {
	case errors.Is(err, windows.ERROR_ACCESS_DENIED), errors.Is(err, windows.ERROR_SHARING_VIOLATION):
		return nil, fmt.Errorf("%s is in use by another program. Close NanoVNA Saver or anything else using the NanoVNA, then try again", name)
	case errors.Is(err, windows.ERROR_FILE_NOT_FOUND):
		return nil, fmt.Errorf("%s is gone. Check the USB cable and that the NanoVNA is switched on", name)
	case err != nil:
		return nil, fmt.Errorf("could not open %s: %w", name, err)
	}
	dcb := windows.DCB{}
	dcb.DCBlength = uint32(unsafe.Sizeof(dcb))
	if err = windows.GetCommState(h, &dcb); err == nil {
		dcb.BaudRate, dcb.ByteSize, dcb.Parity, dcb.StopBits = 115200, 8, windows.NOPARITY, windows.ONESTOPBIT
		dcb.Flags = 1 | 0x10 | 0x1000 // binary, DTR on, RTS on, no flow control
		err = windows.SetCommState(h, &dcb)
	}
	if err == nil { // a read returns what is there at once, or nothing after 50 ms
		err = windows.SetCommTimeouts(h, &windows.CommTimeouts{
			ReadIntervalTimeout: 0xFFFFFFFF, ReadTotalTimeoutMultiplier: 0xFFFFFFFF, ReadTotalTimeoutConstant: 50,
			WriteTotalTimeoutConstant: 2000})
	}
	if err != nil {
		windows.CloseHandle(h)
		return nil, fmt.Errorf("could not set up %s: %w", name, err)
	}
	windows.SetupComm(h, 65536, 4096)
	windows.PurgeComm(h, windows.PURGE_RXCLEAR|windows.PURGE_TXCLEAR)
	return &winPort{h}, nil
}

func (p *winPort) Read(b []byte) (int, error) {
	var n uint32
	err := windows.ReadFile(p.h, b, &n, nil)
	if err == windows.ERROR_TIMEOUT {
		err = nil
	}
	return int(n), err
}

func (p *winPort) Write(b []byte) (int, error) {
	var n uint32
	err := windows.WriteFile(p.h, b, &n, nil)
	if err == nil && int(n) < len(b) {
		err = errors.New("write timed out")
	}
	return int(n), err
}

func (p *winPort) Close() error { return windows.CloseHandle(p.h) }

// ---------------------------------------------------------------------------
// Window and shell

func runWindow(url, data string) (opened, closed bool) {
	if v, err := webviewloader.GetInstalledVersion(); err != nil || v == "" {
		return false, false
	}
	// The usual size, unless the screen (less the taskbar) is too small for it, as on a
	// 1366 × 768 laptop: then the window fills the screen, maximized.
	width, height, small := uint(1360), uint(860), false
	if wa, ok := workArea(); ok && (wa.Right-wa.Left < 1400 || wa.Bottom-wa.Top < 900) {
		width, height, small = uint(min(1360, wa.Right-wa.Left)), uint(min(860, wa.Bottom-wa.Top)), true
	}
	w := webview2.NewWithOptions(webview2.WebViewOptions{
		AutoFocus: true,
		DataPath:  filepath.Join(data, "webview"),
		WindowOptions: webview2.WindowOptions{
			Title: appName, Width: width, Height: height, IconId: 1, Center: !small,
		},
	})
	if w == nil {
		return false, false
	}
	defer w.Destroy()
	w.SetSize(int(min(1080, width)), int(min(640, height)), webview2.HintMin)
	if small {
		procShowWindow.Call(uintptr(w.Window()), 3) // SW_MAXIMIZE
	}
	w.Navigate(url)
	w.Run()
	return true, true
}

var (
	user32                   = windows.NewLazySystemDLL("user32.dll")
	procShowWindow           = user32.NewProc("ShowWindow")
	procSystemParametersInfo = user32.NewProc("SystemParametersInfoW")
)

type rect struct{ Left, Top, Right, Bottom int32 }

// workArea is the screen less the taskbar.
func workArea() (rect, bool) {
	var r rect
	ok, _, _ := procSystemParametersInfo.Call(0x30, 0, uintptr(unsafe.Pointer(&r)), 0) // SPI_GETWORKAREA
	return r, ok != 0 && r.Right > r.Left && r.Bottom > r.Top
}

func claim(string, *App) (string, bool) { return "", true }
func startURL(a *App) string            { return a.url() }

func showError(s string) {
	t, _ := windows.UTF16PtrFromString(s)
	c, _ := windows.UTF16PtrFromString(appName)
	windows.MessageBox(0, t, c, windows.MB_OK|windows.MB_ICONERROR)
}

func openURL(u string) error {
	v, _ := windows.UTF16PtrFromString("open")
	p, err := windows.UTF16PtrFromString(u)
	if err != nil {
		return err
	}
	return windows.ShellExecute(0, v, p, nil, nil, windows.SW_SHOWNORMAL)
}

func openFolder(d string) error { // explorer returns 1 even when it works
	return exec.Command("explorer.exe", strings.ReplaceAll(d, "/", `\`)).Start()
}

func documentsDir() string {
	if d, err := windows.KnownFolderPath(windows.FOLDERID_Documents, 0); err == nil {
		return d
	}
	h, _ := os.UserHomeDir()
	return h
}

const noBrowser = "DipDesk needs the Microsoft Edge WebView2 Runtime, or a web browser. Neither could be started."
