/**
 * Rebench end-to-end demonstration workflow.
 *
 * Exercises the exact journey from the product spec against a running API:
 * register a business → add a customer → register a broken laptop → ticket →
 * add a component to inventory → quotation → approve → repair + stock deduction →
 * invoice → test payment → complete the ticket.
 *
 * Usage:
 *   DEMO_BASE_URL=http://localhost:4000 node tests/demo-workflow.mjs
 * (DEV activation must be enabled on the server only if you also want the
 *  plan-upgrade step — this script does not require it.)
 *
 * Exits non-zero on the first failed assertion. Prints the demo login so a
 * human can open the same workspace in the UI.
 */
const BASE = (process.env.DEMO_BASE_URL ?? "http://localhost:4000").replace(/\/$/, "");
let cookie = "";
let step = 0;

function pass(label, extra = "") {
  step += 1;
  console.log(`  ✓ [${step}] ${label}${extra ? ` — ${extra}` : ""}`);
}

async function call(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.getSetCookie?.() ?? [];
  if (setCookie.length) cookie = setCookie.map((c) => c.split(";")[0]).join("; ");
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`${method} ${path} failed (${res.status}): ${JSON.stringify(data)}`);
  }
  return data;
}

function assert(cond, message) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${message}`);
}

async function main() {
  console.log(`\nRebench demo workflow against ${BASE}\n`);

  const stamp = Date.now();
  const email = `demo-${stamp}@example.com`;
  const password = "demo-password-123";

  // 1. Register a repair business
  const reg = await call("POST", "/api/auth/register", {
    businessName: "Pune Laptop Care (Demo)",
    ownerName: "Demo Owner",
    email,
    password,
    phone: "+91-9000000001",
  });
  pass("Registered repair business", reg.organisation.name);

  // 2. Add a customer
  const cust = await call("POST", "/api/customers", {
    name: "Asha Verma",
    phone: "9876543210",
    email: "asha.verma@example.com",
  });
  pass("Added customer", cust.customer.name);

  // 3. Register a broken laptop
  const dev = await call("POST", "/api/devices", {
    customerId: cust.customer.id,
    type: "laptop",
    manufacturer: "Lenovo",
    model: "ThinkPad T480",
    serialNumber: "PC-DEMO-001",
    conditionNotes: "Small crack bottom-left of bezel",
  });
  pass("Registered broken laptop", "Lenovo ThinkPad T480");

  // 4. Create the repair ticket
  const ticketRes = await call("POST", "/api/tickets", {
    customerId: cust.customer.id,
    deviceId: dev.device.id,
    reportedProblem: "Screen flickers and goes black after a few minutes",
    priority: "high",
    warrantyMonths: 3,
  });
  const ticket = ticketRes.ticket;
  pass("Created repair ticket", ticket.number);

  // 5. Add a replacement component to inventory (opening stock 4)
  const itemRes = await call("POST", "/api/inventory/items", {
    name: "Display assembly T480",
    sku: `SCR-T480-${stamp}`,
    category: "Displays",
    barcode: `890${stamp}`.slice(0, 13),
    quantity: 4,
    minStock: 1,
    costPriceCents: 650000,
    sellingPriceCents: 850000,
    location: "Shelf A1",
  });
  const item = itemRes.item;
  pass("Added replacement component to inventory", `${item.name} × ${item.quantity}`);

  // 6. Produce a quotation and record explicit customer approval
  const quoteRes = await call("POST", "/api/quotations", {
    ticketId: ticket.id,
    lines: [
      { kind: "labour", description: "Display replacement labour", qty: 1, unitPriceCents: 120000 },
      { kind: "part", description: "Display assembly T480", qty: 1, unitPriceCents: 850000, inventoryItemId: item.id },
    ],
    discountCents: 0,
    taxRateBps: 1800,
    validUntil: new Date(Date.now() + 7 * 86400000).toISOString(),
  });
  const quote = quoteRes.quotation;
  // (120000 + 850000) * 1.18 = 1,144,600
  assert(quote.totalCents === 1144600, `quote total ${quote.totalCents} expected 1144600`);
  pass("Produced quotation with server-side totals", `${quote.number} ₹${(quote.totalCents / 100).toLocaleString("en-IN")} incl. 18% tax`);

  await call("POST", `/api/quotations/${quote.id}/send`, {});
  const approved = await call("POST", `/api/quotations/${quote.id}/approve`, {
    method: "in_person",
    approvedByName: "Asha Verma",
  });
  assert(approved.quotation.status === "approved", "quotation approved");
  pass("Sent quotation and recorded explicit customer approval");

  // 7. Start the repair and deduct the component from stock
  await call("POST", `/api/tickets/${ticket.id}/status`, { status: "diagnosing" });
  await call("POST", `/api/tickets/${ticket.id}/status`, { status: "repair_in_progress" });
  const partRes = await call("POST", `/api/tickets/${ticket.id}/parts`, {
    inventoryItemId: item.id,
    qty: 1,
    idempotencyKey: `demo-${stamp}-apply-1`,
  });
  assert(partRes.itemQuantity === 3, `stock after deduction ${partRes.itemQuantity} expected 3`);
  pass("Completed diagnosis, started repair and deducted the component", "stock 4 → 3");

  await call("POST", `/api/tickets/${ticket.id}/status`, { status: "quality_check" });
  pass("Moved repair to quality check");

  // 8. Generate the invoice from the approved quotation
  const invRes = await call("POST", `/api/quotations/${quote.id}/convert-to-invoice`, {});
  const invoice = invRes.invoice;
  assert(invoice.totalCents === quote.totalCents, "invoice total matches quote");
  pass("Generated invoice from approved quotation", invoice.number);

  // 9. Record a (test) payment in full
  const payRes = await call("POST", `/api/invoices/${invoice.id}/payments`, {
    amountCents: invoice.totalCents,
    method: "upi",
    reference: `demo-test-${stamp}`,
  });
  assert(payRes.invoice.status === "paid", "invoice paid");
  pass("Recorded full test payment (UPI)", payRes.invoice.number);

  // 10. Complete the ticket and verify the dashboard reflects reality
  await call("POST", `/api/tickets/${ticket.id}/status`, { status: "ready_for_collection" });
  const done = await call("POST", `/api/tickets/${ticket.id}/status`, { status: "completed" });
  assert(done.ticket.warrantyExpiresAt, "warranty expiry set on completion");
  pass("Completed the repair ticket", `warranty until ${new Date(done.ticket.warrantyExpiresAt).toLocaleDateString("en-IN")}`);

  const dash = await call("GET", "/api/dashboard");
  assert(dash.revenueCents >= invoice.totalCents, "dashboard revenue includes demo payment");
  assert(dash.outstandingCents === 0, "dashboard outstanding is zero after payment");
  pass("Dashboard shows the real revenue and zero outstanding");

  const itemAfter = await call("GET", `/api/inventory/items/${item.id}`);
  assert(itemAfter.item.quantity === 3, "final stock check");
  pass("Final stock verified", `× ${itemAfter.item.quantity}`);

  console.log("\n✅ Demo workflow completed successfully.\n");
  console.log("Demo workspace login (use these in the web UI):");
  console.log(`  Email:    ${email}`);
  console.log(`  Password: ${password}`);
  console.log(`  Ticket:   ${ticket.number}   Invoice: ${invoice.number}   Quotation: ${quote.number}`);
  console.log("  Note: the verification email for this account was written to the API dev outbox\n        (apps/api/outbox/emails.jsonl) because SMTP is not configured in this demo.\n");
}

main().catch((err) => {
  console.error(`\n❌ Demo failed: ${err.message}\n`);
  process.exit(1);
});
