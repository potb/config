{
  services.meeting-notes = {
    backend = "native";
    model = "large-v3";
    live = true;
    retentionDays = null;
    privateData = true;
    slack = {
      enable = true;
      postTo = "dm";
    };
  };
}
