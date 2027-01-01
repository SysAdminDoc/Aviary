import type { AviarySettings } from "../../../platform/settings.ts";
import { JOB_SOURCES, jobErrorNote, jobStatusName } from "../job-names.ts";
import type { PanelContext } from "../panel-context.ts";

/** File format names read the same in every language, except where one is a plain word. */
const EXPORT_FORMATS: ReadonlyArray<readonly [AviarySettings["export"]["formats"][number], string]> = [
  ["json", "JSON"],
  ["csv", "CSV"],
  ["html", "HTML"],
  ["markdown", "Markdown"],
  ["xlsx", "Excel"]
];

export function buildExportRows(ctx: PanelContext): HTMLElement[] {
  const rows: HTMLElement[] = [];
  rows.push(
    ctx.toggleRow(
      "Capture visible posts",
      "Collects posts as you scroll, ready for your next export.",
      ctx.options.settings.export.enabled,
      async (checked) => {
        ctx.options.settings.export.enabled = checked;
        await ctx.save(checked ? "Export capture on." : "Export capture off.");
      }
    )
  );
  if (ctx.options.runExport) {
    rows.push(
      ctx.actionRow("Export visible posts", "Downloads the posts on this page as a ZIP.", async () => {
        ctx.setStatus("Collecting visible posts…");
        try {
          const result = await ctx.options.runExport!();
          ctx.render();
          const files = result.files ?? 1;
          if (result.records === 0) {
            ctx.setStatus("No posts found on this view. Scroll the timeline to load some, then export again.");
          } else if (files > 1) {
            ctx.setStatusCopy("Exported {records} records across {files} ZIPs → {filename}.", {
              records: result.records,
              files,
              filename: result.filename
            });
          } else if (result.records === 1) {
            ctx.setStatusCopy("Exported {records} record → {filename}.", {
              records: result.records,
              filename: result.filename
            });
          } else {
            ctx.setStatusCopy("Exported {records} records → {filename}.", {
              records: result.records,
              filename: result.filename
            });
          }
        } catch (error) {
          ctx.options.onError("Export failed", error);
          ctx.setStatus("Export failed. See diagnostics.");
        }
      })
    );
  }

  if (ctx.options.exportStandaloneHtml) {
    rows.push(
      ctx.actionRow(
        "Export standalone HTML snapshot",
        "One HTML file with its pictures inside, readable offline. It follows the audience settings on this page.",
        async () => {
          ctx.setStatus("Building standalone HTML snapshot…");
          try {
            const result = await ctx.options.exportStandaloneHtml!();
            ctx.render();
            if (result.records === 0) {
              ctx.setStatus("No posts found on this view. Scroll the timeline to load some, then export again.");
            } else if (result.includedRecords === 0) {
              ctx.setStatus("All visible posts were excluded by your share-export audience settings.");
            } else {
              ctx.setStatusCopy("Snapshot downloaded: {filename} ({records} posts, {inlined} media inlined).", {
                filename: result.filename,
                records: result.includedRecords,
                inlined: result.inlinedMedia
              });
            }
          } catch (error) {
            ctx.options.onError("Standalone HTML snapshot failed", error);
            ctx.setStatus("Standalone HTML snapshot failed. See diagnostics.");
          }
        }
      )
    );
  }

  if (ctx.options.rebuildThreads) {
    rows.push(
      ctx.actionRow(
        "Rebuild captured threads",
        "Puts captured replies back in conversation order and shows where a post is missing.",
        async () => {
          try {
            const result = await ctx.options.rebuildThreads!();
            ctx.render();
            if (result.records === 0) {
              ctx.setStatus("No captured posts have thread metadata yet.");
            } else {
              ctx.setStatus("Captured thread reader exported.");
            }
          } catch (error) {
            ctx.options.onError("Thread rebuild failed", error);
            ctx.setStatus("Thread rebuild failed. See diagnostics.");
          }
        }
      )
    );
  }

  if (ctx.options.exportToTarget) {
    const targets: Array<{ id: "clipboard-markdown" | "obsidian" | "notion" | "raw-json"; label: string; description: string }> = [
      { id: "clipboard-markdown", label: "Copy as Markdown", description: "Puts the posts on your clipboard as plain Markdown." },
      { id: "obsidian", label: "Save Obsidian Markdown", description: "A ZIP with one note per post, with properties and tags. Unzip it into your vault." },
      { id: "notion", label: "Save Notion Markdown", description: "Markdown with headings that Notion imports cleanly." },
      { id: "raw-json", label: "Save records JSON", description: "Every captured field in one JSON file, without a ZIP." }
    ];
    for (const target of targets) {
      rows.push(
        ctx.actionRow(target.label, target.description, async () => {
          try {
            const result = await ctx.options.exportToTarget!(target.id);
            if (result.copied) {
              ctx.setStatusCopy("Copied {records} records to clipboard.", { records: result.records });
            } else {
              ctx.setStatusCopy("Exported {records} records to {target}.", {
                records: result.records,
                target: ctx.t(target.label)
              });
            }
          } catch (error) {
            ctx.options.onError("External export failed", error);
            ctx.setStatus("External export failed.");
          }
        })
      );
    }
    rows.push(
      ctx.actionRow(
        "Save new posts for Obsidian",
        "Only the posts your earlier Obsidian exports didn't have. Notes keep their file names, so it unzips straight into your vault.",
        async () => {
          try {
            const result = await ctx.options.exportToTarget!("obsidian", { onlyNew: true });
            if (result.records === 0) {
              ctx.setStatus("Nothing new since the last Obsidian export.");
            } else if (result.tracked === false) {
              ctx.setStatusCopy(
                "Saved {records} posts for Obsidian. This browser doesn't say when a save finishes, so the next export holds them again.",
                { records: result.records }
              );
            } else {
              ctx.setStatusCopy("Saved {records} new posts for Obsidian.", { records: result.records });
            }
          } catch (error) {
            ctx.options.onError("External export failed", error);
            ctx.setStatus("External export failed.");
          }
        }
      )
    );
  }

  if (ctx.options.forgetObsidianExports) {
    rows.push(
      ctx.actionRow(
        "Start Obsidian exports over",
        "Forgets which posts Obsidian already has, so the next export holds every post.",
        async () => {
          await ctx.options.forgetObsidianExports!();
          ctx.setStatus("The next Obsidian export will hold every post.");
        },
        "Couldn't clear the Obsidian record. Try again."
      )
    );
  }

  rows.push(
    ctx.chipRow(
      "Export formats",
      "Each format you pick becomes its own file in the ZIP.",
      EXPORT_FORMATS,
      ctx.options.settings.export.formats,
      async (next) => {
        ctx.options.settings.export.formats = next;
        await ctx.save("Export formats saved.");
      },
      ctx.t("Keep at least one format.")
    )
  );
  rows.push(
    ctx.toggleRow(
      "Keep X's raw responses",
      "Keeps exactly what X sent, so posts can be read again later. Sign-in tokens are removed first.",
      ctx.options.settings.export.preserveRawPayloads,
      async (checked) => {
        ctx.options.settings.export.preserveRawPayloads = checked;
        await ctx.save("Raw response setting saved.");
      }
    )
  );
  rows.push(
    ctx.toggleRow(
      "Include media files",
      "Downloads photos and videos into the export. Anything that fails keeps its link so you can try again.",
      ctx.options.settings.export.captureMediaBytes,
      async (checked) => {
        ctx.options.settings.export.captureMediaBytes = checked;
        await ctx.save(checked ? "Media files are included." : "Media files are left out.");
      }
    )
  );
  rows.push(
    ctx.toggleRow(
      "Auto-discover query IDs",
      "Reads X's current query IDs from its own scripts and remembers them on this device.",
      ctx.options.settings.export.autoDiscoverQueryIds,
      async (checked) => {
        ctx.options.settings.export.autoDiscoverQueryIds = checked;
        await ctx.save("Query discovery preference saved.");
      }
    )
  );
  rows.push(
    ctx.toggleRow(
      "Include protected posts in share exports",
      "Protected posts stay out of HTML, Markdown, web archives and the offline viewer unless you turn this on. JSON and CSV include them, marked as protected.",
      ctx.options.settings.export.includeProtected,
      async (checked) => {
        ctx.options.settings.export.includeProtected = checked;
        await ctx.save(checked ? "Protected post sharing enabled." : "Protected posts excluded from share exports.");
      }
    )
  );
  rows.push(
    ctx.toggleRow(
      "Include unknown-audience posts in share exports",
      "Some posts were saved without a record of who could see them. They stay out of the same files unless you turn this on. JSON and CSV include them.",
      ctx.options.settings.export.includeUnknown,
      async (checked) => {
        ctx.options.settings.export.includeUnknown = checked;
        await ctx.save(checked ? "Unknown-audience sharing enabled." : "Unknown-audience posts excluded from share exports.");
      }
    )
  );
  rows.push(
    ctx.textInputRow(
      "Folder name",
      "The folder inside the ZIP, and the start of each file name.",
      ctx.options.settings.media.lastSaveFolder,
      async (value) => {
        ctx.options.settings.media.lastSaveFolder = value;
        await ctx.save("Folder name saved.");
      }
    )
  );

  if (ctx.options.downloadWarc || ctx.options.downloadWacz) {
    rows.push(preservationArchiveRow(ctx));
  }
  if (ctx.options.downloadSignedWacz || ctx.options.exportWaczSigningKey) {
    rows.push(waczSigningRow(ctx));
  }

  const status = ctx.options.getExportStatus?.();
  if (status) {
    // With no jobs these two would be a line of zeros above the row that says how to make one.
    if (status.jobCount > 0) {
      rows.push(
        ctx.dataRow(
          "Export status",
          ctx.localizedCopy("{jobs} exports kept · {queries} query IDs saved", {
            jobs: status.jobCount,
            queries: status.knownQueries
          })
        )
      );
    }
    if (status.audience && status.jobCount > 0) {
      rows.push(
        ctx.dataRow(
          "Audience coverage",
          ctx.localizedCopy("{public} public · {protected} protected · {unknown} unknown · {excluded} excluded from share exports", {
            public: status.audience.public,
            protected: status.audience.protected,
            unknown: status.audience.unknown,
            excluded: status.audience.excludedProtected + status.audience.excludedUnknown
          })
        )
      );
    }
    const captures = status.captures;
    if (captures && captures.checked > 0) {
      const { checked, noText, noDate, shortened } = captures;
      rows.push(
        ctx.dataRow(
          "Latest captures",
          noText + noDate + shortened === 0
            ? ctx.localizedCopy("{count} posts checked · all complete", { count: checked })
            : ctx.localizedCopy("{count} posts checked · {text} without text · {date} without a date · {cut} cut off", {
              count: checked,
              text: noText,
              date: noDate,
              cut: shortened
            })
        )
      );
    }
    if (status.jobCount === 0) {
      rows.push(
        ctx.emptyRow(
          "No export jobs yet",
          "Turn on Capture visible posts, scroll a timeline, then export. Jobs and their records appear here."
        )
      );
    }
    for (const job of (status.jobs ?? []).slice(-3)) {
      const which = ctx.formatCopy("{surface} · {when}", {
        surface: ctx.t(JOB_SOURCES[job.surface] ?? job.surface),
        when: ctx.formatWhen(job.startedAt)
      });
      rows.push(
        ctx.dataRow(
          "Export job",
          `${ctx.localizedCopy("{status} · {records} records · {surface}", {
            status: jobStatusName(ctx.t, job.status),
            records: job.recordCount,
            surface: which
          })}${jobErrorNote(ctx.t, job.error)}`
        )
      );
      if (job.status === "running" && ctx.options.pauseExportJob) {
        rows.push(
          ctx.actionRow("Pause export job", which, async () => {
            const result = await ctx.options.pauseExportJob!(job.jobId);
            if (!result.ok) throw new Error(result.error ?? "Export job could not be paused");
            ctx.render();
            ctx.setStatus("Export job paused.");
          },
          "The export job couldn't be paused. It may have already finished. Reopen this section to see its current state.")
        );
      }
      if (job.status === "paused" && ctx.options.resumeExportJob) {
        rows.push(
          ctx.actionRow("Resume export job", which, async () => {
            const result = await ctx.options.resumeExportJob!(job.jobId);
            if (!result.ok) throw new Error(result.error ?? "Export job could not be resumed");
            ctx.render();
            ctx.setStatus("Export job resumed.");
          },
          "The export job couldn't be resumed. Its checkpoint may have been cleared. Start a new export instead.")
        );
      }
      if ((job.status === "running" || job.status === "paused" || job.status === "queued") && ctx.options.cancelExportJob) {
        rows.push(
          ctx.actionRow("Cancel export job", which, async () => {
            const result = await ctx.options.cancelExportJob!(job.jobId);
            if (!result.ok) throw new Error(result.error ?? "Export job could not be cancelled");
            ctx.render();
            ctx.setStatus("Export job cancelled.");
          },
          "The export job couldn't be cancelled. It may have already finished. Reopen this section to see its current state.")
        );
      }
    }
  }

  if (ctx.options.getRetentionPolicy && ctx.options.saveRetentionPolicy) {
    rows.push(
      ctx.integerInputRow(
        "Records per ZIP",
        "Splits a long export into several ZIPs instead of one huge file (25 to 1,000).",
        ctx.options.settings.media.zipChunkSize,
        async (value) => {
          ctx.options.settings.media.zipChunkSize = value;
          await ctx.save("Records per ZIP saved.");
        },
        { min: 25, max: 1000 }
      )
    );
    const policy = ctx.options.getRetentionPolicy();
    rows.push(
      ctx.integerInputRow(
        "Maximum export jobs",
        "How many past exports to keep. 0 keeps them all.",
        policy.maxJobs,
        async (value) => {
          const before = ctx.options.getRetentionPolicy!();
          await ctx.options.saveRetentionPolicy!({ ...before, maxJobs: value });
          await ctx.save("Export job retention saved.");
          return async () => ctx.options.saveRetentionPolicy!(before);
        }
      )
    );
    rows.push(
      ctx.integerInputRow(
        "Maximum records per job",
        "How many of the newest records each export keeps. 0 keeps them all.",
        policy.maxRecordsPerJob,
        async (value) => {
          const before = ctx.options.getRetentionPolicy!();
          await ctx.options.saveRetentionPolicy!({ ...before, maxRecordsPerJob: value });
          await ctx.save("Record retention saved.");
          return async () => ctx.options.saveRetentionPolicy!(before);
        }
      )
    );
    rows.push(
      ctx.integerInputRow(
        "Maximum export age (days)",
        "Exports older than this are removed when Aviary starts. 0 keeps them.",
        policy.maxAgeDays,
        async (value) => {
          const before = ctx.options.getRetentionPolicy!();
          await ctx.options.saveRetentionPolicy!({ ...before, maxAgeDays: value });
          await ctx.save("Age-based retention saved.");
          return async () => ctx.options.saveRetentionPolicy!(before);
        }
      )
    );
  }

  return rows;
}

