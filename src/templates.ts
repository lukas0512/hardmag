// HTML templates for every HARDMAG visual. Rendered to JPEG/PNG by render.ts.
// Look v3: full-bleed photo, white HARDMAG stamp with catalog number, crop marks,
// heavy caps headlines with the key name in thin italic, level meter.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT, BRAND } from "./config.ts";

// film: moving background of an animated slide (a clip of ours, played by render.ts into #film). `beat`: the clip is
// one hit, played again on every beat, that many seconds apart.
export type Slide = { html: string; width: number; height: number; name: string; transparent?: boolean; film?: { file: string; beat?: number } };

export type PostContent = {
  slug: string;
  kicker: string;          // e.g. NEWS, LINEUP, RELEASE, CLUB CULTURE
  headline: string;        // short, punchy
  highlight: string[];     // words of the headline set in thin italic
  body: string[];          // 2-4 short paragraphs for the story slide
  source: string;          // publication name
  date: Date;
  issue?: number;          // catalog number: HM.0001
  points?: { title: string; text: string }[]; // extra carousel slides (why it matters, what's next)
  imagePath?: string;      // local file (already sized by photo.ts); absent -> typographic cover
  photoMode?: "bleed" | "framed"; // kept for older callers: photo.ts now always returns a full cover
  photoHeight?: number;
  photoTone?: { top: number; bottom: number }; // brightness (0-1) behind the stamp and behind the headline
};

const css = pathToFileURL(`${ROOT}/brand/brand.css`).href;

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const fmtDate = (d: Date) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
const dotDate = (d: Date) =>
  `${String(d.getUTCDate()).padStart(2, "0")}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.${d.getUTCFullYear()}`;
export const catalog = (n?: number) => (n ? `HM.${String(n).padStart(4, "0")}` : "HM.----");

