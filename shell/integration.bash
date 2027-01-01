# Terminal's shell integration for bash, its --init-file. It reads the
# person's own startup files as bash would have, then prints the marks
# src/marks.ts reads, each carrying this run's token, and takes a command
# Terminal dispatches as one line placed whole in readline's buffer (bash 4
# and later). It writes nothing into the person's files, and keeps the token
# out of the environment: a program the shell runs can't print a mark
# Terminal trusts.

if [[ -n ${MATTER_TERMINAL_LOGIN-} ]]; then
  unset MATTER_TERMINAL_LOGIN
  [[ -r /etc/profile ]] && . /etc/profile
  for __mt_file in ~/.bash_profile ~/.bash_login ~/.profile; do
    if [[ -r $__mt_file ]]; then
      . "$__mt_file"
      break
    fi
  done
  unset __mt_file
elif [[ -r ~/.bashrc ]]; then
  . ~/.bashrc
fi

# The token stays in this shell alone: never exported, whatever allexport
# says, never traced, whatever xtrace says, and never in PS1, which can be
# exported. While the integration loads, neither option is on.
__mt_options=$-
set +a +x

# Loads the token, or answers 1 when this shell takes no integration.
__mt_load() {
  [[ $- == *i* && -z ${__mt_token-} ]] || return 1
  __mt_dir=${MATTER_TERMINAL_DIR-}
  unset MATTER_TERMINAL_DIR
  [[ -n $__mt_dir && -r $__mt_dir/token ]] || return 1
  IFS= read -r __mt_token <"$__mt_dir/token"
  command rm -f -- "$__mt_dir/token"
  export -n __mt_token
  [[ $__mt_token =~ ^[0-9a-f]{32}$ ]] && return 0
  unset __mt_token
  return 1
}
if ! __mt_load; then
  unset -f __mt_load
  [[ $__mt_options == *a* ]] && set -a
  [[ $__mt_options == *x* ]] && set -x
  unset __mt_options
  return 0
fi
unset -f __mt_load

