import { labelled } from "../../../platform/i18n-locales.ts";
import { DEFAULT_SETTINGS, FILTER_LIST_LIMITS, isCopyLinkHost } from "../../../platform/settings.ts";
import { LibraryMediaZipBlockedError } from "../../../features/media/zip-batch.ts";
import { AutotagGateError } from "../../../features/library/bookmark-autotag.ts";
import { explainServiceError } from "../../../features/integrations/service-error.ts";
import {
  bookmarkFolderLabel,
  isHandlelessMirroredBookmark,
  isUnavailableBookmark
} from "../../../features/library/bookmarks.ts";
import { isFilterOnlyOfflineQuery } from "../../../features/library/query-model.ts";
import { lineLimits } from "../line-limits.ts";
import { postHeading, postLink } from "../post-heading.ts";
import type { MeaningQuestion, PanelContext } from "../panel-context.ts";

const TYPING_PAUSE_MS = 400;
const BOOKMARKS_SHOWN = 30;

/** Sends one question when the typing stops, or keeps it until the reader is back at the search. */
async function askByMeaning(ctx: PanelContext, question: MeaningQuestion, pause: number): Promise<void> {
  question.stage = "asking";
  if (pause > 0) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, pause);
    });
  }
  if (ctx.state.meaningQuestion !== question) return;
  if (!question.redraw) {
    question.stage = "held";
    return;
  }
  try {
    await ctx.options.offlineSemanticSearch!(question.query, true);
  } catch (error) {
    ctx.options.onError("Search by meaning failed", error);
    question.failure = error instanceof Error ? error.message : String(error);
  }
  question.stage = "answered";
  if (ctx.state.meaningQuestion === question) question.redraw?.();
}

