import {
  ACCOUNT_CLEANUP_CATEGORIES,
  ACCOUNT_CLEANUP_CATEGORY_DEFINITIONS,
  ACCOUNT_CLEANUP_KEEP_IDS_LIMIT,
  ACCOUNT_CLEANUP_TEXT_PATTERN_LIMIT,
  compileAccountCleanupTextPattern,
  defaultAccountCleanupCategories,
  formatAccountCleanupCopy,
  parseAccountCleanupKeepList,
  localizeAccountCleanupValues,
  type AccountCleanupArchiveOutcome,
  type AccountCleanupCommandResult,
  type AccountCleanupRun,
  type AccountCleanupStartOptions,
  type AccountCleanupStatus
} from "../../../features/account-cleanup/state.ts";
import type { PanelContext } from "../panel-context.ts";

/** Posts that came back, listed this many at a time. */
const CAME_BACK_PAGE = 200;

export function buildAccountCleanupRows(ctx: PanelContext): HTMLElement[] {
  const status = ctx.options.getAccountCleanupStatus?.();
  const run = status?.run ?? null;
  const selectedPlan = ACCOUNT_CLEANUP_CATEGORIES.filter(
    (category) => ctx.state.accountCleanupCategories[category]
  );
  const hasSelection = selectedPlan.length > 0;
  const activeJob = run?.status === "running" || run?.status === "paused" || run?.status === "blocked";

  return [
    categoryPicker(ctx, activeJob),
    actionWorkspace(ctx, {
      activeJob,
      activeHandle: status?.activeHandle ?? null,
      hasSelection,
      run,
      runStatus: run?.status ?? null,
      statusText: status?.copy
        ? formatAccountCleanupCopy(status.copy, ctx.t)
        : ctx.t(status?.message ?? "Delete X activity is still loading.")
    }),
    ...(activeJob ? [] : deletedPostsCheck(ctx, status)),
    advancedOptions(ctx, activeJob)
  ];
}

/**
 * "Check again": how many deletions are on record for the signed-in account, the posts a check
 * found back on the profile, and the buttons that check again or clear the record.
 */
function deletedPostsCheck(ctx: PanelContext, status: AccountCleanupStatus | undefined): HTMLElement[] {
  const handle = status?.activeHandle ?? null;
  const recorded = status?.deletedOnRecord ?? 0;
  const check = status?.deletedCheck ?? null;
  if (!handle || (recorded === 0 && !check)) return [];
  const group = ctx.el("div", "av-row av-row-stack av-cleanup-recheck");
  group.dataset.avLabel = "Check again";
  group.append(
    ctx.el("span", "av-row-label", ctx.t("Check again")),
    ctx.el("span", "av-row-description", ctx.t("Check again reads your posts and replies and lists any that came back.")),
    ctx.el(
      "span",
      "av-row-description",
      ctx.localizedCopy("{count} posts and replies deleted on @{handle} are on record here.", { count: recorded, handle })
    )
  );
  if (check && check.cameBack.length > 0) {
    const list = ctx.el("ul", "av-cleanup-archive-list");
    // Shown a page at a time, so a long list never slows the panel, and every post stays reachable.
    const more = ctx.el("button", "av-button av-button-secondary");
    more.type = "button";
    let shown = 0;
    const showNext = (): void => {
      for (const id of check.cameBack.slice(shown, shown + CAME_BACK_PAGE)) {
        const item = ctx.el("li", "av-row-description");
        const link = ctx.el("a", "", id);
        link.href = `https://x.com/${encodeURIComponent(handle)}/status/${id}`;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        item.append(link);
        list.append(item);
      }
      shown = Math.min(check.cameBack.length, shown + CAME_BACK_PAGE);
      const left = check.cameBack.length - shown;
      more.hidden = left === 0;
      more.textContent = ctx.localizedCopy("Show {count} more", { count: Math.min(left, CAME_BACK_PAGE) });
    };
    more.addEventListener("click", showNext);
    showNext();
    group.append(list, more);
  }
  const busy = status?.runningInThisTab === true;
  const buttons = ctx.el("div", "av-cleanup-buttons");
  const again = ctx.button("Check again", "av-button av-button-secondary");
  again.type = "button";
  again.disabled = busy || recorded === 0 || !ctx.options.checkDeletedPostsAgain;
  const clear = ctx.button("Clear record", "av-button av-button-secondary");
  clear.type = "button";
  clear.disabled = busy || recorded === 0 || !ctx.options.clearDeletedPostsRecord;
  again.addEventListener("click", () => {
    clear.disabled = true;
    setPendingButton(again, ctx.t("Checking…"));
    void runCommand(ctx, "Checking your posts and replies for deleted ones that came back…", () =>
      invoke(ctx.options.checkDeletedPostsAgain)
    );
  });
  clear.addEventListener("click", () => {
    again.disabled = true;
    setPendingButton(clear, ctx.t("Clearing…"));
    void runCommand(ctx, "Clearing…", () => invoke(ctx.options.clearDeletedPostsRecord));
  });
  buttons.append(again, clear);
  group.append(buttons);
  return [group];
}

