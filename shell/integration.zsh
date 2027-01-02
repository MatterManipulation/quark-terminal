# Terminal's shell integration for zsh, loaded after the person's startup
# files (the last of them a login shell reads). It prints the marks
# src/marks.ts reads, each carrying this run's token, and takes a command
# Terminal dispatches as one line placed whole in the buffer, only at the
# prompt and folder it was approved at. It writes nothing into the person's
# files, and the token stays in this shell alone: never exported, whatever
# allexport says, never traced, whatever xtrace says, and never in a prompt
# string, which can be exported.

[[ -o interactive ]] || return 0
(( ${+__mt_token} )) && return 0

__mt_load() {
  setopt localoptions noxtrace noallexport
  typeset -g __mt_dir=${MATTER_TERMINAL_DIR-}
  unset MATTER_TERMINAL_DIR
  [[ -n $__mt_dir && -r $__mt_dir/token ]] || return 1
  zmodload -F zsh/files b:zf_rm 2>/dev/null || return 1
  local token
  token=$(<"$__mt_dir/token")
  zf_rm -f -- "$__mt_dir/token"
  [[ $token =~ '^[0-9a-f]{32}$' ]] || return 1
  typeset -g +x __mt_token=$token
}
if ! __mt_load; then
  unfunction __mt_load
  return 0
fi
unfunction __mt_load

# A value escaped so it can't end the mark: \ as \\, ; and controls as \xHH.
__mt_escape() {
  emulate -L zsh
  local s=${1//\\/\\\\}
  s=${s//;/\\x3b}
  # A pasted script's own controls at once; any other, which few commands have,
  # one character at a time, each in a process of its own.
  s=${s//$'\n'/\\x0a}
  s=${s//$'\t'/\\x09}
  if [[ $s == *[[:cntrl:]]* ]]; then
    local out= char
    for char in ${(s::)s}; do
      if [[ $char == [[:cntrl:]] ]]; then
        out+=$(printf '\\x%02x' "'$char")
      else
        out+=$char
      fi
    done
    s=$out
  fi
  REPLY=$s
}

# One mark: the OSC number, the token, then its fields; the token is added
# here, where nothing traces it.
__mt_mark() {
  setopt localoptions noxtrace
  builtin print -rn -- $'\e]'"$1;mt=$__mt_token;$2"$'\a'
}

typeset -gi __mt_running=0 __mt_bang=0 __mt_gen=0
typeset -g __mt_run=

# First of the prompt hooks: the status of what ran, before anything else prints.
__mt_precmd_first() {
  local ret=$?
  if (( __mt_running )); then
    __mt_mark 133 "D;$ret"
    __mt_running=0
  fi
  if (( __mt_bang )); then
    setopt banghist
    __mt_bang=0
  fi
  __mt_run=
}

# Last of the prompt hooks: a prompt starts, the shell's nth, in this folder,
# and input begins with it.
__mt_precmd_last() {
  (( __mt_gen++ ))
  __mt_escape "$PWD"
  __mt_mark 133 "A;cwd=$REPLY;gen=$__mt_gen"
  __mt_mark 133 "B"
}

__mt_preexec() {
  if (( __mt_bang )); then
    setopt banghist
    __mt_bang=0
  fi
  __mt_escape "${1:-$3}"
  local fields="C;cl=$REPLY"
  [[ -n $__mt_run ]] && fields+=";run=$__mt_run"
  __mt_run=
  __mt_running=1
  __mt_mark 133 "$fields"
}

# Terminal dispatches a command by writing it to a file of this run's own and
# pressing a key nobody types (Ctrl+Alt+Shift+F12). The command runs only at
# the prompt and in the folder it was approved at, from a clean line: empty,
# not a continuation; else the line stays as it was and Terminal hears why.
# Keys typed after the dispatch key reach what runs, as in any terminal.
__mt_dispatch() {
  local file=$__mt_dir/run
  [[ -f $file ]] || return 0
  local payload
  payload=$(<"$file")
  zf_rm -f -- "$file"
  local -a head
  head=("${(@f)payload}")
  (( ${#head} >= 4 )) || return 0
  local run=$head[1] gen=$head[2] cwd=$head[3]
  local command=${payload#*$'\n'*$'\n'*$'\n'}
  [[ -n $run ]] || return 0
  __mt_escape "$PWD"
  local why=
  if [[ $gen != $__mt_gen || $cwd != $REPLY ]]; then why=drift
  elif [[ $CONTEXT != start ]]; then why=continuation
  elif [[ -n $BUFFER ]]; then why=line
  fi
  if [[ -n $why ]]; then
    __mt_mark 6973 "refused;run=$run;why=$why"
    return 0
  fi
  __mt_run=$run
  # The command is the person's approved text, as it is: no history expansion.
  if [[ -o banghist ]]; then
    unsetopt banghist
    __mt_bang=1
  fi
  BUFFER=$command
  CURSOR=${#BUFFER}
  zle .accept-line
}

zle -N __mt_dispatch
bindkey -M emacs $'\e[24;8~' __mt_dispatch
bindkey -M viins $'\e[24;8~' __mt_dispatch
bindkey -M vicmd $'\e[24;8~' __mt_dispatch

autoload -Uz add-zsh-hook
precmd_functions=(__mt_precmd_first ${precmd_functions:#__mt_precmd_*} __mt_precmd_last)
add-zsh-hook preexec __mt_preexec

__mt_mark 6973 "hello;shell=zsh;dispatch=1"
