import { explainServiceError } from "../../../features/integrations/service-error.ts";
import { INTEGRATION_BUDGET_CEILINGS } from "../../../platform/settings.ts";
import { jobStatusName } from "../job-names.ts";
import type { PanelContext } from "../panel-context.ts";
import { FEATURE_SWITCH_ROW } from "../../../extension/broken-features.ts";

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Company names, which every language writes the same way. */
const AI_PROVIDER_NAMES = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  "openai-compatible": "OpenAI-compatible"
} as const;

export function buildTrustRows(ctx: PanelContext): HTMLElement[] {
  const localOnlyRow = ctx.toggleRow(
        "Local-only mode",
        "Blocks Aria2, crossposting, AI, embedding, version check and broken-feature list requests. Photos and videos still come from X. Turning on a connection turns this off.",
        ctx.options.settings.privacy.localOnly,
        async (checked) => {
          // Set by hand, so nothing that's turned off later changes it back.
          ctx.state.localOnlyHeldOffBy.clear();
          ctx.options.settings.privacy.localOnly = checked;
          await ctx.save(checked ? "Local-only mode on." : "Local-only mode off.");
        }
      );
  ctx.state.localOnlySwitch = localOnlyRow.querySelector("input");
  const rows = [
      ctx.storageStatusRow(),
      ctx.storageHealthRow(),
      localOnlyRow,
      ...(ctx.options.canCheckForUpdates ? [updateCheckRow(ctx), ...featureSwitchRows(ctx)] : []),
      ctx.toggleRow(
        "Refuse X's analytics beacons",
        "Stops the usage and speed reports X sends as you scroll, click and pause, on its old site and its new one. Nothing else is refused, so posts, media and signing in work as usual.",
        ctx.options.settings.privacy.blockAnalyticsBeacons,
        async (checked) => {
          ctx.options.settings.privacy.blockAnalyticsBeacons = checked;
          await ctx.save(checked ? "Analytics beacons refused." : "Analytics beacons allowed.");
        }
      ),
      ctx.readonlyRow("Telemetry", ctx.options.settings.privacy.telemetry ? "On" : "Off"),
      ctx.toggleRow(
        "Monitor selector health",
        "Checks whether the parts of X that Aviary relies on are still there.",
        ctx.options.settings.diagnostics.selectorHealth,
        async (checked) => {
          ctx.options.settings.diagnostics.selectorHealth = checked;
          await ctx.save(checked ? "Selector health monitoring on." : "Selector health monitoring off.");
        }
      ),
      ...ctx.beaconRows(),
      ...ctx.selectorHealthRows()
  ];
  const performance = ctx.options.getPerformanceMetrics?.();
  if (performance) {
    const ranked = [...performance.features].sort(
      (left, right) => right.totalDurationMs - left.totalDurationMs
    );
    const featureSummary = ranked
      .slice(0, 3)
      .map(
        (feature) =>
          ctx.localizedCopy(
            "{feature}: {count} runs · {total} ms total · {max} ms max · {full} full · {incremental} incremental",
            {
              feature: ctx.options.featureTitle?.(feature.featureId) ?? feature.featureId,
              count: feature.invocationCount,
              total: feature.totalDurationMs.toFixed(1),
              max: feature.maxDurationMs.toFixed(1),
              full: feature.fullPasses,
              incremental: feature.incrementalPasses
            }
          )
      )
      .join("\n");
    const longFrameSummary = performance.longFrames.supported
      ? ctx.localizedCopy("{observed} slow frames · {correlated} linked to Aviary", {
        observed: performance.longFrames.observed,
        correlated: performance.longFrames.correlatedFrames
      })
      : ctx.t("This browser doesn't measure slow frames");
    rows.push(
      ctx.dataRow(
        "Page update timing",
        `${ctx.localizedCopy("{count} features", { count: performance.features.length })} · ${longFrameSummary}\n${featureSummary || ctx.t("Nothing measured yet")}`
      )
    );
    if (ctx.options.resetPerformanceMetrics) {
      rows.push(
        ctx.actionRow(
          "Reset performance metrics",
          "How long each feature takes when the page changes. Kept on this device.",
          async () => {
            try {
              ctx.options.resetPerformanceMetrics!();
              ctx.render();
              ctx.setStatus("Performance metrics reset.");
            } catch (error) {
              ctx.options.onError("Could not reset performance metrics", error);
              ctx.setStatus("Couldn't reset performance metrics.");
            }
          }
        )
      );
    }
  }
  const adLanguage = ctx.options.getAdLabelLanguage?.();
  if (adLanguage && !adLanguage.supported) {
    rows.push(
      ctx.dataRow(
        "Ad labels for this language",
        ctx.localizedCopy(
          "Aviary doesn't know the ad labels X uses in {language}, so some sponsored posts may show.",
          { language: adLanguage.language }
        )
      )
    );
  }

  if (ctx.options.getSavedDiagnostics) {
    const saved = ctx.options.getSavedDiagnostics();
    rows.push(
      ctx.dataRow(
        "Saved warnings",
        saved.total === 0
          ? ctx.t("None")
          : ctx.localizedCopy("{total} kept · {errors} {errorLabel} · newest {newest}", {
              total: saved.total,
              errors: saved.errors,
              errorLabel: saved.errors === 1 ? ctx.t("error") : ctx.t("errors"),
              newest: saved.newestAt ? ctx.formatWhen(saved.newestAt) : ctx.t("unknown")
            })
      )
    );
    if (ctx.options.clearSavedDiagnostics && saved.total > 0) {
      rows.push(
        ctx.actionRow(
          "Clear saved warnings",
          {
            source:
              "Deletes saved warnings and errors. They only ever hold Aviary's own messages, the time and field names.",
            values: {}
          },
          async () => {
            try {
              await ctx.options.clearSavedDiagnostics!();
              ctx.render();
              ctx.setStatus("Saved warnings cleared.");
            } catch (error) {
              ctx.options.onError("Could not clear saved warnings", error);
              ctx.setStatus("Couldn't clear saved warnings.");
            }
          }
        )
      );
    }
  }
  if (ctx.options.clearAdObservations) {
    rows.push(
      ctx.actionRow(
        "Reset ad observations",
        {
          source: "Clears the counts and any warning about X changing its ads. No posts, handles or links are kept here.",
          values: {}
        },
        async () => {
          try {
            await ctx.options.clearAdObservations!();
            ctx.render();
            ctx.setStatus("Ad observations reset.");
          } catch (error) {
            ctx.options.onError("Could not reset ad observations", error);
            ctx.setStatus("Couldn't reset ad observations.");
          }
        }
      )
    );
  }
  const profile = ctx.options.getProfileStatus?.();
  if (profile) {
    // Only the starter profile has a name of ours to translate. The rest were typed by someone.
    const profileName = (label: string): string => (label === "Offline library" ? ctx.t("Offline library") : label);
    rows.splice(
      2,
      0,
      ctx.dataRow("Active profile", profileName(profile.activeLabel)),
      ctx.selectRow(
        "Switch profile",
        profile.activeId,
        profile.profiles.map((entry) => [entry.id, profileName(entry.label)] as [string, string]),
        async (profileId) => {
          if (!ctx.options.switchProfile) return;
          try {
            const result = await ctx.options.switchProfile(profileId);
            if (!result.ok) throw new Error(result.error ?? "Profile could not be switched");
            ctx.setStatus("Profile switched. Reloading…");
          } catch (error) {
            ctx.options.onError("Profile switch failed", error);
            ctx.setStatus("Profile switch failed.");
          }
        },
        "Each profile keeps its own settings, keys, saved posts, downloads and search.",
        false,
        "action"
      )
    );
    if (profile.legacyDataAvailable && ctx.options.adoptLegacyProfileData) {
      rows.splice(
        4,
        0,
        ctx.actionRow(
          "Move older data here",
          "Moves settings and saved data from before profiles existed into this one.",
          async () => {
            const result = await ctx.options.adoptLegacyProfileData!();
            ctx.render();
            ctx.setStatusCopy(
              "Moved {moved} · {completedAfterRetry} after a retry · {skipped} already here · {conflicted} in conflict · {failed} failed.",
              {
                moved: result.moved,
                completedAfterRetry: result.completedAfterRetry,
                skipped: result.skipped,
                conflicted: result.conflicted,
                failed: result.failed
              }
            );
          },
          "The older data couldn't be moved, so it's still where it was. Reopen this page to try again."
        )
      );
    }
    if (ctx.options.createProfile) {
      const profileRow = ctx.textInputRow(
        "New profile",
        "Starts empty. Useful for a second account or another archive.",
        "",
        async (label) => {
          try {
            const result = await ctx.options.createProfile!(label);
            if (!result.ok) throw new Error(result.error ?? "Profile could not be created");
            ctx.setStatus("Profile created. Reloading…");
          } catch (error) {
            ctx.options.onError("Profile creation failed", error);
            ctx.setStatus("Profile creation failed.");
          }
        },
        "action",
        "Create"
      );
      const profileInput = profileRow.querySelector<HTMLInputElement>("input");
      if (profileInput) {
        profileInput.required = true;
        const syncProfileName = (): void => {
          profileInput.setCustomValidity(
            profileInput.value.trim().length > 0 ? "" : ctx.t("Enter a profile name.")
          );
        };
        syncProfileName();
        profileInput.addEventListener("input", () => {
          syncProfileName();
          if (profileInput.getAttribute("aria-invalid") === "true") {
            ctx.syncFieldValidity(profileInput);
          }
        });
      }
      rows.splice(4, 0, profileRow);
    }
  }
  rows.push(...buildBisectRows(ctx));
  if (ctx.options.copyDiagnostics && !rows.some((row) => row.dataset.avLabel === "Copy diagnostics")) {
    rows.push(
      ctx.actionRow("Copy diagnostics", "Copies the version and recent log for a bug report.", async () => {
        try {
          await ctx.options.copyDiagnostics!();
          ctx.setStatus("Diagnostics copied to clipboard.");
        } catch (error) {
          ctx.options.onError("Could not copy diagnostics", error);
          ctx.setStatus("Couldn't copy diagnostics.");
        }
      })
    );
  }
  if (ctx.options.copyStructuralObservation) {
    rows.push(
      ctx.actionRow(
        "Copy page structure",
        "Copies how X built this page, to go with a bug report. No post text, names, links or IDs.",
        async () => {
          try {
            await ctx.options.copyStructuralObservation!();
            ctx.setStatus("Page structure copied.");
          } catch (error) {
            ctx.options.onError("Could not copy structural observation", error);
            ctx.setStatus("Couldn't copy the page structure.");
          }
        }
      )
    );
  }
  rows.push(ctx.coverageRow());
  return rows;
}

