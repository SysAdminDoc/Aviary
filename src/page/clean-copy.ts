import { cleanCopiedLink } from "../platform/clean-url.ts";

/** The parts of the page's window that a copy can go through. */
export interface CopyTarget {
  navigator?: { clipboard?: Record<string, unknown> };
  document?: Record<string, unknown> & {
    activeElement?: { value?: unknown; selectionStart?: number | null; selectionEnd?: number | null } | null;
  };
  ClipboardItem?: new (items: Record<string, Promise<Blob>>) => ClipboardItem;
  getSelection?: () => { toString(): string } | null;
  addEventListener(type: string, listener: (event: ClipboardEvent) => void): void;
  removeEventListener(type: string, listener: (event: ClipboardEvent) => void): void;
}

type AnyFunction = (this: unknown, ...args: unknown[]) => unknown;

/**
 * Takes the share token out of a link X's own script is copying.
 *
 * X builds that text in script, so cleaning the links on the page never reached it. A copy leaves by
 * one of three doors: `writeText`, `write` with a ClipboardItem, or the older
 * `execCommand("copy")`. Each is wrapped, and each hands anything that isn't a lone X link straight
 * through. The clipboard is never read, and a copy someone makes by hand doesn't pass through here.
 */
export function installCleanCopy(target: CopyTarget, isOn: () => boolean): () => string {
  const undo: Array<() => boolean> = [];
  const { document: page } = target;
  let clipboard: Record<string, unknown> | undefined;
  try {
    clipboard = target.navigator?.clipboard;
  } catch {
    // Not offered on this page.
  }

  wrap(clipboard, "writeText", (original) => function (...args) {
    const clean = isOn() && typeof args[0] === "string" ? cleanCopiedLink(args[0]) : null;
    return original.apply(this, clean === null ? args : [clean]);
  });

  wrap(clipboard, "write", (original) => function (...args) {
    let items = args[0];
    try {
      if (isOn() && Array.isArray(items) && items.length === 1) {
        items = [cleanItem(items[0] as ClipboardItem, target) ?? items[0]];
      }
    } catch {
      items = args[0];
    }
    // Called at once, with the blobs still pending: waiting first would lose the click's permission.
    return original.apply(this, [items, ...args.slice(1)]);
  });

  wrap(page, "execCommand", (original) => function (...args) {
    if (!isOn() || String(args[0]).toLowerCase() !== "copy") {
      return original.apply(this, args);
    }
    const selected = selectedText(target);
    const onCopy = (event: ClipboardEvent): void => {
      const data = event.clipboardData;
      if (!data) return;
      // A handler on the page may have put its own text in already. That's what would be copied.
      const text = data.getData("text/plain") || (event.defaultPrevented ? "" : selected);
      const clean = cleanCopiedLink(text);
      if (clean === null) return;
      const html = data.getData("text/html");
      data.setData("text/plain", clean);
      if (html) data.setData("text/html", replaceLink(html, text.trim(), clean));
      event.preventDefault();
    };
    target.addEventListener("copy", onCopy);
    try {
      return original.apply(this, args);
    } finally {
      target.removeEventListener("copy", onCopy);
    }
  });

  return () => {
    if (undo.length === 0) return "absent";
    return undo.map((restore) => restore()).every(Boolean) ? "restored" : "wrapped-by-another";
  };

  function wrap(owner: Record<string, unknown> | undefined, key: string, make: (original: AnyFunction) => AnyFunction): void {
    const original = owner?.[key];
    if (!owner || typeof original !== "function") return;
    const inherited = !Object.prototype.hasOwnProperty.call(owner, key);
    const patched = make(original as AnyFunction);
    try {
      owner[key] = patched;
    } catch {
      return;
    }
    undo.push(() => {
      if (owner[key] !== patched) return false;
      if (inherited) delete owner[key];
      else owner[key] = original;
      return true;
    });
  }
}

/** The same item with its link cleaned, or undefined when it holds anything besides text. */
function cleanItem(item: ClipboardItem, target: CopyTarget): ClipboardItem | undefined {
  const Item = target.ClipboardItem;
  const types = Array.from(item?.types ?? []);
  if (!Item || !types.includes("text/plain") || types.some((type) => type !== "text/plain" && type !== "text/html")) {
    return undefined;
  }
  const read = (type: string): Promise<string> => item.getType(type).then((blob) => blob.text());
  const plain = read("text/plain");
  const parts: Record<string, Promise<Blob>> = {
    "text/plain": plain.then((text) => textBlob(cleanCopiedLink(text) ?? text, "text/plain"))
  };
  if (types.includes("text/html")) {
    parts["text/html"] = Promise.all([plain, read("text/html")]).then(([text, html]) => {
      const clean = cleanCopiedLink(text);
      return textBlob(clean === null ? html : replaceLink(html, text.trim(), clean), "text/html");
    });
  }
  return new Item(parts);
}

function textBlob(text: string, type: string): Blob {
  return new Blob([text], { type });
}

function replaceLink(html: string, link: string, clean: string): string {
  return html.split(link.replace(/&/g, "&amp;")).join(clean).split(link).join(clean);
}

function selectedText(target: CopyTarget): string {
  const field = target.document?.activeElement;
  if (typeof field?.value === "string" && typeof field.selectionStart === "number") {
    return field.value.slice(field.selectionStart, field.selectionEnd ?? undefined);
  }
  return target.getSelection?.()?.toString() ?? "";
}
