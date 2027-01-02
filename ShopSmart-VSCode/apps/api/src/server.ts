// API Server - ShopSmart Nexus Backend
// Express server handling products, orders, customers, admin, and AI agent endpoints

import cors from "cors";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import express, {
  type NextFunction,
  type Request,
  type Response
} from "express";
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { InventoryError, InventoryStore, type AdminUserRecord, type SupportConversationRecord, type SupportMessageRecord } from "./inventory-store.ts";
import { createPayFastSignature, isValidPayFastSignature, type PayFastFields } from "./payfast.ts";
import { AiSupportAgent } from "./ai-agent.ts";
import { isKiloConfigured } from "./kilo-gateway.ts";
import {
  CrmConflictError,
  CrmRepository,
  CrmValidationError,
  type CrmActor
} from "./crm-repository.ts";

try {
  process.loadEnvFile(fileURLToPath(new URL("../../../.env", import.meta.url)));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
}

type Category = "Pantry" | "Home" | "Tech" | "Fashion";
type DeliveryMethod = "standard" | "collect";
type EventTopic = "ecom.clickstream" | "ecom.orders";
type OrderStatus = "Awaiting payment" | "Confirmed" | "Processing" | "Ready for collection" | "Delayed" | "Completed" | "Cancelled";
type PaymentStatus = "not_required" | "pending" | "paid" | "failed" | "expired" | "refund_required";

declare global {
  namespace Express {
    interface Request {
      customer?: { customer_id: string; name: string; email: string; phone: string };
    }
  }
}

interface Product {
  sku: string;
  name: string;
  category: Category;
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

interface OrderLine {
  sku: string;
  quantity: number;
  unit_price: number;
}

interface StoredOrder {
  order_id: string;
  lines: OrderLine[];
  subtotal: number;
  delivery_fee: number;
  total: number;
  vat_included: number;
  currency: "ZAR";
  delivery_method: DeliveryMethod;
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
  status: OrderStatus;
  payment_status?: PaymentStatus;
  payment_expires_at?: string;
  payment_status_token_hash?: string;
  payfast_payment_id?: string;
  status_history: Array<{ status: OrderStatus; changed_at: string }>;
  created_at: string;
}

interface Customer {
  customer_id: string;
  name: string;
  email: string;
  phone: string;
  consent_marketing: boolean;
  consent_profiling: boolean;
  created_at: string;
}

interface EventEnvelope {
  event_id: string;
  event_type: string;
  topic: EventTopic;
  event_time: string;
  session_id: string;
  channel: "web" | "app";
  [key: string]: unknown;
}

interface QuarantineRecord {
  id: string;
  source: string;
  failed_rule: string;
  severity: "Critical" | "Warning";
  root_cause: "Source defect" | "Mapping gap" | "Rule defect";
  status: "Open" | "Accepted" | "Rejected";
}

let products: Product[] = [
  { sku: "SS-GR-001", name: "Rooibos tea, 80 bags", category: "Pantry", subcategory: "Drinks", price: 39.99, wasPrice: null, description: "A smooth South African rooibos blend.", image: "https://images.unsplash.com/photo-1544787219-7f47ccb76574?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-GR-002", name: "Biltong, 250g", category: "Pantry", subcategory: "Meat & protein", price: 89.99, wasPrice: 109.99, description: "Traditional savoury biltong.", image: "https://images.unsplash.com/photo-1607623814075-e51df1bdc82f?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-GR-003", name: "Free-range eggs, 18", category: "Pantry", subcategory: "Fresh & chilled", price: 64.99, wasPrice: null, description: "A tray of free-range eggs.", image: "https://images.unsplash.com/photo-1506976785307-8732e854ad03?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-GR-004", name: "Cold-pressed olive oil, 500ml", category: "Pantry", subcategory: "Cooking & baking", price: 119.99, wasPrice: null, description: "A rich, cold-pressed olive oil for dressings and cooking.", image: "https://images.unsplash.com/photo-1474979266404-7eaacbcd87c5?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-GR-005", name: "Macaroni, 500g", category: "Pantry", subcategory: "Cooking & baking", price: 24.99, wasPrice: null, description: "Everyday durum wheat macaroni, ready for family meals.", image: "https://images.unsplash.com/photo-1551183053-bf91a1d81141?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-GR-006", name: "Crunchy peanut butter, 400g", category: "Pantry", subcategory: "Spreads & snacks", price: 49.99, wasPrice: null, description: "Creamy roasted peanut butter with a crunchy bite.", image: "https://images.unsplash.com/photo-1505576399274-565b52d4ac71?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-GR-007", name: "Seasonal fruit selection, 1kg", category: "Pantry", subcategory: "Fresh produce", price: 59.99, wasPrice: null, description: "A colourful selection of fresh seasonal fruit.", image: "https://images.unsplash.com/photo-1610832958506-aa56368176cf?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-GR-008", name: "Farmers market vegetables, 1kg", category: "Pantry", subcategory: "Fresh produce", price: 44.99, wasPrice: null, description: "A handy mix of crisp, locally sourced vegetables.", image: "https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-GR-009", name: "Sourdough country loaf", category: "Pantry", subcategory: "Bakery", price: 42.99, wasPrice: null, description: "A slow-fermented crusty loaf, baked fresh daily.", image: "https://images.unsplash.com/photo-1585478259715-876acc5be8eb?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-HM-001", name: "Cast iron potjie, 3L", category: "Home", subcategory: "Kitchen & cookware", price: 449, wasPrice: 549, description: "A durable three-legged cast iron potjie.", image: "https://images.unsplash.com/photo-1556911220-bff31c812dba?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-HM-002", name: "Braai tongs set", category: "Home", subcategory: "Kitchen & cookware", price: 129, wasPrice: null, description: "Long stainless steel braai tongs.", image: "https://images.unsplash.com/photo-1529692236671-f1f6cf9683ba?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-HM-003", name: "Cotton bath towels, 4", category: "Home", subcategory: "Bath & bedding", price: 299, wasPrice: null, description: "Four soft cotton bath towels.", image: "https://images.unsplash.com/photo-1620626011761-996317b8d101?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-HM-004", name: "Glass food storage set, 3", category: "Home", subcategory: "Kitchen & cookware", price: 179, wasPrice: null, description: "Three reusable glass containers with secure lids.", image: "https://images.unsplash.com/photo-1603199506016-b9a594b593c0?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-HM-005", name: "Stainless steel kettle, 1.7L", category: "Home", subcategory: "Kitchen & cookware", price: 499, wasPrice: null, description: "A quick-boil stainless steel kettle with automatic shut-off.", image: "https://images.unsplash.com/photo-1572119865084-43c285814d63?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-HM-006", name: "Striped duvet cover set, queen", category: "Home", subcategory: "Bath & bedding", price: 599, wasPrice: 699, description: "A breathable cotton-blend duvet cover with two pillowcases.", image: "https://images.unsplash.com/photo-1631049307264-da0ec9d70304?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-HM-007", name: "Woven storage basket set, 2", category: "Home", subcategory: "Storage & decor", price: 229, wasPrice: null, description: "Handwoven baskets to keep everyday essentials tidy.", image: "https://images.unsplash.com/photo-1618221195710-dd6b41faaea6?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-HM-008", name: "Soft knit throw blanket", category: "Home", subcategory: "Bath & bedding", price: 349, wasPrice: null, description: "A cosy textured throw for the sofa or the end of the bed.", image: "https://images.unsplash.com/photo-1600210492486-724fe5c67fb0?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-HM-009", name: "Adjustable desk lamp", category: "Home", subcategory: "Storage & decor", price: 279, wasPrice: null, description: "A compact adjustable lamp for a bedside table or desk.", image: "https://images.unsplash.com/photo-1507473885765-e6ed057f782c?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-TC-001", name: "Wireless earbuds", category: "Tech", subcategory: "Audio", price: 599, wasPrice: 799, description: "Wireless earbuds with a charging case.", image: "https://images.unsplash.com/photo-1606220945770-b5b6c2c55bf1?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-TC-002", name: "Power bank, 20000mAh", category: "Tech", subcategory: "Mobile accessories", price: 399, wasPrice: null, description: "A high-capacity portable power bank.", image: "https://images.unsplash.com/photo-1609592806596-b43bada2f9d5?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-TC-003", name: "Rechargeable LED lantern", category: "Tech", subcategory: "Smart home & lighting", price: 189, wasPrice: null, description: "A rechargeable lantern for camping.", image: "https://images.unsplash.com/photo-1507473885765-e6ed057f782c?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-TC-004", name: "Portable Bluetooth speaker", category: "Tech", subcategory: "Audio", price: 449, wasPrice: null, description: "A compact wireless speaker with rich sound for home or travel.", image: "https://images.unsplash.com/photo-1608043152269-423dbba4e7e1?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-TC-005", name: "USB-C wall charger, 30W", category: "Tech", subcategory: "Mobile accessories", price: 249, wasPrice: null, description: "A compact fast charger for phones, tablets and other USB-C devices.", image: "https://images.unsplash.com/photo-1583863788434-e58a36330cf0?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-TC-006", name: "Wireless optical mouse", category: "Tech", subcategory: "Computers & accessories", price: 199, wasPrice: null, description: "A comfortable wireless mouse with a precise optical sensor.", image: "https://images.unsplash.com/photo-1527814050087-3793815479db?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-TC-007", name: "Over-ear wireless headphones", category: "Tech", subcategory: "Audio", price: 899, wasPrice: null, description: "Cushioned over-ear headphones with clear sound for calls and music.", image: "https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-TC-008", name: "Bluetooth keyboard and mouse set", category: "Tech", subcategory: "Computers & accessories", price: 499, wasPrice: null, description: "A wireless keyboard and mouse combo for a tidy desk.", image: "https://images.unsplash.com/photo-1587829741301-dc798b83add3?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-TC-009", name: "Smart fitness watch", category: "Tech", subcategory: "Mobile accessories", price: 699, wasPrice: null, description: "A lightweight smart watch for activity and everyday notifications.", image: "https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-FA-001", name: "Canvas tote bag", category: "Fashion", subcategory: "Accessories", price: 99, wasPrice: null, description: "A sturdy everyday canvas tote.", image: "https://images.unsplash.com/photo-1590874103328-eac38a683ce7?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-FA-002", name: "Running shoes", category: "Fashion", subcategory: "Shoes", price: 799, wasPrice: 999, description: "Lightweight running shoes.", image: "https://images.unsplash.com/photo-1542291026-7eec264c27ff?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-FA-003", name: "Lightweight rain jacket", category: "Fashion", subcategory: "Women", price: 549, wasPrice: null, description: "A packable lightweight rain jacket.", image: "https://images.unsplash.com/photo-1548126032-079a0fb0099d?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-FA-004", name: "Everyday cotton T-shirt", category: "Fashion", subcategory: "Men", price: 179, wasPrice: null, description: "A soft, breathable cotton T-shirt for everyday wear.", image: "https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-FA-005", name: "Fleece pullover hoodie", category: "Fashion", subcategory: "Men", price: 449, wasPrice: null, description: "A cosy fleece-lined hoodie with a front pocket.", image: "https://images.unsplash.com/photo-1556821840-3a63f95609a7?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-FA-006", name: "Everyday sandals", category: "Fashion", subcategory: "Shoes", price: 249, wasPrice: null, description: "Lightweight, comfortable sandals for warm days.", image: "https://images.unsplash.com/photo-1603487742131-4160ec999306?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-FA-007", name: "Men's relaxed-fit linen shirt", category: "Fashion", subcategory: "Men", price: 329, wasPrice: null, description: "A breathable button-up linen-blend shirt for warm-weather days.", image: "https://images.unsplash.com/photo-1598033129183-c4f50c736f10?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-FA-008", name: "Men's straight-leg chinos", category: "Fashion", subcategory: "Men", price: 399, wasPrice: null, description: "Versatile cotton-blend chinos with a comfortable straight fit.", image: "https://images.unsplash.com/photo-1473966968600-fa801b869a1a?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-FA-009", name: "Women's floral midi dress", category: "Fashion", subcategory: "Women", price: 429, wasPrice: null, description: "A light, easy-fit floral dress for workdays and weekends.", image: "https://images.unsplash.com/photo-1515886657613-9f3515b0c78f?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-FA-010", name: "Women's high-rise leggings", category: "Fashion", subcategory: "Women", price: 279, wasPrice: null, description: "Stretchy high-rise leggings for training or relaxed days.", image: "https://images.unsplash.com/photo-1506629905607-d9d0e6b1f5a7?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-FA-011", name: "Kids' graphic cotton T-shirt", category: "Fashion", subcategory: "Children", price: 129, wasPrice: null, description: "A soft everyday T-shirt for kids, available in bright prints.", image: "https://images.unsplash.com/photo-1519238263530-99bdd11df2ea?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-FA-012", name: "Kids' denim joggers", category: "Fashion", subcategory: "Children", price: 229, wasPrice: null, description: "Easy-pull-on denim joggers designed for play and everyday comfort.", image: "https://images.unsplash.com/photo-1503919005314-30d93d07d823?auto=format&fit=crop&w=900&q=85", status: "Active" },
  { sku: "SS-FA-013", name: "Kids' fleece zip hoodie", category: "Fashion", subcategory: "Children", price: 299, wasPrice: null, description: "A warm zip-through hoodie for school mornings and weekends.", image: "https://images.unsplash.com/photo-1760287363879-6012adab292c?auto=format&fit=crop&w=900&q=85", status: "Active" }
];

let orders: StoredOrder[] = [
  {
    order_id: "SS261212-48213",
    lines: [
      { sku: "SS-GR-002", quantity: 1, unit_price: 89.99 },
      { sku: "SS-GR-001", quantity: 1, unit_price: 39.99 }
    ],
    subtotal: 129.98,
    delivery_fee: 59.99,
    total: 189.97,
    vat_included: 24.78,
    currency: "ZAR",
    delivery_method: "standard",
    province: "Gauteng",
    phone_country_code: "+27",
    phone_number: "82 555 0101",
    address_line1: "12 Market Street",
    address_line2: "",
    city: "Johannesburg",
    postal_code: "2000",
    consent_marketing: true,
    consent_profiling: false,
    customer_id: "CUST-1001",
    customer_name: "Lebo Mokoena",
    customer_email: "lebo@example.com",
    status: "Confirmed",
    status_history: [{ status: "Confirmed", changed_at: "2026-12-12T14:05:31.120+02:00" }],
    created_at: "2026-12-12T14:05:31.120+02:00"
  }
];

const events: EventEnvelope[] = [];
events.push({
  event_id: "6f1c2a9e-5b7d-4c3a",
  event_type: "order_placed",
  topic: "ecom.orders",
  event_time: "2026-12-12T14:05:31.120+02:00",
  session_id: "b21e7a40-91cd-4f2e",
  channel: "web",
  order_id: "SS261212-48213",
  received_at: "2026-12-12T14:05:31.140+02:00"
});

const DEMO_CUSTOMER_ID = "CUST-DEMO";

const customers: Customer[] = [
  {
    customer_id: "CUST-1001",
    name: "Lebo Mokoena",
    email: "lebo@example.com",
    phone: "+27 82 555 0101",
    consent_marketing: true,
    consent_profiling: false,
    created_at: "2026-10-10T09:00:00+02:00"
  }
];

const inventoryStore = new InventoryStore();
products = inventoryStore.loadCatalogueProducts(products);
orders = inventoryStore.initialize(products, orders) as StoredOrder[];

const crmRepository = process.env.SHOPSMART_CRM_DATABASE_URL
  ? new CrmRepository()
  : null;

const aiAgent = new AiSupportAgent(inventoryStore, products, orders);
for (const order of orders) {
  if (order.customer_id === "CUST-GUEST" || order.customer_email === "guest@example.com") continue;
  if (!customers.some((customer) => customer.customer_id === order.customer_id || customer.email.toLowerCase() === order.customer_email.toLowerCase())) {
    customers.push({
      customer_id: order.customer_id,
      name: order.customer_name,
      email: order.customer_email,
      phone: `${order.phone_country_code} ${order.phone_number}`.trim(),
      consent_marketing: order.consent_marketing,
      consent_profiling: order.consent_profiling,
      created_at: order.created_at
    });
  }
}
for (const account of inventoryStore.listCustomerAccounts()) {
  const profile = customers.find((customer) => customer.customer_id === account.customer_id || customer.email.toLowerCase() === account.email.toLowerCase());
  if (profile) Object.assign(profile, {
    customer_id: account.customer_id,
    name: account.name,
    email: account.email,
    phone: account.phone,
    consent_marketing: account.consent_marketing,
    consent_profiling: account.consent_profiling,
    created_at: account.created_at
  });
  else customers.push({
    customer_id: account.customer_id,
    name: account.name,
    email: account.email,
    phone: account.phone,
    consent_marketing: account.consent_marketing,
    consent_profiling: account.consent_profiling,
created_at: account.created_at
    });
  }

  customers.push({
    customer_id: DEMO_CUSTOMER_ID,
    name: "Demo Customer",
    email: "demo@shopsmart.test",
    phone: "+27 82 555 0100",
    consent_marketing: false,
    consent_profiling: false,
    created_at: new Date().toISOString()
  });

