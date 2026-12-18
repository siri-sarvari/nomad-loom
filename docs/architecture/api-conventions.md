# HTTP API conventions

## Versioning

Loom versions its business API by major version in the URL path, starting
with `/v1`. API versions are independent of Loom software releases.

Keep backward-compatible additions under the current prefix. Breaking
changes require a new major prefix, such as `/v2`.

The [health endpoints](../../README.md#health-checks) remain unversioned
at `/health/live` and `/health/ready`.
