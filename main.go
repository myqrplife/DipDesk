// DipDesk: a Windows and Linux app for the NanoVNA in the style of the DipStick firmware.
//
// This program is free software: you can redistribute it and/or modify it under
// the terms of the GNU General Public License as published by the Free Software
// Foundation, either version 3 of the License, or (at your option) any later
// version. It comes with no warranty. See LICENSE.
package main

import (
	"flag"
	"fmt"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"
)

func main() {
	serve := flag.Bool("serve", false, "print the address and serve, without opening a window")
	data := flag.String("data", "", "folder for settings and calibrations")
	out := flag.String("out", "", "folder for exported files")
	simulate := flag.Bool("simulate", false, "act as a NanoVNA on standard input and output (for testing)")
	fake := flag.String("fakebridge", "", "act as a DipDesk Bridge with a simulated NanoVNA: wifi, wifi-v2 (a NanoVNA V2) or wifi-empty (for testing)")
	flag.Parse()
	if *fake != "" {
		runFakeBridge(*fake != "wifi-empty", *fake == "wifi-v2")
		return
	}
	if *simulate {
		simulateIO()
		return
	}
	if *data == "" {
		base, err := os.UserConfigDir()
		if err != nil {
			base = "."
		}
		*data = filepath.Join(base, appName)
	}
	if *out == "" {
		*out = filepath.Join(documentsDir(), appName)
	}
	app := newApp(*data, *out)
	l, err := app.listen()
	if err != nil {
		showError("DipDesk could not start: " + err.Error())
		os.Exit(1)
	}
	if !*serve {
		if again, ok := claim(*data, app); !ok { // already running: bring up its window
			if again == "" {
				showError("DipDesk is already running, but did not answer. Close it and start it again.")
				os.Exit(1)
			}
			if opened, _ := runWindow(again, *data); !opened {
				openURL(again)
			}
			return
		}
	}
	go http.Serve(l, app.handler())
	if *serve {
		fmt.Println(app.url())
	}
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	go func() { // put the NanoVNA's settings back even when told to quit
		<-stop
		app.disconnect()
		os.Exit(0)
	}()
	if *serve {
		select {}
	}
	opened, closed := runWindow(startURL(app), *data)
	if !opened { // no window of our own: use the default browser
		if err := openURL(startURL(app)); err != nil {
			showError(noBrowser)
			os.Exit(1)
		}
	}
	for !closed { // stop when its tab has gone quiet
		time.Sleep(min(10*time.Second, quietLimit/4))
		app.mu.Lock()
		closed = time.Since(app.lastSeen) > quietLimit
		app.mu.Unlock()
	}
	app.disconnect()
	closeWindow()
}
