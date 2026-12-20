/**
 * C-016 LEX/PII boundary filter. Returns CATEGORIES only — never the matched
 * values — so rejection logs cannot themselves leak the PII. This is a
 * defense-in-depth net, not a proof of absence: the structural boundary is
 * enumerated handoff fields + workspace isolation (see apex-executive-engine).
 */
export type PiiCategory =
  | "email" | "phone" | "government_id" | "court_filing_ref" | "address"
  | "person_name" | "payment_card" | "bank_account" | "date_of_birth"
  | "credential" | "case_caption";

/** Strip zero-width/bidi controls and fold full-width forms before matching. */
export function normalizeForPiiScan(text: string): string {
  return text.normalize("NFKC").replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, "");
}

function luhnOk(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return digits.length >= 13 && sum % 10 === 0;
}

export function detectPii(text: string): PiiCategory[] {
  const found = new Set<PiiCategory>();
  const t = normalizeForPiiScan(text);
  // Second pass with spaced single digits collapsed ("3 0 0 1 2 3 ...").
  const collapsed = t.replace(/(?:\b\d[ .-]){6,}\d\b/g, (m) => m.replace(/[ .-]/g, ""));
  const scan = `${t}\n${collapsed}`;
  if (/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(scan) ||
      /[a-z0-9._%+-]+\s*(?:\[at\]|\(at\)|\bat\b)\s*[a-z0-9-]+\s*(?:\[dot\]|\(dot\)|\bdot\b|\.)\s*[a-z]{2,}/i.test(t)) found.add("email");
  // Colombian mobile / international phone with separators.
  if (/(\+?57[\s-]?)?3\d{2}[\s-]?\d{3}[\s-]?\d{4}\b/.test(scan) ||
      /\+\d{1,3}[\s-]\d{3}[\s-]\d{3,4}[\s-]\d{4}\b/.test(scan)) found.add("phone");
  // Government IDs: keyword+number, or bare long digit runs (cédula/NIT style).
  if (/\b(c[eé]dula|nit|pasaporte|passport|documento de identidad|cc|ti)\b[^0-9]{0,20}\d[\d.\s-]{4,}\d/i.test(scan) ||
      /\b\d{1,3}(?:\.\d{3}){2,3}(?:-\d)?\b/.test(scan) ||
      /\b\d{9,12}\b/.test(collapsed)) {
    found.add("government_id");
  }
  // Court filing references: 23-digit radicado or keyword+number.
  if (/\b\d{23}\b/.test(scan) ||
      /\b(radicado|expediente|proceso|demanda|tutela)\b[^0-9]{0,25}\d[\d\s-]{5,}\d/i.test(scan)) {
    found.add("court_filing_ref");
  }
  // Street addresses (CO style).
  if (/\b(calle|carrera|cra|avenida|av|diagonal|transversal|cl)\.?\s+\d+\s*(#|n[°o]\.?|sur|norte|este|oeste)?\s*\d*/i.test(t) &&
      /#|n[°o]\./i.test(t)) found.add("address");
  if (/\b(calle|carrera|cra|avenida|diagonal|transversal)\.?\s+\d+[a-z]?\s*[-–]\s*\d+/i.test(t) ||
      /\b(apartamento|apto|interior|torre|conjunto residencial)\s+\d+/i.test(t)) found.add("address");
  // Case caption: "Apellido vs Apellido" identifies parties even alone.
  if (/\b[A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,}(?:\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,})?\s+(?:vs\.?|versus|contra)\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,}/.test(t)) {
    found.add("case_caption");
  }
  // Labeled person fields or honorific + capitalized name pair.
  if (/\b(nombre|cliente|demandante|demandado|accionante|apoderado|representante|paciente|titular)\s*[:\-]\s*\S+/i.test(t) ||
      /\b(señor|señora|senor|senora|don|doña|dona|dr\.?|dra\.?)\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+)+/.test(t)) {
    found.add("person_name");
  }
  for (const m of scan.matchAll(/\b(?:\d[ -]?){13,19}\b/g)) {
    const digits = m[0].replace(/[ -]/g, "");
    if (luhnOk(digits)) { found.add("payment_card"); break; }
  }
  if (/\b(cuenta|account|iban|clabe)\b[^0-9]{0,20}\d[\d\s-]{7,}\d/i.test(scan) ||
      /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}\b/.test(t)) found.add("bank_account");
  if (/\b(fecha de nacimiento|date of birth|dob|nacido el|nacida el)\b[^0-9]{0,15}\d/i.test(t)) {
    found.add("date_of_birth");
  }
  if (/\b(password|contraseña|clave|api[ _-]?key|token|secreto)\s*[:=]\s*\S{4,}/i.test(t)) {
    found.add("credential");
  }
  return [...found];
}

export function containsPii(text: string): boolean {
  return detectPii(text).length > 0;
}

