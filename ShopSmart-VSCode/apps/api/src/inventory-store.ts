// Inventory data types and storage layer for ShopSmart Nexus.
// Manages products, inventory balances, movements, locations, and orders using SQLite.

import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

export type InventoryMovementType =
  | "opening_balance"
  | "receipt"
  | "adjustment"
  | "count_adjustment"
  | "transfer_in"
  | "transfer_out"
  | "order_reservation"
  | "order_release"
  | "order_fulfilment";

export interface InventoryLocation {
  location_id: string;
  code: string;
  name: string;
  gln: string | null;
  latitude: number | null;
  longitude: number | null;
}

export interface InventoryBalance {
  sku: string;
  location_id: string;
  on_hand: number;
  reserved: number;
  available: number;
  expired_units: number;
  reorder_point: number;
}

export interface InventoryMovement {
  movement_id: string;
  sku: string;
  location_id: string;
  movement_type: InventoryMovementType;
  on_hand_delta: number;
  reserved_delta: number;
  lot_code: string | null;
  expiry_date: string | null;
  reason: string;
  reference_type: string | null;
  reference_id: string | null;
  actor: string;
  created_at: string;
}

export interface OrderInventoryLine {
  sku: string;
  quantity: number;
}

export interface InventoryOrder {
  order_id: string;
  lines: OrderInventoryLine[];
  status: string;
  created_at: string;
}

// Product catalog item with pricing, images, colors, and sizes
export interface Product {
  sku: string;
  name: string;
  category: string;
  subcategory?: string;
  price: number;
  wasPrice: number | null;
  description: string;
  image: string;
  images?: string[];
  colors?: string[];
  sizes?: string[];
  status: "Active" | "Hidden";
  gtin?: string | null;
}

export interface StoredOrder {
  order_id: string;
  lines: Array<{ sku: string; quantity: number; unit_price: number }>;
  subtotal: number;
  delivery_fee: number;
  total: number;
  vat_included: number;
  currency: "ZAR";
  delivery_method: "standard" | "collect";
  province: string;
  phone_country_code: string;
  phone_number: string;
  address_line1: string;
  address_line2: string;
  city: string;
  postal_code: string;
  consent_marketing: boolean;
  consent_profiling: boolean;
  customer_id: string;
  customer_name: string;
  customer_email: string;
  delivery_due_date?: string;
  collected_by?: string;
  status: string;
  payment_status?: string;
  payment_expires_at?: string;
  payment_status_token_hash?: string;
  payfast_payment_id?: string;
  status_history: Array<{ status: string; changed_at: string }>;
  created_at: string;
}

export interface AdminUserRecord {
  user_id: string;
  email: string;
  name: string;
  password_hash: string;
  password_salt: string;
  permissions: string[];
  active: boolean;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

export interface CustomerAccountRecord {
  customer_id: string;
  email: string;
  name: string;
  phone: string;
  password_hash: string;
  password_salt: string;
  consent_marketing: boolean;
  consent_profiling: boolean;
  consent_text_version?: string;
  consent_updated_at?: string;
  created_at: string;
  email_verified_at: string | null;
  verification_token_hash: string | null;
  verification_expires_at: string | null;
}

export interface SupportConversationRecord {
  conversation_id: string;
  customer_id: string | null;
  customer_name: string;
  customer_email: string;
  access_token_hash: string;
  crm_case_id: string | null;
  status: "open" | "resolved";
  lifecycle_status: "New" | "Open" | "Pending customer" | "Escalated" | "Resolved" | "Closed";
  category: "payment_issue" | "privacy_complaint" | "return_refund" | "general";
  priority: "Urgent" | "High" | "Normal" | "Low";
  assigned_admin_id: string | null;
  due_at: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SupportMessageRecord {
  message_id: string;
  conversation_id: string;
  sender_type: "customer" | "admin" | "ai";
  sender_id: string | null;
  sender_name: string;
  body: string;
  created_at: string;
}

export interface AiAgentConfig {
  enabled: boolean;
  model: string;
  system_prompt: string;
  escalation_threshold: number;
  updated_at: string;
}

export interface AiConversationState {
  conversation_id: string;
  status: "active" | "escalated" | "closed";
  last_ai_response_at: string | null;
  context_summary: string | null;
}

export interface PrivacyRequestRecord {
  request_id: string;
  customer_id: string;
  email: string;
  request_type: "access" | "correction" | "deletion";
  status: "received" | "in_review" | "completed" | "rejected";
  created_at: string;
}

export class InventoryError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "InventoryError";
    this.statusCode = statusCode;
  }
}

interface LotBalance {
  lot_code: string | null;
  expiry_date: string | null;
  on_hand: number;
  reserved: number;
}

const DEFAULT_LOCATION: InventoryLocation = {
  location_id: "LOC-JHB-WH",
  code: "JHB-WH",
  name: "Johannesburg warehouse",
  gln: null,
  latitude: -26.2041,
  longitude: 28.0473
};
const SECOND_LOCATION: InventoryLocation = {
  location_id: "LOC-CPT-STORE",
  code: "CPT-STORE",
  name: "Cape Town store",
  gln: null,
  latitude: -33.9249,
  longitude: 18.4241
};

const STARTING_UNITS = [42, 18, 24, 12, 16, 20, 14, 18, 22, 25, 12, 15];
const REORDER_POINTS = [12, 8, 10, 4, 6, 8, 5, 6, 6, 8, 4, 5];

// InventoryStore - manages all inventory data in SQLite database
// Handles products, balances, movements, locations, and orders
export class InventoryStore {
  private readonly database: DatabaseSync;
  private readonly locationId = DEFAULT_LOCATION.location_id;

