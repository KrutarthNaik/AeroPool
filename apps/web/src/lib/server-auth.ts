import type { AccountRole, AuthUserDto, SessionResponseDto } from "@aeropool/shared";
import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import { webEnv } from "./env";
import { resolveRoleAccess } from "./route-guard";

export async function getServerSession(): Promise<{
  isSignedIn: boolean;
  needsRegistration: boolean;
  user: AuthUserDto | null;
  statusCode: number;
  errorCode?: string;
  token: string | null;
}> {
  const { userId, getToken } = await auth();
  if (!userId) {
    return {
      isSignedIn: false,
      needsRegistration: false,
      user: null,
      statusCode: 401,
      errorCode: "AUTH_REQUIRED",
      token: null,
    };
  }

  const token = await getToken();
  if (!token) {
    return {
      isSignedIn: false,
      needsRegistration: false,
      user: null,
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
        user: null,
        statusCode: response.status,
        errorCode: data?.error?.code,
        token: null,
      };
    }

    return {
      isSignedIn: true,
      needsRegistration: Boolean(data.needsRegistration),
      user: data.user ?? null,
      statusCode: 200,
      token,
    };
  } catch {
    return {
      isSignedIn: true,
      needsRegistration: false,
      user: null,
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
