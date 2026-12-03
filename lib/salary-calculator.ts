import type { MonthlyAttendanceSummary } from "@/lib/attendance-utils";
import type { DivisorPolicy, PayrollSnapshot, SalaryCalculation } from "@/types/payroll";
import type { SalaryPolicy } from "@/types/settings";

/**
 * The salary formula. This is the single place the calculation lives.
 *
 *   Paid Days        = Approved Full Days + (Approved Half Days × half-day value)
 *                      + Comp-off Days + Week Offs + Holidays
 *   Estimated Salary = Monthly Basic Salary × Paid Days ÷ Salary Divisor (days in the month)
 *
 * With the "scheduled working days" divisor, week offs and holidays are left out of both sides.
 *
 * Example: ₹30,000 × 29 ÷ 30 = ₹29,000 (25 present, 4 week offs, 1 absence).
 */

export const DIVISOR_POLICY_LABELS: Record<DivisorPolicy, string> = {
  scheduled_working_days: "Scheduled working days",
  calendar_days: "Calendar days in the month",
  fixed: "Fixed divisor",
};

export interface SalaryInput {
  monthlyBasicSalary: number;
  approvedFullDays: number;
  approvedHalfDays: number;
  /** Paid comp-off days taken. Counts as a full payable day each. */
  compOffDays?: number;
  paidWeekOffs?: number;
  paidHolidays?: number;
  scheduledWorkingDays: number;
  calendarDays: number;
}

export function getSalaryDivisor(
  policy: SalaryPolicy,
  month: Pick<SalaryInput, "scheduledWorkingDays" | "calendarDays">,
): number {
  const divisor =
    policy.divisorPolicy === "calendar_days"
      ? month.calendarDays
      : policy.divisorPolicy === "fixed"
        ? policy.fixedDivisor
        : month.scheduledWorkingDays;
  // Guards against a division by zero in a month with no scheduled days.
  return Math.max(1, divisor);
}

export function calculatePayableUnits(fullDays: number, halfDays: number, halfDayUnits: number, compOffDays = 0): number {
  return Math.round((fullDays + compOffDays + halfDays * halfDayUnits) * 100) / 100;
}

export function calculateSalary(input: SalaryInput, policy: SalaryPolicy): SalaryCalculation {
  const divisor = getSalaryDivisor(policy, input);
  // Days off are already outside a "scheduled working days" divisor, so adding them there would pay them twice.
  const paysDaysOff = policy.divisorPolicy !== "scheduled_working_days";
  const paidWeekOffs = paysDaysOff ? (input.paidWeekOffs ?? 0) : 0;
  const paidHolidays = paysDaysOff ? (input.paidHolidays ?? 0) : 0;
  const payableUnits =
    calculatePayableUnits(input.approvedFullDays, input.approvedHalfDays, policy.halfDayUnits, input.compOffDays ?? 0) +
    paidWeekOffs +
    paidHolidays;
  const raw = (input.monthlyBasicSalary * payableUnits) / divisor;
  const cappedAtBasic = raw > input.monthlyBasicSalary;

  return {
    monthlyBasicSalary: input.monthlyBasicSalary,
    scheduledWorkingDays: input.scheduledWorkingDays,
    calendarDays: input.calendarDays,
    divisorPolicy: policy.divisorPolicy,
    divisor,
    approvedFullDays: input.approvedFullDays,
    approvedHalfDays: input.approvedHalfDays,
    compOffDays: input.compOffDays ?? 0,
    paidWeekOffs,
    paidHolidays,
    halfDayUnits: policy.halfDayUnits,
    payableUnits,
    perDayRate: input.monthlyBasicSalary / divisor,
    estimatedSalary: Math.round(Math.min(raw, input.monthlyBasicSalary)),
    cappedAtBasic,
  };
}

/** Combines an attendance summary with the salary formula into the figures payroll shows. */
export function buildPayrollSnapshot(
  monthlyBasicSalary: number,
  summary: MonthlyAttendanceSummary,
  policy: SalaryPolicy,
): PayrollSnapshot {
  const calculation = calculateSalary(
    {
      monthlyBasicSalary,
      approvedFullDays: summary.approvedFullDays,
      approvedHalfDays: summary.approvedHalfDays,
      compOffDays: summary.compOffDays,
      paidWeekOffs: summary.paidWeekOffs,
      paidHolidays: summary.paidHolidays,
      scheduledWorkingDays: summary.scheduledWorkingDays,
      calendarDays: summary.calendarDays,
    },
    policy,
  );

  return {
    ...calculation,
    pendingDays: summary.pendingDays,
    rejectedDays: summary.rejectedDays,
    incompleteDays: summary.incompleteDays,
    absentDays: summary.absentDays,
    unpaidDays: summary.unpaidDays,
  };
}

/** The worked example from the product brief, kept as data so the UI can show it verbatim. */
export const SALARY_EXAMPLE: SalaryInput = {
  monthlyBasicSalary: 30_000,
  approvedFullDays: 25,
  approvedHalfDays: 0,
  paidWeekOffs: 4,
  scheduledWorkingDays: 26,
  calendarDays: 30,
};
