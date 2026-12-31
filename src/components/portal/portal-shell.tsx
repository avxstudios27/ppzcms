import type { ReactNode } from "react";
import type { Order } from "@/lib/counter-types";
import type { SaveState } from "@/features/new-entry/use-counter";
import { Sidebar } from "./sidebar";
import { TopBar } from "./top-bar";

export function PortalShell({ saveState, orders, children }: { saveState: SaveState; orders: Order[]; children: ReactNode }) {
  return (
    <div className="portal">
      <Sidebar saveState={saveState} />
      <div className="portal-content">
        <TopBar orders={orders} />
        <main className="portal-main">{children}</main>
      </div>
    </div>
  );
}
