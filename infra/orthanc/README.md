# Orthanc і OHIF

| Файл | Що це |
|---|---|
| `orthanc.json` | конфіг Orthanc без секретів |
| `viewer/` | nginx-проксі OHIF: `setup.sh` вибирає режим HTTPS або localhost на старті |

## DICOM-вузол

- AE Title `MEDISCAN`, порт 4242.
- Приймає C-STORE і C-ECHO від будь-якого AE. C-FIND, C-GET і C-MOVE вимкнені.
- Через 3 с без нових знімків (`StableAge`) дослідження йде на аналіз.
- `DeidentifyLogs: true`: теги пацієнта не потрапляють у логи.

Щоб обмежити, хто може надсилати, задайте в `orthanc.json` `DicomModalities` і `DicomAlwaysAllowStore: false`.

## Як підключити апарат або PACS

1. Відкрийте порт 4242 для підмережі рентгенвідділення:
   `New-NetFirewallRule -DisplayName "MediScan DICOM" -Direction Inbound -Protocol TCP -LocalPort 4242 -RemoteAddress 10.0.5.0/24 -Action Allow`
2. На апараті додайте вузол (Network / DICOM / Storage destinations): AE Title `MEDISCAN`, IP машини, порт 4242. Натисніть
   Verify / Echo.
3. Увімкніть Auto-send для протоколів Chest PA / AP або додайте на PACS правило маршрутизації для CR / DX.
4. Зробіть тестовий знімок. Якщо він не з'явився в робочому списку, перегляньте `docker compose logs orthanc api`.

## Проксі OHIF

REST Orthanc доступний лише всередині мережі compose і на `127.0.0.1:8042` з паролем. Браузер працює через `viewer`:

- кожен запит перевіряється в api (`/api/auth/check?role=doctor`): без сесії 302 на вхід, без ролі лікаря 403;
- пароль Orthanc додає сам проксі;
- дозволено лише `GET` на `/ohif/` і `/dicom-web/`;
- у логах немає рядка запиту, бо OHIF передає там PatientID.

Лікар бачить в OHIF усі дослідження, обмеження за окремим дослідженням немає.
