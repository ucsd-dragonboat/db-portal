import Link from "next/link";

export const STAT_TABS = [
  { key: "general", label: "General Statistics" },
  { key: "drivers", label: "Driver Statistics" },
  { key: "social", label: "Social Carpool" },
] as const;
export type StatTab = (typeof STAT_TABS)[number]["key"];

/** The tab strip across the top of the Statistics page, like a Sheets tab bar. Each tab
 * is a link (?tab=…), so it can be shared and only its data loads. */
export default function StatTabs({ active }: { active: StatTab }) {
  return (
    <nav className="flex gap-1 overflow-x-auto border-b" style={{ borderColor: "var(--g-grey-300)" }} aria-label="Statistics tabs">
      {STAT_TABS.map((t) => {
        const on = t.key === active;
        return (
          <Link key={t.key} href={t.key === "general" ? "/statistics" : `/statistics?tab=${t.key}`} aria-current={on ? "page" : undefined}
            className="-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm"
            style={{ borderColor: on ? "var(--g-green)" : "transparent", color: on ? "var(--g-green)" : "var(--g-grey-600)", fontWeight: on ? 600 : 400 }}>
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
