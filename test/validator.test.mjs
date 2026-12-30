import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  evaluateExitCode,
  formatReadableXPath,
  formatTextReport,
  validateInvoiceXml,
  validateWithKosit,
} from "../src/index.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const SAMPLES_DIR = path.join(REPO_ROOT, "samples");
const CLI_PATH = path.join(REPO_ROOT, "bin", "xrechnung-check.mjs");

test("validates sample XRechnung 3.0.2 UBL invoice as valid", () => {
  const xml = fs.readFileSync(path.join(SAMPLES_DIR, "valid-xrechnung-3.0.2-ubl.xml"), "utf8");
  const report = validateInvoiceXml(xml);

  assert.equal(report.valid, true);
  assert.equal(report.bmfCompliantFormat, true);
  assert.equal(report.bmfClassification, "valid");
  assert.equal(report.syntax, "ubl");
  assert.equal(report.profile, "xrechnung-3.0.2");
  assert.equal(report.formatFatalErrors.length, 0);
  assert.equal(report.businessRuleErrors.length, 0);
  assert.equal(report.summary.invoiceNumber, "INV-2026-0001");
  assert.equal(report.summary.grossTotal, 119);
});

test("validates sample ZUGFeRD 2.6 EN 16931 CII invoice as valid", () => {
  const xml = fs.readFileSync(path.join(SAMPLES_DIR, "valid-zugferd-2.6-cii.xml"), "utf8");
  const report = validateInvoiceXml(xml);

  assert.equal(report.valid, true);
  assert.equal(report.bmfCompliantFormat, true);
  assert.equal(report.bmfClassification, "valid");
  assert.equal(report.syntax, "cii");
  assert.equal(report.profile, "en16931");
  assert.equal(report.summary.invoiceNumber, "INV-2026-0104");
  assert.equal(report.summary.grossTotal, 238);
});

test("detects German CIUS and arithmetic business_rule errors while preserving BMF format compliance", () => {
  const xml = fs.readFileSync(
    path.join(SAMPLES_DIR, "invalid-business-rules-xrechnung.xml"),
    "utf8",
  );
  const report = validateInvoiceXml(xml);

  assert.equal(report.valid, false);
  assert.equal(report.bmfCompliantFormat, true);
  assert.equal(report.bmfClassification, "business_rule_errors");
  assert.equal(report.formatFatalErrors.length, 0);

  const codes = new Set(report.businessRuleErrors.map((e) => e.code));
  assert.ok(codes.has("BR-DE-15"), "expected BR-DE-15");
  assert.ok(codes.has("BR-DE-1"), "expected BR-DE-1");
  assert.ok(codes.has("BR-DE-2"), "expected BR-DE-2");
  assert.ok(codes.has("BR-DE-16"), "expected BR-DE-16");
  assert.ok(codes.has("BR-CO-15"), "expected BR-CO-15");

  assert.equal(evaluateExitCode([{ file: "sample.xml", report }], "any"), 1);
  assert.equal(evaluateExitCode([{ file: "sample.xml", report }], "format-fatal"), 0);
  assert.equal(evaluateExitCode([{ file: "sample.xml", report }], "never"), 0);
});

test("detects format_fatal errors for ZUGFeRD MINIMUM, missing BT-1, invalid BT-2, and invalid BT-5", () => {
  const xml = fs.readFileSync(
    path.join(SAMPLES_DIR, "invalid-format-fatal-minimum.xml"),
    "utf8",
  );
  const report = validateInvoiceXml(xml);

  assert.equal(report.valid, false);
  assert.equal(report.bmfCompliantFormat, false);
  assert.equal(report.bmfClassification, "format_fatal_errors");

  const codes = new Set(report.formatFatalErrors.map((e) => e.code));
  assert.ok(codes.has("ZF-2.6-MINIMUM"), "expected ZF-2.6-MINIMUM");
  assert.ok(codes.has("BR-02"), "expected BR-02");
  assert.ok(codes.has("BR-03"), "expected BR-03");
  assert.ok(codes.has("BR-05"), "expected BR-05");

  assert.equal(evaluateExitCode([{ file: "fatal.xml", report }], "format-fatal"), 1);
});