export function buildLibraryRows(ctx: PanelContext): HTMLElement[] {
  const rows: HTMLElement[] = [];
  const maintenanceRows: HTMLElement[] = [...libraryStorageRows(ctx), ...libraryCaptureSizeRows(ctx)];

  if (ctx.options.getUnderTheHoodStatus && ctx.options.importUnderTheHood) {
    const status = ctx.options.getUnderTheHoodStatus();
    const intro = ctx.el("div", "av-row av-row-stack av-under-the-hood");
    intro.dataset.avLabel = "X Under the Hood";
    const copy = ctx.el("span", "av-row-copy");
    copy.append(
      ctx.el("span", "av-row-label", ctx.t("X Under the Hood")),
      ctx.el(
        "span",
        "av-row-description",
        ctx.t("Reads the monthly report X gives you about labels on your posts. It doesn't show how posts are ranked.")
      )
    );
    const file = document.createElement("input");
    file.type = "file";
    file.className = "av-file-input";
    file.accept = ".json,application/json";
    file.setAttribute("aria-label", ctx.t("Import X Under the Hood JSON"));
    file.addEventListener("change", () => {
      const selected = file.files?.[0];
      if (!selected) return;
      ctx.setStatus("Reading Under the Hood report…");
      void selected
        .text()
        .then(async (payload) => {
          const result = await ctx.options.importUnderTheHood!(payload);
          if (!result.report) {
            if (result.errors[0]) {
              ctx.setStatusCopy("Import failed: {errors}", { errors: result.errors[0] });
            } else {
              ctx.setStatus("Under the Hood report couldn't be read.");
            }
            return;
          }
          ctx.render();
          const warning = result.warnings.length > 0 ? ` ${result.warnings[0]}` : "";
          ctx.setStatusCopy("Under the Hood report saved locally ({period}).{warning}", {
            period: result.report.period.startDate.slice(0, 7),
            warning
          });
        })
        .catch((error: unknown) => {
          ctx.options.onError("Under the Hood import failed", error);
          ctx.setStatus("Under the Hood report couldn't be read.");
        })
        .finally(() => {
          file.value = "";
        });
    });
    intro.append(copy, file);
    maintenanceRows.push(intro);

    if (status.latest) {
      maintenanceRows.push(
        ctx.dataRow(
          "Latest Under the Hood report",
          ctx.localizedCopy(
            "{period} · {posts} eligible posts · {labeled} labeled posts · {days} account label-days",
            {
              period: status.latest.period,
              posts: status.latest.postCount,
              labeled: status.latest.postLabelCount,
              days: status.latest.accountLabelDayCount
            }
          )
        )
      );
      const labels = [
        ...status.latest.postLabels.map((label) => ctx.localizedCopy("post: {label}", { label })),
        ...status.latest.accountLabels.map((label) => ctx.localizedCopy("account: {label}", { label }))
      ];
      maintenanceRows.push(
        ctx.dataRow(
          "Labels in latest report",
          labels.length > 0 ? labels.join(" · ") : ctx.t("No visibility labels were reported for this month.")
        )
      );
    } else {
      maintenanceRows.push(ctx.readonlyRow("Under the Hood reports", "No X report imported yet."));
    }

    if (status.comparison && status.previous && status.latest) {
      const comparison = status.comparison;
      const signed = (value: number): string => (value > 0 ? `+${value}` : String(value));
      const labelChanges = [
        ...comparison.addedPostLabels.map((label) => ctx.localizedCopy("new post: {label}", { label })),
        ...comparison.removedPostLabels.map((label) => ctx.localizedCopy("removed post: {label}", { label })),
        ...comparison.addedAccountLabels.map((label) => ctx.localizedCopy("new account: {label}", { label })),
        ...comparison.removedAccountLabels.map((label) => ctx.localizedCopy("removed account: {label}", { label }))
      ];
      const baseSummary = ctx.localizedCopy(
        "{earlier} → {later} · posts {postsDelta} · labeled posts {labeledDelta} · account label-days {daysDelta}",
        {
          earlier: comparison.earlier,
          later: comparison.later,
          postsDelta: signed(comparison.postCountDelta),
          labeledDelta: signed(comparison.postLabelCountDelta),
          daysDelta: signed(comparison.accountLabelDayCountDelta)
        }
      );
      maintenanceRows.push(
        ctx.dataRow(
          "Month-over-month",
          labelChanges.length > 0 ? `${baseSummary} · ${labelChanges.join(" · ")}` : baseSummary
        )
      );
    } else if (status.reportCount > 0) {
      maintenanceRows.push(ctx.readonlyRow("Month-over-month", "Import another month to compare reports."));
    }

    if (ctx.options.exportUnderTheHood) {
      maintenanceRows.push(
        ctx.actionRow(
          "Export saved Under the Hood reports",
          "Downloads your imported reports as JSON. Aviary doesn't add scores of its own.",
          async () => {
            try {
              const result = await ctx.options.exportUnderTheHood!();
              ctx.setStatusCopy("Under the Hood reports exported: {filename} ({reports} reports, {bytes}).", {
                filename: result.filename,
                reports: result.reports,
                bytes: ctx.formatBytes(result.bytes)
              });
            } catch (error) {
              ctx.options.onError("Under the Hood export failed", error);
              ctx.setStatus("Couldn't export Under the Hood reports.");
            }
          }
        )
      );
    }
  }

  if (ctx.options.offlineSearch) {
    const row = ctx.el("div", "av-row av-row-stack");
    row.dataset.avLabel = "Search all local collections";
    const copy = ctx.el("span", "av-row-copy");
    copy.append(
      ctx.el("span", "av-row-label", ctx.t("Search all local collections")),
      ctx.el(
        "span",
        "av-row-description",
        ctx.t("Looks through posts, likes, bookmarks, notes and captures.")
      )
    );
    const input = document.createElement("input");
    input.type = "search";
    input.className = "av-text-input";
    input.value = ctx.state.libraryQuery;
    input.placeholder = ctx.t("Search local library");
    input.setAttribute("aria-label", ctx.t("Search all local collections"));
    input.spellcheck = false;
    const semanticToggle = document.createElement("input");
    semanticToggle.type = "checkbox";
    semanticToggle.checked = ctx.state.unifiedSemantic;
    semanticToggle.setAttribute("aria-label", ctx.t("Rank by meaning"));
    const semanticCopy = ctx.el("span", "av-row-description", ctx.t("Rank by meaning"));
    const semanticRow = ctx.el("label", "av-inline-toggle");
    semanticRow.append(semanticToggle, semanticCopy);
    const results = ctx.el("div", "av-search-results");
    results.setAttribute("aria-live", "polite");
    const note = ctx.el("div", "av-row-description av-search-note");
    note.setAttribute("role", "status");
    note.hidden = true;
    let searchSequence = 0;
    const libraryTools = ctx.el("div", "av-inline-controls av-library-media-actions");
    libraryTools.append(semanticRow);

    const mediaCount = ctx.el("span", "av-row-description av-library-media-count");
    const updateMediaCount = (): void => {
      const count = ctx.options.getCapturedMediaCount?.(ctx.state.libraryQuery.trim()) ?? 0;
      mediaCount.textContent = ctx.formatCopy(ctx.t("{count} media"), { count });
      mediaCount.hidden = count === 0;
    };
    let mediaReviewPanel: HTMLElement | undefined;
    if (ctx.options.runCapturedMediaBatch) {
      const download = ctx.el(
        "button",
        "av-button av-button-secondary av-library-media-download",
        ctx.t("Download media")
      ) as HTMLButtonElement;
      download.type = "button";

      /**
       * The review step.
       *
       * This action used to queue the whole local result set the moment it was clicked, which on a
       * library of any size is a decision nobody got to make. It now opens a list built from
       * stored records alone -- no request, no queue write -- and only what is ticked when the
       * person confirms reaches the durable queue. Cancel writes nothing at all.
       */
      const review = ctx.el("div", "av-media-review");
      mediaReviewPanel = review;
      review.hidden = true;
      const selection = new Set<string>();
      let filterKind: "all" | "photo" | "video" | "thumbnail" | "audio" | "subtitle" = "all";

      const closeReview = (restoreFocus = false): void => {
        const root = review.getRootNode();
        const activeEl = root instanceof ShadowRoot || root instanceof Document ? root.activeElement : null;
        const hadFocus = activeEl !== null && review.contains(activeEl);
        review.hidden = true;
        review.replaceChildren();
        selection.clear();
        download.disabled = false;
        if ((restoreFocus || hadFocus) && download.isConnected) {
          download.focus({ preventScroll: true });
        }
      };

      const runSelection = (): void => {
        const chosen = [...selection];
        const query = ctx.state.libraryQuery.trim();
        const root = review.getRootNode();
        const activeEl = root instanceof ShadowRoot || root instanceof Document ? root.activeElement : null;
        const hadFocus = activeEl !== null && review.contains(activeEl);
        review.hidden = true;
        review.replaceChildren();
        ctx.setStatusCopy("Downloading {count} selected files.", { count: chosen.length });
        void ctx.options
          .runCapturedMediaBatch!(query, filterKind, chosen)
          .then((result) => {
            updateMediaCount();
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
          })
          .catch((error: unknown) => {
            ctx.options.onError("Captured media download failed", error);
            ctx.setStatus("Captured media download failed.");
          })
          .finally(() => {
            selection.clear();
            download.disabled = false;
            if (hadFocus && download.isConnected) {
              download.focus({ preventScroll: true });
            }
          });
      };

      const openReview = (shouldFocus = true): void => {
        try {
          const preview = ctx.options.previewCapturedMediaBatch?.(ctx.state.libraryQuery.trim(), filterKind);
          review.replaceChildren();
          if (!preview) {
            closeReview();
            return;
          }

        selection.clear();
        for (const item of preview.items) selection.add(item.id);

        const summary = ctx.el("p", "av-row-description av-media-review-summary");
        const confirm = ctx.el(
          "button",
          "av-button av-button-primary av-media-review-confirm",
          ctx.t("Download selected")
        ) as HTMLButtonElement;
        confirm.type = "button";

        const refreshSummary = (): void => {
          summary.textContent = ctx.formatCopy(
            ctx.t("{selected} of {total} files selected. {unavailable} can't be downloaded."),
            {
              selected: selection.size,
              total: preview.items.length,
              unavailable: preview.unavailable.length
            }
          );
          confirm.disabled = selection.size === 0;
        };

        const kindSelect = document.createElement("select");
        kindSelect.className = "av-select av-media-review-kind";
        kindSelect.setAttribute("aria-label", ctx.t("Media kind"));
        const kindLabel = (kind: string): string => {
          if (kind === "photo") return ctx.t("Photo");
          if (kind === "video") return ctx.t("Video");
          if (kind === "thumbnail") return ctx.t("Thumbnail");
          if (kind === "audio") return ctx.t("Audio");
          if (kind === "subtitle") return ctx.t("Caption");
          return kind;
        };
        const kindChoices: Array<[string, string]> = [
          ["all", ctx.t("Every kind")],
          ...preview.kinds.map((kind): [string, string] => [kind, kindLabel(kind)])
        ];
        for (const [value, label] of kindChoices) {
          const option = document.createElement("option");
          option.value = value;
          option.textContent = label;
          if (value === filterKind) option.selected = true;
          kindSelect.append(option);
        }
        kindSelect.addEventListener("change", () => {
          filterKind = kindSelect.value as typeof filterKind;
          openReview(false);
          review.querySelector<HTMLSelectElement>(".av-media-review-kind")?.focus({ preventScroll: true });
        });

        const selectAll = document.createElement("input");
        selectAll.type = "checkbox";
        selectAll.checked = preview.items.length > 0;
        selectAll.indeterminate = false;
        selectAll.className = "av-media-review-all";
        const selectAllLabel = ctx.el("label", "av-chip av-media-review-all-label");
        selectAllLabel.append(selectAll, ctx.el("span", "", ctx.t("Select all")));

        const list = ctx.el("ul", "av-media-review-list");
        const boxes: HTMLInputElement[] = [];
        for (const item of preview.items) {
          const row = ctx.el("li", "av-media-review-item");
          const box = document.createElement("input");
          box.type = "checkbox";
          box.checked = true;
          box.value = item.id;
          box.setAttribute("aria-label", item.filename);
          box.addEventListener("change", () => {
            if (box.checked) selection.add(item.id);
            else selection.delete(item.id);
            selectAll.checked = preview.items.length > 0 && selection.size === preview.items.length;
            selectAll.indeterminate = selection.size > 0 && selection.size < preview.items.length;
            refreshSummary();
          });
          boxes.push(box);
          const label = ctx.el("label", "av-media-review-label");
          const size = item.width && item.height ? ` · ${item.width}x${item.height}` : "";
          label.append(box, ctx.el("span", "", `${item.filename} · ${item.kind} · ${item.qualityLabel}${size}`));
          row.append(label);
          list.append(row);
        }

        selectAll.addEventListener("change", () => {
          selectAll.indeterminate = false;
          selection.clear();
          for (const box of boxes) {
            box.checked = selectAll.checked;
            if (selectAll.checked) selection.add(box.value);
          }
          refreshSummary();
        });

        const skipped = ctx.el("ul", "av-media-review-skipped");
        for (const item of preview.unavailable) {
          skipped.append(
            ctx.el("li", "av-media-review-item", `${item.kind} · ${item.reason ?? ctx.t("Not available.")}`)
          );
        }

        const cancel = ctx.el(
          "button",
          "av-button av-button-secondary av-media-review-cancel",
          ctx.t("Cancel")
        ) as HTMLButtonElement;
        cancel.type = "button";
        cancel.addEventListener("click", () => closeReview(true));
        confirm.addEventListener("click", runSelection);

        const actions = ctx.el("div", "av-inline-controls");
        actions.append(confirm, cancel);

        if (preview.overLimit) {
          review.append(
            ctx.el(
              "p",
              "av-row-description",
              ctx.formatCopy(ctx.t("This search holds more than {limit} downloadable files. Narrow it first."), {
                limit: preview.limit
              })
            )
          );
        }
        review.append(kindSelect, selectAllLabel, summary);
        if (preview.items.length > 0) review.append(list);
        if (preview.unavailable.length > 0) review.append(skipped);
        review.append(actions);
        refreshSummary();
        review.hidden = false;
        if (shouldFocus) {
          (confirm.disabled ? cancel : confirm).focus({ preventScroll: true });
        }
        } catch (error: unknown) {
          closeReview();
          ctx.options.onError("Captured media preview failed", error);
        }
      };

      download.addEventListener("click", () => {
        download.disabled = true;
        filterKind = "all";
        openReview();
      });
      libraryTools.append(download, mediaCount);
    }

    if (ctx.options.packageLibraryMediaZip) {
      const zipButton = ctx.el(
        "button",
        "av-button av-button-secondary av-library-media-zip",
        ctx.t("Save media ZIP")
      ) as HTMLButtonElement;
      zipButton.type = "button";
      const zipBlocked = ctx.options.settings.privacy.localOnly || globalThis.navigator?.onLine === false;
      if (zipBlocked) {
        zipButton.disabled = true;
        zipButton.title = ctx.t("Turn off Local-only mode or reconnect to package remote media into a ZIP.");
        zipButton.setAttribute(
          "aria-label",
          ctx.t("Media ZIP packaging is unavailable in Local-only mode or while offline.")
        );
      }
      let activeZipAbort: AbortController | null = null;
      ctx.registerCleanup(() => {
        activeZipAbort?.abort();
        activeZipAbort = null;
      });
      zipButton.addEventListener("click", () => {
        if (activeZipAbort) {
          activeZipAbort.abort();
          activeZipAbort = null;
          return;
        }
        const query = ctx.state.libraryQuery.trim();
        const controller = new AbortController();
        activeZipAbort = controller;
        zipButton.textContent = ctx.t("Cancel ZIP");
        ctx.setStatus("Packaging media ZIP…");
        void ctx.options
          .packageLibraryMediaZip!(query, controller.signal)
          .then((result) => {
            if (result.cancelled) {
              ctx.setStatus("Media ZIP packaging cancelled.");
              return;
            }
            if (result.packagedCount === 0 && result.failedCount === 0) {
              ctx.setStatus("No captured media matches this filter.");
              return;
            }
            if (result.failedCount > 0) {
              ctx.setStatusCopy(
                "Saved {count} media files into {filename} ({bytes}); {failed} couldn't be fetched and are listed in manifest.json.",
                {
                  count: result.packagedCount,
                  filename: result.filename,
                  bytes: ctx.formatBytes(result.totalBytes),
                  failed: result.failedCount
                }
              );
              return;
            }
            ctx.setStatusCopy("Saved {count} media files into {filename} ({bytes}).", {
              count: result.packagedCount,
              filename: result.filename,
              bytes: ctx.formatBytes(result.totalBytes)
            });
          })
          .catch((error: unknown) => {
            if (controller.signal.aborted) {
              ctx.setStatus("Media ZIP packaging cancelled.");
              return;
            }
            if (error instanceof LibraryMediaZipBlockedError) {
              ctx.setStatus("Turn off Local-only mode or reconnect to package remote media into a ZIP.");
              return;
            }
            ctx.options.onError("Media ZIP packaging failed", error);
            ctx.setStatus("Media ZIP packaging failed.");
          })
          .finally(() => {
            if (activeZipAbort === controller) {
              activeZipAbort = null;
            }
            zipButton.textContent = ctx.t("Save media ZIP");
          });
      });
      libraryTools.append(zipButton);
    }

    const showMatches = (matches: ReturnType<NonNullable<typeof ctx.options.offlineSearch>>): void => {
      results.replaceChildren();
      results.removeAttribute("role");
      if (matches.length === 0) {
        results.append(ctx.el("div", "av-row-description", ctx.t("Nothing saved here matches that search.")));
        return;
      }
      results.setAttribute("role", "list");
      for (const hit of matches.slice(0, 30)) {
        const item = ctx.el("div", "av-search-hit");
        item.setAttribute("role", "listitem");
        const signal = hit.mode === "hybrid"
          ? ctx.t("Matches words and meaning")
          : hit.mode === "semantic"
            ? ctx.t("Matches the meaning")
            : ctx.t("Matches the words");
        item.append(
          ctx.el("span", "av-row-label", [hit.document.collection, hit.document.account ? `@${hit.document.account}` : "", signal].filter(Boolean).join(" · ")),
          ctx.el("span", "av-row-description", hit.snippet || ctx.t("(no text)"))
        );
        const payload = hit.document.payload as { lastSeenUnavailableAt?: unknown } | undefined;
        if (typeof payload?.lastSeenUnavailableAt === "string" && payload.lastSeenUnavailableAt.length > 0) {
          const badge = ctx.el("span", "av-pill", ctx.t("Unavailable on X"));
          badge.dataset.avUnavailable = "true";
          item.append(badge);
        }
        results.append(item);
      }
    };

    const say = (text: string): void => {
      note.textContent = text;
      note.hidden = text.length === 0;
    };

    /** Runs each time X's page has the panel redrawn, so it only shows what's known already. */
    const showResults = async (): Promise<void> => {
      const sequence = ++searchSequence;
      const query = input.value.trim();
      updateMediaCount();
      say("");
      if (query.length === 0) {
        results.replaceChildren();
        results.removeAttribute("role");
        results.append(ctx.el("div", "av-row-description", ctx.t("Try source:bookmarks, tag:reading, or has:media.")));
        return;
      }
      showMatches(ctx.options.offlineSearch!(query));
      const question = ctx.state.meaningQuestion;
      if (!question) return;
      if (question.stage !== "answered") {
        say(ctx.t("Searching…"));
      } else if (question.failure !== undefined) {
        say(ctx.formatCopy(ctx.t("Searching by meaning didn't work, so only words were matched. {error}"), {
          error: explainServiceError(ctx.t, question.failure)
        }));
      } else {
        const matches = await ctx.options.offlineSemanticSearch!(question.query, false);
        if (sequence === searchSequence) showMatches(matches);
      }
    };
    const search = (pause = 0): void => {
      ctx.state.libraryQuery = input.value;
      const query = input.value.trim();
      const byMeaning =
        query.length > 0 &&
        !isFilterOnlyOfflineQuery(query) &&
        ctx.state.unifiedSemantic &&
        Boolean(ctx.options.offlineSemanticSearch);
      const question: MeaningQuestion | null = byMeaning ? { query, stage: "asking", redraw: showResults } : null;
      ctx.state.meaningQuestion = question;
      void showResults();
      if (question) void askByMeaning(ctx, question, pause);
    };

    input.addEventListener("input", () => search(TYPING_PAUSE_MS));
    semanticToggle.addEventListener("change", () => {
      ctx.state.unifiedSemantic = semanticToggle.checked;
      search();
    });
    const unanswered = ctx.state.meaningQuestion;
    if (unanswered) {
      unanswered.redraw = showResults;
      if (unanswered.stage === "held") void askByMeaning(ctx, unanswered, TYPING_PAUSE_MS);
    }
    ctx.registerCleanup(() => {
      if (ctx.state.meaningQuestion?.redraw === showResults) ctx.state.meaningQuestion.redraw = null;
    });
    void showResults();
    row.append(copy, input, libraryTools, note, results);
    rows.push(row);
    if (mediaReviewPanel) rows.push(mediaReviewPanel);
  }

  if (ctx.options.openProfileMediaGallery) {
    rows.push(
      ctx.actionRow(
        "Open profile media gallery",
        "Browse captured photos and videos by account, with duplicates grouped.",
        async () => {
          try {
            const result = ctx.options.openProfileMediaGallery!();
            ctx.setStatusCopy("Gallery opened. Items: {count}. Duplicates: {duplicates}.", {
              count: result.count,
              duplicates: result.duplicates
            });
          } catch (error) {
            ctx.options.onError("Could not open profile media gallery", error);
            ctx.setStatus("Couldn't open the media gallery.");
          }
        }
      )
    );
  }

  if (ctx.options.getBookmarkStatus && ctx.options.searchBookmarks && ctx.options.updateBookmark && ctx.options.removeBookmark) {
    const status = ctx.options.getBookmarkStatus();
    rows.push(
      ctx.dataRow(
        "Local bookmarks",
        ctx.localizedCopy("{saved} saved · {mirrored} from X · {due} due · {tags} tags · {folders} folders", {
          saved: status.total,
          mirrored: status.mirrored ?? 0,
          due: status.due,
          tags: status.tags.length,
          folders: status.folders.length
        })
      )
    );

    if (ctx.options.autoTagBookmarks && ctx.options.undoAutoTagBookmarks && status.total > 0) {
      const autotagRow = ctx.el("div", "av-row av-row-stack");
      autotagRow.dataset.avLabel = "Auto-tag bookmarks";
      const copy = ctx.el("span", "av-row-copy");
      copy.append(
        ctx.el("span", "av-row-label", ctx.t("Auto-tag bookmarks")),
        ctx.el(
          "span",
          "av-row-description",
          ctx.t("Assigns only tags from your list, one bookmark at a time, up to 25 per batch.")
        )
      );
      const tagsInput = document.createElement("input");
      tagsInput.type = "text";
      tagsInput.className = "av-text-input";
      tagsInput.placeholder = ctx.t("research, design, tools");
      tagsInput.setAttribute("aria-label", ctx.t("Allowed tags for auto-tagging"));
      const controls = ctx.el("div", "av-inline-controls");
      const modeSelect = document.createElement("select");
      modeSelect.className = "av-select";
      modeSelect.setAttribute("aria-label", ctx.t("Auto-tag mode"));
      const localOpt = document.createElement("option");
      localOpt.value = "on-device";
      localOpt.textContent = ctx.t("On this device");
      const byokOpt = document.createElement("option");
      byokOpt.value = "byok";
      byokOpt.textContent = ctx.t("Configured AI provider");
      modeSelect.append(localOpt, byokOpt);

      const runBtn = ctx.el("button", "av-button av-button-secondary", ctx.t("Auto-tag")) as HTMLButtonElement;
      runBtn.type = "button";
      const undoBtn = ctx.el("button", "av-button av-button-secondary", ctx.t("Undo auto-tag")) as HTMLButtonElement;
      undoBtn.type = "button";
      undoBtn.hidden = true;

      let lastUndoBatch: Array<{ id: string; addedTags: string[] }> = [];
      let activeAbort: AbortController | null = null;
      ctx.registerCleanup(() => {
        activeAbort?.abort();
        activeAbort = null;
      });

      runBtn.addEventListener("click", () => {
        if (activeAbort) {
          activeAbort.abort();
          activeAbort = null;
          return;
        }
        const raw = tagsInput.value.trim();
        if (!raw) {
          ctx.setStatus("Enter at least one tag before running auto-tag.");
          return;
        }
        const mode = modeSelect.value === "byok" ? "byok" : "on-device";
        const controller = new AbortController();
        activeAbort = controller;
        runBtn.textContent = ctx.t("Cancel auto-tag");
        ctx.setStatus("Auto-tagging bookmarks…");
        void ctx.options
          .autoTagBookmarks!(raw, mode, controller.signal)
          .then((res) => {
            lastUndoBatch = res.applied;
            undoBtn.hidden = lastUndoBatch.length === 0;
            if (res.stoppedReason === "refused") {
              ctx.setStatusCopy("Auto-tag stopped after a provider refusal. Tagged {count} bookmarks.", {
                count: res.applied.length
              });
              return;
            }
            if (res.stoppedReason === "rate-limited") {
              ctx.setStatusCopy("Auto-tag stopped after a rate limit. Tagged {count} bookmarks.", {
                count: res.applied.length
              });
              return;
            }
            if (res.stoppedReason === "budget") {
              ctx.setStatusCopy("Auto-tag stopped at your AI budget limit. Tagged {count} bookmarks.", {
                count: res.applied.length
              });
              return;
            }
            if (res.stoppedReason === "cancelled") {
              ctx.setStatusCopy("Auto-tag cancelled. Tagged {count} bookmarks.", { count: res.applied.length });
              return;
            }
            ctx.setStatusCopy("Auto-tagged {count} of {processed} bookmarks.", {
              count: res.applied.length,
              processed: res.processed
            });
          })
          .catch((error: unknown) => {
            if (error instanceof AutotagGateError) {
              ctx.setStatus("Auto-tag could not start. Check your tag list, browser support, or AI provider settings.");
              return;
            }
            ctx.options.onError("Bookmark auto-tag failed", error);
            ctx.setStatus("Bookmark auto-tag failed.");
          })
          .finally(() => {
            if (activeAbort === controller) activeAbort = null;
            runBtn.textContent = ctx.t("Auto-tag");
          });
      });

      undoBtn.addEventListener("click", () => {
        if (lastUndoBatch.length === 0) return;
        const snapshot = lastUndoBatch;
        undoBtn.disabled = true;
        void ctx.options
          .undoAutoTagBookmarks!(snapshot)
          .then((res) => {
            lastUndoBatch = [];
            undoBtn.hidden = true;
            ctx.setStatusCopy("Removed {tags} auto-added tags from {count} bookmarks.", {
              tags: res.tagsRemoved,
              count: res.reverted
            });
          })
          .catch((error: unknown) => {
            ctx.options.onError("Undo auto-tag failed", error);
            ctx.setStatus("Couldn't undo the last auto-tag batch.");
          })
          .finally(() => {
            undoBtn.disabled = false;
          });
      });

      controls.append(modeSelect, runBtn, undoBtn);
      autotagRow.append(copy, tagsInput, controls);
      rows.push(autotagRow);
    }
    if (status.trimmed && status.limit !== undefined) {
      rows.push(
        ctx.dataRow(
          "Older saved posts removed",
          ctx.localizedCopy(
            "{count} so far, most recently {when}. This library holds {limit} posts. Old posts from X go first, and any post with your note, tag, folder or reminder stays.",
            { count: status.trimmed.count, when: ctx.formatWhen(status.trimmed.at), limit: status.limit }
          )
        )
      );
    }

    const bookmarkRow = ctx.el("div", "av-row av-row-stack");
    bookmarkRow.dataset.avLabel = "Find local bookmarks";
    const bookmarkCopy = ctx.el("span", "av-row-copy");
    bookmarkCopy.append(
      ctx.el("span", "av-row-label", ctx.t("Find local bookmarks")),
      ctx.el(
        "span",
        "av-row-description",
        ctx.t("Search by text, handle, tag, folder or ID. Bookmarks from X show up here once you've scrolled past them.")
      )
    );
    const bookmarkInput = document.createElement("input");
    bookmarkInput.type = "search";
    bookmarkInput.className = "av-text-input";
    bookmarkInput.value = ctx.state.bookmarkQuery;
    bookmarkInput.placeholder = ctx.t("Search local bookmarks");
    bookmarkInput.setAttribute("aria-label", ctx.t("Find local bookmarks"));
    bookmarkInput.spellcheck = false;

    const reviewBar = ctx.el("div", "av-inline-controls");
    const reviewLabel = ctx.el("label", "av-inline-toggle");
    const reviewToggle = document.createElement("input");
    reviewToggle.type = "checkbox";
    reviewToggle.checked = ctx.state.bookmarkReviewHandleless;
    reviewToggle.setAttribute("aria-label", ctx.t("Only bookmarks with no handle"));
    reviewLabel.append(reviewToggle, ctx.el("span", "", ctx.t("Only bookmarks with no handle")));

    const unavailableLabel = ctx.el("label", "av-inline-toggle");
    const unavailableToggle = document.createElement("input");
    unavailableToggle.type = "checkbox";
    unavailableToggle.checked = ctx.state.bookmarkFilterUnavailable;
    unavailableToggle.setAttribute("aria-label", ctx.t("Only posts that are gone from X"));
    unavailableLabel.append(unavailableToggle, ctx.el("span", "", ctx.t("Only posts that are gone from X")));

    const { locale } = ctx.options.settings.i18n;
    const selectedReviewIds = new Set<string>();
    const removeSelected = ctx.el(
      "button",
      "av-button av-button-secondary",
      ctx.t("Remove selected")
    ) as HTMLButtonElement;
    removeSelected.type = "button";
    removeSelected.hidden = !ctx.state.bookmarkReviewHandleless;
    removeSelected.disabled = true;
    reviewBar.append(reviewLabel, unavailableLabel, removeSelected);

    const bookmarkResults = ctx.el("div", "av-search-results");
    bookmarkResults.setAttribute("aria-live", "polite");
    const bookmarkNote = ctx.el("div", "av-row-description av-search-note");

    const syncRemoveSelected = (): void => {
      removeSelected.hidden = !ctx.state.bookmarkReviewHandleless;
      removeSelected.disabled = selectedReviewIds.size === 0;
    };

    const renderBookmarks = (): void => {
      bookmarkResults.replaceChildren();
      bookmarkResults.removeAttribute("role");
      bookmarkNote.hidden = true;
      selectedReviewIds.clear();
      syncRemoveSelected();
      const rawMatches = ctx.options.searchBookmarks!(ctx.state.bookmarkQuery);
      const filteredMatches = rawMatches.filter((entry) => {
        if (ctx.state.bookmarkReviewHandleless && !isHandlelessMirroredBookmark(entry)) return false;
        if (ctx.state.bookmarkFilterUnavailable && !isUnavailableBookmark(entry)) return false;
        return true;
      });
      const matches = filteredMatches.slice(0, BOOKMARKS_SHOWN);
      if (filteredMatches.length > matches.length) {
        bookmarkNote.textContent = ctx.localizedCopy("Showing {count} of {total}. Search to find the rest.", {
          count: matches.length,
          total: filteredMatches.length
        });
        bookmarkNote.hidden = false;
      }
      const bookmarkTweetIds = new Set(matches.map((entry) => entry.tweetId).filter(Boolean));
      const capturedUnavailable =
        ctx.state.bookmarkFilterUnavailable && !ctx.state.bookmarkReviewHandleless
          ? (ctx.options.searchUnavailableCapturedPosts?.(ctx.state.bookmarkQuery) ?? [])
              .filter((record) => !record.tweetId || !bookmarkTweetIds.has(record.tweetId))
              .slice(0, BOOKMARKS_SHOWN - matches.length)
          : [];
      if (matches.length === 0 && capturedUnavailable.length === 0) {
        // An empty library and an unmatched search are different problems and need different
        // guidance: one tells you how to start, the other only that this query found nothing.
        const copy = ctx.state.bookmarkFilterUnavailable
          ? ctx.t("No saved posts have been seen as unavailable on X yet.")
          : ctx.state.bookmarkReviewHandleless
            ? ctx.t("No bookmarks are missing a handle.")
            : status.total === 0
              ? ctx.t("Nothing saved yet. Use Save locally on any post to keep a copy here.")
              : ctx.t("No local bookmarks match this search.");
        bookmarkResults.append(ctx.el("div", "av-row-description", copy));
        return;
      }
      bookmarkResults.setAttribute("role", "list");
      for (const entry of matches) {
        const item = ctx.el("div", "av-search-hit av-bookmark-hit");
        item.setAttribute("role", "listitem");
        const heading = postHeading(ctx, entry.handle, entry.capturedAt);
        if (ctx.state.bookmarkReviewHandleless) {
          const selectLabel = ctx.el("label", "av-inline-toggle");
          const selectBox = document.createElement("input");
          selectBox.type = "checkbox";
          selectBox.value = entry.id;
          selectBox.setAttribute("aria-label", labelled(ctx.t("Select bookmark"), heading, locale));
          selectBox.addEventListener("change", () => {
            if (selectBox.checked) selectedReviewIds.add(entry.id);
            else selectedReviewIds.delete(entry.id);
            syncRemoveSelected();
          });
          selectLabel.append(selectBox, ctx.el("span", "av-row-label", heading));
          item.append(selectLabel);
        } else {
          item.append(ctx.el("span", "av-row-label", heading));
        }
        const body = ctx.el(
          "span",
          "av-row-description",
          entry.text.slice(0, 180) || entry.url || ctx.t("(no text)")
        );
        if (isUnavailableBookmark(entry)) {
          const badge = ctx.el("span", "av-pill", ctx.t("Unavailable on X"));
          badge.dataset.avUnavailable = "true";
          item.append(badge);
        }
        if (entry.shortened) {
          const badge = ctx.el("span", "av-pill", ctx.t("Only the opening saved"));
          badge.dataset.avShortened = "true";
          item.append(badge);
        }
        item.append(body);

        const kept = ctx.el("div", "av-bookmark-kept");
        const keep = (name: string, value: string | null): void => {
          if (value) kept.append(ctx.el("span", "av-row-description", labelled(name, value, locale)));
        };
        keep(ctx.t("Tags"), entry.tags.join(", "));
        // A folder from X names its account, since every account on this profile shares the library.
        keep(ctx.t("Folder"), bookmarkFolderLabel(entry));
        keep(ctx.t("Reminder"), entry.remindAt && ctx.formatWhen(entry.remindAt));
        keep(ctx.t("Notes"), entry.notes);
        if (kept.childElementCount > 0) item.append(kept);

        const editor = ctx.el("div", "av-bookmark-editor");
        editor.id = `av-bookmark-${entry.id}`;
        editor.setAttribute("role", "group");
        editor.setAttribute("aria-label", heading);
        const tags = ctx.bookmarkField(ctx.t("Tags, comma-separated"), entry.tags.join(", "));
        const folder = ctx.bookmarkField(ctx.t("Folder"), entry.folder ?? "");
        const reminder = ctx.bookmarkField(ctx.t("Reminder"), ctx.toDatetimeLocal(entry.remindAt));
        reminder.type = "datetime-local";
        reminder.parentElement!.classList.add("av-bookmark-reminder");
        const notes = document.createElement("textarea");
        notes.className = "av-textarea av-bookmark-notes";
        notes.rows = 2;
        notes.value = entry.notes;
        const notesLabel = ctx.el("label", "av-bookmark-caption av-bookmark-wide", ctx.t("Notes"));
        notesLabel.append(notes);

        const edit = ctx.el("button", "av-button av-button-secondary", ctx.t("Edit")) as HTMLButtonElement;
        edit.type = "button";
        edit.setAttribute("aria-controls", editor.id);
        const showEditor = (open: boolean): void => {
          editor.hidden = !open;
          edit.setAttribute("aria-expanded", String(open));
          if (open) ctx.state.bookmarksOpen.add(entry.id);
          else ctx.state.bookmarksOpen.delete(entry.id);
        };
        showEditor(ctx.state.bookmarksOpen.has(entry.id));
        edit.addEventListener("click", () => showEditor(!ctx.state.bookmarksOpen.has(entry.id)));

        const controls = ctx.el("div", "av-inline-controls");
        const saveButton = ctx.el("button", "av-button av-button-secondary", ctx.t("Save")) as HTMLButtonElement;
        saveButton.type = "button";
        saveButton.addEventListener("click", () => {
          saveButton.disabled = true;
          saveButton.setAttribute("aria-busy", "true");
          void ctx.options
            .updateBookmark!(entry.id, {
              tags: ctx.splitBookmarkTags(tags.value),
              folder: folder.value.trim() || null,
              remindAt: ctx.fromDatetimeLocal(reminder.value),
              notes: notes.value
            })
            .then((updated) => {
              ctx.state.bookmarksOpen.delete(entry.id);
              // Another tab may have removed it while this editor was open.
              ctx.setStatus(updated ? "Bookmark updated." : "Bookmark was already removed.");
              ctx.render();
            })
            .catch((error: unknown) => {
              ctx.options.onError("Bookmark update failed", error);
              ctx.setStatus("Couldn't update bookmark.");
              saveButton.disabled = false;
              saveButton.removeAttribute("aria-busy");
            });
        });
        const remove = ctx.el("button", "av-button av-button-secondary", ctx.t("Remove")) as HTMLButtonElement;
        remove.type = "button";
        remove.addEventListener("click", () => {
          remove.disabled = true;
          remove.setAttribute("aria-busy", "true");
          void ctx.options
            .removeBookmark!(entry.id)
            .then((removed) => {
              ctx.setStatus(removed ? "Bookmark removed." : "Bookmark was already removed.");
              ctx.render();
            })
            .catch((error: unknown) => {
              ctx.options.onError("Bookmark removal failed", error);
              ctx.setStatus("Couldn't remove bookmark.");
              remove.disabled = false;
              remove.removeAttribute("aria-busy");
            });
        });
        const link = postLink(ctx, entry, heading);
        controls.append(...(link ? [link] : []), edit, remove);
        editor.append(tags.parentElement!, folder.parentElement!, reminder.parentElement!, notesLabel, saveButton);
        item.append(controls, editor);
        bookmarkResults.append(item);
      }
      for (const record of capturedUnavailable) {
        const item = ctx.el("div", "av-search-hit av-bookmark-hit av-captured-unavailable-hit");
        item.setAttribute("role", "listitem");
        const head = ctx.el(
          "span",
          "av-row-label",
          postHeading(ctx, record.handle, record.createdAt ?? record.capturedAt)
        );
        const badge = ctx.el("span", "av-pill", ctx.t("Unavailable on X"));
        badge.dataset.avUnavailable = "true";
        const sourceNote = ctx.el("span", "av-row-description", ctx.t("Captured in library"));
        const body = ctx.el(
          "span",
          "av-row-description",
          record.text.slice(0, 180) || record.permalink || ctx.t("(no text)")
        );
        item.append(head, badge, sourceNote, body);
        bookmarkResults.append(item);
      }
    };

    bookmarkInput.addEventListener("input", () => {
      ctx.state.bookmarkQuery = bookmarkInput.value;
      renderBookmarks();
    });
    reviewToggle.addEventListener("change", () => {
      ctx.state.bookmarkReviewHandleless = reviewToggle.checked;
      renderBookmarks();
    });
    unavailableToggle.addEventListener("change", () => {
      ctx.state.bookmarkFilterUnavailable = unavailableToggle.checked;
      renderBookmarks();
    });
    removeSelected.addEventListener("click", () => {
      const ids = [...selectedReviewIds];
      if (ids.length === 0) return;
      removeSelected.disabled = true;
      const run = ctx.options.removeBookmarks
        ? ctx.options.removeBookmarks(ids)
        : Promise.all(ids.map((id) => ctx.options.removeBookmark!(id))).then(
            (outcomes) => outcomes.filter(Boolean).length
          );
      void run
        .then((removedCount) => {
          ctx.setStatusCopy("Removed {count} selected bookmarks.", { count: removedCount });
          ctx.render();
        })
        .catch((error: unknown) => {
          ctx.options.onError("Bookmark batch removal failed", error);
          ctx.setStatus("Couldn't remove selected bookmarks.");
          syncRemoveSelected();
        });
    });
    renderBookmarks();
    bookmarkRow.classList.add("av-bookmark-search");
    bookmarkRow.append(bookmarkCopy, bookmarkInput, reviewBar, bookmarkResults, bookmarkNote);
    rows.push(bookmarkRow);

    if (ctx.options.exportBookmarks) {
      rows.push(
        ctx.actionRow(
          "Export local bookmarks",
          "Downloads every saved post as JSON and CSV. X's own bookmarks are included once you've scrolled past them.",
          async () => {
            try {
              const result = await ctx.options.exportBookmarks!();
              ctx.setStatusCopy("Bookmarks exported: {records} records in {files} files.", {
                records: result.records,
                files: result.files
              });
            } catch (error) {
              ctx.options.onError("Bookmark export failed", error);
              ctx.setStatus("Couldn't export bookmarks.");
            }
          }
        )
      );
    }

    if (ctx.options.exportBookmarksForManagers) {
      rows.push(
        ctx.actionRow(
          "Export for bookmark managers",
          "A bookmark file for Karakeep, Linkwarden, linkding or any browser, plus a CSV for Raindrop.io.",
          async () => {
            try {
              const result = await ctx.options.exportBookmarksForManagers!();
              ctx.setStatusCopy("Bookmarks exported: {records} records in {files} files.", {
                records: result.records,
                files: result.files
              });
            } catch (error) {
              ctx.options.onError("Bookmark manager export failed", error);
              ctx.setStatus("Couldn't export bookmarks.");
            }
          }
        )
      );
    }

    if (ctx.options.clearBookmarks) {
      rows.push(
        ctx.restWhenEmpty(
          ctx.confirmActionRow("Clear local bookmarks", "Deletes every saved post in this profile.", async () => {
            try {
              await ctx.options.clearBookmarks!();
              ctx.setStatus("Bookmarks cleared.");
              ctx.render();
            } catch (error) {
              ctx.options.onError("Could not clear bookmarks", error);
              ctx.setStatus("Couldn't clear bookmarks.");
            }
          }),
          status.total === 0
        )
      );
    }
  }

  rows.push(
    ctx.toggleRow(
      "Show saved library count on profiles",
      "Shows a From your library button on profile pages when this browser already holds posts or bookmarks by that account. Reads local storage only.",
      ctx.options.settings.links.profileLibraryIndicator,
      async (checked) => {
        ctx.options.settings.links.profileLibraryIndicator = checked;
        await ctx.save(checked ? "Profile library indicator on." : "Profile library indicator off.");
      }
    )
  );

  rows.push(
    ctx.toggleRow(
      "Show the AI button on posts",
      "Adds a button with Translate, Summarize, Explain and Fact-check. Where your browser has its own translator, Translate works right on your device. Without an AI provider, everything else copies a prompt for you to paste, and nothing is sent.",
      ctx.options.settings.ai.commandMenu,
      async (checked) => {
        ctx.options.settings.ai.commandMenu = checked;
        await ctx.save(checked ? "AI button on." : "AI button off.");
      }
    )
  );

  rows.push(
    ctx.toggleRow(
      "Unshorten t.co links",
      "Shows where a link really goes instead of X's t.co address.",
      ctx.options.settings.links.expandTco,
      async (checked) => {
        ctx.options.settings.links.expandTco = checked;
        await ctx.save(checked ? "Unshorten on." : "Unshorten off.");
      }
    )
  );

  rows.push(
    ctx.toggleRow(
      "Clean tracking from links",
      "Removes tracking tags such as utm_* and fbclid from links, so what you copy is the plain address.",
      ctx.options.settings.links.cleanShareButtons,
      async (checked) => {
        ctx.options.settings.links.cleanShareButtons = checked;
        await ctx.save(checked ? "Link cleaning on." : "Link cleaning off.");
      }
    )
  );

  rows.push(
    ctx.selectRow(
      "Copy post links as",
      ctx.options.settings.links.copyLinkHost,
      [
        ["", "X (x.com)"],
        ["fxtwitter.com", "fxtwitter.com"],
        ["vxtwitter.com", "vxtwitter.com"],
        ["fixupx.com", "fixupx.com"],
        ["xcancel.com", "xcancel.com"]
      ],
      async (value) => {
        ctx.options.settings.links.copyLinkHost = isCopyLinkHost(value)
          ? value
          : DEFAULT_SETTINGS.links.copyLinkHost;
        await ctx.save(
          ctx.options.settings.links.copyLinkHost === ""
            ? "Copy link control off."
            : "Copy link control on."
        );
      },
      "Adds a Copy link button that uses the site you pick. Only what you copy changes. Choose X to remove the button.",
      false
    )
  );

  if (ctx.options.getUserColors && ctx.options.setUserColor) {
    const colors = ctx.options.getUserColors();
    const validColors = new Set(["", "amber", "rose", "violet", "sky", "green", "slate"]);
    const serializedColors = Object.entries(colors)
      .map(([handle, color]) => `${handle}: ${color}`)
      .sort();
    const colorRow = ctx.textareaRow(
      "Account colors",
      "One per line, as handle: color. Colors are amber, rose, violet, sky, green or slate. Delete a line to remove its tag.",
      serializedColors,
      async (lines) => {
        const before = { ...colors };
        const restore = async (): Promise<void> => {
          const current = ctx.options.getUserColors?.() ?? {};
          for (const handle of Object.keys(current)) {
            if (!(handle in before)) await ctx.options.setUserColor!(handle, "");
          }
          for (const [handle, color] of Object.entries(before)) {
            await ctx.options.setUserColor!(handle, color);
          }
        };
        const seen = new Set<string>();
        try {
          for (const line of lines) {
            const match = COLOR_LINE_RE.exec(line.trim());
            if (!match) continue;
            const [, handle, color] = match;
            if (!handle) continue;
            const normalizedColor = (color ?? "").toLowerCase();
            if (!validColors.has(normalizedColor)) continue;
            seen.add(handle.toLowerCase());
            await ctx.options.setUserColor!(handle, normalizedColor);
          }
          // A handle dropped from the textarea loses its tag.
          for (const handle of Object.keys(colors)) {
            if (!seen.has(handle)) {
              await ctx.options.setUserColor!(handle, "");
            }
          }
        } catch (error) {
          await restore();
          throw error;
        }
        await ctx.save("Account colors saved.");
        return restore;
      }
    );
    requireReadableLines(ctx, colorRow, (text, line) => {
      const match = COLOR_LINE_RE.exec(text);
      if (!match) return ctx.localizedCopy("Line {line} needs a handle, a colon and a color.", { line });
      return validColors.has((match[2] ?? "").toLowerCase())
        ? null
        : ctx.localizedCopy("Line {line} has a color that isn't on the list.", { line });
    });
    rows.push(colorRow);
  }

  if (ctx.options.getUserNotes && ctx.options.setUserNote) {
    const notes = ctx.options.getUserNotes();
    const serialized = Object.entries(notes)
      .map(([handle, note]) => `${handle}: ${note}`)
      .sort();
    const noteRow = ctx.textareaRow(
      "Account notes",
      "One per line, as handle: note. Delete a line to remove its note.",
      serialized,
      async (lines) => {
        const before = { ...notes };
        const restore = async (): Promise<void> => {
          const current = ctx.options.getUserNotes?.() ?? {};
          for (const handle of Object.keys(current)) {
            if (!(handle in before)) await ctx.options.setUserNote!(handle, "");
          }
          for (const [handle, note] of Object.entries(before)) {
            await ctx.options.setUserNote!(handle, note);
          }
        };
        const seen = new Set<string>();
        try {
          for (const line of lines) {
            const match = NOTE_LINE_RE.exec(line);
            if (!match) continue;
            const [, handle, note] = match;
            if (handle) {
              seen.add(handle.toLowerCase());
              await ctx.options.setUserNote!(handle, note ?? "");
            }
          }
          // Remove notes the user wiped from the textarea.
          for (const handle of Object.keys(notes)) {
            if (!seen.has(handle)) {
              await ctx.options.setUserNote!(handle, "");
            }
          }
        } catch (error) {
          await restore();
          throw error;
        }
        await ctx.saveCopy(
          seen.size === 1 ? "{count} account note saved." : "{count} account notes saved.",
          { count: seen.size }
        );
        return restore;
      }
    );
    requireReadableLines(ctx, noteRow, (text, line) =>
      NOTE_LINE_RE.test(text) ? null : ctx.localizedCopy("Line {line} needs a handle, a colon and a note.", { line })
    );
    rows.push(noteRow);
  }

  if (ctx.options.clearUserNotes) {
    rows.push(
      ctx.restWhenEmpty(
        ctx.confirmActionRow("Clear all account notes", "Deletes every account note.", async () => {
          try {
            await ctx.options.clearUserNotes!();
            await ctx.save("Account notes cleared.");
          } catch (error) {
            ctx.options.onError("Could not clear account notes", error);
            ctx.setStatus("Couldn't clear notes.");
          }
        }),
        ctx.options.getUserNotes !== undefined && Object.keys(ctx.options.getUserNotes()).length === 0
      )
    );
  }

  if (ctx.options.getMutedAccountLists) {
    rows.push(mutedAccountsRow(ctx));
  }

  rows.push(
    ctx.checkLines(
      ctx.textareaRow(
        "Composer snippets",
        "One per line. Insert them from the Snippets button in the composer.",
        ctx.options.settings.composer.snippets,
        async (lines) => {
          ctx.options.settings.composer.snippets = lines
            .map((line) => line.trim())
            .filter((line) => line.length > 0)
            .slice(0, FILTER_LIST_LIMITS.snippets.maxItems);
          const snippetCount = ctx.options.settings.composer.snippets.length;
          await ctx.saveCopy(
            snippetCount === 1 ? "{count} snippet saved." : "{count} snippets saved.",
            { count: snippetCount }
          );
        }
      ),
      (lines) => lineLimits(ctx, lines, FILTER_LIST_LIMITS.snippets)
    )
  );

  rows.push(...maintenanceRows);
  return rows;
}