  constructor() {
    const dataDirectory = resolve(process.env.SHOPSMART_DATA_DIR ?? "data");
    const databasePath = resolve(process.env.SHOPSMART_DB_PATH ?? `${dataDirectory}/shopsmart.sqlite`);
    mkdirSync(dirname(databasePath), { recursive: true });
    this.database = new DatabaseSync(databasePath);
    this.database.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS inventory_locations (
        location_id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        gln TEXT,
        latitude REAL,
        longitude REAL,
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
      );
    `);
    try {
      this.database.exec("ALTER TABLE inventory_locations ADD COLUMN latitude REAL;");
    } catch {
      /* column already exists */
    }
    try {
      this.database.exec("ALTER TABLE inventory_locations ADD COLUMN longitude REAL;");
    } catch {
      /* column already exists */
    }
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS inventory_movements (
        movement_id TEXT PRIMARY KEY,
        sku TEXT NOT NULL,
        location_id TEXT NOT NULL REFERENCES inventory_locations(location_id),
        movement_type TEXT NOT NULL,
        on_hand_delta INTEGER NOT NULL,
        reserved_delta INTEGER NOT NULL DEFAULT 0,
        lot_code TEXT,
        expiry_date TEXT,
        reason TEXT NOT NULL,
        reference_type TEXT,
        reference_id TEXT,
        actor TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS supplier_receipts (
        supplier_id TEXT NOT NULL,
        delivery_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('received', 'exception')),
        payload TEXT NOT NULL,
        message TEXT,
        received_at TEXT NOT NULL,
        processed_at TEXT,
        PRIMARY KEY (supplier_id, delivery_id)
      );
      CREATE INDEX IF NOT EXISTS inventory_movements_sku_location_time
        ON inventory_movements(sku, location_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS inventory_movements_reference
        ON inventory_movements(reference_type, reference_id);
      CREATE TABLE IF NOT EXISTS inventory_settings (
        sku TEXT NOT NULL,
        location_id TEXT NOT NULL REFERENCES inventory_locations(location_id),
        reorder_point INTEGER NOT NULL DEFAULT 0 CHECK (reorder_point >= 0),
        PRIMARY KEY (sku, location_id)
      );
      CREATE TABLE IF NOT EXISTS stored_orders (
        order_id TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS catalogue_products (
        sku TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS admin_users (
        user_id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        permissions TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_login_at TEXT
      );
      CREATE TABLE IF NOT EXISTS customer_accounts (
        customer_id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        name TEXT NOT NULL,
        phone TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        consent_marketing INTEGER NOT NULL DEFAULT 0 CHECK (consent_marketing IN (0, 1)),
        consent_profiling INTEGER NOT NULL DEFAULT 0 CHECK (consent_profiling IN (0, 1)),
        consent_text_version TEXT,
        consent_updated_at TEXT,
        created_at TEXT NOT NULL,
        email_verified_at TEXT,
        verification_token_hash TEXT,
        verification_expires_at TEXT
      );
      CREATE TABLE IF NOT EXISTS privacy_requests (
        request_id TEXT PRIMARY KEY,
        customer_id TEXT NOT NULL,
        email TEXT NOT NULL,
        request_type TEXT NOT NULL CHECK (request_type IN ('access', 'correction', 'deletion')),
        status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'in_review', 'completed', 'rejected')),
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS experience_responses (
        response_id TEXT PRIMARY KEY,
        customer_id TEXT,
        ease_of_use INTEGER,
        navigation INTEGER,
        account_experience INTEGER,
        checkout_confidence INTEGER,
        improvement_area TEXT,
        liked_most TEXT,
        additional_feedback TEXT,
        allow_follow_up INTEGER NOT NULL DEFAULT 0,
        follow_up_email TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS support_conversations (
        conversation_id TEXT PRIMARY KEY,
        customer_id TEXT,
        customer_name TEXT NOT NULL,
        customer_email TEXT NOT NULL,
        access_token_hash TEXT NOT NULL,
        crm_case_id TEXT,
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
        assigned_admin_id TEXT,
        lifecycle_status TEXT NOT NULL DEFAULT 'New',
        category TEXT NOT NULL DEFAULT 'general',
        priority TEXT NOT NULL DEFAULT 'Normal',
        due_at TEXT,
        resolved_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS support_conversations_status_updated
        ON support_conversations(status, updated_at DESC);
      CREATE TABLE IF NOT EXISTS support_messages (
        message_id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES support_conversations(conversation_id),
        sender_type TEXT NOT NULL CHECK (sender_type IN ('customer', 'admin', 'ai')),
        sender_id TEXT,
        sender_name TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS support_messages_conversation_time
        ON support_messages(conversation_id, created_at);
      CREATE TABLE IF NOT EXISTS ai_agent_config (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        enabled INTEGER NOT NULL DEFAULT 1,
        model TEXT NOT NULL DEFAULT 'gpt-4o-mini',
        system_prompt TEXT NOT NULL,
        escalation_threshold REAL DEFAULT 0.7,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS ai_conversation_state (
        conversation_id TEXT PRIMARY KEY REFERENCES support_conversations(conversation_id),
        status TEXT NOT NULL DEFAULT 'active',
        last_ai_response_at TEXT,
        context_summary TEXT
      );
    `);
    const customerAccountColumns = this.database.prepare("PRAGMA table_info(customer_accounts)").all() as Array<{ name: string }>;
    for (const [columnName, declaration] of [
      ["email_verified_at", "TEXT"],
      ["verification_token_hash", "TEXT"],
      ["verification_expires_at", "TEXT"],
      ["consent_text_version", "TEXT"],
      ["consent_updated_at", "TEXT"]
    ]) {
      if (!customerAccountColumns.some((column) => column.name === columnName)) {
        this.database.exec(`ALTER TABLE customer_accounts ADD COLUMN ${columnName} ${declaration}`);
      }
    }
    const supportConversationColumns = this.database.prepare("PRAGMA table_info(support_conversations)").all() as Array<{ name: string }>;
    for (const [columnName, declaration] of [
      ["lifecycle_status", "TEXT NOT NULL DEFAULT 'New'"],
      ["category", "TEXT NOT NULL DEFAULT 'general'"],
      ["priority", "TEXT NOT NULL DEFAULT 'Normal'"],
      ["due_at", "TEXT"],
      ["resolved_at", "TEXT"],
      ["crm_case_id", "TEXT"]
    ]) {
      if (!supportConversationColumns.some((column) => column.name === columnName)) {
        this.database.exec(`ALTER TABLE support_conversations ADD COLUMN ${columnName} ${declaration}`);
      }
    }
    const supportMessagesTable = this.database.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'support_messages'").get() as { sql: string } | undefined;
    if (supportMessagesTable && !supportMessagesTable.sql.includes("'ai'")) {
      this.database.exec(`
        ALTER TABLE support_messages RENAME TO support_messages_legacy;
        CREATE TABLE support_messages (
          message_id TEXT PRIMARY KEY,
          conversation_id TEXT NOT NULL REFERENCES support_conversations(conversation_id),
          sender_type TEXT NOT NULL CHECK (sender_type IN ('customer', 'admin', 'ai')),
          sender_id TEXT,
          sender_name TEXT NOT NULL,
          body TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        INSERT INTO support_messages(message_id, conversation_id, sender_type, sender_id, sender_name, body, created_at)
          SELECT message_id, conversation_id, sender_type, sender_id, sender_name, body, created_at
          FROM support_messages_legacy;
        DROP TABLE support_messages_legacy;
        CREATE INDEX support_messages_conversation_time ON support_messages(conversation_id, created_at);
      `);
    }
    this.database.prepare(`
      INSERT OR IGNORE INTO inventory_locations(location_id, code, name, gln, latitude, longitude)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(DEFAULT_LOCATION.location_id, DEFAULT_LOCATION.code, DEFAULT_LOCATION.name, DEFAULT_LOCATION.gln, DEFAULT_LOCATION.latitude, DEFAULT_LOCATION.longitude);
    this.database.prepare(`UPDATE inventory_locations SET latitude = ?, longitude = ? WHERE location_id = ?`).run(DEFAULT_LOCATION.latitude, DEFAULT_LOCATION.longitude, DEFAULT_LOCATION.location_id);
    this.database.prepare(`
      INSERT OR IGNORE INTO inventory_locations(location_id, code, name, gln, latitude, longitude)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(SECOND_LOCATION.location_id, SECOND_LOCATION.code, SECOND_LOCATION.name, SECOND_LOCATION.gln, SECOND_LOCATION.latitude, SECOND_LOCATION.longitude);
    this.database.prepare(`UPDATE inventory_locations SET latitude = ?, longitude = ? WHERE location_id = ?`).run(SECOND_LOCATION.latitude, SECOND_LOCATION.longitude, SECOND_LOCATION.location_id);
  }

