{
  lib,
  python3,
  onnxruntime,
  gpuTargets ? ["gfx1100"],
}: let
  hipArchitectures = lib.cmakeFeature "CMAKE_HIP_ARCHITECTURES" (lib.concatStringsSep ";" gpuTargets);
  isHipArchitectures = flag: lib.hasPrefix "-DCMAKE_HIP_ARCHITECTURES" flag;
  python = python3.override {
    self = python;
    packageOverrides = self: super: {
      opencv4 =
        (super.opencv4.override {
          enabledModules = ["core" "imgproc" "imgcodecs" "python3"];
          runAccuracyTests = false;
          enableContrib = false;
        }).overrideAttrs {
          pythonImportsCheck = ["cv2"];
        };
      onnxruntime = let
        native =
          (onnxruntime.override {
            python3Packages = self;
            pythonSupport = true;
            rocmSupport = true;
          }).overrideAttrs (attrs: {
            patches = (attrs.patches or []) ++ [./migraphx-model-cache-key.patch];
            cmakeFlags =
              map (flag:
                if isHipArchitectures flag
                then hipArchitectures
                else flag)
              attrs.cmakeFlags;
          });
      in
        (super.onnxruntime.override {onnxruntime = native;}).overrideAttrs (attrs: {
          postInstall =
            (attrs.postInstall or "")
            + ''
              cp ${native}/lib/libonnxruntime_providers_migraphx.so $out/${python.sitePackages}/onnxruntime/capi/
            '';
        });
    };
  };
in
  python.withPackages (ps: [ps.rapidocr])
