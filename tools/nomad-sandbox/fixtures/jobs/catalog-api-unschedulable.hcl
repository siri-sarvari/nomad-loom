job "catalog-api-unschedulable" {
  # No client is registered in this datacenter, so placement stays blocked.
  datacenters = ["dc-unschedulable"]
  type        = "service"

  group "catalog-api-unschedulable" {
    count = 1

    network {
      port "http" {}
    }

    task "catalog-api-unschedulable" {
      driver = "raw_exec"

      config {
        command = "/usr/local/bin/loom-fixture"
        args = [
          "-service=catalog-api-unschedulable",
          "-version=v1",
        ]
      }

      resources {
        cpu    = 50
        memory = 32
      }
    }
  }
}