function categoryPicker(ctx: PanelContext, disabled: boolean): HTMLElement {
  const fieldset = ctx.el("fieldset", "av-row av-row-stack av-cleanup-categories");
  fieldset.dataset.avLabel = "What to delete";
  const legend = ctx.el("legend", "av-row-label", ctx.t("What to delete"));
  const description = ctx.el(
    "span",
    "av-row-description",
    ctx.t("Selected activity is removed in this order: bookmarks, likes, reposts, replies, posts.")
  );
  const choices = ctx.el("div", "av-cleanup-category-grid");
  for (const category of ACCOUNT_CLEANUP_CATEGORIES) {
    const definition = ACCOUNT_CLEANUP_CATEGORY_DEFINITIONS[category];
    const choice = ctx.el("label", "av-cleanup-category");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = ctx.state.accountCleanupCategories[category];
    input.disabled = disabled;
    input.addEventListener("change", () => {
      ctx.state.accountCleanupCategories[category] = input.checked;
      ctx.render();
    });
    const copy = ctx.el("span", "av-cleanup-category-copy");
    copy.append(
      ctx.el("strong", "av-cleanup-category-title", ctx.t(definition.label)),
      ctx.el("span", "av-cleanup-category-description", ctx.t(definition.description))
    );
    choice.append(input, copy);
    choices.append(choice);
  }
  fieldset.append(legend, description, choices);
  return fieldset;
}

function pacingRow(ctx: PanelContext, disabled: boolean): HTMLElement {
  const row = ctx.selectRow(
    "Speed",
    ctx.state.accountCleanupPacing,
    [
      ["careful", "Careful"],
      ["balanced", "Balanced"],
      ["brisk", "Brisk"]
    ],
    async (value) => {
      if (value === "careful" || value === "balanced" || value === "brisk") {
        ctx.state.accountCleanupPacing = value;
      }
    },
    "Adds a randomized delay between account actions and longer rests after each batch.",
    true,
    "action"
  );
  const select = row.querySelector<HTMLSelectElement>("select");
  if (select) select.disabled = disabled;
  return row;
}

let cleanupFieldErrorSeq = 0;

function attachCleanupNumberValidation(
  ctx: PanelContext,
  row: HTMLElement,
  input: HTMLInputElement,
  max: number
): void {
  const err = ctx.el("span", "av-field-error");
  err.id = `av-cleanup-field-error-${++cleanupFieldErrorSeq}`;
  err.hidden = true;
  row.append(err);
  input.addEventListener("input", () => {
    const valid = input.checkValidity();
    const existing = (input.getAttribute("aria-describedby") ?? "")
      .split(/\s+/)
      .filter((token) => token.length > 0 && token !== err.id);
    if (valid) {
      input.removeAttribute("aria-invalid");
      if (existing.length > 0) input.setAttribute("aria-describedby", existing.join(" "));
      else input.removeAttribute("aria-describedby");
      err.textContent = "";
      err.hidden = true;
    } else {
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", [...existing, err.id].join(" "));
      err.textContent = ctx.localizedCopy("Enter a whole number between {min} and {max}.", { min: 0, max });
      err.hidden = false;
    }
  });
}

