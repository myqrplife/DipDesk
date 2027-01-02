package main

import "testing"

func TestModeSegments(t *testing.T) {
	for region := 1; region <= 3; region++ {
		for _, b := range bandsFor(region, nil) {
			for m := 1; m < 6; m++ {
				f, in := b.Modes[m], false
				for _, s := range b.Segs[m] {
					if s.Lo >= s.Hi || s.Lo < b.Lo || s.Hi > b.Hi {
						t.Errorf("R%d %s %s: segment %v outside the band", region, b.Name, modeNames[m], s)
					}
					in = in || f >= s.Lo && f <= s.Hi
				}
				switch {
				case f == 0 && len(b.Segs[m]) > 0:
					t.Errorf("R%d %s %s: segments but no target", region, b.Name, modeNames[m])
				case f != 0 && len(b.Segs[m]) == 0:
					t.Logf("R%d %s %s: no published segment", region, b.Name, modeNames[m])
					if b.Name != "23cm" {
						t.Errorf("R%d %s %s: missing", region, b.Name, modeNames[m])
					}
				case f != 0 && !in:
					t.Errorf("R%d %s %s: target %.1f kHz is outside %v", region, b.Name, modeNames[m], f/1e3, b.Segs[m])
				}
			}
		}
	}
}