function preservationArchiveRow(ctx: PanelContext): HTMLElement {
  const row = ctx.el("div", "av-row av-preservation-row");
  row.dataset.avLabel = "Preservation archive";
  const copy = ctx.el("span", "av-row-copy");
  const description = ctx.el(
    "span",
    "av-row-description",
    ctx.t("Standard web archive files. Open a WACZ in replayweb.page, or use a WARC with archiving tools.")
  );
  const estimate = ctx.options.getWaczEstimate?.();
  if (estimate) {
    description.append(document.createTextNode(` ${
      estimate.records === 0
        ? ctx.t("Capture or export some posts first.")
        : ctx.localizedCopy("Estimated WACZ: {size} for {records} records.", {
            size: ctx.formatBytes(estimate.estimatedBytes),
            records: estimate.records
          })
    }`));
  }
  copy.append(ctx.el("span", "av-row-label", ctx.t("Preservation archive")), description);

  const actions = ctx.el("div", "av-preservation-actions");
  actions.setAttribute("role", "group");
  actions.setAttribute("aria-label", ctx.t("Preservation archive actions"));
  const emptyArchive = estimate !== undefined && estimate.records === 0;
  const archiveButtons: HTMLButtonElement[] = [];
  const run = async (
    button: HTMLButtonElement,
    status: string,
    operation: () => Promise<void>
  ): Promise<void> => {
    if (ctx.guardDraft()) return;
    archiveButtons.forEach((candidate) => { candidate.disabled = true; });
    button.setAttribute("aria-busy", "true");
    ctx.setStatus(status);
    try {
      await operation();
    } finally {
      button.removeAttribute("aria-busy");
      archiveButtons.forEach((candidate) => { candidate.disabled = emptyArchive; });
    }
  };

  if (ctx.options.downloadWarc) {
    const warc = ctx.button("WARC", "av-button av-button-secondary");
    warc.type = "button";
    warc.disabled = emptyArchive;
    archiveButtons.push(warc);
    warc.addEventListener("click", () => {
      void run(warc, "Building WARC archive…", async () => {
        try {
          const result = await ctx.options.downloadWarc!();
          ctx.setStatusCopy("WARC downloaded ({records} records).", { records: result.records });
        } catch (error) {
          ctx.options.onError("WARC export failed", error);
          ctx.setStatus("WARC export failed.");
        }
      });
    });
    actions.append(warc);
  }

  if (ctx.options.downloadWacz) {
    const wacz = ctx.button("WACZ", "av-button av-button-secondary");
    wacz.type = "button";
    wacz.disabled = emptyArchive;
    archiveButtons.push(wacz);
    let waczController: AbortController | undefined;
    const cancelWacz = ctx.button("Cancel", "av-button av-button-secondary");
    cancelWacz.type = "button";
    cancelWacz.hidden = true;
    cancelWacz.setAttribute("aria-hidden", "true");
    cancelWacz.addEventListener("click", () => {
      waczController?.abort();
      cancelWacz.disabled = true;
    });
    wacz.addEventListener("click", () => {
      void run(wacz, "Building WACZ archive…", async () => {
        waczController = new AbortController();
        cancelWacz.hidden = false;
        cancelWacz.removeAttribute("aria-hidden");
        try {
          const result = await ctx.options.downloadWacz!({
            signal: waczController.signal,
            onProgress: (progress) => {
              ctx.setStatusCopy("Building WACZ archive… {percent}%", {
                percent: Math.round(progress * 100)
              });
            }
          });
          ctx.setStatusCopy("WACZ downloaded ({records} records, {size}).", {
            records: result.records,
            size: ctx.formatBytes(result.bytes)
          });
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") {
            ctx.setStatus("Export job cancelled.");
          } else {
            ctx.options.onError("WACZ export failed", error);
            // An authored sentence, not the exception. statusState reads the English source to
            // choose the tone, so a raw message like "Quota exceeded" matched none of its words
            // and rendered beside the success dot; the real reason is in diagnostics.
            ctx.setStatus("WACZ export failed. Free some disk space or export fewer records, then try again.");
          }
        } finally {
          waczController = undefined;
          cancelWacz.hidden = true;
          cancelWacz.setAttribute("aria-hidden", "true");
          cancelWacz.disabled = false;
        }
      });
    });
    actions.append(wacz);
    actions.append(cancelWacz);
  }

  const replay = ctx.el("a", "av-button av-button-secondary", ctx.t("Open replayweb.page"));
  replay.href = "https://replayweb.page/";
  replay.target = "_blank";
  replay.rel = "noopener noreferrer";
  replay.setAttribute("aria-label", ctx.t("Open replayweb.page (opens in a new tab)"));
  actions.append(replay);
  row.append(copy, actions);
  return row;
}

