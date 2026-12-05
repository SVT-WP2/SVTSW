"""What the shared SENTIO driver sends to the SENTIO library, for each method that the driver layer uses. No network.

The library is replaced by a recording fake (`fake_sentio`, through `sys.modules`). The expected calls are those of the
column "SENTIO" of the inventory, part B3, sections D.1 and D.2. This documents the production driver; it changes
nothing in it.
"""

import pytest

import fake_sentio
from fake_sentio import ChuckSite, ChuckXYReference, ChuckZReference, DieNumber, ProjectFileInfo, WorkArea
from wptool.checks.separation import ALLOWED, ANY_AREA
from wptool.driver import Machine, MachineError

try:
    # The real library (the extra sentio of the shared package), read before a test puts the fake in its place.
    from sentio_prober_control.Sentio.Enumerations import ZPositionHint
except ImportError:
    ZPositionHint = None


@pytest.fixture
def fake(monkeypatch):
    impl, library = fake_sentio.install(monkeypatch)
    driver = impl("192.0.2.10:35555")
    library.calls.clear()
    return Machine(driver, "192.0.2.10:35555"), library


def test_the_driver_connects_with_tcpip_and_the_address(monkeypatch):
    impl, library = fake_sentio.install(monkeypatch)
    impl("192.0.2.10:35555")
    assert library.calls == [("create_prober", ("tcpip", "192.0.2.10:35555"))]


# (layer method, its arguments, the library calls in order: D.1 and D.2 of the inventory)
CALLS = [
    ("disconnect", (), [("comm.disconnect", ())]),  # sends no command
    ("is_alive", (), []),  # sends nothing (no socket in the fake: "alive")
    ("local_mode", (), [("local_mode", ())]),
    ("open_project", ("ER2B_babyMOSAIX",), [("open_project", ("ER2B_babyMOSAIX", True))]),
    # The shared driver has no method for it: the layer asks the library (#409), for the name, not the full path.
    ("get_project", (), [("get_project", (ProjectFileInfo.NameOnly,))]),
    ("move_chuck_xy", (15.0, 0.0, "Relative"), [("move_chuck_xy", (ChuckXYReference.Relative, 15.0, 0.0))]),
    ("move_chuck_xy", (1.0, 2.0, "Zero"), [("move_chuck_xy", (ChuckXYReference.Zero, 1.0, 2.0))]),
    ("move_chuck_xy", (37500.0, 160000.0, "Center"), [("move_chuck_xy", (ChuckXYReference.Center, 37500.0, 160000.0))]),
    ("move_chuck_z", (9000.0,), [("move_chuck_z", (ChuckZReference.Zero, 9000.0))]),
    # The z of MoveChuckSafePosition (#413).
    ("move_chuck_z", (10377.7,), [("move_chuck_z", (ChuckZReference.Zero, 10377.7))]),
    ("move_chuck_center", (), [("send_cmd", ("move_chuck_center",))]),
    ("move_chuck_home", (), [("move_chuck_home", ())]),
    ("move_chuck_offaxis_area", (), [("move_chuck_work_area", (WorkArea.Offaxis,))]),
    ("move_chuck_wide", (), [("move_chuck_work_area", (WorkArea.Probing,))]),
    ("go_to_contact", (), [("move_chuck_contact", ())]),
    ("go_to_separation", (), [("move_chuck_separation", ())]),
    ("go_to_die", (-1, 1), [("map.step_die", (-1, 1, 0))]),
    ("find_home", (), [("vision.find_home", ())]),
    ("auto_focus", (), [("vision.auto_focus", ())]),
    ("align_wafer", (-1, 1, 0), [("map.step_die", (-1, 1, 0)), ("vision.align_wafer", ())]),
    (
        "run_ptpa",
        (),
        [("send_cmd", ("vis:compensation:start_execute OffAxis, BothWithProbeTips",)), ("wait_complete", (7,))],
    ),
    ("set_ptpa", (True,), [("send_cmd", ("vis:compensation:enable Both, True",))]),
    ("set_ptpa", (False,), [("send_cmd", ("vis:compensation:enable Both, False",))]),
    ("get_contact_height", (), [("get_chuck_site_height", (ChuckSite.Wafer,))]),
    ("set_contact_height", (10050.0,), [("send_cmd", ("set_chuck_site_heights Wafer,Contact,10050.0",))]),
    ("set_overtravel", (20.0,), [("send_cmd", ("set_chuck_overtravel_gap 20.0",))]),
    # The gap of DisableOvertravel, an int as WPAgent sends it (#413).
    ("set_overtravel", (0,), [("send_cmd", ("set_chuck_overtravel_gap 0",))]),
    ("enable_overtravel", (True,), [("enable_chuck_overtravel", (True,))]),
    # The shared driver has no method for it: the layer asks the library (the review of #423), the wafer site.
    ("get_overtravel", (), [("get_chuck_site_status", (ChuckSite.Wafer,)), ("get_chuck_site_height", (ChuckSite.Wafer,))]),
    ("get_chuck_xy", (), [("get_chuck_xy", (ChuckSite.Wafer, ChuckXYReference.Zero))]),
    ("get_chuck_z", (), [("get_chuck_z", (ChuckZReference.Zero,))]),
    ("get_chuck_position", (), [("status.get_prop", ("Z_Position_Hint", "chuck"))]),
    ("get_current_working_area", (), [("send_cmd", ("get_chuck_position_hint",))]),
    ("get_current_index", (), [("send_cmd", ("map:die:get_current_index",))]),
    ("get_dies_number", (), [("map.get_num_dies", (DieNumber.Selected,))]),
]


