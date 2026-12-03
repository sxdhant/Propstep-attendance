"use client";

import { Pencil, Save } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Spinner } from "@/components/shared/LoadingState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAction } from "@/hooks/use-action";
import { getIstParts } from "@/lib/date-utils";
import { correctAttendance, type CorrectionStatus } from "@/lib/services/attendance-service";
import type { AttendanceRecord } from "@/types/attendance";

const toClock = (iso: string | null) => {
  if (!iso) return "";
  const p = getIstParts(new Date(iso));
  return `${p.hour}:${p.minute}`;
};

/** Admin-only: edit a day's status, check-in and check-out. */
export function CorrectDayForm({ record, onSaved }: { record: AttendanceRecord; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<CorrectionStatus>(
    record.status === "half_day" || record.status === "absent" ? record.status : "present",
  );
  const [checkIn, setCheckIn] = useState(toClock(record.checkIn));
  const [checkOut, setCheckOut] = useState(toClock(record.checkOut));
  const [reason, setReason] = useState("");
  const [save, saving] = useAction(correctAttendance);
  const worked = status !== "absent";

  if (!open) {
    return (
      <Button type="button" variant="outline" className="w-full" onClick={() => setOpen(true)}>
        <Pencil className="size-4" aria-hidden /> Edit this day
      </Button>
    );
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const result = await save(record.id, { status, reason, ...(worked ? { checkIn, checkOut } : {}) });
    if (!result.ok) return toast.error("Couldn't save the change", { description: result.error });
    toast.success("Attendance updated");
    onSaved();
  };

  return (
    <form onSubmit={submit} className="space-y-4 rounded-lg border p-4">
      <h3 className="text-sm font-semibold text-foreground">Edit this day</h3>
      <div className="space-y-1.5">
        <Label htmlFor="correct-status">Status</Label>
        <select
          id="correct-status"
          value={status}
          onChange={(e) => setStatus(e.target.value as CorrectionStatus)}
          disabled={saving}
          className="h-9 w-full rounded-md border bg-background px-2 text-sm"
        >
          <option value="present">Present</option>
          <option value="half_day">Half day</option>
          <option value="absent">Absent</option>
        </select>
      </div>
      {worked && (
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="correct-in">Check-in</Label>
            <Input id="correct-in" type="time" required value={checkIn} onChange={(e) => setCheckIn(e.target.value)} disabled={saving} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="correct-out">Check-out</Label>
            <Input id="correct-out" type="time" required value={checkOut} onChange={(e) => setCheckOut(e.target.value)} disabled={saving} />
          </div>
        </div>
      )}
      <div className="space-y-1.5">
        <Label htmlFor="correct-reason">Reason (the employee sees this)</Label>
        <Input id="correct-reason" required minLength={5} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} disabled={saving} />
      </div>
      <p className="text-xs text-muted-foreground">Saving also approves the day.</p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={() => setOpen(false)} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? <Spinner /> : <Save className="size-4" aria-hidden />} Save
        </Button>
      </div>
    </form>
  );
}
