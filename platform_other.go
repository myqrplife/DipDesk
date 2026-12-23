//go:build !windows && !linux && !darwin

package main

// Enough to develop and test away from Windows and Linux: demo mode and the interface.

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
)

type PortInfo struct {
	Name string `json:"name"`
	H4   bool   `json:"h4"`
}

func listPorts() []PortInfo { return []PortInfo{} }
func openSerial(name string) (Port, error) {
	return nil, errors.New("USB needs the Windows or Linux build")
}
func runWindow(string, string) (a, b bool) { return false, false }
func claim(string, *App) (string, bool)    { return "", true }
func startURL(a *App) string               { return a.url() }
func showError(s string)                   { fmt.Fprintln(os.Stderr, s) }
func openURL(u string) error               { return exec.Command("xdg-open", u).Start() }
func openFolder(d string) error            { return nil }
func documentsDir() string                 { h, _ := os.UserHomeDir(); return h }

const noBrowser = "DipDesk needs a web browser."

// quietLimit: how long the window may stay silent before DipDesk stops.
const quietLimit = 180e9 // 3 minutes, in nanoseconds

func closeWindow() {}
