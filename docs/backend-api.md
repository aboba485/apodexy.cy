# Контракт backend для frontend и агента

Версия 0.3.0. Источники процесса: `app-workflow.md`, `JINIUS_HANDOFF.md`.
Согласованный frontend-контракт: [AGENTS.md](../AGENTS.md),
[сессии, язык, сводки, evidence panels и аванс](frontend-contract.md).
Машинный контракт генерируется из работающего FastAPI в `docs/openapi.json`.
Пути здесь — API Apodeixi, а не прямые адреса Jinius.

Для frontend из `feature/arseny`: [план слияния и адаптация экранов](frontend-integration.md),
[TypeScript-клиент](../integration/frontend/README.md), synthetic fixtures и demo-профиль
на порту 8002. Схемы и клиент проверяются в CI на актуальность.

## Основные соглашения

- Frontend использует bearer-сессии (`/api/auth/sign-in`, `/api/auth/session`, `/api/auth/sign-out`).
  `X-API-Key` поддерживается для legacy server/service запросов. API подрядчика
  `/api/me/invoices` и старые generic reads ограничены его организацией; до
  решения результаты проверки скрыты. Роль не задаётся клиентским contractor_id.
- Деньги в ответах — строки с двумя десятичными знаками, например `"680.00"`.
  Денежные поля запросов также строки; JSON numbers в approve/pay отвергаются.
  В базе хранятся целые центы; валюты не смешиваются.
- `id` — UUID Apodeixi; `external_id` — идентификатор Jinius. В URL нашего API
  передаётся `id`, если явно не указано обратное.
- `version` — версия строк/реквизитов счёта и mapping. Устаревшее действие
  получает HTTP 409 `stale_version`.
- Моменты времени — ISO 8601 UTC; период работ — ISO-даты. Окно телеметрии
  строится в `Asia/Nicosia`; timestamps датчиков — миллисекунды UTC.
  Для UI есть `line.evidence_panel` с ISO-временем и локальными night/date.
- `Accept-Language: en | el`, по умолчанию en. Ответы содержат Content-Language;
  собственные системные сообщения локализуются без нового LLM-запроса на GET.
- Новые данные датчиков сохраняются в отдельном `VerificationRun`; предыдущий
  снимок не перезаписывается. Один результат относится к одному run и версии.
- Все действия create/approve/reject/pay требуют `Idempotency-Key` (8–128
  символов). Frontend создаёт его один раз для действия и повторяет тот же ключ
  и тело при повторной отправке. Новый ключ означает новое действие.

## Маршруты

| Метод и путь | Роль | Назначение |
| --- | --- | --- |
| `GET /health` | public | База доступна, режим demo/live, наличие агента |
| `GET /api/integrations/status` | officer/service | Состояние последнего опроса |
| `POST /api/sync/jinius` | officer/service | Импорт и обновление счетов/платежей |
| `GET /api/invoices` | все закрытые роли | Список, фильтр `status`, `limit`, `offset` |
| `GET /api/invoices/{id}` | все закрытые роли | Строки, доказательства, решение, платежи, события |
| `GET /api/invoices/{id}/source` | officer/service | Последний исходный JSON и неизменяемые снимки источника |
| `POST /api/contractor/invoices` | contractor | Создание Jinius invoice из `{ "payload": … }` |
| `POST /api/invoices/{id}/refresh` | officer/service | Перечитать документ и платежи Jinius |
| `GET /api/invoices/{id}/payment-context` | officer | Свежий контекст остатка и блокировок для платёжной интеграции; не отправляет платёж |
| `GET /api/devices` | все закрытые роли | Каталог, `device_type`, `q`, `limit`, `offset` |
| `GET /api/devices/{device_id}/latest` | все закрытые роли | Последние показатели, их время и свежесть; необязательный `keys` |
| `GET /api/devices/{device_id}/history` | все закрытые роли | История: обязательный `keys` через запятую, `start_date`, `end_date` |
| `GET /api/devices/{device_id}/pickups` | все закрытые роли | События вывоза бака, уровни до/после, `start_date`, `end_date` |
| `PATCH /api/invoices/{id}/lines/{line_id}/device` | officer/service | `{version, device_id}`; обновить mapping |
| `POST /api/invoices/{id}/evidence` | officer/service | `{version}`; поставить сбор снимка в очередь, HTTP 202 |
| `POST /api/invoices/{id}/analyze` | officer/service | `{version, force?: false}`; собрать данные, проверить и получить объяснение OpenAI, HTTP 202 |
| `GET /api/analyses/{analysis_id}` | officer/service | Задание, отчёт, проценты, mapping и состояние LLM |
| `GET /api/verification-runs/{run_id}` | officer/service | Состояние и данные снимка |
| `GET /api/verification-runs?status=ready` | service | Готовые снимки для внешнего агента |
| `POST /api/verification-runs/{run_id}/result` | service | Записать результат проверки всех строк |
| `POST /api/invoices/{id}/approve` | officer | `{version, amount?, note?}` |
| `POST /api/invoices/{id}/reject` | officer | `{version, rejection_reason}` |
| `POST /api/invoices/{id}/pay` | officer | `{version, amount?}`; оплатить в пределах одобренного остатка |
| `GET /api/operations/{operation_id}` | соответствующая роль | Проверить результат внешнего действия |
| `POST /api/operations/{operation_id}/reconcile` | officer | Проверить неизвестный исход по данным Jinius |
| `POST /api/invoices/{id}/adopt-source-change` | officer | `{version, note}`; принять исправленный источник для новой проверки |
| `GET /api/public/invoices` | public | Исторические оплаченные версии с безопасным описанием работ |

