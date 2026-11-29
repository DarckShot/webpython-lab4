SHELL := /bin/bash
CONFIG ?= campaign.json
.DEFAULT_GOAL := up

.PHONY: lint format format-check check test up smoke experiment analyze verify compare down
lint:
	npm run lint
format:
	npm run format
format-check:
	npm run format:check
check:
	npm run check
test:
	node --test experiment/*.test.mjs
up:
	bash experiment/launch.sh up
smoke:
	bash experiment/launch.sh smoke
experiment:
	bash experiment/launch.sh experiment "$(CONFIG)"
analyze:
	bash experiment/launch.sh analyze $(RUN)
verify:
	bash experiment/launch.sh verify $(RUN)
compare:
	bash experiment/launch.sh compare "$(FIRST)" "$(SECOND)"
down:
	docker compose down
