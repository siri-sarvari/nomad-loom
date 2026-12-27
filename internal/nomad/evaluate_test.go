package nomad_test

import (
	"strings"
	"testing"

	"github.com/siri-sarvari/nomad-loom/internal/nomad"
)

const task = "task \"app\" { driver = \"exec\" }\n"
const group = "group \"web\" {\n" + task + "}\n"

func job(body string) string {
	return "job \"catalog\" {\n" + body + "\n}\n"
}

func TestEvaluate(t *testing.T) {
	t.Setenv("NOMAD_VAR_target", "environment")
	t.Setenv("NOMAD_NAMESPACE", "environment")
	t.Setenv("NOMAD_REGION", "environment")
	const withDefault = `variable "target" { default = "public" }
job "catalog" {
  id = var.target
  type = "service"
  group "web" {
    task "app" { driver = "exec" }
  }
}
`
	const withObject = `variable "target" {
  type = object({ name = string, regions = list(string), size = number })
}
job "label" {
  id = var.target.name
  region = var.target.regions[0]
  group "web" {
    count = var.target.size
    task "app" { driver = "exec" }
  }
}
`
	const escapedID = `variable "target" { type = string }
job "catalog" {
  id = var.target
  task "app" { driver = "exec" }
}
`
	e := nomad.NewEvaluator("west")
	for _, tt := range []struct {
		name, source, values, id, namespace string
	}{
		{"defaults", job(group), "", "catalog", "default"},
		{"top level task", job(task), "{}", "catalog", "default"},
		{"same task name in distinct groups", job(group + "group \"worker\" {\n" + task + "}"), "", "catalog", "default"},
		{"variable default", withDefault, "", "public", "default"},
		{"supplied literal", withDefault, `{"target":"${literal}"}`, "${literal}", "default"},
		{"literal percent escapes", escapedID, `{"target":"a%2Fb"}`, "a%2Fb", "default"},
		{"encoded dot stays literal", escapedID, `{"target":"catalog%2Eapi"}`, "catalog%2Eapi", "default"},
		{"typed values", withObject, "\n\t" + `{"target":{"name":"api","regions":["west"],"size":0}}`, "api", "default"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			src := []byte(tt.source)
			var vars []byte
			if tt.values != "" {
				vars = []byte(tt.values)
			}
			got, err := e.Evaluate(src, vars)
			want := nomad.Identity{Namespace: tt.namespace, JobID: tt.id, Region: "west"}
			if err != nil || got != want {
				t.Fatalf("Evaluate() = (%+v, %v), want %+v", got, err, want)
			}
			if string(src) != tt.source || string(vars) != tt.values {
				t.Error("evaluation modified its inputs")
			}
		})
	}
}

func TestEvaluateNamespace(t *testing.T) {
	e := nomad.NewEvaluator("west")
	src := []byte("variable \"target\" { type = string }\n" + job("namespace = var.target\n"+group))
	for _, name := range []string{"a", "West-2", strings.Repeat("x", 128)} {
		got, err := e.Evaluate(src, []byte(`{"target":"`+name+`"}`))
		if err != nil || got.Namespace != name {
			t.Errorf("Evaluate() = (%+v, %v), want namespace %q", got, err, name)
		}
	}
}

func TestEvaluateNullObjectInDriverConfig(t *testing.T) {
	src := []byte(`variable "items" { type = list(object({ name = string })) }
job "catalog" {
  task "app" {
    driver = "exec"
    config { items = var.items }
  }
}`)
	e := nomad.NewEvaluator("west")
	got, err := e.Evaluate(src, []byte(`{"items":[null]}`))
	if got != (nomad.Identity{}) || err == nil || err.Error() != "job evaluation failed: check HCL blocks, arguments and expressions" {
		t.Fatalf("Evaluate() = (%+v, %v), want no identity and a safe evaluation error", got, err)
	}
	got, err = e.Evaluate(src, []byte(`{"items":[{"name":"app"}]}`))
	if err != nil || got.JobID != "catalog" {
		t.Fatalf("subsequent Evaluate() = (%+v, %v), want catalog and no error", got, err)
	}
}

