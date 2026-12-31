"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import Icon from "@/components/icon";
import { BANNER_BUCKET, BANNER_COLORS, BANNER_MAX_BYTES, BANNER_TYPES, type FormBanner } from "@/lib/form-banner";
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
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const patch = (p: Partial<FormBanner>) => {
    const next = { ...banner, ...p };
    if (!next.color) delete next.color;
    if (!next.image) delete next.image;
    onChange(next.color || next.image ? next : null);
  };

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
      patch({ image: t.path });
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
              {banner?.image && <button type="button" onClick={() => patch({ image: undefined })} className="btn-text text-xs">Remove</button>}
            </div>
            <p className="mt-1 text-xs" style={{ color: "var(--g-grey-600)" }}>Wide images work best (about 4:1). Up to 5 MB.</p>
          </div>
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
