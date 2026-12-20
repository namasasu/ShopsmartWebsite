# ShopSmart Platform

A TypeScript monorepo implementing the ShopSmart portfolio case study:

- `apps/storefront`: React storefront with catalogue, cart, checkout, consent capture, live event feed, and customer account.
- `apps/api`: Express API with products, order pricing, event ingestion, and admin endpoints.
- `apps/admin`: React operations console for dashboard, catalogue, orders, customers, and quarantine review.

## Open in VS Code

1. Extract `ShopSmart-VSCode.zip`.
2. Open `ShopSmart.code-workspace` in VS Code.
3. Run **Terminal → Run Task → ShopSmart: Install dependencies**.
4. Run **Terminal → Run Task → ShopSmart: Start development**.

The workspace includes recommended editor settings and tasks for install, development, type-checking, and build.

## Source layout

```text
ShopSmart/
├── apps/
│   ├── api/
│   │   ├── src/server.ts
│   │   ├── package.json
│   │   └── tsconfig.json
│   ├── storefront/
│   │   ├── src/
│   │   │   ├── App.tsx
│   │   │   ├── main.tsx
│   │   │   └── styles.css
│   │   ├── public/images/
│   │   └── index.html
│   └── admin/
│       ├── src/
│       │   ├── App.tsx
│       │   ├── main.tsx
│       │   └── styles.css
│       └── public/images/
├── .vscode/
├── package.json
└── package-lock.json
```

## Run locally

Run the commands from the repository root (the folder containing this README and
the `apps` directory), not from another React/Vite project or from the
`apps/storefront` folder. Use Node.js 22.13 or newer:

```powershell
cd C:\Users\Andri\Desktop\shopsmart\ShopSmart-VSCode
npm install
npm run dev
```

The development servers are:

- Storefront: [http://localhost:5183](http://localhost:5183)
- Admin console: [http://localhost:5184](http://localhost:5184)
- API: [http://localhost:4000](http://localhost:4000)

ShopSmart uses ports 5183 and 5184 so it does not collide with other Vite apps
that use the usual 5173 and 5174 ports. If the ShopSmart URLs do not respond,
check which application owns its ports in PowerShell:

```powershell
Get-NetTCPConnection -State Listen |
  Where-Object LocalPort -in 5183,5184,4000 |
  Select-Object LocalAddress,LocalPort,OwningProcess
```

Run `npm run dev` from this repository's root to start all three services.
The storefront and admin configurations expect the API at
[http://localhost:4000](http://localhost:4000).

## Inventory management

The admin Inventory workspace tracks stock by SKU and location. Use **Receive**
for supplier deliveries, **Count** for physical counts, **Adjust** for approved
corrections, and **Transfer** to move available stock between the Johannesburg
warehouse and Cape Town store. Each action needs a reason and creates an
append-only movement record. Order confirmation reserves available units;
completing an order fulfils that reservation, while cancelling it releases the
reservation. Receiving can capture a lot code, expiry date, and supplier
reference for traceability. Reservations use earliest-expiry stock first, and
expired units are excluded from sellable availability and flagged for review.
The catalogue supports an optional GTIN with check-digit validation; the SKU
remains ShopSmart's own product key.

The inventory API stores the movement ledger and order records in SQLite. Local
development creates `apps/api/data/shopsmart.sqlite`; Docker stores the database
in the `shopsmart_data` volume. The seeded opening quantities are synthetic demo
balances. Count the physical stock before using them as real quantities. Product
catalogue, customer, and event data remain in memory in this prototype. SQLite
is suitable for this single-instance portfolio setup; a multi-instance
deployment should move the ledger to a managed relational database such as
PostgreSQL.

## Supplier delivery integration

The API accepts supplier delivery notifications at `POST /api/integrations/suppliers/deliveries`. It records a receipt only after a delivery has physically arrived and been accepted. A delivery notification should represent the received quantity, so partial deliveries are sent as separate delivery IDs. Receipts update the inventory ledger with the supplier and delivery reference, location, quantities, and optional lot and expiry details.

Enable the endpoint by setting `SHOPSMART_SUPPLIER_WEBHOOK_TOKEN` in the local `.env` file. Generate a strong token with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`; send it as `Authorization: Bearer <token>`. Keep the token in a secret manager for a deployed environment and expose the endpoint only over HTTPS.

The version-one payload uses ShopSmart SKUs or catalogue GTINs as product identifiers and ShopSmart location IDs or codes (`LOC-JHB-WH` / `JHB-WH`, `LOC-CPT-STORE` / `CPT-STORE`). Supplier-specific product codes need a one-time mapping to a ShopSmart SKU or GTIN before that supplier's feed can post those lines.

```json
{
  "supplier_id": "supplier-example",
  "delivery_id": "DN-10482",
  "purchase_order": "PO-3921",
  "location_code": "JHB-WH",
  "lines": [
    { "gtin": "6001234567890", "quantity": 24, "lot_code": "LOT-77", "expiry_date": "2027-08-31" },
    { "sku": "SS-HM-001", "quantity": 6 }
  ]
}
```

ShopSmart validates every line before recording any of the delivery. Repeated delivery IDs from the same supplier are idempotent and cannot increase stock twice. Unknown products, locations, or invalid quantities are recorded as exceptions and shown in Admin → Inventory; after correcting the source mapping or delivery details, the supplier can resend the same delivery ID. The integration status and endpoint are also shown in Admin → Inventory.

This is the supplier-neutral receiving contract. The final connector still needs to be matched to the chosen supplier or purchasing system's API, webhook, or delivery export format.

## Run with Docker

Prerequisite: Docker Desktop with Compose enabled.

```powershell
docker compose up --build
```

Open:

- Storefront: [http://localhost:5183](http://localhost:5183)
- Admin console: [http://localhost:5184](http://localhost:5184)
- API: [http://localhost:4000](http://localhost:4000)

If those host ports are already in use, choose alternate host ports:

```powershell
$env:SHOPSMART_API_PORT = "4100"
$env:SHOPSMART_STOREFRONT_PORT = "5193"
$env:SHOPSMART_ADMIN_PORT = "5194"
docker compose up --build
```

Stop the app with:

```powershell
docker compose down
```

The Compose setup mounts the source for live reload. If dependencies change,
refresh the dependency volume with `docker compose run --rm shopsmart npm ci`,
then run `docker compose up --build`. Avoid `docker compose down --volumes` when
you want to keep the inventory database in the `shopsmart_data` volume.

## Deploy to Render free tier

The repository includes a Render Blueprint in `render.yaml` for the API,
storefront, and admin console. Push the repository to GitHub, sign in to Render,
choose **New → Blueprint**, and select the repository. Render will create the
three services. When prompted, enter a strong value for
`SHOPSMART_BOOTSTRAP_ADMIN_PASSWORD`; the admin email is
`admin@shopsmart.co.za`. The storefront and admin URLs are configured as
`https://shopsmart-storefront.onrender.com` and
`https://shopsmart-admin.onrender.com`, with the API at
`https://shopsmart-api.onrender.com`.

Customer email verification requires a Resend API key and a verified sender.
Add `RESEND_API_KEY` and `SHOPSMART_EMAIL_FROM` to the API service's Render
environment. Add `SHOPSMART_STOREFRONT_URL` there if the storefront service URL
differs from the configured URL. Keep PayFast disabled until sandbox or live
merchant credentials are configured.

Render's free web services can sleep while idle. This API stores data in local
SQLite, and the free service has no persistent disk, so inventory, orders, and
accounts may reset when the service is restarted or redeployed. Use persistent
storage before relying on the deployment for real customers or orders.

## Validate

```powershell
npm test
npm run check
npm run build
```

The API test suite uses Node's built-in test runner and an isolated temporary
SQLite database. It covers customer registration and email verification, order
history linking, profile changes, order editing and cancellation, stock
reservation rollback, PayFast checkout and signed notification handling, and
admin permission enforcement.

Inventory movements, orders, and registered customer accounts persist in SQLite.
Product catalogue, event, and quarantine data remain in memory for this portfolio
prototype. The storefront and admin use the API through Vite proxies.

The Customers workspace supports searching customer profiles, viewing order history and consent flags, updating fulfilment status, and tracing an order to its source event and status timeline.

Customer accounts use email and password sign-in with email verification.
Account credentials and profiles are stored in SQLite; passwords are stored as
salted Scrypt hashes.

Customers can register with the same email address used at checkout to link
previous orders, update their profile, and edit items, quantities, contact or
delivery details while orders are still confirmed. Current catalogue prices and
stock availability are checked when an order is changed. They can cancel
confirmed orders; cancellation releases stock reservations. Orders cannot be
edited or cancelled after fulfilment begins, and the delivery method stays fixed.

## Customer order emails

Transactional emails use the Resend Email API. Set `RESEND_API_KEY` and
`SHOPSMART_EMAIL_FROM` to a sender address verified by your Resend account. Put
both values in the root `.env` file or set them in the shell before starting the
API. Without both values, orders and
fulfilment changes still save but their emails are not sent; customer account
registration also requires the verification email to be configured and delivered
before that customer can sign in. In development only, registration and resend
show a local verification link instead. This link preview is disabled when
`NODE_ENV=production`.

Set `SHOPSMART_STOREFRONT_URL` to the public storefront origin in deployed
environments so customer verification links return to the correct site.

ShopSmart emails customers when an order is placed, delayed, ready for click and
collect, assigned a delivery date, collected, or delivered. In Customers, set a
delivery due date and save it to email the customer. For click and collect, enter
the collector's name before marking the order complete; that signatory is saved
with the order and included in the collection email. Customer service emails are
transactional and do not depend on marketing consent.

## Customer support chat

The storefront's **Chat with us** button opens a persistent support conversation.
Guest conversations are protected by a random per-conversation access token; the
API stores only its SHA-256 hash. Signed-in customers' chats are associated with
their customer profile. Conversations and messages are stored in SQLite. In the
admin console, staff with `support:view` can read the inbox; `support:reply`
allows sending replies, assigning a conversation to themselves, and resolving
or reopening it. The inbox refreshes automatically while it is open.

Set `SHOPSMART_SUPPORT_EMAIL` in the root `.env` file to send new-chat alerts to
the support team. Alerts also require `RESEND_API_KEY` and
`SHOPSMART_EMAIL_FROM`. Without these settings, chats still work in the site;
staff can monitor new conversations in **Support**. Guest chat access is
remembered in the customer's browser, so customers can return to the same chat
on that browser.

## Online payments (PayFast)

Checkout supports PayFast's hosted payment page. ShopSmart calculates the total
on the API, signs the checkout fields server-side, and leaves the order in
**Awaiting payment** until a signed PayFast ITN has also passed PayFast's
server-to-server validation. The browser return page never confirms payment by
itself. Pending reservations expire after 20 minutes. If a successful payment
arrives after an order was cancelled or expired, the order is flagged for refund
review; refunds are handled in the PayFast merchant dashboard.

To test in sandbox, create a PayFast sandbox merchant account, choose a
passphrase in its settings, then add these values to the root `.env` file (never
commit merchant secrets). A starter `.env` is included locally and ignored by
Git; the API loads it at startup for local development, and Docker Compose reads
it automatically:

```dotenv
PAYFAST_ENABLED=true
PAYFAST_MODE=sandbox
PAYFAST_MERCHANT_ID=your-sandbox-merchant-id
PAYFAST_MERCHANT_KEY=your-sandbox-merchant-key
PAYFAST_PASSPHRASE=your-sandbox-passphrase
SHOPSMART_STOREFRONT_URL=https://your-public-storefront.example
SHOPSMART_PUBLIC_API_URL=https://your-public-api.example
```

PayFast must reach the API callback at
`SHOPSMART_PUBLIC_API_URL/api/payments/payfast/notify` over public HTTPS. For
local sandbox work, expose the API through a temporary HTTPS tunnel and set the
public API URL to that tunnel address; `localhost` cannot receive PayFast's
notification. Restart ShopSmart after changing `.env`. Leave `PAYFAST_ENABLED`
false to use the no-charge demo checkout.

Run sandbox payments and inspect the callback and order state before moving to
production. For live payments, set `PAYFAST_MODE=live` and use live merchant
credentials and your production HTTPS storefront/API URLs. Keep credentials in
the deployment secret manager, enable HTTPS, and configure a public durable API
callback before accepting real customer payments. ShopSmart does not store card
details. Follow PayFast's [custom integration and ITN requirements](https://developers.payfast.co.za/docs/itn-instant-transaction-notification/) when deploying or changing this integration.

## Admin access

The first API start creates the bootstrap system administrator:

- Email: `admin@shopsmart.co.za`
- Initial local development password: `ShopSmart2026`

Set `SHOPSMART_BOOTSTRAP_ADMIN_PASSWORD` before the first API start to choose a
different initial password. The bootstrap account is only created when the
SQLite database has no matching administrator; changing the environment value
does not reset an existing account. System administrators can create users and
assign page-level view and management permissions from **Users** in the admin
console. Every signed-in administrator can change their own password from **My
account** after confirming the current password. Passwords must be at least 12
characters and are stored as salted Scrypt hashes. API routes check permissions
on every request.
