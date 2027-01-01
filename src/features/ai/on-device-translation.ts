import type { FeatureContext } from "../registry.ts";
import { ft } from "../core/feature-i18n.ts";
import { removeFeatureToast, showFeatureToast } from "../core/feature-toast.ts";
import { POST_CONTROL_CLASS } from "../core/post-control.ts";
import { normalizePostLanguage } from "../export/language.ts";
import { EMOJI_PATTERN, readInlineDisplayRaw } from "../../platform/inline-text.ts";
import { errorDetails } from "../../platform/errors.ts";
import { matchLocale } from "../../platform/i18n-locales.ts";

/**
 * Translating a post with the browser's own translator (Chrome 138 and later on a computer).
 *
 * The browser does the work on the device and Aviary sends nothing. The only traffic is the
 * browser fetching a language pack the first time, which is why the menu says so before the press.
 */

interface BrowserTranslator {
  translate(text: string, options?: { signal?: AbortSignal }): Promise<string>;
  destroy(): void;
}

interface TranslatorPair {
  sourceLanguage: string;
  targetLanguage: string;
}

interface TranslatorApi {
  availability(pair: TranslatorPair): Promise<string>;
  create(options: TranslatorPair & {
    signal?: AbortSignal;
    monitor?: (target: EventTarget) => void;
  }): Promise<BrowserTranslator>;
}

export interface TranslationPlan {
  textElement: HTMLElement;
  pair: TranslatorPair;
  /** The browser has to fetch a language pack before it can translate this pair. */
  needsDownload: boolean;
}

interface BrowserLanguageDetector {
  detect(text: string): Promise<Array<{ detectedLanguage: string; confidence: number }>>;
  destroy(): void;
}

interface LanguageDetectorApi {
  availability(): Promise<string>;
  create(): Promise<BrowserLanguageDetector>;
}

const OWNER = "ai.translation";
const BLOCK_ATTR = "data-av-translation";
/** The menu waits on this answer, so a browser that never gives one can't hold it shut. */
const ANSWER_WAIT_MS = 300;
/** A guess below this picks the wrong language pack often enough on short posts to be worse than nothing. */
const DETECTION_CONFIDENCE = 0.8;

/** Every translation on the page, with the text it belongs to and the switch that stops it. */
const shown = new Map<HTMLElement, { textElement: HTMLElement; original: string; stop: AbortController }>();

function translatorApi(): TranslatorApi | undefined {
  const api = (globalThis as { Translator?: Partial<TranslatorApi> }).Translator;
  return typeof api?.availability === "function" && typeof api.create === "function"
    ? (api as TranslatorApi)
    : undefined;
}

function languageDetectorApi(): LanguageDetectorApi | undefined {
  const api = (globalThis as { LanguageDetector?: Partial<LanguageDetectorApi> }).LanguageDetector;
  return typeof api?.availability === "function" && typeof api.create === "function"
    ? (api as LanguageDetectorApi)
    : undefined;
}

/** One detector for the page, made the first time an untagged post needs it. */
let detector: Promise<BrowserLanguageDetector | undefined> | undefined;

function sharedDetector(api: LanguageDetectorApi): Promise<BrowserLanguageDetector | undefined> {
  detector ??= (async () => {
    // Only a model that's already here. Fetching one is a download the reader never asked for.
    if ((await api.availability()) !== "available") return undefined;
    return api.create();
  })().catch(() => undefined);
  const made = detector;
  // A browser that said no may say yes later, once another site has fetched the model.
  void made.then((found) => {
    if (!found && detector === made) detector = undefined;
  });
  return made;
}

/** X tags a post it couldn't place "und", and one with only tags, handles or a few words with a "q" code. */
const isUntagged = (tag: string | null): boolean => tag === null || tag === "und" || /^q[a-t][a-z]$/i.test(tag);

/** The words a language can be told from, without the handles, tags, links and emoji around them. */
function wordsOf(textElement: HTMLElement): string {
  return paragraphs(readInlineDisplayRaw(textElement))
    .flatMap((line) => cutLine(line).filter((piece) => piece.words).map((piece) => piece.text.trim()))
    .join(" ");
}

/**
 * The post's language. X's own tag comes back at once when it names one. An untagged post gets the
 * browser's guess, when it has a detector ready and is sure enough. Undefined means there's no way
 * to know, so nothing needs waiting on.
 */
