#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_KOSIT_API_URL,
  buildGitHubStepSummary,
  evaluateExitCode,
  formatGitHubAnnotations,
  formatTextReport,
  validateInvoiceXml,
  validateWithKosit,
} from "../src/index.mjs";

const VERSION = "1.0.0";

const HELP_TEXT = `xrechnung-check v${VERSION}
Validate German XRechnung 3.0.2 & ZUGFeRD 2.6 XML invoices offline (BMF 15.10.2025 split)
or against the official KoSIT 1.6.3 API (https://api.euinvoicecheck.com/v1/validate).

Usage:
  xrechnung-check [options] <file-or-dir> [...]

Options:
  --kosit                  Use live KoSIT 1.6.3 validation via api.euinvoicecheck.com
  --engine <mode>          Validation engine: offline (default) | kosit
  --api-key <key>          Optional X-API-Key header for --kosit (or env EUINVOICECHECK_API_KEY)
  --api-url <url>          Custom validation endpoint (default: ${DEFAULT_KOSIT_API_URL})
  --fail-on <policy>       Exit policy: any (default) | format-fatal | never
  --format <type>          Output format: text (default) | json | github
  --lang <en|de>           Diagnostic language: en (default) | de
  -h, --help               Show this help message
  -v, --version            Print version

Exit codes:
  0  Validation passed under --fail-on policy
  1  Validation errors found
  2  CLI usage, file I/O, or API transport error
`;

function parseArgs(argv) {
  const opts = {
    engine: "offline",
    apiKey: process.env.EUINVOICECHECK_API_KEY || "",
    apiUrl: DEFAULT_KOSIT_API_URL,
    failOn: "any",
    format: "text",
    lang: "en",
    targets: [],
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      opts.help = true;
    } else if (arg === "-v" || arg === "--version") {
      opts.version = true;
    } else if (arg === "--kosit") {
      opts.engine = "kosit";
    } else if (arg === "--engine") {
      opts.engine = argv[++i];
    } else if (arg === "--api-key") {
      opts.apiKey = argv[++i] || "";
    } else if (arg === "--api-url") {
      opts.apiUrl = argv[++i] || DEFAULT_KOSIT_API_URL;
    } else if (arg === "--fail-on") {
      opts.failOn = argv[++i];
    } else if (arg === "--format") {
      opts.format = argv[++i];
    } else if (arg === "--lang") {
      opts.lang = argv[++i];
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      opts.targets.push(arg);
    }
  }

  if (!["offline", "kosit"].includes(opts.engine)) {
    throw new Error(`Invalid --engine "${opts.engine}". Expected "offline" or "kosit".`);
  }
  if (!["any", "format-fatal", "never"].includes(opts.failOn)) {
    throw new Error(`Invalid --fail-on "${opts.failOn}". Expected "any", "format-fatal", or "never".`);
  }
  if (!["text", "json", "github"].includes(opts.format)) {
    throw new Error(`Invalid --format "${opts.format}". Expected "text", "json", or "github".`);
  }
  if (!["en", "de"].includes(opts.lang)) {
    throw new Error(`Invalid --lang "${opts.lang}". Expected "en" or "de".`);
  }

  return opts;
}

function collectXmlFiles(targets) {
  const files = [];
  const walk = (targetPath) => {
    const stat = fs.statSync(targetPath);
    if (stat.isFile()) {
      files.push(targetPath);
    } else if (stat.isDirectory()) {
      const entries = fs.readdirSync(targetPath, { withFileTypes: true }).sort((a, b) =>
        a.name.localeCompare(b.name),
      );
      for (const entry of entries) {
        if (entry.name.startsWith(".")) continue;
        const full = path.join(targetPath, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".xml")) {
          files.push(full);
        }
      }
    }
  };

  for (const t of targets) {
    if (!fs.existsSync(t)) {
      throw new Error(`Path not found: ${t}`);
    }
    walk(t);
  }
  return files;
}

function writeGitHubOutputs(entries) {
  const allValid = entries.every((e) => e.report.valid);
  const allBmfCompliant = entries.every((e) => e.report.bmfCompliantFormat);
  const formatFatalTotal = entries.reduce((sum, e) => sum + e.report.formatFatalErrors.length, 0);
  const businessRuleTotal = entries.reduce((sum, e) => sum + e.report.businessRuleErrors.length, 0);

  if (process.env.GITHUB_OUTPUT) {
    const payload = [
      `valid=${allValid}`,
      `bmf_compliant=${allBmfCompliant}`,
      `total_files=${entries.length}`,
      `format_fatal_count=${formatFatalTotal}`,
      `business_rule_count=${businessRuleTotal}`,
      "",
    ].join("\n");
    fs.appendFileSync(process.env.GITHUB_OUTPUT, payload, "utf8");
  }

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, buildGitHubStepSummary(entries), "utf8");
  }
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Error: ${err.message}\nRun with --help for usage.`);
    process.exit(2);
  }

  if (opts.help) {
    process.stdout.write(HELP_TEXT);
    process.exit(0);
  }

  if (opts.version) {
    process.stdout.write(`${VERSION}\n`);
    process.exit(0);
  }

  if (opts.targets.length === 0) {
    console.error("Error: No XML file or directory specified.\nRun with --help for usage.");
    process.exit(2);
  }

  let files;
  try {
    files = collectXmlFiles(opts.targets);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(2);
  }

  if (files.length === 0) {
    console.error("Error: No .xml files found in the specified path(s).");
    process.exit(2);
  }

  const entries = [];
  for (const file of files) {
    let content;
    try {
      content = fs.readFileSync(file, "utf8");
    } catch (err) {
      console.error(`Error reading ${file}: ${err.message}`);
      process.exit(2);
    }

    let report;
    try {
      if (opts.engine === "kosit") {
        report = await validateWithKosit(content, {
          apiKey: opts.apiKey,
          apiUrl: opts.apiUrl,
        });
      } else {
        report = validateInvoiceXml(content);
      }
    } catch (err) {
      console.error(`Validation failed for ${file}: ${err.message}`);
      process.exit(2);
    }

    entries.push({ file, report });
  }

  if (opts.format === "json") {
    process.stdout.write(`${JSON.stringify({ engine: opts.engine, results: entries }, null, 2)}\n`);
  } else if (opts.format === "github") {
    const annotations = formatGitHubAnnotations(entries, { lang: opts.lang });
    if (annotations) {
      process.stdout.write(`${annotations}\n`);
    }
    process.stdout.write(`${formatTextReport(entries, { lang: opts.lang })}\n`);
    writeGitHubOutputs(entries);
  } else {
    process.stdout.write(`${formatTextReport(entries, { lang: opts.lang })}\n`);
  }

  process.exit(evaluateExitCode(entries, opts.failOn));
}

main();
