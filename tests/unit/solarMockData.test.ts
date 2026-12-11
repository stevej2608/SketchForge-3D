import { describe, expect, it } from "vitest";
import {
  formatClock,
  MOCK_MONTHLY_KWH,
  MOCK_PANEL_TYPES,
  MOCK_SURFACES,
  mockDayLength,
  mockSunDirectionScene,
  mockSunPath,
  mockSunPosition,
  mockSystemKwp,
  mockYieldCsv,
  mockYieldSummary,
} from "@/lib/solar/mockData";

const LONDON = 51.5;

describe("solar mock data", () => {
  it("puts the noon sun due south, highest in June", () => {
    const june = mockSunPosition(LONDON, 5, 12);
    const december = mockSunPosition(LONDON, 11, 12);
    expect(june.azimuthDeg).toBeCloseTo(180, 5);
    expect(june.altitudeDeg).toBeGreaterThan(60);
    expect(december.altitudeDeg).toBeGreaterThan(10);
    expect(december.altitudeDeg).toBeLessThan(20);
  });

  it("rises in the east in the morning and is below the horizon at midnight", () => {
    expect(mockSunPosition(LONDON, 2, 8).azimuthDeg).toBeGreaterThan(90);
    expect(mockSunPosition(LONDON, 2, 8).azimuthDeg).toBeLessThan(180);
    expect(mockSunPosition(LONDON, 5, 0).altitudeDeg).toBeLessThan(0);
  });

  it("has longer days in summer, symmetric about noon", () => {
    const june = mockDayLength(LONDON, 5);
    const december = mockDayLength(LONDON, 11);
    expect(june.sunset - june.sunrise).toBeGreaterThan(16);
    expect(december.sunset - december.sunrise).toBeLessThan(8.5);
    expect(june.sunrise + june.sunset).toBeCloseTo(24, 6);
    expect(mockDayLength(80, 5)).toEqual({ sunrise: 0, sunset: 24 });
  });

  it("maps the sun into scene space with north rotation", () => {
    const noon = mockSunPosition(LONDON, 5, 12);
    const [x, y, z] = mockSunDirectionScene(noon, 0);
    expect(Math.hypot(x, y, z)).toBeCloseTo(1, 6);
    expect(y).toBeGreaterThan(0);
    expect(z).toBeGreaterThan(0); // south is +Z when north is −Z
    const [x90] = mockSunDirectionScene(noon, 90);
    expect(x90).toBeLessThan(0); // north turned to +X puts south at −X
  });

  it("builds a sun path only above the horizon", () => {
    const path = mockSunPath(LONDON, 5);
    expect(path.length).toBeGreaterThan(40);
    expect(path.every((point) => point.altitudeDeg >= 0)).toBe(true);
  });

  it("summarises the fake yield", () => {
    const kWp = mockSystemKwp(MOCK_SURFACES, MOCK_PANEL_TYPES);
    expect(kWp).toBeCloseTo(5.74, 2);
    const summary = mockYieldSummary(MOCK_MONTHLY_KWH, kWp);
    expect(summary.annualKwh).toBe(MOCK_MONTHLY_KWH.reduce((a, b) => a + b, 0));
    expect(summary.specificYield).toBeGreaterThan(600);
    expect(mockYieldCsv(MOCK_MONTHLY_KWH).split("\n")).toHaveLength(13);
  });

  it("formats clock times", () => {
    expect(formatClock(6.5)).toBe("06:30");
    expect(formatClock(24)).toBe("00:00");
    expect(formatClock(23.999)).toBe("00:00");
  });
});
