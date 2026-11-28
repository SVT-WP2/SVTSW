"""The orientation check (D11, #409): the project name against the orientations of the request, in OpenProject and
InitProbing. It checks only the request; it knows nothing about what is mounted."""

import logging

import pytest

from machine_steps import BAM, FACT_CALLS, SEG, SEPARATION_OFF_AXIS, connected, execute, names
from wptool.checks.orientation import ORIENTATIONS, check, expected_orientations
from wptool.replies import ToolError

WAFER_TEXT = (
    "Wafer orientation mismatch: Project '{p}' requires wafer in {e} orientation, but wafer is loaded in {g} "
    "orientation. Please reload wafer with correct orientation."
)
CARD_TEXT = (
    "Probe card orientation mismatch: Project '{p}' requires probe card in {e} orientation, but probe card is installed "
    "in {g} orientation. Please reinstall probe card with correct orientation."
)


@pytest.mark.parametrize(
    "name, expected",
    [
        # The new form, in any case, anywhere in the name.
        ("ER2_babyMOSAIX_Vertical_V0_NotchW_ArrowW", ("West", "West")),
        ("ER2_babyMOSAIX_Vertical_V0_NotchE_ArrowN", ("East", "North")),
        ("ER2B_Pad_babyMOSAIX_Vertical_V0_NotchS_ArrowE", ("South", "East")),
        ("er2_x_notchn_arrows", ("North", "South")),
        ("ER2_X_NOTCHW_ARROWE_v2", ("West", "East")),
        # The old form: the word anywhere, the same for both.
        ("ER2_NKF7_Vertical_East", ("East", "East")),
        ("ER2_NKF7_west_Vertical", ("West", "West")),
        ("ER2_NKF7_Vertical_NORTH", ("North", "North")),
        ("ER2_South", ("South", "South")),
        # The words in WPAgent's order: east before west, north and south.
        ("ER2_NorthEast", ("East", "East")),
        ("ER2_SouthWest", ("West", "West")),
        ("ER2_NorthSouth", ("North", "North")),
        # The new form wins over a word of the old form.
        ("ER2_East_NotchW_ArrowS", ("West", "South")),
        # No orientation.
        ("ER2_babyMOSAIX_Vertical_V0", (None, None)),
        ("ER2_NotchW", (None, None)),
        ("ER2_NotchX_ArrowW", (None, None)),
        ("", (None, None)),
    ],
)
def test_expected_orientations(name, expected):
    assert expected_orientations(name) == expected


def test_a_match_is_checked():
    assert check(BAM, "West", "West") is True
    assert check("ER2_X_NotchE_ArrowN", "East", "North") is True
    assert check("ER2_NKF7_Vertical_East", "East", "East") is True
    # In any case (the parameter makes it the form of the list; the check does not depend on it).
    assert check(BAM, "west", "WEST") is True


def test_a_wafer_mismatch_is_400_with_the_text_of_wpagent():
    with pytest.raises(ToolError) as caught:
        check(BAM, "East", "West")
    assert caught.value.code == 400
    assert caught.value.message == WAFER_TEXT.format(p=BAM, e="West", g="East")


def test_a_probe_card_mismatch_is_400_with_the_text_of_wpagent():
    with pytest.raises(ToolError) as caught:
        check("ER2_X_NotchE_ArrowN", "East", "South")
    assert caught.value.code == 400
    assert caught.value.message == CARD_TEXT.format(p="ER2_X_NotchE_ArrowN", e="North", g="South")


def test_the_wafer_is_compared_first():
    with pytest.raises(ToolError, match="^Wafer orientation mismatch"):
        check(BAM, "North", "South")


def test_a_name_without_orientation_is_not_checked_with_a_warning(caplog):
    with caplog.at_level(logging.WARNING, logger="wptool.checks.orientation"):
        assert check("ER2_babyMOSAIX_Vertical_V0", "North", "South") is False
    assert [r.levelname for r in caplog.records] == ["WARNING"]
    assert "ER2_babyMOSAIX_Vertical_V0" in caplog.records[0].getMessage()


@pytest.mark.parametrize("wafer, card", [("East", None), (None, "East"), (None, None)])
def test_not_both_given_is_not_checked(wafer, card):
    # Not even a mismatch of the one that is given: the check needs both (D11).
    assert check(BAM, wafer, card) is False


def test_the_values_of_the_parameters():
    assert ORIENTATIONS == ("North", "East", "South", "West")


# Through the engine


@pytest.fixture
def engine(mock_engine):
    return mock_engine


def test_open_project_with_a_match(engine):
    sim = connected(engine)
    reply = execute(engine, "OpenProject", projectName=BAM, waferOrientation="west", probeCardOrientation="West")
    assert reply.ok, reply
    assert reply.data["orientationChecked"] is True
    assert reply.data["message"] == f"Opened project: {BAM}"
    assert ("open_project", (BAM,)) in sim.calls


