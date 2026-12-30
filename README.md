# XRechnung & ZUGFeRD Check (`xrechnung-check-action`)

Zero-dependency GitHub Action and Node.js CLI for validating German **XRechnung 3.0.2** (UBL 2.1 / CII) and **ZUGFeRD 2.6 / EN 16931** XML invoices in CI/CD pipelines.

Built by [Raven Studio](https://github.com/raven-studio) for [EU InvoiceCheck](https://euinvoicecheck.com).

> **Languages:** [English](#english) · [Deutsch](#deutsch)

---

## English

### Why This Action Exists

Under the German BMF guidance (**BMF-Schreiben vom 15.10.2025**) on mandatory B2B e-invoicing, validation errors fall into two legally distinct classes:

1. **Format-Fatal Errors (`format_fatal` / Formatfehler)** — Broken XML syntax, unsupported root elements, missing core identifiers (`BT-1`, `BT-2`, `BT-5`, `BT-24`), or non-compliant profiles such as `ZUGFeRD MINIMUM` / `BASIC WL` (`ZF-2.6-MINIMUM`). The file does **not** qualify as a statutory e-invoice.
2. **Business-Rule Errors (`business_rule` / Geschäftsregelfehler)** — Valid EN 16931 syntax/format, but violating German CIUS or arithmetic rules such as missing Buyer Reference / Leitweg-ID (`BT-10` / `BR-DE-15`), missing payment instructions (`BG-16` / `BR-DE-1`), missing seller contact (`BG-6` / `BR-DE-2`), missing VAT ID (`BR-DE-16`), or net + VAT != gross (`BR-CO-15`).

`xrechnung-check-action` runs **100% offline with zero third-party dependencies** by default, and optionally supports **official German KoSIT 1.6.3 validation** via `https://api.euinvoicecheck.com/v1/validate`.

### GitHub Action Usage

```yaml
name: Validate E-Invoices
on: [push, pull_request]

jobs:
  einvoice-check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Check XRechnung / ZUGFeRD XML invoices
        uses: raven-studio/xrechnung-check-action@main
        with:
          files: invoices/
          engine: offline        # 'offline' (default) or 'kosit'
          fail-on: any           # 'any' (default), 'format-fatal', or 'never'
          lang: en               # 'en' or 'de'
```

#### Optional: Official KoSIT 1.6.3 Verification in CI

```yaml
      - name: Official KoSIT 1.6.3 check
        uses: raven-studio/xrechnung-check-action@main
        with:
          files: samples/valid-xrechnung-3.0.2-ubl.xml
          engine: kosit
          # Optional for higher rate limits / GoBD API plans:
          api-key: ${{ secrets.EUINVOICECHECK_API_KEY }}
```

#### Action Inputs & Outputs

| Input | Default | Description |
| --- | --- | --- |
| `files` | *(required)* | Whitespace- or newline-separated XML file paths or directories |
| `engine` | `offline` | `offline` (local structural & CIUS checks) or `kosit` (`POST https://api.euinvoicecheck.com/v1/validate`) |
| `api-key` | `""` | Optional `X-API-Key` header for `--kosit` |
| `api-url` | `https://api.euinvoicecheck.com/v1/validate` | Validation endpoint for `kosit` mode |
| `fail-on` | `any` | `any` (fail on any error), `format-fatal` (BMF format-only gate), or `never` |
| `lang` | `en` | Diagnostic language (`en` or `de`) |

| Output | Description |
| --- | --- |
| `valid` | `true` when zero `format_fatal` and zero `business_rule` errors occur |
| `bmf-compliant` | `true` when zero `format_fatal` errors occur under BMF 15.10.2025 |
| `total-files` | Number of XML files checked |
| `format-fatal-count` | Total `format_fatal` errors |
| `business-rule-count` | Total `business_rule` errors |

### CLI Usage

Requires Node.js >= 20 (zero `npm install` dependencies).

```bash
# Offline validation (zero network calls)
node bin/xrechnung-check.mjs samples/valid-xrechnung-3.0.2-ubl.xml

# Validate an entire directory with German diagnostics
node bin/xrechnung-check.mjs --lang de samples/

# Enforce BMF format-only gate (fail only on format_fatal errors)
node bin/xrechnung-check.mjs --fail-on format-fatal samples/invalid-business-rules-xrechnung.xml

# Run official KoSIT 1.6.3 validation via EU InvoiceCheck API
node bin/xrechnung-check.mjs --kosit samples/valid-xrechnung-3.0.2-ubl.xml

# Machine-readable JSON output
node bin/xrechnung-check.mjs --format json samples/valid-zugferd-2.6-cii.xml
```

### Offline Rules Checked

- **Format-Fatal (`format_fatal`)**: `FMT-EMPTY`, `FMT-XML-SYNTAX`, `FMT-UNSUPPORTED-ROOT`, `BR-01` (`BT-24`), `ZF-2.6-MINIMUM` (rejects MINIMUM / BASIC WL profiles), `BR-02` (`BT-1`), `BR-03` (`BT-2` date format & calendar validity), `BR-05` (`BT-5` ISO 4217 currency).
- **Business-Rule (`business_rule`)**: `BR-06` (seller name), `BR-07` (buyer name), `BR-12` (monetary totals), `BR-CO-15` (`BT-109 + BT-110 = BT-112`), `BR-DE-15` (`BT-10` Buyer Reference / Leitweg-ID), `BR-DE-1` (`BG-16` payment instructions & IBAN), `BR-DE-2` (`BG-6` seller contact), `BR-DE-16` (seller VAT / tax ID).

### Interactive Validator, 2027 Mandate Guide & Error Catalog

- **Free Browser-Local & KoSIT 1.6.3 Web Validator:** [euinvoicecheck.com](https://euinvoicecheck.com)
- **Germany 2027 B2B E-Invoicing Mandate Guide (BMF 15.10.2025):** [euinvoicecheck.com/mandate-2027](https://euinvoicecheck.com/mandate-2027)
- **EN 16931 / XRechnung Error Code Reference (EN):** [euinvoicecheck.com/errors](https://euinvoicecheck.com/errors)
- **100-VAT GoBD Batch Verification API:** [euinvoicecheck.com/vat](https://euinvoicecheck.com/vat)

---

## Deutsch

### Warum diese GitHub Action?

Das **BMF-Schreiben vom 15.10.2025** unterscheidet bei der deutschen E-Rechnungspflicht (XRechnung 3.0.2 & ZUGFeRD 2.6) klar zwischen zwei Fehlerkategorien:

1. **Formatfehler (`format_fatal`)** — Fehlerhafte XML-Syntax, falsches Wurzelelement, fehlende Kernelemente (`BT-1`, `BT-2`, `BT-5`, `BT-24`) oder unzulässige Profile wie `ZUGFeRD MINIMUM` / `BASIC WL` (`ZF-2.6-MINIMUM`). Die Datei gilt rechtlich **nicht** als E-Rechnung.
2. **Geschäftsregelfehler (`business_rule`)** — Strukturell gültige EN-16931-Datei, aber Verstöße gegen deutsche CIUS- oder Rechenregeln wie fehlende Käuferreferenz / Leitweg-ID (`BT-10` / `BR-DE-15`), fehlende Zahlungsanweisungen (`BG-16` / `BR-DE-1`), fehlende Verkäufer-Kontaktangaben (`BG-6` / `BR-DE-2`) oder Rechenabweichung `Netto + USt ≠ Brutto` (`BR-CO-15`).

Standardmäßig prüft `xrechnung-check-action` **komplett offline ohne externe Abhängigkeiten** und ohne Datenübertragung. Bei Bedarf schaltet `--kosit` (bzw. `engine: kosit`) auf die offizielle **KoSIT-1.6.3-Prüfung** über `https://api.euinvoicecheck.com/v1/validate` um.

### Schnellstart in GitHub Actions

```yaml
      - name: E-Rechnungen in CI prüfen
        uses: raven-studio/xrechnung-check-action@main
        with:
          files: rechnungen/
          engine: offline
          fail-on: any
          lang: de
```

### Nützliche Ressourcen

- **Kostenloser Browser-Validator & KoSIT-1.6.3-Prüfung:** [euinvoicecheck.com](https://euinvoicecheck.com)
- **E-Rechnungspflicht 2027 Leitfaden (BMF 15.10.2025):** [euinvoicecheck.com/de/mandate-2027](https://euinvoicecheck.com/de/mandate-2027)
- **Fehlercode-Handbuch (BR-DE-1, BR-DE-15, BR-CO-15 u. a. auf Deutsch):** [euinvoicecheck.com/de/errors](https://euinvoicecheck.com/de/errors)
- **USt-IdNr.-Massenprüfung (GoBD-Nachweis):** [euinvoicecheck.com/de/vat](https://euinvoicecheck.com/de/vat)

## License

MIT © 2026 Raven Studio
