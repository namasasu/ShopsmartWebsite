// Storefront Application - ShopSmart Nexus Customer Shopping Experience
// Manages product catalog, cart, checkout, customer accounts, and collection points

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "./api";

type Category = "All" | "Pantry" | "Home" | "Tech" | "Fashion";
type DeliveryMethod = "standard" | "collect";

interface Product {
  sku: string;
  name: string;
  category: Exclude<Category, "All">;
  subcategory?: string;
  price: number;
  wasPrice: number | null;
  description: string;
  image: string;
  images?: string[];
  colors?: string[];
  sizes?: string[];
  status: "Active" | "Hidden";
  available_quantity: number;
}

interface CataloguePage {
  items: Product[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  categories: string[];
  subcategories: string[];
}

interface EventEnvelope {
  event_id: string;
  event_type: string;
  topic: "ecom.clickstream" | "ecom.orders";
  event_time: string;
  session_id: string;
  channel: "web";
  [key: string]: unknown;
}

interface CartLine {
  sku: string;
  quantity: number;
}

interface CustomerOrder {
  order_id: string;
  lines: Array<{ sku: string; quantity: number; unit_price: number }>;
  customer_name: string;
  phone_country_code: string;
  phone_number: string;
  address_line1: string;
  address_line2: string;
  city: string;
  postal_code: string;
  subtotal: number;
  delivery_fee: number;
  total: number;
  vat_included: number;
  delivery_method: "standard" | "collect";
  province: string;
  consent_marketing: boolean;
  consent_profiling: boolean;
  status: "Awaiting payment" | "Confirmed" | "Processing" | "Ready for collection" | "Delayed" | "Completed" | "Cancelled";
  status_history: Array<{ status: string; changed_at: string }>;
  created_at: string;
}

interface CustomerAccount {
  customer_id: string;
  name: string;
  email: string;
  phone: string;
  consent_marketing: boolean;
  consent_profiling: boolean;
  order_count: number;
  lifetime_value: number;
  orders: CustomerOrder[];
}

interface CustomerTrace {
  order_id: string;
  source_events: Array<{
    event_id: string;
    event_type: string;
    topic: string;
    event_time: string;
  }>;
  trace: Array<{ stage: string; state: string; time: string; detail: string }>;
}

const categories: Category[] = ["All", "Pantry", "Home", "Tech", "Fashion"];
const PAGE_SIZE = 12;
const provinces = [
  "Eastern Cape", "Free State", "Gauteng", "KwaZulu-Natal", "Limpopo",
  "Mpumalanga", "Northern Cape", "North West", "Western Cape"
];
const countryCodes = [
  { country: "South Africa", code: "+27" },
  { country: "Botswana", code: "+267" },
  { country: "Namibia", code: "+264" },
  { country: "Lesotho", code: "+266" },
  { country: "Eswatini", code: "+268" },
  { country: "Zimbabwe", code: "+263" }
];

const money = (value: number) =>
  new Intl.NumberFormat("en-ZA", { style: "currency", currency: "ZAR" }).format(value);

function createId() {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }

  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }

  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function southAfricanTime() {
  return new Date(Date.now() + 2 * 60 * 60 * 1000)
    .toISOString()
    .replace("Z", "+02:00");
}

