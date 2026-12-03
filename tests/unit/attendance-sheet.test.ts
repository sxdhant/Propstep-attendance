import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildAttendanceSheet } from "@/lib/attendance-sheet";
import { DEFAULT_SETTINGS } from "@/lib/constants";
import { buildXlsx, sheetNames } from "@/lib/xlsx";
import type { Database } from "@/types/database";

const db = {
  employees: [{ id: "EMP-1001", fullName: "Asha <Rao> & Co", joiningDate: "2026-11-01", monthlyBasicSalary: 30_000, status: "active" }],
  attendance: {
    "EMP-1001_2026-11-02": { id: "EMP-1001_2026-11-02", employeeId: "EMP-1001", date: "2026-11-02", checkIn: "2026-11-02T04:30:00Z", checkOut: "2026-11-02T13:00:00Z", status: "present", approval: "approved" },
  },
  payroll: {},
  settings: DEFAULT_SETTINGS,
} as unknown as Database;
const ctx = { today: "2026-12-03", nowMs: Date.parse("2026-12-03T12:00:00Z"), policy: DEFAULT_SETTINGS.attendance, holidays: {} };

describe("attendance workbook", () => {
  it("lays out banners, one row per day, totals and the salary working", () => {
    const sheet = buildAttendanceSheet(db, ctx, "EMP-1001", 2026, 11)!;
    const text = sheet.rows.map((r) => r.cells);
    expect(text[0]).toEqual(["Employee ID: EMP-1001"]);
    expect(text[2]).toEqual(["Month: November 2026"]);
    expect(sheet.rows).toHaveLength(4 + 30 + 8);
    expect(text[5].slice(1)).toEqual(["Present", "10:00", "18:30"]);
    expect(text.find((c) => c[0] === "Calculation")![1]).toMatch(/30,000 monthly basic × \d+ paid days ÷ 30 = /);
    const bytes = buildXlsx([sheet, sheet]);
    expect(Array.from(bytes.slice(0, 2))).toEqual([0x50, 0x4b]);
    if (process.env.XLSX_OUT) writeFileSync(process.env.XLSX_OUT, bytes);
  });

  it("keeps sheet names valid and unique", () => {
    const names = sheetNames(["a/b", "a b", "x".repeat(40)]);
    expect(names[0]).toBe("a b");
    expect(new Set(names).size).toBe(3);
    expect(names.every((n) => n.length <= 31)).toBe(true);
  });
});
