# SPDX-License-Identifier: GPL-2.0-or-later
#
# reports.rb - TaskJuggler's own reports (ADR-0031, phase-5 release 12). Loaded
# on first use, by a worker that only makes reports (src/engine/reports-client.ts):
# scheduling never pays for it.
#
#   Reports.open(files:, entry:, now:, extra:) parses the plan and the app's
#     ready-made definitions (`extra`, a .tji text read after the plan, as the
#     second file of a tj3 command line), schedules once and lists the reports
#     tj3 would write. The project is kept for `make`.
#   Reports.make(id, formats) generates one of them and returns its files.
#
# What a report says is TaskJuggler's: this file only calls Report#generate.
# Four things differ from a plain tj3 run:
#
# - The plan's own reports do not see the ready-made ones: a navigation bar or
#   a tag file lists the plan's.
# - Every report is `selfcontained` (TaskJuggler's own attribute): the
#   stylesheet is in the page, and there is no script, no tooltip and no icon
#   beside the names. Embedded reports read their own attribute, so all get it.
#   The flags of status notes stay links to image files, as in native's pages;
#   the app draws them (src/lib/reports/page.ts).
# - Every file goes into OUT under its last name, also one with folders or an
#   absolute path in its name, and nothing is copied beside it.
# - No report depends on the ones made before it. TaskJuggler keeps a completion
#   it has worked out as the task's own `complete`, and an export then writes it
#   as if the plan had said so; and an error leaves the reports around it open.
#   So both are put back before each report. One native run, which makes them in
#   the plan's order and ends at the first error, can differ in that.
# - A report can be asked for in a format its definition does not name: a
#   table defined for CSV can be shown as a page.
#
# TaskJuggler writes files, so each `make` empties OUT, lets it write there and
# reads the files back. ICalReport's file is never closed by TaskJuggler
# (Report#generateICal), so its text would be missing: open files are flushed.
require 'fileutils'
require_relative 'request'
require_relative 'reports_perf'

