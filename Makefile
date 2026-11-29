SHELL := /bin/bash
CONFIG ?= campaign.json

.PHONY: up smoke experiment analyze verify compare down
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
