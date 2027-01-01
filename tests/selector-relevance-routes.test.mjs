import assert from "node:assert/strict";
import { test } from "node:test";
import { isNonAppPath } from "../src/platform/route.ts";
import { getSelectorHealthForRoute } from "../src/platform/selectors.ts";

// countMatches checks `root instanceof Element` first; Node has no DOM, so give it a class that no stub root is.
globalThis.Element ??= class {};

// A root that "contains" exactly the simple selectors listed. Each registry entry is a comma list, and
// its count is how many of its parts are present, which is all the relevance logic reads.
function page(...present) {
  const have = new Set(present);
  return {
    querySelectorAll(selector) {
      return { length: selector.split(",").filter((part) => have.has(part.trim())).length };
    }
  };
}

function missingRequired(root, route, path) {
  return getSelectorHealthForRoute(root, route, path)
    .filter((item) => item.relevance === "required" && !item.healthy)
    .map((item) => item.surface);
}

const APP_FRAME = "[data-app-frame]";
const PRIMARY = '[data-testid="primaryColumn"]';
const POST = 'article[data-testid="tweet"]';
const SWITCHER = '[data-testid="SideNav_AccountSwitcher_Button"]';
const LOGIN_LINK = 'a[href="/login"]';

test("non-app paths are recognized without catching app routes that share a prefix", () => {
  for (const path of ["/", "/i/flow/login", "/i/jf/onboarding/web", "/account/access", "/i/oauth2/authorize", "/oauth/authorize", "/tos", "/privacy/", "/login"]) {
    assert.equal(isNonAppPath(path), true, path);
  }
  for (const path of ["/home", "/i/history", "/tosser", "/someone", "/account/settings", "/i/flows", "/someone/status/1"]) {
    assert.equal(isNonAppPath(path), false, path);
  }
});

test("sign-in, onboarding, account-access and OAuth pages require nothing", () => {
  for (const path of ["/i/flow/login", "/i/jf/onboarding/web", "/account/access", "/i/oauth2/authorize", "/"]) {
    const required = getSelectorHealthForRoute(page(), "unknown", path).filter((item) => item.relevance === "required");
    assert.deepEqual(required.map((item) => item.surface), [], path);
  }
  // /tos reads as a profile by route shape; the path check has to win.
  assert.deepEqual(missingRequired(page(), "profile", "/tos"), []);
});

test("a logged-out profile with posts but no navigation or action bars is healthy", () => {
  assert.deepEqual(missingRequired(page(APP_FRAME, PRIMARY, POST, LOGIN_LINK), "profile", "/someone"), []);
  assert.deepEqual(missingRequired(page(APP_FRAME, PRIMARY, POST, '[data-testid="signupButton"]'), "status", "/someone/status/1"), []);
});

test("signed-in pages still report missing navigation, even with a sign-in link in view", () => {
  assert.deepEqual(missingRequired(page(APP_FRAME, PRIMARY, SWITCHER), "home", "/home"), ["Navigation"]);
  assert.deepEqual(missingRequired(page(APP_FRAME, PRIMARY, SWITCHER, LOGIN_LINK), "home", "/home"), ["Navigation"]);
  // /i/history is an app page that routes to "unknown"; it keeps every check.
  assert.deepEqual(missingRequired(page(APP_FRAME, PRIMARY, SWITCHER), "unknown", "/i/history"), ["Navigation"]);
  assert.deepEqual(missingRequired(page(SWITCHER), "unknown", "/i/history"), ["App root", "Primary column", "Navigation"]);
});
