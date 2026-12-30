package nomad

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"

	"github.com/hashicorp/nomad/api"
)

// ClientOptions configures the single reusable Nomad client.
type ClientOptions struct {
	Address      string
	Region       string
	Token        string
	ClusterEpoch string

	// httpClient is injectable only from this package's tests. Production
	// always builds a certificate-verifying client below.
	httpClient *http.Client
}

// Client hides the Nomad Go API client and its diagnostics behind one boundary.
type Client struct {
	api          *api.Client
	http         *http.Client
	address      string
	region       string
	clusterEpoch string
	token        bool
}

// NewClient creates the one client used by server-side Nomad calls.
func NewClient(opts ClientOptions) (*Client, error) {
	if opts.Address == "" {
		return nil, errors.New("Nomad address is required")
	}
	if opts.Token != "" && !strings.HasPrefix(opts.Address, "https://") {
		return nil, errors.New("Nomad token authentication requires HTTPS")
	}
	httpClient := opts.httpClient
	if httpClient == nil {
		transport := http.DefaultTransport.(*http.Transport).Clone()
		transport.TLSClientConfig = &tls.Config{MinVersion: tls.VersionTLS12}
		httpClient = &http.Client{
			Transport: transport,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		}
	}
	// Pass an explicit config so Nomad environment variables and implicit
	// credential or TLS fallbacks cannot affect the client.
	apiClient, err := api.NewClient(&api.Config{
		Address:    opts.Address,
		Region:     opts.Region,
		SecretID:   opts.Token,
		HttpClient: httpClient,
	})
	if err != nil {
		return nil, errors.New("cannot initialize Nomad client")
	}
	return &Client{
		api:          apiClient,
		http:         httpClient,
		address:      strings.TrimRight(opts.Address, "/"),
		region:       opts.Region,
		clusterEpoch: opts.ClusterEpoch,
		token:        opts.Token != "",
	}, nil
}

// Close releases idle connections held by the configured client.
func (c *Client) Close() {
	if c != nil && c.api != nil {
		c.api.Close()
	}
}

// Region returns the configured Nomad region.
func (c *Client) Region() string { return c.region }

// ClusterEpoch returns the operator-selected evidence boundary.
func (c *Client) ClusterEpoch() string { return c.clusterEpoch }

// ProbeResult is the sanitized outcome of one integration probe.
type ProbeResult struct {
	Reachable          bool
	CredentialAccepted bool
	CredentialRejected bool
}

// Prober supplies one sanitized integration observation.
type Prober interface {
	Probe(context.Context) ProbeResult
}

// Probe checks the configured regional leader and, in token mode, whether the
// configured identity is accepted by Nomad's self-token endpoint.
func (c *Client) Probe(ctx context.Context) ProbeResult {
	if c == nil {
		return ProbeResult{}
	}
	leader, err := c.regionLeader(ctx)
	if err != nil || leader == "" {
		return ProbeResult{}
	}
	result := ProbeResult{Reachable: true}
	if !c.token {
		return result
	}
	token, _, err := c.api.ACLTokens().Self((&api.QueryOptions{}).WithContext(ctx))
	if err == nil && token != nil {
		result.CredentialAccepted = true
		return result
	}
	var response interface{ StatusCode() int }
	if errors.As(err, &response) && (response.StatusCode() == http.StatusUnauthorized || response.StatusCode() == http.StatusForbidden) {
		result.CredentialRejected = true
	}
	return result
}

func (c *Client) regionLeader(ctx context.Context) (string, error) {
	endpoint := c.address + "/v1/status/leader?region=" + url.QueryEscape(c.region)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Accept", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		return "", errors.New("unexpected Nomad status")
	}
	var leader string
	if err := json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&leader); err != nil {
		return "", errors.New("invalid Nomad status")
	}
	if leader == "" {
		return "", nil
	}
	return leader, nil
}
