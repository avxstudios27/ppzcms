import { useState, useSyncExternalStore } from "react";
import { Artwork } from "@/components/portal/artwork";
import { usePortalCounter } from "@/components/portal/portal-context";
import { RegisterCalendar } from "@/features/daily-register/register-calendar";
import { PhoneReveal } from "@/features/daily-register/phone-reveal";
import { customerPageSize } from "@/lib/customers";
import { floorNow, subscribeFloorClock } from "@/lib/floor-clock";
import { registerDateLabel, registerDay, shiftDay } from "@/lib/register-date";

const currentDay = () => registerDay(floorNow());
const emptyDay = () => "";
export function useToday() { return useSyncExternalStore(subscribeFloorClock, currentDay, emptyDay); }

export function CustomerDate({ day, today, onChange, optional = false }: {
  day: string; today: string; onChange: (day: string) => void; optional?: boolean;
}) {
  const [calendar, setCalendar] = useState<{ anchor?: { top: number; left: number } }>();
  return <div className="customer-date-controls">
    <div className="register-date-controls" aria-label="Visit date">
      {!optional && <button className="outline-button" type="button" aria-label="Previous day" disabled={!day || day <= "1900-01-01"}
        onClick={() => onChange(shiftDay(day, -1))}><Artwork name="back" size={18} /></button>}
      <button className="outline-button register-date-button" type="button" aria-haspopup="dialog" disabled={!today} onClick={(event) => {
        const button = event.currentTarget.getBoundingClientRect();
        setCalendar({ anchor: window.innerWidth > 720 ? {
          top: Math.max(16, Math.min(button.bottom + 7, window.innerHeight - 472)),
          left: Math.min(button.left, window.innerWidth - 436),
        } : undefined });
      }}><Artwork name="cal" size={18} />{day ? registerDateLabel(day) : optional ? "All dates" : "Date"}</button>
      {!optional && <button className="outline-button" type="button" aria-label="Next day" disabled={!day || day >= today}
        onClick={() => onChange(shiftDay(day, 1))}><Artwork name="right" size={18} /></button>}
    </div>
    {!optional && <button className="outline-button register-today" type="button" disabled={!today || day === today} onClick={() => onChange(today)}>Today</button>}
    {optional && day && <button className="text-button customer-action" type="button" onClick={() => onChange("")}>Clear date</button>}
    {calendar && <RegisterCalendar anchor={calendar.anchor} day={day || today} today={today} onClose={() => setCalendar(undefined)}
      onApply={(date) => { onChange(date); setCalendar(undefined); }} />}
  </div>;
}

export function CustomerPhone({ id, orderId, name, hasPhone }: { id: string; orderId?: string; name: string; hasPhone: boolean }) {
  const { readContact } = usePortalCounter();
  return <PhoneReveal name={name} hasPhone={hasPhone} loadPhone={async () =>
    (await readContact(id, orderId, AbortSignal.timeout(8_000))).phone} />;
}

export function CustomerPagination({ page, total, noun, onChange }: {
  page: number; total: number; noun: "customer" | "visit"; onChange: (index: number) => void;
}) {
  if (!total) return null;
  return <div className="register-pagination">
    <span className="muted" role="status">{page * customerPageSize + 1}–{Math.min((page + 1) * customerPageSize, total)} of {total} {total === 1 ? noun : `${noun}s`}</span>
    <div>
      <button type="button" className="outline-button" disabled={page === 0} onClick={() => onChange(page - 1)}><Artwork name="back" size={15} />Previous</button>
      <button type="button" className="outline-button" disabled={(page + 1) * customerPageSize >= total} onClick={() => onChange(page + 1)}>Next<Artwork name="right" size={15} /></button>
    </div>
  </div>;
}
