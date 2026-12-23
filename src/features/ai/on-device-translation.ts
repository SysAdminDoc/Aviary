import type { FeatureContext } from "../registry.ts";
import { ft } from "../core/feature-i18n.ts";
import { removeFeatureToast, showFeatureToast } from "../core/feature-toast.ts";
import { POST_CONTROL_CLASS } from "../core/post-control.ts";
import { normalizePostLanguage } from "../export/language.ts";
import { readInlineDisplayRaw } from "../media/post-card.ts";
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

const OWNER = "ai.translation";
const BLOCK_ATTR = "data-av-translation";
/** The menu waits on this answer, so a browser that never gives one can't hold it shut. */
const ANSWER_WAIT_MS = 300;

/** Every translation on the page, with the text it belongs to and the switch that stops it. */
const shown = new Map<HTMLElement, { textElement: HTMLElement; original: string; stop: AbortController }>();

function translatorApi(): TranslatorApi | undefined {
  const api = (globalThis as { Translator?: Partial<TranslatorApi> }).Translator;
  return typeof api?.availability === "function" && typeof api.create === "function"
    ? (api as TranslatorApi)
    : undefined;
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
  const sourceLanguage = normalizePostLanguage(textElement?.getAttribute("lang"));
  if (!api || !textElement || !sourceLanguage) return undefined;
  // Only tags, links or emoji: there's nothing to translate.
  if (!paragraphs(readInlineDisplayRaw(textElement)).some((line) => aroundWords(line)[1])) return undefined;
  // English is what Aviary starts in, so it says less about the reader than the browser does.
  const locale = ctx.settings.i18n.locale;
  const reader = locale === "en" ? globalThis.navigator?.language : locale;
  // Chrome takes "zh-TW" and answers in Simplified Chinese. Only the script's own tag gets Traditional.
  const targetLanguage = matchLocale(reader) === "zh-TW" ? "zh-Hant" : (normalizePostLanguage(reader) ?? "en");
  if (baseLanguage(sourceLanguage) === baseLanguage(targetLanguage)) return undefined;
  const pair = { sourceLanguage, targetLanguage };
  const answer = (async () => {
    try {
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
      const [before, words, after] = aroundWords(line);
      translated += before + (words && (await translator.translate(words, { signal: stop.signal }))) + after;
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

/** Handles and tags, then a link. A link runs to the end of its characters, so one is enough. */
const KEPT = String.raw`(?=[@#＃h])(?:@\w{1,15}|[#＃][\p{L}\p{M}\p{N}_]+)*(?:https?:\/\/[!-~]+)?`;
/** All of a token is one of those, or no word at all. "@ana's" counts, "@ana今日は" doesn't. */
const KEPT_TOKEN = new RegExp(String.raw`^(?:${KEPT}(?:['’]\p{L}{1,2})?[^\p{L}\p{N}]*|[^\p{L}\p{N}]+)$`, "u");
/** Japanese and Chinese put no space between those and the words, so they're cut off by hand. */
const KEPT_AT_START = new RegExp(`^${KEPT}[、。，．！？…]*`, "u");
const KEPT_AT_END = /(?:(?<!\w)@\w{1,15})+$|https?:\/\/[!-~]+$/u;
const EMOJI_AT_END = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u200d\ufe0f]+$/u;

/** The lines and the breaks between them, so joining them gives the text back. */
function paragraphs(text: string): string[] {
  return text.trim().split(/(\s*\n\s*)/);
}

/**
 * Splits a line into what stands before its words, the words, and what follows them. Emoji, tags,
 * handles and links at either end stay as the author typed them: Chrome's translator drops the
 * emoji and rewrites the rest (measured in Chrome 159: "#libros" came back as "#books").
 */
function aroundWords(line: string): [before: string, words: string, after: string] {
  const tokens = line.split(/(\s+)/);
  const kept = (token: string | undefined): boolean => !token || KEPT_TOKEN.test(token);
  let start = 0;
  let end = tokens.length;
  while (start < end && kept(tokens[start])) start += 1;
  while (end > start && kept(tokens[end - 1])) end -= 1;
  let words = tokens.slice(start, end).join("");
  const stuckBefore = KEPT_AT_START.exec(words)?.[0] ?? "";
  words = words.slice(stuckBefore.length);
  const stuckAfter = KEPT_AT_END.exec(words)?.[0] ?? "";
  words = words.slice(0, words.length - stuckAfter.length);
  const emoji = EMOJI_AT_END.exec(words)?.[0] ?? "";
  return [
    tokens.slice(0, start).join("") + stuckBefore,
    words.slice(0, words.length - emoji.length),
    emoji + stuckAfter + tokens.slice(end).join("")
  ];
}

function footButton(label: string, onClick: () => void): HTMLButtonElement {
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