test("rejects malformed XML and unsupported root elements as format_fatal", () => {
  const malformed = validateInvoiceXml("<ubl:Invoice><cbc:ID>123</ubl:Invoice>");
  assert.equal(malformed.bmfCompliantFormat, false);
  assert.equal(malformed.formatFatalErrors[0].code, "FMT-XML-SYNTAX");

  const wrongRoot = validateInvoiceXml("<Order><ID>1</ID></Order>");
  assert.equal(wrongRoot.bmfCompliantFormat, false);
  assert.equal(wrongRoot.formatFatalErrors[0].code, "FMT-UNSUPPORTED-ROOT");
});

test("formats Clark-notation KoSIT XPaths into readable prefixed XPaths", () => {
  const raw =
    "/Q{urn:oasis:names:specification:ubl:schema:xsd:Invoice-2}Invoice[1]/Q{urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2}AccountingSupplierParty[1]";
  assert.equal(
    formatReadableXPath(raw),
    "/ubl:Invoice[1]/cac:AccountingSupplierParty[1]",
  );
});

test("validateWithKosit posts raw XML with optional X-API-Key and normalizes KoSIT response", async () => {
  let receivedMethod;
  let receivedContentType;
  let receivedApiKey;
  let receivedBody = "";

  const server = http.createServer((req, res) => {
    receivedMethod = req.method;
    receivedContentType = req.headers["content-type"];
    receivedApiKey = req.headers["x-api-key"];
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      receivedBody += chunk;
    });
    req.on("end", () => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          requestId: "req-test-123",
          report: {
            valid: false,
            bmfCompliantFormat: true,
            bmfClassification: "business_rule_errors",
            engine: "kosit-mustang",
            syntax: "ubl",
            profile: "xrechnung-3.0.2",
            summary: { invoiceNumber: "INV-1", currency: "EUR", grossTotal: 119 },
            formatFatalErrors: [],
            businessRuleErrors: [
              {
                code: "BR-DE-15",
                category: "business_rule",
                severity: "error",
                location:
                  "/Q{urn:oasis:names:specification:ubl:schema:xsd:Invoice-2}Invoice[1]",
                title: { en: "Missing Buyer Reference", de: "Fehlende Käuferreferenz" },
                explanation: { en: "BT-10 is required.", de: "BT-10 erforderlich." },
                fixHint: { en: "Add BuyerReference.", de: "BuyerReference ergänzen." },
              },
            ],
            warnings: [],
            checkedAtUtc: "2026-12-30T00:00:00.000Z",
          },
        }),
      );
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    const sampleXml = "<ubl:Invoice/>";
    const report = await validateWithKosit(sampleXml, {
      apiUrl: `http://127.0.0.1:${port}/v1/validate`,
      apiKey: "test-key-42",
    });

    assert.equal(receivedMethod, "POST");
    assert.equal(receivedContentType, "application/xml");
    assert.equal(receivedApiKey, "test-key-42");
    assert.equal(receivedBody, sampleXml);
    assert.equal(report.requestId, "req-test-123");
    assert.equal(report.engine, "kosit-mustang");
    assert.equal(report.businessRuleErrors[0].location, "/ubl:Invoice[1]");

    const deText = formatTextReport([{ file: "inv.xml", report }], { lang: "de" });
    assert.match(deText, /Fehlende Käuferreferenz/);
    assert.match(deText, /https:\/\/euinvoicecheck\.com\/de\/errors\/br-de-15/);
  } finally {
    server.close();
  }
});

test("CLI runs end-to-end with exit codes and JSON output", () => {
  const validPath = path.join(SAMPLES_DIR, "valid-xrechnung-3.0.2-ubl.xml");
  const brErrPath = path.join(SAMPLES_DIR, "invalid-business-rules-xrechnung.xml");

  const stdout = execFileSync(process.execPath, [CLI_PATH, "--format", "json", validPath], {
    encoding: "utf8",
  });
  const parsed = JSON.parse(stdout);
  assert.equal(parsed.engine, "offline");
  assert.equal(parsed.results.length, 1);
  assert.equal(parsed.results[0].report.valid, true);

  // With --fail-on format-fatal, business_rule errors pass with exit code 0
  const bmfOut = execFileSync(
    process.execPath,
    [CLI_PATH, "--fail-on", "format-fatal", brErrPath],
    { encoding: "utf8" },
  );
  assert.match(bmfOut, /BR-DE-15/);

  // With default --fail-on any, business_rule errors exit with code 1
  assert.throws(
    () => execFileSync(process.execPath, [CLI_PATH, brErrPath], { encoding: "utf8" }),
    (err) => err.status === 1,
  );
});