function App() {
  const [products, setProducts] = useState<Product[]>([]);
  const [catalogue, setCatalogue] = useState<CataloguePage>({ items: [], page: 1, limit: PAGE_SIZE, total: 0, totalPages: 1, categories: [], subcategories: [] });
  const [page, setPage] = useState(1);
  const [category, setCategory] = useState<Category>("All");
  const [subcategory, setSubcategory] = useState<string>("");
  const [search, setSearch] = useState("");
  const [minPrice, setMinPrice] = useState("");
  const [maxPrice, setMaxPrice] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [events, setEvents] = useState<EventEnvelope[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [cartPulse, setCartPulse] = useState(false);
  const [step, setStep] = useState<"cart" | "checkout" | "confirmation">("cart");
  const [quickView, setQuickView] = useState<Product | null>(null);
  const [quickViewImage, setQuickViewImage] = useState<string | null>(null);
  const [orderId, setOrderId] = useState("");
  const [orderEmailStatus, setOrderEmailStatus] = useState<"sent" | "not_configured" | "failed">("not_configured");
  const [paymentStatusMessage, setPaymentStatusMessage] = useState("");
  const [onlinePayments, setOnlinePayments] = useState(false);
  const [apiError, setApiError] = useState("");
  const [catalogueNotice, setCatalogueNotice] = useState("");
  const [inventoryNotice, setInventoryNotice] = useState("");
  const [feedStatus, setFeedStatus] = useState("Ready");
  const [formError, setFormError] = useState("");
  const [accountOpen, setAccountOpen] = useState(false);
  const [accountReturnToCheckout, setAccountReturnToCheckout] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [questionnaireOpen, setQuestionnaireOpen] = useState(false);
  const [accountInitialMode, setAccountInitialMode] = useState<"login" | "register">("login");
  const [verifiedCustomerEmail, setVerifiedCustomerEmail] = useState("");
  const [customerToken, setCustomerToken] = useState(() => sessionStorage.getItem("shopsmart_customer_token") ?? "");
  const [demoMode, setDemoMode] = useState(false);
  const [bioOpen, setBioOpen] = useState(false);
  const [customerAccount, setCustomerAccount] = useState<CustomerAccount | null>(null);
  const [form, setForm] = useState({
    fullName: "",
    email: "",
    countryCode: "+27",
    phone: "",
    addressLine1: "",
    addressLine2: "",
    city: "",
    postalCode: "",
    province: "",
    deliveryMethod: "standard" as DeliveryMethod,
    marketing: false,
    profiling: false
  });
  const sessionId = useRef(createId());
  const pageViewSent = useRef(false);
  const productsRef = useRef<Product[]>([]);

  useEffect(() => {
    const pageUrl = new URL(window.location.href);
    const params = pageUrl.searchParams;
    if (params.get("account") === "1" || params.get("demo") === "1") {
      setAccountInitialMode("login");
      setAccountOpen(true);
    }
    if (params.get("demo") === "1") {
      void (async () => {
        const response = await apiFetch("/api/customer/demo-session", { method: "POST", headers: { "Content-Type": "application/json" } });
        if (!response.ok) return;
        const result = await response.json() as { token: string };
        sessionStorage.setItem("shopsmart_customer_token", result.token);
        setCustomerToken(result.token);
        setDemoMode(true);
      })();
    }
    params.delete("account");
    params.delete("demo");
    const query = pageUrl.searchParams.toString();
    window.history.replaceState({}, "", `${pageUrl.origin}${pageUrl.pathname}${query ? `?${query}` : ""}${pageUrl.hash}`);
    const paymentReturn = pageUrl.searchParams.get("payment");
    const returnedOrderId = pageUrl.searchParams.get("order_id");
    const paymentToken = pageUrl.searchParams.get("payment_token");
    if (paymentReturn && returnedOrderId) {
      setOrderId(returnedOrderId);
      setDrawerOpen(true);
      setStep("confirmation");
      setPaymentStatusMessage(paymentReturn === "cancelled"
        ? "Payment was cancelled. Your order is still awaiting payment."
        : "Payment submitted. ShopSmart is waiting for PayFast to confirm it securely.");
      if (paymentReturn !== "cancelled" && paymentToken) {
        let attempts = 0;
        const timer = window.setInterval(() => {
          attempts += 1;
          void apiFetch(`/api/payments/orders/${encodeURIComponent(returnedOrderId)}?token=${encodeURIComponent(paymentToken)}`)
            .then((response) => response.ok ? response.json() as Promise<{ payment_status: string }> : null)
            .then((result) => {
              if (result?.payment_status === "paid") {
                setPaymentStatusMessage("Payment confirmed. Your order is now confirmed.");
                window.clearInterval(timer);
              } else if (result?.payment_status === "failed" || result?.payment_status === "expired") {
                setPaymentStatusMessage("Payment was not completed. Please contact ShopSmart support for help.");
                window.clearInterval(timer);
              } else if (attempts >= 15) window.clearInterval(timer);
            })
            .catch(() => { if (attempts >= 15) window.clearInterval(timer); });
        }, 2000);
      }
      pageUrl.searchParams.delete("payment");
      pageUrl.searchParams.delete("order_id");
      pageUrl.searchParams.delete("payment_token");
      window.history.replaceState({}, "", pageUrl);
    }
    void apiFetch("/api/payments/config").then((response) => response.ok ? response.json() as Promise<{ enabled: boolean }> : null)
      .then((configuration) => setOnlinePayments(configuration?.enabled ?? false)).catch(() => setOnlinePayments(false));
    if (pageUrl.searchParams.get("customer_verified") === "1") {
      setVerifiedCustomerEmail(pageUrl.searchParams.get("email") ?? "");
      setAccountOpen(true);
      pageUrl.searchParams.delete("customer_verified");
      pageUrl.searchParams.delete("email");
      window.history.replaceState({}, "", pageUrl.toString());
    }
    if (pageUrl.searchParams.get("mode") === "reset-password") {
      setAccountInitialMode("login");
      setAccountOpen(true);
    }
  }, []);

  const loadCustomerAccount = async () => {
    if (!customerToken) {
      setCustomerAccount(null);
      return;
    }
    try {
      const response = await apiFetch("/api/customer/account", {
        headers: { Authorization: `Bearer ${customerToken}` }
      });
      if (!response.ok) {
        setCustomerToken("");
        sessionStorage.removeItem("shopsmart_customer_token");
        setCustomerAccount(null);
        return;
      }
      setCustomerAccount(await response.json() as CustomerAccount);
    } catch {
      setCustomerToken("");
      sessionStorage.removeItem("shopsmart_customer_token");
      setCustomerAccount(null);
    }
  };

  const exitDemo = () => {
    sessionStorage.removeItem("shopsmart_customer_token");
    setCustomerToken("");
    setCustomerAccount(null);
    setDemoMode(false);
    setAccountOpen(false);
    setDrawerOpen(false);
    setStep("cart");
  };

  useEffect(() => {
    void loadCustomerAccount();
  }, [customerToken]);

  const emit = (eventType: string, payload: Record<string, unknown>, topic: EventEnvelope["topic"]) => {
    const event: EventEnvelope = {
      event_id: createId(),
      event_type: eventType,
      topic,
      event_time: southAfricanTime(),
      session_id: sessionId.current,
      channel: "web",
      ...payload
    };
    setEvents((current) => [event, ...current].slice(0, 40));
    void apiFetch("/api/events", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ events: [event] })
    }).then((response) => {
      if (!response.ok) throw new Error("Event ingestion failed");
      setFeedStatus("Synced");
    }).catch(() => setFeedStatus("Local only"));
  };

  const catalogueQuery = (pageNumber: number, categoryValue: Category, subcategoryValue: string, searchValue: string, minPriceValue: string, maxPriceValue: string) => {
    const params = new URLSearchParams({ page: String(pageNumber), limit: String(PAGE_SIZE) });
    if (categoryValue !== "All") params.set("category", categoryValue);
    if (subcategoryValue) params.set("subcategory", subcategoryValue);
    if (searchValue) params.set("search", searchValue);
    if (minPriceValue) params.set("min_price", minPriceValue);
    if (maxPriceValue) params.set("max_price", maxPriceValue);
    return `/api/products?${params.toString()}`;
  };

  const loadCatalogue = useCallback(async () => {
    try {
      const [fullResponse, pageResponse] = await Promise.all([
        apiFetch("/api/products/all", { cache: "no-store" }),
        apiFetch(catalogueQuery(page, category, subcategory, search, minPrice, maxPrice), { cache: "no-store" })
      ]);
      if (!fullResponse.ok) throw new Error("Unable to load catalogue");
      if (!pageResponse.ok) throw new Error("Unable to load catalogue");
      const full = await fullResponse.json() as Product[];
      const data = await pageResponse.json() as CataloguePage;
      const previous = productsRef.current;
      const changed = previous.length > 0 && (previous.length !== full.length || full.some((product) => {
        const oldProduct = previous.find((item) => item.sku === product.sku);
        return !oldProduct || oldProduct.price !== product.price || oldProduct.wasPrice !== product.wasPrice
          || oldProduct.name !== product.name || oldProduct.status !== product.status;
      }));
      productsRef.current = full;
      setProducts(full);
      setCatalogue(data);
      if (changed) setCatalogueNotice("The catalogue was updated. Current prices are now shown.");
      setApiError("");
    } catch (error: unknown) {
      if (productsRef.current.length === 0) {
        setApiError(error instanceof Error ? error.message : "Catalogue unavailable");
      }
    }
  }, [page, category, subcategory, search, minPrice, maxPrice]);

  useEffect(() => {
    void loadCatalogue();
  }, [loadCatalogue]);

  const loadCatalogueRef = useRef(loadCatalogue);
  useEffect(() => { loadCatalogueRef.current = loadCatalogue; }, [loadCatalogue]);

  useEffect(() => {
    const timer = window.setInterval(() => void loadCatalogueRef.current(), 5000);
    const onVisibilityChange = () => { if (document.visibilityState === "visible") void loadCatalogueRef.current(); };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, []);

  useEffect(() => {
    if (pageViewSent.current) return;
    pageViewSent.current = true;
    emit("page_view", { page: "/" }, "ecom.clickstream");
  }, []);

  const availableSubcategories = catalogue.subcategories;
  const visibleProducts = catalogue.items;

  useEffect(() => {
    if (!cartPulse) return;
    const timer = window.setTimeout(() => setCartPulse(false), 520);
    return () => window.clearTimeout(timer);
  }, [cartPulse]);

  useEffect(() => {
    const items = document.querySelectorAll<HTMLElement>(".category-card, .product-card, .promise-grid article");
    if (!("IntersectionObserver" in window)) {
      items.forEach((item) => item.classList.add("is-visible"));
      return;
    }

    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12 });

    items.forEach((item) => observer.observe(item));
    return () => observer.disconnect();
  }, [visibleProducts, category]);

  const productMap = useMemo(
    () => new Map(products.map((product) => [product.sku, product])),
    [products]
  );

  const totals = useMemo(() => {
    const subtotal = cart.reduce((sum, line) => {
      const product = productMap.get(line.sku);
      return sum + (product?.price ?? 0) * line.quantity;
    }, 0);
    const deliveryFee = cart.length === 0 || subtotal >= 500 || form.deliveryMethod === "collect"
      ? 0
      : 59.99;
    const total = subtotal + deliveryFee;
    return {
      subtotal,
      deliveryFee,
      total,
      vat: Math.round((total * 15 / 115 + Number.EPSILON) * 100) / 100
    };
  }, [cart, form.deliveryMethod, productMap]);

  const cartCount = cart.reduce((sum, line) => sum + line.quantity, 0);

  const selectCategory = (nextCategory: Category) => {
    setCategory(nextCategory);
    setSubcategory("");
    setSearch("");
    setMinPrice("");
    setMaxPrice("");
    setPage(1);
    emit("filter_applied", { category: nextCategory }, "ecom.clickstream");
  };

  const selectSubcategory = (nextSubcategory: string) => {
    setSubcategory(nextSubcategory);
    setSearch("");
    setMinPrice("");
    setMaxPrice("");
    setPage(1);
  };

  const browseCategory = (nextCategory: Exclude<Category, "All">) => {
    selectCategory(nextCategory);
    document.getElementById("shop")?.scrollIntoView({ behavior: "smooth" });
  };

  const openQuickView = (product: Product) => {
    setQuickView(product);
    setQuickViewImage(product.image);
    emit("product_view", { sku: product.sku, unit_price: product.price }, "ecom.clickstream");
  };

  const addToCart = (sku: string) => {
    const product = productMap.get(sku);
    if (!product) return;
    const currentQuantity = cart.find((line) => line.sku === sku)?.quantity ?? 0;
    if (currentQuantity >= product.available_quantity) {
      setInventoryNotice(product.available_quantity === 0
        ? `${product.name} is currently out of stock.`
        : `Only ${product.available_quantity} ${product.name} available.`);
      return;
    }
    setInventoryNotice("");
    setCart((current) => {
      const existing = current.find((line) => line.sku === sku);
      return existing
        ? current.map((line) => line.sku === sku ? { ...line, quantity: line.quantity + 1 } : line)
        : [...current, { sku, quantity: 1 }];
    });
    setCartPulse(true);
    emit("add_to_cart", { sku, quantity: 1, unit_price: product.price }, "ecom.clickstream");
  };

  const updateQuantity = (sku: string, delta: number) => {
    const product = productMap.get(sku);
    const line = cart.find((item) => item.sku === sku);
    if (delta > 0 && product && line && line.quantity >= product.available_quantity) {
      setInventoryNotice(`Only ${product.available_quantity} ${product.name} available.`);
      return;
    }
    setCart((current) => current
      .map((line) => line.sku === sku ? { ...line, quantity: line.quantity + delta } : line)
      .filter((line) => line.quantity > 0));
    if (delta < 0) {
      const line = cart.find((item) => item.sku === sku);
      if (line?.quantity === 1) {
        emit("remove_from_cart", { sku }, "ecom.clickstream");
      }
    }
  };

  const startCheckout = () => {
    if (cart.length === 0) return;
    if (demoMode) {
      setFormError("This is a read-only demo. Orders cannot be placed.");
      setDrawerOpen(true);
      setStep("cart");
      return;
    }
    if (!customerToken) {
      setAccountInitialMode("register");
      setAccountReturnToCheckout(true);
      setAccountOpen(true);
      setDrawerOpen(false);
      return;
    }
    setStep("checkout");
    setDrawerOpen(true);
    emit("checkout_started", { cart_value: totals.total }, "ecom.clickstream");
  };

  const placeOrder = async () => {
    if (demoMode) {
      setFormError("This is a read-only demo. Orders cannot be placed.");
      return;
    }
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const deliveryAddressComplete = form.deliveryMethod === "collect"
      || (form.addressLine1.trim() && form.city.trim() && form.postalCode.trim());
    if (!form.fullName.trim() || !emailPattern.test(form.email) || !form.phone.trim()
      || !form.province || !deliveryAddressComplete) {
      setFormError("Please complete your contact details, province and delivery address.");
      return;
    }
    setFormError("");
    const lines = cart.map((line) => ({ sku: line.sku, quantity: line.quantity }));
    let response: Response;
    try {
      response = await apiFetch("/api/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${customerToken}` },
        body: JSON.stringify({
          lines,
          delivery_method: form.deliveryMethod,
          province: form.province,
          full_name: form.fullName,
          email: form.email,
          country_code: form.countryCode,
          phone: form.phone,
          address_line1: form.addressLine1,
          address_line2: form.addressLine2,
          city: form.city,
          postal_code: form.postalCode,
          consent_marketing: form.marketing,
          consent_profiling: form.profiling
        })
      });
    } catch {
      setFormError("The API is unavailable. Please try again.");
      return;
    }
    if (response.status === 401) {
      setCustomerToken("");
      sessionStorage.removeItem("shopsmart_customer_token");
      setCustomerAccount(null);
      setAccountInitialMode("login");
      setAccountReturnToCheckout(true);
      setAccountOpen(true);
      setDrawerOpen(false);
      setFormError("Please sign in to place an order.");
      return;
    }
    if (!response.ok) {
      const result = await response.json() as { error?: string };
      setFormError(result.error ?? "The order could not be placed. Please try again.");
      return;
    }
    const order = await response.json() as {
      order_id: string;
      checkout?: { action: string; fields: Record<string, string> };
      email_notification?: { status: "sent" | "not_configured" | "failed" };
    };
    emit("order_placed", {
      order_id: order.order_id,
      lines: cart.map((line) => ({
        sku: line.sku,
        quantity: line.quantity,
        unit_price: productMap.get(line.sku)?.price ?? 0
      })),
      subtotal: totals.subtotal,
      delivery_fee: totals.deliveryFee,
      total: totals.total,
      vat_included: totals.vat,
      currency: "ZAR",
      delivery_method: form.deliveryMethod,
      province: form.province,
      consent_marketing: form.marketing,
      consent_profiling: form.profiling
    }, "ecom.orders");
    setOrderId(order.order_id);
    if (order.checkout) {
      const paymentForm = document.createElement("form");
      paymentForm.method = "POST";
      paymentForm.action = order.checkout.action;
      Object.entries(order.checkout.fields).forEach(([name, value]) => {
        const input = document.createElement("input");
        input.type = "hidden";
        input.name = name;
        input.value = value;
        paymentForm.append(input);
      });
      document.body.append(paymentForm);
      paymentForm.submit();
      return;
    }
    setOrderEmailStatus(order.email_notification?.status ?? "failed");
    setCart([]);
    setStep("confirmation");
  };

  const copyEvents = async () => {
    await navigator.clipboard.writeText(events.map((event) => JSON.stringify(event)).join("\n"));
    setFeedStatus("Copied");
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#top" aria-label="ShopSmart Nexus home">
          <span className="brand-mark">S</span>
          <span>ShopSmart Nexus™</span>
        </a>
        <nav aria-label="Primary">
          {/* Developer Bio button - opens biography modal with Tatenda Namasasu's profile */}
          <button type="button" onClick={() => setBioOpen(true)}>Developer Bio</button>
          <a href="#shop">Shop</a>
          <a href="#categories">Categories</a>
          <a href="#stores">Stores</a>
          <a href="#collection-points">Collection points</a>
        </nav>
        <button className="survey-button" type="button" onClick={() => setQuestionnaireOpen(true)}>Feedback survey</button>
        <button className="account-button" onClick={() => { setAccountInitialMode("login"); setAccountReturnToCheckout(false); setAccountOpen(true); }}>Account</button>
        <button className={`cart-button${cartPulse ? " cart-pulse" : ""}`} onClick={() => { setDrawerOpen(true); setStep("cart"); }}>
          Cart <span>{cartCount}</span>
        </button>
      </header>

      <div className="notice">Portfolio demo · synthetic data · no payments taken</div>

      {demoMode && <div className="storefront-demo-banner" role="status"><strong>Demo mode · read-only</strong><span>You can browse and click, but orders and account changes are disabled.</span><button onClick={exitDemo}>Exit demo</button></div>}

      {accountOpen ? (
        <CustomerAccountPage
          products={products}
          verifiedEmail={verifiedCustomerEmail}
          customerToken={customerToken}
          setCustomerToken={setCustomerToken}
          initialMode={accountInitialMode}
          readOnly={demoMode}
          onDemoEnter={() => setDemoMode(true)}
          onDemoExit={exitDemo}
          onAuthenticated={() => {
            if (accountReturnToCheckout) {
              setAccountOpen(false);
              setStep("checkout");
              setDrawerOpen(true);
              setAccountReturnToCheckout(false);
            }
          }}
          onClose={() => setAccountOpen(false)}
        />
      ) : (
      <main id="top">
        <section className="hero">
          <div>
            <p className="eyebrow">A simpler way to shop</p>
            <h1>Everyday essentials,<br />thoughtfully priced.</h1>
            <p className="lede">ShopSmart brings pantry staples, home essentials, tech and fashion together in one clear, convenient online store—with VAT-inclusive prices, flexible delivery and a local store network.</p>
            <div className="hero-actions">
              <a className="primary" href="#shop">Shop the range</a>
              <a className="text-link" href="#about">Why ShopSmart <span>→</span></a>
            </div>
          </div>
          <div className="hero-visual" aria-label="Featured product">
            <span className="hero-orbit hero-orbit-one" aria-hidden="true" />
            <span className="hero-orbit hero-orbit-two" aria-hidden="true" />
            <span className="hero-spark hero-spark-one" aria-hidden="true">★</span>
            <span className="hero-spark hero-spark-two" aria-hidden="true">◆</span>
            <div
              className="hero-deal"
              onMouseMove={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                const x = (event.clientX - rect.left) / rect.width - 0.5;
                const y = (event.clientY - rect.top) / rect.height - 0.5;
                event.currentTarget.style.setProperty("--tilt-x", `${x * 5}deg`);
                event.currentTarget.style.setProperty("--tilt-y", `${y * -5}deg`);
              }}
              onMouseLeave={(event) => {
                event.currentTarget.style.setProperty("--tilt-x", "0deg");
                event.currentTarget.style.setProperty("--tilt-y", "0deg");
              }}
            >
              <img src="/images/hero.jpg" alt="Fresh groceries arranged on a market table" />
              <div className="hero-deal-content">
                <span className="deal-label">Today&apos;s deal</span>
                <h2>Biltong, 250g</h2>
                <div className="price-line">
                  <strong>{money(89.99)}</strong>
                  <del>{money(109.99)}</del>
                </div>
                <button onClick={() => addToCart("SS-GR-002")}>Add to cart</button>
              </div>
            </div>
            <span className="hero-badge hero-badge-delivery">Free delivery<br /><strong>over R500</strong></span>
          </div>
        </section>

        <section className="perks" aria-label="Shopping benefits">
          <span>Free delivery over R500</span>
          <span>Click &amp; collect in store</span>
          <span>Prices include VAT</span>
        </section>

        <section className="category-section" id="categories">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Browse by aisle</p>
              <h2>What are you looking for?</h2>
            </div>
            <p className="section-intro">Four useful ranges, one straightforward checkout.</p>
          </div>
          <div className="category-grid">
            {([
              { name: "Pantry", image: "https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=1000&q=85", text: "Fresh produce, bakery, drinks and everyday staples" },
              { name: "Home", image: "https://images.unsplash.com/photo-1556911220-bff31c812dba?auto=format&fit=crop&w=1000&q=85", text: "Kitchenware, soft furnishings and home accents" },
              { name: "Tech", image: "https://images.unsplash.com/photo-1498049794561-7780e7231661?auto=format&fit=crop&w=1000&q=85", text: "Audio, mobile accessories and desk essentials" },
              { name: "Fashion", image: "https://images.unsplash.com/photo-1529139574466-a303027c1d8b?auto=format&fit=crop&w=1000&q=85", text: "Everyday clothes and shoes for men, women and kids" }
            ] as const).map((categoryCard) => (
              <button
                className="category-card"
                key={categoryCard.name}
                onClick={() => browseCategory(categoryCard.name)}
                onMouseMove={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  const x = (event.clientX - rect.left) / rect.width - 0.5;
                  const y = (event.clientY - rect.top) / rect.height - 0.5;
                  event.currentTarget.style.setProperty("--card-x", `${x * 7}deg`);
                  event.currentTarget.style.setProperty("--card-y", `${y * -7}deg`);
                }}
                onMouseLeave={(event) => {
                  event.currentTarget.style.setProperty("--card-x", "0deg");
                  event.currentTarget.style.setProperty("--card-y", "0deg");
                }}
              >
                <img src={categoryCard.image} alt="" loading="lazy" />
                <span className="category-card-overlay" />
                <span className="category-card-copy">
                  <strong>{categoryCard.name}</strong>
                  <small>{categoryCard.text}</small>
                  <em>Shop {categoryCard.name} →</em>
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="shop-section" id="shop">
          <div className="section-heading">
            <div>
              <p className="eyebrow">The range</p>
              <h2>Shop the shelves</h2>
            </div>
            <div className="filters" aria-label="Product categories">
              <input
                className="search-input"
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search products by name, SKU or description"
                aria-label="Search products"
              />
              <div className="price-filters" aria-label="Price range">
                <label>Min <input type="number" value={minPrice} onChange={(event) => setMinPrice(event.target.value)} placeholder="Min" /></label>
                <label>Max <input type="number" value={maxPrice} onChange={(event) => setMaxPrice(event.target.value)} placeholder="Max" /></label>
              </div>
              {categories.map((item) => (
                <button
                  className={category === item ? "active" : ""}
                  key={item}
                  onClick={() => selectCategory(item)}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>

          {apiError && <p role="alert" className="error">{apiError}</p>}
          {catalogueNotice && <p role="status" className="catalogue-live-notice">{catalogueNotice}<button type="button" onClick={() => setCatalogueNotice("")}>Dismiss</button></p>}
          {inventoryNotice && <p role="status" className="error">{inventoryNotice}</p>}
          {category !== "All" && availableSubcategories.length > 0 && <div className="subcategory-filters" aria-label={`${category} subcategories`}>
            <button className={!subcategory ? "active" : ""} onClick={() => selectSubcategory("")}>All {category}</button>
            {availableSubcategories.map((item) => <button className={subcategory === item ? "active" : ""} key={item} onClick={() => selectSubcategory(item)}>{item}</button>)}
          </div>}
          <div className="product-grid">
            {visibleProducts.map((product) => (
              <article className="product-card" key={product.sku}>
                <button className="tile" onClick={() => openQuickView(product)} aria-label={`View ${product.name}`}>
                  <img src={product.image} alt={product.name} loading="lazy" />
                  <span className="photo-label">{product.subcategory || product.category}</span>
                </button>
                <div className="product-info">
                  <button className="name-button" onClick={() => openQuickView(product)}>{product.name}</button>
                  <div className="price-ticket">
                    <strong>{money(product.price)}</strong>
                    {product.wasPrice && <del>{money(product.wasPrice)}</del>}
                  </div>
                  <button className="add-button" onClick={() => addToCart(product.sku)} disabled={product.available_quantity <= (cart.find((line) => line.sku === product.sku)?.quantity ?? 0)}>{product.available_quantity <= (cart.find((line) => line.sku === product.sku)?.quantity ?? 0) ? "Stock limit reached" : "Add to cart"}</button>
                </div>
              </article>
            ))}
          </div>
          {catalogue.total === 0 && !apiError && <p className="catalogue-empty" role="status">No products match this filter yet.</p>}
          {catalogue.totalPages > 1 && (
            <nav className="pagination" aria-label="Catalogue pagination">
              <button type="button" onClick={() => setPage(Math.max(1, catalogue.page - 1))} disabled={catalogue.page <= 1}>Previous</button>
              <span className="pagination-status" role="status" aria-live="polite">
                Page {catalogue.page} of {catalogue.totalPages} · Showing {(catalogue.page - 1) * PAGE_SIZE + 1}–{Math.min(catalogue.page * PAGE_SIZE, catalogue.total)} of {catalogue.total}
              </span>
              <button type="button" onClick={() => setPage(Math.min(catalogue.totalPages, catalogue.page + 1))} disabled={catalogue.page >= catalogue.totalPages}>Next</button>
            </nav>
          )}
        </section>

        <section className="about-section" id="about">
          <div>
            <p className="eyebrow">The ShopSmart promise</p>
            <h2>Good shopping should feel uncomplicated.</h2>
          </div>
          <div className="about-copy">
            <p className="lede">We combine clear pricing, a carefully selected range and flexible fulfilment so you can move from discovery to checkout without second-guessing the details.</p>
            <div className="promise-grid">
              <article><span>01</span><h3>Clear by design</h3><p>VAT-inclusive prices and no hidden delivery surprises.</p></article>
              <article><span>02</span><h3>Useful ranges</h3><p>Everyday products selected for value and practicality.</p></article>
              <article><span>03</span><h3>Flexible fulfilment</h3><p>Choose standard delivery or collect from a participating store.</p></article>
            </div>
          </div>
        </section>

        <section className="stores" id="stores">
          <div>
            <p className="eyebrow">150+ stores nationwide</p>
            <h2>Collect closer to home.</h2>
          </div>
          <p>Choose click &amp; collect at checkout and collect from a participating ShopSmart store.</p>
        </section>
        <LocationFinder />
      </main>
      )}

      <footer>
        <div className="footer-brand">
          <span className="brand-mark">S</span>
          <div><strong>ShopSmart Nexus™</strong><small>Everyday essentials, thoughtfully priced.</small></div>
        </div>
        <div className="footer-links">
          <a href="#shop">Shop</a>
          <a href="#categories">Categories</a>
          <a href="#stores">Stores</a>
          <button onClick={() => { setAccountReturnToCheckout(false); setAccountOpen(true); }}>My account</button>
          <button type="button" onClick={() => setPrivacyOpen(true)}>Privacy notice</button>
        </div>
        <div className="footer-meta">
          <span>Portfolio demo · synthetic data</span>
          <span>Developed by Tatenda Namasasu</span>
        </div>
      </footer>

      {/* Developer Biography Modal - displays Tatenda Namasasu's profile and end-to-end architecture overview */}
      {bioOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setBioOpen(false)}>
          <section className="bio-modal" role="dialog" aria-modal="true" aria-labelledby="bio-title" onMouseDown={(event) => event.stopPropagation()}>
            <button className="close" onClick={() => setBioOpen(false)} aria-label="Close biography">×</button>
            <section className="developer-bio">
              <article className="bio-card">
                {/* Tatenda Namasasu profile picture */}
                <div className="bio-photo-section">
                  <img className="bio-photo" src="/images/Tatenda.jpg" alt="Tatenda Namasasu" />
                </div>
                <h3 id="bio-title">About the Architect</h3>
                <p>ShopSmart Nexus™ was designed and engineered by Tatenda Namasasu, a Data &amp; Full-Stack Platform Engineer holding an MBA in Strategic Leadership and a Business Management and Information Technology Honours degree.</p>
                <p>Built around a "shift-left" data governance philosophy, ShopSmart Nexus™ demonstrates how strategic business thinking, clean software engineering, and modern cloud data architecture come together to make data trustworthy from the moment it is created.</p>
                <h4>How ShopSmart Nexus™ Works (End-to-End Architecture)</h4>
                <ul>
                  <li><strong>Upstream Governance &amp; Operational Interfaces (React &amp; Node.js):</strong> Both the ShopSmart Nexus™ customer storefront and the administrative control plane enforce strict input validation, standardized date/time formats, and schema rules at the point of entry—preventing malformed records before they reach storage.</li>
                  <li><strong>Transactional Data Layer (Relational &amp; NoSQL Storage):</strong> Core ordering and inventory services operate on structured, constraint-enforced data models designed for transactional integrity, fast catalog pagination, and seamless Change Data Capture (CDC).</li>
                  <li><strong>Automated Cloud Ingestion &amp; Medallion Lakehouse (Azure &amp; Databricks):</strong> Operational changes flow via scheduled CDC pipelines into a governed Bronze, Silver, and Gold Delta Lake architecture on Databricks, orchestrated declaratively using Databricks Asset Bundles (YAML).</li>
                  <li><strong>Centralized Lineage &amp; Compliance (Unity Catalog):</strong> Every dataset is governed end-to-end through Databricks Unity Catalog, providing centralized access control, audit-ready lineage, and reliable Gold-layer metrics for executive reporting.</li>
                </ul>
              </article>
            </section>
          </section>
        </div>
      )}

      {privacyOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setPrivacyOpen(false)}>
          <section className="privacy-modal" role="dialog" aria-modal="true" aria-labelledby="privacy-title" onMouseDown={(event) => event.stopPropagation()}>
            <button className="close" onClick={() => setPrivacyOpen(false)} aria-label="Close privacy notice">×</button>
            <p className="eyebrow">Privacy and data rights</p>
            <h2 id="privacy-title">How ShopSmart uses data</h2>
            <p>ShopSmart uses account and checkout information to create and fulfil orders, provide account services, prevent abuse and meet record-keeping obligations.</p>
            <h3>Choices</h3>
            <p>Marketing and profiling consent is optional and can be changed from your account. A consent withdrawal does not affect processing necessary to fulfil existing orders.</p>
            <h3>Retention and sharing</h3>
            <p>Data is retained only for stated purposes and applicable legal or operational requirements. Providers may process data on ShopSmart’s behalf; details and cross-border arrangements must be reviewed before real customer use.</p>
            <h3>Your rights</h3>
            <p>Depending on applicable law, you may request access, correction or deletion of personal data. Signed-in customers can submit privacy requests from their account. This portfolio notice is not a substitute for review by qualified South African legal counsel or the organisation’s Information Officer.</p>
            <h3>Before real customer use</h3>
            <p>These production-readiness items are still required and are not represented by this notice as completed:</p>
            <ul>
              <li>Qualified POPIA/legal review and appointment of an Information Officer.</li>
              <li>A published retention schedule and purpose register.</li>
              <li>Identity verification for export and deletion requests.</li>
              <li>Operational handling and tracking of privacy requests.</li>
              <li>Actual deletion/anonymisation and backup-purge procedures.</li>
              <li>Vendor, payment, email, support, analytics/cookie and cross-border transfer assessments.</li>
              <li>Incident/breach and data-subject-request runbooks.</li>
              <li>Confirmation that personal data is absent from events and logs.</li>
            </ul>
            <p><strong>No privacy or legal implementation should be considered complete until these items are verified.</strong></p>
          </section>
        </div>
      )}

      {questionnaireOpen && (
        <ExperienceQuestionnaire
          onClose={() => setQuestionnaireOpen(false)}
          customerToken={customerToken}
        />
      )}

      <SupportChatWidget defaultName={form.fullName} defaultEmail={form.email} />

      {quickView && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setQuickView(null)}>
          <section className="quick-view" role="dialog" aria-modal="true" aria-labelledby="quick-view-title" onMouseDown={(event) => event.stopPropagation()}>
            <button className="close" onClick={() => setQuickView(null)} aria-label="Close quick view">×</button>
            <img className="quick-view-photo" src={quickViewImage ?? quickView.image} alt={quickView.name} />
            {(quickView.images?.length ?? 0) > 0 && (
              <div className="quick-view-gallery">
                {[quickView.image, ...(quickView.images ?? [])].map((src, index) => (
                  <button key={`${src}-${index}`} type="button" className={quickViewImage === src ? "active" : ""} onClick={() => setQuickViewImage(src)}>
                    <img src={src} alt={`${quickView.name} ${index + 1}`} loading="lazy" />
                  </button>
                ))}
              </div>
            )}
            <p className="eyebrow">{quickView.category}</p>
            <h2 id="quick-view-title">{quickView.name}</h2>
            <p>{quickView.description}</p>
            {(quickView.colors?.length ?? 0) > 0 && (
              <div className="quick-view-options">
                <span>Color</span>
                {(quickView.colors ?? []).map((color) => <button key={color} type="button" className="option-pill">{color}</button>)}
              </div>
            )}
            {(quickView.sizes?.length ?? 0) > 0 && (
              <div className="quick-view-options">
                <span>Size</span>
                {(quickView.sizes ?? []).map((size) => <button key={size} type="button" className="option-pill">{size}</button>)}
              </div>
            )}
            <strong className="modal-price">{money(quickView.price)}</strong>
            <button className="primary" disabled={quickView.available_quantity <= (cart.find((line) => line.sku === quickView.sku)?.quantity ?? 0)} onClick={() => { addToCart(quickView.sku); setQuickView(null); }}>{quickView.available_quantity <= (cart.find((line) => line.sku === quickView.sku)?.quantity ?? 0) ? "Out of stock" : "Add to cart"}</button>
          </section>
        </div>
      )}

      {drawerOpen && (
        <div className="drawer-backdrop" onMouseDown={() => setDrawerOpen(false)}>
          <aside className="drawer" onMouseDown={(event) => event.stopPropagation()} aria-label="Cart drawer">
            <button className="close" onClick={() => setDrawerOpen(false)} aria-label="Close cart">×</button>
            {step === "cart" && (
              <>
                <p className="eyebrow">Your basket</p>
                <h2>Your cart</h2>
                {cart.length === 0 ? <p className="empty">Your cart is empty.</p> : (
                  <div className="cart-lines">
                    {cart.map((line) => {
                      const product = productMap.get(line.sku);
                      if (!product) return null;
                      return (
                        <div className="cart-line" key={line.sku}>
                          <div><strong>{product.name}</strong><small>{money(product.price)} each</small></div>
                          <div className="quantity">
                            <button onClick={() => updateQuantity(line.sku, -1)} aria-label={`Decrease ${product.name}`}>−</button>
                            <span>{line.quantity}</span>
                            <button onClick={() => updateQuantity(line.sku, 1)} aria-label={`Increase ${product.name}`}>+</button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                <Totals totals={totals} />
                {demoMode ? <p className="demo-notice" role="status">Demo mode · read-only. Orders can't be placed from this demo.</p> : <button className="primary full" disabled={cart.length === 0} onClick={startCheckout}>Checkout</button>}
              </>
            )}

            {step === "checkout" && (
              <>
                <p className="eyebrow">Secure demo checkout</p>
                <h2>Checkout</h2>
                <form onSubmit={(event) => { event.preventDefault(); void placeOrder(); }}>
                  <label>Full name<input value={form.fullName} onChange={(event) => setForm({ ...form, fullName: event.target.value })} /></label>
                  <label>Email address<input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></label>
                  <label>Phone number<div className="phone-field"><select aria-label="Country code" value={form.countryCode} onChange={(event) => setForm({ ...form, countryCode: event.target.value })}>{countryCodes.map((item) => <option key={item.code} value={item.code}>{item.country} ({item.code})</option>)}</select><input aria-label="Phone number" type="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} required /></div></label>
                  <label>Province<select value={form.province} onChange={(event) => setForm({ ...form, province: event.target.value })}><option value="">Choose province</option>{provinces.map((province) => <option key={province}>{province}</option>)}</select></label>
                  <label>Delivery<select value={form.deliveryMethod} onChange={(event) => setForm({ ...form, deliveryMethod: event.target.value as DeliveryMethod })}><option value="standard">Standard delivery</option><option value="collect">Click &amp; collect</option></select></label>
                  {form.deliveryMethod === "standard" && (
                    <div className="delivery-address">
                      <p className="eyebrow">Delivery address</p>
                      <label>Street address<input value={form.addressLine1} onChange={(event) => setForm({ ...form, addressLine1: event.target.value })} required /></label>
                      <label>Apartment / unit (optional)<input value={form.addressLine2} onChange={(event) => setForm({ ...form, addressLine2: event.target.value })} /></label>
                      <label>City<input value={form.city} onChange={(event) => setForm({ ...form, city: event.target.value })} required /></label>
                      <label>Postal code<input value={form.postalCode} onChange={(event) => setForm({ ...form, postalCode: event.target.value })} required /></label>
                    </div>
                  )}
                  <label className="checkbox"><input type="checkbox" checked={form.marketing} onChange={(event) => setForm({ ...form, marketing: event.target.checked })} />Email me offers</label>
                  <label className="checkbox"><input type="checkbox" checked={form.profiling} onChange={(event) => setForm({ ...form, profiling: event.target.checked })} />Personalise from my history</label>
                  {formError && <p role="alert" className="error">{formError}</p>}
                  <Totals totals={totals} />
                  <div className="form-actions">
                    <button type="button" onClick={() => setStep("cart")}>Back</button>
                    <button className="primary" type="submit">{onlinePayments ? "Continue to PayFast" : "Place demo order"}</button>
                  </div>
                </form>
              </>
            )}

            {step === "confirmation" && (
              <div className="confirmation">
                <div className="check">✓</div>
                <p className="eyebrow">{paymentStatusMessage ? "Payment update" : "Order confirmed"}</p>
                <h2>{paymentStatusMessage ? "Your payment is being checked." : "Thank you for your order."}</h2>
                <p>Order reference</p>
                <strong>{orderId}</strong>
                <p role="status">{paymentStatusMessage || (orderEmailStatus === "sent" ? `Confirmation emailed to ${form.email}.` : "Your order is confirmed, but we could not send the confirmation email. Please contact ShopSmart support if you need a copy.")}</p>
                <p>Demo only — no payment was taken.</p>
                <button className="primary full" onClick={() => { setDrawerOpen(false); setStep("cart"); }}>Keep shopping</button>
              </div>
            )}
          </aside>
        </div>
      )}

      <section className="feed" aria-label="Pipeline event feed">
        <div className="feed-heading">
          <div><p className="eyebrow">Live event contract</p><h2>Pipeline feed</h2></div>
          <span className="feed-status">{feedStatus}</span>
          <button onClick={() => void copyEvents()} disabled={events.length === 0}>Copy JSON lines</button>
        </div>
        <div className="event-list" aria-live="polite">
          {events.length === 0 ? <p>No events yet.</p> : events.map((event) => (
            <code key={event.event_id}><span>{event.event_type}</span>{JSON.stringify(event)}</code>
          ))}
        </div>
      </section>
    </div>
  );
}

function ExperienceQuestionnaire({ onClose, customerToken }: { onClose: () => void; customerToken: string }) {
  const [easeOfUse, setEaseOfUse] = useState<number | null>(null);
  const [navigation, setNavigation] = useState<number | null>(null);
  const [accountExperience, setAccountExperience] = useState<number | null>(null);
  const [checkoutConfidence, setCheckoutConfidence] = useState<number | null>(null);
  const [improvementArea, setImprovementArea] = useState("");
  const [likedMost, setLikedMost] = useState("");
  const [additionalFeedback, setAdditionalFeedback] = useState("");
  const [allowFollowUp, setAllowFollowUp] = useState(false);
  const [followUpEmail, setFollowUpEmail] = useState("");
  const [status, setStatus] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const rating = (label: string, value: number | null, setValue: (value: number) => void) => (
    <fieldset className="survey-rating">
      <legend>{label}</legend>
      <div>
        {[1, 2, 3, 4, 5].map((option) => (
          <label key={option}>
            <input type="radio" name={label} checked={value === option} onChange={() => setValue(option)} />
            <span>{option}</span>
          </label>
        ))}
      </div>
      <small>1 = Very poor, 5 = Excellent</small>
    </fieldset>
  );

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setStatus("");
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (customerToken) headers.Authorization = `Bearer ${customerToken}`;
      const response = await apiFetch("/api/experience-feedback", {
        method: "POST",
        headers,
        body: JSON.stringify({
          ease_of_use: easeOfUse,
          navigation,
          account_experience: accountExperience,
          checkout_confidence: checkoutConfidence,
          improvement_area: improvementArea,
          liked_most: likedMost,
          additional_feedback: additionalFeedback,
          allow_follow_up: allowFollowUp,
          follow_up_email: followUpEmail
        })
      });
      const result = await response.json() as { message?: string; error?: string };
      if (!response.ok) throw new Error(result.error ?? "Feedback could not be submitted");
      setStatus(result.message ?? "Thank you.");
    } catch (caught) {
      setStatus(caught instanceof Error ? caught.message : "Feedback could not be submitted");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="survey-modal" role="dialog" aria-modal="true" aria-labelledby="survey-title" onMouseDown={(event) => event.stopPropagation()}>
        <header className="survey-modal-header">
          <div>
            <p className="eyebrow">User experience survey</p>
            <h2 id="survey-title">Help us improve ShopSmart</h2>
            <p>Responses are used for service improvement. Personal information is not required.</p>
          </div>
          <button className="close" onClick={onClose} aria-label="Close survey">×</button>
        </header>
        <form onSubmit={submit}>
          <div className="survey-ratings-grid">
            {rating("Overall ease of use", easeOfUse, setEaseOfUse)}
            {rating("Navigation and finding products", navigation, setNavigation)}
            {rating("Customer account experience", accountExperience, setAccountExperience)}
            {rating("Checkout confidence", checkoutConfidence, setCheckoutConfidence)}
          </div>
          <div className="survey-fields-grid">
            <label className="survey-field survey-field-wide">What area should we improve most?
              <select value={improvementArea} onChange={(event) => setImprovementArea(event.target.value)}>
                <option value="">Choose an area</option>
                <option>Navigation and search</option>
                <option>Product information</option>
                <option>Account and sign-in</option>
                <option>Checkout and payment</option>
                <option>Order tracking</option>
                <option>Mobile experience</option>
                <option>Accessibility</option>
                <option>Customer support</option>
              </select>
            </label>
            <label className="survey-field">What did you like most?<textarea value={likedMost} onChange={(event) => setLikedMost(event.target.value)} maxLength={500} /></label>
            <label className="survey-field">Other ideas or issues?<textarea value={additionalFeedback} onChange={(event) => setAdditionalFeedback(event.target.value)} maxLength={2000} /></label>
          </div>
          <label className="survey-check"><input type="checkbox" checked={allowFollowUp} onChange={(event) => setAllowFollowUp(event.target.checked)} />You may contact me about this feedback.</label>
          {allowFollowUp && <label className="survey-field survey-follow-up">Email address for follow-up<input type="email" value={followUpEmail} onChange={(event) => setFollowUpEmail(event.target.value)} required /></label>}
          {status && <p className="survey-status" role="status">{status}</p>}
          <div className="survey-actions">
            <button type="button" onClick={onClose}>Cancel</button>
            <button className="primary" type="submit" disabled={submitting}>{submitting ? "Submitting…" : "Submit feedback"}</button>
          </div>
        </form>
      </section>
    </div>
  );
}

function CustomerAccountPage({
  products,
  verifiedEmail,
  customerToken,
  setCustomerToken,
  initialMode,
  onAuthenticated,
  onClose,
  readOnly,
  onDemoEnter,
  onDemoExit
}: {
  products: Product[];
  verifiedEmail: string;
  customerToken: string;
  setCustomerToken: (token: string) => void;
  initialMode: "login" | "register";
  onAuthenticated: () => void;
  onClose: () => void;
  readOnly: boolean;
  onDemoEnter: () => void;
  onDemoExit: () => void;
}) {
  const [email, setEmail] = useState(verifiedEmail);
  const [password, setPassword] = useState("");
  const [verificationNotice, setVerificationNotice] = useState(verifiedEmail ? "Your email is verified. Sign in to continue." : "");
  const [verificationLink, setVerificationLink] = useState("");
  const [canResendVerification, setCanResendVerification] = useState(false);
  const [mode, setMode] = useState<"login" | "register" | "forgot" | "reset">(initialMode);
  const [registration, setRegistration] = useState({
    fullName: "",
    email: "",
    phone: "",
    password: "",
    marketing: false,
    profiling: false
  });
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotStatus, setForgotStatus] = useState<"idle" | "sent" | "error">("idle");
  const [forgotResetLink, setForgotResetLink] = useState("");
  const [resetEmail, setResetEmail] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [resetNewPassword, setResetNewPassword] = useState("");
  const [resetConfirmPassword, setResetConfirmPassword] = useState("");
  const [resetStatus, setResetStatus] = useState<"idle" | "success" | "error">("idle");
  const [account, setAccount] = useState<CustomerAccount | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<CustomerOrder | null>(null);
  const [trace, setTrace] = useState<CustomerTrace | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [profileName, setProfileName] = useState("");
  const [profilePhone, setProfilePhone] = useState("");
  const [editingProfile, setEditingProfile] = useState(false);
  const [editingOrderId, setEditingOrderId] = useState("");
  const [orderEdit, setOrderEdit] = useState<CustomerOrder | null>(null);
  const [newOrderSku, setNewOrderSku] = useState("");
  const [privacyStatus, setPrivacyStatus] = useState("");
  const [demoLoading, setDemoLoading] = useState(false);

  const exportData = async () => {
    setPrivacyStatus("");
    try {
      const response = await apiFetch("/api/customer/data-export", {
        headers: { Authorization: `Bearer ${customerToken}` }
      });
      if (!response.ok) throw new Error("Your data export could not be prepared");
      const data = await response.json();
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "shopsmart-data-export.json";
      link.click();
      URL.revokeObjectURL(url);
      setPrivacyStatus("Your data export was downloaded.");
    } catch (caught) {
      setPrivacyStatus(caught instanceof Error ? caught.message : "The data export failed.");
    }
  };

  const submitPrivacyRequest = async (requestType: "access" | "correction" | "deletion") => {
    setPrivacyStatus("");
    try {
      const response = await apiFetch("/api/customer/privacy-request", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${customerToken}`
        },
        body: JSON.stringify({ request_type: requestType })
      });
      const result = await response.json() as { message?: string; error?: string };
      if (!response.ok) throw new Error(result.error ?? "Privacy request could not be submitted");
      setPrivacyStatus(result.message ?? "Your privacy request was received.");
    } catch (caught) {
      setPrivacyStatus(caught instanceof Error ? caught.message : "Privacy request failed.");
    }
  };

  useEffect(() => {
    if (verifiedEmail) {
      setEmail(verifiedEmail);
      setVerificationNotice("Your email is verified. Sign in to continue.");
      setVerificationLink("");
      setCanResendVerification(false);
    }
  }, [verifiedEmail]);

  useEffect(() => {
    if (!account) return;
    setProfileName(account.name);
    setProfilePhone(account.phone);
  }, [account]);

  useEffect(() => {
    const pageUrl = new URL(window.location.href);
    if (pageUrl.searchParams.get("mode") === "reset-password") {
      setResetEmail(pageUrl.searchParams.get("email") ?? "");
      setResetToken(pageUrl.searchParams.get("token") ?? "");
      setMode("reset");
      pageUrl.searchParams.delete("mode");
      pageUrl.searchParams.delete("email");
      pageUrl.searchParams.delete("token");
      window.history.replaceState({}, "", pageUrl.toString());
    }
  }, []);

  const loadAccount = async (sessionToken: string) => {
    setLoading(true);
    setError("");
    try {
      const response = await apiFetch("/api/customer/account", {
        headers: { Authorization: `Bearer ${sessionToken}` }
      });
      if (!response.ok) throw new Error("Your customer session has expired");
      setAccount(await response.json() as CustomerAccount);
    } catch (caught: unknown) {
      setAccount(null);
      setCustomerToken("");
      sessionStorage.removeItem("shopsmart_customer_token");
      setError(caught instanceof Error ? caught.message : "Account unavailable");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (customerToken) void loadAccount(customerToken);
  }, []);

  const login = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const response = await apiFetch("/api/customer/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password })
      });
      if (!response.ok) {
        const result = await response.json() as { error?: string };
        if (result.error?.includes("Verify your email")) setCanResendVerification(true);
        throw new Error(result.error ?? "Sign-in failed");
      }
      const result = await response.json() as { token: string };
      sessionStorage.setItem("shopsmart_customer_token", result.token);
      setCustomerToken(result.token);
      await loadAccount(result.token);
      onAuthenticated();
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Sign-in failed");
      setLoading(false);
    }
  };

  const demoLogin = async () => {
    setDemoLoading(true);
    setError("");
    try {
      const response = await apiFetch("/api/customer/demo-session", { method: "POST", headers: { "Content-Type": "application/json" } });
      if (!response.ok) throw new Error("Demo sign-in is unavailable");
      const result = await response.json() as { token: string };
      sessionStorage.setItem("shopsmart_customer_token", result.token);
      setCustomerToken(result.token);
      onDemoEnter();
      await loadAccount(result.token);
      onAuthenticated();
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Demo sign-in failed");
    } finally {
      setDemoLoading(false);
    }
  };

  const register = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const response = await apiFetch("/api/customer/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: registration.fullName,
          email: registration.email,
          phone: registration.phone,
          password: registration.password,
          consent_marketing: registration.marketing,
          consent_profiling: registration.profiling,
          consent_text_version: "shopsmart-consent-v1"
        })
      });
      if (!response.ok) {
        const result = await response.json() as { error?: string };
        if (result.error?.includes("Verify your email")) setCanResendVerification(true);
        throw new Error(result.error ?? "Account registration failed");
      }
      const result = await response.json() as { email: string; verification_required?: boolean; verification_email?: "sent" | "not_configured" | "failed" | "preview"; verification_link?: string };
      setEmail(result.email);
      setPassword("");
      setMode("login");
      setCanResendVerification(false);
      setVerificationLink(result.verification_link ?? "");
      setVerificationNotice("Account created. You can sign in now.");
      setRegistration({ fullName: "", email: "", phone: "", password: "", marketing: false, profiling: false });
      setLoading(false);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Account registration failed");
      setLoading(false);
    }
  };

  const resendVerification = async () => {
    setLoading(true);
    setError("");
    try {
      const response = await apiFetch("/api/customer/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email })
      });
      const result = await response.json() as { message?: string; verification_link?: string };
      if (!response.ok) throw new Error(result.message ?? "Verification email could not be requested");
      setVerificationLink(result.verification_link ?? "");
      setVerificationNotice(result.verification_link
        ? "Email is not configured. Use this local development link to verify your account; it expires in 30 minutes."
        : result.message ?? "If the account needs verification, a new link has been sent.");
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Verification email could not be requested");
    } finally {
      setLoading(false);
    }
  };

  const forgotPassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError("");
    setForgotStatus("idle");
    try {
      const response = await apiFetch("/api/customer/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: forgotEmail })
      });
      const result = await response.json() as { message?: string; reset_link?: string };
      if (!response.ok) throw new Error(result.message ?? "Reset link could not be requested");
      setForgotResetLink(result.reset_link ?? "");
      setForgotStatus("sent");
      setError("");
    } catch (caught: unknown) {
      setForgotStatus("error");
      setError(caught instanceof Error ? caught.message : "Reset link could not be requested");
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError("");
    setResetStatus("idle");
    if (resetNewPassword !== resetConfirmPassword) {
      setResetStatus("error");
      setError("Passwords do not match");
      setLoading(false);
      return;
    }
    try {
      const response = await apiFetch("/api/customer/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: resetEmail, token: resetToken, password: resetNewPassword })
      });
      const result = await response.json() as { message?: string };
      if (!response.ok) throw new Error(result.message ?? "Password could not be reset");
      setResetStatus("success");
      setError("");
    } catch (caught: unknown) {
      setResetStatus("error");
      setError(caught instanceof Error ? caught.message : "Password could not be reset");
    } finally {
      setLoading(false);
    }
  };

  const loadTrace = async (order: CustomerOrder) => {
    setSelectedOrder(order);
    setTrace(null);
    setError("");
    try {
      const response = await apiFetch(`/api/customer/orders/${order.order_id}/trace`, {
        headers: { Authorization: `Bearer ${customerToken}` }
      });
      if (!response.ok) throw new Error("Order trace could not be loaded");
      setTrace(await response.json() as CustomerTrace);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Order trace unavailable");
    }
  };

  const saveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      const response = await apiFetch("/api/customer/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${customerToken}` },
        body: JSON.stringify({
          full_name: profileName,
          phone: profilePhone,
          consent_marketing: account?.consent_marketing,
          consent_profiling: account?.consent_profiling
        })
      });
      const result = await response.json() as CustomerAccount & { error?: string };
      if (!response.ok) throw new Error(result.error ?? "Profile could not be updated");
      setAccount((current) => current ? { ...current, ...result } : current);
      setEditingProfile(false);
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Profile could not be updated");
    } finally {
      setLoading(false);
    }
  };

  const saveOrder = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!orderEdit) return;
    setLoading(true);
    setError("");
    try {
      const response = await apiFetch(`/api/customer/orders/${orderEdit.order_id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${customerToken}` },
        body: JSON.stringify(orderEdit)
      });
      const result = await response.json() as { order: CustomerOrder; email_notification: { status: string }; error?: string };
      if (!response.ok) throw new Error(result.error ?? "Order could not be updated");
      setAccount((current) => current ? {
        ...current,
        phone: `${result.order.phone_country_code} ${result.order.phone_number}`,
        orders: current.orders.map((order) => order.order_id === result.order.order_id ? result.order : order)
      } : current);
      setSelectedOrder(result.order);
      setOrderEdit(null);
      setEditingOrderId("");
      if (result.email_notification.status !== "sent") setError("Your order was updated, but we could not send an email confirmation.");
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Order could not be updated");
    } finally {
      setLoading(false);
    }
  };

  const cancelOrder = async (order: CustomerOrder) => {
    if (!window.confirm(`Cancel order ${order.order_id}? Reserved items will be released.`)) return;
    setLoading(true);
    setError("");
    try {
      const response = await apiFetch(`/api/customer/orders/${order.order_id}/cancel`, {
        method: "POST",
        headers: { Authorization: `Bearer ${customerToken}` }
      });
      const result = await response.json() as { order: CustomerOrder; email_notification: { status: string }; error?: string };
      if (!response.ok) throw new Error(result.error ?? "Order could not be cancelled");
      setAccount((current) => current ? { ...current, orders: current.orders.map((item) => item.order_id === result.order.order_id ? result.order : item) } : current);
      setSelectedOrder((current) => current?.order_id === order.order_id ? result.order : current);
      setTrace(null);
      if (result.email_notification.status !== "sent") setError("Your order was cancelled, but we could not send the confirmation email.");
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Order could not be cancelled");
    } finally {
      setLoading(false);
    }
  };

  const logout = () => {
    if (readOnly) onDemoExit();
    sessionStorage.removeItem("shopsmart_customer_token");
    setCustomerToken("");
    setAccount(null);
    setSelectedOrder(null);
    setTrace(null);
  };

  const productName = (sku: string) =>
    products.find((product) => product.sku === sku)?.name ?? sku;

  return (
    <main className="account-page" id="top">
      <div className="account-top">
        <button className="back-button" onClick={onClose}>← Back to shop</button>
        {account && <button className="logout-button" onClick={logout}>Sign out</button>}
      </div>

      {!account ? (
        <section className="login-layout">
          <div className="login-copy">
            <p className="eyebrow">Customer account</p>
            <h1>Manage every order,<br />from one place.</h1>
            <p>Sign in to view order history, check fulfilment status and trace each order through the ShopSmart event pipeline.</p>
            <div className="login-benefits">
              <span>Order history</span>
              <span>Fulfilment status</span>
              <span>Source-event trace</span>
            </div>
          </div>
          <div className="login-card">
            <div className="account-mode-switch" aria-label="Customer account options">
              <button className={mode === "login" ? "active" : ""} type="button" onClick={() => { setMode("login"); setError(""); }}>Sign in</button>
              <button className={mode === "register" ? "active" : ""} type="button" onClick={() => { setMode("register"); setError(""); setVerificationNotice(""); setVerificationLink(""); }}>Create account</button>
              <button className={mode === "forgot" ? "active" : ""} type="button" onClick={() => { setMode("forgot"); setError(""); setForgotStatus("idle"); }}>Forgot password?</button>
            </div>
            {mode === "login" ? (
              <form onSubmit={(event) => void login(event)}>
                <p className="eyebrow">Welcome back</p>
                <h2>Customer sign in</h2>
                <p>Sign in with the email address and password for your ShopSmart account.</p>
                <label>Email address<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
                <label>Password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required /></label>
                {verificationNotice && <p role="status" className="verification-notice">{verificationNotice}{verificationLink && <> <a href={verificationLink}>Verify account</a></>}</p>}
                {canResendVerification && <button type="button" className="account-text-button" onClick={() => void resendVerification()} disabled={loading}>Resend verification email</button>}
                {error && <p role="alert" className="error">{error}</p>}
                <button className="primary full" type="submit" disabled={loading}>{loading ? "Signing in…" : "Sign in to my account"}</button>
              </form>
            ) : mode === "register" ? (
              <form onSubmit={(event) => void register(event)}>
                <p className="eyebrow">New to ShopSmart</p>
                <h2>Create your account</h2>
                <p>Create a password to manage orders. Use the same email you entered at checkout to link previous purchases.</p>
                <label>Full name<input value={registration.fullName} onChange={(event) => setRegistration({ ...registration, fullName: event.target.value })} required /></label>
                <label>Email address<input type="email" value={registration.email} onChange={(event) => setRegistration({ ...registration, email: event.target.value })} required /></label>
                <label>Phone number<input type="tel" value={registration.phone} onChange={(event) => setRegistration({ ...registration, phone: event.target.value })} required /></label>
                <label>Password<input type="password" value={registration.password} onChange={(event) => setRegistration({ ...registration, password: event.target.value })} minLength={12} autoComplete="new-password" required /><small>Use at least 12 characters.</small></label>
                <div className="registration-consents">
                  <label><input type="checkbox" checked={registration.marketing} onChange={(event) => setRegistration({ ...registration, marketing: event.target.checked })} /><span>Send me ShopSmart offers and promotions</span></label>
                  <label><input type="checkbox" checked={registration.profiling} onChange={(event) => setRegistration({ ...registration, profiling: event.target.checked })} /><span>Use my activity to personalise recommendations</span></label>
                </div>
                {error && <p role="alert" className="error">{error}</p>}
                <button className="primary full" type="submit" disabled={loading}>{loading ? "Creating account…" : "Create my account"}</button>
              </form>
            ) : mode === "forgot" ? (
              <form onSubmit={(event) => void forgotPassword(event)}>
                <p className="eyebrow">Reset your password</p>
                <h2>Forgot password?</h2>
                <p>Enter your email address and we will send you a link to reset your password.</p>
                <label>Email address<input type="email" value={forgotEmail} onChange={(event) => setForgotEmail(event.target.value)} required /></label>
                {forgotStatus === "sent" && <p role="status" className="verification-notice">If a verified account exists for this email, a password reset link has been sent.</p>}
                {forgotResetLink && <p role="status" className="verification-notice">Email is not configured. <a href={forgotResetLink}>Open the local password reset link</a>.</p>}
                {forgotStatus === "error" && <p role="alert" className="error">{error}</p>}
                <button className="primary full" type="submit" disabled={loading}>{loading ? "Sending…" : "Send reset link"}</button>
              </form>
            ) : mode === "reset" ? (
              <form onSubmit={(event) => void handleResetPassword(event)}>
                <p className="eyebrow">Set a new password</p>
                <h2>Reset password</h2>
                <p>Enter a new password for your ShopSmart account.</p>
                <label>Email address<input type="email" value={resetEmail} onChange={(event) => setResetEmail(event.target.value)} required /></label>
                <label>Reset token<input type="text" value={resetToken} onChange={(event) => setResetToken(event.target.value)} required /><small>Paste the token from your reset email.</small></label>
                <label>New password<input type="password" value={resetNewPassword} onChange={(event) => setResetNewPassword(event.target.value)} minLength={12} autoComplete="new-password" required /><small>Use at least 12 characters.</small></label>
                <label>Confirm password<input type="password" value={resetConfirmPassword} onChange={(event) => setResetConfirmPassword(event.target.value)} minLength={12} autoComplete="new-password" required /></label>
                {resetStatus === "success" && <p role="status" className="verification-notice">Password reset successfully. Please sign in with your new password.</p>}
                {resetStatus === "error" && <p role="alert" className="error">{error}</p>}
                <button className="primary full" type="submit" disabled={loading}>{loading ? "Resetting…" : "Reset my password"}</button>
              </form>
            ) : <></>}

            <div className="demo-account">
              <button type="button" className="demo-account-button" onClick={() => void demoLogin()} disabled={demoLoading}>
                {demoLoading ? "Opening demo…" : "Continue as demo customer"}
              </button>
              <small>Read-only demo: browse your account, but changes are disabled.</small>
            </div>
          </div>
        </section>
      ) : (
        <section className="account-dashboard">
          {readOnly && <div className="demo-account-banner" role="status"><strong>Demo mode · read-only</strong><span>You're browsing a demo account. Orders and account changes are disabled.</span></div>}
          {error && <p role="alert" className="error account-error">{error}</p>}
          <div className="account-hero">
            <div>
              <p className="eyebrow">Customer account</p>
              <h1>Welcome back, {account.name.split(" ")[0]}.</h1>
              <p>{account.email}</p>
            </div>
            <div className="account-stats">
              <div><span>Orders</span><strong>{account.order_count}</strong></div>
              <div><span>Lifetime value</span><strong>{money(account.lifetime_value)}</strong></div>
            </div>
          </div>

          <div className="account-grid">
            <article className="account-orders">
              <div className="account-section-heading"><div><p className="eyebrow">Your purchases</p><h2>Order history</h2></div><span>{account.orders.length} orders</span></div>
              {account.orders.map((order) => (
                <div className="account-order-row" key={order.order_id}>
                  <button className={selectedOrder?.order_id === order.order_id ? "order-summary selected" : "order-summary"} onClick={() => void loadTrace(order)}>
                    <div><strong>{order.order_id}</strong><small>{new Date(order.created_at).toLocaleDateString("en-ZA")}</small></div>
                    <div><span className={`order-status status-${order.status.toLowerCase().replaceAll(" ", "-")}`}>{order.status}</span><strong>{money(order.total)}</strong></div>
                    <span className="trace-link">View order →</span>
                  </button>
                  {!readOnly && (order.status === "Confirmed" || order.status === "Awaiting payment") && <div className="account-order-actions">
                    {order.status === "Confirmed" && <button type="button" onClick={() => { setSelectedOrder(order); setOrderEdit(order); setEditingOrderId(order.order_id); setTrace(null); }}>Update order</button>}
                    <button type="button" className="cancel-order-button" onClick={() => void cancelOrder(order)} disabled={loading}>Cancel order</button>
                  </div>}
                </div>
              ))}
              {account.orders.length === 0 && <p className="empty">No orders yet. Your next order will appear here.</p>}
            </article>

            <aside className="account-sidebar">
              <article>
                <p className="eyebrow">Contact details</p>
                {editingProfile && !readOnly ? <form className="account-edit-form" onSubmit={(event) => void saveProfile(event)}>
                  <label>Full name<input value={profileName} onChange={(event) => setProfileName(event.target.value)} required maxLength={100} /></label>
                  <label>Phone number<input value={profilePhone} onChange={(event) => setProfilePhone(event.target.value)} required maxLength={40} /></label>
                  <p>Email: {account.email}</p>
                  <div className="account-edit-actions"><button type="submit" disabled={loading}>Save profile</button><button type="button" onClick={() => setEditingProfile(false)}>Cancel</button></div>
                </form> : <>
                  <h2>{account.name}</h2><p>{account.email}</p><p>{account.phone}</p>
                  {!readOnly && <button type="button" className="account-text-button" onClick={() => setEditingProfile(true)}>Edit account details</button>}
                </>}
              </article>
              <article>
                <p className="eyebrow">Consent choices</p>
                <span className={account.consent_marketing ? "consent granted" : "consent"}>Marketing · {account.consent_marketing ? "Granted" : "Not granted"}</span>
                <span className={account.consent_profiling ? "consent granted" : "consent"}>Profiling · {account.consent_profiling ? "Granted" : "Not granted"}</span>
              </article>
              <article>
                <p className="eyebrow">Privacy rights</p>
                <p>Download a copy of your account and order data, or submit an access/correction/deletion request.</p>
                <div className="privacy-actions">
                  <button type="button" onClick={() => void exportData()}>Download my data</button>
                  {!readOnly && <>
                    <button type="button" onClick={() => void submitPrivacyRequest("correction")}>Request correction</button>
                    <button type="button" onClick={() => void submitPrivacyRequest("deletion")}>Request deletion</button>
                  </>}
                </div>
                {readOnly && <p className="demo-readonly-note">Read-only demo: privacy requests are disabled.</p>}
                {privacyStatus && <p role="status">{privacyStatus}</p>}
              </article>
            </aside>
          </div>

          {selectedOrder && (
            <section className="order-trace">
              <div className="account-section-heading"><div><p className="eyebrow">Order detail</p><h2>{selectedOrder.order_id}</h2></div><span>{selectedOrder.status}</span></div>
              <div className="order-detail-grid">
                <article>
                  <h3>Items</h3>
                  {selectedOrder.lines.map((line) => (
                    <div className="order-item" key={line.sku}><span>{line.quantity} × {productName(line.sku)}</span><strong>{money(line.unit_price * line.quantity)}</strong></div>
                  ))}
                  <dl><div><dt>Subtotal</dt><dd>{money(selectedOrder.subtotal)}</dd></div><div><dt>Delivery</dt><dd>{selectedOrder.delivery_fee === 0 ? "Free" : money(selectedOrder.delivery_fee)}</dd></div><div><dt>Total</dt><dd>{money(selectedOrder.total)}</dd></div></dl>
                </article>
                <article>
                  <h3>Delivery and consent</h3>
                  <p><strong>Province:</strong> {selectedOrder.province}</p>
                  <p><strong>Method:</strong> {selectedOrder.delivery_method === "collect" ? "Click & collect" : "Standard delivery"}</p>
                  {selectedOrder.delivery_method === "standard" && <p><strong>Delivery address:</strong> {selectedOrder.address_line1}{selectedOrder.address_line2 ? `, ${selectedOrder.address_line2}` : ""}, {selectedOrder.city}, {selectedOrder.province} {selectedOrder.postal_code}</p>}
                  <p><strong>Marketing:</strong> {selectedOrder.consent_marketing ? "Granted" : "Not granted"}</p>
                  <p><strong>Profiling:</strong> {selectedOrder.consent_profiling ? "Granted" : "Not granted"}</p>
                </article>
              </div>

              {editingOrderId === selectedOrder.order_id && orderEdit && <form className="order-edit-form" onSubmit={(event) => void saveOrder(event)}>
                <div><p className="eyebrow">Edit order</p><h3>Update this order</h3><p>Change items, quantities, contact details or delivery address while the order is still confirmed. Current prices and stock availability apply.</p></div>
                <div className="edit-order-items">
                  <h4>Items and quantities</h4>
                  {orderEdit.lines.map((line) => <div className="edit-order-line" key={line.sku}>
                    <span>{productName(line.sku)}<small>{money(line.unit_price)} each</small></span>
                    <label>Qty<input type="number" min="1" max="99" value={line.quantity} onChange={(event) => setOrderEdit({ ...orderEdit, lines: orderEdit.lines.map((item) => item.sku === line.sku ? { ...item, quantity: Number(event.target.value) } : item) })} required /></label>
                    <button type="button" onClick={() => setOrderEdit({ ...orderEdit, lines: orderEdit.lines.filter((item) => item.sku !== line.sku) })} disabled={orderEdit.lines.length <= 1}>Remove</button>
                  </div>)}
                  <div className="add-order-line"><select value={newOrderSku} onChange={(event) => setNewOrderSku(event.target.value)} aria-label="Product to add"><option value="">Choose a product to add</option>{products.filter((product) => product.status === "Active" && !orderEdit.lines.some((line) => line.sku === product.sku)).map((product) => <option key={product.sku} value={product.sku}>{product.name} · {money(product.price)}</option>)}</select><button type="button" disabled={!newOrderSku} onClick={() => {
                    const product = products.find((item) => item.sku === newOrderSku);
                    if (!product) return;
                    setOrderEdit({ ...orderEdit, lines: [...orderEdit.lines, { sku: product.sku, quantity: 1, unit_price: product.price }] });
                    setNewOrderSku("");
                  }}>Add item</button></div>
                  <small>Current catalogue prices apply when you save. Stock availability is checked before the update is accepted.</small>
                </div>
                <div className="order-edit-fields">
                  <label>Recipient name<input value={orderEdit.customer_name} onChange={(event) => setOrderEdit({ ...orderEdit, customer_name: event.target.value })} maxLength={100} required /></label>
                  <label>Country code<input value={orderEdit.phone_country_code} onChange={(event) => setOrderEdit({ ...orderEdit, phone_country_code: event.target.value })} placeholder="+27" required /></label>
                  <label>Phone number<input value={orderEdit.phone_number} onChange={(event) => setOrderEdit({ ...orderEdit, phone_number: event.target.value })} maxLength={25} required /></label>
                  <label>Province<input value={orderEdit.province} onChange={(event) => setOrderEdit({ ...orderEdit, province: event.target.value })} maxLength={80} required /></label>
                  {orderEdit.delivery_method === "standard" && <>
                    <label>Address line 1<input value={orderEdit.address_line1} onChange={(event) => setOrderEdit({ ...orderEdit, address_line1: event.target.value })} maxLength={160} required /></label>
                    <label>Address line 2<input value={orderEdit.address_line2} onChange={(event) => setOrderEdit({ ...orderEdit, address_line2: event.target.value })} maxLength={160} /></label>
                    <label>City<input value={orderEdit.city} onChange={(event) => setOrderEdit({ ...orderEdit, city: event.target.value })} maxLength={100} required /></label>
                    <label>Postal code<input value={orderEdit.postal_code} onChange={(event) => setOrderEdit({ ...orderEdit, postal_code: event.target.value })} maxLength={20} required /></label>
                  </>}
                </div>
                {error && <p role="alert" className="error">{error}</p>}
                <div className="account-edit-actions"><button className="primary" type="submit" disabled={loading}>{loading ? "Saving…" : "Save order changes"}</button><button type="button" onClick={() => { setOrderEdit(null); setEditingOrderId(""); }}>Cancel</button></div>
              </form>}

              <div className="customer-timeline">
                <h3>Order trace</h3>
                {error && <p role="alert" className="error">{error}</p>}
                {trace ? (
                  <>
                    {trace.source_events.map((event) => (
                      <code className="customer-source-event" key={event.event_id}>{event.event_type} · {event.event_id}<small>{event.topic} · {event.event_time}</small></code>
                    ))}
                    {trace.source_events.length === 0 && <p>No source event is stored for this order.</p>}
                    <div className="timeline-list">
                      {trace.trace.map((item, index) => (
                        <div key={`${item.stage}-${item.time}-${index}`}><i /><div><span>{item.stage}</span><strong>{item.state}</strong><small>{new Date(item.time).toLocaleString("en-ZA")}</small><p>{item.detail}</p></div></div>
                      ))}
                    </div>
                  </>
                ) : <p>Loading order trace…</p>}
              </div>
            </section>
          )}
        </section>
      )}
    </main>
  );
}

