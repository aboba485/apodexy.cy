# Шаг 8: уведомление об оплате и remittance advice

Сверка 28 ноября 2026 года. Реальные внешние записи/платежи для этой проверки
не выполнялись. Исследованы публичные документы и локальный JINIUS_HANDOFF.md.

## Что подтверждено публичными документами

- Для обычной оплаты счёта Jinius описывает автоматические email- и in-app
  уведомления поставщику при подаче платежа. Для offline payments также
  описано подтверждение получения самим поставщиком. Это пользовательское
  поведение платформы, а не опубликованный wire contract нашего API-клиента.
  Источник: [Jinius — Pending invoice payment](https://help.jinius.com.cy/hc/en-us/articles/35183411482641-How-can-I-accept-a-pending-payment-submitted-by-my-partner-on-an-invoice).
- Remittance Management отдельно описан как bulk-сервис с автоматическим
  remittance advice. [Jinius — Services](https://business.jinius.com.cy/services/).
- Этот сервис принимает структурированный файл и передаёт новые платёжные
  инструкции банку. Его нельзя вызывать вслед за обычным платежом только
  ради письма: это могло бы инициировать ещё один платёж.
  [Jinius — Required remittance file](https://help.jinius.com.cy/hc/en-us/articles/5280799441553-What-is-the-required-file-for-Remittance-Management-and-how-do-I-get-it).

Обычное уведомление, remittance advice с разбивкой по счетам и подтверждение
доставки этого advice — три разных факта. Первый описан в публичной справке;
остальные не доказаны для нашего одиночного invoice payment API.

## Что доступно в коде и чего недостаёт

Наш клиент вызывает известный `POST /v3/invoices/{id}/payments` и сверяет
платёж через исходный invoice/payment ID, сумму, валюту и статус. В доступном
локальном handoff нет подтверждённого поля receipt/advice ID, delivery status,
маршрута чтения advice или отдельного вызова отправки для обычного платежа.
Упомянутый в нём `POST /v3/remittances` относится к необязательному bulk-сервису.
Актуальный Swagger/Postman этой интеграции в репозитории отсутствует.

Нужен контракт Jinius, подтверждающий:

1. Генерирует ли именно одиночный invoice payment remittance advice, при каком
   состоянии платежа и кому он адресуется в integration и production.
2. Если нужен дополнительный вызов — его точный path/version, роли/scopes,
   JSON-схему и гарантию, что он **не инициирует ещё один перевод**.
3. Как коррелировать advice с invoice ID и payment ID: advice ID, URI отчёта,
   время генерации, submission/delivery/failure статусы и источник этих полей.
4. Есть ли API/polling/webhook для подтверждения доставки, и как проверяется
   подлинность события; правила идемпотентности и безопасного повтора.

До получения этого контракта дополнительный вызов не реализован. Новые
маршруты не придуманы. Локальные `payment_observed`/`payment_updated` не
переименованы в «advice отправлен» и не подтверждают доставку письма.

## Как это отражается в API

`GET /api/integrations/status` → `payments`:

```json
{
  "invoice_payment_notifications": "documented_provider_managed",
  "remittance_advice": "unverified",
  "remittance_delivery_tracking": "unavailable"
}
```

Это описание возможностей и уровня подтверждения, не статус конкретного письма.
Даже после `Payment.status=completed` advice остаётся `unverified`.
Публичная публикация опирается на подтверждённую оплату; ожидание advice
не скрывает финансовый факт. Шаг 8 схемы остаётся **неподтверждённым**.

Это отдельная неопределённость Jinius. Добавленный PSD2 sandbox клиент BoC
её не устраняет. Авансы, FinancingOffer и маршрутизация после финансирования
по-прежнему не реализованы.
