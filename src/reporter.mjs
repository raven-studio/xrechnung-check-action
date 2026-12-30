const KNOWN_GUIDE_CODES = new Set([
  "BR-DE-1",
  "BR-DE-2",
  "BR-DE-5",
  "BR-DE-15",
  "BR-DE-17",
  "BR-DE-18",
  "BR-DE-21",
  "BR-01",
  "BR-02",
  "BR-04",
  "BR-06",
  "BR-08",
  "BR-10",
  "BR-12",
  "BR-16",
  "BR-CO-10",
  "BR-CO-13",
  "BR-CO-14",
  "BR-CO-15",
  "BR-CO-16",
  "BR-S-08",
  "BR-S-09",
  "BR-Z-08",
  "BR-E-08",
  "BR-AE-01",
  "BR-AE-08",
  "BR-IC-01",
  "BR-IC-11",
  "PEPPOL-EN16931-R008",
  "PEPPOL-EN16931-R010",
]);

function pickLocale(localized, lang) {
  if (!localized) return "";
  if (typeof localized === "string") return localized;
  return localized[lang] || localized.en || localized.de || "";
}

export function resolveRuleGuideUrl(code, lang = "en") {
  if (!code) return null;
  const upper = String(code).trim().toUpperCase();
  const base = lang === "de" ? "https://euinvoicecheck.com/de/errors" : "https://euinvoicecheck.com/errors";
  if (KNOWN_GUIDE_CODES.has(upper)) {
    return `${base}/${upper.toLowerCase()}`;
  }
  if (upper === "ZF-2.6-MINIMUM") {
    return `${base}#platform`;
  }
  return null;
}

/**
 * Evaluates exit code for a batch of { file, report } entries.
 * - failOn === "never": always 0
 * - failOn === "format-fatal": 1 if any report has formatFatalErrors
 * - failOn === "any" (default): 1 if any report is invalid (formatFatal or businessRule)
 */
export function evaluateExitCode(entries, failOn = "any") {
  if (failOn === "never") return 0;
  for (const { report } of entries) {
    if (failOn === "format-fatal") {
      if ((report.formatFatalErrors || []).length > 0) return 1;
    } else if (!report.valid) {
      return 1;
    }
  }
  return 0;
}

function escapeGitHubAnnotation(value) {
  return String(value)
    .replace(/%/g, "%25")
    .replace(/\r/g, "%0D")
    .replace(/\n/g, "%0A");
}

function formatSummaryLine(report) {
  const s = report.summary || {};
  const parts = [];
  if (s.invoiceNumber) parts.push(`#${s.invoiceNumber}`);
  if (s.issueDate) parts.push(s.issueDate);
  if (s.grossTotal !== undefined && s.currency) {
    parts.push(`${Number(s.grossTotal).toFixed(2)} ${s.currency}`);
  } else if (s.currency) {
    parts.push(s.currency);
  }
  parts.push(`${report.syntax}/${report.profile}`);
  return parts.join(" | ");
}

