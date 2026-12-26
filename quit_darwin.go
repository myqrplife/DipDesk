//go:build darwin && cgo

package main

import "C"

//export dipdeskQuit
func dipdeskQuit() {
	if running != nil {
		running.disconnect()
	}
}
