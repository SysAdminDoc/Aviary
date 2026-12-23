const TABS = '[data-testid^="AppTabBar_"]';

/** The menu that holds X's Home, Explore and Messages tabs. */
export function findTabMenu(): HTMLElement | null {
  return document.querySelector<HTMLElement>(TABS)?.closest<HTMLElement>("nav") ?? null;
}

/**
 * On a phone X lays the same tabs side by side along the bottom. That bar has no room for another
 * button: added there, it takes the whole width and X's own tabs shrink to nothing.
 */
export function isBottomBar(menu: HTMLElement): boolean {
  // A tab the reader hid has no place at all. One with no width is only squeezed, by our own button.
  const tabs = Array.from(menu.querySelectorAll(TABS))
    .filter((tab) => tab.getClientRects().length > 0)
    .map((tab) => tab.getBoundingClientRect());
  const first = tabs[0];
  if (!first) return false;
  if (tabs.length > 1) return tabs[tabs.length - 1]!.top < first.bottom;
  // One tab can't lie beside another, but only a bar starts in the lower half of the window.
  return menu.getBoundingClientRect().top > window.innerHeight / 2;
}

/** Keeps a floating button above the bar, on the side X doesn't use for its own compose button. */
export function floatAboveBar(button: HTMLElement, bar: HTMLElement | null): void {
  const top = bar?.getBoundingClientRect().top ?? 0;
  // Tabs along the top of the page leave the button's usual corner free.
  const above = top > window.innerHeight / 2;
  button.style.bottom = above ? `${Math.round(window.innerHeight - top) + 12}px` : "";
  button.style.insetInline = above ? "12px auto" : "";
}
