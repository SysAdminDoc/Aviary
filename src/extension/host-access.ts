/**
 * Whether the browser still lets Aviary onto X.
 *
 * Chrome's toolbar has a per-site access switch, and Firefox lets anyone revoke an MV3 extension's
 * host access (a host an update adds starts out ungranted there). With x.com withheld the content
 * script never runs, so nothing on X can say why. The toolbar badge and the options page can.
 *
 * The hosts come from the manifest's own `host_permissions`, so one an update adds is checked too.
 */

export interface HostAccessPermissions {
  contains(request: { origins: string[] }): Promise<boolean>;
}

export interface HostAccessAction {
  setBadgeText?(details: { text: string }): unknown;
  setBadgeBackgroundColor?(details: { color: string }): unknown;
  setTitle?(details: { title: string }): unknown;
}

/** The toolbar mark while any required host is missing. */
export const HOST_ACCESS_BADGE = "!";
const HOST_ACCESS_BADGE_COLOR = "#f38ba8";

export function requiredHostOrigins(manifest: unknown): string[] {
  const hosts = (manifest as { host_permissions?: unknown } | null | undefined)?.host_permissions;
  return Array.isArray(hosts) ? hosts.filter((host): host is string => typeof host === "string") : [];
}

/**
 * The required hosts the browser doesn't grant right now, each asked about on its own so one
 * withheld host isn't hidden by the rest. A browser that can't answer for a host isn't reported.
 */
export async function missingHostOrigins(
  permissions: HostAccessPermissions | undefined,
  origins: readonly string[]
): Promise<string[]> {
  if (!permissions?.contains) return [];
  const answers = await Promise.all(
    origins.map(async (origin) => {
      try {
        return (await permissions.contains({ origins: [origin] })) ? null : origin;
      } catch {
        return null;
      }
    })
  );
  return answers.filter((origin): origin is string => origin !== null);
}

/** "https://api.x.com/*" reads as "api.x.com". */
export function hostLabel(origin: string): string {
  return origin.replace(/^[a-z]+:\/\//i, "").replace(/\/\*$/, "");
}

/** Sets or clears the toolbar mark, and says whether it's set. */
export async function syncHostAccessBadge(
  action: HostAccessAction | undefined,
  permissions: HostAccessPermissions | undefined,
  origins: readonly string[],
  titles: { missing: string; normal: string }
): Promise<boolean> {
  const missing = (await missingHostOrigins(permissions, origins)).length > 0;
  await action?.setBadgeText?.({ text: missing ? HOST_ACCESS_BADGE : "" });
  if (missing) await action?.setBadgeBackgroundColor?.({ color: HOST_ACCESS_BADGE_COLOR });
  await action?.setTitle?.({ title: missing ? titles.missing : titles.normal });
  return missing;
}
