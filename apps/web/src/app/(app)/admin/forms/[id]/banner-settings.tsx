"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import Icon from "@/components/icon";
import { BANNER_BUCKET, BANNER_COLORS, BANNER_MAX_BYTES, BANNER_RATIOS, BANNER_TYPES, type BannerRatio, type FormBanner } from "@/lib/form-banner";
import { FormBannerImage } from "@/components/form-banner";
import { startBannerUpload } from "../actions";

/** ⚙ next to the form's banner: pick the band colour, upload a header image or remove it. Saved with the form. */
export default function BannerSettings({ banner, onChange }: { banner: FormBanner | null; onChange: (b: FormBanner | null) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node) && !(e.target as Element).closest?.("[data-banner-drag]")) setOpen(false); }; // stays open while dragging the banner
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const patch = (p: Partial<FormBanner>) => onChange(merge(banner, p));

  const upload = async (f: File) => {
    setError(null);
    if (!BANNER_TYPES.includes(f.type)) return setError("Use a PNG, JPG, WebP or GIF image.");
    if (f.size > BANNER_MAX_BYTES) return setError("Images must be under 5 MB.");
    setBusy(true);
    try {
      const t = await startBannerUpload({ name: f.name, size: f.size, type: f.type });
      if ("error" in t) return setError(t.error);
      const { error: upErr } = await createClient().storage.from(BANNER_BUCKET).uploadToSignedUrl(t.path, t.token, f, { contentType: f.type });
      if (upErr) return setError(`Couldn’t upload: ${upErr.message}`);
      patch({ image: t.path, x: undefined, y: undefined, zoom: undefined });
    } catch {
      setError("Couldn’t upload — check your connection and try again.");
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
    }
  };

  return (
    <div ref={box} className="absolute right-2 top-2 z-20">
      <button type="button" onClick={() => setOpen((v) => !v)} title="Banner settings" aria-label="Banner settings"
        className="flex h-8 w-8 items-center justify-center rounded-full bg-white/90 shadow-sm hover:bg-white" style={{ color: "var(--g-grey-600)" }}>
        <Icon name="gear" />
      </button>
      {open && (
        <div className="absolute right-0 mt-1 w-64 space-y-3 rounded-lg border bg-white p-3 text-sm shadow-lg" style={{ borderColor: "var(--g-grey-300)" }}>
          <div>
            <div className="label mb-1">Header image</div>
            <input ref={file} type="file" accept={BANNER_TYPES.join(",")} className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); }} />
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => file.current?.click()} disabled={busy} className="btn-secondary py-1 text-xs"><Icon name="image" /> {busy ? "Uploading…" : banner?.image ? "Replace image" : "Choose image"}</button>
              {banner?.image && <button type="button" onClick={() => patch({ image: undefined, ratio: undefined, fit: undefined, x: undefined, y: undefined, zoom: undefined })} className="btn-text text-xs">Remove</button>}
            </div>
            {!banner?.image && <p className="mt-1 text-xs" style={{ color: "var(--g-grey-600)" }}>Up to 5 MB.</p>}
          </div>
          {banner?.image && <div className="space-y-2">
            <label className="block"><span className="label">Shape</span>
              <select value={banner.ratio ?? "4/1"} onChange={(e) => patch({ ratio: e.target.value as BannerRatio })} className="input py-1 text-xs">
                {BANNER_RATIOS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </label>
            {banner.ratio !== "original" && <div>
              <span className="label">Fit</span>
              <div className="mt-1 flex overflow-hidden rounded border text-xs" style={{ borderColor: "var(--g-grey-300)" }}>
                {([["cover", "Crop to fill"], ["contain", "Show whole image"]] as const).map(([v, l]) => (
                  <button key={v} type="button" onClick={() => patch({ fit: v })} className="flex-1 px-2 py-1"
                    style={(banner.fit ?? "cover") === v ? { background: "var(--g-purple-soft)", color: "var(--g-purple)", fontWeight: 500 } : undefined}>{l}</button>
                ))}
              </div>
            </div>}
            <label className="block"><span className="label">Zoom {Math.round((banner.zoom ?? 1) * 100)}%</span>
              <input type="range" min={1} max={3} step={0.05} value={banner.zoom ?? 1} onChange={(e) => patch({ zoom: Number(e.target.value) })} className="w-full accent-[var(--g-purple)]" />
            </label>
            <div className="flex items-center justify-between text-xs" style={{ color: "var(--g-grey-600)" }}>
              <span>Drag the banner to move the crop.</span>
              <button type="button" onClick={() => patch({ x: undefined, y: undefined, zoom: undefined })} className="btn-text text-xs">Reset</button>
            </div>
          </div>}
          <div>
            <div className="label mb-1">Banner colour</div>
            <div className="flex flex-wrap gap-1.5">
              {BANNER_COLORS.map((c) => (
                <button key={c} type="button" onClick={() => patch({ color: c === BANNER_COLORS[0] ? undefined : c })} title={c} aria-label={`Colour ${c}`}
                  className="h-6 w-6 rounded-full" style={{ background: c, outline: (banner?.color ?? BANNER_COLORS[0]) === c ? "2px solid var(--g-grey-900)" : undefined, outlineOffset: 2 }} />
              ))}
              <label title="Custom colour" className="relative flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border text-xs" style={{ borderColor: "var(--g-grey-300)" }}>
                +<input type="color" value={banner?.color ?? BANNER_COLORS[0]} onChange={(e) => patch({ color: e.target.value })} className="absolute inset-0 cursor-pointer opacity-0" />
              </label>
            </div>
          </div>
          {error && <p className="text-xs" style={{ color: "var(--g-red)" }}>{error}</p>}
          <p className="text-xs" style={{ color: "var(--g-grey-600)" }}>Click Save to keep changes.</p>
        </div>
      )}
    </div>
  );
}

function merge(banner: FormBanner | null, p: Partial<FormBanner>): FormBanner | null {
  const next: FormBanner = { ...banner, ...p };
  for (const k of Object.keys(next) as (keyof FormBanner)[]) if (next[k] === undefined || next[k] === "") delete next[k];
  return next.color || next.image ? next : null;
}

/** The banner image in the editor: drag it to choose which part stays in view. */
export function BannerImageEditor({ banner, onChange }: { banner: FormBanner | null; onChange: (b: FormBanner | null) => void }) {
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!banner?.image || e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    const { width, height } = el.getBoundingClientRect();
    const start = { px: e.clientX, py: e.clientY, x: banner.x ?? 50, y: banner.y ?? 50 };
    const clamp = (v: number) => Math.min(100, Math.max(0, v));
    // Moving the image right shows more of its left side, so the focus point moves left.
    const move = (ev: PointerEvent) => onChange(merge(banner, {
      x: clamp(start.x - ((ev.clientX - start.px) / width) * 100),
      y: clamp(start.y - ((ev.clientY - start.py) / height) * 100),
    }));
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return <div data-banner-drag><FormBannerImage banner={banner} onPointerDown={onPointerDown} className="cursor-move touch-none" /></div>;
}
