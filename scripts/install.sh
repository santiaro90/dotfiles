#! /bin/bash
# Run on a new Mac straight from GitHub (see README), so the repo may not exist
# yet. Safe to re-run.
dotfiles_dir=$HOME/Projects/dotfiles
ssh_key=$HOME/.ssh/id_ed25519
failed=()

github_auth() {
    ssh -T -o StrictHostKeyChecking=accept-new git@github.com 2>&1 | grep -q 'successfully authenticated'
}

# GitHub needs this machine's key before the repo can be cloned
if ! github_auth; then
    if [ ! -f "$ssh_key" ]; then
        ssh-keygen -t ed25519 -f "$ssh_key" || exit 1
    fi
    ssh-add --apple-use-keychain "$ssh_key"
    pbcopy <"$ssh_key.pub"
    echo "Public key copied to the clipboard. Add it at https://github.com/settings/ssh/new"
    open https://github.com/settings/ssh/new

    while true; do
        read -rp "Press Enter once the key is on GitHub (ctrl-c to quit) " </dev/tty || exit 1
        github_auth && break
        echo "GitHub still rejects the key."
    done
fi

# Install Homebrew, which also installs the command line tools git comes from
HOMEBREW_PREFIX="/opt/homebrew"

[ -x "$HOMEBREW_PREFIX/bin/brew" ] ||
    /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)" || exit 1
eval "$("$HOMEBREW_PREFIX/bin/brew" shellenv)"

mkdir -p "$HOME/Projects"
[ -d "$dotfiles_dir" ] || git clone git@github.com:santiaro90/dotfiles.git "$dotfiles_dir" || exit 1

brew bundle install --file="$dotfiles_dir/Brewfile" || failed+=("brew bundle")
brew cleanup

# ZSH won't load properly if $ZDOTDIR is being set in .zsh/.zprofile.
# Therefore, ~/.zshenv needs to exist and have set the variable, before
# everything else is sourced.
grep -qs 'export ZDOTDIR=$HOME/.zsh' "$HOME/.zshenv" ||
    echo 'export ZDOTDIR=$HOME/.zsh' >>"$HOME/.zshenv"

"$HOMEBREW_PREFIX/bin/bash" "$dotfiles_dir/scripts/link_config.sh" || failed+=("link_config.sh")

# Mason needs npm for most language servers
{ fnm install --lts && fnm default lts-latest; } || failed+=("node")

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
install_graphify || failed+=("graphify")

# Use Homebrew's zsh as the login shell
brew_zsh=$HOMEBREW_PREFIX/bin/zsh
if [ -x "$brew_zsh" ] && [ "$(dscl . -read "$HOME" UserShell | awk '{print $2}')" != "$brew_zsh" ]; then
    grep -qx "$brew_zsh" /etc/shells || echo "$brew_zsh" | sudo tee -a /etc/shells >/dev/null
    sudo chsh -s "$brew_zsh" "$USER" || failed+=("login shell")
fi

/bin/bash "$dotfiles_dir/scripts/macos.sh" || failed+=("macos.sh")

if [ ${#failed[@]} -gt 0 ]; then
    printf 'Failed: %s\n' "${failed[@]}"
    echo "Fix the errors above, then re-run $dotfiles_dir/scripts/install.sh"
    exit 1
fi
echo "Done. Restart the Mac to apply every setting."
