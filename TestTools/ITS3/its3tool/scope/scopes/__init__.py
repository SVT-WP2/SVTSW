# Copied from ITS3TestAgent/oscilloscope/scopes/__init__.py, commit cff41160e440a98e2637be6263076968b3c50cea (#497); every change: TestTools/ITS3/docs/poc/progress.md
# scopes package — generic instrument layer + one driver module per scope model
from .instrument import Instrument, snap_125_up          # noqa: F401
