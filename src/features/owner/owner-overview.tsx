import { useState } from "react";
import { inr, type AuditRow, type ChartPoint, type Overview, type Period } from "@/lib/owner/report";
import { registerDateLabel, registerTime } from "@/lib/register-date";
import { Metric, MoneyRows } from "./owner-controls";
import type { OwnerSheetName } from "./owner-panel";

export function SalesChart({ points, period, onPoint }: { points: ChartPoint[]; period: Period; onPoint: (point: ChartPoint) => void }) {
  const [selected, select] = useState<string>();
  const first = points.findIndex((point) => point.paise > 0);
  const last = points.findLastIndex((point) => point.paise > 0);
  const visiblePoints = period.from === period.to && first >= 0 ? points.slice(first, last + 1) : points;
  const best = Math.max(...points.map((point) => point.paise), 0);
  const strongest = points.filter((point) => best > 0 && point.paise === best);
  return <section className="panel owner-block owner-chart">
    <header><h2>{period.from === period.to ? "Sales through the day" : points.length > 0 && points[0].name.includes("–") ? "Billed sales by week" : "Billed sales over time"}</h2><small className="muted">{period.label}</small></header>
    <p className="muted">{strongest.length === 1 ? <>Peak sales <b>{strongest[0].name} · {inr(best)}</b></> : strongest.length ? `${strongest.length} periods tied at ${inr(best)}` : "No sales in this period."}</p>
    <div className="owner-chart-bars" aria-label="Billed sales by time slot">
      {visiblePoints.map((point) => <button type="button" key={point.starts} aria-label={`${point.name}, ${inr(point.paise)}. View bills`}
        onFocus={() => select(point.starts)} onClick={() => onPoint(point)}
        data-best={point.paise === best && best > 0} className="owner-chart-point">
        <span className="owner-bar-track"><i style={{ height: `${best ? point.paise / best * 88 : 0}%` }} /><span>{selected === point.starts || (point.paise === best && best > 0) ? inr(point.paise) : ""}</span></span>
        <small>{point.name}</small>
      </button>)}
    </div>
  </section>;
}

export function describeEvent(row: AuditRow) {
  const values = row.after_value;
  const amount = values?.paise;
  const old = row.before_value?.paise;
  return [typeof amount === "number" ? `${typeof old === "number" ? `${inr(old)} → ` : ""}${inr(amount)}${values?.method ? " via " + values.method : ""}` : "",
    values?.description, row.reason].filter(Boolean).join(" · ");
}

const comparisonCutoff = (value: string) => {
  const time = registerTime(Date.parse(value));
  return time === "12:00 AM" ? "" : ` through ${time} IST`;
};

export function OverviewPage({ data, period, show, onPoint, changeTab }: {
  data: Overview; period: Period; show: (name: OwnerSheetName, value?: string) => void;
  onPoint: (point: ChartPoint) => void; changeTab: (tab: "Activity log") => void;
}) {
  const biggest = Math.max(...data.categories.map((category) => category.paise), 1);
  return <>
    <div className="owner-metrics owner-overview-metrics">
      <Metric label="Collected" value={data.collected} note={`Cash ${inr(data.cash)} · UPI ${inr(data.upi)}`} colour="owner-blue" action={() => show("collections")} />
      <Metric label="Billed sales" value={data.billed} note={`${data.bills} bills · ${inr(data.bills ? Math.round(data.billed / data.bills) : 0)} average`} action={() => show("sales")} />
      <Metric label="Still due" value={data.due} note={`${data.due_count} bills to review`} colour="owner-amber" action={() => show("due")} />
      <Metric label="Estimated profit" value={data.profit} note={data.unknown_units ? `${data.unknown_units} units missing cost` : "After recorded costs"} colour="owner-green" action={() => show("profit")} />
    </div>
    <div className="owner-phone-profit panel owner-block"><header><h2>Estimated profit</h2><strong>{inr(data.profit)}</strong></header>
      <MoneyRows rows={[[<button key="food" type="button" className="owner-link" onClick={() => show("foodSummary")}>Food gross profit</button>, inr(data.food_profit)],
        [<button key="expenses" type="button" className="owner-link" onClick={() => show("expenseSummary")}>Recorded expenses</button>, inr(data.expenses)]]} />
      <button className="owner-link" type="button" onClick={() => show("profit")}>See calculation ›</button>
    </div>
    <div className="owner-phone-actions"><button className="primary-button" type="button" onClick={() => show("expenseForm")}>＋ Add expense</button>
      <button className="outline-button" type="button" onClick={() => show("close")}>{data.closed ? "Closing report" : "Close day"}</button></div>
    {data.active > 0 && <p className="muted owner-note">{data.active} running {data.active === 1 ? "bill has" : "bills have"} provisional sales.</p>}
    <div className={`owner-overview-grid ${period.from === period.to ? "" : "owner-long-range"}`}>
      <SalesChart points={data.chart} period={period} onPoint={onPoint} />
      <section className="panel owner-block">
        <header><h2>Sales by activity</h2><button type="button" className="owner-link" onClick={() => show("sales")}>See details ›</button></header>
        {data.categories.length ? <div className="owner-category-bars">{data.categories.map((category) => <div key={category.name}>
          <span>{category.name}</span><span aria-hidden="true"><i style={{ width: `${category.paise / biggest * 100}%` }} /></span><b>{inr(category.paise)}</b>
        </div>)}</div> : <p className="muted">No category sales.</p>}
      </section>
      <section className="panel owner-block">
        <header><h2>Recent activity</h2><button type="button" className="owner-link" onClick={() => changeTab("Activity log")}>View log ›</button></header>
        {data.activity.length ? <ul className="owner-recent">{data.activity.map((row) => <li key={row.id}><small>{registerTime(Date.parse(row.at))}</small><b>{row.action}</b><span>{describeEvent(row)}</span></li>)}</ul>
          : <p className="muted">No tracked activity in this period.</p>}
      </section>
      <section className="panel owner-block">
        <header><h2>Profit calculation</h2><button type="button" className="owner-link" onClick={() => show("profit")}>Details ›</button></header>
        <MoneyRows rows={[["Billed sales", inr(data.billed)], ["Food cost", inr(-data.food_cost)], ["Recorded expenses", inr(-data.expenses)]]} />
        <small className="muted">Includes unpaid sales. Check the month for rent and utilities.</small>
      </section>
    </div>
    <p className="owner-note muted">{data.previous === null ? "No comparison yet." : `Previous ${registerDateLabel(data.previousFrom)} to ${registerDateLabel(data.previousTo)}${comparisonCutoff(data.previousCutoff)} · ${inr(data.previous)} billed`}
      {" · "}Updated {registerTime(Date.parse(data.asOf))} IST</p>
  </>;
}
