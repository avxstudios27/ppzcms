"use client";

import { useEffect, useRef, useState } from "react";
import { money } from "@/lib/pricing";
import type { Order } from "@/lib/counter-types";
import { Artwork } from "./artwork";

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short", year: "numeric",
});
const timeFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: true,
});

export function TopBar({ orders }: { orders: Order[] }) {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const timer = window.setInterval(tick, 1000);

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
      window.clearInterval(timer);
      document.removeEventListener("keydown", shortcut);
    };
  }, []);

  const term = query.trim().toLowerCase();
  const phoneTerm = term.replace(/[\s().-]/g, "").replace(/^\+91/, "");
  const orderTerm = term.replace(/^(order\s*)?#?\s*/, "");
  const results = term ? orders.filter((order) =>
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
          aria-label="Search customer, phone or bill number"
          aria-describedby={searching && term ? "local-search-results" : undefined}
          ref={input}
          value={query}
          placeholder="Search customer, phone or bill number"
          onChange={(event) => setQuery(event.target.value)}
          onFocus={() => setSearching(true)}
          onBlur={() => setSearching(false)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              setSearching(false);
            }
          }}
        />
        <kbd>/</kbd>
        {searching && term && (
          <div id="local-search-results" className="search-results" aria-live="polite">
            <strong>Local orders</strong>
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
        <time className="top-date" dateTime={now?.toISOString()}><Artwork name="cal" size={20} />{now && dateFormat.format(now)}</time>
        <time className="top-time" dateTime={now?.toISOString()}>{now && timeFormat.format(now).toUpperCase()}</time>
        <button className="notification icon-button" type="button" disabled aria-label="Notifications unavailable" title="Notifications unavailable">
          <Artwork name="bell" size={20} /><span />
        </button>
      </div>
    </header>
  );
}
