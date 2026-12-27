FROM node:24-slim

WORKDIR /app

# Install all dependencies (including devDependencies for Vite + tsc build)
COPY package.json package-lock.json ./
RUN npm ci

# Copy application source and seed dataset
COPY index.html vite.config.ts tsconfig.json tsconfig.server.json ./
COPY src ./src
COPY server ./server
COPY data/seed ./data/seed

# Build React SPA and TypeScript server
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3001
ENV DB_PATH=/app/data/twiggy.db

EXPOSE 3001

CMD ["npm", "start"]