  initialize(products: Array<{ sku: string }>, seedOrders: InventoryOrder[]): InventoryOrder[] {
    const movementCount = Number((this.database.prepare("SELECT COUNT(*) AS count FROM inventory_movements").get() as { count: number }).count);
    if (movementCount === 0) {
      this.transaction(() => {
        products.forEach((product, index) => {
          this.database.prepare(`
            INSERT OR IGNORE INTO inventory_settings(sku, location_id, reorder_point)
            VALUES (?, ?, ?)
          `).run(product.sku, this.locationId, REORDER_POINTS[index] ?? 5);
          this.database.prepare(`
            INSERT OR IGNORE INTO inventory_settings(sku, location_id, reorder_point)
            VALUES (?, ?, ?)
          `).run(product.sku, SECOND_LOCATION.location_id, REORDER_POINTS[index] ?? 5);
          this.insertMovement({
            sku: product.sku,
            location_id: this.locationId,
            movement_type: "opening_balance",
            on_hand_delta: STARTING_UNITS[index] ?? 10,
            reserved_delta: 0,
            lot_code: product.sku.startsWith("SS-GR-") ? `OPEN-${product.sku}` : null,
            expiry_date: product.sku === "SS-GR-003" ? "2027-02-28" : product.sku.startsWith("SS-GR-") ? "2027-06-30" : null,
            reason: "Initial demo balance; verify with a physical stock count",
            reference_type: "opening_balance",
            reference_id: "SHOPSMART-DEMO-OPENING",
            actor: "system"
          });
        });
      });
    }

    // Catalogue entries added after the first API start need an opening balance too.
    // Seed only SKUs with no ledger history so real receipts and adjustments stay intact.
    this.transaction(() => {
      for (const product of products) {
        const hasLedger = this.database.prepare("SELECT 1 FROM inventory_movements WHERE sku = ? LIMIT 1").get(product.sku);
        if (hasLedger) continue;
        this.insertMovement({
          sku: product.sku,
          location_id: this.locationId,
          movement_type: "opening_balance",
          on_hand_delta: 10,
          reserved_delta: 0,
          lot_code: null,
          expiry_date: null,
          reason: "Initial demo balance; verify with a physical stock count",
          reference_type: "opening_balance",
          reference_id: `SHOPSMART-DEMO-${product.sku}`,
          actor: "system"
        });
      }
    });

    const storedOrderCount = Number((this.database.prepare("SELECT COUNT(*) AS count FROM stored_orders").get() as { count: number }).count);
    if (storedOrderCount === 0) {
      this.transaction(() => {
        for (const order of seedOrders) {
          this.database.prepare("INSERT INTO stored_orders(order_id, payload, created_at) VALUES (?, ?, ?)")
            .run(order.order_id, JSON.stringify(order), order.created_at);
          if (order.status !== "Cancelled" && order.status !== "Completed") {
            this.reserveLines(order.order_id, order.lines, "system");
          }
        }
      });
    }

    return this.database.prepare("SELECT payload FROM stored_orders ORDER BY created_at DESC")
      .all().map((row) => JSON.parse(String((row as { payload: string }).payload)) as InventoryOrder);
  }

  loadCatalogueProducts<T extends { sku: string }>(seedProducts: T[]): T[] {
    const now = new Date().toISOString();
    const insertSeed = this.database.prepare(`
      INSERT OR IGNORE INTO catalogue_products(sku, payload, updated_at) VALUES (?, ?, ?)
    `);
    this.transaction(() => {
      for (const product of seedProducts) insertSeed.run(product.sku, JSON.stringify(product), now);
    });
    const products = this.database.prepare("SELECT payload FROM catalogue_products ORDER BY rowid")
      .all().map((row) => JSON.parse(String((row as { payload: string }).payload)) as T);
    const seedBySku = new Map(seedProducts.map((product) => [product.sku, product]));
    for (let index = 0; index < products.length; index += 1) {
      const saved = products[index] as T & { subcategory?: string; image?: string };
      const seed = seedBySku.get(saved.sku) as (T & { subcategory?: string; image?: string }) | undefined;
      if (seed && (!saved.subcategory || saved.image?.startsWith("/images/"))) {
        const upgraded = { ...saved, subcategory: saved.subcategory || seed.subcategory, image: saved.image?.startsWith("/images/") ? seed.image : saved.image };
        this.saveCatalogueProduct(upgraded);
        products[index] = upgraded;
      }
    }
    for (const product of products) this.registerProduct(product.sku);
    return products;
  }

  // Save or update a product in the catalogue_products table
  // Stores the entire product as a JSON payload
  saveCatalogueProduct<T extends { sku: string }>(product: T) {
    this.database.prepare(`
      INSERT INTO catalogue_products(sku, payload, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(sku) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at
    `).run(product.sku, JSON.stringify(product), new Date().toISOString());
  }

  listLocations(): InventoryLocation[] {
    return this.database.prepare(`
      SELECT location_id, code, name, gln, latitude, longitude FROM inventory_locations WHERE active = 1 ORDER BY name
    `).all() as unknown as InventoryLocation[];
  }

  registerProduct(sku: string) {
    for (const location of [DEFAULT_LOCATION, SECOND_LOCATION]) {
      this.database.prepare(`
        INSERT OR IGNORE INTO inventory_settings(sku, location_id, reorder_point)
        VALUES (?, ?, 5)
      `).run(sku, location.location_id);
    }
  }

  getAdminUserByEmail(email: string): AdminUserRecord | undefined {
    const row = this.database.prepare("SELECT * FROM admin_users WHERE email = ? COLLATE NOCASE")
      .get(email) as Record<string, unknown> | undefined;
    return row ? this.mapAdminUser(row) : undefined;
  }

  getAdminUserById(userId: string): AdminUserRecord | undefined {
    const row = this.database.prepare("SELECT * FROM admin_users WHERE user_id = ?").get(userId) as Record<string, unknown> | undefined;
    return row ? this.mapAdminUser(row) : undefined;
  }

  listAdminUsers(): AdminUserRecord[] {
    return this.database.prepare("SELECT * FROM admin_users ORDER BY name, email")
      .all().map((row) => this.mapAdminUser(row as Record<string, unknown>));
  }