/**
 * Connections and the update check can't work in Local-only mode, so turning one on turns that off.
 * Turning off the last one that did so puts it back.
 */
function holdLocalOnlyOff(ctx: PanelContext, what: string, on: boolean): void {
  const { privacy } = ctx.options.settings;
  const { localOnlyHeldOffBy: heldBy, localOnlySwitch } = ctx.state;
  if (on) {
    // Whatever is still listed while the mode is on is from a change that was discarded.
    if (privacy.localOnly) heldBy.clear();
    if (privacy.localOnly || heldBy.size > 0) heldBy.add(what);
    privacy.localOnly = false;
  } else if (heldBy.delete(what) && heldBy.size === 0) {
    privacy.localOnly = true;
  }
  // Search can show it next to the switch that changed it.
  if (localOnlySwitch) localOnlySwitch.checked = privacy.localOnly;
}

function updateCheckRow(ctx: PanelContext): HTMLElement {
  return ctx.toggleRow(
    "Tell me about new versions",
    "Reads Aviary's latest version number from GitHub once a day and shows one message when there's a newer one. No ID, account or settings are sent. Turning this on turns Local-only mode off.",
    ctx.options.settings.privacy.updateCheck,
    async (checked) => {
      ctx.options.settings.privacy.updateCheck = checked;
      holdLocalOnlyOff(ctx, "updateCheck", checked);
      await ctx.save(checked ? "New version messages on." : "New version messages off.");
    }
  );
}

function featureSwitchRows(ctx: PanelContext): HTMLElement[] {
  const rows = [
    ctx.toggleRow(
      FEATURE_SWITCH_ROW,
      "Reads a short list on GitHub once a day of Aviary features that X has broken, and keeps those off until a version that fixes them. The list names features only and can't change anything else. Turning this on turns Local-only mode off.",
      ctx.options.settings.privacy.featureSwitch,
      async (checked) => {
        ctx.options.settings.privacy.featureSwitch = checked;
        holdLocalOnlyOff(ctx, "featureSwitch", checked);
        await ctx.save(checked ? "Broken-feature list on." : "Broken-feature list off.");
      }
    )
  ];
  for (const feature of ctx.options.switchedOffFeatures?.() ?? []) {
    const values = { feature: feature.title, version: feature.fixedIn };
    const row = ctx.actionRow(
      "Switched off for now",
      feature.issue === null
        ? { source: "{feature} is off until version {version}, because X broke it.", values }
        : { source: "{feature} is off until version {version}, because X broke it (issue {issue}).", values: { ...values, issue: feature.issue } },
      async () => {
        const overrides = ctx.options.settings.privacy.featureSwitchOverrides;
        const key = `${feature.id}@${feature.fixedIn}`;
        if (!overrides.includes(key)) overrides.push(key);
        await ctx.save("The feature is on again.");
      },
      "Couldn't save settings. Try again."
    );
    // The button reads "Turn on anyway"; its name says which feature, since several rows can share the label.
    row.querySelector("button")?.setAttribute("aria-label", ctx.localizedCopy("Turn on {feature} anyway", { feature: feature.title }));
    rows.push(row);
  }
  return rows;
}

/**
 * The feature bisect, rendered as whatever question the search is currently asking.
 *
 * There is no dialog and no separate screen: the rows the section draws *are* the state, so
 * closing the panel mid-round loses nothing and reopening it resumes on the same question.
 */