  const customerSessions = new Map<string, string>();
const customerResetTokens = new Map<string, { customerId: string; expiresAt: number }>();
const adminSessions = new Map<string, string>();
const ADMIN_PERMISSIONS = [
  "dashboard:view",
  "performance:view",
  "catalogue:view", "catalogue:manage",
  "inventory:view", "inventory:manage",
  "orders:view", "orders:manage",
  "customers:view", "customers:manage",
  "support:view", "support:reply",
  "data_quality:view", "data_quality:manage",
  "access:manage",
  "access:grant"
] as const;
type AdminPermission = typeof ADMIN_PERMISSIONS[number];

const permissionLabels: Array<{ key: AdminPermission; label: string; description: string }> = [
  { key: "dashboard:view", label: "Dashboard", description: "View operations dashboard" },
  { key: "performance:view", label: "Performance", description: "View performance analytics" },
  { key: "catalogue:view", label: "Catalogue view", description: "View products and pricing" },
  { key: "catalogue:manage", label: "Catalogue management", description: "Add and edit products" },
  { key: "inventory:view", label: "Inventory view", description: "View stock balances and movement history" },
  { key: "inventory:manage", label: "Inventory management", description: "Receive, count, adjust, transfer stock, and set reorder points" },
  { key: "orders:view", label: "Orders view", description: "View orders and traces" },
  { key: "orders:manage", label: "Order management", description: "Update fulfilment status" },
  { key: "customers:view", label: "Customers view", description: "View customer profiles and history" },
  { key: "customers:manage", label: "Customer operations", description: "Update customer order status" },
  { key: "support:view", label: "Support inbox", description: "View customer support conversations" },
  { key: "support:reply", label: "Support replies", description: "Reply to and resolve support conversations" },
  { key: "data_quality:view", label: "Data quality view", description: "View quarantined records" },
  { key: "data_quality:manage", label: "Data quality actions", description: "Accept, reject, and replay records" },
  { key: "access:manage", label: "User administration", description: "Create users, set passwords, and grant permissions" },
  { key: "access:grant", label: "Permission granting", description: "Grant permissions to users without accessing other admin sections" }
];

const DEMO_ADMIN_PERMISSIONS: AdminPermission[] = [
  "dashboard:view", "performance:view",
  "catalogue:view", "inventory:view", "orders:view", "customers:view",
  "support:view", "data_quality:view"
];

const DEMO_SESSION_TTL = 8 * 60 * 60 * 1000;
const demoSessions = new Map<string, { kind: "admin" | "customer"; expiresAt: number }>();

const BOOTSTRAP_ADMIN_EMAIL = "admin@shopsmart.co.za";
const bootstrapAdmin = inventoryStore.getAdminUserByEmail(BOOTSTRAP_ADMIN_EMAIL);
if (!bootstrapAdmin) {
  const salt = randomBytes(16).toString("hex");
  const password = process.env.SHOPSMART_BOOTSTRAP_ADMIN_PASSWORD ?? "ShopSmart2026";
  inventoryStore.createAdminUser({
    user_id: randomUUID(),
    email: BOOTSTRAP_ADMIN_EMAIL,
    name: "ShopSmart Administrator",
    password_salt: salt,
    password_hash: scryptSync(password, salt, 64).toString("hex"),
    permissions: [...ADMIN_PERMISSIONS]
  });
} else {
  const bootstrapPermissions = [...new Set([...bootstrapAdmin.permissions, ...ADMIN_PERMISSIONS])];
  if (bootstrapPermissions.length !== bootstrapAdmin.permissions.length) {
    inventoryStore.updateAdminUser(bootstrapAdmin.user_id, { permissions: bootstrapPermissions });
  }
}

function bearerToken(request: Request) {
  const authorization = request.header("authorization");
  return authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
}

function activeDemoSession(token: string) {
  if (!token.startsWith("demo_")) return undefined;
  const session = demoSessions.get(token);
  if (!session) return undefined;
  if (session.expiresAt < Date.now()) {
    demoSessions.delete(token);
    return undefined;
  }
  return session;
}

function adminUserForRequest(request: Request) {
  const token = bearerToken(request);
  if (activeDemoSession(token)?.kind === "admin") {
    return {
      user_id: "DEMO-ADMIN",
      email: "demo@shopsmart.test",
      name: "Demo Explorer",
      password_hash: "",
      password_salt: "",
      permissions: DEMO_ADMIN_PERMISSIONS,
      active: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      last_login_at: null
    };
  }
  const userId = adminSessions.get(token);
  const user = userId ? inventoryStore.getAdminUserById(userId) : undefined;
  return user?.active ? user : undefined;
}

function requireAdmin(request: Request, response: Response, next: NextFunction) {
  if (!adminUserForRequest(request)) {
    response.status(401).json({ error: "Admin session is invalid" });
    return;
  }
  next();
}

function requirePermission(permission: AdminPermission) {
  return (request: Request, response: Response, next: NextFunction) => {
    const user = adminUserForRequest(request);
    if (!user) {
      response.status(401).json({ error: "Admin session is invalid" });
      return;
    }
    const permitted = user.permissions.includes(permission)
      || (permission.endsWith(":view") && user.permissions.includes(`${permission.split(":")[0]}:manage`));
    if (!permitted) {
      response.status(403).json({ error: `Missing permission: ${permission}` });
      return;
    }
    next();
  };
}

function requireAnyPermission(...permissions: AdminPermission[]) {
  return (request: Request, response: Response, next: NextFunction) => {
    const user = adminUserForRequest(request);
    if (!user) {
      response.status(401).json({ error: "Admin session is invalid" });
      return;
    }
    const permitted = permissions.some((permission) => user.permissions.includes(permission)
      || (permission.endsWith(":view") && user.permissions.includes(`${permission.split(":")[0]}:manage`)));
    if (!permitted) {
      response.status(403).json({ error: `Missing permission: ${permissions.join(" or ")}` });
      return;
    }
    next();
  };
}

function adminActor(request: Request) {
  return adminUserForRequest(request)?.email ?? "admin";
}

const quarantine: QuarantineRecord[] = [
  { id: "Q-1001", source: "point-of-sale", failed_rule: "Currency code exists", severity: "Critical", root_cause: "Mapping gap", status: "Open" },
  { id: "Q-1002", source: "ecom.orders", failed_rule: "Order total is not null", severity: "Critical", root_cause: "Source defect", status: "Open" },
  { id: "Q-1003", source: "ecom.clickstream", failed_rule: "Quantity in valid range", severity: "Critical", root_cause: "Rule defect", status: "Open" },
  { id: "Q-1004", source: "supplier-catalogue-feed", failed_rule: "GTIN check digit invalid", severity: "Warning", root_cause: "Source defect", status: "Open" },
  { id: "Q-1005", source: "pos-integration", failed_rule: "Duplicate order reference", severity: "Critical", root_cause: "Mapping gap", status: "Open" },
  { id: "Q-1006", source: "customer-registration", failed_rule: "Email domain not allowed", severity: "Warning", root_cause: "Rule defect", status: "Open" },
  { id: "Q-1007", source: "supplier-catalogue-feed", failed_rule: "Price below cost threshold", severity: "Warning", root_cause: "Source defect", status: "Open" }
];

const app = express();
app.use(cors());
app.use(express.urlencoded({ extended: false, limit: "16kb" }));
app.use(express.json({ limit: "1mb" }));

function readOnlyDemo(request: Request, response: Response, next: NextFunction) {
  if (request.method === "GET" || request.method === "HEAD" || request.method === "OPTIONS") {
    next();
    return;
  }
  if (activeDemoSession(bearerToken(request))) {
    response.status(403).json({ error: "Demo mode is read-only. This action is disabled." });
    return;
  }
  next();
}

app.use(readOnlyDemo);

function crmActorForRequest(request: Request): CrmActor | null {
  const user = adminUserForRequest(request);
  if (!user) return null;
  const role = user.permissions.includes("access:manage")
    ? "SUPPORT_LEAD"
    : "SUPPORT_AGENT";
  return {
    userId: user.user_id,
    email: user.email,
    name: user.name,
    role
  };
}

async function syncSupportConversationToCrm(
  conversation: SupportConversationRecord,
  message: SupportMessageRecord,
  direction: "INBOUND" | "OUTBOUND" = "INBOUND"
) {
  if (!crmRepository) return null;

  const actor: CrmActor = {
    email: "chat@shopsmart.local",
    name: "ShopSmart Chat",
    role: "SUPPORT_AGENT"
  };
  const categoryMap: Record<SupportConversationRecord["category"], "PAYMENT" | "DELIVERY_ORDER" | "RETURN_REFUND" | "PRODUCT_QUALITY_STOCK" | "PRIVACY_COMPLAINT" | "OTHER"> = {
    payment_issue: "PAYMENT",
    privacy_complaint: "PRIVACY_COMPLAINT",
    return_refund: "RETURN_REFUND",
    general: "OTHER"
  };
  const priorityMap: Record<SupportConversationRecord["priority"], "URGENT" | "HIGH" | "NORMAL" | "LOW"> = {
    Urgent: "URGENT",
    High: "HIGH",
    Normal: "NORMAL",
    Low: "LOW"
  };

  let crmCaseId = conversation.crm_case_id;
  if (!crmCaseId) {
    const created = await crmRepository.createCase({
      customerRef: conversation.customer_id,
      customerVerified: Boolean(conversation.customer_id),
      orderId: null,
      contactChannel: "WEB",
      category: categoryMap[conversation.category],
      priority: priorityMap[conversation.priority],
      openingNote: `Storefront chat ${conversation.conversation_id} from ${conversation.customer_name} (${conversation.customer_email})`
    }, actor, `support-chat-${conversation.conversation_id}`);
    crmCaseId = String(created.body.case_id);
    conversation.crm_case_id = crmCaseId;
    inventoryStore.updateSupportConversation(conversation.conversation_id, { crm_case_id: crmCaseId });
  }

  await crmRepository.addInteraction(crmCaseId, {
    type: "MESSAGE",
    direction,
    contactChannel: "WEB",
    body: `${message.sender_name}: ${message.body}`
  }, actor);
  return crmCaseId;
}

function syncCrmStatusToSupport(caseId: string, crmStatus: string) {
  const conversation = inventoryStore.getSupportConversationByCrmCaseId(caseId);
  if (!conversation) return;
  const lifecycleByCrmStatus: Record<string, SupportConversationRecord["lifecycle_status"]> = {
    NEW: "New",
    OPEN: "Open",
    PENDING_CUSTOMER: "Pending customer",
    ESCALATED: "Escalated",
    RESOLVED: "Resolved",
    CLOSED: "Closed"
  };
  inventoryStore.updateSupportConversation(conversation.conversation_id, {
    lifecycle_status: lifecycleByCrmStatus[crmStatus] ?? conversation.lifecycle_status,
    status: crmStatus === "RESOLVED" || crmStatus === "CLOSED" ? "resolved" : "open"
  });
}

function crmUnavailable(response: Response) {
  response.status(503).json({
    type: "https://shopsmart.invalid/problems/crm-unavailable",
    title: "CRM unavailable",
    status: 503,
    detail: "The CRM PostgreSQL repository is not configured."
  });
}

function crmError(error: unknown, response: Response) {
  if (error instanceof CrmConflictError) {
    response.status(409).json({
      type: "https://shopsmart.invalid/problems/conflict",
      title: "Conflict",
      status: 409,
      detail: error.message
    });
    return;
  }
  if (error instanceof CrmValidationError) {
    response.status(422).json({
      type: "https://shopsmart.invalid/problems/business-rule",
      title: "Business rule violation",
      status: 422,
      detail: error.message
    });
    return;
  }
  response.status(500).json({
    type: "https://shopsmart.invalid/problems/internal",
    title: "Internal server error",
    status: 500,
    detail: "The CRM operation could not be completed."
  });
}

app.get("/api/v1/healthz", async (_request, response) => {
  if (!crmRepository) {
    response.status(503).json({
      status: "not_configured",
      crm_database_configured: false
    });
    return;
  }
  try {
    await crmRepository.health();
    response.status(200).json({ status: "ok", crm_database_configured: true });
  } catch {
    response.status(503).json({ status: "not_ready", crm_database_configured: true });
  }
});

app.post("/api/v1/cases", requireAdmin, requireAnyPermission("support:view", "support:reply"), async (request, response) => {
  if (!crmRepository) {
    crmUnavailable(response);
    return;
  }
  const actor = crmActorForRequest(request);
  if (!actor) {
    response.status(401).json({ error: "Admin session is invalid" });
    return;
  }
  const body = request.body as {
    customer_ref?: unknown;
    customer_verified?: unknown;
    order_id?: unknown;
    contact_channel?: unknown;
    category?: unknown;
    priority?: unknown;
    opening_note?: unknown;
  };
  const channels = ["WEB", "APP", "EMAIL", "WHATSAPP", "PHONE", "IN_STORE", "SOCIAL"];
  const categories = ["PAYMENT", "DELIVERY_ORDER", "RETURN_REFUND", "PRODUCT_QUALITY_STOCK", "PRIVACY_COMPLAINT", "OTHER"];
  const priorities = ["URGENT", "HIGH", "NORMAL", "LOW"];
  if (typeof body.customer_verified !== "boolean"
    || typeof body.contact_channel !== "string" || !channels.includes(body.contact_channel)
    || typeof body.category !== "string" || !categories.includes(body.category)
    || typeof body.priority !== "string" || !priorities.includes(body.priority)) {
    response.status(400).json({
      type: "https://shopsmart.invalid/problems/validation",
      title: "Validation",
      status: 400,
      detail: "customer_verified, contact_channel, category and priority are required and must contain valid values."
    });
    return;
  }
  try {
    const result = await crmRepository.createCase({
      customerRef: typeof body.customer_ref === "string" ? body.customer_ref : null,
      customerVerified: body.customer_verified,
      orderId: typeof body.order_id === "string" ? body.order_id : null,
      contactChannel: body.contact_channel,
      category: body.category,
      priority: body.priority as "URGENT" | "HIGH" | "NORMAL" | "LOW",
      openingNote: typeof body.opening_note === "string" ? body.opening_note : undefined
    }, actor, request.header("idempotency-key"));
    response.status(result.status).json(result.body);
  } catch (error) {
    crmError(error, response);
  }
});

app.get("/api/v1/cases", requireAdmin, requireAnyPermission("support:view", "support:reply"), async (request, response) => {
  if (!crmRepository) {
    crmUnavailable(response);
    return;
  }
  const limit = Math.min(Math.max(Number(request.query.limit ?? 50), 1), 200);
  const actor = crmActorForRequest(request);
  const canViewAll = actor?.role === "SUPPORT_LEAD"
    || actor?.role === "SUPPORT_AGENT"
    || actor?.role === "ADMIN";
  try {
    const result = await crmRepository.listCases({
      status: typeof request.query.status === "string" ? request.query.status : undefined,
      owner: canViewAll
        ? (typeof request.query.owner === "string" ? request.query.owner : undefined)
        : actor?.userId,
      category: typeof request.query.category === "string" ? request.query.category : undefined,
      priority: typeof request.query.priority === "string" ? request.query.priority : undefined,
      customerRef: typeof request.query.customer_ref === "string" ? request.query.customer_ref : undefined,
      q: typeof request.query.q === "string" ? request.query.q : undefined,
      limit,
      cursor: typeof request.query.cursor === "string" ? request.query.cursor : undefined
    });
    response.json({ cases: result.cases, next_cursor: result.nextCursor });
  } catch (error) {
    crmError(error, response);
  }
});

app.get("/api/v1/cases/:caseId", requireAdmin, requireAnyPermission("support:view", "support:reply"), async (request, response) => {
  if (!crmRepository) {
    crmUnavailable(response);
    return;
  }
  try {
    const actor = crmActorForRequest(request);
    const canViewAll = actor?.role === "SUPPORT_LEAD" || actor?.role === "ADMIN";
    const result = await crmRepository.getCase(
      String(request.params.caseId),
      actor?.userId,
      canViewAll
    );
    if (!result) {
      response.status(404).json({ type: "https://shopsmart.invalid/problems/not-found", title: "Not found", status: 404, detail: "Case not found." });
      return;
    }
    response.json(result);
  } catch (error) {
    crmError(error, response);
  }
});

app.post("/api/v1/cases/:caseId/assignments", requireAdmin, requirePermission("support:reply"), async (request, response) => {
  if (!crmRepository) {
    crmUnavailable(response);
    return;
  }
  const actor = crmActorForRequest(request);
  const body = request.body as { user_id?: unknown; reason?: unknown };
  if (!actor || typeof body.user_id !== "string" || typeof body.reason !== "string") {
    response.status(400).json({ type: "https://shopsmart.invalid/problems/validation", title: "Validation", status: 400, detail: "user_id and reason are required." });
    return;
  }
  try {
    const result = await crmRepository.assignCase(String(request.params.caseId), body.user_id, body.reason, actor, request.header("idempotency-key"));
    const conversation = inventoryStore.getSupportConversationByCrmCaseId(String(request.params.caseId));
    if (conversation) {
      inventoryStore.updateSupportConversation(conversation.conversation_id, { assigned_admin_id: body.user_id });
    }
    response.status(result.status).json(result.body);
  } catch (error) {
    crmError(error, response);
  }
});

app.post("/api/v1/cases/:caseId/transitions", requireAdmin, requirePermission("support:reply"), async (request, response) => {
  if (!crmRepository) {
    crmUnavailable(response);
    return;
  }
  const actor = crmActorForRequest(request);
  const body = request.body as { to_status?: unknown; note?: unknown };
  const statuses = ["OPEN", "PENDING_CUSTOMER", "ESCALATED", "RESOLVED", "CLOSED"];
  if (!actor || typeof body.to_status !== "string" || !statuses.includes(body.to_status)) {
    response.status(400).json({ type: "https://shopsmart.invalid/problems/validation", title: "Validation", status: 400, detail: "to_status contains an invalid value." });
    return;
  }
  try {
    const result = await crmRepository.transitionCase(
      String(request.params.caseId),
      body.to_status,
      actor,
      typeof body.note === "string" ? body.note : undefined,
      request.header("idempotency-key")
    );
    syncCrmStatusToSupport(String(request.params.caseId), body.to_status);
    response.status(result.status).json(result.body);
  } catch (error) {
    crmError(error, response);
  }
});

app.post("/api/v1/cases/:caseId/resolution", requireAdmin, requirePermission("support:reply"), async (request, response) => {
  if (!crmRepository) {
    crmUnavailable(response);
    return;
  }
  const actor = crmActorForRequest(request);
  const body = request.body as {
    root_cause?: unknown;
    method?: unknown;
    outcome?: unknown;
    preventable?: unknown;
    improvement_code?: unknown;
  };
  const rootCauses = ["PRODUCT", "STOCK", "PRICING", "DELIVERY", "PAYMENT", "SYSTEM", "STAFF_PROCESS", "SUPPLIER", "CUSTOMER_MISUNDERSTANDING", "OTHER"];
  const methods = ["REPLACEMENT", "REFUND", "REDELIVERY", "ACCOUNT_OR_DATA_CORRECTION", "INFORMATION_GIVEN", "TECHNICAL_FIX", "ESCALATION_TO_SUPPLIER", "GOODWILL_CREDIT", "OTHER"];
  const outcomes = ["SOLVED", "PARTLY_SOLVED", "NOT_SOLVED"];
  if (!actor
    || typeof body.root_cause !== "string" || !rootCauses.includes(body.root_cause)
    || typeof body.method !== "string" || !methods.includes(body.method)
    || typeof body.outcome !== "string" || !outcomes.includes(body.outcome)
    || typeof body.preventable !== "string" || !["YES", "NO", "UNSURE"].includes(body.preventable)) {
    response.status(400).json({ type: "https://shopsmart.invalid/problems/validation", title: "Validation", status: 400, detail: "Complete root_cause, method, outcome and preventable values are required." });
    return;
  }
  try {
    const result = await crmRepository.resolveCase(String(request.params.caseId), {
      rootCause: body.root_cause,
      method: body.method,
      outcome: body.outcome,
      preventable: body.preventable as "YES" | "NO" | "UNSURE",
      improvementCode: typeof body.improvement_code === "string" ? body.improvement_code : null
    }, actor, request.header("idempotency-key"));
    syncCrmStatusToSupport(String(request.params.caseId), "RESOLVED");
    response.status(result.status).json(result.body);
  } catch (error) {
    crmError(error, response);
  }
});

app.post("/api/v1/cases/:caseId/interactions", requireAdmin, requirePermission("support:reply"), async (request, response) => {
  if (!crmRepository) {
    crmUnavailable(response);
    return;
  }
  const actor = crmActorForRequest(request);
  const body = request.body as { interaction_type?: unknown; direction?: unknown; contact_channel?: unknown; body?: unknown };
  if (!actor
    || typeof body.interaction_type !== "string" || !["MESSAGE", "CALL", "NOTE"].includes(body.interaction_type)
    || typeof body.direction !== "string" || !["INBOUND", "OUTBOUND", "INTERNAL"].includes(body.direction)) {
    response.status(400).json({ type: "https://shopsmart.invalid/problems/validation", title: "Validation", status: 400, detail: "interaction_type and direction contain invalid values." });
    return;
  }
  try {
    const result = await crmRepository.addInteraction(String(request.params.caseId), {
      type: body.interaction_type,
      direction: body.direction,
      contactChannel: typeof body.contact_channel === "string" ? body.contact_channel : undefined,
      body: typeof body.body === "string" ? body.body : undefined
    }, actor);
    if (body.interaction_type === "MESSAGE" && body.direction === "OUTBOUND" && typeof body.body === "string" && body.body.trim()) {
      const conversation = inventoryStore.getSupportConversationByCrmCaseId(String(request.params.caseId));
      if (conversation) {
        inventoryStore.addSupportMessage({
          message_id: randomUUID(),
          conversation_id: conversation.conversation_id,
          sender_type: "admin",
          sender_id: actor.userId ?? null,
          sender_name: actor.name,
          body: body.body.trim(),
          created_at: new Date().toISOString()
        });
      }
    }
    response.status(201).json(result);
  } catch (error) {
    crmError(error, response);
  }
});

app.post("/api/v1/cases/:caseId/survey", async (request, response) => {
  if (!crmRepository) {
    crmUnavailable(response);
    return;
  }
  const body = request.body as { rating?: unknown; effort_rating?: unknown; nps_rating?: unknown };
  if (typeof body.rating !== "number" || body.rating < 1 || body.rating > 5
    || (body.effort_rating !== undefined && (typeof body.effort_rating !== "number" || body.effort_rating < 1 || body.effort_rating > 5))
    || (body.nps_rating !== undefined && (typeof body.nps_rating !== "number" || body.nps_rating < 0 || body.nps_rating > 10))) {
    response.status(400).json({ type: "https://shopsmart.invalid/problems/validation", title: "Validation", status: 400, detail: "Survey ratings are outside their allowed ranges." });
    return;
  }
  try {
    const result = await crmRepository.addSurvey(
      String(request.params.caseId),
      body.rating,
      typeof body.effort_rating === "number" ? body.effort_rating : undefined,
      typeof body.nps_rating === "number" ? body.nps_rating : undefined
    );
    response.status(201).json(result);
  } catch (error) {
    crmError(error, response);
  }
});

app.get("/api/v1/cases/:caseId/timeline", requireAdmin, requireAnyPermission("support:view", "support:reply"), async (request, response) => {
  if (!crmRepository) {
    crmUnavailable(response);
    return;
  }
  try {
    const actor = crmActorForRequest(request);
    const canViewAll = actor?.role === "SUPPORT_LEAD" || actor?.role === "ADMIN";
    const timeline = await crmRepository.getTimeline(
      String(request.params.caseId),
      actor?.userId,
      canViewAll
    );
    if (!timeline) {
      response.status(404).json({ type: "https://shopsmart.invalid/problems/not-found", title: "Not found", status: 404, detail: "Case not found." });
      return;
    }
    response.json(timeline);
  } catch (error) {
    crmError(error, response);
  }
});

app.get("/api/v1/users", requireAdmin, requirePermission("support:reply"), async (_request, response) => {
  if (!crmRepository) {
    crmUnavailable(response);
    return;
  }
  try {
    response.json(await crmRepository.listUsers());
  } catch (error) {
    crmError(error, response);
  }
});

app.post("/api/v1/privacy/requests", requireAdmin, requireAnyPermission("support:view", "support:reply"), async (request, response) => {
  if (!crmRepository) {
    crmUnavailable(response);
    return;
  }
  const body = request.body as {
    customer_ref?: unknown;
    subject_email?: unknown;
    type?: unknown;
    identity_verified?: unknown;
  };
  const types = ["ACCESS", "CORRECTION", "DELETION"];
  if (typeof body.customer_ref !== "string"
    || typeof body.type !== "string"
    || !types.includes(body.type)
    || typeof body.identity_verified !== "boolean") {
    response.status(400).json({ type: "https://shopsmart.invalid/problems/validation", title: "Validation", status: 400, detail: "customer_ref, type and identity_verified are required." });
    return;
  }
  try {
    response.status(201).json(await crmRepository.openPrivacyRequest({
      customerRef: body.customer_ref,
      subjectEmail: typeof body.subject_email === "string" ? body.subject_email : undefined,
      requestType: body.type as "ACCESS" | "CORRECTION" | "DELETION",
      identityVerified: body.identity_verified
    }));
  } catch (error) {
    crmError(error, response);
  }
});

app.get("/api/v1/privacy/requests", requireAdmin, requireAnyPermission("support:view", "support:reply"), async (request, response) => {
  if (!crmRepository) {
    crmUnavailable(response);
    return;
  }
  try {
    response.json(await crmRepository.listPrivacyRequests(
      typeof request.query.status === "string" ? request.query.status : undefined
    ));
  } catch (error) {
    crmError(error, response);
  }
});

app.post("/api/v1/privacy/requests/:requestId/complete", requireAdmin, requirePermission("support:reply"), async (request, response) => {
  if (!crmRepository) {
    crmUnavailable(response);
    return;
  }
  const actor = crmActorForRequest(request);
  if (!actor) {
    response.status(401).json({ error: "Admin session is invalid" });
    return;
  }
  const body = request.body as { export_url?: unknown; sha256?: unknown };
  try {
    response.json(await crmRepository.completePrivacyRequest(String(request.params.requestId), {
      exportUrl: typeof body.export_url === "string" ? body.export_url : undefined,
      sha256: typeof body.sha256 === "string" ? body.sha256 : undefined,
      completedBy: actor
    }));
  } catch (error) {
    crmError(error, response);
  }
});

app.post("/api/v1/privacy/requests/:requestId/verify", requireAdmin, requirePermission("support:reply"), async (request, response) => {
  if (!crmRepository) {
    crmUnavailable(response);
    return;
  }
  const actor = crmActorForRequest(request);
  const body = request.body as { evidence?: unknown };
  if (!actor || typeof body.evidence !== "string") {
    response.status(400).json({ type: "https://shopsmart.invalid/problems/validation", title: "Validation", status: 400, detail: "Verification evidence is required." });
    return;
  }
  try {
    response.json(await crmRepository.verifyPrivacyIdentity(
      String(request.params.requestId),
      body.evidence,
      actor
    ));
  } catch (error) {
    crmError(error, response);
  }
});

app.post("/api/v1/privacy/requests/:requestId/deletion/approve", requireAdmin, requirePermission("support:reply"), async (request, response) => {
  if (!crmRepository) {
    crmUnavailable(response);
    return;
  }
  const actor = crmActorForRequest(request);
  const body = request.body as { evidence?: unknown };
  if (!actor || typeof body.evidence !== "string") {
    response.status(400).json({ type: "https://shopsmart.invalid/problems/validation", title: "Validation", status: 400, detail: "Deletion approval evidence is required." });
    return;
  }
  try {
    response.json(await crmRepository.approveDeletion(
      String(request.params.requestId),
      body.evidence,
      actor
    ));
  } catch (error) {
    crmError(error, response);
  }
});

app.post("/api/v1/privacy/requests/:requestId/deletion/execute", requireAdmin, requirePermission("support:reply"), async (request, response) => {
  if (!crmRepository) {
    crmUnavailable(response);
    return;
  }
  const actor = crmActorForRequest(request);
  const body = request.body as { evidence?: unknown };
  if (!actor || typeof body.evidence !== "string") {
    response.status(400).json({ type: "https://shopsmart.invalid/problems/validation", title: "Validation", status: 400, detail: "Deletion execution evidence is required." });
    return;
  }
  try {
    response.json(await crmRepository.executeDeletion(
      String(request.params.requestId),
      body.evidence,
      actor
    ));
  } catch (error) {
    crmError(error, response);
  }
});

app.put("/api/v1/customers/:customerRef/consent", requireAdmin, requirePermission("support:reply"), async (request, response) => {
  if (!crmRepository) {
    crmUnavailable(response);
    return;
  }
  const actor = crmActorForRequest(request);
  const body = request.body as { purpose?: unknown; value?: unknown; consent_text_version?: unknown };
  if (!actor
    || typeof body.purpose !== "string"
    || typeof body.value !== "boolean"
    || typeof body.consent_text_version !== "string") {
    response.status(400).json({ type: "https://shopsmart.invalid/problems/validation", title: "Validation", status: 400, detail: "purpose, value and consent_text_version are required." });
    return;
  }
  try {
    response.json(await crmRepository.setConsent(
      String(request.params.customerRef),
      body.purpose,
      body.value,
      body.consent_text_version,
      actor
    ));
  } catch (error) {
    crmError(error, response);
  }
});

app.post("/api/v1/customers/:customerRef/unsubscribe", async (request, response) => {
  if (!crmRepository) {
    crmUnavailable(response);
    return;
  }
  const body = request.body as { campaign_id?: unknown };
  try {
    await crmRepository.unsubscribe(
      String(request.params.customerRef),
      typeof body.campaign_id === "string" ? body.campaign_id : null
    );
    response.status(200).json({ unsubscribed: true });
  } catch (error) {
    crmError(error, response);
  }
});

app.post("/api/v1/privacy/retention/:runType", requireAdmin, requirePermission("support:reply"), async (request, response) => {
  if (!crmRepository) {
    crmUnavailable(response);
    return;
  }
  const actor = crmActorForRequest(request);
  const runType = String(request.params.runType).toUpperCase();
  if (!actor || !["NOTES", "COMPLAINTS", "ACCESS_LOGS", "EXPORTS"].includes(runType)) {
    response.status(400).json({ type: "https://shopsmart.invalid/problems/validation", title: "Validation", status: 400, detail: "Invalid retention run type." });
    return;
  }
  try {
    response.status(201).json(await crmRepository.runRetention(
      runType as "NOTES" | "COMPLAINTS" | "ACCESS_LOGS" | "EXPORTS",
      actor
    ));
  } catch (error) {
    crmError(error, response);
  }
});

app.get("/api/v1/crm/weaknesses", requireAdmin, requireAnyPermission("support:view", "support:reply", "dashboard:view"), async (_request, response) => {
  if (!crmRepository) {
    crmUnavailable(response);
    return;
  }
  try {
    response.json(await crmRepository.getWeaknessDashboard());
  } catch (error) {
    crmError(error, response);
  }
});

app.get("/api/v1/crm/dq", requireAdmin, requireAnyPermission("support:view", "support:reply", "data_quality:view"), async (_request, response) => {
  if (!crmRepository) {
    crmUnavailable(response);
    return;
  }
  try {
    response.json(await crmRepository.getDataQualityStatus());
  } catch (error) {
    crmError(error, response);
  }
});

if (crmRepository) {
  const processCrmEscalations = () => {
    void crmRepository.processSlaEscalations().catch(() => undefined);
  };
  processCrmEscalations();
  setInterval(processCrmEscalations, 60_000).unref();
}

const workspaceRoot = [
  resolve(process.cwd()),
  resolve(process.cwd(), "../.."),
  resolve(dirname(fileURLToPath(import.meta.url)), "../../..")
].find((candidate) => existsSync(resolve(candidate, "apps/storefront/public")));
const productImageDirectory = process.env.SHOPSMART_PRODUCT_IMAGE_DIR
  ? resolve(process.env.SHOPSMART_PRODUCT_IMAGE_DIR)
  : resolve(workspaceRoot ?? process.cwd(), "apps/storefront/public/uploads");
app.use("/api/product-images", express.static(productImageDirectory, { index: false, maxAge: "1d" }));

function payFastSettings() {
  const merchantId = process.env.PAYFAST_MERCHANT_ID?.trim();
  const merchantKey = process.env.PAYFAST_MERCHANT_KEY?.trim();
  const passphrase = process.env.PAYFAST_PASSPHRASE;
  const credentialsPresent = Boolean(merchantId && merchantKey && passphrase);
  const enabled = process.env.PAYFAST_ENABLED === "true" && credentialsPresent;
  const mode = process.env.PAYFAST_MODE === "live" ? "live" : "sandbox";
  return {
    enabled,
    mode,
    merchantId,
    merchantKey,
    passphrase,
    gatewayUrl: mode === "live" ? "https://www.payfast.co.za/eng/process" : "https://sandbox.payfast.co.za/eng/process"
  };
}

async function validatePayFastNotification(fields: PayFastFields) {
  if (process.env.NODE_ENV === "test" && process.env.PAYFAST_TEST_SKIP_REMOTE_VALIDATION === "true") return true;
  const mode = process.env.PAYFAST_MODE === "live" ? "live" : "sandbox";
  const validationUrl = mode === "live"
    ? "https://www.payfast.co.za/eng/query/validate"
    : "https://sandbox.payfast.co.za/eng/query/validate";
  const body = new URLSearchParams(fields).toString();
  try {
    const result = await fetch(validationUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(10000)
    });
    return result.ok && (await result.text()).trim() === "VALID";
  } catch {
    return false;
  }
}

