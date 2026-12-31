import json
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).with_name('prepare-client-release.py')
CONFIG = SCRIPT.parent.parent / 'nsh.json'
PUSH = CONFIG.parent / 'app' / 'native-push.ts'
WATCH = CONFIG.parent / 'app' / 'native-watch.ts'
CALL = CONFIG.parent / 'app' / 'native-call.ts'
PAGE = CONFIG.parent / 'app' / 'web-page.tsx'

class ReleaseMetadataTest(unittest.TestCase):
    def test_channels_preserve_capabilities_and_trust(self):
        with tempfile.TemporaryDirectory() as directory:
            app = Path(directory)
            original = json.loads(CONFIG.read_text())
            (app / 'nsh.json').write_text(json.dumps(original))
            for channel, app_id in [('store', 'dev.huacnlee.noop'), ('direct', 'dev.noop.app')]:
                subprocess.run(['python3', str(SCRIPT), '--app', directory, '--config', str(app / 'nsh.json'), '--version', '1.0.1', '--build', '3', '--channel', channel], check=True)
                config = json.loads((app / 'nsh.json').read_text())
                self.assertEqual((config['id'], config['version'], config['build']), (app_id, '1.0.1', 3))
                self.assertEqual(config['capabilities'], original['capabilities'])
                self.assertEqual(config['updater']['packages']['roots'], original['updater']['packages']['roots'])
                self.assertEqual(config['updater'].get('channels', {}).get('nightly', ''), '' if channel == 'store' else 'https://noop.lvtomatoj.stream/api/updates/nightly/latest.json')
                self.assertNotIn('github', config['updater'])
                self.assertIn('publicKey', config['updater'])
                self.assertEqual(config['dependencies'], original['dependencies'])
                self.assertNotIn('rust', config)
                self.assertEqual(config.get('ios'), original.get('ios'))  # no calls
                endpoint = 'store-latest.json' if channel == 'store' else '/direct/latest.json'
                self.assertTrue(config['updater']['url'].endswith(endpoint))
                self.assertIn('"1.0.1"', (app / 'version.ts').read_text())
                sandboxed = config.get('macos', {}).get('entitlements', {}).get('com.apple.security.app-sandbox', False)
                self.assertEqual(sandboxed, channel == 'store')
                (app / 'nsh.json').write_text(json.dumps(original))

    def test_direct_mac_uses_the_new_bundle_name_with_the_same_identity(self):
        original = json.loads(CONFIG.read_text())
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'nsh.json'
            for target in ('macos', 'windows', 'linux', 'web'):
                path.write_text(json.dumps(original))
                page = Path(directory) / 'web-page.tsx'
                page.write_text(PAGE.read_text())
                subprocess.run(['python3', str(SCRIPT), '--app', directory, '--config', str(path),
                                '--version', '1.2.3', '--build', '1005', '--target', target], check=True)
                config = json.loads(path.read_text())
                self.assertEqual(config['name'], 'Noob' if target == 'macos' else original['name'])
                self.assertEqual(config['id'], 'dev.noop.app')
                self.assertEqual(config['updater'], original['updater'])
                self.assertEqual(config['capabilities'], original['capabilities'])
                self.assertEqual(config['dependencies'], original['dependencies'])
                # calls: our crate in the desktop apps, not in the web client
                self.assertEqual(config.get('rust'), None if target == 'web' else 'native/push-answers')
                self.assertEqual('call' in config['macos']['infoPlist'].get('NSMicrophoneUsageDescription', ''), target == 'macos')
                # WebKitGTK is no part of the Linux package; every name the app imports is still there
                self.assertEqual('WebView' in page.read_text(), target != 'linux')
                for name in ('showsPages', 'WebPage'):
                    self.assertIn(f'export const {name} =', page.read_text())

    def test_testflight_is_its_own_app_without_an_updater(self):
        with tempfile.TemporaryDirectory() as directory:
            app = Path(directory)
            original = json.loads(CONFIG.read_text())
            (app / 'nsh.json').write_text(json.dumps(original))
            (app / 'native-push.ts').write_text(PUSH.read_text())
            (app / 'native-watch.ts').write_text(WATCH.read_text())
            (app / 'native-call.ts').write_text(CALL.read_text())
            subprocess.run(['python3', str(SCRIPT), '--app', directory, '--config', str(app / 'nsh.json'), '--version', '1.0.1', '--build', '3', '--channel', 'testflight'], check=True)
            config = json.loads((app / 'nsh.json').read_text())
            self.assertEqual((config['id'], config['version'], config['build']), ('com.lvtomatoj.noop', '1.0.1', 3))
            self.assertEqual(config['name'], 'Noob')
            self.assertEqual(config['capabilities'], original['capabilities'])
            self.assertNotIn('updater', config)
            self.assertIs(config['ios']['infoPlist']['ITSAppUsesNonExemptEncryption'], False)
            self.assertEqual(config['dependencies']['nsh-extra']['features'], ['speech', 'push'])
            self.assertTrue((CONFIG.parent / config['rust'] / 'Cargo.toml').is_file())
            self.assertIn('Push: NativePush | null = native;', (app / 'native-push.ts').read_text())
            self.assertIn('Watch: NativeWatch | null = native;', (app / 'native-watch.ts').read_text())
            self.assertIn('Call = signal<CallLine | null>(native);', (app / 'native-call.ts').read_text())
            self.assertEqual(config['ios']['infoPlist']['UIBackgroundModes'], ['audio', 'voip'])
            self.assertIn('call', config['ios']['infoPlist']['NSMicrophoneUsageDescription'])

    def test_bad_metadata_does_not_mutate_files(self):
        with tempfile.TemporaryDirectory() as directory:
            app = Path(directory)
            (app / 'nsh.json').write_text(CONFIG.read_text())
            for version, build in [('1.0.1', '2'), ('dev', '3')]:
                result = subprocess.run(['python3', str(SCRIPT), '--app', directory, '--config', str(app / 'nsh.json'), '--version', version, '--build', build], capture_output=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual((app / 'nsh.json').read_text(), CONFIG.read_text())

if __name__ == '__main__':
    unittest.main()