function Totals({ totals }: { totals: { subtotal: number; deliveryFee: number; total: number; vat: number } }) {
  return (
    <dl className="totals">
      <div><dt>Subtotal</dt><dd>{money(totals.subtotal)}</dd></div>
      <div><dt>Delivery</dt><dd>{totals.deliveryFee === 0 ? "Free" : money(totals.deliveryFee)}</dd></div>
      <div className="total"><dt>Total</dt><dd>{money(totals.total)}</dd></div>
      <div><dt>VAT included</dt><dd>{money(totals.vat)}</dd></div>
    </dl>
  );
}

interface SupportConversation {
  conversation_id: string;
  customer_name: string;
  customer_email: string;
  status: "open" | "resolved";
  updated_at: string;
}

interface SupportMessage {
  message_id: string;
  sender_type: "customer" | "admin" | "ai";
  sender_name: string;
  body: string;
  created_at: string;
}

function SupportChatWidget({ defaultName, defaultEmail }: { defaultName: string; defaultEmail: string }) {
  const [open, setOpen] = useState(false);
  const [accessToken, setAccessToken] = useState(() => localStorage.getItem("shopsmart_support_token") ?? "");
  const [conversation, setConversation] = useState<SupportConversation | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [name, setName] = useState(defaultName);
  const [email, setEmail] = useState(defaultEmail);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!name && defaultName) setName(defaultName);
    if (!email && defaultEmail) setEmail(defaultEmail);
  }, [defaultName, defaultEmail]);

  const loadConversation = async (token: string, conversationId?: string) => {
    try {
      const headers = { "X-Support-Token": token };
      if (!conversationId) {
        const listResponse = await apiFetch("/api/support/conversations", { headers });
        if (!listResponse.ok) throw new Error("Your chat session could not be restored.");
        const conversations = await listResponse.json() as SupportConversation[];
        const storedId = localStorage.getItem("shopsmart_support_conversation");
        const current = conversations.find((item) => item.conversation_id === storedId) ?? conversations[0];
        if (!current) { setConversation(null); setMessages([]); return; }
        conversationId = current.conversation_id;
        localStorage.setItem("shopsmart_support_conversation", conversationId);
      }
      const response = await apiFetch(`/api/support/conversations/${conversationId}`, { headers });
      if (!response.ok) throw new Error("This chat could not be loaded. Start a new conversation.");
      const result = await response.json() as { conversation: SupportConversation; messages: SupportMessage[] };
      setConversation(result.conversation);
      setMessages(result.messages);
      setError("");
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Chat is unavailable.");
    }
  };

  useEffect(() => {
    if (open && accessToken) void loadConversation(accessToken);
  }, [open, accessToken]);

  useEffect(() => {
    if (!open || !accessToken || !conversation) return;
    const timer = window.setInterval(() => void loadConversation(accessToken, conversation.conversation_id), 7000);
    return () => window.clearInterval(timer);
  }, [open, accessToken, conversation?.conversation_id]);

  useEffect(() => {
    if (!open) return;
    const messagesElement = document.querySelector(".support-chat-messages");
    if (messagesElement) messagesElement.scrollTop = messagesElement.scrollHeight;
  }, [open, messages]);

  const sendMessage = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft.trim()) return;
    setLoading(true);
    setError("");
    try {
      if (!conversation) {
        const response = await apiFetch("/api/support/conversations", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(sessionStorage.getItem("shopsmart_customer_token")
              ? { Authorization: `Bearer ${sessionStorage.getItem("shopsmart_customer_token")}` }
              : {})
          },
          body: JSON.stringify({ name, email, message: draft })
        });
        const result = await response.json() as { error?: string; access_token?: string; conversation?: SupportConversation; messages?: SupportMessage[] };
        if (!response.ok || !result.access_token || !result.conversation) throw new Error(result.error ?? "Chat could not be started.");
        localStorage.setItem("shopsmart_support_token", result.access_token);
        localStorage.setItem("shopsmart_support_conversation", result.conversation.conversation_id);
        setAccessToken(result.access_token);
        setConversation(result.conversation);
        setMessages(result.messages ?? []);
      } else {
        const response = await apiFetch(`/api/support/conversations/${conversation.conversation_id}/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Support-Token": accessToken },
          body: JSON.stringify({ message: draft })
        });
        const result = await response.json() as { error?: string; message?: SupportMessage };
        if (!response.ok) throw new Error(result.error ?? "Message could not be sent.");
        if (result.message) setMessages((current) => [...current, result.message as SupportMessage]);
        await loadConversation(accessToken, conversation.conversation_id);
      }
      setDraft("");
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Message could not be sent.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="support-chat-widget">
      {open && <section className="support-chat-panel" aria-label="ShopSmart customer support chat">
        <header className="support-chat-header">
          <div><strong>ShopSmart support</strong><small>{conversation ? `Chat ${conversation.status}` : "We’re here to help"}</small></div>
          <button type="button" aria-label="Close support chat" onClick={() => setOpen(false)}>×</button>
        </header>
        {conversation ? <div className="support-chat-messages" aria-live="polite">
          {messages.map((message) => <article key={message.message_id} className={`support-chat-message ${message.sender_type}`}>
            <small>{message.sender_type === "admin" ? "ShopSmart team" : message.sender_type === "ai" ? "ShopSmart Assistant" : "You"} · {new Date(message.created_at).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit" })}</small>
            <p>{message.body}</p>
          </article>)}
          {messages.length === 0 && <p className="support-chat-empty">Send us a message to get started.</p>}
        </div> : <div className="support-chat-intro"><p>Tell us what you need help with. A support agent will reply here.</p></div>}
        <form className="support-chat-form" onSubmit={(event) => void sendMessage(event)}>
          {!conversation && <>
            <label>Your name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={100} autoComplete="name" required /></label>
            <label>Email for replies<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={254} autoComplete="email" required /></label>
          </>}
          <label htmlFor="support-chat-draft">{conversation ? "Your message" : "How can we help?"}</label>
          <textarea id="support-chat-draft" value={draft} onChange={(event) => setDraft(event.target.value)} rows={3} maxLength={2000} required />
          {error && <p className="support-chat-error" role="alert">{error}</p>}
          <button className="primary" type="submit" disabled={loading || !draft.trim()}>{loading ? "Sending…" : conversation ? "Send message" : "Start chat"}</button>
        </form>
        <p className="support-chat-privacy">Please don’t send card details or passwords.</p>
      </section>}
      <button className="support-chat-launch" type="button" aria-expanded={open} onClick={() => setOpen((current) => !current)}>
        <span aria-hidden="true">{open ? "×" : "☏"}</span>{open ? "Close chat" : "Chat with us"}
      </button>
    </div>
  );
}

interface CollectionPoint {
  id: string;
  code: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function LocationFinder() {
  const mapRef = useRef<HTMLDivElement | null>(null);
  const [map, setMap] = useState<any>(null);
  const [points, setPoints] = useState<CollectionPoint[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [position, setPosition] = useState<{ latitude: number; longitude: number } | null>(null);
  const [permission, setPermission] = useState<"granted" | "denied" | "prompt" | null>(null);
  const [nearest, setNearest] = useState<CollectionPoint | null>(null);

  useEffect(() => {
    if (!navigator.geolocation) {
      setPermission("denied");
      setError("Geolocation is not supported by this browser.");
      return;
    }
    setPermission("prompt");
    navigator.permissions
      .query({ name: "geolocation" })
      .then((result) => {
        setPermission(result.state as "granted" | "denied" | "prompt");
        if (result.state === "granted") {
          watchCurrentPosition();
        }
      })
      .catch(() => {
        /* permissions API unavailable; try locating anyway */
      });
  }, []);

  const watchCurrentPosition = useCallback(() => {
    setLoading(true);
    setError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setPosition({ latitude: pos.coords.latitude, longitude: pos.coords.longitude });
        setLoading(false);
      },
      (err) => {
        setError(err.message || "Unable to access your location.");
        setLoading(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  }, []);

  useEffect(() => {
    if (!loading) return;
    const controller = new AbortController();
    apiFetch("/api/collection-points", { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error("Unable to load collection points.");
        const data = (await res.json()) as CollectionPoint[];
        setPoints(data);
        setLoading(false);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Unable to load collection points.");
        setLoading(false);
      });
    return () => controller.abort();
  }, [loading]);

  useEffect(() => {
    if (!position || points.length === 0) {
      setNearest(null);
      return;
    }
    setNearest(
      points.reduce(
        (best, point) => {
          if (!point.latitude || !point.longitude) return best;
          const d = haversineKm(position.latitude, position.longitude, point.latitude, point.longitude);
          return !best || d < best.distance ? { point, distance: d } : best;
        },
        null as { point: CollectionPoint; distance: number } | null
      )?.point ?? null
    );
  }, [position, points]);

  useEffect(() => {
    if (!mapRef.current || points.length === 0) return;
    const L = (window as any).L;
    if (!L) return;
    if (map) {
      map.remove();
    }
    const mapInstance = L.map(mapRef.current, { zoomControl: false }).setView([0, 0], 6);
    L.control.zoom({ position: "topright" }).addTo(mapInstance);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors"
    }).addTo(mapInstance);

    const markers: any[] = [];
    const userMarkerIcon = L.icon({
      iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
      iconSize: [25, 41],
      iconAnchor: [12, 41],
      popupAnchor: [1, -34]
    });
    const pointMarkerIcon = L.icon({
      iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
      iconSize: [25, 41],
      iconAnchor: [12, 41],
      popupAnchor: [1, -34]
    });

    if (position) {
      const userMarker = L.marker([position.latitude, position.longitude], { icon: userMarkerIcon }).addTo(mapInstance);
      userMarker.bindPopup("Your location").openPopup();
      markers.push(userMarker);
    }

    const latLngs: Array<[number, number]> = [];
    points.forEach((point) => {
      if (!point.latitude || !point.longitude) return;
      const marker = L.marker([point.latitude, point.longitude], { icon: pointMarkerIcon }).addTo(mapInstance);
      marker.bindPopup(`<strong>${point.name}</strong><br>${point.code}`);
      markers.push(marker);
      latLngs.push([point.latitude, point.longitude]);
    });

    if (position) {
      latLngs.push([position.latitude, position.longitude]);
    }
    if (latLngs.length > 0) {
      mapInstance.fitBounds(latLngs, { padding: [60, 60] });
    }

    setMap(mapInstance);
    return () => {
      if (mapInstance) mapInstance.remove();
    };
  }, [mapRef.current, points, position]);

  return (
    <section id="collection-points" aria-labelledby="collection-points-heading">
      <h2 id="collection-points-heading">Find your nearest collection point</h2>
      <p>
        Collect your order at a ShopSmart collection point near you. Allow location access to see
        the closest option on the map.
      </p>

      <div className="location-controls">
        <button
          className="location-button"
          disabled={loading}
          onClick={() => {
            setPermission("prompt");
            watchCurrentPosition();
            setLoading(true);
          }}
        >
          {loading ? "Locating…" : permission === "granted" ? "Use my location" : "Allow location access"}
        </button>
        {permission === "denied" && (
          <span className="location-hint">
            Location access blocked. Enable it in your browser settings, or choose a point below.
          </span>
        )}
      </div>

      {error && <p className="error">{error}</p>}

      {position && (
        <p className="location-accuracy">
          Your location: {position.latitude.toFixed(4)}, {position.longitude.toFixed(4)}
        </p>
      )}

      <div className="location-map">
        <div ref={mapRef} className="leaflet-map" />
      </div>

      <div className="location-list">
        {points.length === 0 && (
          <p className="empty">No collection points available.</p>
        )}
        {points.map((point) => {
          const hasCoords = point.latitude != null && point.longitude != null;
          const distance =
            position && hasCoords
              ? haversineKm(position.latitude, position.longitude, point.latitude!, point.longitude!)
              : null;
          const isNearest = nearest?.id === point.id;
          return (
            <article
              key={point.id}
              className={`location-card ${isNearest ? "nearest" : ""}`}
            >
              <header className="location-card-header">
                <h3>{point.name}</h3>
                {isNearest && <span className="nearest-badge">Nearest to you</span>}
                <span className="location-code">{point.code}</span>
              </header>
              <p className="location-address">{hasCoords ? `${point.latitude!.toFixed(4)}, ${point.longitude!.toFixed(4)}` : "Coordinates unavailable"}</p>
              {distance != null && (
                <p className="location-distance">{distance.toFixed(1)} km away</p>
              )}
              {!hasCoords && <p className="location-distance">Distance unavailable</p>}
            </article>
          );
        })}
      </div>
    </section>
  );
}

export default App;
