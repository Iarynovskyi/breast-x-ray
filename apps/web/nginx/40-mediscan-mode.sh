#!/bin/sh
# Вибір режиму web: є сертифікат у /etc/nginx/tls (infra/tls/) -> HTTPS, немає -> HTTP лише для localhost.
set -eu

# Зовнішній проксі / балансувальник лікарні перед MediScan (необов'язково): TRUSTED_PROXIES=10.0.0.5,10.0.1.0/24 —
# лише від них nginx бере IP клієнта з X-Forwarded-For. Порожньо — IP клієнта = адреса з'єднання.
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
