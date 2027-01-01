# What bash-preexec before 0.7 does to a shell, in a few lines: it sets itself
# up after the first prompt's commands, keeps the DEBUG trap, and takes the next
# command for the person's, one of the prompt's own included.
__bp_interactive_mode() { __bp_waiting=1; }
__bp_precmd() {
  __bp_last_ret_value=$?
  local each
  for each in "${precmd_functions[@]}"; do
    (exit "$__bp_last_ret_value")
    "$each"
  done
  return "$__bp_last_ret_value"
}
__bp_debug() {
  [[ -n ${__bp_waiting-} && -z ${READLINE_POINT+x} ]] || return 0
  __bp_waiting=
  [[ ${PROMPT_COMMAND[*]} != *"$BASH_COMMAND"* ]] || return 0
  local each line
  line=$(HISTTIMEFORMAT='' history 1)
  for each in "${preexec_functions[@]}"; do "$each" "${line#*[0-9]  }"; done
}
__bp_install() {
  trap __bp_debug DEBUG
  eval "set -- $__bp_trap_string"
  unset __bp_trap_string
  __bp_before=${3:-:}
  __bp_trap() { eval "$__bp_before"; }
  preexec_functions+=(__bp_trap)
  PROMPT_COMMAND=$'__bp_precmd\n'${PROMPT_COMMAND/"$__bp_install_string"/:}$'\n__bp_interactive_mode'
  __bp_precmd
  __bp_interactive_mode
}
__bp_install_string=$'__bp_trap_string=$(trap -p DEBUG)\ntrap - DEBUG\n__bp_install'
PROMPT_COMMAND=${PROMPT_COMMAND:+$PROMPT_COMMAND$'\n'}$__bp_install_string
