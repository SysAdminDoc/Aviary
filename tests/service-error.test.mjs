import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { runAiPrompt } from "../src/features/integrations/ai-provider.ts";
import { pingAria2Version } from "../src/features/integrations/aria2.ts";
import { crosspost } from "../src/features/integrations/crosspost.ts";
import { SemanticIndex } from "../src/features/integrations/semantic-search.ts";
import { resetLocalOnlyPolicy, setLocalOnlyPolicy } from "../src/features/integrations/network-policy.ts";
import { explainServiceError, isUnreachable } from "../src/features/integrations/service-error.ts";
import { cloneSettings, DEFAULT_SETTINGS } from "../src/platform/settings.ts";

const realFetch = globalThis.fetch;
const explain = (raw) => explainServiceError((text) => text, raw);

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

test("a model server on this computer is asked without a key, and a hosted one still needs it", async () => {
  const ai = { ...integrations().ai, enabled: true, apiKey: "", model: "llama3.1:8b" };
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push({ url: String(url), headers: init.headers });
    return new Response(JSON.stringify({ choices: [{ message: { content: "hello" } }] }), { status: 200 });
  };
  const local = "http://localhost:11434/v1/chat/completions";
  const answer = await runAiPrompt({ ...ai, provider: "openai-compatible", endpoint: local }, { prompt: "hi" });
  assert.equal(answer.text, "hello");
  assert.deepEqual(sent, [{ url: local, headers: { "content-type": "application/json" } }]);

  const keyed = await runAiPrompt({ ...ai, provider: "openai-compatible", endpoint: local, apiKey: "k" }, { prompt: "hi" });
  assert.equal(keyed.ok, true);
  assert.equal(sent[1].headers.authorization, "Bearer k", "a server that was given a key still gets it");

  for (const hosted of [
    { provider: "openai-compatible", endpoint: "https://ai.example/v1/chat/completions" },
    { provider: "openai-compatible", endpoint: "" },
    { provider: "openai", endpoint: "" },
    { provider: "anthropic", endpoint: "" }
  ]) {
    const refused = await runAiPrompt({ ...ai, ...hosted }, { prompt: "hi" });
    assert.equal(explain(refused.error), "Your key or password is missing. Add it in Connections.");
  }
  assert.equal(sent.length, 2, "nothing goes to a hosted provider without a key");
});

test("semantic search works with a local server that has no key, and says why when it doesn't answer", async () => {
  const config = {
    ...integrations().semanticSearch,
    enabled: true,
    endpoint: "http://127.0.0.1:1234/v1/embeddings",
    apiKey: "",
    model: "embed"
  };
  const record = { tweetId: "1900000000000000921", handle: "a", text: "hello" };
  const index = () => new SemanticIndex({ get: async (_key, fallback) => fallback, set: async () => {}, remove: async () => {} });
  let headers;
  globalThis.fetch = async (_url, init) => {
    headers = init.headers;
    return new Response(JSON.stringify({ data: [{ embedding: [0.1, 0.2] }] }), { status: 200 });
  };
  assert.equal((await index().embedAndIndex(config, [record])).added, 1);
  assert.deepEqual(headers, { "content-type": "application/json" });
  const hosted = await index().embedAndIndex({ ...config, endpoint: "https://embed.example/v1/embeddings" }, [record]);
  assert.equal(hosted.skipped, 1, "a hosted service still needs its key");

  globalThis.fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  const refused = await index().embedAndIndex(config, [record]);
  assert.equal(refused.errors, 1);
  assert.match(explain(refused.failure), /allows requests from https:\/\/x\.com/);
});

