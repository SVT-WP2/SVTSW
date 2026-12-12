"""VoltageSweep: the sweep of the plan, its files and its numbers, in this process."""

from __future__ import annotations

import time

from conftest import OUTPUT_OFF, TESTS, csv_lines, log_actions, result_json, sweep

from dummytool.instruments import PowerSupply, volts_text

# The sweep.csv of the sweep of the plan for the device CHIP-0001: the same on every computer.
EXPECTED_CSV = TESTS / "expected-sweep-CHIP-0001.csv"


def test_the_sweep_of_the_plan(sweep_config, setup_config, out):
    reply, events = sweep(sweep_config, setup_config, out)
    assert reply.ok
    data = reply.data
    assert data["resultStatus"] == "SUCCESS"
    assert data["message"] == "VoltageSweep SUCCESS: 19 of 19 points"
    assert data["files"] == ["instruments.log", "result.json", "sweep.csv"]
    assert data["summary"] == {
        "points": 19, "plannedPoints": 19, "minCurrent_A": 0.009957, "maxCurrent_A": 0.099918, "resistance_Ohm": 1000.9,
    }
    assert "cleanupErrors" not in data


def test_sweep_csv_is_the_kept_file(sweep_config, setup_config, out):
    sweep(sweep_config, setup_config, out)
    # Line by line: git may give the kept file other line ends on Windows.
    assert csv_lines(out) == EXPECTED_CSV.read_text(encoding="utf-8").splitlines()
    assert csv_lines(out)[0] == "step,voltage_V,current_A"
    assert csv_lines(out)[1] == "1,10.000,0.009957"
    # The written file has "\n" line ends on every system.
    assert b"\r" not in (out / "sweep.csv").read_bytes()
    assert (out / "sweep.csv").read_bytes().endswith(b"\n")


def test_instruments_log(sweep_config, setup_config, out):
    sweep(sweep_config, setup_config, out)
    actions = log_actions(out)
    assert actions[0] == "powerSupply 192.0.2.21 OUTPUT ON"
    assert actions[1:4] == ["powerSupply 192.0.2.21 SET 10.000 V", "voltmeter 192.0.2.20 READ 0.009957 A",
                            "powerSupply 192.0.2.21 SET 15.000 V"]
    assert actions[-2:] == OUTPUT_OFF
    assert len(actions) == 1 + 19 * 2 + 2
    raw = (out / "instruments.log").read_bytes()
    assert b"\r" not in raw
    # Each line starts with the UTC time, ISO 8601 with milliseconds and Z.
    first = raw.decode("utf-8").splitlines()[0]
    assert first[10] == "T" and first[23] == "Z" and first[24] == " "


def test_result_json_holds_both_documents(sweep_config, setup_config, out):
    reply, _ = sweep(sweep_config, setup_config, out, dut={"name": "CHIP-0001", "wafer": "W-07"})
    result = result_json(out)
    assert result["resultStatus"] == "SUCCESS"
    assert result["tool"] == {"name": "dummy-tool", "version": "0.1.0", "family": "Dummy"}
    assert result["dut"] == {"name": "CHIP-0001", "wafer": "W-07"}
    assert result["testConfig"] == {**sweep_config, "currentLimit": None, "simulate": None}
    assert result["setupConfig"] == setup_config
    assert result["summary"] == reply.data["summary"]


def test_the_numbers_are_the_same_on_a_second_run(sweep_config, setup_config, tmp_path):
    first, _ = sweep(sweep_config, setup_config, tmp_path / "one")
    second, _ = sweep(sweep_config, setup_config, tmp_path / "two")
    assert csv_lines(tmp_path / "one") == csv_lines(tmp_path / "two")
    assert first.data["summary"] == second.data["summary"]


def test_another_device_has_other_noise(sweep_config, setup_config, tmp_path):
    sweep(sweep_config, setup_config, tmp_path / "one")
    sweep(sweep_config, setup_config, tmp_path / "two", dut={"name": "CHIP-0002"})
    assert csv_lines(tmp_path / "one") != csv_lines(tmp_path / "two")


def test_the_noise_is_at_most_half_a_percent(sweep_config, setup_config, out):
    sweep(sweep_config, setup_config, out)
    for line in csv_lines(out)[1:]:
        _, volts, amps = line.split(",")
        assert abs(float(amps) / (float(volts) / 1000) - 1) <= 0.005 + 1e-6


def test_the_progress_events_count_up_to_19_of_19(sweep_config, setup_config, out):
    _, events = sweep(sweep_config, setup_config, out)
    assert all(event["event"] == "progress" for event in events)
    data = [event["data"] for event in events]
    assert [item["step"] for item in data] == list(range(1, 20))
    assert all(item["totalSteps"] == 19 for item in data)
    assert data[0] == {"step": 1, "totalSteps": 19, "percent": 5.3, "message": "10 V"}
    assert data[-1] == {"step": 19, "totalSteps": 19, "percent": 100.0, "message": "100 V"}


