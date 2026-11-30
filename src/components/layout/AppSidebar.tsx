"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Logo } from "@/components/Logo";
import { NavIcon } from "@/components/NavIcon";
import { SidebarAccountPanel } from "@/components/layout/SidebarAccountPanel";
import { ModuleSwitcher, useActiveModule } from "@/components/layout/ModuleSwitcher";
import {
  NAV_GROUPS,
  getNavItemById,
  navItemIsActive,
} from "@/lib/constants";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarSeparator,
  useSidebar,
} from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";

function NavLinkItem({
  itemId,
  onNavigate,
}: {
  itemId: string;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const item = getNavItemById(itemId);
  if (!item) return null;
  const active = navItemIsActive(pathname, item.path);

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        asChild
        isActive={active}
        tooltip={item.label}
        className={cn(
          "min-h-11 md:min-h-8",
          active && "bg-primary/10 text-primary ring-1 ring-primary/20 data-[active=true]:bg-primary/10 data-[active=true]:text-primary",
        )}
      >
        <Link
          href={item.path}
          prefetch
          aria-current={active ? "page" : undefined}
          onClick={onNavigate}
          data-tour={`nav-${item.id}`}
        >
          <NavIcon iconId={item.iconId} size={16} className="shrink-0" />
          <span>{item.label}</span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export function AppSidebar() {
  const { isMobile, setOpenMobile, state } = useSidebar();
  const activeModule = useActiveModule();
  const closeMobile = () => {
    if (isMobile) setOpenMobile(false);
  };
  const showWordmark = isMobile || state === "expanded";
  const collapsed = state === "collapsed" && !isMobile;

  const mainGroups = NAV_GROUPS.filter((g) => {
    if (g.footer) return false;
    if (g.module) return g.module === activeModule;
    return true;
  });
  const footerGroups = NAV_GROUPS.filter((g) => g.footer);

  return (
    <Sidebar collapsible="icon" variant="sidebar">
      <SidebarHeader className="border-b border-sidebar-border px-3 py-3">
        <Link
          href="/"
          aria-label="Go to home"
          onClick={closeMobile}
          className="flex min-h-11 items-center gap-2 rounded-md px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring group-data-[collapsible=icon]:justify-center"
        >
          <Logo size={28} showWordmark={showWordmark} />
        </Link>
        <div className="mt-3 group-data-[collapsible=icon]:mt-2">
          <ModuleSwitcher collapsed={collapsed} onNavigate={closeMobile} />
        </div>
      </SidebarHeader>

      <SidebarContent className="gap-0 px-2 py-3" data-tour="tour-sidebar">
        {mainGroups.map((group) => (
          <SidebarGroup key={group.id} className="py-2">
            <SidebarGroupLabel className="font-mono text-[10px] uppercase tracking-[0.14em] text-sidebar-foreground/55">
              {group.label}
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.itemIds.map((id) => (
                  <NavLinkItem key={id} itemId={id} onNavigate={closeMobile} />
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter className="gap-2 border-t border-sidebar-border p-2">
        {footerGroups.map((group) => (
          <SidebarGroup key={group.id} className="p-0">
            <SidebarGroupLabel className="font-mono text-[10px] uppercase tracking-[0.14em] text-sidebar-foreground/55">
              {group.label}
            </SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.itemIds.map((id) => (
                  <NavLinkItem key={id} itemId={id} onNavigate={closeMobile} />
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}

        {isMobile && (
          <>
            <SidebarSeparator />
            <div className="px-1 pb-1">
              <SidebarAccountPanel />
            </div>
          </>
        )}
      </SidebarFooter>

      <SidebarRail />
    </Sidebar>
  );
}
