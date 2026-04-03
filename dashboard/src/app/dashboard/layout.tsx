import { redirect } from "next/navigation";
import { auth0 } from "@/lib/auth0";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (process.env.AUTH0_BYPASS !== "true") {
    const session = await auth0.getSession();
    if (!session) redirect("/auth/login");
  }
  return <>{children}</>;
}