Подрядчик видит только документы с TIN настроенного подрядчика. Опрос Jinius
ведётся токеном муниципалитета. Создание — токеном подрядчика. Одобрение,
отклонение и оплата — токеном муниципалитета. Срок токена берётся из `expires_in`;
кэш раздельный, обновление с запасом 30 секунд.

## Карточка счёта

`GET /api/invoices/{id}` возвращает:

- Идентификацию: `id`, `external_id`, `number`, `contractor`, `contract_number`.
- Суммы: `amount`, `verified_amount`, `approved_amount`, `paid_amount`,
  `outstanding_amount`, `approved_remaining`, `reserved_amount`, `currency`.
- Состояния: `status`, `source_status`, `verification_status`, `source_conflict`,
  `pricing_supported`, `approved_settled`, `version`.
- `period`, `summary`, `decision_note`, `latest_run_id`, `pending_operation_id`.
- `lines`: исходные цены/количества, выбранное устройство, verdict и причины.
- `verification`: снимок с сырыми показаниями, историей, временами и свежестью
  каждого выбранного показателя.
- `analysis`: последнее задание с `report`, причинами/процентами, предложениями
  mapping и состоянием OpenAI. Версия задания может быть исторической — сверяйте
  её с текущей `invoice.version` и `run_id` с `latest_run_id`.
- `payments`: собственный статус каждого платежа, сумма, provider ID/reference.
- `events`: действия, роль исполнителя, время, сумма/заметка и связанные ID.

`outstanding_amount` считается от полной суммы счёта, `approved_remaining` —
от одобренной суммы за вычетом завершённых и зарезервированных платежей.

Пример: billed €850, verified/approved €680, фактически paid €680:

```json
{
  "amount": "850.00",
  "verified_amount": "680.00",
  "approved_amount": "680.00",
  "paid_amount": "680.00",
  "outstanding_amount": "170.00",
  "approved_remaining": "0.00",
  "approved_settled": true,
  "status": "partially_paid"
}
```

Это оплата одобренной части. Исходный счёт не превращается в полностью
погашенный: €170 остаются видны. Jinius также может сохранять `Approved`
после частичной оплаты; `source_status` и внутренний `status` различаются.

## Состояния

| Объект | Состояния |
| --- | --- |
| Счёт | `received`, `awaiting_verification`, `fully_verified`, `needs_review`, `approved`, `partially_paid`, `paid`, `rejected`, `voided`, `source_changed` |
| Сбор/проверка | `queued`, `collecting`, `ready`, `completed`, `superseded`, `failed` |
| Внешняя операция | `sending`, `succeeded`, `failed`, `unknown` |
| Платёж | `sending`, `submitted`, `pending`, `completed`, `rejected`, `unknown` |

`Operation.succeeded` означает, что Jinius принял соответствующее действие.
Для BoC это также может означать принятое initiate с ожиданием SCA:
проверяйте `bank_stage` и отдельный статус Payment, а не только Operation.
Для оплаты всегда смотрите `Payment.status`: принятый pending-платёж ещё не
выполнен, сумма зарезервирована, публичной публикации нет.

