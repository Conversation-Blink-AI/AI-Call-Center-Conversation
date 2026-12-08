/**
 * Shared, framework-agnostic helpers for the Hustle authentication integration.
 * Safe to import from both client components and server route handlers.
 * See the "Hustle Auth - Tool Implementation Guide".
 */

/** Platform value assigned to AI Call Center by Hustle (guide section 3). */
export const HUSTLE_PLATFORM = "AI Call"

export const PASSWORD_MIN_LENGTH = 8
export const PASSWORD_MAX_LENGTH = 128
export const PASSWORD_REQUIREMENTS_MESSAGE =
  "Password must be 8–128 characters and include an uppercase letter, a lowercase letter, a number, and a special character."

export const NAME_MIN_LENGTH = 2
export const NAME_MAX_LENGTH = 50
export const EMAIL_MAX_LENGTH = 254

/** Returns an error message, or null when the password meets the Hustle policy. */
export function validatePasswordPolicy(password: string): string | null {
  if (
    typeof password !== "string" ||
    password.length < PASSWORD_MIN_LENGTH ||
    password.length > PASSWORD_MAX_LENGTH
  ) {
    return PASSWORD_REQUIREMENTS_MESSAGE
  }
  if (
    !/[a-z]/.test(password) ||
    !/[A-Z]/.test(password) ||
    !/[0-9]/.test(password) ||
    !/[^A-Za-z0-9]/.test(password)
  ) {
    return PASSWORD_REQUIREMENTS_MESSAGE
  }
  return null
}

/** Letters only, 2–50 characters (guide section 7). */
export function validateNameField(value: string, label: string): string | null {
  const trimmed = (value || "").trim()
  if (!trimmed) return `${label} is required`
  if (trimmed.length < NAME_MIN_LENGTH || trimmed.length > NAME_MAX_LENGTH) {
    return `${label} must be ${NAME_MIN_LENGTH}–${NAME_MAX_LENGTH} characters`
  }
  if (!/^\p{L}+$/u.test(trimmed)) {
    return `${label} can contain letters only`
  }
  return null
}

export function validateEmailField(value: string): string | null {
  const trimmed = (value || "").trim()
  if (!trimmed) return "Email is required"
  if (trimmed.length > EMAIL_MAX_LENGTH) return "Email must be 254 characters or fewer"
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return "Email is invalid"
  return null
}

/**
 * Phone numbers are sent as the national number plus an ISO country code.
 * Do not include the dialing code (guide section 7).
 */
export function validatePhoneNumberField(value: string): string | null {
  const trimmed = (value || "").trim()
  if (!trimmed) return "Mobile number is required"
  if (trimmed.startsWith("+")) {
    return "Enter the number without the country code. Select the country above instead."
  }
  const digits = trimmed.replace(/\D/g, "")
  if (digits.length < 6 || digits.length > 15) {
    return "Enter a valid mobile number"
  }
  return null
}

export interface HustleCountry {
  /** ISO 3166-1 alpha-2 code sent to Hustle as phoneCountry. */
  code: string
  name: string
  /** International dialing code without "+". Used only to build the local E.164 copy. */
  dialCode: string
}