@pytest.mark.parametrize("method, args, expected", CALLS, ids=[f"{c[0]}{c[1]}" for c in CALLS])
def test_the_library_calls_of_each_method(fake, method, args, expected):
    machine, library = fake
    getattr(machine, method)(*args)
    assert library.calls == expected


def test_every_method_of_the_layer_is_documented():
    # limit_answer_wait is the layer's own setting on the driver's socket, not a call of the library.
    layer = {name for name in vars(Machine) if not name.startswith("_")} - {"limit_answer_wait"}
    assert layer == {call[0] for call in CALLS}


def test_the_answer_timeout_goes_on_the_socket_of_the_driver(monkeypatch):
    import socket

    impl, library = fake_sentio.install(monkeypatch)
    machine = Machine(impl("192.0.2.10:35555"), "192.0.2.10:35555")
    # The fake communicator has no socket: nothing to limit.
    assert machine.limit_answer_wait(900.0) is False and machine.answer_timeout_s is None
    a, b = socket.socketpair()
    try:
        # The library's private attribute, which the shared driver's _socket() reads.
        machine._driver.prober.comm._CommunicatorTcpIp__socket = a
        assert machine.limit_answer_wait(900.0) is True
        assert a.gettimeout() == 900.0 and machine.answer_timeout_s == 900.0
        # No call of the library for it.
        assert library.calls == [("create_prober", ("tcpip", "192.0.2.10:35555"))]
    finally:
        a.close()
        b.close()


def test_the_answers_through_the_layer(fake):
    machine, library = fake
    assert machine.get_current_index() == (46, 0, 0)
    assert machine.get_dies_number() == 180
    assert machine.get_chuck_position() == "In Separation"
    assert machine.get_current_working_area() == "OffAxisCamera"
    assert machine.get_chuck_xy() == (1000.0, -2000.0)
    assert machine.get_chuck_z() == 9800.0
    assert machine.get_project() == "ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW"
    assert machine.get_contact_height() == 10000.0
    assert machine.get_overtravel() == (False, 0.0)
    library.answers.site_status = (True, True, True, True)
    library.answers.site_heights = (10000.0, 200.0, 25.0, 0.0)
    assert machine.get_overtravel() == (True, 25.0)
    assert machine.auto_focus() == 15300.0
    assert machine.move_chuck_xy(15, 0, "Relative") == (15.0, 0.0)
    assert machine.is_alive() is True


def test_a_failed_position_query_is_the_text_error(fake):
    machine, library = fake
    library.answers.z_position_hint = TimeoutError("timed out")
    assert machine._driver.get_chuck_position() == "Error: timed out"
    # The layer turns it into an error.
    with pytest.raises(MachineError, match="^timed out$"):
        machine.get_chuck_position()


def test_another_reference_reaches_the_library_as_none(fake):
    # Why the layer refuses it (test_driver_layer.py): the SENTIO driver passes None.
    machine, library = fake
    with pytest.raises(AttributeError):
        machine._driver.move_chuck_xy(1.0, 1.0, "Home")
    assert library.calls == [("move_chuck_xy", (None, 1.0, 1.0))]