func TestEvaluateGatewayWithoutExplicitTasks(t *testing.T) {
	const network = `network {
    mode = "bridge"
    port "gateway" { static = 8080 }
  }`
	gateway := func(network, block string) string {
		return `group "edge" {
  ` + network + `
  service {
    name = "catalog-gateway"
    port = "gateway"
    connect {
      gateway {
        ` + block + `
      }
    }
  }
}`
	}
	e := nomad.NewEvaluator("west")
	const terminating = `terminating {
          service { name = "catalog" }
        }`
	for _, tt := range []struct{ name, block string }{
		{"terminating", terminating},
		{"mesh", "mesh {}"},
		{"ingress", `ingress {
          listener {
            port = 8080
            protocol = "tcp"
            service { name = "catalog" }
          }
        }`},
	} {
		t.Run(tt.name, func(t *testing.T) {
			group := gateway(network, tt.block)
			if _, err := e.Evaluate([]byte(job(group)), nil); err != nil {
				t.Fatal(err)
			}
		})
	}
	withoutNetwork := gateway("", terminating)
	if _, err := e.Evaluate([]byte(job(withoutNetwork)), nil); err == nil || !strings.Contains(err.Error(), "network") {
		t.Fatalf("gateway without a network: got %v, want network error", err)
	}
}

