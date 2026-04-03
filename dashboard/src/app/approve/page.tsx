import ApproveClient from "./ApproveClient";

export const dynamic = "force-dynamic";

export default function ApprovePage({
  searchParams,
}: {
  searchParams: { intentId?: string; stepped_up?: string };
}) {
  return (
    <ApproveClient
      intentId={searchParams.intentId}
      steppedUp={searchParams.stepped_up === "true"}
    />
  );
}

