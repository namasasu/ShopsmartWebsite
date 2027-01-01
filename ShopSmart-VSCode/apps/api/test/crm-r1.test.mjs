import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import pg from "pg";

const repositoryRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const apiEntryPoint = fileURLToPath(new URL("../src/server.ts", import.meta.url));
const testDataDirectory = mkdtempSync(join(tmpdir(), "shopsmart-crm-test-"));
let apiProcess;
let baseUrl;
let processOutput = "";
let pool;
let adminToken;
let testCaseId;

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

function readCrmConnection() {
  const envPath = resolve(repositoryRoot, ".env");
  const line = readFileSync(envPath, "utf8")
    .split(/\r?\n/)
    .find((item) => item.startsWith("SHOPSMART_CRM_DATABASE_URL="));
  return line?.slice(line.indexOf("=") + 1);
}

async function waitForApi() {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (apiProcess.exitCode !== null) throw new Error(`Test API exited early:\n${processOutput}`);
    try {
      const response = await fetch(`${baseUrl}/api/v1/healthz`);
      if (response.ok) return;
    } catch {
      // Server is still starting.
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }
  throw new Error(`CRM test API did not start:\n${processOutput}`);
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

before(async () => {
  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}`;
  const crmConnection = readCrmConnection();
  assert.ok(crmConnection, "SHOPSMART_CRM_DATABASE_URL is not configured");
  pool = new pg.Pool({ connectionString: crmConnection });

  apiProcess = spawn(process.execPath, [apiEntryPoint], {
    cwd: repositoryRoot,
    env: {
      ...process.env,
      PORT: String(port),
      NODE_ENV: "test",
      SHOPSMART_DB_PATH: join(testDataDirectory, "shopsmart-crm.sqlite"),
      SHOPSMART_BOOTSTRAP_ADMIN_PASSWORD: "TestBootstrapPassword2026!",
      SHOPSMART_CRM_DATABASE_URL: crmConnection
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  apiProcess.stdout.setEncoding("utf8");
  apiProcess.stderr.setEncoding("utf8");
  apiProcess.stdout.on("data", (chunk) => { processOutput += chunk; });
  apiProcess.stderr.on("data", (chunk) => { processOutput += chunk; });
  await waitForApi();

  const login = await api("/api/admin/login", jsonRequest("POST", {
    email: "admin@shopsmart.co.za",
    password: "TestBootstrapPassword2026!"
  }));
  assert.equal(login.response.status, 200, JSON.stringify(login.body));
  adminToken = login.body.token;
});

after(async () => {
  if (testCaseId) {
    try {
      await pool.query("DELETE FROM crm.event_outbox WHERE payload->>'case_id'=$1", [testCaseId]);
      await pool.query("DELETE FROM crm.idempotency_keys WHERE key LIKE 'crm-r1-%'");
    } catch (error) {
      console.error("CRM test cleanup failed", error);
    }
  }
  if (apiProcess?.exitCode === null) {
    const exited = once(apiProcess, "exit");
    apiProcess.kill();
    await exited;
  }
  await pool?.end();
  rmSync(testDataDirectory, { recursive: true, force: true });
});

test("R1 lifecycle creates, assigns, pauses, resolves, reopens and surveys a case", async () => {
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${adminToken}`
  };
  const createHeaders = {
    ...headers,
    "Idempotency-Key": `crm-r1-${Date.now()}`
  };

  const created = await api("/api/v1/cases", {
    method: "POST",
    headers: createHeaders,
    body: JSON.stringify({
      customer_verified: false,
      contact_channel: "EMAIL",
      category: "DELIVERY_ORDER",
      priority: "NORMAL",
      opening_note: "Automated R1 lifecycle test"
    })
  });
  assert.equal(created.response.status, 201, JSON.stringify(created.body));
  testCaseId = created.body.case_id;
  assert.equal(created.body.status, "NEW");
  assert.equal(created.body.customer_ref, null);

  const replay = await api("/api/v1/cases", {
    method: "POST",
    headers: createHeaders,
    body: JSON.stringify({
      customer_verified: false,
      contact_channel: "EMAIL",
      category: "DELIVERY_ORDER",
      priority: "NORMAL",
      opening_note: "Automated R1 lifecycle test"
    })
  });
  assert.equal(replay.response.status, 201);
  assert.equal(replay.body.case_id, testCaseId);

  const users = await api("/api/v1/users", {
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  assert.equal(users.response.status, 200);
  assert.ok(users.body.length > 0);
  const owner = users.body.find((user) => user.role === "SUPPORT_LEAD") ?? users.body[0];

  const assigned = await api(`/api/v1/cases/${testCaseId}/assignments`, {
    method: "POST",
    headers,
    body: JSON.stringify({ user_id: owner.user_id, reason: "R1 automated assignment test" })
  });
  assert.equal(assigned.response.status, 201, JSON.stringify(assigned.body));

  const opened = await api(`/api/v1/cases/${testCaseId}/transitions`, {
    method: "POST",
    headers,
    body: JSON.stringify({ to_status: "OPEN" })
  });
  assert.equal(opened.response.status, 200, JSON.stringify(opened.body));

  const paused = await api(`/api/v1/cases/${testCaseId}/transitions`, {
    method: "POST",
    headers,
    body: JSON.stringify({ to_status: "PENDING_CUSTOMER" })
  });
  assert.equal(paused.response.status, 200, JSON.stringify(paused.body));

  const resumed = await api(`/api/v1/cases/${testCaseId}/transitions`, {
    method: "POST",
    headers,
    body: JSON.stringify({ to_status: "OPEN" })
  });
  assert.equal(resumed.response.status, 200, JSON.stringify(resumed.body));

  const interaction = await api(`/api/v1/cases/${testCaseId}/interactions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      interaction_type: "MESSAGE",
      direction: "OUTBOUND",
      contact_channel: "EMAIL",
      body: "R1 automated interaction"
    })
  });
  assert.equal(interaction.response.status, 201, JSON.stringify(interaction.body));

  const resolved = await api(`/api/v1/cases/${testCaseId}/resolution`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      root_cause: "DELIVERY",
      method: "INFORMATION_GIVEN",
      outcome: "SOLVED",
      preventable: "NO"
    })
  });
  assert.equal(resolved.response.status, 200, JSON.stringify(resolved.body));
  assert.equal(resolved.body.status, "RESOLVED");
  assert.ok(resolved.body.resolved_timestamp);

  const reopened = await api(`/api/v1/cases/${testCaseId}/transitions`, {
    method: "POST",
    headers,
    body: JSON.stringify({ to_status: "OPEN", note: "R1 reopen test" })
  });
  assert.equal(reopened.response.status, 200, JSON.stringify(reopened.body));
  assert.equal(reopened.body.reopen_count, 1);

  const resolvedAgain = await api(`/api/v1/cases/${testCaseId}/resolution`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      root_cause: "DELIVERY",
      method: "INFORMATION_GIVEN",
      outcome: "SOLVED",
      preventable: "NO"
    })
  });
  assert.equal(resolvedAgain.response.status, 200, JSON.stringify(resolvedAgain.body));

  const survey = await api(`/api/v1/cases/${testCaseId}/survey`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rating: 5, effort_rating: 5, nps_rating: 10 })
  });
  assert.equal(survey.response.status, 201, JSON.stringify(survey.body));

  const weakness = await api("/api/v1/crm/weaknesses", {
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  assert.equal(weakness.response.status, 200, JSON.stringify(weakness.body));
  assert.equal(typeof weakness.body.summary.totalCases, "number");
  assert.equal(typeof weakness.body.summary.reopenRate, "number");
  assert.equal(typeof weakness.body.surveys.averageRating, "number");

  const dq = await api("/api/v1/crm/dq", {
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  assert.equal(dq.response.status, 200, JSON.stringify(dq.body));
  assert.ok(dq.body.checks.length >= 5);
  assert.ok(dq.body.checks.every((check) => check.status === "PASS" || check.status === "FAIL"));

  const privacy = await api("/api/v1/privacy/requests", {
    method: "POST",
    headers,
    body: JSON.stringify({
      customer_ref: "R3-TEST-CUSTOMER",
      subject_email: "r3@example.invalid",
      type: "ACCESS",
      identity_verified: false
    })
  });
  assert.equal(privacy.response.status, 201, JSON.stringify(privacy.body));
  const privacyRequestId = privacy.body.request_id;

  const blocked = await api(`/api/v1/privacy/requests/${privacyRequestId}/complete`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      export_url: "https://example.invalid/export.json",
      sha256: "a".repeat(64)
    })
  });
  assert.equal(blocked.response.status, 422, JSON.stringify(blocked.body));

  const verified = await api(`/api/v1/privacy/requests/${privacyRequestId}/verify`, {
    method: "POST",
    headers,
    body: JSON.stringify({ evidence: "Automated R3 identity verification" })
  });
  assert.equal(verified.response.status, 200, JSON.stringify(verified.body));

  const completedPrivacy = await api(`/api/v1/privacy/requests/${privacyRequestId}/complete`, {
    method: "POST",
    headers,
    body: JSON.stringify({ export_url: "https://example.invalid/export.json", sha256: "a".repeat(64) })
  });
  assert.equal(completedPrivacy.response.status, 200, JSON.stringify(completedPrivacy.body));
  assert.equal(completedPrivacy.body.status, "COMPLETED");

  const deletionRequest = await api("/api/v1/privacy/requests", {
    method: "POST",
    headers,
    body: JSON.stringify({
      customer_ref: "R3-DELETION-CUSTOMER",
      subject_email: "delete@example.invalid",
      type: "DELETION",
      identity_verified: false
    })
  });
  assert.equal(deletionRequest.response.status, 201, JSON.stringify(deletionRequest.body));
  const deletionRequestId = deletionRequest.body.request_id;

  const deletionVerified = await api(`/api/v1/privacy/requests/${deletionRequestId}/verify`, {
    method: "POST",
    headers,
    body: JSON.stringify({ evidence: "Automated R3 deletion identity verification" })
  });
  assert.equal(deletionVerified.response.status, 200, JSON.stringify(deletionVerified.body));

  const approvedDeletion = await api(`/api/v1/privacy/requests/${deletionRequestId}/deletion/approve`, {
    method: "POST",
    headers,
    body: JSON.stringify({ evidence: "Automated R3 deletion approval" })
  });
  assert.equal(approvedDeletion.response.status, 200, JSON.stringify(approvedDeletion.body));

  const executedDeletion = await api(`/api/v1/privacy/requests/${deletionRequestId}/deletion/execute`, {
    method: "POST",
    headers,
    body: JSON.stringify({ evidence: "Automated R3 deletion execution" })
  });
  assert.equal(executedDeletion.response.status, 200, JSON.stringify(executedDeletion.body));

  const consent = await api("/api/v1/customers/R3-TEST-CUSTOMER/consent", {
    method: "PUT",
    headers,
    body: JSON.stringify({ purpose: "MARKETING", value: false, consent_text_version: "R3-V1" })
  });
  assert.equal(consent.response.status, 200, JSON.stringify(consent.body));

  const unsubscribe = await api("/api/v1/customers/R3-TEST-CUSTOMER/unsubscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ campaign_id: "R3-CAMP" })
  });
  assert.equal(unsubscribe.response.status, 200, JSON.stringify(unsubscribe.body));

  const reconciled = await pool.query(
    `SELECT
       c.reopen_count,
       (SELECT count(*) FROM crm.case_assignments WHERE case_id=$1) AS assignments,
       (SELECT count(*) FROM crm.case_status_history WHERE case_id=$1) AS status_changes,
       (SELECT count(*) FROM crm.resolution_records WHERE case_id=$1) AS resolutions,
       (SELECT count(*) FROM crm.interactions WHERE case_id=$1) AS interactions,
       (SELECT count(*) FROM crm.surveys WHERE case_id=$1) AS surveys
     FROM crm.cases c WHERE c.case_id=$1`,
    [testCaseId]
  );
  const row = reconciled.rows[0];
  assert.equal(Number(row.reopen_count), 1);
  assert.equal(Number(row.assignments), 1);
  assert.ok(Number(row.status_changes) >= 5);
  assert.equal(Number(row.resolutions), 2);
  assert.ok(Number(row.interactions) >= 2);
  assert.equal(Number(row.surveys), 1);

  const events = await pool.query(
    `SELECT event_type
     FROM crm.event_outbox
     WHERE payload->>'case_id'=$1
     ORDER BY event_time`,
    [testCaseId]
  );
  const eventTypes = events.rows.map((event) => event.event_type);
  for (const required of [
    "case_created",
    "case_assigned",
    "case_status_changed",
    "interaction_logged",
    "case_resolved",
    "survey_completed"
  ]) {
    assert.ok(eventTypes.includes(required), `missing ${required} event`);
  }
});
