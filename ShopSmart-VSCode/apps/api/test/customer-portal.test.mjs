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
const testDataDirectory = mkdtempSync(join(tmpdir(), "shopsmart-api-test-"));
let apiProcess;
let baseUrl;
let processOutput = "";
let apiPort;
let apiEnvironment;
let supportConversationId;
let supportAccessToken;
let changedProductSku;
let changedProductPrice;

async function freePort() {
  const listener = createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const address = listener.address();
  if (!address || typeof address === "string") throw new Error("Could not reserve an API test port");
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
    } catch {
      // The server is still starting.
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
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
  apiProcess.stdout.on("data", (chunk) => { processOutput += chunk; });
  apiProcess.stderr.on("data", (chunk) => { processOutput += chunk; });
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
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: JSON.stringify(body)
  };
}

async function registerAndVerify(email, password) {
  const registration = await api("/api/customer/register", jsonRequest("POST", {
    full_name: "Portal Test Customer",
    email,
    phone: "+27 82 555 0101",
    password,
    consent_marketing: false,
    consent_profiling: false
  }));
  assert.equal(registration.response.status, 201, JSON.stringify(registration.body));
  assert.equal(registration.body.verification_email, "preview");
  assert.ok(registration.body.verification_link);

  const preview = new URL(registration.body.verification_link);
  const verificationUrl = `/api/customer/verify-email?email=${encodeURIComponent(preview.searchParams.get("email"))}&token=${encodeURIComponent(preview.searchParams.get("token"))}`;
  const verification = await fetch(`${baseUrl}${verificationUrl}`, { redirect: "manual" });
  assert.equal(verification.status, 303);

  const login = await api("/api/customer/login", jsonRequest("POST", { email, password }));
  assert.equal(login.response.status, 200, JSON.stringify(login.body));
  return login.body.token;
}

before(async () => {
  apiPort = await freePort();
  baseUrl = `http://127.0.0.1:${apiPort}`;
  apiEnvironment = {
    ...process.env,
    PORT: String(apiPort),
    NODE_ENV: "test",
    SHOPSMART_DB_PATH: join(testDataDirectory, "shopsmart-test.sqlite"),
    SHOPSMART_BOOTSTRAP_ADMIN_PASSWORD: "TestBootstrapPassword2026!",
    SHOPSMART_STOREFRONT_URL: "http://localhost:5183",
    SHOPSMART_PUBLIC_API_URL: "https://api.shopsmart.test",
    PAYFAST_MODE: "sandbox",
    PAYFAST_MERCHANT_ID: "10000100",
    PAYFAST_MERCHANT_KEY: "test-merchant-key",
    PAYFAST_PASSPHRASE: "test-passphrase",
    PAYFAST_ENABLED: "true",
    PAYFAST_TEST_SKIP_REMOTE_VALIDATION: "true"
  };
  delete apiEnvironment.RESEND_API_KEY;
  delete apiEnvironment.SHOPSMART_EMAIL_FROM;
  startApi();
  await waitForApi();
});

after(async () => {
  await stopApi();
  rmSync(testDataDirectory, { recursive: true, force: true });
});