const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

function calculateOrder(
  requestedLines: Array<{ sku: string; quantity: number }>,
  deliveryMethod: DeliveryMethod
) {
  const lines = requestedLines.map((line) => {
    const product = products.find((item) => item.sku === line.sku);
    if (!product || product.status !== "Active") {
      throw new Error(`Unknown or unavailable SKU: ${line.sku}`);
    }
    if (!Number.isInteger(line.quantity) || line.quantity < 1) {
      throw new Error(`Invalid quantity for ${line.sku}`);
    }
    return { sku: line.sku, quantity: line.quantity, unit_price: product.price };
  });

  const subtotal = roundMoney(lines.reduce((sum, line) => sum + line.unit_price * line.quantity, 0));
  const deliveryFee = deliveryMethod === "collect" || subtotal >= 500 || lines.length === 0
    ? 0
    : 59.99;
  const total = roundMoney(subtotal + deliveryFee);
  const vatIncluded = roundMoney(total * 15 / 115);
  return { lines, subtotal, delivery_fee: deliveryFee, total, vat_included: vatIncluded };
}

function createOrderId() {
  const date = new Date();
  const yy = String(date.getFullYear()).slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const random = String(Math.floor(Math.random() * 100000)).padStart(5, "0");
  return `SS${yy}${mm}${dd}-${random}`;
}

function publicOrder(order: StoredOrder) {
  const { payment_status_token_hash: _privatePaymentTokenHash, ...visibleOrder } = order;
  return visibleOrder;
}

type CustomerEmailKind = "confirmed" | "updated" | "delayed" | "ready_for_collection" | "delivery_due" | "collected" | "delivered" | "cancelled";
type CustomerEmailResult = { status: "sent" | "not_configured" | "failed"; messageId?: string };
type CustomerVerificationResult = CustomerEmailResult | { status: "preview"; previewUrl: string };

async function sendCustomerVerificationEmail(email: string, name: string, token: string): Promise<CustomerVerificationResult> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.SHOPSMART_EMAIL_FROM;
  const storefrontUrl = process.env.SHOPSMART_STOREFRONT_URL ?? "http://localhost:5183";
  const link = new URL("/api/customer/verify-email", storefrontUrl);
  link.searchParams.set("email", email);
  link.searchParams.set("token", token);
  if (!apiKey || !from) {
    return process.env.NODE_ENV === "production"
      ? { status: "not_configured" }
      : { status: "preview", previewUrl: link.toString() };
  }
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": `shopsmart/customer-verification/${createHash("sha256").update(`${email}/${token}`).digest("hex")}` },
      body: JSON.stringify({
        from,
        to: [email],
        subject: "Verify your ShopSmart customer account",
        text: `Hello ${name},\n\nVerify your email address to activate your ShopSmart account: ${link.toString()}\n\nThis link expires in 30 minutes.`,
        html: `<main style="font-family:Arial,sans-serif;color:#173b2d;max-width:600px;margin:auto"><h1 style="color:#12372a">ShopSmart</h1><p>Hello ${escapeHtml(name)},</p><p>Verify your email address to activate your customer account.</p><p><a href="${escapeHtml(link.toString())}" style="display:inline-block;padding:12px 18px;background:#12372a;color:#fff;text-decoration:none;border-radius:5px">Verify email address</a></p><p>This link expires in 30 minutes. If you did not create this account, you can ignore this message.</p></main>`
      }),
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) return process.env.NODE_ENV === "production"
      ? { status: "failed" }
      : { status: "preview", previewUrl: link.toString() };
    const result = await response.json() as { id?: string };
    return { status: "sent", messageId: result.id };
  } catch (error) {
    console.error("Customer verification email failed:", error);
    return process.env.NODE_ENV === "production"
      ? { status: "failed" }
      : { status: "preview", previewUrl: link.toString() };
  }
}

async function sendCustomerPasswordResetEmail(email: string, name: string, token: string): Promise<CustomerVerificationResult> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.SHOPSMART_EMAIL_FROM;
  const storefrontUrl = process.env.SHOPSMART_STOREFRONT_URL ?? "http://localhost:5183";
  const link = new URL("/?mode=reset-password", storefrontUrl);
  link.searchParams.set("email", email);
  link.searchParams.set("token", token);
  if (!apiKey || !from) {
    return process.env.NODE_ENV === "production"
      ? { status: "not_configured" }
      : { status: "preview", previewUrl: link.toString() };
  }
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": `shopsmart/customer-reset/${createHash("sha256").update(`${email}/${token}`).digest("hex")}` },
      body: JSON.stringify({
        from,
        to: [email],
        subject: "Reset your ShopSmart password",
        text: `Hello ${name},\n\nReset your ShopSmart account password: ${link.toString()}\n\nThis link expires in 30 minutes. If you did not request this, you can ignore this message.`,
        html: `<main style="font-family:Arial,sans-serif;color:#173b2d;max-width:600px;margin:auto"><h1 style="color:#12372a">ShopSmart</h1><p>Hello ${escapeHtml(name)},</p><p>Reset your ShopSmart account password.</p><p><a href="${escapeHtml(link.toString())}" style="display:inline-block;padding:12px 18px;background:#12372a;color:#fff;text-decoration:none;border-radius:5px">Reset password</a></p><p>This link expires in 30 minutes. If you did not request this, you can ignore this message.</p></main>`
      }),
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) return process.env.NODE_ENV === "production"
      ? { status: "failed" }
      : { status: "preview", previewUrl: link.toString() };
    const result = await response.json() as { id?: string };
    return { status: "sent", messageId: result.id };
  } catch (error) {
    console.error("Customer password reset email failed:", error);
    return process.env.NODE_ENV === "production"
      ? { status: "failed" }
      : { status: "preview", previewUrl: link.toString() };
  }
}

