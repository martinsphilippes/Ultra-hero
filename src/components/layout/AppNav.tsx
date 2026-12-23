"use client";

import { useTranslations } from "next-intl";
import { LayoutDashboard } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import "@/components/commerce/coming-soon/coming-soon.css";
import { cn } from "@/lib/utils";
import { isActivePath, isPortalPath, NAV_ITEMS } from "./nav-items";

export { isActivePath, NAV_ITEMS };

type NavProps = {
  /** A Onda ainda está em "Em breve" para quem vê (src/lib/shop/coming-soon-server.ts): selo na aba. */
  ondaSoon?: boolean;
  /** Aba Portal, a última (portalNavHref): sem portal, a aba não aparece. */
  portalHref?: string | null;
};

const tabClass = (active: boolean) =>
  cn(
    "relative flex min-h-11 min-w-0 flex-col items-center justify-center gap-1 px-0.5 text-[0.6875rem] font-semibold transition-colors",
    "focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus",
    active ? "text-accent-text" : "text-fg-muted hover:text-fg",
  );

function ActiveMark({ active }: { active: boolean }): ReactNode {
  return active ? <span aria-hidden="true" className="uh-nav-indicator absolute top-0 h-0.5 w-8 rounded-b-full bg-accent" /> : null;
}

// Barra inferior (mobile): Social, Onda e Portal (para quem tem), com ícone + rótulo e aria-current.
export function BottomNav({ ondaSoon = false, portalHref = null }: NavProps) {
  const t = useTranslations("nav");
  const ta = useTranslations("common.a11y");
  const pathname = usePathname();
  const inPortal = isPortalPath(pathname);

  return (
    <nav
      aria-label={ta("mainNavigation")}
      className="uh-bottomnav uh-chrome fixed inset-x-0 bottom-0 z-40 border-t border-border bg-bg/90 backdrop-blur-md safe-bottom md:hidden"
    >
      <ul className="mx-auto grid h-bottomnav max-w-content auto-cols-fr grid-flow-col">
        {NAV_ITEMS.map(({ key, href, icon: Icon }) => {
          const active = isActivePath(pathname, href);
          const soon = ondaSoon && key === "explore";
          return (
            <li key={key} className="contents">
              <Link href={href} aria-current={active ? "page" : undefined} aria-label={soon ? `${t(`tabs.${key}`)} · ${t("soon")}` : undefined} className={tabClass(active)}>
                <ActiveMark active={active} />
                <span className="relative inline-flex">
                  <Icon className="size-[22px]" aria-hidden="true" strokeWidth={active ? 2.4 : 2} />
                  {soon ? (
                    <span aria-hidden="true" data-testid={`nav-${key}-soon`} className="uh-cs-navbadge absolute -top-1.5 left-1/2 ml-1">
                      {t("soon")}
                    </span>
                  ) : null}
                </span>
                <span className="max-w-full truncate">{t(`tabs.${key}`)}</span>
              </Link>
            </li>
          );
        })}
        {portalHref ? (
          <li className="contents">
            <Link href={portalHref} data-testid="nav-portal" aria-current={inPortal ? "page" : undefined} className={tabClass(inPortal)}>
              <ActiveMark active={inPortal} />
              <LayoutDashboard className="size-[22px]" aria-hidden="true" strokeWidth={inPortal ? 2.4 : 2} />
              <span className="max-w-full truncate">{t("tabs.portal")}</span>
            </Link>
          </li>
        ) : null}
      </ul>
    </nav>
  );
}

const topLinkClass = (active: boolean) =>
  cn(
    "relative inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold transition-colors",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
    active ? "text-fg after:absolute after:inset-x-3 after:bottom-1 after:h-0.5 after:rounded-full after:bg-accent" : "text-fg-muted hover:bg-surface-hover hover:text-fg",
  );

// Links horizontais da barra superior (desktop): as mesmas abas.
export function TopNavLinks({ ondaSoon = false, portalHref = null }: NavProps) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const inPortal = isPortalPath(pathname);

  return (
    <ul className="flex items-center gap-1">
      {NAV_ITEMS.map(({ key, href }) => {
        const active = isActivePath(pathname, href);
        return (
          <li key={key}>
            <Link href={href} aria-current={active ? "page" : undefined} className={topLinkClass(active)}>
              {t(`tabs.${key}`)}
              {ondaSoon && key === "explore" ? <span className="uh-cs-navbadge ml-1.5">{t("soon")}</span> : null}
            </Link>
          </li>
        );
      })}
      {portalHref ? (
        <li>
          <Link href={portalHref} aria-current={inPortal ? "page" : undefined} className={topLinkClass(inPortal)}>
            {t("tabs.portal")}
          </Link>
        </li>
      ) : null}
    </ul>
  );
}
