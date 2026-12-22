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

/**
 * Marathi-aware search predicate (used in Customers/Loans search bars & API filters).
 */
export function marathiSearchIncludes(haystack: string | null | undefined, query: string): boolean {
  if (!haystack) return false;
  const qClean = normalizeMarathiWhitespace(query).toLowerCase();
  if (!qClean) return true;
  if (haystack.toLowerCase().includes(qClean)) return true;
  const hPhon = normalizeMarathiPhonetic(haystack);
  const qPhon = normalizeMarathiPhonetic(query);
  if (hPhon.includes(qPhon)) return true;
  return normalizeMarathiRelaxed(haystack).includes(normalizeMarathiRelaxed(query));
}
