export type AviaryBuild = "userscript" | "extension";

export type PageClaim =
  | { granted: true; release(): void }
  /** `running` is null when an older version is running that doesn't say what it is. */
  | { granted: false; running: AviaryBuild | null };

const ASK = "aviary:running";

/**
 * Lets one Aviary have the page.
 *
 * The userscript and the extension run in separate worlds and share nothing but the document, so
 * the one starting asks there and the one running answers, all before `dispatchEvent` returns. An
 * attribute wouldn't do on its own. Firefox puts a reloaded extension's script into tabs that are
 * already open, and what the old copy wrote on the page is still there while the old copy isn't.
 */
export function claimPage(build: AviaryBuild): PageClaim {
  const root = document.documentElement;
  const unanswered = document.dispatchEvent(new Event(ASK, { cancelable: true }));
  if (!unanswered || olderVersionIsRunning(root, build)) {
    return { granted: false, running: readBuild(root) };
  }

  const answer = (event: Event): void => {
    event.preventDefault();
    // X can rewrite the attributes on <html>, so say it again now.
    document.documentElement.dataset.avSource = build;
  };
  document.addEventListener(ASK, answer);
  return {
    granted: true,
    release: () => document.removeEventListener(ASK, answer)
  };
}

/** Versions up to 1.54.3 don't answer. What they write while starting still gives them away. */
function olderVersionIsRunning(root: HTMLElement, build: AviaryBuild): boolean {
  if (root.dataset.avReady === "booting") return true;
  const named = readBuild(root);
  return root.dataset.avReady === "true" && named !== null && named !== build;
}

function readBuild(root: HTMLElement): AviaryBuild | null {
  const named = root.dataset.avSource;
  return named === "userscript" || named === "extension" ? named : null;
}