function escapeHtml(value: string) {
  const entities: Record<string, string> = {
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"
  };
  return value.replace(/[&<>\"']/g, (character) => entities[character]);
}

function deliveryDateLabel(value: string) {
  return new Date(`${value}T12:00:00`).toLocaleDateString("en-ZA", {
    day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Johannesburg"
  });
}

async function sendOrderEmail(order: StoredOrder, kind: CustomerEmailKind, eventKey: string): Promise<CustomerEmailResult> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.SHOPSMART_EMAIL_FROM;
  if (!apiKey || !from) return { status: "not_configured" };
  if (!order.customer_email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(order.customer_email)) {
    return { status: "failed" };
  }

  const date = order.delivery_due_date ? deliveryDateLabel(order.delivery_due_date) : "";
  const messages: Record<CustomerEmailKind, { subject: string; text: string }> = {
    confirmed: { subject: `ShopSmart order ${order.order_id} confirmed`, text: `We have received your order. Total: R${order.total.toFixed(2)}. We will keep you updated as it is prepared.` },
    updated: { subject: `ShopSmart order ${order.order_id} updated`, text: `Your order details have been updated. The revised total is R${order.total.toFixed(2)}.` },
    delayed: { subject: `An update about ShopSmart order ${order.order_id}`, text: `We are sorry, but your order has been delayed. ${date ? `The current delivery date is ${date}. ` : "We will share an updated delivery date as soon as it is available. "}Thank you for your patience.` },
    ready_for_collection: { subject: `ShopSmart order ${order.order_id} is ready for collection`, text: "Your order is ready. Please visit the selected ShopSmart collection point to collect it." },
    delivery_due: { subject: `ShopSmart order ${order.order_id} delivery date`, text: `Your order is due for delivery on ${date}.` },
    collected: { subject: `ShopSmart order ${order.order_id} collected`, text: `Your order has been collected by ${order.collected_by}.` },
    delivered: { subject: `ShopSmart order ${order.order_id} delivered`, text: "Your order has been marked as delivered. Thank you for shopping with ShopSmart." },
    cancelled: { subject: `ShopSmart order ${order.order_id} cancelled`, text: `Your order has been cancelled. Any reserved items have been returned to available stock.${order.payment_status === "refund_required" ? " Your payment is flagged for refund review; ShopSmart will follow up with the next steps." : ""}` }
  };
  const message = messages[kind];
  const html = `<main style="font-family:Arial,sans-serif;color:#173b2d;max-width:600px;margin:auto"><h1 style="color:#12372a">ShopSmart</h1><p>Hello ${escapeHtml(order.customer_name)},</p><p>${escapeHtml(message.text)}</p><p style="color:#66746d">Order reference: <strong>${escapeHtml(order.order_id)}</strong></p><p>Thank you for shopping with ShopSmart.</p></main>`;
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `shopsmart/${order.order_id}/${eventKey}`
      },
      body: JSON.stringify({ from, to: [order.customer_email], subject: message.subject, html, text: `Hello ${order.customer_name},\n\n${message.text}\n\nOrder reference: ${order.order_id}\n\nThank you for shopping with ShopSmart.` }),
      signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) {
      console.error(`Customer email failed for ${order.order_id}: provider returned ${response.status}`);
      return { status: "failed" };
    }
    const result = await response.json() as { id?: string };
    return { status: "sent", messageId: result.id };
  } catch (error) {
    console.error(`Customer email failed for ${order.order_id}:`, error);
    return { status: "failed" };
  }
}

async function sendSupportEmail(subject: string, text: string, eventKey: string): Promise<CustomerEmailResult> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.SHOPSMART_EMAIL_FROM;
  const to = process.env.SHOPSMART_SUPPORT_EMAIL;
  if (!apiKey || !from || !to) return { status: "not_configured" };
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `shopsmart/support/${eventKey}`
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject,
        text,
        html: `<main style="font-family:Arial,sans-serif;color:#173b2d;max-width:600px;margin:auto"><h1 style="color:#12372a">ShopSmart support</h1><pre style="font:inherit;white-space:pre-wrap">${escapeHtml(text)}</pre></main>`
      }),
      signal: AbortSignal.timeout(10000)
    });
    return response.ok ? { status: "sent" } : { status: "failed" };
  } catch {
    return { status: "failed" };
  }
}

function publicSupportConversation(conversation: SupportConversationRecord) {
  const { access_token_hash: _privateAccessTokenHash, ...visibleConversation } = conversation;
  return visibleConversation;
}

const supportRateLimits = new Map<string, { count: number; resetAt: number }>();
function limitSupportMessages(request: Request, response: Response, next: NextFunction) {
  const ip = request.ip || request.socket.remoteAddress || "unknown";
  const now = Date.now();
  const current = supportRateLimits.get(ip);
  if (current && current.resetAt > now && current.count >= 8) {
    response.status(429).json({ error: "Too many chat requests. Please wait a few minutes and try again." });
    return;
  }
  supportRateLimits.set(ip, !current || current.resetAt <= now
    ? { count: 1, resetAt: now + 5 * 60_000 }
    : { ...current, count: current.count + 1 });
  next();
}

function supportConversationForCustomer(request: Request, conversationId: string) {
  const accessToken = request.header("x-support-token") ?? "";
  if (!/^[a-f\d]{64}$/i.test(accessToken)) return undefined;
  return inventoryStore.getSupportConversationByAccessHash(
    conversationId,
    createHash("sha256").update(accessToken).digest("hex")
  );
}

app.get("/api/health", (_request, response) => {
  response.json({ status: "ok", service: "shopsmart-api" });
});

app.post("/api/support/conversations", limitSupportMessages, async (request, response) => {
  const body = request.body as { name?: unknown; email?: unknown; message?: unknown };
  const signedInCustomer = getCustomerFromRequest(request);
  const name = signedInCustomer?.name ?? (typeof body.name === "string" ? body.name.trim() : "");
  const email = signedInCustomer?.email ?? (typeof body.email === "string" ? body.email.trim().toLowerCase() : "");
  const messageBody = typeof body.message === "string" ? body.message.trim() : "";
  if (name.length < 2 || name.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    response.status(400).json({ error: "Enter your name and a valid email address so our team can reply." });
    return;
  }
  if (!messageBody || messageBody.length > 2000) {
    response.status(400).json({ error: "Write a message of up to 2,000 characters." });
    return;
  }
  const accessToken = randomBytes(32).toString("hex");
  const now = new Date().toISOString();
  const conversation: SupportConversationRecord = {
    conversation_id: randomUUID(),
    customer_id: signedInCustomer?.customer_id ?? null,
    customer_name: name,
    customer_email: email,
    access_token_hash: createHash("sha256").update(accessToken).digest("hex"),
    crm_case_id: null,
    status: "open",
    lifecycle_status: "New",
    category: "general",
    priority: "Normal",
    assigned_admin_id: null,
    due_at: null,
    resolved_at: null,
    created_at: now,
    updated_at: now
  };
  inventoryStore.createSupportConversation(conversation);
  const message: SupportMessageRecord = {
    message_id: randomUUID(),
    conversation_id: conversation.conversation_id,
    sender_type: "customer",
    sender_id: signedInCustomer?.customer_id ?? null,
    sender_name: name,
    body: messageBody,
    created_at: now
  };
  inventoryStore.addSupportMessage(message);
  void syncSupportConversationToCrm(conversation, message)
    .catch((error) => console.error("CRM chat sync failed:", error));
  const notification = await sendSupportEmail(
    `New ShopSmart support chat from ${name}`,
    `A customer started a support conversation.\n\nName: ${name}\nEmail: ${email}\nConversation: ${conversation.conversation_id}\n\n${messageBody}`,
    `${conversation.conversation_id}/${message.message_id}`
  );
  void aiAgent.processMessage(conversation.conversation_id, messageBody, name)
    .then((aiMessage) => {
      if (aiMessage) console.log(`AI responded to conversation ${conversation.conversation_id}`);
    })
    .catch((err) => console.error("AI agent error:", err));
  response.status(201).json({
    conversation: publicSupportConversation(conversation),
    messages: [message],
    access_token: accessToken,
    staff_notification: notification.status
  });
});

app.get("/api/support/conversations", (request, response) => {
  const accessToken = request.header("x-support-token") ?? "";
  if (!/^[a-f\d]{64}$/i.test(accessToken)) {
    response.status(401).json({ error: "Start a chat to access your conversations." });
    return;
  }
  const tokenHash = createHash("sha256").update(accessToken).digest("hex");
  response.json(inventoryStore.listSupportConversationsByAccessHash(tokenHash).map(publicSupportConversation));
});

app.get("/api/support/conversations/:conversationId", (request, response) => {
  const conversation = supportConversationForCustomer(request, String(request.params.conversationId));
  if (!conversation) {
    response.status(404).json({ error: "Conversation not found" });
    return;
  }
  response.json({ conversation: publicSupportConversation(conversation), messages: inventoryStore.listSupportMessages(conversation.conversation_id) });
});

app.post("/api/support/conversations/:conversationId/messages", limitSupportMessages, async (request, response) => {
  const conversation = supportConversationForCustomer(request, String(request.params.conversationId));
  if (!conversation) {
    response.status(404).json({ error: "Conversation not found" });
    return;
  }
  const body = request.body as { message?: unknown };
  const messageBody = typeof body.message === "string" ? body.message.trim() : "";
  if (!messageBody || messageBody.length > 2000) {
    response.status(400).json({ error: "Write a message of up to 2,000 characters." });
    return;
  }
  const message: SupportMessageRecord = {
    message_id: randomUUID(),
    conversation_id: conversation.conversation_id,
    sender_type: "customer",
    sender_id: conversation.customer_id,
    sender_name: conversation.customer_name,
    body: messageBody,
    created_at: new Date().toISOString()
  };
  inventoryStore.addSupportMessage(message);
  const notification = await sendSupportEmail(
    `New reply in ShopSmart support chat (${conversation.conversation_id})`,
    `A customer replied to a support conversation.\n\nName: ${conversation.customer_name}\nEmail: ${conversation.customer_email}\nConversation: ${conversation.conversation_id}\n\n${messageBody}`,
    `${conversation.conversation_id}/${message.message_id}`
  );
  void syncSupportConversationToCrm(conversation, message)
    .catch((error) => console.error("CRM chat sync failed:", error));

  // Trigger AI response (fire-and-forget)
  void aiAgent.processMessage(conversation.conversation_id, messageBody, conversation.customer_name)
    .then((aiMessage) => {
      if (aiMessage) {
        console.log(`AI responded to conversation ${conversation.conversation_id}`);
      }
    })
    .catch((err) => console.error("AI agent error:", err));

  response.status(201).json({ message, staff_notification: notification.status });
});

app.get("/api/admin/support/conversations", requireAdmin, requireAnyPermission("support:view", "support:reply"), (request, response) => {
  const requestedStatus = request.query.status;
  const status = requestedStatus === "resolved" || requestedStatus === "all" ? requestedStatus : "open";
  response.json(inventoryStore.listSupportConversations(status).map((conversation) => {
    const { access_token_hash: _privateAccessTokenHash, ...visibleConversation } = conversation;
    return visibleConversation;
  }));
});

app.get("/api/admin/support/conversations/:conversationId", requireAdmin, requireAnyPermission("support:view", "support:reply"), (request, response) => {
  const conversation = inventoryStore.getSupportConversation(String(request.params.conversationId));
  if (!conversation) {
    response.status(404).json({ error: "Conversation not found" });
    return;
  }
  response.json({ conversation: publicSupportConversation(conversation), messages: inventoryStore.listSupportMessages(conversation.conversation_id) });
});

app.post("/api/admin/support/conversations/:conversationId/messages", requireAdmin, requirePermission("support:reply"), async (request, response) => {
  const conversation = inventoryStore.getSupportConversation(String(request.params.conversationId));
  const staff = adminUserForRequest(request);
  if (!conversation || !staff) {
    response.status(404).json({ error: "Conversation not found" });
    return;
  }
  const body = request.body as { message?: unknown };
  const messageBody = typeof body.message === "string" ? body.message.trim() : "";
  if (!messageBody || messageBody.length > 2000) {
    response.status(400).json({ error: "Write a reply of up to 2,000 characters." });
    return;
  }
  const message: SupportMessageRecord = {
    message_id: randomUUID(),
    conversation_id: conversation.conversation_id,
    sender_type: "admin",
    sender_id: staff.user_id,
    sender_name: staff.name,
    body: messageBody,
    created_at: new Date().toISOString()
  };
  inventoryStore.addSupportMessage(message, staff.user_id);
  void syncSupportConversationToCrm(conversation, message, "OUTBOUND")
    .catch((error) => console.error("CRM chat sync failed:", error));
  response.status(201).json({ message, conversation: publicSupportConversation(inventoryStore.getSupportConversation(conversation.conversation_id)!) });
});

app.patch("/api/admin/support/conversations/:conversationId", requireAdmin, requirePermission("support:reply"), async (request, response) => {
  const conversation = inventoryStore.getSupportConversation(String(request.params.conversationId));
  const staff = adminUserForRequest(request);
  if (!conversation || !staff) {
    response.status(404).json({ error: "Conversation not found" });
    return;
  }
  const body = request.body as {
    status?: unknown;
    lifecycle_status?: unknown;
    category?: unknown;
    priority?: unknown;
    assign_to_me?: unknown;
  };
  if (body.status !== undefined && body.status !== "open" && body.status !== "resolved") {
    response.status(400).json({ error: "Status must be open or resolved." });
    return;
  }
  const lifecycleStatuses = ["New", "Open", "Pending customer", "Escalated", "Resolved", "Closed"];
  const categories = ["payment_issue", "privacy_complaint", "return_refund", "general"];
  const priorities = ["Urgent", "High", "Normal", "Low"];
  if (body.lifecycle_status !== undefined && !lifecycleStatuses.includes(String(body.lifecycle_status))) {
    response.status(400).json({ error: "Invalid lifecycle status." });
    return;
  }
  if (body.category !== undefined && !categories.includes(String(body.category))) {
    response.status(400).json({ error: "Invalid category." });
    return;
  }
  if (body.priority !== undefined && !priorities.includes(String(body.priority))) {
    response.status(400).json({ error: "Invalid priority." });
    return;
  }
  const updated = inventoryStore.updateSupportConversation(conversation.conversation_id, {
    ...(body.status === "open" || body.status === "resolved" ? { status: body.status } : {}),
    ...(typeof body.lifecycle_status === "string" ? { lifecycle_status: body.lifecycle_status as "New" | "Open" | "Pending customer" | "Escalated" | "Resolved" | "Closed" } : {}),
    ...(typeof body.category === "string" ? { category: body.category as "payment_issue" | "privacy_complaint" | "return_refund" | "general" } : {}),
    ...(typeof body.priority === "string" ? { priority: body.priority as "Urgent" | "High" | "Normal" | "Low" } : {}),
    ...(body.assign_to_me === true ? { assigned_admin_id: staff.user_id } : {})
  });

  if (crmRepository && updated?.crm_case_id) {
    const actor = crmActorForRequest(request);
    try {
      if (body.category !== undefined) {
        const categoryMap: Record<string, string> = {
          payment_issue: "PAYMENT",
          privacy_complaint: "PRIVACY_COMPLAINT",
          return_refund: "RETURN_REFUND",
          general: "OTHER"
        };
        await crmRepository.updateCaseMetadata(updated.crm_case_id, {
          category: categoryMap[String(body.category)]
        }, actor ?? { email: staff.email, name: staff.name, role: "SUPPORT_AGENT" });
      }
      if (body.priority !== undefined) {
        const priorityMap: Record<string, "URGENT" | "HIGH" | "NORMAL" | "LOW"> = {
          Urgent: "URGENT",
          High: "HIGH",
          Normal: "NORMAL",
          Low: "LOW"
        };
        await crmRepository.updateCaseMetadata(updated.crm_case_id, {
          priority: priorityMap[String(body.priority)]
        }, actor ?? { email: staff.email, name: staff.name, role: "SUPPORT_AGENT" });
      }
      if (body.status === "open" || body.status === "resolved") {
        await crmRepository.transitionCase(
          updated.crm_case_id,
          body.status === "resolved" ? "RESOLVED" : "OPEN",
          actor ?? { email: staff.email, name: staff.name, role: "SUPPORT_AGENT" }
        );
      } else if (typeof body.lifecycle_status === "string") {
        const crmStatusByLifecycle: Record<string, string> = {
          New: "NEW",
          Open: "OPEN",
          "Pending customer": "PENDING_CUSTOMER",
          Escalated: "ESCALATED",
          Resolved: "RESOLVED",
          Closed: "CLOSED"
        };
        await crmRepository.transitionCase(
          updated.crm_case_id,
          crmStatusByLifecycle[body.lifecycle_status],
          actor ?? { email: staff.email, name: staff.name, role: "SUPPORT_AGENT" }
        );
      }
      if (body.assign_to_me === true) {
        await crmRepository.assignCase(
          updated.crm_case_id,
          staff.user_id,
          "Assigned from SQLite support workspace",
          actor ?? { email: staff.email, name: staff.name, role: "SUPPORT_AGENT" }
        );
      }
    } catch (error) {
      console.error("CRM support back-sync failed:", error);
    }
  }
  response.json({ conversation: updated ? publicSupportConversation(updated) : null });
});

app.get("/api/payments/config", (_request, response) => {
  const settings = payFastSettings();
  response.json({ enabled: settings.enabled, mode: settings.mode });
});

app.post("/api/payments/payfast/notify", async (request, response) => {
  const fields = request.body as PayFastFields;
  const settings = payFastSettings();
  const order = orders.find((item) => item.order_id === fields.m_payment_id);
  if (Object.values(fields).some((value) => typeof value !== "string" || value.length > 2048)
    || !settings.enabled || !order || fields.merchant_id !== settings.merchantId
    || !isValidPayFastSignature(fields, settings.passphrase)
    || !Number.isFinite(Number(fields.amount_gross))
    || Math.round(Number(fields.amount_gross) * 100) !== Math.round(order.total * 100)
    || (fields.payment_status === "COMPLETE" && !fields.pf_payment_id)
    || !(await validatePayFastNotification(fields))) {
    response.status(400).send("Invalid notification");
    return;
  }
  if (fields.payment_status === "COMPLETE") {
    if (order.status === "Awaiting payment" && order.payment_status === "pending") {
      const updatedOrder: StoredOrder = {
        ...order,
        status: "Confirmed",
        payment_status: "paid",
        payfast_payment_id: fields.pf_payment_id,
        status_history: [...order.status_history, { status: "Confirmed", changed_at: new Date().toISOString() }]
      };
      inventoryStore.transitionOrder(order, updatedOrder, "payfast:itn");
      Object.assign(order, updatedOrder);
      await sendOrderEmail(order, "confirmed", "payfast-confirmed");
    } else if (order.status === "Cancelled" || order.payment_status === "expired") {
      const updatedOrder: StoredOrder = { ...order, payment_status: "refund_required", payfast_payment_id: fields.pf_payment_id };
      inventoryStore.transitionOrder(order, updatedOrder, "payfast:late-itn");
      Object.assign(order, updatedOrder);
      console.error(`PayFast payment ${fields.pf_payment_id} arrived after order ${order.order_id} was cancelled or expired; refund review required`);
    }
  } else if (["FAILED", "CANCELLED"].includes(fields.payment_status ?? "")
    && order.status === "Awaiting payment" && order.payment_status === "pending") {
    const updatedOrder: StoredOrder = {
      ...order,
      status: "Cancelled",
      payment_status: "failed",
      status_history: [...order.status_history, { status: "Cancelled", changed_at: new Date().toISOString() }]
    };
    inventoryStore.transitionOrder(order, updatedOrder, "payfast:itn");
    Object.assign(order, updatedOrder);
  }
  response.status(200).send("OK");
});

