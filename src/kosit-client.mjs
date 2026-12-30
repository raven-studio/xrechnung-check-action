import { formatReadableXPath } from "./xml.mjs";

export const DEFAULT_KOSIT_API_URL = "https://api.euinvoicecheck.com/v1/validate";

function normalizeLocalized(obj) {
  if (!obj) return obj;
  if (typeof obj === "string") return formatReadableXPath(obj);
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = typeof v === "string" ? formatReadableXPath(v) : v;
  }
  return out;
}

function normalizeFinding(finding) {
  return {
    ...finding,
    ...(finding.location ? { location: formatReadableXPath(finding.location) } : {}),
    ...(finding.fixHint ? { fixHint: normalizeLocalized(finding.fixHint) } : {}),
  };
}

/**
 * Calls the live EU InvoiceCheck KoSIT 1.6.3 validation API (`POST /v1/validate`).
 * Sends raw XML with `Content-Type: application/xml` and optional `X-API-Key`.
 */
export async function validateWithKosit(rawXml, options = {}) {
  const apiUrl = options.apiUrl || DEFAULT_KOSIT_API_URL;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const fetchImpl = options.fetchImpl || globalThis.fetch;

  if (typeof fetchImpl !== "function") {
    throw new Error("Global fetch() is unavailable; Node.js >= 20 is required for --kosit mode.");
  }

  const headers = {
    "Content-Type": "application/xml",
    Accept: "application/json",
    "User-Agent": "raven-studio-xrechnung-check/1.0.0",
  };
  if (options.apiKey) {
    headers["X-API-Key"] = options.apiKey;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetchImpl(apiUrl, {
      method: "POST",
      headers,
      body: rawXml,
      signal: controller.signal,
    });
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw new Error(`KoSIT API request timed out after ${timeoutMs}ms (${apiUrl})`);
    }
    throw new Error(`KoSIT API request failed (${apiUrl}): ${err?.message || String(err)}`);
  } finally {
    clearTimeout(timer);
  }

  let payload;
  const textBody = await response.text();
  try {
    payload = JSON.parse(textBody);
  } catch {
    throw new Error(
      `KoSIT API returned non-JSON response (HTTP ${response.status}): ${textBody.slice(0, 200)}`,
    );
  }

  if (!response.ok || !payload?.ok || !payload?.report) {
    const apiMsg =
      payload?.error?.message ||
      payload?.message ||
      `HTTP ${response.status}`;
    throw new Error(`KoSIT API validation error: ${apiMsg}`);
  }

  const report = payload.report;
  return {
    ...report,
    requestId: payload.requestId,
    formatFatalErrors: (report.formatFatalErrors || []).map(normalizeFinding),
    businessRuleErrors: (report.businessRuleErrors || []).map(normalizeFinding),
    warnings: (report.warnings || []).map(normalizeFinding),
  };
}
