PYTHON ?= .venv/bin/python
NPM ?= npm
ENV_FILE ?= integration/frontend/demo.env.example
PORT ?= 8002

.PHONY: demo-api demo-worker demo-seed check export-api frontend-check frontend-fixtures

demo-api:
	$(PYTHON) -m uvicorn backend.main:create_app --factory --env-file "$(ENV_FILE)" --host 127.0.0.1 --port $(PORT) --no-access-log

demo-worker:
	$(PYTHON) -m backend.worker --env-file "$(ENV_FILE)"

demo-seed:
	$(PYTHON) -m backend.seed --env-file "$(ENV_FILE)"

check:
	$(PYTHON) -m ruff check backend tests scripts
	$(PYTHON) -m pytest -q
	$(PYTHON) scripts/export_openapi.py --check
	$(PYTHON) scripts/frontend_smoke.py

export-api:
	$(PYTHON) scripts/export_openapi.py
	$(NPM) --prefix integration/frontend run generate

frontend-check:
	$(NPM) --prefix integration/frontend ci --ignore-scripts --no-audit --no-fund
	$(NPM) --prefix integration/frontend run check:generated
	$(NPM) --prefix integration/frontend run typecheck
	$(NPM) --prefix integration/frontend test

frontend-fixtures:
	$(PYTHON) scripts/frontend_smoke.py --output integration/frontend/fixtures.json
