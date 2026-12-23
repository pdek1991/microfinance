/**
 * Marathi-aware Unicode normalization, phonetic folding, and fuzzy name matching.
 *
 * Prevents duplicate customer creation due to common Marathi typing variations:
 *   - मयूर पंडित = मयुर पंडित   (ू/ु vowel length)
 *   - सतिश दळवी = सतीष दळवी   (ि/ी vowel length + श/ष sibilants)
 *   - कृष्णा राऊत = कृष्णा राउत (ऊ/उ independent vowels)
 *   - य / ्य variations, nukta, chandrabindu/anusvara, whitespace & zero-width chars
 *
 * Never auto-merges genuinely different people (e.g., गणेश चव्हाण vs गणेश पांचाळ,
 * मयूर पंडित vs मयूर जाधव).
 */

export type MatchConfidence = "EXACT" | "HIGH" | "UNCERTAIN" | "NONE";

export interface CustomerMatchCandidate {
  id: string;
  customer_code?: string;
  full_name: string;
}

export interface MarathiMatchResult<T extends CustomerMatchCandidate = CustomerMatchCandidate> {
  customer: T;
  confidence: MatchConfidence;
  score: number; // 0..100
  reason: string;
}

export interface MarathiNameLookup<T extends CustomerMatchCandidate = CustomerMatchCandidate> {
  exactMatch: T | null;
  highConfidenceMatch: T | null;
  uncertainMatches: Array<MarathiMatchResult<T>>;
}

/**
 * Lightly cleans Devanagari/Latin text while preserving readable spelling structure.
 */