export const HUSTLE_PHONE_COUNTRIES: HustleCountry[] = [
  { code: "IN", name: "India", dialCode: "91" },
  { code: "US", name: "United States", dialCode: "1" },
  { code: "CA", name: "Canada", dialCode: "1" },
  { code: "GB", name: "United Kingdom", dialCode: "44" },
  { code: "AU", name: "Australia", dialCode: "61" },
  { code: "NZ", name: "New Zealand", dialCode: "64" },
  { code: "IE", name: "Ireland", dialCode: "353" },
  { code: "DE", name: "Germany", dialCode: "49" },
  { code: "FR", name: "France", dialCode: "33" },
  { code: "ES", name: "Spain", dialCode: "34" },
  { code: "IT", name: "Italy", dialCode: "39" },
  { code: "NL", name: "Netherlands", dialCode: "31" },
  { code: "BE", name: "Belgium", dialCode: "32" },
  { code: "CH", name: "Switzerland", dialCode: "41" },
  { code: "SE", name: "Sweden", dialCode: "46" },
  { code: "PT", name: "Portugal", dialCode: "351" },
  { code: "TR", name: "Turkey", dialCode: "90" },
  { code: "RU", name: "Russia", dialCode: "7" },
  { code: "AE", name: "United Arab Emirates", dialCode: "971" },
  { code: "SA", name: "Saudi Arabia", dialCode: "966" },
  { code: "QA", name: "Qatar", dialCode: "974" },
  { code: "KW", name: "Kuwait", dialCode: "965" },
  { code: "OM", name: "Oman", dialCode: "968" },
  { code: "BH", name: "Bahrain", dialCode: "973" },
  { code: "IL", name: "Israel", dialCode: "972" },
  { code: "EG", name: "Egypt", dialCode: "20" },
  { code: "ZA", name: "South Africa", dialCode: "27" },
  { code: "NG", name: "Nigeria", dialCode: "234" },
  { code: "KE", name: "Kenya", dialCode: "254" },
  { code: "GH", name: "Ghana", dialCode: "233" },
  { code: "PK", name: "Pakistan", dialCode: "92" },
  { code: "BD", name: "Bangladesh", dialCode: "880" },
  { code: "LK", name: "Sri Lanka", dialCode: "94" },
  { code: "NP", name: "Nepal", dialCode: "977" },
  { code: "SG", name: "Singapore", dialCode: "65" },
  { code: "MY", name: "Malaysia", dialCode: "60" },
  { code: "ID", name: "Indonesia", dialCode: "62" },
  { code: "PH", name: "Philippines", dialCode: "63" },
  { code: "TH", name: "Thailand", dialCode: "66" },
  { code: "VN", name: "Vietnam", dialCode: "84" },
  { code: "HK", name: "Hong Kong", dialCode: "852" },
  { code: "JP", name: "Japan", dialCode: "81" },
  { code: "KR", name: "South Korea", dialCode: "82" },
  { code: "CN", name: "China", dialCode: "86" },
  { code: "BR", name: "Brazil", dialCode: "55" },
  { code: "MX", name: "Mexico", dialCode: "52" },
  { code: "AR", name: "Argentina", dialCode: "54" },
  { code: "CO", name: "Colombia", dialCode: "57" },
]

export function findHustleCountry(code: string): HustleCountry | undefined {
  const upper = (code || "").trim().toUpperCase()
  return HUSTLE_PHONE_COUNTRIES.find((country) => country.code === upper)
}

/** Builds the E.164 copy stored locally, e.g. IN + 9876543210 -> +919876543210. */
export function buildE164Phone(countryCode: string, nationalNumber: string): string | null {
  const country = findHustleCountry(countryCode)
  if (!country) return null
  const digits = (nationalNumber || "").replace(/\D/g, "").replace(/^0+/, "")
  if (!digits) return null
  return `+${country.dialCode}${digits}`
}

/** Error codes that mean the current phone challenge is unusable and must be restarted. */
const RESTART_VERIFICATION_CODES = new Set([
  "CODE_ATTEMPTS_EXCEEDED",
  "CODE_EXPIRED",
  "PHONE_VERIFICATION_EXPIRED",
  "PHONE_VERIFICATION_MISMATCH",
])

export function requiresRestartVerification(code: string | null | undefined): boolean {
  return !!code && RESTART_VERIFICATION_CODES.has(code)
}

/** Error codes that mean the reCAPTCHA token must be regenerated before retrying. */
const CAPTCHA_CODES = new Set([
  "CAPTCHA_REQUIRED",
  "CAPTCHA_INVALID",
  "CAPTCHA_EXPIRED",
])

export function isCaptchaErrorCode(code: string | null | undefined): boolean {
  return !!code && CAPTCHA_CODES.has(code)
}
