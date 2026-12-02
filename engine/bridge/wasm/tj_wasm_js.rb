# SPDX-License-Identifier: GPL-2.0-or-later
#
# tj_wasm_js.rb - loads ruby.wasm's `js` gem without evaluating a string as
# JavaScript, so the engine boots under a Content Security Policy that does
# not allow 'unsafe-eval' (phase-4 T19, ADR-0020). Wasm only; required by
# tj_wasm_tz.rb in place of `require 'js'`.
#
# The gem's lib/js.rb (js 2.10.1, packed inside ruby.wasm) defines four
# constants when it loads:
#
#   Undefined = JS.eval("return undefined")
#   Null = JS.eval("return null")
#   True = JS.eval("return true;")
#   False = JS.eval("return false;")
#
# and the JavaScript side (@ruby/wasm-wasi, vm.js `evalJs`) runs each string
# with `Function(code)()`. Where the worker runs under a policy without
# 'unsafe-eval', that throws EvalError, `require 'js'` raises and the engine
# cannot start. A worker gets the policy of its own script's response, so this
# happens where the host sends the CSP as a header (dist/_headers on a host
# that applies it); a <meta> policy reaches only its page, never the worker.
# Checked in Chromium, WebKit and Firefox (2026-12-02): with the header and
# 'wasm-unsafe-eval' alone, all three stopped at js.rb's first JS.eval.
#
# While that one require runs, JS.eval answers those four strings with the
# same JavaScript values, read without evaluating anything: `undefined` is the
# global object's own `undefined` property, and null, true and false are
# JSON.parse of their text. Any other string goes to the gem's own JS.eval.
# Afterwards JS.eval is the gem's own again, unchanged.
#
# Nothing else that runs here evaluates JavaScript: the bridge reads
# globalThis.tjTz and calls its methods with strings and floats, and the
# progress host's beat() (progress.rb). The gem's Array#to_js and Hash#to_js
# do call JS.eval, but the bridge never converts an Array or a Hash to JS.
require 'js.so'

module TJWasmJS
  # The strings js.rb evaluates while it loads, each with the value it means.
  LOAD_VALUES = {
    'return undefined' => -> { JS.global[:undefined] },
    'return null' => -> { JS.global[:JSON].call(:parse, 'null') },
    'return true;' => -> { JS.global[:JSON].call(:parse, 'true') },
    'return false;' => -> { JS.global[:JSON].call(:parse, 'false') }
  }.freeze

  # The strings answered while js.rb loaded: all four, or the gem changed (checked below).
  ANSWERED = []
end

class << JS
  alias_method :tj_gem_eval, :eval

  def eval(code)
    value = TJWasmJS::LOAD_VALUES[code]
    return tj_gem_eval(code) unless value

    TJWasmJS::ANSWERED << code
    value.call
  end
end

begin
  loaded = require 'js'
ensure
  class << JS
    alias_method :eval, :tj_gem_eval
    remove_method :tj_gem_eval
  end
end

# Loud, not silent, if a js gem other than the one this was written for loads (T19 review): a
# string it evaluates that is not answered here would need 'unsafe-eval' under a header policy.
if loaded && TJWasmJS::ANSWERED.uniq.sort != TJWasmJS::LOAD_VALUES.keys.sort
  raise "tj_wasm_js: js.rb evaluated #{TJWasmJS::ANSWERED.uniq.inspect} while it loaded, " \
        "not the four strings this patch answers; update engine/bridge/wasm/tj_wasm_js.rb"
end
