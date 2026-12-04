// Prepares a story photo for the 1080x1350 cover without blurry upscaling.
// - Big portrait-ish photos fill the whole cover ("bleed"), smart-cropped.
// - Landscape or small photos keep their own shape across the top, laid over a blurred, darkened
//   copy of themselves that fills the rest of the cover. No more dead black band between the photo
//   and the headline, and a 1200x630 press shot is not blown up 2-3x to fill 1350px.
// - Dark or flat photos get an exposure and contrast lift so the cover reads on a phone.
// Any upscale uses Lanczos with light sharpening.
import path from "node:path";
import sharp from "sharp";

export type PreparedPhoto = { file: string; mode: "bleed" | "framed"; height: number; scale: number };

const W = 1080, H = 1350;
const MIN_FRAMED_H = 780;
const MAX_FRAMED_H = 960;
const FEATHER = 220; // px of soft blend from the sharp photo into its blurred backdrop

// Exposure: lift dark photos (club shots are often near-black) and stretch flat ones, gently.
async function tone(src: string): Promise<sharp.Sharp> {
  const st = await sharp(src).rotate().stats();
  const [r, g, b] = st.channels;
  const mean = 0.2126 * r.mean + 0.7152 * g.mean + 0.0722 * (b?.mean ?? g.mean);
  let img = sharp(src).rotate();
  // The cover's CSS grade adds contrast and saturation on top, so keep this subtle: lift the shadows
  // (gamma) rather than the whole image, and calm the colour of very dark, neon-lit shots.
  if (mean < 80) {
    const g = Math.min(1.8, 1 + (80 - mean) / 60);
    img = img.gamma(2.2, 2.2 / g).modulate({ brightness: Math.min(1.25, 1 + (80 - mean) / 200), saturation: 0.85 });
  }
  const spread = (r.max - r.min + g.max - g.min) / 2;
  if (spread < 180) img = img.normalise({ lower: 0.5, upper: 99.5 });
  return img;
}

export async function preparePhoto(src: string): Promise<PreparedPhoto | undefined> {
  try {
    const meta = await sharp(src).rotate().metadata();
    const w = meta.autoOrient?.width ?? meta.width ?? 0, h = meta.autoOrient?.height ?? meta.height ?? 0;
    if (!w || !h) return;
    const out = path.join(path.dirname(src), `${path.parse(src).name}.prepared.jpg`);
    const toned = await (await tone(src)).toBuffer();

    // Full bleed only when it costs (almost) no upscaling.
    const bleedScale = Math.max(W / w, H / h);
    if (bleedScale <= 1.15) {
      await sharp(toned)
        .resize(W, H, { fit: "cover", position: sharp.strategy.attention, kernel: "lanczos3" })
        .sharpen(bleedScale > 1 ? { sigma: 0.7 } : undefined)
        .jpeg({ quality: 95, chromaSubsampling: "4:4:4" })
        .toFile(out);
      return { file: out, mode: "bleed", height: H, scale: bleedScale };
    }

    // Framed: the photo at its own shape on top, over a blurred copy of itself.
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
    const back = await sharp(toned)
      .resize(Math.round(W / 4), Math.round(H / 4), { fit: "cover", position: "centre" })
      .blur(12)
      .modulate({ brightness: 0.42, saturation: 0.9 })
      .resize(W, H, { kernel: "cubic" })
      .toBuffer();
    await sharp(back)
      .composite([{ input: faded, top: 0, left: 0 }])
      .jpeg({ quality: 95, chromaSubsampling: "4:4:4" })
      .toFile(out);
    // The composite fills the cover, so the template treats it as full bleed.
    return { file: out, mode: "bleed", height: H, scale };
  } catch (e) {
    console.warn(`  [img] could not prepare photo: ${(e as Error).message}`);
    return;
  }
}
