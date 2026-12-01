# See .zshenv here.
if [[ -n ${__mt_user_zdotdir+x} ]]; then ZDOTDIR=$__mt_user_zdotdir; else unset ZDOTDIR; fi
if [[ -r ${ZDOTDIR:-$HOME}/.zprofile ]]; then source "${ZDOTDIR:-$HOME}/.zprofile"; fi
if [[ -n ${ZDOTDIR+x} ]]; then __mt_user_zdotdir=$ZDOTDIR; else unset __mt_user_zdotdir; fi
ZDOTDIR=$__mt_zdotdir
