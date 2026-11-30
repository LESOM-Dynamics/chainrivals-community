import Link from "next/link";
import { confirmSubscription } from "@/lib/server/briefs/mail";

export const dynamic = "force-dynamic";

export default async function BriefsConfirmPage({
  searchParams,
}: {
  searchParams?: Promise<{ token?: string }>;
}) {
  const params = (await searchParams) || {};
  const token = params.token?.trim();
  let message = "Missing confirmation token.";
  let ok = false;
  if (token) {
    const result = await confirmSubscription(token);
    if (result.ok === true) {
      ok = true;
      message = "Your subscription to ChainRivals Signal is confirmed.";
    } else {
      message = result.error;
    }
  }

  return (
    <div className="px-[var(--page-gutter)] py-16">
      <div className="mx-auto max-w-lg text-center">
        <h1 className="font-display text-2xl font-semibold">
          {ok ? "Subscription confirmed" : "Confirmation"}
        </h1>
        <p className="mt-3 text-sm text-muted-foreground">{message}</p>
        <Link href="/briefs" className="mt-8 inline-block text-sm font-semibold text-primary hover:underline">
          Back to Signal
        </Link>
      </div>
    </div>
  );
}
