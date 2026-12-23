import type { FeatureModule } from "../registry.ts";
import { collectArticles } from "../../platform/article-dom.ts";
import { postExpansionControls } from "../../platform/post-expansion.ts";
import { postStatusId } from "../../platform/x-dom-adapter.ts";
import { quotedPost } from "../media/extract.ts";
import { tweetIdFromHref } from "../media/urls.ts";

/**
 * "Show original", the button X puts on a post it has translated, copied from the translation files
 * its web client publishes for each interface language (`messages-logged-in-<language>.json`, read
 * 2026-12-23). Copy new ones from there too: a guess would never match.
 */
const SHOW_ORIGINAL = new Set(
  [
    "Show original", // en, en-gb, and any language without its own
    "عرض الأصلي", // ar
    "Показване на оригинал", // bg
    "আসল দেখান", // bn
    "Mostra l'original", // ca
    "Zobrazit originál", // cs
    "Vis original", // da, no
    "Original zeigen", // de
    "Εμφάνιση πρωτότυπου", // el
    "Mostrar original", // es, pt
    "نشان دادن متن اصلی", // fa
    "Näytä alkuperäinen", // fi
    "Ipakita ang Orihinal", // fil
    "Afficher l'original", // fr
    "ઓરિજીનલ બતાવો", // gu
    "הצגת טקסט מקורי", // he
    "ओरिजिनल दिखाएं", // hi
    "Prikaži original", // hr
    "Eredeti megjelenítése", // hu
    "Tampilkan yang asli", // id
    "Mostra originale", // it
    "原文を表示", // ja
    "ಮೂಲವನ್ನು ತೋರಿಸಿ", // kn
    "원본 보기", // ko
    "मूळ दाखवा", // mr
    "Tunjukkan yang asal", // msa
    "Origineel tonen", // nl
    "Pokaż oryginał", // pl
    "Afișează versiunea originală", // ro
    "Показать оригинал", // ru
    "Zobraziť originál", // sk
    "Прикажи оригинал", // sr
    "Visa originalet", // sv
    "அசலைக் காட்டு", // ta
    "แสดงต้นฉบับ", // th
    "Orijinali göster", // tr
    "Показати оригінал", // uk
    "Hiện bản gốc", // vi
    "显示原文", // zh-cn
    "顯示原文" // zh-tw
  ].map(plain)
);
/**
 * The button that asks X for a translation. "Show translation" is from the same files. The older
 * client says "Translate post" until a post has been translated once; its texts are the ones listed
 * by llpgf/x-grok-visible-translate, and `asksForTranslation` knows the other languages by place.
 */
const TRANSLATE = new Set(
  [
    "Show translation", // en, en-gb, and any language without its own
    "عرض الترجمة", // ar
    "Показване на превод", // bg
    "অনুবাদ দেখান", // bn
    "Mostra la traducció", // ca
    "Zobrazit překlad", // cs
    "Vis oversættelse", // da
    "Übersetzung zeigen", // de
    "Εμφάνιση μετάφρασης", // el
    "Mostrar traducción", // es
    "نشان دادن ترجمه", // fa
    "Näytä käännös", // fi
    "Ipakita ang pagsasalin", // fil
    "Afficher la traduction", // fr
    "અનુવાદ બતાવો", // gu
    "הצגת תרגום", // he
    "अनुवाद दिखाएं", // hi
    "Prikaži prijevod", // hr
    "Fordítás megjelenítése", // hu
    "Tampilkan terjemahan", // id
    "Mostra traduzione", // it
    "翻訳を表示", // ja
    "ಅನುವಾದವನ್ನು ತೋರಿಸಿ", // kn
    "번역 보기", // ko
    "भाषांतर दाखवा", // mr
    "Tunjukkan terjemahan", // msa
    "Vertaling tonen", // nl
    "Vis oversettelse", // no
    "Pokaż tłumaczenie", // pl
    "Mostrar tradução", // pt
    "Afișează traducerea", // ro
    "Показать перевод", // ru
    "Zobraziť preklad", // sk
    "Прикажи превод", // sr
    "Visa översättningen", // sv
    "மொழிபெயர்ப்பைக் காட்டு", // ta
    "แสดงการแปล", // th
    "Çeviriyi göster", // tr
    "Показати переклад", // uk
    "Hiện bản dịch", // vi
    "显示翻译", // zh-cn
    "顯示翻譯", // zh-tw
    "Translate post",
    "投稿を翻訳",
    "게시물 번역하기",
    "게시물 번역",
    "翻译帖子",
    "翻譯貼文"
  ].map(plain)
);
const CONTROL = 'button, [role="button"]';
const POST_WORDS = '[data-testid="tweetText"]';
const NOTE = '[data-testid="birdwatch-pivot"]';
const TRANSLATION_ICON = '[data-icon="icon-logo-grok"]';
/** X draws the button before it listens to it, so a press that changed nothing is made again. */
const PRESS_AGAIN_MS = 500;
const MOST_PRESSES = 4;