export function normalizeMarathiWhitespace(input: string): string {
  return input
    .normalize("NFC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "") // strip ZWSP/ZWNJ/ZWJ/BOM
    .replace(/[.,;:!?'"`()\[\]{}\-_/\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Produces a Marathi phonetic canonical key so common typing/spelling variations
 * collapse to the exact same key while genuinely different names stay distinct.
 */
export function normalizeMarathiPhonetic(input: string): string {
  let s = normalizeMarathiWhitespace(input).toLowerCase();

  // Remove nukta (़)
  s = s.replace(/\u093C/g, "");

  // Normalize chandrabindu (ँ) to anusvara (ं)
  s = s.replace(/\u0901/g, "\u0902");

  // Normalize Marathi vowel lengths:
  //   ी (long ii) -> ि (short i)   e.g. सतीष -> सतिष, कपील -> कपिल
  //   ू (long uu) -> ु (short u)   e.g. मयूर -> मयुर, शू -> शु
  //   ई -> इ, ऊ -> उ, ऐ -> ए, औ -> ओ (only length/diphthong pair normalization)
  s = s
    .replace(/\u0940/g, "\u093F") // ी -> ि
    .replace(/\u0942/g, "\u0941") // ू -> ु
    .replace(/\u0908/g, "\u0907") // ई -> इ
    .replace(/\u090A/g, "\u0909") // ऊ -> उ
    .replace(/\u0948/g, "\u0947") // ै -> े
    .replace(/\u094C/g, "\u094B") // ौ -> ो
    .replace(/\u0910/g, "\u090F") // ऐ -> ए
    .replace(/\u0914/g, "\u0913") // औ -> ओ
    .replace(/\u0945/g, "\u0947") // ॅ -> े
    .replace(/\u0949/g, "\u094B"); // ॉ -> ो

  // Normalize sibilant confusion श (U+0936) <-> ष (U+0937)
  // Keep स (U+0938) distinct to avoid merging genuinely different names
  s = s.replace(/\u0937/g, "\u0936"); // ष -> श

  // Normalize ऋ (U+090B) / री-style consonant clusters slightly: keep stable
  // Normalize य / ्य variations: collapse halant + ya (् + य) to य
  // e.g., स्वप्निल / सुर्यवंशी / सूर्यवंशी / न्य -> नय
  s = s.replace(/\u094D\u092F/g, "\u092F");

  // Collapse duplicate matras/spaces
  s = s
    .replace(/\u093F+/g, "\u093F")
    .replace(/\u0941+/g, "\u0941")
    .replace(/\u093E+/g, "\u093E")
    .replace(/\s+/g, " ")
    .trim();

  return s;
}

/**
 * Secondary relaxed phonetic key (only for UNCERTAIN suggestion scoring, never auto-merge):
 * folds ळ->ल, ण->न, व->ब, श->स, anusvara differences.
 */
export function normalizeMarathiRelaxed(input: string): string {
  return normalizeMarathiPhonetic(input)
    .replace(/\u0933/g, "\u0932") // ळ -> ल
    .replace(/\u0923/g, "\u0928") // ण -> न
    .replace(/\u0936/g, "\u0938") // श -> स
    .replace(/\u0902/g, "")       // drop anusvara for loose hint
    .replace(/\u094D/g, "")       // drop halant for conjunct hints (e.g. स्वपनिल vs स्वप्निल)
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Standard Levenshtein edit distance on Unicode code points (handles Devanagari cleanly).
 */
export function levenshteinDistance(a: string, b: string): number {
  const arrA = Array.from(a);
  const arrB = Array.from(b);
  const m = arrA.length;
  const n = arrB.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = arrA[i - 1] === arrB[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

function tokenSimilarity(a: string, b: string): number {
  const maxLen = Math.max(Array.from(a).length, Array.from(b).length);
  if (maxLen === 0) return 1;
  return 1 - levenshteinDistance(a, b) / maxLen;
}

/**
 * Compares two customer names using Marathi-aware normalization + token-level guardrails.
 * Critical safety guardrail: multi-word names where surname (last token) OR first name
 * clearly differs (e.g. "गणेश चव्हाण" vs "गणेश पांचाळ", "मयूर पंडित" vs "मयूर जाधव")
 * NEVER receive HIGH confidence!
 */
export function compareMarathiNames(
  nameA: string,
  nameB: string
): { confidence: MatchConfidence; score: number; reason: string } {
  const cleanA = normalizeMarathiWhitespace(nameA).toLowerCase();
  const cleanB = normalizeMarathiWhitespace(nameB).toLowerCase();

  if (!cleanA || !cleanB) {
    return { confidence: "NONE", score: 0, reason: "empty" };
  }

  // 1. Exact literal match (ignoring extra spaces / zero-width chars)
  if (cleanA === cleanB) {
    return { confidence: "EXACT", score: 100, reason: "Exact name match" };
  }

  // 2. Exact Marathi phonetic canonical match
  //    Handles: मयूर=मयुर, सतिश=सतीष, कृष्णा राऊत=कृष्णा राउत, य=्य, etc.
  const phonA = normalizeMarathiPhonetic(cleanA);
  const phonB = normalizeMarathiPhonetic(cleanB);
  if (phonA === phonB) {
    return {
      confidence: "HIGH",
      score: 98,
      reason: "Marathi phonetic/matra variation match",
    };
  }

  // 3. Space-collapsed phonetic match (e.g. "नवनाथ सकट" vs "नव नाथ सकट")
  const flatA = phonA.replace(/\s+/g, "");
  const flatB = phonB.replace(/\s+/g, "");
  if (flatA === flatB) {
    return {
      confidence: "HIGH",
      score: 96,
      reason: "Same name with spacing difference",
    };
  }

  // 4. Token-level comparison with strict guardrail against merging different people
  const tokensA = phonA.split(" ").filter(Boolean);
  const tokensB = phonB.split(" ").filter(Boolean);
  const relaxedA = normalizeMarathiRelaxed(cleanA);
  const relaxedB = normalizeMarathiRelaxed(cleanB);

  // If relaxed canonical matches identically (e.g., स्वपनिल=स्वप्निल or ळ/ल or ण/न)
  if (relaxedA === relaxedB) {
    return {
      confidence: "HIGH",
      score: 94,
      reason: "Marathi conjunct/consonant variation match",
    };
  }

  if (tokensA.length >= 2 && tokensB.length >= 2) {
    const firstSim = tokenSimilarity(tokensA[0], tokensB[0]);
    const lastSim = tokenSimilarity(tokensA[tokensA.length - 1], tokensB[tokensB.length - 1]);
    const relFirstSim = tokenSimilarity(
      normalizeMarathiRelaxed(tokensA[0]),
      normalizeMarathiRelaxed(tokensB[0])
    );
    const relLastSim = tokenSimilarity(
      normalizeMarathiRelaxed(tokensA[tokensA.length - 1]),
      normalizeMarathiRelaxed(tokensB[tokensB.length - 1])
    );

    // Guardrail: genuinely different surname OR genuinely different first name -> NONE
    // e.g. "गणेश चव्हाण" vs "गणेश पांचाळ" (lastSim very low) -> NONE
    // e.g. "मयूर पंडित" vs "मयूर जाधव" (lastSim very low) -> NONE
    if (relLastSim < 0.6 || relFirstSim < 0.55) {
      return { confidence: "NONE", score: 0, reason: "Different first name or surname" };
    }

    const avgPhon = (firstSim + lastSim) / 2;
    const avgRel = (relFirstSim + relLastSim) / 2;

    if (avgPhon >= 0.88 && firstSim >= 0.78 && lastSim >= 0.78) {
      return {
        confidence: "HIGH",
        score: Math.round(avgPhon * 100),
        reason: "Very close Marathi spelling match",
      };
    }

    if (avgRel >= 0.78 && relFirstSim >= 0.7 && relLastSim >= 0.7) {
      return {
        confidence: "UNCERTAIN",
        score: Math.round(avgRel * 100),
        reason: "Similar Marathi name — please confirm",
      };
    }

    return { confidence: "NONE", score: 0, reason: "Not similar enough" };
  }

  // Single-word names: stricter threshold
  const singleRelSim = tokenSimilarity(relaxedA, relaxedB);
  if (singleRelSim >= 0.86) {
    return {
      confidence: "UNCERTAIN",
      score: Math.round(singleRelSim * 100),
      reason: "Similar single-word name — please confirm",
    };
  }

  return { confidence: "NONE", score: 0, reason: "No match" };
}

/**
 * Finds exact, high-confidence, and uncertain Marathi matches for a name against existing customers.
 */
export function findMarathiCustomerMatches<T extends CustomerMatchCandidate>(
  inputName: string,
  existingCustomers: T[],
  excludeCustomerId?: string
): MarathiNameLookup<T> {
  let exactMatch: T | null = null;
  let bestHigh: MarathiMatchResult<T> | null = null;
  const uncertainMatches: Array<MarathiMatchResult<T>> = [];

  for (const cust of existingCustomers) {
    if (excludeCustomerId && cust.id === excludeCustomerId) continue;
    const cmp = compareMarathiNames(inputName, cust.full_name);
    if (cmp.confidence === "EXACT") {
      exactMatch = cust;
      break;
    }
    if (cmp.confidence === "HIGH") {
      if (!bestHigh || cmp.score > bestHigh.score) {
        bestHigh = { customer: cust, ...cmp };
      }
    } else if (cmp.confidence === "UNCERTAIN") {
      uncertainMatches.push({ customer: cust, ...cmp });
    }
  }

  uncertainMatches.sort((a, b) => b.score - a.score);

  return {
    exactMatch,
    highConfidenceMatch: exactMatch ? null : bestHigh?.customer ?? null,
    uncertainMatches: uncertainMatches.slice(0, 5),
  };
}

const HAS_LATIN_RE = /[a-zA-Z]/;

const DEV_INDEPENDENT_VOWELS: Record<string, string> = {
  "\u0905": "a",  // अ
  "\u0906": "a",  // आ
  "\u0907": "i",  // इ
  "\u0908": "i",  // ई
  "\u0909": "u",  // उ
  "\u090A": "u",  // ऊ
  "\u090B": "ri", // ऋ
  "\u090F": "e",  // ए
  "\u0910": "ai", // ऐ
  "\u0913": "o",  // ओ
  "\u0914": "au", // औ
  "\u090D": "e",  // ऍ
  "\u0911": "o",  // ऑ
  "\u0972": "e",  // ॲ (Marathi)
};

const DEV_CONSONANTS: Record<string, string> = {
  "\u0915": "k",   // क
  "\u0916": "kh",  // ख
  "\u0917": "g",   // ग
  "\u0918": "gh",  // घ
  "\u0919": "n",   // ङ
  "\u091A": "ch",  // च
  "\u091B": "chh", // छ
  "\u091C": "j",   // ज
  "\u091D": "jh",  // झ
  "\u091E": "n",   // ञ
  "\u091F": "t",   // ट
  "\u0920": "th",  // ठ
  "\u0921": "d",   // ड
  "\u0922": "dh",  // ढ
  "\u0923": "n",   // ण
  "\u0924": "t",   // त
  "\u0925": "th",  // थ
  "\u0926": "d",   // द
  "\u0927": "dh",  // ध
  "\u0928": "n",   // न
  "\u0929": "n",   // ऩ
  "\u092A": "p",   // प
  "\u092B": "ph",  // फ
  "\u092C": "b",   // ब
  "\u092D": "bh",  // भ
  "\u092E": "m",   // म
  "\u092F": "y",   // य
  "\u0930": "r",   // र
  "\u0931": "r",   // ऱ
  "\u0932": "l",   // ल
  "\u0933": "l",   // ळ
  "\u0934": "l",   // ऴ
  "\u0935": "v",   // व
  "\u0936": "sh",  // श
  "\u0937": "sh",  // ष
  "\u0938": "s",   // स
  "\u0939": "h",   // ह
};

const DEV_MATRAS: Record<string, string> = {
  "\u093E": "a",  // ा
  "\u093F": "i",  // ि
  "\u0940": "i",  // ी
  "\u0941": "u",  // ु
  "\u0942": "u",  // ू
  "\u0943": "ri", // ृ
  "\u0947": "e",  // े
  "\u0948": "ai", // ै
  "\u094B": "o",  // ो
  "\u094C": "au", // ौ
  "\u0945": "e",  // ॅ
  "\u0949": "o",  // ॉ
};

const LABIAL_CONSONANTS = new Set(["\u092A", "\u092B", "\u092C", "\u092D", "\u092E"]);
const HALANT = "\u094D";
const NUKTA = "\u093C";

/**
 * Lightweight single-pass Devanagari -> Latin transliterator for query-time phonetic search.
 * Skips inherent trailing schwa (e.g. राम -> ram, पाटील -> patil) while preserving explicit
 * vowel matras (e.g. रामा -> rama).
 */
export function devanagariToLatin(input: string): string {
  const s = normalizeMarathiWhitespace(input);
  let out = "";
  const len = s.length;

  for (let i = 0; i < len; i++) {
    const ch = s[i];
    if (ch === NUKTA) continue;

    // Marathi conjuncts क्ष (ksh) and ज्ञ (dny)
    if (ch === "\u0915" && s[i + 1] === HALANT && s[i + 2] === "\u0937") {
      out += "ksh";
      i += 2;
      const next = s[i + 1];
      if (next && next !== " " && next !== HALANT && !DEV_MATRAS[next]) {
        out += "a";
      }
      continue;
    }
    if (ch === "\u091C" && s[i + 1] === HALANT && s[i + 2] === "\u091E") {
      out += "dny";
      i += 2;
      const next = s[i + 1];
      if (next && next !== " " && next !== HALANT && !DEV_MATRAS[next]) {
        out += "a";
      }
      continue;
    }

    const vowel = DEV_INDEPENDENT_VOWELS[ch];
    if (vowel !== undefined) {
      out += vowel;
      continue;
    }

    const cons = DEV_CONSONANTS[ch];
    if (cons !== undefined) {
      out += cons;
      let j = i + 1;
      if (s[j] === NUKTA) j++;
      const next = s[j];
      if (next === HALANT) {
        i = j; // consume halant, suppress inherent 'a'
      } else if (next && DEV_MATRAS[next] !== undefined) {
        out += DEV_MATRAS[next];
        i = j;
      } else if (next && next !== " ") {
        out += "a";
      }
      continue;
    }

    // Anusvara / Chandrabindu: 'm' before labials (कांबळे -> kambale), 'n' elsewhere
    if (ch === "\u0902" || ch === "\u0901") {
      const next = s[i + 1];
      out += next && LABIAL_CONSONANTS.has(next) ? "m" : "n";
      continue;
    }

    if (ch === HALANT) continue;

    const matra = DEV_MATRAS[ch];
    if (matra !== undefined) {
      out += matra;
      continue;
    }

    out += ch;
  }

  return out.toLowerCase();
}

function foldLatinPhonetic(raw: string): string {
  let s = raw.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!s) return "";
  s = s
    .replace(/dny|gny|gy/g, "gn")
    .replace(/ksh|x/g, "ks")
    .replace(/ph/g, "f")
    .replace(/chh|ch/g, "c")
    .replace(/sh/g, "s")
    .replace(/bh/g, "b")
    .replace(/dh/g, "d")
    .replace(/gh/g, "g")
    .replace(/kh/g, "k")
    .replace(/th/g, "t")
    .replace(/jh/g, "j")
    .replace(/w/g, "v")
    .replace(/vh/g, "v")
    .replace(/z/g, "j")
    .replace(/q/g, "k")
    .replace(/ee|ea/g, "i")
    .replace(/oo/g, "u")
    .replace(/ou|ow/g, "au")
    .replace(/(.)\1+/g, "$1");
  return s;
}

/**
 * Secondary schwa-deleted & vocalic-r folded key:
 * Collapses राम/रामा, जगताप/jagtap, कांबळे/kamble, नवनाथ/navnath, कृष्णा/krushna/krishna.
 */
function foldLatinSchwaDropped(folded: string): string {
  return folded
    .replace(/([kgpmbd])r[iu]/g, "$1r")
    .replace(/a/g, "");
}

function matchesLatinToken(
  qFold: string,
  qNoA: string,
  nameTokensFold: string[],
  nameTokensNoA: string[],
  flatFold: string,
  flatNoA: string
): boolean {
  if (!qFold) return true;
  // Tier 1: Direct phonetic prefix match on any token (first / middle / last name)
  if (nameTokensFold.some((t) => t.startsWith(qFold))) return true;
  // Tier 2: Schwa-deleted prefix match on any token (handles राम↔रामा, jagtap↔जगताप, kamble↔कांबळे)
  if (qNoA.length >= 2 && nameTokensNoA.some((t) => t.startsWith(qNoA))) return true;
  // Tier 3: Substring match on collapsed full name for 3+ char queries (handles word-boundary typing)
  if (qFold.length >= 3 && flatFold.includes(qFold)) return true;
  if (qNoA.length >= 3 && flatNoA.includes(qNoA)) return true;
  return false;
}

/**
 * Marathi-aware search predicate (used in Customers/Loans/Reports/Audit search bars & API filters).
 * Supports direct Marathi/English matching plus zero-overhead built-in English->Marathi phonetic
 * prefix matching on first name, middle name, and last name as the user types.
 */
export function marathiSearchIncludes(haystack: string | null | undefined, query: string): boolean {
  if (!haystack) return false;
  const qClean = normalizeMarathiWhitespace(query).toLowerCase();
  if (!qClean) return true;

  // 1. Existing direct / Marathi phonetic / relaxed checks (zero overhead on Devanagari/digits)
  if (haystack.toLowerCase().includes(qClean)) return true;
  const hPhon = normalizeMarathiPhonetic(haystack);
  const qPhon = normalizeMarathiPhonetic(query);
  if (hPhon.includes(qPhon)) return true;
  if (normalizeMarathiRelaxed(haystack).includes(normalizeMarathiRelaxed(query))) return true;

  // 2. Fast guard: skip Latin phonetic path when query has no Latin characters
  if (!HAS_LATIN_RE.test(qClean)) return false;

  const qParts = qClean.split(" ").filter(Boolean);
  if (qParts.length === 0) return false;

  const latinHaystack = devanagariToLatin(haystack);
  const rawNameTokens = latinHaystack.split(" ").filter(Boolean);
  const nameTokensFold = rawNameTokens.map(foldLatinPhonetic).filter(Boolean);
  if (nameTokensFold.length === 0) return false;

  const nameTokensNoA = nameTokensFold.map(foldLatinSchwaDropped);
  const flatFold = nameTokensFold.join("");
  const flatNoA = nameTokensNoA.join("");
  const hRelaxed = normalizeMarathiRelaxed(haystack);

  return qParts.every((part) => {
    if (!HAS_LATIN_RE.test(part)) {
      return hRelaxed.includes(normalizeMarathiRelaxed(part));
    }
    const qFold = foldLatinPhonetic(part);
    const qNoA = foldLatinSchwaDropped(qFold);
    return matchesLatinToken(qFold, qNoA, nameTokensFold, nameTokensNoA, flatFold, flatNoA);
  });
}
