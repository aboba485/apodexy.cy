# Apodeixi backend

Backend данных на Python/FastAPI: Jinius → счета → снимки Smart Nicosia → результат
проверки → решение сотрудника → частичная оплата Jinius → публичные расходы.

Агент проверяет ремонт освещения и вывоз мусора по воспроизводимым правилам,
считает подтверждённую сумму и процент соответствия. OpenAI помогает
сопоставлять строки с устройствами и писать объяснение для сотрудника.
Вердикты и цены модель не определяет. Без результата проверки
`verified_amount` остаётся `null`, одобрение заблокировано.

## Быстрый запуск

Python 3.11+; проверено на Python 3.14. Команды выполняются из корня репозитория.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-dev.txt
cp .env.example .env
.venv/bin/python -m backend.seed
.venv/bin/python -m uvicorn backend.main:create_app --factory --host 127.0.0.1 --port 8000
```

- Swagger UI: http://127.0.0.1:8000/docs
- OpenAPI: http://127.0.0.1:8000/openapi.json
- Проверка запуска: http://127.0.0.1:8000/health
- Экспорт для frontend: [`docs/openapi.json`](docs/openapi.json).
- Пояснения контракта: [`docs/backend-api.md`](docs/backend-api.md).

По умолчанию используется **demo**: отдельные синтетические Jinius и датчики,
счёт €850, десять устройств с префиксом `DEMO-`. Никакие внешние счета или
платежи этот режим не создаёт. Seed только импортирует счёт; он не подтверждает
работу, не одобряет счёт и не выполняет оплату.

База SQLite находится в `data/apodeixi.db`. Счета, операции, платежи и состояние
demo-провайдера сохраняются между перезапусками. Каталог `data/`, `.env` и
`jinius.env` исключены из Git.

## Реальные мусорные баки без подключения Jinius

Режимы Jinius и датчиков настраиваются независимо. Для реального Smart Nicosia
и demo-счетов запустите API так:

```sh
APODEIXI_SMART_CITY_MODE=live .venv/bin/python -m uvicorn backend.main:create_app --factory --host 127.0.0.1 --port 8000
```

В Swagger авторизуйтесь ключом officer и выполните:

1. `GET /api/devices`: `device_type=Wastebin`, `limit=200` — каталог баков.
2. `GET /api/devices/{device_id}/latest`: например, `device_id=YW1394` — последние
   известные показания, время каждого измерения и признак свежести.
3. `GET /api/devices/{device_id}/pickups`: даты `start_date=2026-11-01`,
   `end_date=2026-11-28` — события вывоза с уровнями до и после.
4. `GET /api/devices/{device_id}/history`: `keys=level` и период — исходная история
   выбранного показателя.

По умолчанию история запрашивается за последние 30 календарных дней. Максимум
93 дня за запрос; даты задаются в `Asia/Nicosia`. В ответе явно указан источник
`smart_nicosia` или `synthetic_demo`. Наличие последнего показания не гарантирует
его актуальность: проверяйте `recorded_at` и `fresh`. Demo-ID `DEMO-B01` существует
только в demo-каталоге; в реальном режиме выбирайте ID из реального каталога.

## Роли

Во всех закрытых запросах нужен `X-API-Key`. В Swagger нажмите **Authorize**.

| Ключ из `.env.example` | Роль | Возможности |
| --- | --- | --- |
| `demo-officer-key` | officer | Счета, данные, решение, оплата, reconciliation |
| `demo-contractor-key` | contractor | Свои счета, создание счёта своему муниципалитету |
| `demo-service-key` | service | Импорт, сбор данных, получение заданий, запись результата проверки |

Это сервисные роли для одной пары «муниципалитет — настроенный подрядчик».
История фиксирует роль, выполнившую действие. Пользовательский вход сотрудников
и соответствие ключа конкретному человеку подключаются отдельно. Рабочие
сервисные ключи следует хранить на сервере, а не публиковать в frontend bundle.
Публичный маршрут не требует ключа и не возвращает исходные документы, IBAN,
идентификаторы налогоплательщиков или внутренние заметки.

## Опрос Jinius

В другом терминале с теми же `.env` и базой:

```sh
.venv/bin/python -m backend.worker
```

Worker опрашивает Jinius каждые 15 секунд, обновляет существующие счета и
платежи, обрабатывает очередь сбора телеметрии и анализа. При
`APODEIXI_AGENT_AUTO_ANALYZE=true` он также ставит новые счета на проверку.
Опрос можно вызвать вручную через
`POST /api/sync/jinius`. API также запускает сбор запрошенного снимка в background;
worker подхватывает оставшиеся задания после остановки API.

## Проверка счёта и OpenAI

В Swagger под officer откройте `POST /api/invoices/{invoice_id}/analyze`.
Подставьте локальный `id` счёта из списка и его текущую версию:

```json
{"version": 1}
```

Ответ содержит ID задания. Читайте `GET /api/analyses/{analysis_id}` до
`completed`, либо карточку `GET /api/invoices/{invoice_id}`. В `analysis.report`
будут причины по строкам, `verified_amount`, `amount_match_percent` и покрытие
данными. Demo-счёт даёт €680 из €850, 80% суммы: 8 строк подтверждены, одна
не подтверждена, одна без данных. Повтор возвращает прежнее задание; для нового
снимка и новой попытки модели передайте `{"version": 1, "force": true}`.

Правила работают сразу без внешнего LLM. Для OpenAI задайте в приватном профиле:

```dotenv
APODEIXI_AGENT_LLM_ENABLED=true
APODEIXI_OPENAI_MODEL=gpt-6-luna
APODEIXI_OPENAI_REASONING_EFFORT=low
APODEIXI_OPENAI_API_KEY=<ключ OpenAI API>
```

Поддерживается также стандартная `OPENAI_API_KEY`; переменная
`APODEIXI_OPENAI_API_KEY` имеет приоритет. Ключ в Swagger — по-прежнему наш
officer/service key; OpenAI API key читается только из конфигурации сервера.
При выключенном LLM отдельный API key не требуется.

Стартовая модель — [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna):
она рассчитана на небольшие массовые задачи и поддерживает Structured Outputs.
Для сопоставления ID и краткого резюме это начальный вариант с низкой стоимостью.
Если оценки на сложных описаниях покажут недостаточное качество, можно явно
выбрать `gpt-6.2-sol` через `APODEIXI_OPENAI_MODEL`; автоматической смены на более
дорогую модель нет. Выбор не влияет на воспроизводимые правила и цены из счёта.

На этом компьютере `.env.agent` — отдельный приватный профиль с OpenAI API key.
Он исключён из Git и имеет права 0600. Запуск с ним:

```sh
.venv/bin/python -m uvicorn backend.main:create_app --factory --env-file .env.agent --host 127.0.0.1 --port 8000
# В другом терминале, если нужна очередь и автоматический опрос:
.venv/bin/python -m backend.worker --env-file .env.agent
```

`GET /api/integrations/status` показывает `ai.enabled`, `ai.connected`,
`ai.last_error` и безопасные `ai.last_error_details`. Настройка ключа сама по себе
не означает успешного соединения. При 429/401, таймауте или некорректном ответе сохраняется результат правил с
`llm.summary_source=rules`; бесконечных повторов и автоматического approve/pay нет.
`quota_exceeded` отделён от временного `rate_limited`: в диагностике сохраняются
provider code, request ID и Retry-After, если они есть, без исходных сообщений с
потенциальными секретами. Не более двух запросов OpenAI на задание; успешный ответ сохраняется для
восстановления после остановки процесса. Подробности:
[`docs/verification-agent.md`](docs/verification-agent.md).

28 ноября проверка реального `APOD-TEST-001` по `YL1015` дала €85 из €85 (100%).
OpenAI `gpt-6-luna` проверена реальным запросом на синтетическом отчёте и полным
demo-процессом с mapping и summary: 8 confirmed, 1 not_confirmed, 1 no_data,
€680 / €850 (80%). Оба ответа модели приняты как валидный JSON. Тесты транспорта не используют сеть или
боевые credentials. Результаты прежнего провайдера остаются в истории; после
смены провайдера, модели, reasoning effort или ключа `/analyze` создаёт новое задание, а не
переиспользует старое пояснение. Уже завершённые снимки и решения не изменяются.

## Подключение integration-среды Jinius

Настройте `APODEIXI_MODE=live`, обе пары Client ID / Secret и три отдельных
сервисных ключа длиной от 24 символов. При необходимости измените
`APODEIXI_CONTRACTOR_TIN` и `APODEIXI_MUNICIPALITY_TIN`. В этом режиме используется
Jinius integration API и открытый Smart Nicosia API. Используйте отдельную базу,
чтобы не смешивать demo и integration-данные.

На этом компьютере пока нет Swagger `swagger_07_10_2026.json` и Postman-коллекции.
HTTP-маршруты, стороны авторизации и TTL взяты из
[`JINIUS_HANDOFF.md`](JINIUS_HANDOFF.md). Чтение одного настоящего integration-счёта
проверено; остальные варианты документов и квитанции платежей ещё требуют сверки.
Полный цикл с одобрением и оплатой через настоящий Jinius ещё не выполнен. Неизвестный формат явно
останавливает импорт или оставляет запись в состоянии `unknown`; он не
превращается в успешную оплату.

После получения файлов нужно сверить `backend/normalization.py` и
`backend/integrations/jinius.py` со Swagger, добавить реальные обезличенные
fixtures и провести сквозной тест в integration-среде. Источник схемы и это
ограничение видны через `/api/integrations/status`.

28 ноября 2026 года обе пары ключей проверены на настоящем integration API:
получение токенов успешно, `GET /v3/invoices/payable` муниципалитета возвращает
HTTP 200 с обёрткой `documents` и метаданными `pageResponse`. После отправки
пользователем тестового счёта `APOD-TEST-001` проверены список и карточка документа,
импорт в backend, сумма €85, строка `YL1015 × 1`, период 26–27 ноября и статус
`WaitingApproval`. Адаптер учитывает реальные поля `documentNumber`,
`issuerLegalEntityDetails.registeredBusinessName`, `issuerTaxIdNumber` и
`recipientTaxIdNumber`. Обезличенный пример сохранён в tests/fixtures/jinius.
Схема платежей ещё не проверена, Swagger пока не предоставлен.
Многостраничный ответ без известной ссылки на
следующую страницу явно останавливает sync до сверки протокола пагинации.

Локальный приватный профиль `.env.jinius` содержит реальные ключи и отдельную
базу `data/jinius-integration.db`; профиль исключён из Git. Запуск с ним:

```sh
.venv/bin/python -m uvicorn backend.main:create_app --factory --env-file .env.jinius --host 127.0.0.1 --port 8000
```

Worker использует тот же профиль командой
`.venv/bin/python -m backend.worker --env-file .env.jinius`.
В Swagger нужен ключ из `APODEIXI_OFFICER_API_KEY` выбранного профиля.

Для PostgreSQL установите `pip install -e '.[postgres]'` и укажите
`APODEIXI_DATABASE_URL=postgresql+psycopg://…`. SQLAlchemy-модели используют
переносимые типы; текущие функциональные тесты выполняются на SQLite.
Схема создаётся при запуске. Версия 0.2 добавляет только таблицу `analysis_jobs`;
она создаётся и в существующей базе без изменения таблиц счетов и платежей.
Для последующих изменений существующих таблиц потребуется миграция.

