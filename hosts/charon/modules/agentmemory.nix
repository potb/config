{
  config,
  lib,
  pkgs,
  ...
}: let
  cfg = config.services.agentmemory;
  tailnetPort = 8443;
in {
  services.agentmemory.gatewayKeyFromSops = true;

  systemd.services.agentmemory-tailnet = lib.mkIf cfg.enable {
    description = "Publish agentmemory on the tailnet over HTTPS";
    wants = ["tailscaled.service"];
    after = ["tailscaled.service"];
    wantedBy = ["multi-user.target"];
    serviceConfig = {
      Type = "oneshot";
      RemainAfterExit = true;
      ExecStart = "${pkgs.tailscale}/bin/tailscale serve --bg --https=${toString tailnetPort} http://127.0.0.1:${toString cfg.port}";
      Restart = "on-failure";
      RestartSec = 60;
    };
  };
}