function actionLimitRow(ctx: PanelContext, disabled: boolean): HTMLElement {
  const row = ctx.el("label", "av-row");
  row.dataset.avLabel = "Actions per batch";
  const copy = ctx.el("span", "av-row-copy");
  copy.append(
    ctx.el("span", "av-row-label", ctx.t("Actions per batch")),
    ctx.el("span", "av-row-description", ctx.t("Pauses after this many matches. Use 0 for no limit. Resume starts a fresh batch."))
  );
  const input = document.createElement("input");
  input.type = "number";
  input.className = "av-cleanup-number";
  input.min = "0";
  input.max = "100000";
  input.step = "1";
  input.required = true;
  input.value = String(ctx.state.accountCleanupMaxActions);
  input.disabled = disabled;
  input.setAttribute("aria-label", ctx.t("Actions per batch"));
  input.addEventListener("input", () => {
    if (!input.checkValidity()) return;
    const numeric = Number(input.value);
    if (Number.isFinite(numeric)) {
      ctx.state.accountCleanupMaxActions = Math.min(100_000, Math.max(0, Math.trunc(numeric)));
    }
  });
  row.append(copy, input);
  attachCleanupNumberValidation(ctx, row, input, 100_000);
  return row;
}

function advancedOptions(ctx: PanelContext, disabled: boolean): HTMLElement {
  const details = ctx.el("details", "av-cleanup-advanced") as HTMLDetailsElement;
  details.dataset.avLabel = "Advanced options";
  details.open = ctx.state.accountCleanupAdvancedOpen;
  details.addEventListener("toggle", () => {
    ctx.state.accountCleanupAdvancedOpen = details.open;
  });
  const summary = ctx.el("summary", "av-cleanup-advanced-summary");
  const copy = ctx.el("span", "av-cleanup-advanced-copy");
  copy.append(
    ctx.el("strong", "av-cleanup-advanced-title", ctx.t("Advanced options")),
    ctx.el(
      "span",
      "av-cleanup-advanced-description",
      ctx.t("Save local copies before deleting, keep selected posts, or adjust speed and batch size.")
    )
  );
  summary.append(copy);
  const body = ctx.el("div", "av-cleanup-advanced-body");
  body.append(
    archiveBeforeDeleteRow(ctx, disabled),
    minAgeDaysRow(ctx, disabled),
    keepMinLikesRow(ctx, disabled),
    keepMinRepostsRow(ctx, disabled),
    keepPinnedRow(ctx, disabled),
    textPatternRow(ctx, disabled),
    textMatchRow(ctx, disabled),
    keepListRow(ctx, disabled),
    pacingRow(ctx, disabled),
    actionLimitRow(ctx, disabled)
  );
  details.append(summary, body);
  return details;
}

function cleanupToggleRow(
  ctx: PanelContext,
  label: string,
  description: string,
  checked: boolean,
  disabled: boolean,
  onChange: (checked: boolean) => void
): HTMLElement {
  const row = ctx.el("label", "av-row");
  row.dataset.avLabel = label;
  const copy = ctx.el("span", "av-row-copy");
  copy.append(
    ctx.el("span", "av-row-label", ctx.t(label)),
    ctx.el("span", "av-row-description", ctx.t(description))
  );
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = checked;
  input.disabled = disabled;
  input.addEventListener("change", () => {
    onChange(input.checked);
  });
  const toggleControl = ctx.el("span", "av-toggle-control");
  const toggle = ctx.el("span", "av-toggle");
  toggle.setAttribute("aria-hidden", "true");
  toggleControl.append(input, toggle);
  row.append(copy, toggleControl);
  return row;
}

