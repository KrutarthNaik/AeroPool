import { SignUp } from "@clerk/nextjs";
import { Suspense } from "react";

export default function SignUpPage() {
  return (
    <main className="mx-auto flex min-h-[calc(100vh-57px)] max-w-5xl items-center justify-center px-4 py-10">
      <Suspense fallback={<p className="text-sm text-muted-foreground">Loading sign-up...</p>}>
        <SignUp />
      </Suspense>
    </main>
  );
}
