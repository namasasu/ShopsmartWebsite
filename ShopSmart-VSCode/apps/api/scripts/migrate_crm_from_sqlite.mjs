import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import pg from "pg";

const scriptDirectory = fileURLToPath(new URL(".", import.meta.url));
process.loadEnvFile(resolve(scriptDirectory, "../../../.env"));

const sqlitePath = resolve(scriptDirectory, "../data/shopsmart.sqlite");
const sqlite = new DatabaseSync(sqlitePath);
const pool = new pg.Pool({ connectionString: process.env.SHOPSMART_CRM_DATABASE_URL });

const categoryMap = {
  payment_issue: "PAYMENT",
  privacy_complaint: "PRIVACY_COMPLAINT",
  return_refund: "RETURN_REFUND",
  general: "OTHER"
};
const priorityMap = {
  Urgent: "URGENT",
  High: "HIGH",
  Normal: "NORMAL",
  Low: "LOW"
};

function validUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value ?? ""));
}

async function ensureUser(client, user) {
  if (!user?.email) return null;
  const existing = await client.query("SELECT user_id FROM crm.users WHERE email=$1", [user.email.toLowerCase()]);
  if (existing.rowCount) return existing.rows[0].user_id;
  const userId = validUuid(user.user_id) ? user.user_id : randomUUID();
  await client.query(
    `INSERT INTO crm.users(user_id,email,display_name,role,team)
     VALUES ($1,$2,$3,$4::crm.user_role,$5)
     ON CONFLICT(email) DO NOTHING`,
    [userId, user.email.toLowerCase(), user.name, user.role ?? "SUPPORT_AGENT", user.team ?? null]
  );
  const saved = await client.query("SELECT user_id FROM crm.users WHERE email=$1", [user.email.toLowerCase()]);
  return saved.rows[0]?.user_id ?? null;
}

async function migrate() {
  if (!process.env.SHOPSMART_CRM_DATABASE_URL) throw new Error("SHOPSMART_CRM_DATABASE_URL is not configured");

  const adminRows = sqlite.prepare("SELECT * FROM admin_users").all();
  const adminById = new Map(adminRows.map((row) => [row.user_id, row]));
  const accountRows = sqlite.prepare("SELECT * FROM customer_accounts").all();
  const accountById = new Map(accountRows.map((row) => [row.customer_id, row]));

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    for (const admin of adminRows) {
      await ensureUser(client, {
        user_id: admin.user_id,
        email: admin.email,
        name: admin.name,
        role: "SUPPORT_LEAD",
        team: "General support"
      });
    }

    const conversations = sqlite.prepare("SELECT * FROM support_conversations").all();
    for (const conversation of conversations) {
      const caseId = validUuid(conversation.conversation_id) ? conversation.conversation_id : randomUUID();
      const account = conversation.customer_id ? accountById.get(conversation.customer_id) : null;
      const customerVerified = Boolean(account?.email_verified_at);
      const customerRef = customerVerified ? conversation.customer_id : null;
      const admin = conversation.assigned_admin_id ? adminById.get(conversation.assigned_admin_id) : null;
      const ownerId = admin ? await ensureUser(client, {
        user_id: admin.user_id,
        email: admin.email,
        name: admin.name,
        role: "SUPPORT_LEAD",
        team: "General support"
      }) : null;

      await client.query(
        `INSERT INTO crm.cases(
           case_id, customer_ref, customer_verified, contact_channel, category, priority,
           status, team, owner_user_id, opened_timestamp, due_timestamp, resolved_timestamp,
           reopen_count, created_by, created_at, updated_at
         ) VALUES (
           $1,$2,$3,'EMAIL',$4::crm.case_category,$5::crm.case_priority,
             'NEW',NULL,NULL,$6,$7,$8,0,$9,$10,$10
         )
         ON CONFLICT(case_id) DO NOTHING`,
        [
          caseId,
          customerRef,
          customerVerified,
          categoryMap[conversation.category] ?? "OTHER",
          priorityMap[conversation.priority] ?? "NORMAL",
          conversation.created_at,
          conversation.due_at,
          conversation.resolved_at,
          ownerId,
          conversation.created_at
        ]
      );

      if (ownerId) {
        await client.query(
          `INSERT INTO crm.case_assignments(case_id,previous_owner,new_owner,changed_by,reason_code)
           SELECT $1,NULL,$2,$2,'INITIAL'
           WHERE NOT EXISTS (SELECT 1 FROM crm.case_assignments WHERE case_id=$1)`,
          [caseId, ownerId]
        );
        await client.query(
          "UPDATE crm.cases SET owner_user_id=$1, team='General support' WHERE case_id=$2",
          [ownerId, caseId]
        );
      }

      const messages = sqlite.prepare(
        "SELECT * FROM support_messages WHERE conversation_id=? ORDER BY created_at"
      ).all(conversation.conversation_id);
      for (const message of messages) {
        await client.query(
          `INSERT INTO crm.interactions(
             interaction_id, case_id, interaction_type, contact_channel, direction, body, created_by, created_at
           ) VALUES ($1,$2,'MESSAGE','EMAIL',$3,$4,$5,$6)
           ON CONFLICT(interaction_id) DO NOTHING`,
          [
            validUuid(message.message_id) ? message.message_id : randomUUID(),
            caseId,
            message.sender_type === "customer" ? "INBOUND" : "OUTBOUND",
            message.body,
            ownerId,
            message.created_at
          ]
        );
      }
    }

    const privacyRequests = sqlite.prepare("SELECT * FROM privacy_requests").all();
    for (const request of privacyRequests) {
      await client.query(
        `INSERT INTO crm.privacy_requests(request_id,customer_ref,request_type,status,due_at,created_at)
         VALUES ($1,$2,$3,$4,($5::timestamptz + interval '30 days'),$5)
         ON CONFLICT(request_id) DO NOTHING`,
        [
          validUuid(request.request_id) ? request.request_id : randomUUID(),
          request.customer_id,
          String(request.request_type).toUpperCase(),
          request.status === "completed" ? "COMPLETED"
            : request.status === "rejected" ? "REJECTED"
              : request.status === "in_review" ? "IN_REVIEW" : "OPEN",
          request.created_at
        ]
      );
    }

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  await pool.end();
  sqlite.close();
  console.log("CRM migration complete");
}

migrate().catch((error) => {
  sqlite.close();
  void pool.end();
  console.error(error);
  process.exitCode = 1;
});
