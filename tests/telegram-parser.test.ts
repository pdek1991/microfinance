import { describe, expect, it } from "vitest";
import { parseTelegramMessage } from "@/lib/telegram/parser";

describe("Telegram Command & Line Parser", () => {
  it("parses preferred pipe-separated /pay format", () => {
    const parsed = parseTelegramMessage("/pay\nCUST-0001 | LN-0001 | 1000 | 12/12/2026");
    expect(parsed.command).toBe("PAY");
    expect(parsed.entries).toHaveLength(1);
    expect(parsed.entries[0].customerCode).toBe("CUST-0001");
    expect(parsed.entries[0].loanCode).toBe("LN-0001");
    expect(parsed.entries[0].amount).toBe(1000);
    expect(parsed.entries[0].dateISO).toBe("2026-12-12");
    expect(parsed.entries[0].parseErrorCode).toBeNull();
  });

  it("parses comma-separated /batch with common DATE header", () => {
    const parsed = parseTelegramMessage(
      "/batch\nDATE: 12/12/2026\n\nRahul Patil, 1000\nSuresh More, 900\nAmit Jadhav, 1000"
    );
    expect(parsed.command).toBe("BATCH");
    expect(parsed.commonDateISO).toBe("2026-12-12");
    expect(parsed.entries).toHaveLength(3);
    expect(parsed.entries[0].customerQuery).toBe("Rahul Patil");
    expect(parsed.entries[1].amount).toBe(900);
    expect(parsed.entries[2].dateISO).toBe("2026-12-12");
  });

  it("parses space-separated /pay and enforces preview confirmation", () => {
    const parsed = parseTelegramMessage("/pay Rahul Patil 1000 12/12/2026");
    expect(parsed.command).toBe("PAY");
    expect(parsed.entries[0].customerQuery).toBe("Rahul Patil");
    expect(parsed.entries[0].amount).toBe(1000);
    expect(parsed.entries[0].dateISO).toBe("2026-12-12");
    expect(parsed.entries[0].requiresPreviewConfirmation).toBe(true);
  });

  it("detects malformed date and invalid amount without crashing", () => {
    const parsed = parseTelegramMessage(
      "/batch\nRahul Patil, -500, 12/12/2026\nSuresh More, 900, 31/02/2026"
    );
    expect(parsed.entries[0].parseErrorCode).toBe("INVALID_AMOUNT");
    expect(parsed.entries[1].parseErrorCode).toBe("INVALID_DATE");
  });

  it("parses /finish, /preview, /confirm, /cancel", () => {
    expect(parseTelegramMessage("/finish").command).toBe("FINISH");
    expect(parseTelegramMessage("/preview").command).toBe("PREVIEW");
    const conf = parseTelegramMessage("/confirm batch-0001");
    expect(conf.command).toBe("CONFIRM");
    expect(conf.batchCodeArg).toBe("BATCH-0001");
    const canc = parseTelegramMessage("/cancel BATCH-0002");
    expect(canc.command).toBe("CANCEL");
    expect(canc.batchCodeArg).toBe("BATCH-0002");
  });
});
