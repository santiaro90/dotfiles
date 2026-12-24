#! /bin/bash
# macOS settings. Safe to re-run; keyboard and language ones need a restart.
# With DRY_RUN set, prints each change instead of making it.
status=0
run() {
    if [ -n "$DRY_RUN" ]; then echo "+ $*"; else "$@"; fi
}
write() { run defaults write "$@" || status=1; }
write_host() { run defaults -currentHost write "$@" || status=1; }

# Close System Settings so it can't overwrite these
[ -n "$DRY_RUN" ] || osascript -e 'tell application "System Settings" to quit' >/dev/null 2>&1

# Appearance and language
write -g AppleInterfaceStyleSwitchesAutomatically -bool true
write -g AppleReduceDesktopTinting -bool true
write -g AppleMiniaturizeOnDoubleClick -bool false
write -g NSTableViewDefaultSizeMode -int 3
write -g AppleLanguages -array en-GB es-CO ja-CO
write -g AppleLocale -string "en_GB@rg=cozzzz"
write -g AppleFirstWeekday -dict gregorian -int 2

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
pmset -g batt | grep -q InternalBattery || nuphy+=("$(remap $right_control $caps_lock)")
write_host -g com.apple.keyboard.modifiermapping.6645-12870-0 -array "${nuphy[@]}"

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

# Pointer
write -g com.apple.mouse.scaling -float 2.5
write -g com.apple.scrollwheel.scaling -float 0.5
write -g com.apple.trackpad.scaling -float 0.875
write -g AppleEnableSwipeNavigateWithScrolls -bool false
write_host -g com.apple.mouse.tapBehavior -int 1
for domain in com.apple.AppleMultitouchTrackpad com.apple.driver.AppleBluetoothMultitouch.trackpad; do
    write $domain Clicking -bool true
    write $domain TrackpadThreeFingerDrag -bool true
    # Three fingers drag, so system gestures take four
    write $domain TrackpadThreeFingerHorizSwipeGesture -int 0
    write $domain TrackpadThreeFingerVertSwipeGesture -int 0
    write $domain TrackpadThreeFingerTapGesture -int 0
    write $domain TrackpadFourFingerHorizSwipeGesture -int 2
    write $domain TrackpadFourFingerVertSwipeGesture -int 2
done

# Dock
write com.apple.dock autohide -bool true
write com.apple.dock magnification -bool true
write com.apple.dock largesize -float 97
write com.apple.dock show-recents -bool false
write com.apple.dock showAppExposeGestureEnabled -bool true

# Finder
write com.apple.finder ShowPathbar -bool true
write com.apple.finder FXPreferredViewStyle -string Nlsv        # list
write com.apple.finder FXDefaultSearchScope -string SCcf        # current folder
write com.apple.finder NewWindowTarget -string PfHm             # home
write com.apple.finder _FXSortFoldersFirst -bool true
write com.apple.finder ShowHardDrivesOnDesktop -bool true
write com.apple.finder ShowExternalHardDrivesOnDesktop -bool true
write com.apple.finder ShowRemovableMediaOnDesktop -bool false

# Windows
write com.apple.WindowManager GloballyEnabled -bool false # Stage Manager
write com.apple.WindowManager EnableTiledWindowMargins -bool false

# Menu bar
write com.apple.menuextra.clock ShowAMPM -bool false
write com.apple.menuextra.clock ShowDate -int 0
write com.apple.menuextra.clock ShowDayOfWeek -bool false
for item in Display ScreenMirroring Sound; do
    write_host com.apple.controlcenter $item -int 18 # always show
done

# Screenshots
write com.apple.screencapture showsClicks -bool true
write com.apple.screencapture style -string selection

# Rectangle
shortcut() { write com.knollsoft.Rectangle "$1" -dict keyCode -int "$2" modifierFlags -int "$3"; }
write com.knollsoft.Rectangle allowAnyShortcut -bool true
write com.knollsoft.Rectangle alternateDefaultShortcuts -bool true
write com.knollsoft.Rectangle hideMenubarIcon -bool true
write com.knollsoft.Rectangle launchOnLogin -bool true
write com.knollsoft.Rectangle windowSnapping -int 2
shortcut center 8 917504     # ctrl-alt-shift-c
shortcut centerHalf 8 786432 # ctrl-alt-c
shortcut reflowTodo 45 786432
shortcut toggleTodo 11 786432

run /System/Library/PrivateFrameworks/SystemAdministration.framework/Resources/activateSettings -u
run killall Dock Finder SystemUIServer ControlCenter 2>/dev/null

exit $status