  createAdminUser(input: Pick<AdminUserRecord, "user_id" | "email" | "name" | "password_hash" | "password_salt" | "permissions">) {
    const now = new Date().toISOString();
    this.database.prepare(`
      INSERT INTO admin_users(user_id, email, name, password_hash, password_salt, permissions, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(input.user_id, input.email, input.name, input.password_hash, input.password_salt, JSON.stringify(input.permissions), now, now);
  }

  updateAdminUser(userId: string, patch: { name?: string; permissions?: string[]; active?: boolean; password_hash?: string; password_salt?: string }) {
    const current = this.getAdminUserById(userId);
    if (!current) return undefined;
    const updated = {
      ...current,
      name: patch.name ?? current.name,
      permissions: patch.permissions ?? current.permissions,
      active: patch.active ?? current.active,
      password_hash: patch.password_hash ?? current.password_hash,
      password_salt: patch.password_salt ?? current.password_salt,
      updated_at: new Date().toISOString()
    };
    this.database.prepare(`
      UPDATE admin_users SET name = ?, permissions = ?, active = ?, password_hash = ?, password_salt = ?, updated_at = ?
      WHERE user_id = ?
    `).run(updated.name, JSON.stringify(updated.permissions), updated.active ? 1 : 0,
      updated.password_hash, updated.password_salt, updated.updated_at, userId);
    return this.getAdminUserById(userId);
  }

  recordAdminLogin(userId: string) {
    const now = new Date().toISOString();
    this.database.prepare("UPDATE admin_users SET last_login_at = ?, updated_at = ? WHERE user_id = ?")
      .run(now, now, userId);
  }

  private mapAdminUser(row: Record<string, unknown>): AdminUserRecord {
    return {
      user_id: String(row.user_id),
      email: String(row.email),
      name: String(row.name),
      password_hash: String(row.password_hash),
      password_salt: String(row.password_salt),
      permissions: JSON.parse(String(row.permissions)) as string[],
      active: Number(row.active) === 1,
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
      last_login_at: row.last_login_at ? String(row.last_login_at) : null
    };
  }

  getCustomerAccountByEmail(email: string): CustomerAccountRecord | undefined {
    const row = this.database.prepare("SELECT * FROM customer_accounts WHERE email = ? COLLATE NOCASE")
      .get(email) as Record<string, unknown> | undefined;
    return row ? this.mapCustomerAccount(row) : undefined;
  }

  getCustomerAccountById(customerId: string): CustomerAccountRecord | undefined {
    const row = this.database.prepare("SELECT * FROM customer_accounts WHERE customer_id = ?")
      .get(customerId) as Record<string, unknown> | undefined;
    return row ? this.mapCustomerAccount(row) : undefined;
  }

  listCustomerAccounts(): CustomerAccountRecord[] {
    return this.database.prepare("SELECT * FROM customer_accounts ORDER BY name, email")
      .all().map((row) => this.mapCustomerAccount(row as Record<string, unknown>));
  }

  createCustomerAccount(input: CustomerAccountRecord) {
    this.database.prepare(`
      INSERT INTO customer_accounts(customer_id, email, name, phone, password_hash, password_salt, consent_marketing, consent_profiling, consent_text_version, consent_updated_at, created_at, email_verified_at, verification_token_hash, verification_expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(input.customer_id, input.email, input.name, input.phone, input.password_hash, input.password_salt,
      input.consent_marketing ? 1 : 0, input.consent_profiling ? 1 : 0,
      input.consent_text_version ?? "shopsmart-consent-v1", input.consent_updated_at ?? new Date().toISOString(), input.created_at,
      input.email_verified_at, input.verification_token_hash, input.verification_expires_at);
  }

  verifyCustomerAccount(customerId: string) {
    this.database.prepare(`
      UPDATE customer_accounts SET email_verified_at = ?, verification_token_hash = NULL, verification_expires_at = NULL
      WHERE customer_id = ?
    `).run(new Date().toISOString(), customerId);
    return this.getCustomerAccountById(customerId);
  }

  setCustomerVerification(customerId: string, tokenHash: string, expiresAt: string) {
    this.database.prepare(`
      UPDATE customer_accounts SET verification_token_hash = ?, verification_expires_at = ? WHERE customer_id = ?
    `).run(tokenHash, expiresAt, customerId);
  }

  updateCustomerAccount(customerId: string, patch: Pick<CustomerAccountRecord, "name" | "phone" | "consent_marketing" | "consent_profiling">) {
    this.database.prepare(`
      UPDATE customer_accounts SET name = ?, phone = ?, consent_marketing = ?, consent_profiling = ?,
        consent_text_version = COALESCE(consent_text_version, 'shopsmart-consent-v1'), consent_updated_at = ?
      WHERE customer_id = ?
    `).run(patch.name, patch.phone, patch.consent_marketing ? 1 : 0, patch.consent_profiling ? 1 : 0, new Date().toISOString(), customerId);
    return this.getCustomerAccountById(customerId);
  }

  updateCustomerPassword(customerId: string, passwordHash: string, passwordSalt: string) {
    this.database.prepare(`
      UPDATE customer_accounts SET password_hash = ?, password_salt = ?
      WHERE customer_id = ?
    `).run(passwordHash, passwordSalt, customerId);
  }

  createPrivacyRequest(requestId: string, customerId: string, email: string, requestType: "access" | "correction" | "deletion") {
    this.database.prepare(`
      INSERT INTO privacy_requests(request_id, customer_id, email, request_type, status, created_at)
      VALUES (?, ?, ?, ?, 'received', ?)
    `).run(requestId, customerId, email, requestType, new Date().toISOString());
  }

  listPrivacyRequests(): PrivacyRequestRecord[] {
    return this.database.prepare(`
      SELECT * FROM privacy_requests ORDER BY created_at DESC
    `).all().map((row) => {
      const record = row as Record<string, unknown>;
      return {
        request_id: String(record.request_id),
        customer_id: String(record.customer_id),
        email: String(record.email),
        request_type: String(record.request_type) as PrivacyRequestRecord["request_type"],
        status: String(record.status) as PrivacyRequestRecord["status"],
        created_at: String(record.created_at)
      };
    });
  }

  updatePrivacyRequest(requestId: string, status: PrivacyRequestRecord["status"]) {
    this.database.prepare("UPDATE privacy_requests SET status = ? WHERE request_id = ?").run(status, requestId);
    return this.database.prepare("SELECT * FROM privacy_requests WHERE request_id = ?").get(requestId) as Record<string, unknown> | undefined;
  }

  createExperienceResponse(input: {
    responseId: string;
    customerId: string | null;
    easeOfUse: number | null;
    navigation: number | null;
    accountExperience: number | null;
    checkoutConfidence: number | null;
    improvementArea: string;
    likedMost: string;
    additionalFeedback: string;
    allowFollowUp: boolean;
    followUpEmail: string;
  }) {
    this.database.prepare(`
      INSERT INTO experience_responses(
        response_id, customer_id, ease_of_use, navigation, account_experience, checkout_confidence,
        improvement_area, liked_most, additional_feedback, allow_follow_up, follow_up_email, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(input.responseId, input.customerId, input.easeOfUse, input.navigation, input.accountExperience,
      input.checkoutConfidence, input.improvementArea, input.likedMost, input.additionalFeedback,
      input.allowFollowUp ? 1 : 0, input.allowFollowUp ? input.followUpEmail : "", new Date().toISOString());
  }

  private mapCustomerAccount(row: Record<string, unknown>): CustomerAccountRecord {
    return {
      customer_id: String(row.customer_id),
      email: String(row.email),
      name: String(row.name),
      phone: String(row.phone),
      password_hash: String(row.password_hash),
      password_salt: String(row.password_salt),
      consent_marketing: Number(row.consent_marketing) === 1,
      consent_profiling: Number(row.consent_profiling) === 1,
      consent_text_version: row.consent_text_version ? String(row.consent_text_version) : undefined,
      consent_updated_at: row.consent_updated_at ? String(row.consent_updated_at) : undefined,
      created_at: String(row.created_at),
      email_verified_at: row.email_verified_at ? String(row.email_verified_at) : null,
      verification_token_hash: row.verification_token_hash ? String(row.verification_token_hash) : null,
      verification_expires_at: row.verification_expires_at ? String(row.verification_expires_at) : null
    };
  }

  createSupportConversation(input: SupportConversationRecord) {
    this.database.prepare(`
      INSERT INTO support_conversations(
        conversation_id, customer_id, customer_name, customer_email, access_token_hash,
        crm_case_id, status, lifecycle_status, category, priority, assigned_admin_id, due_at, resolved_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(input.conversation_id, input.customer_id, input.customer_name, input.customer_email,
      input.access_token_hash, input.crm_case_id, input.status, input.lifecycle_status, input.category, input.priority,
      input.assigned_admin_id, input.due_at, input.resolved_at, input.created_at, input.updated_at);
    return this.getSupportConversation(input.conversation_id);
  }

  getSupportConversation(conversationId: string): SupportConversationRecord | undefined {
    const row = this.database.prepare("SELECT * FROM support_conversations WHERE conversation_id = ?")
      .get(conversationId) as Record<string, unknown> | undefined;
    return row ? this.mapSupportConversation(row) : undefined;
  }

  getSupportConversationByCrmCaseId(crmCaseId: string): SupportConversationRecord | undefined {
    const row = this.database.prepare("SELECT * FROM support_conversations WHERE crm_case_id = ?")
      .get(crmCaseId) as Record<string, unknown> | undefined;
    return row ? this.mapSupportConversation(row) : undefined;
  }

  listSupportConversations(status: "open" | "resolved" | "all" = "open") {
    const condition = status === "all" ? "" : "WHERE c.status = ?";
    const rows = this.database.prepare(`
      SELECT c.*,
        (SELECT body FROM support_messages m WHERE m.conversation_id = c.conversation_id ORDER BY created_at DESC, message_id DESC LIMIT 1) AS last_message,
        (SELECT sender_type FROM support_messages m WHERE m.conversation_id = c.conversation_id ORDER BY created_at DESC, message_id DESC LIMIT 1) AS last_sender_type,
        (SELECT COUNT(*) FROM support_messages m WHERE m.conversation_id = c.conversation_id) AS message_count
      FROM support_conversations c ${condition}
      ORDER BY CASE c.status WHEN 'open' THEN 0 ELSE 1 END, c.updated_at DESC
      LIMIT 200
    `).all(...(status === "all" ? [] : [status])) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      ...this.mapSupportConversation(row),
      last_message: String(row.last_message ?? ""),
      last_sender_type: String(row.last_sender_type ?? "customer"),
      message_count: Number(row.message_count ?? 0)
    }));
  }

  listSupportMessages(conversationId: string): SupportMessageRecord[] {
    return this.database.prepare(`
      SELECT * FROM support_messages WHERE conversation_id = ? ORDER BY created_at, message_id
    `).all(conversationId).map((row) => this.mapSupportMessage(row as Record<string, unknown>));
  }

  // AI Agent methods
  getAiAgentConfig(): AiAgentConfig {
    const row = this.database.prepare("SELECT * FROM ai_agent_config WHERE id = 1").get() as Record<string, unknown> | undefined;
    if (row) {
      return {
        enabled: Number(row.enabled) === 1,
        model: String(row.model),
        system_prompt: String(row.system_prompt),
        escalation_threshold: Number(row.escalation_threshold),
        updated_at: String(row.updated_at)
      };
    }
    const defaultPrompt = `You are ShopSmart's AI support assistant. Help customers with orders, products, delivery, returns, and account questions.
Use the tools available to look up orders, search products, and check policies.
Be concise, friendly, and professional. If you cannot help, escalate to a human agent.`;
    const now = new Date().toISOString();
    this.database.prepare(`
      INSERT OR IGNORE INTO ai_agent_config(id, enabled, model, system_prompt, escalation_threshold, updated_at)
      VALUES (1, 1, 'gpt-4o-mini', ?, 0.7, ?)
    `).run(defaultPrompt, now);
    return { enabled: true, model: 'gpt-4o-mini', system_prompt: defaultPrompt, escalation_threshold: 0.7, updated_at: now };
  }

  updateAiAgentConfig(patch: Partial<Pick<AiAgentConfig, "enabled" | "model" | "system_prompt" | "escalation_threshold">>) {
    const current = this.getAiAgentConfig();
    const updated = { ...current, ...patch, updated_at: new Date().toISOString() };
    this.database.prepare(`
      UPDATE ai_agent_config SET enabled = ?, model = ?, system_prompt = ?, escalation_threshold = ?, updated_at = ? WHERE id = 1
    `).run(updated.enabled ? 1 : 0, updated.model, updated.system_prompt, updated.escalation_threshold, updated.updated_at);
    return this.getAiAgentConfig();
  }

  getAiConversationState(conversationId: string): AiConversationState {
    const row = this.database.prepare("SELECT * FROM ai_conversation_state WHERE conversation_id = ?").get(conversationId) as Record<string, unknown> | undefined;
    if (row) {
      return {
        conversation_id: String(row.conversation_id),
        status: String(row.status) as AiConversationState["status"],
        last_ai_response_at: row.last_ai_response_at ? String(row.last_ai_response_at) : null,
        context_summary: row.context_summary ? String(row.context_summary) : null
      };
    }
    const conversationExists = this.database.prepare("SELECT 1 FROM support_conversations WHERE conversation_id = ?").get(conversationId);
    if (!conversationExists) {
      return {
        conversation_id: conversationId,
        status: "active",
        last_ai_response_at: null,
        context_summary: null
      };
    }
    const defaultState: AiConversationState = {
      conversation_id: conversationId,
      status: "active",
      last_ai_response_at: null,
      context_summary: null
    };
    this.database.prepare(`
      INSERT OR IGNORE INTO ai_conversation_state(conversation_id, status, last_ai_response_at, context_summary)
      VALUES (?, 'active', NULL, NULL)
    `).run(conversationId);
    return defaultState;
  }

  updateAiConversationState(conversationId: string, patch: Partial<Pick<AiConversationState, "status" | "last_ai_response_at" | "context_summary">>) {
    const current = this.getAiConversationState(conversationId);
    const updated = { ...current, ...patch };
    this.database.prepare(`
      UPDATE ai_conversation_state SET status = ?, last_ai_response_at = ?, context_summary = ? WHERE conversation_id = ?
    `).run(updated.status, updated.last_ai_response_at, updated.context_summary, conversationId);
    return this.getAiConversationState(conversationId);
  }

  addSupportMessage(message: SupportMessageRecord, assignedAdminId?: string) {
    this.transaction(() => {
      this.database.prepare(`
        INSERT INTO support_messages(message_id, conversation_id, sender_type, sender_id, sender_name, body, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(message.message_id, message.conversation_id, message.sender_type, message.sender_id,
        message.sender_name, message.body, message.created_at);
      this.database.prepare(`
        UPDATE support_conversations SET status = 'open', updated_at = ?,
          assigned_admin_id = CASE WHEN ? IS NULL THEN assigned_admin_id ELSE COALESCE(assigned_admin_id, ?) END
        WHERE conversation_id = ?
      `).run(message.created_at, assignedAdminId ?? null, assignedAdminId ?? null, message.conversation_id);
    });
    return message;
  }

  updateSupportConversation(conversationId: string, patch: {
    status?: "open" | "resolved";
    lifecycle_status?: SupportConversationRecord["lifecycle_status"];
    category?: SupportConversationRecord["category"];
    priority?: SupportConversationRecord["priority"];
    assigned_admin_id?: string | null;
    crm_case_id?: string | null;
  }) {
    const current = this.getSupportConversation(conversationId);
    if (!current) return undefined;
    const status = patch.status ?? current.status;
    const lifecycleStatus = patch.lifecycle_status ?? current.lifecycle_status;
    const category = patch.category ?? current.category;
    const priority = patch.priority ?? current.priority;
    const assignedAdminId = patch.assigned_admin_id === undefined ? current.assigned_admin_id : patch.assigned_admin_id;
    const crmCaseId = patch.crm_case_id === undefined ? current.crm_case_id : patch.crm_case_id;
    const now = new Date().toISOString();
    const resolvedAt = status === "resolved" ? (current.resolved_at ?? now) : null;
    this.database.prepare(`
      UPDATE support_conversations SET status = ?, lifecycle_status = ?, category = ?, priority = ?,
        assigned_admin_id = ?, crm_case_id = ?, resolved_at = ?, updated_at = ? WHERE conversation_id = ?
    `).run(status, lifecycleStatus, category, priority, assignedAdminId, crmCaseId, resolvedAt, now, conversationId);
    return this.getSupportConversation(conversationId);
  }

  getSupportConversationByAccessHash(conversationId: string, tokenHash: string) {
    const row = this.database.prepare(`
      SELECT * FROM support_conversations WHERE conversation_id = ? AND access_token_hash = ?
    `).get(conversationId, tokenHash) as Record<string, unknown> | undefined;
    return row ? this.mapSupportConversation(row) : undefined;
  }

  listSupportConversationsByAccessHash(tokenHash: string) {
    return this.database.prepare(`
      SELECT c.* FROM support_conversations c WHERE c.access_token_hash = ? ORDER BY c.updated_at DESC LIMIT 50
    `).all(tokenHash).map((row) => this.mapSupportConversation(row as Record<string, unknown>));
  }

  private mapSupportConversation(row: Record<string, unknown>): SupportConversationRecord {
    return {
      conversation_id: String(row.conversation_id),
      customer_id: row.customer_id ? String(row.customer_id) : null,
      customer_name: String(row.customer_name),
      customer_email: String(row.customer_email),
      access_token_hash: String(row.access_token_hash),
      crm_case_id: row.crm_case_id ? String(row.crm_case_id) : null,
      status: String(row.status) as SupportConversationRecord["status"],
      lifecycle_status: (String(row.lifecycle_status ?? "New")) as SupportConversationRecord["lifecycle_status"],
      category: (String(row.category ?? "general")) as SupportConversationRecord["category"],
      priority: (String(row.priority ?? "Normal")) as SupportConversationRecord["priority"],
      assigned_admin_id: row.assigned_admin_id ? String(row.assigned_admin_id) : null,
      due_at: row.due_at ? String(row.due_at) : null,
      resolved_at: row.resolved_at ? String(row.resolved_at) : null,
      created_at: String(row.created_at),
      updated_at: String(row.updated_at)
    };
  }

  private mapSupportMessage(row: Record<string, unknown>): SupportMessageRecord {
    return {
      message_id: String(row.message_id),
      conversation_id: String(row.conversation_id),
      sender_type: String(row.sender_type) as SupportMessageRecord["sender_type"],
      sender_id: row.sender_id ? String(row.sender_id) : null,
      sender_name: String(row.sender_name),
      body: String(row.body),
      created_at: String(row.created_at)
    };
  }

  listBalances(): InventoryBalance[] {
    return this.database.prepare(`
      SELECT s.sku, s.location_id,
        COALESCE(SUM(m.on_hand_delta), 0) AS on_hand,
        COALESCE(SUM(m.reserved_delta), 0) AS reserved,
        COALESCE(SUM(m.on_hand_delta), 0) - COALESCE(SUM(m.reserved_delta), 0)
          - COALESCE(SUM(CASE WHEN m.expiry_date < date('now') THEN m.on_hand_delta - m.reserved_delta ELSE 0 END), 0) AS available,
        COALESCE(SUM(CASE WHEN m.expiry_date < date('now') THEN m.on_hand_delta ELSE 0 END), 0) AS expired_units,
        s.reorder_point
      FROM inventory_settings s
      LEFT JOIN inventory_movements m ON m.sku = s.sku AND m.location_id = s.location_id
      GROUP BY s.sku, s.location_id, s.reorder_point
      ORDER BY s.sku, s.location_id
    `).all() as unknown as InventoryBalance[];
  }

  listMovements(sku?: string, locationId?: string, limit = 100): InventoryMovement[] {
    const clauses: string[] = [];
    const values: SQLInputValue[] = [];
    if (sku) { clauses.push("sku = ?"); values.push(sku); }
    if (locationId) { clauses.push("location_id = ?"); values.push(locationId); }
    values.push(Math.max(1, Math.min(500, limit)));
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.database.prepare(`
      SELECT movement_id, sku, location_id, movement_type, on_hand_delta, reserved_delta,
        lot_code, expiry_date, reason, reference_type, reference_id, actor, created_at
      FROM inventory_movements ${where} ORDER BY created_at DESC LIMIT ?
    `).all(...values) as unknown as InventoryMovement[];
  }

  receive(input: { sku: string; location_id: string; quantity: number; reason: string; lot_code?: string; expiry_date?: string; reference_id?: string }, actor: string) {
    this.assertLocation(input.location_id);
    if (input.expiry_date && !input.lot_code) throw new InventoryError("A lot code is required when recording an expiry date");
    this.insertMovement({
      sku: input.sku, location_id: input.location_id, movement_type: "receipt",
      on_hand_delta: input.quantity, reserved_delta: 0, lot_code: input.lot_code ?? null,
      expiry_date: input.expiry_date ?? null, reason: input.reason,
      reference_type: input.reference_id ? "supplier_receipt" : "manual_receipt",
      reference_id: input.reference_id ?? null, actor
    });
  }

  receiveSupplierDelivery(input: {
    supplier_id: string;
    delivery_id: string;
    purchase_order?: string;
    location_id: string;
    payload: unknown;
    lines: Array<{ sku: string; quantity: number; lot_code?: string; expiry_date?: string }>;
  }) {
    return this.transaction(() => {
      const existing = this.database.prepare(`
        SELECT status FROM supplier_receipts WHERE supplier_id = ? AND delivery_id = ?
      `).get(input.supplier_id, input.delivery_id) as { status: string } | undefined;
      if (existing?.status === "received") return { duplicate: true };
      this.assertLocation(input.location_id);
      const now = new Date().toISOString();
      this.database.prepare(`
        INSERT INTO supplier_receipts(supplier_id, delivery_id, status, payload, message, received_at, processed_at)
        VALUES (?, ?, 'received', ?, NULL, ?, ?)
        ON CONFLICT(supplier_id, delivery_id) DO UPDATE SET
          status = 'received', payload = excluded.payload, message = NULL,
          received_at = excluded.received_at, processed_at = excluded.processed_at
      `).run(input.supplier_id, input.delivery_id, JSON.stringify(input.payload), now, now);
      const referenceId = `${input.supplier_id}/${input.delivery_id}`;
      for (const line of input.lines) {
        this.insertMovement({
          sku: line.sku,
          location_id: input.location_id,
          movement_type: "receipt",
          on_hand_delta: line.quantity,
          reserved_delta: 0,
          lot_code: line.lot_code ?? null,
          expiry_date: line.expiry_date ?? null,
          reason: `Supplier delivery ${input.delivery_id}${input.purchase_order ? ` for PO ${input.purchase_order}` : ""}`.slice(0, 240),
          reference_type: "supplier_receipt",
          reference_id: referenceId,
          actor: `supplier:${input.supplier_id}`
        });
      }
      return { duplicate: false, reference_id: referenceId };
    });
  }

  recordSupplierReceiptException(supplierId: string, deliveryId: string, payload: unknown, message: string) {
    const now = new Date().toISOString();
    this.database.prepare(`
      INSERT INTO supplier_receipts(supplier_id, delivery_id, status, payload, message, received_at, processed_at)
      VALUES (?, ?, 'exception', ?, ?, ?, NULL)
      ON CONFLICT(supplier_id, delivery_id) DO UPDATE SET
        status = 'exception', payload = excluded.payload, message = excluded.message,
        received_at = excluded.received_at, processed_at = NULL
      WHERE supplier_receipts.status != 'received'
    `).run(supplierId, deliveryId, JSON.stringify(payload), message.slice(0, 500), now);
  }

  getSupplierReceipt(supplierId: string, deliveryId: string) {
    return this.database.prepare(`
      SELECT status, message, received_at FROM supplier_receipts WHERE supplier_id = ? AND delivery_id = ?
    `).get(supplierId, deliveryId) as { status: "received" | "exception"; message: string | null; received_at: string } | undefined;
  }

  listSupplierReceiptExceptions(limit = 100) {
    return this.database.prepare(`
      SELECT supplier_id, delivery_id, payload, message, received_at
      FROM supplier_receipts WHERE status = 'exception' ORDER BY received_at DESC LIMIT ?
    `).all(Math.max(1, Math.min(500, limit))).map((row) => {
      const item = row as { supplier_id: string; delivery_id: string; payload: string; message: string | null; received_at: string };
      return { ...item, payload: JSON.parse(item.payload) as unknown };
    });
  }

  adjust(input: { sku: string; location_id: string; quantity_delta: number; reason: string; lot_code?: string }, actor: string, type: "adjustment" | "count_adjustment" = "adjustment") {
    this.assertLocation(input.location_id);
    this.transaction(() => {
      const balance = this.balance(input.sku, input.location_id);
      if (balance.on_hand + input.quantity_delta < balance.reserved) {
        throw new InventoryError("Adjustment would reduce stock below the quantity reserved for orders", 409);
      }
      if (input.quantity_delta < 0) {
        let remaining = -input.quantity_delta;
        const lots = this.availableLots(input.sku, input.location_id, false);
        for (const lot of lots) {
          const quantity = Math.min(remaining, lot.on_hand - lot.reserved);
          if (quantity <= 0) continue;
          this.insertMovement({
            sku: input.sku, location_id: input.location_id, movement_type: type,
            on_hand_delta: -quantity, reserved_delta: 0, lot_code: lot.lot_code,
            expiry_date: lot.expiry_date, reason: input.reason,
            reference_type: type, reference_id: randomUUID(), actor
          });
          remaining -= quantity;
          if (remaining === 0) break;
        }
        if (remaining > 0) throw new InventoryError("The stock change cannot be allocated to unreserved lots", 409);
        return;
      }
      this.insertMovement({
        sku: input.sku, location_id: input.location_id, movement_type: type,
        on_hand_delta: input.quantity_delta, reserved_delta: 0, lot_code: input.lot_code ?? null,
        expiry_date: null, reason: input.reason, reference_type: type, reference_id: randomUUID(), actor
      });
    });
  }

  setReorderPoint(sku: string, locationId: string, reorderPoint: number) {
    this.assertLocation(locationId);
    this.database.prepare(`
      INSERT INTO inventory_settings(sku, location_id, reorder_point) VALUES (?, ?, ?)
      ON CONFLICT(sku, location_id) DO UPDATE SET reorder_point = excluded.reorder_point
    `).run(sku, locationId, reorderPoint);
  }

  transfer(input: { sku: string; from_location_id: string; to_location_id: string; quantity: number; reason: string }, actor: string) {
    this.assertLocation(input.from_location_id);
    this.assertLocation(input.to_location_id);
    if (input.from_location_id === input.to_location_id) throw new InventoryError("Choose two different locations");
    this.transaction(() => {
      const lots = this.availableLots(input.sku, input.from_location_id, true);
      const totalAvailable = lots.reduce((sum, lot) => sum + lot.on_hand - lot.reserved, 0);
      if (totalAvailable < input.quantity) throw new InventoryError(`Only ${totalAvailable} units are available to transfer`, 409);
      const referenceId = randomUUID();
      let remaining = input.quantity;
      for (const lot of lots) {
        const quantity = Math.min(remaining, lot.on_hand - lot.reserved);
        if (quantity <= 0) continue;
        this.insertMovement({ sku: input.sku, location_id: input.from_location_id, movement_type: "transfer_out", on_hand_delta: -quantity, reserved_delta: 0, lot_code: lot.lot_code, expiry_date: lot.expiry_date, reason: input.reason, reference_type: "transfer", reference_id: referenceId, actor });
        this.insertMovement({ sku: input.sku, location_id: input.to_location_id, movement_type: "transfer_in", on_hand_delta: quantity, reserved_delta: 0, lot_code: lot.lot_code, expiry_date: lot.expiry_date, reason: input.reason, reference_type: "transfer", reference_id: referenceId, actor });
        remaining -= quantity;
        if (remaining === 0) break;
      }
    });
  }

  createOrder(order: InventoryOrder, actor = "storefront") {
    this.transaction(() => {
      this.reserveLines(order.order_id, order.lines, actor);
      this.database.prepare("INSERT INTO stored_orders(order_id, payload, created_at) VALUES (?, ?, ?)")
        .run(order.order_id, JSON.stringify(order), order.created_at);
    });
  }

  transitionOrder(current: InventoryOrder, next: InventoryOrder, actor: string) {
    this.transaction(() => {
      const linesChanged = JSON.stringify(current.lines) !== JSON.stringify(next.lines);
      if (linesChanged) {
        if (current.status !== "Confirmed" || next.status !== "Confirmed") {
          throw new InventoryError("Order items can only be changed before fulfilment starts", 409);
        }
        this.releaseOrder(current.order_id, current.lines, actor);
        this.reserveLines(next.order_id, next.lines, actor);
      }
      if (next.status === "Cancelled" && current.status !== "Cancelled" && current.status !== "Completed") {
        this.releaseOrder(current.order_id, current.lines, actor);
      }
      if (next.status === "Completed" && current.status !== "Completed" && current.status !== "Cancelled") {
        if (this.orderHasExpiredReservation(current.order_id)) {
          this.releaseOrder(current.order_id, current.lines, actor);
          this.reserveLines(current.order_id, current.lines, actor);
        }
        this.fulfilOrder(current.order_id, current.lines, actor);
      }
      this.database.prepare("UPDATE stored_orders SET payload = ? WHERE order_id = ?")
        .run(JSON.stringify(next), next.order_id);
    });
  }

  private reserveLines(orderId: string, lines: OrderInventoryLine[], actor: string) {
    const quantities = new Map<string, number>();
    for (const line of lines) quantities.set(line.sku, (quantities.get(line.sku) ?? 0) + line.quantity);
    for (const [sku, requested] of quantities) {
      const lots = this.availableLots(sku, this.locationId, true);
      const totalAvailable = lots.reduce((sum, lot) => sum + lot.on_hand - lot.reserved, 0);
      if (totalAvailable < requested) throw new InventoryError(`${sku} has only ${totalAvailable} units available`, 409);
      let remaining = requested;
      for (const lot of lots) {
        const quantity = Math.min(remaining, lot.on_hand - lot.reserved);
        if (quantity <= 0) continue;
        this.insertMovement({ sku, location_id: this.locationId, movement_type: "order_reservation", on_hand_delta: 0, reserved_delta: quantity, lot_code: lot.lot_code, expiry_date: lot.expiry_date, reason: `Reserved for order ${orderId}`, reference_type: "order", reference_id: orderId, actor });
        remaining -= quantity;
        if (remaining === 0) break;
      }
    }
  }

  private releaseOrder(orderId: string, lines: OrderInventoryLine[], actor: string) {
    this.changeReservedForOrder(orderId, lines, actor, "order_release", "Cancelled order");
  }

  private fulfilOrder(orderId: string, lines: OrderInventoryLine[], actor: string) {
    const reservations = this.database.prepare(`
      SELECT sku, location_id, lot_code, expiry_date, SUM(reserved_delta) AS quantity
      FROM inventory_movements WHERE reference_type = 'order' AND reference_id = ?
      GROUP BY sku, location_id, lot_code, expiry_date HAVING SUM(reserved_delta) > 0
    `).all(orderId) as unknown as Array<{ sku: string; location_id: string; lot_code: string | null; expiry_date: string | null; quantity: number }>;
    const quantities = new Map<string, number>();
    for (const line of lines) quantities.set(line.sku, (quantities.get(line.sku) ?? 0) + line.quantity);
    for (const reservation of reservations) {
      this.insertMovement({ sku: reservation.sku, location_id: reservation.location_id, movement_type: "order_fulfilment", on_hand_delta: -reservation.quantity, reserved_delta: -reservation.quantity, lot_code: reservation.lot_code, expiry_date: reservation.expiry_date, reason: `Fulfilled order ${orderId}`, reference_type: "order", reference_id: orderId, actor });
      quantities.set(reservation.sku, (quantities.get(reservation.sku) ?? 0) - reservation.quantity);
    }
    if ([...quantities.values()].some((quantity) => quantity !== 0)) {
      throw new InventoryError(`Order ${orderId} has no complete stock reservation`, 409);
    }
  }

  private orderHasExpiredReservation(orderId: string) {
    const today = new Date().toISOString().slice(0, 10);
    return Boolean(this.database.prepare(`
      SELECT 1 AS found FROM inventory_movements
      WHERE reference_type = 'order' AND reference_id = ? AND expiry_date IS NOT NULL
      GROUP BY sku, location_id, lot_code, expiry_date
      HAVING SUM(reserved_delta) > 0 AND expiry_date < ?
      LIMIT 1
    `).get(orderId, today));
  }

  private changeReservedForOrder(orderId: string, lines: OrderInventoryLine[], actor: string, type: InventoryMovementType, action: string) {
    const reservations = this.database.prepare(`
      SELECT sku, location_id, lot_code, expiry_date, SUM(reserved_delta) AS quantity
      FROM inventory_movements WHERE reference_type = 'order' AND reference_id = ?
      GROUP BY sku, location_id, lot_code, expiry_date HAVING SUM(reserved_delta) > 0
    `).all(orderId) as unknown as Array<{ sku: string; location_id: string; lot_code: string | null; expiry_date: string | null; quantity: number }>;
    const quantities = new Map<string, number>();
    for (const line of lines) quantities.set(line.sku, (quantities.get(line.sku) ?? 0) + line.quantity);
    for (const reservation of reservations) {
      this.insertMovement({ sku: reservation.sku, location_id: reservation.location_id, movement_type: type, on_hand_delta: 0, reserved_delta: -reservation.quantity, lot_code: reservation.lot_code, expiry_date: reservation.expiry_date, reason: `${action}: ${orderId}`, reference_type: "order", reference_id: orderId, actor });
      quantities.set(reservation.sku, (quantities.get(reservation.sku) ?? 0) - reservation.quantity);
    }
    if ([...quantities.values()].some((quantity) => quantity !== 0)) {
      throw new InventoryError(`Order ${orderId} has no complete stock reservation`, 409);
    }
  }

  private balance(sku: string, locationId: string) {
    const row = this.database.prepare(`
      SELECT COALESCE(SUM(on_hand_delta), 0) AS on_hand,
        COALESCE(SUM(reserved_delta), 0) AS reserved
      FROM inventory_movements WHERE sku = ? AND location_id = ?
    `).get(sku, locationId) as { on_hand: number; reserved: number };
    return row;
  }

  private availableLots(sku: string, locationId: string, excludeExpired = true): LotBalance[] {
    return this.database.prepare(`
      SELECT lot_code, expiry_date, SUM(on_hand_delta) AS on_hand, SUM(reserved_delta) AS reserved,
        MIN(created_at) AS first_received
      FROM inventory_movements WHERE sku = ? AND location_id = ?
      GROUP BY lot_code, expiry_date
      HAVING SUM(on_hand_delta) - SUM(reserved_delta) > 0
        AND (? = 0 OR expiry_date IS NULL OR expiry_date >= date('now'))
      ORDER BY CASE WHEN expiry_date IS NULL THEN 1 ELSE 0 END, expiry_date, first_received
    `).all(sku, locationId, excludeExpired ? 1 : 0) as unknown as LotBalance[];
  }

  private assertLocation(locationId: string) {
    const exists = this.database.prepare("SELECT 1 AS found FROM inventory_locations WHERE location_id = ? AND active = 1").get(locationId);
    if (!exists) throw new InventoryError("Inventory location was not found");
  }

  private insertMovement(input: Omit<InventoryMovement, "movement_id" | "created_at">) {
    this.database.prepare(`
      INSERT INTO inventory_movements(
        movement_id, sku, location_id, movement_type, on_hand_delta, reserved_delta,
        lot_code, expiry_date, reason, reference_type, reference_id, actor, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(randomUUID(), input.sku, input.location_id, input.movement_type, input.on_hand_delta,
      input.reserved_delta, input.lot_code, input.expiry_date, input.reason, input.reference_type,
      input.reference_id, input.actor, new Date().toISOString());
  }

  private transaction<T>(work: () => T): T {
    this.database.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.database.exec("COMMIT");
      return result;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }
}
