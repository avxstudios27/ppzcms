"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import Image from "next/image";
import type { SaveState } from "@/features/new-entry/use-counter";
import { usePortalCounter } from "./portal-context";
import { Artwork } from "./artwork";

const navigation = [
  { label: "Live floor", icon: "floor", href: "/live-floor/" },
  { label: "Quick sale", icon: "flash" },
  { label: "Daily register", icon: "book" },
  { label: "Customers", icon: "users" },
  { label: "Owner panel", icon: "lock" },
];

const statusLabels: Record<SaveState, string> = {
  loading: "Opening local counter",
  saving: "Saving locally…",
  saved: "Draft saved on this device",
  error: "Changes could not be saved",
};

export function Sidebar({ saveState, onSignOut }: { saveState: SaveState; onSignOut?: () => Promise<void> }) {
  const path = usePathname();
  const router = useRouter();
  const { setQuickSale } = usePortalCounter();

  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <span className="logo-tile"><Image src="/assets/ppz-mark.jpg" alt="" width={44} height={44} priority unoptimized /></span>
        <span className="brand-text">POWERPLAY<span>Z O N E</span></span>
      </div>
      <div className="sidebar-rule" />
      <p className="workspace-label">WORKSPACE</p>
      <nav aria-label="Workspace" className="sidebar-nav">
        {navigation.map(({ label, icon, href }) => {
          const content = <><Artwork name={icon} size={20} /><span>{label}</span></>;
          const current = href && (path.replace(/\/$/, "") === href.replace(/\/$/, "") || (path === "/" && icon === "floor"));
          if (icon === "flash") return <button key={label} type="button" className="nav-item" onClick={() => {
            setQuickSale(true);
            if (path !== "/" && path.replace(/\/$/, "") !== "/live-floor") router.push("/live-floor/");
          }}>{content}</button>;
          return href
            ? <Link key={label} href={href} className={current ? "nav-item current" : "nav-item"} aria-current={current ? "page" : undefined}>{content}</Link>
            : <span key={label} role="link" aria-disabled="true" title="Unavailable in this milestone" className={`nav-item ${icon === "lock" ? "owner-nav" : ""}`}>{content}</span>;
        })}
      </nav>
      <div className="sidebar-footer">
        <p className="save-state" role="status"><span className={`save-dot ${saveState}`} />{statusLabels[saveState]}</p>
        <div className="desk">
          <span className="desk-number">01</span>
          <div><strong>Front desk</strong><small>Counter 01</small></div>
          <button className="desk-exit icon-button" type="button" disabled={!onSignOut} onClick={onSignOut} aria-label="Sign out" title="Sign out"><Artwork name="exit" /></button>
        </div>
      </div>
    </aside>
  );
}
