import assert from "node:assert/strict";
import { test } from "node:test";
import { csvText, datePeriod, inr, monthPeriod, periods } from "../src/lib/owner/report.ts";

test("reporting presets include today and respect leap days and year boundaries", () => {
  assert.deepEqual(periods("2027-01-02").map(({ from, to }) => [from, to]), [
    ["2027-01-02", "2027-01-02"], ["2027-01-01", "2027-01-01"], ["2026-12-27", "2027-01-02"],
    ["2027-01-01", "2027-01-02"], ["2026-12-01", "2026-12-31"],
  ]);
  assert.equal(monthPeriod("2024-02", "2024-03-01").to, "2024-02-29");
  assert.equal(monthPeriod("2025-02", "2025-03-01").to, "2025-02-28");
  assert.equal(monthPeriod("2027-01", "2027-01-02").to, "2027-01-02");
  assert.equal(datePeriod("2026-12-31", "2026-12-31").label, "Thu, 31 Dec 2026");
});

test("owner CSV keeps rupee values numeric and escapes free text", () => {
  assert.equal(csvText([["=HYPERLINK()", 'आशा, "सेन"', -20.01, null], ["\t=1", 0]]),
    '\uFEFF"\'=HYPERLINK()","आशा, ""सेन""",-20.01,""\r\n"\'\t=1",0');
  assert.equal(inr(18120000), "₹1,81,200");
  assert.equal(inr(-2001), "-₹20.01");
});