/**
 * X has no export for the accounts you mute, so this lists what Aviary kept from X's own list, one
 * line per signed-in account. Nothing here mutes anyone on X, which is why there's no import.
 */
function mutedAccountsRow(ctx: PanelContext): HTMLElement {
  const row = ctx.el("div", "av-row av-row-stack av-muted-accounts");
  row.dataset.avLabel = "Muted accounts";
  const copy = ctx.el("span", "av-row-copy");
  copy.append(
    ctx.el("span", "av-row-label", ctx.t("Muted accounts")),
    ctx.el(
      "span",
      "av-row-description",
      ctx.t(
        "X can't export the accounts you mute. Open X's Settings, then Privacy and safety, Mute and block, Muted accounts, and scroll to the end. Aviary keeps a copy for each account you sign in with."
      )
    )
  );
  row.append(copy);

  // With nothing kept yet, the directions above are the whole row.
  const lists = ctx.options.getMutedAccountLists?.() ?? [];
  const locale = ctx.options.settings.i18n.locale;
  for (const list of lists) {
    const account = `@${list.handle}`;
    const line = ctx.el("div", "av-row-head");
    line.append(
      ctx.el(
        "span",
        "av-row-description",
        ctx.localizedCopy(
          list.count === 1
            ? "{account} · 1 muted account · last captured {when}"
            : "{account} · {count} muted accounts · last captured {when}",
          { account, count: list.count, when: ctx.formatWhen(list.capturedAt) }
        )
      )
    );
    const controls = ctx.el("div", "av-inline-controls");
    const download = ctx.button("Download CSV", "av-button av-button-secondary");
    download.type = "button";
    download.setAttribute("aria-label", labelled(ctx.t("Download CSV"), account, locale));
    download.disabled = !ctx.options.exportMutedAccounts;
    download.addEventListener("click", () => {
      download.disabled = true;
      void ctx.options.exportMutedAccounts!(list.handle)
        .then((result) => {
          if (!result) {
            ctx.setStatus("Nothing is kept for that account any more.");
            ctx.render();
            return;
          }
          ctx.setStatusCopy(
            result.records === 1 ? "Exported 1 muted account to {filename}." : "Exported {records} muted accounts to {filename}.",
            { records: result.records, filename: result.filename }
          );
          // The export read the list fresh, and another tab may have added to it.
          if (result.records !== list.count) ctx.render();
        })
        .catch((error: unknown) => {
          ctx.options.onError("Muted accounts export failed", error);
          ctx.setStatus("Couldn't export the muted accounts.");
        })
        .finally(() => {
          download.disabled = false;
        });
    });
    const clear = ctx.button("Clear", "av-button av-button-secondary");
    clear.type = "button";
    clear.setAttribute("aria-label", labelled(ctx.t("Clear"), account, locale));
    clear.disabled = !ctx.options.clearMutedAccounts;
    clear.addEventListener("click", () => {
      clear.disabled = true;
      void ctx.options.clearMutedAccounts!(list.handle)
        .then(() => {
          ctx.setStatusCopy("Cleared the muted accounts kept for {account}.", { account });
          ctx.render();
        })
        .catch((error: unknown) => {
          ctx.options.onError("Could not clear muted accounts", error);
          ctx.setStatus("Couldn't clear the muted accounts.");
          clear.disabled = false;
        });
    });
    controls.append(download, clear);
    line.append(controls);
    row.append(line);
  }
  return row;
}