# A value escaped so it can't end the mark: \ as \\, ; and controls as \xHH.
# A long one with controls goes in pieces: bash counts characters from the start
# each time, and took seconds over a script of a few hundred lines.
__mt_escape() {
  local s=$1
  if ((${#s} > 512)) && [[ $s == *[[:cntrl:]]* ]]; then
    local out=
    while [[ -n $s ]]; do
      __mt_escape "${s:0:512}"
      out+=$__mt_reply
      s=${s:512}
    done
    __mt_reply=$out
    return
  fi
  s=${s//\\/\\\\}
  s=${s//;/\\x3b}
  s=${s//$'\n'/\\x0a}
  s=${s//$'\t'/\\x09}
  if [[ $s == *[[:cntrl:]]* ]]; then
    local out= char i
    for ((i = 0; i < ${#s}; i++)); do
      char=${s:i:1}
      if [[ $char == [[:cntrl:]] ]]; then
        printf -v char '\\x%02x' "'$char"
      fi
      out+=$char
    done
    s=$out
  fi
  __mt_reply=$s
}

# One mark: the OSC number, the token, then its fields; the token is added here, with
# tracing off for the moment it is printed.
__mt_mark() {
  if [[ $- == *x* ]]; then
    set +x
    builtin printf '\e]%s;mt=%s;%s\a' "$1" "$__mt_token" "$2"
    set -x
  else
    builtin printf '\e]%s;mt=%s;%s\a' "$1" "$__mt_token" "$2"
  fi
}

__mt_running=0
__mt_gen=0
__mt_at_prompt=0
__mt_bang=0
__mt_run=
__mt_history=

__mt_last_history() {
  __mt_reply=$(HISTTIMEFORMAT= builtin history 1)
}

# First of the prompt commands: the status of what ran, before anything prints.
__mt_precmd_first() {
  local ret=$?
  if ((__mt_running)); then
    __mt_mark 133 "D;$ret"
    __mt_running=0
  fi
  if ((__mt_bang)); then
    set -H
    __mt_bang=0
  fi
  __mt_run=
}

# Last of the prompt commands: the prompt starts here, and its end is marked
# in PS1 itself, after whatever the person's own prompt commands made of it.
__mt_precmd_last() {
  ((__mt_gen += 1))
  __mt_escape "$PWD"
  __mt_mark 133 "A;cwd=$__mt_reply;gen=$__mt_gen"
  __mt_mark 133 "B"
  __mt_last_history
  __mt_history=$__mt_reply
  __mt_at_prompt=1
}

# Before the first command of a line the person entered: the line, as history
# keeps it, or the command itself when history kept none (a line starting
# with a space, history off).
__mt_preexec() {
  ((__mt_at_prompt)) || return 0
  # Completion, and functions bound to keys (the dispatch key's own), run at the prompt.
  [[ -z ${COMP_LINE-} && -z ${READLINE_POINT+x} ]] || return 0
  case $BASH_COMMAND in __mt_precmd_*) return 0 ;; esac
  __mt_at_prompt=0
  if ((__mt_bang)); then
    set -H
    __mt_bang=0
  fi
  local line=$BASH_COMMAND
  __mt_last_history
  if [[ $__mt_reply != "$__mt_history" ]]; then
    line=${__mt_reply#*[0-9]  }
  fi
  __mt_escape "$line"
  local fields="C;cl=$__mt_reply"
  [[ -n $__mt_run ]] && fields+=";run=$__mt_run"
  __mt_run=
  __mt_running=1
  __mt_mark 133 "$fields"
}

if [[ $(declare -p PROMPT_COMMAND 2>/dev/null) == "declare -a"* ]]; then
  PROMPT_COMMAND=(__mt_precmd_first "${PROMPT_COMMAND[@]}" __mt_precmd_last)
else
  PROMPT_COMMAND="__mt_precmd_first${PROMPT_COMMAND:+
$PROMPT_COMMAND}
__mt_precmd_last"
fi
trap '__mt_preexec' DEBUG

__mt_dispatches=0
# Terminal dispatches a command by writing it to a file of this run's own and
# pressing a key nobody types (Ctrl+Alt+Shift+F12), which loads the line and
# then presses a second key bound, for that moment, to accepting it or to
# nothing. readline can't accept a line from a bound function itself.
if ((BASH_VERSINFO[0] >= 4)); then
  __mt_dispatches=1
  __mt_dispatch() {
    local file=$__mt_dir/run
    bind '"\e[23;8~": ""'
    [[ -f $file ]] || return 0
    local payload
    # Command substitution here re-enters Bash's parser from readline and
    # truncates the accepted command after its first word on Bash 5.2.
    IFS= read -r -d '' payload <"$file" || [[ -n $payload ]] || return 0
    command rm -f -- "$file"
    local run gen cwd rest command
    run=${payload%%$'\n'*}
    rest=${payload#*$'\n'}
    gen=${rest%%$'\n'*}
    rest=${rest#*$'\n'}
    cwd=${rest%%$'\n'*}
    command=${rest#*$'\n'}
    [[ -n $run && $command != "$rest" ]] || return 0
    __mt_escape "$PWD"
    local why=
    if [[ $gen != "$__mt_gen" || $cwd != "$__mt_reply" ]]; then
      why=drift
    elif [[ -n $READLINE_LINE ]]; then
      why=line
    fi
    if [[ -n $why ]]; then
      __mt_mark 6973 "refused;run=$run;why=$why"
      return 0
    fi
    __mt_run=$run
    # The command is the person's approved text, as it is: no history expansion.
    if [[ $- == *H* ]]; then
      set +H
      __mt_bang=1
    fi
    READLINE_LINE=$command
    READLINE_POINT=${#READLINE_LINE}
    bind '"\e[23;8~": accept-line'
  }
  for __mt_keymap in emacs vi-insert vi-command; do
    bind -m "$__mt_keymap" -x '"\e[22;8~": __mt_dispatch'
    bind -m "$__mt_keymap" '"\e[24;8~": "\e[22;8~\e[23;8~"'
    bind -m "$__mt_keymap" '"\e[23;8~": ""'
  done
  unset __mt_keymap
fi

__mt_mark 6973 "hello;shell=bash;dispatch=$__mt_dispatches"
[[ $__mt_options == *a* ]] && set -a
[[ $__mt_options == *x* ]] && set -x
unset __mt_options
