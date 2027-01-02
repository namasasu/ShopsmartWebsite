FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
RUN npm ci
COPY apps/api/src apps/api/src
RUN npm run build --workspace @shopsmart/api

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=4000
ENV SHOPSMART_DATA_DIR=/app/data
ENV SHOPSMART_PRODUCT_IMAGE_DIR=/app/data/product-images
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
RUN npm ci --omit=dev
COPY --from=build /app/apps/api/dist apps/api/dist
COPY apps/storefront/public/uploads /app/data/product-images
EXPOSE 4000
CMD ["node", "apps/api/dist/server.js"]
