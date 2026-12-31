/** Form banner (migration 0049): a colour for the title card's top band and/or an image above it. */
export type FormBanner = { color?: string; image?: string };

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
  return out.color || out.image ? out : null;
}
