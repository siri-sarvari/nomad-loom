# syntax=docker/dockerfile:1

ARG GO_VERSION=1.27
ARG NOMAD_VERSION=2.0.6

FROM golang:${GO_VERSION}-alpine AS fixture-build
WORKDIR /src
COPY fixtures/source/main.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/loom-fixture main.go

FROM hashicorp/nomad:${NOMAD_VERSION}
RUN addgroup -g 10001 -S nomad \
 && adduser -u 10001 -S -G nomad -h /home/nomad -s /bin/sh nomad \
 && mkdir -p /var/lib/nomad /var/lib/nomad-client /var/lib/alloc_mounts /var/log/nomad /etc/nomad.d \
 && chown -R nomad:nomad /var/lib/nomad /var/lib/nomad-client /var/lib/alloc_mounts /var/log/nomad /home/nomad
COPY --from=fixture-build /out/loom-fixture /usr/local/bin/loom-fixture
COPY nomad/server.hcl /etc/nomad.d/server.hcl
COPY nomad/client.hcl /etc/nomad.d/client.hcl
RUN chmod 0755 /usr/local/bin/loom-fixture \
 && chmod 0644 /etc/nomad.d/server.hcl /etc/nomad.d/client.hcl
USER 10001:10001
ENTRYPOINT ["/docker-entrypoint.sh"]
