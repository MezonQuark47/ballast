#!/bin/sh
# Turns the renders into the site's webp files, a little brighter, plus a grain tile that hides gradient steps.
# Usage: sh export.sh <render dir>
out="$(dirname "$0")/../web/public/orb"
mkdir -p "$out"
for f in "$1"/*.png; do
  ffmpeg -v error -y -i "$f" -vf "colorlevels=rimax=0.9:gimax=0.9:bimax=0.9" -c:v libwebp -quality 92 "$out/$(basename "$f" .png).webp"
done
ffmpeg -v error -y -f lavfi -i "color=gray:s=180x180,format=gray,noise=alls=90:allf=u" -frames:v 1 "$out/grain.png"
