FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/storefront/package.json apps/storefront/package.json
RUN npm ci
COPY apps/storefront src vite.config.ts tsconfig.json index.html ./
RUN npm run build --workspace @shopsmart/storefront

FROM nginx:alpine
COPY --from=build /app/apps/storefront/dist /usr/share/nginx/html
COPY apps/storefront/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
