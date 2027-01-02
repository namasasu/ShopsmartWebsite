// Admin Application - ShopSmart Nexus Operations Console
// Manages admin authentication, navigation, and all admin views

import { useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { apiFetch } from "./api";

type Page = "Dashboard" | "Performance" | "Catalogue" | "Inventory" | "Orders" | "Customers" | "Support" | "CRM" | "Requests" | "Data quality" | "Users" | "My account" | "AI Agent" | "Biography";
type OrderStatus = "Awaiting payment" | "Confirmed" | "Processing" | "Ready for collection" | "Delayed" | "Completed" | "Cancelled";

interface Product {
  sku: string;
  name: string;
  category: "Pantry" | "Home" | "Tech" | "Fashion";
  price: number;
  wasPrice: number | null;
  image: string;
  images?: string[];
  colors?: string[];
  sizes?: string[];
  status: "Active" | "Hidden";
  gtin?: string | null;
}

interface InventoryLocation {
  location_id: string;
  code: string;
  name: string;
  gln: string | null;
}

interface InventoryItem {
  sku: string;
  location_id: string;
  on_hand: number;
  reserved: number;
  available: number;
  expired_units: number;
  reorder_point: number;
  product: Product | null;
}

interface InventoryMovement {
  movement_id: string;
  sku: string;
  location_id: string;
  movement_type: string;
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

interface SupplierReceiptException {
  supplier_id: string;
  delivery_id: string;
  message: string | null;
  received_at: string;
}

interface SupplierReceiptFeed {
  configured: boolean;
  endpoint: string;
  exceptions: SupplierReceiptException[];
}

interface AdminUser {
  user_id: string;
  email: string;
  name: string;
  permissions: string[];
  active: boolean;
  role: string;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

interface PermissionDefinition {
  key: string;
  label: string;
  description: string;
}

interface Order {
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
  status: OrderStatus;
  payment_status?: "not_required" | "pending" | "paid" | "failed" | "expired" | "refund_required";
  status_history: Array<{ status: OrderStatus; changed_at: string }>;
  delivery_due_date?: string;
  collected_by?: string;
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
  order_count: number;
  lifetime_value: number;
  last_order_at: string | null;
  orders: Order[];
}

interface SupportConversation {
  conversation_id: string;
  customer_name: string;
  customer_email: string;
  status: "open" | "resolved";
  lifecycle_status: "New" | "Open" | "Pending customer" | "Escalated" | "Resolved" | "Closed";
  category: "payment_issue" | "privacy_complaint" | "return_refund" | "general";
  priority: "Urgent" | "High" | "Normal" | "Low";
  assigned_admin_id: string | null;
  due_at: string | null;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
  last_message?: string;
  last_sender_type?: "customer" | "admin" | "ai";
  message_count?: number;
}

interface SupportMessage {
  message_id: string;
  conversation_id: string;
  sender_type: "customer" | "admin" | "ai";
  sender_name: string;
  body: string;
  created_at: string;
}

interface PrivacyRequest {
  request_id: string;
  customer_id: string;
  email: string;
  request_type: "access" | "correction" | "deletion";
  status: "received" | "in_review" | "completed" | "rejected";
  created_at: string;
}

interface CrmPrivacyRequest {
  request_id: string;
  customer_ref: string | null;
  subject_email: string | null;
  request_type: "ACCESS" | "CORRECTION" | "DELETION";
  status: "OPEN" | "IN_REVIEW" | "COMPLETED" | "REJECTED";
  due_at: string;
  identity_verified: boolean;
  export_url: string | null;
  created_at: string;
}

interface CustomerTimelineItem {
  id: string;
  type: "order" | "case" | "request" | "consent";
  title: string;
  detail: string;
  occurred_at: string;
}

interface OrderTrace {
  order_id: string;
  source_events: Array<{ event_id: string; event_type: string; topic: string; event_time: string }>;
  status_history: Array<{ status: OrderStatus; changed_at: string }>;
  trace: Array<{ stage: string; state: string; time: string; detail: string }>;
}

interface QuarantineRecord {
  id: string;
  source: string;
  failed_rule: string;
  severity: "Critical" | "Warning";
  root_cause: "Source defect" | "Mapping gap" | "Rule defect";
  status: "Open" | "Accepted" | "Rejected";
}

interface Dashboard {
  ordersToday: number;
  revenueToday: number;
  averageOrderValue: number;
  averageItemsPerOrder: number;
  customerCount: number;
  repeatCustomerRate: number;
  completionRate: number;
  conversionRate: number;
  eventCount: number;
  categoryRevenue: Array<{ category: string; revenue: number }>;
  statusBreakdown: Array<{ status: OrderStatus; count: number }>;
  deliveryBreakdown: Array<{ method: "standard" | "collect"; count: number }>;
  hourlyOrders: Array<{ hour: string; count: number }>;
  eventBreakdown: Array<{ eventType: string; count: number }>;
  dailyRevenue: Array<{ day: string; revenue: number }>;
  quarantineRate: number;
  goldFreshnessMinutes: number;
  latestEvents: Array<{ event_type: string }>;
  needsAttention: string[];
}

interface AiAgentConfig {
  enabled: boolean;
  model: string;
  system_prompt: string;
  escalation_threshold: number;
  updated_at: string;
}

interface AiConversationState {
  conversation_id: string;
  status: "active" | "escalated" | "closed";
  last_ai_response_at: string | null;
  context_summary: string | null;
}

const money = (value: number) =>
  new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR" }).format(value);

const eventLabel = (eventType: string) => {
  const labels: Record<string, string> = {
    page_view: "Page views",
    product_view: "Product views",
    add_to_cart: "Items added",
    remove_from_cart: "Items removed",
    filter_applied: "Filters applied",
    checkout_started: "Checkouts started",
    order_placed: "Orders placed",
    account_login: "Customer sign-ins",
    account_register: "New registrations",
    payment_started: "Payments started",
    payment_completed: "Payments completed",
    support_chat_started: "Chats started",
    support_message_sent: "Support messages"
  };
  if (labels[eventType]) return labels[eventType];
  return eventType
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
};

const ADMIN_PAGE_SIZE = 10;

function Pagination({ page, totalPages, total, onPageChange }: {
  page: number;
  totalPages: number;
  total: number;
  onPageChange: (page: number) => void;
}) {
  if (totalPages <= 1) return null;
  const start = (page - 1) * ADMIN_PAGE_SIZE + 1;
  const end = Math.min(page * ADMIN_PAGE_SIZE, total);
  return (
    <nav className="pagination" aria-label="Table pagination">
      <button type="button" onClick={() => onPageChange(Math.max(1, page - 1))} disabled={page <= 1}>Previous</button>
      <span className="pagination-status" role="status" aria-live="polite">Page {page} of {totalPages} · Showing {start}–{end} of {total}</span>
      <button type="button" onClick={() => onPageChange(Math.min(totalPages, page + 1))} disabled={page >= totalPages}>Next</button>
    </nav>
  );
}

const STOREFRONT_URL = "http://localhost:5183";

const ROLE_PERMISSIONS: Record<string, string[]> = {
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
    "customers:view",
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

const PAGE_PERMISSIONS: Record<Page, string[]> = {
  Biography: [],
  Dashboard: ["dashboard:view"],
  Performance: ["performance:view"],
  Catalogue: ["catalogue:view", "catalogue:manage"],
  Inventory: ["inventory:view", "inventory:manage"],
  Orders: ["orders:view", "orders:manage"],
  Customers: ["customers:view", "customers:manage"],
  Support: ["support:view", "support:reply"],
  CRM: ["support:view", "support:reply"],
  Requests: ["support:view", "support:reply"],
  "Data quality": ["data_quality:view", "data_quality:manage"],
  Users: ["access:manage", "access:grant"],
  "AI Agent": ["support:view", "support:reply"],
  "My account": []
};
const PAGE_ORDER: Page[] = ["Biography", "Dashboard", "Performance", "Catalogue", "Inventory", "Orders", "Customers", "Support", "CRM", "Requests", "AI Agent", "Data quality", "Users", "My account"];
const firstPermittedPage = (permissions: string[]): Page => PAGE_ORDER.find((page) =>
  PAGE_PERMISSIONS[page].some((permission) => permissions.includes(permission)
    || (permission.endsWith(":view") && permissions.includes(`${permission.split(":")[0]}:manage`)))
) ?? "My account";

function App() {
  const [adminToken, setAdminToken] = useState(() => sessionStorage.getItem("shopsmart_admin_token") ?? "");
  const [adminUserId, setAdminUserId] = useState("");
  const [adminName, setAdminName] = useState("");
  const [adminPermissions, setAdminPermissions] = useState<string[]>([]);
  const [demoMode, setDemoMode] = useState(false);
  const [sessionChecking, setSessionChecking] = useState(Boolean(sessionStorage.getItem("shopsmart_admin_token")));
  const [page, setPage] = useState<Page>("Dashboard");
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [quarantine, setQuarantine] = useState<QuarantineRecord[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [inventoryLocations, setInventoryLocations] = useState<InventoryLocation[]>([]);
  const [supplierReceiptFeed, setSupplierReceiptFeed] = useState<SupplierReceiptFeed>({ configured: false, endpoint: "/api/integrations/suppliers/deliveries", exceptions: [] });
  const [adminUsers, setAdminUsers] = useState<AdminUser[]>([]);
  const [permissionDefinitions, setPermissionDefinitions] = useState<PermissionDefinition[]>([]);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [isAddingProduct, setIsAddingProduct] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [qualityActionKey, setQualityActionKey] = useState("");
  const adminAuthorization = { Authorization: `Bearer ${adminToken}` };
  const hasPermission = (permission: string) => adminPermissions.includes(permission);
  const canView = (targetPage: Page) => PAGE_PERMISSIONS[targetPage].some((permission) =>
    hasPermission(permission) || (permission.endsWith(":view") && hasPermission(`${permission.split(":")[0]}:manage`))
  ) || targetPage === "My account" || targetPage === "Biography";

  useEffect(() => {
    if (!adminToken) return;
    const verifySession = async () => {
      try {
        const response = await apiFetch("/api/admin/session", {
          headers: { Authorization: `Bearer ${adminToken}` }
        });
        if (!response.ok) throw new Error("Admin session expired");
        const result = await response.json() as { user_id: string; name: string; permissions: string[] };
        setAdminName(result.name);
        setAdminUserId(result.user_id);
        setAdminPermissions(result.permissions);
        setPage((current) => PAGE_PERMISSIONS[current].some((permission) => result.permissions.includes(permission)
          || (permission.endsWith(":view") && result.permissions.includes(`${permission.split(":")[0]}:manage`)))
          ? current : firstPermittedPage(result.permissions));
      } catch {
        sessionStorage.removeItem("shopsmart_admin_token");
        setAdminToken("");
        setAdminUserId("");
        setAdminPermissions([]);
      } finally {
        setSessionChecking(false);
      }
    };
    void verifySession();
  }, [adminToken]);

  useEffect(() => {
    if (!adminToken || sessionChecking) return;
    const load = async () => {
      setError("");
      try {
        const request = (allowed: boolean, endpoint: string) => allowed
          ? apiFetch(endpoint, { headers: adminAuthorization })
          : Promise.resolve(null);
        const [dashboardResponse, productsResponse, ordersResponse, customersResponse, quarantineResponse, inventoryResponse, locationsResponse, supplierFeedResponse, usersResponse, permissionsResponse] = await Promise.all([
          request(hasPermission("dashboard:view") || hasPermission("performance:view"), "/api/admin/dashboard"),
          request(canView("Catalogue"), "/api/admin/products"),
          request(canView("Orders"), "/api/admin/orders"),
          request(canView("Customers"), "/api/admin/customers"),
          request(canView("Data quality"), "/api/admin/data-quality"),
          request(canView("Inventory"), "/api/admin/inventory"),
          request(canView("Inventory"), "/api/admin/inventory/locations"),
          request(canView("Inventory"), "/api/admin/inventory/supplier-exceptions"),
          request(hasPermission("access:manage"), "/api/admin/users"),
          request(hasPermission("access:manage"), "/api/admin/permissions")
        ]);
        const responses = [dashboardResponse, productsResponse, ordersResponse, customersResponse, quarantineResponse, inventoryResponse, locationsResponse, supplierFeedResponse, usersResponse, permissionsResponse]
          .filter((response): response is Response => response !== null);
        if (responses.some((response) => !response.ok)) throw new Error("Some admin data could not be loaded for your permissions");
        if (dashboardResponse) setDashboard(await dashboardResponse.json() as Dashboard);
        if (productsResponse) setProducts(await productsResponse.json() as Product[]);
        if (ordersResponse) setOrders(await ordersResponse.json() as Order[]);
        if (customersResponse) setCustomers(await customersResponse.json() as Customer[]);
        if (quarantineResponse) setQuarantine(await quarantineResponse.json() as QuarantineRecord[]);
        if (inventoryResponse) setInventory(await inventoryResponse.json() as InventoryItem[]);
        if (locationsResponse) setInventoryLocations(await locationsResponse.json() as InventoryLocation[]);
        if (supplierFeedResponse) setSupplierReceiptFeed(await supplierFeedResponse.json() as SupplierReceiptFeed);
        if (usersResponse) setAdminUsers(await usersResponse.json() as AdminUser[]);
        if (permissionsResponse) setPermissionDefinitions(await permissionsResponse.json() as PermissionDefinition[]);
      } catch (caught: unknown) {
        setError(caught instanceof Error ? caught.message : "Admin data unavailable");
      }
    };
    void load();
  }, [adminToken, sessionChecking, adminPermissions]);

  const saveProduct = async () => {
    if (!selectedProduct) return;
    const response = await apiFetch(isAddingProduct ? "/api/admin/products" : `/api/admin/products/${selectedProduct.sku}`, {
      method: isAddingProduct ? "POST" : "PATCH",
      headers: { "Content-Type": "application/json", ...adminAuthorization },
      body: JSON.stringify({
        sku: selectedProduct.sku,
        name: selectedProduct.name,
        category: selectedProduct.category,
        price: selectedProduct.price,
        wasPrice: selectedProduct.wasPrice,
        description: "New ShopSmart product",
        image: selectedProduct.image,
        images: selectedProduct.images ?? [],
        colors: selectedProduct.colors ?? [],
        sizes: selectedProduct.sizes ?? [],
        status: selectedProduct.status,
        gtin: selectedProduct.gtin ?? null
      })
    });
    if (!response.ok) {
      const result = await response.json() as { error?: string };
      setError(result.error ?? (isAddingProduct ? "Product could not be added" : "Product update failed"));
      return;
    }
    const saved = await response.json() as Product;
    setProducts((current) => isAddingProduct ? [...current, saved] : current.map((item) => item.sku === saved.sku ? saved : item));
    setSelectedProduct(null);
    setIsAddingProduct(false);
    setNotice(`${saved.sku} ${isAddingProduct ? "added" : "updated"}. The customer catalogue refreshes within a few seconds.`);
  };

  const startAddingProduct = () => {
    setIsAddingProduct(true);
    setSelectedProduct({
      sku: "",
      name: "",
      category: "Pantry",
      price: 0,
      wasPrice: null,
      image: "/images/hero.jpg",
      status: "Active",
      gtin: null
    });
  };

  const runQualityAction = async (id: string, action: "accept" | "reject" | "replay") => {
    setQualityActionKey(`${id}:${action}`);
    setError("");
    setNotice("");
    try {
      const response = await apiFetch(`/api/admin/data-quality/${encodeURIComponent(id)}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...adminAuthorization },
        body: JSON.stringify({ action })
      });
      const result = await response.json() as (QuarantineRecord & { replayed?: boolean; error?: string });
      if (!response.ok) throw new Error(result.error ?? `Could not ${action} ${id}`);
      setQuarantine((current) => current.map((item) => item.id === result.id ? result : item));
      setNotice(action === "replay" ? `${id} replayed through all gates` : `${id} ${action === "accept" ? "accepted" : "rejected"}`);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : `Could not ${action} ${id}. Check your connection and try again.`);
    } finally {
      setQualityActionKey("");
    }
  };

  const updateOrderStatus = async (orderId: string, status: OrderStatus, collectedBy?: string) => {
    const response = await apiFetch(`/api/admin/orders/${orderId}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...adminAuthorization },
      body: JSON.stringify({ status, collected_by: collectedBy })
    });
    if (!response.ok) {
      const result = await response.json() as { error?: string };
      setError(result.error ?? "Order status update failed");
      return;
    }
    const result = await response.json() as { order: Order; email_notification: { status: "sent" | "not_configured" | "failed" } | null };
    const updated = result.order;
    setOrders((current) => current.map((order) => order.order_id === orderId ? updated : order));
    setCustomers((current) => current.map((customer) => ({
      ...customer,
      orders: customer.orders.map((order) => order.order_id === orderId ? updated : order)
    })));
    setSelectedCustomer((current) => current ? {
      ...current,
      orders: current.orders.map((order) => order.order_id === orderId ? updated : order)
    } : current);
    setOrderUpdateFeedback(orderId, result.email_notification, `${orderId} changed to ${status}`);
  };

  const updateDeliveryDate = async (orderId: string, deliveryDueDate: string) => {
    const response = await apiFetch(`/api/admin/orders/${orderId}/delivery-date`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...adminAuthorization },
      body: JSON.stringify({ delivery_due_date: deliveryDueDate })
    });
    if (!response.ok) {
      const result = await response.json() as { error?: string };
      setError(result.error ?? "Delivery date could not be saved");
      return;
    }
    const result = await response.json() as { order: Order; email_notification: { status: "sent" | "not_configured" | "failed" } | null };
    setOrders((current) => current.map((order) => order.order_id === orderId ? result.order : order));
    setCustomers((current) => current.map((customer) => ({
      ...customer,
      orders: customer.orders.map((order) => order.order_id === orderId ? result.order : order)
    })));
    setSelectedCustomer((current) => current ? {
      ...current,
      orders: current.orders.map((order) => order.order_id === orderId ? result.order : order)
    } : current);
    setOrderUpdateFeedback(orderId, result.email_notification, `Delivery date saved for ${orderId}`);
  };

  const setOrderUpdateFeedback = (orderId: string, emailNotification: { status: "sent" | "not_configured" | "failed" } | null, fallback: string) => {
    if (!emailNotification) {
      setNotice(fallback);
    } else if (emailNotification.status === "sent") {
      setNotice(`${fallback}. Customer email sent.`);
      setError("");
    } else if (emailNotification.status === "not_configured") {
      setNotice(fallback);
      setError("Customer email was not sent. Configure RESEND_API_KEY and SHOPSMART_EMAIL_FROM to enable email delivery.");
    } else {
      setNotice(fallback);
      setError(`The change was saved, but the customer email for ${orderId} could not be sent.`);
    }
  };

  const activeProductCount = useMemo(
    () => products.filter((product) => product.status === "Active").length,
    [products]
  );

  const refreshInventory = async () => {
    const [inventoryResponse, locationsResponse, supplierFeedResponse] = await Promise.all([
      apiFetch("/api/admin/inventory", { headers: adminAuthorization }),
      apiFetch("/api/admin/inventory/locations", { headers: adminAuthorization }),
      apiFetch("/api/admin/inventory/supplier-exceptions", { headers: adminAuthorization })
    ]);
    if (!inventoryResponse.ok || !locationsResponse.ok || !supplierFeedResponse.ok) throw new Error("Inventory could not be refreshed");
    setInventory(await inventoryResponse.json() as InventoryItem[]);
    setInventoryLocations(await locationsResponse.json() as InventoryLocation[]);
    setSupplierReceiptFeed(await supplierFeedResponse.json() as SupplierReceiptFeed);
  };

  const refreshAdminUsers = async () => {
    const [usersResponse, permissionsResponse] = await Promise.all([
      apiFetch("/api/admin/users", { headers: adminAuthorization }),
      apiFetch("/api/admin/permissions", { headers: adminAuthorization })
    ]);
    if (!usersResponse.ok || !permissionsResponse.ok) throw new Error("User access settings could not be refreshed");
    setAdminUsers(await usersResponse.json() as AdminUser[]);
    setPermissionDefinitions(await permissionsResponse.json() as PermissionDefinition[]);
  };

  const logout = () => {
    sessionStorage.removeItem("shopsmart_admin_token");
    setAdminToken("");
    setAdminUserId("");
    setAdminName("");
    setAdminPermissions([]);
    setDemoMode(false);
    setPage("Dashboard");
  };

  if (sessionChecking) {
    return <main className="admin-login-page"><p>Checking admin session…</p></main>;
  }

  if (!adminToken) {
    return <AdminLogin onLogin={(token, userId, name, permissions, demo) => {
      sessionStorage.setItem("shopsmart_admin_token", token);
      setAdminToken(token);
      setAdminUserId(userId);
      setAdminName(name);
      setAdminPermissions(permissions);
      setDemoMode(Boolean(demo));
      setPage(firstPermittedPage(permissions));
    }} />;
  }

  return (
    <div className="admin-shell">
      <aside className="sidebar">
        <div className="brand"><span>S</span><strong>ShopSmart Nexus Admin</strong></div>
        <p className="role">Role · {hasPermission("access:manage") ? "System administrator" : "Staff user"}</p>
        <nav aria-label="Admin navigation">
        {PAGE_ORDER.filter(canView).map((item) => (
            <button className={page === item ? "active" : ""} key={item} onClick={() => setPage(item)}>
              {item}
            </button>
          ))}
        </nav>
        <div className="region">African region · live</div>
        <a className="storefront-link" href={ STOREFRONT_URL } target="_blank" rel="noreferrer">
          Storefront · 5183 <span>↗</span>
        </a>
      </aside>

      <main>
        <header className="page-header">
          <div><p>ShopSmart operations</p><h1>{page}</h1></div>
          <div className="header-actions">
            <span className="port-badge">Admin · 5184</span>
            <a className="header-storefront-link" href={STOREFRONT_URL} target="_blank" rel="noreferrer">Storefront · 5183 ↗</a>
            <button className="avatar" aria-label={`Signed in as ${adminName || "Administrator"}`} onClick={logout} title="Sign out">{(adminName || "Administrator").split(" ").map((word) => word[0]).join("").slice(0, 2)}</button>
          </div>
        </header>
        {notice && <div role="status" className="notice">{notice}<button onClick={() => setNotice("")}>×</button></div>}
        {error && <div role="alert" className="error">{error}</div>}
        {demoMode && <div role="status" className="demo-banner"><strong>Demo mode · read-only</strong><span>You can browse and click, but changes are disabled.</span><button onClick={() => void logout()}>Exit demo</button></div>}

        {!PAGE_ORDER.some((targetPage) => targetPage !== "My account" && canView(targetPage)) && <article className="panel access-denied"><h2>No admin sections assigned</h2><p>Ask a system administrator to grant the permissions required for your role.</p></article>}

        {page === "Biography" && (
          <article className="panel biography-view">
            {/* Biography page header */}
            <div className="panel-heading"><div><h2>Developer Biography</h2><p>About the architect behind ShopSmart Nexus™</p></div></div>
            {/* Tatenda Namasasu profile picture */}
            <div className="developer-image-section">
              <img className="developer-photo" src="/images/Tatenda.jpg" alt="Tatenda Namasasu" />
            </div>
            <div className="biography-content">
              <h3>About the Architect</h3>
              <p>ShopSmart Nexus™ was designed and engineered by Tatenda Namasasu, a Data &amp; Full-Stack Platform Engineer holding an MBA in Strategic Leadership and a Business Management and Information Technology Honours degree.</p>
              <p>Built around a "shift-left" data governance philosophy, ShopSmart Nexus™ demonstrates how strategic business thinking, clean software engineering, and modern cloud data architecture come together to make data trustworthy from the moment it is created.</p>
              <h4>How ShopSmart Nexus™ Works (End-to-End Architecture)</h4>
              <ul>
                <li><strong>Upstream Governance &amp; Operational Interfaces (React &amp; Node.js):</strong> Both the ShopSmart Nexus™ customer storefront and the administrative control plane enforce strict input validation, standardized date/time formats, and schema rules at the point of entry—preventing malformed records before they reach storage.</li>
                <li><strong>Transactional Data Layer (Relational &amp; NoSQL Storage):</strong> Core ordering and inventory services operate on structured, constraint-enforced data models designed for transactional integrity, fast catalog pagination, and seamless Change Data Capture (CDC).</li>
                <li><strong>Automated Cloud Ingestion &amp; Medallion Lakehouse (Azure &amp; Databricks):</strong> Operational changes flow via scheduled CDC pipelines into a governed Bronze, Silver, and Gold Delta Lake architecture on Databricks, orchestrated declaratively using Databricks Asset Bundles (YAML).</li>
                <li><strong>Centralized Lineage &amp; Compliance (Unity Catalog):</strong> Every dataset is governed end-to-end through Databricks Unity Catalog, providing centralized access control, audit-ready lineage, and reliable Gold-layer metrics for executive reporting.</li>
              </ul>
            </div>
          </article>
        )}
        {page === "Dashboard" && dashboard && (
          <DashboardView dashboard={dashboard} openDataQuality={() => setPage("Data quality")} />
        )}
        {page === "Performance" && dashboard && (
          <PerformanceView dashboard={dashboard} />
        )}
        {page === "Catalogue" && (
          <CatalogueView
            products={products}
            activeCount={activeProductCount}
            canManage={hasPermission("catalogue:manage")}
            adminToken={adminToken}
            selectedProduct={selectedProduct}
            setSelectedProduct={setSelectedProduct}
            saveProduct={() => void saveProduct()}
            startAddingProduct={startAddingProduct}
            isAdding={isAddingProduct}
            cancelProduct={() => {
              setSelectedProduct(null);
              setIsAddingProduct(false);
            }}
          />
        )}
        {page === "Inventory" && (
          <InventoryView
            items={inventory}
            locations={inventoryLocations}
            supplierReceiptFeed={supplierReceiptFeed}
            adminToken={adminToken}
            canManage={hasPermission("inventory:manage")}
            refreshInventory={refreshInventory}
            onNotice={setNotice}
            onError={setError}
          />
        )}
        {page === "Orders" && (
          <OrdersView orders={orders} selectedOrder={selectedOrder} setSelectedOrder={setSelectedOrder} adminToken={adminToken} />
        )}
        {page === "Customers" && (
          <CustomersView
            customers={customers}
            selectedCustomer={selectedCustomer}
            setSelectedCustomer={setSelectedCustomer}
            updateOrderStatus={(orderId, status, collectedBy) => void updateOrderStatus(orderId, status, collectedBy)}
            updateDeliveryDate={(orderId, dueDate) => void updateDeliveryDate(orderId, dueDate)}
            adminToken={adminToken}
            canManage={hasPermission("customers:manage") || hasPermission("orders:manage")}
          />
        )}
        {page === "Support" && (
          <SupportView
            adminToken={adminToken}
            canReply={hasPermission("support:reply")}
            onError={setError}
            onNotice={setNotice}
          />
        )}
        {page === "CRM" && (
          <CrmView
            adminToken={adminToken}
            adminUserId={adminUserId}
            canReply={hasPermission("support:reply")}
            canManage={hasPermission("access:manage")}
            onError={setError}
            onNotice={setNotice}
          />
        )}
        {page === "Requests" && (
          <RequestsView adminToken={adminToken} canManage={hasPermission("support:reply")} onError={setError} onNotice={setNotice} />
        )}
        {page === "AI Agent" && (
          <AiAgentView adminToken={adminToken} onError={setError} onNotice={setNotice} readOnly={demoMode} />
        )}
        {page === "Data quality" && (
          <DataQualityView records={quarantine} dashboard={dashboard} canManage={hasPermission("data_quality:manage")} busyAction={qualityActionKey} runAction={(id, action) => void runQualityAction(id, action)} />
        )}
        {page === "Users" && hasPermission("access:manage") && (
          <AccessControlView users={adminUsers} permissions={permissionDefinitions} adminToken={adminToken} currentUserId={adminUserId} refreshUsers={refreshAdminUsers} onNotice={setNotice} onError={setError} />
        )}
        {page === "My account" && (
          <MyAccountView adminToken={adminToken} adminName={adminName} onNotice={setNotice} onError={setError} readOnly={demoMode} />
        )}
      </main>
    </div>
  );
}

function RequestsView({
  adminToken,
  canManage,
  onError,
  onNotice
}: {
  adminToken: string;
  canManage: boolean;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const [requests, setRequests] = useState<PrivacyRequest[]>([]);
  const [filter, setFilter] = useState<"all" | PrivacyRequest["status"]>("all");
  const [page, setPage] = useState(1);

  const loadRequests = async () => {
    try {
      const response = await apiFetch("/api/admin/privacy-requests", {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      if (!response.ok) throw new Error("Requests could not be loaded");
      setRequests(await response.json() as PrivacyRequest[]);
    } catch (caught: unknown) {
      onError(caught instanceof Error ? caught.message : "Requests unavailable");
    }
  };

  useEffect(() => { void loadRequests(); }, [adminToken]);

  const updateStatus = async (requestId: string, status: PrivacyRequest["status"]) => {
    if (!canManage) return;
    try {
      const response = await apiFetch(`/api/admin/privacy-requests/${requestId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ status })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Request could not be updated");
      await loadRequests();
      onNotice("Privacy request updated.");
      onError("");
    } catch (caught: unknown) {
      onError(caught instanceof Error ? caught.message : "Request could not be updated");
    }
  };

  const visibleRequests = requests.filter((request) => filter === "all" || request.status === filter);
  const totalPages = Math.max(1, Math.ceil(visibleRequests.length / ADMIN_PAGE_SIZE));
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);
  const safePage = Math.min(page, totalPages);
  const pageRequests = visibleRequests.slice((safePage - 1) * ADMIN_PAGE_SIZE, safePage * ADMIN_PAGE_SIZE);

  return (
    <section className="requests-workspace">
      <article className="panel">
        <div className="panel-heading"><div><h2>Privacy requests</h2><p>Access, correction and deletion requests.</p></div></div>
        <label className="support-filter">Show requests
          <select value={filter} onChange={(event) => { setFilter(event.target.value as typeof filter); setPage(1); }}>
            <option value="all">All</option>
            <option value="received">Received</option>
            <option value="in_review">In review</option>
            <option value="completed">Completed</option>
            <option value="rejected">Rejected</option>
          </select>
        </label>
        <div className="requests-table">
          {pageRequests.map((request) => (
            <div className="request-row" key={request.request_id}>
              <div><strong>{request.request_type}</strong><small>{request.customer_id}</small><small>{request.email}</small></div>
              <time>{new Date(request.created_at).toLocaleString("en-ZA")}</time>
              {canManage ? (
                <select value={request.status} onChange={(event) => void updateStatus(request.request_id, event.target.value as PrivacyRequest["status"])}>
                  <option value="received">Received</option>
                  <option value="in_review">In review</option>
                  <option value="completed">Completed</option>
                  <option value="rejected">Rejected</option>
                </select>
              ) : <span className="status-label">{request.status}</span>}
            </div>
          ))}
          {visibleRequests.length === 0 && <p className="empty-state">No requests in this view.</p>}
        </div>
        <Pagination page={safePage} totalPages={totalPages} total={visibleRequests.length} onPageChange={setPage} />
      </article>
    </section>
  );
}

interface CrmCase {
  case_id: string;
  customer_ref: string | null;
  customer_verified: boolean;
  order_id: string | null;
  contact_channel: string;
  category: string;
  priority: "URGENT" | "HIGH" | "NORMAL" | "LOW";
  status: "NEW" | "OPEN" | "PENDING_CUSTOMER" | "ESCALATED" | "RESOLVED" | "CLOSED";
  team: string | null;
  owner_user_id: string | null;
  opened_timestamp: string;
  first_response_due_timestamp: string;
  due_timestamp: string;
  first_response_timestamp: string | null;
  resolved_timestamp: string | null;
  paused_duration_seconds: number;
  reopen_count: number;
  root_cause?: string | null;
  method?: string | null;
  outcome?: string | null;
  preventable?: string | null;
  improvement_code?: string | null;
}

interface CrmUser {
  user_id: string;
  email: string;
  display_name: string;
  role: string;
  team: string | null;
  is_active: boolean;
}

interface CrmTimeline {
  assignments: Array<Record<string, unknown>>;
  statuses: Array<Record<string, unknown>>;
  interactions: Array<Record<string, unknown>>;
}

interface CrmWeaknessDashboard {
  summary: {
    totalCases: number;
    resolvedCases: number;
    reopenedCases: number;
    overdueCases: number;
    reopenRate: number;
    slaAttainment: number;
    averageResolutionHours: number;
  };
  rootCauses: Array<{ rootCause: string; volume: number; preventableCount: number }>;
  categories: Array<{ category: string; volume: number }>;
  methods: Array<{ method: string; volume: number; unsolvedCount: number }>;
  surveys: {
    responseCount: number;
    averageRating: number;
    averageEffort: number;
    averageNps: number;
  };
}

interface CrmDataQuality {
  reconciliation: Record<string, number>;
  checks: Array<{ rule: string; status: "PASS" | "FAIL"; severity: string; detail: string }>;
}

function CrmView({
  adminToken,
  adminUserId,
  canReply,
  canManage,
  onError,
  onNotice
}: {
  adminToken: string;
  adminUserId: string;
  canReply: boolean;
  canManage: boolean;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const [cases, setCases] = useState<CrmCase[]>([]);
  const [users, setUsers] = useState<CrmUser[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<CrmCase | null>(null);
  const [timeline, setTimeline] = useState<CrmTimeline>({ assignments: [], statuses: [], interactions: [] });
  const [weaknesses, setWeaknesses] = useState<CrmWeaknessDashboard | null>(null);
  const [dataQuality, setDataQuality] = useState<CrmDataQuality | null>(null);
  const [privacyRequests, setPrivacyRequests] = useState<CrmPrivacyRequest[]>([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [query, setQuery] = useState("");
  const [reply, setReply] = useState("");
  const [queueView, setQueueView] = useState<"mine" | "team" | "all">("mine");
  const [resolution, setResolution] = useState({
    root_cause: "OTHER",
    method: "INFORMATION_GIVEN",
    outcome: "SOLVED",
    preventable: "NO",
    improvement_code: ""
  });
  const [loading, setLoading] = useState(false);

  const headers = { Authorization: `Bearer ${adminToken}` };

  const loadCases = async () => {
    try {
      const params = new URLSearchParams({ limit: "200" });
      if (statusFilter) params.set("status", statusFilter);
      if (query.trim()) params.set("q", query.trim());
      if (queueView === "mine" && adminUserId) params.set("owner", adminUserId);
      const response = await apiFetch(`/api/v1/cases?${params}`, { headers });
      if (!response.ok) throw new Error("CRM cases could not be loaded");
      const result = await response.json() as { cases: CrmCase[] };
      setCases(result.cases);
      setSelectedId((current) => result.cases.some((item) => item.case_id === current) ? current : result.cases[0]?.case_id ?? "");
    } catch (caught: unknown) {
      onError(caught instanceof Error ? caught.message : "CRM unavailable");
    }
  };

  const loadDetail = async (caseId: string) => {
    if (!caseId) {
      setDetail(null);
      setTimeline({ assignments: [], statuses: [], interactions: [] });
      return;
    }
    try {
      const [caseResponse, timelineResponse] = await Promise.all([
        apiFetch(`/api/v1/cases/${caseId}`, { headers }),
        apiFetch(`/api/v1/cases/${caseId}/timeline`, { headers })
      ]);
      if (!caseResponse.ok || !timelineResponse.ok) throw new Error("CRM case could not be loaded");
      setDetail(await caseResponse.json() as CrmCase);
      setTimeline(await timelineResponse.json() as CrmTimeline);
    } catch (caught: unknown) {
      onError(caught instanceof Error ? caught.message : "CRM case unavailable");
    }
  };

  useEffect(() => {
    void loadCases();
    const timer = window.setInterval(() => void loadCases(), 15000);
    return () => window.clearInterval(timer);
  }, [adminToken, adminUserId, statusFilter, queueView, query]);

  useEffect(() => {
    void loadDetail(selectedId);
  }, [adminToken, selectedId]);

  useEffect(() => {
    if (!canReply) return;
    void apiFetch("/api/v1/users", { headers })
      .then(async (response) => {
        if (!response.ok) return;
        setUsers(await response.json() as CrmUser[]);
      });
  }, [adminToken, canReply]);

  useEffect(() => {
    const loadR2 = async () => {
      const [weaknessResponse, dqResponse, privacyResponse] = await Promise.all([
        apiFetch("/api/v1/crm/weaknesses", { headers }),
        apiFetch("/api/v1/crm/dq", { headers }),
        apiFetch("/api/v1/privacy/requests", { headers })
      ]);
      if (weaknessResponse.ok) setWeaknesses(await weaknessResponse.json() as CrmWeaknessDashboard);
      if (dqResponse.ok) setDataQuality(await dqResponse.json() as CrmDataQuality);
      if (privacyResponse.ok) setPrivacyRequests(await privacyResponse.json() as CrmPrivacyRequest[]);
    };
    void loadR2();
    const timer = window.setInterval(() => void loadR2(), 30000);
    return () => window.clearInterval(timer);
  }, [adminToken]);

  const postCaseAction = async (path: string, body: object, notice: string) => {
    setLoading(true);
    try {
      const response = await apiFetch(path, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      const result = await response.json() as { error?: string; detail?: string };
      if (!response.ok) throw new Error(result.detail ?? result.error ?? "CRM action failed");
      await Promise.all([loadCases(), loadDetail(selectedId)]);
      onNotice(notice);
      onError("");
    } catch (caught: unknown) {
      onError(caught instanceof Error ? caught.message : "CRM action failed");
    } finally {
      setLoading(false);
    }
  };

  const selected = detail ?? cases.find((item) => item.case_id === selectedId) ?? null;
  const overdue = selected ? new Date(selected.due_timestamp).getTime() < Date.now()
    && ["NEW", "OPEN", "PENDING_CUSTOMER", "ESCALATED"].includes(selected.status) : false;

  return (
    <section className="crm-workspace">
      <article className="panel crm-list">
        <div className="panel-heading"><div><h2>CRM cases</h2><p>PostgreSQL CRM cases with live SQLite support-chat synchronization.</p></div></div>
        <div className="crm-filters">
          <label>Queue<select value={queueView} onChange={(event) => setQueueView(event.target.value as "mine" | "team" | "all")}>
            <option value="mine">My assigned cases</option>
            {canManage && <option value="all">All cases</option>}
          </select></label>
          <label>Search customer<input value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void loadCases(); }} placeholder="Customer reference" /></label>
          <label>Status<select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
            <option value="">All</option>
            {["NEW", "OPEN", "PENDING_CUSTOMER", "ESCALATED", "RESOLVED", "CLOSED"].map((status) => <option key={status} value={status}>{status.replace("_", " ")}</option>)}
          </select></label>
        </div>
        <div className="crm-case-list">
          {cases.map((crmCase) => (
            <button key={crmCase.case_id} className={selectedId === crmCase.case_id ? "selected" : ""} onClick={() => setSelectedId(crmCase.case_id)}>
              <span><strong>{crmCase.case_id.slice(0, 8)}</strong><small className={`crm-status ${crmCase.status.toLowerCase()}`}>{crmCase.status.replace("_", " ")}</small></span>
              <small>{crmCase.category.replace("_", " ")} · {crmCase.priority}</small>
              <small>{crmCase.customer_ref ?? "Unverified contact"}</small>
              <time>{new Date(crmCase.opened_timestamp).toLocaleString("en-ZA")}</time>
            </button>
          ))}
          {cases.length === 0 && <p className="empty-state">No CRM cases match this view.</p>}
        </div>
      </article>

      <article className="panel crm-detail">
        {!selected ? <div className="support-empty"><h2>Select a CRM case</h2><p>The operational timeline and resolution controls will appear here.</p></div> : <>
          <header className="crm-detail-heading">
            <div><p className="eyebrow">Case {selected.case_id}</p><h2>{selected.category.replace("_", " ")}</h2></div>
            <span className={`crm-status ${selected.status.toLowerCase()}`}>{selected.status.replace("_", " ")}</span>
          </header>
          <div className="crm-sla-grid">
            <div><small>Priority</small><strong>{selected.priority}</strong></div>
            <div><small>First response due</small><strong>{new Date(selected.first_response_due_timestamp).toLocaleString("en-ZA")}</strong></div>
            <div><small>Resolution due</small><strong className={overdue ? "overdue" : ""}>{new Date(selected.due_timestamp).toLocaleString("en-ZA")}</strong></div>
            <div><small>Owner</small><strong>{users.find((user) => user.user_id === selected.owner_user_id)?.display_name ?? "Unassigned"}</strong></div>
          </div>

          {weaknesses && (
            <section className="crm-r2">
              <div className="panel-heading"><div><h3>R2 weakness dashboard</h3><p>Operational measures from CRM resolution records.</p></div></div>
              <div className="crm-r2-kpis">
                <div><small>SLA attainment</small><strong>{weaknesses.summary.slaAttainment}%</strong></div>
                <div><small>Reopen rate</small><strong>{weaknesses.summary.reopenRate}%</strong></div>
                <div><small>Average resolution</small><strong>{weaknesses.summary.averageResolutionHours}h</strong></div>
                <div><small>CSAT</small><strong>{weaknesses.surveys.averageRating}/5</strong></div>
                <div><small>Customer effort</small><strong>{weaknesses.surveys.averageEffort}/5</strong></div>
                <div><small>NPS</small><strong>{weaknesses.surveys.averageNps}</strong></div>
              </div>
              <div className="crm-r2-grid">
                <article>
                  <h4>Top root causes</h4>
                  {weaknesses.rootCauses.slice(0, 5).map((item) => (
                    <div key={item.rootCause}><span>{item.rootCause}</span><strong>{item.volume}</strong><small>{item.preventableCount} preventable</small></div>
                  ))}
                  {weaknesses.rootCauses.length === 0 && <p className="empty-state">No resolution records yet.</p>}
                </article>
                <article>
                  <h4>Unsolved methods</h4>
                  {weaknesses.methods.map((item) => (
                    <div key={item.method}><span>{item.method}</span><strong>{item.unsolvedCount}/{item.volume}</strong></div>
                  ))}
                  {weaknesses.methods.length === 0 && <p className="empty-state">No resolution records yet.</p>}
                </article>
              </div>
            </section>
          )}

          {dataQuality && (
            <section className="crm-dq">
              <h3>Daily CRM reconciliation</h3>
              <div className="crm-dq-counts">
                {Object.entries(dataQuality.reconciliation).map(([name, value]) => (
                  <div key={name}><small>{name.replace("_", " ")}</small><strong>{value}</strong></div>
                ))}
              </div>
              <div className="crm-dq-checks">
                {dataQuality.checks.map((check) => (
                  <div key={`${check.rule}-${check.detail}`}>
                    <strong className={check.status === "PASS" ? "pass" : "fail"}>{check.status}</strong>
                    <span>{check.rule} · {check.severity}</span>
                    <small>{check.detail}</small>
                  </div>
                ))}
              </div>
            </section>
          )}

          {privacyRequests.length > 0 && (
            <section className="crm-privacy">
              <h3>R3 privacy requests</h3>
              <div className="crm-privacy-list">
                {privacyRequests.map((privacyRequest) => (
                  <article key={privacyRequest.request_id}>
                    <div><strong>{privacyRequest.request_type}</strong><span>{privacyRequest.status}</span></div>
                    <small>{privacyRequest.customer_ref ?? "No customer reference"} · due {new Date(privacyRequest.due_at).toLocaleString("en-ZA")}</small>
                    {canReply && privacyRequest.status !== "COMPLETED" && (
                      <div className="crm-privacy-actions">
                        {!privacyRequest.identity_verified && (
                          <button type="button" onClick={() => {
                            const evidence = window.prompt("Identity verification evidence");
                            if (!evidence) return;
                            void postCaseAction(
                              `/api/v1/privacy/requests/${privacyRequest.request_id}/verify`,
                              { evidence },
                              "Identity verified."
                            );
                          }}>Verify identity</button>
                        )}
                        {privacyRequest.identity_verified && privacyRequest.request_type !== "DELETION" && (
                          <button type="button" onClick={() => {
                            const exportUrl = privacyRequest.request_type === "ACCESS"
                              ? window.prompt("Restricted export URL")
                              : "";
                            if (privacyRequest.request_type === "ACCESS" && !exportUrl) return;
                            const sha256 = privacyRequest.request_type === "ACCESS"
                              ? window.prompt("Export SHA-256")
                              : "";
                            if (privacyRequest.request_type === "ACCESS" && (!sha256 || !/^[a-f0-9]{64}$/i.test(sha256))) return;
                            void postCaseAction(
                              `/api/v1/privacy/requests/${privacyRequest.request_id}/complete`,
                              exportUrl ? { export_url: exportUrl, sha256 } : {},
                              "Privacy request completed."
                            );
                          }}>Complete request</button>
                        )}
                        {privacyRequest.identity_verified && privacyRequest.request_type === "DELETION" && (
                          <>
                            <button type="button" onClick={() => {
                              const evidence = window.prompt("Deletion approval evidence");
                              if (!evidence) return;
                              void postCaseAction(
                                `/api/v1/privacy/requests/${privacyRequest.request_id}/deletion/approve`,
                                { evidence },
                                "Deletion approved."
                              );
                            }}>Approve deletion</button>
                            <button type="button" onClick={() => {
                              const evidence = window.prompt("Deletion execution evidence");
                              if (!evidence) return;
                              void postCaseAction(
                                `/api/v1/privacy/requests/${privacyRequest.request_id}/deletion/execute`,
                                { evidence },
                                "Deletion executed."
                              );
                            }}>Execute deletion</button>
                          </>
                        )}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </section>
          )}

          {canReply && <>
            <div className="crm-actions">
              <label>Assign owner<select defaultValue="" onChange={(event) => {
                const user = users.find((item) => item.user_id === event.target.value);
                if (user) void postCaseAction(`/api/v1/cases/${selected.case_id}/assignments`, { user_id: user.user_id, reason: "Assigned from CRM workspace" }, "Case assigned.");
              }}>
                <option value="" disabled>Choose owner</option>
                {users.map((user) => <option key={user.user_id} value={user.user_id}>{user.display_name}</option>)}
              </select></label>
              <label>Transition<select value="" onChange={(event) => {
                if (event.target.value) void postCaseAction(`/api/v1/cases/${selected.case_id}/transitions`, { to_status: event.target.value }, "Case status updated.");
              }}>
                <option value="" disabled>Change status</option>
                {["OPEN", "PENDING_CUSTOMER", "ESCALATED", "CLOSED"].map((status) => <option key={status} value={status}>{status.replace("_", " ")}</option>)}
              </select></label>
            </div>

            <form className="crm-interaction" onSubmit={(event) => {
              event.preventDefault();
              if (!reply.trim()) return;
              void postCaseAction(`/api/v1/cases/${selected.case_id}/interactions`, { interaction_type: "MESSAGE", direction: "OUTBOUND", contact_channel: selected.contact_channel, body: reply }, "Interaction logged.");
              setReply("");
            }}>
              <label htmlFor="crm-reply">Internal or customer reply</label>
              <textarea id="crm-reply" value={reply} onChange={(event) => setReply(event.target.value)} rows={3} maxLength={4000} />
              <button className="primary" type="submit" disabled={loading || !reply.trim()}>Log interaction</button>
            </form>

            {selected.status !== "RESOLVED" && selected.status !== "CLOSED" && (
              <form className="crm-resolution" onSubmit={(event) => {
                event.preventDefault();
                void postCaseAction(`/api/v1/cases/${selected.case_id}/resolution`, resolution, "Resolution recorded.");
              }}>
                <h3>Resolution record</h3>
                <div>
                  <label>Root cause<select value={resolution.root_cause} onChange={(event) => setResolution({ ...resolution, root_cause: event.target.value })}>
                    {["PRODUCT", "STOCK", "PRICING", "DELIVERY", "PAYMENT", "SYSTEM", "STAFF_PROCESS", "SUPPLIER", "CUSTOMER_MISUNDERSTANDING", "OTHER"].map((value) => <option key={value}>{value}</option>)}
                  </select></label>
                  <label>Method<select value={resolution.method} onChange={(event) => setResolution({ ...resolution, method: event.target.value })}>
                    {["REPLACEMENT", "REFUND", "REDELIVERY", "ACCOUNT_OR_DATA_CORRECTION", "INFORMATION_GIVEN", "TECHNICAL_FIX", "ESCALATION_TO_SUPPLIER", "GOODWILL_CREDIT", "OTHER"].map((value) => <option key={value}>{value}</option>)}
                  </select></label>
                  <label>Outcome<select value={resolution.outcome} onChange={(event) => setResolution({ ...resolution, outcome: event.target.value })}>
                    {["SOLVED", "PARTLY_SOLVED", "NOT_SOLVED"].map((value) => <option key={value}>{value}</option>)}
                  </select></label>
                  <label>Preventable<select value={resolution.preventable} onChange={(event) => setResolution({ ...resolution, preventable: event.target.value })}>
                    {["YES", "NO", "UNSURE"].map((value) => <option key={value}>{value}</option>)}
                  </select></label>
                </div>
                <label>Improvement code<input value={resolution.improvement_code} onChange={(event) => setResolution({ ...resolution, improvement_code: event.target.value })} placeholder="Optional code" /></label>
                <button className="primary" type="submit" disabled={loading}>Resolve case</button>
              </form>
            )}
          </>}

          <div className="crm-timeline">
            <h3>Timeline</h3>
            {[...timeline.statuses.map((item) => ({ kind: "Status", at: item.changed_at, text: `${item.from_status ?? "Created"} → ${item.to_status}` })),
              ...timeline.assignments.map((item) => ({ kind: "Assignment", at: item.changed_at, text: `Owner reassigned · ${item.reason_code}` })),
              ...timeline.interactions.map((item) => ({ kind: "Interaction", at: item.created_at, text: String(item.body ?? item.interaction_type) }))]
              .sort((a, b) => new Date(String(b.at)).getTime() - new Date(String(a.at)).getTime())
              .map((item, index) => <article key={`${item.kind}-${index}`}><small>{item.kind} · {item.at ? new Date(String(item.at)).toLocaleString("en-ZA") : ""}</small><p>{item.text}</p></article>)}
          </div>
        </>}
      </article>
    </section>
  );
}

function SupportView({
  adminToken,
  canReply,
  onError,
  onNotice
}: {
  adminToken: string;
  canReply: boolean;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
}) {
  const [filter, setFilter] = useState<"open" | "resolved" | "all">("open");
  const [conversations, setConversations] = useState<SupportConversation[]>([]);
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState("");
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);

  const loadInbox = async () => {
    try {
      const response = await apiFetch(`/api/admin/support/conversations?status=${filter}`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      if (!response.ok) throw new Error("Support inbox could not be loaded");
      const items = await response.json() as SupportConversation[];
      setConversations(items);
      setSelectedId((current) => items.some((item) => item.conversation_id === current) ? current : items[0]?.conversation_id ?? "");
    } catch (caught: unknown) {
      onError(caught instanceof Error ? caught.message : "Support inbox unavailable");
    }
  };

  const loadThread = async (conversationId: string) => {
    if (!conversationId) { setMessages([]); return; }
    try {
      const response = await apiFetch(`/api/admin/support/conversations/${conversationId}`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      if (!response.ok) throw new Error("Conversation could not be loaded");
      const result = await response.json() as { messages: SupportMessage[] };
      setMessages(result.messages);
    } catch (caught: unknown) {
      onError(caught instanceof Error ? caught.message : "Conversation unavailable");
    }
  };

  useEffect(() => {
    void loadInbox();
    const timer = window.setInterval(() => void loadInbox(), 15000);
    return () => window.clearInterval(timer);
  }, [adminToken, filter]);

  useEffect(() => {
    void loadThread(selectedId);
    const timer = selectedId ? window.setInterval(() => void loadThread(selectedId), 10000) : undefined;
    return () => { if (timer) window.clearInterval(timer); };
  }, [adminToken, selectedId]);

  const sendReply = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedId || !draft.trim()) return;
    setLoading(true);
    try {
      const response = await apiFetch(`/api/admin/support/conversations/${selectedId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ message: draft })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Reply could not be sent");
      setDraft("");
      await Promise.all([loadThread(selectedId), loadInbox()]);
      onNotice("Your reply was sent.");
      onError("");
    } catch (caught: unknown) {
      onError(caught instanceof Error ? caught.message : "Reply could not be sent");
    } finally {
      setLoading(false);
    }
  };

  const updateConversation = async (patch: {
    status?: "open" | "resolved";
    lifecycle_status?: SupportConversation["lifecycle_status"];
    category?: SupportConversation["category"];
    priority?: SupportConversation["priority"];
    assign_to_me?: boolean;
  }) => {
    if (!selectedId) return;
    const response = await apiFetch(`/api/admin/support/conversations/${selectedId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify(patch)
    });
    const result = await response.json() as { error?: string };
    if (!response.ok) {
      onError(result.error ?? "Conversation could not be updated");
      return;
    }
    await loadInbox();
    onNotice(patch.status ? `Conversation marked ${patch.status}.` : "Conversation assigned to you.");
    onError("");
  };

  const selected = conversations.find((conversation) => conversation.conversation_id === selectedId);
  const totalPages = Math.max(1, Math.ceil(conversations.length / ADMIN_PAGE_SIZE));
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);
  const safePage = Math.min(page, totalPages);
  const pageConversations = conversations.slice((safePage - 1) * ADMIN_PAGE_SIZE, safePage * ADMIN_PAGE_SIZE);

  return (
    <section className="support-workspace">
      <article className="panel support-inbox">
        <div className="panel-heading"><div><h2>Customer conversations</h2><p>Open cases are shown first and refresh automatically.</p></div></div>
        <label className="support-filter">Show conversations<select value={filter} onChange={(event) => { setFilter(event.target.value as typeof filter); setPage(1); }}><option value="open">Open</option><option value="resolved">Resolved</option><option value="all">All</option></select></label>
        <div className="support-conversation-list">
          {pageConversations.map((conversation) => (
            <button key={conversation.conversation_id} className={selectedId === conversation.conversation_id ? "selected" : ""} onClick={() => setSelectedId(conversation.conversation_id)}>
              <span className="support-conversation-heading"><strong>{conversation.customer_name}</strong><small className={`support-status ${conversation.status}`}>{conversation.status}</small></span>
              <small>{conversation.customer_email}</small>
              <small>{conversation.priority} · {conversation.category.replace("_", " ")}</small>
              <span className="support-preview">{conversation.last_message || "No messages yet"}</span>
              <small>{new Date(conversation.updated_at).toLocaleString("en-ZA")}</small>
            </button>
          ))}
          {conversations.length === 0 && <p className="empty-state">No conversations in this view.</p>}
        </div>
        <Pagination page={safePage} totalPages={totalPages} total={conversations.length} onPageChange={setPage} />
      </article>
      <article className="panel support-thread">
        {!selected ? <div className="support-empty"><h2>Select a conversation</h2><p>New customer chats will appear in the inbox.</p></div> : <>
          <header className="support-thread-heading">
            <div><p className="eyebrow">{selected.conversation_id.slice(0, 8)}</p><h2>{selected.customer_name}</h2><a href={`mailto:${selected.customer_email}`}>{selected.customer_email}</a></div>
            <div className="support-thread-actions">
              {canReply && <button type="button" onClick={() => void updateConversation({ assign_to_me: true })}>Assign to me</button>}
              {canReply && <button type="button" onClick={() => void updateConversation({ status: selected.status === "open" ? "resolved" : "open" })}>{selected.status === "open" ? "Resolve" : "Reopen"}</button>}
            </div>
          </header>
          {canReply && <div className="support-case-fields">
            <label>Lifecycle<select value={selected.lifecycle_status} onChange={(event) => void updateConversation({ lifecycle_status: event.target.value as SupportConversation["lifecycle_status"] })}>
              {["New", "Open", "Pending customer", "Escalated", "Resolved", "Closed"].map((value) => <option key={value}>{value}</option>)}
            </select></label>
            <label>Category<select value={selected.category} onChange={(event) => void updateConversation({ category: event.target.value as SupportConversation["category"] })}>
              <option value="general">General</option>
              <option value="payment_issue">Payment issue</option>
              <option value="privacy_complaint">Privacy complaint</option>
              <option value="return_refund">Return / refund</option>
            </select></label>
            <label>Priority<select value={selected.priority} onChange={(event) => void updateConversation({ priority: event.target.value as SupportConversation["priority"] })}>
              {["Urgent", "High", "Normal", "Low"].map((value) => <option key={value}>{value}</option>)}
            </select></label>
          </div>}
          <div className="support-message-list" aria-live="polite">
            {messages.map((message) => <article key={message.message_id} className={`support-message ${message.sender_type}`}>
              <div><strong>{message.sender_name}</strong><time>{new Date(message.created_at).toLocaleString("en-ZA")}</time></div>
              <p>{message.body}</p>
            </article>)}
          </div>
          {canReply ? <form className="support-reply-form" onSubmit={(event) => void sendReply(event)}>
            <label htmlFor="support-reply">Reply to {selected.customer_name}</label>
            <textarea id="support-reply" value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={2000} rows={3} placeholder="Write a helpful reply…" required />
            <button className="primary" type="submit" disabled={loading || !draft.trim()}>{loading ? "Sending…" : "Send reply"}</button>
          </form> : <p className="support-readonly-note">You have read-only access to support conversations.</p>}
        </>}
      </article>
    </section>
  );
}

function AiAgentView({ adminToken, onError, onNotice, readOnly }: { adminToken: string; onError: (message: string) => void; onNotice: (message: string) => void; readOnly: boolean }) {
  const [config, setConfig] = useState<AiAgentConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testQuery, setTestQuery] = useState("");
  const [testResponse, setTestResponse] = useState("");

  useEffect(() => {
    void apiFetch("/api/admin/ai-agent", { headers: { Authorization: `Bearer ${adminToken}` } })
      .then((r) => r.ok ? r.json() as Promise<AiAgentConfig> : null)
      .then((data) => data && setConfig(data))
      .catch(() => onError("Failed to load AI agent config"));
  }, [adminToken]);

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!config) return;
    setSaving(true);
    onError("");
    try {
      const response = await apiFetch("/api/admin/ai-agent", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify(config)
      });
      if (!response.ok) throw new Error("Failed to save AI agent config");
      const saved = await response.json() as AiAgentConfig;
      setConfig(saved);
      onNotice("AI agent configuration saved");
    } catch (caught: unknown) {
      onError(caught instanceof Error ? caught.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    if (!testQuery.trim()) return;
    setTesting(true);
    setTestResponse("");
    try {
      const response = await apiFetch("/api/admin/ai-agent/test", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ message: testQuery })
      });
      const result = await response.json() as { response?: string; error?: string };
      setTestResponse(result.response ?? result.error ?? "No response");
    } catch (caught: unknown) {
      setTestResponse(caught instanceof Error ? caught.message : "Test failed");
    } finally {
      setTesting(false);
    }
  };

  if (!config) return <div className="panel"><p>Loading AI agent configuration…</p></div>;

  if (readOnly) {
    return (
      <section className="ai-agent-readonly">
        <article className="panel">
          <div className="panel-heading"><div><h2>AI Support Agent</h2><p>Read-only demo. Configuration changes are disabled.</p></div></div>
          {config ? <div className="demo-readonly-grid">
            <label>Enable AI agent<input type="checkbox" checked={config.enabled} disabled /></label>
            <label>Model<input value={config.model} disabled /></label>
            <label>Escalation threshold<input type="number" min="0" max="1" step="0.1" value={config.escalation_threshold} disabled /></label>
            <label className="wide">System prompt<textarea value={config.system_prompt} rows={8} disabled /></label>
          </div> : <p>Loading…</p>}
        </article>
      </section>
    );
  }

  return (
    <section className="ai-agent-workspace">
      <article className="panel">
        <div className="panel-heading"><div><h2>AI Support Agent</h2><p>Configure the automated support assistant that replies to customer chats.</p></div></div>
        <form onSubmit={handleSave}>
          <label>
            <input type="checkbox" checked={config.enabled} onChange={(e) => setConfig({ ...config, enabled: e.target.checked })} />
            <span>Enable AI agent</span>
          </label>
          <label>Model<input value={config.model} onChange={(e) => setConfig({ ...config, model: e.target.value })} placeholder="gpt-4o-mini" /></label>
          <label>Escalation threshold<input type="number" min="0" max="1" step="0.1" value={config.escalation_threshold} onChange={(e) => setConfig({ ...config, escalation_threshold: Number(e.target.value) })} /><small>Confidence threshold (0-1) for human escalation</small></label>
          <label>System prompt<textarea value={config.system_prompt} onChange={(e) => setConfig({ ...config, system_prompt: e.target.value })} rows={8} placeholder="Instructions for the AI agent…" /></label>
          <div className="access-form-actions"><button className="primary" type="submit" disabled={saving}>{saving ? "Saving…" : "Save configuration"}</button></div>
        </form>
      </article>
      <article className="panel">
        <div className="panel-heading"><div><h2>Test the AI agent</h2><p>Send a test message to see how the AI responds.</p></div></div>
        <label>Test message<textarea value={testQuery} onChange={(e) => setTestQuery(e.target.value)} rows={3} placeholder="e.g., Where is my order SS261212-48213?" /></label>
        <button className="primary" onClick={handleTest} disabled={testing || !testQuery.trim()}>{testing ? "Testing…" : "Test"}</button>
        {testResponse && <div className="test-response"><strong>AI Response:</strong><pre>{testResponse}</pre></div>}
      </article>
    </section>
  );
}

function AdminLogin({ onLogin }: { onLogin: (token: string, userId: string, name: string, permissions: string[], demo?: boolean) => void }) {
  const [email, setEmail] = useState("admin@shopsmart.co.za");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);

  const login = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const response = await apiFetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password })
      });
      if (!response.ok) {
        const result = await response.json() as { error?: string };
        throw new Error(result.error ?? "Admin sign-in failed");
      }
      const result = await response.json() as { token: string; user_id: string; name: string; permissions: string[] };
      onLogin(result.token, result.user_id, result.name, result.permissions);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Admin sign-in failed");
    } finally {
      setLoading(false);
    }
  };

  const demoLogin = async () => {
    setDemoLoading(true);
    setError("");
    try {
      const response = await apiFetch("/api/admin/demo-session", { method: "POST", headers: { "Content-Type": "application/json" } });
      if (!response.ok) throw new Error("Demo sign-in is unavailable");
      const result = await response.json() as { token: string; user_id: string; name: string; permissions: string[] };
      onLogin(result.token, result.user_id, result.name, result.permissions, true);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Demo sign-in failed");
    } finally {
      setDemoLoading(false);
    }
  };

  return (
    <main className="admin-login-page">
      <section className="admin-login-card">
        <div className="admin-login-brand"><span>S</span><div><strong>ShopSmart Nexus Admin</strong><small>Operations console</small></div></div>
        <p className="eyebrow">Secure administration</p>
        <h1>Welcome back.</h1>
        <p>Sign in to manage catalogue, orders, customers and platform performance.</p>
        <form onSubmit={(event) => void login(event)}>
          <label>Email address<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
          <label>Password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
          {error && <p role="alert" className="error">{error}</p>}
          <button className="primary" type="submit" disabled={loading}>{loading ? "Signing in…" : "Sign in to admin"}</button>
        </form>
        <button type="button" className="demo-entry-button" onClick={() => void demoLogin()} disabled={demoLoading}>
          {demoLoading ? "Opening demo…" : "Browse the demo (no password)"}
        </button>
        <small className="demo-login">Read-only demo: browse and click, but nothing can be changed.</small>
      </section>
    </main>
  );
}

function DashboardView({ dashboard, openDataQuality }: { dashboard: Dashboard; openDataQuality: () => void }) {
  const maxHourlyOrders = Math.max(...dashboard.hourlyOrders.map((item) => item.count), 1);
  const maxCategoryRevenue = Math.max(...dashboard.categoryRevenue.map((item) => item.revenue), 1);
  const maxDailyRevenue = Math.max(...dashboard.dailyRevenue.map((item) => item.revenue), 1);
  const maxEventCount = Math.max(...dashboard.eventBreakdown.map((item) => item.count), 1);
  const statusTotal = dashboard.statusBreakdown.reduce((sum, item) => sum + item.count, 0);
  const deliveryTotal = dashboard.deliveryBreakdown.reduce((sum, item) => sum + item.count, 0);
  const qualityScore = Math.max(0, Math.min(100, 100 - dashboard.quarantineRate * 10));

  return (
    <section>
      <div className="operations-banner">
        <img src="/images/hero.jpg" alt="Fresh groceries arranged for a ShopSmart order" />
        <div>
          <span>Live operations</span>
          <h2>Everything the store needs, in one view.</h2>
          <p>Monitor sales, catalogue health and data-quality signals across the platform.</p>
        </div>
      </div>
      <div className="metric-grid">
        <article><span>Orders today</span><strong>{dashboard.ordersToday}</strong><small>All channels</small></article>
        <article><span>Revenue today</span><strong>{money(dashboard.revenueToday)}</strong><small>Gross sales</small></article>
        <article className="highlight"><span>Quarantine rate</span><strong>{dashboard.quarantineRate}%</strong><small>Target under 1%</small></article>
        <article><span>Gold freshness</span><strong>{dashboard.goldFreshnessMinutes} min</strong><small>Target 30 min</small></article>
      </div>
      <div className="dashboard-graphs">
        <article className="panel graph-card">
          <div className="graph-heading"><div><h2>Orders by hour</h2><p>Current-day order activity</p></div><span>{dashboard.ordersToday} orders</span></div>
          <div className="bar-chart" aria-label="Orders by hour bar chart">
            {dashboard.hourlyOrders.map((item) => (
              <div key={item.hour} title={`${item.hour}: ${item.count} ${item.count === 1 ? "order" : "orders"}`}><i style={{ height: `${item.count / maxHourlyOrders * 100}%` }} /><small>{item.hour.slice(0, 2)}</small></div>
            ))}
          </div>
        </article>
        <article className="panel graph-card">
          <div className="graph-heading"><div><h2>Revenue by category</h2><p>Sales contribution by aisle</p></div><span>{money(dashboard.revenueToday)}</span></div>
          <div className="horizontal-chart">
            {dashboard.categoryRevenue.map((item) => (
              <div key={item.category} title={`${item.category}: ${money(item.revenue)}`}><span>{item.category}</span><div><i style={{ width: `${item.revenue / maxCategoryRevenue * 100}%` }} /></div><strong>{money(item.revenue)}</strong></div>
            ))}
          </div>
        </article>
        <article className="panel graph-card">
          <div className="graph-heading"><div><h2>Order status</h2><p>Fulfilment pipeline distribution</p></div><span>{statusTotal} total</span></div>
          <div className="stacked-chart" aria-label="Order status stacked chart">
            {dashboard.statusBreakdown.map((item) => (
              <i key={item.status} style={{ width: `${statusTotal ? item.count / statusTotal * 100 : 0}%` }} title={`${item.status}: ${item.count}`} />
            ))}
          </div>
          <div className="chart-legend">{dashboard.statusBreakdown.map((item) => <span key={item.status}><i />{item.status}<strong>{item.count}</strong></span>)}</div>
        </article>
        <article className="panel graph-card">
          <div className="graph-heading"><div><h2>Delivery mix</h2><p>Standard versus click & collect</p></div><span>{deliveryTotal} orders</span></div>
          <div className="delivery-chart">
            {dashboard.deliveryBreakdown.map((item) => (
              <div key={item.method}><span>{item.method === "collect" ? "Click & collect" : "Standard delivery"}</span><strong>{item.count}</strong><i style={{ width: `${deliveryTotal ? item.count / deliveryTotal * 100 : 0}%` }} /></div>
            ))}
          </div>
        </article>
        <article className="panel graph-card">
          <div className="graph-heading"><div><h2>7-day revenue</h2><p>Daily gross sales trend</p></div><span>Last 7 days</span></div>
          <div className="line-chart" aria-label="Seven day revenue line chart">
            {dashboard.dailyRevenue.map((item) => (
              <div key={item.day}><i style={{ height: `${item.revenue / maxDailyRevenue * 100}%` }} /><small>{item.day}</small><strong>{money(item.revenue)}</strong></div>
            ))}
          </div>
        </article>
        <article className="panel graph-card">
          <div className="graph-heading"><div><h2>Conversion funnel</h2><p>Page views to placed orders</p></div><span>{dashboard.conversionRate}%</span></div>
          <div className="funnel-chart">
            <div><span>Page views</span><i style={{ width: "100%" }} /></div>
            <div><span>Orders placed</span><i style={{ width: `${Math.max(8, dashboard.conversionRate)}%` }} /></div>
          </div>
        </article>
        <article className="panel graph-card">
          <div className="graph-heading"><div><h2>Event mix</h2><p>Platform event volume by type</p></div><span>{dashboard.eventCount} events</span></div>
          <div className="event-chart">
            {dashboard.eventBreakdown.map((item) => (
              <div key={item.eventType} title={`${eventLabel(item.eventType)}: ${item.count}`}><span>{eventLabel(item.eventType)}</span><div><i style={{ width: `${item.count / maxEventCount * 100}%` }} /></div><strong>{item.count}</strong></div>
            ))}
            {dashboard.eventBreakdown.length === 0 && <p className="empty-state">No events have been ingested yet.</p>}
          </div>
        </article>
        <article className="panel graph-card">
          <div className="graph-heading"><div><h2>Data quality health</h2><p>Quarantine and freshness health</p></div><span>{qualityScore}% healthy</span></div>
          <div className="quality-chart">
            <div className="quality-ring" style={{ background: `conic-gradient(var(--green2) ${qualityScore}%, #e9eeeb 0)` }}>
              <span><strong>{qualityScore}</strong><small>health score</small></span>
            </div>
            <div><p><span>Quarantine rate</span><strong>{dashboard.quarantineRate}%</strong></p><p><span>Gold freshness</span><strong>{dashboard.goldFreshnessMinutes} min</strong></p></div>
          </div>
        </article>
      </div>
      <article className="attention">
        <div><h2>Needs attention</h2>{dashboard.needsAttention.map((item) => <p key={item}>{item}</p>)}</div>
        <button onClick={openDataQuality}>Open data quality</button>
      </article>
    </section>
  );
}

function PerformanceView({ dashboard }: { dashboard: Dashboard }) {
  const maxCategoryRevenue = Math.max(...dashboard.categoryRevenue.map((item) => item.revenue), 1);
  const statusTotal = dashboard.statusBreakdown.reduce((sum, item) => sum + item.count, 0);
  const deliveryTotal = dashboard.deliveryBreakdown.reduce((sum, item) => sum + item.count, 0);

  return (
    <section>
      <div className="performance-heading">
        <div><p>Performance intelligence</p><h2>Sales, customers and fulfilment</h2></div>
        <span>Live demo metrics</span>
      </div>
      <div className="metric-grid">
        <article><span>Average order value</span><strong>{money(dashboard.averageOrderValue)}</strong><small>Revenue per order</small></article>
        <article><span>Average basket</span><strong>{dashboard.averageItemsPerOrder}</strong><small>Items per order</small></article>
        <article><span>Customer profiles</span><strong>{dashboard.customerCount}</strong><small>Registered and checkout-created</small></article>
        <article className="highlight"><span>Repeat customer rate</span><strong>{dashboard.repeatCustomerRate}%</strong><small>Customers with multiple orders</small></article>
        <article><span>Completion rate</span><strong>{dashboard.completionRate}%</strong><small>Orders marked completed</small></article>
        <article><span>Web conversion</span><strong>{dashboard.conversionRate}%</strong><small>Page views to order placement</small></article>
        <article><span>Event volume</span><strong>{dashboard.eventCount}</strong><small>Ingested platform events</small></article>
        <article><span>Revenue today</span><strong>{money(dashboard.revenueToday)}</strong><small>Gross sales</small></article>
      </div>
      <div className="performance-grid">
        <article className="panel">
          <div className="panel-heading"><div><h2>Sales by category</h2><p>Revenue from current order lines</p></div></div>
          <div className="category-bars">
            {dashboard.categoryRevenue.map((item) => (
              <div key={item.category}>
                <span>{item.category}</span>
                <div><i style={{ width: `${item.revenue / maxCategoryRevenue * 100}%` }} /></div>
                <strong>{money(item.revenue)}</strong>
              </div>
            ))}
          </div>
        </article>
        <article className="panel">
          <div className="panel-heading"><div><h2>Fulfilment pipeline</h2><p>Current order status distribution</p></div></div>
          <div className="status-breakdown">
            {dashboard.statusBreakdown.map((item) => (
              <div key={item.status}>
                <div><span>{item.status}</span><strong>{item.count}</strong></div>
                <i style={{ width: `${statusTotal ? item.count / statusTotal * 100 : 0}%` }} />
              </div>
            ))}
          </div>
        </article>
        <article className="panel">
          <div className="panel-heading"><div><h2>Customer health</h2><p>Retention and purchase depth</p></div></div>
          <div className="health-cards">
            <div><span>Repeat purchase</span><strong>{dashboard.repeatCustomerRate}%</strong></div>
            <div><span>Avg. basket</span><strong>{dashboard.averageItemsPerOrder} items</strong></div>
            <div><span>Profiles</span><strong>{dashboard.customerCount}</strong></div>
          </div>
        </article>
        <article className="panel">
          <div className="panel-heading"><div><h2>Delivery mix</h2><p>Standard delivery versus click & collect</p></div></div>
          <div className="delivery-mix">
            {dashboard.deliveryBreakdown.map((item) => (
              <div key={item.method}>
                <span>{item.method === "collect" ? "Click & collect" : "Standard delivery"}</span>
                <strong>{item.count}</strong>
                <i style={{ width: `${deliveryTotal ? item.count / deliveryTotal * 100 : 0}%` }} />
              </div>
            ))}
          </div>
        </article>
      </div>
    </section>
  );
}

function CatalogueView({
  products,
  activeCount,
  canManage,
  adminToken,
  selectedProduct,
  setSelectedProduct,
  saveProduct,
  startAddingProduct,
  isAdding,
  cancelProduct
}: {
  products: Product[];
  activeCount: number;
  canManage: boolean;
  adminToken: string;
  selectedProduct: Product | null;
  setSelectedProduct: (product: Product | null) => void;
  saveProduct: () => void;
  startAddingProduct: () => void;
  isAdding: boolean;
  cancelProduct: () => void;
}) {
  const [imageUploading, setImageUploading] = useState(false);
  const [imageUploadError, setImageUploadError] = useState("");
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(products.length / ADMIN_PAGE_SIZE));
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);
  const safePage = Math.min(page, totalPages);
  const pageProducts = products.slice((safePage - 1) * ADMIN_PAGE_SIZE, safePage * ADMIN_PAGE_SIZE);

  const uploadProductImage = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !selectedProduct) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setImageUploadError("Choose a PNG, JPEG, or WebP image.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setImageUploadError("The image must be 5 MB or smaller.");
      return;
    }
    setImageUploading(true);
    setImageUploadError("");
    try {
      const response = await apiFetch("/api/admin/products/images", {
        method: "POST",
        headers: { "Content-Type": file.type, Authorization: `Bearer ${adminToken}` },
        body: file
      });
      const result = await response.json() as { image_url?: string; error?: string };
      if (!response.ok || !result.image_url) throw new Error(result.error ?? "Image upload failed");
      setSelectedProduct({ ...selectedProduct, image: result.image_url });
    } catch (caught: unknown) {
      setImageUploadError(caught instanceof Error ? caught.message : "Image upload failed");
    } finally {
      setImageUploading(false);
    }
  };

  return (
    <section className="split-page">
      <article className="panel">
        <div className="panel-heading"><div><h2>Catalogue</h2><p>{activeCount} of {products.length} products active</p></div>{canManage && <button className="primary" onClick={startAddingProduct}>Add product</button>}</div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Product</th><th>SKU</th><th>GTIN</th><th>Price</th><th>Status</th></tr></thead>
            <tbody>{pageProducts.map((product) => (
              <tr className={selectedProduct?.sku === product.sku ? "selected" : ""} key={product.sku} onClick={() => { if (canManage) setSelectedProduct({ ...product }); }}>
                <td><div className="product-cell"><img src={product.image} alt="" /><div><strong>{product.name}</strong><small>{product.category}</small></div></div></td>
                <td>{product.sku}</td><td>{product.gtin ?? "—"}</td><td>{money(product.price)}</td><td><span className={`status ${product.status.toLowerCase()}`}>{product.status}</span></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <Pagination page={safePage} totalPages={totalPages} total={products.length} onPageChange={setPage} />
      </article>
      {canManage && selectedProduct && (
        <aside className="edit-panel">
          <h2>{isAdding ? "Add product" : "Edit product"}</h2>
          <div className="edit-photo"><img src={selectedProduct.image} alt={selectedProduct.name} /><span>{selectedProduct.category}</span></div>
          <label className="product-image-upload">Product image<input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => void uploadProductImage(event)} disabled={imageUploading} /><small>{imageUploading ? "Uploading…" : "PNG, JPEG, or WebP · up to 5 MB"}</small></label>
          {imageUploadError && <p className="product-image-error" role="alert">{imageUploadError}</p>}
          <label>Additional images (comma-separated URLs)<input value={(selectedProduct.images ?? []).join(", ")} onChange={(event) => setSelectedProduct({ ...selectedProduct, images: event.target.value.split(",").map((item) => item.trim()).filter(Boolean) })} placeholder="/api/product-images/a.jpg, /api/product-images/b.jpg" /></label>
          <label>Colors (comma-separated)<input value={(selectedProduct.colors ?? []).join(", ")} onChange={(event) => setSelectedProduct({ ...selectedProduct, colors: event.target.value.split(",").map((item) => item.trim()).filter(Boolean) })} placeholder="Red, Blue, Green" /></label>
          <label>Sizes (comma-separated)<input value={(selectedProduct.sizes ?? []).join(", ")} onChange={(event) => setSelectedProduct({ ...selectedProduct, sizes: event.target.value.split(",").map((item) => item.trim()).filter(Boolean) })} placeholder="S, M, L, XL" /></label>
          {isAdding && <label>SKU<input value={selectedProduct.sku} onChange={(event) => setSelectedProduct({ ...selectedProduct, sku: event.target.value.toUpperCase() })} required /></label>}
          <label>GTIN (optional)<input inputMode="numeric" value={selectedProduct.gtin ?? ""} onChange={(event) => setSelectedProduct({ ...selectedProduct, gtin: event.target.value || null })} placeholder="8, 12, 13 or 14 digits" /></label>
          <label>Name<input value={selectedProduct.name} onChange={(event) => setSelectedProduct({ ...selectedProduct, name: event.target.value })} required /></label>
          {isAdding && <label>Category<select value={selectedProduct.category} onChange={(event) => setSelectedProduct({ ...selectedProduct, category: event.target.value as Product["category"] })}><option>Pantry</option><option>Home</option><option>Tech</option><option>Fashion</option></select></label>}
          <label>Price<input type="number" min="0" max="1000000" step="0.01" value={selectedProduct.price} onChange={(event) => setSelectedProduct({ ...selectedProduct, price: Number(event.target.value) })} /></label>
          <label>Was price<input type="number" min="0" max="1000000" step="0.01" value={selectedProduct.wasPrice ?? ""} onChange={(event) => setSelectedProduct({ ...selectedProduct, wasPrice: event.target.value ? Number(event.target.value) : null })} /></label>
          <label>Status<select value={selectedProduct.status} onChange={(event) => setSelectedProduct({ ...selectedProduct, status: event.target.value as "Active" | "Hidden" })}><option>Active</option><option>Hidden</option></select></label>
          <div><button className="primary" onClick={saveProduct}>{isAdding ? "Add product" : "Save"}</button><button onClick={cancelProduct}>Cancel</button></div>
        </aside>
      )}
    </section>
  );
}

type InventoryAction = "receive" | "count" | "adjust" | "transfer" | "reorder";

function InventoryView({
  items,
  locations,
  supplierReceiptFeed,
  adminToken,
  canManage,
  refreshInventory,
  onNotice,
  onError
}: {
  items: InventoryItem[];
  locations: InventoryLocation[];
  supplierReceiptFeed: SupplierReceiptFeed;
  adminToken: string;
  canManage: boolean;
  refreshInventory: () => Promise<void>;
  onNotice: (notice: string) => void;
  onError: (error: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [locationFilter, setLocationFilter] = useState("all");
  const [stockFilter, setStockFilter] = useState("all");
  const [selected, setSelected] = useState<InventoryItem | null>(null);
  const [action, setAction] = useState<InventoryAction | null>(null);
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [lotCode, setLotCode] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [referenceId, setReferenceId] = useState("");
  const [destination, setDestination] = useState("");
  const [history, setHistory] = useState<InventoryMovement[]>([]);
  const [historySku, setHistorySku] = useState("");
  const [saving, setSaving] = useState(false);
  const [page, setPage] = useState(1);

  const filtered = items.filter((item) => {
    const product = item.product;
    const query = search.trim().toLowerCase();
    const matchesQuery = !query || `${item.sku} ${product?.name ?? ""}`.toLowerCase().includes(query);
    const matchesLocation = locationFilter === "all" || item.location_id === locationFilter;
    const matchesStock = stockFilter === "all"
      || (stockFilter === "low" && item.available > 0 && item.available <= item.reorder_point)
      || (stockFilter === "out" && item.available <= 0);
    return matchesQuery && matchesLocation && matchesStock;
  });
  const totalPages = Math.max(1, Math.ceil(filtered.length / ADMIN_PAGE_SIZE));
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice((safePage - 1) * ADMIN_PAGE_SIZE, safePage * ADMIN_PAGE_SIZE);
  const totalOnHand = items.reduce((sum, item) => sum + item.on_hand, 0);
  const totalAvailable = items.reduce((sum, item) => sum + item.available, 0);
  const lowStockCount = items.filter((item) => item.available <= item.reorder_point).length;

  const startAction = (item: InventoryItem, nextAction: InventoryAction) => {
    setSelected(item);
    setAction(nextAction);
    setQuantity(nextAction === "reorder" ? String(item.reorder_point) : "");
    setReason("");
    setLotCode("");
    setExpiryDate("");
    setReferenceId("");
    setDestination(locations.find((location) => location.location_id !== item.location_id)?.location_id ?? "");
    setHistory([]);
    onError("");
  };

  const loadHistory = async (item: InventoryItem) => {
    setSelected(item);
    setAction(null);
    setHistorySku(item.sku);
    try {
      const params = new URLSearchParams({ sku: item.sku, location_id: item.location_id });
      const response = await apiFetch(`/api/admin/inventory/movements?${params}`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      const result = await response.json() as InventoryMovement[] | { error?: string };
      if (!response.ok || !Array.isArray(result)) throw new Error("error" in result ? result.error : "Movement history unavailable");
      setHistory(result);
    } catch (caught: unknown) {
      onError(caught instanceof Error ? caught.message : "Movement history unavailable");
    }
  };

  const submitAction = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selected || !action) return;
    setSaving(true);
    onError("");
    try {
      let endpoint = "";
      let payload: Record<string, unknown> = { sku: selected.sku, location_id: selected.location_id };
      if (action === "receive") {
        endpoint = "/api/admin/inventory/receive";
        payload = { ...payload, quantity: Number(quantity), reason, lot_code: lotCode, expiry_date: expiryDate, reference_id: referenceId };
      } else if (action === "count") {
        endpoint = "/api/admin/inventory/count";
        payload = { ...payload, counted: Number(quantity), reason };
      } else if (action === "adjust") {
        endpoint = "/api/admin/inventory/adjust";
        payload = { ...payload, quantity_delta: Number(quantity), reason };
      } else if (action === "transfer") {
        endpoint = "/api/admin/inventory/transfer";
        payload = { sku: selected.sku, from_location_id: selected.location_id, to_location_id: destination, quantity: Number(quantity), reason };
      } else {
        endpoint = "/api/admin/inventory/reorder-point";
        payload = { ...payload, reorder_point: Number(quantity) };
      }
      const response = await apiFetch(endpoint, {
        method: action === "reorder" ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify(payload)
      });
      const result = await response.json() as { error?: string; difference?: number };
      if (!response.ok) throw new Error(result.error ?? "Inventory action failed");
      await refreshInventory();
      onNotice(action === "count" && result.difference === 0
        ? `${selected.sku} count matches the recorded quantity`
        : `${selected.sku} inventory ${action === "reorder" ? "threshold saved" : `${action} recorded`}`);
      setAction(null);
      setSelected(null);
    } catch (caught: unknown) {
      onError(caught instanceof Error ? caught.message : "Inventory action failed");
    } finally {
      setSaving(false);
    }
  };

  const selectedLocation = (locationId: string) => locations.find((location) => location.location_id === locationId)?.name ?? locationId;

  return (
    <section className="inventory-page">
      <div className="metric-grid inventory-metrics">
        <article className="metric-card"><span>Units on hand</span><strong>{totalOnHand}</strong><small>Across listed locations</small></article>
        <article className="metric-card"><span>Available to sell</span><strong>{totalAvailable}</strong><small>On hand less order reservations</small></article>
        <article className="metric-card"><span>At or below reorder point</span><strong>{lowStockCount}</strong><small>SKU and location combinations</small></article>
      </div>

      <section className="panel inventory-panel">
        <div className="panel-heading"><div><h2>Inventory</h2><p>Stock balances by SKU and location. Every change is recorded in the movement ledger.</p></div></div>
        <div className="inventory-demo-note" role="note"><strong>Demo opening balances.</strong> Count physical stock before relying on these quantities.</div>
        <section className="inventory-demo-note" role="status"><strong>Supplier delivery feed: {supplierReceiptFeed.configured ? "configured" : "setup required"}.</strong> Accepted deliveries update stock automatically through <code>{supplierReceiptFeed.endpoint}</code>. Unknown products or locations appear in the exception list below.</section>
        {supplierReceiptFeed.exceptions.length > 0 && <section className="supplier-exceptions"><h3>Supplier delivery exceptions <span>{supplierReceiptFeed.exceptions.length}</span></h3><p>Correct the product mapping or delivery details in the supplier system, then resend the same delivery ID.</p><div className="table-wrap"><table><thead><tr><th>Supplier</th><th>Delivery</th><th>Issue</th><th>Received</th></tr></thead><tbody>{supplierReceiptFeed.exceptions.map((item) => <tr key={`${item.supplier_id}-${item.delivery_id}`}><td>{item.supplier_id}</td><td>{item.delivery_id}</td><td>{item.message}</td><td>{new Date(item.received_at).toLocaleString("en-ZA")}</td></tr>)}</tbody></table></div></section>}
        <div className="inventory-filters">
          <label>Search SKU or product<input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="SKU or product name" /></label>
          <label>Location<select value={locationFilter} onChange={(event) => { setLocationFilter(event.target.value); setPage(1); }}><option value="all">All locations</option>{locations.map((location) => <option key={location.location_id} value={location.location_id}>{location.name}</option>)}</select></label>
          <label>Stock status<select value={stockFilter} onChange={(event) => { setStockFilter(event.target.value); setPage(1); }}><option value="all">All stock</option><option value="low">At or below reorder point</option><option value="out">Out of stock</option></select></label>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Product / SKU</th><th>Location</th><th>On hand</th><th>Reserved</th><th>Available</th><th>Expired</th><th>Reorder point</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>{pageItems.map((item) => {
              const status = item.expired_units > 0 ? "Expiry review" : item.available <= 0 ? "Out of stock" : item.available <= item.reorder_point ? "Reorder" : "In stock";
              return <tr key={`${item.sku}-${item.location_id}`}>
                <td><strong>{item.product?.name ?? item.sku}</strong><small className="inventory-sku">{item.sku}</small></td>
                <td>{selectedLocation(item.location_id)}</td><td>{item.on_hand}</td><td>{item.reserved}</td><td><strong>{item.available}</strong></td><td>{item.expired_units}</td><td>{item.reorder_point}</td>
                <td><span className={`inventory-status ${status === "In stock" ? "healthy" : status === "Reorder" ? "warning" : "critical"}`}>{status}</span></td>
                <td><div className="inventory-actions">
                  {canManage && <>
                    <button onClick={() => startAction(item, "receive")}>Receive</button>
                    <button onClick={() => startAction(item, "count")}>Count</button>
                    <button onClick={() => startAction(item, "adjust")}>Adjust</button>
                    <button onClick={() => startAction(item, "transfer")} disabled={locations.length < 2}>Transfer</button>
                    <button onClick={() => startAction(item, "reorder")}>Reorder point</button>
                  </>}
                  <button onClick={() => void loadHistory(item)}>History</button>
                </div></td>
              </tr>;
            })}</tbody>
          </table>
          {filtered.length === 0 && <p className="empty-state">No inventory rows match these filters.</p>}
        </div>
        <Pagination page={safePage} totalPages={totalPages} total={filtered.length} onPageChange={setPage} />
      </section>

      {action && selected && (
        <section className="panel inventory-action-panel">
          <div className="panel-heading"><div><h2>{action === "receive" ? "Receive stock" : action === "count" ? "Record stock count" : action === "adjust" ? "Adjust stock" : action === "transfer" ? "Transfer stock" : "Set reorder point"}</h2><p>{selected.product?.name} · {selected.sku} · {selectedLocation(selected.location_id)}</p></div><button onClick={() => setAction(null)}>Close</button></div>
          <form className="inventory-form" onSubmit={(event) => void submitAction(event)}>
            <label>{action === "count" ? "Physical quantity counted" : action === "adjust" ? "Quantity change (use a negative number to remove stock)" : action === "reorder" ? "Reorder point in units" : "Quantity"}<input type="number" step="1" min={action === "adjust" ? undefined : 0} value={quantity} onChange={(event) => setQuantity(event.target.value)} required /></label>
            {action === "transfer" && <label>Destination<select value={destination} onChange={(event) => setDestination(event.target.value)} required>{locations.filter((location) => location.location_id !== selected.location_id).map((location) => <option key={location.location_id} value={location.location_id}>{location.name}</option>)}</select></label>}
            {action === "receive" && <>
              <label>Supplier reference<input value={referenceId} onChange={(event) => setReferenceId(event.target.value)} placeholder="Delivery note or purchase order" /></label>
              <label>Lot / batch code<input value={lotCode} onChange={(event) => setLotCode(event.target.value)} placeholder="Optional" /></label>
              <label>Expiry date<input type="date" value={expiryDate} onChange={(event) => setExpiryDate(event.target.value)} /></label>
            </>}
            {action !== "reorder" && <label className="inventory-reason">Reason<input value={reason} onChange={(event) => setReason(event.target.value)} maxLength={240} required placeholder={action === "count" ? "e.g. Cycle count, aisle 2" : "Explain the stock movement"} /></label>}
            <div className="inventory-form-actions"><button type="button" onClick={() => setAction(null)}>Cancel</button><button className="primary" disabled={saving}>{saving ? "Saving…" : "Save movement"}</button></div>
          </form>
        </section>
      )}

      {historySku && (
        <section className="panel inventory-history">
          <div className="panel-heading"><div><h2>Movement history · {historySku}</h2><p>Most recent stock and reservation events for this location.</p></div><button onClick={() => { setHistorySku(""); setHistory([]); }}>Close</button></div>
          <div className="table-wrap"><table><thead><tr><th>Date</th><th>Movement</th><th>On hand Δ</th><th>Reserved Δ</th><th>Lot / expiry</th><th>Reason / reference</th><th>Recorded by</th></tr></thead><tbody>
            {history.map((movement) => <tr key={movement.movement_id}><td>{new Date(movement.created_at).toLocaleString("en-ZA")}</td><td>{movement.movement_type.replaceAll("_", " ")}</td><td>{movement.on_hand_delta > 0 ? "+" : ""}{movement.on_hand_delta}</td><td>{movement.reserved_delta > 0 ? "+" : ""}{movement.reserved_delta}</td><td>{movement.lot_code ?? "—"}{movement.expiry_date ? ` · ${movement.expiry_date}` : ""}</td><td>{movement.reason}{movement.reference_id ? <small className="inventory-sku">{movement.reference_type}: {movement.reference_id}</small> : null}</td><td>{movement.actor}</td></tr>)}
            {history.length === 0 && <tr><td colSpan={7}>No movements recorded.</td></tr>}
          </tbody></table></div>
        </section>
      )}
    </section>
  );
}

function OrdersView({
  orders,
  selectedOrder,
  setSelectedOrder,
  adminToken
}: {
  orders: Order[];
  selectedOrder: Order | null;
  setSelectedOrder: (order: Order | null) => void;
  adminToken: string;
}) {
  const [sourceTrace, setSourceTrace] = useState<OrderTrace | null>(null);
  const [sourceError, setSourceError] = useState("");
  const [sourceLoading, setSourceLoading] = useState(false);
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(orders.length / ADMIN_PAGE_SIZE));
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);
  const safePage = Math.min(page, totalPages);
  const pageOrders = orders.slice((safePage - 1) * ADMIN_PAGE_SIZE, safePage * ADMIN_PAGE_SIZE);

  const loadSourceEvent = async (orderId: string) => {
    setSourceLoading(true);
    setSourceError("");
    setSourceTrace(null);
    try {
      const response = await apiFetch(`/api/admin/orders/${orderId}/trace`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      if (!response.ok) throw new Error("Source event could not be loaded");
      setSourceTrace(await response.json() as OrderTrace);
    } catch (caught: unknown) {
      setSourceError(caught instanceof Error ? caught.message : "Source event unavailable");
    } finally {
      setSourceLoading(false);
    }
  };

  return (
    <section className="split-page">
      <article className="panel">
        <div className="panel-heading"><div><h2>Orders</h2><p>{orders.length} orders in the demo store</p></div></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Order</th><th>Total</th><th>Province</th><th>Delivery</th></tr></thead>
            <tbody>{pageOrders.map((order) => (
              <tr className={selectedOrder?.order_id === order.order_id ? "selected" : ""} key={order.order_id} onClick={() => setSelectedOrder(order)}>
                <td>{order.order_id}</td><td>{money(order.total)}</td><td>{order.province}</td><td>{order.delivery_method === "collect" ? "Click & collect" : "Standard"}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <Pagination page={safePage} totalPages={totalPages} total={orders.length} onPageChange={setPage} />
      </article>
      {selectedOrder && (
        <aside className="edit-panel order-detail">
          <h2>{selectedOrder.order_id}</h2>
          {selectedOrder.lines.map((line) => <p key={line.sku}>{line.quantity} × {line.sku} · {money(line.unit_price)}</p>)}
          <dl><div><dt>Subtotal</dt><dd>{money(selectedOrder.subtotal)}</dd></div><div><dt>Delivery</dt><dd>{money(selectedOrder.delivery_fee)}</dd></div><div><dt>Total</dt><dd>{money(selectedOrder.total)}</dd></div><div><dt>VAT</dt><dd>{money(selectedOrder.vat_included)}</dd></div></dl>
          <p><strong>Phone:</strong> {selectedOrder.phone_country_code} {selectedOrder.phone_number}</p>
          {selectedOrder.delivery_method === "standard" ? (
            <div className="admin-delivery-address">
              <strong>Delivery address</strong>
              <p>{selectedOrder.address_line1}{selectedOrder.address_line2 ? `, ${selectedOrder.address_line2}` : ""}<br />{selectedOrder.city}, {selectedOrder.province} {selectedOrder.postal_code}</p>
            </div>
          ) : <p><strong>Fulfilment:</strong> Click & collect</p>}
          <p>Marketing consent: <strong>{selectedOrder.consent_marketing ? "Yes" : "No"}</strong></p>
          <p>Profiling consent: <strong>{selectedOrder.consent_profiling ? "Yes" : "No"}</strong></p>
          <button className="primary" onClick={() => void loadSourceEvent(selectedOrder.order_id)} disabled={sourceLoading}>
            {sourceLoading ? "Loading source event…" : "View source event"}
          </button>
          {sourceError && <p role="alert" className="error">{sourceError}</p>}
          {sourceTrace && sourceTrace.order_id === selectedOrder.order_id && (
            <div className="order-source-event">
              <h3>Source event</h3>
              {sourceTrace.source_events.map((event) => (
                <code key={event.event_id}>{eventLabel(event.event_type)} · {event.event_id}<small>{event.topic} · {event.event_time}</small></code>
              ))}
              {sourceTrace.source_events.length === 0 && <p>No source event was found for this order.</p>}
              <div className="source-timeline">
                {sourceTrace.trace.map((item, index) => (
                  <div key={`${item.stage}-${item.time}-${index}`}><span>{item.stage}</span><strong>{item.state}</strong><small>{new Date(item.time).toLocaleString("en-ZA")}</small><p>{item.detail}</p></div>
                ))}
              </div>
            </div>
          )}
        </aside>
      )}
    </section>
  );
}

function CustomersView({
  customers,
  selectedCustomer,
  setSelectedCustomer,
  updateOrderStatus,
  updateDeliveryDate,
  adminToken,
  canManage
}: {
  customers: Customer[];
  selectedCustomer: Customer | null;
  setSelectedCustomer: (customer: Customer | null) => void;
  updateOrderStatus: (orderId: string, status: OrderStatus, collectedBy?: string) => void;
  updateDeliveryDate: (orderId: string, dueDate: string) => void;
  adminToken: string;
  canManage: boolean;
}) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [trace, setTrace] = useState<OrderTrace | null>(null);
  const [traceOrderId, setTraceOrderId] = useState("");
  const [traceError, setTraceError] = useState("");
  const [deliveryDates, setDeliveryDates] = useState<Record<string, string>>({});
  const [collectionSignatories, setCollectionSignatories] = useState<Record<string, string>>({});
  const [timeline, setTimeline] = useState<CustomerTimelineItem[]>([]);
  const [timelineError, setTimelineError] = useState("");

  useEffect(() => {
    if (!selectedCustomer) {
      setTimeline([]);
      return;
    }
    const customerId = selectedCustomer.customer_id;
    void apiFetch(`/api/admin/customers/${encodeURIComponent(customerId)}/timeline`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    }).then(async (response) => {
      if (!response.ok) throw new Error("Customer timeline could not be loaded");
      setTimeline(await response.json() as CustomerTimelineItem[]);
      setTimelineError("");
    }).catch((caught: unknown) => {
      setTimeline([]);
      setTimelineError(caught instanceof Error ? caught.message : "Customer timeline unavailable");
    });
  }, [adminToken, selectedCustomer?.customer_id]);

  const filteredCustomers = customers.filter((customer) => {
    const query = search.toLowerCase();
    return customer.name.toLowerCase().includes(query)
      || customer.email.toLowerCase().includes(query)
      || customer.customer_id.toLowerCase().includes(query);
  });
  const totalPages = Math.max(1, Math.ceil(filteredCustomers.length / ADMIN_PAGE_SIZE));
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);
  const safePage = Math.min(page, totalPages);
  const pageCustomers = filteredCustomers.slice((safePage - 1) * ADMIN_PAGE_SIZE, safePage * ADMIN_PAGE_SIZE);

  const loadTrace = async (orderId: string) => {
    setTraceOrderId(orderId);
    setTraceError("");
    try {
      const response = await apiFetch(`/api/admin/orders/${orderId}/trace`, {
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      if (!response.ok) throw new Error("Order trace could not be loaded");
      setTrace(await response.json() as OrderTrace);
    } catch (caught: unknown) {
      setTrace(null);
      setTraceError(caught instanceof Error ? caught.message : "Order trace unavailable");
    }
  };

  return (
    <section className="customer-workspace">
      <article className="panel customer-list-panel">
        <div className="panel-heading">
          <div><h2>Customers</h2><p>{customers.length} profiles in this demo</p></div>
        </div>
        <label className="customer-search">Search customers<input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Name, email or customer ID" /></label>
        <div className="customer-list">
          {pageCustomers.map((customer) => (
            <button
              className={selectedCustomer?.customer_id === customer.customer_id ? "selected" : ""}
              key={customer.customer_id}
              onClick={() => { setSelectedCustomer(customer); setTrace(null); setTraceOrderId(""); }}
            >
              <span className="customer-avatar">{customer.name.split(" ").map((part) => part[0]).join("").slice(0, 2)}</span>
              <span><strong>{customer.name}</strong><small>{customer.email}</small></span>
              <span className="customer-count">{customer.order_count}</span>
            </button>
          ))}
          {filteredCustomers.length === 0 && <p className="empty-state">No customers match this search.</p>}
        </div>
        <Pagination page={safePage} totalPages={totalPages} total={filteredCustomers.length} onPageChange={setPage} />
      </article>

      {selectedCustomer ? (
        <div className="customer-detail">
          <article className="customer-profile">
            <div className="profile-head">
              <span className="customer-avatar large">{selectedCustomer.name.split(" ").map((part) => part[0]).join("").slice(0, 2)}</span>
              <div><p>{selectedCustomer.customer_id}</p><h2>{selectedCustomer.name}</h2><span>{selectedCustomer.email}</span></div>
            </div>
            <div className="customer-stats">
              <div><span>Orders</span><strong>{selectedCustomer.order_count}</strong></div>
              <div><span>Lifetime value</span><strong>{money(selectedCustomer.lifetime_value)}</strong></div>
              <div><span>Phone</span><strong>{selectedCustomer.phone}</strong></div>
            </div>
            <div className="consent-chips">
              <span className={selectedCustomer.consent_marketing ? "granted" : ""}>Marketing · {selectedCustomer.consent_marketing ? "Granted" : "Not granted"}</span>
              <span className={selectedCustomer.consent_profiling ? "granted" : ""}>Profiling · {selectedCustomer.consent_profiling ? "Granted" : "Not granted"}</span>
            </div>
          </article>

          <article className="panel customer-timeline">
            <div className="panel-heading"><div><h2>Customer timeline</h2><p>Orders, cases, privacy requests and consent.</p></div></div>
            {timelineError && <p role="alert" className="error">{timelineError}</p>}
            <div className="timeline">
              {timeline.map((item) => (
                <div key={`${item.type}-${item.id}`}>
                  <i />
                  <div><span>{item.type}</span><strong>{item.title}</strong><small>{new Date(item.occurred_at).toLocaleString("en-ZA")}</small><p>{item.detail}</p></div>
                </div>
              ))}
              {timeline.length === 0 && !timelineError && <p className="empty-state">No timeline activity found.</p>}
            </div>
          </article>

          <article className="panel order-management">
            <div className="panel-heading"><div><h2>Order management</h2><p>Update fulfilment status and inspect the source event</p></div></div>
            <div className="customer-orders">
              {selectedCustomer.orders.map((order) => (
                <div className="customer-order" key={order.order_id}>
                  <div><strong>{order.order_id}</strong><small>{new Date(order.created_at).toLocaleDateString("en-ZA")}</small></div>
                  <div><span>{money(order.total)}</span><small>{order.province}</small></div>
                  {order.payment_status && order.payment_status !== "not_required" && <small>Payment: {order.payment_status.replaceAll("_", " ")}</small>}
                  {canManage ? <div className="customer-order-controls">
                    {order.delivery_method === "standard" && <div className="delivery-date-control"><label>Delivery due date<input type="date" value={deliveryDates[order.order_id] ?? order.delivery_due_date ?? ""} onChange={(event) => setDeliveryDates((current) => ({ ...current, [order.order_id]: event.target.value }))} /></label><button type="button" onClick={() => updateDeliveryDate(order.order_id, deliveryDates[order.order_id] ?? order.delivery_due_date ?? "")} disabled={!(deliveryDates[order.order_id] ?? order.delivery_due_date)}>Save &amp; email date</button></div>}
                    {order.delivery_method === "collect" && !order.collected_by && <label>Collection signatory<input value={collectionSignatories[order.order_id] ?? ""} maxLength={100} onChange={(event) => setCollectionSignatories((current) => ({ ...current, [order.order_id]: event.target.value }))} placeholder="Name of person collecting" /></label>}
                    {order.collected_by && <small className="collection-record">Collected by {order.collected_by}</small>}
                    <label>Status<select value={order.status} disabled={order.status === "Awaiting payment" || order.status === "Completed" || order.status === "Cancelled"} onChange={(event) => updateOrderStatus(order.order_id, event.target.value as OrderStatus, collectionSignatories[order.order_id])}><option value="Awaiting payment" disabled>Awaiting payment</option><option>Confirmed</option><option>Processing</option><option>Ready for collection</option><option>Delayed</option><option value="Completed">{order.delivery_method === "collect" ? "Collected" : "Delivered"}</option><option>Cancelled</option></select></label>
                  </div> : <span className="status-label">{order.status}</span>}
                  <button onClick={() => void loadTrace(order.order_id)}>Trace order</button>
                </div>
              ))}
              {selectedCustomer.orders.length === 0 && <p className="empty-state">No orders have been placed for this customer.</p>}
            </div>
          </article>

          <article className="panel trace-panel">
            <div className="panel-heading"><div><h2>Order trace</h2><p>{traceOrderId ? `Source and status timeline for ${traceOrderId}` : "Select Trace order to inspect the record"}</p></div></div>
            {traceError && <p role="alert" className="error">{traceError}</p>}
            {trace ? (
              <>
                <div className="source-event">
                  <span>Source event</span>
                  {trace.source_events.map((event) => <code key={event.event_id}>{eventLabel(event.event_type)} · {event.event_id}<small>{event.topic} · {event.event_time}</small></code>)}
                  {trace.source_events.length === 0 && <p>No source event was found for this order.</p>}
                </div>
                <div className="timeline">
                  {trace.trace.map((item, index) => (
                    <div key={`${item.stage}-${item.time}-${index}`}>
                      <i />
                      <div><span>{item.stage}</span><strong>{item.state}</strong><small>{new Date(item.time).toLocaleString("en-ZA")}</small><p>{item.detail}</p></div>
                    </div>
                  ))}
                </div>
              </>
            ) : <p className="empty-state">No trace loaded.</p>}
          </article>
        </div>
      ) : (
        <article className="panel customer-placeholder">
          <div className="placeholder-icon">↗</div>
          <h2>Select a customer</h2>
          <p>Choose a profile to manage orders, update fulfilment status and trace the source event.</p>
        </article>
      )}
    </section>
  );
}

function MyAccountView({ adminToken, adminName, onNotice, onError, readOnly }: {
  adminToken: string;
  adminName: string;
  onNotice: (notice: string) => void;
  onError: (error: string) => void;
  readOnly: boolean;
}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    onError("");
    if (newPassword !== confirmPassword) {
      onError("The new passwords do not match");
      return;
    }
    setSaving(true);
    try {
      const response = await apiFetch("/api/admin/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ currentPassword, newPassword })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Password could not be changed");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      onNotice("Your password has been changed. Other sessions for your account were signed out.");
    } catch (caught: unknown) {
      onError(caught instanceof Error ? caught.message : "Password could not be changed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="account-workspace">
      <article className="panel account-summary"><p className="eyebrow">My account</p><h2>{adminName}</h2><p>{readOnly ? "Read-only demo session. You can browse your account, but changes are disabled." : "Change your password here. You will stay signed in on this device."}</p></article>
      <article className="panel account-password-panel">
        <div className="panel-heading"><div><h2>Change password</h2><p>{readOnly ? "Read-only demo: password changes are disabled." : "Enter your current password, then choose a new password of at least 12 characters."}</p></div></div>
        {readOnly ? <p className="empty-state">You are in read-only demo mode, so your password cannot be changed.</p> : <form className="account-password-form" onSubmit={(event) => void changePassword(event)}>
          <label>Current password<input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" required /></label>
          <label>New password<input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} minLength={12} autoComplete="new-password" required /></label>
          <label>Confirm new password<input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} minLength={12} autoComplete="new-password" required /></label>
          <div className="access-form-actions"><button className="primary" disabled={saving}>{saving ? "Updating…" : "Change password"}</button></div>
        </form>}
      </article>
    </section>
  );
}

function AccessControlView({
  users,
  permissions,
  adminToken,
  currentUserId,
  refreshUsers,
  onNotice,
  onError
}: {
  users: AdminUser[];
  permissions: PermissionDefinition[];
  adminToken: string;
  currentUserId: string;
  refreshUsers: () => Promise<void>;
  onNotice: (notice: string) => void;
  onError: (error: string) => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("");
  const [granted, setGranted] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [roles, setRoles] = useState<string[]>([]);

  useEffect(() => {
    void apiFetch("/api/admin/roles", { headers: { Authorization: `Bearer ${adminToken}` } })
      .then((r) => r.ok ? r.json() as Promise<string[]> : [])
      .then((data) => setRoles(data))
      .catch(() => {});
  }, [adminToken]);

  const handleRoleChange = (selectedRole: string) => {
    setRole(selectedRole);
    if (selectedRole && ROLE_PERMISSIONS[selectedRole]) {
      setGranted([...ROLE_PERMISSIONS[selectedRole]]);
    } else {
      setGranted([]);
    }
  };

  const createUser = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    onError("");
    try {
      const response = await apiFetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ name, email, password, role, permissions: granted })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "User could not be created");
      await refreshUsers();
      onNotice(`Created user account for ${email.trim().toLowerCase()}`);
      setName("");
      setEmail("");
      setPassword("");
      setRole("");
      setGranted([]);
    } catch (caught: unknown) {
      onError(caught instanceof Error ? caught.message : "User could not be created");
    } finally {
      setSaving(false);
    }
  };

  const toggleGrant = (key: string) => setGranted((current) => current.includes(key)
    ? current.filter((permission) => permission !== key)
    : [...current, key]);

  return (
    <section className="access-workspace">
      <article className="panel access-intro"><p className="eyebrow">Access control</p><h2>Give each person the access their job requires.</h2><p>Passwords are stored as salted hashes. Permissions are enforced by the API, including direct requests.</p></article>
      <section className="panel access-create">
        <div className="panel-heading"><div><h2>Create user</h2><p>Set an initial password and choose what this account can view or manage.</p></div></div>
        <form onSubmit={(event) => void createUser(event)}>
          <div className="access-user-fields">
            <label>Full name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={100} required /></label>
            <label>Email address<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
            <label>Role<select value={role} onChange={(event) => handleRoleChange(event.target.value)} required>
              <option value="">Choose a role</option>
              {roles.map((r) => <option key={r} value={r}>{r}</option>)}
            </select></label>
            <label>Initial password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={12} autoComplete="new-password" required /><small>At least 12 characters</small></label>
          </div>
          <PermissionChecklist definitions={permissions} selected={granted} onToggle={toggleGrant} />
          <div className="access-form-actions"><button className="primary" disabled={saving}>{saving ? "Creating account…" : "Create user"}</button></div>
        </form>
      </section>
      <section className="panel access-user-list">
        <div className="panel-heading"><div><h2>Admin users</h2><p>{users.filter((user) => user.active).length} active accounts</p></div></div>
        {users.map((user) => <AdminUserEditor key={user.user_id} user={user} definitions={permissions} adminToken={adminToken} currentUserId={currentUserId} refreshUsers={refreshUsers} onNotice={onNotice} onError={onError} />)}
        {users.length === 0 && <p className="empty-state">No user accounts were found.</p>}
      </section>
    </section>
  );
}

function PermissionChecklist({ definitions, selected, onToggle, disabled = false }: { definitions: PermissionDefinition[]; selected: string[]; onToggle: (key: string) => void; disabled?: boolean }) {
  return (
    <fieldset className="permission-checklist">
      <legend>Permissions</legend>
      <div className="permission-grid">
        {definitions.map((permission) => <label key={permission.key}>
          <input type="checkbox" checked={selected.includes(permission.key)} onChange={() => onToggle(permission.key)} disabled={disabled} />
          <span><strong>{permission.label}</strong><small>{permission.description}</small></span>
        </label>)}
      </div>
    </fieldset>
  );
}

function AdminUserEditor({ user, definitions, adminToken, currentUserId, refreshUsers, onNotice, onError }: {
  user: AdminUser;
  definitions: PermissionDefinition[];
  adminToken: string;
  currentUserId: string;
  refreshUsers: () => Promise<void>;
  onNotice: (notice: string) => void;
  onError: (error: string) => void;
}) {
  const [name, setName] = useState(user.name);
  const [permissions, setPermissions] = useState(user.permissions);
  const [active, setActive] = useState(user.active);
  const [newPassword, setNewPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const isCurrentUser = user.user_id === currentUserId;

  useEffect(() => {
    setName(user.name);
    setPermissions(user.permissions);
    setActive(user.active);
  }, [user.updated_at]);

  const toggle = (key: string) => setPermissions((current) => current.includes(key)
    ? current.filter((permission) => permission !== key)
    : [...current, key]);

  const save = async () => {
    setSaving(true);
    onError("");
    try {
      const payload: Record<string, unknown> = { name, permissions, active };
      if (newPassword) payload.password = newPassword;
      const response = await apiFetch(`/api/admin/users/${user.user_id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify(payload)
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "User settings could not be saved");
      await refreshUsers();
      setNewPassword("");
      onNotice(`Saved access settings for ${user.email}`);
    } catch (caught: unknown) {
      onError(caught instanceof Error ? caught.message : "User settings could not be saved");
    } finally {
      setSaving(false);
    }
  };

  return (
    <details className="admin-user-editor">
      <summary><span><strong>{user.name}</strong><small>{user.email} · {user.role}</small></span><span className={`user-active-state ${user.active ? "active" : "inactive"}`}>{user.active ? "Active" : "Deactivated"}</span></summary>
      <div className="admin-user-editor-body">
        <label>Name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={100} /></label>
        <label className="user-password-reset">Set a new password<input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} minLength={12} autoComplete="new-password" placeholder="Leave empty to keep current password" /><small>At least 12 characters. Existing sessions for this account will be signed out.</small></label>
        <label className="user-active-toggle"><input type="checkbox" checked={active} onChange={(event) => setActive(event.target.checked)} disabled={isCurrentUser} /> Account is active{isCurrentUser && <small>Your own account cannot be deactivated here.</small>}</label>
        <PermissionChecklist definitions={definitions} selected={permissions} onToggle={toggle} disabled={isCurrentUser} />
        <div className="access-form-actions"><button className="primary" onClick={() => void save()} disabled={saving}>{saving ? "Saving…" : "Save user"}</button></div>
      </div>
    </details>
  );
}

type DataQualityTab = "Quarantine review" | "Quality trends" | "Rules";

interface RuleCatalogEntry {
  id: string;
  catalog: "Products" | "Transactions" | "Gold Aggregates";
  layer: string;
  dimension: string;
  severity: "P1" | "P2";
  expression: string;
  note: string;
}

const RULE_CATALOG: RuleCatalogEntry[] = [
  { id: "DQ-PRD-STG-001", catalog: "Products", layer: "Staging", dimension: "Completeness", severity: "P1", expression: "MATNR IS NOT NULL", note: "Material number is the identity of record" },
  { id: "DQ-PRD-STG-003", catalog: "Products", layer: "Staging", dimension: "Validity", severity: "P2", expression: "MTART IN ('FERT','HALB','ROH','HAWA')", note: "SAP material type domain" },
  { id: "DQ-PRD-BRZ-001", catalog: "Products", layer: "Bronze", dimension: "Completeness", severity: "P1", expression: "_bronze_ingestion_timestamp IS NOT NULL AND _bronze_ingestion_date IS NOT NULL", note: "Mandatory audit trail" },
  { id: "DQ-PRD-BRZ-004", catalog: "Products", layer: "Bronze", dimension: "Recon", severity: "P1", expression: "bronze row count == staging snapshot row count", note: "Daily dataset-level recon" },
  { id: "DQ-PRD-SLV-001", catalog: "Products", layer: "Silver", dimension: "Completeness", severity: "P1", expression: "product_id IS NOT NULL", note: "Enforced as valid_product_id" },
  { id: "DQ-PRD-SLV-002", catalog: "Products", layer: "Silver", dimension: "Completeness", severity: "P1", expression: "product_name IS NOT NULL AND length(product_name) > 0", note: "Enforced as valid_product_name" },
  { id: "DQ-PRD-SLV-003", catalog: "Products", layer: "Silver", dimension: "Validity", severity: "P1", expression: "stock_quantity >= 0", note: "Enforced as non_negative_stock" },
  { id: "DQ-PRD-SLV-005", catalog: "Products", layer: "Silver", dimension: "Validity", severity: "P2", expression: "material_type IN ('FERT','HALB','ROH','HAWA')", note: "Governed material type domain" },
  { id: "DQ-PRD-SLV-007", catalog: "Products", layer: "Silver", dimension: "Validity", severity: "P2", expression: "plant_code IN ('ST001','ST002','ST003','ST004','ST005')", note: "Governed plant code domain" },
  { id: "DQ-PRD-SLV-009", catalog: "Products", layer: "Silver", dimension: "Consistency", severity: "P2", expression: "product_id RLIKE '^[1-9][0-9]*$'", note: "Leading zeros have been stripped" },
  { id: "DQ-PRD-XLY-001", catalog: "Products", layer: "Cross-layer", dimension: "Completeness", severity: "P2", expression: "gold row count == distinct silver product_id count", note: "Baseline 20 = 20 PASS" },
  { id: "DQ-PRD-XLY-002", catalog: "Products", layer: "Gold", dimension: "Validity", severity: "P1", expression: "product_id IS NOT NULL AND total_sales_qty >= 0 AND total_revenue >= 0", note: "Enforced on product_performance" },
  { id: "DQ-TRN-STG-001", catalog: "Transactions", layer: "Staging", dimension: "Completeness", severity: "P1", expression: "ZPOS_TRANS_ID IS NOT NULL", note: "POS identity of record" },
  { id: "DQ-TRN-STG-004", catalog: "Transactions", layer: "Staging", dimension: "Completeness", severity: "P1", expression: "order_id IS NOT NULL", note: "E-commerce identity of record" },
  { id: "DQ-TRN-BRZ-001", catalog: "Transactions", layer: "Bronze", dimension: "Completeness", severity: "P1", expression: "_bronze_ingestion_timestamp IS NOT NULL AND _bronze_ingestion_date IS NOT NULL", note: "Mandatory audit trail" },
  { id: "DQ-TRN-BRZ-003", catalog: "Transactions", layer: "Bronze", dimension: "Recon", severity: "P1", expression: "bronze per-run count == staging count for CDC window", note: "Dataset-level recon" },
  { id: "DQ-TRN-SLV-001", catalog: "Transactions", layer: "Silver", dimension: "Completeness", severity: "P1", expression: "transaction_id IS NOT NULL", note: "Enforced as valid_transaction_id" },
  { id: "DQ-TRN-SLV-002", catalog: "Transactions", layer: "Silver", dimension: "Completeness", severity: "P1", expression: "transaction_date IS NOT NULL", note: "Enforced as valid_transaction_date" },
  { id: "DQ-TRN-SLV-003", catalog: "Transactions", layer: "Silver", dimension: "Validity", severity: "P1", expression: "transaction_amount > 0", note: "Enforced as positive_amount" },
  { id: "DQ-TRN-SLV-004", catalog: "Transactions", layer: "Silver", dimension: "Validity", severity: "P1", expression: "currency IN ('ZAR','USD','EUR','GBP')", note: "ISO-4217 domain" },
  { id: "DQ-TRN-SLV-005", catalog: "Transactions", layer: "Silver", dimension: "Validity", severity: "P1", expression: "channel IN ('POS','ECOMMERCE')", note: "Governed channel domain" },
  { id: "DQ-TRN-SLV-009", catalog: "Transactions", layer: "Silver", dimension: "Referential", severity: "P1", expression: "product_id IS NULL OR product_id IN (SELECT product_id FROM silver.products)", note: "Zero orphan baseline" },
  { id: "DQ-TRN-SLV-010", catalog: "Transactions", layer: "Silver", dimension: "Master coverage", severity: "P2", expression: "transactions with customer_id in silver.customers >= 90% [TBC]", note: "Current baseline 32% — known gap" },
  { id: "DQ-TRN-SLV-011", catalog: "Transactions", layer: "Silver", dimension: "Completeness", severity: "P2", expression: "product_id IS NOT NULL for ECOMMERCE rows [TBC]", note: "1000/3000 NULL baseline; order lines required" },
  { id: "DQ-TRN-SLV-013", catalog: "Transactions", layer: "Silver", dimension: "Referential", severity: "P2", expression: "member_id IN (SELECT customer_id FROM silver.customers)", note: "16 orphan baseline" },
  { id: "DQ-TRN-XLY-001", catalog: "Transactions", layer: "Gold", dimension: "Recon", severity: "P1", expression: "SUM(sales_daily_agg.daily_revenue) == SUM(silver.transactions.transaction_amount)", note: "Baseline pass" },
  { id: "DQ-TRN-XLY-004", catalog: "Transactions", layer: "Gold", dimension: "De-identification", severity: "P1", expression: "no direct PII in gold transaction-derived tables", note: "Inherits loyalty de-identification rule" },
  { id: "DQ-GLD-SDA-001", catalog: "Gold Aggregates", layer: "Gold", dimension: "Completeness", severity: "P1", expression: "transaction_date IS NOT NULL", note: "Sales daily aggregate" },
  { id: "DQ-GLD-SDA-006", catalog: "Gold Aggregates", layer: "Gold", dimension: "Recon", severity: "P1", expression: "SUM(daily_revenue) == SUM(silver transaction_amount)", note: "Baseline exact match" },
  { id: "DQ-GLD-PP-001", catalog: "Gold Aggregates", layer: "Gold", dimension: "Completeness/Validity", severity: "P1", expression: "product_id IS NOT NULL AND total_sales_qty >= 0 AND total_revenue >= 0", note: "Enforced on product_performance" },
  { id: "DQ-GLD-C360-003", catalog: "Gold Aggregates", layer: "Gold", dimension: "De-identification", severity: "P1", expression: "no email, mobile_phone, full_name or street_address columns", note: "Customer 360 PII-free check" },
  { id: "DQ-GLD-EVD-001", catalog: "Gold Aggregates", layer: "Evidence", dimension: "Timeliness", severity: "P2", expression: "latest check_timestamp within 26h", note: "Daily 06:30 SAST monitoring-of-monitoring" },
];

function DataQualityView({ records, dashboard, canManage, busyAction, runAction }: { records: QuarantineRecord[]; dashboard: Dashboard | null; canManage: boolean; busyAction: string; runAction: (id: string, action: "accept" | "reject" | "replay") => void }) {
  const [tab, setTab] = useState<DataQualityTab>("Quarantine review");
  const [ruleCatalog, setRuleCatalog] = useState<"All" | RuleCatalogEntry["catalog"]>("All");
  const [ruleSearch, setRuleSearch] = useState("");
  const [selectedRecordId, setSelectedRecordId] = useState(records[0]?.id ?? "");
  const selectedRecord = records.find((record) => record.id === selectedRecordId) ?? records[0];
  const [selectedRootCause, setSelectedRootCause] = useState<QuarantineRecord["root_cause"]>(selectedRecord?.root_cause ?? "Source defect");

  useEffect(() => {
    if (records.length > 0 && !records.some((record) => record.id === selectedRecordId)) {
      setSelectedRecordId(records[0].id);
    }
  }, [records, selectedRecordId]);

  useEffect(() => {
    if (selectedRecord) setSelectedRootCause(selectedRecord.root_cause);
  }, [selectedRecord?.id, selectedRecord?.root_cause]);

  const visibleRules = RULE_CATALOG.filter((rule) =>
    (ruleCatalog === "All" || rule.catalog === ruleCatalog)
    && `${rule.id} ${rule.dimension} ${rule.expression} ${rule.note}`.toLowerCase().includes(ruleSearch.toLowerCase())
  );

  return (
    <section className="data-quality-workspace">
      <div className="data-quality-tabs" role="tablist" aria-label="Data quality sections">
        {(["Quarantine review", "Quality trends", "Rules"] as DataQualityTab[]).map((name) => (
          <button key={name} type="button" role="tab" aria-selected={tab === name} className={tab === name ? "active" : ""} onClick={() => setTab(name)}>{name}</button>
        ))}
      </div>

      {tab === "Quarantine review" && (
        <div role="tabpanel">
          <article className="panel">
            <div className="panel-heading"><div><h2>Quarantine review</h2><p>Critical failures require a steward decision</p></div></div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Record</th><th>Source</th><th>Failed rule</th><th>Severity</th><th>Root cause</th><th>Status</th></tr></thead>
                <tbody>{records.map((record) => (
                  <tr
                    key={record.id}
                    className={selectedRecord?.id === record.id ? "selected-record" : ""}
                    onClick={() => setSelectedRecordId(record.id)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        setSelectedRecordId(record.id);
                      }
                    }}
                    tabIndex={0}
                    aria-selected={selectedRecord?.id === record.id}
                  >
                    <td><strong>{record.id}</strong></td><td>{record.source}</td><td>{record.failed_rule}</td><td><span className={`severity ${record.severity.toLowerCase()}`}>{record.severity}</span></td><td>{record.root_cause}</td><td><span className={`status ${record.status.toLowerCase()}`}>{record.status}</span></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </article>
          {selectedRecord ? (
            <article className="panel selected-record-review">
              <div className="panel-heading">
                <div><h2>Review selected record</h2><p>{selectedRecord.id} · {selectedRecord.source}</p></div>
                <span className={`status ${selectedRecord.status.toLowerCase()}`}>{selectedRecord.status}</span>
              </div>
              <dl className="selected-record-details">
                <div><dt>Failed rule</dt><dd>{selectedRecord.failed_rule}</dd></div>
                <div><dt>Severity</dt><dd><span className={`severity ${selectedRecord.severity.toLowerCase()}`}>{selectedRecord.severity}</span></dd></div>
                <div><dt>Root cause</dt><dd>
                  <select value={selectedRootCause} onChange={(event) => setSelectedRootCause(event.target.value as QuarantineRecord["root_cause"])}>
                    <option>Source defect</option>
                    <option>Mapping gap</option>
                    <option>Rule defect</option>
                  </select>
                </dd></div>
              </dl>
              <p className="selected-record-guidance">Classify the cause, correct the source or mapping if possible, then replay through the same gates. If the failure is accepted operationally, record the Data Owner and waiver expiry.</p>
              {canManage && (
                <div className="selected-record-actions">
                  <button type="button" className="primary" disabled={Boolean(busyAction)} onClick={() => runAction(selectedRecord.id, "replay")}>{busyAction === `${selectedRecord.id}:replay` ? "Replaying…" : "Correct and replay"}</button>
                  <button type="button" disabled={Boolean(busyAction) || selectedRecord.status !== "Open"} onClick={() => runAction(selectedRecord.id, "accept")}>{busyAction === `${selectedRecord.id}:accept` ? "Accepting…" : "Accept with exception"}</button>
                  <button type="button" disabled={Boolean(busyAction) || selectedRecord.status !== "Open"} onClick={() => runAction(selectedRecord.id, "reject")}>{busyAction === `${selectedRecord.id}:reject` ? "Rejecting…" : "Reject"}</button>
                </div>
              )}
            </article>
          ) : (
            <article className="panel"><p>No quarantined records are currently available for review.</p></article>
          )}
          <article className="workflow">
            <h2>Quarantine workflow</h2>
            <p><strong>Gate 1 or 2 failure</strong> → quarantine store → domain steward review → corrected replay through the same gates or a time-boxed Data Owner exception.</p>
          </article>
        </div>
      )}

      {tab === "Quality trends" && (
        <div role="tabpanel" className="quality-trends">
          <div className="metric-grid">
            <article className="highlight"><span>Quarantine rate</span><strong>{dashboard?.quarantineRate ?? 0}%</strong><small>Target under 1%</small></article>
            <article><span>Gold freshness</span><strong>{dashboard?.goldFreshnessMinutes ?? 0} min</strong><small>Target 30 min</small></article>
            <article><span>Batch halt threshold</span><strong>5%</strong><small>Promotions halt above threshold</small></article>
            <article><span>Evidence window</span><strong>26h</strong><small>Daily monitoring SLA</small></article>
          </div>
          <div className="quality-dashboard-heading">
            <div><h2>Stewardship trends</h2><p>Illustrative daily and run-level signals; replace values with gold.dq_dataset_check_results feeds.</p></div>
            <span>Last 7 runs</span>
          </div>
          <div className="quality-chart-grid">
            <article className="chart-card">
              <div className="chart-card-heading"><div><h3>Quarantine rate trend</h3><p>Percent of records quarantined</p></div><strong className="chart-kpi good">{dashboard?.quarantineRate ?? 0.7}%</strong></div>
              <svg className="line-chart" viewBox="0 0 420 170" role="img" aria-label="Quarantine rate line chart">
                <line x1="34" y1="25" x2="34" y2="138" /><line x1="34" y1="138" x2="405" y2="138" />
                <line className="target-line" x1="34" y1="84" x2="405" y2="84" />
                <polyline points="34,104 95,96 156,112 217,91 278,99 339,88 405,94" />
                {[34,95,156,217,278,339,405].map((x, index) => <circle key={x} cx={x} cy={[104,96,112,91,99,88,94][index]} r="4" />)}
              </svg>
              <div className="chart-axis"><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span><span>Sun</span></div>
              <p className="chart-caption"><span className="legend-line">—</span> Actual <span className="legend-target">- -</span> 1% target</p>
            </article>

            <article className="chart-card">
              <div className="chart-card-heading"><div><h3>Gold freshness</h3><p>Intraday sales summary lag</p></div><strong className="chart-kpi">{dashboard?.goldFreshnessMinutes ?? 24}m</strong></div>
              <div className="freshness-gauge" style={{ "--gauge": `${Math.min(100, ((dashboard?.goldFreshnessMinutes ?? 24) / 30) * 100)}%` } as CSSProperties}>
                <div><strong>{dashboard?.goldFreshnessMinutes ?? 24}</strong><span>minutes</span></div>
              </div>
              <div className="gauge-scale"><span>0m</span><span>30m target</span></div>
              <p className="chart-caption">Within the 30-minute operational target.</p>
            </article>

            <article className="chart-card">
              <div className="chart-card-heading"><div><h3>Check outcomes</h3><p>Latest dataset check run</p></div><strong className="chart-kpi good">92%</strong></div>
              <div className="donut-layout">
                <div className="donut outcomes-donut"><span><strong>92%</strong><small>pass</small></span></div>
                <div className="donut-legend"><span><i className="pass" />Pass <strong>46</strong></span><span><i className="warn" />Warn <strong>3</strong></span><span><i className="fail" />Fail <strong>1</strong></span></div>
              </div>
            </article>

            <article className="chart-card">
              <div className="chart-card-heading"><div><h3>Severity posture</h3><p>P1 block vs P2 monitor</p></div></div>
              <div className="stacked-severity" aria-label="P1 and P2 rule counts">
                <div className="stacked-severity-bar"><i className="p1" style={{ width: "38%" }} /><i className="p2" style={{ width: "62%" }} /></div>
              </div>
              <div className="severity-counts"><div><i className="p1" /><span>P1 / BLOCK</span><strong>19</strong></div><div><i className="p2" /><span>P2 / WARN</span><strong>31</strong></div></div>
              <p className="chart-caption">Silver P1 rules block; P2 rules measure or warn.</p>
            </article>

            <article className="chart-card">
              <div className="chart-card-heading"><div><h3>Checks by layer</h3><p>Pass rate by pipeline layer</p></div></div>
              <div className="horizontal-bars">
                <div><span>Staging</span><i><b style={{ width: "88%" }} /></i><strong>88%</strong></div>
                <div><span>Bronze</span><i><b style={{ width: "76%" }} /></i><strong>76%</strong></div>
                <div><span>Silver</span><i><b style={{ width: "94%" }} /></i><strong>94%</strong></div>
                <div><span>Gold</span><i><b style={{ width: "97%" }} /></i><strong>97%</strong></div>
              </div>
            </article>

            <article className="chart-card">
              <div className="chart-card-heading"><div><h3>Open incidents by domain</h3><p>Current quarantine ownership</p></div></div>
              <div className="vertical-bars" aria-label="Open incidents by domain">
                <div><i style={{ height: "30%" }} /><span>Cust.</span><strong>3</strong></div>
                <div><i style={{ height: "80%" }} /><span>Prod.</span><strong>8</strong></div>
                <div><i style={{ height: "100%" }} /><span>Trans.</span><strong>10</strong></div>
                <div><i style={{ height: "50%" }} /><span>Gold</span><strong>5</strong></div>
              </div>
            </article>

            <article className="chart-card">
              <div className="chart-card-heading"><div><h3>Recon status</h3><p>Cross-layer agreement</p></div></div>
              <div className="recon-status">
                <div className="pass"><i>✓</i><span><strong>Transactions → Gold</strong><small>Exact revenue match</small></span></div>
                <div className="pass"><i>✓</i><span><strong>Products → Gold</strong><small>20 of 20 master rows</small></span></div>
                <div className="warn"><i>!</i><span><strong>Transactions → Customer</strong><small>32% coverage; proposed 90%</small></span></div>
              </div>
            </article>

            <article className="chart-card">
              <div className="chart-card-heading"><div><h3>Rule catalog coverage</h3><p>Implemented vs catalogued rules</p></div><strong className="chart-kpi">68%</strong></div>
              <div className="coverage-layout">
                <div className="donut coverage-donut"><span><strong>68%</strong><small>covered</small></span></div>
                <div className="coverage-stats"><span><strong>34</strong> implemented</span><span><strong>16</strong> gaps / TBC</span></div>
              </div>
            </article>

            <article className="chart-card">
              <div className="chart-card-heading"><div><h3>Exception aging</h3><p>Active waivers by remaining days</p></div></div>
              <div className="horizontal-bars exception-bars">
                <div><span>0–7d</span><i><b style={{ width: "20%" }} /></i><strong>2</strong></div>
                <div><span>8–30d</span><i><b style={{ width: "50%" }} /></i><strong>5</strong></div>
                <div><span>31–60d</span><i><b style={{ width: "30%" }} /></i><strong>3</strong></div>
                <div><span>Expired</span><i><b style={{ width: "10%" }} /></i><strong>1</strong></div>
              </div>
            </article>

            <article className="chart-card">
              <div className="chart-card-heading"><div><h3>Evidence timeliness</h3><p>Daily DQ evidence runs (06:30 SAST)</p></div></div>
              <div className="timeline-chart">
                {["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map((day, index) => (
                  <div key={day}><span>{day}</span><i className={index === 5 ? "late" : ""} /><small>{[41,38,44,37,42,65,39][index]}m</small></div>
                ))}
              </div>
              <p className="chart-caption">26-hour monitoring window; Saturday run outside visual target.</p>
            </article>
          </div>
        </div>
      )}

      {tab === "Rules" && (
        <div role="tabpanel" className="rule-catalog-workspace">
          <article className="panel">
            <div className="panel-heading"><div><h2>Rule catalogs</h2><p>Products, transactions and Gold aggregates — baseline 2026-12-19</p></div></div>
            <div className="rule-catalog-controls">
              <label>Catalog<select value={ruleCatalog} onChange={(event) => setRuleCatalog(event.target.value as "All" | RuleCatalogEntry["catalog"])}><option>All</option><option>Products</option><option>Transactions</option><option>Gold Aggregates</option></select></label>
              <label>Search rules<input value={ruleSearch} onChange={(event) => setRuleSearch(event.target.value)} placeholder="Rule ID, dimension or expression" /></label>
            </div>
            <div className="table-wrap rule-catalog-table">
              <table>
                <thead><tr><th>Rule</th><th>Catalog / layer</th><th>Dimension</th><th>Severity</th><th>Expression / metric</th><th>Stewardship note</th></tr></thead>
                <tbody>{visibleRules.map((rule) => (
                  <tr key={rule.id}><td><strong>{rule.id}</strong></td><td>{rule.catalog}<small>{rule.layer}</small></td><td>{rule.dimension}</td><td><span className={`severity ${rule.severity.toLowerCase()}`}>{rule.severity}</span></td><td><code>{rule.expression}</code></td><td>{rule.note}</td></tr>
                ))}</tbody>
              </table>
            </div>
          </article>
          <article className="panel standards-summary">
            <h2>Standards and stewardship context</h2>
            <div className="quality-trend-grid">
              <div><span>Steward domains</span><strong>Customer/Loyalty, Products, Transactions, Sales/Gold</strong><small>Domain stewards own catalogs, incidents and quarterly review.</small></div>
              <div><span>Change control</span><strong>Steward + Data Owner sign-off</strong><small>Schema changes require steward review; Restricted-PII changes also require the Information Officer.</small></div>
              <div><span>Classification</span><strong>Restricted PII → Internal</strong><small>Direct identifiers stay in staging/bronze/silver; gold and analytics are PII-free by design.</small></div>
              <div><span>Governed domains</span><strong>Currency, channel, payment and master domains</strong><small>Domain changes follow source investigation, steward sign-off and rule/catalog updates.</small></div>
            </div>
            <p className="catalog-gap">The Loyalty PII catalog was referenced in the framework but was not included in the supplied products, transactions and Gold aggregate catalogs.</p>
          </article>
        </div>
      )}
    </section>
  );
}

export default App;