const COLOR_LINE_RE = /^@?([A-Za-z0-9_]{1,15})\s*[:\-]\s*(\w*)$/;
const NOTE_LINE_RE = /^@?([A-Za-z0-9_]{1,15})\s*[:\-]\s*(.*)$/;

/**
 * Holds the save while a line can't be read. These lists are saved whole and a missing handle
 * means "remove it", so skipping a line with a typo would delete the note it used to hold.
 */
function requireReadableLines(
  ctx: PanelContext,
  row: HTMLElement,
  problemWith: (text: string, line: number) => string | null
): void {
  const textarea = row.querySelector("textarea");
  if (!textarea) return;
  textarea.addEventListener("input", () => {
    let problem: string | null = null;
    for (const [index, line] of textarea.value.split(/\r?\n/).entries()) {
      if (line.trim().length > 0) problem = problemWith(line.trim(), index + 1);
      if (problem) break;
    }
    textarea.setCustomValidity(problem ?? "");
    ctx.syncFieldValidity(textarea);
  });
}

function libraryStorageRows(ctx: PanelContext): HTMLElement[] {
  const breakdown = ctx.libraryStorage();
  if (breakdown === undefined) {
    return [ctx.readonlyRow("Library storage", "Measuring…")];
  }
  if (breakdown === null) {
    return [
      ctx.readonlyRow(
        "Library storage",
        "This browser doesn't say how much space Aviary uses."
      )
    ];
  }

  // One template per sentence, interpolated. Concatenating translated fragments in English word
  // order produced something ungrammatical in every locale that does not share it, and the
  // singular/plural pick was an English two-form rule applied to eight languages.
  const rows: HTMLElement[] = [
    ctx.dataRow(
      "Library storage",
      ctx.formatCopy(ctx.t("{bytes} across {count} collections"), {
        bytes: ctx.formatBytes(breakdown.totalBytes),
        count: breakdown.collections.length
      })
    )
  ];

  if (breakdown.collections.length > 0) {
    rows.push(
      ctx.dataRow(
        "Largest collections",
        namedCollections(ctx, breakdown.collections)
          .map(([name, bytes]) => labelled(name, ctx.formatBytes(bytes), ctx.options.settings.i18n.locale))
          .join(" · ")
      )
    );
  }

  rows.push(
    breakdown.usageDetails
      ? ctx.dataRow(
          "Browser storage report",
          Object.entries(breakdown.usageDetails)
            .map(([name, bytes]) =>
              labelled(storageTypeName(ctx, name), ctx.formatBytes(bytes), ctx.options.settings.i18n.locale)
            )
            .join(" · ")
        )
      : ctx.readonlyRow(
          "Browser storage report",
          "This browser doesn't split its storage by type, so you see Aviary's own count."
        )
  );
  return rows;
}

