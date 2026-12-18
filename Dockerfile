# MicrobeTrace server image (#198). The base images are pinned by digest (#406);
# Dependabot's docker ecosystem proposes newer ones. No `# syntax=` line: the
# Dockerfile frontend built into BuildKit has everything this file uses, and fetching docker/dockerfile from Docker Hub was the build's
# one pull from there, which failed CI with Docker Hub's sign-in errors.
#
#   docker build -t microbetrace .
#   docker run -p 5000:5000 microbetrace
#
# Set FORCE_HTTPS=1 only behind a proxy that terminates TLS. TRUST_PROXY (default 1, the
# number of proxies in front) and CANONICAL_HOST (the host to redirect to) tune it (see README).

# Bundle dist/, vendor/ and fonts/ and the service worker (none of them are
# committed, #325), then build the published site (exactly the files the app
# needs, as on GitHub Pages). The bundles need the dev dependencies (esbuild and
# the libraries), so the build stage installs everything once (#344). There is no
# cache mount for npm's downloads: Railway refuses one whose id lacks its own
# prefix, which names the service, so no id works both there and elsewhere. The
# install has a layer of its own, which is reused until the lockfile changes, and
# npm's cache stays in the build stage, not the image. The -dev image has npm; the runtime image does not need it, nor any
# node_modules: server.js uses only Node's own modules (#566).
FROM dhi.io/node:26-alpine-dev@sha256:f0d811ce1426cf48a31495a9ea7e09fbbe202c4d885cc367af572edd774b9dc6 AS build
WORKDIR /build
# Each step copies only what it reads, so that a source edit reuses the layers before it (#610).
# An edit to the app no longer reinstalls the packages or refetches the map data, and one outside
# index.html, src/ and components/ (which the bundles scan for icon names) doesn't rebuild the bundles.
COPY package.json package-lock.json ./
RUN npm ci
COPY scripts/ ./scripts/
# The map's detailed data (geodata/, #504) is made only by the release workflow; the image takes it
# from this version's release archive, checked against GitHub's SHA-256 digest. With no release for
# this version (unreleased code, as in CI), the map uses its base layer. Where the release exists,
# --strict makes any failure to fetch or verify it fail the build (#608): the image would otherwise
# ship without counties, ZIP codes and districts. --build-arg GEODATA=none skips it. An optional
# build argument, --build-arg GITHUB_TOKEN=<token>, lets the GitHub API call past the limit shared
# CI runners can reach (a build argument is not a secret: it stays in the build's history, so pass
# one that is cheap to revoke). fetch-geodata.js reads it from the environment and falls back to
# anonymous calls without it. This step reads package.json (the version), scripts/ and
# src/geodata.js (the layers' scheme, which build-geodata.js requires).
COPY src/geodata.js ./src/geodata.js
ARG GEODATA=release
ARG GITHUB_TOKEN=
RUN if [ "$GEODATA" = "release" ]; then \
  GITHUB_TOKEN="$GITHUB_TOKEN" node scripts/fetch-geodata.js --strict; \
  fi
# The bundles read the lockfile's packages, scripts/, postcss.config.js, and the app's markup and
# modules for the icons they draw (scripts/icon-names.js, #353)
COPY postcss.config.js index.html ./
COPY src/ ./src/
COPY components/ ./components/
RUN npm run bundle
# The rest of the app. dist/, vendor/, fonts/ and sw.js are in .dockerignore, so this doesn't
# overwrite the bundles. The service worker's cache name hashes every file of the app, so it is
# built after this copy.
COPY . .
RUN npm run cache
# Optional: docker build --build-arg GIT_COMMIT=$(git rev-parse --short HEAD) shows the commit in About
ARG GIT_COMMIT=
RUN GIT_COMMIT=$GIT_COMMIT node scripts/build-site.js _site

# Runtime: the non-dev image, which runs as the unprivileged user "node" (uid 1000)
FROM dhi.io/node:26-alpine@sha256:ded463c1f3ff7e02c4f74092d4800e3c015958c88bc43f93c7c518a52a9534ab
WORKDIR /app
ENV NODE_ENV=production \
    PORT=5000 \
    SITE_DIR=_site
COPY --from=build /build/package.json ./
COPY --from=build /build/server.js ./
COPY --from=build /build/_site ./_site
USER node
EXPOSE 5000
# The runtime image has no wget or curl: use node itself
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "require('http').get({host:'127.0.0.1',port:process.env.PORT||5000,path:'/health'},r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"]
CMD ["node", "server.js"]