export function postLanguage(textElement: HTMLElement): string | Promise<string | undefined> | undefined {
  const tag = normalizePostLanguage(textElement.getAttribute("lang"));
  if (tag && !isUntagged(tag)) return tag;
  const api = languageDetectorApi();
  const words = wordsOf(textElement);
  if (!api || !words) return undefined;
  return (async () => {
    try {
      const found = await sharedDetector(api);
      const [best] = (await found?.detect(words)) ?? [];
      if (!best || best.confidence < DETECTION_CONFIDENCE) return undefined;
      const detected = normalizePostLanguage(best.detectedLanguage);
      return detected && !isUntagged(detected) ? detected : undefined;
    } catch {
      return undefined;
    }
  })();
}

/** Frees the detector's model once nothing on the page needs it. */
export function releaseLanguageDetector(): void {
  const made = detector;
  detector = undefined;
  void made?.then((found) => found?.destroy());
}

const baseLanguage = (tag: string): string => tag.split("-")[0] ?? tag;

function languageName(ctx: FeatureContext, tag: string): string {
  const base = tag === "zh-Hant" ? tag : baseLanguage(tag);
  try {
    return new Intl.DisplayNames([ctx.settings.i18n.locale], { type: "language" }).of(base) ?? base;
  } catch {
    return base;
  }
}

/**
 * Whether the browser can put this post into the reader's language. Undefined comes back at once,
 * without a promise, whenever there is nothing to ask, so other browsers open the menu as before.
 */
export function planTranslation(article: Element, ctx: FeatureContext): Promise<TranslationPlan | undefined> | undefined {
  const api = translatorApi();
  const textElement = article.querySelector<HTMLElement>('[data-testid="tweetText"]');
  // Only tags, links or emoji: there's nothing to translate.
  if (!api || !textElement || !wordsOf(textElement)) return undefined;
  const language = postLanguage(textElement);
  if (!language) return undefined;
  // English is what Aviary starts in, so it says less about the reader than the browser does.
  const locale = ctx.settings.i18n.locale;
  const reader = locale === "en" ? globalThis.navigator?.language : locale;
  // Chrome takes "zh-TW" and answers in Simplified Chinese. Only the script's own tag gets Traditional.
  const targetLanguage = matchLocale(reader) === "zh-TW" ? "zh-Hant" : (normalizePostLanguage(reader) ?? "en");
  const sameLanguage = (source: string): boolean => baseLanguage(source) === baseLanguage(targetLanguage);
  if (typeof language === "string" && sameLanguage(language)) return undefined;
  const answer = (async () => {
    try {
      // A tagged post asks the translator in the same turn as the press, as before.
      const sourceLanguage = typeof language === "string" ? language : await language;
      if (!sourceLanguage || sameLanguage(sourceLanguage)) return undefined;
      const pair = { sourceLanguage, targetLanguage };
      const status = await api.availability(pair);
      return status === "available" || status === "downloadable" || status === "downloading"
        ? { textElement, pair, needsDownload: status !== "available" }
        : undefined;
    } catch {
      return undefined;
    }
  })();
  return Promise.race([
    answer,
    new Promise<undefined>((resolve) => {
      setTimeout(() => resolve(undefined), ANSWER_WAIT_MS);
    })
  ]);
}

export function translationHint(ctx: FeatureContext, plan: TranslationPlan): string {
  const hint = plan.needsDownload
    ? ft(ctx, "Into {language}. The first time, your browser downloads a language pack. The post's text stays on this device.")
    : ft(ctx, "Into {language}. The post's text stays on this device.");
  return hint.replace("{language}", () => languageName(ctx, plan.pair.targetLanguage));
}

