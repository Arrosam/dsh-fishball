"""Prepare a test-only parent profile and disposable Fishball source copies."""
from pathlib import Path
import json
import os
import shutil
import subprocess

from model import provider_patch, seed_credentials
from runtime import json_write

GIT = '/usr/bin/git'
PLUGIN_PATHS = {
    # Brings dsh-connector-watchdog (and the adapter), so onboarding's Watchdog step is testable.
    'connector': 'dsh-connector/packages/dsh-connector',
    'instance': 'dsh-fishball-instance/packages/dsh-instance',
}
FISHBALL = 'dsh-fishball'
AMENITIES = 'amenities'
BASE_BUNDLES = ('@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app')
PLUGIN_NAMES = {'connector': 'dsh-agent-connector', 'instance': 'dsh-instance'}
# Plugins whose patch inserts rows for their bundled member packages (the connector: its adapter and
# watchdog, docs/design/packaging-bundle). DSH resolves every row's module from the profile root, and
# a packed install brings the members along, but a bare link: does not, so the members are linked
# beside it (never declared, so they are not extra bundles).
UMBRELLAS = ('connector',)
BUNDLED_FIELD = 'bundleDependencies'
# Slots installed before a plugin was added keep working until their next reinstall/relink/wipe.
# None today (the connector carries what dsh-connector-amenities was optional for); fb-env keeps the check.
OPTIONAL_PLUGINS = ()
# Plugins a slot provisioned from an older source may still declare (the deleted
# dsh-connector-amenities umbrella, whose rows the connector now inserts). Such a slot needs a
# reinstall or relink: both would insert the same rows and DSH would refuse to start.
RETIRED_PLUGINS = ('dsh-connector-amenities',)
# test-support is the root workspace's test-only package (node_modules/dsh-test-support links to it).
# Copying it makes that link resolve inside the copy, so the dependency check below accepts it as an
# ordinary workspace root; links outside these roots are still refused.
COPY_DIRS = (FISHBALL, AMENITIES, 'dsh-connector', 'dsh-fishball-instance', 'test-support')
PROFILE = 'dsh-home/profiles/web'
WORKSPACE_REGISTRY = 'dsh-home/storages/workspace.json'
WORKSPACE_ROW = 'workspace-controller'
# DSH asks macOS for the user's Documents folder (osascript ignores HOME), so without this
# override every lab parent registered its first-use Workspace in the real home.
DOCUMENTS = 'os-home/Documents'
DEFAULT_WORKSPACE = ('deepseek-harness', 'default-workspace')
# Lab files that must never name a path inside the real user's home.
# The hosted Fishball child's DSH home; its files are checked (detection only, it is not migrated).
CHILD_HOME = 'dsh-home/fishball/runtime/dsh-home'
CHILD_PROFILE = CHILD_HOME + '/profiles/fishball'
HOME_CHECKED = (
    WORKSPACE_REGISTRY, PROFILE + '/package.json', PROFILE + '/cordis.patch.yml',
    CHILD_HOME + '/' + WORKSPACE_REGISTRY.removeprefix('dsh-home/'),
    CHILD_PROFILE + '/package.json', CHILD_PROFILE + '/cordis.patch.yml',
)


def git(root, *args):
    return subprocess.check_output([GIT, '-C', str(root), *args], text=True, stderr=subprocess.DEVNULL,
                                   env={'PATH': '/usr/bin:/bin', 'GIT_CONFIG_NOSYSTEM': '1',
                                        'GIT_CONFIG_GLOBAL': '/dev/null', 'GIT_OPTIONAL_LOCKS': '0'})


