# bitcoind for the regtest fixture, from Bitcoin Core's official release binaries.
#
# Polar publishes nothing newer than bitcoind 30.0, and Eclair 0.14.8+ needs 32.x.
# The tarball is checked against the SHA-256 below, copied from the release's
# SHA256SUMS. To bump: download SHA256SUMS and SHA256SUMS.asc from
# https://bitcoincore.org/bin/bitcoin-core-<version>/, verify the signatures
# against https://github.com/bitcoin-core/guix.sigs/tree/main/builder-keys, then
# update the version and both hashes. 32.1: 8 good builder signatures, 0 bad.

FROM debian:bookworm-slim

ARG BITCOIN_VERSION=32.1
ARG SHA256_X86_64=61545c17c3120fb7412f896d248b11993af04ec8817aad3649c55b2afb044963
ARG SHA256_AARCH64=7ed37c7373eb6aa3e3f72842596a1afeba1b223717033cade9842b25773e1922
ARG TARGETARCH

RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends ca-certificates curl; \
    case "$TARGETARCH" in \
      amd64) arch=x86_64; sha="$SHA256_X86_64" ;; \
      arm64) arch=aarch64; sha="$SHA256_AARCH64" ;; \
      *) echo "unsupported architecture: $TARGETARCH" >&2; exit 1 ;; \
    esac; \
    tarball="bitcoin-${BITCOIN_VERSION}-${arch}-linux-gnu.tar.gz"; \
    curl -fsSLo "/tmp/$tarball" "https://bitcoincore.org/bin/bitcoin-core-${BITCOIN_VERSION}/$tarball"; \
    echo "$sha  /tmp/$tarball" | sha256sum -c -; \
    tar -xzf "/tmp/$tarball" -C /tmp; \
    install -m 0755 "/tmp/bitcoin-${BITCOIN_VERSION}/bin/bitcoind" "/tmp/bitcoin-${BITCOIN_VERSION}/bin/bitcoin-cli" /usr/local/bin/; \
    rm -rf /tmp/*; \
    apt-get purge -y curl; \
    apt-get autoremove -y; \
    rm -rf /var/lib/apt/lists/*

# uid/gid 1000 and /home/bitcoin/.bitcoin match the Polar image this replaces, so
# an existing bitcoind_data volume keeps working.
RUN groupadd -g 1000 bitcoin \
 && useradd -m -u 1000 -g bitcoin bitcoin \
 && mkdir -p /home/bitcoin/.bitcoin \
 && chown -R bitcoin:bitcoin /home/bitcoin

USER bitcoin
CMD ["bitcoind"]
