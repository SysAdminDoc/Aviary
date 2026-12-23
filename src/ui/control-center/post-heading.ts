import { safeExternalHref } from "../../features/export/text-safety.ts";
import { labelled } from "../../platform/i18n-locales.ts";
import type { PanelContext } from "./panel-context.ts";

/** Who wrote a saved post and when, which tells two of them apart. X's number for it doesn't. */
export function postHeading(ctx: PanelContext, handle: string | null, when: string | null | undefined): string {
  const author = handle ? `@${handle}` : ctx.t("Unknown author");
  return when ? ctx.formatCopy("{author} · {when}", { author, when: ctx.formatWhen(when) }) : author;
}

/** The way back to the post, or nothing when neither its address nor its number was saved. */
export function postLink(
  ctx: PanelContext,
  post: { url: string | null; tweetId: string | null },
  heading: string
): HTMLElement | null {
  const known = post.tweetId && /^\d+$/.test(post.tweetId) ? `https://x.com/i/status/${post.tweetId}` : "";
  const href = safeExternalHref(post.url ?? "") || known;
  if (!href) return null;
  const link = ctx.el("a", "av-button av-button-secondary", ctx.t("View on X"));
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.setAttribute("aria-label", labelled(ctx.t("View on X"), heading, ctx.options.settings.i18n.locale));
  return link;
}
