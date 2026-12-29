#! /bin/bash
# macOS settings, except keyboard ones (keyboard.sh). Safe to re-run; language
# needs a restart. With DRY_RUN set, prints each change instead of making it.
. "$(dirname "$0")/defaults.sh"

# Appearance and language
write -g AppleInterfaceStyleSwitchesAutomatically -bool true
write -g AppleReduceDesktopTinting -bool true
write -g NSGlassTintAmount -float 0.308
write -g SLSMenuBarUseBlurredAppearance -bool true
write -g AppleMiniaturizeOnDoubleClick -bool false
write -g NSTableViewDefaultSizeMode -int 3
write -g AppleLanguages -array en-GB es-CO ja-CO
write -g AppleLocale -string "en_GB@rg=cozzzz"
write -g AppleICUForce24HourTime -bool true # Colombia defaults to 12-hour
write -g AppleFirstWeekday -dict gregorian -int 2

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
write com.apple.finder ShowPreviewPane -bool true
write com.apple.finder FXPreferredViewStyle -string Nlsv        # list
write com.apple.finder FXDefaultSearchScope -string SCcf        # current folder
write com.apple.finder NewWindowTarget -string PfHm             # home
write com.apple.finder _FXSortFoldersFirst -bool true
write com.apple.finder ShowHardDrivesOnDesktop -bool true
write com.apple.finder ShowExternalHardDrivesOnDesktop -bool true
write com.apple.finder ShowRemovableMediaOnDesktop -bool false
write com.apple.finder FXRemoveOldTrashItems -bool true         # after 30 days

# Windows
write com.apple.WindowManager GloballyEnabled -bool false # Stage Manager
write com.apple.WindowManager EnableTiledWindowMargins -bool false

# Menu bar
write com.apple.menuextra.clock ShowAMPM -bool false
write com.apple.menuextra.clock ShowDate -int 0
write com.apple.menuextra.clock ShowDayOfWeek -bool false
for item in ScreenMirroring Sound; do
    write_host com.apple.controlcenter $item -int 18 # always show
done
for item in Display FocusModes Spotlight; do
    write_host com.apple.controlcenter $item -int 8 # never show
done
write_host com.apple.Spotlight MenuItemHidden -bool true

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
write com.knollsoft.Rectangle cycleSizesIsChanged -bool true
write com.knollsoft.Rectangle selectedCycleSizes -int 17
shortcut center 8 917504     # ctrl-alt-shift-c
shortcut centerHalf 8 786432 # ctrl-alt-c
shortcut reflowTodo 45 786432
shortcut toggleTodo 11 786432

run /System/Library/PrivateFrameworks/SystemAdministration.framework/Resources/activateSettings -u
run killall Dock Finder SystemUIServer ControlCenter 2>/dev/null

exit $status
