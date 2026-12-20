import { z } from "zod";

export const ASSET_FILE_URL = "/api/assets/file";
export const ASSET_FILE_LIMIT = 32 * 1024 * 1024;
export const ASSET_FILE_FORMAT = "ai-comic-asset-library";

const jsonObjectZ = z
  .record(z.string(), z.unknown())
  .refine((value) => JSON.stringify(value).length <= 50_000, "设定过长");
const assetImageZ = z.object({
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  data: z
    .string()
    .min(4)
    .max(28_000_000)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
});
const variantZ = z.object({
  role: z.enum(["base", "derived"]),
  name: z.string().trim().min(1).max(120),
  axes: jsonObjectZ,
  image: assetImageZ.optional(),
});
const assetZ = z.object({
  kind: z.enum(["character", "location", "prop"]),
  name: z.string().trim().min(1).max(120),
  definition: jsonObjectZ,
  variants: z
    .array(variantZ)
    .min(1)
    .max(100)
    .refine(
      (variants) =>
        variants[0]?.role === "base" &&
        variants.slice(1).every(({ role }) => role === "derived"),
      "资产需要唯一的主参考"
    ),
});
export const AssetFileZ = z.object({
  format: z.literal(ASSET_FILE_FORMAT),
  version: z.literal(1),
  assets: z.array(assetZ).min(1).max(200),
});

export type AssetFile = z.infer<typeof AssetFileZ>;
