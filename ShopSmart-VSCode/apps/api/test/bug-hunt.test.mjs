import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { createPayFastSignature } from "../src/payfast.ts";

const repositoryRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const apiEntryPoint = fileURLToPath(new URL("../src/server.ts", import.meta.url));
const testDataDirectory = mkdtempSync(join(tmpdir(), "shopsmart-bugtest-"));
let apiProcess;
let baseUrl;
let processOutput = "";
let apiPort;
let apiEnvironment;
let customerToken;

async function freePort() {
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = listener.address();
  if (!address || typeof address === "string") throw new Error("Could not reserve a port");
  listener.close();
  await once(listener, "close");
  return address.port;
}

async function waitForApi() {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (apiProcess.exitCode !== null) throw new Error(`Test API exited early:\n${processOutput}`);
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Test API did not start:\n${processOutput}`);
}

function startApi() {
  apiProcess = spawn(process.execPath, [apiEntryPoint], {
    cwd: repositoryRoot,
    env: apiEnvironment,
    stdio: ["ignore", "pipe", "pipe"]
  });
  apiProcess.stdout.setEncoding("utf8");
  apiProcess.stderr.setEncoding("utf8");
  apiProcess.stdout.on("data", (c) => { processOutput += c; });
  apiProcess.stderr.on("data", (c) => { processOutput += c; });
}

async function stopApi() {
  if (!apiProcess || apiProcess.exitCode !== null) return;
  const exited = once(apiProcess, "exit");
  apiProcess.kill();
  await exited;
}

async function api(path, init = {}) {
  const response = await fetch(`${baseUrl}${path}`, init);
  const body = response.headers.get("content-type")?.includes("application/json")
    ? await response.json()
    : await response.text();
  return { response, body };
}

function jsonRequest(method, body, token) {
  return {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body)
  };
}

async function adminLogin(password) {
  const login = await api("/api/admin/login", jsonRequest("POST", { email: "admin@shopsmart.co.za", password }));
  assert.equal(login.response.status, 200, JSON.stringify(login.body));
  return login.body.token;
}

function availableAt(balances, sku) {
  const b = balances.find((i) => i.sku === sku && i.location_id === "LOC-JHB-WH");
  assert.ok(b, `no balance for ${sku} at LOC-JHB-WH`);
  return b.available;
}

async function placeOrder(lines, deliveryMethod = "standard", customerToken, email = `bug-${Date.now()}@example.test`) {
  return api("/api/orders", jsonRequest("POST", {
    lines, delivery_method: deliveryMethod, province: "Gauteng",
    full_name: "Bug Hunter", email, country_code: "+27", phone: "82 555 0101",
    address_line1: "1 Bug Street", address_line2: "", city: "Johannesburg", postal_code: "2000",
    consent_marketing: false, consent_profiling: false
  }, customerToken));
}

async function registerCustomer(email = `customer-${Date.now()}@example.test`, password = "CustomerPassword2026!") {
  const registration = await api("/api/customer/register", jsonRequest("POST", {
    full_name: "Bug Hunter Customer",
    email,
    phone: "+27 82 555 0101",
    password,
    consent_marketing: false,
    consent_profiling: false
  }));
  assert.equal(registration.response.status, 201, JSON.stringify(registration.body));
  const login = await api("/api/customer/login", jsonRequest("POST", { email, password }));
  assert.equal(login.response.status, 200, JSON.stringify(login.body));
  return login.body.token;
}

async function receiveStock(token, sku, quantity) {
  return api("/api/admin/inventory/receive", jsonRequest("POST", {
    sku, location_id: "LOC-JHB-WH", quantity,
    reason: "Test stock receipt", lot_code: `LOT-${Date.now()}`, expiry_date: "2027-12-31"
  }, token));
}

before(async () => {
  apiPort = await freePort();
  baseUrl = `http://127.0.0.1:${apiPort}`;
  apiEnvironment = {
    ...process.env, PORT: String(apiPort), NODE_ENV: "test",
    SHOPSMART_DB_PATH: join(testDataDirectory, "shopsmart-bugtest.sqlite"),
    SHOPSMART_BOOTSTRAP_ADMIN_PASSWORD: "TestBootstrapPassword2026!",
    SHOPSMART_STOREFRONT_URL: "http://localhost:5183",
    SHOPSMART_PUBLIC_API_URL: "https://api.shopsmart.test",
    PAYFAST_MODE: "sandbox", PAYFAST_MERCHANT_ID: "10000100",
    PAYFAST_MERCHANT_KEY: "test-merchant-key", PAYFAST_PASSPHRASE: "test-passphrase",
    PAYFAST_ENABLED: "true", PAYFAST_TEST_SKIP_REMOTE_VALIDATION: "true"
  };
  delete apiEnvironment.RESEND_API_KEY;
  delete apiEnvironment.SHOPSMART_EMAIL_FROM;
  startApi();
  await waitForApi();
  customerToken = await registerCustomer();
});

