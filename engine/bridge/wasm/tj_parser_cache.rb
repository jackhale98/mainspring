# SPDX-License-Identifier: GPL-2.0-or-later
#
# tj_parser_cache.rb - build TaskJuggler's grammar state machine once.
# Ported from poc/bridge/tj_parser_cache.rb; the part for `extend` is new.
#
# Why it lives in wasm/: the cache is safe on both sides, but it only pays off
# in a long-lived process that parses many times, which is the browser worker.
# The native recorder parses once per Ruby process, so there the cache would
# never be reused; leaving it out keeps native recording on unmodified
# TaskJuggler (spec 6.2). The golden parity suite then tests the cache for
# free: it runs the whole corpus through one long-lived worker in shuffled
# order and must match the fresh-process native outputs (spec 6.3, "State
# leakage"). Natively it can still be exercised with
# MAINSPRING_FORCE_WASM_PATCHES=1 (see tj_bridge.rb).
#
# ProjectFileParser.new compiles ~380 grammar rules into a ~1800-state parser
# FSM on every parse. That is input-independent work, so we keep one parser
# and reset it between parses instead.
#
# One wrinkle: an `extend task/resource { ... }` block adds patterns for the
# user's custom attributes to existing rules, and upstream then rebuilds every
# table (TextParser#updateParserTables), on every run of such a plan. Here only
# what the new patterns change is added (phase-5.md 4.4, T9). A new pattern is a
# literal at the end of its rule's list, so:
#
# - it brings its own states, with transitions computed by TaskJuggler's code;
# - each state that could enter the rule gets one more transition, with the
#   state stack its transitions into that rule already have, right after them:
#   the order a rebuild gives, which the "Expecting one of" messages show.
#
# A state's transitions are never changed in place: it gets a new Hash, and the
# original one goes back before the next parse, with the pristine @states and
# each rule's pattern list cut to its original length. So nothing of one plan
# reaches the next. Anything but such patterns is left to upstream's rebuild.
# tests/engine/parser-tables-check.rb compares the tables with a rebuild's.
class TaskJuggler
  class ProjectFileParser
    # In front of TextParser's method, which `super` calls.
    module AddedPatterns
      def updateParserTables
        added = __tj_added_patterns
        return if added && __tj_extend_tables(added)

        # A rebuild makes every state anew, so what follows it is a rebuild too.
        @__rebuilt = true
        super
      end
    end
    prepend AddedPatterns

    class << self
      alias_method :__tj_uncached_new, :new
      def new
        if @cached
          @cached.__tj_reset_for_reuse
        else
          @cached = __tj_uncached_new
          @cached.__tj_snapshot_fresh_state
        end
        @cached
      end
    end

    def __tj_snapshot_fresh_state
      @__rules0 = @rules.dup
      @__patternCounts = @rules.transform_values { |r| r.patterns.length }
      @__knownCounts = @__patternCounts.dup
      @__states0 = @states
      @__entering = {}
      @__replaced = []
      @__rebuilt = false
      @__fresh = (instance_variables - %i[@rules @states] -
                  instance_variables.grep(/\A@__/)).to_h do |v|
        val = instance_variable_get(v)
        [v, (val.is_a?(Hash) || val.is_a?(Array)) ? val.dup : val]
      end
    end

    def __tj_reset_for_reuse
      grammarChanged = @rules.size != @__rules0.size ||
                       @__patternCounts.any? { |n, c| @rules[n].patterns.length != c }
      if grammarChanged || !@states.equal?(@__states0)
        @rules = @__rules0.dup
        @__patternCounts.each do |name, count|
          pats = @rules[name].patterns
          pats.slice!(count..) if pats.length > count
        end
        @rules.each_value(&:flushCache)
        # Last first: a state may have been given a new Hash more than once.
        @__replaced.reverse_each { |state, t| state.instance_variable_set(:@transitions, t) }
        @__replaced.clear
        @__knownCounts = @__patternCounts.dup
        @__rebuilt = false
        @states = @__states0
      end
      (instance_variables - %i[@rules @states] -
       instance_variables.grep(/\A@__/)).each { |v| remove_instance_variable(v) }
      @__fresh.each do |v, val|
        instance_variable_set(v, (val.is_a?(Hash) || val.is_a?(Array)) ? val.dup : val)
      end
    end

    private

    # The patterns added since the tables were made, as { rule => patterns }, or
    # nil when a rebuild is needed.
    def __tj_added_patterns
      return nil if !@__states0 || @__rebuilt || @rules.size != @__rules0.size

      added = {}
      @rules.each do |name, rule|
        known = @__knownCounts[name]
        return nil if known.nil? || rule.patterns.length < known
        next if rule.patterns.length == known

        added[rule] = rule.patterns[known..]
        return nil unless added[rule].all? { |p| p[0][0] == :literal }
      end
      added
    end

    # Adds the patterns to the tables; false when a rebuild has to do it.
    def __tj_extend_tables(added)
      return true if added.empty?

      before = @states
      @states = before.dup
      fresh = added.flat_map { |rule, pats| pats.flat_map { |p| p.generateStates(rule, @rules) } }
      fresh.each { |s| @states[[s.rule, s.pattern, s.index]] = s }
      added.each_key { |rule| checkRule(rule) }
      fresh.each { |s| s.addTransitions(@states, @rules) }

      extra = before.size > @__states0.size ? before.values.drop(@__states0.size) : []
      added.each do |rule, pats|
        entering = __tj_entering(rule)
        return false if entering.empty?

        (entering + extra).each { |s| return false unless __tj_enter(s, rule, pats) }
      end
      added.each_key { |rule| @__knownCounts[rule.name] = rule.patterns.length }
      true
    end

    # The pristine states with a transition into _rule_. Found once per rule.
    def __tj_entering(rule)
      @__entering[rule.name] ||= @__states0.each_value.select { |s| __tj_entry(s, rule) }
    end

    # A transition of _state_ to a pattern of _rule_ that starts with a literal. Not
    # `each_value.find`: its jump out of C leaks memory in ruby.wasm (tj_wasm_jumps.rb).
    def __tj_entry(state, rule)
      state.transitions.each_value do |t|
        return t if t.state.rule.equal?(rule) && t.state.index == 0 && t.state.pattern[0][0] == :literal
      end
      nil
    end

    # Gives _state_ transitions to _patterns_ if it can enter _rule_; false when
    # a rebuild would find two transitions for one token.
    def __tj_enter(state, rule, patterns)
      entry = __tj_entry(state, rule)
      return true unless entry

      stack = entry.stateStack
      through = lambda do |t|
        next false if t.loopBack != entry.loopBack || t.stateStack[0, stack.length] != stack

        (t.stateStack.length == stack.length ? t.state : t.stateStack[stack.length]).rule.equal?(rule)
      end
      all = state.transitions.to_a
      last = all.rindex { |_, t| through.call(t) }
      new = patterns.map do |p|
        t = StateTransition.new(p[0], @states[[rule, p, 0]], stack, entry.loopBack)
        [t.tokenType, t]
      end
      return false if new.any? { |token, _| state.transitions.key?(token) }

      @__replaced << [state, state.transitions]
      state.instance_variable_set(:@transitions, (all[0..last] + new + all[(last + 1)..]).to_h)
      true
    end
  end
end
