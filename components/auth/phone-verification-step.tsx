"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { AlertCircle } from "lucide-react"
import { RecaptchaV2, type RecaptchaV2Handle } from "@/components/auth/recaptcha-v2"
import {
  checkPhoneVerification,
  HustleRequestError,
  resendPhoneVerification,
  type PhoneChallenge,
} from "@/lib/hustle-signup-client"
import { isCaptchaErrorCode, requiresRestartVerification } from "@/lib/hustle-auth-shared"

interface PhoneVerificationStepProps {
  challenge: PhoneChallenge
  recaptchaSiteKey: string
  /** True while the account is being created after a successful code check. */
  finalizing: boolean
  /** Called once the SMS code is approved. The parent then creates the account. */
  onVerified: (challengeId: string) => void
  /** Called when the challenge can no longer be used. Parent returns to the form. */
  onRestart: (message?: string) => void
  /** Called with the refreshed resend countdown after a successful resend. */
  onChallengeUpdated: (challenge: PhoneChallenge) => void
}

function formatCountdown(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${seconds.toString().padStart(2, "0")}`
}

export function PhoneVerificationStep({
  challenge,
  recaptchaSiteKey,
  finalizing,
  onVerified,
  onRestart,
  onChallengeUpdated,
}: PhoneVerificationStepProps) {
  const [code, setCode] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [attemptsRemaining, setAttemptsRemaining] = useState<number | null>(
    challenge.maxCheckAttempts ?? null,
  )
  const [captchaToken, setCaptchaToken] = useState<string | null>(null)
  const [resendAvailableAt, setResendAvailableAt] = useState(
    () => Date.now() + challenge.resendAvailableInSeconds * 1000,
  )
  const [now, setNow] = useState(() => Date.now())
  const captchaRef = useRef<RecaptchaV2Handle>(null)

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  const resendSeconds = Math.max(0, Math.ceil((resendAvailableAt - now) / 1000))
  const expiresAtMs = new Date(challenge.expiresAt).getTime()
  const expired = Number.isFinite(expiresAtMs) && now >= expiresAtMs
  const busyOrFinalizing = busy || finalizing

  const handleVerify = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setInfo(null)

    const trimmed = code.trim()
    if (!/^\d{6}$/.test(trimmed)) {
      setError("Enter the 6-digit code we sent to your phone.")
      return
    }

    setBusy(true)
    try {
      const result = await checkPhoneVerification(challenge.challengeId, trimmed)
      if (!result.verified) {
        setError("Your phone number could not be verified. Try again.")
        return
      }
      onVerified(challenge.challengeId)
    } catch (err) {
      const hustleError = err instanceof HustleRequestError ? err : null
      if (hustleError?.code === "INVALID_CODE") {
        setError(hustleError.message)
        if (typeof hustleError.attemptsRemaining === "number") {
          setAttemptsRemaining(hustleError.attemptsRemaining)
        }
        setCode("")
      } else if (hustleError && requiresRestartVerification(hustleError.code)) {
        onRestart(hustleError.message)
      } else {
        setError(hustleError?.message || "Unable to verify the code. Please try again.")
      }
    } finally {
      setBusy(false)
    }
  }

  const handleResend = async () => {
    setError(null)
    setInfo(null)

    if (!captchaToken) {
      setError("Complete the reCAPTCHA check to get a new code.")
      return
    }

    setBusy(true)
    try {
      const updated = await resendPhoneVerification(challenge.challengeId, captchaToken)
      setResendAvailableAt(Date.now() + updated.resendAvailableInSeconds * 1000)
      setAttemptsRemaining(updated.maxCheckAttempts ?? challenge.maxCheckAttempts ?? null)
      onChallengeUpdated(updated)
      setCode("")
      setInfo("We sent a new code to your phone.")
    } catch (err) {
      const hustleError = err instanceof HustleRequestError ? err : null
      if (hustleError?.code === "ALREADY_VERIFIED") {
        onVerified(challenge.challengeId)
      } else if (hustleError && requiresRestartVerification(hustleError.code)) {
        onRestart(hustleError.message)
      } else if (hustleError?.code === "RESEND_COOLDOWN" && hustleError.retryAfterSeconds) {
        setResendAvailableAt(Date.now() + hustleError.retryAfterSeconds * 1000)
        setError(hustleError.message)
      } else {
        if (hustleError && isCaptchaErrorCode(hustleError.code)) {
          captchaRef.current?.reset()
        }
        setError(hustleError?.message || "Unable to resend the code. Please try again.")
      }
    } finally {
      // Resend tokens are single-use. Clear the widget so the next resend gets a fresh token.
      captchaRef.current?.reset()
      setCaptchaToken(null)
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="text-sm text-gray-200">
          We sent a 6-digit code to <span className="font-semibold text-white">{challenge.phone}</span>.
        </p>
        {challenge.deliveryUncertain && (
          <p className="text-xs text-amber-300">
            Delivery may take longer than usual. If the code does not arrive, request a new one.
          </p>
        )}
      </div>

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {info && (
        <p className="text-sm text-green-300">{info}</p>
      )}

      {expired ? (
        <div className="space-y-3">
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>This code has expired. Start the verification again.</AlertDescription>
          </Alert>
          <Button type="button" className="w-full" onClick={() => onRestart()}>
            Start again
          </Button>
        </div>
      ) : (
        <form onSubmit={handleVerify} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="smsCode" className="text-white">Verification code</Label>
            <Input
              id="smsCode"
              name="smsCode"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="123456"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              disabled={busyOrFinalizing}
              className="bg-gray-700 border-gray-600 text-white placeholder:text-gray-400 tracking-widest"
            />
            {attemptsRemaining !== null && (
              <p className="text-xs text-gray-400">Attempts remaining: {attemptsRemaining}</p>
            )}
          </div>

          <Button type="submit" className="w-full" disabled={busyOrFinalizing}>
            {finalizing ? "Creating account..." : busy ? "Verifying..." : "Verify phone number"}
          </Button>
        </form>
      )}

      {!expired && (
        <div className="space-y-3 border-t border-gray-700 pt-4">
          <p className="text-xs text-gray-400">
            Code expires at {new Date(challenge.expiresAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.
            Resending does not extend this time.
          </p>
          {recaptchaSiteKey && (
            <RecaptchaV2
              ref={captchaRef}
              siteKey={recaptchaSiteKey}
              onTokenChange={setCaptchaToken}
            />
          )}
          <Button
            type="button"
            variant="outline"
            className="w-full"
            onClick={handleResend}
            disabled={busyOrFinalizing || resendSeconds > 0 || !captchaToken}
          >
            {resendSeconds > 0 ? `Resend code in ${formatCountdown(resendSeconds)}` : "Resend code"}
          </Button>
        </div>
      )}

      <button
        type="button"
        className="w-full text-sm text-purple-400 hover:text-purple-300 disabled:opacity-50"
        onClick={() => onRestart()}
        disabled={busyOrFinalizing}
      >
        Change details or phone number
      </button>
    </div>
  )
}
