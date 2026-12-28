//go:build darwin && cgo

package main

// A window of DipDesk's own, through the WebKit that comes with macOS.

/*
#cgo CFLAGS: -x objective-c -fobjc-arc
#cgo LDFLAGS: -framework Cocoa
#import <Cocoa/Cocoa.h>
extern void dipdeskQuit(void); // in quit_darwin.go

// The menus a Mac app is expected to have: Quit, and Edit so Cmd-C, Cmd-V and the rest work in fields.
static void dipdeskMenus(void) {
	NSMenu *bar = [[NSMenu alloc] init];
	NSMenuItem *appItem = [[NSMenuItem alloc] init];
	NSMenu *appMenu = [[NSMenu alloc] init];
	[appMenu addItemWithTitle:@"Hide DipDesk" action:@selector(hide:) keyEquivalent:@"h"];
	[appMenu addItem:[NSMenuItem separatorItem]];
	[appMenu addItemWithTitle:@"Quit DipDesk" action:@selector(terminate:) keyEquivalent:@"q"];
	[appItem setSubmenu:appMenu];
	[bar addItem:appItem];
	NSMenuItem *editItem = [[NSMenuItem alloc] init];
	NSMenu *edit = [[NSMenu alloc] initWithTitle:@"Edit"];
	[edit addItemWithTitle:@"Undo" action:@selector(undo:) keyEquivalent:@"z"];
	[edit addItemWithTitle:@"Redo" action:@selector(redo:) keyEquivalent:@"Z"];
	[edit addItem:[NSMenuItem separatorItem]];
	[edit addItemWithTitle:@"Cut" action:@selector(cut:) keyEquivalent:@"x"];
	[edit addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
	[edit addItemWithTitle:@"Paste" action:@selector(paste:) keyEquivalent:@"v"];
	[edit addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];
	[editItem setSubmenu:edit];
	[bar addItem:editItem];
	[NSApp setMainMenu:bar];
	[NSApp activateIgnoringOtherApps:YES];
	[NSNotificationCenter.defaultCenter addObserverForName:NSApplicationWillTerminateNotification object:nil queue:nil
		usingBlock:^(NSNotification *n) { dipdeskQuit(); }]; // quitting ends the program without returning from Run
}
*/
import "C"

import (
	"runtime"

	webview "github.com/webview/webview_go"
)

func init() { runtime.LockOSThread() } // Cocoa wants the window on the first thread

func runWindow(url, data string) (opened, closed bool) {
	w := webview.New(false)
	if w == nil {
		return browserWindow(url, data)
	}
	defer w.Destroy()
	w.SetTitle(appName)
	w.SetSize(1360, 860, webview.HintNone)
	w.SetSize(1024, 600, webview.HintMin)
	C.dipdeskMenus()
	w.Navigate(url)
	w.Run()
	return true, true
}
