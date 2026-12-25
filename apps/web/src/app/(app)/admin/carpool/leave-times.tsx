"use client";

import { carLeave, clockLabel, type Car, type LeaveTiming, type OsrmRoute, type Rider } from "@db/carpool";

/** "Leave as early as possible" days: when each GOING car can leave, who it's waiting
 * for and when it gets there. Follows the sheet as people are moved. */
export default function LeaveTimes({ cars, riders, timing, routes }: { cars: Car[]; riders: Record<string, Rider>; timing: LeaveTiming; routes: Record<string, OsrmRoute | null> }) {
  const names = (ids: string[]) => ids.map((id) => riders[id]?.name ?? "?").join(", ");
  const rows = cars.map((c) => {
    const l = carLeave(c, timing.earliest);
    const route = routes[c.id];
    const arrive = l.leave != null && route ? l.leave + route.durationMin : null;
    return { c, ...l, arrive, late: arrive != null && timing.arriveBy != null && arrive > timing.arriveBy };
  }).sort((a, b) => (a.leave ?? Infinity) - (b.leave ?? Infinity));
  const red = { color: "var(--g-red)" };
  return (
    <div className="card !p-3 text-sm">
      <div className="mb-1 font-medium">Leave times · Going</div>
      {!rows.length ? <p className="text-xs" style={{ color: "var(--g-grey-600)" }}>No cars yet.</p> : (
        <div className="overflow-x-auto"><table className="text-left text-[13px] [&_td]:pr-5 [&_th]:pr-5">
          <thead style={{ color: "var(--g-grey-600)" }}><tr><th className="font-normal">Car</th><th className="font-normal">Leaves</th><th className="font-normal">Waiting on</th><th className="font-normal">Arrives about</th><th className="font-normal">Check</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.c.id}>
              <td>{riders[r.c.driverId]?.name ?? "?"}</td>
              <td className="font-medium">{r.leave != null ? clockLabel(r.leave) : "—"}</td>
              <td>{names(r.waitingOn) || "—"}</td>
              <td style={r.late ? red : undefined}>{r.arrive != null ? clockLabel(r.arrive) : "—"}</td>
              <td style={red}>{[r.late && `after ${clockLabel(timing.arriveBy!)}`, r.missing.length > 0 && `no time given: ${names(r.missing)}`].filter(Boolean).join(" · ")}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <p className="mt-1 text-xs" style={{ color: "var(--g-grey-600)" }}>A car leaves when its last person is free. Arrival is drive time only, with no stops for food or gas.</p>
    </div>
  );
}