module MainspringBridge
  module Reports
    OUT = File.join(TJBridge::WORKSPACE, '.mainspring-reports')
    # The ready-made definitions. A plan cannot hold a file of this name: the
    # app's own paths have no segment that starts with a dot and ends so.
    EXTRA = '.mainspring-reports.tji'
    # What Report#generate can write, and the endings it gives (`ctags` none).
    EXTENSIONS = { 'html' => %w[.html], 'csv' => %w[.csv], 'iCal' => %w[.ics],
                   'niku' => %w[.xml], 'mspxml' => %w[.xml], 'tjp' => %w[.tjp .tji],
                   'ctags' => [] }.freeze

    module Files
      # TaskJuggler's stylesheet, icons and scripts: a selfcontained page needs none.
      def copyAuxiliaryFiles; end

      def absoluteFileName(name)
        File.join(OUT, File.basename(name))
      end

      private

      # The one writer that goes by @name alone; the working directory is OUT.
      def generateTJP
        name = @name
        @name = File.basename(name)
        super
      ensure
        @name = name
      end
    end

    # A row is made, then written: both can take long, so both send a progress
    # beat (progress.rb; a table has as many rows as the plan has items).
    module Beats
      def initialize(*)
        Progress.tick
        super
      end

      def to_html
        Progress.tick
        super
      end
    end

    @project = nil
    @extra = {}
    @complete = []

    class << self
      def open(files:, entry:, now:, extra: nil)
        close
        raise InvalidRequest, "#{EXTRA} is reserved" if files.key?(EXTRA)

        t0 = MainspringBridge.clock_ms
        root = TJBridge::WORKSPACE
        MainspringBridge.write_workspace(root, extra ? files.merge(EXTRA => extra) : files)
        list = [entry]
        list << EXTRA if extra
        project, ok, messages = scheduled(root, list, now)
        @project = project if ok
        @complete = ok ? completions : []
        listed = ok ? reports : []
        messages += nameless if ok
        # TaskJuggler refuses a second report of a name, also where the first writes no file and is not listed.
        names = ok ? @project.reports.to_ary.map(&:name).reject(&:empty?).uniq : []
        { 'ok' => ok, 'reports' => listed, 'names' => names, 'messages' => messages,
          'ms' => (MainspringBridge.clock_ms - t0).round(1) }
      end

      def make(id, formats)
        raise InvalidRequest, 'no plan is open' unless @project

        report = @extra[id] || @project.reports[id]
        raise InvalidRequest, "no report #{id}" unless report

        t0 = MainspringBridge.clock_ms
        mh = TaskJuggler::MessageHandlerInstance.instance
        before = mh.messages.length
        wanted = (formats || report.get('formats').map(&:to_s)).map(&:to_s)
        unknown = wanted - EXTENSIONS.keys
        raise InvalidRequest, "unknown format #{unknown.first}" unless unknown.empty?

        out = generate(report, wanted, mh)
        if out.empty? && mh.messages.length == before
          MainspringBridge.guarded(mh) do
            mh.error('report_failed', 'TaskJuggler wrote no file for this report.', report.sourceFileInfo)
          end
        end
        { 'files' => out, 'messages' => told(mh.messages[before..]),
          'ms' => (MainspringBridge.clock_ms - t0).round(1) }
      end

      # Lets go of the project (a schedule in the same VM clears its caches).
      def close
        @project = nil
        @extra = {}
        @complete = []
        ReportsPerf.stop
      end

      private

      def scheduled(root, list, now)
        Encoding.default_external = Encoding::UTF_8
        # HTMLDocument names the program that wrote the page.
        AppConfig.appName = 'tj3'
        mh = TaskJuggler::MessageHandlerInstance.instance
        mh.reset
        mh.outputLevel = :none
        mh.hideScenario = false
        mh.trapSetup = true
        Capture.reset(now)
        previous = begin
          Dir.pwd
        rescue SystemCallError
          nil
        end
        Dir.chdir(root)
        tj = TaskJuggler.new
        ok = MainspringBridge.guarded(mh) { tj.parse(list.map { |f| File.join(root, f) }) } &&
             MainspringBridge.guarded(mh) { tj.schedule } && mh.errors.zero?
        [tj.project, ok, told(mh.messages)]
      ensure
        Capture.reset(nil)
        MainspringBridge.restore_dir(previous)
      end

      # What tj3 writes: the reports with a format and a file name (`.` is its standard output).
      def reports
        all = @project.reports.to_ary.dup
        all.each { |r| r.set('selfcontained', true) }
        @extra = all.select { |r| r.sourceFileInfo&.fileName == File.join(TJBridge::WORKSPACE, EXTRA) }
                    .to_h { |r| [r.fullId, r] }
        @extra.each_value { |r| @project.reports.removeProperty(r) }
        @project.reports.index
        all.reject { |r| r.get('formats').empty? || ['', '.'].include?(r.name) }.map do |r|
          src = Serializer.source(r.sourceFileInfo, TJBridge::WORKSPACE)
          extra = @extra.key?(r.fullId)
          title = r.get('title')
          { 'id' => r.fullId, 'name' => r.name, 'title' => title && title.to_s,
            'kind' => r.typeSpec.to_s, 'formats' => r.get('formats').map(&:to_s),
            'extra' => extra,
            'file' => extra ? nil : src && src['file'], 'line' => extra ? nil : src && src['line'] }
        end
      end

      # Native tj3 ends with this error when it comes to such a report.
      def nameless
        mh = TaskJuggler::MessageHandlerInstance.instance
        before = mh.messages.length
        @project.reports.to_ary.each do |r|
          next unless r.name == '' && !r.get('formats').empty?

          mh.warning('report_without_name',
                     "Report #{r.fullId} has output formats requested, but the file name is empty.",
                     r.sourceFileInfo)
        end
        told(mh.messages[before..])
      end

      # What the plan says of each task's completion, before any report asks for it.
      def completions
        @project.tasks.to_ary.flat_map do |task|
          task.data.compact.map { |s| [s, s.instance_variable_get(:@complete)] }
        end
      end

      def generate(report, wanted, mh)
        FileUtils.rm_rf(OUT)
        FileUtils.mkdir_p(OUT)
        # Report#generateTJP writes to the working directory.
        previous = Dir.pwd
        Dir.chdir(OUT)
        zone = TaskJuggler::TjTime.timeZone
        ReportsPerf.start(@project)
        @complete.each { |scenario, value| scenario.instance_variable_set(:@complete, value) }
        MainspringBridge.guarded(mh) do
          @project.reportContexts.push(TaskJuggler::ReportContext.new(@project, report))
          begin
            report.generate(wanted.map(&:to_sym))
          rescue TaskJuggler::TjException, StandardError => e
            # A condition TaskJuggler cannot evaluate has no message of its own, and some
            # definitions end in a Ruby error ("comparison of String with 3 failed").
            mh.error('report_failed', e.message, report.sourceFileInfo) if e.message.to_s != ''
          ensure
            # Not `pop`: an error in an embedded report leaves the ones around it here.
            @project.reportContexts.clear
          end
          true
        end
        ObjectSpace.each_object(File) { |f| f.flush if !f.closed? && f.path.to_s.start_with?(OUT) }
        read_back(wanted)
      ensure
        MainspringBridge.restore_dir(previous)
        TaskJuggler::TjTime.setTimeZone(zone) if zone
      end

      def read_back(wanted)
        Dir.children(OUT).sort.map do |name|
          format = wanted.find { |f| EXTENSIONS[f].include?(File.extname(name)) } || 'ctags'
          text = MainspringBridge.normalize_text(File.binread(File.join(OUT, name)))
          { 'name' => name, 'format' => format, 'text' => text }
        end
      end

      def told(messages)
        Serializer.messages(messages, TJBridge::WORKSPACE)
      end
    end

    TaskJuggler::Report.prepend(Files)
    TaskJuggler::ReportTableLine.prepend(Beats)
  end
end
