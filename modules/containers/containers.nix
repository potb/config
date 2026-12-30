{
  pkgs,
  lib,
  ...
}: {
  nixos = {
    boot.binfmt.emulatedSystems =
      lib.optionals pkgs.stdenv.hostPlatform.isx86_64 ["aarch64-linux"];

    virtualisation.docker.enable = true;
    users.users.potb.extraGroups = lib.mkAfter ["docker"];

    services.udev.extraRules = ''
      ACTION=="add", SUBSYSTEM=="net", KERNEL=="veth*|br-*|docker0", RUN+="${pkgs.procps}/bin/sysctl -qw net.ipv6.conf.%k.disable_ipv6=1"
    '';
  };

  darwin = {};

  home = {config, ...}: let
    # lima resolves mount locations itself and rejects a bare `~`, so the home
    # directory has to arrive already expanded.
    colimaProfile = pkgs.writeText "colima.yaml" ''
      cpu: 4
      memory: 8
      disk: 60
      runtime: docker
      arch: aarch64
      vmType: vz
      rosetta: true
      mountType: virtiofs
      mounts:
        - location: ${config.home.homeDirectory}
          writable: true
      autoActivate: true
      network:
        address: false
        dns: []
        dnsHosts: {}
    '';
  in {
    home.packages = with pkgs;
      [
        docker-client
        docker-buildx
        docker-compose
      ]
      ++ lib.optionals pkgs.stdenv.hostPlatform.isDarwin [
        colima
        lima
      ];

    # macOS has no native container runtime, so Docker runs against a Linux VM.
    # Declaring the profile keeps `colima start` reproducible: without it the
    # first start bakes colima's own defaults (2 CPUs, 2GiB) into a persisted
    # profile that later edits of this file would not reach. colima rewrites
    # this file on every start, so seed a writable copy rather than linking one
    # out of the store, which it cannot open for writing.
    home.activation.colimaProfile = lib.mkIf pkgs.stdenv.hostPlatform.isDarwin (
      lib.hm.dag.entryAfter ["writeBoundary"] ''
        run mkdir -p "$HOME/.colima/default"
        run cp -f ${colimaProfile} "$HOME/.colima/default/colima.yaml"
        run chmod u+w "$HOME/.colima/default/colima.yaml"
      ''
    );
  };
}
