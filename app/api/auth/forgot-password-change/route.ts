import { NextResponse } from "next/server"
import { validatePasswordPolicy } from "@/lib/hustle-auth-shared"
import { pickHustleErrorFields, postHustleJson } from "@/lib/hustle-server"

/**
 * Sets a new password from the 40-character hex token in the reset email (guide 12.2).
 * Hustle revokes previous sessions after a successful reset.
 */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null)
    const code = String(body?.code ?? "").trim()
    const password = String(body?.password ?? "")
    const confirmPassword = String(body?.confirmPassword ?? "")

    if (!code) {
      return NextResponse.json({ success: false, message: "Reset link is invalid or incomplete." }, { status: 400 })
    }

    const policyError = validatePasswordPolicy(password)
    if (policyError) {
      return NextResponse.json({ success: false, message: policyError, code: "SIGNUP_VALIDATION_FAILED" }, { status: 400 })
    }

    if (password !== confirmPassword) {
      return NextResponse.json({ success: false, message: "Passwords do not match" }, { status: 400 })
    }

    const result = await postHustleJson("/accounts/forgot-password-change", {
      code,
      password,
      confirmPassword,
    })

    if (!result) {
      return NextResponse.json({
        success: false,
        message: "External API configuration missing. Please configure FOREX_URL environment variable.",
      }, { status: 500 })
    }

    if (!result.ok) {
      return NextResponse.json({
        success: false,
        message: result.body?.message || "Unable to reset password. Request a new reset link.",
        ...pickHustleErrorFields(result),
      }, { status: result.httpStatus >= 400 ? result.httpStatus : 400 })
    }

    return NextResponse.json({
      success: true,
      message: result.body?.message || "Your password has been reset. Please sign in with your new password.",
    })
  } catch (error: any) {
    console.error("[AUTH/FORGOT-PASSWORD-CHANGE] Error:", error)
    if (error.message?.includes("fetch")) {
      return NextResponse.json({
        success: false,
        message: "Unable to connect to password reset service. Please try again later.",
      }, { status: 503 })
    }
    return NextResponse.json({ success: false, message: "Internal server error" }, { status: 500 })
  }
}
