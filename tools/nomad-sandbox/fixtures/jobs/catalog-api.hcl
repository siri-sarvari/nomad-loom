variable "version" {
  type    = string
  default = "v1"
}

variable "healthy" {
  type    = bool
  default = true
}

job "catalog-api" {
  datacenters = ["dc1"]
  type        = "service"

  update {
    max_parallel      = 1
    min_healthy_time  = "2s"
    healthy_deadline  = "10s"
    progress_deadline = "20s"
    auto_revert       = false
    canary            = 0
  }

  group "catalog-api" {
    count          = 1
    shutdown_delay = "1s"

    network {
      port "http" {}
    }

    service {
      name     = "catalog-api"
      provider = "nomad"
      port     = "http"

      check {
        name     = "http-health"
        type     = "http"
        path     = "/health"
        interval = "2s"
        timeout  = "1s"
      }
    }

    task "catalog-api" {
      driver = "raw_exec"

      config {
        command = "/usr/local/bin/loom-fixture"
        args = [
          "-service=catalog-api",
          "-version=${var.version}",
          "-healthy=${var.healthy}",
        ]
      }

      resources {
        cpu    = 50
        memory = 32
      }
    }
  }
}
