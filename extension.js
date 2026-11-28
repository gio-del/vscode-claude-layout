const vscode = require('vscode');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Launch requests: an external tool (a launcher, a script) asks the window that is about to open
// to start Claude Code with specific arguments. One JSON file per window in REQ_DIR,
//   <encodeURIComponent(key)>.json = {"args": [...], "at": <epoch seconds>}
// where key = the .code-workspace file of a multi-root window, else its folder. Read once, then
// deleted; ignored after MAX_AGE seconds. Only a small whitelist of arguments is accepted
// (see validArgs), so a request can never start Claude with arbitrary flags.
const REQ_DIR = process.env.XDG_RUNTIME_DIR
  ? path.join(process.env.XDG_RUNTIME_DIR, 'claude-layout')
  : path.join(os.tmpdir(), `claude-layout-${typeof process.getuid === 'function' ? process.getuid() : 'user'}`);
const MAX_AGE = 120;
const PANEL = { right: 'positionPanelRight', bottom: 'positionPanelBottom', left: 'positionPanelLeft' };

function config() {
  return vscode.workspace.getConfiguration('claudeLayout');
}

function roots() {
  return (vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath);
}

function folder() {
  const r = roots();
  return r.length ? r[0] : null;
}

function requestKey() {
  const ws = vscode.workspace.workspaceFile;
  if (ws && ws.scheme === 'file') return ws.fsPath;
  return folder();
}

// Accepted: optionally `--resume <session uuid>` or `-n <name>`, then any number of
// `--add-dir <path>` where <path> is one of this window's other workspace roots.
function validArgs(a) {
  if (!Array.isArray(a)) return false;
  let i = 0;
  if (a[0] === '--resume') {
    if (!/^[0-9a-f-]{36}$/.test(a[1] || '')) return false;
    i = 2;
  } else if (a[0] === '-n') {
    if (!/^[a-z0-9][a-z0-9-]{0,60}$/.test(a[1] || '')) return false;
    i = 2;
  }
  const others = roots().slice(1);
  for (; i < a.length; i += 2) {
    if (a[i] !== '--add-dir' || !others.includes(a[i + 1])) return false;
  }
  return true;
}

// The request directory must be ours and private: never trust a directory someone else made.
function safeDir() {
  try {
    fs.mkdirSync(REQ_DIR, { recursive: true, mode: 0o700 });
    const st = fs.statSync(REQ_DIR);
    if (!st.isDirectory()) return false;
    if (typeof process.getuid === 'function' && (st.uid !== process.getuid() || (st.mode & 0o077))) return false;
    return true;
  } catch (e) {
    return false;
  }
}

function takeRequest() {
  const key = requestKey();
  if (!key || !safeDir()) return null;
  const file = path.join(REQ_DIR, encodeURIComponent(key) + '.json');
  let req;
  try {
    req = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.unlinkSync(file);
  } catch (e) {
    return null;
  }
  if (!req || Date.now() / 1000 - req.at > MAX_AGE) return null;
  if (validArgs(req.args)) return req.args;
  vscode.window.showWarningMessage('Claude Layout: invalid launch request, ignored');
  return null;
}

function quote(s) {
  return /^[A-Za-z0-9_./=:-]+$/.test(s) ? s : "'" + s.replace(/'/g, "'\\''") + "'";
}

function newTerminal(name, args) {
  const term = vscode.window.createTerminal({
    name,
    iconPath: new vscode.ThemeIcon('sparkle'),
    location: vscode.TerminalLocation.Panel,
    cwd: folder() || undefined,
    isTransient: true,
  });
  // `command` is application-scoped: a repository's .vscode/settings.json cannot change it.
  const cmd = config().inspect('command');
  const command = (cmd && (cmd.globalValue || cmd.defaultValue)) || 'claude';
  term.sendText([command, ...args.map(quote)].join(' '));
  return term;
}

async function apply(fromStartup) {
  const run = (c) => vscode.commands.executeCommand(c).then(undefined, () => {});
  const req = takeRequest();
  if (fromStartup && !req && !config().get('openOnStartup', true)) return;

  await run('workbench.action.' + (PANEL[config().get('panelPosition', 'right')] || PANEL.right));
  if (config().get('closeSecondarySideBar', true)) await run('workbench.action.closeAuxiliaryBar');

  let term = vscode.window.terminals.find((t) => t.name === 'Claude');
  if (req && req[0] === '--resume') term = newTerminal('Claude (resumed)', req);
  else if (!term) term = newTerminal('Claude', req || []);
  term.show(true);
  await run('workbench.view.explorer');
}

exports.activate = (ctx) => {
  ctx.subscriptions.push(vscode.commands.registerCommand('claudeLayout.apply', () => apply(false)));
  // When the window is already open, the launcher just focuses it: watch for new requests.
  const key = requestKey();
  if (key && safeDir()) {
    try {
      const mine = encodeURIComponent(key) + '.json';
      const w = fs.watch(REQ_DIR, (ev, name) => {
        if (name === mine && fs.existsSync(path.join(REQ_DIR, mine))) setTimeout(() => apply(false), 300);
      });
      ctx.subscriptions.push({ dispose: () => w.close() });
    } catch (e) {}
  }
  apply(true);
};

exports.deactivate = () => {};

// For tests only.
exports._test = { validArgs, quote, requestKey, REQ_DIR };
