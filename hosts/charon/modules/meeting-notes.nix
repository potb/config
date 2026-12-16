{
  services.meeting-notes = {
    backend = "native";
    contextCommand = "costo-knowledge-query";
    model = "large-v3";
    live = true;
    liveMode = "worker";
    ocrEngine = "rapidocr-gpu";
    ocrGate = "on";
    captureSeconds = 1;
    retentionDays = null;
    privateData = true;
    slack = {
      enable = true;
      postTo = "channel";
    };
  };
}
