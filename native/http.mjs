/**
 * Shared HTTP helpers for native platform calls: timeouts, exponential backoff
 * on 429/5xx, Retry-After support, and error normalization. No dependencies.
 */

export class ApiError extends Error {
  constructor(message, { status, code, retryable = false } = {}) {
    super(message)
    this.status = status
    this.code = code
    this.retryable = retryable
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function retryDelay(response, attempt) {
  const retryAfter = Number(response?.headers?.get?.('retry-after'))
  if (Number.isFinite(retryAfter) && retryAfter > 0 && retryAfter <= 60) return retryAfter * 1000
  return Math.min(15_000, 1000 * 2 ** attempt)
}

/**
 * fetch with a hard timeout and bounded retries for transient failures
 * (429 and 5xx). Client errors (4xx other than 429) fail immediately.
 */
export async function fetchWithRetry(url, options = {}, { retries = 2, timeoutMs = 15_000, label = 'Request' } = {}) {
  let lastError = null
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    let response = null
    try {
      response = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) })
    } catch (error) {
      lastError = new ApiError(error instanceof Error && error.name === 'TimeoutError' ? `${label} timed out after ${Math.round(timeoutMs / 1000)}s` : `${label} failed: ${error instanceof Error ? error.message : 'network error'}`, { code: 'network', retryable: true })
      if (attempt < retries) await sleep(retryDelay(null, attempt))
      continue
    }
    if (response.ok || (response.status >= 400 && response.status < 500 && response.status !== 429)) return response
    lastError = new ApiError(`${label} was rejected (${response.status})`, { status: response.status, code: 'http', retryable: true })
    if (attempt < retries) await sleep(retryDelay(response, attempt))
  }
  throw lastError ?? new ApiError(`${label} failed`, { code: 'unknown', retryable: false })
}

/** Read a short text body for error reporting without trusting its size. */
export async function errorDetail(response, max = 400) {
  try {
    return (await response.text()).slice(0, max)
  } catch {
    return ''
  }
}
