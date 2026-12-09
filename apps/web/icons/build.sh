#!/bin/sh
# Renders the app icons in public/ from the SVGs here. Needs rsvg-convert (librsvg).
# full-bleed: a plain square; iOS and launchers round the corners themselves.
# maskable: the crystal stays inside the circle Android may cut the icon to.
set -eu
here=$(dirname "$0")
public="$here/../public"
rsvg-convert -w 192 -h 192 "$here/full-bleed.svg" -o "$public/icon-192.png"
rsvg-convert -w 512 -h 512 "$here/full-bleed.svg" -o "$public/icon-512.png"
rsvg-convert -w 512 -h 512 "$here/maskable.svg" -o "$public/icon-maskable-512.png"
rsvg-convert -w 180 -h 180 "$here/full-bleed.svg" -o "$public/apple-touch-icon.png"
