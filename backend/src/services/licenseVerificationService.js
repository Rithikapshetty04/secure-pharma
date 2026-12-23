const fs = require("fs");
const path = require("path");
const { createWorker } = require("tesseract.js");
const { PDFParse } = require("pdf-parse");

const OCR_CACHE_DIR = path.resolve(__dirname, "../../.ocr-cache");
const textCache = new Map();
const MAX_CACHE_ENTRIES = 100;

let workerPromise = null;

// Composite phrases that strongly indicate an authentic drug/pharmacy license
const STRONG_LICENSE_PHRASES = [
  "drug license",
  "drug licence",
  "drugs license",
  "drugs licence",
  "wholesale drug",
  "retail drug",
  "manufacturing license",
  "manufacturing licence",
  "pharmacy license",
  "pharmacy licence",
  "licensing authority",
  "drugs control",
  "drug control",
  "food and drug",
  "food & drug",
  "form 20",
  "form 20b",
  "form 20c",
  "form 21",
  "form 21b",
  "form 21c",
  "form 25",
  "form 28",
  "license to sell",
  "licence to sell",
  "license to manufacture",
  "licence to manufacture",
  "good manufacturing practice",
  "pharmacy council",
  "dea registration",
  "fda approval",
  "cdsco",
  "d.l. no",
  "dl no",
  "drug controller",
  "schedule h",
  "schedule x",
  "central drugs standard",
  "state licensing authority",
];

const LICENSE_KEYWORDS = [
  "license",
  "licence",
  "licensed",
  "licensing",
  "permit",
  "certificate",
  "certified",
  "registration",
  "registered",
  "authorization",
  "authorisation",
  "granted",
  "valid upto",
  "valid till",
  "valid until",
  "date of issue",
  "issued by",
  "issuing authority",
  "expiry date",
  "expires on",
  "expiration",
  "license no",
  "licence no",
  "license number",
  "licence number",
  "renewal",
  "fda",
  "gmp",
  "ema",
  "dea",
  "cdsco",
];

const PHARMA_KEYWORDS = [
  "pharma",
  "pharmaceutical",
  "pharmaceuticals",
  "drug",
  "drugs",
  "medicine",
  "medicines",
  "medicinal",
  "medical",
  "wholesale",
  "pharmacy",
  "manufacturing",
  "manufacturer",
  "distributor",
  "distribution",
  "retail",
  "chemist",
  "druggist",
  "formulation",
  "formulations",
  "dispensing",
  "premises",
  "biopharma",
  "allopathic",
  "therapeutic",
  "apothecary",
  "drugs and cosmetics",
];

const ORG_STOP_WORDS = new Set([
  "inc",
  "incorporated",
  "ltd",
  "limited",
  "llc",
  "llp",
  "pvt",
  "private",
  "corp",
  "corporation",
  "company",
  "co",
  "the",
  "and",
  "for",
  "org",
  "organization",
  "group",
  "holdings",
  "enterprises",
]);

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const matchKeyword = (normalizedText, keyword) => {
  const escaped = escapeRegex(keyword);
  const pattern = new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "i");
  return pattern.test(normalizedText);
};

const normalizeAlphaNum = (str) => (str || "").toUpperCase().replace(/[^A-Z0-9]/g, "");

const getOcrWorker = async () => {
  if (!workerPromise) {
    fs.mkdirSync(OCR_CACHE_DIR, { recursive: true });
    workerPromise = createWorker("eng", 1, {
      cachePath: OCR_CACHE_DIR,
    }).catch((err) => {
      workerPromise = null;
      throw err;
    });
  }
  return workerPromise;
};

const resetOcrWorker = async () => {
  if (workerPromise) {
    try {
      const worker = await workerPromise;
      await worker.terminate();
    } catch {
      // Ignore termination errors
    }
    workerPromise = null;
  }
};

const setCache = (key, value) => {
  if (textCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = textCache.keys().next().value;
    textCache.delete(firstKey);
  }
  textCache.set(key, value);
};

/**
 * Extracts readable text from a JPEG/PNG image via Tesseract OCR or from a PDF via pdf-parse.
 */