/** Translates the post and shows the result right under its text, until it is hidden. */
export async function showTranslation(ctx: FeatureContext, plan: TranslationPlan, trigger: HTMLElement): Promise<void> {
  const { textElement, pair } = plan;
  for (const [block, entry] of Array.from(shown)) {
    if (entry.textElement === textElement) removeTranslation(block);
  }
  const original = readInlineDisplayRaw(textElement);
  const stop = new AbortController();

  const block = document.createElement("div");
  block.className = "av-translation";
  block.setAttribute(BLOCK_ATTR, "1");
  block.setAttribute("data-av-ui", "1");
  block.setAttribute("aria-busy", "true");
  // A press in here is for the translation. X would open the post.
  block.addEventListener("click", (event) => event.stopPropagation());

  const text = document.createElement("div");
  text.className = "av-translation-text";
  text.dir = "auto";
  text.setAttribute("role", "status");
  const stage = document.createElement("span");
  const percent = document.createElement("span");
  // The number changes many times a second, which is no good read aloud.
  percent.setAttribute("aria-hidden", "true");
  text.append(stage, percent);

  const foot = document.createElement("div");
  foot.className = "av-translation-foot";
  const hide = footButton(ft(ctx, "Hide"), () => {
    removeTranslation(block);
    if (trigger.isConnected) trigger.focus({ preventScroll: true });
  });
  foot.append(hide);
  block.append(text, foot);

  const say = (words: string, share = ""): void => {
    stage.textContent = words;
    percent.textContent = share;
  };
  say(plan.needsDownload ? ft(ctx, "Downloading the language pack…") : ft(ctx, "Translating…"));
  textElement.after(block);
  shown.set(block, { textElement, original, stop });

  let translator: BrowserTranslator | undefined;
  try {
    const api = translatorApi();
    if (!api) throw new Error("The browser's translator went away");
    translator = await api.create({
      ...pair,
      signal: stop.signal,
      monitor(target) {
        target.addEventListener("downloadprogress", (event) => {
          const loaded = (event as Event & { loaded?: number }).loaded ?? 0;
          if (!plan.needsDownload || !shown.has(block)) return;
          if (loaded >= 1) say(ft(ctx, "Translating…"));
          else {
            say(
              ft(ctx, "Downloading the language pack…"),
              ` ${new Intl.NumberFormat(ctx.settings.i18n.locale, { style: "percent" }).format(loaded)}`
            );
          }
        });
      }
    });
    if (!shown.has(block)) return;
    say(ft(ctx, "Translating…"));
    // One paragraph at a time, because the browser's translator runs separate lines together.
    let translated = "";
    for (const line of paragraphs(original)) {
      translated += await translateLine(line, (words) => translator!.translate(words, { signal: stop.signal }));
    }
    if (!shown.has(block)) return;

    block.removeAttribute("aria-busy");
    text.lang = pair.targetLanguage;
    text.textContent = translated;
    const source = document.createElement("span");
    source.className = "av-translation-source";
    source.textContent = ft(ctx, "Translated from {language} on this device")
      .replace("{language}", () => languageName(ctx, pair.sourceLanguage));
    const copy = footButton(ft(ctx, "Copy"), () => void copyTranslation(ctx, translated));
    foot.prepend(source, copy);
    ctx.diagnostics.info("Post translated by the browser", { ...pair, length: translated.length });
  } catch (error) {
    // Hidden, switched off or scrolled away: whoever stopped it knows.
    if (!shown.has(block)) return;
    removeTranslation(block);
    ctx.diagnostics.warn("The browser could not translate a post", errorDetails(error));
    showFeatureToast(
      (error as Error | undefined)?.name === "NetworkError"
        ? ft(ctx, "The language pack couldn't be downloaded. Check your connection and try again.")
        : ft(ctx, "Your browser couldn't translate this post. Try again."),
      { owner: OWNER, tone: "error", ctx }
    );
  } finally {
    translator?.destroy();
  }
}

/**
 * What stays as the author typed it: handles, tags, links and emoji. Chrome's translator drops the
 * emoji and rewrites the rest (measured in Chrome 159: "#libros" came back as "#books"). As on X, a
 * handle or tag can't start inside a word, so "ana@home" and "C#入門" are words.
 */
const KEPT = new RegExp(
  String.raw`(?<![\w@＠])(?:[@＠]\w{1,15})+(?!\w)(?:['’]\p{L}{1,2}(?!\p{L}))?` +
    String.raw`|(?<![\p{L}\p{M}\p{N}_&])[#＃](?=[\p{N}_]*\p{L})(?:(?!https?:\/\/)[\p{L}\p{M}\p{N}_])+` +
    String.raw`|https?:\/\/[!-~]+` +
    `|${EMOJI_PATTERN}`,
  "gu"
);

/** The lines and the breaks between them, so joining them gives the text back. */
function paragraphs(text: string): string[] {
  return text.trim().split(/(\s*\n\s*)/);
}

interface LinePiece {
  text: string;
  /** Something to translate. The rest is kept, along with the spaces and marks next to it. */
  words: boolean;
}