function buildBisectRows(ctx: PanelContext): HTMLElement[] {
  const read = ctx.options.getBisectStatus;
  const start = ctx.options.startBisect;
  const answer = ctx.options.answerBisect;
  const stop = ctx.options.cancelBisect;
  if (!read || !start || !answer || !stop) {
    return [];
  }
  const status = read();
  const rows: HTMLElement[] = [];
  const name = (id: string): string => ctx.options.featureTitle?.(id) ?? id;

  // No try/catch here. Both rows that use this carry their own failure sentence, and a local catch
  // meant the shared boundary could never fire -- so that sentence was translated into all nine
  // locales and was unreachable in every one of them. The boundary reports the error to diagnostics
  // exactly as this did, and names the button the reader pressed while doing it.
  const respond = (verdict: "still-wrong" | "fixed") => async (): Promise<void> => {
    await answer(verdict);
    ctx.render();
    ctx.setStatus("Answer recorded.");
  };

  if (status.phase === "idle") {
    rows.push(
      ctx.actionRow(
        "Find the feature breaking this page",
        {
          source:
            "Turns every feature off, then back on in halves, and asks each time if the page is still wrong. About five rounds finds the one responsible. Reloading the page puts everything back.",
          values: {}
        },
        async () => {
          await start();
          ctx.render();
          ctx.setStatus("Every feature is off. Is the page still wrong?");
        },
        "The feature search couldn't start."
      )
    );
    return rows;
  }

  if (status.phase === "done") {
    const result = status.result;
    if (result?.kind === "culprit") {
      rows.push(
        ctx.dataRow(
          "Feature search",
          ctx.localizedCopy(
            "{feature} is what changed this page. It took {rounds} rounds to find. Every feature is running again, so turn that one off with its own setting if you want it to stay off.",
            { feature: name(result.featureId), rounds: status.round }
          )
        )
      );
    } else if (result?.kind === "not-aviary") {
      rows.push(
        ctx.dataRow(
          "Feature search",
          ctx.t(
            "The page was still wrong with every Aviary feature off, so nothing Aviary does is causing it. Another extension, a userscript, or X itself is the place to look next."
          )
        )
      );
    } else {
      rows.push(
        ctx.dataRow(
          "Feature search",
          ctx.t("No Aviary features were running, so there was nothing to search.")
        )
      );
    }
    rows.push(
      ctx.actionRow(
        "Search again",
        { source: "Start over from every feature off.", values: {} },
        async () => {
          await start();
          ctx.render();
          ctx.setStatus("Every feature is off. Is the page still wrong?");
        },
        "The feature search couldn't start."
      ),
      ctx.actionRow(
        "Clear the result",
        { source: "Clears this result. Every feature is already back on.", values: {} },
        async () => {
          await stop();
          ctx.render();
          ctx.setStatus("Feature search cleared.");
        },
        "The feature search couldn't be cleared."
      )
    );
    return rows;
  }

  rows.push(
    ctx.dataRow(
      "Feature search",
      status.phase === "confirming"
        ? ctx.localizedCopy("Round {round} of {total}. All {off} features are off.", {
            round: status.round,
            total: status.totalRounds,
            off: status.disabled.length
          })
        : ctx.localizedCopy(
            "Round {round} of {total}. {off} of the {suspect} features still suspected are off.",
            {
              round: status.round,
              total: status.totalRounds,
              off: status.disabled.length,
              suspect: status.remaining.length
            }
          )
    )
  );
  if (status.remaining.length <= 4) {
    // Near the end the list is short enough to be worth reading, and seeing it is what makes the
    // last answer confident rather than a guess.
    rows.push(
      ctx.dataRow(
        "Still suspected",
        status.remaining.map((id) => name(id)).join(", ")
      )
    );
  }
  rows.push(
    ctx.actionRow(
      "The page is still wrong",
      { source: "The problem survives with these features off, so it is one of the others.", values: {} },
      respond("still-wrong"),
      "The search couldn't record that answer. It is still where it was, so press the same button again."
    ),
    ctx.actionRow(
      "The page looks right now",
      { source: "The problem went away with these features off, so it is one of them.", values: {} },
      respond("fixed"),
      "The search couldn't record that answer. It is still where it was, so press the same button again."
    ),
    ctx.actionRow(
      "Stop the search",
      { source: "Turn every feature back on and forget the search. No answer is recorded.", values: {} },
      async () => {
        await stop();
        ctx.render();
        ctx.setStatus("Feature search stopped. Every feature is back on.");
      },
      "The feature search couldn't be stopped."
    )
  );
  return rows;
}