const extractDocumentText = async (absolutePath, detectedType, fileHash = "") => {
  const cacheKey = `${absolutePath}::${fileHash}`;
  if (textCache.has(cacheKey)) {
    return textCache.get(cacheKey);
  }

  let result = {
    text: "",
    source: "NONE",
    confidence: null,
    error: null,
  };

  try {
    if (detectedType === "image/jpeg" || detectedType === "image/png") {
      const worker = await getOcrWorker();
      const timeoutMs = 35000;
      const recognitionPromise = worker.recognize(absolutePath);
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error("OCR scan timed out after 35 seconds.")), timeoutMs)
      );

      const { data } = await Promise.race([recognitionPromise, timeoutPromise]);
      result = {
        text: (data?.text || "").trim(),
        source: "OCR (Tesseract)",
        confidence: typeof data?.confidence === "number" ? Math.round(data.confidence) : null,
        error: null,
      };
    } else if (detectedType === "application/pdf") {
      const buffer = fs.readFileSync(absolutePath);
      const parser = new PDFParse({ data: buffer });
      try {
        const pdfResult = await parser.getText();
        result = {
          text: (pdfResult?.text || "").trim(),
          source: "PDF Text Extraction",
          confidence: null,
          error: null,
        };
      } finally {
        await parser.destroy().catch(() => {});
      }
    } else {
      result = {
        text: "",
        source: "UNSUPPORTED",
        confidence: null,
        error: `Unsupported file type for content verification (${detectedType || "unknown"}).`,
      };
    }
  } catch (err) {
    if (detectedType === "image/jpeg" || detectedType === "image/png") {
      await resetOcrWorker();
    }
    result = {
      text: "",
      source: detectedType === "application/pdf" ? "PDF Text Extraction" : "OCR (Tesseract)",
      confidence: null,
      error: err.message || "Failed to extract text from document.",
    };
  }

  // Only cache successful extractions so transient OCR errors can be retried
  if (!result.error) {
    setCache(cacheKey, result);
  }

  return result;
};

/**
 * Evaluates extracted document text against pharmaceutical license patterns,
 * submitted license number, and linked organization name.
 */
