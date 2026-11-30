import type { Metadata } from "next";
import Link from "next/link";
import { AuthCard } from "@/components/auth-card";
import { Route } from "@/lib/routes";

export const metadata: Metadata = { title: "Page not found" };

// Next.js's built-in 404 page uses inline styles, which the Content-Security-Policy blocks.
export default function NotFound() {
  return (
    <AuthCard title="Page not found" description="There is nothing at this address.">
      <Link href={Route.Home} className="font-semibold text-accent-strong underline underline-offset-4">
        Go to the app
      </Link>
    </AuthCard>
  );
}
