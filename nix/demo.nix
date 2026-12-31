# Records the demo video: the real plugin in the Strudel web build, headless Chromium, an MP4 with sound.
# Also writes a silent GIF beside it, for the README.
# Usage: nix run .#demo [-- OUTPUT.mp4]
{ pkgs, src }:

pkgs.writeShellApplication {
  name = "strudel-cave-demo";
  runtimeInputs = [ pkgs.nodejs_22 pkgs.ffmpeg-headless ];
  text = ''
    # The driver package and the browsers come from one nixpkgs, so their versions match.
    export PLAYWRIGHT_CORE=${pkgs.playwright-driver}/index.mjs
    export PLAYWRIGHT_BROWSERS_PATH=${pkgs.playwright-driver.browsers}
    export PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1
    export DEMO_OUT="''${1:-$PWD/strudel-cave-demo.mp4}"
    cd "${src}/demo"
    node record.mjs
    ffmpeg -y -loglevel error -i "$DEMO_OUT" \
      -vf "fps=8,scale=640:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer:bayer_scale=4" \
      "''${DEMO_OUT%.mp4}.gif"
  '';
}
