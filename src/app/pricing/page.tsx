"use client";

import dynamic from "next/dynamic";
import { NavRouteFallback } from "@/components/layout/NavRouteFallback";

const Pricing = dynamic(() => import("@/views/Pricing"), { loading: () => <NavRouteFallback /> });

export default function PricingPage() {
  return <Pricing />;
}
