{
  description = "NixOS and nix-darwin configuration for charon and kerberos";

  inputs = {
    nixpkgs = {
      url = "github:NixOS/nixpkgs/nixos-unstable";
    };

    nixpkgs-rocm = {
      url = "github:NixOS/nixpkgs/a349d4b3ce421fa2a68b233bf13609665ebf0884";
    };

    nixpkgs-kernel = {
      url = "github:NixOS/nixpkgs/fecad1098bcebbae80e4954b6fc1c8733a30027f";
    };

    determinate = {
      url = "https://flakehub.com/f/DeterminateSystems/determinate/*";
    };

    home-manager = {
      url = "github:nix-community/home-manager";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    nix-darwin = {
      url = "github:LnL7/nix-darwin";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    catppuccin-delta = {
      url = "github:catppuccin/delta";
      flake = false;
    };

    stylix = {
      url = "github:nix-community/stylix";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    nh = {
      url = "github:nix-community/nh";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    nix-homebrew = {
      url = "github:zhaofengli/nix-homebrew";
      inputs.brew-src.follows = "brew-src";
    };

    brew-src = {
      url = "github:Homebrew/brew/7.0.11";
      flake = false;
    };

    homebrew-core = {
      url = "github:homebrew/homebrew-core";
      flake = false;
    };

    homebrew-cask = {
      url = "github:homebrew/homebrew-cask";
      flake = false;
    };

    dnscrypt-resolvers = {
      url = "github:DNSCrypt/dnscrypt-resolvers";
      flake = false;
    };

    nixvim = {
      url = "github:nix-community/nixvim";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    disko = {
      url = "github:nix-community/disko";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    sops-nix = {
      url = "github:Mic92/sops-nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    qwerty-fr = {
      url = "github:qwerty-fr/qwerty-fr/v0.7.3";
      flake = false;
    };

    llm-agents = {
      url = "github:numtide/llm-agents.nix";
    };

    tsm-app = {
      url = "github:exceptionptr/tsm-app-linux/v1.1.15";
      flake = false;
    };

    computer-use-linux = {
      url = "github:agent-sh/computer-use-linux/v0.7.1";
      flake = false;
    };

    screenpipe-cli = {
      url = "file+https://registry.npmjs.org/@screenpipe/cli-linux-x64/0.4.58";
      flake = false;
    };

    screenpipe-cli-darwin = {
      url = "file+https://registry.npmjs.org/@screenpipe/cli-darwin-arm64/0.4.58";
      flake = false;
    };

    effect = {
      url = "github:Effect-TS/effect";
      flake = false;
    };
  };

  outputs = {
    self,
    nixpkgs,
    home-manager,
    nix-darwin,
    nix-homebrew,
    disko,
    ...
  } @ inputs: let
    inherit (self) outputs;
    systems = [
      "x86_64-linux"
      "aarch64-darwin"
    ];
    forAllSystems = nixpkgs.lib.genAttrs systems;
    lib = nixpkgs.lib;

    loadModulesFromDir = moduleDir:
      builtins.readDir moduleDir
      |> builtins.attrNames
      |> builtins.filter (name: builtins.match ".+\\.nix$" name != null)
      |> map (name: import (moduleDir + "/${name}"));

    loadOverlays = overlaysDir:
      if builtins.pathExists overlaysDir
      then
        builtins.readDir overlaysDir
        |> builtins.attrNames
        |> builtins.filter (name: builtins.match ".+\\.nix$" name != null)
        |> map (name: import (overlaysDir + "/${name}") {inherit inputs lib;})
      else [];

    staticArgs = file: let
      unavailable = name:
        builtins.throw "${name} read during static import of ${toString file}; move that read inside the nixos, darwin or home attribute";
    in {
      inherit lib inputs;
      pkgs = unavailable "pkgs";
      config = unavailable "config";
      options = unavailable "options";
      modulesPath = unavailable "modulesPath";
    };

    listNixFilesRecursive = platform: dir: let
      platformDirs = ["linux" "darwin"];
      wanted =
        if platform == "nixos"
        then "linux"
        else "darwin";

      entries = builtins.readDir dir;

      go = name: type: let
        path = dir + "/${name}";
      in
        if type == "directory"
        then
          if builtins.elem name platformDirs
          then
            if name == wanted
            then listNixFilesRecursive platform path
            else []
          else listNixFilesRecursive platform path
        else if builtins.match ".+\\.nix$" name != null
        then [path]
        else [];
    in
      entries
      |> builtins.attrNames
      |> map (name: go name entries.${name})
      |> builtins.concatLists;

    packageRequestsOf = platform: modulesDir:
      listNixFilesRecursive platform modulesDir
      |> map (file: (import file (staticArgs file)).packages or [])
      |> builtins.concatLists;

    loadUnifiedModules = platform: modulesDir:
      listNixFilesRecursive platform modulesDir
      |> map (
        file: let
          modStatic = import file (staticArgs file);

          staticPlatform = modStatic.${platform} or {};
          staticImports = staticPlatform.imports or [];
          hasHome = modStatic ? home;
        in
          args @ {
            pkgs,
            lib,
            inputs,
            ...
          }: let
            hmModule = hmArgs @ {
              lib,
              inputs,
              ...
            }: {
              config = let
                realArgs =
                  hmArgs
                  // {
                    inherit pkgs;
                  };
                mod = import file realArgs;
                homeAttr = mod.home or null;

                homeResolved =
                  if homeAttr == null
                  then {}
                  else if builtins.isFunction homeAttr
                  then homeAttr realArgs
                  else homeAttr;

                platformKey =
                  if platform == "nixos"
                  then "linux"
                  else "darwin";

                sharedConfig = builtins.removeAttrs homeResolved [
                  "linux"
                  "darwin"
                ];

                platformAttr = homeResolved.${platformKey} or null;
                platformConfig =
                  if platformAttr == null
                  then {}
                  else if builtins.isFunction platformAttr
                  then platformAttr realArgs
                  else platformAttr;
              in
                lib.mkMerge [
                  sharedConfig
                  platformConfig
                ];
            };
          in {
            imports = staticImports;
            config = let
              mod = import file args;
              platformConfig = mod.${platform} or {};
              platformConfigClean = builtins.removeAttrs platformConfig ["imports"];
            in
              platformConfigClean
              // lib.optionalAttrs hasHome {
                home-manager.users.potb = {
                  imports = [hmModule];
                };
              };
          }
      );

    sharedOverlays = loadOverlays ./overlays;
    nixosAllOverlays = sharedOverlays;
    darwinAllOverlays = sharedOverlays;

    moduleSets = {
      base = ./modules/base;
      linux = ./modules/linux;
      gui = ./modules/gui;
      desktop-apps = ./modules/desktop-apps;
      leisure = ./modules/leisure;
      workstation = ./modules/workstation;
      dev = ./modules/dev;
      containers = ./modules/containers;
      agents = ./modules/agents;
      tailscale = ./modules/tailscale;
      exit-node = ./modules/exit-node;
      lan = ./modules/lan;
      darwin = ./modules/darwin;
    };

    # A host names the module sets it wants instead of inheriting whatever
    # happens to live in a directory. Adding a machine means adding an entry
    # here and a directory under ./hosts.
    mkHost = {
      hostname,
      system,
      platform,
      sets ? ["common"],
      channels ? {},
      extraModules ? [],
      homeDirectory,
    }: let
      unified = builtins.concatLists (
        map (name: loadUnifiedModules platform moduleSets.${name}) sets
      );

      requestedPackages = builtins.concatLists (
        map (name: packageRequestsOf platform moduleSets.${name}) sets
      );

      channelModule = {pkgs, ...}: let
        resolved = import ./modules/lib/resolve-channels.nix {
          inherit lib pkgs platform;
          requests = let
            requested = builtins.listToAttrs (
              map (name: lib.nameValuePair name true) requestedPackages
            );

            stray = builtins.attrNames (builtins.removeAttrs channels (builtins.attrNames requested));
          in
            if stray != []
            then
              builtins.throw ''
                host ${hostname} selects a channel for a package no trait asked for:
                  ${lib.concatStringsSep "\n  " stray}
              ''
            else requested // channels;
        };
      in {
        config = lib.mkMerge [
          resolved.${platform}
          {
            assertions = resolved.availabilityAssertions;
            home-manager.users.potb = resolved.home;
          }
        ];
      };

      hostModules =
        if builtins.pathExists (./hosts + "/${hostname}/modules")
        then loadModulesFromDir (./hosts + "/${hostname}/modules")
        else [];

      hostConfiguration = ./hosts + "/${hostname}/configuration.nix";

      builder =
        if platform == "nixos"
        then nixpkgs.lib.nixosSystem
        else nix-darwin.lib.darwinSystem;

      homeManagerModule =
        if platform == "nixos"
        then inputs.home-manager.nixosModules.home-manager
        else inputs.home-manager.darwinModules.home-manager;

      overlays =
        if platform == "nixos"
        then nixosAllOverlays
        else darwinAllOverlays;
    in
      builder {
        specialArgs = {inherit inputs outputs;};
        modules =
          unified
          ++ [channelModule]
          ++ hostModules
          ++ lib.optional (builtins.pathExists hostConfiguration) hostConfiguration
          ++ [
            homeManagerModule
            {
              nixpkgs.overlays = overlays;
              networking.hostName = lib.mkDefault hostname;

              home-manager.useGlobalPkgs = true;
              home-manager.useUserPackages = true;
              home-manager.sharedModules = [
                inputs.nixvim.homeModules.nixvim
                inputs.sops-nix.homeManagerModules.sops
              ];
              home-manager.extraSpecialArgs = {inherit inputs;};
              home-manager.backupFileExtension = "backup";
              home-manager.overwriteBackup = true;
              home-manager.users.potb.home.homeDirectory =
                nixpkgs.lib.mkForce homeDirectory;
            }
          ]
          ++ extraModules;
      };

    hostPkgs = {
      aarch64-darwin = self.darwinConfigurations.kerberos.pkgs;
      x86_64-linux = self.nixosConfigurations.charon.pkgs;
    };

    effectGpuiChecks = system: let
      inherit (hostPkgs.${system}) effect-gpui;
    in
      {
        effect-gpui-mods = effect-gpui.passthru.tests.mods;
        effect-gpui-frozen = effect-gpui.passthru.tests.frozen-smoke;
      }
      // lib.optionalAttrs (builtins.pathExists ./modules/dev/herdr/effect-gpui/src/index.ts) {
        inherit effect-gpui;
      }
      // lib.optionalAttrs (system == "x86_64-linux") {
        herdr-app-launcher = hostPkgs.${system}.herdr-app.passthru.tests.launcher;
      };
  in {
    formatter = forAllSystems (system: nixpkgs.legacyPackages.${system}.alejandra);

    checks = lib.recursiveUpdate (forAllSystems effectGpuiChecks) (forAllSystems (system: {
      package-channels = let
        pkgs = nixpkgs.legacyPackages.${system};

        hosts =
          lib.mapAttrs (_: h: {
            inherit (h) config;
            platform = "nixos";
          })
          self.nixosConfigurations
          // lib.mapAttrs (_: h: {
            inherit (h) config;
            platform = "darwin";
          })
          self.darwinConfigurations;

        nameOf = p: p.pname or (p.name or "<unnamed>");

        brewNames = host:
          lib.optionals (host.platform == "darwin") (
            map (c: c.name) host.config.homebrew.casks
            ++ map (b: b.name) host.config.homebrew.brews
          );

        nixNames = host:
          map nameOf (
            host.config.home-manager.users.potb.home.packages
            ++ host.config.environment.systemPackages
            ++ host.config.fonts.packages
          );

        aliases = {
          karabiner-elements = ["karabiner-elements"];
          raycast = ["raycast"];
          linearmouse = ["linearmouse"];
          ghostty = ["ghostty" "ghostty-bin"];
          google-chrome = ["google-chrome"];
          slack = ["slack"];
          spotify = ["spotify"];
          discord = ["discord"];
          "qwerty-fr" = ["qwerty-fr" "qwertyFr"];
          tailscale = ["tailscale" "tailscale-app"];
          "font-fira-code-nerd-font" = ["nerd-fonts-fira-code"];
          "font-inter" = ["inter"];
          "font-symbols-only-nerd-font" = ["nerd-fonts-symbols-only"];
        };

        duplicatesOn = hostName: host: let
          brews = brewNames host;
          nixed = nixNames host;

          both =
            lib.filterAttrs (
              logical: names:
                (builtins.any (n: builtins.elem n brews) (names ++ [logical]))
                && (builtins.any (n: builtins.elem n nixed) names)
            )
            aliases;
        in
          map (logical: "${hostName}: ${logical} arrives from both Homebrew and nixpkgs") (
            builtins.attrNames both
          );

        problems = builtins.concatLists (lib.mapAttrsToList duplicatesOn hosts);
      in
        if problems != []
        then
          throw ''
            a package arrives through two channels at once:
              ${lib.concatStringsSep "\n  " problems}
          ''
        else pkgs.runCommand "package-channels-check" {} "touch $out";

      trait-table = let
        pkgs = nixpkgs.legacyPackages.${system};
      in
        pkgs.runCommand "trait-table-check" {
          nativeBuildInputs = [pkgs.python3];
          readme = ./README.md;
          flake = ./flake.nix;
        } ''
          python3 ${./scripts/check-trait-table.py} "$flake" "$readme"
          touch $out
        '';

      ssh-identities = let
        hosts = self.nixosConfigurations // self.darwinConfigurations;
        blind = name: host: let
          settings = host.config.home-manager.users.potb.programs.ssh.settings;
          data = block: (settings.${block} or {data = {};}).data;
        in
          lib.optional (
            (data "github.com").IdentitiesOnly or false
            && !((data "github.com") ? IdentityFile || (data "*") ? IdentityFile)
          )
          "${name}: github.com sets IdentitiesOnly without an IdentityFile";
        problems = builtins.concatLists (lib.mapAttrsToList blind hosts);
      in
        if problems != []
        then throw (lib.concatStringsSep "\n" problems)
        else nixpkgs.legacyPackages.${system}.runCommand "ssh-identities-check" {} "touch $out";

      meeting-notes-disabled = let
        disabled = self.nixosConfigurations.charon.extendModules {
          modules = [{services.meeting-notes.enable = false;}];
        };
        user = disabled.config.home-manager.users.potb.systemd.user;
        left =
          lib.optional (user.services ? meeting-notes-worker) "service meeting-notes-worker"
          ++ lib.optional (user.slices ? meeting-notes-background) "slice meeting-notes-background";
      in
        if left != []
        then throw "meeting-notes is disabled but charon keeps: ${lib.concatStringsSep ", " left}"
        else nixpkgs.legacyPackages.${system}.runCommand "meeting-notes-disabled-check" {} "touch $out";

      deadnix =
        nixpkgs.legacyPackages.${system}.runCommand "deadnix-check"
        {
          nativeBuildInputs = [nixpkgs.legacyPackages.${system}.deadnix];
        }
        ''
          cd ${self}
          deadnix --fail --no-lambda-pattern-names --no-lambda-arg
          touch $out
        '';
    }));

    nixosConfigurations = {
      charon = mkHost {
        hostname = "charon";
        system = "x86_64-linux";
        platform = "nixos";
        sets = [
          "base"
          "linux"
          "gui"
          "desktop-apps"
          "leisure"
          "workstation"
          "dev"
          "containers"
          "agents"
          "lan"
          "tailscale"
          "exit-node"
        ];
        homeDirectory = "/home/potb";
        extraModules = [
          disko.nixosModules.disko
        ];
      };
    };

    darwinConfigurations = {
      kerberos = mkHost {
        hostname = "kerberos";
        system = "aarch64-darwin";
        platform = "darwin";
        sets = [
          "base"
          "gui"
          "desktop-apps"
          "leisure"
          "dev"
          "containers"
          "agents"
          "lan"
          "tailscale"
          "darwin"
        ];
        homeDirectory = "/Users/potb";
        extraModules = [
          inputs.determinate.darwinModules.default
          nix-homebrew.darwinModules.nix-homebrew
          {
            nix-homebrew = {
              enable = true;
              enableRosetta = true;
              user = "potb";
              taps = {
                "homebrew/homebrew-core" = inputs.homebrew-core;
                "homebrew/homebrew-cask" = inputs.homebrew-cask;
              };
              mutableTaps = false;
              enableZshIntegration = false;
              enableBashIntegration = false;
            };
          }
        ];
      };
    };
  };
}
