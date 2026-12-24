#! /bin/bash
# Keyboard settings, shortcuts and input sources. Safe to re-run; needs a restart.
# With DRY_RUN set, prints each change instead of making it.
. "$(dirname "$0")/defaults.sh"

laptop=$(pmset -g batt | grep InternalBattery)

# Keyboard
write -g ApplePressAndHoldEnabled -bool false
write -g InitialKeyRepeat -float 30
write -g KeyRepeat -float 2
write -g NSUserKeyEquivalents -dict-add Sleep $'\xef\x9c\x89' # F6

# Swap caps lock and right control, left control is caps lock too. macOS stores
# this per keyboard, as <vendor id>-<product id>.
remap() { echo "<dict><key>HIDKeyboardModifierMappingSrc</key><integer>$1</integer><key>HIDKeyboardModifierMappingDst</key><integer>$2</integer></dict>"; }
caps_lock=30064771129
left_control=30064771296
right_control=30064771300
nuphy=("$(remap $left_control $caps_lock)" "$(remap $caps_lock $right_control)")
# Universal Control sends the laptop keys the desktop has already remapped, so
# remapping right control there again would turn caps lock back into caps lock
[ -n "$laptop" ] || nuphy+=("$(remap $right_control $caps_lock)")
write_host -g com.apple.keyboard.modifiermapping.6645-12870-0 -array "${nuphy[@]}"

# The NuPhy's F1 and F2 send F18 and F19. Unlike brightness keys, MonitorControl
# can use those without permission to control the whole Mac.
write app.monitorcontrol.MonitorControl menuIcon -int 2
write app.monitorcontrol.MonitorControl keyboardBrightness -int 1 # custom shortcuts
write app.monitorcontrol.MonitorControl keyboardVolume -int 3     # leave to macOS
write app.monitorcontrol.MonitorControl KeyboardShortcuts_brightnessDown -string '{"carbonKeyCode":79,"carbonModifiers":0}'
write app.monitorcontrol.MonitorControl KeyboardShortcuts_brightnessUp -string '{"carbonKeyCode":80,"carbonModifiers":0}'

# A laptop turns them back into brightness keys for its own screen. hidutil
# forgets this on restart, so a login item repeats it.
if [ -n "$laptop" ]; then
    agent=$HOME/Library/LaunchAgents/dotfiles.nuphy-brightness.plist
    run mkdir -p "${agent%/*}"
    run cp "$(dirname "$0")/nuphy-brightness.plist" "$agent" || status=1
    run launchctl bootout "gui/$UID/dotfiles.nuphy-brightness" 2>/dev/null
    run launchctl bootstrap "gui/$UID" "$agent" || status=1
fi

# Shortcuts: id, enabled, then character, key code and modifiers
hotkey() {
    write com.apple.symbolichotkeys AppleSymbolicHotKeys -dict-add "$1" \
        "<dict><key>enabled</key><$2/><key>value</key><dict><key>type</key><string>standard</string><key>parameters</key><array><integer>$3</integer><integer>$4</integer><integer>$5</integer></array></dict></dict>"
}
hotkey 30 true 52 21 1441792     # ctrl-shift-cmd-4: screenshot area to file
hotkey 31 true 52 21 1179648     # shift-cmd-4: screenshot area to clipboard
hotkey 60 false 32 49 262144     # ctrl-space: previous input source
hotkey 61 true 65535 96 8388608  # F5: next input source
hotkey 164 false 65535 65535 0   # dictation

# Input sources
layout() { echo "<dict><key>InputSourceKind</key><string>Keyboard Layout</string><key>KeyboardLayout ID</key><integer>$1</integer><key>KeyboardLayout Name</key><string>$2</string></dict>"; }
method() { echo "<dict><key>InputSourceKind</key><string>Keyboard Input Method</string><key>Bundle ID</key><string>$1</string></dict>"; }
mode() { echo "<dict><key>InputSourceKind</key><string>Input Mode</string><key>Bundle ID</key><string>$1</string><key>Input Mode</key><string>$2</string></dict>"; }
romaji=com.apple.inputmethod.Kotoeri.RomajiTyping
write com.apple.HIToolbox AppleEnabledInputSources -array \
    "$(layout -2 'US Extended')" \
    "$(method $romaji)" \
    "$(mode $romaji com.apple.inputmethod.Japanese)" \
    "$(mode $romaji com.apple.inputmethod.Japanese.Katakana)"

run /System/Library/PrivateFrameworks/SystemAdministration.framework/Resources/activateSettings -u

exit $status
