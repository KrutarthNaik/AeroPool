import type { AccountRole, AuthUserDto, RelinkCandidateDto, SessionResponseDto } from "@aeropool/shared";
import { redirect } from "next/navigation";
import { webEnv } from "./env";
import { resolveRoleAccess } from "./route-guard";
import { createSupabaseServerClient } from "./supabase/server";

export interface ServerSessionState {
  isSignedIn: boolean;
  needsRegistration: boolean;
  needsAccountRelink: boolean;
  relinkCandidate: RelinkCandidateDto | null;
  user: AuthUserDto | null;
  authEmail: string | null;
  authFullName: string | null;
  statusCode: number;
  errorCode?: string;
  token: string | null;
}

export async function getServerSession(): Promise<ServerSessionState> {
  if (!webEnv.supabaseUrl || !webEnv.supabasePublishableKey) {
    return {
      isSignedIn: false,
      needsRegistration: false,
      needsAccountRelink: false,
      relinkCandidate: null,
      user: null,
      authEmail: null,
      authFullName: null,
      statusCode: 503,
      errorCode: "SUPABASE_NOT_CONFIGURED",
      token: null,
    };
  }

  const supabase = await createSupabaseServerClient();
  // Always validate authenticity server-side via getUser() before trusting session tokens.
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData?.user) {
    return {
      isSignedIn: false,
      needsRegistration: false,
      needsAccountRelink: false,
      relinkCandidate: null,
      user: null,
      authEmail: null,
      authFullName: null,
      statusCode: 401,
      errorCode: "AUTH_REQUIRED",
      token: null,
    };
  }

  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token ?? null;
  const authEmail = userData.user.email ?? null;
  const meta = (userData.user.user_metadata ?? {}) as Record<string, unknown>;
  const authFullName =
    (typeof meta.full_name === "string" && meta.full_name.trim()) ||
    (typeof meta.name === "string" && meta.name.trim()) ||
    null;

  if (!token) {
    return {
      isSignedIn: false,
      needsRegistration: false,
      needsAccountRelink: false,
      relinkCandidate: null,
      user: null,
      authEmail,
      authFullName,
      statusCode: 401,
      errorCode: "AUTH_REQUIRED",
      token: null,
    };
  }

  try {
    const response = await fetch(`${webEnv.apiInternalUrl}/auth/me`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });

    const data = (await response.json().catch(() => null)) as
      | (SessionResponseDto & { error?: { code?: string } })
      | null;

    if (!response.ok || !data) {
      return {
        isSignedIn: true,
        needsRegistration: false,
        needsAccountRelink: false,
        relinkCandidate: null,
        user: null,
        authEmail,
        authFullName,
        statusCode: response.status,
        errorCode: data?.error?.code,
        token: null,
      };
    }

    return {
      isSignedIn: true,
      needsRegistration: Boolean(data.needsRegistration),
      needsAccountRelink: Boolean(data.needsAccountRelink),
      relinkCandidate: data.relinkCandidate ?? null,
      user: data.user ?? null,
      authEmail: data.email ?? authEmail,
      authFullName: data.fullName ?? authFullName,
      statusCode: 200,
      token,
    };
  } catch {
    return {
      isSignedIn: true,
      needsRegistration: false,
      needsAccountRelink: false,
      relinkCandidate: null,
      user: null,
      authEmail,
      authFullName,
      statusCode: 503,
      errorCode: "API_UNAVAILABLE",
      token: null,
    };
  }
}

export async function fetchProtectedJson<T>(path: string, token: string): Promise<T | null> {
  try {
    const response = await fetch(`${webEnv.apiInternalUrl}${path}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

export async function requireServerRole(requiredRole: AccountRole): Promise<{
  user: AuthUserDto;
  token: string;
}> {
  const session = await getServerSession();
  const decision = resolveRoleAccess({
    isSignedIn: session.isSignedIn,
    meStatusCode: session.statusCode,
    meErrorCode: session.errorCode,
    needsRegistration: session.needsRegistration,
    needsAccountRelink: session.needsAccountRelink,
    userRole: session.user?.role,
    requiredRole,
  });

  if (!decision.allow) {
    redirect(decision.redirectTo);
  }

  return {
    user: session.user!,
    token: session.token!,
  };
}
