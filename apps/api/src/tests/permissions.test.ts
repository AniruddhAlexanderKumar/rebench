import { describe, expect, it } from "vitest";
import { can } from "../middleware/permissions.js";
import { PLANS, effectivePlan } from "../billing/plans.js";

describe("RBAC matrix", () => {
  it("owner can do everything including billing and employees", () => {
    expect(can("owner", "org:billing")).toBe(true);
    expect(can("owner", "employee:manage")).toBe(true);
    expect(can("owner", "org:delete")).toBe(true);
    expect(can("owner", "ticket:status")).toBe(true);
  });
  it("manager cannot manage billing or employees", () => {
    expect(can("manager", "org:billing")).toBe(false);
    expect(can("manager", "employee:manage")).toBe(false);
    expect(can("manager", "invoice:create")).toBe(true);
    expect(can("manager", "payment:refund")).toBe(true);
  });
  it("technician cannot record payments or see advanced reports", () => {
    expect(can("technician", "payment:create")).toBe(false);
    expect(can("technician", "payment:refund")).toBe(false);
    expect(can("technician", "report:advanced")).toBe(false);
    expect(can("technician", "ticket:parts")).toBe(true);
    expect(can("technician", "quote:create")).toBe(true);
  });
  it("receptionist can record payments but not edit inventory", () => {
    expect(can("receptionist", "payment:create")).toBe(true);
    expect(can("receptionist", "inventory:create")).toBe(false);
    expect(can("receptionist", "ticket:create")).toBe(true);
    expect(can("receptionist", "ticket:parts")).toBe(false);
  });
});

describe("plan configuration", () => {
  it("matches the published pricing tiers", () => {
    expect(PLANS.free.monthlyPriceCents).toBe(0);
    expect(PLANS.free.ticketsPerMonth).toBe(20);
    expect(PLANS.pro.monthlyPriceCents).toBe(39900);
    expect(PLANS.business.monthlyPriceCents).toBe(99900);
    expect(PLANS.business.multipleBranches).toBe(true);
    expect(PLANS.pro.multipleBranches).toBe(false);
  });
  it("effectivePlan falls back to free after period end", () => {
    const past = new Date(Date.now() - 1000);
    expect(
      effectivePlan({ plan: "pro", planStatus: "active", currentPeriodEnd: past }).id,
    ).toBe("free");
    const future = new Date(Date.now() + 86400000);
    expect(
      effectivePlan({ plan: "pro", planStatus: "active", currentPeriodEnd: future }).id,
    ).toBe("pro");
    expect(
      effectivePlan({ plan: "free", planStatus: "active", currentPeriodEnd: past }).id,
    ).toBe("free");
  });
});
