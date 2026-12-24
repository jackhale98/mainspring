# SPDX-License-Identifier: GPL-2.0-or-later
#
# serialize_costs.rb - ScheduleResult.costs (schema v5; docs/phases/
# phase-5.md, "Engine result, schema v5"; ADR-0030): what the plan costs and
# earns. Used by Serializer (serialize.rb), on ruby.wasm and natively alike.
#
# TaskJuggler computes these amounts when a report asks for them. The bridge
# runs no reports, and TaskJuggler's own methods are slow for a whole plan: a
# group sums its tree again at each level, and an account visits every task for
# every month. So this file repeats their formulas, each task once, from
# TaskJuggler's own bookings, rates, charges and chargesets, and adds up in
# TaskJuggler's order (so no Array#sum, which corrects rounding errors that
# TaskJuggler makes). Native reports are the proof (tests/engine/
# costs.native.test.ts). Paths under engine/tj/lib/taskjuggler/, TaskJuggler
# 3.8.4 at 3b36c79:
#
# - The accounts of `balance`: the project attributes 'costaccount' and
#   'revenueaccount' (Project.rb:77, 96; TjpSyntaxRules.rb:3578-3581), always
#   top-level (473-482) and different (483-487); nil without a `balance`, or
#   after `balance -`. A report's own `balance` sets the report's attributes
#   (4299-4302), not these. The currency: 'currency' (Project.rb:78).
# - A task's amount for an account: TaskScenario#turnover (TaskScenario.rb:
#   2655-2710): for a group its kids' amounts, and for every task its own: the
#   cost of the people booked on it (leaves only) and its charges, times the
#   share of each account of its chargesets that is the account or below it.
# - A person's cost on a task: ResourceScenario#cost (ResourceScenario.rb:
#   645-647) and #getAllocatedTime (575-582): Project#convertToDailyLoad
#   (Project.rb:935-937) of the seconds in #getAllocatedSlots (763-779), times
#   'rate'. Both go through treeSum (499-531), which reads `caller` and keeps
#   every answer in the DataCache; for a person it adds nothing, so #cost here
#   goes to #getAllocatedSlots itself. Efficiency plays no part.
# - A charge: Charge#turnover (Charge.rb:38-53), called as it is. It reads the
#   task's dates in the scenario the charge was written for (@scenarioIdx,
#   Charge.rb:29-35): a scenario that inherits a charge has it on the dates of
#   the scenario it comes from, not on its own. That is what native reports
#   show, so it is what this file gives. Charge#turnover raises when a date
#   it reads is missing (scheduling did not reach the task, or that scenario
#   is not active) or a task starts after it ends (a slip in its dates, or
#   work recorded before its start), and a native report ends there; here the
#   charge is left out, and the plan keeps its result and TaskJuggler's own
#   messages.
# - An account's turnover: AccountScenario#turnover (AccountScenario.rb:52-103):
#   its `credits` (AccountCredit.rb) dated in the period, its children's
#   turnover, and for an account without children every task's own part. One
#   with `aggregate resources` sums people by their own chargesets instead:
#   that is rare, and TaskJuggler's method is called for it.
# - A period is a pair of scoreboard indexes, as Query#start= and #end= make
#   them (Query.rb:75-109, Project#dateToIdx, Project.rb:961-974). `toDate` is
#   from the start to `now`, which is in no period that ends at `now`.
# - Months: as the columns of a monthly report (reports/TableReport.rb:370,
#   671), from the calendar in the plan's zone. A task is asked only about the
#   months from its first to its last booked slot and the dates of its charges
#   (#span). The months of an account always add up to its total. A native
#   monthly report's do not in two cases: its last column ends after a project
#   that ends inside a month, and then lacks the project's last slot; and after
#   a clock change at midnight on a 1st its later columns begin at 1:00. One that ends exactly where a month starts has its `onend` charge
#   there (TimeInterval#contains?, Interval.rb:38-46).
module MainspringBridge
  class Costs
    # Which of the task's dates each mode of Charge#turnover reads.
    CHARGE_DATES = { onStart: %w[start], onEnd: %w[end], perDiem: %w[start end] }.freeze

    # CostsResult, or nil for a plan without `balance`. _tasks_ and _accounts_
    # are all of the project's in pre-order, _scenarios_ the active ones as
    # [id, index] pairs. Nil also when an amount is not a finite number, which
    # JSON cannot hold: only `dailyworkinghours 0.0` makes one.
    def self.result(project, tasks, accounts, scenarios)
      return nil unless project['costaccount'] && project['revenueaccount']

      catch(:not_finite) { new(project, tasks, accounts).result(scenarios) }
    end

    def initialize(project, tasks, accounts)
      @project = project
      @tasks = tasks
      @cost = project['costaccount']
      @revenue = project['revenueaccount']
      # Where an account's amounts go in a task's sums (#own_amounts).
      @side = { @cost => 0, @revenue => 2 }.compare_by_identity
      @accounts = accounts.select { |a| @side.key?(a.root) }
      @size = project.scoreboardSize
      # dateToIdx gives the last slot, not the end, for a `now` after the end.
      @now = project['now'] >= project['end'] ? @size : project.dateToIdx(project['now'])
      @months = month_starts
      @bounds = @months.map { |m| project.dateToIdx(m) } << @size
      @granularity = project['scheduleGranularity']
    end

    def result(scenarios)
      start = @project['start']
      {
        'currency' => @project['currency'],
        'costAccount' => @cost.fullId,
        'revenueAccount' => @revenue.fullId,
        'accounts' => @accounts.map do |a|
          { 'id' => a.fullId, 'name' => a.name, 'parent' => a.parent && a.parent.fullId }
        end,
        # Whole minutes, but for a zone whose offset once had seconds.
        'months' => @months.map { |m| ((m - start) / 60).floor },
        'scenarios' => scenarios.to_h { |id, idx| [id, scenario(idx)] }
      }
    end

    private

    # Midnight of the first of each month, by number and not from the month
    # before, so that a clock change at one midnight cannot move the next ones.
    def month_starts
      out = [@project['start']]
      year = out[0].year
      month = out[0].month
      loop do
        month += 1
        year, month = year + 1, 1 if month > 12
        first = TaskJuggler::TjTime.new([year, month, 1, 0, 0, 0, 0])
        return out if first >= @project['end']

        out << first
      end
    end

    def scenario(idx)
      @idx = idx
      # Account (without children) => [total, toDate, by month], from tasks.
      @booked = {}.compare_by_identity
      # Person => [total, toDate].
      @people = {}.compare_by_identity
      own = {}.compare_by_identity
      without = []
      @tasks.each do |t|
        Progress.tick
        shares = shares(t)
        own[t] = own_amounts(t, shares) unless shares.empty?
        without << t.fullId if t.leaf? && without_account?(t)
      end
      sums = {}.compare_by_identity
      rows = {}
      @tasks.each do |t|
        c, cd, r, rd = task_sum(t, own, sums)
        next if c.zero? && cd.zero? && r.zero? && rd.zero?

        rows[t.fullId] = { 'cost' => amount(c, cd), 'revenue' => amount(r, rd) }
      end
      people = @people.reject { |_, (total, past)| total.zero? && past.zero? }
      { 'tasks' => rows,
        'people' => people.to_h { |r, (total, past)| [r.fullId, amount(total, past)] },
        'accounts' => accounts,
        'withoutAccount' => without }
    end

    # The [account, share] pairs of _t_'s chargesets, as TaskScenario#turnover
    # reads them. Only accounts without children can be in one.
    def shares(t)
      out = []
      t['chargeset', @idx].each { |set| set.each { |a, share| out << [a, share] if share > 0.0 } }
      out
    end

    def without_account?(t)
      return false if t['chargeset', @idx].any? { |set| @side.key?(set.master) }

      !t['assignedresources', @idx].empty? || !t['charge', @idx].empty?
    end

    # _t_'s own part of TaskScenario#turnover: [cost, cost to date, revenue,
    # revenue to date]. Adds it to its accounts and people on the way.
    def own_amounts(t, shares)
      crew = t.leaf? ? t['assignedresources', @idx] : []
      charges = t['charge', @idx].select do |c|
        read = dates(t, c)
        read.all? && read.first <= read.last
      end
      sums = [0.0, 0.0, 0.0, 0.0]
      first, last = span(t, crew, charges)
      return sums unless first

      costs = crew.map do |r|
        all = cost(r, 0, @size, t)
        # The same number without asking again, when the whole span is on one
        # side of `now`.
        [r, all, last < @now ? all : (first >= @now ? 0.0 : cost(r, 0, @now, t))]
      end
      total = add(costs) { |_, all, _| all } + charged(charges, 0, @size)
      past = if last < @now then total
             elsif first >= @now then 0.0
             else add(costs) { |_, _, until_now| until_now } + charged(charges, 0, @now)
             end
      by_month = months(t, crew, charges, first, last, total)
      shares.each do |account, share|
        next unless (at = @side[account.root])

        sums[at] += total * share
        sums[at + 1] += past * share
        add_booked(account, share, total, past, by_month)
        add_people(costs, share) if at.zero?
      end
      sums
    end

    # The dates _charge_ reads, in its own scenario (see the header).
    def dates(t, charge)
      idx = charge.instance_variable_get(:@scenarioIdx)
      CHARGE_DATES.fetch(charge.instance_variable_get(:@mode)).map { |name| t[name, idx] }
    end

    # The first and last slot _t_ can have an amount in; nil when it has none.
    def span(t, crew, charges)
      slots = charges.flat_map { |c| dates(t, c).map { |d| @project.dateToIdx(d) } }
      crew.each do |r|
        rs = r.data[@idx]
        slots << rs.instance_variable_get(:@firstBookedSlots)[t] << rs.instance_variable_get(:@lastBookedSlots)[t]
      end
      slots.compact.minmax
    end

    # { month index => own amount before shares }.
    def months(t, crew, charges, first, last, total)
      from = month_of(first)
      to = month_of(last)
      return { from => total } if from == to

      (from..to).to_h do |k|
        a = @bounds[k]
        b = @bounds[k + 1]
        [k, add(crew) { |r| cost(r, a, b, t) } + charged(charges, a, b)]
      end
    end

    # The month a slot is in. A task may end with the project, one slot past
    # the last month's.
    def month_of(slot)
      k = @bounds.bsearch_index { |b| b > slot } || @months.size
      [k - 1, @months.size - 1].min
    end

    def cost(r, from, to, t)
      slots = r.data[@idx].getAllocatedSlots(from, to, t)
      @project.convertToDailyLoad(@granularity * slots) * r['rate', @idx]
    end

    def charged(charges, from, to)
      return 0.0 if charges.empty?

      period = TaskJuggler::TimeInterval.new(@project.idxToDate(from), @project.idxToDate(to))
      add(charges) { |c| c.turnover(period) }
    end

    def add_booked(account, share, total, past, by_month)
      row = @booked[account] ||= empty_row
      row[0] += total * share
      row[1] += past * share
      by_month.each { |k, x| row[2][k] += x * share }
    end

    def empty_row
      [0.0, 0.0, Array.new(@months.size, 0.0)]
    end

    def add_people(costs, share)
      costs.each do |r, all, past|
        row = @people[r] ||= [0.0, 0.0]
        row[0] += all * share
        row[1] += past * share
      end
    end

    # A task's amounts: its own and its kids' (adopted ones too, as
    # TaskScenario#turnover walks them), each task once.
    def task_sum(t, own, sums)
      sums[t] ||= begin
        parts = t.kids.map { |kid| task_sum(kid, own, sums) }
        parts << own[t] if own[t]
        parts.each_with_object([0.0, 0.0, 0.0, 0.0]) { |part, sum| part.each_with_index { |x, i| sum[i] += x } }
      end
    end

    # { account id => amounts }, from the last account to the first, so that
    # each one's children come before it.
    def accounts
      rows = {}.compare_by_identity
      @accounts.reverse_each { |a| rows[a] = account_row(a, rows) }
      @accounts.to_h do |a|
        total, past, by_month = rows[a]
        [a.fullId, amount(total, past).merge('byMonth' => by_month.map { |x| finite(x) })]
      end
    end

    def account_row(account, rows)
      if account.leaf? && account.get('aggregate') == :resources
        return over_periods do |from, to|
          Progress.tick
          account.turnover(@idx, from, to)
        end
      end

      parts = account.children.map { |c| rows[c] }
      parts << @booked[account] if @booked[account]
      credits = account['credits', @idx]
      parts << over_periods { |from, to| credited(credits, from, to) } unless credits.empty?
      parts.each_with_object(empty_row) do |part, row|
        row[0] += part[0]
        row[1] += part[1]
        part[2].each_with_index { |x, k| row[2][k] += x }
      end
    end

    def over_periods
      [yield(0, @size), yield(0, @now),
       Array.new(@months.size) { |k| yield(@bounds[k], @bounds[k + 1]) }]
    end

    def credited(credits, from, to)
      first = @project.idxToDate(from)
      last = @project.idxToDate(to)
      add(credits) { |c| first <= c.date && c.date < last ? c.amount : 0.0 }
    end

    def add(list)
      list.inject(0.0) { |sum, x| sum + yield(x) }
    end

    def amount(total, past)
      { 'total' => finite(total), 'toDate' => finite(past) }
    end

    def finite(value)
      value.finite? ? value : throw(:not_finite)
    end
  end
end
