# Terminal's shell integration for fish, run after the person's config by
# --init-command. It prints the marks src/marks.ts reads, each carrying this
# run's token, and takes a command Terminal dispatches as one line placed
# whole in the command line. It writes nothing into the person's files, and
# keeps the token out of the environment: a program the shell runs can't
# print a mark Terminal trusts.

status is-interactive; or return 0
set -q __mt_token; and return 0

set -g __mt_dir $MATTER_TERMINAL_DIR
set -e MATTER_TERMINAL_DIR
test -n "$__mt_dir"; and test -r "$__mt_dir/token"; or return 0
read -g __mt_token <"$__mt_dir/token"
command rm -f -- "$__mt_dir/token"
if not string match -qr '^[0-9a-f]{32}$' -- "$__mt_token"
    set -e __mt_token
    return 0
end

# A value escaped so it can't end the mark: \ as \\, ; and controls as \xHH.
function __mt_escape
    set -l s (string replace -a '\\' '\\\\' -- $argv[1] | string replace -a ';' '\\x3b' |
        string replace -a \t '\\x09' | string join '\\x0a')
    if string match -qr '[\x00-\x1f\x7f]' -- "$s"
        set -l out
        for char in (string split '' -- "$s")
            if string match -qr '[\x00-\x1f\x7f]' -- "$char"
                set -a out (printf '\\\\x%02x' "'$char")
            else
                set -a out $char
            end
        end
        set s (string join '' -- $out)
    end
    printf '%s' "$s"
end

# One mark: the OSC number, the token, then its fields; the token is added here.
function __mt_mark
    printf '\e]%s;mt=%s;%s\a' $argv[1] $__mt_token $argv[2]
end

set -g __mt_running 0
set -g __mt_gen 0
set -g __mt_run ''

function __mt_postexec --on-event fish_postexec
    set -l ret $status
    if test $__mt_running = 1
        __mt_mark 133 "D;$ret"
        set -g __mt_running 0
    end
end

function __mt_prompt --on-event fish_prompt
    set -g __mt_gen (math $__mt_gen + 1)
    __mt_mark 133 "A;cwd="(__mt_escape "$PWD")";gen=$__mt_gen"
    __mt_mark 133 B
end

function __mt_preexec --on-event fish_preexec
    set -l fields "C;cl="(__mt_escape "$argv[1]")
    if test -n "$__mt_run"
        set fields "$fields;run=$__mt_run"
        set -g __mt_run ''
    end
    set -g __mt_running 1
    __mt_mark 133 "$fields"
end

# The prompt's end is marked after whatever the person's prompt draws.
if functions -q fish_prompt
    functions -c fish_prompt __mt_user_prompt
else
    function __mt_user_prompt
        printf '%s> ' (prompt_pwd)
    end
end
function fish_prompt
    __mt_user_prompt
end

# Terminal dispatches a command by writing it to a file of this run's own and
# pressing a key nobody types (Ctrl+Alt+Shift+F12). It runs only from an empty
# command line; else the line stays as it was and Terminal hears why.
function __mt_dispatch
    set -l file "$__mt_dir/run"
    test -f "$file"; or return 0
    set -l payload (string collect -N <"$file")
    command rm -f -- "$file"
    set -l lines (string split \n -- "$payload")
    test (count $lines) -ge 4; or return 0
    set -l run $lines[1]
    set -l cmd (string join \n -- $lines[4..-1] | string collect -N)
    test -n "$run"; or return 0
    set -l why
    if test "$lines[2]" != "$__mt_gen"; or test "$lines[3]" != (__mt_escape "$PWD")
        set why drift
    else if test -n (commandline | string collect)
        set why line
    end
    if test -n "$why"
        __mt_mark 6973 "refused;run=$run;why=$why"
        return 0
    end
    set -g __mt_run $run
    commandline -r -- "$cmd"
    commandline -f execute
end
for mode in default insert
    bind -M $mode \e\[24\;8~ __mt_dispatch
end

__mt_mark 6973 "hello;shell=fish;dispatch=1"