after(async () => {
  await stopApi();
  rmSync(testDataDirectory, { recursive: true, force: true });
});

test("order creation rejects unknown SKU", async () => {
  const result = await placeOrder([{ sku: "DOES-NOT-EXIST", quantity: 1 }], "standard", customerToken);
  assert.equal(result.response.status, 400);
});

test("order creation rejects quantity zero", async () => {
  const products = await api("/api/products");
  const sku = products.body[0].sku;
  const result = await placeOrder([{ sku, quantity: 0 }], "standard", customerToken);
  assert.equal(result.response.status, 400);
});

test("delivery fee is free for collect, subtotal >= 500, and standard under 500", async () => {
  const token = await adminLogin("TestBootstrapPassword2026!");

  const cheapSku = "SS-GR-001"; // Rooibos tea, R39.99
  const expensiveSku = "SS-HM-001"; // Cast iron potjie, R449

  await receiveStock(token, cheapSku, 10);
  await receiveStock(token, expensiveSku, 10);

  const cheapResult = await placeOrder([{ sku: cheapSku, quantity: 1 }], "standard", customerToken);
  assert.equal(cheapResult.response.status, 201, JSON.stringify(cheapResult.body));
  const cheapOrder = (await api("/api/admin/orders", {
    headers: { Authorization: `Bearer ${token}` }
  })).body.find((o) => o.order_id === cheapResult.body.order_id);
  assert.equal(cheapOrder.delivery_fee, 59.99, "standard under 500 should charge delivery");

  const collectResult = await placeOrder([{ sku: cheapSku, quantity: 1 }], "collect", customerToken);
  assert.equal(collectResult.response.status, 201, JSON.stringify(collectResult.body));
  const collectOrder = (await api("/api/admin/orders", {
    headers: { Authorization: `Bearer ${token}` }
  })).body.find((o) => o.order_id === collectResult.body.order_id);
  assert.equal(collectOrder.delivery_fee, 0, "collect should be free");

  const expensiveResult = await placeOrder([{ sku: expensiveSku, quantity: 2 }], "standard", customerToken);
  assert.equal(expensiveResult.response.status, 201, JSON.stringify(expensiveResult.body));
  const expensiveOrder = (await api("/api/admin/orders", {
    headers: { Authorization: `Bearer ${token}` }
  })).body.find((o) => o.order_id === expensiveResult.body.order_id);
  assert.ok(expensiveOrder.subtotal >= 500, `subtotal ${expensiveOrder.subtotal} should be >= 500`);
  assert.equal(expensiveOrder.delivery_fee, 0, "subtotal >= 500 should be free delivery");
});

test("placing an order reserves stock; cancelling releases it", async () => {
  const token = await adminLogin("TestBootstrapPassword2026!");
  const products = await api("/api/products");
  const sku = products.body[0].sku;

  await receiveStock(token, sku, 100);
  const before = await api("/api/admin/inventory", { headers: { Authorization: `Bearer ${token}` } });
  const beforeAvailable = availableAt(before.body, sku);

  const placed = await placeOrder([{ sku, quantity: 5 }], "collect", customerToken);
  assert.equal(placed.response.status, 201, JSON.stringify(placed.body));

  const afterPlace = await api("/api/admin/inventory", { headers: { Authorization: `Bearer ${token}` } });
  const afterPlaceAvailable = availableAt(afterPlace.body, sku);
  assert.equal(afterPlaceAvailable, beforeAvailable - 5, "order should reserve stock");

  const cancelled = await api(`/api/admin/orders/${placed.body.order_id}/status`, jsonRequest("PATCH", {
    status: "Cancelled"
  }, token));
  assert.equal(cancelled.response.status, 200, JSON.stringify(cancelled.body));

  const afterCancel = await api("/api/admin/inventory", { headers: { Authorization: `Bearer ${token}` } });
  const afterCancelAvailable = availableAt(afterCancel.body, sku);
  assert.equal(afterCancelAvailable, beforeAvailable, "cancellation should release stock back");
});

