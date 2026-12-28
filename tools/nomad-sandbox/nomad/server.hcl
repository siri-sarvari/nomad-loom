datacenter = "dc1"
name       = "loom-nomad-server"
data_dir   = "/var/lib/nomad"
bind_addr  = "0.0.0.0"

server {
  enabled          = true
  bootstrap_expect = 1
}

ports {
  http = 4646
  rpc  = 4647
  serf = 4648
}

ui {
  enabled = true
}
