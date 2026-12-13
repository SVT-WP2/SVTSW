"""The switches of testConfig.simulate, in this process: the outcome, the message, the rows of sweep.csv, and that the
output went off. The hang and the crash end or stop the process: they are tested in a child process (test_serve.py)."""

from __future__ import annotations

from conftest import OUTPUT_OFF, csv_lines, csv_steps, log_actions, result_json, sweep

from dummytool.instruments import PowerSupply


def run(sweep_config, setup_config, out, **simulate):
    reply, _ = sweep({**sweep_config, "simulate": simulate}, setup_config, out)
    assert reply.ok
    return reply.data


def test_skip_steps(sweep_config, setup_config, out):
    data = run(sweep_config, setup_config, out, skipSteps=[3, 4])
    assert data["resultStatus"] == "PARTIAL_SUCCESS"
    assert data["message"] == "VoltageSweep PARTIAL_SUCCESS: 17 of 19 points"
    assert csv_steps(out) == [1, 2] + list(range(5, 20))
    assert data["summary"]["points"] == 17 and data["summary"]["plannedPoints"] == 19
    assert "powerSupply 192.0.2.21 SET 20.000 V" not in log_actions(out)
    assert log_actions(out)[-2:] == OUTPUT_OFF


def test_a_step_above_the_number_of_points_never_comes(sweep_config, setup_config, out):
    data = run(sweep_config, setup_config, out, skipSteps=[20, 100], failAtStep=20, errorAtStep=21, hangAtStep=22, crashAtStep=23)
    assert data["message"] == "VoltageSweep SUCCESS: 19 of 19 points"


def test_fail_at_step(sweep_config, setup_config, out):
    data = run(sweep_config, setup_config, out, failAtStep=7)
    assert data["resultStatus"] == "FAILURE"
    assert data["message"] == "VoltageSweep FAILURE: Simulated: the device failed at step 7"
    # The switch acts at the start of the step, before the voltage is set: no row for step 7.
    assert csv_steps(out) == [1, 2, 3, 4, 5, 6]
    assert data["summary"]["points"] == 6 and data["summary"]["failedAtStep"] == 7
    assert log_actions(out)[-3:] == ["voltmeter 192.0.2.20 READ 0.035092 A", *OUTPUT_OFF]


def test_error_at_step(sweep_config, setup_config, out):
    data = run(sweep_config, setup_config, out, errorAtStep=5)
    assert data["resultStatus"] == "ERROR"
    assert data["message"] == "VoltageSweep ERROR: Simulated: the voltmeter at 192.0.2.20 does not answer"
    assert csv_steps(out) == [1, 2, 3, 4]
    assert data["summary"]["points"] == 4 and "failedAtStep" not in data["summary"]
    # The switch acts before the voltage of step 5 is set: the READ of step 4, then the clean-up.
    assert log_actions(out)[-4:] == ["powerSupply 192.0.2.21 SET 25.000 V", "voltmeter 192.0.2.20 READ 0.024889 A", *OUTPUT_OFF]


def test_current_limit_with_a_low_resistance(sweep_config, setup_config, out):
    # 100 Ohm: 0.5 A at 50 V (at most 0.5025 A with the noise), 0.55 A at 55 V (at least 0.547 A).
    reply, _ = sweep({**sweep_config, "currentLimit": 0.52, "simulate": {"resistanceOhm": 100}}, setup_config, out)
    data = reply.data
    assert data["resultStatus"] == "FAILURE"
    assert data["message"] == "VoltageSweep FAILURE: Current 0.548095 A at 55 V is above the limit 0.52 A"
    # The row of the point above the limit is in the file.
    assert csv_steps(out) == list(range(1, 11))
    assert csv_lines(out)[-1] == "10,55.000,0.548095"
    assert data["summary"]["points"] == 10 and data["summary"]["failedAtStep"] == 10
    assert data["summary"]["maxCurrent_A"] == 0.548095
    assert log_actions(out)[-2:] == OUTPUT_OFF


def test_current_limit_that_holds(sweep_config, setup_config, out):
    reply, _ = sweep({**sweep_config, "currentLimit": 0.2}, setup_config, out)
    assert reply.data["resultStatus"] == "SUCCESS"


def test_a_reading_equal_to_the_limit_is_not_above_it(sweep_config, setup_config, out):
    # 0.099918 A is the highest reading of the sweep (at 100 V).
    reply, _ = sweep({**sweep_config, "currentLimit": 0.099918}, setup_config, out)
    assert reply.data["message"] == "VoltageSweep SUCCESS: 19 of 19 points"


def test_the_message_keeps_every_digit_of_the_limit(sweep_config, setup_config, out):
    reply, _ = sweep({**sweep_config, "currentLimit": 0.01234567}, setup_config, out)
    assert reply.data["message"] == "VoltageSweep FAILURE: Current 0.014961 A at 15 V is above the limit 0.01234567 A"


def test_resistance(sweep_config, setup_config, out):
    data = run(sweep_config, setup_config, out, resistanceOhm=2000)
    assert data["resultStatus"] == "SUCCESS"
    assert 1990 < data["summary"]["resistance_Ohm"] < 2010
    # The same noise as with 1000 Ohm: half of the current.
    assert csv_lines(out)[1] == "1,10.000,0.004979"


def test_cleanup_fails(sweep_config, setup_config, out):
    data = run(sweep_config, setup_config, out, cleanupFails=True)
    # The outcome of the test, and the error of the clean-up next to it.
    assert data["resultStatus"] == "SUCCESS"
    assert data["cleanupErrors"] == ["Simulated: the clean-up failed after the output was switched off"]
    assert result_json(out)["cleanupErrors"] == data["cleanupErrors"]
    assert log_actions(out)[-2:] == OUTPUT_OFF


def test_the_clean_up_runs_when_the_switch_on_fails(sweep_config, setup_config, out, monkeypatch):
    # A real supply can switch on and then raise (no acknowledgement in time): the clean-up is registered before the
    # switch-on, so the output is still switched off.
    def output_on(self):
        self.write("OUTPUT ON")
        raise TimeoutError("Simulated: no acknowledgement of OUTPUT ON")

    monkeypatch.setattr(PowerSupply, "output_on", output_on)
    reply, _ = sweep(sweep_config, setup_config, out)
    assert reply.data["message"] == "VoltageSweep ERROR: Simulated: no acknowledgement of OUTPUT ON"
    assert log_actions(out) == ["powerSupply 192.0.2.21 OUTPUT ON", *OUTPUT_OFF]


def test_cleanup_fails_after_a_failure(sweep_config, setup_config, out):
    data = run(sweep_config, setup_config, out, failAtStep=2, cleanupFails=True)
    assert data["resultStatus"] == "FAILURE"
    assert data["cleanupErrors"] == ["Simulated: the clean-up failed after the output was switched off"]


def test_two_switches_of_one_step_act_in_the_order_of_the_table(sweep_config, setup_config, out):
    # skipSteps comes first: the step is skipped, and failAtStep never acts.
    data = run(sweep_config, setup_config, out, skipSteps=[3], failAtStep=3)
    assert data["message"] == "VoltageSweep PARTIAL_SUCCESS: 18 of 19 points"


def test_a_skipped_step_still_sends_its_progress(sweep_config, setup_config, out):
    _, events = sweep({**sweep_config, "simulate": {"skipSteps": [19]}}, setup_config, out)
    assert events[-1]["data"] == {"step": 19, "totalSteps": 19, "percent": 100.0, "message": "100 V skipped"}
