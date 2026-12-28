// Names as the artists write them. One key per name whatever the outlet's spelling ("Dvs1", "DVS1";
// "Rødhåd", "Rodhad"; "Go$pel", "GOSPEL"), and the same correct spelling everywhere it is printed.
export const nameKey = (s: string) =>
  s.replace(/[øØ]/g, "o").replace(/[æÆ]/g, "ae").replace(/ß/g, "ss").replace(/[łŁ]/g, "l").replace(/[đĐ]/g, "d").replace(/\$/g, "s").replace(/&/g, " and ")
    .normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Rewrites every mention of these names in `text` with their own spelling. Only spelling changes, never words. */
export function properNames(text: string, names: string[]): string {
  const want = new Map(names.filter((n) => nameKey(n).length >= 2).map((n) => [nameKey(n), n]));
  if (!want.size) return text;
  const longest = Math.max(...[...want.values()].map((n) => n.split(/\s+/).length)) + 1;
  const toks = [...text.matchAll(/\S+/g)].map((m) => ({ at: m.index, s: m[0] }));
  const edits: { from: number; to: number; name: string }[] = [];
  for (let i = 0; i < toks.length; i++) {
    for (let n = Math.min(longest, toks.length - i); n >= 1; n--) {
      const last = toks[i + n - 1];
      const raw = text.slice(toks[i].at, last.at + last.s.length);
      if (raw.includes("\n")) continue;
      const lead = /^[^\p{L}\p{N}@#$&]*/u.exec(raw)![0].length;
      const tail = /(?:['’]s)?[^\p{L}\p{N}$]*$/u.exec(raw.slice(lead))![0].length;
      const core = raw.slice(lead, raw.length - tail);
      const name = want.get(nameKey(core));
      // An all-lowercase match is usually the common word (violet, justice), and @ or # are not names.
      if (!name || /^[@#]/.test(core) || (core === core.toLowerCase() && name !== name.toLowerCase())) continue;
      if (core !== name) edits.push({ from: toks[i].at + lead, to: toks[i].at + raw.length - tail, name });
      i += n - 1;
      break;
    }
  }
  for (const e of edits.reverse()) text = text.slice(0, e.from) + e.name + text.slice(e.to);
  return text;
}

/** An Instagram username as Instagram stores it, or "" when the string can't be one. */
export function cleanHandle(h = ""): string {
  const x = h.trim().replace(/^@/, "").replace(/\/+$/, "");
  if (!/^[A-Za-z0-9._]{2,30}$/.test(x) || /^\.|\.$|\.\./.test(x)) return "";
  if (/^(p|reel|reels|explore|stories|share|accounts|tv|direct|about|developer|legal|instagram|shotgun.*)$/i.test(x)) return "";
  // Share links leave a random id where the username goes ("GckCu2ytcDvro7ZLkp").
  if (x.length >= 11 && !/[._]/.test(x) && /\d/.test(x) && (x.match(/[a-z][A-Z]/g) ?? []).length >= 2) return "";
  return x.toLowerCase();
}

/** The handle reads like the name (ben_klock, officialfatboyslim): agreement between the two is evidence too. */
export function handleFits(handle: string, name: string): boolean {
  const h = handle.replace(/[^a-z0-9]/g, ""), n = nameKey(name).replace(/[^a-z0-9]/g, "");
  if (n.length < 3) return h === n;
  const bare = n.replace(/^(dj|the)(?=.{3})/, "");
  return h.includes(n) || (bare.length >= 4 && h.includes(bare)) || (h.length >= 5 && n.includes(h));
}

// Last words that are not a surname on their own ("Gare Porto", "Hyperdub Records").
const PLAIN_LAST = new Set("ibiza porto lisbon lisboa portugal miami berlin london detroit chicago paris amsterdam croatia club clubs festival records recordings record music musica radio bar room project system soundsystem live magazine house techno disco sound sounds label city park beach space warehouse collective community group agency events trax tracks discos night nights factory world brothers sisters band duo trio media tech instruments audio society orchestra museum gallery hall theatre theater center centre rooftop shelter".split(" "));

/** Artists the post calls by a surname only: "Saunderson, Craig" instead of Kevin Saunderson and Carl Craig. */
export function shortenedNames(fields: Record<string, string>, names: string[]): string[] {
  const out: string[] = [];
  const full = names.filter((n) => n.trim().split(/\s+/).length >= 2);
  for (const [field, text] of Object.entries(fields)) {
    const plain = ` ${text.split(/\s+/).map((w) => nameKey(w.replace(/['’]s\b/, ""))).filter(Boolean).join(" ")} `;
    for (const n of full) {
      const ws = n.split(/\s+/).map(nameKey).filter(Boolean);
      const last = ws.at(-1) ?? "";
      if (last.length < 4 || PLAIN_LAST.has(last) || plain.includes(` ${ws.join(" ")} `)) continue;
      if (!plain.includes(` ${last} `)) continue;
      // The word is there as part of somebody else's full name (Milan Atkins next to Juan Atkins), or as a plain word.
      const others = full.filter((o) => o !== n).map((o) => o.split(/\s+/).map(nameKey).filter(Boolean)).filter((o) => o.includes(last) && plain.includes(` ${o.join(" ")} `));
      const said = new RegExp(`(^|[^\\p{L}])\\p{Lu}[\\p{L}'’-]*`, "u");
      const word = text.split(/\s+/).find((w) => nameKey(w.replace(/['’]s\b/, "")) === last) ?? "";
      if (others.length || !said.test(word)) continue;
      out.push(`${field} says "${word.replace(/[^\p{L}\p{N}'’$-]/gu, "")}": write the name in full, "${n}" (when there is no room, name fewer people, never half a name)`);
    }
  }
  return out;
}

/** Last resort when a rewrite still leaves half a name: the first mention gets the rest of it. */
export function completeNames(text: string, names: string[]): string {
  for (const n of names) {
    if (!shortenedNames({ x: text }, names).some((p) => p.includes(`"${n}"`))) continue;
    const ws = n.trim().split(/\s+/);
    for (let i = 1; i < ws.length; i++) {
      const part = ws.slice(i).join(" ").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`(^|[^\\p{L}\\p{N}@#])${part}(?![\\p{L}\\p{N}])`, "u");
      if (re.test(text)) { text = text.replace(re, (_, a) => a + n); break; }
    }
  }
  return text;
}
