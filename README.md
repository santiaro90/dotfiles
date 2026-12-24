# Dotfiles

macOS config for zsh, WezTerm, tmux, Neovim, git, yazi and Claude Code.

## Install

The repo must live at `~/Projects/dotfiles` — the scripts hardcode that path.

```sh
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/santiaro90/dotfiles/main/scripts/install.sh)"
```

`install.sh` creates an SSH key and waits for you to add it to GitHub, then installs
Homebrew, clones this repo, runs `brew bundle`, writes `export ZDOTDIR=$HOME/.zsh`
into `~/.zshenv` (zsh needs this before anything else is sourced), pulls the local
model (6.5 GB), and calls `link_config.sh`, `macos.sh` and `keyboard.sh`. It lists anything that failed at the end.

From a clone, `scripts/install.sh --dry-run` prints every change without making it.

By hand afterwards:

- Restart, then sign in to the apps and `claude`, and run `gh auth login`.
- Open Rectangle once and grant it Accessibility access.
- Open MonitorControl once and turn on Start at Login. It needs no Accessibility access:
  F1/F2 on the NuPhy send F18/F19, which it uses as shortcuts for monitor brightness.
- In Helium, install [Page Assist](https://chromewebstore.google.com/detail/page-assist-a-web-ui-for/jfgfiigpkhlkbnfnbobbkinehhfdhndo)
  and pick `qwen3.5:9b`. Its sidebar chats with the current page through Ollama.
- Set the text size in System Settings > Accessibility > Display.
- Install Xcode, Numbers, DaVinci Resolve, AmpliTube and LightCraft.

`macos.sh` holds the system settings and `keyboard.sh` the keyboard ones. Each can be
re-run on its own.

`nuphy.keymap` is the NuPhy Air75 V2's own keymap, stored on the keyboard. With it
plugged in by USB, `scripts/nuphy.swift load` writes the file to the keyboard and
`scripts/nuphy.swift dump > scripts/nuphy.keymap` saves changes made in VIA.

`link_config.sh` is idempotent and safe to re-run on its own after adding a file to
the link map.

## Local overrides

Nothing here holds work or machine-specific config. These files are gitignored or
outside the repo, and you create them by hand:

| File | Purpose |
| --- | --- |
| `~/.gitconfig.local` | Work identity and one-off aliases |
| `~/.zsh/.zprofile.local` | Machine-specific exports |
| `~/.zsh/.zshrc.local` | Machine-specific shell setup |
| `~/.zsh/.aliases.local` | Work aliases |

## Claude Code

`claude/` is linked as `~/.claude`. `claude/.gitignore` whitelists what is tracked:
setup only, never memories or session data.

## Notes

- `brew bundle` only installs. It never removes anything already on the machine, so
  the Brewfile can stay narrower than `brew list`.
- `wezterm/attention.sh <pane-id>` flags a pane as wanting you, which lists its
  workspace in the status bar until you look at it. `wezterm/focus-pane.sh
  <pane-id>` is the way back: it switches workspace and tab to reach any pane.
  Both default to the calling pane, so anything long-running can end with
  `attention.sh`. Leader `b` jumps to the next flagged pane wherever it is.
  `claude/notify.sh` raises the flag when a session wants you.