test("a search by meaning that got no answer says so, and isn't an empty result", async () => {
  const config = {
    ...integrations().semanticSearch,
    enabled: true,
    endpoint: "http://127.0.0.1:1234/v1/embeddings",
    apiKey: "",
    model: "embed"
  };
  answering(200, { data: [{ embedding: [0.1, 0.2] }] });
  const index = new SemanticIndex({ get: async (_key, fallback) => fallback, set: async () => {}, remove: async () => {} });
  await index.embedAndIndex(config, [{ tweetId: "1900000000000000922", handle: "a", text: "hello" }]);
  assert.equal((await index.search(config, "hi")).length, 1);
  const why = () => index.search(config, "hello?").then(() => "answered", (error) => explain(error.message));

  answering(500);
  assert.equal(await why(), "The service is having trouble (HTTP 500). Try again later.");
  answering(200, { data: [{ embedding: [0.1, 0.2, 0.3] }] });
  assert.equal(await why(), "The service sent back something Aviary couldn't read. Try again.");
  globalThis.fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  assert.match(await why(), /^Couldn't reach the model server on this computer\./);

  // What it answered before is still known, so it isn't asked (and paid for) again.
  for (const options of [{}, { allowProviderRequest: false }]) assert.equal((await index.search(config, "hi", 10, options)).length, 1);
  for (const [name, other] of [["another question", ["hi there"]], ["another model", ["hi", { model: "embed-2" }]]]) {
    const [query, change] = other;
    assert.deepEqual(await index.search({ ...config, ...change }, query, 10, { allowProviderRequest: false }), [], name);
  }
  await index.clear();
  assert.deepEqual(await index.search(config, "hi"), []);
});

test("a local model server that refuses the page names the setting, and a hosted one doesn't", async () => {
  const ai = { ...integrations().ai, enabled: true, provider: "openai-compatible", apiKey: "", model: "m" };
  globalThis.fetch = async () => {
    throw new TypeError("Failed to fetch");
  };
  const local = await runAiPrompt({ ...ai, endpoint: "http://localhost:11434/v1/chat/completions" }, { prompt: "hi" });
  assert.equal(
    explain(local.error),
    "Couldn't reach the model server on this computer. Make sure it's running and allows requests from https://x.com. Aviary's FAQ shows how for Ollama and LM Studio."
  );
  const hosted = await runAiPrompt({ ...ai, apiKey: "k", endpoint: "https://ai.example/v1" }, { prompt: "hi" });
  assert.equal(explain(hosted.error), "Couldn't reach the service. Check the address and your connection.");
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

test("an answer that ran out of room is marked, for both kinds of provider", async () => {
  const ai = { ...integrations().ai, enabled: true, apiKey: "k", model: "m" };
  const ask = async (provider, body) => {
    answering(200, body);
    return runAiPrompt({ ...ai, provider, endpoint: "https://ai.example/cut" }, { prompt: "hi" });
  };
  const openai = (content, finish_reason) => ({ choices: [{ message: { content }, finish_reason }] });
  const anthropic = (text, stop_reason) => ({ content: text ? [{ type: "text", text }] : [], stop_reason });
  assert.deepEqual(await ask("openai", openai("half", "length")), { ok: true, text: "half", cutOff: true });
  assert.deepEqual(await ask("openai", openai(null, "length")), { ok: true, text: "", cutOff: true });
  assert.deepEqual(await ask("openai", openai("whole", "stop")), { ok: true, text: "whole" });
  assert.deepEqual(await ask("anthropic", anthropic("half", "max_tokens")), { ok: true, text: "half", cutOff: true });
  assert.deepEqual(await ask("anthropic", anthropic("", "max_tokens")), { ok: true, text: "", cutOff: true });
  assert.deepEqual(await ask("anthropic", anthropic("whole", "end_turn")), { ok: true, text: "whole" });
});

test("a model with a smaller limit is asked again for a short answer", async () => {
  const ai = { ...integrations().ai, enabled: true, apiKey: "k", model: "m" };
  const refusals = {
    openai: "max_tokens is too large: 16000. This model supports at most 4096 completion tokens.",
    "openai-compatible": "This model's maximum context length is 8192 tokens. However, you requested 16100 tokens.",
    anthropic: "max_tokens: 16000 > 8192, which is the maximum allowed number of output tokens for m"
  };
  for (const [provider, message] of Object.entries(refusals)) {
    const limits = [];
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      limits.push(body.max_tokens ?? body.max_completion_tokens);
      if (limits.length === 1) return new Response(JSON.stringify({ error: { message } }), { status: 400 });
      return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }], content: [{ type: "text", text: "ok" }] }));
    };
    const answer = await runAiPrompt({ ...ai, provider, endpoint: `https://small.example/${provider}` }, { prompt: "hi" });
    assert.equal(answer.text, "ok", provider);
    assert.deepEqual(limits, [16_000, 1024], provider);
  }
});

