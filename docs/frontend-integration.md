# Слияние backend и frontend

Подготовлено 28 ноября 2026 года для backend `codex/backend-agent` и frontend
`feature/arseny` (`d0e1cc1`). Frontend работает на Next.js и по умолчанию
использует локальные моки. Его `lib/api/types.ts` и `httpApi.ts` пока описывают
предварительный контракт, а не текущие ответы FastAPI.

Обновление **0.3.0**: [согласованный контракт по ревью](frontend-contract.md) и
[AGENTS.md](../AGENTS.md). Уже добавлены bearer-сессии, en/el, серверные сводки,
панели evidence и demo-факторинг с резервом. Эти разделы имеют приоритет над
предыдущими ограничениями подготовки к merge.

## Материалы для подключения

| Файл | Назначение |
| --- | --- |
| [`openapi.json`](openapi.json) | Источник истины: все пути, тела, типы, роли авторизации |
| [`backend-api.md`](backend-api.md) | Семантика статусов, версий, сумм и операций |
| [`../integration/frontend/schema.d.ts`](../integration/frontend/schema.d.ts) | Генерируемые TypeScript `paths`, `components`, `operations` |
| [`../integration/frontend/client.ts`](../integration/frontend/client.ts) | Клиент с `openapi-fetch`, без автоматических повторов |
| [`../integration/frontend/examples.ts`](../integration/frontend/examples.ts) | Готовые запросы для officer, contractor, public |
| [`../integration/frontend/fixtures.json`](../integration/frontend/fixtures.json) | Ответы demo: до проверки, проверка, одобрение, частичная оплата, публикация, ошибки |

