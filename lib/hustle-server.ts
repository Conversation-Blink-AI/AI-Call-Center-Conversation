/**
 * Server-side helpers for calling the Hustle Accounts API from Next.js route handlers.
 * The base URL is the API base including "/api" for the environment in use
 * (for example https://api.dev.hustleapp.co/api). Paths are relative to it.
 */

export function getHustleApiBaseUrl(): string | null {
  const raw = process.env.FOREX_URL || process.env.EXTERNAL_API_URL
  if (!raw) return null
  const trimmed = raw.trim().replace(/\/+$/, "")
  // FOREX_URL is the server origin; the guide's "/api" prefix is added here.
  return trimmed.endsWith("/api") ? trimmed : `${trimmed}/api`
}

export interface HustleJsonResult {
  httpStatus: number
  ok: boolean
  body: Record<string, any> | null
  /** Retry-After header in seconds, when present. */
  retryAfterHeaderSeconds: number | null
}

export async function postHustleJson(
  path: string,
  payload: unknown,
  extraHeaders: Record<string, string> = {},
): Promise<HustleJsonResult | null> {
  const base = getHustleApiBaseUrl()
  if (!base) return null

  const response = await fetch(`${base}${path.startsWith("/") ? path : `/${path}`}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...extraHeaders },
    body: JSON.stringify(payload),
    cache: "no-store",
  })

  const text = await response.text()
  let body: Record<string, any> | null = null
  try {
    const parsed = JSON.parse(text)
    body = parsed && typeof parsed === "object" ? parsed : null
  } catch {
    body = null
  }

  const retryHeader = response.headers.get("Retry-After")
  const retryParsed = retryHeader ? Number(retryHeader) : NaN

  return {
    httpStatus: response.status,
    ok: response.ok && body?.status === "success",
    body,
    retryAfterHeaderSeconds: Number.isFinite(retryParsed) ? retryParsed : null,
  }
}

/** Pulls the guide's error fields (section 6.3) out of a Hustle error body. */
export function pickHustleErrorFields(result: HustleJsonResult) {
  const body = result.body ?? {}
  const retryAfterSeconds =
    typeof body.retryAfterSeconds === "number"
      ? body.retryAfterSeconds
      : result.retryAfterHeaderSeconds
  return {
    code: typeof body.code === "string" ? body.code : undefined,
    retryAfterSeconds: retryAfterSeconds ?? undefined,
    attemptsRemaining:
      typeof body.attemptsRemaining === "number" ? body.attemptsRemaining : undefined,
  }
}
