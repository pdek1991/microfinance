import { parseFlexibleDateToISO, getTodayIST } from "@/lib/calculations/date";
import { parseRupeesToPaise, paiseToRupeesNumber } from "@/lib/calculations/money";

export type TelegramCommandType =
  | "PAY"
  | "BATCH"
  | "FINISH"
  | "PREVIEW"
  | "CONFIRM"
  | "CANCEL"
  | "STATUS"
  | "HELP"
  | "APPEND_TO_BATCH"
  | "UNKNOWN";

export interface ParsedLineEntry {
  lineNumber: number;
  rawLine: string;
  format: "PIPE" | "COMMA" | "SPACE";
  requiresPreviewConfirmation: boolean;
  customerCode: string | null;
  loanCode: string | null;
  customerQuery: string | null;
  amount: number | null;
  dateISO: string | null;
  parseErrorCode: "INVALID_AMOUNT" | "INVALID_DATE" | "INVALID_BATCH" | null;
  parseErrorMessageMr: string | null;
  parseErrorMessageEn: string | null;
}

export interface ParsedTelegramCommand {
  command: TelegramCommandType;
  batchCodeArg: string | null;
  commonDateISO: string | null;
  commonDateInvalid: boolean;
  entries: ParsedLineEntry[];
}

function parsePositiveAmount(raw: string): number | null {
  const cleaned = raw.trim().replace(/^₹\s*/, "").replace(/,/g, "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) {
    return null;
  }
  try {
    const paise = parseRupeesToPaise(cleaned);
    if (paise <= 0) return null;
    return paiseToRupeesNumber(paise);
  } catch {
    return null;
  }
}

function classifyIdentifier(token: string): {
  customerCode: string | null;
  loanCode: string | null;
  customerQuery: string | null;
} {
  const trimmed = token.trim();
  if (/^CUST-\d+$/i.test(trimmed)) {
    return { customerCode: trimmed.toUpperCase(), loanCode: null, customerQuery: null };
  }
  if (/^LN-\d+$/i.test(trimmed)) {
    return { customerCode: null, loanCode: trimmed.toUpperCase(), customerQuery: null };
  }
  return { customerCode: null, loanCode: null, customerQuery: trimmed };
}

export function parsePaymentLine(
  rawLine: string,
  lineNumber: number,
  commonDateISO: string | null
): ParsedLineEntry {
  const line = rawLine.trim();

  // 1. Pipe-separated (preferred):
  // CUST-0001 | LN-0001 | 1000 | 12/12/2026
  // CUST-0001 | 1000 | 12/12/2026
  // Rahul Patil | 1000
  if (line.includes("|")) {
    const parts = line.split("|").map((p) => p.trim()).filter(Boolean);
    return buildStructuredEntry(line, lineNumber, parts, "PIPE", false, commonDateISO);
  }

  // 2. Comma-separated:
  // Rahul Patil, 1000, 12/12/2026
  // Rahul Patil, 1000
  if (line.includes(",")) {
    const parts = line.split(",").map((p) => p.trim()).filter(Boolean);
    return buildStructuredEntry(line, lineNumber, parts, "COMMA", false, commonDateISO);
  }

  // 3. Space-separated (only when unambiguous; always requires preview/confirmation)
  // e.g. "Rahul Patil 1000 12/12/2026" or "CUST-0001 LN-0001 1000 12/12/2026"
  const tokens = line.split(/\s+/).filter(Boolean);
  if (tokens.length >= 2) {
    const lastToken = tokens[tokens.length - 1];
    const parsedLastDate = parseFlexibleDateToISO(lastToken);

    if (parsedLastDate && tokens.length >= 3) {
      const amountToken = tokens[tokens.length - 2];
      const amount = parsePositiveAmount(amountToken);
      const idTokens = tokens.slice(0, -2);
      if (amount !== null && idTokens.length >= 1) {
        const parts = [...(idTokens.length === 2 && /^CUST-\d+$/i.test(idTokens[0]) && /^LN-\d+$/i.test(idTokens[1]) ? idTokens : [idTokens.join(" ")]), amountToken, lastToken];
        return buildStructuredEntry(line, lineNumber, parts, "SPACE", true, commonDateISO);
      }
    } else if (commonDateISO) {
      const amount = parsePositiveAmount(lastToken);
      const idTokens = tokens.slice(0, -1);
      if (amount !== null && idTokens.length >= 1) {
        const parts = [idTokens.join(" "), lastToken];
        return buildStructuredEntry(line, lineNumber, parts, "SPACE", true, commonDateISO);
      }
    }
  }

  return {
    lineNumber,
    rawLine: line,
    format: "SPACE",
    requiresPreviewConfirmation: true,
    customerCode: null,
    loanCode: null,
    customerQuery: line,
    amount: null,
    dateISO: commonDateISO,
    parseErrorCode: "INVALID_BATCH",
    parseErrorMessageMr: "ओळीचे स्वरूप अवैध आहे. कृपया स्वल्पविराम (,) किंवा पाईप (|) वापरा.",
    parseErrorMessageEn: "Malformed line format. Use comma (,) or pipe (|) separators.",
  };
}

