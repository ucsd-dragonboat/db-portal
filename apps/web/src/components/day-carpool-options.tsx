"use client";

export type DayCarpoolOptions = { leaveAsap: boolean; arriveBy: string; driverStats: boolean };

/** Per-day carpool settings, shared by "add days" and the ✎ day editor. */
export default function DayCarpoolOptionsFields({ value, onChange, arriveByOk }: { value: DayCarpoolOptions; onChange: (v: DayCarpoolOptions) => void; arriveByOk: boolean }) {
  const grey = { color: "var(--g-grey-600)" };
  return (
    <div className="space-y-2">
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5" checked={value.driverStats} onChange={(e) => onChange({ ...value, driverStats: e.target.checked })} />
        <span>Include in driver stats<span className="block text-xs" style={grey}>Counts these drives in times drove, distance, drive time and gas fund shares.</span></span>
      </label>
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5" checked={value.leaveAsap} onChange={(e) => onChange({ ...value, leaveAsap: e.target.checked })} />
        <span>Leave as early as possible<span className="block text-xs" style={grey}>For trips with no set leave time. Everyone gives the earliest they can leave, and the carpool gets each car out as early as it can. The start time is the earliest to arrive.</span></span>
      </label>
      {value.leaveAsap && (
        <div className="ml-6"><label className="label">Latest arrival (optional)</label>
          <input value={value.arriveBy} onChange={(e) => onChange({ ...value, arriveBy: e.target.value })} placeholder="9pm" className="input w-32" aria-label="Latest arrival" />
          {!arriveByOk && <div className="mt-0.5 text-xs" style={{ color: "var(--g-red)" }}>Needs a time after the start, like “9pm”.</div>}</div>
      )}
    </div>
  );
}
