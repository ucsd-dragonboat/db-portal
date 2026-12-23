"use client";

import { useState } from "react";
import { SheetCell } from "./sheet-nav";

export type NameOption = { id: string; name: string };

/** One sheet cell holding a person: a draggable name when filled, blank when empty.
 * It behaves like a Google Sheets cell (see sheet-nav.tsx): select, then type or
 * double-click to edit with suggestions; a name that matches nobody goes to `onFree`
 * (a write-in) when given. The whole cell doubles as a drop target. */
export default function NameCell({ ck, value, options, onPick, onClear, onFree, dragPayload, onDropRider, disabled = false, className = "", highlightColor }: {
  /** Sheet key — what this cell is, for keyboard navigation, copy and paste. */
  ck: string;
  value: NameOption | null;
  options: NameOption[];
  onPick: (id: string) => void;
  onClear?: () => void;
  onFree?: (name: string) => void;
  /** dataTransfer payload when the filled chip is dragged. */
  dragPayload?: string;
  onDropRider?: (payload: string) => void;
  disabled?: boolean;
  className?: string;
  /** Background colour for this cell (e.g. the off-campus highlight); white otherwise. */
  highlightColor?: string;
}) {
  const [over, setOver] = useState(false);

  // Spreadsheet-cell look: 22px rows, 13px text, light gridlines like the template.
  const base = `flex h-[22px] items-center px-1 text-[13px] ${over ? "ring-2 ring-inset ring-sky-400" : ""} ${className}`;
  const border = { borderRight: "1px solid #e0e0e0", borderBottom: "1px solid #e0e0e0", background: highlightColor ?? "#fff" };

  if (disabled) return <div className={base} style={{ ...border, background: "#f3f3f3" }} />;

  const dropProps = onDropRider ? {
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); setOver(true); },
    onDragLeave: () => setOver(false),
    onDrop: (e: React.DragEvent) => { e.preventDefault(); setOver(false); onDropRider(e.dataTransfer.getData("text/plain")); },
  } : {};

  return (
    <SheetCell ck={ck} text={value?.name ?? ""} className={`${base} cursor-cell justify-between gap-1`} style={border}
      edit={{ kind: "name", options, onPick, onFree, onClear }} {...dropProps}>
      {value && (
        <>
          <span draggable={!!dragPayload} onDragStart={(e) => dragPayload && e.dataTransfer.setData("text/plain", dragPayload)}
            className={`min-w-0 flex-1 truncate ${dragPayload ? "cursor-grab" : ""}`}>{value.name}</span>
          {onClear && <button type="button" onClick={onClear} tabIndex={-1} aria-label={`Remove ${value.name}`} className="shrink-0 text-slate-300 hover:text-red-600">✕</button>}
        </>
      )}
    </SheetCell>
  );
}
