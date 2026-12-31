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
  const [r, g = r, b] = st.channels; // a black-and-white file has one channel
  const mean = 0.2126 * r.mean + 0.7152 * g.mean + 0.0722 * (b?.mean ?? g.mean);
  let img = sharp(src).rotate().toColourspace("srgb");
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

// A photo `height` px tall at the top of a width x full canvas, feathered into its own mirror image below,
// heavily blurred and darkened. Because the backdrop continues the photo's bottom edge, the feather has no
// seam (a centre-cropped copy put the photo's bright spots in the wrong place and they showed through as a band).
async function overBlur(front: Buffer, width: number, full: number, height: number): Promise<Buffer> {
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">` +
      `<stop offset="0" stop-color="#fff"/><stop offset="${((height - FEATHER) / height).toFixed(3)}" stop-color="#fff"/><stop offset="1" stop-color="#000"/>` +
      `</linearGradient></defs><rect width="${width}" height="${height}" fill="url(#g)"/></svg>`,
  );
  const alpha = await sharp(mask).extractChannel(0).raw().toBuffer();
  const rgb = await sharp(front).removeAlpha().raw().toBuffer();
  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0, j = 0; i < width * height; i++, j += 3) {
    rgba[i * 4] = rgb[j]; rgba[i * 4 + 1] = rgb[j + 1]; rgba[i * 4 + 2] = rgb[j + 2]; rgba[i * 4 + 3] = alpha[i];
  }
  const faded = await sharp(rgba, { raw: { width, height, channels: 4 } }).png().toBuffer();
  // Mirror down to the bottom of the canvas (a mirror can be at most as tall as what it reflects, so in steps).
  let mirrored = await sharp(front).removeAlpha().png().toBuffer();
  for (let have = height; have < full; ) {
    const add = Math.min(full - have, have);
    mirrored = await sharp(mirrored).extend({ bottom: add, extendWith: "mirror" }).png().toBuffer();
    have += add;
  }
  const back = await sharp(mirrored)
    .resize(Math.round(width / 4), Math.round(full / 4), { fit: "fill" })
    .blur(18)
    .modulate({ brightness: 0.45, saturation: 0.9 })
    .resize(width, full, { kernel: "cubic" })
    .toBuffer();
  return sharp(back).composite([{ input: faded, top: 0, left: 0 }]).png().toBuffer();
}

// focus: where the person is, as fractions of the photo's width and height, for a photo whose automatic crop goes
// for the stage lights instead (looked at once by eye, state/spotlight.json). zoom: how much closer to come.
export type Focus = { x: number; y: number; zoom?: number };
export async function preparePhoto(src: string, focus?: Focus): Promise<PreparedPhoto | undefined> {
  try {
    const meta = await sharp(src).rotate().metadata();
    let w = meta.autoOrient?.width ?? meta.width ?? 0, h = meta.autoOrient?.height ?? meta.height ?? 0;
    if (!w || !h) return;
    const out = outFile(src, "prepared");
    let toned = await (await tone(src)).toBuffer();
    if (focus) {
      const k = Math.min(w / W, h / H) / (focus.zoom ?? 1), cw = Math.round(W * k), ch = Math.round(H * k);
      // The face sits a little above the middle: the headline covers the lower half.
      const left = Math.round(Math.max(0, Math.min(w - cw, focus.x * w - cw / 2))), top = Math.round(Math.max(0, Math.min(h - ch, focus.y * h - ch * 0.36)));
      toned = await sharp(toned).extract({ left, top, width: cw, height: ch }).toBuffer();
      [w, h] = [cw, ch];
    }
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
      .resize(W, height, { fit: "cover", position: focus ? "top" : sharp.strategy.attention, kernel: "lanczos3" })
      .sharpen(scale > 1.05 ? { sigma: Math.min(1.2, 0.5 + (scale - 1) * 0.6) } : undefined)
      .toBuffer();
    const layout = await overBlur(front, W, H, height);
    // The composite fills the cover, so the templates treat it as full bleed.
    return done(layout, "bleed", scale);
  } catch (e) {
    console.warn(`  [img] could not prepare photo: ${(e as Error).message}`);
    return;
  }
}

// A wide cut of an upright or square photo. sharp's attention goes for bare arms, T-shirts and mixers, and the
// "This week" cover of 28 December 2026 came out without a head. In an upright photo of a person the face is near
// the top, so the cut never starts lower than 10% of the way down (compared by eye on 57 artists' photos).
const LOWEST_START = 0.1;
async function cutWide(img: Buffer, width: number, height: number): Promise<Buffer> {
  const { width: w = 0, height: h = 0 } = await sharp(img).metadata();
  const auto = await sharp(img).resize(width, height, { fit: "cover", position: sharp.strategy.attention, kernel: "lanczos3" }).toBuffer({ resolveWithObject: true });
  const full = Math.round((h * width) / w);
  const start = -(auto.info.cropOffsetTop ?? 0), highest = Math.round(LOWEST_START * full);
  if (w / h > 1.15 || full <= height || start <= highest) return auto.data;
  return sharp(img).resize(width, full, { fit: "fill", kernel: "lanczos3" }).extract({ left: 0, top: Math.min(highest, full - height), width, height }).toBuffer();
}

