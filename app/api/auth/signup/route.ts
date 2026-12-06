
import { NextResponse } from "next/server"
import { Client } from "pg"
import { getSSLConfig } from "@/lib/db-client"
import { normalizeEmail } from "@/lib/utils"
import { encryptString, hashEmail, hashPhoneNumber, phoneLast4 } from "@/lib/encryption"
import {
  HUSTLE_PLATFORM,
  buildE164Phone,
  findHustleCountry,
  validateEmailField,
  validateNameField,
  validatePasswordPolicy,
  validatePhoneNumberField,
} from "@/lib/hustle-auth-shared"
import { pickHustleErrorFields, postHustleJson } from "@/lib/hustle-server"

function failure(message: string, status: number, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ success: false, message, ...extra }, { status })
}

/**
 * Creates the account in Hustle after SMS verification.
 * Only whitelisted fields are forwarded, so server-managed fields such as role or
 * status cannot be set from the browser (guide section 7.1).
 */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== "object") {
      return failure("Invalid request body", 400)
    }

    const firstName = String(body.firstName ?? "").trim()
    const lastName = String(body.lastName ?? "").trim()
    const email = String(body.email ?? "")
    const phoneCountry = String(body.phoneCountry ?? "").trim().toUpperCase()
    const phoneNumber = String(body.phoneNumber ?? "").trim()
    const password = String(body.password ?? "")
    const confirmPassword = String(body.confirmPassword ?? "")
    const phoneVerificationId = String(body.phoneVerificationId ?? "").trim()

    if (body.acceptedTerms !== true) {
      return failure("You must accept the Terms of Service and Privacy Policy.", 400, {
        code: "SIGNUP_VALIDATION_FAILED",
      })
    }

    if (!phoneVerificationId) {
      return failure("Verify your mobile number before creating your account.", 400, {
        code: "PHONE_VERIFICATION_REQUIRED",
      })
    }

    const validationError =
      validateNameField(firstName, "First name") ||
      validateNameField(lastName, "Last name") ||
      validateEmailField(email) ||
      validatePhoneNumberField(phoneNumber) ||
      validatePasswordPolicy(password) ||
      (password !== confirmPassword ? "Passwords do not match" : null) ||
      (findHustleCountry(phoneCountry) ? null : "Select a supported country")

    if (validationError) {
      return failure(validationError, 400, { code: "SIGNUP_VALIDATION_FAILED" })
    }

    const normalizedEmail = normalizeEmail(email)
    const normalizedPhone = buildE164Phone(phoneCountry, phoneNumber) || ""
    const emailEnc = encryptString(normalizedEmail)
    const emailHash = hashEmail(normalizedEmail)
    const phoneEnc = normalizedPhone ? encryptString(normalizedPhone) : null
    const phoneHash = normalizedPhone ? hashPhoneNumber(normalizedPhone) : null
    const phoneLast = normalizedPhone ? phoneLast4(normalizedPhone) : null

    console.log("[AUTH/SIGNUP] Creating Hustle account for:", normalizedEmail)

    // Call Hustle FIRST. Nothing is stored locally unless Hustle accepts the account.
    const externalResult = await postHustleJson("/accounts/signup", {
      firstName,
      lastName,
      email: normalizedEmail,
      phoneCountry,
      phoneNumber: phoneNumber.replace(/\D/g, ""),
      password,
      confirmPassword,
      acceptedTerms: true,
      platform: HUSTLE_PLATFORM,
      phoneVerificationId,
    })

    if (!externalResult) {
      console.error("[AUTH/SIGNUP] External API URL not configured")
      return failure(
        "External API configuration missing. Please configure FOREX_URL environment variable.",
        500,
      )
    }

    if (!externalResult.ok) {
      console.error("[AUTH/SIGNUP] Hustle signup failed:", externalResult.httpStatus, externalResult.body)
      return failure(
        externalResult.body?.message || "Signup failed. Please try again.",
        externalResult.httpStatus >= 400 ? externalResult.httpStatus : 400,
        pickHustleErrorFields(externalResult),
      )
    }

    const externalData = externalResult.body?.data ?? {}

    const client = new Client({
      connectionString: process.env.DATABASE_URL,
      ssl: getSSLConfig(),
    })

    try {
      await client.connect()

      // Check if user already exists in local database AFTER external API success (case-insensitive lookup)
      const existingUser = await client.query(
        "SELECT * FROM users WHERE email_hash = $1 OR LOWER(email) = LOWER($2)",
        [emailHash, normalizedEmail],
      )

      if (existingUser.rows.length > 0) {
        console.log("[AUTH/SIGNUP] User already exists locally but Hustle signup succeeded - updating existing record")

        const updateResult = await client.query(
          `UPDATE users SET
           first_name = $1,
           last_name = $2,
           company = $3,
           phone_number = $4,
           phone_number_enc = $5,
           phone_number_hash = $6,
           phone_number_last4 = $7,
           external_id = $8,
           external_token = $9,
           is_verified = $10,
           platform = $11,
           password_hash = $12,
           updated_at = NOW()
           WHERE email_hash = $13 OR email = $14
           RETURNING *`,
          [
            firstName,
            lastName,
            "",
            normalizedPhone || "",
            phoneEnc,
            phoneHash,
            phoneLast,
            externalData._id || externalData.id || null,
            externalData.token || null,
            false,
            "AI Call",
            password,
            emailHash,
            normalizedEmail,
          ],
        )

        const localUser = updateResult.rows[0]

        try {
          await client.query(
            `INSERT INTO wallets (user_id, balance_cents, updated_at)
             VALUES ($1, $2, NOW())
             ON CONFLICT (user_id) DO NOTHING`,
            [localUser.id, 0],
          )
        } catch (walletError) {
          console.error("[AUTH/SIGNUP] Failed to ensure wallet for existing user:", walletError)
        }

        return NextResponse.json({
          success: true,
          message: externalResult.body?.message || "Check your email to verify your account.",
          user: {
            id: localUser.id,
            email: localUser.email,
            firstName: localUser.first_name,
            lastName: localUser.last_name,
            company: localUser.company,
            phoneNumber: localUser.phone_number,
            isVerified: false,
          },
          requiresVerification: true,
        })
      }

      const insertResult = await client.query(
        `INSERT INTO users (
          email,
          email_enc,
          email_hash,
          first_name,
          last_name,
          company,
          phone_number,
          phone_number_enc,
          phone_number_hash,
          phone_number_last4,
          role,
          external_id,
          external_token,
          is_verified,
          platform,
          password_hash
        )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
         RETURNING *`,
        [
          normalizedEmail,
          emailEnc,
          emailHash,
          firstName,
          lastName,
          "",
          normalizedPhone || "",
          phoneEnc,
          phoneHash,
          phoneLast,
          "user",
          externalData._id || externalData.id || null,
          externalData.token || null,
          false, // Email verification is still required before login
          "AI Call",
          password,
        ],
      )

      const localUser = insertResult.rows[0]
      console.log("[AUTH/SIGNUP] Local user record created:", localUser.id)

      try {
        await client.query(
          `INSERT INTO wallets (user_id, balance_cents, updated_at)
           VALUES ($1, $2, NOW())
           ON CONFLICT (user_id) DO NOTHING`,
          [localUser.id, 0],
        )
      } catch (walletError) {
        // Don't fail signup if wallet creation has an issue; it can be recovered later
        console.error("[AUTH/SIGNUP] Failed to create wallet for new user:", walletError)
      }

      // No session token is returned by Hustle at signup. Email verification comes next.
      return NextResponse.json({
        success: true,
        message: externalResult.body?.message || "Check your email to verify your account.",
        user: {
          id: localUser.id,
          email: localUser.email,
          firstName: localUser.first_name,
          lastName: localUser.last_name,
          company: localUser.company,
          phoneNumber: localUser.phone_number,
          isVerified: false,
        },
        requiresVerification: true,
      }, { status: externalResult.httpStatus === 201 ? 201 : 200 })
    } catch (dbError: any) {
      console.error("[AUTH/SIGNUP] Database error after successful Hustle signup:", dbError)

      // Hustle already created the account, so the user is told to continue with email verification.
      return NextResponse.json({
        success: true,
        message: "Account created. Check your email to verify your account. Local sync will be completed on next login.",
        requiresVerification: true,
        warning: "Local database sync failed but signup was successful",
      })
    } finally {
      await client.end().catch(() => {})
    }
  } catch (error: any) {
    console.error("[AUTH/SIGNUP] Error:", error)

    if (error.message?.includes("fetch")) {
      return failure("Unable to connect to signup service. Please try again later.", 503)
    }

    return failure("Internal server error", 500)
  }
}
