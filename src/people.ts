// Tags artists, clubs, labels and festivals in posts, only with accounts we can prove are theirs
// (identity.ts: checked by hand, or found and proven). Names nobody could confirm wait in
// state/handles-pending.json: they are printed right, and not tagged.
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./config.ts";
import { identify, known } from "./identity.ts";
import { nameKey, properNames } from "./names.ts";

export type Person = { name: string; instagram?: string };
export type Tag = { name: string; username: string };
/** Instagram's own limits: 20 accounts tagged on a photo, 20 mentions in a caption. */
export const MAX_TAGS = 20;

const PENDING = path.join(ROOT, "state", "handles-pending.json");

export function resolveTags(people: Person[] = []): Tag[] {
  const reg = known();
  const tags: Tag[] = [];
  const pending: { name: string; guess?: string; at: string }[] = fs.existsSync(PENDING) ? JSON.parse(fs.readFileSync(PENDING, "utf8")) : [];
  const before = pending.length;
  for (const p of people) {
    const k = nameKey(p.name ?? "");
    if (k.length < 2) continue;
    const h = reg.get(k)?.handle;
    if (h) {
      if (!tags.some((t) => t.username === h)) tags.push({ name: p.name, username: h });
    } else if (!pending.some((x) => nameKey(x.name) === k)) pending.push({ name: p.name, guess: p.instagram?.replace(/^@/, ""), at: new Date().toISOString() });
  }
  if (pending.length !== before) fs.writeFileSync(PENDING, JSON.stringify(pending.slice(-300), null, 2) + "\n");
  return tags.slice(0, MAX_TAGS);
}

/** Looks up whoever we don't know yet (their account and the way they write their name), then resolves the tags. */
export async function findTags(people: Person[] = [], context = ""): Promise<Tag[]> {
  await identify(people.map((p) => p.name), context).catch((e) => console.warn(`  [identity] ${(e as Error).message.slice(0, 160)}`));
  return resolveTags(people);
}

/** People we know who are in the text but the writer left off the list: they get their tag too.
 *  One-word names that are also plain words (Violet, Regal, Justice) are only trusted to the writer. */
export function alsoNamed(text: string, people: Person[]): Person[] {
  const have = new Set(people.map((p) => nameKey(p.name)));
  const flat = ` ${text.replace(/['’]s\b/g, "").replace(/[^\p{L}\p{N}$&:'’.\s-]/gu, " ").replace(/[.:-]+(?=\s|$)/g, " ").replace(/\s+/g, " ")} `;
  const out: Person[] = [];
  for (const [k, p] of known()) {
    if (have.has(k) || k.length < 4 || !(/\s/.test(p.name.trim()) || /[^\x00-\x7F]|\d|\p{Lu}.*\p{Lu}/u.test(p.name))) continue;
    if (flat.includes(` ${p.name} `)) { out.push({ name: p.name }); have.add(k); }
  }
  return out;
}

/** Every text of a post with the names spelled the way their owners spell them. */
export function spellNames<T>(value: T, names: string[]): T {
  if (typeof value === "string") return properNames(value, names) as T;
  if (Array.isArray(value)) return value.map((v) => spellNames(v, names)) as T;
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === "hashtags" || k === "instagram" ? v : spellNames(v, names)])) as T;
  return value;
}
