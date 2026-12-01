'use strict';
/**
 * The commands this repository ships, run through `util` rather than by path.
 *
 * Dispatch is covered in `util.test.js` against scratch sources. These tests
 * register the real `commands/` folder instead, so what runs is the file a
 * machine would get, reached the way a machine would reach it.
 */

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ROOT, scratch, write, util } = require('./helpers/scratch');

/**
 * Two clones of one bare remote, the way two machines share one project.
 *
 * `git uncommitted` is the only command here that needs a repository rather than a
 * folder, and it is the one command that overwrites files, so its tests build
 * the real thing: a remote, a first commit, and a named machine each side.
 */
function twoMachines(name) {
  const dir = scratch(name);
  const remote = path.join(dir, 'remote.git');
  git(['init', '--bare', '-q', '-b', 'main', remote], dir);

  const desktop = path.join(dir, 'desktop');
  git(['clone', '-q', remote, desktop], dir);
  settle(desktop, 'desktop');
  fs.writeFileSync(path.join(desktop, 'a.txt'), 'one\ntwo\nthree\n');
  fs.writeFileSync(path.join(desktop, 'keep.md'), '# notes\n');
  git(['add', '-A'], desktop);
  git(['commit', '-qm', 'first'], desktop);
  git(['push', '-q', '-u', 'origin', 'main'], desktop);

  const laptop = path.join(dir, 'laptop');
  git(['clone', '-q', remote, laptop], dir);
  settle(laptop, 'laptop');

  return { dir, remote, desktop, laptop };
}

// The ceiling stops git looking for a repository above the scratch folders: a test whose
// repository was wiped would otherwise commit into this repository, found one level up.
const CEILING = path.join(ROOT, 'tmp');
const git = (args, cwd) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CEILING_DIRECTORIES: CEILING } });
  assert.strictEqual(r.status, 0, `git ${args[0]}: ${r.stderr}`);
  return (r.stdout || '').trim();
};

/** Identity and machine name, local to the clone so no test reads ~/.gitconfig. */
function settle(clone, machine) {
  git(['config', 'user.name', 'scratch'], clone);
  git(['config', 'user.email', 'scratch@example.com'], clone);
  git(['config', 'util.machine', machine], clone);
}

/** Untrimmed: the leading space in ` M a.txt` is what says a file is unstaged. */
const status = (clone) =>
  spawnSync('git', ['status', '--short'], { cwd: clone, encoding: 'utf8' }).stdout;

/** A scratch registry holding this repository's own source and nothing else. */
function shipped(name) {
  const home = scratch(name);
  const added = util(home, ['source', 'add', path.join(ROOT, 'commands')]);
  assert.strictEqual(added.code, 0, added.stderr);
  return home;
}

test('the shipped source lists four namespaces, two of them aliased', () => {
  const home = shipped('shipped-listing');
  const listing = util(home, ['ls']);

  assert.strictEqual(listing.code, 0, listing.stderr);
  assert.match(listing.stdout, /^ {2}claude$/m);
  assert.match(listing.stdout, /^ {2}fs$/m);
  assert.match(listing.stdout, /^ {2}git · g$/m);
  assert.match(listing.stdout, /^ {2}github · gh$/m);
  for (const name of ['proxy', 'tokens', 'tree', 'merge', 'open', 'link', 'repos', 'save', 'uncommitted', 'bookmark']) {
    assert.match(listing.stdout, new RegExp(`\\b${name}\\b`), `${name} is listed`);
  }
});

test('every shipped command prints its own header when asked for help', () => {
  const home = shipped('shipped-help');
  // Every command, in every header style: a `/** */` block, a run of `//`
  // lines, a run of `#` lines. The shell scripts read their own header with
  // awk, because a shell script cannot require lib/command.js.
  const commands = [
    'claude proxy', 'claude tokens', 'fs link', 'fs merge', 'fs open', 'fs tree',
    'git repos', 'git save', 'git uncommitted', 'github bookmark',
  ];
  for (const name of commands) {
    const run = util(home, [...name.split(' '), '--help']);
    assert.strictEqual(run.code, 0, `${name} --help exits 0: ${run.stderr}`);
    // One plain sentence, first thing, saying what the command does. A reader
    // asking for help is asking that, and nothing above it answers it.
    const opening = run.stdout.split('\n\n')[0].replace(/\n/g, ' ');
    assert.match(opening, new RegExp(`^util ${name}: [^.]+\\.$`),
      `${name} --help opens on a sentence saying what the command does`);
    // A header is what a user reads, so it carries no repository history and no
    // note to ourselves. `git uncommitted` keeps its provenance in a second comment
    // block, below the one this prints.
    assert.doesNotMatch(run.stdout, /\bWas\b|\bFlow\b|\bTODO\b/,
      `${name} --help carries no provenance and no TODO`);
    assert.doesNotMatch(run.stdout, /^\s*\/\s*$/m,
      `${name} --help drops the comment terminator rather than printing it`);
  }
});

test('claude tokens counts markdown at 2.8 bytes a token and code at 2.4, then a total', () => {
  const home = shipped('claude-tokens');
  const dir = scratch('claude-tokens-target');
  write(dir, 'notes.md', 'x'.repeat(2800));
  write(dir, 'main.ts', 'x'.repeat(2400));
  const result = util(home, ['claude', 'tokens', path.join(dir, 'notes.md'), path.join(dir, 'main.ts')]);
  assert.strictEqual(result.code, 0, result.stderr);
  assert.match(result.stdout, /^ +1\.0k +2800 .*notes\.md$/m);
  assert.match(result.stdout, /^ +1\.0k +2400 .*main\.ts$/m);
  assert.match(result.stdout, /^ +2\.0k +total$/m);
  const bad = util(home, ['claude', 'tokens', path.join(dir, 'missing.md')]);
  assert.strictEqual(bad.code, 1, 'a missing file fails');
});

