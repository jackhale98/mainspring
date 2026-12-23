# ADR-0027: Import from Microsoft Project

Status: **Accepted**, 2026-12-23. The user asked for a way to try the app with an existing Microsoft Project plan, and agreed to an
importer of our own for Project's XML, after release 6 and before OneDrive and Dropbox.

## Context

- `mpp2tjp` (GPLv2) converts Project files to TaskJuggler. It is a Java program registered in 2009.
- MPXJ (LGPL 2.1 or later) is the maintained reader of `.mpp`. It is Java, depends on Apache POI (Apache 2.0), and lists no TaskJuggler
  output. A copy compiled for the browser would be large, and Apache 2.0 code may not ship beside TaskJuggler's GPL-2.0-only code.
- Project saves a plan as XML with a published schema (MSPDI). A browser can read XML by itself. `dproject` (MIT) reads it too.
- TaskJuggler can write that XML (`mspxml`), but not read it.

## Decision

1. **The app reads Project's XML, in the browser.** No server, and the file does not leave the device. It does not read `.mpp`; it
   says how to save one as XML.
2. **The converter is ours.** T31 decides whether `dproject` reads the XML or the browser's own parser does, by size and by what each
   reads of calendars and baselines.
3. **The result is an ordinary `.tjp`** that native `tj3` accepts. Nothing of the import is needed afterwards.
4. **TaskJuggler makes the schedule, not Project,** so dates can differ. The converter writes what determines the dates (effort,
   duration, links, constraints, calendars). It does not pin tasks to Project's dates to make them match.
5. **Nothing is dropped without a word.** A report lists what was not taken over, and each task whose dates differ from the file's.
6. **Project's baseline becomes a named baseline** (ADR-0026).

## Consequences

- Fixtures are files we write or that are free to share; no plan of a real organization goes into the repository.
- An export to Project's XML, and other formats, are not part of this.
