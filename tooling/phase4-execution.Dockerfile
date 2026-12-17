# Built by the main controller from this exact Git blob, before candidate inputs are exposed.
FROM node@sha256:2eff7bfe375e165896a9398f15ec98647a1882909c9fb31fca16dd3e1dfe3624 AS node
FROM anchore/syft@sha256:e97e20b6e6d1699c60296b66ab337941724f9bd06ac279d893eda89601fc4b2a AS syft
FROM mcr.microsoft.com/dotnet/sdk@sha256:df45bb838cf806ad4436aac1bf2246187824dd6b87c7c6d08b35238a33a57112 AS worker
COPY --from=node /usr/local/ /usr/local/
COPY --from=syft /syft /usr/local/bin/syft
RUN apt-get update && apt-get install -y --no-install-recommends \
    git python3 ca-certificates libglib2.0-0 libnss3 libnspr4 libatk1.0-0 libatk-bridge2.0-0 \
    libdbus-1-3 libx11-6 libxcomposite1 libxdamage1 libxext6 libxfixes3 libxrandr2 libgbm1 \
    libasound2t64 libcups2t64 libdrm2 libpango-1.0-0 libcairo2 libxkbcommon0 \
    && rm -rf /var/lib/apt/lists/*
RUN npm install --global --ignore-scripts pnpm@11.1.3 \
    && node -e "if(process.versions.node.split('.')[0]!=='24')process.exit(1)" \
    && test "$(pnpm --version)" = 11.1.3 \
    && test "$(dotnet --version)" = 11.0.100 \
    && syft version | grep -F '1.57.2'
ENV PATH=/usr/local/bin:/usr/share/dotnet:/usr/bin:/bin
ENV HOME=/home/worker DOTNET_CLI_TELEMETRY_OPTOUT=1
WORKDIR /workspace
