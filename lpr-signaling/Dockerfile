# ================================================
# LPR Signaling Server - Dockerfile
# Node.js 20 Alpine - Production Ready
# ================================================

FROM node:20-alpine

# Metadata
LABEL maintainer="LPR Team"
LABEL version="1.0.0"
LABEL description="LPR Signaling Server - WebRTC + REST API + WebSocket"

# Set working directory
WORKDIR /app

# Install dependencies first (layer caching)
COPY package*.json ./
RUN npm ci --only=production && npm cache clean --force

# Copy application source
COPY src ./src

# Create non-root user for security
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001 -G nodejs

# Change ownership
RUN chown -R nodejs:nodejs /app

# Switch to non-root user
USER nodejs

# Expose port
EXPOSE 8080

# Health check - verifică dacă serverul răspunde
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD node -e "require('http').get('http://localhost:8080/health', (r) => { if(r.statusCode !== 200) process.exit(1) })"

# Start command
CMD ["node", "src/server.js"]
