package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/siri-sarvari/nomad-loom/internal/registry"
)

func TestRegistryRestart(t *testing.T) {
	t.Chdir(t.TempDir())
	setRegion := func(region string) {
		t.Helper()
		cfg := fmt.Sprintf("http { port = 0 }\nnomad { region = %q }", region)
		if err := os.WriteFile("nomad-loom.hcl", []byte(cfg), 0600); err != nil {
			t.Fatal(err)
		}
	}
	setRegion("east")
	base, shutdown := startTestHTTP(t)
	client := http.Client{Timeout: 2 * time.Second}
	request := func(method, path, body string, status int, result any) {
		t.Helper()
		req, err := http.NewRequestWithContext(t.Context(), method, base+"/v1/jobs"+path, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		res, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		data, err := io.ReadAll(res.Body)
		if err != nil {
			t.Fatal(err)
		}
		if res.StatusCode != status {
			t.Fatalf("%s /v1/jobs%s: got %d, want %d: %s", method, path, res.StatusCode, status, data)
		}
		if result != nil {
			if err := json.Unmarshal(data, result); err != nil {
				t.Fatalf("%s %s: %v", method, path, err)
			}
		}
	}
	get := func(path string, dst any) {
		t.Helper()
		request("GET", path, "", 200, dst)
	}
	job := func(id string) registry.Job {
		t.Helper()
		var j registry.Job
		get("/"+id, &j)
		return j
	}

	const spec = "variable \"replicas\" { type = number }\r\n" + `job "%s" {
  group "service" {
    count = var.replicas
    task "server" { driver = "docker" }
  }
}
`
	db1 := fmt.Sprintf(spec, "database")
	db2 := "# second revision\n" + db1
	api := fmt.Sprintf(spec, "catalog-api")
	register := func(hcl string, replicas int, extra string) {
		t.Helper()
		body := fmt.Sprintf(`{"jobspec":%q,"variables":{"replicas":%d}%s}`, hcl, replicas, extra)
		request("POST", "", body, 201, nil)
	}
	register(db1, 1, `,"label":"original"`)
	register(api, 3, `,"dependencies":[{"job_id":"database","version":1}]`)
	register(db2, 2, `,"label":"candidate"`)
	db := job("database")
	if db.DefaultVersion != 1 || db.VersionCount != 2 {
		t.Fatalf("after registering v2: %+v", db)
	}
	request("PUT", "/database/default", fmt.Sprintf(`{"version":2,"modify_index":%d}`, db.ModifyIndex), 204, nil)
	request("PUT", "/database/versions/2/label", fmt.Sprintf(`{"label":"stable","modify_index":%d}`, job("database").ModifyIndex), 204, nil)

	type source struct {
		Jobspec   string
		Variables map[string]int
	}
	type snapshot struct {
		jobs     []registry.Job
		versions map[string][]registry.VersionSummary
		details  map[string]registry.VersionDetail
		sources  map[string]source
	}
	readRegistry := func() snapshot {
		t.Helper()
		state := snapshot{
			versions: make(map[string][]registry.VersionSummary),
			details:  make(map[string]registry.VersionDetail),
			sources:  make(map[string]source),
		}
		get("", &state.jobs)
		for _, j := range state.jobs {
			path := "/" + j.JobID + "/versions"
			var versions []registry.VersionSummary
			get(path, &versions)
			state.versions[j.JobID] = versions
			for _, v := range versions {
				key := fmt.Sprintf("%s/%d", path, v.Version)
				var detail registry.VersionDetail
				get(key, &detail)
				state.details[key] = detail
				var src source
				get(key+"/source", &src)
				state.sources[key] = src
			}
		}
		return state
	}

	before := readRegistry()
	shutdown()

	setRegion("west")
	var stdout, stderr bytes.Buffer
	if code := runUntilStarted(t, nil, &stdout, &stderr); code != 1 || stdout.Len() != 0 ||
		!strings.Contains(stderr.String(), "nomad.region differs from the database region") {
		t.Fatalf("region mismatch: exit %d, stdout %q, stderr %q", code, stdout.String(), stderr.String())
	}

	setRegion("east")
	base, _ = startTestHTTP(t)
	after := readRegistry()
	if !reflect.DeepEqual(before, after) {
		t.Fatalf("registry changed on restart\nbefore: %+v\nafter: %+v", before, after)
	}
	wantJobs := []registry.Job{
		{JobID: "catalog-api", Namespace: "default", DefaultVersion: 1, VersionCount: 1, ModifyIndex: 1},
		{JobID: "database", Namespace: "default", DefaultVersion: 2, VersionCount: 2, ModifyIndex: 4},
	}
	if !slices.Equal(after.jobs, wantJobs) {
		t.Fatalf("jobs: %+v, want %+v", after.jobs, wantJobs)
	}
	for _, j := range after.jobs {
		versions := after.versions[j.JobID]
		if int64(len(versions)) != j.VersionCount {
			t.Fatalf("%s versions: %+v", j.JobID, versions)
		}
		for i, v := range versions {
			key := fmt.Sprintf("/%s/versions/%d", j.JobID, v.Version)
			if v.Version != j.VersionCount-int64(i) || v.IsDefault != (v.Version == j.DefaultVersion) || !reflect.DeepEqual(after.details[key].VersionSummary, v) {
				t.Fatalf("%s: inconsistent listing %+v and detail %+v", key, v, after.details[key])
			}
		}
	}
	for _, v := range []struct {
		path, hcl string
		replicas  int
		label     *string
		pins      []registry.Dependency
	}{
		{"/database/versions/1", db1, 1, new("original"), nil},
		{"/database/versions/2", db2, 2, new("stable"), nil},
		{"/catalog-api/versions/1", api, 3, nil, []registry.Dependency{{JobID: "database", Version: 1}}},
	} {
		detail := after.details[v.path]
		if !reflect.DeepEqual(detail.Label, v.label) || !slices.Equal(detail.Dependencies, v.pins) {
			t.Fatalf("%s: %+v", v.path, detail)
		}
		want := source{v.hcl, map[string]int{"replicas": v.replicas}}
		if !reflect.DeepEqual(after.sources[v.path], want) {
			t.Fatalf("%s: original source or variables differ", v.path)
		}
	}

	register(api, 4, fmt.Sprintf(`,"set_default":true,"modify_index":%d`, job("catalog-api").ModifyIndex))
	catalog := job("catalog-api")
	var current registry.VersionDetail
	get("/catalog-api/versions/2", &current)
	if catalog.DefaultVersion != 2 || len(current.Dependencies) != 0 {
		t.Fatalf("expected unpinned default: %+v %+v", catalog, current)
	}
	db = job("database")
	removeDB := fmt.Sprintf("/database?modify_index=%d", db.ModifyIndex)
	var conflict struct{ Code string }
	request("DELETE", removeDB, "", 409, &conflict)
	if conflict.Code != "job_referenced" {
		t.Fatalf("removal conflict: %s", conflict.Code)
	}
	request("DELETE", fmt.Sprintf("/catalog-api?modify_index=%d", catalog.ModifyIndex), "", 204, nil)
	request("DELETE", removeDB, "", 204, nil)
	register(db1, 1, "")
	if next := job("database"); next.DefaultVersion != 3 || next.VersionCount != 1 || next.ModifyIndex <= db.ModifyIndex {
		t.Fatalf("re-registered database: %+v, previously %+v", next, db)
	}
}
