{
  pkgs,
  lib,
  ...
}: let
  bitwarden = "nngceckbapebfimnlniiiahkandclblb";
  webStore = "https://clients2.google.com/service/update2/crx";
  externalExtensions = "/Library/Application Support/Google/Chrome/External Extensions";
  bitwardenManifest = pkgs.writeText "${bitwarden}.json" (builtins.toJSON {
    external_update_url = webStore;
  });
in {
  packages = ["google-chrome"];

  nixos = {
    hardware.graphics.extraPackages = with pkgs; [
      libva-vdpau-driver
      libvdpau-va-gl
    ];

    systemd.tmpfiles.rules = [
      "e /tmp/com.google.Chrome.* - - - 1d"
      "e /tmp/.org.chromium.Chromium.* - - - 1d"
      "e /tmp/scoped_dir* - - - 1d"
    ];

    environment.etc."opt/chrome/policies/managed/extensions.json".text = builtins.toJSON {
      ExtensionInstallForcelist = ["${bitwarden};${webStore}"];
    };
  };

  darwin = {
    system.activationScripts.postActivation.text = ''
      mkdir -p ${lib.escapeShellArg externalExtensions}
      install -m 0644 ${bitwardenManifest} ${lib.escapeShellArg "${externalExtensions}/${bitwarden}.json"}
    '';
  };

  home = {
    home.packages = [pkgs.agent-browser];

    home.sessionVariables = {
      PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = "1";
      PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "true";
    };
  };
}
