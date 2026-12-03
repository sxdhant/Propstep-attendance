import { formatMonthYear } from "@/lib/format";
import { audit } from "@/lib/server/audit";
import { queryOne, transaction } from "@/lib/server/db";
import { csrfGuard, failure, requireUser, success } from "@/lib/server/http";
import { savePayroll } from "@/lib/server/payroll";
import { addNotification } from "@/lib/server/repo";
import type { PayrollRecord } from "@/types/payroll";

/**
 * Undoes a finalization made by mistake: the line goes back to draft, its frozen
 * figures are discarded and the month's attendance can be edited again. A paid
 * salary stays locked.
 */
export async function POST(_request: Request, ctx: RouteContext<"/api/payroll/[id]/reopen">) {
  const blocked = await csrfGuard();
  if (blocked) return blocked;
  const auth = await requireUser("admin");
  if ("response" in auth) return auth.response;
  const { id } = await ctx.params;

  const result = await transaction(async (tx) => {
    const row = await queryOne<{ data: PayrollRecord }>("SELECT data FROM payroll WHERE id = $1 FOR UPDATE", [id], tx);
    if (!row) return failure("Payroll record not found.", 404);
    const record = row.data;
    if (record.status === "paid") return failure("This salary is already marked as paid, so it can't be reopened.", 409);
    if (record.status !== "finalized") return failure("Only finalized payroll can be reopened.", 409);

    const draft: PayrollRecord = {
      id: record.id,
      employeeId: record.employeeId,
      year: record.year,
      month: record.month,
      status: "draft",
      generatedAt: record.generatedAt,
    };
    await savePayroll(tx, draft);
    await addNotification(tx, {
      recipient: record.employeeId,
      type: "payroll_reopened",
      title: `${formatMonthYear(record.year, record.month)} payroll reopened`,
      message: "Your salary for this month is being revised. The earlier finalized amount no longer applies.",
      href: "/employee/salary",
    });
    return success(draft);
  });

  if (result.ok) await audit("payroll.reopened", { actorUserId: auth.user.userId, target: id });
  return result;
}
