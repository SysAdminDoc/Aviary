import assert from "node:assert/strict";
import { test } from "node:test";
import { importSourceModule } from "./helpers/source-import.mjs";

function baseIntegrations() {
  return {
    aria2: { enabled: false, endpoint: "", secret: "", minBytes: 50 * 1024 * 1024 },
    ytDlp: { enabled: false, endpoint: "http://127.0.0.1:8787", secret: "" },
    bluesky: {
      enabled: true,
      service: "https://bsky.social",
      handle: "alice.bsky.social",
      appPassword: "app-password-fixture"
    },
    mastodon: { enabled: false, instance: "", token: "", visibility: "public" },
    ai: { enabled: false, provider: "openai", endpoint: "", apiKey: "", model: "", maxRequestBytes: 16384, dailyRequestBytes: 262144 },
    semanticSearch: { enabled: false, endpoint: "", apiKey: "", model: "", autoIndex: false, maxRecordBytes: 16384, dailyRecordBytes: 262144 },
    crosspost: { attachLastDownload: true }
  };
}

test("F446: Bluesky video crossposting requests service auth, uploads MP4 to video.bsky.app, polls getJobStatus, and attaches app.bsky.embed.video", async () => {
  const { crosspost } = await importSourceModule("src/features/integrations/crosspost.ts");
  const { setLocalOnlyPolicy, resetLocalOnlyPolicy } = await importSourceModule(
    "src/features/integrations/network-policy.ts"
  );

  const calls = [];
  let statusPolls = 0;
  let createdRecord = null;
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (url, init) => {
    const href = String(url);
    calls.push({ href, method: init?.method ?? "GET", headers: init?.headers, credentials: init?.credentials, redirect: init?.redirect });
    if (href.endsWith("/xrpc/com.atproto.server.createSession")) {
      return new Response(
        JSON.stringify({
          accessJwt: "pds-access-jwt",
          did: "did:plc:alice123",
          didDoc: {
            service: [
              { id: "#atproto_pds", type: "AtprotoPersonalDataServer", serviceEndpoint: "https://porcini.us-east.host.bsky.network" }
            ]
          }
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (href === "https://video.twimg.com/ext_tw_video/1/pu/vid/clip.mp4") {
      return new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), {
        status: 200,
        headers: { "content-type": "video/mp4", "content-length": "8" }
      });
    }
    if (href.includes("/xrpc/com.atproto.server.getServiceAuth")) {
      assert.match(href, /aud=did%3Aweb%3Aporcini\.us-east\.host\.bsky\.network/);
      assert.match(href, /lxm=com\.atproto\.repo\.uploadBlob/);
      return new Response(JSON.stringify({ token: "service-auth-jwt" }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
    if (href.startsWith("https://video.bsky.app/xrpc/app.bsky.video.uploadVideo")) {
      assert.match(href, /did=did%3Aplc%3Aalice123/);
      assert.match(href, /name=clip\.mp4/);
      assert.equal(init?.headers?.authorization, "Bearer service-auth-jwt");
      assert.equal(init?.headers?.["content-type"], "video/mp4");
      return new Response(JSON.stringify({ jobId: "job-vid-1", state: "JOB_STATE_CREATED" }), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
    if (href.startsWith("https://video.bsky.app/xrpc/app.bsky.video.getJobStatus?jobId=job-vid-1")) {
      statusPolls += 1;
      if (statusPolls === 1) {
        return new Response(JSON.stringify({ jobStatus: { jobId: "job-vid-1", state: "JOB_STATE_PROCESSING" } }), {
          status: 200,
          headers: { "content-type": "application/json" }
        });
      }
      return new Response(
        JSON.stringify({
          jobStatus: {
            jobId: "job-vid-1",
            state: "JOB_STATE_COMPLETED",
            blob: { $type: "blob", ref: { $link: "bafyvideo123" }, mimeType: "video/mp4", size: 8 }
          }
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    if (href.endsWith("/xrpc/com.atproto.repo.createRecord")) {
      createdRecord = JSON.parse(String(init?.body ?? "{}"));
      return new Response(
        JSON.stringify({ uri: "at://did:plc:alice123/app.bsky.feed.post/rkey1", cid: "cid1" }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    }
    throw new Error(`Unexpected fetch: ${href}`);
  };

  try {
    setLocalOnlyPolicy(() => false);
    const result = await crosspost(
      baseIntegrations(),
      {
        text: "Video crosspost test",
        target: "bluesky",
        attachment: {
          url: "https://video.twimg.com/ext_tw_video/1/pu/vid/clip.mp4",
          filename: "clip.mp4",
          kind: "video"
        }
      },
      { videoPollIntervalMs: 5, videoMaxPolls: 5 }
    );

    assert.equal(result.ok, true);
    assert.equal(result.posts, 1);
    assert.equal(result.url, "https://bsky.app/profile/alice.bsky.social/post/rkey1");
    assert.equal(statusPolls, 2);
    assert.equal(calls.length, 7);
    const hardenedCalls = calls.filter(
      (call) =>
        call.href.includes("video.twimg.com") ||
        call.href.includes("getServiceAuth") ||
        call.href.includes("video.bsky.app")
    );
    assert.equal(hardenedCalls.length, 5);
    for (const call of hardenedCalls) {
      assert.equal(call.credentials, "omit", `expected credentials: omit for ${call.href}`);
      assert.equal(call.redirect, "error", `expected redirect: error for ${call.href}`);
    }
    assert.deepEqual(createdRecord?.record?.embed, {
      $type: "app.bsky.embed.video",
      video: { $type: "blob", ref: { $link: "bafyvideo123" }, mimeType: "video/mp4", size: 8 },
      alt: ""
    });
  } finally {
    resetLocalOnlyPolicy();
    globalThis.fetch = origFetch;
  }
});

test("F446: Bluesky video handles 409 already-processed blobs, job failures, poll timeouts, and SSRF/MIME/300 MB guards", async () => {
  const { crosspost } = await importSourceModule("src/features/integrations/crosspost.ts");
  const { setLocalOnlyPolicy, resetLocalOnlyPolicy } = await importSourceModule(
    "src/features/integrations/network-policy.ts"
  );

  const origFetch = globalThis.fetch;
  try {
    setLocalOnlyPolicy(() => false);

    // 1. SSRF / non-HTTPS attachment blocked before upload
    globalThis.fetch = async (url) => {
      if (String(url).endsWith("/xrpc/com.atproto.server.createSession")) {
        return new Response(JSON.stringify({ accessJwt: "jwt", did: "did:plc:a" }), { status: 200 });
      }
      throw new Error(`Should not fetch blocked attachment: ${url}`);
    };
    const ssrfRes = await crosspost(baseIntegrations(), {
      text: "Blocked SSRF",
      target: "bluesky",
      attachment: { url: "https://127.0.0.1/secret.mp4", filename: "secret.mp4", kind: "video" }
    });
    assert.equal(ssrfRes.ok, false);
    assert.match(ssrfRes.error ?? "", /host is not allowed/i);

    // 2. Non-MP4 video MIME rejected
    globalThis.fetch = async (url) => {
      const href = String(url);
      if (href.endsWith("/xrpc/com.atproto.server.createSession")) {
        return new Response(JSON.stringify({ accessJwt: "jwt", did: "did:plc:a" }), { status: 200 });
      }
      if (href.startsWith("https://video.twimg.com/")) {
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "content-type": "video/webm" }
        });
      }
      throw new Error(`Unexpected fetch: ${href}`);
    };
    const mimeRes = await crosspost(baseIntegrations(), {
      text: "Webm rejected",
      target: "bluesky",
      attachment: { url: "https://video.twimg.com/a.webm", filename: "a.webm", kind: "video" }
    });
    assert.equal(mimeRes.ok, false);
    assert.match(mimeRes.error ?? "", /MP4/i);

    // 3. A declared size over the 300,000,000 bytes Bluesky takes is rejected
    globalThis.fetch = async (url) => {
      const href = String(url);
      if (href.endsWith("/xrpc/com.atproto.server.createSession")) {
        return new Response(JSON.stringify({ accessJwt: "jwt", did: "did:plc:a" }), { status: 200 });
      }
      if (href.startsWith("https://video.twimg.com/")) {
        return new Response(new Uint8Array([1, 2]), {
          status: 200,
          headers: { "content-type": "video/mp4", "content-length": "300000001" }
        });
      }
      throw new Error(`Unexpected fetch: ${href}`);
    };
    const sizeRes = await crosspost(baseIntegrations(), {
      text: "Too large",
      target: "bluesky",
      attachment: { url: "https://video.twimg.com/big.mp4", filename: "big.mp4", kind: "video" }
    });
    assert.equal(sizeRes.ok, false);
    assert.match(sizeRes.error ?? "", /300 MB/i);

    // 4. HTTP 409 already-processed duplicate video succeeds immediately without polling
    let polledOn409 = false;
    globalThis.fetch = async (url) => {
      const href = String(url);
      if (href.endsWith("/xrpc/com.atproto.server.createSession")) {
        return new Response(JSON.stringify({ accessJwt: "jwt", did: "did:plc:a" }), { status: 200 });
      }
      if (href.startsWith("https://video.twimg.com/")) {
        return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-type": "video/mp4" } });
      }
      if (href.includes("getServiceAuth")) {
        return new Response(JSON.stringify({ token: "svc" }), { status: 200 });
      }
      if (href.includes("uploadVideo")) {
        return new Response(
          JSON.stringify({
            jobId: "dup-1",
            state: "JOB_STATE_COMPLETED",
            blob: { $type: "blob", ref: { $link: "bafydup" }, mimeType: "video/mp4", size: 4 }
          }),
          { status: 409 }
        );
      }
      if (href.includes("getJobStatus")) {
        polledOn409 = true;
      }
      if (href.endsWith("/xrpc/com.atproto.repo.createRecord")) {
        return new Response(JSON.stringify({ uri: "at://did:plc:a/app.bsky.feed.post/ok409", cid: "c" }), { status: 200 });
      }
      throw new Error(`Unexpected: ${href}`);
    };
    const dupRes = await crosspost(baseIntegrations(), {
      text: "Already processed video",
      target: "bluesky",
      attachment: { url: "https://video.twimg.com/dup.mp4", filename: "dup.mp4", kind: "video" }
    });
    assert.equal(dupRes.ok, true);
    assert.equal(polledOn409, false);

    // 5. Bounded poll retry exhaustion fails cleanly with timeout message
    globalThis.fetch = async (url) => {
      const href = String(url);
      if (href.endsWith("/xrpc/com.atproto.server.createSession")) {
        return new Response(JSON.stringify({ accessJwt: "jwt", did: "did:plc:a" }), { status: 200 });
      }
      if (href.startsWith("https://video.twimg.com/")) {
        return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-type": "video/mp4" } });
      }
      if (href.includes("getServiceAuth")) {
        return new Response(JSON.stringify({ token: "svc" }), { status: 200 });
      }
      if (href.includes("uploadVideo")) {
        return new Response(JSON.stringify({ jobId: "slow-1", state: "JOB_STATE_CREATED" }), { status: 200 });
      }
      if (href.includes("getJobStatus")) {
        return new Response(JSON.stringify({ jobStatus: { jobId: "slow-1", state: "JOB_STATE_PROCESSING" } }), { status: 200 });
      }
      throw new Error(`Unexpected: ${href}`);
    };
    const timeoutRes = await crosspost(
      baseIntegrations(),
      {
        text: "Slow video",
        target: "bluesky",
        attachment: { url: "https://video.twimg.com/slow.mp4", filename: "slow.mp4", kind: "video" }
      },
      { videoPollIntervalMs: 5, videoMaxPolls: 2 }
    );
    assert.equal(timeoutRes.ok, false);
    assert.match(timeoutRes.error ?? "", /timed out/i);

    // 6. JOB_STATE_FAILED from getJobStatus surfaces failure reason cleanly
    globalThis.fetch = async (url) => {
      const href = String(url);
      if (href.endsWith("/xrpc/com.atproto.server.createSession")) {
        return new Response(JSON.stringify({ accessJwt: "jwt", did: "did:plc:a" }), { status: 200 });
      }
      if (href.startsWith("https://video.twimg.com/")) {
        return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-type": "video/mp4" } });
      }
      if (href.includes("getServiceAuth")) {
        return new Response(JSON.stringify({ token: "svc" }), { status: 200 });
      }
      if (href.includes("uploadVideo")) {
        return new Response(JSON.stringify({ jobId: "bad-1", state: "JOB_STATE_CREATED" }), { status: 200 });
      }
      if (href.includes("getJobStatus")) {
        return new Response(
          JSON.stringify({ jobStatus: { jobId: "bad-1", state: "JOB_STATE_FAILED", error: "Unsupported codec" } }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected: ${href}`);
    };
    const failedJobRes = await crosspost(
      baseIntegrations(),
      {
        text: "Failed transcode",
        target: "bluesky",
        attachment: { url: "https://video.twimg.com/bad.mp4", filename: "bad.mp4", kind: "video" }
      },
      { videoPollIntervalMs: 5, videoMaxPolls: 3 }
    );
    assert.equal(failedJobRes.ok, false);
    assert.match(failedJobRes.error ?? "", /Unsupported codec/i);

    // 7. Non-duplicate HTTP 409 without jobId surfaces conflict error instead of "missing jobId"
    globalThis.fetch = async (url) => {
      const href = String(url);
      if (href.endsWith("/xrpc/com.atproto.server.createSession")) {
        return new Response(JSON.stringify({ accessJwt: "jwt", did: "did:plc:a" }), { status: 200 });
      }
      if (href.startsWith("https://video.twimg.com/")) {
        return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-type": "video/mp4" } });
      }
      if (href.includes("getServiceAuth")) {
        return new Response(JSON.stringify({ token: "svc" }), { status: 200 });
      }
      if (href.includes("uploadVideo")) {
        return new Response(
          JSON.stringify({ error: "UploadLimitExceeded", message: "Daily video quota reached" }),
          { status: 409 }
        );
      }
      throw new Error(`Unexpected: ${href}`);
    };
    const conflictRes = await crosspost(baseIntegrations(), {
      text: "Conflict 409",
      target: "bluesky",
      attachment: { url: "https://video.twimg.com/limit.mp4", filename: "limit.mp4", kind: "video" }
    });
    assert.equal(conflictRes.ok, false);
    assert.match(conflictRes.error ?? "", /UploadLimitExceeded|Daily video quota/i);
    assert.doesNotMatch(conflictRes.error ?? "", /missing jobId/i);

    // 8. Image response with attachment.kind === "video" still enforces the 2,000,000-byte photo cap
    globalThis.fetch = async (url) => {
      const href = String(url);
      if (href.endsWith("/xrpc/com.atproto.server.createSession")) {
        return new Response(JSON.stringify({ accessJwt: "jwt", did: "did:plc:a" }), { status: 200 });
      }
      if (href.startsWith("https://pbs.twimg.com/")) {
        return new Response(new Uint8Array([1, 2]), {
          status: 200,
          headers: { "content-type": "image/jpeg", "content-length": "2000001" }
        });
      }
      throw new Error(`Unexpected: ${href}`);
    };
    const oversizedImgRes = await crosspost(baseIntegrations(), {
      text: "Mislabeled image",
      target: "bluesky",
      attachment: { url: "https://pbs.twimg.com/media/big.jpg", filename: "big.jpg", kind: "video" }
    });
    assert.equal(oversizedImgRes.ok, false);
    assert.match(oversizedImgRes.error ?? "", /2 MB limit/i);

    // 9. videoMaxWaitMs clamps hanging getJobStatus request instead of hanging for 30s
    globalThis.fetch = async (url, init) => {
      const href = String(url);
      if (href.endsWith("/xrpc/com.atproto.server.createSession")) {
        return new Response(JSON.stringify({ accessJwt: "jwt", did: "did:plc:a" }), { status: 200 });
      }
      if (href.startsWith("https://video.twimg.com/")) {
        return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "content-type": "video/mp4" } });
      }
      if (href.includes("getServiceAuth")) {
        return new Response(JSON.stringify({ token: "svc" }), { status: 200 });
      }
      if (href.includes("uploadVideo")) {
        return new Response(JSON.stringify({ jobId: "hang-1", state: "JOB_STATE_CREATED" }), { status: 200 });
      }
      if (href.includes("getJobStatus")) {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted by deadline")));
        });
      }
      throw new Error(`Unexpected: ${href}`);
    };
    const startedAt = Date.now();
    const clampedRes = await crosspost(
      baseIntegrations(),
      {
        text: "Hanging poll",
        target: "bluesky",
        attachment: { url: "https://video.twimg.com/hang.mp4", filename: "hang.mp4", kind: "video" }
      },
      { videoPollIntervalMs: 10, videoMaxPolls: 5, videoMaxWaitMs: 60 }
    );
    const elapsedMs = Date.now() - startedAt;
    assert.equal(clampedRes.ok, false);
    assert.ok(elapsedMs < 2000, `expected bounded abort well under 2s, got ${elapsedMs}ms`);
  } finally {
    resetLocalOnlyPolicy();
    globalThis.fetch = origFetch;
  }
});
