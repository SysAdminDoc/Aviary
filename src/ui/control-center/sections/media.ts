import type { MediaSidecarFormat, RateLimitMode } from "../../../platform/settings.ts";
import type { MediaStatus } from "../../control-center.ts";
import type { PanelContext } from "../panel-context.ts";
import { MEDIA_LAYOUT_OPTIONS } from "../constants.ts";

export function buildMediaRows(ctx: PanelContext): HTMLElement[] {
  const rows: HTMLElement[] = [];
  rows.push(
    ctx.toggleRow(
      "Show download buttons",
      "Adds a Download button to every post with media.",
      ctx.options.settings.media.buttons,
      async (checked) => {
        ctx.options.settings.media.buttons = checked;
        await ctx.save(checked ? "Media buttons on." : "Media buttons off.");
      }
    )
  );
  rows.push(
    ctx.toggleRow(
      "Show Copy media links",
      "Adds a button that copies the links to a post's photos, videos, audio and captions, one per line.",
      ctx.options.settings.media.copyMediaLinks,
      async (checked) => {
        ctx.options.settings.media.copyMediaLinks = checked;
        await ctx.save(checked ? "Copy media links on." : "Copy media links off.");
      }
    )
  );
  rows.push(
    ctx.toggleRow(
      "Label photos without a description",
      "Adds \"No description\" to photos posted without alt text. Screen readers announce it too. On X's older web client it needs X set to English.",
      ctx.options.settings.media.altBadge,
      async (checked) => {
        ctx.options.settings.media.altBadge = checked;
        await ctx.save(checked ? "Missing alt text labels on." : "Missing alt text labels off.");
      }
    )
  );

  rows.push(
    ctx.toggleRow(
      "Show post image card button",
      "Adds a Card button that turns a post into a PNG picture with its author, time, link and alt text.",
      ctx.options.settings.media.postCardButton,
      async (checked) => {
        ctx.options.settings.media.postCardButton = checked;
        await ctx.save(checked ? "Post image card button on." : "Post image card button off.");
      }
    )
  );
  rows.push(
    ctx.toggleRow(
      "Use the browser's right-click menu",
      "X opens its own menu when you right-click a photo or video in a post. This brings back your browser's, with Save image and, in the extension, Aviary's download.",
      ctx.options.settings.media.browserContextMenu,
      async (checked) => {
        ctx.options.settings.media.browserContextMenu = checked;
        await ctx.save(checked ? "Right-click opens your browser's menu." : "Right-click menu left to X.");
      }
    )
  );
  rows.push(
    ctx.toggleRow(
      "Prefer original quality",
      "Saves the original upload, or the largest copy when X won't give that one.",
      ctx.options.settings.media.preferOriginalImages,
      async (checked) => {
        ctx.options.settings.media.preferOriginalImages = checked;
        await ctx.save("Original quality preference saved.");
      }
    )
  );
  rows.push(
    ctx.selectRow(
      "Video download quality",
      ctx.options.settings.media.videoDownloadHeight,
      [
        ["best", "Best"],
        ["1080", "Up to 1080p"],
        ["720", "Up to 720p"]
      ],
      async (value) => {
        if (value === "best" || value === "1080" || value === "720") {
          ctx.options.settings.media.videoDownloadHeight = value;
          await ctx.save("Video download quality saved.");
        }
      },
      "Limits direct video downloads. If all files are larger, Aviary saves the smallest. HLS and yt-dlp ignore this limit."
    )
  );
  rows.push(
    ctx.toggleRow(
      "Save GIFs as GIF files",
      "X keeps GIFs as MP4 video. This turns them back into looping GIFs on this device, up to 640 pixels wide or tall. GIF files are much bigger.",
      ctx.options.settings.media.convertGifs,
      async (checked) => {
        ctx.options.settings.media.convertGifs = checked;
        await ctx.save(checked ? "GIFs are saved as GIF files." : "GIFs are saved as MP4 video.");
      }
    )
  );
  rows.push(
    ctx.toggleRow(
      "Show images at original quality",
      "Loads full-size photos in the timeline. They're sharper, and use several times the data.",
      ctx.options.settings.media.inlineOriginalImages,
      async (checked) => {
        ctx.options.settings.media.inlineOriginalImages = checked;
        await ctx.save(checked ? "Full-size images on." : "Full-size images off.");
      }
    )
  );
  rows.push(
    ctx.selectRow(
      "Media layout",
      ctx.options.settings.media.layout,
      MEDIA_LAYOUT_OPTIONS,
      async (value) => {
        ctx.options.settings.media.layout = ctx.coerceLayout(value);
        await ctx.save("Media layout saved.");
      }
    )
  );
  rows.push(
    ctx.textInputRow(
      "Filename template",
      "Fields: {handle}, {account}, {authorId}, {tweetId}, {mediaId}, {index}, {total}, {date} (download date), {postDate} (post date), {text}, {ext}. Start with {account}/ to give each account its own folder.",
      ctx.options.settings.media.filenameTemplate,
      async (value) => {
        ctx.options.settings.media.filenameTemplate = value.length > 0 ? value : "{handle}_{tweetId}_{index}";
        await ctx.save("Filename template saved.");
      }
    )
  );
  rows.push(
    ctx.selectRow(
      "Metadata sidecar",
      ctx.options.settings.media.sidecarFormat,
      [
        ["off", "Off"],
        ["text", "Text"],
        ["json", "JSON"]
      ],
      async (value) => {
        if (value === "off" || value === "text" || value === "json") {
          ctx.options.settings.media.sidecarFormat = value as MediaSidecarFormat;
          await ctx.save("Metadata file setting saved.");
        }
      },
      "Saves a small text or JSON file with the post's details beside each download."
    )
  );
  rows.push(
    ctx.toggleRow(
      "Write post details into photos",
      "Puts the author, the post's link and date, and its text inside each JPEG or PNG you save, where photo apps can read them. Other formats are saved as they are.",
      ctx.options.settings.media.embedMetadata,
      async (checked) => {
        ctx.options.settings.media.embedMetadata = checked;
        await ctx.save(checked ? "Post details in photos on." : "Post details in photos off.");
      }
    )
  );
  rows.push(
    ctx.toggleRow(
      "Match visually similar images",
      "Also skips pictures that look the same. Plain images can be mistaken for each other, so this starts off.",
      ctx.options.settings.media.perceptualDedup,
      async (checked) => {
        ctx.options.settings.media.perceptualDedup = checked;
        await ctx.save(checked ? "Visual duplicate matching on." : "Visual duplicate matching off.");
      }
    )
  );
  rows.push(
    ctx.toggleRow(
      "Duplicate history",
      "Skips files you've already saved. Aviary keeps a fingerprint of each one, never its link.",
      ctx.options.settings.media.downloadHistory,
      async (checked) => {
        ctx.options.settings.media.downloadHistory = checked;
        await ctx.save(checked ? "Duplicate history on." : "Duplicate history off.");
      }
    )
  );
  rows.push(
    ctx.integerInputRow(
      "Concurrent downloads",
      "How many files download at once (1 to 6).",
      ctx.options.settings.jobs.concurrentDownloads,
      async (value) => {
        ctx.options.settings.jobs.concurrentDownloads = Math.max(1, Math.min(6, Math.trunc(value)));
        await ctx.save("Concurrent download limit saved.");
      },
      { min: 1, max: 6 }
    )
  );
  rows.push(
    ctx.selectRow(
      "Download pacing",
      ctx.options.settings.jobs.rateLimitMode,
      [
        ["conservative", "Conservative"],
        ["balanced", "Balanced"]
      ],
      async (value) => {
        if (value === "conservative" || value === "balanced") {
          ctx.options.settings.jobs.rateLimitMode = value as RateLimitMode;
          await ctx.save("Download pacing saved.");
        }
      },
      "How quickly a big batch asks X for files."
    )
  );

  if (ctx.options.runMediaBatch) {
    rows.push(
      ctx.actionRow(
        "Download all visible media",
        "Saves every photo, video, GIF, thumbnail, audio track and caption on this page right now.",
        async () => {
          ctx.setStatus("Downloading media from this view…");
          try {
            const result = await ctx.options.runMediaBatch!();
            ctx.render();
            ctx.setStatusCopy(
              result.cancelled
                ? "Batch cancelled: {downloaded} saved · {started} running · {opened} opened · {duplicate} duplicates · {failed} failed (of {total})."
                : "Batch finished: {downloaded} saved · {started} running · {opened} opened · {duplicate} duplicates · {failed} failed (of {total}).",
              {
                downloaded: result.downloaded,
                started: result.started,
                opened: result.opened,
                duplicate: result.duplicate,
                failed: result.failed,
                total: result.total
              }
            );
          } catch (error) {
            ctx.options.onError("Batch download failed", error);
            ctx.setStatus("Batch download failed.");
          }
        }
      )
    );
  }

  const status = ctx.options.getMediaStatus?.();
  if (status) {
    rows.push(
      ctx.dataRow(
        "Download status",
        hasMediaActivity(status) ? ctx.localizedCopy(
          "{running} running · {queued} queued · {paused} paused · {completed} done · {opened} opened · {duplicate} duplicates · {failed} failed",
          {
            running: status.running,
            queued: status.queued ?? 0,
            paused: status.paused ?? 0,
            completed: status.completed,
            opened: status.opened ?? 0,
            duplicate: status.duplicate,
            failed: status.failed
          }
        ) : ctx.t("Nothing in the queue.")
      )
    );
    if (status.batch) rows.push(activeBatchRow(ctx, status.batch));
  }
  if (ctx.options.getCapturedMediaCount && ctx.options.runCapturedMediaBatch) {
    const audioCount = ctx.options.getCapturedMediaCount("", "audio");
    if (audioCount > 0) {
      rows.push(
        ctx.actionRow(
          "Download captured audio",
          {
            source: "Saves the audio from posts you've captured. {count} available.",
            values: { count: audioCount }
          },
          async () => {
            const result = await ctx.options.runCapturedMediaBatch!("", "audio");
            ctx.render();
            ctx.setStatusCopy("Captured media finished: {downloaded} saved · {duplicate} duplicates · {failed} failed.", {
              downloaded: result.downloaded,
              duplicate: result.duplicate,
              failed: result.failed
            });
          },
          "That batch couldn't run. If other downloads are still running, let them finish, then try again."
        )
      );
    }
    const subtitleCount = ctx.options.getCapturedMediaCount("", "subtitle");
    if (subtitleCount > 0) {
      rows.push(
        ctx.actionRow(
          "Download captured captions",
          {
            source: "Saves the captions from posts you've captured. {count} available.",
            values: { count: subtitleCount }
          },
          async () => {
            const result = await ctx.options.runCapturedMediaBatch!("", "subtitle");
            ctx.render();
            ctx.setStatusCopy("Captured media finished: {downloaded} saved · {duplicate} duplicates · {failed} failed.", {
              downloaded: result.downloaded,
              duplicate: result.duplicate,
              failed: result.failed
            });
          },
          "That batch couldn't run. If other downloads are still running, let them finish, then try again."
        )
      );
    }
  }

  if (ctx.options.resumePendingMediaJobs) {
    rows.push(
      ctx.restWhenEmpty(
        ctx.actionRow("Resume queued media", "Picks up downloads left over from last time.", async () => {
          const result = await ctx.options.resumePendingMediaJobs!();
          ctx.render();
          ctx.setStatusCopy(
            result.cancelled
              ? "Queued media recovery cancelled after {downloaded} saved, {started} still running, and {opened} opened."
              : "Queued media recovery finished: {downloaded} saved · {started} running · {opened} opened · {failed} failed.",
            {
              downloaded: result.downloaded,
              started: result.started,
              opened: result.opened,
              failed: result.failed
            }
          );
        },
        "The queued downloads couldn't be resumed. If others are still running, let them finish, then try again."),
        status !== undefined && (status.queued ?? 0) + (status.paused ?? 0) === 0
      )
    );
  }
  if (ctx.options.retryFailedMediaJobs) {
    rows.push(
      ctx.restWhenEmpty(
        ctx.actionRow("Retry failed media", "Tries every failed or cancelled download again.", async () => {
          const result = await ctx.options.retryFailedMediaJobs!();
          ctx.render();
          if (result.total === 0) {
            ctx.setStatus("No failed downloads to retry.");
          } else {
            ctx.setStatusCopy(
              "Media retry finished: {downloaded} saved · {started} running · {opened} opened · {failed} failed.",
              {
                downloaded: result.downloaded,
                started: result.started,
                opened: result.opened,
                failed: result.failed
              }
            );
          }
        },
        "The failed downloads couldn't be retried. If others are still running, let them finish, then try again."),
        status !== undefined && status.failed + (status.cancelled ?? 0) === 0
      )
    );
  }

  if (status) {
    rows.push(ctx.dataRow("History entries", String(status.historySize)));
  }
  // With nothing in the history these three could only report zeros.
  if (status && status.historySize > 0) {
    rows.push(
      ctx.dataRow(
        "Duplicate matches",
        ctx.localizedCopy("{exact} exact · {identity} same file on X · {perceptual} look alike", {
          exact: status.historyMatches.exact,
          identity: status.historyMatches.identity,
          perceptual: status.historyMatches.perceptual
        })
      )
    );
    if (status.qualityReceipts) {
      rows.push(
        ctx.dataRow(
          "Download quality",
          ctx.localizedCopy(
            "{original} original · {bestDirect} best direct · {remux} rebuilt from the stream · {fallback} smaller copy · {unknown} unknown",
            {
              original: status.qualityReceipts.original,
              bestDirect: status.qualityReceipts.bestDirect,
              remux: status.qualityReceipts.remux ?? 0,
              fallback: status.qualityReceipts.fallback,
              unknown: status.qualityReceipts.unknown
            }
          )
        )
      );
    }
    rows.push(
      ctx.dataRow(
        "Last duplicate match",
        status.lastHistoryMatch === "exact"
          ? ctx.t("Exact downloaded bytes")
          : status.lastHistoryMatch === "identity"
            ? ctx.t("Same file on X")
            : status.lastHistoryMatch === "perceptual"
              ? ctx.t("Visually similar image")
              : ctx.t("No duplicate match recorded")
      )
    );
  }

  if (ctx.options.clearMediaHistory) {
    rows.push(
      ctx.restWhenEmpty(
        ctx.confirmActionRow("Clear download history", "Forgets what you've downloaded, so the same file can be saved again.", async () => {
          try {
            await ctx.options.clearMediaHistory?.();
            await ctx.save("History cleared.");
          } catch (error) {
            ctx.options.onError("Could not clear download history", error);
            ctx.setStatus("Couldn't clear history.");
          }
        }),
        status?.historySize === 0
      )
    );
  }

  if (ctx.options.exportMediaHistory) {
    const row = ctx.el("div", "av-row av-row-stack av-media-history-export");
    row.dataset.avLabel = "Export download history";
    const copy = ctx.el("span", "av-row-copy");
    copy.append(
      ctx.el("span", "av-row-label", ctx.t("Export download history")),
      ctx.el("span", "av-row-description", ctx.t("Saves the list of past downloads as JSON and CSV for the dates you pick. Links aren't included."))
    );
    const controls = ctx.el("div", "av-inline-controls");
    const from = document.createElement("input");
    from.type = "date";
    from.className = "av-text-input";
    const fromField = ctx.el("label", "av-inline-field");
    fromField.append(ctx.el("span", "", ctx.t("Start date")), from);
    const to = document.createElement("input");
    to.type = "date";
    to.className = "av-text-input";
    const toField = ctx.el("label", "av-inline-field");
    toField.append(ctx.el("span", "", ctx.t("End date")), to);
    const rangeError = ctx.el("span", "av-field-error");
    rangeError.id = "av-media-history-range-error";
    rangeError.hidden = true;
    const validateRange = (): boolean => {
      const invalid = Boolean(from.value && to.value && from.value > to.value);
      if (invalid) {
        to.setAttribute("aria-invalid", "true");
        to.setAttribute("aria-describedby", rangeError.id);
        rangeError.textContent = ctx.t("End date must be on or after start date.");
        rangeError.hidden = false;
        return false;
      }
      to.removeAttribute("aria-invalid");
      to.removeAttribute("aria-describedby");
      rangeError.textContent = "";
      rangeError.hidden = true;
      return true;
    };
    from.addEventListener("input", validateRange);
    to.addEventListener("input", validateRange);
    const exportButton = ctx.button("Export range", "av-button av-button-secondary");
    exportButton.type = "button";
    exportButton.addEventListener("click", () => {
      if (!validateRange()) {
        to.focus({ preventScroll: true });
        return;
      }
      exportButton.disabled = true;
      exportButton.setAttribute("aria-busy", "true");
      void ctx.options.exportMediaHistory!({ from: from.value || null, to: to.value || null })
        .then((result) => {
          ctx.setStatusCopy("History exported: {records} records in {files} files.", {
            records: result.records,
            files: result.files
          });
        })
        .catch((error: unknown) => {
          ctx.options.onError("Download history export failed", error);
          ctx.setStatus("Couldn't export download history.");
        })
        .finally(() => {
          exportButton.disabled = false;
          exportButton.removeAttribute("aria-busy");
        });
    });
    controls.append(fromField, toField, exportButton);
    row.append(copy, controls, rangeError);
    rows.push(row);
  }

  return rows;
}

