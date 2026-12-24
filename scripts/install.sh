#! /bin/bash
# Run on a new Mac straight from GitHub (see README), so the repo may not exist
# yet. Safe to re-run. With --dry-run, prints each change instead of making it.
dotfiles_dir=$HOME/Projects/dotfiles
ssh_key=$HOME/.ssh/id_ed25519
brew_prefix=/opt/homebrew
host_key_check=accept-new
failed=()

case "$1" in
"") ;;
--dry-run)
    export DRY_RUN=1
    host_key_check=yes # don't add GitHub to known_hosts
    ;;
*)
    echo "Usage: install.sh [--dry-run]" >&2
    exit 2
    ;;
esac

run() {
    if [ -n "$DRY_RUN" ]; then echo "+ $*"; else "$@"; fi
}

# The repo's own scripts handle DRY_RUN, but in a dry run it may not be cloned
run_script() {
    if [ -f "$2" ]; then "$@"; else run "$@"; fi
}

# Note a failure and carry on, to list them all at the end
step() {
    local name=$1
    shift
    "$@" || failed+=("$name")
}

github_auth() {
    ssh -T -o StrictHostKeyChecking=$host_key_check git@github.com 2>&1 | grep -q 'successfully authenticated'
}

copy_ssh_key() { pbcopy <"$ssh_key.pub"; }

wait_for_github() {
    while true; do
        read -rp "Press Enter once the key is on GitHub (ctrl-c to quit) " </dev/tty || return 1
        github_auth && return
        echo "GitHub still rejects the key."
    done
}

install_homebrew() {
    /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
}

set_zdotdir() { echo 'export ZDOTDIR=$HOME/.zsh' >>"$HOME/.zshenv"; }

install_node() { fnm install --lts && fnm default lts-latest; }

# The hooks in claude/settings.json call graphify. Its installer also appends to
# CLAUDE.md, which is tracked here, so run it in a scratch home and keep the skill.
install_graphify() {
    local tmp graphify=$HOME/.local/bin/graphify
    tmp=$(mktemp -d) &&
        uv tool install graphifyy &&
        (cd "$tmp" && HOME=$tmp "$graphify" install) &&
        mkdir -p "$HOME/.claude/skills" &&
        cp -R "$tmp/.claude/skills/graphify" "$HOME/.claude/skills/"
}

allow_shell() { echo "$1" | sudo tee -a /etc/shells >/dev/null; }

# GitHub needs this machine's key before the repo can be cloned
if ! github_auth; then
    [ -f "$ssh_key" ] || run ssh-keygen -t ed25519 -f "$ssh_key" || exit 1
    run ssh-add --apple-use-keychain "$ssh_key"
    run copy_ssh_key
    echo "Public key copied to the clipboard. Add it at https://github.com/settings/ssh/new"
    run open https://github.com/settings/ssh/new
    run wait_for_github || exit 1
fi

# Homebrew also installs the command line tools git comes from
[ -x "$brew_prefix/bin/brew" ] || run install_homebrew || exit 1
[ -x "$brew_prefix/bin/brew" ] && eval "$("$brew_prefix/bin/brew" shellenv)"

[ -d "$HOME/Projects" ] || run mkdir -p "$HOME/Projects"
[ -d "$dotfiles_dir" ] || run git clone git@github.com:santiaro90/dotfiles.git "$dotfiles_dir" || exit 1

step "brew bundle" run brew bundle install --file="$dotfiles_dir/Brewfile"
run brew cleanup

# ZSH won't load properly if $ZDOTDIR is being set in .zsh/.zprofile.
# Therefore, ~/.zshenv needs to exist and have set the variable, before
# everything else is sourced.
grep -qs 'export ZDOTDIR=$HOME/.zsh' "$HOME/.zshenv" || run set_zdotdir

step "link_config.sh" run_script /bin/bash "$dotfiles_dir/scripts/link_config.sh"

# Mason needs npm for most language servers
step "node" run install_node
step "graphify" run install_graphify
step "ollama model" run ollama pull qwen3.5:9b

# Use Homebrew's zsh as the login shell
brew_zsh=$brew_prefix/bin/zsh
if [ "$(dscl . -read "/Users/$USER" UserShell | awk '{print $2}')" != "$brew_zsh" ]; then
    grep -qx "$brew_zsh" /etc/shells || run allow_shell "$brew_zsh"
    step "login shell" run sudo chsh -s "$brew_zsh" "$USER"
fi

step "macos.sh" run_script /bin/bash "$dotfiles_dir/scripts/macos.sh"
step "keyboard.sh" run_script /bin/bash "$dotfiles_dir/scripts/keyboard.sh"
[ ! -d /Applications/logioptionsplus.app ] || step "mouse.py" run "$dotfiles_dir/scripts/mouse.py" load

if [ ${#failed[@]} -gt 0 ]; then
    printf 'Failed: %s\n' "${failed[@]}"
    echo "Fix the errors above, then re-run $dotfiles_dir/scripts/install.sh"
    exit 1
fi
[ -z "$DRY_RUN" ] || { echo "Dry run finished, nothing was changed."; exit; }
echo "Done. Restart the Mac to apply every setting."