const site = () => BRAND.site.replace(/^https?:\/\//, "").replace(/\/$/, "");

export const stamp = (issue?: number, label = "News") =>
  `<span class="stamp"><span class="w">${esc(BRAND.name.toUpperCase())}</span><span class="n mono"><span>${catalog(issue)}</span><span>${esc(label)}</span></span></span>`;

const crop = `<div class="crop"><i></i><i></i><i></i><i></i></div>`;

// Level meter = where you are in the carousel: it fills up as you swipe and is full on the last slide.
// (It used to follow the catalog number, which told the reader nothing.) Single images show it full.
const meter = (index = 1, total = 1) => {
  const on = Math.max(1, Math.round((Math.min(index, total) / total) * 12));
  return `<span class="meter">${Array.from({ length: 12 }, (_, i) => `<b class="${i < on ? "on" : ""}"></b>`).join("")}</span>`;
};

// The section printed on the stamp. The kicker above the headline carries the topic.
const sectionOf = (kicker: string) => (/SPOTLIGHT|DID YOU KNOW/i.test(kicker) ? "Feature" : "News");

// Text slides share one fine grid, so every page of a carousel sits on the same paper.
const gridBg = "body{background-image:linear-gradient(rgba(244,244,242,.05) 1px,transparent 1px),linear-gradient(90deg,rgba(244,244,242,.05) 1px,transparent 1px);background-size:90px 90px}";
// Guides, agenda stories and "by numbers" are lists, with no photo of their own: they sit on one of our own dark
// textures (backdrops/, black and white, no people, made with AI in December 2026). News slides never use them: a
// picture there has to show the story. `n` moves to the next texture, so no two slides in a row share one; `dim` is
// how much black goes over it (a dense list needs more). Without the folder it is the plain grid, as before.
const BACKDROPS = path.join(ROOT, "backdrops");
const backdrops = fs.existsSync(BACKDROPS) ? fs.readdirSync(BACKDROPS).filter((f) => f.endsWith(".jpg")).sort() : [];
const seedOf = (key: string) => [...key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const veil = (dim: number) => `linear-gradient(180deg,rgba(11,11,12,${dim + 0.12}) 0,rgba(11,11,12,${dim}) 45%,rgba(11,11,12,${dim}) 78%,rgba(11,11,12,${dim + 0.2}) 100%)`;
const paper = (key: string, n: number, dim = 0.5) => {
  if (!backdrops.length) return gridBg;
  const file = pathToFileURL(path.join(BACKDROPS, backdrops[(seedOf(key) + n) % backdrops.length])).href;
  return `body{background:${veil(dim)},url("${file}") 50% 50%/cover no-repeat #0b0b0c}`;
};
// The same idea for animated slides: a dark clip of ours moving behind the list (backdrops/*.mp4, 9:16, at least as
// long as a story). A name ending in "-beat" is a single hit (a loudspeaker), replayed on every beat of the music.
// The still texture stays underneath: it is what shows if the clip can't be read.
const films = fs.existsSync(BACKDROPS) ? fs.readdirSync(BACKDROPS).filter((f) => f.endsWith(".mp4")).sort() : [];
const filmFor = (key: string, n: number, beat: number): Slide["film"] => {
  if (!films.length) return;
  const f = films[(seedOf(key) + n) % films.length];
  return { file: path.join(BACKDROPS, f), ...(f.endsWith("-beat.mp4") ? { beat } : {}) };
};
const filmLayer = `<div id="film"><img alt=""><i></i></div>`;
const filmCss = (dim: number) => `
  body{isolation:isolate}#film{display:none;position:absolute;inset:0;z-index:-1;overflow:hidden;background:#0b0b0c}#film img{width:100%;height:100%;object-fit:cover;display:block}#film i{position:absolute;inset:0;background:${veil(dim)}}`;
// Where the content of a text slide starts, the same on every slide.
const TOP = 290;
// Text scrims over a photo, as strong as the photo needs: a bright photo gets more, a dark one less.
const shadeOf = (tone?: { top: number; bottom: number }, from = 60) => {
  const t = tone ?? { top: 0.35, bottom: 0.35 };
  const a = (x: number) => Math.min(0.97, x).toFixed(2);
  return `linear-gradient(180deg,rgba(11,11,12,${a(0.2 + 0.42 * t.top)}) 0%,rgba(11,11,12,0) 22%,rgba(11,11,12,0) ${Math.round(from - 12 * t.bottom)}%,rgba(11,11,12,${a(0.5 + 0.4 * t.bottom)}) ${from + 12}%,rgba(11,11,12,${a(0.84 + 0.12 * t.bottom)}) ${from + 26}%,rgba(11,11,12,.97) 100%)`;
};

// Highlighted words (the key name) are set in thin italic.
export function paintHeadline(headline: string, highlight: string[]): string {
  const norm = (w: string) => w.toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
  const marks = new Set(highlight.flatMap((h) => h.split(/\s+/)).map(norm));
  return headline
    .split(/\s+/)
    .map((w) => (marks.has(norm(w)) ? `<span class="hl">${esc(w)}</span>` : esc(w)))
    .join(" ")
    .replace(/<\/span> <span class="hl">/g, " ");
}

// Shrinks every [data-fit] element until it fits its data-max height.
const fitScript = `
<script>
document.fonts.ready.then(() => {
  for (const el of document.querySelectorAll('[data-fit]')) {
    const max = +el.dataset.max, min = +el.dataset.min;
    let size = parseFloat(getComputedStyle(el).fontSize);
    while (el.scrollHeight > max && size > min) { size -= 2; el.style.fontSize = size + 'px'; }
  }
  document.body.dataset.ready = '1';
});
</script>`;

const page = (body: string, extraCss: string, h: number) => `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="${css}"><style>.top-right,.kick{color:#f4f4f2!important;text-shadow:0 1px 3px rgba(0,0,0,.7),0 2px 18px rgba(0,0,0,.6)}.kick *{color:inherit!important}html,body{height:${h}px;overflow:hidden;position:relative}${extraCss}</style></head>
<body>${body}${fitScript}</body></html>`;

const frameCss = `
  .top-left{position:absolute;top:80px;left:var(--frame);z-index:2}
  .top-right{position:absolute;top:80px;right:var(--frame);padding:12px 12px 9px;font-size:19px;text-align:right;line-height:1.4;z-index:2}
  .top-right.plate{background:rgba(11,11,12,.82);text-shadow:none}
  .kick{display:inline-flex;align-items:center;gap:10px;font-size:21px;margin-bottom:22px}
  .kick::before{content:"";width:12px;height:12px;background:var(--white)}
  .row{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:24px;margin-top:30px;padding-top:18px;border-top:2px solid rgba(244,244,242,.5);font-size:17px}
  .row>:last-child{text-align:right}
  .row>span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`;

/* ---------- Slide 1: cover ---------- */
// overlay: renders everything except the photo, on a transparent page (the video's top layer).
export function cover(p: PostContent, total: number, overlay = false): Slide {
  const hasImg = Boolean(p.imagePath);
  const bg = hasImg
    ? `${overlay ? "" : `<img class="ph" src="${pathToFileURL(p.imagePath!).href}">`}<div class="shade"></div>`
    : `<div class="type-bg"></div>`;
  const body = `
  ${bg}${crop}
  <div class="top-left">${stamp(p.issue, sectionOf(p.kicker))}</div>
  <div class="top-right mono${hasImg ? " plate" : ""}">${dotDate(p.date)}${total > 1 ? `<br>1 / ${total}` : ""}</div>
  <section>
    <div class="mono kick">${esc(p.kicker)}</div>
    <h1 class="head headline" data-fit data-max="${hasImg ? 300 : 760}" data-min="48">${paintHeadline(p.headline, p.highlight)}</h1>
    <div class="mono row"><span>${esc(BRAND.handle)}</span>${meter(1, total)}<span>${total > 1 ? "Swipe →" : `Full story → ${esc(site())}`}</span></div>
  </section>`;
  const extra = `${frameCss}
  .ph{position:absolute;inset:0;width:1080px;height:1350px;object-fit:cover;object-position:50% 30%}
  .shade{position:absolute;inset:0;background:${shadeOf(p.photoTone)}}
  .type-bg{position:absolute;inset:0;background:var(--black);background-image:linear-gradient(rgba(244,244,242,.05) 1px,transparent 1px),linear-gradient(90deg,rgba(244,244,242,.05) 1px,transparent 1px);background-size:90px 90px}
  section{position:absolute;left:var(--frame);right:var(--frame);bottom:92px}
  .headline{font-size:${hasImg ? 76 : 140}px;max-height:${hasImg ? 300 : 760}px}
  ${overlay ? "html,body{background:transparent!important}" : ""}`;
  return { html: page(body, extra, 1350), width: 1080, height: 1350, name: overlay ? `${p.slug}-overlay` : `${p.slug}-1`, transparent: overlay };
}

// Footer of an inside slide: the same three slots on every page (handle, progress, what to do next).
const footer = (index: number, total: number, last = `Full story → ${esc(site())}`) =>
  `<footer class="mono row"><span>${esc(BRAND.handle)}</span>${meter(index, total)}<span>${index < total ? "Swipe →" : last}</span></footer>`;
const footerCss = `footer.row{position:absolute;left:var(--frame);right:var(--frame);bottom:92px;margin:0}`;

/* ---------- Slide 2: the story ---------- */
// The headline is on the cover, so it isn't repeated here. The first paragraph is the whole news in
// one line, set large: Instagram often reopens a carousel on slide 2, and it has to make sense alone.
export function story(p: PostContent, index: number, total: number): Slide {
  const [lead, ...rest] = p.body;
  const via = p.source && p.source !== BRAND.name ? ` · via ${esc(p.source)}` : "";
  const body = `
  ${crop}
  <div class="top-left">${stamp(p.issue, sectionOf(p.kicker))}</div>
  <div class="top-right mono">${dotDate(p.date)}<br>${index} / ${total}</div>
  <main>
    <div class="mono kick">${esc(p.kicker)}${via}</div>
    <div class="text" data-fit data-max="800" data-min="24"><p class="lead">${esc(lead ?? "")}</p>${rest.length ? `<hr>${rest.map((t) => `<p>${esc(t)}</p>`).join("")}` : ""}</div>
  </main>
  ${footer(index, total)}`;
  const extra = `${frameCss}${gridBg}
  main{position:absolute;top:${TOP}px;left:var(--frame);right:var(--frame)}
  .kick{margin-bottom:34px}
  .text{font-size:42px;line-height:1.38;color:#cfd0d2;max-height:800px;font-weight:400;letter-spacing:-.01em}
  .text .lead{font-size:1.52em;line-height:1.14;color:var(--white);font-weight:700;letter-spacing:-.03em}
  .text hr{border:0;border-top:2px solid rgba(244,244,242,.5);width:120px;margin:1.05em 0 1em}
  .text p+p{margin-top:.7em}
  ${footerCss}`;
  return { html: page(body, extra, 1350), width: 1080, height: 1350, name: `${p.slug}-${index}` };
}

/* ---------- Slides 3+: key points ---------- */
// The story's photo stays with it to the last slide: whole (never a cut face), in black and white, far down under the
// words, a little closer on each slide so the swipe moves. Until 28 December 2026 every slide after the cover was
// text on plain black.
const under = (p: PostContent, n: number) => (p.imagePath ? `<div class="under"><img src="${pathToFileURL(p.imagePath).href}" style="transform:scale(${1 + 0.09 * (n - 1)})"></div>` : "");
const underCss = `
  .under{position:absolute;inset:0;overflow:hidden}
  .under img{width:1080px;height:1350px;object-fit:cover;object-position:50% 30%;transform-origin:50% 38%;filter:grayscale(1) contrast(1.15) brightness(.36)}
  .under::after{content:"";position:absolute;inset:0;background:linear-gradient(to bottom,rgba(11,11,12,.45),rgba(11,11,12,.35) 40%,rgba(11,11,12,.72))}`;
export function point(p: PostContent, pt: { title: string; text: string }, n: number, index: number, total: number): Slide {
  const body = `
  ${under(p, n)}${crop}
  <div class="top-left">${stamp(p.issue, sectionOf(p.kicker))}</div>
  <div class="top-right mono">${dotDate(p.date)}<br>${index} / ${total}</div>
  <main>
    <div class="num mono">${String(n).padStart(2, "0")}</div>
    <h2 class="head ptitle" data-fit data-max="330" data-min="56">${esc(pt.title)}</h2>
    <p class="ptext" data-fit data-max="460" data-min="30">${esc(pt.text)}</p>
  </main>
  ${footer(index, total)}`;
  const extra = `${frameCss}${gridBg}
  main{position:absolute;left:var(--frame);right:var(--frame);top:${TOP}px}
  .num{font-size:30px;padding-bottom:18px;margin-bottom:34px;border-bottom:2px solid rgba(244,244,242,.5);width:120px}
  .ptitle{font-size:120px;margin-bottom:44px;max-height:330px}
  .ptext{font-size:48px;line-height:1.3;font-weight:400;letter-spacing:-.015em;color:#ececea;max-height:460px}
  ${footerCss}${p.imagePath ? underCss : ""}`;
  return { html: page(body, extra, 1350), width: 1080, height: 1350, name: `${p.slug}-${index}` };
}

export function postSlides(p: PostContent): Slide[] {
  const pts = (p.points ?? []).slice(0, 3);
  const total = (p.body.length ? 2 : 1) + pts.length;
  const slides = [cover(p, total)];
  if (p.body.length) slides.push(story(p, 2, total));
  pts.forEach((pt, i) => slides.push(point(p, pt, i + 1, slides.length + 1, total)));
  return slides;
}

/* ---------- Brand assets ---------- */
export function profilePicture(): Slide {
  const body = `<div class="pp"><span class="stamp big"><span class="w">HM</span><span class="n mono"><span>HARDMAG</span><span>NEWS</span></span></span></div>`;
  const extra = `
  html,body{width:1080px}
  .pp{width:1080px;height:1080px;display:flex;align-items:center;justify-content:center}
  .stamp.big{padding:46px 56px 40px;gap:26px}
  .stamp.big .w{font-size:440px;letter-spacing:-.07em}
  .stamp.big .n{font-size:52px;border-top-width:6px;padding-top:24px}`;
  return { html: page(body, extra, 1080), width: 1080, height: 1080, name: "profile-picture" };
}

export function logoSheet(): Slide {
  const body = `<div class="sheet">
    <div class="row dark">${stamp(1)}</div>
    <div class="row light">${stamp(1)}</div>
    <div class="row word"><span class="head" style="font-size:150px">${esc(BRAND.name.toUpperCase())}</span></div></div>`;
  const extra = `
  html,body{width:1080px}
  .row{height:450px;display:flex;align-items:center;justify-content:center;position:relative}
  .row .stamp{transform:scale(2.4)}
  .light{background:var(--white)}.light .stamp{background:var(--black);color:var(--white)}.light .stamp .n{border-color:var(--white)}
  .word{border-top:2px solid rgba(244,244,242,.2)}`;
  return { html: page(body, extra, 1350), width: 1080, height: 1350, name: "logo-sheet" };
}

/* Typographic statement post (launch posts, manifesto, announcements). */
export function statement(slug: string, kicker: string, lines: string, sub: string, variant: "black" | "white"): Slide {
  const body = `
  ${crop}
  <div class="top-left">${stamp(undefined, kicker)}</div>
  <h1 class="head big" data-fit data-max="820" data-min="70">${lines}</h1>
  <footer class="mono row"><span>${esc(sub)}</span>${meter()}<span>${esc(site())}</span></footer>`;
  const white = variant === "white";
  const extra = `${frameCss}
  ${white ? "body{background:var(--white);color:var(--black)} .crop i{border-color:var(--black)} .stamp{background:var(--black);color:var(--white)} .stamp .n{border-color:var(--white)} .row{border-color:rgba(11,11,12,.5)!important} .meter b{background:rgba(11,11,12,.2)} .meter b.on{background:var(--black)}" : "body{background-image:linear-gradient(rgba(244,244,242,.05) 1px,transparent 1px),linear-gradient(90deg,rgba(244,244,242,.05) 1px,transparent 1px);background-size:90px 90px}"}
  .big{position:absolute;left:var(--frame);right:var(--frame);bottom:190px;font-size:170px;max-height:820px}
  footer.row{position:absolute;left:var(--frame);right:var(--frame);bottom:92px;margin:0}`;
  return { html: page(body, extra, 1350), width: 1080, height: 1350, name: slug };
}

/* ---------- Weekend agenda & community polls (typographic) ---------- */

export type AgendaItem = { day: string; time: string; name: string; venue: string; price?: string; tags?: string };

export function agendaCover(slug: string, title: string, subtitle: string, kicker: string, issue: number | undefined, date: Date, total: number, imagePath?: string, tone?: { top: number; bottom: number }): Slide {
  const img = imagePath ? `<img class="ph" src="${pathToFileURL(imagePath).href}"><div class="shade"></div>` : "";
  const body = `${img}${crop}
  <div class="top-left">${stamp(issue, kicker)}</div>
  <div class="top-right mono${imagePath ? " plate" : ""}">${dotDate(date)}<br>1 / ${total}</div>
  <section><div class="mono kick">${esc(kicker)}</div>
  <h1 class="head big" data-fit data-max="${imagePath ? 360 : 700}" data-min="60">${title}</h1>
  <p class="sub mono">${esc(subtitle)}</p>
  <div class="mono row"><span>${esc(BRAND.handle)}</span>${meter(1, total)}<span>Swipe →</span></div></section>`;
  const extra = `${frameCss}${imagePath ? "" : gridBg}
  .ph{position:absolute;inset:0;width:1080px;height:1350px;object-fit:cover}
  .shade{position:absolute;inset:0;background:${shadeOf(tone, 50)}}
  section{position:absolute;left:var(--frame);right:var(--frame);bottom:92px}
  .big{font-size:${imagePath ? 104 : 150}px;max-height:${imagePath ? 360 : 700}px}
  .sub{font-size:26px;margin-top:30px;color:#cfd0d2;line-height:1.5}`;
  return { html: page(body, extra, 1350), width: 1080, height: 1350, name: `${slug}-1` };
}

export function agendaList(slug: string, heading: string, items: AgendaItem[], issue: number | undefined, date: Date, index: number, total: number, label = "Weekend"): Slide {
  const rows = items
    .map((e) => `<div class="ev"><div class="when mono">${esc(e.day)} · ${esc(e.time)}</div><div class="name head">${esc(e.name)}</div><div class="where mono">${esc(e.venue)}${e.price ? ` · ${esc(e.price)}` : ""}${e.tags ? ` · ${esc(e.tags)}` : ""}</div></div>`)
    .join("");
  const body = `${crop}
  <div class="top-left">${stamp(issue, label)}</div>
  <div class="top-right mono">${dotDate(date)}<br>${index} / ${total}</div>
  <main><h2 class="head h2">${heading}</h2><div class="list" data-fit data-max="860" data-min="20">${rows}</div></main>
  ${footer(index, total, "Tickets on Shotgun")}`;
  const extra = `${frameCss}${paper(slug, index, items.length > 4 ? 0.72 : 0.55)}
  main{position:absolute;top:270px;left:var(--frame);right:var(--frame)}
  .h2{font-size:84px;margin-bottom:26px}
  .list{font-size:30px;max-height:860px}
  .ev{padding:.55em 0;border-top:2px solid rgba(244,244,242,.25)}
  .when{font-size:.62em;color:#cfd0d2}
  .name{font-size:1.25em;margin:.18em 0 .16em;letter-spacing:-.035em;line-height:.98}
  .where{font-size:.6em;color:var(--grey)}
  footer.row{position:absolute;left:var(--frame);right:var(--frame);bottom:92px;margin:0}`;
  return { html: page(body, extra, 1350), width: 1080, height: 1350, name: `${slug}-${index}` };
}

export function pollCover(slug: string, question: string, highlight: string[], options: string[], issue: number | undefined, date: Date, imagePath?: string, tone?: { top: number; bottom: number }): Slide {
  // No options = a nomination: people tag their pick in the comments.
  const nominate = !options.length;
  const opts = nominate
    ? `<div class="opt"><span class="n mono">@</span><span class="head">Tag your pick</span></div><div class="opt"><span class="n mono">?</span><span class="head">Tell us why</span></div><div class="opt"><span class="n mono">+</span><span class="head">Tag who disagrees</span></div>`
    : options.map((o, i) => `<div class="opt"><span class="n mono">${String.fromCharCode(65 + i)}</span><span class="head">${esc(o)}</span></div>`).join("");
  const img = imagePath ? `<img class="ph" src="${pathToFileURL(imagePath).href}"><div class="shade"></div>` : "";
  const body = `${img}${crop}
  <div class="top-left">${stamp(issue, "Debate")}</div>
  <div class="top-right mono${imagePath ? " plate" : ""}">${dotDate(date)}<br>Both sides in the caption</div>
  <main><div class="mono kick">The debate</div>
  <h1 class="head q" data-fit data-max="${imagePath ? 260 : 420}" data-min="44">${paintHeadline(question, highlight)}</h1>
  <div class="opts" data-fit data-max="${imagePath ? 300 : 520}" data-min="22">${opts}</div></main>
  <footer class="mono row"><span>${esc(BRAND.handle)}</span>${meter()}<span>${esc(site())}</span></footer>`;
  // With a photo: the photo carries the top two thirds, question and options sit low and smaller.
  const extra = `${frameCss}${imagePath ? "" : gridBg}
  .ph{position:absolute;inset:0;width:1080px;height:1350px;object-fit:cover}
  .shade{position:absolute;inset:0;background:${shadeOf(tone, 42)}}
  main{position:absolute;bottom:${imagePath ? 170 : 200}px;left:var(--frame);right:var(--frame)}
  .q{font-size:${imagePath ? 70 : 118}px;max-height:${imagePath ? 260 : 420}px;margin-bottom:${imagePath ? 26 : 40}px}
  .opts{font-size:${imagePath ? 32 : 52}px;max-height:${imagePath ? 300 : 520}px}
  .opt{display:flex;align-items:center;gap:24px;padding:.42em 0;border-top:2px solid rgba(244,244,242,.25)}
  .opt .n{display:inline-flex;align-items:center;justify-content:center;width:1.4em;height:1.4em;background:var(--white);color:var(--black);font-size:.62em;font-weight:600;flex:none}
  .opt .head{letter-spacing:-.035em}
  footer.row{position:absolute;left:var(--frame);right:var(--frame);bottom:92px;margin:0}`;
  return { html: page(body, extra, 1350), width: 1080, height: 1350, name: `${slug}-1` };
}

// Instagram Story (1080x1920): the post's cover in the middle, our stamp on top, a call to action below.
// Stories are re-shares of the feed post, so people who watch stories but skip the feed still see it.
export function storyFrame(coverFile: string, slug: string, issue: number | undefined, label: string, cta: string, sub: string): Slide {
  const extra = `
  html,body{width:1080px;background:var(--black)}
  .top{position:absolute;top:170px;left:86px;right:86px;display:flex;justify-content:space-between;align-items:center}
  .tag{font-size:26px;letter-spacing:.14em;text-transform:uppercase;display:flex;gap:14px;align-items:center}
  .tag::before{content:"";width:14px;height:14px;background:var(--white)}
  .card{position:absolute;top:260px;left:86px;width:908px;height:1135px;object-fit:cover;outline:2px solid rgba(244,244,242,.25)}
  .cta{position:absolute;left:86px;right:86px;top:1500px}
  .cta .big{font-size:74px;line-height:1;letter-spacing:-.03em;text-transform:uppercase;font-weight:900}
  .cta .small{margin-top:26px;font-size:28px;letter-spacing:.1em;text-transform:uppercase;color:#bdbdbb}
  .bar{position:absolute;left:86px;right:86px;bottom:150px;height:6px;background:var(--white)}`;
  const body = `<div class="top"><span class="tag mono">${esc(label)}</span><span class="tag mono">@hardmag.news</span></div>
<img class="card" src="file://${coverFile}">
<div class="cta"><div class="big">${esc(cta)}</div><div class="small mono">${esc(sub)}</div></div><div class="bar"></div>`;
  return { html: page(body, extra, 1920), width: 1080, height: 1920, name: `${slug}-story` };
}

// The same story in motion, with sound: the cover breathes on the kick, the bars are the music's own lows, mids
// and highs (levels, one value per frame), and everybody in the post is named with their account.
export function storyMotion(o: { cover: string; slug: string; label: string; cta: string; sub: string; handles: string[]; sound: string; levels: number[][]; fps?: number }): Slide {
  const shown = o.handles.slice(0, 6), more = o.handles.length - shown.length;
  const extra = `
  html,body{width:1080px;background:var(--black);overflow:hidden}
  .bg{position:absolute;left:-140px;top:-140px;width:1360px;height:2200px;object-fit:cover;filter:blur(46px) brightness(.42) saturate(.9)}
  .top{position:absolute;top:172px;left:86px;right:86px;display:flex;justify-content:space-between;align-items:center}
  .tag{font-size:26px;letter-spacing:.14em;text-transform:uppercase;display:flex;gap:14px;align-items:center}
  .tag::before{content:"";width:14px;height:14px;background:var(--white)}
  .card{position:absolute;top:250px;left:110px;width:860px;height:1075px;overflow:hidden;outline:2px solid rgba(244,244,242,.3);will-change:transform}
  .card img{width:100%;height:100%;object-fit:cover;display:block}
  .who{position:absolute;left:86px;right:86px;top:1376px;font-size:31px;line-height:1.38;color:var(--white);display:flex;flex-wrap:wrap;gap:0 24px;text-transform:none;letter-spacing:0}
  .cta{position:absolute;left:86px;right:86px;top:${shown.length > 3 ? 1486 : shown.length ? 1446 : 1392}px}
  .cta .big{font-size:58px;line-height:1;letter-spacing:-.03em;text-transform:uppercase;font-weight:900}
  .cta .small{margin-top:16px;font-size:25px;letter-spacing:.08em;text-transform:uppercase;color:#c9c9c6}
  .eq{position:absolute;left:86px;right:86px;top:1612px;height:88px;display:flex;align-items:flex-end;gap:7px}
  .eq i{flex:1;background:var(--white);height:100%;transform-origin:bottom;transform:scaleY(.05)}
  .snd{position:absolute;left:86px;right:86px;top:1716px;font-size:23px;letter-spacing:.1em;text-transform:uppercase;display:flex;justify-content:space-between;color:#c9c9c6}`;
  const N = 48;
  const body = `<img class="bg" src="file://${o.cover}"><div class="top"><span class="tag mono">${esc(o.label)}</span><span class="tag mono">${esc(BRAND.handle)}</span></div>
<div class="card"><img src="file://${o.cover}"></div>
${shown.length ? `<div class="who mono">${shown.map((h) => `<span>@${esc(h)}</span>`).join("")}${more > 0 ? `<span>+${more}</span>` : ""}</div>` : ""}
<div class="cta"><div class="big">${esc(o.cta)}</div><div class="small mono">${esc(o.sub)}</div></div>
<div class="eq">${"<i></i>".repeat(N)}</div><div class="snd mono"><span>♪ ${esc(o.sound)}</span><span>Sound on</span></div>
<script>
  const L = ${JSON.stringify(o.levels)}, FPS = ${o.fps ?? 30}, N = ${N}, bars = [...document.querySelectorAll('.eq i')];
  const card = document.querySelector('.card'), pic = document.querySelector('.card img'), bg = document.querySelector('.bg');
  const at = (b, f) => (L[b] || [])[Math.max(0, Math.min(f, (L[b] || []).length - 1))] || 0;
  // Bars fall slower than they rise, like a real meter.
  const held = (b, f) => { let v = 0; for (let k = 0; k < 6; k++) if (f - k >= 0) v = Math.max(v, at(b, f - k) * Math.pow(.72, k)); return v; };
  const wob = (i, f) => { const x = Math.sin(i * 12.9898 + Math.floor(f / 2) * 4.137) * 43758.5453; return x - Math.floor(x); };
  window.draw = (t) => {
    const f = Math.round(t * FPS), low = held(0, f), total = Math.max(1, (L[0] || [1]).length);
    card.style.transform = 'scale(' + (1 + .016 * low) + ')';
    pic.style.transform = 'scale(' + (1 + .05 * f / total) + ')';
    bg.style.transform = 'scale(' + (1.02 + .05 * low) + ')';
    bg.style.opacity = .75 + .25 * low;
    bars.forEach((el, i) => {
      const x = i / (N - 1), w = [Math.max(0, 1 - x * 2.6), Math.max(0, 1 - Math.abs(x - .5) * 2.6), Math.max(0, (x - .55) * 2.4)];
      const v = w[0] * held(0, f) + w[1] * held(1, f) + w[2] * held(2, f);
      el.style.transform = 'scaleY(' + Math.max(.05, Math.min(1, v * (.62 + .5 * wob(i, f)))) + ')';
    });
  };
  window.draw(0);
</script>`;
  return { html: page(body, extra, 1920), width: 1080, height: 1920, name: `${o.slug}-story-motion` };
}

/* ---------- This week / this weekend in Lisbon & Porto (by day, city and sound) ---------- */
// Grid: Instagram's profile grid shows the middle 3:4 of a 4:5 post (about 34px off each side),
// so everything that must read in the thumbnail stays inside the 80px frame.
// Concept: a split-flap departures board. No stock photo: the nights are the image.

export type WeekItem = { date: string; day: string; time: string; name: string; party?: string; short: string; venue: string; city: string; price?: string; genre: string; pick: boolean; handles?: string[]; artistHandle?: string; venueHandle?: string; cover?: boolean; link?: string; headliner?: string; support?: string[]; organizer?: string; moods?: string[]; end?: string; space?: string; daytime?: boolean };
const CORE = new Set(["HARD TECHNO", "FAST GROOVE", "BOUNCY"]);
const chip = (g: string, n?: number) => `<span class="chip mono${CORE.has(g) ? " core" : ""}">${esc(g)}${n ? ` <b>${n}</b>` : ""}</span>`;
const chipCss = `
  .chip{display:inline-flex;align-items:center;gap:.5em;padding:.3em .55em .24em;border:2px solid rgba(244,244,242,.75);font-size:20px;line-height:1;white-space:nowrap}
  .chip.core{background:var(--white);color:var(--black);border-color:var(--white)}
  .chip b{font-weight:600;opacity:.75}`;
const FLAP = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const flapClean = (x: string) => x.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/Ø/g, "O").replace(/ø/g, "o").toUpperCase().replace(/[^A-Z0-9:&+ .\-/]/g, " ");
const boardText = (e: WeekItem) => flapClean(e.day.split(" ")[0]).padEnd(3).slice(0, 3) + flapClean(e.time).padEnd(5).slice(0, 5) + flapClean(e.short || e.name).slice(0, 14).padEnd(14);
const cityOf = (e: WeekItem) => (e.city === "Porto" ? "Porto" : "Lisbon");
// The line under a board row: where (white), then what (grey).
const boardSub = (e: WeekItem) => `<b>${esc(e.venue)}</b> · ${esc(cityOf(e))}<span class="g">${e.party ? ` — ${esc(e.party)}` : ""} · ${esc(e.genre.toLowerCase())}</span>`;
const badge = (e?: WeekItem) => (e?.cover ? "◉" : e?.pick ? "★" : "");

// Animated cover. window.draw(t) sets the frame at t seconds; t = 0 is the settled first board (the thumbnail).
// The board flips to the other city on beat 6 and back on beat 14, so the clip loops cleanly.
// imagePath: a photo of the cover night's headliner across the top.
export function weekBoard(slug: string, title: string, label: string, pages: { city: string; rows: WeekItem[]; more: number }[], nights: number, picks: number, total: number, issue: number | undefined, date: Date, imagePath?: string, beat = 60 / 130): Slide {
  const rowsN = Math.max(...pages.map((p) => p.rows.length), 1);
  const N = 22;
  const data = pages.map((p) => ({
    city: p.city,
    more: p.more,
    rows: Array.from({ length: rowsN }, (_, r) => (p.rows[r] ? boardText(p.rows[r]) : " ".repeat(N))),
    subs: Array.from({ length: rowsN }, (_, r) => (p.rows[r] ? boardSub(p.rows[r]) : "")),
    badges: Array.from({ length: rowsN }, (_, r) => badge(p.rows[r])),
  }));
  const cell = (r: number, c: number) => `<i class="f${c === 3 || c === 8 ? " gap" : ""}" id="c${r}_${c}">${esc(data[0].rows[r][c] === " " ? "" : data[0].rows[r][c])}</i>`;
  const rows = Array.from({ length: rowsN }, (_, r) => `<div class="r"><div class="cells">${Array.from({ length: N }, (_, c) => cell(r, c)).join("")}<i class="bd" id="b${r}">${data[0].badges[r]}</i></div><div class="sub mono" id="s${r}">${data[0].subs[r]}</div></div>`).join("");
  const tabs = pages.map((p, i) => `<span class="tab${i === 0 ? " on" : ""}" id="t${i}">${esc(p.city)}</span>`).join("");
  const [hA, hB] = title.split(" ");
  const img = imagePath ? `<img class="ph" src="${pathToFileURL(imagePath).href}"><div class="shade"></div>` : "";
  const body = `${img}${crop}
  <div class="top-left">${stamp(issue, title)}</div>
  <div class="top-right mono${imagePath ? " plate" : ""}">${esc(label)}<br>1 / ${total}</div>
  <header><div class="mono kick">Next departures · Lisbon &amp; Porto</div>
  <h1 class="head big">${esc(hA)} <span class="hl">${esc(hB ?? "")}</span></h1>
  <p class="sub0 mono">${nights} nights · ★ ${picks} we wouldn't miss</p></header>
  <div class="board"><div class="bh mono"><span class="tabs">${tabs}</span><span><b class="dot"></b> <span id="more">${data[0].more ? `+${data[0].more} more inside` : "Day by day inside"}</span></span></div>
  <div class="cols mono"><span style="width:${3 * 39 - 4}px">Night</span><span style="width:${5 * 39 + 12}px">Time</span><span>Who plays</span></div>${rows}</div>
  <footer class="mono row"><span>${esc(BRAND.handle)}</span>${meter(1, total)}<span>Swipe →</span></footer>
  <script>
  const B = ${beat}, D = ${JSON.stringify(data)}, F = ${JSON.stringify(FLAP)}, R = ${rowsN}, N = ${N};
  const hash = (a, b) => { let h = (a * 374761393 + b * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) % F.length; };
  window.draw = (t) => {
    const flips = D.length > 1 ? [[6 * B, 0, 1], [14 * B, 1, 0]] : [];
    let from = 0, to = 0, t0 = -9;
    for (const [s, a, b] of flips) if (t >= s) { from = a; to = b; t0 = s; }
    const frame = Math.round(t * 30);
    for (let r = 0; r < R; r++) {
      let rowDone = true;
      for (let c = 0; c < N; c++) {
        const el = document.getElementById('c' + r + '_' + c);
        const settle = t0 + 0.02 * c + 0.07 * r + 0.22;
        const start = t0 + 0.015 * c + 0.05 * r;
        const target = D[to].rows[r][c], prev = D[from].rows[r][c];
        let ch = target, flipping = false;
        if (t0 > -9 && t < settle && (target !== ' ' || prev !== ' ')) {
          if (t < start) ch = prev; else { ch = F[hash(r * 31 + c, frame)]; flipping = true; }
          rowDone = false;
        }
        el.textContent = ch === ' ' ? '' : ch;
        el.classList.toggle('flip', flipping && frame % 2 === 0);
      }
      document.getElementById('s' + r).innerHTML = rowDone ? D[to].subs[r] : '';
      document.getElementById('b' + r).textContent = rowDone ? D[to].badges[r] : '';
    }
    const page = t0 > -9 && t >= t0 + 0.3 ? to : from;
    D.forEach((_, i) => document.getElementById('t' + i).classList.toggle('on', i === page));
    document.getElementById('more').textContent = D[page].more ? '+' + D[page].more + ' more inside' : 'Day by day inside';
    document.querySelector('.dot').style.opacity = (t / B) % 1 < 0.5 ? 1 : 0.25;
  };
  window.draw(0);
  </script>`;
  const extra = `${frameCss}${imagePath ? "" : gridBg}
  .ph{position:absolute;left:0;top:0;width:1080px;height:600px;object-fit:cover;object-position:50% 30%}
  .shade{position:absolute;left:0;top:0;width:1080px;height:602px;background:linear-gradient(180deg,rgba(11,11,12,.35) 0%,rgba(11,11,12,0) 18%,rgba(11,11,12,0) 30%,rgba(11,11,12,.74) 54%,rgba(11,11,12,.93) 80%,#0b0b0c 100%)}
  header{position:absolute;top:${imagePath ? 330 : 250}px;left:var(--frame);right:var(--frame)}
  .big{font-size:${imagePath ? 112 : 132}px;line-height:.86;white-space:nowrap;text-shadow:0 2px 24px rgba(0,0,0,.5)}
  .sub0{font-size:26px;margin-top:${imagePath ? 12 : 20}px;color:#e2e3e5}
  .board{position:absolute;top:560px;left:var(--frame);right:var(--frame)}
  .bh{display:flex;justify-content:space-between;align-items:center;font-size:21px;padding-bottom:16px;border-bottom:2px solid rgba(244,244,242,.5)}
  .tabs{display:flex;gap:10px}.tab{padding:.3em .6em .25em;border:2px solid rgba(244,244,242,.4);color:#9a9ca1}.tab.on{background:var(--white);color:var(--black);border-color:var(--white)}
  .dot{display:inline-block;width:12px;height:12px;border-radius:50%;background:#f4f4f2;vertical-align:1px}
  .cols{display:flex;gap:24px;font-size:16px;color:#9a9ca1;padding:14px 0 8px}
  .r{padding:9px 0 11px;border-bottom:1px solid rgba(244,244,242,.14)}
  .cells{display:flex;gap:4px;align-items:center}
  .f{width:35px;height:52px;display:flex;align-items:center;justify-content:center;font-style:normal;font-family:"Geist Mono",monospace;font-weight:600;font-size:32px;color:#f4f4f2;background:#1a1a1c;position:relative}
  .f::after{content:"";position:absolute;left:0;right:0;top:50%;height:2px;background:#0b0b0c}
  .f.gap{margin-left:16px}
  .f.flip{background:#2a2a2d;color:#cfd0d2;transform:scaleY(.82)}
  .bd{margin-left:auto;font-style:normal;font-size:30px;width:36px;text-align:center;color:#f4f4f2}
  .sub{font-size:20px;color:#f4f4f2;margin-top:9px;min-height:1.2em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;letter-spacing:.03em}
  .sub b{font-weight:600}.sub .g{color:#a9abaf}
  footer.row{position:absolute;left:var(--frame);right:var(--frame);bottom:92px;margin:0}`;
  return { html: page(body, extra, 1350), width: 1080, height: 1350, name: `${slug}-1` };
}

// Slide 2: the week sorted by sound, so people jump straight to theirs (top 3 per sound).
export function weekGenres(slug: string, groups: [string, WeekItem[]][], issue: number | undefined, date: Date, index: number, total: number, label = "This week"): Slide {
  const blocks = groups
    .map(([g, xs]) => `<div class="g"><div class="gh">${chip(g, xs.length)}</div>${xs.slice(0, 3).map((e) => `<div class="li"><span class="mono d">${esc(e.day)}</span><span class="t"><span class="n"><b>${esc(e.headliner || e.name)}</b>${e.support?.length ? `<i> w/ ${esc(e.support.slice(0, 2).join(", "))}</i>` : ""}</span><span class="mono v"><b>${esc(e.venue)}</b> · ${e.city === "Porto" ? "Porto" : "Lisbon"}${e.party && e.party !== e.venue ? ` — ${esc(e.party)}` : ""}</span></span></div>`).join("")}${xs.length > 3 ? `<div class="mono mo">+${xs.length - 3} more in the day slides</div>` : ""}</div>`)
    .join("");
  const body = `${crop}
  <div class="top-left">${stamp(issue, label)}</div>
  <div class="top-right mono">${dotDate(date)}<br>${index} / ${total}</div>
  <main><h2 class="head h2">Pick your <span class="hl">sound</span></h2><div class="list" data-fit data-max="800" data-min="20">${blocks}</div></main>
  <footer class="mono row"><span>${esc(BRAND.handle)}</span>${meter(index, total)}<span>Day by day →</span></footer>`;
  const extra = `${frameCss}${chipCss}${paper(slug, index, 0.72)}
  main{position:absolute;top:270px;left:var(--frame);right:var(--frame)}
  .h2{font-size:96px;margin-bottom:30px}
  .list{font-size:31px;max-height:800px}
  .g{margin-bottom:.75em}
  .gh{margin-bottom:.3em}.gh .chip{font-size:.72em}
  .li{display:grid;grid-template-columns:4.4em 1fr;gap:.6em;align-items:baseline;padding:.22em 0;border-top:1px solid rgba(244,244,242,.2)}
  .li .d{font-size:.66em;color:#e2e3e5}.li .t{display:flex;flex-direction:column;min-width:0}
  .li .n{letter-spacing:-.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .li .n b{font-weight:700}.li .n i{font-style:normal;font-weight:500;font-size:.68em;color:#c4c5c8}
  .li .v{font-size:.52em;color:#b9babd;margin-top:.15em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.li .v b{color:#f4f4f2;font-weight:600}
  .mo{font-size:.55em;color:#9a9ca1;padding-top:.3em}
  footer.row{position:absolute;left:var(--frame);right:var(--frame);bottom:92px;margin:0}`;
  return { html: page(body, extra, 1350), width: 1080, height: 1350, name: `${slug}-${index}` };
}

// One slide per night, Lisbon and Porto in their own blocks.
export function weekDay(slug: string, day: string, items: WeekItem[], issue: number | undefined, date: Date, index: number, total: number, label = "This week"): Slide {
  const [dow, dd] = day.split(" ");
  // who plays (big), where + city (white), the party and sound (grey), time and price on top.
  const ev = (e: WeekItem) => `<div class="ev"><div class="when mono"><span>${esc(e.time)}${e.price ? ` · ${esc(e.price)}` : ""}</span>${e.cover ? `<span class="pick">◉ On the cover</span>` : e.pick ? `<span class="pick">★ Our pick</span>` : ""}</div><div class="name head">${esc(e.headliner || e.name)}</div>${e.support?.length ? `<div class="sup">w/ ${esc(e.support.join(", "))}</div>` : ""}<div class="where"><span class="mono"><b>${esc(e.venue)}</b>${e.party ? `<span class="pt"> — ${esc(e.party)}</span>` : ""}</span>${chip(e.genre)}</div></div>`;
  const city = (c: string) => {
    const xs = items.filter((e) => (e.city === "Porto" ? "Porto" : "Lisbon") === c);
    return xs.length ? `<div class="city mono"><span>${c}</span><span>${xs.length}</span></div>${xs.map(ev).join("")}` : "";
  };
  const body = `${crop}
  <div class="top-left">${stamp(issue, label)}</div>
  <div class="top-right mono">${dotDate(date)}<br>${index} / ${total}</div>
  <main><h2 class="head h2">${esc(dow)} <span class="hl">${esc(dd ?? "")}</span></h2><div class="list" data-fit data-max="760" data-min="20">${city("Lisbon")}${city("Porto")}</div></main>
  ${footer(index, total, "Tickets on Shotgun")}`;
  const extra = `${frameCss}${chipCss}${paper(slug, index, items.length > 4 ? 0.73 : 0.5)}
  main{position:absolute;top:250px;left:var(--frame);right:var(--frame)}
  .h2{font-size:150px;margin-bottom:18px}
  .list{font-size:34px;max-height:760px}
  .city{display:flex;justify-content:space-between;font-size:.6em;background:var(--white);color:var(--black);padding:.35em .5em .3em;margin-top:.5em}
  .ev{padding:.45em 0 .5em;border-bottom:1px solid rgba(244,244,242,.2)}
  .when{display:flex;justify-content:space-between;font-size:.6em;color:#e2e3e5}
  .pick{background:var(--white);color:var(--black);padding:0 .45em}
  .name{font-size:1.15em;margin:.16em 0 .2em;letter-spacing:-.035em;line-height:.98}
  .where{display:flex;justify-content:space-between;align-items:center;gap:20px;font-size:.6em;color:#f4f4f2}
  .sup{font-size:.62em;font-weight:600;color:#d6d7da;margin:-.05em 0 .3em;letter-spacing:-.01em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .where b{font-weight:600}.where .pt{color:#a9abaf}
  .where>span:first-child{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .where .chip{font-size:18px;flex:none}
  footer.row{position:absolute;left:var(--frame);right:var(--frame);bottom:92px;margin:0}`;
  return { html: page(body, extra, 1350), width: 1080, height: 1350, name: `${slug}-${index}` };
}

// Last slide: saves and sends are what push a guide; ask for both.
export function weekSave(slug: string, question: string, issue: number | undefined, date: Date, index: number, total: number, label = "This week", next = "New guide every Monday"): Slide {
  const body = `${crop}
  <div class="top-left">${stamp(issue, label)}</div>
  <div class="top-right mono">${dotDate(date)}<br>${index} / ${total}</div>
  <main><div class="mono kick">Before you go</div>
  <h2 class="head h2">Doors,<br><span class="hl">lineups</span><br>&amp; tickets.</h2>
  <p class="q">${esc(question)}</p><p class="mono s">Every night in this guide is on Shotgun · ★ our picks</p></main>
  ${footer(index, total, esc(next))}`;
  const extra = `${frameCss}${paper(slug, index, 0.4)}
  main{position:absolute;left:var(--frame);right:var(--frame);top:360px}
  .h2{font-size:150px;line-height:.9}
  .q{font-size:44px;font-weight:700;letter-spacing:-.02em;margin-top:60px;line-height:1.15}
  .s{font-size:22px;margin-top:22px;color:#cfd0d2}
  footer.row{position:absolute;left:var(--frame);right:var(--frame);bottom:92px;margin:0}`;
  return { html: page(body, extra, 1350), width: 1080, height: 1350, name: `${slug}-${index}` };
}

// A city by its numbers (city.ts): a cover with the count, then tables whose bars are drawn to scale.
type Row = { name: string; n: number; handle?: string };
export type CitySlides = { city: string; label: string; nights: number; venues: number; from: string; clubs: Row[]; djs: Row[]; sounds: Row[]; price: { median?: number; min?: number; max?: number; free: number } };
export function citySlides(slug: string, c: CitySlides, issue: number | undefined, date: Date): Slide[] {
  const tables: { h: string; sub: string; rows: Row[]; unit: string }[] = [
    { h: `Most <span class="hl">nights</span>`, sub: `Clubs by house and techno nights listed, ${c.label}`, rows: c.clubs, unit: "nights" },
    ...(c.djs.length ? [{ h: `Most <span class="hl">booked</span>`, sub: `DJs by nights they are listed on, ${c.label}`, rows: c.djs, unit: "nights" }] : []),
    { h: `The <span class="hl">sound</span>`, sub: "Nights by the main genre of their listing", rows: c.sounds.slice(0, 7), unit: "nights" },
  ];
  const total = tables.length + 2;
  const wrap = (index: number, main: string, extra: string, right: string): Slide => ({
    html: page(`${crop}<div class="top-left">${stamp(issue, "By numbers")}</div><div class="top-right mono">${dotDate(date)}<br>${index} / ${total}</div><main>${main}</main><footer class="mono row"><span>${esc(BRAND.handle)}</span>${meter(index, total)}<span>${right}</span></footer>`,
      `${frameCss}${paper(slug, index, 0.62)} main{position:absolute;left:var(--frame);right:var(--frame);top:270px} footer.row{position:absolute;left:var(--frame);right:var(--frame);bottom:92px;margin:0}${extra}`, 1350),
    width: 1080, height: 1350, name: `${slug}-${index}`,
  });
  const cover = wrap(1, `<div class="mono kick">${esc(c.label)}</div><h1 class="head h1">${esc(c.city)}<br><span class="hl">by numbers</span></h1>
    <div class="big"><div><b class="head">${c.nights}</b><span class="mono">club nights</span></div><div><b class="head">${c.venues}</b><span class="mono">venues</span></div></div>`,
    ` main{top:300px}.h1{font-size:158px;line-height:.88}.big{display:grid;grid-template-columns:1fr 1fr;gap:30px;margin-top:80px}.big>div{border-top:4px solid #f4f4f2;padding-top:22px}.big b{display:block;font-size:230px;line-height:.86}.big span{display:block;font-size:26px;margin-top:20px}`, "Swipe →");
  const table = (t: (typeof tables)[number], index: number) => {
    const max = Math.max(...t.rows.map((r) => r.n), 1);
    return wrap(index, `<h2 class="head h2">${t.h}</h2><p class="mono sub">${esc(t.sub)}</p><div class="rows${t.rows.length > 9 ? " two" : ""}">${t.rows.map((r) => `<div class="r"><div class="l"><b>${esc(r.name)}</b><span class="head">${r.n}</span></div><i style="width:${((r.n / max) * 100).toFixed(1)}%"></i></div>`).join("")}</div>`,
      ` .rows.two{grid-template-columns:1fr 1fr;column-gap:44px;row-gap:26px}.h2{font-size:112px;line-height:.9}.sub{font-size:21px;margin:22px 0 34px;color:#cfd0d2}.rows{display:grid;gap:${t.rows.length > 6 ? 16 : 24}px}.r .l{display:flex;justify-content:space-between;align-items:baseline;gap:20px}.r b{font-size:${t.rows.length > 7 ? 32 : t.rows.length > 6 ? 38 : 44}px;font-weight:700;letter-spacing:-.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.r .l span{font-size:${t.rows.length > 7 ? 38 : t.rows.length > 6 ? 46 : 54}px;line-height:1}.r i{display:block;height:14px;background:#f4f4f2;margin-top:8px}`, "Swipe →");
  };
  const last = wrap(total, `<h2 class="head h2">The <span class="hl">ticket</span></h2>${c.price.median ? `<div class="p"><b class="head">€${c.price.median}</b><span class="mono">the middle price of the paid nights</span></div><p class="q">From €${c.price.min} to €${c.price.max}${c.price.free ? `, and ${c.price.free} free` : ""}.</p>` : ""}
    <div class="how"><div class="mono kick">How we counted</div><p>House and techno nights listed on Shotgun${c.city === "Lisbon" ? " and in Lux Frágil's own programme" : ""} on ${dotDate(new Date(`${c.from}T12:00:00Z`))}, one per venue and date. Nights sold elsewhere or not announced yet are not in it. A count, not a ranking of who is better.</p></div>`,
    ` .h2{font-size:112px;line-height:.9}.p{margin-top:50px}.p b{display:block;font-size:250px;line-height:.86}.p span{display:block;font-size:24px;margin-top:20px}.q{font-size:42px;font-weight:700;letter-spacing:-.02em;margin-top:26px}.how{margin-top:60px;border-top:2px solid rgba(244,244,242,.5);padding-top:28px}.how p{font-size:30px;line-height:1.35;color:#dcdde0}`, "hardmag.pt");
  return [cover, ...tables.map((t, i) => table(t, i + 2)), last];
}

// Story (1080x1920, animated): one night in one city, as a dense list (up to 4 parties a page).
// Each row: start time on flaps (end time and a moon or sun under it), the full lineup headliner first,
// the venue and who runs it, then the sounds and the kind of space. Rows slide in one per beat, then hold.
// Kept between y 220 and 1700, clear of Instagram's own story header and reply bar.
const MOON = `<svg viewBox="0 0 24 24"><path d="M20.5 14.6A8.6 8.6 0 0 1 9.4 3.5a8.6 8.6 0 1 0 11.1 11.1z" fill="currentColor"/></svg>`;
const SUN = `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.6" fill="currentColor"/><g stroke="currentColor" stroke-width="2.2" stroke-linecap="round">${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<line x1="12" y1="2.2" x2="12" y2="4.6" transform="rotate(${a} 12 12)"/>`).join("")}</g></svg>`;
const CORE_MOOD = /HARD|BOUNC|FAST GROOVE|SCHRANZ|INDUSTRIAL/;
export function storyDay(slug: string, title: string, day: string, city: string, items: WeekItem[], pg: { page: number; pages: number; total?: number; n?: number }, issue: number | undefined, cta: { line: string; sub: string }, beat = 60 / 130): Slide {
  const T = 5;
  const rows = items
    .map((e, i) => {
      const t = flapClean(e.time).padEnd(T).slice(0, T);
      const lineup = [e.headliner || e.name, ...(e.support ?? [])].filter(Boolean);
      const moods = (e.moods?.length ? e.moods : [e.genre]).slice(0, 3);
      const chips = moods.map((m) => `<span class="chip mono${CORE_MOOD.test(m) || CORE.has(m) ? " core" : ""}">${esc(m)}</span>`).join("") + `<span class="chip mono sp">${esc(e.space || "CLUB")}</span>`;
      return `<div class="r" id="r${i}">
  <div class="tm"><div class="cells">${Array.from({ length: T }, (_, k) => `<i class="f" id="c${i}_${k}" data-ch="${esc(t[k])}"></i>`).join("")}</div>${e.end ? `<div class="end mono">→ ${esc(e.end)}</div>` : ""}<div class="ic">${e.daytime ? SUN : MOON}</div></div>
  <div class="bd"><div class="lu head"><b>${esc(lineup[0])}</b>${lineup.slice(1).map((x) => `<span class="sl"> / </span>${esc(x)}`).join("")}${e.cover ? ` <span class="pk">◉</span>` : e.pick ? ` <span class="pk">★</span>` : ""}</div>
  <div class="vn mono"><b>${esc(e.venue)}</b>${e.organizer ? `<span class="by"> · by ${esc(e.organizer)}</span>` : e.party ? `<span class="by"> · ${esc(e.party)}</span>` : ""}</div>
  <div class="tg">${chips}${e.price ? `<span class="pr mono">${esc(e.price)}</span>` : ""}</div></div>
