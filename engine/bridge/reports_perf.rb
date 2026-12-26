# SPDX-License-Identifier: GPL-2.0-only
#
# reports_perf.rb - two lookups TaskJuggler repeats for every row of a report
# (ADR-0031 #8). ReportsPerf::Booked follows ResourceScenario#allocatedSub
# (TaskJuggler 3.8.4, Copyright (c) 2006-2014 by Chris Schlaeger, GPL-2.0-only),
# so this file is GPL-2.0-only too.
#
# Both read a finished schedule, which no longer changes, so the first answer
# holds for the whole project. Measured natively on 1,225 tasks:
#
# - A Gantt chart asks each task for the time off of its people. That scans
#   each person's scoreboard over the whole chart, for every task again
#   (ResourceScenario.rb:733; 68 % of the report). Kept here per person, span
#   and smallest length, and for the project's own calendar
#   (Project.rb:976), which tasks without people use.
# - The `resources` column, and the lists of a person's tasks, ask whether a
#   person works on a task by comparing one slot after the other
#   (ResourceScenario.rb:980; 63 %). Here a person's booked slots are read once
#   into runs per task, and the question compares runs.
#
# They only act between `start` and `stop`: a schedule changes scoreboards.
module MainspringBridge
  module ReportsPerf
    @project = nil

    class << self
      attr_reader :project

      def start(project)
        @project = project
      end

      def stop
        @project = nil
      end
    end

    # On ResourceScenario and Project, whose methods have the same two arguments.
    module TimeOff
      def collectTimeOffIntervals(iv, min_duration)
        return super unless ReportsPerf.project

        kept = (@msTimeOff ||= {})
        kept["#{iv.start.to_i} #{iv.end.to_i} #{min_duration}"] ||= super
      end
    end

    module Booked
      def allocatedSub(start_idx, end_idx, task)
        return super if ReportsPerf.project.nil? || @property.container?
        return false unless @scoreboard && @duties.include?(task)

        start_idx, end_idx = fitIndicies(start_idx, end_idx, task)
        return false if start_idx >= end_idx

        runs = (@msRuns ||= ms_runs)[task]
        return false unless runs

        i = 0
        while i < runs.length
          return true if runs[i] < end_idx && runs[i + 1] > start_idx

          i += 2
        end
        false
      end

      private

      # Task => [from, to, from, to, ...], `to` being the slot after the run.
      def ms_runs
        all = {}.compare_by_identity
        last = nil
        from = 0
        idx = 0
        size = @scoreboard.size
        while idx < size
          slot = @scoreboard[idx]
          unless slot.equal?(last)
            (all[last] ||= []).push(from, idx) if last.is_a?(TaskJuggler::Task)
            last = slot
            from = idx
          end
          idx += 1
        end
        (all[last] ||= []).push(from, size) if last.is_a?(TaskJuggler::Task)
        all
      end
    end

    TaskJuggler::ResourceScenario.prepend(TimeOff)
    TaskJuggler::ResourceScenario.prepend(Booked)
    TaskJuggler::Project.prepend(TimeOff)
  end
end