`verified_amount=null` — результата проверки нет. `"0.00"` — результат есть,
подтверждённая сумма нулевая. `/evidence` сохраняет только данные. `/analyze`
также выполняет правила и завершает проверку; отсутствие или ошибка OpenAI
не мешает получить результат правил.

## Последовательность frontend

1. Опросить список/карточку. Worker импортирует новые счета и автоматически
   проверяет подходящие версии. Нужны API и worker с одним профилем/базой;
   `APODEIXI_AGENT_AUTO_ANALYZE=true` по умолчанию. При явном `false` или для
   повторной проверки используйте ручной `/analyze`.
2. При необходимости выбрать устройство из каталога и записать mapping.
   Сохранить версию и новые ID строк из ответа.
3. Для автоматического задания читать `invoice.analysis` до `completed`.
   Если требуется ручной анализ, запросить `/analyze` с `{version}`.
   Во время работы возвращается 202, при повторном чтении готового задания — 200.
   Повтор использует прежнее задание; `force=true` создаёт новое с новым снимком.
4. Прочитать карточку с `fully_verified` или `needs_review`, строками и `analysis.report`.
   Если агент применил mapping, использовать новую версию и новые ID строк.
5. Officer выбирает сумму и вызывает `/approve`. Если сумма отличается от
   `verified_amount`, обязательна непустая `note`.
6. Отдельное действие `/pay`. По умолчанию оплачивается весь доступный
   `approved_remaining`; допускается меньшая положительная сумма.
7. Читать operation и карточку. Worker/refresh обновляет pending-платежи.

## Публичные расходы и оплаченная версия

`GET /api/public/invoices` читает отдельную неизменяемую публикацию одобренной
версии и связанные с ней подтверждённые платежи. `pending`, `unknown` и
`rejected` не публикуются. Неодобренный избыточный платёж остаётся на сверке;
он не удаляет прежнюю публикацию и сам не добавляется к публичным расходам.
`source_conflict` блокирует дальнейшие действия, но не скрывает историю.

Помимо `number`, `contractor`, `contract_number`, `period`, `currency` и сумм:

| Поле | Значение |
| --- | --- |
| `id` | ID счёта Apodeixi |
| `publication_id` | Стабильный уникальный ID публичной записи; использовать как ключ строки UI |
| `version` | Оплаченная версия счёта, не обязательно текущая |
| `work_types` | Массив `lighting`, `waste_collection`, `other` по типам сенсоров сохранённой проверки |
| `work_description` | Фиксированные безопасные названия этих категорий; без текста документа или LLM |
| `paid_amount` | Сумма завершённых платежей, отнесённых именно к этой версии |
| `previously_paid_amount` | Оплата прошлых версий, учтённая при одобрении этой |
| `outstanding_amount` | max(0, billed − previously_paid − paid этой версии) |

Суммы billed/verified/approved и описание заморожены при одобрении; новые
завершённые частичные платежи той же версии увеличивают `paid_amount`.
Для первой версии пример €850/€680/€680 даёт paid €680, outstanding €170.
При оплате исправленной версии появляется отдельная строка; старую не заменяем.
`total` и пагинация относятся к опубликованным версиям. Одна и та же `id`
может встречаться несколько раз с разными `publication_id` и `version`.

Имена/номера ограничены по длине и очищены от разметки и известных шаблонов
секретов/реквизитов; при обнаружении таких данных используются нейтральные
значения. JSON источника, строки документа, IBAN/TIN, внутренние заметки,
evidence и резюме модели в публичный ответ не включаются.
Категория `other` означает, что тип работ по структурированным данным не установлен.

При старте автоматически добавляются таблицы истории и выполняется идемпотентное
дозаполнение существующей SQLite-базы из исторических approve receipts и runs.
Существующие счета, платежи, evidence и результаты не перезаписываются.

`GET /api/integrations/status` → `payments` отдельно показывает:
`invoice_payment_notifications=documented_provider_managed`,
`remittance_advice=unverified`, `remittance_delivery_tracking=unavailable`.
Успешный платёж не меняет последние два поля на «доставлено».
Подробности: [сверка шага 8](jinius-remittance-advice.md).

## Прямой BoC PSD2 sandbox

