# Everything here is run in the toolchain container: see scripts/dev.sh and compose.yaml.

BUILD ?= build
ALUMINA ?= alumina
ALUMINAC ?= $(BUILD)/alumina/release/aluminac
FLAGS ?= -O2
export ALUMINA_SYSROOT ?= $(ALUMINA)/sysroot

# A file is a module with the path of the file, and `mod.alu` the one of its directory.
modules = $(foreach f,$(shell find $(1) -name '*.alu'),$(subst /,::,$(patsubst %::mod,%,$(patsubst %/mod,%,$(patsubst $(2)/%.alu,%,$(f)))))=$(f))

LIBRARIES = $(call modules,libraries,libraries) $(call modules,$(ALUMINA)/libraries/json,$(ALUMINA)/libraries)
SERVER = $(filter-out bin::%,$(call modules,src,src))
SOURCES = $(shell find src libraries $(ALUMINA)/libraries/json $(ALUMINA)/sysroot -name '*.alu')

.PHONY: all test
all: $(BUILD)/playground-web $(BUILD)/playground-runner

# (Only this one talks to anything outside.)
$(BUILD)/playground-web: LINK = --link-args -lcurl

$(BUILD)/playground-%: src/bin/%.alu $(SOURCES)
	$(ALUMINAC) $(FLAGS) --cfg threading $(LINK) $(LIBRARIES) $(SERVER) main=$< -o $@

$(BUILD)/tests: $(SOURCES)
	$(ALUMINAC) --debug --test --cfg threading --link-args -lcurl $(LIBRARIES) $(SERVER) -o $@

test: $(BUILD)/tests
	$(BUILD)/tests