function waczSigningRow(ctx: PanelContext): HTMLElement {
  const row = ctx.el("div", "av-row av-preservation-row");
  row.dataset.avLabel = "Aviary-only WACZ proof";
  const copy = ctx.el("span", "av-row-copy");
  const description = ctx.el("span", "av-row-description");
  copy.append(ctx.el("span", "av-row-label", ctx.t("Aviary-only WACZ proof")), description);

  const actions = ctx.el("div", "av-preservation-actions");
  actions.setAttribute("role", "group");
  actions.setAttribute("aria-label", ctx.t("Aviary-only WACZ proof actions"));
  let actionButtons: HTMLButtonElement[] = [];
  let signingController: AbortController | undefined;
  const cancelSigning = ctx.button("Cancel", "av-button av-button-secondary");
  cancelSigning.type = "button";
  cancelSigning.hidden = true;
  cancelSigning.setAttribute("aria-hidden", "true");
  cancelSigning.addEventListener("click", () => {
    signingController?.abort();
    cancelSigning.disabled = true;
  });

  const run = async (
    button: HTMLButtonElement,
    status: string,
    operation: () => Promise<void>
  ): Promise<void> => {
    if (ctx.guardDraft()) return;
    actionButtons.forEach((candidate) => { candidate.disabled = true; });
    button.setAttribute("aria-busy", "true");
    ctx.setStatus(status);
    try {
      await operation();
    } finally {
      button.removeAttribute("aria-busy");
      actionButtons.forEach((candidate) => { candidate.disabled = false; });
    }
  };

  const refresh = (): void => {
    const signing = ctx.options.getWaczSigningStatus?.() ?? {
      state: "missing" as const,
      fingerprint: null,
      createdAt: null
    };
    if (signing.state === "ready" && signing.fingerprint) {
      description.textContent = ctx.localizedCopy(
        "Signing key {fingerprint}. It proves the same key signed your archives, not what X served.",
        { fingerprint: shortFingerprint(signing.fingerprint) }
      );
    } else if (signing.state === "invalid") {
      description.textContent = ctx.t("The stored keypair is invalid. Replace it before signing another archive.");
    } else {
      description.textContent = ctx.t("The first time, Aviary makes a signing key on this device. Ordinary WACZ downloads aren't signed.");
    }

    actionButtons = [];
    actions.replaceChildren();
    if (signing.state === "invalid" && ctx.options.replaceWaczSigningKey) {
      const replace = ctx.button("Replace keypair", "av-button av-button-secondary");
      replace.type = "button";
      actionButtons.push(replace);
      replace.addEventListener("click", () => {
        void run(replace, "Creating a new signing identity…", async () => {
          try {
            await ctx.options.replaceWaczSigningKey!();
            refresh();
            actionButtons[0]?.focus({ preventScroll: true });
            ctx.setStatus("Signing identity replaced.");
          } catch (error) {
            ctx.options.onError("Signing identity replacement failed", error);
            ctx.setStatus("Couldn't replace the signing identity.");
          }
        });
      });
      actions.append(replace);
      return;
    }

    if (ctx.options.downloadSignedWacz) {
      const signed = ctx.button("Sign and download", "av-button av-button-secondary");
      signed.type = "button";
      signed.dataset.avAction = "Aviary-only WACZ proof";
      actionButtons.push(signed);
      signed.addEventListener("click", () => {
        void run(signed, "Creating Aviary-only WACZ proof…", async () => {
          signingController = new AbortController();
          cancelSigning.hidden = false;
          cancelSigning.removeAttribute("aria-hidden");
          try {
            const result = await ctx.options.downloadSignedWacz!({
              signal: signingController.signal,
              onProgress: (progress) => {
                ctx.setStatusCopy("Creating Aviary-only WACZ proof… {percent}%", {
                  percent: Math.round(progress * 100)
                });
              }
            });
            refresh();
            ctx.setStatusCopy("Aviary-only WACZ proof downloaded ({records} records, {size}).", {
              records: result.records,
              size: ctx.formatBytes(result.bytes)
            });
          } catch (error) {
            if (error instanceof DOMException && error.name === "AbortError") {
              ctx.setStatus("Export job cancelled.");
            } else {
              ctx.options.onError("Aviary-only WACZ proof export failed", error);
              ctx.setStatus("Aviary-only WACZ proof export failed.");
            }
          } finally {
            signingController = undefined;
            cancelSigning.hidden = true;
            cancelSigning.setAttribute("aria-hidden", "true");
            cancelSigning.disabled = false;
          }
        });
      });
      actions.append(signed);
      actions.append(cancelSigning);
    }

    if (ctx.options.exportWaczSigningKey) {
      const exportKey = ctx.button("Export keypair", "av-button av-button-secondary");
      exportKey.type = "button";
      actionButtons.push(exportKey);
      exportKey.addEventListener("click", () => {
        void run(exportKey, "Preparing signing keypair…", async () => {
          try {
            const result = await ctx.options.exportWaczSigningKey!();
            refresh();
            ctx.setStatusCopy("Signing keypair downloaded: {filename}.", { filename: result.filename });
          } catch (error) {
            ctx.options.onError("Signing keypair export failed", error);
            ctx.setStatus("Signing keypair export failed.");
          }
        });
      });
      actions.append(exportKey);
    }
  };

  refresh();
  row.append(copy, actions);
  return row;
}

function shortFingerprint(value: string): string {
  return value.slice(0, 16).toUpperCase().replace(/(.{4})(?=.)/g, "$1 ");
}
