import { describe, expect, it } from "vitest";
import {
  compareMarathiNames,
  devanagariToLatin,
  findMarathiCustomerMatches,
  marathiSearchIncludes,
} from "@/lib/names/marathi-match";
import { PDF_SOURCE_ENTRIES } from "@/lib/reconciliation/pdf-source-data";
import { parseBulkLoansCsv } from "@/lib/bulk/csv-parser";

describe("Marathi Customer Name Normalization & Fuzzy Matching", () => {
  it("matches required Marathi spelling examples with HIGH confidence", () => {
    expect(compareMarathiNames("मयूर पंडित", "मयुर पंडित").confidence).toBe("HIGH");
    expect(compareMarathiNames("सतिश दळवी", "सतीष दळवी").confidence).toBe("HIGH");
    expect(compareMarathiNames("कृष्णा राऊत", "कृष्णा राउत").confidence).toBe("HIGH");
    expect(compareMarathiNames("मयूर जाधव", "मयुर जाधव").confidence).toBe("HIGH");
    expect(compareMarathiNames("कपिल रणदिवे", "कपील रणदीवे").confidence).toBe("HIGH");
    expect(compareMarathiNames("स्वप्निल साळुंखे", "स्वपनिल साळुंखे").confidence).toBe("HIGH");
  });

  it("matches श/ष, शु/शू, शी/शि, and य/्य variations", () => {
    expect(compareMarathiNames("शूभम कोकणे", "शुभम कोकणे").confidence).toBe("HIGH");
    expect(compareMarathiNames("शीतल पाटील", "शितल पाटील").confidence).toBe("HIGH");
    expect(compareMarathiNames("प्रथमेश सुर्यवंशी", "प्रथमेश सूर्यवंशी").confidence).toBe("HIGH");
  });

  it("NEVER merges genuinely different customers", () => {
    expect(compareMarathiNames("गणेश चव्हाण", "गणेश पांचाळ").confidence).toBe("NONE");
    expect(compareMarathiNames("मयूर पंडित", "मयूर जाधव").confidence).toBe("NONE");
    expect(compareMarathiNames("अजय देशमुख", "विजय देशमुख").confidence).not.toBe("HIGH");
    expect(compareMarathiNames("विकास काळे", "विलास लोंढे").confidence).toBe("NONE");
  });

  it("returns high-confidence existing customer in lookup and supports Marathi search", () => {
    const existing = [
      { id: "c1", customer_code: "CUST-0070", full_name: "मयूर पंडित" },
      { id: "c2", customer_code: "CUST-0061", full_name: "सतिश दळवी" },
      { id: "c3", customer_code: "CUST-0072", full_name: "कृष्णा राऊत" },
    ];
    const lookup = findMarathiCustomerMatches("मयुर पंडित", existing);
    expect(lookup.highConfidenceMatch?.id).toBe("c1");
    expect(marathiSearchIncludes("सतिश दळवी", "सतीष")).toBe(true);
    expect(marathiSearchIncludes("कृष्णा राऊत", "राउत")).toBe(true);
  });

  it("detects Marathi spelling duplicates inside bulk CSV input", () => {
    const csv = `name,loan_start_date,daily_collection_start_date,loan_amount,loan_tenure,per_day_collection
मयूर पंडित,2026-12-19,2026-12-20,20000,60,500
मयुर पंडित,2026-12-19,2026-12-20,20000,60,500`;
    const res = parseBulkLoansCsv(csv, [], "2026-12-22");
    expect(res.hasErrors).toBe(true);
    expect(res.rows[1].isDuplicateInCsv).toBe(true);
  });

  it("matches English typing against Marathi first names, last names, and phonetic variants", () => {
    expect(devanagariToLatin("रामा पाटील")).toBe("rama patil");
    expect(devanagariToLatin("कांबळे")).toBe("kambale");

    // Prefix matching as user starts typing (first name & last name)
    expect(marathiSearchIncludes("राहुल पाटील", "p")).toBe(true);
    expect(marathiSearchIncludes("राहुल पाटील", "pat")).toBe(true);
    expect(marathiSearchIncludes("राहुल पाटील", "pateel")).toBe(true);
    expect(marathiSearchIncludes("राहुल पाटील", "rah")).toBe(true);
    expect(marathiSearchIncludes("राहुल पाटील", "rahul pat")).toBe(true);
    expect(marathiSearchIncludes("राहुल पाटील", "rahul jad")).toBe(false);

    // Schwa deletion (राम <-> रामा, जगताप <-> jagtap, कांबळे <-> kamble, नवनाथ <-> navnath)
    expect(marathiSearchIncludes("राम शिंदे", "rama")).toBe(true);
    expect(marathiSearchIncludes("रामा चौगुले", "ram")).toBe(true);
    expect(marathiSearchIncludes("रामा चौगुले", "choug")).toBe(true);
    expect(marathiSearchIncludes("जगताप", "jagtap")).toBe(true);
    expect(marathiSearchIncludes("जगताप", "jagt")).toBe(true);
    expect(marathiSearchIncludes("कांबळे", "kamble")).toBe(true);
    expect(marathiSearchIncludes("नवनाथ सकट", "navnath")).toBe(true);

    // Common Marathi spelling variations (v/w, sh/s, ee/i, oo/u, krushna/krishna, dny/gy, ksh/x)
    expect(marathiSearchIncludes("मयूर पंडित", "may")).toBe(true);
    expect(marathiSearchIncludes("मयूर पंडित", "mayoor")).toBe(true);
    expect(marathiSearchIncludes("सतीष दळवी", "satish")).toBe(true);
    expect(marathiSearchIncludes("सतीष दळवी", "dalvi")).toBe(true);
    expect(marathiSearchIncludes("कृष्णा राऊत", "krushna")).toBe(true);
    expect(marathiSearchIncludes("कृष्णा राऊत", "krishna")).toBe(true);
    expect(marathiSearchIncludes("कृष्णा राऊत", "raoot")).toBe(true);
    expect(marathiSearchIncludes("गणेश चव्हाण", "chavan")).toBe(true);
    expect(marathiSearchIncludes("गणेश चव्हाण", "chawhan")).toBe(true);
    expect(marathiSearchIncludes("प्रथमेश सूर्यवंशी", "suryawanshi")).toBe(true);
    expect(marathiSearchIncludes("ज्ञानेश्वर", "gyan")).toBe(true);
    expect(marathiSearchIncludes("ज्ञानेश्वर", "dnya")).toBe(true);
    expect(marathiSearchIncludes("अक्षय", "axay")).toBe(true);
    expect(marathiSearchIncludes("फडके", "fadke")).toBe(true);

    // Mixed Marathi + English query
    expect(marathiSearchIncludes("राम पाटील", "राम pat")).toBe(true);
    expect(marathiSearchIncludes("राम पाटील", "राम jad")).toBe(false);

    // Does not falsely match unrelated names
    expect(marathiSearchIncludes("गणेश चव्हाण", "pa")).toBe(false);
    expect(marathiSearchIncludes("स्वप्निल साळुंखे", "p")).toBe(false);
  });
});

describe("PDF Source of Truth transcription integrity", () => {
  it("contains 68 primary customer entries + 6 Page 4 Term #2 renewal entries", () => {
    const primary = PDF_SOURCE_ENTRIES.filter((e) => !e.isTermRenewalNote);
    const renewals = PDF_SOURCE_ENTRIES.filter((e) => e.isTermRenewalNote);
    expect(primary).toHaveLength(68);
    expect(renewals).toHaveLength(6);

    const primaryPrincipal = primary.reduce((a, e) => a + e.principalAmount, 0);
    expect(primaryPrincipal).toBe(1410000); // Exact match to PDF Page 4 #8 BF 1,410,000

    // Verify कैलास दास Term #2 is ₹40,000 / ₹1,000/day × 60d = ₹60,000
    const kailas = renewals.find((r) => r.name === "कैलास दास");
    expect(kailas?.principalAmount).toBe(40000);
    expect(kailas?.dailyInstallment).toBe(1000);
    expect(kailas?.durationDays).toBe(60);
    expect(kailas?.recoveryAmount).toBe(60000);
  });
});
