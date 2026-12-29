import { READ } from '../../shared/git-core.js';

// Local snapshots cover reads only. No command runs or writes to the workstation.
export const changes = ['M  README.md', ' M src/lib/time/clock.js', ' M src/lib/time/zone.js', ' D src/index.js', '?? tests/clock.test.js'];
export const projects = ['Clock', 'Calendar', 'Time Zones'].map(name => ({ name, path: `/workspace/${name}` }));

export function scmHost({ files = changes, view = 'tree', layout = 'inline', error, smart = true }) {
  const status = ['## main...origin/main', ...files, ''].join('\0');
  const settings = new Map([['scm.view', view], ['scm.diffLayout', layout], ['git.enableSmartCommit', smart]]);
  return {
    settings: {
      get: (section, key, fallback) => settings.get(`${section}.${key}`) ?? fallback,
      set: (section, key, value) => settings.set(`${section}.${key}`, value),
    },
    async exec(command, args) {
      const operation = command === 'git' && READ.every((arg, index) => args[index] === arg) && args[READ.length];
      if (operation === 'status' && !error) { return { code: 0, stdout: status }; }
      if (operation === 'diff') { return { code: 0, stdout: '@@ -1 +1 @@\n-const zone = "local";\n+const zone = "UTC";' }; }
      if (operation === 'stash' || operation === 'branch') { return { code: 0, stdout: '' }; }
      return { code: 1, stdout: '', stderr: error || 'This preview is read-only.' };
    },
  };
}

export function projectHost({ entries = projects, loading, error }) {
  const settings = new Map([['projects', entries]]);
  return {
    shared: { get: () => '/workspace' },
    fs: { async read() {
      if (error) { throw new Error(error); }
      if (loading) { return new Promise(() => {}); }
      return null;
    } },
    settings: {
      whenReady: async () => {},
      get: (_section, key, fallback) => settings.get(key) ?? fallback,
      set: (_section, key, value) => settings.set(key, value),
    },
    terminals: { open() {} },
  };
}