test("quantity above available stock is rejected with 409", async () => {
  const token = await adminLogin("TestBootstrapPassword2026!");
  const products = await api("/api/products");
  const sku = products.body[0].sku;

  await receiveStock(token, sku, 2);
  const result = await placeOrder([{ sku, quantity: 999999 }], "collect", customerToken);
  assert.equal(result.response.status, 409, "insufficient stock should return 409");
});

test("supplier delivery idempotency - same delivery ID does not double stock", async () => {
  const token = await adminLogin("TestBootstrapPassword2026!");
  const products = await api("/api/products");
  const sku = products.body[0].sku;

  await receiveStock(token, sku, 50);
  const before = await api("/api/admin/inventory", { headers: { Authorization: `Bearer ${token}` } });
  const beforeAvailable = availableAt(before.body, sku);

  const deliveryId = `IDEMPOTENT-${Date.now()}`;
  const tokenHeader = `Bearer dev-supplier-token-2026`;
  const deliveryBody = {
    supplier_id: "supplier-demo", delivery_id: deliveryId, purchase_order: "PO-IDEM",
    location_code: "JHB-WH", lines: [{ sku, quantity: 10, lot_code: "LOT-1", expiry_date: "2027-12-31" }]
  };

  const first = await api("/api/integrations/suppliers/deliveries", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: tokenHeader },
    body: JSON.stringify(deliveryBody)
  });
  assert.equal(first.response.status, 201, JSON.stringify(first.body));

  const second = await api("/api/integrations/suppliers/deliveries", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: tokenHeader },
    body: JSON.stringify(deliveryBody)
  });
  assert.equal(second.response.status, 200, "duplicate delivery should be accepted");
  assert.equal(second.body.duplicate, true, "second delivery should be marked duplicate");

  const after = await api("/api/admin/inventory", { headers: { Authorization: `Bearer ${token}` } });
  const afterAvailable = availableAt(after.body, sku);
  assert.equal(afterAvailable, beforeAvailable + 10, "duplicate delivery must not double stock");
});

test("supplier delivery rejects unknown product", async () => {
  const result = await api("/api/integrations/suppliers/deliveries", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer dev-supplier-token-2026" },
    body: JSON.stringify({
      supplier_id: "supplier-demo", delivery_id: `BAD-${Date.now()}`, purchase_order: "PO-BAD",
      location_code: "JHB-WH", lines: [{ sku: "FAKE-SKU-999", quantity: 5 }]
    })
  });
  assert.equal(result.response.status, 422, "unknown SKU should be rejected");
});

test("supplier delivery rejects expiry date without lot code", async () => {
  const products = await api("/api/products");
  const sku = products.body[0].sku;
  const result = await api("/api/integrations/suppliers/deliveries", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer dev-supplier-token-2026" },
    body: JSON.stringify({
      supplier_id: "supplier-demo", delivery_id: `LOT-${Date.now()}`, purchase_order: "PO-LOT",
      location_code: "JHB-WH", lines: [{ sku, quantity: 5, expiry_date: "2027-12-31" }]
    })
  });
  assert.equal(result.response.status, 422, "expiry without lot code should be rejected");
});

test("admin staff with catalogue:view cannot access customers endpoint", async () => {
  const adminToken = await adminLogin("TestBootstrapPassword2026!");
  const staffEmail = `limited-${Date.now()}@example.test`;

  const created = await api("/api/admin/users", jsonRequest("POST", {
    name: "Limited Staff", email: staffEmail,
    password: "LimitedStaffPassword2026!", permissions: ["catalogue:view"]
  }, adminToken));
  assert.equal(created.response.status, 201);

  const staffLogin = await api("/api/admin/login", jsonRequest("POST", {
    email: staffEmail, password: "LimitedStaffPassword2026!"
  }));
  assert.equal(staffLogin.response.status, 200, JSON.stringify(staffLogin.body));

  const denied = await api("/api/admin/customers", {
    headers: { Authorization: `Bearer ${staffLogin.body.token}` }
  });
  assert.equal(denied.response.status, 403, "catalogue:view staff must not access customers");
});

test("PayFast tampered signature is rejected", async () => {
  const products = await api("/api/products");
  const placed = await placeOrder([{ sku: products.body[0].sku, quantity: 1 }], "collect", customerToken);
  assert.equal(placed.response.status, 201);

  const notification = {
    m_payment_id: placed.body.order_id,
    pf_payment_id: "1089250",
    payment_status: "COMPLETE",
    amount_gross: placed.body.checkout.fields.amount,
    merchant_id: "10000100",
    signature: "tampered-signature"
  };
  const result = await api("/api/payments/payfast/notify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(notification).toString()
  });
  assert.equal(result.response.status, 400, "tampered PayFast signature must be rejected");
});
