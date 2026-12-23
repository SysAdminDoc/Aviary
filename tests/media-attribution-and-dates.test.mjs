import assert from "node:assert/strict";
import { test } from "node:test";
import { importSourceModule } from "./helpers/source-import.mjs";

function makeFakeElement(tag, attrs = {}, children = []) {
  const el = {
    tagName: tag.toUpperCase(),
    attributes: { ...attrs },
    children: [...children],
    childNodes: attrs.textContent ? [{ nodeType: 3, textContent: attrs.textContent }, ...children] : [...children],
    nodeType: 1,
    parentElement: null,
    textContent: attrs.textContent ?? "",
    src: attrs.src ?? "",
    poster: attrs.poster ?? "",
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
    },
    hasAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attributes, name);
    },
    matches(sel) {
      return sel.split(",").some((part) => {
        const s = part.trim();
        if (s.startsWith('[data-testid="') && s.endsWith('"]')) {
          return this.getAttribute("data-testid") === s.slice(14, -2);
        }
        if (s === 'a[href*="/status/"]') {
          return this.tagName === "A" && (this.getAttribute("href") ?? "").includes("/status/");
        }
        if (s === 'a[href^="/"]') {
          return this.tagName === "A" && (this.getAttribute("href") ?? "").startsWith("/");
        }
        if (s === "img" || s === "video" || s === "audio" || s === "source" || s === "track" || s === "time") {
          return this.tagName === s.toUpperCase();
        }
        return false;
      });
    },
    closest(sel) {
      let cur = el;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (sel === '[data-testid="tweetPhoto"] img') {
            if (child.tagName === "IMG" && child.parentElement?.getAttribute("data-testid") === "tweetPhoto") {
              out.push(child);
            }
          } else if (child.matches(sel)) {
            out.push(child);
          }
          walk(child);
        }
      };
      walk(this);
      return out;
    },
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] ?? null;
    }
  };
  for (const child of el.children) {
    child.parentElement = el;
  }
  return el;
}

