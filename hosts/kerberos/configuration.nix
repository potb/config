{lib, ...}: {
  nixpkgs.hostPlatform = lib.mkDefault "aarch64-darwin";

  services.agentmemory.mode = "client";

  networking = {
    hostName = "kerberos";
    localHostName = "kerberos";
    computerName = "kerberos";

    applicationFirewall = {
      enable = true;
      allowSigned = true;
      allowSignedApp = true;
      enableStealthMode = true;
      blockAllIncoming = false;
    };
  };

  security.pam.services.sudo_local = {
    touchIdAuth = true;
    reattach = true;
  };

  security.pki.caCertificateBlacklist = [
    "Comodo AAA Services root"
  ];

  system.defaults = {
    NSGlobalDomain = {
      ApplePressAndHoldEnabled = false;
      InitialKeyRepeat = 15;
      KeyRepeat = 2;
      "com.apple.keyboard.fnState" = true;

      AppleShowAllExtensions = true;
      AppleShowScrollBars = "WhenScrolling";

      NSAutomaticCapitalizationEnabled = false;
      NSAutomaticDashSubstitutionEnabled = false;
      NSAutomaticPeriodSubstitutionEnabled = false;
      NSAutomaticQuoteSubstitutionEnabled = false;
      NSAutomaticSpellingCorrectionEnabled = false;

      NSDocumentSaveNewDocumentsToCloud = false;
      NSNavPanelExpandedStateForSaveMode = true;
      NSNavPanelExpandedStateForSaveMode2 = true;
      PMPrintingExpandedStateForPrint = true;
      PMPrintingExpandedStateForPrint2 = true;

      _HIHideMenuBar = false;
    };
    finder = {
      AppleShowAllFiles = true;
      AppleShowAllExtensions = true;
      FXPreferredViewStyle = "clmv";
      FXDefaultSearchScope = "SCcf";
      FXEnableExtensionChangeWarning = false;
      ShowPathbar = true;
      ShowStatusBar = true;
      _FXShowPosixPathInTitle = true;
      _FXSortFoldersFirst = true;
    };
    dock = {
      persistent-apps = [];
      show-recents = false;
      tilesize = 40;
      autohide = true;
      autohide-delay = 0.0;
      autohide-time-modifier = 0.2;
      minimize-to-application = true;
      mru-spaces = false;
      orientation = "bottom";
      show-process-indicators = true;
      static-only = false;
      launchanim = false;
    };
    trackpad = {
      Clicking = true;
      TrackpadRightClick = true;
      TrackpadThreeFingerDrag = false;
    };
    spaces = {
      spans-displays = false;
    };
    screencapture = {
      location = "~/Pictures/Screenshots";
      type = "png";
      "disable-shadow" = true;
    };
    loginwindow = {
      GuestEnabled = false;
    };
    hitoolbox.AppleFnUsageType = "Do Nothing";

    controlcenter = {
      BatteryShowPercentage = true;
      Bluetooth = true;
      Sound = true;
    };

    menuExtraClock = {
      Show24Hour = true;
      ShowDate = 1;
      ShowDayOfWeek = true;
      ShowSeconds = false;
    };

    LaunchServices.LSQuarantine = false;

    screensaver = {
      askForPassword = true;
      askForPasswordDelay = 5;
    };

    CustomUserPreferences = {
      "com.apple.HIToolbox" = let
        qwertyFr = {
          InputSourceKind = "Keyboard Layout";
          "KeyboardLayout ID" = -7247;
          "KeyboardLayout Name" = "qwerty-fr";
        };
      in {
        AppleDictationAutoEnable = false;
        AppleEnabledInputSources = [qwertyFr];
        AppleSelectedInputSources = [qwertyFr];
      };
    };
  };

  system.stateVersion = 6;

  determinateNix.customSettings = {
    max-jobs = "auto";
    cores = 4;
  };
}