let listening = false;
/** How often each text was pressed back, in a post as it is on the page now. */
let presses = new WeakMap<Element, Map<string, number>>();
let retryTimer: ReturnType<typeof setTimeout> | undefined;
/** The texts whose translation the reader asked for. */
const keptTranslated = new Set<string>();

/**
 * Shows what a post's author wrote when X shows a translation of it, by pressing X's own "Show
 * original". X already holds that text, so nothing is requested.
 */
export const originalTextFeature: FeatureModule = {
  id: "layout.originalText",
  title: "Original text of translated posts",
  category: "layout",

  init() {
    stop();
  },

  apply(ctx, root, addedNodes) {
    if (!ctx.settings.layout.showOriginalText) {
      stop();
      return;
    }
    if (!listening) document.addEventListener("click", onReaderClick, true);
    listening = true;
    showOriginals(addedNodes?.length ? addedNodes : [root]);
  },

  destroy() {
    stop();
  }
};

function stop(): void {
  document.removeEventListener("click", onReaderClick, true);
  listening = false;
  clearTimeout(retryTimer);
  retryTimer = undefined;
  presses = new WeakMap();
  keptTranslated.clear();
}

function showOriginals(roots: readonly ParentNode[]): void {
  // A translation arrives as several new nodes in one post, and each leads to the same button.
  const buttons = new Map<HTMLElement, Element>();
  for (const root of roots) {
    for (const article of collectArticles(root, { includeClosest: true })) {
      for (const button of originalButtons(article)) {
        if (!keptTranslated.has(textOf(button, article))) buttons.set(button, article);
      }
    }
  }
  let pressed = false;
  for (const [button, article] of buttons) {
    // X can draw the button anew after each press, or use one again for the next post.
    const key = textOf(button, article);
    const made = presses.get(article) ?? new Map<string, number>();
    presses.set(article, made);
    const times = made.get(key) ?? 0;
    if (times >= MOST_PRESSES) continue;
    made.set(key, times + 1);
    button.click();
    pressed = true;
  }
  if (!pressed || retryTimer !== undefined) return;
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    showOriginals([document]);
  }, PRESS_AGAIN_MS);
}

/** The post's own button, and those of a post it quotes or a note under it. */
function originalButtons(article: Element): HTMLElement[] {
  return Array.from(article.querySelectorAll<HTMLElement>(CONTROL)).filter((control) =>
    SHOW_ORIGINAL.has(plain(control.textContent ?? ""))
  );
}

/** A translation the reader asked X for stays until they go back to the original themselves. */
function onReaderClick(event: MouseEvent): void {
  if (!event.isTrusted || !(event.target instanceof Element)) return;
  const control = event.target.closest(CONTROL);
  const [article] = control ? collectArticles(control, { includeClosest: true }) : [];
  if (!control || !article || control.closest("[data-av-ui]")) return;
  const text = textOf(control, article);
  if (SHOW_ORIGINAL.has(plain(control.textContent ?? ""))) keptTranslated.delete(text);
  else if (asksForTranslation(control, article)) keptTranslated.add(text);
}

/**
 * Known by its text, or by its place: the rebuilt client puts it (and "Retry", when a translation
 * failed) next to a loose Grok icon, the older one right after the post's words.
 */
function asksForTranslation(control: Element, article: Element): boolean {
  const text = plain(control.textContent ?? "");
  if (TRANSLATE.has(text)) return true;
  if (text === "" || postExpansionControls(article).includes(control)) return false;
  const beside = Array.from(control.parentElement?.children ?? []).some(
    (other) => other.querySelector(TRANSLATION_ICON)?.closest(CONTROL) === null
  );
  return beside || control.previousElementSibling?.matches(POST_WORDS) === true;
}

/**
 * Names the text a button is for. A post holds up to three that X translates: its own, the post it
 * quotes and a note. A quoted post opened by itself is still the same text, where X says which post
 * it quotes. Some ads have no id, so theirs go by the advertiser.
 */
function textOf(control: Element, article: Element): string {
  const quote = quotedPost(article);
  const inQuote = quote?.contains(control) === true;
  const quoted = inQuote && (quote.getAttribute("data-href") ?? quote.querySelector('a[href*="/status/"]')?.getAttribute("href"));
  const quotedId = quoted && tweetIdFromHref(quoted);
  if (quotedId) return `${quotedId}:own`;
  const post = postStatusId(article) ?? article.querySelector('[data-testid="User-Name"] a[href^="/"]')?.getAttribute("href");
  return `${post ?? ""}:${inQuote ? "quote" : control.closest(NOTE) ? "note" : "own"}`;
}

function plain(text: string): string {
  return text.replace(/’/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
}
