{
  pkgs,
  lib,
  ...
}: let
  optionsModule = {lib, ...}: {
    options.services.screenpipe-url = {
      enable = lib.mkEnableOption "record the URL of the focused Chrome window through AT-SPI";
      statePath = lib.mkOption {
        type = lib.types.str;
        default = ".local/state/screenpipe-url/urls.jsonl";
      };
      interval = lib.mkOption {
        type = lib.types.numbers.positive;
        default = 2.5;
      };
      maxMegabytes = lib.mkOption {
        type = lib.types.numbers.positive;
        default = 10;
      };
      privateGuard = {
        enable = lib.mkEnableOption "pause screenpipe screen capture while a private Chrome window is open";
        interval = lib.mkOption {
          type = lib.types.numbers.positive;
          default = 1;
        };
        lookback = lib.mkOption {
          type = lib.types.numbers.positive;
          default = 10;
        };
        latePurge = lib.mkOption {
          type = lib.types.numbers.positive;
          default = 30;
        };
        notifyDelay = lib.mkOption {
          type = lib.types.numbers.nonnegative;
          default = 5;
        };
      };
    };
  };
in {
  nixos.imports = [optionsModule];
  darwin.imports = [optionsModule];

  home = {
    config,
    osConfig,
    ...
  }: let
    cfg = osConfig.services.screenpipe-url;
    environment = {
      SCREENPIPE_URL_STATE = "${config.home.homeDirectory}/${cfg.statePath}";
      SCREENPIPE_URL_INTERVAL = toString cfg.interval;
      SCREENPIPE_URL_MAX_MB = toString cfg.maxMegabytes;
    };
    guardEnvironment = {
      PRIVATE_GUARD_STATE = "${config.home.homeDirectory}/.local/state/screenpipe-url/private-guard.json";
      PRIVATE_GUARD_INTERVAL = toString cfg.privateGuard.interval;
      PRIVATE_GUARD_LOOKBACK = toString cfg.privateGuard.lookback;
      PRIVATE_GUARD_LATE_PURGE = toString cfg.privateGuard.latePurge;
      PRIVATE_GUARD_NOTIFY_DELAY = toString cfg.privateGuard.notifyDelay;
    };
  in {
    linux = lib.mkIf cfg.enable {
      home.packages = [pkgs.screenpipe-url];

      systemd.user.services.screenpipe-private-guard = lib.mkIf cfg.privateGuard.enable {
        Unit = {
          Description = "Pause screenpipe screen capture while a private Chrome window is open";
          PartOf = ["graphical-session.target"];
          After = ["graphical-session.target" "screenpipe.service"];
        };
        Service = {
          ExecStart = lib.getExe' pkgs.screenpipe-url "screenpipe-private-guard";
          Environment = lib.mapAttrsToList (name: value: "${name}=${value}") guardEnvironment;
          Restart = "always";
          RestartSec = 2;
        };
        Install.WantedBy = ["graphical-session.target"];
      };

      systemd.user.services.screenpipe-url = {
        Unit = {
          Description = "Record the URL of the focused Chrome window";
          PartOf = ["graphical-session.target"];
          After = ["graphical-session.target"];
        };
        Service = {
          ExecStart = lib.getExe pkgs.screenpipe-url;
          Environment = lib.mapAttrsToList (name: value: "${name}=${value}") environment;
          Restart = "always";
          RestartSec = 10;
        };
        Install.WantedBy = ["graphical-session.target"];
      };
    };
  };
}
