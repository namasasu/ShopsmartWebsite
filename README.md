# ShopsmartWebsite
## Deploy to Render

The repository includes a Render Blueprint at [`render.yaml`](render.yaml) that
defines the API, storefront and admin console.

1. Push `main` to GitHub.
2. In Render, choose **New > Blueprint** and connect `namasasu/ShopsmartWebsite`.
3. Select the repository and approve the Blueprint.
4. Enter a strong value for `SHOPSMART_BOOTSTRAP_ADMIN_PASSWORD` when prompted.
5. Wait for the API, storefront and admin services to finish deploying.

The Blueprint currently assumes these default Render URLs:

- API: `https://shopsmart-api-pr60.onrender.com`
- Storefront: `https://shopsmart-storefront.onrender.com`
- Admin: `https://shopsmart-admin.onrender.com`

If Render assigns different service names or URLs, update
`SHOPSMART_STOREFRONT_URL`, `SHOPSMART_PUBLIC_API_URL`, `VITE_API_BASE_URL`
and then redeploy the affected services.

The storefront and admin are deployed as Static Sites. Their API URL is
compiled at build time, so changing `VITE_API_BASE_URL` requires a rebuild.

The API's `SHOPSMART_BOOTSTRAP_ADMIN_PASSWORD` should not use the repository
default in a public deployment. Add the password in Render's Environment
settings and use the following sign-in for the admin console:

- Email: `admin@shopsmart.co.za`
- Password: the Render environment variable value

The Blueprint's API uses the free plan and SQLite under `data/`. Render free
web services have ephemeral filesystems, so data may be lost when the instance
is replaced or redeployed. For durable data, add a paid persistent disk to the
API service and set `SHOPSMART_DB_PATH` to a path inside its mount, for example
`/var/data/shopsmart.sqlite`.