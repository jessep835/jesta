// electron-builder afterPack hook: Widevine VMP-signs the packaged app with castlabs' free EVS
// service. Netflix and some other services refuse to play in unsigned builds; Spotify, YouTube
// Movies and many others work either way.
//
// Signing needs an EVS account (python -m castlabs_evs.account signup) whose name and password
// are given as EVS_ACCOUNT_NAME / EVS_PASSWD (GitHub repository secrets for the release
// workflow). Without them this step is skipped and says so.
const { execFileSync } = require('node:child_process');

exports.default = async function vmpSign(context) {
  if (!process.env.EVS_ACCOUNT_NAME || !process.env.EVS_PASSWD) {
    console.log('  • VMP signing skipped: EVS_ACCOUNT_NAME / EVS_PASSWD not set (Netflix will not play in this build)');
    return;
  }
  const python = process.platform === 'win32' ? 'python' : 'python3';
  console.log(`  • VMP signing ${context.appOutDir}`);
  execFileSync(python, ['-m', 'castlabs_evs.vmp', '--no-ask', 'sign-pkg', context.appOutDir], { stdio: 'inherit' });
  execFileSync(python, ['-m', 'castlabs_evs.vmp', '--no-ask', 'verify-pkg', context.appOutDir], { stdio: 'inherit' });
};
