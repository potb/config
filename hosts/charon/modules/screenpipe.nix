{
  config,
  lib,
  pkgs,
  ...
}: let
  meetingNotes = config.services.meeting-notes;
  gpuOcr = meetingNotes.enable && meetingNotes.ocrEngine == "rapidocr-gpu";
in {
  home-manager.users.potb = {
    home.packages = [pkgs.screenpipe];

    systemd.user.services.screenpipe = {
      Unit = {
        Description = "screenpipe screen and audio recorder";
        PartOf = ["graphical-session.target"];
        After = ["graphical-session.target" "pipewire-pulse.service"];
      };
      Service = {
        ExecStart = "${pkgs.screenpipe}/bin/screenpipe record --port 3030 --disable-telemetry --disable-audio --language french --language english";
        Environment =
          ["SCREENPIPE_WAYLAND_CAPTURE=grim" "OW_LANG=eng+fra"]
          ++ lib.optionals gpuOcr [
            "OW_GPU_SOCKET=%t/meeting-notes/ocr.sock"
            "OW_GPU_TIMEOUT=180"
          ];
        Restart = "always";
        RestartSec = 10;
      };
      Install.WantedBy = ["graphical-session.target"];
    };
  };
}
