// Same POSIX quoting used by the trusted Git test fixtures.
const shellQuote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";

/** Keep the exact Node, arguments and process identity even when its path contains spaces. */
export function nodeExecutableFixture(source: string, interpreter = process.execPath): string {
  // The shell execs Node; Node treats the exec line as a string followed by a comment.
  return "#!/bin/sh\n':' //; exec " + shellQuote(interpreter) + ' "$0" "$@"\n;\n' + source + "\n";
}
