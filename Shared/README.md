# Shared

Code used by more than one deployable of SVTSW. Each top-level folder of the repository is a deployable; this one is
not: nothing here is deployed on its own.

| Folder | Holds | Consumers |
|---|---|---|
| [`svt-ts-types/`](svt-ts-types/README.md) | TypeScript contract types: the HTTP contract and the Kafka contract | `UI/` (SPA, BFF, mock DB agent), the NestJS DB agent |
| [`svt-wp-core/`](svt-wp-core/README.md) | Python: the code of WPAgent shared with the WP tool (the prober interface, the SENTIO driver, the die maps) | the WP tool (`WPTool/`); WPAgent after [#414](https://github.com/SVT-WP2/SVTSW/issues/414) |
| [`svt-tool-kit/`](svt-tool-kit/README.md) | Python: the frame of a tool of the [tool contract](../Documentation/Tools/tool-contract.md) (the modes, the engine, the JSON lines, the abort, the test profile `RunTest`, the test helpers) | the test tools in `TestTools/` ([#465](https://github.com/SVT-WP2/SVTSW/issues/465)) |

The rule of `svt-ts-types/`: dependency-free source only, no npm imports, no decorators, no `node_modules`, no build
output. A consumer compiles the files with its own tools through a path alias; `svt-ts-types/README.md` lists what a
consumer must set up.

`svt-wp-core/` and `svt-tool-kit/` are installable Python packages: a consumer installs each from its folder in the
repository, never from PyPI (their READMEs say how). The pipelines and the images of the UI and the DB agent take
`svt-ts-types/` only, so a change of a Python package does not build or deploy them.
