{
  lib,
  stdenvNoCC,
  makeWrapper,
  python3,
  ffmpeg,
  tesseract5,
}: let
  tesseract = tesseract5.override {enableLanguages = ["eng" "fra"];};
in
  stdenvNoCC.mkDerivation {
    pname = "ocrwrap";
    version = "1";

    dontUnpack = true;
    nativeBuildInputs = [makeWrapper];

    installPhase = ''
      runHook preInstall

      install -Dm644 ${./ocrwrap.py} $out/libexec/ocrwrap/ocrwrap.py
      makeWrapper ${python3}/bin/python3 $out/bin/ocrwrap \
        --add-flags "-I $out/libexec/ocrwrap/ocrwrap.py" \
        --set REAL_TESSERACT ${lib.getExe tesseract} \
        --prefix PATH : ${lib.makeBinPath [ffmpeg]} \
        --set-default OW_LANG eng+fra

      runHook postInstall
    '';

    meta = {
      description = "Tesseract front end that cuts a screenshot into text boxes before recognition";
      license = lib.licenses.mit;
      platforms = lib.platforms.linux;
      mainProgram = "ocrwrap";
    };
  }
