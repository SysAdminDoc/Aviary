import type { FeatureContext, FeatureModule } from "../registry.ts";
import { X_DOM_PART_ATTRIBUTE, snowflakeTime } from "../../platform/x-dom-adapter.ts";

const MARKER = "data-av-abs-time";
const ORIGINAL = "data-av-abs-original";
/** Legacy `<time>` elements, and the rewritten client's permalinks the DOM adapter marks as times. */
const TIME_SELECTOR = `time[datetime], [${X_DOM_PART_ATTRIBUTE}="time"]`;

/**
 * X shows relative timestamps ("2h", "May 18"), which lose the actual time and stop being
 * comparable once a thread is more than a day old. Every legacy `<time>` carries a full
 * `datetime` attribute, so the exact value is already present — it is only the rendered text that
 * is relative. X's rewritten client (December 2026) has no `<time>`; there the exact time comes
 * from the permalink's status id, a Snowflake that encodes when the post was made.
 *
 * The original text is stashed on the element so Off restores exactly what X wrote, rather than
 * Aviary inventing a relative string of its own.
 */
export const absoluteTimeFeature: FeatureModule = {
  id: "appearance.absoluteTime",
  title: "Absolute timestamps",
  category: "appearance",

  init(ctx) {
    applyAbsoluteTime(ctx, document);
  },

  apply(ctx, root) {
    applyAbsoluteTime(ctx, root);
  },

  destroy(ctx) {
    restoreTimestamps();
    ctx.diagnostics.info("Absolute timestamps restored");
  }
};

function applyAbsoluteTime(ctx: FeatureContext, root: ParentNode): void {
  if (!ctx.settings.appearance.absoluteTimestamps) {
    restoreTimestamps();
    return;
  }

  const formatter = buildFormatter(ctx.settings.i18n.locale);
  if (!formatter) {
    return;
  }

  for (const node of collectTimes(root)) {
    const iso = timeOf(node);
    if (!iso) {
      continue;
    }
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) {
      continue;
    }
    const text = formatter.format(parsed);
    if (node.textContent === text) {
      continue;
    }
    const original = node.getAttribute(ORIGINAL) ?? node.textContent ?? "";
    if (!writeText(node, text)) {
      continue;
    }
    node.setAttribute(ORIGINAL, original);
    node.setAttribute(MARKER, "1");
    // X's own tooltip already carries the full date; keep whatever it set.
  }
}

function timeOf(node: Element): string | null {
  const datetime = node.getAttribute("datetime");
  if (datetime) return datetime;
  const id = node.getAttribute("href")?.match(/\/status\/(\d+)/)?.[1];
  return id ? snowflakeTime(id) : null;
}

/**
 * Replaces the visible text. A permalink in the rewritten client is a React-owned element whose
 * only child is a text node; editing that node in place keeps React's reference to it valid, where
 * replacing `textContent` would detach it. Anything with more structure is left alone.
 */
function writeText(node: Element, text: string): boolean {
  if (node.matches("time")) {
    node.textContent = text;
    return true;
  }
  const only = node.childNodes.length === 1 ? node.firstChild : null;
  if (!only || only.nodeType !== 3) return false;
  only.nodeValue = text;
  return true;
}

function collectTimes(root: ParentNode): Element[] {
  const found: Element[] = [];
  if (root instanceof Element && root.matches(TIME_SELECTOR)) {
    found.push(root);
  }
  if ("querySelectorAll" in root) {
    for (const node of Array.from(root.querySelectorAll(TIME_SELECTOR))) {
      found.push(node);
    }
  }
  return found;
}

function buildFormatter(locale: string): Intl.DateTimeFormat | undefined {
  try {
    return new Intl.DateTimeFormat(locale || undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    });
  } catch {
    return undefined;
  }
}

function restoreTimestamps(): void {
  for (const node of Array.from(document.querySelectorAll(`[${MARKER}]`))) {
    const original = node.getAttribute(ORIGINAL);
    if (original !== null) {
      writeText(node, original);
    }
    node.removeAttribute(MARKER);
    node.removeAttribute(ORIGINAL);
  }
}