## Проверки

```sh
.venv/bin/python -m pytest -q
.venv/bin/ruff check backend tests scripts
.venv/bin/python scripts/export_openapi.py
```

Тесты проверяют partial payment, остаток €170, разграничение ролей,
идемпотентность и конкурентные платежи, таймаут после отправки денег,
reconciliation, перезапуск, обновление счёта, устаревшие снимки и пагинацию.
Исходный клиент и fixtures Smart Nicosia взяты из `feature/arseny`.

Для отдельной проверки доступности реального открытого API:

```sh
.venv/bin/python scripts/smart_nicosia_smoke.py
```

Его baseline привязан к 28 ноября 2026 года. Новые реальные значения могут
изменить результат этих проверок. Обычный `pytest` не обращается к сети.
HTTPS использует системное хранилище сертификатов через
[Truststore](https://truststore.readthedocs.io/en/latest/). Проверка цепочки и
имени сервера включена; при необходимости дополнительный доверенный CA
задаётся стандартной переменной `SSL_CERT_FILE`.

## Границы текущего этапа

- Оплата идёт через Jinius → BoC/1bank. Исследование, настройка сторон и контракт
  для отдельного BoC-разработчика: [Jinius ↔ BoC](docs/jinius-boc-integration.md).
  `GET /api/invoices/{id}/payment-context` (officer) даёт свежий снимок остатка
  и блокировок, без отправки платежа. `APODEIXI_PAYMENT_EXECUTOR=boc` пока
  блокирует `/pay` с 503: прямой клиент реализуется отдельно, fallback в Jinius нет.
- Досрочное финансирование из draft-workflow требует отдельного механизма;
  эта реализация не создаёт фиктивных авансов или банковских выплат.
- Правила покрывают Lighting и Wastebin. Camera/InfoPoints получают `no_data`
  до согласования SLA. Предположение модели об устройстве без точного ID в
  источнике остаётся предложением сотруднику. Сервисный ключ агента не даёт
  права одобрять или оплачивать.
- Не распределённые по строкам налоги/скидки устанавливают
  `pricing_supported=false`: до уточнения схемы ценообразования такое
  одобрение блокируется, исходный документ доступен сотруднику.
