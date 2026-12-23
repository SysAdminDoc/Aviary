/**
 * Ads are recognized by X's own wording in every language X ships (F466).
 *
 * The strings here were copied from the translation files X publishes for its web client, not from
 * the table the feature uses, so a slip in that table shows up as a post that stays on the page.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let browser;
let page;
let dir;

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "aviary-ad-labels-"));
  const file = path.join(dir, "ads.js");
  await build({
    stdin: {
      contents: `
        export { adProtectionFeature, adLabelLanguageSupported } from "./src/features/privacy/ad-protection.ts";
        export { X_AD_WORDING } from "./src/features/privacy/ad-labels.ts";
      `,
      resolveDir: root,
      loader: "ts"
    },
    outfile: file,
    bundle: true,
    format: "iife",
    globalName: "Aviary",
    platform: "browser",
    target: "es2022",
    logLevel: "silent"
  });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage();
  await page.setContent("<!doctype html><meta charset=utf-8><main></main>");
  await page.addScriptTag({ path: file });
  await page.evaluate(() => {
    /** Draws each sample, runs the feature and answers which ones are still showing. */
    window.shown = async (samples, lang = "") => {
      document.documentElement.lang = lang;
      const main = document.querySelector("main");
      main.replaceChildren();
      for (const [index, html] of samples.entries()) {
        const cell = document.createElement("div");
        cell.dataset.testid = "cellInnerDiv";
        cell.dataset.sample = String(index);
        cell.innerHTML = html;
        main.append(cell);
      }
      const ctx = {
        settings: { privacy: { blockAds: true, networkShield: true } },
        route: { surface: "home" },
        diagnostics: { info() {}, warn() {}, error() {} }
      };
      await Aviary.adProtectionFeature.init(ctx);
      const visible = [...main.children].filter((cell) => cell.querySelector("[data-shown]").getClientRects().length > 0);
      const left = visible.map((cell) => Number(cell.dataset.sample));
      await Aviary.adProtectionFeature.destroy(ctx);
      return left;
    };
  });
});

after(async () => {
  await browser?.close();
  await rm(dir, { recursive: true, force: true });
});

/** A sponsored post: the label sits where the date would be. */
const post = (label) =>
  `<article data-testid="tweet"><div data-testid="User-Name"><span>Brand</span></div><div><span data-shown>${label}</span></div><div data-testid="tweetText"><span>Try our new shoes</span></div></article>`;
/** Someone's own post, with a date. */
const ordinary = (text) =>
  `<article data-testid="tweet"><div data-testid="User-Name"><span>Ada</span></div><a href="/ada/status/1"><time datetime="2026-12-01T10:00:00Z">1h</time></a><div data-testid="tweetText"><span data-shown>${text}</span></div></article>`;
/** The same with no date found, which is how a post looks if X changes its date markup. */
const undated = (text) =>
  `<article data-testid="tweet"><div data-testid="User-Name"><span>Ada</span></div><div data-testid="tweetText"><span data-shown>${text}</span></div></article>`;
const trend = (...lines) => `<div data-testid="trend">${lines.map((line) => `<div data-shown><span>${line}</span></div>`).join("")}</div>`;
const video = (line) => `<div data-testid="videoComponent"><div data-shown>${line}</div></div>`;

