"use client"

import type React from "react"

import { useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useAuth, type SignupData } from "@/contexts/auth-context"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { AlertCircle } from "lucide-react"
import { RecaptchaV2, type RecaptchaV2Handle } from "@/components/auth/recaptcha-v2"
import { PhoneVerificationStep } from "@/components/auth/phone-verification-step"
import {
  HUSTLE_PHONE_COUNTRIES,
  findHustleCountry,
  isCaptchaErrorCode,
  requiresRestartVerification,
  validateEmailField,
  validateNameField,
  validatePasswordPolicy,
  validatePhoneNumberField,
} from "@/lib/hustle-auth-shared"
import {
  HustleRequestError,
  startPhoneVerification,
  type PhoneChallenge,
} from "@/lib/hustle-signup-client"

type SignupStep = "details" | "verify"

interface SignupFormState {
  firstName: string
  lastName: string
  email: string
  phoneCountry: string
  phoneNumber: string
  password: string
  confirmPassword: string
  acceptedTerms: boolean
}

const INITIAL_FORM: SignupFormState = {
  firstName: "",
  lastName: "",
  email: "",
  phoneCountry: "IN",
  phoneNumber: "",
  password: "",
  confirmPassword: "",
  acceptedTerms: false,
}

const inputClass = (hasError: boolean) =>
  `bg-gray-700 border-gray-600 text-white placeholder:text-gray-400 ${hasError ? "border-red-500" : ""}`

