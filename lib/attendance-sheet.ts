import type { AttendanceContext, DayEntry } from "@/lib/attendance-utils";
import { getIstParts } from "@/lib/date-utils";
import { formatCurrency, formatDate, formatMonthYear, formatWeekday } from "@/lib/format";
import { DIVISOR_POLICY_LABELS } from "@/lib/salary-calculator";
import { selectEmployeeMonth } from "@/lib/selectors/employee";
import { buildPayrollRow } from "@/lib/selectors/payroll";
import type { XlsxRow, XlsxSheet } from "@/lib/xlsx";
import type { Database } from "@/types/database";

const clock = (iso: string | null | undefined) => {
  if (!iso) return "";
  const p = getIstParts(new Date(iso));
  return `${p.hour}:${p.minute}`;
};

/** What the "Attendance status" column says for one day. */
export function dayStatusLabel(entry: DayEntry): string {
  const record = entry.record;
  const holiday = entry.kind === "holiday" ? (entry.holidayName ?? "Holiday") : null;
  if (record) {
    const worked = { present: "Present", half_day: "Half day", absent: "Absent", incomplete: "Incomplete", in_progress: "Checked in" } as Record<string, string>;
    const label = worked[record.effectiveStatus] ?? record.effectiveStatus;
    if (record.approval === "rejected") return `${label} (rejected)`;
    if (record.approval === "pending" && record.effectiveStatus !== "absent") return `${label} (awaiting approval)`;
    return holiday ? `${label} on holiday: ${holiday}` : label;
  }
  if (!entry.isEmployed) return "Not employed";
  if (entry.compOff) return "Comp-off";
  if (holiday) return `Holiday: ${holiday}`;
  if (entry.kind === "weekly_off") return "Week off";
  return entry.isFuture || entry.isToday ? "" : "Absent";
}

/** One worksheet for one employee's month: banners, a row per day, then totals and the salary working. */
export function buildAttendanceSheet(db: Database, ctx: AttendanceContext, employeeId: string, year: number, month: number): XlsxSheet | null {
  const view = selectEmployeeMonth(db, ctx, employeeId, year, month);
  if (!view) return null;
  const { employee, timeline } = view;
  // Finalized and paid months show the frozen figures, exactly as Payroll does.
  const row = buildPayrollRow(db, ctx, employee, year, month);
  const f = row.figures;
  const compOff = f.compOffDays ?? 0;
  const weekOffs = f.paidWeekOffs ?? 0;
  const holidays = f.paidHolidays ?? 0;

  const banner = (text: string, style: XlsxRow["style"]): XlsxRow => ({ cells: [text], style, mergeFrom: 0 });
  const fact = (label: string, value: string, style: XlsxRow["style"] = "total"): XlsxRow => ({ cells: [label, value], style, mergeFrom: 1 });

  const parts = [
    `${f.approvedFullDays} present`,
    `${f.approvedHalfDays} half × ${f.halfDayUnits}`,
    `${compOff} comp-off`,
    ...(f.divisorPolicy === "scheduled_working_days" ? [] : [`${weekOffs} week off`, `${holidays} holiday`]),
  ];

  return {
    name: `${employee.id} ${employee.fullName}`,
    columnWidths: [22, 36, 16, 16],
    rows: [
      banner(`Employee ID: ${employee.id}`, "idBanner"),
      banner(`Name: ${employee.fullName}`, "nameBanner"),
      banner(`Month: ${formatMonthYear(year, month)}`, "monthBanner"),
      { cells: ["Date", "Attendance status", "Check-in", "Check-out"], style: "header" },
      ...timeline.map((entry): XlsxRow => ({
        cells: [
          `${formatDate(entry.date)} ${formatWeekday(entry.date)}`,
          dayStatusLabel(entry),
          clock(entry.record?.checkIn),
          clock(entry.record?.checkOut),
        ],
        style: "cell",
      })),
      fact("Total days present", `${f.approvedFullDays} full, ${f.approvedHalfDays} half`),
      fact("Total days absent", `${f.absentDays}`),
      fact("Total payroll", formatCurrency(f.estimatedSalary)),
      fact("Paid days", `${parts.join(" + ")} = ${f.payableUnits}`, "note"),
      fact("Divisor", `${f.divisor} (${DIVISOR_POLICY_LABELS[f.divisorPolicy]})`, "note"),
      fact(
        "Calculation",
        `${formatCurrency(f.monthlyBasicSalary)} monthly basic × ${f.payableUnits} paid days ÷ ${f.divisor} = ${formatCurrency(f.estimatedSalary)}${f.cappedAtBasic ? " (capped at the monthly basic)" : ""}`,
        "note",
      ),
      fact("Not paid", `${f.absentDays} absent, ${f.rejectedDays} rejected, ${f.incompleteDays} incomplete, ${f.pendingDays} awaiting approval`, "note"),
      fact("Payroll status", row.isLive ? "Estimate from current attendance (not finalized)" : `Figures frozen when payroll was ${row.status}`, "note"),
    ],
  };
}
