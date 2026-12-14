#!/bin/sh
set -eu

real_ip_conf() {
    for c in $(printf '%s' "${TRUSTED_PROXIES:-}" | tr ',' ' '); do
        printf 'set_real_ip_from %s;
' "$c"
    done
    if [ -n "${TRUSTED_PROXIES:-}" ]; then
        printf 'real_ip_header X-Forwarded-For;
real_ip_recursive on;
'
    fi
}
src=/etc/nginx/mediscan-viewer-src
dst=/etc/nginx/mediscan-viewer
mkdir -p "$dst"

printf 'proxy_set_header Authorization "Basic %s";\n' \
    "$(printf '%s:%s' "$ORTHANC_USER" "$ORTHANC_PASSWORD" | base64 | tr -d '\n')" > /etc/nginx/orthanc-auth.inc

if [ -s /etc/nginx/tls/server.crt ] && [ -s /etc/nginx/tls/server.key ]; then
    mode=tls
else
    mode=local
fi
: "${PUBLIC_URL:=http://localhost:8080}"
export PUBLIC_URL
envsubst '${PUBLIC_URL}' < "$src/locations.conf" > "$dst/locations.conf"
cp "$src/server-$mode.conf" /etc/nginx/conf.d/default.conf
cp "$src/health.conf" /etc/nginx/conf.d/health.conf
real_ip_conf > "$dst/real-ip.conf"
echo "mediscan viewer: режим $mode, вхід $PUBLIC_URL/login"