app.get("/api/payments/orders/:orderId", (request, response) => {
  const order = orders.find((item) => item.order_id === request.params.orderId);
  if (!order) {
    response.status(404).json({ error: "Order not found" });
    return;
  }
  const token = typeof request.query.token === "string" ? request.query.token : "";
  const tokenHash = createHash("sha256").update(token).digest("hex");
  if (!order.payment_status_token_hash || !token || !timingSafeEqual(Buffer.from(tokenHash), Buffer.from(order.payment_status_token_hash))) {
    response.status(403).json({ error: "Payment status link is invalid" });
    return;
  }
  response.json({ order_id: order.order_id, status: order.status, payment_status: order.payment_status ?? "not_required" });
});

// Returns products available to the public (excludes hidden products)
// Adds available_quantity from inventory store to each product
function publicProducts(): Array<Product & { available_quantity: number }> {
  const availability = new Map(inventoryStore.listBalances()
    .filter((balance) => balance.location_id === "LOC-JHB-WH")
    .map((balance) => [balance.sku, balance.available]));
  return products.filter((product) => product.status === "Active").map((product) => ({
    ...product,
    available_quantity: availability.get(product.sku) ?? 0
  }));
}

app.get("/api/products", (request, response) => {
  response.set("Cache-Control", "no-store");
  const all = publicProducts();
  const category = typeof request.query.category === "string" ? request.query.category : "";
  const subcategory = typeof request.query.subcategory === "string" ? request.query.subcategory : "";
  const search = typeof request.query.search === "string" ? request.query.search.trim().toLowerCase() : "";
  const minPrice = typeof request.query.min_price === "string" ? Number.parseFloat(request.query.min_price) : NaN;
  const maxPrice = typeof request.query.max_price === "string" ? Number.parseFloat(request.query.max_price) : NaN;
  const filtered = all.filter((product) =>
    (!category || category === "All" || product.category === category)
    && (!subcategory || product.subcategory === subcategory)
    && (!search || product.name.toLowerCase().includes(search) || product.sku.toLowerCase().includes(search) || product.description.toLowerCase().includes(search))
    && (!Number.isFinite(minPrice) || product.price >= minPrice)
    && (!Number.isFinite(maxPrice) || product.price <= maxPrice)
  );
  const page = Math.max(1, Number.parseInt(request.query.page as string, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(request.query.limit as string, 10) || 12));
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const items = filtered.slice((safePage - 1) * limit, safePage * limit);
  const categories = [...new Set(all.map((product) => product.category))].sort();
  const subcategorySource = category && category !== "All"
    ? all.filter((product) => product.category === category)
    : all;
  const subcategories = [...new Set(subcategorySource
    .map((product) => product.subcategory)
    .filter((item): item is string => Boolean(item)))].sort();
  response.json({ items, page: safePage, limit, total, totalPages, categories, subcategories });
});

app.get("/api/products/all", (_request, response) => {
  response.set("Cache-Control", "no-store");
  response.json(publicProducts());
});

app.post("/api/orders", requireCustomer, async (request, response) => {
  const body = request.body as {
    lines?: Array<{ sku: string; quantity: number }>;
    delivery_method?: DeliveryMethod;
    province?: string;
    consent_marketing?: boolean;
    consent_profiling?: boolean;
    full_name?: string;
    email?: string;
    country_code?: string;
    phone?: string;
    address_line1?: string;
    address_line2?: string;
    city?: string;
    postal_code?: string;
  };

  const customer = request.customer!;
  const customerEmail = customer.email;
  const customerId = customer.customer_id;

  if (!Array.isArray(body.lines) || body.lines.length === 0) {
    response.status(400).json({ error: "At least one cart line is required" });
    return;
  }
  if (body.delivery_method !== "standard" && body.delivery_method !== "collect") {
    response.status(400).json({ error: "Invalid delivery method" });
    return;
  }
  if (!body.province) {
    response.status(400).json({ error: "Province is required" });
    return;
  }
  if (!body.phone?.trim()) {
    response.status(400).json({ error: "Phone number is required" });
    return;
  }
  if (!body.country_code?.trim()) {
    response.status(400).json({ error: "Country code is required" });
    return;
  }
  if (body.delivery_method === "standard"
    && (!body.address_line1?.trim() || !body.city?.trim() || !body.postal_code?.trim())) {
    response.status(400).json({ error: "Delivery address is incomplete" });
    return;
  }

  const totals = calculateOrder(body.lines, body.delivery_method);
  const payment = payFastSettings();
  const publicApiUrl = process.env.SHOPSMART_PUBLIC_API_URL?.trim().replace(/\/$/, "");
  if (payment.enabled && (!publicApiUrl || new URL(publicApiUrl).protocol !== "https:")) {
    response.status(503).json({ error: "Online payments need SHOPSMART_PUBLIC_API_URL set to the public HTTPS API address." });
    return;
  }
  if (process.env.PAYFAST_ENABLED === "true" && !payment.enabled) {
    response.status(503).json({ error: "PayFast is enabled but merchant credentials are incomplete." });
    return;
  }
  const paymentStatusToken = payment.enabled ? randomBytes(32).toString("hex") : "";
  const order: StoredOrder = {
    order_id: createOrderId(),
    ...totals,
    currency: "ZAR",
    delivery_method: body.delivery_method,
    province: body.province,
    phone_country_code: body.country_code.trim(),
    phone_number: body.phone.trim(),
    address_line1: body.delivery_method === "standard" ? body.address_line1?.trim() ?? "" : "",
    address_line2: body.delivery_method === "standard" ? body.address_line2?.trim() ?? "" : "",
    city: body.delivery_method === "standard" ? body.city?.trim() ?? "" : "",
    postal_code: body.delivery_method === "standard" ? body.postal_code?.trim() ?? "" : "",
    consent_marketing: body.consent_marketing === true,
    consent_profiling: body.consent_profiling === true,
    customer_id: customerId,
    customer_name: customer.name,
    customer_email: customerEmail,
    status: payment.enabled ? "Awaiting payment" : "Confirmed",
    payment_status: payment.enabled ? "pending" : "not_required",
    ...(payment.enabled ? {
      payment_expires_at: new Date(Date.now() + 20 * 60_000).toISOString(),
      payment_status_token_hash: createHash("sha256").update(paymentStatusToken).digest("hex")
    } : {}),
    status_history: [{ status: payment.enabled ? "Awaiting payment" : "Confirmed", changed_at: new Date().toISOString() }],
    created_at: new Date().toISOString()
  };
  inventoryStore.createOrder(order);
  orders.unshift(order);
  const emailNotification = customerEmail && !payment.enabled
    ? await sendOrderEmail(order, "confirmed", "confirmed")
    : { status: "not_configured" as const };
  if (payment.enabled) {
    const storefrontUrl = process.env.SHOPSMART_STOREFRONT_URL ?? "http://localhost:5183";
    const [firstName, ...lastNames] = order.customer_name.trim().split(/\s+/);
    const checkoutFields: PayFastFields = {
      merchant_id: payment.merchantId!,
      merchant_key: payment.merchantKey!,
      return_url: `${storefrontUrl}/?payment=return&order_id=${encodeURIComponent(order.order_id)}&payment_token=${paymentStatusToken}`,
      cancel_url: `${storefrontUrl}/?payment=cancelled&order_id=${encodeURIComponent(order.order_id)}&payment_token=${paymentStatusToken}`,
      notify_url: `${publicApiUrl}/api/payments/payfast/notify`,
      name_first: firstName ?? "ShopSmart",
      name_last: lastNames.join(" ") || "Customer",
      email_address: order.customer_email,
      m_payment_id: order.order_id,
      amount: order.total.toFixed(2),
      item_name: `ShopSmart order ${order.order_id}`
    };
    response.status(201).json({
      order_id: order.order_id,
      status: order.status,
      payment_status: order.payment_status,
      checkout: {
        action: payment.gatewayUrl,
        fields: { ...checkoutFields, signature: createPayFastSignature(checkoutFields, payment.passphrase) }
      }
    });
    return;
  }
  response.status(201).json({ ...order, email_notification: emailNotification });
});

app.post("/api/events", (request, response) => {
  const incoming = request.body as { events?: EventEnvelope[] };
  if (!Array.isArray(incoming.events) || incoming.events.length === 0) {
    response.status(400).json({ error: "An events array is required" });
    return;
  }

  const accepted: string[] = [];
  for (const event of incoming.events) {
    if (!event.event_id || !event.event_type || !event.topic || !event.event_time || !event.session_id) {
      response.status(400).json({ error: "Invalid event envelope" });
      return;
    }
    if (!events.some((existing) => existing.event_id === event.event_id)) {
      events.push({
        ...event,
        received_at: new Date().toISOString()
      });
      accepted.push(event.event_id);
    }
  }
  response.status(202).json({ accepted, duplicate_count: incoming.events.length - accepted.length });
});

app.get("/api/admin/dashboard", requireAdmin, requireAnyPermission("dashboard:view", "performance:view"), (_request, response) => {
  const settledOrders = orders.filter((order) => order.status !== "Cancelled"
    && !["pending", "failed", "expired", "refund_required"].includes(order.payment_status ?? "not_required"));
  const revenue = settledOrders.reduce((sum, order) => sum + order.total, 0);
  const completedOrders = orders.filter((order) => order.status === "Completed").length;
  const pageViews = events.filter((event) => event.event_type === "page_view").length;
  const orderPlacements = events.filter((event) => event.event_type === "order_placed").length;
  const customersWithOrders = customers.filter((customer) =>
    orders.some((order) => order.customer_id === customer.customer_id)
  );
  const repeatCustomers = customersWithOrders.filter((customer) =>
    orders.filter((order) => order.customer_id === customer.customer_id).length > 1
  ).length;
  const categoryRevenue = (["Pantry", "Home", "Tech", "Fashion"] as Category[]).map((category) => ({
    category,
    revenue: roundMoney(settledOrders.reduce((sum, order) => sum + order.lines.reduce((lineSum, line) => {
      const product = products.find((item) => item.sku === line.sku);
      return product?.category === category ? lineSum + line.unit_price * line.quantity : lineSum;
    }, 0), 0))
  }));
  const statusBreakdown = (["Awaiting payment", "Confirmed", "Processing", "Ready for collection", "Delayed", "Completed"] as OrderStatus[])
    .map((status) => ({ status, count: orders.filter((order) => order.status === status).length }));
  const deliveryBreakdown = (["standard", "collect"] as DeliveryMethod[])
    .map((method) => ({ method, count: orders.filter((order) => order.delivery_method === method).length }));
  const hourlyOrders = Array.from({ length: 9 }, (_, index) => {
    const hour = index + 8;
    return {
      hour: `${String(hour).padStart(2, "0")}:00`,
      count: orders.filter((order) => new Date(order.created_at).getHours() === hour).length
    };
  });
  const eventBreakdown = [...new Set(events.map((event) => event.event_type))].map((eventType) => ({
    eventType,
    count: events.filter((event) => event.event_type === eventType).length
  }));
  const dailyRevenue = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - (6 - index));
    const day = date.toLocaleDateString("en-ZA", { weekday: "short" });
    const revenueForDay = settledOrders
      .filter((order) => new Date(order.created_at).toDateString() === date.toDateString())
      .reduce((sum, order) => sum + order.total, 0);
    return { day, revenue: roundMoney(revenueForDay) };
  });

  response.json({
    ordersToday: orders.length,
    revenueToday: roundMoney(revenue),
    averageOrderValue: settledOrders.length ? roundMoney(revenue / settledOrders.length) : 0,
    averageItemsPerOrder: settledOrders.length
      ? Math.round(settledOrders.reduce((sum, order) =>
        sum + order.lines.reduce((lineSum, line) => lineSum + line.quantity, 0), 0) / settledOrders.length * 10) / 10
      : 0,
    customerCount: customers.length,
    repeatCustomerRate: customersWithOrders.length
      ? Math.round(repeatCustomers / customersWithOrders.length * 1000) / 10
      : 0,
    completionRate: orders.length ? Math.round(completedOrders / orders.length * 1000) / 10 : 0,
    conversionRate: pageViews ? Math.round(orderPlacements / pageViews * 1000) / 10 : 0,
    eventCount: events.length,
    categoryRevenue,
    statusBreakdown,
    deliveryBreakdown,
    hourlyOrders,
    eventBreakdown,
    dailyRevenue,
    quarantineRate: 0.7,
    goldFreshnessMinutes: 18,
    latestEvents: events.slice(-5).reverse(),
    needsAttention: [
      "Quarantine review waiting for steward",
      "Promotions ending this week"
    ]
  });
});

app.get("/api/admin/orders", requireAdmin, requirePermission("orders:view"), (_request, response) => {
  response.json(orders.map(publicOrder));
});

app.get("/api/admin/inventory", requireAdmin, requirePermission("inventory:view"), (_request, response) => {
  const productBySku = new Map(products.map((product) => [product.sku, product]));
  response.json(inventoryStore.listBalances().map((balance) => ({
    ...balance,
    product: productBySku.get(balance.sku) ?? null
  })));
});

app.get("/api/admin/inventory/locations", requireAdmin, requirePermission("inventory:view"), (_request, response) => {
  response.json(inventoryStore.listLocations());
});

app.get("/api/collection-points", (_request, response) => {
  response.json(inventoryStore.listLocations().map((location) => ({
    id: location.location_id,
    code: location.code,
    name: location.name,
    latitude: location.latitude,
    longitude: location.longitude
  })));
});

app.get("/api/admin/inventory/movements", requireAdmin, requirePermission("inventory:view"), (request, response) => {
  const sku = typeof request.query.sku === "string" ? request.query.sku : undefined;
  const locationId = typeof request.query.location_id === "string" ? request.query.location_id : undefined;
  response.json(inventoryStore.listMovements(sku, locationId));
});

app.get("/api/admin/inventory/supplier-exceptions", requireAdmin, requirePermission("inventory:view"), (_request, response) => {
  response.json({
    configured: Boolean(process.env.SHOPSMART_SUPPLIER_WEBHOOK_TOKEN),
    endpoint: "/api/integrations/suppliers/deliveries",
    exceptions: inventoryStore.listSupplierReceiptExceptions()
  });
});

app.get("/api/admin/ai-agent", requireAdmin, requirePermission("support:view"), (_request, response) => {
  response.json(inventoryStore.getAiAgentConfig());
});

app.patch("/api/admin/ai-agent", requireAdmin, requirePermission("support:reply"), (request, response) => {
  const body = request.body as Partial<{ enabled: boolean; model: string; system_prompt: string; escalation_threshold: number }>;
  const allowedKeys = ["enabled", "model", "system_prompt", "escalation_threshold"] as const;
  const patch: Partial<{ enabled: boolean; model: string; system_prompt: string; escalation_threshold: number }> = {};
  for (const key of allowedKeys) {
    if (body[key] !== undefined) (patch as Record<string, unknown>)[key] = body[key];
  }
  if (patch.escalation_threshold !== undefined && (typeof patch.escalation_threshold !== "number" || patch.escalation_threshold < 0 || patch.escalation_threshold > 1)) {
    response.status(400).json({ error: "escalation_threshold must be between 0 and 1" });
    return;
  }
  response.json(inventoryStore.updateAiAgentConfig(patch));
});

app.post("/api/admin/ai-agent/test", requireAdmin, requirePermission("support:reply"), async (request, response) => {
  const body = request.body as { message?: string };
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message) {
    response.status(400).json({ error: "Message is required" });
    return;
  }
  const config = inventoryStore.getAiAgentConfig();
  if (!config.enabled) {
    response.json({ response: "AI agent is currently disabled." });
    return;
  }
  const testConversationId = `test-${createHash("sha256").update(`${Date.now()}-${Math.random()}`).digest("hex").slice(0, 16)}`;
  const aiMessage = await aiAgent.processMessage(testConversationId, message, "Test User");
  if (aiMessage) {
    response.json({ response: aiMessage.body });
  } else {
    response.json({ response: "AI agent did not generate a response." });
  }
});

function inventoryProduct(sku: unknown): Product {
  if (typeof sku !== "string" || !sku.trim()) throw new InventoryError("SKU is required");
  const product = products.find((item) => item.sku === sku.trim().toUpperCase());
  if (!product) throw new InventoryError("Product was not found", 404);
  return product;
}

function inventoryReason(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new InventoryError("A reason is required for the stock movement");
  return value.trim().slice(0, 240);
}

function inventoryInteger(value: unknown, field: string, allowZero = false): number {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) {
    throw new InventoryError(`${field} must be a whole number`);
  }
  const number = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(number) || number < (allowZero ? 0 : 1)) {
    throw new InventoryError(`${field} must be a ${allowZero ? "non-negative" : "positive"} whole number`);
  }
  return number;
}

