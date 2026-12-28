# All targets are meant to be run in the toolchain container: see scripts/dev.sh and compose.yaml.

BUILD ?= build
ALUMINA ?= alumina
ALUMINAC ?= $(BUILD)/alumina/release/aluminac
FLAGS ?= -O2
export ALUMINA_SYSROOT ?= $(ALUMINA)/sysroot

# Generate `module=file` arguments from file paths. `mod.alu` is the module of its directory.
modules = $(foreach f,$(shell find $(1) -name '*.alu'),$(subst /,::,$(patsubst %::mod,%,$(patsubst %/mod,%,$(patsubst $(2)/%.alu,%,$(f)))))=$(f))

LIBRARIES = $(call modules,libraries,libraries) $(call modules,$(ALUMINA)/libraries/json,$(ALUMINA)/libraries)
SERVER = $(filter-out bin::% analyzer=%,$(call modules,src,src))
SOURCES = $(shell find src libraries $(ALUMINA)/libraries/json $(ALUMINA)/sysroot -name '*.alu')

.PHONY: all test page-assets
all: $(BUILD)/playground-web $(BUILD)/playground-runner page-assets

# Build artifacts that the page needs (see web/)
page-assets: $(BUILD)/web/analyzer.wasm $(BUILD)/web/sysroot.bin $(BUILD)/web/version.txt

$(BUILD)/web/version.txt: scripts/versions.env $(ALUMINAC)
	@mkdir -p $(@D)
	. ./scripts/versions.env && echo "$$($(ALUMINAC) --version | head -n 1) ($$(echo $$ALUMINA_COMMIT | head -c 8))" > $@

# Only the web server needs libcurl, for S3.
$(BUILD)/playground-web: LINK = --link-args -lcurl

$(BUILD)/playground-%: src/bin/%.alu $(SOURCES)
	$(ALUMINAC) $(FLAGS) --cfg threading $(LINK) $(LIBRARIES) $(SERVER) main=$< -o $@

$(BUILD)/tests: $(SOURCES)
	$(ALUMINAC) --debug --test --cfg threading --link-args -lcurl $(LIBRARIES) $(SERVER) -o $@

test: $(BUILD)/tests
	$(BUILD)/tests

# Analyzer for the page: the compiler frontend as WebAssembly, and the packed standard library
WASI_SDK ?= /opt/wasi-sdk
TREE_SITTER ?= /opt/tree-sitter
WASM_CC = $(WASI_SDK)/bin/clang --target=wasm32-wasip1 -O2
# Replace `-` with `_` in module names, because it is only valid in file names.
module_names = $(foreach m,$(1),$(subst -,_,$(firstword $(subst =, ,$(m))))=$(lastword $(subst =, ,$(m))))
COMPILER_MODULES = $(call module_names,$(call modules,$(ALUMINA)/libraries/tree_sitter $(ALUMINA)/libraries/aluminac-common,$(ALUMINA)/libraries) \
	$(filter-out aluminac::main=% aluminac::codegen=% aluminac::codegen::%,$(call modules,$(ALUMINA)/src/aluminac,$(ALUMINA)/src)))

$(BUILD)/wasm/tree-sitter.o:
	@mkdir -p $(@D)
	$(WASM_CC) -I$(TREE_SITTER)/lib/include -I$(TREE_SITTER)/lib/src -c $(TREE_SITTER)/lib/src/lib.c -o $@

$(BUILD)/wasm/parser.o: $(ALUMINAC)
	@mkdir -p $(@D)
	$(WASM_CC) -I$(BUILD)/alumina/release/src -c $(BUILD)/alumina/release/src/parser.c -o $@

$(BUILD)/wasm/analyzer.o: src/analyzer/mod.alu $(shell find $(ALUMINA)/src/aluminac $(ALUMINA)/libraries $(ALUMINA)/sysroot -name '*.alu')
	@mkdir -p $(@D)
	$(ALUMINAC) -O2 --target wasm32-wasip1 -c $(COMPILER_MODULES) analyzer=$< -o $@

$(BUILD)/web/analyzer.wasm: $(BUILD)/wasm/analyzer.o $(BUILD)/wasm/tree-sitter.o $(BUILD)/wasm/parser.o
	@mkdir -p $(@D)
	$(WASM_CC) -mexec-model=reactor -Wl,--export-dynamic,--gc-sections,--strip-debug,--stack-first,-z,stack-size=8388608 $^ -o $@

$(BUILD)/web/sysroot.bin: scripts/pack-sysroot.py $(shell find $(ALUMINA)/sysroot -name '*.alu')
	@mkdir -p $(@D)
	python3 $< $(ALUMINA)/sysroot $@
