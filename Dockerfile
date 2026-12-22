FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000 MEDIA_ROOT=/data/media
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
# /data = volumen persistente de Dokploy (archivos generados y referencias).
RUN mkdir -p /data/media && chown -R node:node /data /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "server.mjs"]