test("F440: home_timeline_urt __typename instructions (with legacy.id_str) extract all media variants, bookmarks, and repost original author on DOM downloads", async () => {
  const { extractMediaMetadata, MediaMetadataCache } = await importSourceModule("src/platform/media-metadata.ts");
  const { parseCapturedBookmarks } = await importSourceModule("src/features/library/bookmark-capture.ts");
  const { extractTweet, mediaIdentity } = await importSourceModule("src/features/media/extract.ts");
  const { renderFilename } = await importSourceModule("src/features/media/template.ts");

  const homeTimelinePayload = JSON.stringify({
    data: {
      home: {
        home_timeline_urt: {
          instructions: [
            {
              __typename: "TimelineAddEntries",
              entries: [
                {
                  entryId: "tweet-repost-1",
                  content: {
                    __typename: "TimelineTimelineItem",
                    itemContent: {
                      tweet_results: {
                        result: {
                          __typename: "Tweet",
                          rest_id: "1900000000000000901",
                          core: {
                            user_results: {
                              result: {
                                __typename: "User",
                                rest_id: "111111",
                                core: { screen_name: "retweeter_acct" }
                              }
                            }
                          },
                          legacy: {
                            id_str: "1900000000000000901",
                            full_text: "RT @orig_creator: Watch this clip",
                            user_id_str: "111111",
                            retweeted_status_result: {
                              result: {
                                __typename: "Tweet",
                                rest_id: "1900000000000000800",
                                core: {
                                  user_results: {
                                    result: {
                                      __typename: "User",
                                      rest_id: "987654321",
                                      core: { screen_name: "orig_creator" }
                                    }
                                  }
                                },
                                legacy: {
                                  id_str: "1900000000000000800",
                                  conversation_id_str: "1900000000000000800",
                                  full_text: "Watch this clip",
                                  user_id_str: "987654321",
                                  extended_entities: {
                                    media: [
                                      {
                                        type: "video",
                                        media_id_string: "7700800",
                                        media_url_https: "https://pbs.twimg.com/ext_tw_video_thumb/7700800/pu/img/frame.jpg",
                                        video_info: {
                                          variants: [
                                            {
                                              content_type: "application/x-mpegURL",
                                              url: "https://video.twimg.com/ext_tw_video/7700800/pu/pl/master.m3u8"
                                            },
                                            {
                                              content_type: "video/mp4",
                                              bitrate: 832000,
                                              url: "https://video.twimg.com/ext_tw_video/7700800/pu/vid/avc1/640x360/clip.mp4"
                                            },
                                            {
                                              content_type: "video/mp4",
                                              bitrate: 2176000,
                                              url: "https://video.twimg.com/ext_tw_video/7700800/pu/vid/avc1/1280x720/clip.mp4"
                                            }
                                          ]
                                        }
                                      }
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                },
                {
                  entryId: "tweet-repost-photo-2",
                  content: {
                    __typename: "TimelineTimelineItem",
                    itemContent: {
                      tweet_results: {
                        result: {
                          __typename: "Tweet",
                          rest_id: "1900000000000000902",
                          core: {
                            user_results: {
                              result: {
                                __typename: "User",
                                rest_id: "111111",
                                core: { screen_name: "retweeter_acct" }
                              }
                            }
                          },
                          legacy: {
                            id_str: "1900000000000000902",
                            full_text: "RT @photo_artist: Photo repost",
                            user_id_str: "111111",
                            retweeted_status_result: {
                              result: {
                                __typename: "Tweet",
                                rest_id: "1900000000000000805",
                                core: {
                                  user_results: {
                                    result: {
                                      __typename: "User",
                                      rest_id: "555666777",
                                      core: { screen_name: "photo_artist" }
                                    }
                                  }
                                },
                                legacy: {
                                  id_str: "1900000000000000805",
                                  full_text: "Photo repost",
                                  user_id_str: "555666777",
                                  extended_entities: {
                                    media: [
                                      {
                                        type: "photo",
                                        media_id_string: "AviaryRepostPic1",
                                        media_url_https: "https://pbs.twimg.com/media/AviaryRepostPic1.jpg"
                                      }
                                    ]
                                  }
                                }
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                }
              ]
            }
          ]
        }
      }
    }
  });

  const media = extractMediaMetadata({ body: homeTimelinePayload });
  const videoMeta = media.find((m) => !m.isPhoto);
  const photoMeta = media.find((m) => m.isPhoto);
  assert.ok(videoMeta, "video metadata must be extracted from home_timeline_urt");
  assert.equal(videoMeta.tweetId, "1900000000000000800", "repost media must use original tweetId");
  assert.equal(videoMeta.repostTweetId, "1900000000000000901", "repost wrapper id must stay indexed for DOM lookup");
  assert.equal(videoMeta.authorHandle, "orig_creator", "legacy.id_str must not wipe original authorHandle");
  assert.equal(videoMeta.authorId, "987654321", "legacy.id_str must not wipe original authorId");
  assert.equal(videoMeta.variants.length, 3, "all three video variants (2 MP4 + 1 HLS) must be extracted");
  assert.deepEqual(
    videoMeta.variants.map((v) => v.url).sort(),
    [
      "https://video.twimg.com/ext_tw_video/7700800/pu/pl/master.m3u8",
      "https://video.twimg.com/ext_tw_video/7700800/pu/vid/avc1/1280x720/clip.mp4",
      "https://video.twimg.com/ext_tw_video/7700800/pu/vid/avc1/640x360/clip.mp4"
    ]
  );

  assert.ok(photoMeta, "photo-only repost metadata must be extracted for authorId/handle attribution");
  assert.equal(photoMeta.authorHandle, "photo_artist");
  assert.equal(photoMeta.authorId, "555666777");

  // Exercise DOM repost photo extraction -> mediaIdentity -> renderFilename
  const cache = new MediaMetadataCache();
  cache.ingest({ body: homeTimelinePayload });
  // Photo entries must stay hidden from default video-only find()
  assert.equal(cache.find("1900000000000000902", "AviaryRepostPic1", "https://pbs.twimg.com/media/AviaryRepostPic1.jpg"), null);
  // Video lookup by outer repostTweetId must succeed
  assert.equal(cache.find("1900000000000000901", "7700800", null)?.authorHandle, "orig_creator");

  const repostPhotoArticle = makeFakeElement("article", { "data-testid": "tweet" }, [
    makeFakeElement("div", { "data-testid": "socialContext", textContent: "retweeter_acct reposted" }),
    makeFakeElement("div", { "data-testid": "User-Name" }, [
      makeFakeElement("a", { href: "/retweeter_acct" })
    ]),
    makeFakeElement("a", { href: "/retweeter_acct/status/1900000000000000902" }),
    makeFakeElement("div", { "data-testid": "tweetText", textContent: "Photo repost" }),
    makeFakeElement("div", { "data-testid": "tweetPhoto" }, [
      makeFakeElement("img", { src: "https://pbs.twimg.com/media/AviaryRepostPic1?format=jpg&name=large" })
    ])
  ]);
  const prevAnchor = globalThis.HTMLAnchorElement;
  globalThis.HTMLAnchorElement = class {};
  let extracted;
  try {
    extracted = extractTweet(repostPhotoArticle, {
      mediaMetadata: ({ tweetId, mediaId, poster, includePhoto }) =>
        cache.find(tweetId, mediaId, poster, includePhoto === true)
    });
  } finally {
    if (prevAnchor === undefined) delete globalThis.HTMLAnchorElement;
    else globalThis.HTMLAnchorElement = prevAnchor;
  }
  assert.equal(extracted.media.length, 1);
  const identity = mediaIdentity(extracted, extracted.media[0]);
  assert.equal(identity.handle, "photo_artist", "DOM repost download must resolve original author handle");
  assert.equal(identity.authorId, "555666777", "DOM repost photo download must resolve original authorId");
  assert.equal(identity.tweetId, "1900000000000000805", "DOM repost download must resolve original tweetId");
  const filename = renderFilename("{authorId}/{handle}_{tweetId}_{index}", {
    handle: identity.handle,
    authorId: identity.authorId,
    tweetId: identity.tweetId,
    index: 0,
    total: 1,
    date: new Date("2026-12-21T00:00:00Z"),
    ext: "jpg",
    text: identity.text,
    mediaId: "AviaryRepostPic1"
  });
  assert.equal(filename, "555666777/photo_artist_1900000000000000805_01.jpg");

  // Bookmarks: timestamp on outer repost legacy must survive unwrap
  const bookmarkPayload = JSON.stringify({
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [
            {
              __typename: "TimelineAddEntries",
              entries: [
                {
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          rest_id: "1900000000000000901",
                          core: { user_results: { result: { rest_id: "111111", core: { screen_name: "retweeter_acct" } } } },
                          legacy: {
                            id_str: "1900000000000000901",
                            bookmark_created_at: "2026-12-20T12:00:00.000Z",
                            full_text: "RT @orig_creator: Original post body",
                            retweeted_status_result: {
                              result: {
                                rest_id: "1900000000000000800",
                                core: { user_results: { result: { rest_id: "987654321", core: { screen_name: "orig_creator" } } } },
                                legacy: { id_str: "1900000000000000800", full_text: "Original post body" }
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                }
              ]
            }
          ]
        }
      }
    }
  });

  const bookmarks = parseCapturedBookmarks(bookmarkPayload, "Bookmarks", "2026-12-21T00:00:00.000Z");
  assert.equal(bookmarks.length, 1, "repost bookmark must unwrap to one original post, not duplicate with retweeter wrapper");
  assert.equal(bookmarks[0].tweetId, "1900000000000000800");
  assert.equal(bookmarks[0].handle, "orig_creator");
  assert.equal(bookmarks[0].text, "Original post body");
  assert.equal(bookmarks[0].capturedAt, "2026-12-20T12:00:00.000Z");
});

test("F442: {authorId} handles numeric rest_id, missing/dot-segment fallback, and ZIP media DOS timestamps preserve createdAt or fall back to generatedAt", async () => {
  const { renderFilename } = await importSourceModule("src/features/media/template.ts");
  const { buildExportZip } = await importSourceModule("src/features/export/export-feature.ts");
  const { buildStaticArchive } = await importSourceModule("src/features/export/static-archive.ts");

  const withId = renderFilename("{authorId}/{handle}_{tweetId}_{index}", {
    handle: "renamed_artist",
    authorId: "987654321",
    tweetId: "1900000000000000800",
    index: 0,
    total: 1,
    date: new Date("2026-12-21T00:00:00Z"),
    postDate: "2025-06-15T14:30:00Z",
    ext: "jpg",
    text: "hello",
    mediaId: "m1"
  });
  assert.equal(withId, "987654321/renamed_artist_1900000000000000800_01.jpg");

  const withoutId = renderFilename("{authorId}_{tweetId}", {
    handle: "anon",
    tweetId: "1900000000000000801",
    index: 0,
    total: 1,
    date: new Date("2026-12-21T00:00:00Z"),
    ext: "png",
    text: "",
    mediaId: null
  });
  assert.equal(withoutId, "unknown-id_1900000000000000801.png");

  const dotDotId = renderFilename("{authorId}/{tweetId}", {
    handle: "anon",
    authorId: "..",
    tweetId: "1900000000000000801",
    index: 0,
    total: 1,
    date: new Date("2026-12-21T00:00:00Z"),
    ext: "png",
    text: "",
    mediaId: null
  });
  assert.equal(dotDotId, "unknown-id/1900000000000000801.png", "dot-segment authorId must fall back to unknown-id");

  // Offset-less createdAt must parse deterministically as UTC via parseExportDate
  const recordDated = {
    tweetId: "1900000000000000802",
    handle: "orig_creator",
    authorId: "987654321",
    displayName: "Creator",
    text: "Dated photo",
    createdAt: "2024-07-04T10:20:30",
    capturedAt: "2026-12-21T00:00:00.000Z",
    surface: "home",
    permalink: "https://x.com/orig_creator/status/1900000000000000802",
    audience: "public",
    media: [
      {
        kind: "photo",
        url: "https://pbs.twimg.com/media/AviaryFixtureDate.jpg",
        type: "image/jpeg",
        bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
      }
    ]
  };
  const recordUndated = {
    tweetId: "1900000000000000803",
    handle: "orig_creator",
    authorId: "987654321",
    displayName: "Creator",
    text: "Undated photo",
    createdAt: "not-a-date",
    capturedAt: "2026-12-21T00:00:00.000Z",
    surface: "home",
    permalink: "https://x.com/orig_creator/status/1900000000000000803",
    audience: "public",
    media: [
      {
        kind: "photo",
        url: "https://pbs.twimg.com/media/AviaryFixtureUndated.jpg",
        type: "image/jpeg",
        bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])
      }
    ]
  };

  // Static Archive entry dates: valid createdAt -> UTC date, invalid createdAt -> generatedAt
  const gen = new Date("2026-12-21T08:10:12.000Z");
  const staticEntries = buildStaticArchive([recordDated, recordUndated], {
    generatedAt: gen,
    audience: { public: true, protected: false, unknown: false }
  });
  const staticMedia = staticEntries.filter((entry) => entry.filename.startsWith("media/"));
  assert.equal(staticMedia.length, 2);
  assert.equal(staticMedia[0].date?.toISOString(), "2024-07-04T10:20:30.000Z");
  assert.equal(staticMedia[1].date?.toISOString(), gen.toISOString(), "invalid createdAt must fall back to generatedAt");

  // Full Export ZIP DOS date bytes for both dated and undated media entries
  const zipBytes = await buildExportZip([recordDated, recordUndated], ["json"], "dated-export", {
    audience: { public: true, protected: false, unknown: false }
  });
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const decoder = new TextDecoder();
  let cursor = 0;
  const entriesByName = new Map();
  while (cursor + 30 <= zipBytes.length && view.getUint32(cursor, true) === 0x04034b50) {
    const dosTime = view.getUint16(cursor + 10, true);
    const dosDate = view.getUint16(cursor + 12, true);
    const compSize = view.getUint32(cursor + 18, true);
    const nameLen = view.getUint16(cursor + 26, true);
    const extraLen = view.getUint16(cursor + 28, true);
    const name = decoder.decode(zipBytes.subarray(cursor + 30, cursor + 30 + nameLen));
    entriesByName.set(name, { dosDate, dosTime });
    cursor += 30 + nameLen + extraLen + compSize;
  }
  const { readZip } = await importSourceModule("src/features/export/zip-reader.ts");
  const zipEntries = await readZip(zipBytes);
  const manifestRaw = zipEntries.find((e) => e.filename === "dated-export/manifest.json")?.data;
  assert.ok(manifestRaw, "ZIP must contain manifest.json");
  const manifest = JSON.parse(decoder.decode(manifestRaw));
  const datedPath = manifest.media.find((m) => m.recordId === "1900000000000000802")?.capture?.packagePath;
  const undatedPath = manifest.media.find((m) => m.recordId === "1900000000000000803")?.capture?.packagePath;
  const datedEntry = entriesByName.get(datedPath);
  const undatedEntry = entriesByName.get(undatedPath);
  const manifestEntry = entriesByName.get("dated-export/manifest.json");
  assert.ok(datedEntry && undatedEntry && manifestEntry);
  assert.equal(datedEntry.dosDate, ((2024 - 1980) << 9) | (7 << 5) | 4);
  assert.equal(datedEntry.dosTime, (10 << 11) | (20 << 5) | 15);
  assert.equal(undatedEntry.dosDate, manifestEntry.dosDate, "undated ZIP media must fall back to generatedAt");
});
