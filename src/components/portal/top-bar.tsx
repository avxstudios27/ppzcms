"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { money } from "@/lib/pricing";
import type { Order } from "@/lib/counter-types";
import { usePortalCounter } from "./portal-context";
import { Artwork } from "./artwork";
import { useFloorClock } from "@/lib/floor-clock";
import { NotificationBell } from "@/features/notifications/notification-ui";

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", year: "numeric",
});
const timeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: true,
});

export function TopBar({ orders, demo }: { orders: Order[]; demo: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [localQuery, setLocalQuery] = useState("");
  const path = usePathname().replace(/\/$/, "");
  const isRegister = path === "/daily-register";
  const isCustomers = path === "/customers";
  const isPageSearch = isRegister || isCustomers;
  const { registerSearch, setRegisterSearch, customerSearch, setCustomerSearch } = usePortalCounter();
  const query = isRegister ? registerSearch.text : isCustomers ? customerSearch : localQuery;
  const setQuery = isRegister ? setRegisterSearch : isCustomers ? setCustomerSearch : setLocalQuery;
  const searchLabel = isRegister ? "Search bills by name, phone, number or item" : isCustomers ? "Search customers by name or phone" : "Search customer, phone or bill number";
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.key !== "/" || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || document.querySelector("dialog[open]")
        || (event.target instanceof HTMLElement && (
          event.target.closest("input, textarea, select, [role=textbox]") || event.target.isContentEditable
        ))) return;

      event.preventDefault();
      input.current?.focus();
    }

    document.addEventListener("keydown", shortcut);
    return () => {
      document.removeEventListener("keydown", shortcut);
    };
  }, []);

  const term = query.trim().toLowerCase();
  const phoneTerm = term.replace(/[\s().-]/g, "").replace(/^\+91/, "");
  const orderTerm = term.replace(/^(order\s*)?#?\s*/, "");
  const results = !isPageSearch && term ? orders.filter((order) =>
    order.draft.customerName.toLowerCase().includes(term)
      || (/^\d+$/.test(orderTerm) && String(order.number).includes(orderTerm))
      || (/^\d+$/.test(phoneTerm) && order.draft.phone.includes(phoneTerm)),
  ).slice(-8).reverse() : [];

  return (
    <header className="top-bar">
      <div className="top-search" role="search">
        <Artwork name="search" size={20} />
        <input
          type="search"
          aria-label={searchLabel}
          aria-describedby={!isPageSearch && searching && term ? "local-search-results" : undefined}
          ref={input}
          value={query}
          placeholder={isRegister ? "Search this day’s bills" : searchLabel}
          onChange={(event) => setQuery(event.target.value)}
          onFocus={() => setSearching(true)}
          onBlur={() => setSearching(false)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              if (isPageSearch) setQuery("");
              setSearching(false);
            }
          }}
        />
        {isPageSearch && query && <button className="text-button register-clear-search" type="button" onClick={() => { setQuery(""); input.current?.focus(); }}>Clear</button>}
        <kbd>/</kbd>
        {!isPageSearch && searching && term && (
          <div id="local-search-results" className="search-results" aria-live="polite">
            <strong>{demo ? "Local orders" : "Counter orders"}</strong>
            {results.length ? (
              <ul>{results.map((order) => (
                <li className="flex justify-between gap-3" key={order.id}>
                  <span>#{order.number} · {order.draft.customerName}</span>
                  <span>{money(order.finalPaise)}</span>
                </li>
              ))}</ul>
            ) : <p>No matching orders on this counter.</p>}
          </div>
        )}
      </div>
      <div className="top-tools">
        <PortalClock />
        <NotificationBell />
      </div>
    </header>
  );
}

export function PortalClock() {
  const timestamp = useFloorClock();
  const now = timestamp ? new Date(timestamp) : null;
  return <>
    <time className="top-date" dateTime={now?.toISOString()}><Artwork name="cal" size={20} />{now && dateFormat.format(now)}</time>
    <time className="top-time" dateTime={now?.toISOString()}>{now && timeFormat.format(now).toUpperCase()}</time>
  </>;
}
