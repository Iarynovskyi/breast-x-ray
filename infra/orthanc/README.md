# Orthanc і OHIF (`infra/orthanc/`)

| Файл | Що це |
|---|---|
| `orthanc.json` | конфіг Orthanc (без секретів); монтується в `/etc/orthanc/mediscan.json` |
| `viewer.nginx.conf` | проксі OHIF (сервіс `viewer` у `docker-compose.yml`) |

Образ — `orthancteam/orthanc:26.9.1` (Orthanc 1.13.0) з плагінами DICOMweb і OHIF. Їх вмикають змінні
`DICOM_WEB_PLUGIN_ENABLED` / `OHIF_PLUGIN_ENABLED` у compose. Знімки й індекс зберігаються в томі `orthanc-data`.

## DICOM-вузол

- AE Title `MEDISCAN`, порт 4242. Порт публікується на всі інтерфейси хоста (`DICOM_BIND=0.0.0.0`), щоб апарати
  й PACS у мережі лікарні могли надсилати знімки.
- Приймає C-STORE і C-ECHO від будь-якого AE (`DicomAlwaysAllowStore`, `DicomCheckCalledAet: false`). C-FIND / C-GET /
  C-MOVE вимкнені: забрати знімки з вузла по DICOM не можна.
- `StableAge: 3`: дослідження вважається завершеним через 3 с без нових знімків. Після цього `api` ставить його на
  аналіз. У робочому списку воно з'являється одразу, зі статусом «новий».
- `DeidentifyLogs: true`: Orthanc не пише теги пацієнта в журнали.
- `ExtraMainDicomTags.Series: ViewPosition, BodyPartExamined`: `api` вибирає фронтальну серію без читання файлів.

## Як підключити апарат або PACS лікарні

1. **Мережа.** Машина з MediScan має бути доступна з апарата або PACS за TCP 4242. У брандмауері Windows відкрийте
   вхідний порт 4242 лише для підмережі рентгенвідділення:
   `New-NetFirewallRule -DisplayName "MediScan DICOM" -Direction Inbound -Protocol TCP -LocalPort 4242 -RemoteAddress 10.0.5.0/24 -Action Allow`
   (підмережу замініть на свою).
2. **На апараті** (меню на кшталт *Network / DICOM / Storage destinations*) додайте вузол:
   AE Title `MEDISCAN`, IP машини, порт 4242. Натисніть *Verify / Echo*: має бути «успішно».
3. **Автонадсилання.** Увімкніть *Auto-send* для протоколів «Chest PA / AP» або додайте MEDISCAN як другий
   destination поруч з основним PACS. На PACS (dcm4chee, Orthanc, комерційні) зазвичай налаштовується правило
   маршрутизації: *forward Modality in (CR, DX) AND BodyPartExamined = CHEST -> MEDISCAN*.
4. **Перевірка.** Зробіть тестовий знімок. За кілька секунд він з'явиться в робочому списку. Якщо ні —
   `docker compose logs orthanc` (чи прийнято асоціацію) і `docker compose logs api`.

Обмежити, хто може надсилати, можна в `orthanc.json`: `DicomModalities` + `DicomAlwaysAllowStore: false`.
Для MVP вузол приймає від будь-кого в мережі. Порт відкрито лише в мережу лікарні, в інтернет він не виходить.

## REST Orthanc і OHIF: чому проксі

REST Orthanc дає повний доступ до знімків, тож назовні він не відкривається:
- `api` звертається до Orthanc усередині мережі compose (`http://orthanc:8042`) з паролем з `.env`;
- для режиму розробки порт 8042 опубліковано лише на `127.0.0.1` і теж з паролем.

Браузеру лікаря OHIF потрібен DICOMweb. Обрано найпростіший безпечний варіант — **окремий nginx `viewer`**:
- слухає лише `127.0.0.1:8043`, тож з інших машин мережі недоступний;
- сам додає до запитів Basic-заголовок Orthanc: пароль не потрапляє в браузер і не вводиться вручну;
- пропускає лише `GET` і лише `/ohif/` та `/dicom-web/`. Решта REST Orthanc закрита (404), завантаження й видалення —
  теж (403).

Перевірено: `/ohif/` -> 200, `/dicom-web/studies` -> 200, `/system` -> 404, `DELETE` -> 403, Orthanc без пароля -> 401.

**Фаза 2 (вхід лікарів).** Щоб OHIF працював з робочих місць лікарів, `viewer` публікується в мережу і додає
`auth_request` до `apps/api`. Тоді сторінку відкриває лише користувач з активною сесією, а за потреби — лише з доступом
до цього StudyInstanceUID.

## Перевірка вручну

```powershell
docker compose up -d orthanc viewer
# C-ECHO / C-STORE — симулятором:
cd tools/simulator; .venv\Scripts\python -m simulator send --source <тека з PNG> --count 1 --rate 0
# REST (пароль з .env):
curl.exe -u mediscan:<ORTHANC_PASSWORD> http://127.0.0.1:8042/statistics
```