Типы генерируются [openapi-typescript](https://openapi-ts.dev/introduction),
запросы типизируются [openapi-fetch](https://openapi-ts.dev/openapi-fetch/).
Версии закреплены в отдельном package-lock; runtime-зависимость только `openapi-fetch`.
Файлы frontend другой ветки здесь не менялись; готовый клиент лежит вне `frontend/`.

## Запуск общей демонстрации

Из корня после установки Python-зависимостей:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-dev.txt
make demo-seed
make demo-api
# Второй терминал, из того же корня:
make demo-worker
```

API: `http://127.0.0.1:8002`, Swagger: `http://127.0.0.1:8002/docs`.
Порт 8002 выбран отдельно от текущих сервисов 8000/8001. Профиль
`integration/frontend/demo.env.example` использует свою SQLite-базу и
синтетические Jinius/сенсоры; BoC и OpenAI выключены. Worker нужен для
автоматического импорта и проверки. API и worker должны иметь один env и БД.

Для UI используйте `POST /api/demo/sign-in {role}` и bearer-токен.
Прежние demo-ключи доступны для серверных проверок; service-ключ экрану не нужен. Проверочный сценарий без сети,
серверов и постоянной базы: `.venv/bin/python scripts/frontend_smoke.py`.
Его demo-платёж не обращается к банку.

После адаптации HTTP-клиента в `frontend/.env.local`:

```dotenv
NEXT_PUBLIC_USE_MOCKS=false
NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8002
```

`NEXT_PUBLIC_API_BASE_URL` — только origin, без `/api`. Для локального demo
используйте createFrontendSession().demoSignIn(role). Реальные
officer/contractor/service-ключи не помещают в `NEXT_PUBLIC_*` или browser bundle:
их использует серверный адаптер после аутентификации пользователя и проверки роли.
Вход через `/api/auth/sign-in` и отзыв bearer-сессии реализованы; cookie auth не используется. Нельзя делать публичный
proxy, принимающий произвольную роль и подставляющий соответствующий сервисный ключ.

При отдельном origin frontend CORS разрешает localhost и 127.0.0.1 на портах
3000/5173 с `Authorization`, `Accept-Language`, `X-API-Key`, `Content-Type`, `Idempotency-Key`. Другой адрес задаётся
явно через JSON-массив `APODEIXI_CORS_ORIGINS` в профиле backend. Cookie auth
не используется; клиент отправляет `credentials: omit`.

## Изменения в адаптере frontend

После слияния можно скопировать `client.ts` и `schema.d.ts` в
`frontend/lib/api/backend/` и установить `openapi-fetch@0.17.0` в frontend.
Сначала заменить предварительные типы и HTTP-адаптер, затем подключать экраны.
Моки при необходимости оставляются отдельным источником; их данные тоже
нужно привести к API-контракту, а не считать альтернативным ответом backend.

| Сейчас в frontend | Текущий backend / необходимая адаптация |
| --- | --- |
| `listInvoices(): Invoice[]` | `{items,total,limit,offset}`; страницы по limit/offset |
| `contractor: {id,name}`, `customer` | `contractor: string`; `customer` не выдаётся; не выдумывать ID/имя |
| `contractor_id=ctr-lighting` | Область подрядчика задаёт сессия; query contractor_id не фильтрует API |
| `amount: number` | Деньги/цены/количества — decimal strings; форматировать только на показе |
| `verified_amount` всегда number | `null` = ещё нет проверки, `"0.00"` = нулевая подтверждённая сумма |
| `period_start/end`, `received_at`, `note` | `period.start_date/end_date`, `created_at`, `decision_note` |
| approve `{amount,note}` | Обязательно `{version,amount?,note?}` плюс сохранённый `Idempotency-Key` |
| reject `{rejectionReason}` | `{version,rejection_reason}` плюс сохранённый `Idempotency-Key` |
| pay без тела | `{version,amount?}` плюс сохранённый `Idempotency-Key` |
| Действие сразу возвращает Invoice | Возвращает Operation; затем перечитать карточку по invoice_id |
| Ошибка в `body.detail` | `{error:{code,message,details?}}`; `ApiError` сохраняет поля |
| `status=verified` | `fully_verified` или `needs_review`; есть и другие состояния, см. ниже |
| Один `payment` | Массив `payments` с собственными статусами, reserved/paid суммами |
| `line.verdict`, плоский `line.evidence` | `line.verification`, `line.evidence_panel`; исходный снимок в `invoice.verification.evidence` |
| `{ts,type}` в событиях | `{id,created_at,kind,actor,data}`; исходные события не переименовывать в завершённую оплату |
| `GET /api/public/summary?month=...` | Поддержан; поля и семантика месячных сумм описаны в frontend-contract.md; история версий — `/api/public/invoices` |
| financing/accept, demo/reset | Поддержаны в изолированном demo; проверять financing.can_accept и health.auth.demo_sign_in; в production demo routes отсутствуют |

У карточки есть version, суммы, статусы, lines, payments, events, analysis и
verification. Список содержит компактные line_counts/line_verdicts для glyph row.
Для подробных evidence-панелей загружать карточку; пока данных нет — отображать
ожидание, а не нули/подтверждение. До решения подрядчику эти результаты скрыты.

## Решения, прогресс и частичная оплата

1. Читать список и карточку с интервалом 2–5 секунд. `usePolling` из frontend
   можно сохранить; останавливать запросы при смене экрана/AbortSignal.
2. Анализ обычно ставится автоматически. Ручной `/analyze` возвращает 202 с ID;
   опрашивать `/api/analyses/{id}` до completed/failed/superseded. Обычный GET
   не запускает модель повторно. `force=true` — только явное действие пользователя.
3. После mapping/анализа перечитать карточку: версия и ID строк могли измениться.
   Для отображения результата сверять analysis.version с invoice.version, а
   run_id с latest_run_id. Исторический отчёт не разрешает текущее одобрение.
4. Создать ключ действия **до** отправки, сохранить вместе с телом и version.
   Повтор той же попытки использует их же. При 409 stale_version перечитать
   карточку и предложить подтвердить новое решение. Нельзя повторять старое
   решение автоматически с новой версией/ключом.
5. Approve и Pay — отдельные кнопки. При отличии approved_amount от
   verified_amount обязательна note. При source_conflict, незавершённой
   операции/сверке или отсутствии проверки показать причину блокировки.
6. Успешный HTTP и `Operation.status=succeeded` не означают оплату. Для BoC
   это может быть только initiate и ожидание согласия. Читать карточку и
   Payment.status; unknown требует ручной сверки, без нового Pay.
7. Показывать billed, verified, approved, paid, reserved и остаток раздельно.
   Пример: €850 / €680 / €680 / €680 → `partially_paid`, outstanding €170,
   approved_remaining €0, approved_settled true. Не превращать это в «оплачено €850».

`components/badges.tsx` и `DecisionPanel.tsx` должны обработать
`received`, `awaiting_verification`, `fully_verified`, `needs_review`,
`approved`, `partially_paid`, `paid`, `rejected`, `voided`, `source_changed`.
Незнакомый статус нельзя направлять в ветку Rejected по умолчанию.

Для LinesTable/MiniTimeline сопоставлять `line.verification.evidence_ids` с
доказательствами именно текущего run по ID/line_id. Снимок содержит data.latest,
data.history, data.freshness, data.history_complete и data.window (Asia/Nicosia,
мс UTC); пример целиком есть в fixtures. `no_data` отличается от
`not_confirmed`; не восстанавливать вердикт из последнего False без свежести.

Public использует только публичный endpoint без ключа. Он публикует завершённые
платежи и исторические версии; pending/unknown отсутствуют. У него нет приватного
JSON документа, строк, TIN/IBAN, evidence или резюме модели. Месячные суммы возвращаются `/api/public/summary`; брать их с сервера.
Произвольные jobs/jobs_confirmed из mock не выдумывать в HTTP-режиме. Один invoice.id может иметь несколько публикаций.

## BoC после слияния

Банковские API уже реализованы и типизированы; [подробный flow](boc-sandbox.md).
Для общего первого прохода UI используйте synthetic demo. На этой машине
отдельный API 8001 читает BoC sandbox с активной подпиской команды; это другой
профиль/БД, без сквозной оплаты с настоящим Jinius. Он не является demo/reset API.

Для BoC submit сначала читать payment-context, затем /pay. `bank_stage` и
payments.provider_payment_id относятся к банку; `external_id` не меняет смысл.
SCA проходит отдельно через /api/boc/authorize и одноразовый callback/complete.
Состояния Jinius и прямого BoC показываются отдельно; после BoC нельзя вызывать
Jinius pay ради синхронизации. Модель factoring и полный synthetic flow реализованы; настоящее банковское
исполнение аванса, remittance delivery и проверка полного банковского цикла остаются отдельными задачами.

## Предварительное разрешение конфликтов

Пробное `git merge-tree` для указанных веток выявило 4 add/add конфликта.
UI-файлы frontend и новые backend-модули между собой не конфликтуют.

| Файл | Подготовленное решение |
| --- | --- |
| `.gitignore` | Оставить backend-версию: она включает правила frontend-ветки, env/DB, node_modules и служебные сборки kit |
| `backend/integrations/smart_nicosia/client.py` | Backend-версия сохраняет ту же логику и добавляет проверенный truststore TLS context; в frontend-ветке только более ранняя версия/форматирование |
| `scripts/smart_nicosia_smoke.py` | Backend-версия; различия форматирования и эквивалентное UTC |
| `tests/test_smart_nicosia_client.py` | Backend-версия; различия форматирования |

Слияние в этой задаче **не выполнялось**. Для следующего этапа удобнее отдельный
worktree от frontend, чтобы не переключать ветку под работающими API/worker.
После получения актуальных refs и проверки новых изменений:

```sh
git worktree add -b codex/frontend-backend-integration ../apodexy-integration origin/feature/arseny
cd ../apodexy-integration
git merge --no-commit --no-ff origin/codex/backend-agent
# Только для четырёх перечисленных конфликтов на проверенных версиях:
git restore --source=origin/codex/backend-agent -- .gitignore backend/integrations/smart_nicosia/client.py scripts/smart_nicosia_smoke.py tests/test_smart_nicosia_client.py
git add .gitignore backend/integrations/smart_nicosia/client.py scripts/smart_nicosia_smoke.py tests/test_smart_nicosia_client.py
```

После этого адаптировать frontend, выполнить его lint/build и проверить
officer/contractor/public экраны через HTTP. Не использовать общие `--ours`
или `--theirs` для всего merge. Новый commit frontend после d0e1cc1 требует
повторной проверки конфликтов.

## Проверки перед общим merge

```sh
make check
make frontend-check
```

Проверяются Python lint/tests, соответствие OpenAPI приложению, synthetic
API smoke, актуальность TS-генерации, компиляция примеров и тесты клиента.
GitHub Actions запускает те же проверки. Секреты и реальные банковские ответы
в kit не входят; `.env.agent`, `.env.boc`, `data/` остаются локальными.
Когда после merge появится `frontend/package-lock.json`, CI также установит
frontend-зависимости и выполнит его lint/build. На backend-ветке эти два шага пропускаются.
