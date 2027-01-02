import { isSafeCredentialedUrl, type IntegrationSettings } from "../../platform/settings.ts";
import { NETWORK_TIMEOUTS, withNetworkTimeout } from "../../platform/network.ts";
import { describeLoopbackFailure, isLoopbackUrl } from "../../platform/loopback-permission.ts";
import { assertOutboundAllowed } from "./network-policy.ts";
import { isUnreachable, LOCAL_MODEL_UNREACHABLE } from "./service-error.ts";
import {
  AI_ANSWER_TOKENS,
  defaultAiBudget,
  estimateAiRequestBytes,
  hasRequiredKey,
  IntegrationUsageLedger
} from "./usage.ts";

export interface AiProviderRequest {
  prompt: string;
  systemPrompt?: string;
  maxTokens?: number;
}

export interface AiProviderResponse {
  ok: boolean;
  text?: string;
  error?: string;
  blocked?: "budget";
  /** The answer hit its length limit. With no text, the model spent all of it thinking. */
  cutOff?: boolean;
  /** The provider doesn't have the chosen model, and only another model fixes that. */
  modelGone?: boolean;
  /** The provider refused the request under HTTP 200 (e.g. Anthropic stop_reason: "refusal"). */
  refused?: boolean;
}

export interface AiProviderOptions {
  usage?: IntegrationUsageLedger;
}

type CompletionLimitParameter = "max_completion_tokens" | "max_tokens";

// Keep the negotiated choice in memory only. The endpoint is user configuration, and persisting
// provider capability responses would make the redacted diagnostics boundary much harder to audit.
const completionLimitByEndpoint = new Map<string, CompletionLimitParameter>();

function completionEndpointKey(endpoint: string): string {
  return endpoint.trim().replace(/\/$/, "").toLowerCase();
}

function boundedProviderText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim().replace(/\s+/g, " ");
  return text ? text.slice(0, 4096) : undefined;
}

function providerErrorMessage(body: string): string | undefined {
  const trimmed = body.trim().slice(0, 4096);
  if (!trimmed) return undefined;
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } | string; message?: unknown };
    const value = typeof parsed.error === "string"
      ? parsed.error
      : parsed.error && typeof parsed.error === "object"
        ? parsed.error.message
        : parsed.message;
    return boundedProviderText(value);
  } catch {
    return boundedProviderText(trimmed);
  }
}

/** Fits the older and smaller models that refuse the usual limit. */
const SMALL_ANSWER_TOKENS = 1024;

/** The answer's limit counts toward the balance and toward tokens a minute, not only the model. */
const LIMIT_REFUSED = new Set([400, 402, 413, 429]);

function namesTooLargeLimit(message: string): boolean {
  if (/fewer max_tokens|request too large\b.*\btokens per min/i.test(message)) return true;
  return /max_(?:completion_)?tokens|context length|context window|(?:output|completion) tokens/i.test(message) &&
    /too large|at most|maximum|exceed|less than or equal/i.test(message);
}

