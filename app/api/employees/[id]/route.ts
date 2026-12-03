import { z } from "zod";
import { toDateKey } from "@/lib/date-utils";
import { audit } from "@/lib/server/audit";
import { query, queryOne, transaction } from "@/lib/server/db";
import { csrfGuard, failure, readJson, requireUser, success } from "@/lib/server/http";
import { findEmployee } from "@/lib/server/repo";

const patch = z
  .object({
    fullName: z.string().trim().min(2).max(80),
    email: z.string().trim().toLowerCase().email().max(254),
    phone: z.string().trim().min(7).max(20),
    department: z.string().trim().min(1).max(60),
    designation: z.string().trim().min(1).max(60),
    monthlyBasicSalary: z.number().positive().max(10_000_000),
    joiningDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid joining date."),
    status: z.enum(["active", "inactive"]),
    lastWorkingDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid last working day.").nullable(),
  })
  .partial();

export async function GET(_request: Request, ctx: RouteContext<"/api/employees/[id]">) {
  const auth = await requireUser();
  if ("response" in auth) return auth.response;
  const { id } = await ctx.params;
  // Employees may only read themselves.
  if (auth.user.role === "employee" && auth.user.refId !== id) return failure("You don't have permission to do that.", 403);
  const employee = await findEmployee(id, undefined, false, auth.user.role === "admin");
  return employee ? success(employee) : failure("Employee not found.", 404);
}

export async function PATCH(request: Request, ctx: RouteContext<"/api/employees/[id]">) {
  const blocked = await csrfGuard();
  if (blocked) return blocked;
  const auth = await requireUser("admin");
  if ("response" in auth) return auth.response;
  const { id } = await ctx.params;

  const parsed = patch.safeParse(await readJson(request));
  if (!parsed.success) return failure(parsed.error.issues[0]?.message ?? "Invalid employee details.");

  const result = await transaction(async (tx) => {
    const current = await findEmployee(id, tx, true, true);
    if (!current) return failure("Employee not found.", 404);
    const next = { ...current, ...parsed.data };
    if (next.email.toLowerCase() !== current.email.toLowerCase()) {
      const taken = await queryOne("SELECT 1 FROM users WHERE lower(email) = $1", [next.email.toLowerCase()], tx);
      if (taken) return failure("That email address already belongs to another account.", 409);
    }
    // A last working day in the past means the account is off; it can't be switched back on until that date changes.
    const departed = !!next.lastWorkingDay && next.lastWorkingDay < toDateKey(new Date());
    if (departed && current.status === "inactive" && parsed.data.status === "active") {
      return failure("The last working day has passed. Clear or change it to reactivate this account.", 409);
    }
    if (departed) next.status = "inactive";
    const inactive = next.status === "inactive";

    if (parsed.data.joiningDate && parsed.data.joiningDate !== current.joiningDate) {
      const when = new Date(`${parsed.data.joiningDate}T00:00:00Z`);
      if (Number.isNaN(when.getTime()) || when.toISOString().slice(0, 10) !== parsed.data.joiningDate) {
        return failure("Choose a valid joining date.", 422);
      }
      // Moving the joining date past a day that already has attendance would orphan that record.
      const first = await queryOne<{ date: string }>("SELECT min(date)::text AS date FROM attendance WHERE employee_id = $1", [id], tx);
      if (first?.date && parsed.data.joiningDate > first.date) {
        return failure(`${current.fullName} already has attendance from ${first.date}, so the joining date can't be later than that.`, 422);
      }
    }

    if (parsed.data.lastWorkingDay) {
      const when = new Date(`${parsed.data.lastWorkingDay}T00:00:00Z`);
      if (Number.isNaN(when.getTime()) || when.toISOString().slice(0, 10) !== parsed.data.lastWorkingDay) {
        return failure("Choose a valid last working day.", 422);
      }
      if (parsed.data.lastWorkingDay < next.joiningDate) {
        return failure("The last working day can't be before the joining date.", 422);
      }
    }
    await query("UPDATE employees SET last_working_day = $1 WHERE id = $2", [next.lastWorkingDay ?? null, id], tx);

    await query(
      `UPDATE employees SET full_name=$1, phone=$2, department=$3, designation=$4, monthly_basic_salary=$5, status=$6, email=$8, joining_date=$9,
         deactivated_on = CASE WHEN $6 = 'inactive' THEN COALESCE(deactivated_on, $10::date, current_date) ELSE NULL END
       WHERE id=$7`,
      [next.fullName, next.phone, next.department, next.designation, next.monthlyBasicSalary, next.status, id, next.email, next.joiningDate, departed ? next.lastWorkingDay : null],
      tx,
    );
    await query("UPDATE users SET email = $1 WHERE role='employee' AND ref_id = $2", [next.email, id], tx);
    // Deactivation locks the login and ends every live session immediately.
    await query("UPDATE users SET disabled = $1 WHERE role='employee' AND ref_id = $2", [inactive, id], tx);
    if (inactive) {
      await query("DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE role='employee' AND ref_id = $1)", [id], tx);
    }
    return success(await findEmployee(id, tx, false, true));
  });

  if (result.ok) {
    await audit(parsed.data.status ? `employee.${parsed.data.status === "inactive" ? "deactivated" : "activated"}` : "employee.updated", {
      actorUserId: auth.user.userId,
      target: id,
    });
  }
  return result;
}