function buildStructuredEntry(
  rawLine: string,
  lineNumber: number,
  parts: string[],
  format: "PIPE" | "COMMA" | "SPACE",
  requiresPreviewConfirmation: boolean,
  commonDateISO: string | null
): ParsedLineEntry {
  let customerCode: string | null = null;
  let loanCode: string | null = null;
  let customerQuery: string | null = null;
  let amountStr: string | null = null;
  let dateStr: string | null = null;

  if (parts.length === 4) {
    // ID1 | ID2 | AMOUNT | DATE
    const c1 = classifyIdentifier(parts[0]);
    const c2 = classifyIdentifier(parts[1]);
    customerCode = c1.customerCode ?? c2.customerCode;
    loanCode = c1.loanCode ?? c2.loanCode;
    customerQuery = c1.customerQuery ?? c2.customerQuery;
    amountStr = parts[2];
    dateStr = parts[3];
  } else if (parts.length === 3) {
    // Either ID | AMOUNT | DATE  OR  CUST-ID | LN-ID | AMOUNT (with commonDateISO)
    const c1 = classifyIdentifier(parts[0]);
    const c2 = classifyIdentifier(parts[1]);
    if (c2.loanCode && commonDateISO) {
      customerCode = c1.customerCode;
      loanCode = c2.loanCode;
      customerQuery = c1.customerQuery;
      amountStr = parts[2];
    } else {
      customerCode = c1.customerCode;
      loanCode = c1.loanCode;
      customerQuery = c1.customerQuery;
      amountStr = parts[1];
      dateStr = parts[2];
    }
  } else if (parts.length === 2) {
    const c1 = classifyIdentifier(parts[0]);
    customerCode = c1.customerCode;
    loanCode = c1.loanCode;
    customerQuery = c1.customerQuery;
    amountStr = parts[1];
  } else {
    return {
      lineNumber,
      rawLine,
      format,
      requiresPreviewConfirmation,
      customerCode: null,
      loanCode: null,
      customerQuery: null,
      amount: null,
      dateISO: commonDateISO,
      parseErrorCode: "INVALID_BATCH",
      parseErrorMessageMr: "रकाने अपूर्ण किंवा अतिरिक्त आहेत.",
      parseErrorMessageEn: "Unexpected number of fields in line.",
    };
  }

  const amount = amountStr ? parsePositiveAmount(amountStr) : null;
  if (amount === null) {
    return {
      lineNumber,
      rawLine,
      format,
      requiresPreviewConfirmation,
      customerCode,
      loanCode,
      customerQuery,
      amount: null,
      dateISO: commonDateISO,
      parseErrorCode: "INVALID_AMOUNT",
      parseErrorMessageMr: `अवैध रक्कम: "${amountStr ?? ""}". कृपया शून्यापेक्षा मोठी संख्या लिहा.`,
      parseErrorMessageEn: `Invalid amount "${amountStr ?? ""}".`,
    };
  }

  let dateISO: string | null = commonDateISO;
  if (dateStr) {
    dateISO = parseFlexibleDateToISO(dateStr);
    if (!dateISO) {
      return {
        lineNumber,
        rawLine,
        format,
        requiresPreviewConfirmation,
        customerCode,
        loanCode,
        customerQuery,
        amount,
        dateISO: null,
        parseErrorCode: "INVALID_DATE",
        parseErrorMessageMr: `अवैध दिनांक: "${dateStr}". कृपया DD/MM/YYYY वापरा.`,
        parseErrorMessageEn: `Invalid date "${dateStr}". Use DD/MM/YYYY.`,
      };
    }
  }

  if (!dateISO) {
    // Default to IST today ONLY if single /pay without date? No: require explicit date or DATE: header for safety,
    // except if line has no date we can reject with INVALID_DATE or allow today if explicit. Wait: prompt shows explicit dates or DATE: header!
    return {
      lineNumber,
      rawLine,
      format,
      requiresPreviewConfirmation,
      customerCode,
      loanCode,
      customerQuery,
      amount,
      dateISO: null,
      parseErrorCode: "INVALID_DATE",
      parseErrorMessageMr: "दिनांक दिलेला नाही. ओळीत दिनांक किंवा वर DATE: DD/MM/YYYY द्या.",
      parseErrorMessageEn: "Missing date. Provide date on line or DATE: header.",
    };
  }

  return {
    lineNumber,
    rawLine,
    format,
    requiresPreviewConfirmation,
    customerCode,
    loanCode,
    customerQuery,
    amount,
    dateISO,
    parseErrorCode: null,
    parseErrorMessageMr: null,
    parseErrorMessageEn: null,
  };
}