test("customer accounts verify, link checkout orders, manage profiles, and safely edit or cancel orders", async () => {
  const health = await api("/api/health");
  assert.equal(health.response.status, 200);
  assert.equal(health.body.status, "ok");

  const supportStart = await api("/api/support/conversations", jsonRequest("POST", {
    name: "Support Test Customer",
    email: "support-customer@example.test",
    message: "I need help with my delivery."
  }));
  assert.equal(supportStart.response.status, 201, JSON.stringify(supportStart.body));
  supportConversationId = supportStart.body.conversation.conversation_id;
  supportAccessToken = supportStart.body.access_token;
  assert.match(supportAccessToken, /^[a-f\d]{64}$/);
  assert.equal("access_token_hash" in supportStart.body.conversation, false);
  assert.equal(supportStart.body.staff_notification, "not_configured");
  const privateSupportThread = await api(`/api/support/conversations/${supportConversationId}`);
  assert.equal(privateSupportThread.response.status, 404, "a support thread must require its guest access token");
  const supportThread = await api(`/api/support/conversations/${supportConversationId}`, {
    headers: { "X-Support-Token": supportAccessToken }
  });
  assert.equal(supportThread.response.status, 200);
  assert.equal(supportThread.body.messages[0].body, "I need help with my delivery.");
  const customerReply = await api(`/api/support/conversations/${supportConversationId}/messages`, {
    ...jsonRequest("POST", { message: "I have added more information." }),
    headers: { "Content-Type": "application/json", "X-Support-Token": supportAccessToken }
  });
  assert.equal(customerReply.response.status, 201, JSON.stringify(customerReply.body));

  const products = await api("/api/products");
  const product = products.body.find((item) => item.status === "Active" && item.available_quantity >= 3);
  assert.ok(product, "test API should seed an in-stock product");
  const startingAvailability = product.available_quantity;
  const email = `portal-${Date.now()}@example.test`;
  const password = "Customer Portal Password 2026!";

  const placed = await api("/api/orders", jsonRequest("POST", {
    lines: [{ sku: product.sku, quantity: 1 }],
    delivery_method: "standard",
    province: "Gauteng",
    full_name: "Portal Test Customer",
    email,
    country_code: "+27",
    phone: "82 555 0101",
    address_line1: "1 Test Street",
    address_line2: "",
    city: "Johannesburg",
    postal_code: "2000",
    consent_marketing: false,
    consent_profiling: false
  }));
  assert.equal(placed.response.status, 201, JSON.stringify(placed.body));
  const orderId = placed.body.order_id;
  assert.equal(placed.body.payment_status, "pending");
  assert.equal(placed.body.checkout.action, "https://sandbox.payfast.co.za/eng/process");
  assert.equal(placed.body.checkout.fields.signature,
    createPayFastSignature(placed.body.checkout.fields, "test-passphrase"));
  const statusToken = new URL(placed.body.checkout.fields.return_url).searchParams.get("payment_token");
  const pendingPayment = await api(`/api/payments/orders/${orderId}?token=${statusToken}`);
  assert.equal(pendingPayment.body.payment_status, "pending");
  const invalidStatusAccess = await api(`/api/payments/orders/${orderId}`);
  assert.equal(invalidStatusAccess.response.status, 403);
  const notification = {
    m_payment_id: orderId,
    pf_payment_id: "1089250",
    payment_status: "COMPLETE",
    amount_gross: placed.body.checkout.fields.amount,
    merchant_id: "10000100"
  };
  notification.signature = createPayFastSignature(notification, "test-passphrase");
  const paymentConfirmation = await api("/api/payments/payfast/notify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(notification).toString()
  });
  assert.equal(paymentConfirmation.response.status, 200, JSON.stringify(paymentConfirmation.body));
  const paidPayment = await api(`/api/payments/orders/${orderId}?token=${statusToken}`);
  assert.equal(paidPayment.body.payment_status, "paid");
  const tamperedNotification = { ...notification, amount_gross: "1.00" };
  const tampered = await api("/api/payments/payfast/notify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(tamperedNotification).toString()
  });
  assert.equal(tampered.response.status, 400);

  const registration = await api("/api/customer/register", jsonRequest("POST", {
    full_name: "Portal Test Customer",
    email,
    phone: "+27 82 555 0101",
    password,
    consent_marketing: false,
    consent_profiling: false
  }));
  assert.equal(registration.response.status, 201, JSON.stringify(registration.body));
  assert.equal(registration.body.verification_email, "preview");

  const prematureLogin = await api("/api/customer/login", jsonRequest("POST", { email, password }));
  assert.equal(prematureLogin.response.status, 403);

  const preview = new URL(registration.body.verification_link);
  const verifyPath = `/api/customer/verify-email?email=${encodeURIComponent(email)}&token=${encodeURIComponent(preview.searchParams.get("token"))}`;
  const verified = await fetch(`${baseUrl}${verifyPath}`, { redirect: "manual" });
  assert.equal(verified.status, 303);

  const login = await api("/api/customer/login", jsonRequest("POST", { email, password }));
  assert.equal(login.response.status, 200, JSON.stringify(login.body));
  const token = login.body.token;

  const account = await api("/api/customer/account", { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(account.response.status, 200);
  assert.equal(account.body.orders.length, 1, "registering with the checkout email should link the guest order");
  assert.equal(account.body.orders[0].order_id, orderId);
  assert.equal("payment_status_token_hash" in account.body.orders[0], false, "private payment return token hashes must not leave the API");

  const profile = await api("/api/customer/profile", jsonRequest("PATCH", {
    full_name: "Updated Portal Customer",
    phone: "+27 83 222 3344",
    consent_marketing: false,
    consent_profiling: true
  }, token));
  assert.equal(profile.response.status, 200, JSON.stringify(profile.body));
  assert.equal(profile.body.name, "Updated Portal Customer");

  const currentOrder = account.body.orders[0];
  const changedOrder = await api(`/api/customer/orders/${orderId}`, jsonRequest("PATCH", {
    ...currentOrder,
    customer_name: "Updated Delivery Recipient",
    phone_country_code: "+27",
    phone_number: "83 222 3344",
    address_line1: "2 New Test Street",
    address_line2: "Unit 4",
    city: "Pretoria",
    province: "Gauteng",
    postal_code: "0001",
    lines: [{ sku: product.sku, quantity: 2 }]
  }, token));
  assert.equal(changedOrder.response.status, 200, JSON.stringify(changedOrder.body));
  assert.equal(changedOrder.body.order.lines[0].quantity, 2);
  assert.equal(changedOrder.body.order.address_line1, "2 New Test Street");
  assert.equal(changedOrder.body.email_notification.status, "not_configured");

  const insufficientStockUpdate = await api(`/api/customer/orders/${orderId}`, jsonRequest("PATCH", {
    ...changedOrder.body.order,
    lines: [{ sku: product.sku, quantity: 99 }]
  }, token));
  assert.equal(insufficientStockUpdate.response.status, 409);

  const secondEmail = `other-${Date.now()}@example.test`;
  const secondToken = await registerAndVerify(secondEmail, password);
  const privateOrder = await api(`/api/customer/orders/${orderId}/trace`, { headers: { Authorization: `Bearer ${secondToken}` } });
  assert.equal(privateOrder.response.status, 404, "customers must not access another customer's order");

  const cancelled = await api(`/api/customer/orders/${orderId}/cancel`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
  assert.equal(cancelled.response.status, 200, JSON.stringify(cancelled.body));
  assert.equal(cancelled.body.order.status, "Cancelled");
  assert.equal(cancelled.body.order.payment_status, "refund_required");
  const availabilityAfterCancellation = await api("/api/products");
  assert.equal(availabilityAfterCancellation.body.find((item) => item.sku === product.sku).available_quantity, startingAvailability);

  const repeatedCancellation = await api(`/api/customer/orders/${orderId}/cancel`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
  assert.equal(repeatedCancellation.response.status, 409);
});

test("admin permissions are enforced for staff accounts", async () => {
  const adminLogin = await api("/api/admin/login", jsonRequest("POST", {
    email: "admin@shopsmart.co.za",
    password: "TestBootstrapPassword2026!"
  }));
  assert.equal(adminLogin.response.status, 200);
  const supportInbox = await api("/api/admin/support/conversations?status=open", {
    headers: { Authorization: `Bearer ${adminLogin.body.token}` }
  });
  assert.equal(supportInbox.response.status, 200);
  assert.ok(supportInbox.body.some((item) => item.conversation_id === supportConversationId));
  assert.equal("access_token_hash" in supportInbox.body.find((item) => item.conversation_id === supportConversationId), false);
  const staffReply = await api(`/api/admin/support/conversations/${supportConversationId}/messages`, jsonRequest("POST", {
    message: "We can help. Please confirm the delivery address."
  }, adminLogin.body.token));
  assert.equal(staffReply.response.status, 201, JSON.stringify(staffReply.body));
  const resolveThread = await api(`/api/admin/support/conversations/${supportConversationId}`, jsonRequest("PATCH", {
    status: "resolved",
    assign_to_me: true
  }, adminLogin.body.token));
  assert.equal(resolveThread.response.status, 200);
  assert.equal(resolveThread.body.conversation.status, "resolved");

  const createdUser = await api("/api/admin/users", jsonRequest("POST", {
    name: "Catalogue Staff",
    email: `catalogue-${Date.now()}@example.test`,
    password: "Staff Portal Password 2026!",
    permissions: ["catalogue:view"]
  }, adminLogin.body.token));
  assert.equal(createdUser.response.status, 201, JSON.stringify(createdUser.body));

  const staffLogin = await api("/api/admin/login", jsonRequest("POST", {
    email: createdUser.body.email,
    password: "Staff Portal Password 2026!"
  }));
  assert.equal(staffLogin.response.status, 200);

  const allowed = await api("/api/admin/products", { headers: { Authorization: `Bearer ${staffLogin.body.token}` } });
  assert.equal(allowed.response.status, 200);
  changedProductSku = allowed.body[0].sku;
  changedProductPrice = Math.round((allowed.body[0].price + 12.34) * 100) / 100;
  const priceUpdate = await api(`/api/admin/products/${changedProductSku}`, jsonRequest("PATCH", {
    price: changedProductPrice
  }, adminLogin.body.token));
  assert.equal(priceUpdate.response.status, 200, JSON.stringify(priceUpdate.body));
  assert.equal(priceUpdate.body.price, changedProductPrice);
  const customerCatalogue = await api("/api/products");
  assert.equal(customerCatalogue.body.find((product) => product.sku === changedProductSku).price, changedProductPrice,
    "customer catalogue endpoint should immediately serve the updated price");
  const denied = await api("/api/admin/customers", { headers: { Authorization: `Bearer ${staffLogin.body.token}` } });
  assert.equal(denied.response.status, 403);
  const deniedSupport = await api("/api/admin/support/conversations", { headers: { Authorization: `Bearer ${staffLogin.body.token}` } });
  assert.equal(deniedSupport.response.status, 403);
  const deniedSupportReply = await api(`/api/admin/support/conversations/${supportConversationId}/messages`, jsonRequest("POST", {
    message: "This staff user cannot respond."
  }, staffLogin.body.token));
  assert.equal(deniedSupportReply.response.status, 403);
});

test("catalogue price changes persist when the API restarts", async () => {
  await stopApi();
  startApi();
  await waitForApi();
  const customerCatalogue = await api("/api/products");
  const updatedProduct = customerCatalogue.body.find((product) => product.sku === changedProductSku);
  assert.ok(updatedProduct, "updated product should remain in the catalogue after restart");
  assert.equal(updatedProduct.price, changedProductPrice);
});