</div>`;
    })
    .join("");
  const [dow, dd] = day.split(" ");
  const other = city === "Porto" ? "Lisbon" : "Porto";
  const body = `${filmLayer}<div class="top">${stamp(issue, title)}<span class="tabs mono"><span class="tab on">${esc(city)}</span><span class="tab">${esc(other)}</span></span></div>
  <header><div class="mono kick">${esc(title)} · departures</div><h1 class="head big">${esc(dow)} <span class="hl">${esc(dd ?? "")}</span></h1></header>
  <div class="cityb mono"><span>${esc(city)}</span><span>${pg.total ?? items.length} ${(pg.total ?? items.length) === 1 ? "party" : "parties"}${pg.pages > 1 ? ` · ${pg.page}/${pg.pages}` : ""}</span></div>
  <main data-fit data-max="975" data-min="18">${rows}</main>
  <div class="cta"><div class="head c1">${esc(cta.line)}</div><div class="mono c2"><span>${esc(cta.sub)}</span><span>${pg.page < pg.pages ? "More →" : esc(BRAND.handle)}</span></div></div>
  <script>
  const B = ${beat}, F = ${JSON.stringify(FLAP)}, R = ${items.length}, N = ${T};
  const hash = (a, b) => { let h = (a * 374761393 + b * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) % F.length; };
  window.draw = (t) => {
    const frame = Math.round(t * 30);
    for (let i = 0; i < R; i++) {
      const t0 = 0.3 + i * B;
      const k0 = Math.min(1, Math.max(0, (t - t0) / 0.28)), ease = 1 - Math.pow(1 - k0, 3);
      const row = document.getElementById('r' + i);
      row.style.opacity = ease;
      row.style.transform = 'translateX(' + (-70 * (1 - ease)) + 'px)';
      for (let k = 0; k < N; k++) {
        const el = document.getElementById('c' + i + '_' + k), ch = el.dataset.ch;
        const settle = t0 + 0.18 + 0.05 * k;
        let out = '', flipping = false;
        if (ch !== ' ') { if (t >= settle) out = ch; else if (t >= t0) { out = F[hash(i * 31 + k, frame)]; flipping = true; } }
        el.textContent = out;
        el.classList.toggle('flip', flipping && frame % 2 === 0);
      }
    }
    document.querySelector('.cityb').style.opacity = Math.min(1, t / 0.25);
  };
  window.draw(0);
  </script>`;
  const n = pg.n ?? pg.page, dim = items.length > 2 ? 0.7 : 0.62;
  const extra = `${paper(slug, n, dim)}${filmCss(dim)}${chipCss}
  html,body{width:1080px}
  .top{position:absolute;top:220px;left:72px;right:72px;display:flex;justify-content:space-between;align-items:center}
  .top .stamp .w{font-size:44px}
  .tabs{display:flex;gap:10px;font-size:22px}.tab{padding:.32em .6em .26em;border:2px solid rgba(244,244,242,.4);color:#9a9ca1}.tab.on{background:var(--white);color:var(--black);border-color:var(--white)}
  header{position:absolute;top:366px;left:72px;right:72px}
  .kick{display:inline-flex;align-items:center;gap:10px;font-size:23px;margin-bottom:6px}
  .kick::before{content:"";width:12px;height:12px;background:var(--white)}
  .big{font-size:150px;line-height:.86}
  .cityb{position:absolute;top:556px;left:72px;right:72px;display:flex;justify-content:space-between;font-size:23px;background:var(--white);color:var(--black);padding:11px 16px 9px}
  main{position:absolute;top:618px;left:72px;right:72px;font-size:40px;max-height:975px}
  .r{display:flex;gap:.6em;padding:.78em 0 .8em;border-bottom:1px solid rgba(244,244,242,.2)}
  .tm{flex:none;width:4.55em;display:flex;flex-direction:column;align-items:flex-start}
  .cells{display:flex;gap:3px}
  .f{width:.84em;height:1.28em;display:flex;align-items:center;justify-content:center;font-style:normal;font-family:"Geist Mono",monospace;font-weight:600;font-size:.74em;color:#f4f4f2;background:#1a1a1c;position:relative}
  .f::after{content:"";position:absolute;left:0;right:0;top:50%;height:2px;background:#0b0b0c}
  .f.flip{background:#2a2a2d;color:#cfd0d2;transform:scaleY(.82)}
  .end{font-size:.5em;color:#a9abaf;margin-top:.6em;letter-spacing:.04em}
  .ic{width:.7em;height:.7em;margin-top:.5em;color:#f4f4f2}.ic svg{width:100%;height:100%;display:block}
  .bd{flex:1;min-width:0}
  .lu{font-size:1em;line-height:1.14;padding-top:.06em;letter-spacing:-.025em;text-transform:uppercase;color:#d6d7da;font-weight:700;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .lu b{color:#f4f4f2;font-weight:900}.lu .sl{color:#77797e;font-weight:500}.lu .pk{color:#f4f4f2}
  .vn{font-size:.6em;line-height:1.3;margin-top:.62em;letter-spacing:.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#f4f4f2}.vn b{font-weight:600}.vn .by{color:#a9abaf}
  .tg{display:flex;flex-wrap:nowrap;gap:.34em;margin-top:.62em;align-items:center;overflow:hidden}
  .tg .chip{font-size:.46em;border-width:2px}
  .tg .chip.sp{border-style:dashed;color:#cfd0d2;border-color:rgba(244,244,242,.55)}
  .pr{margin-left:auto;font-size:.52em;color:#f4f4f2;flex:none;padding-left:.4em}
  .cta{position:absolute;left:72px;right:72px;top:1612px;border-top:2px solid rgba(244,244,242,.5);padding-top:20px}
  .c1{font-size:46px;letter-spacing:-.03em}.c2{display:flex;justify-content:space-between;font-size:21px;margin-top:10px;color:#cfd0d2}`;
  return { html: page(body, extra, 1920), width: 1080, height: 1920, name: `${slug}-story-${day.replace(/\s+/g, "").toLowerCase()}-${city.toLowerCase()}-${pg.page}`, film: filmFor(slug, n, beat) };
}

/* ---------- Reel (1080x1920, animated): a post told as a vertical video ---------- */
// Cut like a short news film, not a slide with a caption. Every fact is a scene of its own:
//   hook     the headline, stacked line by line on the beat, the camera a step closer each time
//   facts    one scene each, in one of four layouts (reelLayouts):
//              collage  the story's photos as prints thrown on the table (more photos of the same story when
//                       we have them, otherwise the photo, a cutting of the headline and a close-up)
//              split    two bands of photo sliding against each other
//              number   the figure counts up over the photo, a ruler running under it
//              quote    somebody's own words, word by word, next to their picture
//              film     moving footage of the story's subject, when we have some we may use (clips.ts):
//                       a band of film with its own label, running clock and credit
//            each with its label (WHO / WHERE / HOW MUCH), its stamp and the sentence that explains it,
//            whose words land while the voice says them
//   take     our opinion, word by word, in the break of the loop
//   end      the drop: the HARDMAG stamp and where to read on
// Between scenes: a wipe, a glitch, a shutter, a flash (never the same cut twice in a row).
// Everything stays between y 250 and 1480 and clear of the right edge: Instagram draws its header,
// caption and buttons over the rest. window.draw(t) sets the frame at t seconds.
// A photo with a depth map (depth.ts) is not a flat picture any more: the camera moves through it, and
// what is near slides against what is far, as it would in front of a real lens. The picture is drawn by a
// small shader (one WebGL surface, copied into each photo's canvas); without WebGL it is drawn flat.
// say: what the voice reads, written for the ear (one sentence per scene). timing: beats per scene, set
// once the narration is recorded so every scene lasts as long as its sentence. voice: when the voice
// starts in each scene and for how long it speaks (the words on screen follow it).
// stage: asks for one staging (a guide's portraits go in collages: the two bands of "split" cut a face in half).
// chips: a guide's practical facts (door time, sound, price): each lands on the beat, the price counts up.
export type ReelFact = { key: string; line: string; tag?: string; chips?: string[]; quote?: { text: string; by: string }; stage?: "collage" | "split" };
export type ReelScript = { hook: string[]; facts: ReelFact[]; take?: string; say?: { hook: string; facts: string[]; take?: string; end: string }; timing?: number[]; voice?: { at: number; secs: number }[] };
export type ReelScene = { kind: "hook" | "fact" | "take" | "end"; beats: number };
// photo.ts prepareReelPhoto. depth: how far each part of the photo is (depth.ts): a grey map, near is white,
// and the depth of the subject, which is the plane the camera turns about.
export type ReelShot = { file: string; back: string; height: number; fx: number; fy: number; maxZoom: number; depth?: { file: string; focus: number } };
// A piece of film cut for one fact scene (clips.ts): its frames as numbered JPEGs at 30 a second.
export type ReelFilm = { dir: string; frames: number; width: number; height: number; label: string; credit: string };
export type ReelContent = {
  slug: string;
  kicker: string;
  highlight: string[];
  issue?: number;
  date: Date;
  script: ReelScript;
  photo?: ReelShot;
  // More photos of the same story (cover.ts storyExtras): they only ever appear in the fact scenes' collages.
  extras?: ReelShot[];
  // A round-up: one photo per fact, each shown only while its own story is on screen (all cut to the same
  // window height). The first one also carries the hook and the end card.
  photos?: ReelShot[];
  // Film for the fact scenes, one entry per fact in order (most are empty: we rarely have footage we may use).
  films?: (ReelFilm | undefined)[];
  label?: string; // the stamp's section, when it isn't News / Feature (e.g. "Weekly")
  lead?: number; // a round-up: which story's photo stands behind the title and the sign-off (default: the first)
  // Press cuttings for the collages: the story's own headline (a round-up: one per fact), set like a clipping
  // next to its photo, so a story with a single photo is not the same face twice.
  clips?: string[];
  source?: string; // the outlet the story came from, credited on the cutting
  grain?: string; // data URI of a noise tile; it jumps every frame, which is what makes a still read as film
  bpm: number;
};

export const REEL_MAX_FACTS = 5;
export function reelScenes(s: ReelScript): ReelScene[] {
  const n = Math.max(1, Math.min(REEL_MAX_FACTS, s.facts.length));
  const scenes: ReelScene[] = [
    { kind: "hook", beats: 8 },
    ...s.facts.slice(0, n).map(() => ({ kind: "fact" as const, beats: [18, 9, 6, 6, 6][n - 1] })),
    ...(s.take ? [{ kind: "take" as const, beats: 6 }] : []),
    { kind: "end", beats: 8 },
  ];
  return s.timing?.length === scenes.length ? scenes.map((x, i) => ({ ...x, beats: s.timing![i] })) : scenes;
}

// How each fact is staged. A quote is always a quote scene; the first figure gets the counting number;
// everything else alternates between the collage and the split, so no two scenes in a row look alike.
export type ReelLayout = "collage" | "split" | "number" | "quote" | "film";
export function reelLayouts(facts: ReelFact[], films: (ReelFilm | undefined)[] = []): ReelLayout[] {
  const out: ReelLayout[] = [];
  for (const [i, f] of facts.entries()) {
    const figure = /^[€£$]?\s?\d/.test(f.key.trim()) && !/^(19|20)\d\d$/.test(f.key.trim());
    if (f.quote) out.push("quote");
    else if (films[i]) out.push("film");
    else if (f.stage) out.push(f.stage);
    else if (figure && !out.includes("number")) out.push("number");
    else out.push(out.filter((x) => x === "collage").length <= out.filter((x) => x === "split").length ? "collage" : "split");
  }
  return out;
}

// A headline cut into stacked lines of one or two words (what writeReel does with more care).
export function stackLines(headline: string, max = 11): string[] {
  const words = headline.trim().split(/\s+/);
  const build = (limit: number) => {
    const lines: string[] = [];
    for (const w of words) {
      const last = lines[lines.length - 1];
      if (last !== undefined && `${last} ${w}`.length <= limit) lines[lines.length - 1] = `${last} ${w}`;
      else lines.push(w);
    }
    return lines;
  };
  let lines = build(max);
  for (let limit = max + 1; lines.length > 5 && limit < 30; limit++) lines = build(limit);
  // A single short word left alone at the end reads as an accident, unless it is the punchline of a short stack.
  if (lines.length > 3 && lines[lines.length - 1].length <= 3) lines.splice(-2, 2, `${lines[lines.length - 2]} ${lines[lines.length - 1]}`);
  return lines;
}

export function reel(p: ReelContent): Slide {
  const beat = 60 / p.bpm;
  const norm = (w: string) => w.toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
  const marks = new Set(p.highlight.flatMap((h) => h.split(/\s+/)).map(norm));
  const paint = (line: string) => line.split(/\s+/).map((w) => (marks.has(norm(w)) ? `<span class="hl">${esc(w)}</span>` : esc(w))).join(" ").replace(/<\/span> <span class="hl">/g, " ");
  // Words that carry the fact (a name from the headline, a figure) get underlined as they are said.
  const wordsOf = (text: string, mark = false) => text.trim().split(/\s+/).map((w) => `<span class="w${mark && (marks.has(norm(w)) || /\d/.test(w)) ? " hi" : ""}">${esc(w)}</span>`).join(" ");
  const scenes = reelScenes(p.script);
  const facts = p.script.facts.slice(0, REEL_MAX_FACTS);
  const layouts = reelLayouts(facts, p.films);
  const roundup = Boolean(p.photos?.length);
  const shots: ReelShot[] = roundup ? p.photos! : [p.photo, ...(p.extras ?? [])].filter((x): x is ReelShot => Boolean(x));
  const section = p.label ?? sectionOf(p.kicker);
  const CUTS = ["wipe", "glitch", "shutter"];
  let at = 0, fact = 0;
  const staged: Record<string, number> = {};
  const timed = scenes.map((s, i) => {
    const n = s.kind === "fact" ? fact++ : 0;
    const again = s.kind === "fact" ? (staged[layouts[n]] = (staged[layouts[n]] ?? 0) + 1) - 1 : 0; // the second collage mirrors the first
    const v = p.script.voice?.length === scenes.length ? p.script.voice[i] : undefined;
    return {
      k: s.kind, a: +(at * beat).toFixed(4), b: +((at += s.beats) * beat).toFixed(4), n,
      l: s.kind === "fact" ? layouts[n] : "", f: again % 2,
      x: i === 0 ? "" : s.kind === "take" ? "soft" : s.kind === "end" ? "drop" : CUTS[n % CUTS.length],
      v: v ? [+v.at.toFixed(3), +v.secs.toFixed(3)] : null,
    };
  });
  const total = at * beat;
  const PH = shots[0]?.height ?? 1920; // the photo's window: the top of the frame, or all of it

  // The pictures of a fact scene. A round-up shows that story's own photo and nothing else; a single story
  // goes through its photos in turn. With one photo the collage is cut from it: wide, close, closer.
  const pct = (x: number) => Math.min(90, Math.max(10, x * 100)).toFixed(1);
  type Fig = { s: ReelShot; z: number; dx?: number; dy?: number; bw?: boolean; clip?: string };
  let cuttings = 0;
  const figs = (n: number, l: string): Fig[] => {
    if (!shots.length) return [];
    const pool = roundup ? [shots[Math.min(n, shots.length - 1)]] : shots.map((_, i) => shots[(i + n) % shots.length]);
    const close: Fig = { s: pool[0], z: 1.5, dx: 0.12, dy: 0.06, bw: true };
    if (l === "split") return [{ s: pool[0], z: 1 }, pool.length > 1 ? { s: pool[1], z: 1 } : { s: pool[0], z: 1.25, dy: 0.26, bw: true }]; // one photo: the band below the first one
    if (pool.length > 1) return [{ s: pool[0], z: 1 }, { s: pool[1], z: 1 }, pool.length > 2 ? { s: pool[2], z: 1 } : close];
    const clip = p.clips?.length ? (roundup ? p.clips[n] : p.clips[cuttings++ % p.clips.length]) : undefined;
    return [{ s: pool[0], z: 1 }, clip ? { s: pool[0], z: 1, clip } : { s: pool[0], z: 1.7, bw: true }, close];
  };
  const img = (f: Fig) => {
    const px = pct(f.s.fx / 1080 + (f.dx ?? 0)), py = pct(f.s.fy / f.s.height + (f.dy ?? 0)), pos = `${px}% ${py}%`;
    // A photo with depth is a canvas the shader paints; data-pos is its object-position.
    if (f.s.depth) return `<canvas class="pic lv${f.bw ? " bw" : ""}" data-s="${shots.indexOf(f.s)}" data-z="${f.z}" data-pos="${px} ${py}" style="transform-origin:${pos}"></canvas>`;
    return `<img class="pic${f.bw ? " bw" : ""}" src="${pathToFileURL(f.s.file).href}" data-z="${f.z}" style="object-position:${pos};transform-origin:${pos}">`;
  };
  const cutting = (text: string) => `<figure class="card clip"><div class="mono ch"><span>${esc(p.kicker.split("·")[0].trim())}</span><span>${dotDate(p.date)}</span></div><p class="head ct">${esc(text)}</p><div class="mono cf">${esc(p.source && p.source !== BRAND.name ? `Source · ${p.source}` : `${BRAND.name} · ${catalog(p.issue)}`)}</div></figure>`;
  const cap = (j: number) => `<figcaption class="mono">Fig. ${String(j + 1).padStart(2, "0")}</figcaption>`;
  const viz = scenes.map((s, i) => {
    if (s.kind !== "fact") return "";
    const l = timed[i].l, f = figs(timed[i].n, l);
    if (l === "number") return `<div class="viz" data-i="${i}"><div class="ruler"></div></div>`;
    if (l === "film") {
      const m = p.films![timed[i].n]!;
      return `<div class="viz" data-i="${i}"><figure class="film" data-w="${m.width}" data-h="${m.height}"><div class="im"><img class="vf" data-n="${m.frames}" data-dir="${pathToFileURL(m.dir).href}/"></div><div class="mono fb"><span class="chip">${esc(m.label)}</span><span class="tc">00:00:00</span></div><div class="mono fc">${esc(m.credit)}</div><i class="pg"></i></figure></div>`;
    }
    if (!f.length) return "";
    if (l === "collage") return `<div class="viz" data-i="${i}">${f.map((x, j) => (x.clip ? cutting(x.clip) : `<figure class="card"><div class="im">${img(x)}</div>${cap(j)}</figure>`)).join("")}</div>`;
    if (l === "split") return `<div class="viz" data-i="${i}">${f.slice(0, 2).map((x, j) => `<figure class="strip"><div class="im">${img(x)}</div>${cap(j)}</figure>`).join("")}</div>`;
    return `<div class="viz" data-i="${i}"><div class="head qm">&ldquo;</div><figure class="card"><div class="im">${img(f[0])}</div></figure></div>`;
  });

  const html = scenes.map((s, i) => {
    if (s.kind === "hook")
      return `<section class="sc hook"><div class="mono kick">${esc(p.kicker)}</div><h1 class="head stack">${p.script.hook.map((l) => `<span class="ln"><span class="in">${paint(l)}</span></span>`).join("")}</h1></section>`;
    if (s.kind === "fact") {
      const f = facts[timed[i].n];
      const head = `<div class="mono cnt">${f.tag ? `<span class="chip">${esc(f.tag)}</span>` : ""}<span>${String(timed[i].n + 1).padStart(2, "0")}</span><i></i><span>${String(facts.length).padStart(2, "0")}</span></div>`;
      if (timed[i].l === "quote" && f.quote)
        return `<section class="sc fact">${head}<p class="said" data-fit data-max="430" data-min="44">${wordsOf(`\u201C${f.quote.text.replace(/^["\u201C]|["\u201D]$/g, "")}\u201D`)}</p><div class="head by"><span class="slab">${esc(f.quote.by)}</span></div></section>`;
      return `<section class="sc fact">${head}<div class="head key"><span class="slab">${esc(f.key)}</span></div><p class="line" data-fit data-max="236" data-min="40">${wordsOf(f.line, true)}</p>${f.chips?.length ? `<div class="chips">${f.chips.map((c, j) => `<span class="cp">${j === 1 ? `<u class="eq"><b></b><b></b><b></b><b></b></u>` : ""}<em>${esc(c)}</em></span>`).join("")}</div>` : ""}</section>`;
    }
    if (s.kind === "take")
      return `<section class="sc take"><div class="mono kick">Our take</div><p class="quote" data-fit data-max="660" data-min="64">${wordsOf(p.script.take ?? "")}</p></section>`;
    return `<section class="sc end"><div class="big">${stamp(p.issue, section)}</div><div class="head go"><span class="ln"><span class="in"><span class="hl">Full story</span></span></span><span class="ln"><span class="in">${esc(site())}</span></span></div><div class="mono fl">Follow ${esc(BRAND.handle)} · the scene, daily</div></section>`;
  });
  const ticker = [BRAND.name, p.kicker, catalog(p.issue), `Full story on ${site()}`].map((x) => `<b>${esc(x)}</b>`).join("<u></u>") + "<u></u>";
  const body = `
  <div id="stage">
  ${shots.map((x) => `<div class="bk" style="background-image:url(${pathToFileURL(x.back).href})"></div>`).join("")}<div id="cam">${shots.map((x, j) => (x.depth ? `<canvas class="ph lv" data-s="${j}"></canvas>` : `<img class="ph" src="${pathToFileURL(x.file).href}">`)).join("")}</div>
  <div id="shade"></div><div id="under"></div>
  ${viz.filter(Boolean).join("\n  ")}
  <div id="grain"></div><div id="flash"></div>${crop}
  <div class="seg">${scenes.map((s) => `<i style="flex:${s.beats}"><b></b></i>`).join("")}</div>
  <div class="top-left" id="tl">${stamp(p.issue, section)}</div>
  <div class="top-right mono plate"><span class="meter">${Array.from({ length: 12 }, () => "<b></b>").join("")}</span><span>${dotDate(p.date)}</span></div>
  ${html.join("\n  ")}
  <div class="mono tick"><div id="tk">${Array.from({ length: 6 }, () => `<span>${ticker}</span>`).join("")}</div></div>
  <div id="wipe"></div><div class="shut" id="shT"></div><div class="shut" id="shB"></div>
  </div>
  <script>
  var B = ${beat.toFixed(5)}, TOTAL = ${total.toFixed(4)}, SC = ${JSON.stringify(timed)}, RU = ${roundup ? 1 : 0}, LEAD = ${roundup ? Math.max(0, Math.min(shots.length - 1, p.lead ?? 0)) : 0};
  var SH = ${JSON.stringify(shots.map((x) => ({ fx: x.fx, fy: x.fy, mz: +x.maxZoom.toFixed(3) })))}, PH = ${PH};
  var DS = ${JSON.stringify(shots.map((x) => (x.depth ? { p: pathToFileURL(x.file).href, d: pathToFileURL(x.depth.file).href, f: +x.depth.focus.toFixed(3) } : null)))};
  var FX = SH[0] ? SH[0].fx : 540, FY = SH[0] ? SH[0].fy : 400, MZ = SH[0] ? SH[0].mz : 1.3;
  var cl = function (x) { return Math.min(1, Math.max(0, x)); };
  var o3 = function (k) { return 1 - Math.pow(1 - cl(k), 3); }, o5 = function (k) { return 1 - Math.pow(1 - cl(k), 5); };
  var bo = function (k) { k = cl(k) - 1; return 1 + 1.9 * k * k * k + 0.9 * k * k; }; // lands a touch past the mark, then settles
  var $ = function (q, el) { return [].slice.call((el || document).querySelectorAll(q)); };
  // Photos with depth. K: how far the camera has moved sideways and up (as a share of the photo's width).
  // Every pixel looks up the depth of the point it shows and takes its colour from where that point was
  // before the move: three rounds, so the edge of a head does not drag the wall with it. Z is the subject's
  // depth, the plane that stays put.
  var glc = document.createElement('canvas'), gl = null, U = {}, TX = [], pend = [], AMP = 0.034;
  try { gl = glc.getContext('webgl', { preserveDrawingBuffer: true, antialias: false }); } catch (e) {}
  if (gl) {
    var mkSh = function (type, src) { var o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o); return o; }, pr = gl.createProgram();
    gl.attachShader(pr, mkSh(gl.VERTEX_SHADER, 'attribute vec2 a;varying vec2 v;void main(){v=vec2(a.x*.5+.5,.5-a.y*.5);gl_Position=vec4(a,0.,1.);}'));
    gl.attachShader(pr, mkSh(gl.FRAGMENT_SHADER, 'precision highp float;uniform sampler2D P,D;uniform vec2 K;uniform vec4 F;uniform float Z;varying vec2 v;void main(){vec2 uv=F.zw+v*F.xy;vec2 q=uv;for(int i=0;i<3;i++){q=uv+K*(texture2D(D,clamp(q,0.,1.)).r-Z);}gl_FragColor=vec4(texture2D(P,clamp(q,0.,1.)).rgb,1.);}'));
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) gl = null;
    else {
      gl.useProgram(pr);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      var loc = gl.getAttribLocation(pr, 'a'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      ['K', 'F', 'Z'].forEach(function (n) { U[n] = gl.getUniformLocation(pr, n); });
      gl.uniform1i(gl.getUniformLocation(pr, 'P'), 0); gl.uniform1i(gl.getUniformLocation(pr, 'D'), 1);
    }
  }
  var mkTex = function (im) {
    var t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  };
  var ready = Promise.all(DS.map(function (s, j) {
    return s && new Promise(function (res) {
      var a = new Image(), b = new Image(), n = 0;
      a.onload = b.onload = a.onerror = b.onerror = function () {
        if (++n < 2) return;
        var ok = gl && a.naturalWidth && b.naturalWidth, tp = null, td = null;
        try { if (ok) { tp = mkTex(a); td = mkTex(b); } } catch (e) { tp = td = null; } // no texture: the photo is drawn flat
        TX[j] = { im: a, w: a.naturalWidth, h: a.naturalHeight, p: tp && td ? tp : null, d: td, f: s.f };
        res();
      };
      a.src = s.p; b.src = s.d;
    });
  }));
  // Paints one photo's canvas, cut to the canvas's shape the way object-fit: cover would (cv._pos is its object-position).
  function paint(cv, kx, ky) {
    var T = TX[+cv.dataset.s], w = cv.width, h = cv.height;
    if (!T || !T.w || !w || !h) return;
    var ab = w / h, ai = T.w / T.h, sx = 1, sy = 1, ox = 0, oy = 0, pos = cv._pos || [0.5, 0.5];
    if (ai > ab) { sx = ab / ai; ox = (1 - sx) * pos[0]; } else { sy = ai / ab; oy = (1 - sy) * pos[1]; }
    var cx = cv._cx || (cv._cx = cv.getContext('2d'));
    if (!T.p) { cx.drawImage(T.im, ox * T.w, oy * T.h, sx * T.w, sy * T.h, 0, 0, w, h); return; }
    if (glc.width < w || glc.height < h) { glc.width = Math.max(glc.width, w); glc.height = Math.max(glc.height, h); }
    gl.viewport(0, glc.height - h, w, h);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, T.p); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, T.d);
    gl.uniform2f(U.K, kx * AMP, ky * AMP * T.w / T.h); gl.uniform4f(U.F, sx, sy, ox, oy); gl.uniform1f(U.Z, T.f);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    cx.drawImage(glc, 0, 0, w, h, 0, 0, w, h);
  }
  var stage = document.getElementById('stage'), cam = document.getElementById('cam'), wipe = document.getElementById('wipe'), shT = document.getElementById('shT'), shB = document.getElementById('shB');
  var phs = $('.ph'), bks = $('.bk'), ph = phs[0], bk = bks[0], under = document.getElementById('under'), flash = document.getElementById('flash'), grain = document.getElementById('grain'), tk = document.getElementById('tk'), tl = document.getElementById('tl');
  var secs = $('.sc'), segs = $('.seg b'), cells = $('.meter b'), tickW = 600, laid = false;
  var viz = SC.map(function (s, i) { return document.querySelector('.viz[data-i="' + i + '"]'); });
  var hookIn = $('.hook .in'), endIn = $('.end .in'), big = document.querySelector('.end .big'), fl = document.querySelector('.end .fl');
  var STEP = hookIn.length > 1 ? (Math.min(MZ, 1.5) - 1) / (hookIn.length - 1) : 0;
  // Type as wide as the frame: every line is sized to the column, the stack then capped in height.
  function fitW(el, target, max, min) {
    el.style.fontSize = '100px';
    var size = Math.max(min, Math.min(max, 100 * target / el.getBoundingClientRect().width));
    el.style.fontSize = size + 'px';
    return size;
  }
  document.fonts.ready.then(function () {
    var col = document.querySelector('.sc').getBoundingClientRect().width;
    // The headline: every line as wide as the column while the stack fits; a long headline lowers the
    // ceiling instead, so its short lines stop growing and the long ones stay full width.
    var stack = document.querySelector('.stack');
    for (var cap = 300; cap >= 90; cap -= 10) {
      hookIn.forEach(function (el) { fitW(el, col, cap, 60); });
      if (stack.getBoundingClientRect().height <= 700) break;
    }
    $('.key .slab').forEach(function (el) { fitW(el, col, 230, 110); if (el.getBoundingClientRect().width > col) fitW(el, col, 230, 60); }); // a long name still fits the frame
    $('.by .slab').forEach(function (el) { fitW(el, col * 0.62, 110, 54); });
    fitW(endIn[1], col, 240, 80); fitW(endIn[0], col * 0.8, 200, 70);
    fitW(document.querySelector('.end .stamp .w'), col - 84, 260, 90);
    tickW = tk.firstElementChild.getBoundingClientRect().width;
  });
  // Where the pictures of each fact scene go: the room between the top bar and that scene's own text.
  // Runs on the first frame, once every text has its final size.
  function lay() {
    laid = true;
    phs.forEach(function (el) { var T = TX[+el.dataset.s]; if (el.tagName === 'CANVAS' && T) { el.width = Math.min(1512, T.w); el.height = Math.round(el.width * PH / 1080); } });
    SC.forEach(function (s, i) {
      var v = viz[i], el = secs[i];
      if (s.k === 'fact' && s.l === 'number') {
        // A figure counts up to itself from the lowest number with as many digits (so its width holds).
        var sl = el.querySelector('.slab'), m = sl.textContent.match(/^(.*?)(\\d[\\d.,]*\\d|\\d)(.*)$/);
        if (m) {
          var raw = m[2], group = /^\\d{1,3}(,\\d{3})+$/.test(raw), to = parseFloat(group ? raw.replace(/,/g, '') : raw.replace(',', '.')), dec = group ? 0 : (raw.split(/[.,]/)[1] || '').length;
          if (to >= 10) sl._num = { pre: m[1], post: m[3], to: to, from: Math.pow(10, String(Math.floor(to)).length - 1), dec: dec, group: group, comma: !group && raw.indexOf(',') > 0 };
        }
      }
      if (!v) return;
      var top = el.getBoundingClientRect().top, y0 = 326, H = Math.max(280, top - 40 - y0), flip = s.f === 1;
      var put = function (c, x, y, w, h, rot, dir) {
        c.style.left = (flip ? 1080 - x - w : x) + 'px'; c.style.top = (y0 + y) + 'px'; c.style.width = w + 'px'; c.style.height = h + 'px';
        c._r = flip ? -rot : rot; c._d = flip ? -dir : dir;
        var im = c.querySelector('.pic'), ct = c.querySelector('.ct');
        c._z = im ? +im.dataset.z : 1;
        if (ct) { var size = 70; ct.style.fontSize = size + 'px'; while (c.scrollHeight > c.clientHeight + 1 && size > 22) { size -= 2; ct.style.fontSize = size + 'px'; } } // the cutting's headline, as big as its card allows
      };
      if (s.l === 'collage') {
        var cs = $('.card', v);
        put(cs[0], 36, 0, 620, Math.min(H * 0.86, 800), -3.2, -1);
        put(cs[1], 516, H * 0.24, 528, Math.min(H * 0.74, 660), 2.8, 1);
        if (H < 440) cs[2].style.display = 'none'; else put(cs[2], 120, H * 0.64, 340, H * 0.36, -6.5, -1);
      } else if (s.l === 'split') {
        var h1 = Math.round(H * 0.56);
        $('.strip', v).forEach(function (c, j) { c.style.top = (y0 - 14 + (j ? h1 + 12 : 0)) + 'px'; c.style.height = (j ? H - h1 + 2 : h1) + 'px'; c._z = +c.querySelector('.pic').dataset.z; c._d = (j ? 1 : -1) * (flip ? -1 : 1); });
      } else if (s.l === 'quote') {
        put(v.querySelector('.card'), 668, 6, 300, Math.min(H * 0.8, 380), 4, 1);
        v.querySelector('.qm').style.top = (y0 - 60) + 'px';
      } else if (s.l === 'number') v.querySelector('.ruler').style.top = (top - 58) + 'px';
      else if (s.l === 'film') {
        // The band of film: as tall as its frames are, or as the room above the text allows.
        // It starts under the stamp, so its own label and clock stay readable.
        var fm = v.querySelector('.film'), room = H - 70, fh = Math.round(Math.min(room, 1080 * +fm.dataset.h / +fm.dataset.w));
        fm.style.top = Math.round(y0 + 70 + Math.max(0, (room - fh) / 2)) + 'px'; fm.style.height = fh + 'px';
        v._fm = fm; fm._vf = fm.querySelector('.vf'); fm._n = +fm._vf.dataset.n; fm._tc = fm.querySelector('.tc'); fm._pg = fm.querySelector('.pg');
      }
      // A photo with depth is painted into a canvas a little finer than its box, so a slow push-in stays sharp.
      v._lv = $('canvas.lv', v);
      v._lv.forEach(function (cv) {
        var box = cv.parentNode, q = Math.min(1.6, 1.1 * Math.max(1, +cv.dataset.z || 1)), pp = (cv.dataset.pos || '50 50').split(' ');
        cv.width = Math.round(box.clientWidth * q); cv.height = Math.round(box.clientHeight * q); cv._pos = [pp[0] / 100, pp[1] / 100];
      });
    });
  }
  function frame(t) {
    if (!laid) lay();
    t = Math.min(t, TOTAL - 0.0001);
    var i = 0; while (i < SC.length - 1 && t >= SC[i].b - 0.0005) i++;
    var s = SC[i], u = t - s.a, d = s.b - s.a, r = u / d, nx = SC[i + 1];
    var pre = nx ? cl((u - (d - 0.14)) / 0.14) : 0, out = pre * pre; // the last frames before a cut: pictures whip out, the next cut winds up
    var v = viz[i], free = s.k === 'fact' && v && (s.l === 'collage' || s.l === 'split' || s.l === 'film'); // the photo is on the table, not behind the text
    // Which photo: a round-up shows each story's own photo while that story is told, and only then.
    var pi = RU && s.k === 'fact' ? Math.min(s.n, SH.length - 1) : LEAD;
    if (SH.length) { ph = phs[pi]; bk = bks[pi]; FX = SH[pi].fx; FY = SH[pi].fy; MZ = SH[pi].mz; }
    phs.forEach(function (el, j) { el.style.visibility = j === pi ? 'visible' : 'hidden'; });
    bks.forEach(function (el, j) { el.style.visibility = j === pi ? 'visible' : 'hidden'; });
    cam.style.opacity = free ? 0 : 1;
    var beatAt = t / B, sinceKick = (beatAt - Math.floor(beatAt + 0.0005)) * B;
    var kick = s.k === 'take' ? 0 : Math.exp(-Math.max(0, sinceKick) / 0.09);
    var hit = i > 0 ? Math.exp(-u / 0.07) : 0;
    // Camera: zoom z about the subject, which is then moved to (gx, gy) as far as the photo allows.
    var z = 1, gx = FX, gy = FY, look = '', mono = 0, dim = 0.36;
    if (s.k === 'hook') {
      var st = 0; for (var j = 1; j < hookIn.length; j++) st += o5((t - j * B) / 0.16);
      z = 1 + STEP * st + 0.008 * u / B; gx = 540; gy = PH * 0.5; look = 'brightness(' + (1 + 0.07 * kick).toFixed(3) + ')';
    } else if (s.k === 'fact' && s.l === 'quote') {
      z = 1 + 0.4 * (MZ - 1) + 0.05 * r; gx = 540; gy = PH * 0.5; dim = 0.3; look = 'grayscale(1) brightness(.5) blur(7px)';
    } else if (s.k === 'fact') {
      var c = RU ? 0 : s.n % 3; // a round-up opens every story on the same steady move
      if (c === 0) { z = 1 + 0.55 * (MZ - 1) - 0.04 * r; gx = 540; gy = PH * 0.6; }
      else if (c === 1) { z = 1.12 + 0.04 * r; gx = 470 + 60 * r; gy = PH * 0.5; }
      else { z = 1 + 0.8 * (MZ - 1) + 0.04 * r; gx = 560; gy = PH * 0.62; }
      mono = free ? 0 : 1; dim = free ? 0.24 : 0.36; look = 'grayscale(1) brightness(' + (1.16 + 0.1 * kick).toFixed(3) + ') contrast(1.05)';
    } else if (s.k === 'take') {
      z = 1 + 0.35 * (MZ - 1) + 0.05 * r; gx = 540; gy = PH * 0.5; dim = 0.3; look = 'brightness(.62) blur(9px)';
    } else {
      z = 1.05 + 0.03 * r; mono = 1; dim = 0.3; look = 'grayscale(1) contrast(1.1) brightness(' + (0.5 + 0.14 * kick).toFixed(3) + ')';
    }
    z *= 1 + 0.012 * kick + 0.05 * hit;
    if (ph) {
      var tx = Math.max(-(1080 - FX) * (z - 1), Math.min(FX * (z - 1), gx - FX)), ty = Math.max(-(PH - FY) * (z - 1), Math.min(FY * (z - 1), gy - FY));
      ph.style.transformOrigin = FX + 'px ' + FY + 'px';
      ph.style.transform = 'translate(' + tx.toFixed(2) + 'px,' + ty.toFixed(2) + 'px) scale(' + z.toFixed(4) + ')';
      ph.style.filter = look;
      bk.style.filter = 'blur(34px) saturate(1.25) grayscale(' + mono + ') brightness(' + (dim + 0.05 * kick).toFixed(3) + ')';
      // The camera also drifts sideways through the photo's depth: one slow move per scene, never back and forth.
      if (ph.tagName === 'CANVAS' && !free) {
        if (s.k === 'hook') paint(ph, -0.75 + 1.5 * r, 0.14);
        else if (s.k === 'fact') paint(ph, (s.n % 2 ? -1 : 1) * (0.85 - 1.7 * r), -0.1);
        else if (s.k === 'take') paint(ph, 0.55 - 1.1 * r, 0.16 * r);
        else paint(ph, -0.5 + r, 0);
      }
    }
    under.style.transform = 'translateY(' + (s.k === 'fact' ? 150 : 0) + 'px)'; // the scrim starts where the text does
    // The cut into this scene, and the wind-up of the next one.
    var fla = 0, wp = -1, sh = 0, jx = 0, inv = 0;
    if (i === 0) fla = 0.25 * (1 - o3(u / 0.22));
    else if (s.x === 'soft') fla = 0.3 * (1 - o3(u / 0.22));
    else if (s.x === 'drop') fla = 0.8 * (1 - o3(u / 0.22));
    else if (s.x === 'wipe') { if (u < 0.24) wp = 0.5 + 0.5 * o3(u / 0.24); }
    else if (s.x === 'shutter') sh = 1 - o3(u / 0.2);
    else if (s.x === 'glitch') { var g = Math.floor(u * 30 + 0.01); if (g < 5) { jx = [28, -20, 13, -7, 3][g]; inv = g === 0 ? 1 : 0; } fla = 0.3 * (1 - o3(u / 0.14)); }
    if (nx && pre > 0) { if (nx.x === 'wipe') wp = 0.5 * out; else if (nx.x === 'shutter') sh = out; }
    flash.style.opacity = fla.toFixed(3);
    wipe.style.transform = 'translateX(' + (wp < 0 ? -2400 : -2000 + 4000 * wp).toFixed(1) + 'px) skewX(-14deg)';
    shT.style.transform = shB.style.transform = 'scaleY(' + sh.toFixed(4) + ')';
    stage.style.transform = jx ? 'translateX(' + jx + 'px)' : 'none';
    stage.style.filter = inv ? 'invert(1)' : 'none';
    var f = Math.round(t * 30);
    grain.style.transform = 'translate(' + ((f * 97) % 256) + 'px,' + ((f * 57) % 256) + 'px)';
    secs.forEach(function (el, j) { el.style.visibility = j === i ? 'visible' : 'hidden'; });
    viz.forEach(function (el, j) { if (el) el.style.visibility = j === i ? 'visible' : 'hidden'; });
    segs.forEach(function (el, j) { el.style.transform = 'scaleX(' + cl((t - SC[j].a) / (SC[j].b - SC[j].a)).toFixed(4) + ')'; });
    var on = s.k === 'take' ? 2 + Math.round(2 * Math.exp(-((beatAt * 2) % 1) * B / 2 / 0.05)) : Math.round(3 + 9 * Math.exp(-Math.max(0, sinceKick) / 0.16));
    cells.forEach(function (c, j) { c.className = j < on ? 'on' : ''; });
    tk.style.transform = 'translateX(' + (-((t * 110) % tickW)).toFixed(2) + 'px)';
    tl.style.opacity = s.k === 'end' ? 0 : 1;
    var el = secs[i];
    if (s.k === 'hook') hookIn.forEach(function (ln, j) { ln.style.transform = 'translateY(' + (j === 0 ? 0 : 112 * (1 - o5((t - j * B) / 0.22))).toFixed(2) + '%)'; });
    if (s.k === 'fact') {
      // The words land while the voice says them (s.v: when it starts, how long it speaks).
      var ws = $('.w', el), w0 = s.v ? s.v[0] + 0.04 : 0.5 * B, stepW = s.v ? Math.min(0.2, 0.8 * s.v[1] / ws.length) : 0.045;
      var slab = el.querySelector('.slab'), chip = el.querySelector('.chip');
      slab.style.clipPath = 'inset(0 ' + (100 * (1 - o5((u - (s.l === 'quote' ? w0 + ws.length * stepW : 0)) / 0.2))).toFixed(2) + '% 0 0)';
      if (chip) chip.style.clipPath = 'inset(0 ' + (100 * (1 - o5((u - 0.06) / 0.24))).toFixed(2) + '% 0 0)';
      if (slab._num) {
        var q = slab._num, val = q.from + (q.to - q.from) * o3(u / Math.min(0.9, d * 0.4)), txt = val.toFixed(q.dec);
        if (q.group) txt = txt.replace(/\\B(?=(\\d{3})+$)/g, ','); else if (q.comma) txt = txt.replace('.', ',');
        slab.textContent = q.pre + txt + q.post;
      }
      ws.forEach(function (w, j) {
        var k = o3((u - w0 - j * stepW) / 0.2); w.style.opacity = k.toFixed(3); w.style.transform = 'translateY(' + (22 * (1 - k)).toFixed(2) + 'px)';
        if (w.className.indexOf('hi') > 0) w.style.setProperty('--k', o3((u - w0 - j * stepW - 0.1) / 0.3).toFixed(3));
      });
      // The practical facts: one every two beats once the name is up, each with a knock, then alive with the kick.
      $('.cp', el).forEach(function (c, j) {
        var q0 = (2 + 2 * j) * B, kc = cl((u - q0) / 0.28), e = bo(kc), knock = u > q0 ? Math.exp(-(u - q0) / 0.1) : 0;
        c.style.opacity = u >= q0 ? 1 : 0;
        c.style.transform = 'translateY(' + (46 * (1 - e)).toFixed(1) + 'px) scale(' + (0.7 + 0.3 * e + 0.018 * kick).toFixed(4) + ')';
        c.style.background = knock > 0.25 ? '#f4f4f2' : 'rgba(11,11,12,.72)'; c.style.color = knock > 0.25 ? '#0b0b0c' : '#f4f4f2';
        var em = c.lastElementChild, m = em._m || (em._m = em.textContent.match(/^(€)(\\d+)(.*)$/) || []);
        if (m.length) em.textContent = m[1] + Math.round(+m[2] * o3((u - q0) / 0.7)) + m[3];
        $('.eq b', c).forEach(function (b, y) { b.style.transform = 'scaleY(' + (0.22 + 0.78 * Math.abs(Math.sin(Math.floor(beatAt * 4) * (1.7 + y * 0.9) + y)) * (0.55 + 0.45 * kick)).toFixed(3) + ')'; });
      });
      el.querySelector('.cnt i').style.transform = 'scaleX(' + cl(r).toFixed(4) + ')';
      if (v && s.l === 'collage') $('.card', v).forEach(function (c, j) {
        var k = cl((u - 0.02 - j * 0.1) / 0.5), e = bo(k), dir = c._d || 1;
        var x = dir * (1 - e) * 1250, y = (1 - e) * 140 - (5 + 4 * j) * u - out * 1700;
        var rot = (c._r || 0) + dir * (1 - e) * 16 + 0.3 * u * (j % 2 ? -1 : 1), sc = 1 + 0.1 * (1 - o3(k)) + 0.012 * kick;
        c.style.opacity = k > 0 ? 1 : 0;
        c.style.transform = 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px) rotate(' + rot.toFixed(3) + 'deg) scale(' + sc.toFixed(4) + ')';
        c.style.filter = out > 0.02 ? 'blur(' + (10 * out).toFixed(1) + 'px)' : 'none';
        var im = c.querySelector('.pic'); if (im) im.style.transform = 'scale(' + ((c._z || 1) * (1 + 0.06 * r)).toFixed(4) + ')';
        if (im && im.tagName === 'CANVAS') paint(im, dir * (0.9 - 1.8 * r), 0.12 * (j - 1)); // every print has its own way through the picture
      });
      if (v && s.l === 'split') $('.strip', v).forEach(function (c, j) {
        var e = o5((u - j * 0.08) / 0.4), dir = c._d || 1;
        c.style.transform = 'translateX(' + (dir * ((1 - e) * 1100 + out * 1300)).toFixed(1) + 'px)';
        var im = c.querySelector('.pic');
        im.style.transform = 'translateX(' + (dir * (34 - 68 * r)).toFixed(1) + 'px) scale(' + ((c._z || 1) * 1.14 + 0.004 * kick).toFixed(4) + ')';
        if (im.tagName === 'CANVAS') paint(im, dir * (1 - 2 * r), 0);
      });
      if (v && s.l === 'film') {
        // The film plays from its first frame, one frame of it per frame of ours; the band opens like a shutter.
        var fm = v._fm, fr = Math.floor(u * 30 + 0.001), src = fm._vf.dataset.dir + ('000' + (Math.min(fm._n, fr + 1))).slice(-4) + '.jpg';
        if (fm._src !== src) { fm._src = src; fm._vf.src = src; pend.push(fm._vf.decode().catch(function () {})); }
        fm.style.clipPath = 'inset(' + (50 * (1 - o5(u / 0.32))).toFixed(2) + '% 0)';
        fm.style.transform = 'translateX(' + (out * 1300).toFixed(1) + 'px)';
        fm._vf.style.transform = 'scale(' + (1.07 - 0.07 * o3(u / Math.min(d, 2.4))).toFixed(4) + ')';
        fm._tc.textContent = '00:' + ('0' + Math.floor(fr / 30)).slice(-2) + ':' + ('0' + (fr % 30)).slice(-2);
        fm._pg.style.transform = 'scaleX(' + cl(r).toFixed(4) + ')';
      }
      if (v && s.l === 'quote') {
        var qm = v.querySelector('.qm'), pc = v.querySelector('.card'), kq = o3(u / 0.3), e2 = bo(cl((u - 0.08) / 0.5));
        qm.style.opacity = (0.95 * kq * (1 - out)).toFixed(3); qm.style.transform = 'scale(' + (1.25 - 0.25 * kq).toFixed(4) + ')';
        pc.style.opacity = u > 0.08 ? 1 : 0;
        pc.style.transform = 'translate(' + ((1 - e2) * 600).toFixed(1) + 'px,' + (-out * 1500 - 4 * u).toFixed(1) + 'px) rotate(' + ((pc._r || 0) + (1 - e2) * 14).toFixed(3) + 'deg)';
        var qi = pc.querySelector('.pic'); qi.style.transform = 'scale(' + (1.08 + 0.06 * r).toFixed(4) + ')';
        if (qi.tagName === 'CANVAS') paint(qi, 0.8 - 1.6 * r, 0);
      }
      if (v && s.l === 'number') { var ru = v.querySelector('.ruler'); ru.style.transform = 'translateX(' + (-((u * 150) % 40)).toFixed(2) + 'px)'; ru.style.opacity = (0.75 * o3(u / 0.3)).toFixed(3); }
    }
    if (s.k === 'take') {
      var ws2 = $('.w', el), step = Math.min(B / 2, (d - 1.3 * B) / ws2.length);
      ws2.forEach(function (w, j) { var k = o3((u - 0.08 - j * step) / 0.16); w.style.opacity = k.toFixed(3); w.style.transform = 'translateY(' + (18 * (1 - k)).toFixed(2) + 'px)'; });
    }
    if (s.k === 'end') {
      var k0 = o5(u / 0.22);
      big.style.transform = 'scale(' + (1.3 - 0.3 * k0).toFixed(4) + ')'; big.style.opacity = cl(u / 0.04).toFixed(3);
      endIn.forEach(function (ln, j) { ln.style.transform = 'translateY(' + (112 * (1 - o5((u - (j + 1) * B) / 0.22))).toFixed(2) + '%)'; });
      fl.style.opacity = o3((u - 3 * B) / 0.25).toFixed(3);
    }
  }
  // The renderer waits for what draw() returns: the photos' textures on the first frame, then each frame
  // of film as it is decoded.
  var texOk = false;
  window.draw = function (t) {
    if (!texOk) return ready.then(function () { texOk = true; return window.draw(t); });
    pend = [];
    frame(t);
    return pend.length ? Promise.all(pend).then(function () {}) : undefined;
  };
  </script>`;
  const extra = `${frameCss}
  html,body{width:1080px;background-color:#0b0b0c}
  #stage{position:absolute;left:0;top:0;width:1080px;height:1920px;overflow:hidden;background-color:#0b0b0c;background-image:linear-gradient(rgba(244,244,242,.05) 1px,transparent 1px),linear-gradient(90deg,rgba(244,244,242,.05) 1px,transparent 1px);background-size:90px 90px}
  .bk{position:absolute;inset:-70px;background-position:center;background-size:cover}
  #cam{position:absolute;left:0;top:0;width:1080px;height:${PH}px;overflow:hidden${PH < 1920 ? ";-webkit-mask-image:linear-gradient(180deg,#000 0,#000 calc(100% - 300px),transparent 100%);mask-image:linear-gradient(180deg,#000 0,#000 calc(100% - 300px),transparent 100%)" : ""}}
  .ph{position:absolute;left:0;top:0;width:1080px;height:${PH}px;will-change:transform,filter}
  #shade{position:absolute;inset:0;background:linear-gradient(180deg,rgba(11,11,12,.42) 0,rgba(11,11,12,.12) 260px,rgba(11,11,12,0) 400px)}
  #under{position:absolute;left:0;right:0;top:-200px;height:2320px;background:linear-gradient(180deg,rgba(11,11,12,0) 760px,rgba(11,11,12,.5) 960px,rgba(11,11,12,.8) 1160px,rgba(11,11,12,.8) ${Math.max(1160, PH + 200)}px,rgba(11,11,12,${PH < 1920 ? ".45" : ".92"}) 2120px)}
  .viz{position:absolute;inset:0;visibility:hidden}
  .card{position:absolute;margin:0;padding:12px;background:#f4f4f2;box-shadow:0 34px 90px rgba(0,0,0,.6),0 4px 14px rgba(0,0,0,.45);opacity:0;will-change:transform}
  .im{width:100%;height:100%;overflow:hidden;background:#0b0b0c}
  .im img,.im canvas{display:block;width:100%;height:100%;object-fit:cover;will-change:transform}
  .viz figcaption{position:absolute;right:12px;bottom:12px;background:#f4f4f2;color:#0b0b0c;font-size:16px;line-height:1;padding:8px 10px 5px;text-shadow:none}
  .strip{position:absolute;left:0;width:1080px;margin:0;overflow:hidden;border-top:3px solid #f4f4f2;border-bottom:3px solid #f4f4f2;will-change:transform}
  .bw{filter:grayscale(1) contrast(1.08)}
  .film{position:absolute;left:0;width:1080px;margin:0;overflow:hidden;background:#0b0b0c;border-top:3px solid #f4f4f2;border-bottom:3px solid #f4f4f2;will-change:transform,clip-path}
  .film .im{position:absolute;inset:0}
  .film::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(11,11,12,.5) 0,rgba(11,11,12,0) 22%,rgba(11,11,12,0) 74%,rgba(11,11,12,.62) 100%)}
  .fb{position:absolute;z-index:1;left:72px;right:72px;top:24px;display:flex;justify-content:space-between;align-items:center;font-size:19px;line-height:1}
  .fb .tc{background:rgba(11,11,12,.78);padding:8px 10px 5px;font-variant-numeric:tabular-nums;text-shadow:none}
  .fb .tc::before{content:"";display:inline-block;width:10px;height:10px;background:#f4f4f2;margin-right:10px}
  .fc{position:absolute;z-index:1;left:72px;right:72px;bottom:22px;font-size:15px;line-height:1.2;color:#e2e2df;text-shadow:0 1px 3px rgba(0,0,0,.9);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .pg{position:absolute;z-index:1;left:0;right:0;bottom:0;height:6px;background:#f4f4f2;transform-origin:0 50%;transform:scaleX(0)}
  .clip{display:flex;flex-direction:column;padding:26px 28px 22px;color:#0b0b0c;overflow:hidden}
  .clip .ch,.clip .cf{display:flex;justify-content:space-between;font-size:17px;line-height:1;color:#0b0b0c;text-shadow:none}
  .clip .ch{border-bottom:3px solid #0b0b0c;padding-bottom:12px}.clip .cf{border-top:2px solid rgba(11,11,12,.5);padding-top:12px}
  .clip .ct{flex:1;display:flex;align-items:center;margin:14px 0;font-size:70px;line-height:.94;letter-spacing:-.03em;color:#0b0b0c;text-shadow:none}
  .strip figcaption{right:auto;left:72px;bottom:16px}
  .qm{position:absolute;left:56px;font-size:560px;line-height:.9;transform-origin:20% 30%;text-shadow:0 4px 40px rgba(0,0,0,.5)}
  .ruler{position:absolute;left:-80px;width:1300px;height:26px;background:repeating-linear-gradient(90deg,#f4f4f2 0,#f4f4f2 3px,transparent 3px,transparent 40px)}
  #grain{position:absolute;inset:-256px;${p.grain ? `background-image:url(${p.grain});` : ""}background-size:256px 256px;mix-blend-mode:overlay;opacity:.38}
  #flash{position:absolute;inset:0;background:#f4f4f2;opacity:0}
  #wipe{position:absolute;left:-360px;top:-240px;width:1800px;height:2400px;background:#f4f4f2;transform:translateX(-2400px) skewX(-14deg);will-change:transform}
  .shut{position:absolute;left:0;width:1080px;height:962px;background:#0b0b0c;transform:scaleY(0)}
  #shT{top:0;transform-origin:50% 0}#shB{bottom:0;transform-origin:50% 100%}
  .crop i:nth-child(1),.crop i:nth-child(2){top:190px}.crop i:nth-child(3),.crop i:nth-child(4){bottom:380px}
  .seg{position:absolute;left:72px;right:72px;top:250px;display:flex;gap:8px}
  .seg i{height:5px;background:rgba(244,244,242,.32);position:relative;overflow:hidden;box-shadow:0 0 12px rgba(11,11,12,.45)}
  .seg b{position:absolute;inset:0;background:#f4f4f2;transform-origin:0 50%;transform:scaleX(0)}
  .top-left{top:284px;left:72px}.top-left .stamp{padding:14px 16px 11px;gap:6px}.top-left .stamp .w{font-size:44px}.top-left .stamp .n{font-size:14px;padding-top:6px}
  .top-right{top:284px;right:72px;font-size:19px;display:flex;align-items:center;gap:16px;line-height:1}
  .sc{position:absolute;left:72px;right:120px;bottom:530px;visibility:hidden}
  .kick{font-size:25px;margin-bottom:24px}
  .stack{line-height:.88;text-shadow:0 2px 26px rgba(0,0,0,.4)}
  .ln{display:block;overflow:hidden;padding:.13em .05em .07em 0;margin:-.13em 0 -.07em}
  .in{display:inline-block;white-space:nowrap;will-change:transform}
  .cnt{display:flex;align-items:center;gap:16px;font-size:25px;margin-bottom:24px;text-shadow:0 1px 3px rgba(0,0,0,.7)}
  .cnt i{flex:1;height:3px;background:#f4f4f2;transform-origin:0 50%}
  .chip{background:#f4f4f2;color:#0b0b0c;padding:8px 12px 5px;text-shadow:none;white-space:nowrap;line-height:1}
  .key{line-height:.86}
  .slab{display:inline-block;white-space:nowrap;background:#f4f4f2;color:#0b0b0c;padding:.1em .1em .04em;font-variant-numeric:tabular-nums}
  .line{font-size:62px;font-weight:600;line-height:1.12;letter-spacing:-.025em;margin-top:34px;text-shadow:0 2px 20px rgba(0,0,0,.55)}
  .chips{display:flex;flex-wrap:nowrap;gap:14px;margin-top:34px}
  .cp{display:inline-flex;align-items:center;gap:14px;border:3px solid #f4f4f2;padding:15px 20px 11px;font-size:46px;font-weight:700;line-height:1;letter-spacing:-.02em;white-space:nowrap;opacity:0;transform-origin:0 100%;font-variant-numeric:tabular-nums}
  .cp em{font-style:normal}
  .eq{display:inline-flex;align-items:flex-end;gap:5px;height:34px;text-decoration:none}.eq b{display:block;width:7px;height:34px;background:currentColor;transform-origin:50% 100%}
  .w{display:inline-block;will-change:transform,opacity}
  .w.hi{position:relative}
  .w.hi::after{content:"";position:absolute;left:0;right:0;bottom:.01em;height:.085em;background:#f4f4f2;transform-origin:0 50%;transform:scaleX(var(--k,0))}
  .said{font-size:84px;font-style:italic;font-weight:300;line-height:1.05;letter-spacing:-.035em;text-shadow:0 2px 20px rgba(0,0,0,.55)}
  .by{line-height:.86;margin-top:30px}
  .quote{font-size:176px;font-style:italic;font-weight:300;line-height:.98;letter-spacing:-.04em}
  .end .big{transform-origin:50% 60%;margin-bottom:46px}
  .end .stamp{display:flex;padding:36px 42px 28px;gap:14px}.end .stamp .w{align-self:flex-start;white-space:nowrap}.end .stamp .n{font-size:27px;border-top-width:3px;padding-top:14px}
  .go{line-height:.86}
  .fl{font-size:25px;margin-top:38px;color:#e2e2df}
  .tick{position:absolute;left:72px;right:72px;bottom:440px;height:54px;overflow:hidden;border-top:2px solid rgba(244,244,242,.5);font-size:21px;line-height:56px;color:#e2e2df}
  #tk{white-space:nowrap;will-change:transform}
  #tk span{display:inline-block}#tk b{font-weight:500}#tk u{display:inline-block;width:9px;height:9px;background:#f4f4f2;margin:0 22px 2px;text-decoration:none}`;
  return { html: page(body, extra, 1920), width: 1080, height: 1920, name: `${p.slug}-reel` };
}
