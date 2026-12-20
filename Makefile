.PHONY: help install clean lint format build test deploy package

help:
	@echo "  make install    - Install dependencies from the lockfile"
	@echo "  make clean      - Remove generated dist directories and the store package"
	@echo "  make lint       - Run linter"
	@echo "  make format     - Format code and metadata"
	@echo "  make test       - Run tests"
	@echo "  make build      - Build plugin and Windows helper"
	@echo "  make deploy     - Build and deploy the current version to local Wox"
	@echo "  make package    - Build wox.plugin.screenshotocr.wox (Managed: separate package in tmp/)"

install:
	pnpm install --frozen-lockfile

clean:
	node -e "for (const dir of ['dist', 'tmp/managed-dist', 'wox.plugin.screenshotocr.wox']) require('node:fs').rmSync(dir, { recursive: true, force: true })"

lint format test build package:
	pnpm run $@

deploy: build
	pnpm run deploy
