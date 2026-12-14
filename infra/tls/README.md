# HTTPS для MediScan

Ця тека монтується в контейнери `web` і `viewer`. Покладіть сюди два файли:

| Файл | Що це |
|---|---|
| `server.crt` | сертифікат сервера (PEM) |
| `server.key` | закритий ключ (PEM), без пароля |

Без них MediScan працює по HTTP і лише на `127.0.0.1`. З ними обидва сервіси переходять на HTTPS і їх можна відкрити в мережу.
Сертифікат і ключ не потрапляють у git.

## 1. Сертифікат (mkcert)

```bash
mkcert -install
mkcert -cert-file infra/tls/server.crt -key-file infra/tls/server.key 192.168.10.5 mediscan.lan localhost 127.0.0.1
```

Замініть `192.168.10.5` і `mediscan.lan` на адреси свого сервера. Браузер приймає сертифікат лише для перелічених адрес.

`mkcert -CAROOT` показує теку центру сертифікації. `rootCA.pem` роздають на комп'ютери й телефони. `rootCA-key.pem` є
секретом: не копіюйте його на робочі станції.

## 2. Увімкнути HTTPS

У `.env`:

```dotenv
WEB_BIND=0.0.0.0
VIEWER_BIND=0.0.0.0
PUBLIC_URL=https://192.168.10.5:8080
OHIF_PUBLIC_URL=https://192.168.10.5:8043/ohif/viewer
```

```bash
docker compose up -d
```

У брандмауері відкрийте 8080 і 8043 лише для підмережі відділення. Для Windows:

```powershell
New-NetFirewallRule -DisplayName "MediScan HTTPS" -Direction Inbound -Protocol TCP -LocalPort 8080,8043 -RemoteAddress 192.168.10.0/24 -Action Allow
```

## 3. Довірити сертифікату на комп'ютерах

- **Windows:** перейменуйте `rootCA.pem` на `mediscan-ca.crt` і виконайте `certutil -addstore -f Root mediscan-ca.crt`. У домені
  використовуйте групову політику Trusted Root Certification Authorities.
- **Linux:** `sudo cp rootCA.pem /usr/local/share/ca-certificates/mediscan-ca.crt && sudo update-ca-certificates`.
- **macOS:** `sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain rootCA.pem`.

## 4. Перевірка

```bash
curl --cacert rootCA.pem https://192.168.10.5:8080/api/health     # {"status":"ok"}
curl --cacert rootCA.pem -I https://192.168.10.5:8043/ohif/       # 302 на сторінку входу
```

## 5. Оновлення і вимкнення

Сертифікат mkcert діє близько двох років. Перевипустіть його тією самою командою і виконайте
`docker compose restart web viewer`.

Щоб вимкнути HTTPS, видаліть `server.crt` і `server.key`, поверніть у `.env` значення `127.0.0.1` і `http://localhost`, потім
виконайте `docker compose up -d`.

## 6. Телефони

Телефон має бути в тій самій мережі й довіряти `rootCA.pem`. Адреса з `PUBLIC_URL` має бути в сертифікаті.

**Android (Chrome)**

1. Перейменуйте `rootCA.pem` на `mediscan-ca.crt` і скопіюйте на телефон.
2. У налаштуваннях знайдіть «Сертифікат ЦС» («CA certificate»), підтвердьте попередження і виберіть файл. Потрібне блокування
   екрана.
3. Відкрийте `https://<сервер>:8080/m`.

**iOS (Safari)**

1. Надішліть `rootCA.pem` на iPhone і відкрийте його.
2. Налаштування -> «Профіль завантажено» -> «Установити».
3. Налаштування -> Основні -> Про пристрій -> «Параметри довіри сертифікатам»: увімкніть довіру для `mkcert`.
4. Відкрийте `https://<сервер>:8080/m`.

Якщо телефон втрачено, вимкніть обліковий запис його власника в MediScan: відкриті сесії закриються одразу.
