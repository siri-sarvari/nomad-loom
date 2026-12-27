// Package nomad isolates Nomad job evaluation from the registry.
package nomad

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"github.com/apparentlymart/go-textseg/v15/textseg"
	"github.com/hashicorp/hcl/v2"
	"github.com/hashicorp/nomad/api"
	"github.com/hashicorp/nomad/jobspec2"
)

// Identity is the effective target of an evaluated job.
type Identity struct {
	Namespace string
	JobID     string
	Region    string
}

// EvaluationError is an operator-safe evaluation diagnostic. Input, Line and
// Column are populated only when they can be determined without parser text.
type EvaluationError struct {
	Message string
	Input   string
	Line    int
	Column  int
}

func (e *EvaluationError) Error() string { return e.Message }

const (
	InputJobspec   = "jobspec"
	InputVariables = "variables"
)

// Evaluator validates native service jobs locally for one configured region.
type Evaluator struct {
	region string
}

// NewEvaluator uses the validated region from server configuration.
func NewEvaluator(region string) *Evaluator {
	return &Evaluator{region: region}
}

// Evaluate takes native HCL and an optional JSON object of variable values.
// It neither retains nor changes the inputs.
func (e *Evaluator) Evaluate(jobspec, variables []byte) (Identity, error) {
	job, err := e.evaluate(jobspec, variables)
	if err != nil {
		return Identity{}, err
	}
	return Identity{Namespace: *job.Namespace, JobID: *job.ID, Region: *job.Region}, nil
}

// Keep the checked job inside the integration boundary. Evaluating a second
// time could change generated values such as uuidv4().
func (e *Evaluator) evaluate(jobspec, variables []byte) (*api.Job, error) {
	// jobspec2 also accepts JSON using HCL's JSON syntax.
	if bytes.HasPrefix(bytes.TrimSpace(jobspec), []byte("{")) {
		return nil, evaluationFailure("use native Nomad HCL instead of a JSON jobspec", &Diagnostic{Input: InputJobspec})
	}
	originalVariables := variables
	var shift variableShift
	if variables != nil {
		variables = bytes.Trim(variables, " \t\r\n")
		shift = leadingWhitespaceShift(originalVariables)
		if len(variables) == 0 || variables[0] != '{' || !json.Valid(variables) {
			diag := &Diagnostic{Input: InputVariables}
			if len(variables) > 0 && variables[0] == '{' {
				var value any
				var syntax *json.SyntaxError
				if errors.As(json.Unmarshal(variables, &value), &syntax) {
					if syntax.Error() == "unexpected end of JSON input" {
						line, column := lineColumn(originalVariables, len(originalVariables))
						diag.Line, diag.Column = line, column
					} else {
						line, column := lineColumn(variables, int(syntax.Offset)-1)
						line, column = shift.apply(line, column)
						diag.Line, diag.Column = line, column
					}
				}
			}
			return nil, evaluationFailure("variables must be a JSON object", diag)
		}
	}
	job, err := parseJob(&jobspec2.ParseConfig{
		Path:       "job.nomad",
		Body:       jobspec,
		VarContent: string(variables),
		Strict:     true,
		AllowFS:    false,
	})
	if err != nil {
		return nil, evaluationError(err, shift)
	}
	// Values discovered after evaluation may have come from variables, so
	// these checks do not attribute a specific input without provenance.
	if job.Multiregion != nil {
		return nil, evaluationFailure("multiregion jobs are unsupported", nil)
	}
	if job.Region == nil {
		job.Region = new(e.region)
	}
	if *job.Region != e.region {
		return nil, evaluationFailure("job region must match the configured region", nil)
	}
	if job.Namespace == nil {
		job.Namespace = new(api.DefaultNamespace)
	}
	if err := ValidateNamespace(*job.Namespace); err != nil {
		return nil, evaluationFailure(err.Error(), nil)
	}
	if err := validateService(job); err != nil {
		return nil, evaluationFailure(err.Error(), nil)
	}
	return job, nil
}

