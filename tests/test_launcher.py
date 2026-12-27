"""Exercise both sides of the launcher without opening a browser or using the network."""
import contextlib
import io
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from forge import __main__ as cli
from forge import health


class LauncherTests(unittest.TestCase):
    def invoke(self,*arguments):
        with patch.object(sys,"argv",["forge",*arguments]),contextlib.redirect_stdout(io.StringIO()):
            return cli.main()

    def test_page_opens_after_publication_including_partial_board_failures(self):
        for flag,mode in (("--offline","offline"),("--startup","startup"),("--refresh","manual"),("--explore","explore")):
            for code in (0,1,2):
                actions=[]
                def build(root,action,hour,progress):
                    actions.append((action,hour))
                    return code
                with patch.object(cli,"build",build),patch.object(cli,"open_page",lambda:actions.append("open")):
                    self.assertEqual(self.invoke(flag,"--hour","7","--open-page"),code)
                expected=[(mode,7)]
                if code<2:
                    expected.append("open")
                self.assertEqual(actions,expected)

    def test_no_stale_browser_window_on_validation_lock_or_publication_error(self):
        for problem in (health.IntegrityError(),PermissionError(),BlockingIOError(),ValueError(),KeyboardInterrupt()):
            with patch.object(cli,"build",side_effect=problem),patch.object(cli,"open_page") as launch:
                self.assertEqual(self.invoke("--startup","--open-page"),130 if isinstance(problem,KeyboardInterrupt) else 2)
                launch.assert_not_called()
        with patch.object(cli,"repair_page",side_effect=health.IntegrityError()),patch.object(cli,"open_page") as launch:
            self.assertEqual(self.invoke("--repair-page","--open-page"),2)
            launch.assert_not_called()

    def test_no_browser_without_explicit_flag_and_no_duplicate_watcher(self):
        with patch.object(cli,"build",return_value=0),patch.object(cli,"open_page") as launch:
            for flags in ((),("--daily",),("--startup",),("--refresh",)):
                self.assertEqual(self.invoke(*flags),0)
            with patch.object(cli,"watch",side_effect=BlockingIOError()):
                self.assertEqual(self.invoke("--watch"),0)
            with contextlib.redirect_stderr(io.StringIO()),self.assertRaises(SystemExit):
                self.invoke("--watch","--open-page")
            launch.assert_not_called()

    @unittest.skipUnless(os.name=="nt","Windows launcher")
    def test_batch_order_with_stub_in_path_with_spaces(self):
        # An isolated stub replaces Python.cmd. No real process is launched by it.
        with TemporaryDirectory() as temp:
            folder=Path(temp)/"offline test"
            folder.mkdir()
            stub=folder/"Python.cmd"
            stub.write_text('@echo off\necho %*>>actions.log\nif "%3"=="--watch" exit /b 0\n'
                            'exit /b %STUB_EXIT%\n',encoding="ascii")
            for script,flag in (("jobSeeker.cmd","--offline"),("Start.cmd","--startup"),("Refresh.cmd","--refresh"),
                                ("Explore.cmd","--explore"),("RepairPage.cmd","--repair-page")):
                source=(cli.ROOT/script).read_text(encoding="ascii")
                self.assertNotRegex(source.lower(),r"\bstart\s")
                (folder/script).write_text(source,encoding="ascii")
                for code in (0,1,2,130):
                    log=folder/"actions.log"
                    log.write_bytes(b"")
                    result=subprocess.run([os.environ["COMSPEC"],"/d","/c",script],cwd=folder,
                        env={**os.environ,"STUB_EXIT":str(code)},input=b"\n",capture_output=True,timeout=8)
                    watch=script=="Start.cmd" and code<2
                    expected=["-m forge "+flag+" --open-page"]
                    if watch:
                        expected.append("-m forge --watch")
                    self.assertEqual(log.read_text(encoding="ascii").splitlines(),expected)
                    self.assertEqual(result.returncode,0 if watch else code if script in ("Refresh.cmd","Explore.cmd") else 2 if code else 0)
