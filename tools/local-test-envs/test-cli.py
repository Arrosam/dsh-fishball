"""Read-only fb-env contract tests; no provisioned lab or DSH is required."""

import copy
import json
import os
import pwd
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from importlib.machinery import SourceFileLoader
from importlib.util import module_from_spec, spec_from_loader
from io import StringIO
from pathlib import Path
from unittest.mock import Mock, patch

import provision


class Contract:
    CLI = Path(__file__).resolve().with_name("fb-env")
    WORKTREE = CLI.parents[2]
    PRIMARY = Path("/Volumes/SSD1/GitHub/dsh-fishball")
    TIMEOUT_SECONDS = 30
    COMMANDS = (
        "create", "start", "stop", "restart", "reinstall", "wipe",
        "status", "logs", "url", "destroy", "cleanup", "relink", "plan",
    )
    LOOPBACK = "http://127.0.0.1"
    PORTS = {
        "integration": (46100, 46101),
        "dev-1": (46102, 46103),
        "dev-2": (46104, 46105),
    }
    MONOREPO_PACKAGES = {
        "fishball": "dsh-fishball",
        "connector": "dsh-connector/packages/dsh-connector",
        "instance": "dsh-fishball-instance/packages/dsh-instance",
    }
    INSTALL_COMMANDS = ("create", "wipe", "reinstall")
    NO_ONBOARDING = "--no-onboarding"
    REAL_HOME = Path(pwd.getpwuid(os.getuid()).pw_dir)
    SDK_YAML = Path("/Users/samuel/Library/Application Support/DSH/data/versions/0.2.2-rc.3/node_modules/yaml")
    BASE_BUNDLES = ("@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "dsh-agent-connector", "dsh-instance")
    PLUGIN_LINKS = {  # package name -> checkout subdirectory
        "dsh-agent-connector": "dsh-connector/packages/dsh-connector",
        "dsh-instance": "dsh-fishball-instance/packages/dsh-instance",
    }
    CONNECTOR = "dsh-agent-connector"
    # Deleted umbrellas (owner decision 2026-12-05): the connector bundles its amenities instead.
    WITHDRAWN_PACKAGE = "dsh-connector-amenities"
    WITHDRAWN_DIRS = ("amenities/connector-amenities", "amenities/fishball-amenities")
    # plan_source requires these folders (with a package.json) besides the two plugins.
    FISHBALL_DIR = "dsh-fishball"
    PROFILE = "dsh-home/profiles/web"
    WORKSPACE_JSON = "dsh-home/storages/workspace.json"
    HOME_CHECKED = (
        "dsh-home/storages/workspace.json",
        "dsh-home/profiles/web/package.json",
        "dsh-home/profiles/web/cordis.patch.yml",
        "dsh-home/fishball/runtime/dsh-home/storages/workspace.json",
        "dsh-home/fishball/runtime/dsh-home/profiles/fishball/package.json",
        "dsh-home/fishball/runtime/dsh-home/profiles/fishball/cordis.patch.yml",
    )
    SECRET_LINE = (
        "# SECRET: the admission link below signs a browser tab in to this slot. Never paste it into "
        "reports, evidence, screenshots, commits or chat; write <admission-link> instead."
    )

    @staticmethod
    def documents(env):
        return env / "os-home" / "Documents"

    @staticmethod
    def default_workspace(env):
        return env / "os-home" / "Documents" / "deepseek-harness" / "default-workspace"

    @staticmethod
    def workspace_registry(path, default="bd12", extra=None):
        records = {"bd12": {
            "path": str(path), "title": "default-workspace", "sessionIds": ["session-1"],
            "createdAt": "2026-11-28T09:40:04.319Z", "updatedAt": "2026-11-28T09:40:04.391Z",
        }, **(extra or {})}
        registry = {"unit": {"name": "workspace", "version": 2},
                    "global": {"initialized": True, "workspaceIds": list(records), "archivedSessionIds": [],
                               "pinnedSessionIds": []},
                    "tables": {"workspaces": records}}
        if default is not None:
            registry["global"]["defaultWorkspaceId"] = default
        return registry


class FbEnvCliTest(unittest.TestCase):
    def run_cli(self, *args):
        # Do not invoke lifecycle commands: the CLI uses a fixed, real lab root.
        return subprocess.run(
            [Contract.CLI, *args],
            cwd=Contract.WORKTREE,
            capture_output=True,
            text=True,
            timeout=Contract.TIMEOUT_SECONDS,
        )

    def output(self, *args):
        result = self.run_cli(*args)
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout

    def assert_rejected(self, *args):
        result = self.run_cli(*args)
        self.assertGreater(result.returncode, 0, result)
        self.assertNotIn("Traceback (most recent call last):", result.stderr)

    def test_help_lists_supported_commands(self):
        help_text = self.output("--help")
        for command in Contract.COMMANDS:
            with self.subTest(command=command):
                self.assertRegex(help_text, rf"\b{re.escape(command)}\b")

    def test_plan_reports_packages_and_git_head_for_each_checkout_kind(self):
        for checkout in dict.fromkeys((Contract.PRIMARY, Contract.WORKTREE)):
            with self.subTest(checkout=checkout):
                head = subprocess.check_output(
                    ["git", "--no-optional-locks", "-C", checkout, "rev-parse", "HEAD"],
                    text=True,
                    timeout=Contract.TIMEOUT_SECONDS,
                ).strip()
                plan = json.loads(self.output("plan", checkout))
                self.assertIsInstance(plan, dict)
                self.assertEqual(plan["layout"], "monorepo")
                self.assertEqual(plan["source"], str(checkout))
                self.assertEqual(plan["head"], head)
                self.assertIsInstance(plan["amenities"], dict)
                for component, suffix in Contract.MONOREPO_PACKAGES.items():
                    self.assertEqual(plan[component], str(checkout / suffix), component)

    def test_plan_requires_one_absolute_checkout_root(self):
        with tempfile.TemporaryDirectory() as directory:
            non_checkout = Path(directory).resolve()
            for args in (
                (),
                (".",),
                (Contract.WORKTREE / Contract.MONOREPO_PACKAGES["fishball"],),
                (non_checkout,),
                (non_checkout / "missing",),
                (Contract.WORKTREE, Contract.PRIMARY),
            ):
                with self.subTest(args=args):
                    self.assert_rejected("plan", *args)

    def test_plan_rejects_same_layout_from_a_different_git_repository(self):
        # A clone retains the package layout and commit, but not the registered
        # checkout identity. It uses only local objects and writes to temp storage.
        with tempfile.TemporaryDirectory() as directory:
            foreign = Path(directory).resolve() / "foreign-clone"
            subprocess.run(
                [
                    "git", "-c", f"core.hooksPath={os.devnull}",
                    "clone", "--quiet", "--shared", "--single-branch", "--no-tags",
                    Contract.WORKTREE, foreign,
                ],
                # Do not run personal filters or hooks while checking out the fixture.
                env={**os.environ, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1"},
                check=True,
                capture_output=True,
                text=True,
                timeout=Contract.TIMEOUT_SECONDS,
            )
            self.assert_rejected("plan", foreign)


class LabHarness(unittest.TestCase):
    """Runs the real fb-env entry point in-process against a private temp lab root."""

    RECORD_PID = 4321
    ADMISSION_MARKER = "synthetic-admission-marker"

    def setUp(self):
        loader = SourceFileLoader(f"fb_env_{type(self).__name__}", str(Contract.CLI))
        spec = spec_from_loader(loader.name, loader)
        self.cli = module_from_spec(spec)
        loader.exec_module(self.cli)

        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.control = self.root / "control"
        for sub in ("control", "envs", "shared/sdk/node_modules"):
            (self.root / sub).mkdir(mode=0o700, parents=True)
        # Patch merging reads the pinned SDK's yaml package; link it read-only into the temp root.
        (self.root / "shared/sdk/node_modules/yaml").symlink_to(Contract.SDK_YAML, target_is_directory=True)
        self.outside = self.root / "outside-home"  # stands in for a real user home; never the real one
        # The local provider needs no credential file, so no secret is read or copied.
        (self.control / "provider.json").write_text(json.dumps({"provider": "qwen"}))

        # Never inspect the installed lab: every path is under the private temp root.
        self.enterContext(patch.multiple(self.cli, ROOT=self.root, CONTROL=self.control))
        self.lab_ready = self.enterContext(patch.object(self.cli, "lab_ready"))

    def slot_env(self, slot):
        return self.root / "envs" / slot

    def register(self, slot, **state):
        env = self.slot_env(slot)
        env.mkdir(mode=0o700)
        state = {"token": "test-" + slot, "generation": 1, "source": str(Contract.WORKTREE),
                 "head": "test-head", **state}
        (self.control / f"{slot}.json").write_text(json.dumps(state))
        (env / ".slot").write_text(state["token"])
        return env

    def saved(self, slot):
        return json.loads((self.control / f"{slot}.json").read_text())

    def run_main(self, *argv):
        stdout, stderr = StringIO(), StringIO()
        with (patch.object(sys, "argv", [str(Contract.CLI), *map(str, argv)]),
              patch.object(os, "umask"), redirect_stdout(stdout), redirect_stderr(stderr)):
            try:
                status = self.cli.main()
            except SystemExit as exc:
                status = exc.code
        return status, stdout.getvalue(), stderr.getvalue()

    def assert_rejected_without_traceback(self, status, stdout, stderr):
        self.assertIsInstance(status, int)
        self.assertGreater(status, 0, stdout + stderr)
        self.assertNotIn("Traceback (most recent call last):", stdout + stderr)

    def record_parent(self, slot):
        env = self.slot_env(slot)
        record = {"pid": self.RECORD_PID, "anchor": str(env / "parent.patch.yml")}
        (env / "process.json").write_text(json.dumps(record))

    @staticmethod
    def build_checkout(destination):
        for sub in Contract.PLUGIN_LINKS.values():
            (destination / sub).mkdir(parents=True)
            (destination / sub / "package.json").write_text("{}\n")
        return destination

    def provision_slot(self, env, source=None):
        """A dev slot installed by the current provision.provision, with its own checkout copy."""
        source = source or self.build_checkout(env / "checkout")
        self.cli.rt.isolated(env)
        provision.provision(self.root, env, source, False, 46199, "qwen")
        return source

    def installed_slot(self, slot, **state):
        defaults = {"installed": True, "provider": "qwen", "model_initialized": False,
                    "source": str(self.root / "fixture-source")}
        env = self.register(slot, **{**defaults, **state})
        self.provision_slot(env)
        return env


class LaunchFakes:
    """Replace process and HTTP side effects of Slot.start; the slot logic itself runs for real."""

    REAL_POPEN = subprocess.Popen

    def __init__(self, harness, slot, *, configured=True):
        self.harness, self.env = harness, harness.slot_env(slot)
        self.launches = []
        self.at_launch = []
        self.running = False  # the fake parent's liveness: set by launch, cleared by SIGTERM
        cli = harness.cli
        enter = harness.enterContext
        enter(patch.object(cli.rt, "wait_for", side_effect=lambda predicate, _seconds: predicate()))
        enter(patch.object(cli.rt, "free"))
        enter(patch.object(cli.rt, "child_record", return_value=None))
        enter(patch.object(cli.rt, "owned", side_effect=lambda _record: self.running))
        enter(patch.object(cli.os, "kill", side_effect=self.kill))
        enter(patch.object(cli.rt, "readiness", return_value="ready"))
        self.configure = enter(patch.object(cli.rt, "configure_model", return_value=configured))
        enter(patch.object(subprocess, "Popen", side_effect=self.popen))

    def popen(self, cmd, *args, **kwargs):
        if "_supervise" not in cmd:  # node/yaml merges and other helpers still run for real
            return self.REAL_POPEN(cmd, *args, **kwargs)
        self.at_launch.append(self.snapshot())
        self.launches.append(cmd)
        self.running = True
        self.harness.record_parent(self.env.name)
        (self.env / "admission").write_text(f"{Contract.LOOPBACK}:1/admit?token={self.harness.ADMISSION_MARKER}\n")
        return Mock(poll=Mock(return_value=None))

    def kill(self, pid, _signal):
        if pid != self.harness.RECORD_PID:
            raise AssertionError(f"signal sent to an unexpected PID {pid}")
        self.running = False

    def snapshot(self):
        registry = self.env / Contract.WORKSPACE_JSON
        patch_file = self.env / Contract.PROFILE / "cordis.patch.yml"
        return {
            "running": (self.env / "process.json").exists(),
            "workspace": json.loads(registry.read_text()) if registry.exists() else None,
            "patch": json.loads(patch_file.read_text()) if patch_file.exists() else None,
        }


def workspace_rows(patch_rows):
    return [row for row in patch_rows if isinstance(row, dict) and row.get("id") == "workspace-controller"]


class FbEnvOpenTest(LabHarness):
    SLOT = "dev-2"
    MANUAL_FLAG = "--manual"

    def setUp(self):
        super().setUp()
        self.slot = self.register(self.SLOT)
        self.private_url = f"{Contract.LOOPBACK}:{Contract.PORTS[self.SLOT][0]}/admit?token={self.ADMISSION_MARKER}"
        self.owned = self.enterContext(patch.object(self.cli.rt, "owned", return_value=False))
        self.admission = self.enterContext(patch.object(self.cli.rt, "private_url", return_value=self.private_url))
        self.spawn = self.enterContext(patch.object(subprocess, "Popen"))

    def run_open(self, slot, *options):
        status, stdout, stderr = self.run_main("open", slot, *options)
        return status, stdout + stderr

    def record_parent(self, slot=SLOT):
        super().record_parent(slot)

    def test_bare_open_directs_agents_to_browserskill_before_lab_access(self):
        with patch.object(self.cli, "Slot") as slot_type, patch.object(self.cli, "lock") as slot_lock:
            for slot in Contract.PORTS:
                with self.subTest(slot=slot):
                    status, output = self.run_open(slot)
                    self.assertGreater(status, 0, output)
                    self.lab_ready.assert_not_called()
                    slot_lock.assert_not_called()
                    slot_type.assert_not_called()
                    self.admission.assert_not_called()
                    self.spawn.assert_not_called()
                    self.assertRegex(output, r"(?i)\bbrowser[ -]?skill\b")
                    self.assertIn("agent", output.lower())

    def test_open_does_not_accept_an_abbreviated_manual_flag(self):
        status, output = self.run_open(self.SLOT, self.MANUAL_FLAG[:-1])
        self.assertGreater(status, 0, output)
        self.lab_ready.assert_not_called()
        self.spawn.assert_not_called()

    def test_manual_open_does_not_launch_without_a_running_owned_parent(self):
        for recorded in (False, True):
            with self.subTest(recorded=recorded):
                if recorded:
                    self.record_parent()  # A stale process record does not make a slot running.
                status, output = self.run_open(self.SLOT, self.MANUAL_FLAG)
                self.assertGreater(status, 0, output)
                self.assertIn("stopped", output.lower())
                self.admission.assert_not_called()
                self.spawn.assert_not_called()

    def test_manual_open_launches_isolated_chrome_without_printing_admission(self):
        self.record_parent()
        self.owned.return_value = True

        status, output = self.run_open(self.SLOT, self.MANUAL_FLAG)

        self.assertEqual(status, 0, output)
        self.admission.assert_called_once_with(self.slot, Contract.PORTS[self.SLOT], self.RECORD_PID)
        self.spawn.assert_called_once()
        (argv,), options = self.spawn.call_args
        self.assertEqual(Path(argv[0]).name, "Google Chrome")
        self.assertIn("--use-mock-keychain", argv)
        self.assertEqual(
            [arg for arg in argv if arg.startswith("--user-data-dir")],
            [f"--user-data-dir={self.slot / 'browser'}"],
        )
        self.assertEqual(options["env"]["HOME"], str(self.slot / "os-home"))
        for stream in ("stdout", "stderr"):
            self.assertEqual(options[stream], subprocess.DEVNULL)
        self.assertIn(self.private_url, argv)
        self.assertNotIn(self.ADMISSION_MARKER, output)



class FbEnvOnboardingFlagTest(LabHarness):
    """R1: --no-onboarding is an install-only option with an exact spelling."""

    OTHER_COMMANDS = ("start", "stop", "restart", "relink", "status", "url", "logs", "destroy", "open")

    def parse(self, *argv):
        stderr = StringIO()
        with redirect_stderr(stderr):
            try:
                return self.cli.parser().parse_args([str(arg) for arg in argv])
            except SystemExit as exc:
                return exc

    def test_install_commands_accept_the_exact_flag(self):
        for command in Contract.INSTALL_COMMANDS:
            for slot in Contract.PORTS:
                with self.subTest(command=command, slot=slot):
                    self.assertNotIsInstance(self.parse(command, slot, Contract.NO_ONBOARDING), SystemExit)
                    self.assertNotIsInstance(self.parse(command, slot), SystemExit)

    def test_abbreviations_and_variants_are_rejected_before_lab_access(self):
        variants = (Contract.NO_ONBOARDING[:-1], "--no-onboard", "--no", "--no-onboarding=1",
                    "--no_onboarding", "--noonboarding", "--onboarding")
        for command in Contract.INSTALL_COMMANDS:
            for variant in variants:
                with self.subTest(command=command, variant=variant):
                    self.assert_rejected_without_traceback(*self.run_main(command, "dev-1", variant))
        self.lab_ready.assert_not_called()

    def test_other_commands_reject_the_flag_before_lab_access(self):
        for command in self.OTHER_COMMANDS:
            with self.subTest(command=command):
                self.assert_rejected_without_traceback(*self.run_main(command, "integration", Contract.NO_ONBOARDING))
        for command in ("cleanup", "probe-model", "install-cli"):
            with self.subTest(command=command):
                self.assert_rejected_without_traceback(*self.run_main(command, Contract.NO_ONBOARDING))
        self.lab_ready.assert_not_called()


class FbEnvOnboardingStateTest(LabHarness):
    """R1: decision table of install command x flag -> saved onboarding, and start's model step."""

    PLAN_HEAD = "fixture-head"

    def setUp(self):
        super().setUp()
        self.source_fixture = self.build_checkout(self.root / "fixture-source")
        plan = {"layout": "monorepo", "source": str(self.source_fixture), "head": self.PLAN_HEAD}
        self.enterContext(patch.object(provision, "plan_source", return_value=plan))
        self.enterContext(patch.object(provision, "snapshot",
                                       side_effect=lambda _plan, destination, _staging: self.build_checkout(destination)))
        self.enterContext(patch.object(provision, "git", return_value=self.PLAN_HEAD + "\n"))
        self.enterContext(patch.object(self.cli, "STAGING", self.source_fixture))

    def summary(self, stdout):
        return json.loads(stdout)

    def run_ok(self, *argv):
        status, stdout, stderr = self.run_main(*argv)
        self.assertEqual(status, 0, stdout + stderr)
        return self.summary(stdout)

    def test_create_saves_onboarding_from_the_flag(self):
        for slot, flag, expected in (("dev-1", (), "auto"), ("dev-2", (Contract.NO_ONBOARDING,), "manual")):
            with self.subTest(flag=flag):
                LaunchFakes(self, slot)
                result = self.run_ok("create", slot, "--source", self.source_fixture, *flag)
                self.assertEqual(self.saved(slot)["onboarding"], expected)
                self.assertEqual(result["fishball_onboarding"], expected)

    def test_create_integration_saves_onboarding_from_the_flag(self):
        fakes = LaunchFakes(self, "integration")
        result = self.run_ok("create", "integration", Contract.NO_ONBOARDING)
        self.assertEqual(self.saved("integration")["onboarding"], "manual")
        self.assertEqual(result["fishball_onboarding"], "manual")
        fakes.configure.assert_not_called()

    def test_wipe_and_reinstall_reset_onboarding_from_the_flag(self):
        # Every row starts from the opposite saved value so a kept value cannot pass.
        rows = [(command, flag, before, after)
                for command in ("wipe", "reinstall")
                for flag, before, after in (((), "manual", "auto"), ((Contract.NO_ONBOARDING,), "auto", "manual"))]
        for index, (command, flag, before, after) in enumerate(rows):
            slot = ("dev-1", "dev-2")[index % 2]
            with self.subTest(command=command, flag=flag):
                if self.slot_env(slot).exists():
                    self.cli.remove(self.slot_env(slot), self.slot_env(slot))
                self.installed_slot(slot, onboarding=before, model_initialized=True)
                fakes = LaunchFakes(self, slot)
                result = self.run_ok(command, slot, *flag)
                state = self.saved(slot)
                self.assertEqual(state["onboarding"], after)
                self.assertEqual(result["fishball_onboarding"], after)
                if after == "manual":
                    fakes.configure.assert_not_called()
                    self.assertFalse(state["model_initialized"])
                    self.assertFalse(result["fishball_model_initialized"])
                else:
                    fakes.configure.assert_called_once()
                    self.assertTrue(state["model_initialized"])

    def test_relink_always_resets_onboarding_to_auto(self):
        for before in ("manual", "auto", None):
            with self.subTest(before=before):
                if self.slot_env("integration").exists():
                    shutil.rmtree(self.slot_env("integration"))
                extra = {} if before is None else {"onboarding": before}
                env = self.register("integration", installed=True, provider="qwen", model_initialized=False,
                                    source=str(self.source_fixture), **extra)
                self.provision_slot(env, self.source_fixture)
                fakes = LaunchFakes(self, "integration")
                result = self.run_ok("relink", "integration")
                self.assertEqual(self.saved("integration")["onboarding"], "auto")
                self.assertEqual(result["fishball_onboarding"], "auto")
                fakes.configure.assert_called_once()

    def test_start_decision_table_for_configure_model(self):
        # (saved onboarding or missing key, model_initialized) -> configure_model called?
        rows = (
            ("auto", False, True),
            ("auto", True, False),
            (None, False, True),  # slot created before the flag existed
            (None, True, False),
            ("manual", False, False),
            ("manual", True, False),
        )
        for index, (onboarding, initialized, configures) in enumerate(rows):
            slot = "dev-1" if index % 2 == 0 else "dev-2"
            with self.subTest(onboarding=onboarding, initialized=initialized):
                if self.slot_env(slot).exists():
                    self.cli.remove(self.slot_env(slot), self.slot_env(slot))
                extra = {} if onboarding is None else {"onboarding": onboarding}
                self.installed_slot(slot, model_initialized=initialized, **extra)
                fakes = LaunchFakes(self, slot)
                result = self.run_ok("start", slot)
                state = self.saved(slot)
                if configures:
                    fakes.configure.assert_called_once_with(
                        self.slot_env(slot), Contract.PORTS[slot], self.RECORD_PID, "qwen", self.cli.model.PROVIDERS["qwen"][1])
                    self.assertTrue(state["model_initialized"])
                else:
                    fakes.configure.assert_not_called()
                    self.assertEqual(state["model_initialized"], initialized)
                self.assertEqual(result["fishball_onboarding"], onboarding or "auto")
                self.assertEqual(state.get("onboarding", "auto"), onboarding or "auto")

    def test_manual_slot_stays_manual_across_start_and_restart(self):
        self.installed_slot("dev-1", onboarding="manual")
        fakes = LaunchFakes(self, "dev-1")
        for command in ("start", "restart", "stop", "start"):
            with self.subTest(command=command):
                result = self.run_ok(command, "dev-1")
                self.assertEqual(result["fishball_onboarding"], "manual")
                self.assertEqual(self.saved("dev-1")["onboarding"], "manual")
                self.assertFalse(self.saved("dev-1")["model_initialized"])
        fakes.configure.assert_not_called()
        # A later default reinstall returns the slot to automatic model setup.
        result = self.run_ok("reinstall", "dev-1")
        self.assertEqual(result["fishball_onboarding"], "auto")
        fakes.configure.assert_called_once()

    def test_failed_configuration_leaves_model_uninitialized_and_retries_on_next_start(self):
        self.installed_slot("dev-1")
        fakes = LaunchFakes(self, "dev-1", configured=False)
        self.run_ok("start", "dev-1")
        self.assertFalse(self.saved("dev-1")["model_initialized"])
        fakes.configure.return_value = True
        self.run_ok("restart", "dev-1")
        self.assertTrue(self.saved("dev-1")["model_initialized"])
        self.assertEqual(fakes.configure.call_count, 2)

    def test_status_reports_saved_onboarding_and_defaults_old_slots_to_auto(self):
        for slot, extra, expected in (("dev-1", {"onboarding": "manual"}, "manual"),
                                      ("dev-2", {}, "auto"),
                                      ("integration", {"onboarding": "auto"}, "auto")):
            with self.subTest(slot=slot):
                self.register(slot, installed=True, provider="qwen", model_initialized=False, **extra)
                with patch.object(self.cli.rt, "owned", return_value=False):
                    result = self.run_ok("status", slot)
                self.assertEqual(result["fishball_onboarding"], expected)


class FbEnvUrlTest(LabHarness):
    """R2: url prints addresses and, only for a running owned parent, the admission link."""

    def setUp(self):
        super().setUp()
        self.owned = self.enterContext(patch.object(self.cli.rt, "owned", return_value=False))
        self.admission = self.enterContext(patch.object(self.cli.rt, "private_url", side_effect=self.private_url))

    def private_url(self, env, ports, _pid):
        return f"{Contract.LOOPBACK}:{ports[0]}/admit?slot={env.name}&token={self.ADMISSION_MARKER}"

    @staticmethod
    def address_lines(slot):
        web, approval = Contract.PORTS[slot]
        return [f"web-gui: {Contract.LOOPBACK}:{web}",
                f"approval: {Contract.LOOPBACK}:{approval} (connector approval port, not a Web GUI)"]

    def test_running_slot_prints_addresses_warning_and_admission_link(self):
        self.owned.return_value = True
        for slot in Contract.PORTS:
            with self.subTest(slot=slot):
                self.register(slot)
                self.record_parent(slot)
                self.admission.reset_mock()
                status, stdout, stderr = self.run_main("url", slot)
                self.assertEqual(status, 0, stderr)
                link = self.private_url(self.slot_env(slot), Contract.PORTS[slot], self.RECORD_PID)
                self.assertEqual(stdout.splitlines(),
                                 [*self.address_lines(slot), Contract.SECRET_LINE, f"admission-link: {link}"])
                self.admission.assert_called_once_with(self.slot_env(slot), Contract.PORTS[slot], self.RECORD_PID)
                self.assertNotIn(self.ADMISSION_MARKER, stderr)

    def test_stopped_slot_prints_addresses_and_fails_without_the_secret(self):
        for slot in Contract.PORTS:
            for stale_record in (False, True):  # a stale process record is still stopped
                with self.subTest(slot=slot, stale_record=stale_record):
                    if not self.slot_env(slot).exists():
                        self.register(slot)
                    if stale_record:
                        self.record_parent(slot)
                    status, stdout, stderr = self.run_main("url", slot)
                    self.assert_rejected_without_traceback(status, stdout, stderr)
                    self.assertEqual(stdout.splitlines(), self.address_lines(slot))
                    self.assertIn("stopped", stderr.lower())
                    self.assertNotIn(self.ADMISSION_MARKER, stdout + stderr)
                    self.assertNotIn("admission-link", stdout + stderr)
                    self.admission.assert_not_called()

    def test_url_takes_the_slot_lock_after_lab_checks(self):
        self.owned.return_value = True
        self.register("dev-1")
        self.record_parent("dev-1")
        with patch.object(self.cli, "lock", wraps=self.cli.lock) as slot_lock:
            status, _stdout, stderr = self.run_main("url", "dev-1")
        self.assertEqual(status, 0, stderr)
        self.lab_ready.assert_called()
        slot_lock.assert_called_once_with("dev-1")

    def test_uncreated_slot_is_rejected(self):
        status, stdout, stderr = self.run_main("url", "dev-1")
        self.assert_rejected_without_traceback(status, stdout, stderr)
        self.admission.assert_not_called()
        self.assertNotIn(self.ADMISSION_MARKER, stdout + stderr)

    def test_url_requires_a_fixed_slot_and_accepts_no_overrides(self):
        self.owned.return_value = True
        for slot in Contract.PORTS:
            self.register(slot)
            self.record_parent(slot)
        for args in (
            (),
            ("dev-0",),
            ("dev-3",),
            ("dev-01",),
            ("Dev-1",),
            (f"{Contract.LOOPBACK}:{Contract.PORTS['integration'][0]}",),
            (Contract.PRIMARY,),
            ("../integration",),
            ("dev-1", "dev-2"),
            ("dev-1", "--target", Contract.LOOPBACK),
            ("dev-1", "--manual"),
            ("dev-1", Contract.NO_ONBOARDING),
        ):
            with self.subTest(args=args):
                status, stdout, stderr = self.run_main("url", *args)
                self.assert_rejected_without_traceback(status, stdout, stderr)
                self.assertNotIn(self.ADMISSION_MARKER, stdout + stderr)
        self.admission.assert_not_called()


def tree_state(path):
    """Content and metadata of a directory tree, to prove it was not touched."""
    entries = [(".", path.lstat().st_mtime_ns)]
    for item in sorted(path.rglob("*")):
        info = item.lstat()
        entries.append((str(item.relative_to(path)), info.st_mtime_ns, item.read_bytes() if item.is_file() else None))
    return entries


class ProvisionWorkspaceTest(unittest.TestCase):
    """R3: slot-owned Documents and default-workspace repointing, in temp fixtures only."""

    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.env = self.root / "envs" / "dev-1"
        self.env.mkdir(parents=True)
        self.old = self.root / "outside-home" / "Documents" / "deepseek-harness" / "default-workspace"
        self.old.mkdir(parents=True)
        (self.old / "keep.txt").write_text("user data\n")
        self.registry = self.env / Contract.WORKSPACE_JSON

    def write_registry(self, value):
        self.registry.parent.mkdir(parents=True, exist_ok=True)
        self.registry.write_text(json.dumps(value))
        return self.registry.read_bytes()

    def test_paths_are_inside_the_slot_os_home(self):
        for env in (self.env, Path("/x/envs/dev-2"), Path("/a b/envs/integration")):
            with self.subTest(env=env):
                self.assertEqual(provision.documents_directory(env), env / "os-home" / "Documents")
                self.assertEqual(provision.default_workspace(env), Contract.default_workspace(env))

    def assert_unchanged(self, before, result):
        self.assertIs(result, False)
        self.assertEqual(self.registry.read_bytes() if self.registry.exists() else None, before)
        self.assertFalse(provision.default_workspace(self.env).exists())

    def test_missing_registry_changes_nothing(self):
        before = tree_state(self.old)
        self.assert_unchanged(None, provision.repoint_default_workspace(self.env))
        self.assertFalse(self.registry.exists())
        self.assertEqual(tree_state(self.old), before)

    def test_registry_without_a_usable_default_changes_nothing(self):
        cases = {
            "no default id": Contract.workspace_registry(self.old, default=None),
            "default record missing": Contract.workspace_registry(self.old, default="gone"),
            "already inside env": Contract.workspace_registry(self.env / "workspace"),
            "already the slot default": Contract.workspace_registry(Contract.default_workspace(self.env)),
        }
        for name, registry in cases.items():
            with self.subTest(case=name):
                before = self.write_registry(registry)
                old = tree_state(self.old)
                result = provision.repoint_default_workspace(self.env)
                self.assertIs(result, False)
                self.assertEqual(self.registry.read_bytes(), before)
                self.assertEqual(tree_state(self.old), old)

    def test_outside_default_is_repointed_into_the_slot(self):
        other = {"ab34": {"path": str(self.old.parent / "other"), "title": "other", "sessionIds": [],
                          "createdAt": "x", "updatedAt": "y"}}
        registry = Contract.workspace_registry(self.old, extra=other)
        self.write_registry(registry)
        old = tree_state(self.old)

        self.assertIs(provision.repoint_default_workspace(self.env), True)

        target = Contract.default_workspace(self.env)
        self.assertTrue(target.is_dir())
        expected = copy.deepcopy(registry)
        expected["tables"]["workspaces"]["bd12"]["path"] = str(target)
        self.assertEqual(json.loads(self.registry.read_text()), expected)
        self.assertEqual(tree_state(self.old), old)
        self.assertEqual(sorted(p.name for p in self.registry.parent.iterdir()), ["workspace.json"])

    def test_sibling_with_a_shared_prefix_is_outside_the_slot(self):
        sibling = self.env.with_name(self.env.name + "x") / "Documents"
        self.write_registry(Contract.workspace_registry(sibling))
        self.assertIs(provision.repoint_default_workspace(self.env), True)
        record = json.loads(self.registry.read_text())["tables"]["workspaces"]["bd12"]
        self.assertEqual(record["path"], str(Contract.default_workspace(self.env)))
        self.assertFalse(sibling.exists())

    def test_missing_old_path_is_not_created(self):
        missing = self.root / "outside-home" / "never-created"
        self.write_registry(Contract.workspace_registry(missing))
        self.assertIs(provision.repoint_default_workspace(self.env), True)
        self.assertFalse(missing.exists())

    def test_second_call_is_a_no_op(self):
        self.write_registry(Contract.workspace_registry(self.old))
        self.assertIs(provision.repoint_default_workspace(self.env), True)
        after = self.registry.read_bytes()
        self.assertIs(provision.repoint_default_workspace(self.env), False)
        self.assertEqual(self.registry.read_bytes(), after)

    def test_new_path_claimed_by_another_record_is_refused(self):
        claim = {"zz99": {"path": str(Contract.default_workspace(self.env)), "title": "claim", "sessionIds": [],
                          "createdAt": "x", "updatedAt": "y"}}
        before = self.write_registry(Contract.workspace_registry(self.old, extra=claim))
        old = tree_state(self.old)
        with self.assertRaises(ValueError):
            provision.repoint_default_workspace(self.env)
        self.assertEqual(self.registry.read_bytes(), before)
        self.assertEqual(tree_state(self.old), old)


class ProvisionHomeReferencesTest(unittest.TestCase):
    """R3: home_references lists only the known config files that mention a path in home."""

    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.env = self.root / "env"
        self.home = self.root / "Users" / "sam"

    def write(self, relative, text):
        path = self.env / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    def test_no_files_means_no_references(self):
        self.env.mkdir()
        self.assertEqual(provision.home_references(self.env, self.home), [])

    def test_each_checked_file_is_reported_when_it_mentions_home(self):
        for relative in Contract.HOME_CHECKED:
            with self.subTest(file=relative):
                self.write(relative, json.dumps({"path": f"{self.home}/Documents/x"}))
                self.assertEqual(provision.home_references(self.env, self.home), [relative])
                (self.env / relative).unlink()

    def test_all_references_are_sorted_relative_strings(self):
        for relative in reversed(Contract.HOME_CHECKED):
            self.write(relative, f"cwd: {self.home}/w\n")
        result = provision.home_references(self.env, self.home)
        self.assertEqual(result, sorted(Contract.HOME_CHECKED))
        self.assertTrue(all(isinstance(item, str) for item in result))

    def test_non_references_are_ignored(self):
        texts = {
            Contract.HOME_CHECKED[0]: f"{self.home}uel/Documents/x",     # shared prefix only
            Contract.HOME_CHECKED[1]: json.dumps({"home": str(self.home)}),  # home itself, no path inside
            Contract.HOME_CHECKED[2]: f"{self.env}/os-home/Documents",  # slot-owned path
        }
        for relative, text in texts.items():
            self.write(relative, text)
        self.write("dsh-home/other/config.json", f"{self.home}/elsewhere")  # not a checked file
        self.write("os-home/Documents/note.txt", f"{self.home}/x")
        self.assertEqual(provision.home_references(self.env, self.home), [])

    def test_mixed_files(self):
        self.write(Contract.HOME_CHECKED[3], f"{self.home}/x")
        self.write(Contract.HOME_CHECKED[0], "nothing here")
        self.write(Contract.HOME_CHECKED[5], f"- {self.home}/a\n- {self.home}/b\n")
        self.assertEqual(provision.home_references(self.env, self.home),
                         sorted([Contract.HOME_CHECKED[3], Contract.HOME_CHECKED[5]]))


class ProvisionProfileTest(LabHarness):
    """R3/R4: provision writes the Documents row and links exactly the connector and the instance."""

    def setUp(self):
        super().setUp()
        self.env = self.slot_env("dev-1")
        self.env.mkdir(mode=0o700)
        self.source = self.build_checkout(self.root / "fixture-source")
        self.profile = self.env / Contract.PROFILE

    def provision(self):
        self.cli.rt.isolated(self.env)
        provision.provision(self.root, self.env, self.source, False, 46103, "qwen")

    def patch_rows(self):
        return json.loads((self.profile / "cordis.patch.yml").read_text())

    def test_plugin_tables_are_the_connector_and_the_instance(self):
        self.assertEqual(set(provision.PLUGIN_NAMES.values()), set(Contract.PLUGIN_LINKS))
        self.assertEqual(set(provision.PLUGIN_PATHS), set(provision.PLUGIN_NAMES))
        for name, sub in Contract.PLUGIN_LINKS.items():
            key = next(k for k, v in provision.PLUGIN_NAMES.items() if v == name)
            self.assertEqual(provision.PLUGIN_PATHS[key], sub)

    def test_fresh_profile_patch_has_the_documents_row(self):
        self.provision()
        rows = workspace_rows(self.patch_rows())
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["config"]["documentsDirectory"], str(Contract.documents(self.env)))

    def test_existing_patch_keeps_its_rows_and_gains_the_documents_row(self):
        self.profile.mkdir(parents=True)
        (self.profile / "cordis.patch.yml").write_text(
            "- id: dsh-connector\n  config:\n    tokens:\n      - name: kept-token\n"
            "- id: custom-row\n  config:\n    keep: true\n")
        self.provision()
        rows = self.patch_rows()
        by_id = {row.get("id"): row for row in rows}
        self.assertEqual(by_id["custom-row"]["config"], {"keep": True})
        self.assertEqual(by_id["dsh-connector"]["config"]["tokens"], [{"name": "kept-token"}])
        self.assertEqual(by_id["dsh-connector"]["config"]["approval"]["port"], 46103)
        self.assertEqual([r["config"]["documentsDirectory"] for r in workspace_rows(rows)],
                         [str(Contract.documents(self.env))])

    def test_reprovision_does_not_duplicate_rows_or_links(self):
        self.provision()
        self.provision()
        self.assertEqual(len(workspace_rows(self.patch_rows())), 1)
        manifest = json.loads((self.profile / "package.json").read_text())
        for name in Contract.PLUGIN_LINKS:
            with self.subTest(plugin=name):
                self.assertEqual(manifest["dsh"]["profile"]["bundles"].count(name), 1)
                self.assertTrue((self.profile / "node_modules" / name).is_symlink())

    def test_manifest_and_links_name_only_the_connector_and_the_instance(self):
        self.provision()
        manifest = json.loads((self.profile / "package.json").read_text())
        self.assertEqual(manifest["dependencies"],
                         {name: f"link:{self.source / sub}" for name, sub in Contract.PLUGIN_LINKS.items()})
        self.assertEqual(manifest["dsh"]["profile"]["bundles"], list(Contract.BASE_BUNDLES))
        for name, sub in Contract.PLUGIN_LINKS.items():
            with self.subTest(plugin=name):
                link = self.profile / "node_modules" / name
                self.assertTrue(link.is_symlink())
                self.assertEqual(link.resolve(strict=True), self.source / sub)
        self.assertFalse((self.profile / "node_modules" / Contract.WITHDRAWN_PACKAGE).exists(follow_symlinks=False))


class FbEnvWorkspaceLifecycleTest(LabHarness):
    """R3: status reports home references; start repoints the default workspace before launch."""

    SLOT = "dev-1"

    def setUp(self):
        super().setUp()
        self.env = self.installed_slot(self.SLOT)
        self.old = self.outside / "Documents/deepseek-harness/default-workspace"
        self.old.mkdir(parents=True)
        (self.old / "keep.txt").write_text("user data\n")
        self.registry = self.env / Contract.WORKSPACE_JSON
        self.registry.parent.mkdir(parents=True, exist_ok=True)

    def status(self):
        with patch.object(self.cli.rt, "owned", return_value=False):
            status, stdout, stderr = self.run_main("status", self.SLOT)
        self.assertEqual(status, 0, stderr)
        return json.loads(stdout)

    def test_status_lists_real_home_references(self):
        self.assertEqual(self.status()["real_home_references"], [])
        # Only a string naming the real home is written, inside the temp slot.
        self.registry.write_text(json.dumps(Contract.workspace_registry(
            f"{Contract.REAL_HOME}/Documents/deepseek-harness/default-workspace")))
        self.assertEqual(self.status()["real_home_references"], [Contract.WORKSPACE_JSON])

    def test_start_repoints_and_ensures_documents_row_before_launch(self):
        self.registry.write_text(json.dumps(Contract.workspace_registry(self.old)))
        patch_file = self.env / Contract.PROFILE / "cordis.patch.yml"
        # A slot installed before this change has no workspace-controller row.
        patch_file.write_text(json.dumps([r for r in json.loads(patch_file.read_text())
                                          if r.get("id") != "workspace-controller"]))
        old = tree_state(self.old)
        fakes = LaunchFakes(self, self.SLOT)

        status, stdout, stderr = self.run_main("start", self.SLOT)

        self.assertEqual(status, 0, stdout + stderr)
        self.assertEqual(len(fakes.launches), 1)
        seen = fakes.at_launch[0]
        self.assertFalse(seen["running"])
        self.assertEqual(seen["workspace"]["tables"]["workspaces"]["bd12"]["path"],
                         str(Contract.default_workspace(self.env)))
        self.assertEqual([r["config"]["documentsDirectory"] for r in workspace_rows(seen["patch"])],
                         [str(Contract.documents(self.env))])
        self.assertTrue(Contract.default_workspace(self.env).is_dir())
        self.assertEqual(tree_state(self.old), old)

    def test_start_of_a_running_parent_does_not_rewrite_the_registry(self):
        self.registry.write_text(json.dumps(Contract.workspace_registry(self.old)))
        before = self.registry.read_bytes()
        fakes = LaunchFakes(self, self.SLOT)
        fakes.running = True
        self.record_parent(self.SLOT)
        (self.env / "admission").write_text(f"{Contract.LOOPBACK}:1/admit\n")
        status, stdout, stderr = self.run_main("start", self.SLOT)
        self.assertEqual(status, 0, stdout + stderr)
        self.assertEqual(fakes.launches, [])
        self.assertEqual(self.registry.read_bytes(), before)


class SlotVerifySourceTest(LabHarness):
    """R4: decision table for the parent's connector and instance links."""

    SLOT = "dev-1"

    def setUp(self):
        super().setUp()
        self.env = self.installed_slot(self.SLOT)
        self.origin = self.env / "checkout"
        self.modules = self.env / Contract.PROFILE / "node_modules"
        self.elsewhere = self.build_checkout(self.root / "elsewhere")

    def verify(self):
        return self.cli.Slot(self.SLOT).verify_source()

    def assert_refused(self, mode):
        # A dangling link cannot be resolved; any refusal the CLI reports cleanly (OSError or
        # ValueError) is acceptable there. Missing or mismatched links are a ValueError by contract.
        return self.assertRaises((ValueError, OSError) if mode == "dangling" else ValueError)

    def set_link(self, name, mode):
        link = self.modules / name
        if link.is_symlink():
            link.unlink()
        sub = Contract.PLUGIN_LINKS[name]
        if mode == "wrong":
            link.symlink_to(self.elsewhere / sub, target_is_directory=True)
        elif mode == "directory":
            link.mkdir()
        elif mode == "dangling":
            link.symlink_to(self.root / "missing", target_is_directory=True)
        elif mode == "other-plugin":
            link.symlink_to(self.origin / Contract.PLUGIN_LINKS["dsh-instance"], target_is_directory=True)

    def test_fresh_install_verifies(self):
        self.assertEqual(self.verify(), self.origin)

    def test_connector_and_instance_links_must_point_at_origin(self):
        for name in Contract.PLUGIN_LINKS:
            for mode in ("missing", "wrong", "directory", "dangling", "other-plugin"):
                if mode == "other-plugin" and name == "dsh-instance":
                    continue  # the instance link pointing at the instance is the valid state
                with self.subTest(plugin=name, mode=mode):
                    self.provision_slot(self.env, self.origin)
                    self.set_link(name, mode)
                    with self.assert_refused(mode):
                        self.verify()
                    link = self.modules / name
                    if link.is_dir() and not link.is_symlink():
                        link.rmdir()
        self.provision_slot(self.env, self.origin)
        self.assertEqual(self.verify(), self.origin)


class ProvisionBundledMembersTest(unittest.TestCase):
    """R5: the connector's bundled packages are found through the source's node_modules and stay inside it."""

    # Owner, 2026-12-06: the connector no longer bundles @modelcontextprotocol/client (a plain dependency).
    # dsh-connector-watchdog was removed (owner decision, PS1-ADVISOR).
    REAL_MEMBERS = {"dsh-connector-adapter", "dsh-connector-shared"}

    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.source = self.root / "source"
        self.host = self.source / Contract.PLUGIN_LINKS[Contract.CONNECTOR]
        self.host.mkdir(parents=True)
        (self.source / "node_modules").mkdir()

    def host_manifest(self, *names, field=True):
        manifest = {"name": Contract.CONNECTOR, **({"bundleDependencies": list(names)} if field else {})}
        (self.host / "package.json").write_text(json.dumps(manifest))

    def linked_member(self, name, target):
        target.mkdir(parents=True, exist_ok=True)
        link = self.source / "node_modules" / name
        link.parent.mkdir(parents=True, exist_ok=True)
        link.symlink_to(os.path.relpath(target, link.parent), target_is_directory=True)
        return target

    def plain_member(self, name):
        folder = self.source / "node_modules" / name
        folder.mkdir(parents=True)
        return folder

    def test_missing_or_empty_field_means_no_members(self):
        for field, names in ((False, ()), (True, ())):
            with self.subTest(field=field):
                self.host_manifest(*names, field=field)
                self.assertEqual(provision.bundled_members(self.source, self.host), {})

    def test_members_resolve_to_their_real_folders(self):
        expected = {
            "dsh-connector-adapter": self.linked_member("dsh-connector-adapter", self.source / "pkgs/adapter"),
            "dsh-connector-shared": self.linked_member("dsh-connector-shared", self.source / "pkgs/shared"),
            "@scope/pkg": self.plain_member("@scope/pkg"),
            "@scope/linked": self.linked_member("@scope/linked", self.source / "pkgs/scoped-linked"),
        }
        self.host_manifest(*expected)
        result = provision.bundled_members(self.source, self.host)
        self.assertEqual(result, expected)
        self.assertEqual(list(result), list(expected))
        for name, folder in result.items():
            with self.subTest(name=name):
                self.assertIsInstance(folder, Path)
                self.assertTrue(folder.is_relative_to(self.source))

    def test_member_resolving_outside_the_source_is_refused(self):
        outside = (self.root / "elsewhere", self.root / "sourcex" / "pkg", self.root)  # incl. shared prefix
        for index, target in enumerate(outside):
            with self.subTest(target=target):
                name = f"escape-{index}"
                self.linked_member(name, target)
                self.host_manifest(name)
                with self.assertRaises(ValueError):
                    provision.bundled_members(self.source, self.host)

    def test_missing_member_is_an_os_error(self):
        self.linked_member("present", self.source / "pkgs/present")
        dangling = self.source / "node_modules" / "dangling"
        dangling.symlink_to(self.source / "pkgs/never", target_is_directory=True)
        for names in (("absent",), ("present", "absent"), ("@scope/absent",), ("dangling",)):
            with self.subTest(names=names):
                self.host_manifest(*names)
                with self.assertRaises(FileNotFoundError):
                    provision.bundled_members(self.source, self.host)

    def test_this_checkout_bundles_the_connector_members(self):
        # Read-only: only package manifests and node_modules links are resolved. The checkout these
        # tests ship in; the primary checkout may still carry the umbrella layout.
        host = Contract.WORKTREE / Contract.PLUGIN_LINKS[Contract.CONNECTOR]
        declared = json.loads((host / "package.json").read_text()).get("bundleDependencies", [])
        self.assertEqual(set(declared), self.REAL_MEMBERS)
        missing = [name for name in declared if not (Contract.WORKTREE / "node_modules" / name).exists()]
        if missing:
            self.skipTest(f"{Contract.WORKTREE} node_modules lacks {missing}")
        members = provision.bundled_members(Contract.WORKTREE, host)
        self.assertEqual(set(members), self.REAL_MEMBERS)
        for name, folder in members.items():
            self.assertTrue(folder.is_relative_to(Contract.WORKTREE), name)
            self.assertTrue((folder / "package.json").is_file(), name)


class ProvisionBundledLinksTest(LabHarness):
    """R5: provision links the connector's bundled packages into the profile without declaring them."""

    MEMBERS = {"dsh-connector-adapter": "dsh-connector/packages/dsh-connector-adapter",
               "dsh-connector-shared": "dsh-connector/packages/dsh-connector-shared",
               "@scope/client": None}  # None: a real folder inside node_modules

    def setUp(self):
        super().setUp()
        self.env = self.slot_env("dev-1")
        self.env.mkdir(mode=0o700)
        self.source = self.build_checkout(self.env / "checkout")
        self.modules = self.env / Contract.PROFILE / "node_modules"
        self.folders = {}
        for name, sub in self.MEMBERS.items():
            link = self.source / "node_modules" / name
            link.parent.mkdir(parents=True, exist_ok=True)
            if sub is None:
                link.mkdir()
                self.folders[name] = link
            else:
                (self.source / sub).mkdir(parents=True, exist_ok=True)
                link.symlink_to(os.path.relpath(self.source / sub, link.parent), target_is_directory=True)
                self.folders[name] = self.source / sub
        self.write_connector(bundleDependencies=list(self.MEMBERS))

    def write_connector(self, **fields):
        (self.source / Contract.PLUGIN_LINKS[Contract.CONNECTOR] / "package.json").write_text(
            json.dumps({"name": Contract.CONNECTOR, **fields}))

    def provision(self):
        self.provision_slot(self.env, self.source)

    def assert_member_links(self):
        for name, folder in self.folders.items():
            with self.subTest(member=name):
                link = self.modules / name
                self.assertTrue(link.is_symlink(), name)
                self.assertEqual(link.resolve(strict=True), folder)

    def test_members_are_linked_beside_the_declared_plugins(self):
        self.provision()
        self.assert_member_links()
        for name, sub in Contract.PLUGIN_LINKS.items():
            self.assertEqual((self.modules / name).resolve(strict=True), self.source / sub, name)

    def test_members_are_not_declared_in_the_profile_manifest(self):
        self.provision()
        manifest = json.loads((self.env / Contract.PROFILE / "package.json").read_text())
        self.assertEqual(set(manifest["dependencies"]), set(Contract.PLUGIN_LINKS))
        self.assertEqual(manifest["dsh"]["profile"]["bundles"], list(Contract.BASE_BUNDLES))

    def test_withdrawn_umbrella_is_neither_declared_nor_linked(self):
        self.provision()
        manifest = json.loads((self.env / Contract.PROFILE / "package.json").read_text())
        self.assertNotIn(Contract.WITHDRAWN_PACKAGE, manifest["dependencies"])
        self.assertNotIn(Contract.WITHDRAWN_PACKAGE, manifest["dsh"]["profile"]["bundles"])
        self.assertFalse((self.modules / Contract.WITHDRAWN_PACKAGE).exists(follow_symlinks=False))

    def test_reprovision_replaces_existing_member_links(self):
        self.provision()
        stale = self.build_checkout(self.root / "stale")
        for name in self.MEMBERS:  # point every member link elsewhere, as an older install might
            link = self.modules / name
            link.unlink()
            link.symlink_to(stale, target_is_directory=True)
        self.provision()
        self.assert_member_links()
        self.provision()
        self.assert_member_links()

    def test_connector_without_bundled_packages_adds_no_extra_links(self):
        for fields in ({}, {"bundleDependencies": []}):
            with self.subTest(fields=fields):
                shutil.rmtree(self.modules, ignore_errors=True)
                self.write_connector(**fields)
                self.provision()
                self.assertEqual({p.name for p in self.modules.iterdir()}, set(Contract.PLUGIN_LINKS))

    def test_installed_slot_with_members_still_verifies(self):
        env = self.slot_env("dev-1")
        state = {"token": "test-dev-1", "generation": 1, "source": str(self.source), "head": "h",
                 "installed": True, "provider": "qwen", "model_initialized": False}
        (self.control / "dev-1.json").write_text(json.dumps(state))
        (env / ".slot").write_text(state["token"])
        self.provision()
        self.assertEqual(self.cli.Slot("dev-1").verify_source(), self.source)


class PlanSourceTest(unittest.TestCase):
    """plan_source: decision table over the folders a checkout must have; the umbrellas are not required."""

    GIT_ENV = {**os.environ, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1"}
    REQUIRED = {"connector": Contract.PLUGIN_LINKS[Contract.CONNECTOR],
                "instance": Contract.PLUGIN_LINKS["dsh-instance"],
                "fishball": Contract.FISHBALL_DIR}

    def checkout(self, omit=None):
        """A one-commit Git checkout with every required folder except `omit` and no umbrella folder."""
        path = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve() / "source"
        for key, sub in self.REQUIRED.items():
            if key != omit:
                (path / sub).mkdir(parents=True)
                (path / sub / "package.json").write_text("{}\n")
        (path / "amenities").mkdir(parents=True, exist_ok=True)
        for command in (["init", "--quiet"], ["-c", "user.name=fbtest", "-c", "user.email=fbtest@example.invalid",
                                              "-c", f"core.hooksPath={os.devnull}",
                                              "commit", "--quiet", "--allow-empty", "-m", "fixture"]):
            subprocess.run(["git", "-C", path, *command], env=self.GIT_ENV, check=True, capture_output=True,
                           timeout=Contract.TIMEOUT_SECONDS)
        return path

    def test_a_source_without_the_umbrella_folders_is_accepted(self):
        source = self.checkout()
        for sub in Contract.WITHDRAWN_DIRS:
            self.assertFalse((source / sub).exists(), sub)
        plan = provision.plan_source(source, source)
        self.assertEqual(plan["layout"], "monorepo")
        self.assertEqual(plan["source"], str(source))
        for key, sub in self.REQUIRED.items():
            self.assertEqual(plan[key], str(source / sub), key)
        self.assertNotIn("connector_amenities", plan)

    def test_each_required_folder_is_required(self):
        for omit in self.REQUIRED:
            with self.subTest(missing=omit):
                source = self.checkout(omit=omit)
                with self.assertRaises(ValueError):
                    provision.plan_source(source, source)


if __name__ == "__main__":
    unittest.main()
