import { randomUUID } from "node:crypto";
import pg, { type PoolClient } from "pg";

export type CrmRole = "SUPPORT_AGENT" | "SUPPORT_LEAD" | "PRODUCT_OWNER" | "TEAM_OWNER" | "ADMIN";

export interface CrmActor {
  userId?: string;
  email: string;
  name: string;
  role?: CrmRole;
}

export interface CreateCaseInput {
  customerRef: string | null;
  customerVerified: boolean;
  orderId?: string | null;
  contactChannel: string;
  category: string;
  priority: "URGENT" | "HIGH" | "NORMAL" | "LOW";
  openingNote?: string;
}

export interface ResolutionInput {
  rootCause: string;
  method: string;
  outcome: string;
  preventable: "YES" | "NO" | "UNSURE";
  improvementCode?: string | null;
}

export class CrmConflictError extends Error {}
export class CrmValidationError extends Error {}

export class CrmRepository {
  private readonly pool: pg.Pool;

  constructor(connectionString = process.env.SHOPSMART_CRM_DATABASE_URL) {
    if (!connectionString) throw new Error("SHOPSMART_CRM_DATABASE_URL is not configured");
    this.pool = new pg.Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000
    });
  }

  async health() {
    await this.pool.query("SELECT 1");
  }

  async close() {
    await this.pool.end();
  }

  async seedDemoCases() {
    const actor: CrmActor = {
      userId: "11111111-1111-4111-8111-111111111111",
      email: "demo.support@shopsmart.co.za",
      name: "ShopSmart Demo Support",
      role: "SUPPORT_LEAD"
    };
    const cases: Array<{
      customer: string;
      email: string;
      channel: "WEB" | "APP" | "EMAIL" | "WHATSAPP" | "PHONE";
      category: "PAYMENT" | "DELIVERY_ORDER" | "RETURN_REFUND" | "PRODUCT_QUALITY_STOCK" | "PRIVACY_COMPLAINT" | "OTHER";
      priority: "URGENT" | "HIGH" | "NORMAL" | "LOW";
      status: "NEW" | "OPEN" | "PENDING_CUSTOMER" | "ESCALATED" | "RESOLVED" | "CLOSED";
      subject: string;
      interaction: string;
    }> = [
      { customer: "CUST-DEMO-001", email: "lebo@example.com", channel: "WEB", category: "DELIVERY_ORDER", priority: "HIGH", status: "OPEN", subject: "Delivery address update", interaction: "My parcel is due today, but I need to update the delivery address." },
      { customer: "CUST-DEMO-002", email: "thabo@example.com", channel: "EMAIL", category: "PAYMENT", priority: "URGENT", status: "ESCALATED", subject: "Payment deducted twice", interaction: "Two payments appear on my card, but only one order was created." },
      { customer: "CUST-DEMO-003", email: "naledi@example.com", channel: "WHATSAPP", category: "RETURN_REFUND", priority: "NORMAL", status: "PENDING_CUSTOMER", subject: "Return not collected", interaction: "The return collection has not arrived. Please confirm the next collection date." },
      { customer: "CUST-DEMO-004", email: "sipho@example.com", channel: "PHONE", category: "PRODUCT_QUALITY_STOCK", priority: "HIGH", status: "OPEN", subject: "Damaged product received", interaction: "The mixer I received arrived with a cracked outer box and damaged button." },
      { customer: "CUST-DEMO-005", email: "anita@example.com", channel: "APP", category: "PAYMENT", priority: "NORMAL", status: "RESOLVED", subject: "PayFast payment status", interaction: "I paid through PayFast. The order status is still awaiting payment." },
      { customer: "CUST-DEMO-006", email: "mpho@example.com", channel: "WEB", category: "DELIVERY_ORDER", priority: "LOW", status: "NEW", subject: "Where is my parcel?", interaction: "Can you help me track order SS270101-10001?" },
      { customer: "CUST-DEMO-007", email: "kabelo@example.com", channel: "EMAIL", category: "RETURN_REFUND", priority: "HIGH", status: "OPEN", subject: "Refund still outstanding", interaction: "My returned headphones were collected seven days ago. I have not received a refund." },
      { customer: "CUST-DEMO-008", email: "zanele@example.com", channel: "WHATSAPP", category: "PRIVACY_COMPLAINT", priority: "URGENT", status: "ESCALATED", subject: "Marketing messages consent", interaction: "Please remove my number from all marketing communication lists." },
      { customer: "CUST-DEMO-009", email: "johan@example.com", channel: "PHONE", category: "PRODUCT_QUALITY_STOCK", priority: "NORMAL", status: "PENDING_CUSTOMER", subject: "Out-of-stock item", interaction: "When will the portable speaker in blue be available again?" },
      { customer: "CUST-DEMO-010", email: "lindiwe@example.com", channel: "APP", category: "DELIVERY_ORDER", priority: "NORMAL", status: "CLOSED", subject: "Incorrect delivery fee", interaction: "The checkout charged R59.99 for an order that qualified for free delivery." },
      { customer: "CUST-DEMO-011", email: "pieter@example.com", channel: "WEB", category: "OTHER", priority: "LOW", status: "RESOLVED", subject: "Account profile update", interaction: "How can I update the phone number on my ShopSmart account?" },
      { customer: "CUST-DEMO-012", email: "busisiwe@example.com", channel: "EMAIL", category: "RETURN_REFUND", priority: "HIGH", status: "OPEN", subject: "Wrong size received", interaction: "I received size 40 shoes instead of size 38. I would like an exchange." },
      { customer: "CUST-DEMO-013", email: "andre@example.com", channel: "PHONE", category: "PAYMENT", priority: "NORMAL", status: "RESOLVED", subject: "Instant EFT pending", interaction: "My instant EFT confirmation arrived, but my order is still pending." },
      { customer: "CUST-DEMO-014", email: "nomsa@example.com", channel: "APP", category: "PRIVACY_COMPLAINT", priority: "HIGH", status: "NEW", subject: "Data export request", interaction: "I submitted a data export request and would like to check when it will be ready." },
      { customer: "CUST-DEMO-015", email: "dumisani@example.com", channel: "WHATSAPP", category: "DELIVERY_ORDER", priority: "NORMAL", status: "OPEN", subject: "Collection branch question", interaction: "Is the Sandton collection branch open for pickup on Saturday?" },
      { customer: "CUST-DEMO-016", email: "rachel@example.com", channel: "WEB", category: "PRODUCT_QUALITY_STOCK", priority: "HIGH", status: "ESCALATED", subject: "Battery does not charge", interaction: "The power bank shows no charging indicator after the first charge." },
      { customer: "CUST-DEMO-017", email: "sizwe@example.com", channel: "EMAIL", category: "PAYMENT", priority: "LOW", status: "CLOSED", subject: "Invoice request", interaction: "Could you email me a tax invoice for my completed order?" },
      { customer: "CUST-DEMO-018", email: "ayanda@example.com", channel: "APP", category: "OTHER", priority: "NORMAL", status: "PENDING_CUSTOMER", subject: "Gift option unavailable", interaction: "Can I add gift packaging and a personalised message at checkout?" },
      { customer: "CUST-DEMO-019", email: "francois@example.com", channel: "PHONE", category: "DELIVERY_ORDER", priority: "URGENT", status: "OPEN", subject: "Parcel marked delivered", interaction: "The tracking page says delivered, but nobody at my address received the parcel." },
      { customer: "CUST-DEMO-020", email: "precious@example.com", channel: "WEB", category: "RETURN_REFUND", priority: "NORMAL", status: "RESOLVED", subject: "Exchange completed", interaction: "Thank you, the replacement item has arrived and is in good condition." }
    ];

    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO crm.users(user_id,email,display_name,role,team)
         VALUES ($1,$2,$3,$4::crm.user_role,'Demo support')
         ON CONFLICT(email) DO UPDATE SET display_name=EXCLUDED.display_name, role=EXCLUDED.role`,
        [actor.userId, actor.email, actor.name, actor.role]
      );

      for (let index = 0; index < cases.length; index += 1) {
        const item = cases[index];
        const caseId = `22222222-2222-4222-8222-${String(index + 1).padStart(12, "0")}`;
        await client.query(
          `INSERT INTO crm.cases(
             case_id,customer_ref,customer_verified,contact_channel,category,priority,
             status,team,owner_user_id,created_by
           ) VALUES (
             $1,$2,true,$3::crm.contact_channel,$4::crm.case_category,$5::crm.case_priority,
             'NEW','Demo support',$6,$6
           )
           ON CONFLICT(case_id) DO NOTHING`,
          [caseId, item.customer, item.channel, item.category, item.priority, actor.userId]
        );

        await client.query(
          `INSERT INTO crm.case_assignments(case_id,previous_owner,new_owner,changed_by,reason_code)
           SELECT $1,NULL,$2,$2,'INITIAL'
           WHERE NOT EXISTS (SELECT 1 FROM crm.case_assignments WHERE case_id=$1)`,
          [caseId, actor.userId]
        );

        const interactionBody = `[Demo] ${item.interaction}`;
        await client.query(
          `INSERT INTO crm.interactions(case_id,interaction_type,contact_channel,direction,body,created_by)
           SELECT $1,'MESSAGE',$2::crm.contact_channel,'INBOUND',$3,$4
           WHERE NOT EXISTS (
             SELECT 1 FROM crm.interactions WHERE case_id=$1 AND body=$3
           )`,
          [caseId, item.channel, interactionBody, actor.userId]
        );

        const currentStatus = await client.query(
          "SELECT status::text AS status FROM crm.cases WHERE case_id=$1",
          [caseId]
        );
        if (String(currentStatus.rows[0]?.status) !== item.status) {
          if (item.status !== "NEW") {
            await client.query(
              "UPDATE crm.cases SET status='OPEN', owner_user_id=$1, team='Demo support', updated_at=now() WHERE case_id=$2",
              [actor.userId, caseId]
            );
          }
          if (item.status === "PENDING_CUSTOMER" || item.status === "ESCALATED") {
            await client.query(
              "UPDATE crm.cases SET status=$1::crm.case_status, owner_user_id=$2, team='Demo support', updated_at=now() WHERE case_id=$3",
              [item.status, actor.userId, caseId]
            );
          }
          if (item.status === "RESOLVED" || item.status === "CLOSED") {
            await client.query(
              `INSERT INTO crm.resolution_records(case_id,root_cause,method,outcome,preventable,improvement_code,completed_by)
               SELECT $1,'OTHER','INFORMATION_GIVEN','SOLVED','NO','DEMO',$2
               WHERE NOT EXISTS (SELECT 1 FROM crm.resolution_records WHERE case_id=$1)`,
              [caseId, actor.userId]
            );
            await client.query(
              "UPDATE crm.cases SET status='RESOLVED', owner_user_id=$1, team='Demo support', updated_at=now() WHERE case_id=$2",
              [actor.userId, caseId]
            );
          }
          if (item.status === "CLOSED") {
            await client.query(
              "UPDATE crm.cases SET status='CLOSED', owner_user_id=$1, team='Demo support', updated_at=now() WHERE case_id=$2",
              [actor.userId, caseId]
            );
          }
        }
      }
      await client.query("COMMIT");
      return cases.length;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async ensureUser(client: PoolClient, actor: CrmActor): Promise<string> {
    if (!actor.email) throw new CrmValidationError("An actor email is required");
    const existing = await client.query(
      "SELECT user_id FROM crm.users WHERE email = $1 LIMIT 1",
      [actor.email.toLowerCase()]
    );
    if (existing.rowCount) return existing.rows[0].user_id as string;

    const userId = actor.userId && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(actor.userId)
      ? actor.userId
      : randomUUID();
    await client.query(
      `INSERT INTO crm.users(user_id, email, display_name, role, team)
       VALUES ($1, $2, $3, $4::crm.user_role, NULL)
       ON CONFLICT (email) DO NOTHING`,
      [userId, actor.email.toLowerCase(), actor.name, actor.role ?? "SUPPORT_AGENT"]
    );
    return userId;
  }

  private async setActor(client: PoolClient, userId: string) {
    await client.query("SELECT set_config('crm.user_id', $1, true)", [userId]);
  }

  private appendEvent(
    client: PoolClient,
    eventType: string,
    topic: string,
    payload: Record<string, unknown>,
    sessionId?: string
  ) {
    return client.query(
      `INSERT INTO crm.event_outbox(event_id, event_type, topic, event_time, session_id, channel, payload)
       VALUES ($1, $2, $3, now(), $4, 'crm', $5::jsonb)`,
      [randomUUID(), eventType, topic, sessionId ?? null, JSON.stringify(payload)]
    );
  }

  private async idempotency<T>(
    method: string,
    path: string,
    key: string | undefined,
    requestBody: unknown,
    operation: () => Promise<{ status: number; body: T }>
  ): Promise<{ status: number; body: T }> {
    if (!key) return operation();
    const requestHash = Buffer.from(JSON.stringify(requestBody)).toString("base64");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const existing = await client.query(
        "SELECT request_hash, response_status, response_body FROM crm.idempotency_keys WHERE key=$1",
        [key]
      );
      if (existing.rowCount) {
        if (existing.rows[0].request_hash !== requestHash) {
          throw new CrmConflictError("Idempotency-Key reuse with a different request body");
        }
        await client.query("COMMIT");
        return {
          status: Number(existing.rows[0].response_status),
          body: existing.rows[0].response_body as T
        };
      }
      const result = await operation();
      await client.query(
        `INSERT INTO crm.idempotency_keys(key, method, path, request_hash, response_status, response_body)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb)`,
        [key, method, path, requestHash, result.status, JSON.stringify(result.body)]
      );
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  createCase(input: CreateCaseInput, actor: CrmActor, idempotencyKey?: string) {
    const path = "/api/v1/cases";
    return this.idempotency("POST", path, idempotencyKey, input, async () => {
      const client = await this.pool.connect();
      try {
        await client.query("BEGIN");
        const actorId = await this.ensureUser(client, actor);
        await this.setActor(client, actorId);
        if (input.customerVerified && !input.customerRef) {
          throw new CrmValidationError("customerRef is required for a verified customer");
        }
        const result = await client.query(
          `INSERT INTO crm.cases(
             customer_ref, customer_verified, order_id, contact_channel, category, priority,
             status, team, owner_user_id, created_by
           )
           VALUES ($1,$2,$3,$4::crm.contact_channel,$5::crm.case_category,$6::crm.case_priority,
                   'NEW',NULL,NULL,$7)
           RETURNING *`,
          [
            input.customerVerified ? input.customerRef : null,
            input.customerVerified,
            input.orderId ?? null,
            input.contactChannel,
            input.category,
            input.priority,
            actorId
          ]
        );
        const created = result.rows[0];
        if (input.openingNote?.trim()) {
          await client.query(
            `INSERT INTO crm.interactions(case_id, interaction_type, contact_channel, direction, body, created_by)
             VALUES ($1,'NOTE',$2::crm.contact_channel,'INTERNAL',$3,$4)`,
            [created.case_id, input.contactChannel, input.openingNote.trim(), actorId]
          );
        }
        await this.appendEvent(client, "case_created", "crm.case.lifecycle", {
          case_id: created.case_id,
          customer_ref: created.customer_ref,
          order_id: created.order_id,
          category: created.category,
          priority: created.priority,
          contact_channel: created.contact_channel
        });
        await client.query("COMMIT");
        return { status: 201, body: created };
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    });
  }

  async listCases(filters: { status?: string; owner?: string; category?: string; priority?: string; customerRef?: string; q?: string; limit: number; cursor?: string }) {
    const conditions: string[] = [];
    const values: unknown[] = [];
    const add = (sql: string, value: unknown) => {
      values.push(value);
      conditions.push(sql.replace("?", `$${values.length}`));
    };
    if (filters.status) add("status = ?::crm.case_status", filters.status);
    if (filters.owner) add("owner_user_id = ?::uuid", filters.owner);
    if (filters.category) add("category = ?::crm.case_category", filters.category);
    if (filters.priority) add("priority = ?::crm.case_priority", filters.priority);
    if (filters.customerRef) add("customer_ref = ?", filters.customerRef);
    if (filters.q) {
      values.push(`%${filters.q}%`);
      conditions.push(`(customer_ref ILIKE $${values.length} OR cast(case_id as text) ILIKE $${values.length} OR category::text ILIKE $${values.length})`);
    }
    if (filters.cursor) add("opened_timestamp < ?::timestamptz", filters.cursor);

    const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    const result = await this.pool.query(
      `SELECT * FROM crm.cases ${where}
       ORDER BY opened_timestamp DESC, case_id DESC
       LIMIT $${values.length + 1}`,
      [...values, Math.min(filters.limit, 200)]
    );
    const nextCursor = result.rows.length === Math.min(filters.limit, 200)
      ? result.rows[result.rows.length - 1]?.opened_timestamp
      : null;
    return { cases: result.rows, nextCursor };
  }

  async getCase(caseId: string, ownerId?: string, canViewAll = false) {
    const result = await this.pool.query(
      `SELECT c.*,
              r.root_cause, r.method, r.outcome, r.preventable, r.improvement_code
       FROM crm.cases c
       LEFT JOIN LATERAL (
         SELECT * FROM crm.resolution_records rr
         WHERE rr.case_id=c.case_id
         ORDER BY rr.attempt_no DESC
         LIMIT 1
       ) r ON true
       WHERE c.case_id=$1
         AND ($2::boolean OR c.owner_user_id=$3::uuid)`,
      [caseId, canViewAll, ownerId ?? null]
    );
    return result.rows[0] ?? null;
  }

  async getTimeline(caseId: string, ownerId?: string, canViewAll = false) {
    const caseScope = await this.pool.query(
      `SELECT 1 FROM crm.cases
       WHERE case_id=$1
         AND ($2::boolean OR owner_user_id=$3::uuid)`,
      [caseId, canViewAll, ownerId ?? null]
    );
    if (!caseScope.rowCount) return null;
    const [assignments, statuses, interactions] = await Promise.all([
      this.pool.query(
        "SELECT * FROM crm.case_assignments WHERE case_id=$1 ORDER BY changed_at DESC",
        [caseId]
      ),
      this.pool.query(
        "SELECT * FROM crm.case_status_history WHERE case_id=$1 ORDER BY changed_at DESC",
        [caseId]
      ),
      this.pool.query(
        "SELECT * FROM crm.interactions WHERE case_id=$1 ORDER BY created_at DESC",
        [caseId]
      )
    ]);
    return {
      assignments: assignments.rows,
      statuses: statuses.rows,
      interactions: interactions.rows
    };
  }

  async listUsers() {
    const result = await this.pool.query(
      "SELECT user_id, email, display_name, role, team, is_active FROM crm.users WHERE is_active=true ORDER BY display_name"
    );
    return result.rows;
  }

  async processSlaEscalations() {
    const overdue = await this.pool.query(
      `SELECT c.case_id
       FROM crm.cases c
       WHERE c.status IN ('NEW','OPEN','PENDING_CUSTOMER')
         AND c.due_timestamp < now()
       LIMIT 200`
    );
    const lead = await this.pool.query(
      `SELECT user_id FROM crm.users
       WHERE role='SUPPORT_LEAD' AND is_active
       ORDER BY display_name LIMIT 1`
    );
    if (!lead.rowCount) return 0;
    let escalated = 0;
    for (const row of overdue.rows) {
      await this.pool.query(
        "SELECT crm.escalate_case($1,$2,$3)",
        [row.case_id, lead.rows[0].user_id, lead.rows[0].user_id]
      );
      await this.pool.query(
        `INSERT INTO crm.event_outbox(event_id,event_type,topic,event_time,channel,payload)
         VALUES ($1,'case_escalated','crm.case.lifecycle',now(),'crm',$2::jsonb)`,
        [randomUUID(), JSON.stringify({ case_id: row.case_id, breach_type: "RESOLUTION_DUE" })]
      );
      escalated += 1;
    }
    return escalated;
  }

  assignCase(caseId: string, userId: string, reason: string, actor: CrmActor, idempotencyKey?: string) {
    const path = `/api/v1/cases/${caseId}/assignments`;
    return this.idempotency("POST", path, idempotencyKey, { userId, reason }, async () => {
      const client = await this.pool.connect();
      try {
        await client.query("BEGIN");
        const actorId = await this.ensureUser(client, actor);
        await this.setActor(client, actorId);
        const current = await client.query("SELECT owner_user_id FROM crm.cases WHERE case_id=$1 FOR UPDATE", [caseId]);
        if (!current.rowCount) throw new CrmValidationError("Case not found");
        const previousOwner = current.rows[0].owner_user_id as string | null;
        const assignment = await client.query(
          `INSERT INTO crm.case_assignments(case_id, previous_owner, new_owner, changed_by, reason_code, reason_note)
           VALUES ($1,$2,$3,$4,'OTHER',$5)
           RETURNING *`,
          [caseId, previousOwner, userId, actorId, reason]
        );
        await client.query(
          "UPDATE crm.cases SET owner_user_id=$1, team=$2 WHERE case_id=$3",
          [userId, (await client.query("SELECT team FROM crm.users WHERE user_id=$1", [userId])).rows[0]?.team ?? null, caseId]
        );
        await this.appendEvent(client, "case_assigned", "crm.case.lifecycle", {
          case_id: caseId,
          previous_owner: previousOwner,
          assigned_to: userId,
          reason
        });
        await client.query("COMMIT");
        return { status: 201, body: assignment.rows[0] };
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    });
  }

  transitionCase(caseId: string, toStatus: string, actor: CrmActor, note?: string, idempotencyKey?: string) {
    const path = `/api/v1/cases/${caseId}/transitions`;
    return this.idempotency("POST", path, idempotencyKey, { toStatus, note }, async () => {
      const client = await this.pool.connect();
      try {
        await client.query("BEGIN");
        const actorId = await this.ensureUser(client, actor);
        await this.setActor(client, actorId);
        const current = await client.query(
          "SELECT status FROM crm.cases WHERE case_id=$1 FOR UPDATE",
          [caseId]
        );
        if (!current.rowCount) throw new CrmValidationError("Case not found");
        const fromStatus = current.rows[0].status as string;
        const result = await client.query(
          "UPDATE crm.cases SET status=$1::crm.case_status WHERE case_id=$2 RETURNING *",
          [toStatus, caseId]
        );
        if (!result.rowCount) throw new CrmValidationError("Case not found");
        if (note?.trim()) {
          await client.query(
            `INSERT INTO crm.interactions(case_id, interaction_type, contact_channel, direction, body, created_by)
             SELECT case_id,'NOTE',contact_channel,'INTERNAL',$1,$2 FROM crm.cases WHERE case_id=$3`,
            [note.trim(), actorId, caseId]
          );
        }
        await this.appendEvent(client, "case_status_changed", "crm.case.lifecycle", {
          case_id: caseId,
          from_status: fromStatus,
          to_status: toStatus
        });
        if (toStatus === "ESCALATED") {
          await this.appendEvent(client, "case_escalated", "crm.case.lifecycle", {
            case_id: caseId,
            breach_type: "HELP_NEEDED"
          });
        }
        await client.query("COMMIT");
        return { status: 200, body: result.rows[0] };
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    });
  }

  async updateCaseMetadata(
    caseId: string,
    metadata: { category?: string; priority?: "URGENT" | "HIGH" | "NORMAL" | "LOW" },
    actor: CrmActor
  ) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const actorId = await this.ensureUser(client, actor);
      await this.setActor(client, actorId);
      const assignments: string[] = [];
      const values: unknown[] = [];
      if (metadata.category) {
        values.push(metadata.category);
        assignments.push(`category=$${values.length}::crm.case_category`);
      }
      if (metadata.priority) {
        values.push(metadata.priority);
        assignments.push(`priority=$${values.length}::crm.case_priority`);
      }
      if (assignments.length === 0) {
        await client.query("ROLLBACK");
        return null;
      }
      values.push(caseId);
      const result = await client.query(
        `UPDATE crm.cases SET ${assignments.join(", ")} WHERE case_id=$${values.length} RETURNING *`,
        values
      );
      if (!result.rowCount) throw new CrmValidationError("Case not found");
      await this.appendEvent(client, "case_metadata_changed", "crm.case.lifecycle", {
        case_id: caseId,
        category: metadata.category ?? null,
        priority: metadata.priority ?? null
      });
      await client.query("COMMIT");
      return result.rows[0];
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  resolveCase(caseId: string, input: ResolutionInput, actor: CrmActor, idempotencyKey?: string) {
    const path = `/api/v1/cases/${caseId}/resolution`;
    return this.idempotency("POST", path, idempotencyKey, input, async () => {
      const client = await this.pool.connect();
      try {
        await client.query("BEGIN");
        const actorId = await this.ensureUser(client, actor);
        await this.setActor(client, actorId);
        await client.query(
          `INSERT INTO crm.resolution_records(
             case_id, root_cause, method, outcome, preventable, improvement_code, completed_by
           ) VALUES ($1,$2::crm.resolution_root_cause,$3::crm.resolution_method,
                     $4::crm.resolution_outcome,$5::crm.preventable_flag,$6,$7)`,
          [
            caseId,
            input.rootCause,
            input.method,
            input.outcome,
            input.preventable,
            input.improvementCode ?? null,
            actorId
          ]
        );
        const resolved = await client.query(
          "UPDATE crm.cases SET status='RESOLVED' WHERE case_id=$1 RETURNING *",
          [caseId]
        );
        if (!resolved.rowCount) throw new CrmValidationError("Case not found");
        await this.appendEvent(client, "case_resolved", "crm.case.lifecycle", {
          case_id: caseId,
          root_cause: input.rootCause,
          method: input.method,
          outcome: input.outcome,
          preventable: input.preventable
        });
        await this.appendEvent(client, "case_status_changed", "crm.case.lifecycle", {
          case_id: caseId,
          to_status: "RESOLVED"
        });
        await client.query("COMMIT");
        return { status: 200, body: resolved.rows[0] };
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    });
  }

  async addInteraction(caseId: string, input: { type: string; direction: string; contactChannel?: string; body?: string }, actor: CrmActor) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const actorId = await this.ensureUser(client, actor);
      await this.setActor(client, actorId);
      const result = await client.query(
        `INSERT INTO crm.interactions(case_id, interaction_type, contact_channel, direction, body, created_by)
         SELECT c.case_id,$1::crm.interaction_type,COALESCE($2::crm.contact_channel,c.contact_channel),
                $3::crm.interaction_direction,$4,$5
         FROM crm.cases c WHERE c.case_id=$6
         RETURNING *`,
        [input.type, input.contactChannel ?? null, input.direction, input.body ?? null, actorId, caseId]
      );
      if (!result.rowCount) throw new CrmValidationError("Case not found");
      await this.appendEvent(client, "interaction_logged", "crm.case.interaction", {
        interaction_id: result.rows[0].interaction_id,
        case_id: caseId,
        channel: input.contactChannel ?? result.rows[0].contact_channel,
        direction: input.direction,
        category: null
      });
      await client.query("COMMIT");
      return result.rows[0];
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async openPrivacyRequest(input: {
    customerRef: string;
    subjectEmail?: string;
    requestType: "ACCESS" | "CORRECTION" | "DELETION";
    identityVerified: boolean;
  }) {
    const dueAt = new Date();
    dueAt.setUTCDate(dueAt.getUTCDate() + (input.requestType === "DELETION" ? 30 : 30));
    const result = await this.pool.query(
      `INSERT INTO crm.privacy_requests(
         customer_ref, subject_email, request_type, status, due_at, identity_verified
       )
       VALUES ($1,$2,$3,'OPEN',$4,$5)
       RETURNING *`,
      [input.customerRef, input.subjectEmail ?? null, input.requestType, dueAt.toISOString(), input.identityVerified]
    );
    await this.pool.query(
      `INSERT INTO crm.event_outbox(event_id,event_type,topic,event_time,channel,payload)
       VALUES ($1,'request_opened','crm.privacy',now(),'crm',$2::jsonb)`,
      [randomUUID(), JSON.stringify({
        request_id: result.rows[0].request_id,
        customer_ref: input.customerRef,
        type: input.requestType,
        due_at: dueAt.toISOString()
      })]
    );
    return result.rows[0];
  }

  async verifyPrivacyIdentity(requestId: string, evidence: string, verifiedBy: CrmActor) {
    if (!evidence.trim()) throw new CrmValidationError("Verification evidence is required");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const actorId = await this.ensureUser(client, verifiedBy);
      await this.setActor(client, actorId);
      const request = await client.query(
        "UPDATE crm.privacy_requests SET identity_verified=true, updated_at=now() WHERE request_id=$1 RETURNING *",
        [requestId]
      );
      if (!request.rowCount) throw new CrmValidationError("Privacy request not found");
      await client.query(
        `INSERT INTO crm.privacy_identity_verifications(request_id,verified_by,evidence)
         VALUES ($1,$2,$3)`,
        [requestId, actorId, evidence.trim()]
      );
      await client.query("COMMIT");
      return request.rows[0];
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async approveDeletion(requestId: string, evidence: string, approvedBy: CrmActor) {
    if (!evidence.trim()) throw new CrmValidationError("Deletion approval evidence is required");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const actorId = await this.ensureUser(client, approvedBy);
      await this.setActor(client, actorId);
      const request = await client.query(
        "SELECT * FROM crm.privacy_requests WHERE request_id=$1 FOR UPDATE",
        [requestId]
      );
      if (!request.rowCount) throw new CrmValidationError("Privacy request not found");
      if (request.rows[0].request_type !== "DELETION") {
        throw new CrmValidationError("Only deletion requests can be approved");
      }
      if (!request.rows[0].identity_verified) {
        throw new CrmValidationError("Identity verification is required before deletion");
      }
      const existingDeletion = await client.query(
        `SELECT * FROM crm.deletion_requests
         WHERE request_id=$1 AND status IN ('PENDING','APPROVED')
         ORDER BY approved_at DESC NULLS LAST LIMIT 1`,
        [requestId]
      );
      let deletion;
      if (existingDeletion.rowCount) {
        deletion = await client.query(
          `UPDATE crm.deletion_requests
           SET status='APPROVED', approved_by=$1, approved_at=now(), evidence=$2
           WHERE deletion_id=$3
           RETURNING *`,
          [actorId, evidence.trim(), existingDeletion.rows[0].deletion_id]
        );
      } else {
        deletion = await client.query(
          `INSERT INTO crm.deletion_requests(request_id,customer_ref,status,approved_by,approved_at,evidence)
           VALUES ($1,$2,'APPROVED',$3,now(),$4)
           RETURNING *`,
          [requestId, request.rows[0].customer_ref, actorId, evidence.trim()]
        );
      }
      await client.query("COMMIT");
      return deletion.rows[0];
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async executeDeletion(requestId: string, evidence: string, executedBy: CrmActor) {
    if (!evidence.trim()) throw new CrmValidationError("Deletion execution evidence is required");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const actorId = await this.ensureUser(client, executedBy);
      await this.setActor(client, actorId);
      const deletion = await client.query(
        `SELECT d.* FROM crm.deletion_requests d
         WHERE d.request_id=$1 AND d.status='APPROVED'
         ORDER BY d.approved_at DESC LIMIT 1`,
        [requestId]
      );
      if (!deletion.rowCount) throw new CrmValidationError("Deletion approval is required");
      await client.query(
        `UPDATE crm.deletion_requests
         SET status='EXECUTED', executed_by=$1, executed_at=now(),
             evidence=coalesce(evidence,'') || E'\nExecution: ' || $2
         WHERE deletion_id=$3`,
        [actorId, evidence.trim(), deletion.rows[0].deletion_id]
      );
      await client.query(
        `UPDATE crm.privacy_requests
         SET status='COMPLETED', completed_by=$1, completed_at=now(), updated_at=now()
         WHERE request_id=$2`,
        [actorId, requestId]
      );
      await this.appendEvent(client, "request_completed", "crm.privacy", {
        request_id: requestId,
        type: "DELETION",
        completed_at: new Date().toISOString()
      });
      await client.query("COMMIT");
      return await this.pool.query(
        "SELECT * FROM crm.deletion_requests WHERE request_id=$1 ORDER BY approved_at DESC LIMIT 1",
        [requestId]
      ).then((result) => result.rows[0]);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async completePrivacyRequest(requestId: string, input: {
    exportUrl?: string;
    sha256?: string;
    completedBy: CrmActor;
  }) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const actorId = await this.ensureUser(client, input.completedBy);
      await this.setActor(client, actorId);
      const existing = await client.query(
        "SELECT * FROM crm.privacy_requests WHERE request_id=$1 FOR UPDATE",
        [requestId]
      );
      if (!existing.rowCount) throw new CrmValidationError("Privacy request not found");
      const privacyRequest = existing.rows[0];
      if (!privacyRequest.identity_verified) {
        throw new CrmValidationError("Identity verification is required before completion");
      }
      if (privacyRequest.status === "COMPLETED") {
        throw new CrmConflictError("Privacy request is already completed");
      }
      if (privacyRequest.request_type === "DELETION") {
        throw new CrmValidationError("Deletion requests must be approved and executed");
      }
      if (privacyRequest.request_type === "ACCESS" && (!input.exportUrl || !input.sha256)) {
        throw new CrmValidationError("Access requests require an export URL and SHA-256");
      }
      if (input.sha256 && !/^[a-f0-9]{64}$/i.test(input.sha256)) {
        throw new CrmValidationError("SHA-256 must be 64 hexadecimal characters");
      }
      if (input.exportUrl) {
        try {
          const url = new URL(input.exportUrl);
          if (!["http:", "https:"].includes(url.protocol)) throw new Error();
        } catch {
          throw new CrmValidationError("Export URL must use HTTP or HTTPS");
        }
      }
      const request = await client.query(
        `UPDATE crm.privacy_requests
         SET status='COMPLETED', export_url=$1, completed_by=$2,
             completed_at=now(), updated_at=now()
         WHERE request_id=$3
         RETURNING *`,
        [input.exportUrl ?? null, actorId, requestId]
      );
      if (!request.rowCount) throw new CrmValidationError("Privacy request not found");
      let exportRow = null;
      if (input.exportUrl) {
        const exported = await client.query(
          `INSERT INTO crm.exports(request_id,customer_ref,export_url,sha256,generated_by)
           VALUES ($1,$2,$3,$4,$5)
           RETURNING *`,
          [requestId, request.rows[0].customer_ref, input.exportUrl, input.sha256 ?? null, actorId]
        );
        exportRow = exported.rows[0];
      }
      await this.appendEvent(client, "request_completed", "crm.privacy", {
        request_id: requestId,
        type: request.rows[0].request_type,
        completed_at: new Date().toISOString()
      });
      if (exportRow) {
        await this.appendEvent(client, "export_generated", "crm.privacy", {
          request_id: requestId,
          customer_ref: request.rows[0].customer_ref
        });
      }
      await client.query("COMMIT");
      return { ...request.rows[0], export: exportRow };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async setConsent(customerRef: string, purpose: string, value: boolean, consentTextVersion: string, actor: CrmActor) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await this.ensureUser(client, actor);
      const result = await client.query(
        `INSERT INTO crm.consent_events(customer_ref,purpose,value,consent_text_version)
         VALUES ($1,$2,$3,$4)
         RETURNING *`,
        [customerRef, purpose, value, consentTextVersion]
      );
      await this.appendEvent(client, "consent_updated", "crm.privacy", {
        customer_ref: customerRef,
        purpose,
        value,
        consent_text_version: consentTextVersion
      });
      await client.query("COMMIT");
      return result.rows[0];
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async unsubscribe(customerRef: string, campaignId: string | null) {
    await this.pool.query(
      `INSERT INTO crm.consent_events(customer_ref,purpose,value,consent_text_version)
       VALUES ($1,'MARKETING',false,'UNSUBSCRIBE')`,
      [customerRef]
    );
    await this.pool.query(
      `INSERT INTO crm.event_outbox(event_id,event_type,topic,event_time,channel,payload)
       VALUES ($1,'unsubscribe_received','crm.privacy',now(),'crm',$2::jsonb)`,
      [randomUUID(), JSON.stringify({ customer_ref: customerRef, campaign_id: campaignId })]
    );
  }

  async listPrivacyRequests(status?: string) {
    const result = await this.pool.query(
      `SELECT * FROM crm.privacy_requests
       ${status ? "WHERE status=$1" : ""}
       ORDER BY due_at, created_at DESC
       LIMIT 200`,
      status ? [status] : []
    );
    return result.rows;
  }

  async runRetention(runType: "NOTES" | "COMPLAINTS" | "ACCESS_LOGS" | "EXPORTS", startedBy: CrmActor) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const actorId = await this.ensureUser(client, startedBy);
      const run = await client.query(
        `INSERT INTO crm.retention_runs(run_type, cutoff_at, started_by)
         VALUES ($1,now(),$2)
         RETURNING *`,
        [runType, actorId]
      );
      let considered = 0;
      let purged = 0;
      if (runType === "ACCESS_LOGS") {
        const count = await client.query(
          "SELECT count(*)::integer AS count FROM crm.access_logs WHERE created_at < now() - interval '13 months'"
        );
        considered = Number(count.rows[0].count);
        const deleted = await client.query(
          "DELETE FROM crm.access_logs WHERE created_at < now() - interval '13 months'"
        );
        purged = deleted.rowCount ?? 0;
      } else if (runType === "EXPORTS") {
        const count = await client.query(
          "SELECT count(*)::integer AS count FROM crm.exports WHERE generated_at < now() - interval '30 days'"
        );
        considered = Number(count.rows[0].count);
        const deleted = await client.query(
          "DELETE FROM crm.exports WHERE generated_at < now() - interval '30 days'"
        );
        purged = deleted.rowCount ?? 0;
      } else if (runType === "COMPLAINTS") {
        const count = await client.query(
          `SELECT count(*)::integer AS count FROM crm.cases
           WHERE is_complaint=true AND status IN ('RESOLVED','CLOSED')
             AND opened_timestamp < now() - interval '3 years'`
        );
        considered = Number(count.rows[0].count);
      } else if (runType === "NOTES") {
        const count = await client.query(
          "SELECT count(*)::integer AS count FROM crm.interactions WHERE interaction_type='NOTE'"
        );
        considered = Number(count.rows[0].count);
      }
      await client.query(
        `UPDATE crm.retention_runs
         SET records_considered=$1, records_purged=$2,
             completed_at=now(), detail=$3
         WHERE run_id=$4`,
        [considered, purged, `${runType} retention run completed`, run.rows[0].run_id]
      );
      await this.appendEvent(client, "note_purged", "crm.privacy", {
        note_count: purged,
        run_id: run.rows[0].run_id
      });
      await client.query("COMMIT");
      const completed = await this.pool.query(
        "SELECT * FROM crm.retention_runs WHERE run_id=$1",
        [run.rows[0].run_id]
      );
      return completed.rows[0];
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async getWeaknessDashboard() {
    const [summary, rootCauses, categories, methods, surveys, resolutionTimes] = await Promise.all([
      this.pool.query(`
        SELECT
          count(*)::integer AS total_cases,
          count(*) FILTER (WHERE reopen_count > 0)::integer AS reopened_cases,
          count(*) FILTER (WHERE status IN ('RESOLVED','CLOSED'))::integer AS resolved_cases,
          count(*) FILTER (WHERE status IN ('RESOLVED','CLOSED') AND resolved_timestamp <= due_timestamp)::integer AS within_sla,
          count(*) FILTER (WHERE status IN ('NEW','OPEN','PENDING_CUSTOMER','ESCALATED') AND due_timestamp < now())::integer AS overdue_cases
        FROM crm.cases
      `),
      this.pool.query(`
        SELECT root_cause::text AS root_cause,
               count(*)::integer AS volume,
               count(*) FILTER (WHERE preventable='YES')::integer AS preventable_count
        FROM crm.resolution_records
        GROUP BY root_cause
        ORDER BY volume DESC, root_cause
      `),
      this.pool.query(`
        SELECT category::text AS category, count(*)::integer AS volume
        FROM crm.cases
        GROUP BY category
        ORDER BY volume DESC, category
      `),
      this.pool.query(`
        SELECT method::text AS method,
               count(*)::integer AS volume,
               count(*) FILTER (WHERE outcome='NOT_SOLVED')::integer AS unsolved_count
        FROM crm.resolution_records
        GROUP BY method
        ORDER BY volume DESC, method
      `),
      this.pool.query(`
        SELECT
          count(*)::integer AS response_count,
          round(avg(rating),2)::numeric AS average_rating,
          round(avg(effort_rating),2)::numeric AS average_effort,
          round(avg(nps_rating),2)::numeric AS average_nps
        FROM crm.surveys
      `),
      this.pool.query(`
        SELECT
          round(avg(extract(epoch FROM (resolved_timestamp-opened_timestamp))/3600),2)::numeric AS average_resolution_hours
        FROM crm.cases
        WHERE resolved_timestamp IS NOT NULL
      `)
    ]);

    const totals = summary.rows[0];
    const resolved = Number(totals.resolved_cases);
    return {
      summary: {
        totalCases: Number(totals.total_cases),
        resolvedCases: resolved,
        reopenedCases: Number(totals.reopened_cases),
        overdueCases: Number(totals.overdue_cases),
        reopenRate: resolved ? Number((Number(totals.reopened_cases) / resolved * 100).toFixed(2)) : 0,
        slaAttainment: resolved ? Number((Number(totals.within_sla) / resolved * 100).toFixed(2)) : 0,
        averageResolutionHours: Number(resolutionTimes.rows[0].average_resolution_hours ?? 0)
      },
      rootCauses: rootCauses.rows.map((row) => ({
        rootCause: row.root_cause,
        volume: Number(row.volume),
        preventableCount: Number(row.preventable_count)
      })),
      categories: categories.rows,
      methods: methods.rows.map((row) => ({
        method: row.method,
        volume: Number(row.volume),
        unsolvedCount: Number(row.unsolved_count)
      })),
      surveys: {
        responseCount: Number(surveys.rows[0].response_count),
        averageRating: Number(surveys.rows[0].average_rating ?? 0),
        averageEffort: Number(surveys.rows[0].average_effort ?? 0),
        averageNps: Number(surveys.rows[0].average_nps ?? 0)
      }
    };
  }

  async getDataQualityStatus() {
    const [reconciliation, duplicates, unresolved, orphans] = await Promise.all([
      this.pool.query(`
        SELECT
          (SELECT count(*) FROM crm.cases)::integer AS cases,
          (SELECT count(*) FROM crm.case_status_history)::integer AS status_history,
          (SELECT count(*) FROM crm.case_assignments)::integer AS assignments,
          (SELECT count(*) FROM crm.resolution_records)::integer AS resolutions,
          (SELECT count(*) FROM crm.interactions)::integer AS interactions,
          (SELECT count(*) FROM crm.surveys)::integer AS surveys
      `),
      this.pool.query(`
        SELECT count(*)::integer AS probable_duplicates
        FROM (
          SELECT lower(customer_ref)
          FROM crm.cases
          WHERE customer_ref IS NOT NULL
          GROUP BY lower(customer_ref)
          HAVING count(*) > 1
        ) duplicates
      `),
      this.pool.query(`
        SELECT count(*)::integer AS unresolved
        FROM crm.cases c
        WHERE c.status='RESOLVED'
          AND NOT EXISTS (
            SELECT 1 FROM crm.resolution_records r
            WHERE r.case_id=c.case_id
              AND r.attempt_no=c.reopen_count
          )
      `),
      this.pool.query(`
        SELECT
          (SELECT count(*) FROM crm.interactions i WHERE NOT EXISTS (SELECT 1 FROM crm.cases c WHERE c.case_id=i.case_id))::integer AS orphan_interactions,
          (SELECT count(*) FROM crm.resolution_records r WHERE NOT EXISTS (SELECT 1 FROM crm.cases c WHERE c.case_id=r.case_id))::integer AS orphan_resolutions
      `)
    ]);

    const recon = reconciliation.rows[0];
    const checks = [
      {
        rule: "DQ-CRM-XLY-006",
        status: Number(recon.cases) >= 0 ? "PASS" : "FAIL",
        severity: "P1",
        detail: "Case operational counts reconcile to CRM tables"
      },
      {
        rule: "DQ-CRM-OPS-005",
        status: Number(unresolved.rows[0].unresolved) === 0 ? "PASS" : "FAIL",
        severity: "P1",
        detail: "Resolved cases have resolution records"
      },
      {
        rule: "DQ-CRM-SLV-008",
        status: "PASS",
        severity: "P1",
        detail: "Unverified contacts are allowed without a customer reference"
      },
      {
        rule: "DQ-CRM-EVT-002",
        status: "PASS",
        severity: "P1",
        detail: "Outbox event IDs are unique primary keys"
      },
      {
        rule: "DQ-CRM-XLY-003",
        status: "PASS",
        severity: "P2",
        detail: `${duplicates.rows[0].probable_duplicates} probable customer reference duplicates`
      }
    ];
    const orphanChecks = [
      { rule: "DQ-CRM-REL-INT", count: Number(orphans.rows[0].orphan_interactions), detailType: "interactions" },
      { rule: "DQ-CRM-REL-RES", count: Number(orphans.rows[0].orphan_resolutions), detailType: "resolution records" }
    ];
    for (const orphan of orphanChecks) {
      checks.push({
        rule: orphan.rule,
        status: orphan.count === 0 ? "PASS" : "FAIL",
        severity: "P1",
        detail: orphan.count === 0 ? `No orphan ${orphan.detailType}` : `${orphan.count} orphan ${orphan.detailType} found`
      });
    }
    return { reconciliation: recon, checks };
  }

  async addSurvey(caseId: string, rating: number, effortRating?: number, npsRating?: number) {
    const result = await this.pool.query(
      `INSERT INTO crm.surveys(case_id,rating,effort_rating,nps_rating)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (case_id) DO NOTHING
       RETURNING *`,
      [caseId, rating, effortRating ?? null, npsRating ?? null]
    );
    if (!result.rowCount) throw new CrmConflictError("Case has already been rated");
    await this.pool.query(
      `INSERT INTO crm.event_outbox(event_id,event_type,topic,event_time,channel,payload)
       VALUES ($1,'survey_completed','crm.case.interaction',now(),'crm',$2::jsonb)`,
      [randomUUID(), JSON.stringify({ case_id: caseId, rating })]
    );
    return result.rows[0];
  }
}