test("an answer limit refused over credit or tokens a minute is lowered once too", async () => {
  const ai = { ...integrations().ai, enabled: true, provider: "openai-compatible", apiKey: "k", model: "m" };
  const ask = async (status, message) => {
    const limits = [];
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      limits.push(body.max_tokens ?? body.max_completion_tokens);
      return limits.length === 1
        ? new Response(JSON.stringify({ error: { message } }), { status })
        : new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }));
    };
    await runAiPrompt({ ...ai, endpoint: "https://metered.example/v1/chat/completions" }, { prompt: "hi" });
    return limits;
  };
  // OpenRouter, Groq and OpenAI, in their own words.
  assert.deepEqual(await ask(402, "This request requires more credits, or fewer max_tokens. You requested up to 16000 tokens, but can only afford 5034."), [16_000, 1024]);
  assert.deepEqual(await ask(413, "Request too large for model `llama-3.1-8b-instant` in organization `org_x` service tier `on_demand` on tokens per minute (TPM): Limit 6000, Requested 16050, please reduce your message size and try again."), [16_000, 1024]);
  assert.deepEqual(await ask(429, "Request too large for gpt-4o in organization org-x on tokens per min (TPM): Limit 10000, Requested 16050. The input or output tokens must be reduced in order to run successfully."), [16_000, 1024]);
  // Asking again right away only helps when the limit was the problem.
  assert.deepEqual(await ask(429, "Rate limit reached for model `m` on tokens per minute (TPM): Limit 6000, Used 5900, Requested 700. Please try again in 6s."), [16_000]);
  assert.deepEqual(await ask(402, "Insufficient credits. Add more to continue."), [16_000]);
  assert.deepEqual(await ask(500, "max_tokens is too large: 16000."), [16_000]);
});

