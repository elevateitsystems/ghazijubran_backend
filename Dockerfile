FROM node:22-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS build
COPY package.json yarn.lock ./
COPY prisma/schema.prisma prisma/schema.prisma
RUN yarn install --frozen-lockfile
COPY . .
RUN yarn build

FROM base
ENV NODE_ENV=production
COPY package.json yarn.lock ./
COPY prisma prisma
RUN yarn install --frozen-lockfile --production && yarn cache clean
COPY --from=build /app/dist dist
USER node
EXPOSE 4000
# Settings come from the environment. No .env file or secret is built into the image.
CMD ["node", "dist/main"]
