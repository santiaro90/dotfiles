#!/bin/bash
# Claude Code hook: signal that a session wants attention.
#
# Wired to Stop (Claude finished answering) and Notification (Claude is waiting
# on a permission prompt) in settings.json.
#
# In-terminal markers only, no desktop toast: they persist until you look at the
# session.

# tmux: ring the bell on the pane Claude runs in. monitor-bell (tmux.conf) turns
# that into a marker on the window, which survives until you visit the window.
if [ -n "$TMUX_PANE" ] && command -v tmux >/dev/null 2>&1; then
    pane_tty=$(tmux display-message -p -t "$TMUX_PANE" '#{pane_tty}' 2>/dev/null)
    [ -n "$pane_tty" ] && [ -w "$pane_tty" ] && printf '\a' >"$pane_tty"
fi

# wezterm: list this session's workspace in the status bar until it is looked
# at. No title or body, so ui/notify.lua raises no toast.
if [ -n "$WEZTERM_PANE" ] && [ -x "$HOME/.config/wezterm/attention.sh" ]; then
    "$HOME/.config/wezterm/attention.sh" "$WEZTERM_PANE"
fi