function cleanupNumberRow(
  ctx: PanelContext,
  label: string,
  description: string,
  value: number,
  max: number,
  disabled: boolean,
  onChange: (value: number) => void
): HTMLElement {
  const row = ctx.el("label", "av-row");
  row.dataset.avLabel = label;
  const copy = ctx.el("span", "av-row-copy");
  copy.append(
    ctx.el("span", "av-row-label", ctx.t(label)),
    ctx.el("span", "av-row-description", ctx.t(description))
  );
  const input = document.createElement("input");
  input.type = "number";
  input.className = "av-cleanup-number";
  input.min = "0";
  input.max = String(max);
  input.step = "1";
  input.required = true;
  input.value = String(value);
  input.disabled = disabled;
  input.setAttribute("aria-label", ctx.t(label));
  input.addEventListener("input", () => {
    if (!input.checkValidity()) return;
    const numeric = Number(input.value);
    if (Number.isFinite(numeric)) {
      onChange(Math.min(max, Math.max(0, Math.trunc(numeric))));
    }
  });
  row.append(copy, input);
  attachCleanupNumberValidation(ctx, row, input, max);
  return row;
}

function archiveBeforeDeleteRow(ctx: PanelContext, disabled: boolean): HTMLElement {
  return cleanupToggleRow(
    ctx,
    "Save a local copy before deleting",
    "Copies each post or reply to Saved posts, in the folder Deleted by cleanup, before deleting it. A post that can't be copied isn't deleted.",
    ctx.state.accountCleanupArchiveBeforeDelete,
    disabled,
    (checked) => {
      ctx.state.accountCleanupArchiveBeforeDelete = checked;
    }
  );
}

function minAgeDaysRow(ctx: PanelContext, disabled: boolean): HTMLElement {
  return cleanupNumberRow(
    ctx,
    "Only items older than (days)",
    "Keep newer activity. Use 0 for any age. Likes and bookmarks use this rule only where X shows a date.",
    ctx.state.accountCleanupKeepRules.minAgeDays,
    36_500,
    disabled,
    (value) => {
      ctx.state.accountCleanupKeepRules.minAgeDays = value;
    }
  );
}

function keepMinLikesRow(ctx: PanelContext, disabled: boolean): HTMLElement {
  return cleanupNumberRow(
    ctx,
    "Keep posts with at least this many likes",
    "Applies to posts, replies, and reposts. Use 0 to disable.",
    ctx.state.accountCleanupKeepRules.minLikes,
    100_000_000,
    disabled,
    (value) => {
      ctx.state.accountCleanupKeepRules.minLikes = value;
    }
  );
}

function keepMinRepostsRow(ctx: PanelContext, disabled: boolean): HTMLElement {
  return cleanupNumberRow(
    ctx,
    "Keep posts with at least this many reposts",
    "Applies to posts, replies, and reposts. Use 0 to disable.",
    ctx.state.accountCleanupKeepRules.minReposts,
    100_000_000,
    disabled,
    (value) => {
      ctx.state.accountCleanupKeepRules.minReposts = value;
    }
  );
}

function keepPinnedRow(ctx: PanelContext, disabled: boolean): HTMLElement {
  return cleanupToggleRow(
    ctx,
    "Keep my pinned post",
    "Skips your pinned post when cleaning posts, replies, or reposts.",
    ctx.state.accountCleanupKeepRules.keepPinned,
    disabled,
    (checked) => {
      ctx.state.accountCleanupKeepRules.keepPinned = checked;
    }
  );
}

/**
 * Shows `message` under a cleanup field and marks it invalid, or clears both. The field's
 * custom validity is what the Run button checks, so an error here also blocks the start.
 */
