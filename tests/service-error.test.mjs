import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { runAiPrompt } from "../src/features/integrations/ai-provider.ts";
import { pingAria2Version } from "../src/features/integrations/aria2.ts";
import { crosspost } from "../src/features/integrations/crosspost.ts";
import { resetLocalOnlyPolicy, setLocalOnlyPolicy } from "../src/features/integrations/network-policy.ts";
import { explainServiceError, isUnreachable } from "../src/features/integrations/service-error.ts";
import { cloneSettings, DEFAULT_SETTINGS } from "../src/platform/settings.ts";

const realFetch = globalThis.fetch;
const ctx = { settings: cloneSettings(DEFAULT_SETTINGS) };
const explain = (raw) => explainServiceError(ctx, raw);

/** Every message here comes from the real integration, so rewording one there fails here. */
const integrations = () => cloneSettings(DEFAULT_SETTINGS).integrations;
const answering = (status, body = {}) => {
  globalThis.fetch = async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
};
const mastodon = () => {
  const settings = integrations();
  Object.assign(settings.mastodon, { enabled: true, instance: "https://social.example", token: "fixture-token" });
  return settings;
};

beforeEach(() => setLocalOnlyPolicy(() => false));
afterEach(() => {
  globalThis.fetch = realFetch;
  resetLocalOnlyPolicy();
});

test("an AI provider that isn't set up says what to add and where", async () => {
  const ai = integrations().ai;
  const ask = async (over) => explain((await runAiPrompt({ ...ai, ...over }, { prompt: "hi" })).error);
  assert.equal(await ask({ enabled: false }), "This connection is off. Turn it on in Connections.");
  assert.equal(await ask({ enabled: true, apiKey: "" }), "Your key or password is missing. Add it in Connections.");
  assert.equal(await ask({ enabled: true, apiKey: "k", model: "" }), "No model is set. Add one in Connections.");
  assert.equal(
    await ask({ enabled: true, apiKey: "k", model: "m", endpoint: "http://ai.example/v1" }),
    "The address has to start with https:// unless it's on this computer."
  );
});

test("a refused key, a wrong address, a rate limit and an outage each get their own advice", async () => {
  const ai = { ...integrations().ai, enabled: true, apiKey: "k", model: "m", endpoint: "https://ai.example/v1" };
  const ask = async (status) => {
    answering(status);
    return explain((await runAiPrompt(ai, { prompt: "hi" })).error);
  };
  assert.equal(await ask(401), "Your key or password was refused (HTTP 401). Check it in Connections.");
  assert.equal(await ask(404), "Nothing answered at that address (HTTP 404). Check it in Connections.");
  assert.equal(await ask(429), "The service wants you to slow down (HTTP 429). Try again in a few minutes.");
  assert.equal(await ask(503), "The service is having trouble (HTTP 503). Try again later.");
});

test("Aria2 with no address, and one that doesn't answer", async () => {
  const aria2 = integrations().aria2;
  assert.equal(
    explain((await pingAria2Version({ ...aria2, enabled: true, endpoint: "" })).error),
    "No server address is set. Add one in Connections."
  );
  globalThis.fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  const failed = await pingAria2Version({ ...aria2, enabled: true, endpoint: "https://aria.example" });
  assert.equal(isUnreachable(failed.error), true);
  assert.equal(explain(failed.error), "Couldn't reach the service. Check the address and your connection.");
});

test("an empty composer is told so before anything is sent", async () => {
  const result = await crosspost(mastodon(), { target: "mastodon", text: "  " });
  assert.equal(explain(result.error), "The composer is empty. Write something first.");
});

test("a thread that stopped halfway still warns that part of it is already out", async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return calls === 1
      ? new Response(JSON.stringify({ id: "1", url: "https://social.example/@me/1" }), { status: 200 })
      : new Response("{}", { status: 503 });
  };
  const result = await crosspost(mastodon(), {
    target: "mastodon",
    text: `${"First half. ".repeat(40)}\n\n${"Second half. ".repeat(40)}`,
    asThread: true
  });
  assert.equal(result.posts, 1);
  assert.equal(
    explain(result.error),
    "The service is having trouble (HTTP 503). Try again later. Already posted from this thread: 1. Trying again would post them twice."
  );
});

test("Local-only mode is named, and an unknown failure is shown as it came", async () => {
  setLocalOnlyPolicy(() => true);
  await assert.rejects(crosspost(mastodon(), { target: "mastodon", text: "hello" }), (error) => {
    assert.match(explain(error.message), /^Local-only mode is on, so nothing was sent\./);
    return true;
  });
  assert.equal(explain("Unauthorized: token expired on Tuesday"), "Unauthorized: token expired on Tuesday");
  assert.equal(explain(undefined), "The service didn't say why.");
});
