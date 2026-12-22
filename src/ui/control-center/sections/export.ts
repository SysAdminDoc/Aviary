import type { AviarySettings } from "../../../platform/settings.ts";
import type { PanelContext } from "../panel-context.ts";

export function buildExportRows(ctx: PanelContext): HTMLElement[] {
  const rows: HTMLElement[] = [];
  rows.push(
    ctx.toggleRow(
      "Capture visible posts",
      "Accumulate posts visible on the active page for the next export run.",
      ctx.options.settings.export.enabled,
      async (checked) => {
        ctx.options.settings.export.enabled = checked;
        await ctx.save(checked ? "Export capture on." : "Export capture off.");
      }
    )
  );
  const formatsRow = ctx.textInputRow(
    "Export formats",
    "Comma-separated list. Supported: json, csv, html, markdown, xlsx.",
    ctx.options.settings.export.formats.join(","),
    async (value) => {
      const parsed = value
        .split(/[\s,]+/)
        .map((entry) => entry.trim().toLowerCase())
        .filter((entry) => entry.length > 0);
      const supported = new Set(["json", "csv", "html", "markdown", "xlsx"]);
      ctx.options.settings.export.formats = (parsed.filter((entry) => supported.has(entry)) as AviarySettings["export"]["formats"]);
      if (ctx.options.settings.export.formats.length === 0) {
        ctx.options.settings.export.formats = ["json"];
      }
      await ctx.saveCopy("Export formats: {formats}.", {
        formats: ctx.options.settings.export.formats.join(", ")
      });
    }
  );
  const formatsInput = formatsRow.querySelector<HTMLInputElement>("input");
  if (formatsInput) {
    const supportedFormats = new Set(["json", "csv", "html", "markdown", "xlsx"]);
    formatsInput.addEventListener("input", () => {
      const parsed = formatsInput.value
        .split(/[\s,]+/)
        .map((entry) => entry.trim().toLowerCase())
        .filter((entry) => entry.length > 0);
      const valid = parsed.length > 0 && parsed.every((entry) => supportedFormats.has(entry));
      formatsInput.setCustomValidity(
        valid ? "" : ctx.t("Use comma-separated values from: json, csv, html, markdown, xlsx.")
      );
      ctx.syncFieldValidity(formatsInput);
    });
  }
  rows.push(formatsRow);
  rows.push(
    ctx.toggleRow(
      "Preserve raw payloads",
      "Also store the raw GraphQL responses X sends this tab, so records can be re-parsed later. Session tokens are stripped before anything is written.",
      ctx.options.settings.export.preserveRawPayloads,
      async (checked) => {
        ctx.options.settings.export.preserveRawPayloads = checked;
        await ctx.save("Raw payload preference saved.");
      }
    )
  );
  rows.push(
    ctx.toggleRow(
      "Capture media bytes in export",
      "Fetch media during the export action and include successful bytes with length and checksum; failed items remain retryable references.",
      ctx.options.settings.export.captureMediaBytes,
      async (checked) => {
        ctx.options.settings.export.captureMediaBytes = checked;
        await ctx.save(checked ? "Media byte capture on." : "Media byte capture off.");
      }
    )
  );
  rows.push(
    ctx.toggleRow(
      "Auto-discover query IDs",
      "Scan loaded scripts for X GraphQL operation IDs and cache them locally.",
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
      "Protected posts stay out of HTML, Markdown, WARC, WACZ, and static viewer output until you enable this explicitly. JSON and CSV remain archival and keep the audience field.",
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
      "DOM-only, imported, and older records stay out of share-oriented exports until you enable this explicitly. JSON and CSV remain archival.",
      ctx.options.settings.export.includeUnknown,
      async (checked) => {
        ctx.options.settings.export.includeUnknown = checked;
        await ctx.save(checked ? "Unknown-audience sharing enabled." : "Unknown-audience posts excluded from share exports.");
      }
    )
  );
  rows.push(
    ctx.textInputRow(
      "Save folder hint",
      "Folder name (or path) used as the export ZIP root and download prefix.",
      ctx.options.settings.media.lastSaveFolder,
      async (value) => {
        ctx.options.settings.media.lastSaveFolder = value;
        await ctx.save("Save folder hint saved.");
      }
    )
  );

  const status = ctx.options.getExportStatus?.();
  if (status) {
    rows.push(
      ctx.dataRow(
        "Export status",
        ctx.localizedCopy("{jobs} jobs tracked · {queries} GraphQL IDs cached", {
          jobs: status.jobCount,
          queries: status.knownQueries
        })
      )
    );
    if (status.audience) {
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
    if (status.jobCount === 0) {
      rows.push(
        ctx.readonlyRow(
          "No export jobs yet",
          "Turn Capture on, scroll a timeline, then export. Jobs and their records appear here."
        )
      );
    }
    for (const job of (status.jobs ?? []).slice(-3)) {
      rows.push(
        ctx.dataRow(
          "Export job",
          `${ctx.localizedCopy("{status} · {records} records · {surface}", {
            status: job.status,
            records: job.recordCount,
            surface: job.surface
          })}${job.error ? ` · ${job.error}` : ""}`
        )
      );
      if (job.status === "running" && ctx.options.pauseExportJob) {
        rows.push(
          ctx.actionRow("Pause export job", { source: "Pause {jobId}.", values: { jobId: job.jobId } }, async () => {
            const result = await ctx.options.pauseExportJob!(job.jobId);
            if (!result.ok) throw new Error(result.error ?? "Export job could not be paused");
            ctx.render();
            ctx.setStatus("Export job paused.");
          },
          "The export job could not be paused. It may have already finished. Reopen this section to see its current state.")
        );
      }
      if (job.status === "paused" && ctx.options.resumeExportJob) {
        rows.push(
          ctx.actionRow("Resume export job", { source: "Resume {jobId}.", values: { jobId: job.jobId } }, async () => {
            const result = await ctx.options.resumeExportJob!(job.jobId);
            if (!result.ok) throw new Error(result.error ?? "Export job could not be resumed");
            ctx.render();
            ctx.setStatus("Export job resumed.");
          },
          "The export job could not be resumed. Its checkpoint may have been cleared. Start a new export instead.")
        );
      }
      if ((job.status === "running" || job.status === "paused" || job.status === "queued") && ctx.options.cancelExportJob) {
        rows.push(
          ctx.actionRow("Cancel export job", { source: "Cancel {jobId}.", values: { jobId: job.jobId } }, async () => {
            const result = await ctx.options.cancelExportJob!(job.jobId);
            if (!result.ok) throw new Error(result.error ?? "Export job could not be cancelled");
            ctx.render();
            ctx.setStatus("Export job cancelled.");
          },
          "The export job could not be cancelled. It may have already finished. Reopen this section to see its current state.")
        );
      }
    }
  }

  if (ctx.options.runExport) {
    rows.push(
      ctx.actionRow("Export visible posts", "Collect the currently rendered posts and download a ZIP.", async () => {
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
        "Download one self-contained HTML file with bounded inlined media that opens offline without extracting a ZIP. Respects the share-export audience settings above.",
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
        "Read captured replies in parent-first order. Missing parents stay visible as local gaps.",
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

  if (ctx.options.copyDiagnostics) {
    rows.push(
      ctx.actionRow("Copy diagnostics", "Copy support diagnostics (version, route, recent log).", async () => {
        try {
          await ctx.options.copyDiagnostics!();
          ctx.setStatus("Diagnostics copied to clipboard.");
        } catch (error) {
          ctx.options.onError("Could not copy diagnostics", error);
          ctx.setStatus("Could not copy diagnostics.");
        }
      })
    );
  }

  if (ctx.options.downloadWarc || ctx.options.downloadWacz) {
    rows.push(preservationArchiveRow(ctx));
  }
  if (ctx.options.downloadSignedWacz || ctx.options.exportWaczSigningKey) {
    rows.push(waczSigningRow(ctx));
  }

  if (ctx.options.exportToTarget) {
    const targets: Array<{ id: "clipboard-markdown" | "obsidian" | "notion" | "raw-json"; label: string; description: string }> = [
      { id: "clipboard-markdown", label: "Copy as Markdown", description: "Push a plain Markdown export onto the clipboard." },
      { id: "obsidian", label: "Save Obsidian Markdown", description: "Markdown with YAML frontmatter and Aviary tags." },
      { id: "notion", label: "Save Notion Markdown", description: "Heading-first Markdown that Notion imports cleanly." },
      { id: "raw-json", label: "Save records JSON", description: "Raw ExportRecord[] JSON without ZIP wrapping." }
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
  }

  if (ctx.options.getRetentionPolicy && ctx.options.saveRetentionPolicy) {
    rows.push(
      ctx.integerInputRow(
        "Records per ZIP",
        "Split a long export across several archives instead of one huge file (25-1000).",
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
        "Keep the newest jobs. Use 0 for unlimited.",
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
        "Keep the newest records in each job. Use 0 for unlimited.",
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
        "Remove older jobs at boot. Use 0 to disable age-based cleanup.",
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
    ctx.t("Download a raw WARC or a replay-ready WACZ. WACZ keeps archive and index members uncompressed.")
  );
  const estimate = ctx.options.getWaczEstimate?.();
  if (estimate) {
    description.append(document.createTextNode(` ${ctx.localizedCopy(
      "Estimated WACZ: {size} for {records} records.",
      { size: ctx.formatBytes(estimate.estimatedBytes), records: estimate.records }
    )}`));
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
    const wacz = ctx.button("WACZ", "av-button av-button-primary");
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

  const replay = ctx.el("a", "av-button av-button-secondary av-replay-link", ctx.t("Open replayweb.page"));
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
        "Local identity {fingerprint}. It proves continuity of this key, not what X served.",
        { fingerprint: shortFingerprint(signing.fingerprint) }
      );
    } else if (signing.state === "invalid") {
      description.textContent = ctx.t("The stored keypair is invalid. Replace it before signing another archive.");
    } else {
      description.textContent = ctx.t("First use creates a local P-384 identity. Signing stays off for ordinary WACZ downloads.");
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
            ctx.setStatus("Could not replace the signing identity.");
          }
        });
      });
      actions.append(replace);
      return;
    }

    if (ctx.options.downloadSignedWacz) {
      const signed = ctx.button("Aviary-only WACZ proof", "av-button av-button-primary");
      signed.type = "button";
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
