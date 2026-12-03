# syntax=docker/dockerfile:1
# MicrobeTrace server image (#198). The base images are pinned by digest (#406);
# Dependabot's docker ecosystem proposes newer ones.
#
#   docker build -t microbetrace .
#   docker run -p 5000:5000 microbetrace
#
# Set FORCE_HTTPS=1 only behind a proxy that terminates TLS. TRUST_PROXY (default 1, the
# number of proxies in front) and CANONICAL_HOST (the host to redirect to) tune it (see README).

# Bundle dist/, vendor/ and fonts/ and the service worker (none of them are
# committed, #325), then build the published site (exactly the files the app
# needs, as on GitHub Pages). The bundles need the dev dependencies (esbuild and
# the libraries), so the build stage installs everything once (#344) and prunes
# the dev dependencies at the end, after the bundles and the site are built. The
# cache mount keeps npm's download cache between builds without putting it in the
# image. The build stage runs as root, so npm's cache is /root/.npm (npm config get
# cache). The -dev image has npm; the runtime image does not need it.
FROM dhi.io/node:26-alpine-dev@sha256:1246202f6b3c4825b480f8978be89789f554129e59f96a3197715923fb57b821 AS build
WORKDIR /build
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY . .
RUN npm run bundle && npm run cache
# The map's detailed data (geodata/, #504) is made only by the release workflow; the image takes it
# from this version's release archive, checked against GitHub's SHA-256 digest. With no release for
# this version (unreleased code, as in CI), the map uses its base layer. --build-arg GEODATA=none skips it.
ARG GEODATA=release
RUN if [ "$GEODATA" = "release" ]; then node scripts/fetch-geodata.js; fi
# Optional: docker build --build-arg GIT_COMMIT=$(git rev-parse --short HEAD) shows the commit in About
ARG GIT_COMMIT=
RUN GIT_COMMIT=$GIT_COMMIT node scripts/build-site.js _site && npm prune --omit=dev

# Runtime: the non-dev image, which runs as the unprivileged user "node" (uid 1000)
FROM dhi.io/node:26-alpine@sha256:abf64d4df2ba2551760b129fb9583594b5185dea5f0b3d032f4520c5d5438f4a
WORKDIR /app
ENV NODE_ENV=production \
    PORT=5000 \
    SITE_DIR=_site
COPY --from=build /build/node_modules ./node_modules
COPY --from=build /build/package.json ./
COPY --from=build /build/server.js ./
COPY --from=build /build/_site ./_site
USER node
EXPOSE 5000
# The runtime image has no wget or curl: use node itself
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "require('http').get({host:'127.0.0.1',port:process.env.PORT||5000,path:'/health'},r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"]
CMD ["node", "server.js"]