/** The line in order, so joining the pieces gives it back. */
function cutLine(line: string): LinePiece[] {
  const pieces: LinePiece[] = [];
  const add = (text: string, words = false): void => void (text && pieces.push({ text, words }));
  const addBetween = (from: number, to: number): void => {
    const between = line.slice(from, to);
    if (!/\p{L}/u.test(between)) return add(between);
    // The "." after "@ana" and the "(" before a link go with those, not with the words.
    const before = (from > 0 ? /^[\s\p{Pe}\p{Pf}、。，．！？…:;,.!?-]*/u : /^\s*/).exec(between)![0].length;
    const after = (to < line.length ? /[\s\p{Ps}\p{Pi}¿¡"]*$/u : /\s*$/).exec(between)!.index;
    add(between.slice(0, before));
    add(between.slice(before, after), true);
    add(between.slice(after));
  };
  let from = 0;
  for (const { 0: kept, index } of line.matchAll(KEPT)) {
    addBetween(from, index);
    add(kept);
    from = index + kept.length;
  }
  addBetween(from, line.length);
  return pieces;
}

/** The other language can write "@ana" where this one has "@ana's", and put another mark after a link. */
const keptIn = (text: string): string =>
  (text.match(KEPT) ?? []).map((kept) => kept.replace(/(?:['\u2019]\p{L}+|[.,;:!?)\]}'"]+)$/u, "")).sort().join(" ");

/**
 * A sentence with a handle or a tag in the middle reads best translated in one go, so that's tried
 * first. If any of those came back changed or missing, only the words between them are translated.
 */
async function translateLine(line: string, translate: (words: string) => Promise<string>): Promise<string> {
  const pieces = cutLine(line);
  const isWords = pieces.map((piece) => piece.words);
  const first = isWords.indexOf(true);
  if (first < 0) return line;
  const last = isWords.lastIndexOf(true);
  if (first < last) {
    const sentence = pieces.slice(first, last + 1).map((piece) => piece.text).join("");
    const text = await translate(sentence);
    if (keptIn(text) === keptIn(sentence)) {
      return joined([...pieces.slice(0, first), { text, words: true }, ...pieces.slice(last + 1)]);
    }
  }
  const translated: LinePiece[] = [];
  for (const { text, words } of pieces) translated.push({ text: words ? await translate(text) : text, words });
  return joined(translated);
}

/** Japanese and Chinese put no space between a sentence, a handle and a link. Most languages need one. */
function joined(pieces: LinePiece[]): string {
  let line = "";
  pieces.forEach(({ text, words }, index) => {
    const meets =
      (words || pieces[index - 1]?.words) &&
      (/[\p{L}\p{M}\p{N}_]$/u.test(line)
        ? /^[\p{L}\p{N}@＠#＃]/u.test(text)
        : /[.,;:!?…]$/u.test(line) && /^(?:[@＠#＃]|https?:)/u.test(text));
    line += (meets ? " " : "") + text;
  });
  return line;
}

export function footButton(label: string, onClick: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = POST_CONTROL_CLASS;
  button.textContent = label;
  button.addEventListener("click", onClick);
  return button;
}

async function copyTranslation(ctx: FeatureContext, translated: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(translated);
    showFeatureToast(ft(ctx, "Copied the translation."), { owner: OWNER, ctx });
  } catch {
    showFeatureToast(ft(ctx, "The result couldn't be copied. Your browser blocked clipboard access."), {
      owner: OWNER,
      tone: "error",
      ctx
    });
  }
}

function removeTranslation(block: HTMLElement): void {
  const entry = shown.get(block);
  shown.delete(block);
  entry?.stop.abort();
  block.remove();
}

/** X reuses a row for another post, and a translation must never sit under words it isn't of. */
export function dropStaleTranslations(): void {
  for (const [block, { textElement, original }] of Array.from(shown)) {
    if (!block.isConnected || !textElement.isConnected || readInlineDisplayRaw(textElement) !== original) {
      removeTranslation(block);
    }
  }
}

export function clearTranslations(): void {
  for (const block of Array.from(shown.keys())) removeTranslation(block);
  removeFeatureToast(OWNER);
  releaseLanguageDetector();
}

export const TRANSLATION_CSS = `
.av-translation {
  box-sizing: border-box;
  margin-top: 8px;
  padding: 10px 12px 6px;
  border: 1px solid var(--av-border, rgb(47, 51, 54));
  border-radius: 8px;
  color: var(--av-text, rgb(239, 243, 244));
  font-family: TwitterChirp, Inter, ui-sans-serif, system-ui, sans-serif;
  font-size: 15px;
  line-height: 1.35;
  cursor: auto;
}

.av-translation-text {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.av-translation[aria-busy="true"] .av-translation-text {
  color: var(--av-muted, rgb(132, 139, 145));
  font-variant-numeric: tabular-nums;
}

.av-translation-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
  margin-top: 4px;
}

.av-translation-source {
  flex: 1 1 auto;
  color: var(--av-muted, rgb(132, 139, 145));
  font-size: 13px;
}

@media (forced-colors: active) {
  .av-translation {
    border-color: CanvasText;
  }
}
`;
