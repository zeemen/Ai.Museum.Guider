PYTHON ?= .venv/bin/python

.PHONY: regression regression-integrations
regression:
	$(PYTHON) scripts/run_full_regression.py

regression-integrations:
	$(PYTHON) scripts/run_full_regression.py --require-integrations
