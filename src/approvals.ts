// The editor's desk on Telegram. Every post, once prepared (hours before its slot), is sent to the
// HARDMAG bot: the album, the caption and when it goes out. Doing nothing is a yes: the post goes out at
// its time. The buttons are for the exceptions:
//   🚀 Publicar já (goes out on this run)   📲 Publico eu (files, caption and music, to post by hand)
//   🔁 Outro (drop it, prepare another)     🗑 Cancelar (drop it, the slot stays empty)
// Replying to that message with a change ("tira o terceiro parágrafo", "marca o @x") rewrites the caption.
// The row of buttons under each preview is also the status board: it always shows where that post
// stands (scheduled, published with its link, dropped, expired), and a post that didn't go out, or a
// scheduler that stopped for hours, gets a message of its own.
// Why silence is a yes: in the first two weeks 42 of 46 previews were never answered, and waiting for
// an answer made every one of them late (and 8 expire). APPROVAL_HOLD_H (hours an unanswered post
// waits past its time; "✅ Aprovar" then lets it go at once) is 0 unless set; REVIEW_MIN keeps a post prepared at the last minute from going
// out before the editor had a moment to see it.
// Runs at the start of every trigger (--answers: reads the taps and messages) and at the end
// (--previews: sends new posts, brings the boards up to date). Only TELEGRAM_CHAT_ID counts.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { z } from "zod";
import { ROOT, CONFIG } from "./config.ts";
import { loadQueue, saveQueue, expireOld, PUBLISH_WINDOW_H, type QueueItem } from "./queue.ts";
import { telegram, sendAlbum, sendHandoff, manualDeadline } from "./handoff.ts";

export const APPROVAL_HOLD_H = Number(process.env.APPROVAL_HOLD_H || 0); // not the old APPROVAL_WAIT_H: a value left in the repo settings mustn't bring the wait back unasked
export const REVIEW_MIN = Number(process.env.REVIEW_MIN || 15);
export const approvalsOn = () => Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);
// Until when an unanswered post is held back: its time (plus the optional wait), and never less than
// REVIEW_MIN after its preview was sent.
const holdUntil = (i: QueueItem) => Math.max(Date.parse(i.at) + APPROVAL_HOLD_H * 36e5, i.previewAt ? Date.parse(i.previewAt) + REVIEW_MIN * 6e4 : 0);
/** The post was shown on Telegram, has no answer yet and may not go out yet. */
export const awaitingApproval = (i: QueueItem, now = Date.now()) =>
  approvalsOn() && i.previewFor === i.preparedAt && i.approval !== "approved" && now < holdUntil(i);

