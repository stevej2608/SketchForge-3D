import { describe, expect, it } from "vitest";
import {
  MOCK_MONTHLY_KWH,
  MOCK_PANEL_TYPES,
  MOCK_SURFACES,
  mockSystemKwp,
  mockYieldCsv,
  mockYieldSummary,
} from "@/lib/solar/mockData";

describe("solar mock data", () => {
  it("summarises the fake yield", () => {
    const kWp = mockSystemKwp(MOCK_SURFACES, MOCK_PANEL_TYPES);
    expect(kWp).toBeCloseTo(5.74, 2);
    const summary = mockYieldSummary(MOCK_MONTHLY_KWH, kWp);
    expect(summary.annualKwh).toBe(MOCK_MONTHLY_KWH.reduce((a, b) => a + b, 0));
    expect(summary.specificYield).toBeGreaterThan(600);
    expect(mockYieldCsv(MOCK_MONTHLY_KWH).split("\n")).toHaveLength(13);
  });
});
