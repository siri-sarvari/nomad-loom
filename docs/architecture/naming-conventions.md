# Naming conventions

Use **Nomad Loom** in prose and `nomad-loom` for the repository and executable.
Use the full executable name in examples so readers can distinguish it from
other tools named `loom`.

| Resource | Convention |
| --- | --- |
| Product | Nomad Loom |
| GitHub repository | `nomad-loom` |
| GitHub organization, if created | `nomad-loom` |
| Go module | `github.com/<owner>/nomad-loom` |
| Executable | `nomad-loom` |
| Container image | `ghcr.io/<owner>/nomad-loom` |
| Environment variable prefix | `NOMAD_LOOM_` |
| Server configuration file | `nomad-loom.hcl` |
| Linux configuration directory | `/etc/nomad-loom/` |
| Linux data directory | `/var/lib/nomad-loom/` |
| systemd service | `nomad-loom.service` |
| Prometheus metric prefix | `nomad_loom_` |

Replace `<owner>` with the GitHub account or organization that owns the
repository. The naming convention for application definition files remains open.