/** Chromium names its storage types after the APIs behind them. */
/** What a stored collection holds, or null for Aviary's own small records. */
function collectionName(ctx: PanelContext, key: string): string | null {
  switch (key.split(".")[1]) {
    case "library":
      return key.startsWith("aviary.library.bookmarks.") ? ctx.t("Saved posts") : null;
    case "export":
      return ctx.t("Captured posts");
    case "archive":
      return ctx.t("X archive");
    case "media":
      return key.startsWith("aviary.media.history.") ? ctx.t("Download history") : null;
    case "catchUp":
      return ctx.t("Catch up");
    case "hiddenPosts":
      return ctx.t("Hidden posts");
    case "seenPosts":
      return ctx.t("Seen posts");
    case "semanticIndex":
      return ctx.t("Semantic search");
    case "snapshots":
      return ctx.t("Follower snapshots");
    case "userNotes":
      return ctx.t("Notes");
    case "mutedAccounts":
      return ctx.t("Muted accounts");
    default:
      return null;
  }
}

/** Collections by the names the panel uses, largest first, with everything unnamed in one entry. */
function namedCollections(
  ctx: PanelContext,
  collections: readonly { key: string; bytes: number }[]
): [string, number][] {
  const named = new Map<string, number>();
  let other = 0;
  for (const { key, bytes } of collections) {
    const name = collectionName(ctx, key);
    if (name) named.set(name, (named.get(name) ?? 0) + bytes);
    else other += bytes;
  }
  const rows = [...named].sort((left, right) => right[1] - left[1]);
  return other > 0 ? [...rows, [ctx.t("Everything else"), other]] : rows;
}

