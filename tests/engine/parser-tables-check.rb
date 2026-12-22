# SPDX-License-Identifier: GPL-2.0-or-later
#
# parser-tables-check.rb - compares the parser tables engine/bridge/wasm/tj_parser_cache.rb makes for
# `extend` with the ones TaskJuggler's own rebuild makes for the same rules: every state, its
# transitions in order, their state stacks and flags. It parses random `extend` sets through one
# parser, some of them with errors, and also checks that the pristine tables are back before each
# parse. Rerun it after any TaskJuggler update or change of that file.
#
#   ruby tests/engine/parser-tables-check.rb [runs] [seed]
#
# A developer tool: it runs native Ruby, schedules nothing, and is not part of the bundle.
ROOT = File.expand_path('../..', __dir__)
require 'tmpdir'
WORK = Dir.mktmpdir
at_exit { FileUtils.remove_entry(WORK) }
ENV['MAINSPRING_FORCE_WASM_PATCHES'] = '1'
ENV['MAINSPRING_WORKSPACE'] = WORK
$LOAD_PATH.unshift(File.join(ROOT, 'engine/stubs'), File.join(ROOT, 'engine/tj/lib'))
require File.join(ROOT, 'engine/bridge/tj_bridge')

Parser = TaskJuggler::ProjectFileParser
UPSTREAM = TaskJuggler::TextParser.instance_method(:updateParserTables)
TABLES = { compared: 0, seconds: 0.0, rebuilds: 0, wrong: [] }

def dump(parser)
  index = Hash.new.compare_by_identity
  parser.rules.each_value { |r| r.patterns.each_with_index { |p, i| index[p] = i } }
  key = ->(s) { "#{s.rule.name}/#{s.pattern ? index.fetch(s.pattern) : '-'}/#{s.index}" }
  parser.instance_variable_get(:@states).each_value.to_h do |s|
    raise "state of a rule that is not in use: #{key.call(s)}" unless parser.rules[s.rule.name].equal?(s.rule)

    [key.call(s), [s.noReduce, s.transitions.map { |t, tr| [t, key.call(tr.state), tr.stateStack.map(&key), tr.loopBack] }]]
  end
end

module Compared
  def updateParserTables
    return super unless @__states0

    t = Process.clock_gettime(Process::CLOCK_MONOTONIC)
    super
    TABLES[:seconds] += Process.clock_gettime(Process::CLOCK_MONOTONIC) - t
    TABLES[:rebuilds] += 1 if @__rebuilt
    ours = dump(self)
    states = @states
    stack = @stack
    @stack = nil
    UPSTREAM.bind_call(self)
    theirs = dump(self)
    @states = states
    @stack = stack
    TABLES[:compared] += 1
    return if ours == theirs

    TABLES[:wrong] << theirs.keys.find { |k| ours[k] != theirs[k] }.to_s
  end
end
Parser.prepend(Compared)

runs = (ARGV[0] || 60).to_i
rnd = Random.new((ARGV[1] || 1).to_i)
pristine = dump(Parser.new)
leaks = 0
errors = 0
begin
  runs.times do |n|
    blocks = Array.new(rnd.rand(0..3)) do
      attrs = Array.new(rnd.rand(0..3)) do
        opts = [' { inherit }', ' { scenariospecific }', ' { inherit scenariospecific }', '', ''].sample(random: rnd)
        "    #{%w[date number reference richtext text].sample(random: rnd)} " \
          "#{%w[Issue GitHub Note Foo Bar Start].sample(random: rnd)} \"Name #{rnd.rand(3)}\"#{opts}"
      end
      "  extend #{%w[task resource].sample(random: rnd)} {\n#{attrs.join("\n")}\n  }"
    end
    tail = rnd.rand(6).zero? ? 'nonsense' : ''
    text = "project p \"P\" 2026-01-05 +2m {\n#{blocks.join("\n")}\n#{tail}\n}\nresource r \"R\"\n" \
           "task t \"T\" { effort 1d allocate r }\n"
    out = JSON.parse(TJBridge.schedule(JSON.generate('files' => { 'plan.tjp' => text }, 'entry' => 'plan.tjp', 'revision' => n)))
    abort out['error'].inspect if out['error']
    errors += 1 unless out['ok']
    leaks += 1 unless dump(Parser.new) == pristine
  end
end

puts "runs: #{runs} (#{errors} with errors); tables compared: #{TABLES[:compared]}; " \
     "rebuilds: #{TABLES[:rebuilds]}; mean #{(TABLES[:seconds] * 1000 / [TABLES[:compared], 1].max).round(1)} ms"
puts "tables that differ: #{TABLES[:wrong].size} #{TABLES[:wrong].first(3).join(', ')}"
puts "parses after which the pristine tables were not back: #{leaks}"
# None of these plans needs a rebuild: one means that the added patterns did nothing.
exit 1 if leaks.positive? || TABLES[:wrong].any? || TABLES[:rebuilds].positive?
