FROM node:22-alpine
RUN apk upgrade --no-cache
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY scanner.js worker.js ./
COPY provided ./provided
# don't run as root inside the container
USER node
CMD ["node", "worker.js"]