def test_a_step_that_is_not_a_whole_number_of_volts(setup_config, out):
    reply, events = sweep({"startVoltage": 0, "stopVoltage": 1, "stepVoltage": 0.25, "settleSeconds": 0}, setup_config, out)
    assert reply.data["resultStatus"] == "SUCCESS"
    assert [line.split(",")[1] for line in csv_lines(out)[1:]] == ["0.000", "0.250", "0.500", "0.750", "1.000"]
    assert [event["data"]["message"] for event in events] == ["0 V", "0.25 V", "0.5 V", "0.75 V", "1 V"]
    # The point at 0 V has no current: it does not count for the resistance.
    assert csv_lines(out)[1] == "1,0.000,0.000000"
    assert reply.data["summary"]["minCurrent_A"] == 0
    assert 990 < reply.data["summary"]["resistance_Ohm"] < 1010


def test_a_voltage_below_a_millivolt_keeps_its_digits(setup_config, out):
    # 3 decimals would write 0.0005 V as 0.001 (or 0.000) and 0.0035 V as 0.004: the file must hold the points as set.
    reply, _ = sweep({"startVoltage": 0.0005, "stopVoltage": 0.004, "stepVoltage": 0.0015, "settleSeconds": 0}, setup_config, out)
    assert reply.data["resultStatus"] == "SUCCESS"
    assert [line.split(",")[1] for line in csv_lines(out)[1:]] == ["0.0005", "0.002", "0.0035"]
    assert [a for a in log_actions(out) if " SET " in a][:3] == [
        "powerSupply 192.0.2.21 SET 0.0005 V", "powerSupply 192.0.2.21 SET 0.002 V", "powerSupply 192.0.2.21 SET 0.0035 V",
    ]


def test_volts_text():
    assert [volts_text(v) for v in (0, 10, 12.5, 0.25, 100.001, 0.0005, 1.234567)] == [
        "0.000", "10.000", "12.500", "0.250", "100.001", "0.0005", "1.234567",
    ]


def test_one_point_at_0_v_has_no_resistance(setup_config, out):
    reply, _ = sweep({"startVoltage": 0, "stopVoltage": 0, "stepVoltage": 1, "settleSeconds": 0}, setup_config, out)
    assert reply.data["message"] == "VoltageSweep SUCCESS: 1 of 1 points"
    assert reply.data["summary"] == {"points": 1, "plannedPoints": 1, "minCurrent_A": 0, "maxCurrent_A": 0}


def test_a_step_that_floats_cannot_hold_exactly(setup_config, out):
    # (0.3 - 0) / 0.1 is 2.9999999999999996 in floats: without the 1e-9 of point_count the point at 0.3 V is lost.
    reply, _ = sweep({"startVoltage": 0, "stopVoltage": 0.3, "stepVoltage": 0.1, "settleSeconds": 0}, setup_config, out)
    assert reply.data["summary"]["plannedPoints"] == 4
    assert [line.split(",")[1] for line in csv_lines(out)[1:]] == ["0.000", "0.100", "0.200", "0.300"]


def test_no_voltage_is_set_above_the_stop(setup_config, out, monkeypatch):
    # With the 1e-9 of point_count, 0 to 9.9999999995 V in steps of 1 V has 11 points; the last would be 10 V, above
    # stopVoltage and maxVoltage. It is set to stopVoltage.
    setup_config["powerSupply"]["maxVoltage"] = 9.9999999995
    voltages = []
    monkeypatch.setattr(PowerSupply, "set_voltage", lambda self, volts: voltages.append(volts))
    reply, events = sweep({"startVoltage": 0, "stopVoltage": 9.9999999995, "stepVoltage": 1, "settleSeconds": 0},
                          setup_config, out)
    assert reply.data["summary"]["plannedPoints"] == 11
    assert voltages[-3:] == [9, 9.9999999995, 0]  # the last one is the clean-up
    assert max(voltages) <= 9.9999999995
    assert events[-1]["data"]["message"] == "9.9999999995 V"


def test_the_last_point_is_the_highest_that_is_not_above_the_stop(setup_config, out):
    reply, _ = sweep({"startVoltage": 10, "stopVoltage": 22, "stepVoltage": 5, "settleSeconds": 0}, setup_config, out)
    assert reply.data["summary"]["plannedPoints"] == 3
    assert [line.split(",")[1] for line in csv_lines(out)[1:]] == ["10.000", "15.000", "20.000"]


def test_the_wait_at_each_point(setup_config, out):
    started = time.monotonic()
    sweep({"startVoltage": 10, "stopVoltage": 12, "stepVoltage": 1, "settleSeconds": 0.1}, setup_config, out)
    # Three points of 0.1 s each (the clock of Windows has steps of about 16 ms).
    assert time.monotonic() - started >= 0.25