def test_the_z_hints_of_the_library_and_the_separation_check(fake):
    """Every value of ZPositionHint in sentio-prober-control 24.4.0, as the driver gives it.

    A new value in another version fails here: decide whether it means separation (only from a run on WPMIT).
    """
    if ZPositionHint is None:
        pytest.skip("the real SENTIO library is not installed (pip install -r requirements.txt)")
    machine, library = fake
    seen = {}
    for hint in ZPositionHint:
        library.answers.z_position_hint = hint.toSentioAbbr()
        seen[hint.toSentioAbbr()] = machine.get_chuck_position()
    assert seen == {
        "Default": "In Default",
        "Contact": "In Contact",
        "Hover": "In Hover",
        "Separation": "In Separation",
        "Lift": "In Lift",
        "Transfer": "In Transfer",
    }
    allowed_hints = {hint for hint, _ in ALLOWED}
    # Only these two are ever allowed; Hover, Lift, Transfer and Contact stay refused.
    assert allowed_hints == {"In Separation", "In Default"}
    assert ("In Separation", ANY_AREA) in ALLOWED
    assert ("In Default", ANY_AREA) not in ALLOWED


@pytest.mark.parametrize("answer, hint", [("Contact", "In Contact"), ("OverContact", "In Contact"), ("sep", "In Separation"), (3.0, "In 3.0")])
def test_how_the_driver_maps_other_answers(fake, answer, hint):
    # WPSentioProber.py lines 309-317: a text with "contact" is In Contact, one with "sep" is In Separation. The
    # library's get_prop gives a number as a float when the answer reads as one.
    machine, library = fake
    library.answers.z_position_hint = answer
    assert machine.get_chuck_position() == hint


def test_the_project_query_of_the_real_library():
    """`sentio-prober-control` 24.4.0: `SentioProber.get_project(pfi)` sends `get_project <Name|FullPath>` and gives the
    message of the answer; the default is the full path. The layer passes `ProjectFileInfo.NameOnly` ("Name")."""
    import inspect

    try:
        from sentio_prober_control.Sentio.Enumerations import ProjectFileInfo as Real
        from sentio_prober_control.Sentio.ProberSentio import SentioProber
    except ImportError:
        pytest.skip("the real SENTIO library is not installed (pip install -r requirements.txt)")
    assert Real.NameOnly.toSentioAbbr() == "Name" and Real.FullPath.toSentioAbbr() == "FullPath"
    parameters = inspect.signature(SentioProber.get_project).parameters
    assert list(parameters) == ["self", "pfi"] and parameters["pfi"].default is Real.FullPath
    source = inspect.getsource(SentioProber.get_project)
    assert 'self.comm.send(f"get_project {pfi.toSentioAbbr()}")' in source
    assert "return resp.message()" in source


def test_the_overtravel_queries_of_the_real_library():
    """`sentio-prober-control` 24.4.0: `get_chuck_site_status(site)` sends `get_chuck_site_status <site>` and gives
    (hasHome, hasContact, overtravelActive, vacuumOn) as booleans; `get_chuck_site_height(site)` sends
    `get_chuck_site_heights <site>` and gives (contact, separation, overtravel distance, hover gap). The layer reads the
    third of each (the review of #423)."""
    import inspect

    try:
        from sentio_prober_control.Sentio.ProberSentio import SentioProber
    except ImportError:
        pytest.skip("the real SENTIO library is not installed (pip install -r requirements.txt)")
    status = inspect.getsource(SentioProber.get_chuck_site_status)
    assert 'self.comm.send("get_chuck_site_status {0}".format(site.toSentioAbbr()))' in status
    assert "return hasHome, hasContact, overtravelActive, vacuumOn" in status
    heights = inspect.getsource(SentioProber.get_chuck_site_height)
    assert 'self.comm.send("get_chuck_site_heights {0}".format(site.toSentioAbbr()))' in heights
    assert "return contact, separation, overtravel_gap, hover_gap" in heights


def test_an_overtravel_answer_that_is_not_a_boolean_is_a_machine_error(fake):
    machine, library = fake
    library.answers.site_status = (True, True, "1", True)
    with pytest.raises(MachineError, match="get_overtravel_active gave an answer that cannot be read"):
        machine.get_overtravel()