export function buildIntegrationRows(ctx: PanelContext): HTMLElement[] {
  const rows: HTMLElement[] = [];
  const status = ctx.options.getIntegrationStatus?.();
  const usage = ctx.options.getIntegrationUsage?.();
  const integrations = ctx.options.settings.integrations;
  // Aria2
  rows.push(
    ctx.toggleRow(
      "Aria2 handoff",
      "Sends large downloads to your own Aria2 server.",
      integrations.aria2.enabled,
      async (checked) => {
        integrations.aria2.enabled = checked;
        holdLocalOnlyOff(ctx, "aria2", checked);
        await ctx.save(checked ? "Aria2 handoff on." : "Aria2 handoff off.");
      }
    )
  );
  rows.push(
    ctx.textInputRow(
      "Aria2 endpoint",
      "For example http://localhost:6800",
      integrations.aria2.endpoint,
      async (value) => {
        integrations.aria2.endpoint = value;
        await ctx.save("Aria2 endpoint saved.");
      }
    )
  );
  rows.push(
    ctx.secretInputRow(
      "Aria2 RPC secret",
      "Only needed if your server asks for one.",
      integrations.aria2.secret,
      async (value) => {
        integrations.aria2.secret = value;
        await ctx.save("Aria2 secret saved.");
      }
    )
  );
  rows.push(
    ctx.integerInputRow(
      "Hand off files larger than (MB)",
      "Smaller files save through the browser. When X doesn't say how big a file is, it goes to Aria2.",
      Math.round(integrations.aria2.minBytes / 1_000_000),
      async (value) => {
        integrations.aria2.minBytes = Math.max(0, value) * 1_000_000;
        await ctx.save("Aria2 threshold saved.");
      },
      // In MB, matching the label. The normalizer's floor is one megabyte, and a typed 0 meant
      // every download was handed off for the rest of the session before a reload replaced it.
      { min: 1, max: 5000 }
    )
  );
  if (ctx.options.pingAria2) {
    rows.push(
      ctx.actionRow("Test Aria2 connection", "Checks that Aviary can reach your server.", async () => {
        try {
          const result = await ctx.options.pingAria2!();
          if (result.ok) {
            ctx.setStatus("Aria2 reachable.");
          } else {
            ctx.setStatusCopy("Couldn't reach Aria2. {error}", { error: explainServiceError(ctx.t, result.error) });
          }
        } catch (error) {
          ctx.options.onError("Aria2 connection test failed", error);
          ctx.setStatusCopy("Couldn't reach Aria2. {error}", { error: explainServiceError(ctx.t, errorText(error)) });
        }
      })
    );
  }

  if (ctx.options.listAria2Active && ctx.options.cancelAria2) {
    const row = ctx.el("div", "av-row av-row-stack");
    row.dataset.avLabel = "Aria2 active downloads";
    const copy = ctx.el("span", "av-row-copy");
    copy.append(
      ctx.el("span", "av-row-label", ctx.t("Aria2 active downloads")),
      ctx.el("span", "av-row-description", ctx.t("What your server is downloading right now."))
    );
    const list = ctx.el("div", "av-search-results");
    list.setAttribute("aria-live", "polite");
    list.append(ctx.el("div", "av-row-description", ctx.t("Press Refresh to check.")));
    const refreshBtn = ctx.el("button", "av-button av-button-secondary", ctx.t("Refresh")) as HTMLButtonElement;
    refreshBtn.type = "button";
    const refresh = async (): Promise<void> => {
      refreshBtn.disabled = true;
      refreshBtn.setAttribute("aria-busy", "true");
      try {
        const active = await ctx.options.listAria2Active!();
        list.replaceChildren();
        list.removeAttribute("role");
        if (active.length === 0) {
          list.append(ctx.el("div", "av-row-description", ctx.t("No active downloads.")));
          return;
        }
        list.setAttribute("role", "list");
        for (const job of active) {
          const item = ctx.el("div", "av-search-hit");
          item.setAttribute("role", "listitem");
          const total = job.totalLength > 0 ? `${Math.round((job.completedLength / job.totalLength) * 100)}%` : "?";
          item.append(
            ctx.el("span", "av-row-label", `${job.path || job.gid} · ${total}`),
            ctx.el("span", "av-row-description", `${jobStatusName(ctx.t, job.status)} · ${job.gid}`)
          );
          const cancel = ctx.el("button", "av-button av-button-secondary", ctx.t("Cancel")) as HTMLButtonElement;
          cancel.type = "button";
          cancel.addEventListener("click", () => {
            void (async () => {
              cancel.disabled = true;
              cancel.setAttribute("aria-busy", "true");
              try {
                const result = await ctx.options.cancelAria2!(job.gid);
                if (result.ok) {
                  ctx.setStatusCopy("Cancelled {gid}.", { gid: job.gid });
                  await refresh();
                } else {
                  ctx.setStatusCopy("Couldn't cancel that download. {error}", {
                    error: explainServiceError(ctx.t, result.error)
                  });
                }
              } catch (error) {
                try {
                  ctx.options.onError("Aria2 cancel failed", error);
                } catch {
                  // Diagnostic reporting must not create a second rejected action.
                }
                ctx.setStatusCopy("Couldn't cancel that download. {error}", {
                  error: explainServiceError(ctx.t, errorText(error))
                });
              } finally {
                cancel.disabled = false;
                cancel.removeAttribute("aria-busy");
              }
            })();
          });
          item.append(cancel);
          list.append(item);
        }
      } catch (error) {
        ctx.options.onError("Aria2 sweep failed", error);
        ctx.setStatus("Couldn't read the list of Aria2 downloads.");
      } finally {
        refreshBtn.disabled = false;
        refreshBtn.removeAttribute("aria-busy");
      }
    };
    refreshBtn.addEventListener("click", () => void refresh());
    const head = ctx.el("div", "av-row-head");
    head.append(copy, refreshBtn);
    row.append(head, list);
    rows.push(row);
  }

  // Local yt-dlp helper. The browser sends only an observed X adaptive manifest, never cookies or
  // a status URL. The companion process owns the output directory and the ffmpeg merge.
  rows.push(
    ctx.toggleRow(
      "Local yt-dlp handoff",
      "Saves higher-quality video through a helper running on this computer.",
      integrations.ytDlp.enabled,
      async (checked) => {
        integrations.ytDlp.enabled = checked;
        holdLocalOnlyOff(ctx, "ytDlp", checked);
        await ctx.save(checked ? "yt-dlp handoff on." : "yt-dlp handoff off.");
      }
    )
  );
  rows.push(
    ctx.textInputRow(
      "yt-dlp helper endpoint",
      "For example http://127.0.0.1:8787. It has to be on this computer.",
      integrations.ytDlp.endpoint,
      async (value) => {
        integrations.ytDlp.endpoint = value;
        await ctx.save("yt-dlp helper endpoint saved.");
      }
    )
  );
  rows.push(
    ctx.secretInputRow(
      "yt-dlp helper secret",
      "The AVIARY_YTDLP_TOKEN you gave the helper.",
      integrations.ytDlp.secret,
      async (value) => {
        integrations.ytDlp.secret = value;
        await ctx.save("yt-dlp helper secret saved.");
      }
    )
  );

  // Bluesky
  rows.push(
    ctx.toggleRow(
      "Bluesky crosspost",
      "Copies what you write on X to Bluesky when you press the button.",
      integrations.bluesky.enabled,
      async (checked) => {
        integrations.bluesky.enabled = checked;
        holdLocalOnlyOff(ctx, "bluesky", checked);
        await ctx.save(checked ? "Bluesky on." : "Bluesky off.");
      }
    )
  );
  rows.push(
    ctx.textInputRow(
      "Bluesky service URL",
      "Default: https://bsky.social",
      integrations.bluesky.service,
      async (value) => {
        integrations.bluesky.service = value;
        await ctx.save("Bluesky service saved.");
      }
    )
  );
  rows.push(
    ctx.textInputRow(
      "Bluesky handle",
      "Without the @, such as you.bsky.social",
      integrations.bluesky.handle,
      async (value) => {
        integrations.bluesky.handle = value;
        await ctx.save("Bluesky handle saved.");
      }
    )
  );
  rows.push(
    ctx.secretInputRow(
      "Bluesky app password",
      "Make an app password in Bluesky's settings. Don't use your main one.",
      integrations.bluesky.appPassword,
      async (value) => {
        integrations.bluesky.appPassword = value;
        await ctx.save("Bluesky app password saved.");
      }
    )
  );

  // Mastodon
  rows.push(
    ctx.toggleRow(
      "Mastodon crosspost",
      "Copies what you write on X to Mastodon when you press the button.",
      integrations.mastodon.enabled,
      async (checked) => {
        integrations.mastodon.enabled = checked;
        holdLocalOnlyOff(ctx, "mastodon", checked);
        await ctx.save(checked ? "Mastodon on." : "Mastodon off.");
      }
    )
  );
  rows.push(
    ctx.textInputRow(
      "Mastodon instance",
      "The server your account is on, such as https://mastodon.social.",
      integrations.mastodon.instance,
      async (value) => {
        integrations.mastodon.instance = value;
        await ctx.save("Mastodon instance saved.");
      }
    )
  );
  rows.push(
    ctx.secretInputRow(
      "Mastodon access token",
      "A token from Mastodon's development settings with write:statuses, plus write:media to attach files.",
      integrations.mastodon.token,
      async (value) => {
        integrations.mastodon.token = value;
        await ctx.save("Mastodon token saved.");
      }
    )
  );
  rows.push(
    ctx.selectRow(
      "Mastodon post visibility",
      integrations.mastodon.visibility,
      [
        ["public", "Public"],
        ["unlisted", "Unlisted"],
        ["private", "Followers only"],
        ["direct", "Direct"]
      ],
      async (value) => {
        if (value === "public" || value === "unlisted" || value === "private" || value === "direct") {
          integrations.mastodon.visibility = value;
          await ctx.save("Mastodon visibility saved.");
        }
      },
      "Who can see the posts you send to Mastodon."
    )
  );

  rows.push(
    ctx.toggleRow(
      "Attach last download",
      "Adds your most recent Aviary download to the first post.",
      integrations.crosspost.attachLastDownload,
      async (checked) => {
        integrations.crosspost.attachLastDownload = checked;
        await ctx.save(checked ? "Crosspost attachment on." : "Crosspost attachment off.");
      }
    )
  );

  if (ctx.options.crosspost) {
    const threadRow = ctx.el("label", "av-row");
    threadRow.dataset.avLabel = "Crosspost as thread";
    const copy = ctx.el("span", "av-row-copy");
    const threadLabel = ctx.el("span", "av-row-label", ctx.t("Crosspost as thread"));
    threadLabel.id = "av-crosspost-thread-label";
    copy.append(
      threadLabel,
      ctx.el("span", "av-row-description", ctx.t("A blank line starts a new post, and each one replies to the last."))
    );
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.id = "av-crosspost-thread";
    checkbox.setAttribute("aria-labelledby", threadLabel.id);
    const control = ctx.el("span", "av-toggle-control");
    const toggle = ctx.el("span", "av-toggle");
    toggle.setAttribute("aria-hidden", "true");
    control.append(checkbox, toggle);
    threadRow.append(copy, control);
    rows.push(threadRow);

    rows.push(
      ctx.actionRow("Post to Bluesky", "Sends what's in the composer right now.", async () => {
        try {
          const result = await ctx.options.crosspost!("bluesky", { asThread: checkbox.checked });
          if (result.ok) {
            ctx.setStatusCopy("Posted {posts} to Bluesky.{url}", {
              posts: result.posts ?? 1,
              url: result.url ? ` ${result.url}` : ""
            });
          } else {
            ctx.setStatusCopy("Couldn't post to Bluesky. {error}", { error: explainServiceError(ctx.t, result.error) });
          }
        } catch (error) {
          ctx.options.onError("Bluesky crosspost failed", error);
          ctx.setStatusCopy("Couldn't post to Bluesky. {error}", { error: explainServiceError(ctx.t, errorText(error)) });
        }
      })
    );
    rows.push(
      ctx.actionRow("Post to Mastodon", "Sends what's in the composer right now.", async () => {
        try {
          const result = await ctx.options.crosspost!("mastodon", { asThread: checkbox.checked });
          if (result.ok) {
            ctx.setStatusCopy("Posted {posts} to Mastodon.{url}", {
              posts: result.posts ?? 1,
              url: result.url ? ` ${result.url}` : ""
            });
          } else {
            ctx.setStatusCopy("Couldn't post to Mastodon. {error}", { error: explainServiceError(ctx.t, result.error) });
          }
        } catch (error) {
          ctx.options.onError("Mastodon crosspost failed", error);
          ctx.setStatusCopy("Couldn't post to Mastodon. {error}", { error: explainServiceError(ctx.t, errorText(error)) });
        }
      })
    );
  }

  // AI provider
  rows.push(
    ctx.toggleRow(
      "Use an AI provider",
      "Lets the AI button on posts send prompts to the provider below.",
      integrations.ai.enabled,
      async (checked) => {
        integrations.ai.enabled = checked;
        holdLocalOnlyOff(ctx, "ai", checked);
        await ctx.save(checked ? "AI provider on." : "AI provider off.");
      }
    )
  );
  rows.push(
    ctx.selectRow(
      "AI provider",
      integrations.ai.provider,
      [
        ["anthropic", "Anthropic Messages API"],
        ["openai", "OpenAI Chat Completions"],
        ["openai-compatible", "OpenAI-compatible (Ollama, LM Studio, …)"]
      ],
      async (value) => {
        if (value === "anthropic" || value === "openai" || value === "openai-compatible") {
          integrations.ai.provider = value;
          await ctx.saveCopy("AI provider set to {provider}.", { provider: AI_PROVIDER_NAMES[value] });
        }
      }
    )
  );
  rows.push(
    ctx.textInputRow(
      "AI endpoint (optional)",
      "Leave this empty to use the provider's own address. Ollama's is http://localhost:11434/v1/chat/completions.",
      integrations.ai.endpoint,
      async (value) => {
        integrations.ai.endpoint = value;
        await ctx.save("AI endpoint saved.");
      }
    )
  );
  rows.push(
    ctx.textInputRow(
      "AI model",
      "The model's ID, such as claude-sonnet-5-6 or llama3.1:8b.",
      integrations.ai.model,
      async (value) => {
        integrations.ai.model = value;
        await ctx.save("AI model saved.");
      }
    )
  );
  rows.push(
    ctx.secretInputRow(
      "AI API key",
      "Stays in this browser. Aviary only sends it to your provider. A server on this computer may not need one.",
      integrations.ai.apiKey,
      async (value) => {
        integrations.ai.apiKey = value;
        await ctx.save("AI API key saved.");
      }
    )
  );

  if (usage) {
    rows.push(
      ctx.integerInputRow(
        "Largest AI request (KB)",
        "Bigger requests are stopped before they're sent. 0 blocks them all.",
        toKilobytes(integrations.ai.maxRequestBytes),
        async (value) => {
          integrations.ai.maxRequestBytes = value * 1000;
          await ctx.save("AI request limit saved.");
        },
        { max: INTEGRATION_BUDGET_CEILINGS.ai.maxRequestBytes / 1000 }
      ),
      ctx.integerInputRow(
        "AI daily limit (KB)",
        "Once a day's requests reach this, Aviary stops until tomorrow. 0 blocks them all.",
        toKilobytes(integrations.ai.dailyRequestBytes),
        async (value) => {
          integrations.ai.dailyRequestBytes = value * 1000;
          await ctx.save("AI daily limit saved.");
        },
        { max: INTEGRATION_BUDGET_CEILINGS.ai.dailyRequestBytes / 1000 }
      ),
      ctx.dataRow(
        "Network status",
        usage.networkAllowed ? ctx.t("Allowed") : ctx.t("Blocked by local-only mode")
      ),
      ctx.dataRow(
        "AI destination",
        `${AI_PROVIDER_NAMES[integrations.ai.provider]} · ${integrations.ai.endpoint || ctx.defaultAiEndpoint(integrations.ai.provider)}`
      ),
      ctx.readonlyRow(
        "AI data disclosure",
        "Before each request, Aviary shows where it's going, what's in it, how long it is and what's left of your limit."
      ),
      ctx.dataRow(
        "AI usage today",
        ctx.localizedCopy("{requests} requests · {bytes} / {limit}", {
          requests: usage.ai.requests,
          bytes: ctx.formatBytes(usage.ai.bytes),
          limit: usage.ai.dailyLimitBytes > 0 ? ctx.formatBytes(usage.ai.dailyLimitBytes) : ctx.t("off (limit is 0)")
        })
      )
    );
  }

  // Semantic search
  rows.push(
    ctx.toggleRow(
      "Semantic search",
      "Finds captured posts by what they mean. Their text goes to the embedding service below.",
      integrations.semanticSearch.enabled,
      async (checked) => {
        integrations.semanticSearch.enabled = checked;
        holdLocalOnlyOff(ctx, "semanticSearch", checked);
        await ctx.save(checked ? "Semantic search on." : "Semantic search off.");
      }
    )
  );
  rows.push(
    ctx.textInputRow(
      "Embedding endpoint",
      "The address of an embeddings API in OpenAI's format.",
      integrations.semanticSearch.endpoint,
      async (value) => {
        integrations.semanticSearch.endpoint = value;
        await ctx.save("Embedding endpoint saved.");
      }
    )
  );
  rows.push(
    ctx.textInputRow(
      "Embedding model",
      "The model's ID, such as text-embedding-3-small.",
      integrations.semanticSearch.model,
      async (value) => {
        integrations.semanticSearch.model = value;
        await ctx.save("Embedding model saved.");
      }
    )
  );
  rows.push(
    ctx.secretInputRow(
      "Embedding API key",
      "Stays in this browser. Aviary only sends it to your provider. A server on this computer may not need one.",
      integrations.semanticSearch.apiKey,
      async (value) => {
        integrations.semanticSearch.apiKey = value;
        await ctx.save("Embedding API key saved.");
      }
    )
  );

  if (usage) {
    rows.push(
      ctx.integerInputRow(
        "Largest record to embed (KB)",
        "Longer records are skipped. 0 blocks every embedding request.",
        toKilobytes(integrations.semanticSearch.maxRecordBytes),
        async (value) => {
          integrations.semanticSearch.maxRecordBytes = value * 1000;
          await ctx.save("Embedding request limit saved.");
        },
        { max: INTEGRATION_BUDGET_CEILINGS.semanticSearch.maxRecordBytes / 1000 }
      ),
      ctx.integerInputRow(
        "Embedding daily limit (KB)",
        "Once a day's records reach this, Aviary stops until tomorrow. 0 blocks every embedding request.",
        toKilobytes(integrations.semanticSearch.dailyRecordBytes),
        async (value) => {
          integrations.semanticSearch.dailyRecordBytes = value * 1000;
          await ctx.save("Embedding daily limit saved.");
        },
        { max: INTEGRATION_BUDGET_CEILINGS.semanticSearch.dailyRecordBytes / 1000 }
      ),
      ctx.dataRow(
        "Embedding destination",
        `${integrations.semanticSearch.endpoint || ctx.t("Not configured")}`
      ),
      ctx.readonlyRow(
        "Embedding data disclosure",
        "Each request holds the model name and a post's text. The results stay on this device. What the provider keeps is up to its policy."
      ),
      ctx.dataRow(
        "Embedding usage today",
        ctx.localizedCopy("{requests} requests · {records} records · {bytes} / {limit}", {
          requests: usage.embedding.requests,
          records: usage.embedding.records,
          bytes: ctx.formatBytes(usage.embedding.bytes),
          limit: usage.embedding.dailyLimitBytes > 0 ? ctx.formatBytes(usage.embedding.dailyLimitBytes) : ctx.t("off (limit is 0)")
        })
      )
    );
  }

  rows.push(
    ctx.toggleRow(
      "Auto-embed every export",
      "After each export, sends new records to the embedding service in the background. Check the address and limits above first.",
      integrations.semanticSearch.autoIndex,
      async (checked) => {
        integrations.semanticSearch.autoIndex = checked;
        await ctx.save(checked ? "Auto-embed on." : "Auto-embed off.");
      }
    )
  );

  if (ctx.options.rebuildSemanticIndex) {
    rows.push(
      ctx.actionRow(
        "Rebuild semantic index",
        "Sends every captured post that isn't indexed yet.",
        async () => {
          ctx.setStatus("Rebuilding semantic index…");
          try {
            const result = await ctx.options.rebuildSemanticIndex!();
            ctx.render();
            if ((result.blocked ?? 0) > 0) {
              ctx.setStatusCopy(
                "Stopped at your limit. {blocked} records weren't sent.",
                { blocked: result.blocked ?? 0 }
              );
              return;
            }
            if (result.failure) {
              ctx.setStatusCopy("Posts that couldn't be indexed: {count}. {cause}", {
                count: result.errors,
                cause: explainServiceError((text) => ctx.t(text), result.failure)
              });
              return;
            }
            // The index is capped, so say when the cap actually bit rather than letting the
            // total quietly stop growing.
            const trimmed = result.dropped > 0
              ? ` · ${ctx.localizedCopy("oldest {dropped} dropped", { dropped: result.dropped })}`
              : "";
            ctx.setStatusCopy(
              "Indexed: +{added} new · skipped {skipped} · errors {errors} · total {total}{trimmed}.",
              {
                added: result.added,
                skipped: result.skipped,
                errors: result.errors,
                total: result.total,
                trimmed
              }
            );
          } catch (error) {
            ctx.options.onError("Embedding failed", error);
            ctx.setStatus("Embedding failed.");
          }
        }
      )
    );
  }

  if (ctx.options.semanticSearchQuery) {
    const row = ctx.el("div", "av-row av-row-stack");
    row.dataset.avLabel = "Search by meaning";
    const copy = ctx.el("span", "av-row-copy");
    copy.append(
      ctx.el("span", "av-row-label", ctx.t("Search by meaning")),
      ctx.el("span", "av-row-description", ctx.t("Describe a post in your own words. Each search sends your phrase to the embedding service."))
    );
    const semanticSearchLabel = copy.querySelector<HTMLElement>(".av-row-label")!;
    const input = document.createElement("input");
    input.type = "search";
    input.placeholder = ctx.t("Describe what you're looking for…");
    semanticSearchLabel.id = "av-semantic-search-label";
    input.id = "av-semantic-search";
    input.setAttribute("aria-labelledby", semanticSearchLabel.id);
    input.className = "av-text-input";
    const countStatus = ctx.el("div", "av-row-description av-search-count");
    countStatus.setAttribute("role", "status");
    countStatus.setAttribute("aria-live", "polite");
    const results = ctx.el("div", "av-search-results");
    results.append(ctx.el("div", "av-row-description", ctx.t("Type a phrase to search captured posts by meaning.")));
    let pending: number | undefined;
    let searchSequence = 0;
    ctx.registerCleanup(() => {
      if (pending !== undefined) {
        clearTimeout(pending);
        pending = undefined;
      }
    });
    input.addEventListener("input", () => {
      if (pending !== undefined) clearTimeout(pending);
      const sequence = ++searchSequence;
      const query = input.value.trim();
      if (query.length === 0) {
        countStatus.textContent = "";
        results.removeAttribute("role");
        results.replaceChildren(
          ctx.el("div", "av-row-description", ctx.t("Type a phrase to search captured posts by meaning."))
        );
        pending = undefined;
        return;
      }
      pending = setTimeout(() => {
        pending = undefined;
        countStatus.textContent = ctx.t("Searching…");
        void ctx.options
          .semanticSearchQuery!(query)
          .then((hits) => {
            if (sequence !== searchSequence || input.value.trim() !== query) return;
            results.replaceChildren();
            if (hits.length === 0) {
              results.removeAttribute("role");
              countStatus.textContent = ctx.t("No matches. Check that Semantic search is on.");
              return;
            }
            results.setAttribute("role", "list");
            countStatus.textContent = ctx.localizedCopy("{category}: {count} found.", {
              category: ctx.t("Semantic search"),
              count: hits.length
            });
            for (const hit of hits) {
              const item = ctx.el("div", "av-search-hit");
              item.setAttribute("role", "listitem");
              item.append(
                ctx.el(
                  "span",
                  "av-row-label",
                  ctx.localizedCopy("@{handle} · {percent}% match", {
                    handle: hit.handle ?? "anon",
                    percent: Math.round(Math.max(0, Math.min(1, hit.score)) * 100)
                  })
                ),
                ctx.el("span", "av-row-description", hit.text.slice(0, 200))
              );
              results.append(item);
            }
          })
          .catch((error: unknown) => {
            if (sequence === searchSequence && input.value.trim() === query) {
              ctx.options.onError("Semantic search failed", error);
              results.removeAttribute("role");
              results.replaceChildren();
              countStatus.textContent = "";
              const raw = errorText(error);
              const cause = explainServiceError((text) => ctx.t(text), raw);
              const errNode = ctx.el(
                "div",
                "av-field-error",
                cause === raw
                  ? ctx.t("Semantic search failed. Check the endpoint, key, and model in Connections.")
                  : cause
              );
              errNode.setAttribute("role", "alert");
              results.append(errNode);
              ctx.setStatus("Semantic search failed.");
            }
          });
      }, 220) as unknown as number;
    });
    row.append(copy, input, countStatus, results);
    rows.push(row);
  }

  if (ctx.options.clearSemanticIndex) {
    rows.push(
      ctx.restWhenEmpty(
        ctx.confirmActionRow("Clear semantic index", "Deletes the index. Your captured posts stay.", async () => {
          try {
            await ctx.options.clearSemanticIndex!();
            await ctx.save("Semantic index cleared.");
          } catch (error) {
            ctx.options.onError("Could not clear semantic index", error);
            ctx.setStatus("Couldn't clear semantic index.");
          }
        }),
        status?.semanticSearch.indexed === 0
      )
    );
  }

  if (ctx.options.clearIntegrationUsage) {
    rows.push(
      ctx.actionRow(
        "Clear AI and embedding usage",
        "Resets the counters only. Your keys and the index stay.",
        async () => {
          try {
            await ctx.options.clearIntegrationUsage!();
            await ctx.save("AI and embedding usage cleared.");
          } catch (error) {
            ctx.options.onError("Could not clear AI and embedding usage", error);
            ctx.setStatus("Couldn't clear AI and embedding usage.");
          }
        }
      )
    );
  }

  if (status) {
    const on = ctx.t("on");
    const off = ctx.t("off");
    const configured = ctx.t("configured");
    const missingEndpoint = ctx.t("missing endpoint");
    const missingCredentials = ctx.t("missing credentials");
    const missingKeyModel = ctx.t("missing key/model");
    const indexed = ctx.t("indexed");
    const integrationLine = (name: string, enabled: boolean, ready: boolean, missing: string): string =>
      ctx.formatCopy(ctx.t("{name}: {state} · {config}"), {
        name,
        state: enabled ? on : off,
        config: ready ? configured : missing
      });
    const lines = [
      integrationLine("Aria2", status.aria2.enabled, status.aria2.configured, missingEndpoint),
      integrationLine(
        "yt-dlp",
        status.ytDlp.enabled,
        status.ytDlp.configured,
        integrations.ytDlp.endpoint.length === 0 ? missingEndpoint : missingCredentials
      ),
      integrationLine("Bluesky", status.bluesky.enabled, status.bluesky.configured, missingCredentials),
      integrationLine("Mastodon", status.mastodon.enabled, status.mastodon.configured, missingCredentials),
      integrationLine("AI", status.ai.enabled, status.ai.configured, missingKeyModel),
      ctx.formatCopy(ctx.t("{name}: {state} · {count} {indexed}"), {
        name: "Semantic",
        state: status.semanticSearch.enabled ? on : off,
        count: status.semanticSearch.indexed,
        indexed
      })
    ];
    rows.push(ctx.dataRow("Integration status", lines.join("\n")));
  }

  if (ctx.options.recentIntegrationErrors) {
    const errors = ctx.options.recentIntegrationErrors();
    if (errors.length === 0) {
      rows.push(ctx.readonlyRow("Recent integration errors", "None recorded."));
    } else {
      const row = ctx.el("div", "av-row av-row-stack");
      row.dataset.avLabel = "Recent integration errors";
      const copy = ctx.el("span", "av-row-copy");
      copy.append(
        ctx.el("span", "av-row-label", ctx.t("Recent integration errors")),
        ctx.el("span", "av-row-description", ctx.t("The latest failed requests, from your action log."))
      );
      const list = ctx.el("div", "av-search-results");
      list.setAttribute("role", "list");
      for (const error of errors.slice(0, 8)) {
        const item = ctx.el("div", "av-search-hit");
        item.setAttribute("role", "listitem");
        item.append(
          ctx.el("span", "av-row-label", `${error.kind} · ${ctx.formatWhen(error.at)}`),
          ctx.el("span", "av-row-description", error.message.slice(0, 200))
        );
        list.append(item);
      }
      row.append(copy, list);
      rows.push(row);
    }
  }

  return rows;
}