const STATE = path.join(ROOT, "state", "telegram.json");
const CHAT = () => String(process.env.TELEGRAM_CHAT_ID);
const tag = (i: QueueItem) => `${i.key}.${Date.parse(i.preparedAt).toString(36)}`;
const TZ = "Europe/Lisbon";
const lisbon = (iso: string | number) => new Date(iso).toLocaleString("pt-PT", { timeZone: TZ, weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const hhmm = (iso: string | number) => new Date(iso).toLocaleTimeString("pt-PT", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const dayOf = (iso: string | number) => new Date(iso).toLocaleDateString("en-CA", { timeZone: TZ });
const KIND: Record<string, string> = { news: "Notícia", spotlight: "Artista", agenda: "Guia", poll: "Debate", tip: "Dica", today: "Stories de hoje", reel: "Reel" };
const label = (i: QueueItem) => `${KIND[i.kind] ?? i.kind}: ${i.headline}`;
const send = (text: string, extra: Record<string, unknown> = {}) => telegram("sendMessage", { chat_id: CHAT(), text: text.slice(0, 4096), disable_web_page_preview: true, ...extra });
const CANCELLED = "cancelled on Telegram";
const REJECTED = "rejected on Telegram";

/* ---------- the board: the buttons under a preview always show where the post stands ---------- */

type Btn = { text: string; callback_data?: string; url?: string };
const status = (text: string): Btn[] => [{ text, callback_data: "noop" }];
const windowH = (i: QueueItem) => (i.kind === "agenda" ? 36 : PUBLISH_WINDOW_H);

/** The buttons for the post as it stands, a signature to tell when they changed, and the alert a bad ending deserves. */
function board(i: QueueItem, q: QueueItem[]): { sig: string; rows: Btn[][]; alert?: string } {
  const b = (code: string, text: string): Btn => ({ text, callback_data: `${code}|${tag(i)}` });
  const now = b("n", "🚀 Publicar já");
  const cancel = b("c", "🗑 Cancelar");
  const stories = i.kind === "today";
  if (i.status === "ready") {
    const failing = i.error ? { alert: `⚠️ A publicação falhou, tento de novo na próxima passagem.\n${label(i)}\n\n${i.error}` } : {};
    if (i.asap) return { sig: `asap${i.error ? " err" : ""}`, rows: [status("🚀 Sai na próxima passagem"), [cancel]], ...failing };
    if (i.approval === "approved") return { sig: `approved ${Date.parse(i.at) <= Date.now() ? "due" : i.at}${i.error ? " err" : ""}`, rows: Date.parse(i.at) <= Date.now() ? [status("✅ Sai na próxima passagem"), [cancel]] : [status(`✅ Aprovado · sai ${lisbon(i.at)}`), [now, cancel]], ...failing };
    const ask = APPROVAL_HOLD_H > 0 ? [[b("a", "✅ Aprovar")]] : []; // only when an unanswered post would wait
    return { sig: `new${i.error ? " err" : ""}`, rows: stories ? [...ask, [now, cancel]] : [...ask, [now, b("m", "📲 Publico eu")], [b("r", "🔁 Outro"), cancel]], ...failing };
  }
  if (i.status === "manual") {
    const until = manualDeadline(i);
    return { sig: `manual ${until}`, rows: [status(`📲 Contigo · se não aparecer até ${hhmm(until)}, publico eu`), [b("u", "↩️ Publica tu"), cancel]] };
  }
  if (i.status === "posted") {
    const text = `${i.manualBy === "phone" ? "📲 Publicado por ti" : stories ? "📤 Stories no ar" : "📤 Publicado"} · ${hhmm(i.publishedAt ?? i.at)}${i.manualBy === "auto" ? " (sem música)" : ""}`;
    return { sig: `posted ${i.permalink ? "link" : ""}`, rows: [i.permalink ? [{ text: `${text} · ver`, url: i.permalink }] : status(text)] };
  }
  if (i.error === CANCELLED) return { sig: "cancelled", rows: [status(stories ? "🗑 Cancelado · hoje sem stories" : "🗑 Cancelado · este horário fica vazio")] };
  if (i.error === REJECTED) {
    const last = q.filter((x) => x.key === i.key && x.status === "failed").length >= 2; // plan.ts stops there
    return { sig: `other${last ? " last" : ""}`, rows: [status(last ? "🔁 Descartado · já foram dois, o horário fica vazio" : "🔁 Descartado · vou preparar outro")] };
  }
  if (i.status === "expired")
    return { sig: "expired", rows: [status("⌛ Não saiu · passou da hora")], alert: `⌛ Não saiu: ${label(i)}\n\nEra para ${lisbon(i.at)} e o agendador não passou nas ${windowH(i)} h seguintes.${i.error ? `\nÚltimo erro: ${i.error}` : ""}` };
  const why = /too old/.test(i.error ?? "") ? "a notícia já tinha mais de um dia quando chegou a vez dela" : (i.error ?? "motivo desconhecido");
  return { sig: i.status, rows: [status("⚠️ Não saiu")], alert: `⚠️ Não saiu: ${label(i)}\n\n${why}` };
}

const setKeyboard = (messageId: number | undefined, rows: Btn[][]) =>
  messageId ? telegram("editMessageReplyMarkup", { chat_id: CHAT(), message_id: messageId, reply_markup: { inline_keyboard: rows } }).catch(() => {}) : Promise.resolve();

async function permalink(id: string): Promise<string | undefined> {
  if (!CONFIG.igToken) return;
  const r = await fetch(`https://${CONFIG.igApiHost}/${CONFIG.igApiVersion}/${id}?fields=permalink&access_token=${encodeURIComponent(CONFIG.igToken)}`, { signal: AbortSignal.timeout(15000) });
  return ((await r.json()) as { permalink?: string }).permalink;
}

/** Brings every preview's buttons in line with the queue, and says so when a post didn't go out. */
export async function syncBoards(q: QueueItem[], now = Date.now()): Promise<boolean> {
  let changed = false;
  for (const i of q.filter((x) => x.previewMsgId && x.previewFor === x.preparedAt)) {
    const age = now - Date.parse(i.at);
    if (i.status === "posted" && !i.permalink && i.igMediaId && i.kind !== "today" && age < 36 * 36e5) i.permalink = await permalink(i.igMediaId).catch(() => undefined);
    const bd = board(i, q);
    if (i.board === bd.sig) continue;
    // Posts from before the board existed, long gone: note where they stand, don't dig up old messages.
    if (age < 36 * 36e5) {
      await setKeyboard(i.previewMsgId, bd.rows);
      if (bd.alert && age < 12 * 36e5) await send(bd.alert, { reply_to_message_id: i.previewMsgId, allow_sending_without_reply: true }).catch(() => {});
    }
    i.board = bd.sig;
    changed = true;
  }
  return changed;
}

/* ---------- previews ---------- */

function previewText(i: QueueItem, note = "") {
  const tags = [...new Set([...(i.slideHandles?.flat() ?? []), ...i.handles])];
  const baked = /🎵 (.+)/.exec(i.caption)?.[1]; // a permitted track is in the video (credited in the caption)
  const late = Date.parse(i.at) < Date.now();
  // A post about a record should go out with that record. The API can't add Instagram's music, so the editor is told which one to pick.
  const record = i.release && !baked && i.kind !== "reel" ? `🎵 É um lançamento: ${i.release.artist} – ${i.release.title}. Para sair com esta música, toca em 📲 Publico eu.\n` : "";
  const loop = !baked && i.sound ? `🎵 Som próprio: ${i.sound}\n` : "";
  const voice = i.kind === "reel" ? `🎙️ Reel com narração (${i.spoken?.length ?? 0} falas) e batida própria\n${i.plainVoice ? "⚠️ Saiu com a voz simples: a voz de contador de histórias falhou no GitHub.\n" : ""}` : "";
  const photo = i.photoOf ? `📸 Foto: ${i.photoOf}\n` : "";
  const film = i.film ? `🎬 Vídeo no reel: ${i.film}\n` : "";
  const head = `${note ? note + "\n\n" : ""}📝 ${KIND[i.kind] ?? i.kind} · ${late ? "sai na próxima passagem" : `sai ${lisbon(i.at)}`}\n${baked ? `🎵 Música no vídeo: ${baked}\n` : ""}${record}${loop}${voice}${photo}${film}${tags.length ? `🏷️ ${tags.length} marcações: ${tags.slice(0, 12).map((h) => "@" + h).join(" ")}${tags.length > 12 ? " …" : ""}\n` : ""}\n`;
  const foot = i.kind === "today"
    ? "\n\nSó stories, sem legenda: o texto acima é o resumo. Se não fizeres nada, saem à hora marcada."
    : `\n\nSe não fizeres nada, sai ${APPROVAL_HOLD_H > 0 ? `até ${APPROVAL_HOLD_H} h depois da hora marcada` : "à hora marcada"}. Para mudar a legenda, responde a esta mensagem.`;
  return head + i.caption.slice(0, 4000 - head.length - foot.length) + foot;
}

function ensureClaude() {
  if (spawnSync("claude", ["--version"], { stdio: "ignore" }).status !== 0) spawnSync("npm", ["install", "-g", "-s", "@anthropic-ai/claude-code"], { stdio: "inherit" });
}

async function sendPreview(i: QueueItem, q: QueueItem[], note = "") {
  if (!note) {
    const items = i.kind === "reel" ? [{ type: "video" as const, url: i.videoUrl! }] : [...(i.videoUrl ? [{ type: "video" as const, url: i.videoUrl }] : []), ...i.urls.slice(i.videoUrl ? 1 : 0).map((url) => ({ type: "photo" as const, url }))];
    try {
      if (items.length) await sendAlbum(items, label(i));
      // Every story goes out with music, so the editor gets to hear it.
      const stories = (i.storyVideos ?? []).map((url) => ({ type: "video" as const, url }));
      if (stories.length) await sendAlbum(stories, items.length ? "Stories" : label(i));
    } catch (e) {
      console.warn(`  preview album failed: ${(e as Error).message}`);
    }
  }
  i.approval = undefined;
  const bd = board(i, q);
  const m = await send(previewText(i, note), { reply_markup: { inline_keyboard: bd.rows } });
  // The version this one replaced (fresher news took the slot) points down at it.
  if (i.replaces) await setKeyboard(i.replaces, [status("♻️ Substituído por uma notícia mais fresca ↓")]);
  i.replaces = undefined;
  i.previewMsgId = m.message_id;
  i.previewFor = i.preparedAt;
  i.previewAt ??= new Date().toISOString(); // a caption change doesn't restart the review time
  i.board = bd.sig;
}

export async function sendPreviews(q: QueueItem[]): Promise<boolean> {
  let changed = false;
  for (const i of q.filter((x) => x.status === "ready" && x.previewFor !== x.preparedAt)) {
    try {
      await sendPreview(i, q);
      console.log(`preview sent: ${i.key}`);
      changed = true;
    } catch (e) {
      console.warn(`preview failed for ${i.key}: ${(e as Error).message}`);
    }
  }
  return changed;
}

/* ---------- caption changes ---------- */

const EditSchema = z.object({
  applied: z.boolean().describe("true if the request is a change to the caption text and you made it"),
  caption: z.string().describe("the full new caption (unchanged if not applied)"),
  reply: z.string().describe("one short line to the editor in Portuguese (Portugal): what you changed, or why it can't be done here"),
});

async function editCaption(i: QueueItem, request: string) {
  ensureClaude();
  const { askClaudeJson } = await import("./write.ts");
  return askClaudeJson(
    EditSchema,
    `The editor reviewed this HARDMAG Instagram caption before it goes out and asked for a change. Apply exactly what they asked to the caption, keep everything else as it is (voice, facts, mentions, hashtags, line breaks), and never invent facts. Only @-mention accounts the editor names or that are already there.
If the request is about the images, slides, video or stories (not the text), don't change anything: applied=false, and say that visual changes need 🔁 Outro (a new post is prepared) or to be asked in the Claude session.

Editor's request: ${request}

Caption:
${i.caption}`,
  );
}

/* ---------- what the editor can ask ---------- */

const HELP = `🤖 HARDMAG

Cada post chega aqui horas antes de sair. Se não fizeres nada, sai à hora marcada.

🚀 Publicar já: sai na passagem seguinte do agendador
📲 Publico eu: mando-te os ficheiros, a legenda pronta a copiar e 3 músicas, para publicares tu com som do Instagram. Quando o post aparecer lá, trato dos stories
🔁 Outro: descarto este e preparo outro para o mesmo horário
🗑 Cancelar: descarto este e o horário fica vazio
✏️ Para mudar a legenda, responde à mensagem do post com o que queres ("tira o último parágrafo", "marca o @fulano")

Os botões são lidos em cada passagem do agendador (de 20 em 20 minutos): o botão muda quando o pedido foi tratado.

/fila mostra o que saiu hoje e o que vem aí.`;

function queueText(q: QueueItem[], now = Date.now()) {
  const today = dayOf(now);
  const line = (x: QueueItem, icon: string, t = x.at) => `${icon} ${dayOf(t) === today ? hhmm(t) : lisbon(t)} · ${label(x)}`;
  const mine = q.filter((x) => !x.headline.startsWith("(no post"));
  const out = mine.filter((x) => x.status === "posted" && dayOf(x.publishedAt ?? x.at) === today).sort((a, b) => Date.parse(a.publishedAt ?? a.at) - Date.parse(b.publishedAt ?? b.at));
  const next = mine.filter((x) => x.status === "ready" || x.status === "manual").sort((a, b) => Number(Boolean(b.asap)) - Number(Boolean(a.asap)) || Date.parse(a.at) - Date.parse(b.at));
  const lost = mine.filter((x) => dayOf(x.at) === today && (x.status === "expired" || x.status === "skipped" || (x.status === "failed" && x.error === REJECTED)));
  const reason = (x: QueueItem) => (x.error === CANCELLED ? "cancelado" : x.error === REJECTED ? "descartado" : x.status === "expired" ? "passou da hora" : /too old/.test(x.error ?? "") ? "notícia velha" : "não saiu");
  return [
    out.length ? `Já saiu hoje:\n${out.map((x) => line(x, "📤", x.publishedAt ?? x.at)).join("\n")}` : "",
    `A seguir:\n${next.map((x) => line(x, x.status === "manual" ? "📲" : x.asap ? "🚀" : x.approval === "approved" ? "✅" : "⏳")).join("\n") || "(nada preparado ainda: cada post fica pronto umas 8 h antes da hora)"}`,
    lost.length ? `Não saiu hoje:\n${lost.map((x) => `${line(x, "✖️")} (${reason(x)})`).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
}

/** The time the scheduler last ran before this run (GitHub's record of the workflow), if it can be read. */
function previousRun(): number | undefined {
  if (!process.env.GITHUB_ACTIONS || !process.env.GITHUB_REPOSITORY) return;
  const r = spawnSync("gh", ["api", `repos/${process.env.GITHUB_REPOSITORY}/actions/workflows/post.yml/runs?per_page=5&status=completed`, "--jq", ".workflow_runs[].created_at"], { encoding: "utf8" });
  const times = r.status === 0 ? r.stdout.split("\n").map((t) => Date.parse(t)).filter(Boolean) : [];
  return times.length ? Math.max(...times) : undefined;
}

/** The scheduler stood still and posts paid for it: say it once, when it comes back. */
export async function gapAlert(q: QueueItem[], last = previousRun(), now = Date.now()): Promise<void> {
  if (!last || now - last < 90 * 6e4) return;
  const hit = q.filter((i) => i.status === "ready" && Date.parse(i.at) > last - 20 * 6e4 && Date.parse(i.at) < now - 20 * 6e4);
  if (!hit.length) return;
  const lines = hit.map((i) => {
    const lateMin = Math.round((now - Date.parse(i.at)) / 6e4);
    return now - Date.parse(i.at) > windowH(i) * 36e5 ? `✖️ ${label(i)} (era às ${hhmm(i.at)}, já não sai)` : `⏱ ${label(i)} (era às ${hhmm(i.at)}, sai agora com ${lateMin >= 90 ? `${Math.round(lateMin / 6) / 10} h` : `${lateMin} min`} de atraso)`;
  });
  await send(`⚠️ O agendador esteve parado ${Math.round((now - last) / 36e4) / 10} h (das ${hhmm(last)} às ${hhmm(now)}).\n\n${lines.join("\n")}\n\nO gatilho que acorda o agendador de 20 em 20 minutos não disparou nesse intervalo.`).catch(() => {});
}

type Update = { update_id: number; callback_query?: any; message?: any };

export async function processAnswers(q: QueueItem[]): Promise<boolean> {
  const st = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : { offset: 0 };
  if (st.commands !== 2) {
    await telegram("setMyCommands", { commands: [{ command: "fila", description: "O que saiu hoje e o que vem aí" }, { command: "ajuda", description: "Como funcionam os botões" }] }).then(() => (st.commands = 2)).catch(() => {});
  }
  const updates: Update[] = (await telegram("getUpdates", { offset: st.offset, timeout: 0, allowed_updates: ["message", "callback_query"] })) ?? [];
  let changed = false;
  for (const u of updates) {
    st.offset = u.update_id + 1;
    const from = String(u.callback_query?.message?.chat?.id ?? u.message?.chat?.id ?? "");
    if (from !== CHAT()) continue;
    try {
      if (u.callback_query) changed = (await onButton(q, u.callback_query)) || changed;
      else if (u.message?.text) changed = (await onMessage(q, u.message)) || changed;
    } catch (e) {
      console.warn(`approvals: update ${u.update_id} failed: ${(e as Error).message}`);
    }
  }
  fs.writeFileSync(STATE, JSON.stringify(st, null, 2) + "\n");
  changed = (await syncBoards(q)) || changed; // the taps show at once, not at the end of the run
  return changed;
}

async function onButton(q: QueueItem[], cb: any): Promise<boolean> {
  telegram("answerCallbackQuery", { callback_query_id: cb.id }).catch(() => {}); // usually too late to matter: the tap is read on the next run
  const [action, t] = String(cb.data).split("|");
  if (!t) return false; // a status row
  const i = q.find((x) => tag(x) === t);
  const msgId: number = cb.message.message_id;
  if (!i) {
    await setKeyboard(msgId, [status("♻️ Esta versão já foi substituída")]);
    return false;
  }
  const allowed = i.status === "ready" ? "anmrc" : i.status === "manual" ? "urc" : "";
  if (!allowed.includes(action)) {
    await setKeyboard(msgId, board(i, q).rows); // an old row of buttons: show where the post really stands
    return false;
  }
  console.log(`telegram: ${action} on ${i.key}`);
  if (action === "a") {
    i.approval = "approved";
  } else if (action === "n") {
    i.approval = "approved";
    i.asap = true;
    if (Date.parse(i.at) > Date.now()) i.at = new Date().toISOString();
  } else if (action === "m" && i.kind !== "today") {
    ensureClaude(); // music suggestions
    const r = await sendHandoff(i);
    if (!r.telegram) return false;
    i.status = "manual";
    i.manualSentAt = new Date().toISOString();
  } else if (action === "u") {
    i.status = "ready";
    i.manualSentAt = undefined;
    i.approval = "approved";
  } else if (action === "r" && i.kind !== "today") {
    i.approval = "rejected";
    i.status = "failed";
    i.error = REJECTED;
  } else if (action === "c" || action === "r") {
    i.approval = "rejected";
    i.status = "skipped";
    i.error = CANCELLED;
  } else return false;
  return true;
}

async function onMessage(q: QueueItem[], msg: any): Promise<boolean> {
  const text: string = msg.text.trim();
  const replyTo: number | undefined = msg.reply_to_message?.message_id;
  const i = replyTo ? q.find((x) => x.previewMsgId === replyTo) : undefined;
  const reply = (t: string) => send(t, { reply_to_message_id: msg.message_id, allow_sending_without_reply: true });
  const answer = /^\/(ajuda|help|start)/i.test(text) ? send(HELP)
    : /^\/(fila|hoje)/i.test(text) ? send(`📋 HARDMAG\n\n${queueText(q)}`)
    : !i ? reply("Para mudar um post, responde à mensagem dele (a que tem os botões).\n/fila mostra o que vem aí, /ajuda explica os botões.")
    : undefined;
  if (answer || !i) {
    await answer;
    return false;
  }
  if (i.status !== "ready" || i.kind === "today") {
    await reply(i.kind === "today" ? "Estes são só stories, não têm legenda para mudar. Para os refazer, cancela-os e pede a mudança na sessão do Claude." : i.status === "manual" ? "Este está contigo: muda a legenda ao colar no Instagram. Ou carrega em ↩️ Publica tu e pede a mudança outra vez." : "Este já não dá para mudar.");
    return false;
  }
  console.log(`edit request for ${i.key}: ${text.slice(0, 80)}`);
  const out = await editCaption(i, text);
  if (!out?.applied || !out.caption.trim() || /undefined|null|\[object/i.test(out.caption)) {
    await reply(out?.reply || "Não consegui aplicar essa mudança. Tenta dizer de outra forma.");
    return false;
  }
  i.caption = out.caption.trim();
  i.checks = [...i.checks.filter((c) => !c.startsWith("edited")), `edited on Telegram: ${text.slice(0, 60)}`];
  const keep = i.approval;
  await setKeyboard(replyTo, [status("✏️ Legenda alterada · a versão nova está abaixo")]);
  await sendPreview(i, q, `✏️ ${out.reply}`);
  if (keep === "approved") {
    i.approval = keep; // changing the caption isn't taking the yes back
    await syncBoards(q);
  }
  return true;
}

if (process.argv[1]?.endsWith("approvals.ts")) {
  if (!approvalsOn()) {
    console.log("approvals: Telegram not set up");
  } else {
    const q = loadQueue();
    let changed = false;
    const safe = <T>(p: Promise<T>, or: T) => p.catch((e) => (console.warn(`approvals: ${(e as Error).message}`), or));
    if (!process.argv.includes("--previews")) {
      await safe(gapAlert(q), undefined);
      changed = (await safe(processAnswers(q), false)) || changed;
    }
    if (!process.argv.includes("--answers")) {
      changed = expireOld(q) || changed; // the publisher only runs when something is due: a post that missed its window is caught here
      changed = (await safe(sendPreviews(q), false)) || changed;
      changed = (await safe(syncBoards(q), false)) || changed;
    }
    if (changed) saveQueue(q);
  }
}
