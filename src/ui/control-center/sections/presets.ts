import type { PanelContext } from "../panel-context.ts";

const COMMON_TASKS = [
  {
    title: "Make X quieter",
    description: "Hide ads, trends, suggestions, and navigation you don't use.",
    section: "layout"
  },
  {
    title: "Hide unwanted posts",
    description: "Filter by words, media, badges, or page.",
    section: "filtering"
  },
  {
    title: "Save photos and videos",
    description: "Choose quality, filenames, duplicate checks, and queue behavior.",
    section: "media"
  },
  {
    title: "Delete account activity",
    description: "Remove posts, replies, reposts, likes, or bookmarks.",
    section: "account"
  }
] as const;

export function buildPresetRows(ctx: PanelContext): HTMLElement[] {
  const rows: HTMLElement[] = [buildCommonTasks(ctx)];
  if (!ctx.options.listPresets || !ctx.options.applyPreset) {
    rows.push(ctx.readonlyRow("Ready-made setups", "Ready-made setups aren't available in this build."));
    return rows;
  }
  for (const preset of ctx.options.listPresets()) {
    const row = ctx.el("div", "av-row av-row-stack av-preset-card");
    row.dataset.avPreset = preset.id;
    row.dataset.avLabel = preset.label;
    const cardHeader = ctx.el("div", "av-preset-header");
    const copy = ctx.el("span", "av-row-copy");
    copy.append(
      ctx.el("span", "av-row-label", ctx.t(preset.label)),
      ctx.el("span", "av-row-description", ctx.t(preset.description))
    );
    cardHeader.append(ctx.presetIcon(preset.id), copy);

    const highlights = ctx.el("div", "av-preset-highlights");
    for (const highlight of preset.highlights ?? []) {
      const preview = ctx.el("div", "av-preset-highlight");
      preview.append(
        ctx.el("span", "av-preset-highlight-label", ctx.t(highlight.label)),
        ctx.el("span", "av-preset-highlight-value", ctx.t(highlight.value))
      );
      highlights.append(preview);
    }
    const apply = ctx.el("button", "av-button av-button-secondary", ctx.t("Apply")) as HTMLButtonElement;
    apply.type = "button";
    apply.addEventListener("click", () => {
      if (ctx.guardDraft()) return;
      apply.disabled = true;
      apply.setAttribute("aria-busy", "true");
      void ctx.options
        .applyPreset!(preset.id)
        .then((result) => {
          ctx.render();
          if (result.applied) {
            ctx.setStatusCopy("{preset} applied ({changes}).", {
              preset: ctx.t(preset.label),
              changes: result.changes.length
            });
          } else {
            ctx.setStatusCopy("{preset} is already applied.", { preset: ctx.t(preset.label) });
          }
        })
        .catch((error: unknown) => {
          ctx.options.onError("Could not apply preset", error);
          ctx.setStatus("That setup couldn't be applied.");
        })
        .finally(() => {
          apply.disabled = false;
          apply.removeAttribute("aria-busy");
        });
    });
    row.append(cardHeader);
    if (highlights.childElementCount > 0) {
      row.append(highlights);
    }
    row.append(apply);
    rows.push(row);
  }
  if (ctx.options.listLocales) {
    rows.push(
      ctx.selectRow(
        "Language",
        ctx.options.settings.i18n.locale,
        ctx.options.listLocales().map((entry) => [entry.code, entry.label] as [string, string]),
        async (value) => {
          ctx.options.settings.i18n.locale = value;
          const entry = ctx.options.listLocales?.().find((locale) => locale.code === value);
          await ctx.saveCopy("Language set to {locale}.", { locale: entry?.label ?? value });
        },
        "The language of this panel and of the buttons and messages Aviary adds to X.",
        false
      )
    );
  }
  return rows;
}

function buildCommonTasks(ctx: PanelContext): HTMLElement {
  const guide = ctx.el("div", "av-start-guide");
  guide.dataset.avLabel = "Common tasks";

  const list = ctx.el("div", "av-start-task-list");
  for (const task of COMMON_TASKS) {
    const item = ctx.el("button", "av-start-task") as HTMLButtonElement;
    item.type = "button";
    item.dataset.avOpenSection = task.section;
    const copy = ctx.el("span", "av-start-task-copy");
    copy.append(
      ctx.el("span", "av-start-task-title", ctx.t(task.title)),
      ctx.el("span", "av-start-task-description", ctx.t(task.description))
    );
    const chevron = ctx.el("span", "av-start-task-chevron");
    chevron.setAttribute("aria-hidden", "true");
    item.append(copy, chevron);
    item.addEventListener("click", () => ctx.openSection(task.section));
    list.append(item);
  }

  guide.append(list);
  return guide;
}
