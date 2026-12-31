import { TIMELINE_ROW_SELECTOR } from "./x-dom-adapter.ts";

/**
 * Closing the space a hidden timeline row leaves, on X's rebuilt client.
 *
 * Its list remembers each row's height and ignores a new one of zero, unless the row is also empty.
 * A row with `display: none` therefore keeps its old height and leaves a blank space. One pixel is a
 * height the list accepts, so the next post moves up. What the row holds stays `display: none`: not
 * drawn, not focusable and not read out, the same as in the legacy client.
 *
 * Rows past the reader's own post limit are left out. Closing those would make X keep loading more.
 */
const REBUILT_ROW = `:is(${TIMELINE_ROW_SELECTOR}):not([data-av-past-limit="1"])`;

/** Goes after the `display: none` rule for the same rows, which still serves the legacy client. */
export function foldedRowCss(...rowSelectors: string[]): string {
  const rows = rowSelectors.map((selector) => `${selector}${REBUILT_ROW}`);
  return `${rows.join(",\n")} {
  display: block !important;
  height: 1px !important;
  min-height: 0 !important;
  margin: 0 !important;
  padding: 0 !important;
  border: 0 !important;
  overflow: hidden !important;
}

${rows.map((row) => `${row} > *`).join(",\n")} {
  display: none !important;
}`;
}
