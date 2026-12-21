# The stand-in of setup.sh of the ITS3 test programs (the tree mosaix_test), for the ITS3 test tool
# (TestTools/ITS3, D3 and D18 of #472). It is NOT the real script: what the real one does is in the list
# "To confirm at the bench" of TestTools/ITS3/docs/poc/progress.md.
#
#   source setup.sh load
#
# With the word load: the environment of the test programs. It sets ITS3_STANDIN_LOADED=1, puts the folder bin/ of
# this tree first on the PATH, and exports ITS3_STANDIN_MULTILINE, a value with a line break. It also does what a real
# script of this kind may do to the shell that sources it: it changes its arguments (shift, set --). Any other word: a
# usage line, and exit 1 (which ends the shell that sources it).
#
# For the tests: when ITS3_STANDIN_CALLS names a file, it appends one JSON line there. Without it, it writes nothing
# anywhere: the tree may be read-only, and it may be the checkout of a developer.

_its3_standin_json() {
    # A text as a JSON string: \ and " escaped, a control character replaced by ?.
    local text="$1"
    text="${text//\\/\\\\}"
    text="${text//\"/\\\"}"
    text="${text//[[:cntrl:]]/?}"
    printf '"%s"' "$text"
}

if [ -n "${ITS3_STANDIN_CALLS:-}" ]; then
    _its3_standin_args=""
    for _its3_standin_arg in "$@"; do
        _its3_standin_args="${_its3_standin_args:+$_its3_standin_args, }$(_its3_standin_json "$_its3_standin_arg")"
    done
    printf '{"program": "setup.sh", "args": [%s], "cwd": %s, "loaded": %s}\n' "$_its3_standin_args" \
        "$(_its3_standin_json "$PWD")" "$([ "${ITS3_STANDIN_LOADED:-}" = 1 ] && echo true || echo false)" \
        >> "$ITS3_STANDIN_CALLS"
    unset _its3_standin_args _its3_standin_arg
fi
unset -f _its3_standin_json

if [ "${1:-}" != "load" ]; then
    echo "usage: source setup.sh load" >&2
    exit 1
fi

_its3_standin_root="$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
export ITS3_STANDIN_LOADED=1
export PATH="$_its3_standin_root/bin:$PATH"
export ITS3_STANDIN_MULTILINE="first line
second line"
unset _its3_standin_root
echo "setup.sh (stand-in): the environment of the test programs is loaded"

# What a real script of this kind may do to its caller: the arguments of the shell are gone after it.
shift
set --
