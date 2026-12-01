{
  config,
  lib,
  ...
}: {
  environment.systemPath = lib.mkAfter ["/opt/homebrew/bin"];

  homebrew = {
    enable = true;
    taps = builtins.attrNames config.nix-homebrew.taps;
    onActivation = {
      cleanup = "zap";
      autoUpdate = false;
      upgrade = false;
    };

    masApps = {};
  };
}
