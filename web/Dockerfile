# Rezepte-App (PWA): bauen mit Node, ausliefern mit nginx
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm test && npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
COPY docker-entrypoint.sh /docker-entrypoint.d/40-rezepte-config.sh
RUN chmod +x /docker-entrypoint.d/40-rezepte-config.sh
EXPOSE 80
