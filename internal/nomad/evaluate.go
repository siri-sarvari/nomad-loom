// Package nomad isolates Nomad job evaluation from the registry.
package nomad

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"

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
		return nil, errors.New("use native Nomad HCL instead of a JSON jobspec")
	}
	if variables != nil {
		variables = bytes.Trim(variables, " \t\r\n")
		if len(variables) == 0 || variables[0] != '{' || !json.Valid(variables) {
			return nil, errors.New("variables must be a JSON object")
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
		return nil, evaluationError(err)
	}
	if job.Multiregion != nil {
		return nil, errors.New("multiregion jobs are unsupported")
	}
	if job.Region == nil {
		job.Region = new(e.region)
	}
	if *job.Region != e.region {
		return nil, errors.New("job region must match the configured region")
	}
	if job.Namespace == nil {
		job.Namespace = new(api.DefaultNamespace)
	}
	if err := ValidateNamespace(*job.Namespace); err != nil {
		return nil, err
	}
	if err := validateService(job); err != nil {
		return nil, err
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

// jobspec2 flattens some diagnostics to strings. Never forward or wrap them:
// even a validation message can contain user-supplied values.
func evaluationError(err error) error {
	if diags, ok := err.(hcl.Diagnostics); ok {
		for _, d := range diags {
			if d.Severity == hcl.DiagError && d.Subject != nil {
				pos := d.Subject.Start
				return fmt.Errorf("invalid job HCL at line %d, column %d", pos.Line, pos.Column)
			}
		}
	}
	switch msg := err.Error(); {
	case strings.Contains(msg, "filesystem function disabled"), strings.Contains(msg, "filesystem functions disabled"):
		return errors.New("filesystem functions are disabled during job evaluation")
	case strings.Contains(msg, "Unset variable"):
		return errors.New("supply a value or default for each required variable")
	case strings.Contains(msg, "variable"):
		return errors.New("check variable declarations, types and supplied values")
	default:
		return errors.New("job evaluation failed: check HCL blocks, arguments and expressions")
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

// ValidJobID checks the identifier rules shared by registration and inspection.
func ValidJobID(id string) bool {
	return id != "" && !strings.ContainsAny(id, " \x00")
}

func validateService(job *api.Job) error {
	if job.Type != nil && *job.Type != "service" || job.Periodic != nil || job.ParameterizedJob != nil {
		return errors.New("only service jobs without periodic or parameterized blocks are supported")
	}
	if job.ID == nil || !ValidJobID(*job.ID) {
		return errors.New("job ID must be nonempty and contain no spaces or null characters")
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
