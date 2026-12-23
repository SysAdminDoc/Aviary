/**
 * Why one line of a rule list won't run, kept as a sentence plus the values that go in it.
 *
 * A rule is checked far from the panel that shows the result, so a finished English string would
 * reach a reader of any other language untranslated. The sentence stays a catalog key until the
 * panel fills it in. `tools/i18n-extract.mjs` harvests the first argument of every `ruleProblem` call.
 */
export interface RuleProblem {
  /** The English sentence, with `{name}` where a value goes. */
  readonly template: string;
  readonly values: Readonly<Record<string, string>>;
}

export function ruleProblem(template: string, values: Record<string, string | number> = {}): RuleProblem {
  return {
    template,
    values: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(value)]))
  };
}

/** The sentence in English, for diagnostics and for anything that isn't translated. */
export function describeRuleProblem(problem: RuleProblem): string {
  return problem.template.replace(/\{(\w+)\}/g, (whole, key: string) => problem.values[key] ?? whole);
}

/** Thrown by the rule parser, so the line it came from can be attached by the caller. */
export class RuleProblemError extends Error {
  readonly problem: RuleProblem;

  constructor(problem: RuleProblem) {
    super(describeRuleProblem(problem));
    this.name = "RuleProblemError";
    this.problem = problem;
  }
}

/**
 * A pattern the browser itself won't compile. The engine's own explanation ("Unterminated group")
 * is the useful half, so it is kept without the copy of the pattern in front of it.
 */
export function invalidPattern(error: unknown): RuleProblem {
  const message = error instanceof Error ? error.message : "";
  const detail = message.slice(message.lastIndexOf(": ") + 1).trim().replace(/\.$/, "");
  return detail.length > 0
    ? ruleProblem("This pattern won't work. The browser says: {detail}", { detail })
    : ruleProblem("This pattern won't work. Check its brackets and slashes.");
}
