APP := $(HOME)/Applications/拾光.app
RES := $(APP)/Contents/Resources
PYTHON ?= python3.14
ASSETS := web/cat.png web/blink.png web/face.png
WEB := web/index.html web/style.css web/app.js web/icons.svg web/lucide-LICENSE.txt web/hills.png $(ASSETS)

.PHONY: build check run
build: check
	mkdir -p "$(APP)/Contents/MacOS" "$(RES)/web"
	swiftc -target "$(shell uname -m)-apple-macosx13.0" -O ChatShelf.swift -o "$(APP)/Contents/MacOS/ChatShelf"
	cp Info.plist "$(APP)/Contents/"
	cp server.py library.py AppIcon.icns $(ASSETS) "$(RES)/"
	cp $(WEB) "$(RES)/web/"
	"$(PYTHON)" -E -s -c 'import sys; print(sys.executable)' > "$(RES)/python-path"
	codesign --force --sign - "$(APP)"
	codesign --verify --strict "$(APP)"

check:
	@xcrun --find swiftc >/dev/null || { echo "请先运行 xcode-select --install 安装开发工具"; exit 1; }
	@"$(PYTHON)" -E -s -c 'import sqlite3; from compression import zstd' || { echo "请安装 Python 3.14，或用 PYTHON 指定解释器路径"; exit 1; }

run: build
	open "$(APP)"

# The public demo only needs the static site and these shared illustrations/icons.
.PHONY: site
site:
	mkdir -p build/site/assets
	cp site/index.html site/meadow.svg site/preview.png site/site.css site/demo.js build/site/
	cp $(ASSETS) web/hills.png web/icons.svg web/lucide-LICENSE.txt build/site/assets/
