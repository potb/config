{
  pkgs,
  lib,
  ...
}: let
  guiMemoryLow = "512M";
in {
  nixos = {
    systemd.slices.user = {
      overrideStrategy = "asDropin";
      sliceConfig.MemoryLow = guiMemoryLow;
    };
    systemd.slices."user-" = {
      overrideStrategy = "asDropin";
      sliceConfig.MemoryLow = guiMemoryLow;
    };
    systemd.services."user@" = {
      overrideStrategy = "asDropin";
      serviceConfig.MemoryLow = guiMemoryLow;
    };
  };
  darwin = {};
  home = {config, ...}: let
    checkout = "${config.home.homeDirectory}/projects/potb/config/modules/dev/herdr";
    appHome = "${config.home.homeDirectory}/.config/herdr-app";
    skill = "${config.programs.herdr.package}/share/skills/herdr/herdr";
    mods = builtins.attrNames (lib.filterAttrs (_: type: type == "directory") (builtins.readDir ./herdr/mods));
    link = path: config.lib.file.mkOutOfStoreSymlink "${checkout}/${path}";
    effectMods =
      builtins.filter (
        name: let
          main = ./herdr/mods + "/${name}/main.js";
        in
          builtins.pathExists main && lib.hasInfix "./lib/effect-gpui.js" (builtins.readFile main)
      )
      mods;

    appSettings =
      {
        font = "FiraCode Nerd Font";
        font_size = 16.0;
        font_ligatures = false;
        ui_font = "Inter";
        theme = "catppuccin-latte";
      }
      // lib.optionalAttrs pkgs.stdenv.hostPlatform.isDarwin {
        option_as_alt = "left";
      };
    guiResources = {
      CPUWeight = 1000;
      IOWeight = 1000;
      MemoryLow = guiMemoryLow;
    };
    guiPath = [
      "${config.home.homeDirectory}/.local/bin"
      "${config.home.homeDirectory}/.cargo/bin"
      "/run/wrappers/bin"
      "${config.home.homeDirectory}/.nix-profile/bin"
      "/etc/profiles/per-user/${config.home.username}/bin"
      "/nix/var/nix/profiles/default/bin"
      "/run/current-system/sw/bin"
    ];

    appSettingsFile = pkgs.writeText "herdr-app-settings.json" (builtins.toJSON appSettings);
    appSharedFile = pkgs.writeText "herdr-app-shared.json" (builtins.toJSON {layout = "potb";});
    appKeys =
      if pkgs.stdenv.hostPlatform.isDarwin
      then "app/keys.darwin.json"
      else "app/keys.json";

    mergeAppJson = pkgs.writeShellScript "herdr-app-merge-json" ''
      set -euo pipefail

      target=$1
      declared=$2
      mkdir -p "$(dirname "$target")"

      if [ ! -e "$target" ]; then
        printf '{}\n' > "$target"
      fi

      merged=$(${lib.getExe pkgs.jq} --slurpfile declared "$declared" '. * $declared[0]' "$target")

      if [ "$merged" != "$(cat "$target")" ]; then
        printf '%s\n' "$merged" > "$target"
      fi
    '';

    reloadOnEdit = pkgs.writeShellApplication {
      name = "herdr-mods-reload";
      runtimeInputs = [pkgs.inotify-tools pkgs.coreutils];
      text = ''
        src=${lib.escapeShellArg "${checkout}/mods"}
        dest=${lib.escapeShellArg "${appHome}/mods"}
        inotifywait -m -r -q \
          -e close_write,moved_to,create,delete \
          --exclude '(\.d\.ts|jsconfig\.json|\.tmp)$' \
          --format '%w%f' "$src" |
          while IFS= read -r changed; do
            name=$(realpath -s --relative-to="$src" "$changed" | cut -d/ -f1)
            if [ -n "$name" ] && [ "$name" != "." ] && [ -L "$dest/$name" ]; then
              touch -h "$dest/$name"
            fi
          done
      '';
    };
  in {
    home.packages = [pkgs.herdr-app pkgs.herdr-core];

    home.file =
      lib.listToAttrs (map (name: {
          name = ".config/herdr-app/mods/${name}";
          value.source = link "mods/${name}";
        })
        mods)
      // {
        ".config/herdr-app/tools".source = link "tools";
        ".config/herdr-app/keys.json".source = link appKeys;
        ".config/herdr-app/layouts/potb.json".source = link "app/layouts/potb.json";
        ".config/herdr-app/themes/catppuccin-latte.json".source = link "app/themes/catppuccin-latte.json";
        ".config/herdr-app/CLAUDE.md".source = ./herdr/herdr-app-agents.md;
        ".claude/skills/herdr".source = skill;
        ".config/opencode/skills/herdr".source = skill;
      };

    home.activation.herdrAppSettings = lib.hm.dag.entryAfter ["writeBoundary"] ''
      run ${mergeAppJson} ${lib.escapeShellArg "${appHome}/settings.json"} ${appSettingsFile}
      run ${mergeAppJson} ${lib.escapeShellArg "${appHome}/shared.json"} ${appSharedFile}
    '';

    home.activation.herdrEffectGpui = lib.hm.dag.entryAfter ["writeBoundary"] (lib.optionalString (effectMods != []) ''
      effectGpui=${pkgs.effect-gpui}
      modsDir=${lib.escapeShellArg "${checkout}/mods"}
      if [ ! -d "$modsDir" ]; then
        warnEcho "herdr: $modsDir is missing, effect-gpui is not copied into ${lib.concatStringsSep ", " effectMods}"
      else
        for mod in ${lib.escapeShellArgs effectMods}; do
          dir=$modsDir/$mod
          [ -d "$dir" ] || continue
          run ${pkgs.coreutils}/bin/install -d "$dir/lib"
          for src in "$effectGpui"/*; do
            dest=$dir/lib/''${src##*/}
            if ! ${pkgs.diffutils}/bin/cmp -s "$src" "$dest" || [ -L "$dest" ]; then
              run ${pkgs.coreutils}/bin/rm -f "$dest"
              run ${pkgs.coreutils}/bin/install -m 0644 "$src" "$dest"
            fi
          done
          for dest in "$dir/lib"/* "$dir/lib"/.[!.]*; do
            [ -e "$dest" ] || [ -L "$dest" ] || continue
            if [ ! -e "$effectGpui/''${dest##*/}" ]; then
              run ${pkgs.coreutils}/bin/rm -rf "$dest"
            fi
          done
        done
      fi
    '');

    programs.zsh.initContent = ''
      if [[ -n $HC_RUNTIME && -n $CLAUDE_PID ]] && ! kill -0 "$CLAUDE_PID" 2>/dev/null; then
        unset CLAUDECODE CLAUDE_PID CLAUDE_EFFORT CLAUDE_CODE_CHILD_SESSION CLAUDE_CODE_SESSION_ID \
          CLAUDE_CODE_SESSION_ATTENDED CLAUDE_CODE_ENTRYPOINT CLAUDE_CODE_EXECPATH \
          CLAUDE_CODE_MESSAGING_SOCKET CLAUDE_CODE_MESSAGING_TOKEN
      fi
    '';

    programs.herdr = {
      enable = true;
      settings = {
        onboarding = false;
        theme.name = "catppuccin-latte";
        terminal.kitty_graphics = true;
        ui = {
          pane_borders = "always";
          pane_outer_borders = true;
        };
        update = {
          version_check = false;
          manifest_check = false;
        };
      };
    };

    linux.systemd.user.slices.herdr = {
      Unit.Description = "Herdr desktop window, ahead of the agents in app.slice";
      Slice = guiResources;
    };

    linux.systemd.user.services.herdr-app = {
      Unit = {
        Description = "Herdr desktop window";
        After = ["graphical-session.target"];
        PartOf = ["graphical-session.target"];
        X-SwitchMethod = "keep-old";
      };
      Service =
        guiResources
        // {
          ExecStart = "${pkgs.herdr-app.unwrapped}/bin/herdr-app";
          Environment = ["PATH=${lib.concatStringsSep ":" guiPath}"];
          Slice = "herdr.slice";
          ExitType = "cgroup";
          Restart = "on-failure";
          RestartSec = 2;
          OOMScoreAdjust = 100;
        };
    };

    linux.systemd.user.services.herdr-mods-reload = {
      Unit.Description = "Reload herdr mods when their checkout files change";
      Service = {
        ExecStart = lib.getExe reloadOnEdit;
        Restart = "always";
        RestartSec = 5;
      };
      Install.WantedBy = ["default.target"];
    };
  };
}
