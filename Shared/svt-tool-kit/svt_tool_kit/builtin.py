"""The commands of every tool: ShowStatus and Shutdown. The kit registers them on every `Tool` when it is made."""

from __future__ import annotations

from typing import TYPE_CHECKING

from svt_tool_kit.registry import CommandContext, Level

if TYPE_CHECKING:
    from svt_tool_kit.tool import Tool

NAMES = ("ShowStatus", "Shutdown")

# The keys of the data of ShowStatus that the kit writes; the snapshot of a tool may not have them.
STATUS_KEYS = ("message", "tool", "version")


def register_builtins(tool: Tool) -> None:
    tool.command(name="ShowStatus", summary="Show the tool and its state", level=Level.USER)(show_status)
    tool.command(name="Shutdown", summary="Leave the hardware safe and end the tool", level=Level.USER)(shutdown)


def show_status(ctx: CommandContext) -> dict:
    tool = ctx.tool
    return {"message": f"Tool: {tool.name} {tool.version}", "tool": tool.name, "version": tool.version, **tool.state()}


def shutdown(ctx: CommandContext) -> dict:
    # The Shutdown path runs before the reply: the shutdown hooks of the tool leave the hardware safe. The mode ends
    # after the reply.
    ctx.shutdown()
    return {"message": "Shutting down"}
