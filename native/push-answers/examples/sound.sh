#!/usr/bin/env bash
# A room for examples/sound.rs on a machine without sound, or without touching the sound it has: a PipeWire of its own with a
# loudspeaker and a microphone that are not real. What the loudspeaker plays comes back into the microphone, later and
# quieter, and from the tenth second on the owner speaks into it. Needs pipewire, wireplumber, pipewire-pulse and pactl.
#
#     cargo build --release --example sound # without --release it is so slow that sound gets lost
#     examples/sound.sh <built example> noob.wav owner.wav folder [seconds late]
#
# In the folder: heard.wav is what the line gets, raw.wav what the microphone had.
set -euo pipefail
example=$(realpath "$1") noob=$(realpath "$2") owner=$(realpath "$3") folder=$(realpath "$4") late=${5:-0.06}

room=$(mktemp -d /tmp/room.XXXX) # a short path: a socket's may have 108 characters
export XDG_RUNTIME_DIR=$room XDG_STATE_HOME=$room/state XDG_CONFIG_HOME=$room/config
export DBUS_SESSION_BUS_ADDRESS=unix:path=$room/none # nothing of the owner's session
unset PULSE_SERVER PULSE_RUNTIME_PATH PIPEWIRE_REMOTE PIPEWIRE_RUNTIME_DIR
trap 'kill $(jobs -p) 2>/dev/null; wait 2>/dev/null; rm -r "$room"' EXIT

mkdir -p "$XDG_CONFIG_HOME/wireplumber/wireplumber.conf.d" "$XDG_STATE_HOME"
cat > "$XDG_CONFIG_HOME/wireplumber/wireplumber.conf.d/room.conf" <<'CONF'
wireplumber.profiles = {
  main = {
    hardware.audio = disabled, hardware.bluetooth = disabled, hardware.video-capture = disabled
    support.reserve-device = disabled, support.portal-permissionstore = disabled
    script.client.access-portal = disabled, support.logind = disabled
  }
}
CONF
{ pipewire & sleep 0.5; wireplumber & pipewire-pulse & } > "$folder/room.log" 2>&1
until pactl info > /dev/null 2>&1; do sleep 0.2; done

pactl load-module module-null-sink sink_name=speaker > /dev/null
pactl load-module module-null-sink sink_name=air channel_map=mono > /dev/null # what plays here the microphone hears
pactl load-module module-remap-source master=air.monitor source_name=mic > /dev/null
until pactl set-default-sink speaker 2> /dev/null; do sleep 0.2; done # wireplumber takes a moment
pactl set-default-source mic
pw-loopback --name echo --delay "$late" \
  --capture-props='{ target.object = speaker, stream.capture.sink = true }' --playback-props='{ target.object = air }' &
sleep 1
echo=$(pactl list source-outputs | awk '/^Source Output #/ { n = substr($3, 2) } /node.name = "input.echo"/ { print n }')
pactl set-source-output-volume "$echo" 70% # -9 dB, the echo's alone
pw-record --target mic --channels 1 --rate 48000 "$folder/raw.wav" &
(sleep 10; exec pw-play --target air "$owner") &

"$example" "$noob" "$folder/heard.wav"