test('fs tree prints each entry, and hides the noise', () => {
  const home = shipped('fs-tree');
  const dir = scratch('fs-tree-target');
  write(dir, 'src/parser.js', '// Splits the input into tokens.\n');
  write(dir, 'notes.md', '# Notes\n');
  write(dir, 'node_modules/junk/index.js', 'module.exports = 1;\n');

  const result = util(home, ['fs', 'tree', dir]);
  assert.strictEqual(result.code, 0, result.stderr);
  assert.match(result.stdout, /parser\.js/);
  assert.doesNotMatch(result.stdout, /Splits the input/, 'a file\'s comment stays in the file');
  assert.doesNotMatch(result.stdout, /node_modules/, 'node_modules is hidden by default');
});

test('fs tree prints one line per folder, and names a folder of folders only through its children', () => {
  const home = shipped('fs-tree-list');
  const dir = scratch('fs-tree-list-target');
  write(dir, 'README.md', 'a\n');
  write(dir, 'src/parser/lexer.js', 'a\nb\n');
  write(dir, 'src/parser/deep/more.js', 'a\n');
  fs.mkdirSync(path.join(dir, 'empty'));

  const whole = util(home, ['fs', 'tree', dir]);
  assert.strictEqual(whole.code, 0, whole.stderr);
  const lines = whole.stdout.trim().split('\n').slice(1, -2);
  assert.deepStrictEqual(lines, [
    './: README.md 1',
    'empty/:',
    'src/parser/: lexer.js 2',
    'src/parser/deep/: more.js 1',
  ], 'src/ holds only a folder, so it gets no line; an empty folder still does');

  const shallow = util(home, ['fs', 'tree', dir, '--depth', '2']);
  assert.match(shallow.stdout, /^src\/: parser\/$/m, 'a folder past the depth is named beside its parent\'s files');
  assert.doesNotMatch(shallow.stdout, /lexer/);
});

test('fs tree is reachable by its short name, because no other namespace has a tree', () => {
  const home = shipped('fs-tree-short');
  const dir = scratch('fs-tree-short-target');
  write(dir, 'a.txt', 'x\n');

  const result = util(home, ['tree', dir]);
  assert.strictEqual(result.code, 0, result.stderr);
  assert.match(result.stdout, /a\.txt/);
});

test('fs merge fences each file under its path, and honours a line range', () => {
  const home = shipped('fs-merge');
  const dir = scratch('fs-merge-target');
  write(dir, 'a.js', 'one\ntwo\nthree\nfour\n');
  write(dir, 'b.md', '# heading\n');

  const whole = util(home, ['fs', 'merge', path.join(dir, 'a.js'), path.join(dir, 'b.md')]);
  assert.strictEqual(whole.code, 0, whole.stderr);
  assert.match(whole.stdout, /^``` .*a\.js$/m, 'the path is the label, with no language beside it');
  assert.match(whole.stdout, /^``` .*b\.md$/m);
  assert.match(whole.stdout, /three/);

  const sliced = util(home, ['fs', 'merge', `${path.join(dir, 'a.js')}:2-3`]);
  assert.strictEqual(sliced.code, 0, sliced.stderr);
  assert.match(sliced.stdout, /two/);
  assert.doesNotMatch(sliced.stdout, /four/, 'a range stops where it says it stops');
});

test('fs merge numbers every line by its place in the file, a range included', () => {
  const home = shipped('fs-merge-numbers');
  const dir = scratch('fs-merge-numbers-target');
  write(dir, 'a.md', ['one', '', '', '', 'five', '', 'seven', 'eight', 'nine', 'ten'].join('\n') + '\n');

  const whole = util(home, ['fs', 'merge', path.join(dir, 'a.md')]);
  assert.strictEqual(whole.code, 0, whole.stderr);
  assert.match(whole.stdout, /^ 1\tone$/m, 'padded to the widest number in the block');
  assert.match(whole.stdout, /^ 2\n 5\tfive$/m, 'a run of blank lines keeps one, and the numbers jump');
  assert.match(whole.stdout, /^10\tten$/m);

  const sliced = util(home, ['fs', 'merge', `${path.join(dir, 'a.md')}:7-8`]);
  assert.match(sliced.stdout, /^7\tseven\n8\teight$/m, 'a range counts from where it starts');
});

test('fs merge keeps a fence inside a file from closing the block', () => {
  const home = shipped('fs-merge-fence');
  const dir = scratch('fs-merge-fence-target');
  write(dir, 'doc.md', ['# Doc', '', '```js', 'let x = 1;', '```', ''].join('\n'));

  const run = util(home, ['fs', 'merge', path.join(dir, 'doc.md')]);
  assert.strictEqual(run.code, 0, run.stderr);
  assert.match(run.stdout, /^``` .*doc\.md$/m);
  assert.match(run.stdout, /^3\t```js$/m, 'the inner fence sits behind its number');
  assert.match(run.stdout.trimEnd(), /\n5\t```\n```$/, 'and the block closes after it');
});

test('fs tree prints the line count of every text file, and none into a document', () => {
  const home = shipped('fs-tree-lines');
  const dir = scratch('fs-tree-lines-target');
  write(dir, 'three.md', 'a\nb\nc\n');
  write(dir, 'one.txt', 'no newline at the end');
  write(dir, 'image.bin', Buffer.from([0x89, 0x50, 0x00, 0x0a]));

  const result = util(home, ['fs', 'tree', dir]);
  assert.strictEqual(result.code, 0, result.stderr);
  assert.match(result.stdout, /^\.\/: image\.bin, one\.txt 1, three\.md 3$/m,
    'a binary file gets no count, and a last line without a newline still counts');

  const drawn = util(home, ['fs', 'tree', dir, '--draw']);
  assert.match(drawn.stdout, /three\.md\s+3 lines$/m);
  assert.match(drawn.stdout, /one\.txt\s+1 line$/m);
  assert.match(drawn.stdout, /image\.bin$/m);

  const readme = write(scratch('fs-tree-lines-doc'), 'README.md', '<!-- tree -->\n<!-- /tree -->\n');
  util(home, ['fs', 'tree', dir, '--into', readme]);
  assert.doesNotMatch(fs.readFileSync(readme, 'utf8'), /lines?$/m, 'a document would change on every edit');
});

