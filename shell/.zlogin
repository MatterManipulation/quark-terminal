# See .zshenv here. The last file a login zsh reads: ZDOTDIR is theirs from here
# on. Each file ends with a command that succeeds, so the first prompt's status
# is the person's, not a missing file's.
__mt_integration=$__mt_zdotdir/integration.zsh
if [[ -n ${__mt_user_zdotdir+x} ]]; then ZDOTDIR=$__mt_user_zdotdir; else unset ZDOTDIR; fi
unset __mt_zdotdir __mt_user_zdotdir
if [[ -r ${ZDOTDIR:-$HOME}/.zlogin ]]; then source "${ZDOTDIR:-$HOME}/.zlogin"; fi
# The integration loads last, after everything the person's files set up.
source "$__mt_integration"
unset __mt_integration