export function formatTextReport(entries, options = {}) {
  const lang = options.lang === "de" ? "de" : "en";
  const lines = [];

  for (const { file, report } of entries) {
    const status = report.valid
      ? "PASS"
      : report.bmfCompliantFormat
        ? "FAIL (BMF: business_rule_errors)"
        : "FAIL (BMF: format_fatal_errors)";

    lines.push(`[${status}] ${file}`);
    lines.push(`  Engine: ${report.engine}${report.requestId ? ` (requestId: ${report.requestId})` : ""}`);
    lines.push(`  Invoice: ${formatSummaryLine(report)}`);
    lines.push(
      `  BMF 15.10.2025: formatCompliant=${report.bmfCompliantFormat ? "yes" : "no"} | format_fatal=${report.formatFatalErrors.length} | business_rule=${report.businessRuleErrors.length} | warnings=${report.warnings.length}`,
    );

    const printFindings = (heading, items) => {
      if (!items || items.length === 0) return;
      lines.push(`  ${heading}:`);
      for (const item of items) {
        const title = pickLocale(item.title, lang);
        const explanation = pickLocale(item.explanation, lang);
        const fixHint = pickLocale(item.fixHint, lang);
        const loc = item.location ? ` @ ${item.location}` : "";
        const guideUrl = resolveRuleGuideUrl(item.code, lang);
        lines.push(`    - [${item.code}] ${title}${loc}`);
        if (explanation) lines.push(`      ${explanation}`);
        if (fixHint) lines.push(`      Fix: ${fixHint}`);
        if (guideUrl) lines.push(`      Docs: ${guideUrl}`);
      }
    };

    printFindings("Format-Fatal Errors (Formatfehler)", report.formatFatalErrors);
    printFindings("Business-Rule Errors (Geschäftsregelfehler)", report.businessRuleErrors);
    printFindings("Warnings", report.warnings);
    lines.push("");
  }

  const totalFiles = entries.length;
  const validFiles = entries.filter((e) => e.report.valid).length;
  const formatFatalTotal = entries.reduce((sum, e) => sum + e.report.formatFatalErrors.length, 0);
  const businessRuleTotal = entries.reduce((sum, e) => sum + e.report.businessRuleErrors.length, 0);

  lines.push(
    `Summary: ${validFiles}/${totalFiles} valid | format_fatal=${formatFatalTotal} | business_rule=${businessRuleTotal}`,
  );
  return lines.join("\n");
}

export function formatGitHubAnnotations(entries, options = {}) {
  const lang = options.lang === "de" ? "de" : "en";
  const lines = [];

  for (const { file, report } of entries) {
    for (const item of report.formatFatalErrors || []) {
      const title = `${item.code} (format_fatal): ${pickLocale(item.title, lang)}`;
      const msg = `${pickLocale(item.explanation, lang)} ${pickLocale(item.fixHint, lang)}`.trim();
      lines.push(
        `::error file=${escapeGitHubAnnotation(file)},title=${escapeGitHubAnnotation(title)}::${escapeGitHubAnnotation(msg)}`,
      );
    }
    for (const item of report.businessRuleErrors || []) {
      const title = `${item.code} (business_rule): ${pickLocale(item.title, lang)}`;
      const msg = `${pickLocale(item.explanation, lang)} ${pickLocale(item.fixHint, lang)}`.trim();
      lines.push(
        `::error file=${escapeGitHubAnnotation(file)},title=${escapeGitHubAnnotation(title)}::${escapeGitHubAnnotation(msg)}`,
      );
    }
    for (const item of report.warnings || []) {
      const title = `${item.code}: ${pickLocale(item.title, lang)}`;
      const msg = pickLocale(item.explanation, lang);
      lines.push(
        `::warning file=${escapeGitHubAnnotation(file)},title=${escapeGitHubAnnotation(title)}::${escapeGitHubAnnotation(msg)}`,
      );
    }
  }

  return lines.join("\n");
}

export function buildGitHubStepSummary(entries) {
  const rows = entries.map(({ file, report }) => {
    const badge = report.valid
      ? "PASS"
      : report.bmfCompliantFormat
        ? "BUSINESS RULE FAIL"
        : "FORMAT FATAL";
    return `| \`${file}\` | ${badge} | \`${report.syntax}/${report.profile}\` | ${report.formatFatalErrors.length} | ${report.businessRuleErrors.length} | ${report.warnings.length} |`;
  });

  return [
    "### XRechnung / ZUGFeRD Validation Report",
    "",
    "| File | Status | Syntax / Profile | Format Fatal | Business Rule | Warnings |",
    "| --- | --- | --- | ---: | ---: | ---: |",
    ...rows,
    "",
    "Reference: [EU InvoiceCheck](https://euinvoicecheck.com) · [EN 16931 / XRechnung Error Catalog](https://euinvoicecheck.com/errors)",
    "",
  ].join("\n");
}
