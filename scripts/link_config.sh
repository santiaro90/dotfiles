#! /bin/bash
# Link the configs. Safe to re-run. With DRY_RUN set, prints each change instead of making it.

bat_dir=$HOME/.config/bat
dotfiles_dir=$HOME/Projects/dotfiles
zsh_dir=${ZDOTDIR:-"$HOME/.zsh"}
zim_dir=${ZIM_HOME:-"$HOME/.zsh/.zim"}
tmux_dir=$HOME/.config/tmux
status=0

# Exit if the repo doesn't exist
if [ ! -d "$dotfiles_dir" ]; then
    echo "Error: $dotfiles_dir doesn't exist"
    echo "Please clone the dotfiles repo to $dotfiles_dir"
    exit 1
fi

run() {
    if [ -n "$DRY_RUN" ]; then echo "+ $*"; else "$@"; fi
}

# Create required directories
[ -d "$bat_dir" ] || run mkdir -p "$bat_dir"
[ -d "$zim_dir" ] || run mkdir -p "$zim_dir"
[ -d "$zsh_dir" ] || run mkdir -p "$zsh_dir"
[ -d "$tmux_dir" ] || run mkdir -p "$tmux_dir"

# Relink unless the symlink already points at this exact source, so renamed or
# moved sources heal instead of leaving a stale link in place.
link() {
    local src=$dotfiles_dir/$1 dest=$2
    [ "$(readlink "$dest")" != "$src" ] || return 0
    # ln would overwrite a real file, and put the link inside a real directory
    if [ -e "$dest" ] && [ ! -L "$dest" ]; then
        if [ -e "$dest.bak" ] || [ -L "$dest.bak" ]; then
            echo "Error: can't back up $dest, $dest.bak already exists" >&2
            status=1
            return
        fi
        echo "Moving $dest to $dest.bak"
        run mv "$dest" "$dest.bak" || { status=1; return; }
    fi
    run ln -fsn "$src" "$dest" || status=1
}

link ardia "$HOME/.config/ardia"
link bat/config "$bat_dir/config"
link bat/themes "$bat_dir/themes"
link btop "$HOME/.config/btop"
link claude "$HOME/.claude"
link editorconfig "$HOME/.editorconfig"
link git/gitconfig "$HOME/.gitconfig"
link git/gitignore "$HOME/.gitignore"
link glow "$HOME/.config/glow"
link lsd "$HOME/.config/lsd"
link nvim "$HOME/.config/nvim"
link starship.toml "$HOME/.starship.toml"
link tmux/tmux.conf "$HOME/.config/tmux/tmux.conf"
link wezterm "$HOME/.config/wezterm"
link yazi "$HOME/.config/yazi"
link zsh/aliases.zsh "$zsh_dir/.aliases.zsh"
link zsh/keybindings.zsh "$zsh_dir/.keybindings.zsh"
link zsh/zfunc "$zsh_dir/.zfunc"
link zsh/zim.zsh "$zsh_dir/.zim.zsh"
link zsh/zimrc "$zsh_dir/.zimrc"
link zsh/zprofile "$zsh_dir/.zprofile"
link zsh/zshrc "$zsh_dir/.zshrc"

if [ -n "$DRY_RUN" ]; then run bat cache --build; else bat cache --build >/dev/null 2>&1 || status=1; fi

exit $status
