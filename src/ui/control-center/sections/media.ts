import type { MediaSidecarFormat, RateLimitMode } from "../../../platform/settings.ts";
import type { PanelContext } from "../panel-context.ts";
import { MEDIA_LAYOUT_OPTIONS } from "../constants.ts";

export function buildMediaRows(ctx: PanelContext): HTMLElement[] {
  const rows: HTMLElement[] = [];
  ctx.t("The download preference applies to every media control.");
  rows.push(
    ctx.toggleRow(
      "Show download buttons",
      "Add one Download action to each media post, plus per-asset controls. Turning this off also hides Copy media links.",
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
      "Add a post action that copies the best direct image, GIF, video, audio, and caption URLs, one per line. It copies only that post's own media and requires the media controls above.",
      ctx.options.settings.media.copyMediaLinks,
      async (checked) => {
        ctx.options.settings.media.copyMediaLinks = checked;
        await ctx.save(checked ? "Copy media links on." : "Copy media links off.");
      }
    )
  );
  rows.push(
    ctx.toggleRow(
      "Show post image card button",
      "Add a Card action to each post that renders a local PNG card with explicit author, timestamp, permalink, media ownership, and alt text.",
      ctx.options.settings.media.postCardButton,
      async (checked) => {
        ctx.options.settings.media.postCardButton = checked;
        await ctx.save(checked ? "Post image card button on." : "Post image card button off.");
      }
    )
  );
  rows.push(
    ctx.toggleRow(
      "Prefer original quality",
      "Try source-format name=orig first, then 4096x4096 if it fails.",
      ctx.options.settings.media.preferOriginalImages,
      async (checked) => {
        ctx.options.settings.media.preferOriginalImages = checked;
        await ctx.save("Original quality preference saved.");
      }
    )
  );
  rows.push(
    ctx.readonlyRow(
      "Original quality status",
      ctx.options.settings.media.buttons
        ? "The download preference applies to every media control."
        : "Original quality is applied when download controls are enabled."
    )
  );
  rows.push(
    ctx.toggleRow(
      "Show images at original quality",
      "Loads timeline photos at full size instead of the version X picks for the slot. Sharper, and several times the bytes.",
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
      "Fields: {handle}, {account}, {authorId}, {tweetId}, {mediaId}, {index}, {total}, {date} (download date), {postDate} (post date), {text}, {ext}. {account} is an alias for the publishing handle and can create per-account folders.",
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
          await ctx.save("Media sidecar preference saved.");
        }
      },
      "Save a local text or JSON companion after each completed media download."
    )
  );
  rows.push(
    ctx.toggleRow(
      "Match visually similar images",
      "Compare a 256-bit visual signature too. Similar flat compositions can be mistaken for a match, so this stays off by default.",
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
      "Skip the same X asset or exact image bytes without storing its source URL.",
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
      "Maximum media downloads in flight during a batch (1-6).",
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
      "Controls the opening burst and sustained pace of batch media requests."
    )
  );

  if (ctx.options.runMediaBatch) {
    rows.push(
      ctx.actionRow(
        "Download all visible media",
        "Queue every photo, video, GIF, thumbnail, audio track, and caption track currently visible on this page.",
        async () => {
          ctx.setStatus("Downloading media from this view…");
          try {
            const result = await ctx.options.runMediaBatch!();
            ctx.render();
            ctx.setStatusCopy(
              result.cancelled
                ? "Batch cancelled: {downloaded} saved / {started} running / {opened} opened / {duplicate} dup / {failed} failed (of {total})."
                : "Batch finished: {downloaded} saved / {started} running / {opened} opened / {duplicate} dup / {failed} failed (of {total}).",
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
        ctx.localizedCopy(
          "{running} running / {queued} queued / {paused} paused / {completed} done / {opened} opened / {duplicate} dup / {failed} failed",
          {
            running: status.running,
            queued: status.queued ?? 0,
            paused: status.paused ?? 0,
            completed: status.completed,
            opened: status.opened ?? 0,
            duplicate: status.duplicate,
            failed: status.failed
          }
        )
      )
    );
    if (status.batch) {
      rows.push(
        ctx.dataRow(
          "Active media batch",
          ctx.localizedCopy(
            "{status} · {downloaded} saved / {started} running / {opened} opened / {duplicate} dup / {failed} failed of {total}",
            {
              status: status.batch.status,
              downloaded: status.batch.downloaded,
              started: status.batch.started,
              opened: status.batch.opened,
              duplicate: status.batch.duplicate,
              failed: status.batch.failed,
              total: status.batch.total
            }
          )
        )
      );
    }
    rows.push(ctx.dataRow("History entries", String(status.historySize)));
    rows.push(
      ctx.dataRow(
        "Duplicate matches",
        ctx.localizedCopy("{exact} exact / {identity} same X asset / {perceptual} visual", {
          exact: status.historyMatches.exact,
          identity: status.historyMatches.identity,
          perceptual: status.historyMatches.perceptual
        })
      )
    );
    if (status.qualityReceipts) {
      rows.push(
        ctx.dataRow(
          "Quality receipts",
          ctx.localizedCopy(
            "{original} original / {bestDirect} best direct / {fallback} fallback / {unknown} unknown",
            {
              original: status.qualityReceipts.original,
              bestDirect: status.qualityReceipts.bestDirect,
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
            ? ctx.t("Same X media asset")
            : status.lastHistoryMatch === "perceptual"
              ? ctx.t("Visually similar image")
              : ctx.t("No duplicate match recorded")
      )
    );
  }

  if (ctx.options.clearMediaHistory) {
    rows.push(
      ctx.confirmActionRow("Clear download history", "Reset the local dedup index.", async () => {
        try {
          await ctx.options.clearMediaHistory?.();
          await ctx.save("History cleared.");
        } catch (error) {
          ctx.options.onError("Could not clear download history", error);
          ctx.setStatus("Could not clear history.");
        }
      })
    );
  }

  if (ctx.options.exportMediaHistory) {
    const row = ctx.el("div", "av-row av-row-stack av-media-history-export");
    row.dataset.avLabel = "Export download history";
    const copy = ctx.el("span", "av-row-copy");
    copy.append(
      ctx.el("span", "av-row-label", ctx.t("Export download history")),
      ctx.el("span", "av-row-description", ctx.t("Export the local dedup records as JSON and CSV for a chosen date range. Source media URLs are never included."))
    );
    const controls = ctx.el("div", "av-inline-controls");
    const from = document.createElement("input");
    from.type = "date";
    from.className = "av-text-input";
    from.setAttribute("aria-label", ctx.t("History start date"));
    const to = document.createElement("input");
    to.type = "date";
    to.className = "av-text-input";
    to.setAttribute("aria-label", ctx.t("History end date"));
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
          ctx.setStatus("Could not export download history.");
        })
        .finally(() => {
          exportButton.disabled = false;
          exportButton.removeAttribute("aria-busy");
        });
    });
    controls.append(from, to, exportButton);
    row.append(copy, controls, rangeError);
    rows.push(row);
  }

  if (ctx.options.getCapturedMediaCount && ctx.options.runCapturedMediaBatch) {
    const audioCount = ctx.options.getCapturedMediaCount("", "audio");
    if (audioCount > 0) {
      rows.push(
        ctx.actionRow(
          "Download captured audio",
          {
            source: "Download audio tracks already present in local captures. No metadata discovery request is made. {count} available.",
            values: { count: audioCount }
          },
          async () => {
            const result = await ctx.options.runCapturedMediaBatch!("", "audio");
            ctx.render();
            ctx.setStatusCopy("Captured media finished: {downloaded} saved / {duplicate} dup / {failed} failed.", {
              downloaded: result.downloaded,
              duplicate: result.duplicate,
              failed: result.failed
            });
          },
          "That batch could not run. Grant download access on the Aviary permissions page, then try again."
        )
      );
    }
    const subtitleCount = ctx.options.getCapturedMediaCount("", "subtitle");
    if (subtitleCount > 0) {
      rows.push(
        ctx.actionRow(
          "Download captured captions",
          {
            source: "Download caption tracks already present in local captures. No metadata discovery request is made. {count} available.",
            values: { count: subtitleCount }
          },
          async () => {
            const result = await ctx.options.runCapturedMediaBatch!("", "subtitle");
            ctx.render();
            ctx.setStatusCopy("Captured media finished: {downloaded} saved / {duplicate} dup / {failed} failed.", {
              downloaded: result.downloaded,
              duplicate: result.duplicate,
              failed: result.failed
            });
          },
          "That batch could not run. Grant download access on the Aviary permissions page, then try again."
        )
      );
    }
  }

  const mediaControlAction = (
    label: string,
    description: string,
    action: () => { ok: boolean; error?: string },
    success: string,
    disabled = false
  ): void => {
    const actionEl = ctx.actionRow(
      label,
      description,
      async () => {
        const result = action();
        if (!result.ok) {
          throw new Error(result.error ?? `${label} failed`);
        }
        ctx.render();
        ctx.setStatus(success);
      },
      "The batch did not take that instruction. It may have already finished. Reopen this section to see its current state."
    );
    if (disabled) {
      const button = actionEl.querySelector<HTMLButtonElement>("button");
      if (button) button.disabled = true;
    }
    rows.push(actionEl);
  };

  const batchStatus = status?.batch?.status;
  if (ctx.options.pauseMediaBatch) {
    mediaControlAction(
      "Pause media batch",
      "Stop starting new downloads; the current downloads finish and the queue remains resumable.",
      ctx.options.pauseMediaBatch,
      "Media batch paused.",
      status !== undefined && batchStatus !== "running"
    );
  }
  if (ctx.options.resumeMediaBatch) {
    mediaControlAction(
      "Resume media batch",
      "Continue the active batch from its durable queue.",
      ctx.options.resumeMediaBatch,
      "Media batch resumed.",
      status !== undefined && batchStatus !== "paused"
    );
  }
  if (ctx.options.cancelMediaBatch) {
    mediaControlAction(
      "Cancel media batch",
      "Stop scheduling new downloads and leave unfinished queue entries available for recovery.",
      ctx.options.cancelMediaBatch,
      "Media batch cancelling.",
      status !== undefined && batchStatus !== "running" && batchStatus !== "paused"
    );
  }
  if (ctx.options.resumePendingMediaJobs) {
    rows.push(
      ctx.actionRow("Resume queued media", "Recover paused or queued downloads from an earlier session.", async () => {
        const result = await ctx.options.resumePendingMediaJobs!();
        ctx.render();
        ctx.setStatusCopy(
          result.cancelled
            ? "Queued media recovery cancelled after {downloaded} saved, {started} still running, and {opened} opened."
            : "Queued media recovery finished: {downloaded} saved / {started} running / {opened} opened / {failed} failed.",
          {
            downloaded: result.downloaded,
            started: result.started,
            opened: result.opened,
            failed: result.failed
          }
        );
      },
      "The queued downloads could not be resumed. Grant download access on the Aviary permissions page, then try again.")
    );
  }
  if (ctx.options.retryFailedMediaJobs) {
    rows.push(
      ctx.actionRow("Retry failed media", "Retry every failed or cancelled media job in the durable queue.", async () => {
        const result = await ctx.options.retryFailedMediaJobs!();
        ctx.render();
        if (result.total === 0) {
          ctx.setStatus("No failed media jobs to retry.");
        } else {
          ctx.setStatusCopy(
            "Media retry finished: {downloaded} saved / {started} running / {opened} opened / {failed} failed.",
            {
              downloaded: result.downloaded,
              started: result.started,
              opened: result.opened,
              failed: result.failed
            }
          );
        }
      },
      "The failed downloads could not be retried. Grant download access on the Aviary permissions page, then try again.")
    );
  }

  return rows;
}