function storageTypeName(ctx: PanelContext, name: string): string {
  switch (name) {
    case "indexedDB":
      return ctx.t("Database");
    case "caches":
      return ctx.t("Cached files");
    case "serviceWorkerRegistrations":
      return ctx.t("Background script");
    case "fileSystem":
      return ctx.t("Files");
    default:
      return name;
  }
}

/** The soft cap and the two capture-size controls, which change the next capture and nothing else. */
function libraryCaptureSizeRows(ctx: PanelContext): HTMLElement[] {
  const settings = ctx.options.settings.export;
  const megabytes = Math.round(settings.storageCapBytes / 1_000_000);
  return [
    ctx.integerInputRow(
      "Storage cap warning",
      "Warns you before saved data passes this many megabytes. 0 turns it off. Aviary never deletes anything on its own.",
      megabytes,
      async (value) => {
        settings.storageCapBytes = value <= 0 ? 0 : value * 1_000_000;
        await ctx.save(value <= 0 ? "Storage cap warning off." : "Storage cap warning saved.");
      },
      { min: 0, max: 1_000_000 }
    ),
    ctx.selectRow(
      "Downscale captured images",
      String(settings.captureImageScale),
      [
        ["1", "Keep the original"],
        ["0.75", "Three quarters"],
        ["0.5", "Half"],
        ["0.25", "Quarter"]
      ],
      async (value) => {
        settings.captureImageScale = Number(value);
        await ctx.save(
          settings.captureImageScale === 1
            ? "Captured images keep their original size."
            : "Captured images will be downscaled."
        );
      },
      "Applies from now on. What's already saved doesn't change, and smaller copies are marked as reduced."
    ),
    ctx.toggleRow(
      "Video poster frames only",
      "Saves a video's still picture instead of the video. The record says the video was left out.",
      settings.capturePosterFramesOnly,
      async (checked) => {
        settings.capturePosterFramesOnly = checked;
        await ctx.save(checked ? "Videos will be captured as poster frames." : "Videos will be captured in full.");
      }
    )
  ];
}