def plan_source(source, staging, live=False):
    path = Path(source)
    if not path.is_absolute():
        raise ValueError('Source must be an absolute Git checkout root')
    path = path.resolve(strict=True)
    if (Path(git(path, 'rev-parse', '--show-toplevel').strip()) != path or
            git(path, 'rev-parse', '--path-format=absolute', '--git-common-dir').strip() != str(staging / '.git')):
        raise ValueError('Source must be a registered Fishball checkout root')
    if live and (path != staging or git(path, 'symbolic-ref', '--short', 'HEAD').strip() != 'staging'):
        raise ValueError('Integration must use the main staging checkout')
    roots = {key: path / subdir for key, subdir in PLUGIN_PATHS.items()}
    fishball = path / FISHBALL
    if not all((p / 'package.json').is_file() for p in [*roots.values(), fishball]):
        raise ValueError('Source must have the post-cutover monorepo layout')
    return {'layout': 'monorepo', 'source': str(path), 'head': git(path, 'rev-parse', 'HEAD').strip(),
            'fishball': str(fishball), **{key: str(p) for key, p in roots.items()},
            'amenities': {p.name: str(p) for p in sorted((path / AMENITIES).iterdir())
                          if (p / 'package.json').is_file()}}


def snapshot(plan, destination, staging):
    source = Path(plan['source'])
    destination.mkdir()
    names = git(source, 'ls-files', '-z', '--cached',
                'package.json', *COPY_DIRS).split('\0')
    for name in filter(None, dict.fromkeys(names)):
        path = source / name
        if not path.exists() and not path.is_symlink():
            continue  # tracked deletion in a working tree
        if not path.is_file() or path.resolve() != path:
            raise ValueError(f'Snapshot cannot include linked or special source: {name}')
        target = destination / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, target)
    # Copy the prepared monorepo dependency closure, not personal npm caches. Workspace
    # links stay relative, and may resolve only to workspace packages inside the copy.
    dependency_root = source / 'node_modules' if (source / 'node_modules').is_dir() else staging / 'node_modules'
    dependency_root = dependency_root.resolve(strict=True)
    if dependency_root.parent not in {source, staging}:
        raise ValueError('Dependency root escapes the source workspace')
    allowed = {'node_modules', *COPY_DIRS}
    for folder, dirs, files in os.walk(dependency_root, followlinks=False):
        for name in (*dirs, *files):
            link = Path(folder) / name
            if link.is_symlink():
                rel = os.readlink(link)
                target = (link.parent / rel).resolve()
                if Path(rel).is_absolute() or not target.is_relative_to(dependency_root.parent) or target.relative_to(dependency_root.parent).parts[0] not in allowed:
                    raise ValueError('Dependency link escapes the prepared workspace')
    shutil.copytree(dependency_root, destination / 'node_modules', symlinks=True,
                    ignore=lambda _, names: {n for n in names if n.startswith('.') and n not in {'.bin', '.pnpm'}})


def provision(root, env, source, live, approval, provider):
    if provider == 'agnes':
        seed_credentials(root, env / 'dsh-home')
    profile = env / PROFILE
    profile.mkdir(parents=True, exist_ok=True)
    paths = {key: source / subdir for key, subdir in PLUGIN_PATHS.items()}
    manifest = {'name': 'dsh-profile-web', 'private': True,
                'dependencies': {PLUGIN_NAMES[key]: 'link:' + str(path) for key, path in paths.items()},
                'dsh': {'profile': {'bundles': [*BASE_BUNDLES, *PLUGIN_NAMES.values()]}}}
    (profile / 'package.json').write_text(json.dumps(manifest, indent=2) + '\n')
    # DSH resolves link: dependencies from profile node_modules; no registry or install hooks.
    modules = profile / 'node_modules'
    modules.mkdir(exist_ok=True)
    links = {PLUGIN_NAMES[key]: path for key, path in paths.items()}
    for key in UMBRELLAS:
        links.update(bundled_members(source, paths[key]))
    for name, path in links.items():
        link = modules / name
        if link.is_symlink():
            link.unlink()
        link.parent.mkdir(exist_ok=True)
        link.symlink_to(path, target_is_directory=True)
    instance = {'enabled': True, **({'fishballLiveRepo': str(source)} if live else {})}
    merge_patch(root, env, [{'id': 'dsh-connector', 'config': {'approval': {'port': approval}}},
                            {'id': 'dsh-instance', 'config': instance}, workspace_row(env),
                            *provider_patch(provider)])


def bundled_members(source, umbrella):
    """The umbrella's bundled packages as the source workspace resolves them (name -> real folder)."""
    names = json.loads((umbrella / 'package.json').read_text()).get(BUNDLED_FIELD, [])
    members = {}
    for name in names:
        target = (source / 'node_modules' / name).resolve(strict=True)
        if not target.is_relative_to(source):
            raise ValueError('Bundled package escapes the source workspace: ' + name)
        members[name] = target
    return members