function setCleanupFieldError(
  field: HTMLInputElement | HTMLTextAreaElement,
  err: HTMLElement,
  message: string
): void {
  field.setCustomValidity(message);
  const others = (field.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .filter((token) => token.length > 0 && token !== err.id);
  if (message) {
    field.setAttribute("aria-invalid", "true");
    field.setAttribute("aria-describedby", [...others, err.id].join(" "));
  } else {
    field.removeAttribute("aria-invalid");
    if (others.length > 0) field.setAttribute("aria-describedby", others.join(" "));
    else field.removeAttribute("aria-describedby");
  }
  err.textContent = message;
  err.hidden = !message;
}

function cleanupFieldError(ctx: PanelContext, row: HTMLElement): HTMLElement {
  const err = ctx.el("span", "av-field-error");
  err.id = `av-cleanup-field-error-${++cleanupFieldErrorSeq}`;
  err.hidden = true;
  row.append(err);
  return err;
}

function textPatternRow(ctx: PanelContext, disabled: boolean): HTMLElement {
  const label = "Text to match";
  const row = ctx.el("label", "av-row av-row-stack");
  row.dataset.avLabel = label;
  const copy = ctx.el("span", "av-row-copy");
  copy.append(
    ctx.el("span", "av-row-label", ctx.t(label)),
    ctx.el(
      "span",
      "av-row-description",
      ctx.t("Words or phrases, separated by commas, found anywhere in a post's text. For a regular expression, put it between slashes, like /giveaway|contest/i. Leave it empty to turn the rule off.")
    )
  );
  const input = document.createElement("input");
  input.type = "text";
  input.className = "av-text-input av-cleanup-validated";
  input.maxLength = ACCOUNT_CLEANUP_TEXT_PATTERN_LIMIT;
  input.spellcheck = false;
  input.autocomplete = "off";
  input.value = ctx.state.accountCleanupKeepRules.textPattern;
  input.disabled = disabled;
  input.setAttribute("aria-label", ctx.t(label));
  row.append(copy, input);
  const err = cleanupFieldError(ctx, row);
  const validate = (): void => {
    const compiled = compileAccountCleanupTextPattern(input.value);
    setCleanupFieldError(
      input,
      err,
      compiled && !compiled.ok ? ctx.t("This isn't a valid regular expression. Check the slashes and brackets, or use plain words.") : ""
    );
  };
  input.addEventListener("input", () => {
    ctx.state.accountCleanupKeepRules.textPattern = input.value;
    validate();
  });
  validate();
  return row;
}

function textMatchRow(ctx: PanelContext, disabled: boolean): HTMLElement {
  const row = ctx.selectRow(
    "Text rule",
    ctx.state.accountCleanupKeepRules.textMatch,
    [
      ["only", "Only delete items that match"],
      ["keep", "Keep items that match"]
    ],
    async (value) => {
      if (value === "only" || value === "keep") ctx.state.accountCleanupKeepRules.textMatch = value;
    },
    "Applies to every selected category. A post Aviary can't read the text of is kept.",
    true,
    "action"
  );
  const select = row.querySelector<HTMLSelectElement>("select");
  if (select) select.disabled = disabled;
  return row;
}

function keepListRow(ctx: PanelContext, disabled: boolean): HTMLElement {
  const label = "Never delete these posts";
  const row = ctx.el("label", "av-row av-row-stack");
  row.dataset.avLabel = label;
  const copy = ctx.el("span", "av-row-copy");
  copy.append(
    ctx.el("span", "av-row-label", ctx.t(label)),
    ctx.el(
      "span",
      "av-row-description",
      ctx.localizedCopy(
        "Paste post links or IDs, one per line, up to {max}. These are kept whatever the other rules say.",
        { max: ACCOUNT_CLEANUP_KEEP_IDS_LIMIT }
      )
    )
  );
  const textarea = document.createElement("textarea");
  textarea.className = "av-textarea av-cleanup-validated";
  textarea.rows = 3;
  textarea.spellcheck = false;
  textarea.value = ctx.state.accountCleanupKeepListDraft ?? ctx.state.accountCleanupKeepRules.keepIds.join("\n");
  textarea.disabled = disabled;
  textarea.setAttribute("aria-label", ctx.t(label));
  row.append(copy, textarea);
  const err = cleanupFieldError(ctx, row);
  const validate = (): void => {
    const parsed = parseAccountCleanupKeepList(textarea.value);
    if ("badLine" in parsed) {
      setCleanupFieldError(textarea, err, ctx.localizedCopy("Line {line} isn't a post link or ID.", { line: parsed.badLine }));
      return;
    }
    if (parsed.ids.length > ACCOUNT_CLEANUP_KEEP_IDS_LIMIT) {
      setCleanupFieldError(
        textarea,
        err,
        ctx.localizedCopy("The list can hold up to {max} posts.", { max: ACCOUNT_CLEANUP_KEEP_IDS_LIMIT })
      );
      return;
    }
    setCleanupFieldError(textarea, err, "");
    ctx.state.accountCleanupKeepRules.keepIds = parsed.ids;
  };
  textarea.addEventListener("input", () => {
    ctx.state.accountCleanupKeepListDraft = textarea.value;
    validate();
  });
  validate();
  return row;
}

function actionWorkspace(ctx: PanelContext, input: {
  activeJob: boolean;
  activeHandle: string | null;
  hasSelection: boolean;
  run: AccountCleanupRun | null;
  runStatus: "running" | "paused" | "blocked" | "complete" | "stopped" | null;
  statusText: string;
}): HTMLElement {
  const workspace = ctx.el("div", "av-cleanup-workspace");
  workspace.dataset.avLabel = "Run";

  const status = input.run
    ? `${input.statusText} ${describeTotals(ctx, input.run)}`
    : input.activeHandle
      ? ctx.localizedCopy("Ready to run on @{handle}.", { handle: input.activeHandle })
      : ctx.t("Sign in to X before running.");
  const needsSelection = !input.activeJob && !input.hasSelection;
  // "Ready to run" beside a disabled Run contradicts the hint below it, so it waits for a choice.
  if (!(needsSelection && !input.run && input.activeHandle)) {
    workspace.append(ctx.el("span", "av-cleanup-guidance", status));
  }
  if (needsSelection) {
    const hint = ctx.el(
      "span",
      "av-cleanup-guidance av-cleanup-selection-hint",
      ctx.t("Select at least one kind of activity to enable Run.")
    );
    hint.id = "av-cleanup-selection-hint";
    workspace.append(hint);
  }
  // X's automation rules require bulk-delete tools to say this plainly, so it stays on the page in
  // every state rather than appearing only in a prompt.
  workspace.append(ctx.el(
    "span",
    "av-cleanup-guidance av-cleanup-irreversible",
    ctx.t("Deleted posts and replies can't be restored. Aviary can't bring back removed likes, reposts or bookmarks.")
  ));
  // The same rules list scripting X's website among the things not to do, with suspension as the
  // penalty, and a cleanup is exactly that. The quote is X's own wording.
  workspace.append(ctx.el(
    "span",
    "av-cleanup-guidance av-cleanup-suspension",
    ctx.t("X’s rules forbid scripting its website and warn that it “may result in the permanent suspension of your account”, so a cleanup can get your account suspended.")
  ));

  if (
    input.run?.status === "complete" &&
    input.run.settings.mode === "cleanup" &&
    input.run.unreachablePostCount !== null &&
    input.run.unreachablePostCount > 0
  ) {
    const beforeAfter =
      input.run.profilePostCountBefore !== null && input.run.profilePostCountAfter !== null
        ? ` (${input.run.profilePostCountBefore} → ${input.run.profilePostCountAfter})`
        : "";
    workspace.append(
      ctx.el(
        "span",
        "av-cleanup-guidance av-cleanup-unreachable",
        `${ctx.localizedCopy(
          "Profile still shows {count} posts unreachable from the timeline. Import your archive in the X archive section to finish older posts by ID.",
          { count: input.run.unreachablePostCount }
        )}${beforeAfter}`
      )
    );
  }

  const archiveOutcomeEntries = Object.entries(input.run?.archiveOutcomes ?? {});
  if (archiveOutcomeEntries.length > 0) {
    const counts: Record<AccountCleanupArchiveOutcome, number> = {
      deleted: 0,
      already_gone: 0,
      kept: 0,
      failed: 0,
      skipped: 0
    };
    for (const [, outcome] of archiveOutcomeEntries) {
      counts[outcome] += 1;
    }
    const summaryText = ctx.localizedCopy(
      "Archive pass: {deleted} deleted · {gone} already gone · {kept} kept · {skipped} skipped · {failed} failed.",
      {
        deleted: Math.max(counts.deleted, input.run?.archiveDeletedCount ?? 0),
        gone: counts.already_gone,
        kept: counts.kept,
        skipped: counts.skipped,
        failed: counts.failed
      }
    );
    const details = ctx.el("details", "av-cleanup-archive-outcomes");
    details.append(ctx.el("summary", "av-cleanup-guidance", summaryText));
    const outcomeLabels: Record<string, string> = {
      deleted: ctx.t("deleted"),
      already_gone: ctx.t("already gone"),
      kept: ctx.t("kept"),
      skipped: ctx.t("skipped"),
      failed: ctx.t("failed")
    };
    const list = ctx.el("ul", "av-cleanup-archive-list");
    for (const [id, outcome] of archiveOutcomeEntries.slice(-200)) {
      list.append(ctx.el("li", "av-row-description", `${id}: ${outcomeLabels[outcome] ?? outcome}`));
    }
    details.append(list);
    workspace.append(details);
  }

  const controls = ctx.el("div", "av-cleanup-buttons");
  const activeButtons: HTMLButtonElement[] = [];
  const disableActiveControls = (): void => {
    for (const btn of activeButtons) btn.disabled = true;
  };
  if (input.runStatus === "running") {
    const pause = ctx.button("Pause", "av-button av-button-secondary");
    pause.type = "button";
    pause.disabled = !ctx.options.pauseAccountCleanup;
    activeButtons.push(pause);
    pause.addEventListener("click", () => {
      disableActiveControls();
      setPendingButton(pause, ctx.t("Pausing deletion…"));
      void runCommand(ctx, "Pausing deletion…", () => invoke(ctx.options.pauseAccountCleanup));
    });
    controls.append(pause);
  }
  if (input.runStatus === "paused" || input.runStatus === "blocked") {
    const resume = ctx.button("Resume", "av-button av-button-secondary");
    resume.type = "button";
    resume.disabled = !ctx.options.resumeAccountCleanup;
    activeButtons.push(resume);
    resume.addEventListener("click", () => {
      disableActiveControls();
      setPendingButton(resume, ctx.t("Resuming deletion…"));
      void runCommand(ctx, "Resuming deletion…", () => invoke(ctx.options.resumeAccountCleanup));
    });
    controls.append(resume);
  }
  if (input.activeJob) {
    const stop = ctx.button("Stop", "av-button av-button-secondary");
    stop.type = "button";
    stop.disabled = !ctx.options.stopAccountCleanup;
    activeButtons.push(stop);
    stop.addEventListener("click", () => {
      disableActiveControls();
      setPendingButton(stop, ctx.t("Stopping deletion…"));
      void runCommand(ctx, "Stopping deletion…", () => invoke(ctx.options.stopAccountCleanup));
    });
    controls.append(stop);
  }

  if (input.activeJob) {
    workspace.append(controls);
    return workspace;
  }

  const validateCleanupFields = (): boolean => {
    const sectionRoot = workspace.closest(".av-section");
    const fields = sectionRoot
      ? Array.from(sectionRoot.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
        "input.av-cleanup-number, .av-cleanup-validated"
      ))
      : [];
    const firstInvalid = fields.find((field) => !field.checkValidity());
    if (!firstInvalid) return true;
    const advanced = firstInvalid.closest<HTMLDetailsElement>("details.av-cleanup-advanced");
    if (advanced) advanced.open = true;
    firstInvalid.dispatchEvent(new Event("input", { bubbles: true }));
    firstInvalid.focus({ preventScroll: true });
    firstInvalid.reportValidity();
    return false;
  };

  let archiveRun: HTMLButtonElement | undefined;
  const run = ctx.button("Run", "av-button av-button-danger av-cleanup-primary-action");
  run.type = "button";
  run.dataset.avCleanupPrimary = "1";
  run.disabled = !input.activeHandle || !input.hasSelection || !ctx.options.startAccountCleanup;
  if (needsSelection) run.setAttribute("aria-describedby", "av-cleanup-selection-hint");
  run.addEventListener("click", () => {
    if (!validateCleanupFields()) return;
    if (archiveRun) archiveRun.disabled = true;
    setPendingButton(run, ctx.t("Starting deletion…"));
    void runCommand(ctx, "Starting deletion…", async () => {
      const result = await ctx.options.startAccountCleanup?.(startOptions(ctx));
      return result ?? { ok: false, reason: "not_ready" };
    });
  });
  controls.append(run);
  const archiveIds = input.activeHandle ? (ctx.options.getCleanupArchiveIds?.(input.activeHandle) ?? []) : [];
  if (archiveIds.length > 0 && ctx.options.startAccountCleanup) {
    archiveRun = ctx.button("Finish remaining from X archive", "av-button av-button-secondary");
    archiveRun.type = "button";
    archiveRun.addEventListener("click", () => {
      if (!validateCleanupFields()) return;
      run.disabled = true;
      setPendingButton(archiveRun!, ctx.t("Starting deletion…"));
      void runCommand(ctx, "Starting deletion…", async () => {
        const result = await ctx.options.startAccountCleanup?.({
          ...startOptions(ctx),
          categories: defaultAccountCleanupCategories(),
          archiveIds
        });
        return result ?? { ok: false, reason: "not_ready" };
      });
    });
    controls.append(archiveRun);
  }
  workspace.append(controls);
  return workspace;
}