@pytest.mark.parametrize(
    "params, text",
    [
        ({"waferOrientation": "East", "probeCardOrientation": "West"}, WAFER_TEXT.format(p=SEG, e="West", g="East")),
        ({"waferOrientation": "West", "probeCardOrientation": "north"}, CARD_TEXT.format(p=SEG, e="West", g="North")),
    ],
)
def test_open_project_with_a_mismatch_sends_only_the_position_query(engine, params, text):
    sim = connected(engine)
    reply = execute(engine, "OpenProject", projectName=SEG, **params)
    assert reply.error == {"code": 400, "message": text}
    # The separation check of the engine, then the machine is given back: nothing opened, nothing moved.
    assert names(sim) == SEPARATION_OFF_AXIS + ["local_mode"]
    assert sim.project is None


@pytest.mark.parametrize(
    "params",
    [{}, {"waferOrientation": "West"}, {"probeCardOrientation": "East"}],
)
def test_open_project_without_both_orientations_opens_unchecked(engine, params):
    sim = connected(engine)
    reply = execute(engine, "OpenProject", projectName=SEG, **params)
    assert reply.ok, reply
    assert reply.data["orientationChecked"] is False
    assert reply.data["message"] == f"Opened project: {SEG} (orientation not checked)"
    assert sim.project == SEG


def test_open_project_with_a_name_without_orientation_opens_unchecked(engine, caplog):
    sim = connected(engine)
    with caplog.at_level(logging.WARNING, logger="wptool.checks.orientation"):
        reply = execute(engine, "OpenProject", projectName="ER2_babyMOSAIX_Vertical_V0", waferOrientation="East", probeCardOrientation="East")
    assert reply.ok, reply
    assert reply.data["orientationChecked"] is False
    assert reply.data["message"].endswith("(orientation not checked)")
    assert sim.project == "ER2_babyMOSAIX_Vertical_V0"
    assert any(r.levelname == "WARNING" for r in caplog.records)


def test_an_orientation_that_is_not_a_direction_is_400(engine):
    sim = connected(engine)
    reply = execute(engine, "OpenProject", projectName=BAM, waferOrientation="Up", probeCardOrientation="West")
    assert reply.error == {
        "code": 400,
        "message": "Invalid value for 'waferOrientation': Up (allowed: North, East, South, West)",
    }
    assert sim.calls == []


def test_init_probing_with_a_match(engine):
    sim = connected(engine)
    reply = execute(
        engine, "InitProbing", projectName=SEG, alignmentProject=BAM, waferOrientation="West", probeCardOrientation="West"
    )
    assert reply.ok, reply
    assert reply.data["orientationChecked"] is True
    assert sim.calls[0] == ("go_to_separation", ())
    assert not reply.data["message"].endswith("(orientation not checked)")


@pytest.mark.parametrize(
    "params, text",
    [
        ({"waferOrientation": "South", "probeCardOrientation": "West"}, WAFER_TEXT.format(p=SEG, e="West", g="South")),
        ({"waferOrientation": "West", "probeCardOrientation": "East"}, CARD_TEXT.format(p=SEG, e="West", g="East")),
    ],
)
def test_init_probing_with_a_mismatch_sends_nothing(engine, params, text):
    sim = connected(engine)
    reply = execute(engine, "InitProbing", projectName=SEG, alignmentProject=BAM, **params)
    assert reply.error == {"code": 400, "message": text}
    # No separation check before InitProbing, and the check comes before its first call: nothing at all.
    assert sim.calls == []


def test_init_probing_checks_its_own_project_not_the_alignment_project(engine):
    connected(engine)
    # The alignment project names East, the project West: only the project of the measurement is checked.
    reply = execute(
        engine, "InitProbing", projectName=SEG, alignmentProject="ER2_babyMOSAIX_Vertical_V0_NotchE_ArrowE",
        waferOrientation="West", probeCardOrientation="West",
    )
    assert reply.ok, reply
    assert reply.data["orientationChecked"] is True


@pytest.mark.parametrize("params", [{}, {"waferOrientation": "West"}, {"probeCardOrientation": "West"}])
def test_init_probing_without_both_orientations_is_not_checked(engine, params):
    connected(engine)
    reply = execute(engine, "InitProbing", projectName=SEG, alignmentProject=BAM, **params)
    assert reply.ok, reply
    assert reply.data["orientationChecked"] is False
    assert reply.data["message"].endswith(" (orientation not checked)")


def test_init_probing_with_a_name_without_orientation_is_not_checked(engine):
    connected(engine)
    reply = execute(
        engine, "InitProbing", projectName="ER2_MOSAIX_V0", alignmentProject=BAM, waferOrientation="West", probeCardOrientation="West"
    )
    assert reply.ok, reply
    assert reply.data["orientationChecked"] is False


def test_the_check_knows_nothing_of_an_earlier_request(engine):
    connected(engine)
    # A checked OpenProject of a West project, then an East one without orientations: it is not checked (nothing was
    # kept from the first request), and it is not refused either.
    assert execute(engine, "OpenProject", projectName=BAM, waferOrientation="West", probeCardOrientation="West").data["orientationChecked"]
    second = execute(engine, "OpenProject", projectName="ER2_X_NotchE_ArrowE")
    assert second.ok and second.data["orientationChecked"] is False


def test_the_success_path_of_open_project_sends_the_calls_of_the_table(engine):
    sim = connected(engine)
    execute(engine, "OpenProject", projectName=SEG, waferOrientation="West", probeCardOrientation="West")
    assert names(sim) == SEPARATION_OFF_AXIS + ["open_project", "get_contact_height"] + FACT_CALLS + ["local_mode"]
