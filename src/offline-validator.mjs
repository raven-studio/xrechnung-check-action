import {
  findAllDescendants,
  findByPath,
  findFirstDescendant,
  getPathText,
  parseXmlTree,
} from "./xml.mjs";

/**
 * Validates whether a calendar date string (YYYY-MM-DD or YYYYMMDD) represents a real date.
 */
function isValidCalendarDate(raw, syntax) {
  if (!raw) return false;
  const trimmed = raw.trim();
  let y;
  let m;
  let d;

  if (syntax === "ubl") {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (!match) return false;
    y = Number(match[1]);
    m = Number(match[2]);
    d = Number(match[3]);
  } else {
    const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(trimmed);
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    const match = compact || iso;
    if (!match) return false;
    y = Number(match[1]);
    m = Number(match[2]);
    d = Number(match[3]);
  }

  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function parseAmount(raw) {
  if (raw === undefined || raw === null) return undefined;
  const cleaned = String(raw).trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return undefined;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : undefined;
}

function detectProfile(customizationId) {
  if (!customizationId) return "unknown";
  const lower = customizationId.toLowerCase();

  if (lower.includes("xrechnung_4") || lower.includes("xrechnung:4")) {
    return "xrechnung-4.0-pre";
  }
  if (lower.includes("xrechnung_3") || lower.includes("xrechnung:3")) {
    return "xrechnung-3.0.2";
  }
  if (lower.includes("xrechnung_2") || lower.includes("xrechnung:2")) {
    return "xrechnung-2.x-legacy";
  }
  if (lower.includes(":minimum") || lower.endsWith("minimum")) {
    return "zugferd-2.6-minimum";
  }
  if (lower.includes(":basicwl") || lower.endsWith("basicwl")) {
    return "zugferd-2.6-basicwl";
  }
  if (lower.includes(":extended")) {
    return "zugferd-2.6-extended";
  }
  if (lower.includes(":basic")) {
    return "zugferd-2.6-basic";
  }
  if (lower.includes("en16931")) {
    return "en16931";
  }
  return "custom";
}

function createFinding({ code, category, severity = "error", location, title, explanation, fixHint }) {
  return {
    code,
    category,
    severity,
    ...(location ? { location } : {}),
    title,
    explanation,
    fixHint,
  };
}

/**
 * Offline EN 16931 + German CIUS (XRechnung 3.0.2 / ZUGFeRD 2.6) validator.
 * Classifies findings per BMF 15.10.2025 into `format_fatal` vs `business_rule`.
 */
export function validateInvoiceXml(rawXml) {
  const checkedAtUtc = new Date().toISOString();
  const formatFatalErrors = [];
  const businessRuleErrors = [];
  const warnings = [];

  if (typeof rawXml !== "string" || !rawXml.trim()) {
    formatFatalErrors.push(
      createFinding({
        code: "FMT-EMPTY",
        category: "format_fatal",
        title: {
          en: "Empty XML input",
          de: "Leere XML-Datei",
        },
        explanation: {
          en: "The input file is empty and does not contain an EN 16931 XML invoice.",
          de: "Die Eingabedatei ist leer und enthält keine EN-16931-E-Rechnung.",
        },
        fixHint: {
          en: "Provide a non-empty UBL 2.1 or UN/CEFACT CII XML invoice file.",
          de: "Übergeben Sie eine nicht-leere UBL-2.1- oder UN/CEFACT-CII-XML-Rechnung.",
        },
      }),
    );

    return buildResult({
      syntax: "unknown",
      profile: "unknown",
      summary: {},
      formatFatalErrors,
      businessRuleErrors,
      warnings,
      checkedAtUtc,
    });
  }

  const parsed = parseXmlTree(rawXml);
  if (!parsed.ok) {
    formatFatalErrors.push(
      createFinding({
        code: "FMT-XML-SYNTAX",
        category: "format_fatal",
        title: {
          en: "Malformed XML syntax",
          de: "Ungültige XML-Syntax",
        },
        explanation: {
          en: `XML parser error: ${parsed.error}.`,
          de: `XML-Syntaxfehler: ${parsed.error}.`,
        },
        fixHint: {
          en: "Ensure all XML tags are properly nested, escaped, and closed.",
          de: "Prüfen Sie, ob alle XML-Tags korrekt verschachtelt, maskiert und geschlossen sind.",
        },
      }),
    );

    return buildResult({
      syntax: "unknown",
      profile: "unknown",
      summary: {},
      formatFatalErrors,
      businessRuleErrors,
      warnings,
      checkedAtUtc,
    });
  }

  const root = parsed.root;
  let syntax = "unknown";
  if (root.localName === "Invoice" || root.localName === "CreditNote") {
    syntax = "ubl";
  } else if (root.localName === "CrossIndustryInvoice") {
    syntax = "cii";
  }

  if (syntax === "unknown") {
    formatFatalErrors.push(
      createFinding({
        code: "FMT-UNSUPPORTED-ROOT",
        category: "format_fatal",
        location: `/${root.name}`,
        title: {
          en: "Unsupported XML root element",
          de: "Nicht unterstütztes XML-Wurzelelement",
        },
        explanation: {
          en: `Found <${root.name}>, but expected <rsm:CrossIndustryInvoice> (UN/CEFACT CII) or <ubl:Invoice> / <cn:CreditNote> (OASIS UBL 2.1).`,
          de: `Gefunden wurde <${root.name}>, erwartet wird jedoch <rsm:CrossIndustryInvoice> (CII) oder <ubl:Invoice> / <cn:CreditNote> (UBL 2.1) gemäß EN 16931.`,
        },
        fixHint: {
          en: "Export the invoice using XRechnung 3.0.2 (UBL/CII) or ZUGFeRD 2.6 (CII).",
          de: "Exportieren Sie die Rechnung im XRechnung-3.0.2- (UBL/CII) oder ZUGFeRD-2.6-Format (CII).",
        },
      }),
    );

    return buildResult({
      syntax,
      profile: "unknown",
      summary: {},
      formatFatalErrors,
      businessRuleErrors,
      warnings,
      checkedAtUtc,
    });
  }

  const extracted = syntax === "ubl" ? extractUblFields(root) : extractCiiFields(root);
  const profile = detectProfile(extracted.customizationId);
  const isXRechnung =
    profile === "xrechnung-3.0.2" ||
    profile === "xrechnung-4.0-pre" ||
    profile === "xrechnung-2.x-legacy";

  // --- Format-fatal rules (BMF 15.10.2025 Formatfehler) ---
  if (!extracted.customizationId) {
    formatFatalErrors.push(
      createFinding({
        code: "BR-01",
        category: "format_fatal",
        location: "BT-24",
        title: {
          en: "Missing specification identifier (BT-24 / BR-01)",
          de: "Fehlende Spezifikationskennung (BT-24 / BR-01)",
        },
        explanation: {
          en: "An EN 16931 invoice must declare its specification identifier (BT-24) so receiving systems can verify compliance.",
          de: "Eine EN-16931-Rechnung muss zwingend eine Spezifikationskennung (BT-24) enthalten.",
        },
        fixHint: {
          en: "Set CustomizationID (UBL) or GuidelineSpecifiedDocumentContextParameter/ID (CII), e.g. urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0.",
          de: "Setzen Sie CustomizationID (UBL) bzw. GuidelineSpecifiedDocumentContextParameter/ID (CII), z. B. urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0.",
        },
      }),
    );
  } else if (profile === "zugferd-2.6-minimum" || profile === "zugferd-2.6-basicwl") {
    formatFatalErrors.push(
      createFinding({
        code: "ZF-2.6-MINIMUM",
        category: "format_fatal",
        location: "BT-24",
        title: {
          en: "Non-compliant ZUGFeRD profile for German B2B e-invoicing (BT-24 / ZF-2.6-MINIMUM)",
          de: "Unzulässiges ZUGFeRD-Profil für deutsche B2B-E-Rechnungen (BT-24 / ZF-2.6-MINIMUM)",
        },
        explanation: {
          en: `Profile "${extracted.customizationId}" (MINIMUM / BASIC WL) omits required line-level and VAT breakdown data and does not qualify as a valid e-invoice under German BMF rules.`,
          de: `Das Profil „${extracted.customizationId}“ (MINIMUM / BASIC WL) enthält keine vollständigen Positions- und Steuerangaben und gilt laut BMF nicht als zulässige E-Rechnung.`,
        },
        fixHint: {
          en: "Upgrade your invoice export to ZUGFeRD 2.6 EN 16931 (Comfort) or XRechnung 3.0.2.",
          de: "Wechseln Sie im Export auf ZUGFeRD 2.6 EN 16931 (Comfort) oder XRechnung 3.0.2.",
        },
      }),
    );
  }

  if (profile === "xrechnung-2.x-legacy") {
    warnings.push(
      createFinding({
        code: "XR-LEGACY-2X",
        category: "business_rule",
        severity: "warning",
        location: "BT-24",
        title: {
          en: "Deprecated XRechnung 2.x profile detected",
          de: "Veraltetes XRechnung-2.x-Profil erkannt",
        },
        explanation: {
          en: `Specification "${extracted.customizationId}" targets XRechnung 2.x, which has been superseded by XRechnung 3.0.2.`,
          de: `Die Kennung „${extracted.customizationId}“ verweist auf XRechnung 2.x und wurde durch XRechnung 3.0.2 abgelöst.`,
        },
        fixHint: {
          en: "Migrate BT-24 to urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0.",
          de: "Aktualisieren Sie BT-24 auf urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0.",
        },
      }),
    );
  }

  if (!extracted.invoiceNumber) {
    formatFatalErrors.push(
      createFinding({
        code: "BR-02",
        category: "format_fatal",
        location: "BT-1",
        title: {
          en: "Missing invoice number (BT-1 / BR-02)",
          de: "Fehlende Rechnungsnummer (BT-1 / BR-02)",
        },
        explanation: {
          en: "Every EN 16931 invoice must contain a non-empty invoice identifier (BT-1).",
          de: "Jede EN-16931-Rechnung muss eine nicht-leere Rechnungsnummer (BT-1) enthalten.",
        },
        fixHint: {
          en: "Populate <cbc:ID> (UBL) or <rsm:ExchangedDocument><ram:ID> (CII).",
          de: "Befüllen Sie <cbc:ID> (UBL) bzw. <rsm:ExchangedDocument><ram:ID> (CII).",
        },
      }),
    );
  }

  if (!isValidCalendarDate(extracted.issueDate, syntax)) {
    formatFatalErrors.push(
      createFinding({
        code: "BR-03",
        category: "format_fatal",
        location: "BT-2",
        title: {
          en: "Missing or invalid invoice issue date (BT-2 / BR-03)",
          de: "Fehlendes oder ungültiges Rechnungsdatum (BT-2 / BR-03)",
        },
        explanation: {
          en: `BT-2 (${extracted.issueDate || "missing"}) must be a valid calendar date in YYYY-MM-DD (UBL) or YYYYMMDD (CII) format.`,
          de: `BT-2 (${extracted.issueDate || "fehlend"}) muss ein gültiges Datum im Format JJJJ-MM-TT (UBL) bzw. JJJJMMTT (CII) sein.`,
        },
        fixHint: {
          en: "Set <cbc:IssueDate> (UBL) to YYYY-MM-DD or <udt:DateTimeString format=\"102\"> (CII) to YYYYMMDD.",
          de: "Tragen Sie in <cbc:IssueDate> (UBL) JJJJ-MM-TT bzw. in <udt:DateTimeString format=\"102\"> (CII) JJJJMMTT ein.",
        },
      }),
    );
  }

  if (!extracted.currency || !/^[A-Z]{3}$/.test(extracted.currency)) {
    formatFatalErrors.push(
      createFinding({
        code: "BR-05",
        category: "format_fatal",
        location: "BT-5",
        title: {
          en: "Missing or invalid currency code (BT-5 / BR-05)",
          de: "Fehlender oder ungültiger Währungscode (BT-5 / BR-05)",
        },
        explanation: {
          en: `BT-5 (${extracted.currency || "missing"}) must be an uppercase 3-letter ISO 4217 code such as EUR.`,
          de: `BT-5 (${extracted.currency || "fehlend"}) muss ein dreistelliger ISO-4217-Code in Großbuchstaben sein (z. B. EUR).`,
        },
        fixHint: {
          en: "Set <cbc:DocumentCurrencyCode> (UBL) or <ram:InvoiceCurrencyCode> (CII) to EUR.",
          de: "Setzen Sie <cbc:DocumentCurrencyCode> (UBL) bzw. <ram:InvoiceCurrencyCode> (CII) auf EUR.",
        },
      }),
    );
  }

  // --- Business-rule checks (BMF 15.10.2025 Geschäftsregelfehler) ---
  if (!extracted.sellerName) {
    businessRuleErrors.push(
      createFinding({
        code: "BR-06",
        category: "business_rule",
        location: "BT-27",
        title: {
          en: "Missing seller name (BT-27 / BR-06)",
          de: "Fehlender Verkäufername (BT-27 / BR-06)",
        },
        explanation: {
          en: "EN 16931 rule BR-06 requires the seller's legal or trading name (BT-27).",
          de: "Die EN-16931-Regel BR-06 verlangt den Namen des Verkäufers (BT-27).",
        },
        fixHint: {
          en: "Populate SellerTradeParty/Name (CII) or AccountingSupplierParty/Party/PartyLegalEntity/RegistrationName (UBL).",
          de: "Ergänzen Sie SellerTradeParty/Name (CII) bzw. AccountingSupplierParty/Party/PartyLegalEntity/RegistrationName (UBL).",
        },
      }),
    );
  }

  if (!extracted.buyerName) {
    businessRuleErrors.push(
      createFinding({
        code: "BR-07",
        category: "business_rule",
        location: "BT-44",
        title: {
          en: "Missing buyer name (BT-44 / BR-07)",
          de: "Fehlender Käufername (BT-44 / BR-07)",
        },
        explanation: {
          en: "EN 16931 rule BR-07 requires the buyer's name (BT-44).",
          de: "Die EN-16931-Regel BR-07 verlangt den Namen des Käufers (BT-44).",
        },
        fixHint: {
          en: "Populate BuyerTradeParty/Name (CII) or AccountingCustomerParty/Party/PartyLegalEntity/RegistrationName (UBL).",
          de: "Ergänzen Sie BuyerTradeParty/Name (CII) bzw. AccountingCustomerParty/Party/PartyLegalEntity/RegistrationName (UBL).",
        },
      }),
    );
  }

  if (
    extracted.netTotal === undefined ||
    extracted.taxTotal === undefined ||
    extracted.grossTotal === undefined
  ) {
    businessRuleErrors.push(
      createFinding({
        code: "BR-12",
        category: "business_rule",
        location: "BG-22",
        title: {
          en: "Incomplete monetary totals (BG-22 / BR-12)",
          de: "Unvollständige Gesamtsummen (BG-22 / BR-12)",
        },
        explanation: {
          en: "Net total (BT-109), VAT total (BT-110), and gross total (BT-112) must all be present.",
          de: "Nettobetrag (BT-109), Umsatzsteuerbetrag (BT-110) und Bruttobetrag (BT-112) müssen vollständig vorhanden sein.",
        },
        fixHint: {
          en: "Populate LegalMonetaryTotal + TaxTotal (UBL) or SpecifiedTradeSettlementHeaderMonetarySummation (CII).",
          de: "Befüllen Sie LegalMonetaryTotal + TaxTotal (UBL) bzw. SpecifiedTradeSettlementHeaderMonetarySummation (CII).",
        },
      }),
    );
  } else if (Math.abs(extracted.netTotal + extracted.taxTotal - extracted.grossTotal) > 0.015) {
    const expected = (extracted.netTotal + extracted.taxTotal).toFixed(2);
    businessRuleErrors.push(
      createFinding({
        code: "BR-CO-15",
        category: "business_rule",
        location: "BT-112",
        title: {
          en: "Invoice gross total arithmetic mismatch (BR-CO-15)",
          de: "Rechenfehler beim Bruttobetrag (BR-CO-15)",
        },
        explanation: {
          en: `Expected gross total ${expected} (net ${extracted.netTotal.toFixed(2)} + VAT ${extracted.taxTotal.toFixed(2)}), but XML reports ${extracted.grossTotal.toFixed(2)}.`,
          de: `Erwarteter Bruttobetrag ${expected} (Netto ${extracted.netTotal.toFixed(2)} + USt ${extracted.taxTotal.toFixed(2)}), im XML steht jedoch ${extracted.grossTotal.toFixed(2)}.`,
        },
        fixHint: {
          en: "Recalculate totals at 2-decimal precision so BT-112 equals BT-109 + BT-110.",
          de: "Runden Sie Netto- und Steuerbeträge auf zwei Nachkommastellen, sodass BT-112 = BT-109 + BT-110 gilt.",
        },
      }),
    );
  }

  // German CIUS (XRechnung) mandatory rules
  if (isXRechnung) {
    if (!extracted.buyerReference) {
      businessRuleErrors.push(
        createFinding({
          code: "BR-DE-15",
          category: "business_rule",
          location: "BT-10 (BuyerReference)",
          title: {
            en: "Missing Buyer Reference / Leitweg-ID (BT-10 / BR-DE-15)",
            de: "Fehlende Käuferreferenz / Leitweg-ID (BT-10 / BR-DE-15)",
          },
          explanation: {
            en: "XRechnung CIUS rule BR-DE-15 requires BT-10 (Leitweg-ID for public buyers or an order/cost-center reference for private B2B).",
            de: "Die XRechnung-Regel BR-DE-15 verlangt zwingend BT-10 (Leitweg-ID bei öffentlichen Auftraggebern oder Bestell-/Kostenstellenreferenz im B2B).",
          },
          fixHint: {
            en: "Add <cbc:BuyerReference>991-12345-67</cbc:BuyerReference> (UBL) or <ram:BuyerReference>991-12345-67</ram:BuyerReference> (CII).",
            de: "Ergänzen Sie <cbc:BuyerReference>991-12345-67</cbc:BuyerReference> (UBL) bzw. <ram:BuyerReference>991-12345-67</ram:BuyerReference> (CII).",
          },
        }),
      );
    }

    if (!extracted.paymentMeansCode) {
      businessRuleErrors.push(
        createFinding({
          code: "BR-DE-1",
          category: "business_rule",
          location: "BG-16 (PaymentInstructions)",
          title: {
            en: "Missing payment instructions (BG-16 / BR-DE-1)",
            de: "Fehlende Zahlungsanweisungen (BG-16 / BR-DE-1)",
          },
          explanation: {
            en: "XRechnung CIUS rule BR-DE-1 requires payment instructions (BG-16) with a valid payment means code (e.g. 58 for SEPA credit transfer).",
            de: "Die XRechnung-Regel BR-DE-1 verlangt zwingend die Gruppe Zahlungsanweisungen (BG-16) mit Zahlungsartcode (z. B. 58 für SEPA-Überweisung).",
          },
          fixHint: {
            en: "Add <cac:PaymentMeans> with <cbc:PaymentMeansCode>58</cbc:PaymentMeansCode> and seller IBAN (UBL), or <ram:SpecifiedTradeSettlementPaymentMeans> (CII).",
            de: "Fügen Sie <cac:PaymentMeans> mit Code 58 und Verkäufer-IBAN (UBL) bzw. <ram:SpecifiedTradeSettlementPaymentMeans> (CII) hinzu.",
          },
        }),
      );
    } else if (
      (extracted.paymentMeansCode === "30" || extracted.paymentMeansCode === "58") &&
      !extracted.paymentIban
    ) {
      businessRuleErrors.push(
        createFinding({
          code: "BR-DE-1",
          category: "business_rule",
          location: "BG-17 (CreditTransfer/IBAN)",
          title: {
            en: "Missing payee IBAN for credit transfer payment means (BG-16 / BR-DE-1)",
            de: "Fehlende IBAN bei Überweisungs-Zahlungsart (BG-16 / BR-DE-1)",
          },
          explanation: {
            en: `Payment means code ${extracted.paymentMeansCode} (credit transfer) requires a payee account identifier (IBAN in BT-84).`,
            de: `Bei Zahlungsartcode ${extracted.paymentMeansCode} (Überweisung) muss eine Empfänger-IBAN (BT-84) angegeben werden.`,
          },
          fixHint: {
            en: "Add <cac:PayeeFinancialAccount><cbc:ID>DE...</cbc:ID></cac:PayeeFinancialAccount> (UBL) or <ram:PayeePartyCreditorFinancialAccount><ram:IBANID>DE...</ram:IBANID></ram:PayeePartyCreditorFinancialAccount> (CII).",
            de: "Ergänzen Sie die Empfänger-IBAN in PayeeFinancialAccount/ID (UBL) bzw. PayeePartyCreditorFinancialAccount/IBANID (CII).",
          },
        }),
      );
    }

    if (!extracted.hasSellerContact) {
      businessRuleErrors.push(
        createFinding({
          code: "BR-DE-2",
          category: "business_rule",
          location: "BG-6 (SellerContact)",
          title: {
            en: "Missing seller contact details (BG-6 / BR-DE-2)",
            de: "Fehlende Verkäufer-Kontaktangaben (BG-6 / BR-DE-2)",
          },
          explanation: {
            en: "XRechnung CIUS rule BR-DE-2 requires the Seller Contact group (BG-6) including contact name, phone number, and email.",
            de: "Die XRechnung-Regel BR-DE-2 verlangt die Verkäufer-Kontaktgruppe (BG-6) mit Name, Telefonnummer und E-Mail.",
          },
          fixHint: {
            en: "Populate AccountingSupplierParty/Party/Contact (UBL) or SellerTradeParty/DefinedTradeContact (CII).",
            de: "Befüllen Sie AccountingSupplierParty/Party/Contact (UBL) bzw. SellerTradeParty/DefinedTradeContact (CII).",
          },
        }),
      );
    }

    if (extracted.hasTaxableCategories && !extracted.sellerVatId && !extracted.sellerTaxId) {
      businessRuleErrors.push(
        createFinding({
          code: "BR-DE-16",
          category: "business_rule",
          location: "BT-31 / BT-32",
          title: {
            en: "Missing seller VAT ID or tax registration number (BR-DE-16)",
            de: "Fehlende USt-IdNr. oder Steuernummer des Verkäufers (BR-DE-16)",
          },
          explanation: {
            en: "When taxable VAT categories (S, Z, E, AE, K, G, L, M) are used in XRechnung, Seller VAT ID (BT-31) or Seller tax registration ID (BT-32) must be provided.",
            de: "Bei Verwendung der Steuercodes S, Z, E, AE, K, G, L oder M muss in XRechnung die USt-IdNr. (BT-31) oder Steuernummer (BT-32) übermittelt werden.",
          },
          fixHint: {
            en: "Add seller VAT identifier in PartyTaxScheme/CompanyID (UBL) or SpecifiedTaxRegistration/ID (CII).",
            de: "Tragen Sie die USt-IdNr. bzw. Steuernummer in PartyTaxScheme/CompanyID (UBL) oder SpecifiedTaxRegistration/ID (CII) ein.",
          },
        }),
      );
    }
  }

  return buildResult({
    syntax,
    profile,
    summary: {
      invoiceNumber: extracted.invoiceNumber,
      issueDate: extracted.issueDate,
      currency: extracted.currency,
      buyerReference: extracted.buyerReference,
      customizationId: extracted.customizationId,
      processType: extracted.processType,
      sellerName: extracted.sellerName,
      sellerVatId: extracted.sellerVatId,
      buyerName: extracted.buyerName,
      netTotal: extracted.netTotal,
      taxTotal: extracted.taxTotal,
      grossTotal: extracted.grossTotal,
    },
    formatFatalErrors,
    businessRuleErrors,
    warnings,
    checkedAtUtc,
  });
}

function buildResult({
  syntax,
  profile,
  summary,
  formatFatalErrors,
  businessRuleErrors,
  warnings,
  checkedAtUtc,
}) {
  const bmfCompliantFormat = formatFatalErrors.length === 0;
  const valid = bmfCompliantFormat && businessRuleErrors.length === 0;
  const bmfClassification = !bmfCompliantFormat
    ? "format_fatal_errors"
    : businessRuleErrors.length > 0
      ? "business_rule_errors"
      : "valid";

  return {
    valid,
    bmfCompliantFormat,
    bmfClassification,
    engine: "offline-structural",
    syntax,
    profile,
    summary,
    formatFatalErrors,
    businessRuleErrors,
    warnings,
    checkedAtUtc,
  };
}

function extractUblFields(root) {
  const customizationId = getPathText(root, ["CustomizationID"]);
  const processType = getPathText(root, ["ProfileID"]);
  const invoiceNumber = getPathText(root, ["ID"]);
  const issueDate = getPathText(root, ["IssueDate"]);
  const currency = getPathText(root, ["DocumentCurrencyCode"]);
  const buyerReference = getPathText(root, ["BuyerReference"]);

  const supplierParty = findByPath(root, ["AccountingSupplierParty", "Party"])[0];
  const sellerName =
    getPathText(supplierParty, ["PartyLegalEntity", "RegistrationName"]) ||
    getPathText(supplierParty, ["PartyName", "Name"]);

  const taxSchemes = findByPath(supplierParty, ["PartyTaxScheme"]);
  let sellerVatId;
  let sellerTaxId;
  for (const scheme of taxSchemes) {
    const schemeId = (getPathText(scheme, ["TaxScheme", "ID"]) || "").toUpperCase();
    const companyId = getPathText(scheme, ["CompanyID"]);
    if (!companyId) continue;
    if (schemeId === "VAT") {
      sellerVatId = companyId;
    } else {
      sellerTaxId = companyId;
    }
  }

  const contact = findByPath(supplierParty, ["Contact"])[0];
  const hasSellerContact = Boolean(
    contact &&
      (getPathText(contact, ["Name"]) ||
        getPathText(contact, ["Telephone"]) ||
        getPathText(contact, ["ElectronicMail"])),
  );

  const customerParty = findByPath(root, ["AccountingCustomerParty", "Party"])[0];
  const buyerName =
    getPathText(customerParty, ["PartyLegalEntity", "RegistrationName"]) ||
    getPathText(customerParty, ["PartyName", "Name"]);

  const paymentMeans = findByPath(root, ["PaymentMeans"])[0];
  const paymentMeansCode = getPathText(paymentMeans, ["PaymentMeansCode"]);
  const paymentIban = getPathText(paymentMeans, ["PayeeFinancialAccount", "ID"]);

  const netTotal = parseAmount(
    getPathText(root, ["LegalMonetaryTotal", "TaxExclusiveAmount"]),
  );
  const taxTotal = parseAmount(getPathText(root, ["TaxTotal", "TaxAmount"]));
  const grossTotal = parseAmount(
    getPathText(root, ["LegalMonetaryTotal", "TaxInclusiveAmount"]),
  );

  const vatCodes = new Set(["S", "Z", "E", "AE", "K", "G", "L", "M"]);
  const taxCategories = [
    ...findAllDescendants(root, "TaxCategory"),
    ...findAllDescendants(root, "ClassifiedTaxCategory"),
  ];
  const hasTaxableCategories = taxCategories.some((node) => {
    const id = (getPathText(node, ["ID"]) || "").toUpperCase();
    return vatCodes.has(id);
  });

  return {
    customizationId,
    processType,
    invoiceNumber,
    issueDate,
    currency,
    buyerReference,
    sellerName,
    sellerVatId,
    sellerTaxId,
    hasSellerContact,
    buyerName,
    paymentMeansCode,
    paymentIban,
    netTotal,
    taxTotal,
    grossTotal,
    hasTaxableCategories,
  };
}

function extractCiiFields(root) {
  const customizationId = getPathText(root, [
    "ExchangedDocumentContext",
    "GuidelineSpecifiedDocumentContextParameter",
    "ID",
  ]);
  const processType = getPathText(root, [
    "ExchangedDocumentContext",
    "BusinessProcessSpecifiedDocumentContextParameter",
    "ID",
  ]);
  const invoiceNumber = getPathText(root, ["ExchangedDocument", "ID"]);
  const issueDate = getPathText(root, [
    "ExchangedDocument",
    "IssueDateTime",
    "DateTimeString",
  ]);

  const tx = findByPath(root, ["SupplyChainTradeTransaction"])[0];
  const headerAgreement = findByPath(tx, ["ApplicableHeaderTradeAgreement"])[0];
  const headerSettlement = findByPath(tx, ["ApplicableHeaderTradeSettlement"])[0];

  const buyerReference = getPathText(headerAgreement, ["BuyerReference"]);
  const sellerParty = findByPath(headerAgreement, ["SellerTradeParty"])[0];
  const sellerName = getPathText(sellerParty, ["Name"]);

  const taxRegs = findByPath(sellerParty, ["SpecifiedTaxRegistration"]);
  let sellerVatId;
  let sellerTaxId;
  for (const reg of taxRegs) {
    const idNode = findFirstDescendant(reg, "ID");
    if (!idNode || !idNode.text.trim()) continue;
    const scheme = (idNode.attrs.schemeID || "").toUpperCase();
    if (scheme === "VA") {
      sellerVatId = idNode.text.trim();
    } else {
      sellerTaxId = idNode.text.trim();
    }
  }

  const contact = findByPath(sellerParty, ["DefinedTradeContact"])[0];
  const hasSellerContact = Boolean(
    contact &&
      (getPathText(contact, ["PersonName"]) ||
        getPathText(contact, ["DepartmentName"]) ||
        getPathText(contact, ["TelephoneUniversalCommunication", "CompleteNumber"]) ||
        getPathText(contact, ["EmailURIUniversalCommunication", "URIID"])),
  );

  const buyerName = getPathText(headerAgreement, ["BuyerTradeParty", "Name"]);
  const currency = getPathText(headerSettlement, ["InvoiceCurrencyCode"]);

  const paymentMeans = findByPath(headerSettlement, [
    "SpecifiedTradeSettlementPaymentMeans",
  ])[0];
  const paymentMeansCode = getPathText(paymentMeans, ["TypeCode"]);
  const paymentIban = getPathText(paymentMeans, [
    "PayeePartyCreditorFinancialAccount",
    "IBANID",
  ]);

  const summation = findByPath(headerSettlement, [
    "SpecifiedTradeSettlementHeaderMonetarySummation",
  ])[0];
  const netTotal = parseAmount(getPathText(summation, ["TaxBasisTotalAmount"]));
  const taxTotal = parseAmount(getPathText(summation, ["TaxTotalAmount"]));
  const grossTotal = parseAmount(getPathText(summation, ["GrandTotalAmount"]));

  const vatCodes = new Set(["S", "Z", "E", "AE", "K", "G", "L", "M"]);
  const taxNodes = findAllDescendants(root, "ApplicableTradeTax");
  const hasTaxableCategories = taxNodes.some((node) => {
    const code = (getPathText(node, ["CategoryCode"]) || "").toUpperCase();
    return vatCodes.has(code);
  });

  return {
    customizationId,
    processType,
    invoiceNumber,
    issueDate,
    currency,
    buyerReference,
    sellerName,
    sellerVatId,
    sellerTaxId,
    hasSellerContact,
    buyerName,
    paymentMeansCode,
    paymentIban,
    netTotal,
    taxTotal,
    grossTotal,
    hasTaxableCategories,
  };
}
