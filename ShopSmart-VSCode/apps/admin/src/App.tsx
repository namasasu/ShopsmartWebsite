import { useEffect, useMemo, useState } from "react";

type Page = "Dashboard" | "Performance" | "Catalogue" | "Inventory" | "Orders" | "Customers" | "Support" | "Data quality" | "Users" | "My account";
type OrderStatus = "Awaiting payment" | "Confirmed" | "Processing" | "Ready for collection" | "Delayed" | "Completed" | "Cancelled";

interface Product {
  sku: string;
  name: string;
  category: "Pantry" | "Home" | "Tech" | "Fashion";
  price: number;
  wasPrice: number | null;
  image: string;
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
  assigned_admin_id: string | null;
  created_at: string;
  updated_at: string;
  last_message?: string;
  last_sender_type?: "customer" | "admin";
  message_count?: number;
}

interface SupportMessage {
  message_id: string;
  conversation_id: string;
  sender_type: "customer" | "admin";
  sender_name: string;
  body: string;
  created_at: string;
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

const money = (value: number) =>
  new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR" }).format(value);

const STOREFRONT_URL = "http://localhost:5183";
const PAGE_PERMISSIONS: Record<Page, string[]> = {
  Dashboard: ["dashboard:view"],
  Performance: ["performance:view"],
  Catalogue: ["catalogue:view", "catalogue:manage"],
  Inventory: ["inventory:view", "inventory:manage"],
  Orders: ["orders:view", "orders:manage"],
  Customers: ["customers:view", "customers:manage"],
  Support: ["support:view", "support:reply"],
  "Data quality": ["data_quality:view", "data_quality:manage"],
  Users: ["access:manage"],
  "My account": []
};
const PAGE_ORDER: Page[] = ["Dashboard", "Performance", "Catalogue", "Inventory", "Orders", "Customers", "Support", "Data quality", "Users", "My account"];
const firstPermittedPage = (permissions: string[]): Page => PAGE_ORDER.find((page) =>
  PAGE_PERMISSIONS[page].some((permission) => permissions.includes(permission)
    || (permission.endsWith(":view") && permissions.includes(`${permission.split(":")[0]}:manage`)))
) ?? "My account";

function App() {
  const [adminToken, setAdminToken] = useState(() => sessionStorage.getItem("shopsmart_admin_token") ?? "");
  const [adminUserId, setAdminUserId] = useState("");
  const [adminName, setAdminName] = useState("");
  const [adminPermissions, setAdminPermissions] = useState<string[]>([]);
  const [sessionChecking, setSessionChecking] = useState(Boolean(sessionStorage.getItem("shopsmart_admin_token")));
  const [page, setPage] = useState<Page>("Dashboard");
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [quarantine, setQuarantine] = useState<QuarantineRecord[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [inventoryLocations, setInventoryLocations] = useState<InventoryLocation[]>([]);
  const [adminUsers, setAdminUsers] = useState<AdminUser[]>([]);
  const [permissionDefinitions, setPermissionDefinitions] = useState<PermissionDefinition[]>([]);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [isAddingProduct, setIsAddingProduct] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const adminAuthorization = { Authorization: `Bearer ${adminToken}` };
  const hasPermission = (permission: string) => adminPermissions.includes(permission);
  const canView = (targetPage: Page) => PAGE_PERMISSIONS[targetPage].some((permission) =>
    hasPermission(permission) || (permission.endsWith(":view") && hasPermission(`${permission.split(":")[0]}:manage`))
  ) || targetPage === "My account";

  useEffect(() => {
    if (!adminToken) return;
    const verifySession = async () => {
      try {
        const response = await fetch("/api/admin/session", {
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
          ? fetch(endpoint, { headers: adminAuthorization })
          : Promise.resolve(null);
        const [dashboardResponse, productsResponse, ordersResponse, customersResponse, quarantineResponse, inventoryResponse, locationsResponse, usersResponse, permissionsResponse] = await Promise.all([
          request(hasPermission("dashboard:view") || hasPermission("performance:view"), "/api/admin/dashboard"),
          request(canView("Catalogue"), "/api/admin/products"),
          request(canView("Orders"), "/api/admin/orders"),
          request(canView("Customers"), "/api/admin/customers"),
          request(canView("Data quality"), "/api/admin/data-quality"),
          request(canView("Inventory"), "/api/admin/inventory"),
          request(canView("Inventory"), "/api/admin/inventory/locations"),
          request(hasPermission("access:manage"), "/api/admin/users"),
          request(hasPermission("access:manage"), "/api/admin/permissions")
        ]);
        const responses = [dashboardResponse, productsResponse, ordersResponse, customersResponse, quarantineResponse, inventoryResponse, locationsResponse, usersResponse, permissionsResponse]
          .filter((response): response is Response => response !== null);
        if (responses.some((response) => !response.ok)) throw new Error("Some admin data could not be loaded for your permissions");
        if (dashboardResponse) setDashboard(await dashboardResponse.json() as Dashboard);
        if (productsResponse) setProducts(await productsResponse.json() as Product[]);
        if (ordersResponse) setOrders(await ordersResponse.json() as Order[]);
        if (customersResponse) setCustomers(await customersResponse.json() as Customer[]);
        if (quarantineResponse) setQuarantine(await quarantineResponse.json() as QuarantineRecord[]);
        if (inventoryResponse) setInventory(await inventoryResponse.json() as InventoryItem[]);
        if (locationsResponse) setInventoryLocations(await locationsResponse.json() as InventoryLocation[]);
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
    const response = await fetch(isAddingProduct ? "/api/admin/products" : `/api/admin/products/${selectedProduct.sku}`, {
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
    const response = await fetch(`/api/admin/data-quality/${id}/action`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...adminAuthorization },
      body: JSON.stringify({ action })
    });
    if (!response.ok) {
      setError("Data quality action failed");
      return;
    }
    const result = await response.json() as QuarantineRecord & { replayed?: boolean };
    setQuarantine((current) => current.map((item) => item.id === result.id ? result : item));
    setNotice(action === "replay" ? `${id} replayed through all gates` : `${id} ${action}ed`);
  };

  const updateOrderStatus = async (orderId: string, status: OrderStatus, collectedBy?: string) => {
    const response = await fetch(`/api/admin/orders/${orderId}/status`, {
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
    const response = await fetch(`/api/admin/orders/${orderId}/delivery-date`, {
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
    const [inventoryResponse, locationsResponse] = await Promise.all([
      fetch("/api/admin/inventory", { headers: adminAuthorization }),
      fetch("/api/admin/inventory/locations", { headers: adminAuthorization })
    ]);
    if (!inventoryResponse.ok || !locationsResponse.ok) throw new Error("Inventory could not be refreshed");
    setInventory(await inventoryResponse.json() as InventoryItem[]);
    setInventoryLocations(await locationsResponse.json() as InventoryLocation[]);
  };

  const refreshAdminUsers = async () => {
    const [usersResponse, permissionsResponse] = await Promise.all([
      fetch("/api/admin/users", { headers: adminAuthorization }),
      fetch("/api/admin/permissions", { headers: adminAuthorization })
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
    setPage("Dashboard");
  };

  if (sessionChecking) {
    return <main className="admin-login-page"><p>Checking admin session…</p></main>;
  }

  if (!adminToken) {
    return <AdminLogin onLogin={(token, userId, name, permissions) => {
      sessionStorage.setItem("shopsmart_admin_token", token);
      setAdminToken(token);
      setAdminUserId(userId);
      setAdminName(name);
      setAdminPermissions(permissions);
      setPage(firstPermittedPage(permissions));
    }} />;
  }

  return (
    <div className="admin-shell">
      <aside className="sidebar">
        <div className="brand"><span>S</span><strong>ShopSmart Admin</strong></div>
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

        {!PAGE_ORDER.some((targetPage) => targetPage !== "My account" && canView(targetPage)) && <article className="panel access-denied"><h2>No admin sections assigned</h2><p>Ask a system administrator to grant the permissions required for your role.</p></article>}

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
          <SupportView adminToken={adminToken} canReply={hasPermission("support:reply")} onError={setError} onNotice={setNotice} />
        )}
        {page === "Data quality" && (
          <DataQualityView records={quarantine} canManage={hasPermission("data_quality:manage")} runAction={(id, action) => void runQualityAction(id, action)} />
        )}
        {page === "Users" && hasPermission("access:manage") && (
          <AccessControlView users={adminUsers} permissions={permissionDefinitions} adminToken={adminToken} currentUserId={adminUserId} refreshUsers={refreshAdminUsers} onNotice={setNotice} onError={setError} />
        )}
        {page === "My account" && (
          <MyAccountView adminToken={adminToken} adminName={adminName} onNotice={setNotice} onError={setError} />
        )}
      </main>
    </div>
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
  const [selectedId, setSelectedId] = useState("");
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);

  const loadInbox = async () => {
    try {
      const response = await fetch(`/api/admin/support/conversations?status=${filter}`, {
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
      const response = await fetch(`/api/admin/support/conversations/${conversationId}`, {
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
      const response = await fetch(`/api/admin/support/conversations/${selectedId}/messages`, {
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

  const updateConversation = async (patch: { status?: "open" | "resolved"; assign_to_me?: boolean }) => {
    if (!selectedId) return;
    const response = await fetch(`/api/admin/support/conversations/${selectedId}`, {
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

  return (
    <section className="support-workspace">
      <article className="panel support-inbox">
        <div className="panel-heading"><div><h2>Customer conversations</h2><p>Open cases are shown first and refresh automatically.</p></div></div>
        <label className="support-filter">Show conversations<select value={filter} onChange={(event) => setFilter(event.target.value as typeof filter)}><option value="open">Open</option><option value="resolved">Resolved</option><option value="all">All</option></select></label>
        <div className="support-conversation-list">
          {conversations.map((conversation) => (
            <button key={conversation.conversation_id} className={selectedId === conversation.conversation_id ? "selected" : ""} onClick={() => setSelectedId(conversation.conversation_id)}>
              <span className="support-conversation-heading"><strong>{conversation.customer_name}</strong><small className={`support-status ${conversation.status}`}>{conversation.status}</small></span>
              <small>{conversation.customer_email}</small>
              <span className="support-preview">{conversation.last_message || "No messages yet"}</span>
              <small>{new Date(conversation.updated_at).toLocaleString("en-ZA")}</small>
            </button>
          ))}
          {conversations.length === 0 && <p className="empty-state">No conversations in this view.</p>}
        </div>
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

function AdminLogin({ onLogin }: { onLogin: (token: string, userId: string, name: string, permissions: string[]) => void }) {
  const [email, setEmail] = useState("admin@shopsmart.co.za");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const login = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/admin/login", {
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

  return (
    <main className="admin-login-page">
      <section className="admin-login-card">
        <div className="admin-login-brand"><span>S</span><div><strong>ShopSmart Admin</strong><small>Operations console</small></div></div>
        <p className="eyebrow">Secure administration</p>
        <h1>Welcome back.</h1>
        <p>Sign in to manage catalogue, orders, customers and platform performance.</p>
        <form onSubmit={(event) => void login(event)}>
          <label>Email address<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
          <label>Password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
          {error && <p role="alert" className="error">{error}</p>}
          <button className="primary" type="submit" disabled={loading}>{loading ? "Signing in…" : "Sign in to admin"}</button>
        </form>
        <small className="demo-login">Use the administrator credentials configured for this ShopSmart environment.</small>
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
              <div key={item.hour}><i style={{ height: `${item.count / maxHourlyOrders * 100}%` }} /><small>{item.hour.slice(0, 2)}</small></div>
            ))}
          </div>
        </article>
        <article className="panel graph-card">
          <div className="graph-heading"><div><h2>Revenue by category</h2><p>Sales contribution by aisle</p></div><span>{money(dashboard.revenueToday)}</span></div>
          <div className="horizontal-chart">
            {dashboard.categoryRevenue.map((item) => (
              <div key={item.category}><span>{item.category}</span><div><i style={{ width: `${item.revenue / maxCategoryRevenue * 100}%` }} /></div><strong>{money(item.revenue)}</strong></div>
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
              <div key={item.eventType}><span>{item.eventType}</span><div><i style={{ width: `${item.count / maxEventCount * 100}%` }} /></div><strong>{item.count}</strong></div>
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
  selectedProduct: Product | null;
  setSelectedProduct: (product: Product | null) => void;
  saveProduct: () => void;
  startAddingProduct: () => void;
  isAdding: boolean;
  cancelProduct: () => void;
}) {
  return (
    <section className="split-page">
      <article className="panel">
        <div className="panel-heading"><div><h2>Catalogue</h2><p>{activeCount} of {products.length} products active</p></div>{canManage && <button className="primary" onClick={startAddingProduct}>Add product</button>}</div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Product</th><th>SKU</th><th>GTIN</th><th>Price</th><th>Status</th></tr></thead>
            <tbody>{products.map((product) => (
              <tr className={selectedProduct?.sku === product.sku ? "selected" : ""} key={product.sku} onClick={() => { if (canManage) setSelectedProduct({ ...product }); }}>
                <td><div className="product-cell"><img src={product.image} alt="" /><div><strong>{product.name}</strong><small>{product.category}</small></div></div></td>
                <td>{product.sku}</td><td>{product.gtin ?? "—"}</td><td>{money(product.price)}</td><td><span className={`status ${product.status.toLowerCase()}`}>{product.status}</span></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </article>
      {canManage && selectedProduct && (
        <aside className="edit-panel">
          <h2>{isAdding ? "Add product" : "Edit product"}</h2>
          <div className="edit-photo"><img src={selectedProduct.image} alt={selectedProduct.name} /><span>{selectedProduct.category}</span></div>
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
  adminToken,
  canManage,
  refreshInventory,
  onNotice,
  onError
}: {
  items: InventoryItem[];
  locations: InventoryLocation[];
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
      const response = await fetch(`/api/admin/inventory/movements?${params}`, {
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
      const response = await fetch(endpoint, {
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
        <div className="inventory-filters">
          <label>Search SKU or product<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="SKU or product name" /></label>
          <label>Location<select value={locationFilter} onChange={(event) => setLocationFilter(event.target.value)}><option value="all">All locations</option>{locations.map((location) => <option key={location.location_id} value={location.location_id}>{location.name}</option>)}</select></label>
          <label>Stock status<select value={stockFilter} onChange={(event) => setStockFilter(event.target.value)}><option value="all">All stock</option><option value="low">At or below reorder point</option><option value="out">Out of stock</option></select></label>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Product / SKU</th><th>Location</th><th>On hand</th><th>Reserved</th><th>Available</th><th>Expired</th><th>Reorder point</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>{filtered.map((item) => {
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

  const loadSourceEvent = async (orderId: string) => {
    setSourceLoading(true);
    setSourceError("");
    setSourceTrace(null);
    try {
      const response = await fetch(`/api/admin/orders/${orderId}/trace`, {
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
            <tbody>{orders.map((order) => (
              <tr className={selectedOrder?.order_id === order.order_id ? "selected" : ""} key={order.order_id} onClick={() => setSelectedOrder(order)}>
                <td>{order.order_id}</td><td>{money(order.total)}</td><td>{order.province}</td><td>{order.delivery_method === "collect" ? "Click & collect" : "Standard"}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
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
                <code key={event.event_id}>{event.event_type} · {event.event_id}<small>{event.topic} · {event.event_time}</small></code>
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
  const [trace, setTrace] = useState<OrderTrace | null>(null);
  const [traceOrderId, setTraceOrderId] = useState("");
  const [traceError, setTraceError] = useState("");
  const [deliveryDates, setDeliveryDates] = useState<Record<string, string>>({});
  const [collectionSignatories, setCollectionSignatories] = useState<Record<string, string>>({});

  const filteredCustomers = customers.filter((customer) => {
    const query = search.toLowerCase();
    return customer.name.toLowerCase().includes(query)
      || customer.email.toLowerCase().includes(query)
      || customer.customer_id.toLowerCase().includes(query);
  });

  const loadTrace = async (orderId: string) => {
    setTraceOrderId(orderId);
    setTraceError("");
    try {
      const response = await fetch(`/api/admin/orders/${orderId}/trace`, {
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
        <label className="customer-search">Search customers<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, email or customer ID" /></label>
        <div className="customer-list">
          {filteredCustomers.map((customer) => (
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
                  {trace.source_events.map((event) => <code key={event.event_id}>{event.event_type} · {event.event_id}<small>{event.topic} · {event.event_time}</small></code>)}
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

function MyAccountView({ adminToken, adminName, onNotice, onError }: {
  adminToken: string;
  adminName: string;
  onNotice: (notice: string) => void;
  onError: (error: string) => void;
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
      const response = await fetch("/api/admin/change-password", {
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
      <article className="panel account-summary"><p className="eyebrow">My account</p><h2>{adminName}</h2><p>Change your password here. You will stay signed in on this device.</p></article>
      <article className="panel account-password-panel">
        <div className="panel-heading"><div><h2>Change password</h2><p>Enter your current password, then choose a new password of at least 12 characters.</p></div></div>
        <form className="account-password-form" onSubmit={(event) => void changePassword(event)}>
          <label>Current password<input type="password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} autoComplete="current-password" required /></label>
          <label>New password<input type="password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} minLength={12} autoComplete="new-password" required /></label>
          <label>Confirm new password<input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} minLength={12} autoComplete="new-password" required /></label>
          <div className="access-form-actions"><button className="primary" disabled={saving}>{saving ? "Updating…" : "Change password"}</button></div>
        </form>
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
  const [granted, setGranted] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const createUser = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    onError("");
    try {
      const response = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ name, email, password, permissions: granted })
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "User could not be created");
      await refreshUsers();
      onNotice(`Created user account for ${email.trim().toLowerCase()}`);
      setName("");
      setEmail("");
      setPassword("");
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
      const response = await fetch(`/api/admin/users/${user.user_id}`, {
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

function DataQualityView({ records, canManage, runAction }: { records: QuarantineRecord[]; canManage: boolean; runAction: (id: string, action: "accept" | "reject" | "replay") => void }) {
  return (
    <section>
      <article className="panel">
        <div className="panel-heading"><div><h2>Quarantine review</h2><p>Critical failures require a steward decision</p></div></div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Record</th><th>Source</th><th>Failed rule</th><th>Root cause</th><th>Status</th>{canManage && <th>Action</th>}</tr></thead>
            <tbody>{records.map((record) => (
              <tr key={record.id}>
                <td>{record.id}</td><td>{record.source}</td><td>{record.failed_rule}</td><td>{record.root_cause}</td><td><span className={`status ${record.status.toLowerCase()}`}>{record.status}</span></td>
                {canManage && <td className="actions"><button onClick={() => runAction(record.id, "replay")}>Replay</button><button onClick={() => runAction(record.id, "accept")}>Accept</button><button onClick={() => runAction(record.id, "reject")}>Reject</button></td>}
              </tr>
            ))}</tbody>
          </table>
        </div>
      </article>
      <article className="workflow">
        <h2>Quarantine workflow</h2>
        <p><strong>Gate 1 or 2 failure</strong> → quarantine store → steward review → corrected replay or documented exception.</p>
      </article>
    </section>
  );
}

export default App;
