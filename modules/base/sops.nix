{lib, ...}: {
  home = {config, ...}: let
    keyFile = "${config.home.homeDirectory}/.config/sops/age/keys.txt";
    agent = "org.nix-community.home.sops-nix";
    plist = "${config.home.homeDirectory}/Library/LaunchAgents/${agent}.plist";
  in {
    sops.age.keyFile = keyFile;

    darwin = {
      home.sessionVariables.SOPS_AGE_KEY_FILE = keyFile;

      home.activation.sops-nix = lib.mkForce (lib.hm.dag.entryAfter ["setupLaunchAgents"] ''
        domain="gui/$(id -u)"
        if /bin/launchctl print "$domain/${agent}" >/dev/null 2>&1; then
          run /bin/launchctl kickstart -k "$domain/${agent}"
        else
          run /bin/launchctl bootstrap "$domain" ${lib.escapeShellArg plist}
        fi
      '');
    };
  };
}
