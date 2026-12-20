//go:build unix

package main

import (
	"errors"
	"os"
	"os/exec"
	"syscall"
)

// Go and Bash spawn children. Cancel the entire group before removing its files.
func processGroup(cmd *exec.Cmd) error {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error {
		err := syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
		if errors.Is(err, syscall.ESRCH) {
			return os.ErrProcessDone
		}
		return err
	}
	return nil
}
