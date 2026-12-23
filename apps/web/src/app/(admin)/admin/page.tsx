import type { AdminDashboardDto } from "@aeropool/shared";
import { AdminOperationsConsole } from "@/components/dashboards/admin-operations-console";
import { PageHeroHeader, StateBanner } from "@/components/ui/aero-primitives";
import { Badge } from "@/components/ui/badge";
import { fetchProtectedJson, requireServerRole } from "@/lib/server-auth";

export const dynamic = "force-dynamic";

export default async function AdminDashboardPage() {
  const { user, token } = await requireServerRole("ADMIN");
  const data = await fetchProtectedJson<AdminDashboardDto>("/admin/dashboard", token);

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
      <PageHeroHeader
        eyebrow="Administrator Operations"
        title="AeroPool Control Center"
        subtitle={`${user.fullName ?? "Administrator"} • ${user.email ?? user.phone ?? user.id}`}
        badges={
          <>
            <Badge variant="sky">ADMIN</Badge>
            <Badge variant="teal">Live DB Analytics</Badge>
          </>
        }
      />

      {!data ? (
        <StateBanner
          kind="error"
          title="Admin Operations Unavailable"
          message="Unable to load administrator dashboard data from the API. Ensure the backend server is running and refresh."
        />
      ) : (
        <AdminOperationsConsole
          initialPassengerCounts={data.counts.passengers}
          initialDriverCounts={data.counts.drivers}
        />
      )}
    </main>
  );
}
