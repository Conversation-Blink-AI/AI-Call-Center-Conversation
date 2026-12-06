/**
 * Browser-side client for Hustle SMS verification (guide sections 5.2, 8.2 – 8.4).
 * These calls go directly to Hustle from the browser, not through this app's server,
 * so Hustle's IP-based rate limits apply per user. Requires CORS allowlisting for this origin.
 */
import { HUSTLE_PLATFORM } from "@/lib/hustle-auth-shared"

const DEFAULT_HUSTLE_API_BASE = "https://api.hustleapp.co/api"

function getBrowserHustleApiBase(): string {
  const configured = process.env.NEXT_PUBLIC_HUSTLE_API_BASE_URL?.trim()
  return (configured || DEFAULT_HUSTLE_API_BASE).replace(/\/+$/, "")
}

export interface PhoneChallenge {
  challengeId: string
  phone: string
  expiresAt: string
  resendAvailableInSeconds: number
  maxCheckAttempts: number
  deliveryUncertain: boolean
}

export interface PhoneVerificationApprovalResult {
  verified: boolean
  approvalExpiresAt: string | null
}

export class HustleRequestError extends Error {
  code?: string
  status: number
  retryAfterSeconds?: number
  attemptsRemaining?: number

  constructor(message: string, details: {
    status: number
    code?: string
    retryAfterSeconds?: number
    attemptsRemaining?: number
  }) {
    super(message)
    this.name = "HustleRequestError"
    this.status = details.status
    this.code = details.code
    this.retryAfterSeconds = details.retryAfterSeconds
    this.attemptsRemaining = details.attemptsRemaining
  }
}

async function postToHustle(path: string, body: Record<string, unknown>) {
  let response: Response
  try {
    response = await fetch(`${getBrowserHustleApiBase()}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // No credentials: Hustle is cross-origin and the flow does not use its cookies.
      body: JSON.stringify(body),
    })
  } catch {
    throw new HustleRequestError(
      "Unable to reach the verification service. Check your connection and try again.",
      { status: 0 },
    )
  }

  let json: any = null
  try {
    json = await response.json()
  } catch {
    json = null
  }

  // Always check the status field, including when HTTP status is 200 (guide section 6.4).
  if (!response.ok || json?.status !== "success") {
    const headerRetry = Number(response.headers.get("Retry-After"))
    throw new HustleRequestError(
      json?.message || "Verification request failed. Please try again.",
      {
        status: response.status,
        code: typeof json?.code === "string" ? json.code : undefined,
        retryAfterSeconds:
          typeof json?.retryAfterSeconds === "number"
            ? json.retryAfterSeconds
            : Number.isFinite(headerRetry) && headerRetry > 0
              ? headerRetry
              : undefined,
        attemptsRemaining:
          typeof json?.attemptsRemaining === "number" ? json.attemptsRemaining : undefined,
      },
    )
  }

  return json
}

export interface SignupFormForVerification {
  firstName: string
  lastName: string
  email: string
  phoneCountry: string
  phoneNumber: string
  password: string
  confirmPassword: string
  acceptedTerms: true
}

/** Step 1: send the SMS code. Pass previousChallengeId when restarting verification. */
export async function startPhoneVerification(
  form: SignupFormForVerification,
  recaptchaToken: string,
  previousChallengeId?: string,
): Promise<PhoneChallenge> {
  const json = await postToHustle("/accounts/signup/phone/start", {
    ...form,
    platform: HUSTLE_PLATFORM,
    recaptchaToken,
    ...(previousChallengeId ? { previousChallengeId } : {}),
  })
  return json.data as PhoneChallenge
}

/** Resend the SMS code. Each resend needs a fresh reCAPTCHA token. */
export async function resendPhoneVerification(
  challengeId: string,
  recaptchaToken: string,
): Promise<PhoneChallenge> {
  const json = await postToHustle("/accounts/signup/phone/resend", {
    challengeId,
    recaptchaToken,
  })
  return json.data as PhoneChallenge
}

/** Step 2: verify the 6-digit code. */
export async function checkPhoneVerification(
  challengeId: string,
  code: string,
): Promise<PhoneVerificationApprovalResult> {
  const json = await postToHustle("/accounts/signup/phone/check", { challengeId, code })
  return {
    verified: json.data?.verified === true,
    approvalExpiresAt: json.data?.approvalExpiresAt ?? null,
  }
}