export function buildBackupRows(ctx: PanelContext): HTMLElement[] {
  const rows: HTMLElement[] = [];

  // These branches appear only after a file has been selected, so keep their stable copy in
  // the panel manifest even though the extractor cannot click a native file picker.
  ctx.t("Redacted. Saved credentials will be kept.");
  ctx.t("Stops after the current part and undoes what was already restored.");
  ctx.t("Checks the backup and shows what would change. Nothing is written.");
  ctx.t("Puts the backup's data in place. If any part fails, everything goes back to how it was.");
  ctx.t("This file has no credentials. The ones already saved in this profile will be kept.");

  if (ctx.options.resetSettings) {
    rows.push(
      ctx.confirmActionRow(
        "Reset all preferences",
        "Puts every setting back to its default and clears saved keys and passwords. Your posts, notes, bookmarks and download history stay.",
        async () => {
          try {
            await ctx.options.resetSettings!();
            ctx.render();
            ctx.setStatus("Preferences reset to Aviary defaults.");
          } catch (error) {
            ctx.options.onError("Could not reset settings", error);
            ctx.setStatus("Couldn't reset settings.");
          }
        }
      )
    );
  }

  if (ctx.options.exportSettings) {
    rows.push(
      ctx.actionRow("Export settings", "Downloads your settings as JSON without your API keys or passwords, so the file is safe to share.", async () => {
        try {
          await ctx.options.exportSettings!();
          ctx.setStatus("Settings exported.");
        } catch (error) {
          ctx.options.onError("Could not export settings", error);
          ctx.setStatus("Couldn't export settings.");
        }
      })
    );
  }

  if (ctx.options.importSettings) {
    rows.push(
      ctx.textareaRow(
        "Import settings (JSON)",
        "Paste a settings file exported from Aviary, then choose Import. Redacted credentials keep the values already saved here.",
        [],
        async (lines) => {
          const payload = lines.join("\n");
          try {
            const report = await ctx.options.importSettings!(payload);
            if (report.applied) {
              ctx.render();
              // Show what the warning actually said — a bare count tells the user nothing.
              const [first, ...rest] = report.warnings;
              const extra = rest.length > 0
                ? ` ${ctx.localizedCopy("(+{count} more)", { count: rest.length })}`
                : "";
              ctx.setStatusCopy("Settings imported. {warning}", {
                warning: first ? `${first}${extra}` : ""
              });
            } else {
              ctx.setStatusCopy("Import failed: {errors}", { errors: report.errors.join("; ") });
            }
          } catch (error) {
            ctx.options.onError("Could not import settings", error);
            ctx.setStatus("Couldn't import settings.");
          }
        },
        "Import",
        "action",
        true
      )
    );
  }

  if (ctx.options.exportLibraryBackup) {
    rows.push(ctx.dataRow("Last backup", lastBackupText(ctx)));
    rows.push(
      ctx.actionRow(
        "Export full library backup",
        "One file with every profile in this browser, not only the open one. API keys and passwords are left out.",
        async () => {
          try {
            const result = await ctx.options.exportLibraryBackup!();
            ctx.setStatusCopy("Library backup downloaded: {filename} ({collections} collections, {bytes}).", {
              filename: result.filename,
              collections: result.collections,
              bytes: ctx.formatBytes(result.bytes)
            });
          } catch (error) {
            ctx.options.onError("Could not export full library backup", error);
            reportBackupFailure(ctx, error);
          }
        }
      )
    );
  }

  if (ctx.options.exportLibraryBackup) {
    rows.push(
      ctx.actionRow(
        "Export backup including credentials",
        "The same backup, plus the API keys and the WACZ signing identity saved in this browser. Anyone who opens the file can use them, so keep it somewhere you would keep a password.",
        async () => {
          try {
            const result = await ctx.options.exportLibraryBackup!({ includeCredentials: true });
            ctx.setStatusCopy(
              "Backup with credentials downloaded: {filename} ({collections} collections, {bytes}).",
              {
                filename: result.filename,
                collections: result.collections,
                bytes: ctx.formatBytes(result.bytes)
              }
            );
          } catch (error) {
            ctx.options.onError("Could not export full library backup", error);
            reportBackupFailure(ctx, error);
          }
        }
      )
    );
  }

  if (ctx.options.exportLibraryBackup) {
    rows.push(
      ctx.toggleRow(
        "Include raw responses in backups",
        "X's raw responses take the most room. Turn this off when a backup is too big. The posts in them are still backed up.",
        ctx.options.settings.export.backupRawResponses,
        async (checked) => {
          ctx.options.settings.export.backupRawResponses = checked;
          await ctx.save(checked ? "Backups include raw responses." : "Backups leave out raw responses.");
        }
      )
    );
    rows.push(
      ctx.toggleRow(
        "Remind me to back up",
        "Shows one message when 30 days have passed and 50 or more items aren't in a backup.",
        ctx.options.settings.export.backupReminder,
        async (checked) => {
          ctx.options.settings.export.backupReminder = checked;
          await ctx.save(checked ? "Backup reminder on." : "Backup reminder off.");
        }
      )
    );
  }

  if (ctx.options.previewLibraryRestore && ctx.options.restoreLibraryBackup) {
    const fileRow = ctx.el("div", "av-row av-row-stack");
    fileRow.dataset.avLabel = "Choose a library backup";
    const fileCopy = ctx.el("span", "av-row-copy");
    fileCopy.append(
      ctx.el("span", "av-row-label", ctx.t("Choose a library backup")),
      ctx.el(
        "span",
        "av-row-description",
        ctx.t("Pick a backup file. Aviary checks it and shows what would change before anything is restored.")
      )
    );
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.className = "av-file-input";
    fileInput.accept = ".json,application/json";
    fileInput.setAttribute("aria-label", ctx.t("Choose a library backup"));
    fileInput.addEventListener("change", () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      ctx.state.pendingLibraryBackupPayload = null;
      ctx.state.pendingLibraryBackupPreview = null;
      ctx.setStatus("Reading library backup…");
      void file
        .text()
        .then(async (payload) => {
          const preview = await ctx.options.previewLibraryRestore!(payload);
          ctx.state.pendingLibraryBackupPayload = payload;
          ctx.state.pendingLibraryBackupPreview = preview;
          ctx.render();
          ctx.setStatusCopy("Backup loaded: {collections} collections, {conflicts} changes.", {
            collections: preview.collections.length,
            conflicts: preview.conflictCount
          });
        })
        .catch((error: unknown) => {
          ctx.state.pendingLibraryBackupPayload = null;
          ctx.state.pendingLibraryBackupPreview = null;
          ctx.options.onError("Could not read library backup", error);
          ctx.setStatus("Couldn't read library backup.");
        })
        .finally(() => {
          fileInput.value = "";
        });
    });
    fileRow.append(fileCopy, fileInput);
    rows.push(fileRow);
  }

  const backupPreview = ctx.state.pendingLibraryBackupPreview;
  const backupPayload = ctx.state.pendingLibraryBackupPayload;
  if (backupPreview && backupPayload && ctx.options.restoreLibraryBackup) {
    rows.push(ctx.dataRow("Backup version", `v${backupPreview.schemaVersion} · ${ctx.formatWhen(backupPreview.createdAt)}`));
    rows.push(
      ctx.dataRow(
        "Backup collections",
        `${backupPreview.collections.length} · ${ctx.formatBytes(backupPreview.totalBytes)}`
      )
    );
    rows.push(
      ctx.dataRow(
        "Collection changes",
        backupPreview.collections
          .map((collection) => `${collection.label} v${collection.version}: ${collection.conflict}`)
          .join(" · ")
      )
    );
    if (backupPreview.credentialsRedacted) {
      rows.push(ctx.readonlyRow("Credentials", "Redacted. Saved credentials will be kept."));
    }
    if (backupPreview.warnings.length > 0) {
      rows.push(
        ctx.dataRow(
          "Backup warnings",
          backupPreview.warnings
            .map((warning) => backupWarning(ctx, warning))
            .join(" · ")
        )
      );
    }

    if (ctx.state.libraryRestoreRunning) {
      rows.push(
        ctx.actionRow(
          "Cancel restore",
          "Stops after the current part and undoes what was already restored.",
          async () => {
            ctx.state.libraryRestoreAbort?.abort();
            ctx.setStatus("Cancelling restore…");
          },
          "The restore couldn't be cancelled. It will stop at the end of the current collection on its own."
        )
      );
    } else {
      rows.push(
        ctx.actionRow(
          "Preview this restore",
          "Checks the backup and shows what would change. Nothing is written.",
          async () => {
            try {
              const result = await ctx.options.restoreLibraryBackup!(backupPayload, {
                dryRun: true,
                signal: new AbortController().signal
              });
              if (result.errors.length === 0) {
                ctx.setStatus("Preview complete. Nothing was changed.");
              } else {
                ctx.setStatusCopy("Preview failed: {errors}", { errors: result.errors.join("; ") });
              }
            } catch (error) {
              ctx.options.onError("Could not dry-run library restore", error);
              ctx.setStatus("Couldn't preview the restore.");
            }
          }
        )
      );
      rows.push(
        ctx.actionRow(
          "Restore this library backup",
          "Puts the backup's data in place. If any part fails, everything goes back to how it was.",
          async () => {
            ctx.state.libraryRestoreRunning = true;
            ctx.state.libraryRestoreAbort = new AbortController();
            ctx.render();
            try {
              const result = await ctx.options.restoreLibraryBackup!(backupPayload, {
                dryRun: false,
                signal: ctx.state.libraryRestoreAbort.signal
              });
              if (result.applied) {
                ctx.state.pendingLibraryBackupPayload = null;
                ctx.state.pendingLibraryBackupPreview = null;
                ctx.setStatusCopy("Library backup restored ({collections} collections). Reloading…", {
                  collections: result.restoredKeys.length
                });
              } else if (result.cancelled) {
                ctx.setStatus(
                  result.rolledBack ? "Restore cancelled. Your data is back the way it was." : "Restore cancelled."
                );
              } else {
                ctx.setStatusCopy("Restore failed: {errors}", { errors: result.errors.join("; ") });
              }
            } catch (error) {
              ctx.options.onError("Could not restore library backup", error);
              ctx.setStatus("Couldn't restore library backup.");
            } finally {
              ctx.state.libraryRestoreRunning = false;
              ctx.state.libraryRestoreAbort = null;
              ctx.render();
            }
          }
        )
      );
    }
  }

  if (ctx.options.getAuditSize) {
    rows.push(
      ctx.toggleRow(
        "Keep a local action log",
        "Records downloads, exports and settings changes on this device, so you can check what Aviary did. Turn it off and new entries stop. Old ones stay until you clear them.",
        ctx.options.settings.privacy.auditLog,
        async (value) => {
          ctx.options.settings.privacy.auditLog = value;
          await ctx.save(value ? "Action log on." : "Action log off.");
        }
      )
    );
    rows.push(ctx.dataRow("Logged actions", String(ctx.options.getAuditSize())));
  }

  if (ctx.options.clearAuditLog) {
    rows.push(
      ctx.restWhenEmpty(
        ctx.confirmActionRow("Clear action log", "Deletes every entry in the action log.", async () => {
          try {
            await ctx.options.clearAuditLog!();
            await ctx.save("Action log cleared.");
          } catch (error) {
            ctx.options.onError("Could not clear audit log", error);
            ctx.setStatus("Couldn't clear the action log.");
          }
        }),
        ctx.options.getAuditSize?.() === 0
      )
    );
  }

  return rows;
}