app.post("/api/integrations/suppliers/deliveries", (request, response) => {
  const configuredToken = process.env.SHOPSMART_SUPPLIER_WEBHOOK_TOKEN ?? "";
  if (!configuredToken) {
    response.status(503).json({ error: "Supplier delivery integration is not configured" });
    return;
  }
  const authorization = request.header("authorization") ?? "";
  const suppliedToken = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  const expectedDigest = createHash("sha256").update(configuredToken).digest();
  const suppliedDigest = createHash("sha256").update(suppliedToken).digest();
  if (!suppliedToken || !timingSafeEqual(expectedDigest, suppliedDigest)) {
    response.status(401).json({ error: "Supplier integration credentials are invalid" });
    return;
  }

  const body = request.body as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    response.status(400).json({ error: "A JSON delivery object is required" });
    return;
  }
  const supplierId = typeof body.supplier_id === "string" ? body.supplier_id.trim() : "";
  const deliveryId = typeof body.delivery_id === "string" ? body.delivery_id.trim() : "";
  if (!supplierId || supplierId.length > 100 || !deliveryId || deliveryId.length > 100) {
    response.status(400).json({ error: "supplier_id and delivery_id are required (maximum 100 characters each)" });
    return;
  }
  const fail = (message: string) => {
    inventoryStore.recordSupplierReceiptException(supplierId, deliveryId, body, message);
    response.status(422).json({ error: message, supplier_id: supplierId, delivery_id: deliveryId });
  };
  const previous = inventoryStore.getSupplierReceipt(supplierId, deliveryId);
  if (previous?.status === "received") {
    response.json({ status: "received", duplicate: true, supplier_id: supplierId, delivery_id: deliveryId });
    return;
  }

  const lines = body.lines;
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > 200) {
    fail("lines must contain between 1 and 200 delivered products");
    return;
  }
  const requestedLocation = typeof body.location_id === "string" ? body.location_id.trim()
    : typeof body.location_code === "string" ? body.location_code.trim() : "";
  const location = inventoryStore.listLocations().find((item) => item.location_id === requestedLocation || item.code === requestedLocation);
  if (!location) {
    fail("location_id or location_code must identify an active ShopSmart stock location");
    return;
  }

  const receiptLines: Array<{ sku: string; quantity: number; lot_code?: string; expiry_date?: string }> = [];
  for (const rawLine of lines) {
    if (!rawLine || typeof rawLine !== "object" || Array.isArray(rawLine)) {
      fail("Each delivery line must be an object");
      return;
    }
    const line = rawLine as Record<string, unknown>;
    const identifiers = [line.sku, line.gtin, line.product_code, line.identifier]
      .filter((value): value is string => typeof value === "string" && Boolean(value.trim()))
      .map((value) => value.trim());
    if (identifiers.length === 0) {
      fail("Each delivery line needs a ShopSmart SKU or GTIN");
      return;
    }
    const product = identifiers.map((identifier) => {
      const normalizedIdentifier = identifier.toUpperCase();
      return products.find((item) => item.sku.toUpperCase() === normalizedIdentifier
        || (item.gtin && item.gtin === normalizedIdentifier));
    }).find((item) => item !== undefined);
    const identifier = identifiers[0];
    if (!product) {
      fail(`No catalogue product matches supplier product code ${identifier}`);
      return;
    }
    const quantity = Number(line.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1_000_000) {
      fail(`Quantity for ${identifier} must be a positive whole number`);
      return;
    }
    const lotCode = typeof line.lot_code === "string" ? line.lot_code.trim() : "";
    if (line.expiry_date !== undefined && typeof line.expiry_date !== "string") {
      fail(`Expiry date for ${identifier} must be text in YYYY-MM-DD format`);
      return;
    }
    const expiryDate = typeof line.expiry_date === "string" ? line.expiry_date.trim() : "";
    if (line.lot_code !== undefined && (typeof line.lot_code !== "string" || lotCode.length > 120)) {
      fail(`Lot code for ${identifier} must be text up to 120 characters`);
      return;
    }
    if (expiryDate) {
      const expiryTimestamp = Date.parse(`${expiryDate}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate) || Number.isNaN(expiryTimestamp)
        || new Date(expiryTimestamp).toISOString().slice(0, 10) !== expiryDate) {
        fail(`Expiry date for ${identifier} must use YYYY-MM-DD`);
        return;
      }
      if (!lotCode) {
        fail(`A lot_code is required for ${identifier} when an expiry_date is supplied`);
        return;
      }
    }
    receiptLines.push({ sku: product.sku, quantity, lot_code: lotCode || undefined, expiry_date: expiryDate || undefined });
  }

  const result = inventoryStore.receiveSupplierDelivery({
    supplier_id: supplierId,
    delivery_id: deliveryId,
    purchase_order: typeof body.purchase_order === "string" ? body.purchase_order.trim().slice(0, 100) : undefined,
    location_id: location.location_id,
    payload: body,
    lines: receiptLines
  });
  response.status(result.duplicate ? 200 : 201).json({
    status: "received", duplicate: result.duplicate, supplier_id: supplierId,
    delivery_id: deliveryId, lines_received: result.duplicate ? 0 : receiptLines.length
  });
});

app.post("/api/admin/inventory/receive", requireAdmin, requirePermission("inventory:manage"), (request, response) => {
  const body = request.body as Record<string, unknown>;
  const product = inventoryProduct(body.sku);
  const lotCode = typeof body.lot_code === "string" ? body.lot_code.trim() : "";
  const expiryDate = typeof body.expiry_date === "string" ? body.expiry_date.trim() : "";
  if (expiryDate) {
    const expiryTimestamp = Date.parse(`${expiryDate}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate) || Number.isNaN(expiryTimestamp)
      || new Date(expiryTimestamp).toISOString().slice(0, 10) !== expiryDate) {
      throw new InventoryError("Expiry date must be a valid date in YYYY-MM-DD format");
    }
  }
  inventoryStore.receive({
    sku: product.sku,
    location_id: typeof body.location_id === "string" ? body.location_id : "",
    quantity: inventoryInteger(body.quantity, "Quantity"),
    reason: inventoryReason(body.reason),
    lot_code: lotCode || undefined,
    expiry_date: expiryDate || undefined,
    reference_id: typeof body.reference_id === "string" ? body.reference_id.trim() || undefined : undefined
  }, adminActor(request));
  response.status(201).json({ balances: inventoryStore.listBalances(), movements: inventoryStore.listMovements(product.sku) });
});

app.post("/api/admin/inventory/count", requireAdmin, requirePermission("inventory:manage"), (request, response) => {
  const body = request.body as Record<string, unknown>;
  const product = inventoryProduct(body.sku);
  const locationId = typeof body.location_id === "string" ? body.location_id : "";
  const counted = inventoryInteger(body.counted, "Counted quantity", true);
  const balance = inventoryStore.listBalances().find((item) => item.sku === product.sku && item.location_id === locationId);
  if (!balance) throw new InventoryError("Inventory balance was not found", 404);
  const difference = counted - balance.on_hand;
  inventoryStore.adjust({ sku: product.sku, location_id: locationId, quantity_delta: difference, reason: inventoryReason(body.reason) }, adminActor(request), "count_adjustment");
  response.json({ difference, balances: inventoryStore.listBalances() });
});

app.post("/api/admin/inventory/adjust", requireAdmin, requirePermission("inventory:manage"), (request, response) => {
  const body = request.body as Record<string, unknown>;
  const product = inventoryProduct(body.sku);
  const delta = Number(body.quantity_delta);
  if (!Number.isInteger(delta) || delta === 0) throw new InventoryError("Adjustment must be a non-zero whole number");
  inventoryStore.adjust({
    sku: product.sku,
    location_id: typeof body.location_id === "string" ? body.location_id : "",
    quantity_delta: delta,
    reason: inventoryReason(body.reason)
  }, adminActor(request));
  response.json(inventoryStore.listBalances());
});

app.post("/api/admin/inventory/transfer", requireAdmin, requirePermission("inventory:manage"), (request, response) => {
  const body = request.body as Record<string, unknown>;
  const product = inventoryProduct(body.sku);
  inventoryStore.transfer({
    sku: product.sku,
    from_location_id: typeof body.from_location_id === "string" ? body.from_location_id : "",
    to_location_id: typeof body.to_location_id === "string" ? body.to_location_id : "",
    quantity: inventoryInteger(body.quantity, "Quantity"),
    reason: inventoryReason(body.reason)
  }, adminActor(request));
  response.json(inventoryStore.listBalances());
});

app.patch("/api/admin/inventory/reorder-point", requireAdmin, requirePermission("inventory:manage"), (request, response) => {
  const body = request.body as Record<string, unknown>;
  const product = inventoryProduct(body.sku);
  const locationId = typeof body.location_id === "string" ? body.location_id : "";
  const reorderPoint = inventoryInteger(body.reorder_point, "Reorder point", true);
  inventoryStore.setReorderPoint(product.sku, locationId, reorderPoint);
  response.json(inventoryStore.listBalances());
});

app.get("/api/admin/customers", requireAdmin, requirePermission("customers:view"), (_request, response) => {
  response.json(customers.map((customer) => {
    const customerOrders = orders.filter((order) => order.customer_id === customer.customer_id);
    return {
      ...customer,
      order_count: customerOrders.length,
      lifetime_value: roundMoney(customerOrders.reduce((sum, order) => sum + order.total, 0)),
      last_order_at: customerOrders[0]?.created_at ?? null,
      orders: customerOrders.map(publicOrder)
    };
  }));
});

app.get("/api/admin/privacy-requests", requireAdmin, requirePermission("support:view"), (_request, response) => {
  response.json(inventoryStore.listPrivacyRequests());
});

app.patch("/api/admin/privacy-requests/:requestId", requireAdmin, requirePermission("support:reply"), (request, response) => {
  const requestId = String(request.params.requestId);
  const status = (request.body as { status?: unknown }).status;
  if (!["received", "in_review", "completed", "rejected"].includes(String(status))) {
    response.status(400).json({ error: "Invalid request status." });
    return;
  }
  const updated = inventoryStore.updatePrivacyRequest(requestId, status as "received" | "in_review" | "completed" | "rejected");
  if (!updated) {
    response.status(404).json({ error: "Privacy request not found." });
    return;
  }
  response.json(inventoryStore.listPrivacyRequests().find((item) => item.request_id === requestId));
});

app.get("/api/admin/customers/:customerId/timeline", requireAdmin, requirePermission("customers:view"), (request, response) => {
  const customerId = String(request.params.customerId);
  const customer = customers.find((item) => item.customer_id === customerId);
  if (!customer) {
    response.status(404).json({ error: "Customer not found." });
    return;
  }
  const account = inventoryStore.getCustomerAccountById(customerId);
  const timeline = [
    ...orders.filter((order) => order.customer_id === customerId).map((order) => ({
      id: order.order_id,
      type: "order",
      title: `Order ${order.order_id}`,
      detail: `${order.total.toFixed(2)} ZAR · ${order.status}`,
      occurred_at: order.created_at
    })),
    ...inventoryStore.listSupportConversations("all")
      .filter((conversation) => conversation.customer_id === customerId)
      .map((conversation) => ({
        id: conversation.conversation_id,
        type: "case",
        title: `Case ${conversation.conversation_id.slice(0, 8)}`,
        detail: `${conversation.priority} · ${conversation.category.replaceAll("_", " ")} · ${conversation.lifecycle_status}`,
        occurred_at: conversation.created_at
      })),
    ...inventoryStore.listPrivacyRequests()
      .filter((item) => item.customer_id === customerId)
      .map((item) => ({
        id: item.request_id,
        type: "request",
        title: `${item.request_type} request`,
        detail: item.status,
        occurred_at: item.created_at
      })),
    ...(account ? [{
      id: `consent-${customerId}`,
      type: "consent",
      title: "Consent updated",
      detail: `Marketing ${account.consent_marketing ? "granted" : "not granted"} · Profiling ${account.consent_profiling ? "granted" : "not granted"}`,
      occurred_at: account.consent_updated_at ?? account.created_at
    }] : [])
  ].sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
  response.json(timeline);
});

app.post("/api/customer/login", (request, response) => {
  const body = request.body as { email?: unknown; password?: unknown };
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const account = email ? inventoryStore.getCustomerAccountByEmail(email) : undefined;
  if (!account || typeof body.password !== "string") {
    response.status(401).json({ error: "Invalid email or password" });
    return;
  }
  const submittedHash = scryptSync(body.password, account.password_salt, 64);
  const storedHash = Buffer.from(account.password_hash, "hex");
  if (storedHash.length !== submittedHash.length || !timingSafeEqual(storedHash, submittedHash)) {
    response.status(401).json({ error: "Invalid email or password" });
    return;
  }
  // Email verification is temporarily disabled. Account creation and sign-in do not require
  // a verified email while this feature is deferred.
  // if (!account.email_verified_at) {
  //   response.status(403).json({ error: "Verify your email address before signing in" });
  //   return;
  // }
  const token = randomUUID();
  customerSessions.set(token, account.customer_id);
  response.json({ token });
});

app.post("/api/customer/demo-session", (_request, response) => {
  const token = `demo_${randomUUID()}`;
  demoSessions.set(token, { kind: "customer", expiresAt: Date.now() + DEMO_SESSION_TTL });
  response.json({ token, demo: true, customer_id: DEMO_CUSTOMER_ID });
});

app.get("/api/customer/verify-email", (request, response) => {
  const email = typeof request.query.email === "string" ? request.query.email.trim().toLowerCase() : "";
  const token = typeof request.query.token === "string" ? request.query.token : "";
  const account = email ? inventoryStore.getCustomerAccountByEmail(email) : undefined;
  const expectedHash = account?.verification_token_hash;
  const suppliedHash = createHash("sha256").update(token).digest("hex");
  const hashMatches = Boolean(expectedHash && expectedHash.length === suppliedHash.length
    && timingSafeEqual(Buffer.from(expectedHash, "hex"), Buffer.from(suppliedHash, "hex")));
  if (!account || account.email_verified_at || !hashMatches || !account.verification_expires_at
    || new Date(account.verification_expires_at).getTime() < Date.now()) {
    response.status(400).send("This verification link is invalid or expired. Return to ShopSmart and request a new one.");
    return;
  }
  inventoryStore.verifyCustomerAccount(account.customer_id);
    const storefrontUrl = (process.env.SHOPSMART_STOREFRONT_URL ?? "http://localhost:5183").replace(/\/$/, "");
  const verifiedUrl = new URL("/", storefrontUrl);
  verifiedUrl.searchParams.set("customer_verified", "1");
  verifiedUrl.searchParams.set("email", account.email);
  response.redirect(303, verifiedUrl.toString());
});

app.post("/api/customer/resend-verification", async (request, response) => {
  const submittedEmail = (request.body as { email?: unknown }).email;
  const email = typeof submittedEmail === "string" ? submittedEmail.trim().toLowerCase() : "";
  const account = email ? inventoryStore.getCustomerAccountByEmail(email) : undefined;
  let verificationEmail: CustomerVerificationResult | undefined;
  if (account && !account.email_verified_at) {
    const token = randomBytes(32).toString("hex");
    inventoryStore.setCustomerVerification(account.customer_id,
      createHash("sha256").update(token).digest("hex"), new Date(Date.now() + 30 * 60 * 1000).toISOString());
    verificationEmail = await sendCustomerVerificationEmail(account.email, account.name, token);
  }
  response.status(202).json({
    message: "If an unverified account exists for this email, a new verification link has been sent.",
    verification_link: verificationEmail?.status === "preview" ? verificationEmail.previewUrl : undefined
  });
});

app.post("/api/customer/forgot-password", async (request, response) => {
  const submittedEmail = (request.body as { email?: unknown }).email;
  const email = typeof submittedEmail === "string" ? submittedEmail.trim().toLowerCase() : "";
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    response.status(400).json({ error: "Enter a valid email address" });
    return;
  }
  const account = inventoryStore.getCustomerAccountByEmail(email);
  let resetLink: string | undefined;
  // Email verification is temporarily disabled, so password reset is available for accounts.
  if (account) {
    const token = randomBytes(32).toString("hex");
    customerResetTokens.set(token, { customerId: account.customer_id, expiresAt: Date.now() + 30 * 60 * 1000 });
    const resetEmail = await sendCustomerPasswordResetEmail(account.email, account.name, token);
    resetLink = resetEmail.status === "preview" ? resetEmail.previewUrl : undefined;
  }
  response.status(202).json({
    message: "If an account exists for this email, a password reset link has been sent.",
    reset_link: resetLink
  });
});

app.post("/api/customer/reset-password", async (request, response) => {
  const body = request.body as { email?: unknown; token?: unknown; password?: unknown };
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const token = typeof body.token === "string" ? body.token : "";
  const account = email ? inventoryStore.getCustomerAccountByEmail(email) : undefined;
  const reset = token ? customerResetTokens.get(token) : undefined;
  if (!account || !reset || reset.customerId !== account.customer_id || Date.now() > reset.expiresAt) {
    response.status(400).json({ error: "Invalid or expired reset link" });
    return;
  }
  let password: ReturnType<typeof passwordInputs>;
  try {
    password = passwordInputs(body.password);
  } catch (error) {
    response.status(400).json({ error: error instanceof Error ? error.message : "Choose a valid password" });
    return;
  }
  inventoryStore.updateCustomerPassword(account.customer_id, password.password_hash, password.password_salt);
  customerResetTokens.delete(token);
  for (const [sessionToken, customerId] of customerSessions) {
    if (customerId === account.customer_id) customerSessions.delete(sessionToken);
  }
  response.json({ message: "Password reset successfully. Please sign in with your new password." });
});

app.post("/api/admin/login", (request, response) => {
  const body = request.body as { email?: string; password?: string };
  const email = body.email?.trim().toLowerCase();
  const user = email ? inventoryStore.getAdminUserByEmail(email) : undefined;
  if (!user?.active || typeof body.password !== "string") {
    response.status(401).json({ error: "Invalid admin email or password" });
    return;
  }
  const submittedHash = scryptSync(body.password, user.password_salt, 64);
  const storedHash = Buffer.from(user.password_hash, "hex");
  if (storedHash.length !== submittedHash.length || !timingSafeEqual(storedHash, submittedHash)) {
    response.status(401).json({ error: "Invalid admin email or password" });
    return;
  }
  const token = randomUUID();
  adminSessions.set(token, user.user_id);
  inventoryStore.recordAdminLogin(user.user_id);
  response.json({ token, user_id: user.user_id, name: user.name, email: user.email, permissions: user.permissions });
});

app.post("/api/admin/demo-session", (_request, response) => {
  const token = `demo_${randomUUID()}`;
  demoSessions.set(token, { kind: "admin", expiresAt: Date.now() + DEMO_SESSION_TTL });
  response.json({
    token,
    demo: true,
    user_id: "DEMO-ADMIN",
    name: "Demo Explorer",
    email: "demo@shopsmart.test",
    permissions: DEMO_ADMIN_PERMISSIONS
  });
});

function publicAdminUser(user: AdminUserRecord) {
  const { password_hash: _passwordHash, password_salt: _passwordSalt, ...safeUser } = user;
  return {
    ...safeUser,
    role: user.permissions.includes("access:manage") ? "System administrator" : "Staff user"
  };
}

function normalizePermissions(value: unknown): AdminPermission[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !ADMIN_PERMISSIONS.includes(item as AdminPermission))) {
    throw new InventoryError("Select valid permissions for this user");
  }
  return [...new Set(value as AdminPermission[])];
}

const ROLE_PERMISSIONS: Record<string, AdminPermission[]> = {
  "System Administrator": [
    "dashboard:view", "performance:view",
    "catalogue:view", "catalogue:manage",
    "inventory:view", "inventory:manage",
    "orders:view", "orders:manage",
    "customers:view", "customers:manage",
    "support:view", "support:reply",
    "data_quality:view", "data_quality:manage",
    "access:manage", "access:grant"
  ],
  "Operations Manager": [
    "dashboard:view", "performance:view",
    "catalogue:view", "catalogue:manage",
    "inventory:view", "inventory:manage",
    "orders:view", "orders:manage",
    "customers:view", "customers:manage",
    "support:view", "support:reply"
  ],
  "Inventory Manager": [
    "dashboard:view",
    "inventory:view", "inventory:manage",
    "orders:view"
  ],
  "Catalogue Manager": [
    "dashboard:view",
    "catalogue:view", "catalogue:manage"
  ],
  "Order Manager": [
    "dashboard:view",
    "orders:view", "orders:manage",
    "customers:view", "customers:manage"
  ],
  "Support Agent": [
    "dashboard:view",
    "support:view", "support:reply"
  ],
  "Data Quality Analyst": [
    "dashboard:view",
    "data_quality:view", "data_quality:manage"
  ],
  "Viewer": [
    "dashboard:view"
  ]
};

