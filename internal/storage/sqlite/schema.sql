CREATE TABLE installation (
	id INTEGER PRIMARY KEY CHECK (id = 1),
	nomad_region TEXT NOT NULL CHECK (nomad_region <> '')
) STRICT;

-- A NULL default marks a removed job. Keep its counters for re-registration.
CREATE TABLE jobs (
	namespace TEXT NOT NULL,
	job_id TEXT NOT NULL,
	last_version INTEGER NOT NULL,
	modify_index INTEGER NOT NULL,
	default_version INTEGER,
	PRIMARY KEY (namespace, job_id),
	FOREIGN KEY (namespace, job_id, default_version)
		REFERENCES versions DEFERRABLE INITIALLY DEFERRED
) STRICT;

CREATE TABLE versions (
	namespace TEXT NOT NULL,
	job_id TEXT NOT NULL,
	version INTEGER NOT NULL,
	jobspec BLOB NOT NULL,
	variables BLOB NOT NULL,
	label TEXT,
	registered_at TEXT NOT NULL,
	PRIMARY KEY (namespace, job_id, version),
	FOREIGN KEY (namespace, job_id) REFERENCES jobs
) STRICT;

CREATE TABLE dependencies (
	namespace TEXT NOT NULL,
	job_id TEXT NOT NULL,
	version INTEGER NOT NULL,
	position INTEGER NOT NULL,
	required_job TEXT NOT NULL,
	required_version INTEGER NOT NULL,
	PRIMARY KEY (namespace, job_id, version, position),
	FOREIGN KEY (namespace, job_id, version) REFERENCES versions ON DELETE CASCADE,
	FOREIGN KEY (namespace, required_job, required_version) REFERENCES versions
) STRICT;

CREATE INDEX incoming ON dependencies (namespace, required_job, required_version);
