// Prepares a photo for a HARDMAG cover. One finishing recipe for every photo we publish, so stills,
// motion covers and guides all carry the same look:
// - Layout: big portrait-ish photos fill the 1080x1350 cover, smart-cropped. Landscape or small photos
//   keep their own shape across the top and fade into a blurred, darkened mirror of themselves, so a
//   1200x630 press shot is not blown up 2-3x and there is no dead black band above the headline.
// - Tone: dark or flat photos get a shadow lift so the cover reads on a phone.
// - Finish: a light contrast curve, natural colour and a fine film grain. The grain hides upscaling
//   softness and JPEG blocks, which is what made mixed-quality press photos look cheap side by side.
// The finish is baked into the file (no CSS filter), so the video cover matches the still exactly.
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { PATHS } from "./config.ts";

// top / bottom: how bright the photo is behind the stamp and behind the headline (0 = black, 1 = white).
// The templates use them to set how strong the text scrims need to be.
export type PreparedPhoto = { file: string; mode: "bleed" | "framed"; height: number; scale: number; top: number; bottom: number };

const W = 1080, H = 1350;
// Prepared files go to the scratch folder, never next to the source (library photos live in the repo).
const outFile = (src: string, tag: string) => {
  const dir = path.join(PATHS.tmp, "img");
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${path.parse(src).name}.${tag}.jpg`);
};
const MIN_FRAMED_H = 780;
const MAX_FRAMED_H = 960;
const FEATHER = 220; // px of soft blend from the sharp photo into its blurred backdrop

// Exposure: lift dark photos (club shots are often near-black) and stretch flat ones, gently.
async function tone(src: string): Promise<sharp.Sharp> {
  const st = await sharp(src).rotate().stats();
  const [r, g, b] = st.channels;
  const mean = 0.2126 * r.mean + 0.7152 * g.mean + 0.0722 * (b?.mean ?? g.mean);
  let img = sharp(src).rotate();
  // Lift the shadows (gamma) rather than the whole image, and calm the colour of very dark, neon-lit shots.
  // Kept gentle on purpose: a club photo should still look like night, and a hard lift posterises.
  if (mean < 70) {
    const k = Math.min(1.5, 1 + (70 - mean) / 80);
    img = img.gamma(2.2, 2.2 / k).modulate({ brightness: Math.min(1.15, 1 + (70 - mean) / 300), saturation: 0.92 });
  }
  const spread = (r.max - r.min + g.max - g.min) / 2;
  if (spread < 180) img = img.normalise({ lower: 0.5, upper: 99.5 });
  return img;
}

// The HARDMAG finish: contrast curve around mid-grey, natural colour, fine monochrome grain.
const CONTRAST = 1.07;
const GRAIN = 11; // gaussian sigma of the grain layer (0-255), blended as overlay
async function finish(img: Buffer, w: number, h: number): Promise<Buffer> {
  const grain = await sharp({ create: { width: w, height: h, channels: 3, background: { r: 128, g: 128, b: 128 }, noise: { type: "gaussian", mean: 128, sigma: GRAIN } } })
    .greyscale()
    .toColourspace("srgb")
    .png()
    .toBuffer();
  const graded = await sharp(img)
    .removeAlpha()
    .linear(CONTRAST, 128 * (1 - CONTRAST))
    .modulate({ saturation: 1.05 })
    .toBuffer();
  return sharp(graded).composite([{ input: grain, blend: "overlay" }]).jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer();
}

// Mean brightness (0-1) of a horizontal band of a finished image.
async function luma(img: Buffer, top: number, height: number, width: number): Promise<number> {
  // sharp's stats() reads the input image and ignores extract(), so cut the band out first.
  const band = await sharp(img).extract({ left: 0, top, width, height }).greyscale().raw().toBuffer();
  let sum = 0;
  for (let i = 0; i < band.length; i += 16) sum += band[i];
  return sum / Math.ceil(band.length / 16) / 255;
}

export async function preparePhoto(src: string): Promise<PreparedPhoto | undefined> {
  try {
    const meta = await sharp(src).rotate().metadata();
    const w = meta.autoOrient?.width ?? meta.width ?? 0, h = meta.autoOrient?.height ?? meta.height ?? 0;
    if (!w || !h) return;
    const out = outFile(src, "prepared");
    const toned = await (await tone(src)).toBuffer();
    const done = async (layout: Buffer, mode: PreparedPhoto["mode"], scale: number): Promise<PreparedPhoto> => {
      const file = await finish(layout, W, H);
      fs.writeFileSync(out, file);
      return { file: out, mode, height: H, scale, top: await luma(file, 0, 240, W), bottom: await luma(file, 900, 360, W) };
    };

    // Full bleed only when it costs (almost) no upscaling.
    const bleedScale = Math.max(W / w, H / h);
    if (bleedScale <= 1.15) {
      const full = await sharp(toned)
        .resize(W, H, { fit: "cover", position: sharp.strategy.attention, kernel: "lanczos3" })
        .sharpen(bleedScale > 1 ? { sigma: 0.7 } : undefined)
        .toBuffer();
      return done(full, "bleed", bleedScale);
    }

    // The photo at its own shape on top, over a blurred copy of itself.
    const height = Math.min(Math.max(Math.round(h * (W / w)), MIN_FRAMED_H), MAX_FRAMED_H);
    const scale = Math.max(W / w, height / h);
    const front = await sharp(toned)
      .resize(W, height, { fit: "cover", position: sharp.strategy.attention, kernel: "lanczos3" })
      .sharpen(scale > 1.05 ? { sigma: Math.min(1.2, 0.5 + (scale - 1) * 0.6) } : undefined)
      .toBuffer();
    // Alpha mask: opaque, then fading out over the last FEATHER px.
    const mask = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">` +
        `<stop offset="0" stop-color="#fff"/><stop offset="${((height - FEATHER) / height).toFixed(3)}" stop-color="#fff"/><stop offset="1" stop-color="#000"/>` +
        `</linearGradient></defs><rect width="${W}" height="${height}" fill="url(#g)"/></svg>`,
    );
    const alpha = await sharp(mask).extractChannel(0).raw().toBuffer();
    const rgb = await sharp(front).removeAlpha().raw().toBuffer();
    const rgba = Buffer.alloc(W * height * 4);
    for (let i = 0, j = 0; i < W * height; i++, j += 3) {
      rgba[i * 4] = rgb[j]; rgba[i * 4 + 1] = rgb[j + 1]; rgba[i * 4 + 2] = rgb[j + 2]; rgba[i * 4 + 3] = alpha[i];
    }
    const faded = await sharp(rgba, { raw: { width: W, height, channels: 4 } }).png().toBuffer();
    // Backdrop: the photo continued downwards as its own mirror image, heavily blurred and darkened.
    // Because it continues the photo's bottom edge, the feather has no seam (a centre-cropped copy
    // put the photo's bright spots in the wrong place and they showed through as a band).
    const mirrored = await sharp(front).removeAlpha().extend({ bottom: H - height, extendWith: "mirror" }).png().toBuffer();
    const back = await sharp(mirrored)
      .resize(Math.round(W / 4), Math.round(H / 4), { fit: "fill" })
      .blur(18)
      .modulate({ brightness: 0.45, saturation: 0.9 })
      .resize(W, H, { kernel: "cubic" })
      .toBuffer();
    const layout = await sharp(back).composite([{ input: faded, top: 0, left: 0 }]).png().toBuffer();
    // The composite fills the cover, so the templates treat it as full bleed.
    return done(layout, "bleed", scale);
  } catch (e) {
    console.warn(`  [img] could not prepare photo: ${(e as Error).message}`);
    return;
  }
}

// A photo cropped to a banner (the strip across the top of a guide's cover), with the same tone and finish.
export async function prepareBanner(src: string, width = W, height = 600, tag = "banner"): Promise<string | undefined> {
  try {
    const out = outFile(src, tag);
    const toned = await (await tone(src)).toBuffer();
    const cropped = await sharp(toned).resize(width, height, { fit: "cover", position: sharp.strategy.attention, kernel: "lanczos3" }).toBuffer();
    fs.writeFileSync(out, await finish(cropped, width, height));
    return out;
  } catch (e) {
    console.warn(`  [img] could not prepare banner: ${(e as Error).message}`);
    return;
  }
}

// A photo cropped to 9:16 for a reel, a fifth larger than the frame so it can push in without going soft.
export const prepareVertical = (src: string) => prepareBanner(src, 1296, 2304, "vertical");