function passwordInputs(value: unknown) {
  if (typeof value !== "string" || value.length < 12) {
    throw new InventoryError("Passwords must contain at least 12 characters");
  }
  const salt = randomBytes(16).toString("hex");
  return { password_salt: salt, password_hash: scryptSync(value, salt, 64).toString("hex") };
}

app.get("/api/admin/session", requireAdmin, (request, response) => {
  const user = adminUserForRequest(request);
  if (!user) {
    response.status(401).json({ error: "Admin session is invalid" });
    return;
  }
  response.json({ user_id: user.user_id, name: user.name, email: user.email, permissions: user.permissions });
});

app.post("/api/admin/change-password", requireAdmin, (request, response) => {
  const user = adminUserForRequest(request);
  const body = request.body as { currentPassword?: unknown; newPassword?: unknown };
  if (!user || typeof body.currentPassword !== "string") {
    throw new InventoryError("Enter your current password", 400);
  }
  const submittedHash = scryptSync(body.currentPassword, user.password_salt, 64);
  const storedHash = Buffer.from(user.password_hash, "hex");
  if (storedHash.length !== submittedHash.length || !timingSafeEqual(storedHash, submittedHash)) {
    throw new InventoryError("Your current password is incorrect", 401);
  }
  if (body.currentPassword === body.newPassword) {
    throw new InventoryError("Choose a password different from your current password");
  }
  const password = passwordInputs(body.newPassword);
  inventoryStore.updateAdminUser(user.user_id, password);
  const currentToken = request.header("authorization")?.slice("Bearer ".length);
  for (const [token, userId] of adminSessions) {
    if (userId === user.user_id && token !== currentToken) adminSessions.delete(token);
  }
  response.json({ message: "Password changed successfully" });
});

app.get("/api/admin/permissions", requireAdmin, requireAnyPermission("access:manage", "access:grant"), (_request, response) => {
  response.json(permissionLabels);
});

app.get("/api/admin/roles", requireAdmin, requirePermission("access:manage"), (_request, response) => {
  response.json(Object.keys(ROLE_PERMISSIONS));
});

app.get("/api/admin/users", requireAdmin, requireAnyPermission("access:manage", "access:grant"), (_request, response) => {
  response.json(inventoryStore.listAdminUsers().map(publicAdminUser));
});

app.post("/api/admin/users", requireAdmin, requirePermission("access:manage"), (request, response) => {
  const body = request.body as { name?: unknown; email?: unknown; password?: unknown; permissions?: unknown; role?: unknown };
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!name || name.length > 100 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new InventoryError("Enter a name and a valid email address");
  }
  if (inventoryStore.getAdminUserByEmail(email)) throw new InventoryError("A user with this email already exists", 409);
  const password = passwordInputs(body.password);
  let permissions: AdminPermission[] = [];
  if (typeof body.role === "string" && ROLE_PERMISSIONS[body.role]) {
    permissions = ROLE_PERMISSIONS[body.role];
  } else if (body.permissions !== undefined) {
    permissions = normalizePermissions(body.permissions);
  }
  const userId = randomUUID();
  inventoryStore.createAdminUser({ user_id: userId, name, email, ...password, permissions });
  response.status(201).json(publicAdminUser(inventoryStore.getAdminUserById(userId)!));
});

app.patch("/api/admin/users/:userId", requireAdmin, requireAnyPermission("access:manage", "access:grant"), (request, response) => {
  const target = inventoryStore.getAdminUserById(String(request.params.userId));
  if (!target) {
    response.status(404).json({ error: "User not found" });
    return;
  }
  const body = request.body as { name?: unknown; password?: unknown; permissions?: unknown; active?: unknown };
  const patch: { name?: string; permissions?: AdminPermission[]; active?: boolean; password_hash?: string; password_salt?: string } = {};
  if (body.name !== undefined) {
    if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 100) throw new InventoryError("Enter a valid name");
    patch.name = body.name.trim();
  }
  if (body.permissions !== undefined) patch.permissions = normalizePermissions(body.permissions);
  if (body.active !== undefined) {
    if (typeof body.active !== "boolean") throw new InventoryError("Active must be true or false");
    patch.active = body.active;
  }
  if (body.password !== undefined) Object.assign(patch, passwordInputs(body.password));

  const actor = adminUserForRequest(request);
  const isGrantor = actor?.permissions.includes("access:grant") && !actor?.permissions.includes("access:manage");

  // access:grant users can ONLY modify permissions field, not name/active/password
  if (isGrantor) {
    const requestedFields = Object.keys(body);
    const allowedFields = ["permissions"];
    const hasDisallowedFields = requestedFields.some(f => !allowedFields.includes(f));
    if (hasDisallowedFields) {
      response.status(403).json({ error: "Permission grantors can only modify permissions" });
      return;
    }
    // Cannot modify own permissions
    if (actor?.user_id === target.user_id) {
      response.status(403).json({ error: "Cannot modify your own permissions" });
      return;
    }
    // Cannot modify Master Administrator (any user with access:manage)
    if (target.permissions.includes("access:manage")) {
      response.status(403).json({ error: "Cannot modify Master Administrator permissions" });
      return;
    }
    // Cannot grant access:manage or access:grant
    if (patch.permissions) {
      const elevated = patch.permissions.filter(p => p === "access:manage" || p === "access:grant");
      if (elevated.length > 0) {
        response.status(403).json({ error: "Cannot grant administrative permissions" });
        return;
      }
    }
  }

  const changesOwnPermissions = Boolean(patch.permissions && (
    patch.permissions.length !== target.permissions.length
    || patch.permissions.some((permission) => !target.permissions.includes(permission))
  ));
  if (actor?.user_id === target.user_id && (patch.active === false || changesOwnPermissions)) {
    throw new InventoryError("Change another user's access to avoid locking yourself out", 409);
  }

  const nextPermissions = patch.permissions ?? target.permissions;
  const remainsActive = patch.active ?? target.active;
  if ((!remainsActive || !nextPermissions.includes("access:manage"))
    && target.active && target.permissions.includes("access:manage")) {
    const otherAdministrators = inventoryStore.listAdminUsers().filter((user) =>
      user.user_id !== target.user_id && user.active && user.permissions.includes("access:manage")
    ).length;
    if (otherAdministrators === 0) throw new InventoryError("Keep at least one active user administrator", 409);
  }

  const updated = inventoryStore.updateAdminUser(target.user_id, patch);
  if (!updated) throw new InventoryError("User could not be updated", 404);
  if (patch.active === false || patch.permissions || (patch.password_hash && actor?.user_id !== target.user_id)) {
    for (const [token, userId] of adminSessions) if (userId === target.user_id) adminSessions.delete(token);
  }
  response.json(publicAdminUser(updated));
});

app.post("/api/customer/register", async (request, response) => {
  const body = request.body as {
    full_name?: string;
    email?: string;
    phone?: string;
    password?: unknown;
    consent_marketing?: boolean;
    consent_profiling?: boolean;
  };
  const name = body.full_name?.trim();
  const email = body.email?.trim().toLowerCase();
  const phone = body.phone?.trim();
  if (!name || name.length > 100 || !email || email.length > 254 || !phone || phone.length > 40) {
    response.status(400).json({ error: "Enter a valid name, email and phone number" });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    response.status(400).json({ error: "Enter a valid email address" });
    return;
  }
  if (inventoryStore.getCustomerAccountByEmail(email)) {
    response.status(409).json({ error: "An account already exists for this email" });
    return;
  }
  let password: ReturnType<typeof passwordInputs>;
  try {
    password = passwordInputs(body.password);
  } catch (error) {
    response.status(400).json({ error: error instanceof Error ? error.message : "Choose a valid password" });
    return;
  }
  let customer = customers.find((item) => item.email.toLowerCase() === email);
  const existingCustomer = customer;
  if (!customer) {
    const nextId = customers.reduce((highest, item) => Math.max(highest, Number(item.customer_id.replace("CUST-", "")) || 0), 1000) + 1;
    customer = {
      customer_id: `CUST-${nextId}`,
      name,
      email,
      phone,
      consent_marketing: body.consent_marketing === true,
      consent_profiling: body.consent_profiling === true,
      created_at: new Date().toISOString()
    };
    customers.push(customer);
  } else {
    customer.name = name;
    customer.phone = phone;
    customer.consent_marketing = body.consent_marketing === true;
    customer.consent_profiling = body.consent_profiling === true;
  }
  // Email verification is temporarily disabled. Keep the verification fields empty so the
  // account can be used immediately until verification is implemented.
  // const verificationToken = randomBytes(32).toString("hex");
  // const verificationExpiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
  inventoryStore.createCustomerAccount({
    customer_id: customer.customer_id,
    name,
    email,
    phone,
    ...password,
    consent_marketing: body.consent_marketing === true,
    consent_profiling: body.consent_profiling === true,
    created_at: existingCustomer?.created_at ?? customer.created_at,
    email_verified_at: new Date().toISOString(),
    verification_token_hash: null,
    verification_expires_at: null
  });
  // const verificationEmail = await sendCustomerVerificationEmail(email, name, verificationToken);
  response.status(201).json({
    verification_required: false,
    email
  });
});

function demoCustomerFromRequest(request: Request) {
  const token = bearerToken(request);
  return activeDemoSession(token)?.kind === "customer"
    ? customers.find((item) => item.customer_id === DEMO_CUSTOMER_ID)
    : undefined;
}

function requireCustomer(request: Request, response: Response, next: NextFunction) {
  const token = bearerToken(request);
  const customer = demoCustomerFromRequest(request)
    ?? customers.find((item) => item.customer_id === customerSessions.get(token));
  if (!customer) {
    response.status(401).json({ error: "Customer sign-in is required to place an order" });
    return;
  }
  request.customer = customer;
  next();
}

function getCustomerFromRequest(request: Request) {
  const token = bearerToken(request);
  return demoCustomerFromRequest(request)
    ?? customers.find((item) => item.customer_id === customerSessions.get(token));
}

app.get("/api/customer/account", (request, response) => {
  const customer = getCustomerFromRequest(request);
  if (!customer) {
    response.status(401).json({ error: "Customer session is invalid" });
    return;
  }
  const customerOrders = orders.filter((order) => order.customer_id === customer.customer_id);
  response.json({
    ...customer,
    order_count: customerOrders.length,
    lifetime_value: roundMoney(customerOrders.reduce((sum, order) => sum + order.total, 0)),
    orders: customerOrders.map(publicOrder)
  });
});

app.get("/api/customer/data-export", (request, response) => {
  const customer = getCustomerFromRequest(request);
  if (!customer) {
    response.status(401).json({ error: "Customer session is invalid" });
    return;
  }
  const customerOrders = orders.filter((order) => order.customer_id === customer.customer_id);
  response.json({
    exported_at: new Date().toISOString(),
    account: customer,
    orders: customerOrders.map(publicOrder)
  });
});

app.post("/api/customer/privacy-request", (request, response) => {
  const customer = getCustomerFromRequest(request);
  if (!customer) {
    response.status(401).json({ error: "Customer session is invalid" });
    return;
  }
  const requestType = (request.body as { request_type?: unknown }).request_type;
  if (requestType !== "access" && requestType !== "correction" && requestType !== "deletion") {
    response.status(400).json({ error: "Choose a valid privacy request" });
    return;
  }
  inventoryStore.createPrivacyRequest(randomUUID(), customer.customer_id, customer.email, requestType);
  response.status(202).json({
    message: requestType === "deletion"
      ? "Your deletion request was received. ShopSmart will verify and process it under its retention obligations."
      : "Your privacy request was received."
  });
});

app.post("/api/experience-feedback", (request, response) => {
  const body = request.body as Record<string, unknown>;
  const rating = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5 ? value : null;
  const text = (value: unknown, limit: number) => typeof value === "string" ? value.trim().slice(0, limit) : "";
  const allowFollowUp = body.allow_follow_up === true;
  const followUpEmail = text(body.follow_up_email, 254);
  if (allowFollowUp && (!followUpEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(followUpEmail))) {
    response.status(400).json({ error: "Enter a valid email address for follow-up" });
    return;
  }
  const customer = getCustomerFromRequest(request);
  inventoryStore.createExperienceResponse({
    responseId: randomUUID(),
    customerId: customer?.customer_id ?? null,
    easeOfUse: rating(body.ease_of_use),
    navigation: rating(body.navigation),
    accountExperience: rating(body.account_experience),
    checkoutConfidence: rating(body.checkout_confidence),
    improvementArea: text(body.improvement_area, 100),
    likedMost: text(body.liked_most, 500),
    additionalFeedback: text(body.additional_feedback, 2000),
    allowFollowUp,
    followUpEmail
  });
  response.status(201).json({ message: "Thank you. Your feedback has been recorded." });
});

app.post("/api/ai/generate-description", requireAdmin, requirePermission("catalogue:manage"), async (request, response) => {
  if (!isKiloConfigured()) {
    response.status(503).json({ error: "AI features are not configured. Set KILO_API_KEY." });
    return;
  }
  const body = request.body as { name?: string; category?: string; subcategory?: string };
  const name = body.name?.trim();
  if (!name) {
    response.status(400).json({ error: "Product name is required" });
    return;
  }
  try {
    const { kiloChat } = await import("./kilo-gateway.ts");
    const result = await kiloChat([
      { role: "system", content: "You are a product copywriter for ShopSmart, a South African retail store. Write a compelling, concise product description (2-4 sentences) for the given product. Include key features and benefits. Do not make up specifications." },
      { role: "user", content: `Product: ${name}\nCategory: ${body.category ?? "General"}\nSubcategory: ${body.subcategory ?? "None"}` }
    ]);
    const description = result.choices[0]?.message?.content ?? "";
    response.json({ description });
  } catch (error) {
    response.status(500).json({ error: error instanceof Error ? error.message : "AI description generation failed" });
  }
});

app.get("/api/ai/search", async (request, response) => {
  const query = typeof request.query.q === "string" ? request.query.q.trim() : "";
  if (!query) {
    response.status(400).json({ error: "Search query is required" });
    return;
  }
  const terms = query.toLowerCase().split(/\s+/);
  const keywordResults = products.filter(p => p.status === "Active" && terms.some(t =>
    p.name.toLowerCase().includes(t) || p.category.toLowerCase().includes(t) ||
    (p.subcategory?.toLowerCase().includes(t) ?? false) || p.sku.toLowerCase().includes(t)
  )).slice(0, 10);

  if (!isKiloConfigured()) {
    response.json({ products: keywordResults, ai: false });
    return;
  }
  try {
    const { kiloChat } = await import("./kilo-gateway.ts");
    const productList = products.filter(p => p.status === "Active").map(p => `${p.sku}: ${p.name} (${p.category}) - ${p.description.slice(0, 80)}`).join("\n");
    const result = await kiloChat([
      { role: "system", content: `You are a search assistant for ShopSmart. Given a user query and a product catalogue, return the SKUs of the most relevant products (up to 8), as a JSON array of strings. Only return the JSON array, nothing else.\n\nCatalogue:\n${productList}` },
      { role: "user", content: query }
    ]);
    const text = result.choices[0]?.message?.content ?? "[]";
    const match = text.match(/\[[\s\S]*\]/);
    const skus = match ? (JSON.parse(match[0]) as string[]) : [];
    const matchedProducts = skus.map(sku => products.find(p => p.sku === sku)).filter(Boolean);
    response.json({ products: matchedProducts.length > 0 ? matchedProducts : keywordResults, ai: true });
  } catch {
    response.json({ products: keywordResults, ai: false });
  }
});

app.patch("/api/customer/profile", (request, response) => {
  const customer = getCustomerFromRequest(request);
  if (!customer) {
    response.status(401).json({ error: "Customer session is invalid" });
    return;
  }
  const body = request.body as { full_name?: unknown; phone?: unknown; consent_marketing?: unknown; consent_profiling?: unknown };
  if (typeof body.full_name !== "string" || !body.full_name.trim() || body.full_name.trim().length > 100
    || typeof body.phone !== "string" || !body.phone.trim() || body.phone.trim().length > 40
    || typeof body.consent_marketing !== "boolean" || typeof body.consent_profiling !== "boolean") {
    throw new InventoryError("Enter a valid name and phone number");
  }
  const patch = {
    name: body.full_name.trim(),
    phone: body.phone.trim(),
    consent_marketing: body.consent_marketing,
    consent_profiling: body.consent_profiling
  };
  const updated = inventoryStore.updateCustomerAccount(customer.customer_id, patch);
  if (!updated) throw new InventoryError("Customer account could not be updated", 404);
  Object.assign(customer, patch);
  response.json(customer);
});

app.patch("/api/customer/orders/:orderId", async (request, response) => {
  const customer = getCustomerFromRequest(request);
  if (!customer) {
    response.status(401).json({ error: "Customer session is invalid" });
    return;
  }
  const order = orders.find((item) => item.order_id === request.params.orderId && item.customer_id === customer.customer_id);
  if (!order) {
    response.status(404).json({ error: "Order not found for this customer" });
    return;
  }
  if (order.status !== "Confirmed") throw new InventoryError("Order details can only be changed before fulfilment starts", 409);
  const body = request.body as Record<string, unknown>;
  if (!Array.isArray(body.lines) || body.lines.length === 0 || body.lines.length > 25
    || body.lines.some((line) => {
      if (!line || typeof line !== "object") return true;
      const requested = line as { sku?: unknown; quantity?: unknown };
      return typeof requested.sku !== "string" || typeof requested.quantity !== "number"
        || !Number.isInteger(requested.quantity) || requested.quantity < 1 || requested.quantity > 99;
    })) {
    throw new InventoryError("Add between 1 and 25 valid order items, with quantities from 1 to 99");
  }
  const requestedLines = body.lines as Array<{ sku: string; quantity: number }>;
  if (new Set(requestedLines.map((line) => line.sku)).size !== requestedLines.length) {
    throw new InventoryError("Each product can appear only once in the order items");
  }
  let recalculated: ReturnType<typeof calculateOrder>;
  try {
    recalculated = calculateOrder(requestedLines, order.delivery_method);
  } catch (error) {
    throw new InventoryError(error instanceof Error ? error.message : "Order items could not be validated");
  }
  const customerName = typeof body.customer_name === "string" ? body.customer_name.trim() : "";
  const countryCode = typeof body.phone_country_code === "string" ? body.phone_country_code.trim() : "";
  const phoneNumber = typeof body.phone_number === "string" ? body.phone_number.trim() : "";
  const province = typeof body.province === "string" ? body.province.trim() : "";
  if (!customerName || customerName.length > 100 || !/^\+\d{1,4}$/.test(countryCode)
    || phoneNumber.replace(/\D/g, "").length < 6 || phoneNumber.length > 25 || !province || province.length > 80) {
    throw new InventoryError("Enter a valid contact name, phone number and province");
  }
  const deliveryFields = {
    address_line1: typeof body.address_line1 === "string" ? body.address_line1.trim() : "",
    address_line2: typeof body.address_line2 === "string" ? body.address_line2.trim() : "",
    city: typeof body.city === "string" ? body.city.trim() : "",
    postal_code: typeof body.postal_code === "string" ? body.postal_code.trim() : ""
  };
  if (order.delivery_method === "standard"
    && (!deliveryFields.address_line1 || deliveryFields.address_line1.length > 160
      || deliveryFields.address_line2.length > 160 || !deliveryFields.city || deliveryFields.city.length > 100
      || !deliveryFields.postal_code || deliveryFields.postal_code.length > 20)) {
    throw new InventoryError("Enter a complete delivery address");
  }
  const updatedOrder: StoredOrder = {
    ...order,
    ...recalculated,
    customer_name: customerName,
    phone_country_code: countryCode,
    phone_number: phoneNumber,
    province,
    ...(order.delivery_method === "standard" ? deliveryFields : {})
  };
  inventoryStore.transitionOrder(order, updatedOrder, `customer:${customer.customer_id}`);
  Object.assign(order, updatedOrder);
  const updatedProfile = {
    name: customer.name,
    phone: `${countryCode} ${phoneNumber}`,
    consent_marketing: customer.consent_marketing,
    consent_profiling: customer.consent_profiling
  };
  inventoryStore.updateCustomerAccount(customer.customer_id, updatedProfile);
  customer.phone = updatedProfile.phone;
  const emailNotification = await sendOrderEmail(order, "updated", `customer-updated-${Date.now()}`);
  response.json({ order: publicOrder(order), email_notification: emailNotification });
});

