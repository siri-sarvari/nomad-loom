datacenter = "dc1"
name       = "loom-nomad-client"
data_dir   = "/var/lib/nomad-client"
bind_addr  = "0.0.0.0"

client {
  enabled          = true
  servers          = ["nomad-server:4647"]
  alloc_mounts_dir = "/var/lib/alloc_mounts"

  # Docker Desktop's ARM64 Linux VM exposes no CPU frequency data, so Nomad's
  # automatic fingerprint reports zero capacity. Ten logical cores at 1000 MHz
  # provide a stable scheduling capacity for this local sandbox.
  cpu_total_compute = 10000

  # Keep allocation ports inside the range published by Docker Compose.
  min_dynamic_port = 20000
  max_dynamic_port = 20031

  # Only trusted synthetic fixture jobs belong in this development sandbox.
  # raw_exec has no workload isolation from the Nomad client.
  options = {
    "driver.raw_exec.enable" = "1"
  }
}
