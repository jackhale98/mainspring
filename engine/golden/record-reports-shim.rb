# SPDX-License-Identifier: GPL-2.0-or-later
#
# record-reports-shim.rb - loaded with `ruby -r` into the tj3 process of record-reports.mjs, after
# cross-check-shim.rb (which pins the clock). Every report is `selfcontained`, as in the app
# (engine/bridge/reports.rb); `selfcontained` in the plan's text would be the same, once per report.
#
# TaskJuggler never closes the file of an iCalendar report, so its text only reaches the disk when the
# process ends: nothing to do here.
module MainspringSelfcontained
  def generate(*)
    @project.reports.each { |r| r.set('selfcontained', true) }
    super
  end
end
TaskJuggler::Report.prepend(MainspringSelfcontained)