type MediaBatch = NonNullable<ReturnType<NonNullable<PanelContext["options"]["getMediaStatus"]>>["batch"]>;

/** The running batch and the controls it can take right now. Nothing is drawn while there is none. */
/** False while every counter is zero, which one sentence says better than seven numbers. */
function hasMediaActivity(status: MediaStatus): boolean {
  return [
    status.running,
    status.queued,
    status.paused,
    status.completed,
    status.opened,
    status.duplicate,
    status.failed
  ].some((count) => (count ?? 0) > 0);
}

function activeBatchRow(ctx: PanelContext, batch: MediaBatch): HTMLElement {
  const state = { running: ctx.t("running"), paused: ctx.t("paused"), cancelling: ctx.t("cancelling") };
  const row = ctx.el("div", "av-row av-row-stack");
  row.dataset.avLabel = "Active media batch";
  const copy = ctx.el("span", "av-row-copy");
  copy.append(
    ctx.el("span", "av-row-label", ctx.t("Active media batch")),
    ctx.el(
      "span",
      "av-row-description",
      ctx.localizedCopy(
        "{status} · {downloaded} saved · {started} running · {opened} opened · {duplicate} duplicates · {failed} failed of {total}",
        {
          status: state[batch.status],
          downloaded: batch.downloaded,
          started: batch.started,
          opened: batch.opened,
          duplicate: batch.duplicate,
          failed: batch.failed,
          total: batch.total
        }
      )
    )
  );
  row.append(copy);

  const controls = ctx.el("div", "av-inline-controls");
  const control = (button: HTMLButtonElement, action: () => { ok: boolean; error?: string }, done: () => void): void => {
    button.type = "button";
    button.addEventListener("click", () => {
      if (ctx.guardDraft()) return;
      const result = action();
      if (!result.ok) {
        ctx.options.onError("Media batch control failed", new Error(result.error ?? "The batch refused it"));
        ctx.setStatus("The batch may have finished already. Reopen this page to check.");
        return;
      }
      ctx.render();
      done();
    });
    controls.append(button);
  };
  const { pauseMediaBatch, resumeMediaBatch, cancelMediaBatch } = ctx.options;
  if (batch.status === "running" && pauseMediaBatch) {
    control(ctx.button("Pause", "av-button av-button-secondary"), pauseMediaBatch, () => ctx.setStatus("Media batch paused."));
  }
  if (batch.status === "paused" && resumeMediaBatch) {
    control(ctx.button("Resume", "av-button av-button-secondary"), resumeMediaBatch, () => ctx.setStatus("Media batch resumed."));
  }
  if ((batch.status === "running" || batch.status === "paused") && cancelMediaBatch) {
    control(ctx.button("Cancel", "av-button av-button-secondary"), cancelMediaBatch, () => ctx.setStatus("Media batch cancelling."));
  }
  if (controls.childElementCount > 0) row.append(controls);
  return row;
}
