import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Artwork } from "@/components/portal/artwork";
import { Dialog } from "@/components/portal/dialog";
import { registerDateLabel, shiftDay } from "@/lib/register-date";

const earliest = "1900-01-01";
const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const monthNames = Array.from({ length: 12 }, (_, index) => new Intl.DateTimeFormat("en-GB", {
  month: "long", timeZone: "UTC",
}).format(Date.UTC(2020, index, 1)));

function monthAt(year: number, month: number) {
  return new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10);
}

function moveMonth(day: string, offset: number) {
  const [year, month, date] = day.split("-").map(Number);
  const target = monthAt(year, month + offset);
  const [targetYear, targetMonth] = target.split("-").map(Number);
  const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  return shiftDay(target, Math.min(date, lastDay) - 1);
}

export function RegisterCalendar({ day, today, onClose, onApply, anchor }: {
  anchor?: { top: number; left: number };
  day: string;
  today: string;
  onClose: () => void;
  onApply: (date: string) => void;
}) {
  const [chosen, setChosen] = useState(day);
  const [focused, setFocused] = useState(day);
  const grid = useRef<HTMLDivElement>(null);
  const focusPending = useRef(false);
  useLayoutEffect(() => {
    if (!focusPending.current) return;
    focusPending.current = false;
    grid.current?.querySelector<HTMLButtonElement>(`[data-day="${focused}"]`)?.focus();
  }, [focused]);
  const [year, month] = focused.split("-").map(Number);
  const currentYear = Number(today.slice(0, 4));
  const currentMonth = Number(today.slice(5, 7));
  const first = monthAt(year, month);
  const leading = (new Date(first).getUTCDay() + 6) % 7;
  const monthLength = new Date(Date.UTC(year, month, 0)).getUTCDate();

  function navigate(target: string, focus: boolean) {
    const next = target > today ? today : target < earliest ? earliest : target;
    if (focus && next !== focused) focusPending.current = true;
    setFocused(next);
  }

  function onDayKey(event: KeyboardEvent<HTMLButtonElement>, date: string) {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    let target: string;
    if (event.key in step) target = shiftDay(date, step[event.key as keyof typeof step]);
    else if (event.key === "PageUp" || event.key === "PageDown") target = moveMonth(date, (event.key === "PageUp" ? -1 : 1) * (event.shiftKey ? 12 : 1));
    else if (event.key === "Home" || event.key === "End") {
      const weekday = (new Date(date).getUTCDay() + 6) % 7;
      target = shiftDay(date, (event.key === "Home" ? 0 : 6) - weekday);
    } else return;
    event.preventDefault();
    navigate(target, true);
  }

  return <Dialog title="Choose a date" className="register-calendar" style={anchor ? { inset: `${anchor.top}px auto auto ${anchor.left}px`, margin: 0 } : undefined} dismissOutside onClose={onClose}>
    <div className="dialog-body register-calendar-body">
      <div className="register-calendar-controls">
        <button type="button" className="outline-button" aria-label="Previous month" disabled={year === 1900 && month === 1} onClick={() => navigate(moveMonth(focused, -1), false)}><Artwork name="back" size={16} /></button>
        <select className="control" aria-label="Month" value={month} onChange={(event) => navigate(monthAt(year, Number(event.target.value)), false)}>
          {monthNames.map((name, index) => <option key={name} value={index + 1} disabled={year === currentYear && index + 1 > currentMonth}>{name}</option>)}
        </select>
        <select className="control" aria-label="Year" value={year} onChange={(event) => navigate(monthAt(Number(event.target.value), month), false)}>
          {Array.from({ length: currentYear - 1899 }, (_, index) => currentYear - index).map((item) => <option key={item}>{item}</option>)}
        </select>
        <button type="button" className="outline-button" aria-label="Next month" disabled={year === currentYear && month === currentMonth} onClick={() => navigate(moveMonth(focused, 1), false)}><Artwork name="right" size={16} /></button>
      </div>
      <div className="register-calendar-grid" ref={grid} role="group" aria-label="Days">
        {days.map((day) => <span key={day} aria-hidden="true">{day}</span>)}
        {Array.from({ length: leading }, (_, index) => <span key={`blank-${index}`} aria-hidden="true" />)}
        {Array.from({ length: monthLength }, (_, index) => {
          const date = shiftDay(first, index);
          return <button key={date} type="button" data-day={date} disabled={date > today}
            aria-label={registerDateLabel(date)} aria-current={date === today ? "date" : undefined}
            data-initial-focus={date === focused ? "" : undefined} aria-pressed={date === chosen} tabIndex={date === focused ? 0 : -1}
            onKeyDown={(event) => onDayKey(event, date)} onClick={() => { setChosen(date); setFocused(date); }}
          >{index + 1}</button>;
        })}
      </div>
      <div className="register-calendar-actions">
        <span className="muted">{registerDateLabel(chosen)}</span>
        <button type="button" className="primary-button" onClick={() => onApply(chosen)}>Apply date</button>
      </div>
    </div>
  </Dialog>;
}
