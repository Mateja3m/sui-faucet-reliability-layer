const PROBE_ADDRESS = `0x${"0".repeat(64)}`;

export function createSuiFaucetProvider({ supportsAmount = false } = {}) {
  function getPathCandidates(network) {
    if (network === "devnet") return ["/v2/gas", "/gas"];
    return ["/gas", "/v2/gas"];
  }

  function buildBody({ address, amount }) {
    const payload = {
      FixedAmountRequest: {
        recipient: address
      }
    };

    // Advisory-only amount support for faucets that may accept extended payloads.
    if (supportsAmount && Number.isFinite(amount) && amount > 0) {
      payload.FixedAmountRequest.amount = amount;
    }

    return payload;
  }

  function buildRequest({ endpoint, network, address, amount, path }) {
    const candidates = getPathCandidates(network);
    const selectedPath = path || candidates[0];

    return {
      url: `${endpoint}${selectedPath}`,
      options: {
        method: "POST",
        headers: {
          "content-type": "application/json"
        },
        body: JSON.stringify(buildBody({ address, amount }))
      },
      pathCandidates: candidates
    };
  }

  function buildProbeRequest({ endpoint, network, path }) {
    return buildRequest({ endpoint, network, address: PROBE_ADDRESS, path });
  }

  async function parseResponse(response) {
    const contentType = response.headers.get("content-type") || "";
    let payload = null;

    if (contentType.includes("application/json")) {
      payload = await response.json().catch(() => null);
    } else {
      const text = await response.text().catch(() => "");
      payload = text ? { message: text } : null;
    }

    return {
      ok: response.ok,
      status: response.status,
      data: payload
    };
  }

  return {
    name: "sui-http-json",
    capabilities: {
      supportsAmount
    },
    getPathCandidates,
    buildRequest,
    buildProbeRequest,
    parseResponse
  };
}

export const defaultProvider = createSuiFaucetProvider({ supportsAmount: false });