app.post("/api/customer/orders/:orderId/cancel", async (request, response) => {
  const customer = getCustomerFromRequest(request);
  if (!customer) {
    response.status(401).json({ error: "Customer session is invalid" });
    return;
  }
  const order = orders.find((item) => item.order_id === request.params.orderId && item.customer_id === customer.customer_id);
  if (!order) {
    response.status(404).json({ error: "Order not found for this customer" });
    return;
  }
  if (order.status !== "Confirmed" && order.status !== "Awaiting payment") throw new InventoryError("This order can no longer be cancelled online", 409);
  const updatedOrder: StoredOrder = {
    ...order,
    status: "Cancelled",
    ...(order.payment_status === "pending" ? { payment_status: "expired" as const }
      : order.payment_status === "paid" ? { payment_status: "refund_required" as const } : {}),
    status_history: [...order.status_history, { status: "Cancelled", changed_at: new Date().toISOString() }]
  };
  inventoryStore.transitionOrder(order, updatedOrder, `customer:${customer.customer_id}`);
  Object.assign(order, updatedOrder);
  const emailNotification = await sendOrderEmail(order, "cancelled", "customer-cancelled");
  response.json({ order: publicOrder(order), email_notification: emailNotification });
});

app.get("/api/customer/orders/:orderId/trace", (request, response) => {
  const customer = getCustomerFromRequest(request);
  if (!customer) {
    response.status(401).json({ error: "Customer session is invalid" });
    return;
  }
  const order = orders.find((item) =>
    item.order_id === request.params.orderId && item.customer_id === customer.customer_id
  );
  if (!order) {
    response.status(404).json({ error: "Order not found for this customer" });
    return;
  }
  const sourceEvents = events.filter((event) => event.order_id === order.order_id);
  response.json({
    order_id: order.order_id,
    source_events: sourceEvents,
    trace: [
      {
        stage: "Order service",
        state: "Order created",
        time: order.created_at,
        detail: `Order ${order.order_id} created with ${order.lines.length} line(s)`
      },
      ...sourceEvents.map((event) => ({
        stage: "Event ingestion",
        state: event.event_type,
        time: event.received_at ?? event.event_time,
        detail: `Event ${event.event_id} accepted on ${event.topic}`
      })),
      ...order.status_history.map((item) => ({
        stage: "Order management",
        state: item.status,
        time: item.changed_at,
        detail: `Order status changed to ${item.status}`
      }))
    ].sort((a, b) => String(a.time).localeCompare(String(b.time)))
  });
});

app.patch("/api/admin/orders/:orderId/status", requireAdmin, requireAnyPermission("orders:manage", "customers:manage"), async (request, response) => {
  const order = orders.find((item) => item.order_id === request.params.orderId);
  if (!order) {
    response.status(404).json({ error: "Order not found" });
    return;
  }
  const body = request.body as { status?: string; collected_by?: unknown };
  const status = body.status;
  const validStatuses: OrderStatus[] = ["Confirmed", "Processing", "Ready for collection", "Delayed", "Completed", "Cancelled"];
  if (!validStatuses.includes(status as OrderStatus)) {
    response.status(400).json({ error: "Invalid order status" });
    return;
  }
  const nextStatus = status as OrderStatus;
  if (order.status === "Completed" || order.status === "Cancelled") {
    response.status(409).json({ error: `A ${order.status.toLowerCase()} order cannot be changed` });
    return;
  }
  if (order.status === nextStatus) {
    response.json({ order: publicOrder(order), email_notification: null });
    return;
  }
  if (nextStatus === "Completed" && order.delivery_method === "collect"
    && (typeof body.collected_by !== "string" || !body.collected_by.trim() || body.collected_by.trim().length > 100)) {
    response.status(400).json({ error: "Enter the name of the person who collected this order" });
    return;
  }
  const updatedOrder: StoredOrder = {
    ...order,
    status: nextStatus,
    ...(nextStatus === "Cancelled" && order.payment_status === "paid" ? { payment_status: "refund_required" as const } : {}),
    ...(nextStatus === "Completed" && order.delivery_method === "collect"
      ? { collected_by: (body.collected_by as string).trim() }
      : {}),
    status_history: [...order.status_history, { status: nextStatus, changed_at: new Date().toISOString() }]
  };
  inventoryStore.transitionOrder(order, updatedOrder, adminActor(request));
  Object.assign(order, updatedOrder);
  const emailKind: CustomerEmailKind | null = nextStatus === "Delayed" ? "delayed"
    : nextStatus === "Ready for collection" && order.delivery_method === "collect" ? "ready_for_collection"
      : nextStatus === "Completed" && order.delivery_method === "collect" ? "collected"
        : nextStatus === "Completed" && order.delivery_method === "standard" ? "delivered"
          : null;
  const emailNotification = emailKind
    ? await sendOrderEmail(order, emailKind, `${emailKind}-${order.status_history.at(-1)?.changed_at ?? Date.now()}`)
    : null;
  response.json({ order: publicOrder(order), email_notification: emailNotification });
});

app.patch("/api/admin/orders/:orderId/delivery-date", requireAdmin, requireAnyPermission("orders:manage", "customers:manage"), async (request, response) => {
  const order = orders.find((item) => item.order_id === request.params.orderId);
  if (!order) {
    response.status(404).json({ error: "Order not found" });
    return;
  }
  if (order.status === "Awaiting payment") throw new InventoryError("Payment must be confirmed before fulfilment can be scheduled", 409);
  if (order.delivery_method !== "standard") throw new InventoryError("A delivery date can only be set for a delivery order");
  if (order.status === "Completed" || order.status === "Cancelled") throw new InventoryError("A completed or cancelled order cannot have its delivery date changed", 409);
  const dueDate = (request.body as { delivery_due_date?: unknown }).delivery_due_date;
  const parsedDueDate = typeof dueDate === "string" ? new Date(`${dueDate}T00:00:00Z`) : new Date(Number.NaN);
  if (typeof dueDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)
    || !Number.isFinite(parsedDueDate.getTime()) || parsedDueDate.toISOString().slice(0, 10) !== dueDate) {
    throw new InventoryError("Choose a valid delivery date");
  }
  if (order.delivery_due_date === dueDate) {
    response.json({ order: publicOrder(order), email_notification: null });
    return;
  }
  const updatedOrder: StoredOrder = { ...order, delivery_due_date: dueDate };
  inventoryStore.transitionOrder(order, updatedOrder, adminActor(request));
  Object.assign(order, updatedOrder);
  const emailNotification = await sendOrderEmail(order, "delivery_due", `delivery-due-${dueDate}`);
  response.json({ order: publicOrder(order), email_notification: emailNotification });
});

app.get("/api/admin/orders/:orderId/trace", requireAdmin, requireAnyPermission("orders:view", "customers:view"), (request, response) => {
  const order = orders.find((item) => item.order_id === request.params.orderId);
  if (!order) {
    response.status(404).json({ error: "Order not found" });
    return;
  }
  const sourceEvents = events.filter((event) => event.order_id === order.order_id);
  response.json({
    order_id: order.order_id,
    source_events: sourceEvents,
    status_history: order.status_history,
    trace: [
      {
        stage: "Order service",
        state: "Order created",
        time: order.created_at,
        detail: `Order ${order.order_id} created with ${order.lines.length} line(s)`
      },
      ...sourceEvents.map((event) => ({
        stage: "Event ingestion",
        state: event.event_type,
        time: event.received_at ?? event.event_time,
        detail: `Event ${event.event_id} accepted on ${event.topic}`
      })),
      ...order.status_history.map((item) => ({
        stage: "Order management",
        state: item.status,
        time: item.changed_at,
        detail: `Order status changed to ${item.status}`
      }))
    ].sort((a, b) => String(a.time).localeCompare(String(b.time)))
  });
});

function validGtin(value: string) {
  if (!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(value)) return false;
  const digits = value.split("").map(Number);
  const checkDigit = digits.pop();
  const weightedSum = digits.reverse().reduce((sum, digit, index) => sum + digit * (index % 2 === 0 ? 3 : 1), 0);
  return checkDigit === (10 - weightedSum % 10) % 10;
}

function normalizeGtin(value: unknown, currentSku: string) {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  if (typeof value !== "string") throw new InventoryError("GTIN must be text");
  const gtin = value.trim();
  if (!validGtin(gtin)) throw new InventoryError("Enter a valid GTIN-8, GTIN-12, GTIN-13, or GTIN-14 including its check digit");
  if (products.some((item) => item.sku !== currentSku && item.gtin === gtin)) {
    throw new InventoryError("This GTIN is already assigned to another product", 409);
  }
  return gtin;
}

function normalizeStringArray(value: unknown): string[] {
  if (value === undefined) return [];
  if (value === null) return [];
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value === "string") {
    return value.split(",").map((item) => item.trim()).filter(Boolean);
  }
  throw new InventoryError("Expected a list of text values");
}

app.post("/api/admin/products/images", requireAdmin, requirePermission("catalogue:manage"), express.raw({ type: "image/*", limit: "5mb" }), async (request, response) => {
  if (!Buffer.isBuffer(request.body) || request.body.length === 0) {
    response.status(400).json({ error: "Choose a PNG, JPEG, or WebP image to upload" });
    return;
  }
  const contentType = request.header("content-type")?.split(";")[0].trim().toLowerCase();
  const bytes = request.body as Buffer;
  const isJpeg = contentType === "image/jpeg" && bytes.length >= 3
    && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isPng = contentType === "image/png" && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isWebp = contentType === "image/webp" && bytes.length >= 12
    && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  if (!isJpeg && !isPng && !isWebp) {
    response.status(415).json({ error: "Only valid PNG, JPEG, and WebP image files are supported" });
    return;
  }
  const extension = isJpeg ? "jpg" : isPng ? "png" : "webp";
  const filename = `product-${randomUUID()}.${extension}`;
  await mkdir(productImageDirectory, { recursive: true });
  await writeFile(resolve(productImageDirectory, filename), bytes, { flag: "wx" });
  response.status(201).json({ image_url: `/api/product-images/${filename}` });
});

// PATCH /api/admin/products/:sku - Update an existing product
app.patch("/api/admin/products/:sku", requireAdmin, requirePermission("catalogue:manage"), (request, response) => {
  const product = products.find((item) => item.sku === request.params.sku);
  if (!product) {
    response.status(404).json({ error: "Product not found" });
    return;
  }
  const body = request.body as Partial<Pick<Product, "name" | "image" | "images" | "colors" | "sizes" | "price" | "wasPrice" | "status" | "gtin">>;
  if (body.name !== undefined && (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 120)) {
    response.status(400).json({ error: "Product name must be between 1 and 120 characters." });
    return;
  }
  if (body.price !== undefined && (typeof body.price !== "number" || !Number.isFinite(body.price) || body.price < 0 || body.price > 1_000_000)) {
    response.status(400).json({ error: "Enter a valid price from R0.00 to R1,000,000.00." });
    return;
  }
  if (body.image !== undefined && (typeof body.image !== "string" || !body.image.trim() || body.image.trim().length > 1000)) {
    response.status(400).json({ error: "Product image path must be between 1 and 1,000 characters." });
    return;
  }
  if (body.wasPrice !== undefined && body.wasPrice !== null
    && (typeof body.wasPrice !== "number" || !Number.isFinite(body.wasPrice) || body.wasPrice < 0 || body.wasPrice > 1_000_000)) {
    response.status(400).json({ error: "Enter a valid previous price or leave it blank." });
    return;
  }
  if (body.status !== undefined && body.status !== "Active" && body.status !== "Hidden") {
    response.status(400).json({ error: "Product status must be Active or Hidden." });
    return;
  }
  const gtin = normalizeGtin(body.gtin, product.sku);
  const updatedProduct: Product = {
    ...product,
    ...(body.name !== undefined ? { name: body.name.trim() } : {}),
    ...(body.image !== undefined ? { image: body.image.trim() } : {}),
    ...(body.images !== undefined ? { images: normalizeStringArray(body.images) } : {}),
    ...(body.colors !== undefined ? { colors: normalizeStringArray(body.colors) } : {}),
    ...(body.sizes !== undefined ? { sizes: normalizeStringArray(body.sizes) } : {}),
    ...(body.price !== undefined ? { price: roundMoney(body.price) } : {}),
    ...(body.wasPrice !== undefined ? { wasPrice: body.wasPrice === null ? null : roundMoney(body.wasPrice) } : {}),
    ...(gtin !== undefined ? { gtin } : {}),
    ...(body.status !== undefined ? { status: body.status } : {})
  };
  inventoryStore.saveCatalogueProduct(updatedProduct);
  Object.assign(product, updatedProduct);
  response.json(product);
});

// POST /api/admin/products - Create a new product
app.post("/api/admin/products", requireAdmin, requirePermission("catalogue:manage"), (request, response) => {
  const body = request.body as Partial<Product>;
  const sku = typeof body.sku === "string" ? body.sku.trim().toUpperCase() : "";
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const gtin = normalizeGtin(body.gtin, sku ?? "");
  if (body.wasPrice != null && (typeof body.wasPrice !== "number" || !Number.isFinite(body.wasPrice)
    || body.wasPrice < 0 || body.wasPrice > 1_000_000)) {
    response.status(400).json({ error: "Enter a valid previous price or leave it blank." });
    return;
  }
  if (!sku || !name || name.length > 120 || !body.category || typeof body.price !== "number"
    || !Number.isFinite(body.price) || body.price < 0 || body.price > 1_000_000) {
    response.status(400).json({ error: "SKU, name, category and a valid price are required" });
    return;
  }
  if (products.some((item) => item.sku === sku)) {
    response.status(409).json({ error: "A product with this SKU already exists" });
    return;
  }
  if (!(["Pantry", "Home", "Tech", "Fashion"] as Category[]).includes(body.category)) {
    response.status(400).json({ error: "Invalid product category" });
    return;
  }

  const product: Product = {
    sku,
    name,
    category: body.category,
    subcategory: body.subcategory?.trim() || "General",
    price: roundMoney(body.price),
    wasPrice: body.wasPrice == null ? null : roundMoney(body.wasPrice),
    description: body.description?.trim() || "New ShopSmart product",
    image: body.image?.trim() || "/images/hero.jpg",
    images: normalizeStringArray(body.images),
    colors: normalizeStringArray(body.colors),
    sizes: normalizeStringArray(body.sizes),
    status: body.status === "Hidden" ? "Hidden" : "Active",
    gtin: gtin ?? null
  };
  products.push(product);
  inventoryStore.registerProduct(product.sku);
  inventoryStore.saveCatalogueProduct(product);
  response.status(201).json(product);
});

app.get("/api/admin/products", requireAdmin, requirePermission("catalogue:view"), (_request, response) => {
  response.json(products);
});

app.get("/api/admin/data-quality", requireAdmin, requirePermission("data_quality:view"), (_request, response) => {
  response.json(quarantine);
});

app.post("/api/admin/data-quality/:id/action", requireAdmin, requirePermission("data_quality:manage"), (request, response) => {
  const record = quarantine.find((item) => item.id === request.params.id);
  if (!record) {
    response.status(404).json({ error: "Quarantine record not found" });
    return;
  }
  const action = (request.body as { action?: string }).action;
  if (action === "accept") record.status = "Accepted";
  if (action === "reject") record.status = "Rejected";
  if (action !== "accept" && action !== "reject" && action !== "replay") {
    response.status(400).json({ error: "Action must be accept, reject or replay" });
    return;
  }
  response.json({ ...record, replayed: action === "replay" });
});

app.use((_request, response) => {
  response.status(404).json({ error: "Not found" });
});

app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
  const message = error instanceof Error ? error.message : "Unexpected server error";
  const parserStatus = error && typeof error === "object" && "status" in error && typeof error.status === "number"
    ? error.status : undefined;
  const statusCode = error instanceof InventoryError ? error.statusCode : parserStatus ?? 400;
  response.status(statusCode).json({ error: message });
});

const port = Number(process.env.PORT ?? 4000);
const paymentExpiryTimer = setInterval(() => {
  const now = Date.now();
  for (const order of orders) {
    if (order.status !== "Awaiting payment" || order.payment_status !== "pending"
      || !order.payment_expires_at || Date.parse(order.payment_expires_at) > now) continue;
    const updatedOrder: StoredOrder = {
      ...order,
      status: "Cancelled",
      payment_status: "expired",
      status_history: [...order.status_history, { status: "Cancelled", changed_at: new Date(now).toISOString() }]
    };
    inventoryStore.transitionOrder(order, updatedOrder, "payments:expiry");
    Object.assign(order, updatedOrder);
  }
}, 30_000);
paymentExpiryTimer.unref();
app.listen(port, () => {
  console.log(`ShopSmart API listening on http://localhost:${port}`);
  if (crmRepository) {
    void (async () => {
      const demoCount = await crmRepository.seedDemoCases();
      console.log(`CRM demo seed ready: ${demoCount} cases`);
      const conversations = inventoryStore.listSupportConversations("all");
      for (const conversation of conversations) {
        if (conversation.crm_case_id) continue;
        const messages = inventoryStore.listSupportMessages(conversation.conversation_id);
        if (messages.length === 0) continue;
        try {
          for (const [index, message] of messages.entries()) {
            await syncSupportConversationToCrm(
              conversation,
              message,
              index === 0 || message.sender_type === "customer" ? "INBOUND" : "OUTBOUND"
            );
          }
        } catch (error) {
          console.error(`CRM backfill failed for ${conversation.conversation_id}:`, error);
        }
      }
    })();
  }
});
