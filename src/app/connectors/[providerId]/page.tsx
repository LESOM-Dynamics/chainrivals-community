"use client";

import { Suspense, useEffect } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { LazyConnectors } from "@/lib/lazy-views";
import { NavRouteFallback } from "@/components/layout/NavRouteFallback";

function RedirectWithProvider() {
  const params = useParams<{ providerId: string }>();
  const search = useSearchParams();
  const router = useRouter();

  useEffect(() => {
    const providerId = params.providerId;
    if (!providerId) return;
    const qs = new URLSearchParams(search.toString());
    qs.set("provider", providerId);
    router.replace(`/connectors?${qs.toString()}`);
  }, [params.providerId, router, search]);

  return <LazyConnectors />;
}

export default function ConnectorDetailPage() {
  return (
    <Suspense fallback={<NavRouteFallback />}>
      <RedirectWithProvider />
    </Suspense>
  );
}