// A parser panic can contain input data. Discard it and let evaluationError
// report the same safe diagnostic as other unclassified parser failures.
func parseJob(cfg *jobspec2.ParseConfig) (job *api.Job, err error) {
	defer func() {
		if recover() != nil {
			job, err = nil, errors.New("job parsing failed")
		}
	}()
	return jobspec2.ParseWithConfig(cfg)
}

// Diagnostic identifies a submitted input and, only when reliable, a position.
type Diagnostic struct {
	Input  string
	Line   int
	Column int
}

func evaluationFailure(message string, diag *Diagnostic) error {
	e := &EvaluationError{Message: message}
	if diag != nil {
		e.Input = diag.Input
		if diag.Line > 0 && diag.Column > 0 {
			e.Line, e.Column = diag.Line, diag.Column
		}
	}
	return e
}

type variableShift struct {
	lines, columns int
}

func leadingWhitespaceShift(raw []byte) variableShift {
	prefix := raw[:len(raw)-len(bytes.TrimLeft(raw, " \t\r\n"))]
	var shift variableShift
	for i := 0; i < len(prefix); i++ {
		switch prefix[i] {
		case '\r':
			shift.lines++
			shift.columns = 0
			if i+1 < len(prefix) && prefix[i+1] == '\n' {
				i++
			}
		case '\n':
			shift.lines++
			shift.columns = 0
		default:
			shift.columns++
		}
	}
	return shift
}

func (s variableShift) apply(line, column int) (int, int) {
	if line <= 0 || column <= 0 {
		return 0, 0
	}
	if line == 1 {
		column += s.columns
	}
	return line + s.lines, column
}

func lineColumn(src []byte, offset int) (int, int) {
	if offset < 0 {
		offset = 0
	}
	if offset > len(src) {
		offset = len(src)
	}
	line, column := 1, 1
	for i := 0; i < offset; {
		advance, cluster, err := textseg.ScanGraphemeClusters(src[i:], true)
		if err != nil || advance <= 0 {
			break
		}
		if len(cluster) > 0 && (cluster[0] == '\r' || cluster[0] == '\n') {
			line++
			column = 1
		} else {
			column++
		}
		i += advance
	}
	return line, column
}

var diagnosticLocation = regexp.MustCompile(`^(?:unable to parse var content: )?(job\.nomad|input\.hcl):(\d+),(\d+)-\d+(?:,\d+)?:`)

func inputForFilename(name string) string {
	switch name {
	case "job.nomad":
		return InputJobspec
	case "input.hcl":
		return InputVariables
	default:
		return ""
	}
}

func diagnosticPosition(input string, line, column int, shift variableShift) *Diagnostic {
	if input == "" {
		return nil
	}
	if input == InputVariables {
		line, column = shift.apply(line, column)
	}
	return &Diagnostic{Input: input, Line: line, Column: column}
}

// jobspec2 flattens some diagnostics to strings. Never forward or wrap them:
// even a validation message can contain user-supplied values. Only read the
// anchored source/location prefix generated by HCL and classify fixed messages.
func evaluationError(err error, shift variableShift) error {
	if diags, ok := err.(hcl.Diagnostics); ok {
		for _, d := range diags {
			if d.Severity == hcl.DiagError && d.Subject != nil {
				pos := d.Subject.Start
				input := inputForFilename(d.Subject.Filename)
				diag := diagnosticPosition(input, pos.Line, pos.Column, shift)
				return evaluationFailure(fmt.Sprintf("invalid job HCL at line %d, column %d", pos.Line, pos.Column), diag)
			}
		}
	}
	msg := err.Error()
	var diag *Diagnostic
	if match := diagnosticLocation.FindStringSubmatch(msg); match != nil {
		input := inputForFilename(match[1])
		line, lineErr := strconv.Atoi(match[2])
		column, columnErr := strconv.Atoi(match[3])
		if lineErr == nil && columnErr == nil && line > 0 && column > 0 {
			diag = diagnosticPosition(input, line, column, shift)
		}
	}
	withInput := func(fallback string) *Diagnostic {
		if diag != nil && diag.Input != "" {
			return diag
		}
		if fallback == "" {
			return nil
		}
		return &Diagnostic{Input: fallback}
	}
	switch msg := msg; {
	case strings.Contains(msg, "filesystem function disabled"), strings.Contains(msg, "filesystem functions disabled"):
		return evaluationFailure("filesystem functions are disabled during job evaluation", withInput(InputJobspec))
	case strings.Contains(msg, "Unset variable"):
		return evaluationFailure("supply a value or default for each required variable", withInput(InputVariables))
	case strings.Contains(msg, "Undefined variable"):
		return evaluationFailure("check variable declarations, types and supplied values", withInput(InputVariables))
	case strings.Contains(msg, "variable"):
		// Without a diagnostic prefix, a generic variable wording does not
		// identify whether the jobspec declaration or supplied values failed.
		return evaluationFailure("check variable declarations, types and supplied values", withInput(""))
	default:
		return evaluationFailure("job evaluation failed: check HCL blocks, arguments and expressions", withInput(InputJobspec))
	}
}

