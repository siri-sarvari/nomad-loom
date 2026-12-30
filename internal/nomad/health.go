package nomad

import (
	"context"
	"sync"
	"time"
)

const (
	StatusDisabled             = "disabled"
	StatusUnavailable          = "unavailable"
	StatusOnline               = "online"
	StatusAuthenticationFailed = "authentication_failed"

	ReachabilityUnknown     = "unknown"
	ReachabilityReachable   = "reachable"
	ReachabilityUnreachable = "unreachable"

	AuthenticationNotConfigured = "not_configured"
	AuthenticationTokenless     = "tokenless"
	AuthenticationUnknown       = "unknown"
	AuthenticationVerified      = "verified"
	AuthenticationRejected      = "rejected"
)

// Status is the shared operator-facing integration observation.
type Status struct {
	Configured           bool    `json:"configured"`
	Region               string  `json:"region"`
	Status               string  `json:"status"`
	Reachability         string  `json:"reachability"`
	ObservedAt           *string `json:"observed_at"`
	Authentication       string  `json:"authentication"`
	CredentialRejectedAt *string `json:"credential_rejected_at"`
}

// HealthConfig configures the shared integration observation.
type HealthConfig struct {
	Enabled      bool
	Region       string
	ClusterEpoch string
	Token        bool
	Now          func() time.Time
	RefreshAfter time.Duration
	ProbeTimeout time.Duration
}

// Health owns the bounded, shared integration probe and in-memory rejection.
type Health struct {
	prober       Prober
	enabled      bool
	region       string
	clusterEpoch string
	token        bool
	now          func() time.Time
	refreshAfter time.Duration
	probeTimeout time.Duration

	mu              sync.Mutex
	observed        bool
	lastObserved    time.Time
	reachability    string
	authentication  string
	rejectedAt      *time.Time
	refreshing      bool
	refreshComplete chan struct{}
}

// NewHealth creates the shared integration observation service.
func NewHealth(prober Prober, cfg HealthConfig) *Health {
	now := cfg.Now
	if now == nil {
		now = time.Now
	}
	refreshAfter := cfg.RefreshAfter
	if refreshAfter <= 0 {
		refreshAfter = 15 * time.Second
	}
	probeTimeout := cfg.ProbeTimeout
	if probeTimeout <= 0 {
		probeTimeout = 2 * time.Second
	}
	h := &Health{
		prober:       prober,
		enabled:      cfg.Enabled,
		region:       cfg.Region,
		clusterEpoch: cfg.ClusterEpoch,
		token:        cfg.Token,
		now:          now,
		refreshAfter: refreshAfter,
		probeTimeout: probeTimeout,
		reachability: ReachabilityUnknown,
	}
	switch {
	case !cfg.Enabled:
		h.authentication = AuthenticationNotConfigured
	case cfg.Token:
		h.authentication = AuthenticationUnknown
	default:
		h.authentication = AuthenticationTokenless
	}
	return h
}

// Region returns the configured Nomad region.
func (h *Health) Region() string { return h.region }

// ClusterEpoch returns the operator-selected runtime evidence boundary.
func (h *Health) ClusterEpoch() string { return h.clusterEpoch }

// Snapshot returns the current observation, refreshing it when stale.
func (h *Health) Snapshot(ctx context.Context) Status {
	if !h.enabled {
		return h.disabledStatus()
	}
	for {
		h.mu.Lock()
		if h.observed && h.now().Sub(h.lastObserved) < h.refreshAfter {
			status := h.statusLocked()
			h.mu.Unlock()
			return status
		}
		if !h.refreshing {
			h.refreshing = true
			done := make(chan struct{})
			h.refreshComplete = done
			go h.refresh(done)
		}
		done := h.refreshComplete
		h.mu.Unlock()

		select {
		case <-done:
			h.mu.Lock()
			status := h.statusLocked()
			h.mu.Unlock()
			return status
		case <-ctx.Done():
			h.mu.Lock()
			status := h.statusLocked()
			h.mu.Unlock()
			return status
		}
	}
}

func (h *Health) refresh(done chan struct{}) {
	ctx, cancel := context.WithTimeout(context.Background(), h.probeTimeout)
	var result ProbeResult
	if h.prober != nil {
		result = h.prober.Probe(ctx)
	}
	cancel()

	h.mu.Lock()
	defer h.mu.Unlock()
	now := h.now().UTC()
	h.observed = true
	h.lastObserved = now
	if result.Reachable {
		h.reachability = ReachabilityReachable
	} else {
		h.reachability = ReachabilityUnreachable
	}
	switch {
	case !h.token:
		h.authentication = AuthenticationTokenless
	case result.CredentialRejected:
		if h.rejectedAt == nil {
			rejectedAt := now
			h.rejectedAt = &rejectedAt
		}
		h.authentication = AuthenticationRejected
	case result.CredentialAccepted:
		h.rejectedAt = nil
		h.authentication = AuthenticationVerified
	case h.rejectedAt != nil:
		h.authentication = AuthenticationRejected
	default:
		h.authentication = AuthenticationUnknown
	}
	h.refreshing = false
	close(done)
}

func (h *Health) statusLocked() Status {
	status := Status{
		Configured:     true,
		Region:         h.region,
		Reachability:   h.reachability,
		Authentication: h.authentication,
	}
	if h.observed {
		status.ObservedAt = formatTimestamp(h.lastObserved)
	}
	if h.rejectedAt != nil {
		status.CredentialRejectedAt = formatTimestamp(*h.rejectedAt)
	}
	switch {
	case h.rejectedAt != nil:
		status.Status = StatusAuthenticationFailed
	case !h.observed || h.reachability != ReachabilityReachable:
		status.Status = StatusUnavailable
	case h.token && h.authentication != AuthenticationVerified:
		status.Status = StatusUnavailable
	default:
		status.Status = StatusOnline
	}
	return status
}

func (h *Health) disabledStatus() Status {
	return Status{
		Configured:     false,
		Region:         h.region,
		Status:         StatusDisabled,
		Reachability:   ReachabilityUnknown,
		Authentication: AuthenticationNotConfigured,
	}
}

func formatTimestamp(value time.Time) *string {
	formatted := value.UTC().Format(time.RFC3339Nano)
	return &formatted
}
