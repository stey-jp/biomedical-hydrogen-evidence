// No package installation or network access is needed at commit time.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const version = '8.30.1';
const digests = {
  darwin_arm64: 'b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5',
  darwin_x64: 'dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709',
  linux_arm64: 'e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080',
  linux_x64: '551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb',
  windows_arm64: 'b95f5e4f5c425cedca7ee203d9afd29597e692c4924a12ed42f970537c72cc0f',
  windows_x64: 'd29144deff3a68aa93ced33dddf84b7fdc26070add4aa0f4513094c8332afc4e',
};
const windows = process.platform === 'win32';
const executable = windows ? 'gitleaks.exe' : 'gitleaks';
const options = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 };
const git = (...args) => execFileSync('git', args, options);
const dir = resolve(git('rev-parse', '--git-common-dir').trim(), 'secret-checks');
const temp = mkdtempSync(join(tmpdir(), 'secret-check-'));
const [mode, arg] = process.argv.slice(2);

function installTool(target) {
  const platform = (windows ? 'windows' : process.platform) + '_' + process.arch;
  if (!digests[platform]) throw Error('Unsupported platform');
  const name = 'gitleaks_' + version + '_' + platform + (windows ? '.zip' : '.tar.gz');
  const archive = join(temp, name);
  execFileSync('curl', ['-qfsSL', '--proto', '=https', '--max-time', '60', '--retry', '2', '-o', archive,
    'https://github.com/gitleaks/gitleaks/releases/download/v' + version + '/' + name], options);
  if (createHash('sha256').update(readFileSync(archive)).digest('hex') !== digests[platform]) throw Error('Checksum');
  mkdirSync(target, { recursive: true });
  execFileSync('tar', ['-xf', archive, '-C', target, executable], options);
  if (execFileSync(join(target, executable), ['version'], options).trim() !== version) throw Error('Version');
}

function install() {
  if (spawnSync('git', ['config', '--get', 'core.hooksPath'], options).status !== 1) {
    console.error('Existing core.hooksPath preserved. Integrate the scanner with your current hooks.');
    process.exitCode = 1;
    return;
  }
  const hooks = resolve(git('rev-parse', '--git-path', 'hooks').trim());
  const entries = ['pre-commit', 'commit-msg'].map(hook => [
    join(hooks, hook), '#!/bin/sh\n# Managed secret check\nexec node "$(git rev-parse --git-common-dir)/secret-checks/scan.mjs" ' + hook + ' "$@"\n',
  ]);
  if (entries.some(([path, body]) => existsSync(path) && readFileSync(path, 'utf8') !== body)) {
    console.error('Existing pre-commit or commit-msg hook preserved. No hooks installed.');
    process.exitCode = 1;
    return;
  }
  installTool(dir);
  // The installed copy works in linked worktrees and on branches predating this file.
  copyFileSync(fileURLToPath(import.meta.url), join(dir, 'scan.mjs'));
  mkdirSync(hooks, { recursive: true });
  for (const [path, body] of entries) writeFileSync(path, body, { mode: 0o755 });
  console.log('Installed pre-commit and commit-msg with Gitleaks ' + version);
}

function scan(args, input) {
  // Do not accept repository-wide ignore files or inline bypasses. Never print scanner output.
  const config = join(temp, 'scan.toml');
  const ignore = join(temp, '.gitleaksignore');
  writeFileSync(ignore, '');
  writeFileSync(config, [
    '[extend]', 'useDefault = true', '[[rules]]', 'id = "openai-token"',
    "regex = '''\\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{24,}'''",
    '[[rules]]', 'id = "provider-credential"',
    "regex = '''(?i)\\b(?:OPENAI_\\w*API_KEY|CLOUDFLARE_API_TOKEN|REVIEW_ADMIN_TOKEN|CF_API_TOKEN)[\"']?\\s*[:=]\\s*[\"']?([a-z0-9_-]{20,})'''",
    'secretGroup = 1',
  ].join('\n'));
  const report = join(temp, 'findings.json');
  const result = spawnSync(join(mode === 'ci' ? temp : dir, executable),
    [...args, '--config', config, '--gitleaks-ignore-path', ignore, '--ignore-gitleaks-allow',
      '--redact=100', '--no-banner', '--exit-code=42', '--report-format=json', '--report-path', report],
    { input, stdio: ['pipe', 'ignore', 'pipe'] });
  if (result.status === 0) return;
  if (result.status === 42) {
    for (const item of JSON.parse(readFileSync(report, 'utf8')).slice(0, 10)) {
      console.error('Blocked:', item.RuleID, 'line', item.StartLine, item.Commit?.slice(0, 10) || '',
        mode === 'ci' ? '' : JSON.stringify(item.File || 'commit message'));
    }
  }
  throw Error('Blocked');
}

const privatePath = /(?:^|\/)(?:\.env(?:\..*)?|\.dev\.vars(?:\..*)?|(?:credentials|service-account)[^/]*\.json|google-services\.json|id_(?:rsa|ed25519|ecdsa)|[^/]+\.(?:pem|key|p12|pfx|p8|jks|keystore|mobileprovision))$/i;
function checkNames(files) {
  for (const path of files.split('\0')) {
    if (privatePath.test(path) && !/(?:^|\/)(?:\.env|\.dev\.vars)\.example$/.test(path)) {
      console.error('Blocked sensitive filename.', mode === 'ci' ? '' : JSON.stringify(path));
      throw Error('Blocked');
    }
  }
}

function history() {
  if (git('rev-parse', '--is-shallow-repository').trim() !== 'false') throw Error('Incomplete history');
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  let base = event.pull_request?.base.sha || event.before;
  const head = git('rev-parse', 'HEAD').trim();
  if (head !== process.env.GITHUB_SHA) throw Error('Wrong revision');
  if (base && !/^[a-f0-9]{40}$/.test(base)) throw Error('Invalid base');
  if (!base || /^0+$/.test(base) || spawnSync('git', ['cat-file', '-e', base + '^{commit}'], options).status !== 0) {
    // A new feature branch may start from develop rather than the release branch.
    const refs = ['refs/remotes/origin/' + event.repository.default_branch];
    const develop = 'refs/remotes/origin/develop';
    if (spawnSync('git', ['show-ref', '--verify', '--quiet', develop], options).status === 0) refs.push(develop);
    base = spawnSync('git', ['merge-base', head, ...refs], options).stdout?.trim();
    if (base === head) base = spawnSync('git', ['rev-parse', '--verify', 'HEAD^'], options).stdout?.trim();
  }
  const range = base ? base + '..' + head : head;
  const history = ['--diff-merges=first-parent', '--no-renames', range];
  checkNames(git('log', '--format=', '--name-only', '--diff-filter=AMT', '-z', ...history));
  installTool(temp);
  scan(['git', '--log-opts=' + history.join(' ')]);
  scan(['stdin'], git('log', '--format=%B', range));
  console.log('Checked changed paths, commit diffs and messages.');
}

try {
  if (mode === 'install') install();
  else if (mode === 'ci') history();
  else if (mode === 'pre-commit') {
    checkNames(git('diff', '--cached', '--name-only', '--no-renames', '--diff-filter=AMT', '-z'));
    scan(['git', '--pre-commit', '--staged']);
  } else if (mode === 'commit-msg') scan(['stdin'], readFileSync(arg));
  else throw Error('Unknown command');
} catch {
  console.error('Secret check failed. Remove sensitive data or check Git, Node, curl, tar and the scanner installation.');
  process.exitCode = 1;
} finally {
  rmSync(temp, { recursive: true, force: true });
}