// Match Nomad's validNamespaceName without importing its server packages.
var namespaceName = regexp.MustCompile(`^[a-zA-Z0-9-]{1,128}$`)

// ValidateNamespace checks a single Nomad namespace.
func ValidateNamespace(name string) error {
	if !namespaceName.MatchString(name) {
		return errors.New("job namespace must contain 1 to 128 ASCII letters, digits or hyphens")
	}
	return nil
}

// ValidJobID checks the identifier rules shared by evaluation, registration and inspection.
func ValidJobID(id string) bool {
	if id == "" || strings.ContainsAny(id, " /\x00") {
		return false
	}
	switch id {
	case ".", "..", "...":
		return false
	}
	return true
}

func validateService(job *api.Job) error {
	if job.Type != nil && *job.Type != "service" || job.Periodic != nil || job.ParameterizedJob != nil {
		return errors.New("only service jobs without periodic or parameterized blocks are supported")
	}
	if job.ID == nil || !ValidJobID(*job.ID) {
		return errors.New(`job ID must be nonempty, contain no spaces, forward slashes or null characters, and cannot be ".", ".." or "..."`)
	}
	if job.Name == nil || *job.Name == "" || strings.ContainsRune(*job.Name, 0) {
		return errors.New("job name must be nonempty and contain no null characters")
	}
	for _, dc := range job.Datacenters {
		if dc == "" {
			return errors.New("datacenter names must be nonempty")
		}
	}
	if len(job.TaskGroups) == 0 {
		return errors.New("job requires at least one task group or top-level task")
	}
	groups := make(map[string]bool)
	for _, group := range job.TaskGroups {
		if group.Name == nil || *group.Name == "" || strings.ContainsRune(*group.Name, 0) || groups[*group.Name] {
			return errors.New("task group names must be nonempty, unique and contain no null characters")
		}
		groups[*group.Name] = true
		if group.Count != nil && *group.Count < 0 {
			return errors.New("task group count cannot be negative")
		}
		if len(group.Tasks) == 0 && !hasGateway(group) {
			return errors.New("each task group requires a task or a Consul Connect gateway with a group network")
		}
		tasks := make(map[string]bool)
		for _, task := range group.Tasks {
			if task.Name == "" || task.Name == "alloc" || strings.ContainsAny(task.Name, "/\\\x00") {
				return errors.New("task names cannot be empty, be alloc or contain slashes or null characters")
			}
			if tasks[task.Name] {
				return errors.New("task names must be unique within a group")
			}
			tasks[task.Name] = true
			if task.Driver == "" {
				return errors.New("each task requires a driver")
			}
		}
	}
	return nil
}

// Nomad injects a gateway task before validation only for groups with a network.
func hasGateway(group *api.TaskGroup) bool {
	if len(group.Networks) == 0 {
		return false
	}
	for _, service := range group.Services {
		if service.Connect == nil {
			continue
		}
		g := service.Connect.Gateway
		if g != nil && (g.Ingress != nil || g.Terminating != nil || g.Mesh != nil) {
			return true
		}
	}
	return false
}
