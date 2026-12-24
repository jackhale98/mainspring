# SPDX-License-Identifier: GPL-2.0-or-later
#
# serialize_journal.rb - ScheduleResult.journal (schema v5; docs/phases/
# phase-5.md, "Engine result, schema v5"; ADR-0029): the plan's status notes.
# A part of Serializer (serialize.rb), on ruby.wasm and natively alike.
#
# Where TaskJuggler keeps each value (paths under engine/tj/lib/taskjuggler/,
# TaskJuggler 3.8.4 at 3b36c79):
#
# - The journal: the project attribute 'journal' (Project.rb:84), a Journal
#   whose @entries (Journal.rb:351-362) is a JournalEntryList of every
#   JournalEntry the parser read, in reading order. Journal has no reader for
#   it, and JournalEntryList sorts itself in place for #each, #[], #first and
#   #last (Journal.rb:238-306, #sort! at 310-332), which also fails on two
#   entries of the project itself with one date and level. So the plain Array
#   behind it is read (#entries, Journal.rb:196). #alerts, and a `fail` or
#   `warn` condition on `hasalert`, ask only the lists TaskJuggler keeps for
#   each property (Journal.rb:364-376).
# - An entry: date, headline, property, sourceFileInfo, author, summary,
#   details, alertLevel (an index into the levels, 0 when the plan gives none)
#   and flags (Journal.rb:27-62), from `journalentry` (TjpSyntaxRules.rb:
#   2212-2258). The property is nil for an entry in the project's header, and
#   the date is on the timing resolution. A `status` in a time sheet or status
#   sheet makes entries too (TjpSyntaxRules.rb:5641-5646, 7365-7373).
# - summary and details: RichTextIntermediate objects; the text as written is
#   richText.inputText (RichText.rb:76, 143), which TaskJuggler's own journal
#   reports read (JournalEntry#to_rText, Journal.rb:175-180).
# - The levels: the project attribute 'alertLevels' (Project.rb:74), an
#   AlertLevelDefinitions of id, name and color, least severe first. A plan's
#   own color only has to contain '#' and three hex digits somewhere
#   (TjpSyntaxRules.rb:674-683): it is sent as written.
# - alerts: Journal#alertLevel (Journal.rb:584-592) at the project's end, with
#   a query that hides nothing: what the `alert` column of a report without a
#   period shows (PropertyTreeNode.rb:616-621). It visits a task's whole tree,
#   so it is asked only for tasks that have an entry themselves or below them
#   (kids, adopted ones included, as Journal.rb:685 walks them): every other
#   task has the first level.
module MainspringBridge
  module SerializeJournal
    private

    # JournalResult, or nil for a plan without entries. _tasks_ in pre-order.
    def journal(project, tasks)
      journal = project['journal']
      entries = journal.instance_variable_get(:@entries).entries.dup
      return nil if entries.empty?

      levels = project['alertLevels'].map { |l| { 'id' => l.id, 'name' => l.name, 'color' => l.color } }
      ids = levels.map { |l| l['id'] }
      { 'levels' => levels,
        'entries' => entries.map { |e| journal_entry(e, ids) },
        'alerts' => alerts(project, journal, tasks, ids) }
    end

    def journal_entry(entry, level_ids)
      {
        'of' => noted(entry.property),
        'date' => minutes(entry.date),
        'headline' => entry.headline,
        'alert' => level_id(level_ids, entry.alertLevel),
        'author' => entry.author && entry.author.fullId,
        'summary' => entry.summary && entry.summary.richText.inputText,
        'details' => entry.details && entry.details.richText.inputText,
        'flags' => entry.flags,
        'source' => entry_source(entry.sourceFileInfo)
      }
    end

    # A header that has a note first and fewer `alertlevels` after it leaves an
    # index past the last one, which TaskJuggler's reports fail on.
    def level_id(level_ids, index)
      level_ids[index] || level_ids.last
    end

    def noted(property)
      return { 'kind' => 'project', 'id' => '' } if property.nil?

      { 'kind' => property.ptn.is_a?(TaskJuggler::Task) ? 'task' : 'resource', 'id' => property.fullId }
    end

    def entry_source(sfi)
      file = sfi && workspace_path(sfi.fileName)
      file && sfi.lineNo > 0 ? { 'file' => file, 'line' => sfi.lineNo } : nil
    end

    # { task id => level id } for the tasks above the first level.
    def alerts(project, journal, tasks, level_ids)
      query = TaskJuggler::Query.new('project' => project, 'end' => project['end'])
      noted = {}.compare_by_identity
      out = {}
      tasks.each do |t|
        next unless notes_below?(journal, t, noted)

        Progress.tick
        level = journal.alertLevel(project['end'], t, query)
        out[t.fullId] = level_id(level_ids, level) if level > 0
      end
      out
    end

    def notes_below?(journal, t, seen)
      return seen[t] if seen.key?(t)

      seen[t] = !journal.getEntries(t).nil? || t.kids.any? { |k| notes_below?(journal, k, seen) }
    end
  end
end
