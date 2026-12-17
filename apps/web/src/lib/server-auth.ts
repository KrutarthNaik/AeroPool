import type { AccountRole, AuthUserDto, SessionResponseDto } from "@aeropool/shared";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { webEnv } from "./env";
import { resolveRoleAccess } from "./route-guard";

export async function getServerSession(): Promise<{
  user: AuthUserDto | null;
  statusCode: number;
  errorCode?: string;
  cookieHeader: string | null;
}> {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(webEnv.sessionCookieName);

  if (!sessionCookie?.value) {
    return { user: null, statusCode: 401, errorCode: "AUTH_REQUIRED", cookieHeader: null };
  }

  const cookieHeader = `${webEnv.sessionCookieName}=${encodeURIComponent(sessionCookie.value)}`;

  try {
    const response = await fetch(`${webEnv.apiInternalUrl}/auth/me`, {
      method: "GET",
      headers: { Cookie: cookieHeader },
      cache: "no-store",
    });

    const data = (await response.json().catch(() => null)) as
      | (SessionResponseDto & { error?: { code?: string } })
      | null;

    if (!response.ok || !data?.user) {
      return {
        user: null,
        statusCode: response.status,
        errorCode: data?.error?.code,
        cookieHeader: null,
      };
    }

    return {
      user: data.user,
      statusCode: 200,
      cookieHeader,
    };
  } catch {
    return { user: null, statusCode: 503, errorCode: "API_UNAVAILABLE", cookieHeader: null };
  }
}

export async function fetchProtectedJson<T>(path: string, cookieHeader: string): Promise<T | null> {
  try {
    const response = await fetch(`${webEnv.apiInternalUrl}${path}`, {
      method: "GET",
      headers: { Cookie: cookieHeader },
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
  cookieHeader: string;
}> {
  const cookieStore = await cookies();
  const hasCookie = Boolean(cookieStore.get(webEnv.sessionCookieName)?.value);

  if (!hasCookie) {
    redirect("/login?reason=auth_required");
  }

  const session = await getServerSession();
  const decision = resolveRoleAccess({
    hasSessionCookie: hasCookie,
    meStatusCode: session.statusCode,
    meErrorCode: session.errorCode,
    userRole: session.user?.role,
    requiredRole,
  });

  if (!decision.allow) {
    redirect(decision.redirectTo);
  }

  return {
    user: session.user!,
    cookieHeader: session.cookieHeader!,
  };
}
