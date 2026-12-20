FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/storefront/package.json apps/storefront/package.json
RUN npm ci
COPY apps/storefront/src apps/storefront/public apps/storefront/vite.config.ts apps/storefront/tsconfig.json apps/storefront/index.html ./
RUN npm run build --workspace @shopsmart/storefront

FROM nginx:alpine
COPY --from=build /app/apps/storefront/dist /usr/share/nginx/html
COPY apps/storefront/nginx.conf /etc/nginx/conf.d/default.conf.template
COPY apps/storefront/docker-entrypoint.sh /docker-entrypoint.sh
RUN chmod +x /docker-entrypoint.sh
ENV API_URL=http://localhost:4000
EXPOSE 80
ENTRYPOINT ["/docker-entrypoint.sh"]
CMD ["nginx", "-g", "daemon off;"]
