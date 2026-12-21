# Tools

Command-line tools that drive one kind of hardware or test, with no Kafka, no database and no users, and the contract
by which a host (an agent) runs them.

| Page | What |
|---|---|
| [tool-contract.md](tool-contract.md) | How a tool and its host talk: the modes, the JSON lines, the command list, the error codes, the rules, the abort, and the test profile of a test tool (`RunTest`) |
| [wp-tool/](wp-tool/README.md) | The WP tool (`WPTool/`): where to start when you work on one of its tickets, and the progress notes between tickets |
| [test-tools/](test-tools/README.md) | The test tools: the tool kit (`Shared/svt-tool-kit/`) and the Dummy tool (`TestTools/Dummy/`). Where to start when you work on one of their tickets, and the progress notes between tickets |
| [TestTools/Dummy/](../../TestTools/Dummy/README.md) | The Dummy test tool (`dummytool`): the test family Dummy with simulated measurements, for trying the test chain without hardware. The example that a team copies to write the tool of its family: [TestTools/README.md](../../TestTools/README.md) |
| [TestTools/ITS3/](../../TestTools/ITS3/README.md) | The ITS3 test tool (`its3tool`): the test family ITS3. It runs a test program of ITS3 (`mosaix_test`) on one chip that is in contact; a stand-in of the programs for `--mock`, the tests and CI. Linux only. Every test of today's ITS3 script as documents of the database: [examples/catalogue.json](../../TestTools/ITS3/examples/catalogue.json); for the ITS3 team, from a config file of today to the documents: [docs/from-the-script.md](../../TestTools/ITS3/docs/from-the-script.md). Where to start on a ticket of #472, and the notes between them: [TestTools/ITS3/docs/poc/](../../TestTools/ITS3/docs/poc/README.md) |
| [wp-machine-run-open-questions.md](wp-machine-run-open-questions.md) | The WP tool and WPAgentNext on the real prober: what the code assumes and the run at the machine must confirm, with what to test and what changes after it |
| [wpagent-command-inventory/](wpagent-command-inventory/README.md) | What each command of WPAgent does, with file and line: the reference for the commands of the WP tool |

The decisions behind them: [2026-11-wp-tool-phase-1](../decisions/2026-11-wp-tool-phase-1.md) (the WP tool, its
scope and its tickets) and [2026-11-wp-state](../decisions/2026-11-wp-state.md) (which part of the prober's state
lives where, and how the WP tool fits under the new WP agent).
