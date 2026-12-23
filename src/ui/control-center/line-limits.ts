import type { LineProblem, PanelContext } from "./panel-context.ts";

/**
 * What saving would cut from a list: lines past the last one it keeps, and the end of a line that
 * runs too long. Blank lines don't count, because saving drops them first.
 */
export function lineLimits(
  ctx: PanelContext,
  lines: readonly string[],
  limits: { maxItems: number; maxLength?: number }
): LineProblem[] {
  const problems: LineProblem[] = [];
  const { maxItems, maxLength } = limits;
  if (maxLength !== undefined) {
    lines.forEach((line, index) => {
      if (line.trim().length > maxLength) {
        problems.push({
          line: index + 1,
          text: ctx.localizedCopy("Only the first {limit} characters of this line are saved.", { limit: maxLength })
        });
      }
    });
  }
  const written = new Set(lines.map((line) => line.trim()).filter((line) => line.length > 0));
  if (written.size > maxItems) {
    problems.push({
      line: null,
      text: ctx.localizedCopy("Only the first {limit} lines are saved.", { limit: maxItems })
    });
  }
  return problems;
}