func TestEvaluateDiagnostics(t *testing.T) {
	e := nomad.NewEvaluator("west")
	const required = `variable "target" { type = string }
job "catalog" {
  namespace = var.target
  task "app" { driver = "exec" }
}` + "\n"
	const validated = `variable "target" {
  type = string
  validation {
    condition = var.target == "public"
    error_message = "Synthetic-secret must remain private."
  }
}
job "catalog" {
  task "app" { driver = "exec" }
}
`
	for _, tt := range []struct {
		name, source, values string
		nilValues            bool
		message, input       string
		line, column         int
	}{
		{
			"job HCL location",
			"job \"catalog\" {\n  unknown = true\n  task \"app\" { driver = \"exec\" }\n}",
			"", false,
			"job evaluation failed: check HCL blocks, arguments and expressions", "jobspec", 2, 3,
		},
		{
			"syntax HCL location",
			"job \"catalog\" {\n  task \"app\" { driver = \"exec\" }\n",
			"", false,
			"invalid job HCL at line 1, column 15", "jobspec", 1, 15,
		},
		{
			"variable location after leading whitespace",
			required,
			"\n  {\n  \"target\": [\"synthetic-secret\"]\n}", false,
			"check variable declarations, types and supplied values", "variables", 3, 13,
		},
		{
			"missing variable has no location",
			required, "", false,
			"supply a value or default for each required variable", "variables", 0, 0,
		},
		{
			"undeclared variable has no location",
			job(group), `{"synthetic-secret":true}`, false,
			"check variable declarations, types and supplied values", "variables", 0, 0,
		},
		{
			"custom validation hides message",
			validated, `{"target":"private"}`, false,
			"check variable declarations, types and supplied values", "variables", 1, 11,
		},
		{
			"invalid JSON variables location",
			job(group), `{"x":}`, false,
			"variables must be a JSON object", "variables", 1, 6,
		},
		{
			"truncated JSON start",
			job(group), `{`, false,
			"variables must be a JSON object", "variables", 1, 2,
		},
		{
			"truncated JSON value",
			job(group), `{"x":`, false,
			"variables must be a JSON object", "variables", 1, 6,
		},
		{
			"truncated JSON newline",
			job(group), "{\n  \"x\":", false,
			"variables must be a JSON object", "variables", 2, 7,
		},
		{
			"truncated JSON exponent",
			job(group), `{"x": 1e`, false,
			"variables must be a JSON object", "variables", 1, 9,
		},
		{
			"truncated JSON number",
			job(group), `{"x": -`, false,
			"variables must be a JSON object", "variables", 1, 8,
		},
		{
			"truncated JSON with trailing whitespace",
			job(group), `{"x":   `, false,
			"variables must be a JSON object", "variables", 1, 9,
		},
		{
			"invalid JSON after Unicode",
			job(group), `{"雪":"值","x":}`, false,
			"variables must be a JSON object", "variables", 1, 14,
		},
		{
			"invalid JSON after grapheme clusters",
			job(group), `{"é":"😀","x":}`, false,
			"variables must be a JSON object", "variables", 1, 14,
		},
		{
			"invalid JSON after CR line endings",
			job(group), "\r {\r  \"x\": }", false,
			"variables must be a JSON object", "variables", 3, 8,
		},
		{
			"invalid JSON after CRLF line endings",
			job(group), "\r\n {\r\n  \"x\": }", false,
			"variables must be a JSON object", "variables", 3, 8,
		},
		{
			"non-object variables",
			job(group), `[]`, false,
			"variables must be a JSON object", "variables", 0, 0,
		},
		{
			"JSON jobspec",
			`{"ID":"synthetic-secret"}`,
			"", false,
			"use native Nomad HCL instead of a JSON jobspec", "jobspec", 0, 0,
		},
		{
			"structural validation omits ambiguous input",
			job("type = \"batch\"\n" + group), "", false,
			"only service jobs without periodic or parameterized blocks are supported", "", 0, 0,
		},
		{
			"variable-derived invalid namespace omits ambiguous input",
			required, `{"target":"bad_name"}`, false,
			"job namespace must contain 1 to 128 ASCII letters, digits or hyphens", "", 0, 0,
		},
		{
			"variable-derived region omits ambiguous input",
			"variable \"target\" { type = string }\n" + job("region = var.target\n"+group), `{"target":"east"}`, false,
			"job region must match the configured region", "", 0, 0,
		},
		{
			"variable-derived job type omits ambiguous input",
			"variable \"kind\" { type = string }\n" + job("type = var.kind\n"+group), `{"kind":"batch"}`, false,
			"only service jobs without periodic or parameterized blocks are supported", "", 0, 0,
		},
		{
			"filesystem function hides path",
			job("name = file(\"synthetic-secret\")\n" + group), "", false,
			"filesystem functions are disabled during job evaluation", "jobspec", 2, 8,
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			var vars []byte
			if !tt.nilValues && tt.values != "" {
				vars = []byte(tt.values)
			}
			got, err := e.Evaluate([]byte(tt.source), vars)
			evalErr, ok := err.(*nomad.EvaluationError)
			if got != (nomad.Identity{}) || !ok || evalErr.Message != tt.message ||
				evalErr.Input != tt.input || evalErr.Line != tt.line || evalErr.Column != tt.column {
				t.Fatalf("Evaluate() = (%+v, %+v), want message %q input %q at %d:%d", got, err, tt.message, tt.input, tt.line, tt.column)
			}
			if strings.Contains(strings.ToLower(evalErr.Error()), "synthetic-secret") {
				t.Fatalf("error disclosed input: %q", evalErr.Error())
			}
		})
	}
}

