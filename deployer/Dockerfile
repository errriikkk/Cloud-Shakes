FROM node:20-alpine
WORKDIR /srv
COPY package.json ./
COPY src ./src
ENV NODE_ENV=production
EXPOSE 7070
# Runs as root inside the container only to use the Docker socket and chown build dirs;
# every untrusted step runs in separate, unprivileged containers.
CMD ["node", "src/server.js"]
