//go:build unix

package config

import (
	"os"
	"strings"
	"syscall"
	"testing"
	"time"
)

func TestTokenFileRejectsFIFOWithoutBlocking(t *testing.T) {
	t.Chdir(t.TempDir())
	if err := syscall.Mkfifo("nomad.token", 0600); err != nil {
		t.Fatal(err)
	}
	input := `nomad {
  address = "https://nomad.example.test:4646"
  authentication = "token"
  token_file = "nomad.token"
  cluster_epoch = "epoch-1"
}`
	if err := os.WriteFile(defaultPath, []byte(input), 0600); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() {
		_, err := Load("")
		done <- err
	}()
	select {
	case err := <-done:
		if err == nil || !strings.Contains(LogReason(err), "nomad.token_file") {
			t.Fatalf("Load() error = %v, want token_file rejection", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("Load blocked while opening a FIFO token_file")
	}
}