/** A wrong address answers 404 as well, so the provider has to name the model as what's missing. */
function namesMissingModel(status: number, message: string | undefined): boolean {
  return (status === 400 || status === 403 || status === 404 || status === 410) &&
    /^model: |\bmodel\b.*(?:not found|not[ _]exist|doesn't exist|no longer|deprecated|retired|decommissioned|not (?:a )?valid|not have access)|(?:not have access to|not a valid|invalid|unknown) model/i
      .test(message ?? "");
}

interface RefusedCall {
  status: number;
  message: string | undefined;
}

function wasRefused(result: object): result is RefusedCall {
  return "status" in result;
}

/** Asks with room to think, and once more with little when the model can't give that much. */
async function askWithRoom<T extends object>(
  request: AiProviderRequest,
  send: (limit: number) => Promise<T>
): Promise<T> {
  const limit = request.maxTokens ?? AI_ANSWER_TOKENS;
  const result = await send(limit);
  const tooLarge = wasRefused(result) && LIMIT_REFUSED.has(result.status) && namesTooLargeLimit(result.message ?? "");
  return tooLarge && limit > SMALL_ANSWER_TOKENS ? send(SMALL_ANSWER_TOKENS) : result;
}

function refusal(name: string, { status, message }: RefusedCall): AiProviderResponse {
  return {
    ok: false,
    error: `${name} HTTP ${status}${message ? `: ${message}` : ""}`,
    ...(namesMissingModel(status, message) ? { modelGone: true } : {})
  };
}

function namesUnsupportedCompletionLimit(message: string | undefined): boolean {
  if (!message) return false;
  return /(?:unsupported|unknown|unrecognized|invalid|not\s+permitted)[^\n]{0,100}(?:max_completion_tokens|max_tokens)|(?:max_completion_tokens|max_tokens)[^\n]{0,100}(?:unsupported|unknown|unrecognized|invalid|not\s+permitted)/i.test(message);
}

export async function runAiPrompt(
  config: IntegrationSettings["ai"],
  request: AiProviderRequest,
  options: AiProviderOptions = {}
): Promise<AiProviderResponse> {
  if (!config.enabled) return { ok: false, error: "AI provider integration disabled" };
  if (!hasRequiredKey(config)) return { ok: false, error: "AI provider API key missing" };
  if (!config.model) return { ok: false, error: "AI provider model missing" };
  const resolvedEndpoint =
    config.endpoint ||
    (config.provider === "anthropic"
      ? "https://api.anthropic.com/v1/messages"
      : "https://api.openai.com/v1/chat/completions");
  if (!isSafeCredentialedUrl(resolvedEndpoint)) {
    return { ok: false, error: "AI endpoint must use HTTPS (or loopback HTTP)." };
  }
  assertOutboundAllowed("The AI request");
  if (options.usage) {
    const decision = await options.usage.reserveAi(
      estimateAiRequestBytes(config, request),
      defaultAiBudget(config)
    );
    if (!decision.allowed) {
      return {
        ok: false,
        error: decision.reason ?? "AI request blocked by usage budget",
        blocked: "budget"
      };
    }
  }

  try {
    switch (config.provider) {
      case "anthropic":
        return await callAnthropic(config, request);
      case "openai":
      case "openai-compatible":
      default:
        return await callOpenAiCompatible(config, request);
    }
  } catch (error) {
    return { ok: false, error: await describeModelFailure(resolvedEndpoint, error) };
  }
}

/**
 * A model server on this computer that isn't running and one that refuses requests from x.com look
 * the same to the page. The browser's own block on local addresses is told apart when it can be.
 */
export async function describeModelFailure(endpoint: string, error: unknown): Promise<string> {
  const message = String((error as Error)?.message ?? error);
  if (!isLoopbackUrl(endpoint) || !isUnreachable(message)) return message;
  const described = await describeLoopbackFailure(endpoint, message);
  return described === message ? LOCAL_MODEL_UNREACHABLE : described;
}

async function callAnthropic(
  config: IntegrationSettings["ai"],
  request: AiProviderRequest
): Promise<AiProviderResponse> {
  const endpoint = config.endpoint || "https://api.anthropic.com/v1/messages";
  if (!isSafeCredentialedUrl(endpoint)) {
    return { ok: false, error: "AI endpoint must use HTTPS (or loopback HTTP)." };
  }
  const result = await askWithRoom(request, (limit) => withNetworkTimeout(async (signal) => {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": config.apiKey,
        "anthropic-version": "2023-06-01",
        // Anthropic refuses a request that arrives with a browser Origin unless the caller opts
        // in, and this call is made from the x.com page. The key is the reader's own and already
        // visible to them in this browser, which is the case the opt-in exists for.
        "anthropic-dangerous-direct-browser-access": "true"
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: limit,
        system: request.systemPrompt,
        messages: [{ role: "user", content: request.prompt }]
      }),
      signal
    });
    if (!response.ok) return { status: response.status, message: providerErrorMessage(await response.text()) };
    return {
      payload: (await response.json()) as {
        content?: Array<{ type?: string; text?: string }>;
        error?: { message?: string };
        stop_reason?: string;
        stop_details?: { explanation?: string; category?: string };
      }
    };
  }, NETWORK_TIMEOUTS.ai));
  if (wasRefused(result)) return refusal("Anthropic", result);
  const payload = result.payload;
  if (payload?.error) return { ok: false, error: payload.error.message ?? "Anthropic error" };
  if (payload?.stop_reason === "refusal") {
    const detail =
      boundedProviderText(payload.stop_details?.explanation) ??
      boundedProviderText(payload.stop_details?.category);
    return {
      ok: false,
      refused: true,
      error: detail
        ? `Anthropic refused this request (${detail}). The provider may still charge for refused requests.`
        : "Anthropic refused this request. The provider may still charge for refused requests."
    };
  }
  const text = payload?.content?.filter((block) => block?.type === "text").map((block) => block.text ?? "").join("\n");
  const cutOff = payload?.stop_reason === "max_tokens" || payload?.stop_reason === "model_context_window_exceeded";
  return { ok: true, text: text ?? "", ...(cutOff ? { cutOff } : {}) };
}

