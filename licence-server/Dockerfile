FROM node:24-slim
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
COPY site ./site
ENV NODE_ENV=production PORT=8080 DATABASE_PATH=/data/licences.db
VOLUME /data
EXPOSE 8080
# The signing key comes from LICENCE_PRIVATE_KEY (or a mounted LICENCE_PRIVATE_KEY_FILE), never the image.
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.ts"]
