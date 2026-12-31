import Link from "next/link";
import Image from "next/image";
import type { SaveState } from "@/features/new-entry/use-counter";
import { Artwork } from "./artwork";

const navigation = [
  { label: "Live floor", icon: "floor" },
  { label: "New entry", icon: "plus", href: "/new-entry/" },
  { label: "Quick sale", icon: "flash" },
  { label: "Daily register", icon: "book" },
  { label: "Customers", icon: "users" },
  { label: "Owner panel", icon: "lock" },
];

const statusLabels: Record<SaveState, string> = {
  loading: "Opening local counter",
  saving: "Saving locally…",
  saved: "All changes saved",
  error: "Changes could not be saved",
};

export function Sidebar({ saveState }: { saveState: SaveState }) {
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
          return href
            ? <Link key={label} href={href} className="nav-item current" aria-current="page">{content}</Link>
            : <span key={label} role="link" aria-disabled="true" title="Unavailable in this milestone" className={`nav-item ${icon === "lock" ? "owner-nav" : ""}`}>{content}</span>;
        })}
      </nav>
      <div className="sidebar-footer">
        <p className="save-state" role="status"><span className={`save-dot ${saveState}`} />{statusLabels[saveState]}</p>
        <div className="desk">
          <span className="desk-number">01</span>
          <div><strong>Front desk</strong><small>Counter 01</small></div>
          <button className="desk-exit icon-button" type="button" disabled aria-label="Sign out unavailable" title="Sign out unavailable"><Artwork name="exit" /></button>
        </div>
      </div>
    </aside>
  );
}
