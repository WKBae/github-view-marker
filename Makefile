EXTENSION_NAME := github-view-marker
DIST_DIR := dist
ZIP_FILE := $(DIST_DIR)/$(EXTENSION_NAME).zip
SOURCES := manifest.json content.js styles.css README.md AGENTS.md LICENSE.md

.PHONY: all zip clean check

all: zip

check:
	node --check content.js
	node -e "JSON.parse(require('fs').readFileSync('manifest.json', 'utf8'))"

zip: check
	mkdir -p $(DIST_DIR)
	rm -f $(ZIP_FILE)
	zip -r $(ZIP_FILE) $(SOURCES)

clean:
	rm -rf $(DIST_DIR)
