/**
 * The type every control Aviary puts inside X's page uses.
 *
 * X sets its font on each text element through generated classes, never on the containers around
 * them, so `font-family: inherit` on a button placed in X's markup climbs to `<html>` and lands on
 * the browser default: a serif Times New Roman. Chirp comes first so Aviary's controls read as part
 * of X wherever X has loaded it, with the platform sans faces behind it.
 */
export const UI_FONT_STACK =
  'TwitterChirp, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