function setPendingButton(button: HTMLButtonElement, label: string): void {
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  button.textContent = label;
}

function startOptions(ctx: PanelContext): AccountCleanupStartOptions {
  return {
    categories: { ...ctx.state.accountCleanupCategories },
    pacing: ctx.state.accountCleanupPacing,
    maxActions: ctx.state.accountCleanupMaxActions,
    archiveBeforeDelete: ctx.state.accountCleanupArchiveBeforeDelete,
    keepRules: {
      ...ctx.state.accountCleanupKeepRules,
      keepIds: [...ctx.state.accountCleanupKeepRules.keepIds]
    }
  };
}

async function runCommand(
  ctx: PanelContext,
  pendingMessage: string,
  command: () => Promise<AccountCleanupCommandResult>
): Promise<void> {
  ctx.setStatus(pendingMessage);
  try {
    const result = await command();
    const status = ctx.options.getAccountCleanupStatus?.();
    if (status?.copy) ctx.setStatusCopy(status.copy.text, localizeAccountCleanupValues(status.copy, ctx.t));
    else ctx.setStatus(status?.message ?? (result.ok ? "Deletion updated." : "Deletion command failed."));
    ctx.render();
  } catch (error) {
    ctx.options.onError("Deletion command failed", error);
    ctx.setStatus("Deletion command failed.");
    ctx.render();
  }
}

function invoke(
  command: (() => Promise<AccountCleanupCommandResult>) | undefined
): Promise<AccountCleanupCommandResult> {
  return command?.() ?? Promise.resolve({ ok: false, reason: "not_ready" });
}

function describeTotals(ctx: PanelContext, run: AccountCleanupRun): string {
  return run.plan.map((category) => {
    const stats = run.stats[category];
    const count = run.settings.mode === "preview" ? stats.previewed : stats.completed;
    const kept = stats.kept ?? 0;
    const label = ctx.t(ACCOUNT_CLEANUP_CATEGORY_DEFINITIONS[category].label);
    return kept > 0
      ? `${label} ${count} (${ctx.localizedCopy("{count} kept", { count: kept })})`
      : `${label} ${count}`;
  }).join(" · ");
}
