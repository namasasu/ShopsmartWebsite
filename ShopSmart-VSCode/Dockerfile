FROM node:22-alpine

WORKDIR /app
ENV SHOPSMART_DATA_DIR=/app/data

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/admin/package.json apps/admin/package.json
COPY apps/storefront/package.json apps/storefront/package.json

RUN npm ci

COPY . .

EXPOSE 4000 5183 5184

CMD ["npm", "run", "dev"]
