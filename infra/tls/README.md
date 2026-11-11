# HTTPS для MediScan (`infra/tls/`)

Пароль лікаря не можна передавати мережею по HTTP. Тому:
- **без сертифіката** `web` (робочий список, порт 8080) і `viewer` (OHIF, порт 8043) працюють по HTTP і лише на
  `127.0.0.1`, тобто з самого сервера. Навіть якщо порт випадково відкрито в мережу, запит з іншою адресою отримує лише
  сторінку «Потрібен HTTPS», без форми входу;
- **із сертифікатом** у цій теці обидва сервіси переходять на HTTPS, і їх можна відкрити з інших комп'ютерів мережі.

У git із цієї теки потрапляють лише `README.md` і `.gitkeep`. Сертифікат і ключ лишаються тільки на сервері.

| Файл | Що це |
|---|---|
| `server.crt` | сертифікат сервера (PEM), за потреби разом із проміжними |
| `server.key` | закритий ключ сервера (PEM). Без пароля, бо nginx читає його під час старту |

## 1. Локальний центр сертифікації і сертифікат (mkcert)

[mkcert](https://github.com/FiloSottile/mkcert) — один виконуваний файл, працює без інтернету. Завантажте його на
комп'ютер адміністратора й перенесіть на сервер разом з дистрибутивом MediScan.

```powershell
# 1) Створити локальний центр сертифікації (CA) — один раз. Він з'явиться в теці, яку покаже `mkcert -CAROOT`:
#    rootCA.pem (сертифікат CA, його роздають на комп'ютери) і rootCA-key.pem (ключ CA, СЕКРЕТ).
mkcert -install

# 2) Сертифікат сервера на всі адреси, якими лікарі відкриватимуть MediScan: IP, ім'я в DNS / hosts, localhost.
cd D:\mediscan          # корінь репозиторію
mkcert -cert-file infra/tls/server.crt -key-file infra/tls/server.key 192.168.10.5 mediscan mediscan.lan localhost 127.0.0.1
```

Замініть `192.168.10.5` і імена на справжні. Браузер приймає сертифікат лише для адрес, перелічених у ньому.

`rootCA-key.pem` дає змогу випустити сертифікат для будь-якого сайту, якому довіряють комп'ютери відділення. Тому його
не можна копіювати на робочі станції чи в git. Найкраще — тримати на окремому носії в адміністратора.

Без mkcert те саме можна зробити через OpenSSL: створити CA (`openssl req -x509 -newkey rsa:3072 …`) і підписати ним
сертифікат з `subjectAltName = IP:192.168.10.5, DNS:mediscan.lan`.

## 2. Увімкнути HTTPS

У `.env`:

```dotenv
WEB_BIND=0.0.0.0
VIEWER_BIND=0.0.0.0
PUBLIC_URL=https://192.168.10.5:8080
OHIF_PUBLIC_URL=https://192.168.10.5:8043/ohif/viewer
```

```powershell
docker compose up -d web viewer api
docker compose logs web viewer | Select-String "режим"   # має бути «режим tls»
```

У брандмауері Windows відкрийте вхідні 8080 і 8043 лише для підмережі відділення:

```powershell
New-NetFirewallRule -DisplayName "MediScan HTTPS" -Direction Inbound -Protocol TCP -LocalPort 8080,8043 -RemoteAddress 192.168.10.0/24 -Action Allow
```

Що змінюється з HTTPS:
- cookie сесії отримує позначку `Secure`: браузер не надішле її по HTTP;
- запит `http://…:8080` автоматично переводиться на `https://…:8080`;
- OHIF і DICOMweb, як і раніше, відкриваються лише лікарю з активною сесією: `viewer` перевіряє її в `api`
  (`/api/auth/check`). Без входу — переадресація на сторінку входу MediScan, без ролі лікаря — 403.

## 3. Довірити центр сертифікації на комп'ютерах відділення

Копіюйте **лише** `rootCA.pem`. Для Windows перейменуйте його на `mediscan-ca.crt`.

- **Windows, один комп'ютер** (від адміністратора):
  `certutil -addstore -f Root mediscan-ca.crt`
  Edge і Chrome беруть сертифікати зі сховища Windows. Firefox — теж, якщо `security.enterprise_roots.enabled = true`
  (у новіших версіях увімкнено за замовчуванням); інакше: Налаштування → Приватність і безпека → Сертифікати → Імпорт.
- **Windows, домен (кілька комп'ютерів):** групова політика *Computer Configuration → Policies → Windows Settings →
  Security Settings → Public Key Policies → Trusted Root Certification Authorities → Import*.
- **Linux:** `sudo cp rootCA.pem /usr/local/share/ca-certificates/mediscan-ca.crt && sudo update-ca-certificates`.
- **macOS:** `sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain rootCA.pem`.

## 4. Перевірка

```powershell
curl.exe --cacert rootCA.pem https://192.168.10.5:8080/api/health        # {"status":"ok"}
curl.exe --cacert rootCA.pem -I https://192.168.10.5:8043/ohif/          # 302 на сторінку входу (без сесії)
curl.exe -I http://192.168.10.5:8080/                                    # 301 на https://
```

У браузері на робочій станції відкрийте `https://192.168.10.5:8080`: замок без попереджень, далі вхід, робочий
список, «Відкрити в OHIF».

## 5. Оновлення і вимкнення

- Сертифікат mkcert дійсний близько 2 років. Перевипустіть його тією самою командою, далі —
  `docker compose restart web viewer`. Центр сертифікації лишається той самий, тож на робочих станціях нічого міняти
  не треба.
- **Вимкнути HTTPS:** видаліть `server.crt` і `server.key`, у `.env` поверніть `WEB_BIND=127.0.0.1`,
  `VIEWER_BIND=127.0.0.1` і адреси `http://localhost…`, далі — `docker compose up -d web viewer api`. Система знову
  буде доступна лише на сервері.
