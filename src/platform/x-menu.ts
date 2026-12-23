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
  const tabs = menu.querySelectorAll(TABS);
  const first = tabs[0]?.getBoundingClientRect();
  const last = tabs[tabs.length - 1]?.getBoundingClientRect();
  return tabs.length > 1 && first !== undefined && last !== undefined && last.top < first.bottom;
}

/** Keeps a floating button above the bar, on the side X doesn't use for its own compose button. */
export function floatAboveBar(button: HTMLElement, bar: HTMLElement | null): void {
  button.style.bottom = bar ? `${Math.round(window.innerHeight - bar.getBoundingClientRect().top) + 12}px` : "";
  button.style.insetInline = bar ? "12px auto" : "";
}
