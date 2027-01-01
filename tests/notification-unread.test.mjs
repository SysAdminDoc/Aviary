import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { THEME_CSS } from "../src/features/appearance/theme.ts";

/**
 * F525: an unread notification on X's rebuilt client gets an edge bar and a light accent tint.
 *
 * The two class lists are X's own, copied from the entry component in its public scripts
 * (2027-01-01): an unread entry adds `before:opacity-100 before:duration-0`, a read one
 * `before:opacity-0` plus its fade. The small stylesheet stands in for X's utilities, in a cascade
 * layer as X's Tailwind build ships them, so the theme has to win the way it would on x.com.
 */

const BASE =
  "relative isolate outline-focus transition-colors before:pointer-events-none before:absolute before:inset-0 before:-z-1 before:bg-hover-subtle dark:before:bg-brand/14 motion-safe:before:transition-opacity focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 px-horizontal py-vertical border-b border-divider xds-layout:border-b-0";
const UNREAD = `${BASE} before:opacity-100 before:duration-0 group/entry cursor-pointer hover:bg-hover-faint`;
const READ = `${BASE} before:opacity-0 motion-safe:before:duration-500 motion-safe:before:ease-in-out group/entry cursor-pointer hover:bg-hover-faint`;
const X_LINK = [29, 155, 240];

const X_UTILITIES = `
@layer utilities {
  *, ::before { box-sizing: border-box; }
  [class~="relative"] { position: relative; }
  [class~="isolate"] { isolation: isolate; }
  [class~="before:absolute"]::before { content: ""; position: absolute; inset: 0; z-index: -1; }
  [class~="before:bg-hover-subtle"]::before { background-color: rgb(247 249 249 / 0.9); }
  [class~="before:opacity-100"]::before { opacity: 1; }
  [class~="before:opacity-0"]::before { opacity: 0; }
}`;

function page(theme, dir = "ltr") {
  const themed = theme ? ` class="av-theme-${theme}" data-av-theme="${theme}"` : "";
  return `<!doctype html><html dir="${dir}"${themed}><head>
<style>${X_UTILITIES}</style><style>${THEME_CSS}</style>
<style>body { margin: 0; background: var(--av-bg, rgb(0, 0, 0)); font: 15px/1.4 sans-serif; }</style>
</head><body>
<div id="unread" class="${UNREAD}">Someone liked your post <a href="/x">link</a></div>
<div id="read" class="${READ}">Someone followed you</div>
</body></html>`;
}

async function settle(tab) {
  await tab.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await document.fonts.ready;
    await Promise.all(
      document.getAnimations().map((animation) => animation.finished.catch(() => undefined))
    );
  });
}

async function read(tab) {
  return tab.evaluate(() => {
    const before = (id) => {
      const style = getComputedStyle(document.getElementById(id), "::before");
      return {
        opacity: style.opacity,
        background: style.backgroundColor,
        leftWidth: style.borderLeftWidth,
        rightWidth: style.borderRightWidth,
        leftStyle: style.borderLeftStyle,
        rightStyle: style.borderRightStyle,
        leftColor: style.borderLeftColor
      };
    };
    const root = getComputedStyle(document.documentElement);
    const token = (name) => root.getPropertyValue(name).trim();
    return {
      unread: before("unread"),
      read: before("read"),
      bg: token("--av-bg"),
      text: token("--av-text"),
      muted: token("--av-muted"),
      accent: token("--av-accent")
    };
  });
}

/** `rgb(r, g, b)`, `rgba(...)` or Chrome's resolved `color(srgb r g b / a)`, as 0-255 channels. */
function parse(value) {
  const rgb = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)/.exec(value);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
  const srgb = /color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)/.exec(value);
  if (srgb) return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255, srgb[4] === undefined ? 1 : Number(srgb[4])];
  throw new Error(`unparsed colour ${value}`);
}

function over([r, g, b, a], [br, bg, bb]) {
  return [r * a + br * (1 - a), g * a + bg * (1 - a), b * a + bb * (1 - a)];
}

function contrast(left, right) {
  const lum = (channels) => {
    const [r, g, b] = channels.map((channel) => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [high, low] = [lum(left), lum(right)].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}

test("an unread notification gets an edge bar and a readable tint in every theme, and read rows don't change (F525)", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const tab = await browser.newPage();
    for (const theme of ["dim", "lightsOut", "graphite", "plum", "midnight", "noir"]) {
      await tab.setContent(page(theme));
      await settle(tab);
      const seen = await read(tab);
      const canvas = over(parse(seen.bg), [0, 0, 0]);
      const row = over(parse(seen.unread.background), canvas);

      assert.equal(seen.unread.opacity, "1", `${theme}: X's own unread state stays in charge`);
      assert.equal(seen.unread.leftWidth, "3px", `${theme}: the unread row has an edge bar`);
      assert.equal(seen.unread.leftStyle, "solid", `${theme}: the bar is a border`);
      const bar = over(parse(seen.unread.leftColor), row);
      assert.ok(contrast(bar, row) >= 3, `${theme}: bar ${contrast(bar, row).toFixed(2)}:1 on the row`);
      assert.ok(contrast(bar, canvas) >= 3, `${theme}: bar ${contrast(bar, canvas).toFixed(2)}:1 on the page`);
      assert.ok(contrast(row, canvas) > 1.1, `${theme}: the unread row is tinted`);
      for (const [name, ink] of [["text", parse(seen.text)], ["muted text", parse(seen.muted)], ["a link", [...X_LINK, 1]]]) {
        const ratio = contrast(over(ink, row), row);
        assert.ok(ratio >= 4.5, `${theme}: ${name} reads at ${ratio.toFixed(2)}:1 on the unread tint`);
      }

      assert.equal(seen.read.leftWidth, "0px", `${theme}: a read row gets no bar`);
      assert.equal(seen.read.opacity, "0", `${theme}: a read row keeps X's faded tint`);
      assert.deepEqual(parse(seen.read.background), [247, 249, 249, 0.9], `${theme}: a read row keeps X's own colour`);
    }

    await tab.setContent(page("noir", "rtl"));
    await settle(tab);
    const rtl = await read(tab);
    assert.equal(rtl.unread.rightWidth, "3px", "right-to-left pages put the bar on the right");
    assert.equal(rtl.unread.leftWidth, "0px", "and not on the left");

    await tab.setContent(page(null));
    await settle(tab);
    const off = await read(tab);
    assert.equal(off.unread.leftWidth, "0px", "with no theme chosen, X is left alone");

    await tab.emulateMedia({ forcedColors: "active" });
    await tab.setContent(page("noir"));
    await settle(tab);
    const forced = await read(tab);
    assert.equal(forced.unread.leftWidth, "3px", "forced colours keeps the bar");
    assert.equal(forced.unread.leftStyle, "solid", "as a solid border");
    assert.equal(forced.read.leftWidth, "0px", "and read rows still have none");
  } finally {
    await browser.close();
  }
});
