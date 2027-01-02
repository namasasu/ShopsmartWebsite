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
`apps/storefront` folder:

```powershell
cd C:\Users\Andri\Desktop\shopsmart\ShopSmart-VSCode
npm install
npm run dev
```

The development servers are:

- Storefront: http://localhost:5173
- Admin console: http://localhost:5174
- API: http://localhost:4000

Storefront: http://localhost:5183
Admin: http://localhost:5184
API: http://localhost:4000

Do not use the URL of a separate Vite or React project. If opening
http://localhost:5173 or http://localhost:5174 shows a React/Vite starter page
or another application, those ports are already in use. Check which application
owns them in PowerShell:

```powershell
Get-NetTCPConnection -State Listen |
  Where-Object LocalPort -in 5173,5174,4000 |
  Select-Object LocalAddress,LocalPort,OwningProcess
```

Stop the process for the conflicting port, then run `npm run dev` again from
this repository's root. For example, to stop a specific process by its process
ID shown by the command above:

```powershell
Stop-Process -Id <OwningProcess>
```

If the default ports cannot be freed, start each ShopSmart frontend on a
separate port instead:

```powershell
npm run dev --workspace @shopsmart/api
npm run dev --workspace @shopsmart/storefront -- --port 5183
npm run dev --workspace @shopsmart/admin -- --port 5184
```

Run those commands in separate terminals and open
http://localhost:5183 for the storefront and http://localhost:5184 for the
admin console. The storefront and admin configurations expect the API at
http://localhost:4000.

## Run with Docker

Prerequisite: Docker Desktop with Compose enabled.

```powershell
docker compose up --build
```

Open:

- Storefront: http://localhost:5173
- Admin console: http://localhost:5174
- API: http://localhost:4000

If those host ports are already in use, choose alternate host ports:

```powershell
$env:SHOPSMART_API_PORT = "4100"
$env:SHOPSMART_STOREFRONT_PORT = "5175"
$env:SHOPSMART_ADMIN_PORT = "5176"
docker compose up --build
```

Stop the app with:

```powershell
docker compose down
```

The Compose setup mounts the source for live reload. If dependencies change,
recreate the dependency volume with `docker compose down --volumes` before
running `docker compose up --build`.

## Render uploads

When an image is uploaded in the admin console, the API stores it under
`SHOPSMART_PRODUCT_IMAGE_DIR`. The Docker configuration uses
`/app/data/product-images`.

For a persistent image catalogue on Render:

1. Use the API service Dockerfile (`apps/api/Dockerfile`) or set the API service
   Docker command to build that Dockerfile.
2. Add `SHOPSMART_DATA_DIR=/app/data` and
   `SHOPSMART_PRODUCT_IMAGE_DIR=/app/data/product-images` to the API environment.
3. Attach a Render persistent disk to the API service at `/app/data`.
4. Redeploy after pushing changes.

Without a persistent disk, uploaded images and SQLite catalogue updates can be
lost whenever the Render service restarts or redeploys. Graphics committed to
`apps/storefront/public/uploads` are included in deployments, while images
uploaded through the admin console require the persistent disk above.

## Validate

```powershell
npm run check
npm run build
```

The API persists data in memory for this portfolio prototype. The storefront and admin use the API through Vite proxies.

The Customers workspace supports searching customer profiles, viewing order history and consent flags, updating fulfilment status, and tracing an order to its source event and status timeline.

Customer sign-in uses the demo email `lebo@example.com` and returns an in-memory session token for account and order trace views.

Email: admin@shopsmart.co.za
Password: ShopSmart2026