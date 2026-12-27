FROM node:24-bookworm-slim
WORKDIR /app
COPY scripts/model.js ./scripts/model.js
RUN node scripts/model.js
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY server ./server
COPY public ./public
ENV NODE_ENV=production
ENV MODEL_DIR=/app/models
EXPOSE 3000
CMD ["node","server/index.js"]
