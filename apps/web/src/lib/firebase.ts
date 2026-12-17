"use client";

import { getApps, initializeApp, type FirebaseApp } from "firebase/app";
import {
  getAuth,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  type ConfirmationResult,
} from "firebase/auth";
import { apiFetch } from "./api-client";
import { webEnv } from "./env";

export interface OtpChallengeHandle {
  mode: "mock" | "live";
  phone: string;
  challengeId?: string;
  devOtpHint?: string;
  confirmationResult?: ConfirmationResult;
}

function getFirebaseClientApp(): FirebaseApp {
  const existing = getApps()[0];
  if (existing) return existing;

  if (!webEnv.firebase.apiKey || !webEnv.firebase.projectId) {
    throw new Error(
      "Live Firebase authentication is enabled but NEXT_PUBLIC_FIREBASE_* keys are missing.",
    );
  }

  return initializeApp(webEnv.firebase);
}

export async function sendPhoneOtp(
  phone: string,
  recaptchaContainerId: string,
): Promise<OtpChallengeHandle> {
  if (webEnv.appMode === "mock") {
    const res = await apiFetch<{
      challengeId: string;
      devOtpHint: string;
    }>("/auth/mock/request-otp", {
      method: "POST",
      body: JSON.stringify({ phone }),
    });

    return {
      mode: "mock",
      phone,
      challengeId: res.challengeId,
      devOtpHint: res.devOtpHint,
    };
  }

  const app = getFirebaseClientApp();
  const auth = getAuth(app);
  const verifier = new RecaptchaVerifier(auth, recaptchaContainerId, {
    size: "invisible",
  });
  const confirmationResult = await signInWithPhoneNumber(auth, phone, verifier);

  return {
    mode: "live",
    phone,
    confirmationResult,
  };
}

export async function verifyPhoneOtp(
  handle: OtpChallengeHandle,
  otp: string,
): Promise<string> {
  if (handle.mode === "mock") {
    const res = await apiFetch<{ idToken: string }>("/auth/mock/verify-otp", {
      method: "POST",
      body: JSON.stringify({
        phone: handle.phone,
        otp,
        challengeId: handle.challengeId,
      }),
    });
    return res.idToken;
  }

  if (!handle.confirmationResult) {
    throw new Error("Missing Firebase confirmation state. Please resend OTP.");
  }

  const credential = await handle.confirmationResult.confirm(otp);
  return credential.user.getIdToken();
}
