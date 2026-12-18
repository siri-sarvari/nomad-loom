package registry

import "testing"

func TestRegistrationCounterLimit(t *testing.T) {
	const limit = 9007199254740991
	for _, state := range []JobState{
		{LastVersion: limit, ModifyIndex: 1, DefaultVersion: 1},
		{LastVersion: 1, ModifyIndex: limit, DefaultVersion: 1},
	} {
		if _, err := state.Next(Registration{}); err == nil {
			t.Errorf("advanced exhausted counters %+v", state)
		}
	}

	state := JobState{LastVersion: limit - 1, ModifyIndex: limit - 1, DefaultVersion: 1}
	got, err := state.Next(Registration{})
	if err != nil || got.LastVersion != limit || got.ModifyIndex != limit {
		t.Fatalf("last representable registration: %+v, %v", got, err)
	}
}
