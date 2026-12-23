import type { AdminDashboardDto } from "@aeropool/shared";
import { AdminOperationsConsole } from "@/components/dashboards/admin-operations-console";
import { Badge } from "@/components/ui/badge";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { fetchProtectedJson, requireServerRole } from "@/lib/server-auth";

export default async function AdminDashboardPage() {
  const { user, token } = await requireServerRole("ADMIN");
  const data = await fetchProtectedJson<AdminDashboardDto>("/admin/dashboard", token);

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Administrator Operations</h1>
          <p className="text-sm text-muted-foreground">
            {user.fullName ?? "Administrator"} • {user.email ?? user.phone ?? user.id}
          </p>
        </div>
        <Badge variant="outline">ADMIN</Badge>
      </div>

      {!data ? (
        <Card>
          <CardHeader>
            <CardTitle>Admin Operations Unavailable</CardTitle>
            <CardDescription>
              Unable to load administrator dashboard data from the API.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <AdminOperationsConsole
          initialPassengerCounts={data.counts.passengers}
          initialDriverCounts={data.counts.drivers}
        />
      )}
    </main>
  );
}
