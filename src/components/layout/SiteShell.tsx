"use client";

import { useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { ToastProvider } from "@/contexts/ToastContext";
import { AuthProvider } from "@/contexts/AuthContext";
import { TourProvider, useTour } from "@/contexts/TourContext";
import { HelpDialog } from "@/components/HelpDialog";
import { AuthDialog } from "@/components/auth/AuthDialog";
import { ProductTour } from "@/components/tour/ProductTour";
import { Footer } from "@/components/layout/Footer";
import { AppSidebar } from "@/components/layout/AppSidebar";
import { TopBar } from "@/components/layout/TopBar";
import { CommandPalette, useCommandPalette } from "@/components/layout/CommandPalette";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { EditorialChrome } from "@/components/briefs/EditorialChrome";

function isPublicBriefsPath(pathname: string | null): boolean {
  if (!pathname) return false;
  if (!pathname.startsWith("/briefs")) return false;
  if (pathname.startsWith("/briefs/studio")) return false;
  return true;
}

function ShellChrome({ children }: { children: ReactNode }) {
  const [helpOpen, setHelp] = useState(false);
  const { open: commandOpen, setOpen: setCommandOpen } = useCommandPalette();
  const { startTour, active: tourActive } = useTour();

  const launchTour = () => {
    setHelp(false);
    setCommandOpen(false);
    window.setTimeout(() => startTour(), 280);
  };

  return (
    <>
      <div className="flex min-h-dvh w-full min-w-0 bg-background text-foreground">
        <AppSidebar />
        <SidebarInset className="flex min-h-dvh min-w-0 flex-1 flex-col overflow-x-hidden">
          <TopBar onOpenCommand={() => setCommandOpen(true)} />
          <main role="main" className="min-w-0 flex-1">
            {children}
          </main>
          <Footer onHelp={() => setHelp(true)} />
        </SidebarInset>
      </div>

      <CommandPalette
        open={commandOpen}
        onOpenChange={setCommandOpen}
        onHelp={() => setHelp(true)}
        onStartTour={launchTour}
      />
      {!tourActive && (
        <HelpDialog
          open={helpOpen}
          onOpenChange={setHelp}
          onStartTour={launchTour}
        />
      )}
      <ProductTour />
    </>
  );
}

function PathAwareChrome({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (isPublicBriefsPath(pathname)) {
    return <EditorialChrome>{children}</EditorialChrome>;
  }
  return (
    <SidebarProvider defaultOpen>
      <TourProvider>
        <ShellChrome>{children}</ShellChrome>
      </TourProvider>
    </SidebarProvider>
  );
}

export function SiteShell({ children }: { children: ReactNode }) {
  return (
    <AuthProvider>
      <ToastProvider>
        <PathAwareChrome>{children}</PathAwareChrome>
      </ToastProvider>
      <AuthDialog />
    </AuthProvider>
  );
}