/** Ad, Promoted, Paid partnership. */
const WORDING = {
  fr: ["Publicités", "Sponsorisé", "Partenariat rémunéré"],
  ar: ["الإعلان", "مُروَّج", "شراكة مدفوعة"],
  ko: ["광고", "프로모션 중", "유료 파트너십"],
  he: ["מודעה", "מקוּדם", "שותפות בתשלום"],
  de: ["Anzeige", "Gesponsert", "Gesponserte Partnerschaft"],
  ja: ["広告", "プロモーション", "有料パートナーシップ"],
  es: ["Anuncio", "Promocionado", "Colaboración pagada"],
  pt: ["Anúncio", "Promovido", "Parceria paga"],
  it: ["Annuncio", "Sponsorizzato", "Partnership a pagamento"],
  nl: ["Advertentie", "Promoted", "Betaald partnerschap"],
  tr: ["Reklam", "Öne çıkarılan", "Ücretli iş ortaklığı"],
  pl: ["Reklama", "Promowane", "Płatne partnerstwo"],
  hi: ["विज्ञापन", "प्रमोटेड", "पेड साझेदारी"],
  th: ["โฆษณา", "ประชาสัมพันธ์", "พันธมิตรแบบชำระเงิน"],
  ru: ["Реклама", "Продвигается", "Оплачиваемое партнерство"],
  "zh-TW": ["廣告", "推廣", "付費合作關係"],
  "zh-CN": ["广告", "推荐", "付费合作"]
};

test("X's own Ad, Promoted and Paid partnership labels hide the post in each language", async () => {
  for (const [lang, labels] of Object.entries(WORDING)) {
    const left = await page.evaluate(([samples, code]) => window.shown(samples, code), [labels.map(post), lang]);
    assert.deepEqual(left.map((index) => labels[index]), [], lang);
    assert.equal(await page.evaluate((code) => Aviary.adLabelLanguageSupported(code.toLowerCase().split("-")[0]), lang), true, lang);
  }
});

test("labels Aviary already knew still count", async () => {
  const older = ["Sponsored", "Patrocinado", "Publicité", "Bezahlte Partnerschaft", "タイアップ", "프로모션", "إعلان", "מקודם"];
  assert.deepEqual(await page.evaluate((samples) => window.shown(samples), older.map(post)), []);
});

test("every language in the table hides its posts, whatever spacing X puts around the label", async () => {
  const labels = await page.evaluate(() => Object.values(Aviary.X_AD_WORDING).flatMap((entry) => [...entry.post, ...entry.partnership]));
  assert.ok(labels.length > 120, `only ${labels.length} labels`);
  const left = await page.evaluate((samples) => window.shown(samples), labels.map((label) => post(` ${label}\u00a0\n`)));
  assert.deepEqual(left.map((index) => labels[index]), []);
});

test("a sentence with one of the words stays, and so does a post that is only that word", async () => {
  const samples = [
    ordinary("This ad is everywhere"),
    ordinary("Paid partnership with nobody, I just like it"),
    ordinary("Реклама"),
    ordinary("推荐"),
    undated("Die Anzeige war schneller als ich"),
    undated("広告が多すぎる"),
    undated("Reklam"),
    undated("推荐")
  ];
  assert.deepEqual(await page.evaluate((given) => window.shown(given), samples), samples.map((_, index) => index));
});

test("a promoted trend is hidden by X's own wording and a trend about promotion stays", async () => {
  const samples = [
    trend("#Schuhe", "Gesponsert von Marke"),
    trend("#обувь", "Реклама от Бренд"),
    trend("#zapatos", "Promocionado por Marca"),
    trend("#鞋子", "由 品牌 推廣"),
    // These languages put the name first, which is also how an ordinary topic can end.
    `<div data-testid="placementTracking">${trend("#신발", "브랜드 프로모션")}</div>`,
    trend("대한민국에서 트렌드 중", "신인 그룹 프로모션"),
    trend("Trending", "Promoted to captain"),
    trend("日本のトレンド", "由伸"),
    trend("台灣趨勢", "由你決定")
  ];
  assert.deepEqual(await page.evaluate((given) => window.shown(given), samples), [5, 6, 7, 8]);
});

test("an ad before a video is recognized in other languages, and a caption about ads isn't", async () => {
  const samples = [
    video("Video wird nach der Anzeige abgespielt"),
    video("広告をスキップ"),
    video("Video will play after ad"),
    video("Werbung überspringen kostet jetzt extra"),
    video("Our cat video")
  ];
  assert.deepEqual(await page.evaluate((given) => window.shown(given), samples), [3, 4]);
});
