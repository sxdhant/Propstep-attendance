import "server-only";
import { toDateKey } from "@/lib/date-utils";
import { audit } from "@/lib/server/audit";
import { query } from "@/lib/server/db";

/**
 * Deactivates anyone whose last working day has passed (company timezone), locking
 * the login and ending live sessions. There is no scheduler: this runs at sign-in
 * and on every signed-in request, so it applies before anything else is served.
 */
export async function deactivateDeparted(): Promise<void> {
  const rows = await query<{ id: string }>(
    `WITH gone AS (
       UPDATE employees SET status = 'inactive', deactivated_on = last_working_day
        WHERE status = 'active' AND last_working_day < $1::date RETURNING id
     ), locked AS (
       UPDATE users SET disabled = true WHERE role = 'employee' AND ref_id IN (SELECT id FROM gone) RETURNING id
     ), ended AS (
       DELETE FROM sessions WHERE user_id IN (SELECT id FROM locked)
     )
     SELECT id FROM gone`,
    [toDateKey(new Date())],
  );
  for (const row of rows) await audit("employee.deactivated", { target: row.id, meta: { reason: "last_working_day" } });
}
