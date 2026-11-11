#!/bin/sh
# Вибір режиму web: є сертифікат у /etc/nginx/tls (infra/tls/) -> HTTPS, немає -> HTTP лише для localhost.
set -eu
if [ -s /etc/nginx/tls/server.crt ] && [ -s /etc/nginx/tls/server.key ]; then
    mode=tls
else
    mode=local
fi
cp "/etc/nginx/mediscan/server-$mode.conf" /etc/nginx/conf.d/default.conf
cp /etc/nginx/mediscan/health.conf /etc/nginx/conf.d/health.conf
echo "mediscan web: режим $mode"
