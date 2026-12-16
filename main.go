package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"os"

	"github.com/siri-sarvari/nomad-loom/internal/config"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

func run(args []string, stdout, stderr io.Writer) int {
	flags := flag.NewFlagSet("nomad-loom", flag.ContinueOnError)
	flags.SetOutput(stderr)
	var path string
	flags.Func("config", "server configuration file (default ./nomad-loom.hcl if present)", func(value string) error {
		if value == "" || path != "" {
			return errors.New("provide one non-empty path")
		}
		path = value
		return nil
	})
	if err := flags.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 2
	}
	if flags.NArg() != 0 {
		flags.Usage()
		return 2
	}

	if _, err := config.Load(path); err != nil {
		fmt.Fprintln(stderr, "server configuration:", err)
		return 1
	}
	fmt.Fprintln(stdout, "Nomad Loom")
	return 0
}
