import crypto from "node:crypto";
import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import type { AppEnv } from "../../config/env.js";
import { AppError } from "../../shared/errors/app-error.js";

export interface VerifiedPhoneIdentity {
  firebaseUid: string;
  phone: string;
  isMock: boolean;
}

export interface IdentityTokenVerifier {
  readonly mode: "mock" | "live";
  verifyPhoneIdToken(idToken: string): Promise<VerifiedPhoneIdentity>;
}

interface MockOtpChallenge {
  phone: string;
  expiresAt: number;
}

const MOCK_DEV_OTP = "123456";
const MOCK_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MOCK_TOKEN_TTL_MS = 15 * 60 * 1000;

/**
 * Explicit development/test phone OTP verifier used ONLY when AUTH_PROVIDER_MODE=mock.
 * Never marks identities as verified for onboarding and never pretends SMS delivery occurred.
 */
export class MockPhoneTokenVerifier implements IdentityTokenVerifier {
  public readonly mode = "mock" as const;
  private readonly signingKey: Buffer;
  private readonly challenges = new Map<string, MockOtpChallenge>();

  constructor(signingSecret?: string) {
    this.signingKey = crypto
      .createHash("sha256")
      .update(signingSecret || crypto.randomBytes(32))
      .digest();
  }

  public createOtpChallenge(phone: string): {
    challengeId: string;
    expiresInSeconds: number;
    devOtpHint: string;
  } {
    const challengeId = crypto.randomUUID();
    this.challenges.set(challengeId, {
      phone,
      expiresAt: Date.now() + MOCK_CHALLENGE_TTL_MS,
    });

    return {
      challengeId,
      expiresInSeconds: MOCK_CHALLENGE_TTL_MS / 1000,
      devOtpHint: MOCK_DEV_OTP,
    };
  }

  public verifyOtpChallenge(phone: string, otp: string, challengeId: string): string {
    const challenge = this.challenges.get(challengeId);
    if (!challenge || challenge.phone !== phone) {
      throw new AppError("Invalid mock OTP challenge.", 401, "INVALID_OTP");
    }

    if (challenge.expiresAt <= Date.now()) {
      this.challenges.delete(challengeId);
      throw new AppError("Mock OTP challenge expired. Request a new code.", 401, "OTP_EXPIRED");
    }

    if (otp !== MOCK_DEV_OTP) {
      throw new AppError("Invalid verification OTP code.", 401, "INVALID_OTP");
    }

    this.challenges.delete(challengeId);

    const payload = Buffer.from(
      JSON.stringify({
        phone,
        uid: `mock:${phone}`,
        exp: Date.now() + MOCK_TOKEN_TTL_MS,
      }),
    ).toString("base64url");

    const sig = crypto
      .createHmac("sha256", this.signingKey)
      .update(payload)
      .digest("base64url");

    return `mock.${payload}.${sig}`;
  }

  public async verifyPhoneIdToken(idToken: string): Promise<VerifiedPhoneIdentity> {
    const parts = idToken.split(".");
    if (parts.length !== 3 || parts[0] !== "mock") {
      throw new AppError("Invalid mock Firebase ID token.", 401, "INVALID_AUTH_TOKEN");
    }

    const [, payloadB64, signature] = parts;
    if (!payloadB64 || !signature) {
      throw new AppError("Malformed mock Firebase ID token.", 401, "INVALID_AUTH_TOKEN");
    }

    const expectedSig = crypto
      .createHmac("sha256", this.signingKey)
      .update(payloadB64)
      .digest("base64url");

    const sigBuf = Buffer.from(signature);
    const expectedBuf = Buffer.from(expectedSig);
    if (
      sigBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(sigBuf, expectedBuf)
    ) {
      throw new AppError("Mock Firebase ID token signature mismatch.", 401, "INVALID_AUTH_TOKEN");
    }

    let parsed: { phone?: string; uid?: string; exp?: number };
    try {
      parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8")) as {
        phone?: string;
        uid?: string;
        exp?: number;
      };
    } catch {
      throw new AppError("Malformed mock Firebase token payload.", 401, "INVALID_AUTH_TOKEN");
    }

    if (!parsed.exp || parsed.exp <= Date.now()) {
      throw new AppError("Mock Firebase ID token expired.", 401, "AUTH_TOKEN_EXPIRED");
    }

    if (!parsed.phone || !parsed.uid) {
      throw new AppError("Phone identity missing in token.", 401, "INVALID_AUTH_TOKEN");
    }

    return {
      firebaseUid: parsed.uid,
      phone: parsed.phone,
      isMock: true,
    };
  }
}

/**
 * Production Firebase Admin ID token verifier for Firebase Phone OTP authentication.
 */
export class FirebasePhoneTokenVerifier implements IdentityTokenVerifier {
  public readonly mode = "live" as const;
  private readonly firebaseApp: App;

  constructor(env: AppEnv) {
    const projectId = env.FIREBASE_PROJECT_ID;
    const clientEmail = env.FIREBASE_CLIENT_EMAIL;
    const privateKey = env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n");

    if (!projectId || !clientEmail || !privateKey) {
      throw new Error("Firebase Admin credentials are missing for live auth verification.");
    }

    const appName = `aeropool-auth-${projectId}`;
    const existing = getApps().find((app) => app.name === appName);
    this.firebaseApp =
      existing ??
      initializeApp(
        {
          credential: cert({
            projectId,
            clientEmail,
            privateKey,
          }),
        },
        appName,
      );
  }

  public async verifyPhoneIdToken(idToken: string): Promise<VerifiedPhoneIdentity> {
    try {
      const decoded = await getAuth(this.firebaseApp).verifyIdToken(idToken, true);
      if (!decoded.phone_number) {
        throw new AppError(
          "Authenticated Firebase token does not contain a verified phone number.",
          401,
          "INVALID_AUTH_TOKEN",
        );
      }

      return {
        firebaseUid: decoded.uid,
        phone: decoded.phone_number,
        isMock: false,
      };
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      throw new AppError("Invalid or expired Firebase ID token.", 401, "INVALID_AUTH_TOKEN");
    }
  }
}

export function createIdentityTokenVerifier(env: AppEnv): IdentityTokenVerifier {
  if (env.AUTH_PROVIDER_MODE === "live") {
    return new FirebasePhoneTokenVerifier(env);
  }
  return new MockPhoneTokenVerifier();
}
