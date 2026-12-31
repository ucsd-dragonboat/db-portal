import { bannerUrl, type FormBanner } from "@/lib/form-banner";

/** The banner image above a form's title card (Google Forms' header image), if any. */
export function FormBannerImage({ banner }: { banner: FormBanner | null | undefined }) {
  if (!banner?.image) return null;
  // eslint-disable-next-line @next/next/no-img-element -- Supabase public URL, no next/image remote config
  return <img src={bannerUrl(banner.image)} alt="" className="block w-full rounded-lg object-cover" style={{ aspectRatio: "4 / 1" }} />;
}

/** Style for the title card: its top band takes the banner colour. */
export const bannerBand = (banner: FormBanner | null | undefined) => (banner?.color ? { borderTopColor: banner.color } : undefined);
