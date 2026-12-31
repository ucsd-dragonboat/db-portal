import { bannerUrl, type FormBanner } from "@/lib/form-banner";

/** The banner image above a form's title card (Google Forms' header image), if any,
 * in the shape, fit, crop position and zoom the admin picked. */
export function FormBannerImage({ banner, onPointerDown, className = "" }: {
  banner: FormBanner | null | undefined;
  /** Editor only: drag the image to move the crop. */
  onPointerDown?: (e: React.PointerEvent<HTMLDivElement>) => void; className?: string;
}) {
  if (!banner?.image) return null;
  const original = banner.ratio === "original";
  const pos = `${banner.x ?? 50}% ${banner.y ?? 50}%`;
  const zoom = banner.zoom ?? 1;
  return (
    <div onPointerDown={onPointerDown} className={`overflow-hidden rounded-lg ${className}`}
      style={{ aspectRatio: original ? undefined : (banner.ratio ?? "4/1").replace("/", " / "), background: banner.fit === "contain" ? banner.color ?? "var(--g-purple)" : undefined }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- Supabase public URL, no next/image remote config */}
      <img src={bannerUrl(banner.image)} alt="" draggable={false}
        className={`block w-full select-none ${original ? "h-auto" : "h-full"}`}
        style={{ objectFit: original ? undefined : banner.fit ?? "cover", objectPosition: pos, transform: zoom > 1 ? `scale(${zoom})` : undefined, transformOrigin: pos }} />
    </div>
  );
}

/** Style for the title card: its top band takes the banner colour. */
export const bannerBand = (banner: FormBanner | null | undefined) => (banner?.color ? { borderTopColor: banner.color } : undefined);
