//go:build !unix

package main

import (
	"errors"
	"os/exec"
)

func processGroup(*exec.Cmd) error {
	return errors.New("loomdev requires Unix process groups (use Linux, macOS or WSL)")
}