async function callOpenAiCompatible(
  config: IntegrationSettings["ai"],
  request: AiProviderRequest
): Promise<AiProviderResponse> {
  const endpoint = config.endpoint || "https://api.openai.com/v1/chat/completions";
  if (!isSafeCredentialedUrl(endpoint)) {
    return { ok: false, error: "AI endpoint must use HTTPS (or loopback HTTP)." };
  }
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(config.apiKey ? { authorization: `Bearer ${config.apiKey}` } : {})
  };
  const key = completionEndpointKey(endpoint);
  const remembered = completionLimitByEndpoint.get(key);
  const first: CompletionLimitParameter = remembered ?? "max_completion_tokens";
  const second: CompletionLimitParameter = first === "max_completion_tokens" ? "max_tokens" : "max_completion_tokens";

  const send = (limitParameter: CompletionLimitParameter) => askWithRoom(request, (limit) =>
    withNetworkTimeout(async (signal) => {
      const response = await fetch(endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: config.model,
          [limitParameter]: limit,
          messages: [
            ...(request.systemPrompt ? [{ role: "system", content: request.systemPrompt }] : []),
            { role: "user", content: request.prompt }
          ]
        }),
        signal
      });
      if (!response.ok) {
        return { status: response.status, message: providerErrorMessage(await response.text()) };
      }
      return {
        payload: (await response.json()) as {
          choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
          error?: { message?: string };
        },
        limitParameter
      };
    }, NETWORK_TIMEOUTS.ai));

  let result = await send(first);
  if (wasRefused(result) && result.status === 400 && namesUnsupportedCompletionLimit(result.message)) {
    result = await send(second);
    if (wasRefused(result) && result.status === 400 && namesUnsupportedCompletionLimit(result.message)) {
      return {
        ok: false,
        error: `Provider HTTP 400: neither ${first} nor ${second} is supported${result.message ? ` (${result.message})` : ""}`
      };
    }
  }
  if (wasRefused(result)) return refusal("Provider", result);
  completionLimitByEndpoint.set(key, result.limitParameter);
  const payload = result.payload;
  if (payload?.error) {
    return { ok: false, error: providerErrorMessage(JSON.stringify(payload.error)) ?? "Provider error" };
  }
  const choice = payload?.choices?.[0];
  return {
    ok: true,
    text: choice?.message?.content ?? "",
    ...(choice?.finish_reason === "length" ? { cutOff: true } : {})
  };
}
