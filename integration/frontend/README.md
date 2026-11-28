# Frontend integration kit

Подготовлен для Next.js frontend из `feature/arseny`.
[Контракт 0.3.0 по ревью фронтендера](../../docs/frontend-contract.md),
[соглашения AGENTS.md](../../AGENTS.md).
[Инструкция по слиянию и адаптации экранов](../../docs/frontend-integration.md).

- `schema.d.ts` генерируется из `docs/openapi.json`; вручную не редактировать.
- `client.ts` — типизированный HTTP-клиент, ошибки backend, ключи идемпотентности.
- `examples.ts` — factory bearer-сессии, методы списка, карточки, сводок, решений, аванса и polling.
- `fixtures.json` — настоящие ответы API с исключительно синтетическими данными.
- `demo.env.example` — отдельный профиль backend, БД `data/frontend-demo.db`.

Node 20.19+ и npm; проверено также на Node 24. Из корня репозитория:

```sh
npm --prefix integration/frontend ci --ignore-scripts
npm --prefix integration/frontend run typecheck
npm --prefix integration/frontend test
```

Обновление после изменения Python API:

```sh
.venv/bin/python scripts/export_openapi.py
npm --prefix integration/frontend run generate
.venv/bin/python scripts/frontend_smoke.py --output integration/frontend/fixtures.json
```

Для CI используется `make check` и `make frontend-check`: проверяется,
что OpenAPI и TypeScript не отстали от backend. Примеры UUID из fixtures
не относятся к вашей запущенной базе; используйте ID из HTTP-ответов.