// A photo cropped to a banner (the strip across the top of a guide's cover), with the same tone and finish.
export async function prepareBanner(src: string, width = W, height = 600, tag = "banner"): Promise<string | undefined> {
  try {
    const out = outFile(src, tag);
    const toned = await (await tone(src)).toBuffer();
    const cropped = await cutWide(toned, width, height);
    fs.writeFileSync(out, await finish(cropped, width, height));
    return out;
  } catch (e) {
    console.warn(`  [img] could not prepare banner: ${(e as Error).message}`);
    return;
  }
}

// Where the subject is, as a fraction of the photo's width and height. sharp's attention crop only reports
// the axis it cuts along, so it is asked twice: for the most interesting column, then for the most
// interesting band of that column.
async function focalPoint(img: Buffer, w: number, h: number): Promise<{ x: number; y: number }> {
  const k = 480 / Math.max(w, h);
  const sw = Math.max(40, Math.round(w * k)), sh = Math.max(40, Math.round(h * k));
  const small = await sharp(img).resize(sw, sh, { fit: "fill" }).toBuffer();
  const cw = Math.round(sw * 0.4), ch = Math.round(sh * 0.4);
  const a = await sharp(small).resize(cw, sh, { fit: "cover", position: sharp.strategy.attention }).toBuffer({ resolveWithObject: true });
  const left = Math.max(0, Math.min(sw - cw, -(a.info.cropOffsetLeft ?? -(sw - cw) / 2)));
  const column = await sharp(small).extract({ left, top: 0, width: cw, height: sh }).toBuffer();
  const b = await sharp(column).resize(cw, ch, { fit: "cover", position: sharp.strategy.attention }).toBuffer({ resolveWithObject: true });
  const top = Math.max(0, Math.min(sh - ch, -(b.info.cropOffsetTop ?? -(sh - ch) / 2)));
  return { x: (left + cw / 2) / sw, y: (top + ch / 2) / sh };
}

// A photo for a reel (1080x1920). The photo plays in a window across the top of the frame, `height` px
// tall, and runs into `back`, a small blurred copy that fills the frame behind the text. fx, fy: where the
// subject sits in the window. maxZoom: how far the camera may cut in before the photo goes soft.
// FACE_BAND: in a 4:5 or square photo of a person the face is hardly ever lower than this, as a fraction of the
// height (compared by eye on 36 photos). Taller photos are left alone: there the artist can stand low in the frame.
const FACE_BAND = 0.36;
export type ReelPhoto = { file: string; back: string; height: number; fx: number; fy: number; maxZoom: number };
const RW = 1080, RH = 1920;

// A wide or square photo keeps most of its width: a 9:16 cut of a landscape shot is one face, badly cropped.
// It starts as wide as it can and the camera does the cutting in. Only a tall photo fills the whole frame.
// window: force the window's height (a round-up cuts every story's photo to the same window).
export async function prepareReelPhoto(src: string, window?: number): Promise<ReelPhoto | undefined> {
  try {
    const toned = await (await tone(src)).toBuffer();
    const meta = await sharp(toned).metadata();
    const w = meta.width ?? 0, h = meta.height ?? 0;
    if (!w || !h) return;
    const f = await focalPoint(toned, w, h);
    if (w / h >= 0.7 && w / h <= 1.15) f.y = Math.min(f.y, FACE_BAND); // see LOWEST_START: the attention crop likes T-shirts and arms
    const px = (0.75 * f.x + 0.125) * w, py = f.y * h; // pulled a little to the centre: the estimate is rough
    const tall = !window && w / h <= 0.65;
    // Window height: the photo's own shape, between a floor (less for a small photo, which must not be blown up) and a ceiling.
    const height = window ?? (tall ? RH : Math.round(Math.min(1250, Math.max((RW * h) / w, Math.min(1150, Math.max(720, 1.25 * h))))));
    const scale = Math.max(RW / w, height / h); // frame px per photo px
    const cw = Math.min(w, RW / scale), ch = Math.min(h, height / scale);
    const left = Math.round(Math.max(0, Math.min(w - cw, px - cw / 2)));
    const top = Math.round(Math.max(0, Math.min(h - ch, py - (tall ? 0.36 : 0.45) * ch)));
    // A wide photo has room to cut in on. A portrait is usually a close-up already: cutting in further is an eye and a nose.
    const closeUp = Math.min(2, Math.max(1.3, 1.3 + (w / h - 0.8) * 1.75));
    const k = Math.min(2, Math.max(1, 1 / scale));
    const W2 = Math.round((RW * k) / 2) * 2, H2 = Math.round((height * k) / 2) * 2;
    const cut = sharp(toned).extract({ left, top, width: Math.min(w - left, Math.round(cw)), height: Math.min(h - top, Math.round(ch)) });
    const file = outFile(src, "reel"), back = outFile(src, "reel-back");
    const big = await cut.clone().resize(W2, H2, { fit: "fill", kernel: "lanczos3" }).sharpen(scale > 1.05 ? { sigma: Math.min(1.2, 0.5 + (scale - 1) * 0.6) } : undefined).toBuffer();
    fs.writeFileSync(file, await finish(big, W2, H2));
    await cut.clone().resize(270, 480, { fit: "cover" }).blur(5).jpeg({ quality: 85 }).toFile(back);
    return { file, back, height, fx: Math.round((px - left) * scale), fy: Math.round((py - top) * scale), maxZoom: Math.min(closeUp, Math.max(1.12, 1.45 / scale)) };
  } catch (e) {
    console.warn(`  [img] could not prepare reel photo: ${(e as Error).message}`);
    return;
  }
}
