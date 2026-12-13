"""The command line of the shell and of the steps of run, and the words of call."""

import pytest

from svt_tool_kit.lines import parse_line, parse_words
from svt_tool_kit.replies import ToolError

LINES = [
    ("ShowStatus", "ShowStatus", {}),
    ("  ShowStatus  ", "ShowStatus", {}),
    # A quote can start inside a word, and it is removed.
    ('Greet who="the bench"', "Greet", {"who": "the bench"}),
    ("_Echo name='a b'", "_Echo", {"name": "a b"}),
    # A backslash is a normal character: Windows paths stay as they are.
    (r"_Echo file=C:\data\flow.yaml", "_Echo", {"file": r"C:\data\flow.yaml"}),
    (r'_Echo file="C:\My data\flow.yaml"', "_Echo", {"file": r"C:\My data\flow.yaml"}),
    (r"_Echo file=\\server\share\x.yaml", "_Echo", {"file": r"\\server\share\x.yaml"}),
    # A value is everything after the first = of its word.
    ("_Echo text=a=b=c", "_Echo", {"text": "a=b=c"}),
    ("_Echo text=", "_Echo", {"text": ""}),
    ("_Echo text=#5 count=2", "_Echo", {"text": "#5", "count": "2"}),
    ("_Echo\ttext=a", "_Echo", {"text": "a"}),
    # The value of an array or an object is a text; the engine reads it as JSON.
    ("_Echo items='[1, 2]'", "_Echo", {"items": "[1, 2]"}),
    ('Greet {"who": "the bench", "times": 2}', "Greet", {"who": "the bench", "times": 2}),
    ('_Echo   {"file": "C:\\\\data"}', "_Echo", {"file": "C:\\data"}),
    ('_Echo {"items": [1, "a"]}', "_Echo", {"items": [1, "a"]}),
    ("_Echo {}", "_Echo", {}),
]


@pytest.mark.parametrize("line, command, params", LINES)
def test_a_line(line, command, params):
    assert parse_line(line) == (command, params)


@pytest.mark.parametrize(
    "line, reason",
    [
        ('Greet who="the bench', "Cannot read the line: No closing quotation"),
        ("_Echo name='a b", "Cannot read the line: No closing quotation"),
        ("_Echo count", "Expected key=value, got 'count'"),
        ("_Echo =5", "Expected key=value, got '=5'"),
        # A key given twice: the same text in the key=value form and in the JSON form, at any depth.
        ("_Echo count=1 count=2", "The key 'count' is given twice"),
        ('_Echo {"count": 1, "count": 2}', "The key 'count' is given twice"),
        ('_Echo {"options": {"a": 1, "a": 2}}', "The key 'a' is given twice"),
        ('_Echo {"x": 1', "Cannot read the parameters as JSON"),
        ('_Echo {"x": NaN}', "Cannot read the parameters as JSON"),
        ("", "The line is empty"),
        ("   ", "The line is empty"),
    ],
)
def test_a_line_that_cannot_be_parsed_is_400(line, reason):
    with pytest.raises(ToolError) as e:
        parse_line(line)
    assert e.value.code == 400
    assert e.value.message.startswith(reason)


def test_the_json_form_must_be_an_object():
    with pytest.raises(ToolError) as e:
        parse_line("_Echo [1, 2]")
    # Not the JSON form: a word without =.
    assert e.value.message == "Expected key=value, got '[1,'"


WORDS = [
    ([], {}),
    (["who=the bench"], {"who": "the bench"}),
    ([r"file=C:\My data\x.yaml"], {"file": r"C:\My data\x.yaml"}),
    (["text=a=b", "count=3"], {"text": "a=b", "count": "3"}),
    (['text="quoted"'], {"text": '"quoted"'}),
    (['{"x": 100, "position": "Relative"}'], {"x": 100, "position": "Relative"}),
    (["text={not json"], {"text": "{not json"}),
    (["items=[1, 2]"], {"items": "[1, 2]"}),
]


@pytest.mark.parametrize("words, params", WORDS)
def test_the_words_of_call(words, params):
    assert parse_words(words) == params


@pytest.mark.parametrize("words", [["--mock"], ["count"], ['{"x": 1'], ["{}", "count=1"], ["a=1", "a=2"], ['{"a": 1, "a": 2}'], ["[1]"]])
def test_words_that_cannot_be_parsed(words):
    with pytest.raises(ToolError) as e:
        parse_words(words)
    assert e.value.code == 400


@pytest.mark.parametrize("words", [["a=1", "a=2"], ['{"a": 1, "a": 2}']])
def test_a_key_given_twice_in_the_words_of_call(words):
    with pytest.raises(ToolError) as e:
        parse_words(words)
    assert e.value.message == "The key 'a' is given twice"
