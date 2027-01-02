import { isArchiveRefusal } from "../../../features/library/archive-refusal.ts";
import { jobErrorNote, jobStatusName } from "../job-names.ts";
import type { PanelContext } from "../panel-context.ts";
import { postHeading } from "../post-heading.ts";

/**
 * What each archive layout is called in the import report.
 *
 * X's export changed by accretion rather than by version, so the reader needs the name of the
 * shape that was read before any count means anything. These are deliberately not translated:
 * two are literal filenames from inside the archive and the third is the format's own name, so
 * they are the strings a reader would search for, in every locale. The extractor only harvests
 * literals it can see at a call site, and a translated name reached through a lookup would have
 * shipped English everywhere while looking translated -- which is the defect that had 28 panel
 * strings untranslated until this release.
 */
const ARCHIVE_LAYOUT_LABELS: Record<string, string> = {
  current: "tweets.js",
  "tweet-js": "tweet.js",
  grailbird: "Grailbird"
};

export function buildSnapshotRows(ctx: PanelContext): HTMLElement[] {
  const rows: HTMLElement[] = [];

  if (ctx.options.getSnapshotStatus) {
    const status = ctx.options.getSnapshotStatus();
    if (status.total === 0) {
      rows.push(
        ctx.emptyRow(
          "No snapshots yet",
          "Open a followers or following list on X, then press Capture."
        )
      );
    } else {
      rows.push(
        ctx.dataRow(
          "Snapshots stored",
          status.latestAt
            ? ctx.localizedCopy("{count} entries · latest {kind} of {latestCount} @ {at}", {
                count: status.total,
                kind: status.latestKind ?? "snapshot",
                latestCount: status.latestCount,
                at: ctx.formatWhen(status.latestAt)
              })
            : ctx.localizedCopy("{count} entries", { count: status.total })
        )
      );
    }
  }

  if (ctx.options.captureSnapshot) {
    rows.push(
      ctx.actionRow(
        "Capture followers from this view",
        "Open a profile's followers list first. Aviary saves the accounts on screen.",
        async () => {
          try {
            const result = await ctx.options.captureSnapshot!("followers");
            ctx.render();
            if (result) {
              // Say which of the two this was. A capture that stopped at the fold is a slice of the
              // list, and a reader who is not told that will later read a comparison against it as
              // a list of people who unfollowed them.
              ctx.setStatusCopy(
                result.reachedEnd
                  ? "Captured {count} followers for @{handle}. The list had finished loading, so this is all of them."
                  : "Captured {count} followers for @{handle}. The list was still loading, so this is only what was on screen. Scroll to the end and capture again for the whole list.",
                {
                  count: result.count,
                  handle: result.handle
                }
              );
            } else {
              ctx.setStatus("No accounts found here. Open a followers or following list first.");
            }
          } catch (error) {
            ctx.options.onError("Snapshot failed", error);
            ctx.setStatus("Snapshot failed.");
          }
        }
      )
    );
    rows.push(
      ctx.actionRow(
        "Capture following from this view",
        "Open a profile's following list first. Aviary saves the accounts on screen.",
        async () => {
          try {
            const result = await ctx.options.captureSnapshot!("following");
            ctx.render();
            if (result) {
              // Say which of the two this was. A capture that stopped at the fold is a slice of the
              // list, and a reader who is not told that will later read a comparison against it as
              // a list of people who unfollowed them.
              ctx.setStatusCopy(
                result.reachedEnd
                  ? "Captured {count} following for @{handle}. The list had finished loading, so this is all of them."
                  : "Captured {count} following for @{handle}. The list was still loading, so this is only what was on screen. Scroll to the end and capture again for the whole list.",
                {
                  count: result.count,
                  handle: result.handle
                }
              );
            } else {
              ctx.setStatus("No accounts found here. Open a followers or following list first.");
            }
          } catch (error) {
            ctx.options.onError("Snapshot failed", error);
            ctx.setStatus("Snapshot failed.");
          }
        }
      )
    );
  }

  if (ctx.options.clearSnapshots) {
    rows.push(
      ctx.restWhenEmpty(
        ctx.confirmActionRow("Clear all snapshots", "Deletes every saved snapshot.", async () => {
          try {
            await ctx.options.clearSnapshots!();
            await ctx.save("Snapshots cleared.");
          } catch (error) {
            ctx.options.onError("Could not clear snapshots", error);
            ctx.setStatus("Couldn't clear snapshots.");
          }
        }),
        ctx.options.getSnapshotStatus?.().total === 0
      )
    );
  }

  const archiveStatus = ctx.options.getArchiveImportStatus?.();
  const archiveLibraryStatus = ctx.options.getArchiveLibraryStatus?.();
  if (archiveLibraryStatus) {
    rows.push(
      ctx.dataRow(
        "Imported collections",
        !archiveLibraryStatus.hasImport ? ctx.t("Nothing imported yet.") : ctx.localizedCopy(
          "{posts} posts · {likes} likes · {messages} direct messages (kept out of public search) · {media} media refs · {followers} followers · {following} following · {lists} lists",
          {
            posts: archiveLibraryStatus.authoredPosts,
            likes: archiveLibraryStatus.likes,
            messages: archiveLibraryStatus.directMessages,
            media: archiveLibraryStatus.media,
            followers: archiveLibraryStatus.followers,
            following: archiveLibraryStatus.following,
            lists: archiveLibraryStatus.lists
          }
        )
      )
    );
    const { limit } = archiveLibraryStatus;
    if (
      limit !== undefined &&
      [
        archiveLibraryStatus.directMessages,
        archiveLibraryStatus.media,
        archiveLibraryStatus.followers,
        archiveLibraryStatus.following,
        archiveLibraryStatus.lists
      ].some((count) => count >= limit)
    ) {
      rows.push(
        ctx.dataRow(
          "Some lists are full",
          ctx.localizedCopy(
            "Messages, media, followers, following and lists hold {limit} entries each. The rest are still in the ZIP from X.",
            { limit }
          )
        )
      );
    }
    if (archiveLibraryStatus.hasImport) {
      rows.push(
        ctx.dataRow(
          "Offline archive repairs",
          ctx.localizedCopy(
            "{archiveLinks} archive links + {corpusLinks} captured links expanded · {participants} participant IDs resolved · {unresolved} kept as unresolved IDs · no requests made",
            {
              archiveLinks: archiveLibraryStatus.repairs.archiveLinksExpanded,
              corpusLinks: archiveLibraryStatus.repairs.corpusLinksExpanded,
              participants: archiveLibraryStatus.repairs.participantIdsResolved,
              unresolved: archiveLibraryStatus.repairs.participantIdsUnresolved
            }
          )
        )
      );
    }
  }
  if (archiveStatus) {
    for (const job of archiveStatus.jobs) {
      rows.push(
        ctx.dataRow(
          "Archive import",
          `${ctx.localizedCopy("{status} · {filename} · {records} records · {files} files · {warnings} warnings", {
            status: jobStatusName(ctx.t, job.status),
            filename: job.filename,
            records: job.recordCount,
            files: job.filesParsed,
            warnings: job.warningCount
          })}${jobErrorNote(ctx.t, job.error)}`
        )
      );
      if (job.status === "running" && ctx.options.pauseArchiveImport) {
        rows.push(
          ctx.actionRow("Pause archive import", { source: "Pause {filename}.", values: { filename: job.filename } }, async () => {
            const result = await ctx.options.pauseArchiveImport!(job.jobId);
            if (!result.ok) throw new Error(result.error ?? "Archive import could not be paused");
            ctx.render();
            ctx.setStatus("Archive import paused.");
          },
          "The import couldn't be paused. It may have already finished. Reopen this section to see where it got to.")
        );
      }
      if ((job.status === "paused" || job.status === "queued") && ctx.options.resumeArchiveImport) {
        rows.push(
          ctx.actionRow("Resume archive import", { source: "Resume {filename}.", values: { filename: job.filename } }, async () => {
            const result = await ctx.options.resumeArchiveImport!(job.jobId);
            if (!result.ok) throw new Error(result.error ?? "Archive import could not be resumed");
            ctx.render();
            ctx.setStatus("Archive import resumed.");
          },
          "The import couldn't be resumed. Its saved source may have been cleared. Retry it to start again from the file.")
        );
      }
      if (
        (job.status === "running" || job.status === "paused" || job.status === "queued") &&
        ctx.options.cancelArchiveImport
      ) {
        rows.push(
          ctx.actionRow("Cancel archive import", { source: "Cancel {filename}.", values: { filename: job.filename } }, async () => {
            const result = await ctx.options.cancelArchiveImport!(job.jobId);
            if (!result.ok) throw new Error(result.error ?? "Archive import could not be cancelled");
            ctx.render();
            ctx.setStatus("Archive import cancelled.");
          },
          "The import couldn't be cancelled. It may have already finished. Reopen this section to see where it got to.")
        );
      }
      if ((job.status === "failed" || job.status === "cancelled") && ctx.options.retryArchiveImport) {
        rows.push(
          ctx.actionRow("Retry archive import", { source: "Retry {filename}.", values: { filename: job.filename } }, async () => {
            const result = await ctx.options.retryArchiveImport!(job.jobId);
            if (!result.ok) throw new Error(result.error ?? "Archive import could not be retried");
            ctx.render();
            ctx.setStatus("Archive import retry started.");
          },
          "The import couldn't be retried. Pick the archive file again to start a fresh import.")
        );
      }
    }
  }

  if (ctx.options.importArchive) {
    const row = ctx.el("div", "av-row av-row-stack");
    row.dataset.avLabel = "Import official X archive";
    const copy = ctx.el("span", "av-row-copy");
    copy.append(
      ctx.el("span", "av-row-label", ctx.t("Import official X archive")),
      ctx.el("span", "av-row-description", ctx.t("Choose the ZIP that X sent you. It's read on this device, and you can pause and pick up again."))
    );
    const archiveLabel = copy.querySelector<HTMLElement>(".av-row-label")!;
    archiveLabel.id = "av-import-archive-label";
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".zip,application/zip";
    input.className = "av-file-input";
    input.id = "av-import-archive";
    input.setAttribute("aria-labelledby", archiveLabel.id);
    const runArchiveFile = (file: File): void => {
      void (async () => {
        ctx.setStatus("Reading archive, large files take a moment…");
        try {
          const result = await ctx.options.importArchive!(file);
          ctx.render();
          if (result.stopped) {
            if (result.stopped === "cancelled") ctx.setStatus("Import cancelled. No records were saved.");
            else ctx.setStatus("Import paused. No records were saved yet.");
            return;
          }
          if (result.errors > 0 && result.records === 0) {
            ctx.setStatus("Archive import failed.");
            return;
          }
          // Name the layout, and name what that layout has no place for. Reporting "0 direct
          // messages" for an archive that never had a file for them is how three other importers
          // told people their history was empty when it was only absent from that export.
          const layout = result.layout ?? ARCHIVE_LAYOUT_LABELS[result.vintage ?? ""] ?? ctx.t("unknown");
          const absent = (result.collectionsAbsent ?? []).length > 0
            ? ` ${ctx.t("Not in this layout:")} ${(result.collectionsAbsent ?? []).join(", ")}.`
            : "";
          ctx.setStatusCopy(
            "Read a {layout} archive. Imported {records} records. Repairs: {archiveLinks} archive links, {corpusLinks} captured links, {participants} participant IDs resolved, {unresolved} kept unresolved. Warnings: {warnings}; errors: {errors}. Files: {recognized} recognized, {skipped} skipped, {malformed} malformed.{absent}",
            {
              records: result.records,
              archiveLinks: result.archiveLinksExpanded ?? 0,
              corpusLinks: result.corpusLinksExpanded ?? 0,
              participants: result.participantIdsResolved ?? 0,
              unresolved: result.participantIdsUnresolved ?? 0,
              warnings: result.warnings,
              errors: result.errors,
              recognized: result.recognizedFiles ?? 0,
              skipped: result.skippedFiles ?? 0,
              malformed: result.malformedFiles ?? 0,
              layout,
              absent
            }
          );
        } catch (error) {
          ctx.options.onError("Archive import failed", error);
          // Redrawn so the failed import, its reason and its Retry button are on screen.
          ctx.render();
          if (!isArchiveRefusal(error)) {
            ctx.setStatus("Archive import failed.");
            return;
          }
          const sizes = {
            file: error.file,
            size: ctx.formatBytes(error.sizeBytes),
            limit: ctx.formatBytes(error.limitBytes)
          };
          switch (error.reason) {
            case "file-too-big":
              ctx.setStatusCopy("The import failed. {file} in that archive is {size}, and Aviary can read files up to {limit}.", sizes);
              break;
            case "data-too-big":
              ctx.setStatusCopy("The import failed. The posts and lists in that archive come to {size}, and Aviary can read up to {limit}.", sizes);
              break;
            case "no-room":
              ctx.setStatusCopy("The import failed. It needs {size} of space, and this browser has room for {limit}.", sizes);
              break;
            case "scrollmark-database":
              ctx.setStatus("The import failed. That's Scrollmark's database. Export a bundle from Scrollmark and pick that file instead.");
              break;
            default:
              ctx.setStatus("The import failed. That isn't an X archive. Pick the ZIP that X sent you.");
          }
        } finally {
          input.value = "";
        }
      })();
    };
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (!file) return;
      runArchiveFile(file);
    });
    const dropzone = ctx.el("div", "av-archive-dropzone");
    dropzone.dataset.avArchiveDropzone = "1";
    const dropHint = ctx.el("span", "av-archive-drop-hint", ctx.t("Drop an X archive .zip here, or choose a file."));
    dropHint.id = "av-import-archive-hint";
    input.setAttribute("aria-describedby", dropHint.id);
    let dragDepth = 0;
    const clearDrag = () => {
      dragDepth = 0;
      delete dropzone.dataset.dragging;
    };
    dropzone.addEventListener("dragenter", (event) => {
      event.preventDefault();
      dragDepth += 1;
      dropzone.dataset.dragging = "true";
    });
    dropzone.addEventListener("dragover", (event) => {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      dropzone.dataset.dragging = "true";
    });
    dropzone.addEventListener("dragleave", () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) delete dropzone.dataset.dragging;
    });
    dropzone.addEventListener("drop", (event) => {
      event.preventDefault();
      clearDrag();
      const file = event.dataTransfer?.files?.[0];
      if (!file) return;
      const isZip =
        /\.zip$/i.test(file.name) ||
        file.type === "application/zip" ||
        file.type === "application/x-zip-compressed";
      if (!isZip) {
        ctx.setStatus("Drop a .zip X archive file, or choose one with the file picker.");
        return;
      }
      runArchiveFile(file);
    });
    dropzone.append(dropHint, input);
    row.append(copy, dropzone);
    rows.push(row);
  }

  if (ctx.options.searchArchive) {
    const row = ctx.el("div", "av-row av-row-stack");
    row.dataset.avLabel = "Search captured records";
    const copy = ctx.el("span", "av-row-copy");
    copy.append(
      ctx.el("span", "av-row-label", ctx.t("Search captured records")),
      ctx.el("span", "av-row-description", ctx.t("Searches the posts from your latest export."))
    );
    const archiveSearchLabel = copy.querySelector<HTMLElement>(".av-row-label")!;
    const input = document.createElement("input");
    input.type = "search";
    input.placeholder = ctx.t("@handle, keyword, phrase…");
    archiveSearchLabel.id = "av-search-archive-label";
    input.id = "av-search-archive";
    input.setAttribute("aria-labelledby", archiveSearchLabel.id);
    input.className = "av-text-input";
    const results = ctx.el("div", "av-search-results");
    results.setAttribute("aria-live", "polite");
    const runSearch = (): void => {
      const query = input.value.trim();
      results.replaceChildren();
      results.removeAttribute("role");
      if (query.length === 0) return;
      const hits = ctx.options.searchArchive!(query);
      if (hits.length === 0) {
        results.append(
          ctx.el(
            "div",
            "av-row-description",
            ctx.formatCopy(ctx.t("No captured records match “{query}”."), { query })
          )
        );
        return;
      }
      results.setAttribute("role", "list");
      for (const hit of hits) {
        const item = ctx.el("div", "av-search-hit");
        item.setAttribute("role", "listitem");
        const head = ctx.el("span", "av-row-label", postHeading(ctx, hit.handle, hit.at));
        const body = ctx.el("span", "av-row-description", hit.text.slice(0, 140) || ctx.t("(no text)"));
        item.append(head, body);
        results.append(item);
      }
    };
    // Searching a large imported archive walks every record; running that per keystroke
    // froze the panel while typing.
    let searchTimer: ReturnType<typeof setTimeout> | undefined;
    ctx.registerCleanup(() => {
      if (searchTimer !== undefined) {
        clearTimeout(searchTimer);
        searchTimer = undefined;
      }
    });
    input.addEventListener("input", () => {
      if (searchTimer !== undefined) {
        clearTimeout(searchTimer);
      }
      searchTimer = setTimeout(runSearch, 180);
    });
    runSearch();
    row.append(copy, input, results);
    rows.push(row);
  }

  if (ctx.options.downloadReport) {
    rows.push(
      ctx.actionRow("Download Markdown report", "Your action log, follower changes and cleanup preview in one file.", async () => {
        ctx.setStatus("Building report…");
        try {
          await ctx.options.downloadReport!();
          ctx.setStatus("Report downloaded.");
        } catch (error) {
          ctx.options.onError("Could not build report", error);
          ctx.setStatus("Couldn't build report.");
        }
      })
    );
  }

  if (ctx.options.getCleanupQueueSize) {
    const queueStatus = ctx.options.getCleanupQueueSize();
    rows.push(
      ctx.dataRow(
        "Cleanup review queue",
        queueStatus.total === 0
          ? ctx.t("Nothing in the queue.")
          : ctx.localizedCopy("{total} items · queued {queued} · approved {approved} · skipped {skipped}", {
              total: queueStatus.total,
              queued: queueStatus.queued,
              approved: queueStatus.approved,
              skipped: queueStatus.skipped
            })
      )
    );
  }

  if (ctx.options.enqueueCleanupReview) {
    rows.push(
      ctx.actionRow(
        "Add cleanup candidates",
        "Adds every unprotected item from the latest cleanup preview. Nothing is deleted.",
        async () => {
          ctx.setStatus("Building cleanup preview…");
        try {
            const result = await ctx.options.enqueueCleanupReview!();
            ctx.render();
            ctx.setStatusCopy("Added {added} items and skipped {protected} protected ones.", {
              added: result.added,
              protected: result.protected
            });
          } catch (error) {
            ctx.options.onError("Could not enqueue cleanup", error);
            ctx.setStatus("Couldn't add to the cleanup list.");
          }
        }
      )
    );
  }

  if (ctx.options.clearCleanupQueue) {
    rows.push(
      ctx.restWhenEmpty(
        ctx.confirmActionRow("Clear cleanup queue", "Empties the list. Your X account isn't touched.", async () => {
          try {
            await ctx.options.clearCleanupQueue!();
            await ctx.save("Cleanup queue cleared.");
          } catch (error) {
            ctx.options.onError("Could not clear cleanup queue", error);
            ctx.setStatus("Couldn't clear queue.");
          }
        }),
        ctx.options.getCleanupQueueSize?.().total === 0
      )
    );
  }

  return rows;
}

/**
 * What the local library occupies, measured rather than estimated.
 *
 * Two numbers that are not the same number. The measured total is the sum of Aviary's own stored
 * collections; the browser's usage figure counts index overhead, uncompacted tombstones and every
 * other store on this origin, and the Storage Standard calls it approximate. Printing one as the
 * other would be a filesystem claim this cannot make.
 */