export function parseTelegramMessage(text: string): ParsedTelegramCommand {
  const trimmed = text.trim();
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim());
  const firstLine = lines[0] ?? "";

  // Extract command token (strip @bot_username if present)
  const cmdMatch = /^\/([a-zA-Z_]+)(?:@[a-zA-Z0-9_]+)?(?:\s+(.*))?$/.exec(firstLine);

  if (!cmdMatch) {
    // Plain lines (could be appended to an open batch)
    return parseEntriesBlock(lines, "APPEND_TO_BATCH", null);
  }

  const cmd = cmdMatch[1].toLowerCase();
  const restOfFirstLine = (cmdMatch[2] ?? "").trim();

  switch (cmd) {
    case "help":
    case "start":
      return { command: "HELP", batchCodeArg: null, commonDateISO: null, commonDateInvalid: false, entries: [] };
    case "status":
      return { command: "STATUS", batchCodeArg: restOfFirstLine || null, commonDateISO: null, commonDateInvalid: false, entries: [] };
    case "finish":
      return { command: "FINISH", batchCodeArg: restOfFirstLine || null, commonDateISO: null, commonDateInvalid: false, entries: [] };
    case "preview":
      return { command: "PREVIEW", batchCodeArg: restOfFirstLine || null, commonDateISO: null, commonDateInvalid: false, entries: [] };
    case "confirm":
      return { command: "CONFIRM", batchCodeArg: restOfFirstLine.toUpperCase() || null, commonDateISO: null, commonDateInvalid: false, entries: [] };
    case "cancel":
      return { command: "CANCEL", batchCodeArg: restOfFirstLine.toUpperCase() || null, commonDateISO: null, commonDateInvalid: false, entries: [] };
    case "pay": {
      const bodyLines = restOfFirstLine ? [restOfFirstLine, ...lines.slice(1)] : lines.slice(1);
      return parseEntriesBlock(bodyLines, "PAY", getTodayIST());
    }
    case "batch": {
      const bodyLines = restOfFirstLine ? [restOfFirstLine, ...lines.slice(1)] : lines.slice(1);
      return parseEntriesBlock(bodyLines, "BATCH", null);
    }
    default:
      return { command: "UNKNOWN", batchCodeArg: null, commonDateISO: null, commonDateInvalid: false, entries: [] };
  }
}

function parseEntriesBlock(
  lines: string[],
  command: TelegramCommandType,
  fallbackDateIfSinglePay: string | null
): ParsedTelegramCommand {
  let commonDateISO: string | null = null;
  let commonDateInvalid = false;
  const entryLines: string[] = [];

  for (const line of lines) {
    if (!line) continue;
    const dateHeaderMatch = /^DATE\s*:\s*(.+)$/i.exec(line);
    if (dateHeaderMatch) {
      const parsed = parseFlexibleDateToISO(dateHeaderMatch[1]);
      if (!parsed) {
        commonDateInvalid = true;
      } else {
        commonDateISO = parsed;
      }
      continue;
    }
    entryLines.push(line);
  }

  const effectiveDefaultDate = commonDateISO ?? (command === "PAY" && entryLines.length === 1 ? fallbackDateIfSinglePay : null);

  const entries = entryLines.map((line, index) =>
    parsePaymentLine(line, index + 1, effectiveDefaultDate)
  );

  return {
    command,
    batchCodeArg: null,
    commonDateISO,
    commonDateInvalid,
    entries,
  };
}