const verifyLicenseDocumentContent = async (absolutePath, detectedType, fileHash, license) => {
  const extraction = await extractDocumentText(absolutePath, detectedType, fileHash);
  const rawText = extraction.text || "";
  const compactText = rawText.replace(/\s+/g, " ").trim();
  const lowerText = compactText.toLowerCase();
  const normalizedAlphaNumText = normalizeAlphaNum(compactText);

  const preview = compactText.length > 500 ? `${compactText.slice(0, 500)}...` : compactText;

  const strongMatches = STRONG_LICENSE_PHRASES.filter((k) => matchKeyword(lowerText, k));
  const licenseMatches = LICENSE_KEYWORDS.filter((k) => matchKeyword(lowerText, k));
  const pharmaMatches = PHARMA_KEYWORDS.filter((k) => matchKeyword(lowerText, k));

  const checks = [];

  // 1. Document Content Classification Check
  if (extraction.error) {
    checks.push({
      key: "documentContent",
      label: "Pharmaceutical License Content (OCR)",
      status: "FAIL",
      detail: `Could not read document text: ${extraction.error}`,
    });
  } else if (compactText.length < 25) {
    checks.push({
      key: "documentContent",
      label: "Pharmaceutical License Content (OCR)",
      status: "FAIL",
      detail:
        detectedType === "application/pdf"
          ? "PDF contains little or no extractable text (may be blank, corrupted, or a scanned image without text layer)."
          : "Image does not contain enough readable text to verify as a pharmaceutical license.",
    });
  } else {
    const looksLikePharmaLicense =
      (strongMatches.length >= 1 && pharmaMatches.length >= 1) ||
      (licenseMatches.length >= 2 && pharmaMatches.length >= 1) ||
      strongMatches.length >= 2;

    const partialMatch =
      (licenseMatches.length >= 1 && pharmaMatches.length === 0) ||
      (pharmaMatches.length >= 2 && licenseMatches.length === 0);

    if (looksLikePharmaLicense) {
      const sample = [...new Set([...strongMatches, ...licenseMatches, ...pharmaMatches])].slice(0, 6);
      checks.push({
        key: "documentContent",
        label: "Pharmaceutical License Content (OCR)",
        status: "PASS",
        detail: `Verified pharmaceutical/regulatory license terminology (${sample.join(", ")}).`,
      });
    } else if (partialMatch) {
      const sample = [...new Set([...licenseMatches, ...pharmaMatches])].slice(0, 5);
      checks.push({
        key: "documentContent",
        label: "Pharmaceutical License Content (OCR)",
        status: "WARN",
        detail: `Only partial terminology detected (${sample.join(", ")}). Confirm visually that this is an official drug/pharmacy license.`,
      });
    } else {
      const snippet = compactText.length > 100 ? `${compactText.slice(0, 100)}...` : compactText;
      checks.push({
        key: "documentContent",
        label: "Pharmaceutical License Content (OCR)",
        status: "FAIL",
        detail: `This document does NOT appear to be a pharmaceutical license (no drug/pharmacy license terms detected). Detected text starts with: "${snippet}"`,
      });
    }
  }

  // 2. Submitted License Number Match
  const expectedLicenseNum = (license.licenseNumber || "").trim();
  const normalizedExpectedNum = normalizeAlphaNum(expectedLicenseNum);

  if (extraction.error || compactText.length < 15) {
    checks.push({
      key: "licenseNumberMatch",
      label: "License Number Match in Document",
      status: "FAIL",
      detail: `Cannot locate license number "${expectedLicenseNum || "N/A"}" because document text could not be read.`,
    });
  } else if (!normalizedExpectedNum || normalizedExpectedNum.length < 4) {
    checks.push({
      key: "licenseNumberMatch",
      label: "License Number Match in Document",
      status: "WARN",
      detail: "Submitted license number is too short for reliable document matching.",
    });
  } else if (normalizedAlphaNumText.includes(normalizedExpectedNum)) {
    checks.push({
      key: "licenseNumberMatch",
      label: "License Number Match in Document",
      status: "PASS",
      detail: `Submitted license number "${expectedLicenseNum}" was found in the uploaded document text.`,
    });
  } else {
    checks.push({
      key: "licenseNumberMatch",
      label: "License Number Match in Document",
      status: "FAIL",
      detail: `Submitted license number "${expectedLicenseNum}" was NOT found anywhere in the uploaded document.`,
    });
  }

  // 3. Organization Name Match
  const orgName = (license.organization?.name || "").trim();
  if (!orgName) {
    checks.push({
      key: "organizationNameMatch",
      label: "Organization Name Match in Document",
      status: "FAIL",
      detail: "No organization name available to match against the document.",
    });
  } else if (extraction.error || compactText.length < 15) {
    checks.push({
      key: "organizationNameMatch",
      label: "Organization Name Match in Document",
      status: "FAIL",
      detail: `Cannot locate organization "${orgName}" because document text could not be read.`,
    });
  } else {
    const normalizedOrg = normalizeAlphaNum(orgName);
    const words = orgName
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !ORG_STOP_WORDS.has(w));

    const matchedWords = words.filter((w) => lowerText.includes(w));
    const ratio = words.length > 0 ? matchedWords.length / words.length : 0;

    if ((normalizedOrg.length >= 4 && normalizedAlphaNumText.includes(normalizedOrg)) || (words.length > 0 && ratio >= 0.6)) {
      checks.push({
        key: "organizationNameMatch",
        label: "Organization Name Match in Document",
        status: "PASS",
        detail: `Organization "${orgName}" matched text inside the uploaded document.`,
      });
    } else if (matchedWords.length >= 1) {
      checks.push({
        key: "organizationNameMatch",
        label: "Organization Name Match in Document",
        status: "WARN",
        detail: `Only partial organization match (${matchedWords.join(", ")}). Confirm "${orgName}" matches the document visually.`,
      });
    } else {
      checks.push({
        key: "organizationNameMatch",
        label: "Organization Name Match in Document",
        status: "FAIL",
        detail: `Organization name "${orgName}" was NOT found anywhere in the uploaded document.`,
      });
    }
  }

  return {
    checks,
    ocrMeta: {
      source: extraction.source,
      confidence: extraction.confidence,
      textLength: compactText.length,
      preview,
      error: extraction.error,
      matchedKeywords: {
        strongPhrases: strongMatches,
        licenseKeywords: licenseMatches,
        pharmaKeywords: pharmaMatches,
      },
    },
  };
};

module.exports = {
  extractDocumentText,
  verifyLicenseDocumentContent,
  resetOcrWorker,
};

