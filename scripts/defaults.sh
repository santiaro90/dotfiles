# shellcheck shell=bash
# Helpers sourced by macos.sh and keyboard.sh
status=0
run() {
    if [ -n "$DRY_RUN" ]; then echo "+ $*"; else "$@"; fi
}
write() { run defaults write "$@" || status=1; }
write_host() { run defaults -currentHost write "$@" || status=1; }

# Close System Settings so it can't overwrite these
[ -n "$DRY_RUN" ] || osascript -e 'tell application "System Settings" to quit' >/dev/null 2>&1
