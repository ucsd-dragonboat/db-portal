/** Form banner (migration 0049): a colour for the title card's top band and/or an image above it. */
export type FormBanner = {
  color?: string; image?: string;
  /** Banner shape; "original" keeps the image's own shape. Default 4:1. */
  ratio?: BannerRatio;
  /** "cover" crops to fill the shape (default); "contain" shows the whole image with the band colour behind. */
  fit?: "cover" | "contain";
  /** Which part of the image stays in view when cropping, in % (default 50/50 = centre). */
  x?: number; y?: number;
  /** Zoom in on that point, 1–3 (default 1). */
  zoom?: number;
};
export const BANNER_RATIOS = [
  { value: "4/1", label: "Wide (4:1)" },
  { value: "3/1", label: "3:1" },
  { value: "5/2", label: "5:2" },
  { value: "2/1", label: "2:1" },
  { value: "16/9", label: "16:9" },
  { value: "original", label: "Original shape" },
] as const;
export type BannerRatio = (typeof BANNER_RATIOS)[number]["value"];

export const BANNER_BUCKET = "form-banners";
export const BANNER_MAX_BYTES = 5 * 1048576;
export const BANNER_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
/** Google Forms' theme colours. */
export const BANNER_COLORS = ["#673ab7", "#db4437", "#e91e63", "#3f51b5", "#4285f4", "#03a9f4", "#00bcd4", "#ff5722", "#ff9800", "#009688", "#4caf50", "#607d8b"];

const HEX = /^#[0-9a-f]{6}$/i;

/** Public URL of a stored banner image. */
export const bannerUrl = (path: string) => `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/${BANNER_BUCKET}/${path}`;

/** Keeps only a valid colour and an image path inside the team's own folder; null when nothing is left. */
export function cleanBanner(b: unknown, orgId: string): FormBanner | null {
  if (!b || typeof b !== "object") return null;
  const { color, image } = b as Record<string, unknown>;
  const out: FormBanner = {};
  if (typeof color === "string" && HEX.test(color)) out.color = color.toLowerCase();
  if (typeof image === "string" && image.startsWith(`${orgId}/`) && !image.includes("..")) out.image = image;
  if (out.image) {
    const { ratio, fit, x, y, zoom } = b as Record<string, unknown>;
    if (BANNER_RATIOS.some((r) => r.value === ratio) && ratio !== "4/1") out.ratio = ratio as BannerRatio;
    if (fit === "contain") out.fit = "contain";
    const pct = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(Math.min(100, Math.max(0, v))) : 50);
    if (pct(x) !== 50) out.x = pct(x);
    if (pct(y) !== 50) out.y = pct(y);
    if (typeof zoom === "number" && Number.isFinite(zoom) && zoom > 1) out.zoom = Math.round(Math.min(3, zoom) * 100) / 100;
  }
  return out.color || out.image ? out : null;
}
