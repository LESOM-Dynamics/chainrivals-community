import Link from "next/link";
import { unsubscribeByToken } from "@/lib/server/briefs/mail";

export const dynamic = "force-dynamic";

export default async function BriefsUnsubscribePage({
  searchParams,
}: {
  searchParams?: Promise<{ token?: string }>;
}) {
  const params = (await searchParams) || {};
  const token = params.token?.trim();
  let message = "Missing unsubscribe token.";
  let ok = false;
  if (token) {
    const result = await unsubscribeByToken(token);
    if (result.ok === true) {
      ok = true;
      message = "You have been unsubscribed from ChainRivals Signal.";
    } else {
      message = result.error;
    }
  }

  return (
    <div className="px-[var(--page-gutter)] py-16">
      <div className="mx-auto max-w-lg text-center">
        <h1 className="font-display text-2xl font-semibold">
          {ok ? "Unsubscribed" : "Unsubscribe"}
        </h1>
        <p className="mt-3 text-sm text-muted-foreground">{message}</p>
        <Link href="/briefs" className="mt-8 inline-block text-sm font-semibold text-primary hover:underline">
          Back to Signal
        </Link>
      </div>
    </div>
  );
}
