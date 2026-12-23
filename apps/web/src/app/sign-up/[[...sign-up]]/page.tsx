import { SignUp } from "@clerk/nextjs";
import { CheckCircle2, PlaneLanding, ShieldCheck } from "lucide-react";
import { Suspense } from "react";

export default function SignUpPage() {
  return (
    <main className="mx-auto grid min-h-[calc(100vh-65px)] max-w-5xl items-center gap-8 px-4 py-10 sm:px-6 lg:grid-cols-2 lg:px-8">
      <section className="aero-hero-bg hidden flex-col justify-between rounded-3xl border border-slate-800 p-8 text-white shadow-aero-md lg:flex">
        <div className="space-y-4">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#38BDF8]/15 px-3 py-1 text-xs font-semibold text-[#38BDF8]">
            <PlaneLanding className="h-3.5 w-3.5" aria-hidden="true" />
            Join AeroPool Mumbai (BOM)
          </span>
          <h1 className="font-display text-3xl font-extrabold leading-tight tracking-tight">
            Travel smarter from T1 & T2
          </h1>
          <p className="text-sm leading-relaxed text-slate-300">
            Create an account to onboard as a verified Passenger or registered partner taxi Driver.
            Administrator accounts require authorized provisioning.
          </p>
        </div>
        <ul className="mt-8 space-y-3 text-xs text-slate-200">
          <li className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-[#0D9488]" aria-hidden="true" />
            Exact integer-paise route-segment fare splitting
          </li>
          <li className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#38BDF8]" aria-hidden="true" />
            Private home addresses stay hidden from co-passengers
          </li>
        </ul>
      </section>
      <div className="flex justify-center">
        <Suspense fallback={<p className="text-sm text-muted-foreground">Loading sign-up...</p>}>
          <SignUp />
        </Suspense>
      </div>
    </main>
  );
}
