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
if [ -s /etc/nginx/tls/server.crt ] && [ -s /etc/nginx/tls/server.key ]; then
    mode=tls
else
    mode=local
fi
cp "/etc/nginx/mediscan/server-$mode.conf" /etc/nginx/conf.d/default.conf
cp /etc/nginx/mediscan/health.conf /etc/nginx/conf.d/health.conf
real_ip_conf > /etc/nginx/mediscan/real-ip.conf
echo "mediscan web: режим $mode${TRUSTED_PROXIES:+, довірені проксі: $TRUSTED_PROXIES}"