test("a model the provider doesn't have is told apart from a wrong address", async () => {
  const ai = { ...integrations().ai, enabled: true, apiKey: "k", model: "m", endpoint: "https://ai.example/model" };
  const gone = async (provider, status, message) => {
    answering(status, message === undefined ? {} : { type: "error", error: { message } });
    return (await runAiPrompt({ ...ai, provider }, { prompt: "hi" })).modelGone === true;
  };
  assert.equal(await gone("anthropic", 404, "model: claude-old"), true);
  assert.equal(await gone("openai", 404, "The model `gpt-old` does not exist or you do not have access to it."), true);
  assert.equal(await gone("openai", 404, "The model `gpt-old` has been deprecated, learn more here: https://example.com"), true);
  assert.equal(await gone("openai", 403, "Project `p` does not have access to model `gpt-old`"), true);
  assert.equal(await gone("openai-compatible", 404, 'model "llama" not found, try pulling it first'), true);
  assert.equal(await gone("openai-compatible", 400, "llama is not a valid model ID"), true);

  assert.equal(await gone("openai-compatible", 404, "404 page not found"), false);
  assert.equal(await gone("openai", 404), false);
  assert.equal(await gone("openai", 401, "Incorrect API key provided"), false);
  assert.equal(await gone("openai", 500, "The model is not found right now"), false, "an outage isn't a missing model");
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
  globalThis.fetch = async (url) => {
    // The server is asked for its limits first, and this one doesn't say.
    if (String(url).endsWith("/api/v2/instance")) return new Response("{}", { status: 404 });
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

test("a request stopped by a limit says which limit, without counting bytes at the reader", () => {
  const zero = "Your limit is set to 0, so nothing was sent. You can change it in Connections.";
  assert.equal(explain("The ai per-request budget is zero, so no provider request was made."), zero);
  assert.equal(explain("The embedding daily budget is zero, so no provider request was made."), zero);
  assert.match(explain("The ai request is 48211 bytes, over the 32000-byte per-request budget."), /^That's bigger than your limit/);
  assert.match(explain("The ai daily budget has been reached; no provider request was made."), /^You've reached today's limit/);
  assert.match(explain("Today's usage couldn't be saved, so the request was stopped."), /^Aviary couldn't record today's usage/);
});

test("a yt-dlp helper that turns a video down says what to change", () => {
  const refused = [
    ["Enable the local yt-dlp helper and set its shared secret.", /isn't set up/],
    ["The yt-dlp helper isn't set up.", /isn't set up/],
    ["The yt-dlp helper endpoint must be on this machine.", /has to run on this computer/],
    ["Only an observed X adaptive manifest can be handed off.", /Play the video, then try again/],
    ["The local yt-dlp helper refused authorization.", /refused the secret/],
    ["The local yt-dlp helper returned an invalid job.", /couldn't read/]
  ];
  for (const [raw, expected] of refused) assert.match(explain(raw), expected);
});

test("a question asked again while its answer is on the way, or a post read with its emoji now, isn't paid for twice", async () => {
  const config = { ...integrations().semanticSearch, enabled: true, endpoint: "http://127.0.0.1:1234/v1/embeddings", apiKey: "", model: "embed" };
  const kept = new Map();
  const storage = {
    get: async (key, fallback) => structuredClone(kept.get(key) ?? fallback),
    set: async (key, value) => void kept.set(key, structuredClone(value)),
    remove: async (key) => void kept.delete(key)
  };
  const sent = [];
  let answer;
  globalThis.fetch = async (_url, { body }) => {
    sent.push(JSON.parse(body).input);
    if (answer) await answer;
    if (body.includes("fails")) return new Response("no", { status: 500 });
    return new Response(JSON.stringify({ embedding: [1, 0, 0] }));
  };
  const rocket = String.fromCodePoint(0x1f680);
  const record = (tweetId, text) => ({ tweetId, handle: "alice", text });
  const index = new SemanticIndex(storage);
  const before = [record("1900000000000000001", "to the moon  now"), record(null, "gm")];
  assert.equal((await index.embedAndIndex(config, before)).added, 2);
  const again = [record("1900000000000000001", `to the moon ${rocket} now`), record("1900000000000000002", `to the moon ${rocket} now`), record("1900000000000000003", rocket), record("1900000000000000003", `${rocket}${rocket}`)];
  const { added, skipped } = await new SemanticIndex(storage).embedAndIndex(config, again);
  assert.deepEqual([added, skipped], [3, 1], "the first post is the one that's already there");

  sent.length = 0;
  let release;
  answer = new Promise((resolve) => { release = resolve; });
  const asker = new SemanticIndex(storage);
  const questions = ["moon", "moon ", "moo", " moon"].map((words) => asker.search(config, words));
  await new Promise((resolve) => setTimeout(resolve, 20));
  release();
  answer = undefined;
  const found = await Promise.all(questions);
  assert.deepEqual(sent, ["moon", "moo"]);
  assert.deepEqual(found.map((hits) => hits.length), [5, 5, 5, 5]);
  // An answer that never came is asked for again.
  for (let turn = 0; turn < 2; turn += 1) await assert.rejects(asker.search(config, "fails"));
  assert.deepEqual(sent, ["moon", "moo", "fails", "fails"]);
});
