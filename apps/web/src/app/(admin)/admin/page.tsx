import type { AdminDashboardDto } from "@aeropool/shared";
import { AdminQueue } from "@/components/dashboards/admin-queue";
import { AdminReconciliationPanel } from "@/components/dashboards/admin-reconciliation-panel";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { fetchProtectedJson, requireServerRole } from "@/lib/server-auth";

export default async function AdminDashboardPage() {
  const { user, token } = await requireServerRole("ADMIN");
  const data = await fetchProtectedJson<AdminDashboardDto>(
    "/admin/dashboard",
    token,
  );

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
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
            <CardTitle>Admin Queue Unavailable</CardTitle>
            <CardDescription>
              Unable to load administrator dashboard data from the API.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Passenger Verification Queue</CardTitle>
              </CardHeader>
              <CardContent className="flex gap-4 text-xs text-muted-foreground">
                <span>Pending: {data.counts.passengers.PENDING}</span>
                <span>Verified: {data.counts.passengers.VERIFIED}</span>
                <span>Rejected: {data.counts.passengers.REJECTED}</span>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Driver Document Queue</CardTitle>
              </CardHeader>
              <CardContent className="flex gap-4 text-xs text-muted-foreground">
                <span>Pending: {data.counts.drivers.PENDING}</span>
                <span>Verified: {data.counts.drivers.VERIFIED}</span>
                <span>Rejected: {data.counts.drivers.REJECTED}</span>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Passenger Identity Submissions</CardTitle>
              <CardDescription>
                Mock identities are blocked from receiving VERIFIED status.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <AdminQueue kind="passenger" items={data.passengers} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Driver Document Submissions</CardTitle>
              <CardDescription>
                Review driving license, RC, and commercial permit submissions.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <AdminQueue kind="driver" items={data.drivers} />
            </CardContent>
          </Card>

          <AdminReconciliationPanel />
        </div>
      )}
    </main>
  );
}
