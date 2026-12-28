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

async function publicProducts() {
  const result = await api("/api/products/all");
  assert.equal(result.response.status, 200, JSON.stringify(result.body));
  return result.body;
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
  const sku = (await publicProducts())[0].sku;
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
  const sku = (await publicProducts())[0].sku;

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
  const sku = (await publicProducts())[0].sku;

  await receiveStock(token, sku, 2);
  const result = await placeOrder([{ sku, quantity: 999999 }], "collect", customerToken);
  assert.equal(result.response.status, 409, "insufficient stock should return 409");
});

test("catalogue pagination returns the documented object shape", async () => {
  const firstPage = await api("/api/products?page=1&limit=12");
  assert.equal(firstPage.response.status, 200);
  assert.ok(Array.isArray(firstPage.body.items));
  assert.equal(firstPage.body.page, 1);
  assert.equal(firstPage.body.limit, 12);
  assert.ok(firstPage.body.total > 0);
  assert.equal(firstPage.body.totalPages, Math.ceil(firstPage.body.total / 12));
  assert.equal(firstPage.body.items.length, Math.min(12, firstPage.body.total));
  assert.ok(firstPage.body.categories.length > 0);
  assert.ok(Array.isArray(firstPage.body.subcategories));

  const secondPage = await api("/api/products?page=2&limit=12");
  assert.equal(secondPage.response.status, 200);
  assert.equal(secondPage.body.page, 2);
  const firstSkus = firstPage.body.items.map((product) => product.sku);
  const secondSkus = secondPage.body.items.map((product) => product.sku);
  assert.ok(secondSkus.every((sku) => !firstSkus.includes(sku)), "pages must not repeat products");

  const category = firstPage.body.categories[0];
  const categoryPage = await api(`/api/products?category=${encodeURIComponent(category)}&page=1&limit=5`);
  assert.equal(categoryPage.response.status, 200);
  assert.ok(categoryPage.body.items.every((product) => product.category === category));
  const categoryTotal = await api(`/api/products?category=${encodeURIComponent(category)}&page=1&limit=100`);
  assert.equal(categoryPage.body.total, categoryTotal.body.total);

  const invalidPage = await api("/api/products?page=99999");
  assert.equal(invalidPage.response.status, 200);
  assert.equal(invalidPage.body.page, invalidPage.body.totalPages, "page should clamp to the last page");
});

test("supplier delivery idempotency - same delivery ID does not double stock", async () => {
  const token = await adminLogin("TestBootstrapPassword2026!");
  const sku = (await publicProducts())[0].sku;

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
  const sku = (await publicProducts())[0].sku;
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

test("demo admin session is read-only", async () => {
  const demo = await api("/api/admin/demo-session", jsonRequest("POST", {}));
  assert.equal(demo.response.status, 200);
  assert.equal(demo.body.demo, true);
  const token = demo.body.token;

  const products = await api("/api/admin/products", { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(products.response.status, 200);
  const sku = products.body[0].sku;

  const blockedUpdate = await api(`/api/admin/products/${sku}`, jsonRequest("PATCH", { price: 1 }, token));
  assert.equal(blockedUpdate.response.status, 403, "demo admin must not update products");

  const blockedCreate = await api("/api/admin/users", jsonRequest("POST", {
    name: "Blocked User", email: `blocked-${Date.now()}@example.test`,
    password: "BlockedPassword2026!", role: "Viewer", permissions: []
  }, token));
  assert.equal(blockedCreate.response.status, 403, "demo admin must not create users");
});

test("demo customer session is read-only", async () => {
  const demo = await api("/api/customer/demo-session", jsonRequest("POST", {}));
  assert.equal(demo.response.status, 200);
  assert.equal(demo.body.demo, true);
  const token = demo.body.token;

  const account = await api("/api/customer/account", { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(account.response.status, 200);
  assert.equal(account.body.customer_id, "CUST-DEMO");
  assert.equal(account.body.name, "Demo Customer");

  const order = await api("/api/orders", jsonRequest("POST", {
    lines: [{ sku: (await publicProducts())[0].sku, quantity: 1 }],
    delivery_method: "collect", province: "Gauteng", full_name: "Demo Customer",
    email: "demo@shopsmart.test", country_code: "+27", phone: "82 555 0100",
    address_line1: "", address_line2: "", city: "", postal_code: "",
    consent_marketing: false, consent_profiling: false
  }, token));
  assert.equal(order.response.status, 403, "demo customer must not place orders");

  const privacy = await api("/api/customer/privacy-request", jsonRequest("POST", { request_type: "access" }, token));
  assert.equal(privacy.response.status, 403, "demo customer must not submit privacy requests");
});

test("catalogue search filters by name, SKU and description", async () => {
  const all = await publicProducts();
  const target = all[0];
  const searchTerm = target.name.slice(0, 4).toLowerCase();

  const byName = await api(`/api/products?search=${encodeURIComponent(searchTerm)}&page=1&limit=100`);
  assert.equal(byName.response.status, 200);
  assert.ok(byName.body.items.length > 0, "search by name should return results");
  assert.ok(byName.body.items.some((item) => item.sku === target.sku), "searched product should appear");

  const bySku = await api(`/api/products?search=${encodeURIComponent(target.sku.slice(0, 4))}&page=1&limit=100`);
  assert.equal(bySku.response.status, 200);
  assert.ok(bySku.body.items.some((item) => item.sku === target.sku), "search by SKU should find the product");

  const noMatch = await api(`/api/products?search=${encodeURIComponent("zzznomatch")}&page=1&limit=100`);
  assert.equal(noMatch.response.status, 200);
  assert.equal(noMatch.body.items.length, 0, "search with no matches should return empty");
});

test("catalogue price range filter", async () => {
  const all = await publicProducts();
  const prices = all.map((item) => item.price).filter((p) => Number.isFinite(p));
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const mid = (min + max) / 2;

  const affordable = await api(`/api/products?max_price=${mid}&page=1&limit=100`);
  assert.equal(affordable.response.status, 200);
  assert.ok(affordable.body.items.length > 0, "max price filter should return results");
  assert.ok(affordable.body.items.every((item) => item.price <= mid), "all results should be at or below max price");

  const premium = await api(`/api/products?min_price=${mid}&page=1&limit=100`);
  assert.equal(premium.response.status, 200);
  assert.ok(premium.body.items.every((item) => item.price >= mid), "all results should be at or above min price");

  const range = await api(`/api/products?min_price=${min}&max_price=${mid}&page=1&limit=100`);
  assert.equal(range.response.status, 200);
  assert.ok(range.body.items.every((item) => item.price >= min && item.price <= mid), "range filter should bound prices");
});

test("catalogue search combined with category and pagination", async () => {
  const categories = (await api("/api/products?page=1&limit=100")).body.categories;
  const category = categories[0];
  const searchTerm = "a";

  const result = await api(`/api/products?category=${encodeURIComponent(category)}&search=${encodeURIComponent(searchTerm)}&page=1&limit=10`);
  assert.equal(result.response.status, 200);
  assert.ok(result.body.items.every((item) => item.category === category), "all results should be in the selected category");
  assert.ok(result.body.items.length > 0, "category+search should return results");
});

test("PayFast tampered signature is rejected", async () => {
  const placed = await placeOrder([{ sku: (await publicProducts())[0].sku, quantity: 1 }], "collect", customerToken);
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
