#!/usr/bin/env python3
"""Set a client's release metadata before bundling, including its update channel."""
import argparse
import json
from pathlib import Path
import re

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--app', type=Path, default=Path('app'))
parser.add_argument('--config', type=Path, default=Path('nsh.json'))
parser.add_argument('--version', required=True)
parser.add_argument('--build', type=int, required=True)
parser.add_argument('--target', help='NSH packaging target for a platform-specific app name')
parser.add_argument('--channel', choices=['direct', 'store', 'testflight'], default='direct')
args = parser.parse_args()
if not re.fullmatch(r'\d+\.\d+\.\d+', args.version) or args.build < 3:
    parser.error('use a stable semantic version and a build greater than the existing Store build 2')
# What the system says when it asks for the microphone.
MICROPHONE = 'Noob hears you during a call with it and while you dictate.'
path = args.config
config = json.loads(path.read_text())
config.update(id='dev.noop.app', version=args.version, build=args.build)
config['updater'].pop('github', None)
config['updater']['url'] = 'https://noop.lvtomatoj.stream/api/updates/direct/latest.json'
# Both Mac architectures use the new name before NSH generates the executable, plist and signed archives.
# Keep the desktop ID, update keys and the installation paths other platforms already use.
if args.channel == 'direct' and args.target == 'macos':
    config['name'] = 'Noob'
    config['macos']['infoPlist']['NSMicrophoneUsageDescription'] = MICROPHONE
# Our own crate, for calls: app/native-call.ts loads it where it is. Not in nsh.json: the web client has no use for it,
# and `nsh check`, `nsh test` and `nsh publish` would build it each time.
if args.channel == 'direct' and args.target in ('linux', 'windows', 'macos'):
    config['rust'] = 'native/push-answers'
if args.channel == 'store':
    config['id'] = 'dev.huacnlee.noop'
    del config['updater']['channels'], config['updater']['packages']['source']  # Nightly is the direct app
    config['updater']['url'] = 'https://github.com/LVtomatoJ/noob/releases/latest/download/store-latest.json'
    # The Mac App Store takes only sandboxed apps; the direct download stays unsandboxed.
    config.setdefault('macos', {})['entitlements'] = {
        **config['macos'].get('entitlements', {}),
        'com.apple.security.app-sandbox': True,
        'com.apple.security.network.client': True,
        'com.apple.security.device.audio-input': True,
        'com.apple.security.files.user-selected.read-only': True,
    }
elif args.channel == 'testflight':
    # This fork's own iPhone app. TestFlight updates it, and the package certificate covers only dev.noop.app.
    config['id'] = 'com.lvtomatoj.noop'
    # The name under the iPhone icon. The data belongs to the ID.
    config['name'] = 'Noob'
    del config['updater']
    # Answered in the package: the upload-only key of the release job may not answer it in App Store Connect.
    uses = config['store']['ios']['usesNonExemptEncryption']
    plist = config.setdefault('ios', {}).setdefault('infoPlist', {})
    plist['ITSAppUsesNonExemptEncryption'] = uses
    # Calls (native/push-answers/src/call): the sound goes on while the phone is locked ("audio"), and the system takes
    # calls only from an app that says it makes them ("voip"). NSH adds its own modes to these.
    plist['UIBackgroundModes'] = ['audio', 'voip']
    plist['NSMicrophoneUsageDescription'] = MICROPHONE
    # Pushes from Apple: nsh-extra's `Push`, and our crate for the buttons on them, the watch and calls. Only here: with
    # a part more in nsh.json, or one of these imports in the repository, installed desktop apps would refuse the update package.
    config['dependencies']['nsh-extra']['features'].append('push')
    config['rust'] = 'native/push-answers'
    source, none = args.app / 'native-push.ts', 'export const Push: NativePush | null = null;'
    text = source.read_text()
    if none not in text:
        parser.error(f'{source} has no line "{none}"')
    source.write_text(text.replace(none, 'import { Push as native } from "nsh-extra";\nexport const Push: NativePush | null = native;'))
    watch, none = args.app / 'native-watch.ts', 'export const Watch: NativeWatch | null = null;'
    text = watch.read_text()
    if none not in text:
        parser.error(f'{watch} has no line "{none}"')
    watch.write_text(text.replace(none, 'import { Watch as native } from "noob-push-answers";\nexport const Watch: NativeWatch | null = native;'))
    call, none = args.app / 'native-call.ts', 'export const Call = signal<CallLine | null>(null);'
    text = call.read_text()
    if none not in text:
        parser.error(f'{call} has no line "{none}"')
    call.write_text(text.replace(none, 'import { Call as native } from "noob-push-answers";\nexport const Call = signal<CallLine | null>(native);'))
# The Linux package goes without WebKitGTK, which NSH links in as soon as the app can make a web view: there an agent's
# page is opened as a file. Installed Linux apps also run the update package, where `WebView.available()` says no.
if args.target == 'linux':
    source = args.app / 'web-page.tsx'
    if '<WebView' not in source.read_text():
        parser.error(f'{source} makes no web view: this step has to follow it to where it is made')
    source.write_text('''import { signal } from "nsh";
export const showsPages = signal(false);
export const WebPage = (_: { html: string; onFail: () => void }) => null;
''')
path.write_text(json.dumps(config, indent=2) + '\n')
(args.app / 'version.ts').write_text(f'export const CLIENT_VERSION = "{args.version}";\n')
