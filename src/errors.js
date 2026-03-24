export const ERROR_CODES = {
  RATE_LIMITED: "RATE_LIMITED",
  NETWORK_ERROR: "NETWORK_ERROR",
  BAD_REQUEST: "BAD_REQUEST",
  FAUCET_DOWN: "FAUCET_DOWN",
  UNKNOWN: "UNKNOWN"
};

export function createError(code, message) {
  return { code, message };
}

export function mapHttpStatusToErrorCode(status) {
  if (status === 429) return ERROR_CODES.RATE_LIMITED;
  if (status >= 400 && status < 500) return ERROR_CODES.BAD_REQUEST;
  if (status >= 500) return ERROR_CODES.FAUCET_DOWN;
  return ERROR_CODES.UNKNOWN;
}

export function mapExceptionToErrorCode(error) {
  if (error && (error.name === "AbortError" || error.code === "ETIMEDOUT")) {
    return ERROR_CODES.NETWORK_ERROR;
  }
  if (error instanceof TypeError) {
    return ERROR_CODES.NETWORK_ERROR;
  }
  return ERROR_CODES.UNKNOWN;
}
