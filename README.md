# Dotfiles

macOS config for zsh, WezTerm, tmux, Neovim, git, yazi and Claude Code.

## Install

The repo must live at `~/Projects/dotfiles` — the scripts hardcode that path.

```sh
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/santiaro90/dotfiles/main/scripts/install.sh)"
```

`install.sh` pauses for you to add a new SSH key to GitHub, then installs and configures
everything, including a 6.5 GB local model. It lists anything that failed at the end.

From a clone, `scripts/install.sh --dry-run` prints every change without making it.

By hand afterwards:

- Restart, then sign in to the apps and `claude`, and run `gh auth login`.
- Open Rectangle and Logi Options+ once and allow both in System Settings > Privacy &
  Security > System & App Protection Override (Accessibility before macOS 27.3). Window
  shortcuts and mouse mappings do nothing without it. To hide the blue menu bar badge,
  click the "i" beside each app there and turn off its Live Activity.
- Open MonitorControl once and turn on Start at Login. It needs no Accessibility access:
  F1/F2 on the NuPhy send F18/F19, which it uses as shortcuts for monitor brightness.
- Make Ardia the default browser. In its Settings > Plugins, install Command Line so Claude
  Code and Codex can drive it.
  Its installer rejects a symlinked `~/.claude`, so link the skill for Claude by hand:
  `ln -s ~/.agents/skills/ardia ~/.claude/skills/ardia`.
- In Ardia's Settings > Plugins, turn on AI Chat. It needs `claude` signed in, and `codex` for GPT models.
- Run `scripts/ardia.sh` and add the 1Password, Claude, ChatGPT and Page Assist extensions from
  the pages it opens. Sign in to the first three, and pick `qwen3.5:9b` in Page Assist.
- Set the text size in System Settings > Accessibility > Display.
- Install Xcode, Numbers, DaVinci Resolve, AmpliTube and LightCraft.

## Re-running parts

Each script in `scripts/` also works on its own:

| Script | Purpose |
| --- | --- |
| `link_config.sh` | Links the configs. Re-run after adding a file to its list |
| `macos.sh` | System settings |
| `keyboard.sh` | Keyboard settings |
| `nuphy.swift load` | Writes `nuphy.keymap` to the NuPhy Air75 V2, over USB only |
| `ardia.sh` | Opens the store page of each missing Ardia extension |
| `mouse.py load` | Loads `mouse.json`, the MX Master 3S mappings, into Logi Options+ |

After changing keys in VIA or buttons in Options+, save them to the repo:

```sh
scripts/nuphy.swift dump > scripts/nuphy.keymap
scripts/mouse.py dump > scripts/mouse.json
```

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
- `wezterm/attention.sh` flags a pane as wanting you, so a long command can end with it.
  Leader `b` jumps to the next flagged pane. `claude/notify.sh` flags Claude sessions.