const REDACTIONS: Array<{ category: PiiCategory; re: RegExp }> = [
  { category: "email", re: /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi },
  { category: "email", re: /[a-z0-9._%+-]+\s*(?:\[at\]|\(at\))\s*[a-z0-9-]+\s*(?:\[dot\]|\(dot\)|\.)\s*[a-z]{2,}/gi },
  { category: "phone", re: /(\+?57[\s-]?)?3\d{2}[\s-]?\d{3}[\s-]?\d{4}\b/g },
  { category: "phone", re: /\+\d{1,3}[\s-]\d{3}[\s-]\d{3,4}[\s-]\d{4}\b/g },
  { category: "court_filing_ref", re: /\b\d{23}\b/g },
  { category: "government_id", re: /\b\d{1,3}(?:\.\d{3}){2,3}(?:-\d)?\b/g },
  { category: "government_id", re: /\b\d{9,12}\b/g },
  { category: "bank_account", re: /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}\b/g },
  { category: "credential", re: /\b(password|contraseña|clave|api[ _-]?key|token|secreto)\s*[:=]\s*\S{4,}/gi },
];

/**
 * C-014/C-016: redacted copy safe to send onward. Categories are labeled,
 * values never survive. Cards redact only when Luhn-valid.
 */
export function redactPii(text: string): { text: string; categories: PiiCategory[] } {
  let out = normalizeForPiiScan(text);
  const categories = new Set<PiiCategory>();
  out = out.replace(/\b(?:\d[ -]?){13,19}\b/g, (m) => {
    if (luhnOk(m.replace(/[ -]/g, ""))) {
      categories.add("payment_card");
      return "[REDACTED:payment_card]";
    }
    return m;
  });
  for (const { category, re } of REDACTIONS) {
    out = out.replace(re, () => {
      categories.add(category);
      return `[REDACTED:${category}]`;
    });
  }
  return { text: out, categories: [...categories] };
}

export interface SanitizedLexSummaryInput {
  anonymousMatterRef: string;
  status: string;
  urgency: "low" | "normal" | "high" | "critical";
  verifiedDeadline?: string | null;
  requiredAction: string;
  estimatedMinutes: number;
  confidenceLevel: number;
  uncertainties?: string;
}

export interface SanitizedLexSummary
  extends Omit<SanitizedLexSummaryInput, "verifiedDeadline" | "uncertainties"> {
  verifiedDeadline: string | null;
  uncertainties: string;
  boundary: "lex_sanitized_summary_v1";
  piiCategoriesDetected: PiiCategory[];
}

/**
 * C-016 sanitized-summary boundary: the ONLY object shape allowed to cross
 * from LEX into APEX. Extra input fields are dropped by construction (never
 * spread), free text is capped and must pass detectPii, rejection carries
 * categories only. Throws on any violation — fail-closed, no partial summary.
 */
export function buildSanitizedLexSummary(
  input: SanitizedLexSummaryInput & Record<string, unknown>,
  allowedStatuses: readonly string[],
): SanitizedLexSummary {
  const ref = String(input.anonymousMatterRef ?? "").trim();
  if (!/^LEX-[A-Z0-9]{2,}(?:-[A-Z0-9]{2,})*$/.test(ref)) {
    throw new Error("anonymousMatterRef must use anonymized format LEX-<CODE> (no client names)");
  }
  const status = String(input.status ?? "").trim();
  if (!allowedStatuses.includes(status)) {
    throw new Error(`status must be an enumerated LEX handoff code (${allowedStatuses.join(", ")})`);
  }
  if (!["low", "normal", "high", "critical"].includes(input.urgency)) {
    throw new Error("urgency must be low|normal|high|critical");
  }
  const requiredAction = String(input.requiredAction ?? "").trim();
  const uncertainties = String(input.uncertainties ?? "").trim();
  if (!requiredAction || requiredAction.length > 140 || uncertainties.length > 140) {
    throw new Error("requiredAction/uncertainties must be 1..140 / 0..140 chars (sanitized summary only)");
  }
  if (!Number.isInteger(input.estimatedMinutes) || input.estimatedMinutes < 0 || input.estimatedMinutes > 100000) {
    throw new Error("estimatedMinutes out of range");
  }
  if (typeof input.confidenceLevel !== "number" || input.confidenceLevel < 0 || input.confidenceLevel > 1) {
    throw new Error("confidenceLevel must be 0..1");
  }
  const deadline = input.verifiedDeadline ?? null;
  if (deadline !== null && !/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?)?/.test(String(deadline))) {
    throw new Error("verifiedDeadline must be an ISO date/datetime or null");
  }
  const combined = `${requiredAction} ${uncertainties}`;
  const pii = detectPii(combined);
  const nameLike = /(?:^|\s)[A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,}(\s+[A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,})+/.test(combined);
  if (pii.length > 0 || nameLike) {
    const cats = [...new Set([...pii, ...(nameLike ? ["person_name" as PiiCategory] : [])])];
    throw new Error(`LEX summary rejected: contains unredacted PII (${cats.join(", ")})`);
  }
  return {
    boundary: "lex_sanitized_summary_v1",
    anonymousMatterRef: ref, status, urgency: input.urgency,
    verifiedDeadline: deadline === null ? null : String(deadline),
    requiredAction, estimatedMinutes: input.estimatedMinutes,
    confidenceLevel: input.confidenceLevel, uncertainties,
    piiCategoriesDetected: [],
  };
}