test('fs open prints the document itself before the files it names', () => {
  const home = shipped('fs-open');
  const dir = scratch('fs-open-target');
  write(dir, 'a.js', 'one\ntwo\nthree\nfour\n');
  write(dir, 'b.md', '# heading\n');
  write(dir, 'note.md', [
    '# Notes',
    '',
    '```open',
    'a.js',
    'b.md:1-1     # a note beside the path',
    'gone.md',
    '```',
    '',
  ].join('\n'));

  const result = util(home, ['fs', 'open', path.join(dir, 'note.md')], { cwd: dir });
  assert.strictEqual(result.code, 0, result.stderr);
  assert.match(result.stdout, /^open: note\.md and 2 files, \d+ lines$/m);
  assert.match(result.stdout, /^missing: gone\.md$/m, 'a dead path is named, never fatal');
  assert.match(result.stdout, /^``` note\.md\n1\t# Notes$/m, 'the document leads, whole, never as a name');
  assert.match(result.stdout, /^``` a\.js$/m, 'a bare name resolves beside the document');
  assert.match(result.stdout, /three/);
  // The note travels with the document now, so the proof it was never read as
  // part of the path is the label: `b.md:1-1` and nothing after it.
  assert.match(result.stdout, /^``` b\.md:1-1$/m, 'a `#` note is stripped off the path');

  assert.ok(
    result.stdout.indexOf('```` note.md') < result.stdout.indexOf('``` a.js'),
    'the document comes before what it names, whatever the paths sort to',
  );

  const filesOnly = util(home, ['fs', 'open', '--files-only', path.join(dir, 'note.md')], { cwd: dir });
  assert.strictEqual(filesOnly.code, 0, filesOnly.stderr);
  assert.match(filesOnly.stdout, /^open: 2 files, \d+ lines$/m);
  assert.doesNotMatch(filesOnly.stdout, /# Notes/, 'a caller holding the document can skip it');
});

test('fs open still prints a document that carries no block', () => {
  const home = shipped('fs-open-empty');
  const dir = scratch('fs-open-empty-target');
  write(dir, 'plain.md', '# Notes\n\nNothing to load.\n');

  const result = util(home, ['fs', 'open', path.join(dir, 'plain.md')], { cwd: dir });
  assert.strictEqual(result.code, 0, result.stderr);
  assert.match(result.stdout, /^open: plain\.md, no open block, \d+ lines$/m);
  assert.match(result.stdout, /Nothing to load\./, 'no block is never a reason to print nothing');

  const filesOnly = util(home, ['fs', 'open', '--files-only', path.join(dir, 'plain.md')], { cwd: dir });
  assert.match(filesOnly.stdout, /^open: no block in plain\.md$/m, 'an absent block is an answer');
});

test('git uncommitted carries an edit, an untracked file and a deletion to the other machine', () => {
  const home = shipped('git-uncommitted');
  const { desktop, laptop } = twoMachines('git-uncommitted-repos');

  fs.writeFileSync(path.join(desktop, 'a.txt'), 'one\nTWO\nthree\n');
  fs.writeFileSync(path.join(desktop, 'new.txt'), 'brand new\n');
  fs.rmSync(path.join(desktop, 'keep.md'));
  const before = status(desktop);

  const sent = util(home, ['git', 'uncommitted', 'send'], { cwd: desktop });
  assert.strictEqual(sent.code, 0, sent.stderr);
  assert.match(sent.stdout, /stored as refs\/unfinished\/desktop\/main/);
  assert.match(sent.stdout, /^pushed to origin$/m);
  assert.strictEqual(status(desktop), before, 'sending changes nothing about the folder it read');

  const listed = util(home, ['git', 'uncommitted', 'ls'], { cwd: laptop });
  assert.strictEqual(listed.code, 0, listed.stderr);
  assert.match(listed.stdout, /^desktop +main \* +\d+m ago +3 files$/m);

  const got = util(home, ['git', 'uncommitted', 'get'], { cwd: laptop });
  assert.strictEqual(got.code, 0, got.stderr);
  assert.match(got.stdout, /3 files replayed from desktop onto main/);

  assert.strictEqual(fs.readFileSync(path.join(laptop, 'a.txt'), 'utf8'), 'one\nTWO\nthree\n');
  assert.strictEqual(fs.readFileSync(path.join(laptop, 'new.txt'), 'utf8'), 'brand new\n');
  assert.ok(!fs.existsSync(path.join(laptop, 'keep.md')), 'a deletion travels too');
  // Everything comes back the way it was left, in the working tree and not
  // staged. `??` on new.txt is what says nothing was added on arrival.
  assert.match(status(laptop), /^\?\? new\.txt$/m);
  assert.match(status(laptop), /^ M a\.txt$/m);
});

test('git uncommitted carries a gitignored file only when .uncommitted-include names it', () => {
  const home = shipped('git-uncommitted-include');
  const { desktop, laptop } = twoMachines('git-uncommitted-include-repos');

  fs.writeFileSync(path.join(desktop, '.gitignore'), '.env.local\nnever.local\n');
  fs.writeFileSync(path.join(desktop, '.env.local'), 'secret\n');
  fs.writeFileSync(path.join(desktop, 'never.local'), 'stays home\n');
  fs.writeFileSync(path.join(desktop, '.uncommitted-include'), '# one path per line\n.env.local\n');

  const sent = util(home, ['git', 'uncommitted', 'send'], { cwd: desktop });
  assert.strictEqual(sent.code, 0, sent.stderr);

  const got = util(home, ['git', 'uncommitted', 'get'], { cwd: laptop });
  assert.strictEqual(got.code, 0, got.stderr);
  assert.strictEqual(fs.readFileSync(path.join(laptop, '.env.local'), 'utf8'), 'secret\n');
  assert.ok(!fs.existsSync(path.join(laptop, 'never.local')), 'an unnamed ignored file stays home');
});

test('git uncommitted refuses to send from a machine with no name, and drops a copy on request', () => {
  const home = shipped('git-uncommitted-refusals');
  const { desktop, laptop } = twoMachines('git-uncommitted-refusals-repos');
  fs.writeFileSync(path.join(desktop, 'a.txt'), 'changed\n');

  git(['config', '--unset', 'util.machine'], desktop);
  const unnamed = util(home, ['git', 'uncommitted', 'send'], { cwd: desktop });
  assert.notStrictEqual(unnamed.code, 0, 'two machines sharing a name overwrite each other silently');
  assert.match(unnamed.stderr, /git config --global util\.machine desktop/);

  // A machine Flow installed on carries Flow's name, and that name is enough.
  git(['config', 'flow.machine', 'desktop'], desktop);
  assert.strictEqual(util(home, ['git', 'uncommitted', 'send'], { cwd: desktop }).code, 0);
  git(['config', '--unset', 'flow.machine'], desktop);
  git(['config', 'util.machine', 'desktop'], desktop);

  // No `ls` first: `drop` fetches the labels itself, as `get` does.
  const dropped = util(home, ['git', 'uncommitted', 'drop', 'desktop'], { cwd: laptop });
  assert.strictEqual(dropped.code, 0, dropped.stderr);
  assert.match(dropped.stdout, /dropped refs\/unfinished\/desktop\/main/);
  assert.match(util(home, ['git', 'uncommitted', 'ls'], { cwd: laptop }).stdout, /no stored copies/);
});

test('git uncommitted with no action prints help rather than guessing at one', () => {
  const home = shipped('git-uncommitted-help');
  const { desktop } = twoMachines('git-uncommitted-help-repos');

  // `get` overwrites the folder, so a mistyped action must never fall through
  // to it. Bare exits non-zero; asking for help is a request and exits 0.
  const bare = util(home, ['git', 'uncommitted'], { cwd: desktop });
  assert.notStrictEqual(bare.code, 0);
  assert.match(bare.stdout, /util git uncommitted send/);

  const asked = util(home, ['git', 'uncommitted', '--help'], { cwd: desktop });
  assert.strictEqual(asked.code, 0, asked.stderr);
  assert.doesNotMatch(asked.stdout, /Flow/, 'the provenance note stays out of the help');
});

test('fs link builds a link, repoints its own, and refuses a real file', () => {
  const home = shipped('fs-link');
  const dir = scratch('fs-link-target');
  const source = write(dir, 'real.js', 'module.exports = 1;\n');
  const other = write(dir, 'other.js', 'module.exports = 2;\n');
  const dest = path.join(dir, 'linked.js');

  const first = util(home, ['fs', 'link', source, dest]);
  assert.strictEqual(first.code, 0, first.stderr);
  assert.strictEqual(fs.readlinkSync(dest), source);

  const again = util(home, ['fs', 'link', other, dest]);
  assert.strictEqual(again.code, 0, again.stderr);
  assert.strictEqual(fs.readlinkSync(dest), other, 'a link of its own is repointed, not refused');

  const onto = util(home, ['fs', 'link', source, other]);
  assert.notStrictEqual(onto.code, 0, 'a real file is somebody else\'s');
  assert.match(onto.stderr, /is a real file, not a link/);
  assert.strictEqual(fs.readFileSync(other, 'utf8'), 'module.exports = 2;\n', 'and it survives');
});

test('fs link puts one link per source inside a directory', () => {
  const home = shipped('fs-link-dir');
  const dir = scratch('fs-link-dir-target');
  const a = write(dir, 'a.js', 'a\n');
  const b = write(dir, 'b.js', 'b\n');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);

  const result = util(home, ['fs', 'link', a, b, bin]);
  assert.strictEqual(result.code, 0, result.stderr);
  assert.strictEqual(fs.readlinkSync(path.join(bin, 'a.js')), a);
  assert.strictEqual(fs.readlinkSync(path.join(bin, 'b.js')), b);
});

test('fs link refuses two sources when the target is not a directory', () => {
  const home = shipped('fs-link-many');
  const dir = scratch('fs-link-many-target');
  const a = write(dir, 'a.js', 'a\n');
  const b = write(dir, 'b.js', 'b\n');

  const result = util(home, ['fs', 'link', a, b, path.join(dir, 'nope.js')]);
  assert.notStrictEqual(result.code, 0);
  assert.match(result.stderr, /is not a directory/);
  assert.ok(!fs.existsSync(path.join(dir, 'nope.js')), 'nothing was written before the refusal');
});

test('repos clone and github bookmark refuse an empty argument list', () => {
  const home = shipped('github-args');

  const clone = util(home, ['repos', 'clone']);
  assert.notStrictEqual(clone.code, 0);
  assert.match(clone.stderr, /name at least one repo/);

  const bookmark = util(home, ['gh', 'bookmark']);
  assert.notStrictEqual(bookmark.code, 0);
  assert.match(bookmark.stderr, /name at least one repo/);
});

/**
 * A `gh` that answers from files, so bookmark runs without the network.
 *
 * The real `gh api --jq` applies the filter itself. This one hands the filter
 * to `jq`, which is why these tests skip on a machine without it.
 */
function fakeGitHub(name, repos) {
  const dir = scratch(name);
  const bin = path.join(dir, 'bin');
  write(bin, 'gh', '#!/usr/bin/env bash\nexec jq -r "$4" "$(dirname "$0")/../repos/${2#repos/}.json"\n');
  fs.chmodSync(path.join(bin, 'gh'), 0o755);
  for (const repo of repos) write(dir, `repos/${repo.full_name}.json`, JSON.stringify(repo));
  return { dir, env: { PATH: `${bin}:${process.env.PATH}` } };
}

const hasJq = spawnSync('jq', ['--version']).status === 0;

const MEM0 = {
  full_name: 'mem0ai/mem0',
  html_url: 'https://github.com/mem0ai/mem0',
  stargazers_count: 64712,
  language: 'Python',
  pushed_at: '2026-09-03T10:00:00Z',
  archived: false,
  description: 'The Memory Layer: "drop-in"   memory\nfor agents',
};

test('github bookmark adds a line named owner/repo to a file, once', { skip: !hasJq && 'needs jq' }, () => {
  const home = shipped('bookmark-line');
  const { dir, env } = fakeGitHub('bookmark-line-gh', [MEM0]);
  const list = path.join(dir, 'list.md');

  const first = util(home, ['gh', 'bookmark', 'mem0ai/mem0', '--to', list], { env });
  assert.strictEqual(first.code, 0, first.stderr);
  const second = util(home, ['gh', 'bookmark', 'git@github.com:mem0ai/mem0.git', '--to', list], { env });
  assert.strictEqual(second.code, 0, second.stderr);
  assert.match(second.stderr, /already in/);

  assert.strictEqual(fs.readFileSync(list, 'utf8'),
    '- [mem0ai/mem0](https://github.com/mem0ai/mem0) (`64.7k★` · `Python` · pushed 2026-09-03): ' +
    'The Memory Layer: "drop-in" memory for agents\n');
});

test('fs tree --into replaces only what sits between the two tree lines', () => {
  const home = shipped('fs-tree-into');
  const dir = scratch('fs-tree-into-target');
  write(dir, 'software/a.md', 'x\n');
  write(dir, 'agent-tools/b.md', 'y\n');
  const readme = write(scratch('fs-tree-into-doc'), 'README.md',
    '# Toolbox\n\nHow to add a tool.\n\n<!-- tree -->\nold tree\n<!-- /tree -->\n\nThe end.\n');

  const result = util(home, ['fs', 'tree', dir, '--into', readme]);
  assert.strictEqual(result.code, 0, result.stderr);

  const text = fs.readFileSync(readme, 'utf8');
  assert.ok(text.startsWith('# Toolbox\n\nHow to add a tool.\n\n<!-- tree -->\n```\n'), text);
  assert.ok(text.endsWith('\n```\n<!-- /tree -->\n\nThe end.\n'), text);
  assert.match(text, /agent-tools\/\n.*b\.md\n/);
  assert.doesNotMatch(text, /old tree/);
  assert.doesNotMatch(text, /directories/, 'no count inside a document');

  // Run twice, the document comes out the same.
  util(home, ['fs', 'tree', dir, '--into', readme]);
  assert.strictEqual(fs.readFileSync(readme, 'utf8'), text);
});

test('fs tree --into refuses a file missing either tree line, and leaves it alone', () => {
  const home = shipped('fs-tree-into-refuse');
  const dir = scratch('fs-tree-into-refuse-target');
  const readme = write(dir, 'README.md', '# Toolbox\n\n<!-- tree -->\n');

  const result = util(home, ['fs', 'tree', dir, '--into', readme]);
  assert.notStrictEqual(result.code, 0);
  assert.match(result.stderr, /needs a line "<!-- tree -->" and a later line "<!-- \/tree -->"/);
  assert.strictEqual(fs.readFileSync(readme, 'utf8'), '# Toolbox\n\n<!-- tree -->\n');
});

test('git save also saves the records on the flow branch, from the code or a code worktree', () => {
  const home = shipped('git-save-records');
  const dir = scratch('git-save-records-repo');
  const remote = path.join(dir, 'remote.git');
  git(['init', '--bare', '-q', '-b', 'main', remote], dir);
  const repo = path.join(dir, 'app');
  git(['clone', '-q', remote, repo], dir);
  settle(repo, 'desktop');
  write(repo, '.gitignore', '.flow/\n');
  git(['worktree', 'add', '-q', '--orphan', '-b', 'flow', '.flow'], repo);
  write(path.join(repo, '.flow'), 'inbox.md', 'an idea\n');
  write(repo, 'app.js', 'one\n');

  const saved = util(home, ['git', 'save', 'add the app'], { cwd: repo });
  assert.strictEqual(saved.code, 0, saved.stderr);
  assert.strictEqual(git(['log', '-1', '--format=%s', 'main'], remote), 'add the app');
  assert.strictEqual(git(['log', '-1', '--format=%s', 'flow'], remote), 'inbox.md (new) +1', 'records get a generated message');
  assert.strictEqual(git(['ls-tree', '--name-only', 'main'], repo), '.gitignore\napp.js', 'no record enters the code');

  const tree = path.join(dir, 'feature');
  git(['worktree', 'add', '-q', '-b', 'feature', tree], repo);
  write(tree, 'feature.js', 'two\n');
  write(path.join(repo, '.flow'), 'inbox.md', 'an idea\nanother\n');
  const fromTree = util(home, ['git', 'save', '-n', 'the feature'], { cwd: tree });
  assert.strictEqual(fromTree.code, 0, fromTree.stderr);
  assert.strictEqual(git(['log', '-1', '--format=%s', 'flow'], repo), 'inbox.md +1', "a code worktree saves the main checkout's records");
  assert.strictEqual(git(['log', '-1', '--format=%s', 'flow'], remote), 'inbox.md (new) +1', '-n pushes neither');

  const inRecords = util(home, ['git', 'save', '-n'], { cwd: path.join(repo, '.flow') });
  assert.strictEqual(inRecords.code, 0, inRecords.stderr);
  assert.doesNotMatch(inRecords.stdout, /records in/, 'saving inside .flow/ saves it once');
});

test('git save with no message names what changed and counts the lines', () => {
  const home = shipped('git-save-message');
  const repo = scratch('git-save-message-repo');
  git(['init', '-q', '-b', 'main'], repo);
  settle(repo, 'desktop');
  const save = () => {
    const saved = util(home, ['git', 'save', '-n'], { cwd: repo });
    assert.strictEqual(saved.code, 0, saved.stderr);
    return git(['log', '-1', '--format=%s'], repo);
  };

  write(repo, 'backlog.md', 'one\ntwo\nthree\n');
  assert.strictEqual(save(), 'backlog.md (new) +3');

  write(repo, 'backlog.md', 'one\nTWO\nthree\nfour\n');
  write(repo, 'README.md', '# readme\n');
  assert.strictEqual(save(), 'README.md, backlog.md +3 -1', 'not every file is new, so no (new)');

  git(['mv', 'README.md', 'docs.md'], repo);
  assert.strictEqual(save(), 'README.md → docs.md');

  for (const name of ['a', 'b', 'c', 'd']) write(repo, `skills/dev/fold/${name}.md`, 'x\n');
  assert.strictEqual(save(), 'skills/dev/fold: 4 files (new) +4', 'the deepest folder holding all 4');

  for (const name of ['a', 'b', 'c']) write(repo, `docs/dev/${name}.md`, 'y\n');
  write(repo, 'backlog.md', 'one\n');
  write(repo, 'docs.md', '# docs\n');
  assert.strictEqual(save(), 'docs/dev, backlog.md, docs.md: 5 files +4 -4', 'largest group first');

  fs.rmSync(path.join(repo, 'skills'), { recursive: true });
  assert.strictEqual(save(), 'skills/dev/fold: 4 files (deleted) -4');

  const long = 'a-folder-name-long-enough-to-matter';
  for (const name of ['one', 'two', 'three']) write(repo, `${long}/${name}/deeper/still/${name}.md`, 'z\n');
  write(repo, 'notes.md', 'z\n');
  assert.strictEqual(save(), `${long}, notes.md: 4 files (new) +4`, 'past 72 characters, top-level names');
});

/**
 * A main checkout on `main` with a remote, and a worktree `wt` on branch `feat`
 * beside it, for `git save -w`.
 */
function withWorktree(name) {
  const dir = scratch(name);
  const remote = path.join(dir, 'remote.git');
  git(['init', '--bare', '-q', '-b', 'main', remote], dir);
  const main = path.join(dir, 'main');
  git(['clone', '-q', remote, main], dir);
  settle(main, 'desktop');
  for (const file of ['a.txt', 'b.txt', 'c.txt']) fs.writeFileSync(path.join(main, file), `${file}\n`);
  git(['add', '-A'], main);
  git(['commit', '-qm', 'first'], main);
  git(['push', '-q', '-u', 'origin', 'main'], main);
  const wt = path.join(dir, 'wt');
  git(['worktree', 'add', '-q', '-b', 'feat', wt], main);
  return { home: shipped(`${name}-home`), remote, main, wt };
}

const head = (clone, ref = 'HEAD') => git(['rev-parse', ref], clone);

test('git save in the main checkout never touches a worktree, and -w alone lists them', () => {
  const { home, main, wt } = withWorktree('git-save-w-list');
  write(wt, 'new.txt', 'work\n');

  const saved = util(home, ['git', 'save', '-n'], { cwd: main });
  assert.strictEqual(saved.code, 0, saved.stderr);
  assert.strictEqual(status(wt), '?? new.txt\n', 'the worktree is as it was');

  const listed = util(home, ['git', 'save', '-w'], { cwd: main });
  assert.strictEqual(listed.code, 0, listed.stderr);
  assert.match(listed.stdout, /^ {2}wt {3}1 changed files, 0 commits not in main$/m);
  assert.match(listed.stdout, /^merges into: main \(checked out in /m);
  assert.strictEqual(status(wt), '?? new.txt\n', 'listing changes nothing');
});

test('git save -w commits the worktree under its branch name, moves main and pushes it', () => {
  const { home, remote, main, wt } = withWorktree('git-save-w-merge');
  write(wt, 'new.txt', 'work\n');
  write(main, 'c.txt', 'edited in the main checkout\n');

  const merged = util(home, ['git', 'save', '-w', 'wt'], { cwd: main });
  assert.strictEqual(merged.code, 0, merged.stderr);
  assert.match(merged.stdout, /1 uncommitted file\(s\), left as they are/);
  assert.strictEqual(git(['log', '-1', '--format=%s'], main), 'feat');
  assert.ok(fs.existsSync(path.join(main, 'new.txt')));
  assert.strictEqual(status(main), ' M c.txt\n', 'an edit to another file stays uncommitted');
  assert.strictEqual(head(remote, 'main'), head(main), 'main was pushed');
  assert.ok(fs.existsSync(wt), 'the folder stays');
  assert.notStrictEqual(git(['branch', '-r', '--list', 'origin/feat'], main), 'origin/feat', 'the worktree branch is not pushed');
});

test('git save -w inside the worktree merges that worktree, and a plain save there only commits', () => {
  const { home, main, wt } = withWorktree('git-save-w-inside');
  write(wt, 'one.txt', '1\n');
  assert.strictEqual(util(home, ['git', 'save', '-n', 'plain'], { cwd: wt }).code, 0);
  assert.strictEqual(git(['log', '-1', '--format=%s'], wt), 'plain');
  assert.notStrictEqual(head(main), head(wt), 'main did not move');

  write(wt, 'two.txt', '2\n');
  const merged = util(home, ['git', 'save', '-w', '-n'], { cwd: wt });
  assert.strictEqual(merged.code, 0, merged.stderr);
  assert.strictEqual(head(main), head(wt));
});

test('git save -w stops, changing nothing, on an edit to a file the merge changes', () => {
  const { home, main, wt } = withWorktree('git-save-w-overlap');
  write(wt, 'a.txt', 'a changed in the worktree\n');
  write(main, 'a.txt', 'a edited in the main checkout\n');
  const before = head(main);

  const stopped = util(home, ['git', 'save', '-w', 'wt', '-n'], { cwd: main });
  assert.notStrictEqual(stopped.code, 0);
  assert.match(stopped.stderr, /uncommitted edits to files this merge changes:\n {2}a\.txt/);
  assert.strictEqual(head(main), before);
  assert.strictEqual(status(wt), ' M a.txt\n', 'not even committed');
});

test('git save -w undoes a replay that conflicts and names the files', () => {
  const { home, main, wt } = withWorktree('git-save-w-conflict');
  write(wt, 'a.txt', 'from the worktree\n');
  git(['commit', '-qam', 'worktree change'], wt);
  write(main, 'a.txt', 'from main\n');
  git(['commit', '-qam', 'main change'], main);
  const branch = head(wt);

  const stopped = util(home, ['git', 'save', '-w', 'wt', '-n'], { cwd: main });
  assert.notStrictEqual(stopped.code, 0);
  assert.match(stopped.stderr, /feat conflicts with main in:\n {2}a\.txt/);
  assert.strictEqual(head(wt), branch, 'the replay was undone');
  assert.strictEqual(status(wt), '');
});

test('git save -w after main moved: stops untested without a check, runs the check when set', () => {
  const { home, main, wt } = withWorktree('git-save-w-check');
  write(wt, 'new.txt', 'work\n');
  write(main, 'b.txt', 'moved on\n');
  git(['commit', '-qam', 'main moved'], main);

  const untested = util(home, ['git', 'save', '-w', 'wt', '-n'], { cwd: main });
  assert.notStrictEqual(untested.code, 0);
  assert.match(untested.stderr, /had moved on, so feat was replayed on top of it and is untested/);
  assert.strictEqual(git(['log', '-1', '--format=%s', 'main'], main), 'main moved', 'main did not move');

  git(['config', 'util.saveCheck', 'test -f new.txt && exit 1'], main);
  const failed = util(home, ['git', 'save', '-w', 'wt', '-n'], { cwd: main });
  assert.notStrictEqual(failed.code, 0);
  assert.match(failed.stderr, /the check failed, so main was not moved/);
  assert.strictEqual(git(['log', '-1', '--format=%s', 'main'], main), 'main moved');

  git(['config', 'util.saveCheck', 'test -f new.txt'], main);
  const passed = util(home, ['git', 'save', '-w', 'wt', '-n'], { cwd: main });
  assert.strictEqual(passed.code, 0, passed.stderr);
  assert.match(passed.stdout, /check: test -f new\.txt/);
  assert.ok(fs.existsSync(path.join(main, 'new.txt')));
});

test('git save -w with --no-check goes ahead after a replay, and a worktree that is not named is refused', () => {
  const { home, main, wt } = withWorktree('git-save-w-nocheck');
  write(wt, 'new.txt', 'work\n');
  write(main, 'b.txt', 'moved on\n');
  git(['commit', '-qam', 'main moved'], main);

  const merged = util(home, ['git', 'save', '-w', 'wt', '--no-check', '-n'], { cwd: main });
  assert.strictEqual(merged.code, 0, merged.stderr);
  assert.ok(fs.existsSync(path.join(main, 'new.txt')));

  const unknown = util(home, ['git', 'save', '-w', 'nope', '-n'], { cwd: main });
  assert.notStrictEqual(unknown.code, 0);
  assert.match(unknown.stderr, /no worktree named "nope"/);
});

/**
 * A workspace like the real one: a parent repo ignoring 2 nested repos, one of the same owner
 * (a bare repo in the same folder) and one of another, plus a clone in tmp/ that is never listed.
 */
function nestedWorkspace(name) {
  const dir = scratch(name);
  const mine = path.join(dir, 'me');
  const others = path.join(dir, 'someone');
  fs.mkdirSync(mine); fs.mkdirSync(others);
  const bare = (owner, repo) => {
    const remote = path.join(owner, `${repo}.git`);
    git(['init', '--bare', '-q', '-b', 'main', remote], dir);
    const seed = path.join(dir, 'seed', repo);
    git(['clone', '-q', remote, seed], dir);
    settle(seed, 'desktop');
    write(seed, 'README.md', `${repo}\n`);
    git(['add', '-A'], seed); git(['commit', '-q', '-m', 'first'], seed); git(['push', '-q', 'origin', 'HEAD'], seed);
    return remote;
  };
  const top = bare(mine, 'workspace');
  const app = bare(mine, 'app');
  const lib = bare(others, 'lib');
  const ws = path.join(dir, 'ws');
  git(['clone', '-q', top, ws], dir);
  settle(ws, 'desktop');
  write(ws, '.gitignore', '/app/\n/vendor/\n/tmp/\n');
  git(['clone', '-q', app, path.join(ws, 'app')], dir);
  settle(path.join(ws, 'app'), 'desktop');
  git(['clone', '-q', lib, path.join(ws, 'vendor', 'lib')], dir);
  git(['clone', '-q', lib, path.join(ws, 'tmp', 'scratch')], dir);
  return { dir, ws, top, app, lib };
}

test('git repos add records nested repos, git repos marks the rest, git repos restore brings them back', () => {
  const home = shipped('git-repos-clone');
  const { dir, ws, top, app, lib } = nestedWorkspace('git-repos-clone-ws');
  const reposFile = (folder) => fs.readFileSync(path.join(folder, '.repos'), 'utf8').split('\n').slice(1).join('\n');

  const before = util(home, ['git', 'repos'], { cwd: ws });
  assert.match(before.stdout, /^app\s+mine\s+clean\s+\S+\s+\(not in \.repos\)$/m, 'on disk, unlisted');
  assert.doesNotMatch(before.stdout, /^tmp\//m, 'tmp/ skipped');
  const saved = util(home, ['git', 'save', '-n', 'nothing listed'], { cwd: ws });
  assert.strictEqual(saved.code, 0, saved.stderr);
  assert.ok(!fs.existsSync(path.join(ws, '.repos')), 'a save never writes .repos');

  const added = util(home, ['git', 'repos', 'add', 'app', 'vendor/lib/'], { cwd: ws });
  assert.strictEqual(added.code, 0, added.stderr);
  assert.strictEqual(reposFile(ws), `app ${app}\nvendor/lib ${lib}\n`);
  const fromBelow = util(home, ['git', 'repos', 'add', 'lib'], { cwd: path.join(ws, 'vendor') });
  assert.strictEqual(fromBelow.code, 0, fromBelow.stderr);
  assert.strictEqual(reposFile(ws), `app ${app}\nvendor/lib ${lib}\n`, 'a path is taken from where you stand, recorded once');
  const link = path.join(dir, 'ws-link');
  fs.symlinkSync(ws, link);
  const throughLink = util(home, ['git', 'repos', 'add', 'app'], { cwd: link, env: { PWD: link } });
  assert.strictEqual(throughLink.code, 0, throughLink.stderr);
  assert.strictEqual(reposFile(ws), `app ${app}\nvendor/lib ${lib}\n`, 'a path reached through a symlink is still recorded relative');
  const notRepo = util(home, ['git', 'repos', 'add', 'vendor'], { cwd: ws });
  assert.notStrictEqual(notRepo.code, 0);
  assert.match(notRepo.stderr, /not a git repo/);

  const listed = util(home, ['git', 'repos'], { cwd: ws });
  assert.match(listed.stdout, /^app\s+mine\s+clean/m);
  assert.match(listed.stdout, /^vendor\/lib\s+others\s+clean/m);
  assert.doesNotMatch(listed.stdout, /not in \.repos/);
  assert.strictEqual(util(home, ['git', 'save', 'list the repos'], { cwd: ws }).code, 0);
  assert.match(git(['ls-tree', '--name-only', 'main'], top), /\.repos/, 'committed like any file');

  const fresh = path.join(dir, 'fresh');
  git(['clone', '-q', top, fresh], dir);
  assert.match(util(home, ['git', 'repos'], { cwd: fresh }).stdout, /^app\s+mine\s+missing/m, 'listed, not on disk');
  const cloned = util(home, ['git', 'repos', 'restore'], { cwd: fresh });
  assert.strictEqual(cloned.code, 0, cloned.stderr);
  assert.ok(fs.existsSync(path.join(fresh, 'app', 'README.md')));
  assert.ok(fs.existsSync(path.join(fresh, 'vendor', 'lib', 'README.md')));
  const again = util(home, ['repos', 'restore'], { cwd: fresh });
  assert.strictEqual(again.code, 0, again.stderr);
  assert.doesNotMatch(again.stdout, /cloning/, 'a repo already there is left alone');

  const dropped = util(home, ['git', 'repos', 'drop', 'vendor/lib'], { cwd: ws });
  assert.strictEqual(dropped.code, 0, dropped.stderr);
  assert.strictEqual(reposFile(ws), `app ${app}\n`);
  util(home, ['git', 'repos', 'drop', 'app'], { cwd: ws });
  assert.ok(!fs.existsSync(path.join(ws, '.repos')), 'the last one dropped takes the file');
});

test('repos clone records each clone in the .repos of the repo holding it, and one already there', () => {
  const home = shipped('github-clone-repos');
  const { dir, ws } = nestedWorkspace('github-clone-repos-ws');
  // github.com answered by the bare repos on disk.
  const env = {
    GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${dir}/.insteadOf`, GIT_CONFIG_VALUE_0: 'https://github.com/',
    GIT_CEILING_DIRECTORIES: CEILING,
  };

  const cloned = util(home, ['repos', 'clone', 'me/app', 'https://github.com/someone/lib', '--into', 'repos'], { cwd: ws, env });
  assert.strictEqual(cloned.code, 0, cloned.stderr);
  assert.strictEqual(fs.readFileSync(path.join(ws, '.repos'), 'utf8').split('\n').slice(1).join('\n'),
    'repos/app https://github.com/me/app\nrepos/lib https://github.com/someone/lib\n');
  assert.match(cloned.stderr, /doesn't ignore repos\/app/, 'an unignored clone is pointed out');
  fs.writeFileSync(path.join(ws, '.repos'), '');
  const have = util(home, ['repos', 'clone', 'git@github.com:me/app.git', '--into', 'repos'], { cwd: ws, env });
  assert.strictEqual(have.code, 0, have.stderr);
  assert.match(have.stdout, /^have: app$/m, 'one on disk is not cloned again');
  assert.match(fs.readFileSync(path.join(ws, '.repos'), 'utf8'), /^repos\/app https:\/\/github.com\/me\/app$/m, 'but is recorded');

  const outside = scratch('github-clone-outside');
  const loose = util(home, ['git', 'repos', 'clone', 'me/app'], { cwd: outside, env });
  assert.strictEqual(loose.code, 0, loose.stderr);
  assert.ok(fs.existsSync(path.join(outside, 'app', 'README.md')));
  assert.doesNotMatch(loose.stdout, /\.repos/, 'in no repo, nothing is recorded');
});

test('git save -a saves my nested repos first, never another owner\'s', () => {
  const home = shipped('git-save-all');
  const { ws, top, app } = nestedWorkspace('git-save-all-ws');
  write(path.join(ws, 'app'), 'app.js', 'one\n');
  write(path.join(ws, 'vendor', 'lib'), 'local.js', 'mine, in their clone\n');
  write(ws, 'notes.md', 'hi\n');

  const plain = util(home, ['git', 'save', '-n', 'only here'], { cwd: ws });
  assert.strictEqual(plain.code, 0, plain.stderr);
  assert.strictEqual(git(['status', '--porcelain'], path.join(ws, 'app')), '?? app.js', 'a plain save stays in one repo');

  const all = util(home, ['git', 'save', '-a', 'everything'], { cwd: ws });
  assert.strictEqual(all.code, 0, all.stderr);
  assert.strictEqual(git(['log', '-1', '--format=%s', 'main'], app), 'everything', 'the nested repo of mine is saved and pushed');
  assert.strictEqual(git(['log', '-1', '--format=%s', 'main'], top), 'only here', 'then this one: nothing new, pushed');
  assert.strictEqual(git(['status', '--porcelain'], path.join(ws, 'vendor', 'lib')), '?? local.js', "another owner's clone is never committed in");
});

test('git save names the line it stopped at, rather than exiting without a word', () => {
  const home = shipped('git-save-stopped');
  const dir = scratch('git-save-stopped-repo');
  git(['init', '-q', '-b', 'main'], dir);
  write(dir, 'a.md', 'a\n');
  const saved = util(home, ['git', 'save', 'no origin to push to'], { cwd: dir });
  assert.notStrictEqual(saved.code, 0);
  assert.match(saved.stderr, /^util git save: stopped at line \d+ \(in run, called from line \d+\): .* \(status \d+\)$/m);
});

test('git save -a gets past a nested repo with more changes than a pipe holds', () => {
  // `git status | head -1` under pipefail: git dies of SIGPIPE once head has its
  // line, and the save stopped there, silently, with every later repo unsaved.
  const home = shipped('git-save-all-many');
  const { ws, top, app } = nestedWorkspace('git-save-all-many-ws');
  for (let i = 0; i < 1500; i++) write(path.join(ws, 'app'), `${String(i).padStart(4, '0')}-${'x'.repeat(60)}.md`, 'x\n');
  write(ws, 'notes.md', 'hi\n');

  const all = util(home, ['git', 'save', '-a', 'everything'], { cwd: ws });
  assert.strictEqual(all.code, 0, all.stderr);
  assert.strictEqual(git(['log', '-1', '--format=%s', 'main'], app), 'everything', 'the nested repo is saved');
  assert.strictEqual(git(['log', '-1', '--format=%s', 'main'], top), 'everything', 'and the save goes on to this one');
});

