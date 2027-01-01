import type { FeatureContext } from "../registry.ts";
import { ft } from "../core/feature-i18n.ts";
import { removeFeatureToast, showFeatureToast } from "../core/feature-toast.ts";
import { readInlineDisplayRaw } from "../../platform/inline-text.ts";
import { errorDetails } from "../../platform/errors.ts";
import { footButton, postLanguage } from "./on-device-translation.ts";

/**
 * Summing up a post with the browser's own summarizer (Chrome 138 and later on a computer).
 *
 * Like "Translate on this device", the browser does the work and Aviary sends nothing. The model
 * is large, and Chrome only lets a page start fetching it from a press, so a summarizer is created
 * in the menu item's click and nowhere else. The panel it shows reuses the translation's look.
 */

interface BrowserSummarizer {
  summarize(text: string, options?: { signal?: AbortSignal }): Promise<string>;
  destroy(): void;
}

interface SummarizerOptions {
  type: "key-points";
  format: "plain-text";
  length: "short";
  expectedInputLanguages: string[];
  outputLanguage: string;
}

interface SummarizerApi {
  availability(options: SummarizerOptions): Promise<string>;
  create(options: SummarizerOptions & {
    signal?: AbortSignal;
    monitor?: (target: EventTarget) => void;
  }): Promise<BrowserSummarizer>;
}

export interface SummaryPlan {
  textElement: HTMLElement;
  options: SummarizerOptions;
  /** The browser has to fetch its model first, which only a press can start. */
  needsDownload: boolean;
}

/** The languages Chrome's summarizer takes in and writes in. A post in any other keeps the prompt. */
const SUMMARIZER_LANGUAGES = new Set(["en", "es", "ja", "de", "fr"]);
const OWNER = "ai.summary";
const BLOCK_ATTR = "data-av-summary";
/** The menu waits on this answer, so a browser that never gives one can't hold it shut. */
const ANSWER_WAIT_MS = 300;

const shown = new Map<HTMLElement, { textElement: HTMLElement; original: string; stop: AbortController }>();

function summarizerApi(): SummarizerApi | undefined {
  const api = (globalThis as { Summarizer?: Partial<SummarizerApi> }).Summarizer;
  return typeof api?.availability === "function" && typeof api.create === "function"
    ? (api as SummarizerApi)
    : undefined;
}

const baseLanguage = (tag: string): string => (tag.split("-")[0] ?? tag).toLowerCase();

/**
 * Whether the browser can sum up this post. Undefined comes back at once, without a promise,
 * whenever there is nothing to ask, so other browsers open the menu as before.
 */