def merge_patch(root, env, patch):
    """Merge rows into the parent profile patch by id, keeping rows DSH wrote (connector tokens)."""
    patch_path = env / PROFILE / 'cordis.patch.yml'
    # Connector token entries are stored in the writable profile patch, not a CLI overlay.
    if patch_path.is_symlink():
        raise ValueError('Linked parent profile patch refused')
    previous = None
    if patch_path.exists():
        previous = patch_path.read_text()
        yaml = root / 'shared/sdk/node_modules/yaml'
        merge = """
const fs = require('node:fs');
const yaml = require(process.argv[1]);
const old = yaml.parse(fs.readFileSync(process.argv[2], 'utf8')) ?? [];
if (!Array.isArray(old)) process.exit(1);
for (const row of JSON.parse(fs.readFileSync(0, 'utf8'))) {
  const index = old.findIndex(item => item?.id === row.id);
  if (index < 0) old.push(row);
  else old[index] = { ...old[index], ...row, ...(row.config && {
    config: { ...old[index].config, ...row.config, ...(row.config.approval && {
      approval: { ...old[index].config?.approval, ...row.config.approval }
    }) }
  }) };
}
process.stdout.write(JSON.stringify(old));
"""
        patch = json.loads(subprocess.check_output(['/opt/homebrew/bin/node', '-e', merge, str(yaml), str(patch_path)],
                                                    text=True, input=json.dumps(patch), stderr=subprocess.DEVNULL, env={}))
    text = json.dumps(patch, indent=2) + '\n'
    # start merges on every launch: skip an unchanged file, and never leave the token rows half-written.
    if text != previous:
        temporary = patch_path.with_name('.' + patch_path.name + '.new')
        temporary.unlink(missing_ok=True)
        temporary.write_text(text)
        temporary.replace(patch_path)


def documents_directory(env):
    return env / DOCUMENTS


def default_workspace(env):
    return documents_directory(env).joinpath(*DEFAULT_WORKSPACE)


def workspace_row(env):
    return {'id': WORKSPACE_ROW, 'config': {'documentsDirectory': str(documents_directory(env))}}


def repoint_default_workspace(env):
    """Move a stopped slot's first-use Workspace registration into the slot. Returns whether it changed.

    Only the registry record changes: the old folder (possibly in the real home) is never touched.
    Old Sessions stay stored under their recorded cwd and listed in the record's sessionIds; DSH
    filters them out of the Workspace (with a startup warning) instead of re-attaching them.
    """
    registry = env / WORKSPACE_REGISTRY
    if not registry.is_file():
        return False
    data = json.loads(registry.read_text())
    workspaces = data['tables']['workspaces']
    record = workspaces.get((data.get('global') or {}).get('defaultWorkspaceId'))
    if record is None or Path(record['path']).is_relative_to(env):
        return False
    target = default_workspace(env)
    # DSH refuses to start when two Workspaces claim one path.
    if any(other['path'] == str(target) for other in workspaces.values()):
        raise ValueError('Another Workspace already uses the slot default workspace path')
    private_directories(env, target)
    record['path'] = str(target)
    json_write(registry, data)
    return True


def private_directories(env, target):
    """Create target under env one level at a time, refusing links that would lead out of the slot."""
    path = env
    for part in target.relative_to(env).parts:
        path = path / part
        if path.is_symlink():
            raise ValueError('Linked workspace directory refused: ' + str(path))
        path.mkdir(exist_ok=True)


def isolate_workspace(root, env):
    """Keep a stopped slot's default Workspace inside the slot (also migrates older slots)."""
    merge_patch(root, env, [workspace_row(env)])
    repoint_default_workspace(env)


def home_references(env, home):
    """The checked lab files that name a path inside `home`; status reports them."""
    marker = str(home).rstrip('/') + '/'
    return sorted(name for name in HOME_CHECKED
                  if (env / name).is_file() and marker in (env / name).read_text(errors='replace'))