export default function SignupPage() {
  const [step, setStep] = useState<SignupStep>("details")
  const [form, setForm] = useState<SignupFormState>(INITIAL_FORM)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [captchaToken, setCaptchaToken] = useState<string | null>(null)
  const [challenge, setChallenge] = useState<PhoneChallenge | null>(null)
  const [previousChallengeId, setPreviousChallengeId] = useState<string | undefined>(undefined)
  const [sendingCode, setSendingCode] = useState(false)
  const [creatingAccount, setCreatingAccount] = useState(false)
  const captchaRef = useRef<RecaptchaV2Handle>(null)
  const { signup } = useAuth()

  const recaptchaSiteKey = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY?.trim() || ""
  const termsUrl = "/terms"
  const privacyUrl = "/privacy"
  const selectedCountry = useMemo(() => findHustleCountry(form.phoneCountry), [form.phoneCountry])

  const validateDetails = (): Record<string, string> => {
    const next: Record<string, string> = {}
    const firstNameError = validateNameField(form.firstName, "First name")
    const lastNameError = validateNameField(form.lastName, "Last name")
    const emailError = validateEmailField(form.email)
    const phoneError = validatePhoneNumberField(form.phoneNumber)
    const passwordError = validatePasswordPolicy(form.password)

    if (firstNameError) next.firstName = firstNameError
    if (lastNameError) next.lastName = lastNameError
    if (emailError) next.email = emailError
    if (!selectedCountry) next.phoneCountry = "Select a country"
    if (phoneError) next.phoneNumber = phoneError
    if (passwordError) next.password = passwordError
    if (form.password !== form.confirmPassword) next.confirmPassword = "Passwords do not match"
    if (!form.acceptedTerms) next.acceptedTerms = "You must accept the Terms of Service and Privacy Policy"
    return next
  }

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value } = e.target
    setForm((prev) => ({ ...prev, [name]: value }))
    if (errors[name]) {
      setErrors((prev) => {
        const next = { ...prev }
        delete next[name]
        return next
      })
    }
  }

  const resetCaptcha = () => {
    captchaRef.current?.reset()
    setCaptchaToken(null)
  }

  const goBackToDetails = (message?: string) => {
    // Keep the form values and send previousChallengeId when verification restarts (guide 8.2).
    setPreviousChallengeId(challenge?.challengeId ?? previousChallengeId)
    setChallenge(null)
    setStep("details")
    setFormError(message ?? null)
    resetCaptcha()
  }

  const handleSendCode = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormError(null)

    const nextErrors = validateDetails()
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return

    if (!recaptchaSiteKey) {
      setFormError("Signup is not configured yet: the reCAPTCHA site key is missing.")
      return
    }
    if (!captchaToken) {
      setFormError("Complete the reCAPTCHA check to receive a verification code.")
      return
    }

    setSendingCode(true)
    try {
      const started = await startPhoneVerification(
        {
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          email: form.email.trim(),
          phoneCountry: form.phoneCountry,
          phoneNumber: form.phoneNumber.trim(),
          password: form.password,
          confirmPassword: form.confirmPassword,
          acceptedTerms: true,
        },
        captchaToken,
        previousChallengeId,
      )
      setChallenge(started)
      setStep("verify")
    } catch (err) {
      const hustleError = err instanceof HustleRequestError ? err : null
      setFormError(hustleError?.message || "Unable to send the verification code. Please try again.")
      if (!hustleError || isCaptchaErrorCode(hustleError.code)) {
        resetCaptcha()
      }
    } finally {
      setSendingCode(false)
    }
  }

  const handlePhoneVerified = async (challengeId: string) => {
    setCreatingAccount(true)
    setFormError(null)
    try {
      const payload: SignupData = {
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        email: form.email.trim(),
        phoneCountry: form.phoneCountry,
        phoneNumber: form.phoneNumber.trim(),
        password: form.password,
        confirmPassword: form.confirmPassword,
        acceptedTerms: true,
        phoneVerificationId: challengeId,
      }
      const result = await signup(payload)

      if (result.success) {
        // The auth context redirects to the verification-pending page.
        return
      }

      if (requiresRestartVerification(result.code)) {
        goBackToDetails(result.message)
      } else {
        setFormError(result.message)
      }
    } finally {
      setCreatingAccount(false)
    }
  }

  const termsLabel = (
    <>
      I agree to the{" "}
      <Link href={termsUrl} target="_blank" className="text-purple-400 hover:text-purple-300 underline">
        Terms of Service
      </Link>{" "}
      and{" "}
      <Link href={privacyUrl} target="_blank" className="text-purple-400 hover:text-purple-300 underline">
        Privacy Policy
      </Link>
    </>
  )

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-12" style={{ backgroundColor: "#000023" }}>
      <Card className="w-full max-w-md bg-gray-800 border-gray-600">
        <CardHeader className="space-y-1">
          <CardTitle className="text-2xl font-bold text-white">
            {step === "details" ? "Create an account" : "Verify your mobile number"}
          </CardTitle>
          <CardDescription className="text-gray-300">
            {step === "details"
              ? "Enter your information to create your account"
              : "Enter the code we sent by SMS to finish creating your account"}
          </CardDescription>
        </CardHeader>

        <CardContent>
          {formError && (
            <Alert variant="destructive" className="mb-4">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}

          {step === "details" && (
            <form onSubmit={handleSendCode} className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="firstName" className="text-white">First Name</Label>
                  <Input
                    id="firstName"
                    name="firstName"
                    placeholder="Asha"
                    value={form.firstName}
                    onChange={handleChange}
                    autoComplete="given-name"
                    className={inputClass(!!errors.firstName)}
                  />
                  {errors.firstName && <p className="text-sm text-red-400">{errors.firstName}</p>}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="lastName" className="text-white">Last Name</Label>
                  <Input
                    id="lastName"
                    name="lastName"
                    placeholder="Rao"
                    value={form.lastName}
                    onChange={handleChange}
                    autoComplete="family-name"
                    className={inputClass(!!errors.lastName)}
                  />
                  {errors.lastName && <p className="text-sm text-red-400">{errors.lastName}</p>}
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="email" className="text-white">Email</Label>
                <Input
                  id="email"
                  name="email"
                  type="email"
                  placeholder="john@example.com"
                  value={form.email}
                  onChange={handleChange}
                  autoComplete="email"
                  className={inputClass(!!errors.email)}
                />
                {errors.email && <p className="text-sm text-red-400">{errors.email}</p>}
              </div>

              <div className="space-y-2">
                <Label htmlFor="phoneNumber" className="text-white">Mobile Number</Label>
                <div className="flex gap-2">
                  <select
                    id="phoneCountry"
                    name="phoneCountry"
                    value={form.phoneCountry}
                    onChange={handleChange}
                    aria-label="Country"
                    className="h-10 rounded-md border border-gray-600 bg-gray-700 px-2 text-sm text-white w-44 shrink-0"
                  >
                    {HUSTLE_PHONE_COUNTRIES.map((country) => (
                      <option key={country.code} value={country.code}>
                        {country.name} (+{country.dialCode})
                      </option>
                    ))}
                  </select>
                  <Input
                    id="phoneNumber"
                    name="phoneNumber"
                    inputMode="tel"
                    autoComplete="tel-national"
                    placeholder="9876543210"
                    value={form.phoneNumber}
                    onChange={handleChange}
                    className={inputClass(!!errors.phoneNumber)}
                  />
                </div>
                {errors.phoneCountry && <p className="text-sm text-red-400">{errors.phoneCountry}</p>}
                {errors.phoneNumber && <p className="text-sm text-red-400">{errors.phoneNumber}</p>}
                <p className="text-xs text-gray-400">We will text a verification code to this number.</p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="password" className="text-white">Password</Label>
                <Input
                  id="password"
                  name="password"
                  type="password"
                  value={form.password}
                  onChange={handleChange}
                  autoComplete="new-password"
                  className={inputClass(!!errors.password)}
                />
                {errors.password && <p className="text-sm text-red-400">{errors.password}</p>}
                <p className="text-xs text-gray-400">
                  8–128 characters with uppercase, lowercase, a number, and a special character.
                </p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="confirmPassword" className="text-white">Confirm Password</Label>
                <Input
                  id="confirmPassword"
                  name="confirmPassword"
                  type="password"
                  value={form.confirmPassword}
                  onChange={handleChange}
                  autoComplete="new-password"
                  className={inputClass(!!errors.confirmPassword)}
                />
                {errors.confirmPassword && <p className="text-sm text-red-400">{errors.confirmPassword}</p>}
              </div>

              <div className="space-y-2">
                <div className="flex items-start gap-2">
                  <Checkbox
                    id="acceptedTerms"
                    checked={form.acceptedTerms}
                    onCheckedChange={(checked) => {
                      setForm((prev) => ({ ...prev, acceptedTerms: checked === true }))
                      if (errors.acceptedTerms) {
                        setErrors((prev) => {
                          const next = { ...prev }
                          delete next.acceptedTerms
                          return next
                        })
                      }
                    }}
                    className="mt-0.5"
                  />
                  <Label htmlFor="acceptedTerms" className="text-sm font-normal text-gray-200">
                    {termsLabel}
                  </Label>
                </div>
                {errors.acceptedTerms && <p className="text-sm text-red-400">{errors.acceptedTerms}</p>}
              </div>

              <div className="space-y-2">
                {recaptchaSiteKey ? (
                  <RecaptchaV2
                    ref={captchaRef}
                    siteKey={recaptchaSiteKey}
                    onTokenChange={setCaptchaToken}
                  />
                ) : (
                  <p className="text-sm text-amber-300">
                    Signup is unavailable until the reCAPTCHA site key is configured.
                  </p>
                )}
              </div>

              <Button
                type="submit"
                className="w-full"
                disabled={sendingCode || !recaptchaSiteKey || !captchaToken}
              >
                {sendingCode ? "Sending code..." : "Continue"}
              </Button>
            </form>
          )}

          {step === "verify" && challenge && (
            <PhoneVerificationStep
              challenge={challenge}
              recaptchaSiteKey={recaptchaSiteKey}
              finalizing={creatingAccount}
              onVerified={handlePhoneVerified}
              onRestart={(message) => goBackToDetails(message)}
              onChallengeUpdated={(updated) =>
                setChallenge((prev) =>
                  prev
                    ? {
                        ...prev,
                        challengeId: updated.challengeId || prev.challengeId,
                        resendAvailableInSeconds: updated.resendAvailableInSeconds,
                        maxCheckAttempts: updated.maxCheckAttempts ?? prev.maxCheckAttempts,
                        // Resend does not extend the original expiry, so keep prev.expiresAt.
                      }
                    : prev,
                )
              }
            />
          )}
        </CardContent>

        <CardFooter className="flex flex-col space-y-4">
          <div className="text-sm text-center text-gray-400">
            Already have an account?{" "}
            <Link href="/login" className="text-purple-400 hover:text-purple-300">
              Sign in
            </Link>
          </div>
          <p className="text-xs text-center text-gray-500">
            This site is protected by reCAPTCHA and the Google{" "}
            <a href="https://policies.google.com/privacy" target="_blank" rel="noreferrer" className="underline">Privacy Policy</a>{" "}
            and{" "}
            <a href="https://policies.google.com/terms" target="_blank" rel="noreferrer" className="underline">Terms of Service</a>{" "}
            apply.
          </p>
        </CardFooter>
      </Card>
    </div>
  )
}
