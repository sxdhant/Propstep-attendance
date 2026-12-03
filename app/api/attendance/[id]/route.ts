import { z } from "zod";
import { computeCompOffBalance } from "@/lib/comp-off";
import { parseClockTime, timestampOn, toDateKey } from "@/lib/date-utils";
import { formatDate } from "@/lib/format";
import { audit } from "@/lib/server/audit";
import { query, queryOne, transaction } from "@/lib/server/db";
import { csrfGuard, failure, readJson, requireUser, success } from "@/lib/server/http";
import { addNotification, isMonthLocked, loadHolidayMap, toAttendance, type AttendanceRow } from "@/lib/server/repo";

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Times must look like 09:30.");
const body = z.object({
  status: z.enum(["present", "half_day", "absent"]),
  checkIn: clock.optional(),
  checkOut: clock.optional(),
  reason: z.string().trim().min(5, "Enter a reason of at least 5 characters.").max(300),
});

/** An administrator corrects an existing day. The old values are kept in the audit log. */
export async function PATCH(request: Request, ctx: RouteContext<"/api/attendance/[id]">) {
  const blocked = await csrfGuard();
  if (blocked) return blocked;
  const auth = await requireUser("admin");
  if ("response" in auth) return auth.response;

  const parsed = body.safeParse(await readJson(request));
  if (!parsed.success) return failure(parsed.error.issues[0]?.message ?? "Invalid request.", 422);
  const input = parsed.data;
  const { id } = await ctx.params;
  let before: Record<string, unknown> = {};

  const result = await transaction(async (tx) => {
    const current = await queryOne<AttendanceRow>("SELECT * FROM attendance WHERE id = $1 FOR UPDATE", [id], tx);
    if (!current) return failure("That attendance record no longer exists.", 404);
    if (current.status === "week_off" || current.status === "comp_off") {
      return failure("Change a day off under Add past attendance.", 409);
    }
    if (await isMonthLocked(tx, current.employee_id, current.date)) {
      return failure("Payroll for that month is finalized, so attendance can't be changed. Reopen it first.", 409);
    }

    let checkIn: string | null = null;
    let checkOut: string | null = null;
    if (input.status !== "absent") {
      if (!input.checkIn || !input.checkOut) return failure("Enter both the check-in and check-out time.", 422);
      if (parseClockTime(input.checkOut) <= parseClockTime(input.checkIn)) return failure("Check-out must be after check-in.", 422);
      checkIn = timestampOn(current.date, parseClockTime(input.checkIn));
      checkOut = timestampOn(current.date, parseClockTime(input.checkOut));
      if (current.date >= toDateKey(new Date()) && new Date(checkOut) > new Date()) {
        return failure("Check-out can't be in the future.", 422);
      }
    }

    // Changing work on a holiday must not remove comp-off the employee has already taken.
    const holidays = await loadHolidayMap(tx);
    if (holidays[current.date]) {
      const records = await query<{ id: string; date: string; status: string; approval: string }>(
        "SELECT id, date::text AS date, status, approval FROM attendance WHERE employee_id = $1",
        [current.employee_id],
        tx,
      );
      const next = records.map((r) => (r.id === id ? { ...r, status: input.status, approval: "approved" } : r));
      if (computeCompOffBalance(next as never, holidays).balance < 0) {
        return failure("The comp-off earned on this holiday has already been taken. Remove that comp-off day first.", 409);
      }
    }

    before = { status: current.status, approval: current.approval, checkIn: current.check_in, checkOut: current.check_out };
    const updated = await queryOne<AttendanceRow>(
      `UPDATE attendance SET status = $1, check_in = $2, check_out = $3, approval = 'approved',
         reviewed_at = now(), reviewed_by = $4, review_note = $5, rejection_reason = NULL
       WHERE id = $6 RETURNING *`,
      [input.status, checkIn, checkOut, auth.user.refId, `Corrected by an administrator: ${input.reason}`, id],
      tx,
    );
    await addNotification(tx, {
      recipient: current.employee_id,
      type: "attendance_approved",
      title: "Attendance corrected",
      message: `Your administrator corrected your attendance for ${formatDate(current.date)}: ${input.reason}`,
      href: "/employee/attendance",
    });
    return success(toAttendance(updated as AttendanceRow));
  });

  if (result.ok) {
    await audit("attendance.corrected", { actorUserId: auth.user.userId, target: id, meta: { before, after: input } });
  }
  return result;
}
