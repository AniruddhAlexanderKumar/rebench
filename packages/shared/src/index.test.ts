import { describe, expect, it } from "vitest";
import {
  ALLOWED_TRANSITIONS,
  computeTotals,
  formatINR,
  rupeesToCents,
} from "./index.js";

describe("computeTotals", () => {
  it("adds 18% tax on the discounted subtotal", () => {
    const t = computeTotals(
      [
        { qty: 2, unitPriceCents: 10000 },
        { qty: 1, unitPriceCents: 5000 },
      ],
      5000,
      1800,
    );
    expect(t.subtotalCents).toBe(25000);
    expect(t.taxableCents).toBe(20000);
    expect(t.taxCents).toBe(3600);
    expect(t.totalCents).toBe(23600);
  });

  it("never lets discount exceed subtotal", () => {
    const t = computeTotals([{ qty: 1, unitPriceCents: 1000 }], 999999, 1800);
    expect(t.discountCents).toBe(1000);
    expect(t.totalCents).toBe(0);
  });

  it("handles zero tax rate", () => {
    const t = computeTotals([{ qty: 3, unitPriceCents: 333 }], 0, 0);
    expect(t.totalCents).toBe(999);
  });
});

describe("money formatting", () => {
  it("formats INR with Indian grouping", () => {
    expect(formatINR(100000)).toContain("1,000");
    expect(formatINR(150050)).toContain("1,500.50");
  });
  it("parses rupee input to paise", () => {
    expect(rupeesToCents("₹1,299.50")).toBe(129950);
    expect(rupeesToCents("abc")).toBeNaN();
  });
});

describe("ticket transitions", () => {
  it("completed and cancelled are terminal", () => {
    expect(ALLOWED_TRANSITIONS.completed).toEqual([]);
    expect(ALLOWED_TRANSITIONS.cancelled).toEqual([]);
  });
  it("repair flows through workshop states", () => {
    expect(ALLOWED_TRANSITIONS.received).toContain("diagnosing");
    expect(ALLOWED_TRANSITIONS.quality_check).toContain("ready_for_collection");
    expect(ALLOWED_TRANSITIONS.ready_for_collection).toContain("completed");
  });
});
