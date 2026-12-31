import type { ReactNode } from "react";
import type { Order } from "@/lib/counter-types";
import type { SaveState } from "@/features/new-entry/use-counter";
import { Sidebar } from "./sidebar";
import { TopBar } from "./top-bar";
import { FloorToasts } from "@/features/notifications/notification-ui";

export function PortalShell({ saveState, orders, children, onSignOut, demo }: { saveState: SaveState; orders: Order[]; children: ReactNode; onSignOut?: () => Promise<void>; demo: boolean }) {
  return (
    <div className="portal">
      <Sidebar saveState={saveState} onSignOut={onSignOut} />
      <div className="portal-content">
        <TopBar orders={orders} demo={demo} />
        <main className="portal-main">{children}</main>
        <FloorToasts />
      </div>
    </div>
  );
}
