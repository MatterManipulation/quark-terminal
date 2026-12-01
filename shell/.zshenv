# Terminal's ZDOTDIR. Each of these files sources the person's own, from the
# folder their zsh would read it from, then points zsh back here for the next
# one; .zshrc loads the integration after theirs, and the last file read leaves
# ZDOTDIR as theirs, so a zsh started inside reads only their files.
__mt_zdotdir=$ZDOTDIR
if [[ -n ${MATTER_TERMINAL_ZDOTDIR+x} ]]; then
  ZDOTDIR=$MATTER_TERMINAL_ZDOTDIR
else
  unset ZDOTDIR
fi
unset MATTER_TERMINAL_ZDOTDIR
if [[ -r ${ZDOTDIR:-$HOME}/.zshenv ]]; then source "${ZDOTDIR:-$HOME}/.zshenv"; fi
# Their .zshenv may set ZDOTDIR: the files after it come from there.
if [[ -n ${ZDOTDIR+x} ]]; then __mt_user_zdotdir=$ZDOTDIR; else unset __mt_user_zdotdir; fi
ZDOTDIR=$__mt_zdotdir
