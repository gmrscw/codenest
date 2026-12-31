# The image that user code runs in. It holds language toolchains and nothing else.
FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 gcc g++ libc6-dev \
 && rm -rf /var/lib/apt/lists/* \
 && npm install -g tsx@4
COPY run.sh /usr/local/bin/codenest-run
RUN chmod 755 /usr/local/bin/codenest-run
USER 10001:10001
WORKDIR /work
CMD ["true"]
