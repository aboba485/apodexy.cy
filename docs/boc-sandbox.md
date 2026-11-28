# BoC PSD2 sandbox: подключение и платёжный flow

Реализация от 28 ноября 2026 года следует присланным
`BoC-Sandbox-PSD2.postman_collection.json` и `BoC-Sandbox.postman_environment.json`.
Дополнительные источники: [BoC — sandbox examples](https://developer.bankofcyprus.com/docs/how-to-test-our-apis)
и [BoC — API access](https://developer.bankofcyprus.com/docs/how-to-access-and-call-our-apis).

Это **PSD2 Accounts/PIS**, с отдельным OAuth-согласием на каждый платёж.
B2B mass payments из исходной схемы, авансы, FinancingOffer, standing orders,
XML bulk uploads и production-подпись не реализованы. В production нужен
отдельный onboarding и собственная подпись; sandbox helper для этого не подходит.
Клиент разрешает только официальный sandbox host, не production URL.

## Разделение Jinius и BoC

Есть один исполнитель на операцию:

- `jinius`: текущий native-маршрут через Jinius → его 1bank подключение.
- `boc`: прямой PSD2 sandbox через наше BoC-приложение и его собственное согласие.

Секреты, токены, подписки и согласия этих приложений разные. Подключение
Jinius к 1bank не активирует нашу подписку BoC и наоборот.
`POST Jinius /invoices/{id}/payments` инициирует перевод, поэтому после
прямого BoC-платежа не вызывается ни для «отметки», ни как fallback.
[Полная граница интеграции](jinius-boc-integration.md).

## Конфигурация и запуск

По умолчанию `APODEIXI_BOC_MODE=disabled`, исполнитель — `jinius`.
Для BoC укажите в приватном профиле:

```dotenv
APODEIXI_BOC_MODE=sandbox
APODEIXI_PAYMENT_EXECUTOR=boc
APODEIXI_BOC_CLIENT_ID=<ID именно BoC-приложения>
APODEIXI_BOC_CLIENT_SECRET=<secret именно BoC-приложения>
APODEIXI_BOC_REDIRECT_URI=https://localhost/
```

На рабочем компьютере подготовлен игнорируемый `.env.boc` с правами 0600.
Он использует отдельную `data/boc-sandbox.db` (0600), **demo Jinius и demo
сенсоры**, выключенный LLM и настоящий BoC sandbox. Это независимая тестовая
среда; рабочая `.env.agent` и ранее неизвестный платёж APOD-TEST-001 не меняются.
Ключи backend-ролей сохранены из приватного профиля; BoC secret не вводится в Swagger.

```sh
.venv/bin/python -m uvicorn backend.main:create_app --factory --env-file .env.boc --host 127.0.0.1 --port 8001 --no-access-log
```

Во втором терминале, с тем же профилем/базой:

```sh
.venv/bin/python -m backend.worker --env-file .env.boc
```

Worker импортирует/анализирует счета и **только читает** незавершённые BoC-платежи.
Ни initiate, ни execute автоматически не вызываются. Callback дополнительно
редактирует query string перед access logging; банковские ответы имеют `no-store`
и `no-referrer`. Не сохраняйте redirect URL с одноразовым кодом в логи/репозиторий.

Для будущего подключения настоящего Jinius используйте его существующую
каноническую базу с историей операций, а не пустую копию для обхода блокировок.
Неизвестные native Jinius-платежи сначала сверяются в их исходном маршруте.
Sandbox-перевод является тестовым результатом, не подтверждением движения реальных денег.

## 1. Согласие на счета

Закрытые банковские маршруты доступны только **officer**, с обычным `X-API-Key`.

### Уже есть активная подписка команды

В Postman Accounts-запросы наследуют `tppAccessToken`, полученный через
Client ID/Secret. Дополнительно им нужен `subscriptionId` действующего
согласия. Если команда уже активировала подписку, повторять consent и
создавать новую подписку для чтения не требуется.

Для подключения известной подписки вашей команды используйте:

```text
POST /api/boc/subscriptions/attach
Idempotency-Key: attach-existing-boc-001
X-API-Key: <officer key>

{"subscription_id":"<активная подписка вашей команды>"}
```

Backend получает свежие subscription и accounts через TPP token данного
приложения, требует `ACTV`, непустой согласованный список счетов, действующий
срок и соответствие прочитанных счетов согласию. Затем сохраняет подключение
и отдельную audit-операцию. Attach не создаёт и не активирует подписку в банке,
не выдаёт новых прав и не создаёт фиктивный OAuth callback. TPP token получается
обычным `client_credentials`, как в Postman. Одинаковый ключ возвращает
прежний результат; ключ нельзя использовать для другого subscription ID.

Профиль должен быть новым: если в текущем есть прежняя попытка, сохраните
её и выберите другое `APODEIXI_BOC_CONNECTION_PROFILE` с той же БД. Одна подписка
не прикрепляется к нескольким профилям; незавершённые BoC-платежи другого
подключения блокируют attach. История прежних попыток не заменяется.

Проверка 28 ноября 2026 года с присланными реквизитами приложения обнаружила
принадлежащую команде активную подписку со сроком 26 февраля 2027 года:
6 EUR-счетов, details, balance и statement ответили HTTP 200. Две незавершённые
подписки (`PENDING`/`INPROGRESS`) на accounts отвечали HTTP 400. Поэтому
Client ID/Secret работают; `badstate` относился к отдельной новой OAuth-попытке.
Сырые ответы сохранены только в игнорируемом приватном `data/`, без токенов.

### Новое согласие

1. `POST /api/boc/subscriptions`, `Idempotency-Key` один на действие, тело:
   `{"payment_limit":100,"payment_amount":"10000.00"}`. Эти параметры запрашивают
   банковские разрешения; фактические ограничения возвращает банк. Повтор того
   же ключа не создаёт подписку повторно. После определённого отказа без ID
   можно исправить подключение и явно повторить с новым ключом; после таймаута — нельзя угадывать исход.
2. `POST /api/boc/authorize` с `{"purpose":"subscription"}` возвращает
   `consent_id`, `authorization_url`, `expires_at`. Открыть URL и пройти sandbox
   consent с нужными счетами. Каждый новый URL отменяет предыдущую ещё не использованную попытку.
3. Для зарегистрированного **`https://localhost/`** браузер может показать
   ошибку подключения после возврата. Скопировать полный адрес со `state` и
   `code` из адресной строки в `POST /api/boc/consents/complete`:
   `{"redirect_url":"https://localhost/?code=...&state=..."}`.
   URL передаётся как `SecretStr`, а код и user token не сохраняются в БД.
4. Backend проверяет одноразовый state, ресурс, срок 10 минут и зарегистрированный
   redirect. Обменивает code на UserOAuth2Security, читает subscription через
   TPP token, отправляет PATCH с **реально возвращёнными банком** правами,
   selectedAccounts и expiration. Только `ACTV` с выбранными счетами считается активным.
5. `GET /api/boc/connection` → `active`, затем `GET /api/boc/accounts`.
   Если ответ активации потерялся, `GET /api/boc/connection?refresh=true`
   сверяет состояние банковским GET, не повторяя PATCH или code exchange.

При регистрации другого callback URL можно использовать встроенный
`GET /api/boc/oauth/callback`; его внешний HTTPS URL должен точно совпадать
с регистрацией в BoC. Публичный callback не требует backend key, но требует
правильный одноразовый state. Ручной complete требует officer.

Если банк вернул `error=badstate`, code нет или selectedAccounts пусты, backend
не подставляет тестовые счета и не придумывает согласие. Не используются
fallback шести счетов и заранее подписанный €30 payload из примеров Postman.

### Восстановление после `error=badstate`

`state` может вернуться правильно, а банк при этом не выдать `code` из-за
ошибки своей OAuth-сессии. Совпавший state проверяет связь callback с нашей
попыткой; он не заменяет банковский код. Выбранные счета и `INPROGRESS`
также не означают завершённое согласие `ACTV`.

После такого callback API возвращает `boc_oauth_badstate`. Состояние подключения
показывает отдельно `bank_status`, `oauth_error` и `profile`; банковский refresh
сохраняет диагностику. Для этой незавершённой подписки повторный authorize
блокируется с `boc_subscription_restart_required`.

Если кода действительно нет, новая попытка использует **новую банковскую
подписку** при прежнем приложении и зарегистрированном redirect URI:

1. Остановить API и worker этого BoC-профиля. Сохранить прежний профиль и БД.
2. Добавить в приватный env `APODEIXI_BOC_CONNECTION_PROFILE=consent-retry-1`
   и запустить API с **той же базой**. По умолчанию переменная пуста, что
   сохраняет прежний идентификатор подключения. Старые подписки и попытки
   остаются в базе; удалять историю не требуется.
3. Создать subscription с новым `Idempotency-Key`, затем получить один
   новый authorize URL. При незавершённых BoC-платежах другой подписки создание
   блокируется: нужно вернуть исходный профиль и сначала сверить эти платежи.
4. Пройти вход, выбор счетов и OTP в одной браузерной сессии, без Reload,
   Back и второго authorize. Сразу передать полный callback в complete.

Если `code` уже получен, новую подписку не создают: обменивают код и завершают
PATCH в исходном профиле. Повторный `badstate` в чистой попытке требует проверки
банковских логов по subscription ID и времени UTC. Изменение браузера —
диагностическая проверка, а не подтверждённое исправление банковской ошибки.

## 2. Чтение банковских данных

| Метод и путь | Ответ |
| --- | --- |
| `GET /api/boc/connection` | Локальное состояние подключения, subscription ID, выбранные счета |
| `GET /api/boc/connection?refresh=true` | Сверка состояния через банк |
| `GET /api/boc/accounts` | `{items, provider: "boc_sandbox"}` |
| `GET /api/boc/accounts/{account_id}` | Bank account details |
| `GET /api/boc/accounts/{account_id}/balance` | Остатки в формате банка |
| `GET /api/boc/accounts/{account_id}/statement?start_date=2026-11-01&end_date=2026-11-28&max_count=100` | Выписка; ISO даты конвертируются в `DD/MM/YYYY`, период ≤93 дней |

Можно читать только accountId из согласия. Contractor/service эти API недоступны.
Ответы содержат банковские данные для сотрудника, поэтому не используются в публичной странице.

## 3. Явное сопоставление плательщика и получателя

Перед оплатой настройте в профиле и перезапустите API/worker:

```dotenv
APODEIXI_BOC_DEBTOR_ACCOUNT_ID=<согласованный EUR accountId плательщика>
APODEIXI_BOC_CREDITOR_ACCOUNT_ID=<банковский accountId получателя>
APODEIXI_BOC_CREDITOR_BANK_ID=<bankId/BIC получателя по банковскому контракту>
APODEIXI_BOC_BENEFICIARY_TIN=<TIN настроенного подрядчика из Jinius>
```

Используется явное соответствие «контрагент Jinius → банковский получатель».
Шаблонный CITIUS33/4819... не выбирается автоматически. AccountId не следует
без проверки заменять IBAN: это разные поля банковского API.
Имя, TIN, текст документа и предположение LLM сами по себе не доказывают
принадлежность счёта получателю. В sandbox связь тестовая и задаётся сотрудником.

## 4. Платёж

1. Jinius invoice импортируется и проверяется; **officer** одобряет его текущую
   версию. LLM/service не могут одобрять и платить.
2. `POST /api/invoices/{id}/pay` с `{version, amount?}` и `Idempotency-Key`
   проверяет одобрение, остаток, стороны, source_conflict и незавершённые операции.
   BoC дополнительно проверяет ACTV, согласованный EUR debtor account, права и mapping.
3. В одной транзакции сохраняются Operation, резерв Payment и BocPayment с
   неизменяемой инструкцией и уникальным endToEndId. Суммы — целые центы/Decimal.
4. Sandbox helper подписывает **эту** инструкцию; payload сравнивается с исходным.
   Затем ровно один initiate сохраняет bank payment ID. Пока это `pending`,
   сумма зарезервирована и в публичных расходах отсутствует.
5. `POST /api/boc/authorize` с `{"purpose":"payment","operation_id":"..."}`
   → пользователь подтверждает конкретный платёж в банке → complete redirect.
6. Backend атомарно отмечает единственную попытку execute до сетевого вызова.
   После execute читает полный payment и сверяет ID, сумму, валюту, debtor,
   creditor и correlation. Только код **`CPLT`** даёт `completed` и публикацию.
   Неподтверждённые коды сохраняют резерв; неизвестные terminal codes не угадываются.
7. €680 из €850 остаются частичной оплатой с остатком €170. Публичная запись
   использует историческую одобренную версию; банковские реквизиты не публикуются.

При таймауте/5xx после отправки результат `unknown`, резерв/lock сохраняются.
Повтор `/pay` с тем же ключом возвращает прежнюю операцию. Новый ключ не обходит lock.
`POST /api/operations/{id}/reconcile` читает оригинальный BoC payment. Если
initiate ID потерян, сотрудник может передать найденный `external_payment_id`;
обязателен точный endToEndId исходной инструкции. Execute не повторяется.
Смена текущего executor не меняет владельца старой операции.

## 5. Отражение в Jinius и отсутствие двойного учёта

Прямой BoC `completed` означает банковское исполнение в sandbox. Он не меняет
`invoice.source_status` Jinius автоматически. `jinius_sync_status=not_supported`
честно показывает отсутствие подтверждённого record-only API Jinius.

Если тот же перевод позже зарегистрирован в Jinius как offline payment,
сотрудник читает кандидатов через
`GET /api/boc/invoices/{id}/unmatched-jinius-payments` и связывает receipt:

```text
POST /api/boc/payments/{operation_id}/link-jinius
{"external_payment_id":"Jinius receipt ID"}
```

Это **локальная корреляция**, не новая отправка и не запись в Jinius. Backend
сам перечитывает invoice из Jinius, требует точное совпадение суммы/валюты
и bank reference либо endToEndId. До подтверждения неизвестные Jinius receipts
изолируются в отдельной таблице, а не прибавляются к `paid_amount` второй раз.
`payment_reconciliation_required=true` блокирует новые решения/платежи до сверки.
Jinius receipt не может завершить pending BoC-перевод; для этого нужен банк.

Bulk-remittance не вызывается ради письма. Доставка обычного remittance advice
по-прежнему `unverified`: [сверка шага 8](jinius-remittance-advice.md).

## Хранение и проверки

Новые таблицы добавляются через существующий create_schema без удаления
истории: boc_connections, boc_consents, boc_payments, jinius_payment_observations.
BoC ID хранится отдельно от Payment.external_id (Jinius ID); linkage один к одному.
OAuth state хранится как SHA-256, access tokens — только в памяти/стеке вызова.
Потерянный ответ обмена кода не вызывает автоматический повтор одноразового grant.

Автотесты используют MockTransport и FakeBank: consent, ACTV, подпись, точность
денег, SCA, дубли callbacks, конкурирующие Pay, restart, timeout, потерянный ID,
неверные реквизиты/валюта, корреляция Jinius и защита публичного API.
