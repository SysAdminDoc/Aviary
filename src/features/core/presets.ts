import { cloneSettings, normalizeSettings, type AviarySettings } from "../../platform/settings.ts";

export type PresetId =
  | "quiet-reader"
  | "media-archivist"
  | "creator"
  | "researcher"
  | "classic"
  | "minimal";

export interface PresetDefinition {
  id: PresetId;
  label: string;
  description: string;
  highlights: PresetHighlight[];
  overrides: PresetOverrides;
}

export interface PresetHighlight {
  label: string;
  value: string;
}

export type PresetOverrides = Partial<{
  appearance: Partial<AviarySettings["appearance"]>;
  layout: Partial<AviarySettings["layout"]>;
  filter: Partial<AviarySettings["filter"]>;
  media: Partial<AviarySettings["media"]>;
  export: Partial<AviarySettings["export"]>;
  links: Partial<AviarySettings["links"]>;
  composer: Partial<AviarySettings["composer"]>;
  accessibility: Partial<AviarySettings["accessibility"]>;
  jobs: Partial<AviarySettings["jobs"]>;
  privacy: Partial<AviarySettings["privacy"]>;
  diagnostics: Partial<AviarySettings["diagnostics"]>;
  i18n: Partial<AviarySettings["i18n"]>;
}>;

export const PRESETS: PresetDefinition[] = [
  {
    id: "quiet-reader",
    label: "Quiet Reader",
    description: "A compact Dim theme with no trends, counts or divider lines. Premium posts fade back.",
    highlights: [
      { label: "Hide right sidebar", value: "On" },
      { label: "Suppress hover previews", value: "On" },
      { label: "Hide engagement counts", value: "On" },
      { label: "Theme", value: "Dim" }
    ],
    overrides: {
      appearance: { theme: "dim", denseMode: true, hideCounts: true, hideBorders: true },
      layout: {
        hideRightSidebar: true,
        hideTrends: true,
        hideGrok: true,
        suppressHoverPreviews: true,
        autoExpandPostText: true,
        restoreTimelinePosition: true
      },
      filter: { enabled: true, premiumRule: "dim", hideGrokReplies: true },
      links: { expandTco: true, cleanShareButtons: true }
    }
  },
  {
    id: "media-archivist",
    label: "Media Archivist",
    description: "Original-quality downloads with steady file names, no repeats, and media stacked one per row.",
    highlights: [
      { label: "Prefer original quality", value: "On" },
      { label: "Media layout", value: "Stacked" },
      { label: "Show download buttons", value: "On" }
    ],
    overrides: {
      appearance: { theme: "lightsOut" },
      media: {
        buttons: true,
        copyMediaLinks: true,
        preferOriginalImages: true,
        downloadHistory: true,
        layout: "stacked"
      },
      filter: { enabled: false }
    }
  },
  {
    id: "creator",
    label: "Creator",
    description: "Writer mode with the sidebar and trends hidden, and clean links when you share.",
    highlights: [
      { label: "Writer mode", value: "On" },
      { label: "Hide trends", value: "On" },
      { label: "Media layout", value: "Strict grid" }
    ],
    overrides: {
      appearance: { theme: "midnight" },
      layout: { hideRightSidebar: true, hideTrends: true, hideGrok: true, writerMode: true },
      media: { layout: "grid" },
      links: { cleanShareButtons: true, expandTco: true }
    }
  },
  {
    id: "researcher",
    label: "Researcher",
    description: "Collects posts as you scroll and exports JSON, CSV, HTML and Markdown with X's raw responses.",
    highlights: [
      { label: "Capture visible posts", value: "On" },
      { label: "Keep X's raw responses", value: "On" },
      { label: "Export formats", value: "JSON, CSV, HTML, Markdown" }
    ],
    overrides: {
      filter: { enabled: false },
      export: {
        enabled: true,
        formats: ["json", "csv", "html", "markdown"],
        preserveRawPayloads: true,
        autoDiscoverQueryIds: true
      },
      media: { layout: "default" },
      links: { cleanShareButtons: true }
    }
  },
  {
    id: "classic",
    label: "Classic",
    description: "Close to plain X: the Dim theme and the sidebar, with only Grok hidden.",
    highlights: [
      { label: "Theme", value: "Dim" },
      { label: "Dense mode", value: "Off" },
      { label: "Hide Grok", value: "On" }
    ],
    overrides: {
      appearance: { theme: "dim", denseMode: false },
      layout: {
        hideRightSidebar: false,
        hideTrends: false,
        hideGrok: true
      },
      filter: { enabled: false, premiumRule: "off" }
    }
  },
  {
    id: "minimal",
    label: "Minimal",
    description: "As little as possible: no counts, dividers, trends or sidebar, and no premium posts.",
    highlights: [
      { label: "Hide engagement counts", value: "On" },
      { label: "Hide right sidebar", value: "On" },
      { label: "Theme", value: "Noir" }
    ],
    overrides: {
      appearance: {
        theme: "noir",
        denseMode: false,
        timelineWidth: "wide",
        hideCounts: true,
        hideBorders: true
      },
      layout: {
        hideRightSidebar: true,
        hideTrends: true,
        hideFollowSuggestions: true,
        hideHomeComposer: true,
        hideGrok: true,
        suppressHoverPreviews: true,
        hideForYouTab: true,
        hideNavItems: ["follow", "grok", "history", "studio", "premium"]
      },
      filter: { enabled: true, premiumRule: "hide" },
      accessibility: { reduceMotion: "always" }
    }
  }
];

export function listPresets(): PresetDefinition[] {
  return PRESETS.map((preset) => ({
    ...preset,
    highlights: preset.highlights.map((highlight) => ({ ...highlight })),
    overrides: cloneOverrides(preset.overrides)
  }));
}

export function getPreset(id: PresetId): PresetDefinition | undefined {
  return listPresets().find((preset) => preset.id === id);
}

export function applyPreset(current: AviarySettings, preset: PresetDefinition): AviarySettings {
  const next = cloneSettings(current);
  for (const [section, overrides] of Object.entries(preset.overrides)) {
    if (!overrides) continue;
    const target = (next as unknown as Record<string, Record<string, unknown>>)[section];
    if (!target) continue;
    for (const [key, value] of Object.entries(overrides)) {
      target[key] = value;
    }
  }
  return normalizeSettings(next);
}

export function describePresetDelta(current: AviarySettings, preset: PresetDefinition): string[] {
  const result: string[] = [];
  const next = applyPreset(current, preset);
  for (const section of Object.keys(preset.overrides) as Array<keyof PresetOverrides>) {
    const currentSection = (current as unknown as Record<string, Record<string, unknown>>)[section] ?? {};
    const nextSection = (next as unknown as Record<string, Record<string, unknown>>)[section] ?? {};
    for (const key of Object.keys(preset.overrides[section] ?? {})) {
      const before = JSON.stringify(currentSection[key]);
      const after = JSON.stringify(nextSection[key]);
      if (before !== after) {
        result.push(`${section}.${key}: ${before} → ${after}`);
      }
    }
  }
  return result;
}

function cloneOverrides(overrides: PresetOverrides): PresetOverrides {
  return JSON.parse(JSON.stringify(overrides)) as PresetOverrides;
}
