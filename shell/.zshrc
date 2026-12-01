# See .zshenv here.
if [[ -n ${__mt_user_zdotdir+x} ]]; then ZDOTDIR=$__mt_user_zdotdir; else unset ZDOTDIR; fi
# macOS's /etc/zshrc names the history file after ZDOTDIR while it is still
# Terminal's: the history is the person's, where their zsh keeps it.
if [[ ${HISTFILE-} == "$__mt_zdotdir/.zsh_history" ]]; then HISTFILE=${ZDOTDIR:-$HOME}/.zsh_history; fi
if [[ -r ${ZDOTDIR:-$HOME}/.zshrc ]]; then source "${ZDOTDIR:-$HOME}/.zshrc"; fi
if [[ -n ${ZDOTDIR+x} ]]; then __mt_user_zdotdir=$ZDOTDIR; else unset __mt_user_zdotdir; fi
if [[ -o login ]]; then
  # .zlogin follows, and the integration loads after it: a .zlogin that
  # resets the prompt hooks can't undo it.
  ZDOTDIR=$__mt_zdotdir
else
  source "$__mt_zdotdir/integration.zsh"
  # No .zlogin follows: ZDOTDIR is theirs from here on.
  if [[ -n ${__mt_user_zdotdir+x} ]]; then ZDOTDIR=$__mt_user_zdotdir; else unset ZDOTDIR; fi
  unset __mt_zdotdir __mt_user_zdotdir
fi
