/** Formats an unknown thrown value into a safe structured diagnostics payload. */
export function errorDetails(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    return { name: error.name, message: error.message };
  }
  return { message: String(error) };
}