func TestEvaluateRejectsInvalidInputs(t *testing.T) {
	t.Setenv("NOMAD_VAR_target", "synthetic-secret")
	e := nomad.NewEvaluator("west")
	required := "variable \"target\" { type = string }\n" + job("namespace = var.target\n"+group)
	slashID := "variable \"target\" { type = string }\n" + job("id = var.target\n"+group)
	validated := `variable "target" {
  type = string
  validation {
    condition = var.target == "public"
    error_message = "Synthetic-secret must remain private."
  }
}
` + job(group)
	for _, tt := range []struct {
		name, source, values, reason string
	}{
		{"syntax", "job \"synthetic-secret\" {", "", "line"},
		{"unknown argument", job("synthetic-secret = true\n" + group), "", "arguments"},
		{"API JSON", `{"ID":"synthetic-secret","Type":"service"}`, "", "native"},
		{"HCL JSON", "\n" + `{"job":{"synthetic-secret":{"task":{"app":{"driver":"exec"}}}}}`, "", "native"},
		{"invalid JSON", job(group), `{"synthetic-secret":}`, "JSON object"},
		{"array", job(group), "[]", "JSON object"},
		{"null", job(group), "null", "JSON object"},
		{"required despite environment", required, "", "required"},
		{"wrong type", required, `{"target":["synthetic-secret"]}`, "variable"},
		{"undeclared", job(group), `{"synthetic-secret":true}`, "variable"},
		{"custom validation", validated, `{"target":"private"}`, "variable"},
		{"file", job("name = file(\"synthetic-secret\")\n" + group), "", "filesystem"},
		{"path helper", job("name = basename(\"synthetic-secret\")\n" + group), "", "filesystem"},
		{"wrong region", job("region = \"global\"\n" + group), "", "region"},
		{"multi region", job("multiregion {}\n" + group), "", "multiregion"},
		{"wildcard namespace", required, `{"target":"*"}`, "namespace"},
		{"empty namespace", required, `{"target":""}`, "namespace"},
		{"long namespace", required, `{"target":"` + strings.Repeat("x", 129) + `"}`, "namespace"},
		{"namespace whitespace", required, `{"target":"west 2"}`, "namespace"},
		{"namespace control", required, `{"target":"west\u0000"}`, "namespace"},
		{"namespace non-ASCII", required, `{"target":"café"}`, "namespace"},
		{"namespace underscore", required, `{"target":"synthetic-secret_"}`, "namespace"},
		{"empty ID", job("id = \"\"\n" + group), "", "ID"},
		{"invalid ID", job("id = \"synthetic-secret x\"\n" + group), "", "ID"},
		{"literal slash ID", job("id = \"synthetic-secret/name\"\n" + group), "", "ID"},
		{"expression slash ID", slashID, `{"target":"synthetic-secret/name"}`, "ID"},
		{"dot ID", job("id = \".\"\n" + group), "", "ID"},
		{"empty name", job("name = \"\"\n" + group), "", "name"},
		{"empty datacenter", job("datacenters = [\"\"]\n" + group), "", "datacenter"},
		{"batch", job("type = \"batch\"\n" + group), "", "service"},
		{"periodic", job("periodic {}\n" + group), "", "periodic"},
		{"parameterized", job("parameterized {}\n" + group), "", "parameterized"},
		{"no group", job(""), "", "group"},
		{"duplicate groups", job(group + group), "", "unique"},
		{"negative count", job("group \"web\" {\ncount = -1\n" + task + "}"), "", "count"},
		{"empty group", job("group \"web\" {}"), "", "task"},
		{"ordinary service without tasks", job(`group "web" {
  network { mode = "bridge" }
  service { name = "catalog" }
}`), "", "task"},
		{"empty gateway", job(`group "edge" {
  network { mode = "bridge" }
  service {
    connect {
      gateway {}
    }
  }
}`), "", "task"},
		{"duplicate tasks", job("group \"web\" {\n" + task + task + "}"), "", "unique"},
		{"reserved task", job(`task "alloc" { driver = "exec" }`), "", "task"},
		{"missing driver", job(`task "app" {}`), "", "driver"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			var vars []byte
			if tt.values != "" {
				vars = []byte(tt.values)
			}
			got, err := e.Evaluate([]byte(tt.source), vars)
			if got != (nomad.Identity{}) || err == nil || !strings.Contains(err.Error(), tt.reason) || strings.Contains(strings.ToLower(err.Error()), "synthetic-secret") {
				t.Fatalf("Evaluate() = (%+v, %v), want no identity and safe error containing %q", got, err, tt.reason)
			}
		})
	}
}
