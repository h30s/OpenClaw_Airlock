import { NextResponse } from "next/server";
import { auth0 } from "@/lib/auth0";

export const dynamic = "force-dynamic";

/**
 * Returns the logged-in user's Auth0 access token for the Airlock API audience.
 * The backend uses this same JWT as `subject_token` for Token Vault access-token exchange.
 */
export async function GET() {
  if (process.env.AUTH0_BYPASS === "true") {
    return NextResponse.json({ accessToken: null as string | null, bypass: true });
  }

  const session = await auth0.getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const audience =
      process.env.AUTH0_AIRLOCK_AUDIENCE?.trim() ||
      process.env.AUTH0_AUDIENCE?.trim() ||
      undefined;
    const { token } = await auth0.getAccessToken(audience ? { audience } : {});
    return NextResponse.json({ accessToken: token });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Token error" },
      { status: 401 }
    );
  }
}
