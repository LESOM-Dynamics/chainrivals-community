"use client";

import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider } from "wagmi";
import { RainbowKitProvider, midnightTheme, lightTheme } from "@rainbow-me/rainbowkit";
import { ThemeProvider } from "next-themes";
import "@rainbow-me/rainbowkit/styles.css";
import { wagmiConfig } from "@/wallet/config";

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());

  return (
    <ThemeProvider attribute="class" defaultTheme="dark" storageKey="chainrivals-theme">
      <WagmiProvider config={wagmiConfig}>
        <QueryClientProvider client={queryClient}>
          <RainbowKitProvider
            theme={{
              lightMode: lightTheme({
                accentColor: "#0891b2",
                accentColorForeground: "white",
                borderRadius: "medium",
                overlayBlur: "small",
              }),
              darkMode: midnightTheme({
                accentColor: "#22d3ee",
                accentColorForeground: "#0a0c10",
                borderRadius: "medium",
                overlayBlur: "small",
              }),
            }}
          >
            {children}
          </RainbowKitProvider>
        </QueryClientProvider>
      </WagmiProvider>
    </ThemeProvider>
  );
}