export function planSummary(article: Element, ctx: FeatureContext): Promise<SummaryPlan | undefined> | undefined {
  const api = summarizerApi();
  const textElement = article.querySelector<HTMLElement>('[data-testid="tweetText"]');
  if (!api || !textElement || !/[\p{L}\p{N}]/u.test(readInlineDisplayRaw(textElement))) return undefined;
  const language = postLanguage(textElement);
  if (!language) return undefined;
  const taken = (tag: string): string | undefined => {
    const input = baseLanguage(tag);
    return SUMMARIZER_LANGUAGES.has(input) ? input : undefined;
  };
  if (typeof language === "string" && !taken(language)) return undefined;
  // In the reader's language when the summarizer writes it, otherwise in the post's own.
  const locale = ctx.settings.i18n.locale;
  const reader = baseLanguage(locale === "en" ? (globalThis.navigator?.language ?? "en") : locale);
  const answer = (async () => {
    try {
      const input = taken((typeof language === "string" ? language : await language) ?? "");
      if (!input) return undefined;
      const options: SummarizerOptions = {
        type: "key-points",
        format: "plain-text",
        length: "short",
        expectedInputLanguages: [input],
        outputLanguage: SUMMARIZER_LANGUAGES.has(reader) ? reader : input
      };
      const status = await api.availability(options);
      return status === "available" || status === "downloadable" || status === "downloading"
        ? { textElement, options, needsDownload: status !== "available" }
        : undefined;
    } catch {
      // x.com's permissions policy can refuse the API outright, which lands here.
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

export function summaryHint(ctx: FeatureContext, plan: SummaryPlan): string {
  return plan.needsDownload
    ? ft(ctx, "A few key points. The first time, your browser downloads its summary model. The post's text stays on this device.")
    : ft(ctx, "A few key points. The post's text stays on this device.");
}

/**
 * Sums the post up and shows the points right under its text, until they're hidden. Call it
 * straight from the click: creating the summarizer is what starts a model download, and the
 * browser allows that only while the press still counts as one.
 */
export async function showSummary(ctx: FeatureContext, plan: SummaryPlan, trigger: HTMLElement): Promise<void> {
  const { textElement, options } = plan;
  const api = summarizerApi();
  const stop = new AbortController();
  let pending: Promise<BrowserSummarizer> | undefined;
  // Filled in once the panel is up.
  const panel: { say?: (words: string, share?: string) => void } = {};
  // The first progress report can come before the panel is up, so the latest one is kept.
  let loaded: number | undefined;
  const showProgress = (): void => {
    const say = panel.say;
    if (!say || loaded === undefined || !plan.needsDownload) return;
    if (loaded >= 1) say(ft(ctx, "Summarizing…"));
    else {
      say(
        ft(ctx, "Downloading the summary model…"),
        ` ${new Intl.NumberFormat(ctx.settings.i18n.locale, { style: "percent" }).format(loaded)}`
      );
    }
  };
  try {
    pending = api?.create({
      ...options,
      signal: stop.signal,
      monitor(target) {
        target.addEventListener("downloadprogress", (event) => {
          loaded = (event as Event & { loaded?: number }).loaded ?? 0;
          showProgress();
        });
      }
    });
  } catch (error) {
    pending = Promise.reject(error);
  }
  // A failed start is reported below, with the block it would have gone in.
  pending?.catch(() => undefined);

  for (const [block, entry] of Array.from(shown)) {
    if (entry.textElement === textElement) removeSummary(block);
  }
  const original = readInlineDisplayRaw(textElement);
  const block = document.createElement("div");
  block.className = "av-translation av-summary";
  block.setAttribute(BLOCK_ATTR, "1");
  block.setAttribute("data-av-ui", "1");
  block.setAttribute("aria-busy", "true");
  // A press in here is for the summary. X would open the post.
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
  foot.append(footButton(ft(ctx, "Hide"), () => {
    removeSummary(block);
    if (trigger.isConnected) trigger.focus({ preventScroll: true });
  }));
  block.append(text, foot);
  const say = (words: string, share = ""): void => {
    if (!shown.has(block)) return;
    stage.textContent = words;
    percent.textContent = share;
  };
  panel.say = say;
  textElement.after(block);
  shown.set(block, { textElement, original, stop });
  say(plan.needsDownload ? ft(ctx, "Downloading the summary model…") : ft(ctx, "Summarizing…"));
  showProgress();

  let summarizer: BrowserSummarizer | undefined;
  try {
    if (!pending) throw new Error("The browser's summarizer went away");
    summarizer = await pending;
    if (!shown.has(block)) return;
    say(ft(ctx, "Summarizing…"));
    const summary = (await summarizer.summarize(original, { signal: stop.signal })).trim();
    if (!shown.has(block)) return;
    if (!summary) throw new Error("The summarizer returned nothing");
    block.removeAttribute("aria-busy");
    text.lang = options.outputLanguage;
    text.textContent = summary;
    const source = document.createElement("span");
    source.className = "av-translation-source";
    source.textContent = ft(ctx, "Summarized on this device");
    const copy = footButton(ft(ctx, "Copy"), () => void copySummary(ctx, summary));
    foot.prepend(source, copy);
    ctx.diagnostics.info("Post summarized by the browser", { language: options.expectedInputLanguages[0], length: summary.length });
  } catch (error) {
    // Hidden, switched off or scrolled away: whoever stopped it knows.
    if (!shown.has(block)) return;
    removeSummary(block);
    ctx.diagnostics.warn("The browser could not summarize a post", errorDetails(error));
    showFeatureToast(
      (error as Error | undefined)?.name === "NetworkError"
        ? ft(ctx, "The summary model couldn't be downloaded. Check your connection and try again.")
        : ft(ctx, "Your browser couldn't summarize this post. Try again."),
      { owner: OWNER, tone: "error", ctx }
    );
  } finally {
    summarizer?.destroy();
  }
}

async function copySummary(ctx: FeatureContext, summary: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(summary);
    showFeatureToast(ft(ctx, "Copied the summary."), { owner: OWNER, ctx });
  } catch {
    showFeatureToast(ft(ctx, "The result couldn't be copied. Your browser blocked clipboard access."), {
      owner: OWNER,
      tone: "error",
      ctx
    });
  }
}

function removeSummary(block: HTMLElement): void {
  const entry = shown.get(block);
  shown.delete(block);
  entry?.stop.abort();
  block.remove();
}

/** X reuses a row for another post, and a summary must never sit under words it isn't of. */
export function dropStaleSummaries(): void {
  for (const [block, { textElement, original }] of Array.from(shown)) {
    if (!block.isConnected || !textElement.isConnected || readInlineDisplayRaw(textElement) !== original) {
      removeSummary(block);
    }
  }
}

export function clearSummaries(): void {
  for (const block of Array.from(shown.keys())) removeSummary(block);
  removeFeatureToast(OWNER);
}