Полный контракт и порядок настройки: [BoC sandbox](boc-sandbox.md).
Все `/api/boc/*`, кроме callback с одноразовым state, доступны только officer.
`POST /api/boc/subscriptions/attach` с `subscription_id` и `Idempotency-Key`
подключает уже активную подписку команды после банковских GET-проверок:
ACTV, срок, согласованные счета. Нужен новый профиль с той же БД;
история существующих подключений и резервы платежей сохраняются.
Новые поля операции: `payment_executor`, `bank_stage`. У Payment дополнительно
`executor`, `provider_payment_id`, `bank_stage`, `jinius_sync_status`.
В карточке/списке `payment_reconciliation_required` сигнализирует об отдельных
неподтверждённых Jinius receipts на счёте с BoC-платежом.

`Payment.external_id` продолжает означать Jinius ID; BoC ID хранится отдельно.
Банковское `completed` не приравнивается к Jinius `source_status=Paid`.
Неизвестный Jinius receipt не импортируется вторым расходом. Сотрудник может
локально связать его через `POST /api/boc/payments/{operation_id}/link-jinius`
только после проверки суммы, валюты и точной банковской reference/endToEndId.

Внешнее действие обычно возвращает HTTP 200 с operation; `sending`/`unknown`
возвращаются с HTTP 202. HTTP 200 сам по себе не означает успешную оплату:
нужно проверить поля состояния. Получить текущую карточку можно по
`operation.invoice_id`.

## Контракт результата внешнего агента

```json
{
  "version": 1,
  "summary": "Краткое объяснение проверки для сотрудника",
  "lines": [
    {
      "line_id": "UUID текущей строки",
      "verdict": "confirmed",
      "reason": "Объяснение с опорой на снимок",
      "evidence_ids": ["UUID доказательства для этой строки"]
    }
  ]
}
```

Нужны все строки ровно по одному разу. Допустимы `confirmed`, `not_confirmed`,
`no_data`. Агент не передаёт сумму или цену: backend суммирует исходные суммы
подтверждённых строк. Чужие evidence IDs, устаревшие версии, неполная история
для подтверждения и отсутствие данных отклоняются. Устаревшие показания
светильника поддерживают только `no_data`; свежесть другого показателя это
ограничение не отменяет. Для ремонта светильников требуется quantity=1 на
устройство. Одинаковый результат можно отправить повторно; заменить уже
записанный другим результатом нельзя — требуется новый снимок.

Backend дополнительно пересчитывает verdict по своим правилам и отклоняет
несовпадение с кодом `rule_mismatch`. Внешний агент не может подтвердить
выключенную лампу даже при корректных ID доказательств. Описание алгоритма,
отчёта и входов OpenAI: [`verification-agent.md`](verification-agent.md).

## Неизвестный исход и исправления

При таймауте/5xx во время записи Jinius операция становится `unknown`.
Повтор с тем же ключом возвращает существующую операцию; новый платёж по
этому счёту заблокирован. Автоматической повторной отправки нет.

- Для платежа найдите provider ID в Jinius и передайте
  `{ "external_payment_id": "…" }` в reconcile. Backend проверит, что платёж
  относится к этому счёту и имеет нужную сумму.
- Для создания передайте `{ "external_invoice_id": "…" }`. Сверяется исходное
  содержание, включая продавца и покупателя.
- Для approve/reject достаточно `{}`: состояние перечитывается из Jinius.

Успешный HTTP-ответ без распознаваемой квитанции тоже оставляет `unknown`.
Это требует сверки схемы ответа со Swagger, а не повторной оплаты.

Изменение данных до решения увеличивает `version` и обнуляет результат
проверки. Изменение после решения устанавливает `source_conflict` и блокирует
оплату. После reconciliation сотрудник может принять новый источник через
`adopt-source-change`: сохраняется история, отменяется прежнее внутреннее
одобрение, нужна новая проверка и новое решение. Уже выполненные платежи
сохраняются, повторное одобрение не может быть меньше выплаченного.

## Ошибки

```json
{"error":{"code":"stale_version","message":"Invoice changed; reload before continuing"}}
```

HTTP 401 — нет ключа/ключ неверен; 403 — действие недоступно роли;
404 — объект отсутствует или не принадлежит подрядчику;
409 — конфликт версии/состояния/ключа; 422 — неверные данные;
502 — ошибка внешнего чтения или неподдерживаемая схема.
Ошибки валидации не отражают введённые значения секретов.
