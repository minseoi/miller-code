FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server.js ./
# 비밀값을 만들어 두는 곳(볼륨). node 사용자가 쓸 수 있게 미리 만든다
RUN mkdir /data && chown node:node /data && chmod 700 /data
USER node
ENV PORT=8080 MILLER_RELAY_DATA=/data
VOLUME /data
EXPOSE 8080
CMD ["node", "server.js"]