/** Rounded up, because these limits treat 0 as "block everything" and a small one must not read as it. */
function toKilobytes(bytes: number): number {
  return Math.ceil(bytes / 1000);
}

function lastBackupText(ctx: PanelContext): string {
  const status = ctx.options.getBackupStatus?.();
  if (status === undefined) return ctx.t("Checking…");
  if (status === null) return ctx.t("Couldn't read your saved data just now.");
  if (!status.lastAt) {
    return status.total === 0
      ? ctx.t("Never. Nothing is saved here yet.")
      : ctx.localizedCopy("Never · {count} items with no backup", { count: status.total });
  }
  const when = ctx.formatWhen(status.lastAt);
  return status.added === 0
    ? ctx.localizedCopy("{when} · Nothing added since", { when })
    : ctx.localizedCopy("{when} · {count} items added since", { when, count: status.added });
}

function backupWarning(ctx: PanelContext, warning: string): string {
  switch (warning) {
    case "This file has no credentials. The ones already saved in this profile will be kept.":
      return ctx.t("This file has no credentials. The ones already saved in this profile will be kept.");
    case "This file was made without raw responses. Restoring it removes the ones saved here.":
      return ctx.t("This file was made without raw responses. Restoring it removes the ones saved here.");
    default:
      return warning;
  }
}

function reportBackupFailure(ctx: PanelContext, error: unknown): void {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "unreadable") {
    ctx.setStatus("Couldn't read your saved data just now, so no backup was made. Try again in a moment.");
  } else if (code === "too-large" && ctx.options.settings.export.backupRawResponses) {
    ctx.setStatus("Couldn't make a backup: it's over the 100 MB limit. Turn off Include raw responses in backups, then try again.");
  } else if (code === "too-large") {
    ctx.setStatus("Couldn't make a backup: it's over the 100 MB limit even without raw responses. Lower Maximum records per job in Import & export, then try again.");
  } else {
    ctx.setStatus("Couldn't export full library backup.");
  }
}
